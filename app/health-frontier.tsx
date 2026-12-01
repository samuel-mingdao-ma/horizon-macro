import type {LevelFrontier} from '../lib/level-frontier-types';

const signals=['claims','credit','permits'];
function pattern(mask:number) {
  return signals.filter((_,i)=>mask & (1<<i)).join(' + ') || 'None';
}
const signed=(x:number)=> (x<0?'−':x>0?'+':'')+Math.abs(x).toFixed(6);
const date=(d:string)=>new Date(d).toLocaleDateString('en-US',{timeZone:'UTC',month:'short',year:'numeric'});
export default function HealthFrontier({frontier:f}:{frontier:LevelFrontier}) {
  const permitsBest=f.bestFull.includes(240)&&f.bestRecent.includes(240);
  return <section className="li-section" aria-label="Observed limits of level filters">
    <h2>How much improvement can a level filter keep?</h2>
    <p>There are {f.ruleCount} ways to combine these three yes-or-no health readings if an additional healthy reading can never cancel a discount, all three always qualify, and zero never qualify. Each rule uses the same 25% cut and the same weak-signal screen.</p>
    <p><strong>{f.earlierSafe} of {f.ruleCount} rules</strong> kept earlier Brier error at or below majority confirmation. {f.earlierBetter} improved it strictly. {permitsBest?'Requiring noncontracting permits achieves the lowest observed Brier in both the full sample and the recent decade among those rules.':''}</p>
    {f.recentEligibleOnsets===0 && f.recentNoHealthy.length>0 && f.recentForegoneGain!==null &&
      <p>The previous discount helped every eligible month in the recent decade. {f.recentNoHealthy.length===1?<>The {date(f.recentNoHealthy[0].date)} forecast had</>:<>{f.recentNoHealthy.length} forecasts had</>} zero healthy readings. Even a rule retaining every other cut gives back at least <strong>{f.recentForegoneGain.toFixed(6)}</strong> of the previous rule’s recent Brier improvement.</p>}
    <details><summary>Inspect the earlier signal combinations</summary>
      <p>Each row groups earlier high-risk forecasts eligible for the original discount. The final column shows the change in the entire earlier window’s Brier error from discounting just that group.</p>
      <div className="li-scroll" role="region" tabIndex={0} aria-label="Earlier observations grouped by healthy indicators"><table>
        <thead><tr><th scope="col">Healthy levels</th><th scope="col">Forecasts</th><th scope="col">Followed by onset</th><th scope="col">Brier change</th></tr></thead>
        <tbody>{f.earlierPatterns.map(c=><tr key={c.mask}><th scope="row">{pattern(c.mask)}</th><td>{c.n}</td><td>{c.onset}</td><td>{signed(c.contribution)}</td></tr>)}</tbody></table></div>
    </details>
  </section>;
}
