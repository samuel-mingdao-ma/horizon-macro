import type { MacroSnapshot } from './live-data';
import { tally, validatePaired } from './majority-validation.ts';

type Row = MacroSnapshot;
type Certificate = {previousTrough:string; peak:string; announced:string};
const edges = [0,.1,.2,.3,.4,1];
const windows = ['all','rolling120'] as const;
const close = (a:number,b:number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)<1e-9;
const count = (x:number,n:number) => Number.isInteger(x) && x>=0 && x<=n;
const bandOf = (p:number) => [0.1,0.2,0.3,0.4].filter(edge=>p>=edge).length;
const laterDate = (a:string|null,b:string) => !a || b>a ? b : a;

function check(condition: unknown, message:string): asserts condition {
  if (!condition) throw new Error('Segment calibration '+message);
}

export function archivedLabels(history:Row[], certificates:Certificate[]) {
  return history.flatMap(r=>{
    const e=certificates.find(c=>c.previousTrough<r.date && r.date<=c.peak);
    if (!e || r.probability===null) return [];
    const start=new Date(r.date);
    const end=new Date(Date.UTC(start.getUTCFullYear()+1,start.getUTCMonth()+1,0)).toISOString().slice(0,10);
    return [{date:r.date, known:laterDate(end,e.announced), risk:r.probability as number, issuedLossChange:0,
      target:Number(e.peak.slice(0,7)<end.slice(0,7))}];
  }).sort((a,b)=>a.known.localeCompare(b.known));
}

// Advance the information set by actual publication date and by calendar-month maturity.
function checkArchive(t:Row, previous:Row, expansion:Row) {
  const history=new Map<string,Row>(expansion.history.map((r:Row)=>[r.date,r]));
  const records=archivedLabels(expansion.history,t.spec.announcements);
  const earlier=edges.slice(0,-1).map(()=>({n:0,residual:0}));
  let published=0;
  for (const h of [...records].sort((a,b)=>a.date.localeCompare(b.date))) {
    while (published<records.length && records[published].known<h.date) {
      const past=records[published++], b=earlier[bandOf(past.risk)];
      b.n++; b.residual+=past.target-past.risk;
    }
    const b=earlier[bandOf(h.risk)], calibrated=Math.min(1-1e-6,Math.max(1e-6,h.risk+b.residual/(b.n+24)));
    h.issuedLossChange=(calibrated-h.risk)*(calibrated+h.risk-2*h.target);
  }
  const bands=edges.slice(0,-1).map(()=>({n:0, positives:0, sum:0, loss:0, last:null as string|null, known:null as string|null}));
  let cursor=0, last:string|null=null;
  const n=previous.paired.n;
  check(Array.isArray(t.months) && t.months.length===previous.months.length,'lost a mature forecast');
  for (const [i,r] of [...t.months,t.latest].entries()) {
    const live=i===t.months.length, date=live?r.issueDate:r.date, ref=live?previous.latest:previous.months[i];
    check(live ? ['issueDate','featureDate','forecastStart','forecastEnd','refitDate','available'].every(k=>r[k]===ref[k])
      : ['date','recent','target'].every(k=>r[k]===ref[k]) && ['onsetDate','monthsToOnset'].every(k=>r[k]===history.get(date)?.[k]),
      'changed an issue, horizon or outcome');
    while (cursor<records.length && records[cursor].known<date) {
      const h=records[cursor++], b=bands[bandOf(h.risk)];
      b.n++; b.positives+=h.target; b.sum+=h.risk; b.loss+=h.issuedLossChange;
      b.last=laterDate(b.last,h.date); b.known=h.known; last=laterDate(last,h.date);
    }
    check(r.trainingN===cursor && r.lastTrainingIssue===last && r.lastTrainingKnownDate===(cursor?records[cursor-1].known:null),
      'used unavailable labels or changed the training cutoff');
    check(r.probability===ref.probability && r.majorityAlert===(live?ref.voteAlert:ref.observedVote),'changed the uncalibrated reference');
    if (live) {
      const earned=t.earnedCalibration;
      check(earned?.bands?.length===bands.length && earned.activeBands===bands.filter(b=>b.loss<0).length &&
        bands.every((b,j)=>close(earned.bands[j].priorBrierChangeSum,b.loss) && earned.bands[j].active===(b.loss<0)),
        'changed the past performance screen');
      check(Array.isArray(r.bands) && r.bands.length===bands.length && bands.every((b,j)=>{
        const v=r.bands[j];
        return v.index===j && v.lower===edges[j] && v.upper===edges[j+1] && b.n===v.n && b.positives===v.positives &&
          (b.n?close(v.meanRaw,b.sum/b.n):v.meanRaw===null) && close(v.correction,(b.positives-b.sum)/(b.n+24)) &&
          b.last===v.lastIssue && b.known===v.lastKnownDate;
      }),'changed the live band table');
    }
    if (r.probability===null) {
      check(['calibratedProbability','calibratedAlert','calibratedLevelAlert','levelAlert','bandIndex','bandN','bandPositives',
        'bandMeanRaw','bandResidualCorrection','probabilityChange'].every(k=>r[k]===null),'scored an unavailable forecast');
      continue;
    }
    const j=bandOf(r.probability), b=bands[j], delta=(b.positives-b.sum)/(b.n+24);
    const expected=Math.min(1-1e-6,Math.max(1e-6,r.probability+delta));
    check(r.bandIndex===j && r.bandN===b.n && r.bandPositives===b.positives && (b.n?close(r.bandMeanRaw,b.sum/b.n):r.bandMeanRaw===null) &&
      close(r.bandResidualCorrection,delta) && close(r.calibratedProbability,expected) && close(r.probabilityChange,expected-r.probability),
      'changed an as-of calibration or probability');
    check(typeof r.calibratedAlert==='boolean' && (!r.calibratedAlert || 2*ref.support.yes>ref.support.total) &&
      r.donors===ref.support.total && r.calibratedLevelAlert===(Math.round(expected*1e12)>=3e11) &&
      r.levelAlert===(Math.round(r.probability*1e12)>=3e11),'changed the decision or the majority requirement');
    if (!live) check(close(r.brierChange,(expected-r.probability)*(expected+r.probability-2*r.target)) &&
      close(r.earnedBandLossSum,b.loss) && close(r.earnedProbability,b.loss<0?expected:r.probability) &&
      count(r.calibratedAddedAlerts,n-ref.voteCount) && count(r.calibratedRemovedAlerts,ref.voteCount),'changed a monthly score or warning count');
  }
}

export function validateSegment(t:Row,previous:Row,expansion:Row,base:Row) {
  const spec=t?.spec;
  check(spec && spec.id==='expansion-onset-segment-calibration-v1' && spec.parentId===previous.spec.id &&
    spec.priorN===24 && spec.probabilityFloor===1e-6 && Array.isArray(spec.edges) && spec.edges.length===edges.length &&
    edges.every((v,i)=>v===spec.edges[i]) && ['threshold','confirmation','donorMonths','blockMonths','draws','seed','replicationDraws','replicationSeed']
      .every(k=>spec[k]===previous.spec[k]), 'changed the experiment design');
  const certs:Certificate[]=spec.announcements;
  check(Array.isArray(certs) && certs.length>=base.spec.announcements.length &&
    certs.every((a,i)=>a.previousTrough<a.peak && a.peak<a.announced && (!i || certs[i-1].peak<a.previousTrough)) &&
    base.spec.announcements.every((a:Certificate,i:number)=>a.announced===certs[i].announced && a.peak===certs[i].peak && a.previousTrough===certs[i].previousTrough),
    'changed the publicly dated expansion record');
  checkArchive(t,previous,expansion);
  const n=spec.draws, {majority,scoreOnly,calibrated}=t.policies;
  for (const k of windows) {
    const baseWindow=previous.baseline[k], o=t.observed[k];
    const rows:Row[]=t.months.filter((r:Row)=>k==='all'||r.recent);
    const quiet=rows.filter(r=>!r.target), onset=rows.filter(r=>r.target);
    const contribution=(group:Row[])=>group.reduce((s,r)=>s+r.brierChange,0)/rows.length;
    check(Object.keys(baseWindow).every(f=>t.baseline[k][f]===baseWindow[f]) && o.n===rows.length &&
      o.quietN===quiet.length && o.onsetN===onset.length && o.rawBrier===baseWindow.brier && o.rawLogLoss===baseWindow.logLoss &&
      o.levelQuiet===baseWindow.quietAlerts && o.rawQuiet===quiet.filter(r=>r.majorityAlert).length &&
      o.calibratedQuiet===quiet.filter(r=>r.calibratedAlert).length && close(o.quietContribution,contribution(quiet)) &&
      close(o.onsetContribution,contribution(onset)) && close(o.brierChange,contribution(rows)) &&
      close(o.calibratedBrier,o.rawBrier+o.brierChange), 'changed an observed score or false-alert count');
    const old=previous.policies.vote.windows[k];
    for (const f of ['brier','brierDelta','logLoss','ruleQuiet','levelQuiet'])
      check(majority.windows[k][f].every((x:number,i:number)=>close(x,old[f][i])),'changed a reference distribution');
    for (const f of ['brier','logLoss','pairedBrierDelta'])
      check(scoreOnly.windows[k][f].every((x:number,i:number)=>close(x,calibrated.windows[k][f][i])),'changed scores for the fixed-alarm control');
  }
  for (const p of [majority,scoreOnly,calibrated]) {
    const g=p.gates;
    for (const k of [...Object.keys(previous.policies.vote.gates),'pairedBrierAll','pairedBrierRecent','pairedBrierBoth','jointPairedOnly','jointWithPairedBrier'])
      tally(g[k],n,check);
    check(g.joint.passed<=Math.min(g.lead.passed,g.quietBoth.passed,g.brierBoth.passed) &&
      g.jointWithPairedBrier.passed<=Math.min(g.jointPairedOnly.passed,g.joint.passed) &&
      g.jointPairedOnly.passed<=Math.min(g.pairedBrierBoth.passed,g.lead.passed,g.quietBoth.passed),'has inconsistent joint gates');
  }
  check(Object.keys(previous.policies.vote.gates).filter(k=>k!=='jointWithoutLostOtherLead')
    .every(k=>majority.gates[k].passed===previous.policies.vote.gates[k].passed) &&
    ['lead','quietBoth','quietObserved','quietMatched'].every(k=>scoreOnly.gates[k].passed===majority.gates[k].passed),
    'changed the majority benchmark or fixed warning decisions');
  validatePaired(t.paired,majority.gates.joint,calibrated.gates.joint,n,check);
  const r=t.replication;
  check(r.seed===spec.replicationSeed && r.n===spec.replicationDraws && r.majorityJoint.passed===previous.replication.voteJoint.passed,
    'changed the independent replicate');
  validatePaired(r.paired,r.majorityJoint,r.calibratedJoint,r.n,check);
  const episodes=t.episodes;
  check(episodes.length===previous.episodes.length && episodes.every((e:Row,i:number)=>{
    const old=previous.episodes[i];
    return e.coverage===old.coverage && e.onsetDate===old.onsetDate && e.observedMajorityLead===old.observedVoteLead &&
      e.observedLevelLead===old.observedLevelLead && e.majorityMisses===old.voteMisses && e.earlier+e.equal+e.later===n &&
      ['earlier','equal','later','calibratedMisses'].every(f=>count(e[f],n));
  }),'changed episode coverage or warning timing');
  const c=t.completeCycles;
  check(c && count(c.trainingN,t.latest.trainingN) && count(c.cycleCount,certs.length),'has invalid complete-cycle coverage');
  validatePaired(c.paired,majority.gates.joint,c.gates.joint,n,check);
  validatePaired(c.replication.paired,r.majorityJoint,c.replication.calibratedJoint,r.n,check);
  const earned=t.earnedCalibration;
  const live=t.latest, issued=earned.latest;
  check(['issueDate','featureDate','forecastStart','forecastEnd','refitDate','available','probability','majorityAlert']
    .every(k=>issued[k]===live[k]) && (live.available ?
    close(issued.calibratedProbability,earned.bands[live.bandIndex].active?live.calibratedProbability:live.probability) :
    issued.calibratedProbability===null && issued.calibratedAlert===null),'changed the live forecast under the past performance screen');
  validatePaired(earned.paired,majority.gates.joint,earned.gates.joint,n,check);
  validatePaired(earned.replication.paired,r.majorityJoint,earned.replication.calibratedJoint,r.n,check);
  for (const k of windows) {
    const rows:Row[]=t.months.filter((m:Row)=>k==='all'||m.recent);
    const loss=rows.reduce((s,m)=>s+(m.earnedProbability-m.target)**2,0)/rows.length;
    check(close(earned.observed[k].calibratedBrier,loss),'changed the scored results of the past performance screen');
  }
}
