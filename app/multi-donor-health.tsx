'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import type {CycleGate} from '../lib/cycle-holdout-types';
import type {MultiDonorHealthTrial, MultiDonorMonth} from '../lib/multi-donor-health-types';
import type {SpellWindow} from '../lib/spell-walk-types';
import './leading-indicators.css';
import './multi-spell.css';
import './multi-donor-health.css';

const dateFormat = new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const numberFormat = new Intl.NumberFormat('en-US');
const percentFormat = new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:2});
const month = (s:string) => dateFormat.format(new Date(s));
const count = (n:number) => numberFormat.format(n);
const pct = (n:number|null) => n===null?'—':percentFormat.format(n);
const brier = (n:number|null) => n===null?'—':n.toFixed(7);
const windows:[SpellWindow,string][] = [
  ['all','Full sample'],['rolling120','Recent ten years'],['earlier','Earlier history'],
  ['earlierWithoutMay2006','Earlier, excluding May 2006'],
];
const batches = [['primary','Primary simulation'],['replication','Second simulation']] as const;
const gates:[CycleGate,string][] = [
  ['fullBetter','Lower full-sample Brier'],['recentBetter','Lower recent-decade Brier'],
  ['earlyNoWorse','Both earlier Brier limits'],['lead','Extra warning month in 2001'],
  ['quiet','All false-alarm limits'],['scores','All probability-score limits'],['joint','Every condition on the same path'],
  ['priorJoint','Every condition with the previous rule refitted'],
];

function SignalOverlap({trial,retained,contracting}:{trial:MultiDonorHealthTrial;retained:MultiDonorMonth[];contracting:MultiDonorMonth[]}) {
  const [scope,setScope] = useState<'contraction'|'retained'>('contraction');
  const cases = scope==='contraction'?contracting:retained;
  const cutoff = trial.spec.percentileCutoff;
  const grid = [[0,0],[0,0]];
  let available = 0;
  for (const r of cases) {
    if (r.claimsRank===null || r.creditRank===null) continue;
    grid[r.claimsRank<=cutoff?0:1][r.creditRank<=cutoff?0:1]++;
    available++;
  }
  const missing = cases.length-available;
  return <section className="li-section mdh-section" aria-labelledby="mdh-health">
    <h2 id="mdh-health">Did employment and credit both look healthy?</h2>
    <p>Each forecast uses the jobless claims and credit stress readings available before it was issued. A reading in the lowest {pct(cutoff)} of its own history qualifies as healthy.</p>
    <fieldset className="mdh-switch"><legend>Forecast months</legend>
      {([['contraction','During permit contractions'],['retained','All retained months']] as const).map(([key,label])=>
        <label key={key}><input type="radio" name="mdh-scope" checked={scope===key} onChange={()=>setScope(key)}/><span>{label}</span></label>)}
    </fieldset>
    <div className="mdh-overlap" aria-live="polite" aria-atomic="true">
      <table><caption>Joint health of {count(available)} months with both readings</caption>
        <thead><tr><td/><th scope="col">Credit healthy</th><th scope="col">Credit above cutoff</th></tr></thead>
        <tbody>{grid.map((row,i)=><tr key={i}><th scope="row">{i===0?'Claims healthy':'Claims above cutoff'}</th>
          {row.map((n,j)=><td className={i===0&&j===0?'mdh-joint':undefined} key={j}>{count(n)}</td>)}</tr>)}</tbody>
      </table>
      <p className="li-note">{count(missing)} of {count(cases.length)} months lack at least one usable historical rank. The discount requires two observed ranks.</p>
    </div>
    <details><summary>Coverage and the four excluded contractions</summary>
      <p>Each percentile uses at least {trial.spec.minimumHistory} earlier observations from the release available by the day before issue. Signals carry a two-month lag. The employment and credit ranks use ALFRED archives. Base probabilities and permit growth use revised series.</p>
      <div className="li-scroll" role="region" aria-label="Signal coverage in the four held-out contractions" tabIndex={0}>
        <table><thead><tr><th scope="col">Contraction began</th><th scope="col">Forecast months</th><th scope="col">Both healthy</th></tr></thead>
          <tbody>{trial.spec.heldOutStarts.map(start=>{
            const group=trial.months.filter(r=>r.spellStart===start);
            const healthy=group.filter(r=>r.jointlyHealthy);
            return <tr key={start}><th scope="row">{month(start)}</th><td>{count(group.length)}</td><td>{count(healthy.length)}{healthy.length>0&&<small>{healthy.map(r=>month(r.date)).join(', ')}</small>}</td></tr>;
          })}</tbody>
        </table>
      </div>
      <p className="li-note">These months are shown for context. The main test excludes their entire contractions from scoring, discount fitting and historical rank references.</p>
    </details>
  </section>;
}

function ContractionVotes({trial,contracting}:{trial:MultiDonorHealthTrial;contracting:MultiDonorMonth[]}) {
  const d=trial.diagnosis;
  const multiple=contracting.filter(r=>r.informativeSpells>=2);
  const ties=multiple.filter(r=>2*r.positiveDonors===r.informativeSpells).length;
  const worsening=multiple.filter(r=>r.votes>=2).length;
  const tiers = [
    {name:'No informative prior contraction',all:contracting.filter(r=>r.informativeSpells===0).length,qualified:d.zeroDonors},
    {name:'Exactly one',all:contracting.filter(r=>r.informativeSpells===1).length,qualified:d.oneDonor},
    {name:'Two or more',all:contracting.filter(r=>r.informativeSpells>=2).length,qualified:d.multipleDonors},
  ];
  return <section className="li-section" aria-labelledby="mdh-votes">
    <h2 id="mdh-votes">Which months did the one-contraction rule exclude?</h2>
    <p>A past contraction can vote after its outcomes are known and its forecasts distinguish the available discount sizes. In a forecast month, the other conditions require falling permits, two healthy ranks, all three signals observed and at most one deteriorating signal.</p>
    <div className="li-scroll" role="region" aria-label="Reference counts with and without other qualification criteria" tabIndex={0}>
      <table><thead><tr><th scope="col">Prior contractions</th><th scope="col">All retained contraction months</th><th scope="col">Meeting all other conditions</th></tr></thead>
        <tbody>{tiers.map(t=><tr key={t.name}><th scope="row">{t.name}</th><td>{count(t.all)}</td><td>{count(t.qualified)}</td></tr>)}</tbody></table>
    </div>
    <p><strong>{count(d.blockedByCount)} otherwise eligible months</strong> fell outside the previous rule’s exactly-one requirement. Of the {count(d.multipleDonors)} with multiple references, {count(d.majoritySupported)} received a strict majority of votes for a positive discount. The extension lowered {count(d.incrementalDiscounts)} retained forecasts.</p>
    {multiple.length>0 && <details><summary>Votes and outcomes for all {count(multiple.length)} multi-reference months</summary>
      <p>{count(ties)} of these months had an even split between hard-screen and positive-discount votes. At least two economic signals were deteriorating in {count(worsening)} months.</p>
      <div className="li-scroll mdh-vote-cases" role="region" aria-label="Multi-reference forecasts, votes and observed outcomes" tabIndex={0}>
        <table><thead><tr><th scope="col">Forecast month</th><th scope="col">Votes for a discount</th><th scope="col">Worsening signals</th><th scope="col">Both healthy</th><th scope="col">Prior rule</th><th scope="col">Extension</th><th scope="col">Following 12 months</th></tr></thead>
          <tbody>{multiple.map(r=><tr key={r.date}><th scope="row">{month(r.date)}</th><td>{r.positiveDonors} / {r.informativeSpells}</td><td>{r.votes} / {r.observedSignals}</td><td>{r.claimsRank===null || r.creditRank===null?'Incomplete':r.jointlyHealthy?'Yes':'No'}</td><td>{pct(r.priorProbability)}</td><td>{pct(r.probability)}</td><td>{r.target?'Recession onset':'Expansion continued'}</td></tr>)}</tbody></table>
      </div>
    </details>}
    <details><summary>How multiple contractions can authorize a small discount</summary>
      <p>Each completed informative contraction receives one vote. A majority means more than half prefer any positive discount to the hard screen. With two or more voters and a majority in favor, the model takes the larger of the existing consensus discount and the small discount previously allowed with one reference.</p>
      <p>At original probability <em>p</em>, the small discount subtracts <strong>c × p × min(p / {trial.spec.upper.toFixed(2)}, 1)</strong>. The relative cut <em>c</em> is capped at {pct(trial.spec.maximumSingleRelativeCut)} and shrinks as the six-month drop in permits deepens. The previous rule is refitted using the same four exclusions to isolate the effect of expanding eligibility.</p>
    </details>
  </section>;
}

export function ObservedResults({trial, priorLabel='Previous rule, refitted', candidateLabel='Multi-reference rule', finding}:{
  trial:Pick<MultiDonorHealthTrial,'observed'|'episodes'|'concentration'|'spec'>;
  priorLabel?:string;
  candidateLabel?:string;
  finding?:string;
}) {
  const lead=trial.episodes.find(r=>r.onsetDate.startsWith('2001'));
  const c=trial.concentration;
  return <section className="li-section" aria-labelledby="mdh-results">
    <h2 id="mdh-results">Forecast errors and warning dates</h2>
    {finding && <p><strong>{finding}</strong></p>}
    <p>Lower Brier means a smaller average squared error in the twelve-month recession probabilities. All three columns score the same expansion months after excluding {trial.spec.heldOutStarts.length} complete permit contractions.</p>
    <div className="li-scroll mdh-wide" role="region" aria-label="Brier scores for three policies and observed false alarms" tabIndex={0}>
      <table><thead><tr><th scope="col">Scoring window</th><th scope="col">Hard screen</th><th scope="col">{priorLabel}</th><th scope="col">{candidateLabel}</th><th scope="col">False alarms<small>New / 30% line</small></th></tr></thead>
        <tbody>{windows.map(([key,label])=>{
          const s=trial.observed[key];
          return <tr key={key}><th scope="row">{label}<small>{count(s.n)} months</small></th>
            <td>{brier(s.hardBrier)}</td><td>{brier(s.priorBrier)}</td><td>{brier(s.probabilityBrier)}</td><td>{s.quiet} / {s.levelQuiet}</td></tr>;
        })}</tbody></table>
    </div>
    {lead && <p>The new rule gave <strong>{lead.lead===null?'no advance warning':lead.lead+' months of advance warning'}</strong> for the 2001 recession. The 30% line gave {lead.levelLead??0} months.</p>}
    {c.spellStart && c.withoutSpell && <p>Removing the contribution of the contraction beginning {month(c.spellStart)} from scoring leaves full and recent-decade Brier at {brier(c.withoutSpell.all.probabilityBrier)} and {brier(c.withoutSpell.rolling120.probabilityBrier)}. The corresponding hard-screen scores are {brier(c.withoutSpell.all.hardBrier)} and {brier(c.withoutSpell.rolling120.hardBrier)}.</p>}
  </section>;
}

export function YieldPaths({trial, download='multidonorhealthdraws', finding}:{
  trial:Pick<MultiDonorHealthTrial,'spec'|'primary'|'replication'>;
  download?:string;
  finding?:string;
}) {
  const none=batches.every(([id])=>trial[id].gates.fullBetter.passed===0 && trial[id].gates.recentBetter.passed===0);
  return <section className="li-section" aria-labelledby="mdh-sims">
    <h2 id="mdh-sims">Joint passes under historical yield changes</h2>
    <p>Each simulated path must satisfy every probability, warning and false-alarm condition. The target is {pct(trial.spec.targetPassRate)} in each independently seeded batch.</p>
    <figure className="ms-rates">{batches.map(([id,label])=>{
      const g=trial[id].gates.joint;
      return <div className="ms-rate" key={id}><div>{label}<small>{count(g.passed)} / {count(trial[id].n)} pass</small></div>
        <strong>{pct(g.rate)}</strong><div className="ms-meter" aria-hidden="true"><span style={{width:pct(g.rate)}}/><i style={{left:pct(trial.spec.targetPassRate)}}/></div></div>;
    })}<figcaption><i/> Joint-pass target. Both batches use the same historical economic episodes.</figcaption></figure>
    {finding ? <p>{finding}</p> : none && <p>Across both batches, zero paths produce a strict full-sample or recent-decade Brier win. A joint pass requires improvement in both windows.</p>}
    <details><summary>Pass rate for each condition</summary>
      <div className="li-scroll" role="region" aria-label="Joint simulation gates" tabIndex={0}><table><thead><tr><th scope="col">Condition</th>{batches.map(([k,l])=><th scope="col" key={k}>{l}</th>)}</tr></thead><tbody>
        {gates.map(([g,label])=><tr key={g}><th scope="row">{label}</th>{batches.map(([k])=><td key={k}>{pct(trial[k].gates[g].rate)}</td>)}</tr>)}</tbody></table></div>
      <p className="li-note">The yield replay recalculates current and lagged risk, its rate of change and the majority-confirmed warning. The false-alarm limits use the observed and simulated 30% rules, both before and after the scoring exclusions. The full and recent score tests also preserve the previous expansion-model comparisons.</p>
    </details>
    <a className="li-download" href={'/api/download?file='+download}><Download size={16} aria-hidden="true"/>Simulation records</a>
  </section>;
}

export default function MultiDonorHealth({trial}:{trial?:MultiDonorHealthTrial}) {
  const title='Recession risk across permit contractions';
  if (!trial) return <article className="li-research ms-study mdh-study"><h1>{title}</h1><p>Waiting for the completed research build.</p></article>;
  const retained=trial.months.filter(r=>!r.excluded);
  const contracting=retained.filter(r=>r.spellStart!==null);
  const spells=new Set(contracting.map(r=>r.spellStart)).size;
  const d=trial.diagnosis;
  return <article className="li-research ms-study mdh-study">
    <header className="li-title"><div><h1>{title}</h1><p>Can support from several past building-permit contractions justify lowering recession risk when employment and credit both look healthy?</p></div>
      <a className="li-download" href="/api/download?file=multidonorhealth"><Download aria-hidden="true" size={16}/>Monthly forecasts</a></header>
    <div className="mdh-finding"><div><strong>{count(d.healthyContraction)}</strong><span> of {count(d.contraction)} months</span></div>
      <p>had two healthy readings during the {count(spells)} retained permit contractions. {count(d.healthyOutsideContraction)} jointly healthy months fell outside a contraction.
        {d.healthyContraction===0?' The extra voting rule had no qualifying month where its effect could be measured.':null}</p></div>
    <SignalOverlap trial={trial} retained={retained} contracting={contracting}/>
    <ContractionVotes trial={trial} contracting={contracting}/>
    <ObservedResults trial={trial}/>
    <YieldPaths trial={trial}/>
    <section className="li-section"><h2>Training and latest reading</h2>
      <p>Every discount fit omits {month(trial.spec.omittedIssue)}. The contractions beginning {new Intl.ListFormat('en-US').format(trial.spec.heldOutStarts.map(month))} are excluded throughout the main analysis.</p>
      <p>The {month(trial.latest.issueDate)} experimental forecast {trial.latest.probability===null?'is unavailable for this issue.':<>assigns <strong>{pct(trial.latest.probability)}</strong> to recession onset in the following twelve months, conditional on starting in expansion. The hard screen gives {pct(trial.latest.hardProbability)}.</>}</p>
      <nav className="ms-links" aria-label="Data and previous research"><a className="li-download" href="#subthresholdhealth">Previous single-reference study</a><a className="li-download" href="https://alfred.stlouisfed.org/series?seid=ICSA" target="_blank" rel="noreferrer">Claims vintages</a><a className="li-download" href="https://alfred.stlouisfed.org/series?seid=NFCICREDIT" target="_blank" rel="noreferrer">Credit vintages</a></nav>
    </section>
  </article>;
}
