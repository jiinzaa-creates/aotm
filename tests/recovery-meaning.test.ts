/**
 * Guard: recovery means recovery (Batch 771).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('rest refuses to run mid-fight', () => {
  const source = read('server/game/world.ts');
  assert.ok(source.includes("SELECT id FROM encounters WHERE char_id = ?"), 'rest checks for an active encounter');
  assert.ok(source.includes("throw new HttpError(409, 'Finish the fight before resting.', 'in_encounter')"), 'rest refuses mid-fight');
});

test('arena recovery abilities scale by maximum health', () => {
  const source = read('server/game/arena.ts');
  assert.ok(
    source.includes('Math.min(actor.maxHp - actor.hp, Math.round(actor.maxHp * ability.heal * (1 + actor.spellPower / 100)))'),
    'arena ability heal uses a share of maximum health',
  );
});

test("the What's New feed names the recovery fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-recovery-means-recovery');
  assert.ok(note, 'the recovery note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /heal|rest/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
});
