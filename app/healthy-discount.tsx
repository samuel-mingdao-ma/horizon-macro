'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import HealthFrontier from './health-frontier';
import type {HealthMonth, HealthPolicy, HealthWindow, HealthyDiscountTrial} from '../lib/healthy-discount-types';
import './leading-indicators.css';
import './healthy-discount.css';

const periods:HealthWindow[]=['all','earlier','rolling120'];
const periodNames:Record<HealthWindow,string>={all:'Full sample',earlier:'Before recent decade',rolling120:'Recent 10 years'};
const formatDate=new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const integers=new Intl.NumberFormat('en-US');
const month=(d:string)=>formatDate.format(new Date(d.slice(0,7)+'-01T12:00:00Z'));
const pct=(p:number,d=2)=>(p*100).toFixed(d)+'%';
const signed=(x:number,d:number)=>(x<0?'−':x>0?'+':'')+Math.abs(x).toFixed(d);
const risk=(x:number|null)=>x===null?'Unavailable':pct(x);
const score=(x:number)=>x.toFixed(6);
const change=(x:number)=>signed(x,6);
const flag=(value:boolean|null)=>value===null?'Unavailable':value?'Yes':'No';
const lead=(n:number|null)=>n===null?'Missed':n.toString();
const shortPolicies:HealthPolicy[]=['majority','discount','healthy','twoHealthy'];
const extraPolicies:HealthPolicy[]=['claims','credit','permits','claimsCredit','claimsPermits','creditPermits'];
const labels:Record<HealthPolicy,string>={
  majority:'Majority confirmation',discount:'Previous 25% discount',healthy:'All three levels healthy',twoHealthy:'At least two healthy',
  claims:'Claims only',credit:'Credit only',permits:'Permits only',claimsCredit:'Claims and credit',claimsPermits:'Claims and permits',creditPermits:'Credit and permits',
};
const metrics=[
  {field:'permitGrowth6',flag:'permitsHealthy',short:'Housing permits',criterion:'Six-month growth ≥ 0%',unit:'%',digits:2},
  {field:'claimsGrowth12',flag:'claimsHealthy',short:'Initial jobless claims',criterion:'12-month growth ≤ 0%',unit:'%',digits:2},
  {field:'credit',flag:'creditHealthy',short:'Credit conditions',criterion:'NFCI credit subindex ≤ 0',unit:'',digits:3},
] as const;
type Metric=typeof metrics[number];
type Group='before2008'|'recentQuiet'|'others';
const groupNames:Record<Group,string>={before2008:'2007 before recession',recentQuiet:'Recent decade, no onset',others:'Other eligible months'};

function distribution(rows:HealthMonth[],metric:Metric) {
  const levels=rows.map(r=>r[metric.field]).filter((v):v is number=>v!==null).sort((a,b)=>a-b);
  const n=levels.length,mid=Math.floor(n/2);
  const value=(x:number)=>signed(x,metric.digits)+metric.unit;
  return {
    n,healthy:rows.filter(r=>r[metric.flag]===true).length,
    median:n?value(n%2?levels[mid]:(levels[mid-1]+levels[mid])/2):'Unavailable',
    range:n?value(levels[0])+' to '+value(levels[n-1]):'—',
  };
}

function MonthInspector({groups}:{groups:Record<Group,HealthMonth[]>}) {
  const [group,setGroup]=useState<Group>('before2008');
  const [selected,setSelected]=useState('');
  const rows=groups[group],row=rows.find(r=>r.date===selected)??rows[0];
  return <div className="hf-inspector"><h3>Inspect the issue-month readings</h3>
    <div className="hf-fields">
      <label className="li-select">Comparison group<select value={group} onChange={e=>{setGroup(e.target.value as Group);setSelected('');}}>
        {(Object.keys(groups) as Group[]).map(k=><option key={k} value={k}>{groupNames[k]} ({groups[k].length})</option>)}
      </select></label>
      {row&&<label className="li-select">Forecast month<select value={row.date} onChange={e=>setSelected(e.target.value)}>
        {rows.map(r=><option key={r.date} value={r.date}>{month(r.date)}</option>)}
      </select></label>}
    </div>
    {row?<div aria-live="polite"><p>{month(row.date)} used economic levels from {month(row.featureDate)}. {row.votes} of {row.observedSignals} signals worsened over three months. {row.healthyCount} of {row.observedLevels} levels met the health thresholds.</p>
      <div className="hf-levels">{metrics.map(m=><div key={m.field}><span>{m.short}</span><strong>{row[m.field]===null?'Unavailable':signed(row[m.field]!,m.digits)+m.unit}</strong><small>Meets threshold · {flag(row[m.flag])}</small></div>)}</div>
      <p>Original risk was {pct(row.probability)}. The previous discount gave {pct(row.discountProbability)} and the all-three rule gives <strong>{pct(row.healthyProbability)}</strong>.
        {' '}{row.onsetDate?'A recession began in '+month(row.onsetDate)+'.':'The following twelve months contained no recession onset.'}</p>
    </div>:<p>No eligible issues in this group.</p>}
  </div>;
}

function GroupEvidence({trial}:{trial:HealthyDiscountTrial}) {
  const [levels,setLevels]=useState(false);
  const groups:Record<Group,HealthMonth[]>={before2008:[],recentQuiet:[],others:[]};
  for (const r of trial.months.filter(r=>r.eligible)) {
    if (r.date.startsWith('2007-')&&r.onsetDate==='2008-01-01') groups.before2008.push(r);
    else if (r.recent&&r.target===0) groups.recentQuiet.push(r);
    else groups.others.push(r);
  }
  const {before2008,recentQuiet}=groups;
  const recent=trial.observed.rolling120;
  const three=(rows:HealthMonth[])=>rows.filter(r=>r.healthyEligible).length;
  return <section className="li-section hf-evidence">
    <div className="li-section-head"><h2>Which levels looked healthy?</h2>
      <div className="li-controls" role="group" aria-label="Economic level comparison">
        <button type="button" aria-pressed={!levels} onClick={()=>setLevels(false)}>Healthy counts</button>
        <button type="button" aria-pressed={levels} onClick={()=>setLevels(true)}>Medians &amp; ranges</button>
      </div>
    </div>
    <p>All {before2008.length} issues from 2007 preceded the January 2008 recession. {recentQuiet.length} qualifying issues in the rolling decade ({month(recent.windowStart)}–{month(recent.windowEnd)}) had no onset in the following year. Every issue in both groups qualified for the previous discount.</p>
    {levels?<div className="li-scroll" role="region" tabIndex={0} aria-label="Medians and full ranges of economic levels">
      <table className="hf-median"><thead><tr><th scope="col">Economic level<small>Health threshold</small></th><th scope="col">2007 before recession<small>Median · minimum to maximum</small></th><th scope="col">Recent decade, no onset<small>Median · minimum to maximum</small></th></tr></thead>
        <tbody>{metrics.map(m=><tr key={m.field}><th scope="row">{m.short}<small>{m.criterion}</small></th>{[before2008,recentQuiet].map((r,i)=>{
          const v=distribution(r,m);return <td key={i}>{v.median}<small>{v.range} · n = {v.n}</small></td>;
        })}</tr>)}</tbody>
      </table>
    </div>:<div className="hf-counts" role="table" aria-label="Issues meeting economic health thresholds">
      <div role="row" className="hf-count-row hf-count-header"><span role="columnheader">Economic level</span><span role="columnheader">2007 before recession</span><span role="columnheader">Recent decade, no onset</span></div>
      {metrics.map(m=><div role="row" className="hf-count-row" key={m.field}>
        <div role="rowheader" className="hf-metric">{m.short}<small>{m.criterion}</small></div>
        {[before2008,recentQuiet].map((r,i)=>{const v=distribution(r,m);return <div role="cell" key={i} className={'hf-fraction '+(i?'hf-recent':'')}>
          <strong>{v.healthy}<em> / {v.n}</em></strong><span className="hf-track" aria-hidden="true"><i style={{width:v.n?pct(v.healthy/v.n):'0%'}}/></span>
        </div>;})}
      </div>)}
    </div>}
    <p>All three levels met their thresholds in <strong>{three(before2008)} of {before2008.length}</strong> pre-recession issues and <strong>{three(recentQuiet)} of {recentQuiet.length}</strong> recent no-onset issues. Each forecast in the 2007 group refers to the same recession.</p>
    <MonthInspector groups={groups}/>
  </section>;
}

function Accuracy({trial}:{trial:HealthyDiscountTrial}) {
  const [paths,setPaths]=useState(false);
  const repriced=trial.months.filter(r=>r.healthyDraws>0);
  return <section className="li-section"><div className="li-section-head"><h2>Probability error across three windows</h2>
    <div className="li-controls" role="group" aria-label="Brier evaluation">
      <button type="button" aria-pressed={!paths} onClick={()=>setPaths(false)}>Observed yields</button>
      <button type="button" aria-pressed={paths} onClick={()=>setPaths(true)}>Simulated yields</button>
    </div></div>
    <p>{paths?'Each score is the median over simulated yield histories. The final column gives the median paired change against the previous discount.':'Brier error is the average squared distance from the realized outcome. Lower scores indicate more accurate probabilities. The earlier window excludes the decade in which the discount pattern was identified.'}</p>
    <div className="li-scroll" role="region" aria-label={paths?'Simulated three-window Brier scores':'Observed three-window Brier scores'} tabIndex={0}>
      <table className="hf-wide"><thead><tr><th scope="col">Issue window</th><th scope="col">Majority</th><th scope="col">Previous discount</th><th scope="col">All three healthy</th><th scope="col">Change vs previous</th></tr></thead>
        <tbody>{periods.map(k=>{const ref=trial.observed[k],o=ref.policies;
          return <tr key={k}><th scope="row">{periodNames[k]}<small>{month(ref.windowStart)}–{month(ref.windowEnd)} · {ref.n} issues</small></th>
          {(['majority','discount','healthy'] as const).map(p=><td key={p}>{score(paths?trial.policies[p].windows[k].brier[1]:o[p].brier)}</td>)}
          <td>{change(paths?trial.policies.healthy.windows[k].discountBrierDelta[1]:o.healthy.changeVsDiscount)}</td></tr>;})}</tbody>
      </table>
    </div>
    <p>In the {trial.observed.all.n} observed issues, the all-three screen issued {trial.observed.all.policies.healthy.changedN} discounts, including {trial.observed.earlier.policies.healthy.changedN} before the recent decade and {trial.observed.rolling120.policies.healthy.changedN} within it. The previous rule discounted {trial.observed.all.policies.discount.changedN} issues.</p>
    {repriced.length===1&&<p>{month(repriced[0].date)} qualifies for the all-three discount on {integers.format(repriced[0].healthyDraws)} of {integers.format(trial.n)} paths. Its original observed probability was {pct(repriced[0].probability)}, with {repriced[0].healthyCount} healthy levels. It is the only issue discounted on any path in the primary simulation.{repriced[0].onsetDate&&<> The {month(repriced[0].onsetDate)} recession followed within a year, so each cut increases that issue’s Brier error.</>}</p>}
  </section>;
}

function JointTests({trial}:{trial:HealthyDiscountTrial}) {
  const [second,setSecond]=useState(false);
  const result=second?trial.replication:trial;
  const policies=result.policies, old=policies.discount.gates.joint;
  const main=policies.healthy.gates, paired=result.pairedVsDiscount;
  const candidates:HealthPolicy[]=['majority','discount','healthy','twoHealthy','permits','creditPermits'];
  return <section className="li-section">
    <div className="li-section-head"><h2>Does the discount keep its joint pass rate?</h2>
      <div className="li-controls" role="group" aria-label="Simulation sample">
        <button type="button" aria-pressed={!second} onClick={()=>setSecond(false)}>Primary paths</button>
        <button type="button" aria-pressed={second} onClick={()=>setSecond(true)}>Second seed</button>
      </div>
    </div>
    <p>The all-three screen passes the original joint test on <strong>{integers.format(main.joint.passed)} of {integers.format(main.joint.n)} paths ({pct(main.joint.rate)})</strong>. The previous 25% discount passes {pct(old.rate)}. On paired paths the new rule gains {integers.format(paired.gained)} passes and loses {integers.format(paired.lost)}.</p>
    <div className="li-scroll" role="region" aria-label="Original and extended joint tests" tabIndex={0}>
      <table className="hf-joint"><thead><tr><th scope="col">Discount rule</th><th scope="col">Original joint</th><th scope="col">Original + earlier guard</th><th scope="col">Three-window joint</th></tr></thead>
        <tbody>{candidates.map(name=>{const g=policies[name].gates;return <tr key={name} className={name==='healthy'?'hf-primary-row':undefined}><th scope="row">{labels[name]}</th>
          <td>{pct(g.joint.rate)}</td><td>{pct(g.jointWithEarlierGuard.rate)}</td><td>{pct(g.jointThree.rate)}</td></tr>;})}</tbody>
      </table>
    </div>
    <dl className="hf-definitions">
      <div><dt>Original joint</dt><dd>Keep the extra 2001 warning month, hold full and recent Brier error at or below their original observed values, and meet the original 30% false-alarm limits against both observed and simulated yields.</dd></div>
      <div><dt>Original + earlier guard</dt><dd>Also beat the majority forecast’s Brier error in the full and recent windows on the same path, and match or beat its earlier-window error. A tie in the earlier period qualifies.</dd></div>
      <div><dt>Three-window joint</dt><dd>Extend the original test to the earlier period. Its Brier error and both of its false-alarm counts must also stay within their original limits.</dd></div>
    </dl>
    <p>The permit-only rule passes the earlier-guard test on <strong>{integers.format(policies.permits.gates.jointWithEarlierGuard.passed)} of {integers.format(old.n)} paths ({pct(policies.permits.gates.jointWithEarlierGuard.rate)})</strong>. Its observed Brier scores are {score(trial.observed.all.policies.permits.brier)} for the full sample, {score(trial.observed.earlier.policies.permits.brier)} before the recent decade and {score(trial.observed.rolling120.policies.permits.brier)} in the recent decade.</p>
    <p>Under the three-window joint test, the permit-only rule also strictly lowers all three same-path Brier errors on {integers.format(policies.permits.gates.jointWithPairedThree.passed)} paths. Requiring the earlier score to hold allows ties, which matter when the rule leaves all earlier forecasts at their original probabilities.</p>
    <p className="li-note">The two seeds reuse the same outcome months. Each probability of passing measures sensitivity to Treasury yield histories conditional on those outcomes.</p>
  </section>;
}

function LevelScreens({trial}:{trial:HealthyDiscountTrial}) {
  const [showMore,setShowMore]=useState(false);
  const list=showMore?[...shortPolicies,...extraPolicies]:[...shortPolicies,'permits','creditPermits'] as HealthPolicy[];
  const old=trial.observed;
  const retained=([...shortPolicies,...extraPolicies]).filter(k=>!['majority','discount'].includes(k)&&old.all.policies[k].changeVsDiscount<=0&&old.rolling120.policies[k].changeVsDiscount<=0);
  const earlier=old.earlier;
  return <section className="li-section"><h2>Which levels protect the earlier window?</h2>
    <p>Each alternative keeps the size of the prior cut and changes which weak-signal months qualify. Only the all-three rule was the primary test. The single-level, paired-level and two-of-three rules are sensitivity checks on the same historical sample.</p>
    <div className="li-scroll" role="region" aria-label="Economic level sensitivity results" tabIndex={0}>
      <table className="hf-wide"><thead><tr><th scope="col">Required healthy levels</th><th scope="col">Months cut<small>Full sample</small></th><th scope="col">Full Brier</th><th scope="col">Earlier Brier</th><th scope="col">Recent Brier</th><th scope="col">Joint + earlier guard</th></tr></thead>
        <tbody>{list.map(k=><tr key={k} className={k==='healthy'?'hf-primary-row':undefined}><th scope="row">{labels[k]}</th><td>{old.all.policies[k].changedN}</td>
          {periods.map(w=><td key={w}>{score(old[w].policies[k].brier)}</td>)}<td>{pct(trial.policies[k].gates.jointWithEarlierGuard.rate)}</td></tr>)}</tbody>
      </table>
    </div>
    <button type="button" className="hf-more" aria-expanded={showMore} onClick={()=>setShowMore(!showMore)}>{showMore?'Show selected rules':'Show every single level and pair'}</button>
    <p>Permits alone discount {old.rolling120.policies.permits.changedN} recent issues and {earlier.policies.permits.changedN} earlier issues. Relative to majority confirmation, earlier Brier changes by <strong>{change(earlier.policies.permits.changeVsMajority)}</strong>. Relative to the previous discount, the permit screen changes full Brier by {change(old.all.policies.permits.changeVsDiscount)} and recent Brier by {change(old.rolling120.policies.permits.changeVsDiscount)}.</p>
    <p>{retained.length ? <>Across these alternatives, {retained.map(k=>labels[k]).join(', ')} match or improve the previous discount’s observed scores in both the full and recent samples.</> : <>Every tested level screen gives up some of the previous discount’s observed Brier improvement in at least one of the full and recent windows.</>}</p>
  </section>;
}

function Warnings({trial}:{trial:HealthyDiscountTrial}) {
  const episode=trial.episodes.find(e=>e.onsetDate==='2001-04-01');
  const may=trial.months.find(r=>r.date==='2000-05-01');
  const {healthy}=trial.policies,g=healthy.gates;
  return <section className="li-section"><h2>Warning lead and false-alarm limits</h2>
    {episode&&<p>Before the April 2001 recession, the all-three rule warned <strong>{lead(episode.observedHealthyLead)} months ahead</strong>. Majority confirmation led by {lead(episode.observedMajorityLead)} months and the original 30% line led by {lead(episode.observedLevelLead)}.
      {may?.healthyAlert&&<> The May 2000 issue warned at {pct(may.healthyProbability)} risk.</>}
      {' '}The extra month survives on {integers.format(g.lead.passed)} of {integers.format(g.lead.n)} paths ({pct(g.lead.rate)}).</p>}
    <div className="li-scroll" role="region" aria-label="Observed and simulated false-alarm counts" tabIndex={0}>
      <table className="hf-wide"><thead><tr><th scope="col">Issue window</th><th scope="col">Observed 30% limit</th><th scope="col">Observed all-three</th><th scope="col">Simulated 30% limit<small>Median</small></th><th scope="col">Simulated all-three<small>Median</small></th></tr></thead>
        <tbody>{periods.map(w=>{const o=trial.observed[w],paths=healthy.windows[w];return <tr key={w}><th scope="row">{periodNames[w]}</th><td>{o.levelQuiet}</td><td>{trial.months.filter(r=>r.target===0&&r.healthyAlert&&(w==='all'||(w==='rolling120'?r.recent:r.date<trial.observed.rolling120.windowStart))).length}</td><td>{paths.levelQuiet[1]}</td><td>{paths.ruleQuiet[1]}</td></tr>;})}</tbody>
      </table>
    </div>
    <p>False alarms count individual issue months followed by no new recession. Full and recent counts meet both the observed and same-path limits on {integers.format(g.quietBoth.passed)} of {integers.format(g.quietBoth.n)} paths ({pct(g.quietBoth.rate)}). Including the earlier counts gives {pct(g.quietThree.rate)}.</p>
    <p className="li-note">A 25% relative cut moves 40% to 30%. Every discounted forecast still triggers the level test. A discounted prior reading also stays at or above 30%, so a subsequent below-line reading cannot rise above it. This preserves the majority-confirmed warning rule on observed and perturbed yields.</p>
  </section>;
}

export default function HealthyDiscount({trial}:{trial?:HealthyDiscountTrial}) {
  const title='Should healthy economic levels justify a risk discount?';
  if (!trial) return <article className="li-research hf-view"><h1>{title}</h1><p>The economic level study is awaiting its first complete research build.</p></article>;
  const live=trial.latest;
  return <article className="li-research hf-view">
    <header className="li-title"><div><h1>{title}</h1><p>The earlier rule cut a high recession probability when few signals were worsening. The new test also requires claims, credit and housing permits to meet their own health thresholds.</p></div>
      <a className="li-download" href="/api/download?file=health"><Download size={16} aria-hidden="true"/>Monthly level evidence</a>
    </header>
    <GroupEvidence trial={trial}/><JointTests trial={trial}/><Accuracy trial={trial}/><LevelScreens trial={trial}/><HealthFrontier frontier={trial.levelFrontier}/><Warnings trial={trial}/>
    <section className="li-section"><h2>The current issue</h2>
      {live.available&&live.probability!==null&&live.healthyProbability!==null?<p>The {month(live.issueDate)} expansion-conditional forecast covers {month(live.forecastStart)}–{month(live.forecastEnd)}. Original risk is <strong>{risk(live.probability)}</strong>, the earlier discount gives {risk(live.discountProbability)}, and the all-three screen gives <strong>{risk(live.healthyProbability)}</strong>. {live.healthyCount} of {live.observedLevels} available levels meet their thresholds. The confirmed warning is {live.healthyAlert?'on':'off'}.</p>
        :<p>The {month(live.issueDate)} issue is awaiting the economic inputs needed to estimate risk for {month(live.forecastStart)}–{month(live.forecastEnd)}.</p>}
      <p>The screen applies a 25% relative cut only at raw risk of at least 40%, with complete readings and at most one direction worsening over three months. It compares the levels at that issue with zero. At zero, each indicator meets its own threshold. These thresholds describe non-rising claims, credit conditions at or below their index reference and non-contracting permits. They are research definitions.</p>
      <p>All dated inputs use a two-month lag. Each simulated Treasury history uses its own repriced raw probability for eligibility. Economic readings use revised data. The 2007 cases and recent quiet months motivated this comparison, and repeated simulations retain the same small set of recessions.</p>
      <nav className="hf-links" aria-label="Economic level research evidence"><a href="#permittaper">Test contraction depth and duration</a><a href="#discount">Previous discount study</a><a href="#majority">Majority warning benchmark</a><a href="/api/download?file=healthdraws">Paired simulation paths CSV</a></nav>
    </section>
  </article>;
}
