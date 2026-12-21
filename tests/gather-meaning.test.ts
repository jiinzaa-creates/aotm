/**
 * Guard: gather means gathered (Batch 781).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('gather consumes stamina conditionally so a racing second request cannot grant twice', () => {
  const source = read('server/game/world.ts');
  assert.match(source, /UPDATE characters SET stamina = stamina - 6 WHERE id = \? AND stamina >= 6/);
  assert.match(source, /if \(consumed\.changes !== 1\) throw new HttpError\(400, 'Not enough stamina to gather\.', 'no_stamina'\)/);
});

test('gather re-reads the character inside the transaction after consuming stamina', () => {
  const source = read('server/game/world.ts');
  assert.match(source, /const consumed = run\('UPDATE characters SET stamina = stamina - 6 WHERE id = \? AND stamina >= 6', charId\);/);
  assert.match(source, /const char = loadCharacterOrThrow\(charId\);/);
});
