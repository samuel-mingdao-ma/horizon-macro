'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {AveragePeriod, AverageRiskTrial} from '../lib/average-risk-types';
import type {PassRate} from '../lib/path-simulation-types';
import './leading-indicators.css';
import './average-risk.css';

const whole = new Intl.NumberFormat('en-US');
const months = new Intl.DateTimeFormat('en-US', {month: 'short', year: 'numeric', timeZone: 'UTC'});
const periods: AveragePeriod[] = ['all', 'rolling120'];
const periodName = {all: 'Full sample', rolling120: 'Recent 10 years'};

function month(date: string) {
  return months.format(new Date(date.slice(0, 7) + '-01T12:00:00Z'));
}

function percent(value: number, digits = 2) {
  return (100 * value).toFixed(digits) + '%';
}

function signed(value: number, digits = 8) {
  if (value === 0) return '0';
  const magnitude = Math.abs(value);
  const shown = magnitude < 0.5 * 10 ** -digits ? magnitude.toExponential(2) : magnitude.toFixed(digits);
  return (value > 0 ? '+' : '−') + shown;
}

function pp(rate: number, digits = 3) {
  return signed(rate * 100, digits) + ' pp';
}

function direction(change: number) {
  return change < 0 ? 'falls' : change > 0 ? 'rises' : 'holds steady';
}

function fraction(tally: PassRate) {
  return whole.format(tally.passed) + ' of ' + whole.format(tally.n) + ' (' + percent(tally.rate) + ')';
}

function Overview({trial}: {trial: AverageRiskTrial}) {
  const {majority, average} = trial.policies;
  const {paired, replication} = trial;
  return <section className="ar-overview" aria-label="Paired evaluation of probability averaging">
    <div>
      <h2>Paths passing all conditions</h2>
      <strong className="ar-rate">{percent(average.gates.joint.rate)}</strong>
      <div className="ar-path-caption">{whole.format(average.gates.joint.passed)} of {whole.format(paired.n)} with averaged probabilities</div>
      <p>On observed yields, full-sample Brier error <strong>{direction(trial.observed.all.brierChange)}</strong> and recent-decade error <strong>{direction(trial.observed.rolling120.brierChange)}</strong>.</p>
      <p className="li-note">Majority confirmation alone passes {percent(majority.gates.joint.rate)}. The paired change is <strong>{pp(paired.delta)}</strong> with a 95% simulation interval of {pp(paired.interval[0])} to {pp(paired.interval[1])}.</p>
    </div>
    <div>
      <h2>Which paths changed?</h2>
      <dl>{([
        ['Both methods pass', paired.both],
        ['Pass only with averaging', paired.gained],
        ['Pass only with majority confirmation', paired.lost],
        ['Neither passes', paired.neither],
      ] as const).map(([label, n]) =>
        <div className="ar-path-detail" key={label}><dt>{label}</dt><dd>{whole.format(n)}</dd></div>
      )}</dl>
      <p className="li-note">On {whole.format(replication.n)} new paths, majority confirmation passes {percent(replication.majorityJoint.rate)} and averaging passes {percent(replication.averageJoint.rate)} ({pp(replication.paired.delta)}).</p>
    </div>
  </section>;
}

function BrierScores({trial}: {trial: AverageRiskTrial}) {
  const [simulated, setSimulated] = useState(false);
  const {average, majority} = trial.policies;
  const recent = trial.observed.rolling120;
  return <section className="li-section">
    <div className="li-section-head"><h2>Does averaging reduce Brier error?</h2>
      <div className="li-controls" role="group" aria-label="Yield readings for probability scores">
        <button type="button" aria-pressed={!simulated} onClick={() => setSimulated(false)}>Observed yields</button>
        <button type="button" aria-pressed={simulated} onClick={() => setSimulated(true)}>Simulated yields</button>
      </div>
    </div>
    {simulated ? <>
      <p>Every comparison uses the same issue months and Treasury path. A negative change means averaging brought the probabilities closer to the subsequent outcomes.</p>
      <div className="li-scroll" role="region" tabIndex={0} aria-label="Paired simulated Brier differences">
        <table className="ar-distribution-table"><thead><tr><th scope="col">Evaluation window</th><th scope="col">Majority median</th><th scope="col">Averaged median</th><th scope="col">Median paired change</th><th scope="col">Paths improved</th></tr></thead>
          <tbody>{periods.map(k => {
            const before = majority.windows[k], after = average.windows[k];
            const better = k === 'all' ? average.gates.pairedBrierAll : average.gates.pairedBrierRecent;
            return <tr key={k}><th scope="row">{periodName[k]}</th><td>{before.brier[1].toFixed(8)}</td><td>{after.brier[1].toFixed(8)}</td><td>{signed(after.pairedBrierDelta[1])}</td><td>{percent(better.rate)}</td></tr>;
          })}</tbody>
        </table>
      </div>
      <p className="li-note">The middle 90% of paired changes span {signed(average.windows.all.pairedBrierDelta[0])} to {signed(average.windows.all.pairedBrierDelta[2])} in the full sample and {signed(average.windows.rolling120.pairedBrierDelta[0])} to {signed(average.windows.rolling120.pairedBrierDelta[2])} in the recent decade. The three medians are calculated separately.</p>
    </> : <>
      <p>Each forecast estimates the chance of a recession starting in the next twelve months, conditional on expansion at issue. Brier error is the mean squared difference between that probability and the eventual zero-or-one outcome. Lower is better.</p>
      <div className="li-scroll" role="region" tabIndex={0} aria-label="Brier scores on observed yields">
        <table className="ar-scores-table"><thead><tr><th scope="col">Evaluation window</th><th scope="col">Scored issues</th><th scope="col">Original Brier</th><th scope="col">Averaged Brier</th><th scope="col">Brier change</th></tr></thead>
          <tbody>{periods.map(k => {
            const row = trial.observed[k], baseline = trial.baseline[k];
            return <tr key={k}><th scope="row">{periodName[k]}<small>{month(baseline.windowStart)}–{month(baseline.windowEnd)}</small></th><td>{whole.format(row.n)}</td><td>{row.rawBrier.toFixed(8)}</td><td>{row.averageBrier.toFixed(8)}</td><td>{signed(row.brierChange)}</td></tr>;
          })}</tbody>
        </table>
      </div>
      <p className="li-note">In the recent decade, mean squared error {direction(recent.quietContribution)} for the {recent.quietN} issues with no onset in the following year and {direction(recent.onsetContribution)} for the {recent.onsetN} issues followed by an onset.</p>
      <details className="ar-disclosure"><summary>Which outcomes explain the change?</summary>
        <p className="li-note">Each contribution sums the change in squared error for its group and divides by the total number of issues in that window. The two contributions add to the window’s Brier change before rounding.</p>
        <div className="li-scroll" role="region" aria-label="Observed Brier contributions" tabIndex={0}>
          <table className="ar-origin-table"><thead><tr><th scope="col">Evaluation window</th><th scope="col">No onset in next year</th><th scope="col">Onset in next year</th><th scope="col">Total change</th></tr></thead>
            <tbody>{periods.map(k => {
              const row = trial.observed[k];
              return <tr key={k}><th scope="row">{periodName[k]}</th><td>{signed(row.quietContribution)} ({row.quietN} issues)</td><td>{signed(row.onsetContribution)} ({row.onsetN} issues)</td><td>{signed(row.brierChange)}</td></tr>;
            })}</tbody>
          </table>
        </div>
      </details>
    </>}
      <p>On the same simulated paths, the full-sample Brier improves in <strong>{percent(average.gates.pairedBrierAll.rate)}</strong> of cases and the recent-decade Brier improves in <strong>{percent(average.gates.pairedBrierRecent.rate)}</strong>. Both improve on <strong>{fraction(average.gates.pairedBrierBoth)}</strong> paths.</p>
  </section>;
}

const gateLabels = [
  ['lead', 'Keep the extra month before 2001'],
  ['brierBoth', 'Brier holds against observed yields in both windows'],
  ['quietObserved', 'Stay within observed 30% false-alarm counts'],
  ['quietMatched', 'Stay within each path’s 30% false-alarm counts'],
  ['quietBoth', 'Meet both false-alarm limits in both windows'],
  ['joint', 'Pass all original conditions'],
  ['jointWithPairedBrier', 'Also strictly improve both paired Brier scores'],
] as const;

function Conditions({trial}: {trial: AverageRiskTrial}) {
  const {majority, scoreOnly, average} = trial.policies;
  const added = trial.months.reduce((total, row) => total + row.averageAddedAlerts, 0);
  const removed = trial.months.reduce((total, row) => total + row.averageRemovedAlerts, 0);
  return <section className="li-section">
    <h2>What changes the joint result?</h2>
    <p>The middle column scores averaged probabilities while keeping all majority-confirmed alarms fixed. The last column also applies the alarm’s level and three-month rise tests to the averaged probabilities.</p>
    <div className="li-scroll" role="region" aria-label="Conditions by scoring and warning policy" tabIndex={0}>
      <table className="ar-gates-table"><thead><tr><th scope="col">Requirement</th><th scope="col">Majority confirmation</th><th scope="col">Average scores only</th><th scope="col">Average scores and alarms</th></tr></thead>
        <tbody>{gateLabels.map(([key, label]) =>
          <tr key={key} className={key === 'joint' ? 'ar-result-row' : undefined}>
            <th scope="row">{label}</th>{[majority, scoreOnly, average].map((policy, i) =>
              <td key={i}>{percent(policy.gates[key].rate)}</td>)}
          </tr>
        )}</tbody>
      </table>
    </div>
    <p className="li-note">The original joint test requires a May 2000 alert at least eleven months ahead and at least one month before that path’s original 30% threshold. Both Brier scores must meet the original, unperturbed references. Quiet-month warnings in each sample must stay within the observed count and the corresponding path’s original 30% count.</p>
    <p>On observed yields, the full sample has <strong>{trial.observed.all.averageQuiet}</strong> averaged false alerts against a cap of {trial.observed.all.levelQuiet}. The recent decade has <strong>{trial.observed.rolling120.averageQuiet}</strong> against {trial.observed.rolling120.levelQuiet}.</p>
    <p>Across {whole.format(trial.months.length)} scored issues and {whole.format(trial.paired.n)} paths, recalculating the alarms adds <strong>{whole.format(added)}</strong> warnings and removes <strong>{whole.format(removed)}</strong> relative to majority confirmation. Each issue on each path counts once.</p>
  </section>;
}

function DirectionSensitivity({trial}: {trial: AverageRiskTrial}) {
  const {majority, average, symmetric} = trial.policies;
  return <section className="li-section">
    <h2>Does the direction of the timing shift matter?</h2>
    <p>The primary experiment retains the signed historical changes in bill and ten-year yields. An exploratory comparison gives each observed four-month sequence and its exact sign reversal equal weight in the probability average. Both use the original majority vote for confirmation.</p>
    <div className="li-scroll" role="region" aria-label="Sensitivity to timing shift direction" tabIndex={0}>
      <table className="ar-scores-table"><thead><tr><th scope="col">Treatment of shifts</th><th scope="col">Full Brier change</th><th scope="col">Recent Brier change</th><th scope="col">Joint pass rate</th><th scope="col">Joint with both Brier gains</th></tr></thead>
        <tbody>
          <tr><th scope="row">Majority confirmation</th><td>0</td><td>0</td><td>{percent(majority.gates.joint.rate)}</td><td>{percent(majority.gates.jointWithPairedBrier.rate)}</td></tr>
          <tr><th scope="row">Historical direction</th><td>{signed(trial.observed.all.brierChange)}</td><td>{signed(trial.observed.rolling120.brierChange)}</td><td>{percent(average.gates.joint.rate)}</td><td>{percent(average.gates.jointWithPairedBrier.rate)}</td></tr>
          <tr><th scope="row">Both directions equally</th><td>{signed(trial.observed.all.symmetricBrierChange)}</td><td>{signed(trial.observed.rolling120.symmetricBrierChange)}</td><td>{percent(symmetric.gates.joint.rate)}</td><td>{percent(symmetric.gates.jointWithPairedBrier.rate)}</td></tr>
        </tbody>
      </table>
    </div>
    <p className="li-note">The first two changes compare Brier scores on observed yields. The last column adds strict improvement over the majority probabilities on the same path in both windows. Reversing the signs assumes early and late timing shifts are equally plausible.</p>
  </section>;
}

function Episodes({trial}: {trial: AverageRiskTrial}) {
  const may = trial.months.find(r => r.date === '2000-05-01');
  const showLead = (lead: number | null) => lead === null ? 'Missed' : String(lead);
  return <section className="li-section">
    <h2>Recession warning lead</h2>
    {may && may.probability !== null && may.averageProbability !== null && <p>In May 2000 the original recession probability was <strong>{percent(may.probability, 4)}</strong>. Averaging across {whole.format(may.donors)} historical rate sequences gave <strong>{percent(may.averageProbability, 4)}</strong>. The majority alarm was {may.majorityAlert ? 'on' : 'off'} and the averaged alarm was {may.averageAlert ? 'on' : 'off'}.</p>}
    <div className="li-scroll" role="region" aria-label="Recession warning timing by episode" tabIndex={0}>
      <table className="ar-episodes-table"><thead><tr><th scope="col">Recession onset</th><th scope="col">30% lead</th><th scope="col">Majority lead</th><th scope="col">Averaged lead</th><th scope="col">Later with averaging</th><th scope="col">Missed with averaging</th></tr></thead>
        <tbody>{trial.episodes.map(e => <tr key={e.onsetDate}><th scope="row">{month(e.onsetDate)}{e.coverage !== 'full' && <small>Partial coverage</small>}</th><td>{showLead(e.observedLevelLead)}</td><td>{showLead(e.observedMajorityLead)}</td><td>{showLead(e.observedAverageLead)}</td><td>{percent(e.later / trial.paired.n)}</td><td>{percent(e.averageMisses / trial.paired.n)}</td></tr>)}</tbody>
      </table>
    </div>
    <p className="li-note">Leads are months before onset on observed yields. Later and missed warnings are shares of all simulated paths for that episode.</p>
  </section>;
}

export default function AverageRisk({trial}: {trial?: AverageRiskTrial}) {
  if (!trial) return <article className="li-research ar-view"><h1>Averaging recession probabilities</h1><p>The first complete probability-averaging replay is pending.</p></article>;
  const {latest} = trial;
  return <article className="li-research ar-view">
    <header className="li-title"><div>
      <h1>Averaging recession probabilities</h1>
      <p>Does averaging forecasts across historical Treasury timing shifts reduce twelve-month recession forecast error and preserve early warnings?</p>
    </div><a className="li-download" href="/api/download?file=averagerisk"><Download size={16} aria-hidden="true"/>Monthly probabilities</a></header>
    <Overview trial={trial}/>
    <BrierScores trial={trial}/>
    <Conditions trial={trial}/>
    <Episodes trial={trial}/>
    <DirectionSensitivity trial={trial}/>
    <section className="li-section"><h2>How the probability is averaged</h2>
      <p>For each forecast, hold its model coefficients and expansion base rate fixed. Move the bill and ten-year yields together using historical four-month sequences of timing shifts. Reprice the recession probability for every eligible sequence, then average those probabilities with equal weights. Each donor sequence ends before the start of the input window.</p>
      <p>The candidate warns if averaged risk reaches 30% or if its rise below 30% meets the existing pace and yield-curve conditions. In either case a strict majority of the original historical perturbations must also support an alarm. The score-only comparison uses the same probabilities with the previous alarm decisions.</p>
      {latest.available && latest.probability !== null && latest.averageProbability !== null && <p>The {month(latest.issueDate)} issue estimates <strong>{percent(latest.probability, 4)}</strong> on observed yields and <strong>{percent(latest.averageProbability, 4)}</strong> after averaging. Its forecast window runs from {month(latest.forecastStart)} through {month(latest.forecastEnd)}, conditional on expansion at issue. The averaged alarm is <strong>{latest.averageAlert ? 'on' : 'off'}</strong>.</p>}
      <p className="li-note">The second seed draws new Treasury paths for the same historical outcomes. The paired interval measures simulation uncertainty given this sampling method. The two evaluation windows overlap, the economic series include revisions, and earlier research selected the curve rule using these recession episodes.</p>
      <div className="ar-links"><a href="#segmentcal">Calibrate risk using past outcomes</a><a href="#majority">Majority confirmation experiment</a><a href="/api/download?file=averagedraws">Paired path results CSV</a></div>
    </section>
  </article>;
}
