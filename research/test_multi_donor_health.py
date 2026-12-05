"""Matched four-spell training, published price floors and event-level warning tests."""

import csv
import json
from pathlib import Path
import tempfile
import unittest

import numpy as np
import pandas as pd

from joint_stress import Issue
from multi_donor_health import _books, build_multi_donor_health
from path_calibration import prepare_calibration
from path_simulation import ReplayIssue
from subthreshold_health import _replay


HELD = {"2018-11-01", "2022-08-01", "2024-05-01", "2025-07-01"}
OMIT = "2006-05-01"
DATE = "2017-07-01"


def schedules(ballots, **flags):
    row = dict(date=DATE, contractionMonths=1, permitGrowth6=-5.0, eligible=True,
               jointlyHealthy=True, votes=1, observedSignals=3)
    row.update(flags)
    prior, candidate = _books({DATE: row}, {DATE: 0}, [np.array(ballots, int).T])
    return prior[DATE], candidate[DATE]


class DiscountPolicy(unittest.TestCase):
    def test_one_donor_tie_two_and_split_positive_majority(self):
        # The two favorable votes in the fifth path choose different widths.
        votes = [[0,0,0,0], [1,0,0,0], [1,1,0,0], [0,0,2,0], [1,0,1,1]]
        old, new = schedules(votes)
        paths = np.arange(len(votes))
        p = np.full(len(paths), .20)
        floor = .20 - .0625 * 2.5 / 7.5 * .20**2 / .40
        np.testing.assert_allclose(old.price(p, paths), [.20, floor, .20, .20, .20], atol=1e-14)
        np.testing.assert_allclose(new.price(p, paths), [.20, floor, .20, floor, floor], atol=1e-14)

    def test_stronger_consensus_is_preserved_and_floor_requires_both_screens(self):
        votes = [[0,0,0,3]] * 4
        paths = np.arange(len(votes))
        p = np.array([0., .15, .35, .50])
        old, new = schedules(votes)
        expected = np.minimum(old.price(p,paths), p*(1-.0625*2.5/7.5*np.minimum(p/.4,1)))
        np.testing.assert_allclose(new.price(p,paths), expected, atol=1e-14)
        self.assertLess(expected[1], old.price(p,paths)[1])
        self.assertEqual(expected[-1], old.price(p,paths)[-1])
        for flags in (dict(jointlyHealthy=False), dict(eligible=False,votes=2),
                      dict(eligible=False,observedSignals=2)):
            control, pilot = schedules(votes, **flags)
            np.testing.assert_array_equal(control.price(p,paths), pilot.price(p,paths))

    def test_new_multi_donor_price_can_cancel_an_alert(self):
        # Both outer paths pass the raw level, but only the first has a supportive majority.
        old, new = schedules([[0,2,0,0], [1,1,0,0]])
        base = [.30,.30,.30,.301]
        logits = [np.log(2*p/(1-2*p)) for p in base]
        issue = ReplayIssue(DATE, Issue(base, 0, 1, -10, 0, logits), np.arange(4), 0, (), 0)
        p = np.full(2,base[-1]); paths = np.arange(2)
        shocks = np.zeros((4,2,2)); donor_curves = np.zeros((4,4,2))
        incumbent = old.price(p,paths)
        issued, alert = _replay(issue,shocks,donor_curves,[None,None,None,new],
                                 p,incumbent,np.ones(2,bool))
        np.testing.assert_allclose(issued,new.price(p,paths))
        np.testing.assert_array_equal(alert,[False,True])


class HistoricalReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = Path(__file__).resolve().parents[1]
        snap = json.loads((cls.root/"data/snapshot.json").read_bytes())
        parent = dict(snap["subthresholdHealthTrial"])
        for k,n in (("primary",37),("replication",31)):
            parent[k] = dict(parent[k], n=n, requiredPasses=int(np.ceil(.2909*n)))
        cls.folds = {r["start"]:r for r in snap["spellWalkTrial"]["folds"]}
        args = [snap[k] for k in ("expansionTrial","momentumTrial","curveLegsTrial","permitTaperTrial")]
        calibration = prepare_calibration(root=cls.root, as_of=snap["meta"]["generatedAt"])
        with tempfile.TemporaryDirectory() as tmp:
            draws = Path(tmp)/"draws.csv"
            months = Path(tmp)/"months.csv"
            cls.study = build_multi_donor_health(*args,parent,calibration,csv_path=months,draw_csv_path=draws)
            with draws.open() as f:
                cls.paths = list(csv.DictReader(f))
            with months.open() as f:
                reader = csv.DictReader(f)
                cls.month_fields = reader.fieldnames
                cls.export_dates = [r["date"] for r in reader]

    def test_remote_monthly_download_recognizes_all_forecasts(self):
        # The public route recognizes research CSVs by their leading date header.
        self.assertEqual(self.month_fields[0],"date")
        self.assertEqual(self.export_dates,[r["date"] for r in self.study["months"]])

    def test_donor_ballots_use_only_earlier_certified_spells_with_no_omitted_origins(self):
        self.assertEqual(set(self.study["spec"]["heldOutStarts"]), HELD)
        self.assertEqual(self.study["spec"]["omittedIssue"], OMIT)
        winners = {}
        for start in self.folds:
            if start in HELD:
                continue
            losses = np.zeros(4)
            informative = False
            for row in self.study["months"]:
                if row["spellStart"] != start or row["date"] == OMIT or not row["eligible"]:
                    continue
                p,y = row["rawProbability"],row["target"]
                amp = .25*p if p >= .40 else max(p-.30,0)
                widths = np.array([0.,2.5,5.,10.])
                prices = p - amp*widths/(widths+abs(row["permitGrowth6"]))
                informative |= bool(np.any(prices!=p))
                losses += (prices-p)*(prices+p-2*y)
            if informative:
                winners[start] = int(np.argmin(losses))
        for row in [*self.study["months"],self.study["latest"]]:
            start = row["spellStart"]
            picks = [value for date,value in winners.items() if start and date<start
                     and self.folds[date]["knownFrom"] and self.folds[date]["knownFrom"]<start]
            counts = np.bincount(picks, minlength=4)
            votes = [row["votesByWidth"][key] for key in ("hard","narrow","taper","wide")]
            np.testing.assert_array_equal(votes, counts)
            self.assertEqual(row["informativeSpells"], len(picks))
            self.assertEqual(row["positiveDonors"], sum(value>0 for value in picks))
            self.assertEqual(row["excluded"], start in HELD)

    def test_health_ranks_exclude_whole_calendars_within_each_issue_vintage(self):
        excluded = {pd.Timestamp(OMIT)}
        for date in HELD:
            excluded.update(pd.date_range(date,self.folds[date]["observedThrough"],freq="MS"))
        forbidden = {d-pd.DateOffset(months=2) for d in excluded}
        for row in [*self.study["months"],self.study["latest"]]:
            date = row.get("date") or row["issueDate"]
            feature = pd.Timestamp(row["featureDate"])
            path = self.root/"research/provider-cache/health-vintages"/(date+".csv.gz")
            data = pd.read_csv(path,index_col="featureDate",parse_dates=True,float_precision="round_trip") if path.exists() else None
            for field,prefix in (("claimsGrowth12","claims"),("credit","credit")):
                if data is None:
                    self.assertIsNone(row[prefix+"Rank"])
                    continue
                history = data.loc[(data.index<feature) & ~data.index.isin(forbidden),field].dropna().round(12)
                level = data[field].get(feature)
                self.assertEqual(row[prefix+"ReferenceN"],len(history))
                rank = row[prefix+"Rank"]
                if pd.isna(level) or len(history)<60:
                    self.assertIsNone(rank)
                else:
                    level = np.round(level,12)
                    expected = ((history<level).sum() + .5*(history==level).sum())/len(history)
                    self.assertAlmostEqual(rank, expected, places=12)

    def test_all_four_brier_windows_and_joint_gates(self):
        for cohort in ("observed","inclusive"):
            rows = [r for r in self.study["months"] if cohort=="inclusive" or r["spellStart"] not in HELD]
            for win,stat in self.study[cohort].items():
                subset = [r for r in rows if (win=="all" or (win=="rolling120")==r["recent"])
                          and (win!="earlierWithoutMay2006" or r["date"]!=OMIT)]
                self.assertEqual(stat["n"],len(subset))
                for key,p in (("probabilityBrier","probability"),("hardBrier","hardProbability"),("priorBrier","priorProbability")):
                    self.assertAlmostEqual(stat[key],np.mean([(r[p]-r["target"])**2 for r in subset]))
                self.assertEqual(stat["quiet"],sum(r["alert"] and not r["target"] for r in subset))
        for r in self.paths:
            recent_full = all(float(r[w+"VsHard"])<0 and float(r[w+"VsMajority"])<0 and float(r[w+"VsFixed"])<=0
                              for w in ("all","rolling120"))
            early = all(float(r[w+k])<=0 for w in ("earlier","earlierWithoutMay2006") for k in ("VsHard","VsMajority"))
            lead = int(r["mayAlert"]) and int(r["lead2001"])>=11 and int(r["lead2001"])>int(r["levelLead2001"])
            caps = all(int(r[k])<=int(r[k+"Cap"]) for k in ("allQuiet","recentQuiet","inclusiveAllQuiet","inclusiveRecentQuiet"))
            self.assertEqual(bool(int(r["joint"])),bool(recent_full and early and lead and caps))


if __name__ == "__main__":
    unittest.main()
