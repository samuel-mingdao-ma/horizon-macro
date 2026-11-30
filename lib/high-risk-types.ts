import type {PassRate, Quantiles, SimulationBaseline, SimulationPeriod} from './path-simulation-types';

export type HighRiskPeriod = SimulationPeriod;
export type HighRiskPolicyKey = 'majority'|'scoreOnly'|'ungated'|'gated'|'allThree';
export type HighRiskSignal = 'claims'|'credit'|'permits';

type SignalGroup = {
  n:number;
  worse:number;
  medianLevel:number|null;
  medianChange:number|null;
  meanChange:number|null;
};
export type HighRiskGroup = {
  n:number;
  episodes:string[];
  twoVotes:number;
  threeVotes:number;
  voteCounts:number[];
  signals:Record<HighRiskSignal,SignalGroup>;
};
type Signals = {
  featureDate:string;
  lagFeatureDate:string;
  claimsGrowth12:number|null; lagClaimsGrowth12:number|null; claimsDelta:number|null;
  credit:number|null; lagCredit:number|null; creditDelta:number|null;
  permitGrowth6:number|null; lagPermitGrowth6:number|null; permitsDelta:number|null;
  claimsRising:boolean|null; creditTightening:boolean|null; permitsSlowing:boolean|null;
  votes:number; observedSignals:number;
  highBandN:number; highBandPositives:number; highBandMeanRaw:number|null;
  highBandCorrection:number; highBandLastKnownDate:string|null;
};
export type HighRiskOrigin = Signals & {
  date:string; target:number; recent:boolean; onsetDate:string|null; monthsToOnset:number|null;
  probability:number; gatedProbability:number; ungatedProbability:number; allThreeProbability:number;
  levelAlert:boolean; majorityAlert:boolean; gatedAlert:boolean;
};
type HighRiskScores = {
  n:number; quietN:number; onsetN:number; rawBrier:number; gatedBrier:number; ungatedBrier:number; allThreeBrier:number;
  brierChange:number; quietContribution:number; onsetContribution:number;
  levelQuiet:number; rawQuiet:number; gatedQuiet:number;
};
type HighRiskPolicy = {
  gates:Record<string,PassRate>;
  windows:Record<HighRiskPeriod,{brier:Quantiles; pairedBrierDelta:Quantiles}>;
};
type Paired = {n:number; both:number; gained:number; lost:number; neither:number; delta:number; interval:[number,number]};
export type HighRiskTrial = {
  spec:{id:string;parentId:string};
  baseline:Record<HighRiskPeriod,SimulationBaseline>;
  observed:Record<HighRiskPeriod,HighRiskScores>;
  groups:Record<HighRiskPeriod,{onset:HighRiskGroup;quiet:HighRiskGroup}>;
  policies:Record<HighRiskPolicyKey,HighRiskPolicy>;
  paired:Paired;
  magnitude:{observed:Record<HighRiskPeriod,{linear:number;quadratic:number}>;
    primary:{n:number;nonnegativeAll:number;nonnegativeRecent:number;nonnegativeBoth:number;positiveBoth:number};
    replication:{n:number;nonnegativeAll:number;nonnegativeRecent:number;nonnegativeBoth:number;positiveBoth:number}};
  pairs:Record<'claimsCredit'|'claimsPermits'|'creditPermits',{
    observed:Record<HighRiskPeriod,{brier:number;brierChange:number}>;joint:PassRate;jointWithPairedBrier:PassRate;pairedBrierBoth:PassRate;replicationJoint:PassRate;
  }>;
  replication:{n:number;seed:number;paired:Paired;majorityJoint:PassRate;gatedJoint:PassRate;scoreOnlyJoint:PassRate;
    ungatedJoint:PassRate;allThreeJoint:PassRate;pairedBrierBoth:PassRate;jointWithPairedBrier:PassRate};
  episodes:{onsetDate:string;coverage:string;observedLevelLead:number|null;observedMajorityLead:number|null;
    observedGatedLead:number|null;earlier:number;equal:number;later:number;majorityMisses:number;gatedMisses:number}[];
  months:HighRiskOrigin[];
  latest:Signals & {issueDate:string;available:boolean;forecastStart:string;forecastEnd:string;
    probability:number|null;gatedProbability:number|null;majorityAlert:boolean|null;gatedAlert:boolean|null};
};
