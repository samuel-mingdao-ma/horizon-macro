'use client';

import {useState} from 'react';

type Month={date:string;target:number;recent:boolean;probability:number;eligible:boolean|null;permitGrowth6:number|null};
const date=(iso:string)=>new Date(iso).toLocaleDateString('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const signed=(x:number)=>Math.abs(x)<.0000005?'0.000000':(x<0?'−':'+')+Math.abs(x).toFixed(6);

function effect(r:Month,width:number) {
  const p=r.probability;
  if (!r.eligible || r.permitGrowth6===null) return {hard:0,taper:0,p};
  const g=r.permitGrowth6, weight=g>=0?1:width===0?0:Math.max(0,1+g/width);
  const adjusted=p*(1-.25*weight), hard=g>=0?.75*p:p;
  return {hard:(hard-p)*(hard+p-2*r.target),taper:(adjusted-p)*(adjusted+p-2*r.target),p:adjusted};
}

export default function ObservedWidthCheck({months}:{months:Month[]}) {
  const [width,setWidth]=useState(5);
  const earlier=months.filter(r=>!r.recent), recent=months.filter(r=>r.recent);
  const changes=earlier.map(r=>({r,...effect(r,width)}));
  const sum=changes.reduce((a,b)=>a+b.taper,0);
  const deltaVsHard=(rows:Month[])=>rows.reduce((a,r)=>{
    const e=effect(r,width);return a+e.taper-e.hard;
  },0)/rows.length;
  const changed=changes.filter(e=>e.p!==e.r.probability);
  const lossAt=(width:number)=>earlier.reduce((s,r)=>s+effect(r,width).taper,0);
  const grid=Array.from({length:41},(_,i)=>i/4);
  const crossing=grid.find((w,i)=>i>0&&lossAt(grid[i-1])<=0&&lossAt(w)>0);
  return <section className="li-section" aria-label="Contraction width sensitivity on observed yields">
    <h2>How fragile is the earlier Brier gain?</h2>
    <p>Move the depth at which the discount reaches zero. A width of zero reproduces the hard permit screen. This replay uses observed yields and the depth-only rule.</p>
    <label style={{display:'block',maxWidth:'35rem'}}>Contraction width <strong>{width.toFixed(2)} percentage points</strong>
      <input aria-label="Contraction width in percentage points" type="range" min="0" max="10" step=".25" value={width}
        onChange={e=>setWidth(Number(e.currentTarget.value))} style={{display:'block',width:'100%',margin:'.75rem 0',accentColor:'var(--li-green)'}}/>
    </label>
    <div aria-live="polite">
      <p>Earlier Brier change against majority confirmation <strong>{signed(sum/earlier.length)}</strong>.
        {' '}Against the hard permit screen, the full-sample change is <strong>{signed(deltaVsHard(months))}</strong> and the recent change is <strong>{signed(deltaVsHard(recent))}</strong>.</p>
      {changed.length>0?<><p>The table removes one earlier forecast at a time and recomputes the mean over the remaining {earlier.length-1} months. It shows how much each changed forecast matters to the result.</p>
        <div className="li-scroll" role="region" tabIndex={0} aria-label="Earlier forecast influence"><table>
          <thead><tr><th scope="col">Issue</th><th scope="col">New onset in 12 months</th><th scope="col">Raw risk</th><th scope="col">Adjusted risk</th><th scope="col">Earlier Brier change if omitted</th></tr></thead>
          <tbody>{changed.map(e=><tr key={e.r.date}><th scope="row">{date(e.r.date)}</th><td>{e.r.target?'Yes':'No'}</td><td>{(100*e.r.probability).toFixed(2)}%</td><td>{(100*e.p).toFixed(2)}%</td><td>{signed((sum-e.taper)/(earlier.length-1))}</td></tr>)}</tbody>
        </table></div></>:<p>At this width all earlier forecasts keep their majority probabilities.</p>}
    </div>
    {crossing!==undefined&&<p className="li-note">On the displayed quarter-point grid, earlier error first moves from within the majority benchmark at {(crossing-.25).toFixed(2)} points to above it at {crossing.toFixed(2)} points. The primary simulation uses the fixed five-point width.</p>}
  </section>;
}
