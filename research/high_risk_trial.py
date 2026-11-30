"""Positive calibration of high recession forecasts conditional on macro signal deterioration."""

from dataclasses import replace
from pathlib import Path

import numpy as np
import pandas as pd

from average_trial import _score_change, _summarize
from confirmation_trial import SIGNALS, signal_evidence
from forecast_ledger import month_offset
from leading_trial import add_leading_features, number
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
    wilson,
)
from segment_trial import BandTable, FLOOR, PRIOR_N, SPEC as SEGMENT_SPEC, training_archive
from turning_releases import BUNDLED_RELEASES

HIGH = 0.40
FIELDS = {
    "claims": ("claimsGrowth12", "lagClaimsGrowth12", "claimsRising"),
    "credit": ("credit", "lagCredit", "creditTightening"),
    "permits": ("permitGrowth6", "lagPermitGrowth6", "permitsSlowing"),
}
PAIRS = {
    "claimsCredit": ("claimsRising", "creditTightening"),
    "claimsPermits": ("claimsRising", "permitsSlowing"),
    "creditPermits": ("creditTightening", "permitsSlowing"),
}
METHODS = ("gated", "ungated", "allThree", *PAIRS)
SPEC = dict(
    id="expansion-onset-high-risk-breadth-v1",
    parentId=SEGMENT_SPEC["id"],
    majorityId=SEGMENT_SPEC["parentId"],
    highThreshold=HIGH,
    threshold=0.30,
    confirmation=0.5,
    minVotes=2,
    signalLookbackMonths=3,
    featureLagMonths=2,
    priorN=PRIOR_N,
    donorMonths=4,
    blockMonths=BLOCK,
    probabilityFloor=FLOOR,
    sourceUrl=SEGMENT_SPEC["sourceUrl"],
    calibration=SEGMENT_SPEC["labelRule"],
    rule="At original risk of at least 40%, apply the positive part of the certified high-band correction when at least two observed indicators deteriorate. Each prior risk in the pace calculation uses the vote available at its own observation date and the current issue’s calibration table.",
    signals="Compare each dated reading with the exact third prior calendar month. Rising 12-month initial-claims growth, a rising NFCI credit subindex and falling 6-month permit growth each count once. Flat or missing changes contribute no worsening vote.",
    comparison="Observed and repriced raw 30% alarms set the two quiet limits. Both Brier errors must hold against the observed raw scores for the comparable joint test. Matched path improvement requires strictly lower scores in both windows.",
    sensitivities="Two supporting signals are the primary gate. The ungated positive high-band adjustment, all three signals and each of the three named pairs are separate comparisons.",
)


def load_signal_prehistory(root, first_issue):
    """Reconstruct observations needed for the first six dated direction comparisons."""
    from build_model import complete_monthly_claims

    first = pd.Timestamp(first_issue)

    def raw(series):
        f = pd.read_csv(Path(root) / "research" / "raw" / f"{series}.csv", index_col=0, parse_dates=True)
        return pd.to_numeric(f[series], errors="coerce").loc[lambda x: x.index < first]

    credit = raw("NFCICREDIT").resample("MS").mean()
    source = pd.DataFrame(dict(PERMIT=raw("PERMIT"), ICSA=complete_monthly_claims(raw("ICSA"), first)))
    index = pd.date_range(first - pd.DateOffset(months=6), first - pd.DateOffset(months=1), freq="MS")
    panel = pd.DataFrame(index=index, data=dict(slope=np.nan, labor=np.nan, target=np.nan))
    panel["credit"] = credit.reindex(index - pd.DateOffset(months=2)).to_numpy()
    return add_leading_features(panel, source)


def signal_archive(expansion, confirmation, signal_panel=None):
    history = expansion["history"]
    first = history[0]["date"]
    if signal_panel is None:
        signal_panel = load_signal_prehistory(Path(__file__).resolve().parents[1], first)
    first_ts = pd.Timestamp(first)
    start = first_ts - pd.DateOffset(months=6)
    readings = {
        d.date().isoformat(): {f: number(vec[f]) for f in SIGNALS}
        for d, vec in signal_panel.loc[start:first_ts, list(SIGNALS)].iterrows()
    }
    for r in [*history, expansion["latest"]]:
        key = r.get("date", r.get("issueDate"))
        if r["featureDate"] != month_offset(key, -2):
            raise ValueError("Macro signal feature month must precede issue by exactly two months")
        readings[key] = {f: r.get(f) for f in SIGNALS}
    confirmations = {
        **{r["date"]: r for r in confirmation["history"]},
        confirmation["latest"]["issueDate"]: confirmation["latest"],
    }
    archive = {}
    for issue in sorted(readings):
        current = readings[issue]
        past = readings.get(month_offset(issue, -3))
        evidence = signal_evidence(current, past)
        row = dict(featureDate=month_offset(issue, -2), lagFeatureDate=month_offset(issue, -5))
        flags = []
        for name, (field, previous, flag) in FIELDS.items():
            val, old = evidence[field], evidence[previous]
            row.update(
                {
                    field: val,
                    previous: old,
                    flag: evidence[flag],
                    name + "Delta": None if val is None or old is None else round(val - old, 12),
                }
            )
            flags.append(evidence[flag])
        row["votes"] = sum(v is True for v in flags)
        row["observedSignals"] = sum(v is not None for v in flags)
        # At the start of the archive the new rule also has raw pre-1990 observations.
        if issue >= month_offset(first, 3):
            check = confirmations.get(issue)
            if check is None or any(row[k] != check[k] for fs in FIELDS.values() for k in fs):
                raise ValueError(f"Published signal comparison does not match at {issue}")
        archive[issue] = row
    return archive


def _required(signals, method):
    if method == "ungated":
        return True
    if method in PAIRS:
        return all(signals.get(key) is True for key in PAIRS[method])
    return signals["votes"] >= (2 if method == "gated" else 3)


def _bump(raw, correction):
    if correction <= 0:
        return raw
    capped = np.minimum(raw + correction, 1 - FLOOR)
    return np.where(raw >= HIGH, np.maximum(raw, capped), raw)


def _apply(path, index, raw, correction, method):
    return _bump(raw, correction) if _required(path[index], method) else raw


def _evaluate_rule(issue, shocks, path, correction, method):
    def price(index, readings):
        raw = _price(issue.model, index, readings[:, 1] - readings[:, 0])
        return _apply(path, index, raw, correction, method)

    return _evaluate_prices(issue, shocks, price)


def _issue_reading(issue, path, table, bank, calendar):
    h = table.bands[-1]
    point = dict(probability=None, usage=None, levelAlert=None, majorityAlert=None, gatedAlert=None)
    point.update({m + "Probability": None for m in METHODS})
    donors = bank.before(calendar[issue.positions[0]])
    if issue.model.base[-1] is not None:
        local = replace(issue, positions=np.arange(4))
        zero = np.zeros((4, 1, 2))
        raw, level, base, _ = _evaluate(local, zero)
        alert = bool(_confirmed(local, zero, base, donors)[0])
        p = float(raw[0])
        point.update(probability=p, levelAlert=bool(level[0]), majorityAlert=alert, gatedAlert=alert)
        for m in METHODS:
            point[m + "Probability"] = float(_apply(path, 3, p, h["correction"], m))
        point["usage"] = point["gatedProbability"] > p
    return dict(
        **point,
        **path[3],
        donors=len(donors),
        trainingN=table.training_n,
        highBandN=h["n"],
        highBandPositives=h["positives"],
        highBandMeanRaw=h["meanRaw"],
        highBandCorrection=h["correction"],
        highBandLastKnownDate=h["lastKnownDate"],
        highBandLastIssue=h["lastIssue"],
    )


def _classify(rows):
    groups = {}
    for k in PERIODS:
        high = [r for r in rows if r["probability"] >= HIGH and (k == "all" or r["recent"])]
        result = {}
        for target, label in [(1, "onset"), (0, "quiet")]:
            bucket = [r for r in high if r["target"] == target]
            signals = {}
            for key, (field, _, flag) in FIELDS.items():
                level = [r[field] for r in bucket if r[field] is not None]
                diff = [r[key + "Delta"] for r in bucket if r[key + "Delta"] is not None]
                signals[key] = dict(
                    n=len(diff),
                    worse=sum(r[flag] is True for r in bucket),
                    medianLevel=float(np.median(level)) if level else None,
                    medianChange=float(np.median(diff)) if diff else None,
                    meanChange=float(np.mean(diff)) if diff else None,
                )
            counts = [sum(r["votes"] == v for r in bucket) for v in range(4)]
            result[label] = dict(
                n=len(bucket),
                episodes=sorted({r["onsetDate"] for r in bucket if r["onsetDate"]}),
                twoVotes=sum(counts[2:]),
                threeVotes=counts[3],
                voteCounts=counts,
                partial=sum(r["observedSignals"] < 3 for r in bucket),
                signals=signals,
            )
        groups[k] = result
    return groups


def _windows(rows, baseline):
    totals = {}
    for k in PERIODS:
        data = [r for r in rows if k == "all" or r["recent"]]
        quiet = [r for r in data if not r["target"]]
        n = len(data)
        reference = baseline[k]
        w = dict(
            n=n,
            quietN=len(quiet),
            onsetN=n - len(quiet),
            rawBrier=reference["brier"],
            rawLogLoss=reference["logLoss"],
            rawQuiet=sum(r["majorityAlert"] for r in quiet),
            gatedQuiet=sum(r["gatedAlert"] for r in quiet),
            levelQuiet=sum(r["levelAlert"] for r in quiet),
        )
        for m in METHODS:
            changes = [_score_change(r[m + "Probability"], r["probability"], r["target"]) for r in data]
            brier = sum(x[0] for x in changes) / n
            w[m + "Brier"] = reference["brier"] + brier
            w[m + "LogLoss"] = reference["logLoss"] + sum(x[1] for x in changes) / n
            w["changed" + m[0].upper() + m[1:]] = sum(r[m + "Probability"] != r["probability"] for r in data)
            if m == "gated":
                w.update(
                    brierChange=brier,
                    logLossChange=w[m + "LogLoss"] - reference["logLoss"],
                    quietContribution=sum(x[0] for x, r in zip(changes, data) if not r["target"]) / n,
                    onsetContribution=sum(x[0] for x, r in zip(changes, data) if r["target"]) / n,
                )
        totals[k] = w
    return totals


def _run(
    issues,
    calendar,
    baseline,
    tables,
    paths,
    episodes,
    origins,
    rows,
    calibration,
    bank,
    seed,
    n,
    draw_csv=None,
    experiment_issue=None,
):
    shocks = draw_shocks(calibration, calendar, n, seed, BLOCK)
    names = ("majority", *METHODS)
    score_keys = ("brierDelta", "logLossDelta", "pairedBrierDelta", "pairedLogLossDelta")
    stats = {m: {k: {s: np.zeros(n) for s in score_keys} for k in PERIODS} for m in names}
    quiet = {k: {s: np.zeros(n, int) for s in ("levelQuiet", "ruleQuiet")} for k in PERIODS}
    quadratic = {k: np.zeros(n) for k in PERIODS}
    timing = {}
    leads = {e["onsetDate"]: {k: np.zeros(n, int) for k in ("level", "majority")} for e in episodes}
    for issue in issues:
        date = issue.date
        p, level, base, _ = _evaluate(issue, shocks)
        donors = bank.before(calendar[issue.positions[0]])
        alert = _confirmed(issue, shocks, base, donors)
        correction = tables[date].offsets[-1]
        path = paths[date]
        gated, gated_level, gated_rule, _ = _evaluate_rule(issue, shocks, path, correction, "gated")
        # A changed current reading already exceeds 30%. At a later sub-30% reading,
        # a changed lag already rules out the positive pace required for an early warning.
        # This also holds for each inner donor, so every policy reuses the same majority vote.
        if not (np.array_equal(level, gated_level) and np.array_equal(base, gated_rule)):
            raise ValueError("An above-40% upward adjustment changed a below-30% or level decision")
        y = issue.target
        # All variants share the positive increment on the high band. Only its inclusion varies.
        larger = _bump(p, correction)
        db, dl = _score_change(p, issue.model.base[-1], y)
        pb, pl = _score_change(larger, p, y)
        if not np.array_equal(gated, larger if _required(path[3], "gated") else p):
            raise ValueError("Misaligned high-risk confirmation at the current issue")
        for k in issue.periods:
            if not y:
                quiet[k]["ruleQuiet"] += alert
                quiet[k]["levelQuiet"] += level
            stats["majority"][k]["brierDelta"] += db
            stats["majority"][k]["logLossDelta"] += dl
            if _required(path[3], "gated"):
                quadratic[k] += (larger - p) ** 2
            for m in METHODS:
                if _required(path[3], m):
                    stats[m][k]["pairedBrierDelta"] += pb
                    stats[m][k]["pairedLogLossDelta"] += pl
        onset = origins[date]["onsetDate"]
        if y and onset in leads and "all" in issue.periods:
            ahead = int(origins[date]["monthsToOnset"])
            for label, mask in [("level", level), ("majority", alert)]:
                leads[onset][label] = np.maximum(leads[onset][label], np.where(mask, ahead, 0))
        if date in (MAY, FEB):
            tag = "may" if date == MAY else "feb"
            timing[tag + "Alert"] = alert
            timing[tag + "Extra"] = alert & ~level
    timing.update(lead2001=leads[ONSET]["majority"], levelLead2001=leads[ONSET]["level"])
    gates = {}
    for m in names:
        for k in PERIODS:
            w = stats[m][k]
            w.update(quiet[k])
            for metric in ("brier", "logLoss"):
                delta = metric + "Delta"
                rel = "paired" + metric[0].upper() + metric[1:] + "Delta"
                w[rel] /= baseline[k]["n"]
                if m == "majority":
                    w[delta] /= baseline[k]["n"]
                else:
                    w[delta] = stats["majority"][k][delta] + w[rel]
                w[metric] = baseline[k][metric] + w[delta]
        g = _gates(stats[m], timing, baseline)
        for k, label in zip(PERIODS, ("All", "Recent")):
            g["pairedBrier" + label] = stats[m][k]["pairedBrierDelta"] < 0
        g["pairedBrierBoth"] = g["pairedBrierAll"] & g["pairedBrierRecent"]
        g["jointWithPairedBrier"] = g["pairedBrierBoth"] & g["joint"]
        g["jointPairedOnly"] = g["lead"] & g["quietBoth"] & g["pairedBrierBoth"]
        g["jointWithoutLostOtherLead"] = g["joint"]
        gates[m] = g
    linear = {k: stats["gated"][k]["pairedBrierDelta"] - quadratic[k] / baseline[k]["n"] for k in PERIODS}
    a, b = (linear[k] for k in PERIODS)
    magnitude = dict(
        n=n,
        nonnegativeAll=int((a >= 0).sum()),
        nonnegativeRecent=int((b >= 0).sum()),
        nonnegativeBoth=int(((a >= 0) & (b >= 0)).sum()),
        positiveBoth=int(((a > 0) & (b > 0)).sum()),
    )
    if draw_csv is not None:
        _write_csv(draw_csv, _draw_rows(experiment_issue, stats, gates, timing, n))

    def rate(m, g):
        outcomes = gates[m][g]
        return wilson(int(outcomes.sum()), n)

    paired = _paired(gates["majority"]["joint"], gates["gated"]["joint"])
    pairs = {
        key: {name: rate(key, name) for name in ("joint", "jointWithPairedBrier", "pairedBrierBoth")}
        for key in PAIRS
    }
    if rows is None:
        return dict(
            n=n,
            seed=seed,
            paired=paired,
            majorityJoint=rate("majority", "joint"),
            gatedJoint=rate("gated", "joint"),
            scoreOnlyJoint=rate("gated", "joint"),
            ungatedJoint=rate("ungated", "joint"),
            allThreeJoint=rate("allThree", "joint"),
            pairedBrierBoth=rate("gated", "pairedBrierBoth"),
            jointWithPairedBrier=rate("gated", "jointWithPairedBrier"),
            jointPairedOnly=rate("gated", "jointPairedOnly"),
            pairs=pairs,
            magnitude=magnitude,
        )
    summary = {}
    for m in ("majority", "gated", "ungated", "allThree"):
        summary[m] = _summarize(stats[m], gates[m])
    summary["scoreOnly"] = summary["gated"]
    episode_results = []
    for e in episodes:
        onset = e["onsetDate"]
        series = leads[onset]["majority"]
        pre = [r for r in rows if r["target"] and r["onsetDate"] == onset]

        def lead(flag):
            return max((r["monthsToOnset"] for r in pre if r[flag]), default=None)

        episode_results.append(
            dict(
                onsetDate=onset,
                coverage=e["coverage"],
                observedLevelLead=lead("levelAlert"),
                observedMajorityLead=lead("majorityAlert"),
                observedGatedLead=lead("gatedAlert"),
                majorityMisses=int((series == 0).sum()),
                gatedMisses=int((series == 0).sum()),
                earlier=0,
                equal=n,
                later=0,
            )
        )
    return dict(policies=summary, paired=paired, pairs=pairs, episodes=episode_results, magnitude=magnitude)


def _draw_rows(last_issue, stats, gates, timing, n):
    for i in range(n):
        record = dict(
            date=last_issue,
            draw=i + 1,
            levelLead2001=int(timing["levelLead2001"][i]),
            majorityLead=int(timing["lead2001"][i]),
            gatedLead=int(timing["lead2001"][i]),
            mayGated=int(timing["mayAlert"][i]),
        )
        for k, prefix in zip(PERIODS, ("all", "recent")):
            record[prefix + "LevelQuiet"] = int(stats["majority"][k]["levelQuiet"][i])
            record[prefix + "GatedQuiet"] = int(stats["gated"][k]["ruleQuiet"][i])
        for method, windows in stats.items():
            cap = method[0].upper() + method[1:]
            for flag, field in [("joint", "joint"), ("strict", "jointWithPairedBrier")]:
                record[flag + cap] = int(gates[method][field][i])
            for k, prefix in zip(PERIODS, ("all", "recent")):
                for field in ("brierDelta", "pairedBrierDelta"):
                    record[prefix + cap + field[0].upper() + field[1:]] = format(windows[k][field][i], ".15g")
        record["jointScoreOnly"] = record["jointGated"]
        yield record


def build_high_risk_trial(
    expansion,
    momentum,
    legs,
    confirmation,
    calibration,
    *,
    signal_panel=None,
    releases=None,
    csv_path=None,
    draw_csv_path=None,
    draws=DRAWS,
    seed=SEED,
    replication_draws=REPLICATION_DRAWS,
    replication_seed=REPLICATION_SEED,
):
    if min(draws, replication_draws) < 1 or seed == replication_seed:
        raise ValueError("High-risk comparison requires positive path counts and independent seeds")
    calendar, issues, live, baseline = _prepare(expansion, momentum, legs)
    bank = DonorBank.from_calibration(calibration)
    releases = [r for r in (BUNDLED_RELEASES if releases is None else releases) if r["announced"] < live.date]
    train = training_archive(expansion["history"], releases)
    origins = {r["date"]: r for r in expansion["history"]}
    evidence = signal_archive(expansion, confirmation, signal_panel)
    paths = {}
    tables = {}
    rows = []
    for issue in [*issues, live]:
        date = issue.date
        path = tuple(evidence[month_offset(date, lag)] for lag in (-3, -2, -1, 0))
        paths[date] = path
        table = BandTable.before(train, date)
        tables[date] = table
        reading = _issue_reading(issue, path, table, bank, calendar)
        if issue is live:
            latest = {
                k: expansion["latest"][k]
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
                    **reading,
                )
            )
    episode_set = legs["windows"]["all"]["episodes"]
    args = issues, calendar, baseline, tables, paths, episode_set, origins
    main = _run(*args, rows, calibration, bank, seed, draws, draw_csv_path, live.date)
    repeat = _run(*args, None, calibration, bank, replication_seed, replication_draws)
    observed = _windows(rows, baseline)
    for name, pair in main["pairs"].items():
        pair["observed"] = {
            k: dict(brier=v[name + "Brier"], brierChange=v[name + "Brier"] - v["rawBrier"])
            for k, v in observed.items()
        }
        pair["replicationJoint"] = repeat["pairs"][name]["joint"]
    observed_magnitude = {}
    for k in PERIODS:
        sample = [r for r in rows if k == "all" or r["recent"]]
        u = np.array([r["gatedProbability"] - r["probability"] for r in sample])
        residual = np.array([r["probability"] - r["target"] for r in sample])
        observed_magnitude[k] = dict(linear=float(np.mean(2 * u * residual)), quadratic=float(np.mean(u * u)))
    main["magnitude"] = dict(
        observed=observed_magnitude, primary=main["magnitude"], replication=repeat.pop("magnitude")
    )
    _write_csv(csv_path, rows)
    return dict(
        spec={
            **SPEC,
            "draws": draws,
            "seed": seed,
            "replicationDraws": replication_draws,
            "replicationSeed": replication_seed,
            "announcements": releases,
        },
        baseline=baseline,
        observed=observed,
        months=rows,
        groups=_classify(rows),
        latest=latest,
        replication=repeat,
        **main,
    )
