"""Gradual activation of the permit discount between two existing probability thresholds."""

from collections import defaultdict
from itertools import chain

import numpy as np

from band_confirmation import _macro_support, _warning
from cycle_holdout import (
    SIGNALS,
    SPEC as PARENT,
    _cuts,
    _draw_rows,
    _forecast,
    _locks,
    _path_evaluator,
    _votes,
    _windows,
)
from healthy_discount_trial import CUT
from high_risk_discount import _weak
from high_risk_trial import HIGH
from majority_trial import DonorBank, _paired, _write_csv
from multi_spell import _blended_cut
from path_simulation import _prepare, wilson
from permit_taper_trial import permit_history
from spell_walk_trial import (
    CHOICES,
    OMIT,
    WIDTH,
    _date_index,
    _eligible_indices,
    _prob,
    _samples,
    _spell_calendar,
)
from turning_releases import BUNDLED_RELEASES

LOWER = 0.30
HELD = ("2022-08-01", "2024-05-01")
SPEC = dict(
    id="expansion-onset-risk-ramp-v1",
    parentId=PARENT["id"],
    omittedIssue=OMIT,
    heldOutStarts=list(HELD),
    lower=LOWER,
    upper=HIGH,
    maximumDiscount=CUT,
    widths=WIDTH,
    minimumInformativeSpells=2,
    targetPassRate=PARENT["targetPassRate"],
    activation="In a permit contraction, the absolute discount rises linearly from zero at the existing warning level to its full amount at the previous high-risk boundary. At raw risk p between 30% and 40%, subtract 0.40 times the awarded relative cut times (p-0.30)/0.10. At and above 40%, subtract p times the awarded relative cut. At or below 30%, retain the archived probability.",
    selection="Only the activation changes. Each earlier certified, informative contraction votes on the hard schedule or one of the three existing hyperbolic widths using the same activation as the forecast. Average the recommendations once two contractions can distinguish the choices. Permanently exclude both specified contractions from those fits, along with the May 2006 forecast outcome.",
    warning="The maximum relative cut is 25%. Repriced risk above the level threshold stays at least 30%, including within the ramp, while every sub-30% reading stays fixed. The level alert, rising-risk condition and their historical donor votes therefore retain their original decisions. The 30% to below-32% macro confirmation is reapplied to each newly issued probability.",
    design="The warning line and the previous risk cutoff fix the two endpoints. No candidate endpoints were selected by searching the historical scores. Inputs to the underlying archived expansion model and historical labels are held fixed.",
    gates=PARENT["gates"],
)


def _ramp(raw, cut):
    weight = np.clip((raw - LOWER) / (HIGH - LOWER), 0, 1)
    # A convex mixture of the two endpoints is monotone even at the maximum permitted cut.
    return np.where(raw >= HIGH, _prob(raw, cut), raw - HIGH * cut * weight)


def _historical(taper, parent, spells, plans, index, excluded):
    rows = taper["months"]
    raw = {r["date"]: np.array([r["probability"]]) for r in rows}
    votes = {fn: _votes(spells, raw, True, 1, fn) for fn in (_ramp, _prob)}

    def readings(omit):
        new = _locks(plans, votes[_ramp], omit)
        old = _locks(plans, votes[_prob], omit)
        out = []
        for r in [*rows, taper["latest"]]:
            d = r.get("date", r.get("issueDate"))
            i = index[d]
            by_width = new[i][:, 0] if i is not None else np.zeros(len(CHOICES), int)
            rec = dict(
                spellStart=spells[i].start if i is not None else None,
                excluded=i in omit,
                informativeSpells=int(by_width.sum()),
                votesByWidth=dict(zip(CHOICES, by_width.tolist(), strict=True)),
                eligible=bool(r["permitGrowth6"] is not None and r["permitGrowth6"] < 0 and _weak(r)),
                rawProbability=r["probability"],
                hardProbability=r["hardProbability"],
                levelAlert=r["levelAlert"],
                **{k: r[k] for k in SIGNALS}
            )
            if r["probability"] is None:
                rec.update(
                    dict.fromkeys(
                        (
                            "probability",
                            "priorProbability",
                            "alert",
                            "priorAlert",
                            "activation",
                            "inRamp",
                            "fullRelativeCut",
                        )
                    )
                )
            else:
                number = np.array([r["probability"]])
                p = float(_forecast(number, r, i, new, True, _ramp)[0])
                prior = float(_forecast(number, r, i, old, True)[0])
                cuts = _cuts(r, True)
                awarded = float(_blended_cut(cuts, new[i])[0]) if i is not None else float(cuts[0])
                rec.update(
                    probability=p,
                    priorProbability=prior,
                    fullRelativeCut=awarded,
                    activation=float(np.clip((number[0] - LOWER) / (HIGH - LOWER), 0, 1)),
                    inRamp=bool(rec["eligible"] and LOWER < number[0] < HIGH),
                    alert=bool(_warning(r["majorityAlert"], p, "primary", _macro_support(r))),
                    priorAlert=bool(_warning(r["majorityAlert"], prior, "primary", _macro_support(r))),
                )
            if "date" in r:
                out.append(dict(date=d, target=r["target"], recent=r["recent"], **rec))
            else:
                latest = dict(issueDate=d, **rec)
        return out, latest

    trial, latest = readings(excluded)
    remaining = [r for r in trial if not r["excluded"]]
    deltas = defaultdict(float)
    for r in remaining:
        if r["spellStart"]:
            deltas[r["spellStart"]] += (r["probability"] - r["target"]) ** 2 - (
                r["hardProbability"] - r["target"]
            ) ** 2
    best = min((s for s, v in deltas.items() if v < -1e-12), key=lambda s: (deltas[s], s), default=None)
    concentration = dict(selection="primaryPathLoss", observedStrongestStart=best)
    episodes = _episode_leads(parent, rows, trial)
    return trial, latest, _windows(remaining), concentration, readings, episodes


def _episode_leads(parent, rows, trial):
    episodes = []
    for e in parent["episodes"]:
        before = [
            (r["monthsToOnset"], q)
            for r, q in zip(rows, trial, strict=True)
            if r["target"] and r["onsetDate"] == e["onsetDate"]
        ]

        def lead(column):
            return max((lag for lag, q in before if q[column]), default=None)

        episodes.append(
            dict(
                onsetDate=e["onsetDate"],
                coverage=e["coverage"],
                lead=lead("alert"),
                priorLead=lead("priorAlert"),
                levelLead=lead("levelAlert"),
            )
        )
    return episodes


def _run(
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
    excluded,
    trial,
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
        {"ramp": (True, _ramp), "prior": (True, _prob)},
    )
    dated = {r["date"]: r for r in trial}

    def attribute(row, raw, hard, prob, prior):
        record = dated[row["date"]]
        y = row["target"]
        changed = np.abs(prob - hard) > 1e-12
        in_ramp = record["eligible"] & (raw > LOWER) & (raw < HIGH)
        loss_delta = ((prob - y) ** 2 - (hard - y) ** 2).mean()
        record[batch + "Paths"] = dict(
            changedVsHard=int(changed.sum()),
            below40Changed=int(((raw < HIGH) & changed).sum()),
            inRampPaths=int(in_ramp.sum()),
            above40ChangedVsPrior=int(((raw >= HIGH) & (np.abs(prob - prior) > 1e-12)).sum()),
            meanLossChangeVsHard=float(loss_delta),
        )

    gates, cols, loss = evaluate(excluded, "ramp", True, compare="prior", observe=attribute)
    gates["priorJoint"] = evaluate(excluded, "prior")

    def count(flags):
        return wilson(int(flags.sum()), n)

    if batch == "primary":
        totals = defaultdict(float)
        for record in trial:
            if not record["excluded"] and record["spellStart"]:
                totals[record["spellStart"]] += record["primaryPaths"]["meanLossChangeVsHard"]
        concentration["additionalStart"] = min(
            (s for s, v in totals.items() if v < -1e-12), key=lambda s: (totals[s], s), default=None
        )
    additional = concentration["additionalStart"]
    if additional is not None:
        j = next(i for i, s in enumerate(spells) if s.start == additional)
        cols["extraOmissionJoint"] = evaluate(excluded | {j}, "ramp")
        concentration[batch + "Joint"] = count(cols["extraOmissionJoint"])
    else:
        concentration[batch + "Joint"] = None
    kept = [r for r in rows if index[r["date"]] not in excluded]
    return _batch_summary(parent, batch, latest, gates, cols, loss, kept)


def _batch_summary(parent, batch, latest, gates, cols, loss, kept):
    n, seed = parent[batch]["n"], parent[batch]["seed"]
    result = dict(
        n=n,
        seed=seed,
        requiredPasses=parent[batch]["requiredPasses"],
        gates={k: wilson(int(v.sum()), n) for k, v in gates.items()},
        pairedVsPrior=_paired(gates["priorJoint"], gates["joint"]),
    )
    samples = _samples(kept)
    diffs = {
        k + suffix: v / len(samples[k])
        for k, block in loss.items()
        for suffix, v in zip(("VsFixed", "VsHard", "VsMajority"), block, strict=True)
    }
    result["passMedianVsHard"] = {
        k: float(np.median(diffs[k + "VsHard"][gates["joint"]])) if gates["joint"].any() else None
        for k in ("all", "rolling120")
    }
    return result, _draw_rows(latest, batch, seed, n, {**cols, **gates}, diffs)


def build_risk_ramp(
    expansion,
    momentum,
    legs,
    taper,
    parent,
    calibration,
    *,
    permit_source=None,
    releases=None,
    csv_path=None,
    draw_csv_path=None
):
    calendar, subjects, live, _ = _prepare(expansion, momentum, legs)
    rows = taper["months"]
    releases = [r for r in (BUNDLED_RELEASES if releases is None else releases) if r["announced"] < live.date]
    spells = _spell_calendar(permit_history(permit_source), rows, releases, live.date)
    by_start = {s.start: i for i, s in enumerate(spells)}
    if not set(HELD) <= by_start.keys():
        raise ValueError(
            "Permit vintage must still identify the prescribed Aug 2022 and May 2024 contractions"
        )
    excluded = {by_start[s] for s in HELD}
    plans = _eligible_indices(spells)
    index = _date_index(spells, [*rows, taper["latest"]])
    trial, latest, observed, concentration, readings, episodes = _historical(
        taper, parent, spells, plans, index, excluded
    )
    args = (
        parent,
        subjects,
        calendar,
        calibration,
        DonorBank.from_calibration(calibration),
        rows,
        spells,
        plans,
        index,
        excluded,
        trial,
        latest,
        concentration,
    )
    primary, first = _run("primary", *args)
    replication, second = _run("replication", *args)
    extra = concentration["additionalStart"]
    third = readings(excluded | {by_start[extra]})[0] if extra else trial
    concentration["remaining"] = _windows([r for r in third if not r["excluded"]])

    _write_csv(csv_path, _monthly_csv_rows(trial))
    _write_csv(draw_csv_path, chain(first, second))
    return dict(
        spec=SPEC,
        months=trial,
        latest=latest,
        observed=observed,
        inclusive=_windows(trial),
        episodes=episodes,
        concentration=concentration,
        primary=primary,
        replication=replication,
    )


def _monthly_csv_rows(trial):
    for r in trial:
        rec = {k: v for k, v in r.items() if k not in ("votesByWidth", "primaryPaths", "replicationPaths")}
        rec.update({"votes_" + k: v for k, v in r["votesByWidth"].items()})
        for batch in ("primary", "replication"):
            rec.update({batch + "_" + k: v for k, v in r[batch + "Paths"].items()})
        yield rec
