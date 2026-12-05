'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {OneSideHealthTrial, OneSideMonth} from '../lib/one-side-health-types';
import {ObservedResults, YieldPaths} from './multi-donor-health';
import './one-side-health.css';

const groups = [
  {id:'employmentOnly',label:'Only employment healthy'},
  {id:'creditOnly',label:'Only credit healthy'},
] as const;
const monthFormat = new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const dayFormat = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
const numberFormat = new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const month = (value:string) => monthFormat.format(new Date(value));
const day = (value:string) => dayFormat.format(new Date(value));
const pct = (value:number) => numberFormat.format(value*100)+'%';
const rank = (value:number|null) => value===null?'Unavailable':(100*value).toFixed(1);
const risk = (value:number|null) => value===null?'Unavailable':pct(value);
const contractions = (rows:OneSideMonth[]) => new Set(rows.map(r=>r.spellStart)).size;
const isSingle = (r:OneSideMonth) => r.healthGroup==='employmentOnly' || r.healthGroup==='creditOnly';

function CohortRates({trial,rows}:{trial:OneSideHealthTrial;rows:OneSideMonth[]}) {
  const [recent,setRecent] = useState(false);
  const sample = recent?rows.filter(r=>r.recent):rows;
  const display = groups.map(g=>{
    const cases=sample.filter(r=>r.healthGroup===g.id);
    const positive=cases.filter(r=>r.target===1);
    const episodes=trial.episodes.filter(e=>positive.some(r=>r.windowStart<=e.onsetDate && e.onsetDate<=r.windowEnd));
    return {...g,cases,positive,episodes,rate:cases.length?positive.length/cases.length:null};
  });
  return <section className="li-section os-rates" aria-labelledby="os-rates-title">
    <h2 id="os-rates-title">How often did a recession follow?</h2>
    <p>Each forecast starts in an expansion during a building-permit contraction. A signal counts as healthy in the lowest {pct(trial.spec.percentileCutoff)} of its own history. The outcome is a recession starting within the following 12 months.</p>
    <fieldset className="mdh-switch"><legend>Scoring period</legend>
      {[false,true].map(value=><label key={String(value)}><input name="os-period" type="radio" checked={recent===value} onChange={()=>setRecent(value)}/><span>{value?'Recent ten years':'Full sample'}</span></label>)}
    </fieldset>
    <div className="os-cohorts" aria-live="polite" aria-atomic="true">
      {display.map(g=><figure key={g.id}>
        <figcaption>{g.label}</figcaption>
        <strong className="os-rate">{risk(g.rate)}</strong>
        <p>{g.positive.length} of {g.cases.length} forecast months preceded a recession. These forecasts span {contractions(g.cases)} permit {contractions(g.cases)===1?'contraction':'contractions'}.</p>
        <div className="os-sequence" aria-hidden="true">{g.cases.map(r=><i key={r.date} className={r.target?'os-onset':''}/>)}</div>
      </figure>)}
    </div>
    <p className="os-legend"><span><i className="os-onset"/>Recession followed</span><span><i/>Expansion continued</span><span>One mark per forecast, in date order</span></p>
    <p className="li-note">Adjacent forecasts share much of their twelve-month window. {display[0].positive.length+display[1].positive.length>0
      ? display.map(g=>g.positive.length ? g.positive.length+' positive '+(g.positive.length===1?'month':'months')+' in the '+(g.id==='employmentOnly'?'employment-only':'credit-only')+' group referred to '+new Intl.ListFormat('en-US').format(g.episodes.map(e=>month(e.onsetDate)))+'.' : '').filter(Boolean).join(' ')
      : 'Neither group recorded a recession onset in the selected period.'}</p>
  </section>;
}

function Filters({trial}:{trial:OneSideHealthTrial}) {
  const {groups:stats}=trial.diagnosis;
  const recent=trial.months.filter(r=>r.recent && !r.excluded && r.spellStart && isSingle(r));
  const otherRose=recent.filter(r=>r.otherDirection===1).length;
  const recentChanges=recent.filter(r=>r.oneSideApplied).length;
  return <section className="li-section" aria-labelledby="os-filters-title">
    <h2 id="os-filters-title">Which months earned the discount?</h2>
    <p>For a month with one healthy signal, the other indicator must be flat or falling over three months. Its two readings use the same series and the same forecast-date information. A missing comparison withholds the discount.</p>
    <div className="li-scroll os-filters" role="region" aria-label="Forecasts remaining after each requirement" tabIndex={0}>
      <table><thead><tr><th scope="col">Successive requirements</th><th scope="col">Employment only</th><th scope="col">Credit only</th></tr></thead>
        <tbody>{([['n','Exactly one healthy signal'],['nonWorsening','Other indicator flat or falling'],['eligible','All three changes known, at most one worsening'],['supported','Historical contraction support'],['changed','Forecast actually reduced']] as const).map(([key,label])=>
          <tr key={key}><th scope="row">{label}</th>{groups.map(g=><td key={g.id}>{stats[g.id][key]}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
    {recent.length>0 && <p><strong>Recent decade.</strong> {otherRose===recent.length
      ? <>The other indicator rose in all {recent.length} single-healthy months, so none passed the first confirmation step.</>
      : <>The other indicator rose in {otherRose} of {recent.length} single-healthy months. The rule reduced {recentChanges} recent forecasts.</>}</p>}
    <details><summary>Discount size, historical support and signal timing</summary>
      <p>A qualifying month gets {pct(trial.spec.oneSideWeight)} of the existing small discount. The resulting cap is {(100*trial.spec.maximumSingleRelativeCut*trial.spec.oneSideWeight).toLocaleString('en-US',{maximumFractionDigits:3})}% of the raw probability, before reductions for a deeper permit decline or risk below {pct(trial.spec.upper)}. The risk only falls if this calculation produces a lower forecast than the existing rule.</p>
      <p>A single completed, informative permit contraction supplies a reference. With two or more, over half must favor a positive discount. Each contraction can vote only after its recession outcomes are known. The zero-change cutoff, three-month interval and half-sized discount were fixed before this comparison.</p>
      <p>Both health ranks and the other indicator’s three-month direction use archived releases for inputs lagged by two months. The separate three-signal count, permit growth and underlying recession model retain their historical revised inputs.</p>
    </details>
  </section>;
}

function auditReason(r:OneSideMonth) {
  if (r.oneSideApplied) return 'Forecast reduced';
  if (r.otherNonWorsening===null) return 'The other indicator lacks a dated comparison';
  if (!r.otherNonWorsening) return 'The other indicator rose';
  if (!r.oneSideEligible) return r.observedSignals<3?'A direction signal is missing':'At least two signals worsened';
  if (!r.oneSideSupported) return r.informativeSpells===0?'No informative past contraction was available':'Prior contractions lacked a majority for a discount';
  return 'The existing forecast was already as low or lower';
}

function indicator(r:OneSideMonth) {
  if (r.otherSide==='credit') return r.creditRankSource==='native'?'Chicago Fed credit subindex':'Baa–Aaa corporate yield spread';
  return r.claimsRankSource==='native'?'Growth in initial jobless claims':'Unemployment rate';
}

function MonthAudit({rows}:{rows:OneSideMonth[]}) {
  const singles=rows.filter(isSingle);
  const changed=singles.filter(r=>r.oneSideApplied);
  const [scope,setScope]=useState<'changed'|'employmentOnly'|'creditOnly'>(changed.length?'changed':'employmentOnly');
  const [date,setDate]=useState('');
  const cases=scope==='changed'?changed:singles.filter(r=>r.healthGroup===scope);
  const selected=cases.find(r=>r.date===date)??cases[0];
  const scored=changed.filter(r=>r.target===1).length;
  return <section className="li-section os-audit" aria-labelledby="os-audit-title">
    <h2 id="os-audit-title">Monthly forecast audit</h2>
    <p>{changed.length} retained {changed.length===1?'forecast was':'forecasts were'} lower under the extra discount. {changed.length>0 && <>A recession followed {scored} of those {changed.length} forecasts. {changed.filter(r=>r.recent).length} fell in the recent decade. </>}</p>
    <fieldset className="mdh-switch"><legend>Inspect forecasts</legend>
      {([{id:'changed',label:'Reduced forecasts'},...groups] as const).map(g=><label key={g.id}><input type="radio" name="os-cases" checked={scope===g.id} onChange={()=>{setScope(g.id);setDate('');}}/><span>{g.label}</span></label>)}
    </fieldset>
    {selected ? <>
      <div className="os-picker"><label htmlFor="os-month">Forecast month</label><select id="os-month" value={selected.date} onChange={e=>setDate(e.target.value)}>{cases.map(r=><option key={r.date} value={r.date}>{month(r.date)}</option>)}</select></div>
      <div className="os-reading" aria-live="polite" aria-atomic="true">
        <h3>{month(selected.date)} · {auditReason(selected)}</h3>
        <dl className="os-prices">
          <div><dt>Prior rule</dt><dd>{risk(selected.priorProbability)}</dd></div>
          <div><dt>With single-signal discount</dt><dd>{risk(selected.probability)}</dd></div>
        </dl>
        <p>Employment was at percentile {rank(selected.effectiveClaimsRank)} and credit at percentile {rank(selected.effectiveCreditRank)}. {selected.otherDirection===null ? 'A dated three-month comparison for the other indicator was unavailable.' : <>{indicator(selected)} {selected.otherDirection===0?'held steady':selected.otherDirection===1?'rose':'fell'}{selected.otherDirectionComparisonDate && selected.otherDirectionFeatureDate && <> from {month(selected.otherDirectionComparisonDate)} to {month(selected.otherDirectionFeatureDate)}</>}. {selected.otherDirectionVintage && <>The {selected.otherDirectionSource==='FRASER H.15'?'H.15 release was dated':'ALFRED vintage was'} {day(selected.otherDirectionVintage)}.</>}</>}</p>
        <p>{selected.votes} of {selected.observedSignals} observed signals worsened. {selected.positiveDonors} of {selected.informativeSpells} informative past contractions favored a discount. {selected.target?'A recession began':'Expansion continued'} during {month(selected.windowStart)} – {month(selected.windowEnd)}.</p>
      </div>
    </> : <p className="li-note" role="status">No retained forecast in this group.</p>}
  </section>;
}

function scoreFinding(t:OneSideHealthTrial) {
  const describe=(s:typeof t.observed.all) => s.probabilityBrier===null || s.hardBrier===null?'is unavailable':
    s.probabilityBrier<s.hardBrier?'falls':s.probabilityBrier>s.hardBrier?'rises':'is unchanged';
  return 'Compared with the hard screen, full-sample Brier '+describe(t.observed.all)+' and recent-decade Brier '+describe(t.observed.rolling120)+'.';
}

export default function OneSideHealth({trial}:{trial?:OneSideHealthTrial}) {
  const title='Recession risk with one healthy signal';
  if (!trial) return <article className="li-research ms-study mdh-study os-study"><h1>{title}</h1><p>Waiting for the completed research build.</p></article>;
  const retained=trial.months.filter(r=>!r.excluded && r.spellStart!==null);
  return <article className="li-research ms-study mdh-study os-study">
    <header className="li-title"><div><h1>{title}</h1><p>Can stable credit confirm a healthy labor market, or stable employment confirm healthy credit, strongly enough to lower the next year’s recession probability?</p></div>
      <a className="li-download" href="/api/download?file=onesidehealth"><Download size={16} aria-hidden="true"/>Monthly forecasts</a></header>
    <CohortRates trial={trial} rows={retained}/>
    <Filters trial={trial}/>
    <MonthAudit rows={retained}/>
    <ObservedResults trial={trial} priorLabel="Both signals healthy" candidateLabel="One signal can qualify" finding={scoreFinding(trial)}/>
    <YieldPaths trial={trial} download="onesidehealthdraws" finding={
      trial.primary.gates.recentBetter.passed===0 && trial.replication.gates.recentBetter.passed===0
        ? 'Neither batch produced a strictly lower recent-decade Brier score. Every joint pass requires that improvement on the same yield path.' : undefined
    }/>
    <section className="li-section"><h2>Forecast scope and latest reading</h2>
      <p>The discount fit and rank reference history omit {month(trial.spec.omittedIssue)}. Training and the main scorecard both exclude the permit contractions beginning {new Intl.ListFormat('en-US').format(trial.spec.heldOutStarts.map(month))}.</p>
      <p>For {month(trial.latest.issueDate)}, the experimental probability of entering recession within twelve months, conditional on starting in expansion, is <strong>{risk(trial.latest.probability)}</strong>. The hard screen gives {risk(trial.latest.hardProbability)}. The homepage continues to publish the established model.</p>
      <nav className="ms-links" aria-label="Research sources"><a className="li-download" href="#proxyhealth">Historical signal sources</a><a className="li-download" href="https://fred.stlouisfed.org/series/USREC" target="_blank" rel="noreferrer">Recession dates</a></nav>
    </section>
  </article>;
}
