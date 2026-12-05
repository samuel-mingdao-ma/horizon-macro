"""Tests for continuous deterioration discounts and refitting the five-spell control."""

import csv
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

from low_risk_mild import SPEC as PRIOR
from mild_taper import SPEC, _factor, _taper_schedules, build_mild_taper
from path_calibration import prepare_calibration
from subthreshold_health import Schedule


class TaperSchedule(unittest.TestCase):
    def test_factor_is_continuous_decreasing_and_requires_positive_deterioration(self):
        self.assertIsNone(_factor(None))
        self.assertIsNone(_factor(0))
        self.assertIsNone(_factor(-.25))
        self.assertEqual(_factor(.25), 1.)
        self.assertEqual(_factor(.5), 1.)
        self.assertAlmostEqual(_factor(.5+1e-12), 1., places=10)
        self.assertEqual(_factor(1.), .25)
        self.assertEqual(_factor(2.), .0625)

    def test_raw_ceiling_and_donor_gate_bind_separately_on_nested_paths(self):
        ballots = np.array([[0,1,0,0],[0,0,1,2],[0,0,0,0],[0,0,0,0]])
        old = Schedule(np.zeros(4),np.zeros(4,bool),True)
        policy = {"t": dict(oneSideEligible=False, taperEligible=True, taperRelativeCut=.01*_factor(1.0))}
        candidate = _taper_schedules({"t":old},policy,{"t":0},[ballots])["t"]
        p = np.tile([.299,.30,.301],4)
        ids = np.repeat(np.arange(4),3)
        expected = p.copy()
        expected[[3,6,9]] -= .0025*.299**2/.4
        np.testing.assert_allclose(candidate.price(p,ids),expected,atol=1e-15,rtol=0)


class MatchedReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        snap = json.loads((root/"data/snapshot.json").read_bytes())
        cls.parent = dict(snap["lowRiskMildTrial"])
        for batch, n in (("primary",31),("replication",23)):
            cls.parent[batch] = dict(cls.parent[batch], n=n,requiredPasses=int(np.ceil(n*.2909)))
        cls.args = [snap[k] for k in ("expansionTrial","momentumTrial","curveLegsTrial","permitTaperTrial")]
        cls.args += [cls.parent, prepare_calibration(root=root,as_of=snap["meta"]["generatedAt"])]
        cls.folds = {r["start"]: r for r in snap["spellWalkTrial"]["folds"]}
        with tempfile.TemporaryDirectory() as tmp:
            months, draws = (Path(tmp)/k for k in ("months.csv","draws.csv"))
            cls.trial = build_mild_taper(*cls.args,csv_path=months,draw_csv_path=draws)
            with months.open() as f:
                cls.months = list(csv.DictReader(f))
            with draws.open() as f:
                cls.draws = list(csv.DictReader(f))

    def test_restoring_original_exclusions_recovers_matched_archived_control(self):
        with patch.dict(SPEC, heldOutStarts=PRIOR["heldOutStarts"]):
            result = build_mild_taper(*self.args)
        rows = [*result["months"],result["latest"]]
        old_rows = [*self.parent["months"],self.parent["latest"]]
        for r, old in zip(rows,old_rows,strict=True):
            for k in ("claimsRank","creditRank","effectiveClaimsRank","effectiveCreditRank","mildZ","mildScale"):
                if old[k] is None:
                    self.assertIsNone(r[k])
                else:
                    self.assertAlmostEqual(r[k],old[k],places=11)
            for k in ("eligible","excluded","votesByWidth","oneSideApplied","mildApplied","lowRiskMildApplied"):
                self.assertEqual(r[k],old[k])
            for fresh, archived in (("priorProbability","probability"),("priorSupportYes","candidateSupportYes"),
                                    ("priorAlert","alert"),("priorLag1Probability","lag1Probability"),
                                    ("priorLag3Probability","lag3Probability")):
                if old[archived] is None:
                    self.assertIsNone(r[fresh])
                else:
                    self.assertAlmostEqual(r[fresh],old[archived],places=11)

    def test_each_vote_uses_an_earlier_certified_allowed_contraction(self):
        held = set(self.trial["spec"]["heldOutStarts"])
        self.assertEqual(held,set(PRIOR["heldOutStarts"])|{"2017-06-01"})
        winners = {}
        for start in self.folds.keys()-held:
            loss = np.zeros(4)
            informative = False
            for row in self.trial["months"]:
                if row["spellStart"] != start or row["date"] == SPEC["omittedIssue"] or not row["eligible"]:
                    continue
                p, y = row["rawProbability"],row["target"]
                amp = .25*p if p>=.4 else max(p-.3,0)
                widths = np.array([0.,2.5,5.,10.])
                prob = p-amp*widths/(widths+abs(row["permitGrowth6"]))
                informative |= bool((prob!=p).any())
                loss += (prob-p)*(prob+p-2*y)
            if informative:
                winners[start] = int(loss.argmin())
        for row in [*self.trial["months"],self.trial["latest"]]:
            start = row["spellStart"]
            picks = [v for d,v in winners.items() if start and d<start and
                     self.folds[d]["knownFrom"] and self.folds[d]["knownFrom"]<start]
            self.assertEqual(list(row["votesByWidth"].values()),np.bincount(picks,minlength=4).tolist())
            self.assertEqual(row["excluded"], start in held)

    def test_cohort_and_public_monthly_prices_rebuild_from_evidence(self):
        d = self.trial["diagnosis"]
        expected_single, expected_over, expected_changed = [], [], []
        self.assertEqual([r["date"] for r in self.months],[r["date"] for r in self.trial["months"]])
        for r in self.trial["months"]:
            raw = r["rawProbability"]
            low = round(raw*1e12)<3e11
            self.assertEqual(low,r["belowRawWarning"])
            single = r["healthGroup"] in ("employmentOnly","creditOnly")
            belongs = bool(r["spellStart"] and not r["excluded"] and single and low)
            if belongs:
                expected_single.append(r["date"])
                if r["mildZ"] is not None and r["mildZ"]>.5:
                    expected_over.append(r["date"])
            self.assertEqual(r["taperFactor"], _factor(r["mildZ"]))
            supported = single and r["taperFactor"] is not None and r["eligible"] and (
                r["informativeSpells"]==1 or r["multiSupported"])
            self.assertEqual(r["taperSupported"],supported)
            p = r["priorProbability"]
            if low and supported:
                cut = .25*r["pilotRelativeCut"]*r["taperFactor"]
                p = min(p,raw-raw**2*cut/.40)
            self.assertAlmostEqual(r["probability"],p,places=12)
            if r["probability"]<r["priorProbability"]-1e-12 and not r["excluded"]:
                expected_changed.append(r["date"])
        self.assertEqual(d["lowRiskSingleDates"],expected_single)
        self.assertEqual(d["overHalfDates"],expected_over)
        self.assertEqual(d["changedDates"],expected_changed)

    def test_path_joint_and_scoring_remain_matched_after_fifth_omission(self):
        for batch in ("primary","replication"):
            draws = [r for r in self.draws if r["batch"]==batch]
            result = self.trial[batch]
            for r in draws:
                signed = ("VsHard","VsMajority")
                strict = all(float(r[w+s])<0 for w in ("all","rolling120") for s in signed)
                fixed = all(float(r[w+"VsFixed"])<=0 for w in ("all","rolling120"))
                early = all(float(r[w+s])<=0 for w in ("earlier","earlierWithoutMay2006") for s in signed)
                lead = int(r["mayAlert"]) and int(r["lead2001"])>=11 and int(r["lead2001"])>int(r["levelLead2001"])
                quiet = all(int(r[k])<=int(r[k+"Cap"]) for k in ("allQuiet","recentQuiet","inclusiveAllQuiet","inclusiveRecentQuiet"))
                self.assertEqual(int(r["joint"]), int(bool(strict and fixed and early and lead and quiet)))
            self.assertEqual(len(draws),result["n"])
            for k,v in result["gates"].items():
                self.assertEqual(sum(int(r[k]) for r in draws),v["passed"])


if __name__ == "__main__":
    unittest.main()
