import type {MacroSnapshot as Row} from './live-data';
import {tally, validatePaired} from './majority-validation.ts';
import {permitChoices, permitLossDifferences, preferredPermitSchedule} from './spell-walk-validation.ts';

const omit='2006-05-01';
const close=(a:unknown,b:number)=>typeof a==='number' && Number.isFinite(a) && Math.abs(a-b)<1e-9;
const same=(a:unknown,b:number|null)=>b===null ? a===null : close(a,b);
function check(ok:unknown,reason:string):asserts ok {
  if (!ok) throw new Error('Multi-spell discount '+reason);
}

function lossRecord(actual:Row,values:number[]) {
  check(actual && permitChoices.every((c,i)=>close(actual[c],values[i])),'changed a contribution to training loss');
}

function distinguishes(r:Row) {
  return permitChoices.some(c=>r[c+'Probability']!==r.hardProbability);
}

function trainingEvidence(rows:Row[]) {
  const informed=rows.some(distinguishes);
  const losses=permitLossDifferences(rows);
  return {informed,losses,choice:preferredPermitSchedule(losses)};
}

function weightedForecast(row:Row,votes:number[]) {
  if (row.probability===null) return null;
  const n=votes.reduce((a,b)=>a+b,0);
  if (n<2) return row.hardProbability as number;
  return permitChoices.reduce((sum,c,i)=>sum+votes[i]*row[c+'Probability'],0)/n;
}

function checkTraining(t:Row,walk:Row,taper:Row) {
  const evidence=new Map<string,Row[]>();
  for(const [i,r] of walk.months.entries()) {
    if (!r.spellStart) continue;
    if (!evidence.has(r.spellStart)) evidence.set(r.spellStart,[]);
    evidence.get(r.spellStart)!.push(taper.months[i]);
  }
  const fits=new Map<string,{votes:number[];withMay:number[]}>();
  check(Array.isArray(t.folds) && t.folds.length===walk.folds.length,'lost a contraction fold');
  for(const [i,f] of t.folds.entries()) {
    const old=walk.folds[i];
    check(f.start===old.start && f.end===old.end && f.knownFrom===old.knownFrom &&
      f.trainingSpells===old.trainingSpells && f.lastTrainingKnown===old.lastTrainingKnown,'changed a lock or its certified history');
    const training=walk.folds.slice(0,i).filter((x:Row)=>x.knownFrom && x.knownFrom<f.start);
    const votes=permitChoices.map(()=>0), withMay=permitChoices.map(()=>0), contributors=new Map<string,Row>();
    const totalLoss=permitChoices.map(()=>0), retainedLoss=permitChoices.map(()=>0);
    check(Array.isArray(f.contributors),'lost the contributing spells');
    for(const c of f.contributors) contributors.set(c.start,c);
    check(contributors.size===f.contributors.length,'duplicated a training spell');
    for(const prior of training) {
      const rows=evidence.get(prior.start)??[];
      const full=trainingEvidence(rows), removed=trainingEvidence(rows.filter(r=>r.date!==omit));
      if (!full.informed) continue;
      const c=contributors.get(prior.start);
      const members=rows.filter(distinguishes).map(r=>r.date);
      check(c && JSON.stringify(c.months)===JSON.stringify(members),'changed the informative months in a training spell');
      check(c && c.knownFrom===prior.knownFrom && c.withMayChoice===full.choice,'changed a contributing contraction');
      lossRecord(c.withMayLoss,full.losses);
      lossRecord(c.withoutMayLoss,removed.losses);
      if (removed.informed) {
        check(c.withoutMayChoice===removed.choice,'changed a spell vote after excluding May');
        votes[permitChoices.indexOf(removed.choice)]++;
      } else check(c.withoutMayChoice===null,'retained a vote with no remaining evidence');
      for(const [j,loss] of full.losses.entries()) {
        totalLoss[j]+=loss;
        retainedLoss[j]+=removed.losses[j];
      }
      withMay[permitChoices.indexOf(full.choice)]++;
      contributors.delete(prior.start);
    }
    check(contributors.size===0 && f.informativeSpells===votes.reduce((a,b)=>a+b,0) &&
      permitChoices.every((c,j)=>f.votes?.[c]===votes[j] && f.withMayVotes?.[c]===withMay[j]),'used an ineligible spell or changed the equal-weight vote');
    const pooled=votes.reduce((a,b)=>a+b,0)>=2?preferredPermitSchedule(retainedLoss):'hard';
    const previous=withMay.reduce((a,b)=>a+b,0)>=2?preferredPermitSchedule(totalLoss):'hard';
    check(f.pooledWithoutMay===pooled && f.pooledWithMay===previous,'changed the pooled-loss controls');
    fits.set(f.start,{votes,withMay});
  }
  const may=taper.months.find((r:Row)=>r.date===omit), infl=t.influence;
  const pos=walk.months.find((r:Row)=>r.date===omit);
  check(may && infl?.date===omit && infl.spellStart===pos.spellStart && infl.target===may.target &&
    infl.knownFrom===walk.folds.find((f:Row)=>f.start===pos.spellStart)?.knownFrom &&
    close(infl.probability,may.probability) && close(infl.permitGrowth6,may.permitGrowth6) &&
    infl.contractionMonths===may.contractionMonths,'changed the omitted month');
  lossRecord(infl.lossChangeVsHard,permitLossDifferences([may]));
  const peers=evidence.get(pos.spellStart)!.filter(distinguishes);
  check(Array.isArray(infl.cohort) && infl.cohort.length===peers.length,'changed the influence comparison months');
  for (const [i,r] of peers.entries()) {
    const c=infl.cohort[i];
    check(c && c.date===r.date && c.target===r.target && close(c.probability,r.probability) &&
      close(c.permitGrowth6,r.permitGrowth6),'changed the within-spell influence comparison');
    lossRecord(c.lossChangeVsHard,permitLossDifferences([r]));
  }
  return fits;
}

function checkObserved(t:Row,taper:Row,band:Row) {
  for (const name of ['all','rolling120','earlier','earlierWithoutMay2006','allWithoutMay2006']) {
    const rows:Row[]=t.months.filter((r:Row)=>{
      if (name==='rolling120') return r.recent;
      if (name==='earlier') return !r.recent;
      if (name==='earlierWithoutMay2006') return !r.recent && r.date!==omit;
      return name==='all' || r.date!==omit;
    });
    const s=t.observed?.[name];
    const count=(field:string,y:number)=>rows.filter(r=>r.target===y && r[field]).length;
    check(s?.n===rows.length && rows.length>0 && s.positiveN===rows.filter(r=>r.target).length &&
      s.levelQuiet===count('levelAlert',0) && s.quiet===count('alert',0) && s.hits===count('alert',1),'changed the evaluation cohort or alert counts');
    for (const [metric,column] of [['probabilityBrier','probability'],['majorityBrier','rawProbability'],
      ['hardBrier','hardProbability'],['oldRefitBrier','oldRefitProbability'],['withMayBrier','withMayProbability']]) {
      check(close(s[metric],rows.reduce((sum,r)=>sum+(r[column]-r.target)**2,0)/s.n),'changed an observed Brier score');
    }
  }
  check(Array.isArray(t.episodes) && t.episodes.length===band.episodes.length,'changed the historical onset calendar');
  for (const [i,e] of t.episodes.entries()) {
    const ref=band.episodes[i];
    const leads=taper.months.filter((r:Row,j:number)=>r.onsetDate===ref.onsetDate && t.months[j].alert).map((r:Row)=>r.monthsToOnset as number);
    check(e.onsetDate===ref.onsetDate && e.coverage===ref.coverage && e.levelLead===ref.levelLead &&
      e.priorLead===ref.primaryLead && e.lead===(leads.length?Math.max(...leads):null),'changed a recession lead');
  }
}

export function validateMultiSpell(t:Row,snapshot:Row) {
  const band=snapshot.bandConfirmationTrial, walk=snapshot.spellWalkTrial, taper=snapshot.permitTaperTrial;
  check(t?.spec?.id==='expansion-onset-multi-spell-v1' && t.spec.parentId===band.spec.id &&
    t.spec.omittedIssue===omit && t.spec.targetPassRate===.2909 && t.spec.minimumInformativeSpells===2 &&
    JSON.stringify(t.spec.choices)===JSON.stringify(permitChoices) &&
    permitChoices.every((c,i)=>t.spec.widths?.[c]===walk.spec.widths[i]) &&
    Array.isArray(t.months) && t.months.length===walk.months.length,'lost its specification or historical forecasts');
  const fits=checkTraining(t,walk,taper);
  const all=[...t.months,t.latest];
  for(const [i,row] of all.entries()) {
    const last=i===t.months.length, p=last?taper.latest:taper.months[i], w=last?walk.latest:walk.months[i];
    const f=fits.get(w.spellStart), price=weightedForecast(p,f?.votes??[]), withMay=weightedForecast(p,f?.withMay??[]);
    const unsupported=p.observedSignals!==3 || p.votes<2;
    check(row,'lost a forecast row');
    const veto=row.probability!==null && row.probability>=.30 && row.probability<.32 && unsupported;
    check(row && (row.date??row.issueDate)===(p.date??p.issueDate) && row.target===p.target && row.recent===p.recent &&
      row.spellStart===w.spellStart && row.informativeSpells===(f?.votes.reduce((a,b)=>a+b,0)??0),'changed a forecast origin or its training');
    check(same(row.probability,price) && same(row.withMayProbability,withMay) && same(row.oldRefitProbability,w.confirmedRefitProbability) &&
      same(row.hardProbability,p.hardProbability) && same(row.rawProbability,p.probability),'changed an issued probability');
    check(row.priorAlert===(last?band.latest:band.months[i]).primaryAlert && row.levelAlert===p.levelAlert && row.alert===(price===null?null:p.majorityAlert && !veto),'changed the alert confirmation');
  }
  checkObserved(t,taper,band);
  for(const key of ['primary','replication']) {
    const b=t[key], ref=band[key];
    check(b?.n===ref.n && b.seed===ref.seed && b.requiredPasses===ref.requiredPasses,'changed a path bank or the target');
    const g=b.gates;
    for (const gate of ['lead','quiet','scores','joint','oldRefitJoint','withMayJoint','fullBetter','recentBetter','earlyExMayNoWorse','fullyOmittedJoint']) tally(g?.[gate],b.n,check);
    check(g.oldRefitJoint.passed===ref.rules.primary.gates.refitJoint.passed &&
      g.fullyOmittedJoint.passed<=g.joint.passed && g.joint.passed<=Math.min(g.lead.passed,g.quiet.passed,g.scores.passed) &&
      g.scores.passed<=Math.min(g.fullBetter.passed,g.recentBetter.passed,g.earlyExMayNoWorse.passed),
      'changed the prior refit or strict joint event');
    validatePaired(b.pairedVsOldRefit,g.oldRefitJoint,g.joint,b.n,check);
  }
}
