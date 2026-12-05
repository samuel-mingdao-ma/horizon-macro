'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {LowRiskMildMonth, LowRiskMildTrial} from '../lib/low-risk-mild-types';
import {ObservedResults, YieldPaths} from './multi-donor-health';
import './low-risk-mild.css';

const dateFormat = new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const listFormat = new Intl.ListFormat('en-US');
const month = (date:string) => dateFormat.format(new Date(date));
const risk = (value:number|null) => value===null?'Unavailable':(100*value).toFixed(3)+'%';
const percent = (value:number) => (100*value).toFixed(2)+'%';
const score = (value:number|null) => value===null?'Unavailable':value.toFixed(10);
const signedLoss = (value:number) => (value>0?'+':'')+value.toFixed(8);

function RiskComparison({rows,ceiling}:{rows:LowRiskMildMonth[];ceiling:number}) {
  const [selectedDate,setSelectedDate]=useState('');
  const selected=rows.find(row=>row.date===selectedDate)??rows[0];
  const ceilingLabel=(100*ceiling)+'%';
  return <section className="li-section" aria-labelledby="lrm-risk">
    <h2 id="lrm-risk">Where did the original forecasts sit?</h2>
    <p>These are the {rows.length} retained forecasts that received the mild-deterioration discount under the previous rule. Each bar shows the probability of a recession starting within a year, before any permit discount. Select a month to inspect its forecast and outcome.</p>
    <div className="lrm-chart" role="group" aria-label="Original recession probabilities against the existing warning line">
      <div className="lrm-axis" aria-hidden="true"><span>Issue month</span><div><span>0%</span><b style={{left:ceilingLabel}}>{ceilingLabel} line</b><span>100%</span></div><span>Raw risk</span></div>
      {rows.map(row=><button type="button" key={row.date} className="lrm-row" aria-pressed={row===selected} onClick={()=>setSelectedDate(row.date)}>
        <span>{month(row.date)}</span><span className="lrm-track" aria-hidden="true"><span style={{width:risk(row.rawProbability)}}/><i style={{left:ceilingLabel}}/></span>
        <span>{risk(row.rawProbability)}<small>{row.lowRiskMildApplied?'Discount kept':'Discount withheld'}</small></span>
      </button>)}
    </div>
    {selected && <div className="lrm-case" aria-live="polite" aria-atomic="true"><h3>{month(selected.date)} forecast</h3>
      <dl><div><dt>Before the mild discount</dt><dd>{risk(selected.beforeMildProbability)}</dd></div><div><dt>Previous mild rule</dt><dd>{risk(selected.priorProbability)}</dd></div><div><dt>With the alert-line limit</dt><dd>{risk(selected.probability)}</dd></div></dl>
      <p>{selected.target?'A recession began':'The economy stayed in expansion'} during {month(selected.windowStart)} – {month(selected.windowEnd)}. The squared error changed by <strong>{signedLoss(selected.lossChangeVsPrior)}</strong> from the previous mild rule.</p>
    </div>}
  </section>;
}

function Dependence({trial,rows}:{trial:LowRiskMildTrial;rows:LowRiskMildMonth[]}) {
  const recent=trial.diagnosis.recentConcentration;
  const inherited=rows.filter(row=>row.beforeMildProbability!==null && Math.abs(row.beforeMildProbability-row.hardProbability)>1e-12);
  const mild=rows.filter(row=>row.lowRiskMildApplied);
  const withheld=rows.filter(row=>row.mildDiscountBlocked);
  const spell=recent.spellStart;
  const outside=rows.filter(row=>row.recent && row.spellStart!==spell);
  const allEqual=outside.length>0 && outside.every(row=>row.primaryPaths.changedVsHard===0 && row.replicationPaths.changedVsHard===0);
  const counts=(items:LowRiskMildMonth[])=>listFormat.format(items.map(row=>month(row.date)));
  return <section className="li-section" aria-labelledby="lrm-dependence">
    <h2 id="lrm-dependence">Which months carry the improvement?</h2>
    <p>Withholding the mild cut changed {withheld.length} forecasts versus the previous mild rule{withheld.length>0 && withheld.length<=4 && ' ('+counts(withheld)+')'}. Their combined squared-error change was <strong>{signedLoss(withheld.reduce((sum,row)=>sum+row.lossChangeVsPrior,0))}</strong>. Adjacent issue months cover overlapping twelve-month outcomes.</p>
    <p>Against the hard screen, {inherited.length} forecasts already received a reduction before the mild rule{inherited.length>0 && inherited.length<=4 && ' ('+counts(inherited)+')'}. Another {mild.length} retained the mild cut{mild.length>0 && mild.length<=4 && ' ('+counts(mild)+')'}.</p>
    {spell && recent.withoutSpell && <div className="lrm-omission"><h3>Leave out the {month(spell)} contraction</h3>
      <p>Removing the entire spell from scoring, with the same fitted rules, leaves recent-decade Brier at <strong>{score(recent.withoutSpell.rolling120.probabilityBrier)}</strong> versus <strong>{score(recent.withoutSpell.rolling120.hardBrier)}</strong> for the hard screen. Full-sample Brier becomes {score(recent.withoutSpell.all.probabilityBrier)} versus {score(recent.withoutSpell.all.hardBrier)}.</p>
      {allEqual && <p>All remaining recent probabilities equal the hard screen on every simulated path. With this extra omission, <strong>0 / {trial.primary.n.toLocaleString('en-US')}</strong> primary paths and <strong>0 / {trial.replication.n.toLocaleString('en-US')}</strong> second-batch paths can meet the strict recent improvement needed for a joint pass.</p>}
    </div>}
  </section>;
}

export default function LowRiskMild({trial}:{trial?:LowRiskMildTrial}) {
  const title='Mild discounts below the warning line';
  if (!trial) return <article className="li-research ms-study mdh-study lrm-study"><h1>{title}</h1><p>Waiting for the completed research build.</p></article>;
  const kept=trial.months.filter(row=>!row.excluded);
  const previouslyDiscounted=kept.filter(row=>row.mildApplied);
  const limit=100*trial.spec.rawRiskCeiling+'%';
  const passed=trial.primary.gates.joint.rate>=trial.spec.targetPassRate && trial.replication.gates.joint.rate>=trial.spec.targetPassRate;
  const windows=[trial.observed.all,trial.observed.rolling120];
  const improved=windows.every(window=>window.probabilityBrier!==null && window.hardBrier!==null && window.probabilityBrier<window.hardBrier);
  const cases=trial.diagnosis.byRawBand;
  const nearestGap=Math.min(...previouslyDiscounted.map(row=>Math.abs(row.rawProbability-trial.spec.rawRiskCeiling)));
  const onsets=trial.episodes.filter(episode=>previouslyDiscounted.some(row=>
    row.target===1 && row.windowStart<=episode.onsetDate && episode.onsetDate<=row.windowEnd
  ));
  return <article className="li-research ms-study mdh-study lrm-study">
    <header className="li-title"><div><h1>{title}</h1><p>Should one healthy indicator and a mild rise in the other reduce the forecast once raw recession risk reaches the existing {limit} alert line?</p></div><a className="li-download" href="/api/download?file=lowriskmild"><Download size={16} aria-hidden="true"/>Monthly forecasts</a></header>
    <RiskComparison rows={previouslyDiscounted} ceiling={trial.spec.rawRiskCeiling}/>
    <p className="li-note">A recession followed {cases.atOrAbove.positiveN} of {cases.atOrAbove.n} previously discounted forecasts at or above {limit}, and {cases.below.positiveN} of {cases.below.n} below it. {onsets.length===1 && <>The positive forecasts share the {month(onsets[0].onsetDate)} recession onset. </>}{Number.isFinite(nearestGap) && <>The closest original forecast was {(nearestGap*100).toFixed(1)} percentage points from the line. </>}These outcomes were already known when the restriction was proposed. The warning level predates this exploratory comparison.</p>
    <ObservedResults trial={trial} priorLabel="Previous mild rule" candidateLabel={'Mild cut below '+limit} finding={improved?'The alert-line limit lowered full-sample and recent-decade Brier versus the hard screen.':undefined}/>
    <Dependence trial={trial} rows={kept}/>
    <YieldPaths trial={trial} download="lowriskmilddraws" finding={'The previous mild rule passed on '+percent(trial.primary.gates.priorJoint.rate)+' and '+percent(trial.replication.gates.priorJoint.rate)+' of the two batches. '+(passed?'With the alert-line limit, both batches reach the '+percent(trial.spec.targetPassRate)+' target.':'The alert-line limit falls short of the '+percent(trial.spec.targetPassRate)+' target in at least one batch.')}/>
    <section className="li-section"><h2>Forecast rule and test period</h2>
      <p>A mild increase in the other indicator can earn the existing small cut only when original risk is strictly below {limit}. At the line or above, the forecast returns to its value before the mild cut. Earlier healthy-signal and permit discounts still apply.</p>
      <p>Each simulated yield history uses its own raw probability for this decision. The same comparison runs within the majority voters and on current, one-month-lagged and three-month-lagged forecasts before recomputing risk momentum and warnings.</p>
      <p>Discount training omits {month(trial.spec.omittedIssue)}. Both training and scoring exclude the full permit contractions starting {listFormat.format(trial.spec.heldOutStarts.map(month))}. Overlapping forecasts share recession outcomes, and both simulation batches replay the same history.</p>
      <p>The {month(trial.latest.issueDate)} research forecast is <strong>{risk(trial.latest.probability)}</strong> conditional on starting in expansion. The homepage publishes the established model.</p>
      <nav className="ms-links" aria-label="Related research"><a className="li-download" href="#mildhealth">Previous mild-deterioration rule</a><a className="li-download" href="#onesidehealth">Earlier healthy-signal discounts</a></nav>
    </section>
  </article>;
}
