"""Expanding forecast-band calibration with a publication-dated outcome archive."""

from dataclasses import dataclass, replace
from datetime import date as calendar_date, timedelta

import numpy as np

from average_trial import _score_change, _summarize
from forecast_ledger import month_offset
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
from turning_releases import BUNDLED_RELEASES, SOURCE_URL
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


EDGES = (0.0, 0.1, 0.2, 0.3, 0.4, 1.0)
PRIOR_N = 24
FLOOR = 1e-6
SPEC = dict(
    id="expansion-onset-segment-calibration-v1",
    parentId=VOTE_SPEC["id"],
    edges=list(EDGES),
    priorN=PRIOR_N,
    threshold=0.3,
    confirmation=0.5,
    blockMonths=BLOCK,
    donorMonths=4,
    probabilityFloor=FLOOR,
    sourceUrl=SOURCE_URL,
    labelRule="A historical origin must lie after the previous trough through the next peak, inclusive. Its entire twelve-month outcome window must have ended and the NBER announcement of that peak must precede the first day of the forecast issue. The first month after the peak is the recession onset.",
    calibration="Group earlier replayed raw forecasts by their original probability. In each band add the sum of outcome minus raw probability divided by the number of eligible origins plus 24. Empty bands preserve the raw score. Clip at one millionth and one minus one millionth for finite log scores.",
    alarm="Recalculate the level and pace tests with the issue-date calibration, holding its table fixed over the four input months and all simulated histories. Retain the original Treasury leg test and strict donor majority.",
    comparison="Both policies use the original observed raw Brier and false-alert references and the raw 30% comparison on each path. Strict paired improvement also requires both Brier scores to be lower than the majority model on that path.",
)


def _band(risk):
    return np.searchsorted(EDGES[1:-1], risk, side="right")


@dataclass(frozen=True)
class Label:
    origin: str
    known: str
    probability: float
    target: int
    peak: str


def _window_end(origin):
    return calendar_date.fromisoformat(month_offset(origin, 13)) - timedelta(days=1)


def training_archive(history, releases, complete_cycles=False):
    """The NBER expansion certificate supplies both the eligible origin and its binary outcome."""
    records = []
    for episode in releases:
        trough, peak = episode["previousTrough"], episode["peak"]
        rows = [r for r in history if trough < r["date"] <= peak and r["probability"] is not None]
        if not rows:
            continue
        # The parent engine independently checks that all archive origins are unique and in order.
        if complete_cycles and len(rows) != _episode_lead(trough, peak):
            continue
        onset = calendar_date.fromisoformat(month_offset(peak, 1))
        certificate = episode["announced"]
        if complete_cycles:
            certificate = max(certificate, _window_end(peak).isoformat())
        for row in rows:
            origin, risk = row["date"], row["probability"]
            end = _window_end(origin)
            known = max(end.isoformat(), certificate)
            records.append(Label(origin, known, risk, int(onset <= end), peak))
    return records


@dataclass
class BandTable:
    bands: list
    offsets: np.ndarray
    training_n: int
    last_issue: str | None
    last_known: str | None

    @classmethod
    def before(cls, archive, issue):
        eligible = [r for r in archive if r.known < issue]
        buckets = [[] for _ in EDGES[1:]]
        for r in eligible:
            buckets[_band(r.probability)].append(r)
        bands = []
        for i, bucket in enumerate(buckets):
            n = len(bucket)
            positives = sum(r.target for r in bucket)
            total_raw = sum(r.probability for r in bucket)
            bands.append(
                dict(
                    index=i,
                    lower=EDGES[i],
                    upper=EDGES[i + 1],
                    n=n,
                    positives=positives,
                    meanRaw=total_raw / n if n else None,
                    correction=(positives - total_raw) / (n + PRIOR_N),
                    lastIssue=max((r.origin for r in bucket), default=None),
                    lastKnownDate=max((r.known for r in bucket), default=None),
                )
            )
        return cls(
            bands,
            np.array([b["correction"] for b in bands]),
            len(eligible),
            max((r.origin for r in eligible), default=None),
            max((r.known for r in eligible), default=None),
        )

    def apply(self, raw):
        return np.clip(raw + self.offsets[_band(raw)], FLOOR, 1 - FLOOR)


def _prior_performance(archive, tables):
    """Only the primary forecast that could have been issued at the old origin earns evidence."""
    scores = []
    for r in archive:
        original_table = tables.get(r.origin)
        if original_table is None:
            original_table = BandTable.before(archive, r.origin)
        revised = original_table.apply(r.probability)
        change = (revised - r.probability) * (revised + r.probability - 2 * r.target)
        scores.append((r.known, _band(r.probability), float(change)))
    return scores


def _earn(table, date, performance):
    sums = np.zeros(len(table.bands))
    for known, index, score in performance:
        if known < date:
            sums[index] += score
    offsets = np.where(sums < 0, table.offsets, 0.0)
    bands = [
        {
            **b,
            "primaryCorrection": b["correction"],
            "correction": float(offsets[i]),
            "priorBrierChangeSum": float(sums[i]),
            "active": bool(sums[i] < 0),
        }
        for i, b in enumerate(table.bands)
    ]
    return replace(table, bands=bands, offsets=offsets)


def _prices(issue, shocks, donors, table):
    raw, level, rule, _ = _evaluate(issue, shocks)

    def corrected(index, readings):
        return table.apply(_price(issue.model, index, readings[:, 1] - readings[:, 0]))

    calibrated, cal_level, cal_rule, _ = _evaluate_prices(issue, shocks, corrected)
    # A new calibrated point can still receive confirmation from the original donor votes.
    support = _confirmed(issue, shocks, rule | cal_rule, donors)
    return raw, calibrated, level, cal_level, rule & support, cal_rule & support


def _observed(issue, donors, table):
    keys = (
        "probability",
        "calibratedProbability",
        "levelAlert",
        "calibratedLevelAlert",
        "majorityAlert",
        "calibratedAlert",
    )
    point = dict.fromkeys(keys)
    if issue.model.base[-1] is not None:
        values = _prices(replace(issue, positions=np.arange(4)), np.zeros((4, 1, 2)), donors, table)
        point.update({k: v.item() for k, v in zip(keys, values)})
    p = point["probability"]
    b = table.bands[_band(p)] if p is not None else {}
    return dict(
        **point,
        probabilityChange=point["calibratedProbability"] - p if p is not None else None,
        donors=len(donors),
        trainingN=table.training_n,
        bandIndex=b.get("index"),
        bandN=b.get("n"),
        bandPositives=b.get("positives"),
        bandMeanRaw=b.get("meanRaw"),
        bandResidualCorrection=b.get("correction"),
        lastTrainingIssue=table.last_issue,
        lastTrainingKnownDate=table.last_known
    )


def _observed_windows(rows, baseline):
    result = {}
    for k in PERIODS:
        subset = [r for r in rows if k == "all" or r["recent"]]
        n = len(subset)
        quiet = [r for r in subset if not r["target"]]
        onset = [r for r in subset if r["target"]]
        db = sum(r["brierChange"] for r in subset) / n
        dl = sum(r["logLossChange"] for r in subset) / n
        ref = baseline[k]
        result[k] = dict(
            n=n,
            quietN=len(quiet),
            onsetN=len(onset),
            rawBrier=ref["brier"],
            calibratedBrier=ref["brier"] + db,
            brierChange=db,
            rawLogLoss=ref["logLoss"],
            calibratedLogLoss=ref["logLoss"] + dl,
            logLossChange=dl,
            rawQuiet=sum(r["majorityAlert"] for r in quiet),
            calibratedQuiet=sum(r["calibratedAlert"] for r in quiet),
            levelQuiet=sum(r["levelAlert"] for r in quiet),
            quietContribution=sum(r["brierChange"] for r in quiet) / n,
            onsetContribution=sum(r["brierChange"] for r in onset) / n,
        )
    return result


def _draw_rows(date, stats, timing, gates, earned_paths):
    for i in range(len(gates["majority"]["joint"])):
        r = dict(date=date, draw=i + 1, levelLead2001=int(timing["majority"]["levelLead2001"][i]))
        for method in ("majority", "scoreOnly", "calibrated"):
            label = method[0].upper() + method[1:]
            for gate in ("joint", "jointStrict"):
                r[gate + label] = int(gates[method][gate][i])
            if method == "scoreOnly":
                continue
            r["may" + label] = int(timing[method]["mayAlert"][i])
            r["lead" + label] = int(timing[method]["lead2001"][i])
            for k, prefix in zip(PERIODS, ("all", "recent")):
                w = stats[method][k]
                r[prefix + label + "Quiet"] = int(w["ruleQuiet"][i])
                for field in ("BrierDelta", "LogLossDelta"):
                    r[prefix + label + field] = format(w[field[0].lower() + field[1:]][i], ".15g")
                    if method == "calibrated":
                        r[prefix + "Paired" + field] = format(w["paired" + field][i], ".15g")
                if method == "calibrated":
                    r[prefix + "LevelQuiet"] = int(w["levelQuiet"][i])
        for gate in ("jointWithPairedBrier", "jointPairedOnly"):
            r[gate] = int(gates["calibrated"][gate][i])
        for k, values in earned_paths.items():
            value = values[i].item()
            r[k] = format(value, ".15g") if isinstance(value, float) else int(value)
        yield r


def _run(
    issues,
    calendar,
    baseline,
    lookup,
    cohort,
    origins,
    calibration,
    bank,
    seed,
    n,
    date,
    rows=None,
    draw_sink=None,
):
    shocks = draw_shocks(calibration, calendar, n, seed, BLOCK)
    names = ("majority", "calibrated")
    score_keys = ("brierDelta", "logLossDelta", "pairedBrierDelta", "pairedLogLossDelta")
    stats = {
        p: {
            k: {
                **{s: np.zeros(n) for s in score_keys},
                "ruleQuiet": np.zeros(n, int),
                "levelQuiet": np.zeros(n, int),
            }
            for k in PERIODS
        }
        for p in names
    }
    leads = {e["onsetDate"]: {k: np.zeros(n, int) for k in ("level", *names)} for e in cohort}
    timing = {p: {} for p in names}
    for i, issue in enumerate(issues):
        table = lookup[issue.date]
        donors = bank.before(calendar[issue.positions[0]])
        raw, cal, level, _, voted, calibrated = _prices(issue, shocks, donors, table)
        y = issue.target
        raw_db, raw_dl = _score_change(raw, issue.model.base[-1], y)
        cal_db, cal_dl = _score_change(cal, issue.model.base[-1], y)
        pair_db, pair_dl = _score_change(cal, raw, y)
        for k in issue.periods:
            b, c = stats["majority"][k], stats["calibrated"][k]
            b["brierDelta"] += raw_db
            b["logLossDelta"] += raw_dl
            c["brierDelta"] += cal_db
            c["logLossDelta"] += cal_dl
            c["pairedBrierDelta"] += pair_db
            c["pairedLogLossDelta"] += pair_dl
            if not y:
                b["levelQuiet"] += level
                c["levelQuiet"] += level
                b["ruleQuiet"] += voted
                c["ruleQuiet"] += calibrated
        onset = origins[issue.date]["onsetDate"]
        if y and onset in leads and "all" in issue.periods:
            lead = _episode_lead(issue.date, onset)
            for key, mask in zip(("level", *names), (level, voted, calibrated)):
                leads[onset][key] = np.maximum(leads[onset][key], np.where(mask, lead, 0))
        if issue.date in (MAY, FEB):
            tag = "may" if issue.date == MAY else "feb"
            for key, mask in zip(names, (voted, calibrated)):
                timing[key][tag + "Alert"] = mask
                timing[key][tag + "Extra"] = mask & ~level
        if rows is not None:
            rows[i]["calibratedAddedAlerts"] = int((calibrated & ~voted).sum())
            rows[i]["calibratedRemovedAlerts"] = int((voted & ~calibrated).sum())

    held = np.ones(n, bool)
    for e in cohort:
        if e["onsetDate"] != ONSET and e["coverage"] == "full":
            ep = leads[e["onsetDate"]]
            held &= ep["calibrated"] >= ep["majority"]
    for method, windows in stats.items():
        timing[method].update(lead2001=leads[ONSET][method], levelLead2001=leads[ONSET]["level"])
        for k, w in windows.items():
            for field in score_keys:
                w[field] /= baseline[k]["n"]
            for field in ("brier", "logLoss"):
                w[field] = baseline[k][field] + w[field + "Delta"]

    stats["scoreOnly"] = {
        k: {**stats["calibrated"][k], "ruleQuiet": stats["majority"][k]["ruleQuiet"]} for k in PERIODS
    }
    timing["scoreOnly"] = timing["majority"]
    gates = {}
    for method, windows in stats.items():
        g = _gates(windows, timing[method], baseline)
        g["pairedBrierAll"] = windows["all"]["pairedBrierDelta"] < 0
        g["pairedBrierRecent"] = windows["rolling120"]["pairedBrierDelta"] < 0
        g["pairedBrierBoth"] = g["pairedBrierAll"] & g["pairedBrierRecent"]
        g["jointPairedOnly"] = g["lead"] & g["quietBoth"] & g["pairedBrierBoth"]
        g["jointWithPairedBrier"] = g["joint"] & g["pairedBrierBoth"]
        g["jointWithoutLostOtherLead"] = g["joint"] & (held if method == "calibrated" else True)
        gates[method] = g
    paired = _paired(gates["majority"]["joint"], gates["calibrated"]["joint"])
    if rows is None:

        def rate(method, gate):
            return wilson(int(gates[method][gate].sum()), n)

        return dict(
            seed=seed,
            n=n,
            paired=paired,
            majorityJoint=rate("majority", "joint"),
            scoreOnlyJoint=rate("scoreOnly", "joint"),
            calibratedJoint=rate("calibrated", "joint"),
            pairedBrierBoth=rate("calibrated", "pairedBrierBoth"),
            jointWithPairedBrier=rate("calibrated", "jointWithPairedBrier"),
            jointPairedOnly=rate("calibrated", "jointPairedOnly"),
        )
    episodes = []
    for e in cohort:
        onset = e["onsetDate"]
        b, c = leads[onset]["majority"], leads[onset]["calibrated"]
        group = [r for r in rows if r["target"] and r["onsetDate"] == onset]

        def first_lead(field):
            return max((r["monthsToOnset"] for r in group if r[field]), default=None)

        episodes.append(
            dict(
                onsetDate=onset,
                coverage=e["coverage"],
                observedLevelLead=first_lead("levelAlert"),
                observedMajorityLead=first_lead("majorityAlert"),
                observedCalibratedLead=first_lead("calibratedAlert"),
                majorityMisses=int((b == 0).sum()),
                calibratedMisses=int((c == 0).sum()),
                earlier=int((c > b).sum()),
                equal=int((b == c).sum()),
                later=int((c < b).sum()),
            )
        )
    if draw_sink is not None:
        draw_sink(stats, timing, gates)
    return dict(
        paired=paired, policies={p: _summarize(stats[p], g) for p, g in gates.items()}, episodes=episodes
    )


def build_segment_trial(
    expansion,
    momentum,
    legs,
    calibration,
    *,
    releases=None,
    csv_path=None,
    draw_csv_path=None,
    draws=DRAWS,
    seed=SEED,
    replication_draws=REPLICATION_DRAWS,
    replication_seed=REPLICATION_SEED
):
    if min(draws, replication_draws) < 1 or seed == replication_seed:
        raise ValueError("Segment calibration requires independent seeds and positive draw counts")
    if releases is None:
        releases = BUNDLED_RELEASES
    calendar, issues, live, baseline = _prepare(expansion, momentum, legs)
    releases = [r for r in releases if r["announced"] < live.date]
    origins = {r["date"]: r for r in expansion["history"]}
    bank = DonorBank.from_calibration(calibration)

    def experiment(mode, draw_sink=None):
        archive = training_archive(expansion["history"], releases, mode == "complete")
        lookup = {issue.date: BandTable.before(archive, issue.date) for issue in [*issues, live]}
        if mode == "earned":
            performance = _prior_performance(archive, lookup)
            lookup = {d: _earn(t, d, performance) for d, t in lookup.items()}
        rows = []
        for issue in issues:
            point = _observed(issue, bank.before(calendar[issue.positions[0]]), lookup[issue.date])
            if mode == "earned":
                band = lookup[issue.date].bands[point["bandIndex"]]
                point["earnedBandLossSum"] = band["priorBrierChangeSum"]
            db, dl = _score_change(point["calibratedProbability"], point["probability"], issue.target)
            origin = origins[issue.date]
            rows.append(
                dict(
                    date=issue.date,
                    target=issue.target,
                    recent="rolling120" in issue.periods,
                    onsetDate=origin["onsetDate"],
                    monthsToOnset=origin["monthsToOnset"],
                    brierChange=float(db),
                    logLossChange=float(dl),
                    **point
                )
            )
        args = (
            issues,
            calendar,
            baseline,
            lookup,
            legs["windows"]["all"]["episodes"],
            origins,
            calibration,
            bank,
        )
        main = _run(*args, seed, draws, live.date, rows, draw_sink)
        repeat = _run(*args, replication_seed, replication_draws, live.date)
        table = lookup[live.date]
        result = dict(observed=_observed_windows(rows, baseline), replication=repeat, **main)
        latest = {
            k: expansion["latest"][k]
            for k in ("issueDate", "featureDate", "refitDate", "forecastStart", "forecastEnd", "available")
        }
        latest.update(_observed(live, bank.before(calendar[live.positions[0]]), table), bands=table.bands)
        if mode == "primary":
            return dict(latest=latest, months=rows, **result)
        summary = dict(
            observed=result["observed"],
            paired=result["paired"],
            replication=repeat,
            gates=result["policies"]["calibrated"]["gates"],
            episodes=result["episodes"],
            trainingN=table.training_n,
        )
        if mode == "complete":
            return {**summary, "cycleCount": len({r.peak for r in archive if r.known < live.date})}
        return {
            **summary,
            "bands": table.bands,
            "activeBands": sum(b["active"] for b in table.bands),
            "latest": latest,
        }, rows

    earned_paths = {}

    def capture_earned(stats, timing, gates):
        g = gates["calibrated"]
        earned_paths.update(
            earnedJoint=g["joint"],
            earnedJointWithPairedBrier=g["jointWithPairedBrier"],
            earnedLead=timing["calibrated"]["lead2001"],
            earnedMay=timing["calibrated"]["mayAlert"],
        )
        for k, label in zip(PERIODS, ("all", "recent")):
            w = stats["calibrated"][k]
            for field in ("BrierDelta", "PairedBrierDelta", "RuleQuiet"):
                earned_paths[label + "Earned" + field] = w[field[0].lower() + field[1:]]

    def write_main(stats, timing, gates):
        _write_csv(draw_csv_path, _draw_rows(live.date, stats, timing, gates, earned_paths))

    earned, earned_rows = experiment("earned", capture_earned if draw_csv_path is not None else None)
    main = experiment("primary", write_main if draw_csv_path is not None else None)
    for r, e in zip(main["months"], earned_rows, strict=True):
        r.update(
            earnedProbability=e["calibratedProbability"],
            earnedAlert=e["calibratedAlert"],
            earnedBandLossSum=e["earnedBandLossSum"],
        )
    _write_csv(csv_path, main["months"])
    return dict(
        spec={
            **SPEC,
            "seed": seed,
            "draws": draws,
            "replicationSeed": replication_seed,
            "replicationDraws": replication_draws,
            "announcements": releases,
        },
        baseline=baseline,
        completeCycles=experiment("complete"),
        earnedCalibration=earned,
        **main
    )
