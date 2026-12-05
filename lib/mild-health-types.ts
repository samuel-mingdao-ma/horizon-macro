import type {OneSideHealthTrial, OneSideMonth} from './one-side-health-types';

export type MildSeries = 'ICSA'|'NFCICREDIT'|'UNRATE'|'BAA-AAA';
type Magnitude = {
  mildChange:number|null;
  mildScale:number|null;
  mildZ:number|null;
  mildReferenceN:number;
  mildReferenceStart:string|null;
  mildReferenceEnd:string|null;
  mildDeterioration:boolean;
  mildSource:'native'|'ALFRED'|'FRASER H.15'|null;
  mildVintage:string|null;
  mildSeries:MildSeries|null;
  mildEligible:boolean;
  mildSupported:boolean;
  mildApplied:boolean;
};
export type MildMonth = OneSideMonth & Magnitude;
type SeriesComparison = {n:number;scaledN:number;medianChange:number|null;medianZ:number|null};
export type MildCohort = {
  n:number; scaledN:number; positiveN:number; spells:number; mildN:number;
  eligible:number; supported:number; changed:number; medianZ:number|null;
  dates:string[]; bySeries:Partial<Record<MildSeries,SeriesComparison>>;
};
export type MildHealthTrial = Omit<OneSideHealthTrial,'months'|'latest'|'spec'|'diagnosis'> & {
  months:MildMonth[];
  latest:OneSideHealthTrial['latest'] & Magnitude;
  spec:OneSideHealthTrial['spec'] & {mildWeight:number;mildThreshold:number;volatilityWindow:number};
  diagnosis:{
    retained:number;contraction:number;spells:number;changedVsPrior:number;changedVsHard:number;
    recentWorsening:MildCohort;preRecessionWorsening:MildCohort;overlapN:number;
  };
};
