import type {PassRate} from './path-simulation-types';

export type SpellChoice = 'hard' | 'narrow' | 'taper' | 'wide';
export type SpellWindow = 'all' | 'rolling120' | 'earlier' | 'earlierWithoutMay2006';

export type SpellFold = {
  start: string;
  end: string | null;
  knownFrom: string | null;
  observedThrough: string;
  trainingSpells: number;
  informativeSpells: number;
  confirmedChosen: SpellChoice;
  trainingMonths: number;
  lastTrainingKnown: string | null;
  lastTrainingEnd: string | null;
  chosen: SpellChoice;
  selectedWidth: number;
  scoredMonths: number;
  changedVsHard: number;
  trainingDifferences: Record<SpellChoice, number | null>;
  scoredChangeVsHard: number | null;
};

export type SpellScores = {
  n: number;
  quietN: number;
  levelQuiet: number;
  walkQuiet: number;
  majorityBrier: number;
  hardBrier: number;
  horizonBrier: number;
  walkBrier: number;
  refitBrier: number;
  confirmedBrier: number;
  confirmedRefitBrier: number;
  changeVsHard: number;
  changeVsHorizon: number;
  changedVsHard: number;
};

export type SpellBatch = {
  n: number;
  seed: number;
  gates: Record<string, PassRate>;
};

export type SpellWalkTrial = {
  spec: {id: string; parentId: string; targetPassRate: number};
  folds: SpellFold[];
  months: {
    date: string;
    target: number;
    spellStart: string | null;
    chosen: SpellChoice;
    hardProbability: number;
    walkProbability: number;
    confirmedProbability: number;
  }[];
  latest: {
    issueDate: string;
    spellStart: string | null;
    chosen: SpellChoice;
    probability: number | null;
    hardProbability: number | null;
    walkProbability: number | null;
    trainingMonths: number;
    trainingSpells: number;
  };
  observed: Record<SpellWindow, SpellScores>;
  warning: {levelLead2001: number | null; walkLead2001: number | null; may2000Alert: boolean};
  primary: SpellBatch;
  replication: SpellBatch;
};
