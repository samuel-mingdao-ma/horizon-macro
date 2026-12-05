import {build} from 'vite';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const repo = resolve(root, '../..');
const output = resolve(process.argv[2] || 'dist/pages');
const shared = {
  configFile: false,
  root,
  base: './',
  publicDir: false,
  css: {postcss: repo},
  resolve: {alias: {'horizon-pages/jsx-runtime': join(root, 'jsx-runtime.mjs')}},
  oxc: {jsx: {runtime: 'automatic', importSource: 'horizon-pages'}},
};

await build({...shared, build: {outDir: output, emptyOutDir: false}});
const temp = await mkdtemp(join(repo, 'node_modules/.horizon-pages-'));
try {
  await build({...shared, build: {
    ssr: join(root, 'render.tsx'),
    outDir: temp,
    rolldownOptions: {output: {entryFileNames: 'render.mjs'}},
  }});
  const {renderDashboard} = await import(pathToFileURL(join(temp, 'render.mjs')));
  const snapshot = JSON.parse(await readFile(join(repo, 'public/data/snapshot.json'), 'utf8'));
  const vintage = snapshot.meta.generatedAt;
  if (!/^\d{4}-\d{2}-\d{2}T[0-9:.+Z-]+$/.test(vintage)) throw new Error('Invalid snapshot date');
  const file = join(output, 'index.html');
  const html = await readFile(file, 'utf8');
  await writeFile(file, html
    .replace('id="horizon"', 'id="horizon" data-vintage="' + vintage + '"')
    .replace('<!--dashboard-->', () => renderDashboard(snapshot)));
} finally {
  await rm(temp, {recursive: true, force: true});
}
