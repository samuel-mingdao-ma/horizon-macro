import type {MacroSnapshot as Row} from './live-data';
import {tally, validatePaired} from './majority-validation.ts';
import {names, widths, same, training, forecast, verifyWindows, type Forecast, type Price} from './permit-replay-validation.ts';

const excluded=['2022-08-01','2024-05-01'];
const omitted='2006-05-01';
const batches=['primary','replication'] as const;
export const evidenceFields=['featureDate','claimsGrowth12','credit','permitGrowth6','claimsDelta','creditDelta',
  'permitsDelta','votes','observedSignals'];
function check(ok:unknown,reason:string):asserts ok {
  if(!ok) throw new Error('Risk ramp '+reason);
}

export function canEarnCut(r:Row) {
  return r.permitGrowth6!==null && r.permitGrowth6<0 && r.observedSignals===3 && r.votes<=1;
}

export function potentialCut(r:Row,width:number) {
  return canEarnCut(r) && width>0 ? .25*width/(width-r.permitGrowth6) : 0;
}

// Both studies use the same hard screen outside contractions, including the 40% gate.
export function schedules(r:Row,start:string|null):Forecast {
  const p=r.probability,h=r.hardProbability,active=canEarnCut(r) && start!==null && p!==null;
  const amount=p<=.30?0:p>=.40?p:.40*(p-.30)/.10;
  return {
    source:r,start,
    candidate:widths.map(w=>active?p-amount*potentialCut(r,w):h),
    previous:widths.map(w=>active && p>=.40?p*(1-potentialCut(r,w)):h),
  };
}

function verifyIssue(out:Row,comparison:Price,choices:number[]) {
  const {row,p,prior,alert,priorAlert}=comparison;
  const r=row.source;
  const missing=r.probability===null,eligible=canEarnCut(r),n=choices.length;
  const baseCut=r.permitGrowth6!==null && r.permitGrowth6>=0 && r.observedSignals===3 && r.votes<=1 ? .25 : 0;
  const expectedCut=eligible && row.start && n>=2 ? choices.reduce((s,i)=>s+potentialCut(r,widths[i]),0)/n : baseCut;
  const actualVotes=out?.votesByWidth;
  check(out && (out.date??out.issueDate)===(r.date??r.issueDate) && out.spellStart===row.start &&
    out.target===r.target && out.recent===r.recent && out.excluded===excluded.includes(row.start??''),
    'changed an origin or its two-spell exclusion');
  check(evidenceFields.every(k=>out[k]===r[k]) && out.eligible===eligible,'changed the dated discount evidence');
  check(out.informativeSpells===n && names.every((k,i)=>actualVotes?.[k]===choices.filter(x=>x===i).length),
    'changed the number of earlier certified votes or their schedules');
  check(same(out.activation,missing?null:Math.max(0,Math.min(1,(r.probability-.30)/.10))) &&
    same(out.fullRelativeCut,missing?null:expectedCut) &&
    out.inRamp===(missing?null:eligible && r.probability>.30 && r.probability<.40),'changed the activation or earned cut');
  check(same(out.rawProbability,r.probability) && same(out.hardProbability,r.hardProbability) &&
    same(out.probability,missing?null:p) && same(out.priorProbability,missing?null:prior) &&
    out.alert===(missing?null:alert) && out.priorAlert===(missing?null:priorAlert) && out.levelAlert===r.levelAlert,
    'changed the issued probability, abrupt control or repriced confirmation');
}

export function validateRiskRamp(t:Row,snapshot:Row) {
  const parent=snapshot.cycleHoldoutTrial, permits=snapshot.permitTaperTrial, foldData=snapshot.multiSpellTrial;
  check(t?.spec?.id==='expansion-onset-risk-ramp-v1' && t.spec.parentId===parent.spec.id &&
    t.spec.omittedIssue===omitted && JSON.stringify(t.spec.heldOutStarts)===JSON.stringify(excluded) &&
    t.spec.lower===.30 && t.spec.upper===.40 && t.spec.maximumDiscount===.25 &&
    t.spec.minimumInformativeSpells===2 && t.spec.targetPassRate===.2909 &&
    names.every((k,i)=>t.spec.widths?.[k]===widths[i]),'lost its fixed activation or historical exclusions');
  check(Array.isArray(t.months) && t.months.length===permits.months.length,'lost scored forecast months');
  const raw:Forecast[]=permits.months.map((r:Row,i:number)=>schedules(r,parent.months[i].spellStart));
  const makePlan=training(foldData.folds,raw),primaryPlan=makePlan(new Set(excluded));
  const all=raw.map(row=>forecast(row,primaryPlan));
  const live=schedules(permits.latest,parent.latest.spellStart);
  for(const [i,record] of [...all,forecast(live,primaryPlan)].entries()) {
    const votes=record.row.start?primaryPlan.get(record.row.start)?.candidate:undefined;
    verifyIssue(i===all.length?t.latest:t.months[i],record,votes??[]);
  }
  const remaining=all.filter(({row})=>!excluded.includes(row.start??''));
  verifyWindows(t.inclusive,all,check);
  verifyWindows(t.observed,remaining,check);
  const totals=new Map<string,number>(), observedTotals=new Map<string,number>();
  for(const [i,{row,p}] of all.entries()) {
    const start=row.start,r=row.source,out=t.months[i];
    for(const name of batches) {
      const n=t[name].n,attr=out[name+'Paths'];
      check(attr && ['changedVsHard','below40Changed','above40ChangedVsPrior','inRampPaths'].every(
        k=>Number.isInteger(attr[k]) && attr[k]>=0 && attr[k]<=n) &&
        attr.below40Changed<=Math.min(attr.inRampPaths,attr.changedVsHard) &&
        Number.isFinite(attr.meanLossChangeVsHard),'changed the month-level path attribution');
    }
    if(!start||excluded.includes(start)) continue;
    totals.set(start,(totals.get(start)??0)+out.primaryPaths.meanLossChangeVsHard);
    const h=r.hardProbability;
    observedTotals.set(start,(observedTotals.get(start)??0)+(p-h)*(p+h-2*r.target));
  }
  const strongest=(s:Map<string,number>)=>[...s].filter(([,v])=>v< -1e-12).sort(([a,x],[b,y])=>x-y || a.localeCompare(b))[0]?.[0]??null;
  const extra=strongest(totals), c=t.concentration;
  check(c?.selection==='primaryPathLoss' && c.additionalStart===extra && c.observedStrongestStart===strongest(observedTotals),
    'changed the concentration diagnostic or used the replication bank for selection');
  const omits=new Set(excluded); if(extra) omits.add(extra);
  const extraPlan=makePlan(omits);
  verifyWindows(c.remaining,raw.filter(r=>!omits.has(r.start??'')).map(r=>forecast(r,extraPlan)),check);
  check(Array.isArray(t.episodes) && t.episodes.length===parent.episodes.length,'lost historical recession coverage');
  for(const [i,e] of t.episodes.entries()) {
    const ref=parent.episodes[i], issues=all.filter(({row})=>row.source.onsetDate===ref.onsetDate && row.source.target);
    const lead=(key:'alert'|'priorAlert')=>{
      const warnings=issues.filter(r=>r[key]);
      return warnings.length?Math.max(...warnings.map(({row})=>row.source.monthsToOnset)):null;
    };
    check(e.onsetDate===ref.onsetDate && e.coverage===ref.coverage && e.levelLead===ref.levelLead &&
      e.lead===lead('alert') && e.priorLead===lead('priorAlert'),'changed an observed lead');
  }
  for(const name of batches) {
    const b=t[name],previous=parent[name],g=b?.gates;
    check(b && b.n===previous.n && b.seed===previous.seed && b.requiredPasses===previous.requiredPasses,'changed the paired simulation bank');
    for(const k of ['joint','priorJoint','fullBetter','recentBetter','earlyNoWorse','scores','quiet','lead','inclusiveJoint']) tally(g?.[k],b.n,check);
    check(g.joint.passed<=Math.min(g.scores.passed,g.lead.passed,g.quiet.passed) &&
      g.scores.passed<=Math.min(g.fullBetter.passed,g.recentBetter.passed,g.earlyNoWorse.passed),'changed the joint event');
    if(parent.concentration.additionalStart===excluded[0]) {
      check(g.priorJoint.passed===parent.concentration[name+'Joint'].passed,'failed to reproduce the previous double holdout');
    }
    for(const k of ['all','rolling120']) {
      const median=b.passMedianVsHard?.[k];
      check(g.joint.passed?typeof median==='number' && Number.isFinite(median) && median<=0:median===null,'inconsistent median paired Brier difference');
    }
    if(extra) tally(c[name+'Joint'],b.n,check);
    else check(c[name+'Joint']===null,'supplied a third holdout without an attributable improvement');
    validatePaired(b.pairedVsPrior,g.priorJoint,g.joint,b.n,check);
  }
}
