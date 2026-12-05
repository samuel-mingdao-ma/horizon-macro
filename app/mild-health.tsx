'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {MildCohort, MildHealthTrial, MildMonth, MildSeries} from '../lib/mild-health-types';
import {ObservedResults, YieldPaths} from './multi-donor-health';
import './mild-health.css';

const dateFormat = new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const fullDate = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
const month = (date:string) => dateFormat.format(new Date(date));
const number = new Intl.NumberFormat('en-US',{maximumFractionDigits:4});
const raw = (value:number|null|undefined) => value==null?'—':number.format(value);
const zScore = (value:number|null|undefined) => value==null?'—':value.toFixed(3);
const risk = (value:number|null) => value===null?'Unavailable':(100*value).toFixed(3)+'%';
const series = {
  ICSA:{label:'Initial jobless claims growth',units:'percentage points'},
  NFCICREDIT:{label:'Chicago Fed credit subindex',units:'index points'},
  UNRATE:{label:'Unemployment rate',units:'percentage points'},
  'BAA-AAA':{label:'Baa–Aaa corporate yield spread',units:'percentage points'},
} satisfies Record<MildSeries,{label:string;units:string}>;
const seriesNames = Object.keys(series) as MildSeries[];
const cohortNames = ['Recent decade','Before recession'] as const;
const isSingle = (r:MildMonth) => r.healthGroup==='employmentOnly'||r.healthGroup==='creditOnly';

function Comparison({trial,rows}:{trial:MildHealthTrial;rows:MildMonth[]}) {
  const {recentWorsening,preRecessionWorsening,overlapN} = trial.diagnosis;
  const sets=[recentWorsening,preRecessionWorsening];
  const both=sets.map(group=>rows.filter(r=>group.dates.includes(r.date)));
  const atRisk=[rows.filter(r=>isSingle(r)&&r.recent),rows.filter(r=>isSingle(r)&&r.target===1)];
  const allZ=both.flatMap(group=>group.flatMap(r=>r.mildZ===null?[]:[r.mildZ]));
  const max=Math.max(1,Math.ceil(Math.max(trial.spec.mildThreshold,...allZ)*2)/2);
  const onsets=trial.episodes.filter(e=>both[1].some(r=>r.windowStart<=e.onsetDate && e.onsetDate<=r.windowEnd));
  const pandemicWindows=both[0].filter(r=>r.date>='2021-09-01' && r.date<='2022-01-01' && r.mildSeries==='NFCICREDIT' &&
    r.mildReferenceN===60 && r.mildReferenceStart && r.mildReferenceStart<='2020-04-01' && r.mildReferenceEnd && r.mildReferenceEnd>='2020-04-01');
  const shared=seriesNames.filter(key=>sets.every(group=>(group.bySeries[key]?.n??0)>0));
  return <section className="li-section mh-compare" aria-labelledby="mh-compare-title">
    <h2 id="mh-compare-title">How large were the increases?</h2>
    <p>Each forecast began in expansion, with building permits contracting and exactly one of employment or credit in the healthiest quarter of its history. The charts compare months when the other indicator rose over three months.</p>
    <div className="mh-pair">{sets.map((group,i)=><figure key={cohortNames[i]}>
      <figcaption>{cohortNames[i]}</figcaption>
      <div className="mh-median"><strong>{zScore(group.medianZ)}</strong><span>median rise in SD</span></div>
      <div className="mh-bars" aria-hidden="true">
        {both[i].map(r=><i key={r.date} className={r.mildZ===null?'mh-unmeasured':r.mildDeterioration?'mh-mild':''}
          style={{height:r.mildZ===null?'0.1rem':Math.max(1,100*r.mildZ/max)+'%'}}/>)}
        <span className="mh-cut" style={{bottom:(100*trial.spec.mildThreshold/max)+'%'}}/>
      </div>
      <p>{group.mildN} of {group.scaledN} measured increases were mild. The other indicator rose in {group.n} of {atRisk[i].length} single-healthy months{atRisk[i].some(r=>r.otherDirection===null)?' (some directions unavailable)':''}.</p>
    </figure>)}</div>
    <p className="mh-legend">Each bar is one month, in date order. Both charts run from 0 to {max} standard deviations (SD). The dashed line marks the {trial.spec.mildThreshold} SD limit.{sets.some(g=>g.n>g.scaledN)&&' A baseline mark denotes an unavailable scale.'}</p>
    <p className="li-note">A recession followed {recentWorsening.positiveN} of the {recentWorsening.n} recent forecasts. The pre-recession group covers {onsets.length} recession {onsets.length===1?'onset':'onsets'}{onsets.length>0&&' ('+new Intl.ListFormat('en-US').format(onsets.map(x=>month(x.onsetDate)))+')'}. Adjacent 12-month windows overlap. {shared.length===0 && recentWorsening.n>0 && preRecessionWorsening.n>0 && 'The two groups use different underlying series, so raw magnitudes are reported separately by indicator. '}{overlapN>0&&<>{overlapN} {overlapN===1?'month appears':'months appear'} in both groups. </>}</p>
    {pandemicWindows.length===5 && <p>The five Chicago Fed credit readings from September 2021 through January 2022 used reference windows that include the April 2020 credit shock. That episode increases the volatility denominator, making later moves look smaller on the SD scale.</p>}
    <details><summary>Compare raw magnitudes by indicator</summary>
      <p>Each cell gives the median raw three-month rise for one indicator and its forecast-month count.</p>
      <div className="li-scroll mh-raw-table" role="region" aria-label="Median raw change by series" tabIndex={0}>
        <table><thead><tr><th scope="col">Indicator</th>{cohortNames.map(name=><th scope="col" key={name}>{name}</th>)}</tr></thead>
          <tbody>{seriesNames.filter(k=>sets.some(g=>(g.bySeries[k]?.n??0)>0)).map(key=>
            <tr key={key}><th scope="row">{series[key].label}<small>{series[key].units}</small></th>
              {sets.map((g,i)=>{const item=g.bySeries[key];return <td key={i}>{raw(item?.medianChange)}<small>{item?.n??0} months</small></td>;})}</tr>)}</tbody></table>
      </div>
    </details>
  </section>;
}

function reason(r:MildMonth) {
  if (r.mildApplied) return 'New discount applied';
  if (r.otherDirection===null) return 'No dated three-month comparison';
  if (r.otherDirection!==1) return 'Stable or falling signal uses the previous rule';
  if (r.mildZ===null) return 'A usable historical scale was unavailable';
  if (!r.mildDeterioration) return 'Rise above the mild limit';
  if (!r.mildEligible) return r.observedSignals<3?'Incomplete three-signal reading':'Two or more signals worsened';
  if (!r.mildSupported) return r.informativeSpells===0?'No informative prior contraction':'Past contractions lacked majority support';
  return 'Previous forecast already as low or lower';
}

function MonthlyEvidence({trial,rows}:{trial:MildHealthTrial;rows:MildMonth[]}) {
  const [scope,setScope]=useState<'recent'|'before'|'changed'>('recent');
  const [selection,setSelection]=useState('');
  const recent=rows.filter(r=>r.recent && isSingle(r));
  const before=rows.filter(r=>trial.diagnosis.preRecessionWorsening.dates.includes(r.date));
  const changed=rows.filter(r=>r.mildApplied);
  const shown=scope==='recent'?recent:scope==='before'?before:changed;
  const selected=shown.find(r=>r.date===selection)??shown[0];
  function inspect(value:typeof scope) {setScope(value);setSelection('');}
  return <section className="li-section" aria-labelledby="mh-cases-title">
    <h2 id="mh-cases-title">Inspect the forecast months</h2>
    <fieldset className="mdh-switch"><legend>Forecast group</legend>{([
      ['recent','Recent single-healthy months',recent],['before','Pre-recession increases',before],['changed','Newly reduced forecasts',changed],
    ] as const).map(([key,label,data])=><label key={key}><input type="radio" name="mh-case-group" checked={key===scope} onChange={()=>inspect(key)}/><span>{label} ({data.length})</span></label>)}</fieldset>
    {selected ? <>
      <div className="li-scroll mh-months" role="region" aria-label="Monthly changes and forecast decisions" tabIndex={0}>
        <table><thead><tr><th scope="col">Forecast month</th><th scope="col">Other indicator</th><th scope="col">3-month rise</th><th scope="col">Rise in SD</th><th scope="col">Discount decision</th></tr></thead>
          <tbody>{shown.map(r=><tr key={r.date} className={r.date===selected.date?'mh-current':undefined}>
            <th scope="row"><button type="button" aria-pressed={selected.date===r.date} onClick={()=>setSelection(r.date)}>{month(r.date)}</button></th>
            <td>{r.mildSeries?series[r.mildSeries].label:'Unavailable'}</td><td>{raw(r.mildChange)}<small>{r.mildSeries?series[r.mildSeries].units:''}</small></td>
            <td>{zScore(r.mildZ)}</td><td>{reason(r)}</td></tr>)}</tbody></table>
      </div>
      <div className="mh-detail" aria-live="polite" aria-atomic="true">
        <h3>{month(selected.date)} forecast</h3>
        <p>{selected.otherDirectionFeatureDate&&selected.otherDirectionComparisonDate&&<>The indicator change spans {month(selected.otherDirectionComparisonDate)} to {month(selected.otherDirectionFeatureDate)}. </>}
          {selected.mildVintage&&<>The {selected.mildSource==='FRASER H.15'?'H.15 bulletin':'ALFRED vintage'} dates to {fullDate.format(new Date(selected.mildVintage))}. </>}
          {selected.mildScale!==null&&selected.mildSeries&&<>The historical SD was {raw(selected.mildScale)} {series[selected.mildSeries].units}. </>}
          {selected.mildReferenceStart && selected.mildReferenceEnd && <>The {selected.mildReferenceN} earlier changes ended between {month(selected.mildReferenceStart)} and {month(selected.mildReferenceEnd)}. </>}</p>
        <p>{selected.votes} of {selected.observedSignals} observed signals worsened. {selected.positiveDonors} of {selected.informativeSpells} informative prior contractions favored a discount. <strong>{reason(selected)}.</strong></p>
        <p>Previous forecast <strong>{risk(selected.priorProbability)}</strong> · With the mild-rise rule <strong>{risk(selected.probability)}</strong>. {selected.target?'A recession began':'Expansion continued'} during {month(selected.windowStart)} – {month(selected.windowEnd)}.</p>
      </div>
    </> : <p className="li-note" role="status">There are no retained forecasts in this group.</p>}
  </section>;
}

function Gates({trial}:{trial:MildHealthTrial}) {
  const {recentWorsening:recent,preRecessionWorsening:before}=trial.diagnosis;
  const steps: [keyof Pick<MildCohort,'n'|'scaledN'|'mildN'|'eligible'|'supported'|'changed'>,string][]=[
    ['n','Other indicator rose'],['scaledN','Usable historical scale'],['mildN','Rise within mild limit'],
    ['eligible','Three signals observed, at most one worsening'],['supported','Historical contraction support'],['changed','Forecast reduced further'],
  ];
  return <section className="li-section" aria-labelledby="mh-rule-title">
    <h2 id="mh-rule-title">When did a small rise earn a discount?</h2>
    <p>A positive change up to {trial.spec.mildThreshold} SD earns consideration for {100*trial.spec.mildWeight}% of the original small discount, half the amount allowed when the other signal is flat or falling. The limit and discount were fixed before comparing the groups.</p>
    <div className="li-scroll mh-gates" role="region" aria-label="Qualification for a mild-rise discount" tabIndex={0}>
      <table><thead><tr><th scope="col">Successive requirements</th>{cohortNames.map(name=><th scope="col" key={name}>{name}</th>)}</tr></thead>
        <tbody>{steps.map(([key,label])=><tr key={key}><th scope="row">{label}</th><td>{recent[key]}</td><td>{before[key]}</td></tr>)}</tbody></table>
    </div>
    <details><summary>How the forecast-date scale and discount are calculated</summary>
      <p>Divide the current three-month change by the sample standard deviation of the last {trial.spec.volatilityWindow} eligible three-month changes. Each historical change ends strictly before the current input month. Either endpoint falling in an excluded training period disqualifies that historical change. A missing or zero scale withholds the new discount.</p>
      <p>Both readings and reference changes come from the same series and issue-date vintage, with inputs lagged two months. The underlying probability model, permit growth and existing three-signal deterioration count still use revised data.</p>
      <p>One completed informative contraction supplies a reference. With multiple references, a majority must favor a positive discount. The benefit shrinks as permits contract more deeply and when raw risk falls below {100*trial.spec.upper}%. The candidate takes the lower of the resulting probability and the previous forecast.</p>
    </details>
  </section>;
}

export default function MildHealth({trial}:{trial?:MildHealthTrial}) {
  const title='Recession risk under mild deterioration';
  if (!trial) return <article className="li-research ms-study mdh-study mh-study"><h1>{title}</h1><p>Waiting for the completed research build.</p></article>;
  const kept=trial.months.filter(r=>!r.excluded);
  const contracting=kept.filter(r=>r.spellStart!==null);
  const inherited=kept.filter(r=>Math.abs(r.priorProbability-r.hardProbability)>1e-12);
  const changed=kept.filter(r=>r.mildApplied);
  const onsets=changed.filter(r=>r.target===1).length;
  const cost=changed.filter(r=>r.target===1).reduce((s,r)=>s+r.lossChangeVsPrior,0);
  const gain=-changed.filter(r=>r.target===0).reduce((s,r)=>s+r.lossChangeVsPrior,0);
  const allRecentPass=(['primary','replication'] as const).every(k=>trial[k].gates.recentBetter.passed===trial[k].n);
  const noFullOrEarlyPass=(['primary','replication'] as const).every(k=>trial[k].gates.fullBetter.passed===0 && trial[k].gates.earlyNoWorse.passed===0);
  const direction=(r:typeof trial.observed.all)=>r.probabilityBrier===null || r.hardBrier===null?'unavailable':r.probabilityBrier<r.hardBrier?'lower':r.probabilityBrier>r.hardBrier?'higher':'unchanged';
  return <article className="li-research ms-study mdh-study mh-study">
    <header className="li-title"><div><h1>{title}</h1><p>Can a small rise in the weaker of two indicators justify reducing the next year’s recession probability?</p></div><a className="li-download" href="/api/download?file=mildhealth"><Download size={16} aria-hidden="true"/>Monthly forecasts</a></header>
    <Comparison trial={trial} rows={contracting}/>
    <Gates trial={trial}/>
    <MonthlyEvidence trial={trial} rows={contracting}/>
    <ObservedResults trial={trial} priorLabel="Flat-or-falling rule" candidateLabel="Mild-rise rule" finding={'Relative to the hard screen, full-sample Brier is '+direction(trial.observed.all)+' and recent-decade Brier is '+direction(trial.observed.rolling120)+'.'}/>
    <p className="li-note mh-attribution">The previous rule already changed {inherited.length} retained forecasts relative to the hard screen{inherited.length>0&&inherited.length<=4&&' ('+new Intl.ListFormat('en-US').format(inherited.map(r=>month(r.date)))+')'}. The mild-rise extension reduced {changed.length} additional forecasts{changed.length>0?' across '+new Set(changed.map(r=>r.spellStart)).size+' permit contractions. A recession followed '+onsets+' of the '+changed.length+' newly reduced forecasts.':'.'} {cost>0 && gain>0 && <>Across changed months, the added squared error before recessions was {(cost/gain).toFixed(1)} times the reduction during continued expansions.</>}</p>
    <YieldPaths trial={trial} download="mildhealthdraws" finding={allRecentPass && noFullOrEarlyPass?'Every path improved recent-decade Brier. Both batches recorded zero passes for the full-sample improvement and earlier-error conditions.':undefined}/>
    <section className="li-section"><h2>Forecast scope and latest reading</h2>
      <p>Discount training and historical references omit {month(trial.spec.omittedIssue)}. Both training and the main scorecard exclude the permit contractions starting {new Intl.ListFormat('en-US').format(trial.spec.heldOutStarts.map(month))}.</p>
      <p>For {month(trial.latest.issueDate)}, the probability of entering recession within twelve months, conditional on starting in expansion, is <strong>{risk(trial.latest.probability)}</strong>. The hard-screen forecast is {risk(trial.latest.hardProbability)}. The homepage continues to publish the established model.</p>
      <nav className="ms-links" aria-label="Related research"><a className="li-download" href="#onesidehealth">Previous single-signal rule</a><a className="li-download" href="#proxyhealth">Signal sources and releases</a></nav>
    </section>
  </article>;
}
