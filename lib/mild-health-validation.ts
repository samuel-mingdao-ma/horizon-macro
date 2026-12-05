import type {MacroSnapshot as Row} from './live-data';
import {verifyDiscountReplay} from './health-discount-replay-validation.ts';
import {same} from './permit-replay-validation.ts';

const inherited = ['healthGroup','otherSide','otherDirection','otherDirectionSource','otherDirectionVintage',
  'otherDirectionFeatureDate','otherDirectionComparisonDate','otherNonWorsening','oneSideEligible','oneSideSupported',
  'oneSideRelativeCut','oneSideApplied'];
const series = ['ICSA','NFCICREDIT','UNRATE','BAA-AAA'];

function check(ok:unknown, reason:string):asserts ok {
  if (!ok) throw new Error('Mild health '+reason);
}

export function monthIndex(value:string) {
  check(typeof value==='string' && /^\d{4}-(0[1-9]|1[012])-01$/.test(value), 'invalid reference month');
  return Number(value.slice(0,4))*12+Number(value.slice(5,7))-1;
}

function median(rows:Row[],field:string) {
  const numbers=rows.map(r=>r[field]).filter(n=>n!==null).sort((a,b)=>a-b);
  const m=Math.floor(numbers.length/2);
  return numbers.length===0?null:numbers.length%2?numbers[m]:(numbers[m-1]+numbers[m])/2;
}

function checkCohort(report:Row, rows:Row[]) {
  check(report && report.n===rows.length && report.scaledN===rows.filter(r=>r.mildZ!==null).length &&
    report.positiveN===rows.filter(r=>r.target===1).length && report.spells===new Set(rows.map(r=>r.spellStart)).size &&
    report.mildN===rows.filter(r=>r.mildDeterioration).length && report.eligible===rows.filter(r=>r.mildEligible).length &&
    report.supported===rows.filter(r=>r.mildSupported).length && report.changed===rows.filter(r=>r.mildApplied).length &&
    same(report.medianZ,median(rows,'mildZ')) && JSON.stringify(report.dates)===JSON.stringify(rows.map(r=>r.date)),
    'misstated the severity comparison or available coverage');
  for (const id of series) {
    const summary=report.bySeries?.[id], subset=rows.filter(r=>r.mildSeries===id);
    check(summary && summary.n===subset.length && summary.scaledN===subset.filter(r=>r.mildZ!==null).length &&
      same(summary.medianZ,median(subset,'mildZ')) && same(summary.medianChange,median(subset,'mildChange')),
      'pooled unlike raw indicators or misstated their magnitudes');
  }
}

export function checkScale(r:Row,omitted:Set<number>) {
  const side=r.otherSide;
  const indicator=side==='credit'?(r.creditRankSource==='native'?'NFCICREDIT':'BAA-AAA'):
    side==='employment'?(r.claimsRankSource==='native'?'ICSA':'UNRATE'):null;
  check(r.mildSeries===indicator,'changed the source indicator');
  const n=r.mildReferenceN, change=r.mildChange, sd=r.mildScale, z=r.mildZ;
  check(Number.isInteger(n) && n>=0 && n<=60 && (n===60 ? Number.isFinite(sd) && sd>=0 : sd===null), 'used an invalid scale');
  if (n===0) check(r.mildReferenceStart===null && r.mildReferenceEnd===null, 'invented a reference history');
  else {
    const start=monthIndex(r.mildReferenceStart), end=monthIndex(r.mildReferenceEnd);
    check(start<=end && end-start+1>=n && end<monthIndex(r.featureDate) &&
      [start,end,start-3,end-3].every(m=>!omitted.has(m)), 'used a held-out or forward-looking reference endpoint');
  }
  if (r.mildSource===null) {
    check(n===0 && change===null && r.mildVintage===null,'measured an unavailable source');
  } else {
    check(indicator!==null && r.mildSource===r.otherDirectionSource && r.mildVintage===r.otherDirectionVintage &&
      r.mildVintage<(r.date??r.issueDate) && (change===null?r.otherDirection===null:Number.isFinite(change) && Math.sign(change)===r.otherDirection),
      'changed a dated direction or used another source vintage');
  }
  if (change===null || sd===null || sd===0) check(z===null, 'standardized an unavailable or zero-volatility measurement');
  else check(Number.isFinite(z) && Math.abs(change-sd*z)<1e-9*(1+Math.abs(z)), 'miscomputed standardized severity');
  const mild=z!==null && z>0 && z<=.5;
  check(r.mildDeterioration===mild, 'changed the preselected severity cutoff');
  return mild;
}

export function validateMildHealth(t:Row,snapshot:Row) {
  const parent=snapshot.oneSideHealthTrial, spec=t?.spec;
  check(spec?.id==='expansion-onset-mild-health-v1' && spec.parentId===parent.spec.id && spec.mildWeight===.25 &&
    spec.mildThreshold===.5 && spec.volatilityWindow===60 && JSON.stringify(spec.heldOutStarts)===JSON.stringify(parent.spec.heldOutStarts) &&
    ['oneSideWeight','minimumMultiDonors','supportThreshold','omittedIssue','targetPassRate','percentileCutoff','minimumHistory',
      'singleDonorWidth','singleDonorWeight','upper','warningThreshold','maximumSingleRelativeCut'].every(k=>spec[k]===parent.spec[k]),'changed the frozen design');
  const omitted=new Set([monthIndex(spec.omittedIssue)-2]);
  for (const fold of snapshot.spellWalkTrial.folds) if (spec.heldOutStarts.includes(fold.start)) {
    for (let m=monthIndex(fold.start)-2; m<=monthIndex(fold.observedThrough)-2; m++) omitted.add(m);
  }
  const rows=verifyDiscountReplay(t,parent,snapshot.permitTaperTrial,'mild',.25,(r,old)=>{
    check(inherited.every(k=>r[k]===old[k]),'changed the parent direction or qualification');
    return checkScale(r,omitted);
  },check);
  const singles=rows.filter(r=>['creditOnly','employmentOnly'].includes(r.healthGroup));
  const rising=singles.filter(r=>r.otherDirection===1), positives=rising.filter(r=>r.target===1);
  check(t.diagnosis.recentOneSideN===singles.filter(r=>r.recent).length &&
    t.diagnosis.preRecessionOneSideN===singles.filter(r=>r.target===1).length &&
    t.diagnosis.overlapN===positives.filter(r=>r.recent).length,'changed the comparison denominators');
  checkCohort(t.diagnosis.recentWorsening,rising.filter(r=>r.recent));
  checkCohort(t.diagnosis.preRecessionWorsening,positives);
}
