import type { MacroSnapshot } from './live-data';
import { tally, validatePaired } from './majority-validation.ts';

type Row = MacroSnapshot;
const periods = ['all','rolling120'] as const;
const scores = ['brier','brierDelta','logLoss','logLossDelta','pairedBrierDelta','pairedLogLossDelta'] as const;
const close = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)<1e-10;
const isCount = (a: number, n: number) => Number.isInteger(a) && a>=0 && a<=n;
const validRisk = (v: number) => Number.isFinite(v) && v>0 && v<1;
const sameQuantiles = (a: number[], b: number[]) => Array.isArray(a) && a.length===3 && a.every((v,i)=>close(v,b[i]));

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error('Average risk ' + message);
}
function checkReading(r: Row, original: Row, live: boolean) {
  const raw = original.probability;
  const majority = live ? original.voteAlert : original.observedVote;
  check(r.probability===raw && r.majorityAlert===majority, 'changed the previous forecast or warning');
  if (raw===null) {
    check(['averageProbability','probabilityChange','averageAlert','averageLevelAlert','levelAlert',
      'symmetricProbability','symmetricAlert','symmetricLevelAlert'].every(k=>r[k]===null), 'used unavailable inputs');
    return;
  }
  check(validRisk(raw) && validRisk(r.averageProbability) && validRisk(r.symmetricProbability) &&
    close(r.probabilityChange,r.averageProbability-raw) && r.donors===original.support?.total &&
    r.levelAlert===(Math.round(raw*1e12)>=3e11), 'changed the observed reference or donor count');
  for (const [p,level,alert] of [['averageProbability','averageLevelAlert','averageAlert'],
    ['symmetricProbability','symmetricLevelAlert','symmetricAlert']]) {
    check(r[level]===(Math.round(r[p]*1e12)>=3e11) && typeof r[alert]==='boolean' &&
      (!r[alert] || 2*original.support.yes>original.support.total), 'changed its level or majority criterion');
  }
}
function checkObserved(t: Row, period: string) {
  const rows: Row[] = t.months.filter((r: Row)=>period==='all' || r.recent);
  const ref = t.baseline[period], o = t.observed[period];
  const quiet = rows.filter(r=>r.target===0), onset=rows.filter(r=>r.target===1);
  const mean = (f: (r: Row)=>number) => rows.reduce((s,r)=>s+f(r),0)/rows.length;
  const logLoss = (p: number, y: number) => y ? -Math.log(p) : -Math.log1p(-p);
  check(o && ref.n===rows.length && o.n===rows.length && o.quietN===quiet.length && o.onsetN===onset.length &&
    o.levelQuiet===ref.quietAlerts && o.rawQuiet===quiet.filter(r=>r.majorityAlert).length &&
    o.averageQuiet===quiet.filter(r=>r.averageAlert).length && o.symmetricQuiet===quiet.filter(r=>r.symmetricAlert).length,
    'changed the scored cohorts or observed false alarms');
  check(close(o.rawBrier,ref.brier) && close(o.rawLogLoss,ref.logLoss) &&
    close(o.averageBrier,mean(r=>(r.averageProbability-r.target)**2)) &&
    close(o.averageLogLoss,mean(r=>logLoss(r.averageProbability,r.target))) &&
    close(o.brierChange,o.averageBrier-o.rawBrier) && close(o.logLossChange,o.averageLogLoss-o.rawLogLoss) &&
    close(o.symmetricBrier,mean(r=>(r.symmetricProbability-r.target)**2)) &&
    close(o.symmetricBrierChange,o.symmetricBrier-o.rawBrier) &&
    close(o.quietContribution,mean(r=>r.target===0?r.brierChange:0)) &&
    close(o.onsetContribution,mean(r=>r.target===1?r.brierChange:0)), 'misstates the observed score changes');
}
export function validateAverage(t: Row, previous: Row) {
  const spec=t?.spec, n=previous?.paired.n;
  check(spec && spec.id==='expansion-onset-probability-average-v1' && spec.parentId===previous.spec.id &&
    ['seed','draws','replicationSeed','replicationDraws','threshold','confirmation','donorMonths','blockMonths']
      .every(k=>spec[k]===previous.spec[k]), 'changed the empirical replay design');
  check(t.latest && ['issueDate','featureDate','refitDate','forecastStart','forecastEnd','available']
    .every(k=>t.latest[k]===previous.latest[k]), 'changed the live issue');
  checkReading(t.latest,previous.latest,true);
  check(Array.isArray(t.months) && t.months.length===previous.months.length, 'lost a scored issue');
  t.months.forEach((r:Row,i:number)=>{
    const old=previous.months[i];
    check(r.date===old.date && r.target===old.target && r.recent===old.recent,'changed an issue or outcome');
    checkReading(r,old,false);
    check(close(r.brierChange,(r.averageProbability-r.probability)*(r.averageProbability+r.probability-2*r.target)),
      'changed an issue score');
    for (const policy of ['average','symmetric']) {
      check(isCount(r[policy+'AddedAlerts'],n-old.voteCount) && isCount(r[policy+'RemovedAlerts'],old.voteCount),
        'has impossible changes to majority-confirmed alarms');
    }
  });
  const {majority,scoreOnly,average,symmetric}=t.policies;
  for (const k of periods) {
    check(Object.keys(previous.baseline[k]).every(f=>t.baseline[k][f]===previous.baseline[k][f]),'changed the baseline');
    checkObserved(t,k);
    const old=previous.policies.vote.windows[k];
    for (const p of [majority,scoreOnly,average,symmetric]) {
      const w=p.windows[k];
      check([...scores,'levelQuiet','ruleQuiet'].every(f=>Array.isArray(w[f]) && w[f].length===3 &&
        w[f].every(Number.isFinite) && w[f][0]<=w[f][1] && w[f][1]<=w[f][2]),'has an invalid score distribution');
      check(sameQuantiles(w.levelQuiet,old.levelQuiet),'changed the matched 30% reference');
    }
    check(['brier','brierDelta','logLoss','logLossDelta','ruleQuiet'].every(f=>sameQuantiles(majority.windows[k][f],old[f])) &&
      sameQuantiles(scoreOnly.windows[k].ruleQuiet,old.ruleQuiet) &&
      scores.every(f=>sameQuantiles(scoreOnly.windows[k][f],average.windows[k][f])), 'changed a control policy');
  }
  for (const p of [majority,scoreOnly,average,symmetric]) {
    const g=p.gates;
    for (const field of [...Object.keys(previous.policies.vote.gates),'pairedBrierAll','pairedBrierRecent','pairedBrierBoth','jointWithPairedBrier']) tally(g[field],n,check);
    check(g.joint.passed<=Math.min(g.lead.passed,g.quietBoth.passed,g.brierBoth.passed) &&
      g.jointWithPairedBrier.passed<=Math.min(g.joint.passed,g.pairedBrierBoth.passed) &&
      g.pairedBrierBoth.passed<=Math.min(g.pairedBrierAll.passed,g.pairedBrierRecent.passed),'has inconsistent joint conditions');
  }
  check(Object.keys(previous.policies.vote.gates).filter(k=>k!=='jointWithoutLostOtherLead')
    .every(k=>majority.gates[k].passed===previous.policies.vote.gates[k].passed),'fails to reproduce majority confirmation');
  check(['lead','quietBoth','quietMatched','quietObserved'].every(k=>majority.gates[k].passed===scoreOnly.gates[k].passed) &&
    ['brierBoth','brierAll','brierRecent','pairedBrierBoth','logLossBoth'].every(k=>average.gates[k].passed===scoreOnly.gates[k].passed),
    'changed the fixed-decision control');
  validatePaired(t.paired,majority.gates.joint,average.gates.joint,n,check);
  validatePaired(t.symmetricPaired,majority.gates.joint,symmetric.gates.joint,n,check);
  const rep=t.replication;
  check(rep && rep.seed===spec.replicationSeed && rep.n===spec.replicationDraws &&
    rep.majorityJoint.passed===previous.replication.voteJoint.passed,'changed the independent-seed control');
  validatePaired(rep.paired,rep.majorityJoint,rep.averageJoint,rep.n,check);
  validatePaired(rep.symmetricPaired,rep.majorityJoint,rep.symmetricJoint,rep.n,check);
  for (const k of ['scoreOnlyJoint','pairedBrierBoth','jointWithPairedBrier','symmetricPairedBrierBoth','symmetricJointWithPairedBrier']) tally(rep[k],rep.n,check);
  check(Array.isArray(t.episodes) && t.episodes.length===previous.episodes.length,'lost an episode');
  t.episodes.forEach((r:Row,i:number)=>{
    const e=previous.episodes[i];
    check(r.onsetDate===e.onsetDate && r.coverage===e.coverage && r.observedLevelLead===e.observedLevelLead &&
      r.observedMajorityLead===e.observedVoteLead && r.majorityMisses===e.voteMisses &&
      ['earlier','equal','later','averageMisses'].every(k=>isCount(r[k],n)) && r.earlier+r.equal+r.later===n,
      'changed an episode comparison');
  });
}
