import type {MultiDonorHealthTrial, MultiDonorMonth} from './multi-donor-health-types';

type RankSource = 'native'|'proxy'|'missing';

type ProxyReadings = {
  effectiveClaimsRank:number|null;
  effectiveCreditRank:number|null;
  claimsRankSource:RankSource;
  creditRankSource:RankSource;
  nativeJointlyHealthy:boolean;
  proxyDiscountApplied:boolean;
  employmentProxyLevel:number|null;
  creditProxyLevel:number|null;
  employmentProxyVintage:string|null;
  creditProxyVintage:string|null;
  employmentProxySource:string|null;
  creditProxySource:string|null;
  employmentProxySourceUrl:string|null;
  creditProxySourceUrl:string|null;
  creditProxyConfirmationUrl:string|null;
  employmentProxyReferenceN:number;
  creditProxyReferenceN:number;
};

export type ProxyMonth = MultiDonorMonth & ProxyReadings;

type ArchiveSource = {
  label:string;
  units:string;
  series:string[];
  urls:string[];
  archiveLinks?:string[];
  firstVintage:string;
  method:string;
};

type Coverage = {
  bothMissing:number;
  employmentOnlyMissing:number;
  creditOnlyMissing:number;
  complete:number;
};

export type ProxyHealthTrial = Omit<MultiDonorHealthTrial,'diagnosis'|'months'|'latest'> & {
  months:ProxyMonth[];
  latest:MultiDonorHealthTrial['latest'] & ProxyReadings;
  sources:{employment:ArchiveSource;credit:ArchiveSource};
  diagnosis:{
    retained:number;
    contraction:number;
    spells:number;
    native:Coverage;
    effective:Coverage;
    nativeHealthy:number;
    effectiveHealthy:number;
    newlyHealthy:number;
    newlyHealthySpells:number;
    changedVsPrior:number;
    changedVsHard:number;
  };
};
