"""Test whether healthy economic levels can screen the 25% weak-breadth discount."""

from dataclasses import replace

import numpy as np

from average_trial import _score_change, _summarize
from forecast_ledger import month_offset
from health_level_frontier import summarize_level_frontier
from high_risk_discount import SPEC as DISCOUNT_SPEC, _discount, _evaluate_cut, _inner, _weak
from high_risk_trial import HIGH, signal_archive
from majority_trial import DonorBank, REPLICATION_DRAWS, REPLICATION_SEED, _confirmed, _paired, _write_csv
from path_calibration import draw_shocks
from path_simulation import BLOCK, DRAWS, FEB, MAY, ONSET, PERIODS, SEED, _evaluate, _gates, _prepare

WINDOWS = (*PERIODS, "earlier")
SUBSETS = {
    "claims": ("claims",),
    "credit": ("credit",),
    "permits": ("permits",),
    "claimsCredit": ("claims", "credit"),
    "claimsPermits": ("claims", "permits"),
    "creditPermits": ("credit", "permits"),
}
POLICIES = ("majority", "discount", "healthy", "twoHealthy", *SUBSETS)
CUT = DISCOUNT_SPEC["discount"]
SPEC = dict(
    id="expansion-onset-healthy-discount-v1",
    parentId=DISCOUNT_SPEC["id"],
    majorityId=DISCOUNT_SPEC["majorityId"],
    highThreshold=HIGH,
    discount=CUT,
    threshold=0.30,
    minHealthy=3,
    maxVotes=1,
    minObserved=3,
    featureLagMonths=2,
    signalLookbackMonths=3,
    confirmation=0.5,
    donorMonths=4,
    blockMonths=BLOCK,
    levels={
        "claimsGrowth12": {"operator": "<=", "value": 0},
        "credit": {"operator": "<=", "value": 0},
        "permitGrowth6": {"operator": ">=", "value": 0},
    },
    primary="A 25% relative discount applies at raw probability 40% or higher when all three direction changes are available, at most one is worsening, and all three dated levels meet their economic zero tests. Equality at a zero threshold qualifies.",
    controls="Keep the original majority model and broad 25% discount as benchmarks. Compare at least two healthy levels and each named single/pair under the same breadth, risk and completeness requirements. No thresholds or weights are estimated.",
    history="The earlier cohort is the complement of the rolling ten-year calendar window in the scored expansion sample. It advances with that window. All variants reuse the same rate histories and historical outcomes.",
    fixedJoint="The legacy joint test combines the extra 2001 warning, unchanged-yield raw Brier ceilings for full and recent samples, and both observed and matched 30% false-alarm limits in those two windows.",
    comparison="The earlier guard adds strict same-path Brier improvements in full and recent samples and a non-increase in the earlier sample to the legacy joint. A separate three-window joint adds the earlier unchanged-yield score ceiling and both earlier false-alarm caps.",
)


def _health(e):
    def flag(key, lower_is_healthy):
        value = e[key]
        if value is None:
            return None
        return value <= 0 if lower_is_healthy else value >= 0

    flags = {
        "claims": flag("claimsGrowth12", True),
        "credit": flag("credit", True),
        "permits": flag("permitGrowth6", False),
    }
    observed = sum(v is not None for v in flags.values())
    count = sum(v is True for v in flags.values())
    levels = {k + "Healthy": v for k, v in flags.items()}
    levels.update(observedLevels=observed, healthyCount=count)
    broad = _weak(e)
    complete = broad and observed == 3
    modes = dict(
        majority=False, discount=broad, healthy=complete and count == 3, twoHealthy=complete and count >= 2
    )
    modes.update({name: complete and all(flags[key] for key in keys) for name, keys in SUBSETS.items()})
    return levels, modes


def _reading(issue, path, evidence, levels, donors):
    out = dict(
        **evidence,
        **levels,
        probability=None,
        eligible=None,
        healthyEligible=None,
        majorityAlert=None,
        levelAlert=None,
        healthyAlert=None,
        majoritySupportYes=None,
        healthySupportYes=None,
        donors=len(donors)
    )
    out.update({m + "Probability": None for m in POLICIES if m != "majority"})
    if issue.model.base[-1] is None:
        return out
    local = replace(issue, positions=np.arange(4))
    zero = np.zeros((4, 1, 2))
    raw, level, point, _ = _evaluate(local, zero)
    p = float(raw[0])
    raw_inner = _inner(local, zero, donors, path["majority"], 0.0)
    yes = int(raw_inner.sum())
    for m in POLICIES[1:]:
        # Each previous probability uses the health and direction data of its own month.
        pred, adj_level, adj_point, _ = _evaluate_cut(local, zero, path[m], CUT)
        votes = _inner(local, zero, donors, path[m], CUT)
        if not (
            np.array_equal(level, adj_level)
            and np.array_equal(point, adj_point)
            and np.array_equal(raw_inner, votes)
        ):
            raise ValueError("A 25% high-band discount changed a level, pace or inner donor decision")
        out[m + "Probability"] = float(pred[0])
    alert = bool(point[0] and 2 * yes > len(donors))
    out.update(
        probability=p,
        eligible=bool(p >= HIGH and path["discount"][-1]),
        healthyEligible=bool(p >= HIGH and path["healthy"][-1]),
        levelAlert=bool(level[0]),
        majorityAlert=alert,
        healthyAlert=alert,
        majoritySupportYes=yes,
        healthySupportYes=yes,
    )
    return out


def _samples(rows):
    return dict(
        all=rows, rolling120=[r for r in rows if r["recent"]], earlier=[r for r in rows if not r["recent"]]
    )


def _baseline(rows, parent):
    earlier = [r for r in rows if not r["recent"]]
    if not earlier:
        raise ValueError("An earlier expansion evaluation period is required")
    raw = np.array([r["probability"] for r in earlier])
    y = np.array([r["target"] for r in earlier])
    return {
        **parent,
        "earlier": dict(
            n=len(earlier),
            quietN=int((y == 0).sum()),
            windowStart=earlier[0]["date"],
            windowEnd=earlier[-1]["date"],
            brier=float(np.mean((raw - y) ** 2)),
            logLoss=float(np.mean(-np.where(y, np.log(raw), np.log1p(-raw)))),
            quietAlerts=sum(r["levelAlert"] for r in earlier if not r["target"]),
        ),
    }


def _observed(rows, baseline):
    out = {}
    for k, sample in _samples(rows).items():
        ref = baseline[k]
        n = len(sample)
        scores = {}
        quiet = [r for r in sample if not r["target"]]
        for name in POLICIES:
            changes = [
                _score_change(
                    r["probability"] if name == "majority" else r[name + "Probability"],
                    r["probability"],
                    r["target"],
                )[0]
                for r in sample
            ]
            delta = sum(changes) / n
            changed = [
                r for r in sample if name != "majority" and r[name + "Probability"] != r["probability"]
            ]
            scores[name] = dict(
                brier=ref["brier"] + delta,
                changeVsMajority=delta,
                changedN=len(changed),
                changedOnset=sum(r["target"] for r in changed),
                changedQuiet=sum(not r["target"] for r in changed),
                quietContribution=sum(v for v, r in zip(changes, sample) if not r["target"]) / n,
                onsetContribution=sum(v for v, r in zip(changes, sample) if r["target"]) / n,
            )
        for info in scores.values():
            info["changeVsDiscount"] = info["changeVsMajority"] - scores["discount"]["changeVsMajority"]
        out[k] = dict(
            n=n,
            quietN=len(quiet),
            onsetN=n - len(quiet),
            levelQuiet=ref["quietAlerts"],
            rawQuiet=sum(r["majorityAlert"] for r in quiet),
            windowStart=ref["windowStart"],
            windowEnd=ref["windowEnd"],
            rawBrier=ref["brier"],
            policies=scores,
        )
    return out


def _all_gates(windows, timing, baseline):
    g = _gates(windows, timing, baseline)
    earlier = windows["earlier"]
    g["quietEarlier"] = (earlier["ruleQuiet"] <= earlier["levelQuiet"]) & (
        earlier["ruleQuiet"] <= baseline["earlier"]["quietAlerts"]
    )
    g["quietThree"] = g["quietBoth"] & g["quietEarlier"]
    g["brierEarlier"] = earlier["brierDelta"] <= 0
    g["brierThree"] = g["brierBoth"] & g["brierEarlier"]
    g["jointThree"] = g["joint"] & g["brierEarlier"] & g["quietEarlier"]
    for k, label in zip(WINDOWS, ("All", "Recent", "Earlier")):
        g["pairedBrier" + label] = windows[k]["pairedBrierDelta"] < 0
        g["vsDiscount" + label] = windows[k]["discountBrierDelta"] < 0
        g["vsDiscountNoWorse" + label] = windows[k]["discountBrierDelta"] <= 0
    g["earlierNoWorse"] = earlier["pairedBrierDelta"] <= 0
    g["pairedBrierBoth"] = g["pairedBrierAll"] & g["pairedBrierRecent"]
    g["pairedBrierThree"] = g["pairedBrierBoth"] & g["pairedBrierEarlier"]
    g["vsDiscountBoth"] = g["vsDiscountAll"] & g["vsDiscountRecent"]
    g["vsDiscountThree"] = g["vsDiscountBoth"] & g["vsDiscountEarlier"]
    g["vsDiscountNoWorseBoth"] = g["vsDiscountNoWorseAll"] & g["vsDiscountNoWorseRecent"]
    g["vsDiscountNoWorseThree"] = g["vsDiscountNoWorseBoth"] & g["vsDiscountNoWorseEarlier"]
    g["jointWithPairedBrier"] = g["joint"] & g["pairedBrierBoth"]
    g["jointWithEarlierGuard"] = g["jointWithPairedBrier"] & g["earlierNoWorse"]
    g["jointWithPairedThree"] = g["jointThree"] & g["pairedBrierThree"]
    g["jointNoWorsePairedThree"] = (
        g["jointThree"]
        & g["earlierNoWorse"]
        & (windows["all"]["pairedBrierDelta"] <= 0)
        & (windows["rolling120"]["pairedBrierDelta"] <= 0)
    )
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
    raw_delta = {k: {"brier": np.zeros(n), "logLoss": np.zeros(n)} for k in WINDOWS}
    changes = {m: {k: {"brier": np.zeros(n), "logLoss": np.zeros(n)} for k in WINDOWS} for m in POLICIES}
    quiet = {k: {"levelQuiet": np.zeros(n, int), "ruleQuiet": np.zeros(n, int)} for k in WINDOWS}
    leads = {e["onsetDate"]: {name: np.zeros(n, int) for name in ("majority", "level")} for e in episodes}
    timing = {}
    by_date = {r["date"]: r for r in rows} if rows is not None else {}
    healthy_changed = 0
    for issue in issues:
        path = paths[issue.date]
        windows = (
            (*issue.periods, "earlier")
            if "all" in issue.periods and "rolling120" not in issue.periods
            else issue.periods
        )
        raw, level, point, _ = _evaluate(issue, shocks)
        high_draws = int(np.count_nonzero(raw >= HIGH))
        healthy_draws = high_draws if path["healthy"][-1] else 0
        healthy_changed += healthy_draws
        if rows is not None:
            by_date[issue.date].update(
                healthyDraws=healthy_draws, discountDraws=high_draws if path["discount"][-1] else 0
            )
        donors = bank.before(calendar[issue.positions[0]])
        vote = _confirmed(issue, shocks, point, donors)
        # At the first possible cut, .4 * .75 = .30. A cut to a current value
        # still passes the inclusive level gate. A cut to an earlier lag stays at
        # or above .30 and cannot enable the rising-pace gate for sub-.30 current.
        # This is true for each individual inner donor and for any health selector.
        p, adjusted_level, adjusted_point, _ = _evaluate_cut(issue, shocks, path["healthy"], CUT)
        if not (
            np.array_equal(level, adjusted_level)
            and np.array_equal(point, adjusted_point)
            and np.array_equal(p, _discount(raw, path["healthy"][-1], CUT))
        ):
            raise ValueError("Repriced primary probability or warning does not agree with the dated rule")
        y = issue.target
        raw_b, raw_l = _score_change(raw, issue.model.base[-1], y)
        # Where a mask qualifies, every policy applies exactly the same probability cut.
        cut_b, cut_l = _score_change(_discount(raw, True, CUT), raw, y)
        for k in windows:
            raw_delta[k]["brier"] += raw_b
            raw_delta[k]["logLoss"] += raw_l
            if not y:
                quiet[k]["levelQuiet"] += level
                quiet[k]["ruleQuiet"] += vote
            for m in POLICIES[1:]:
                if path[m][-1]:
                    changes[m][k]["brier"] += cut_b
                    changes[m][k]["logLoss"] += cut_l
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
    stats, gates = {}, {}
    for m in POLICIES:
        windows = {}
        for k in WINDOWS:
            count = baseline[k]["n"]
            b = changes[m][k]["brier"] / count
            bd = raw_delta[k]["brier"] / count + b
            ld = raw_delta[k]["logLoss"] / count + changes[m][k]["logLoss"] / count
            windows[k] = dict(
                **quiet[k],
                brier=baseline[k]["brier"] + bd,
                brierDelta=bd,
                logLossDelta=ld,
                pairedBrierDelta=b,
                discountBrierDelta=(changes[m][k]["brier"] - changes["discount"][k]["brier"]) / count
            )
        stats[m] = windows
        gates[m] = _all_gates(windows, timing, baseline)
    policies = {}
    for m in POLICIES:
        policies[m] = dict(
            **_summarize(stats[m], gates[m]),
            pairedVsMajority=_paired(gates["majority"]["joint"], gates[m]["joint"]),
            pairedVsDiscount=_paired(gates["discount"]["joint"], gates[m]["joint"])
        )
    primary = policies["healthy"]
    result = dict(
        healthyChangedForecasts=healthy_changed,
        n=n,
        seed=seed,
        policies=policies,
        pairedVsMajority=primary["pairedVsMajority"],
        pairedVsDiscount=primary["pairedVsDiscount"],
    )
    if rows is not None:
        records = []
        for episode in episodes:
            onset = episode["onsetDate"]
            group = [r for r in rows if r["target"] and r["onsetDate"] == onset]

            def lead(field):
                return max((r["monthsToOnset"] for r in group if r[field]), default=None)

            misses = int((leads[onset]["majority"] == 0).sum())
            records.append(
                dict(
                    onsetDate=onset,
                    coverage=episode["coverage"],
                    observedLevelLead=lead("levelAlert"),
                    observedMajorityLead=lead("majorityAlert"),
                    observedHealthyLead=lead("healthyAlert"),
                    majorityMisses=misses,
                    healthyMisses=misses,
                    earlier=0,
                    equal=n,
                    later=0,
                )
            )
        result["episodes"] = records
        if draw_csv_path:
            _write_csv(draw_csv_path, _draw_rows(last_issue, n, timing, stats, gates))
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
        for k, prefix in zip(WINDOWS, ("all", "recent", "earlier")):
            raw = stats["majority"][k]
            row[prefix + "RuleQuiet"] = int(raw["ruleQuiet"][i])
            row[prefix + "LevelQuiet"] = int(raw["levelQuiet"][i])
            row[prefix + "RawBrierDelta"] = format(raw["brierDelta"][i], ".15g")
            for m in POLICIES[1:]:
                row[prefix + m[0].upper() + m[1:] + "BrierChange"] = format(
                    stats[m][k]["pairedBrierDelta"][i], ".15g"
                )
        for m in POLICIES:
            for field in ("joint", "jointThree", "jointWithEarlierGuard", "jointWithPairedThree"):
                row[m + field[0].upper() + field[1:]] = int(gates[m][field][i])
        yield row


def build_healthy_discount_trial(
    expansion,
    momentum,
    legs,
    confirmation,
    calibration,
    *,
    signal_panel=None,
    csv_path=None,
    draw_csv_path=None,
    draws=DRAWS,
    seed=SEED,
    replication_draws=REPLICATION_DRAWS,
    replication_seed=REPLICATION_SEED
):
    if min(draws, replication_draws) < 1 or seed == replication_seed:
        raise ValueError("Healthy-level replay requires two distinct seeds and positive sample sizes")
    calendar, issues, live, parent = _prepare(expansion, momentum, legs)
    origins = {r["date"]: r for r in expansion["history"]}
    bank = DonorBank.from_calibration(calibration)
    evidence = signal_archive(expansion, confirmation, signal_panel)
    health = {d: _health(e) for d, e in evidence.items()}
    paths, rows = {}, []
    for issue in [*issues, live]:
        date = issue.date
        inputs = [health[month_offset(date, lag)][1] for lag in (-3, -2, -1, 0)]
        paths[date] = {m: tuple(h[m] for h in inputs) for m in POLICIES}
        reading = _reading(
            issue, paths[date], evidence[date], health[date][0], bank.before(calendar[issue.positions[0]])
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
        levelFrontier=summarize_level_frontier(rows),
        replication=replication,
        **main
    )
