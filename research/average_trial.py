"""Average recession probabilities across dated Treasury timing perturbations."""

from dataclasses import replace

import numpy as np

from majority_trial import (
    DonorBank,
    REPLICATION_DRAWS,
    REPLICATION_SEED,
    SPEC as VOTE_SPEC,
    _confirmed,
    _episode_lead,
    _paired,
    _write_csv,
)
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
    _quantiles,
    wilson,
)

POLICIES = ("majority", "scoreOnly", "average", "symmetric")
SPEC = dict(
    id="expansion-onset-probability-average-v1",
    parentId=VOTE_SPEC["id"],
    threshold=0.30,
    donorMonths=4,
    blockMonths=BLOCK,
    confirmation=0.50,
    donorRule=VOTE_SPEC["donorRule"],
    forecast="Arithmetic mean of the probabilities obtained under every eligible four-month donor sequence. Each donor gets equal weight at each of the four dated readings. The model coefficients and expansion prior are fixed at the issue refit.",
    sensitivity="Equally weight each four-month historical donor and its fully sign-reversed twin in the probability mean. Confirmation still uses only the original empirical donor votes.",
    alarm="Apply the original level, pace and yield-leg conditions to averaged risks and evaluated rates. Require a strict majority under the original donor-level rule. Ties withhold the alert.",
    control="Score-only uses averaged probabilities with the original majority decisions. All policies retain the raw 30% matched lead and false-alarm comparator and the observed raw Brier and quiet-count references.",
    pairedBrier="The separate paired criterion requires strictly lower Brier in both samples relative to the original majority forecast on the same simulated calendar.",
)


def _mean_risk(model, index, outer, donor_spreads):
    """Price each distinct outer spread once, retaining the empirical frequency of each donor."""
    unique, inverse = np.unique(outer, return_inverse=True)
    base = _price(model, index, unique)
    # Average deviations from the evaluated point, preserving exact ties for zero shocks.
    # A single large issue uses a bounded matrix even if the historical series grows.
    means = np.empty_like(base)
    for i in range(0, len(unique), 256):
        sl = slice(i, i + 256)
        perturbed = _price(model, index, unique[sl, None] + donor_spreads)
        means[sl] = base[sl] + (perturbed - base[sl, None]).mean(axis=1)
    return means[inverse]


def _average_point(issue, shocks, donors, symmetric=False):
    """Recompute the level and pace rule using the mean probability at each relevant date."""
    spread = donors[:, :, 1] - donors[:, :, 0]
    if symmetric:
        spread = np.concatenate((spread, -spread))

    def price_at(index, readings):
        return _mean_risk(issue.model, index, readings[:, 1] - readings[:, 0], spread[:, index])

    return _evaluate_prices(issue, shocks, price_at)[:3]


def _evaluate_both(issue, shocks, donors):
    raw, level, point, _ = _evaluate(issue, shocks)
    mean, mean_level, mean_point = _average_point(issue, shocks, donors)
    sym, sym_level, sym_point = _average_point(issue, shocks, donors, symmetric=True)
    # Newly triggered points can qualify under the same empirical support test.
    support = _confirmed(issue, shocks, point | mean_point | sym_point, donors)
    return (
        (raw, mean, sym),
        (level, mean_level, sym_level),
        (point & support, mean_point & support, sym_point & support),
    )


def _observed(issue, donors):
    model = issue.model
    out = dict(
        probability=None,
        averageProbability=None,
        symmetricProbability=None,
        probabilityChange=None,
        donors=len(donors),
        levelAlert=None,
        averageLevelAlert=None,
        symmetricLevelAlert=None,
        majorityAlert=None,
        averageAlert=None,
        symmetricAlert=None,
    )
    if model.base[-1] is not None:
        local = replace(issue, positions=np.arange(4))
        probabilities, levels, alerts = _evaluate_both(local, np.zeros((4, 1, 2)), donors)
        for fields, values in [
            (("probability", "averageProbability", "symmetricProbability"), probabilities),
            (("levelAlert", "averageLevelAlert", "symmetricLevelAlert"), levels),
            (("majorityAlert", "averageAlert", "symmetricAlert"), alerts),
        ]:
            out.update({k: v.item() for k, v in zip(fields, values)})
        out["probabilityChange"] = out["averageProbability"] - out["probability"]
    return out


def _score_change(p, reference, y):
    change = p - reference
    return change * (p + reference - 2 * y), -np.log1p(change / reference if y else -change / (1 - reference))


def _observed_windows(months, baseline):
    out = {}
    for k in PERIODS:
        rows = [r for r in months if k == "all" or r["recent"]]
        n = len(rows)
        brier = sum(r["brierChange"] for r in rows) / n
        loss = sum(r["logLossChange"] for r in rows) / n
        quiet = [r for r in rows if r["target"] == 0]
        onset = [r for r in rows if r["target"] == 1]
        sym_brier = sum(r["symmetricBrierChange"] for r in rows) / n
        sym_loss = sum(r["symmetricLogLossChange"] for r in rows) / n
        out[k] = dict(
            symmetricBrier=baseline[k]["brier"] + sym_brier,
            symmetricBrierChange=sym_brier,
            symmetricLogLoss=baseline[k]["logLoss"] + sym_loss,
            symmetricQuiet=sum(r["symmetricAlert"] for r in quiet),
            n=n,
            quietN=len(quiet),
            onsetN=len(onset),
            rawBrier=baseline[k]["brier"],
            averageBrier=baseline[k]["brier"] + brier,
            brierChange=brier,
            rawLogLoss=baseline[k]["logLoss"],
            averageLogLoss=baseline[k]["logLoss"] + loss,
            logLossChange=loss,
            rawQuiet=sum(r["majorityAlert"] for r in quiet),
            averageQuiet=sum(r["averageAlert"] for r in quiet),
            levelQuiet=sum(r["levelAlert"] for r in quiet),
            quietContribution=sum(r["brierChange"] for r in quiet) / n,
            onsetContribution=sum(r["brierChange"] for r in onset) / n,
        )
    return out


def _summarize(stats, gates):
    return dict(
        windows={k: {f: _quantiles(v) for f, v in w.items()} for k, w in stats.items()},
        gates={k: wilson(int(v.sum()), len(v)) for k, v in gates.items()},
    )


def _draw_rows(date, stats, gates, timing, n):
    for i in range(n):
        row = dict(date=date, draw=i + 1, levelLead2001=int(timing["majority"]["levelLead2001"][i]))
        for policy, label in zip(POLICIES, ("Majority", "ScoreOnly", "Average", "Symmetric")):
            row["joint" + label] = int(gates[policy]["joint"][i])
            row["jointStrict" + label] = int(gates[policy]["jointStrict"][i])
        for policy, label in [("majority", "Majority"), ("average", "Average"), ("symmetric", "Symmetric")]:
            row["may" + label] = int(timing[policy]["mayAlert"][i])
            row["lead" + label] = int(timing[policy]["lead2001"][i])
            for k, prefix in zip(PERIODS, ("all", "recent")):
                w = stats[policy][k]
                row[prefix + label + "Quiet"] = int(w["ruleQuiet"][i])
                row[prefix + label + "BrierDelta"] = format(w["brierDelta"][i], ".15g")
                row[prefix + label + "LogLossDelta"] = format(w["logLossDelta"][i], ".15g")
                if policy == "average":
                    row[prefix + "PairedBrierDelta"] = format(w["pairedBrierDelta"][i], ".15g")
                    row[prefix + "PairedLogLossDelta"] = format(w["pairedLogLossDelta"][i], ".15g")
                    row[prefix + "LevelQuiet"] = int(w["levelQuiet"][i])
        row["symmetricJointWithPairedBrier"] = int(gates["symmetric"]["jointWithPairedBrier"][i])
        row["jointWithPairedBrier"] = int(gates["average"]["jointWithPairedBrier"][i])
        yield row


def _run(
    issues,
    calendar,
    baseline,
    origins,
    cohort,
    calibration,
    bank,
    seed,
    n,
    date,
    rows=None,
    draw_csv_path=None,
):
    shocks = draw_shocks(calibration, calendar, n, seed, BLOCK)
    score_keys = ("brierDelta", "logLossDelta", "pairedBrierDelta", "pairedLogLossDelta")

    def new_windows():
        return {
            k: dict(
                **{key: np.zeros(n) for key in score_keys},
                levelQuiet=np.zeros(n, int),
                ruleQuiet=np.zeros(n, int)
            )
            for k in PERIODS
        }

    names = ("majority", "average", "symmetric")
    stats = {p: new_windows() for p in names}
    leads = {e["onsetDate"]: {p: np.zeros(n, int) for p in ("level", *names)} for e in cohort}
    timing = {p: {} for p in names}
    for i, issue in enumerate(issues):
        donors = bank.before(calendar[issue.positions[0]])
        probs, levels, alerts = _evaluate_both(issue, shocks, donors)
        raw, level = probs[0], levels[0]
        y, reference = issue.target, issue.model.base[-1]
        if rows is not None:
            for label, mask in [("average", alerts[1]), ("symmetric", alerts[2])]:
                rows[i][label + "AddedAlerts"] = int((mask & ~alerts[0]).sum())
                rows[i][label + "RemovedAlerts"] = int((~mask & alerts[0]).sum())
        for policy, prob, alert in zip(names, probs, alerts):
            db, dl = _score_change(prob, reference, y)
            if policy != "majority":
                pair_db, pair_dl = _score_change(prob, raw, y)
            for k in issue.periods:
                w = stats[policy][k]
                w["brierDelta"] += db
                w["logLossDelta"] += dl
                if policy != "majority":
                    w["pairedBrierDelta"] += pair_db
                    w["pairedLogLossDelta"] += pair_dl
                if not y:
                    w["levelQuiet"] += level
                    w["ruleQuiet"] += alert
        onset = origins[issue.date]["onsetDate"]
        if y == 1 and onset in leads and "all" in issue.periods:
            lead = _episode_lead(issue.date, onset)
            for key, mask in zip(("level", *names), (level, *alerts)):
                leads[onset][key] = np.maximum(leads[onset][key], np.where(mask, lead, 0))
        if issue.date in (MAY, FEB):
            key = "may" if issue.date == MAY else "feb"
            for name, flag in zip(names, alerts):
                timing[name][key + "Alert"] = flag
                timing[name][key + "Extra"] = flag & ~level
    for key, windows in stats.items():
        timing[key].update(lead2001=leads[ONSET][key], levelLead2001=leads[ONSET]["level"])
        for k, w in windows.items():
            for field in score_keys:
                w[field] /= baseline[k]["n"]
            for field in ("brier", "logLoss"):
                w[field] = baseline[k][field] + w[field + "Delta"]
    stats["scoreOnly"] = {
        k: {**stats["average"][k], "ruleQuiet": stats["majority"][k]["ruleQuiet"]} for k in PERIODS
    }
    timing["scoreOnly"] = timing["majority"]
    held = {p: np.ones(n, bool) for p in POLICIES}
    for e in cohort:
        if e["coverage"] == "full" and e["onsetDate"] != ONSET:
            t = leads[e["onsetDate"]]
            for name in ("average", "symmetric"):
                held[name] &= t[name] >= t["majority"]
    gates = {}
    for policy, w in stats.items():
        g = _gates(w, timing[policy], baseline)
        g["pairedBrierAll"] = w["all"]["pairedBrierDelta"] < 0
        g["pairedBrierRecent"] = w["rolling120"]["pairedBrierDelta"] < 0
        g["pairedBrierBoth"] = g["pairedBrierAll"] & g["pairedBrierRecent"]
        g["jointWithPairedBrier"] = g["joint"] & g["pairedBrierBoth"]
        g["jointWithoutLostOtherLead"] = g["joint"] & held[policy]
        gates[policy] = g
    paired = _paired(gates["majority"]["joint"], gates["average"]["joint"])
    sym_paired = _paired(gates["majority"]["joint"], gates["symmetric"]["joint"])
    if rows is None:

        def rate(p, k):
            return wilson(int(gates[p][k].sum()), n)

        return dict(
            seed=seed,
            n=n,
            paired=paired,
            symmetricPaired=sym_paired,
            symmetricJoint=rate("symmetric", "joint"),
            symmetricPairedBrierBoth=rate("symmetric", "pairedBrierBoth"),
            symmetricJointWithPairedBrier=rate("symmetric", "jointWithPairedBrier"),
            majorityJoint=rate("majority", "joint"),
            averageJoint=rate("average", "joint"),
            scoreOnlyJoint=rate("scoreOnly", "joint"),
            pairedBrierBoth=rate("average", "pairedBrierBoth"),
            jointWithPairedBrier=rate("average", "jointWithPairedBrier"),
        )
    episodes = []
    for e in cohort:
        onset = e["onsetDate"]
        b, a = leads[onset]["majority"], leads[onset]["average"]
        eligible = [r for r in rows if r["target"] and origins[r["date"]]["onsetDate"] == onset]

        def observed_lead(key):
            return max((_episode_lead(r["date"], onset) for r in eligible if r[key]), default=None)

        episodes.append(
            dict(
                onsetDate=onset,
                coverage=e["coverage"],
                observedLevelLead=observed_lead("levelAlert"),
                observedMajorityLead=observed_lead("majorityAlert"),
                observedAverageLead=observed_lead("averageAlert"),
                majorityMisses=int((b == 0).sum()),
                averageMisses=int((a == 0).sum()),
                earlier=int((a > b).sum()),
                equal=int((a == b).sum()),
                later=int((a < b).sum()),
            )
        )
    _write_csv(draw_csv_path, _draw_rows(date, stats, gates, timing, n))
    return dict(
        paired=paired,
        symmetricPaired=sym_paired,
        policies={p: _summarize(stats[p], gates[p]) for p in POLICIES},
        episodes=episodes,
    )


def build_average_trial(
    expansion,
    momentum,
    legs,
    calibration,
    *,
    csv_path=None,
    draw_csv_path=None,
    draws=DRAWS,
    seed=SEED,
    replication_draws=REPLICATION_DRAWS,
    replication_seed=REPLICATION_SEED
):
    if min(draws, replication_draws) < 1 or seed == replication_seed:
        raise ValueError("Probability average replay needs independent seeds and positive draw counts")
    calendar, issues, live, baseline = _prepare(expansion, momentum, legs)
    bank = DonorBank.from_calibration(calibration)
    origins = {r["date"]: r for r in expansion["history"]}
    cohort = legs["windows"]["all"]["episodes"]
    rows = []
    for issue in issues:
        point = _observed(issue, bank.before(calendar[issue.positions[0]]))
        db, dl = _score_change(point["averageProbability"], point["probability"], issue.target)
        sym_db, sym_dl = _score_change(point["symmetricProbability"], point["probability"], issue.target)
        rows.append(
            dict(
                date=issue.date,
                target=issue.target,
                symmetricBrierChange=float(sym_db),
                symmetricLogLossChange=float(sym_dl),
                recent="rolling120" in issue.periods,
                **point,
                brierChange=float(db),
                logLossChange=float(dl)
            )
        )
    observed = _observed_windows(rows, baseline)
    args = issues, calendar, baseline, origins, cohort, calibration, bank
    summary = _run(*args, seed, draws, live.date, rows, draw_csv_path)
    repeat = _run(*args, replication_seed, replication_draws, live.date)
    latest = {
        k: expansion["latest"][k]
        for k in ("issueDate", "featureDate", "refitDate", "forecastStart", "forecastEnd", "available")
    }
    latest.update(_observed(live, bank.before(calendar[live.positions[0]])))
    _write_csv(csv_path, rows)
    return dict(
        spec={
            **SPEC,
            "seed": seed,
            "draws": draws,
            "replicationSeed": replication_seed,
            "replicationDraws": replication_draws,
        },
        baseline=baseline,
        observed=observed,
        months=rows,
        latest=latest,
        replication=repeat,
        **summary
    )
