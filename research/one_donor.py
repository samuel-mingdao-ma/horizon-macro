"""A fixed small permit discount when exactly one earlier contraction is informative."""

from itertools import chain

import numpy as np

from band_confirmation import _macro_support, _warning
from cycle_holdout import SIGNALS, _cuts, _forecast, _locks, _path_evaluator, _votes, _windows
from healthy_discount_trial import CUT
from high_risk_discount import _weak
from majority_trial import DonorBank, _write_csv
from multi_spell import _blended_cut
from path_simulation import _prepare
from permit_taper_trial import permit_history
from risk_ramp import (
    HELD as PREVIOUS_HOLDOUTS,
    HIGH,
    LOWER,
    SPEC as PARENT,
    _batch_summary,
    _episode_leads,
    _monthly_csv_rows,
    _ramp,
)
from spell_walk_trial import CHOICES, OMIT, WIDTH, _date_index, _eligible_indices, _spell_calendar
from turning_releases import BUNDLED_RELEASES

HELD = (*PREVIOUS_HOLDOUTS, "2025-07-01")
WEIGHT = 0.25
NARROW = CHOICES.index("narrow")
SPEC = dict(
    id="expansion-onset-one-donor-v1",
    parentId=PARENT["id"],
    omittedIssue=OMIT,
    heldOutStarts=list(HELD),
    lower=LOWER,
    upper=HIGH,
    maximumDiscount=CUT,
    widths=WIDTH,
    singleDonorWidth=WIDTH["narrow"],
    singleDonorWeight=WEIGHT,
    maximumSingleRelativeCut=CUT * WEIGHT,
    targetPassRate=PARENT["targetPassRate"],
    selection="With exactly one certified informative prior contraction, apply one quarter of the existing narrow taper. The sole donor's preferred width is reported but does not set the size. Zero donors retain the hard schedule. Two or more keep the prior equal-vote consensus. No employment, credit or permit threshold was fitted to the five cases.",
    activation=PARENT["activation"],
    design="Fix the quarter weight and narrowest existing positive width before inspecting candidate losses. The three specified contractions are excluded from every discount fit and from retained scores. May 2006 is removed from every discount fit. The previous two-donor ramp is refitted under these same exclusions. Input probabilities, expansion targets and yield path banks come from the archived model.",
    warning=PARENT["warning"],
    gates=PARENT["gates"],
)


def _single_cut(cuts, locks):
    """Shrink the narrow policy toward hard only in the one-informative-donor state."""
    pilot = cuts[0] + WEIGHT * (cuts[NARROW] - cuts[0])
    return np.where(locks.sum(axis=0) == 1, pilot, _blended_cut(cuts, locks))


def _historical(taper, spells, plans, index, excluded):
    rows = taper["months"]
    price = {r["date"]: np.array([r["probability"]]) for r in rows}
    votes = _votes(spells, price, True, 1, _ramp)
    locks = _locks(plans, votes, excluded)
    sole_donor = {}
    for i, plan in enumerate(plans):
        donors = [j for j in plan if j not in excluded and votes[j].any()]
        if len(donors) == 1:
            sole_donor[i] = spells[donors[0]]

    def reading(r, date):
        i = index[date]
        ballots = locks[i][:, 0] if i is not None else np.zeros(len(CHOICES), int)
        sole = sole_donor.get(i)
        eligible = r["permitGrowth6"] is not None and r["permitGrowth6"] < 0 and _weak(r)
        rec = dict(
            spellStart=spells[i].start if i is not None else None,
            excluded=i in excluded,
            informativeSpells=int(ballots.sum()),
            votesByWidth=dict(zip(CHOICES, ballots.tolist(), strict=True)),
            singleDonorStart=sole.start if sole else None,
            singleDonorKnownFrom=sole.known_from if sole else None,
            singleDonorChoice=CHOICES[int(ballots.argmax())] if sole else None,
            eligible=bool(eligible),
            rawProbability=r["probability"],
            hardProbability=r["hardProbability"],
            levelAlert=r["levelAlert"],
            **{k: r[k] for k in SIGNALS},
        )
        if r["probability"] is None:
            rec.update(dict.fromkeys(("probability", "priorProbability", "alert", "priorAlert", "activation", "inRamp", "fullRelativeCut")))
            return dict(rec, singleDonorApplied=False)
        raw = np.array([r["probability"]])
        p = float(_forecast(raw, r, i, locks, True, _ramp, _single_cut)[0])
        old = float(_forecast(raw, r, i, locks, True, _ramp)[0])
        cuts = _cuts(r, True)
        return dict(
            rec,
            probability=p,
            priorProbability=old,
            fullRelativeCut=float(_single_cut(cuts, locks[i])[0] if i is not None else cuts[0]),
            activation=float(np.clip((raw[0] - LOWER) / (HIGH - LOWER), 0, 1)),
            inRamp=bool(eligible and LOWER < raw[0] < HIGH),
            singleDonorApplied=bool(sole and abs(p - old) > 1e-12),
            alert=bool(_warning(r["majorityAlert"], p, "primary", _macro_support(r))),
            priorAlert=bool(_warning(r["majorityAlert"], old, "primary", _macro_support(r))),
        )

    trial = []
    for r in rows:
        y = r["target"]
        rec = reading(r, r["date"])
        change = (rec["probability"] - y) ** 2 - (rec["hardProbability"] - y) ** 2
        trial.append(dict(date=r["date"], target=y, recent=r["recent"], lossChangeVsHard=change, **rec))
    live = taper["latest"]
    return trial, dict(issueDate=live["issueDate"], lossChangeVsHard=None, **reading(live, live["issueDate"]))


def _build_donor_study(
    expansion,
    momentum,
    legs,
    taper,
    parent,
    calibration,
    *,
    spec,
    historical,
    blend_for,
    prior_blend,
    permit_source=None,
    releases=None,
    csv_path=None,
    draw_csv_path=None,
):
    calendar, subjects, live, _ = _prepare(expansion, momentum, legs)
    rows = taper["months"]
    releases = [r for r in (BUNDLED_RELEASES if releases is None else releases) if r["announced"] < live.date]
    spells = _spell_calendar(permit_history(permit_source), rows, releases, live.date)
    by_start = {s.start: i for i, s in enumerate(spells)}
    if not set(HELD) <= by_start.keys():
        raise ValueError("Permit data must identify the three prespecified 2022, 2024 and 2025 contractions")
    excluded = {by_start[s] for s in HELD}
    plans = _eligible_indices(spells)
    index = _date_index(spells, [*rows, taper["latest"]])
    trial, latest = historical(taper, spells, plans, index, excluded)
    kept = [r for r in trial if not r["excluded"]]
    dated = {r["date"]: r for r in trial}
    bank = DonorBank.from_calibration(calibration)

    def run(batch):
        n, seed = parent[batch]["n"], parent[batch]["seed"]
        evaluate = _path_evaluator(
            n, seed, subjects, calendar, calibration, bank, rows, spells, plans, index,
            {"pilot": (True, _ramp), "prior": (True, _ramp)},
            cut_blends={"pilot": lambda row: blend_for(dated[row["date"]]), "prior": lambda row: prior_blend},
        )

        def attribute(row, raw, hard, prob, prior):
            y = row["target"]
            dated[row["date"]][batch + "Paths"] = dict(
                changedVsHard=int((np.abs(prob - hard) > 1e-12).sum()),
                changedVsPrior=int((np.abs(prob - prior) > 1e-12).sum()),
                meanLossChangeVsHard=float(np.mean((prob - y) ** 2 - (hard - y) ** 2)),
            )

        gates, cols, loss = evaluate(excluded, "pilot", True, compare="prior", observe=attribute)
        gates["priorJoint"] = evaluate(excluded, "prior")
        return _batch_summary(parent, batch, latest, gates, cols, loss, kept)

    primary, first = run("primary")
    replication, second = run("replication")
    _write_csv(csv_path, _monthly_csv_rows(trial))
    _write_csv(draw_csv_path, chain(first, second))
    return dict(
        spec=spec,
        months=trial,
        latest=latest,
        observed=_windows(kept),
        inclusive=_windows(trial),
        episodes=_episode_leads(parent, rows, trial),
        primary=primary,
        replication=replication,
    )


def build_one_donor(
    expansion, momentum, legs, taper, parent, calibration, *,
    permit_source=None, releases=None, csv_path=None, draw_csv_path=None,
):
    return _build_donor_study(
        expansion, momentum, legs, taper, parent, calibration,
        spec=SPEC, historical=_historical, blend_for=lambda row: _single_cut, prior_blend=_blended_cut,
        permit_source=permit_source, releases=releases, csv_path=csv_path, draw_csv_path=draw_csv_path,
    )
