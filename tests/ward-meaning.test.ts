/**
 * Guard: a ward absorbs damage (Batch 821).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('shield status absorbs damage up to its power and is consumed', () => {
  const source = read('server/game/combat.ts');
  assert.match(source, /function absorbWithShield/);
  assert.match(source, /s\.id === 'shield'/);
  assert.match(source, /const absorbed = Math\.min\(pool, remaining\)/);
  assert.match(source, /statuses\.splice\(i, 1\)/);
});

test('incoming and outgoing damage both route through absorbWithShield', () => {
  const source = read('server/game/combat.ts');
  const count = (source.match(/absorbWithShield/g) ?? []).length;
  assert.ok(count >= 7, `expected at least 7 absorbWithShield calls, got ${count}`);
});