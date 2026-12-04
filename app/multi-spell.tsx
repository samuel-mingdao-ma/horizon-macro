'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {MultiGate, MultiSpellFold, MultiSpellInfluence, MultiSpellTrial, MultiWindow} from '../lib/multi-spell-types';
import type {SpellChoice} from '../lib/spell-walk-types';
import './leading-indicators.css';
import './multi-spell.css';

const seeds = ['primary','replication'] as const;
const seedNames = {primary:'Primary sample',replication:'Second seed'};
const choices: SpellChoice[] = ['hard','narrow','taper','wide'];
const widths = {hard:'Hard screen',narrow:'2.5% taper',taper:'5% taper',wide:'10% taper'};
const windows: [MultiWindow, string][] = [
  ['all','Full sample'], ['rolling120','Recent 10 years'], ['earlier','Before recent decade'],
  ['earlierWithoutMay2006','Earlier, excluding May 2006'], ['allWithoutMay2006','Full sample, excluding May 2006'],
];
const monthFormat = new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const month = (value: string) => monthFormat.format(new Date(value.slice(0,7)+'-15T12:00:00Z'));
const number = new Intl.NumberFormat('en-US');
const percentage = new Intl.NumberFormat('en-US',{style:'percent',minimumFractionDigits:2,maximumFractionDigits:3});
const pct = (value: number) => percentage.format(value);
const loss = (value: number) => value.toFixed(6);
const signed = (value: number) => (value > 0 ? '+' : '')+loss(value);
const lead = (value: number | null) => value === null ? 'Missed' : value+' mo';
const monthList = (dates: string[]) => new Intl.ListFormat('en-US').format(dates.map(month));
const formatChoice = (value: SpellChoice | null) => value === null ? 'No vote' : widths[value];

function Simulation({trial}: {trial: MultiSpellTrial}) {
  const goal = trial.spec.targetPassRate;
  const passed = seeds.filter(key => trial[key].gates.joint.passed >= trial[key].requiredPasses).length;
  const gates: [MultiGate, string][] = [
    ['fullBetter','Lower full-sample Brier'], ['recentBetter','Lower recent Brier'],
    ['earlyExMayNoWorse','Earlier Brier holds after excluding May'],
    ['lead','Extra month of warning in 2001'], ['quiet','Full and recent false-alarm limits'],
    ['scores','All probability conditions'], ['joint','All conditions after deleting May from training'],
    ['fullyOmittedJoint','Also remove May from full-sample scoring'],
  ];
  return <section className="li-section ms-results">
    <h2>{passed===2?'Both samples reach ':passed===1?'One sample reaches ':'Both samples fall short of '}{pct(goal)}</h2>
    <p>A path must retain the extra month of warning in 2001, stay within the original 30% false-alarm limits and meet every probability-error condition.</p>
    <figure className="ms-rates" aria-label="Share of simulated paths meeting every condition after excluding May 2006 from training">
      {seeds.map(key => {
        const batch=trial[key], result=batch.gates.joint;
        return <div className="ms-rate" key={key}>
          <div>{seedNames[key]}<small>{number.format(result.passed)} of {number.format(result.n)} paths</small></div>
          <strong>{pct(result.rate)}</strong>
          <div className="ms-meter" aria-hidden="true"><span style={{width:pct(result.rate)}}/><i style={{left:pct(goal)}}/></div>
        </div>;
      })}
      <figcaption><i aria-hidden="true"/>{pct(goal)} target on a 0–100% scale. Under the previous discount rule, deleting the month from training gives {pct(trial.primary.gates.oldRefitJoint.rate)} and {pct(trial.replication.gates.oldRefitJoint.rate)}.</figcaption>
    </figure>
    <Concentration trial={trial}/>
    <details><summary>See each condition and its pass rate</summary>
      <div className="li-scroll" role="region" aria-label="Simulation criteria" tabIndex={0}><table><thead><tr><th scope="col">Condition</th>{seeds.map(k=><th key={k} scope="col">{seedNames[k]}</th>)}</tr></thead>
        <tbody>{gates.map(([k,label])=><tr key={k}><th scope="row">{label}</th>{seeds.map(seed=><td key={seed}>{pct(trial[seed].gates[k].rate)}</td>)}</tr>)}</tbody>
      </table></div>
      <p className="li-note">Full and recent Brier must improve against both the hard screen and the original majority model on the same path. The test also enforces the original majority forecast’s observed-yield score ceilings, the earlier score limits and both observed and same-path 30% false-alarm caps. Both simulations use the same historical recession outcomes.</p>
      <a className="li-download" href="/api/download?file=multispelldraws">Download paired simulation paths</a>
    </details>
  </section>;
}

function MayEvidence({influence}: {influence:MultiSpellInfluence}) {
  const [policy,setPolicy] = useState<SpellChoice>('taper');
  const rest = influence.cohort.filter(row=>row.date!==influence.date);
  const otherLoss = rest.reduce((s,r)=>s+r.lossChangeVsHard[policy],0);
  const mayLoss = influence.lossChangeVsHard[policy];
  return <section className="li-section">
    <h2>Why May 2006 moved the discount</h2>
    <p>At the {month(influence.date)} forecast, risk was <strong>{pct(influence.probability)}</strong> and permits had fallen <strong>{Math.abs(influence.permitGrowth6).toFixed(2)}%</strong> over six months. {influence.target===0?'There was no recession onset in the following year. Lowering that forecast reduced its squared error.':'A recession began within the following year. Lowering that forecast increased its squared error.'}</p>
    <div className="ms-control"><label className="li-select">Discount to inspect
      <select value={policy} onChange={e=>setPolicy(e.target.value as SpellChoice)}>{choices.filter(w=>w!=='hard').map(w=><option key={w} value={w}>{widths[w]}</option>)}</select>
    </label></div>
    <div className="ms-influence" aria-live="polite">
      <div><span>{month(influence.date)}</span><b>{signed(mayLoss)}</b></div>
      <div><span>Other informative months in this contraction</span><b>{signed(otherLoss)}</b></div>
      <div><span>Combined change in squared error</span><b>{signed(mayLoss+otherLoss)}</b></div>
    </div>
    <p className="li-note">Each figure sums squared-error changes against the hard screen. Negative values favor the taper. The contraction began in {month(influence.spellStart)}. Its outcomes became eligible for training on {influence.knownFrom}.</p>
    <details><summary>See the months behind this comparison</summary>
      <div className="li-scroll" role="region" aria-label="Informative months in the May 2006 contraction" tabIndex={0}><table><thead><tr><th scope="col">Issue</th><th scope="col">Raw risk</th><th scope="col">Onset within 1 year</th><th scope="col">Loss change</th></tr></thead><tbody>{influence.cohort.map(row=><tr key={row.date}><th scope="row">{month(row.date)}</th><td>{pct(row.probability)}</td><td>{row.target?'Yes':'No'}</td><td>{signed(row.lossChangeVsHard[policy])}</td></tr>)}</tbody></table></div>
    </details>
  </section>;
}

function FoldEvidence({folds,influence}: {folds:MultiSpellFold[];influence:MultiSpellInfluence}) {
  const [selection,setSelection] = useState('');
  const fold = folds.find(f=>f.start===selection) ?? folds.find(f=>f.contributors.some(c=>c.start===influence.spellStart)) ?? folds.at(-1);
  if(!fold) return null;
  const contributors = fold.contributors.filter(c=>c.withoutMayChoice!==null || c.withMayChoice!==null);
  return <section className="li-section">
    <h2>Which contractions set the next discount?</h2>
    <p>At the start of each contraction, every earlier contraction with usable outcomes chooses the taper with the smallest total squared error on its own months. The new model averages those forecasts equally when at least two contractions can distinguish the choices. With fewer than two, it uses the hard screen.</p>
    <div className="ms-control"><label className="li-select">Forecast contraction starting
      <select value={fold.start} onChange={e=>setSelection(e.target.value)}>{folds.map(f=><option key={f.start} value={f.start}>{month(f.start)}{f.end===null?' · open':''}</option>)}</select>
    </label></div>
    <div aria-live="polite" className="ms-fold">
      <h3>{month(fold.start)} discount decision</h3>
      <p>{number.format(fold.trainingSpells)} earlier contractions had certified outcomes before the decision. <strong>{number.format(fold.informativeSpells)} contributed a forecast</strong> after excluding May 2006.{fold.lastTrainingKnown?' The latest training certificate was dated '+fold.lastTrainingKnown+'.':''}</p>
      {contributors.length>0 && <div className="li-scroll" role="region" aria-label="Contribution of each informative prior permit contraction" tabIndex={0}><table>
        <thead><tr><th scope="col">Source contraction</th><th scope="col">Choice with May</th><th scope="col">Choice without May</th><th scope="col">Weight without May</th></tr></thead>
        <tbody>{contributors.map(c=><tr key={c.start}><th scope="row">{month(c.start)}</th><td>{formatChoice(c.withMayChoice)}</td><td>{formatChoice(c.withoutMayChoice)}</td><td>{fold.informativeSpells>=2&&c.withoutMayChoice!==null?pct(1/fold.informativeSpells):'0%'}</td></tr>)}</tbody>
      </table></div>}
      <p>The previous rule pooled losses from all eligible months. It selected <strong>{widths[fold.pooledWithMay].toLowerCase()}</strong> with May in training and <strong>{widths[fold.pooledWithoutMay].toLowerCase()}</strong> without it.{fold.informativeSpells===2?' Removing either contributing contraction would leave only one vote and restore the hard screen.':''}</p>
    </div>
    <a className="li-download" href="/api/download?file=multispellfolds">Download decisions by contraction</a>
  </section>;
}

function Concentration({trial}: {trial: MultiSpellTrial}) {
  const deltas = new Map<string, number>();
  for(const row of trial.months){
    if(!row.spellStart) continue;
    const delta = (row.probability-row.target)**2-(row.hardProbability-row.target)**2;
    deltas.set(row.spellStart,(deltas.get(row.spellStart)??0)+delta);
  }
  const best = [...deltas].sort((a,b)=>a[1]-b[1] || a[0].localeCompare(b[0]))[0];
  if(!best || best[1]>=-1e-12) return <p className="li-note">No evaluated contraction reduces total observed squared error against the hard screen.</p>;
  const [start]=best;
  const retained = trial.months.filter(row=>row.spellStart!==start);
  if(!retained.length) return null;
  const hard=retained.reduce((sum,r)=>sum+(r.hardProbability-r.target)**2,0)/retained.length;
  const avg=retained.reduce((sum,r)=>sum+(r.probability-r.target)**2,0)/retained.length;
  const changed=trial.months.filter(r=>r.spellStart===start && Math.abs(r.probability-r.hardProbability)>1e-12);
  const quiet=changed.filter(r=>r.target===0).length;
  const improving=[...deltas.values()].filter(x=>x< -1e-12).length;
  return <div className="ms-caveat"><h3>How much depends on one test contraction?</h3>
    <p>{improving===1?'Only one evaluated contraction lowered total observed squared error against the hard screen.':'The largest observed reduction in total squared error came from one contraction.'} It began in <strong>{month(start)}</strong>. The rules issued different probabilities in {changed.length} months of that contraction, including {quiet} followed by no recession onset.{changed.length>0&&changed.length<=8?' Those forecasts were '+monthList(changed.map(r=>r.date))+'.':''}</p>
    <p>Exclude that entire contraction from evaluation and full-sample Brier is <strong>{loss(avg)}</strong> for the equal-weight model and <strong>{loss(hard)}</strong> for the hard screen ({number.format(retained.length)} months).</p>
  </div>;
}

function Observed({trial}: {trial: MultiSpellTrial}) {
  const e=trial.episodes.find(e=>e.onsetDate.startsWith('2001-'));
  const baseline=trial.observed.all, recent=trial.observed.rolling120;
  return <section className="li-section">
    <h2>Probability errors on observed yields</h2>
    <p>May 2006 is deleted from every subsequent training decision. The two explicitly labeled rows also remove it from scoring. Smaller Brier scores mean more accurate probabilities.</p>
    <div className="li-scroll" role="region" aria-label="Brier scores after deleting May 2006 from training" tabIndex={0}><table>
      <thead><tr><th scope="col">Evaluation window</th><th scope="col">Hard screen</th><th scope="col">Prior refit</th><th scope="col">Equal-weight forecasts</th></tr></thead>
      <tbody>{windows.map(([k,label])=>{const v=trial.observed[k]; return <tr key={k}><th scope="row">{label}<small>{number.format(v.n)} months</small></th><td>{loss(v.hardBrier)}</td><td>{loss(v.oldRefitBrier)}</td><td>{loss(v.probabilityBrier)}</td></tr>;})}</tbody>
    </table></div>
    <h3 className="ms-subhead">Warning lead and false alarms</h3>
    <p>{e&&<>The 2001 recession warning led onset by <strong>{lead(e.lead)}</strong>, compared with {lead(e.levelLead)} at the 30% threshold. </>}The new rule issued <strong>{baseline.quiet}</strong> false monthly warnings in the full sample and <strong>{recent.quiet}</strong> in the recent decade. The original 30% threshold issued {baseline.levelQuiet} and {recent.levelQuiet}.</p>
    <details><summary>Compare first warnings before each recession</summary>
      <div className="li-scroll" role="region" aria-label="Lead time before each recession" tabIndex={0}><table><thead><tr><th scope="col">Recession onset</th><th scope="col">30% threshold</th><th scope="col">Prior warning</th><th scope="col">New warning</th></tr></thead><tbody>{trial.episodes.map(episode=><tr key={episode.onsetDate}><th scope="row">{month(episode.onsetDate)}{episode.coverage==='partial'&&<small>Partial window</small>}</th><td>{lead(episode.levelLead)}</td><td>{lead(episode.priorLead)}</td><td>{lead(episode.lead)}</td></tr>)}</tbody></table></div>
    </details>
  </section>;
}

export default function MultiSpell({trial}:{trial?: MultiSpellTrial}){
  const title='Recession forecasts without May 2006';
  if(!trial) return <article className="li-research ms-study"><h1>{title}</h1><p>The next completed research build will supply this experiment.</p></article>;
  return <article className="li-research ms-study">
    <header className="li-title"><div><h1>{title}</h1><p>Does the permit discount survive when May 2006 is removed from training and each earlier contraction gets an equal say?</p></div><a className="li-download" href="/api/download?file=multispell"><Download size={16} aria-hidden="true"/>Monthly forecasts</a></header>
    <Simulation trial={trial}/>
    <MayEvidence influence={trial.influence}/>
    <FoldEvidence folds={trial.folds} influence={trial.influence}/>
    <Observed trial={trial}/>
    <section className="li-section"><h2>How the forecast is tested</h2>
      <p>A contraction is a consecutive run of negative six-month building permit growth. Each new contraction uses only completed earlier contractions whose outcomes could be certified before its first issue. The forecast weights stay fixed through that contraction. The hard screen stops discounting risk as soon as permits contract. A 5% taper instead reduces the discount gradually until a 5% permit decline eliminates it. <a href="https://fred.stlouisfed.org/series/PERMIT">FRED building permits series</a></p>
      <p>The alert still requires two of three economic signals to deteriorate when an existing warning falls between 30% and 32%, including the lower edge. The path tests reprice yields and repeat the historical model choices. Both seeds replay the same business cycles using data that may have been revised.</p>
      {trial.latest.probability!==null&&<p>For <strong>{month(trial.latest.issueDate)}</strong>, the estimated probability of a recession starting within the next year, conditional on expansion, is <strong>{pct(trial.latest.probability)}</strong>.{trial.latest.alert!==null?' The warning is '+(trial.latest.alert?'on.':'off.'):''}</p>}
      <nav className="ms-links" aria-label="Related research"><a className="li-download" href="#cycleholdout">Hold out the 2024 contraction</a><a className="li-download" href="#bandconfirm">Near-30% alert confirmation</a><a className="li-download" href="#spellwalk">Previous rolling discount test</a></nav>
    </section>
  </article>;
}
