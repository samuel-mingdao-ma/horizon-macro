"""Protect the chronological score baseline, monthly attribution, and paired alarm gates."""

import csv
import json
from pathlib import Path
import tempfile
import unittest

import numpy as np

from band_confirmation import RULES, _macro_support, _one_issue, _warning, build_band_confirmation
from path_calibration import prepare_calibration
from spell_walk_trial import build_spell_walk_trial


class BandBoundaries(unittest.TestCase):
    def test_only_majority_alerts_inside_the_issued_band_require_evidence(self):
        probability = np.array([0.285, 0.299, 0.30, 0.315, 0.32, 0.325, 0.36, 0.30])
        old = np.array([True] * 7 + [False])
        losing = _warning(old, probability, "primary", False)
        np.testing.assert_array_equal(losing, [True, True, False, False, True, True, True, False])
        np.testing.assert_array_equal(_warning(old, probability, "primary", True), old)
        np.testing.assert_array_equal(
            _warning(old, probability, "symmetric", False),
            [False, False, False, False, True, True, True, False],
        )
        self.assertTrue(_macro_support(dict(votes=2, observedSignals=3)))
        self.assertFalse(_macro_support(dict(votes=1, observedSignals=3)))
        self.assertFalse(_macro_support(dict(votes=2, observedSignals=2)))
        # Serializing the forecast within half of the last published decimal does not change a boundary decision.
        np.testing.assert_array_equal(
            _warning(np.ones(2, bool), np.array([0.30 - 1e-13, 0.32 - 1e-13]), "primary", False),
            [False, True],
        )

    def test_month_rescues_require_both_caps_and_can_overlap(self):
        base = np.array([True, True, True, False, True])
        keep = np.array([False, True, False, False, False])
        full = np.array([4, 4, 5, 4, 3])
        recent = np.array([2, 2, 3, 2, 2])
        caps = (np.full(5, 3), np.full(5, 2))
        quiet = (full <= 3) & (recent <= 2)
        lead_score = np.array([True, False, True, True, True])
        r = dict(target=0, baseAlert=False, levelAlert=False, recent=True)
        s = _one_issue(r, base, keep, base, base, full, recent, caps, quiet, lead_score)
        self.assertEqual((s["quietCapRescues"], s["jointRescues"], s["actionableRescues"]), (2, 1, 1))
        self.assertEqual(s["unexpectedAlerts"], 4)
        self.assertEqual(s["unexpectedRescues"], 2)
        self.assertEqual(
            _one_issue({**r, "target": 1}, base, keep, base, base, full, recent, caps, quiet, lead_score)[
                "quietCapRescues"
            ],
            0,
        )


class BandReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        s = json.loads((root / "data/snapshot.json").read_bytes())
        calibration = prepare_calibration(root=root, as_of=s["meta"]["generatedAt"])
        inputs = [s[k] for k in ["expansionTrial", "momentumTrial", "curveLegsTrial", "permitTaperTrial"]]
        cls.parent = build_spell_walk_trial(*inputs, calibration, draws=96, replication_draws=73)
        with tempfile.TemporaryDirectory() as folder:
            monthly, draws = (Path(folder) / s for s in ["monthly.csv", "draws.csv"])
            cls.trial = build_band_confirmation(
                *inputs, cls.parent, calibration, csv_path=monthly, draw_csv_path=draws
            )
            with draws.open() as f:
                cls.draws = list(csv.DictReader(f))
            with monthly.open() as f:
                cls.months = list(csv.DictReader(f))

    def test_unchanged_probabilities_historical_windows_and_live_reading(self):
        trial, parent = self.trial, self.parent
        self.assertEqual(trial["latest"]["probability"], parent["latest"]["confirmedProbability"])
        for row, p, download in zip(trial["months"], parent["months"], self.months, strict=True):
            self.assertEqual(row["date"], download["date"])
            self.assertEqual(row["probability"], p["confirmedProbability"])
            self.assertEqual(row["baseAlert"], p["walkAlert"])
            self.assertEqual(row["featureDate"] < row["date"], True)
            supported = (
                row["observedSignals"] == 3
                and sum(row[k] is True for k in ("claimsRising", "creditTightening", "permitsSlowing")) >= 2
            )
            self.assertEqual(row["primaryAlert"], row["baseAlert"] and (not row["inBand"] or supported))
        for k, obs in trial["observed"].items():
            self.assertEqual(obs["probabilityBrier"], parent["observed"][k]["confirmedBrier"])
            self.assertEqual(obs["refitBrier"], parent["observed"][k]["confirmedRefitBrier"])
            self.assertLessEqual(obs["primaryQuiet"], obs["baseQuiet"])
            self.assertLessEqual(obs["primaryHits"], obs["baseHits"])

    def test_reconstruct_joint_and_attribution_on_each_independent_bank(self):
        for batch in ("primary", "replication"):
            b = self.trial[batch]
            draws = [r for r in self.draws if r["batch"] == batch]
            self.assertEqual([int(r["draw"]) for r in draws], list(range(1, b["n"] + 1)))
            flags = lambda name: np.array([int(r[name]) for r in draws])
            for name in RULES:
                result = b["rules"][name]
                lead = (
                    (flags(name + "MayAlert") == 1)
                    & (flags(name + "Lead2001") >= 11)
                    & (flags(name + "Lead2001") > flags("levelLead2001"))
                )
                quiet = (flags(name + "AllQuiet") <= flags("allQuietCap")) & (
                    flags(name + "RecentQuiet") <= flags("recentQuietCap")
                )
                joint = lead & quiet & (flags("scoreOnly") == 1)
                np.testing.assert_array_equal(joint, flags(name + "Joint"))
                for field, mask in [
                    ("lead", lead),
                    ("quiet", quiet),
                    ("ceiling", lead & quiet),
                    ("joint", joint),
                ]:
                    self.assertEqual(result["gates"][field]["passed"], mask.sum())
                self.assertEqual(result["gates"]["refitJoint"]["passed"], flags(name + "RefitJoint").sum())
                expected_gain = np.sum(joint & (flags("baseJoint") == 0))
                self.assertEqual(result["pairedVsBase"]["gained"], expected_gain)
                for e in result["episodes"]:
                    self.assertEqual(e["earlier"], 0)
                    self.assertEqual(e["equal"] + e["later"], b["n"])
            quiet_months = [r for r in self.trial["months"] if not r["target"]]
            ranked = sorted(quiet_months, key=lambda r: (-r[batch]["unexpectedAlerts"], r["date"]))
            self.assertEqual(b["concentration"]["dates"], [r["date"] for r in ranked[:2]])
            for field in ("onlyTopTwo", "excludingTopTwo"):
                self.assertEqual(b["concentration"][field]["passed"], flags(field + "Joint").sum())
            self.assertEqual(sum(r[batch]["baseAlerts"] for r in quiet_months), flags("baseAllQuiet").sum())
            self.assertEqual(
                sum(r[batch]["primaryAlerts"] for r in quiet_months), flags("primaryAllQuiet").sum()
            )
            self.assertEqual(
                sum(r[batch]["removed"] for r in quiet_months),
                (flags("baseAllQuiet") - flags("primaryAllQuiet")).sum(),
            )


if __name__ == "__main__":
    unittest.main()
