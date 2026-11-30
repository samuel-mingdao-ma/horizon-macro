'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {MajorityPeriod,MajorityTrial} from '../lib/majority-warning-types';
import './leading-indicators.css';
import './majority-warning.css';

const whole = new Intl.NumberFormat('en-US');
const percentage = new Intl.NumberFormat('en-US',{style:'percent',minimumFractionDigits:2,maximumFractionDigits:2});
const months = new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const pct = (v:number) => percentage.format(v);
const month = (d:string) => months.format(new Date(d.slice(0,7)+'-01T12:00:00Z'));
const pp = (rate:number,digits=2) => new Intl.NumberFormat('en-US',{signDisplay:'exceptZero',minimumFractionDigits:digits,maximumFractionDigits:digits}).format(rate*100)+' pp';
const onOff = (v:boolean|null) => v===null ? 'Unavailable' : v ? 'On' : 'Off';
const lead = (v:number|null) => v===null ? 'Missed' : String(v);
const periods:MajorityPeriod[] = ['all','rolling120'];
const periodNames = {all:'Full sample',rolling120:'Recent 10 years'};

function Comparison({trial}:{trial:MajorityTrial}) {
  const {base,vote}=trial.policies;
  const p=trial.paired;
  const rep=trial.replication;
  return <section className="mw-comparison" aria-label="Joint pass rates">
    <div className="mw-hero-number"><h2>Paths passing all conditions</h2>
      <strong>{pct(vote.gates.joint.rate)}</strong>
      <div>{whole.format(vote.gates.joint.passed)} of {whole.format(p.n)} with majority confirmation</div>
      <p className="li-note">Curve rule alone <b>{pct(base.gates.joint.rate)}</b>. Paired change <b>{pp(p.delta,3)}</b> (95% Monte Carlo interval {pp(p.interval[0])} to {pp(p.interval[1])}).</p>
    </div>
    <div className="mw-retained"><h3>What changed on the same paths?</h3>
      <dl>{([['Both rules pass',p.both],['Only majority confirmation passes',p.gained],['Only the original rule passes',p.lost],['Neither passes',p.neither]] as const).map(([text,n])=>
        <div key={text}><dt>{text}</dt><dd>{whole.format(n)}</dd></div>)}</dl>
      <p className="li-note">On {whole.format(rep.n)} new paths, the curve rule passes {pct(rep.baseJoint.rate)} and majority confirmation passes {pct(rep.voteJoint.rate)}.</p>
    </div>
  </section>;
}

type Metric = 'baseFlipCount'|'levelFlipCount'|'extraCount';
const metrics:Record<Metric,string>={baseFlipCount:'Any original warning',levelFlipCount:'30% crossings',extraCount:'Below-line curve alerts'};

function MonthRanking({trial}:{trial:MajorityTrial}) {
  const [period,setPeriod]=useState<MajorityPeriod>('all');
  const [sort,setSort]=useState<Metric>('baseFlipCount');
  const [all,setAll]=useState(false);
  const [selected,setSelected]=useState<string|null>(null);
  const cohort=trial.months.filter(r=>r.commonMature && r.target===0 && r.near && !r.observedBase && (period==='all' || r.recent));
  const ranked=cohort.sort((a,b)=>b[sort]-a[sort] || a.date.localeCompare(b.date));
  const display=all ? ranked : ranked.slice(0,6);
  const row=display.find(r=>r.date===selected) ?? display[0];
  const n=trial.paired.n;
  return <section className="li-section mw-ranking">
    <div className="li-section-head"><h2>Which quiet months flip?</h2>
      <div className="li-controls" role="group" aria-label="Quiet-month ranking period">{periods.map(k=><button type="button" key={k} aria-pressed={period===k} onClick={()=>setPeriod(k)}>{periodNames[k]}</button>)}</div></div>
    <p>These issues had observed risk from {Math.round(100*trial.spec.nearBand[0])}% to {Math.round(100*trial.spec.nearBand[1])}%, no initial warning, and no recession onset in the next year. A flip counts once per simulated path.</p>
    <div className="mw-selector"><label htmlFor="mw-sort">Rank months by</label>
      <select id="mw-sort" value={sort} onChange={e=>setSort(e.target.value as Metric)}>{(Object.keys(metrics) as Metric[]).map(k=><option key={k} value={k}>{metrics[k]}</option>)}</select>
    </div>
    {row ? <>
      <div className="li-scroll" role="region" aria-label="Quiet-month flip frequencies" tabIndex={0}>
        <table className="mw-rank-table"><thead><tr><th scope="col">Issue month</th><th scope="col">Observed risk</th><th scope="col">30% crossing</th><th scope="col">Below-line alert</th><th scope="col">Any original warning</th><th scope="col">After confirmation</th></tr></thead>
          <tbody>{display.map(r=><tr key={r.date} className={r.date===row.date?'mw-selected':undefined}>
            <th scope="row"><button type="button" className="mw-month" aria-pressed={row.date===r.date} onClick={()=>setSelected(r.date)}>{month(r.date)}</button></th>
            <td>{pct(r.probability)}</td><td>{pct(r.levelFlipCount/n)}</td><td>{pct(r.extraCount/n)}</td>
            <td><span className="mw-rate">{pct(r.baseFlipCount/n)}<i aria-hidden="true"><em style={{width:r.baseFlipCount/n*100+'%'}}/></i></span></td><td>{pct(r.voteFlipCount/n)}</td>
          </tr>)}</tbody></table>
      </div>
      {ranked.length>6 && <button type="button" className="mw-expand" aria-expanded={all} onClick={()=>setAll(!all)}>{all?'Show top six':'Show all '+ranked.length+' months'}</button>}
      <div className="mw-case" aria-live="polite"><h3>{month(row.date)}</h3>
        <p>The original curve rule turns on in <strong>{whole.format(row.baseFlipCount)}</strong> of {whole.format(n)} paths. In {whole.format(row.levelFlipCount)}, risk reaches 30%. In another {whole.format(row.extraCount)}, rising risk and the yield-curve test trigger below that line. Confirmation withholds <strong>{whole.format(row.removedCount)}</strong> of those warnings.</p>
        <p className="li-note">Of this month’s flips, {whole.format(row.baseFlipOnBudgetFailureCount)} occur on paths exceeding an original false-alarm limit. The month’s warning is removed on {whole.format(row.removedOnGainCount)} of the {whole.format(trial.paired.gained)} newly passing paths. One path can include several such months.</p>
        {row.levelFlipCount > row.extraCount && row.baseFlipCount > 0 && <p className="li-note">{pct(row.voteFlipCount/row.baseFlipCount)} of this month’s simulated warnings survive confirmation. A reading just above the cutoff can still win a majority when historical spread adjustments cluster around zero.</p>}
      </div>
    </> : <p>No eligible quiet issue falls inside this risk band for the selected period.</p>}
  </section>;
}

function ProbabilityScores({trial}:{trial:MajorityTrial}) {
  const [period,setPeriod]=useState<MajorityPeriod>('all');
  const base=trial.baseline[period], old=trial.policies.base.windows[period], vote=trial.policies.vote.windows[period];
  return <section className="li-section"><div className="li-section-head"><h2>Probability errors and false alarms</h2>
    <div className="li-controls" role="group" aria-label="Score evaluation period">{periods.map(k=><button key={k} type="button" aria-pressed={period===k} onClick={()=>setPeriod(k)}>{periodNames[k]}</button>)}</div></div>
    <p>{month(base.windowStart)}–{month(base.windowEnd)} · {base.n} scored expansion issues, including {base.quietN} quiet months. Both policies score exactly the same repriced recession probabilities on each path. The vote changes the alarm decision.</p>
    <div className="li-scroll" role="region" aria-label="Probability errors and quiet warnings" tabIndex={0}>
      <table><thead><tr><th scope="col">Metric</th><th scope="col">Observed reference</th><th scope="col">5th percentile</th><th scope="col">Median</th><th scope="col">95th percentile</th></tr></thead>
        <tbody>{([
          ['Brier error',base.brier,old.brier,5],['Log loss',base.logLoss,old.logLoss,5],
          ['30% false-alert months',base.quietAlerts,old.levelQuiet,0],
          ['Curve-rule false-alert months',trial.months.filter(r=>r.target===0 && r.observedBase && (period==='all'||r.recent)).length,old.ruleQuiet,0],
          ['Confirmed false-alert months',trial.months.filter(r=>r.target===0 && r.observedVote && (period==='all'||r.recent)).length,vote.ruleQuiet,0],
        ] as const).map(([label,observed,q,digits])=><tr key={label}><th scope="row">{label}</th><td>{observed.toFixed(digits)}</td>{q.map((v,i)=><td key={i}>{v.toFixed(digits)}</td>)}</tr>)}</tbody>
      </table>
    </div>
    <p className="li-note">The guardrails compare the confirmed alarm to both the historical 30% count and the repriced 30% rule on each path. Percentiles summarize each metric separately.</p>
  </section>;
}

function EpisodeAudit({trial}:{trial:MajorityTrial}) {
  const may=trial.months.find(r=>r.date==='2000-05-01');
  const feb=trial.months.find(r=>r.date==='2019-02-01');
  const n=trial.paired.n;
  return <section className="li-section"><h2>Did any recession warning arrive later?</h2>
    <p>On observed yields the 30% rule led the 2001 recession by {trial.baseline.levelLead2001} months. The curve rule led by {trial.baseline.ruleLead2001}. The test also checks each recession episode for later warnings and complete misses.</p>
    <div className="li-scroll" role="region" aria-label="Episode timing on observed and simulated paths" tabIndex={0}>
      <table><thead><tr><th scope="col">Recession onset</th><th scope="col">Observed lead, curve</th><th scope="col">Observed lead, confirmed</th><th scope="col">Later with confirmation</th><th scope="col">Missed, curve</th><th scope="col">Missed, confirmed</th></tr></thead>
        <tbody>{trial.episodes.map(e=><tr key={e.onsetDate}><th scope="row">{month(e.onsetDate)}{e.coverage!=='full' && <small>Partial coverage</small>}</th><td>{lead(e.observedBaseLead)}</td><td>{lead(e.observedVoteLead)}</td><td>{pct(e.later/n)}</td><td>{pct(e.baseMisses/n)}</td><td>{pct(e.voteMisses/n)}</td></tr>)}</tbody>
      </table>
    </div>
    <p className="li-note">Observed leads are months before onset. Simulated timing compares the two policies on the same yield history.</p>
    {trial.policies.vote.gates.jointWithoutLostOtherLead && <p>Adding the requirement that other fully covered recessions also avoid any loss of advance warning leaves <strong>{pct(trial.policies.vote.gates.jointWithoutLostOtherLead.rate)}</strong> of paths passing the joint test.</p>}
    {may&&feb && <details className="mw-details"><summary>Votes at the May 2000 and February 2019 readings</summary><div className="mw-historical">
      {[may,feb].map(r=><div key={r.date}><h3>{month(r.date)}</h3><p>At observed risk {pct(r.probability)}, <strong>{whole.format(r.support.yes)} / {whole.format(r.support.total)}</strong> historical perturbations support the curve warning ({pct(r.support.rate)}). Original alarm {onOff(r.observedBase).toLowerCase()} · Confirmed alarm {onOff(r.observedVote).toLowerCase()}.</p></div>)}
    </div></details>}
  </section>;
}

function Criteria({trial}:{trial:MajorityTrial}) {
  const labels=[
    ['lead','Keep the May 2000 warning and its extra month'],['brierBoth','Brier error holds in both samples'],
    ['quietMatched','Stay within the repriced 30% counts'],['quietObserved','Stay within the observed 30% counts'],['quietBoth','Stay within both limits in both samples'],
    ['joint','Lead, Brier and both false-alarm limits'],['jointStrict','Also hold log loss in both samples'],
  ];
  return <section className="li-section"><h2>Which requirements improved?</h2>
    <p>Each path must keep at least eleven months of lead for 2001 and beat its own 30% rule by at least one month. In both samples Brier error must stay at or below the observed score. False alerts must stay within the repriced 30% count and the original count ({trial.baseline.all.quietAlerts} full sample, {trial.baseline.rolling120.quietAlerts} recent).</p>
    <div className="li-scroll" role="region" aria-label="Pass rates by policy and requirement" tabIndex={0}><table><thead><tr>
      <th scope="col">Requirement</th><th scope="col">Curve rule</th><th scope="col">With majority</th></tr></thead><tbody>
      {labels.map(([k,label])=><tr className={k==='joint'?'mw-highlight':undefined} key={k}><th scope="row">{label}</th><td>{pct(trial.policies.base.gates[k].rate)}</td><td>{pct(trial.policies.vote.gates[k].rate)}</td></tr>)}
    </tbody></table></div>
  </section>;
}

export default function MajorityWarning({trial}:{trial?:MajorityTrial}) {
  if (!trial) return <article className="li-research mw-view"><h1>Majority-confirmed warnings</h1><p>The calibrated replay is awaiting its first complete research update.</p></article>;
  const live=trial.latest;
  return <article className="li-research mw-view"><header className="li-title"><div><h1>Majority-confirmed warnings</h1>
    <p>Can an alert keep its month of advance warning before the 2001 recession if a majority of historical yield perturbations must support it?</p></div>
    <a className="li-download" href="/api/download?file=majority"><Download size={16} aria-hidden="true"/>Monthly flip evidence</a></header>
    <Comparison trial={trial}/><MonthRanking trial={trial}/><Criteria trial={trial}/><EpisodeAudit trial={trial}/><ProbabilityScores trial={trial}/>
    <section className="li-section"><h2>How the vote works</h2>
      <p>Start with that month’s model, base rate and four consecutive yield observations. The curve rule can warn when risk reaches 30% or when rising risk below 30% meets the existing yield-curve test. Apply each eligible four-month sequence of earlier bill and ten-year timing shifts to the readings and repeat the complete warning calculation.</p>
      <p>The confirmed rule requires an initial warning and support from strictly more than half of those historical sequences. Ties leave the alarm off. Each historical sequence carries equal weight. Each donor sequence must end before the first input month of the four-month forecast window. Every simulated month gets its own vote on the readings for that path. Outcomes enter only when evaluating issued warnings.</p>
      {live.available && live.probability!==null && live.support && <p>For the {month(live.issueDate)} issue, observed risk is <strong>{pct(live.probability)}</strong> conditional on expansion. {whole.format(live.support.yes)} of {whole.format(live.support.total)} historical sequences support an alert. The confirmed alarm is <strong>{onOff(live.voteAlert).toLowerCase()}</strong>.</p>}
      <p className="li-note">The original simulation and this paired comparison reuse the same {whole.format(trial.paired.n)} six-month-block histories. The paired interval measures finite simulation error under the chosen historical perturbation model. The second seed tests that sampling uncertainty on the same economy. Both samples overlap, and the 2:1 curve rule was selected after examining past recessions.</p>
      <div className="mw-links"><a href="#averagerisk">Test averaged probabilities</a><a href="#pathsimulation">Historical path simulation</a><a href="/api/download?file=majoritydraws">Paired path results CSV</a></div>
    </section></article>;
}
