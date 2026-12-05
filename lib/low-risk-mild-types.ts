import type {CycleScores} from './cycle-holdout-types';
import type {MildHealthTrial, MildMonth} from './mild-health-types';

type CeilingDecision = {
  belowRawWarning:boolean|null;
  beforeMildProbability:number|null;
  lowRiskMildApplied:boolean;
  mildDiscountBlocked:boolean;
};
export type LowRiskMildMonth = MildMonth & CeilingDecision;

type RawRiskGroup = {
  n:number;
  positiveN:number;
  medianRaw:number|null;
  lossChangeVsPrior:number;
};

export type LowRiskMildTrial = Omit<MildHealthTrial,'months'|'latest'|'spec'|'diagnosis'> & {
  months:LowRiskMildMonth[];
  latest:MildHealthTrial['latest'] & CeilingDecision;
  spec:MildHealthTrial['spec'] & {rawRiskCeiling:number};
  diagnosis:{
    retained:number;
    contraction:number;
    spells:number;
    priorMildN:number;
    keptMildN:number;
    blockedMildN:number;
    changedVsPrior:number;
    changedVsHard:number;
    priorMildDates:string[];
    belowDates:string[];
    blockedDates:string[];
    byRawBand:{below:RawRiskGroup;atOrAbove:RawRiskGroup};
    recentConcentration:{spellStart:string|null;n:number;withoutSpell:CycleScores|null};
  };
};
