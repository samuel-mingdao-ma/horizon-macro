"""Dated substitutes for missing employment and credit ranks in the four-spell holdout."""

from itertools import chain

import numpy as np

from cycle_holdout import _locks, _votes, _windows
from majority_trial import DonorBank, _write_csv
from multi_donor_health import HELD, SPEC as PARENT, SupportedSchedule, _books, _health_evaluator, _omitted_dates
from path_simulation import _prepare
from permit_taper_trial import permit_history
from proxy_vintages import PROXY_SOURCES, load_proxy_evidence
from risk_ramp import _episode_leads, _monthly_csv_rows, _ramp
from spell_walk_trial import _date_index, _eligible_indices, _spell_calendar
from subthreshold_health import _issue_schedules, _paired_bank, _point_reading, _policy_rows
from turning_releases import BUNDLED_RELEASES


SPEC = dict(
    PARENT,
    id="expansion-onset-proxy-health-v1",
    parentId=PARENT["id"],
    design="Keep the previous four-exclusion forecast as the matched control. When a native employment or credit percentile is unavailable, try the preselected unemployment rate or Baa minus Aaa corporate yield spread for that side only. Each fallback uses its own dated reference distribution. Use the previous 25th-percentile boundary, 60-observation minimum, two-month lag, permit taper, one- or majority-supported multi-donor policy, and unchanged warning criteria.",
    selection="Remove the four specified contractions and May 2006 from discount fitting and percentile reference history. Remove the four contractions from the primary scorecard. Probabilities, targets and three-signal deterioration breadth use the archived expansion model. The substitutions affect the health ranks only. No probability, outcome or path score selects a substitute, boundary or discount size.",
    vintagePolicy="Each original rank takes precedence. For a missing rank, use the unemployment rate or Baa minus Aaa spread from the day-before-issue ALFRED vintage. Before the electronic credit archive begins, require corroborating dated H.15 bulletins available before issue. Rank the two-month-lagged level against at least 60 earlier observations of the same indicator visible then, excluding the four named contraction calendars and May 2006. Credit observations start in January 1980. A missing or insufficient vintage leaves the rank unavailable.",
    concentration="If any retained forecast changes, remove the whole contraction with the largest absolute aggregate incremental Brier loss change from scoring, holding all fitted rules fixed. Resolve ties by earliest start.",
)


def _effective(row, evidence):
    """A valid native rank has priority, also when the archived native signal is unhealthy."""
    merged = dict(row, **evidence)
    for native, proxy, used in (
        ("claimsRank", "employmentProxyRank", "effectiveClaimsRank"),
        ("creditRank", "creditProxyRank", "effectiveCreditRank"),
    ):
        rank = row.get(native)
        source = "native"
        if rank is None:
            rank = evidence.get(proxy)
            source = "proxy" if rank is not None else "missing"
        merged[used] = rank
        merged[native + "Source"] = source
    merged["nativeJointlyHealthy"] = row["jointlyHealthy"]
    merged["jointlyHealthy"] = all(
        merged[k] is not None and merged[k] <= SPEC["percentileCutoff"]
        for k in ("effectiveClaimsRank", "effectiveCreditRank")
    )
    return merged


def _point(issue, original, merged, native_book, effective_book, donors):
    date = issue.date
    raw = original["rawProbability"]
    baseline = original["probability"]
    price = baseline
    state = effective_book[date]
    consensus = state.previous if isinstance(state, SupportedSchedule) else state
    has_multi_cut = False
    if raw is not None:
        ids = np.array([0])
        raw_price = np.array([raw])
        candidate = float(state.price(raw_price, ids)[0])
        native = float(native_book[date].price(raw_price, ids)[0])
        # Preserve the exact archived value when both schedules make the same decision.
        if candidate != native:
            price = candidate
        has_multi_cut = (
            isinstance(state, SupportedSchedule) and candidate < consensus.price(raw_price, ids)[0] - 1e-12
        )
    small = original["pilotRelativeCut"]
    full = max(float(consensus.cut[0]), small if isinstance(state, SupportedSchedule) else 0.0)
    r = dict(merged, **_point_reading(issue, merged, _issue_schedules(date, effective_book), donors, price))
    for prior, old in (
        ("priorProbability", "probability"),
        ("priorAlert", "alert"),
        ("priorLevelAlert", "candidateLevelAlert"),
        ("priorPointAlert", "candidatePointAlert"),
        ("priorSupportYes", "candidateSupportYes"),
        ("priorLag1Probability", "lag1Probability"),
        ("priorLag3Probability", "lag3Probability"),
        ("priorChange1m", "change1m"),
        ("priorChange3m", "change3m"),
        ("priorFullRelativeCut", "fullRelativeCut"),
    ):
        r[prior] = original[old]
    y = original.get("target")
    r.update(
        singleDonorApplied=bool(raw is not None and raw > 0 and consensus.single[0]),
        multiDonorApplied=bool(has_multi_cut),
        proxyDiscountApplied=bool(price is not None and price < baseline - 1e-12),
        fullRelativeCut=full if raw is not None else None,
        lossChangeVsPrior=None if y is None else (price - y) ** 2 - (baseline - y) ** 2,
        lossChangeVsHard=None if y is None else (price - y) ** 2 - (original["hardProbability"] - y) ** 2,
    )
    return r


def _missing(rows, employment, credit):
    groups = dict(bothMissing=0, employmentOnlyMissing=0, creditOnlyMissing=0, complete=0)
    for r in rows:
        missing = r[employment] is None, r[credit] is None
        key = {
            (True, True): "bothMissing",
            (True, False): "employmentOnlyMissing",
            (False, True): "creditOnlyMissing",
            (False, False): "complete",
        }[missing]
        groups[key] += 1
    return groups


def _diagnosis(kept):
    """All rank coverage counts use retained contraction months, including incomplete origins."""
    contractions = [r for r in kept if r["spellStart"]]
    spells = sorted({r["spellStart"] for r in contractions})
    new = [r for r in contractions if r["jointlyHealthy"] and not r["nativeJointlyHealthy"]]
    by_spell = []
    for start in spells:
        rows = [r for r in contractions if r["spellStart"] == start]
        by_spell.append(
            dict(
                spellStart=start,
                n=len(rows),
                newlyHealthy=sum(r["jointlyHealthy"] and not r["nativeJointlyHealthy"] for r in rows),
                changedVsPrior=sum(r["proxyDiscountApplied"] for r in rows),
                lossChangeVsPrior=sum(r["lossChangeVsPrior"] for r in rows),
                lossChangeVsHard=sum(r["lossChangeVsHard"] for r in rows),
            )
        )
    return dict(
        retained=len(kept),
        contraction=len(contractions),
        spells=len(spells),
        native=_missing(contractions, "claimsRank", "creditRank"),
        effective=_missing(contractions, "effectiveClaimsRank", "effectiveCreditRank"),
        nativeHealthy=sum(r["nativeJointlyHealthy"] for r in contractions),
        effectiveHealthy=sum(r["jointlyHealthy"] for r in contractions),
        newlyHealthy=len(new),
        newlyHealthySpells=len({r["spellStart"] for r in new}),
        changedVsPrior=sum(r["proxyDiscountApplied"] for r in kept),
        changedVsHard=sum(abs(r["probability"] - r["hardProbability"]) > 1e-12 for r in kept),
        bySpell=by_spell,
    )


def build_proxy_health(
    expansion,
    momentum,
    legs,
    taper,
    parent,
    calibration,
    *,
    permit_source=None,
    releases=None,
    refresh=False,
    csv_path=None,
    draw_csv_path=None
):
    if parent["spec"]["id"] != PARENT["id"] or parent["spec"]["heldOutStarts"] != list(HELD):
        raise ValueError("Proxy health needs the matched four-exclusion multi-donor study")
    calendar, subjects, live, _ = _prepare(expansion, momentum, legs)
    issues = [*subjects, live]
    rows, originals = taper["months"], [*parent["months"], parent["latest"]]
    if [r.get("date") or r["issueDate"] for r in originals] != [issue.date for issue in issues]:
        raise ValueError("Proxy and native health policies require the same origins")
    history = permit_history(permit_source)
    published = [r for r in (BUNDLED_RELEASES if releases is None else releases) if r["announced"] < live.date]
    spells = _spell_calendar(history, rows, published, live.date)
    by_start = {s.start: i for i, s in enumerate(spells)}
    excluded = {by_start[s] for s in HELD}
    plans = _eligible_indices(spells)
    native = _policy_rows(
        expansion, parent, issues, spells, history, excluded, refresh=refresh, partial_native=True
    )
    index = _date_index(spells, native.values())
    # Ineligible lag-only origins cannot receive a pilot. Their borrowed fold prices still
    # obey the archived hard/consensus rules, so they need no extra proxy download.
    displayed = {x.date for x in issues}
    requested = [r for d, r in native.items() if d in displayed or r["eligible"]]
    evidence = load_proxy_evidence(requested, _omitted_dates(spells, excluded), refresh=refresh)
    effective = {d: _effective(r, evidence[d]) if d in evidence else r for d, r in native.items()}
    if not displayed <= evidence.keys():
        raise ValueError("Missing proxy-availability record for a displayed forecast")
    raw_prices = {r["date"]: np.array([r["probability"]]) for r in rows}
    locks = _locks(plans, _votes(spells, raw_prices, True, 1, _ramp), excluded)
    native_book, effective_book = (_books(policy, index, locks)[1] for policy in (native, effective))
    bank = DonorBank.from_calibration(calibration)
    actual = [
        _point(
            issue,
            old,
            effective[issue.date],
            native_book,
            effective_book,
            bank.before(calendar[issue.positions[0]]),
        )
        for issue, old in zip(issues, originals, strict=True)
    ]
    trial, latest = actual[:-1], actual[-1]
    kept = [r for r in trial if not r["excluded"]]
    dated = {r["date"]: r for r in trial}

    def run(batch):
        evaluate = _health_evaluator(
            parent[batch],
            subjects,
            calendar,
            calibration,
            bank,
            rows,
            spells,
            plans,
            index,
            candidate_policy=effective,
            prior_policy=native,
            prior_multi=True,
        )
        return _paired_bank(parent, batch, latest, kept, dated, excluded, evaluate)

    primary, first = run("primary")
    replication, second = run("replication")
    _write_csv(csv_path, _monthly_csv_rows(trial))
    _write_csv(draw_csv_path, chain(first, second))
    diag = _diagnosis(kept)
    affected = [s for s in diag["bySpell"] if s["changedVsPrior"]]
    focus = min(affected, key=lambda s: (-abs(s["lossChangeVsPrior"]), s["spellStart"])) if affected else None
    start = focus["spellStart"] if focus else None
    return dict(
        spec=SPEC,
        sources=PROXY_SOURCES,
        months=trial,
        latest=latest,
        observed=_windows(kept),
        inclusive=_windows(trial),
        episodes=_episode_leads(parent, rows, trial),
        primary=primary,
        replication=replication,
        diagnosis=diag,
        concentration=dict(
            spellStart=start,
            n=focus["n"] if focus else 0,
            withoutSpell=_windows([r for r in kept if r["spellStart"] != start]) if focus else None,
        ),
    )
