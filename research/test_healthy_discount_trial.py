"""Dated level gates, unchanged warnings and three-window paired scoring."""

import csv
import json
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

import numpy as np

from healthy_discount_trial import (
    CUT,
    POLICIES,
    WINDOWS,
    _all_gates,
    _health,
    _reading,
    build_healthy_discount_trial,
)
from high_risk_discount import _discount, _evaluate_cut, _inner
from joint_stress import Issue
from path_calibration import prepare_calibration
from path_simulation import ReplayIssue, _evaluate


def observation(claims, credit, permits, votes=0, observed=3):
    return dict(
        claimsGrowth12=claims, credit=credit, permitGrowth6=permits, votes=votes, observedSignals=observed
    )


class HealthyDiscountTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        s = json.loads((root / "data/snapshot.json").read_bytes())
        cls.parents = [
            s[k] for k in ("expansionTrial", "momentumTrial", "curveLegsTrial", "confirmationTrial")
        ]
        cls.calibration = prepare_calibration(root=root, as_of=s["meta"]["generatedAt"])
        with tempfile.TemporaryDirectory() as td:
            m, d = Path(td) / "origins.csv", Path(td) / "paths.csv"
            cls.trial = build_healthy_discount_trial(
                *cls.parents, cls.calibration, csv_path=m, draw_csv_path=d, draws=59, replication_draws=31
            )
            with m.open() as f:
                cls.months = list(csv.DictReader(f))
            with d.open() as f:
                cls.draws = list(csv.DictReader(f))

    def test_zero_cutoffs_signs_missing_and_breadth(self):
        neutral, masks = _health(observation(0.0, -0.0, 0.0, votes=1))
        self.assertEqual(neutral["healthyCount"], 3)
        self.assertTrue(all(masks[m] for m in POLICIES[1:]))
        mixed, masks = _health(observation(0.01, -0.1, 1.0))
        self.assertEqual(mixed["healthyCount"], 2)
        self.assertTrue(masks["twoHealthy"] and masks["creditPermits"])
        self.assertFalse(masks["healthy"] or masks["claimsPermits"] or masks["claimsCredit"])
        partial, masks = _health(observation(None, -0.1, 1.0))
        self.assertIsNone(partial["claimsHealthy"])
        self.assertEqual((partial["observedLevels"], partial["healthyCount"]), (2, 2))
        self.assertTrue(masks["discount"])
        self.assertFalse(any(masks[m] for m in POLICIES[2:]))
        for case in (observation(-1, -1, 1, votes=2), observation(-1, -1, 1, observed=2)):
            self.assertFalse(any(_health(case)[1].values()))

    def test_each_month_own_eligibility_and_unchanged_inner_votes(self):
        base = np.array([0.53, 0.38, 0.41, 0.399])
        prior = 0.35
        s = 2 * base - prior
        issue = ReplayIssue(
            "2001-01-01",
            Issue(base.tolist(), prior, 2, 10.0, -2.0, np.log(s / (1 - s))),
            np.arange(4),
            1,
            ("all",),
            1,
        )
        readings = [
            observation(-2, -0.1, 1),
            observation(1, -0.1, -2),
            observation(-1, 0.1, -2),
            observation(-1, 0, 1),
        ]
        health = [_health(r) for r in readings]
        path = {m: tuple(h[1][m] for h in health) for m in POLICIES}
        self.assertEqual(path["healthy"], (True, False, False, True))
        rng = np.random.default_rng(451)
        donors = rng.normal(0, 30, (32, 4, 2))
        shocks = rng.normal(0, 23, (4, 165, 2))
        raw, level, point, _ = _evaluate(issue, shocks)
        raw_donors = _inner(issue, shocks, donors, path["majority"], 0.0)
        for m in POLICIES[1:]:
            p, l, a, _ = _evaluate_cut(issue, shocks, path[m], CUT)
            np.testing.assert_equal(p, _discount(raw, path[m][-1], CUT))
            np.testing.assert_equal(a, point)
            np.testing.assert_equal(l, level)
            np.testing.assert_equal(_inner(issue, shocks, donors, path[m], CUT), raw_donors)
        missing = replace(issue, model=Issue([None] * 4, None, None, None, None, [None] * 4))
        out = _reading(missing, path, readings[-1], health[-1][0], donors)
        self.assertEqual(out["healthyCount"], 3)
        for k in (
            "probability",
            "healthyProbability",
            "claimsPermitsProbability",
            "healthyAlert",
            "eligible",
            "healthyEligible",
            "majoritySupportYes",
        ):
            self.assertIsNone(out[k])

    def test_observed_cohort_partition_scores_and_csv(self):
        s = self.trial
        for k in WINDOWS:
            rows = [r for r in s["months"] if k == "all" or (k == "rolling120") == r["recent"]]
            w = s["observed"][k]
            self.assertEqual(len(rows), w["n"])
            self.assertEqual(w["rawQuiet"], sum(r["majorityAlert"] for r in rows if not r["target"]))
            self.assertEqual(w["levelQuiet"], sum(r["levelAlert"] for r in rows if not r["target"]))
            for m in POLICIES:
                v = w["policies"][m]
                scored = [r["probability"] if m == "majority" else r[m + "Probability"] for r in rows]
                raw = [r["probability"] for r in rows]
                self.assertAlmostEqual(
                    v["brier"], np.mean([(p - r["target"]) ** 2 for r, p in zip(rows, scored)])
                )
                self.assertAlmostEqual(v["changeVsDiscount"], v["brier"] - w["policies"]["discount"]["brier"])
                self.assertAlmostEqual(v["quietContribution"] + v["onsetContribution"], v["changeVsMajority"])
                self.assertEqual(v["changedN"], sum(p != q for p, q in zip(raw, scored)))
        self.assertEqual(
            s["observed"]["all"]["n"], s["observed"]["earlier"]["n"] + s["observed"]["rolling120"]["n"]
        )
        self.assertEqual([r["date"] for r in self.months], [r["date"] for r in s["months"]])
        self.assertNotIn("target", s["latest"])
        for r in s["months"]:
            self.assertLessEqual(r["healthyDraws"], r["discountDraws"])
            masks = _health(r)[1]
            for m in POLICIES[1:]:
                self.assertEqual(r[m + "Probability"], _discount(r["probability"], masks[m], CUT))
            self.assertEqual(r["healthyEligible"], r["eligible"] and r["healthyCount"] == 3)
            self.assertEqual(r["majoritySupportYes"], r["healthySupportYes"])
            self.assertEqual(r["majorityAlert"], r["healthyAlert"])
        self.assertEqual(sum(r["healthyDraws"] for r in s["months"]), s["healthyChangedForecasts"])

    def test_fixed_score_ceiling_and_matched_earlier_guard_are_separate(self):
        def w(obs, paired, old, quiet):
            return dict(
                brierDelta=np.array(obs),
                logLossDelta=np.zeros(4),
                pairedBrierDelta=np.array(paired),
                discountBrierDelta=np.array(old),
                ruleQuiet=np.array(quiet),
                levelQuiet=np.array([5] * 4),
            )

        windows = {k: w([-0.1] * 4, [-0.01] * 4, [0.02] * 4, [3] * 4) for k in WINDOWS}
        windows["earlier"] = w([0.01, -0.01, -0.01, -0.01], [0, 0.001, -0.001, 0], [0] * 4, [3, 3, 3, 7])
        timing = {key: np.ones(4, bool) for key in ("mayAlert", "mayExtra", "febAlert", "febExtra")}
        timing.update(lead2001=np.full(4, 11), levelLead2001=np.full(4, 10))
        g = _all_gates(windows, timing, {k: dict(quietAlerts=5) for k in WINDOWS})
        np.testing.assert_equal(g["jointWithEarlierGuard"], [True, False, True, True])
        np.testing.assert_equal(g["jointThree"], [False, True, True, False])
        np.testing.assert_equal(g["jointWithPairedThree"], [False, False, True, False])
        np.testing.assert_equal(g["vsDiscountNoWorseBoth"], [False] * 4)

    def test_draws_reconstruct_each_joint_and_benchmark_transitions(self):
        s = self.trial
        self.assertEqual(len(self.draws), s["n"])
        for m in POLICIES:
            legacy = []
            three = []
            guard = []
            strict = []
            for row in self.draws:
                lead = int(row["majorityLead2001"])
                early = int(row["mayAlert"]) and lead >= 11 and lead > int(row["levelLead2001"])
                caps = []
                fixed = []
                paired = []
                for k, pre in zip(WINDOWS, ("all", "recent", "earlier")):
                    change = 0 if m == "majority" else float(row[pre + m[0].upper() + m[1:] + "BrierChange"])
                    paired.append(change)
                    fixed.append(float(row[pre + "RawBrierDelta"]) + change <= 0)
                    quiet = int(row[pre + "RuleQuiet"])
                    caps.append(quiet <= min(int(row[pre + "LevelQuiet"]), s["baseline"][k]["quietAlerts"]))
                joint = bool(early and all(caps[:2]) and all(fixed[:2]))
                j3 = joint and fixed[2] and caps[2]
                held = joint and max(paired[:2]) < 0 and paired[2] <= 0
                better3 = j3 and max(paired) < 0
                legacy.append(joint)
                three.append(j3)
                guard.append(held)
                strict.append(better3)
                for tag, truth in (
                    ("Joint", joint),
                    ("JointThree", j3),
                    ("JointWithEarlierGuard", held),
                    ("JointWithPairedThree", better3),
                ):
                    self.assertEqual(int(row[m + tag]), truth)
            g = s["policies"][m]["gates"]
            for tag, flags in (
                ("joint", legacy),
                ("jointThree", three),
                ("jointWithEarlierGuard", guard),
                ("jointWithPairedThree", strict),
            ):
                self.assertEqual(g[tag]["passed"], sum(flags))
            for name, key in (("majority", "pairedVsMajority"), ("discount", "pairedVsDiscount")):
                base = [bool(int(r[name + "Joint"])) for r in self.draws]
                pair = s["policies"][m][key]
                self.assertEqual(pair["gained"], sum(y and not x for x, y in zip(base, legacy)))
                self.assertEqual(pair["lost"], sum(x and not y for x, y in zip(base, legacy)))


if __name__ == "__main__":
    unittest.main()
