/**
 * Guard: used means consumed (Batch 760).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('a cure-only draught is disabled in the bag out of combat', () => {
  const source = read('web/src/panels/Inventory.tsx');
  assert.match(
    source,
    /: cure\n      \? 0\n      : xpGain/,
    'a cure-only item reports zero useful units, matching the server refusal',
  );
});

test('level-gated draughts are refused in combat and the arena', () => {
  const combat = read('server/game/combat.ts');
  const arena = read('server/game/arena.ts');
  assert.match(combat, /char\.level < item\.minLevel/, 'combat refuses a low-level draught');
  assert.match(arena, /actor\.level < item\.minLevel/, 'the arena refuses a low-level draught');
});

test("the What's New feed names the use fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-used-means-consumed');
  assert.ok(note, 'the use note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /disabled|refused/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-equipped-means-worn'),
    'the use note stays ahead of the equipped note',
  );
});
