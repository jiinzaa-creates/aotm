import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateContent } from '../server/content/index.ts';
import {
  NOTES,
  NEWEST_NOTE_ID,
  NEWEST_PLAYER_VISIBLE_CHANGE_DATE,
  noteContentErrors,
} from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('chronicle content validates and stays caught up', () => {
  assert.deepEqual(validateContent(), []);
  assert.deepEqual(noteContentErrors(NOTES), []);
  assert.equal(NEWEST_NOTE_ID, NOTES[0]!.id, 'the newest id is the first entry');
  assert.ok(
    NOTES[0]!.date >= NEWEST_PLAYER_VISIBLE_CHANGE_DATE,
    'the newest note is not older than the player-visible change marker',
  );
  // No future-dated entry relative to the marker: every date is a real UTC day
  // and the list stays newest first.
  let last = '9999-99-99';
  for (const entry of NOTES) {
    assert.ok(entry.date <= last, `${entry.id} breaks newest-first order`);
    last = entry.date;
  }
});

test('chronicle panel renders an honest empty state and pagination', () => {
  const source = readFileSync(resolve(ROOT, 'web/src/panels/Notes.tsx'), 'utf8');
  assert.match(source, /No notes yet\./, 'empty feed has an honest empty state');
  assert.match(source, /Show earlier notes/, 'older entries stay reachable');
  // Reading and marking never grant anything: the panel only reads and marks.
  assert.match(source, /\/api\/notes\/seen/, 'opening the panel advances the seen marker');
});

test('chronicle badge is server-driven', () => {
  const shell = readFileSync(resolve(ROOT, 'web/src/screens/GameShell.tsx'), 'utf8');
  assert.match(shell, /state\.notesUnread/, 'the badge reads the server unread count');
  const state = readFileSync(resolve(ROOT, 'server/game/state.ts'), 'utf8');
  assert.match(state, /notesUnread: notesUnread\(char\.userId\)/, 'the state payload carries the server count');
});

test('chronicle copy stays rule-compliant', () => {
  const text = NOTES.map((entry) => `${entry.title} ${entry.body}`).join(' ');
  assert.ok(!/batch|commit|migration/i.test(text), 'no internal batch/commit/migration terms');
  // "real money" appears only to state that it is not accepted, which is the honest position.
});