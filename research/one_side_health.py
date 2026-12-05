"""An issue-dated half-weight permit discount when exactly one side is healthy."""

from itertools import chain

import numpy as np

from cycle_holdout import _cuts, _locks, _votes, _windows
from health_vintages import load_health_vintages
from percentile_health import _health_evidence
from majority_trial import DonorBank, _write_csv
from multi_donor_health import SupportedSchedule, _books, _health_evaluator, _omitted_dates, _supported
from one_donor import NARROW, WEIGHT
from one_side_direction import load_one_side_directions
from path_simulation import _prepare
from permit_taper_trial import permit_history
from proxy_health import SPEC as PARENT, _effective
from proxy_vintages import load_proxy_evidence
from risk_ramp import _episode_leads, _monthly_csv_rows, _ramp
from spell_walk_trial import _date_index, _eligible_indices, _spell_calendar
from subthreshold_health import _continuous, _issue_schedules, _paired_bank, _point_reading, _policy_rows
from turning_releases import BUNDLED_RELEASES


ONE_SIDE_WEIGHT = 0.5
GROUPS = ("employmentOnly", "creditOnly", "both", "neither", "missing")
SPEC = dict(
    PARENT,
    id="expansion-onset-one-side-health-v1",
    parentId=PARENT["id"],
    oneSideWeight=ONE_SIDE_WEIGHT,
    design="Compare subsequent twelve-month recession onset frequencies in the two one-healthy-side groups. Test a single prespecified symmetric half-weight extension for weaker confirmation. No cutoffs, weights or directions were fitted to September 2000, group outcomes or path scores.",
    activation="With one complete bottom-quartile rank, the other complete rank above the quartile, and the other indicator flat or falling since three months earlier, retain the existing permit, breadth and donor gates. Take the lower of the dated previous forecast and p*(1 - 0.5*c*min(p/0.40,1)), where c is the existing small relative pilot cut. All other forecasts keep the previous probability.",
    direction="Use the nonhealthy side's own effective series at the input month and three calendar months earlier, as recorded before issue. A zero change qualifies. An unavailable comparison withholds the extension. The inherited complete three-signal deterioration breadth and the underlying permit and recession forecasts still use the earlier study's revised series.",
    selection="Keep the original ranked series, fallback priority and donor preferences. Omit May 2006 and the four named permit contractions from training. Omit those entire contractions from the main scorecard. Refit the permit ballots on each Treasury path under these same exclusions.",
)


def _group(row):
    jobs, credit = (row.get(k) for k in ("effectiveClaimsRank", "effectiveCreditRank"))
    if jobs is None or credit is None:
        return "missing"
    qualifies = jobs <= SPEC["percentileCutoff"], credit <= SPEC["percentileCutoff"]
    return {(True, False): "employmentOnly", (False, True): "creditOnly",
            (True, True): "both", (False, False): "neither"}[qualifies]


def _extend(previous, policy, index, locks, prefix="oneSide", *, raw_ceiling=None):
    candidate = previous.copy()
    for date, row in policy.items():
        spell = index[date]
        if spell is None or not row[prefix + "Eligible"]:
            continue
        ballots = locks[spell]
        can_apply = (ballots.sum(axis=0) == 1) | _supported(ballots)
        if can_apply.any():
            candidate[date] = SupportedSchedule(previous[date], can_apply, row[prefix + "RelativeCut"], raw_ceiling)
    return candidate


def _extension_price(r, original, prefix):
    raw, prior = original["rawProbability"], original["probability"]
    eligible_cut = r[prefix + "RelativeCut"]
    authorized = r[prefix + "Eligible"] and (original["informativeSpells"] == 1 or original["multiSupported"])
    p = prior
    if authorized and raw is not None:
        p = min(prior, float(_continuous(raw, eligible_cut)))
    fields = {
        prefix + "Supported": authorized,
        prefix + "Applied": bool(prior is not None and p < prior - 1e-12),
    }
    full = None if raw is None else max(original["fullRelativeCut"], eligible_cut if authorized else 0.0)
    return p, full, fields


def _observed(issue, r, original, schedules, donors, prefix="oneSide", point_rule=_extension_price):
    prior = original["probability"]
    p, full, fields = point_rule(r, original, prefix)
    record = dict(r, **_point_reading(issue, r, schedules, donors, p))
    for old, new in [
        ("probability", "priorProbability"), ("alert", "priorAlert"),
        ("candidateLevelAlert", "priorLevelAlert"), ("candidatePointAlert", "priorPointAlert"),
        ("candidateSupportYes", "priorSupportYes"), ("lag1Probability", "priorLag1Probability"),
        ("lag3Probability", "priorLag3Probability"), ("change1m", "priorChange1m"),
        ("change3m", "priorChange3m"), ("fullRelativeCut", "priorFullRelativeCut"),
    ]:
        record[new] = original[old]
    y = r.get("target")
    record.update(fields)
    record.update(
        fullRelativeCut=full,
        lossChangeVsPrior=None if y is None else (p - y)**2 - (prior - y)**2,
        lossChangeVsHard=None if y is None else (p - y)**2 - (original["hardProbability"] - y)**2,
    )
    return record


def _diagnosis(kept):
    contracting = [r for r in kept if r["spellStart"]]
    groups = {}
    for group in GROUPS:
        rows = [r for r in contracting if r["healthGroup"] == group]
        positives = [r for r in rows if r["target"]]
        groups[group] = dict(
            n=len(rows), positiveN=len(positives), rate=len(positives) / len(rows) if rows else None,
            spells=len({r["spellStart"] for r in rows}), positiveSpells=len({r["spellStart"] for r in positives}),
            nonWorsening=sum(r["otherNonWorsening"] is True for r in rows),
            eligible=sum(r["oneSideEligible"] for r in rows), supported=sum(r["oneSideSupported"] for r in rows),
            changed=sum(r["oneSideApplied"] for r in rows),
        )
    by_spell = []
    for start in sorted({r["spellStart"] for r in contracting}):
        rows = [r for r in contracting if r["spellStart"] == start]
        by_spell.append(dict(spellStart=start, n=len(rows), changedVsPrior=sum(r["oneSideApplied"] for r in rows),
                             lossChangeVsPrior=sum(r["lossChangeVsPrior"] for r in rows),
                             lossChangeVsHard=sum(r["lossChangeVsHard"] for r in rows)))
    return dict(retained=len(kept), contraction=len(contracting), spells=len(by_spell), groups=groups,
                changedVsPrior=sum(r["oneSideApplied"] for r in kept),
                changedVsHard=sum(abs(r["probability"] - r["hardProbability"]) > 1e-12 for r in kept),
                bySpell=by_spell)


def build_one_side_health(
    expansion, momentum, legs, taper, parent, calibration, *, permit_source=None, releases=None,
    refresh=False, csv_path=None, draw_csv_path=None,
):
    return _build_health_extension(
        expansion, momentum, legs, taper, parent, calibration, spec=SPEC, prefix="oneSide",
        prepare_extra=None, candidate_extension=_extend, prior_extension=None, summarize=_diagnosis,
        permit_source=permit_source, releases=releases, refresh=refresh, csv_path=csv_path, draw_csv_path=draw_csv_path,
    )


def _build_health_extension(
    expansion, momentum, legs, taper, parent, calibration, *,
    spec, prefix, prepare_extra, candidate_extension, prior_extension, summarize, point_rule=_extension_price,
    refit_control=None, rank_all_contracting_lags=False,
    permit_source=None, releases=None, refresh=False, csv_path=None, draw_csv_path=None,
):
    """Refit matched plans on common histories and reprice all dated point, lag and inner-path schedules."""
    if parent["spec"]["id"] != spec["parentId"]:
        raise ValueError("Health extension requires its matched parent")
    calendar, subjects, live, _ = _prepare(expansion, momentum, legs)
    issues = [*subjects, live]
    rows, originals = taper["months"], [*parent["months"], parent["latest"]]
    if [r.get("date") or r["issueDate"] for r in originals] != [i.date for i in issues]:
        raise ValueError("One-side and proxy health calendars must match")
    history = permit_history(permit_source)
    published = [r for r in (BUNDLED_RELEASES if releases is None else releases) if r["announced"] < live.date]
    spells = _spell_calendar(history, rows, published, live.date)
    by_start = {s.start:i for i, s in enumerate(spells)}
    excluded = {by_start[start] for start in spec["heldOutStarts"]}
    if refit_control is None and spec["heldOutStarts"] != parent["spec"]["heldOutStarts"]:
        raise ValueError("A change in exclusions requires refitting the control")
    plans = _eligible_indices(spells)
    policy = _policy_rows(expansion, parent, issues, spells, history, excluded, refresh=refresh, partial_native=True)
    displayed = {i.date for i in issues}
    omitted = _omitted_dates(spells, excluded)
    # A newly withheld spell changes the historical reference distribution even for
    # scored origins. A study with identical exclusions may reuse scored evidence.
    extra = [r for d, r in policy.items() if d not in displayed and (
        r["eligible"] or (rank_all_contracting_lags and r["contractionMonths"])
    )]
    if refit_control is not None:
        extra.extend(policy[d] for d in sorted(displayed))
    if refit_control is not None or rank_all_contracting_lags:
        ranks = _health_evidence(extra, load_health_vintages(
            [r.get("date") or r["issueDate"] for r in extra], refresh=refresh), omitted)
        for d, features in ranks.items():
            policy[d].update(features)
    evidence = load_proxy_evidence(extra, omitted, refresh=refresh)
    for d, e in evidence.items():
        policy[d] = _effective(policy[d], e)
    directions = load_one_side_directions(policy.values())
    for d, r in policy.items():
        r.update(directions[d])
        r["healthGroup"] = _group(r)
        eligible = bool(r["eligible"] and r["healthGroup"] in GROUPS[:2] and r["otherNonWorsening"] is True)
        r["oneSideEligible"] = eligible
        r["oneSideRelativeCut"] = float(ONE_SIDE_WEIGHT * WEIGHT * _cuts(r, True)[NARROW]) if eligible else 0.0
    if prepare_extra is not None:
        prepare_extra(policy, omitted, refresh=refresh)
    index = _date_index(spells, policy.values())
    raw = {r["date"]: np.array([r["probability"]]) for r in rows}
    votes = _votes(spells, raw, True, 1, _ramp)
    locks = _locks(plans, votes, excluded)
    book = candidate_extension(_books(policy, index, locks)[1], policy, index, locks)
    bank = DonorBank.from_calibration(calibration)
    if refit_control is not None:
        originals = refit_control(parent, issues, policy, index, plans, votes, locks, spells, excluded,
                                  lambda issue: bank.before(calendar[issue.positions[0]]))
    actual = [
        _observed(i, policy[i.date], old, _issue_schedules(i.date, book), bank.before(calendar[i.positions[0]]), prefix, point_rule)
        for i, old in zip(issues, originals, strict=True)
    ]
    trial, latest = actual[:-1], actual[-1]
    kept = [r for r in trial if not r["excluded"]]
    dated = {r["date"]: r for r in trial}

    def run(batch):
        evaluate = _health_evaluator(
            parent[batch], subjects, calendar, calibration, bank, rows, spells, plans, index,
            candidate_policy=policy, prior_policy=policy, prior_multi=True,
            candidate_extension=candidate_extension, prior_extension=prior_extension,
        )
        return _paired_bank(parent, batch, latest, kept, dated, excluded, evaluate)

    primary, first = run("primary")
    replication, second = run("replication")
    _write_csv(csv_path, _monthly_csv_rows(trial))
    _write_csv(draw_csv_path, chain(first, second))
    diagnosis = summarize(kept)
    affected = [s for s in diagnosis["bySpell"] if s["changedVsPrior"]]
    focus = min(affected, key=lambda s: (-abs(s["lossChangeVsPrior"]), s["spellStart"])) if affected else None
    start = focus["spellStart"] if focus else None
    return dict(
        spec=spec, months=trial, latest=latest, observed=_windows(kept), inclusive=_windows(trial),
        episodes=_episode_leads(parent, rows, trial), primary=primary, replication=replication,
        diagnosis=diagnosis, concentration=dict(spellStart=start, n=focus["n"] if focus else 0,
            withoutSpell=_windows([r for r in kept if r["spellStart"] != start]) if focus else None),
    )
