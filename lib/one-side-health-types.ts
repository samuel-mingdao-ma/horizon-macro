import type {ProxyHealthTrial, ProxyMonth} from './proxy-health-types';

export type HealthGroup = 'employmentOnly'|'creditOnly'|'both'|'neither'|'missing';

type OneSideReading = {
  healthGroup:HealthGroup;
  otherSide:'employment'|'credit'|null;
  otherDirection:-1|0|1|null;
  otherDirectionSource:'native'|'ALFRED'|'FRASER H.15'|null;
  otherDirectionVintage:string|null;
  otherDirectionFeatureDate:string|null;
  otherDirectionComparisonDate:string|null;
  otherNonWorsening:boolean|null;
  oneSideEligible:boolean;
  oneSideSupported:boolean;
  oneSideApplied:boolean;
};

export type OneSideMonth = ProxyMonth & OneSideReading;

type GroupResults = {
  n:number;
  positiveN:number;
  rate:number|null;
  spells:number;
  positiveSpells:number;
  nonWorsening:number;
  eligible:number;
  supported:number;
  changed:number;
};

export type OneSideHealthTrial = Omit<ProxyHealthTrial,'diagnosis'|'latest'|'months'|'spec'|'sources'> & {
  spec:ProxyHealthTrial['spec'] & {oneSideWeight:number};
  months:OneSideMonth[];
  latest:ProxyHealthTrial['latest'] & OneSideReading;
  diagnosis:{
    retained:number;
    contraction:number;
    spells:number;
    groups:Record<HealthGroup,GroupResults>;
    changedVsPrior:number;
    changedVsHard:number;
  };
};
