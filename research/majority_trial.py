"""Paired evaluation of a strict majority confirmation on noisy monthly Treasury observations."""

import csv
from dataclasses import dataclass, replace
from math import sqrt
from pathlib import Path
from tempfile import NamedTemporaryFile

import numpy as np
import pandas as pd

from joint_stress import UNIT
from path_calibration import draw_shocks
from path_simulation import (
    BLOCK,
    DRAWS,
    FEB,
    MAY,
    ONSET,
    PERIODS,
    SEED,
    SPEC as PATH_SPEC,
    _collect,
    _evaluate,
    _gates,
    _prepare,
    _price,
    _quantiles,
    wilson,
)

REPLICATION_SEED = 5342020
REPLICATION_DRAWS = 5000
BAND = (0.28, 0.32)
SPEC = dict(
    id='expansion-onset-majority-v1',
    parentId=PATH_SPEC['id'],
    seed=SEED,
    draws=DRAWS,
    threshold=0.30,
    nearBand=list(BAND),
    confirmation=0.5,
    donorMonths=4,
    blockMonths=BLOCK,
    replicationSeed=REPLICATION_SEED,
    replicationDraws=REPLICATION_DRAWS,
    confirmationRule='Require the original full curve-or-level rule on the evaluated readings and a strict majority of supporting inner paths. Ties withhold the warning. The issued probability is unchanged.',
    donorRule='Add each eligible historical four-month pair of Treasury timing offsets to the four evaluated monthly yield observations. Eligible donor windows are contiguous and end strictly before the first observation month of the forecast. Every eligible window gets one vote.',
    comparison='Reuse the earlier experiment’s six-month-block outer histories for paired comparisons. Repeat with a separate fixed seed on the same historical outcomes. Score both methods against their common, unchanged-yield Brier and log-loss references.',
    flips='In each mature expansion issue, count transitions from an observed-off threshold to a repriced threshold. For both curve rules, the upward-flip comparison starts from the observed unfiltered rule being off. Classify any curve alert below the repriced 30% line as supplemental. A false alert requires a quiet outcome.',
    uncertainty='Wilson intervals describe Monte Carlo error conditional on the donor bank and historical sample. The paired difference subtracts loss from gain frequencies, with simultaneous Bonferroni Wilson endpoints.',
)


@dataclass
class DonorBank:
    """One vote for every eligible contiguous historical four-month window."""

    data: np.ndarray
    ends: np.ndarray

    @classmethod
    def from_calibration(cls, calibration):
        months = calibration.months.asi8
        if len(months) < 4:
            raise ValueError('A majority vote requires at least four months of historical offsets')
        start = np.flatnonzero(months[3:] - months[: len(months) - 3] == 3)
        return cls(calibration.shocks[start[:, None] + np.arange(4)], months[start + 3])

    def before(self, date):
        stop = np.searchsorted(self.ends, pd.Period(date, freq='M').ordinal, side='left')
        if not stop:
            raise ValueError(
                'No complete four-month historical vote is available before the forecast observations'
            )
        return self.data[:stop]


def _inner_votes(local_issue, readings, donors):
    """Exact full-rule counts for one batch. The same path sets slope, pace and both yield legs."""
    # readings: 4 dates × outer paths × 2 legs; donors: inner paths × 4 dates × 2 legs.
    combined = readings[:, :, None, :] + donors.transpose(1, 0, 2)[:, None, :, :]
    _, _, alarm, _ = _evaluate(local_issue, combined.reshape(4, -1, 2))
    return alarm.reshape(readings.shape[1], len(donors)).sum(axis=1)


def _observed(issue, donors):
    if issue.model.base[-1] is None:
        return dict(probability=None, observedLevel=None, observedBase=None, observedVote=None, support=None)
    local = replace(issue, positions=np.arange(4))
    zero = np.zeros((4, 1, 2))
    p, level, raw, _ = _evaluate(local, zero)
    yes = int(_inner_votes(local, zero, donors)[0])
    return dict(
        probability=float(p[0]),
        observedLevel=bool(level[0]),
        observedBase=bool(raw[0]),
        observedVote=bool(raw[0] and 2 * yes > len(donors)),
        support=dict(yes=yes, total=len(donors), rate=yes / len(donors)),
    )


def _confirmed(issue, shocks, raw_alarm, donors):
    """Level-only majority is sufficient. Exactly enumerate the full rule for remaining candidate draws."""
    voted = np.zeros_like(raw_alarm)
    candidates = np.flatnonzero(raw_alarm)
    if not len(candidates):
        return voted
    model = issue.model
    # For monotone logistic output, the (floor(N/2)+1)th largest level score
    # exceeds the barrier iff a strict majority would already pass the level rule.
    spread = donors[:, -1, 1] - donors[:, -1, 0]
    by_descending_risk = np.sort(spread)
    if model.beta >= 0:
        by_descending_risk = by_descending_risk[::-1]
    pivotal = by_descending_risk[len(spread) // 2]
    end = shocks[issue.positions[-1], candidates]
    median_score = _price(model, 3, end[:, 1] - end[:, 0] + pivotal)
    # A near-threshold zero shock uses the published rather than reconstructed
    # probability. Enumerate such boundaries to protect serialization and ties.
    easy = median_score > 0.3 + 1e-8
    voted[candidates[easy]] = True
    remaining = candidates[~easy]
    local = replace(issue, positions=np.arange(4))
    for start in range(0, len(remaining), 128):
        idx = remaining[start : start + 128]
        readings = shocks[issue.positions[:, None], idx[None, :]]
        yes = _inner_votes(local, readings, donors)
        voted[idx] = 2 * yes > len(donors)
    return voted


def _paired(base, vote):
    n = len(base)
    gained = int((~base & vote).sum())
    lost = int((base & ~vote).sum())
    # Simultaneous 95% coverage for the two discordant proportions (conditional MC error).
    z = 2.241402727604947

    def bounds(k):
        p = k / n
        denom = 1 + z * z / n
        center = (p + z * z / (2 * n)) / denom
        half = z * sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
        return max(0, center - half), min(1, center + half)

    gain, loss = bounds(gained), bounds(lost)
    return dict(
        n=n,
        both=int((base & vote).sum()),
        gained=gained,
        lost=lost,
        neither=int((~base & ~vote).sum()),
        delta=(gained - lost) / n,
        interval=[max(-1, gain[0] - loss[1]), min(1, gain[1] - loss[0])],
    )


def _summarize(stats, gates):
    n = len(gates['joint'])
    surviving = np.ones(n, dtype=bool)
    funnel = [dict(gate='allPaths', count=n)]
    for k in ('lead', 'brierBoth', 'quietBoth', 'jointStrict'):
        surviving &= gates[k]
        funnel.append(dict(gate=k, count=int(surviving.sum())))
    return dict(
        gates={k: wilson(int(v.sum()), n) for k, v in gates.items()},
        windows={k: {f: _quantiles(v) for f, v in w.items()} for k, w in stats.items()},
        funnel=funnel,
    )


def _write_csv(path, records):
    if path is None:
        return
    records = iter(records)
    first = next(records)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode='w', newline='', dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            writer = csv.DictWriter(f, fieldnames=list(first), lineterminator='\n')
            writer.writeheader()
            writer.writerow(first)
            writer.writerows(records)
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
    tmp.chmod(0o644)
    tmp.replace(path)


def _draw_records(issue_date, stats, vote_stats, base, vote, base_t, vote_t):
    for i in range(len(base['joint'])):
        row = dict(
            date=issue_date,
            draw=i + 1,
            leadBase=int(base_t['lead2001'][i]) or None,
            leadVote=int(vote_t['lead2001'][i]) or None,
            levelLead2001=int(base_t['levelLead2001'][i]) or None,
            mayBase=int(base_t['mayAlert'][i]),
            mayVote=int(vote_t['mayAlert'][i]),
            baseJoint=int(base['joint'][i]),
            voteJoint=int(vote['joint'][i]),
            baseStrict=int(base['jointStrict'][i]),
            voteStrict=int(vote['jointStrict'][i]),
        )
        for k, label in [('all', 'all'), ('rolling120', 'recent')]:
            for field in ('brierDelta', 'logLossDelta'):
                row[label + field[0].upper() + field[1:]] = format(stats[k][field][i], '.12g')
            row.update(
                {
                    label + 'BaseQuiet': int(stats[k]['ruleQuiet'][i]),
                    label + 'VoteQuiet': int(vote_stats[k]['ruleQuiet'][i]),
                    label + 'LevelQuiet': int(stats[k]['levelQuiet'][i]),
                }
            )
        yield row


def _episode_lead(issue, onset):
    return (int(onset[:4]) - int(issue[:4])) * 12 + int(onset[5:7]) - int(issue[5:7])


def _run(
    issues,
    calendar,
    baseline,
    origins,
    cohort_episodes,
    calibration,
    bank,
    seed,
    n,
    latest_date,
    observations,
    draw_csv_path=None,
    detailed=False,
):
    shocks = draw_shocks(calibration, calendar, n, seed, BLOCK)
    stats, base_t = _collect(issues, shocks, baseline)
    base_g = _gates(stats, base_t, baseline)
    vote_stats = {
        k: {
            **w,
            'ruleQuiet': np.zeros(n, dtype=int),
            'extraQuiet': np.zeros(n, dtype=int),
            'withheldLevelQuiet': np.zeros(n, dtype=int),
        }
        for k, w in stats.items()
    }
    for w in stats.values():
        w['withheldLevelQuiet'] = np.zeros(n, dtype=int)
    vote_t = {**base_t, 'lead2001': np.zeros(n, dtype=int)}
    leads = {e['onsetDate']: {k: np.zeros(n, dtype=int) for k in ('base', 'vote')} for e in cohort_episodes}
    months, remove_masks = [], []
    for issue in issues:
        _, level, raw, _ = _evaluate(issue, shocks)
        voted = _confirmed(issue, shocks, raw, bank.before(calendar[issue.positions[0]]))
        onset = origins[issue.date]['onsetDate']
        if issue.target == 1 and onset in leads and 'all' in issue.periods:
            lead = _episode_lead(issue.date, onset)
            for name, mask in [('base', raw), ('vote', voted)]:
                leads[onset][name] = np.maximum(leads[onset][name], np.where(mask, lead, 0))
        if issue.target == 0:
            for k in issue.periods:
                w = vote_stats[k]
                w['ruleQuiet'] += voted
                w['extraQuiet'] += voted & ~level
                w['withheldLevelQuiet'] += level & ~voted
        if issue.date in (MAY, FEB):
            key = 'may' if issue.date == MAY else 'feb'
            vote_t[key + 'Alert'] = voted
            vote_t[key + 'Extra'] = voted & ~level
        if detailed:
            row = observations[issue.date]
            r, l, v = int(raw.sum()), int(level.sum()), int(voted.sum())
            months.append(
                dict(
                    **row,
                    levelCount=l,
                    baseCount=r,
                    voteCount=v,
                    extraCount=int((raw & ~level).sum()),
                    voteExtraCount=int((voted & ~level).sum()),
                    voteLevelCount=int((voted & level).sum()),
                    removedCount=r - v,
                    baseFlipCount=0 if row['observedBase'] else r,
                    voteFlipCount=0 if row['observedBase'] else v,
                    levelFlipCount=0 if row['observedLevel'] else l,
                    baseFlipOnBudgetFailureCount=(
                        0 if row['observedBase'] else int((raw & ~base_g['quietObserved']).sum())
                    )
                )
            )
            remove_masks.append(raw & ~voted)
    vote_t['lead2001'] = leads[ONSET]['vote']
    vote_g = _gates(vote_stats, vote_t, baseline)
    held = np.ones(n, dtype=bool)
    for e in cohort_episodes:
        if e['onsetDate'] != ONSET and e['coverage'] == 'full':
            timing = leads[e['onsetDate']]
            held &= timing['vote'] >= timing['base']
    vote_g['jointWithoutLostOtherLead'] = vote_g['joint'] & held
    diff = _paired(base_g['joint'], vote_g['joint'])
    if not detailed:
        rate = lambda x: wilson(int(x.sum()), n)
        return dict(
            seed=seed,
            n=n,
            paired=diff,
            baseJoint=rate(base_g['joint']),
            voteJoint=rate(vote_g['joint']),
            baseLead=rate(base_g['lead']),
            voteLead=rate(vote_g['lead']),
            jointWithoutLostOtherLead=rate(vote_g['jointWithoutLostOtherLead']),
        )
    gain = ~base_g['joint'] & vote_g['joint']
    for row, mask in zip(months, remove_masks):
        row['removedOnGainCount'] = int((mask & gain).sum())
    episodes = []
    for episode in cohort_episodes:
        onset = episode['onsetDate']
        b, v = leads[onset]['base'], leads[onset]['vote']
        eligible = [r for r in months if r['target'] == 1 and origins[r['date']]['onsetDate'] == onset]

        def observed_lead(key):
            return max((_episode_lead(r['date'], onset) for r in eligible if r[key]), default=None)

        episodes.append(
            dict(
                onsetDate=onset,
                coverage=episode['coverage'],
                observedLevelLead=observed_lead('observedLevel'),
                observedBaseLead=observed_lead('observedBase'),
                observedVoteLead=observed_lead('observedVote'),
                baseMisses=int((b == 0).sum()),
                voteMisses=int((v == 0).sum()),
                baseLeads=_quantiles(b),
                voteLeads=_quantiles(v),
                earlier=int((v > b).sum()),
                equal=int((v == b).sum()),
                later=int((v < b).sum()),
            )
        )
    _write_csv(draw_csv_path, _draw_records(latest_date, stats, vote_stats, base_g, vote_g, base_t, vote_t))
    return dict(
        policies=dict(base=_summarize(stats, base_g), vote=_summarize(vote_stats, vote_g)),
        paired=diff,
        months=months,
        episodes=episodes,
    )


def build_majority_trial(
    expansion,
    momentum,
    legs,
    calibration,
    *,
    csv_path=None,
    draw_csv_path=None,
    draws=DRAWS,
    seed=SEED,
    replication_draws=REPLICATION_DRAWS,
    replication_seed=REPLICATION_SEED
):
    if min(draws, replication_draws) < 1 or seed == replication_seed:
        raise ValueError('Majority replay needs two independent samples with positive draw counts')
    calendar, issues, live, baseline = _prepare(expansion, momentum, legs)
    origins = {r['date']: r for r in expansion['history']}
    bank = DonorBank.from_calibration(calibration)
    results = {}
    for issue in issues:
        row = _observed(issue, bank.before(calendar[issue.positions[0]]))
        results[issue.date] = dict(
            date=issue.date,
            **row,
            target=issue.target,
            issuePhase=origins[issue.date]['issuePhase'],
            commonMature=True,
            recent='rolling120' in issue.periods,
            near=round(BAND[0] * UNIT) <= round(row['probability'] * UNIT) <= round(BAND[1] * UNIT)
        )
    episodes = legs['windows']['all']['episodes']
    args = issues, calendar, baseline, origins, episodes, calibration, bank
    summary = _run(*args, seed, draws, live.date, results, draw_csv_path, True)
    replication = _run(*args, replication_seed, replication_draws, live.date, results)
    current = expansion['latest']
    issued = _observed(live, bank.before(calendar[live.positions[0]]))
    latest = {
        k: current[k]
        for k in (
            'issueDate',
            'featureDate',
            'forecastStart',
            'forecastEnd',
            'refitDate',
            'available',
            'probability',
        )
    }
    latest.update(baseAlert=issued['observedBase'], voteAlert=issued['observedVote'], support=issued['support'])

    def month_rows():
        for r in summary['months']:
            flat = {k: v for k, v in r.items() if k != 'support'}
            yield {
                **flat,
                'supportYes': r['support']['yes'],
                'supportTotal': r['support']['total'],
                'supportRate': r['support']['rate'],
            }

    _write_csv(csv_path, month_rows())
    return dict(
        spec={
            **SPEC,
            'seed': seed,
            'draws': draws,
            'replicationSeed': replication_seed,
            'replicationDraws': replication_draws,
        },
        baseline=baseline,
        latest=latest,
        replication=replication,
        **summary
    )
