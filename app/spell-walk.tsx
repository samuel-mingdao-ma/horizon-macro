'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {SpellBatch, SpellChoice, SpellWalkTrial, SpellWindow} from '../lib/spell-walk-types';
import type {PermitTaperTrial} from '../lib/permit-taper-types';
import './leading-indicators.css';
import './spell-walk.css';

const count = new Intl.NumberFormat('en-US');
const dateFormat = new Intl.DateTimeFormat('en-US', {month:'short', year:'numeric', timeZone:'UTC'});
const certificateDate = (d: string) => new Date(d.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', {month:'short', day:'numeric', year:'numeric', timeZone:'UTC'});
const number = (v: number) => count.format(v);
const month = (date: string) => dateFormat.format(new Date(date.slice(0, 7) + '-01T12:00:00Z'));
const percent = (v: number) => (v * 100).toFixed(2) + '%';
const score = (v: number) => v.toFixed(6);
function difference(v: number | null) {
  if (v === null) return '—';
  const magnitude = Math.abs(v).toFixed(6);
  return (Number(magnitude) === 0 ? '' : v < 0 ? '−' : '+') + magnitude;
}
const choices: Record<SpellChoice,string> = {hard:'Hard screen', narrow:'2.5 pp taper', taper:'5 pp taper', wide:'10 pp taper'};
const periods: [SpellWindow, string][] = [
  ['all', 'Full sample'], ['rolling120', 'Recent 10 years'],
  ['earlier', 'Before recent decade'], ['earlierWithoutMay2006', 'Earlier, ex May 2006'],
];
type PermitEvidence = Pick<PermitTaperTrial, 'months'>;
const batchLabels = ['Primary sample', 'Second seed'];

function SimulationResults({trial}: {trial: SpellWalkTrial}) {
  const target = trial.spec.targetPassRate;
  const batches = [trial.primary, trial.replication];
  const bothPassed = batches.every(batch => batch.gates.joint.rate >= target);
  const goal = percent(target);
  const ceilingBelow = batches.filter(batch => batch.gates.ceiling.rate < target);
  const chartMax = Math.min(1, Math.ceil((Math.max(target, ...batches.map(batch => batch.gates.ceiling.rate)) + 0.015) * 10) / 10);
  const position = (v: number) => (v / chartMax * 100) + '%';

  return <section className="sw-hero" aria-labelledby="sw-results">
    <h2 id="sw-results">{bothPassed ? 'Both simulations reach the ' + goal + ' target' : 'The joint test falls short of ' + goal + ' in ' + (batches.every(batch => batch.gates.joint.rate < target) ? 'both samples' : 'one sample')}</h2>
    <p>Each path must keep the extra month of warning in 2001, stay inside the false-alarm limits, and pass the probability-error tests, including the earlier years with May 2006 removed.</p>
    <figure className="sw-chart" aria-label="Joint pass rates and warning ceilings for the two simulations">
      {batches.map((batch, i) => <div className="sw-result" key={batch.seed}>
        <div><strong>{batchLabels[i]}</strong><small>{number(batch.gates.joint.passed)} of {number(batch.n)} paths</small></div>
        <b>{percent(batch.gates.joint.rate)}</b>
        <div className="sw-plot" role="img" aria-label={'Joint pass ' + percent(batch.gates.joint.rate) + ', warning ceiling ' + percent(batch.gates.ceiling.rate) + ', target ' + goal}>
          <div className="sw-rail"><i style={{width:position(batch.gates.ceiling.rate)}}/><em style={{width:position(batch.gates.joint.rate)}}/><u style={{left:position(target)}}/></div>
        </div>
      </div>)}
      <figcaption className="sw-legend"><span><i aria-hidden="true"/>All conditions</span><span><i aria-hidden="true"/>Warning and false-alarm ceiling</span><span><i aria-hidden="true"/>{goal} target</span><span>Scale 0–{Math.round(chartMax*100)}%</span></figcaption>
    </figure>
    {ceilingBelow.length > 0 && <p>Even with perfect probability scores, the warning and false-alarm requirements allow at most <strong>{ceilingBelow.map(b => percent(b.gates.ceiling.rate)).join(' and ')}</strong> to pass {ceilingBelow.length === batches.length ? 'in the two samples' : ceilingBelow[0] === trial.replication ? 'in the second sample' : 'in the primary sample'}.</p>}
    {ceilingBelow.length > 0 && <p className="li-note">{ceilingBelow.map(batch => {
      const required = Math.ceil(target * batch.n - 1e-9);
      return (batch === trial.replication ? 'Second seed' : 'Primary sample') + ' · ' + number(batch.gates.ceiling.passed) + ' paths inside the warning limits, ' + number(required) + ' required to reach ' + goal + '.';
    }).join(' ')}</p>}
    <details><summary>See which paths clear each condition</summary>
      <PathGates batches={batches}/>
      <p className="li-note">The current joint test requires full and recent Brier to beat the hard screen and majority on that path. Earlier error must match or beat majority, and earlier error excluding May 2006 must match or beat both benchmarks. The original raw-score and false-alarm ceilings also apply. Each simulated history selects its own discount at the start of each contraction. Both batches reuse the historical recession outcomes.</p>
    </details>
  </section>;
}

function PathGates({batches}: {batches: SpellBatch[]}) {
  const gates = [
    ['lead','One extra month of warning in 2001'],
    ['quiet','Full and recent false-alarm limits'],
    ['ceiling','Both warning conditions together'],
    ['allBetter','Full-sample Brier improves'],
    ['recentBetter','Recent Brier improves'],
    ['earlyExMayNoWorse','Earlier Brier holds, excluding May 2006'],
    ['legacy','Rolling rule · original joint test'],
    ['priorJoint','Rolling rule · previous test with earlier Brier guard'],
    ['horizonJoint','Previous 12-month rule · current joint test'],
    ['joint','Rolling rule · current joint test'],
    ['refitJoint','Current test, May 2006 also removed from training'],
  ];
  return <div className="li-scroll" role="region" aria-label="Simulation conditions and pass rates" tabIndex={0}>
    <table className="sw-gates"><thead><tr><th scope="col">Condition</th>{batches.map((b,i)=><th key={b.seed} scope="col">{batchLabels[i]}</th>)}</tr></thead>
      <tbody>{gates.map(([key,label])=><tr key={key}><th scope="row">{label}</th>{batches.map(b=><td key={b.seed}>{percent(b.gates[key].rate)}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

function Accuracy({trial}: {trial: SpellWalkTrial}) {
  const early = trial.observed.earlierWithoutMay2006;
  const anomaly = early.walkBrier > early.hardBrier + 1e-12 ? 'higher' : early.walkBrier < early.hardBrier - 1e-12 ? 'lower' : 'equal';
  const baseline = trial.warning.levelLead2001, lead = trial.warning.walkLead2001;
  const full = trial.observed.all, recent = trial.observed.rolling120;
  return <section className="li-section"><h2>Forecast error on observed yields</h2>
    <p>Brier error averages the squared distance between the issued probability and the outcome. Lower is better. Each row scores all methods on the same months.</p>
    <div className="li-scroll" role="region" aria-label="Historical recession probability error by window" tabIndex={0}>
      <table className="sw-scores"><thead><tr><th scope="col">Issue window</th><th scope="col">Majority</th><th scope="col">Hard permit screen</th><th scope="col">12-month cutoff</th><th scope="col">Rolling rule</th><th scope="col">Change vs hard</th></tr></thead>
        <tbody>{periods.map(([key,label])=>{
          const v=trial.observed[key];
          return <tr key={key}><th scope="row">{label}<small>{number(v.n)} issue months</small></th><td>{score(v.majorityBrier)}</td><td>{score(v.hardBrier)}</td><td>{score(v.horizonBrier)}</td><td>{score(v.walkBrier)}</td><td>{difference(v.changeVsHard)}</td></tr>;
        })}</tbody>
      </table>
    </div>
    <p>With May 2006 removed from scoring, the earlier rolling score is <strong>{anomaly}</strong> {anomaly === 'equal' ? 'to' : 'than'} the hard screen’s score. Removing that month from <strong>both training and scoring</strong> gives {score(early.refitBrier)} against the hard screen’s {score(early.hardBrier)}.</p>
    <details><summary>Remove May 2006 from every training decision</summary>
      <p>Recompute the frozen rule in every later contraction with May 2006 removed from training. The last row also excludes that month from evaluation.</p>
      <div className="li-scroll" role="region" aria-label="Brier sensitivity to removing May 2006 from training" tabIndex={0}>
        <table className="sw-gates"><thead><tr><th scope="col">Issue window</th><th scope="col">Hard screen</th><th scope="col">Rolling, refitted</th><th scope="col">Change vs hard</th></tr></thead>
          <tbody>{periods.map(([key,label])=>{
            const v = trial.observed[key];
            return <tr key={key}><th scope="row">{label}</th><td>{score(v.hardBrier)}</td><td>{score(v.refitBrier)}</td><td>{difference(v.refitBrier - v.hardBrier)}</td></tr>;
          })}</tbody>
        </table>
      </div>
    </details>
    <p>{trial.warning.may2000Alert ? 'The rolling rule alerted in May 2000.' : 'The rolling rule was quiet in May 2000.'} {lead !== null && baseline !== null ? <>It gave <strong>{lead} months</strong> of warning before the 2001 recession, against {baseline} months at the original 30% line.</> : null}</p>
    <p>Across all quiet months, the rolling rule produced <strong>{number(full.walkQuiet)} false alarms</strong> against the 30% rule’s {number(full.levelQuiet)}. The recent decade recorded {number(recent.walkQuiet)} against {number(recent.levelQuiet)}. Each alarm counts one issue month followed by no recession onset within a year.</p>
  </section>;
}

function TwoSpellCheck({trial}: {trial: SpellWalkTrial}) {
  const changed = trial.months.filter(m => m.confirmedProbability !== m.hardProbability);
  const starts = [...new Set(changed.map(m => m.spellStart).filter((s): s is string => s !== null))];
  const onsetMonths = changed.filter(m => m.target === 1).length;
  return <section className="li-section">
    <h2>Waiting for a second informative contraction</h2>
    <p>This exploratory check was added after inspecting the sparse training evidence before 2007. Keep the hard screen until two earlier certified contractions have each produced a forecast on which the candidate widths disagree. Then choose the lowest-loss width and freeze it as before.</p>
    <p>Under this restriction, <strong>{percent(trial.primary.gates.confirmedJoint.rate)}</strong> of primary paths and <strong>{percent(trial.replication.gates.confirmedJoint.rate)}</strong> of second-seed paths satisfy every joint requirement. The original rolling rule passed on {percent(trial.primary.gates.joint.rate)} and {percent(trial.replication.gates.joint.rate)}, respectively.</p>
    <div className="li-scroll" role="region" aria-label="Observed Brier with two informative training contractions required" tabIndex={0}>
      <table className="sw-gates"><thead><tr><th scope="col">Issue window</th><th scope="col">Hard screen</th><th scope="col">Two informative spells</th><th scope="col">Change vs hard</th></tr></thead>
        <tbody>{periods.map(([key,label])=>{
          const v=trial.observed[key];
          return <tr key={key}><th scope="row">{label}</th><td>{score(v.hardBrier)}</td><td>{score(v.confirmedBrier)}</td><td>{difference(v.confirmedBrier-v.hardBrier)}</td></tr>;
        })}</tbody>
      </table>
    </div>
    {changed.length>0 && <p>Compared with the hard screen, the two-spell rule changed <strong>{changed.length} monthly forecasts</strong> across {starts.length===1 ? 'one contraction beginning in '+month(starts[0]) : starts.length+' contractions'}. Of those forecasts, {changed.length-onsetMonths} were followed by a year without a recession onset and {onsetMonths} preceded an onset.</p>}
    <p>Removing May 2006 from training as well gives a two-spell Brier of <strong>{score(trial.observed.all.confirmedRefitBrier)}</strong> over the full sample and <strong>{score(trial.observed.rolling120.confirmedRefitBrier)}</strong> over the recent decade. The refitted rule passes all conditions on {number(trial.primary.gates.confirmedRefitJoint.passed)} primary and {number(trial.replication.gates.confirmedRefitJoint.passed)} second-seed paths.</p>
  </section>;
}

function FoldAudit({trial, permitStudy}: {trial: SpellWalkTrial; permitStudy?: PermitEvidence}) {
  const folds = trial.folds;
  const [picked, setPicked] = useState('');
  const fold = folds.find(f => f.start === picked) ?? folds.find(f => f.start <= '2006-05-01' && f.observedThrough >= '2006-05-01') ?? folds[folds.length-1];
  if (!fold) return <section className="li-section"><h2>Decisions by permit contraction</h2><p>This research vintage has no recorded permit contractions.</p></section>;
  const discounted = trial.months.filter(m => m.spellStart === fold.start && m.walkProbability < m.hardProbability);
  const beforeOnset = discounted.filter(m => m.target === 1);
  const permitByDate = new Map(permitStudy?.months.map(m => [m.date, m]));
  const trainingStarts = new Set(folds.filter(f => f.knownFrom && f.knownFrom < fold.start).map(f => f.start));
  const distinctive = trial.months.filter(m => {
    const p = permitByDate.get(m.date);
    return m.spellStart && trainingStarts.has(m.spellStart) && p
      && (p.wideProbability !== p.hardProbability || p.taperProbability !== p.hardProbability || p.narrowProbability !== p.hardProbability);
  });
  const caseMonths = trial.months.filter(m => {
    const p = permitByDate.get(m.date);
    return m.spellStart === fold.start && m.date.startsWith('2007-') && p?.eligible && p.onsetDate === '2008-01-01';
  });
  return <section className="li-section" aria-label="Held-out permit contraction audit">
    <div className="li-section-head sw-picker"><div><h2>What could the model know at the time?</h2>
      <p>Inspect the evidence available when a contraction first appeared. Dates here are forecast issue months, two months after the underlying permit readings.</p></div>
      <label className="li-select">Held-out contraction<select value={fold.start} onChange={e=>setPicked(e.target.value)}>
        {folds.map(f=><option key={f.start} value={f.start}>{month(f.start)} – {f.end ? month(f.end) : 'ongoing'}</option>)}
      </select></label>
    </div>
    <div aria-live="polite">
      <dl className="sw-details">
        <div><dt>Rule fixed at start</dt><dd className="sw-choice">{choices[fold.chosen]}</dd></div>
        <div><dt>Prior training sample</dt><dd>{fold.trainingSpells} {fold.trainingSpells===1 ? 'spell' : 'spells'} · {fold.trainingMonths} {fold.trainingMonths===1 ? 'issue' : 'issues'}</dd></div>
        <div><dt>Last training result known</dt><dd>{fold.lastTrainingKnown ? certificateDate(fold.lastTrainingKnown) : 'No prior results'}</dd></div>
        <div><dt>Held-out issues scored</dt><dd>{fold.scoredMonths}</dd></div>
      </dl>
      <p>{fold.scoredMonths>0 ? <>The choice fixed in {month(fold.start)} changed <strong>{fold.changedVsHard} of {fold.scoredMonths}</strong> scored probabilities relative to the hard screen. The held-out Brier difference was <strong>{difference(fold.scoredChangeVsHard)}</strong>.</> : <>This contraction has no scored expansion forecasts in the current study.</>}</p>
      {permitStudy && fold.trainingMonths > 0 && <p>Of {fold.trainingMonths} earlier scored issues, <strong>{distinctive.length}</strong> assigned different probabilities across the four choices{distinctive.length > 0 && distinctive.length <= 4 ? ' (' + distinctive.map(m => month(m.date)).join(', ') + ')' : ''}. The other issues gave every width the same training loss. {fold.confirmedChosen && <>The two-spell check counted {fold.informativeSpells} informative {fold.informativeSpells === 1 ? 'contraction' : 'contractions'} and selected the {choices[fold.confirmedChosen].toLowerCase()}.</>}</p>}
      {caseMonths.length > 0 && <p>In 2007 the frozen rule lowered risk in <strong>{caseMonths.filter(m => m.walkProbability < m.hardProbability).length} of {caseMonths.length}</strong> eligible high-risk months before the 2008 recession. Their eventual recession outcomes penalized those discounts.</p>}
      {discounted.length>0 && !caseMonths.length && <p>Of the {discounted.length} forecasts marked down in this contraction, <strong>{beforeOnset.length}</strong> were followed by a recession onset within a year{beforeOnset.length ? ' (' + beforeOnset.map(r=>month(r.date)).join(', ') + ')' : ''}. Lowering risk in those months adds to Brier error.</p>}
      <details><summary>Training evidence for the four choices</summary>
        <div className="li-scroll" tabIndex={0} role="region" aria-label="Candidate training errors">
          <table className="sw-gates"><thead><tr><th scope="col">Choice</th><th scope="col">Mean training Brier change vs hard</th></tr></thead>
            <tbody>{(Object.keys(choices) as SpellChoice[]).map(key=><tr key={key}><th scope="row">{choices[key]}{key===fold.chosen?' · selected':''}</th><td>{difference(fold.trainingDifferences[key])}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="li-note">{fold.knownFrom ? 'This contraction’s own outcomes became eligible for training on ' + certificateDate(fold.knownFrom) + '.' : 'This contraction has yet to qualify as a completed training spell.'}</p>
      </details>
    </div>
  </section>;
}

export default function SpellWalk({trial, permitStudy}: {trial?: SpellWalkTrial; permitStudy?: PermitEvidence}) {
  const title = 'Testing permit discounts one contraction at a time';
  if (!trial) return <article className="li-research sw-view"><h1>{title}</h1><p>The rolling permit study is awaiting its first completed research build.</p></article>;
  return <article className="li-research sw-view">
    <header className="li-title"><div><h1>{title}</h1><p>Choose one discount as a housing contraction begins. Hold it through that contraction. Each monthly forecast is scored on whether a recession starts within the next year.</p></div>
      <a className="li-download" href="/api/download?file=spellwalkfolds"><Download size={16} aria-hidden="true"/>Contraction history</a></header>
    <SimulationResults trial={trial}/><Accuracy trial={trial}/>{trial.primary.gates.confirmedJoint && trial.replication.gates.confirmedJoint && <TwoSpellCheck trial={trial}/>}<FoldAudit trial={trial} permitStudy={permitStudy}/>
    <section className="li-section sw-method"><h2>How the discount is selected</h2>
      <p>The model tracks the six-month change in a three-month average of housing permits. A negative reading opens a contraction. The hard screen gives no discount during a contraction. Three alternatives let the discount fade from 25% to zero as the decline reaches 2.5%, 5% or 10%. Each requires raw recession risk of at least 40%, complete data on permits, jobs and credit, and at most one worsening signal.</p>
      <p>Each eligible earlier expansion forecast month has equal weight in the training loss. The model picks the lowest Brier error and breaks a tie in favor of the narrower width, starting with the hard screen. A prior spell enters training only after permits recover, its twelve-month outcomes mature and NBER has announced a peak covering its ending month. This also delays the inclusion of quiet months. The current ongoing expansion lacks that final certification. Historical permit and other economic readings can include later revisions.</p>
      {trial.latest.walkProbability !== null && <p>The {month(trial.latest.issueDate)} forecast uses the <strong>{choices[trial.latest.chosen].toLowerCase()}</strong>. Its expansion-conditional risk of entering recession over the next twelve months is <strong>{percent(trial.latest.walkProbability)}</strong>{trial.latest.hardProbability !== null ? ', against ' + percent(trial.latest.hardProbability) + ' under the hard screen' : ''}.</p>}
      <nav className="sw-downloads" aria-label="Rolling test evidence">
        <a className="li-download" href="/api/download?file=spellwalk">Monthly forecasts CSV</a>
        <a className="li-download" href="/api/download?file=spellwalkdraws">Simulated paths CSV</a>
        <a className="li-download" href="#permittaper">Fixed permit taper study</a>
        <a className="li-download" href="#bandconfirm">Signal confirmation near the 30% line</a>
      </nav>
    </section>
  </article>;
}
