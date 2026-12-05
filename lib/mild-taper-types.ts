import type {CycleScores} from './cycle-holdout-types';
import type {LowRiskMildMonth, LowRiskMildTrial} from './low-risk-mild-types';

type TaperReading = {
  taperFactor:number|null;
  taperEligible:boolean;
  taperSupported:boolean;
  taperApplied:boolean;
};

export type MildTaperMonth = LowRiskMildMonth & TaperReading;
export type MildTaperTrial = Omit<LowRiskMildTrial,'months'|'latest'|'diagnosis'> & {
  months:MildTaperMonth[];
  latest:LowRiskMildTrial['latest'] & TaperReading;
  diagnosis:{
    retained:number;
    contraction:number;
    spells:number;
    lowRiskSingleDates:string[];
    overHalfDates:string[];
    changedDates:string[];
    recentConcentration:{spellStart:string|null;n:number;withoutSpell:CycleScores|null};
  };
};
