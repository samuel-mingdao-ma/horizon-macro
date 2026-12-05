"""Regression checks for the weaker discount, historical comparison cohorts and common-path replay."""

import csv
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

from mild_health import _mild_schedules, build_mild_health
from path_calibration import prepare_calibration
from subthreshold_health import Schedule


class MildSchedule(unittest.TestCase):
    def test_point_and_path_masks_preserve_the_smaller_price_and_previous_branch(self):
        previous = Schedule(np.array([0., 0., 0., 0., .1]), np.zeros(5, bool), True)
        # zero / one / tied pair / 2 of 3 positive / 3 of 3 positive
        ballots = np.array([[0,1,1,1,0], [0,0,1,2,3], [0,0,0,0,0], [0,0,0,0,0]])
        raw = np.array([.2,.2,.2,.4,.6])
        ids = np.arange(5)
        for existing, mild, expected in (
            (False, True, [.2,.199,.2,.396,.54]),
            (True, False, [.2,.198,.2,.392,.54]),
            (False, False, [.2,.2,.2,.4,.54]),
        ):
            row = dict(oneSideEligible=existing, oneSideRelativeCut=.02, mildEligible=mild, mildRelativeCut=.01)
            book = _mild_schedules({"issue":previous},{"issue":row},{"issue":0},[ballots])
            np.testing.assert_allclose(book["issue"].price(raw,ids), expected)


class MildReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        s = json.loads((root / "data/snapshot.json").read_bytes())
        cls.parent = dict(s["oneSideHealthTrial"])
        for bank, n in (("primary",51),("replication",43)):
            cls.parent[bank] = dict(cls.parent[bank],n=n,requiredPasses=int(np.ceil(.2909*n)))
        cls.args = [s[k] for k in ("expansionTrial","momentumTrial","curveLegsTrial","permitTaperTrial")]
        cls.args.extend([cls.parent,prepare_calibration(root=root,as_of=s["meta"]["generatedAt"])])
        with tempfile.TemporaryDirectory() as out:
            monthly = Path(out) / "forecasts.csv"
            paths = Path(out) / "paths.csv"
            cls.trial = build_mild_health(*cls.args,csv_path=monthly,draw_csv_path=paths)
            with monthly.open() as stream:
                cls.months = list(csv.DictReader(stream))
            with paths.open() as stream:
                cls.paths = list(csv.DictReader(stream))

    def test_frozen_point_cutoff_preserves_dated_inputs_and_compares_to_v40(self):
        old, t = self.parent, self.trial
        self.assertEqual(t["spec"]["heldOutStarts"],old["spec"]["heldOutStarts"])
        self.assertEqual(t["spec"]["omittedIssue"],"2006-05-01")
        self.assertEqual((t["spec"]["mildThreshold"],t["spec"]["mildWeight"],t["spec"]["volatilityWindow"]),(.5,.25,60))
        self.assertEqual(len(self.months),len(t["months"]))
        for row, base in zip([*t["months"],t["latest"]],[*old["months"],old["latest"]],strict=True):
            for field in ("effectiveClaimsRank","effectiveCreditRank","healthGroup","otherDirection","otherSide",
                          "otherDirectionSource","otherDirectionVintage","eligible","excluded","oneSideApplied","votesByWidth"):
                self.assertEqual(row.get(field),base.get(field))
            change, scale = row["mildChange"],row["mildScale"]
            if row["mildZ"] is not None:
                self.assertEqual(row["mildReferenceN"],60)
                self.assertLess(row["mildReferenceEnd"],row["featureDate"])
                self.assertLess(row["mildVintage"],row.get("date") or row["issueDate"])
                self.assertGreater(scale,0)
                self.assertAlmostEqual(row["mildZ"],change/scale,places=10)
            mild = row["mildZ"] is not None and 0 < row["mildZ"] <= .5
            self.assertEqual(row["mildDeterioration"],mild)
            eligible = base["eligible"] and mild
            supported = eligible and (base["informativeSpells"]==1 or base["multiSupported"])
            cut = .25*base["pilotRelativeCut"] if eligible else 0.
            self.assertEqual((row["mildEligible"],row["mildSupported"]),(eligible,supported))
            self.assertAlmostEqual(row["mildRelativeCut"],cut)
            self.assertEqual(row["priorProbability"],base["probability"])
            self.assertEqual(row["priorAlert"],base["alert"])
            p,raw = base["probability"],base["rawProbability"]
            if p is None:
                self.assertIsNone(row["probability"])
            else:
                expected = min(p,raw*(1-cut*min(raw/.4,1))) if supported else p
                self.assertAlmostEqual(row["probability"],expected,places=10)
                self.assertEqual(row["mildApplied"],p-expected>1e-12)

    def test_comparable_groups_and_scores_reconstruct_from_separate_months(self):
        t = self.trial
        kept = [r for r in t["months"] if not r["excluded"]]
        comparable = [r for r in kept if r["spellStart"] and
                      r["healthGroup"] in ("employmentOnly","creditOnly") and r["otherDirection"]==1]
        for key,group in (("recentWorsening",[r for r in comparable if r["recent"]]),
                          ("preRecessionWorsening",[r for r in comparable if r["target"]])):
            summary = t["diagnosis"][key]
            self.assertEqual(summary["dates"],[r["date"] for r in group])
            self.assertEqual(summary["n"],len(group))
            z = [r["mildZ"] for r in group if r["mildZ"] is not None]
            self.assertEqual(summary["scaledN"],len(z))
            self.assertEqual(summary["medianZ"],float(np.median(z)) if z else None)
            self.assertEqual(summary["mildN"],sum(r["mildDeterioration"] for r in group))
            for series,stats in summary["bySeries"].items():
                local = [r for r in group if r["mildSeries"]==series]
                values = [r["mildChange"] for r in local if r["mildChange"] is not None]
                self.assertEqual(stats["n"],len(local))
                self.assertEqual(stats["medianChange"],float(np.median(values)) if values else None)
        for k,r in t["observed"].items():
            rows = [v for v in kept if (k=="all" or (k=="rolling120")==v["recent"])
                    and (k!="earlierWithoutMay2006" or v["date"]!="2006-05-01")]
            self.assertEqual(r["n"],len(rows))
            self.assertEqual(r["quiet"],sum(v["alert"] and not v["target"] for v in rows))
            self.assertAlmostEqual(r["probabilityBrier"],np.mean([(v["probability"]-v["target"])**2 for v in rows]))

    def test_absent_scale_recovers_v40_point_lag_and_matched_path_alerts(self):
        def absent(rows, omitted, **kwargs):
            empty = dict(mildChange=None,mildScale=None,mildZ=None,mildReferenceN=0,
                         mildReferenceStart=None,mildReferenceEnd=None,mildDeterioration=False,
                         mildSource=None,mildVintage=None)
            return {r.get("date") or r["issueDate"]: empty for r in rows}
        with patch("mild_health.load_mild_evidence",side_effect=absent):
            t = build_mild_health(*self.args)
        original = [*self.parent["months"],self.parent["latest"]]
        for row, base in zip([*t["months"],t["latest"]],original,strict=True):
            self.assertEqual(row["probability"],base["probability"])
            for key in ("alert","candidateSupportYes","candidateLevelAlert","candidatePointAlert"):
                self.assertEqual(row[key],base[key])
            for key in ("lag1Probability","lag3Probability","change1m","change3m"):
                if base[key] is None:
                    self.assertIsNone(row[key])
                else:
                    self.assertAlmostEqual(row[key],base[key],places=10)
        for name in ("primary","replication"):
            self.assertEqual(t[name]["pairedVsPrior"]["gained"]+t[name]["pairedVsPrior"]["lost"],0)
            for r in t["months"]:
                self.assertEqual(r[name+"Paths"]["changedVsPrior"],0)
                self.assertEqual(r[name+"Paths"]["alertChangedVsPrior"],0)

    def test_each_path_must_clear_all_three_conditions(self):
        for b in ("primary","replication"):
            bank = self.trial[b]
            rows = [r for r in self.paths if r["batch"]==b]
            self.assertEqual(len(rows),bank["n"])
            for r in rows:
                recent_full = all(float(r[w+"VsFixed"])<=0 and float(r[w+"VsHard"])<0 and
                                  float(r[w+"VsMajority"])<0 for w in ("all","rolling120"))
                early = all(float(r[w+s])<=0 for w in ("earlier","earlierWithoutMay2006") for s in ("VsHard","VsMajority"))
                lead = int(r["mayAlert"]) and int(r["lead2001"])>=11 and int(r["lead2001"])>int(r["levelLead2001"])
                quiet = all(int(r[k])<=int(r[k+"Cap"]) for k in ("allQuiet","recentQuiet","inclusiveAllQuiet","inclusiveRecentQuiet"))
                self.assertEqual(int(r["joint"]),int(bool(recent_full and early and lead and quiet)))
            for k,gate in bank["gates"].items():
                self.assertEqual(gate["passed"],sum(int(r[k]) for r in rows))


if __name__ == "__main__":
    unittest.main()
