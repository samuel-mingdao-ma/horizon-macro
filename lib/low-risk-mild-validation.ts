import type {MacroSnapshot as Row} from './live-data';
import {verifyHealthReplay} from './health-discount-replay-validation.ts';
import {same,verifyWindows} from './permit-replay-validation.ts';

function check(ok:unknown,reason:string):asserts ok {
  if (!ok) throw new Error('Low-risk mild '+reason);
}

const fixedFields=['oneSideWeight','mildWeight','mildThreshold','volatilityWindow','minimumMultiDonors',
  'supportThreshold','omittedIssue','targetPassRate','percentileCutoff','minimumHistory','singleDonorWidth',
  'singleDonorWeight','upper','warningThreshold','maximumSingleRelativeCut'];
const retainedEvidence=['healthGroup','otherSide','otherDirection','otherDirectionSource','otherDirectionVintage',
  'otherDirectionFeatureDate','otherDirectionComparisonDate','otherNonWorsening','oneSideEligible','oneSideSupported',
  'oneSideRelativeCut','oneSideApplied','mildSeries','mildChange','mildSource','mildVintage','mildScale','mildZ',
  'mildReferenceN','mildReferenceStart','mildReferenceEnd','mildDeterioration','mildEligible','mildSupported',
  'mildRelativeCut','mildApplied'];
function checkBand(band:Row,rows:Row[]) {
  const risks=rows.map(r=>r.rawProbability).sort((a,b)=>a-b);
  const n=risks.length, mid=Math.floor(n/2);
  const median=n===0?null:n%2?risks[mid]:(risks[mid-1]+risks[mid])/2;
  check(band && band.n===n && band.positiveN===rows.filter(r=>r.target===1).length && same(band.medianRaw,median) &&
    same(band.lossChangeVsPrior,rows.reduce((total,r)=>total+r.lossChangeVsPrior,0)),'changed raw-risk groups or contributions');
}

export function validateLowRiskMild(t:Row,snapshot:Row) {
  const parent=snapshot.mildHealthTrial, baseline=snapshot.oneSideHealthTrial, spec=t?.spec;
  check(spec?.id==='expansion-onset-low-risk-mild-v1' && spec.parentId===parent.spec.id &&
    spec.rawRiskCeiling===.30 && spec.rawRiskCeiling===parent.spec.warningThreshold &&
    JSON.stringify(spec.heldOutStarts)===JSON.stringify(parent.spec.heldOutStarts) && fixedFields.every(k=>spec[k]===parent.spec[k]),
    'changed the existing warning line, fit or holdouts');
  const {contractions,retained}=verifyHealthReplay(t,parent,snapshot.permitTaperTrial,'mildDiscountBlocked',(r,old,i)=>{
    const before=i===baseline.months.length?baseline.latest:baseline.months[i];
    check(retainedEvidence.every(k=>r[k]===old[k]) && r.beforeMildProbability===before.probability &&
      r.beforeMildProbability===old.priorProbability, 'changed the matched evidence or earlier policy price');
    const below=r.rawProbability===null?null:Math.round(r.rawProbability*1e12)<3e11;
    const p=below===null?null:below?old.probability:before.probability;
    check(r.belowRawWarning===below && r.lowRiskMildApplied===(p!==null && before.probability-p>1e-12) &&
      r.mildDiscountBlocked===(p!==null && p-old.probability>1e-12) &&
      same(r.fullRelativeCut,below===null?null:below?old.fullRelativeCut:before.fullRelativeCut),
      'applied the mild discount to the wrong raw probability');
    return p;
  },check);
  const d=t.diagnosis, cases=contractions.filter(r=>r.mildApplied);
  const below=cases.filter(r=>r.belowRawWarning), above=cases.filter(r=>!r.belowRawWarning);
  for (const [rows,n,dates] of [[cases,'priorMildN','priorMildDates'],[below,'keptMildN','belowDates'],[above,'blockedMildN','blockedDates']] as const) {
    check(d[n]===rows.length && JSON.stringify(d[dates])===JSON.stringify(rows.map(r=>r.date)),
      'changed the dates or counts of previous mild discounts');
  }
  checkBand(d.byRawBand?.below,below);
  checkBand(d.byRawBand?.atOrAbove,above);
  const starts=new Set(below.filter(r=>r.recent && r.lowRiskMildApplied).map(r=>r.spellStart));
  const start=starts.size===1?[...starts][0]:null;
  const residual=start===null?retained:retained.filter(r=>r.row.start!==start);
  const c=d.recentConcentration;
  check(c && c.spellStart===start && c.n===retained.length-residual.length,'changed the recent contraction omission');
  if (start===null) check(c.withoutSpell===null,'supplied an unidentified recent holdout');
  else verifyWindows(c.withoutSpell,residual,check);
}
