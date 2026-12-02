'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {BandBatch, BandConfirmationTrial, BandMethod, BandMonth, BandMonthCounts, BandSeed} from '../lib/band-confirmation-types';
import type {SpellWindow} from '../lib/spell-walk-types';
import './leading-indicators.css';
import './band-confirmation.css';

const batches:BandSeed[]=['primary','replication'];
const batchName={primary:'Primary sample',replication:'Second seed'};
const periodNames:Record<SpellWindow,string>={
  all:'Full sample',rolling120:'Recent 10 years',earlier:'Before recent decade',earlierWithoutMay2006:'Earlier, excluding May 2006',
};
const integer=new Intl.NumberFormat('en-US');
const percentages=new Intl.NumberFormat('en-US',{style:'percent',minimumFractionDigits:2,maximumFractionDigits:3});
const months=new Intl.DateTimeFormat('en-US',{year:'numeric',month:'short',timeZone:'UTC'});
const num=(n:number)=>integer.format(n);
const pct=(value:number)=>percentages.format(value);
const share=(k:number,n:number)=>pct(k/n);
const month=(date:string)=>months.format(new Date(date.slice(0,7)+'-01T12:00:00Z'));
const score=(x:number)=>x.toFixed(6);
const lead=(x:number|null)=>x===null?'Missed':x.toString();
const yes=(value:boolean|null)=>value===null?'Unavailable':value?'On':'Off';
const methods:BandMethod[]=['base','primary','narrow','wide','symmetric'];
const methodLabels={base:'Existing warning',primary:'Primary check',narrow:'Narrower band',wide:'Wider band',symmetric:'Two-sided band'};

function range(trial:BandConfirmationTrial, method:BandMethod) {
  const {low,high}=trial.spec.rules[method];
  return low===null||high===null?'—':Math.round(100*low)+'% to <'+Math.round(100*high)+'%';
}

function listMonths(rows:BandMonth[]) {
  return new Intl.ListFormat('en-US').format(rows.map(r=>month(r.date)));
}

function JointResults({trial}:{trial:BandConfirmationTrial}) {
  const target=trial.spec.targetPassRate;
  const reached=batches.filter(key=>trial[key].rules.primary.gates.joint.passed>=trial[key].requiredPasses).length;
  const goal=pct(target);
  const summary=reached===2?'Both samples reach '+goal:reached===0?'Both samples fall short of '+goal:'One of the two samples reaches '+goal;
  const max=Math.min(1,Math.ceil((Math.max(target,...batches.flatMap(k=>[trial[k].rules.primary.gates.joint.rate,trial[k].rules.base.gates.joint.rate]))+.03)*10)/10);
  const position=(v:number)=>v/max*100+'%';
  return <section className="li-section"><h2>{summary}</h2>
    <p>A passing path keeps the 2001 warning lead, meets the original false-alarm limits and clears the probability-error tests, including the early years with May 2006 removed.</p>
    <figure className="bc-comparison" aria-label="Joint pass rates before and after marginal alerts require confirmation">
      {batches.map(k=>{
        const b=trial[k],base=b.rules.base.gates.joint,test=b.rules.primary.gates.joint;
        return <div className="bc-batch" key={k}>
          <div>{batchName[k]}<small>{num(test.passed)} of {num(b.n)} paths</small></div>
          <b>{pct(test.rate)}</b>
          <div className="bc-track" role="img" aria-label={'Joint rate '+pct(test.rate)+', existing warning '+pct(base.rate)+', target '+goal}>
            <span style={{width:position(test.rate)}}/><i style={{left:position(base.rate)}}/><em style={{left:position(target)}}/>
          </div>
        </div>;
      })}
      <figcaption className="bc-legend"><span><i/>With signal check</span><span><i className="bc-old"/>Existing warning</span><span><i className="bc-target"/>{goal} target</span><span>Scale 0–{Math.round(100*max)}%</span></figcaption>
    </figure>
    <p className="li-note">{batches.map(k=>{
      const b=trial[k],p=b.rules.primary.pairedVsBase;
      return batchName[k]+' gained '+num(p.gained)+' passing paths and lost '+num(p.lost)+' against the existing warning. It needs '+num(b.requiredPasses)+' passes to reach '+goal+'.';
    }).join(' ')}</p>
    <p>The narrower {range(trial,'narrow')} band produces joint rates of {pct(trial.primary.rules.narrow.gates.joint.rate)} and {pct(trial.replication.rules.narrow.gates.joint.rate)}{batches.every(k=>trial[k].rules.narrow.gates.joint.passed>=trial[k].requiredPasses)?', clearing the target in both samples.':'.'}</p>
    <details><summary>Compare the gates and nearby bands</summary>
      <div className="li-scroll" role="region" aria-label="Joint results by band width" tabIndex={0}><table>
        <thead><tr><th scope="col">Rule</th><th scope="col">Confirmation band</th>{batches.map(k=><th key={k} scope="col">{batchName[k]} joint</th>)}</tr></thead>
        <tbody>{methods.map(m=><tr key={m}><th scope="row">{methodLabels[m]}</th><td>{range(trial,m)}</td>{batches.map(k=><td key={k}>{pct(trial[k].rules[m].gates.joint.rate)}</td>)}</tr>)}</tbody>
      </table></div>
      <div className="li-scroll" role="region" aria-label="Conditions passed on each simulation sample" tabIndex={0}><table>
        <thead><tr><th scope="col">Primary check</th>{batches.map(k=><th key={k} scope="col">{batchName[k]}</th>)}</tr></thead>
        <tbody>{([
          ['2001 lead',(b:BandBatch)=>b.rules.primary.gates.lead],['False-alarm limits',(b:BandBatch)=>b.rules.primary.gates.quiet],
          ['Lead and false-alarm limits',(b:BandBatch)=>b.rules.primary.gates.ceiling],['Probability conditions',(b:BandBatch)=>b.scoreOnly],
          ['All conditions',(b:BandBatch)=>b.rules.primary.gates.joint],['Also remove May 2006 from training',(b:BandBatch)=>b.rules.primary.gates.refitJoint],
        ] as const).map(([label,read])=><tr key={label}><th scope="row">{label}</th>{batches.map(k=><td key={k}>{pct(read(trial[k]).rate)}</td>)}</tr>)}</tbody>
      </table></div>
      <p className="li-note">Full and recent Brier must improve against both the hard screen and the original probability on the same path, while also meeting the original observed-yield score ceilings. Earlier Brier must hold against the original probability, and against both comparators after excluding May 2006. False-alarm counts must meet the observed and same-path 30% limits. Both batches use the same historical recession outcomes.</p>
    </details>
  </section>;
}

type RankMetric=Extract<keyof BandMonthCounts,'unexpectedAlerts'|'baseAlerts'|'quietCapRescues'|'jointRescues'|'actionableRescues'|'removed'>;
const metrics:Record<RankMetric,{name:string;description:string}>={
  unexpectedAlerts:{name:'New warnings under simulated yields',description:'Counts a false warning on a simulated path when that same month had no warning on observed yields.'},
  baseAlerts:{name:'All simulated false warnings',description:'Counts all paths with a warning before the signal check. Months that already warned on observed yields can rank first.'},
  actionableRescues:{name:'False-alarm limits restored by an actual veto',description:'Counts paths where the primary check withholds this month’s warning and withholding that month alone is enough to meet both false-alarm limits. A path may appear in several months.'},
  quietCapRescues:{name:'False-alarm limits restored',description:'Counts paths that fail the original false-alarm limits but would pass them if this single month’s warning were withheld.'},
  jointRescues:{name:'Joint passes restored by one month',description:'Counts paths that would pass all conditions if this single month’s existing warning were withheld. Several months can be pivotal on the same path.'},
  removed:{name:'Warnings withheld by the signal check',description:'Counts paths on which the primary band and the economic confirmation test actually suppressed this month’s warning.'},
};
function MonthEvidence({trial}:{trial:BandConfirmationTrial}) {
  const [metric,setMetric]=useState<RankMetric>('unexpectedAlerts');
  const [seed,setSeed]=useState<BandSeed>('primary');
  const [recent,setRecent]=useState(false);
  const [pick,setPick]=useState('');
  const [all,setAll]=useState(false);
  const rank=trial.months.filter(r=>!r.target && (!recent||r.recent) && (r.primary[metric]>0||r.replication[metric]>0))
    .sort((a,b)=>b[seed][metric]-a[seed][metric]||a.date.localeCompare(b.date));
  const shown=all?rank:rank.slice(0,6);
  const row=shown.find(m=>m.date===pick)??shown[0];
  return <section className="li-section"><h2>Which months drive the false alarms?</h2>
    <p>Every month here was followed by twelve months without a recession onset. The rankings compare the same forecast month across both simulations.</p>
    <div className="bc-controls">
      <label className="li-select">Rank months by<select value={metric} onChange={e=>{setMetric(e.target.value as RankMetric);setAll(false);setPick('');}}>{(Object.keys(metrics) as RankMetric[]).map(m=><option value={m} key={m}>{metrics[m].name}</option>)}</select></label>
      <label className="li-select">Order by sample<select value={seed} onChange={e=>{setSeed(e.target.value as BandSeed);setPick('');}}>{batches.map(k=><option value={k} key={k}>{batchName[k]}</option>)}</select></label>
      <label className="li-select">Issue window<select value={recent?'recent':'all'} onChange={e=>{setRecent(e.target.value==='recent');setAll(false);setPick('');}}><option value="all">Full sample</option><option value="recent">Recent 10 years</option></select></label>
    </div>
    <p className="li-note">{metrics[metric].description}</p>
    {row ? <>
      <div className="li-scroll" role="region" aria-label="Ranked quiet issue months" tabIndex={0}><table className="bc-ranks">
        <thead><tr><th scope="col">Forecast month</th><th scope="col">Issued risk</th>{batches.map(k=><th key={k} scope="col">{batchName[k]}<small>{num(trial[k].n)} paths</small></th>)}</tr></thead>
        <tbody>{shown.map(r=><tr key={r.date} className={r.date===row.date?'bc-selected':''}>
          <th scope="row"><button className="bc-rank-button" type="button" aria-pressed={r.date===row.date} onClick={()=>setPick(r.date)}>{month(r.date)}</button></th>
          <td>{r.probability===null?'Unavailable':pct(r.probability)}</td>{batches.map(k=><td key={k}>{share(r[k][metric],trial[k].n)}<small>{num(r[k][metric])} paths</small></td>)}
        </tr>)}</tbody>
      </table></div>
      {rank.length>6 && <button className="text-link" type="button" aria-expanded={all} onClick={()=>setAll(!all)}>{all?'Show first six':'Show all '+num(rank.length)+' months'}</button>}
      <MonthDetail row={row} trial={trial} seed={seed}/>
    </>:<p>No quiet issue in this window contributes a path to the selected count.</p>}
    {trial.primary.concentration && trial.replication.concentration && <p>When the signal check is switched off in each batch’s two most frequent unexpected-warning months, the joint pass rate is <strong>{pct(trial.primary.concentration.excludingTopTwo.rate)}</strong> in the primary sample ({trial.primary.concentration.dates.map(month).join(', ')}) and <strong>{pct(trial.replication.concentration.excludingTopTwo.rate)}</strong> in the second ({trial.replication.concentration.dates.map(month).join(', ')}). These dates are ranked after observing the outcomes and serve only to measure how much the result depends on them.</p>}
  </section>;
}
function MonthDetail({row,trial,seed}:{row:BandMonth;trial:BandConfirmationTrial;seed:BandSeed}) {
  const v=row[seed];
  const signal=(flag:boolean|null)=>flag===null?'unavailable':flag?'worsening':'steady or improving';
  return <div className="bc-inspect" aria-live="polite"><h3>{month(row.date)}</h3>
    <p>On observed yields, the existing warning was <strong>{yes(row.baseAlert).toLowerCase()}</strong> and the checked warning was <strong>{yes(row.primaryAlert).toLowerCase()}</strong>. With {month(row.featureDate)} data, claims were {signal(row.claimsRising)}, credit was {signal(row.creditTightening)} and permits were {signal(row.permitsSlowing)}.</p>
    <p className="li-note">{batchName[seed]} · {num(v.baseAlerts)} warnings before confirmation, {num(v.removed)} withheld and {num(v.primaryAlerts)} retained across {num(trial[seed].n)} paths. Withholding this month alone would restore the full and recent false-alarm limits on {num(v.quietCapRescues)} previously failing paths. The signal check actually withholds it on {num(v.actionableRescues)} of those paths.</p>
  </div>;
}

function Accuracy({trial}:{trial:BandConfirmationTrial}) {
  const windows=Object.keys(periodNames) as SpellWindow[];
  const early=trial.observed.earlierWithoutMay2006;
  const earlierChange=early.probabilityBrier-early.hardBrier;
  const removedQuiet=trial.months.filter(r=>r.target===0 && r.primaryVeto);
  return <section className="li-section"><h2>Probability accuracy and observed false alarms</h2>
    <p>Confirmation changes the alert decision. Each forecast retains the probability from the rolling permit rule that requires two informative prior contractions. Lower Brier scores indicate smaller probability errors.</p>
    <div className="li-scroll" role="region" aria-label="Observed Brier errors and false alarms" tabIndex={0}><table className="bc-scores">
      <thead><tr><th scope="col">Scoring window</th><th scope="col">Hard-screen Brier</th><th scope="col">Two-spell Brier</th><th scope="col">30% false alarms</th><th scope="col">Prior warnings · false</th><th scope="col">Checked warnings · false</th></tr></thead>
      <tbody>{windows.map(k=>{
        const w=trial.observed[k];
        return <tr key={k}><th scope="row">{periodNames[k]}<small>{num(w.n)} forecast months</small></th><td>{score(w.hardBrier)}</td><td>{score(w.probabilityBrier)}</td><td>{w.levelQuiet}</td><td>{w.baseQuiet}</td><td>{w.primaryQuiet}</td></tr>;
      })}</tbody>
    </table></div>
    {removedQuiet.length>0 && <p>On observed yields the check withheld false warnings in <strong>{num(removedQuiet.length)} months</strong>{removedQuiet.length<=8?' ('+listMonths(removedQuiet)+')':''}.</p>}
    <p>Excluding May 2006 from the earlier scoring window leaves the two-spell Brier {Math.abs(earlierChange)<1e-12?'equal to':earlierChange<0?'below':'above'} the hard screen’s score.</p>
    <details><summary>Also exclude May 2006 from training</summary>
      <p>This sensitivity selects each contraction’s discount again after deleting May 2006 from the training history. The earlier row also excludes that month from scoring.</p>
      <div className="li-scroll" role="region" aria-label="Forecast sensitivity to omitting May 2006 from training" tabIndex={0}><table><thead><tr><th scope="col">Window</th><th scope="col">Hard screen</th><th scope="col">Re-selected discount</th></tr></thead>
      <tbody>{(['all','rolling120','earlierWithoutMay2006'] as const).map(k=><tr key={k}><th scope="row">{periodNames[k]}</th><td>{score(trial.observed[k].hardBrier)}</td><td>{score(trial.observed[k].refitBrier)}</td></tr>)}</tbody></table></div>
      <p className="li-note">The same near-30% confirmation rule with this refitted probability passes the joint test on {num(trial.primary.rules.primary.gates.refitJoint.passed)} primary and {num(trial.replication.rules.primary.gates.refitJoint.passed)} second-seed paths.</p>
    </details>
  </section>;
}

function LeadEvidence({trial}:{trial:BandConfirmationTrial}) {
  const [seed,setSeed]=useState<BandSeed>('primary');
  const lost=trial.months.filter(m=>m.target===1 && m.primaryVeto);
  const b=trial[seed],caseRow=trial.months.find(m=>m.date==='2000-05-01');
  return <section className="li-section"><h2>Warnings before each recession</h2>
    <p>Observed lead is the number of months between the first qualifying warning and recession onset within the twelve-month forecast window. The path counts compare first warnings under the primary check with those under the existing warning.</p>
    {caseRow && <p>In <strong>May 2000</strong>, issued risk was {caseRow.probability===null?'unavailable':pct(caseRow.probability)}. The existing warning was {yes(caseRow.baseAlert).toLowerCase()} and the checked warning was {yes(caseRow.primaryAlert).toLowerCase()}.</p>}
    <div className="li-controls bc-controls" role="group" aria-label="Simulation sample for recession warning timing">{batches.map(k=><button type="button" key={k} aria-pressed={seed===k} onClick={()=>setSeed(k)}>{batchName[k]}</button>)}</div>
    <div className="li-scroll" role="region" aria-label="Recession warning timing" tabIndex={0}><table className="bc-scores">
      <thead><tr><th scope="col">Recession onset</th><th scope="col">30% lead</th><th scope="col">Prior lead</th><th scope="col">Checked lead</th><th scope="col">Later on simulated paths</th><th scope="col">Misses, prior / checked</th></tr></thead>
      <tbody>{trial.episodes.map(e=>{
        const d=b.rules.primary.episodes.find(x=>x.onsetDate===e.onsetDate);
        return <tr key={e.onsetDate}><th scope="row">{month(e.onsetDate)}{e.coverage==='partial' && <small>Partial window</small>}</th><td>{lead(e.levelLead)}</td><td>{lead(e.baseLead)}</td><td>{lead(e.primaryLead)}</td><td>{d?num(d.later):'—'}</td><td>{d?num(d.baseMisses)+' / '+num(d.misses):'—'}</td></tr>;
      })}</tbody>
    </table></div>
    <p className="li-note">One recession can account for several positive forecast months. Across the full sample, {trial.observed.all.primaryHits} of {trial.observed.all.positiveN} pre-onset months warn after confirmation, compared with {trial.observed.all.baseHits} before it.{lost.length>0 && lost.length<=8?' The check withheld the pre-onset warning'+(lost.length===1?'':'s')+' issued in '+listMonths(lost)+'.':''}</p>
  </section>;
}

export default function BandConfirmation({trial}:{trial?:BandConfirmationTrial}) {
  const title='Confirming recession alerts near 30%';
  if (!trial) return <article className="li-research bc-study"><h1>{title}</h1><p>The alert confirmation test is awaiting a completed research build.</p></article>;
  const latest=trial.latest;
  return <article className="li-research bc-study">
    <header className="li-title"><div><h1>{title}</h1><p>When issued risk is at least {Math.round(100*(trial.spec.rules.primary.low??trial.spec.threshold))}% and below {Math.round(100*(trial.spec.rules.primary.high??trial.spec.threshold))}%, an existing alert requires at least two of three signals to worsen. The check uses jobless claims, credit conditions and building permits.</p></div>
      <a className="li-download" href="/api/download?file=bandconfirm"><Download size={16} aria-hidden="true"/>Monthly evidence</a>
    </header>
    <JointResults trial={trial}/><MonthEvidence trial={trial}/><LeadEvidence trial={trial}/><Accuracy trial={trial}/>
    <section className="li-section"><h2>How the confirmation works</h2>
      <p>Each yield path starts with the existing majority-confirmed warning. The primary rule checks whether the issued two-spell probability falls inside the band, including its lower edge. Inside the band it requires all three economic readings to be available and at least two to worsen. Outside the band the existing decision carries through, including pace warnings below 30%.</p>
      <p>The three votes are a rise in twelve-month initial-claims growth, a rise in the Chicago Fed credit subindex and a fall in six-month permit growth. Each is measured against its reading three months earlier. Inputs are lagged two months from the forecast issue date. A quiet month is one with no recession onset over the next twelve months.</p>
      <p className="li-note">The simulation varies yields while reusing historical economic readings and recession outcomes. These are sensitivity tests on overlapping forecasts from a small number of business cycles. Historical macroeconomic data can be revised. Input series are available from FRED. <a className="bc-source" href="https://fred.stlouisfed.org/series/ICSA">Initial claims</a> · <a className="bc-source" href="https://fred.stlouisfed.org/series/NFCICREDIT">Credit conditions</a> · <a className="bc-source" href="https://fred.stlouisfed.org/series/PERMIT">Building permits</a></p>
      {latest.probability!==null && <p>For <strong>{month(latest.issueDate)}</strong>, expansion-conditional recession risk is <strong>{pct(latest.probability)}</strong>. The existing warning is {yes(latest.baseAlert).toLowerCase()} and the checked warning is {yes(latest.primaryAlert).toLowerCase()}.</p>}
      <nav className="bc-downloads" aria-label="Band confirmation evidence"><a className="li-download" href="#multispell">Permit discount after omitting May 2006</a><a className="li-download" href="/api/download?file=bandconfirmdraws">Paired simulation paths</a><a className="li-download" href="#spellwalk">Rolling permit test</a><a className="li-download" href="#majority">Majority warning</a></nav>
    </section>
  </article>;
}
