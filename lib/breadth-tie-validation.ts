import type {MacroSnapshot as Row} from './live-data';
import {verifyHealthReplay} from './health-discount-replay-validation.ts';
import {monthIndex} from './mild-health-validation.ts';
import {same,verifyWindows} from './permit-replay-validation.ts';

function check(ok:unknown,reason:string):asserts ok {
  if(!ok) throw new Error('Breadth tie '+reason);
}
const seriesBySide={
  breadthJobs:['ICSA','UNRATE'],
  breadthCredit:['NFCICREDIT','BAA-AAA'],
  breadthPermits:['PERMIT'],
};
const focusDates=['2021-09-01','2021-10-01','2021-11-01','2021-12-01','2022-01-01'];
const frozen=['rawRiskCeiling','upper','oneSideWeight','taperExponent','mildWeight','mildThreshold','volatilityWindow',
  'minimumMultiDonors','supportThreshold','omittedIssue','targetPassRate','percentileCutoff','minimumHistory',
  'singleDonorWidth','singleDonorWeight','warningThreshold','maximumSingleRelativeCut'];
const priorEvidence=['healthGroup','otherSide','otherDirection','mildZ','taperFactor','taperRelativeCut',
  'taperEligible','taperSupported','taperApplied','belowRawWarning'];

function verifyMeasurement(r:Row,prefix:keyof typeof seriesBySide,omitted:Set<number>) {
  const read=(key:string)=>r[prefix+key];
  const change=read('Change'), sd=read('Scale'), z=read('Z'), n=read('ReferenceN');
  const id=read('Series'), date=read('Vintage'), origin=r.date??r.issueDate;
  check(Number.isInteger(n) && n>=0 && n<=60 && (change===null || Number.isFinite(change)) &&
    (n===60?Number.isFinite(sd) && sd>=0:sd===null),'invalid source scale or horizon');
  if (id===null) {
    check(date===null && change===null && n===0,'used a missing historical release');
  } else {
    check(seriesBySide[prefix].includes(id) && typeof date==='string' && /^\d{4}-\d\d-\d\d$/.test(date) &&
      date<origin,'used a future or incorrect release');
    if(id!=='BAA-AAA' || date>='1996-12-04') {
      const before=new Date(origin); before.setUTCDate(before.getUTCDate()-1);
      check(date===before.toISOString().slice(0,10),'used a different vintage cutoff');
    }
  }
  if(n===0) check(read('ReferenceStart')===null && read('ReferenceEnd')===null,'invented historical changes');
  else {
    const start=monthIndex(read('ReferenceStart')),end=monthIndex(read('ReferenceEnd'));
    check(start<=end && end-start+1>=n && end<monthIndex(r.featureDate) &&
      [start,start-3,end,end-3].every(m=>!omitted.has(m)),'used a future or excluded scale endpoint');
  }
  if(change===null || !sd) check(z===null,'standardized an unavailable change');
  else check(Number.isFinite(z) && Math.abs(change-sd*z)<1e-9*(1+Math.abs(z)),'misstated standardized deterioration');
  return z as number|null;
}

export function validateBreadthTie(t:Row,snapshot:Row) {
  const parent=snapshot.mildTaperTrial, spec=t?.spec;
  check(spec?.id==='expansion-onset-breadth-tie-v1' && spec.parentId===parent.spec.id &&
    spec.tieWeight===.125 && spec.tieWeight===parent.spec.mildWeight/2 &&
    JSON.stringify(spec.heldOutStarts)===JSON.stringify(parent.spec.heldOutStarts) &&
    frozen.every(key=>spec[key]===parent.spec[key]),'changed the frozen cut, tie or exclusions');
  const omitted=new Set([monthIndex(spec.omittedIssue)-2]);
  for(const f of snapshot.spellWalkTrial.folds) if(spec.heldOutStarts.includes(f.start)) {
    for(let i=monthIndex(f.start)-2;i<=monthIndex(f.observedThrough)-2;i++) omitted.add(i);
  }
  const {retained}=verifyHealthReplay(t,parent,snapshot.permitTaperTrial,'tieApplied',(r,old)=>{
    check(priorEvidence.every(k=>r[k]===old[k]),'changed the matched prior');
    const z=Object.keys(seriesBySide).map(k=>verifyMeasurement(r,k as keyof typeof seriesBySide,omitted));
    const complete=z.every((v):v is number=>v!==null);
    const rise=complete?z.filter(v=>v>0).length:null, peak=complete?Math.max(0,...z):null;
    const eligible=Boolean(r.spellStart && r.permitGrowth6<0 && (r.healthGroup==='employmentOnly'||r.healthGroup==='creditOnly') &&
      r.observedSignals===3 && r.votes>=2 && rise!==null && rise>=2 && peak!==null && peak<=spec.mildThreshold);
    const tie=r.informativeSpells>=2 && 2*r.positiveDonors===r.informativeSpells;
    const supported=tie && eligible, width=spec.singleDonorWidth;
    const cut=eligible?spec.tieWeight*spec.singleDonorWeight*spec.maximumDiscount*width/(width-r.permitGrowth6):0;
    const raw=r.rawProbability, below=raw!==null && Math.round(raw*1e12)<3e11;
    const p=below && supported?Math.min(old.probability,raw*(1-cut*Math.min(raw/spec.upper,1))):old.probability;
    check(r.tieVintageWorsening===rise && same(r.tiePeakZ,peak) && r.tieEligible===eligible && r.tieBallot===tie &&
      r.tieSupported===supported && same(r.tieRelativeCut,cut) && r.tieApplied===(p!==null && old.probability-p>1e-12) &&
      same(r.fullRelativeCut,below && supported?Math.max(old.fullRelativeCut,cut):old.fullRelativeCut),
      'changed the worsening count, tie or discount');
    return p;
  },check);
  const kept:Row[]=t.months.filter((r:Row)=>!r.excluded);
  const pre=kept.filter(r=>r.target===1 && r.observedSignals===3 && r.votes>=2);
  const matched=pre.filter(r=>r.spellStart && r.belowRawWarning && ['employmentOnly','creditOnly'].includes(r.healthGroup));
  const changed=kept.filter(r=>r.tieApplied);
  for(const [k,group] of [['focusDates',kept.filter(r=>focusDates.includes(r.date))],['preOnsetDates',pre],
    ['matchedPreOnsetDates',matched],['changedDates',changed]] as const) {
    check(JSON.stringify(t.diagnosis[k])===JSON.stringify(group.map(r=>r.date)),'changed the comparison or attribution months');
  }
  const c=t.diagnosis.recentConcentration, starts=new Set(changed.filter(r=>r.recent).map(r=>r.spellStart));
  const focus=starts.size===1?[...starts][0]:null, rest=focus?retained.filter(r=>r.row.start!==focus):retained;
  check(c && c.spellStart===focus && c.n===retained.length-rest.length,'changed the recent spell omission');
  if(focus) verifyWindows(c.withoutSpell,rest,check);
  else check(c.withoutSpell===null,'omitted an unidentified spell');
}
