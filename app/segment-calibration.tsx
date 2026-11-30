'use client';

import {useState} from 'react';
import {ChevronDown, Download} from 'lucide-react';
import type {SegmentOrigin, SegmentPeriod, SegmentTrial} from '../lib/segment-calibration-types';
import './leading-indicators.css';
import './segment-calibration.css';

const periods: SegmentPeriod[] = ['all','rolling120'];
const names = {all:'Full sample',rolling120:'Recent 10 years'};
const whole = new Intl.NumberFormat('en-US');
const monthName = new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const dayName = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
const month = (s:string) => monthName.format(new Date(s.slice(0,7)+'-01T12:00:00Z'));
const day = (s:string) => dayName.format(new Date(s.slice(0,10)+'T12:00:00Z'));
const pct = (p:number,digits=2) => (100*p).toFixed(digits)+'%';
const signed = (x:number,digits:number) => (x<0?'−':x>0?'+':'')+Math.abs(x).toFixed(digits);
const pts = (p:number,digits=2) => signed(100*p,digits)+' pp';
const alarm = (a:boolean|null) => a===null?'unavailable':a?'on':'off';
const lead = (n:number|null) => n===null?'Missed':String(n);
const bandName = (lo:number,hi:number) => pct(lo,0)+' to '+(hi<1?'under ':'')+pct(hi,0);

function JointResult({trial}:{trial:SegmentTrial}) {
  const {majority,calibrated}=trial.policies;
  const {paired,replication}=trial;
  const joint=calibrated.gates.joint;
  const stricter=calibrated.gates.jointWithPairedBrier;
  return <section className="sc-overview" aria-label="Joint calibration result">
    <div><h2>Paths passing all original conditions</h2>
      <strong className="sc-hero-rate">{pct(joint.rate)}</strong>
      <div>{whole.format(joint.passed)} of {whole.format(joint.n)} histories with calibrated forecasts</div>
      <p>Majority confirmation passes <strong>{pct(majority.gates.joint.rate)}</strong>. The paired change is <strong>{pts(paired.delta,3)}</strong>.</p>
    </div>
    <div><h2>Do both probability scores improve?</h2>
      <p><strong>{whole.format(stricter.passed)} of {whole.format(stricter.n)} paths ({pct(stricter.rate)})</strong> meet the original conditions and also achieve lower Brier error than majority confirmation on the same path in both windows.</p>
      <p className="li-note">Calibration gains {whole.format(paired.gained)} joint passes and loses {whole.format(paired.lost)}. The 95% simulation interval for the change runs from {pts(paired.interval[0],3)} to {pts(paired.interval[1],3)}. On {whole.format(replication.n)} fresh paths the joint rate moves from {pct(replication.majorityJoint.rate)} to {pct(replication.calibratedJoint.rate)}.</p>
    </div>
  </section>;
}

function IssueEvidence({r,trial}:{r:SegmentOrigin;trial:SegmentTrial}) {
  const band=r.bandIndex, edges=trial.spec.edges;
  return <div className="sc-detail" aria-live="polite"><h3>{month(r.date)} forecast</h3>
    <p>The original model assigned <strong>{pct(r.probability)}</strong> to an onset in the next year. Calibration gave <strong>{pct(r.calibratedProbability)}</strong> ({pts(r.probabilityChange)}). The majority-confirmed alarm was {alarm(r.majorityAlert)} and the calibrated alarm was {alarm(r.calibratedAlert)}.</p>
    {band!==null && <p>Of {whole.format(r.trainingN)} eligible historical forecasts, <strong>{whole.format(r.bandN??0)}</strong> fell in the {bandName(edges[band],edges[band+1])} band.
      {r.bandN && r.bandMeanRaw!==null ? <> Their mean original risk was {pct(r.bandMeanRaw)} and {r.bandPositives} of {r.bandN} were followed by a recession onset. The shrunk correction was {pts(r.bandResidualCorrection??0)}.</> : <> An empty band applies a zero correction.</>}</p>}
    {r.lastTrainingIssue && r.lastTrainingKnownDate && <p className="li-note">The most recent forecast admitted to the training set was issued in {month(r.lastTrainingIssue)}. The latest information date among all admitted labels was {day(r.lastTrainingKnownDate)}.</p>}
  </div>;
}

function PreOnset({trial}:{trial:SegmentTrial}) {
  const [episode,setEpisode]=useState('all');
  const [selected,setSelected]=useState<string|null>(null);
  const [showAll,setShowAll]=useState(false);
  const cases=trial.months.filter(r=>r.target===1);
  const sorted=cases.filter(r=>episode==='all'||r.onsetDate===episode)
    .sort((a,b)=>a.probability-b.probability || a.date.localeCompare(b.date));
  const visible=showAll?sorted:sorted.slice(0,6);
  const chosen=visible.find(r=>r.date===selected)??visible[0];
  return <section className="li-section" aria-label="Underpredicted pre-onset months"><div className="li-section-head">
    <h2>Lowest forecasts before a recession</h2>
    <label className="sc-selector">Recession onset
      <span className="sc-select-wrap"><select value={episode} onChange={e=>{setEpisode(e.target.value);setSelected(null);setShowAll(false);}}>
        <option value="all">All onsets</option>{trial.episodes.map(e=><option value={e.onsetDate} key={e.onsetDate}>{month(e.onsetDate)}</option>)}
      </select><ChevronDown size={14} aria-hidden="true"/></span>
    </label></div>
    <p>Among {cases.length} expansion forecasts followed by an onset in the next twelve months, the lowest original probabilities have the largest squared errors. Several monthly forecasts can refer to the same recession. A single realized event provides one outcome for scoring a probability.</p>
    <div className="li-scroll" role="region" aria-label="Pre-onset forecast ranking" tabIndex={0}>
      <table className="sc-ranked"><thead><tr><th scope="col">Issue month</th><th scope="col">Onset</th><th scope="col">Months ahead</th><th scope="col">Original risk</th><th scope="col">Calibrated risk</th><th scope="col">Original squared error</th></tr></thead>
        <tbody>{visible.map(r=><tr key={r.date} className={chosen?.date===r.date?'sc-selected':undefined}><th scope="row"><button className="sc-month" type="button" aria-pressed={r.date===chosen?.date} onClick={()=>setSelected(r.date)}>{month(r.date)}</button></th><td>{r.onsetDate?month(r.onsetDate):'Unavailable'}</td><td>{r.monthsToOnset??'—'}</td><td>{pct(r.probability)}</td><td>{pct(r.calibratedProbability)}</td><td>{((1-r.probability)**2).toFixed(4)}</td></tr>)}</tbody>
      </table>
    </div>
    {sorted.length>6 && <button className="sc-show" type="button" aria-expanded={showAll} onClick={()=>setShowAll(!showAll)}>{showAll?'Show six lowest':'Show all '+sorted.length+' months'}</button>}
    {chosen && <IssueEvidence r={chosen} trial={trial}/>}
  </section>;
}

function Scores({trial}:{trial:SegmentTrial}) {
  const [simulated,setSimulated]=useState(false);
  const {calibrated,majority}=trial.policies;
  const recent=trial.months.filter(r=>r.recent);
  const bands=trial.spec.edges.slice(0,-1).map((lower,index)=>{
    const issues=recent.filter(r=>r.bandIndex===index);
    return {lower,upper:trial.spec.edges[index+1],issues,
      onsets:issues.filter(r=>r.target===1).length,
      contribution:issues.reduce((sum,r)=>sum+r.brierChange,0)/recent.length};
  }).filter(b=>b.issues.length);
  const costliest=[...bands].sort((a,b)=>b.contribution-a.contribution)[0];
  return <section className="li-section"><div className="li-section-head"><h2>Brier error by evaluation window</h2>
    <div className="li-controls" role="group" aria-label="Yield readings for calibration scores">
      <button type="button" aria-pressed={!simulated} onClick={()=>setSimulated(false)}>Observed yields</button>
      <button type="button" aria-pressed={simulated} onClick={()=>setSimulated(true)}>Simulated yields</button></div></div>
    <p>Brier error is the mean squared difference between each probability and the eventual zero-or-one outcome. A negative change means the forecasts came closer to the observed outcomes.</p>
    {simulated ? <div className="li-scroll" role="region" aria-label="Paired simulated calibration scores" tabIndex={0}><table><thead><tr><th scope="col">Window</th><th scope="col">Majority median</th><th scope="col">Calibrated median</th><th scope="col">Median paired change</th><th scope="col">Paths with lower error</th></tr></thead><tbody>
      {periods.map(k=><tr key={k}><th scope="row">{names[k]}</th><td>{majority.windows[k].brier[1].toFixed(6)}</td><td>{calibrated.windows[k].brier[1].toFixed(6)}</td><td>{signed(calibrated.windows[k].pairedBrierDelta[1],6)}</td><td>{pct(calibrated.gates[k==='all'?'pairedBrierAll':'pairedBrierRecent'].rate)}</td></tr>)}</tbody></table></div>
    : <><div className="li-scroll" role="region" aria-label="Observed calibration scores" tabIndex={0}><table className="sc-observed"><thead><tr><th scope="col">Window</th><th scope="col">Issues</th><th scope="col">Original Brier</th><th scope="col">Calibrated Brier</th><th scope="col">Change</th></tr></thead><tbody>
      {periods.map(k=>{const w=trial.observed[k];return <tr key={k}><th scope="row">{names[k]}<small>{month(trial.baseline[k].windowStart)}–{month(trial.baseline[k].windowEnd)}</small></th><td>{w.n}</td><td>{w.rawBrier.toFixed(6)}</td><td>{w.calibratedBrier.toFixed(6)}</td><td>{signed(w.brierChange,6)}</td></tr>;})}</tbody></table></div>
      {costliest && costliest.contribution>0 && <p>In the recent decade, the {bandName(costliest.lower,costliest.upper)} band added the most to Brier error. Just {costliest.onsets} of its {costliest.issues.length} forecasts were followed by an onset. This band contributed <strong>{signed(costliest.contribution,6)}</strong> to the overall change of {signed(trial.observed.rolling120.brierChange,6)}.</p>}
      <details className="sc-disclosure"><summary>Recent Brier contributions by original risk band</summary>
        <p className="li-note">Forecasts are grouped by the original probability at issue. Each band’s contribution divides its total change in squared error by all {recent.length} forecasts in the recent evaluation window.</p>
        <div className="li-scroll" role="region" aria-label="Recent calibration performance by original risk band" tabIndex={0}><table><thead><tr><th scope="col">Original risk band</th><th scope="col">Issues</th><th scope="col">Onsets within a year</th><th scope="col">Mean original risk</th><th scope="col">Mean calibrated risk</th><th scope="col">Brier contribution</th></tr></thead><tbody>
          {bands.map(b=><tr key={b.lower}><th scope="row">{bandName(b.lower,b.upper)}</th><td>{b.issues.length}</td><td>{b.onsets} ({pct(b.onsets/b.issues.length)})</td><td>{pct(b.issues.reduce((sum,r)=>sum+r.probability,0)/b.issues.length)}</td><td>{pct(b.issues.reduce((sum,r)=>sum+r.calibratedProbability,0)/b.issues.length)}</td><td>{signed(b.contribution,6)}</td></tr>)}</tbody></table></div>
      </details>
      <details className="sc-disclosure"><summary>Quiet months and pre-onset months</summary><p className="li-note">Each group’s change in squared error is divided by the total number of forecasts in its window. Both contributions add to the overall Brier change before rounding.</p>
        <div className="li-scroll" role="region" aria-label="Contributions to Brier error" tabIndex={0}><table><thead><tr><th scope="col">Window</th><th scope="col">No onset in next year</th><th scope="col">Onset in next year</th></tr></thead><tbody>{periods.map(k=>{const w=trial.observed[k];return <tr key={k}><th scope="row">{names[k]}</th><td>{signed(w.quietContribution,6)} ({w.quietN} issues)</td><td>{signed(w.onsetContribution,6)} ({w.onsetN} issues)</td></tr>;})}</tbody></table></div>
      </details></>}
    <p>Across the same simulated histories, both windows’ Brier scores improve on <strong>{whole.format(calibrated.gates.pairedBrierBoth.passed)} of {whole.format(trial.paired.n)} paths</strong>.</p>
  </section>;
}

const requirements=[
  ['lead','Preserve the extra month before the 2001 onset'],
  ['brierBoth','Hold both Brier scores against observed yields'],
  ['quietObserved','Respect both original 30% false-alarm counts'],
  ['quietMatched','Respect both same-path 30% false-alarm counts'],
  ['quietBoth','Meet both sets of false-alarm limits'],
  ['joint','Pass all original conditions'],
  ['jointPairedOnly','Keep the lead and false-alarm limits, and lower both same-path scores'],
  ['jointWithPairedBrier','Also strictly lower both same-path Brier errors'],
] as const;

function Warnings({trial}:{trial:SegmentTrial}) {
  const {majority,scoreOnly,calibrated}=trial.policies;
  const may=trial.months.find(r=>r.date==='2000-05-01');
  return <section className="li-section"><h2>What changed the pass rate?</h2>
    <p>The score-only control uses calibrated probabilities with the existing warning dates. The final column also applies the 30% threshold and three-month rise test to calibrated probabilities and retains the original majority vote.</p>
    <div className="li-scroll" role="region" aria-label="Conditions for calibrated forecasts" tabIndex={0}><table className="sc-gates">
      <thead><tr><th scope="col">Requirement</th><th scope="col">Majority confirmation</th><th scope="col">Calibrated scores only</th><th scope="col">Calibrated scores and alarms</th></tr></thead>
      <tbody>{requirements.map(([key,label])=><tr key={key} className={key==='joint'?'sc-key-row':undefined}><th scope="row">{label}</th>{[majority,scoreOnly,calibrated].map((p,i)=><td key={i}>{pct(p.gates[key].rate)}</td>)}</tr>)}</tbody></table></div>
    <p className="li-note">The original test requires the May 2000 warning to lead by at least eleven months, at least one month earlier than that path’s raw 30% threshold. In each window, Brier must meet the historical unperturbed score. False alarms must meet both the observed count and the raw 30% count on that simulated path.</p>
    <h3>False alarms on observed yields</h3><div className="li-scroll" role="region" aria-label="Observed false-alert months" tabIndex={0}><table className="sc-quiet"><thead><tr><th scope="col">Window</th><th scope="col">30% limit</th><th scope="col">Majority</th><th scope="col">Calibrated</th></tr></thead>
      <tbody>{periods.map(k=>{const w=trial.observed[k];return <tr key={k}><th scope="row">{names[k]}</th><td>{w.levelQuiet}</td><td>{w.rawQuiet}</td><td>{w.calibratedQuiet}</td></tr>;})}</tbody></table></div>
    <h3>First warning before each recession</h3>
    {may && <p>In May 2000 calibration moved the estimated probability from {pct(may.probability)} to {pct(may.calibratedProbability)}. The majority alarm was {alarm(may.majorityAlert)} and the calibrated alarm was {alarm(may.calibratedAlert)}.</p>}
    <div className="li-scroll" role="region" aria-label="Lead and missed recession warnings" tabIndex={0}><table className="sc-episodes"><thead><tr><th scope="col">Onset</th><th scope="col">30% lead</th><th scope="col">Majority lead</th><th scope="col">Calibrated lead</th><th scope="col">Later on path</th><th scope="col">Missed on path</th></tr></thead>
      <tbody>{trial.episodes.map(e=><tr key={e.onsetDate}><th scope="row">{month(e.onsetDate)}{e.coverage!=='full' && <small>Partial coverage</small>}</th><td>{lead(e.observedLevelLead)}</td><td>{lead(e.observedMajorityLead)}</td><td>{lead(e.observedCalibratedLead)}</td><td>{pct(e.later/trial.paired.n)}</td><td>{pct(e.calibratedMisses/trial.paired.n)}</td></tr>)}</tbody></table></div>
    <p className="li-note">Leads are months before onset using observed yields. The last two columns show fractions of simulated histories, counting a missed calibrated warning as later when the original rule gave a warning.</p>
  </section>;
}

function EarnedCorrection({trial}:{trial:SegmentTrial}) {
  const test=trial.earnedCalibration;
  if (!test) return null;
  const joint=test.gates.joint, strict=test.gates.jointWithPairedBrier;
  const may=trial.months.find(r=>r.date==='2000-05-01');
  const episode=test.episodes.find(e=>e.onsetDate===may?.onsetDate);
  const current=test.latest;
  return <section className="li-section"><h2>Do earlier scoring gains justify a correction?</h2>
    <p>This exploratory safeguard checks the primary correction’s track record within each band. For each earlier forecast whose outcome is now publicly resolved, score the correction that could actually have been issued then. Apply the band’s new correction only if those earlier corrections reduced total squared error. An empty record or a tie keeps the original risk.</p>
    <div className="li-scroll" role="region" aria-label="Performance of corrections earned on earlier forecasts" tabIndex={0}><table><thead><tr><th scope="col">Window</th><th scope="col">Original Brier</th><th scope="col">With safeguard</th><th scope="col">Change</th><th scope="col">False-alert months</th><th scope="col">30% limit</th></tr></thead><tbody>
      {periods.map(k=>{const w=test.observed[k];return <tr key={k}><th scope="row">{names[k]}</th><td>{w.rawBrier.toFixed(6)}</td><td>{w.calibratedBrier.toFixed(6)}</td><td>{signed(w.brierChange,6)}</td><td>{w.calibratedQuiet}</td><td>{w.levelQuiet}</td></tr>;})}</tbody></table></div>
    <p>The safeguard passes the original joint test on <strong>{whole.format(joint.passed)} of {whole.format(joint.n)} paths ({pct(joint.rate)})</strong>, compared with {pct(trial.policies.majority.gates.joint.rate)} for majority confirmation. {whole.format(strict.passed)} paths also improve both same-path Brier scores. On the {whole.format(test.replication.n)}-path replication, the safeguard passes {pct(test.replication.calibratedJoint.rate)} and majority confirmation passes {pct(test.replication.majorityJoint.rate)}.</p>
    {episode && <p className="li-note">Before the 2001 onset, the observed first warning led by {lead(episode.observedCalibratedLead)} months with the safeguard, {lead(episode.observedMajorityLead)} under majority confirmation and {lead(episode.observedLevelLead)} at the raw 30% threshold. The extra-month condition passes on {pct(test.gates.lead.rate)} of simulated paths.</p>}
    <details className="sc-disclosure"><summary>Which bands earned a correction for {month(trial.latest.issueDate)}?</summary>
      <p>{test.activeBands} of {test.bands.length} bands have a favorable past score on the eligible record of {whole.format(test.trainingN)} forecast months.
        {current.probability!==null && current.calibratedProbability!==null && <> The current raw risk is {pct(current.probability)}. {current.probability===current.calibratedProbability?'The safeguard retains that probability.':'The safeguarded risk is '+pct(current.calibratedProbability)+'.'}</>}</p>
      <div className="li-scroll" role="region" aria-label="Historical score evidence for each correction" tabIndex={0}><table><thead><tr><th scope="col">Risk band</th><th scope="col">Settled issues</th><th scope="col">Past change in total squared error</th><th scope="col">Primary correction</th><th scope="col">Applied correction</th></tr></thead><tbody>
        {test.bands.map(b=><tr key={b.index}><th scope="row">{bandName(b.lower,b.upper)}</th><td>{b.n}</td><td>{signed(b.priorBrierChangeSum,5)}</td><td>{pts(b.primaryCorrection)}</td><td>{pts(b.correction)}</td></tr>)}</tbody></table></div>
    </details>
  </section>;
}

export default function SegmentCalibration({trial}:{trial?:SegmentTrial}) {
  if (!trial) return <article className="li-research sc-view"><h1>Calibrating recession risk by forecast band</h1><p>The first complete calibration replay is pending.</p></article>;
  const {latest,spec}=trial;
  const delayed=trial.completeCycles.episodes.filter(e=>e.later>0).sort((a,b)=>b.later-a.later)[0];
  return <article className="li-research sc-view"><header className="li-title"><div><h1>Calibrating recession risk by forecast band</h1>
    <p>Can earlier forecasts with publicly resolved outcomes correct low recession probabilities and preserve the first warning?</p></div>
    <a className="li-download" href="/api/download?file=segmentcal"><Download size={16} aria-hidden="true"/>Monthly calibration evidence</a></header>
    <JointResult trial={trial}/><PreOnset trial={trial}/><Scores trial={trial}/><Warnings trial={trial}/>
    <section className="li-section"><h2>Does incomplete cycle coverage change the result?</h2>
      <p>This exploratory check admits a certified expansion into calibration only after every monthly forecast from the month after the previous trough through the peak is available and its final twelve-month horizon has elapsed. The first forecast begins partway through the expansion preceding the 1990 recession. Its months still count in evaluation.</p>
      <div className="li-scroll" role="region" aria-label="Complete-expansion sensitivity" tabIndex={0}><table><thead><tr><th scope="col">Training archive</th><th scope="col">Full Brier change</th><th scope="col">Recent Brier change</th><th scope="col">Original joint pass</th><th scope="col">Also lower both paired Briers</th></tr></thead><tbody>
        <tr><th scope="row">Individual eligible months</th>{periods.map(k=><td key={k}>{signed(trial.observed[k].brierChange,6)}</td>)}<td>{pct(trial.policies.calibrated.gates.joint.rate)}</td><td>{pct(trial.policies.calibrated.gates.jointWithPairedBrier.rate)}</td></tr>
        <tr><th scope="row">Fully covered expansions</th>{periods.map(k=><td key={k}>{signed(trial.completeCycles.observed[k].brierChange,6)}</td>)}<td>{pct(trial.completeCycles.gates.joint.rate)}</td><td>{pct(trial.completeCycles.gates.jointWithPairedBrier.rate)}</td></tr>
      </tbody></table></div>
      {delayed && <p>The {month(delayed.onsetDate)} onset had the most paths with a later first warning under this restriction. On observed yields, the lead went from {lead(delayed.observedMajorityLead)} to {lead(delayed.observedCalibratedLead)} months. The first warning was later on <strong>{whole.format(delayed.later)} of {whole.format(trial.paired.n)} paths</strong>.</p>}
      <p className="li-note">Brier changes compare with the original majority forecasts on observed yields. The joint rates use the same simulated histories. For the current issue the complete-expansion archive contains {trial.completeCycles.trainingN} forecasts from {trial.completeCycles.cycleCount} complete expansions.</p>
    </section>
    <EarnedCorrection trial={trial}/>
    <section className="li-section"><h2>What was known at forecast time?</h2>
      <p>Group earlier forecasts by their original risk. In each band, subtract the mean forecast from the observed onset frequency and multiply by the number of eligible forecasts divided by that count plus {spec.priorN}. Add the resulting correction to the new probability. A sparsely observed band gets a smaller adjustment and an empty band retains the original forecast.</p>
      <p>Every training forecast must have completed its twelve-month horizon. To establish that it was issued during an expansion, use only expansions bounded by a trough and a subsequent peak already announced by NBER before the new issue month. Labels for an ongoing expansion can enter only after the public dating evidence becomes available. Each forecast’s calibration table stays fixed while the Treasury paths are perturbed.</p>
      {latest.available && latest.probability!==null && latest.calibratedProbability!==null && <p>For {month(latest.issueDate)}, the majority benchmark gives <strong>{pct(latest.probability)}</strong> conditional risk of an onset in {month(latest.forecastStart)}–{month(latest.forecastEnd)}. The experimental calibrated estimate is <strong>{pct(latest.calibratedProbability)}</strong>, and its alarm is {alarm(latest.calibratedAlert)}.</p>}
      <details className="sc-disclosure"><summary>Training evidence for the {month(latest.issueDate)} issue</summary>
        <div className="li-scroll" role="region" aria-label="Current calibration bands" tabIndex={0}><table><thead><tr><th scope="col">Original risk band</th><th scope="col">Eligible issues</th><th scope="col">Onsets within a year</th><th scope="col">Mean forecast</th><th scope="col">Correction</th></tr></thead><tbody>
          {latest.bands.map(b=><tr key={b.index}><th scope="row">{bandName(b.lower,b.upper)}</th><td>{b.n}</td><td>{b.positives}</td><td>{b.meanRaw===null?'—':pct(b.meanRaw)}</td><td>{pts(b.correction)}</td></tr>)}</tbody></table></div>
      </details>
      <p className="li-note">Economic inputs use revised data. Twelve-month outcomes overlap, and multiple forecasts can share one recession. The separate seed reuses the same recession episodes. Simulation intervals measure uncertainty from drawing yield paths under this design.</p>
      <div className="sc-links"><a href="#highrisk">Examine high-risk signals</a><a href={spec.sourceUrl}>NBER announcement chronology</a><a href="#majority">Majority confirmation</a><a href="/api/download?file=segmentdraws">Paired path results CSV</a></div>
    </section>
  </article>;
}
