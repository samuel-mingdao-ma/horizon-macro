"""A second macro vote for issued recession warnings close to the 30% line."""

from itertools import chain

import numpy as np

from joint_stress import UNIT
from majority_trial import DonorBank, _confirmed, _paired, _write_csv
from path_calibration import draw_shocks
from path_simulation import BLOCK, MAY, ONSET, _evaluate, _prepare, _price, wilson
from permit_taper_trial import permit_history
from spell_walk_trial import (
    OMIT,
    SPEC as WALK_SPEC,
    WINDOWS,
    _date_index,
    _eligible_indices,
    _prob,
    _rates,
    _select,
    _spell_calendar,
)
from turning_releases import BUNDLED_RELEASES

RULES = {
    "base": (None, None),
    "primary": (0.30, 0.32),
    "narrow": (0.30, 0.31),
    "wide": (0.30, 0.33),
    "symmetric": (0.28, 0.32),
}
DIRECTIONS = ("claimsRising", "creditTightening", "permitsSlowing")
SPEC = dict(
    id="expansion-onset-band-confirm-v1",
    parentId=WALK_SPEC["id"],
    targetPassRate=0.2909,
    threshold=0.30,
    requiredVotes=2,
    requiredObserved=3,
    rules={k: dict(low=lo, high=hi) for k, (lo, hi) in RULES.items()},
    design="The primary window [30%,32%) and its [30%,31%), [30%,33%) and [28%,32%) sensitivities were fixed before this replay. All comparisons use the same two-informative-spell probability and existing majority warning.",
    warning="At a given issue use its own repriced probability, rounded to 12 decimals, and dated macro signals. Inside the window keep an existing warning only if all three signals are observable and at least two deteriorated. This veto applies to overlapping level/pace signals. Below the primary window the existing supplementary rule remains in force. The veto can only remove warnings.",
    attribution="For each quiet issue unexpected alerts are simulated majority alarms when its observed majority alarm was off. Single-month rescues count baseline quiet-cap failures that clear both full and recent caps if its alert alone is deleted, even if the proposed rule would leave that issue alone. Joint rescues also require baseline lead and the unchanged probability tests. Counts can overlap between months.",
    scoring="Require strictly smaller full and recent Brier than the same-path hard and majority forecasts, full and recent scores no worse than unchanged-yield majority, earlier score no worse than same-path majority, and earlier excluding May 2006 no worse than same-path hard and majority. The refit sensitivity also removes May 2006 from training when pricing each issue and applying the band.",
)


def _in_band(p, rule):
    lo, hi = RULES[rule]
    units = np.rint(p * UNIT)
    return (units >= round(lo * UNIT)) & (units < round(hi * UNIT))


def _macro_support(row):
    return row["observedSignals"] == 3 and row["votes"] >= 2


def _warning(base, p, rule, supported):
    if rule == "base" or supported:
        return base
    return base & ~_in_band(p, rule)


def _reading(walk, taper):
    d = walk.get("date", walk.get("issueDate"))
    p, base = walk["confirmedProbability"], walk["walkAlert"]
    if taper.get("date", taper.get("issueDate")) != d or taper["majorityAlert"] != base:
        raise ValueError("The parent forecast archives do not match")
    band = None if p is None else bool(_in_band(p, "primary"))
    alert = None if p is None else bool(_warning(base, p, "primary", _macro_support(taper)))
    r = {k: taper[k] for k in ("featureDate", "votes", "observedSignals", *DIRECTIONS)}
    r.update(
        rawProbability=walk["probability"],
        probability=p,
        levelAlert=walk["levelAlert"],
        baseAlert=base,
        primaryAlert=alert,
        inBand=band,
        primaryVeto=None if base is None else base and not alert,
    )
    return (
        dict(date=d, target=walk["target"], recent=walk["recent"], **r)
        if "date" in walk
        else dict(issueDate=d, **r)
    )


def _score_guards(losses):
    all_, recent, earlier, omitted = (losses[k] for k in WINDOWS)
    return (
        (all_[0] <= 0)
        & (recent[0] <= 0)
        & (all_[1] < 0)
        & (recent[1] < 0)
        & (all_[2] < 0)
        & (recent[2] < 0)
        & (earlier[2] <= 0)
        & (omitted[1] <= 0)
        & (omitted[2] <= 0)
    )


def _quiet_limits(full, recent, full_cap, recent_cap):
    return (full <= full_cap) & (recent <= recent_cap)


def _one_issue(row, base, kept, band, level, full_count, recent_count, caps, already_quiet, lead_score):
    if row["target"]:
        rescue = np.zeros_like(base)
    else:
        rescue = (
            base & ~already_quiet & _quiet_limits(full_count - 1, recent_count - int(row["recent"]), *caps)
        )
    veto = base & ~kept
    return dict(
        baseAlerts=int(base.sum()),
        primaryAlerts=int(kept.sum()),
        bandAlerts=int((band & base).sum()),
        removed=int(veto.sum()),
        unexpectedAlerts=0 if row["baseAlert"] else int(base.sum()),
        upwardCrossings=0 if row["levelAlert"] else int((base & level).sum()),
        quietCapRescues=int(rescue.sum()),
        jointRescues=int((rescue & lead_score).sum()),
        actionableRescues=int((rescue & veto).sum()),
        unexpectedRescues=0 if row["baseAlert"] else int(rescue.sum()),
    )


def _observed(rows, walk, taper):
    out = {}
    for k, s in walk["observed"].items():
        if k == "all":
            cohort = rows
        elif k == "rolling120":
            cohort = [r for r in rows if r["recent"]]
        else:
            cohort = [
                r for r in rows if not r["recent"] and (k != "earlierWithoutMay2006" or r["date"] != OMIT)
            ]
        out[k] = {
            f: s[f] for f in ("n", "hardBrier", "horizonBrier", "majorityBrier", "levelQuiet", "quietN")
        }
        out[k].update(
            probabilityBrier=s["confirmedBrier"],
            refitBrier=s["confirmedRefitBrier"],
            baseQuiet=s["walkQuiet"],
            primaryQuiet=sum(r["primaryAlert"] for r in cohort if not r["target"]),
            baseHits=sum(r["baseAlert"] for r in cohort if r["target"]),
            positiveN=sum(r["target"] for r in cohort),
            primaryHits=sum(r["primaryAlert"] for r in cohort if r["target"]),
        )
    episodes = []
    for ep in taper["episodes"]:
        pre = [
            (r, old["monthsToOnset"])
            for r, old in zip(rows, taper["months"], strict=True)
            if r["target"] and old["onsetDate"] == ep["onsetDate"]
        ]

        def lead(field):
            return max((l for r, l in pre if r[field]), default=None)

        episodes.append(
            dict(
                onsetDate=ep["onsetDate"],
                coverage=ep["coverage"],
                levelLead=lead("levelAlert"),
                baseLead=lead("baseAlert"),
                primaryLead=lead("primaryAlert"),
            )
        )
    return out, episodes


def _run(
    batch,
    issues,
    calendar,
    calibration,
    bank,
    rows,
    evidence,
    spells,
    plan,
    index,
    walk,
    episode_dates,
    live_date,
):
    parent = walk[batch]
    n, seed = parent["n"], parent["seed"]
    shocks = draw_shocks(calibration, calendar, n, seed, BLOCK)
    issues_by_date = {issue.date: issue for issue in issues}

    def raw_for_date(d):
        issue = issues_by_date[d]
        end = shocks[issue.positions[-1]]
        return _price(issue.model, 3, end[:, 1] - end[:, 0])

    _, _, choices, refits, _ = _select(spells, plan, n, raw_for_date)
    # Store booleans for the full calendar so individual quiet-cap counterfactuals use
    # the identical paths and thresholds as the end-to-end score. Each column is one path.
    methods = tuple(RULES)
    m = len(issues)
    levels = np.empty((m, n), bool)
    band = np.empty_like(levels)
    alerts = {k: np.empty_like(levels) for k in methods}
    refit_alerts = {k: np.empty_like(levels) for k in methods}
    losses = [{k: np.zeros((3, n)) for k in WINDOWS} for _ in range(2)]
    for t, (issue, e) in enumerate(zip(issues, evidence, strict=True)):
        raw, level, point, _ = _evaluate(issue, shocks)
        reliability = _confirmed(issue, shocks, point, bank.before(calendar[issue.positions[0]]))
        rates, _ = _rates(e)
        j = index[issue.date]
        hard = _prob(raw, rates[0])
        levels[t] = level
        forecast = _prob(raw, rates[choices[j]]) if j is not None else hard
        refit = _prob(raw, rates[refits[j]]) if j is not None else hard
        band[t] = _in_band(forecast, "primary")
        supported = _macro_support(e)
        for name in methods:
            alerts[name][t] = _warning(reliability, forecast, name, supported)
            refit_alerts[name][t] = _warning(reliability, refit, name, supported)
        y = e["target"]
        refs = np.array([np.broadcast_to((e["probability"] - y) ** 2, (n,)), (hard - y) ** 2, (raw - y) ** 2])
        which = ["all", "rolling120" if e["recent"] else "earlier"]
        if not e["recent"] and issue.date != OMIT:
            which.append("earlierWithoutMay2006")
        for state, p in zip(losses, (forecast, refit), strict=True):
            difference = (p - y) ** 2 - refs
            for k in which:
                state[k] += difference
    scores, refit_scores = map(_score_guards, losses)
    quiet_rows = np.array([not r["target"] for r in rows])
    recent = np.array([r["recent"] for r in rows])
    full_cap = np.minimum(levels[quiet_rows].sum(axis=0), walk["observed"]["all"]["levelQuiet"])
    recent_cap = np.minimum(
        levels[quiet_rows & recent].sum(axis=0), walk["observed"]["rolling120"]["levelQuiet"]
    )
    episode_origins = {
        date: [
            (i, int(e["monthsToOnset"]))
            for i, e in enumerate(evidence)
            if e["onsetDate"] == date and e["target"]
        ]
        for date in episode_dates
    }

    def leads(flags, date):
        lead = np.zeros(n, int)
        for i, distance in episode_origins[date]:
            np.maximum(lead, flags[i] * distance, out=lead)
        return lead

    level_lead = leads(levels, ONSET)
    may_index = next(i for i, r in enumerate(rows) if r["date"] == MAY)

    def summarize_decisions(flags, valid_scores):
        lead = leads(flags, ONSET)
        lead_ok = flags[may_index] & (lead >= 11) & (lead > level_lead)
        full, recent_quiet = flags[quiet_rows].sum(axis=0), flags[quiet_rows & recent].sum(axis=0)
        quiet_ok = _quiet_limits(full, recent_quiet, full_cap, recent_cap)
        return (
            lead,
            full,
            recent_quiet,
            dict(
                lead=lead_ok,
                quiet=quiet_ok,
                ceiling=lead_ok & quiet_ok,
                joint=lead_ok & quiet_ok & valid_scores,
            ),
        )

    controls = {e: leads(alerts["base"], e) for e in episode_dates}
    results = {}
    counted = {}
    baseline_joint = None
    cols = dict(
        levelLead2001=level_lead,
        allQuietCap=full_cap,
        recentQuietCap=recent_cap,
        scoreOnly=scores,
        refitScoreOnly=refit_scores,
    )

    def count(mask):
        return wilson(int(mask.sum()), n)

    for name in methods:
        lead, full, recent_quiet, gates = summarize_decisions(alerts[name], scores)
        *_, alt = summarize_decisions(refit_alerts[name], refit_scores)
        gates["refitJoint"] = alt["joint"]
        if name == "base":
            baseline_joint = gates["joint"]
        eps = []
        for date in episode_dates:
            l, b = leads(alerts[name], date), controls[date]
            eps.append(
                dict(
                    onsetDate=date,
                    earlier=int((l > b).sum()),
                    equal=int((l == b).sum()),
                    later=int((l < b).sum()),
                    misses=int((l == 0).sum()),
                    baseMisses=int((b == 0).sum()),
                )
            )
        results[name] = dict(
            gates={k: count(v) for k, v in gates.items()},
            episodes=eps,
            pairedVsBase=_paired(baseline_joint, gates["joint"]),
        )
        counted[name] = (full, recent_quiet, gates)
        cols.update(
            {
                name + "Lead2001": lead,
                name + "MayAlert": alerts[name][may_index],
                name + "AllQuiet": full,
                name + "RecentQuiet": recent_quiet,
                name + "Joint": gates["joint"],
                name + "RefitJoint": gates["refitJoint"],
            }
        )
    full, recent_quiet, g = counted["base"]
    if any(
        results["base"]["gates"][field]["passed"] != parent["gates"][prior]["passed"]
        for field, prior in [
            ("joint", "confirmedJoint"),
            ("refitJoint", "confirmedRefitJoint"),
            ("lead", "lead"),
            ("ceiling", "ceiling"),
            ("quiet", "quiet"),
        ]
    ):
        raise ValueError("Near-threshold simulation does not reproduce its two-spell parent")
    for i, r in enumerate(rows):
        r[batch] = _one_issue(
            r,
            alerts["base"][i],
            alerts["primary"][i],
            band[i],
            levels[i],
            full,
            recent_quiet,
            (full_cap, recent_cap),
            g["quiet"],
            g["lead"] & scores,
        )
    # Outcome-ranked attribution only. The issuance rule never consults these ranks.
    top = sorted(
        np.flatnonzero(quiet_rows), key=lambda i: (-rows[i][batch]["unexpectedAlerts"], rows[i]["date"])
    )[:2]
    delta = alerts["base"][top].astype(int) - alerts["primary"][top]
    removed_all = delta.sum(axis=0)
    removed_recent = delta[recent[top]].sum(axis=0)
    new_full, new_recent, new_gates = counted["primary"]
    only = (
        g["lead"]
        & scores
        & _quiet_limits(full - removed_all, recent_quiet - removed_recent, full_cap, recent_cap)
    )
    excluding = (
        new_gates["lead"]
        & scores
        & _quiet_limits(new_full + removed_all, new_recent + removed_recent, full_cap, recent_cap)
    )
    concentration = dict(
        dates=[rows[i]["date"] for i in top], onlyTopTwo=count(only), excludingTopTwo=count(excluding)
    )
    cols.update(onlyTopTwoJoint=only, excludingTopTwoJoint=excluding)

    def draws():
        for j in range(n):
            yield dict(
                date=live_date, batch=batch, seed=seed, draw=j + 1, **{k: int(v[j]) for k, v in cols.items()}
            )

    return (
        dict(
            n=n,
            seed=seed,
            requiredPasses=parent["requiredPasses"],
            scoreOnly=count(scores),
            refitScoreOnly=count(refit_scores),
            rules=results,
            concentration=concentration,
        ),
        draws(),
    )


def build_band_confirmation(
    expansion,
    momentum,
    legs,
    taper,
    walk,
    calibration,
    *,
    permit_source=None,
    releases=None,
    csv_path=None,
    draw_csv_path=None
):
    calendar, issues, live, _ = _prepare(expansion, momentum, legs)
    trows, wrows = taper["months"], walk["months"]
    if [i.date for i in issues] != [r["date"] for r in wrows] or live.date != walk["latest"]["issueDate"]:
        raise ValueError("Band confirmation needs the same scored forecasts as its probability model")
    history = permit_history(permit_source)
    releases = [r for r in (BUNDLED_RELEASES if releases is None else releases) if r["announced"] < live.date]
    spells = _spell_calendar(history, trows, releases, live.date)
    plan, index = _eligible_indices(spells), _date_index(spells, [*trows, taper["latest"]])
    rows = [_reading(w, t) for w, t in zip(wrows, trows, strict=True)]
    latest = _reading(walk["latest"], taper["latest"])
    observed, episodes = _observed(rows, walk, taper)
    bank = DonorBank.from_calibration(calibration)
    args = (
        issues,
        calendar,
        calibration,
        bank,
        rows,
        trows,
        spells,
        plan,
        index,
        walk,
        [e["onsetDate"] for e in episodes],
        live.date,
    )
    main, primary_csv = _run("primary", *args)
    replication, replication_csv = _run("replication", *args)
    _write_csv(draw_csv_path, chain(primary_csv, replication_csv))

    def flat(r):
        result = {k: v for k, v in r.items() if k not in ("primary", "replication")}
        for name in ("primary", "replication"):
            result.update({name + k[0].upper() + k[1:]: v for k, v in r[name].items()})
        return result

    _write_csv(csv_path, map(flat, rows))
    return dict(
        spec=SPEC,
        months=rows,
        latest=latest,
        observed=observed,
        episodes=episodes,
        primary=main,
        replication=replication,
    )
