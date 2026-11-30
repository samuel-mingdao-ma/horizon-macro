import type {MacroSnapshot as Row} from './live-data';
import {tally, validatePaired} from './majority-validation.ts';
import {archivedLabels} from './segment-calibration-validation.ts';

const periods = ['all','rolling120'] as const;
const pairs = ['claimsCredit','claimsPermits','creditPermits'] as const;
const signals = [
  ['claims','claimsGrowth12','lagClaimsGrowth12','claimsRising'],
  ['credit','credit','lagCredit','creditTightening'],
  ['permits','permitGrowth6','lagPermitGrowth6','permitsSlowing'],
] as const;
const close = (a:number,b:number) => Number.isFinite(a) && Math.abs(a-b)<1e-9;
const same = (a:number|null,b:number|null) => a===null || b===null ? a===b : close(a,b);
function check(condition:unknown, reason:string): asserts condition {
  if (!condition) throw new Error('High-risk signal study '+reason);
}
function month(date:string,offset:number) {
  const d=new Date(date);
  return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+offset,1)).toISOString().slice(0,10);
}
function median(values:number[]) {
  if (!values.length) return null;
  const sorted=[...values].sort((a,b)=>a-b), mid=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2;
}
function checkCohort(group:Row, rows:Row[]) {
  const counts=[0,1,2,3].map(n=>rows.filter(r=>r.votes===n).length);
  const episodes=[...new Set(rows.map(r=>r.onsetDate).filter(Boolean))].sort();
  check(group.n===rows.length && group.twoVotes===counts[2]+counts[3] && group.threeVotes===counts[3] &&
    group.partial===rows.filter(r=>r.observedSignals<3).length && JSON.stringify(group.voteCounts)===JSON.stringify(counts) &&
    JSON.stringify(group.episodes)===JSON.stringify(episodes),'changed the high-risk cohort');
  for (const [name,field,,flag] of signals) {
    const stat=group.signals[name], deltas=rows.map(r=>r[name+'Delta']).filter(x=>x!==null);
    const levels=rows.map(r=>r[field]).filter(x=>x!==null);
    check(stat.n===deltas.length && stat.worse===rows.filter(r=>r[flag]===true).length &&
      same(stat.medianChange,median(deltas)) && same(stat.medianLevel,median(levels)) &&
      same(stat.meanChange,deltas.length?deltas.reduce((s,v)=>s+v,0)/deltas.length:null),'changed a signal distribution');
  }
}

export function validateHighRisk(t:Row, snapshot:Row) {
  const {segmentTrial:parent,majorityTrial:majority,confirmationTrial:confirmation,expansionTrial:expansion}=snapshot;
  const spec=t?.spec;
  check(spec?.id==='expansion-onset-high-risk-breadth-v1' && spec.parentId===parent.spec.id && spec.majorityId===majority.spec.id &&
    spec.highThreshold===.4 && spec.minVotes===2 && spec.signalLookbackMonths===3 && spec.featureLagMonths===2 &&
    ['threshold','confirmation','priorN','probabilityFloor','donorMonths','blockMonths','draws','seed','replicationDraws','replicationSeed']
      .every(k=>spec[k]===parent.spec[k]),'changed the study design');
  const labels=archivedLabels(expansion.history,parent.spec.announcements);
  const dated=new Map<string,Row>(confirmation.history.map((r:Row)=>[r.date,r]));
  const first=confirmation.history[0].date;
  let cursor=0, highN=0, positives=0, sum=0, lastIssue:string|null=null, lastKnown:string|null=null;
  check(Array.isArray(t.months) && t.months.length===parent.months.length,'lost a mature forecast');
  for (const [i,r] of [...t.months,t.latest].entries()) {
    const live=i===t.months.length, date=live?r.issueDate:r.date, ref=live?parent.latest:parent.months[i];
    const evidence=live?confirmation.latest:dated.get(date);
    const fields=live?['issueDate','available','refitDate','forecastStart','forecastEnd']:['date','recent','target','onsetDate','monthsToOnset'];
    check(evidence && fields.every(k=>r[k]===ref[k]) && r.probability===ref.probability &&
      r.featureDate===month(date,-2) && r.lagFeatureDate===month(date,-5),'changed issue dates, outcomes or the raw forecast');
    for (const [name,field,lag,flag] of signals) {
      const a=r[field], b=r[lag], delta=a===null||b===null?null:a-b;
      check(same(a,evidence[field]) && (date<month(first,3) || same(b,evidence[lag])) &&
        same(r[name+'Delta'],delta) && r[flag]===(delta===null?null:name==='permits'?delta<0:delta>0),'changed a dated signal');
    }
    const [jobs,credit,permits]=signals.map(s=>r[s[3]]);
    check(r.votes===[jobs,credit,permits].filter(f=>f===true).length &&
      r.observedSignals===[jobs,credit,permits].filter(f=>f!==null).length,'changed the vote count');
    while (cursor<labels.length && labels[cursor].known<date) {
      const h=labels[cursor++];
      if (h.risk<.4) continue;
      highN++; positives+=h.target; sum+=h.risk; lastKnown=h.known;
      if (!lastIssue || h.date>lastIssue) lastIssue=h.date;
    }
    const correction=(positives-sum)/(highN+spec.priorN);
    check(r.trainingN===cursor && r.highBandN===highN && r.highBandPositives===positives &&
      same(r.highBandMeanRaw,highN?sum/highN:null) && r.highBandLastIssue===lastIssue &&
      r.highBandLastKnownDate===lastKnown && close(r.highBandCorrection,correction),'used unavailable outcomes or changed the high band');
    const raw=r.probability, bump=raw===null?null:Math.max(raw,Math.min(1-spec.probabilityFloor,raw+correction));
    const apply:Record<string,boolean>={gated:r.votes>=2,ungated:true,allThree:r.votes===3,
      claimsCredit:jobs&&credit,claimsPermits:jobs&&permits,creditPermits:credit&&permits};
    for (const [policy,on] of Object.entries(apply))
      check(same(r[policy+'Probability'],raw!==null && raw>=.4 && on?bump:raw),'changed a conditional probability');
    check(r.majorityAlert===ref.majorityAlert && r.gatedAlert===r.majorityAlert && r.levelAlert===ref.levelAlert,'changed a warning');
  }

  for (const k of periods) {
    const rows:Row[]=t.months.filter((r:Row)=>k==='all'||r.recent), quiet=rows.filter(r=>!r.target);
    const high=rows.filter(r=>r.probability>=.4), o=t.observed[k], b=majority.baseline[k];
    checkCohort(t.groups[k].onset,high.filter(r=>r.target)); checkCohort(t.groups[k].quiet,high.filter(r=>!r.target));
    const avg=(fn:(r:Row)=>number)=>rows.reduce((s,r)=>s+fn(r),0)/rows.length;
    check(Object.keys(b).every(f=>t.baseline[k][f]===b[f]) && o.n===rows.length && o.quietN===quiet.length &&
      o.onsetN===rows.length-quiet.length && o.rawQuiet===quiet.filter(r=>r.majorityAlert).length &&
      o.gatedQuiet===o.rawQuiet && o.levelQuiet===b.quietAlerts && close(o.rawBrier,b.brier),'changed the reference scores or false alarms');
    for (const name of ['gated','ungated','allThree',...pairs]) {
      const score=avg(r=>(r[name+'Probability']-r.target)**2);
      check(close(o[name+'Brier'],score) && o['changed'+name[0].toUpperCase()+name.slice(1)]===rows.filter(r=>r[name+'Probability']!==r.probability).length,
        'changed an observed probability score');
    }
    for (const pair of pairs)
      check(close(t.pairs[pair].observed[k].brier,o[pair+'Brier']) && close(t.pairs[pair].observed[k].brierChange,o[pair+'Brier']-o.rawBrier),'changed a named pair');
    const u=(r:Row)=>r.gatedProbability-r.probability, delta=(r:Row)=>u(r)*(r.gatedProbability+r.probability-2*r.target);
    const mag=t.magnitude.observed[k];
    check(close(o.quietContribution,avg(r=>r.target?0:delta(r))) && close(o.onsetContribution,avg(r=>r.target?delta(r):0)) &&
      close(mag.linear,avg(r=>2*u(r)*(r.probability-r.target))) && close(mag.quadratic,avg(r=>u(r)**2)) &&
      close(o.brierChange,mag.linear+mag.quadratic),'changed the loss decomposition');
  }
  const n=spec.draws, g=t.policies.gated.gates, base=t.policies.majority.gates, rep=t.replication;
  for (const name of ['gated','majority','scoreOnly','allThree','ungated']) {
    const gates=t.policies[name].gates;
    for (const key of Object.keys(g)) tally(gates[key],n,check);
    check(['lead','quietAll','quietRecent','quietBoth','quietMatched','quietObserved'].every(key=>gates[key].passed===majority.policies.vote.gates[key].passed) &&
      gates.jointWithPairedBrier.passed<=Math.min(gates.pairedBrierBoth.passed,gates.joint.passed),'changed warning gates or a joint count');
  }
  check(base.joint.passed===majority.policies.vote.gates.joint.passed && rep.majorityJoint.passed===majority.replication.voteJoint.passed &&
    rep.seed===spec.replicationSeed && rep.n===spec.replicationDraws,'changed the simulation reference');
  validatePaired(t.paired,base.joint,g.joint,n,check);
  validatePaired(rep.paired,rep.majorityJoint,rep.gatedJoint,rep.n,check);
  for (const key of ['scoreOnlyJoint','ungatedJoint','allThreeJoint','pairedBrierBoth','jointWithPairedBrier']) tally(rep[key],rep.n,check);
  for (const pair of pairs) {
    for (const key of ['joint','jointWithPairedBrier','pairedBrierBoth']) tally(t.pairs[pair][key],n,check);
    tally(t.pairs[pair].replicationJoint,rep.n,check);
  }
  for (const [m,size] of [[t.magnitude.primary,n],[t.magnitude.replication,rep.n]] as const) {
    check(m.n===size && ['nonnegativeAll','nonnegativeRecent','nonnegativeBoth','positiveBoth'].every(k=>Number.isInteger(m[k]) && m[k]>=0 && m[k]<=size) &&
      m.positiveBoth<=m.nonnegativeBoth && m.nonnegativeBoth<=Math.min(m.nonnegativeAll,m.nonnegativeRecent),'changed the magnitude test');
  }
  check(t.episodes.length===majority.episodes.length && t.episodes.every((e:Row,i:number)=>{
    const prev=majority.episodes[i];
    return e.onsetDate===prev.onsetDate && e.coverage===prev.coverage && e.observedLevelLead===prev.observedLevelLead &&
      e.observedGatedLead===prev.observedVoteLead && e.observedMajorityLead===prev.observedVoteLead && e.equal===n &&
      e.earlier===0 && e.later===0 && e.majorityMisses===prev.voteMisses && e.gatedMisses===prev.voteMisses;
  }),'changed the episode timing');
}
