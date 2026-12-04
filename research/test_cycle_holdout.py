"""Forward-only donor deletion, intact scoring spells and per-path joint criteria."""

import csv
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from cycle_holdout import FOCUS, _cuts, _forecast, _locks, _votes, build_cycle_holdout
from path_calibration import prepare_calibration
from spell_walk_trial import OMIT, Spell, _eligible_indices


def evidence(date, target=0, depth=12.0, votes=1):
    return dict(
        date=date, target=target, permitGrowth6=-depth, contractionMonths=1, observedSignals=3, votes=votes
    )


class SmoothDiscount(unittest.TestCase):
    def test_width_halves_discount_and_tail_remains_positive_only_under_weak_breadth(self):
        np.testing.assert_allclose(_cuts(evidence("x", depth=5), True), [0, 0.25 / 3, 0.125, 1 / 6])
        self.assertGreater(_cuts(evidence("x", depth=12), True)[-1], 0)
        self.assertEqual(_cuts(evidence("x", depth=12), False)[-1], 0)
        for k in (2, 3):
            self.assertFalse(_cuts(evidence("x", votes=k), True).any())
        self.assertFalse(_cuts(dict(evidence("x"), observedSignals=2), True).any())
        self.assertTrue((_cuts(evidence("x", depth=0), True) == 0.25).all())

    def test_omitting_month_or_donor_prevents_their_use_in_future_locks(self):
        dates = ["1995-01-01", "2005-01-01", OMIT, "2010-01-01", "2019-01-01"]
        rows = [evidence(d, t) for d, t in zip(dates, [0, 1, 0, 0, 0])]
        spells = [Spell(r["date"], r["date"], r["date"], r["date"], (r,)) for r in rows]
        raw = np.array([0.55, 0.35])
        prices = {r["date"]: raw for r in rows if r["date"] != OMIT}
        votes = _votes(spells, prices, True, 2)
        self.assertFalse(votes[2].any())
        plans = _eligible_indices(spells)
        full = _locks(plans, votes, set())
        removed = _locks(plans, votes, {0})
        self.assertFalse(full[0].any())
        self.assertTrue(np.array_equal(full[1], votes[0].astype(int)))
        self.assertTrue(np.array_equal(full[-1] - removed[-1], votes[0]))
        third = rows[2]
        self.assertLess(_forecast(raw, third, 2, full, True)[0], raw[0])
        self.assertEqual(_forecast(raw, third, 2, removed, True)[0], raw[0])
        self.assertEqual(_forecast(raw, third, 2, full, True)[1], raw[1])


class PairedCycleDeletion(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        s = json.loads((root / "data/snapshot.json").read_bytes())
        cal = prepare_calibration(root=root, as_of=s["meta"]["generatedAt"])
        parent = dict(s["multiSpellTrial"])
        for name, n in (("primary", 45), ("replication", 27)):
            parent[name] = {**parent[name], "n": n, "requiredPasses": int(np.ceil(0.2909 * n))}
        with tempfile.TemporaryDirectory() as td:
            csv_path = Path(td) / "draws.csv"
            cls.trial = build_cycle_holdout(
                s["expansionTrial"],
                s["momentumTrial"],
                s["curveLegsTrial"],
                s["permitTaperTrial"],
                parent,
                cal,
                draw_csv_path=csv_path,
            )
            with csv_path.open() as f:
                cls.draws = list(csv.DictReader(f))

    def test_score_omits_whole_spell_including_unchanged_months(self):
        t = self.trial
        sample = [r for r in t["months"] if not r["inFocus"]]
        out = t["observed"]["all"]
        self.assertTrue(all(r["inFocus"] == (r["spellStart"] == FOCUS) for r in t["months"]))
        self.assertTrue(all(not r["focusChanged"] or r["inFocus"] for r in t["months"]))
        self.assertEqual(len(sample), out["n"])
        self.assertAlmostEqual(
            np.mean([(r["target"] - r["probability"]) ** 2 for r in sample]), out["probabilityBrier"]
        )
        for f in t["folds"]:
            self.assertEqual(f["issues"], sum(r["spellStart"] == f["start"] for r in t["months"]))
            self.assertEqual(f["holdout"]["n"] + f["remaining"]["all"]["n"], len(t["months"]))
            self.assertEqual(f["issues"] == 0, f["holdout"]["probabilityBrier"] is None)
        concentration = t["concentration"]
        if concentration["additionalStart"]:
            self.assertEqual(
                concentration["remaining"]["all"]["n"],
                sum(r["spellStart"] != concentration["additionalStart"] for r in sample),
            )

    def test_reconstruct_all_joint_masks_and_separately_count_each_withheld_spell(self):
        t = self.trial
        for batch in ("primary", "replication"):
            draws = [r for r in self.draws if r["batch"] == batch]
            for r in draws:
                scores = all(
                    float(r[k + "VsFixed"]) <= 0
                    and float(r[k + "VsHard"]) < 0
                    and float(r[k + "VsMajority"]) < 0
                    for k in ("all", "rolling120")
                )
                scores &= all(
                    float(r[k + s]) <= 0
                    for k in ("earlier", "earlierWithoutMay2006")
                    for s in ("VsHard", "VsMajority")
                )
                quiet = all(
                    int(r[q]) <= int(r[q + "Cap"])
                    for q in ("allQuiet", "recentQuiet", "inclusiveAllQuiet", "inclusiveRecentQuiet")
                )
                lead = (
                    int(r["mayAlert"])
                    and int(r["lead2001"]) >= 11
                    and int(r["lead2001"]) > int(r["levelLead2001"])
                )
                self.assertEqual(int(r["joint"]), int(quiet and lead and scores))
                self.assertEqual(int(r["jointLeaving_" + FOCUS[:7]]), int(r["joint"]))
            for f in t["folds"]:
                self.assertEqual(
                    sum(int(r["jointLeaving_" + f["start"][:7]]) for r in draws), f[batch + "Joint"]["passed"]
                )
            if t["concentration"]["additionalStart"]:
                self.assertEqual(
                    sum(int(r["doubleOmissionJoint"]) for r in draws),
                    t["concentration"][batch + "Joint"]["passed"],
                )


if __name__ == "__main__":
    unittest.main()
