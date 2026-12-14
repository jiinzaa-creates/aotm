/**
 * Patch notes.
 *
 * The promises under test:
 *   * the feed itself is honest: unique slug ids, real UTC dates, capped title
 *     and body, newest first — a broken entry fails validation like any content;
 *   * the unread count comes from the account's seen marker on the server, and
 *     marking it advances to the newest entry and stops at the newest;
 *   * an unknown entry id is refused before a write, an older id never moves the
 *     marker backwards, a repeat is idempotent and another account is untouched;
 *   * reading and marking grant nothing: gold, items, experience, achievements
 *     and streaks are identical before and after;
 *   * a feed longer than one page returns the latest 20 and a working route to
 *     the older entries, newest first throughout.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { HttpError } from '../server/http.ts';
import {
  NOTES,
  NEWEST_NOTE_ID,
  noteContentErrors,
  type NoteEntry,
} from '../server/content/notes.ts';
import { markNotesSeen, notesFor, notesUnread, seedNotesSeen } from '../server/game/notes.ts';
import { createUser } from '../server/auth.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedAccount(): { userId: string; charId: string } {
  seq += 1;
  const userId = `u-notes-${RUN}-${seq}`;
  const charId = `c-notes-${RUN}-${seq}`;
  const name = `Notes${RUN}${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', 250, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  return { userId, charId };
}

function markerOf(userId: string): string | null {
  return (
    one<{ seen_entry_id: string | null }>('SELECT seen_entry_id FROM account_notes_seen WHERE user_id = ?', userId)
      ?.seen_entry_id ?? null
  );
}

test('the real feed is valid and every entry has an id, a day and a title', () => {
  assert.deepEqual(noteContentErrors(), []);
  assert.ok(NOTES.length > 20, 'the shipped feed is long enough to paginate');
  assert.equal(NEWEST_NOTE_ID, NOTES[0]!.id);
  for (const entry of NOTES) {
    assert.ok(entry.title.length <= 60, `${entry.id} title fits the cap`);
    assert.ok(entry.body.length <= 600, `${entry.id} body fits the cap`);
  }
  assert.ok(!/batch|commit|migration/i.test(NOTES.map((entry) => `${entry.title} ${entry.body}`).join(' ')));
});

test('broken notes content fails validation instead of shipping silently', () => {
  const base: NoteEntry[] = [
    { id: '2026-01-two', date: '2026-01-02', title: 'Two', body: 'Body.' },
    { id: '2026-01-one', date: '2026-01-01', title: 'One', body: 'Body.' },
  ];
  const errorsOf = (entries: NoteEntry[]): string => noteContentErrors(entries).join('\n');

  assert.deepEqual(noteContentErrors(base), [], 'two ordered entries are valid');

  const duplicate = [...base, { ...base[1]! }];
  assert.match(errorsOf(duplicate), /used twice/);

  const badDate = [base[0]!, { ...base[1]!, date: '2026-02-30' }];
  assert.match(errorsOf(badDate), /invalid UTC date/);

  const badFormat = [base[0]!, { ...base[1]!, date: '01/01/2026' }];
  assert.match(errorsOf(badFormat), /invalid UTC date/);

  const longTitle = [base[0]!, { ...base[1]!, title: 'x'.repeat(61) }];
  assert.match(errorsOf(longTitle), /title of 1 to 60 characters/);

  const longBody = [base[0]!, { ...base[1]!, body: 'x'.repeat(601) }];
  assert.match(errorsOf(longBody), /body of 1 to 600 characters/);

  const outOfOrder = [base[1]!, base[0]!];
  assert.match(errorsOf(outOfOrder), /must be newest first/);

  const badId = [base[0]!, { ...base[1]!, id: 'Not A Slug' }];
  assert.match(errorsOf(badId), /lowercase slug/);
});

test('unread math follows the seen marker and marking reaches zero', () => {
  const { userId } = seedAccount();
  // A fresh raw account has no marker row: everything is new.
  assert.equal(markerOf(userId), null);
  assert.equal(notesUnread(userId), NOTES.length);
  assert.equal(notesFor(userId).notes[0]!.isNew, true);

  // An account seeded at the newest entry has nothing to read.
  const fresh = createUser(`Seeded${RUN}`, 'multiverse-123', NOW);
  assert.equal(markerOf(fresh.id), NEWEST_NOTE_ID);
  assert.equal(notesUnread(fresh.id), 0);

  // A marker at the fourth entry leaves exactly three newer entries.
  seedNotesSeen(userId, NOTES[3]!.id);
  assert.equal(notesUnread(userId), 3);
  const page = notesFor(userId);
  assert.equal(page.notes[0]!.isNew, true);
  assert.equal(page.notes[2]!.isNew, true);
  assert.equal(page.notes[3]!.isNew, false);

  const marked = markNotesSeen(userId, NOTES[0]!.id);
  assert.equal(marked.unread, 0);
  assert.equal(marked.seenEntryId, NEWEST_NOTE_ID);
  assert.ok(marked.notes.every((note) => !note.isNew));
});

test('marking refuses an unknown entry, never moves backwards, and is idempotent', () => {
  const { userId } = seedAccount();
  seedNotesSeen(userId, NOTES[2]!.id);
  const other = seedAccount();

  assert.throws(
    () => markNotesSeen(userId, 'not-a-note'),
    (err: unknown) => err instanceof HttpError && err.status === 400,
  );
  assert.equal(markerOf(userId), NOTES[2]!.id, 'the refused id wrote nothing');

  const older = markNotesSeen(userId, NOTES[9]!.id);
  assert.equal(older.updated, 0);
  assert.equal(older.seenEntryId, NOTES[2]!.id, 'an older entry never moves the marker backwards');

  const forward = markNotesSeen(userId, NOTES[0]!.id);
  assert.equal(forward.seenEntryId, NOTES[0]!.id);
  const repeat = markNotesSeen(userId, NOTES[0]!.id);
  assert.equal(repeat.updated, 0);
  assert.equal(repeat.seenEntryId, NOTES[0]!.id, 'a repeat is the same answer');

  assert.equal(markerOf(other.userId), null, 'another account is untouched');
  assert.equal(notesUnread(other.userId), NOTES.length);
});

test('reading and marking the notes grant nothing', () => {
  const { userId, charId } = seedAccount();
  const snapshot = () => ({
    char: one<{ gold: number; xp: number; level: number; titles_json: string; profession_json: string }>(
      'SELECT gold, xp, level, titles_json, profession_json FROM characters WHERE id = ?',
      charId,
    ),
    items: one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE char_id = ?', charId)?.n ?? 0,
    achievements: one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM character_achievements WHERE character_id = ?',
      charId,
    )?.n,
    daily: one<{ n: number }>('SELECT COUNT(*) AS n FROM character_daily WHERE character_id = ?', charId)?.n,
    ledger: one<{ n: number }>('SELECT COUNT(*) AS n FROM player_transactions WHERE char_id = ?', charId)?.n,
  });

  const before = snapshot();
  notesFor(userId);
  markNotesSeen(userId, NOTES[4]!.id);
  notesFor(userId);
  markNotesSeen(userId, NOTES[0]!.id);
  const after = snapshot();
  assert.deepEqual(after, before, 'no gold, item, experience or streak moved');
  assert.equal(loadCharacterOrThrow(charId).gold, 250);
  assert.equal(markerOf(userId), NOTES[0]!.id);
});

test('a feed longer than one page returns the latest 20 and a working earlier page', () => {
  const entries: NoteEntry[] = Array.from({ length: 25 }, (_, index) => {
    const day = String(25 - index).padStart(2, '0');
    return {
      id: `2026-01-day-${day}`,
      date: `2026-01-${day}`,
      title: `Day ${day}`,
      body: `What happened on day ${day}.`,
    };
  });
  assert.deepEqual(noteContentErrors(entries), []);

  const { userId } = seedAccount();
  const first = notesFor(userId, { entries });
  assert.equal(first.notes.length, 20);
  assert.equal(first.total, 25);
  assert.equal(first.notes[0]!.id, '2026-01-day-25');
  assert.equal(first.hasEarlier, true);
  assert.equal(first.nextBefore, first.notes[19]!.id);

  const second = notesFor(userId, { entries, before: first.nextBefore });
  assert.equal(second.notes.length, 5);
  assert.equal(second.notes[0]!.id, '2026-01-day-05');
  assert.equal(second.notes[4]!.id, '2026-01-day-01');
  assert.equal(second.hasEarlier, false);
  assert.equal(second.nextBefore, null);

  // Newest first across both pages, with no repeat.
  const allIds = [...first.notes, ...second.notes].map((note) => note.date);
  assert.deepEqual(allIds, [...allIds].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)));
  assert.equal(new Set(allIds).size, 25);

  // The real feed paginates too, and an unknown `before` reads the first page.
  const shipped = notesFor(userId);
  assert.equal(shipped.notes.length, 20);
  assert.equal(shipped.hasEarlier, true);
  const stale = notesFor(userId, { before: 'a-note-that-is-gone' });
  assert.equal(stale.notes[0]!.id, NEWEST_NOTE_ID);
});

test('the seen marker cascades with its account', () => {
  const { userId } = seedAccount();
  markNotesSeen(userId, NOTES[0]!.id);
  run('DELETE FROM users WHERE id = ?', userId);
  assert.equal(
    all('SELECT user_id FROM account_notes_seen WHERE user_id = ?', userId).length,
    0,
    'no marker outlives the account',
  );
});
