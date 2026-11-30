'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {HighRiskGroup,HighRiskOrigin,HighRiskPeriod,HighRiskPolicyKey,HighRiskTrial} from '../lib/high-risk-types';
import './leading-indicators.css';
import './high-risk-signals.css';

const whole = new Intl.NumberFormat('en-US');
const dates = new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const windows:HighRiskPeriod[] = ['all','rolling120'];
const names = {all:'Full sample',rolling120:'Recent 10 years'};
const month = (d:string) => dates.format(new Date(d.slice(0,7)+'-01T12:00:00Z'));
const pct = (p:number,d=2) => (100*p).toFixed(d)+'%';
const signed = (p:number,d=2) => (p<0?'−':p>0?'+':'')+Math.abs(p).toFixed(d);
const points = (p:number,d=2) => signed(100*p,d)+' pp';
const value = (x:number|null,d=2,unit='') => x===null?'Unavailable':signed(x,d)+unit;
const count = (a:number,b:number) => a+' of '+b;
const lead = (n:number|null) => n===null?'Missed':n.toString();
const alerts = (a:boolean|null) => a===null?'unavailable':a?'on':'off';
const signals = [
  {key:'claims',name:'Initial jobless claims',level:'claimsGrowth12',change:'claimsDelta',levelUnit:'12-month growth, %',unit:'pp',worse:'Higher'},
  {key:'credit',name:'Credit conditions',level:'credit',change:'creditDelta',levelUnit:'NFCI credit index',unit:'index points',worse:'Higher'},
  {key:'permits',name:'Building permits',level:'permitGrowth6',change:'permitsDelta',levelUnit:'6-month growth, %',unit:'pp',worse:'Lower'},
] as const;
const policies:{key:HighRiskPolicyKey;label:string}[] = [
  {key:'majority',label:'Majority benchmark'},
  {key:'ungated',label:'Any high-risk forecast'},
  {key:'gated',label:'At least two worsening'},
  {key:'allThree',label:'All three worsening'},
];

function Range({values,full,digits}:{values:(number|null)[];full:boolean;digits:number}) {
  const sorted=values.filter((x):x is number=>x!==null).sort((a,b)=>a-b);
  if (!sorted.length) return <>Unavailable</>;
  function percentile(p:number) {
    const i=(sorted.length-1)*p, lo=Math.floor(i);
    return sorted[lo]+(sorted[Math.ceil(i)]-sorted[lo])*(i-lo);
  }
  return <>{signed(percentile(full?0:.25),digits)} to {signed(percentile(full?1:.75),digits)}</>;
}

function GroupReadout({group,label,quiet=false}:{group:HighRiskGroup;label:string;quiet?:boolean}) {
  const share=group.n?group.twoVotes/group.n:0;
  return <div className={quiet?'hr-quiet':undefined}>
    <h3>{label}</h3>
    <strong className="hr-count">{count(group.twoVotes,group.n)} <span>{group.n?pct(share,1):'No issues'}</span></strong>
    <div className="hr-track" aria-hidden="true"><i style={{width:pct(share,4)}}/></div>
  </div>;
}

function SignalComparison({trial}:{trial:HighRiskTrial}) {
  const [period,setPeriod]=useState<HighRiskPeriod>('rolling120');
  const [levels,setLevels]=useState(false);
  const group=trial.groups[period], sample=trial.baseline[period];
  const rows=trial.months.filter(r=>r.probability>=.4&&(period==='all'||r.recent));
  const onsets=rows.filter(r=>r.target===1), quiet=rows.filter(r=>r.target===0);
  const shared=([{flag:'claimsRising',name:'claims growth rose'},{flag:'creditTightening',name:'credit tightened'},{flag:'permitsSlowing',name:'permit growth slowed'}] as const)
    .filter(s=>onsets.length>0&&onsets.every(r=>r[s.flag]===true)).map(s=>s.name);
  const heading=levels?'Signal level at the forecast':'Change over the preceding three months';
  return <>
    <section className="hr-intro" aria-label="High-risk forecasts with simultaneous deterioration">
      <div className="li-section-head"><h2>Which high-risk months had two worsening signals?</h2>
        <div className="li-controls" role="group" aria-label="High-risk comparison period">{(['rolling120','all'] as const).map(k=><button key={k} type="button" aria-pressed={period===k} onClick={()=>setPeriod(k)}>{names[k]}</button>)}</div>
      </div>
      <p>From {month(sample.windowStart)} through {month(sample.windowEnd)}, {rows.length} expansion forecasts put twelve-month recession risk at 40% or higher.</p>
      <div className="hr-comparison"><GroupReadout group={group.onset} label="Recession onset within a year"/><GroupReadout quiet group={group.quiet} label="No onset within a year"/></div>
      <p className="hr-caption">All three signals worsened for {count(group.onset.threeVotes,group.onset.n)} pre-onset forecasts and {count(group.quiet.threeVotes,group.quiet.n)} quiet forecasts.
        {group.onset.episodes.length===1 ? <> All {group.onset.n} pre-onset forecasts refer to the {month(group.onset.episodes[0])} onset.</> : <> The pre-onset group covers {group.onset.episodes.length} distinct recessions.</>}</p>
      {shared.length>0 && <p>Across every pre-onset forecast in this window, {new Intl.ListFormat('en-US',{style:'long',type:'conjunction'}).format(shared)}.</p>}
    </section>
    <section className="li-section"><div className="li-section-head"><h2>Employment, credit and permit evidence</h2>
      <div className="li-controls" role="group" aria-label="Signal measurement"><button type="button" aria-pressed={!levels} onClick={()=>setLevels(false)}>Three-month change</button><button type="button" aria-pressed={levels} onClick={()=>setLevels(true)}>Signal level</button></div></div>
      <p>{heading}. Each cell gives the group median and its spread. The {onsets.length} pre-onset observations show their full range. The quiet observations show the middle 50%.</p>
      <div className="li-scroll" tabIndex={0} role="region" aria-label="Signal distributions by later recession outcome"><table className="hr-signals"><thead><tr>
        <th scope="col">Signal</th><th scope="col">Worsening direction</th><th scope="col">Pre-onset median<small>Minimum to maximum</small></th><th scope="col">Quiet median<small>25th to 75th percentile</small></th><th scope="col">Worsened<small>Pre-onset / quiet</small></th>
      </tr></thead><tbody>{signals.map(s=>{
        const bs=group.onset.signals[s.key],qs=group.quiet.signals[s.key],prop=levels?s.level:s.change,digits=s.key==='credit'?3:2;
        return <tr key={s.key}><th scope="row">{s.name}<small>{levels?s.levelUnit:'Three-month change, '+s.unit}</small></th><td>{s.worse}</td>
          {[{g:bs,rows:onsets,full:true},{g:qs,rows:quiet,full:false}].map(({g,rows:subset,full})=><td key={String(full)}>{value(levels?g.medianLevel:g.medianChange,digits)}<small><Range values={subset.map(r=>r[prop])} full={full} digits={digits}/></small></td>)}
          <td>{bs.worse}/{bs.n} · {qs.worse}/{qs.n}</td></tr>;
      })}</tbody></table></div>
      <p className="li-note">Votes compare each reading with its own value three months earlier. Rising growth in claims, tighter credit and slower permit growth each count once. An unchanged reading gives no vote. The final column counts deteriorations among issues with an available change.</p>
      <MonthEvidence rows={rows} period={period} key={period}/>
    </section>
  </>;
}

function MonthEvidence({rows,period}:{rows:HighRiskOrigin[];period:HighRiskPeriod}) {
  const [showQuiet,setShowQuiet]=useState(false),[expanded,setExpanded]=useState(false),[selected,setSelected]=useState<string|null>(null);
  const matching=rows.filter(r=>r.target===(showQuiet?0:1));
  const visible=expanded?matching:matching.slice(0,6);
  const current=visible.find(r=>r.date===selected)??visible[0];
  return <><div className="li-section-head"><h3>Inspect the contributing months</h3><div className="li-controls" role="group" aria-label="Outcome of high-risk forecasts">
    {[false,true].map(quiet=><button key={String(quiet)} type="button" aria-pressed={quiet===showQuiet} onClick={()=>{setShowQuiet(quiet);setExpanded(false);setSelected(null);}}>{quiet?'No onset':'Onset within a year'}</button>)}
    </div></div>
    {visible.length ? <><div className="li-scroll" tabIndex={0} role="region" aria-label="Monthly high-risk evidence"><table className="hr-months"><thead><tr>
      <th scope="col">Forecast issue</th><th scope="col">Original risk</th><th scope="col">Claims change<small>pp</small></th><th scope="col">Credit change<small>Index points</small></th><th scope="col">Permits change<small>pp</small></th><th scope="col">Worsening signals</th>
      </tr></thead><tbody>{visible.map(r=><tr key={r.date} className={r.date===current?.date?'hr-selected':undefined}>
        <th scope="row"><button className="hr-issue" aria-pressed={r.date===current?.date} type="button" onClick={()=>setSelected(r.date)}>{month(r.date)}</button></th><td>{pct(r.probability)}</td><td>{value(r.claimsDelta)}</td><td>{value(r.creditDelta,3)}</td><td>{value(r.permitsDelta)}</td><td>{r.votes} of {r.observedSignals}</td>
      </tr>)}</tbody></table></div>
      {matching.length>6&&<button className="hr-show" type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?'Show first six months':'Show all '+matching.length+' months'}</button>}
      {current&&<div className="hr-detail" aria-live="polite"><h3>{month(current.date)} forecast</h3>
        <p>At {month(current.featureDate)}, claims growth was {value(current.claimsGrowth12,2,'%')}, credit stood at {value(current.credit,3)}, and permit growth was {value(current.permitGrowth6,2,'%')}. Changes use {month(current.lagFeatureDate)} as the starting month.
          {current.onsetDate?<> The {month(current.onsetDate)} recession began {current.monthsToOnset} {current.monthsToOnset===1?'month':'months'} after issue.</>:<> The following year contained no recession onset.</>}</p>
        {current.date==='2020-06-01'&&current.featureDate==='2020-04-01'&&current.target===0&&<p className="li-note">June’s forecast used April economic readings. NBER later dated April as the final month of the 2020 recession. This issue counts in the quiet group because no new recession began in its twelve-month forecast window. <a href="https://www.nber.org/news/business-cycle-dating-committee-announcement-july-19-2021">NBER dating announcement</a></p>}
        <p>With {current.votes} worsening {current.votes===1?'signal':'signals'}, the two-signal rule assigned <strong>{pct(current.gatedProbability)}</strong>, a change of {points(current.gatedProbability-current.probability)}.</p>
        {current.highBandMeanRaw!==null&&<p className="li-note">At issue, {current.highBandN} earlier high-risk forecasts had publicly resolved outcomes. Their mean risk was {pct(current.highBandMeanRaw)} and {current.highBandPositives} were followed by onset. The estimated high-band correction was {points(current.highBandCorrection)} before the signal requirement.</p>}
      </div>}</>:<p>No high-risk forecasts in {names[period].toLowerCase()} have this outcome.</p>}
  </>;
}

function Results({trial}:{trial:HighRiskTrial}) {
  const [paths,setPaths]=useState(false);
  const {majority,gated,scoreOnly}=trial.policies, joint=gated.gates.joint, paired=trial.paired, rep=trial.replication;
  const may=trial.episodes.find(e=>e.onsetDate==='2001-04-01');
  return <>
    <section className="li-section"><h2>Does confirmation improve the forecast?</h2>
      <p>The two-signal rule passes every original condition on <strong>{whole.format(joint.passed)} of {whole.format(joint.n)} paths ({pct(joint.rate)})</strong>. Majority confirmation alone passes {pct(majority.gates.joint.rate)}. The paired change is {points(paired.delta,3)}, with {whole.format(paired.gained)} newly passing paths and {whole.format(paired.lost)} lost.</p>
      <p>Also requiring strictly lower Brier error in both windows on the same path leaves <strong>{whole.format(gated.gates.jointWithPairedBrier.passed)} paths ({pct(gated.gates.jointWithPairedBrier.rate)})</strong>.</p>
      <div className="li-scroll" tabIndex={0} role="region" aria-label="Policy comparisons for high-risk forecasts"><table className="hr-gates"><thead><tr>
        <th scope="col">Upward adjustment rule</th><th scope="col">Original joint test</th><th scope="col">Both Briers lower<small>Same-path benchmark</small></th><th scope="col">Meet both tests</th>
      </tr></thead><tbody>{policies.map(p=>{const g=trial.policies[p.key].gates;return <tr key={p.key} className={p.key==='gated'?'hr-results-highlight':undefined}><th scope="row">{p.label}</th>
        <td>{pct(g.joint.rate)}</td><td>{pct(g.pairedBrierBoth.rate)}</td><td>{pct(g.jointWithPairedBrier.rate)}</td></tr>;})}</tbody></table></div>
      <p className="li-note">The original test compares each window’s Brier error with its observed raw score. It also requires the extra 2001 warning and false alerts within both the observed and path-specific raw 30% counts. The 95% simulation interval for the paired change is {points(paired.interval[0],3)} to {points(paired.interval[1],3)}. A second seed gives {pct(rep.gatedJoint.rate)} versus {pct(rep.majorityJoint.rate)} on {whole.format(rep.n)} new yield histories for the same economic outcomes.</p>
    </section>
    <section className="li-section"><div className="li-section-head"><h2>Brier error by evaluation window</h2>
      <div role="group" aria-label="Yield inputs for Brier scores" className="li-controls"><button type="button" aria-pressed={!paths} onClick={()=>setPaths(false)}>Observed yields</button><button type="button" aria-pressed={paths} onClick={()=>setPaths(true)}>Simulated yields</button></div></div>
      {paths?<><div className="li-scroll" tabIndex={0} role="region" aria-label="Simulated Brier differences"><table className="hr-scores"><thead><tr><th scope="col">Window</th><th scope="col">Majority median</th><th scope="col">Two-signal median</th><th scope="col">Paired change<small>Median</small></th><th scope="col">Paired change<small>5th to 95th percentile</small></th></tr></thead><tbody>{windows.map(k=>{
        const w=gated.windows[k],q=w.pairedBrierDelta;return <tr key={k}><th scope="row">{names[k]}</th><td>{majority.windows[k].brier[1].toFixed(6)}</td><td>{w.brier[1].toFixed(6)}</td><td>{signed(q[1],6)}</td><td>{signed(q[0],6)} to {signed(q[2],6)}</td></tr>;
      })}</tbody></table></div><p className="li-note">Each difference compares forecasts on the same yield history. Lower Brier error means a closer match between the forecast probabilities and the realized outcomes.</p></>:
      <><div className="li-scroll" tabIndex={0} role="region" aria-label="Observed Brier scores"><table className="hr-scores"><thead><tr><th scope="col">Window</th><th scope="col">Majority</th><th scope="col">Any high risk</th><th scope="col">Two or more</th><th scope="col">All three</th><th scope="col">Two-signal change</th></tr></thead><tbody>{windows.map(k=>{
        const w=trial.observed[k];return <tr key={k}><th scope="row">{names[k]}<small>{w.n} forecasts</small></th><td>{w.rawBrier.toFixed(6)}</td><td>{w.ungatedBrier.toFixed(6)}</td><td>{w.gatedBrier.toFixed(6)}</td><td>{w.allThreeBrier.toFixed(6)}</td><td>{signed(w.brierChange,6)}</td></tr>;
      })}</tbody></table></div><p className="li-note">In the recent decade, pre-onset issues contribute {signed(trial.observed.rolling120.onsetContribution,6)} to the two-signal change and quiet issues contribute {signed(trial.observed.rolling120.quietContribution,6)}. Each sum of changes in squared error is divided by all {trial.observed.rolling120.n} issues.</p></>}
    </section>
    <section className="li-section"><h2>Warning lead and false alarms</h2>
      {may&&<p>Before the 2001 recession, the two-signal policy first warned <strong>{lead(may.observedGatedLead)} months</strong> ahead. Majority confirmation led by {lead(may.observedMajorityLead)} months and the raw 30% line led by {lead(may.observedLevelLead)}. The two-signal policy retained the extra month on {whole.format(gated.gates.lead.passed)} of {whole.format(joint.n)} paths.</p>}
      <div className="li-scroll" tabIndex={0} role="region" aria-label="Quiet expansion alerts"><table className="hr-scores"><thead><tr><th scope="col">Window</th><th scope="col">30% limit</th><th scope="col">Majority false alerts</th><th scope="col">Two-signal false alerts</th></tr></thead><tbody>
        {windows.map(k=>{const w=trial.observed[k];return <tr key={k}><th scope="row">{names[k]}</th><td>{w.levelQuiet}</td><td>{w.rawQuiet}</td><td>{w.gatedQuiet}</td></tr>;})}</tbody></table></div>
      <p>This policy raises probabilities only when raw risk already reaches 40%. Those readings already exceed the 30% level alarm, and a previous reading that high cannot satisfy the rising-risk test for a later forecast below 30%. The original donor vote still confirms each alarm.</p>
      <p className="li-note">Holding all majority alarms fixed while scoring the two-signal probabilities gives a joint rate of {pct(scoreOnly.gates.joint.rate)}. The two-signal policy meets both false-alarm caps in both windows on {pct(gated.gates.quietBoth.rate)} of simulated paths.</p>
    </section>
  </>;
}

function AdjustmentSize({trial}:{trial:HighRiskTrial}) {
  const {observed,primary,replication}=trial.magnitude;
  const bothRise=windows.every(k=>observed[k].linear>=0&&observed[k].quadratic>0);
  return <section className="li-section"><h2>Would a smaller increase help?</h2>
    <p>Scale every two-signal increase by the same fraction from zero to one. Zero recovers the majority forecast.
      {bothRise?' On observed yields, every positive fraction increases Brier error in both windows.':''}
      {' '}On {whole.format(primary.nonnegativeBoth)} of {whole.format(primary.n)} primary paths, no positive fraction can lower Brier error in either window. The same condition holds on {whole.format(replication.nonnegativeBoth)} of {whole.format(replication.n)} replication paths.</p>
    <details><summary>Brier error as the size of the adjustment changes</summary>
      <p>For a fraction λ, the exact change is λL + λ²Q. Each forecast contributes 2u(p − y) to the mean L and u² to the mean Q, where p is its original risk, u is the proposed increase and y is the outcome. Q is always nonnegative. If L is also nonnegative, a smaller positive increase cannot lower error.</p>
      <div className="li-scroll" tabIndex={0} role="region" aria-label="Brier change coefficients on observed yields"><table><thead><tr><th scope="col">Window</th><th scope="col">Linear term L</th><th scope="col">Quadratic term Q</th><th scope="col">Change at full size</th></tr></thead><tbody>{windows.map(k=>{const b=observed[k];return <tr key={k}><th scope="row">{names[k]}</th><td>{signed(b.linear,6)}</td><td>{signed(b.quadratic,6)}</td><td>{signed(b.linear+b.quadratic,6)}</td></tr>;})}</tbody></table></div>
    </details></section>;
}

function PairCheck({trial}:{trial:HighRiskTrial}) {
  const pairs=[
    ['claimsCredit','Claims and credit'],['claimsPermits','Claims and permits'],['creditPermits','Credit and permits'],
  ] as const;
  return <section className="li-section"><h2>Does the choice of signals matter?</h2>
    <p>Each comparison requires both named signals to worsen. The third signal can move either way. An issue can qualify for several pairs.</p>
    <div className="li-scroll" role="region" tabIndex={0} aria-label="All required signal pairs"><table className="hr-gates"><thead><tr><th scope="col">Required pair</th>
      <th scope="col">Full Brier change</th><th scope="col">Recent Brier change</th><th scope="col">Joint pass</th>
      <th scope="col">Also lower both paired Briers</th><th scope="col">Second-seed joint pass</th>
    </tr></thead><tbody>{pairs.map(([k,label])=>{const p=trial.pairs[k];return <tr key={k}><th scope="row">{label}</th><td>{signed(p.observed.all.brierChange,6)}</td><td>{signed(p.observed.rolling120.brierChange,6)}</td><td>{pct(p.joint.rate)}</td><td>{pct(p.jointWithPairedBrier.rate)}</td><td>{pct(p.replicationJoint.rate)}</td></tr>;})}</tbody></table></div>
    <p className="li-note">Brier changes use observed yields. Joint rates use paired simulations. These comparisons reuse the same forecasts and outcomes.</p>
  </section>;
}

export default function HighRiskSignals({trial}:{trial?:HighRiskTrial}) {
  if (!trial) return <article className="li-research hr-view"><h1>Economic signals behind high recession risk</h1><p>The first complete high-risk signal comparison is pending.</p></article>;
  const live=trial.latest;
  return <article className="li-research hr-view">
    <header className="li-title"><div><h1>Economic signals behind high recession risk</h1>
      <p>When a twelve-month recession forecast reaches 40%, do jobs, credit and housing give enough evidence to raise it further?</p></div>
      <a className="li-download" href="/api/download?file=highrisk"><Download size={16} aria-hidden="true"/>Monthly signal evidence</a>
    </header>
    <SignalComparison trial={trial}/><Results trial={trial}/><AdjustmentSize trial={trial}/><PairCheck trial={trial}/>
    <section className="li-section"><h2>How the high-risk adjustment works</h2>
      <p>Start with the original expansion-conditional probability. Earlier high-risk forecasts supply a possible increase equal to the sum of their outcomes minus their probabilities, divided by their count plus 24. Apply a positive increase only when raw risk is at least 40% and two or more signals have worsened. Otherwise retain the original probability.</p>
      <p>Each eligible training month must have completed its twelve-month outcome window. Its expansion must have been publicly dated by the National Bureau of Economic Research before the new forecast issue. Inputs enter with a two-month lag. Claims and permits use trailing three-month means, and credit uses the Chicago Fed NFCI credit subindex. Economic data can subsequently be revised.</p>
      <p>Use the same issue-date calibration in each Treasury simulation. Reprice the level and pace rule using the economic signals for each dated input, then retain the original curve test and its strict donor-majority confirmation. The simulations perturb yields while keeping the historical recession dates fixed.</p>
      {live.available && live.probability!==null && live.gatedProbability!==null && <p>The {month(live.issueDate)} forecast covers {month(live.forecastStart)}–{month(live.forecastEnd)}, conditional on expansion at issue. Its original risk was <strong>{pct(live.probability)}</strong>. With {live.votes} of {live.observedSignals} available signals worsening, the experimental rule gives <strong>{pct(live.gatedProbability)}</strong> and its warning is {alerts(live.gatedAlert)}.</p>}
      <div className="hr-links"><a href="#discount">Test a discount for weak signals</a><a href="#segmentcal">Forecast-band calibration</a><a href="#majority">Majority confirmation</a><a href="/api/download?file=highriskdraws">Paired path results CSV</a></div>
    </section>
  </article>;
}
