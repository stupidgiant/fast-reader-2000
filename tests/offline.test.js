import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const walk = dir => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });

test('every file the app needs is in the offline cache list', () => {
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  const listed = new Set([...sw.matchAll(/'\.\/([^']*)'/g)].map(m => m[1]));
  const needed = [...walk(join(root, 'src')), ...walk(join(root, 'icons')), ...walk(join(root, 'vendor')).filter(f => !/LICENSE/i.test(f))]
    .map(f => relative(root, f).split('\\').join('/'));
  for (const f of ['index.html', 'styles.css', 'manifest.webmanifest', ...needed]) assert.ok(listed.has(f), `${f} missing from sw.js FILES`);
});

test('app version and offline cache version match', () => {
  const sw = readFileSync(join(root, 'sw.js'), 'utf8').match(/stillword-([\d.]+)/)[1];
  const app = readFileSync(join(root, 'src/main.js'), 'utf8').match(/VERSION = '([\d.]+)'/)[1];
  assert.equal(sw, app, 'bump both together so devices pick up updates');
});
