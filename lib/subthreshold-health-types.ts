import type {CycleScores} from './cycle-holdout-types';
import type {PercentileHealthTrial, PercentileMonth} from './percentile-health-types';

type PathChanges = PercentileMonth['primaryPaths'] & {
  alertChangedVsPrior:number;
  meanLossChangeVsPrior:number;
};

export type SubthresholdMonth = PercentileMonth & {
  windowStart:string;
  windowEnd:string;
  lossChangeVsPrior:number;
  subthresholdApplied:boolean;
  primaryPaths:PathChanges;
  replicationPaths:PathChanges;
};

export type SubthresholdHealthTrial = Omit<PercentileHealthTrial,'months'> & {
  spec:PercentileHealthTrial['spec'] & {warningThreshold:number};
  latest:PercentileHealthTrial['latest'] & {hardProbability:number|null};
  months:SubthresholdMonth[];
  concentration:{
    spellStart:string;
    spellEnd:string|null;
    withoutSpell:CycleScores;
  };
};
