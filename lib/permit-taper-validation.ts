import type {MacroSnapshot as Row} from './live-data';
import {tally,validatePaired} from './majority-validation.ts';

const methods=['majority','discount','hard','taper','narrow','wide','duration','horizon'] as const;
const windows=['all','earlier','rolling120'] as const;
const close=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<1e-9;
const same=(a:number|null,b:number|null)=>a===null||b===null?a===b:close(a,b);
function check(x:unknown,why:string):asserts x { if(!x) throw new Error('Permit taper '+why); }
const probability=(r:Row,m:string):number=>m==='majority'?r.probability:r[m+'Probability'];

function checkOrigins(t:Row,old:Row,allIssues:Row[]) {
  const runs=new Map<string,number|null|undefined>();
  // The first observed decline can predate the forecast archive. Until the first
  // reset the source data, rather than the scored-month history, date its start.
  let length:number|null|undefined;
  let prev:number|undefined;
  for(const r of allIssues) {
    const date=r.date??r.issueDate, ts=new Date(date), ordinal=ts.getUTCFullYear()*12+ts.getUTCMonth();
    if (prev!==undefined && ordinal!==prev+1) length=null;
    if (r.permitGrowth6==null) length=null;
    else if (r.permitGrowth6>=0) length=0;
    else if(typeof length==='number') length++;
    runs.set(date,length); prev=ordinal;
  }
  check(t.months?.length===old.months.length,'lost a mature forecast');
  for(const [i,r] of [...t.months,t.latest].entries()) {
    const live=i===t.months.length, ref=live?old.latest:old.months[i];
    const keys=live?['issueDate','forecastStart','forecastEnd','available','refitDate']:['date','target','recent','onsetDate','monthsToOnset'];
    check([...keys,'featureDate','lagFeatureDate','eligible','votes','observedSignals','permitGrowth6','probability','majorityAlert',
      'levelAlert','majoritySupportYes','donors'].every(k=>r[k]===ref[k]),'changed an original score, signal or issue');
    const g=r.permitGrowth6, L=r.contractionMonths, archived=runs.get(r.date??r.issueDate);
    check(same(r.contractionDepth,g===null?null:Math.max(0,-g)) && (archived===undefined||L===archived) &&
      (g===null?L===null:g>=0?L===0:L===null||Number.isInteger(L)&&L>0),'changed a contraction depth or streak');
    check(r.taperAlert===ref.majorityAlert && r.taperSupportYes===ref.majoritySupportYes,'changed an inner vote or confirmed warning');
    if(r.probability===null) {
      check(live && !r.available && methods.every(m=>r[m+'Cut']===null && (m==='majority'||r[m+'Probability']===null)),'scored an unavailable month');
      continue;
    }
    const at=(w:number)=>g===null?0:Math.max(0,Math.min(1,1+g/w));
    const weights={majority:0,discount:1,hard:Number(g!==null&&g>=0),taper:at(5),narrow:at(2.5),wide:at(10),
      duration:g!==null&&g>=0?1:L?at(5)/L:0,horizon:g!==null&&g>=0?1:L?at(5)*Math.max(0,1-L/12):0};
    for(const m of methods) {
      const cut=r.eligible?.25*weights[m]:0;
      check(close(r[m+'Cut'],cut)&&close(probability(r,m),r.probability*(1-cut)),'changed a relative cut or a repriced probability');
    }
    check(same(r.hardProbability,ref.permitsProbability)&&same(r.discountProbability,ref.discountProbability),'changed a comparator');
  }
}

function checkScores(t:Row,old:Row) {
  for(const k of windows) {
    const rows:Row[]=t.months.filter((r:Row)=>k==='all'||(k==='earlier'?!r.recent:r.recent));
    const n=rows.length, o=t.observed[k], b=old.observed[k];
    check(n>0 && o.n===n && ['windowStart','windowEnd','levelQuiet','rawQuiet','quietN','onsetN'].every(f=>o[f]===b[f])&&
      close(o.rawBrier,b.rawBrier) && close(o.policies.hard.brier,b.policies.permits.brier),'changed the scoring window or hard-screen reference');
    for(const m of methods) {
      const s=o.policies[m], changed=rows.filter(r=>probability(r,m)!==r.probability);
      const diff=(r:Row,ref:string)=>(probability(r,m)-probability(r,ref))*(probability(r,m)+probability(r,ref)-2*r.target);
      const sum=(fn:(r:Row)=>number)=>rows.reduce((a,r)=>a+fn(r),0)/n;
      check(s.changedN===changed.length && s.changedOnset===changed.filter(r=>r.target).length && s.changedQuiet===s.changedN-s.changedOnset &&
        close(s.brier,sum(r=>(probability(r,m)-r.target)**2)) && close(s.changeVsHard,sum(r=>diff(r,'hard'))) &&
        close(s.changeVsMajority,sum(r=>diff(r,'majority'))) && close(s.changeVsDiscount,sum(r=>diff(r,'discount'))) &&
        close(s.quietContribution,sum(r=>r.target?0:diff(r,'majority'))) && close(s.onsetContribution,sum(r=>r.target?diff(r,'majority'):0)),
        'changed an observed Brier score or contribution');
    }
  }
  for(const [group,recent,target] of [['recentQuiet',true,0],['olderPreOnset',false,1],['earlierQuiet',false,0],['recentPreOnset',true,1]] as const) {
    const g=t.groups[group], rows:Row[]=t.months.filter((r:Row)=>r.eligible&&r.contractionDepth>0&&r.recent===recent&&r.target===target);
    check(g.n===rows.length && JSON.stringify(g.dates)===JSON.stringify(rows.map(r=>r.date)) &&
      g.knownRuns===rows.filter(r=>r.contractionMonths!==null).length,'changed the comparable contraction months');
    for(const [col,prefix] of [['contractionDepth','depth'],['contractionMonths','duration']]) {
      const a=rows.map(r=>r[col]).filter(x=>x!==null).sort((a,b)=>a-b), half=Math.floor(a.length/2);
      const median=a.length%2?a[half]:(a[half]+a[half-1])/2;
      check(same(g[prefix+'Min'],a[0]??null) && same(g[prefix+'Max'],a.at(-1)??null) &&
        same(g[prefix+'Median'],a.length?median:null),'changed the contraction distributions');
    }
    for(const m of methods) check(g.adjustedN[m]===rows.filter(r=>probability(r,m)!==r.probability).length,'changed the cohort cut counts');
  }
}

export function validatePermitTaper(t:Row,snapshot:Row) {
  const old=snapshot.healthyDiscountTrial, s=t?.spec;
  check(s?.id==='expansion-onset-permit-taper-v1' && s.parentId===old.spec.id && s.width===5 && s.horizonMonths===12 &&
    JSON.stringify(s.widths)===JSON.stringify([2.5,5,10]) && ['majorityId','seed','draws','replicationSeed','replicationDraws','threshold',
    'highThreshold','discount','donorMonths','blockMonths','confirmation','minObserved','maxVotes','signalLookbackMonths','featureLagMonths'].every(k=>s[k]===old.spec[k]),
    'changed the experimental design');
  const exp=snapshot.expansionTrial;
  checkOrigins(t,old,[...exp.history.filter((r:Row)=>r.date!==exp.latest.issueDate),exp.latest]);
  checkScores(t,old);
  for(const [run,benchmark,n,seed] of [[t,old,s.draws,s.seed],[t.replication,old.replication,s.replicationDraws,s.replicationSeed]] as const) {
    check(run.n===n && run.seed===seed,'changed the empirical path bank');
    for(const m of methods) {
      const p=run.policies[m],g=p?.gates;
      check(g,'lost a simulated policy');
      for(const key of ['joint','lead','quietBoth','earlierNoWorse','vsHardBoth','pairedBrierBoth','jointWithEarlierGuard',
        'jointWithHardGuard','jointThree','jointThreeWithHardGuard']) tally(g[key],n,check);
      check(g.jointWithHardGuard.passed<=Math.min(g.joint.passed,g.earlierNoWorse.passed,g.pairedBrierBoth.passed,g.vsHardBoth.passed) &&
        g.jointThreeWithHardGuard.passed<=Math.min(g.jointThree.passed,g.jointWithHardGuard.passed) &&
        g.quietBoth.passed===benchmark.policies.majority.gates.quietBoth.passed && g.lead.passed===benchmark.policies.majority.gates.lead.passed,
        'changed the joint, timing or false-alarm conditions');
      for(const [key,ref] of [['pairedVsHard','hard'],['pairedVsMajority','majority'],['pairedVsDiscount','discount']])
        validatePaired(p[key],run.policies[ref].gates.joint,g.joint,n,check);
      for(const k of windows) for(const f of ['brier','pairedBrierDelta','hardBrierDelta']) {
        const q=p.windows[k][f];
        check(q?.length===3 && q.every(Number.isFinite) && q[0]<=q[1] && q[1]<=q[2],'changed a score distribution');
      }
    }
    for(const [key,m] of [['pairedVsHard','hard'],['pairedVsMajority','majority'],['pairedVsDiscount','discount']])
      validatePaired(run[key],run.policies[m].gates.joint,run.policies.taper.gates.joint,n,check);
    check(run.policies.hard.gates.joint.passed===benchmark.policies.permits.gates.joint.passed,'changed the prior joint comparison');
  }
  check(t.episodes.length===old.episodes.length && t.episodes.every((e:Row,i:number)=>{
    const b=old.episodes[i];
    return e.onsetDate===b.onsetDate && e.observedLevelLead===b.observedLevelLead && e.observedTaperLead===b.observedMajorityLead &&
      e.taperMisses===b.majorityMisses && e.equal===t.n && e.earlier===0 && e.later===0;
  }),'changed a recession warning date');
}
