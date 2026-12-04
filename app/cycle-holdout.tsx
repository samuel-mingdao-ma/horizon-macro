'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {CycleGate, CycleHoldoutTrial, CycleMonth, CycleScores} from '../lib/cycle-holdout-types';
import type {SpellWindow} from '../lib/spell-walk-types';
import './leading-indicators.css';
import './multi-spell.css';
import './cycle-holdout.css';

const dateFormat=new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const month=(date:string)=>dateFormat.format(new Date(date.slice(0,7)+'-15T12:00:00Z'));
const percent=new Intl.NumberFormat('en-US',{style:'percent',minimumFractionDigits:2,maximumFractionDigits:3});
const pct=(v:number)=>percent.format(v);
const number=new Intl.NumberFormat('en-US');
const score=(v:number|null)=>v===null?'—':v.toFixed(6);
const delta=(a:number|null,b:number|null)=>a===null||b===null?'—':(a>b?'+':'')+score(a-b);
const fixed=(v:number|null,digits:number,suffix='')=>v===null?'—':v.toFixed(digits)+suffix;

const windows:[SpellWindow,string][]=[['all','Full sample'],['rolling120','Recent 10 years'],['earlier','Earlier history'],['earlierWithoutMay2006','Earlier, excluding May 2006']];
const banks=['primary','replication'] as const;
const bankNames={primary:'Primary sample',replication:'Second seed'};

function spellAge(row:CycleMonth) {
  if(!row.spellStart) return null;
  const first=new Date(row.spellStart), issue=new Date(row.date);
  return 1+12*(issue.getUTCFullYear()-first.getUTCFullYear())+issue.getUTCMonth()-first.getUTCMonth();
}
function median(rows:CycleMonth[],field:'claimsGrowth12'|'credit'|'permitGrowth6'|'contractionMonths'|'votes'|'rawProbability'){
  const values=rows.map(r=>field==='contractionMonths'?spellAge(r):r[field]).filter((v):v is number=>v!==null).sort((a,b)=>a-b);
  if(!values.length) return null;
  const mid=Math.floor(values.length/2);
  return values.length%2?values[mid]:(values[mid-1]+values[mid])/2;
}

function SignalComparison({rows,removed}:{rows:CycleMonth[];removed:string}){
  const [scope,setScope]=useState('eligible');
  const focus=rows.filter(r=>r.spellStart===removed && r.focusChanged);
  const others=rows.filter(r=>{
    if(!r.spellStart || r.spellStart===removed) return false;
    if(scope==='all') return true;
    if(scope==='high') return r.rawProbability>=.40;
    if(r.rawProbability<.40 || r.observedSignals!==3 || r.votes>1) return false;
    return scope==='eligible' || (scope==='onset' ? r.target===1 : r.target===0);
  });
  const otherSpellCount=new Set(others.map(r=>r.spellStart)).size;
  const fields=[['claimsGrowth12','Initial claims, 12-month growth',2,'%'],['credit','Credit conditions index',3,''],
    ['permitGrowth6','Permits, 6-month growth',2,'%'],['contractionMonths','Months into contraction',1,''],
    ['votes','Worsening signals out of three',1,''],['rawProbability','Original recession probability',2,'%']] as const;
  return <section className="li-section">
    <h2>Signals in the 2024 forecasts</h2>
    <p>The previous model changed {focus.length} forecasts in the contraction that began in {month(removed)}. Compare the readings available at issue with other contractions.</p>
    <div className="ms-control"><label className="li-select">Comparison months
      <select value={scope} onChange={e=>setScope(e.target.value)}><option value="eligible">Other discount-eligible contraction months</option><option value="high">All other high-risk months (40%+)</option><option value="onset">Eligible, followed by recession</option><option value="quiet">Eligible, no onset within a year</option><option value="all">All other contraction months</option></select>
    </label></div>
    <div className="li-scroll co-profile" role="region" aria-label="Median signal levels by contraction group" tabIndex={0}>
      <table><thead><tr><th scope="col">Median at issue</th><th scope="col">2024 forecasts<small>{focus.length} months</small></th><th scope="col">Other contractions<small>{others.length} months · {otherSpellCount} {otherSpellCount===1?'spell':'spells'}</small></th></tr></thead>
      <tbody>{fields.map(([k,label,places,unit])=><tr key={k}><th scope="row">{label}</th>{[focus,others].map((items,i)=>{
        const v=median(items,k);return <td key={i}>{fixed(k==='rawProbability'&&v!==null?v*100:v,places,unit)}</td>;
      })}</tr>)}<tr><th scope="row">Followed by recession within a year</th>{[focus,others].map((group,i)=><td key={i}>{group.filter(r=>r.target).length} of {group.length}</td>)}</tr></tbody></table>
    </div>
    <p className="li-note">Discount eligibility requires an original risk of at least 40%, all three signals available and at most one worsening. Higher credit-index readings signal tighter financial conditions.</p>
    <details><summary>Compare how often each signal worsened</summary>
      <div className="li-scroll co-profile" role="region" aria-label="Signal deterioration three months before each issue" tabIndex={0}><table>
        <thead><tr><th scope="col">Change from three months earlier</th><th scope="col">2024 forecasts</th><th scope="col">Other contractions</th></tr></thead>
        <tbody>{([['claimsDelta','Jobless claims growth rose'],['creditDelta','Credit conditions tightened'],['permitsDelta','Permit growth slowed']] as const).map(([key,label])=><tr key={key}><th scope="row">{label}</th>{[focus,others].map((g,i)=>{
          const values=g.map(row=>row[key]).filter((x):x is number=>x!==null);
          const worse=values.filter(x=>key==='permitsDelta'?x<0:x>0).length;
          return <td key={i}>{worse} of {values.length}</td>;
        })}</tr>)}</tbody>
      </table></div>
    </details>
    <details><summary>Inspect dated readings in both groups</summary>
      <div className="li-scroll co-origins" role="region" aria-label="Dated readings for the selected comparison" tabIndex={0}><table>
        <thead><tr><th scope="col">Forecast</th><th scope="col">Contraction start</th><th scope="col">Signal month</th><th scope="col">Claims growth</th><th scope="col">Credit index</th><th scope="col">Permit growth</th><th scope="col">Worsening</th><th scope="col">Onset in 1 year</th></tr></thead>
        <tbody>{[...focus,...others].map(r=><tr key={r.date}><th scope="row">{month(r.date)}</th><td>{r.spellStart?month(r.spellStart):'—'}</td><td>{month(r.featureDate)}</td><td>{fixed(r.claimsGrowth12,2,'%')}</td><td>{fixed(r.credit,3)}</td><td>{fixed(r.permitGrowth6,2,'%')}</td><td>{r.votes} / 3</td><td>{r.target?'Yes':'No'}</td></tr>)}</tbody>
      </table></div>
    </details>
  </section>;
}

function RateTest({trial}:{trial:CycleHoldoutTrial}) {
  const goal=trial.spec.targetPassRate;
  const passed=banks.filter(key=>trial[key].gates.joint.passed>=trial[key].requiredPasses).length;
  const gates:[CycleGate,string][]=[['fullBetter','Lower full-sample Brier'],['recentBetter','Lower recent-decade Brier'],
    ['earlyNoWorse','Earlier Brier holds'],['scores','All probability conditions'],['lead','Extra month before the 2001 recession'],
    ['quiet','False-alarm limits'],['joint','All conditions, updated discount'],['priorJoint','All conditions, previous discount'],
    ['inclusiveJoint','Updated discount, scoring includes 2024']];
  return <section className="li-section ms-results">
    <h2>{passed===2?'Both samples reach ':passed===1?'One sample reaches ':'Both samples fall short of '}{pct(goal)}</h2>
    <p>A passing path retains the 2001 early warning, meets the 30% false-alarm limits and clears the Brier tests with the entire {month(trial.spec.heldOutStart)} contraction removed.</p>
    <figure className="ms-rates" aria-label="Share of interest-rate paths that pass the joint holdout test">
      {banks.map(key=>{const b=trial[key],g=b.gates.joint;return <div className="ms-rate" key={key}>
        <div>{bankNames[key]}<small>{number.format(g.passed)} of {number.format(g.n)} paths</small></div>
        <strong>{pct(g.rate)}</strong><div className="ms-meter" aria-hidden="true"><span style={{width:pct(g.rate)}}/><i style={{left:pct(goal)}}/></div>
      </div>;})}
      <figcaption><i aria-hidden="true"/>{pct(goal)} target. Under the previous discount, {pct(trial.primary.gates.priorJoint.rate)} and {pct(trial.replication.gates.priorJoint.rate)} pass on the same held-out samples.</figcaption>
    </figure>
    <RemainingEvidence trial={trial}/>
    <details><summary>Compare every pass condition</summary>
      <div className="li-scroll" role="region" aria-label="Joint holdout and component pass rates" tabIndex={0}><table>
        <thead><tr><th scope="col">Path condition</th>{banks.map(b=><th key={b} scope="col">{bankNames[b]}</th>)}</tr></thead>
        <tbody>{gates.map(([key,label])=><tr key={key}><th scope="row">{label}</th>{banks.map(b=><td key={b}>{pct(trial[b].gates[key].rate)}</td>)}</tr>)}</tbody>
      </table></div>
      <p className="li-note">Earlier Brier must hold against the hard screen and the original probabilities with and without May 2006 in scoring. False-alarm limits apply on the retained and complete calendars, against the observed and same-path 30% threshold.</p>
      <a className="li-download" href="/api/download?file=cycleholdoutdraws">Download individual path results</a>
    </details>
  </section>;
}

function ScoreTable({windowsData}:{windowsData:CycleScores}) {
  return <div className="li-scroll" role="region" aria-label="Observed errors and false warnings for each scoring window" tabIndex={0}><table>
    <thead><tr><th scope="col">Remaining window</th><th scope="col">Hard-screen Brier</th><th scope="col">Prior Brier</th><th scope="col">Updated Brier</th><th scope="col">False warnings<small>Updated / 30% rule</small></th></tr></thead>
    <tbody>{windows.map(([key,label])=>{const s=windowsData[key];return <tr key={key}><th scope="row">{label}<small>{s.n} forecast months</small></th><td>{score(s.hardBrier)}</td><td>{score(s.priorBrier)}</td><td>{score(s.probabilityBrier)}</td><td>{s.quiet} / {s.levelQuiet}</td></tr>;})}</tbody>
  </table></div>;
}

function RemainingEvidence({trial}:{trial:CycleHoldoutTrial}) {
  const remaining=trial.months.filter(r=>!r.inFocus);
  const key=trial.concentration.additionalStart;
  if(!key) return <p className="co-notice">No remaining contraction reduces total observed squared error against the hard screen.</p>;
  const paired=(r:CycleMonth)=>(r.probability-r.hardProbability)*(r.probability+r.hardProbability-2*r.target);
  const gains=new Map<string, number>();
  for (const r of remaining) {
    if(r.spellStart) gains.set(r.spellStart,(gains.get(r.spellStart)??0)+paired(r));
  }
  const winners=[...gains.values()].filter(x=>x< -1e-12).length;
  const changed=remaining.filter(r=>r.spellStart===key && Math.abs(paired(r))>1e-12);
  const rest=trial.concentration.remaining;
  const single=changed.length===1?changed[0]:null;
  return <div className="ms-caveat"><h3>Where the remaining improvement comes from</h3>
    <p>{winners===1?'Only one remaining contraction reduced total observed squared error.':'The largest remaining reduction in squared error came from one contraction.'} It started in <strong>{month(key)}</strong>.
      {' '}{single?<>Only the <strong>{month(single.date)}</strong> forecast changed. Risk moved from {pct(single.hardProbability)} to {pct(single.probability)} while six-month permit growth was {fixed(single.permitGrowth6,2,'%')}. {single.target?'A recession started':'No recession started'} within the next year.</>:
        <>{changed.length} forecasts had different errors in that contraction{changed.length<=6?' ('+changed.map(r=>month(r.date)).join(', ')+')':''}.</>}</p>
    <p>Exclude this contraction from training and scoring alongside the 2024 contraction. On the {number.format(rest.all.n)} remaining months, the updated model’s Brier is <strong>{score(rest.all.probabilityBrier)}</strong> and the hard screen’s is <strong>{score(rest.all.hardBrier)}</strong>. In the recent decade the scores are {score(rest.rolling120.probabilityBrier)} and {score(rest.rolling120.hardBrier)}.{trial.concentration.primaryJoint && trial.concentration.replicationJoint && <> The two joint pass rates are <strong>{pct(trial.concentration.primaryJoint.rate)}</strong> and <strong>{pct(trial.concentration.replicationJoint.rate)}</strong>.</>}</p>
  </div>;
}

function FoldSection({trial}:{trial:CycleHoldoutTrial}){
  const [selected,setSelected]=useState(trial.spec.heldOutStart);
  const fold=trial.folds.find(f=>f.start===selected)??trial.folds[0];
  if(!fold) return null;
  const scored=trial.folds.filter(f=>f.issues>0);
  const failures=scored.filter(f=>f.primaryJoint.passed<trial.primary.requiredPasses || f.replicationJoint.passed<trial.replication.requiredPasses);
  return <section className="li-section co-table">
    <h2>Remove one contraction at a time</h2>
    <p>Choose the contraction to remove from scoring and from all subsequent discount selections. The remaining sample includes expansion months outside permit contractions.</p>
    <p><strong>{scored.length-failures.length} of {scored.length}</strong> scored contraction omissions meet the joint target in both simulations.{failures.length>0 && failures.length<=5?' The omissions falling short in at least one sample begin in '+new Intl.ListFormat('en-US').format(failures.map(f=>month(f.start)))+'.':''}</p>
    <div className="ms-control"><label className="li-select">Omitted contraction, by first issue
      <select value={fold.start} onChange={e=>setSelected(e.target.value)}>{trial.folds.map(f=><option key={f.start} value={f.start}>{month(f.start)} · {f.issues} scored {f.issues===1?'month':'months'}</option>)}</select>
    </label></div>
    <div aria-live="polite"><h3>{month(fold.start)} contraction removed</h3>
      <p>{fold.issues} {fold.issues===1?'forecast month is':'forecast months are'} left out. Joint pass rates on the remaining sample are <strong>{pct(fold.primaryJoint.rate)}</strong> and <strong>{pct(fold.replicationJoint.rate)}</strong>.</p>
      <ScoreTable windowsData={fold.remaining}/>
      {fold.holdout.n>0&&<p className="li-note">On the {fold.holdout.n} removed {fold.holdout.n===1?'month alone':'months alone'}, the updated model scored {score(fold.holdout.probabilityBrier)} and the hard screen scored {score(fold.holdout.hardBrier)}.</p>}
    </div>
    <details><summary>Compare all contraction holdouts</summary>
      <div className="li-scroll co-origins" role="region" aria-label="Leave-one-contraction-out results" tabIndex={0}><table>
        <thead><tr><th scope="col">Omitted contraction</th><th scope="col">Months removed</th><th scope="col">Full Δ Brier</th><th scope="col">Recent Δ Brier</th>{banks.map(b=><th key={b} scope="col">{bankNames[b]} pass</th>)}</tr></thead>
        <tbody>{trial.folds.map(f=><tr key={f.start}><th scope="row">{month(f.start)}</th><td>{f.issues}</td><td>{delta(f.remaining.all.probabilityBrier,f.remaining.all.hardBrier)}</td><td>{delta(f.remaining.rolling120.probabilityBrier,f.remaining.rolling120.hardBrier)}</td><td>{pct(f.primaryJoint.rate)}</td><td>{pct(f.replicationJoint.rate)}</td></tr>)}</tbody>
      </table></div><p className="li-note">Δ Brier is the updated score minus the hard-screen score. A negative value indicates a smaller forecast error. Contractions with zero scored months remain in the calendar.</p>
    </details>
    <a className="li-download" href="/api/download?file=cycleholdoutfolds">Download contraction holdouts</a>
  </section>;
}

export default function CycleHoldout({trial}:{trial?:CycleHoldoutTrial}){
  const title='Recession forecasts beyond the 2024 contraction';
  if(!trial) return <article className="li-research ms-study co-study"><h1>{title}</h1><p>The next completed research build will supply these results.</p></article>;
  const episode=trial.episodes.find(e=>e.onsetDate.startsWith('2001-'));
  return <article className="li-research ms-study co-study">
    <header className="li-title"><div><h1>{title}</h1><p>Can the building-permit discount improve one-year recession forecasts after removing the 2024 housing contraction from evaluation?</p></div><a className="li-download" href="/api/download?file=cycleholdout"><Download size={16} aria-hidden="true"/>Monthly forecasts</a></header>
    <RateTest trial={trial}/>
    <section className="li-section"><h2>Observed forecasts with 2024 held out</h2>
      <p>Every discount selection excludes {month(trial.spec.omittedIssue)}. The earlier window is also scored with that issue removed. Lower Brier indicates a more accurate probability.</p>
      <ScoreTable windowsData={trial.observed}/>
      {episode&&<p>For the 2001 recession, the updated rule {episode.lead===null?'issued no advance warning':<>warned <strong>{episode.lead} months</strong> before onset</>}. The 30% threshold {episode.levelLead===null?'issued no advance warning':'warned '+episode.levelLead+' months before onset'}.</p>}
    </section>
    <SignalComparison rows={trial.months} removed={trial.spec.heldOutStart}/>
    <FoldSection trial={trial}/>
    <section className="li-section"><h2>How the discount is tested</h2>
      <p>Each new contraction locks its discount using completed earlier contractions whose outcomes were already public. At least two informative contractions must support a fitted discount. Each chooses a rule on its own months, and its forecast receives equal weight.</p>
      <p>The new rule phases out a discount as permits contract. For example, a 5-percentage-point half-width keeps half of the eligible discount at a 5% permit decline and a third at a 10% decline. The previous linear taper stopped discounting at its width. We tested this shape after inspecting the historical signal comparison. These widths measure the magnitude of the six-month permit decline.</p>
      <p>Both rate simulations reuse the same historical recession outcomes and dated economic signals. The joint rates measure sensitivity to rate paths across that history. Future forecasts provide the test on new business cycles.</p>
      {trial.latest.probability!==null&&<p>For {month(trial.latest.issueDate)}, the expansion-conditional probability of entering recession in the next year is <strong>{pct(trial.latest.probability)}</strong>.</p>}
      <nav className="ms-links" aria-label="Related research"><a className="li-download" href="#riskramp">40% risk threshold audit</a><a className="li-download" href="#multispell">Previous permit discount audit</a><a className="li-download" href="#bandconfirm">30% alert confirmation</a></nav>
    </section>
  </article>;
}
