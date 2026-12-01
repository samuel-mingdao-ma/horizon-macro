import type {PassRate, Quantiles} from './path-simulation-types';
import type {LevelFrontier} from './level-frontier-types';

export type HealthWindow = 'all' | 'earlier' | 'rolling120';
export type HealthPolicy = 'majority' | 'discount' | 'healthy' | 'twoHealthy' | 'claims' | 'credit' | 'permits' | 'claimsCredit' | 'claimsPermits' | 'creditPermits';

type EconomicLevels = {
  featureDate: string;
  votes: number;
  observedSignals: number;
  eligible: boolean | null;
  observedLevels: number;
  healthyCount: number;
  healthyEligible: boolean | null;
  claimsGrowth12: number | null;
  credit: number | null;
  permitGrowth6: number | null;
  claimsHealthy: boolean | null;
  creditHealthy: boolean | null;
  permitsHealthy: boolean | null;
};
export type HealthMonth = EconomicLevels & {
  date: string;
  healthyDraws: number;
  recent: boolean;
  target: number;
  onsetDate: string | null;
  probability: number;
  discountProbability: number;
  healthyProbability: number;
  majorityAlert: boolean;
  healthyAlert: boolean;
};
type Score = {
  brier: number;
  changeVsMajority: number;
  changeVsDiscount: number;
  changedN: number;
  changedOnset: number;
  changedQuiet: number;
};
type Window = {
  n: number;
  windowStart: string;
  windowEnd: string;
  rawBrier: number;
  rawQuiet: number;
  levelQuiet: number;
  policies: Record<HealthPolicy,Score>;
};
type Comparison = {
  gates: Record<string,PassRate>;
  windows: Record<HealthWindow,{brier:Quantiles; pairedBrierDelta:Quantiles; discountBrierDelta:Quantiles;ruleQuiet:Quantiles;levelQuiet:Quantiles}>;
};
type PathPairs = {n:number;both:number;gained:number;lost:number;neither:number;delta:number;interval:[number,number]};
export type HealthyDiscountTrial = {
  spec: {id:string; parentId:string};
  n: number;
  months: HealthMonth[];
  levelFrontier: LevelFrontier;
  latest: EconomicLevels & {
    available:boolean; issueDate:string; forecastStart:string; forecastEnd:string;
    probability:number|null; discountProbability:number|null; healthyProbability:number|null; healthyAlert:boolean|null;
  };
  observed: Record<HealthWindow,Window>;
  policies: Record<HealthPolicy,Comparison>;
  pairedVsDiscount: PathPairs;
  replication: {n:number;seed:number;policies:Record<HealthPolicy,Comparison>;pairedVsDiscount:PathPairs};
  episodes: {onsetDate:string;observedLevelLead:number|null;observedMajorityLead:number|null;observedHealthyLead:number|null}[];
};
