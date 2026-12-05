"""Independent checks on vintage identity, the three-month scale, cutoffs, and exclusions."""

import json
import math
from pathlib import Path
from statistics import stdev
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import pandas as pd

from mild_volatility import _changes, _decode_deltas, _encode_deltas, _measure, load_mild_evidence


class VintageVolatility(unittest.TestCase):
    def test_three_calendar_months_and_chronological_reference(self):
        months = pd.date_range('1980-01-01', periods=100, freq='MS')
        levels = pd.Series(np.arange(100)**2, index=months, dtype=float)
        feature = months[-2]
        levels = levels.drop(months[-6])
        history = _changes(levels,feature)
        self.assertNotIn(months[-3], history.index)
        self.assertEqual(history[feature], levels[feature]-levels[feature-pd.DateOffset(months=3)])
        self.assertLessEqual(history.index.max(),feature)
        excluded = {months[-9], months[-10]}
        evidence = _measure(history,feature,excluded)
        refs = []
        for end in reversed(months):
            start = end-pd.DateOffset(months=3)
            if (end < feature and end not in excluded and start not in excluded and
                    end in levels and start in levels):
                refs.append((end,levels[end]-levels[start]))
            if len(refs)==60:
                break
        self.assertEqual(evidence['mildReferenceN'],60)
        self.assertEqual(evidence['mildReferenceStart'],refs[-1][0].date().isoformat())
        self.assertEqual(evidence['mildReferenceEnd'],refs[0][0].date().isoformat())
        self.assertAlmostEqual(evidence['mildScale'],np.std([x[1] for x in refs],ddof=1),places=13)
        changed = history.copy()
        changed.loc[feature] += 10000
        changed.loc[feature + pd.DateOffset(months=1)] = -10000
        self.assertEqual(_measure(changed,feature,excluded)['mildScale'],evidence['mildScale'])

    def test_equal_half_sd_is_mild_but_zero_and_incomplete_or_constant_scales_are_not(self):
        months = pd.date_range('2000-01-01', periods=61, freq='MS')
        sample = [-1.,1.]*30
        half = .5*stdev(sample)
        for delta,visibly_mild in ((half,True),(math.nextafter(half,math.inf),False),(0.,False),(-half,False)):
            ev = _measure(pd.Series(sample+[delta],index=months),months[-1],set())
            self.assertIs(ev['mildDeterioration'],visibly_mild)
        few = _measure(pd.Series(sample+[half],index=months).iloc[1:],months[-1],set())
        self.assertEqual(few['mildReferenceN'],59)
        self.assertEqual(few['mildChange'],half)
        self.assertIsNone(few['mildScale'])
        flat = _measure(pd.Series([1.]*61,index=months),months[-1],set())
        self.assertEqual(flat['mildScale'],0)
        self.assertIsNone(flat['mildZ'])
        self.assertFalse(flat['mildDeterioration'])

    def test_cache_verifies_issue_source_fingerprint_and_change_payload(self):
        issue = pd.Timestamp('2004-02-01')
        changes = pd.Series([.33,-.02],index=pd.to_datetime(['2003-10-01','2003-12-01']))
        payload = _encode_deltas('credit',issue,'a'*64,changes)
        self.assertEqual(payload['deltas'],[.33,None,-.02])
        self.assertTrue(_decode_deltas('credit',issue,payload,'a'*64).equals(changes))
        for side,t,rec,fp in (
            ('credit',issue,dict(payload,deltas=[.33,None,-.03]),'a'*64),
            ('credit',issue,payload,'b'*64),
            ('employment',issue,payload,'a'*64),
            ('credit',issue+pd.DateOffset(months=1),payload,'a'*64)
        ):
            with self.assertRaises(ValueError):
                _decode_deltas(side,t,rec,fp)

    def test_provider_converts_excluded_issue_months_and_withholds_unverified_change(self):
        dates = pd.date_range('2000-01-01',periods=100,freq='MS')
        issue = dates[-1]+pd.DateOffset(months=2)
        levels = pd.Series(np.arange(100)**2, index=dates, dtype=float)
        row = dict(date=issue.date().isoformat(),featureDate=dates[-1].date().isoformat(),otherSide='credit',
                   otherDirectionSource='native',otherDirection=1,
                   otherDirectionVintage=(issue-pd.Timedelta(days=1)).date().isoformat())
        df = pd.concat({issue:levels.to_frame(name='credit')},names=['issueDate','featureDate'])
        with patch('mild_volatility.load_health_vintages',return_value=df):
            omit = [(d+pd.DateOffset(months=2)).date().isoformat() for d in dates[-15:-7]]
            ev = load_mild_evidence([row],omit)[row['date']]
            self.assertEqual(ev['mildReferenceN'],60)
            chosen = [i for i in range(3,99) if i not in range(85,93) and i-3 not in range(85,93)][-60:]
            ref = [i**2-(i-3)**2 for i in chosen]
            self.assertAlmostEqual(ev['mildScale'],stdev(ref))
            with self.assertRaises(ValueError):
                load_mild_evidence([dict(row,otherDirectionVintage=row['date'])],omit)
            with self.assertRaises(ValueError):
                load_mild_evidence([dict(row,otherDirection=-1)],omit)
        with tempfile.TemporaryDirectory() as path:
            unavailable = load_mild_evidence([dict(row,otherDirectionSource='ALFRED')],[],
                                             proxy_cache=path,cache=path)[row['date']]
        self.assertIsNone(unavailable['mildChange'])
        self.assertIsNone(unavailable['mildSource'])
        self.assertFalse(unavailable['mildDeterioration'])

    def test_paper_spread_scale_uses_only_corroborated_issues(self):
        from h15_credit_archive import paper_credit_history
        issue = pd.Timestamp('1994-01-01')
        feature = issue - pd.DateOffset(months=2)
        earlier = feature - pd.DateOffset(months=3)
        archive, stamp = paper_credit_history(issue)
        delta = round(archive[feature]-archive[earlier],12)
        row = dict(date=issue.date().isoformat(),featureDate=feature.date().isoformat(),otherSide='credit',
                   otherDirectionSource='FRASER H.15',otherDirectionVintage=stamp,
                   otherDirection=int(delta>0)-int(delta<0))
        ev = load_mild_evidence([row],[])[row['date']]
        self.assertEqual(ev['mildChange'],delta)
        self.assertEqual(ev['mildReferenceN'],60)
        self.assertLess(ev['mildReferenceEnd'],row['featureDate'])
        self.assertEqual(ev['mildVintage'],stamp)
        with self.assertRaises(ValueError):
            load_mild_evidence([dict(row,otherDirectionVintage=row['date'])],[])

    def test_published_proxy_change_matches_its_dated_direction(self):
        path = Path(__file__).resolve().parents[1]/'data'/'snapshot.json'
        published = json.loads(path.read_bytes())['oneSideHealthTrial']['months']
        by_side = {r['otherSide']:r for r in published if r['otherDirectionSource']=='ALFRED'}
        self.assertEqual(set(by_side),{'credit','employment'})
        evidence = load_mild_evidence(by_side.values(),['2006-05-01'])
        for row in by_side.values():
            ev = evidence[row['date']]
            self.assertEqual(ev['mildSource'],'ALFRED')
            self.assertEqual(ev['mildVintage'],row['otherDirectionVintage'])
            self.assertEqual(ev['mildReferenceN'],60)
            self.assertLess(ev['mildReferenceEnd'],row['featureDate'])
            self.assertEqual(ev['mildChange']>0,row['otherDirection']==1)


if __name__=='__main__':
    unittest.main()
