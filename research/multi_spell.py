"""Each certified permit contraction casts one vote on how to price the next spell."""

from itertools import chain

import numpy as np

from band_confirmation import SPEC as BAND_SPEC, _macro_support, _score_guards, _warning
from majority_trial import DonorBank, _confirmed, _paired, _write_csv
from path_calibration import draw_shocks
from path_simulation import BLOCK, MAY, ONSET, _evaluate, _prepare, _price, wilson
from permit_taper_trial import permit_history
from spell_walk_trial import (
    CHOICES,
    OMIT,
    WIDTH,
    WINDOWS,
    _candidate_differences,
    _date_index,
    _eligible_indices,
    _prob,
    _rates,
    _samples,
    _spell_calendar,
    _varying,
)
from turning_releases import BUNDLED_RELEASES

SPEC = dict(
    id="expansion-onset-multi-spell-v1",
    parentId=BAND_SPEC["id"],
    omittedIssue=OMIT,
    targetPassRate=BAND_SPEC["targetPassRate"],
    minimumInformativeSpells=2,
    choices=list(CHOICES),
    widths={k: WIDTH[k] for k in CHOICES},
    design="Before replay, give each certified informative contraction one equally weighted forecast. Each chooses the width minimizing its own sum of Brier errors (ties favor the narrower width). Average their probabilities, with a hard-screen fallback below two informative spells. No additional parameters are fitted.",
    certification="At the new spell's first issue, use only previously completed calendar spells whose full outcomes and covering NBER peak were public before the lock. Exclude May 2006 from all primary selections. Count a spell only when at least one of its retained forecasts differs between widths on that same rate path.",
    scoring="The primary joint uses the preceding study's observed and same-path false-alarm caps, 2001 warning and Brier comparisons. A stricter deletion check additionally removes May 2006 from full-sample scoring and repeats its matched and fixed score gates.",
    warning=BAND_SPEC["warning"],
)
SAMPLES = (*WINDOWS, "allWithoutMay2006")
FIELDS = ("probability", "rawProbability", "hardProbability", "oldRefitProbability", "withMayProbability")


def _training(spells, plans, n, price, observed=False):
    """Local optima are estimated separately. Total losses are used only for the old control."""
    stats = []
    for spell in spells:
        # Axis zero indexes each policy. Compare common rows by exact paired differences.
        full = np.zeros((len(CHOICES), n))
        without = np.zeros_like(full)
        full_info = np.zeros(n, bool)
        ex_info = np.zeros(n, bool)
        months = []
        for row in spell.rows:
            if not _varying(row):
                continue
            diff = _candidate_differences(row, price(row["date"]))
            affects = np.any(diff != 0, axis=0)
            full += diff
            full_info |= affects
            if row["date"] != OMIT:
                without += diff
                ex_info |= affects
            if observed and affects[0]:
                months.append(
                    dict(
                        date=row["date"],
                        target=row["target"],
                        probability=row["probability"],
                        permitGrowth6=row["permitGrowth6"],
                        lossChangeVsHard=_columns(diff[:, 0]),
                    )
                )
        stats.append((full, without, full_info, ex_info, months))

    locked, folds = [], []
    for i, indices in enumerate(plans):
        votes = np.zeros((len(CHOICES), n), int)
        inclusive = np.zeros_like(votes)
        total = np.zeros((len(CHOICES), n))
        total_ex = np.zeros_like(total)
        donors = []
        for j in indices:
            full, without, info, ex_info, months = stats[j]
            with_choice, ex_choice = full.argmin(axis=0), without.argmin(axis=0)
            for k in range(len(CHOICES)):
                inclusive[k] += info & (with_choice == k)
                votes[k] += ex_info & (ex_choice == k)
            total += full
            total_ex += without
            if observed and info[0]:
                donors.append(
                    dict(
                        start=spells[j].start,
                        knownFrom=spells[j].known_from,
                        months=[r["date"] for r in months],
                        withMayChoice=CHOICES[with_choice[0]],
                        withoutMayChoice=CHOICES[ex_choice[0]] if ex_info[0] else None,
                        withMayLoss=_columns(full[:, 0]),
                        withoutMayLoss=_columns(without[:, 0]),
                    )
                )
        old_refit = np.where(votes.sum(axis=0) >= 2, total_ex.argmin(axis=0), 0)
        locked.append((votes, inclusive, old_refit))
        if observed:
            s = spells[i]
            folds.append(
                dict(
                    start=s.start,
                    end=s.end,
                    knownFrom=s.known_from,
                    trainingSpells=len(indices),
                    lastTrainingKnown=max((spells[j].known_from for j in indices), default=None),
                    informativeSpells=int(votes.sum()),
                    votes=_columns(votes[:, 0]),
                    withMayVotes=_columns(inclusive[:, 0]),
                    pooledWithoutMay=CHOICES[old_refit[0]],
                    pooledWithMay=CHOICES[total.argmin()] if inclusive.sum() >= 2 else "hard",
                    contributors=donors,
                )
            )
    return locked, folds, stats


def _columns(values):
    return {k: v.item() for k, v in zip(CHOICES, values, strict=True)}


def _blended_cut(rates, votes):
    # Average relative cuts, equivalent to averaging forecasts on this issue with a common
    # raw probability. Evaluating the cut first preserves exact equality when all cuts agree.
    count = votes.sum(axis=0)
    mean = (rates @ votes) / np.maximum(1, count)
    return np.where(count >= 2, mean, rates[0])


def _blend(raw, rates, votes):
    return _prob(raw, _blended_cut(rates, votes))


def _forecasts(raw, row, lock):
    rates = _rates(row)[0]
    hard = _prob(raw, rates[0])
    if lock is None:
        return hard, raw, hard, hard, hard
    votes, inclusive, old_refit = lock
    return _blend(raw, rates, votes), raw, hard, _prob(raw, rates[old_refit]), _blend(raw, rates, inclusive)


def _historical(taper, parent, spells, plans, index):
    trows = taper["months"]
    by_date = {r["date"]: np.array([r["probability"]]) for r in trows}
    locks, folds, stats = _training(spells, plans, 1, by_date.__getitem__, observed=True)
    rows = []
    for r, prior in zip([*trows, taper["latest"]], [*parent["months"], parent["latest"]], strict=True):
        d = r.get("date", r.get("issueDate"))
        i = index[d]
        if r["probability"] is None:
            results = dict.fromkeys(FIELDS)
            alert = None
        else:
            values = _forecasts(np.array([r["probability"]]), r, locks[i] if i is not None else None)
            results = {k: float(v[0]) for k, v in zip(FIELDS, values, strict=True)}
            alert = bool(_warning(r["majorityAlert"], results["probability"], "primary", _macro_support(r)))
        record = dict(
            spellStart=spells[i].start if i is not None else None,
            informativeSpells=folds[i]["informativeSpells"] if i is not None else 0,
            alert=alert,
            levelAlert=r["levelAlert"],
            priorAlert=prior["primaryAlert"],
            **results
        )
        if "date" in r:
            rows.append(dict(date=d, target=r["target"], recent=r["recent"], **record))
        else:
            latest = dict(issueDate=d, **record)
    samples = _samples(rows)
    samples["allWithoutMay2006"] = [r for r in rows if r["date"] != OMIT]
    observed = {}
    for k, sample in samples.items():
        y = np.array([r["target"] for r in sample])
        labels = ("probabilityBrier", "majorityBrier", "hardBrier", "oldRefitBrier", "withMayBrier")
        scores = {
            label: float(np.mean((np.array([r[f] for r in sample]) - y) ** 2))
            for label, f in zip(labels, FIELDS, strict=True)
        }
        observed[k] = dict(
            n=len(sample),
            positiveN=int(y.sum()),
            levelQuiet=sum(r["levelAlert"] for r in sample if not r["target"]),
            quiet=sum(r["alert"] for r in sample if not r["target"]),
            hits=sum(r["alert"] for r in sample if r["target"]),
            **scores
        )
    episodes = []
    for ep in parent["episodes"]:
        lead = max(
            (
                r["monthsToOnset"]
                for r, p in zip(trows, rows, strict=True)
                if r["onsetDate"] == ep["onsetDate"] and r["target"] and p["alert"]
            ),
            default=None,
        )
        episodes.append(
            dict(
                onsetDate=ep["onsetDate"],
                coverage=ep["coverage"],
                levelLead=ep["levelLead"],
                priorLead=ep["primaryLead"],
                lead=lead,
            )
        )
    i = index[OMIT]
    prior = next(r for r in trows if r["date"] == OMIT)
    loss = _candidate_differences(prior, by_date[OMIT])[:, 0]
    influence = dict(
        date=OMIT,
        spellStart=spells[i].start,
        knownFrom=spells[i].known_from,
        target=prior["target"],
        probability=prior["probability"],
        permitGrowth6=prior["permitGrowth6"],
        contractionMonths=prior["contractionMonths"],
        lossChangeVsHard=_columns(loss),
        cohort=stats[i][4],
    )
    return rows, latest, folds, observed, episodes, influence


def _run(batch, parent, issues, calendar, calibration, bank, trows, spells, plans, index, live_date):
    n, seed = parent[batch]["n"], parent[batch]["seed"]
    shocks = draw_shocks(calibration, calendar, n, seed, BLOCK)
    by_date = {i.date: i for i in issues}

    def price(d):
        issue = by_date[d]
        end = shocks[issue.positions[-1]]
        return _price(issue.model, 3, end[:, 1] - end[:, 0])

    locks, _, _ = _training(spells, plans, n, price)
    names = ("candidate", "oldRefit", "withMay")
    losses = {m: {k: np.zeros((3, n)) for k in SAMPLES} for m in names}
    counts = {m: np.zeros((2, n), int) for m in (*names, "level")}
    leads = {m: np.zeros(n, int) for m in counts}
    may = {}
    for issue, r in zip(issues, trows, strict=True):
        if issue.date != r["date"]:
            raise ValueError("Permit votes and yield paths require aligned forecast issues")
        raw, level, point, _ = _evaluate(issue, shocks)
        base = _confirmed(issue, shocks, point, bank.before(calendar[issue.positions[0]]))
        i = index[issue.date]
        p, _, hard, old, inclusive = _forecasts(raw, r, locks[i] if i is not None else None)
        y = r["target"]
        refs = np.array([np.broadcast_to((r["probability"] - y) ** 2, (n,)), (hard - y) ** 2, (raw - y) ** 2])
        samples = ["all", "rolling120" if r["recent"] else "earlier"]
        if issue.date != OMIT:
            samples.append("allWithoutMay2006")
            if not r["recent"]:
                samples.append("earlierWithoutMay2006")
        flags = {"level": level}
        for name, prob in zip(names, (p, old, inclusive), strict=True):
            difference = (prob - y) ** 2 - refs
            for k in samples:
                losses[name][k] += difference
            flags[name] = _warning(base, prob, "primary", _macro_support(r))
        for name, alarm in flags.items():
            if not y:
                counts[name][0] += alarm
                if r["recent"]:
                    counts[name][1] += alarm
            if r["onsetDate"] == ONSET and y:
                np.maximum(leads[name], alarm * int(r["monthsToOnset"]), out=leads[name])
            if issue.date == MAY:
                may[name] = alarm
    full_cap = np.minimum(counts["level"][0], parent["observed"]["all"]["levelQuiet"])
    recent_cap = np.minimum(counts["level"][1], parent["observed"]["rolling120"]["levelQuiet"])

    def decisions(name):
        score = _score_guards(losses[name])
        lead = may[name] & (leads[name] >= 11) & (leads[name] > leads["level"])
        quiet = (counts[name][0] <= full_cap) & (counts[name][1] <= recent_cap)
        return lead, quiet, score, lead & quiet & score

    lead, quiet, score, joint = decisions("candidate")
    old_joint, with_may_joint = decisions("oldRefit")[-1], decisions("withMay")[-1]
    if int(old_joint.sum()) != parent[batch]["rules"]["primary"]["gates"]["refitJoint"]["passed"]:
        raise ValueError("The deleted-month control does not reproduce the prior band-check trial")
    loss = losses["candidate"]

    def improves_both_benchmarks(k):
        return (loss[k][1] < 0) & (loss[k][2] < 0)

    omitted_full = (loss["allWithoutMay2006"][0] <= 0) & improves_both_benchmarks("allWithoutMay2006")
    gates = dict(
        lead=lead,
        quiet=quiet,
        scores=score,
        joint=joint,
        oldRefitJoint=old_joint,
        withMayJoint=with_may_joint,
        fullBetter=improves_both_benchmarks("all"),
        recentBetter=improves_both_benchmarks("rolling120"),
        earlyExMayNoWorse=(loss["earlierWithoutMay2006"][1:] <= 0).all(axis=0),
        fullyOmittedJoint=joint & omitted_full,
    )
    summary = dict(
        n=n,
        seed=seed,
        requiredPasses=parent[batch]["requiredPasses"],
        gates={k: wilson(int(v.sum()), n) for k, v in gates.items()},
        pairedVsOldRefit=_paired(old_joint, joint),
    )
    cols = dict(
        levelLead2001=leads["level"],
        lead2001=leads["candidate"],
        mayAlert=may["candidate"],
        allQuiet=counts["candidate"][0],
        recentQuiet=counts["candidate"][1],
        allQuietCap=full_cap,
        recentQuietCap=recent_cap,
        **gates
    )
    # Export loss differences as means, directly matched on each path, for an independent audit.
    sizes = {k: len(rows) for k, rows in _samples(trows).items()}
    sizes["allWithoutMay2006"] = sum(r["date"] != OMIT for r in trows)
    diffs = {
        k + suffix: v / sizes[k]
        for k, block in loss.items()
        for suffix, v in zip(("VsFixed", "VsHard", "VsMajority"), block, strict=True)
    }

    def draws():
        for j in range(n):
            yield dict(
                date=live_date,
                batch=batch,
                seed=seed,
                draw=j + 1,
                **{k: int(v[j]) for k, v in cols.items()},
                **{k: format(v[j], ".15g") for k, v in diffs.items()}
            )

    return summary, draws()


def build_multi_spell(
    expansion,
    momentum,
    legs,
    taper,
    band,
    calibration,
    *,
    permit_source=None,
    releases=None,
    csv_path=None,
    fold_csv_path=None,
    draw_csv_path=None
):
    calendar, issues, live, _ = _prepare(expansion, momentum, legs)
    trows = taper["months"]
    if [i.date for i in issues] != [r["date"] for r in band["months"]] or live.date != band["latest"][
        "issueDate"
    ]:
        raise ValueError("Multi-spell forecasts require the same calendar as the near-30% warning")
    history = permit_history(permit_source)
    releases = [r for r in (BUNDLED_RELEASES if releases is None else releases) if r["announced"] < live.date]
    spells = _spell_calendar(history, trows, releases, live.date)
    plans, index = _eligible_indices(spells), _date_index(spells, [*trows, taper["latest"]])
    rows, latest, folds, obs, episodes, influence = _historical(taper, band, spells, plans, index)
    args = (
        band,
        issues,
        calendar,
        calibration,
        DonorBank.from_calibration(calibration),
        trows,
        spells,
        plans,
        index,
        live.date,
    )
    primary, main_draws = _run("primary", *args)
    replication, rep_draws = _run("replication", *args)
    _write_csv(csv_path, rows)
    _write_csv(draw_csv_path, chain(main_draws, rep_draws))

    def fold_rows():
        for fold in folds:
            common = dict(
                date=fold["start"],
                lastTrainingKnown=fold["lastTrainingKnown"],
                trainingSpells=fold["trainingSpells"],
                informativeSpells=fold["informativeSpells"],
                pooledWithMay=fold["pooledWithMay"],
                pooledWithoutMay=fold["pooledWithoutMay"],
                **{"votes_" + k: v for k, v in fold["votes"].items()}
            )
            for donor in fold["contributors"] or [None]:
                yield dict(
                    **common,
                    donorStart=donor["start"] if donor else None,
                    donorKnownFrom=donor["knownFrom"] if donor else None,
                    donorMonths="|".join(donor["months"]) if donor else None,
                    choiceWithMay=donor["withMayChoice"] if donor else None,
                    choiceWithoutMay=donor["withoutMayChoice"] if donor else None,
                    **{
                        mode + "_" + k: donor[mode][k] if donor else None
                        for mode in ("withMayLoss", "withoutMayLoss")
                        for k in CHOICES
                    }
                )

    _write_csv(fold_csv_path, fold_rows())
    return dict(
        spec=SPEC,
        influence=influence,
        folds=folds,
        months=rows,
        latest=latest,
        observed=obs,
        episodes=episodes,
        primary=primary,
        replication=replication,
    )
