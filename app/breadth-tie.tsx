'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {BreadthSeries,BreadthSignal,BreadthTieMonth,BreadthTieTrial} from '../lib/breadth-tie-types';
import {ObservedResults,YieldPaths} from './multi-donor-health';
import './breadth-tie.css';

const signals: {key:BreadthSignal;name:string;archived:'claimsDelta'|'creditDelta'|'permitsDelta';series:BreadthSeries[]}[] = [
  {key:'breadthJobs',name:'Employment',archived:'claimsDelta',series:['ICSA','UNRATE']},
  {key:'breadthCredit',name:'Credit',archived:'creditDelta',series:['NFCICREDIT','BAA-AAA']},
  {key:'breadthPermits',name:'Building permits',archived:'permitsDelta',series:['PERMIT']},
];
const seriesNames: Record<BreadthSeries,string> = {
  ICSA:'Jobless claims growth',UNRATE:'Unemployment rate',NFCICREDIT:'NFCI credit subindex',
  'BAA-AAA':'Baa–Aaa yield spread',PERMIT:'Six-month permit growth',
};
const units=(series:BreadthSeries)=>series==='NFCICREDIT'?'index pts':'pp';
const num=(v:number|null,places=3,signed=false)=>v===null?'—':(signed && v>0?'+':'')+v.toFixed(places);
const pct=(v:number|null,places=2)=>v===null?'—':(v*100).toFixed(places)+'%';
const dateFormat=new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const month=(date:string)=>dateFormat.format(new Date(date));
const listFormat=new Intl.ListFormat('en-US');
function median(values:number[]) {
  if (!values.length) return null;
  const sorted=[...values].sort((a,b)=>a-b), half=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[half]:(sorted[half-1]+sorted[half])/2;
}

type Cohorts={focus:BreadthTieMonth[];matched:BreadthTieMonth[];broad:BreadthTieMonth[]};
const groupNames={focus:'Five focus months',matched:'Matched pre-onset',broad:'All pre-onset with multiple signals'};
function makeCohorts(trial:BreadthTieTrial):Cohorts {
  const select=(dates:string[])=>{
    const requested=new Set(dates);
    return trial.months.filter(r=>requested.has(r.date));
  };
  return {focus:select(trial.diagnosis.focusDates),matched:select(trial.diagnosis.matchedPreOnsetDates),broad:select(trial.diagnosis.preOnsetDates)};
}

function CohortTable({cohorts}:{cohorts:Cohorts}) {
  const [scope,setScope]=useState<'matched'|'broad'>('broad');
  const a=cohorts.focus,b=cohorts[scope];
  function normalized(rows:BreadthTieMonth[],key:BreadthSignal) {
    const available=rows.flatMap(r=>r[`${key}Z`]===null?[]:[r[`${key}Z`]!]), rises=available.filter(v=>v>0);
    return <><b>{num(median(rises))}{rises.length>0 && ' SD'}</b><small>{rises.length} rose / {available.length} measured</small></>;
  }
  function summary(rows:BreadthTieMonth[],key:BreadthSignal,id:BreadthSeries){
    const measurable=rows.filter(r=>r[`${key}Series`]===id && r[`${key}Z`]!==null);
    const rises=measurable.filter(r=>r[`${key}Z`]!>0);
    if (!rises.length) return <><b>—</b><small>0 rises / {measurable.length} measured</small></>;
    return <><b>{num(median(rises.map(r=>r[`${key}Z`]!)))} SD</b><small>{num(median(rises.map(r=>r[`${key}Change`]!)),3,true)} {units(id)} · {rises.length}/{measurable.length} rose</small></>;
  }
  return <section className="li-section" aria-labelledby="bt-compare"><h2 id="bt-compare">How large were the moves before recessions?</h2>
    <p>Compare the median worsening three-month move for each series. Standardizing before taking the median lets each signal keep its own historical scale. Counts show how many measured readings worsened.</p>
    <fieldset className="mdh-switch bt-switch"><legend>Recession comparison</legend>
      {(['broad','matched'] as const).map(key=><label key={key}><input type="radio" name="bt-comparison" checked={scope===key} onChange={()=>setScope(key)}/><span>{key==='matched'?'Matched months':'Broader sample'} ({cohorts[key].length})</span></label>)}
    </fieldset>
    <p className="li-note">{scope==='matched'?'Matched months had contracting permits, raw risk below 30%, exactly one healthy indicator and at least two worsening archived signals.':'The broader sample includes every retained pre-onset month with at least two worsening archived signals.'} A recession began within a year of each comparison forecast. Overlapping forecast windows can share an onset.</p>
    <div className="li-scroll bt-compare" role="region" aria-label="Median standardized deterioration" tabIndex={0}><table><thead><tr><th scope="col">Signal</th><th scope="col">Focus months</th><th scope="col">Pre-onset months</th></tr></thead><tbody>
      {signals.map(({key,name})=><tr key={key}><th scope="row">{name}</th><td>{normalized(a,key)}</td><td>{normalized(b,key)}</td></tr>)}
    </tbody></table></div>
    <details><summary>Changes in original units by series</summary>
    <div className="li-scroll bt-compare" role="region" aria-label="Magnitude comparison by issue-vintage series" tabIndex={0}><table><thead><tr><th scope="col">Issue-vintage series</th><th scope="col">Sep 2021 – Jan 2022<small>{a.length} months</small></th><th scope="col">Pre-onset<small>{b.length} months</small></th></tr></thead>
      <tbody>{signals.flatMap(({key,series})=>series.map(id=><tr key={id}><th scope="row">{seriesNames[id]}<small>{id}</small></th><td>{summary(a,key,id)}</td><td>{summary(b,key,id)}</td></tr>))}</tbody></table></div></details>
    {scope==='matched' && b.length===1 && <p><strong>{month(b[0].date)} is the only matched pre-onset month.</strong> {signals.map(s=>s.name+' '+num(b[0][`${s.key}Z`],3,true)+' SD').join(' · ')}. One forecast supplies this comparison.</p>}
    <p className="li-note">Full three-signal coverage was available in {a.filter(r=>r.tieVintageWorsening!==null).length} of {a.length} focus months and {b.filter(r=>r.tieVintageWorsening!==null).length} of {b.length} comparison months. Earlier forecasts can use unemployment in place of claims and the Baa–Aaa spread in place of the credit subindex. Each series uses its own historical scale. Percentage-point changes are marked “pp”.</p>
  </section>;
}

function decision(row:BreadthTieMonth,limit:number) {
  if(row.tieApplied) return 'The split vote earned a smaller forecast.';
  const reasons=[];
  if (!row.spellStart || row.permitGrowth6===null || row.permitGrowth6>=0) reasons.push('permits were outside a contraction');
  if (row.healthGroup!=='employmentOnly' && row.healthGroup!=='creditOnly') reasons.push('the one-healthy-indicator condition failed');
  if (row.belowRawWarning!==true) reasons.push('raw risk reached the warning line');
  if (row.observedSignals!==3 || row.votes<2) reasons.push('archived signal breadth was insufficient');
  if (row.tieVintageWorsening===null) reasons.push('the three release-based scales were incomplete');
  else {
    if (row.tieVintageWorsening<2) reasons.push('fewer than two release-based signals worsened');
    if (row.tiePeakZ!==null && row.tiePeakZ>limit) reasons.push('a release-based move exceeded '+limit+' SD');
  }
  if (!row.tieBallot) reasons.push('the historical votes did not tie');
  return reasons.length?'No additional discount. '+reasons.join(', ').replace(/^./,s=>s.toUpperCase())+'.':'The earlier policy already gave an equal or lower probability.';
}

function IssueDetail({row,limit}:{row:BreadthTieMonth;limit:number}) {
  return <div className="bt-detail" aria-live="polite">
    <h3>{month(row.date)} forecast</h3>
    <p>{decision(row,limit)} The archived model recorded {row.votes} worsening signals. The release-based count is {row.tieVintageWorsening??'unavailable'}. Prior contractions voted {row.positiveDonors} for a discount and {row.informativeSpells-row.positiveDonors} for the hard screen.</p>
    <div className="li-scroll bt-release" role="region" aria-label="Issue-vintage magnitudes and archived changes" tabIndex={0}>
    <table><thead><tr><th scope="col">Signal &amp; release series</th><th scope="col">Archived change<small>Claims growth, NFCI, permits</small></th><th scope="col">As-of change</th><th scope="col">Prior SD</th><th scope="col">Change / SD</th><th scope="col">Vintage date<small>Usable past changes</small></th></tr></thead>
      <tbody>{signals.map(({key,name,archived,series})=>{
        const id=row[`${key}Series`], change=row[`${key}Change`],scale=row[`${key}Scale`],vintage=row[`${key}Vintage`];
        const old=row[archived], original=old!==null && archived==='permitsDelta'?-old:old;
        return <tr key={key}><th scope="row">{name}<small>{id?seriesNames[id]:'Release unavailable'}</small></th>
          <td>{num(original,3,true)}{original!==null && ' '+units(series[0])}</td>
          <td>{num(change,3,true)}{change!==null && id && ' '+units(id)}</td>
          <td>{num(scale,3)}{scale!==null && id && ' '+units(id)}</td><td>{num(row[`${key}Z`],3,true)}</td>
          <td>{vintage??'—'}<small>{row[`${key}ReferenceN`]} prior changes</small></td></tr>;
      })}</tbody></table>
    </div>
    <p className="li-note">Inputs through {month(row.featureDate)}. Raw recession risk {pct(row.rawProbability,3)}. Previous forecast {pct(row.priorProbability,5)}. Split-vote forecast {pct(row.probability,5)}. {row.target?'A recession began':'Expansion continued'} during {month(row.windowStart)} – {month(row.windowEnd)}.</p>
  </div>;
}

function IssueExplorer({trial,cohorts}:{trial:BreadthTieTrial;cohorts:Cohorts}) {
  const [group,setGroup]=useState<keyof Cohorts>('focus'),[date,setDate]=useState('');
  const rows=cohorts[group], selected=rows.find(r=>r.date===date)??rows[0], limit=trial.spec.mildThreshold;
  return <section className="li-section" aria-labelledby="bt-explorer">
    <h2 id="bt-explorer">Three signals at each forecast date</h2>
    <p>Figures are three-month changes divided by the volatility visible at the time. Positive numbers mean deterioration. For permits, a slowdown in growth is positive. Select a month for the raw moves, source dates and discount decision.</p>
    <fieldset className="mdh-switch bt-switch"><legend>Inspect months</legend>{(Object.keys(groupNames) as (keyof Cohorts)[]).map(k=><label key={k}><input type="radio" name="bt-study-months" checked={group===k} onChange={()=>setGroup(k)}/><span>{groupNames[k]} ({cohorts[k].length})</span></label>)}</fieldset>
    <div className="bt-key"><span><i className="bt-soft"/>0 to {limit} SD rise</span><span><i className="bt-large"/>Above {limit} SD</span><span>— Unavailable</span></div>
    {rows.length>0?<><div className="li-scroll bt-grid" role="region" aria-label="Standardized moves by month and signal" tabIndex={0}>
      <table><thead><tr><th scope="col">Issue month</th>{signals.map(s=><th key={s.key} scope="col">{s.name}</th>)}<th scope="col">Historical votes<small>Cut / hard screen</small></th></tr></thead><tbody>
        {rows.map(r=><tr key={r.date} className={selected===r?'bt-selected':undefined}><th scope="row"><button type="button" aria-pressed={selected===r} onClick={()=>setDate(r.date)}>{month(r.date)}</button></th>{signals.map(({key})=>{
          const z=r[`${key}Z`];return <td key={key}><span className={'bt-cell '+(z!==null && z>0?(z>limit?'bt-large':'bt-soft'):'')}>{num(z,3,true)}</span></td>;
        })}<td>{r.positiveDonors} / {r.informativeSpells-r.positiveDonors}</td></tr>)}
      </tbody></table></div><IssueDetail row={selected} limit={limit}/></>:<p>There are no scored months in this group.</p>}
  </section>;
}

export default function BreadthTie({trial}:{trial?:BreadthTieTrial}) {
  const title='Mild deterioration and a split vote';
  if (!trial) return <article className="li-research ms-study mdh-study bt-study"><h1>{title}</h1><p>Waiting for the completed research build.</p></article>;
  const cohorts=makeCohorts(trial), changed=trial.diagnosis.changedDates;
  const brierDirection=(p:number|null,h:number|null)=>p===null || h===null?'unavailable':p<h?'lower':p>h?'higher':'unchanged';
  const withBrier=(key:'all'|'rolling120')=>brierDirection(trial.observed[key].probabilityBrier,trial.observed[key].hardBrier);
  const recent=trial.diagnosis.recentConcentration;
  const focusCuts=cohorts.focus.filter(r=>r.tieApplied), overPermits=cohorts.focus.filter(r=>r.breadthPermitsZ!==null && r.breadthPermitsZ>trial.spec.mildThreshold);
  const jobsPeak=focusCuts.find(r=>r.breadthJobsSeries==='ICSA' && r.breadthJobsChange!==null && r.breadthJobsChange>0 && r.breadthJobsZ!==null);
  const spansPandemic=jobsPeak?.breadthJobsReferenceStart && jobsPeak.breadthJobsReferenceEnd &&
    jobsPeak.breadthJobsReferenceStart<='2020-03-01' && jobsPeak.breadthJobsReferenceEnd>='2020-06-01';
  const residual=trial.months.filter(r=>!r.excluded && r.recent && r.spellStart!==recent.spellStart);
  const noResidualWin=residual.length>0 && residual.every(r=>r.primaryPaths.changedVsHard===0 && r.replicationPaths.changedVsHard===0);
  const targetMet=[trial.primary,trial.replication].filter(b=>b.gates.joint.rate>=trial.spec.targetPassRate).length;
  return <article className="li-research ms-study mdh-study bt-study">
    <header className="li-title"><div><h1>{title}</h1><p>When several signals weaken together and past permit contractions split evenly, can a smaller discount improve the twelve-month recession forecast?</p></div><a className="li-download" href="/api/download?file=breadthtie"><Download size={16} aria-hidden="true"/>Monthly forecasts</a></header>
    <p className="bt-lead">The smaller discount applied in <strong>{focusCuts.length} of {cohorts.focus.length} focus months</strong>{focusCuts.length>0 && ' ('+listFormat.format(focusCuts.map(r=>month(r.date)))+')'}. {overPermits.length>0 && <>The slowdown in permits exceeded {trial.spec.mildThreshold} SD in {listFormat.format(overPermits.map(r=>month(r.date)))}.</>}</p>
    <IssueExplorer trial={trial} cohorts={cohorts}/>
    {jobsPeak && <p className="bt-scale-note">The scale matters for employment. Claims growth rose {num(jobsPeak.breadthJobsChange,2)} percentage points in the {month(jobsPeak.date)} reading. Its historical SD was {num(jobsPeak.breadthJobsScale,2)} percentage points, so that rise measured {num(jobsPeak.breadthJobsZ)} SD. The reference changes span {jobsPeak.breadthJobsReferenceStart && month(jobsPeak.breadthJobsReferenceStart)} – {jobsPeak.breadthJobsReferenceEnd && month(jobsPeak.breadthJobsReferenceEnd)}.{spansPandemic && ' This window includes the 2020 pandemic swings in claims. A larger historical SD makes a given increase look milder.'}</p>}
    <CohortTable cohorts={cohorts}/>
    <ObservedResults trial={trial} priorLabel="Previous gradual discount" candidateLabel="Split-vote rule" finding={'On the retained sample, full-sample Brier versus the hard screen is '+withBrier('all')+' and recent-decade Brier is '+withBrier('rolling120')+'.'}/>
    <p>The new condition changed {changed.length} retained forecasts{changed.length>0 && changed.length<=8 && ' ('+listFormat.format(changed.map(month))+')'}, including {cohorts.focus.filter(r=>r.tieApplied).length} of the five focus months.</p>
    {recent.spellStart && recent.withoutSpell && recent.spellStart!==trial.concentration.spellStart && <p>With the {month(recent.spellStart)} contraction removed from scoring, recent-decade Brier is {num(recent.withoutSpell.rolling120.probabilityBrier,10)} versus {num(recent.withoutSpell.rolling120.hardBrier,10)} for the hard screen.</p>}
    {recent.spellStart && recent.withoutSpell && noResidualWin && <p className="li-note">The recent-decade Brier gain comes entirely from the {month(recent.spellStart)} contraction.{trial.months.filter(r=>!r.excluded && r.tieApplied).every(r=>r.spellStart===recent.spellStart) && ' It contains every forecast changed by the split-vote rule.'} With that entire spell also omitted from scoring, the remaining {residual.length} recent probabilities equal the hard screen on every simulated path. Neither batch can pass the strict recent Brier condition under this extra omission.</p>}
    <YieldPaths trial={trial} download="breadthtiedraws" finding={targetMet+' of the two batches met the '+pct(trial.spec.targetPassRate)+' joint-pass target.'}/>
    <section className="li-section"><h2>What earns the smaller discount?</h2>
      <p>During a permit contraction, raw risk must be below {pct(trial.spec.rawRiskCeiling,0)} and exactly one of employment or credit must be healthy. Both the archived data and the release-based readings must show at least two of three signals worsening. Every release-based rise must be at most {trial.spec.mildThreshold} SD. All three signals need a measurable change and a positive scale.</p>
      <p>Each scale uses the latest {trial.spec.volatilityWindow} eligible earlier three-month changes visible by the forecast date. At least two prior contractions must have cast informative votes, split evenly between a discount and the hard screen. The new allowance is one eighth of the narrow permit pilot, half the previous mild allowance. It is scaled by the raw probability divided by {pct(trial.spec.upper,0)}, capped at one. Each simulated path recomputes its own vote and prices before checking warnings.</p>
      <p>The severity limit comes from the earlier study. The smaller discount was fixed before the replay. Discount training excludes {month(trial.spec.omittedIssue)}. Training and primary scoring exclude the complete contractions beginning {listFormat.format(trial.spec.heldOutStarts.map(month))}.</p>
      <a className="li-download" href="#mildtaper">Previous discount experiment</a>
    </section>
  </article>;
}
