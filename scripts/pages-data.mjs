// Publish a single verified research vintage alongside the GitHub Pages dashboard.
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderDecisionBrief } from '../lib/decision-brief.ts';
import { downloadFiles, staticDownloadPath } from '../lib/download-files.ts';
import { validateResearchSnapshot } from '../lib/live-data.ts';
import { deriveProbabilityAudit, probabilityAuditCsv } from '../lib/probability-audit.ts';

const destination = process.argv[2];
if (!destination) throw new Error('Usage: node scripts/pages-data.mjs <output directory>');

const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.resolve(destination);
const dataDir = path.join(root, 'public', 'data');
const source = await readFile(path.join(dataDir, 'snapshot.json'));
const modelCopy = await readFile(path.join(root, 'data', 'snapshot.json'));
if (!source.equals(modelCopy)) throw new Error('Public and model snapshot vintages differ');
const snapshot = JSON.parse(source);
validateResearchSnapshot(snapshot, snapshot);

await mkdir(path.join(output, 'data'), { recursive: true });
await Promise.all(Object.entries(downloadFiles).map(([key, file]) =>
  copyFile(path.join(dataDir, file.path), path.join(output, staticDownloadPath(key)))
));
await writeFile(path.join(output, staticDownloadPath('snapshot')), source);
await writeFile(path.join(output, staticDownloadPath('probability')),
  probabilityAuditCsv(deriveProbabilityAudit(snapshot)));
const memo = renderDecisionBrief({
  ...snapshot,
  meta: { ...snapshot.meta, refresh: { ...snapshot.meta.refresh, status: 'validated research build' } }
});
await writeFile(path.join(output, 'decision-brief.html'), memo);

// Bound the archive to the deployed commit. Git excludes the private hosting config
// via export-ignore; the portable replacement lets readers build the original app.
execFileSync('git', [
  'archive', '--format=zip', '--prefix=horizon-macro/',
  '--add-virtual-file=horizon-macro/.openai/hosting.json:{"d1":null,"r2":null}',
  '--output', path.join(output, 'horizon-source.zip'), 'HEAD',
], { cwd: root });
console.log('Published ' + (Object.keys(downloadFiles).length + 2) +
  ' research downloads, the decision brief and the source archive for ' + snapshot.meta.generatedAt);
