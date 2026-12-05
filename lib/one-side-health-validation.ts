import type {MacroSnapshot as Row} from './live-data';
import {names, same, verifyWindows} from './permit-replay-validation.ts';
import {evidenceFields} from './risk-ramp-validation.ts';
import {tally, validatePaired} from './majority-validation.ts';

const groups = ['employmentOnly','creditOnly','both','neither','missing'] as const;
const banks = ['primary','replication'] as const;
const healthEvidence = [
  ...evidenceFields,'date','issueDate','target','recent','spellStart','excluded','eligible','windowStart','windowEnd',
  'rawProbability','hardProbability','pilotRelativeCut','candidateDonors','positiveDonors','informativeSpells','multiSupported',
  'levelAlert','singleDonorStart','singleDonorKnownFrom','singleDonorChoice','jointlyHealthy','vintageAsOf',
  'effectiveClaimsRank','effectiveCreditRank','claimsRankSource','creditRankSource','rankClaimsLevel','rankCreditLevel',
  ...['employmentProxy','creditProxy'].flatMap(side=>['Rank','Level','Vintage','Source','SourceUrl','ConfirmationUrl','ReferenceN','Below','Equal'].map(k=>side+k)),
];
function check(ok:unknown, message:string):asserts ok {
  if (!ok) throw new Error('One-side health '+message);
}

function checkDirection(r:Row) {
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
  check(Array.isArray(t.months) && t.months.length===parent.months.length,'lost forecast origins');
  const scored=[...t.months,t.latest].map((r:Row,i:number)=>{
    const live=i===t.months.length, old=live?parent.latest:parent.months[i], ref=live?input.latest:input.months[i];
    check(r && healthEvidence.every(k=>r[k]===old[k]) && names.every(k=>r.votesByWidth?.[k]===old.votesByWidth[k]),
      'changed the base forecasts, rankings, ballot history or exclusions');
    checkDirection(r);
    const eligible=r.otherNonWorsening===true && r.eligible;
    const supported=eligible && (r.informativeSpells===1 || r.multiSupported);
    const cut=eligible ? .5*r.pilotRelativeCut : 0;
    const raw=r.rawProbability, prior=old.probability;
    const p=raw===null?null:supported?Math.min(prior,raw*(1-cut*Math.min(raw/.40,1))):prior;
    check(r.oneSideEligible===eligible && r.oneSideSupported===supported && same(r.oneSideRelativeCut,cut) &&
      r.oneSideApplied===(p!==null && prior-p>1e-12) && same(r.probability,p) && same(r.priorProbability,prior) &&
      same(r.lossChangeVsPrior,live?null:(p-prior)*(p+prior-2*r.target)) &&
      same(r.lossChangeVsHard,live?null:(p-r.hardProbability)*(p+r.hardProbability-2*r.target)), 'mispriced the half-weight discount or its loss');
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
    return {row:{source:ref,start:r.spellStart,candidate:[],previous:[]},p,prior,alert:r.alert,priorAlert:r.priorAlert};
  }).slice(0,-1);
  const retained=scored.filter((_,i)=>!t.months[i].excluded);
  verifyWindows(t.observed,retained,check);
  verifyWindows(t.inclusive,scored,check);
  const rows:Row[]=t.months.filter((r:Row)=>!r.excluded), contractions=rows.filter(r=>r.spellStart);
  const diag=t.diagnosis, spells=new Set(contractions.map(r=>r.spellStart));
  check(diag && diag.retained===rows.length && diag.contraction===contractions.length && diag.spells===spells.size &&
    diag.changedVsPrior===rows.filter(r=>r.oneSideApplied).length && diag.changedVsHard===t.observed.all.changedVsHard,'changed cohort coverage');
  for (const key of groups) {
    const g=contractions.filter(r=>r.healthGroup===key), positives=g.filter(r=>r.target===1), actual=diag.groups[key];
    check(actual && actual.n===g.length && actual.positiveN===positives.length && same(actual.rate,g.length?positives.length/g.length:null) &&
      actual.spells===new Set(g.map(r=>r.spellStart)).size && actual.positiveSpells===new Set(positives.map(r=>r.spellStart)).size &&
      actual.nonWorsening===g.filter(r=>r.otherNonWorsening===true).length && actual.eligible===g.filter(r=>r.oneSideEligible).length &&
      actual.supported===g.filter(r=>r.oneSideSupported).length && actual.changed===g.filter(r=>r.oneSideApplied).length,'misstated subgroup outcomes or eligibility');
  }
  check(diag.bySpell?.length===spells.size,'lost a retained contraction');
  for (const start of spells) {
    const g=contractions.filter(r=>r.spellStart===start), s=diag.bySpell.find((x:Row)=>x.spellStart===start);
    check(s && s.n===g.length && s.changedVsPrior===g.filter(r=>r.oneSideApplied).length &&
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
    check(e.onsetDate===old.onsetDate && e.priorLead===old.lead && e.levelLead===old.levelLead && e.lead===(lead.length?Math.max(...lead):null),'changed a warning lead');
  }
  for(const b of banks){
    const bank=t[b], old=parent[b];
    check(bank && bank.n===old.n && bank.seed===old.seed && bank.requiredPasses===old.requiredPasses,'changed the simulated paths');
    const g=bank.gates;
    for(const key of Object.keys(old.gates)) tally(g?.[key],bank.n,check);
    check(g.priorJoint.passed===old.gates.joint.passed && g.joint.passed<=Math.min(g.scores.passed,g.quiet.passed,g.lead.passed) &&
      g.scores.passed<=Math.min(g.fullBetter.passed,g.recentBetter.passed,g.earlyNoWorse.passed),'changed a joint gate');
    validatePaired(bank.pairedVsPrior,g.priorJoint,g.joint,bank.n,check);
  }
}
