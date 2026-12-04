"""Verify the single-contraction pilot and its comparison with the hard permit screen."""

import csv
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from cycle_holdout import _cuts, _forecast, _locks, _votes
from one_donor import HELD, _single_cut, build_one_donor
from path_calibration import prepare_calibration
from risk_ramp import _ramp
from spell_walk_trial import OMIT, Spell, _eligible_indices


def signal(date, target=0):
    return dict(date=date, target=target, permitGrowth6=-2.5, contractionMonths=1, observedSignals=3, votes=1)


class SingleDonorPricing(unittest.TestCase):
    def test_count_is_path_specific_and_sole_winner_does_not_set_size(self):
        # Five draws carry no evidence, a hard vote, a wide vote, two votes, and three votes.
        votes = np.array([[0, 1, 0, 0, 2], [0, 0, 0, 1, 0], [0, 0, 0, 0, 1], [0, 0, 1, 1, 0]])
        cuts = _cuts(signal("2010-01-01"), True)
        expected = [0, 0.03125, 0.03125, (cuts[1] + cuts[3]) / 2, cuts[2] / 3]
        np.testing.assert_allclose(_single_cut(cuts, votes), expected)

    def test_only_eligible_contracting_months_can_receive_the_pilot(self):
        row = signal("2010-01-01")
        lock = [np.array([[0], [0], [0], [1]])]
        for p, expected in ((0.29, 0.29), (0.30, 0.30), (0.35, 0.34375), (0.40, 0.3875), (0.45, 0.4359375)):
            price = np.array([p])
            self.assertAlmostEqual(_forecast(price, row, 0, lock, True, _ramp, _single_cut)[0], expected)
        raw = np.array([0.36])
        for changes in (dict(observedSignals=2), dict(votes=2), dict(permitGrowth6=None)):
            np.testing.assert_array_equal(
                _forecast(raw, dict(row, **changes), 0, lock, True, _ramp, _single_cut), raw
            )
        # Ordinary non-contraction hard pricing still uses the original 40% boundary.
        outside = dict(row, permitGrowth6=1.0, contractionMonths=0)
        for p, expected in ((0.36, 0.36), (0.48, 0.36)):
            self.assertAlmostEqual(
                _forecast(np.array([p]), outside, None, lock, True, _ramp, _single_cut)[0], expected
            )

    def test_single_vote_must_come_from_certified_non_withheld_evidence(self):
        dates = ["1995-02-01", OMIT, *HELD, "2028-05-01", "2030-01-01"]
        rows = [signal(d) for d in dates]
        spells = [Spell(d, d, d, d, (row,)) for d, row in zip(dates, rows, strict=True)]
        # The 2028 contraction has an outcome in the eventual archive, still unpublished at the 2030 lock.
        spells[-2].known_from = "2030-02-01"
        # No price is even supplied for the issue excluded from donor fitting.
        prices = {d: np.array([0.35, 0.28]) for d in dates if d != OMIT}
        votes = _votes(spells, prices, True, 2, _ramp)
        counts = _locks(_eligible_indices(spells), votes, {i for i, d in enumerate(dates) if d in HELD})
        self.assertFalse(votes[1].any())
        np.testing.assert_array_equal(counts[-1].sum(axis=0), [1, 0])
        np.testing.assert_allclose(
            _forecast(prices[dates[-1]], rows[-1], len(spells) - 1, counts, True, _ramp, _single_cut),
            [0.34375, 0.28],
        )


class SingleDonorReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        snapshot = json.loads((root / "data/snapshot.json").read_bytes())
        parent = dict(snapshot["riskRampTrial"])
        for name, n in (("primary", 41), ("replication", 27)):
            parent[name] = {**parent[name], "n": n, "requiredPasses": int(np.ceil(0.2909 * n))}
        calibration = prepare_calibration(root=root, as_of=snapshot["meta"]["generatedAt"])
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / "draws.csv"
            cls.trial = build_one_donor(
                snapshot["expansionTrial"],
                snapshot["momentumTrial"],
                snapshot["curveLegsTrial"],
                snapshot["permitTaperTrial"],
                parent,
                calibration,
                draw_csv_path=out,
            )
            with out.open() as handle:
                cls.draws = list(csv.DictReader(handle))

    def test_issue_prices_and_all_held_window_scores_from_the_monthly_record(self):
        months = self.trial["months"]
        for r in months:
            self.assertEqual(r["excluded"], r["spellStart"] in HELD)
            self.assertAlmostEqual(
                r["lossChangeVsHard"],
                (r["probability"] - r["target"]) ** 2 - (r["hardProbability"] - r["target"]) ** 2,
            )
            if r["informativeSpells"] != 1:
                self.assertEqual(r["probability"], r["priorProbability"])
                self.assertIsNone(r["singleDonorStart"])
                continue
            self.assertLess(r["singleDonorKnownFrom"], r["spellStart"])
            self.assertNotIn(r["singleDonorStart"], HELD)
            raw = r["rawProbability"]
            depth = -r["permitGrowth6"]
            if r["eligible"]:
                c = 0.0625 * 2.5 / (2.5 + depth)
                expected = raw - c * (raw if raw >= 0.4 else 0.4 * np.clip((raw - 0.3) / 0.1, 0, 1))
            else:
                expected = r["hardProbability"]
            self.assertAlmostEqual(r["probability"], expected)
        kept = [r for r in months if not r["excluded"]]
        for k, sample in (
            ("all", kept),
            ("rolling120", [r for r in kept if r["recent"]]),
            ("earlier", [r for r in kept if not r["recent"]]),
            ("earlierWithoutMay2006", [r for r in kept if not r["recent"] and r["date"] != OMIT]),
        ):
            scores = self.trial["observed"][k]
            self.assertEqual(scores["n"], len(sample))
            self.assertEqual(scores["quiet"], sum(r["alert"] for r in sample if not r["target"]))
            self.assertEqual(scores["levelQuiet"], sum(r["levelAlert"] for r in sample if not r["target"]))
            for column, name in (
                ("probability", "probabilityBrier"),
                ("hardProbability", "hardBrier"),
                ("priorProbability", "priorBrier"),
            ):
                self.assertAlmostEqual(
                    scores[name], np.mean([(r[column] - r["target"]) ** 2 for r in sample])
                )

    def test_each_draw_must_pass_all_original_caps_and_score_windows(self):
        for bank in ("primary", "replication"):
            rows = [r for r in self.draws if r["batch"] == bank]
            count = 0
            for r in rows:
                strict = all(
                    float(r[w + "VsFixed"]) <= 0
                    and float(r[w + "VsHard"]) < 0
                    and float(r[w + "VsMajority"]) < 0
                    for w in ("all", "rolling120")
                )
                earlier = all(
                    float(r[w + c]) <= 0
                    for w in ("earlier", "earlierWithoutMay2006")
                    for c in ("VsHard", "VsMajority")
                )
                quiet = all(
                    int(r[c]) <= int(r[c + "Cap"])
                    for c in ("allQuiet", "recentQuiet", "inclusiveAllQuiet", "inclusiveRecentQuiet")
                )
                lead = (
                    int(r["mayAlert"])
                    and int(r["lead2001"]) >= 11
                    and int(r["lead2001"]) > int(r["levelLead2001"])
                )
                passed = bool(strict and earlier and quiet and lead)
                self.assertEqual(int(r["joint"]), int(passed))
                count += passed
            self.assertEqual(self.trial[bank]["gates"]["joint"]["passed"], count)
            self.assertEqual(len(rows), self.trial[bank]["n"])


if __name__ == "__main__":
    unittest.main()
