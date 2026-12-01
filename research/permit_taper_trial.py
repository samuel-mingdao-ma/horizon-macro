"""Attenuate the high-risk discount as a building-permit contraction deepens or persists."""

from dataclasses import replace
from pathlib import Path

import numpy as np
import pandas as pd

from average_trial import _score_change, _summarize
from forecast_ledger import month_offset
from healthy_discount_trial import CUT, SPEC as HEALTH_SPEC, WINDOWS, _all_gates, _baseline, _samples
from high_risk_discount import _discount, _weak
from high_risk_trial import HIGH, signal_archive
from leading_trial import FEATURES, add_leading_features, month_frame, number
from majority_trial import DonorBank, REPLICATION_DRAWS, REPLICATION_SEED, _confirmed, _paired, _write_csv
from path_calibration import draw_shocks
from path_simulation import BLOCK, DRAWS, FEB, MAY, ONSET, SEED, _evaluate, _evaluate_prices, _prepare, _price

WIDTHS = {"taper": 5.0, "narrow": 2.5, "wide": 10.0}
POLICIES = ("majority", "discount", "hard", *WIDTHS, "duration", "horizon")
SPEC = dict(
    id="expansion-onset-permit-taper-v1",
    parentId=HEALTH_SPEC["id"],
    majorityId=HEALTH_SPEC["majorityId"],
    highThreshold=HIGH,
    discount=CUT,
    width=WIDTHS["taper"],
    widths=[2.5, 5.0, 10.0],
    maxVotes=1,
    minObserved=3,
    threshold=0.30,
    featureLagMonths=2,
    signalLookbackMonths=3,
    confirmation=0.5,
    donorMonths=4,
    blockMonths=BLOCK,
    growth="At each issue use the trailing three-month mean of monthly housing units authorized by permits, observed two months earlier. Growth is the percentage change of this mean from six months before that observation.",
    duration="Count successive calendar months with negative six-month growth, including recessions and months before the forecast archive. Zero growth resets the count. A missing reading censors a negative run until the next known nonnegative reading; the duration-sensitive rule withholds that cut.",
    rule="Use the existing raw-risk and breadth gate. Preserve the 25% relative cut when growth is nonnegative. In contractions multiply the cut by max(0, 1 minus contraction depth divided by 5 percentage points). The primary width was fixed for this historical comparison.",
    exploratory="After observing the run lengths, test a second duration rule. In contractions multiply the 5-point taper by max(0, 1 minus the streak divided by the 12-month forecast horizon). It is an exploratory sensitivity, not an independently selected candidate.",
    horizonMonths=12,
    controls="Compare the majority benchmark, the broad discount, a hard nonnegative-permits gate, fixed widths of 2.5 and 10 percentage points, and the 5-point rule with its contraction multiplier divided by consecutive negative months.",
    fixedJoint=HEALTH_SPEC["fixedJoint"],
    guard="Require the original joint test, strictly smaller full and recent Brier errors than BOTH same-path raw and hard-permit forecasts, and earlier Brier no larger than same-path raw. The three-window unchanged-yield score and false-alarm ceilings form a separate test.",
)


def _runs(growth):
    """A missing observation breaks observability. Starting after it cannot establish an exact run length."""
    streak = None
    result = {}
    for stamp, value in growth.asfreq("MS").items():
        g = number(value)
        g = round(g, 12) if g is not None else None
        if g is None:
            streak = None
        elif g >= 0:
            streak = 0
        elif streak is not None:
            streak += 1
        result[stamp.date().isoformat()] = (g, streak)
    return result


def permit_history(permit_source=None):
    if permit_source is None:
        path = Path(__file__).resolve().parents[1] / "research" / "raw" / "PERMIT.csv"
        permit_source = pd.read_csv(path, index_col=0, parse_dates=True)["PERMIT"]
    source = month_frame(permit_source.rename("PERMIT").to_frame(), "Permit history").asfreq("MS")
    # Reuse the exact FRED transformation and issue-to-observation lag used by
    # the forecast. The full monthly index is needed for censored streaks.
    dates = source.index + pd.DateOffset(months=2)
    panel = pd.DataFrame(np.nan, index=dates, columns=[*FEATURES, "target"])
    growth = add_leading_features(panel, source)["permitGrowth6"]
    return _runs(growth)


def _cuts(evidence, growth, streak):
    known = evidence["permitGrowth6"]
    if known != growth:
        raise ValueError("Dated permit growth does not match the monthly source and release lag")
    weak = _weak(evidence)
    depth = max(0.0, -growth) if growth is not None else None
    cuts = dict.fromkeys(POLICIES, 0.0)
    if weak:
        cuts["discount"] = CUT
        if depth is not None:
            cuts["hard"] = CUT if growth >= 0 else 0.0
            for m, width in WIDTHS.items():
                cuts[m] = CUT * max(0.0, 1 - depth / width)
            if growth >= 0:
                cuts["duration"] = cuts["horizon"] = CUT
            elif streak:
                cuts["duration"] = cuts["taper"] / streak
                cuts["horizon"] = cuts["taper"] * max(0.0, 1 - streak / SPEC["horizonMonths"])
    return cuts, dict(contractionDepth=depth, contractionMonths=streak)


def _evaluate_taper(issue, shocks, cuts):
    def price(index, readings):
        p = _price(issue.model, index, readings[:, 1] - readings[:, 0])
        return _discount(p, cuts[index] > 0, cuts[index])

    return _evaluate_prices(issue, shocks, price)


def _reading(issue, evidence, contraction, path, donors):
    row = dict(
        **evidence,
        **contraction,
        probability=None,
        eligible=None,
        levelAlert=None,
        majorityAlert=None,
        taperAlert=None,
        donors=len(donors),
        majoritySupportYes=None,
        taperSupportYes=None
    )
    row.update({m + "Cut": None for m in POLICIES})
    row.update({m + "Probability": None for m in POLICIES[1:]})
    if issue.model.base[-1] is None:
        return row
    local = replace(issue, positions=np.arange(4))
    zero = np.zeros((4, 1, 2))
    inner = donors.transpose(1, 0, 2)
    raw, level, point, _ = _evaluate(local, zero)
    p = float(raw[0])
    votes = _evaluate(local, inner)[2]
    for m in POLICIES:
        rates = path[m]
        row[m + "Cut"] = rates[-1] if p >= HIGH else 0.0
        if m == "majority":
            continue
        q, adj_level, adj_point, _ = _evaluate_taper(local, zero, rates)
        adj_votes = _evaluate_taper(local, inner, rates)[2]
        if not (
            np.array_equal(adj_level, level)
            and np.array_equal(adj_point, point)
            and np.array_equal(adj_votes, votes)
        ):
            raise ValueError("A bounded permit taper changed the level or supplementary warning")
        row[m + "Probability"] = float(q[0])
    yes = int(votes.sum())
    alert = bool(point[0] and 2 * yes > len(donors))
    row.update(
        probability=p,
        eligible=bool(p >= HIGH and _weak(evidence)),
        levelAlert=bool(level[0]),
        majorityAlert=alert,
        taperAlert=alert,
        majoritySupportYes=yes,
        taperSupportYes=yes,
    )
    return row


def _probability(r, method):
    return r["probability"] if method == "majority" else r[method + "Probability"]


def _observed(rows, baseline):
    out = {}
    for k, sample in _samples(rows).items():
        n = len(sample)
        b = baseline[k]
        table = {}
        for m in POLICIES:
            loss = [_score_change(_probability(r, m), r["probability"], r["target"])[0] for r in sample]
            hard = [_score_change(_probability(r, m), r["hardProbability"], r["target"])[0] for r in sample]
            changed = [r for r in sample if _probability(r, m) != r["probability"]]
            delta = sum(loss) / n
            table[m] = dict(
                brier=b["brier"] + delta,
                changeVsMajority=delta,
                changeVsHard=sum(hard) / n,
                changedN=len(changed),
                changedOnset=sum(r["target"] for r in changed),
                changedQuiet=sum(not r["target"] for r in changed),
                quietContribution=sum(v for v, r in zip(loss, sample) if not r["target"]) / n,
                onsetContribution=sum(v for v, r in zip(loss, sample) if r["target"]) / n,
            )
        for scores in table.values():
            scores["changeVsDiscount"] = scores["changeVsMajority"] - table["discount"]["changeVsMajority"]
        out[k] = dict(
            n=n,
            onsetN=n - b["quietN"],
            quietN=b["quietN"],
            levelQuiet=b["quietAlerts"],
            rawQuiet=sum(r["majorityAlert"] for r in sample if not r["target"]),
            windowStart=b["windowStart"],
            windowEnd=b["windowEnd"],
            rawBrier=b["brier"],
            policies=table,
        )
    return out


def _groups(rows, baseline):
    excluded = [
        r for r in rows if r["eligible"] and r["contractionDepth"] is not None and r["contractionDepth"] > 0
    ]
    groups = {}
    for label, recent, target in (
        ("recentQuiet", True, 0),
        ("olderPreOnset", False, 1),
        ("earlierQuiet", False, 0),
        ("recentPreOnset", True, 1),
    ):
        group = [r for r in excluded if r["recent"] == recent and r["target"] == target]
        n = baseline["rolling120" if recent else "earlier"]["n"]
        stats = dict(
            n=len(group),
            dates=[r["date"] for r in group],
            episodes=sorted({r["onsetDate"] for r in group if r["onsetDate"]}),
            knownRuns=sum(r["contractionMonths"] is not None for r in group),
        )
        for key, column in (("depth", "contractionDepth"), ("duration", "contractionMonths")):
            values = [r[column] for r in group if r[column] is not None]
            for suffix, fn in (("Median", np.median), ("Min", min), ("Max", max)):
                stats[key + suffix] = float(fn(values)) if values else None
        stats["adjustedN"] = {m: sum(_probability(r, m) != r["probability"] for r in group) for m in POLICIES}
        stats["contribution"] = {
            m: sum(_score_change(_probability(r, m), r["hardProbability"], target)[0] for r in group) / n
            for m in POLICIES
        }
        groups[label] = stats
    return groups


def _gates(windows, timing, baseline):
    g = _all_gates(windows, timing, baseline)
    for k, label in zip(WINDOWS, ("All", "Recent", "Earlier")):
        g["vsHard" + label] = windows[k]["hardBrierDelta"] < 0
        g["vsHardNoWorse" + label] = windows[k]["hardBrierDelta"] <= 0
    g["vsHardBoth"] = g["vsHardAll"] & g["vsHardRecent"]
    g["vsHardNoWorseBoth"] = g["vsHardNoWorseAll"] & g["vsHardNoWorseRecent"]
    g["jointWithHardGuard"] = g["jointWithEarlierGuard"] & g["vsHardBoth"]
    g["jointThreeWithHardGuard"] = g["jointThree"] & g["jointWithHardGuard"]
    return g


def _run(
    issues,
    calendar,
    paths,
    origins,
    episodes,
    baseline,
    calibration,
    bank,
    seed,
    n,
    rows=None,
    draw_csv_path=None,
    last_issue=None,
):
    shocks = draw_shocks(calibration, calendar, n, seed, BLOCK)
    fields = ("brierDelta", "logLossDelta", "pairedBrierDelta", "hardBrierDelta", "discountBrierDelta")
    changes = {m: {k: {f: np.zeros(n) for f in fields} for k in WINDOWS} for m in POLICIES}
    quiet = {k: {"levelQuiet": np.zeros(n, int), "ruleQuiet": np.zeros(n, int)} for k in WINDOWS}
    leads = {e["onsetDate"]: {name: np.zeros(n, int) for name in ("majority", "level")} for e in episodes}
    timing = {}
    for issue in issues:
        path = paths[issue.date]
        rates = {m: path[m][-1] for m in POLICIES}
        windows = (
            (*issue.periods, "earlier")
            if "all" in issue.periods and "rolling120" not in issue.periods
            else issue.periods
        )
        raw, level, point, _ = _evaluate(issue, shocks)
        donors = bank.before(calendar[issue.positions[0]])
        vote = _confirmed(issue, shocks, point, donors)
        # All reductions are bounded by 25%. A discounted 40%+ current still
        # meets 30%; a discounted lag also stays ≥30%, ruling out strictly rising
        # pace at a sub-30% current. This argument applies to each inner donor.
        primary, new_level, new_point, _ = _evaluate_taper(issue, shocks, path["taper"])
        if not (np.array_equal(new_level, level) and np.array_equal(new_point, point)):
            raise ValueError("Repricing a yield path changed the permit taper warning")
        values = {rate: _discount(raw, rate > 0, rate) for rate in set(rates.values())}
        if not np.array_equal(primary, values[rates["taper"]]):
            raise ValueError("Current probability uses the wrong issue's permit readings")
        y = issue.target
        hard = values[rates["hard"]]
        broad = values[rates["discount"]]
        # Compute matched hard/discount deltas directly. Equal predictions contribute
        # exactly zero, including paths tied at the high-band boundary.
        scores = {}
        for rate, p in values.items():
            bd, ld = _score_change(p, issue.model.base[-1], y)
            scores[rate] = (
                bd,
                ld,
                _score_change(p, raw, y)[0],
                _score_change(p, hard, y)[0],
                _score_change(p, broad, y)[0],
            )
        for k in windows:
            if not y:
                quiet[k]["levelQuiet"] += level
                quiet[k]["ruleQuiet"] += vote
            for m in POLICIES:
                for f, change in zip(fields, scores[rates[m]]):
                    changes[m][k][f] += change
        origin = origins[issue.date]
        if y and origin["onsetDate"] in leads and "all" in issue.periods:
            for name, mask in (("majority", vote), ("level", level)):
                series = leads[origin["onsetDate"]][name]
                np.maximum(series, np.where(mask, int(origin["monthsToOnset"]), 0), out=series)
        if issue.date in (MAY, FEB):
            key = "may" if issue.date == MAY else "feb"
            timing[key + "Alert"] = vote
            timing[key + "Extra"] = vote & ~level
    timing.update(lead2001=leads[ONSET]["majority"], levelLead2001=leads[ONSET]["level"])
    gates = {}
    for m in POLICIES:
        for k in WINDOWS:
            w = changes[m][k]
            for f in fields:
                w[f] /= baseline[k]["n"]
            w.update(brier=baseline[k]["brier"] + w["brierDelta"], **quiet[k])
        gates[m] = _gates(changes[m], timing, baseline)
    policies = {}
    for m in POLICIES:
        policies[m] = _summarize(changes[m], gates[m])
        for ref, label in (("majority", "Majority"), ("discount", "Discount"), ("hard", "Hard")):
            policies[m]["pairedVs" + label] = _paired(gates[ref]["joint"], gates[m]["joint"])
    result = dict(
        n=n,
        seed=seed,
        policies=policies,
        **{key: policies["taper"][key] for key in ("pairedVsMajority", "pairedVsDiscount", "pairedVsHard")}
    )
    if rows is not None:
        results = []
        for e in episodes:
            onset = e["onsetDate"]
            pre = [r for r in rows if r["target"] and r["onsetDate"] == onset]

            def lead(flag):
                return max((r["monthsToOnset"] for r in pre if r[flag]), default=None)

            misses = int((leads[onset]["majority"] == 0).sum())
            results.append(
                dict(
                    onsetDate=onset,
                    coverage=e["coverage"],
                    observedLevelLead=lead("levelAlert"),
                    observedMajorityLead=lead("majorityAlert"),
                    observedTaperLead=lead("taperAlert"),
                    earlier=0,
                    equal=n,
                    later=0,
                    majorityMisses=misses,
                    taperMisses=misses,
                )
            )
        result["episodes"] = results
        if draw_csv_path:
            _write_csv(draw_csv_path, _draw_rows(last_issue, n, timing, changes, gates))
    return result


def _draw_rows(date, n, timing, stats, gates):
    for i in range(n):
        row = dict(
            date=date,
            draw=i + 1,
            levelLead2001=int(timing["levelLead2001"][i]),
            majorityLead2001=int(timing["lead2001"][i]),
            mayAlert=int(timing["mayAlert"][i]),
        )
        for k, pre in zip(WINDOWS, ("all", "recent", "earlier")):
            raw = stats["majority"][k]
            row[pre + "LevelQuiet"] = int(raw["levelQuiet"][i])
            row[pre + "RuleQuiet"] = int(raw["ruleQuiet"][i])
            row[pre + "RawBrierDelta"] = format(raw["brierDelta"][i], ".15g")
            for m in POLICIES[1:]:
                row[pre + m.title() + "BrierChange"] = format(stats[m][k]["pairedBrierDelta"][i], ".15g")
                row[pre + m.title() + "VsHard"] = format(stats[m][k]["hardBrierDelta"][i], ".15g")
        for m in POLICIES:
            for field in (
                "joint",
                "jointWithEarlierGuard",
                "jointWithHardGuard",
                "jointThree",
                "jointThreeWithHardGuard",
            ):
                row[m + field[0].upper() + field[1:]] = int(gates[m][field][i])
        yield row


def build_permit_taper_trial(
    expansion,
    momentum,
    legs,
    confirmation,
    calibration,
    *,
    signal_panel=None,
    permit_source=None,
    csv_path=None,
    draw_csv_path=None,
    draws=DRAWS,
    seed=SEED,
    replication_draws=REPLICATION_DRAWS,
    replication_seed=REPLICATION_SEED
):
    if min(draws, replication_draws) < 1 or seed == replication_seed:
        raise ValueError("Permit taper requires two distinct seeds and positive simulation sizes")
    calendar, issues, live, parent = _prepare(expansion, momentum, legs)
    origins = {r["date"]: r for r in expansion["history"]}
    bank = DonorBank.from_calibration(calibration)
    evidence = signal_archive(expansion, confirmation, signal_panel)
    archive = permit_history(permit_source)
    factors = {d: _cuts(e, *archive.get(d, (None, None))) for d, e in evidence.items()}
    rows = []
    paths = {}
    for issue in [*issues, live]:
        date = issue.date
        dates = [month_offset(date, lag) for lag in (-3, -2, -1, 0)]
        path = {m: tuple(factors[d][0][m] for d in dates) for m in POLICIES}
        paths[date] = path
        reading = _reading(
            issue, evidence[date], factors[date][1], path, bank.before(calendar[issue.positions[0]])
        )
        if issue is live:
            latest = {
                k: expansion["latest"][k]
                for k in ("issueDate", "refitDate", "available", "forecastStart", "forecastEnd")
            }
            latest.update(reading)
        else:
            origin = origins[date]
            rows.append(
                dict(
                    date=date,
                    target=issue.target,
                    recent="rolling120" in issue.periods,
                    onsetDate=origin["onsetDate"],
                    monthsToOnset=origin["monthsToOnset"],
                    **reading
                )
            )
    baseline = _baseline(rows, parent)
    args = issues, calendar, paths, origins, legs["windows"]["all"]["episodes"], baseline, calibration, bank
    main = _run(*args, seed, draws, rows, draw_csv_path, live.date)
    replication = _run(*args, replication_seed, replication_draws)
    _write_csv(csv_path, rows)
    return dict(
        spec=dict(
            **SPEC,
            draws=draws,
            seed=seed,
            replicationDraws=replication_draws,
            replicationSeed=replication_seed
        ),
        months=rows,
        latest=latest,
        baseline=baseline,
        observed=_observed(rows, baseline),
        groups=_groups(rows, baseline),
        replication=replication,
        **main
    )
