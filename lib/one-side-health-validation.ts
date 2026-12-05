import type {MacroSnapshot as Row} from './live-data';
import {same} from './permit-replay-validation.ts';
import {verifyDiscountReplay} from './health-discount-replay-validation.ts';

const groups = ['employmentOnly','creditOnly','both','neither','missing'] as const;
function check(ok:unknown, message:string):asserts ok {
  if (!ok) throw new Error('One-side health '+message);
}

export function checkDirection(r:Row) {
  const jobs=r.effectiveClaimsRank, credit=r.effectiveCreditRank;
  const group=jobs===null || credit===null?'missing':jobs<=.25?(credit<=.25?'both':'employmentOnly'):(credit<=.25?'creditOnly':'neither');
  const side=group==='employmentOnly'?'credit':group==='creditOnly'?'employment':null;
  check(r.healthGroup===group && r.otherSide===side, 'changed the health group');
  const d=r.otherDirection;
  check([null,-1,0,1].includes(d) && r.otherNonWorsening===(d===null?null:d<=0), 'misclassified a missing or rising reading');
  if (!side) {
    check(d===null && ['Source','Vintage','FeatureDate','ComparisonDate'].every(s=>r['otherDirection'+s]===null),
      'used a one-sided comparison without two measured ranks and one healthy side');
    return;
  }
  const prior=new Date(r.featureDate);
  prior.setUTCMonth(prior.getUTCMonth()-3);
  check(r.otherDirectionFeatureDate===r.featureDate && r.otherDirectionComparisonDate===prior.toISOString().slice(0,10),
    'used an incorrect three-month interval');
  if (r.otherDirectionSource===null) {
    check(d===null && r.otherDirectionVintage===null,'used an unverified direction');
  } else {
    const fromNative=r[side==='credit'?'creditRankSource':'claimsRankSource']==='native';
    const name=fromNative?'native':r[side+'ProxySource'], stamp=fromNative?r.vintageAsOf:r[side+'ProxyVintage'];
    check(r.otherDirectionSource===name && r.otherDirectionVintage===stamp && typeof stamp==='string' &&
      stamp < (r.date??r.issueDate),'changed the series or vintage on the other side');
  }
}

export function validateOneSideHealth(t:Row,snapshot:Row) {
  const parent=snapshot.proxyHealthTrial, input=snapshot.permitTaperTrial;
  check(t?.spec?.id==='expansion-onset-one-side-health-v1' && t.spec.parentId===parent.spec.id &&
    t.spec.oneSideWeight===.5 && JSON.stringify(t.spec.heldOutStarts)===JSON.stringify(parent.spec.heldOutStarts) &&
    ['minimumMultiDonors','supportThreshold','omittedIssue','targetPassRate','percentileCutoff','minimumHistory',
      'singleDonorWidth','singleDonorWeight','upper','warningThreshold','maximumSingleRelativeCut'].every(k=>t.spec[k]===parent.spec[k]),'changed the frozen design');
  const contractions=verifyDiscountReplay(t,parent,input,'oneSide',.5,r=>{
    checkDirection(r);
    return r.otherNonWorsening===true;
  },check);
  const diag=t.diagnosis;
  for (const key of groups) {
    const g=contractions.filter(r=>r.healthGroup===key), positives=g.filter(r=>r.target===1), actual=diag.groups[key];
    check(actual && actual.n===g.length && actual.positiveN===positives.length && same(actual.rate,g.length?positives.length/g.length:null) &&
      actual.spells===new Set(g.map(r=>r.spellStart)).size && actual.positiveSpells===new Set(positives.map(r=>r.spellStart)).size &&
      actual.nonWorsening===g.filter(r=>r.otherNonWorsening===true).length && actual.eligible===g.filter(r=>r.oneSideEligible).length &&
      actual.supported===g.filter(r=>r.oneSideSupported).length && actual.changed===g.filter(r=>r.oneSideApplied).length,'misstated subgroup outcomes or eligibility');
  }
}
