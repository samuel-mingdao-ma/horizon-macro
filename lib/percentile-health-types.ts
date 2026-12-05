import type {OneDonorMonth, OneDonorTrial} from './one-donor-types';

type HealthRanks = {
  claimsRank:number|null;
  creditRank:number|null;
  claimsReferenceN:number;
  creditReferenceN:number;
  jointlyHealthy:boolean;
  vintageAsOf:string;
  rankClaimsLevel:number|null;
  rankCreditLevel:number|null;
};

export type PercentileMonth = OneDonorMonth & HealthRanks & {priorSingleDonorApplied:boolean};

type Batch = OneDonorTrial['primary'] & {
  pairedVsPrior:{gained:number;lost:number;both:number;neither:number};
};

export type PercentileHealthTrial = Omit<OneDonorTrial,'spec'|'months'|'latest'|'primary'|'replication'> & {
  spec:OneDonorTrial['spec'] & {percentileCutoff:number;minimumHistory:number};
  months:PercentileMonth[];
  latest:OneDonorTrial['latest'] & HealthRanks;
  primary:Batch;
  replication:Batch;
};
