export type LevelFrontier = {
  ruleCount:number;
  earlierSafe:number;
  earlierBetter:number;
  bestFull:number[];
  bestRecent:number[];
  earlierPatterns:{mask:number;n:number;onset:number;contribution:number}[];
  recentEligibleOnsets:number;
  recentNoHealthy:{date:string;target:number;probability:number}[];
  recentForegoneGain:number|null;
  rules:{mask:number;changes:Record<'all'|'earlier'|'rolling120',number|null>}[];
};
