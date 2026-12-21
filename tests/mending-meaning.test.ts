/**
 * Guard: regeneration scales with stacks and does not revive (Batch 825).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('regen scales by stacks in formulas', () => {
  const source = read('server/game/formulas.ts');
  assert.match(source, /mods\.regen \+= \(s\.power \?\? 20\) \* \(s\.stacks \?\? 1\)/);
});

test('regen tick scales by stacks in combat', () => {
  const source = read('server/game/combat.ts');
  assert.match(source, /const amount = Math\.round\(\(s\.power \?\? 20\) \* \(s\.stacks \?\? 1\)\)/);
});

test('regen does not apply when the fighter is already down', () => {
  const source = read('server/game/combat.ts');
  assert.match(source, /if \(regen > 0 && char\.hp > 0\)/);
});

test('a lethal enemy blow is not revived by later ticks', () => {
  const source = read('server/game/combat.ts');
  assert.match(source, /if \(char\.hp <= 0 && outcome === 'ongoing'\)/);
});