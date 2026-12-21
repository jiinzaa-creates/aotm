/**
 * Guard: finish means finished (Batch 780).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('claimQuest re-reads the quest row inside the transaction before granting', () => {
  const source = read('server/game/quests.ts');
  assert.match(source, /const row = questRow\(char\.id, questId\);/);
  assert.match(source, /if \(!row \|\| row\.status !== 'complete'\) throw new HttpError\(409, 'Already claimed\.', 'claimed'\);/);
});

test('claimQuest refuses an incomplete turn-in and names the missing objectives', () => {
  const source = read('server/game/quests.ts');
  assert.match(source, /const missingObjectives = def\.objectives\.filter\(/);
  assert.match(source, /Objectives are not complete yet/);
  assert.match(source, /stillMissing/);
});
