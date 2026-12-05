import type {MacroSnapshot as Row} from './live-data';
import {donorPreferences, names, same, verifyWindows, type Forecast} from './permit-replay-validation.ts';
import {canEarnCut, evidenceFields, potentialCut, schedules} from './risk-ramp-validation.ts';
import {tally, validatePaired} from './majority-validation.ts';

const held = ['2018-11-01','2022-08-01','2024-05-01','2025-07-01'];
const banks = ['primary','replication'] as const;
const windows = ['all','rolling120'] as const;

function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error('Multi-donor health ' + why);
}

export function nativeHealth(r: Row, old: Row, removedDates: string[]) {
  const date = r.date ?? r.issueDate;
  const extra = removedDates.filter(d => d < date).length;
  const ranks = ['claims','credit'].map(prefix => {
    const n = r[prefix+'ReferenceN'], before = old[prefix+'ReferenceN'];
    const below = r[prefix+'Below'], equal = r[prefix+'Equal'];
    const field = prefix === 'credit' ? 'rankCreditLevel' : 'rankClaimsLevel';
    check(old[field] === r[field] && Number.isInteger(n) && n >= 0 && before >= n && before-n <= extra,
      'changed an issue-vintage input or its expanding reference population');
    if (r[field] === null) {
      check(below === null && equal === null && r[prefix+'Rank'] === null, 'ranked a missing vintage');
      return false;
    }
    check(Number.isInteger(below) && Number.isInteger(equal) && below >= 0 && equal >= 0 && below+equal <= n &&
      old[prefix+'Below'] >= below && old[prefix+'Equal'] >= equal &&
      old[prefix+'Below']+old[prefix+'Equal']-below-equal <= before-n, 'changed the reference counts');
    const rank = n >= 60 ? (below + .5*equal)/n : null;
    check(same(r[prefix+'Rank'],rank), 'changed a historical percentile');
    return rank !== null && rank <= .25;
  });
  return ranks.every(Boolean);
}

export function verifyHealthWarning(r: Row, p: number|null, prefix: 'prior'|'candidate', donorN: number|undefined) {
  const point = r[prefix+'PointAlert'], level = r[prefix+'LevelAlert'], yes = r[prefix+'SupportYes'];
  const result = prefix === 'candidate' ? r.alert : r.priorAlert;
  if (p === null) {
    check(result === null && level === null && point === null && yes === null, 'issued an unavailable warning');
    return;
  }
  const units = Math.round(1e12*p), eligible = units >= 3e11;
  const veto = eligible && units < 3.2e11 && (r.observedSignals !== 3 || r.votes < 2);
  check(r.candidateDonors === donorN && level === eligible && typeof point === 'boolean' && (!level || point) &&
    Number.isInteger(yes) && yes >= 0 && yes <= r.candidateDonors && result === (point && 2*yes > r.candidateDonors && !veto),
    'changed a repriced warning or its strict majority');
  for (const lag of [1,3]) {
    const previous = r[(prefix === 'prior' ? 'priorLag' : 'lag')+lag+'Probability'];
    const change = r[(prefix === 'prior' ? 'priorChange' : 'change')+lag+'m'];
    check(same(change, previous === null ? null : p-previous), 'changed a repriced lag');
  }
}

function counts(months: Row[]) {
  const contractions = months.filter(r => r.spellStart);
  const healthy = contractions.filter(r => r.jointlyHealthy);
  const eligible = healthy.filter(r => r.eligible);
  return {
    retained: months.length, contraction: contractions.length,
    rankedContraction: contractions.filter(r => r.claimsRank !== null && r.creditRank !== null).length,
    healthyRetained: months.filter(r => r.jointlyHealthy).length,
    healthyOutsideContraction: months.filter(r => r.jointlyHealthy && !r.spellStart).length,
    healthyContraction: healthy.length, otherwiseEligible: eligible.length,
    blockedByCount: eligible.filter(r => r.informativeSpells !== 1).length,
    zeroDonors: eligible.filter(r => r.informativeSpells === 0).length,
    oneDonor: eligible.filter(r => r.informativeSpells === 1).length,
    multipleDonors: eligible.filter(r => r.informativeSpells >= 2).length,
    majoritySupported: eligible.filter(r => r.multiSupported).length,
    incrementalDiscounts: months.filter(r => r.multiDonorApplied).length,
  };
}

export function validateMultiDonorHealth(t: Row, snapshot: Row) {
  const old = snapshot.subthresholdHealthTrial, permits = snapshot.permitTaperTrial;
  const folds: Row[] = snapshot.multiSpellTrial.folds, spec = t?.spec;
  check(spec?.id === 'expansion-onset-multi-donor-health-v1' && spec.parentId === old.spec.id &&
    spec.minimumMultiDonors === 2 && spec.supportThreshold === .5 &&
    JSON.stringify(spec.heldOutStarts) === JSON.stringify(held) &&
    ['omittedIssue','targetPassRate','percentileCutoff','minimumHistory','singleDonorWidth','singleDonorWeight',
      'upper','warningThreshold','maximumSingleRelativeCut'].every(k => spec[k] === old.spec[k]), 'changed the fixed design');
  check(Array.isArray(t.months) && t.months.length === old.months.length, 'lost forecast months');
  const cases: Forecast[] = permits.months.map((r: Row,i: number) => schedules(r,old.months[i].spellStart));
  const past = donorPreferences(folds,cases).filter(d => d.known && d.candidate !== null && !held.includes(d.start));
  const plans = new Map(folds.map(f => [f.start,past.filter(d => d.start < f.start && d.known < f.start)]));
  const support = new Map<string,number>(snapshot.majorityTrial.months.map((r: Row) => [r.date,r.support.total]));
  const extraFold = snapshot.spellWalkTrial.folds.find((f: Row) => f.start === held[0]);
  check(extraFold, 'lost the additional holdout');
  const removedDates: string[] = [];
  for (const d = new Date(extraFold.start); d.toISOString().slice(0,10) <= extraFold.observedThrough; d.setUTCMonth(d.getUTCMonth()+1)) {
    removedDates.push(d.toISOString().slice(0,10));
  }
  const scored = [...cases,schedules(permits.latest,old.latest.spellStart)].map((row,i) => {
    const live = i === cases.length, r = live ? t.latest : t.months[i], reference = live ? old.latest : old.months[i];
    const origin = row.source, date = origin.date ?? origin.issueDate, raw = origin.probability;
    check(r && (r.date ?? r.issueDate) === date && r.spellStart === row.start && r.excluded === held.includes(row.start ?? '') &&
      r.rawProbability === raw && r.hardProbability === origin.hardProbability && r.eligible === canEarnCut(origin) &&
      [...evidenceFields,'target','recent','levelAlert','vintageAsOf','windowStart','windowEnd'].every(k => reference[k] === r[k]),
      'changed a dated input, forecast window or held-out month');
    const healthy = nativeHealth(r,reference,removedDates);
    const donors = plans.get(row.start ?? '') ?? [], votes = donors.map(d => d.candidate as number);
    const positive = votes.filter(id => id>0).length, multiple = votes.length >= 2 && 2*positive > votes.length;
    check(r.jointlyHealthy === healthy && r.informativeSpells === votes.length && r.positiveDonors === positive &&
      r.multiSupported === multiple && names.every((k,id) => r.votesByWidth?.[k] === votes.filter(v => v === id).length),
      'changed the certified votes or joint health screen');
    const sole = donors.length === 1 ? donors[0] : null;
    check(r.singleDonorStart === (sole?.start ?? null) && r.singleDonorKnownFrom === (sole?.known ?? null) &&
      r.singleDonorChoice === (sole ? names[sole.candidate as number] : null), 'changed the sole reference');
    const cut = spec.singleDonorWeight * potentialCut(r,spec.singleDonorWidth);
    const pilot = raw === null ? null : raw*(1-cut*Math.min(raw/.40,1));
    const eligible = Boolean(row.start) && healthy && r.eligible;
    let matched = origin.hardProbability;
    if (raw !== null && eligible && votes.length === 1) matched = pilot;
    if (raw !== null && votes.length >= 2) matched = votes.reduce((s,id) => s+row.candidate[id],0)/votes.length;
    const p = pilot !== null && eligible && multiple ? Math.min(matched,pilot) : matched;
    check(same(r.priorProbability,matched) && same(r.probability,p) && same(r.pilotRelativeCut,cut) &&
      r.singleDonorApplied === (votes.length === 1 && eligible && cut > 0 && raw !== null && raw > 0) &&
      r.multiDonorApplied === (p !== null && matched-p>1e-12) &&
      same(r.lossChangeVsHard,live ? null : (p-r.hardProbability)*(p+r.hardProbability-2*r.target)) &&
      same(r.lossChangeVsPrior,live ? null : (p-matched)*(p+matched-2*r.target)), 'mispriced the bounded discount or matched control');
    const n = live ? snapshot.majorityTrial.latest.support?.total : support.get(date);
    verifyHealthWarning(r,p,'candidate',n);
    verifyHealthWarning(r,matched,'prior',n);
    for (const b of live ? [] : banks) {
      const a = r[b+'Paths'];
      check(a && ['changedVsHard','changedVsPrior','alertChangedVsPrior'].every(k => Number.isInteger(a[k]) && a[k]>=0 && a[k]<=old[b].n) &&
        Number.isFinite(a.meanLossChangeVsPrior) && Number.isFinite(a.meanLossChangeVsHard), 'lost monthly path attribution');
    }
    return {row,p,prior:matched,alert:r.alert,priorAlert:r.priorAlert};
  }).slice(0,-1);
  const kept = scored.filter(s => !held.includes(s.row.start??''));
  verifyWindows(t.inclusive,scored,check);
  verifyWindows(t.observed,kept,check);
  const keptMonths: Row[] = t.months.filter((r: Row) => !r.excluded);
  const diagnosis = t.diagnosis;
  check(diagnosis && diagnosis.changedVsHard === t.observed.all.changedVsHard &&
    Object.entries(counts(keptMonths)).every(([k,v]) => diagnosis[k] === v), 'miscounted donor or health eligibility');
  const groups = Array.from(new Set(keptMonths.filter(r=>r.spellStart).map(r=>r.spellStart)));
  check(diagnosis.bySpell?.length === groups.length, 'lost a retained permit contraction');
  for (const start of groups) {
    const months = keptMonths.filter(r=>r.spellStart===start), group = diagnosis.bySpell.find((r:Row)=>r.spellStart===start);
    const details = counts(months);
    check(group && group.n === months.length && (['healthyContraction','otherwiseEligible','zeroDonors','oneDonor','multipleDonors',
      'majoritySupported','incrementalDiscounts'] as const).every(k => group[k]===details[k]), 'miscounted a permit contraction');
    for (const key of ['lossChangeVsPrior','lossChangeVsHard']) check(same(group[key],months.reduce((s,r)=>s+r[key],0)), 'misstated a spell contribution');
  }
  const c = t.concentration;
  const affected = diagnosis.bySpell.filter((r:Row)=>r.incrementalDiscounts > 0);
  check(c && (affected.length ? affected.some((r:Row)=>r.spellStart===c.spellStart) : c.spellStart===null && c.n===0),
    'selected a concentration period with no incremental forecast');
  if (c?.spellStart) {
    check(groups.includes(c.spellStart) && c.n === kept.filter(r=>r.row.start===c.spellStart).length, 'misstated concentration coverage');
    verifyWindows(c.withoutSpell,kept.filter(r=>r.row.start!==c.spellStart),check);
  } else check(c && c.withoutSpell===null, 'supplied an unidentified concentration estimate');
  check(t.episodes?.length===old.episodes.length, 'lost a recession episode');
  for (const [i,e] of t.episodes.entries()) {
    const previous = old.episodes[i], issues = scored.filter(r=>r.row.source.target && r.row.source.onsetDate===e.onsetDate);
    const lead = (field:'alert'|'priorAlert') => {
      const times = issues.filter(r=>r[field]).map(r=>r.row.source.monthsToOnset);
      return times.length ? Math.max(...times) : null;
    };
    check(e.onsetDate===previous.onsetDate && e.levelLead===previous.levelLead && e.coverage===previous.coverage &&
      e.lead===lead('alert') && e.priorLead===lead('priorAlert'), 'misstated the warning lead');
  }
  for (const k of banks) {
    const b=t[k], g=b?.gates;
    check(b && b.n===old[k].n && b.seed===old[k].seed && b.requiredPasses===Math.ceil(b.n*spec.targetPassRate), 'changed a simulation bank');
    for (const name of Object.keys(old[k].gates)) tally(g?.[name],b.n,check);
    check(g.joint.passed<=Math.min(g.lead.passed,g.quiet.passed,g.scores.passed) &&
      g.scores.passed<=Math.min(g.fullBetter.passed,g.recentBetter.passed,g.earlyNoWorse.passed), 'changed the joint event');
    validatePaired(b.pairedVsPrior,g.priorJoint,g.joint,b.n,check);
    for (const w of windows) check(g.joint.passed ? Number.isFinite(b.passMedianVsHard[w]) && b.passMedianVsHard[w]<=0 :
      b.passMedianVsHard[w]===null, 'changed the conditional loss summary');
  }
}
