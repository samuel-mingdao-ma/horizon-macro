"""An issue-vintage joint health screen for the one-contraction permit discount."""

import numpy as np
import pandas as pd

from multi_spell import _blended_cut
from one_donor import HELD, SPEC as PARENT, _build_donor_study, _single_cut
from spell_walk_trial import OMIT

CUTOFF = 0.25
MINIMUM_HISTORY = 60
SPEC = dict(
    PARENT,
    id="expansion-onset-percentile-health-v1",
    parentId=PARENT["id"],
    percentileCutoff=CUTOFF,
    minimumHistory=MINIMUM_HISTORY,
    vintagePolicy="Use ICSA and NFCICREDIT observations available in ALFRED through the day before each forecast issue. Take the original two-month feature lag. A missing vintage, missing current observation or fewer than 60 earlier finite observations for either series withholds the single-donor discount. Historical base forecasts and economic outcomes retain their archived vintages.",
    selection="Give the existing single-donor discount only when current claims growth and credit are both at or below the 25th percentile of their separate expanding distributions. Use strictly earlier observation months from the same ALFRED vintage, with half weight for exact ties at 12 decimal places. Exclude references corresponding to the omitted training month and all three held-out contraction calendars.",
    design="The common 25th-percentile boundary, 60-observation minimum and small discount were fixed before testing this candidate. In exactly one-donor cases, both health checks must pass. Zero and multi-donor policies, simulated yield paths, warning rules and scoring criteria are unchanged. Reference distributions include recession and expansion months and use no future outcome labels.",
)


def _value(x):
    return float(np.round(float(x), 12)) if pd.notna(x) and np.isfinite(x) else None


def _rank(level, history):
    """Empirical midrank within one issue vintage; retain counts even when the minimum is unmet."""
    values = np.array(history, dtype=float)
    values = np.round(values[np.isfinite(values)], 12)
    n = len(values)
    level = _value(level)
    if level is None:
        return None, n, None, None
    below = int(np.count_nonzero(values < level))
    equal = int(np.count_nonzero(values == level))
    rank = (below + equal / 2) / n if n >= MINIMUM_HISTORY else None
    return rank, n, below, equal


def _health_evidence(rows, signal_history, excluded_issues):
    """Compare the current feature month with strictly earlier observations available at that issue."""
    if list(signal_history.index.names) != ["issueDate", "featureDate"] or signal_history.index.has_duplicates:
        raise ValueError("Each monthly ALFRED vintage needs unique (issueDate, featureDate) observations")
    if not {"claimsGrowth12", "credit"} <= set(signal_history.columns):
        raise ValueError("ALFRED history requires claimsGrowth12 and credit")
    grouped = {pd.Timestamp(issue): frame.droplevel("issueDate") for issue, frame in signal_history.groupby(level="issueDate")}
    excluded_features = pd.DatetimeIndex(pd.to_datetime(sorted(excluded_issues))) - pd.DateOffset(months=2)
    empty = pd.DataFrame(columns=["claimsGrowth12", "credit"], index=pd.DatetimeIndex([]))
    evidence = {}
    for row in rows:
        date = row.get("date") or row["issueDate"]
        issue = pd.Timestamp(date)
        feature = pd.Timestamp(row["featureDate"])
        if feature != issue - pd.DateOffset(months=2):
            raise ValueError("Percentile feature month must use the two-month forecast lag")
        vintage = grouped.get(issue, empty)
        prior = vintage.loc[(vintage.index < feature) & ~vintage.index.isin(excluded_features)]
        reading = dict(vintageAsOf=(issue - pd.Timedelta(days=1)).date().isoformat())
        for label, source, level_field in (("claims", "claimsGrowth12", "rankClaimsLevel"), ("credit", "credit", "rankCreditLevel")):
            current = _value(vintage.at[feature, source]) if feature in vintage.index else None
            rank, n, below, equal = _rank(current, prior[source])
            reading.update({
                level_field: current, label + "Rank": rank, label + "ReferenceN": n,
                label + "Below": below, label + "Equal": equal,
            })
        ranks = (reading["claimsRank"], reading["creditRank"])
        reading["jointlyHealthy"] = all(rank is not None and rank <= CUTOFF for rank in ranks)
        evidence[date] = reading
    return evidence


def _coverage(months):
    result = {}
    for field, level in (("claims", "rankClaimsLevel"), ("credit", "rankCreditLevel")):
        with_level = [r["date"] for r in months if r[level] is not None]
        ranked = [r["date"] for r in months if r[field + "Rank"] is not None]
        result[field] = dict(
            firstLevelIssue=with_level[0] if with_level else None,
            firstRankIssue=ranked[0] if ranked else None,
            rankedIssues=len(ranked),
        )
    result["jointRankedIssues"] = sum(r["claimsRank"] is not None and r["creditRank"] is not None for r in months)
    return result


def build_percentile_health(
    expansion, momentum, legs, taper, parent, calibration, *,
    signal_history, permit_source=None, releases=None, csv_path=None, draw_csv_path=None,
):
    """Gate only the single-donor price adjustment and replay the parent's full joint controls."""
    if parent["spec"]["id"] != PARENT["id"] or parent["spec"]["heldOutStarts"] != list(HELD):
        raise ValueError("The percentile health study requires the matched single-donor holdout")

    def historical(_taper, spells, _plans, _index, excluded):
        omitted = {OMIT}
        for i in excluded:
            spell = spells[i]
            omitted.update(d.date().isoformat() for d in pd.date_range(spell.start, spell.observed_through, freq="MS"))
        originals = [*parent["months"], parent["latest"]]
        evidence = _health_evidence(originals, signal_history, omitted)
        recs = []
        for old in originals:
            key = old.get("date") or old["issueDate"]
            read = evidence[key]
            allowed = read["jointlyHealthy"]
            veto = old["informativeSpells"] == 1 and not allowed
            # The archived two-donor control prices an origin with a single donor at the hard screen.
            p = old["priorProbability"] if veto else old["probability"]
            y = old.get("target")
            cut = old["fullRelativeCut"]
            if veto and cut is not None:
                cut = 0.0
            recs.append(dict(old, **read,
                priorSingleDonorApplied=old["singleDonorApplied"],
                singleDonorApplied=old["singleDonorApplied"] and allowed, fullRelativeCut=cut,
                priorProbability=old["probability"], probability=p, priorAlert=old["alert"],
                alert=old["priorAlert"] if veto else old["alert"],
                lossChangeVsHard=None if y is None else (p-y)**2-(old["hardProbability"]-y)**2,
            ))
        return recs[:-1], recs[-1]

    trial = _build_donor_study(
        expansion, momentum, legs, taper, parent, calibration,
        spec=SPEC, historical=historical, blend_for=lambda row: _single_cut if row["jointlyHealthy"] else _blended_cut,
        prior_blend=_single_cut, permit_source=permit_source, releases=releases,
        csv_path=csv_path, draw_csv_path=draw_csv_path,
    )
    trial["vintageCoverage"] = _coverage(trial["months"])
    return trial
