import type {MacroSnapshot as Row} from './live-data';
import {evidenceFields} from './risk-ramp-validation.ts';
import {names, same, verifyWindows} from './permit-replay-validation.ts';
import {tally, validatePaired} from './majority-validation.ts';

function check(ok:unknown, reason:string):asserts ok {
  if(!ok) throw new Error('Percentile health '+reason);
}

const signals=[
  {key:'claims',field:'rankClaimsLevel',first:'2009-05-28'},
  {key:'credit',field:'rankCreditLevel',first:'2012-07-05'},
] as const;

export function validatePercentileHealth(t:Row, snapshot:Row) {
  const parent=snapshot.oneDonorTrial, permits=snapshot.permitTaperTrial, spec=t?.spec;
  check(spec?.id==='expansion-onset-percentile-health-v1' && spec.parentId===parent.spec.id &&
    spec.percentileCutoff===.25 && spec.minimumHistory===60 && spec.targetPassRate===parent.spec.targetPassRate &&
    spec.singleDonorWeight===parent.spec.singleDonorWeight && spec.singleDonorWidth===parent.spec.singleDonorWidth &&
    spec.omittedIssue===parent.spec.omittedIssue && JSON.stringify(spec.heldOutStarts)===JSON.stringify(parent.spec.heldOutStarts),
    'changed the prereplay settings');
  check(Array.isArray(t.months) && t.months.length===parent.months.length,'lost forecast origins');

  const checked=[...t.months,t.latest].map((out:Row,i:number)=>{
    const latest=i===t.months.length, old=latest?parent.latest:parent.months[i];
    const source=latest?permits.latest:permits.months[i];
    const issue=old.date??old.issueDate;
    const vintage=new Date(Date.parse(issue)-86400000).toISOString().slice(0,10);
    check(out && (out.date??out.issueDate)===issue && out.vintageAsOf===vintage &&
      [...evidenceFields,'target','recent','spellStart','excluded','eligible','informativeSpells',
        'singleDonorStart','singleDonorKnownFrom','singleDonorChoice','activation','inRamp','rawProbability','hardProbability','levelAlert']
        .every(k=>out[k]===old[k]) && names.every(k=>out.votesByWidth?.[k]===old.votesByWidth[k]),'changed the historical cohort or its vintage date');
    for(const {key,field,first} of signals) {
      const level=out[field], n=out[key+'ReferenceN'], below=out[key+'Below'], equal=out[key+'Equal'], rank=out[key+'Rank'];
      check((level===null || Number.isFinite(level)) && Number.isInteger(n) && n>=0,'has invalid vintage data');
      if(vintage<first) check(n===0 && level===null,'used an unarchived series');
      if(level===null) check(rank===null && below===null && equal===null,'ranked an unavailable vintage reading');
      else {
        check(Number.isInteger(below) && Number.isInteger(equal) && below>=0 && equal>=0 && below+equal<=n,
          'has invalid reference counts');
        check(same(rank,n>=60?(below+.5*equal)/n:null),'changed the expanding midrank or the history minimum');
      }
    }
    const healthy=signals.every(({key})=>out[key+'Rank']!==null && out[key+'Rank']<=.25);
    const veto=old.informativeSpells===1 && !healthy;
    const p=veto?old.priorProbability:old.probability, alert=veto?old.priorAlert:old.alert;
    check(out.jointlyHealthy===healthy && out.priorSingleDonorApplied===old.singleDonorApplied &&
      out.singleDonorApplied===(old.singleDonorApplied && healthy) &&
      same(out.fullRelativeCut,veto && old.fullRelativeCut!==null?0:old.fullRelativeCut),'changed the single-donor decision');
    check(same(out.probability,p) && same(out.priorProbability,old.probability) && out.alert===alert &&
      out.priorAlert===old.alert && same(out.lossChangeVsHard,latest?null:(p-out.hardProbability)*(p+out.hardProbability-2*out.target)),
      'changed an issued forecast or its loss');
    if(!latest) for(const k of ['primary','replication']) {
      const a=out[k+'Paths'];
      check(a && Number.isFinite(a.meanLossChangeVsHard) &&
        ['changedVsPrior','changedVsHard'].every(f=>Number.isInteger(a[f]) && a[f]>=0 && a[f]<=parent[k].n) &&
        (!healthy || a.changedVsPrior===0),'has inconsistent path attribution');
    }
    return {row:{source,start:old.spellStart,candidate:[],previous:[]},p,prior:old.probability,alert,priorAlert:old.alert};
  });
  const scored=checked.slice(0,-1);
  verifyWindows(t.inclusive,scored,check);
  verifyWindows(t.observed,scored.filter((_,i)=>!parent.months[i].excluded),check);
  for(const {key,field} of signals) {
    const levels=t.months.filter((r:Row)=>r[field]!==null);
    const ranks=t.months.filter((r:Row)=>r[key+'Rank']!==null);
    const c=t.vintageCoverage?.[key];
    check(c && c.firstLevelIssue===(levels[0]?.date??null) && c.firstRankIssue===(ranks[0]?.date??null) &&
      c.rankedIssues===ranks.length,'changed vintage coverage');
  }
  check(t.vintageCoverage.jointRankedIssues===t.months.filter((r:Row)=>r.claimsRank!==null && r.creditRank!==null).length,
    'miscounted paired vintage coverage');
  check(t.episodes?.length===parent.episodes.length,'lost recession coverage');
  for(const [i,episode] of t.episodes.entries()) {
    const old=parent.episodes[i], alerts=scored.filter(r=>r.alert && r.row.source.onsetDate===old.onsetDate && r.row.source.target);
    check(episode.onsetDate===old.onsetDate && episode.levelLead===old.levelLead && episode.coverage===old.coverage &&
      episode.lead===(alerts.length?Math.max(...alerts.map(r=>r.row.source.monthsToOnset)):null) &&
      episode.priorLead===old.lead,'changed a lead time');
  }
  for(const k of ['primary','replication']) {
    const b=t[k], ref=parent[k], g=b?.gates;
    check(b && b.n===ref.n && b.seed===ref.seed && b.requiredPasses===ref.requiredPasses,'changed the simulation bank');
    for(const key of Object.keys(ref.gates)) tally(g?.[key],b.n,check);
    check(g.priorJoint.passed===ref.gates.joint.passed && g.joint.passed<=Math.min(g.scores.passed,g.lead.passed,g.quiet.passed)
      && g.scores.passed<=Math.min(g.fullBetter.passed,g.recentBetter.passed,g.earlyNoWorse.passed),'changed the matched joint event');
    validatePaired(b.pairedVsPrior,g.priorJoint,g.joint,b.n,check);
  }
}
