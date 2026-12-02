"""Walk-forward episode votes, the omitted training issue, and fully paired warning gates."""

import csv
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from band_confirmation import build_band_confirmation
from multi_spell import FIELDS, OMIT, _blend, _forecasts, _training, build_multi_spell
from path_calibration import prepare_calibration
from spell_walk_trial import Spell, _eligible_indices, build_spell_walk_trial


def row(date, y, growth=-3.2):
    return dict(
        date=date,
        target=y,
        permitGrowth6=growth,
        contractionMonths=1,
        observedSignals=3,
        votes=1,
        probability=0.45,
    )


class IndependentVotes(unittest.TestCase):
    def test_local_votes_equal_even_when_one_donor_has_many_more_months(self):
        good = Spell("1995-01-01", "1995-02-01", "1995-02-01", "1998-01-01", (row("1995-02-01", 0),))
        # The excluded row's outcome changes the inclusive selection, but not the primary vote.
        later = [row(OMIT, 0, -0.01), row("2007-01-01", 1, -9.9), row("2007-02-01", 1, -9.9)]
        bad = Spell("2006-01-01", "2007-02-01", "2007-02-01", "2010-01-01", tuple(later))
        unseen = Spell("2020-01-01", "2020-01-01", None, None, ())
        spells = [good, bad, unseen]

        # In path two the 1995 observation sits below the discount gate, leaving only one donor.
        def forecast(d):
            return np.array([0.45, 0.39 if d == "1995-02-01" else 0.45])

        locks, _, _ = _training(spells, _eligible_indices(spells), 2, forecast)
        votes, inclusive, pooled = locks[-1]
        np.testing.assert_array_equal(votes[:, 0], [1, 0, 0, 1])
        np.testing.assert_array_equal(votes[:, 1], [1, 0, 0, 0])
        self.assertFalse(np.array_equal(votes[:, 0], inclusive[:, 0]))
        self.assertEqual(pooled[1], 0)
        p = _forecasts(np.full(2, 0.45), row("2020-01-01", 0), locks[-1])[0]
        wide_cut = 0.25 * (1 - 3.2 / 10)
        np.testing.assert_allclose(p, [0.45 * (1 - wide_cut / 2), 0.45])
        # Replicating a losing donor's evidence does not increase that spell's vote weight.
        more_bad = Spell(bad.start, bad.end, bad.end, bad.known_from, tuple(later + later[1:] * 7))
        doubled, _, _ = _training([good, more_bad, unseen], _eligible_indices(spells), 2, forecast)
        np.testing.assert_array_equal(votes, doubled[-1][0])

    def test_missing_or_identical_candidate_probabilities_do_not_manufacture_a_gain(self):
        rates = np.array([0.25] * 4)
        votes = np.array([[0, 1, 2], [0, 0, 1], [0, 0, 0], [0, 0, 2]])
        raw = np.array([0.41, 0.42, 0.43])
        np.testing.assert_array_equal(_blend(raw, rates, votes), raw * 0.75)


class HeldOutReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        snapshot = json.loads((root / "data/snapshot.json").read_bytes())
        cal = prepare_calibration(root=root, as_of=snapshot["meta"]["generatedAt"])
        args = [
            snapshot[k] for k in ("expansionTrial", "momentumTrial", "curveLegsTrial", "permitTaperTrial")
        ]
        walk = build_spell_walk_trial(*args, cal, draws=41, replication_draws=29)
        cls.band = build_band_confirmation(*args, walk, cal)
        with tempfile.TemporaryDirectory() as td:
            p = Path(td)
            cls.trial = build_multi_spell(
                *args,
                cls.band,
                cal,
                csv_path=p / "months",
                fold_csv_path=p / "folds",
                draw_csv_path=p / "draws"
            )
            with (p / "draws").open() as f:
                cls.draws = list(csv.DictReader(f))
            with (p / "folds").open() as f:
                cls.folds = list(csv.DictReader(f))

    def test_each_origin_uses_only_certified_earlier_votes_and_an_omitted_refit(self):
        for f in self.trial["folds"]:
            self.assertEqual(f["informativeSpells"], sum(f["votes"].values()))
            for donor in f["contributors"]:
                self.assertLess(donor["knownFrom"], f["start"])
                votes = f["votes"]
                if donor["withoutMayChoice"] is not None:
                    self.assertGreater(votes[donor["withoutMayChoice"]], 0)
        for record in self.folds:
            if record["donorKnownFrom"]:
                self.assertLess(record["donorKnownFrom"], record["date"])
        self.assertEqual(self.trial["influence"]["date"], OMIT)
        for k, period in self.trial["observed"].items():
            rows = [
                r
                for r in self.trial["months"]
                if (k != "rolling120" or r["recent"])
                and (not k.startswith("earlier") or not r["recent"])
                and ("WithoutMay" not in k or r["date"] != OMIT)
            ]
            self.assertEqual(len(rows), period["n"])
            metrics = ("probabilityBrier", "majorityBrier", "hardBrier", "oldRefitBrier", "withMayBrier")
            for field, metric in zip(FIELDS, metrics, strict=True):
                self.assertAlmostEqual(
                    np.mean([(r[field] - r["target"]) ** 2 for r in rows]), period[metric]
                )
            self.assertEqual(sum(r["alert"] for r in rows if r["target"] == 0), period["quiet"])

    def test_reconstruct_primary_and_fully_omitted_joint_for_every_draw(self):
        for batch in ("primary", "replication"):
            gate = self.trial[batch]["gates"]
            s = [r for r in self.draws if r["batch"] == batch]
            self.assertEqual(len(s), self.trial[batch]["n"])
            old = self.band[batch]["rules"]["primary"]["gates"]["refitJoint"]
            self.assertEqual(gate["oldRefitJoint"], old)
            hits = omitted_hits = 0
            for r in s:

                def diff(k, comp):
                    return float(r[k + "Vs" + comp])

                def strictly_better(k):
                    return diff(k, "Hard") < 0 and diff(k, "Majority") < 0

                lead = (
                    int(r["mayAlert"])
                    and int(r["lead2001"]) >= 11
                    and int(r["lead2001"]) > int(r["levelLead2001"])
                )
                quiet = int(r["allQuiet"]) <= int(r["allQuietCap"]) and int(r["recentQuiet"]) <= int(
                    r["recentQuietCap"]
                )
                score = all(strictly_better(k) and diff(k, "Fixed") <= 0 for k in ("all", "rolling120"))
                score &= diff("earlier", "Majority") <= 0
                score &= max(diff("earlierWithoutMay2006", comp) for comp in ("Hard", "Majority")) <= 0
                self.assertEqual(int(r["scores"]), score)
                passes = lead and quiet and score
                full_out = (
                    passes
                    and strictly_better("allWithoutMay2006")
                    and diff("allWithoutMay2006", "Fixed") <= 0
                )
                self.assertEqual(int(r["joint"]), passes)
                self.assertEqual(int(r["fullyOmittedJoint"]), full_out)
                hits += passes
                omitted_hits += full_out
            self.assertEqual(hits, gate["joint"]["passed"])
            self.assertEqual(omitted_hits, gate["fullyOmittedJoint"]["passed"])


if __name__ == "__main__":
    unittest.main()
