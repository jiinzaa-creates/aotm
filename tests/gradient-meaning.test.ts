/**
 * Guard: gradient direction means one thing everywhere.
 *
 * Batch 666. Companion swatches use the same diagonal gradient direction as
 * the other colour-switch sigils, so a companion no longer reads as a
 * different kind of piece.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('companion swatches share the sigil gradient direction', () => {
  const source = read('web/src/components/CompanionChip.tsx');
  assert.match(source, /linear-gradient\(135deg, \$\{palette\[0\]\}, \$\{palette\[1\]\}\)/, 'companion swatch uses the shared 135deg diagonal');
  assert.doesNotMatch(source, /linear-gradient\(145deg/, 'no 145deg outlier remains');
});

test("the What's New feed names the gradient fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-gradient-points-the-same-way');
  assert.ok(note, 'the gradient note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /same diagonal gradient direction/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-blur-means-one-thing'),
    'the gradient note stays ahead of the blur note',
  );
});
