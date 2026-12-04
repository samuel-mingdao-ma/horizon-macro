import type {MacroSnapshot as Row} from './live-data';
import {names, widths, same, training, forecast, verifyScores, verifyWindows, type Forecast, type Price} from './permit-replay-validation.ts';
import {tally, validatePaired} from './majority-validation.ts';

const focus='2024-05-01', omitted='2006-05-01';
function check(ok:unknown,message:string):asserts ok {
  if (!ok) throw new Error('Cycle holdout '+message);
}
function candidates(source:Row,start:string|null):Forecast {
  const hard=source.hardProbability;
  const eligible=source.probability!==null && source.probability>=.40 && source.observedSignals===3 &&
    source.votes<=1 && source.permitGrowth6!==null && source.permitGrowth6<0;
  const smooth=widths.map(w=>w>0 && eligible?source.probability*(1-.25*w/(w-source.permitGrowth6)):hard);
  return {source,start,candidate:smooth,previous:names.map(k=>source[k+'Probability'])};
}

function verifyIssue(actual:Row,expected:Price,old:Row) {
  const {row,p,prior,alert,priorAlert}=expected, r=row.source;
  check(actual && (actual.date??actual.issueDate)===(r.date??r.issueDate) && actual.spellStart===row.start &&
    actual.recent===r.recent && actual.target===r.target,'changed a forecast origin');
  for(const key of ['featureDate','claimsGrowth12','credit','permitGrowth6','claimsDelta','creditDelta','permitsDelta','votes','observedSignals']) {
    check(actual[key]===r[key],'changed the issue-time signals');
  }
  check(same(actual.rawProbability,r.probability) && same(actual.hardProbability,r.hardProbability) &&
    same(actual.probability,r.probability===null?null:p) && same(actual.priorProbability,r.probability===null?null:prior) &&
    actual.levelAlert===r.levelAlert && actual.alert===(r.probability===null?null:alert) &&
    actual.priorAlert===(r.probability===null?null:priorAlert),'changed a forecast or warning');
  if(r.date) check(actual.inFocus===(row.start===focus) &&
    actual.focusChanged===(row.start===focus && Math.abs(old.probability-r.hardProbability)>1e-12),'changed the focus cohort');
}

export function validateCycleHoldout(t:Row,snapshot:Row) {
  const parent=snapshot.multiSpellTrial, permits=snapshot.permitTaperTrial;
  check(t?.spec?.id==='expansion-onset-cycle-holdout-v1' && t.spec.parentId===parent.spec.id && t.spec.heldOutStart===focus &&
    t.spec.omittedIssue===omitted && t.spec.minimumInformativeSpells===2 && t.spec.targetPassRate===.2909 &&
    t.spec.highThreshold===.40 && t.spec.maximumDiscount===.25 &&
    names.every((k,i)=>t.spec.widths?.[k]===widths[i]),'lost its frozen specification');
  check(Array.isArray(t.months) && t.months.length===permits.months.length &&
    Array.isArray(t.folds) && t.folds.length===parent.folds.length,'lost part of the forecast archive');
  const raw:Forecast[]=permits.months.map((r:Row,i:number)=>candidates(r,parent.months[i].spellStart));
  const plansFor=training(parent.folds,raw), primaryPlan=plansFor(new Set([focus]));
  const primary=raw.map(r=>forecast(r,primaryPlan));
  for(const [i,r] of primary.entries()) verifyIssue(t.months[i],r,parent.months[i]);
  verifyIssue(t.latest,forecast(candidates(permits.latest,parent.latest.spellStart),primaryPlan),parent.latest);
  verifyWindows(t.inclusive,primary,check);
  const remaining=primary.filter(r=>r.row.start!==focus);
  verifyWindows(t.observed,remaining,check);
  const totals = new Map<string,number>();
  for(const {p,row} of remaining) {
    if (!row.start) continue;
    const h=row.source.hardProbability,y=row.source.target;
    totals.set(row.start,(totals.get(row.start)??0)+(p-h)*(p+h-2*y));
  }
  const ranked=[...totals].filter(([,v])=>v < -1e-12).sort(([a,x],[b,y])=>x-y||a.localeCompare(b));
  const second=ranked[0]?.[0]??null;
  check(t.concentration?.additionalStart===second,'changed the largest remaining source of improvement');
  const both=new Set([focus]); if(second) both.add(second);
  const planBoth=plansFor(both);
  verifyWindows(t.concentration.remaining,raw.filter(r=>!r.start||!both.has(r.start)).map(r=>forecast(r,planBoth)),check);
  for(const [i,f] of t.folds.entries()) {
    const before=parent.folds[i];
    check(f.start===before.start && f.end===before.end && f.knownFrom===before.knownFrom,'changed a dated contraction');
    const plan=plansFor(new Set([f.start])), priced=raw.map(r=>forecast(r,plan)), inside=priced.filter(r=>r.row.start===f.start);
    check(f.issues===inside.length,'changed a held-out contraction size');
    verifyScores(f.holdout,inside,check);
    verifyWindows(f.remaining,priced.filter(r=>r.row.start!==f.start),check);
    for (const name of ['primary','replication']) tally(f[name+'Joint'],parent[name].n,check);
  }
  const fold=t.folds.find((f:Row)=>f.start===focus);
  check(fold && t.episodes?.length===parent.episodes.length,'lost the reference fold or historical recessions');
  for(const [i,e] of t.episodes.entries()) {
    const ref=parent.episodes[i], issues=primary.filter(r=>r.row.source.onsetDate===ref.onsetDate && r.row.source.target);
    const first=(mask:'alert'|'priorAlert')=>{
      const active=issues.filter(r=>r[mask]);
      return active.length?Math.max(...active.map(r=>r.row.source.monthsToOnset)):null;
    };
    check(e.onsetDate===ref.onsetDate && e.coverage===ref.coverage && e.levelLead===ref.levelLead &&
      e.priorLead===first('priorAlert') && e.lead===first('alert'),'changed a recession lead time');
  }
  for(const name of ['primary','replication']) {
    const batch=t[name],previous=parent[name],g=batch?.gates;
    check(batch?.seed===previous.seed && batch.n===previous.n && batch.requiredPasses===previous.requiredPasses,'changed a calibrated path bank');
    for(const k of ['joint','priorJoint','fullBetter','recentBetter','earlyNoWorse','scores','quiet','lead','inclusiveJoint']) tally(g?.[k],batch.n,check);
    check(g.joint.passed===fold[name+'Joint'].passed && g.joint.passed<=Math.min(g.lead.passed,g.quiet.passed,g.scores.passed) &&
      g.scores.passed<=Math.min(g.fullBetter.passed,g.recentBetter.passed,g.earlyNoWorse.passed),'changed a joint pass count');
    const doubleJoint=t.concentration[name+'Joint'];
    if (second) tally(doubleJoint,batch.n,check);
    else check(doubleJoint===null,'reported a second omitted contraction without a loss reduction');
    validatePaired(batch.pairedVsPrior,g.priorJoint,g.joint,batch.n,check);
  }
}
