import type {PassRate, Quantiles, SimulationBaseline, SimulationPeriod} from './path-simulation-types';

export type DiscountPeriod = SimulationPeriod;
export type DiscountPolicy = 'majority' | 'light' | 'discount' | 'deep' | 'smooth' | 'scoreOnly';

type Decisions = {
  featureDate: string;
  votes: number;
  observedSignals: number;
  claimsRising: boolean | null;
  creditTightening: boolean | null;
  permitsSlowing: boolean | null;
  eligible: boolean | null;
};
export type DiscountMonth = Decisions & {
  date: string;
  recent: boolean;
  target: number;
  onsetDate: string | null;
  monthsToOnset: number | null;
  probability: number;
  discountProbability: number;
  majorityAlert: boolean;
  discountAlert: boolean;
  deepAlert: boolean;
};
type DiscountLatest = Decisions & {
  issueDate: string;
  available: boolean;
  forecastStart: string;
  forecastEnd: string;
  probability: number | null;
  discountProbability: number | null;
  discountAlert: boolean | null;
};
type WindowScores = {
  n: number;
  rawBrier: number;
  discountBrier: number;
  lightBrier: number;
  deepBrier: number;
  smoothBrier: number;
  brierChange: number;
  quietContribution: number;
  onsetContribution: number;
  levelQuiet: number;
  rawQuiet: number;
  discountQuiet: number;
  lightQuiet: number;
  deepQuiet: number;
  smoothQuiet: number;
};
type Cohort = {
  highN: number;
  eligibleN: number;
  eligibleQuiet: number;
  eligibleOnset: number;
  retainedHighN: number;
  incompleteHighN: number;
};
type Policy = {
  gates: Record<string,PassRate>;
  windows: Record<DiscountPeriod,{brier:Quantiles;pairedBrierDelta:Quantiles}>;
};
type Paired = {
  n: number;
  both: number;
  gained: number;
  lost: number;
  neither: number;
  delta: number;
  interval: [number,number];
};
export type HighRiskDiscountTrial = {
  spec: {id:string; parentId:string; highThreshold:number; discount:number; maxVotes:number; minObserved:number; threshold:number};
  baseline: Record<DiscountPeriod,SimulationBaseline>;
  observed: Record<DiscountPeriod,WindowScores>;
  cohorts: Record<DiscountPeriod,Cohort>;
  policies: Record<DiscountPolicy,Policy>;
  paired: Paired;
  replication: {n:number; seed:number; paired:Paired; policies:Record<DiscountPolicy,{gates:Record<string,PassRate>}>};
  episodes: {onsetDate:string; observedLevelLead:number|null; observedMajorityLead:number|null; observedDiscountLead:number|null}[];
  months: DiscountMonth[];
  latest: DiscountLatest;
};
