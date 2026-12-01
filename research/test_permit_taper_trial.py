"""Calendar spells, continuous severity cuts and matched hard-gate comparisons."""

import csv
import json
import tempfile
import unittest
from pathlib import Path
from dataclasses import replace

import numpy as np
import pandas as pd

from high_risk_discount import _discount
from joint_stress import Issue
from path_calibration import prepare_calibration
from path_simulation import ReplayIssue, _evaluate
from permit_taper_trial import (
    CUT,
    POLICIES,
    WINDOWS,
    _cuts,
    _evaluate_taper,
    _reading,
    _runs,
    build_permit_taper_trial,
    permit_history,
)


def evidence(growth, votes=1, complete=True):
    return dict(permitGrowth6=growth, votes=votes, observedSignals=3 if complete else 2)


class PermitTaperTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        s = json.loads((root / "data/snapshot.json").read_bytes())
        cls.fred = pd.read_csv(root / "research/raw/PERMIT.csv", index_col=0, parse_dates=True)["PERMIT"]
        cls.archive = permit_history(cls.fred)
        with tempfile.TemporaryDirectory() as td:
            m, d = Path(td) / "months.csv", Path(td) / "draws.csv"
            cls.trial = build_permit_taper_trial(
                *(s[k] for k in ("expansionTrial", "momentumTrial", "curveLegsTrial", "confirmationTrial")),
                prepare_calibration(root=root, as_of=s["meta"]["generatedAt"]),
                permit_source=cls.fred,
                draws=41,
                replication_draws=27,
                csv_path=m,
                draw_csv_path=d
            )
            with m.open() as f:
                cls.months = list(csv.DictReader(f))
            with d.open() as f:
                cls.draws = list(csv.DictReader(f))

    def test_calendar_lags_censored_runs_and_future_isolation(self):
        index = pd.date_range("1984-01-01", periods=10, freq="MS")
        g = pd.Series([-3.0, 0.1, -1.0, -2.0, np.nan, -2.0, -1.0, 0.0, -4.0, -2.0], index=index).drop(
            index[4]
        )
        self.assertEqual([r[1] for r in _runs(g).values()], [None, 0, 1, 2, None, None, None, 0, 1, 2])
        levels = pd.Series(
            [100] * 11 + [90] * 5 + [150] * 4, index=pd.date_range("1985-03-01", periods=20, freq="MS")
        )
        history = permit_history(levels)
        for i in range(8, len(levels)):
            issue = levels.index[i] + pd.DateOffset(months=2)
            growth = 100 * (levels.iloc[i - 2 : i + 1].mean() / levels.iloc[i - 8 : i - 5].mean() - 1)
            self.assertAlmostEqual(history[issue.date().isoformat()][0], growth)
        older = levels.iloc[:15]
        self.assertEqual(
            permit_history(older),
            {
                k: v
                for k, v in history.items()
                if k <= (older.index[-1] + pd.DateOffset(months=2)).date().isoformat()
            },
        )
        g, streak = self.archive["1990-01-01"]
        self.assertIsNotNone(g)
        self.assertIsNotNone(streak)

    def test_cut_boundaries_neutral_growth_incomplete_breadth_and_censoring(self):
        for g in (0.0, 2.0):
            c, _ = _cuts(evidence(g), g, 0)
            self.assertTrue(all(c[m] == CUT for m in POLICIES[1:]))
        for g, v in (
            (-5.0, 0.0),
            (-5 + 1e-6, 0.25e-6 / 5),
            (-2.5, 0.125),
            (-0.0000001, 0.25 * (1 - 0.0000001 / 5)),
        ):
            cut, _ = _cuts(evidence(g), g, 4)
            self.assertAlmostEqual(cut["taper"], v)
            self.assertAlmostEqual(cut["duration"], v / 4)
            self.assertAlmostEqual(cut["horizon"], v * (1 - 4 / 12))
            self.assertEqual(cut["hard"], 0.0)
        for run in (12, 13, 16):
            c, _ = _cuts(evidence(-1), -1, run)
            self.assertEqual(c["horizon"], 0)
            self.assertGreater(c["duration"], 0)
        c, _ = _cuts(evidence(-1), -1, None)
        self.assertEqual(c["duration"], 0)
        self.assertEqual(c["horizon"], 0)
        self.assertGreater(c["taper"], 0)
        for e in (evidence(-2, 2), evidence(-2, 1, False)):
            self.assertTrue(all(v == 0 for v in _cuts(e, -2, 5)[0].values()))
        null, _ = _cuts(evidence(None, 1, False), None, None)
        self.assertTrue(all(v == 0 for v in null.values()))
        with self.assertRaises(ValueError):
            _cuts(evidence(-2), -3, 2)

    def test_repricing_lags_inner_votes_and_missing_current(self):
        base = np.array([0.52, 0.35, 0.41, 0.3999])
        prior = 0.35
        s = 2 * base - prior
        model = Issue(base.tolist(), prior, -1.2, 6.0, -2.0, np.log(s / (1 - s)))
        issue = ReplayIssue("2010-01-01", model, np.arange(4), 0, ("all",), 0)
        rng = np.random.default_rng(777)
        shocks = rng.uniform(-20, 20, (4, 90, 2))
        donors = rng.uniform(-15, 15, (17, 4, 2))
        seq = [(-14.0, 6), (0.0, 0), (-7.0, 1), (-1.3, 2)]
        cuts = [_cuts(evidence(g), g, run)[0] for g, run in seq]
        path = {m: tuple(c[m] for c in cuts) for m in POLICIES}
        raw, level, point, _ = _evaluate(issue, shocks)
        combined = (shocks[:, :, None, :] + donors.transpose(1, 0, 2)[:, None, :, :]).reshape(4, -1, 2)
        inner = _evaluate(issue, combined)[2]
        self.assertTrue((raw >= 0.4).any() and (raw < 0.4).any())
        for m in POLICIES:
            p, l, a, _ = _evaluate_taper(issue, shocks, path[m])
            np.testing.assert_equal(p, _discount(raw, path[m][-1] > 0, path[m][-1]))
            np.testing.assert_equal(l, level)
            np.testing.assert_equal(a, point)
            np.testing.assert_equal(_evaluate_taper(issue, combined, path[m])[2], inner)
        missing = replace(issue, model=Issue([None] * 4, None, None, None, None, [None] * 4))
        record = _reading(missing, evidence(-1), dict(contractionDepth=1, contractionMonths=2), path, donors)
        for k in (
            "probability",
            "eligible",
            "hardProbability",
            "taperCut",
            "durationProbability",
            "horizonProbability",
            "taperAlert",
            "taperSupportYes",
        ):
            self.assertIsNone(record[k])

    def test_rows_all_three_windows_and_conditional_cohort_contributions(self):
        t = self.trial
        self.assertEqual([r["date"] for r in self.months], [r["date"] for r in t["months"]])
        for r in [*t["months"], t["latest"]]:
            date = r.get("date", r.get("issueDate"))
            g, run = self.archive.get(date, (None, None))
            self.assertEqual(r["permitGrowth6"], g)
            self.assertEqual(r["contractionMonths"], run)
            if r["probability"] is None:
                self.assertIsNone(r["taperProbability"])
                self.assertIsNone(r["taperAlert"])
                continue
            self.assertEqual(r["levelAlert"], round(r["probability"] * 1e12) >= 3e11)
            self.assertEqual(r["majorityAlert"], r["taperAlert"])
            for m in POLICIES[1:]:
                self.assertEqual(r[m + "Probability"], r["probability"] * (1 - r[m + "Cut"]))
        for k in WINDOWS:
            sample = [r for r in t["months"] if k == "all" or (k == "rolling120") == r["recent"]]
            for m in POLICIES:
                o = t["observed"][k]["policies"][m]
                mean = lambda method: np.mean(
                    [
                        (
                            (r["probability"] if method == "majority" else r[method + "Probability"])
                            - r["target"]
                        )
                        ** 2
                        for r in sample
                    ]
                )
                self.assertAlmostEqual(o["brier"], mean(m))
                self.assertAlmostEqual(o["changeVsHard"], mean(m) - mean("hard"))
        for name, group in t["groups"].items():
            rows = [r for r in t["months"] if r["date"] in group["dates"]]
            self.assertEqual(group["n"], len(rows))
            for r in rows:
                self.assertTrue(r["eligible"] and r["permitGrowth6"] < 0)
            if group["n"]:
                self.assertAlmostEqual(group["depthMedian"], np.median([r["contractionDepth"] for r in rows]))
                self.assertEqual(group["knownRuns"], sum(r["contractionMonths"] is not None for r in rows))

    def test_paired_draws_reconstruct_scores_caps_and_the_strict_hard_guard(self):
        t = self.trial
        for m in POLICIES:
            counts = dict.fromkeys(
                ("joint", "jointWithHardGuard", "jointThree", "jointThreeWithHardGuard"), 0
            )
            for row in self.draws:
                caps = []
                matched = []
                hard = []
                fixed = []
                for k, pre in zip(WINDOWS, ("all", "recent", "earlier")):
                    delta = 0 if m == "majority" else float(row[pre + m.title() + "BrierChange"])
                    vs_hard = (
                        -float(row[pre + "HardBrierChange"])
                        if m == "majority"
                        else float(row[pre + m.title() + "VsHard"])
                    )
                    matched.append(delta)
                    hard.append(vs_hard)
                    fixed.append(float(row[pre + "RawBrierDelta"]) + delta <= 0)
                    caps.append(
                        int(row[pre + "RuleQuiet"])
                        <= min(int(row[pre + "LevelQuiet"]), t["baseline"][k]["quietAlerts"])
                    )
                lead = int(row["majorityLead2001"])
                legacy = bool(
                    int(row["mayAlert"])
                    and lead >= 11
                    and lead > int(row["levelLead2001"])
                    and all(caps[:2])
                    and all(fixed[:2])
                )
                strict = legacy and max(matched[:2]) < 0 and matched[2] <= 0 and max(hard[:2]) < 0
                triple = legacy and caps[2] and fixed[2]
                for f, result in zip(counts, (legacy, strict, triple, strict and triple)):
                    counts[f] += result
                    self.assertEqual(int(row[m + f[0].upper() + f[1:]]), result)
            policy = t["policies"][m]
            for f, num in counts.items():
                self.assertEqual(policy["gates"][f]["passed"], num)
            for ref, field in (("hard", "Hard"), ("majority", "Majority"), ("discount", "Discount")):
                base = [int(r[ref + "Joint"]) for r in self.draws]
                current = [int(r[m + "Joint"]) for r in self.draws]
                self.assertEqual(
                    policy["pairedVs" + field]["gained"], sum(not a and b for a, b in zip(base, current))
                )
                self.assertEqual(
                    policy["pairedVs" + field]["lost"], sum(a and not b for a, b in zip(base, current))
                )


if __name__ == "__main__":
    unittest.main()
