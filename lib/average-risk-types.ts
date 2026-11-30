import type { PassRate, Quantiles, SimulationBaseline, SimulationPeriod } from './path-simulation-types';

export type AveragePeriod = SimulationPeriod;

export type AverageObserved = {
  n: number;
  quietN: number;
  onsetN: number;
  rawBrier: number;
  averageBrier: number;
  brierChange: number;
  rawLogLoss: number;
  averageLogLoss: number;
  logLossChange: number;
  levelQuiet: number;
  rawQuiet: number;
  averageQuiet: number;
  quietContribution: number;
  onsetContribution: number;
  symmetricBrier: number;
  symmetricBrierChange: number;
  symmetricLogLoss: number;
  symmetricQuiet: number;
};

type AverageWindow = {
  brier: Quantiles;
  logLoss: Quantiles;
  brierDelta: Quantiles;
  logLossDelta: Quantiles;
  pairedBrierDelta: Quantiles;
  pairedLogLossDelta: Quantiles;
  ruleQuiet: Quantiles;
  levelQuiet: Quantiles;
};

type AveragePolicy = {
  gates: Record<string, PassRate>;
  windows: Record<AveragePeriod, AverageWindow>;
};

type PairedResult = {
  n: number;
  both: number;
  gained: number;
  lost: number;
  neither: number;
  delta: number;
  interval: [number, number];
};

type RiskReadings = {
  probability: number | null;
  averageProbability: number | null;
  probabilityChange: number | null;
  donors: number;
  levelAlert: boolean | null;
  majorityAlert: boolean | null;
  averageAlert: boolean | null;
  averageLevelAlert: boolean | null;
  symmetricProbability: number | null;
  symmetricAlert: boolean | null;
  symmetricLevelAlert: boolean | null;
};

export type AverageRiskTrial = {
  spec: {id: string; parentId: string; seed: number; draws: number; replicationSeed: number; replicationDraws: number};
  baseline: Record<AveragePeriod, SimulationBaseline>;
  observed: Record<AveragePeriod, AverageObserved>;
  policies: {majority: AveragePolicy; scoreOnly: AveragePolicy; average: AveragePolicy; symmetric: AveragePolicy};
  paired: PairedResult;
  symmetricPaired: PairedResult;
  replication: {
    seed: number; n: number; paired: PairedResult;
    majorityJoint: PassRate; scoreOnlyJoint: PassRate; averageJoint: PassRate;
    pairedBrierBoth: PassRate; jointWithPairedBrier: PassRate;
    symmetricJoint: PassRate; symmetricPaired: PairedResult;
    symmetricPairedBrierBoth: PassRate; symmetricJointWithPairedBrier: PassRate;
  };
  months: (RiskReadings & {
    date: string; target: number; recent: boolean; brierChange: number;
    averageAddedAlerts: number; averageRemovedAlerts: number;
    symmetricAddedAlerts: number; symmetricRemovedAlerts: number;
  })[];
  episodes: {
    onsetDate: string; coverage: string;
    observedLevelLead: number | null; observedMajorityLead: number | null; observedAverageLead: number | null;
    majorityMisses: number; averageMisses: number; earlier: number; equal: number; later: number;
  }[];
  latest: RiskReadings & {
    issueDate: string; featureDate: string; refitDate: string; forecastStart: string; forecastEnd: string; available: boolean;
  };
};
