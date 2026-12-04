import type {MacroSnapshot as Row} from './live-data';

const omitted='2006-05-01';
export const names=['hard','narrow','taper','wide'] as const;
export const widths=[0,2.5,5,10];
const windows=['all','rolling120','earlier','earlierWithoutMay2006'] as const;

export const same=(value:unknown,expected:number|null)=>expected===null?value===null:
  typeof value==='number' && Number.isFinite(value) && Math.abs(value-expected)<1e-9;

export type Forecast = {
  source:Row; start:string|null; candidate:number[]; previous:number[];
};
type Methods = {candidate:number[],previous:number[]};
export type Price = {row:Forecast;p:number;prior:number;alert:boolean;priorAlert:boolean};

function preference(members:Forecast[],method:keyof Methods) {
  const losses=[0,0,0,0];
  let informed=false;
  for(const r of members) {
    if(r.source.date===omitted) continue;
    const p=r[method],y=r.source.target;
    for(const [i,g] of p.entries()) {
      losses[i]+=(g-p[0])*(g+p[0]-2*y);
      if(g!==p[0]) informed=true;
    }
  }
  return informed?losses.indexOf(Math.min(...losses)):null;
}

export function donorPreferences(folds:Row[],rows:Forecast[]) {
  return folds.map(f=>{
    const own=rows.filter(r=>r.start===f.start);
    return {start:f.start,known:f.knownFrom,candidate:preference(own,'candidate'),previous:preference(own,'previous')};
  });
}

export function training(folds:Row[],rows:Forecast[]) {
  const donors=donorPreferences(folds,rows);
  return (omit:Set<string>)=>{
    const plans=new Map<string,Methods>();
    for(const f of folds) {
      const votes:Methods={candidate:[],previous:[]};
      for (const d of donors) {
        if(omit.has(d.start)||!d.known||d.known>=f.start||d.start>=f.start) continue;
        for(const k of ['candidate','previous'] as const) if(d[k]!==null) votes[k].push(d[k]);
      }
      plans.set(f.start,votes);
    }
    return plans;
  };
}

export function forecast(row:Forecast,plans:Map<string,Methods>,singleCandidate?:(row:Forecast)=>number):Price {
  const selected=row.start?plans.get(row.start):null;
  const mix=(method:keyof Methods)=>{
    const votes=selected?.[method]??[];
    if(method==='candidate' && votes.length===1 && singleCandidate) return singleCandidate(row);
    return votes.length<2?row[method][0]:votes.reduce((s,i)=>s+row[method][i],0)/votes.length;
  };
  const p=mix('candidate'), prior=mix('previous'), source=row.source;
  const warning=(prob:number)=>{
    const units=Math.round(prob*1e12);
    const veto=units>=3e11 && units<3.2e11 && (source.observedSignals!==3 || source.votes<2);
    return source.majorityAlert && !veto;
  };
  return {row,p,prior,alert:warning(p),priorAlert:warning(prior)};
}

type Verify=(ok:unknown,reason:string)=>void;

export function verifyScores(result:Row,rows:Price[],check:Verify) {
  const n=rows.length;
  check(result?.n===n && result.positiveN===rows.filter(r=>r.row.source.target===1).length,'changed the scored population');
  const score=(price:(r:Price)=>number)=>n?rows.reduce((s,r)=>s+(price(r)-r.row.source.target)**2,0)/n:null;
  check(same(result.probabilityBrier,score(r=>r.p)) && same(result.priorBrier,score(r=>r.prior)) &&
    same(result.hardBrier,score(r=>r.row.source.hardProbability)) && same(result.majorityBrier,score(r=>r.row.source.probability)),
    'changed a held-out Brier score');
  const quiet=rows.filter(r=>r.row.source.target===0);
  check(result.levelQuiet===quiet.filter(r=>r.row.source.levelAlert).length &&
    result.quiet===quiet.filter(r=>r.alert).length && result.hits===rows.filter(r=>r.row.source.target===1 && r.alert).length &&
    result.changedVsHard===rows.filter(r=>Math.abs(r.p-r.row.source.hardProbability)>1e-12).length,'changed an alarm or a revised forecast count');
}

export function verifyWindows(result:Row,rows:Price[],check:Verify) {
  for (const k of windows) {
    const subset=rows.filter(r=>{
      if(k==='all') return true;
      if(k==='rolling120') return r.row.source.recent;
      return !r.row.source.recent && (k==='earlier'||r.row.source.date!==omitted);
    });
    verifyScores(result[k],subset,check);
  }
}
