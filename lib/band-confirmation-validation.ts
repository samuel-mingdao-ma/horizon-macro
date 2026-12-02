import type {MacroSnapshot as Row} from './live-data';
import {tally,validatePaired} from './majority-validation.ts';

const periods=['all','rolling120','earlier','earlierWithoutMay2006'] as const;
const policies=['base','primary','narrow','wide','symmetric'] as const;
const batches=['primary','replication'] as const;
const close=(a:number,b:number)=>Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)<1e-10;
function check(value:unknown,reason:string):asserts value {
  if (!value) throw new Error('Band confirmation '+reason);
}

function verifyReading(row:Row, forecast:Row, evidence:Row) {
  check(row && (row.date??row.issueDate)===(forecast.date??forecast.issueDate) &&
    row.featureDate===evidence.featureDate && row.probability===forecast.confirmedProbability &&
    row.rawProbability===forecast.probability && row.levelAlert===forecast.levelAlert && row.baseAlert===forecast.walkAlert,
    'changed the forecast, its date, or a reference alert');
  for (const key of ['claimsRising','creditTightening','permitsSlowing','votes','observedSignals']) {
    check(row[key]===evidence[key],'changed the lagged macro evidence');
  }
  if (row.probability===null) {
    check(row.primaryAlert===null && row.inBand===null && row.primaryVeto===null,'issued a decision without a probability');
    return;
  }
  const inBand=row.probability>=.30 && row.probability<.32;
  const veto=Boolean(row.baseAlert && inBand && (row.observedSignals!==3 || row.votes<2));
  check(row.inBand===inBand && row.primaryVeto===veto && row.primaryAlert===(row.baseAlert && !veto),'misapplied the vote or the band boundaries');
}

function verifyObserved(trial:Row,parent:Row) {
  for (const key of periods) {
    const rows:Row[]=trial.months.filter((r:Row)=>{
      if (key==='all') return true;
      if (key==='rolling120') return r.recent;
      return !r.recent && (key==='earlier' || r.date!== '2006-05-01');
    });
    const s=trial.observed[key], reference=parent.observed[key];
    const count=(field:string,target:number)=>rows.filter(r=>r.target===target && r[field]).length;
    check(s?.n===rows.length && s.n===reference.n && s.levelQuiet===reference.levelQuiet && s.baseQuiet===reference.walkQuiet &&
      s.primaryQuiet===count('primaryAlert',0) && s.baseHits===count('baseAlert',1) && s.primaryHits===count('primaryAlert',1) &&
      s.positiveN===rows.filter(r=>r.target===1).length,'changed an observed cohort or warning count');
    for(const [name,field] of [['probabilityBrier','confirmedBrier'],['refitBrier','confirmedRefitBrier'],['majorityBrier','majorityBrier'],['hardBrier','hardBrier'],['horizonBrier','horizonBrier']]) {
      check(close(s[name],reference[field]),'changed a probability score');
    }
  }
}

export function validateBandConfirmation(trial:Row,snapshot:Row) {
  const parent=snapshot.spellWalkTrial, permits=snapshot.permitTaperTrial;
  check(trial?.spec?.id==='expansion-onset-band-confirm-v1' && trial.spec.parentId===parent.spec.id &&
    Array.isArray(trial.months) && trial.months.length===parent.months.length,'lost its specification or monthly forecasts');
  check(trial.spec.threshold===.30 && trial.spec.requiredVotes===2 && trial.spec.requiredObserved===3 &&
    trial.spec.targetPassRate===.2909,'changed the warning or simulation target');
  for(const [key,lo,hi] of [['base',null,null],['primary',.30,.32],['narrow',.30,.31],['wide',.30,.33],['symmetric',.28,.32]] as const) {
    const bounds=trial.spec.rules?.[key];
    check(bounds?.low===lo && bounds.high===hi,'changed a confirmation band');
  }
  for(const [i,row] of trial.months.entries()) {
    const p=parent.months[i];
    verifyReading(row,p,permits.months[i]);
    check(row.date===p.date && row.target===p.target && row.recent===p.recent,'changed a scored outcome');
    for(const name of batches) {
      const m=row[name], n=parent[name].n;
      const integer=(v:number)=>Number.isInteger(v) && v>=0 && v<=n;
      check(m && ['baseAlerts','primaryAlerts','bandAlerts','removed','unexpectedAlerts','quietCapRescues','jointRescues','actionableRescues','upwardCrossings','unexpectedRescues'].every(f=>integer(m[f])) &&
        m.baseAlerts-m.primaryAlerts===m.removed && m.removed<=m.bandAlerts && m.bandAlerts<=m.baseAlerts &&
        m.unexpectedAlerts===(row.baseAlert?0:m.baseAlerts) && m.unexpectedRescues===(row.baseAlert?0:m.quietCapRescues) &&
        m.actionableRescues<=Math.min(m.quietCapRescues,m.removed) && m.jointRescues<=m.quietCapRescues &&
        m.quietCapRescues<=(row.target?0:m.baseAlerts),
        'changed the monthly path attribution');
    }
  }
  verifyReading(trial.latest,parent.latest,permits.latest);
  verifyObserved(trial,parent);
  const episodes:Row[]=permits.episodes;
  check(trial.episodes?.length===episodes.length,'changed the number of observed recessions');
  for(const [i,e] of episodes.entries()) {
    const alerts=permits.months.filter((r:Row,j:number)=>r.onsetDate===e.onsetDate && trial.months[j].primaryAlert);
    const lead=alerts.length?Math.max(...alerts.map((r:Row)=>r.monthsToOnset)):null;
    const actual=trial.episodes[i];
    check(actual.onsetDate===e.onsetDate && actual.coverage===e.coverage && actual.levelLead===e.observedLevelLead &&
      actual.baseLead===e.observedMajorityLead && actual.primaryLead===lead,'changed an observed recession lead');
  }
  for(const name of batches) {
    const b=trial[name], ref=parent[name];
    check(b?.n===ref.n && b.seed===ref.seed && b.requiredPasses===Math.ceil(b.n*2909/10000),'changed the historical paths or joint target');
    tally(b.scoreOnly,b.n,check);
    tally(b.refitScoreOnly,b.n,check);
    const analysis=b.concentration;
    const top=trial.months.filter((r:Row)=>!r.target).sort((a:Row,z:Row)=>z[name].unexpectedAlerts-a[name].unexpectedAlerts || a.date.localeCompare(z.date)).slice(0,2);
    check(analysis && JSON.stringify(analysis.dates)===JSON.stringify(top.map((r:Row)=>r.date)),'changed the two diagnostic months');
    for(const key of ['onlyTopTwo','excludingTopTwo']) {
      tally(analysis[key],b.n,check);
      check(analysis[key].passed<=b.scoreOnly.passed,'exceeded the matched probability ceiling');
    }
    const base=b.rules.base.gates;
    check(base.joint.passed===ref.gates.confirmedJoint.passed && base.refitJoint.passed===ref.gates.confirmedRefitJoint.passed &&
      base.quiet.passed===ref.gates.quiet.passed && base.lead.passed===ref.gates.lead.passed,'changed the previous experiment');
    for(const policy of policies) {
      const r=b.rules[policy], g=r.gates;
      for(const key of ['lead','quiet','ceiling','joint','refitJoint']) tally(g[key],b.n,check);
      check(g.ceiling.passed<=Math.min(g.lead.passed,g.quiet.passed) && g.joint.passed<=Math.min(g.ceiling.passed,b.scoreOnly.passed) &&
        g.refitJoint.passed<=b.refitScoreOnly.passed && g.quiet.passed>=base.quiet.passed &&
        g.lead.passed<=base.lead.passed,'changed the joint event or its component gates');
      validatePaired(r.pairedVsBase,base.joint,g.joint,b.n,check);
      check(r.episodes?.length===episodes.length && r.episodes.every((e:Row,i:number)=>e.onsetDate===episodes[i].onsetDate &&
        [e.earlier,e.equal,e.later,e.misses,e.baseMisses].every(x=>Number.isInteger(x) && x>=0 && x<=b.n) &&
        e.earlier===0 && e.equal+e.later===b.n && e.misses>=e.baseMisses),'changed an episode-level simulation count');
    }
  }
}
