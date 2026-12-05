"""Protect release dates, proxy orientation, rank reference sets and native precedence."""
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import numpy as np
import pandas as pd

import proxy_vintages as proxy


class ProxyVintageTests(unittest.TestCase):
    def test_both_spread_legs_require_identical_verified_vintages(self):
        wrong = SimpleNamespace(text='observation_date,BAA_20010131,AAA_20261204\n2000-12-01,8,7\n',
                                raise_for_status=lambda: None)
        with patch.object(proxy.requests,'get',return_value=wrong) as get:
            with self.assertRaisesRegex(ValueError,'every requested vintage'):
                proxy._graph(['BAA','AAA'],pd.Timestamp('2001-01-31'))
        self.assertEqual(get.call_args.kwargs['params']['vintage_date'],'2001-01-31,2001-01-31')

    def test_spread_level_orientation_and_fixed_reference_start(self):
        dates = pd.to_datetime(['1979-12-01','1980-01-01','1980-02-01'])
        frame = pd.DataFrame({'AAA':[6,7,8], 'BAA':[7,9,11]},index=dates)
        with patch.object(proxy,'_graph',return_value=frame), patch.dict('os.environ',{'FRED_API_KEY':''}):
            spread = proxy._alfred('credit',pd.Timestamp('1998-01-01'))
        self.assertEqual(list(spread),[2,3])

    def test_ties_and_missing_values_reference_only_strictly_earlier_nonexcluded_months(self):
        issue = pd.Timestamp('2001-03-01')
        feature = pd.Timestamp('2001-01-01')
        dates = pd.date_range('1995-10-01','2001-02-01',freq='MS')
        values = pd.Series(4.,index=dates)
        values.iloc[0:2] = [2.,3.]
        values.iloc[2:4] = [5.,np.nan]
        values.loc[feature+pd.DateOffset(months=1)] = -1.
        rec = proxy._record(values,issue,'2001-02-28','ALFRED')
        self.assertEqual(rec['comparisons'].count('<'),2)
        # Exclude the first forecast origin whose two-month lag is October '95.
        excluded = {pd.Period('1995-12-01',freq='M').ordinal-2}
        rank = proxy._rank(rec,excluded)
        self.assertEqual(rank['Below'],1)
        self.assertEqual(rank['Equal'],len(dates)-2-4)
        self.assertEqual(rank['ReferenceN'],len(dates)-2-2)
        self.assertEqual(rank['Rank'],(rank['Below']+.5*rank['Equal'])/rank['ReferenceN'])
        self.assertIsNone(proxy._rank(rec,{pd.Period(d,freq='M').ordinal for d in dates[4:10]})['Rank'])
        with self.assertRaises(ValueError):
            proxy._check_record(dict(rec,vintage='2001-03-02'),issue)

    def test_native_precedence_and_zero_network_required_for_cached_issue(self):
        issue = pd.Timestamp('2006-05-01')
        values = pd.Series(4.,index=pd.date_range('1999-01-01','2006-03-01',freq='MS'))
        row = dict(date='2006-05-01',featureDate='2006-03-01',creditRank=.2)
        with TemporaryDirectory() as temp, patch.object(proxy,'_alfred',return_value=values) as fetch:
            fresh = proxy.load_proxy_evidence([row],set(),cache=Path(temp),refresh=True)
            fetch.assert_called_once_with('employment',issue)
            blank = fresh[row['date']]
            self.assertEqual(blank['employmentProxyRank'],.5)
            self.assertEqual(blank['employmentProxyVintage'],'2006-04-30')
            self.assertIsNone(blank['creditProxyRank'])
            disk = proxy.load_proxy_evidence([row],set(),cache=Path(temp),refresh=False)
            self.assertEqual(fresh,disk)
        with self.assertRaises(ValueError):
            proxy.load_proxy_evidence([dict(row,featureDate='2006-04-01')],set())

    def test_verified_paper_history_filters_the_same_reference_start(self):
        issue = pd.Timestamp('1991-01-01')
        values = pd.Series(1.,index=pd.date_range('1979-04-01','1990-11-01',freq='MS'))
        row = dict(date='1991-01-01',featureDate='1990-11-01',claimsRank=.1)
        with patch.dict('sys.modules',{'h15_credit_archive':SimpleNamespace(paper_credit_history=lambda _: (values,'1990-12-20'), paper_credit_sources=lambda _: ['print1','print2'])}):
            derived=proxy.load_proxy_evidence([row],{'1980-03-01'})['1991-01-01']
        self.assertEqual(derived['creditProxyReferenceN'],129)
        self.assertEqual(derived['creditProxyVintage'],'1990-12-20')
        self.assertEqual(derived['creditProxySource'],'FRASER H.15')
        self.assertEqual((derived['creditProxySourceUrl'],derived['creditProxyConfirmationUrl']),('print1','print2'))
        self.assertEqual(derived['creditProxyRank'],.5)
        with patch.dict('sys.modules',{'h15_credit_archive':SimpleNamespace(paper_credit_history=lambda _: (values,'1991-01-05'), paper_credit_sources=lambda _: ['print1','print2'])}):
            with self.assertRaisesRegex(ValueError,'vintage'):
                proxy.load_proxy_evidence([row],set())


if __name__ == '__main__':
    unittest.main()
