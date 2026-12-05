import type {CycleScores} from './cycle-holdout-types';
import type {SubthresholdHealthTrial, SubthresholdMonth} from './subthreshold-health-types';

type DonorEvidence = {
  positiveDonors:number;
  multiSupported:boolean;
  multiDonorApplied:boolean;
  pilotRelativeCut:number|null;
};

export type MultiDonorMonth = SubthresholdMonth & DonorEvidence;

export type MultiDonorHealthTrial = Omit<SubthresholdHealthTrial,'months'|'concentration'> & {
  months:MultiDonorMonth[];
  latest:SubthresholdHealthTrial['latest'] & DonorEvidence;
  diagnosis:{
    retained:number;
    contraction:number;
    rankedContraction:number;
    healthyContraction:number;
    healthyRetained:number;
    healthyOutsideContraction:number;
    otherwiseEligible:number;
    blockedByCount:number;
    zeroDonors:number;
    oneDonor:number;
    multipleDonors:number;
    majoritySupported:number;
    incrementalDiscounts:number;
    changedVsHard:number;
  };
  concentration:{spellStart:string|null;n:number;withoutSpell:CycleScores|null};
};
