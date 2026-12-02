import type {PassRate} from './path-simulation-types';
import type {SpellChoice, SpellWindow} from './spell-walk-types';

export type SpellVotes = Record<SpellChoice, number>;
export type MultiWindow = SpellWindow | 'allWithoutMay2006';

export type MultiSpellFold = {
  start: string;
  end: string | null;
  knownFrom: string | null;
  trainingSpells: number;
  informativeSpells: number;
  lastTrainingKnown: string | null;
  votes: SpellVotes;
  withMayVotes: SpellVotes;
  pooledWithMay: SpellChoice;
  pooledWithoutMay: SpellChoice;
  contributors: {
    start: string;
    knownFrom: string;
    months: string[];
    withoutMayChoice: SpellChoice | null;
    withMayChoice: SpellChoice | null;
    withoutMayLoss: SpellVotes;
    withMayLoss: SpellVotes;
  }[];
};

type InfluenceMonth = {
  date: string;
  target: number;
  probability: number;
  permitGrowth6: number;
  lossChangeVsHard: SpellVotes;
};
export type MultiSpellInfluence = InfluenceMonth & {
  spellStart: string;
  knownFrom: string;
  contractionMonths: number;
  cohort: InfluenceMonth[];
};
export type MultiSpellMonth = {
  date: string;
  target: number;
  recent: boolean;
  spellStart: string | null;
  probability: number;
  rawProbability: number;
  hardProbability: number;
  oldRefitProbability: number;
  withMayProbability: number;
  alert: boolean;
  levelAlert: boolean;
  priorAlert: boolean;
  informativeSpells: number;
};
type MultiScores = {
  n: number;
  probabilityBrier: number;
  majorityBrier: number;
  hardBrier: number;
  oldRefitBrier: number;
  withMayBrier: number;
  levelQuiet: number;
  quiet: number;
  positiveN: number;
  hits: number;
};
export type MultiGate = 'lead' | 'quiet' | 'scores' | 'joint' | 'oldRefitJoint' | 'withMayJoint' | 'fullBetter' | 'recentBetter' | 'earlyExMayNoWorse' | 'fullyOmittedJoint';
export type MultiSpellBatch = {
  n: number;
  seed: number;
  requiredPasses: number;
  gates: Record<MultiGate, PassRate>;
};
export type MultiSpellTrial = {
  spec: {id: string; parentId: string; targetPassRate: number};
  influence: MultiSpellInfluence;
  folds: MultiSpellFold[];
  months: MultiSpellMonth[];
  latest: {issueDate: string; probability: number | null; alert: boolean | null};
  observed: Record<MultiWindow, MultiScores>;
  episodes: {onsetDate: string; coverage: string; levelLead: number | null; priorLead: number | null; lead: number | null}[];
  primary: MultiSpellBatch;
  replication: MultiSpellBatch;
};
