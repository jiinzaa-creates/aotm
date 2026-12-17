/**
 * The notice board.
 *
 * A notice is a short, server-written line about something that already
 * happened to this character: an invitation, a sale, a tier, a war that closed.
 * It is not chat, mail, presence, loot or an audit log, and there is no route a
 * client can use to create one.
 *
 * Two promises shape this file:
 *   * A notice never costs gameplay. Every write runs through `afterCommit`, so
 *     it happens only if the change it narrates commits, and every failure is a
 *     log line rather than an error the player sees.
 *   * The board never grows without a bound. Rows expire after 30 days, and the
 *     prune keeps at most 100 per character — read rows first, then unread ones
 *     that are not a live invitation. An unanswered invitation is never thrown
 *     away to make room.
 */
import { randomUUID } from 'node:crypto';
import { afterCommit, all, metaGet, metaSet, one, run } from './db.ts';
import { logger } from './logger.ts';
import { WORLD_BY_ID } from './content/worlds.ts';
import {
  INVITE_NOTICE_KINDS,
  INVITE_NOTICE_PREFIX,
  NOTICE_BY_KIND,
  isNoticeKind,
  type NoticeAction,
  type NoticeKind,
} from './content/notices.ts';
import { ensureWorldWindows } from './game/cadence.ts';
import { FRIEND_REQUEST_TTL_MS } from './content/social.ts';
import { formerNamesFor } from './game/rename.ts';

/** True when either side blocked the other. One row, read by the same rule as the list. */
function isBlockedPair(charId: string, otherId: string): boolean {
  if (charId === otherId) return false;
  const [low, high] = charId < otherId ? [charId, otherId] : [otherId, charId];
  return Boolean(
    one<{ ok: number }>(
      "SELECT 1 AS ok FROM friendships WHERE pair_low = ? AND pair_high = ? AND status = 'blocked'",
      low,
      high,
    ),
  );
}

/** The most rows one character keeps. Live unread invitations may go above it. */
export const NOTICE_CAP = 100;
/** A notice older than this is deleted, read or not. */
export const NOTICE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** How many ids one read call may name. */
export const NOTICE_READ_MAX = 200;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface NoticeRow {
  id: string;
  character_id: string;
  kind: string;
  title: string;
  body: string;
  action: string | null;
  dedupe_key: string | null;
  read_at: number | null;
  created_at: number;
}

export interface NoticeView {
  id: string;
  kind: NoticeKind;
  label: string;
  title: string;
  body: string;
  action: NoticeAction | null;
  read: boolean;
  createdAt: number;
}

export interface NoticeList {
  notices: NoticeView[];
  unread: number;
  total: number;
  cap: number;
}

export interface NotifyOptions {
  /**
   * The one thing this notice is about: an invitation id, an achievement id, a
   * listing id. A second write with the same key writes nothing, so a refreshed
   * invitation or a re-read achievement cannot stack rows.
   */
  dedupeKey?: string;
  /** The character whose action caused this. A block between the two means no notice. */
  actorId?: string;
}

/* ------------------------------------------------------------------ writes -- */

/**
 * Writes one notice for one character. Never throws and never returns anything a
 * caller could branch on: a board that cannot be written must not change a
 * fight, a sale or a journey.
 */
export function notify(
  characterId: string,
  kind: NoticeKind,
  vars: Record<string, unknown> = {},
  options: NotifyOptions = {},
): void {
  const template = NOTICE_BY_KIND.get(kind);
  if (!template || !characterId) return;
  const id = randomUUID();
  const createdAt = Date.now();
  const dedupeKey = options.dedupeKey ? options.dedupeKey.slice(0, 160) : null;

  afterCommit(() => {
    try {
      // A blocked person's invitation is not waiting for you, so it is not shown.
      if (options.actorId && isBlockedPair(characterId, options.actorId)) return;
      const title = template.title(vars).slice(0, 120);
      const body = template.body(vars).slice(0, 400);
      run(
        `INSERT INTO notices (id, character_id, kind, title, body, action, dedupe_key, read_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
         ON CONFLICT DO NOTHING`,
        id,
        characterId,
        kind,
        title,
        body,
        template.action,
        dedupeKey,
        createdAt,
      );
      pruneNotices(characterId, createdAt);
    } catch (err) {
      logger.warn('notice_write_failed', {
        kind,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

/** The same notice for several characters, one row each. */
export function notifyMany(
  characterIds: string[],
  kind: NoticeKind,
  vars: Record<string, unknown> = {},
  options: NotifyOptions = {},
): void {
  for (const characterId of new Set(characterIds)) notify(characterId, kind, vars, options);
}

/** Marks the notice with this key read. Used when the person answers. */
export function resolveNotice(characterId: string, dedupeKey: string): void {
  run(
    'UPDATE notices SET read_at = ? WHERE character_id = ? AND dedupe_key = ? AND read_at IS NULL',
    Date.now(),
    characterId,
    dedupeKey,
  );
}

/** Removes the notice with this key, so a later request can write a fresh one. */
export function clearNotice(characterId: string, dedupeKey: string): void {
  run('DELETE FROM notices WHERE character_id = ? AND dedupe_key = ?', characterId, dedupeKey);
}

/** Kinds whose text can name another character. */
const PLAYER_NOTICE_KINDS: NoticeKind[] = [
  'party_invite',
  'guild_invite',
  'friend_request',
  'market_sold',
  'arena_result',
  'trade_settled',
];

/** Reads back the one name a player-naming template puts in its body. */
function namedCharacter(kind: NoticeKind, body: string, name: string): boolean {
  const expected = name.slice(0, 40);
  let found: string | null = null;
  if (kind === 'party_invite') found = /^(.+) invites you to a party \(/.exec(body)?.[1] ?? null;
  else if (kind === 'guild_invite') found = /^(.+) invites you to \[/.exec(body)?.[1] ?? null;
  else if (kind === 'friend_request') found = /^(.+) asks to be your friend\.$/.exec(body)?.[1] ?? null;
  else if (kind === 'market_sold') found = / sold to (.+?) for \d+ gold\./.exec(body)?.[1] ?? null;
  else if (kind === 'arena_result') {
    found =
      /^You (?:beat|lost to) (.+?)\.(?: [+-]\d+ rating\.)?$/.exec(body)?.[1] ??
      /^The bout with (.+?) ended with no winner\.$/.exec(body)?.[1] ??
      null;
  } else if (kind === 'trade_settled') found = /^You traded with (.+?)\. You gave /.exec(body)?.[1] ?? null;
  return found === expected;
}

/** Candidate names (current and former) for every character this one blocks. */
function blockedPeerNames(characterId: string): string[] {
  const rows = all<{ requester_char_id: string; addressee_char_id: string }>(
    `SELECT requester_char_id, addressee_char_id FROM friendships
      WHERE status = 'blocked'
        AND (requester_char_id = ? OR addressee_char_id = ?)`,
    characterId,
    characterId,
  );
  const peerIds = rows.map((row) =>
    row.requester_char_id === characterId ? row.addressee_char_id : row.requester_char_id,
  );
  const names: string[] = [];
  for (const peerId of peerIds) {
    const row = one<{ name: string }>('SELECT name FROM characters WHERE id = ?', peerId);
    if (row) names.push(row.name);
    try {
      for (const entry of formerNamesFor(peerId)) names.push(entry.name);
    } catch {
      /* best effort */
    }
  }
  return names;
}

/** True when a player-naming notice names someone this character blocks. */
function noticeNamesBlocked(row: Pick<NoticeRow, 'kind' | 'body'>, characterId: string): boolean {
  if (!isNoticeKind(row.kind) || !PLAYER_NOTICE_KINDS.includes(row.kind)) return false;
  for (const name of blockedPeerNames(characterId)) {
    if (namedCharacter(row.kind, row.body, name)) return true;
  }
  return false;
}

/**
 * Deletes every notice this character has that names the other one, in either
 * direction. The notices table has no actor column, so the name baked into the
 * body is the only link; only the closed player-naming kinds are inspected.
 */
export function clearPairNotices(characterId: string, otherCharId: string): number {
  const other = one<{ name: string }>('SELECT name FROM characters WHERE id = ?', otherCharId);
  if (!other) return 0;
  // A rename does not rewrite notice bodies, so a notice written before the
  // rename still names a former name. Clear against every name the other has
  // ever held, not just the current one.
  const candidateNames = new Set<string>([other.name]);
  try {
    for (const entry of formerNamesFor(otherCharId)) candidateNames.add(entry.name);
  } catch {
    /* former-name history is best effort */
  }
  const placeholders = PLAYER_NOTICE_KINDS.map(() => '?').join(', ');
  const rows = all<Pick<NoticeRow, 'id' | 'kind' | 'body'>>(
    `SELECT id, kind, body FROM notices WHERE character_id = ? AND kind IN (${placeholders})`,
    characterId,
    ...PLAYER_NOTICE_KINDS,
  );
  let removed = 0;
  for (const row of rows) {
    if (!isNoticeKind(row.kind)) continue;
    if (![...candidateNames].some((name) => namedCharacter(row.kind as NoticeKind, row.body, name))) continue;
    removed += run('DELETE FROM notices WHERE id = ?', row.id).changes;
  }
  return removed;
}

/* ------------------------------------------------------------------- prune -- */

const INVITE_PLACEHOLDERS = INVITE_NOTICE_KINDS.map(() => '?').join(', ');

function noticeCount(characterId: string): number {
  return one<{ n: number }>('SELECT COUNT(*) AS n FROM notices WHERE character_id = ?', characterId)?.n ?? 0;
}

/**
 * Keeps one character's board inside its bounds. Expiry first, then the oldest
 * read row, then the oldest unread row that is not an invitation. The cap is a
 * ceiling, not a promise: an unread invitation may keep the board above it.
 */
export function pruneNotices(characterId: string, now = Date.now()): number {
  let removed = run(
    'DELETE FROM notices WHERE character_id = ? AND created_at < ?',
    characterId,
    now - NOTICE_TTL_MS,
  ).changes;
  let total = noticeCount(characterId);
  if (total <= NOTICE_CAP) return removed;

  const readOverflow = total - NOTICE_CAP;
  removed += run(
    `DELETE FROM notices WHERE id IN (
       SELECT id FROM notices WHERE character_id = ? AND read_at IS NOT NULL
        ORDER BY created_at ASC, id ASC LIMIT ?
     )`,
    characterId,
    readOverflow,
  ).changes;

  total = noticeCount(characterId);
  if (total <= NOTICE_CAP) return removed;

  const unreadOverflow = total - NOTICE_CAP;
  removed += run(
    `DELETE FROM notices WHERE id IN (
       SELECT id FROM notices
        WHERE character_id = ? AND read_at IS NULL AND kind NOT IN (${INVITE_PLACEHOLDERS})
        ORDER BY created_at ASC, id ASC LIMIT ?
     )`,
    characterId,
    ...INVITE_NOTICE_KINDS,
    unreadOverflow,
  ).changes;
  return removed;
}

/* ------------------------------------------------------------------- reads -- */

function inviteTableFor(kind: NoticeKind): { table: string; extra: string } | null {
  if (kind === 'party_invite') return { table: 'party_invites', extra: '' };
  if (kind === 'guild_invite') return { table: 'guild_invites', extra: '' };
  if (kind === 'friend_request') return { table: 'friendships', extra: " AND status = 'pending'" };
  return null;
}

/**
 * An invitation notice stops being unread once its invitation is gone. Expired,
 * accepted, declined and answered rows all read the same here; a lookup that
 * finds the row always leaves the notice alone.
 */
export function resolveStaleInvites(characterId: string): number {
  const rows = all<{ id: string; kind: string; dedupe_key: string | null }>(
    `SELECT id, kind, dedupe_key FROM notices
      WHERE character_id = ? AND read_at IS NULL AND dedupe_key IS NOT NULL
        AND kind IN (${INVITE_PLACEHOLDERS})`,
    characterId,
    ...INVITE_NOTICE_KINDS,
  );
  let resolved = 0;
  const now = Date.now();
  for (const row of rows) {
    if (!isNoticeKind(row.kind)) continue;
    const prefix = INVITE_NOTICE_PREFIX[row.kind];
    const target = inviteTableFor(row.kind);
    const key = row.dedupe_key;
    if (!prefix || !target || !key || !key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length);
    const live =
      row.kind === 'friend_request'
        ? one<{ ok: number }>(
            "SELECT 1 AS ok FROM friendships WHERE id = ? AND status = 'pending' AND created_at > ?",
            id,
            now - FRIEND_REQUEST_TTL_MS,
          )
        : one<{ ok: number }>(`SELECT 1 AS ok FROM ${target.table} WHERE id = ?${target.extra}`, id);
    if (live) continue;
    resolved += run('UPDATE notices SET read_at = ? WHERE id = ?', now, row.id).changes;
  }
  return resolved;
}

function toView(row: NoticeRow): NoticeView | null {
  if (!isNoticeKind(row.kind)) return null;
  const template = NOTICE_BY_KIND.get(row.kind)!;
  const action = template.action && row.action && row.action === template.action ? template.action : null;
  return {
    id: row.id,
    kind: row.kind,
    label: template.label,
    title: row.title,
    body: row.body,
    action,
    read: row.read_at !== null,
    createdAt: row.created_at,
  };
}

/** The whole board, newest first. Nothing here is a count the panel invents. */
export function noticesFor(characterId: string): NoticeList {
  resolveStaleInvites(characterId);
  pruneNotices(characterId);
  const rows = all<NoticeRow>(
    `SELECT id, character_id, kind, title, body, action, dedupe_key, read_at, created_at
       FROM notices WHERE character_id = ?
      ORDER BY created_at DESC, id DESC`,
    characterId,
  );
  const visibleRows = rows.filter((row) => !noticeNamesBlocked(row, characterId));
  const notices = visibleRows.map(toView).filter((view): view is NoticeView => view !== null);
  return {
    notices,
    unread: notices.filter((notice) => !notice.read).length,
    total: notices.length,
    cap: NOTICE_CAP,
  };
}

/**
 * The one number the state payload carries: unread notices whose subject is
 * still true. Read-only, so a page load never writes the board.
 */
export function noticesUnread(characterId: string, now = Date.now()): number {
  const rows = all<NoticeRow>(
    `SELECT id, character_id, kind, title, body, action, dedupe_key, read_at, created_at
       FROM notices
      WHERE character_id = ?
        AND created_at >= ?
        AND read_at IS NULL`,
    characterId,
    now - NOTICE_TTL_MS,
  );
  let count = 0;
  for (const row of rows) {
    if (!isNoticeKind(row.kind)) continue;
    // An invitation only counts while its subject is still waiting.
    if (INVITE_NOTICE_KINDS.includes(row.kind)) {
      if (!row.dedupe_key) continue;
      const prefix = INVITE_NOTICE_PREFIX[row.kind];
      const target = inviteTableFor(row.kind);
      if (!prefix || !target || !row.dedupe_key.startsWith(prefix)) continue;
      const id = row.dedupe_key.slice(prefix.length);
      let live = false;
      if (row.kind === 'friend_request') {
        live = !!one<{ ok: number }>(
          "SELECT 1 AS ok FROM friendships WHERE id = ? AND status = 'pending' AND created_at > ?",
          id,
          now - FRIEND_REQUEST_TTL_MS,
        );
      } else {
        live = !!one<{ ok: number }>(`SELECT 1 AS ok FROM ${target.table} WHERE id = ?${target.extra}`, id);
      }
      if (!live) continue;
    }
    if (noticeNamesBlocked(row, characterId)) continue;
    count += 1;
  }
  return count;
}


/**
 * Marks notices read. `all` clears the board; `ids` marks only this character's
 * own rows, so an id that belongs to someone else — or to nothing — changes
 * nothing and is no error. Both forms are idempotent.
 */
export function markNoticesRead(
  characterId: string,
  input: { ids?: string[]; all?: boolean },
): NoticeList & { updated: number } {
  const now = Date.now();
  let updated = 0;
  if (input.all === true) {
    updated = run(
      'UPDATE notices SET read_at = ? WHERE character_id = ? AND read_at IS NULL',
      now,
      characterId,
    ).changes;
  } else {
    for (const id of (input.ids ?? []).slice(0, NOTICE_READ_MAX)) {
      if (typeof id !== 'string' || !id) continue;
      updated += run(
        'UPDATE notices SET read_at = ? WHERE id = ? AND character_id = ? AND read_at IS NULL',
        now,
        id,
        characterId,
      ).changes;
    }
  }
  return { ...noticesFor(characterId), updated };
}

/* ----------------------------------------------------------------- sweeper -- */

function dayKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * A world that opened in the last day is one notice per character per day. The
 * marker in `meta` is written after the first pass, so a restart does not say it
 * again and two worlds opening the same day still make one line.
 */
function announceWorldOpenings(now: number): number {
  ensureWorldWindows();
  const windows = all<{ world_id: string; opens_at: number }>(
    'SELECT world_id, opens_at FROM world_windows WHERE opens_at <= ? AND opens_at > ? ORDER BY opens_at',
    now,
    now - DAY_MS,
  );
  let characters: string[] | null = null;
  let sent = 0;
  for (const window of windows) {
    const markerKey = `notice.world.open.${window.world_id}`;
    if (metaGet(markerKey) === String(window.opens_at)) continue;
    characters ??= all<{ id: string }>('SELECT id FROM characters').map((row) => row.id);
    const world = WORLD_BY_ID.get(window.world_id)?.name ?? window.world_id;
    notifyMany(characters, 'world_rotation', { world }, { dedupeKey: `world-rotation:${dayKey(now)}` });
    metaSet(markerKey, String(window.opens_at));
    sent += characters.length;
  }
  return sent;
}

/**
 * The clock work: expire old rows, keep every board under its cap, and say once
 * that a world opened. Called by the server's sweeper and safe to call twice.
 */
export function sweepNotices(now = Date.now()): { expired: number; rotations: number } {
  const expired = run('DELETE FROM notices WHERE created_at < ?', now - NOTICE_TTL_MS).changes;
  const rotations = announceWorldOpenings(now);
  const heavy = all<{ character_id: string }>(
    'SELECT character_id FROM notices GROUP BY character_id HAVING COUNT(*) > ?',
    NOTICE_CAP,
  );
  for (const row of heavy) pruneNotices(row.character_id, now);
  return { expired, rotations };
}
