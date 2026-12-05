"""Regression checks for dated rank substitution and the joint recession-risk replay."""

import csv
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

from path_calibration import prepare_calibration
from proxy_health import HELD, _diagnosis, _effective, build_proxy_health


class ProxySelection(unittest.TestCase):
    def test_native_unhealthy_rank_overrules_healthy_proxy_on_either_side(self):
        for a, b, expected in ((0.26, None, False), (None, 0.26, False), (0.25, None, True), (None, 0.25, True)):
            row = dict(claimsRank=a, creditRank=b, jointlyHealthy=False)
            r = _effective(row, dict(employmentProxyRank=0.1, creditProxyRank=0.1))
            self.assertEqual(r["jointlyHealthy"], expected)
            self.assertEqual(r["claimsRankSource"], "proxy" if a is None else "native")
            self.assertEqual(r["creditRankSource"], "proxy" if b is None else "native")

    def test_missing_side_cannot_qualify_and_true_zero_is_available(self):
        row = dict(claimsRank=0.0, creditRank=None, jointlyHealthy=False)
        r = _effective(row, dict(employmentProxyRank=0.9, creditProxyRank=None))
        self.assertEqual(r["effectiveClaimsRank"], 0.0)
        self.assertIsNone(r["effectiveCreditRank"])
        self.assertEqual(r["creditRankSource"], "missing")
        self.assertFalse(r["jointlyHealthy"])


class ProxyReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = Path(__file__).resolve().parents[1]
        s = json.loads((cls.root / "data/snapshot.json").read_bytes())
        parent = dict(s["multiDonorHealthTrial"])
        for k, n in (("primary", 47), ("replication", 31)):
            parent[k] = dict(parent[k], n=n, requiredPasses=int(np.ceil(n * 0.2909)))
        cls.parent = parent
        calibration = prepare_calibration(root=cls.root, as_of=s["meta"]["generatedAt"])
        cls.args = [s[k] for k in ("expansionTrial", "momentumTrial", "curveLegsTrial", "permitTaperTrial")] + [
            parent,
            calibration,
        ]
        with tempfile.TemporaryDirectory() as folder:
            points, paths = Path(folder) / "months.csv", Path(folder) / "draws.csv"
            cls.study = build_proxy_health(*cls.args, csv_path=points, draw_csv_path=paths)
            with points.open() as f:
                rd = csv.DictReader(f)
                if rd.fieldnames[0] != "date":
                    raise AssertionError("The download route requires date as the first column")
                cls.exported = list(rd)
            with paths.open() as f:
                cls.draws = list(csv.DictReader(f))

    def test_coverage_and_unchanged_native_forecasts(self):
        t = self.study
        self.assertEqual(t["spec"]["heldOutStarts"], list(HELD))
        self.assertEqual(t["spec"]["omittedIssue"], "2006-05-01")
        self.assertEqual(len(self.exported), len(t["months"]))
        for old, r in zip(
            [*self.parent["months"], self.parent["latest"]], [*t["months"], t["latest"]], strict=True
        ):
            d = r.get("date") or r["issueDate"]
            self.assertEqual(r["priorProbability"], old["probability"])
            self.assertEqual(r["priorAlert"], old["alert"])
            self.assertEqual(r["nativeJointlyHealthy"], old["jointlyHealthy"])
            self.assertEqual(r["votesByWidth"], old["votesByWidth"])
            self.assertEqual(r["excluded"], r["spellStart"] in HELD)
            for native, proxy, effective in (
                ("claimsRank", "employmentProxy", "effectiveClaimsRank"),
                ("creditRank", "creditProxy", "effectiveCreditRank"),
            ):
                self.assertEqual(r[native], old[native])
                self.assertEqual(r[effective], old[native] if old[native] is not None else r[proxy + "Rank"])
                if r[proxy + "Rank"] is not None:
                    self.assertIsNone(r[native])
                    self.assertGreaterEqual(r[proxy + "ReferenceN"], 60)
                    self.assertLess(r[proxy + "Vintage"], d)
                    self.assertAlmostEqual(
                        r[proxy + "Rank"],
                        (r[proxy + "Below"] + 0.5 * r[proxy + "Equal"]) / r[proxy + "ReferenceN"],
                    )
            if r["probability"] is not None:
                self.assertLessEqual(r["probability"], old["probability"] + 1e-12)
            if r["proxyDiscountApplied"]:
                self.assertTrue(r["eligible"] and r["jointlyHealthy"] and not r["nativeJointlyHealthy"])
                self.assertTrue(r["informativeSpells"] == 1 or r["multiSupported"])
                raw, cut = r["rawProbability"], r["pilotRelativeCut"]
                self.assertAlmostEqual(
                    r["probability"], min(old["probability"], raw * (1 - cut * min(raw / 0.4, 1))), places=10
                )
            elif r["probability"] is not None:
                self.assertAlmostEqual(r["probability"], old["probability"], places=10)

    def test_missingness_scores_and_spell_attribution_use_retained_rows(self):
        t = self.study
        kept = [r for r in t["months"] if not r["excluded"]]
        self.assertEqual(t["diagnosis"], _diagnosis(kept))
        contracting = [r for r in kept if r["spellStart"]]
        for stage, (emp, credit) in (
            ("native", ("claimsRank", "creditRank")),
            ("effective", ("effectiveClaimsRank", "effectiveCreditRank")),
        ):
            diag = t["diagnosis"][stage]
            self.assertEqual(sum(diag.values()), len(contracting))
            self.assertEqual(
                diag["employmentOnlyMissing"], sum(r[emp] is None and r[credit] is not None for r in contracting)
            )
            self.assertEqual(
                diag["creditOnlyMissing"], sum(r[credit] is None and r[emp] is not None for r in contracting)
            )
        for key, v in t["observed"].items():
            cases = [
                r
                for r in kept
                if (key == "all" or (key == "rolling120") == r["recent"])
                and (key != "earlierWithoutMay2006" or r["date"] != "2006-05-01")
            ]
            self.assertEqual(v["n"], len(cases))
            self.assertEqual(v["quiet"], sum(r["target"] == 0 and r["alert"] for r in cases))
            for metric, col in (
                ("probabilityBrier", "probability"),
                ("priorBrier", "priorProbability"),
                ("hardBrier", "hardProbability"),
            ):
                self.assertAlmostEqual(v[metric], np.mean([(r[col] - r["target"]) ** 2 for r in cases]))
        c = t["concentration"]
        if c["spellStart"]:
            others = [r for r in kept if r["spellStart"] != c["spellStart"]]
            self.assertEqual(c["withoutSpell"]["all"]["n"], len(others))
            self.assertAlmostEqual(
                c["withoutSpell"]["all"]["probabilityBrier"],
                np.mean([(r["probability"] - r["target"]) ** 2 for r in others]),
            )
        else:
            self.assertEqual(t["diagnosis"]["changedVsPrior"], 0)

    def test_joint_gates_reconstruct_from_each_path(self):
        for batch in ("primary", "replication"):
            group = [r for r in self.draws if r["batch"] == batch]
            self.assertEqual(len(group), self.study[batch]["n"])
            passed = 0
            for r in group:
                scores = all(
                    float(r[w + "VsFixed"]) <= 0 and float(r[w + "VsHard"]) < 0 and float(r[w + "VsMajority"]) < 0
                    for w in ("all", "rolling120")
                )
                scores &= all(
                    float(r[w + k]) <= 0
                    for w in ("earlier", "earlierWithoutMay2006")
                    for k in ("VsHard", "VsMajority")
                )
                quiet = all(
                    int(r[s]) <= int(r[s + "Cap"])
                    for s in ("allQuiet", "recentQuiet", "inclusiveAllQuiet", "inclusiveRecentQuiet")
                )
                lead = (
                    int(r["mayAlert"])
                    and int(r["lead2001"]) >= 11
                    and int(r["lead2001"]) > int(r["levelLead2001"])
                )
                joint = bool(scores and quiet and lead)
                self.assertEqual(bool(int(r["joint"])), joint)
                passed += int(joint)
            self.assertEqual(passed, self.study[batch]["gates"]["joint"]["passed"])

    def test_no_available_substitutes_reproduces_parent_probabilities_and_warnings(self):
        def unavailable(rows, excluded_issues, **_):
            # This lag-only origin has an authentic claims vintage before the first
            # archived NFCI credit vintage. Keep its native rank for later warnings.
            june = next(r for r in rows if r.get("date") == "2009-06-01")
            self.assertIsNotNone(june["claimsRank"])
            self.assertIsNone(june["creditRank"])
            self.assertLess(june["vintageAsOf"], june["date"])
            self.assertTrue(set(HELD) | {"2006-05-01"} <= set(excluded_issues))
            return {
                r.get("date") or r["issueDate"]: dict(employmentProxyRank=None, creditProxyRank=None)
                for r in rows
            }

        with patch("proxy_health.load_proxy_evidence", side_effect=unavailable):
            t = build_proxy_health(*self.args)
        for r, old in zip(t["months"], self.parent["months"], strict=True):
            self.assertEqual(r["probability"], old["probability"])
            self.assertEqual(r["alert"], old["alert"])
            for k in ("primaryPaths", "replicationPaths"):
                self.assertEqual(r[k]["changedVsPrior"], 0)
                self.assertEqual(r[k]["alertChangedVsPrior"], 0)
        for name in ("primary", "replication"):
            b = t[name]
            self.assertEqual(b["gates"]["joint"]["passed"], b["gates"]["priorJoint"]["passed"])


if __name__ == "__main__":
    unittest.main()
