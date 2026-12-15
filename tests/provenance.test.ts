import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(relative(ROOT, full).replace(/\\/g, '/'));
  }
  return out;
}

test('every shipped public asset has a provenance entry', () => {
  const register = JSON.parse(readFileSync(join(ROOT, 'docs/ASSET-PROVENANCE.json'), 'utf8')) as {
    path: string;
    source: string;
  }[];
  const assets = walk(join(ROOT, 'web/public')).filter((file) =>
    /\.(png|jpe?g|svg|webp|gif|woff2?|ttf|otf|mp3|wav|ogg)$/i.test(file),
  );
  const byPath = new Map(register.map((entry) => [entry.path, entry.source]));
  for (const asset of assets) {
    assert.ok(byPath.has(asset), `missing provenance entry for ${asset}`);
    assert.ok((byPath.get(asset) ?? '').trim().length > 0, `empty source for ${asset}`);
    assert.notEqual(byPath.get(asset), 'unknown - flagged', `unresolved provenance for ${asset}`);
  }
  for (const entry of register) {
    assert.ok(assets.includes(entry.path), `register lists a file that does not exist: ${entry.path}`);
  }
});

test('NOTICE records the runtime and build dependencies', () => {
  const notice = readFileSync(join(ROOT, 'NOTICE'), 'utf8');
  for (const name of ['pg', 'react', 'react-dom', 'ws', 'vite', 'typescript', 'eslint']) {
    assert.match(notice, new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `NOTICE must name ${name}`);
  }
  assert.match(notice, /MIT/);
  assert.match(notice, /Apache-2\.0/);
});