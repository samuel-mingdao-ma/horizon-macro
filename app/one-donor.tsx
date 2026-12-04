'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {CycleGate, CycleScore} from '../lib/cycle-holdout-types';
import type {OneDonorMonth, OneDonorTrial} from '../lib/one-donor-types';
import type {SpellWindow} from '../lib/spell-walk-types';
import './leading-indicators.css';
import './multi-spell.css';
import './one-donor.css';

const historicalCases = ['1995-09-01', '2006-06-01', '2007-08-01', '2019-04-01', '2019-05-01'];
const windows: [SpellWindow, string][] = [
  ['all', 'Full sample'], ['rolling120', 'Recent 10 years'], ['earlier', 'Earlier history'],
  ['earlierWithoutMay2006', 'Earlier without May 2006'],
];
const batches = [['primary', 'Primary simulation'], ['replication', 'Second seed']] as const;
const conditions: [CycleGate, string][] = [
  ['fullBetter', 'Lower full-sample Brier'], ['recentBetter', 'Lower recent-decade Brier'],
  ['earlyNoWorse', 'Both earlier Brier limits'], ['lead', 'Extra 2001 warning month'],
  ['quiet', 'False-alarm limits'], ['joint', 'All conditions, one prior allowed'],
  ['priorJoint', 'All conditions, two priors required'],
];
const formats = {
  month:new Intl.DateTimeFormat('en-US', {month:'short', year:'numeric', timeZone:'UTC'}),
  percent:new Intl.NumberFormat('en-US', {style:'percent', maximumFractionDigits:2}),
  count:new Intl.NumberFormat('en-US'),
};
const month = (date:string) => formats.month.format(new Date(date.slice(0,7)+'-15T12:00:00Z'));
const pct = (v:number) => formats.percent.format(v);
const score = (v:number|null) => v === null ? '—' : v.toFixed(7);
const signed = (v:number|null, digits:number, unit='') => {
  if (v === null) return '—';
  const magnitude=Math.abs(v).toFixed(digits);
  return (Number(magnitude)===0?'':v<0?'−':'+') + magnitude + unit;
};
const change = (w:CycleScore) => w.probabilityBrier===null || w.hardBrier===null ? null : w.probabilityBrier-w.hardBrier;
const lead = (v:number|null) => v===null ? 'no advance alert' : v+' months';
const worsening = (r:OneDonorMonth) => [
  r.claimsDelta!==null && r.claimsDelta>0 && 'Claims', r.creditDelta!==null && r.creditDelta>0 && 'Credit',
  r.permitsDelta!==null && r.permitsDelta<0 && 'Permits',
].filter(Boolean).join(', ') || 'None';

function discountSensitivity(rows:OneDonorMonth[]) {
  if (!rows.length) return null;
  let intercept=0, linear=0, quadratic=0;
  for (const r of rows) {
    const step=r.probability-r.priorProbability;
    const error=r.priorProbability-r.target;
    intercept+=error**2-(r.hardProbability-r.target)**2;
    linear+=2*error*step;
    quadratic+=step**2;
  }
  return {intercept:intercept/rows.length,linear:linear/rows.length,quadratic:quadratic/rows.length};
}

function SmallerCut({rows}:{rows:OneDonorMonth[]}) {
  const kept=rows.filter(r=>!r.excluded);
  const full=discountSensitivity(kept);
  const recent=discountSensitivity(kept.filter(r=>r.recent));
  if (!full || !recent) return null;
  const costsAtAnySize=[full,recent].every(c=>Math.abs(c.intercept)<1e-12 && c.linear>0 && c.quadratic>=0);
  return <details className="od-size-check"><summary>Would a smaller one-contraction discount help?</summary>
    <p>{costsAtAnySize?'On recorded yields, every positive fraction of this discount, down to an arbitrarily small cut, increases Brier error in both windows.':'Scaling the discount changes the historical Brier scores according to the coefficients below.'} A weight of zero restores the previous two-contraction rule. A weight of one applies the full proposed cut.</p>
    <p>For weight t between zero and one, the Brier difference from the hard screen is the starting difference + linear coefficient × t + quadratic coefficient × t².</p>
    <div className="li-scroll od-gates" tabIndex={0} role="region" aria-label="Brier response to a fraction of the small discount"><table>
      <thead><tr><th scope="col">Window</th><th scope="col">Starting difference</th><th scope="col">Linear</th><th scope="col">Quadratic</th></tr></thead>
      <tbody>{([['Full sample',full],['Recent 10 years',recent]] as const).map(([label,c])=><tr key={label}><th scope="row">{label}</th><td>{signed(c.intercept,9)}</td><td>{signed(c.linear,9)}</td><td>{signed(c.quadratic,9)}</td></tr>)}</tbody>
    </table></div>
  </details>;
}

function Results({trial}:{trial:OneDonorTrial}) {
  const {all,rolling120}=trial.observed;
  const deltas=[change(all),change(rolling120)];
  const improve=deltas.filter(v=>v!==null && v < -1e-12).length;
  const hurt=deltas.filter(v=>v!==null && v > 1e-12).length;
  let title='Neither observed scoring window improves';
  if (improve===2) title='Full and recent probability errors both fall';
  else if (hurt===2) title='Full and recent probability errors both rise';
  else if (improve===1) title='Only one scoring window improves';
  else if (deltas.every(v=>v!==null && Math.abs(v)<=1e-12)) title='Both probability scores tie the hard screen';
  const episode=trial.episodes.find(e=>e.onsetDate.startsWith('2001-'));
  return <section className="li-section ms-results">
    <h2>{title}</h2>
    <p>Each row compares forecasts for the same expansion months after the three exclusions. A negative difference means lower Brier error. A false alert counts once for each warning month followed by a full year without a recession onset.</p>
    <div className="li-scroll od-scores" tabIndex={0} role="region" aria-label="Recorded yield results by scoring window"><table>
      <thead><tr><th scope="col">Scoring window</th><th scope="col">Hard permit screen</th><th scope="col">Small discount</th><th scope="col">Brier difference</th><th scope="col">False alerts<small>Rule / 30% line</small></th></tr></thead>
      <tbody>{windows.map(([k,label])=>{const s=trial.observed[k];return <tr key={k}><th scope="row">{label}<small>{s.n} scored months</small></th><td>{score(s.hardBrier)}</td><td>{score(s.probabilityBrier)}</td><td>{signed(change(s),7)}</td><td>{s.quiet} / {s.levelQuiet}</td></tr>;})}</tbody>
    </table></div>
    {episode && <p>The first 2001 alert came <strong>{lead(episode.lead)}</strong> ahead of recession under this rule. The original 30% alert gave <strong>{lead(episode.levelLead)}</strong>.</p>}
    <SmallerCut rows={trial.months}/>
  </section>;
}

const caseViews = [['levels','Signal levels'],['changes','Three-month changes'],['forecasts','Forecast effect']] as const;
type CaseView=typeof caseViews[number][0];
function CaseSignals({trial}:{trial:OneDonorTrial}) {
  const [view,setView]=useState<CaseView>('levels');
  const cases=historicalCases.flatMap(date=>trial.months.filter(r=>r.date===date));
  const quiet=cases.filter(r=>r.target===0);
  const onsets=cases.filter(r=>r.target===1);
  const recent=cases.filter(r=>r.recent);
  const one=cases.filter(r=>r.informativeSpells===1);
  const quietHelped=quiet.filter(r=>r.singleDonorApplied && r.lossChangeVsHard<0).length;
  const onsetHurt=onsets.filter(r=>r.singleDonorApplied && r.lossChangeVsHard>0).length;
  const noReference=cases.filter(r=>r.informativeSpells===0).map(r=>month(r.date));
  const donors=[...new Set(one.flatMap(r=>r.singleDonorStart?[r.singleDonorStart]:[]))];
  const sameCredit=cases.length>0 && cases.every(r=>r.creditDelta!==null && r.creditDelta<0);
  const june=cases.find(r=>r.date==='2006-06-01');
  const aug=cases.find(r=>r.date==='2007-08-01');
  const dates = new Intl.ListFormat('en-US');
  const certified=[...new Set(one.flatMap(r=>r.singleDonorKnownFrom?[r.singleDonorKnownFrom]:[]))];
  const choices=[...new Set(one.flatMap(r=>r.singleDonorChoice?[r.singleDonorChoice]:[]))];
  return <section className="li-section" aria-labelledby="od-cases">
    <h2 id="od-cases">Five forecasts near the 40% threshold</h2>
    <p>These are the five months identified in the preceding threshold study. {quiet.length} were followed by continued expansion and {onsets.length} by recession onset within a year. {recent.length===2 && recent.every(r=>r.date.startsWith('2019-') && r.target===1) && 'The two 2019 forecasts precede the same 2020 recession.'}</p>
    <div className="li-controls od-case-controls" role="group" aria-label="Case comparison measure">
      {caseViews.map(([key,label])=><button key={key} type="button" aria-pressed={view===key} aria-controls="od-case-results" onClick={()=>setView(key)}>{label}</button>)}
    </div>
    <div id="od-case-results" className="li-scroll od-cases" tabIndex={0} role="region" aria-label={'Five monthly forecasts, '+caseViews.find(([k])=>k===view)?.[1]}>
      <table><thead><tr><th scope="col">Forecast month<small>Outcome within 12m</small></th>
        {view==='levels'?<><th scope="col">Claims growth<small>12 months</small></th><th scope="col">Credit index<small>NFCI subindex</small></th><th scope="col">Permit growth<small>6 months</small></th><th scope="col">Inputs through</th></>:
          view==='changes'?<><th scope="col">Claims growth<small>Change in pp</small></th><th scope="col">Credit index<small>Index change</small></th><th scope="col">Permit growth<small>Change in pp</small></th><th scope="col">Worsening signal</th></>:
          <><th scope="col">Hard screen</th><th scope="col">Small discount</th><th scope="col">Probability cut</th><th scope="col">Squared-error change</th></>}
      </tr></thead><tbody>{cases.map(r=><tr key={r.date}><th scope="row">{month(r.date)}<small>{r.target?'Recession onset':'Continued expansion'}</small></th>
        {view==='levels'?<><td>{signed(r.claimsGrowth12,2,'%')}</td><td>{signed(r.credit,3)}</td><td>{signed(r.permitGrowth6,2,'%')}</td><td>{month(r.featureDate)}</td></>:
          view==='changes'?<><td>{signed(r.claimsDelta,2)}</td><td>{signed(r.creditDelta,3)}</td><td>{signed(r.permitsDelta,2)}</td><td>{worsening(r)}</td></>:
          <><td>{pct(r.hardProbability)}</td><td>{pct(r.probability)}</td><td>{((r.hardProbability-r.probability)*100).toFixed(2)} pp</td><td>{signed(r.lossChangeVsHard,6)}</td></>}
      </tr>)}</tbody></table>
    </div>
    <p>{sameCredit && 'Credit eased across all five forecasts. '}{june && aug && worsening(june)==='Permits' && worsening(aug)==='Permits' && <>Only permit growth worsened in both June 2006 and August 2007. Permits had fallen {Math.abs(june.permitGrowth6??0).toFixed(2)}% and {Math.abs(aug.permitGrowth6??0).toFixed(2)}%, respectively. Their following-year outcomes differed. </>}Rising claims growth, tighter credit and falling permit growth each count as one warning signal.</p>
    <p className="li-note">{one.length} of these forecasts had exactly one informative prior contraction. {donors.length>0 && <>Their historical reference began in {dates.format(donors.map(month))}. </>}{certified.length===1 && choices.length===1 && <>Its outcomes became usable in {month(certified[0])} and supported the {choices[0]} schedule. The new rule always uses a fraction of the narrow schedule. </>}{noReference.length>0 && <>{dates.format(noReference)} had no eligible reference.</>}</p>
    <p>Within these five forecasts, the rule lowered error in <strong>{quietHelped} of {quiet.length}</strong> continued-expansion months and increased it in <strong>{onsetHurt} of {onsets.length}</strong> months preceding recession.</p>
  </section>;
}

function RatePaths({trial}:{trial:OneDonorTrial}) {
  const goal=trial.spec.targetPassRate;
  const passed=batches.filter(([k])=>trial[k].gates.joint.passed>=trial[k].requiredPasses).length;
  return <section className="li-section" aria-labelledby="od-paths">
    <h2 id="od-paths">How often do all conditions hold?</h2>
    <p>Each simulation varies short- and long-term rates along a historically calibrated path. It reissues probabilities and warnings for the same months and scores them against the same recession dates.</p>
    <figure className="ms-rates" aria-label="Fraction of paths passing all score and warning conditions">
      {batches.map(([k,label])=>{const g=trial[k].gates.joint;return <div key={k} className="ms-rate"><div>{label}<small>{formats.count.format(g.passed)} of {formats.count.format(g.n)} paths</small></div><strong>{pct(g.rate)}</strong><div className="ms-meter" aria-hidden="true"><span style={{width:pct(g.rate)}}/><i style={{left:pct(goal)}}/></div></div>;})}
      <figcaption><i aria-hidden="true"/> Target {pct(goal)} in each batch. {passed===2?'Both batches reach it.':passed===1?'One batch reaches it.':'Both batches fall short.'}</figcaption>
    </figure>
    <details><summary>Inspect individual pass rates</summary><div className="li-scroll od-gates" tabIndex={0} role="region" aria-label="Simulation pass rates by condition">
      <table><thead><tr><th scope="col">Condition</th>{batches.map(([k,label])=><th key={k} scope="col">{label}</th>)}</tr></thead><tbody>
        {conditions.map(([key,label])=><tr key={key}><th scope="row">{label}</th>{batches.map(([k])=><td key={k}>{pct(trial[k].gates[key].rate)}</td>)}</tr>)}
      </tbody></table>
    </div><p className="li-note">A pass requires lower full and recent Brier, both earlier error limits, the extra month of warning in 2001 and false alarms within the original and same-path 30% limits. The score tests also compare with the archived expansion probabilities.</p></details>
    <a className="li-download" href="/api/download?file=onedonordraws"><Download size={16} aria-hidden="true"/>Download both path samples</a>
  </section>;
}

export default function OneDonor({trial}:{trial?:OneDonorTrial}) {
  const title='Recession forecasts with one prior contraction';
  if (!trial) return <article className="li-research ms-study od-study"><h1>{title}</h1><p>The next completed research build will supply this comparison.</p></article>;
  const {spec}=trial;
  const exclusions=new Intl.ListFormat('en-US').format(spec.heldOutStarts.map(month));
  const eligible=trial.months.filter(r=>!r.excluded && r.singleDonorApplied);
  const beneficial=eligible.filter(r=>r.lossChangeVsHard<0).length;
  const harmful=eligible.filter(r=>r.lossChangeVsHard>0).length;
  const changedOnsets=eligible.filter(r=>r.target===1).length;
  return <article className="li-research ms-study od-study">
    <header className="li-title"><div><h1>{title}</h1><p>The experiment gives a small discount to a recession probability when just one earlier permit contraction can inform it. The forecast horizon is twelve months from an expansion.</p></div><a className="li-download" href="/api/download?file=onedonor"><Download size={16} aria-hidden="true"/>Monthly forecasts</a></header>
    <Results trial={trial}/>
    <CaseSignals trial={trial}/>
    <section className="li-section">
      <h2>How much can one contraction change a forecast?</h2>
      <p>The discount starts at {pct(spec.lower)} risk and reaches its full strength at {pct(spec.upper)}. When all three indicators are observed and at most one worsens, a single informative prior earns {pct(spec.singleDonorWeight)} of the narrow permit discount. A deeper permit decline shrinks the cut. Its maximum is {pct(spec.maximumSingleRelativeCut)} of the risk estimate.</p>
      <p>On recorded yields the single-prior rule changed {eligible.length} retained forecasts. Recession followed {changedOnsets} within a year and expansion continued after {eligible.length-changedOnsets}. Relative to the hard permit screen, squared error fell in <strong>{beneficial}</strong> of those months and rose in <strong>{harmful}</strong>.</p>
      <details><summary>Discount formula and training dates</summary><p>At a permit decline of d percent, the relative discount c is {pct(spec.maximumSingleRelativeCut)} × {spec.singleDonorWidth} / ({spec.singleDonorWidth} + d). For original probability p between 0.30 and 0.40, the rule subtracts 0.40 × c × (p − 0.30) / 0.10. At or above 0.40 it subtracts p × c. The adjustment is zero at or below 0.30.</p><p>Only contractions with outcomes certified by the decision date can inform a later contraction. With zero informative priors the hard screen applies. With two or more, the prior contractions vote on discount schedules. The single-prior weight and width are fixed across forecast dates.</p></details>
      <p className="li-note">Every discount fit omits {month(spec.omittedIssue)}. The entire permit contractions beginning {exclusions} are excluded from both fitting and the main scores.</p>
    </section>
    <RatePaths trial={trial}/>
    <section className="li-section">
      <h2>Current expansion forecast</h2>
      {trial.latest.probability===null?<p>The current issue is waiting for dated inputs.</p>:<p>For {month(trial.latest.issueDate)}, the rule puts the chance of entering recession within a year at <strong>{pct(trial.latest.probability)}</strong>, conditional on expansion. Its warning is {trial.latest.alert?'on':'off'}.</p>}
      <a className="li-download" href="#riskramp">Previous 40% threshold experiment</a>
    </section>
  </article>;
}
