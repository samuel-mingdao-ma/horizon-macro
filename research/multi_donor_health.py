"""A four-contraction holdout for small discounts supported by multiple earlier contractions."""

from collections import defaultdict
from dataclasses import dataclass
from itertools import chain

import numpy as np
import pandas as pd

from cycle_holdout import SIGNALS, _cuts, _locks, _path_evaluator, _votes, _windows
from health_vintages import load_health_vintages
from majority_trial import DonorBank, _write_csv
from multi_spell import _blended_cut
from one_donor import HELD as OLD_HELD, NARROW, WEIGHT, _single_cut
from path_simulation import UNIT, _prepare
from percentile_health import _health_evidence
from permit_taper_trial import permit_history
from risk_ramp import _episode_leads, _monthly_csv_rows, _ramp
from spell_walk_trial import CHOICES, OMIT, _date_index, _eligible_indices, _spell_calendar
from subthreshold_health import (
    FOCUS,
    SPEC as PARENT,
    Schedule,
    _continuous,
    _issue_schedules,
    _paired_bank,
    _point_reading,
    _policy_rows,
    _replay,
    _schedules,
)
from turning_releases import BUNDLED_RELEASES

HELD = (FOCUS, *OLD_HELD)
SPEC = dict(
    PARENT,
    id="expansion-onset-multi-donor-health-v1",
    parentId=PARENT["id"],
    heldOutStarts=list(HELD),
    minimumMultiDonors=2,
    supportThreshold=0.5,
    design="Fix the inherited quarter weight, narrow taper, 40% endpoint and joint bottom-quartile health screen. Require a strict majority of at least two informative, certified earlier contractions to favor a positive taper. The earlier ballots use the original schedules. No labels were used to choose a new threshold, width or weight.",
    activation="For supported multi-donor months satisfying all dated health, breadth and contraction conditions, issue the lower of the matched consensus forecast and p*(1-c*min(p/0.40,1)). Here c=0.0625*2.5/(2.5+abs(six-month permit growth in percent)). Both plans keep their original single-donor rule; a tie among multi-donor ballots withholds the additional discount.",
    selection="Delete May 2006 from fitting. Exclude the four entire named permit contractions from donor training, ALFRED reference distributions and primary scores. Rebuild both the earlier rule and its extension under these same exclusions; historical target labels and base model vintages are shared.",
    vintagePolicy="Use issue-date ALFRED readings through the prior day and the fixed two-month feature lag. Exclude all four contraction calendars and the May 2006 training origin from both expanding percentile references. Each series needs 60 earlier nonmissing months, with midranks for ties.",
    concentration="If the extension changes any retained forecast, remove the whole spell with the largest absolute sum of incremental Brier loss changes from scoring only. Resolve ties by earlier start.",
)


def _supported(ballots):
    total = ballots.sum(axis=0)
    return (total >= 2) & (2 * (total - ballots[0]) > total)


def _supported_price(raw, prior, cut):
    return np.minimum(prior, _continuous(raw, cut))


@dataclass
class SupportedSchedule:
    previous: Schedule
    supported: np.ndarray
    small_cut: float
    raw_ceiling: float | None = None

    @property
    def dynamic(self):
        return self.previous.dynamic | self.supported

    def price(self, raw, paths):
        prior = self.previous.price(raw, paths)
        eligible = self.supported[paths]
        if self.raw_ceiling is not None:
            eligible = eligible & _below_ceiling(raw, self.raw_ceiling)
        return np.where(eligible, _supported_price(raw, prior, self.small_cut), prior)


def _below_ceiling(raw, ceiling):
    """Use the same rounded probability units as the original level warning."""
    return np.rint(raw * UNIT) < round(ceiling * UNIT)


def _books(policy, index, locks):
    previous = _schedules(policy, index, locks)
    candidate = previous.copy()
    for date, r in policy.items():
        i = index[date]
        if i is None or not r["eligible"] or not r["jointlyHealthy"]:
            continue
        yes = _supported(locks[i])
        if yes.any():
            candidate[date] = SupportedSchedule(previous[date], yes, WEIGHT * _cuts(r, True)[NARROW])
    return previous, candidate


def _omitted_dates(spells, excluded):
    omitted = {OMIT}
    for i in excluded:
        s = spells[i]
        omitted.update(d.date().isoformat() for d in pd.date_range(s.start, s.observed_through, freq="MS"))
    return omitted


def _observations(parent, issues, policy, index, plans, votes, locks, spells, excluded, donors):
    books = _books(policy, index, locks)
    readings = []
    for issue, archived in zip(issues, [*parent["months"], parent["latest"]], strict=True):
        d = issue.date
        r = policy[d]
        i = index[d]
        informative = [] if i is None else [j for j in plans[i] if j not in excluded and votes[j].any()]
        ballots = np.zeros(len(CHOICES), int) if i is None else locks[i][:, 0]
        n = int(ballots.sum())
        if len(informative) != n:
            raise ValueError("Observed informative donors do not match the locked spell ballots")
        sole = spells[informative[0]] if n == 1 else None
        support = bool(_supported(ballots))
        cut = float(WEIGHT * _cuts(r, True)[NARROW]) if r["eligible"] else 0.0
        raw, hard, y = r["rawProbability"], r["hardProbability"], r.get("target")
        hist = donors(issue)

        def point(book):
            state = book[d]
            price = None if raw is None else float(state.price(np.array([raw]), np.array([0]))[0])
            return _point_reading(issue, r, _issue_schedules(d, book), hist, price)

        old, new = map(point, books)
        p, prior = new["probability"], old["probability"]
        sole_applied = bool(n == 1 and r["jointlyHealthy"] and cut > 0 and raw is not None and raw > 0)
        multi_applied = p is not None and p < prior - 1e-12
        rec = {k: archived[k] for k in ("date", "issueDate", "recent", "target") if k in archived}
        rec.update({k: archived[k] for k in (*SIGNALS, "levelAlert", "windowStart", "windowEnd")})
        rec.update(
            {k: r[k] for k in ("vintageAsOf", "jointlyHealthy", "rankClaimsLevel", "rankCreditLevel")}
        )
        for signal in ("claims", "credit"):
            for suffix in ("Rank", "ReferenceN", "Below", "Equal"):
                rec[signal + suffix] = r[signal + suffix]
        old_cut = float(books[0][d].cut[0])
        rec.update(
            **new,
            rawProbability=raw,
            hardProbability=hard,
            priorProbability=prior,
            priorAlert=old["alert"],
            priorLevelAlert=old["candidateLevelAlert"],
            priorPointAlert=old["candidatePointAlert"],
            priorSupportYes=old["candidateSupportYes"],
            priorLag1Probability=old["lag1Probability"],
            priorLag3Probability=old["lag3Probability"],
            priorChange1m=old["change1m"],
            priorChange3m=old["change3m"],
            candidateDonors=len(hist),
            spellStart=spells[i].start if i is not None else None,
            contractionMonths=r["contractionMonths"],
            excluded=i in excluded,
            eligible=r["eligible"],
            informativeSpells=n,
            positiveDonors=n - int(ballots[0]),
            multiSupported=support,
            pilotRelativeCut=cut,
            votesByWidth=dict(zip(CHOICES, ballots.tolist(), strict=True)),
            singleDonorStart=sole.start if sole else None,
            singleDonorKnownFrom=sole.known_from if sole else None,
            singleDonorChoice=CHOICES[int(ballots.argmax())] if sole else None,
            singleDonorApplied=sole_applied,
            multiDonorApplied=multi_applied,
            priorFullRelativeCut=None if raw is None else old_cut,
            fullRelativeCut=(
                None if raw is None else max(old_cut, cut if support and r["jointlyHealthy"] else 0.0)
            ),
            lossChangeVsHard=None if y is None else (p - y) ** 2 - (hard - y) ** 2,
            lossChangeVsPrior=None if y is None else (p - y) ** 2 - (prior - y) ** 2,
        )
        readings.append(rec)
    return readings[:-1], readings[-1]


def _diagnosis(kept):
    contractions = [r for r in kept if r["spellStart"] is not None]

    def counts(rows):
        healthy = [r for r in rows if r["jointlyHealthy"]]
        eligible = [r for r in healthy if r["eligible"]]
        zero = sum(r["informativeSpells"] == 0 for r in eligible)
        multi = sum(r["informativeSpells"] >= 2 for r in eligible)
        return dict(
            healthyContraction=len(healthy),
            otherwiseEligible=len(eligible),
            blockedByCount=zero + multi,
            zeroDonors=zero,
            oneDonor=len(eligible) - zero - multi,
            multipleDonors=multi,
            majoritySupported=sum(r["multiSupported"] for r in eligible),
            incrementalDiscounts=sum(r["multiDonorApplied"] for r in rows),
        )

    grouped = defaultdict(list)
    for r in contractions:
        grouped[r["spellStart"]].append(r)
    by_spell = [
        dict(
            spellStart=start,
            n=len(rows),
            **counts(rows),
            lossChangeVsHard=sum(r["lossChangeVsHard"] for r in rows),
            lossChangeVsPrior=sum(r["lossChangeVsPrior"] for r in rows),
        )
        for start, rows in grouped.items()
    ]
    healthy_total = sum(r["jointlyHealthy"] for r in kept)
    c = counts(contractions)
    return dict(
        retained=len(kept),
        contraction=len(contractions),
        healthyRetained=healthy_total,
        healthyOutsideContraction=healthy_total - c["healthyContraction"],
        rankedContraction=sum(
            r["claimsRank"] is not None and r["creditRank"] is not None for r in contractions
        ),
        changedVsHard=sum(abs(r["probability"] - r["hardProbability"]) > 1e-12 for r in kept),
        bySpell=by_spell,
        **c,
    )


def _health_evaluator(cfg, subjects, calendar, calibration, bank, rows, spells, plans, index,
                      *, candidate_policy, prior_policy, prior_multi, candidate_extension=None, prior_extension=None):
    """Fit the same dated permit ballots on each path, then replay two health/discount policies."""
    def hooks(policy, use_multiple, extend=None):
        def blend(row):
            return _single_cut if policy[row["date"]]["jointlyHealthy"] else _blended_cut

        def build(fitted, shocks):
            book = _books(policy, index, fitted)[1] if use_multiple else _schedules(policy, index, fitted)

            if extend is not None:
                book = extend(book, policy, index, fitted)

            def replay(issue, raw, initial_price, original):
                return _replay(
                    issue, shocks, bank.before(calendar[issue.positions[0]]),
                    _issue_schedules(issue.date, book), raw, initial_price, original,
                )
            return replay
        return blend, build

    candidate_blend, candidate_replay = hooks(candidate_policy, True, candidate_extension)
    prior_blend, prior_replay = hooks(prior_policy, prior_multi, prior_extension)
    return _path_evaluator(
        cfg["n"], cfg["seed"], subjects, calendar, calibration, bank, rows, spells, plans, index,
        {"candidate": (True, _ramp), "prior": (True, _ramp)},
        cut_blends={"candidate": candidate_blend, "prior": prior_blend},
        policy_replays={"candidate": candidate_replay, "prior": prior_replay},
    )


def build_multi_donor_health(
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
    if parent["spec"]["id"] != PARENT["id"] or parent["spec"]["heldOutStarts"] != list(OLD_HELD):
        raise ValueError("Expected the three-exclusion continuous single-donor study")
    calendar, subjects, live, _ = _prepare(expansion, momentum, legs)
    issues = [*subjects, live]
    rows = taper["months"]
    originals = [*parent["months"], parent["latest"]]
    if [r.get("date") or r["issueDate"] for r in originals] != [x.date for x in issues]:
        raise ValueError("The prior study must cover the same dated issues and current forecast")
    releases = [
        r for r in (BUNDLED_RELEASES if releases is None else releases) if r["announced"] < live.date
    ]
    history = permit_history(permit_source)
    spells = _spell_calendar(history, rows, releases, live.date)
    by_start = {s.start: i for i, s in enumerate(spells)}
    excluded = {by_start[s] for s in HELD}
    plans = _eligible_indices(spells)
    policy = _policy_rows(expansion, parent, issues, spells, history, excluded, refresh=refresh)
    # The parent already attempted these same historical releases during this build.
    # Re-rank their cached vintages against the four-exclusion reference distribution.
    ranks = _health_evidence(
        originals, load_health_vintages([x.date for x in issues]), _omitted_dates(spells, excluded)
    )
    for date, evidence in ranks.items():
        policy[date].update(evidence)
    index = _date_index(spells, policy.values())
    bank = DonorBank.from_calibration(calibration)

    def donors(issue):
        return bank.before(calendar[issue.positions[0]])

    prices = {r["date"]: np.array([r["probability"]]) for r in rows}
    votes = _votes(spells, prices, True, 1, _ramp)
    locks = _locks(plans, votes, excluded)
    trial, latest = _observations(
        parent, issues, policy, index, plans, votes, locks, spells, excluded, donors
    )
    dated = {r["date"]: r for r in trial}
    kept = [r for r in trial if not r["excluded"]]

    def run(batch):
        cfg = parent[batch]
        evaluate = _health_evaluator(
            cfg, subjects, calendar, calibration, bank, rows, spells, plans, index,
            candidate_policy=policy, prior_policy=policy, prior_multi=False,
        )
        return _paired_bank(parent, batch, latest, kept, dated, excluded, evaluate)

    primary, first = run("primary")
    replication, second = run("replication")
    _write_csv(csv_path, _monthly_csv_rows(trial))
    _write_csv(draw_csv_path, chain(first, second))
    diagnosis = _diagnosis(kept)
    affected = [s for s in diagnosis["bySpell"] if s["incrementalDiscounts"]]
    focus = (
        min(affected, key=lambda s: (-abs(s["lossChangeVsPrior"]), s["spellStart"])) if affected else None
    )
    start = focus["spellStart"] if focus else None
    concentration = dict(
        spellStart=start,
        n=focus["n"] if focus else 0,
        withoutSpell=_windows([r for r in kept if r["spellStart"] != start]) if focus else None,
    )
    return dict(
        spec=SPEC,
        months=trial,
        latest=latest,
        observed=_windows(kept),
        inclusive=_windows(trial),
        episodes=_episode_leads(parent, rows, trial),
        primary=primary,
        replication=replication,
        diagnosis=diagnosis,
        concentration=concentration,
    )
