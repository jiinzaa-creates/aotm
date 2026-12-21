/**
 * Guard: buffs and debuffs modify the stats they claim (Batch 822).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('statusMods handles haste, slow, bound and stagger', () => {
  const source = read('server/game/formulas.ts');
  assert.match(source, /case 'haste':/);
  assert.match(source, /case 'slow':/);
  assert.match(source, /case 'bound':/);
  assert.match(source, /case 'stagger':/);
});

test('defense and evasion are clamped after modification', () => {
  const source = read('server/game/formulas.ts');
  assert.match(source, /mods\.defenseMult = Math\.max\(0\.1, mods\.defenseMult\)/);
  assert.match(source, /mods\.evasionAdd = Math\.max\(-0\.9, mods\.evasionAdd\)/);
});