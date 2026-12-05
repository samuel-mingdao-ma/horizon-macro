"""Check issue-vintage ranks and the paired single-donor probability and warning policies."""

import csv
import json
from pathlib import Path
import tempfile
import unittest

import numpy as np
import pandas as pd

from path_calibration import prepare_calibration
from percentile_health import _health_evidence, _rank, build_percentile_health


def archived_panel(dates, values):
    records = []
    for issue, month_values in zip(dates, values, strict=True):
        for feature, claims, credit in month_values:
            records.append((pd.Timestamp(issue), pd.Timestamp(feature), claims, credit))
    return pd.DataFrame(records, columns=["issueDate", "featureDate", "claimsGrowth12", "credit"]).set_index(
        ["issueDate", "featureDate"]
    ).sort_index()


class VintagePercentiles(unittest.TestCase):
    def test_midrank_units_cutoff_ties_and_sample_minimum(self):
        # Ten levels below 1 and ten exactly equal to 1 out of sixty. An exact tie at
        # the quartile earns a pass; in raw ranks or percentages this would be wrong.
        history = np.r_[np.zeros(10), np.ones(10), np.full(40, 2.0)]
        rank, size, below, equal = _rank(1.0, history)
        self.assertEqual((size, below, equal), (60, 10, 10))
        self.assertAlmostEqual(rank, 0.25)
        self.assertIsNone(_rank(1.0, history[:-1])[0])
        self.assertIsNone(_rank(None, history)[0])

    def test_ranks_use_only_own_vintage_strict_past_and_allowed_issue_months(self):
        date, later = "2019-01-01", "2019-02-01"
        query = pd.Timestamp("2018-11-01")
        earlier = pd.date_range(end=query - pd.DateOffset(months=1), periods=63, freq="MS")
        values = [(d, float(i), -float(i)) for i, d in enumerate(earlier)]
        current = (query, 12.0, -50.0)
        # Two prior issues are omitted by their issue date, two months after their inputs.
        omitted = {(d + pd.DateOffset(months=2)).date().isoformat() for d in earlier[:2]}
        source = archived_panel(
            [date, later],
            [values + [current, (query + pd.DateOffset(months=1), -1e6, -1e6)],
             [(f, -1e6, -1e6) for f, _, _ in values] + [(query, -1e6, -1e6)]],
        )
        row = {"date": date, "featureDate": str(query.date()), "claimsGrowth12": 999, "credit": 999}
        result = _health_evidence([row], source, omitted)[date]
        self.assertEqual((result["claimsReferenceN"], result["creditReferenceN"]), (61, 61))
        self.assertEqual((result["claimsBelow"], result["claimsEqual"]), (10, 1))
        self.assertEqual((result["creditBelow"], result["creditEqual"]), (12, 1))
        self.assertAlmostEqual(result["claimsRank"], 10.5 / 61)
        self.assertAlmostEqual(result["creditRank"], 12.5 / 61)
        self.assertTrue(result["jointlyHealthy"])
        # Raising just current-vintage claims above the prior levels must close the AND gate.
        source.loc[(pd.Timestamp(date), query), "claimsGrowth12"] = 1e5
        result = _health_evidence([row], source, omitted)[date]
        self.assertAlmostEqual(result["claimsRank"], 1)
        self.assertFalse(result["jointlyHealthy"])
        # A missing current-vintage level cannot borrow the revised value from the parent forecast.
        source.loc[(pd.Timestamp(date), query), "claimsGrowth12"] = np.nan
        result = _health_evidence([row], source, omitted)[date]
        self.assertIsNone(result["claimsRank"])
        self.assertFalse(result["jointlyHealthy"])


class PercentileReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        snapshot = json.loads((root / "data/snapshot.json").read_bytes())
        parent = dict(snapshot["oneDonorTrial"])
        for k, n in [("primary", 41), ("replication", 27)]:
            parent[k] = {**parent[k], "n": n, "requiredPasses": int(np.ceil(n * 0.2909))}
        cls.parent = parent
        tape = snapshot["permitTaperTrial"]
        # Artificial archived histories exercise an admitted and a rejected pilot
        # even when the real-world gate never admits a currently scored month.
        dates, histories = [], []
        for row in [*tape["months"], tape["latest"]]:
            issue = row.get("date", row.get("issueDate"))
            ft = pd.Timestamp(row["featureDate"])
            if issue < "2012-08-01":
                continue
            history = [(d, 1.0, 1.0) for d in pd.date_range("1980-01-01", periods=72, freq="MS")]
            history.append((ft, 0.0, 0.0 if int(issue[5:7]) % 2 == 0 else 2.0))
            dates.append(issue)
            histories.append(history)
        signals = archived_panel(dates, histories)
        calibration = prepare_calibration(root=root, as_of=snapshot["meta"]["generatedAt"])
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "paths.csv"
            cls.trial = build_percentile_health(
                snapshot["expansionTrial"], snapshot["momentumTrial"], snapshot["curveLegsTrial"],
                tape, parent, calibration, signal_history=signals, draw_csv_path=path,
            )
            with path.open() as f:
                cls.draws = list(csv.DictReader(f))

    def test_only_the_single_donor_cut_depends_on_vintage_health(self):
        trial = self.trial
        excluded = set(trial["spec"]["heldOutStarts"])
        applied = blocked = 0
        for a, original in zip(trial["months"], self.parent["months"], strict=True):
            self.assertEqual(a["date"], original["date"])
            self.assertEqual(a["excluded"], a["spellStart"] in excluded)
            self.assertEqual(a["votesByWidth"], original["votesByWidth"])
            self.assertEqual(a["priorSingleDonorApplied"], original["singleDonorApplied"])
            self.assertAlmostEqual(a["priorProbability"], original["probability"])
            if original["singleDonorApplied"] and not a["jointlyHealthy"]:
                self.assertFalse(a["singleDonorApplied"])
                self.assertAlmostEqual(a["probability"], original["hardProbability"])
                blocked += 1
            else:
                self.assertAlmostEqual(a["probability"], original["probability"])
                applied += int(a["singleDonorApplied"])
        self.assertGreater(applied, 0)
        self.assertGreater(blocked, 0)
        kept = [r for r in trial["months"] if not r["excluded"]]
        for window, rows in (("all", kept), ("rolling120", [r for r in kept if r["recent"]]),
                             ("earlier", [r for r in kept if not r["recent"]]),
                             ("earlierWithoutMay2006", [r for r in kept if not r["recent"] and r["date"] != "2006-05-01"])):
            w = trial["observed"][window]
            self.assertEqual(w["n"], len(rows))
            for k, col in (("hardBrier", "hardProbability"), ("probabilityBrier", "probability"), ("priorBrier", "priorProbability")):
                self.assertAlmostEqual(w[k], np.mean([(r[col] - r["target"]) ** 2 for r in rows]))
            self.assertEqual(w["quiet"], sum(r["alert"] for r in rows if not r["target"]))

    def test_path_gates_require_both_strict_scores_and_all_warning_limits(self):
        for name in ("primary", "replication"):
            batch = self.trial[name]
            draws = [r for r in self.draws if r["batch"] == name]
            self.assertEqual(len(draws), batch["n"])
            passed = 0
            for r in draws:
                scores = all(
                    float(r[w + "VsFixed"]) <= 0 and float(r[w + "VsHard"]) < 0 and float(r[w + "VsMajority"]) < 0
                    for w in ("all", "rolling120")
                ) and all(
                    float(r[w + suffix]) <= 0 for w in ("earlier", "earlierWithoutMay2006")
                    for suffix in ("VsHard", "VsMajority")
                )
                quiet = all(int(r[k]) <= int(r[k + "Cap"])
                            for k in ("allQuiet", "recentQuiet", "inclusiveAllQuiet", "inclusiveRecentQuiet"))
                lead = int(r["mayAlert"]) and int(r["lead2001"]) >= 11 and int(r["lead2001"]) > int(r["levelLead2001"])
                expected = bool(scores and quiet and lead)
                self.assertEqual(bool(int(r["joint"])), expected)
                passed += expected
            self.assertEqual(batch["gates"]["joint"]["passed"], passed)


if __name__ == "__main__":
    unittest.main()
