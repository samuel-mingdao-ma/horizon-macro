"""Reconstruct eligibility, conditional prices, mature losses and both outcome gates."""

import csv
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

from breadth_tie import FOCUS, PREFIXES, _macro_policy, _tie_price, _tie_schedules, build_breadth_tie
from path_calibration import prepare_calibration
from subthreshold_health import Schedule


class TieRule(unittest.TestCase):
    def test_must_observe_every_signal_and_cap_each_worsening_separately(self):
        row = dict(permitGrowth6=-2.5,contractionMonths=1,healthGroup='creditOnly',observedSignals=3,votes=2,
                   breadthJobsZ=-3.,breadthCreditZ=.25,breadthPermitsZ=.5)
        measured = _macro_policy(row)
        self.assertTrue(measured['tieEligible'])
        self.assertEqual(measured['tieRelativeCut'], .125*.25*.25*.5)
        for edit in [dict(breadthCreditZ=None),dict(breadthJobsZ=None),dict(breadthPermitsZ=.5001),
                     dict(breadthPermitsZ=0.),dict(healthGroup='both'),dict(observedSignals=2),
                     dict(votes=1),dict(permitGrowth6=0.),dict(contractionMonths=0)]:
            with self.subTest(edit=edit):
                self.assertFalse(_macro_policy(dict(row,**edit))['tieEligible'])

    def test_inner_members_use_their_own_prices_and_outer_path_balanced_votes(self):
        # Zero informative votes, sole positive, exact split, positive majority, hard majority.
        ballots=np.array([[0,0,1,1,2],[0,1,1,2,1],[0,0,0,0,0],[0,0,0,0,0]])
        previous=Schedule(np.zeros(5),np.zeros(5,bool),True)
        r=dict(oneSideEligible=False,taperEligible=False,tieEligible=True,tieRelativeCut=.003)
        candidate=_tie_schedules({'d':previous},{'d':r},{'d':0},[ballots])['d']
        p=np.tile([.1,.2999,.30,.31],5)
        expected=p.copy()
        expected[8:10]*=1-.003*p[8:10]/.4
        np.testing.assert_allclose(candidate.price(p,np.repeat(np.arange(5),4)), expected, atol=1e-15,rtol=0)
        for x in (None,.1,.3,.31):
            old=dict(rawProbability=x,probability=x,informativeSpells=2,positiveDonors=1,
                     fullRelativeCut=0 if x is not None else None)
            y,cut,flags=_tie_price(r,old,'tie')
            self.assertTrue(flags['tieBallot'])
            self.assertEqual(flags['tieApplied'],x==.1)
            self.assertEqual(cut,.003 if x==.1 else old['fullRelativeCut'])
            self.assertEqual(y, x if x!=.1 else .1-.003*.1**2/.4)


class Replay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root=Path(__file__).resolve().parents[1]
        snap=json.loads((root/'data/snapshot.json').read_bytes())
        cls.parent=dict(snap['mildTaperTrial'])
        for b,n in [('primary',29),('replication',17)]:
            cls.parent[b]=dict(cls.parent[b], n=n, requiredPasses=int(np.ceil(.2909*n)))
        cls.args=[snap[k] for k in ('expansionTrial','momentumTrial','curveLegsTrial','permitTaperTrial')]
        cls.args+=[cls.parent,prepare_calibration(root=root,as_of=snap['meta']['generatedAt'])]
        with tempfile.TemporaryDirectory() as tmp:
            points,draws=Path(tmp)/'p.csv',Path(tmp)/'q.csv'
            cls.trial=build_breadth_tie(*cls.args,csv_path=points,draw_csv_path=draws)
            with points.open() as f: cls.months=list(csv.DictReader(f))
            with draws.open() as f: cls.draws=list(csv.DictReader(f))

    def test_scores_evidence_and_five_holdout_groups(self):
        t=self.trial
        self.assertEqual(t['spec']['heldOutStarts'],self.parent['spec']['heldOutStarts'])
        self.assertEqual(t['spec']['omittedIssue'],'2006-05-01')
        self.assertEqual(t['spec']['tieWeight'],.125)
        self.assertEqual(t['spec']['mildThreshold'],.5)
        records=[*t['months'],t['latest']]
        for r,base in zip(records,[*self.parent['months'],self.parent['latest']],strict=True):
            self.assertEqual(r['excluded'],r['spellStart'] in t['spec']['heldOutStarts'])
            self.assertEqual(r['votesByWidth'],base['votesByWidth'])
            self.assertEqual(r['priorProbability'],base['probability'])
            pref=r['votesByWidth']; count=sum(pref.values())
            tie=count>=2 and 2*pref['hard']==count
            ok=r['healthGroup'] in ('employmentOnly','creditOnly') and bool(r['spellStart']) and r['votes']>=2 and r['observedSignals']==3
            z=[r[k+'Z'] for k in PREFIXES]
            if None in z:ok=False
            else:ok=ok and sum(v>0 for v in z)>=2 and max(z)<=.5
            self.assertEqual(r['tieEligible'],ok)
            self.assertEqual(r['tieBallot'],tie)
            p=r['priorProbability']
            if ok and tie and r['belowRawWarning']:
                cut=.125*.0625*2.5/(2.5-r['permitGrowth6'])
                p=min(p,r['rawProbability']*(1-cut*r['rawProbability']/.4))
            if p is None:self.assertIsNone(r['probability'])
            else:self.assertAlmostEqual(r['probability'],p,places=12)
        kept=[r for r in t['months'] if not r['excluded']]
        self.assertEqual(t['diagnosis']['focusDates'],[r['date'] for r in kept if r['date'] in FOCUS])
        pre=[r for r in kept if r['target'] and r['votes']>=2 and r['observedSignals']==3]
        self.assertEqual(t['diagnosis']['preOnsetDates'],[r['date'] for r in pre])
        self.assertEqual(t['diagnosis']['matchedPreOnsetDates'],[r['date'] for r in pre if r['spellStart'] and r['healthGroup'] in ('employmentOnly','creditOnly') and r['belowRawWarning']])
        for k,rows in [('all',kept),('rolling120',[r for r in kept if r['recent']]),
                       ('earlier',[r for r in kept if not r['recent']]),
                       ('earlierWithoutMay2006',[r for r in kept if not r['recent'] and r['date']!='2006-05-01'])]:
            self.assertAlmostEqual(t['observed'][k]['probabilityBrier'],np.mean([(r['target']-r['probability'])**2 for r in rows]),places=12)

    def test_zero_tie_discount_recovers_previous_level_lags_and_votes(self):
        with patch('breadth_tie.TIE_WEIGHT',0):
            replay=build_breadth_tie(*self.args)
        for x,old in zip([*replay['months'],replay['latest']],[*self.parent['months'],self.parent['latest']],strict=True):
            for k in ('alert','candidateSupportYes','candidatePointAlert','candidateLevelAlert'):
                self.assertEqual(x[k],old[k])
            for k in ('probability','lag1Probability','lag3Probability'):
                if old[k] is None:self.assertIsNone(x[k])
                else:self.assertAlmostEqual(x[k],old[k],places=11)
        for b in ('primary','replication'):
            self.assertEqual(replay[b]['pairedVsPrior']['gained']+replay[b]['pairedVsPrior']['lost'],0)
            self.assertTrue(all(r[b+'Paths']['changedVsPrior']==r[b+'Paths']['alertChangedVsPrior']==0 for r in replay['months']))

    def test_joint_pass_is_recoverable_from_individual_path_conditions(self):
        for b in ('primary','replication'):
            cfg=self.trial[b]; rows=[r for r in self.draws if r['batch']==b]
            self.assertEqual(len(rows),cfg['n'])
            for r in rows:
                better=all(float(r[w+'VsFixed'])<=0 and float(r[w+'VsHard'])<0 and float(r[w+'VsMajority'])<0 for w in ('all','rolling120'))
                early=all(float(r[w+s])<=0 for w in ('earlier','earlierWithoutMay2006') for s in ('VsHard','VsMajority'))
                lead=int(r['mayAlert']) and int(r['lead2001'])>=11 and int(r['lead2001'])>int(r['levelLead2001'])
                quiet=all(int(r[k])<=int(r[k+'Cap']) for k in ('allQuiet','recentQuiet','inclusiveAllQuiet','inclusiveRecentQuiet'))
                self.assertEqual(int(r['joint']),int(bool(better and early and lead and quiet)))
            for k,v in cfg['gates'].items():self.assertEqual(v['passed'],sum(int(r[k]) for r in rows))


if __name__=='__main__':
    unittest.main()
