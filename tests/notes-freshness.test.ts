/**
 * Guard: the What's New feed must stay caught up with player-visible changes.
 *
 * Mechanical checks the codebase can make without false positives:
 *   * every id is unique, slugged and within the id cap;
 *   * entries are newest-first by UTC day;
 *   * titles, bodies and tag lists stay within their caps;
 *   * the newest entry is at least as new as the checked-in marker below, which
 *     is bumped in the same commit as any player-visible change.
 *
 * The marker is the strongest check available without enumerating batches in
 * code: a batch that ships a player-visible change must bump it to that day and
 * add a note dated on or after it, otherwise this test fails.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTES,
  NEWEST_PLAYER_VISIBLE_CHANGE_DATE,
  NOTE_ID_LIMIT,
  NOTE_TITLE_LIMIT,
  NOTE_BODY_LIMIT,
  NOTE_TAGS_LIMIT,
  noteContentErrors,
} from '../server/content/notes.ts';

test('notes feed stays caught up, unique, ordered and within limits', () => {
  assert.deepEqual(noteContentErrors(), []);

  const ids = NOTES.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length, 'every note id is unique');

  let lastDate = '9999-99-99';
  for (const entry of NOTES) {
    assert.ok(entry.date <= lastDate, `${entry.id} is not newest first`);
    lastDate = entry.date;
    assert.ok(entry.id.length <= NOTE_ID_LIMIT, `${entry.id} id exceeds cap`);
    assert.ok(entry.title.trim().length > 0 && entry.title.length <= NOTE_TITLE_LIMIT, `${entry.id} title out of range`);
    assert.ok(entry.body.trim().length > 0 && entry.body.length <= NOTE_BODY_LIMIT, `${entry.id} body out of range`);
    if (entry.tags) assert.ok(entry.tags.length <= NOTE_TAGS_LIMIT, `${entry.id} too many tags`);
  }

  assert.ok(
    NOTES[0]!.date >= NEWEST_PLAYER_VISIBLE_CHANGE_DATE,
    `newest note ${NOTES[0]!.date} is older than the player-visible change marker ${NEWEST_PLAYER_VISIBLE_CHANGE_DATE}`,
  );
});
