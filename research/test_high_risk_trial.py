"""Tests for dated signal votes, upward-only calibration and paired-path scoring."""

import csv
import json
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from forecast_ledger import month_offset
from high_risk_trial import (
    FLOOR,
    METHODS,
    PAIRS,
    _apply,
    _bump,
    _evaluate_rule,
    _issue_reading,
    _required,
    build_high_risk_trial,
    signal_archive,
)
from joint_stress import Issue
from majority_trial import DonorBank
from path_calibration import prepare_calibration
from path_simulation import PERIODS, _evaluate, _prepare
from segment_trial import BandTable, training_archive
from turning_releases import BUNDLED_RELEASES


class HighRiskTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        s = json.loads((root / "data/snapshot.json").read_bytes())
        cls.parents = [
            s[k] for k in ("expansionTrial", "momentumTrial", "curveLegsTrial", "confirmationTrial")
        ]
        cls.calibration = prepare_calibration(root=root, as_of=s["meta"]["generatedAt"])
        cls.calendar, cls.issues, cls.live, _ = _prepare(*cls.parents[:3])
        cls.evidence = signal_archive(cls.parents[0], cls.parents[3])
        with TemporaryDirectory() as td:
            m, d = Path(td) / "m.csv", Path(td) / "d.csv"
            cls.result = build_high_risk_trial(
                *cls.parents, cls.calibration, csv_path=m, draw_csv_path=d, draws=67, replication_draws=37
            )
            with m.open() as stream:
                cls.months = list(csv.DictReader(stream))
            with d.open() as stream:
                cls.draws = list(csv.DictReader(stream))

    def test_high_threshold_bounds_and_partial_signal_votes(self):
        raw = np.array([0, 0.399999, 0.40, 0.87, 1 - FLOOR / 2, 1.0])
        for correction in (-0.13, 0):
            np.testing.assert_equal(_bump(raw, correction), raw)
        np.testing.assert_allclose(_bump(raw, 0.3), [0, 0.399999, 0.7, 1 - FLOOR, 1 - FLOOR / 2, 1.0])
        partial = dict(claimsRising=True, creditTightening=True, permitsSlowing=None, votes=2)
        other = dict(claimsRising=True, creditTightening=False, permitsSlowing=None, votes=1)
        self.assertTrue(_required(partial, "gated"))
        self.assertTrue(_required(partial, "claimsCredit"))
        self.assertFalse(_required(partial, "creditPermits"))
        self.assertFalse(_required(partial, "allThree"))
        self.assertFalse(_required(other, "gated"))
        self.assertTrue(_required(other, "ungated"))

    def test_exact_lag_and_prior_months_at_start_of_archive(self):
        rows = self.evidence
        start = self.parents[0]["history"][0]["date"]
        self.assertEqual(rows[start]["observedSignals"], 3)
        for date in (start, "2000-05-01", "2019-08-01", "2019-10-01"):
            for lag in (-3, -2, -1, 0):
                d = month_offset(date, lag)
                current, old = rows[d], rows[month_offset(d, -3)]
                self.assertEqual(
                    (current["featureDate"], current["lagFeatureDate"]),
                    (month_offset(d, -2), month_offset(d, -5)),
                )
                for field, old_field, flag, direction in [
                    ("claimsGrowth12", "lagClaimsGrowth12", "claimsRising", 1),
                    ("credit", "lagCredit", "creditTightening", 1),
                    ("permitGrowth6", "lagPermitGrowth6", "permitsSlowing", -1),
                ]:
                    self.assertEqual(current[old_field], old[field])
                    self.assertEqual(current[flag], (current[field] - old[field]) * direction > 0)
        self.assertTrue(
            all(
                rows[d]["claimsRising"] and rows[d]["creditTightening"] and not rows[d]["permitsSlowing"]
                for d in ("2019-08-01", "2019-10-01")
            )
        )
        path = [rows[month_offset("2019-08-01", lag)] for lag in (-3, -2, -1, 0)]
        self.assertGreater(len({r["votes"] >= 2 for r in path}), 1)
        # Each lag is evaluated with its own evidence, under the single issue-date increment.
        for idx, reading in enumerate(path):
            self.assertAlmostEqual(
                _apply(path, idx, 0.42, 0.13, "gated"), 0.55 if reading["votes"] >= 2 else 0.42
            )

    def test_repriced_pace_and_level_alarms_invariant_and_missing_current(self):
        orig = next(i for i in self.issues if i.date == "2000-05-01")
        issue = replace(orig, positions=np.arange(4))
        shocks = np.random.default_rng(747).uniform(-125, 125, (4, 113, 2))
        _, level, alarm, _ = _evaluate(issue, shocks)
        path = [self.evidence[month_offset(issue.date, lag)] for lag in (-3, -2, -1, 0)]
        for method in METHODS:
            _, other_level, other_alarm, _ = _evaluate_rule(issue, shocks, path, 0.20, method)
            np.testing.assert_equal(other_level, level)
            np.testing.assert_equal(other_alarm, alarm)
        archive = training_archive(self.parents[0]["history"], BUNDLED_RELEASES)
        table = BandTable.before(archive, self.live.date)
        bank = DonorBank.from_calibration(self.calibration)
        missing = replace(self.live, model=Issue([None] * 4, None, None, None, None, [None] * 4))
        path = [self.evidence[month_offset(missing.date, lag)] for lag in (-3, -2, -1, 0)]
        point = _issue_reading(missing, path, table, bank, self.calendar)
        self.assertEqual(point["highBandN"], table.bands[-1]["n"])
        self.assertEqual(point["featureDate"], month_offset(self.live.date, -2))
        for key in ["probability", "usage", "gatedProbability", "majorityAlert", "gatedAlert", "levelAlert"]:
            self.assertIsNone(point[key])

    def test_all_dated_rows_scores_and_magnitude_reconstruct(self):
        result = self.result
        self.assertEqual([r["date"] for r in self.months], [r["date"] for r in result["months"]])
        self.assertNotIn("target", result["latest"])
        self.assertFalse(any(r["date"] == result["latest"]["issueDate"] for r in self.months))
        for row in result["months"]:
            self.assertEqual(row["usage"], row["gatedProbability"] > row["probability"])
            if row["highBandLastKnownDate"]:
                self.assertLess(row["highBandLastKnownDate"], row["date"])
                self.assertLessEqual(month_offset(row["highBandLastIssue"], 13), row["date"])
            for method in METHODS:
                expected = row["probability"]
                if _required(row, method):
                    expected = _bump(expected, row["highBandCorrection"])
                self.assertAlmostEqual(row[method + "Probability"], expected)
            self.assertEqual(row["gatedAlert"], row["majorityAlert"])
        for window in PERIODS:
            sample = [r for r in result["months"] if window == "all" or r["recent"]]
            obs = result["observed"][window]
            dims = result["magnitude"]["observed"][window]
            p, y = (np.array([r[k] for r in sample]) for k in ("probability", "target"))
            u = np.array([r["gatedProbability"] for r in sample]) - p
            for weight in [0, 0.2, 0.5, 0.99, 1]:
                direct = np.mean((p + weight * u - y) ** 2 - (p - y) ** 2)
                self.assertAlmostEqual(direct, weight * dims["linear"] + weight**2 * dims["quadratic"])
            self.assertAlmostEqual(obs["gatedBrier"], np.mean((p + u - y) ** 2), places=10)
            self.assertEqual(obs["gatedQuiet"], obs["rawQuiet"])
            self.assertAlmostEqual(obs["brierChange"], obs["onsetContribution"] + obs["quietContribution"])
            for target, label in [(1, "onset"), (0, "quiet")]:
                g = result["groups"][window][label]
                high = [r for r in sample if r["target"] == target and r["probability"] >= 0.4]
                self.assertEqual(g["n"], len(high))
                self.assertEqual(g["twoVotes"], sum(r["votes"] >= 2 for r in high))
                self.assertEqual(g["episodes"], sorted({r["onsetDate"] for r in high if r["onsetDate"]}))
        self.assertEqual(result["policies"]["gated"], result["policies"]["scoreOnly"])

    def test_export_rebuilds_every_alarm_and_pair_gate(self):
        result = self.result
        self.assertEqual(len(self.draws), result["spec"]["draws"])
        self.assertEqual(result["replication"]["n"], result["spec"]["replicationDraws"])
        self.assertNotEqual(result["spec"]["seed"], result["replication"]["seed"])
        for row in self.draws:
            self.assertEqual(row["majorityLead"], row["gatedLead"])
            self.assertEqual(row["jointGated"], row["jointScoreOnly"])
            lead = (
                int(row["mayGated"])
                and int(row["gatedLead"]) >= 11
                and int(row["gatedLead"]) > int(row["levelLead2001"])
            )
            quiet = all(
                int(row[k + "GatedQuiet"])
                <= min(int(row[k + "LevelQuiet"]), result["baseline"][w]["quietAlerts"])
                for k, w in zip(("all", "recent"), PERIODS)
            )
            for m in ("majority", *METHODS):
                name = m[0].upper() + m[1:]
                within = all(float(row[k + name + "BrierDelta"]) <= 0 for k in ("all", "recent"))
                strict = all(float(row[k + name + "PairedBrierDelta"]) < 0 for k in ("all", "recent"))
                self.assertEqual(int(row["joint" + name]), bool(lead and quiet and within))
                self.assertEqual(int(row["strict" + name]), bool(lead and quiet and within and strict))
        for m in PAIRS:
            name = m[0].upper() + m[1:]
            pair = result["pairs"][m]
            self.assertEqual(pair["joint"]["passed"], sum(int(r["joint" + name]) for r in self.draws))
            self.assertEqual(
                pair["jointWithPairedBrier"]["passed"], sum(int(r["strict" + name]) for r in self.draws)
            )


if __name__ == "__main__":
    unittest.main()
