'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {CycleGate, CycleScores} from '../lib/cycle-holdout-types';
import type {SpellWindow} from '../lib/spell-walk-types';
import type {SubthresholdHealthTrial, SubthresholdMonth} from '../lib/subthreshold-health-types';
import './leading-indicators.css';
import './multi-spell.css';
import './subthreshold-health.css';

const batches = [['primary','Primary sample'],['replication','Second seed']] as const;
const windows:[SpellWindow,string][] = [
  ['all','Full sample'], ['rolling120','Recent 10 years'],
  ['earlier','Earlier history'], ['earlierWithoutMay2006','Earlier, excluding May 2006'],
];
const conditions:[CycleGate,string][] = [
  ['fullBetter','Lower full-sample error'], ['recentBetter','Lower recent-decade error'],
  ['earlyNoWorse','Both earlier error limits'], ['lead','Extra warning month in 2001'],
  ['quiet','Full and recent false-alarm limits'], ['joint','All conditions on the same path'],
  ['priorJoint','All conditions under the previous discount'],
];
const dateFormat = new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',year:'numeric'});
const percentFormat = new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:2});
const wholePercent = new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:0});
const month = (s:string) => dateFormat.format(new Date(s.slice(0,7)+'-15T12:00:00Z'));
const pct = (n:number|null) => n===null?'—':percentFormat.format(n);
const score = (n:number|null) => n===null?'—':n.toFixed(7);
const count = (n:number) => n.toLocaleString('en-US');
const monthNumber = (s:string) => Number(s.slice(0,4))*12+Number(s.slice(5,7));
const isLower = (s:CycleScores[SpellWindow]) => s.probabilityBrier!==null && s.hardBrier!==null && s.probabilityBrier<s.hardBrier-1e-12;
const brierChange = (s:CycleScores[SpellWindow]) => {
  if (s.probabilityBrier===null || s.hardBrier===null) return '—';
  const delta=s.probabilityBrier-s.hardBrier;
  return (delta<0?'−':delta>0?'+':'')+Math.abs(delta).toFixed(7);
};

function ForecastWindows({rows,onset}:{rows:SubthresholdMonth[];onset:string|undefined}) {
  if (rows.length!==2) return null;
  const first=monthNumber(rows[0].date);
  const last=monthNumber(onset??rows[1].windowEnd);
  const span=last-first+1;
  const overlap=monthNumber(rows[0].windowEnd)-monthNumber(rows[1].windowStart)+1;
  const quiet=rows.every(r=>!r.target);
  return <section className="li-section sh-windows" aria-labelledby="sh-2018">
    <h2 id="sh-2018">What happened after the 2018 forecasts?</h2>
    <p>{quiet?'The economy stayed in expansion throughout both twelve-month windows.':'The table shows the recorded outcome of each twelve-month window.'} The windows share {overlap} months and belong to the same building-permit contraction.</p>
    <figure className="sh-timeline">
      <div className="sh-time-head"><span>Forecast issued</span><span>Following twelve months</span></div>
      {rows.map(r=><div className="sh-time-row" key={r.date}>
        <span>{month(r.date)}</span><div className="sh-track" style={{backgroundSize:(100/span)+'% 100%'}} aria-label={month(r.windowStart)+' through '+month(r.windowEnd)}>
          <i className="sh-span" style={{left:(100*(monthNumber(r.windowStart)-first)/span)+'%',width:(1200/span)+'%'}}/>
          {onset && <i className="sh-recession" style={{left:(100*(last-first+.5)/span)+'%'}}/>}
        </div></div>)}
      {onset && <figcaption><i/> {month(onset)} · First subsequent recession month</figcaption>}
    </figure>
    <div className="li-scroll sh-cases" tabIndex={0} role="region" aria-label="The two 2018 forecasts and their twelve-month outcomes">
      <table><thead><tr><th scope="col">Forecast month<small>Scoring window</small></th><th scope="col">Hard screen</th><th scope="col">New risk</th><th scope="col">Subsequent outcome</th></tr></thead><tbody>
        {rows.map(r=><tr key={r.date}><th scope="row">{month(r.date)}<small>{month(r.windowStart)} – {month(r.windowEnd)}</small></th>
          <td>{pct(r.hardProbability)}</td><td className="sh-value">{pct(r.probability)}</td><td>{r.target?'Recession began':'Expansion continued'}</td></tr>)}
      </tbody></table>
    </div>
    <details><summary>Employment, credit and permits in these two months</summary>
      <div className="li-scroll sh-metrics" tabIndex={0} role="region" aria-label="Historical indicator ranks and permit growth for each forecast">
        <table><thead><tr><th scope="col">Forecast month</th><th scope="col">Claims percentile</th><th scope="col">Credit percentile</th><th scope="col">Six-month permit growth</th></tr></thead><tbody>
          {rows.map(r=><tr key={r.date}><th scope="row">{month(r.date)}</th><td>{r.claimsRank===null?'—':(r.claimsRank*100).toFixed(1)}</td><td>{r.creditRank===null?'—':(r.creditRank*100).toFixed(1)}</td><td>{pct(r.permitGrowth6===null?null:r.permitGrowth6/100)}</td></tr>)}
        </tbody></table>
      </div>
      <p className="li-note">The ranks use claims and credit releases available by the day before issue, with a two-month reporting lag. Building permit growth comes from the archived model data.</p>
    </details>
  </section>;
}

function Activation({trial}:{trial:SubthresholdHealthTrial}) {
  const [rawPercent,setRawPercent]=useState(20);
  const upper=trial.spec.upper, raw=rawPercent/100;
  const share=Math.min(raw/upper,1);
  return <section className="li-section" aria-labelledby="sh-activation">
    <h2 id="sh-activation">How the discount grows with risk</h2>
    <p>The rule uses two existing anchors, zero risk and the {wholePercent.format(upper)} full-discount boundary. Between them, the share of the available discount rises in direct proportion to the original risk. The earlier study had already fixed the upper anchor.</p>
    <div className="sh-control">
      <label htmlFor="sh-raw">Explore raw recession risk</label><output htmlFor="sh-raw">{wholePercent.format(raw)}</output>
      <input id="sh-raw" type="range" min="0" max="100" step="1" value={rawPercent}
        onChange={e=>setRawPercent(Number(e.target.value))} aria-valuetext={wholePercent.format(raw)+' raw recession risk'}/>
      <span className="sh-limit">0%</span><span className="sh-limit">100%</span>
      <p>Share of the available discount <strong>{pct(share)}</strong></p>
    </div>
    <p>The discount requires one informative prior permit contraction, falling permits and at most one deteriorating signal. Both jobless-claims growth and credit stress must rank in the healthiest quarter of their respective issue-time histories.</p>
    <details><summary>Probability formula and signal history</summary>
      <p>For original probability <em>p</em> and the available relative cut <em>c</em>, the adjusted forecast equals <strong>p × [1 − c × min(p / {upper.toFixed(2)}, 1)]</strong>. The available cut is at most {pct(trial.spec.maximumSingleRelativeCut)} and decreases as permit contraction deepens. Other forecasts follow the previous rule.</p>
      <p>Each health percentile needs at least {count(trial.spec.minimumHistory)} earlier observations. A missing rank withholds the one-contraction discount. ALFRED provides the historical claims and credit releases. The base forecasts and permits use revised series.</p>
    </details>
  </section>;
}

function Scores({trial}:{trial:SubthresholdHealthTrial}) {
  const {observed,concentration}=trial;
  const lead=trial.episodes.find(e=>e.onsetDate.startsWith('2001-'));
  const unchanged=windows.every(([k])=>concentration.withoutSpell[k].changedVsHard===0);
  return <section className="li-section" aria-labelledby="sh-scores">
    <h2 id="sh-scores">Probability errors and false alarms</h2>
    <p>Each row compares forecasts for the same expansion months. Brier error is the average squared gap between probability and outcome. A negative change favors the new rule.</p>
    <div className="li-scroll sh-metrics" tabIndex={0} role="region" aria-label="Observed Brier scores and false-alarm counts">
      <table><thead><tr><th scope="col">Scoring window</th><th scope="col">Hard screen</th><th scope="col">New rule</th><th scope="col">Change in Brier</th><th scope="col">False alarms<small>New / 30% line</small></th></tr></thead>
        <tbody>{windows.map(([key,label])=>{const s=observed[key];return <tr key={key}><th scope="row">{label}<small>{count(s.n)} months</small></th><td>{score(s.hardBrier)}</td><td>{score(s.probabilityBrier)}</td><td className={isLower(s)?'sh-value':undefined}>{brierChange(s)}</td><td>{s.quiet} / {s.levelQuiet}</td></tr>;})}</tbody>
      </table></div>
    {lead && <p>For the 2001 recession, the new rule gave <strong>{lead.lead===null?'no advance warning':lead.lead+' months of advance warning'}</strong>. The original 30% line gave {lead.levelLead??0} months.</p>}
    <div className="ms-caveat"><h3>Leaving out the 2018 contraction</h3>
      <p>Holding the fitted rules fixed, removing forecasts from the permit contraction beginning {month(concentration.spellStart)} leaves {count(concentration.withoutSpell.all.n)} scored months, including {count(concentration.withoutSpell.rolling120.n)} in the recent decade.
        {unchanged?' Every remaining forecast matches the hard screen. The historical gain depends entirely on this one contraction.':<> The change in Brier becomes <strong>{brierChange(concentration.withoutSpell.all)}</strong> across the full sample and <strong>{brierChange(concentration.withoutSpell.rolling120)}</strong> over the recent decade.</>}</p>
    </div>
    <details><summary>How the warning is recalculated</summary>
      <p>The model recalculates current risk and its one- and three-month changes, then checks the alert line, momentum and the yield curve. An alert needs support from more than half of the available historical rate paths. A separate economic-signal check applies near 30%.</p>
    </details>
  </section>;
}

function Simulations({trial}:{trial:SubthresholdHealthTrial}) {
  return <section className="li-section" aria-labelledby="sh-rates"><h2 id="sh-rates">Can one yield path meet every condition?</h2>
    <p>Each batch draws paired long- and short-rate movements from historical data, then recalculates the forecasts. The required share of joint passes is {pct(trial.spec.targetPassRate)} in each batch.</p>
    <figure className="ms-rates">{batches.map(([key,label])=>{
      const b=trial[key],g=b.gates.joint;
      return <div key={key} className="ms-rate"><div>{label}<small>{count(g.passed)} / {count(b.n)} pass</small></div>
        <strong>{pct(g.rate)}</strong><div className="ms-meter" aria-hidden="true"><span style={{width:pct(g.rate)}}/><i style={{left:pct(trial.spec.targetPassRate)}}/></div></div>;
    })}<figcaption><i/> Required joint pass rate. Both samples reuse the same economic episodes.</figcaption></figure>
    <details><summary>Which conditions limit the joint pass rate?</summary>
      <div className="li-scroll sh-gates" tabIndex={0} role="region" aria-label="Simulated pass rates by condition">
        <table><thead><tr><th scope="col">Condition</th>{batches.map(([key,label])=><th scope="col" key={key}>{label}</th>)}</tr></thead>
        <tbody>{conditions.map(([key,label])=><tr key={key}><th scope="row">{label}</th>{batches.map(([id])=><td key={id}>{pct(trial[id].gates[key].rate)}</td>)}</tr>)}</tbody></table></div>
      <p className="li-note">Each joint pass requires lower full and recent Brier than the hard screen and the expansion-model controls. Both early windows must hold up, including after May 2006 is removed from scoring. The same path must preserve the extra warning month in 2001 and satisfy the observed and simulated false-alarm caps, with and without the three excluded contractions.</p>
    </details>
    <a className="li-download" href="/api/download?file=subthresholdhealthdraws"><Download aria-hidden="true" size={16}/>Simulation records</a>
  </section>;
}

export default function SubthresholdHealth({trial}:{trial?:SubthresholdHealthTrial}) {
  const title='Recession risk below the 30% alert line';
  if (!trial) return <article className="li-research ms-study sh-study"><h1>{title}</h1><p>Waiting for the completed research build.</p></article>;
  const rows=trial.months.filter(r=>r.date==='2018-11-01' || r.date==='2018-12-01');
  const subsequent=rows.length?trial.episodes.find(e=>e.onsetDate>rows[rows.length-1].date):undefined;
  const lower=isLower(trial.observed.all) && isLower(trial.observed.rolling120);
  const passes=batches.filter(([key])=>trial[key].gates.joint.rate>=trial.spec.targetPassRate).length;
  const hits=trial.months.filter(r=>!r.excluded && r.subthresholdApplied).length;
  const concentrated=lower && trial.concentration.withoutSpell.all.changedVsHard===0;
  return <article className="li-research ms-study sh-study">
    <header className="li-title"><div><h1>{title}</h1><p>This experiment tests a modest discount on twelve-month recession risk when jobless claims and credit stress both rank in the healthiest quarter of their histories.</p></div>
      <a className="li-download" href="/api/download?file=subthresholdhealth"><Download aria-hidden="true" size={16}/>Monthly forecasts</a></header>
    <div className="sh-finding"><strong>{lower?'The discount lowers full-sample and recent-decade Brier error.':'At least one observed window misses the Brier improvement target.'}</strong>
      {' '}{count(hits)} retained {hits===1?'forecast received':'forecasts received'} a discount below 30%{concentrated?' in one 2018 permit contraction':''}. {passes===2?'Both simulation batches reach':passes===1?'One simulation batch reaches':'Neither simulation batch reaches'} the {pct(trial.spec.targetPassRate)} joint-pass target.</div>
    <ForecastWindows rows={rows} onset={subsequent?.onsetDate}/>
    <Activation trial={trial}/>
    <Scores trial={trial}/>
    <Simulations trial={trial}/>
    <section className="li-section"><h2>Forecast scope and current reading</h2>
      <p>Discount training omits {month(trial.spec.omittedIssue)}. Training and the main scorecard also exclude the complete permit contractions beginning {new Intl.ListFormat('en-US').format(trial.spec.heldOutStarts.map(month))}.</p>
      <p>The {month(trial.latest.issueDate)} experimental forecast
        {trial.latest.probability===null?' is unavailable for this issue.':<> puts the probability of recession onset over the next twelve months at <strong>{pct(trial.latest.probability)}</strong>, conditional on starting in expansion. The hard screen gives {pct(trial.latest.hardProbability)}.</>}</p>
      <nav className="ms-links" aria-label="Data and related research"><a className="li-download" href="#percentilehealth">Previous percentile test</a><a className="li-download" href="https://fred.stlouisfed.org/series/USREC" target="_blank" rel="noreferrer">Monthly recession dates</a><a className="li-download" href="https://www.nber.org/news/business-cycle-dating-committee-announcement-june-8-2020" target="_blank" rel="noreferrer">NBER’s 2020 dating announcement</a><a className="li-download" href="https://alfred.stlouisfed.org/series?seid=ICSA" target="_blank" rel="noreferrer">Claims vintages</a><a className="li-download" href="https://alfred.stlouisfed.org/series?seid=NFCICREDIT" target="_blank" rel="noreferrer">Credit vintages</a></nav>
    </section>
  </article>;
}
