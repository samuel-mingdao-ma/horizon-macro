"""Test a smaller permit discount under mild, issue-standardized three-month deterioration."""

from statistics import median

from cycle_holdout import _cuts
from mild_volatility import load_mild_evidence
from one_donor import NARROW, WEIGHT
from one_side_health import SPEC as PARENT, _build_health_extension, _extend


WEAKER_WEIGHT = 0.25
SERIES = ("ICSA", "NFCICREDIT", "UNRATE", "BAA-AAA")
SPEC = dict(
    PARENT,
    id="expansion-onset-mild-health-v1", parentId=PARENT["id"],
    mildWeight=WEAKER_WEIGHT, mildThreshold=0.5, volatilityWindow=60,
    design="Before inspecting group magnitudes, fix the mild-deterioration limit at half one historical standard deviation and the discount at half the preceding one-side pilot. Apply the same rule to employment and credit.",
    activation="With exactly one healthy level, qualify a positive three-month change on the other side up to and including half its dated standard deviation. Require all three breadth indicators, at most one worsening and the inherited certified donor gate. Offer one quarter of the original relative pilot cut, scaled by min(p/0.40,1). Take the lower of this price and the preceding policy. The existing flat-or-falling branch remains active.",
    direction="Use the other indicator from the same release available before issue. Divide its current signed three-month change by the sample standard deviation of the latest 60 usable three-month changes ending strictly before the input month. Drop reference changes whose start or end belongs to an omitted training origin after mapping to feature months. Missing scale, zero scale or missing change withholds a mild discount.",
    selection="Discount fitting and historical scale references exclude May 2006 and the four specified permit contractions. Main scoring excludes the four contractions. Each simulated Treasury path refits the inherited permit ballots; the labor and credit releases, historical scales and macro breadth stay fixed.",
)


def _indicator(row):
    if row["otherSide"] == "credit":
        return "NFCICREDIT" if row["creditRankSource"] == "native" else "BAA-AAA"
    if row["otherSide"] == "employment":
        return "ICSA" if row["claimsRankSource"] == "native" else "UNRATE"
    return None


def _prepare_mild(policy, omitted, *, refresh):
    evidence = load_mild_evidence(policy.values(), omitted, refresh=refresh)
    for date, row in policy.items():
        row.update(evidence[date])
        if row["mildDeterioration"] and row["otherDirection"] != 1:
            raise ValueError("Positive mild change disagrees with the dated parent direction")
        row["mildSeries"] = _indicator(row)
        eligible = bool(row["mildDeterioration"] and row["eligible"])
        row["mildEligible"] = eligible
        row["mildRelativeCut"] = float(WEAKER_WEIGHT * WEIGHT * _cuts(row, True)[NARROW]) if eligible else 0.0


def _mild_schedules(previous, policy, index, locks):
    preceding = _extend(previous, policy, index, locks)
    return _extend(preceding, policy, index, locks, prefix="mild")


def _median(rows, key):
    values = [r[key] for r in rows if r[key] is not None]
    return median(values) if values else None


def _cohort(rows):
    by_series = {}
    for series in SERIES:
        group = [r for r in rows if r["mildSeries"] == series]
        by_series[series] = dict(n=len(group), scaledN=sum(r["mildZ"] is not None for r in group),
                                 medianChange=_median(group, "mildChange"), medianZ=_median(group, "mildZ"))
    return dict(n=len(rows), scaledN=sum(r["mildZ"] is not None for r in rows), positiveN=sum(r["target"] for r in rows),
                spells=len({r["spellStart"] for r in rows}), mildN=sum(r["mildDeterioration"] for r in rows),
                eligible=sum(r["mildEligible"] for r in rows), supported=sum(r["mildSupported"] for r in rows),
                changed=sum(r["mildApplied"] for r in rows), medianZ=_median(rows, "mildZ"),
                bySeries=by_series, dates=[r["date"] for r in rows])


def _diagnosis(kept):
    contracting = [r for r in kept if r["spellStart"]]
    single = [r for r in contracting if r["healthGroup"] in ("employmentOnly", "creditOnly")]
    worsening = [r for r in single if r["otherDirection"] == 1]
    recent = [r for r in worsening if r["recent"]]
    positive = [r for r in worsening if r["target"]]
    spells = []
    for start in sorted({r["spellStart"] for r in contracting}):
        group = [r for r in contracting if r["spellStart"] == start]
        spells.append(dict(spellStart=start, n=len(group), changedVsPrior=sum(r["mildApplied"] for r in group),
                           lossChangeVsPrior=sum(r["lossChangeVsPrior"] for r in group),
                           lossChangeVsHard=sum(r["lossChangeVsHard"] for r in group)))
    return dict(retained=len(kept), contraction=len(contracting), spells=len(spells),
                recentOneSideN=sum(r["recent"] for r in single), preRecessionOneSideN=sum(r["target"] for r in single),
                recentWorsening=_cohort(recent), preRecessionWorsening=_cohort(positive),
                overlapN=sum(r["recent"] for r in positive), bySpell=spells,
                changedVsPrior=sum(r["mildApplied"] for r in kept),
                changedVsHard=sum(abs(r["probability"] - r["hardProbability"]) > 1e-12 for r in kept))


def build_mild_health(expansion, momentum, legs, taper, parent, calibration, *, permit_source=None,
                      releases=None, refresh=False, csv_path=None, draw_csv_path=None):
    return _build_health_extension(
        expansion, momentum, legs, taper, parent, calibration, spec=SPEC, prefix="mild",
        prepare_extra=_prepare_mild, candidate_extension=_mild_schedules, prior_extension=_extend, summarize=_diagnosis,
        permit_source=permit_source, releases=releases, refresh=refresh, csv_path=csv_path, draw_csv_path=draw_csv_path,
    )
