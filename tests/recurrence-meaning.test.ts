/**
 * Guard: the same visual unit means the same kind of thing everywhere (Batch 669).
 *
 * The side dot recurs on two tabs. It used to wear one colour for two different
 * facts (world activity vs. unread chat), so the two now wear different colours.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('the world-tab activity dot is visually distinct from the chat unread dot', () => {
  const shell = read('web/src/screens/GameShell.tsx');
  assert.match(shell, /className="side-dot side-dot-activity"/, 'world tab uses the activity variant');
  const css = read('web/src/styles.css');
  assert.match(css, /\.side-dot\.side-dot-activity\s*\{/, 'the activity variant is styled');
  assert.match(css, /\.side-dot\.side-dot-activity\s*\{[^}]*background:\s*var\(--gold\)/, 'activity dot is gold');
});

test("the What's New feed names the recurrence fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-same-dot-means-same-thing');
  assert.ok(note, 'the recurrence note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /gold/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-on-top-means-something'),
    'the recurrence note stays ahead of the layering note',
  );
});
