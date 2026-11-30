"""Checks for averaging probabilities and testing a warning under paired Treasury histories."""

import csv
import json
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np

from average_trial import _average_point, _evaluate_both, _mean_risk, _observed, build_average_trial
from joint_stress import Issue, _eligible
from majority_trial import DonorBank
from pace_trial import decisions
from path_calibration import prepare_calibration
from path_simulation import ReplayIssue, _evaluate, _prepare, _price


class AverageTrialTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        s = json.loads((root / "data/snapshot.json").read_bytes())
        cls.parents = [s[k] for k in ("expansionTrial", "momentumTrial", "curveLegsTrial")]
        cls.calibration = prepare_calibration(root=root, as_of=s["meta"]["generatedAt"])
        cls.calendar, cls.issues, cls.live, _ = _prepare(*cls.parents)
        cls.bank = DonorBank.from_calibration(cls.calibration)

    def test_donor_frequency_and_published_zero_are_preserved(self):
        model = Issue([0.29999999] * 4, 0.1, -1, None, None, [0.0] * 4)
        outer = np.array([0.0, 1.0, -2.0, 0.0])
        moves = np.array([-2.0, -2.0, 0.0, 2.0])
        result = _mean_risk(model, 3, outer, moves)
        expected = [sum(model.risk(3, x + y) for y in moves) / len(moves) for x in outer]
        np.testing.assert_allclose(result, expected, rtol=0, atol=1e-14)
        np.testing.assert_array_equal(_mean_risk(model, 3, outer, np.zeros(5)), _price(model, 3, outer))
        self.assertNotEqual(result[0], _price(model, 3, np.array([moves.mean()]))[0])

    def test_full_scalar_path_reproduces_averaged_level_pace_and_common_support(self):
        rng = np.random.default_rng(939)
        for date in ("1990-01-01", "2000-05-01", "2019-02-01", "2025-10-01"):
            original = next(i for i in self.issues if i.date == date)
            donors = self.bank.before(self.calendar[original.positions[0]])[::17]
            issue = replace(original, positions=np.arange(4))
            outer = rng.uniform(-4, 4, (4, 7, 2))
            probs, levels, alerts = _evaluate_both(issue, outer, donors)
            m = issue.model
            for i in range(outer.shape[1]):
                paired = outer[:, i, :]
                raw_paths = [m.full_point((paired + d).tolist())[1] for d in donors]
                support = 2 * sum(p["referenceAlert"] for p in raw_paths) > len(raw_paths)
                raw = m.full_point(paired.tolist())[1]
                self.assertEqual(alerts[0][i], raw["referenceAlert"] and support)
                sym_paths = raw_paths + [m.full_point((paired - d).tolist())[1] for d in donors]
                for j, paths in [(1, raw_paths), (2, sym_paths)]:
                    means = [
                        None if p is None else sum(r["path"][k] for r in paths) / len(paths)
                        for k, p in enumerate(m.base)
                    ]
                    flags = decisions(means)
                    level = flags["levelAlert"]
                    expected = level or (
                        flags["quarterAlert"] and _eligible(raw["shortChangeBp"], raw["longChangeBp"])
                    )
                    self.assertAlmostEqual(probs[j][i], means[3], 14)
                    self.assertEqual(levels[j][i], level)
                    self.assertEqual(alerts[j][i], bool(expected and support))

    def test_mean_point_can_alert_when_the_unsmoothed_point_does_not(self):
        p = 0.29995
        logit = np.log((2 * p - 0.1) / (1 - 2 * p + 0.1))
        model = Issue([p] * 4, 0.1, -1, None, None, [logit] * 4)
        issue = ReplayIssue("2000-05-01", model, np.arange(4), 1, ("all",), 11)
        donors = np.zeros((3, 4, 2))
        donors[:, :, 1] = np.array([-2.0, -2.0, 1.0])[:, None]
        result = _observed(issue, donors)
        self.assertFalse(result["majorityAlert"])
        self.assertTrue(result["averageLevelAlert"])
        self.assertTrue(result["averageAlert"])
        sym = _observed(issue, -donors)["symmetricProbability"]
        self.assertAlmostEqual(result["symmetricProbability"], sym, 15)

    def test_averaged_alarm_on_tied_votes_is_withheld(self):
        p = 0.29995
        logit = np.log((2 * p - 0.1) / (1 - 2 * p + 0.1))
        m = Issue([p] * 4, 0.1, -1, None, None, [logit] * 4)
        issue = ReplayIssue("2000-05-01", m, np.arange(4), 1, ("all",), 11)
        donors = np.zeros((2, 4, 2))
        donors[:, :, 1] = np.array([-5.0, 1.0])[:, None]
        row = _observed(issue, donors)
        self.assertTrue(row["averageLevelAlert"])
        self.assertFalse(row["averageAlert"])

    def test_missing_current_or_earlier_probability(self):
        local = replace(self.live, positions=np.arange(4))
        donors = self.bank.before(self.calendar[self.live.positions[0]])[::10]
        missing = Issue([None] * 4, None, None, None, None, [None] * 4)
        row = _observed(replace(local, model=missing), donors)
        self.assertTrue(all(value is None for k, value in row.items() if k != "donors"))
        partial = Issue(
            [None, None, None] + local.model.base[-1:],
            local.model.prior,
            local.model.beta,
            local.model.short,
            local.model.long,
            [None, None, None] + local.model.logits[-1:],
        )
        test = replace(local, model=partial)
        outside = np.zeros((4, 1, 2))
        for symmetric in [False, True]:
            _, level, alarm = _average_point(test, outside, donors, symmetric)
            np.testing.assert_array_equal(level, alarm)
            np.testing.assert_array_equal(
                _average_point(test, outside, np.zeros((1, 4, 2)), symmetric)[0], _evaluate(test, outside)[0]
            )

    def test_csv_reconstructs_all_joint_gates_and_observed_score_changes(self):
        with TemporaryDirectory() as td:
            mp, dp = (Path(td) / name for name in ["month.csv", "draw.csv"])
            t = build_average_trial(
                *self.parents,
                self.calibration,
                csv_path=mp,
                draw_csv_path=dp,
                draws=173,
                replication_draws=61
            )
            with dp.open() as f:
                draws = list(csv.DictReader(f))
            with mp.open() as f:
                months = list(csv.DictReader(f))
        self.assertEqual(len(draws), 173)
        self.assertEqual([r["date"] for r in months], [r["date"] for r in t["months"]])
        for r in draws:
            for label, alert in [
                ("Majority", "Majority"),
                ("Average", "Average"),
                ("ScoreOnly", "Majority"),
                ("Symmetric", "Symmetric"),
            ]:
                score = "Average" if label == "ScoreOnly" else label
                early = (
                    int(r["may" + alert])
                    and int(r["lead" + alert]) >= 11
                    and int(r["lead" + alert]) > int(r["levelLead2001"])
                )
                accurate = all(float(r[k + score + "BrierDelta"]) <= 0 for k in ("all", "recent"))
                log_ok = all(float(r[k + score + "LogLossDelta"]) <= 0 for k in ("all", "recent"))
                quiet = all(
                    int(r[k + alert + "Quiet"])
                    <= min(t["baseline"][m]["quietAlerts"], int(r[k + "LevelQuiet"]))
                    for k, m in [("all", "all"), ("recent", "rolling120")]
                )
                joint = bool(early and accurate and quiet)
                self.assertEqual(bool(int(r["joint" + label])), joint)
                self.assertEqual(bool(int(r["jointStrict" + label])), joint and log_ok)
            paired_ok = all(float(r[k + "PairedBrierDelta"]) < 0 for k in ("all", "recent"))
            self.assertEqual(bool(int(r["jointWithPairedBrier"])), bool(int(r["jointAverage"])) and paired_ok)
        for k in ("all", "rolling120"):
            sub = [r for r in t["months"] if k == "all" or r["recent"]]
            w = t["observed"][k]
            self.assertAlmostEqual(
                sum((r["averageProbability"] - r["target"]) ** 2 for r in sub) / len(sub),
                w["averageBrier"],
                10,
            )
            self.assertAlmostEqual(w["quietContribution"] + w["onsetContribution"], w["brierChange"], 15)
        delta = sum(int(r["jointAverage"]) - int(r["jointMajority"]) for r in draws)
        self.assertEqual(delta, t["paired"]["gained"] - t["paired"]["lost"])


if __name__ == "__main__":
    unittest.main()
