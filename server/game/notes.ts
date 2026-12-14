/**
 * Reading the patch notes and remembering how far an account has read.
 *
 * The seen marker belongs to the account, not to a character, so a second
 * character and a second device agree about what is new. The server computes
 * the count; a client never decides from local storage.
 *
 * This module grants nothing. Reading or marking never writes gold, experience,
 * items, stats or streaks. The only row it touches is the marker itself.
 */
import { one, run } from '../db.ts';
import { HttpError } from '../http.ts';
import {
  NEWEST_NOTE_ID,
  NOTES,
  noteIndex,
  type NoteEntry,
} from '../content/notes.ts';

/** One page of the feed. Older entries sit behind "show earlier". */
export const NOTES_PAGE_SIZE = 20;

export interface NoteView {
  id: string;
  date: string;
  title: string;
  body: string;
  tags: string[];
  /** True when this entry arrived after the account's seen marker. */
  isNew: boolean;
}

export interface NotesPage {
  notes: NoteView[];
  /** True when entries older than this page exist. */
  hasEarlier: boolean;
  /** Pass this back as `before` to read the next page; null on the last page. */
  nextBefore: string | null;
  seenEntryId: string | null;
  /** Entries newer than the marker, across the whole feed. */
  unread: number;
  total: number;
  pageSize: number;
}

type SeenRow = { seen_entry_id: string | null };

function seenEntryId(userId: string): string | null {
  return one<SeenRow>('SELECT seen_entry_id FROM account_notes_seen WHERE user_id = ?', userId)?.seen_entry_id ?? null;
}

/**
 * The page a player reads. `before` names the oldest entry the reader already
 * has, so the next page starts after it. An unknown `before` simply reads the
 * first page: a stale link shows the news, not an error.
 */
export function notesFor(
  userId: string,
  options: { before?: string | null; entries?: readonly NoteEntry[]; pageSize?: number } = {},
): NotesPage {
  const entries = options.entries ?? NOTES;
  const pageSize = Math.max(1, options.pageSize ?? NOTES_PAGE_SIZE);
  const seen = seenEntryId(userId);
  const seenAt = entries.findIndex((entry) => entry.id === seen);
  const start = options.before ? entries.findIndex((entry) => entry.id === options.before) + 1 : 0;
  const from = start > 0 ? start : 0;
  const page = entries.slice(from, from + pageSize);
  const next = from + pageSize < entries.length ? page[page.length - 1]!.id : null;
  return {
    notes: page.map((entry, offset) => {
      const position = from + offset;
      return {
        id: entry.id,
        date: entry.date,
        title: entry.title,
        body: entry.body,
        tags: entry.tags ?? [],
        isNew: seenAt < 0 ? true : position < seenAt,
      };
    }),
    hasEarlier: next !== null,
    nextBefore: next,
    seenEntryId: seen,
    unread: seenAt < 0 ? entries.length : seenAt,
    total: entries.length,
    pageSize,
  };
}

/** The one number the state payload carries for the rail badge. */
export function notesUnread(userId: string): number {
  return notesFor(userId, { pageSize: 1 }).unread;
}

export interface MarkNotesSeenResult extends NotesPage {
  updated: number;
}

/**
 * Moves the marker to an entry the feed names. An unknown id is refused before
 * any write. The marker only moves forward: an older id changes nothing, and a
 * repeat of the current id is the same answer. Another account's marker is never
 * touched, because the row is keyed by the caller.
 */
export function markNotesSeen(userId: string, entryId: string): MarkNotesSeenResult {
  const target = noteIndex(entryId);
  if (target < 0) throw new HttpError(400, 'That note does not exist.', 'unknown_note');
  const current = seenEntryId(userId);
  const currentAt = noteIndex(current);
  // A marker from an id the feed no longer carries is treated as unread, so a
  // valid target may move it.
  const advance = currentAt < 0 || target < currentAt;
  let updated = 0;
  if (advance) {
    const now = Date.now();
    const inserted = run(
      'INSERT INTO account_notes_seen (user_id, seen_entry_id, updated_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      userId,
      entryId,
      now,
    ).changes;
    updated =
      inserted > 0
        ? inserted
        : run('UPDATE account_notes_seen SET seen_entry_id = ?, updated_at = ? WHERE user_id = ?', entryId, now, userId)
            .changes;
  }
  return { ...notesFor(userId), updated };
}

/**
 * A brand new account starts at the newest entry, so its first day is not
 * greeted by a backlog badge for changes that predate it. The archive stays
 * fully readable.
 */
export function seedNotesSeen(userId: string, entryId = NEWEST_NOTE_ID, now = Date.now()): void {
  if (!entryId) return;
  run(
    `INSERT INTO account_notes_seen (user_id, seen_entry_id, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT (user_id) DO NOTHING`,
    userId,
    entryId,
    now,
  );
}
