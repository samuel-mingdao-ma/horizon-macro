import type { PassRate, Quantiles, SimulationBaseline, SimulationPeriod, SimulatedWindow } from './path-simulation-types';

export type MajorityPeriod = SimulationPeriod;
export type MajoritySupport = {yes:number; total:number; rate:number};
export type MajorityMonth = {
  date:string; probability:number; target:number; commonMature:boolean; recent:boolean; near:boolean;
  observedLevel:boolean; observedBase:boolean; observedVote:boolean; support:MajoritySupport;
  levelCount:number; baseCount:number; voteCount:number; levelFlipCount:number;
  baseFlipCount:number; voteFlipCount:number; extraCount:number; voteExtraCount:number; voteLevelCount:number; removedCount:number;
  baseFlipOnBudgetFailureCount:number; removedOnGainCount:number;
};
type MajorityPolicy = {
  gates:Record<string,PassRate>;
  windows:Record<MajorityPeriod,SimulatedWindow>;
};
type PairedResult = {both:number; gained:number; lost:number; neither:number; n:number; delta:number; interval:[number,number]};
type MajorityEpisode = {
  onsetDate:string; coverage:string; observedLevelLead:number|null; observedBaseLead:number|null; observedVoteLead:number|null;
  baseMisses:number; voteMisses:number; earlier:number; equal:number; later:number;
  baseLeads:Quantiles; voteLeads:Quantiles;
};
export type MajorityTrial = {
  spec:{id:string;draws:number;seed:number;threshold:number;nearBand:[number,number];confirmation:number};
  latest:{issueDate:string;featureDate:string;forecastStart:string;forecastEnd:string;probability:number|null;available:boolean;
    baseAlert:boolean|null;voteAlert:boolean|null;support:MajoritySupport|null};
  baseline:Record<MajorityPeriod,SimulationBaseline> & {levelLead2001:number|null;ruleLead2001:number|null};
  policies:{base:MajorityPolicy;vote:MajorityPolicy};
  paired:PairedResult;
  months:MajorityMonth[];
  episodes:MajorityEpisode[];
  replication:{seed:number;n:number;paired:PairedResult;baseJoint:PassRate;voteJoint:PassRate;baseLead:PassRate;voteLead:PassRate};
};
