import type {MacroSnapshot as Row} from './live-data';
import {names, same, verifyWindows} from './permit-replay-validation.ts';
import {evidenceFields} from './risk-ramp-validation.ts';
import {tally, validatePaired} from './majority-validation.ts';

function check(ok: unknown, reason:string): asserts ok {
  if (!ok) throw new Error('Proxy health '+reason);
}

const preserved = [...evidenceFields,'spellStart','target','recent','eligible','excluded','windowStart','windowEnd',
  'rawProbability','hardProbability','levelAlert','positiveDonors','informativeSpells','multiSupported','pilotRelativeCut',
  'singleDonorStart','singleDonorChoice','singleDonorKnownFrom','candidateDonors','vintageAsOf','rankClaimsLevel','rankCreditLevel',
  ...['claims','credit'].flatMap(k => ['Rank','ReferenceN','Below','Equal'].map(s => k+s))];
const sides = [
  ['employment','claimsRank','effectiveClaimsRank'],
  ['credit','creditRank','effectiveCreditRank'],
] as const;
const banks = ['primary','replication'] as const;

export function verifyProxyRank(r:Row, side:typeof sides[number]) {
  const [key,native,effective] = side, prefix = key+'Proxy';
  const rank = r[prefix+'Rank'], n = r[prefix+'ReferenceN'], level = r[prefix+'Level'], src = r[prefix+'Source'];
  const below = r[prefix+'Below'], equal = r[prefix+'Equal'], stamp = r[prefix+'Vintage'];
  const date = r.date ?? r.issueDate;
  check(Number.isInteger(n) && n>=0 && (level===null || Number.isFinite(level)), 'invalid proxy reference');
  if (r[native] !== null) check(src === null, 'requested a substitute for an available original');
  if (src === null) check(rank===null && level===null && stamp===null && n===0 &&
    r[prefix+'SourceUrl']===null && r[prefix+'ConfirmationUrl']===null, 'used an unavailable substitute');
  else {
    check(typeof stamp==='string' && /^\d{4}-\d\d-\d\d$/.test(stamp) && stamp < date, 'used a future proxy release');
    if (src==='ALFRED') {
      const ids = key==='employment'?['UNRATE']:['BAA','AAA'];
      const query = new URLSearchParams({id:ids.join(','),vintage_date:ids.map(()=>stamp).join(',')});
      check(stamp===r.vintageAsOf && r[prefix+'SourceUrl']==='https://alfred.stlouisfed.org/graph/alfredgraph.csv?'+query &&
        r[prefix+'ConfirmationUrl']===null,'changed the ALFRED cutoff or evidence link');
    }
    else {
      check(src==='FRASER H.15' && key==='credit' && stamp<='1996-12-02','used an unregistered paper source');
      if (level!==null) {
        const proofs = [r.creditProxySourceUrl,r.creditProxyConfirmationUrl];
        const printed = proofs.map(url=>typeof url==='string'
          ? /^https:\/\/fraser\.stlouisfed\.org\/files\/docs\/releases\/h15\/(?:\d{4}s\/)?(?:H15|h15)_(\d{8})\.pdf$/.exec(url)?.[1]
          : null);
        const confirmation = stamp.replaceAll('-','');
        check(printed[0] && printed[1] && printed[0] < printed[1] && printed[1]===confirmation &&
          printed[0].slice(0,6)===confirmation.slice(0,6), 'lost the corroborating paper releases');
      }
    }
  }
  if (level===null) check(below===null && equal===null && rank===null,'ranked an absent release');
  else check(Number.isInteger(below) && Number.isInteger(equal) && below>=0 && equal>=0 && below+equal<=n &&
    same(rank,n>=60?(below+.5*equal)/n:null),'miscalculated the expanding midrank');
  const effectiveRank=r[native] ?? rank;
  const source=r[native]!==null?'native':rank!==null?'proxy':'missing';
  check(r[native+'Source']===source && r[effective]===effectiveRank, 'overrode or fabricated an issue-time rank');
  return effectiveRank!==null && effectiveRank<=.25;
}

function coverage(rows:Row[], a:string, b:string) {
  return {
    bothMissing:rows.filter(r=>r[a]===null && r[b]===null).length,
    employmentOnlyMissing:rows.filter(r=>r[a]===null && r[b]!==null).length,
    creditOnlyMissing:rows.filter(r=>r[a]!==null && r[b]===null).length,
    complete:rows.filter(r=>r[a]!==null && r[b]!==null).length,
  };
}

export function validateProxyHealth(t:Row,snapshot:Row) {
  const old=snapshot.multiDonorHealthTrial, reference=snapshot.permitTaperTrial, spec=t?.spec;
  check(spec?.id==='expansion-onset-proxy-health-v1' && spec.parentId===old.spec.id &&
    JSON.stringify(spec.heldOutStarts)===JSON.stringify(old.spec.heldOutStarts) &&
    ['minimumMultiDonors','supportThreshold','omittedIssue','targetPassRate','percentileCutoff','minimumHistory',
      'singleDonorWidth','singleDonorWeight','upper','warningThreshold','maximumSingleRelativeCut'].every(k=>spec[k]===old.spec[k]),
    'changed the frozen forecast or evaluation design');
  check(t.sources?.employment?.series?.join() === 'UNRATE' && t.sources?.credit?.series?.join() === 'BAA,AAA' &&
    t.sources.credit.referenceStart==='1980-01-01', 'changed the substitutes');
  check(Array.isArray(t.months) && t.months.length === old.months.length, 'lost forecast origins');
  const points = [...t.months,t.latest].map((r:Row,i:number)=>{
    const live=i===t.months.length, prior=live?old.latest:old.months[i], input=live?reference.latest:reference.months[i];
    check(r && (prior.date??prior.issueDate)===(r.date??r.issueDate) && preserved.every(k=>r[k]===prior[k]) &&
      names.every(k=>r.votesByWidth?.[k]===prior.votesByWidth[k]) && r.nativeJointlyHealthy===prior.jointlyHealthy,
      'changed donor evidence, the native health screen, or the cohort');
    const both = sides.map(side=>verifyProxyRank(r,side)).every(Boolean);
    check(r.jointlyHealthy===both,'changed the joint health rule');
    const raw=r.rawProbability, priorP=prior.probability, cut=r.pilotRelativeCut;
    const active=both && !r.nativeJointlyHealthy && r.eligible && (r.informativeSpells===1 || r.multiSupported);
    const p=raw===null?null:active?Math.min(priorP,raw*(1-cut*Math.min(raw/.40,1))):priorP;
    check(same(r.probability,p) && same(r.priorProbability,priorP) && r.priorAlert===prior.alert &&
      r.proxyDiscountApplied === (p!==null && priorP-p>1e-12) &&
      same(r.lossChangeVsPrior,live?null:(p-priorP)*(p+priorP-2*r.target)) &&
      same(r.lossChangeVsHard,live?null:(p-r.hardProbability)*(p+r.hardProbability-2*r.target)), 'mispriced the matched policy or its Brier loss');
    if (p===null) check(r.alert===null && r.candidateSupportYes===null && r.candidateLevelAlert===null && r.candidatePointAlert===null,'issued an unavailable forecast');
    else {
      const u=Math.round(1e12*r.probability), veto=u>=3e11 && u<3.2e11 && (r.observedSignals!==3 || r.votes<2);
      check(r.candidateLevelAlert===(u>=3e11) && typeof r.candidatePointAlert==='boolean' && (!r.candidateLevelAlert || r.candidatePointAlert) &&
        Number.isInteger(r.candidateSupportYes) && r.candidateSupportYes>=0 && r.candidateSupportYes<=r.candidateDonors &&
        r.alert===(r.candidatePointAlert && 2*r.candidateSupportYes>r.candidateDonors && !veto),'changed the conditional warning');
      for (const lag of [1,3]) {
        const earlier=r['lag'+lag+'Probability'];
        check(same(r['change'+lag+'m'],earlier===null?null:p-earlier),'mispriced recent risk changes');
      }
    }
    if (!live) for (const b of banks) {
      const a=r[b+'Paths'];
      check(a && ['changedVsHard','changedVsPrior','alertChangedVsPrior'].every(k=>Number.isInteger(a[k]) && a[k]>=0 && a[k]<=old[b].n) &&
        Number.isFinite(a.meanLossChangeVsPrior) && Number.isFinite(a.meanLossChangeVsHard),'lost path attribution');
    }
    return {row:{source:input,start:prior.spellStart,candidate:[],previous:[]},p,prior:priorP,alert:r.alert,priorAlert:r.priorAlert};
  }).slice(0,-1);
  const kept=points.filter((_,i)=>!t.months[i].excluded);
  verifyWindows(t.inclusive,points,check);
  verifyWindows(t.observed,kept,check);
  const rows:Row[]=t.months.filter((r:Row)=>!r.excluded), contractions=rows.filter(r=>r.spellStart);
  const both=contractions.filter(r=>r.jointlyHealthy), added=both.filter(r=>!r.nativeJointlyHealthy), diag=t.diagnosis;
  const spells=new Set(contractions.map(r=>r.spellStart));
  check(diag?.retained===rows.length && diag.contraction===contractions.length && diag.spells===spells.size &&
    diag.nativeHealthy===contractions.filter(r=>r.nativeJointlyHealthy).length && diag.effectiveHealthy===both.length &&
    diag.newlyHealthy===added.length && diag.newlyHealthySpells===new Set(added.map(r=>r.spellStart)).size &&
    diag.changedVsPrior===rows.filter(r=>r.proxyDiscountApplied).length && diag.changedVsHard===t.observed.all.changedVsHard, 'miscounted proxy eligibility');
  for (const [k,summary] of [['native',coverage(contractions,'claimsRank','creditRank')],
    ['effective',coverage(contractions,'effectiveClaimsRank','effectiveCreditRank')]] as const)
    check(Object.entries(summary).every(([name,n])=>diag[k]?.[name]===n),'miscounted the missingness categories');
  check(Array.isArray(diag.bySpell) && diag.bySpell.length===spells.size,'lost a retained contraction');
  for (const start of spells) {
    const group=contractions.filter(r=>r.spellStart===start), g=diag.bySpell.find((r:Row)=>r.spellStart===start);
    check(g && g.n===group.length && g.newlyHealthy===group.filter(r=>r.jointlyHealthy&&!r.nativeJointlyHealthy).length &&
      g.changedVsPrior===group.filter(r=>r.proxyDiscountApplied).length && ['lossChangeVsPrior','lossChangeVsHard'].every(k=>
        same(g[k],group.reduce((s,r)=>s+r[k],0))), 'misstated a spell contribution');
  }
  const c=t.concentration, affected=diag.bySpell.filter((r:Row)=>r.changedVsPrior>0);
  if (affected.length) {
    check(c && affected.some((r:Row)=>r.spellStart===c.spellStart && r.n===c.n),'lost the concentration check');
    verifyWindows(c.withoutSpell,kept.filter(r=>r.row.start!==c.spellStart),check);
  } else check(c?.spellStart===null && c.withoutSpell===null && c.n===0,'selected a contraction without incremental losses');
  check(t.episodes?.length===old.episodes.length,'lost an onset');
  for(const [i,e] of t.episodes.entries()) {
    const base=old.episodes[i], times=points.filter(r=>r.alert && r.row.source.target && r.row.source.onsetDate===base.onsetDate).map(r=>r.row.source.monthsToOnset);
    check(e.onsetDate===base.onsetDate && e.priorLead===base.lead && e.levelLead===base.levelLead &&
      e.lead===(times.length?Math.max(...times):null),'misstated a warning lead');
  }
  for(const b of banks) {
    const bank=t[b], base=old[b], g=bank?.gates;
    check(bank && bank.n===base.n && bank.seed===base.seed && bank.requiredPasses===base.requiredPasses,'changed the rate paths');
    for(const key of Object.keys(base.gates)) tally(g?.[key],bank.n,check);
    check(g.priorJoint.passed===base.gates.joint.passed && g.joint.passed<=Math.min(g.scores.passed,g.lead.passed,g.quiet.passed) &&
      g.scores.passed<=Math.min(g.fullBetter.passed,g.recentBetter.passed,g.earlyNoWorse.passed),'misstated a matched joint event');
    validatePaired(bank.pairedVsPrior,g.priorJoint,g.joint,bank.n,check);
  }
}
