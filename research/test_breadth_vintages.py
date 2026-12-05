"""Check real-time release identity and volatility across the three macro signals."""

from pathlib import Path
from statistics import stdev
import tempfile
import unittest
from unittest.mock import patch

import pandas as pd

from breadth_vintages import CACHE, _history_file, load_breadth_evidence
from health_vintages import CACHE as NATIVE_CACHE


def _issue_row(date):
    issue = pd.Timestamp(date)
    return dict(date=date,featureDate=(issue-pd.DateOffset(months=2)).date().isoformat())


class BreadthVintages(unittest.TestCase):
    def test_signed_changes_and_omitted_reference_endpoints_from_source_files(self):
        # Reconstruct both standardized risk directions and all 60 reference observations
        # directly from the provider files, independent of the shared volatility helpers.
        issue = "2021-09-01"
        feature = pd.Timestamp("2021-07-01")
        omitted = ["2006-05-01","2017-06-01","2017-07-01"]
        excluded = {pd.Timestamp(d)-pd.DateOffset(months=2) for d in omitted}
        row = load_breadth_evidence([_issue_row(issue)],omitted)[issue]
        native = pd.read_csv(NATIVE_CACHE/(issue+".csv.gz"),index_col=0,parse_dates=True)
        permit = pd.read_csv(CACHE/"PERMIT"/(issue+".csv.gz"),index_col=0,parse_dates=True)
        self.assertEqual(permit.columns.tolist(),["PERMIT_20210831"])
        x = permit.iloc[:,0].asfreq("MS")
        means = x.rolling(3).mean()
        growth = 100*(means/means.shift(6)-1.)
        for prefix,series,direction in (("breadthJobs",native.claimsGrowth12,1),
                                        ("breadthCredit",native.credit,1),("breadthPermits",growth,-1)):
            deltas = (direction*(series.asfreq("MS")-series.asfreq("MS").shift(3))).dropna()
            ref = [(d,v) for d,v in deltas.items() if d<feature and d not in excluded and
                   d-pd.DateOffset(months=3) not in excluded][-60:]
            self.assertEqual(row[prefix+"Vintage"],"2021-08-31")
            self.assertEqual(row[prefix+"ReferenceN"],len(ref))
            self.assertEqual(row[prefix+"ReferenceStart"],ref[0][0].date().isoformat())
            self.assertEqual(row[prefix+"ReferenceEnd"],ref[-1][0].date().isoformat())
            self.assertAlmostEqual(row[prefix+"Change"],deltas.loc[feature],places=10)
            self.assertAlmostEqual(row[prefix+"Scale"],stdev(v for _,v in ref),places=10)
            self.assertAlmostEqual(row[prefix+"Z"],deltas.loc[feature]/stdev(v for _,v in ref),places=10)
        self.assertLess(row["breadthJobsZ"],0)
        self.assertGreater(row["breadthPermitsZ"],0)

    def test_early_vintage_retains_available_proxies_and_leaves_permits_missing(self):
        row=load_breadth_evidence([_issue_row("1994-01-01")],[])["1994-01-01"]
        self.assertEqual(row["breadthJobsSeries"],"UNRATE")
        self.assertEqual(row["breadthCreditSeries"],"BAA-AAA")
        self.assertLess(row["breadthCreditVintage"],"1994-01-01")
        self.assertIsNotNone(row["breadthJobsZ"])
        self.assertIsNotNone(row["breadthCreditZ"])
        for field in ("Change","Scale","Z","Series","Vintage","ReferenceStart","ReferenceEnd"):
            self.assertIsNone(row["breadthPermits"+field])
        self.assertEqual(row["breadthPermitsReferenceN"],0)

    def test_missing_local_vintage_does_not_fetch_or_substitute_revised_values(self):
        with tempfile.TemporaryDirectory() as location, patch("breadth_vintages._fetch_permits") as fetch:
            r=load_breadth_evidence([_issue_row("2022-01-01")],[],cache=Path(location))["2022-01-01"]
        fetch.assert_not_called()
        self.assertIsNone(r["breadthPermitsZ"])
        self.assertEqual(r["breadthJobsSeries"],"ICSA")
        self.assertEqual(r["breadthCreditSeries"],"NFCICREDIT")

    def test_rejects_wrong_vintage_missing_column_and_forward_observations(self):
        issue=pd.Timestamp("2021-09-01")
        with tempfile.TemporaryDirectory() as location:
            path=Path(location)/"history.csv.gz"
            for label,date,value in (("PERMIT_20210731","2021-07-01",1000.),
                                     ("PERMIT_20210831","2021-08-01",1000.),
                                     ("PERMIT_20210831","2021-07-01",-1.)):
                df=pd.DataFrame({label:[value]},index=pd.Index([date],name="observation_date"))
                df.to_csv(path,compression="gzip")
                with self.assertRaises(ValueError):
                    _history_file(path,issue,"PERMIT",lambda:None,refresh=False)


if __name__=="__main__":
    unittest.main()
