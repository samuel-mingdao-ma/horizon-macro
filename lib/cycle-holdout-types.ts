import type {PassRate} from './path-simulation-types';
import type {SpellWindow} from './spell-walk-types';

export type CycleScore = {
  n:number; positiveN:number; hardBrier:number|null; priorBrier:number|null;
  probabilityBrier:number|null; majorityBrier:number|null; levelQuiet:number; quiet:number;
  hits:number; changedVsHard:number;
};
export type CycleScores = Record<SpellWindow,CycleScore>;
type CycleReading = {
  spellStart:string|null; featureDate:string; rawProbability:number|null; hardProbability:number|null;
  priorProbability:number|null; probability:number|null; alert:boolean|null; levelAlert:boolean|null; priorAlert:boolean|null;
  claimsGrowth12:number|null; credit:number|null; permitGrowth6:number|null; claimsDelta:number|null;
  creditDelta:number|null; permitsDelta:number|null; votes:number; observedSignals:number;
  inFocus:boolean; focusChanged:boolean;
};
export type CycleMonth = CycleReading & {
  date:string; target:number; recent:boolean; rawProbability:number; hardProbability:number;
  probability:number; priorProbability:number;
};
export type CycleFold = {
  start:string; end:string|null; knownFrom:string|null; issues:number; holdout:CycleScore;
  remaining:CycleScores; primaryJoint:PassRate; replicationJoint:PassRate;
};
export type CycleGate='joint'|'priorJoint'|'fullBetter'|'recentBetter'|'earlyNoWorse'|'scores'|'quiet'|'lead'|'inclusiveJoint';
type CycleBatch={n:number;seed:number;requiredPasses:number;gates:Record<CycleGate,PassRate>};
export type CycleHoldoutTrial={
  spec:{id:string;parentId:string;heldOutStart:string;omittedIssue:string;targetPassRate:number;minimumInformativeSpells:number};
  months:CycleMonth[]; latest:CycleReading & {issueDate:string};
  observed:CycleScores; inclusive:CycleScores; folds:CycleFold[];
  concentration:{additionalStart:string|null;remaining:CycleScores;primaryJoint:PassRate|null;replicationJoint:PassRate|null};
  episodes:{onsetDate:string;coverage:string;levelLead:number|null;priorLead:number|null;lead:number|null}[];
  primary:CycleBatch; replication:CycleBatch;
};
