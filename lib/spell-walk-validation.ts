import type {MacroSnapshot as Row} from './live-data';
import {tally} from './majority-validation.ts';

const widths = {hard:0, narrow:2.5, taper:5, wide:10} as const;
type Choice = keyof typeof widths;
export const permitChoices = Object.keys(widths) as Choice[];
const choices = permitChoices;
const periods = ['all','rolling120','earlier','earlierWithoutMay2006'] as const;
const omitted = '2006-05-01';
function check(ok:unknown, reason:string):asserts ok {
  if (!ok) throw new Error('Rolling permit test ' + reason);
}
const close=(x:unknown,y:number)=>typeof x==='number' && Number.isFinite(x) && Math.abs(x-y)<1e-9;
const sameProbability=(x:number|null,y:number|null)=>y===null?x===null:close(x,y);

function month(date:string,offset:number,day=1) {
  const [y,m]=date.split('-').map(Number);
  return new Date(Date.UTC(y,m-1+offset,day)).toISOString().slice(0,10);
}
const newest=(dates:string[])=>dates.length?dates.sort().at(-1)!:null;
type Pair={r:Row;old:Row};

export function permitLossDifferences(rows:Row[]) {
  return choices.map(c=>rows.reduce((s,r)=>s+(r[c+'Probability']-r.hardProbability)*(r[c+'Probability']+r.hardProbability-2*r.target),0));
}
export function preferredPermitSchedule(values:number[]) {
  return choices[values.indexOf(Math.min(...values))];
}

function validateFolds(folds:Row[],pairs:Pair[],releases:Row[]) {
  check(Array.isArray(folds) && folds.length>0,'lost its chronological folds');
  const prior:Row[]=[];
  const expected=new Map<string,{chosen:Choice;refit:Choice;confirmed:Choice;confirmedRefit:Choice;informative:number;months:number;spells:number}>();
  for (const f of folds) {
    const last=prior.at(-1);
    check(typeof f.start==='string' && f.start<=f.observedThrough && (f.end===null || f.end===f.observedThrough) &&
      (!last || last.observedThrough<f.start),'has overlapping or reversed contractions');
    const own=pairs.filter(({old})=>old.date>=f.start && old.date<=f.observedThrough);
    check(own.length===f.scoredMonths && own.every(({old})=>old.contractionMonths>0 && month(old.date,1-old.contractionMonths)===f.start),'changed a held-out spell');
    const cover=releases.find(c=>c.peak>=f.observedThrough);
    const certificates=own.map(({old})=>releases.find(c=>c.previousTrough<old.date && old.date<=c.peak)?.announced);
    const known=f.end && f.start>=pairs[0].old.date && own.length && cover && certificates.every(Boolean)
      ?newest([month(f.end,1),cover.announced,month(f.end,13,0),...certificates]):null;
    check(f.knownFrom===known,'changed when a training block became observable');
    const training=prior.filter(p=>p.knownFrom!==null && p.knownFrom<f.start);
    const trainRows=training.flatMap(p=>p.rows) as Row[];
    check(f.trainingSpells===training.length && f.trainingMonths===trainRows.length &&
      f.lastTrainingKnown===newest(training.map(p=>p.knownFrom)) && f.lastTrainingEnd===newest(training.map(p=>p.end)),
      'used a future confirmation or an unfinished training spell');
    const losses=permitLossDifferences(trainRows), chosen=preferredPermitSchedule(losses);
    check(f.chosen===chosen && f.selectedWidth===widths[chosen],'used a taper other than the past-loss minimum');
    for(const [i,c] of choices.entries()) check(sameProbability(f.trainingDifferences?.[c],trainRows.length?losses[i]/trainRows.length:null),'changed its training losses');
    const changed=own.filter(({r,old})=>r.walkProbability!==old.hardProbability);
    check(f.changedVsHard===changed.length && sameProbability(f.scoredChangeVsHard,own.length?permitLossDifferences(own.map(p=>p.old))[choices.indexOf(chosen)]/own.length:null),'changed the held-out fold score');
    const informative=(dropMay:boolean)=>training.filter(p=>p.rows.some((r:Row)=>(!dropMay||r.date!==omitted) && choices.some(c=>r[c+'Probability']!==r.hardProbability))).length;
    const count=informative(false), refit=preferredPermitSchedule(permitLossDifferences(trainRows.filter(r=>r.date!==omitted)));
    const confirmed=count>=2?chosen:'hard', confirmedRefit=informative(true)>=2?refit:'hard';
    check(f.informativeSpells===count && f.confirmedChosen===confirmed,'changed the two-spell evidence requirement');
    expected.set(f.start,{chosen,refit,confirmed,confirmedRefit,informative:count,months:trainRows.length,spells:training.length});
    prior.push({...f,rows:own.map(p=>p.old)});
  }
  return expected;
}

export function validateSpellWalk(t:Row, snapshot:Row) {
  const parent=snapshot.permitTaperTrial;
  check(t?.spec?.id==='expansion-onset-spell-walk-v1' && t.spec.parentId===parent.spec.id && t.spec.omittedIssue===omitted &&
    t.spec.targetPassRate===.2909 && JSON.stringify(t.spec.choices)===JSON.stringify(choices) &&
    Array.isArray(t.months) && t.months.length===parent.months.length,'lost its design or common forecast archive');
  const pairs:Pair[]=t.months.map((r:Row,i:number)=>({r,old:parent.months[i]}));
  const folds=validateFolds(t.folds,pairs,snapshot.segmentTrial.spec.announcements);
  for (const {r,old} of [...pairs,{r:t.latest,old:parent.latest}]) {
    const date=old.date??old.issueDate;
    check(r && (r.date??r.issueDate)===date && r.target===old.target && r.recent===old.recent,'changed the forecast origins or outcomes');
    const start=old.contractionMonths>0?month(date,1-old.contractionMonths):null;
    const plan=start?folds.get(start):undefined;
    const choice=plan?.chosen??'hard', refit=plan?.refit??'hard';
    check(r.spellStart===start && (!start||plan) && r.chosen===choice && r.selectedWidth===widths[choice] &&
      r.trainingMonths===(plan?.months??0) && r.trainingSpells===(plan?.spells??0),'changed a frozen forecast choice');
    check(sameProbability(r.walkProbability,old[choice+'Probability']) && sameProbability(r.refitProbability,old[refit+'Probability']) &&
      sameProbability(r.probability,old.probability) && sameProbability(r.hardProbability,old.hardProbability) && sameProbability(r.horizonProbability,old.horizonProbability) &&
      r.walkAlert===old.majorityAlert && r.levelAlert===old.levelAlert,'changed a matched probability or warning');
    const confirmed=plan?.confirmed??'hard', confirmedRefit=plan?.confirmedRefit??'hard';
    check(r.confirmedChosen===confirmed && r.informativeSpells===(plan?.informative??0) &&
      sameProbability(r.confirmedProbability,old[confirmed+'Probability']) && sameProbability(r.confirmedRefitProbability,old[confirmedRefit+'Probability']),
      'changed a two-spell forecast or its training sensitivity');
  }
  for (const k of periods) {
    const rows=pairs.filter(({old})=>{
      if (k==='all') return true;
      if (k==='rolling120') return old.recent;
      return !old.recent && (k==='earlier' || old.date!==omitted);
    });
    const o=t.observed[k], n=rows.length;
    check(o?.n===n && n>0,'changed a scoring window');
    for (const method of ['walk','refit','confirmed','confirmedRefit','hard','majority','horizon']) {
      const field=method==='majority'?'probability':method+'Probability';
      const loss=rows.reduce((sum,{r})=>sum+(r[field]-r.target)**2,0)/n;
      check(close(o[method+'Brier'],loss),'changed an observed Brier score');
    }
    const quiet=rows.filter(({old})=>old.target===0);
    check(o.quietN===quiet.length && o.levelQuiet===quiet.filter(({old})=>old.levelAlert).length &&
      o.walkQuiet===quiet.filter(({old})=>old.majorityAlert).length,'changed an observed false-alarm count');
    check(close(o.changeVsHard,o.walkBrier-o.hardBrier) && close(o.changeVsHorizon,o.walkBrier-o.horizonBrier),'changed its paired errors');
  }
  check(t.warning?.levelLead2001===parent.baseline.levelLead2001 && t.warning.walkLead2001===parent.baseline.ruleLead2001 &&
    t.warning.may2000Alert===parent.months.find((r:Row)=>r.date==='2000-05-01')?.majorityAlert,'changed the 2001 warning');
  for (const [batch,old] of [[t.primary,parent],[t.replication,parent.replication]]) {
    check(batch?.seed===old.seed && batch.n===old.n && batch.gates,'changed an empirical path bank');
    const g=batch.gates;
    for (const k of ['joint','priorJoint','legacy','ceiling','lead','quiet','allBetter','recentBetter','earlyExMayNoWorse','refitJoint','horizonJoint','horizonLegacy','hardLegacy','confirmedJoint','confirmedRefitJoint','confirmedLegacy']) tally(g[k],batch.n,check);
    check(g.lead.passed===old.policies.hard.gates.lead.passed && g.quiet.passed===old.policies.hard.gates.quietBoth.passed &&
      g.horizonLegacy.passed===old.policies.horizon.gates.joint.passed && g.hardLegacy.passed===old.policies.hard.gates.joint.passed,'changed the simulated alarm or legacy reference');
    check(g.joint.passed<=Math.min(g.priorJoint.passed,g.earlyExMayNoWorse.passed) &&
      g.priorJoint.passed<=Math.min(g.legacy.passed,g.allBetter.passed,g.recentBetter.passed) &&
      g.confirmedJoint.passed<=g.confirmedLegacy.passed && g.confirmedLegacy.passed<=g.ceiling.passed && g.confirmedRefitJoint.passed<=g.ceiling.passed &&
      g.legacy.passed<=g.ceiling.passed && g.ceiling.passed<=Math.min(g.quiet.passed,g.lead.passed) &&
      batch.requiredPasses===Math.ceil(batch.n*2909/10000) && batch.thresholdMet===(g.joint.passed>=batch.requiredPasses) &&
      batch.ceilingShortfall===Math.max(0,batch.requiredPasses-g.ceiling.passed),'changed a joint target or alarm ceiling');
  }
}
