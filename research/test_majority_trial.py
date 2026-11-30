"""Voting support is purely historical; paired draws share their probability forecasts."""

import csv
import json
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np
import pandas as pd

from joint_stress import Issue
from majority_trial import DonorBank, _confirmed, _inner_votes, _observed, _paired, build_majority_trial
from path_calibration import Calibration, prepare_calibration
from path_simulation import ReplayIssue, _evaluate, _prepare


class MajorityTrialTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        snapshot = json.loads((root / 'data/snapshot.json').read_bytes())
        cls.parents = [snapshot[k] for k in ('expansionTrial', 'momentumTrial', 'curveLegsTrial')]
        cls.calibration = prepare_calibration(root=root, as_of=snapshot['meta']['generatedAt'])
        cls.calendar, cls.issues, cls.live, _ = _prepare(*cls.parents)

    def test_bank_uses_only_complete_past_blocks_and_excludes_gaps(self):
        dates = pd.period_range('1990-01', periods=12, freq='M').delete(5)
        data = pd.DataFrame({'DTB3': np.arange(len(dates)), 'DGS10': -np.arange(len(dates))}, index=dates)
        bank = DonorBank.from_calibration(Calibration(data, {}))
        # The target is the earliest observation, not the issue date or the last observation.
        past = bank.before('1990-05-01')
        self.assertEqual(past.shape, (1, 4, 2))
        np.testing.assert_array_equal(past[0, :, 0], [0, 1, 2, 3])
        with self.assertRaisesRegex(ValueError, 'before the forecast'):
            bank.before('1990-04-01')
        # No four-month block crossing June's missing observation can contribute.
        self.assertEqual(bank.before('1991-01-01').shape, (5, 4, 2))
        np.testing.assert_array_equal(
            bank.before('1991-01-01')[:, :, 0], [range(a, a + 4) for a in [0, 1, 5, 6, 7]]
        )

    def test_ties_withhold_and_support_alone_cannot_create_an_alarm(self):
        issue = ReplayIssue(
            '2000-05-01', Issue([0.3] * 4, 0.1, -1, None, None, [0] * 4), np.arange(4), 1, ('all',), 11
        )
        donors = np.zeros((2, 4, 2))
        donors[0, :, 1] = -3
        donors[1, :, 1] = 3
        row = _observed(issue, donors)
        self.assertTrue(row['observedLevel'])
        self.assertEqual(row['support'], dict(yes=1, total=2, rate=0.5))
        self.assertFalse(row['observedVote'])
        zeros = np.zeros((4, 1, 2))
        np.testing.assert_array_equal(_confirmed(issue, zeros, np.array([True]), donors), [False])
        # A positive majority confirms a raw alert, while a silent outer issue stays silent.
        more = np.repeat(donors[:1], 3, axis=0)
        np.testing.assert_array_equal(_confirmed(issue, zeros, np.array([True]), more), [True])
        np.testing.assert_array_equal(_confirmed(issue, zeros, np.array([False]), more), [False])

    def test_vector_optimization_matches_explicit_four_month_votes(self):
        rng = np.random.default_rng(78430)
        bank = DonorBank.from_calibration(self.calibration)
        for date in ('1990-01-01', '2000-05-01', '2019-02-01', '2025-10-01'):
            issue = next(i for i in self.issues if i.date == date)
            donors = bank.before(self.calendar[issue.positions[0]])
            local = replace(issue, positions=np.arange(4))
            readings = rng.normal(0, 5, (4, 27, 2))
            _, _, raw, _ = _evaluate(local, readings)
            expected = raw & (2 * _inner_votes(local, readings, donors) > len(donors))
            np.testing.assert_array_equal(_confirmed(local, readings, raw, donors), expected)
            for i in range(0, 27, 11):
                # Verify additive, paired, within-calendar repricing against the original scalar rule.
                count = 0
                sample = donors[::15]
                for offset in sample:
                    _, point = issue.model.full_point((readings[:, i, :] + offset).tolist())
                    count += point['referenceAlert']
                actual_count = _inner_votes(local, readings[:, i : i + 1, :], sample)[0]
                self.assertEqual(actual_count, count)

    def test_unavailable_current_decision(self):
        model = Issue([None] * 4, None, None, None, None, [None] * 4)
        row = _observed(ReplayIssue('2020-01-01', model, np.arange(4), None, (), 0), np.zeros((2, 4, 2)))
        self.assertIsNone(row['observedVote'])
        self.assertIsNone(row['support'])

    def test_paired_interval_uses_both_discordant_directions(self):
        p = _paired(np.array([1, 1, 0, 0, 0, 0], bool), np.array([1, 0, 1, 1, 1, 0], bool))
        self.assertEqual((p['gained'], p['lost'], p['both'], p['neither']), (3, 1, 1, 1))
        self.assertAlmostEqual(p['delta'], 2 / 6)
        self.assertLess(p['interval'][0], p['delta'])
        self.assertGreater(p['interval'][1], p['delta'])

    def test_export_quiet_scores_and_joint_gate_match_individual_draws(self):
        with TemporaryDirectory() as tmp:
            month_file = Path(tmp) / 'month.csv'
            draws_file = Path(tmp) / 'draw.csv'
            trial = build_majority_trial(
                *self.parents,
                self.calibration,
                csv_path=month_file,
                draw_csv_path=draws_file,
                draws=241,
                replication_draws=101
            )
            with draws_file.open() as f:
                rows = list(csv.DictReader(f))
            with month_file.open() as f:
                months = list(csv.DictReader(f))
        self.assertEqual(len(months), trial['baseline']['all']['n'])
        self.assertEqual(len(rows), 241)
        base, vote = (trial['policies'][key] for key in ('base', 'vote'))
        paired = trial['paired']
        self.assertEqual(sum(int(r['voteJoint']) > int(r['baseJoint']) for r in rows), paired['gained'])
        self.assertEqual(sum(int(r['voteJoint']) < int(r['baseJoint']) for r in rows), paired['lost'])
        self.assertEqual(paired['both'] + paired['gained'], vote['gates']['joint']['passed'])
        for p in ('all', 'rolling120'):
            for field in ('brier', 'brierDelta', 'logLoss', 'logLossDelta'):
                self.assertEqual(base['windows'][p][field], vote['windows'][p][field])
        for row in rows:
            brier = max(float(row['allBrierDelta']), float(row['recentBrierDelta'])) <= 0
            lead = int(row['leadVote'] or 0) >= 11 and int(row['leadVote'] or 0) > int(
                row['levelLead2001'] or 0
            )
            quiet = all(
                int(row[n + 'VoteQuiet'])
                <= min(int(row[n + 'LevelQuiet']), trial['baseline'][k]['quietAlerts'])
                for n, k in [('all', 'all'), ('recent', 'rolling120')]
            )
            self.assertEqual(
                bool(int(row['voteJoint'])), bool(brier and lead and int(row['mayVote']) and quiet)
            )
        for row in trial['months']:
            self.assertEqual(row['baseCount'], row['extraCount'] + row['levelCount'])
            self.assertEqual(row['voteCount'], row['voteExtraCount'] + row['voteLevelCount'])
            self.assertEqual(row['removedCount'], row['baseCount'] - row['voteCount'])
            self.assertGreaterEqual(row['removedCount'], row['removedOnGainCount'])
            self.assertEqual(row['voteFlipCount'], 0 if row['observedBase'] else row['voteCount'])
        self.assertTrue(all(e['earlier'] == 0 and e['equal'] + e['later'] == 241 for e in trial['episodes']))


if __name__ == '__main__':
    unittest.main()
