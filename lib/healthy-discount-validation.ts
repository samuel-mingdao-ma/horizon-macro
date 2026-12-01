import type {MacroSnapshot as Row} from './live-data';
import {tally,validatePaired} from './majority-validation.ts';

const periods=['all','earlier','rolling120'] as const;
const methods=['majority','discount','healthy','twoHealthy','claims','credit','permits','claimsCredit','claimsPermits','creditPermits'] as const;
const fields=['claimsGrowth12','credit','permitGrowth6'] as const;
const flags=['claimsHealthy','creditHealthy','permitsHealthy'] as const;
const close=(a:number,b:number)=>Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)<1e-9;
function check(value:unknown,reason:string): asserts value {
  if (!value) throw new Error('Signal health study '+reason);
}

function checkOrigins(t:Row,prior:Row) {
  check(t.months?.length===prior.months.length,'lost a scored month');
  let repricedCount=0;
  for (const [i,r] of [...t.months,t.latest].entries()) {
    const live=i===t.months.length, ref=live?prior.latest:prior.months[i];
    const dates=live?['issueDate','available','refitDate','forecastStart','forecastEnd']:['date','recent','target','onsetDate','monthsToOnset'];
    const inputs=[...dates,...fields,'featureDate','lagFeatureDate','probability','eligible','observedSignals','votes',
      'claimsDelta','creditDelta','permitsDelta','levelAlert','majorityAlert','donors','majoritySupportYes'];
    check(inputs.every(k=>r[k]===ref[k]) && (r.discountProbability===null?ref.discountProbability===null:
      close(r.discountProbability,ref.discountProbability)),'changed an input or the broad-discount reference');
    const levels=fields.map((f,j)=>r[f]===null?null:j===2?r[f]>=0:r[f]<=0);
    const [j,c,p]=levels, count=levels.filter(Boolean).length;
    check(flags.every((f,i)=>r[f]===levels[i]) && r.healthyCount===count && r.observedLevels===levels.filter(v=>v!==null).length,
      'changed one of the three zero thresholds');
    const active:Record<string,boolean|null>={discount:true,healthy:count===3,twoHealthy:count>=2,claims:j,credit:c,permits:p,
      claimsCredit:j&&c,claimsPermits:j&&p,creditPermits:c&&p};
    check(r.healthySupportYes===ref.majoritySupportYes && r.healthyAlert===ref.majorityAlert,'changed majority warnings');
    if (r.probability===null) {
      check(live && r.healthyEligible===null && Object.keys(active).every(k=>r[k+'Probability']===null),'scored an unavailable issue');
      continue;
    }
    check(r.healthyEligible===(r.eligible&&count===3) && Object.keys(active).every(k=>
      close(r[k+'Probability'],r.eligible&&active[k]?r.probability*.75:r.probability)),'applied an incorrect discount');
    if (!live) {
      check(Number.isInteger(r.healthyDraws) && Number.isInteger(r.discountDraws) && r.healthyDraws>=0 &&
        r.healthyDraws<=r.discountDraws && r.discountDraws<=t.n && (count===3 || r.healthyDraws===0),'changed monthly path usage');
      repricedCount+=r.healthyDraws;
    }
  }
  check(t.healthyChangedForecasts===repricedCount,'changed total path usage');
}

function checkScores(t:Row) {
  for (const k of periods) {
    const rows:Row[]=t.months.filter((r:Row)=>k==='all'||(k==='rolling120'?r.recent:!r.recent));
    const n=rows.length, o=t.observed[k], b=t.baseline[k], quiet=rows.filter(r=>!r.target);
    const mean=(fn:(r:Row)=>number)=>rows.reduce((s,r)=>s+fn(r),0)/n;
    check(n>0 && o.n===n && b.n===n && o.quietN===quiet.length && o.onsetN===n-quiet.length &&
      o.windowStart===rows[0].date && o.windowEnd===rows[n-1].date &&
      o.levelQuiet===quiet.filter(r=>r.levelAlert).length && o.rawQuiet===quiet.filter(r=>r.majorityAlert).length &&
      close(o.rawBrier,mean(r=>(r.probability-r.target)**2)) && close(b.brier,o.rawBrier),'changed the scoring cohort');
    for (const m of methods) {
      const f=m==='majority'?'probability':m+'Probability', s=o.policies[m];
      const delta=(r:Row)=>(r[f]-r.probability)*(r[f]+r.probability-2*r.target);
      const changed=rows.filter(r=>r[f]!==r.probability);
      check(s.changedN===changed.length && s.changedOnset===changed.filter(r=>r.target).length &&
        s.changedQuiet===s.changedN-s.changedOnset && close(s.brier,mean(r=>(r[f]-r.target)**2)) &&
        close(s.changeVsMajority,mean(delta)) && close(s.changeVsDiscount,s.brier-o.policies.discount.brier) &&
        close(s.quietContribution,mean(r=>r.target?0:delta(r))) && close(s.onsetContribution,mean(r=>r.target?delta(r):0)),
        'changed a window score or contribution');
    }
  }
}

function checkFrontier(t:Row) {
  const f=t.levelFrontier, data:Row[]=t.months, rules:Row[]=f?.rules;
  check(rules?.length===18 && f.ruleCount===18 && new Set(rules.map(r=>r.mask)).size===18,'lost a monotone level rule');
  for (const r of rules) {
    const mask=r.mask, accepts=(p:number)=>Boolean(mask & (1<<p));
    check(Number.isInteger(mask) && mask>=0 && mask<=255 && !accepts(0) && accepts(7) &&
      Array.from({length:8},(_,p)=>!accepts(p)||[1,2,4].every(bit=>accepts(p|bit))).every(Boolean),'introduced a nonmonotone rule');
    for (const k of periods) {
      const rows=data.filter(r=>k==='all'||(k==='earlier'?!r.recent:r.recent));
      const total=rows.reduce((s,r)=>{
        const cell=Number(r.claimsHealthy)+2*Number(r.creditHealthy)+4*Number(r.permitsHealthy);
        return !r.eligible||!accepts(cell)?s:s+(r.discountProbability-r.probability)*(r.discountProbability+r.probability-2*r.target);
      },0);
      check(close(r.changes[k],total/rows.length),'changed a frontier score');
    }
  }
  const safe=rules.filter(r=>r.changes.earlier<=0);
  check(f.earlierSafe===safe.length && f.earlierBetter===safe.filter(r=>r.changes.earlier<0).length,'changed the early-window frontier');
  for (const [field,k] of [['bestFull','all'],['bestRecent','rolling120']]) {
    const best=Math.min(...safe.map(r=>r.changes[k])), bestMasks=f[field];
    check(Array.isArray(bestMasks) && bestMasks.every((m:number)=>safe.some(r=>r.mask===m && close(r.changes[k],best))) &&
      safe.filter(r=>r.changes[k]===best).every(r=>bestMasks.includes(r.mask)),'changed a best attainable score');
  }
  const recent=data.filter(r=>r.recent), empty=recent.filter(r=>r.eligible && !r.healthyCount);
  check(f.recentEligibleOnsets===recent.filter(r=>r.eligible&&r.target).length && empty.length===f.recentNoHealthy.length &&
    empty.every((r,i)=>r.date===f.recentNoHealthy[i].date && r.target===f.recentNoHealthy[i].target &&
      r.probability===f.recentNoHealthy[i].probability) && close(f.recentForegoneGain,
        empty.reduce((s,r)=>s+(r.probability-r.discountProbability)*(r.probability+r.discountProbability-2*r.target),0)/recent.length),
    'changed the cost of excluding months with zero healthy levels');
}

export function validateHealthyDiscount(t:Row,snapshot:Row) {
  const prior=snapshot.discountTrial, spec=t?.spec;
  check(spec?.id==='expansion-onset-healthy-discount-v1' && spec.parentId===prior.spec.id &&
    spec.majorityId===prior.spec.majorityId && spec.minHealthy===3 &&
    ['highThreshold','discount','threshold','maxVotes','minObserved','featureLagMonths','signalLookbackMonths','confirmation',
      'donorMonths','blockMonths','seed','draws','replicationSeed','replicationDraws'].every(k=>spec[k]===prior.spec[k]) &&
    fields.every((f,i)=>spec.levels[f]?.value===0 && spec.levels[f]?.operator===(i===2?'>=':'<=')),'changed the experiment design');
  checkOrigins(t,prior); checkScores(t); checkFrontier(t);
  for (const [run,n,seed,old] of [[t,spec.draws,spec.seed,prior],[t.replication,spec.replicationDraws,spec.replicationSeed,prior.replication]] as const) {
    check(run.n===n && run.seed===seed,'changed a paired path bank');
    for (const m of methods) {
      const p=run.policies[m], g=p?.gates;
      check(g,'lost a policy');
      for (const key of ['joint','quietBoth','lead','brierBoth','jointThree','brierEarlier','quietEarlier','pairedBrierBoth','earlierNoWorse',
        'jointWithPairedBrier','jointWithEarlierGuard','jointWithPairedThree','jointNoWorsePairedThree']) tally(g[key],n,check);
      check(g.lead.passed===old.policies.majority.gates.lead.passed && g.quietBoth.passed===old.policies.majority.gates.quietBoth.passed &&
        g.jointWithEarlierGuard.passed<=Math.min(g.joint.passed,g.earlierNoWorse.passed,g.pairedBrierBoth.passed) &&
        g.jointThree.passed<=Math.min(g.joint.passed,g.brierEarlier.passed,g.quietEarlier.passed),'changed warning counts or joint conditions');
      validatePaired(p.pairedVsMajority,run.policies.majority.gates.joint,g.joint,n,check);
      validatePaired(p.pairedVsDiscount,run.policies.discount.gates.joint,g.joint,n,check);
      if(m==='majority'||m==='discount') check(g.joint.passed===old.policies[m].gates.joint.passed,'changed the historical joint reference');
      for(const k of periods) for(const field of ['brier','pairedBrierDelta','discountBrierDelta']) {
        const q=p.windows[k][field];
        check(q?.length===3 && q.every(Number.isFinite) && q[0]<=q[1] && q[1]<=q[2],'changed a path distribution');
      }
    }
    for (const [name,m] of [['pairedVsMajority','majority'],['pairedVsDiscount','discount']])
      validatePaired(run[name],run.policies[m].gates.joint,run.policies.healthy.gates.joint,n,check);
  }
  check(t.episodes.length===prior.episodes.length && t.episodes.every((e:Row,i:number)=>{
    const o=prior.episodes[i];
    return e.onsetDate===o.onsetDate && e.observedLevelLead===o.observedLevelLead && e.observedHealthyLead===o.observedMajorityLead &&
      e.healthyMisses===o.majorityMisses && e.equal===t.n && e.later===0 && e.earlier===0;
  }),'changed episode timing or misses');
}
