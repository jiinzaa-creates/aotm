/**
 * Guard: claim buttons say where they lead (Batch 758).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('the pinned-quest button no longer promises an on-the-spot claim', () => {
  const source = read('web/src/screens/GameShell.tsx');
  assert.doesNotMatch(source, /'Claim it'/, 'the misleading on-the-spot claim label is gone');
  assert.match(source, /'Open quests to claim'/, 'the honest navigation label is present');
});

test("the What's New feed names the claim fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-claim-button-says-where-it-goes');
  assert.ok(note, 'the claim note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /quests/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-progress-bar-states-its-floor'),
    'the claim note stays ahead of the progress-bar note',
  );
});
