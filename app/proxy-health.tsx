'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {ProxyHealthTrial, ProxyMonth} from '../lib/proxy-health-types';
import {ObservedResults, YieldPaths} from './multi-donor-health';
import './proxy-health.css';

const monthFormat = new Intl.DateTimeFormat('en-US',{year:'numeric',month:'short',timeZone:'UTC'});
const dateFormat = new Intl.DateTimeFormat('en-US',{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'});
const month = (d:string) => monthFormat.format(new Date(d));
const day = (d:string) => dateFormat.format(new Date(d));
const percent = new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:2});
const pct = (v:number|null) => v===null?'Unavailable':percent.format(v);
const rank = (v:number|null) => v===null?'Unavailable':(100*v).toFixed(1);
const count = (v:number) => v.toLocaleString('en-US');
const rows = [
  ['bothMissing','Both missing'],
  ['creditOnlyMissing','Only credit missing'],
  ['employmentOnlyMissing','Only employment missing'],
  ['complete','Both available'],
] as const;

function scoreFinding(trial:ProxyHealthTrial) {
  function direction(s:ProxyHealthTrial['observed']['all']) {
    if (s.probabilityBrier===null || s.hardBrier===null) return 'is unavailable';
    if (s.probabilityBrier<s.hardBrier) return 'is lower';
    if (s.probabilityBrier>s.hardBrier) return 'is higher';
    return 'is unchanged';
  }
  return 'Against the hard screen, full-sample Brier '+direction(trial.observed.all)+
    ' and recent-decade Brier '+direction(trial.observed.rolling120)+'.';
}

function Coverage({trial}:{trial:ProxyHealthTrial}) {
  const {native,effective,contraction} = trial.diagnosis;
  const incomplete = contraction-native.complete;
  const recent=trial.months.filter(r=>r.recent && !r.excluded);
  const completeRecent=recent.filter(r=>r.claimsRank!==null && r.creditRank!==null);
  const recentContractions=recent.filter(r=>r.spellStart!==null);
  const recentGaps=recentContractions.filter(r=>r.claimsRank===null || r.creditRank===null);
  const noRecentWins=trial.primary.gates.recentBetter.passed===0 && trial.replication.gates.recentBetter.passed===0;
  return <section className="li-section proxy-coverage" aria-labelledby="proxy-coverage-title">
    <h2 id="proxy-coverage-title">Where were the gaps?</h2>
    <p>Of the {count(contraction)} retained forecast months during permit contractions, <strong>{count(incomplete)}</strong> lacked at least one original percentile. {incomplete>0 && native.employmentOnlyMissing===0 ? <>Every one of those months lacked a credit rank, and {count(native.bothMissing)} also lacked an employment rank.</> : <>The employment rank was missing in {count(native.bothMissing+native.employmentOnlyMissing)} months and the credit rank in {count(native.bothMissing+native.creditOnlyMissing)}.</>}</p>
    <table className="proxy-coverage-table">
      <caption>Signal availability at the forecast date</caption>
      <thead><tr><th scope="col">Monthly coverage</th><th scope="col">Original signals</th><th scope="col">With substitutes</th></tr></thead>
      <tbody>{rows.map(([key,label])=><tr key={key} className={key==='complete'?'proxy-complete':undefined}><th scope="row">{label}</th>
        {[native,effective].map((group,j)=><td key={j}><span>{count(group[key])}</span>
          <div aria-hidden="true" className="proxy-track"><i style={{width:contraction?pct(group[key]/contraction):'0%'}}/></div>
        </td>)}</tr>)}</tbody>
    </table>
    <p>Both ranks are now available in <strong>{count(effective.complete)} of {count(contraction)}</strong> months, a gain of {count(effective.complete-native.complete)}. A month qualifies as healthy when each reading falls at or below the {Math.round(100*trial.spec.percentileCutoff)}th percentile of its own historical distribution.</p>
    {recent.length>0 && <p className="li-note">{count(completeRecent.length)} of the {count(recent.length)} recent-decade scoring months already had both original ranks. {recentContractions.length>0 && (recentGaps.length===0 ? <>That includes every one of the {count(recentContractions.length)} recent permit-contraction months. Filling gaps cannot change their probabilities or the recent Brier score. {noRecentWins && <>Across both simulations, zero paths beat the hard screen on recent Brier, which rules out a joint pass.</>}</> : <>{count(recentGaps.length)} of the {count(recentContractions.length)} recent contraction months lacked an original rank.</>)}</p>}
  </section>;
}

function Sources({trial}:{trial:ProxyHealthTrial}) {
  return <section className="li-section" aria-labelledby="proxy-source-title">
    <h2 id="proxy-source-title">What a forecaster could have known</h2>
    <p>The original signals are growth in initial jobless claims and the credit subindex of the Chicago Fed’s National Financial Conditions Index. Their electronic vintage archives begin in May 2009 and July 2012, respectively. The rule fills each missing rank independently and gives available original readings priority.</p>
    <div className="proxy-sources">
      {(['employment','credit'] as const).map(key=>{
        const source=trial.sources[key];
        return <div key={key}><h3>{source.label}</h3>
          <p>{source.method}{key==='credit' && <> A paper observation enters the calculation only when two H.15 bulletins published before the forecast agree on both monthly yields.</>}</p><small>{source.units} · ALFRED vintages begin {day(source.firstVintage)}</small>
          <nav aria-label={(key==='employment'?'Employment':'Credit')+' source releases'}>{source.urls.map((url,i)=><a className="li-download" key={url} href={url} target="_blank" rel="noreferrer">{source.series[i]} archive</a>)}
            {source.archiveLinks?.map(url=><a className="li-download" key={url} href={url} target="_blank" rel="noreferrer">Federal Reserve H.15 releases</a>)}
            {key==='credit' && <a className="li-download" href="https://github.com/samuel-mingdao-ma/horizon-macro/blob/main/research/provider-cache/h15-credit-archive.csv" target="_blank" rel="noreferrer">Monthly paper spreads and bulletin pairs</a>}
          </nav>
        </div>;
      })}
    </div>
    <p className="li-note">Inputs lag the issue month by two months. Each percentile needs at least {trial.spec.minimumHistory} usable observations before the input month, after the training exclusions. Missing releases or insufficient history leave the rank unavailable. Real-time verification covers the health measures. The underlying forecast and permit growth still use revised data.</p>
  </section>;
}

function discountLimits(row:ProxyMonth) {
  const limits:string[]=[];
  if (row.observedSignals<3) limits.push('Deterioration readings are incomplete');
  if (row.votes>1) limits.push('At least two signals deteriorated');
  if (!row.informativeSpells) limits.push('No completed informative reference');
  if (row.informativeSpells>=2 && !row.multiSupported) limits.push('No majority for an extra discount');
  if (limits.length===0) limits.push('The prior forecast already incorporates the discount');
  return limits;
}

function decision(row:ProxyMonth) {
  if (row.proxyDiscountApplied) return 'Proxy health lowered the forecast';
  if (row.effectiveClaimsRank===null || row.effectiveCreditRank===null) return 'At least one rank is unavailable';
  if (!row.jointlyHealthy) return 'A rank exceeds the healthy cutoff';
  return discountLimits(row).join('. ');
}

function Cases({trial,contracting}:{trial:ProxyHealthTrial;contracting:ProxyMonth[]}) {
  const candidates=contracting.filter(r=>r.claimsRank===null||r.creditRank===null);
  const healthy=candidates.filter(r=>r.jointlyHealthy);
  const effective=candidates.filter(r=>r.effectiveClaimsRank!==null && r.effectiveCreditRank!==null);
  const changed=contracting.filter(r=>r.proxyDiscountApplied);
  type RankedMonth = ProxyMonth & {effectiveClaimsRank:number;effectiveCreditRank:number};
  const rated=contracting.filter((r):r is RankedMonth=>r.effectiveClaimsRank!==null && r.effectiveCreditRank!==null);
  const cutoff=trial.spec.percentileCutoff;
  const jobsOnly=rated.filter(r=>r.effectiveClaimsRank<=cutoff && r.effectiveCreditRank>cutoff).length;
  const creditOnly=rated.filter(r=>r.effectiveClaimsRank>cutoff && r.effectiveCreditRank<=cutoff).length;
  const neither=rated.filter(r=>r.effectiveClaimsRank>cutoff && r.effectiveCreditRank>cutoff).length;
  const rankMax=(r:RankedMonth)=>Math.max(r.effectiveClaimsRank,r.effectiveCreditRank);
  const closest=rated.reduce<RankedMonth|undefined>((best,r)=>!best||rankMax(r)<rankMax(best)?r:best,undefined);
  const [scope,setScope]=useState<'healthy'|'complete'|'all'>(healthy.length?'healthy':effective.length?'complete':'all');
  const [date,setDate]=useState('');
  const group=scope==='healthy'?healthy:scope==='complete'?effective:candidates;
  const selected=group.find(r=>r.date===date)??group[0];
  const spells=new Set(healthy.map(r=>r.spellStart)).size;
  const reasons=new Map<string,number>();
  const uncut=healthy.filter(r=>!r.proxyDiscountApplied);
  for (const r of uncut) {
    for (const limit of discountLimits(r)) reasons.set(limit,(reasons.get(limit)??0)+1);
  }
  const choice=(s:typeof scope)=>{setScope(s);setDate('');};
  return <section className="li-section" aria-labelledby="proxy-cases-title">
    <h2 id="proxy-cases-title">Which contractions gained a healthy reading?</h2>
    <p>Among the months that originally lacked a rank, <strong>{count(healthy.length)} {healthy.length===1?'month now qualifies':'months now qualify'} as healthy on both measures</strong> across {count(spells)} permit {spells===1?'contraction':'contractions'}. The change in health evidence lowered {count(changed.length)} retained contraction {changed.length===1?'forecast':'forecasts'}.</p>
    <p>Across all {count(rated.length)} fully ranked contraction months, employment alone looked healthy in {count(jobsOnly)}, credit alone in {count(creditOnly)}, and neither in {count(neither)}. {closest && rankMax(closest)>cutoff && <>The closest to passing both screens was <strong>{month(closest.date)}</strong>. Employment ranked at {rank(closest.effectiveClaimsRank)} and credit at {rank(closest.effectiveCreditRank)} on a 0–100 scale.</>}</p>
    <p>The small discount also requires all three deterioration signals to be observed and at most one to be worsening. One informative past contraction suffices. With multiple references, a majority must favor a discount. A past contraction can vote only after its outcomes are known.</p>
    {reasons.size>0 && <div className="proxy-blockers"><h3>Why healthy months kept their original forecast</h3>
      <ul>{Array.from(reasons,([reason,n])=><li key={reason}>{reason} <strong>({count(n)} {n===1?'month':'months'})</strong></li>)}</ul>
      {Array.from(reasons.values()).reduce((a,b)=>a+b,0)>uncut.length && <p className="li-note">A month can fall under more than one condition.</p>}
    </div>}
    {candidates.length>0 && <div className="proxy-explorer">
      <fieldset className="mdh-switch"><legend>Inspect originally incomplete months</legend>
        {([['healthy','Newly healthy',healthy.length],['complete','Both now available',effective.length],['all','All originally incomplete',candidates.length]] as const).map(([key,label,n])=>
          <label key={key}><input name="proxy-case-scope" type="radio" checked={scope===key} onChange={()=>choice(key)}/><span>{label} ({count(n)})</span></label>)}
      </fieldset>
      {selected ? <>
        <div className="proxy-select"><label htmlFor="proxy-forecast-month">Forecast month</label>
          <select id="proxy-forecast-month" value={selected.date} onChange={e=>setDate(e.target.value)}>{group.map(r=>
            <option key={r.date} value={r.date}>{month(r.date)}</option>)}</select>
        </div>
        <div className="proxy-case-readout" aria-live="polite" aria-atomic="true">
          <p className="proxy-case-title"><strong>{month(selected.date)} forecast</strong> · Inputs for {month(selected.featureDate)} · Permit contraction began {month(selected.spellStart!)}</p>
          <dl className="proxy-ranks">
            {(['employment','credit'] as const).map(key=>{
              const jobs=key==='employment';
              const value=jobs?selected.effectiveClaimsRank:selected.effectiveCreditRank;
              const source=jobs?selected.claimsRankSource:selected.creditRankSource;
              const name=source==='proxy'?trial.sources[key].label:source==='native'?(jobs?'Initial jobless claims growth':'Chicago Fed credit index'):'No dated reading';
              const vintage=source==='proxy'?(jobs?selected.employmentProxyVintage:selected.creditProxyVintage):source==='native'?selected.vintageAsOf:null;
              const reference=source==='proxy'?(jobs?selected.employmentProxyReferenceN:selected.creditProxyReferenceN):(jobs?selected.claimsReferenceN:selected.creditReferenceN);
              const archive=source==='proxy'?(jobs?selected.employmentProxySource:selected.creditProxySource):'ALFRED';
              const observed=jobs?selected.employmentProxyLevel:selected.creditProxyLevel;
              const evidence=source==='proxy'?(jobs?selected.employmentProxySourceUrl:selected.creditProxySourceUrl):null;
              return <div key={key}><dt>{jobs?'Employment':'Credit'} percentile</dt><dd>{rank(value)}</dd><small>{name}
                {source==='proxy'&&observed!==null && <> · {observed.toFixed(2)}{jobs?'%':' pp'}</>}
                {vintage && <><br/>{archive==='FRASER H.15'?'H.15 release':'ALFRED as of'} {day(vintage)}</>}
                {value!==null && <> · {count(reference)} reference months</>}</small>
                {evidence && <div className="proxy-evidence"><a href={evidence} target="_blank" rel="noreferrer">{archive==='FRASER H.15'?'H.15 bulletin':'Dated ALFRED series'}</a>
                  {!jobs && archive==='FRASER H.15' && selected.creditProxyConfirmationUrl && <a href={selected.creditProxyConfirmationUrl} target="_blank" rel="noreferrer">Confirming bulletin</a>}
                </div>}</div>;
            })}
          </dl>
          <p><strong>{decision(selected)}.</strong> {selected.votes} of {selected.observedSignals} observed signals worsened. {selected.positiveDonors} of {selected.informativeSpells} informative prior contractions favored a positive discount.</p>
          <p>Forecast with original ranks <strong>{pct(selected.priorProbability)}</strong> · With substitutes <strong>{pct(selected.probability)}</strong>. {selected.target?'A recession began':'Expansion continued'} during {month(selected.windowStart)} – {month(selected.windowEnd)}.</p>
        </div>
      </> : <p className="li-note" role="status">No retained forecast month falls in this group.</p>}
    </div>}
    {healthy.length>0 && <details><summary>All newly healthy forecasts and outcomes</summary>
      <div className="li-scroll proxy-cases-wide" role="region" aria-label="Newly healthy permit-contraction forecasts" tabIndex={0}><table>
        <thead><tr><th scope="col">Issue month</th><th scope="col">Spell began</th><th scope="col">Original rule</th><th scope="col">With substitutes</th><th scope="col">Following year</th></tr></thead>
        <tbody>{healthy.map(r=><tr key={r.date}><th scope="row">{month(r.date)}</th><td>{month(r.spellStart!)}</td><td>{pct(r.priorProbability)}</td><td>{pct(r.probability)}</td><td>{r.target?'Recession onset':'Expansion continued'}</td></tr>)}</tbody>
      </table></div>
    </details>}
  </section>;
}

export default function ProxyHealth({trial}:{trial?:ProxyHealthTrial}) {
  const title='Reconstructing recession signals from historical releases';
  if (!trial) return <article className="li-research ms-study mdh-study proxy-study"><h1>{title}</h1><p>Waiting for the completed research build.</p></article>;
  const contracting=trial.months.filter(r=>!r.excluded && r.spellStart!==null);
  return <article className="li-research ms-study mdh-study proxy-study">
    <header className="li-title"><div><h1>{title}</h1><p>Can older employment and credit releases recover missing health signals during building-permit contractions and improve the next year’s recession probability?</p></div>
      <a className="li-download" href="/api/download?file=proxyhealth"><Download aria-hidden="true" size={16}/>Monthly forecasts</a></header>
    <Coverage trial={trial}/>
    <Sources trial={trial}/>
    <Cases trial={trial} contracting={contracting}/>
    <ObservedResults trial={trial} priorLabel="Original ranks only" candidateLabel="With substitutes" finding={scoreFinding(trial)}/>
    <YieldPaths trial={trial} download="proxyhealthdraws"/>
    <section className="li-section"><h2>Forecast scope and latest reading</h2>
      <p>The discount fit and percentile references omit {month(trial.spec.omittedIssue)}. The contractions beginning {new Intl.ListFormat('en-US').format(trial.spec.heldOutStarts.map(month))} are excluded from training and the main scorecard.</p>
      <p>For {month(trial.latest.issueDate)}, the forecast with substitutes {trial.latest.probability===null?'is unavailable.':<>assigns <strong>{pct(trial.latest.probability)}</strong> to a recession starting within twelve months, conditional on starting in expansion. The hard screen gives {pct(trial.latest.hardProbability)}.</>}</p>
      <p className="li-note">This page reports an experimental forecast. The home dashboard continues to publish the existing model.</p>
      <nav className="ms-links" aria-label="Study design"><a className="li-download" href="#multidonorhealth">Previous study of contraction support</a></nav>
    </section>
  </article>;
}
