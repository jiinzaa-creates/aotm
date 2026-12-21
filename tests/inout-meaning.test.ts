/**
 * Guard: in and out means in and out (Batch 773).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('boss challenges refuse to start mid-fight', () => {
  const source = read('server/game/combat.ts');
  assert.ok(source.includes("throw new HttpError(409, 'Finish the fight before challenging the boss.', 'in_encounter')"), 'boss challenge refuses mid-fight');
});

test('raid entry refuses anyone already in a fight', () => {
  const source = read('server/game/raids.ts');
  assert.ok(source.includes("if (one<{ id: string }>('SELECT id FROM encounters WHERE char_id = ?', member.id))"), 'raid entry checks members for active fights');
});

test("the What's New feed names the in-and-out fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-recovery-means-recovery');
  assert.ok(note, 'the recovery note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /boss/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
});
