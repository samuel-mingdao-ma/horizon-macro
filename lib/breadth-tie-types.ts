import type {MildTaperMonth,MildTaperTrial} from './mild-taper-types';
import type {CycleScores} from './cycle-holdout-types';

export type BreadthSignal='breadthJobs'|'breadthCredit'|'breadthPermits';
export type BreadthSeries='ICSA'|'UNRATE'|'NFCICREDIT'|'BAA-AAA'|'PERMIT';
type ReleaseEvidence=Record<`${BreadthSignal}${'Change'|'Scale'|'Z'}`,number|null> &
  Record<`${BreadthSignal}Series`,BreadthSeries|null> &
  Record<`${BreadthSignal}${'Vintage'|'ReferenceStart'|'ReferenceEnd'}`,string|null> &
  Record<`${BreadthSignal}ReferenceN`,number>;
type TieReading=ReleaseEvidence & {
  tieVintageWorsening:number|null;tiePeakZ:number|null;tieEligible:boolean;tieBallot:boolean;
  tieSupported:boolean;tieRelativeCut:number;tieApplied:boolean;
};
export type BreadthTieMonth=MildTaperMonth & TieReading;
export type BreadthTieTrial=Omit<MildTaperTrial,'months'|'latest'|'diagnosis'|'spec'> & {
  months:BreadthTieMonth[];
  latest:MildTaperTrial['latest'] & TieReading;
  spec:MildTaperTrial['spec'] & {tieWeight:number};
  diagnosis:{
    focusDates:string[];preOnsetDates:string[];matchedPreOnsetDates:string[];changedDates:string[];
    recentConcentration:{spellStart:string|null;n:number;withoutSpell:CycleScores|null};
  };
};
