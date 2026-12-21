/**
 * Guard: progress bars state their floor (Batch 713).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('the Bar component declares aria-valuemin', () => {
  const source = read('web/src/ui.tsx');
  assert.match(source, /role="progressbar"[\s\S]*?aria-valuemin=\{0\}/, 'aria-valuemin is present');
});

test("the What's New feed names the chart fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-progress-bar-states-its-floor');
  assert.ok(note, 'the chart note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /minimum/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-focus-stays-visible-in-key-help'),
    'the chart note stays ahead of the focus note',
  );
});
