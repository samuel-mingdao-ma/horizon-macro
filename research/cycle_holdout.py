"""A donor-excluded contraction replay for discounts with a smoothly diminishing tail."""

from collections import defaultdict
from itertools import chain

import numpy as np

from band_confirmation import _macro_support, _score_guards, _warning
from healthy_discount_trial import CUT
from high_risk_discount import _weak
from majority_trial import DonorBank, _confirmed, _paired, _write_csv
from multi_spell import SPEC as PARENT, _blended_cut
from path_calibration import draw_shocks
from path_simulation import BLOCK, MAY, ONSET, _evaluate, _prepare, wilson
from permit_taper_trial import permit_history
from spell_walk_trial import (
    CHOICES,
    OMIT,
    WIDTH,
    WINDOWS,
    _date_index,
    _eligible_indices,
    _prob,
    _rates,
    _samples,
    _spell_calendar,
)
from turning_releases import BUNDLED_RELEASES

FOCUS = "2024-05-01"
SPEC = dict(
    id="expansion-onset-cycle-holdout-v1",
    parentId=PARENT["id"],
    omittedIssue=OMIT,
    heldOutStart=FOCUS,
    minimumInformativeSpells=2,
    widths=WIDTH,
    choices=list(CHOICES),
    targetPassRate=0.2909,
    highThreshold=0.40,
    maximumDiscount=CUT,
    design="A single exploratory challenger was fixed after comparing dated signals and before replaying candidate losses. Under contracting permits, taper the maximum discount by width / (width + contraction depth). Each positive width is the decline at which the discount halves. The existing hard screen remains the fourth choice.",
    selection="Each earlier certified, informative contraction votes for its own minimum squared-error schedule. Exact ties favor the smallest width. Exclude May 2006 and the held-out contraction from all discount fits. Require two informative contractions. Their forecast weights stay fixed until the next contraction.",
    scoring="Score expansion origins only. For every leave-one-contraction-out comparison, exclude the spell from future discount fits and from the remaining evaluation months. Show performance inside the withheld spell separately. Neither the underlying archived expansion probability nor its historical onset labels are refitted.",
    gates="After deletion require strict full and recent Brier improvement against hard and raw on the same path, plus the unchanged-yield raw ceilings. Both early windows, including the one without May 2006, must match or beat hard and raw. Require the prior 2001 extra lead on its full calendar. Cap false alarms by the observed and same-path 30% thresholds in the full and recent windows, both before and after the scoring deletion.",
    warning=PARENT["warning"],
)
SIGNALS = (
    "featureDate",
    "claimsGrowth12",
    "credit",
    "permitGrowth6",
    "claimsDelta",
    "creditDelta",
    "permitsDelta",
    "votes",
    "observedSignals",
)


def _cuts(row, smooth):
    linear = _rates(row)[0]
    growth = row["permitGrowth6"]
    if not smooth or growth is None or growth >= 0 or not _weak(row):
        return linear
    return np.array([0.0, *(CUT * WIDTH[k] / (WIDTH[k] - growth) for k in CHOICES[1:])])


def _votes(spells, price, smooth, n, activation=_prob):
    """The one excluded month never enters the loss or the informative-spell count."""
    votes = []
    for s in spells:
        loss = np.zeros((len(CHOICES), n))
        informative = np.zeros(n, bool)
        for row in s.rows:
            if row["date"] == OMIT or not _weak(row):
                continue
            cuts = _cuts(row, smooth)
            raw = price[row["date"]]
            forecasts = activation(raw, cuts[:, None])
            hard = forecasts[0]
            loss += (forecasts - row["target"]) ** 2 - (hard - row["target"]) ** 2
            informative |= np.any(forecasts != hard, axis=0)
        winner = np.argmin(loss, axis=0)
        votes.append(np.stack([informative & (winner == i) for i in range(len(CHOICES))]))
    return votes


def _locks(plans, votes, omitted):
    empty = np.zeros(votes[0].shape, dtype=int)
    return [sum((votes[j] for j in plan if j not in omitted), start=empty) for plan in plans]


def _forecast(raw, row, i, locks, smooth, activation=_prob, blend=_blended_cut):
    cuts = _cuts(row, smooth)
    if i is None or np.all(cuts == cuts[0]):
        return _prob(raw, cuts[0])
    return activation(raw, blend(cuts, locks[i]))


def _summary(rows):
    n = len(rows)
    result = dict(
        n=n,
        positiveN=sum(r["target"] for r in rows),
        quiet=sum(r["alert"] for r in rows if not r["target"]),
        levelQuiet=sum(r["levelAlert"] for r in rows if not r["target"]),
        hits=sum(r["alert"] for r in rows if r["target"]),
        changedVsHard=sum(abs(r["probability"] - r["hardProbability"]) > 1e-12 for r in rows),
    )
    for field, key in (
        ("probability", "probability"),
        ("hardProbability", "hard"),
        ("rawProbability", "majority"),
        ("priorProbability", "prior"),
    ):
        result[key + "Brier"] = sum((r[field] - r["target"]) ** 2 for r in rows) / n if n else None
    return result


def _windows(rows):
    return {k: _summary(v) for k, v in _samples(rows).items()}


def _historical(taper, multi, spells, plans, index, focus):
    old = {r["date"]: r for r in multi["months"]}
    rows = taper["months"]
    prices = {r["date"]: np.array([r["probability"]]) for r in rows}
    votes = [_votes(spells, prices, smooth, 1) for smooth in (True, False)]

    def readings(removed):
        new, previous = [_locks(plans, v, removed) for v in votes]
        origins = []
        for r in [*rows, taper["latest"]]:
            date = r.get("date", r.get("issueDate"))
            i = index[date]
            if r["probability"] is None:
                p = prior = alert = prior_alert = None
            else:
                raw = np.array([r["probability"]])
                p = float(_forecast(raw, r, i, new, True)[0])
                prior = float(_forecast(raw, r, i, previous, False)[0])
                alert = bool(_warning(r["majorityAlert"], p, "primary", _macro_support(r)))
                prior_alert = bool(_warning(r["majorityAlert"], prior, "primary", _macro_support(r)))
            original = old.get(date, multi["latest"])
            changed = (
                original["probability"] is not None
                and abs(original["probability"] - original["hardProbability"]) > 1e-12
            )
            rec = dict(
                spellStart=spells[i].start if i is not None else None,
                inFocus=i == focus,
                focusChanged=i == focus and changed,
                probability=p,
                priorProbability=prior,
                rawProbability=r["probability"],
                hardProbability=r["hardProbability"],
                alert=alert,
                priorAlert=prior_alert,
                levelAlert=r["levelAlert"],
                **{k: r[k] for k in SIGNALS},
            )
            if "date" in r:
                origins.append(dict(date=date, target=r["target"], recent=r["recent"], **rec))
            else:
                latest = dict(issueDate=date, **rec)
        return origins, latest

    folds = []
    for i, s in enumerate(spells):
        trial, _ = readings({i})
        kept = [r for r in trial if r["spellStart"] != s.start]
        held = [r for r in trial if r["spellStart"] == s.start]
        folds.append(
            dict(
                start=s.start,
                end=s.end,
                knownFrom=s.known_from,
                issues=len(held),
                holdout=_summary(held),
                remaining=_windows(kept),
            )
        )
    trial, latest = readings({focus})
    deltas = defaultdict(float)
    for r in trial:
        if r["inFocus"] or not r["spellStart"]:
            continue
        deltas[r["spellStart"]] += (r["probability"] - r["target"]) ** 2 - (
            r["hardProbability"] - r["target"]
        ) ** 2
    other = min((s for s, v in deltas.items() if v < -1e-12), key=lambda s: (deltas[s], s), default=None)
    omit = {focus}
    if other:
        omit.add(next(i for i, s in enumerate(spells) if s.start == other))
    double, _ = readings(omit)
    concentration = dict(
        additionalStart=other,
        remaining=_windows(
            [r for r in double if not r["inFocus"] and (other is None or r["spellStart"] != other)]
        ),
    )
    episodes = []
    for e in multi["episodes"]:
        lead = max(
            (
                r["monthsToOnset"]
                for r, q in zip(rows, trial, strict=True)
                if r["onsetDate"] == e["onsetDate"] and r["target"] and q["alert"]
            ),
            default=None,
        )
        prior = max(
            (
                r["monthsToOnset"]
                for r, q in zip(rows, trial, strict=True)
                if r["onsetDate"] == e["onsetDate"] and r["target"] and q["priorAlert"]
            ),
            default=None,
        )
        episodes.append(
            dict(
                onsetDate=e["onsetDate"],
                coverage=e["coverage"],
                levelLead=e["levelLead"],
                priorLead=prior,
                lead=lead,
            )
        )
    return trial, latest, folds, concentration, episodes


def _score(losses):
    return _score_guards(losses) & (losses["earlier"][1] <= 0)


def _path_evaluator(
    n, seed, subjects, calendar, calibration, bank, rows, spells, plans, index, policies, *,
    cut_blends=None, policy_replays=None,
):
    """Price one common yield bank, then replay each requested policy under its excluded donors."""
    shocks = draw_shocks(calibration, calendar, n, seed, BLOCK)
    prices, flags, levels = {}, {}, {}
    for issue, r in zip(subjects, rows, strict=True):
        if issue.date != r["date"]:
            raise ValueError("Yield paths must match the expansion forecast calendar")
        raw, level, point, _ = _evaluate(issue, shocks)
        prices[issue.date] = raw
        levels[issue.date] = level
        flags[issue.date] = _confirmed(issue, shocks, point, bank.before(calendar[issue.positions[0]]))
    if not policy_replays:
        del shocks
    votes = {
        (smooth, activation): _votes(spells, prices, smooth, n, activation)
        for smooth, activation in set(policies.values())
    }
    blends = cut_blends or {}
    zero = np.zeros(n, int)
    full_caps = [zero.copy(), zero.copy()]
    cap_rows = [[zero.copy(), zero.copy()] for _ in spells]
    obs_cap = [0, 0]
    removed_cap = [[0, 0] for _ in spells]
    level_lead = zero.copy()
    for r in rows:
        d = r["date"]
        level = levels[d]
        i = index[d]
        if not r["target"]:
            for k in ((0, 1) if r["recent"] else (0,)):
                full_caps[k] += level
                obs_cap[k] += r["levelAlert"]
                if i is not None:
                    cap_rows[i][k] += level
                    removed_cap[i][k] += r["levelAlert"]
        if r["onsetDate"] == ONSET and r["target"]:
            np.maximum(level_lead, level * int(r["monthsToOnset"]), out=level_lead)

    def evaluate(excluded, policy, details=False, compare=None, observe=None, observe_alerts=None):
        smooth, activation = policies[policy]
        locks = _locks(plans, votes[policies[policy]], excluded)
        choose_blend = blends.get(policy)
        factory = (policy_replays or {}).get(policy)
        replay = factory(locks, shocks) if factory else None
        compare_paths = observe is not None or observe_alerts is not None
        if compare_paths:
            other_smooth, other_activation = policies[compare]
            other_locks = _locks(plans, votes[policies[compare]], excluded)
            choose_other_blend = blends.get(compare)
            other_factory = (policy_replays or {}).get(compare)
            other_replay = other_factory(other_locks, shocks) if other_factory else None
        reduced = {k: np.zeros((3, n)) for k in WINDOWS}
        removed = {k: np.zeros((3, n)) for k in WINDOWS} if details else None
        quiet_counts = np.zeros((2, 2, n), int)
        lead = zero.copy()
        for issue, r in zip(subjects, rows, strict=True):
            date = r["date"]
            i = index[date]
            y = r["target"]
            raw = prices[date]
            hard = _prob(raw, _rates(r)[0][0])
            blend = choose_blend(r) if choose_blend else _blended_cut
            p = _forecast(raw, r, i, locks, smooth, activation, blend)
            base = flags[date]
            if replay:
                p, base = replay(issue, raw, p, base)
            if compare_paths:
                other_blend = choose_other_blend(r) if choose_other_blend else _blended_cut
                alt = _forecast(raw, r, i, other_locks, other_smooth, other_activation, other_blend)
                other_base = flags[date]
                if other_replay:
                    alt, other_base = other_replay(issue, raw, alt, other_base)
                if observe is not None:
                    observe(r, raw, hard, p, alt)
            alarm = _warning(base, p, "primary", _macro_support(r))
            if observe_alerts is not None:
                prior_alarm = _warning(other_base, alt, "primary", _macro_support(r))
                observe_alerts(r, alarm, prior_alarm)
            if date == MAY:
                may = alarm
            if y and r["onsetDate"] == ONSET:
                np.maximum(lead, alarm * int(r["monthsToOnset"]), out=lead)
            if not y:
                quiet_counts[int(i in excluded), 0] += alarm
                if r["recent"]:
                    quiet_counts[int(i in excluded), 1] += alarm
            sums = removed if i in excluded else reduced
            if sums is None:
                continue
            loss = (p - y) ** 2
            diff = np.stack(
                (loss - (r["probability"] - y) ** 2, loss - (hard - y) ** 2, loss - (raw - y) ** 2)
            )
            sums["all"] += diff
            sums["rolling120" if r["recent"] else "earlier"] += diff
            if not r["recent"] and date != OMIT:
                sums["earlierWithoutMay2006"] += diff
        lead_ok = may & (lead >= 11) & (lead > level_lead)
        all_caps = np.minimum(full_caps, np.array(obs_cap)[:, None])
        ex_caps = np.minimum(
            np.array(full_caps) - np.sum([cap_rows[i] for i in excluded], axis=0),
            (np.array(obs_cap) - np.sum([removed_cap[i] for i in excluded], axis=0))[:, None],
        )
        inclusive_quiet = (quiet_counts.sum(axis=0) <= all_caps).all(axis=0)
        quiet_ok = inclusive_quiet & (quiet_counts[0] <= ex_caps).all(axis=0)
        scores = _score(reduced)
        joint = lead_ok & quiet_ok & scores
        if not details:
            return joint
        inclusive = {k: reduced[k] + removed[k] for k in WINDOWS}
        gates = dict(
            joint=joint,
            fullBetter=(reduced["all"][1:] < 0).all(axis=0),
            recentBetter=(reduced["rolling120"][1:] < 0).all(axis=0),
            earlyNoWorse=(reduced["earlier"][1:] <= 0).all(axis=0)
            & (reduced["earlierWithoutMay2006"][1:] <= 0).all(axis=0),
            scores=scores,
            quiet=quiet_ok,
            lead=lead_ok,
            inclusiveJoint=lead_ok & inclusive_quiet & _score(inclusive),
        )
        cols = dict(
            lead2001=lead,
            levelLead2001=level_lead,
            mayAlert=may,
            allQuiet=quiet_counts[0, 0],
            recentQuiet=quiet_counts[0, 1],
            allQuietCap=ex_caps[0],
            recentQuietCap=ex_caps[1],
            inclusiveAllQuiet=quiet_counts[:, 0].sum(axis=0),
            inclusiveRecentQuiet=quiet_counts[:, 1].sum(axis=0),
            inclusiveAllQuietCap=all_caps[0],
            inclusiveRecentQuietCap=all_caps[1],
        )
        return gates, cols, reduced

    return evaluate


def _replay(
    batch,
    parent,
    subjects,
    calendar,
    calibration,
    bank,
    rows,
    spells,
    plans,
    index,
    focus,
    folds,
    latest,
    concentration,
):
    n, seed = parent[batch]["n"], parent[batch]["seed"]
    evaluate = _path_evaluator(
        n,
        seed,
        subjects,
        calendar,
        calibration,
        bank,
        rows,
        spells,
        plans,
        index,
        {True: (True, _prob), False: (False, _prob)},
    )
    held_group = {s.start: i for i, s in enumerate(spells)}

    def count(v):
        return wilson(int(v.sum()), n)

    gates, cols, loss = evaluate({focus}, True, True)
    gates["priorJoint"] = evaluate({focus}, False)
    for f in folds:
        k = held_group[f["start"]]
        decision = gates["joint"] if k == focus else evaluate({k}, True)
        f[batch + "Joint"] = count(decision)
        cols["jointLeaving_" + f["start"][:7]] = decision
    second = concentration["additionalStart"]
    if second:
        cols["doubleOmissionJoint"] = evaluate({focus, held_group[second]}, True)
        concentration[batch + "Joint"] = count(cols["doubleOmissionJoint"])
    else:
        concentration[batch + "Joint"] = None
    result = dict(
        n=n,
        seed=seed,
        requiredPasses=parent[batch]["requiredPasses"],
        gates={k: count(v) for k, v in gates.items()},
        pairedVsPrior=_paired(gates["priorJoint"], gates["joint"]),
    )
    kept = [r for r in rows if index[r["date"]] != focus]
    sizes = {k: len(v) for k, v in _samples(kept).items()}
    diffs = {
        k + name: val / sizes[k]
        for k, block in loss.items()
        for name, val in zip(("VsFixed", "VsHard", "VsMajority"), block, strict=True)
    }

    return result, _draw_rows(latest, batch, seed, n, {**cols, **gates}, diffs)


def _draw_rows(latest, batch, seed, n, counts, differences):
    for i in range(n):
        yield dict(
            date=latest["issueDate"],
            batch=batch,
            seed=seed,
            draw=i + 1,
            **{k: int(v[i]) for k, v in counts.items()},
            **{k: format(v[i], ".15g") for k, v in differences.items()},
        )


def build_cycle_holdout(
    expansion,
    momentum,
    legs,
    taper,
    multi,
    calibration,
    *,
    permit_source=None,
    releases=None,
    csv_path=None,
    fold_csv_path=None,
    draw_csv_path=None,
):
    calendar, subjects, live, _ = _prepare(expansion, momentum, legs)
    rows = taper["months"]
    releases = [r for r in (BUNDLED_RELEASES if releases is None else releases) if r["announced"] < live.date]
    spells = _spell_calendar(permit_history(permit_source), rows, releases, live.date)
    focus = next((i for i, s in enumerate(spells) if s.start == FOCUS), None)
    if focus is None:
        raise ValueError(
            "This permit vintage no longer identifies the prespecified contraction starting "
            f"{FOCUS}. Review the revised spell boundaries before publishing a new holdout study."
        )
    plans = _eligible_indices(spells)
    index = _date_index(spells, [*rows, taper["latest"]])
    trial, latest, folds, concentration, episodes = _historical(taper, multi, spells, plans, index, focus)
    args = (
        multi,
        subjects,
        calendar,
        calibration,
        DonorBank.from_calibration(calibration),
        rows,
        spells,
        plans,
        index,
        focus,
        folds,
        latest,
        concentration,
    )
    primary, pdraws = _replay("primary", *args)
    replication, rdraws = _replay("replication", *args)
    _write_csv(csv_path, trial)

    def fold_rows():
        for f in folds:
            for win, s in dict(heldOut=f["holdout"], **f["remaining"]).items():
                yield dict(
                    date=f["start"],
                    end=f["end"],
                    knownFrom=f["knownFrom"],
                    issues=f["issues"],
                    window=win,
                    **s,
                    primaryPass=f["primaryJoint"]["passed"],
                    primaryN=primary["n"],
                    replicationPass=f["replicationJoint"]["passed"],
                    replicationN=replication["n"],
                )

    _write_csv(fold_csv_path, fold_rows())
    _write_csv(draw_csv_path, chain(pdraws, rdraws))
    return dict(
        spec=SPEC,
        months=trial,
        latest=latest,
        observed=folds[focus]["remaining"],
        inclusive=_windows(trial),
        folds=folds,
        concentration=concentration,
        episodes=episodes,
        primary=primary,
        replication=replication,
    )
