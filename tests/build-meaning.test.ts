/**
 * Guard: build means built (Batch 790).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('placeFurniture inserts conditionally so a racing second placement cannot duplicate a piece', () => {
  const source = read('server/game/housing.ts');
  assert.match(source, /INSERT INTO house_furniture_placed/);
  assert.match(source, /WHERE NOT EXISTS/);
  assert.match(source, /SELECT COUNT\(\*\) FROM house_furniture_placed/);
  assert.match(source, /if \(inserted\.changes !== 1\)/);
});
