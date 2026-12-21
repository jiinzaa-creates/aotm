/**
 * Guard: accept means accepted (Batch 779).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('acceptQuest refuses a racing second accept instead of a raw error', () => {
  const source = read('server/game/quests.ts');
  assert.match(source, /AND status = \?/);
  assert.match(source, /updated\.changes !== 1\) throw new HttpError\(409, 'Quest already taken\.', 'quest_taken'\)/);
  assert.match(source, /UNIQUE constraint failed/);
});

test('acceptTrade refuses when either side is in a fight', () => {
  const source = read('server/game/trade.ts');
  assert.match(source, /export function acceptTrade/);
  assert.match(source, /if \(inCombat\(char\.id\) \|\| inCombat\(otherId\)\) unavailable\(\);/);
});

test('acceptTrade records the decision only once', () => {
  const source = read('server/game/trade.ts');
  assert.match(source, /if \(updated\.changes !== 1\) throw new HttpError\(409, 'That trade was already answered\.', 'trade_answered'\);/);
});
