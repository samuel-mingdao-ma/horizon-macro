"""Regression tests for the one-healthy-side study, its donor masks, and joint gates."""

import csv
import json
from pathlib import Path
import tempfile
import unittest

import numpy as np

from one_side_health import _extend, _group, build_one_side_health
from path_calibration import prepare_calibration
from subthreshold_health import Schedule


class OneSideRules(unittest.TestCase):
    def test_both_levels_must_be_observed_and_quartile_is_inclusive(self):
        for jobs, credit, group in [
            (.25, .26, "employmentOnly"), (.3, .25, "creditOnly"),
            (0., .25, "both"), (.251, .251, "neither"), (None, 0., "missing"),
        ]:
            self.assertEqual(_group(dict(effectiveClaimsRank=jobs, effectiveCreditRank=credit)), group)

    def test_half_pilot_preserves_lower_price_and_requires_the_correct_path_votes(self):
        # Five paths: no vote, one vote, 1/2 positive, 2/3 positive, 3/3 positive.
        ballots = np.array([[0,1,1,1,0], [0,0,1,2,3], [0,0,0,0,0], [0,0,0,0,0]])
        old = Schedule(np.array([0., 0., 0., 0., .07]), np.zeros(5, bool), True)
        policy = dict(t=dict(oneSideEligible=True, oneSideRelativeCut=.02))
        new = _extend({"t": old}, policy, {"t":0}, [ballots])["t"]
        paths = np.arange(5)
        p = np.array([.2, .2, .2, .4, .6])
        np.testing.assert_allclose(new.price(p, paths), [.2, .198, .2, .392, .558])
        np.testing.assert_array_equal(new.dynamic, [False, True, False, True, True])
        policy['t']['oneSideEligible'] = False
        self.assertIs(_extend({"t": old}, policy, {"t":0}, [ballots])["t"], old)


class OneSideReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        base = json.loads((root / "data/snapshot.json").read_bytes())
        cls.parent = dict(base["proxyHealthTrial"])
        for name, size in [("primary", 43), ("replication", 37)]:
            cls.parent[name] = dict(cls.parent[name], n=size, requiredPasses=int(np.ceil(size*.2909)))
        args = [base[key] for key in ("expansionTrial", "momentumTrial", "curveLegsTrial", "permitTaperTrial")]
        calibration = prepare_calibration(root=root, as_of=base["meta"]["generatedAt"])
        with tempfile.TemporaryDirectory() as out:
            monthly, draws = (Path(out) / name for name in ("months.csv", "paths.csv"))
            cls.trial = build_one_side_health(*args, cls.parent, calibration, csv_path=monthly, draw_csv_path=draws)
            with monthly.open() as f:
                assert next(csv.reader(f))[0] == "date"
                cls.export_n = sum(1 for _ in f)
            with draws.open() as f:
                cls.draws = list(csv.DictReader(f))

    def test_frozen_contracts_and_prices(self):
        old, new = self.parent, self.trial
        self.assertEqual(new["spec"]["heldOutStarts"], old["spec"]["heldOutStarts"])
        self.assertEqual(new["spec"]["omittedIssue"], "2006-05-01")
        self.assertEqual(new["spec"]["oneSideWeight"], .5)
        self.assertEqual(self.export_n, len(new["months"]))
        for r, prev in zip([*new["months"], new["latest"]], [*old["months"], old["latest"]], strict=True):
            self.assertEqual(r["priorProbability"], prev["probability"])
            self.assertEqual(r["priorAlert"], prev["alert"])
            for field in ("effectiveClaimsRank", "effectiveCreditRank", "votesByWidth", "eligible", "excluded",
                          "informativeSpells", "positiveDonors", "target"):
                self.assertEqual(r.get(field), prev.get(field))
            one = r["healthGroup"] in ("creditOnly","employmentOnly")
            direction = r["otherDirection"]
            eligible = bool(one and direction is not None and direction <= 0 and prev["eligible"])
            supported = eligible and (prev["informativeSpells"] == 1 or prev["multiSupported"])
            self.assertEqual(r["oneSideEligible"], eligible)
            self.assertEqual(r["oneSideSupported"], supported)
            if one and direction is not None:
                self.assertLess(r["otherDirectionVintage"], r.get("date") or r["issueDate"])
                self.assertEqual(r["otherDirectionFeatureDate"], r["featureDate"])
            self.assertAlmostEqual(r["oneSideRelativeCut"], .5*prev["pilotRelativeCut"] if eligible else 0.0)
            raw, p = prev["rawProbability"], prev["probability"]
            if p is None:
                self.assertIsNone(r["probability"])
                self.assertIsNone(r["alert"])
            else:
                expected = min(p, raw*(1-.5*prev["pilotRelativeCut"]*min(raw/.4,1))) if supported else p
                self.assertAlmostEqual(r["probability"], expected, places=10)
                self.assertEqual(r["oneSideApplied"], expected < p-1e-12)
                for lag in (1,3):
                    before = r[f"lag{lag}Probability"]
                    if before is not None:
                        self.assertAlmostEqual(r[f"change{lag}m"], r["probability"]-before, places=10)

    def test_group_rates_and_observed_windows_match_individual_outcomes(self):
        t = self.trial
        kept = [r for r in t["months"] if not r["excluded"]]
        for k, g in t["diagnosis"]["groups"].items():
            rows = [r for r in kept if r["spellStart"] and r["healthGroup"] == k]
            self.assertEqual(g["n"], len(rows))
            self.assertEqual(g["positiveN"], sum(r["target"] for r in rows))
            self.assertEqual(g["rate"], g["positiveN"]/len(rows) if rows else None)
            self.assertEqual(g["changed"], sum(r["oneSideApplied"] for r in rows))
        for label, population in [("observed", kept), ("inclusive", t["months"])]:
            for w, score in t[label].items():
                rows = [r for r in population if (w == "all" or r["recent"] == (w == "rolling120"))
                        and (w != "earlierWithoutMay2006" or r["date"] != "2006-05-01")]
                self.assertEqual(score["n"], len(rows))
                self.assertEqual(score["quiet"], sum(r["alert"] and not r["target"] for r in rows))
                self.assertEqual(score["levelQuiet"], sum(r["levelAlert"] and not r["target"] for r in rows))
                for measure, field in [("probabilityBrier","probability"), ("priorBrier","priorProbability"),
                                       ("hardBrier","hardProbability")]:
                    self.assertAlmostEqual(score[measure], np.mean([(r[field]-r["target"])**2 for r in rows]))
        c = t["concentration"]
        if c["spellStart"]:
            keep_without = [r for r in kept if r["spellStart"] != c["spellStart"]]
            self.assertEqual(c["withoutSpell"]["all"]["n"], len(keep_without))
            self.assertAlmostEqual(c["withoutSpell"]["all"]["probabilityBrier"],
                                   np.mean([(r["probability"]-r["target"])**2 for r in keep_without]))

    def test_joint_draw_rows_reproduce_all_constraints(self):
        for name in ("primary", "replication"):
            bank = self.trial[name]
            rows = [r for r in self.draws if r["batch"] == name]
            self.assertEqual(len(rows), bank["n"])
            for r in rows:
                better = all(float(r[w+'VsFixed']) <= 0 and float(r[w+'VsHard']) < 0 and
                             float(r[w+'VsMajority']) < 0 for w in ("all","rolling120"))
                early = all(float(r[w+base]) <= 0 for w in ("earlier","earlierWithoutMay2006")
                            for base in ("VsHard","VsMajority"))
                lead = int(r["mayAlert"]) and int(r["lead2001"]) >= 11 and int(r["lead2001"]) > int(r["levelLead2001"])
                quiet = all(int(r[k]) <= int(r[k+'Cap']) for k in ("allQuiet", "recentQuiet", "inclusiveAllQuiet", "inclusiveRecentQuiet"))
                self.assertEqual(int(r["joint"]), int(bool(better and early and lead and quiet)))
            for key, gate in bank["gates"].items():
                self.assertEqual(gate["passed"], sum(int(r[key]) for r in rows))


if __name__ == "__main__":
    unittest.main()
