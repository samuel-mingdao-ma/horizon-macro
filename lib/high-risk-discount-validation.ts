import type {MacroSnapshot as Row} from './live-data';
import {tally,validatePaired} from './majority-validation.ts';

const methods=['light','discount','deep','smooth'] as const;
const windows=['all','rolling120'] as const;
const close=(a:number,b:number)=>Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)<1e-9;
const strengths={light:.125,discount:.25,deep:.5,smooth:.25};
function check(condition:unknown,reason:string): asserts condition {
  if (!condition) throw new Error('High-risk discount '+reason);
}

function checkOrigins(trial:Row,high:Row,majority:Row) {
  check(Array.isArray(trial.months) && trial.months.length===majority.months.length,'lost a mature expansion forecast');
  for (const [index,r] of [...trial.months,trial.latest].entries()) {
    const live=index===trial.months.length, parent=live?high.latest:high.months[index], base=live?majority.latest:majority.months[index];
    const dates=live?['issueDate','available','forecastStart','forecastEnd','refitDate']:['date','recent','target','onsetDate','monthsToOnset'];
    check(dates.every(k=>r[k]===parent[k]) &&
      ['votes','observedSignals','claimsRising','creditTightening','permitsSlowing','featureDate','lagFeatureDate',
        'probability','levelAlert','majorityAlert'].every(k=>r[k]===parent[k]),'changed a dated input, outcome or benchmark');
    if (r.probability===null) {
      check(live && !r.available && methods.every(k=>r[k+'Probability']===null) && r.eligible===null &&
        ['discountLevelAlert','discountPointAlert','discountAlert','lightAlert','deepAlert','smoothAlert','majoritySupportYes','discountSupportYes'].every(k=>r[k]===null),
        'issued a score or decision without a forecast');
      continue;
    }
    const p=r.probability, eligible=p>=.4 && r.observedSignals===3 && r.votes<=1;
    check(r.eligible===eligible,'changed the eligibility screen');
    for (const m of methods) {
      const adjustment=m==='smooth'?.25*(p-.4):strengths[m]*p;
      check(close(r[m+'Probability'],eligible?p-adjustment:p),'changed an eligible probability or discounted a retained month');
    }
    check(r.donors===base.support.total && r.majoritySupportYes===base.support.yes && r.discountSupportYes===base.support.yes &&
      r.discountPointAlert===(live?base.baseAlert:base.observedBase) && r.discountLevelAlert===r.levelAlert &&
      r.discountAlert===r.majorityAlert && r.lightAlert===r.majorityAlert && r.smoothAlert===r.majorityAlert && typeof r.deepAlert==='boolean',
      'changed a warning invariant or its majority confirmation');
  }
}

function checkWindow(trial:Row,majority:Row,k:typeof windows[number]) {
  const rows:Row[]=trial.months.filter((r:Row)=>k==='all'||r.recent), n=rows.length;
  const high=rows.filter(r=>r.probability>=.4), selected=high.filter(r=>r.eligible);
  const cohort=trial.cohorts[k], o=trial.observed[k], b=majority.baseline[k];
  check(Object.keys(b).every(key=>trial.baseline[k][key]===b[key]) && o.n===n && o.quietN===b.quietN && o.onsetN===n-b.quietN &&
    cohort.highN===high.length && cohort.eligibleN===selected.length && cohort.eligibleQuiet===selected.filter(r=>r.target===0).length &&
    cohort.eligibleOnset===selected.filter(r=>r.target===1).length && cohort.retainedHighN===high.length-selected.length &&
    cohort.incompleteHighN===high.filter(r=>r.observedSignals<3).length,'changed the evaluation window or eligible cohort');
  const avg=(fn:(r:Row)=>number)=>rows.reduce((total,r)=>total+fn(r),0)/n;
  check(close(o.rawBrier,b.brier) && o.levelQuiet===b.quietAlerts && o.rawQuiet===rows.filter(r=>!r.target&&r.majorityAlert).length,
    'changed original scores or warning counts');
  for (const m of methods) {
    check(close(o[m+'Brier'],avg(r=>(r[m+'Probability']-r.target)**2)),'changed a policy score');
    check(o[m+'Quiet']===rows.filter(r=>!r.target&&r[m+'Alert']).length,'changed an observed false-alarm count');
  }
  const diff=(r:Row)=>(r.discountProbability-r.probability)*(r.discountProbability+r.probability-2*r.target);
  check(close(o.brierChange,avg(diff)) && close(o.quietContribution,avg(r=>!r.target?diff(r):0)) &&
    close(o.onsetContribution,avg(r=>r.target?diff(r):0)),'changed the Brier decomposition');
}

function checkGates(policies:Row,n:number) {
  for (const method of ['majority','scoreOnly',...methods]) {
    const gates=policies?.[method]?.gates;
    check(gates,'lost a policy');
    for (const k of windows) {
      const w=policies[method].windows?.[k];
      for (const field of ['brier','pairedBrierDelta','ruleQuiet','levelQuiet']) {
        const q=w?.[field];
        check(Array.isArray(q) && q.length===3 && q.every(Number.isFinite) && q[0]<=q[1] && q[1]<=q[2],
          'lost a simulation distribution');
        if (field==='levelQuiet' || (field==='ruleQuiet' && method!=='deep'))
          check(q.every((x:number,i:number)=>x===policies.majority.windows[k][field][i]),'changed the false-alarm distribution');
      }
    }
    for (const field of ['brierBoth','brierAll','brierRecent','lead','quietAll','quietRecent','quietBoth','quietMatched','quietObserved',
      'joint','jointPairedOnly','jointWithPairedBrier','pairedBrierAll','pairedBrierRecent','pairedBrierBoth']) tally(gates[field],n,check);
    check(gates.joint.passed<=Math.min(gates.lead.passed,gates.quietBoth.passed,gates.brierBoth.passed) &&
      gates.jointWithPairedBrier.passed<=Math.min(gates.joint.passed,gates.jointPairedOnly.passed) &&
      gates.jointPairedOnly.passed<=Math.min(gates.pairedBrierBoth.passed,gates.lead.passed,gates.quietBoth.passed),'has inconsistent joint gates');
    if (method!=='deep') check(['lead','quietAll','quietRecent','quietObserved','quietMatched','quietBoth']
      .every(k=>gates[k].passed===policies.majority.gates[k].passed),'changed the level-preserving policy warnings');
  }
  check(Object.keys(policies.discount.gates).every(k=>policies.discount.gates[k].passed===policies.scoreOnly.gates[k].passed),
    'changed the score-only control');
}

export function validateDiscount(trial:Row,snapshot:Row) {
  const {highRiskTrial:high,majorityTrial:majority}=snapshot, spec=trial?.spec;
  check(spec && spec.id==='expansion-onset-high-risk-discount-v1' && spec.parentId===high.spec.id && spec.majorityId===majority.spec.id &&
    spec.highThreshold===.4 && spec.discount===.25 && spec.lightDiscount===.125 && spec.deepDiscount===.5 &&
    spec.maxVotes===1 && spec.minObserved===3 && spec.signalLookbackMonths===3 && spec.featureLagMonths===2 &&
    ['threshold','donorMonths','blockMonths','confirmation','draws','seed','replicationDraws','replicationSeed'].every(k=>spec[k]===majority.spec[k]),'changed the study design');
  checkOrigins(trial,high,majority);
  for (const k of windows) checkWindow(trial,majority,k);
  const rep=trial.replication;
  check(rep.n===spec.replicationDraws && rep.seed===spec.replicationSeed,'changed the independent seed or sample size');
  for (const [result,n] of [[trial,spec.draws],[rep,rep.n]] as const) {
    checkGates(result.policies,n);
    validatePaired(result.paired,result.policies.majority.gates.joint,result.policies.discount.gates.joint,n,check);
  }
  check(trial.policies.majority.gates.joint.passed===majority.policies.vote.gates.joint.passed &&
    rep.policies.majority.gates.joint.passed===majority.replication.voteJoint.passed,'changed the majority comparator');
  check(trial.episodes.length===majority.episodes.length && trial.episodes.every((e:Row,i:number)=>{
    const ref=majority.episodes[i];
    return e.onsetDate===ref.onsetDate && e.observedLevelLead===ref.observedLevelLead &&
      e.observedMajorityLead===ref.observedVoteLead && e.observedDiscountLead===ref.observedVoteLead &&
      e.discountMisses===ref.voteMisses && e.equal===spec.draws && e.earlier===0 && e.later===0 &&
      e.observedDeepLead===(Math.max(0,...trial.months.filter((r:Row)=>r.target===1&&r.onsetDate===ref.onsetDate&&r.deepAlert)
        .map((r:Row)=>r.monthsToOnset)) || null);
  }),'changed a first warning');
}
