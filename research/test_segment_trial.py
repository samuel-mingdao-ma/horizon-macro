"""Publication-time calibration and paired replay regression tests."""

import csv
import json
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np

from forecast_ledger import month_offset
from joint_stress import Issue
from majority_trial import DonorBank
from path_calibration import prepare_calibration
from path_simulation import _prepare, _price
from segment_trial import (
    BandTable,
    Label,
    _band,
    _earn,
    _prior_performance,
    _observed,
    _prices,
    build_segment_trial,
    training_archive,
)
from turning_releases import BUNDLED_RELEASES


class SegmentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        s = json.loads((root / "data/snapshot.json").read_bytes())
        cls.parents = [s[k] for k in ("expansionTrial", "momentumTrial", "curveLegsTrial")]
        cls.calibration = prepare_calibration(root=root, as_of=s["meta"]["generatedAt"])
        cls.calendar, cls.issues, cls.live, _ = _prepare(*cls.parents)
        cls.archive = training_archive(cls.parents[0]["history"], BUNDLED_RELEASES)

    def test_only_published_peak_and_entirely_closed_horizon_enter(self):
        releases = [dict(previousTrough="2001-11-01", peak="2007-12-01", announced="2008-12-01")]
        history = [
            dict(date=d, probability=0.3, target=88, issueRecession=1, commonMature=False)
            for d in (
                "2001-11-01",
                "2002-01-01",
                "2006-12-01",
                "2007-01-01",
                "2007-12-01",
                "2008-01-01",
                "2009-10-01",
            )
        ]
        archive = training_archive(history, releases)
        self.assertEqual(
            [(r.origin, r.target) for r in archive],
            [("2002-01-01", 0), ("2006-12-01", 0), ("2007-01-01", 1), ("2007-12-01", 1)],
        )
        self.assertEqual(archive[-1].known, "2008-12-31")
        self.assertEqual(BandTable.before(archive, "2008-12-01").training_n, 0)
        self.assertEqual(BandTable.before(archive, "2009-01-01").training_n, 4)
        # Training labels are reconstructed from the dates available, independent of today's outcome flags.
        reverse = [{**r, "target": 1 - r["target"], "commonMature": True} for r in history]
        self.assertEqual(training_archive(reverse, releases), archive)

    def test_boundaries_prior_shrink_and_empty_identity(self):
        edges = np.array([0, 0.09999, 0.1, 0.2, 0.3, 0.4, 1])
        np.testing.assert_array_equal(_band(edges), [0, 0, 1, 2, 3, 4, 4])
        r = Label("2001-01-01", "2002-06-20", 0.2, 1, "2001-03-01")
        t = BandTable.before([r], "2003-01-01")
        self.assertEqual(t.bands[2]["n"], 1)
        self.assertAlmostEqual(t.apply(0.2), 0.2 + 0.8 / 25)
        self.assertEqual(t.apply(0.1), 0.1)
        self.assertEqual(t.last_known, r.known)
        t.offsets[:] = [-0.5, 0, 0, 0, 0.5]
        np.testing.assert_array_equal(t.apply(np.array([0.01, 0.99])), [1e-6, 1 - 1e-6])

    def test_complete_expansions_wait_for_full_coverage_and_maturity(self):
        r = dict(previousTrough="2000-12-01", peak="2002-02-01", announced="2002-03-11")
        h = [dict(date=month_offset(r["previousTrough"], i), probability=0.2) for i in range(1, 15)]
        a = training_archive(h, [r], True)
        self.assertEqual(len(a), 14)
        self.assertEqual(BandTable.before(a, "2003-02-01").training_n, 0)
        self.assertEqual(BandTable.before(a, "2003-03-01").training_n, 14)
        self.assertEqual(training_archive(h[1:], [r], True), [])
        self.assertEqual(training_archive([*h[:7], {**h[7], "probability": None}, *h[8:]], [r], True), [])
        self.assertEqual(len(training_archive(h[1:], [r], False)), 13)

    def test_future_labels_and_forecasts_cannot_change_earlier_bins(self):
        h = self.parents[0]["history"]
        old = BandTable.before(self.archive, "2000-05-01")
        # Future data and even an additional complete unpublished expansion change no earlier correction.
        changed = [{**r, "probability": 0.01} if r["date"] >= "1991-04-01" else r for r in h]
        releases = [
            *BUNDLED_RELEASES,
            dict(previousTrough="2020-04-01", peak="2026-01-01", announced="2027-03-15"),
        ]
        replay = BandTable.before(training_archive(changed, releases), "2000-05-01")
        np.testing.assert_array_equal(old.offsets, replay.offsets)
        self.assertEqual(old.training_n, replay.training_n)
        self.assertEqual(old.last_issue, "1990-07-01")
        self.assertEqual(old.training_n, 7)

    def test_same_issue_table_reprices_each_simulated_reading_and_missing_current(self):
        orig = next(i for i in self.issues if i.date == "2019-02-01")
        issue = replace(orig, positions=np.arange(4))
        t = BandTable.before(self.archive, issue.date)
        donors = DonorBank.from_calibration(self.calibration).before(self.calendar[orig.positions[0]])[::15]
        shocks = np.random.default_rng(123).uniform(-8, 8, (4, 6, 2))
        raw, cal, level, cal_level, old, new = _prices(issue, shocks, donors, t)
        for i in range(6):
            spread = shocks[-1, i, 1] - shocks[-1, i, 0]
            self.assertAlmostEqual(raw[i], _price(issue.model, 3, spread))
            self.assertAlmostEqual(cal[i], raw[i] + t.bands[_band(raw[i])]["correction"])
            self.assertEqual(cal_level[i], round(cal[i] * 10**12) >= 300000000000)
        missing = replace(issue, model=Issue([None] * 4, None, None, None, None, [None] * 4))
        out = _observed(missing, donors, t)
        self.assertEqual(out["trainingN"], t.training_n)
        for key in ("bandIndex", "probability", "calibratedProbability", "levelAlert", "calibratedAlert"):
            self.assertIsNone(out[key])

    def test_earned_gate_scores_origin_vintage_then_waits_for_its_known_outcome(self):
        archive = [
            Label("1990-01-01", "1991-03-05", 0.15, 1, "1990-06-01"),
            Label("1992-01-01", "1993-03-05", 0.15, 0, "1992-12-01"),
            Label("1994-01-01", "1995-03-05", 0.15, 1, "1994-06-01"),
        ]
        evidence = _prior_performance(archive, {})
        self.assertEqual(evidence[0][2], 0)
        b_forecast = 0.15 + (1 - 0.15) / 25
        self.assertAlmostEqual(evidence[1][2], b_forecast**2 - 0.15**2)
        c_forecast = 0.15 + (1 - 2 * 0.15) / 26
        self.assertAlmostEqual(evidence[2][2], (c_forecast - 1) ** 2 - (0.15 - 1) ** 2)
        for date, expected, active in [
            ("1993-03-05", 0, False),
            ("1995-03-05", evidence[1][2], False),
            ("1995-04-01", evidence[1][2] + evidence[2][2], True),
        ]:
            table = _earn(BandTable.before(archive, date), date, evidence)
            b = table.bands[1]
            self.assertAlmostEqual(b["priorBrierChangeSum"], expected)
            self.assertEqual(b["active"], active)
            self.assertAlmostEqual(b["correction"], b["primaryCorrection"] if active else 0)

    def test_export_rebuilds_scores_dates_and_joint_rules(self):
        with TemporaryDirectory() as td:
            m, d = Path(td) / "m.csv", Path(td) / "d.csv"
            result = build_segment_trial(
                *self.parents, self.calibration, csv_path=m, draw_csv_path=d, draws=89, replication_draws=37
            )
            with m.open() as f:
                months = list(csv.DictReader(f))
            with d.open() as f:
                draws = list(csv.DictReader(f))
        self.assertEqual([r["date"] for r in result["months"]], [r["date"] for r in months])
        self.assertEqual(len(draws), 89)
        for r in result["months"]:
            if r["trainingN"]:
                self.assertLess(r["lastTrainingKnownDate"], r["date"])
                self.assertLessEqual(month_offset(r["lastTrainingIssue"], 13), r["date"])
            self.assertAlmostEqual(
                r["brierChange"],
                (r["calibratedProbability"] - r["target"]) ** 2 - (r["probability"] - r["target"]) ** 2,
            )
        for row in draws:
            for name, alarm, score in [
                ("Majority", "Majority", "Majority"),
                ("Calibrated", "Calibrated", "Calibrated"),
                ("ScoreOnly", "Majority", "Calibrated"),
            ]:
                lead = (
                    int(row["may" + alarm])
                    and int(row["lead" + alarm]) >= 11
                    and int(row["lead" + alarm]) > int(row["levelLead2001"])
                )
                within = all(
                    int(row[k + alarm + "Quiet"])
                    <= min(int(row[k + "LevelQuiet"]), result["baseline"][w]["quietAlerts"])
                    for k, w in [("all", "all"), ("recent", "rolling120")]
                )
                brier = all(float(row[k + score + "BrierDelta"]) <= 0 for k in ("all", "recent"))
                self.assertEqual(int(row["joint" + name]), bool(lead and within and brier))
                if name == "Calibrated":
                    better = all(float(row[k + "PairedBrierDelta"]) < 0 for k in ("all", "recent"))
                    self.assertEqual(
                        int(row["jointWithPairedBrier"]), bool(lead and within and brier and better)
                    )
                    self.assertEqual(int(row["jointPairedOnly"]), bool(lead and within and better))
            earned_lead = (
                int(row["earnedMay"])
                and int(row["earnedLead"]) >= 11
                and int(row["earnedLead"]) > int(row["levelLead2001"])
            )
            earned_quiet = all(
                int(row[k + "EarnedRuleQuiet"])
                <= min(int(row[k + "LevelQuiet"]), result["baseline"][w]["quietAlerts"])
                for k, w in [("all", "all"), ("recent", "rolling120")]
            )
            earned_brier = all(float(row[k + "EarnedBrierDelta"]) <= 0 for k in ("all", "recent"))
            earned_paired = all(float(row[k + "EarnedPairedBrierDelta"]) < 0 for k in ("all", "recent"))
            self.assertEqual(int(row["earnedJoint"]), bool(earned_lead and earned_quiet and earned_brier))
            self.assertEqual(
                int(row["earnedJointWithPairedBrier"]),
                bool(earned_lead and earned_quiet and earned_brier and earned_paired),
            )
        for r in result["months"]:
            expected = r["calibratedProbability"] if r["earnedBandLossSum"] < 0 else r["probability"]
            self.assertEqual(r["earnedProbability"], expected)
        self.assertEqual(
            result["completeCycles"]["cycleCount"],
            len(
                {
                    r.peak
                    for r in training_archive(self.parents[0]["history"], BUNDLED_RELEASES, True)
                    if r.known < self.live.date
                }
            ),
        )


if __name__ == "__main__":
    unittest.main()
