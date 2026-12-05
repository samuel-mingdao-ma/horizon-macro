'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {PercentileHealthTrial, PercentileMonth} from '../lib/percentile-health-types';
import type {CycleGate, CycleScore} from '../lib/cycle-holdout-types';
import type {SpellWindow} from '../lib/spell-walk-types';
import './leading-indicators.css';
import './multi-spell.css';
import './percentile-health.css';

const dateFormat=new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const month=(s:string)=>dateFormat.format(new Date(s.slice(0,7)+'-15T12:00:00Z'));
const percentFormat=new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:2});
const pct=(n:number|null)=>n===null?'—':percentFormat.format(n);
const count=(n:number)=>n.toLocaleString('en-US');
const score=(n:number|null)=>n===null?'—':n.toFixed(7);
const rank=(n:number|null)=>n===null?'—':(100*n).toFixed(1);
const signal=(n:number|null,places:number,unit='')=>n===null?'—':n.toFixed(places).replace('-','−')+unit;
const windows:[SpellWindow,string][]=[['all','Full sample'],['rolling120','Recent 10 years'],['earlier','Earlier history'],['earlierWithoutMay2006','Earlier without May 2006']];
const indicators=[
  {key:'claimsGrowth12',title:'Initial jobless claims',unit:'12-month growth',places:2,suffix:'%'},
  {key:'credit',title:'Credit conditions',unit:'NFCI credit index',places:3,suffix:''},
  {key:'permitGrowth6',title:'Building permits',unit:'6-month growth',places:2,suffix:'%'},
] as const;
const batches=[['primary','Primary simulation'],['replication','Second seed']] as const;
const gates:[CycleGate,string][]=[['fullBetter','Lower full-sample Brier'],['recentBetter','Lower recent-decade Brier'],
  ['earlyNoWorse','Both earlier Brier limits'],['lead','Extra month of warning in 2001'],['quiet','Full and recent false-alarm limits'],
  ['joint','All conditions with percentile rule'],['priorJoint','All conditions with unfiltered discount'],['inclusiveJoint','All conditions if the three holdouts also enter scoring']];
const outcome=(r:PercentileMonth)=>r.target?'Recession onset':'Continued expansion';

function rankReason(row:PercentileMonth,cutoff:number) {
  if (row.claimsRank===null || row.creditRank===null) {
    if (row.rankClaimsLevel===null && row.rankCreditLevel===null) return 'Both vintage levels unavailable';
    if (row.rankClaimsLevel===null) return 'Vintage claims unavailable';
    if (row.rankCreditLevel===null) return 'Vintage credit unavailable';
    return 'Insufficient reference history';
  }
  if (row.jointlyHealthy) return 'Both in healthy quartile';
  if (row.claimsRank>cutoff && row.creditRank>cutoff) return 'Both above cutoff';
  return row.claimsRank>cutoff?'Claims above cutoff':'Credit above cutoff';
}

function distribution(rows:PercentileMonth[],field:typeof indicators[number]['key']) {
  const sorted=rows.map(r=>r[field]).filter((v):v is number=>v!==null).sort((a,b)=>a-b);
  if (!sorted.length) return null;
  const mid=Math.floor(sorted.length/2);
  return {median:sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2,low:sorted[0],high:sorted[sorted.length-1]};
}

function SignalGroups({cases}:{cases:PercentileMonth[]}) {
  const quiet=cases.filter(r=>!r.target),onsets=cases.filter(r=>r.target);
  const pandemic=quiet.find(r=>r.date==='2020-09-01');
  const levels=indicators.map(f=>({f,quiet:distribution(quiet,f.key),onset:distribution(onsets,f.key)}));
  const lowerLaborCredit=levels.slice(0,2).every(x=>x.quiet && x.onset && x.quiet.median<x.onset.median);
  const overlap=levels.every(x=>x.quiet && x.onset && Math.max(x.quiet.low,x.onset.low)<=Math.min(x.quiet.high,x.onset.high));
  return <section className="li-section ph-section" aria-labelledby="ph-groups">
    <h2 id="ph-groups">Signals in the previously discounted months</h2>
    <p>The unfiltered one-contraction rule lowered {cases.length} retained forecasts. The table compares the archived model’s revised signal levels, grouped by what happened over the following twelve months. The separate percentile test below uses the original data releases.</p>
    <div className="li-scroll ph-group-table" role="region" aria-label="Median signal levels by subsequent outcome" tabIndex={0}><table>
      <thead><tr><th scope="col">Archived signal level<small>Median and range</small></th>
        <th scope="col">Recession onset<small>{onsets.length} months</small></th><th scope="col">Continued expansion<small>{quiet.length} months</small></th></tr></thead>
      <tbody>{levels.map(({f,quiet:quietLevels,onset:onsetLevels})=><tr key={f.key}><th scope="row">{f.title}<small>{f.unit}</small></th>{[onsetLevels,quietLevels].map((d,i)=>{
        return <td key={i}>{d?<><strong>{signal(d.median,f.places,f.suffix)}</strong><small>{signal(d.low,f.places,f.suffix)} to {signal(d.high,f.places,f.suffix)}</small></>:'—'}</td>;
      })}</tr>)}</tbody></table></div>
    {(lowerLaborCredit || overlap) && <p>{lowerLaborCredit && 'The continued-expansion months have lower median claims growth and easier median credit conditions. '}{overlap && 'All three signals have overlapping ranges across the two outcome groups.'}</p>}
    <p className="li-note">{pandemic?.claimsGrowth12!=null && <>The {month(pandemic.date)} forecast followed the pandemic surge in claims. Its claims reading of {signal(pandemic.claimsGrowth12,2,'%')} widens the continued-expansion range. </>}Overlapping forecasts before the same downturn share an outcome.</p>
  </section>;
}

function RankMap({cases,selected,onSelect,cutoff}:{cases:PercentileMonth[];selected:PercentileMonth;onSelect:(date:string)=>void;cutoff:number}) {
  const ticks=[0,25,50,75,100];
  return <figure className="ph-figure"><div className="ph-axis-title">Credit percentile</div>
    <div className="ph-axis-box"><div className="ph-y-axis" aria-hidden="true">{ticks.map(t=><span key={t} style={{bottom:t+'%'}}>{t}</span>)}</div>
      <div className="ph-plot" role="group" aria-label="Claims and credit percentile map. Choose a month to inspect its forecast.">
        <div className="ph-zone" aria-hidden="true" style={{width:pct(cutoff),height:pct(cutoff)}}/>
        {ticks.slice(1,-1).map(t=><div key={t} aria-hidden="true"><i className="ph-grid-x" style={{left:t+'%'}}/><i className="ph-grid-y" style={{bottom:t+'%'}}/></div>)}
        {cases.map(r=>r.claimsRank!==null && r.creditRank!==null &&
          <button key={r.date} type="button" className={'ph-dot '+(r.target?'ph-onset':'ph-quiet')} style={{left:pct(r.claimsRank),bottom:pct(r.creditRank)}}
            aria-label={month(r.date)+' · '+outcome(r)} aria-pressed={r.date===selected.date}
            title={month(r.date)+' · claims '+rank(r.claimsRank)+' · credit '+rank(r.creditRank)}
            onClick={()=>onSelect(r.date)}><i aria-hidden="true"/></button>)}
      </div>
      <div className="ph-x-axis" aria-hidden="true">{ticks.map(t=><span key={t} style={{left:t+'%'}}>{t}</span>)}</div>
    </div><div className="ph-axis-title ph-x-title">Jobless claims percentile</div>
    <figcaption className="ph-key"><span><b className="ph-symbol-onset"/>Recession onset</span><span><b className="ph-symbol-quiet"/>Continued expansion</span><span><b className="ph-symbol-zone"/>Both in lowest quartile</span></figcaption>
  </figure>;
}

function CaseEvidence({cases,trial}:{cases:PercentileMonth[];trial:PercentileHealthTrial}) {
  const [date,setDate]=useState('');
  const row=cases.find(r=>r.date===date)??cases.find(r=>r.singleDonorApplied)??cases.find(r=>r.claimsRank!==null && r.creditRank!==null)??cases[0];
  if (!row) return null;
  const cap=trial.spec.percentileCutoff;
  return <section className="li-section ph-section" aria-labelledby="ph-ranks"><h2 id="ph-ranks">Which months qualify for the discount?</h2>
    <p>The health check passes when claims growth and credit both rank at or below the {Math.round(cap*100)}th percentile of their own past readings. Lower values mean weaker growth in claims or easier credit. Permits still determine the size of the qualifying discount.</p>
    <p className="li-note">The map contains {cases.filter(r=>r.claimsRank!==null && r.creditRank!==null).length} of {cases.length} months with both historical ranks. The selector includes every month.</p>
    <div className="ph-explorer"><RankMap cases={cases} selected={row} onSelect={setDate} cutoff={cap}/>
      <div className="ph-readout">
        <label className="li-select">Forecast month<select value={row.date} onChange={e=>setDate(e.target.value)}>{cases.map(r=><option key={r.date} value={r.date}>{month(r.date)}</option>)}</select></label>
        <div className="ph-rank-readings"><span>Claims percentile<strong>{rank(row.claimsRank)}</strong><small>Vintage level {signal(row.rankClaimsLevel,2,'%')}</small></span><span>Credit percentile<strong>{rank(row.creditRank)}</strong><small>Vintage level {signal(row.rankCreditLevel,3)}</small></span></div>
        <p><strong>{row.singleDonorApplied?'Discount applied':'Discount withheld'}.</strong> {rankReason(row,cap)}. {outcome(row)} over the next twelve months.</p>
        <dl className="ph-forecast"><div><dt>Unfiltered forecast</dt><dd>{pct(row.priorProbability)}</dd></div><div><dt>Percentile rule</dt><dd>{pct(row.probability)}</dd></div></dl>
        <p className="li-note">Inputs through {month(row.featureDate)}, using the archive available by {new Date(row.vintageAsOf+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})}. The ranks use {count(row.claimsReferenceN)} earlier claims readings and {count(row.creditReferenceN)} earlier credit readings.</p>
      </div></div>
    <details><summary>All {cases.length} monthly decisions and signal levels</summary>
      <div className="li-scroll ph-wide" tabIndex={0} role="region" aria-label="Per-month signals, ranks and discount decisions"><table><thead><tr><th scope="col">Forecast month<small>Forward outcome</small></th><th scope="col">Vintage claims growth<small>Percentile</small></th><th scope="col">Vintage credit index<small>Percentile</small></th><th scope="col">Archived permit growth<small>6 months</small></th><th scope="col">Decision<small>Reason</small></th><th scope="col">Unfiltered risk</th><th scope="col">Filtered risk</th></tr></thead>
        <tbody>{cases.map(r=><tr key={r.date}><th scope="row">{month(r.date)}<small>{outcome(r)}</small></th>
          <td>{signal(r.rankClaimsLevel,2,'%')}<small>{rank(r.claimsRank)}</small></td><td>{signal(r.rankCreditLevel,3)}<small>{rank(r.creditRank)}</small></td><td>{signal(r.permitGrowth6,2,'%')}</td>
          <td>{r.singleDonorApplied?'Applied':'Withheld'}<small>{rankReason(r,cap)}</small></td><td>{pct(r.priorProbability)}</td><td>{pct(r.probability)}</td></tr>)}</tbody>
      </table></div></details>
    <details><summary>How the historical percentiles are built</summary><p>Each signal uses its own expanding history. The rank is the share of earlier readings below the current value, counting ties at half weight. Both series need at least {trial.spec.minimumHistory} earlier finite monthly readings. The reference history includes expansion and recession months. Claims and permits use trailing three-month averages. The model measures their growth over twelve and six months respectively. Credit uses the Chicago Fed’s NFCI credit subindex.</p>
      <p>For each forecast, both the current reading and its comparison history come from the ALFRED vintage available by the end of the previous day. The feature month is two months before issue. Each reference sample ends before that feature month and omits the issue months excluded from training. The first ALFRED vintage is May 28, 2009 for initial claims and July 5, 2012 for the credit series. Unavailable ranks withhold the one-contraction discount. The underlying recession model and the descriptive group levels use revised series.</p></details>
  </section>;
}

function windowResult(s:CycleScore) {
  if (s.probabilityBrier===null || s.hardBrier===null) return null;
  const delta=s.probabilityBrier-s.hardBrier;
  if (Math.abs(delta)<1e-12) return 'tie';
  return delta<0?'lower':'higher';
}

function HistoricalScores({trial}:{trial:PercentileHealthTrial}) {
  const out=trial.observed;
  const lead=trial.episodes.find(e=>e.onsetDate.startsWith('2001-'));
  const earlier=[out.earlier,out.earlierWithoutMay2006].map(windowResult);
  return <section className="li-section" aria-labelledby="ph-scores"><h2 id="ph-scores">Observed probability errors and warnings</h2>
    <p>The same expansion-month forecasts are scored under all three rules. Lower Brier scores mean more accurate twelve-month probabilities.</p>
    <div className="li-scroll ph-wide" role="region" aria-label="Brier scores and false alarms after the three exclusions" tabIndex={0}><table>
      <thead><tr><th scope="col">Scoring window</th><th scope="col">Hard permit screen</th><th scope="col">Unfiltered discount</th><th scope="col">Percentile rule</th><th scope="col">False alerts<small>Rule / 30% line</small></th></tr></thead>
      <tbody>{windows.map(([k,label])=>{const s=out[k];return <tr key={k}><th scope="row">{label}<small>{count(s.n)} months</small></th><td>{score(s.hardBrier)}</td><td>{score(s.priorBrier)}</td><td>{score(s.probabilityBrier)}</td><td>{s.quiet} / {s.levelQuiet}</td></tr>;})}</tbody>
    </table></div>
    {lead && <p>The 2001 recession received <strong>{lead.lead??0} months of advance warning</strong> under the percentile rule and {lead.levelLead??0} under the original 30% line.
      {' '}{earlier.every(w=>w==='lower'||w==='tie')?'Both early windows meet the requirement that Brier stay at or below the hard screen.':earlier.some(w=>w==='higher')?'At least one early window exceeds the hard-screen error.':''}</p>}
  </section>;
}

function YieldSimulations({trial}:{trial:PercentileHealthTrial}) {
  const min=trial.spec.targetPassRate;
  const retained=trial.months.filter(r=>!r.excluded);
  const identical=batches.every(([key])=>retained.every(r=>r[key==='primary'?'primaryPaths':'replicationPaths'].changedVsHard===0));
  return <section className="li-section" aria-labelledby="ph-simulations"><h2 id="ph-simulations">Joint passes under simulated yields</h2>
    <p>The same rate paths reprice eligible forecasts under both discount rules. Claims and credit keep their historical release dates. A joint pass requires the Brier, warning-lead and false-alarm conditions on one path.</p>
    <figure className="ms-rates">{batches.map(([k,label])=>{const b=trial[k],g=b.gates.joint;return <div className="ms-rate" key={k}><div>{label}<small>{count(g.passed)} of {count(b.n)} pass</small></div><strong>{pct(g.rate)}</strong><div className="ms-meter" aria-hidden="true"><span style={{width:pct(g.rate)}}/><i style={{left:pct(min)}}/></div></div>;})}
      <figcaption><i aria-hidden="true"/> Required pass rate {pct(min)} in each simulation.</figcaption></figure>
    {identical && <p>Every retained issue receives the hard-screen probability on every simulated path in both samples. This makes strict Brier improvement impossible in this test.</p>}
    <details><summary>Pass rates and paired changes</summary><div className="li-scroll ph-gates" role="region" aria-label="Joint and individual simulated results" tabIndex={0}><table>
      <thead><tr><th scope="col">Condition</th>{batches.map(([k,label])=><th key={k} scope="col">{label}</th>)}</tr></thead>
      <tbody>{gates.map(([id,label])=><tr key={id}><th scope="row">{label}</th>{batches.map(([k])=><td key={k}>{pct(trial[k].gates[id].rate)}</td>)}</tr>)}
        <tr><th scope="row">New passes versus unfiltered</th>{batches.map(([k])=><td key={k}>{count(trial[k].pairedVsPrior.gained)}</td>)}</tr>
        <tr><th scope="row">Lost passes versus unfiltered</th>{batches.map(([k])=><td key={k}>{count(trial[k].pairedVsPrior.lost)}</td>)}</tr>
      </tbody></table></div><p className="li-note">Each path must improve on the hard screen and archived expansion probabilities in the full and recent samples, respect both earlier error limits and preserve the extra 2001 warning month. False-alert counts are capped by the observed and path-specific 30% counts before and after the three exclusions.</p></details>
    <a className="li-download" href="/api/download?file=percentilehealthdraws"><Download size={16} aria-hidden="true"/>Download both simulation samples</a>
  </section>;
}

export default function PercentileHealth({trial}:{trial?:PercentileHealthTrial}) {
  const title='Recession risk when claims and credit look healthy';
  if (!trial) return <article className="li-research ms-study ph-study"><h1>{title}</h1><p>The next completed research build will supply this test.</p></article>;
  const retained=trial.months.filter(r=>!r.excluded);
  const ranked=retained.filter(r=>r.claimsRank!==null && r.creditRank!==null);
  const jointlyHealthy=ranked.filter(r=>r.jointlyHealthy).length;
  const supported=ranked.filter(r=>r.jointlyHealthy && r.informativeSpells===1 && r.eligible);
  const below=supported.filter(r=>r.rawProbability<=trial.spec.lower);
  const cases=retained.filter(r=>r.priorSingleDonorApplied);
  const active=cases.filter(r=>r.singleDonorApplied);
  const missing=cases.filter(r=>r.claimsRank===null||r.creditRank===null);
  const full=windowResult(trial.observed.all),recent=windowResult(trial.observed.rolling120);
  let verdict='Full and recent Brier respond differently to the percentile rule.';
  if (full==='lower' && recent==='lower') verdict='Full and recent Brier both improve on the hard screen.';
  else if (full==='tie' && recent==='tie') verdict='Full and recent Brier both tie the hard screen.';
  else if (full==='higher' && recent==='higher') verdict='Full and recent Brier both exceed the hard screen.';
  return <article className="li-research ms-study ph-study">
    <header className="li-title"><div><h1>{title}</h1><p>This experiment tests a one-contraction discount using employment and credit percentiles reconstructed from releases available before each forecast month.</p></div>
      <a className="li-download" href="/api/download?file=percentilehealth"><Download size={16} aria-hidden="true"/>Monthly forecasts</a></header>
    <section className="ph-verdict" aria-label="Historical result"><h2>{verdict}</h2>
      <p>Of {cases.length} retained months previously discounted, <strong>{active.length} qualify</strong> using issue-time percentiles. {missing.length} lack at least one usable historical rank. {cases.length-missing.length-active.length} have both ranks and fall outside the joint healthy range.
        {active.length>0 && <> The surviving cuts include {active.filter(r=>r.target===1).length} forecasts preceding recession and {active.filter(r=>!r.target).length} followed by continued expansion.</>}
        {trial.observed.all.changedVsHard===0 && ' All retained probabilities match the hard screen.'}</p>
      <p>Across all {count(retained.length)} retained forecast months, {count(ranked.length)} have both historical ranks. <strong>{count(jointlyHealthy)} of those {count(ranked.length)}</strong> meet both health cutoffs. {supported.length>0 && supported.length<=3 && below.length===supported.length
          ? <>Only {new Intl.ListFormat('en-US').format(supported.map(r=>month(r.date)+' ('+pct(r.rawProbability)+')'))} also meet the single-contraction and permit-signal conditions. Their original risk stays at or below the {pct(trial.spec.lower)} activation threshold.</>
          : active.length===0 && jointlyHealthy>0?'Every jointly healthy month fell outside the earlier single-contraction discounts.':''}</p></section>
    <SignalGroups cases={cases}/>
    <CaseEvidence cases={cases} trial={trial}/>
    <HistoricalScores trial={trial}/>
    <YieldSimulations trial={trial}/>
    <section className="li-section"><h2>Training and forecast scope</h2>
      <p>Each discount fit omits {month(trial.spec.omittedIssue)}. The contractions beginning {new Intl.ListFormat('en-US').format(trial.spec.heldOutStarts.map(month))} are excluded from both training and the main scores. The quarter-weight discount applies only when one completed, informative contraction is available. With two or more, the original consensus rule applies.</p>
      {trial.latest.probability!==null && <p>The {month(trial.latest.issueDate)} forecast under this experimental rule is <strong>{pct(trial.latest.probability)}</strong> for a recession onset over the following year, conditional on starting in expansion.</p>}
      <nav className="ms-links" aria-label="Related research"><a className="li-download" href="#onedonor">Previous one-contraction test</a><a className="li-download" href="https://alfred.stlouisfed.org/series?seid=ICSA" target="_blank" rel="noreferrer">ALFRED jobless claims</a><a className="li-download" href="https://alfred.stlouisfed.org/series?seid=NFCICREDIT" target="_blank" rel="noreferrer">ALFRED credit series</a></nav>
    </section>
  </article>;
}
