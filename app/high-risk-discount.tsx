'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {DiscountMonth, DiscountPeriod, DiscountPolicy, HighRiskDiscountTrial} from '../lib/high-risk-discount-types';
import type {PassRate} from '../lib/path-simulation-types';
import './leading-indicators.css';
import './high-risk-discount.css';

const windows: DiscountPeriod[] = ['all','rolling120'];
const windowNames = {all:'Full sample',rolling120:'Recent 10 years'};
const counts = new Intl.NumberFormat('en-US');
const dates = new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const month = (date:string) => dates.format(new Date(date.slice(0,7)+'-01T12:00:00Z'));
const pct = (value:number,digits=2) => (100*value).toFixed(digits)+'%';
const signed = (x:number,digits:number) => (x===0?'':x<0?'−':'+')+Math.abs(x).toFixed(digits);
const pp = (value:number) => signed(100*value,2)+' pp';
const brierChange = (value:number) => signed(value,6);
const monthsAhead = (n:number|null) => n===null?'Missed':n.toString();
const countRate = (g:PassRate) => counts.format(g.passed)+' of '+counts.format(g.n);
const verdict = (on:boolean|null) => on===null?'unavailable':on?'on':'off';

function JointResult({trial}:{trial:HighRiskDiscountTrial}) {
  const p=trial.policies, a=p.majority.gates.joint, b=p.discount.gates.joint;
  const paired=trial.paired, strict=p.discount.gates.jointWithPairedBrier, rep=trial.replication;
  const scale=Math.max(.1,Math.ceil(Math.max(a.rate,b.rate)*10)/10);
  return <section className="li-section hd-result" aria-label="Joint simulation result">
    <h2>Paths passing every original condition</h2>
    <p>The same {counts.format(a.n)} Treasury histories test the 2001 warning, Brier error in both windows and both sets of false-alarm limits.</p>
    <figure className="hd-chart" aria-label="Joint pass rates for majority confirmation and the 25% discount">
      {[{label:'Majority confirmation',gate:a},{label:'25% discount',gate:b}].map(({label,gate},i)=>
        <div className={'hd-bar-row'+(i?' hd-primary':'')} key={label}>
          <span className="hd-bar-label">{label}</span>
          <div className="hd-bar" aria-hidden="true"><i style={{width:100*gate.rate/scale+'%'}}/></div>
          <strong>{pct(gate.rate)}</strong>
        </div>
      )}
    </figure>
    <p><strong>{countRate(b)} paths pass with the discount.</strong> The change is {pp(paired.delta)}. On the same histories, {counts.format(paired.gained)} newly pass and {counts.format(paired.lost)} lose a pass.</p>
    <p>Both windows have lower Brier error than majority confirmation on {countRate(p.discount.gates.pairedBrierBoth)} paired paths. The false-alarm counts meet both limits on {countRate(p.discount.gates.quietBoth)}.</p>
    <p className="li-note">Also requiring lower Brier error than majority confirmation in both windows on that same path leaves {countRate(strict)} ({pct(strict.rate)}). With a second seed, {counts.format(rep.n)} new paths give joint pass rates of {pct(rep.policies.majority.gates.joint.rate)} for majority confirmation and {pct(rep.policies.discount.gates.joint.rate)} for the discount.</p>
  </section>;
}

function HistoricalScores({trial}:{trial:HighRiskDiscountTrial}) {
  const [simulated,setSimulated]=useState(false);
  const recent=trial.observed.rolling120;
  const earlier=trial.months.filter(r=>r.date<trial.baseline.rolling120.windowStart);
  const cut=earlier.filter(r=>r.eligible);
  const earlierBrier=earlier.length?earlier.reduce((sum,r)=>sum+(r.discountProbability-r.probability)*(r.discountProbability+r.probability-2*r.target),0)/earlier.length:0;
  const earlyOnsets=cut.filter(r=>r.target===1);
  const events=[...new Set(earlyOnsets.map(r=>r.onsetDate).filter((d):d is string=>d!==null))].sort();
  return <section className="li-section">
    <div className="li-section-head">
      <h2>Brier error by evaluation window</h2>
      <div className="li-controls" role="group" aria-label="Yields used for scoring">
        <button type="button" aria-pressed={!simulated} onClick={()=>setSimulated(false)}>Observed yields</button>
        <button type="button" aria-pressed={simulated} onClick={()=>setSimulated(true)}>Simulated yields</button>
      </div>
    </div>
    <p>{simulated?'Each difference pairs two forecasts on the same simulated yield history. The table shows medians and the middle 90% of paired changes.':'Brier error is the mean squared distance between each probability and its zero-or-one outcome. Lower is better.'}</p>
    <div className="li-scroll" role="region" aria-label={simulated?'Simulated Brier comparison':'Observed Brier comparison'} tabIndex={0}>
      <table className="hd-scores"><thead><tr><th scope="col">Window</th><th scope="col">Majority{simulated?' median':''}</th><th scope="col">25% discount{simulated?' median':''}</th>
        <th scope="col">{simulated?'Median paired change':'Change'}</th>{simulated&&<th scope="col">5th to 95th percentile</th>}</tr></thead>
        <tbody>{windows.map(k=>{
          const o=trial.observed[k], ref=trial.baseline[k], d=trial.policies.discount.windows[k], m=trial.policies.majority.windows[k];
          return <tr key={k}><th scope="row">{windowNames[k]}<small>{month(ref.windowStart)}–{month(ref.windowEnd)} · {o.n} months</small></th>
            <td>{(simulated?m.brier[1]:o.rawBrier).toFixed(6)}</td><td>{(simulated?d.brier[1]:o.discountBrier).toFixed(6)}</td>
            <td className="hd-value">{brierChange(simulated?d.pairedBrierDelta[1]:o.brierChange)}</td>
            {simulated&&<td>{brierChange(d.pairedBrierDelta[0])} to {brierChange(d.pairedBrierDelta[2])}</td>}</tr>;
        })}</tbody>
      </table>
    </div>
    <p>The recent change comes from {brierChange(recent.quietContribution)} across months followed by no onset and {brierChange(recent.onsetContribution)} across months followed by recession. Both contributions use all {recent.n} forecasts as the denominator.</p>
    {earlier.length>0&&<aside className="hd-note"><h3>Before the recent decade</h3>
      <p>From {month(earlier[0].date)} through {month(earlier.at(-1)!.date)}, the rule discounted {cut.length} of {earlier.length} forecasts. {earlyOnsets.length} discounted months preceded recession{events.length===1?' in '+month(events[0]):''}. Across this earlier window, Brier error changed by <strong>{brierChange(earlierBrier)}</strong>.</p>
      <p className="li-note">The recent decade supplied the pattern that motivated this test and is included in the full sample. The earlier window shows how the same rule behaved outside that period.</p>
    </aside>}
  </section>;
}

type Sample = 'weak'|'strong'|'incomplete';
const sampleNames:Record<Sample,string>={weak:'Zero or one worsening',strong:'Two or three worsening',incomplete:'Incomplete readings'};
function MonthInspector({groups}:{groups:Record<Sample,DiscountMonth[]>}) {
  const [sample,setSample]=useState<Sample>('weak');
  const [selected,setSelected]=useState('');
  const rows=groups[sample];
  const focus=rows.find(r=>r.date===selected)??rows.find(r=>r.target===1)??rows[0];
  return <div className="hd-inspector"><h3>Inspect a forecast</h3>
    <div className="hd-inputs">
      <label className="li-select">High-risk group<select value={sample} onChange={e=>{setSample(e.target.value as Sample);setSelected('');}}>
        {(['weak','strong','incomplete'] as const).filter(k=>k!=='incomplete'||groups[k].length).map(k=><option key={k} value={k}>{sampleNames[k]} ({groups[k].length})</option>)}
      </select></label>
      {focus&&<label className="li-select">Forecast month<select value={focus.date} onChange={e=>setSelected(e.target.value)}>
        {rows.map(r=><option key={r.date} value={r.date}>{month(r.date)}{r.target===1?' · onset within a year':''}</option>)}
      </select></label>}
    </div>
    {focus?<div aria-live="polite"><div className="hd-reading"><strong>{pct(focus.probability)}</strong><span aria-label="adjusted to">→</span><strong>{pct(focus.discountProbability)}</strong></div>
      <p>The {month(focus.date)} forecast used {month(focus.featureDate)} indicators. {focus.votes} of {focus.observedSignals} observed signals worsened.
        {' '}{focus.onsetDate?<>A recession began in <strong>{month(focus.onsetDate)}</strong>, {focus.monthsToOnset} {focus.monthsToOnset===1?'month':'months'} after issue.</>:<>The following twelve months contained no new recession.</>}
        {' '}The majority alarm was {verdict(focus.majorityAlert)} and the discount alarm was {verdict(focus.discountAlert)}.</p>
      <div className="hd-signals">{([[focus.claimsRising,'Claims growth rose'],[focus.creditTightening,'Credit tightened'],[focus.permitsSlowing,'Permit growth slowed']] as const).map(([flag,label])=>
        <span key={label}>{label} <b>{flag===null?'Unavailable':flag?'Yes':'No'}</b></span>)}</div>
    </div>:<p>No high-risk forecasts with this signal pattern fall in the selected period.</p>}
  </div>;
}

function Cohorts({trial}:{trial:HighRiskDiscountTrial}) {
  const [period,setPeriod]=useState<DiscountPeriod>('rolling120');
  const ref=trial.baseline[period];
  const high=trial.months.filter(r=>(period==='all'||r.recent)&&r.probability>=trial.spec.highThreshold);
  const groups:Record<Sample,DiscountMonth[]>={weak:[],strong:[],incomplete:[]};
  for (const r of high) groups[r.eligible?'weak':r.observedSignals<trial.spec.minObserved?'incomplete':'strong'].push(r);
  return <section className="li-section">
    <div className="li-section-head"><h2>Outcomes of high-risk forecasts</h2>
      <div className="li-controls" role="group" aria-label="High-risk cohort window">
        {(['rolling120','all'] as const).map(k=><button type="button" key={k} aria-pressed={period===k} onClick={()=>setPeriod(k)}>{windowNames[k]}</button>)}
      </div>
    </div>
    <p>{month(ref.windowStart)}–{month(ref.windowEnd)}. Of {high.length} forecasts with original risk of at least {pct(trial.spec.highThreshold,0)}, the rule discounted {groups.weak.length}. Each forecast asks whether a recession will begin within twelve months, conditional on expansion at issue.</p>
    <div className="li-scroll" tabIndex={0} role="region" aria-label="High-risk outcomes by signal count">
      <table className="hd-cohorts"><thead><tr><th scope="col">Signals at issue</th><th scope="col">Forecasts</th><th scope="col">No onset</th><th scope="col">Onset</th><th scope="col">Observed onset rate</th></tr></thead>
        <tbody>{(['weak','strong','incomplete'] as const).filter(k=>k!=='incomplete'||groups[k].length).map(k=>{
          const rows=groups[k],positives=rows.filter(r=>r.target===1).length;
          return <tr key={k}><th scope="row">{sampleNames[k]}<small>{k==='weak'?'Apply the discount':'Keep original probability'}</small></th><td>{rows.length}</td><td>{rows.length-positives}</td><td>{positives}</td><td>{rows.length?pct(positives/rows.length,1):'—'}</td></tr>;
        })}</tbody>
      </table>
    </div>
    {groups.weak.length>0&&<p>Mean forecast risk among the {groups.weak.length} discounted months moves from <strong>{pct(groups.weak.reduce((s,r)=>s+r.probability,0)/groups.weak.length)}</strong> to <strong>{pct(groups.weak.reduce((s,r)=>s+r.discountProbability,0)/groups.weak.length)}</strong>. Forecast horizons overlap, so several months can refer to one recession.</p>}
    <MonthInspector key={period} groups={groups}/>
  </section>;
}

const gates = [
  ['lead','Keep the extra month before the 2001 recession'],
  ['brierBoth','Hold both Brier scores against the original observed scores'],
  ['quietObserved','Stay within both observed 30% false-alarm counts'],
  ['quietMatched','Stay within both same-path 30% false-alarm counts'],
  ['joint','Pass every original condition'],
  ['jointWithPairedBrier','Also strictly improve both Brier scores on the same path'],
] as const;

function Warnings({trial}:{trial:HighRiskDiscountTrial}) {
  const onset=trial.episodes.find(e=>e.onsetDate==='2001-04-01');
  const may=trial.months.find(r=>r.date==='2000-05-01');
  const p=trial.policies, paired=trial.paired, lead=p.discount.gates.lead;
  return <section className="li-section"><h2>Warning timing and false alarms</h2>
    {onset&&<p>Before the April 2001 recession, first warnings led by <strong>{monthsAhead(onset.observedDiscountLead)} months</strong> with the discount, {monthsAhead(onset.observedMajorityLead)} with majority confirmation and {monthsAhead(onset.observedLevelLead)} with the original 30% rule.
      {may&&may.discountAlert&&<> The discounted rule warned in May 2000 at {pct(may.discountProbability)} risk.</>} The extra month survives on {countRate(lead)} paths ({pct(lead.rate)}).</p>}
    <div className="li-scroll" role="region" aria-label="Observed false-alarm months" tabIndex={0}>
      <table><thead><tr><th scope="col">Window</th><th scope="col">Original 30% limit</th><th scope="col">Majority</th><th scope="col">25% discount</th></tr></thead>
        <tbody>{windows.map(k=>{const o=trial.observed[k];return <tr key={k}><th scope="row">{windowNames[k]}</th><td>{o.levelQuiet}</td><td>{o.rawQuiet}</td><td>{o.discountQuiet}</td></tr>;})}</tbody>
      </table>
    </div>
    <p className="li-note">Each false alarm counts one forecast month followed by no onset. On simulated paths, the confirmed rule must stay within the original 30% counts on both observed yields and the same simulated yields, in both windows.</p>
    <details><summary>See each simulation condition</summary>
      <div className="li-scroll" role="region" aria-label="Joint test conditions" tabIndex={0}>
        <table className="hd-conditions"><thead><tr><th scope="col">Condition</th><th scope="col">Majority</th><th scope="col">25% discount</th></tr></thead>
          <tbody>{gates.map(([k,label])=><tr key={k}><th scope="row">{label}</th><td>{pct(p.majority.gates[k].rate)}</td><td>{pct(p.discount.gates[k].rate)}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="li-note">The paired 95% simulation interval for the change in joint pass rate is {pp(paired.interval[0])} to {pp(paired.interval[1])}. It measures uncertainty from resampling yield histories with the economic outcomes held fixed.</p>
    </details>
  </section>;
}

const comparisons: {key:DiscountPolicy; label:string; brier:'rawBrier'|'lightBrier'|'discountBrier'|'deepBrier'|'smoothBrier'}[]=[
  {key:'majority',label:'Majority confirmation',brier:'rawBrier'},
  {key:'light',label:'12.5% discount',brier:'lightBrier'},
  {key:'discount',label:'25% discount · primary',brier:'discountBrier'},
  {key:'deep',label:'50% discount',brier:'deepBrier'},
  {key:'smooth',label:'25% of excess over 40%',brier:'smoothBrier'},
];
function Strengths({trial}:{trial:HighRiskDiscountTrial}) {
  const lost=trial.months.filter(r=>r.target===1&&r.majorityAlert&&!r.deepAlert);
  const gained=trial.months.filter(r=>r.target===1&&!r.majorityAlert&&r.deepAlert);
  return <section className="li-section"><h2>How much does the size of the cut matter?</h2>
    <p>The 25% primary cut was fixed before comparing path results. It is the largest relative cut that keeps every qualifying forecast at or above the original 30% alarm line. At 40% raw risk, the adjusted probability is exactly 30%.</p>
    <div className="li-scroll" role="region" aria-label="Alternative discount strengths" tabIndex={0}>
      <table className="hd-strengths"><thead><tr><th scope="col">Rule</th><th scope="col">Full Brier</th><th scope="col">Recent Brier</th><th scope="col">Joint pass</th><th scope="col">Second seed</th></tr></thead>
        <tbody>{comparisons.map(c=><tr key={c.key} className={c.key==='discount'?'hd-highlight':undefined}>
          <th scope="row">{c.label}</th><td>{trial.observed.all[c.brier].toFixed(6)}</td><td>{trial.observed.rolling120[c.brier].toFixed(6)}</td>
          <td>{pct(trial.policies[c.key].gates.joint.rate)}</td><td>{pct(trial.replication.policies[c.key].gates.joint.rate)}</td></tr>)}</tbody>
      </table>
    </div>
    <p>The fixed cuts also create a discontinuity. With weak signals, 39.99% raw risk keeps its full value while 40.00% becomes 30.00% under the primary rule. The continuous alternative cuts only the amount above 40%. For example, it moves 44% to 43% and preserves the ordering of risks within the weak-signal group.</p>
    <p>The 50% cut can carry forecasts below the alarm line. It gives {trial.observed.all.deepQuiet} full-sample false-alarm months and {trial.observed.rolling120.deepQuiet} in the recent decade.
      {' '}Among all months followed by a recession, it removes {lost.length} observed majority {lost.length===1?'warning':'warnings'} and adds {gained.length}.{lost.length>0&&lost.length<=6&&<> The removed warnings were in {new Intl.ListFormat('en-US',{type:'conjunction',style:'long'}).format(lost.map(r=>month(r.date)))}.</>}</p>
    <p className="li-note">The 25% cut preserves warnings on every yield path. A current discounted value still reaches the 30% line. A discounted prior value also stays at or above 30%, so a subsequent reading below 30% cannot rise above it. The same argument applies to each historical path voting on confirmation. Holding warnings fixed and changing only probabilities gives a {pct(trial.policies.scoreOnly.gates.joint.rate)} joint pass rate.</p>
  </section>;
}

export default function HighRiskDiscount({trial}:{trial?:HighRiskDiscountTrial}) {
  const title='Discounting high recession risk with weak signals';
  if (!trial) return <article className="li-research hd-view"><h1>{title}</h1><p>The first completed discount study is pending.</p></article>;
  const live=trial.latest;
  return <article className="li-research hd-view">
    <header className="li-title"><div><h1>{title}</h1>
      <p>The rule cuts a high-risk forecast by one quarter when all three economic signals can be checked and at most one worsens. A forecast qualifies at 40% raw risk. With two or three worsening signals, it keeps its original probability.</p></div>
      <a className="li-download" href="/api/download?file=discount"><Download size={16} aria-hidden="true"/>Monthly forecast evidence</a>
    </header>
    <JointResult trial={trial}/><HistoricalScores trial={trial}/><Cohorts trial={trial}/><Warnings trial={trial}/><Strengths trial={trial}/>
    <section className="li-section"><h2>Current forecast and method</h2>
      {live.available&&live.probability!==null&&live.discountProbability!==null?<p>The {month(live.issueDate)} issue covers {month(live.forecastStart)}–{month(live.forecastEnd)}. Original risk is <strong>{pct(live.probability)}</strong> and the experimental forecast is <strong>{pct(live.discountProbability)}</strong>. {live.votes} of {live.observedSignals} available signals worsened. The experimental warning is {verdict(live.discountAlert)}.</p>
        :<p>The {month(live.issueDate)} forecast for {month(live.forecastStart)}–{month(live.forecastEnd)} is awaiting the inputs needed to score the issue.</p>}
      <p>Compare the latest available economic reading with its value three months earlier. Rising 12-month growth in initial claims, tighter NFCI credit conditions and slowing six-month growth in housing permits each count once. Economic signals enter with a two-month lag. A missing comparison keeps the original forecast.</p>
      <p>On each simulated yield history, the study reprices all four monthly inputs using the signals dated to each month. It recomputes the level alarm, the below-30% rising-risk test and confirmation by a strict majority of eligible historical paths. The two seeds perturb the same economic history. Revised inputs, overlapping twelve-month outcomes and the small number of recession episodes limit what these results establish about future accuracy.</p>
      <nav className="hd-links" aria-label="Discount research evidence"><a href="#health">Compare healthy signal levels</a><a href="#highrisk">High-risk signal comparison</a><a href="#majority">Majority benchmark</a><a href="/api/download?file=discountdraws">Paired path results CSV</a></nav>
    </section>
  </article>;
}
