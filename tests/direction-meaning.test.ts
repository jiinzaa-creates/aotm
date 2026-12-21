/**
 * Guard: forward means the same thing everywhere (Batch 673).
 *
 * The delete confirmation used to put the destructive button on the opposite side
 * from every other confirmation in the game. It now matches the house convention.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('the delete confirmation puts the destructive button first, like other confirmations', () => {
  const source = read('web/src/screens/CharacterGate.tsx');
  const block = source.match(/<div className="modal-actions">[\s\S]*?<\/div>/);
  assert.ok(block, 'a modal-actions block exists');
  const dangerIndex = block![0].indexOf('btn danger');
  const ghostIndex = block![0].indexOf('btn ghost');
  assert.ok(dangerIndex >= 0 && ghostIndex >= 0, 'both buttons present');
  assert.ok(dangerIndex < ghostIndex, 'destructive button comes before the cancel button');
});

test("the What's New feed names the direction fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-advance-stays-on-the-same-side');
  assert.ok(note, 'the direction note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /same side/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-same-dot-means-same-thing'),
    'the direction note stays ahead of the recurrence note',
  );
});
