"""A 30%-capped taper of the issue-standardized deterioration discount across five held-out spells."""

from cycle_holdout import _cuts, _windows
from low_risk_mild import RAW_CEILING, SPEC as PARENT, _gated_point_price, _gated_schedules
from mild_health import WEAKER_WEIGHT, _prepare_mild
from multi_donor_health import _books, _observations
from one_donor import NARROW, WEIGHT
from one_side_health import GROUPS, _build_health_extension, _extend, _extension_price
from subthreshold_health import _issue_schedules, _point_reading


HALF = PARENT["mildThreshold"]
EXPONENT = 2.0
SPEC = dict(
    PARENT, id="expansion-onset-mild-taper-v1", parentId=PARENT["id"],
    heldOutStarts=["2017-06-01", *PARENT["heldOutStarts"]], taperExponent=EXPONENT,
    design="Use the inherited 0.5 standard-deviation landmark. Above it the remaining share is (0.5 / z) squared. The exponent and curve were specified before evaluating losses. No new cutoff is fitted.",
    activation="For positive standardized deterioration z, multiply the existing mild pilot by min(1, (0.5 / z) squared). Apply only under 30% raw risk with one healthy side, complete weak breadth and an eligible certified donor vote. Apply the raw ceiling separately to every dated and simulated reading.",
    direction="Standardize the other indicator's three-month change using 60 earlier eligible three-month changes from the same issue vintage. Omit changes with either endpoint mapped to a held-out forecast origin. Withhold the taper if the change or positive historical scale is unavailable.",
    selection="Drop May 2006 from discount training. Drop all five named contractions from discount training and main scoring. Rebuild dated health ranks, volatility references and donor ballots for both the hard half-sigma control and continuous candidate. The archived expansion model and the benchmark hard permit policy are shared.",
    vintagePolicy="Use the prior-day vintage, two-month feature lag, same native/proxy precedence, and a minimum of 60 eligible earlier readings. Map the May 2006 and five whole-spell omissions back to feature dates for reference distributions.",
)


def _factor(z):
    if z is None or z <= 0:
        return None
    return 1.0 if z <= HALF else (HALF / z) ** EXPONENT


def _prepare_taper(policy, omitted, *, refresh):
    _prepare_mild(policy, omitted, refresh=refresh)
    for r in policy.values():
        factor = _factor(r["mildZ"])
        eligible = factor is not None and r["healthGroup"] in GROUPS[:2] and r["eligible"]
        r["taperFactor"] = factor
        r["taperEligible"] = eligible
        r["taperRelativeCut"] = float(WEAKER_WEIGHT * WEIGHT * _cuts(r, True)[NARROW] * factor) if eligible else 0.0


def _taper_schedules(previous, policy, index, locks):
    before_mild = _extend(previous, policy, index, locks)
    return _extend(before_mild, policy, index, locks, prefix="taper", raw_ceiling=RAW_CEILING)


def _refit_control(parent, issues, policy, index, plans, votes, locks, spells, excluded, donors):
    """Recompute the full v42 baseline, including dated lag schedules and its independent inner vote."""
    base_months, live = _observations(parent, issues, policy, index, plans, votes, locks, spells, excluded, donors)
    effective_book = _books(policy, index, locks)[1]
    control_book = _gated_schedules(effective_book, policy, index, locks)
    native_policy = {d:dict(r, jointlyHealthy=r.get("nativeJointlyHealthy", False)) for d,r in policy.items()}
    native_book = _books(native_policy, index, locks)[1]
    originals = []
    for issue, base in zip(issues, [*base_months, live], strict=True):
        r = policy[issue.date]
        # Preserve the recomputed native and effective health flags; _observations
        # supplies donor identities, fitted widths and dual-health prices for this fold.
        r.update(base)
        raw = r["rawProbability"]
        native_price = None if raw is None else float(native_book[issue.date].price(raw, 0))
        r["proxyDiscountApplied"] = bool(raw is not None and r["probability"] < native_price - 1e-12)
        before, before_cut, one_side = _extension_price(r, base, "oneSide")
        r.update(one_side)
        flat = dict(base, probability=before, fullRelativeCut=before_cut)
        mild, mild_cut, mild_fields = _extension_price(r, flat, "mild")
        r.update(mild_fields)
        unrestricted = dict(flat, probability=mild, fullRelativeCut=mild_cut,
                            priorProbability=before, priorFullRelativeCut=before_cut)
        price, full, flags = _gated_point_price(r, unrestricted, "lowRiskMild")
        r.update(flags)
        matched = dict(r, **_point_reading(issue, r, _issue_schedules(issue.date, control_book), donors(issue), price))
        matched["fullRelativeCut"] = full
        originals.append(matched)
    return originals


def _taper_price(row, old, prefix):
    probability, full, fields = _extension_price(row, old, prefix)
    if old["belowRawWarning"] is not True:
        probability, full = old["probability"], old["fullRelativeCut"]
        fields["taperApplied"] = False
    return probability, full, fields


def _diagnosis(kept):
    contracting = [r for r in kept if r["spellStart"]]
    single = [r for r in contracting if r["belowRawWarning"] and r["healthGroup"] in GROUPS[:2]]
    over = [r for r in single if r["mildZ"] is not None and r["mildZ"] > HALF]
    changed = [r for r in kept if r["taperApplied"]]
    spells = []
    for start in sorted({r["spellStart"] for r in contracting}):
        group = [r for r in contracting if r["spellStart"] == start]
        spells.append(dict(spellStart=start, n=len(group), changedVsPrior=sum(r["taperApplied"] for r in group),
                           lossChangeVsPrior=sum(r["lossChangeVsPrior"] for r in group),
                           lossChangeVsHard=sum(r["lossChangeVsHard"] for r in group)))
    recent_sources = {r["spellStart"] for r in changed if r["recent"]}
    focus = next(iter(recent_sources)) if len(recent_sources) == 1 else None
    rest = [r for r in kept if r["spellStart"] != focus] if focus else kept
    return dict(retained=len(kept), contraction=len(contracting), spells=len(spells), bySpell=spells,
                changedVsPrior=len(changed), changedVsHard=sum(abs(r["probability"]-r["hardProbability"])>1e-12 for r in kept),
                lowRiskSingleDates=[r["date"] for r in single], overHalfDates=[r["date"] for r in over],
                changedDates=[r["date"] for r in changed], recentConcentration=dict(spellStart=focus,
                    n=len(kept)-len(rest), withoutSpell=_windows(rest) if focus else None))


def build_mild_taper(expansion, momentum, legs, taper, parent, calibration, *, permit_source=None,
                     releases=None, refresh=False, csv_path=None, draw_csv_path=None):
    return _build_health_extension(
        expansion, momentum, legs, taper, parent, calibration, spec=SPEC, prefix="taper",
        prepare_extra=_prepare_taper, candidate_extension=_taper_schedules, prior_extension=_gated_schedules,
        point_rule=_taper_price, refit_control=_refit_control, summarize=_diagnosis, permit_source=permit_source,
        releases=releases, refresh=refresh, csv_path=csv_path, draw_csv_path=draw_csv_path,
    )
