"""Freeze a permit discount for each calendar contraction using only certified earlier spells."""

from collections import defaultdict
from dataclasses import dataclass
from itertools import chain

import numpy as np

from forecast_ledger import month_offset
from healthy_discount_trial import CUT
from high_risk_discount import _weak
from high_risk_trial import HIGH
from majority_trial import DonorBank, REPLICATION_DRAWS, REPLICATION_SEED, _confirmed, _paired, _write_csv
from path_calibration import draw_shocks
from path_simulation import BLOCK, DRAWS, MAY, SEED, _evaluate, _prepare, _price, wilson
from permit_taper_trial import SPEC as PARENT, WIDTHS, _cuts, permit_history
from segment_trial import _window_end, training_archive
from turning_releases import BUNDLED_RELEASES

CHOICES = ("hard", "narrow", "taper", "wide")
WIDTH = {"hard": 0.0, **WIDTHS}
WINDOWS = ("all", "rolling120", "earlier", "earlierWithoutMay2006")
OMIT = "2006-05-01"
PASS_RATE = 0.2909
SPEC = dict(
    id="expansion-onset-spell-walk-v1",
    parentId=PARENT["id"],
    selection="At the first dated negative reading, minimize the sum of monthly Brier losses across eligible earlier complete contractions, equivalent to the mean over their scored expansion months. Zero evidence or an exact tie favors the smallest width. Freeze until the first nonnegative reading. Outside a known negative spell use the hard rule.",
    choices=list(CHOICES),
    widths=[WIDTH[k] for k in CHOICES],
    certification="Training requires a complete forecast-archive spell, an observed nonnegative reset, a published NBER peak covering its final calendar issue, and full twelve-month outcomes. The latest of those dates must precede the new spell's first issue. An expansion origin's own peak announcement and outcome window must also be public by that lock. Training excludes the uncertified ongoing expansion.",
    pathSelection="Each simulated yield history reselects its own widths from its earlier certified losses. The two fixed seeds reuse the previous experiment's paths. Only yields are perturbed.",
    warning="A discount no larger than 25% applies only at raw risk of at least 40%. The repriced forecast stays at or above the 30% warning line. With a sub-30% current reading, a repriced lag still at or above 30% cannot support rising risk. The full warning and every inner donor vote are therefore invariant.",
    twoSpellSensitivity="Exploratory after inspecting the primary result. Use its locked width only when at least two distinct certified earlier spells each contain a forecast where a candidate and hard produced different probabilities. Otherwise retain hard. Recount informative spells separately on each yield path, including when removing May 2006 from training.",
    leaveOut="The earlier window omits May 2006 at scoring. A second sensitivity removes the same month from both past selection losses and evaluation; all other settings stay fixed.",
    guard="Legacy requires the 2001 extra lead, both full and recent 30% quiet-month caps (fixed and same path), and both unchanged-yield raw Brier ceilings. The prior joint adds strictly lower matched full and recent loss versus hard and majority and earlier loss no higher than majority. The requested joint also requires earlier loss after omitting May 2006 no higher than both hard and majority.",
    omittedIssue=OMIT,
    threshold=0.30,
    highThreshold=HIGH,
    maximumDiscount=CUT,
    targetPassRate=PASS_RATE,
)


@dataclass
class Spell:
    start: str
    observed_through: str
    end: str | None
    known_from: str | None
    rows: tuple


def _spell_calendar(history, rows, releases, last):
    """Find calendar runs independently of business-cycle labels and the expansion-only scoring mask."""
    first = rows[0]["date"]
    members = {row["date"]: row for row in rows}
    known = {r.origin: r for r in training_archive(rows, releases)}
    spans = {}
    for date, (growth, streak) in sorted(history.items()):
        if date > last:
            break
        if date < first or growth is None or growth >= 0 or not streak:
            continue
        start = month_offset(date, 1 - streak)
        spans.setdefault(start, []).append(date)
    spells = []
    for start, dates in spans.items():
        through = dates[-1]
        reset = month_offset(through, 1)
        next_growth = history.get(reset, (None, None))[0] if reset <= last else None
        ended = next_growth is not None and next_growth >= 0
        scored = tuple(members[d] for d in dates if d in members)
        # The covering peak establishes which origins were expansion months even when a spell
        # crossed a recession. An absent certificate never changes the evaluation membership.
        cover = next((r["announced"] for r in releases if r["peak"] >= through), None)
        available = None
        if start >= first and ended and cover and scored:
            labels = [known.get(r["date"]) for r in scored]
            if all(label is not None for label in labels):
                if any(label.target != row["target"] for label, row in zip(labels, scored)):
                    raise ValueError("NBER certificate disagrees with the scored expansion outcome")
                available = max(
                    reset, cover, _window_end(through).isoformat(), *(label.known for label in labels)
                )
        spells.append(Spell(start, through, through if ended else None, available, scored))
    return spells


def _eligible_indices(spells):
    return [
        [
            j
            for j, previous in enumerate(spells[:i])
            if previous.known_from and previous.known_from < spell.start
        ]
        for i, spell in enumerate(spells)
    ]


def _varying(row):
    return row["permitGrowth6"] is not None and -WIDTH["wide"] < row["permitGrowth6"] < 0 and _weak(row)


def _rates(row):
    rates, _ = _cuts(row, row["permitGrowth6"], row["contractionMonths"])
    return np.array([rates[m] for m in CHOICES]), rates["horizon"]


def _candidate_differences(row, raw):
    """Losses relative to the hard gate; common or ineligible forecasts contribute exact zeros."""
    rates, _ = _rates(row)
    p = np.where(raw[None, :] >= HIGH, raw[None, :] * (1 - rates[:, None]), raw[None, :])
    return (p - row["target"]) ** 2 - (raw - row["target"]) ** 2


def _select(spells, training, n, raw_for_date):
    losses, excluding_may, informative, informative_ex_may = [], [], [], []
    for spell in spells:
        total = np.zeros((len(CHOICES), n))
        omitted = np.zeros_like(total)
        info = np.zeros(n, dtype=bool)
        info_omitted = np.zeros_like(info)
        for row in spell.rows:
            if not _varying(row):
                continue
            raw = raw_for_date(row["date"])
            delta = _candidate_differences(row, raw)
            # A binary loss is strictly monotone in p at a fixed outcome.
            # Check the probabilities directly for the defining informative-month test.
            affects = _prob(raw, _rates(row)[0][-1]) != raw
            total += delta
            info |= affects
            if row["date"] != OMIT:
                omitted += delta
                info_omitted |= affects
        losses.append(total)
        excluding_may.append(omitted)
        informative.append(info)
        informative_ex_may.append(info_omitted)
    choices, refit_choices, confirmed_choices, confirmed_refits, records = [], [], [], [], []
    for i, indices in enumerate(training):
        zero = np.zeros((len(CHOICES), n))
        total = sum((losses[j] for j in indices), start=zero)
        total_ex_may = sum((excluding_may[j] for j in indices), start=zero)
        count = sum((informative[j] for j in indices), start=np.zeros(n, dtype=int))
        count_ex_may = sum((informative_ex_may[j] for j in indices), start=np.zeros(n, dtype=int))
        best = np.argmin(total, axis=0)
        refit = np.argmin(total_ex_may, axis=0)
        choices.append(best)
        refit_choices.append(refit)
        confirmed_choices.append(np.where(count >= 2, best, 0))
        confirmed_refits.append(np.where(count_ex_may >= 2, refit, 0))
        if n == 1:
            months = sum(len(spells[j].rows) for j in indices)
            choice = CHOICES[best[0]]
            s = spells[i]
            records.append(
                dict(
                    start=s.start,
                    end=s.end,
                    observedThrough=s.observed_through,
                    knownFrom=s.known_from,
                    trainingSpells=len(indices),
                    trainingMonths=months,
                    informativeSpells=int(count[0]),
                    confirmedChosen=CHOICES[confirmed_choices[i][0]],
                    lastTrainingKnown=max((spells[j].known_from for j in indices), default=None),
                    lastTrainingEnd=max((spells[j].end for j in indices), default=None),
                    chosen=choice,
                    selectedWidth=WIDTH[choice],
                    scoredMonths=len(s.rows),
                    trainingDifferences={
                        k: float(total[m, 0] / months) if months else None for m, k in enumerate(CHOICES)
                    },
                    changedVsHard=0,
                    scoredChangeVsHard=None,
                )
            )
    return choices, refit_choices, confirmed_choices, confirmed_refits, records


def _date_index(spells, rows):
    by_start = {s.start: i for i, s in enumerate(spells)}
    index = {}
    for r in rows:
        date = r.get("date", r.get("issueDate"))
        streak = r["contractionMonths"]
        index[date] = by_start.get(month_offset(date, 1 - streak)) if streak else None
    return index


def _observed(taper, spells, plans, index):
    rows = taper["months"]
    by_date = {r["date"]: r["probability"] for r in rows}
    choices, refits, confirmed_choices, confirmed_refits, folds = _select(
        spells, plans, 1, lambda d: np.array([by_date[d]])
    )
    sums = defaultdict(float)
    readings = []
    for r in [*rows, taper["latest"]]:
        d = r.get("date", r.get("issueDate"))
        i = index[d]
        selected = CHOICES[choices[i][0]] if i is not None else "hard"
        refit = CHOICES[refits[i][0]] if i is not None else "hard"
        confirmed = CHOICES[confirmed_choices[i][0]] if i is not None else "hard"
        confirmed_refit = CHOICES[confirmed_refits[i][0]] if i is not None else "hard"
        fold = folds[i] if i is not None else None
        row = dict(
            confirmedChosen=confirmed,
            confirmedProbability=r[confirmed + "Probability"],
            confirmedRefitProbability=r[confirmed_refit + "Probability"],
            informativeSpells=fold["informativeSpells"] if fold else 0,
            spellStart=fold["start"] if fold else None,
            chosen=selected,
            selectedWidth=WIDTH[selected],
            probability=r["probability"],
            hardProbability=r["hardProbability"],
            horizonProbability=r["horizonProbability"],
            walkProbability=r[selected + "Probability"],
            refitProbability=r[refit + "Probability"],
            walkAlert=r["majorityAlert"],
            levelAlert=r["levelAlert"],
            trainingMonths=fold["trainingMonths"] if fold else 0,
            trainingSpells=fold["trainingSpells"] if fold else 0,
        )
        if "date" not in r:
            latest = dict(issueDate=d, **row)
            continue
        y = r["target"]
        delta = (row["walkProbability"] - y) ** 2 - (r["hardProbability"] - y) ** 2
        if fold:
            sums[i] += delta
            fold["changedVsHard"] += int(row["walkProbability"] != r["hardProbability"])
        readings.append(dict(date=d, target=y, recent=r["recent"], **row))
    for i, fold in enumerate(folds):
        if fold["scoredMonths"]:
            fold["scoredChangeVsHard"] = sums[i] / fold["scoredMonths"]
    samples = _samples(readings)
    observed = {}
    for k, sample in samples.items():
        y = np.array([r["target"] for r in sample])
        scores = {}
        for m, field in (
            ("majority", "probability"),
            ("hard", "hardProbability"),
            ("horizon", "horizonProbability"),
            ("walk", "walkProbability"),
            ("refit", "refitProbability"),
            ("confirmed", "confirmedProbability"),
            ("confirmedRefit", "confirmedRefitProbability"),
        ):
            scores[m + "Brier"] = float(np.mean((np.array([r[field] for r in sample]) - y) ** 2))
        observed[k] = dict(
            n=len(y),
            quietN=int((y == 0).sum()),
            walkQuiet=sum(r["walkAlert"] for r in sample if not r["target"]),
            levelQuiet=sum(r["levelAlert"] for r in sample if not r["target"]),
            changedVsHard=sum(r["walkProbability"] != r["hardProbability"] for r in sample),
            changeVsHard=scores["walkBrier"] - scores["hardBrier"],
            changeVsHorizon=scores["walkBrier"] - scores["horizonBrier"],
            **scores
        )
    return readings, latest, folds, observed


def _samples(rows):
    earlier = [r for r in rows if not r["recent"]]
    return dict(
        all=rows,
        rolling120=[r for r in rows if r["recent"]],
        earlier=earlier,
        earlierWithoutMay2006=[r for r in earlier if r["date"] != OMIT],
    )


def _prob(raw, cut):
    return np.where(raw >= HIGH, raw * (1 - cut), raw)


def _run(issues, calendar, calibration, bank, rows, spells, plans, index, observed, batch, n, seed, date):
    shocks = draw_shocks(calibration, calendar, n, seed, BLOCK)
    issue_by_date = {i.date: i for i in issues}

    def raw_for_date(d):
        issue = issue_by_date[d]
        pair = shocks[issue.positions[-1]]
        return _price(issue.model, 3, pair[:, 1] - pair[:, 0])

    choices, refits, confirmed_choices, confirmed_refits, _ = _select(spells, plans, n, raw_for_date)
    selection_counts = {
        s.start: dict(zip(CHOICES, map(int, np.bincount(choice, minlength=len(CHOICES)))))
        for s, choice in zip(spells, choices)
    }
    measures = ("vsFixed", "vsHard", "vsMajority")
    methods = ("hard", "horizon", "walk", "refit", "confirmed", "confirmedRefit")
    losses = {k: {m: {f: np.zeros(n) for f in measures} for m in methods} for k in WINDOWS}
    level_quiet = {k: np.zeros(n, dtype=int) for k in WINDOWS}
    rule_quiet = {k: np.zeros(n, dtype=int) for k in WINDOWS}
    lead_level, lead_rule = np.zeros(n, dtype=int), np.zeros(n, dtype=int)
    may = None
    for issue, row in zip(issues, rows, strict=True):
        if row["date"] != issue.date:
            raise ValueError("Spell calibration and Treasury replay require identical forecast dates")
        raw, level, point, _ = _evaluate(issue, shocks)
        vote = _confirmed(issue, shocks, point, bank.before(calendar[issue.positions[0]]))
        if issue.date == MAY:
            may = vote
        if issue.onset_lead:
            np.maximum(lead_level, np.where(level, issue.onset_lead, 0), out=lead_level)
            np.maximum(lead_rule, np.where(vote, issue.onset_lead, 0), out=lead_rule)
        rates, horizon_rate = _rates(row)
        i = index[issue.date]
        hard = _prob(raw, rates[0])
        p = dict(
            confirmed=_prob(raw, rates[confirmed_choices[i]]) if i is not None else hard,
            confirmedRefit=_prob(raw, rates[confirmed_refits[i]]) if i is not None else hard,
            hard=hard,
            horizon=_prob(raw, horizon_rate),
            walk=_prob(raw, rates[choices[i]]) if i is not None else hard,
            refit=_prob(raw, rates[refits[i]]) if i is not None else hard,
        )
        # Candidate choice can vary by path and by lag. The 40% gate and 25% cap still
        # preserve all level and supplemental alarms, including each inner donor vote.
        y = row["target"]
        hard_loss = (hard - y) ** 2
        raw_loss = (raw - y) ** 2
        fixed_loss = (row["probability"] - y) ** 2
        keys = ["all", "rolling120" if row["recent"] else "earlier"]
        if not row["recent"] and issue.date != OMIT:
            keys.append("earlierWithoutMay2006")
        for k in keys:
            if not y:
                level_quiet[k] += level
                rule_quiet[k] += vote
            for m, prob in p.items():
                loss = (prob - y) ** 2
                losses[k][m]["vsHard"] += loss - hard_loss
                losses[k][m]["vsMajority"] += loss - raw_loss
                losses[k][m]["vsFixed"] += loss - fixed_loss
    for k in WINDOWS:
        for metrics in losses[k].values():
            for field in measures:
                metrics[field] /= observed[k]["n"]

    lead = may & (lead_rule >= 11) & (lead_rule > lead_level)
    quiet = {
        k: (rule_quiet[k] <= observed[k]["levelQuiet"]) & (rule_quiet[k] <= level_quiet[k]) for k in WINDOWS
    }
    ceiling = lead & quiet["all"] & quiet["rolling120"]

    def gates_for(m):
        all_, recent, earlier, without = (losses[k][m] for k in WINDOWS)
        legacy = ceiling & (all_["vsFixed"] <= 0) & (recent["vsFixed"] <= 0)
        all_better = (all_["vsHard"] < 0) & (all_["vsMajority"] < 0)
        recent_better = (recent["vsHard"] < 0) & (recent["vsMajority"] < 0)
        prior = legacy & all_better & recent_better & (earlier["vsMajority"] <= 0)
        ex_may = (without["vsMajority"] <= 0) & (without["vsHard"] <= 0)
        return dict(
            legacy=legacy,
            allBetter=all_better,
            recentBetter=recent_better,
            earlierNoWorse=earlier["vsMajority"] <= 0,
            earlyExMayNoWorse=ex_may,
            priorJoint=prior,
            joint=prior & ex_may,
        )

    candidate, horizon = gates_for("walk"), gates_for("horizon")
    checks = dict(
        lead=lead,
        quiet=quiet["all"] & quiet["rolling120"],
        ceiling=ceiling,
        quietAll=quiet["all"],
        quietRecent=quiet["rolling120"],
        quietEarlier=quiet["earlier"],
        **candidate,
        confirmedJoint=gates_for("confirmed")["joint"],
        confirmedLegacy=gates_for("confirmed")["legacy"],
        confirmedRefitJoint=gates_for("confirmedRefit")["joint"],
        refitJoint=gates_for("refit")["joint"],
        hardLegacy=gates_for("hard")["legacy"],
        horizonLegacy=horizon["legacy"],
        horizonPriorJoint=horizon["priorJoint"],
        horizonJoint=horizon["joint"]
    )
    counts = {k: wilson(int(mask.sum()), n) for k, mask in checks.items()}
    required = (n * 2909 + 9999) // 10000
    result = dict(
        n=n,
        seed=seed,
        gates=counts,
        pairedVsHorizon=_paired(horizon["joint"], candidate["joint"]),
        requiredPasses=required,
        thresholdMet=counts["joint"]["passed"] >= required,
        ceilingShortfall=max(0, required - counts["ceiling"]["passed"]),
        selectionCounts=selection_counts,
    )
    # Retain only fields used in the export, so the shocks can be released before the second seed runs.
    columns = dict(levelLead2001=lead_level, walkLead2001=lead_rule, mayAlert=may)
    for k, prefix in zip(WINDOWS, ("all", "recent", "earlier", "exMay")):
        columns[prefix + "LevelQuiet"] = level_quiet[k]
        columns[prefix + "WalkQuiet"] = rule_quiet[k]
        # Any candidate's fixed and majority loss differences can also be reconstructed
        # from its difference versus hard and the shared hard benchmark.
        for m in methods:
            fields = ("vsFixed", "vsMajority") if m == "hard" else ("vsHard",)
            for field in fields:
                key = m[0].upper() + m[1:]
                columns[prefix + key + field[0].upper() + field[1:]] = losses[k][m][field]
    columns.update(checks)

    def draw_rows():
        for j in range(n):
            line = dict(date=date, batch=batch, seed=seed, draw=j + 1)
            for col, values in columns.items():
                value = values[j]
                line[col] = format(value, ".15g") if isinstance(value, np.floating) else int(value)
            yield line

    return result, draw_rows()


def build_spell_walk_trial(
    expansion,
    momentum,
    legs,
    taper,
    calibration,
    *,
    permit_source=None,
    releases=None,
    csv_path=None,
    fold_csv_path=None,
    draw_csv_path=None,
    draws=DRAWS,
    seed=SEED,
    replication_draws=REPLICATION_DRAWS,
    replication_seed=REPLICATION_SEED
):
    if min(draws, replication_draws) < 1 or seed == replication_seed:
        raise ValueError("Spell walk requires two positive, independently seeded batches")
    calendar, issues, live, _ = _prepare(expansion, momentum, legs)
    rows = taper["months"]
    if [i.date for i in issues] != [r["date"] for r in rows] or live.date != taper["latest"]["issueDate"]:
        raise ValueError("Permit discount and expansion forecasts must use identical issue dates")
    history = permit_history(permit_source)
    for r in [*rows, taper["latest"]]:
        d = r.get("date", r.get("issueDate"))
        if history.get(d, (None, None)) != (r["permitGrowth6"], r["contractionMonths"]):
            raise ValueError("Permit history and forecast inputs disagree")
    releases = [r for r in (BUNDLED_RELEASES if releases is None else releases) if r["announced"] < live.date]
    spells = _spell_calendar(history, rows, releases, live.date)
    training = _eligible_indices(spells)
    index = _date_index(spells, [*rows, taper["latest"]])
    monthly, latest, folds, observed = _observed(taper, spells, training, index)
    bank = DonorBank.from_calibration(calibration)
    args = issues, calendar, calibration, bank, rows, spells, training, index, observed
    primary, main_rows = _run(*args, "primary", draws, seed, live.date)
    replication, replica_rows = _run(*args, "replication", replication_draws, replication_seed, live.date)
    _write_csv(csv_path, monthly)
    flat_folds = (
        dict(
            date=f["start"],
            **{k: v for k, v in f.items() if k != "trainingDifferences"},
            **{m + "TrainingVsHard": v for m, v in f["trainingDifferences"].items()}
        )
        for f in folds
    )
    _write_csv(fold_csv_path, flat_folds)
    _write_csv(draw_csv_path, chain(main_rows, replica_rows))
    episodes = {e["onsetDate"]: e for e in taper["episodes"]}
    case = episodes["2001-04-01"]
    warning = dict(
        levelLead2001=case["observedLevelLead"],
        walkLead2001=case["observedMajorityLead"],
        may2000Alert=next(r["walkAlert"] for r in monthly if r["date"] == MAY),
    )
    return dict(
        spec=dict(
            **SPEC,
            seed=seed,
            draws=draws,
            replicationSeed=replication_seed,
            replicationDraws=replication_draws
        ),
        folds=folds,
        months=monthly,
        latest=latest,
        observed=observed,
        warning=warning,
        primary=primary,
        replication=replication,
    )
