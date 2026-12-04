import type {CycleGate, CycleScores, CycleMonth} from './cycle-holdout-types';
import type {PassRate} from './path-simulation-types';
import type {SpellVotes} from './multi-spell-types';

type MonthPaths = {
  changedVsHard:number; below40Changed:number; inRampPaths:number; above40ChangedVsPrior:number; meanLossChangeVsHard:number;
};

export type RampMonth = Omit<CycleMonth,'inFocus'|'focusChanged'> & {
  excluded:boolean;
  eligible:boolean;
  informativeSpells:number;
  activation:number;
  fullRelativeCut:number;
  inRamp:boolean;
  votesByWidth:SpellVotes;
  primaryPaths:MonthPaths;
  replicationPaths:MonthPaths;
};

export type RampBatch = {
  n:number;
  seed:number;
  requiredPasses:number;
  gates:Record<CycleGate,PassRate>;
  passMedianVsHard:{all:number|null;rolling120:number|null};
};

export type RiskRampTrial = {
  spec:{
    id:string;
    parentId:string;
    omittedIssue:string;
    heldOutStarts:string[];
    lower:number;
    upper:number;
    maximumDiscount:number;
    minimumInformativeSpells:number;
    targetPassRate:number;
  };
  months:RampMonth[];
  latest:{issueDate:string;probability:number|null;rawProbability:number|null;alert:boolean|null};
  observed:CycleScores;
  inclusive:CycleScores;
  episodes:{onsetDate:string;levelLead:number|null;lead:number|null;priorLead:number|null}[];
  primary:RampBatch;
  replication:RampBatch;
  concentration:{selection:string;observedStrongestStart:string|null;additionalStart:string|null;remaining:CycleScores;primaryJoint:PassRate|null;replicationJoint:PassRate|null};
};
