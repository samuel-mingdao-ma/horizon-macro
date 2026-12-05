"""Verify the raw warning boundary, nested path repricing and paired recession scores."""

import csv
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

from low_risk_mild import RAW_CEILING, _gated_point_price, _gated_schedules, build_low_risk_mild
from path_calibration import prepare_calibration
from subthreshold_health import Schedule


class LowRiskPricing(unittest.TestCase):
    def test_raw_boundary_and_inherited_schedule_on_repeated_inner_paths(self):
        previous = Schedule(np.array([0., .20, 0.]), np.zeros(3, bool), True)
        # The first two paths have an informative donor, while the third has none.
        ballots = np.array([[1,1,0], [0,0,0], [0,0,0], [0,0,0]])
        rule = dict(oneSideEligible=False, mildEligible=True, mildRelativeCut=.02)
        book = _gated_schedules({"t":previous}, {"t":rule}, {"t":0}, [ballots])
        # Gather several inner prices for the same outer path. The unrestricted
        # price at .301 falls below .30, but its raw forecast is already above.
        p = np.array([.299999999998, .30-2e-13, .30, .300000000002, .301, .41, .19, .2])
        ids = np.array([0,0,0,0,0,1,1,2])
        expected = previous.price(p, ids)
        expected[0] = p[0] * (1 - .02 * p[0] / .4)
        expected[6] = min(expected[6], p[6] * (1 - .02 * p[6] / .4))
        actual = book["t"].price(p, ids)
        np.testing.assert_allclose(actual, expected, rtol=0, atol=1e-15)
        self.assertLess(actual[5], p[5])  # The earlier discount survives above .30.
        self.assertEqual(actual[-1], p[-1])

    def test_point_boundary_uses_matching_previous_schedule(self):
        for raw, below in ((.30-.000000000002, True), (.30-2e-13, False), (.30, False),
                           (.30+.000000000002, False), (None, None)):
            point = dict(rawProbability=raw, probability=.28 if raw is not None else None,
                         priorProbability=.29 if raw is not None else None,
                         fullRelativeCut=.06, priorFullRelativeCut=.04)
            p, full, flags = _gated_point_price({}, point, "lowRiskMild")
            self.assertIs(flags["belowRawWarning"], below)
            self.assertEqual(p, point["probability"] if below else point["priorProbability"])
            self.assertEqual(full, .06 if below else .04)
            self.assertIs(flags["lowRiskMildApplied"], below is True)
            self.assertIs(flags["mildDiscountBlocked"], below is False)


class LowRiskReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        snapshot = json.loads((root / "data/snapshot.json").read_bytes())
        cls.prior = dict(snapshot["mildHealthTrial"])
        cls.before_mild = snapshot["oneSideHealthTrial"]
        for name, n in (("primary",43),("replication",37)):
            cls.prior[name] = dict(cls.prior[name], n=n, requiredPasses=int(np.ceil(.2909*n)))
        cls.args = [snapshot[k] for k in ("expansionTrial","momentumTrial","curveLegsTrial","permitTaperTrial")]
        cls.args.extend([cls.prior, prepare_calibration(root=root, as_of=snapshot["meta"]["generatedAt"])])
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp) / "months.csv"
            draws = Path(temp) / "draws.csv"
            cls.result = build_low_risk_mild(*cls.args, csv_path=out, draw_csv_path=draws)
            with out.open() as source:
                cls.months = list(csv.DictReader(source))
            with draws.open() as source:
                cls.draws = list(csv.DictReader(source))

    def test_point_and_exclusions_match_dated_parent(self):
        t, old = self.result, self.prior
        self.assertEqual(t["spec"]["rawRiskCeiling"], old["spec"]["warningThreshold"])
        self.assertEqual(RAW_CEILING, .3)
        for k in ("heldOutStarts","omittedIssue","mildThreshold","mildWeight","volatilityWindow"):
            self.assertEqual(t["spec"][k], old["spec"][k])
        self.assertEqual(len(self.months), len(t["months"]))
        for row, prior in zip([*t["months"], t["latest"]], [*old["months"], old["latest"]], strict=True):
            for key in ("rawProbability","mildZ","mildEligible","mildSupported","mildRelativeCut","mildApplied",
                        "oneSideApplied","excluded","votesByWidth","mildVintage","mildReferenceEnd"):
                if type(prior[key]) is float:
                    self.assertAlmostEqual(row[key], prior[key], places=11)
                else:
                    self.assertEqual(row[key], prior[key])
            self.assertEqual(row["priorProbability"], prior["probability"])
            self.assertEqual(row["priorAlert"], prior["alert"])
            self.assertEqual(row["beforeMildProbability"], prior["priorProbability"])
            raw = row["rawProbability"]
            below = None if raw is None else round(raw*10**12) < 300_000_000_000
            self.assertEqual(row["belowRawWarning"], below)
            self.assertEqual(row["probability"], prior["probability"] if below else prior["priorProbability"])
            self.assertEqual(row["lowRiskMildApplied"], bool(below and prior["mildApplied"]))
            self.assertEqual(row["mildDiscountBlocked"], bool(below is False and prior["mildApplied"]))

    def test_gate_disabled_reproduces_prior_lags_inner_support_and_outer_paths(self):
        with patch("low_risk_mild.RAW_CEILING", 1.01):
            t = build_low_risk_mild(*self.args)
        old = self.prior
        for row, prior in zip([*t["months"], t["latest"]], [*old["months"], old["latest"]], strict=True):
            for key in ("probability","alert","candidateLevelAlert","candidatePointAlert","candidateSupportYes"):
                self.assertEqual(row[key], prior[key])
            for key in ("lag1Probability","lag3Probability","change1m","change3m"):
                if prior[key] is None:
                    self.assertIsNone(row[key])
                else:
                    self.assertAlmostEqual(row[key], prior[key], places=11)
            if "target" in row:
                for bank in ("primary","replication"):
                    self.assertEqual(row[bank+"Paths"]["changedVsPrior"], 0)
                    self.assertEqual(row[bank+"Paths"]["alertChangedVsPrior"], 0)
        for bank in ("primary","replication"):
            self.assertEqual(t[bank]["pairedVsPrior"]["gained"] + t[bank]["pairedVsPrior"]["lost"], 0)

    def test_withholding_all_mild_actions_matches_pre_mild_point_lag_and_inner_support(self):
        with patch("low_risk_mild.RAW_CEILING", 0.0):
            t = build_low_risk_mild(*self.args)
        b = self.before_mild
        for row, old in zip([*t["months"],t["latest"]], [*b["months"],b["latest"]], strict=True):
            for k in ("probability","alert","candidateSupportYes","candidateLevelAlert","candidatePointAlert"):
                self.assertEqual(row[k],old[k])
            for k in ("lag1Probability","lag3Probability","change1m","change3m"):
                if old[k] is None:
                    self.assertIsNone(row[k])
                else:
                    self.assertAlmostEqual(row[k],old[k],places=11)

    def test_diagnosis_actual_groups_and_whole_spell_omission(self):
        t = self.result
        kept = [r for r in t["months"] if not r["excluded"]]
        diagnosis = t["diagnosis"]
        old = [r for r in kept if r["mildApplied"] and r["spellStart"]]
        self.assertEqual(diagnosis["priorMildDates"], [r["date"] for r in old])
        for band, below in (("below",True), ("atOrAbove",False)):
            group = [r for r in old if r["belowRawWarning"] is below]
            summary = diagnosis["byRawBand"][band]
            self.assertEqual((summary["n"], summary["positiveN"]), (len(group), sum(r["target"] for r in group)))
            self.assertEqual(summary["medianRaw"], float(np.median([r["rawProbability"] for r in group])) if group else None)
            self.assertAlmostEqual(summary["lossChangeVsPrior"], sum(r["lossChangeVsPrior"] for r in group))
        check = diagnosis["recentConcentration"]
        sources = {r["spellStart"] for r in kept if r["recent"] and r["lowRiskMildApplied"]}
        if len(sources) == 1:
            spell, = sources
            self.assertEqual(check["spellStart"], spell)
            self.assertEqual(check["n"], sum(r["spellStart"]==spell for r in kept))
            recent = [r for r in kept if r["recent"] and r["spellStart"]!=spell]
            score = check["withoutSpell"]["rolling120"]
            self.assertEqual(score["n"],len(recent))
            for key, p in (("hardBrier","hardProbability"),("probabilityBrier","probability")):
                self.assertAlmostEqual(score[key],np.mean([(r[p]-r["target"])**2 for r in recent]), places=11)
        else:
            self.assertIsNone(check["withoutSpell"])

    def test_joint_gates_recover_from_paired_path_scores(self):
        for name in ("primary","replication"):
            bank = self.result[name]
            rows = [r for r in self.draws if r["batch"]==name]
            self.assertEqual(len(rows),bank["n"])
            for r in rows:
                all_recent = all(float(r[k+"VsFixed"])<=0 and float(r[k+"VsHard"])<0 and
                                 float(r[k+"VsMajority"])<0 for k in ("all","rolling120"))
                early = all(float(r[k+s])<=0 for k in ("earlier","earlierWithoutMay2006") for s in ("VsHard","VsMajority"))
                lead = int(r["mayAlert"]) and int(r["lead2001"])>=11 and int(r["lead2001"])>int(r["levelLead2001"])
                quiet = all(int(r[k])<=int(r[k+"Cap"]) for k in ("allQuiet","recentQuiet","inclusiveAllQuiet","inclusiveRecentQuiet"))
                self.assertEqual(int(r["joint"]),int(bool(all_recent and early and lead and quiet)))
            for key, gate in bank["gates"].items():
                self.assertEqual(gate["passed"],sum(int(r[key]) for r in rows))


if __name__ == "__main__":
    unittest.main()
