import type {MacroSnapshot as Row} from './live-data';
import {names, same, verifyWindows, type Price} from './permit-replay-validation.ts';
import {evidenceFields} from './risk-ramp-validation.ts';
import {tally, validatePaired} from './majority-validation.ts';

const banks = ['primary','replication'] as const;
const healthEvidence = [
  ...evidenceFields,'date','issueDate','target','recent','spellStart','excluded','eligible','windowStart','windowEnd',
  'rawProbability','hardProbability','pilotRelativeCut','candidateDonors','positiveDonors','informativeSpells','multiSupported',
  'levelAlert','singleDonorStart','singleDonorKnownFrom','singleDonorChoice','jointlyHealthy','vintageAsOf',
  'effectiveClaimsRank','effectiveCreditRank','claimsRankSource','creditRankSource','rankClaimsLevel','rankCreditLevel',
  ...['employmentProxy','creditProxy'].flatMap(side=>['Rank','Level','Vintage','Source','SourceUrl','ConfirmationUrl','ReferenceN','Below','Equal'].map(k=>side+k)),
];
type Check = (ok:unknown,message:string)=>void;

// Rebuild the scorecards from the parent prices and each study's separately verified eligibility rule.
export function verifyDiscountReplay(t:Row,parent:Row,input:Row,field:'oneSide'|'mild',weight:number,
  qualifies:(r:Row,prior:Row)=>boolean, check:Check) {
  return verifyHealthReplay(t,parent,input,field+'Applied',(r,old)=>{
    const eligible=qualifies(r,old) && r.eligible;
    const supported=eligible && (r.informativeSpells===1 || r.multiSupported);
    const cut=eligible ? weight*r.pilotRelativeCut : 0;
    const raw=r.rawProbability, prior=old.probability;
    const p=raw===null?null:supported?Math.min(prior,raw*(1-cut*Math.min(raw/.40,1))):prior;
    check(r[field+'Eligible']===eligible && r[field+'Supported']===supported && same(r[field+'RelativeCut'],cut) &&
      r[field+'Applied']===(p!==null && prior-p>1e-12), 'misapplied the conditional discount');
    return p;
  },check).contractions;
}

// A gated experiment can revoke an earlier discount. Verify its policy price separately
// while sharing the same target windows, paired paths, calendar leads and false-alarm caps.
export function verifyHealthReplay(t:Row,parent:Row,input:Row,changedField:string,
  price:(r:Row,old:Row,i:number)=>number|null,check:Check) {
  check(Array.isArray(t.months) && t.months.length===parent.months.length,'lost forecast origins');
  const scored=[...t.months,t.latest].map((r:Row,i:number)=>{
    const live=i===t.months.length, old=live?parent.latest:parent.months[i], ref=live?input.latest:input.months[i];
    check(r && healthEvidence.every(k=>r[k]===old[k]) && names.every(k=>r.votesByWidth?.[k]===old.votesByWidth[k]),
      'changed the base forecasts, rankings, ballot history or exclusions');
    const prior=old.probability, p=price(r,old,i);
    check(same(r.probability,p) && same(r.priorProbability,prior) &&
      same(r.lossChangeVsPrior,live || p===null?null:(p-prior)*(p+prior-2*r.target)) &&
      same(r.lossChangeVsHard,live || p===null?null:(p-r.hardProbability)*(p+r.hardProbability-2*r.target)), 'mispriced the conditional discount or its loss');
    check(r.priorAlert===old.alert && r.priorSupportYes===old.candidateSupportYes,'changed the matched warning');
    if (p===null) check(r.alert===null && r.candidateSupportYes===null && r.candidatePointAlert===null && r.candidateLevelAlert===null,'issued an unavailable warning');
    else {
      const units=Math.round(1e12*p);
      const veto=units>=3e11 && units<3.2e11 && (r.observedSignals!==3 || r.votes<2);
      check(r.candidateLevelAlert===(units>=3e11) && typeof r.candidatePointAlert==='boolean' &&
        (!r.candidateLevelAlert || r.candidatePointAlert) && Number.isInteger(r.candidateSupportYes) &&
        r.candidateSupportYes>=0 && r.candidateSupportYes<=r.candidateDonors &&
        r.alert===(r.candidatePointAlert && 2*r.candidateSupportYes>r.candidateDonors && !veto),'lost the warning majority or veto');
      for (const lag of [1,3]) {
        const before=r['lag'+lag+'Probability'];
        check(same(r['change'+lag+'m'],before===null?null:p-before),'mispriced a lagged probability');
      }
    }
    if (!live) for (const b of banks) {
      const a=r[b+'Paths'];
      check(a && ['changedVsHard','changedVsPrior','alertChangedVsPrior'].every(k=>Number.isInteger(a[k]) && a[k]>=0 && a[k]<=parent[b].n) &&
        Number.isFinite(a.meanLossChangeVsPrior) && Number.isFinite(a.meanLossChangeVsHard),'lost path attribution');
    }
    if (live || p===null) {
      check(live,'lost a scored probability');
      return null;
    }
    return {row:{source:ref,start:r.spellStart,candidate:[],previous:[]},p,prior,alert:r.alert,priorAlert:r.priorAlert};
  }).filter(r=>r!==null);
  return verifyHealthResults(t,parent,scored,changedField,check, true);
}

export function verifyHealthResults(t:Row,parent:Row,scored:Price[],changedField:string,check:Check, sameTraining:boolean) {
  const retained=scored.filter((_,i)=>!t.months[i].excluded);
  verifyWindows(t.observed,retained,check);
  verifyWindows(t.inclusive,scored,check);
  const rows:Row[]=t.months.filter((r:Row)=>!r.excluded), contractions=rows.filter(r=>r.spellStart);
  const diag=t.diagnosis, spells=new Set(contractions.map(r=>r.spellStart));
  check(diag && diag.retained===rows.length && diag.contraction===contractions.length && diag.spells===spells.size &&
    diag.changedVsPrior===rows.filter(r=>r[changedField]).length && diag.changedVsHard===t.observed.all.changedVsHard,'changed cohort coverage');
  check(diag.bySpell?.length===spells.size,'lost a retained contraction');
  for (const start of spells) {
    const g=contractions.filter(r=>r.spellStart===start), s=diag.bySpell.find((x:Row)=>x.spellStart===start);
    check(s && s.n===g.length && s.changedVsPrior===g.filter(r=>r[changedField]).length &&
      ['lossChangeVsPrior','lossChangeVsHard'].every(k=>same(s[k],g.reduce((a,r)=>a+r[k],0))),'misstated spell contribution');
  }
  const c=t.concentration;
  const ordered=diag.bySpell.filter((s:Row)=>s.changedVsPrior).sort((a:Row,b:Row)=>
    Math.abs(b.lossChangeVsPrior)-Math.abs(a.lossChangeVsPrior) || a.spellStart.localeCompare(b.spellStart));
  if (ordered.length) {
    check(c?.spellStart===ordered[0].spellStart && c.n===ordered[0].n,'selected the wrong concentration test');
    verifyWindows(c.withoutSpell,retained.filter(r=>r.row.start!==c.spellStart),check);
  } else check(c?.spellStart===null && c.n===0 && c.withoutSpell===null,'reported a nonexistent concentration');
  check(t.episodes?.length===parent.episodes.length,'lost a recession onset');
  for(const [i,e] of t.episodes.entries()){
    const old=parent.episodes[i], lead=scored.filter(r=>r.alert && r.row.source.target && r.row.source.onsetDate===old.onsetDate).map(r=>r.row.source.monthsToOnset);
    const prior=scored.filter(r=>r.priorAlert && r.row.source.target && r.row.source.onsetDate===old.onsetDate).map(r=>r.row.source.monthsToOnset);
    check(e.onsetDate===old.onsetDate && e.priorLead===(prior.length?Math.max(...prior):null) && (!sameTraining || e.priorLead===old.lead) && e.levelLead===old.levelLead && e.lead===(lead.length?Math.max(...lead):null),'changed a warning lead');
  }
  for(const b of banks){
    const bank=t[b], old=parent[b];
    check(bank && bank.n===old.n && bank.seed===old.seed && bank.requiredPasses===old.requiredPasses,'changed the simulated paths');
    const g=bank.gates;
    for(const key of Object.keys(old.gates)) tally(g?.[key],bank.n,check);
    check((!sameTraining || g.priorJoint.passed===old.gates.joint.passed) && g.joint.passed<=Math.min(g.scores.passed,g.quiet.passed,g.lead.passed) &&
      g.scores.passed<=Math.min(g.fullBetter.passed,g.recentBetter.passed,g.earlyNoWorse.passed),'changed a joint gate');
    validatePaired(bank.pairedVsPrior,g.priorJoint,g.joint,bank.n,check);
  }
  return {contractions,retained};
}
