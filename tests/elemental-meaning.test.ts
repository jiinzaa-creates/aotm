/**
 * Guard: DoT respects elemental resistance/weakness (Batch 848).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('tickDots accepts weak/resist and applies elementMultiplier', () => {
  const source = read('server/game/combat.ts');
  assert.match(source, /function tickDots\(list: TimedStatus\[\], logs: LogEntry\[\], who: string, weak: Element\[\] = \[\], resist: Element\[\] = \[\]\)/);
  assert.match(source, /Math\.round\(base \* elementMultiplier\(s\.element, weak, resist\)\)/);
});

test('enemy DoT passes enemy weak/resist to tickDots', () => {
  const source = read('server/game/combat.ts');
  assert.match(source, /tickDots\(state\.enemy\.statuses as TimedStatus\[\], logs, state\.enemy\.name, state\.enemy\.weak, state\.enemy\.resist\)/);
});