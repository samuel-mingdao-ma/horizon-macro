import type {MacroSnapshot as Row} from './live-data';
import {donorPreferences,names,same,verifyWindows} from './permit-replay-validation.ts';
import {canEarnCut,evidenceFields,potentialCut,schedules} from './risk-ramp-validation.ts';
import {nativeHealth,verifyHealthWarning} from './multi-donor-health-validation.ts';
import {verifyProxyRank} from './proxy-health-validation.ts';
import {checkDirection} from './one-side-health-validation.ts';
import {checkScale,monthIndex} from './mild-health-validation.ts';
import {verifyHealthResults} from './health-discount-replay-validation.ts';

function check(ok:unknown,reason:string):asserts ok {
  if (!ok) throw new Error('Mild taper '+reason);
}

const fixed=['rawRiskCeiling','upper','oneSideWeight','mildWeight','mildThreshold','volatilityWindow','minimumMultiDonors',
  'supportThreshold','omittedIssue','targetPassRate','percentileCutoff','minimumHistory','singleDonorWidth','singleDonorWeight',
  'warningThreshold','maximumSingleRelativeCut'];
const newHoldout='2017-06-01';
const evidence=[...evidenceFields,'target','recent','levelAlert','windowStart','windowEnd','vintageAsOf'];

export function validateMildTaper(t:Row,snapshot:Row) {
  const parent=snapshot.lowRiskMildTrial, permits=snapshot.permitTaperTrial, spec=t?.spec;
  const held=[newHoldout,...parent.spec.heldOutStarts];
  check(spec?.id==='expansion-onset-mild-taper-v1' && spec.parentId===parent.spec.id && spec.taperExponent===2 &&
    JSON.stringify(spec.heldOutStarts)===JSON.stringify(held) && fixed.every(k=>spec[k]===parent.spec[k]),
    'changed the five holdouts, historical window or prespecified taper');
  check(Array.isArray(t.months) && t.months.length===permits.months.length,'lost matched origins');
  const folds:Row[]=snapshot.multiSpellTrial.folds;
  const cases=permits.months.map((r:Row,i:number)=>schedules(r,parent.months[i].spellStart));
  const donors=donorPreferences(folds,cases).filter(d=>d.known && d.candidate!==null && !held.includes(d.start));
  const plans=new Map(folds.map(f=>[f.start,donors.filter(d=>d.start<f.start && d.known<f.start)]));
  const omitted=new Set([monthIndex(spec.omittedIssue)-2]), removed:string[]=[];
  for (const fold of snapshot.spellWalkTrial.folds) if (held.includes(fold.start)) {
    for(let d=new Date(fold.start);d.toISOString().slice(0,10)<=fold.observedThrough;d.setUTCMonth(d.getUTCMonth()+1)) {
      const issue=d.toISOString().slice(0,10);
      omitted.add(monthIndex(issue)-2);
      if(fold.start===newHoldout) removed.push(issue);
    }
  }
  check(removed.length>0,'lost the newly omitted permit contraction');
  const rows=[...cases,schedules(permits.latest,parent.latest.spellStart)];
  const prices=rows.map((row,i)=>{
    const live=i===cases.length, r=live?t.latest:t.months[i], old=live?parent.latest:parent.months[i];
    const src=row.source, raw=src.probability, date=src.date??src.issueDate;
    check(r && (r.date??r.issueDate)===date && r.spellStart===row.start && r.excluded===held.includes(row.start) &&
      evidence.every(k=>r[k]===old[k]) && r.rawProbability===raw && r.hardProbability===src.hardProbability &&
      r.eligible===canEarnCut(src),'changed a raw forecast, outcome, breadth or holdout');
    const native=nativeHealth(r,old,removed);
    const jobs=verifyProxyRank(r,['employment','claimsRank','effectiveClaimsRank']);
    const credit=verifyProxyRank(r,['credit','creditRank','effectiveCreditRank']);
    check(r.jointlyHealthy===(jobs && credit),'changed the joint health screen');
    if ('nativeJointlyHealthy' in r) check(r.nativeJointlyHealthy===native,'changed native health');
    checkDirection(r);
    checkScale(r,omitted);
    const votes=plans.get(row.start)??[], ids=votes.map(d=>d.candidate!), n=ids.length;
    const positive=ids.filter(id=>id>0).length, multi=n>=2 && 2*positive>n;
    const sole=n===1?votes[0]:null;
    check(r.informativeSpells===n && r.positiveDonors===positive && r.multiSupported===multi &&
      r.singleDonorStart===(sole?.start??null) && r.singleDonorKnownFrom===(sole?.known??null) &&
      r.singleDonorChoice===(sole?names[sole.candidate!]:null) &&
      names.every((k,j)=>r.votesByWidth?.[k]===ids.filter(id=>id===j).length),'changed the certified five-holdout votes');
    const pilot=spec.singleDonorWeight*potentialCut(src,spec.singleDonorWidth);
    const donorSupported=n===1 || multi;
    const earn=Boolean(row.start && r.eligible && donorSupported);
    const price=(weight:number)=>raw*(1-pilot*weight*Math.min(raw/spec.upper,1));
    const below=raw===null?null:Math.round(raw*1e12)<3e11;
    const z=r.mildZ, factor=z!==null && z>0?Math.min(1,(spec.mildThreshold/z)**spec.taperExponent):null;
    const eligible=factor!==null && r.eligible && (r.healthGroup==='employmentOnly' || r.healthGroup==='creditOnly');
    check(r.taperEligible===eligible && r.taperSupported===(eligible && donorSupported) &&
      same(r.taperRelativeCut,eligible?pilot*spec.mildWeight*factor:0),'changed a binding condition or a discount amount');
    let prev=src.hardProbability;
    if(raw!==null && n>=2) prev=ids.reduce((s,id)=>s+row.candidate[id],0)/n;
    if(raw!==null && earn && jobs && credit) prev=Math.min(prev,price(1));
    if(raw!==null && earn && r.otherNonWorsening===true) prev=Math.min(prev,price(spec.oneSideWeight));
    const prior=below && earn && r.mildDeterioration?Math.min(prev,price(spec.mildWeight)):prev;
    const p=below && earn && factor!==null?Math.min(prior,price(spec.mildWeight*factor)):prior;
    check(same(r.pilotRelativeCut,pilot) && same(r.taperFactor,factor) &&
      r.belowRawWarning===below && same(r.priorProbability,prior) && same(r.probability,p) &&
      r.taperApplied===(p!==null && prior-p>1e-12),'mispriced the tapered discount or the refitted cutoff');
    check(same(r.lossChangeVsPrior,live?null:(p-prior)*(p+prior-2*r.target)) &&
      same(r.lossChangeVsHard,live?null:(p-r.hardProbability)*(p+r.hardProbability-2*r.target)),'changed a paired monthly loss');
    verifyHealthWarning(r,prior,'prior',old.candidateDonors);
    verifyHealthWarning(r,p,'candidate',old.candidateDonors);
    if (!live) for(const b of ['primary','replication']) {
      const a=r[b+'Paths'];
      check(a && ['changedVsHard','changedVsPrior','alertChangedVsPrior'].every(k=>Number.isInteger(a[k]) &&
        a[k]>=0 && a[k]<=parent[b].n) && Number.isFinite(a.meanLossChangeVsHard) &&
        Number.isFinite(a.meanLossChangeVsPrior),'lost paired path attribution');
    }
    return {row,p,prior,alert:r.alert,priorAlert:r.priorAlert};
  }).slice(0,-1);
  const {contractions,retained}=verifyHealthResults(t,parent,prices,'taperApplied',check,false);
  const singles=contractions.filter(r=>r.belowRawWarning && (r.healthGroup==='employmentOnly' || r.healthGroup==='creditOnly'));
  const changed=t.months.filter((r:Row)=>!r.excluded && r.taperApplied);
  for (const [key,group] of [['lowRiskSingleDates',singles],['overHalfDates',singles.filter(r=>r.mildZ>spec.mildThreshold)],
    ['changedDates',changed]] as const) {
    check(JSON.stringify(t.diagnosis[key])===JSON.stringify(group.map((r:Row)=>r.date)),'misidentified the blocked or changed months');
  }
  const c=t.diagnosis.recentConcentration;
  const starts=new Set(changed.filter((r:Row)=>r.recent).map((r:Row)=>r.spellStart));
  const focus=starts.size===1?[...starts][0]:null;
  const rest=focus?retained.filter(r=>r.row.start!==focus):retained;
  check(c && c.spellStart===focus && c.n===retained.length-rest.length,'changed the recent concentration test');
  if(focus) verifyWindows(c.withoutSpell,rest,check);
  else check(c.withoutSpell===null,'reported an unsupported recent contraction');
}
