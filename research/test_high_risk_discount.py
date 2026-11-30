"""Boundary, chronology and exact nested-vote regressions for the weak-signal discount."""

import csv
import json
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

import numpy as np

from high_risk_discount import (
    CUTS,
    POLICIES,
    _deep_confirmed,
    _discount,
    _evaluate_cut,
    _inner,
    _reading,
    _weak,
    build_high_risk_discount,
)
from joint_stress import Issue
from path_calibration import prepare_calibration
from path_simulation import PERIODS, ReplayIssue, _evaluate


def local_issue(base, beta=1.0):
    prior = 0.35
    signal = 2 * np.array(base) - prior
    logits = np.log(signal / (1 - signal))
    return ReplayIssue(
        "2000-05-01", Issue(base, prior, beta, 10.0, 0.0, logits), np.arange(4), 1, ("all",), 11
    )


class DiscountTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        data = json.loads((root / "data/snapshot.json").read_bytes())
        with tempfile.TemporaryDirectory() as td:
            m, d = Path(td) / "months.csv", Path(td) / "draws.csv"
            cls.result = build_high_risk_discount(
                *(
                    data[k]
                    for k in ("expansionTrial", "momentumTrial", "curveLegsTrial", "confirmationTrial")
                ),
                prepare_calibration(root=root, as_of=data["meta"]["generatedAt"]),
                draws=47,
                replication_draws=23,
                csv_path=m,
                draw_csv_path=d
            )
            with m.open() as f:
                cls.months = list(csv.DictReader(f))
            with d.open() as f:
                cls.draws = list(csv.DictReader(f))

    def test_exact_gate_all_directions_and_cutoff_continuity(self):
        self.assertTrue(_weak(dict(observedSignals=3, votes=0)))
        self.assertTrue(_weak(dict(observedSignals=3, votes=1)))
        self.assertFalse(_weak(dict(observedSignals=3, votes=2)))
        self.assertFalse(_weak(dict(observedSignals=2, votes=0)))
        raw = np.array([0.40 - 1e-13, 0.4, 0.4 + 1e-13, 0.7])
        for name, cut in CUTS.items():
            expected = raw.copy()
            expected[1:] *= 1 - cut
            np.testing.assert_array_equal(_discount(raw, True, cut), expected)
            np.testing.assert_array_equal(_discount(raw, False, cut), raw)
        smooth = _discount(raw, True, 0.25, True)
        np.testing.assert_allclose(smooth, [raw[0], 0.4, 0.4 + 0.75e-13, 0.625], rtol=0, atol=1e-15)
        self.assertTrue((np.diff(smooth) > 0).all())
        for p in [0.4, 0.4 + 1e-13, 0.40 - 1e-13]:
            issue = local_issue([0.33, 0.33, 0.33, p])
            for amount in (0.125, 0.25):
                level = _evaluate_cut(issue, np.zeros((4, 1, 2)), (True,) * 4, amount)[1]
                self.assertTrue(level[0])

    def test_pace_uses_each_lags_own_breadth(self):
        issue = local_issue([0.43, 0.28, 0.27, 0.295])
        zero = np.zeros((4, 1, 2))
        raw, level, point, _ = _evaluate(issue, zero)
        self.assertFalse(level[0] or point[0])
        # The weak first reading becomes .215 while the latest is still .295.
        for strength, expected in ((0.125, False), (0.25, False), (0.5, True)):
            p, level, new_point, _ = _evaluate_cut(issue, zero, (True, False, False, False), strength)
            np.testing.assert_array_equal(p, raw)
            self.assertFalse(level[0])
            self.assertEqual(new_point[0], expected)
        self.assertFalse(_evaluate_cut(issue, zero, (False, False, False, True), 0.5)[2][0])

    def test_inner_reprices_across_cutoff_and_withholds_exact_tie(self):
        issue = local_issue([0.36, 0.36, 0.36, 0.399])
        weak = (False, False, False, True)
        donors = np.zeros((4, 4, 2))
        donors[2:, -1, 1] = 30.0
        zero = np.zeros((4, 1, 2))
        reference = _inner(issue, zero, donors, weak, 0)
        deep = _inner(issue, zero, donors, weak, 0.5)
        np.testing.assert_array_equal(reference[0], [True] * 4)
        np.testing.assert_array_equal(deep[0], [True, True, False, False])
        self.assertTrue(_evaluate_cut(issue, zero, weak, 0.5)[2][0])
        self.assertFalse(_deep_confirmed(issue, zero, np.array([True]), donors, weak)[0])
        self.assertTrue(_deep_confirmed(issue, zero, np.array([True]), donors[:3], weak)[0])

    def test_exact_majority_matches_bruteforce_and_unavailable_current(self):
        rng = np.random.default_rng(751)
        donors = rng.uniform(-55, 55, (29, 4, 2))
        shocks = rng.uniform(-70, 70, (4, 131, 2))
        weak = (True, False, False, True)
        for beta in (-1.6, 0.0, 2.15):
            issue = local_issue([0.47, 0.27, 0.33, 0.3999], beta)
            outer = _evaluate(issue, shocks)
            base = _inner(issue, shocks, donors, weak, 0.0)
            for cut in (0.125, 0.25):
                _, level, point, _ = _evaluate_cut(issue, shocks, weak, cut)
                np.testing.assert_array_equal(level, outer[1])
                np.testing.assert_array_equal(point, outer[2])
                np.testing.assert_array_equal(_inner(issue, shocks, donors, weak, cut), base)
            _, _, point, _ = _evaluate_cut(issue, shocks, weak, 0.5)
            voted = _deep_confirmed(issue, shocks, point, donors, weak)
            exhaustive = point & (2 * _inner(issue, shocks, donors, weak, 0.5).sum(axis=1) > len(donors))
            np.testing.assert_array_equal(voted, exhaustive)
        missing = replace(issue, model=Issue([None] * 4, None, None, None, None, [None] * 4))
        result = _reading(missing, dict(votes=1, observedSignals=2), weak, donors)
        for field in (
            "probability",
            "eligible",
            "discountProbability",
            "deepAlert",
            "majoritySupportYes",
            "discountSupportYes",
            "discountLevelAlert",
            "discountPointAlert",
            "smoothProbability",
            "discountAlert",
        ):
            self.assertIsNone(result[field])
        self.assertEqual(result["donors"], len(donors))

    def test_exports_reconstruct_observed_and_paired_gates(self):
        trial = self.result
        self.assertEqual(len(self.draws), trial["spec"]["draws"])
        self.assertEqual([r["date"] for r in self.months], [r["date"] for r in trial["months"]])
        self.assertNotIn("target", trial["latest"])
        for row in trial["months"]:
            r = row["probability"]
            weak = _weak(row)
            self.assertEqual(row["eligible"], r >= 0.4 and weak)
            for method, cut in CUTS.items():
                self.assertAlmostEqual(row[method + "Probability"], _discount(r, weak, cut))
            self.assertEqual(row["discountSupportYes"], row["majoritySupportYes"])
            self.assertEqual(row["discountAlert"], row["majorityAlert"])
        for period in PERIODS:
            sample = [r for r in trial["months"] if period == "all" or r["recent"]]
            o = trial["observed"][period]
            eligible = [r for r in sample if r["eligible"]]
            self.assertEqual(trial["cohorts"][period]["eligibleOnset"], sum(r["target"] for r in eligible))
            for name in (*CUTS, "smooth"):
                self.assertAlmostEqual(
                    o[name + "Brier"], np.mean([(r[name + "Probability"] - r["target"]) ** 2 for r in sample])
                )
                self.assertEqual(o[name + "Quiet"], sum(r[name + "Alert"] for r in sample if not r["target"]))
            self.assertAlmostEqual(
                o["discountBrier"] - o["rawBrier"], o["quietContribution"] + o["onsetContribution"]
            )
        for method in POLICIES:
            g = trial["policies"][method]["gates"]
            self.assertEqual(sum(int(r[method + "Joint"]) for r in self.draws), g["joint"]["passed"])
            scored = "discount" if method == "scoreOnly" else method
            warn = "deep" if method == "deep" else "majority"
            for row in self.draws:
                both = True
                improvement = True
                for k, prefix in zip(PERIODS, ("all", "recent")):
                    field = prefix + scored.title()
                    quiet = int(row[prefix + warn.title() + "Quiet"])
                    both &= (
                        float(row[field + "BrierDelta"]) <= 0
                        and quiet <= trial["baseline"][k]["quietAlerts"]
                        and quiet <= int(row[prefix + "LevelQuiet"])
                    )
                    improvement &= float(row[field + "PairedBrierDelta"]) < 0
                lead = int(row[warn + "Lead2001"])
                both &= bool(int(row[warn + "MayAlert"])) and lead >= 11 and lead > int(row["levelLead2001"])
                self.assertEqual(int(row[method + "Joint"]), both)
                self.assertEqual(int(row[method + "JointWithPairedBrier"]), both and improvement)
        p = trial["paired"]
        self.assertEqual(
            p["gained"], sum(r["majorityJoint"] == "0" and r["discountJoint"] == "1" for r in self.draws)
        )
        self.assertEqual(
            p["lost"], sum(r["majorityJoint"] == "1" and r["discountJoint"] == "0" for r in self.draws)
        )


if __name__ == "__main__":
    unittest.main()
