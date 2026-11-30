"""Discount a high recession forecast only when three reported signals show little deterioration."""

from dataclasses import replace

import numpy as np

from average_trial import _score_change, _summarize
from forecast_ledger import month_offset
from high_risk_trial import HIGH, SPEC as PARENT_SPEC, signal_archive
from joint_stress import UNIT
from majority_trial import DonorBank, REPLICATION_DRAWS, REPLICATION_SEED, _confirmed, _paired, _write_csv
from path_calibration import draw_shocks
from path_simulation import (
    BLOCK,
    DRAWS,
    FEB,
    MAY,
    ONSET,
    PERIODS,
    SEED,
    _evaluate,
    _evaluate_prices,
    _gates,
    _prepare,
    _price,
)

CUTS = {"discount": 0.25, "light": 0.125, "deep": 0.50}
ADJUSTMENTS = (*CUTS, "smooth")
POLICIES = ("majority", *ADJUSTMENTS, "scoreOnly")
SPEC = dict(
    id="expansion-onset-high-risk-discount-v1",
    parentId=PARENT_SPEC["id"],
    majorityId=PARENT_SPEC["majorityId"],
    highThreshold=HIGH,
    discount=CUTS["discount"],
    lightDiscount=CUTS["light"],
    deepDiscount=CUTS["deep"],
    maxVotes=1,
    minObserved=3,
    threshold=0.30,
    confirmation=0.5,
    donorMonths=4,
    blockMonths=BLOCK,
    featureLagMonths=2,
    signalLookbackMonths=3,
    rule="When raw probability reaches 40% and at most one of three fully measured directions worsens, reduce the probability by one quarter of its original value. Otherwise retain the raw forecast.",
    origin="The recent 23 no-onset months motivated the gate. The discount sizes were fixed for this comparison, and the replay includes those same months.",
    warning="Reprice the original model and reapply the dated gate separately at each reading on each outer and inner yield path, then recompute the 30% level, rising pace and curve-leg tests. Warn only when the evaluated path and strictly more than half the eligible inner paths support a warning.",
    smoothFormula="For eligible forecasts, keep 40% fixed and reduce only the excess above 40% by 25%. This preserves ordering within weak-breadth forecasts.",
    controls="A 12.5% and a 50% relative reduction bracket the primary 25% reduction. The score-only control uses discounted scores with the benchmark warnings.",
    thresholdEffect="When breadth is weak, the minimum discounted high-band probability is 30% at the primary strength, 35% at the lighter strength and 20% at the deeper strength. A raw reading just below 40% retains its original probability.",
)


def _weak(evidence):
    return evidence["observedSignals"] == SPEC["minObserved"] and evidence["votes"] <= SPEC["maxVotes"]


def _discount(raw, weak, cut, smooth=False):
    if not weak:
        return raw
    if smooth:
        return raw - cut * np.maximum(raw - HIGH, 0.0)
    return np.where(raw >= HIGH, raw * (1 - cut), raw)


def _evaluate_cut(issue, shocks, weak, cut, smooth=False):
    def price(index, readings):
        raw = _price(issue.model, index, readings[:, 1] - readings[:, 0])
        return _discount(raw, weak[index], cut, smooth)

    return _evaluate_prices(issue, shocks, price)


def _inner(local, readings, donors, weak, cut, smooth=False):
    combined = readings[:, :, None, :] + donors.transpose(1, 0, 2)[:, None, :, :]
    result = _evaluate_cut(local, combined.reshape(4, -1, 2), weak, cut, smooth)
    return result[2].reshape(readings.shape[1], len(donors))


def _deep_confirmed(issue, shocks, point, donors, weak):
    """Certify via actual inner levels, then enumerate unresolved inner pace-and-curve votes."""
    voted = np.zeros_like(point)
    candidates = np.flatnonzero(point)
    if not len(candidates):
        return voted
    # Each outer endpoint is a resampled historical pair. For a repeated endpoint,
    # all endpoint-only donor scores agree. This handles the 40% discontinuity directly.
    ends, inverse = np.unique(shocks[issue.positions[-1], candidates], axis=0, return_inverse=True)
    level_majority = np.zeros(len(ends), dtype=bool)
    for start in range(0, len(ends), 64):
        readings = ends[start : start + 64, None, :] + donors[None, :, -1, :]
        raw = _price(issue.model, 3, readings[:, :, 1] - readings[:, :, 0])
        discounted = _discount(raw, weak[-1], CUTS["deep"])
        count = (np.rint(discounted * UNIT) >= 0.30 * UNIT).sum(axis=1)
        level_majority[start : start + len(count)] = 2 * count > len(donors)
    easy = level_majority[inverse]
    voted[candidates[easy]] = True
    unresolved = candidates[~easy]
    local = replace(issue, positions=np.arange(4))
    for start in range(0, len(unresolved), 96):
        idx = unresolved[start : start + 96]
        readings = shocks[issue.positions[:, None], idx[None, :]]
        yes = _inner(local, readings, donors, weak, CUTS["deep"]).sum(axis=1)
        voted[idx] = 2 * yes > len(donors)
    return voted


def _reading(issue, evidence, weak, donors):
    local = replace(issue, positions=np.arange(4))
    zero = np.zeros((4, 1, 2))
    out = dict(
        **evidence,
        donors=len(donors),
        probability=None,
        eligible=None,
        majorityAlert=None,
        levelAlert=None,
        majoritySupportYes=None,
        discountSupportYes=None,
        discountPointAlert=None,
        discountLevelAlert=None
    )
    for name in ADJUSTMENTS:
        out.update({name + "Probability": None, name + "Alert": None})
    if issue.model.base[-1] is None:
        return out
    raw, level, point, _ = _evaluate(local, zero)
    # An observed issue has one outer point. Count every historical inner vote explicitly.
    inner_raw = _inner(local, zero, donors, weak, 0.0)
    out.update(
        probability=float(raw[0]),
        eligible=bool(weak[-1] and raw[0] >= HIGH),
        levelAlert=bool(level[0]),
        majoritySupportYes=int(inner_raw.sum()),
        majorityAlert=bool(point[0] and 2 * inner_raw.sum() > len(donors)),
    )
    for name in ADJUSTMENTS:
        cut = CUTS.get(name, CUTS["discount"])
        probability, levels, points, _ = _evaluate_cut(local, zero, weak, cut, name == "smooth")
        votes = _inner(local, zero, donors, weak, cut, name == "smooth")
        if cut <= CUTS["discount"] and not np.array_equal(inner_raw, votes):
            raise ValueError(
                "An inner decision changed while the discounted high band stayed above the alarm threshold"
            )
        yes = int(votes.sum())
        out[name + "Probability"] = float(probability[0])
        out[name + "Alert"] = bool(points[0] and 2 * yes > len(donors))
        if name == "discount":
            out.update(
                discountLevelAlert=bool(levels[0]), discountPointAlert=bool(points[0]), discountSupportYes=yes
            )
    return out


def _observed(rows, baseline):
    scores, cohorts = {}, {}
    for k in PERIODS:
        sample = [r for r in rows if k == "all" or r["recent"]]
        n = len(sample)
        quiet = [r for r in sample if not r["target"]]
        high = [r for r in sample if r["probability"] >= HIGH]
        eligible = [r for r in high if r["eligible"]]
        cohorts[k] = dict(
            highN=len(high),
            eligibleN=len(eligible),
            eligibleQuiet=sum(not r["target"] for r in eligible),
            eligibleOnset=sum(r["target"] for r in eligible),
            retainedHighN=len(high) - len(eligible),
            incompleteHighN=sum(r["observedSignals"] != 3 for r in high),
        )
        base = baseline[k]
        o = dict(
            n=n,
            quietN=len(quiet),
            onsetN=n - len(quiet),
            rawBrier=base["brier"],
            rawLogLoss=base["logLoss"],
            rawQuiet=sum(r["majorityAlert"] for r in quiet),
            levelQuiet=sum(r["levelAlert"] for r in quiet),
        )
        for name in ADJUSTMENTS:
            changes = [_score_change(r[name + "Probability"], r["probability"], r["target"]) for r in sample]
            brier = sum(b for b, _ in changes) / n
            o[name + "Brier"] = base["brier"] + brier
            o[name + "LogLoss"] = base["logLoss"] + sum(l for _, l in changes) / n
            o[name + "Quiet"] = sum(r[name + "Alert"] for r in quiet)
            if name == "discount":
                o.update(
                    brierChange=brier,
                    quietContribution=sum(b for (b, _), r in zip(changes, sample) if not r["target"]) / n,
                    onsetContribution=sum(b for (b, _), r in zip(changes, sample) if r["target"]) / n,
                )
        scores[k] = o
    return scores, cohorts


def _run(
    issues,
    calendar,
    baseline,
    weak_paths,
    episodes,
    origins,
    calibration,
    bank,
    n,
    seed,
    rows=None,
    draw_csv_path=None,
    last_issue=None,
):
    shocks = draw_shocks(calibration, calendar, n, seed, BLOCK)
    fields = ("brierDelta", "logLossDelta", "pairedBrierDelta", "pairedLogLossDelta")
    stats = {
        name: {k: {f: np.zeros(n) for f in fields} for k in PERIODS} for name in ("majority", *ADJUSTMENTS)
    }
    # At .40 a 25% cut gives .30 (a lighter cut gives .35). A changed current
    # value still clears the inclusive level test. A changed lag at or above .30
    # still precludes the strictly rising pace test when current is below .30.
    # Thus light, primary and score-only have benchmark warnings for ALL donors.
    alert_rules = ("level", "majority", "deep")
    quiet = {m: {k: np.zeros(n, int) for k in PERIODS} for m in alert_rules}
    leads = {e["onsetDate"]: {m: np.zeros(n, int) for m in alert_rules} for e in episodes}
    timing = {m: {} for m in ("majority", "deep")}
    for issue in issues:
        weak = weak_paths[issue.date]
        raw, level, point, _ = _evaluate(issue, shocks)
        donors = bank.before(calendar[issue.positions[0]])
        benchmark = _confirmed(issue, shocks, point, donors)
        probabilities = {}
        for name in ADJUSTMENTS:
            cut = CUTS.get(name, CUTS["discount"])
            p, cut_level, cut_point, _ = _evaluate_cut(issue, shocks, weak, cut, name == "smooth")
            probabilities[name] = p
            if name == "deep":
                deep = (
                    _deep_confirmed(issue, shocks, cut_point, donors, weak)
                    if any(weak[i] for i in (0, 2, 3))
                    else benchmark
                )
                deep_level = cut_level
            elif not (np.array_equal(level, cut_level) and np.array_equal(point, cut_point)):
                raise ValueError("A discounted path lost the level or changed a sub-30% pace warning")
        alerts = dict(level=level, majority=benchmark, deep=deep)
        y = issue.target
        raw_db, raw_dl = _score_change(raw, issue.model.base[-1], y)
        for k in issue.periods:
            stats["majority"][k]["brierDelta"] += raw_db
            stats["majority"][k]["logLossDelta"] += raw_dl
            if not y:
                for name in alert_rules:
                    quiet[name][k] += alerts[name]
        for name, p in probabilities.items():
            db, dl = _score_change(p, raw, y)
            for k in issue.periods:
                stats[name][k]["pairedBrierDelta"] += db
                stats[name][k]["pairedLogLossDelta"] += dl
        origin = origins[issue.date]
        if y and origin["onsetDate"] in leads and "all" in issue.periods:
            for name in alert_rules:
                series = leads[origin["onsetDate"]][name]
                series[alerts[name]] = np.maximum(series[alerts[name]], int(origin["monthsToOnset"]))
        if issue.date in (MAY, FEB):
            prefix = "may" if issue.date == MAY else "feb"
            for name, own_level in (("majority", level), ("deep", deep_level)):
                timing[name][prefix + "Alert"] = alerts[name]
                timing[name][prefix + "Extra"] = alerts[name] & ~own_level

    for name, times in timing.items():
        times.update(lead2001=leads[ONSET][name], levelLead2001=leads[ONSET]["level"])
    for name in ("majority", *ADJUSTMENTS):
        warn = "deep" if name == "deep" else "majority"
        for k in PERIODS:
            w = stats[name][k]
            w.update(levelQuiet=quiet["level"][k], ruleQuiet=quiet[warn][k])
            for m, rel in (("brier", "pairedBrierDelta"), ("logLoss", "pairedLogLossDelta")):
                delta = m + "Delta"
                w[rel] /= baseline[k]["n"]
                if name == "majority":
                    w[delta] /= baseline[k]["n"]
                else:
                    w[delta] = stats["majority"][k][delta] + w[rel]
                w[m] = baseline[k][m] + w[delta]
    stats["scoreOnly"] = stats["discount"]
    gates = {}
    for name in POLICIES:
        warn = "deep" if name == "deep" else "majority"
        g = _gates(stats[name], timing[warn], baseline)
        for k, label in zip(PERIODS, ("All", "Recent")):
            g["pairedBrier" + label] = stats[name][k]["pairedBrierDelta"] < 0
        g["pairedBrierBoth"] = g["pairedBrierAll"] & g["pairedBrierRecent"]
        g["jointWithPairedBrier"] = g["joint"] & g["pairedBrierBoth"]
        g["jointPairedOnly"] = g["lead"] & g["quietBoth"] & g["pairedBrierBoth"]
        held = np.ones(n, dtype=bool)
        for e in episodes:
            if e["onsetDate"] != ONSET and e["coverage"] == "full":
                series = leads[e["onsetDate"]]
                held &= series[warn] >= series["majority"]
        g["jointWithoutLostOtherLead"] = g["joint"] & held
        gates[name] = g
    result = dict(
        n=n,
        seed=seed,
        policies={m: _summarize(stats[m], gates[m]) for m in POLICIES},
        paired=_paired(gates["majority"]["joint"], gates["discount"]["joint"]),
    )
    if rows is not None:
        records = []
        for episode in episodes:
            date = episode["onsetDate"]
            before = [r for r in rows if r["target"] and r["onsetDate"] == date]

            def observed(flag):
                return max((r["monthsToOnset"] for r in before if r[flag]), default=None)

            majority, deep = leads[date]["majority"], leads[date]["deep"]
            records.append(
                dict(
                    onsetDate=date,
                    coverage=episode["coverage"],
                    observedLevelLead=observed("levelAlert"),
                    observedMajorityLead=observed("majorityAlert"),
                    observedDiscountLead=observed("discountAlert"),
                    observedDeepLead=observed("deepAlert"),
                    majorityMisses=int((majority == 0).sum()),
                    discountMisses=int((majority == 0).sum()),
                    earlier=0,
                    equal=n,
                    later=0,
                    deepEarlier=int((deep > majority).sum()),
                    deepLater=int((deep < majority).sum()),
                    deepMisses=int((deep == 0).sum()),
                )
            )
        result["episodes"] = records
        if draw_csv_path:
            _write_csv(draw_csv_path, _draw_rows(last_issue, n, stats, gates, timing))
    return result


def _draw_rows(date, n, stats, gates, timing):
    for i in range(n):
        rec = dict(date=date, draw=i + 1, levelLead2001=int(timing["majority"]["levelLead2001"][i]))
        for m in ("majority", "deep"):
            rec[m + "Lead2001"] = int(timing[m]["lead2001"][i])
            rec[m + "MayAlert"] = int(timing[m]["mayAlert"][i])
        for k, label in zip(PERIODS, ("all", "recent")):
            rec[label + "LevelQuiet"] = int(stats["majority"][k]["levelQuiet"][i])
            for m in ("majority", "discount", "deep"):
                rec[label + m.title() + "Quiet"] = int(stats[m][k]["ruleQuiet"][i])
            for m in ("majority", *ADJUSTMENTS):
                for f in ("brierDelta", "pairedBrierDelta"):
                    rec[label + m.title() + f[0].upper() + f[1:]] = format(stats[m][k][f][i], ".15g")
        for m in POLICIES:
            rec[m + "Joint"] = int(gates[m]["joint"][i])
            rec[m + "JointWithPairedBrier"] = int(gates[m]["jointWithPairedBrier"][i])
        yield rec


def build_high_risk_discount(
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
        raise ValueError("Discount replay requires two distinct seeds and positive sample sizes")
    calendar, issues, live, baseline = _prepare(expansion, momentum, legs)
    evidence = signal_archive(expansion, confirmation, signal_panel)
    origins = {r["date"]: r for r in expansion["history"]}
    bank = DonorBank.from_calibration(calibration)
    weak_paths, rows = {}, []
    for issue in [*issues, live]:
        date = issue.date
        weak = tuple(_weak(evidence[month_offset(date, lag)]) for lag in (-3, -2, -1, 0))
        weak_paths[date] = weak
        reading = _reading(issue, evidence[date], weak, bank.before(calendar[issue.positions[0]]))
        if issue is live:
            current = expansion["latest"]
            latest = {
                k: current[k]
                for k in (
                    "issueDate",
                    "featureDate",
                    "refitDate",
                    "available",
                    "forecastStart",
                    "forecastEnd",
                )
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
    args = (
        issues,
        calendar,
        baseline,
        weak_paths,
        legs["windows"]["all"]["episodes"],
        origins,
        calibration,
        bank,
    )
    main = _run(*args, draws, seed, rows, draw_csv_path, live.date)
    replication = _run(*args, replication_draws, replication_seed)
    observed, cohorts = _observed(rows, baseline)
    _write_csv(csv_path, rows)
    return dict(
        spec=dict(
            **SPEC,
            draws=draws,
            seed=seed,
            replicationDraws=replication_draws,
            replicationSeed=replication_seed
        ),
        baseline=baseline,
        observed=observed,
        cohorts=cohorts,
        latest=latest,
        months=rows,
        replication=replication,
        **main
    )
