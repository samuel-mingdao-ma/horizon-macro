import type {MacroSnapshot as Row} from './live-data';
import {tally, validatePaired} from './majority-validation.ts';
import {names, same, verifyWindows} from './permit-replay-validation.ts';
import {evidenceFields, potentialCut} from './risk-ramp-validation.ts';

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error('Subthreshold health ' + reason);
}

const rankFields = ['vintageAsOf', 'jointlyHealthy', 'rankClaimsLevel', 'rankCreditLevel',
  ...['claims', 'credit'].flatMap(prefix => ['Rank', 'ReferenceN', 'Below', 'Equal'].map(s => prefix + s))];
const carried = [...evidenceFields, ...rankFields, 'target', 'recent', 'spellStart', 'excluded', 'eligible',
  'informativeSpells', 'singleDonorStart', 'singleDonorKnownFrom', 'singleDonorChoice',
  'rawProbability', 'hardProbability', 'levelAlert'];
const windows = ['all', 'rolling120', 'earlier', 'earlierWithoutMay2006'];
const banks = ['primary', 'replication'];

function offset(date: string, months: number) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

export function validateSubthresholdHealth(t: Row, snapshot: Row) {
  const parent = snapshot.percentileHealthTrial, permits = snapshot.permitTaperTrial, spec = t?.spec;
  check(spec?.id === 'expansion-onset-subthreshold-health-v1' && spec.parentId === parent.spec.id &&
    spec.lower === 0 && spec.warningThreshold === .30 &&
    ['percentileCutoff','minimumHistory','singleDonorWeight','singleDonorWidth','maximumSingleRelativeCut',
      'targetPassRate','omittedIssue','upper'].every(k => spec[k] === parent.spec[k]) &&
    JSON.stringify(spec.heldOutStarts) === JSON.stringify(parent.spec.heldOutStarts), 'changed the fixed design');
  check(Array.isArray(t.months) && t.months.length === parent.months.length, 'lost forecast origins');

  const supportByDate = new Map<string, number>(snapshot.majorityTrial.months.map((r: Row) => [r.date, r.support.total]));
  const points = [...t.months, t.latest].map((r: Row, i: number) => {
    const live = i === t.months.length, prior = live ? parent.latest : parent.months[i];
    const source = live ? permits.latest : permits.months[i], date = prior.date ?? prior.issueDate;
    check(r && (r.date ?? r.issueDate) === date && carried.every(k => r[k] === prior[k]) &&
      names.every(k => r.votesByWidth?.[k] === prior.votesByWidth[k]), 'changed dated inputs or training votes');
    check(r.windowStart === offset(date, 1) && r.windowEnd === offset(date, 12), 'changed the target horizon');
    const raw = prior.rawProbability;
    const pilot = r.eligible && r.jointlyHealthy && r.informativeSpells === 1 && Boolean(r.spellStart);
    const cut = spec.singleDonorWeight * potentialCut(r, spec.singleDonorWidth);
    const p = raw !== null && pilot ? raw * (1 - cut * Math.min(raw / spec.upper, 1)) : prior.probability;
    const changed = raw !== null && pilot && cut > 0 && raw > 0;
    check(same(r.probability, p) && r.priorProbability === prior.probability && r.priorAlert === prior.alert &&
      same(r.activation, raw !== null && pilot ? Math.min(raw / spec.upper, 1) : prior.activation) &&
      r.singleDonorApplied === changed && r.subthresholdApplied === (changed && raw < .30), 'mispriced an issue');
    check(same(r.lossChangeVsHard, live ? null : (p-r.hardProbability)*(p+r.hardProbability-2*r.target)) &&
      same(r.lossChangeVsPrior, live ? null : (p-prior.probability)*(p+prior.probability-2*r.target)), 'misstated an issue loss');
    if (p === null) {
      check(r.alert === null && r.candidateLevelAlert === null && r.candidatePointAlert === null &&
        r.candidateSupportYes === null && r.change1m === null && r.change3m === null, 'issued an unavailable warning');
    } else {
      const u = Math.round(p * 1e12);
      check(r.candidateLevelAlert === (u >= 3e11) && typeof r.candidatePointAlert === 'boolean' &&
        (!r.candidateLevelAlert || r.candidatePointAlert), 'changed the repriced level alert');
      check(Number.isInteger(r.candidateDonors) && r.candidateDonors > 0 && Number.isInteger(r.candidateSupportYes) &&
        r.candidateSupportYes >= 0 && r.candidateSupportYes <= r.candidateDonors, 'lost majority support counts');
      const donorCount = live ? snapshot.majorityTrial.latest.support?.total : supportByDate.get(date);
      check(r.candidateDonors === donorCount &&
        same(r.change1m, r.lag1Probability === null ? null : p - r.lag1Probability) &&
        same(r.change3m, r.lag3Probability === null ? null : p - r.lag3Probability), 'changed the donor bank or risk momentum');
      const confirmed = r.candidatePointAlert && r.candidateSupportYes * 2 > r.candidateDonors;
      const veto = u >= 3e11 && u < 3.2e11 && (r.observedSignals !== 3 || r.votes < 2);
      check(r.alert === (confirmed && !veto), 'changed a repriced majority warning');
    }
    if (!live) for (const k of banks) {
      const a = r[k+'Paths'];
      check(a && ['changedVsHard','changedVsPrior','alertChangedVsPrior'].every(f => Number.isInteger(a[f]) && a[f] >= 0 && a[f] <= parent[k].n) &&
        Number.isFinite(a.meanLossChangeVsHard) && Number.isFinite(a.meanLossChangeVsPrior), 'changed path attribution');
    }
    return {row:{source, start:r.spellStart, candidate:[], previous:[]}, p, prior:prior.probability, alert:r.alert, priorAlert:prior.alert};
  });
  const scored = points.slice(0, -1), kept = scored.filter((_, i) => !t.months[i].excluded);
  verifyWindows(t.inclusive, scored, check);
  verifyWindows(t.observed, kept, check);
  const c = t.concentration, spellStart = t.months.find((r: Row) => r.date === '2018-11-01')?.spellStart;
  const spell = kept.filter(r => r.row.start === spellStart);
  const fold = snapshot.spellWalkTrial.folds.find((f: Row) => f.start === spellStart);
  const different = spell.filter(r => Math.abs((r.p-r.prior)*(r.p+r.prior-2*r.row.source.target)) > 1e-12);
  check(c && c.spellStart === spellStart && c.spellEnd === fold?.end && c.n === spell.length &&
    c.positiveN === spell.filter(r => r.row.source.target).length &&
    JSON.stringify(c.changedMonths) === JSON.stringify(different.map(r => r.row.source.date)),
    'changed the 2018 spell coverage');
  verifyWindows(c.withoutSpell, kept.filter(r => r.row.start !== spellStart), check);
  check(t.episodes?.length === parent.episodes.length, 'lost an onset');
  for (const [i, e] of t.episodes.entries()) {
    const old = parent.episodes[i];
    const leads = scored.filter(r => r.row.source.onsetDate === old.onsetDate && r.row.source.target && r.alert)
      .map(r => r.row.source.monthsToOnset);
    check(e.onsetDate === old.onsetDate && e.coverage === old.coverage && e.levelLead === old.levelLead &&
      e.priorLead === old.lead && e.lead === (leads.length ? Math.max(...leads) : null), 'misstated a warning lead');
  }
  for (const k of banks) {
    const b = t[k], old = parent[k], g = b?.gates;
    check(b && b.seed === old.seed && b.n === old.n && b.requiredPasses === old.requiredPasses, 'changed a simulation bank');
    for (const name of Object.keys(old.gates)) tally(g?.[name], b.n, check);
    check(g.priorJoint.passed === old.gates.joint.passed &&
      g.joint.passed <= Math.min(g.lead.passed, g.quiet.passed, g.scores.passed) &&
      g.scores.passed <= Math.min(g.fullBetter.passed, g.recentBetter.passed, g.earlyNoWorse.passed), 'changed a joint event');
    validatePaired(b.pairedVsPrior, g.priorJoint, g.joint, b.n, check);
    for (const key of windows.slice(0,2)) {
      const median = b.passMedianVsHard[key];
      check(g.joint.passed ? Number.isFinite(median) && median <= 0 : median === null, 'changed the conditional Brier summary');
    }
  }
}
