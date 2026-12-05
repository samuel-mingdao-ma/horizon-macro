import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {researchModule} from './vite/compact-research.mjs';

test('the compact dashboard restores every field of the scheduled snapshot', async () => {
  const original=await readFile(new URL('../data/snapshot.json',import.meta.url),'utf8');
  const source=researchModule(JSON.parse(original));
  const bundled=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  assert.equal(JSON.stringify(bundled.default),JSON.stringify(JSON.parse(original)));
  assert.ok(source.length<original.length);
});
