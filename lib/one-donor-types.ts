import type {CycleScores} from './cycle-holdout-types';
import type {RampMonth, RiskRampTrial} from './risk-ramp-types';
import type {SpellChoice} from './spell-walk-types';

type PathEvidence = {
  changedVsHard:number;
  changedVsPrior:number;
  meanLossChangeVsHard:number;
};

export type OneDonorMonth = Omit<RampMonth, 'primaryPaths' | 'replicationPaths'> & {
  singleDonorStart:string|null;
  singleDonorKnownFrom:string|null;
  singleDonorChoice:SpellChoice|null;
  singleDonorApplied:boolean;
  lossChangeVsHard:number;
  primaryPaths:PathEvidence;
  replicationPaths:PathEvidence;
};

export type OneDonorTrial = {
  spec:{
    id:string;
    parentId:string;
    heldOutStarts:string[];
    omittedIssue:string;
    singleDonorWeight:number;
    singleDonorWidth:number;
    maximumSingleRelativeCut:number;
    lower:number;
    upper:number;
    targetPassRate:number;
  };
  months:OneDonorMonth[];
  observed:CycleScores;
  inclusive:CycleScores;
  latest:RiskRampTrial['latest'];
  episodes:RiskRampTrial['episodes'];
  primary:Pick<RiskRampTrial['primary'],'n'|'seed'|'gates'|'requiredPasses'>;
  replication:Pick<RiskRampTrial['replication'],'n'|'seed'|'gates'|'requiredPasses'>;
};
