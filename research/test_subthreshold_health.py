"""Regression checks for the continuous, vintage-screened single-donor study."""

import csv
import json
from pathlib import Path
import tempfile
import unittest

import numpy as np
import pandas as pd

from joint_stress import Issue
from path_calibration import prepare_calibration
from path_simulation import ReplayIssue
from subthreshold_health import Schedule, _continuous, _replay, _support, build_subthreshold_health


class SubthresholdWarning(unittest.TestCase):
    @staticmethod
    def issue(p3, p1, p, short=20, beta=1):
        base = [p3, p3, p1, p]
        logits = [np.log((2 * risk) / (1 - 2 * risk)) for risk in base]
        return ReplayIssue("2019-01-01", Issue(base, 0, beta, short, 0, logits), np.arange(4), 0, (), 0)

    @staticmethod
    def schedule(cut, active):
        return Schedule(np.full(len(active), cut), np.array(active, bool), False)

    def test_price_extends_to_zero_and_joins_the_existing_upper_endpoint(self):
        price = np.array([0, .10, .20, .30, .399999, .40, .50, 1.0])
        cut = .05
        charged = price - _continuous(price, cut)
        expected = np.array([0, .00125, .005, .01125, cut * .399999**2 / .4, .02, .025, .05])
        np.testing.assert_allclose(charged, expected, rtol=0, atol=1e-14)

    def test_each_lag_can_advance_a_warning_on_only_the_eligible_outer_path(self):
        # Repricing t-3 lets the extrapolated risk reach 30%. Repricing t-1
        # lets the current risk outrun the previous month. Both require inner votes.
        for index, prev3, prev1 in ((0, .194, .230), (2, .18, .246)):
            with self.subTest(index=index):
                issue = self.issue(prev3, prev1, .245)
                schedules = [None] * 4
                schedules[index] = self.schedule(.05, [True, False])
                donors = np.zeros((4, 4, 2))
                paths = np.zeros((4, 2, 2))
                p = np.array([.245, .245])
                result, alerts = _replay(issue, paths, donors, schedules, p, p, np.zeros(2, bool))
                np.testing.assert_array_equal(result, p)
                np.testing.assert_array_equal(alerts, [True, False])

    def test_discount_at_current_issue_can_take_a_level_warning_below_threshold(self):
        issue = self.issue(.30, .30, .3025)
        schedules = [None, None, None, self.schedule(.03, [True, False])]
        p = np.full(2, .3025)
        result, alerts = _replay(issue, np.zeros((4, 2, 2)), np.zeros((4, 4, 2)), schedules, p, p, np.ones(2, bool))
        self.assertLess(result[0], .30)
        self.assertAlmostEqual(result[1], .3025)
        np.testing.assert_array_equal(alerts, [False, True])

    def test_tied_inner_votes_withhold_a_repriced_outer_level_warning(self):
        # The point passes even after repricing. With two mildly adverse donors,
        # a majority survives on raw prices but only a tie survives on issued prices.
        for beta in (-1, 1):
            issue = self.issue(.24, .28, .306, short=-40, beta=beta)
            schedules = [None, None, None, self.schedule(.02, [True])]
            shocks = np.zeros((4, 1, 2))
            p = np.array([.306])
            for adverse in (1, 2):
                with self.subTest(beta=beta, adverse=adverse):
                    donors = np.zeros((4, 4, 2))
                    donors[:adverse, 3, 1] = -3 * beta
                    ids = np.array([0])
                    self.assertEqual(_support(issue, shocks, donors, [None]*4, ids)[0], 4)
                    self.assertEqual(_support(issue, shocks, donors, schedules, ids)[0], 4 - adverse)
                    result, alerts = _replay(issue, shocks, donors, schedules, p, p, np.array([True]))
                    self.assertGreater(result[0], .30)
                    self.assertEqual(alerts[0], adverse == 1)


class SubthresholdReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        snapshot = json.loads((root / "data/snapshot.json").read_bytes())
        parent = dict(snapshot["percentileHealthTrial"])
        for batch, n in (("primary", 47), ("replication", 31)):
            parent[batch] = dict(parent[batch], n=n, requiredPasses=int(np.ceil(n * .2909)))
        cls.parent = parent
        calibration = prepare_calibration(root=root, as_of=snapshot["meta"]["generatedAt"])
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "draws.csv"
            cls.study = build_subthreshold_health(
                snapshot["expansionTrial"], snapshot["momentumTrial"], snapshot["curveLegsTrial"],
                snapshot["permitTaperTrial"], parent, calibration, draw_csv_path=path,
            )
            with path.open() as f:
                cls.draws = list(csv.DictReader(f))
        cls.onsets = {r["onsetDate"] for r in snapshot["expansionTrial"]["history"] if r["onsetDate"]}

    def test_each_point_uses_only_the_specified_single_donor_health_and_permit_gate(self):
        for new, prior in zip(self.study["months"], self.parent["months"], strict=True):
            with self.subTest(date=new["date"]):
                self.assertEqual(new["date"], prior["date"])
                self.assertEqual(new["votesByWidth"], prior["votesByWidth"])
                self.assertEqual(new["jointlyHealthy"], prior["jointlyHealthy"])
                self.assertEqual(new["priorProbability"], prior["probability"])
                date = pd.Period(new["date"], freq="M")
                self.assertEqual(pd.Period(new["windowStart"], freq="M"), date + 1)
                self.assertEqual(pd.Period(new["windowEnd"], freq="M"), date + 12)
                p = new["rawProbability"]
                eligible = (
                    new["informativeSpells"] == 1 and new["jointlyHealthy"]
                    and new["observedSignals"] == 3 and new["votes"] <= 1
                    and new["permitGrowth6"] is not None and new["permitGrowth6"] < 0
                )
                if eligible:
                    self.assertLess(new["singleDonorKnownFrom"], new["spellStart"])
                    self.assertNotIn(new["singleDonorStart"], self.study["spec"]["heldOutStarts"])
                    cut = .0625 * 2.5 / (2.5 + abs(new["permitGrowth6"]))
                    expected = p - cut * p * min(p / .4, 1)
                else:
                    expected = prior["probability"]
                self.assertAlmostEqual(new["probability"], expected, places=12)
                self.assertAlmostEqual(new["lossChangeVsPrior"],
                                       (expected - new["target"]) ** 2 - (prior["probability"] - new["target"]) ** 2)

    def test_named_2018_origins_look_forward_twelve_months(self):
        cases = {r["date"]: r for r in self.study["months"]}
        for month in ("2018-11-01", "2018-12-01"):
            row = cases[month]
            start = pd.Period(row["windowStart"], freq="M")
            end = pd.Period(row["windowEnd"], freq="M")
            self.assertEqual(end.ordinal - start.ordinal + 1, 12)
            self.assertFalse(any(start <= pd.Period(d, freq="M") <= end for d in self.onsets))
            self.assertEqual(row["target"], 0)

    def test_window_scores_warning_totals_and_deletions_reconstruct_from_points(self):
        held = {"2022-08-01", "2024-05-01", "2025-07-01"}
        self.assertEqual(set(self.study["spec"]["heldOutStarts"]), held)
        self.assertEqual(self.study["spec"]["omittedIssue"], "2006-05-01")
        for name in ("observed", "inclusive"):
            for win, summary in self.study[name].items():
                rows = [r for r in self.study["months"]
                        if (name == "inclusive" or r["spellStart"] not in held)
                        and (win == "all" or (win == "rolling120") == r["recent"])
                        and (win != "earlierWithoutMay2006" or r["date"] != "2006-05-01")]
                self.assertEqual(len(rows), summary["n"])
                self.assertEqual(sum(r["alert"] for r in rows if not r["target"]), summary["quiet"])
                self.assertEqual(sum(r["levelAlert"] for r in rows if not r["target"]), summary["levelQuiet"])
                for key, probability in (("hardBrier", "hardProbability"), ("priorBrier", "priorProbability"),
                                         ("probabilityBrier", "probability")):
                    self.assertAlmostEqual(summary[key], np.mean([(r[probability] - r["target"])**2 for r in rows]))

    def test_concentration_removes_the_entire_shared_contraction(self):
        concentration = self.study["concentration"]
        cases = {r["date"]: r for r in self.study["months"]}
        spell = cases["2018-11-01"]["spellStart"]
        self.assertEqual(spell, cases["2018-12-01"]["spellStart"])
        self.assertEqual(concentration["spellStart"], spell)
        removed = [r for r in cases.values() if r["spellStart"] == spell and not r["excluded"]]
        self.assertEqual(concentration["n"], len(removed))
        self.assertEqual(concentration["positiveN"], sum(r["target"] for r in removed))
        self.assertEqual(
            concentration["changedMonths"], [r["date"] for r in removed if abs(r["lossChangeVsPrior"]) > 1e-12]
        )
        for k in ("all", "rolling120"):
            other = [r for r in cases.values() if not r["excluded"] and r["spellStart"] != spell
                     and (k == "all" or r["recent"])]
            summary = concentration["withoutSpell"][k]
            self.assertEqual(summary["n"], len(other))
            for field, price in (("probabilityBrier", "probability"), ("hardBrier", "hardProbability")):
                self.assertAlmostEqual(summary[field], np.mean([(r[price] - r["target"]) ** 2 for r in other]))

    def test_both_path_batches_apply_every_gate_on_the_same_draw(self):
        for batch in ("primary", "replication"):
            result = self.study[batch]
            draws = [r for r in self.draws if r["batch"] == batch]
            self.assertEqual([int(r["draw"]) for r in draws], list(range(1, result["n"] + 1)))
            joint = 0
            for r in draws:
                recent_and_full = all(
                    float(r[w + "VsHard"]) < 0 and float(r[w + "VsMajority"]) < 0 and float(r[w + "VsFixed"]) <= 0
                    for w in ("rolling120", "all")
                )
                early = all(float(r[w + baseline]) <= 0 for baseline in ("VsHard", "VsMajority")
                            for w in ("earlier", "earlierWithoutMay2006"))
                lead = int(r["mayAlert"]) and int(r["lead2001"]) >= 11 and int(r["lead2001"]) > int(r["levelLead2001"])
                quiet = all(int(r[k]) <= int(r[k + "Cap"])
                            for k in ("allQuiet", "recentQuiet", "inclusiveAllQuiet", "inclusiveRecentQuiet"))
                expected = bool(recent_and_full and early and lead and quiet)
                self.assertEqual(expected, bool(int(r["joint"])))
                joint += int(expected)
            self.assertEqual(joint, result["gates"]["joint"]["passed"])


if __name__ == "__main__":
    unittest.main()
