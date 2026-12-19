import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('Modal closes on browser Back and removes its history entry on close', () => {
  const ui = source('web/src/ui.tsx');
  assert.match(ui, /window\.history\.pushState\(\{ aotmModal: true \}/);
  assert.match(ui, /window\.addEventListener\('popstate', onPop\)/);
  assert.match(ui, /window\.history\.back\(\)/);
  assert.match(ui, /pushedRef/);
});

test('LegalOverlay closes on browser Back and removes its history entry on close', () => {
  const legal = source('web/src/panels/Legal.tsx');
  assert.match(legal, /window\.history\.pushState\(\{ aotmLegal: true \}/);
  assert.match(legal, /window\.addEventListener\('popstate', onPop\)/);
  assert.match(legal, /window\.history\.back\(\)/);
});