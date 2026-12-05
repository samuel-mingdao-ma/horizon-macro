import snapshot from '../../../data/snapshot.json';
import { getMacroSnapshot, uncachedResearchUrl } from '../../../lib/live-data';
import { deriveProbabilityAudit, probabilityAuditCsv } from '../../../lib/probability-audit';

const files = {
  panel: {path:'panel.csv',type:'text/csv; charset=utf-8'},
  predictions: {path:'predictions.csv',type:'text/csv; charset=utf-8'},
  audit: {path:'alarm-audit.csv',type:'text/csv; charset=utf-8'},
  permittaper: {path:'permit-taper.csv',type:'text/csv; charset=utf-8'},
  permittaperdraws: {path:'permit-taper-draws.csv',type:'text/csv; charset=utf-8'},
  spellwalk: {path:'spell-walk.csv',type:'text/csv; charset=utf-8'},
  spellwalkfolds: {path:'spell-walk-folds.csv',type:'text/csv; charset=utf-8'},
  spellwalkdraws: {path:'spell-walk-draws.csv',type:'text/csv; charset=utf-8'},
  riskramp: {path:'risk-ramp.csv',type:'text/csv; charset=utf-8'},
  riskrampdraws: {path:'risk-ramp-draws.csv',type:'text/csv; charset=utf-8'},
  onedonor: {path:'one-donor.csv',type:'text/csv; charset=utf-8'},
  onedonordraws: {path:'one-donor-draws.csv',type:'text/csv; charset=utf-8'},
  percentilehealth: {path:'percentile-health.csv',type:'text/csv; charset=utf-8'},
  percentilehealthdraws: {path:'percentile-health-draws.csv',type:'text/csv; charset=utf-8'},
  subthresholdhealth: {path:'subthreshold-health.csv',type:'text/csv; charset=utf-8'},
  subthresholdhealthdraws: {path:'subthreshold-health-draws.csv',type:'text/csv; charset=utf-8'},
  multidonorhealth: {path:'multi-donor-health.csv',type:'text/csv; charset=utf-8'},
  multidonorhealthdraws: {path:'multi-donor-health-draws.csv',type:'text/csv; charset=utf-8'},
  breadthtie: {path:'breadth-tie.csv',type:'text/csv; charset=utf-8'},
  breadthtiedraws: {path:'breadth-tie-draws.csv',type:'text/csv; charset=utf-8'},
  mildtaper: {path:'mild-taper.csv',type:'text/csv; charset=utf-8'},
  mildtaperdraws: {path:'mild-taper-draws.csv',type:'text/csv; charset=utf-8'},
  lowriskmild: {path:'low-risk-mild.csv',type:'text/csv; charset=utf-8'},
  lowriskmilddraws: {path:'low-risk-mild-draws.csv',type:'text/csv; charset=utf-8'},
  mildhealth: {path:'mild-health.csv',type:'text/csv; charset=utf-8'},
  mildhealthdraws: {path:'mild-health-draws.csv',type:'text/csv; charset=utf-8'},
  onesidehealth: {path:'one-side-health.csv',type:'text/csv; charset=utf-8'},
  onesidehealthdraws: {path:'one-side-health-draws.csv',type:'text/csv; charset=utf-8'},
  proxyhealth: {path:'proxy-health.csv',type:'text/csv; charset=utf-8'},
  proxyhealthdraws: {path:'proxy-health-draws.csv',type:'text/csv; charset=utf-8'},
  cycleholdout: {path:'cycle-holdout.csv',type:'text/csv; charset=utf-8'},
  cycleholdoutfolds: {path:'cycle-holdout-folds.csv',type:'text/csv; charset=utf-8'},
  cycleholdoutdraws: {path:'cycle-holdout-draws.csv',type:'text/csv; charset=utf-8'},
  multispell: {path:'multi-spell.csv',type:'text/csv; charset=utf-8'},
  multispellfolds: {path:'multi-spell-folds.csv',type:'text/csv; charset=utf-8'},
  multispelldraws: {path:'multi-spell-draws.csv',type:'text/csv; charset=utf-8'},
  bandconfirm: {path:'band-confirmation.csv',type:'text/csv; charset=utf-8'},
  bandconfirmdraws: {path:'band-confirmation-draws.csv',type:'text/csv; charset=utf-8'},
  health: {path:'healthy-discount.csv',type:'text/csv; charset=utf-8'},
  healthdraws: {path:'healthy-discount-draws.csv',type:'text/csv; charset=utf-8'},
  discount: {path:'high-risk-discount.csv',type:'text/csv; charset=utf-8'},
  discountdraws: {path:'high-risk-discount-draws.csv',type:'text/csv; charset=utf-8'},
  highrisk: {path:'high-risk-signals.csv',type:'text/csv; charset=utf-8'},
  highriskdraws: {path:'high-risk-draws.csv',type:'text/csv; charset=utf-8'},
  segmentcal: {path:'segment-calibration.csv',type:'text/csv; charset=utf-8'},
  segmentdraws: {path:'segment-draws.csv',type:'text/csv; charset=utf-8'},
  averagerisk: {path:'average-risk.csv',type:'text/csv; charset=utf-8'},
  averagedraws: {path:'average-draws.csv',type:'text/csv; charset=utf-8'},
  majority: {path:'majority-warning.csv',type:'text/csv; charset=utf-8'},
  majoritydraws: {path:'majority-draws.csv',type:'text/csv; charset=utf-8'},
  pathsimulation: {path:'path-simulation.csv',type:'text/csv; charset=utf-8'},
  jointstress: {path:'joint-stress.csv',type:'text/csv; charset=utf-8'},
  stability: {path:'curve-stability.csv',type:'text/csv; charset=utf-8'},
  stabilityreceipts: {path:'curve-stability-receipts.jsonl',type:'application/x-ndjson; charset=utf-8'},
  curvelegs: {path:'curve-legs.csv',type:'text/csv; charset=utf-8'},
  curvelegsreceipts: {path:'curve-legs-receipts.jsonl',type:'application/x-ndjson; charset=utf-8'},
  confirmation: {path:'signal-confirmation.csv',type:'text/csv; charset=utf-8'},
  confirmationreceipts: {path:'confirmation-receipts.jsonl',type:'application/x-ndjson; charset=utf-8'},
  momentum: {path:'risk-momentum.csv',type:'text/csv; charset=utf-8'},
  momentumreceipts: {path:'momentum-receipts.jsonl',type:'application/x-ndjson; charset=utf-8'},
  expansion: {path:'expansion-onset.csv',type:'text/csv; charset=utf-8'},
  expansionreceipts: {path:'expansion-receipts.jsonl',type:'application/x-ndjson; charset=utf-8'},
  creditdynamics: {path:'credit-dynamics.csv',type:'text/csv; charset=utf-8'},
  creditreceipts: {path:'credit-receipts.jsonl',type:'application/x-ndjson; charset=utf-8'},
  weights: {path:'adaptive-weights.csv',type:'text/csv; charset=utf-8'},
  weightreceipts: {path:'weight-receipts.jsonl',type:'application/x-ndjson; charset=utf-8'},
  leading: {path:'leading-indicators.csv',type:'text/csv; charset=utf-8'},
  leadingreceipts: {path:'leading-receipts.jsonl',type:'application/x-ndjson; charset=utf-8'},
  regimes: {path:'regime-prior.csv',type:'text/csv; charset=utf-8'},
  regimereceipts: {path:'regime-receipts.jsonl',type:'application/x-ndjson; charset=utf-8'},
  ratepath: {path:'rate-path.csv',type:'text/csv; charset=utf-8'},
  ratepathreceipts: {path:'rate-path-receipts.jsonl',type:'application/x-ndjson; charset=utf-8'},
  ledger: {path:'forecast-ledger.jsonl',type:'application/x-ndjson; charset=utf-8'},
} as const;

export async function GET(request: Request) {
  const file = new URL(request.url).searchParams.get('file') ?? 'snapshot';
  if (file === 'probability') {
    const data = await getMacroSnapshot(snapshot);
    const audit = deriveProbabilityAudit(data);
    return new Response(probabilityAuditCsv(audit), {headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="horizon-probability-audit.csv"',
      'Cache-Control': 'no-store',
    }});
  }
  if (file === 'snapshot') {
    const data = await getMacroSnapshot(snapshot);
    return new Response(JSON.stringify(data, null, 2), {headers:{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="horizon-snapshot.json"','Cache-Control':'no-store'}});
  }
  if (Object.prototype.hasOwnProperty.call(files,file)) {
    const entry=files[file as keyof typeof files];
    try {
      const url=`https://raw.githubusercontent.com/samuel-mingdao-ma/horizon-macro/main/public/data/${entry.path}`;
      const response=await fetch(uncachedResearchUrl(url),{signal:AbortSignal.timeout(5000),cache:'no-store'});
      const body=await response.text();
      const valid=entry.path.endsWith('.jsonl') ? body.trim().split('\n').every(line=>{try{return typeof JSON.parse(line).hash==='string';}catch{return false;}}) : /^(date|issueDate|issue_date),/.test(body)&&body.includes('\n');
      if(response.ok&&body.trim()&&valid) return new Response(body,{headers:{'Content-Type':entry.type,'Content-Disposition':`attachment; filename="horizon-${entry.path}"`,'Cache-Control':'public, max-age=3600','X-Research-Source':'scheduled-github-research'}});
    }catch{/* Bundled, dated downloads remain available if the remote source fails. */}
    return Response.redirect(new URL(`/data/${entry.path}`,request.url),303);
  }
  return Response.json({error:`Choose one of: snapshot, probability, ${Object.keys(files).join(', ')}.`},{status:400});
}
