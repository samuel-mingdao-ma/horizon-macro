'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {RiskRampTrial,RampMonth} from '../lib/risk-ramp-types';
import type {CycleGate,CycleScores} from '../lib/cycle-holdout-types';
import type {SpellWindow} from '../lib/spell-walk-types';
import './leading-indicators.css';
import './multi-spell.css';
import './cycle-holdout.css';
import './risk-ramp.css';

const bankKeys=['primary','replication'] as const;
const bankLabels={primary:'Primary sample',replication:'Second seed'};
const numeric=new Intl.NumberFormat('en-US');
const percentages=new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:3});
const pct=(value:number)=>percentages.format(value);
const dateFormat=new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const month=(date:string)=>dateFormat.format(new Date(date.slice(0,7)+'-15T12:00:00Z'));
const score=(value:number|null)=>value===null?'—':value.toFixed(6);
const fixed=(value:number|null,places:number,suffix='')=>value===null?'—':value.toFixed(places)+suffix;
const periods:[SpellWindow,string][]=[
  ['all','Full sample'],['rolling120','Recent 10 years'],['earlier','Earlier history'],['earlierWithoutMay2006','Earlier, excluding May 2006'],
];
const gates:[CycleGate,string][]=[
  ['fullBetter','Lower full-sample Brier'],['recentBetter','Lower recent-decade Brier'],
  ['earlyNoWorse','Earlier error limits'],['scores','All probability tests'],
  ['lead','Extra month before the 2001 recession'],['quiet','30% false-alarm limits'],
  ['joint','All conditions, gradual activation'],['priorJoint','All conditions, fixed 40% activation'],
  ['inclusiveJoint','All conditions, both contractions retained in scoring'],
];
function median(rows:RampMonth[],field:'claimsGrowth12'|'credit'|'permitGrowth6'|'rawProbability'|'votes') {
  const values=rows.map(r=>r[field]).filter((v):v is number=>v!==null).sort((a,b)=>a-b);
  if(!values.length) return null;
  const mid=Math.floor(values.length/2);
  return values.length%2?values[mid]:(values[mid-1]+values[mid])/2;
}

function JointTest({trial}:{trial:RiskRampTrial}) {
  const goal=trial.spec.targetPassRate;
  const {all,rolling120}=trial.observed;
  const improves=(v:typeof all)=>v.probabilityBrier!==null && v.hardBrier!==null && v.probabilityBrier<v.hardBrier-1e-12;
  const count=[all,rolling120].filter(improves).length;
  const tied=[all,rolling120].every(v=>v.probabilityBrier!==null && v.hardBrier!==null && Math.abs(v.probabilityBrier-v.hardBrier)<1e-12);
  const inBand=trial.months.filter(r=>!r.excluded && r.inRamp);
  const used=inBand.filter(r=>r.probability<r.rawProbability-1e-12).length;
  const fallback=inBand.filter(r=>r.informativeSpells<trial.spec.minimumInformativeSpells).length;
  const hits=bankKeys.filter(k=>trial[k].gates.joint.passed>=trial[k].requiredPasses).length;
  return <section className="li-section ms-results">
    <h2>{tied?'Observed Brier ties the hard screen':count===2?'Lower observed Brier in both windows':count===1?'Only one observed window improves':'Observed Brier misses the improvement test'}</h2>
    <p>With both contractions removed, {used} of {inBand.length} eligible forecasts inside the ramp received a discount on recorded yields. {inBand.length>0 && fallback===inBand.length && <>Each had fewer than {trial.spec.minimumInformativeSpells} informative prior contractions at the decision date. </>}Full-sample Brier is <strong>{score(all.probabilityBrier)}</strong> against {score(all.hardBrier)} for the hard permit screen. Recent-decade Brier is <strong>{score(rolling120.probabilityBrier)}</strong> against {score(rolling120.hardBrier)}.</p>
    <h3 className="rr-subhead">Joint pass rates under simulated yields</h3>
    <p>Each passing path lowers full and recent Brier errors, preserves the earlier score limits and the extra month of warning in 2001, and stays within the original 30% false-alarm counts.</p>
    <figure className="ms-rates" aria-label="Share of rate paths passing all conditions under gradual activation">
      {bankKeys.map(k=>{const g=trial[k].gates.joint;return <div key={k} className="ms-rate">
        <div>{bankLabels[k]}<small>{numeric.format(g.passed)} of {numeric.format(g.n)} paths</small></div>
        <strong>{pct(g.rate)}</strong><div className="ms-meter" aria-hidden="true"><span style={{width:pct(g.rate)}}/><i style={{left:pct(goal)}}/></div>
      </div>;})}
      <figcaption><i aria-hidden="true"/>{pct(goal)} target. {hits===2?'Both simulations reach this target.':hits===1?'One simulation reaches this target.':'Both simulations fall short.'} With fixed 40% activation on the same paths, {pct(trial.primary.gates.priorJoint.rate)} and {pct(trial.replication.gates.priorJoint.rate)} pass.</figcaption>
    </figure>
    <details><summary>Compare each pass condition</summary>
      <div className="li-scroll" role="region" aria-label="Component and joint simulation pass rates" tabIndex={0}>
        <table><thead><tr><th scope="col">Condition</th>{bankKeys.map(k=><th scope="col" key={k}>{bankLabels[k]}</th>)}</tr></thead>
          <tbody>{gates.map(([gate,label])=><tr key={gate}><th scope="row">{label}</th>{bankKeys.map(k=><td key={k}>{pct(trial[k].gates[gate].rate)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <p className="li-note">Score tests compare each path with both the hard permit screen and the original probabilities. False alarms must stay within the original and same-path 30% counts on the reduced and complete calendars. Both simulation batches reuse the same historical recession outcomes.</p>
      <a className="li-download" href="/api/download?file=riskrampdraws">Download path-by-path results</a>
    </details>
  </section>;
}

function ScoreTable({data}:{data:CycleScores}) {
  return <div className="li-scroll rr-score-table" role="region" aria-label="Brier scores and false warnings by evaluation window" tabIndex={0}><table>
    <thead><tr><th scope="col">Evaluation window</th><th scope="col">Hard permit screen</th><th scope="col">Fixed 40% gate</th><th scope="col">Gradual gate</th><th scope="col">False warnings<small>Gradual / 30% line</small></th></tr></thead>
    <tbody>{periods.map(([k,label])=>{const v=data[k];return <tr key={k}><th scope="row">{label}<small>{numeric.format(v.n)} forecast months</small></th><td>{score(v.hardBrier)}</td><td>{score(v.priorBrier)}</td><td>{score(v.probabilityBrier)}</td><td>{v.quiet} / {v.levelQuiet}</td></tr>;})}</tbody>
  </table></div>;
}

function Outcomes({trial}:{trial:RiskRampTrial}) {
  const [scope,setScope]=useState('reduced');
  const data=scope==='reduced'?trial.observed:trial.inclusive;
  const issues=trial.months.filter(r=>scope!=='reduced'||!r.excluded);
  const changed=issues.filter(r=>Math.abs(r.probability-r.priorProbability)>1e-12);
  const improved=changed.filter(r=>(r.probability-r.target)**2<(r.priorProbability-r.target)**2);
  const harmed=changed.filter(r=>(r.probability-r.target)**2>(r.priorProbability-r.target)**2);
  const recession=trial.episodes.find(r=>r.onsetDate.startsWith('2001-'));
  const lead=(n:number|null)=>n===null?'no advance warning':n+' months of warning';
  return <section className="li-section">
    <h2>Probability errors and warning costs</h2>
    <div className="ms-control"><label className="li-select">Scoring calendar
      <select value={scope} onChange={e=>setScope(e.target.value)}><option value="reduced">Both contractions excluded</option><option value="all">Include both in scoring</option></select>
    </label></div>
    <ScoreTable data={data}/>
    <p className="li-note">Smaller Brier scores indicate more accurate probabilities. Both calendars exclude {month(trial.spec.omittedIssue)} and both held-out contractions from discount selection.</p>
    <p>The gradual gate changed {changed.length} monthly probabilities relative to the fixed 40% gate. Squared error fell in {improved.length} months and rose in {harmed.length}, including {harmed.filter(r=>r.target===1).length} forecasts followed by recession.</p>
    {recession&&<p>For the 2001 recession, the gradual rule gave <strong>{lead(recession.lead)}</strong> and the 30% line gave {lead(recession.levelLead)}.</p>}
  </section>;
}

function Cohorts({trial}:{trial:RiskRampTrial}) {
  const [outcome,setOutcome]=useState('all');
  const [period,setPeriod]=useState('all');
  const [band,setBand]=useState('below');
  const [selected,setSelected]=useState('');
  const {lower,upper}=trial.spec;
  const limit=upper+(upper-lower);
  const population=trial.months.filter(r=>!r.excluded && r.spellStart!==null && r.eligible &&
    (period==='all'||r.recent) && (outcome==='all'||(outcome==='onset'?r.target===1:r.target===0)));
  const below=population.filter(r=>r.rawProbability>lower && r.rawProbability<upper);
  const above=population.filter(r=>r.rawProbability>=upper && r.rawProbability<limit);
  const groups=[below,above];
  const recentlyBelow=trial.months.filter(r=>r.recent && !r.excluded && r.inRamp);
  const recentOnsets=recentlyBelow.filter(r=>r.target===1);
  const cases=band==='below'?below:above;
  const row=cases.find(r=>r.date===selected)??cases[0];
  const fields=[['claimsGrowth12','Jobless claims growth over 12 months',2,'%'],['credit','Credit conditions index',3,''],
    ['permitGrowth6','Building permits growth over 6 months',2,'%'],['votes','Worsening signals out of three',1,''],
    ['rawProbability','Original recession risk',2,'%']] as const;
  const labels=[pct(lower)+' < risk < '+pct(upper),pct(upper)+' ≤ risk < '+pct(limit)];
  return <section className="li-section"><h2>Which forecasts did the 40% cutoff skip?</h2>
    <p>These are expansion-month forecasts during building-permit contractions, with all three signals available and at most one worsening. The two held-out contractions are excluded.</p>
    <div className="ms-control rr-filter"><label className="li-select">Evaluation period
      <select value={period} onChange={e=>setPeriod(e.target.value)}><option value="all">Full sample</option><option value="recent">Recent 10 years</option></select></label>
      <label className="li-select">Outcome over the following year
      <select value={outcome} onChange={e=>setOutcome(e.target.value)}><option value="all">All outcomes</option><option value="onset">Entered recession</option><option value="quiet">No recession onset</option></select>
    </label></div>
    <div className="li-scroll co-profile rr-median-table" role="region" tabIndex={0} aria-label="Dated signal medians below and above the previous risk gate"><table>
      <thead><tr><th scope="col">Issue-time comparison</th>{groups.map((group,i)=><th key={labels[i]} scope="col">{labels[i]}<small>{group.length} months · {new Set(group.map(r=>r.spellStart)).size} contractions</small></th>)}</tr></thead>
      <tbody>{fields.map(([key,label,digits,unit])=><tr key={key}><th scope="row">{label}<small>Median</small></th>
        {groups.map((group,i)=>{const v=median(group,key);return <td key={i}>{fixed(key==='rawProbability'&&v!==null?v*100:v,digits,unit)}</td>;})}</tr>)}
        <tr><th scope="row">Recession within one year</th>{groups.map((g,i)=><td key={i}>{g.filter(r=>r.target).length} of {g.length}</td>)}</tr>
        <tr><th scope="row">Lower probability with the gradual gate<small>Compared with the fixed gate</small></th>{groups.map((g,i)=><td key={i}>{g.filter(r=>r.probability<r.priorProbability-1e-12).length} of {g.length}</td>)}</tr>
      </tbody>
    </table></div>
    {recentlyBelow.length>0&&<p>Across the recent decade, {recentOnsets.length} of {recentlyBelow.length} eligible subthreshold forecasts preceded recession within a year.{recentOnsets.length>0 && <> Lowering risk in {recentOnsets.length===1?'that month':'those months'} would increase squared error.</>}</p>}
    <h3 className="rr-subhead">Inspect a forecast month</h3>
    <div className="ms-control rr-filter">
      <label className="li-select">Original risk band<select value={band} onChange={e=>setBand(e.target.value)}><option value="below">{labels[0]}</option><option value="above">{labels[1]}</option></select></label>
      <label className="li-select">Forecast month<select value={row?.date??''} onChange={e=>setSelected(e.target.value)} disabled={!row}>
        {cases.map(r=><option key={r.date} value={r.date}>{month(r.date)}</option>)}{!row&&<option value="">No matching forecast</option>}
      </select></label>
    </div>
    {row?<div className="rr-case" aria-live="polite">
      <h3>{month(row.date)}</h3>
      <p className="rr-dates">Inputs through {month(row.featureDate)} · Contraction began {month(row.spellStart!)}.</p>
      <p>Jobless claims growth was {fixed(row.claimsGrowth12,2,'%')}, the credit index was {fixed(row.credit,3)} and permit growth was {fixed(row.permitGrowth6,2,'%')}. {row.votes} of the three signals worsened.</p>
      <p>Original risk was <strong>{pct(row.rawProbability)}</strong>. The 40% rule issued {pct(row.priorProbability)} and the gradual rule issued <strong>{pct(row.probability)}</strong>. {row.target?'A recession began':'No recession began'} in the next twelve months.</p>
      <p>The gradual rule had {row.informativeSpells} informative prior contractions at the lock. {row.informativeSpells<trial.spec.minimumInformativeSpells?'The hard screen applied because the minimum training count was not reached.':<>At this permit reading, the full earned relative discount was {pct(row.fullRelativeCut)}.</>}</p>
    </div>:<p className="li-note">No forecast months meet this combination of risk band and outcome.</p>}
  </section>;
}

function PathEvidence({trial}:{trial:RiskRampTrial}) {
  const [bank,setBank]=useState<'primary'|'replication'>('primary');
  const data=trial[bank];
  const key=bank==='primary'?'primaryPaths':'replicationPaths';
  const retained=trial.months.filter(r=>!r.excluded);
  const changed=retained.filter(r=>r.spellStart!==null && (r[key].changedVsHard>0 || r[key].above40ChangedVsPrior>0));
  const newCuts=changed.filter(r=>r[key].below40Changed>0);
  const refits=changed.filter(r=>r[key].above40ChangedVsPrior>0);
  const dir=(x:number)=>(x>0?'+':'')+x.toFixed(7);
  const c=trial.concentration;
  return <section className="li-section">
    <h2>Which months change under simulated yields?</h2>
    <div className="ms-control"><label className="li-select">Rate simulation sample<select value={bank} onChange={e=>setBank(e.target.value as typeof bank)}>
      {bankKeys.map(k=><option key={k} value={k}>{bankLabels[k]} · {numeric.format(trial[k].n)} paths</option>)}
    </select></label></div>
    <p>In {newCuts.length} retained contraction months, at least one path produced a different forecast from the hard screen with original risk below 40%. In {refits.length} months, a path at or above 40% changed relative to the prior gate after the discount was reselected.</p>
    {changed.length>0 && <div className="li-scroll co-origins" role="region" aria-label="Monthly pricing and loss changes across rate paths" tabIndex={0}><table>
      <thead><tr><th scope="col">Forecast month</th><th scope="col">Issued raw risk</th><th scope="col">Any repricing<small>vs hard screen</small></th><th scope="col">Repriced below 40%<small>vs hard screen</small></th><th scope="col">Changed at 40%+<small>vs fixed gate</small></th><th scope="col">Mean loss change<small>vs hard screen</small></th></tr></thead>
      <tbody>{changed.map(r=><tr key={r.date}><th scope="row">{month(r.date)}</th><td>{pct(r.rawProbability)}</td><td>{pct(r[key].changedVsHard/data.n)}</td><td>{pct(r[key].below40Changed/data.n)}</td><td>{pct(r[key].above40ChangedVsPrior/data.n)}</td><td>{dir(r[key].meanLossChangeVsHard)}</td></tr>)}</tbody>
    </table></div>}
    {data.passMedianVsHard.all!==null && data.passMedianVsHard.rolling120!==null &&
      <p>Among paths passing every test in this batch, the median Brier change against the hard screen is <strong>{data.passMedianVsHard.all.toFixed(9)}</strong> over the full sample and <strong>{data.passMedianVsHard.rolling120.toFixed(9)}</strong> over the recent decade.</p>}
    <p className="li-note">Percentages use all {numeric.format(data.n)} paths. The risk band uses each path’s repriced original risk. Negative loss changes mean a better probability forecast on average.</p>
    {c.additionalStart&&<div className="ms-caveat"><h3>Remove the largest remaining source of simulated gains</h3>
      <p>The contraction beginning <strong>{month(c.additionalStart)}</strong> contributes the largest expected reduction in squared error against the hard screen in the primary sample. Removing that entire contraction from training and scoring in both batches leaves {c.remaining.all.n} scored months.</p>
      <p>After this third exclusion, full and recent Brier are {score(c.remaining.all.probabilityBrier)} and {score(c.remaining.rolling120.probabilityBrier)} under the gradual gate. The hard screen scores {score(c.remaining.all.hardBrier)} and {score(c.remaining.rolling120.hardBrier)}. {c.primaryJoint&&c.replicationJoint&&<>Joint pass rates are <strong>{pct(c.primaryJoint.rate)}</strong> and <strong>{pct(c.replicationJoint.rate)}</strong>.</>}</p>
    </div>}
  </section>;
}

function GateIllustration({trial}:{trial:RiskRampTrial}) {
  const {lower,upper,maximumDiscount}=trial.spec;
  const [rawPercent,setRawPercent]=useState(35);
  const strength=maximumDiscount/2;
  const base=rawPercent/100;
  const fraction=Math.max(0,Math.min(1,(base-lower)/(upper-lower)));
  const reduction=base>=upper?base*strength:upper*strength*fraction;
  const fixedCut=base>=upper?base*strength:0;
  return <section className="li-section"><h2>How a discount phases in</h2>
    <p>For a qualifying permit contraction, the new rule starts at {pct(lower)} raw risk and reaches the full earned discount at {pct(upper)}. Between the two, the size of the cut in probability points rises in a straight line.</p>
    <div className="rr-slider">
      <label htmlFor="ramp-demo">Illustrative original risk <output htmlFor="ramp-demo">{pct(base)}</output></label>
      <input id="ramp-demo" type="range" min={25} max={50} step={.5} value={rawPercent} onChange={e=>setRawPercent(Number(e.target.value))}/>
      <div className="rr-scale" aria-hidden="true"><span>25%</span><span>50%</span></div>
    </div>
    <p aria-live="polite">With an earned relative discount of <strong>{pct(strength)}</strong>, the fixed gate issues <strong>{pct(base-fixedCut)}</strong> and the gradual gate issues <strong>{pct(base-reduction)}</strong>.</p>
    <p className="li-note">This illustration holds the permit discount constant. In the research test, each contraction reselects it using prior certified outcomes. At least {trial.spec.minimumInformativeSpells} informative earlier contractions are required. The maximum relative discount is {pct(maximumDiscount)}.</p>
  </section>;
}

export default function RiskRamp({trial}:{trial?:RiskRampTrial}) {
  const title='Recession risk near the 40% discount threshold';
  if(!trial) return <article className="li-research ms-study rr-study"><h1>{title}</h1><p>The next completed research build will supply the two-contraction holdout results.</p></article>;
  const exclusions=new Intl.ListFormat('en-US').format(trial.spec.heldOutStarts.map(month));
  return <article className="li-research ms-study co-study rr-study">
    <header className="li-title"><div><h1>{title}</h1><p>The contractions beginning {exclusions} are withheld from discount training and evaluation. Every fit also omits {month(trial.spec.omittedIssue)}.</p></div><a className="li-download" href="/api/download?file=riskramp"><Download size={16} aria-hidden="true"/>Monthly forecasts</a></header>
    <JointTest trial={trial}/>
    <Cohorts trial={trial}/>
    <PathEvidence trial={trial}/>
    <Outcomes trial={trial}/>
    <GateIllustration trial={trial}/>
    <section className="li-section">
      <h2>Current expansion forecast</h2>
      {trial.latest.probability===null?<p>The current issue is waiting for dated inputs.</p>:
        <p>For {month(trial.latest.issueDate)}, the model estimates a <strong>{pct(trial.latest.probability)}</strong> chance of entering recession over the following year, conditional on expansion. The warning is {trial.latest.alert?'on':'off'}.</p>}
      <nav className="ms-links" aria-label="Related research"><a className="li-download" href="#onedonor">One prior contraction</a><a className="li-download" href="#cycleholdout">Previous contraction holdout</a><a className="li-download" href="#multispell">Permit discount audit</a></nav>
    </section>
  </article>;
}
