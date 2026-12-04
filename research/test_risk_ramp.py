"""Check the local price rule, dated evidence and paired replay for the two-spell exclusion."""

import csv
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from band_confirmation import _warning
from cycle_holdout import _cuts, _forecast, _locks, _votes
from path_calibration import prepare_calibration
from path_simulation import _evaluate_prices, _prepare, UNIT
from risk_ramp import HELD, HIGH, LOWER, _ramp, build_risk_ramp
from spell_walk_trial import OMIT, Spell, _eligible_indices, _prob


def evidence(date, target=0):
    return dict(date=date, target=target, permitGrowth6=-5.0, contractionMonths=1, observedSignals=3, votes=1)


class RiskRampPricing(unittest.TestCase):
    def test_continuity_and_monotonicity_including_rounding_boundaries(self):
        raw = np.r_[
            np.linspace(0, 1, 1001),
            LOWER + np.array([-0.49e-12, 0.49e-12]),
            HIGH + np.array([-0.49e-12, 0.49e-12]),
        ]
        raw = np.sort(raw)
        for c in (0, 0.025, 0.125, 0.24999, 0.25):
            issued = _ramp(raw, c)
            np.testing.assert_array_equal(issued[raw <= LOWER], raw[raw <= LOWER])
            np.testing.assert_array_equal(issued[raw >= HIGH], _prob(raw[raw >= HIGH], c))
            np.testing.assert_allclose(_ramp(np.array([0.35]), c), [0.35 - 0.2 * c])
            self.assertTrue((np.diff(issued) >= -2e-16).all())
            np.testing.assert_array_equal(
                np.rint(issued * UNIT) >= LOWER * UNIT, np.rint(raw * UNIT) >= LOWER * UNIT
            )

    def test_newly_informative_donors_and_permanent_fit_exclusions(self):
        dates = ["1995-08-01", OMIT, "2010-01-01", HELD[0], HELD[1], "2025-07-01"]
        rows = [evidence(d) for d in dates]
        spells = [Spell(d, d, d, d, (r,)) for d, r in zip(dates, rows, strict=True)]
        plans = _eligible_indices(spells)
        prices = {d: np.array([0.35, 0.29]) for d in dates if d != OMIT}
        abrupt = _votes(spells, prices, True, 2)
        votes = _votes(spells, prices, True, 2, _ramp)
        self.assertFalse(any(v.any() for v in abrupt))
        self.assertFalse(votes[1].any())
        locks = _locks(plans, votes, {3, 4})
        np.testing.assert_array_equal(locks[-1].sum(axis=0), [2, 0])
        new = _forecast(prices[dates[-1]], rows[-1], 5, locks, True, _ramp)
        self.assertLess(new[0], 0.35)
        self.assertEqual(new[1], 0.29)
        # Under two donors the original hard screen still applies.
        np.testing.assert_array_equal(
            _forecast(prices[dates[2]], rows[2], 2, locks, True, _ramp), prices[dates[2]]
        )
        outside = dict(rows[-1], permitGrowth6=1.0, contractionMonths=0)
        untouched = _forecast(prices[dates[-1]], outside, None, locks, True, _ramp)
        np.testing.assert_array_equal(untouched, prices[dates[-1]])

    def test_repriced_band_can_veto_a_previously_valid_majority(self):
        raw = np.array([0.35])
        p = _ramp(raw, 0.2)
        self.assertTrue(_warning(True, raw, "primary", False).item())
        self.assertFalse(_warning(True, p, "primary", False).item())


class PairedGradualDiscount(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        s = json.loads((root / "data/snapshot.json").read_bytes())
        parent = dict(s["cycleHoldoutTrial"])
        for batch, n in (("primary", 41), ("replication", 27)):
            parent[batch] = {**parent[batch], "n": n, "requiredPasses": int(np.ceil(n * 0.2909))}
        cal = prepare_calibration(root=root, as_of=s["meta"]["generatedAt"])
        with tempfile.TemporaryDirectory() as td:
            output = Path(td) / "draw.csv"
            cls.trial = build_risk_ramp(
                s["expansionTrial"],
                s["momentumTrial"],
                s["curveLegsTrial"],
                s["permitTaperTrial"],
                parent,
                cal,
                draw_csv_path=output,
            )
            with output.open() as handle:
                cls.draws = list(csv.DictReader(handle))
        _, subjects, _, _ = _prepare(s["expansionTrial"], s["momentumTrial"], s["curveLegsTrial"])
        cls.subject = next(i for i in subjects if i.date == "2000-05-01")

    def test_level_and_pace_inputs_of_donor_vote_are_price_invariant(self):
        # Include every location around the warning threshold as current, prior and lagged prices.
        rng = np.random.default_rng(2000)
        n = 5000
        raw = rng.uniform(0.16, 0.56, size=(4, n))
        cut = rng.uniform(0, 0.25, size=(4, n))
        subject = self.subject
        shocks = np.zeros((max(subject.positions) + 1, n, 2))
        values = lambda k, _: raw[k]
        repriced = lambda k, _: _ramp(raw[k], cut[k])
        _, old_level, old_point, _ = _evaluate_prices(subject, shocks, values)
        _, level, point, _ = _evaluate_prices(subject, shocks, repriced)
        np.testing.assert_array_equal(old_level, level)
        np.testing.assert_array_equal(old_point, point)

    def test_cohorts_and_joint_masks(self):
        t = self.trial
        rows = [r for r in t["months"] if r["spellStart"] not in HELD]
        for period, kept in (("all", rows), ("rolling120", [r for r in rows if r["recent"]])):
            s = t["observed"][period]
            self.assertEqual(s["n"], len(kept))
            self.assertAlmostEqual(
                s["probabilityBrier"], np.mean([(r["probability"] - r["target"]) ** 2 for r in kept])
            )
        for batch in ("primary", "replication"):
            draws = [r for r in self.draws if r["batch"] == batch]
            for r in draws:
                correct = all(
                    float(r[k + "VsFixed"]) <= 0
                    and float(r[k + "VsHard"]) < 0
                    and float(r[k + "VsMajority"]) < 0
                    for k in ("all", "rolling120")
                )
                correct &= all(
                    float(r[k + name]) <= 0
                    for k in ("earlier", "earlierWithoutMay2006")
                    for name in ("VsHard", "VsMajority")
                )
                quiet = all(
                    int(r[field]) <= int(r[field + "Cap"])
                    for field in ("allQuiet", "recentQuiet", "inclusiveAllQuiet", "inclusiveRecentQuiet")
                )
                lead = (
                    int(r["mayAlert"])
                    and int(r["lead2001"]) >= 11
                    and int(r["lead2001"]) > int(r["levelLead2001"])
                )
                self.assertEqual(int(r["joint"]), int(correct and quiet and lead))
            passing = [r for r in draws if int(r["joint"])]
            self.assertEqual(len(passing), t[batch]["gates"]["joint"]["passed"])
            for k in ("all", "rolling120"):
                m = t[batch]["passMedianVsHard"][k]
                if passing:
                    self.assertAlmostEqual(m, float(np.median([float(r[k + "VsHard"]) for r in passing])))
                else:
                    self.assertIsNone(m)
            if t["concentration"]["additionalStart"]:
                self.assertEqual(
                    t["concentration"][batch + "Joint"]["passed"],
                    sum(int(r["extraOmissionJoint"]) for r in draws),
                )


if __name__ == "__main__":
    unittest.main()
