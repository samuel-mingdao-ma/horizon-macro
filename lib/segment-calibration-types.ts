import type { PassRate, Quantiles, SimulationBaseline, SimulationPeriod } from './path-simulation-types';

export type SegmentPeriod = SimulationPeriod;

type SegmentWindow = {
  brier: Quantiles;
  pairedBrierDelta: Quantiles;
  ruleQuiet: Quantiles;
  levelQuiet: Quantiles;
};
type SegmentPolicy = {gates: Record<string,PassRate>; windows: Record<SegmentPeriod,SegmentWindow>};
type Paired = {
  n:number; both:number; gained:number; lost:number; neither:number; delta:number; interval:[number,number];
};
type Observed = {
  n:number; quietN:number; onsetN:number; rawBrier:number; calibratedBrier:number; brierChange:number;
  levelQuiet:number; rawQuiet:number; calibratedQuiet:number; quietContribution:number; onsetContribution:number;
};
export type SegmentBand = {
  index:number; lower:number; upper:number; n:number; positives:number; meanRaw:number|null; correction:number;
  lastIssue:string|null; lastKnownDate:string|null;
};
type Reading = {
  trainingN:number; bandIndex:number|null; bandN:number|null; bandPositives:number|null; bandMeanRaw:number|null;
  bandResidualCorrection:number|null; lastTrainingIssue:string|null; lastTrainingKnownDate:string|null;
};
export type SegmentOrigin = Reading & {
  date:string; target:number; recent:boolean; onsetDate:string|null; monthsToOnset:number|null;
  probability:number; calibratedProbability:number; probabilityChange:number; brierChange:number;
  levelAlert:boolean; majorityAlert:boolean; calibratedAlert:boolean; calibratedLevelAlert:boolean;
  calibratedAddedAlerts:number; calibratedRemovedAlerts:number;
};
type SegmentEpisode = {
  onsetDate:string; coverage:string; observedLevelLead:number|null; observedMajorityLead:number|null;
  observedCalibratedLead:number|null; earlier:number; equal:number; later:number; majorityMisses:number; calibratedMisses:number;
};
export type SegmentTrial = {
  spec:{id:string; parentId:string; edges:number[]; priorN:number; labelRule:string; sourceUrl:string};
  months:SegmentOrigin[];
  episodes:SegmentEpisode[];
  completeCycles:{observed:Record<SegmentPeriod,Observed>; paired:Paired; gates:Record<string,PassRate>; episodes:SegmentEpisode[]; trainingN:number;cycleCount:number};
  earnedCalibration:{
    observed:Record<SegmentPeriod,Observed>; gates:Record<string,PassRate>; episodes:SegmentEpisode[];
    paired:Paired; replication:{n:number;majorityJoint:PassRate;calibratedJoint:PassRate;jointWithPairedBrier:PassRate};
    trainingN:number; activeBands:number; bands:(SegmentBand & {primaryCorrection:number;priorBrierChangeSum:number;active:boolean})[];
    latest:{probability:number|null;calibratedProbability:number|null;majorityAlert:boolean|null;calibratedAlert:boolean|null};
  };
  baseline:Record<SegmentPeriod,SimulationBaseline>;
  observed:Record<SegmentPeriod,Observed>;
  policies:{majority:SegmentPolicy;scoreOnly:SegmentPolicy;calibrated:SegmentPolicy};
  paired:Paired;
  replication:{n:number;seed:number;paired:Paired;majorityJoint:PassRate;scoreOnlyJoint:PassRate;
    calibratedJoint:PassRate;pairedBrierBoth:PassRate;jointWithPairedBrier:PassRate};
  latest:Reading & {issueDate:string;featureDate:string;forecastStart:string;forecastEnd:string;available:boolean;
    probability:number|null;calibratedProbability:number|null;majorityAlert:boolean|null;calibratedAlert:boolean|null;
    bands:SegmentBand[]};
};
