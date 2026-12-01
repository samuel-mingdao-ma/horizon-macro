import type {PassRate, Quantiles} from './path-simulation-types';

export type TaperWindow = 'all'|'earlier'|'rolling120';
export type TaperPolicy = 'majority'|'discount'|'hard'|'taper'|'narrow'|'wide'|'duration'|'horizon';
export type TaperMethod = 'taper'|'narrow'|'wide'|'duration'|'horizon';
type Readings = {
  featureDate:string;
  votes:number;
  observedSignals:number;
  eligible:boolean|null;
  permitGrowth6:number|null;
  contractionDepth:number|null;
  contractionMonths:number|null;
};
export type TaperMonth = Readings & {
  date:string;
  eligible:boolean;
  target:number;
  onsetDate:string|null;
  recent:boolean;
  probability:number;
  majorityAlert:boolean;
  taperAlert:boolean;
} & Record<`${Exclude<TaperPolicy,'majority'>}Probability`,number>
  & Record<`${Exclude<TaperPolicy,'majority'>}Cut`,number>;
type Score={brier:number;changeVsMajority:number;changeVsDiscount:number;changeVsHard:number;changedN:number;changedQuiet:number;changedOnset:number};
type Scores={n:number;windowStart:string;windowEnd:string;rawBrier:number;levelQuiet:number;rawQuiet:number;policies:Record<TaperPolicy,Score>};
type Policy={
  gates:Record<string,PassRate>;
  windows:Record<TaperWindow,{brier:Quantiles;pairedBrierDelta:Quantiles;hardBrierDelta:Quantiles;discountBrierDelta:Quantiles;ruleQuiet:Quantiles;levelQuiet:Quantiles}>;
};
type Paired={n:number;both:number;gained:number;lost:number;neither:number;delta:number;interval:[number,number]};
export type PermitTaperTrial = {
  spec:{id:string;parentId:string};
  n:number; seed:number;
  months:TaperMonth[];
  latest:Readings & {issueDate:string;forecastStart:string;forecastEnd:string;available:boolean;probability:number|null;taperProbability:number|null;taperCut:number|null;taperAlert:boolean|null};
  observed:Record<TaperWindow,Scores>;
  policies:Record<TaperPolicy,Policy>;
  pairedVsHard:Paired;
  replication:{n:number;seed:number;policies:Record<TaperPolicy,Policy>;pairedVsHard:Paired};
  episodes:{onsetDate:string;observedLevelLead:number|null;observedMajorityLead:number|null;observedTaperLead:number|null}[];
};
