/**
 * The guestbook on a house door.
 *
 * A house keeps every note a visitor leaves, but the house view used to carry
 * only the newest 25 and tell the reader "the server keeps the rest" with no way
 * to read them. This module reads the same book a page at a time, in one total
 * order, so the oldest note is reachable.
 */
import { all, one } from '../db.ts';
import { GUESTBOOK_VIEW_LIMIT } from '../content/housing.ts';
import { HttpError } from '../http.ts';
import { blockedPeerIds, pairBlocked } from './blocks.ts';

/** The notes the book shows at once; older notes are read by cursor. */
export const GUESTBOOK_PAGE_SIZE = GUESTBOOK_VIEW_LIMIT;

export interface GuestbookEntry {
  visitorName: string;
  note: string;
  at: number;
  /** An opaque place in the order; hand it back to read the next page. */
  cursor: string;
}

export interface GuestbookPage {
  entries: GuestbookEntry[];
  total: number;
  pageSize: number;
}

const BOOK_SELECT = 'SELECT id, visitor_name, note, visited_at FROM house_guestbook WHERE house_char_id = ?';
const BOOK_NEWEST = ' ORDER BY visited_at DESC, id DESC LIMIT ?';
const BOOK_OLDER = ' AND (visited_at < ? OR (visited_at = ? AND id < ?))';

interface BookRow {
  id: string;
  visitor_name: string;
  note: string;
  visited_at: number;
}

function entry(row: BookRow): GuestbookEntry {
  return {
    visitorName: row.visitor_name,
    note: row.note,
    at: row.visited_at,
    cursor: `${row.visited_at}:${row.id}`,
  };
}

function cursorOf(before: string | null | undefined): { at: number; id: string } | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const at = Number(before.slice(0, cut));
  const id = before.slice(cut + 1);
  if (!Number.isInteger(at) || at < 0 || id.length > 64) return null;
  return { at, id };
}

/**
 * Character ids hidden from this view: the owner's blocked pairs plus the
 * viewer's own blocked pairs, so a visitor never sees a note from someone they
 * blocked on a third party's door.
 */
function hiddenVisitorIds(houseCharId: string, viewerId?: string | null): Set<string> {
  const hidden = blockedPeerIds(houseCharId);
  if (viewerId && viewerId !== houseCharId) {
    for (const peer of blockedPeerIds(viewerId)) hidden.add(peer);
  }
  return hidden;
}

function blockedClause(blocked: Set<string>): { sql: string; params: string[] } {
  if (blocked.size === 0) return { sql: '', params: [] };
  const placeholders = [...blocked].map(() => '?').join(', ');
  return { sql: ` AND visitor_char_id NOT IN (${placeholders})`, params: [...blocked] };
}

export function guestbookTotal(houseCharId: string, viewerId?: string | null): number {
  const blocked = hiddenVisitorIds(houseCharId, viewerId);
  const { sql, params } = blockedClause(blocked);
  return one<{ n: number }>(`SELECT COUNT(*) AS n FROM house_guestbook WHERE house_char_id = ?${sql}`, houseCharId, ...params)?.n ?? 0;
}

export function guestbookTop(houseCharId: string, viewerId?: string | null): GuestbookEntry[] {
  const blocked = hiddenVisitorIds(houseCharId, viewerId);
  const { sql, params } = blockedClause(blocked);
  const rows = all<BookRow>(BOOK_SELECT + sql + BOOK_NEWEST, houseCharId, ...params, GUESTBOOK_PAGE_SIZE);
  return rows.map(entry);
}

/** One house's guestbook, a page at a time. The same book every visitor reads. */
export function guestbookPage(
  ownerName: string,
  before?: string | null,
  viewerId?: string | null,
): GuestbookPage {
  const owner = one<{ id: string }>(
    'SELECT id FROM characters WHERE name_lower = ?',
    ownerName.trim().toLowerCase(),
  );
  if (!owner) throw new HttpError(404, 'No such character.', 'no_character');
  // The blocked door is already shut before the house, the cursor or any count
  // is read, so every cursor gets the same no-house answer.
  if (viewerId && pairBlocked(viewerId, owner.id)) {
    throw new HttpError(404, 'That character has no house yet.', 'no_house');
  }
  const house = one<{ char_id: string }>('SELECT char_id FROM houses WHERE char_id = ?', owner.id);
  if (!house) throw new HttpError(404, 'That character has no house yet.', 'no_house');

  const blocked = hiddenVisitorIds(owner.id, viewerId);
  const { sql: blockedSql, params: blockedParams } = blockedClause(blocked);

  const cursor = cursorOf(before);
  const cursorSql = cursor ? BOOK_OLDER : '';
  const cursorParams = cursor ? [cursor.at, cursor.at, cursor.id] : [];
  const rows = all<BookRow>(
    BOOK_SELECT + blockedSql + cursorSql + BOOK_NEWEST,
    house.char_id,
    ...blockedParams,
    ...cursorParams,
    GUESTBOOK_PAGE_SIZE,
  );

  return {
    entries: rows.map(entry),
    total: guestbookTotal(owner.id, viewerId),
    pageSize: GUESTBOOK_PAGE_SIZE,
  };
}
