"""Restrict the mild-deterioration discount to raw forecasts below the existing warning line."""

from statistics import median

from cycle_holdout import _windows
from mild_health import SPEC as PARENT, _mild_schedules, _prepare_mild
from multi_donor_health import _below_ceiling
from one_side_health import _build_health_extension, _extend


RAW_CEILING = PARENT["warningThreshold"]
SPEC = dict(
    PARENT,
    id="expansion-onset-low-risk-mild-v1",
    parentId=PARENT["id"],
    rawRiskCeiling=RAW_CEILING,
    design="Apply the existing 30% level-warning threshold to the raw probability before any permit discount. Compare the four previously discounted historical forecasts. No boundary or discount size was fitted to their outcomes.",
    activation="The earlier flat-or-falling and dual-health schedules remain active. The incremental mild-rise discount applies only when raw risk is strictly below the existing warning line. At or above the line use the entire preceding flat-or-falling policy, including its earned discounts. Re-evaluate the raw gate on every current, lagged and inner-donor probability. Use the level warning's 12-decimal probability precision.",
    selection="Keep the mild rule's volatility, breadth, donor and discount parameters and inherited exclusions. Omit four complete contraction spells from fitting and primary scoring, and May 2006 from fitting. Apply both policies to identical dated evidence and historical Treasury paths.",
)


def _gated_schedules(previous, policy, index, locks):
    before_mild = _extend(previous, policy, index, locks)
    return _extend(before_mild, policy, index, locks, prefix="mild", raw_ceiling=RAW_CEILING)


def _gated_point_price(row, unrestricted, prefix):
    raw = unrestricted["rawProbability"]
    # The parent records both prices on the same issue and matched history.
    earlier = unrestricted["priorProbability"]
    below = None if raw is None else bool(_below_ceiling(raw, RAW_CEILING))
    price = unrestricted["probability"] if below else earlier
    full = unrestricted["fullRelativeCut"] if below else unrestricted["priorFullRelativeCut"]
    return price, full, dict(
        belowRawWarning=below,
        beforeMildProbability=earlier,
        lowRiskMildApplied=bool(earlier is not None and price < earlier - 1e-12),
        mildDiscountBlocked=bool(raw is not None and price > unrestricted["probability"] + 1e-12),
    )


def _band(rows):
    return dict(n=len(rows), positiveN=sum(r["target"] for r in rows),
                medianRaw=median(r["rawProbability"] for r in rows) if rows else None,
                lossChangeVsPrior=sum(r["lossChangeVsPrior"] for r in rows))


def _diagnosis(kept):
    contracting = [r for r in kept if r["spellStart"]]
    old_cases = [r for r in contracting if r["mildApplied"]]
    below = [r for r in old_cases if r["belowRawWarning"]]
    above = [r for r in old_cases if not r["belowRawWarning"]]
    by_spell = []
    for start in sorted({r["spellStart"] for r in contracting}):
        group = [r for r in contracting if r["spellStart"] == start]
        by_spell.append(dict(spellStart=start, n=len(group),
                             changedVsPrior=sum(r["mildDiscountBlocked"] for r in group),
                             lossChangeVsPrior=sum(r["lossChangeVsPrior"] for r in group),
                             lossChangeVsHard=sum(r["lossChangeVsHard"] for r in group)))
    recent_sources = {r["spellStart"] for r in below if r["recent"] and r["lowRiskMildApplied"]}
    focus = next(iter(recent_sources)) if len(recent_sources) == 1 else None
    remaining = [r for r in kept if r["spellStart"] != focus] if focus else kept
    return dict(
        retained=len(kept), contraction=len(contracting), spells=len(by_spell),
        priorMildN=len(old_cases), keptMildN=len(below), blockedMildN=len(above),
        priorMildDates=[r["date"] for r in old_cases], belowDates=[r["date"] for r in below],
        blockedDates=[r["date"] for r in above], byRawBand={"below":_band(below), "atOrAbove":_band(above)},
        changedVsPrior=sum(r["mildDiscountBlocked"] for r in kept),
        changedVsHard=sum(abs(r["probability"]-r["hardProbability"]) > 1e-12 for r in kept),
        bySpell=by_spell, recentConcentration=dict(spellStart=focus, n=len(kept)-len(remaining),
                                                  withoutSpell=_windows(remaining) if focus else None),
    )


def build_low_risk_mild(expansion, momentum, legs, taper, parent, calibration, *, permit_source=None,
                        releases=None, refresh=False, csv_path=None, draw_csv_path=None):
    return _build_health_extension(
        expansion, momentum, legs, taper, parent, calibration, spec=SPEC, prefix="lowRiskMild",
        prepare_extra=_prepare_mild, candidate_extension=_gated_schedules, prior_extension=_mild_schedules,
        point_rule=_gated_point_price, summarize=_diagnosis, permit_source=permit_source, releases=releases,
        refresh=refresh, csv_path=csv_path, draw_csv_path=draw_csv_path,
    )
