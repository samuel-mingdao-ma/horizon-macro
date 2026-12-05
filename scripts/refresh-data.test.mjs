import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parseFredCsv, monthlyMean, monthOffset, featureVector, score, refreshSnapshot } from '../lib/live-data.ts';

const snapshot = JSON.parse(await readFile(new URL('../data/snapshot.json', import.meta.url), 'utf8'));
const rawIds = ['GS10', 'TB3MS', 'NFCICREDIT', 'UNRATE', 'CPIAUCSL', 'FEDFUNDS', 'GS1', 'GS2', 'GS5', 'GS30'];
const rows = Object.fromEntries(await Promise.all(rawIds.map(async id => {
  const csv = await readFile(new URL(`../research/raw/${id}.csv`, import.meta.url), 'utf8');
  return [id, parseFredCsv(csv)];
})));

test('calendar offsets and monthly averaging preserve observation-month semantics', () => {
  assert.equal(monthOffset('2026-01-01', -2), '2025-11-01');
  assert.deepEqual([...monthlyMean([{ date: '2026-01-02', value: 1 }, { date: '2026-01-09', value: 3 }, { date: '2026-02-01', value: 10 }], '2026-02-01')], [['2026-01-01', 2]]);
  assert.deepEqual(parseFredCsv('observation_date,X\n2020-01-01,.\n2020-02-01,0\n'), [{ date: '2020-02-01', value: 0 }]);
});

test('browser-compatible feature and score calculation reproduces Python snapshot', () => {
  const maps = Object.fromEntries(Object.entries(rows).map(([id, data]) => [id, monthlyMean(data, monthOffset(snapshot.latest.issueDate, 1))]));
  const features = featureVector(maps, snapshot.latest.featureDate);
  for (const key of snapshot.model.featureOrder) assert.ok(Math.abs(features[key] - snapshot.latest.features[key]) < 1e-8, `feature ${key}`);
  const result = score(features, snapshot.model);
  assert.ok(Math.abs(result.probability - snapshot.latest.probability) < 1e-8, 'model score parity');
  const rawLogit = snapshot.model.rawIntercept + snapshot.model.featureOrder.reduce((sum, key, i) => sum + snapshot.model.rawCoefficients[i] * features[key], 0);
  assert.ok(Math.abs(1 / (1 + Math.exp(-rawLogit)) - result.probability) < 1e-8, 'raw and standardized scoring parity');
});

test('live inference preserves research metrics and complete aligned dates', async () => {
  const result = await refreshSnapshot(snapshot, new Date(snapshot.latest.issueDate + 'T12:00:00Z'), async id => rows[id]);
  assert.equal(result.latest.featureDate, snapshot.latest.featureDate);
  assert.ok(Math.abs(result.latest.probability - snapshot.latest.probability) < 1e-8);
  assert.deepEqual(result.metrics, snapshot.metrics);
  assert.deepEqual(result.history, snapshot.history);
  assert.equal(result.meta.refresh.status, 'fresh');
});

test('incomplete provider data cannot produce a live forecast', async () => {
  await assert.rejects(refreshSnapshot(snapshot, new Date(snapshot.latest.issueDate + 'T12:00:00Z'), async id => {
    if (id === 'UNRATE') throw new Error('offline');
    return rows[id];
  }));
});


test('new issue months extend the live history without rewriting the evaluated backtest', async () => {
  const nextIssue = monthOffset(snapshot.latest.issueDate, 1);
  const neededFeatureMonth = monthOffset(nextIssue, -2);
  // Simulate the next release even when a real run occurs before that release.
  const releasedRows = Object.fromEntries(Object.entries(rows).map(([id, data]) => {
    const exists = data.some(row => row.date.slice(0, 7) === neededFeatureMonth.slice(0, 7));
    return [id, exists ? data : [...data, { date: neededFeatureMonth, value: data.at(-1).value }]];
  }));
  const result = await refreshSnapshot(snapshot, new Date(nextIssue + 'T12:00:00Z'), async id => releasedRows[id]);
  assert.equal(result.latest.issueDate, nextIssue);
  assert.equal(result.history.at(-1).date, nextIssue);
  assert.equal(result.history.at(-1).forecastType, 'live-fixed-model');
  assert.equal(result.history.at(-1).target, null);
  assert.deepEqual(result.metrics, snapshot.metrics);
  assert.deepEqual(result.history.slice(0, snapshot.history.length), snapshot.history);
});

test('scheduled research snapshot preserves vintage dates and verifies model math', async () => {
  const { refreshResearchSnapshot } = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  const result = await refreshResearchSnapshot(snapshot, now, async () => Response.json(snapshot));
  assert.equal(result.meta.refresh.source, 'github-actions');
  assert.equal(result.meta.refresh.sourceUpdatedAt, snapshot.meta.generatedAt);
  assert.equal(result.meta.generatedAt, snapshot.meta.generatedAt);
  assert.equal(result.latest.issueDate, snapshot.latest.issueDate);
  const currentMonth = now.toISOString().slice(0, 7) + '-01';
  const expectedDelay = (Number(currentMonth.slice(0, 4)) - Number(snapshot.latest.issueDate.slice(0, 4))) * 12 + Number(currentMonth.slice(5, 7)) - Number(snapshot.latest.issueDate.slice(5, 7));
  assert.equal(result.meta.refresh.inputMonthsBehind, expectedDelay);
});

test('remote builds cannot regress the research vintage or issue future forecasts', async () => {
  const { validateResearchSnapshot } = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  const older = structuredClone(snapshot);
  older.meta.generatedAt = new Date(now.getTime() - 86_400_000).toISOString();
  assert.throws(() => validateResearchSnapshot(older, snapshot, now), /Stale/);
  const badScore = structuredClone(snapshot);
  badScore.latest.probability += 0.01;
  assert.throws(() => validateResearchSnapshot(badScore, snapshot, now), /probability/);
  const future = structuredClone(snapshot);
  future.latest.issueDate = monthOffset(snapshot.latest.issueDate, 1);
  assert.throws(() => validateResearchSnapshot(future, snapshot, now), /dates/);
  const badModel = structuredClone(snapshot);
  badModel.model.scales[0] = 0;
  assert.throws(() => validateResearchSnapshot(badModel, snapshot, now), /parameters/);
  assert.throws(() => validateResearchSnapshot({ meta: { version: '99' } }, snapshot, now), /version/);
});


test('research fetches bypass stale branch CDN entries while keeping canonical provenance', async () => {
  const { refreshResearchSnapshot, RESEARCH_SNAPSHOT_URL } = await import('../lib/live-data.ts');
  const checkedAt = new Date(snapshot.meta.generatedAt);
  const requests = [];
  const loader = async (input, options) => {
    requests.push({ url: new URL(String(input)), options });
    return Response.json(snapshot);
  };
  const first = await refreshResearchSnapshot(snapshot, checkedAt, loader);
  await refreshResearchSnapshot(snapshot, new Date(checkedAt.getTime() + 1000), loader);
  const canonical = new URL(RESEARCH_SNAPSHOT_URL);
  for (const { url, options } of requests) {
    assert.equal(url.origin + url.pathname, canonical.origin + canonical.pathname);
    assert.deepEqual([...url.searchParams.keys()], ['_horizon_refresh']);
    assert.match(url.searchParams.get('_horizon_refresh'), /^\d+$/);
    assert.equal(options.cache, 'no-store');
  }
  assert.equal(requests[0].url.searchParams.get('_horizon_refresh'), String(checkedAt.getTime()));
  assert.notEqual(requests[0].url.href, requests[1].url.href);
  assert.equal(first.meta.refresh.sourceUrl, RESEARCH_SNAPSHOT_URL);
});


test('new research builds retain a mathematically consistent alarm audit', async () => {
  const {validateResearchSnapshot}=await import('../lib/live-data.ts');
  if(!snapshot.innovation) return;
  const now=new Date(snapshot.meta.generatedAt);
  const missing=structuredClone(snapshot);delete missing.innovation;
  assert.throws(()=>validateResearchSnapshot(missing,snapshot,now),/alarm audit/);
  const wrongInteraction=structuredClone(snapshot);wrongInteraction.innovation.latest.features.interaction+=1;
  assert.throws(()=>validateResearchSnapshot(wrongInteraction,snapshot,now),/interaction/);
  const wrongScore=structuredClone(snapshot);wrongScore.innovation.latest.probability+=.01;
  assert.throws(()=>validateResearchSnapshot(wrongScore,snapshot,now),/probability/);
});

test('research refresh cannot drop or regress its prospective archive',async()=>{
  const {validateResearchSnapshot}=await import('../lib/live-data.ts');
  if(!snapshot.prospective)return;
  const now=new Date(snapshot.meta.generatedAt);
  const missing=structuredClone(snapshot);delete missing.prospective;
  assert.throws(()=>validateResearchSnapshot(missing,snapshot,now),/forecast archive/);
  const future=structuredClone(snapshot);future.prospective.latestReceipt.issueDate=monthOffset(snapshot.latest.issueDate,1);
  assert.throws(()=>validateResearchSnapshot(future,snapshot,now),/forecast archive/);
  const badHash=structuredClone(snapshot);badHash.prospective.lastHash='a'.repeat(64);
  assert.throws(()=>validateResearchSnapshot(badHash,snapshot,now),/forecast archive/);
});

test('refreshes retain the new trial and verify each published blend formula', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  const missing = structuredClone(snapshot);
  delete missing.ratePath;
  assert.throws(() => validateResearchSnapshot(missing, snapshot, now), /rate-path research/);
  const corrupt = structuredClone(snapshot);
  corrupt.ratePath.latest.recentBlendProbability = corrupt.ratePath.latest.recentBlendProbability === 1 ? 0 : 1;
  assert.throws(() => validateResearchSnapshot(corrupt, snapshot, now), /recent-base research/);
  const empty = structuredClone(snapshot);
  empty.ratePath.prospective = {chainValid: true, receiptCount: 0, receipts: []};
  if (snapshot.ratePath.prospective?.receiptCount > 0)
    assert.throws(() => validateResearchSnapshot(empty, snapshot, now), /record missing or regressive/);
});

test('remote updates preserve regime records and reproduce the conditional and adaptive probabilities', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  const missing = structuredClone(snapshot);
  delete missing.regimePrior;
  assert.throws(() => validateResearchSnapshot(missing, snapshot, now), /regime research/);
  for (const key of ['state', 'dynamicPriorProbability', 'adaptiveProbability']) {
    const wrong = structuredClone(snapshot);
    wrong.regimePrior.latest[key] = key === 'state' ? 'unknown' : null;
    assert.throws(() => validateResearchSnapshot(wrong, snapshot, now), /regime forecast/);
  }
  if (snapshot.regimePrior.prospective?.receiptCount) {
    const truncated = structuredClone(snapshot);
    truncated.regimePrior.prospective.receipts = [];
    assert.throws(() => validateResearchSnapshot(truncated, snapshot, now), /Regime forecast record/);
  }
});

test('leading-indicator refresh preserves both the current comparisons and their common outcome months', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  for (const change of [
    data => {delete data.leadingTrial;},
    data => {data.leadingTrial.diagnostics.windows.all.n += 1;},
    data => {data.leadingTrial.latest.existingBlendProbability = null;},
  ]) {
    const changed = structuredClone(snapshot);
    change(changed);
    assert.throws(() => validateResearchSnapshot(changed, snapshot, now), /leading-indicator/i);
  }
  if (snapshot.leadingTrial.latest.available) {
    const changed = structuredClone(snapshot);
    changed.leadingTrial.latest.permitsBlendProbability = null;
    assert.throws(() => validateResearchSnapshot(changed, snapshot, now), /leading-indicator forecast/);
    const unavailable = structuredClone(snapshot);
    Object.assign(unavailable.leadingTrial.latest, {
      available:false,probability:null,matchedThreeBlendProbability:null,permitsBlendProbability:null,
      claimsBlendProbability:null,rawProbability:null,
    });
    if (unavailable.weightTrial) {
      assert.throws(() => validateResearchSnapshot(unavailable, snapshot, now), /adaptive-weight/i);
      Object.assign(unavailable.weightTrial.latest, {
        available:false, rawPermitsProbability:null, fixedPermitsProbability:null, probability:null,
        pooledPermitsProbability:null, fixedRuleProbability:null,
      });
    }
    if (unavailable.creditTrial) {
      Object.assign(unavailable.creditTrial.latest, {available:false,benchmarkProbability:null,
        probability:null,matchedLevelProbability:null,slowOnlyProbability:null,shockOnlyProbability:null});
    }
    if (unavailable.expansionTrial) {
      Object.assign(unavailable.expansionTrial.latest, {available:false, benchmarkProbability:null,
        rawPermitsProbability:null, probability:null, signalOnlyChangeProbability:null, baseOnlyChangeProbability:null});
    }
    if (unavailable.momentumTrial) {
      const c = unavailable.momentumTrial.latest;
      Object.assign(c,{available:false,probability:null,levelAlert:null,quarterAlert:null,monthAlert:null,
        paceAvailable:false,change1m:null,change3m:null});
      c.path[3].probability = null;
    }
    if (unavailable.confirmationTrial) {
      Object.assign(unavailable.confirmationTrial.latest,{available:false,probability:null,change1m:null,change3m:null,
        levelAlert:null,quarterAlert:null,pressureAlert:null,directionAlert:null,breadthAlert:null});
    }
    if (unavailable.curveLegsTrial) {
      Object.assign(unavailable.curveLegsTrial.latest,{available:false,probability:null,change1m:null,change3m:null,levelAlert:null,
        quarterAlert:null,shortLeadAlert:null,bearAlert:null,sustainedAlert:null,mixedTwoToOneAlert:null});
    }
    if (unavailable.curveStabilityTrial) {
      const live = unavailable.curveStabilityTrial.latest;
      Object.assign(live,{available:false,probability:null,levelAlert:null,quarterAlert:null,mixedTwoToOneAlert:null});
      for (const result of Object.values(live.results)) {
        Object.assign(result,{actual:null,guaranteed:null,possible:null,minus3:null,plus3:null});
      }
    }
    if (unavailable.jointStressTrial) {
      const live = unavailable.jointStressTrial.latest;
      Object.assign(live,{available:false,probability:null,change1m:null,change3m:null,levelAlert:null,referenceAlert:null});
      for (const r of Object.values(live.radii)) {
        for (const k of ['probability','change1m','change3m','level','alert','extra']) r[k] = [null,null];
        for (const k of Object.keys(r.witnesses)) r.witnesses[k] = null;
      }
    }
    if (unavailable.pathSimulationTrial) {
      Object.assign(unavailable.pathSimulationTrial.latest,{available:false,probability:null});
      for (const s of unavailable.pathSimulationTrial.scenarios) s.latest = null;
    }
    if (unavailable.majorityTrial) {
      Object.assign(unavailable.majorityTrial.latest,{available:false,probability:null,baseAlert:null,voteAlert:null,support:null});
    }
    if (unavailable.averageTrial) {
      Object.assign(unavailable.averageTrial.latest,{available:false,probability:null,averageProbability:null,
        probabilityChange:null,majorityAlert:null,averageAlert:null,levelAlert:null,averageLevelAlert:null,
        symmetricProbability:null,symmetricLevelAlert:null,symmetricAlert:null});
    }
    if (unavailable.segmentTrial) {
      for (const live of [unavailable.segmentTrial.latest,unavailable.segmentTrial.earnedCalibration.latest])
        Object.assign(live,{available:false,probability:null,calibratedProbability:null,
        probabilityChange:null,majorityAlert:null,calibratedAlert:null,levelAlert:null,calibratedLevelAlert:null,
        bandIndex:null,bandN:null,bandPositives:null,bandMeanRaw:null,bandResidualCorrection:null});
    }
    if (unavailable.highRiskTrial) {
      Object.assign(unavailable.highRiskTrial.latest,{available:false,probability:null,gatedProbability:null,
        ungatedProbability:null,allThreeProbability:null,claimsCreditProbability:null,claimsPermitsProbability:null,creditPermitsProbability:null,levelAlert:null,majorityAlert:null,gatedAlert:null});
    }
    if (unavailable.discountTrial) {
      const live=unavailable.discountTrial.latest;
      live.available=false;
      for (const key of ['probability','eligible','discountProbability','lightProbability','deepProbability','smoothProbability',
        'levelAlert','majorityAlert','discountLevelAlert','discountPointAlert','discountAlert','lightAlert','deepAlert','smoothAlert',
        'majoritySupportYes','discountSupportYes']) live[key]=null;
    }
    if (unavailable.healthyDiscountTrial) {
      const r=unavailable.healthyDiscountTrial.latest;
      r.available=false;
      for (const k of Object.keys(r)) {
        if (k.endsWith('Probability') || ['probability','eligible','healthyEligible','levelAlert','majorityAlert',
          'healthyAlert','majoritySupportYes','healthySupportYes'].includes(k)) r[k]=null;
      }
    }
    if (unavailable.permitTaperTrial) {
      const r=unavailable.permitTaperTrial.latest;
      r.available=false;
      for (const k of Object.keys(r)) {
        if (k.endsWith('Probability') || k.endsWith('Cut') || ['probability','eligible','levelAlert','majorityAlert',
          'taperAlert','majoritySupportYes','taperSupportYes'].includes(k)) r[k]=null;
      }
    }
    if (unavailable.spellWalkTrial) {
      const live=unavailable.spellWalkTrial.latest;
      for (const key of ['probability','hardProbability','horizonProbability','walkProbability','refitProbability','confirmedProbability','confirmedRefitProbability','walkAlert','levelAlert']) live[key]=null;
    }
    if (unavailable.bandConfirmationTrial) {
      const live=unavailable.bandConfirmationTrial.latest;
      for (const key of ['probability','rawProbability','levelAlert','baseAlert','primaryAlert','inBand','primaryVeto']) live[key]=null;
    }
    if (unavailable.multiSpellTrial) {
      const current=unavailable.multiSpellTrial.latest;
      for (const k of ['probability','rawProbability','hardProbability','oldRefitProbability','withMayProbability','alert','priorAlert','levelAlert']) current[k]=null;
    }
    if (unavailable.cycleHoldoutTrial) {
      const current=unavailable.cycleHoldoutTrial.latest;
      for(const k of ['probability','rawProbability','hardProbability','priorProbability','alert','priorAlert','levelAlert']) current[k]=null;
    }
    for (const study of [unavailable.riskRampTrial, unavailable.oneDonorTrial, unavailable.percentileHealthTrial, unavailable.subthresholdHealthTrial]) {
      if (!study) continue;
      const current=study.latest;
      for (const k of ['probability','rawProbability','hardProbability','priorProbability','alert','priorAlert','levelAlert','activation','inRamp','fullRelativeCut']) current[k]=null;
    }
    if (unavailable.oneDonorTrial) unavailable.oneDonorTrial.latest.singleDonorApplied=false;
    for (const study of [unavailable.percentileHealthTrial, unavailable.subthresholdHealthTrial]) {
      if (study) {
        study.latest.singleDonorApplied=false;
        study.latest.priorSingleDonorApplied=false;
      }
    }
    if (unavailable.subthresholdHealthTrial) {
      const current = unavailable.subthresholdHealthTrial.latest;
      for (const k of ['candidateLevelAlert','candidatePointAlert','candidateSupportYes','lag1Probability','lag3Probability','change1m','change3m']) current[k] = null;
      current.subthresholdApplied = false;
    }
    for (const trial of [unavailable.multiDonorHealthTrial, unavailable.proxyHealthTrial, unavailable.oneSideHealthTrial, unavailable.mildHealthTrial, unavailable.lowRiskMildTrial, unavailable.mildTaperTrial, unavailable.breadthTieTrial]) {
      if (!trial) continue;
      const current = trial.latest;
      for (const key of ['rawProbability','hardProbability','probability','priorProbability','alert','priorAlert','levelAlert',
        'candidateLevelAlert','candidatePointAlert','candidateSupportYes','lag1Probability','lag3Probability','change1m','change3m',
        'priorLevelAlert','priorPointAlert','priorSupportYes','priorLag1Probability','priorLag3Probability','priorChange1m','priorChange3m',
        'fullRelativeCut','priorFullRelativeCut']) current[key] = null;
      current.singleDonorApplied = current.multiDonorApplied = false;
      if (trial === unavailable.proxyHealthTrial || trial === unavailable.oneSideHealthTrial) current.proxyDiscountApplied = false;
      if (trial === unavailable.oneSideHealthTrial || trial === unavailable.mildHealthTrial) current.oneSideApplied = false;
      if (trial === unavailable.lowRiskMildTrial || trial === unavailable.mildTaperTrial || trial === unavailable.breadthTieTrial) {
        current.beforeMildProbability = current.belowRawWarning = null;
        current.lowRiskMildApplied = current.mildDiscountBlocked = current.oneSideApplied = false;
      }
      if (trial === unavailable.mildTaperTrial || trial === unavailable.breadthTieTrial) current.taperApplied = false;
      if (trial === unavailable.breadthTieTrial) current.tieApplied = false;
      if (trial === unavailable.mildHealthTrial || trial === unavailable.lowRiskMildTrial || trial === unavailable.mildTaperTrial || trial === unavailable.breadthTieTrial) {
        current.proxyDiscountApplied = false;
        current.mildApplied = false;
      }
    }
    assert.doesNotThrow(() => validateResearchSnapshot(unavailable, snapshot, now));
  }
  if (snapshot.leadingTrial.prospective?.receiptCount) {
    const truncated = structuredClone(snapshot);
    truncated.leadingTrial.prospective.receipts = [];
    assert.throws(() => validateResearchSnapshot(truncated, snapshot, now), /record missing or regressive/);
  }
});

test('adaptive weights require consistent forecast components, paired warning dates and archived history', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  const drop = structuredClone(snapshot);
  delete drop.weightTrial;
  assert.throws(() => validateResearchSnapshot(drop,snapshot,now),/adaptive-weight/i);
  if (snapshot.weightTrial.latest.available) {
    for (const field of ['state','probability','permitsWeight','fixedRuleProbability']) {
      const changed = structuredClone(snapshot);
      changed.weightTrial.latest[field]=null;
      assert.throws(() => validateResearchSnapshot(changed,snapshot,now),/Adaptive-weight forecast/);
    }
    const inconsistent = structuredClone(snapshot);
    inconsistent.weightTrial.latest.fit.permits.pool.numerator += 2;
    assert.throws(() => validateResearchSnapshot(inconsistent,snapshot,now), /Adaptive-weight fit/);
  }
  const mismatched = structuredClone(snapshot);
  mismatched.weightTrial.warnings.windows.all.n++;
  assert.throws(() => validateResearchSnapshot(mismatched,snapshot,now),/same evaluation months/);
  if (snapshot.weightTrial.prospective?.receiptCount) {
    const missing=structuredClone(snapshot);
    missing.weightTrial.prospective.receipts=[];
    assert.throws(() => validateResearchSnapshot(missing,snapshot,now),/record missing or regressive/);
  }
});

test('credit dynamics remote updates retain paired evidence and reproduce the issued forecasts', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  for (const mutate of [
    d => { delete d.creditTrial; },
    d => { d.creditTrial.warnings.buckets.all[0].n++; },
    d => { d.creditTrial.latest.benchmarkProbability = -1; },
    ...(snapshot.creditTrial.latest.available ? [
      d => { d.creditTrial.latest.creditShock += .2; },
      d => { d.creditTrial.latest.probability = -1; },
      d => { d.creditTrial.latest.sudden = !d.creditTrial.latest.sudden; },
    ] : []),
    ...(snapshot.creditTrial.prospective?.receiptCount ? [d => { d.creditTrial.prospective.receipts = []; }] : []),
  ]) {
    const invalid = structuredClone(snapshot);
    mutate(invalid);
    assert.throws(() => validateResearchSnapshot(invalid,snapshot,now), /credit dynamics/i);
  }
});

test('expansion-onset research keeps comparable expansion cohorts and validates the conditional probability', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  const corruptions = [
    d => { delete d.expansionTrial; },
    d => { d.expansionTrial.latest.conditionalOnExpansion = false; },
    d => { d.expansionTrial.metrics.rolling120.recessionN++; },
    ...(snapshot.expansionTrial.latest.available ? [
      d => { d.expansionTrial.latest.rawExpansionProbability += .05; },
      d => { d.expansionTrial.latest.trainingPositives++; },
      d => { d.expansionTrial.latest.baseOnlyChangeProbability = -1; },
    ] : []),
    ...(snapshot.expansionTrial.prospective?.receiptCount ? [
      d => { d.expansionTrial.prospective.receipts = []; },
      d => { d.expansionTrial.prospective.excludedCount++; },
    ] : []),
  ];
  for (const mutate of corruptions) {
    const invalid = structuredClone(snapshot);
    mutate(invalid);
    assert.throws(() => validateResearchSnapshot(invalid,snapshot,now), /expansion-onset/i);
  }
});

test('risk momentum preserves dated risk paths, decisions and comparable quiet months', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const corruptions = [
    d => { delete d.momentumTrial; },
    d => { d.momentumTrial.spec.projectionMonths.month = 3; },
    d => { d.momentumTrial.latest.path[0].date = d.momentumTrial.latest.issueDate; },
    d => { d.momentumTrial.history[0].levelAlert = !d.momentumTrial.history[0].levelAlert; },
    d => { d.momentumTrial.windows.all.probabilityScores.brier += .01; },
    d => { d.momentumTrial.windows.all.caseComparison.matches.push({date:'1900-01-01'}); },
    d => { d.momentumTrial.windows.rolling120.changes.quarter.quietDates.push('2000-05-01'); },
    ...(snapshot.momentumTrial.prospective?.receiptCount ? [d => { d.momentumTrial.prospective.receipts = []; }] : []),
  ];
  for (const mutate of corruptions) {
    const invalid = structuredClone(snapshot);
    mutate(invalid);
    assert.throws(() => validateResearchSnapshot(invalid,snapshot,new Date(snapshot.meta.generatedAt)), /risk momentum/i);
  }
});

test('signal confirmation verifies votes, decisions, case attributions, cohorts and frozen records', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const corruptions = [
    d => { delete d.confirmationTrial; },
    d => { d.confirmationTrial.latest.creditTightening = !d.confirmationTrial.latest.creditTightening; },
    d => { d.confirmationTrial.history[55].pressureAlert = !d.confirmationTrial.history[55].pressureAlert; },
    d => { d.confirmationTrial.history[55].lagFeatureDate = d.confirmationTrial.history[55].featureDate; },
    d => { d.confirmationTrial.windows.all.changes.breadth.quietDates.push('2000-05-01'); },
    d => { d.confirmationTrial.windows.rolling120.probabilityScores.brier += .01; },
    d => { d.confirmationTrial.gate.pressure.passed = !d.confirmationTrial.gate.pressure.passed; },
    ...(snapshot.confirmationTrial.caseAttribution['2000-05-01'] ? [
      d => { d.confirmationTrial.caseAttribution['2000-05-01'].effects.slope += .01; },
    ]: []),
    ...(snapshot.confirmationTrial.prospective?.receiptCount ? [d => { d.confirmationTrial.prospective.receipts = []; }] : []),
  ];
  for (const mutate of corruptions) {
    const invalid = structuredClone(snapshot);
    mutate(invalid);
    assert.throws(() => validateResearchSnapshot(invalid,snapshot,new Date(snapshot.meta.generatedAt)), /signal confirmation/i);
  }
});

test('Treasury yield legs preserve input dates, signed changes, advance declarations and held-out receipts', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  for (const mutate of [
    d => { delete d.curveLegsTrial; },
    d => { d.curveLegsTrial.spec.postHocRules = []; },
    d => { d.curveLegsTrial.latest.yieldPath[0].date = d.latest.issueDate; },
    d => { d.curveLegsTrial.history[77].shortStart += .01; },
    d => { d.curveLegsTrial.history[77].mixedTwoToOneAlert = !d.curveLegsTrial.history[77].mixedTwoToOneAlert; },
    d => { d.curveLegsTrial.windows.all.probabilityScores.brier += .01; },
    d => { d.curveLegsTrial.windows.rolling120.changes.shortLead.quietDates.push('2000-05-01'); },
    d => { d.curveLegsTrial.gate.mixedTwoToOne.passed = !d.curveLegsTrial.gate.mixedTwoToOne.passed; },
    ...(snapshot.curveLegsTrial.caseEffects['2000-05-01'] ? [d => { d.curveLegsTrial.caseEffects['2000-05-01'].shortEffect += .02; }] : []),
    ...(snapshot.curveLegsTrial.prospective?.receiptCount ? [d => { d.curveLegsTrial.prospective.receipts=[]; }] : []),
  ]) {
    const invalid = structuredClone(snapshot);
    mutate(invalid);
    assert.throws(() => validateResearchSnapshot(invalid,snapshot,new Date(snapshot.meta.generatedAt)), /yield curve legs/i);
  }
});

test('curve stability preserves the grid, issue clock, stress bounds, cohort and archive', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  for (const mutate of [
    d => { delete d.curveStabilityTrial; },
    d => { d.curveStabilityTrial.spec.stressBp = 2; },
    d => { d.curveStabilityTrial.cells[3] = d.curveStabilityTrial.cells[2]; },
    d => { d.curveStabilityTrial.latest.results['d5-r2'].possible = !d.curveStabilityTrial.latest.results['d5-r2'].possible; },
    d => { d.curveStabilityTrial.history[12].probability = -1; },
    d => { d.curveStabilityTrial.windows.all.probabilityScores.brier += .01; },
    d => { d.curveStabilityTrial.cells[0].windows.rolling120.possibleQuietDates.push('2000-05-01'); },
    d => { d.curveStabilityTrial.cells[0].stressPassed = !d.curveStabilityTrial.cells[0].stressPassed; },
    ...(snapshot.curveStabilityTrial.prospective?.receiptCount ? [d => { d.curveStabilityTrial.prospective.receipts=[]; }] : []),
  ]) {
    const invalid = structuredClone(snapshot);
    mutate(invalid);
    assert.throws(() => validateResearchSnapshot(invalid,snapshot,new Date(snapshot.meta.generatedAt)), /curve stability/i);
  }
});

test('joint Treasury stress retains its scores, same-path comparisons and dated examples', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  for (const change of [
    d => { delete d.jointStressTrial; },
    d => { d.jointStressTrial.history[25].radii['5'].probability[1] += .003; },
    d => { d.jointStressTrial.windows.all.radii['3'].coherentBrier.reverse(); },
    d => { d.jointStressTrial.windows.rolling120.radii['5'].extraQuiet[1]++; },
    d => { d.jointStressTrial.cases['2019-02-01'].radii['3'].witnesses.extra.path[3] += .01; },
    d => { d.jointStressTrial.calendarPaths.february2019.windows.all.alertQuiet++; },
  ]) {
    const invalid = structuredClone(snapshot);
    change(invalid);
    assert.throws(() => validateResearchSnapshot(invalid,snapshot,now), /joint yield stress/i);
  }
});

test('yield path simulation checks chronology, proper scores, Monte Carlo counts and joint passage', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  for (const change of [
    d => { delete d.pathSimulationTrial; },
    d => { d.pathSimulationTrial.baseline.all.quietAlerts++; },
    d => { d.pathSimulationTrial.calibration.may2000.end = '2000-04-01'; },
    d => { d.pathSimulationTrial.scenarios[0].gates.joint.passed++; },
    d => { d.pathSimulationTrial.scenarios[1].examples[0].mayPath[1].shortBp = 4; },
    d => { d.pathSimulationTrial.scenarios[0].funnel[3].count++; },
    d => { d.pathSimulationTrial.scenarios[2].windows.all.logLossDelta[0] += .001; },
  ]) {
    const invalid = structuredClone(snapshot);
    change(invalid);
    assert.throws(() => validateResearchSnapshot(invalid,snapshot,now), /yield path simulation/i);
  }
});

test('tied breadth discount checks severity, dated evidence, votes and matched scoring', async () => {
  const {validateBreadthTie}=await import('../lib/breadth-tie-validation.ts');
  const trial=snapshot.breadthTieTrial;
  assert.doesNotThrow(()=>validateBreadthTie(trial,snapshot));
  for (const mutate of [
    t=>{t.spec.tieWeight=.25;},
    t=>{t.spec.heldOutStarts.pop();},
    t=>{t.months.find(r=>r.breadthPermitsZ!==null).breadthPermitsVintage='2099-01-01';},
    t=>{t.months.find(r=>r.breadthJobsZ!==null).breadthJobsScale=-1;},
    t=>{const r=t.months.find(r=>r.tieBallot);r.tieBallot=false;},
    t=>{const r=t.months.find(r=>r.tieEligible);r.tieRelativeCut+=.01;},
    t=>{t.diagnosis.preOnsetDates.push('2021-09-01');},
    t=>{t.observed.rolling120.probabilityBrier+=.001;},
    t=>{t.replication.pairedVsPrior.gained++;},
  ]) {
    const copy=structuredClone(trial);
    mutate(copy);
    assert.throws(()=>validateBreadthTie(copy,snapshot));
  }
});

test('severity taper refits five whole contractions and checks the binding conditions and paired scores', async () => {
  const {validateMildTaper}=await import('../lib/mild-taper-validation.ts');
  const trial=snapshot.mildTaperTrial;
  assert.doesNotThrow(()=>validateMildTaper(trial,snapshot));
  for (const mutate of [
    t=>{t.spec.heldOutStarts.shift();},
    t=>{t.spec.taperExponent=1;},
    t=>{t.months.find(r=>r.spellStart==='2017-06-01').excluded=false;},
    t=>{t.months.find(r=>r.mildZ>.5).taperFactor=1.001;},
    t=>{const r=t.months.find(r=>r.mildZ>.5);r.taperSupported=!r.taperSupported;},
    t=>{t.months[0].votesByWidth.hard++;},
    t=>{t.months[0].priorProbability+=.01;},
    t=>{t.diagnosis.overHalfDates.push('2017-06-01');},
    t=>{t.observed.rolling120.probabilityBrier+=.001;},
    t=>{t.replication.pairedVsPrior.gained++;},
  ]) {
    const changed=structuredClone(trial);
    mutate(changed);
    assert.throws(()=>validateMildTaper(changed,snapshot));
  }
});

test('raw-risk ceiling preserves original prices, four-case attribution and spell-level score dependence', async () => {
  const {validateLowRiskMild} = await import('../lib/low-risk-mild-validation.ts');
  const trial = snapshot.lowRiskMildTrial;
  assert.doesNotThrow(()=>validateLowRiskMild(trial,snapshot));
  for (const mutate of [
    t => { t.spec.rawRiskCeiling=.31; },
    t => { t.spec.heldOutStarts.shift(); },
    t => { const r=t.months.find(r=>r.mildDiscountBlocked); r.probability=r.priorProbability; },
    t => { const r=t.months.find(r=>r.belowRawWarning); r.belowRawWarning=false; },
    t => { const r=t.months.find(r=>r.lowRiskMildApplied); r.beforeMildProbability+=.001; },
    t => { t.diagnosis.byRawBand.below.medianRaw+=.01; },
    t => { t.diagnosis.recentConcentration.withoutSpell.rolling120.hardBrier+=.01; },
    t => { t.observed.earlierWithoutMay2006.probabilityBrier+=.001; },
    t => { t.primary.pairedVsPrior.gained++; },
  ]) {
    const copy=structuredClone(trial);
    mutate(copy);
    assert.throws(()=>validateLowRiskMild(copy,snapshot), /low-risk mild/i);
  }
});

test('mild deterioration obeys its frozen scale, same-vintage cutoff, paired score and severity comparison', async () => {
  const {validateMildHealth} = await import('../lib/mild-health-validation.ts');
  const trial = snapshot.mildHealthTrial;
  assert.doesNotThrow(()=>validateMildHealth(trial,snapshot));
  for (const mutate of [
    t => { t.spec.mildThreshold=.51; },
    t => { t.spec.volatilityWindow++; },
    t => { const r=t.months.find(r=>r.mildReferenceN===60); r.mildReferenceEnd=r.featureDate; },
    t => { const r=t.months.find(r=>r.mildZ>0); r.mildZ+=.001; },
    t => { const r=t.months.find(r=>r.mildDeterioration); r.mildDeterioration=false; },
    t => { t.diagnosis.recentWorsening.medianZ+=.001; },
    t => { t.diagnosis.preRecessionWorsening.dates.pop(); },
    t => { t.observed.earlierWithoutMay2006.probabilityBrier+=.001; },
    t => { t.primary.pairedVsPrior.gained++; },
  ]) {
    const copy=structuredClone(trial);
    mutate(copy);
    assert.throws(()=>validateMildHealth(copy,snapshot), /mild health/i);
  }
});

test('one-sided discounts preserve the dated other-side trend, cohort outcomes and paired scores', async () => {
  const {validateOneSideHealth} = await import('../lib/one-side-health-validation.ts');
  const trial = snapshot.oneSideHealthTrial;
  assert.doesNotThrow(() => validateOneSideHealth(trial, snapshot));
  for (const mutate of [
    t => { t.spec.oneSideWeight=.75; },
    t => { t.spec.heldOutStarts.pop(); },
    t => { t.diagnosis.groups.creditOnly.positiveN++; },
    t => { const r=t.months.find(r=>r.otherDirectionSource); r.otherDirectionVintage=r.date; },
    t => { const r=t.months.find(r=>r.otherNonWorsening===true); r.otherDirection=1; },
    t => { const r=t.months.find(r=>r.oneSideEligible); r.oneSideRelativeCut+=.005; },
    t => { t.months[0].priorProbability+=.001; },
    t => { t.observed.rolling120.probabilityBrier+=.001; },
    t => { t.episodes[1].lead++; },
    t => { t.primary.pairedVsPrior.gained++; },
  ]) {
    const copy=structuredClone(trial);
    mutate(copy);
    assert.throws(() => validateOneSideHealth(copy,snapshot), /one-side health/i);
  }
});

test('substitute ranks use dated evidence, preserve original readings, and reproduce the held-out scores', async () => {
  const {validateProxyHealth} = await import('../lib/proxy-health-validation.ts');
  const trial = snapshot.proxyHealthTrial;
  assert.doesNotThrow(() => validateProxyHealth(trial, snapshot));
  for (const mutate of [
    t => { t.spec.heldOutStarts.pop(); },
    t => { t.diagnosis.native.bothMissing++; },
    t => { t.diagnosis.effective.complete--; },
    t => { const r=t.months.find(r => r.claimsRank !== null); r.claimsRankSource='proxy'; },
    t => { const r=t.months.find(r => r.creditRankSource === 'proxy'); r.creditProxyVintage=r.date; },
    t => { const r=t.months.find(r => r.creditProxyConfirmationUrl); r.creditProxyConfirmationUrl=r.creditProxySourceUrl; },
    t => { const r=t.months.find(r => r.employmentProxyRank !== null); r.employmentProxyBelow++; },
    t => { t.observed.rolling120.probabilityBrier += .0001; },
    t => { t.episodes[0].lead++; },
    t => { t.replication.pairedVsPrior.gained++; },
  ]) {
    const copy = structuredClone(trial);
    mutate(copy);
    assert.throws(() => validateProxyHealth(copy, snapshot), /proxy health/i);
  }
});

test('multi-donor discounts require joint health, certified majority support and a four-spell matched control', async () => {
  const {validateMultiDonorHealth} = await import('../lib/multi-donor-health-validation.ts');
  const trial = snapshot.multiDonorHealthTrial;
  assert.doesNotThrow(() => validateMultiDonorHealth(trial, snapshot));
  for (const mutate of [
    t => { t.spec.heldOutStarts.shift(); },
    t => { t.spec.supportThreshold = .49; },
    t => { t.months.find(r => r.date === '2018-12-01').excluded = false; },
    t => { t.months.find(r => r.creditRank !== null).creditRank += .01; },
    t => { const r=t.months.find(r => r.informativeSpells >= 2); r.multiSupported = !r.multiSupported; },
    t => { t.months[0].priorProbability += .001; },
    t => { t.diagnosis.blockedByCount++; },
    t => { t.observed.rolling120.hardBrier += .001; },
    t => { t.primary.pairedVsPrior.gained++; },
  ]) {
    const copy = structuredClone(trial);
    mutate(copy);
    assert.throws(() => validateMultiDonorHealth(copy, snapshot), /multi-donor health/i);
  }
});

test('subthreshold discounts preserve dated evidence, the 12-month target and the joint warning audit', async () => {
  const {validateSubthresholdHealth} = await import('../lib/subthreshold-health-validation.ts');
  const trial = snapshot.subthresholdHealthTrial;
  assert.doesNotThrow(() => validateSubthresholdHealth(trial, snapshot));
  for (const mutate of [
    t => { t.spec.heldOutStarts.pop(); },
    t => { t.months[0].windowEnd = t.months[0].date; },
    t => { t.months.find(r => r.date === '2018-11-01').probability += .0001; },
    t => { t.months[0].candidatePointAlert = !t.months[0].candidatePointAlert; t.months[0].candidateDonors = 0; },
    t => { t.observed.earlierWithoutMay2006.probabilityBrier += .00001; },
    t => { t.concentration.withoutSpell.all.probabilityBrier += .00001; },
    t => { t.replication.pairedVsPrior.gained++; },
  ]) {
    const copy = structuredClone(trial);
    mutate(copy);
    assert.throws(() => validateSubthresholdHealth(copy, snapshot), /subthreshold health/i);
  }
});

test('percentile rule enforces vintage dates, reference counts, joint gate and common-path scores', async () => {
  const {validatePercentileHealth}=await import('../lib/percentile-health-validation.ts');
  const trial=snapshot.percentileHealthTrial;
  assert.doesNotThrow(()=>validatePercentileHealth(trial,snapshot));
  for(const mutate of [
    t=>{t.spec.heldOutStarts.pop();},
    t=>{t.months[0].vintageAsOf=t.months[0].date;},
    t=>{t.months[0].creditReferenceN=60;},
    t=>{t.months.find(r=>r.claimsRank!==null).claimsRank+=.01;},
    t=>{const r=t.months.find(r=>r.priorSingleDonorApplied);r.singleDonorApplied=!r.singleDonorApplied;},
    t=>{t.observed.earlierWithoutMay2006.probabilityBrier+=.0001;},
    t=>{t.replication.pairedVsPrior.gained++;},
  ]) {
    const copy=structuredClone(trial);
    mutate(copy);
    assert.throws(()=>validatePercentileHealth(copy,snapshot),/percentile health/i);
  }
});

test('single-donor pilot preserves certified history, three exclusions and common-path scores', async () => {
  const {validateOneDonor}=await import('../lib/one-donor-validation.ts');
  const trial=snapshot.oneDonorTrial;
  assert.doesNotThrow(()=>validateOneDonor(trial,snapshot));
  for(const mutate of [
    t=>{t.spec.singleDonorWeight=1;},
    t=>{t.spec.heldOutStarts.pop();},
    t=>{t.months.find(r=>r.singleDonorApplied).singleDonorKnownFrom='1995-02-01';},
    t=>{t.months.find(r=>r.singleDonorApplied).probability+=.001;},
    t=>{t.observed.earlierWithoutMay2006.probabilityBrier+=.0001;},
    t=>{t.replication.pairedVsPrior.gained++;},
  ]) {
    const edited=structuredClone(trial);
    mutate(edited);
    assert.throws(()=>validateOneDonor(edited,snapshot),/one-donor/i);
  }
});

test('risk ramp retains its activation, discounts, monthly attribution and locked double holdout', async () => {
  const {validateResearchSnapshot}=await import('../lib/live-data.ts');
  const now=new Date(snapshot.meta.generatedAt);
  for(const mutate of [
    d=>{delete d.riskRampTrial;},
    d=>{d.riskRampTrial.spec.lower=.35;},
    d=>{d.riskRampTrial.months.find(r=>r.inRamp).activation=0;},
    d=>{d.riskRampTrial.months.find(r=>r.inRamp).votesByWidth.wide++;},
    d=>{d.riskRampTrial.observed.rolling120.priorBrier+=.0001;},
    d=>{d.riskRampTrial.months[0].primaryPaths.changedVsHard=-1;},
    d=>{d.riskRampTrial.concentration.additionalStart='2006-04-01';},
    d=>{d.riskRampTrial.replication.pairedVsPrior.gained++;},
  ]) {
    const data=structuredClone(snapshot);
    mutate(data);
    assert.throws(()=>validateResearchSnapshot(data,snapshot,now),/risk ramp/i);
  }
});

test('whole-contraction omissions preserve issue signals, excluded donors, rescored dates and joint counts', async () => {
  const {validateResearchSnapshot}=await import('../lib/live-data.ts');
  const now=new Date(snapshot.meta.generatedAt);
  for(const mutate of [
    s=>{delete s.cycleHoldoutTrial;},
    s=>{s.cycleHoldoutTrial.spec.heldOutStart='2024-06-01';},
    s=>{s.cycleHoldoutTrial.months[0].creditDelta+=.2;},
    s=>{s.cycleHoldoutTrial.months.find(r=>r.focusChanged).focusChanged=false;},
    s=>{s.cycleHoldoutTrial.observed.rolling120.n++;},
    s=>{s.cycleHoldoutTrial.folds[0].remaining.all.probabilityBrier+=.0001;},
    s=>{s.cycleHoldoutTrial.concentration.remaining.all.hardBrier+=.001;},
    s=>{s.cycleHoldoutTrial.primary.pairedVsPrior.gained++;},
  ]) {
    const modified=structuredClone(snapshot);
    mutate(modified);
    assert.throws(()=>validateResearchSnapshot(modified,snapshot,now),/cycle holdout/i);
  }
});

test('multi-spell discounts enforce the training omission, equal votes and paired score gates', async () => {
  const {validateResearchSnapshot}=await import('../lib/live-data.ts');
  const now=new Date(snapshot.meta.generatedAt);
  for(const mutate of [
    t=>{delete t.multiSpellTrial;},
    t=>{t.multiSpellTrial.influence.lossChangeVsHard.taper+=.02;},
    t=>{t.multiSpellTrial.folds.find(f=>f.informativeSpells>=2).votes.wide++;},
    t=>{t.multiSpellTrial.months[0].probability+=.005;},
    t=>{t.multiSpellTrial.observed.allWithoutMay2006.n++;},
    t=>{t.multiSpellTrial.replication.pairedVsOldRefit.gained++;},
  ]) {
    const data=structuredClone(snapshot);
    mutate(data);
    assert.throws(()=>validateResearchSnapshot(data,snapshot,now),/multi-spell discount/i);
  }
});

test('threshold confirmation preserves the issued scores, economic votes, episode timing and paired historical paths', async () => {
  const {validateResearchSnapshot}=await import('../lib/live-data.ts');
  const now=new Date(snapshot.meta.generatedAt);
  for (const corrupt of [
    d=>{delete d.bandConfirmationTrial;},
    d=>{d.bandConfirmationTrial.spec.rules.primary.high=.35;},
    d=>{d.bandConfirmationTrial.months[0].rawProbability+=.01;},
    d=>{const r=d.bandConfirmationTrial.months.find(r=>r.primaryVeto); r.primaryAlert=true;},
    d=>{d.bandConfirmationTrial.months[0].replication.removed++;},
    d=>{d.bandConfirmationTrial.observed.earlierWithoutMay2006.probabilityBrier+=.001;},
    d=>{d.bandConfirmationTrial.replication.rules.primary.pairedVsBase.gained++;},
    d=>{d.bandConfirmationTrial.episodes[0].primaryLead=99;},
  ]) {
    const data=structuredClone(snapshot);
    corrupt(data);
    assert.throws(()=>validateResearchSnapshot(data,snapshot,now),/band confirmation/i);
  }
});

test('rolling permit test enforces whole prior spells, frozen forecasts, omitted-month scores and the path ceiling', async () => {
  const {validateResearchSnapshot}=await import('../lib/live-data.ts');
  const now=new Date(snapshot.meta.generatedAt);
  for (const corruption of [
    d=>{delete d.spellWalkTrial;},
    d=>{const f=d.spellWalkTrial.folds.find(x=>x.trainingMonths>0); f.lastTrainingKnown=f.start;},
    d=>{const f=d.spellWalkTrial.folds.find(x=>x.chosen!=='hard'); f.chosen='hard';f.selectedWidth=0;},
    d=>{d.spellWalkTrial.months.find(r=>r.spellStart).spellStart=null;},
    d=>{d.spellWalkTrial.observed.earlierWithoutMay2006.walkBrier+=.002;},
    d=>{d.spellWalkTrial.observed.rolling120.refitBrier+=.002;},
    d=>{d.spellWalkTrial.replication.ceilingShortfall++;},
    d=>{d.spellWalkTrial.folds.at(-1).informativeSpells++;},
  ]) {
    const changed=structuredClone(snapshot);
    corruption(changed);
    assert.throws(()=>validateResearchSnapshot(changed,snapshot,now),/rolling permit test/i);
  }
});

test('permit taper validates continuous calendar streaks, graded cuts and paired gates', async () => {
  const {validateResearchSnapshot}=await import('../lib/live-data.ts');
  const now=new Date(snapshot.meta.generatedAt);
  for(const mutate of [
    d=>{delete d.permitTaperTrial;},
    d=>{d.permitTaperTrial.months.find(r=>r.contractionMonths>0).contractionMonths++;},
    d=>{d.permitTaperTrial.months.find(r=>r.horizonCut>0).horizonCut-=.02;},
    d=>{d.permitTaperTrial.observed.earlier.policies.taper.brier+=.01;},
    d=>{d.permitTaperTrial.groups.recentQuiet.depthMedian++;},
    d=>{d.permitTaperTrial.policies.duration.pairedVsHard.gained++;},
    d=>{d.permitTaperTrial.replication.policies.horizon.gates.jointWithHardGuard.passed++;},
  ]) {
    const changed=structuredClone(snapshot);
    mutate(changed);
    assert.throws(()=>validateResearchSnapshot(changed,snapshot,now),/permit taper/i);
  }
});

test('level-screened discounts reproduce disjoint scoring windows, same-path guards and health rules', async () => {
  const {validateResearchSnapshot}=await import('../lib/live-data.ts');
  const now=new Date(snapshot.meta.generatedAt);
  for (const mutate of [
    d=>{delete d.healthyDiscountTrial;},
    d=>{const r=d.healthyDiscountTrial.months.find(m=>m.eligible); r.healthyCount++;},
    d=>{d.healthyDiscountTrial.observed.earlier.policies.permits.brier+=.01;},
    d=>{d.healthyDiscountTrial.levelFrontier.earlierSafe++;},
    d=>{d.healthyDiscountTrial.replication.policies.creditPermits.gates.jointWithEarlierGuard.passed++;},
    d=>{d.healthyDiscountTrial.policies.healthy.pairedVsDiscount.lost++;},
  ]) {
    const changed=structuredClone(snapshot);
    mutate(changed);
    assert.throws(()=>validateResearchSnapshot(changed,snapshot,now),/signal health study/i);
  }
});

test('conditional discounts validate policy eligibility, scores, gates and warning timing', async () => {
  const {validateResearchSnapshot}=await import('../lib/live-data.ts');
  const now=new Date(snapshot.meta.generatedAt);
  for (const mutate of [
    d=>{delete d.discountTrial;},
    d=>{const month=d.discountTrial.months.find(m=>m.eligible); month.discountProbability=month.probability;},
    d=>{d.discountTrial.cohorts.rolling120.eligibleQuiet++;},
    d=>{d.discountTrial.observed.all.smoothBrier+=.01;},
    d=>{d.discountTrial.policies.discount.gates.quietBoth.passed++;},
    d=>{d.discountTrial.replication.paired.gained++;},
    d=>{d.discountTrial.episodes[1].observedDiscountLead++;},
  ]) {
    const changed=structuredClone(snapshot);
    mutate(changed);
    assert.throws(()=>validateResearchSnapshot(changed,snapshot,now),/high-risk discount/i);
  }
});

test('high-risk evidence reproduces the archived indicators, positive uplift and majority controls', async () => {
  const {validateResearchSnapshot}=await import('../lib/live-data.ts');
  const now=new Date(snapshot.meta.generatedAt);
  for (const mutate of [
    d=>{delete d.highRiskTrial;},
    d=>{d.highRiskTrial.months[10].claimsDelta+=10;},
    d=>{d.highRiskTrial.months[5].highBandN++;},
    d=>{d.highRiskTrial.observed.rolling120.gatedBrier+=.005;},
    d=>{d.highRiskTrial.groups.rolling120.quiet.twoVotes++;},
    d=>{d.highRiskTrial.paired.lost++;},
  ]) {
    const changed=structuredClone(snapshot);
    mutate(changed);
    assert.throws(()=>validateResearchSnapshot(changed,snapshot,now),/high-risk signal/i);
  }
});

test('segmented calibration checks announcement timing, as-of bins, scoring and paired controls', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  for (const change of [
    d=>{delete d.segmentTrial;},
    d=>{d.segmentTrial.spec.announcements.at(-1).announced='2020-04-01';},
    d=>{d.segmentTrial.months[0].trainingN++;},
    d=>{d.segmentTrial.latest.bands[0].positives++;},
    d=>{d.segmentTrial.earnedCalibration.bands[0].active=!d.segmentTrial.earnedCalibration.bands[0].active;},
    d=>{d.segmentTrial.observed.rolling120.calibratedBrier+=.001;},
    d=>{d.segmentTrial.paired.gained++;},
    d=>{d.segmentTrial.replication.seed=d.segmentTrial.spec.seed;},
  ]) {
    const invalid = structuredClone(snapshot);
    change(invalid);
    assert.throws(()=>validateResearchSnapshot(invalid,snapshot,now),/segment calibration/i);
  }
});

test('probability averaging verifies observed outcomes, raw references, controls and both paired replications', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  for (const mutate of [
    d=>{delete d.averageTrial;},
    d=>{d.averageTrial.observed.rolling120.averageBrier+=.000001;},
    d=>{d.averageTrial.months[0].donors++;},
    d=>{d.averageTrial.policies.scoreOnly.windows.all.ruleQuiet[1]++;},
    d=>{d.averageTrial.paired.lost++;},
    d=>{d.averageTrial.symmetricPaired.delta+=.001;},
    d=>{d.averageTrial.replication.seed=d.averageTrial.spec.seed;},
  ]) {
    const invalid = structuredClone(snapshot);
    mutate(invalid);
    assert.throws(()=>validateResearchSnapshot(invalid,snapshot,now),/average risk/i);
  }
});

test('majority warnings preserve the monthly origins, paired controls and score gates', async () => {
  const {validateResearchSnapshot} = await import('../lib/live-data.ts');
  const now = new Date(snapshot.meta.generatedAt);
  for (const change of [
    d=>{delete d.majorityTrial;},
    d=>{d.majorityTrial.paired.gained++;},
    d=>{d.majorityTrial.replication.seed = d.majorityTrial.spec.seed;},
    d=>{d.majorityTrial.months[0].observedVote = !d.majorityTrial.months[0].observedVote;},
    d=>{d.majorityTrial.months[0].voteExtraCount++;},
    d=>{d.majorityTrial.policies.vote.windows.all.brier[0] += .01;},
    d=>{d.majorityTrial.episodes[0].later++;},
  ]) {
    const invalid = structuredClone(snapshot);
    change(invalid);
    assert.throws(() => validateResearchSnapshot(invalid,snapshot,now), /majority warning/i);
  }
});
