/**
 * Guard: mark scales with stacks (Batch 840).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('mark scales by stacks in formulas', () => {
  const source = read('server/game/formulas.ts');
  assert.match(source, /mods\.damageTakenMult \+= \(s\.power \?\? 0\.15\) \* \(s\.stacks \?\? 1\)/);
});