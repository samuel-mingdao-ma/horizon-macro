import type {PassRate} from './path-simulation-types';
import type {SpellWindow} from './spell-walk-types';

export type BandMethod = 'base' | 'primary' | 'narrow' | 'wide' | 'symmetric';
export type BandSeed = 'primary' | 'replication';
export type BandMonthCounts = {
  baseAlerts:number; primaryAlerts:number; bandAlerts:number; removed:number;
  unexpectedAlerts:number; quietCapRescues:number; jointRescues:number; actionableRescues:number;
};
type BandEvidence = {
  probability:number|null; rawProbability:number|null; featureDate:string;
  votes:number; observedSignals:number;
  claimsRising:boolean|null; creditTightening:boolean|null; permitsSlowing:boolean|null;
  levelAlert:boolean|null; baseAlert:boolean|null; primaryAlert:boolean|null;
  inBand:boolean|null; primaryVeto:boolean|null;
};
export type BandMonth = BandEvidence & {
  date:string; target:number; recent:boolean;
  primary:BandMonthCounts; replication:BandMonthCounts;
};
export type BandScores = {
  n:number; positiveN:number; hardBrier:number; horizonBrier:number; majorityBrier:number;
  probabilityBrier:number; refitBrier:number; levelQuiet:number; baseQuiet:number;
  primaryQuiet:number; baseHits:number; primaryHits:number;
};
type BandEpisode = {
  onsetDate:string; coverage:string; levelLead:number|null; baseLead:number|null; primaryLead:number|null;
};
type SimulatedEpisode = {
  onsetDate:string; earlier:number; equal:number; later:number; misses:number; baseMisses:number;
};
export type BandRule = {
  gates: Record<'lead'|'quiet'|'ceiling'|'joint'|'refitJoint',PassRate>;
  pairedVsBase: {gained:number;lost:number;both:number;neither:number;n:number;delta:number;interval:[number,number]};
  episodes:SimulatedEpisode[];
};
export type BandBatch = {
  n:number;seed:number;requiredPasses:number;
  scoreOnly:PassRate;refitScoreOnly:PassRate;rules:Record<BandMethod,BandRule>;
  concentration?:{dates:string[];onlyTopTwo:PassRate;excludingTopTwo:PassRate};
};
export type BandConfirmationTrial = {
  spec: {
    id:string;parentId:string;targetPassRate:number;threshold:number;
    rules: Record<BandMethod,{low:number|null;high:number|null}>;
  };
  months:BandMonth[];
  observed:Record<SpellWindow,BandScores>;
  episodes:BandEpisode[];
  latest:BandEvidence & {issueDate:string};
  primary:BandBatch;replication:BandBatch;
};
