import type { MacroSnapshot } from './live-data';

type Row = MacroSnapshot;
const close = (a: unknown,b: unknown) =>
  typeof a==='number' && typeof b==='number' && Number.isFinite(a) && Math.abs(a-b)<1e-9;
function check(value: unknown, reason: string): asserts value {
  if (!value) throw new Error('Majority warning ' + reason);
}
const count = (v: unknown,n: number) => typeof v==='number' && Number.isInteger(v) && v>=0 && v<=n;
const periods = ['all','rolling120'] as const;
export function tally(v: Row, n: number, verify: (value: unknown, reason: string) => void = check) {
  verify(v && v.n===n && count(v.passed,n) && close(v.rate,v.passed/n) && Array.isArray(v.interval) &&
    v.interval.length===2 && v.interval[0]>=0 && v.interval[1]<=1 &&
    v.interval[0]<=v.rate+1e-10 && v.interval[1]>=v.rate-1e-10, 'has an inconsistent pass rate');
}
function support(s: Row, point: boolean|null, vote: boolean|null) {
  if (point===null) { check(s===null && vote===null,'retains an unsupported current decision'); return; }
  check(s && Number.isInteger(s.total) && s.total>=1 && count(s.yes,s.total) && close(s.rate,s.yes/s.total) &&
    vote===(point && 2*s.yes>s.total), 'changed the strict majority or original warning');
}
function wilson(k: number, n: number, z: number) {
  const p=k/n, zz=z*z, scale=1+zz/n;
  const center=(p+zz/(2*n))/scale, half=z*Math.sqrt((p*(1-p)+zz/(4*n))/n)/scale;
  return [Math.max(0,center-half),Math.min(1,center+half)];
}
export function validatePaired(p: Row, base: Row, vote: Row, n: number, verify: (value: unknown, reason: string) => void = check) {
  tally(base,n,verify); tally(vote,n,verify);
  verify(p && p.n===n && ['both','gained','lost','neither'].every(k=>count(p[k],n)) &&
    p.both+p.gained+p.lost+p.neither===n && p.both+p.lost===base.passed && p.both+p.gained===vote.passed &&
    close(p.delta,(p.gained-p.lost)/n),'has inconsistent paired outcomes');
  const z=2.241402727604947, gains=wilson(p.gained,n,z), losses=wilson(p.lost,n,z);
  verify(p.interval?.length===2 && close(p.interval[0],gains[0]-losses[1]) && close(p.interval[1],gains[1]-losses[0]),
    'changed its paired interval');
}
function checkPolicies(t: Row, old: Row, n: number) {
  const base=t.policies?.base, vote=t.policies?.vote;
  check(base && vote,'lost one of its policies');
  for (const key of Object.keys(old.gates)) {
    tally(base.gates[key],n); tally(vote.gates[key],n);
    check(base.gates[key].passed===old.gates[key].passed,'failed to reproduce the prior simulation');
  }
  for (const key of ['brierBoth','brierAll','brierRecent','logLossBoth'])
    check(base.gates[key].passed===vote.gates[key].passed,'changed the forecast probability score gates');
  for (const key of ['quietBoth','quietAll','quietRecent','quietObserved','quietMatched'])
    check(vote.gates[key].passed>=base.gates[key].passed,'added quiet warnings to a filtered policy');
  check(vote.gates.lead.passed<=base.gates.lead.passed,'extended the original warning lead');
  for (const k of periods) {
    for (const metric of ['brier','logLoss','brierDelta','logLossDelta','levelQuiet']) {
      const expected=old.windows[k][metric];
      check([base,vote].every(p=>p.windows[k][metric]?.length===3 && p.windows[k][metric].every((v:number,i:number)=>close(v,expected[i]))),
        'changed a common score or matched 30% comparison');
    }
    check(base.windows[k].ruleQuiet.every((v:number,i:number)=>v===old.windows[k].ruleQuiet[i] && v>=vote.windows[k].ruleQuiet[i]),
      'has an invalid quiet-month distribution');
  }
  validatePaired(t.paired,base.gates.joint,vote.gates.joint,n);
  for (const p of [base,vote]) {
    const f=p.funnel;
    check(Array.isArray(f) && f.length===5 && f[0].count===n && f[1].count===p.gates.lead.passed &&
      f[3].count===p.gates.joint.passed && f[4].count===p.gates.jointStrict.passed &&
      f.every((v:Row,i:number)=>v.gate===old.funnel[i].gate && count(v.count,i?f[i-1].count:n)),
      'has an invalid cumulative count');
  }
}
export function validateMajority(t: Row, previousSimulation: Row, joint: Row, previous: Row) {
  const spec=t?.spec, n=spec?.draws, primary=previousSimulation.scenarios.find((s:Row)=>s.id==='empirical');
  check(spec && spec.id===previous.spec.id && spec.parentId===previousSimulation.spec.id && spec.seed===previousSimulation.spec.seed &&
    spec.confirmation===.5 && spec.threshold===.3 && n===primary.draws && spec.nearBand?.length===2 &&
    close(spec.nearBand[0],.28) && close(spec.nearBand[1],.32),'changed its comparison design');
  check(spec.donorMonths===4 && spec.blockMonths===6 && spec.replicationSeed===5342020 && spec.replicationDraws===5000,
    'changed the historical block lengths or independent check');
  const hist:Row[]=joint.history.filter((r:Row)=>r.commonMature);
  const latest=t.latest;
  check(latest && ['issueDate','featureDate','forecastStart','forecastEnd','refitDate','available','probability']
    .every(k=>latest[k]===previousSimulation.latest[k]) && latest.baseAlert===joint.latest.referenceAlert,
    'changed the current issue or forecast');
  support(latest.support,latest.baseAlert,latest.voteAlert);
  for (const k of periods)
    check(t.baseline?.[k] && ['n','quietN','windowStart','windowEnd','quietAlerts','brier','logLoss']
      .every(f=>t.baseline[k][f]===previousSimulation.baseline[k][f]),'changed its evaluation window');
  checkPolicies(t,primary,n);
  const repeat=t.replication;
  check(repeat && repeat.seed===5342020 && repeat.seed!==spec.seed && repeat.n===5000,'changed its second simulation seed or size');
  validatePaired(repeat.paired,repeat.baseJoint,repeat.voteJoint,repeat.n);
  tally(t.policies.vote.gates.jointWithoutLostOtherLead,n);
  tally(repeat.jointWithoutLostOtherLead,repeat.n);
  check(t.policies.vote.gates.jointWithoutLostOtherLead.passed<=t.policies.vote.gates.joint.passed &&
    repeat.jointWithoutLostOtherLead.passed<=repeat.voteJoint.passed,'changed the additional episode test');
  tally(repeat.baseLead,repeat.n); tally(repeat.voteLead,repeat.n);
  check(repeat.voteLead.passed<=repeat.baseLead.passed,'added a lead in its second simulation');
  check(Array.isArray(t.months) && t.months.length===hist.length,'lost its monthly evidence');
  t.months.forEach((r:Row,i:number)=>{
    const parent=hist[i], recent=t.baseline.rolling120;
    check(['date','target','commonMature','issuePhase','probability'].every(k=>r[k]===parent[k]) &&
      r.recent===(r.date>=recent.windowStart && r.date<=recent.windowEnd) &&
      r.observedLevel===parent.levelAlert && r.observedBase===parent.referenceAlert,
      'lost an issue or its observed decision');
    support(r.support,r.observedBase,r.observedVote);
    const risk=Math.round(r.probability*1e12);
    check(r.near===(risk>=.28e12 && risk<=.32e12) && count(r.removedOnGainCount,Math.min(r.removedCount,t.paired.gained)) &&
      count(r.baseFlipOnBudgetFailureCount,Math.min(r.baseFlipCount,n-t.policies.base.gates.quietObserved.passed)),
      'changed its near-threshold cohort or paired subcounts');
    check(['levelCount','baseCount','voteCount','extraCount','voteExtraCount','voteLevelCount','removedCount','baseFlipCount','voteFlipCount','levelFlipCount']
      .every(k=>count(r[k],n)) && r.baseCount===r.levelCount+r.extraCount && r.baseCount===r.voteCount+r.removedCount &&
      r.voteCount===r.voteExtraCount+r.voteLevelCount && r.voteExtraCount<=r.extraCount && r.voteLevelCount<=r.levelCount &&
      r.levelFlipCount===(r.observedLevel?0:r.levelCount) && r.baseFlipCount===(r.observedBase?0:r.baseCount) &&
      r.voteFlipCount===(r.observedBase?0:r.voteCount), 'has inconsistent flip and suppression counts');
  });
  const episodes=joint.windows.all.radii['0'].episodes;
  check(t.episodes?.length===episodes.length,'changed episode coverage');
  t.episodes.forEach((e:Row,i:number)=>{
    const old=episodes[i];
    check(e.onsetDate===old.onsetDate && e.coverage===old.coverage && e.observedLevelLead===old.originalLevelLead &&
      e.observedBaseLead===old.alertLead[0] && e.earlier===0 && e.earlier+e.equal+e.later===n &&
      count(e.later,n) && count(e.baseMisses,n) && count(e.voteMisses,n) && e.voteMisses>=e.baseMisses,
      'has inconsistent episode timing or misses');
  });
}
