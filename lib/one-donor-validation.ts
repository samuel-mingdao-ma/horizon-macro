import type {MacroSnapshot as Row} from './live-data';
import {tally, validatePaired} from './majority-validation.ts';
import {donorPreferences, forecast, names, same, verifyWindows, widths, type Forecast} from './permit-replay-validation.ts';
import {canEarnCut, evidenceFields, potentialCut, schedules} from './risk-ramp-validation.ts';

const excluded=['2022-08-01','2024-05-01','2025-07-01'];

function check(ok:unknown,detail:string):asserts ok {
  if(!ok) throw new Error('One-donor trial '+detail);
}

function pairedSchedules(r:Row,start:string|null):Forecast {
  const ramp=schedules(r,start);
  return {...ramp,previous:ramp.candidate};
}

export function validateOneDonor(t:Row,snapshot:Row) {
  const parent=snapshot.riskRampTrial, permits=snapshot.permitTaperTrial, folds=snapshot.multiSpellTrial.folds;
  const spec=t?.spec;
  check(spec?.id==='expansion-onset-one-donor-v1' && spec.parentId===parent.spec.id &&
    JSON.stringify(spec.heldOutStarts)===JSON.stringify(excluded) && spec.omittedIssue==='2006-05-01' &&
    spec.singleDonorWidth===2.5 && spec.singleDonorWeight===.25 && spec.maximumSingleRelativeCut===.0625 &&
    spec.lower===.30 && spec.upper===.40 && spec.targetPassRate===.2909,'changed the protocol');
  check(Array.isArray(t.months) && t.months.length===permits.months.length,'lost forecast origins');

  const cases:Forecast[]=permits.months.map((r:Row,i:number)=>pairedSchedules(r,parent.months[i].spellStart));
  const history=donorPreferences(folds,cases).filter(d=>!excluded.includes(d.start) && d.known && d.candidate!==null);
  const plans=new Map<string,{candidate:number[],previous:number[]}>();
  const sole=new Map<string,typeof history[number]>();
  for(const f of folds) {
    const available=history.filter(d=>d.start<f.start && d.known<f.start);
    const choices=available.map(d=>d.candidate as number);
    plans.set(f.start,{candidate:choices,previous:choices});
    if(available.length===1) sole.set(f.start,available[0]);
  }
  const live=pairedSchedules(permits.latest,parent.latest.spellStart);
  const all=[...cases,live].map(row=>forecast(row,plans,
    r=>r.candidate[0]+.25*(r.candidate[1]-r.candidate[0])));
  for(const [i,price] of all.entries()) {
    const {row,p,prior,alert,priorAlert}=price, r=row.source;
    const out=i===cases.length?t.latest:t.months[i];
    const choices=row.start?plans.get(row.start)?.candidate??[]:[];
    const donor=row.start?sole.get(row.start):undefined;
    const eligible=canEarnCut(r),missing=r.probability===null;
    const earnedCut=widths.map(w=>potentialCut(r,w));
    const healthy=r.observedSignals===3 && r.votes<=1 && r.permitGrowth6!==null && r.permitGrowth6>=0;
    let cut=healthy ? .25 : 0;
    if(donor) cut+=.25*earnedCut[1];
    else if(choices.length>=2) cut+=choices.reduce((s,id)=>s+earnedCut[id],0)/choices.length;
    check(out && (out.date??out.issueDate)===(r.date??r.issueDate) && out.target===r.target &&
      out.recent===r.recent && out.spellStart===row.start && out.excluded===excluded.includes(row.start??'') &&
      out.eligible===eligible && evidenceFields.every(k=>out[k]===r[k]),'changed a dated signal or exclusion');
    check(out.informativeSpells===choices.length && names.every((k,j)=>out.votesByWidth?.[k]===choices.filter(x=>x===j).length) &&
      out.singleDonorStart===(donor?.start??null) && out.singleDonorKnownFrom===(donor?.known??null) &&
      out.singleDonorChoice===(donor?names[donor.candidate as number]:null),'changed certified donor evidence');
    check(same(out.activation,missing?null:Math.min(1,Math.max(0,(r.probability-.30)/.10))) &&
      out.inRamp===(missing?null:eligible && r.probability>.30 && r.probability<.40) &&
      same(out.fullRelativeCut,missing?null:cut),'changed the activation or size of the awarded discount');
    check(same(out.probability,missing?null:p) && same(out.priorProbability,missing?null:prior) &&
      same(out.hardProbability,r.hardProbability) && same(out.rawProbability,r.probability) &&
      out.alert===(missing?null:alert) && out.priorAlert===(missing?null:priorAlert) && out.levelAlert===r.levelAlert,
      'changed the pilot forecast, the two-donor control or an issued warning');
    check(out.singleDonorApplied===(Boolean(donor) && !missing && Math.abs(p-prior)>1e-12) &&
      same(out.lossChangeVsHard,r.target==null?null:(p-r.hardProbability)*(p+r.hardProbability-2*r.target)),
      'changed the attributed pilot or monthly loss');
    if(i<cases.length) for(const name of ['primary','replication']) {
      const a=out[name+'Paths'];
      check(a && ['changedVsHard','changedVsPrior'].every(k=>Number.isInteger(a[k]) && a[k]>=0 && a[k]<=t[name]?.n) &&
        Number.isFinite(a.meanLossChangeVsHard),'changed a monthly simulation attribution');
    }
  }
  const scored=all.slice(0,-1);
  verifyWindows(t.inclusive,scored,check);
  verifyWindows(t.observed,scored.filter(r=>!excluded.includes(r.row.start??'')),check);
  check(Array.isArray(t.episodes) && t.episodes.length===parent.episodes.length,'lost recession coverage');
  for(const [i,e] of t.episodes.entries()) {
    const ref=parent.episodes[i], issues=scored.filter(p=>p.row.source.target && p.row.source.onsetDate===ref.onsetDate);
    const lead=(key:'alert'|'priorAlert')=>{
      const warnings=issues.filter(p=>p[key]);
      return warnings.length?Math.max(...warnings.map(p=>p.row.source.monthsToOnset)):null;
    };
    check(e.onsetDate===ref.onsetDate && e.coverage===ref.coverage && e.levelLead===ref.levelLead &&
      e.lead===lead('alert') && e.priorLead===lead('priorAlert'),'changed a historical lead');
  }
  for(const name of ['primary','replication']) {
    const b=t[name], ref=parent[name], g=b?.gates;
    check(b && b.n===ref.n && b.seed===ref.seed && b.requiredPasses===Math.ceil(b.n*spec.targetPassRate),'changed a simulation bank');
    for(const k of ['joint','priorJoint','fullBetter','recentBetter','earlyNoWorse','scores','quiet','lead','inclusiveJoint'])
      tally(g?.[k],b.n,check);
    check(g.joint.passed<=Math.min(g.scores.passed,g.lead.passed,g.quiet.passed) &&
      g.scores.passed<=Math.min(g.fullBetter.passed,g.recentBetter.passed,g.earlyNoWorse.passed),'changed the joint event');
    if(parent.concentration.additionalStart===excluded[2])
      check(g.priorJoint.passed===parent.concentration[name+'Joint'].passed,'changed the matched two-donor control');
    validatePaired(b.pairedVsPrior,g.priorJoint,g.joint,b.n,check);
  }
}
