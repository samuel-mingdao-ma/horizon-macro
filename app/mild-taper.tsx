'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {MildTaperMonth, MildTaperTrial} from '../lib/mild-taper-types';
import {ObservedResults, YieldPaths} from './multi-donor-health';
import './mild-taper.css';

const dateFormat = new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const listFormat = new Intl.ListFormat('en-US');
const month = (value:string) => dateFormat.format(new Date(value));
const pct = (value:number|null,places=2) => value===null?'Unavailable':(100*value).toFixed(places)+'%';
const fixed = (value:number|null,places:number) => value===null?'Unavailable':value.toFixed(places);
const series = {ICSA:'Jobless claims growth',NFCICREDIT:'Credit stress index',UNRATE:'Unemployment rate','BAA-AAA':'Baa–Aaa credit spread'};

function otherBlocks(row:MildTaperMonth) {
  const reasons:string[]=[];
  if (row.observedSignals<3) reasons.push('Incomplete signal data');
  if (row.votes>1) reasons.push(row.votes+' worsening signals');
  if (row.informativeSpells===0) reasons.push('No historical vote');
  else if (row.informativeSpells>1 && !row.multiSupported) reasons.push('No majority for a cut');
  return reasons;
}

function TaperChart({threshold,rows,selected}:{threshold:number;rows:MildTaperMonth[];selected:MildTaperMonth|undefined}) {
  const end=Math.max(2,Math.ceil(Math.max(...rows.map(r=>r.mildZ??0))));
  const x=(z:number)=>3+94*z/end;
  const y=(weight:number)=>7+77*(1-weight);
  const path=Array.from({length:97},(_,i)=>{
    const z=threshold+(end-threshold)*i/96;
    return 'L '+x(z).toFixed(3)+' '+y((threshold/z)**2).toFixed(3);
  }).join(' ');
  const dots=rows.filter(r=>r.taperFactor!==null && r.mildZ!==null);
  return <figure className="mt-figure">
    <figcaption>Share of the mild discount available</figcaption>
    <div className="mt-chart">
      <span className="mt-y-high">100%</span><span className="mt-y-low">0%</span>
      <div className="mt-plot">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="mt-grid" d={'M3 7 H97 M3 84 H97'}/>
          <path className="mt-before" d={'M3 7 H'+x(threshold)+' V84 H97'}/>
          <path className="mt-after" d={'M3 7 H'+x(threshold)+' '+path}/>
        </svg>
        {dots.map(r=><i key={r.date} className={r.date===selected?.date?'mt-dot selected':'mt-dot'} style={{left:x(r.mildZ!)+'%',top:y(r.taperFactor!)+'%'}}/>)}
        <span className="mt-x" style={{left:x(0)+'%'}}>0</span><span className="mt-x mt-knee" style={{left:x(threshold)+'%'}}>{threshold}</span>
        <span className="mt-x" style={{left:x(end)+'%'}}>{end}</span>
      </div>
    </div>
    <div className="mt-axis-title">Three-month rise in historical standard deviations (SD)</div>
    <div className="mt-key"><span>Gradual discount</span><span>Previous cutoff</span></div>
  </figure>;
}

function MonthEvidence({trial,cohort,above}:{trial:MildTaperTrial;cohort:MildTaperMonth[];above:MildTaperMonth[]}) {
  const [scope,setScope]=useState<'above'|'recent'|'all'>('above');
  const [date,setDate]=useState('');
  const recent=cohort.filter(r=>r.recent), recentAbove=above.filter(r=>r.recent);
  const rows=scope==='above'?above:scope==='recent'?recent:cohort;
  const selected=rows.find(row=>row.date===date)??rows[0];
  const changed=above.filter(r=>r.taperApplied);
  const threshold=trial.spec.mildThreshold;
  const broad=above.filter(r=>r.votes>1 || r.observedSignals<3);
  const noVote=above.filter(r=>r.votes<=1 && r.observedSignals===3 && r.informativeSpells===0);
  const positive=cohort.filter(r=>r.mildZ!==null && r.mildZ>0);
  const noRise=cohort.filter(r=>r.mildZ!==null && r.mildZ<=0);
  const mildRecent=recent.length>0 && recent.every(r=>r.mildZ!==null && r.mildZ>0 && r.mildZ<=threshold);
  const weakVotes=recent.length>0 && recent.every(r=>r.votes>1);
  const splitVote=recent.length>0 && recent.every(r=>r.informativeSpells===2 && r.positiveDonors===1);
  const recentZ=recent.flatMap(r=>r.mildZ===null?[]:[r.mildZ]);
  const range=(values:number[],digits:number)=>[Math.min(...values),Math.max(...values)].map(v=>v.toFixed(digits)).join('–');
  return <section className="li-section" aria-labelledby="mt-crossings">
    <h2 id="mt-crossings">Which months crossed the cutoff?</h2>
    <p>Across {cohort.length} retained contraction months with raw risk below {pct(trial.spec.rawRiskCeiling,0)} and just one healthy indicator, the other indicator rose by more than {threshold} SD in <strong>{above.length} months</strong>. Allowing a smaller discount beyond the cutoff changed <strong>{changed.length}</strong> of those forecasts.</p>
    <p>{positive.length-above.length} other months had positive rises within the cutoff, and {noRise.length} had flat or falling readings. {broad.length} of the {above.length} above-cutoff months failed the three-signal breadth test. Another {noVote.length} passed breadth but lacked a historical vote.</p>
    <div className="mt-evidence">
      <TaperChart threshold={threshold} rows={cohort} selected={selected}/>
      <div className="mt-reading" aria-live="polite" aria-atomic="true">
        {selected && <><h3>{month(selected.date)}</h3>
          <p>{selected.mildSeries?series[selected.mildSeries]:'Change unavailable'}{selected.mildChange!==null && ' · '+(selected.mildChange>0?'+':'')+Number(selected.mildChange.toFixed(4))+' '+(selected.mildSeries==='NFCICREDIT'?'index points':'percentage points')} over three months.</p>
          <dl><div><dt>Standardized change</dt><dd>{fixed(selected.mildZ,3)} SD</dd></div>
            <div><dt>Discount share before other checks</dt><dd>{selected.taperFactor===null?'No rising-signal allowance':pct(selected.taperFactor,1)}</dd></div>
            <div><dt>Refitted cutoff forecast</dt><dd>{pct(selected.priorProbability,4)}</dd></div>
            <div><dt>Gradual-discount forecast</dt><dd>{pct(selected.probability,4)}</dd></div></dl>
          <p>{month(selected.windowStart)} – {month(selected.windowEnd)} · {selected.target?'A recession began.':'Expansion continued.'}</p>
        </>}
      </div>
    </div>
    <fieldset className="mdh-switch"><legend>Inspect issue months</legend>
      <label><input type="radio" name="mt-period" checked={scope==='above'} onChange={()=>setScope('above')}/><span>Above {threshold} SD ({above.length})</span></label>
      <label><input type="radio" name="mt-period" checked={scope==='recent'} onChange={()=>setScope('recent')}/><span>Recent decade ({recent.length})</span></label>
      <label><input type="radio" name="mt-period" checked={scope==='all'} onChange={()=>setScope('all')}/><span>All single-healthy months ({cohort.length})</span></label>
    </fieldset>
    <div className="li-scroll mt-months" role="region" aria-label="Monthly deterioration and discount checks" tabIndex={0}>
      <table><thead><tr><th scope="col">Issue month<small>Raw risk</small></th><th scope="col">Healthy indicator</th><th scope="col">Other indicator<small>Change in SD</small></th><th scope="col">Other checks blocking a cut</th><th scope="col">Recession within a year</th></tr></thead>
        <tbody>{rows.map(row=><tr key={row.date} className={row===selected?'mt-picked':undefined}>
          <th scope="row"><button type="button" aria-pressed={row===selected} onClick={()=>setDate(row.date)}>{month(row.date)}</button><small>{pct(row.rawProbability)}</small></th>
          <td>{row.healthGroup==='employmentOnly'?'Employment':'Credit'}</td><td>{fixed(row.mildZ,3)}</td>
          <td>{otherBlocks(row).join(' · ')||'All passed'}</td><td>{row.target?'Yes':'No'}</td>
        </tr>)}</tbody></table>
    </div>
    {!rows.length && <p>No retained month meets these conditions.</p>}
    <p className="li-note">The dots mark months with a positive measured rise. Select an issue month to inspect its change, outcome and paired forecasts. A flat or improving indicator follows the earlier healthy-signal rule.</p>
    {recent.length>0 && <div className="ms-caveat">
      <h3>The recent decade</h3>
      <p>{recent.length} single-healthy, low-risk forecasts fall between {month(recent[0].date)} and {month(recent[recent.length-1].date)}. {mildRecent ? <>All rises already fit below the cutoff ({range(recentZ,3)} SD). </> : <>{recentAbove.length} rose above the cutoff. </>}{weakVotes && <>The breadth screen recorded {range(recent.map(r=>r.votes),0)} worsening signals across those months. </>}{splitVote && <>Only one of two prior contractions voted for a cut on every issue, short of a majority.</>}</p>
    </div>}
  </section>;
}

function ScoreAttribution({trial}:{trial:MildTaperTrial}) {
  const kept=trial.months.filter(r=>!r.excluded);
  const changed=kept.filter(r=>Math.abs(Math.round(r.probability*1e12)-Math.round(r.hardProbability*1e12))>1);
  const recent=kept.filter(r=>r.recent);
  const strict=recent.length>0 && recent.every(r=>r.primaryPaths.changedVsHard===0 && r.replicationPaths.changedVsHard===0);
  const c=trial.diagnosis.recentConcentration;
  return <div className="ms-caveat mt-attribution">
    <h3>Where the Brier difference comes from</h3>
    <p>The gradual discount changed {trial.diagnosis.changedDates.length} retained forecasts versus the refitted cutoff. Against the hard screen, {changed.length} probabilities differ{changed.length>0 && changed.length<=6 && ' ('+listFormat.format(changed.map(r=>month(r.date)))+')'}. Of those, {changed.filter(r=>r.recent).length} fall in the recent decade.</p>
    {strict && <p>Every retained recent probability equals its hard-screen counterpart on every simulated path. A strict recent-decade Brier win is required for a joint pass.</p>}
    {c.spellStart && c.withoutSpell && <p>Omitting the entire {month(c.spellStart)} contraction from scoring leaves recent Brier at {fixed(c.withoutSpell.rolling120.probabilityBrier,10)} versus {fixed(c.withoutSpell.rolling120.hardBrier,10)} for the hard screen.</p>}
  </div>;
}

export default function MildTaper({trial}:{trial?:MildTaperTrial}) {
  const title='Discounts beyond half a standard deviation';
  if (!trial) return <article className="li-research ms-study mdh-study"><h1>{title}</h1><p>Waiting for the completed research build.</p></article>;
  const cohortDates=new Set(trial.diagnosis.lowRiskSingleDates), aboveDates=new Set(trial.diagnosis.overHalfDates);
  const cohort=trial.months.filter(r=>cohortDates.has(r.date)), above=cohort.filter(r=>aboveDates.has(r.date));
  const direction=(s:MildTaperTrial['observed']['all'])=>s.probabilityBrier===null || s.hardBrier===null?'unavailable':s.probabilityBrier<s.hardBrier?'lower':s.probabilityBrier>s.hardBrier?'higher':'unchanged';
  const passed=[trial.primary,trial.replication].filter(b=>b.gates.joint.rate>=trial.spec.targetPassRate).length;
  return <article className="li-research ms-study mdh-study mt-study">
    <header className="li-title"><div><h1>{title}</h1><p>Can a progressively smaller discount for a worsening signal improve twelve-month recession probabilities after leaving out the June 2017 permit contraction?</p></div>
      <a className="li-download" href="/api/download?file=mildtaper"><Download size={16} aria-hidden="true"/>Monthly forecasts</a></header>
    <MonthEvidence trial={trial} cohort={cohort} above={above}/>
    <ObservedResults trial={trial} priorLabel="Refitted 0.5 SD cutoff" candidateLabel="Gradual discount" finding={'Against the hard screen, full-sample Brier is '+direction(trial.observed.all)+' and recent-decade Brier is '+direction(trial.observed.rolling120)+'.'}/>
    <ScoreAttribution trial={trial}/>
    <YieldPaths trial={trial} download="mildtaperdraws" finding={passed+' of the two batches reached the '+pct(trial.spec.targetPassRate)+' joint-pass target. The refitted cutoff passed on '+pct(trial.primary.gates.priorJoint.rate)+' and '+pct(trial.replication.gates.priorJoint.rate)+' of the same two batches.'}/>
    <section className="li-section"><h2>Forecast rule and exclusions</h2>
      <p>Employment or credit counts as healthy in the lowest {pct(trial.spec.percentileCutoff,0)} of its available history. For deterioration on the other side, divide its three-month rise by the standard deviation of the last {trial.spec.volatilityWindow} usable earlier changes. A positive rise up to {trial.spec.mildThreshold} SD earns the full mild-discount allowance. Beyond it, multiply that allowance by ({trial.spec.mildThreshold} / standardized rise)². At 1 SD, one quarter of the mild allowance remains.</p>
      <p>The discount also requires original risk below {pct(trial.spec.rawRiskCeiling,0)}, all three macro signals, at most one worsening signal and the existing support from prior contractions. Each simulated Treasury path recomputes current and lagged probabilities, momentum and warning votes.</p>
      <p>The two discount policies were refitted after removing {month(trial.spec.omittedIssue)} from training and the five permit contractions beginning {listFormat.format(trial.spec.heldOutStarts.map(month))} from both training and scoring. The 2017 result prompted this historical experiment. Adjacent forecasts share outcomes.</p>
      <p>The {month(trial.latest.issueDate)} research forecast assigns <strong>{pct(trial.latest.probability)}</strong> to recession onset over the following year, conditional on starting in expansion.</p>
      <nav className="ms-links" aria-label="Related research"><a className="li-download" href="#lowriskmild">Previous 30% risk study</a><a className="li-download" href="#mildhealth">Historical volatility and signal sources</a></nav>
    </section>
  </article>;
}
