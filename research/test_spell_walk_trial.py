"""Test forecast-time locking, certified whole-spell training and paired path gates."""

import csv
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from path_calibration import prepare_calibration
from spell_walk_trial import (
    CHOICES,
    OMIT,
    Spell,
    _eligible_indices,
    _select,
    _spell_calendar,
    build_spell_walk_trial,
)


def issue(date, target=0):
    return dict(
        date=date,
        target=target,
        probability=0.45,
        permitGrowth6=-1.2,
        contractionMonths=1,
        observedSignals=3,
        votes=1,
    )


class WholeSpellTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        snapshot = json.loads((root / "data/snapshot.json").read_bytes())
        cls.parent = snapshot["permitTaperTrial"]
        with tempfile.TemporaryDirectory() as td:
            p = Path(td)
            cls.trial = build_spell_walk_trial(
                *(
                    snapshot[k]
                    for k in ("expansionTrial", "momentumTrial", "curveLegsTrial", "permitTaperTrial")
                ),
                prepare_calibration(root=root, as_of=snapshot["meta"]["generatedAt"]),
                draws=53,
                replication_draws=31,
                csv_path=p / "months",
                fold_csv_path=p / "folds",
                draw_csv_path=p / "paths"
            )
            with (p / "paths").open() as f:
                cls.draws = list(csv.DictReader(f))
            with (p / "folds").open() as f:
                cls.folds = list(csv.DictReader(f))
            with (p / "months").open() as f:
                cls.months = list(csv.DictReader(f))

    def test_growth_calendar_crosses_unscored_months_and_needs_complete_certificate(self):
        history = {
            "2000-01-01": (2.0, 0),
            "2000-02-01": (-1.0, 1),
            "2000-03-01": (-2.0, 2),
            "2000-04-01": (-3.0, 3),
            "2000-05-01": (0.0, 0),
            "2000-06-01": (-1.0, 1),
        }
        rows = [issue("2000-01-01", 0), issue("2000-02-01", 0), issue("2000-04-01", 0)]
        releases = [{"previousTrough": "1990-01-01", "peak": "2002-02-01", "announced": "2002-09-03"}]
        first, second = _spell_calendar(history, rows, releases, "2000-06-01")
        self.assertEqual((first.start, first.end, len(first.rows)), ("2000-02-01", "2000-04-01", 2))
        self.assertEqual(first.known_from, "2002-09-03")
        self.assertIsNone(second.end)
        self.assertIsNone(second.known_from)
        self.assertIsNone(_spell_calendar(history, rows, [], "2000-06-01")[0].known_from)
        cutoff = [
            Spell("2002-09-03", "2002-09-03", None, None, ()),
            Spell("2002-10-01", "2002-10-01", None, None, ()),
        ]
        self.assertEqual(_eligible_indices([first, *cutoff]), [[], [], [0]])

    def test_width_and_informative_count_use_earlier_path_data_only(self):
        def run(date, rs):
            return Spell(date, date, date, date, rs)

        # Here changes in the second and third spells are deliberately evaluated on opposite
        # sides of the risk gate on different paths. Only actual prior selections count.
        folds = [
            run("2001-01-01", (issue("2001-01-01"),)),
            run(OMIT, (issue(OMIT),)),
            run("2008-05-01", (issue("2008-05-01", 1),)),
            run("2010-05-01", ()),
        ]
        raw = {
            "2001-01-01": np.array([0.39, 0.50, 0.49]),
            OMIT: np.array([0.50, 0.50, 0.39]),
            "2008-05-01": np.array([0.5, 0.39, 0.50]),
        }
        choose = lambda rs: _select(rs, _eligible_indices(rs), 3, raw.__getitem__)[:4]
        a, ar, b, br = choose(folds)
        wide = CHOICES.index("wide")
        np.testing.assert_equal(a[0], 0)
        np.testing.assert_equal(a[1], [0, wide, wide])
        np.testing.assert_equal(a[2], [wide, wide, wide])
        np.testing.assert_equal(ar[2], [0, wide, wide])
        np.testing.assert_equal(b[2], [0, wide, 0])
        np.testing.assert_equal(br[2], [0, 0, 0])
        changed = folds.copy()
        changed[2] = run("2008-05-01", (issue("2008-05-01", 0),))
        for original, mutated in zip((a, ar, b, br), choose(changed)):
            np.testing.assert_equal(original[:3], mutated[:3])

    def test_observed_window_losses_and_one_lock_for_entire_spell(self):
        t = self.trial
        self.assertEqual([r["date"] for r in self.months], [r["date"] for r in t["months"]])
        self.assertEqual([r["date"] for r in self.folds], [r["start"] for r in t["folds"]])
        for f in t["folds"]:
            rows = [r for r in t["months"] if r["spellStart"] == f["start"]]
            self.assertTrue(
                all(r["chosen"] == f["chosen"] and r["confirmedChosen"] == f["confirmedChosen"] for r in rows)
            )
            self.assertEqual(len(rows), f["scoredMonths"])
            if f["trainingMonths"]:
                self.assertLess(f["lastTrainingKnown"], f["start"])
            if f["informativeSpells"] < 2:
                self.assertEqual(f["confirmedChosen"], "hard")
        for k, summary in t["observed"].items():
            sample = [
                r
                for r in t["months"]
                if k == "all"
                or (
                    r["recent"]
                    if k == "rolling120"
                    else not r["recent"] and (k == "earlier" or r["date"] != OMIT)
                )
            ]
            for method in ("walk", "confirmed", "hard", "horizon", "refit", "confirmedRefit"):
                score = sum((r[method + "Probability"] - r["target"]) ** 2 for r in sample) / len(sample)
                self.assertAlmostEqual(score, summary[method + "Brier"])
            self.assertEqual(sum(r["walkAlert"] for r in sample if not r["target"]), summary["walkQuiet"])
        episode = next(e for e in self.parent["episodes"] if e["onsetDate"] == "2001-04-01")
        may = next(r for r in self.parent["months"] if r["date"] == "2000-05-01")
        self.assertEqual(t["warning"]["may2000Alert"], may["majorityAlert"])
        self.assertEqual(t["warning"]["levelLead2001"], episode["observedLevelLead"])
        self.assertEqual(t["warning"]["walkLead2001"], episode["observedMajorityLead"])

    def test_both_downloaded_batches_reconstruct_joint_gates_and_ceiling(self):
        for batch in ["primary", "replication"]:
            res = self.trial[batch]
            paths = [r for r in self.draws if r["batch"] == batch]
            self.assertEqual(len(paths), res["n"])
            passes = {
                m: 0 for m in ["joint", "refitJoint", "confirmedJoint", "confirmedRefitJoint", "horizonJoint"]
            }
            for i, r in enumerate(paths, 1):
                self.assertEqual((int(r["seed"]), int(r["draw"])), (res["seed"], i))
                lead = (
                    int(r["mayAlert"])
                    and int(r["walkLead2001"]) >= 11
                    and int(r["walkLead2001"]) > int(r["levelLead2001"])
                )
                quiet = all(
                    int(r[k + "WalkQuiet"])
                    <= min(int(r[k + "LevelQuiet"]), self.trial["observed"][w]["levelQuiet"])
                    for k, w in [("all", "all"), ("recent", "rolling120")]
                )
                ceiling = bool(lead and quiet)
                self.assertEqual(ceiling, bool(int(r["ceiling"])))
                for m, flag in zip(("Walk", "Refit", "Confirmed", "ConfirmedRefit", "Horizon"), passes):

                    def read(k, ref):
                        hard = float(r[k + m + "VsHard"])
                        return hard if ref == "Hard" else hard + float(r[k + "HardVs" + ref])

                    pair = all(read(k, ref) < 0 for k in ["all", "recent"] for ref in ["Majority", "Hard"])
                    strict = (
                        ceiling
                        and pair
                        and all(read(k, "Fixed") <= 0 for k in ["all", "recent"])
                        and read("earlier", "Majority") <= 0
                        and read("exMay", "Majority") <= 0
                        and read("exMay", "Hard") <= 0
                    )
                    self.assertEqual(strict, bool(int(r[flag])))
                    passes[flag] += strict
            for m, n in passes.items():
                self.assertEqual(n, res["gates"][m]["passed"])
            for counts in res["selectionCounts"].values():
                self.assertEqual(sum(counts.values()), res["n"])
            self.assertEqual(
                res["ceilingShortfall"], max(0, res["requiredPasses"] - res["gates"]["ceiling"]["passed"])
            )


if __name__ == "__main__":
    unittest.main()
