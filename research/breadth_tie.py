"""A smaller permit discount when several issue-vintage signals worsen mildly and past votes tie."""

from breadth_vintages import load_breadth_evidence
from cycle_holdout import _windows
from low_risk_mild import RAW_CEILING
from mild_taper import HALF, SPEC as PARENT, _prepare_taper, _taper_schedules
from mild_health import WEAKER_WEIGHT
from multi_donor_health import SupportedSchedule, _below_ceiling
from one_donor import WEIGHT
from one_side_health import GROUPS, _build_health_extension
from permit_taper_trial import CUT, WIDTHS
from subthreshold_health import _continuous


TIE_WEIGHT = WEAKER_WEIGHT / 2
PREFIXES = ("breadthJobs", "breadthCredit", "breadthPermits")
FOCUS = ("2021-09-01", "2021-10-01", "2021-11-01", "2021-12-01", "2022-01-01")
SPEC = dict(
    PARENT, id="expansion-onset-breadth-tie-v1", parentId=PARENT["id"],
    tieWeight=TIE_WEIGHT,
    design="Before checking outcomes or the five monthly magnitudes, use the existing half-standard-deviation cap separately on every rising signal and halve the prior mild pilot weight. An exact tie needs at least two informative certified contractions.",
    activation="With raw probability below 30%, contracting permits, exactly one healthy rank and at least two worsening signals in both archived and issue-vintage breadth, allow the smaller discount only if all three vintage changes have valid historical scales and every signed deterioration is at most 0.5 SD. Earlier contraction votes for hard and positive widths must be tied on the path. Use one eighth of the narrow permit pilot before the original proportional risk activation.",
    direction="Compare three-month changes in employment, credit and six-month permit growth at each origin. A fall in permit growth counts as deterioration. Scales use the last 60 eligible earlier changes of the same indicator visible at issue. A missing scale withholds the extension.",
    selection="Retain the five whole-contraction omissions for fitting and scoring and May 2006 for training. Recompute permit ballots on each Treasury path, then apply separate raw-risk decisions to each forecast in the lag and inner-voter histories.",
    comparison="The five named issues are descriptive only. The broad pre-onset comparison contains retained expansion issues with a subsequent onset and at least two worsening archived signals. The matched comparison further requires contracting permits, exactly one healthy rank and raw risk below the original 30% line. Neither comparison selects on issue-vintage severity or donor vote.",
)


def _macro_policy(r):
    z = [r[k+"Z"] for k in PREFIXES]
    complete = all(v is not None for v in z)
    rising = sum(v > 0 for v in z) if complete else None
    peak = max(0.0, *z) if complete else None
    growth = r["permitGrowth6"]
    eligible = bool(
        growth is not None and growth < 0 and r["contractionMonths"] and r["healthGroup"] in GROUPS[:2]
        and r["observedSignals"] == 3 and r["votes"] >= 2 and complete and rising >= 2 and peak <= HALF
    )
    width = WIDTHS["narrow"]
    # The parent pilot is zero whenever multiple archived signals deteriorate.
    # Price its narrow schedule directly for the deliberately disjoint new branch.
    cut = TIE_WEIGHT * WEIGHT * CUT * width / (width-growth) if eligible else 0.0
    return dict(tieVintageWorsening=rising, tiePeakZ=peak, tieEligible=eligible, tieRelativeCut=cut)


def _prepare_breadth(policy, omitted, *, refresh):
    _prepare_taper(policy, omitted, refresh=refresh)
    evidence = load_breadth_evidence(policy.values(), omitted, refresh=refresh)
    for date, r in policy.items():
        r.update(evidence[date])
        r.update(_macro_policy(r))


def _tied(total, positive):
    return (total >= 2) & (2 * positive == total)


def _tie_schedules(previous, policy, index, locks):
    book = _taper_schedules(previous, policy, index, locks)
    for date,r in policy.items():
        spell = index[date]
        if spell is None or not r["tieEligible"]:
            continue
        ballots = locks[spell]
        n = ballots.sum(axis=0)
        supported = _tied(n, n-ballots[0])
        if supported.any():
            book[date] = SupportedSchedule(book[date], supported, r["tieRelativeCut"], RAW_CEILING)
    return book


def _tie_price(row, old, prefix):
    raw, prior = old["rawProbability"], old["probability"]
    tied = bool(_tied(old["informativeSpells"], old["positiveDonors"]))
    supported = bool(row["tieEligible"] and tied)
    p, cut = prior, old["fullRelativeCut"]
    if supported and raw is not None and _below_ceiling(raw, RAW_CEILING):
        p = min(prior,float(_continuous(raw,row["tieRelativeCut"])))
        cut = max(cut,row["tieRelativeCut"])
    return p, cut, dict(tieBallot=tied, tieSupported=supported,
                        tieApplied=bool(p is not None and p < prior - 1e-12))


def _diagnosis(kept):
    contracting = [r for r in kept if r["spellStart"]]
    changed = [r for r in kept if r["tieApplied"]]
    pre_onset = [r for r in kept if r["target"] and r["observedSignals"] == 3 and r["votes"] >= 2]
    matched = [r for r in pre_onset if r["spellStart"] and r["healthGroup"] in GROUPS[:2] and r["belowRawWarning"]]
    by_spell = []
    for start in sorted({r["spellStart"] for r in contracting}):
        group = [r for r in contracting if r["spellStart"] == start]
        by_spell.append(dict(spellStart=start, n=len(group), changedVsPrior=sum(r["tieApplied"] for r in group),
                             lossChangeVsPrior=sum(r["lossChangeVsPrior"] for r in group),
                             lossChangeVsHard=sum(r["lossChangeVsHard"] for r in group)))
    recent_sources = {r["spellStart"] for r in changed if r["recent"]}
    focus = next(iter(recent_sources)) if len(recent_sources) == 1 else None
    rest = [r for r in kept if r["spellStart"] != focus] if focus else kept
    return dict(retained=len(kept), contraction=len(contracting), spells=len(by_spell), bySpell=by_spell,
                changedVsPrior=len(changed), changedVsHard=sum(abs(r["probability"]-r["hardProbability"])>1e-12 for r in kept),
                focusDates=[r["date"] for r in kept if r["date"] in FOCUS],
                preOnsetDates=[r["date"] for r in pre_onset], matchedPreOnsetDates=[r["date"] for r in matched],
                changedDates=[r["date"] for r in changed], recentConcentration=dict(spellStart=focus,
                    n=len(kept)-len(rest), withoutSpell=_windows(rest) if focus else None))


def build_breadth_tie(expansion, momentum, legs, taper, parent, calibration, *, permit_source=None,
                      releases=None, refresh=False, csv_path=None, draw_csv_path=None):
    return _build_health_extension(
        expansion, momentum, legs, taper, parent, calibration, spec=SPEC, prefix="tie",
        prepare_extra=_prepare_breadth, candidate_extension=_tie_schedules, prior_extension=_taper_schedules,
        point_rule=_tie_price, rank_all_contracting_lags=True, summarize=_diagnosis, permit_source=permit_source,
        releases=releases, refresh=refresh, csv_path=csv_path, draw_csv_path=draw_csv_path,
    )
