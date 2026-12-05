import json
from pathlib import Path
import tempfile
import unittest

import pandas as pd

from one_side_direction import _proxy_direction, load_one_side_directions


class SameSourceDirection(unittest.TestCase):
    def test_sign_uses_exact_calendar_lag_and_preserves_missing_months(self):
        feature = pd.Timestamp("2015-06-01")
        earlier = feature - pd.DateOffset(months=3)
        record = dict(feature="2015-06-01", start="2015-01-01", level=1.2)
        for code, expected in [("<",1),(">",-1),("=",0),(".",None)]:
            r = dict(record, comparisons="=="+code+"<>")
            self.assertEqual(_proxy_direction(r,feature,earlier),expected)
        self.assertIsNone(_proxy_direction(dict(record, comparisons="=====", level=None),feature,earlier))

    def test_native_uses_both_levels_from_same_issue_and_withholds_missing_history(self):
        issue = "2019-05-01"
        r = dict(date=issue, featureDate="2019-03-01", effectiveClaimsRank=.1, effectiveCreditRank=.5,
                 creditRankSource="native", rankCreditLevel=.4, creditDelta=-.8)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp,f"{issue}.csv.gz")
            data = pd.DataFrame(dict(featureDate=["2018-12-01","2019-01-01","2019-03-01"],
                credit=[.1,.8,.4], claimsGrowth12=[0,0,0], vintageDate=["2019-04-30"]*3))
            def run(frame):
                frame[["featureDate","claimsGrowth12","credit","vintageDate"]].to_csv(path,index=False)
                return load_one_side_directions([r], native_cache=tmp)[issue]
            result = run(data)
            self.assertEqual(result["otherDirection"],1)
            self.assertEqual(result["otherDirectionVintage"],"2019-04-30")
            self.assertFalse(result["otherNonWorsening"])
            self.assertIsNone(run(data.iloc[1:])["otherNonWorsening"])
            with self.assertRaises(ValueError):
                run(data.assign(vintageDate=issue))

    def test_published_proxy_reads_the_issue_observation_and_keeps_a_missing_rank_unknown(self):
        snapshot = json.loads((Path(__file__).resolve().parents[1]/"data/snapshot.json").read_bytes())
        r = next(r for r in snapshot["proxyHealthTrial"]["months"] if r["date"]=="2000-09-01")
        d = load_one_side_directions([r])[r["date"]]
        self.assertEqual((d["otherSide"],d["otherDirectionSource"],d["otherDirectionComparisonDate"]),
                         ("credit","ALFRED","2000-04-01"))
        self.assertLess(d["otherDirectionVintage"],r["date"])
        self.assertIsNone(load_one_side_directions([dict(r,effectiveCreditRank=None)])[r["date"]]["otherNonWorsening"])


if __name__ == "__main__":
    unittest.main()
