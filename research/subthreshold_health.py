"""A continuous, jointly healthy single-contraction discount and its paired warning replay."""

from dataclasses import dataclass, replace
from itertools import chain

import numpy as np
import pandas as pd

from band_confirmation import _macro_support, _warning
from confirmation_trial import signal_evidence
from cycle_holdout import _cuts, _locks, _path_evaluator, _votes, _windows
from forecast_ledger import month_offset
from health_vintages import FIRST, load_health_vintages
from high_risk_discount import _weak
from majority_trial import DonorBank, _write_csv
from multi_spell import _blended_cut
from one_donor import HELD, _single_cut
from path_simulation import _evaluate_prices, _prepare, _price
from percentile_health import SPEC as PARENT, _health_evidence
from permit_taper_trial import permit_history
from risk_ramp import HIGH, LOWER, _batch_summary, _episode_leads, _monthly_csv_rows, _ramp
from spell_walk_trial import OMIT, _date_index, _eligible_indices, _prob, _samples, _spell_calendar
from turning_releases import BUNDLED_RELEASES

FOCUS = "2018-11-01"
SPEC = dict(
    PARENT,
    id="expansion-onset-subthreshold-health-v1",
    parentId=PARENT["id"],
    lower=0.0,
    upper=HIGH,
    warningThreshold=LOWER,
    activation="With contracting permits, complete weak signal breadth, exactly one informative donor and both health ranks at or below 25%, multiply the earned relative cut by min(p / 0.40, 1). There is no positive lower trigger. All other states keep the previous percentile-screened schedule.",
    design="One continuous proportional activation was specified without fitting an endpoint, a slope or an exponent to the two 2018 outcomes. The inherited upper endpoint is 40%. The original donor policies and ballots remain fixed; only activation of an earned single-donor discount changes. These previously inspected outcomes make the exercise exploratory.",
    warning="Reprice the current, previous and third-prior calendar months under the issuing fold, with a separately dated schedule for each origin. Recompute the level-or-pace-and-curve rule, then require strictly more than half of eligible historical four-month Treasury donor paths. Each inner path uses its outer history’s already locked policy. Reapply the near-threshold macro veto to the resulting issue probability.",
    label="Expansion origins use the first USREC 0-to-1 transition in the twelve following calendar months. Targets are retrospective. They are excluded from the candidate's health ranking and issue-date eligibility.",
    targetSource="https://fred.stlouisfed.org/series/USREC",
    concentration="Remove the entire November 2018 permit contraction from retained scoring, with the original three fitting exclusions and May 2006 training deletion. This is attribution under the fixed historical fit.",
)


def _continuous(raw, cut):
    """The linear relative activation produces a quadratic absolute cut below 40%."""
    return np.where(raw >= HIGH, raw * (1 - cut), raw - cut * raw**2 / HIGH)


@dataclass
class Schedule:
    cut: np.ndarray
    single: np.ndarray
    constant: bool

    @property
    def dynamic(self):
        return self.single

    def price(self, raw, paths):
        cut = self.cut[paths]
        if self.constant:
            return _prob(raw, cut)
        return np.where(self.single[paths], _continuous(raw, cut), _ramp(raw, cut))


def _schedules(rows, index, locks):
    n = locks[0].shape[1]
    book = {}
    for date, r in rows.items():
        i = index[date]
        rates = _cuts(r, True)
        if i is None or np.all(rates == rates[0]):
            book[date] = Schedule(np.full(n, rates[0]), np.zeros(n, bool), True)
            continue
        ballots = locks[i]
        eligible = r["eligible"] and r["jointlyHealthy"]
        cut = _single_cut(rates, ballots) if eligible else _blended_cut(rates, ballots)
        book[date] = Schedule(cut, eligible & (ballots.sum(axis=0) == 1), False)
    return book


def _issue_schedules(date, book):
    return [book.get(month_offset(date, i)) for i in (-3, -2, -1, 0)]


def _priced(model, i, pair, schedules, indices):
    raw = _price(model, i, pair[:, 1] - pair[:, 0])
    state = schedules[i]
    return raw if state is None else state.price(raw, indices)


def _full_rule(local, moves, schedules, indices):
    def price(i, pair):
        return _priced(local.model, i, pair, schedules, indices)

    return _evaluate_prices(local, moves, price)


def _support(local, readings, donors, schedules, indices):
    """Enumerate every historical donor; keep each outer path's separately fitted schedule."""
    combined = readings[:, :, None, :] + donors.transpose(1, 0, 2)[:, None, :, :]
    ids = np.repeat(indices, len(donors))
    _, _, votes, _ = _full_rule(local, combined.reshape(4, -1, 2), schedules, ids)
    return votes.reshape(len(indices), len(donors)).sum(axis=1)


def _replay(issue, shocks, donors, schedules, raw, prior, original):
    current = schedules[3]
    # Parent schedules cannot cross 30% and leave everything below it intact. Thus only
    # a continuous schedule at t, t-1 or t-3 can alter the level or pace/leg vote.
    affected = np.zeros(len(raw), bool)
    for i in (0, 2, 3):
        if schedules[i] is not None:
            affected |= schedules[i].dynamic
    paths = np.flatnonzero(affected)
    if not len(paths):
        return prior, original
    p = prior.copy()
    if current is not None:
        chosen = np.flatnonzero(current.dynamic)
        p[chosen] = current.price(raw[chosen], chosen)
    base = original.copy()
    base[paths] = False
    local = replace(issue, positions=np.arange(4))
    readings = shocks[issue.positions[:, None], paths[None, :]]
    _, _, point, _ = _full_rule(local, readings, schedules, paths)
    yes = paths[point]
    if not len(yes):
        return p, base
    spreads = np.sort(donors[:, -1, 1] - donors[:, -1, 0])
    pivot = spreads[(len(spreads) - 1) // 2 if issue.model.beta >= 0 else len(spreads) // 2]
    pairs = shocks[issue.positions[-1], yes].copy()
    pairs[:, 1] += pivot
    # The level predicate is monotone: the old cut preserves the raw 30% decision,
    # and the small continuous schedule increases with raw risk. A pivotal level
    # above the line guarantees a majority. Enumerate near-boundaries and pace cases.
    easy = _priced(issue.model, 3, pairs, schedules, yes) > LOWER + 1e-8
    base[yes[easy]] = True
    for chunk in range(0, len(yes[~easy]), 96):
        group = yes[~easy][chunk : chunk + 96]
        samples = shocks[issue.positions[:, None], group[None, :]]
        support = _support(local, samples, donors, schedules, group)
        base[group] = support * 2 > len(donors)
    return p, base


def _point_reading(issue, r, schedules, donors, price):
    """Reconstruct the observed alert with the issue fold, dated prices and full inner donor bank."""
    if price is None:
        fields = (
            "probability",
            "alert",
            "candidateLevelAlert",
            "candidatePointAlert",
            "candidateSupportYes",
            "lag1Probability",
            "lag3Probability",
            "change1m",
            "change3m",
        )
        values = dict.fromkeys(fields)
    else:
        local = replace(issue, positions=np.arange(4))
        zero = np.zeros((4, 1, 2))
        idx = np.array([0])
        _, level, point, _ = _full_rule(local, zero, schedules, idx)
        support = int(_support(local, zero, donors, schedules, idx)[0])
        flag = bool(point[0] and 2 * support > len(donors))
        lagged = [
            (
                None
                if issue.model.base[i] is None
                else float(_priced(issue.model, i, zero[i], schedules, idx)[0])
            )
            for i in (2, 0)
        ]
        alert = bool(_warning(flag, price, "primary", _macro_support(r)))
        values = dict(
            probability=price,
            alert=alert,
            candidateLevelAlert=bool(level[0]),
            candidatePointAlert=bool(point[0]),
            candidateSupportYes=support,
            lag1Probability=lagged[0],
            lag3Probability=lagged[1],
            change1m=None if lagged[0] is None else price - lagged[0],
            change3m=None if lagged[1] is None else price - lagged[1],
        )
    return values


def _observed_reading(issue, archive, schedules, donors):
    r = dict(archive)
    raw, prior, y = r["rawProbability"], r["probability"], r.get("target")
    state = schedules[3]
    active = state is not None and state.single[0]
    price = prior
    if active and raw is not None:
        price = float(state.price(np.array([issue.model.base[3]]), np.array([0]))[0])
    values = _point_reading(issue, r, schedules, donors, price)
    new = values["probability"]
    applied = new is not None and active and r["fullRelativeCut"] > 0 and raw > 0
    date = issue.date
    return dict(
        r,
        **values,
        priorProbability=prior,
        priorAlert=r["alert"],
        priorSingleDonorApplied=r["singleDonorApplied"],
        singleDonorApplied=applied,
        subthresholdApplied=bool(applied and raw < LOWER),
        priorActivation=r["activation"],
        priorInRamp=r["inRamp"],
        activation=min(raw / HIGH, 1) if active and raw is not None else r["activation"],
        inRamp=(0 < raw < HIGH) if active and raw is not None else r["inRamp"],
        candidateDonors=len(donors),
        windowStart=month_offset(date, 1),
        windowEnd=month_offset(date, 12),
        lossChangeVsHard=None if y is None else (new - y) ** 2 - (r["hardProbability"] - y) ** 2,
        lossChangeVsPrior=None if y is None else (new - y) ** 2 - (prior - y) ** 2
    )


def _policy_rows(expansion, parent, issues, spells, history, excluded, refresh=False, *, partial_native=False):
    originals = [*parent["months"], parent["latest"]]
    rows = {}
    for r in originals:
        date = r.get("date") or r["issueDate"]
        rows[date] = dict(r, contractionMonths=history.get(date, (None, None))[1])
    # Lag origins need their own eligibility even when no mature expansion target exists.
    needed = {month_offset(issue.date, lag) for issue in issues for lag in (-1, -3)} - rows.keys()
    by_date = {r["date"]: r for r in expansion["history"]}
    extra = []
    for d in sorted(needed & by_date.keys()):
        source = by_date[d]
        signals = signal_evidence(source, by_date.get(month_offset(d, -3)))
        votes = [signals[k] for k in ("claimsRising", "creditTightening", "permitsSlowing")]
        growth, streak = history.get(d, (None, None))
        rec = dict(
            date=d,
            featureDate=source["featureDate"],
            permitGrowth6=growth,
            contractionMonths=streak,
            votes=sum(v is True for v in votes),
            observedSignals=sum(v is not None for v in votes),
        )
        rows[d] = dict(rec, eligible=growth is not None and growth < 0 and _weak(rec), jointlyHealthy=False)
        if rows[d]["eligible"] and d > (min(FIRST.values()) if partial_native else max(FIRST.values())):
            extra.append(rows[d])
    if extra:
        # A missing vintage withholds the single-donor cut, just as for scored dates.
        omit = {OMIT}
        for i in excluded:
            omit.update(
                d.date().isoformat()
                for d in pd.date_range(spells[i].start, spells[i].observed_through, freq="MS")
            )
        ranks = _health_evidence(
            extra, load_health_vintages([r["date"] for r in extra], refresh=refresh), omit
        )
        for row in extra:
            row.update(ranks[row["date"]])
    return rows


def _paired_bank(parent, batch, latest, kept, dated, excluded, evaluate):
    """Score both plans on identical paths and retain pointwise and per-draw differences."""
    n = parent[batch]["n"]
    diffs = {k: np.zeros(n) for k in _samples(kept)}

    def attribute(r, raw, hard, prob, prior):
        record = dated[r["date"]]
        y = r["target"]
        change = (prob - y) ** 2 - (prior - y) ** 2
        record[batch + "Paths"] = dict(
            changedVsHard=int(np.count_nonzero(np.abs(prob - hard) > 1e-12)),
            changedVsPrior=int(np.count_nonzero(np.abs(prob - prior) > 1e-12)),
            meanLossChangeVsPrior=float(change.mean()),
            meanLossChangeVsHard=float(np.mean((prob - y) ** 2 - (hard - y) ** 2)),
        )
        if not record["excluded"]:
            diffs["all"] += change
            diffs["rolling120" if r["recent"] else "earlier"] += change
            if not r["recent"] and r["date"] != OMIT:
                diffs["earlierWithoutMay2006"] += change

    def alerts(r, alarm, prior_alarm):
        dated[r["date"]][batch + "Paths"]["alertChangedVsPrior"] = int(
            np.count_nonzero(alarm != prior_alarm)
        )

    gates, cols, loss = evaluate(
        excluded, "candidate", True, compare="prior", observe=attribute, observe_alerts=alerts
    )
    gates["priorJoint"] = evaluate(excluded, "prior")
    summary, records = _batch_summary(parent, batch, latest, gates, cols, loss, kept)
    sizes = {k: len(v) for k, v in _samples(kept).items()}

    def draws():
        for i, row in enumerate(records):
            yield dict(row, **{k + "VsPrior": format(v[i] / sizes[k], ".15g") for k, v in diffs.items()})

    return summary, draws()


def build_subthreshold_health(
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
    draw_csv_path=None,
    refresh=False
):
    if parent["spec"]["id"] != PARENT["id"] or parent["spec"]["heldOutStarts"] != list(HELD):
        raise ValueError("The continuous activation requires the matched percentile-health study")
    calendar, subjects, live, _ = _prepare(expansion, momentum, legs)
    rows = taper["months"]
    if [r["date"] for r in rows] != [r["date"] for r in parent["months"]] or taper["latest"][
        "issueDate"
    ] != parent["latest"]["issueDate"]:
        raise ValueError("Dated percentile evidence and forecast issues must match")
    releases = [r for r in (BUNDLED_RELEASES if releases is None else releases) if r["announced"] < live.date]
    history = permit_history(permit_source)
    spells = _spell_calendar(history, rows, releases, live.date)
    by_start = {s.start: i for i, s in enumerate(spells)}
    excluded = {by_start[s] for s in HELD}
    plans = _eligible_indices(spells)
    policy = _policy_rows(expansion, parent, [*subjects, live], spells, history, excluded, refresh=refresh)
    index = _date_index(spells, policy.values())
    bank = DonorBank.from_calibration(calibration)

    def donors(issue):
        return bank.before(calendar[issue.positions[0]])

    prices = {r["date"]: np.array([r["probability"]]) for r in rows}
    locks = _locks(plans, _votes(spells, prices, True, 1, _ramp), excluded)
    book = _schedules(policy, index, locks)
    actual = [
        _observed_reading(issue, policy[issue.date], _issue_schedules(issue.date, book), donors(issue))
        for issue in [*subjects, live]
    ]
    trial, latest = actual[:-1], actual[-1]
    kept = [r for r in trial if not r["excluded"]]
    dated = {r["date"]: r for r in trial}

    def factory(fitted, shocks):
        schedules = _schedules(policy, index, fitted)

        def replay(issue, raw, prior, original):
            return _replay(
                issue, shocks, donors(issue), _issue_schedules(issue.date, schedules), raw, prior, original
            )

        return replay

    def run(batch):
        n, seed = parent[batch]["n"], parent[batch]["seed"]

        def choose(row):
            return _single_cut if policy[row["date"]]["jointlyHealthy"] else _blended_cut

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
            {"candidate": (True, _ramp), "prior": (True, _ramp)},
            cut_blends={"candidate": choose, "prior": choose},
            policy_replays={"candidate": factory},
        )
        return _paired_bank(parent, batch, latest, kept, dated, excluded, evaluate)

    primary, first = run("primary")
    replication, second = run("replication")
    _write_csv(csv_path, _monthly_csv_rows(trial))
    _write_csv(draw_csv_path, chain(first, second))
    focus = [r for r in kept if r["spellStart"] == FOCUS]
    concentration = dict(
        spellStart=FOCUS,
        spellEnd=spells[by_start[FOCUS]].end,
        n=len(focus),
        positiveN=sum(r["target"] for r in focus),
        changedMonths=[r["date"] for r in focus if abs(r["lossChangeVsPrior"]) > 1e-12],
        withoutSpell=_windows([r for r in kept if r["spellStart"] != FOCUS]),
    )
    return dict(
        spec=SPEC,
        months=trial,
        latest=latest,
        observed=_windows(kept),
        inclusive=_windows(trial),
        episodes=_episode_leads(parent, rows, trial),
        concentration=concentration,
        primary=primary,
        replication=replication,
    )
