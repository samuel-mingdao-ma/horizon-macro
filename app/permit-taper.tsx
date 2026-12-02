'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import ObservedWidthCheck from './observed-width-check';
import type {PermitTaperTrial, TaperMethod, TaperMonth, TaperPolicy, TaperWindow} from '../lib/permit-taper-types';
import './leading-indicators.css';
import './permit-taper.css';

const periods:TaperWindow[]=['all','earlier','rolling120'];
const windowName={all:'Full sample',earlier:'Before recent decade',rolling120:'Recent 10 years'};
const methodName:Record<TaperPolicy,string>={majority:'Majority confirmation',discount:'Broad 25% discount',hard:'Hard permit screen',narrow:'2.5 pp taper',taper:'5 pp taper',wide:'10 pp taper',duration:'5 pp ÷ streak',horizon:'5 pp with 12-month cutoff'};
const methods:TaperMethod[]=['narrow','taper','wide','duration','horizon'];
const numbers=new Intl.NumberFormat('en-US');
const dates=new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const month=(d:string)=>dates.format(new Date(d.slice(0,7)+'-01T12:00:00Z'));
const pct=(v:number,d=2)=>(100*v).toFixed(d)+'%';
const signed=(v:number,d=2)=>(v<0?'−':v>0?'+':'')+Math.abs(v).toFixed(d);
const change=(v:number)=>signed(v,6);
const risk=(v:number|null)=>v===null?'Unavailable':pct(v);
const run=(v:number|null)=>v===null?'Unknown':v.toString();
const brier=(v:number)=>v.toFixed(6);
const lead=(v:number|null)=>v===null?'Missed':v.toString();
function median(values:number[]) {
  if (!values.length) return null;
  const sorted=[...values].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
}
function startOfRun(r:TaperMonth) {
  if (r.contractionMonths===null||r.contractionMonths<1) return null;
  const d=new Date(r.featureDate);
  return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1-r.contractionMonths,1)).toISOString().slice(0,10);
}

type Cohort='recent'|'pre2008'|'other';
const cohortName={recent:'Recent decade, no onset',pre2008:'2007 before recession',other:'Other excluded months'};
type Groups=Record<Cohort,TaperMonth[]>;
function contractionGroups(rows:TaperMonth[]) {
  const groups:Groups={recent:[],pre2008:[],other:[]};
  for (const r of rows) {
    if (!r.eligible||r.permitGrowth6===null||r.permitGrowth6>=0) continue;
    if (r.recent&&r.target===0) groups.recent.push(r);
    else if (r.date.startsWith('2007-')&&r.onsetDate==='2008-01-01') groups.pre2008.push(r);
    else groups.other.push(r);
  }
  return groups;
}
function SampleStats({rows,label}:{rows:TaperMonth[];label:string}) {
  const depths=rows.map(r=>Math.abs(r.permitGrowth6!)),durations=rows.map(r=>r.contractionMonths).filter((x):x is number=>x!==null);
  const m=median(depths),l=median(durations),spells=new Set(rows.map(startOfRun).filter(Boolean));
  return <div className="pt-sample"><h3>{label}</h3>
    <strong>{m===null?'—':m.toFixed(2)+'%'} <span>median contraction</span></strong>
    <p>{rows.length} issues{depths.length?<> with declines from {Math.min(...depths).toFixed(2)}% to {Math.max(...depths).toFixed(2)}%</>:null}. {l!==null?<>Negative growth persisted for {Math.min(...durations)}–{Math.max(...durations)} months at issue (median {l}). {spells.size} distinct {spells.size===1?'permit contraction':'permit contractions'}.</>:'Duration unavailable.'}</p>
  </div>;
}

function ContractionPlot({groups,selected,onSelect}:{groups:Groups;selected:string;onSelect:(group:Cohort,date:string)=>void}) {
  const data=(['recent','pre2008'] as const).flatMap(group=>groups[group].flatMap(r=>r.permitGrowth6!==null&&r.contractionMonths!==null?[{group,r,depth:-r.permitGrowth6,streak:r.contractionMonths}]:[]));
  if(!data.length)return null;
  const xMax=Math.max(5,Math.ceil(Math.max(...data.map(p=>p.depth))/5)*5);
  const yStep=Math.max(2,Math.ceil(Math.max(...data.map(p=>p.streak))/4));
  const yMax=4*yStep, x=(v:number)=>(7+v/xMax*87)+'%',y=(v:number)=>168-v/yMax*145;
  return <figure className="pt-figure"><figcaption>Contraction depth and elapsed duration at each issue</figcaption>
    <div className="pt-legend"><span><i className="pt-dot"/>Recent decade, no onset</span><span><i className="pt-square"/>2007 before recession</span></div>
    <svg className="pt-scatter" aria-label="Selectable monthly forecasts plotted by permit contraction depth and duration">
      {[0,1,2,3,4].map(i=><g key={i} aria-hidden="true"><line x1="7%" x2="94%" y1={y(i*yStep)} y2={y(i*yStep)} className="pt-grid"/><text x="5.4%" y={y(i*yStep)+4} textAnchor="end">{i*yStep}</text></g>)}
      {[0,1,2,3].map(i=><text key={i} x={x(i*xMax/3)} y={185} textAnchor="middle">{+(i*xMax/3).toFixed(1)}%</text>)}
      <text x="7%" y={13}>Consecutive months below zero</text><text x="50%" y={204} textAnchor="middle">Magnitude of six-month permit contraction</text>
      {data.map(({group,r,depth,streak})=>{const cx=x(depth),cy=y(streak);return <svg key={r.date} x={cx} y={cy} width={1} height={1} overflow="visible"><g role="button" tabIndex={0} aria-pressed={selected===r.date} aria-label={month(r.date)+', '+depth.toFixed(2)+'% contraction, '+streak+(streak===1?' month':' months')} className={'pt-marker '+(group==='pre2008'?'pt-pre':'')} onClick={()=>onSelect(group,r.date)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(group,r.date);}}}>
        <title>{month(r.date)+' · '+depth.toFixed(2)+'% contraction · '+streak+(streak===1?' month':' months')}</title>
        <circle cx={0} cy={0} r={12} fill="transparent" stroke="none"/>
        {group==='pre2008'?<rect x={-4.8} y={-4.8} width={9.6} height={9.6} className="pt-shape"/>:<circle cx={0} cy={0} r={5.4} className="pt-shape"/>}
        <circle cx={0} cy={0} r={9} className={'pt-ring'+(selected===r.date?' pt-selected':'')}/>
      </g></svg>;})}
    </svg>
  </figure>;
}

function Evidence({trial}:{trial:PermitTaperTrial}) {
  const groups=contractionGroups(trial.months);
  const [group,setGroup]=useState<Cohort>('pre2008');
  const [selected,setSelected]=useState('2007-07-01');
  const rows=groups[group],r=rows.find(v=>v.date===selected)??rows[0];
  const select=(k:Cohort,date:string)=>{setGroup(k);setSelected(date);};
  const initial=trial.observed.rolling120;
  const contractionStart=r?startOfRun(r):null;
  return <section className="li-section pt-intro"><h2>Permits before 2008 and in recent quiet months</h2>
    <p>These expansion forecasts had raw risk of at least 40%, complete signals and at most one worsening indicator. The hard permit screen withheld the discount because permit growth was negative. The recent comparison runs from {month(initial.windowStart)} through {month(initial.windowEnd)}.</p>
    <div className="pt-samples"><SampleStats rows={groups.pre2008} label="2007 before recession"/><SampleStats rows={groups.recent} label="Recent decade, no onset"/></div>
    <p className="pt-comparison">The 5 pp rule restores a partial cut for <strong>{groups.recent.filter(v=>v.taperCut>0).length} of {groups.recent.length}</strong> recent quiet issues and <strong>{groups.pre2008.filter(v=>v.taperCut>0).length} of {groups.pre2008.length}</strong> issues before the 2008 recession. The 12-month variant discounts {groups.recent.filter(v=>v.horizonCut>0).length} and {groups.pre2008.filter(v=>v.horizonCut>0).length}, respectively.</p>
    <ContractionPlot groups={groups} selected={r?.date??''} onSelect={select}/>
    <p className="li-note">Permit growth is the six-month percentage change in the trailing three-month mean of housing permits. Duration counts consecutive complete monthly readings with negative six-month growth. Multiple issue months can share the same permit contraction or the same subsequent recession.</p>
    <div className="pt-pick"><div className="pt-inputs">
      <label className="li-select">Comparison group<select value={group} onChange={e=>select(e.target.value as Cohort,'')}>{(['pre2008','recent','other'] as const).map(k=><option key={k} value={k}>{cohortName[k]} ({groups[k].length})</option>)}</select></label>
      {r&&<label className="li-select">Forecast month<select value={r.date} onChange={e=>setSelected(e.target.value)}>{rows.map(v=><option key={v.date} value={v.date}>{month(v.date)}</option>)}</select></label>}
    </div>
      {r?<div aria-live="polite"><h3>{month(r.date)} forecast</h3>
        <p>At the {month(r.featureDate)} reading, permits were <strong>{Math.abs(r.permitGrowth6!).toFixed(2)}% below</strong> their six-month comparison level. This was month <strong>{run(r.contractionMonths)}</strong> of negative growth{contractionStart?' in a spell that began in '+month(contractionStart):''}. {r.onsetDate?'A recession began in '+month(r.onsetDate)+'.':'No recession began in its next twelve months.'}</p>
        <p>Original risk was {pct(r.probability)}. The hard screen assigned {pct(r.hardProbability)}, the 5 pp taper <strong>{pct(r.taperProbability)}</strong> and the duration-divided rule {pct(r.durationProbability)}. The 12-month cutoff gives {pct(r.horizonProbability)}.</p>
      </div>:<p>This group currently contains no excluded months.</p>}
    </div>
  </section>;
}

function DiscountExample() {
  const [growth,setGrowth]=useState(-3),[duration,setDuration]=useState(2);
  const width={narrow:2.5,taper:5,wide:10,duration:5,horizon:5} as const;
  function relativeCut(k:TaperMethod) {
    const depthWeight=Math.max(0,1+Math.min(growth,0)/width[k]);
    const elapsed=growth>=0?1:k==='duration'?1/duration:k==='horizon'?Math.max(0,1-duration/12):1;
    return .25*depthWeight*elapsed;
  }
  return <section className="li-section"><h2>How the permit taper sets the discount</h2>
    <p>Start with the broad rule’s 25% relative cut. With nonnegative permit growth the full cut applies. Below zero, the cut fades in a straight line until it reaches zero at the chosen contraction width. A 5 percentage-point width gives half the usual cut at −2.5% growth and none at −5%.</p>
    <details className="pt-example"><summary>Try a 50% raw-risk forecast</summary>
      <p>Assume the signal and raw-risk conditions already qualify. Change the permit reading to see the effect on the same 50% forecast.</p>
      <div className="pt-sliders">
        <label>Six-month permit growth <strong>{signed(growth,1)}%</strong><input type="range" min={-15} max={3} step={0.5} value={growth} onChange={e=>setGrowth(Number(e.currentTarget.value))}/></label>
        <label>Consecutive negative months <strong>{growth<0?duration:0}</strong><input type="range" disabled={growth>=0} min={1} max={24} step={1} value={duration} onChange={e=>setDuration(Number(e.currentTarget.value))}/></label>
      </div>
      <div className="li-scroll" role="region" aria-label="Illustrative taper forecasts" tabIndex={0}><table><thead><tr><th scope="col">Rule</th><th scope="col">Relative cut</th><th scope="col">Adjusted risk</th></tr></thead>
        <tbody>{methods.map(k=>{const cut=relativeCut(k);return <tr key={k}><th scope="row">{methodName[k]}</th><td>{pct(cut)}</td><td>{pct(.5*(1-cut))}</td></tr>;})}</tbody></table></div>
    </details>
    <p>The first duration variant divides the 5 pp cut by the number of consecutive negative months. The exploratory 12-month variant instead multiplies it by the share of one year still remaining and sets it to zero after twelve negative months. The latter was introduced after inspecting the timing of these historical cases.</p>
  </section>;
}

function Accuracy({trial}:{trial:PermitTaperTrial}) {
  const [method,setMethod]=useState<TaperMethod>('taper'),[paths,setPaths]=useState(false);
  const obs=trial.observed,policy=trial.policies[method];
  function recovery(k:'all'|'rolling120') {
    const scores=obs[k].policies, gap=scores.hard.brier-scores.discount.brier;
    return gap>0?pct((scores.hard.brier-scores[method].brier)/gap,1):'—';
  }
  return <section className="li-section"><div className="li-section-head"><h2>How much probability accuracy comes back?</h2>
    <label className="li-select">Taper to compare<select value={method} onChange={e=>setMethod(e.target.value as TaperMethod)}>{methods.map(k=><option key={k} value={k}>{methodName[k]}</option>)}</select></label></div>
    <p>The full sample includes the recent decade. The earlier window shows how the rule scores on different historical months. Lower Brier error means the estimated probabilities came closer to the outcomes.</p>
    <div className="li-controls pt-switch" role="group" aria-label="Yield histories for Brier scores">
      <button type="button" aria-pressed={!paths} onClick={()=>setPaths(false)}>Observed yields</button>
      <button type="button" aria-pressed={paths} onClick={()=>setPaths(true)}>Simulated yields</button>
    </div>
    <div className="li-scroll" tabIndex={0} role="region" aria-label={paths?'Simulated Brier scores for permit tapers':'Observed Brier scores for permit tapers'}>
      <table className="pt-wide"><thead><tr><th scope="col">Window</th><th scope="col">Majority</th><th scope="col">Broad discount</th><th scope="col">Hard permit screen</th><th scope="col">{methodName[method]}</th><th scope="col">Change vs hard</th></tr></thead>
        <tbody>{periods.map(w=>{const o=obs[w];return <tr key={w}><th scope="row">{windowName[w]}<small>{month(o.windowStart)}–{month(o.windowEnd)} · {o.n} issues</small></th>
          {(['majority','discount','hard',method] as const).map(k=><td key={k}>{brier(paths?trial.policies[k].windows[w].brier[1]:o.policies[k].brier)}</td>)}<td>{change(paths?policy.windows[w].hardBrierDelta[1]:o.policies[method].changeVsHard)}</td></tr>;})}</tbody>
      </table>
    </div>
    {paths?<p className="li-note">Cells show median scores. The final column shows the median of the differences computed on each matched path.</p>:
      <><div className="pt-recovery"><span><strong>{recovery('all')}</strong> of the full-sample gap</span><span><strong>{recovery('rolling120')}</strong> of the recent-decade gap</span></div>
        <p className="li-note">Recovery is the improvement over the hard screen divided by the gap between the hard screen and the broad discount. A value of 100% matches the broad discount’s observed Brier error.</p></>}
    <p>Before the recent decade, this taper changes observed Brier by <strong>{change(obs.earlier.policies[method].changeVsMajority)}</strong> relative to majority confirmation, across {obs.earlier.policies[method].changedN} discounted forecasts. The broad discount changed Brier by {change(obs.earlier.policies.discount.changeVsMajority)} in this window.</p>
  </section>;
}

function JointGates({trial}:{trial:PermitTaperTrial}) {
  const [replicate,setReplicate]=useState(false);
  const sim=replicate?trial.replication:trial;
  const main=sim.policies.taper.gates, horizon=sim.policies.horizon.gates,hard=sim.policies.hard.gates;
  const pair=sim.pairedVsHard;
  return <section className="li-section"><div className="li-section-head"><h2>Does the gain survive the joint test?</h2>
    <div className="li-controls" role="group" aria-label="Permit simulation sample"><button type="button" aria-pressed={!replicate} onClick={()=>setReplicate(false)}>Primary paths</button><button type="button" aria-pressed={replicate} onClick={()=>setReplicate(true)}>Second seed</button></div>
    </div>
    <div className="pt-summary"><div><small>5 pp taper · original joint</small><strong>{pct(main.joint.rate)}</strong></div><div><small>5 pp taper · with earlier guard</small><strong>{pct(main.jointWithHardGuard.rate)}</strong></div></div>
    <p>On the original test the hard screen passes {pct(hard.joint.rate)}. Across the same {numbers.format(sim.n)} histories, the primary taper gains {numbers.format(pair.gained)} original joint passes and loses {numbers.format(pair.lost)}.</p>
    <div className="li-scroll" tabIndex={0} role="region" aria-label="Permit taper joint pass conditions">
      <table className="pt-wide"><thead><tr><th scope="col">Relative discount rule</th><th scope="col">Original joint</th><th scope="col">Improve on hard screen<small>Full and recent Brier</small></th><th scope="col">Hold earlier Brier<small>Same-path majority</small></th><th scope="col">Joint with earlier guard</th></tr></thead>
        <tbody>{(['majority','discount','hard',...methods] as TaperPolicy[]).map(k=>{const g=sim.policies[k].gates;return <tr key={k} className={k==='taper'?'pt-primary':undefined}>
          <th scope="row">{methodName[k]}</th><td>{pct(g.joint.rate)}</td><td>{pct(g.vsHardBoth.rate)}</td><td>{pct(g.earlierNoWorse.rate)}</td><td>{pct(g.jointWithHardGuard.rate)}</td>
        </tr>;})}</tbody>
      </table>
    </div>
    <p>The 12-month cutoff passes the guarded test on <strong>{numbers.format(horizon.jointWithHardGuard.passed)} of {numbers.format(sim.n)} paths ({pct(horizon.jointWithHardGuard.rate)})</strong>. It protects {trial.months.filter(r=>r.eligible&&r.date.startsWith('2007-')&&r.onsetDate==='2008-01-01'&&r.horizonProbability===r.probability).length} of {trial.months.filter(r=>r.eligible&&r.date.startsWith('2007-')&&r.onsetDate==='2008-01-01').length} original probabilities in the 2007 pre-recession group on observed yields.</p>
    <details><summary>What each joint test requires</summary>
      <p>The original joint requires the extra month of 2001 warning, full and recent Brier scores no higher than their observed raw references, and false alarms within both the historical and the same-path 30% levels. The guarded test also requires strictly better full and recent scores than both majority confirmation and the hard permit screen on each path, and an earlier score at least as good as majority confirmation. An earlier tie qualifies.</p>
      <p>A separate three-window check extends the original observed-score ceiling and both 30% false-alarm limits to the earlier period. It passes on {pct(main.jointThree.rate)} of paths for the primary taper and {pct(horizon.jointThree.rate)} with the 12-month cutoff.</p>
    </details>
  </section>;
}

function Warnings({trial}:{trial:PermitTaperTrial}) {
  const episode=trial.episodes.find(r=>r.onsetDate==='2001-04-01');
  const p=trial.policies.taper;
  return <section className="li-section"><h2>Warning timing and false alarms</h2>
    {episode&&<p>Before the April 2001 recession, the primary taper’s first alarm led by <strong>{lead(episode.observedTaperLead)} months</strong>. Majority confirmation led by {lead(episode.observedMajorityLead)} months and the original 30% line by {lead(episode.observedLevelLead)}. The extra month survives on {numbers.format(p.gates.lead.passed)} of {numbers.format(trial.n)} paths ({pct(p.gates.lead.rate)}).</p>}
    <div className="li-scroll" tabIndex={0} role="region" aria-label="False alarms for the primary permit taper">
      <table className="pt-scores"><thead><tr><th scope="col">Window</th><th scope="col">Observed 30% limit</th><th scope="col">Observed taper</th><th scope="col">Simulated 30% limit<small>Median</small></th><th scope="col">Simulated taper<small>Median</small></th></tr></thead>
        <tbody>{periods.map(w=>{const o=trial.observed[w],d=p.windows[w];return <tr key={w}><th scope="row">{windowName[w]}</th><td>{o.levelQuiet}</td>
          <td>{trial.months.filter(r=>r.taperAlert&&!r.target&&(w==='all'||(w==='rolling120'?r.recent:r.date<trial.observed.rolling120.windowStart))).length}</td><td>{d.levelQuiet[1]}</td><td>{d.ruleQuiet[1]}</td></tr>;})}</tbody>
      </table>
    </div>
    <p>A false alarm counts a forecast month followed by no onset within a year. Both historical and path-specific limits hold in the full and recent windows on {pct(p.gates.quietBoth.rate)} of histories. Every taper reduces raw risk of at least 40% by at most one quarter. The adjusted reading stays at or above the 30% alarm, and the same bound on prior readings preserves rising-risk alerts and their donor votes.</p>
  </section>;
}

export default function PermitTaper({trial}:{trial?:PermitTaperTrial}) {
  const title='Sizing a recession-risk discount as permits contract';
  if(!trial)return <article className="li-research pt-view"><h1>{title}</h1><p>The graded permit discount study is awaiting its first completed research build.</p></article>;
  const live=trial.latest;
  return <article className="li-research pt-view">
    <header className="li-title"><div><h1>{title}</h1><p>Can shallow or short-lived housing weakness earn a partial discount while deeper, longer contractions keep the original recession forecast?</p></div>
      <a className="li-download" href="/api/download?file=permittaper"><Download size={16} aria-hidden="true"/>Monthly permit evidence</a></header>
    <a className="li-download" href="#spellwalk">See how the discount performs on the next permit contraction</a>
    <Evidence trial={trial}/><JointGates trial={trial}/><Accuracy trial={trial}/><ObservedWidthCheck months={trial.months}/><DiscountExample/><Warnings trial={trial}/>
    <section className="li-section"><h2>Current forecast and scope</h2>
      {live.available&&live.probability!==null&&live.taperProbability!==null?<p>The {month(live.issueDate)} expansion-conditional forecast covers {month(live.forecastStart)}–{month(live.forecastEnd)}. Original risk is <strong>{risk(live.probability)}</strong> and the primary taper gives <strong>{risk(live.taperProbability)}</strong>. The issue uses {month(live.featureDate)} permit growth of {live.permitGrowth6===null?'unavailable':signed(live.permitGrowth6)+'%'}. Its relative cut is {risk(live.taperCut)} and the confirmed warning is {live.taperAlert?'on':'off'}.</p>:
        <p>The {month(live.issueDate)} forecast for {month(live.forecastStart)}–{month(live.forecastEnd)} is awaiting the inputs needed to score it.</p>}
      <p>Each simulated history reprices raw risk and rechecks eligibility. The economic readings attached to that issue use a two-month lag. The three signal comparisons must be complete. The study uses revised economic data, overlapping twelve-month outcomes and the same historical recessions under both simulation seeds. These path frequencies measure uncertainty about yields within this historical sample.</p>
      <nav className="pt-links" aria-label="Permit research evidence"><a href="#health">Hard permit screen</a><a href="#discount">Broad 25% discount</a><a href="/api/download?file=permittaperdraws">Paired permit simulations CSV</a></nav>
    </section>
  </article>;
}
