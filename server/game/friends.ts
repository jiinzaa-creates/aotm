/**
 * Friend requests and friendships.
 *
 * One row per pair, whichever way the request went: the schema's generated
 * `pair_low`/`pair_high` columns make A→B and B→A the same pair, so a second
 * request cannot be inserted and this module never has to clean duplicates up.
 *
 * Ownership: only the addressee may accept or decline, and only a party to the
 * friendship may remove it. Anything else is reported as "not found" rather than
 * "forbidden", so a request id cannot be used to probe other players' lists.
 */
import { randomUUID } from 'node:crypto';
import { all, one, run } from '../db.ts';
import { HttpError } from '../http.ts';
import type { Character } from '../core.ts';
import { sendToChar } from '../hub.ts';
import { FRIEND_REQUEST_TTL_MS } from '../content/social.ts';
import { clearNotice, notify, resolveNotice } from '../notices.ts';
import { avatarsFor, type AvatarView } from './avatar.ts';
import { awardFor } from './achievements.ts';
import { blockedRows } from './blocks.ts';

export interface FriendEntry {
  charId: string;
  name: string;
  level: number;
  species: string;
  friendsSince: number;
  /** The look the friend sees: palette and equipped cosmetics, no gold. */
  avatar: AvatarView;
}

export interface FriendRequestEntry {
  requestId: string;
  charId: string;
  name: string;
  level: number;
  createdAt: number;
  direction: 'incoming' | 'outgoing';
  /** Set only on a lapsed request: when the seven-day window closed it. */
  lapsedAt?: number;
  avatar: AvatarView;
}

export interface BlockedEntry {
  charId: string;
  name: string;
  level: number;
  blockedSince: number;
  avatar: AvatarView;
}

export interface FriendsView {
  friends: FriendEntry[];
  incoming: FriendRequestEntry[];
  /** Requests this character has sent and that are still waiting. Own list only. */
  outgoing: FriendRequestEntry[];
  /** Own requests that waited seven days with no answer. Never shows a manual decline. */
  lapsed: FriendRequestEntry[];
  /** Only the caller's own block list; the blocked player sees nothing here. */
  blocked: BlockedEntry[];
}

type FriendshipRow = {
  id: string;
  requester_char_id: string;
  addressee_char_id: string;
  status: 'pending' | 'accepted' | 'declined' | 'blocked';
  created_at: number;
  responded_at: number | null;
};

function answeredMessage(row: FriendshipRow): string {
  const lapsed =
    row.status === 'declined' &&
    row.responded_at !== null &&
    row.responded_at - row.created_at >= FRIEND_REQUEST_TTL_MS;
  return lapsed ? 'That request has lapsed.' : 'That request was already answered.';
}

/** Sorted id pair matching the generated columns in the schema. */
function pair(charId: string, otherId: string): [string, string] {
  return charId < otherId ? [charId, otherId] : [otherId, charId];
}

function pairRow(charId: string, otherId: string): FriendshipRow | undefined {
  const [low, high] = pair(charId, otherId);
  return one<FriendshipRow>('SELECT * FROM friendships WHERE pair_low = ? AND pair_high = ?', low, high);
}

/**
 * Ends every pending friend request older than seven days. The row keeps the
 * schema's declined status, so no migration is needed; the sender can still
 * tell a lapse from a private manual decline because a lapse fills the whole
 * seven-day window and a manual answer cannot happen after the sweep.
 */
export function sweepFriendRequests(now = Date.now()): number {
  return run(
    `UPDATE friendships
        SET status = 'declined', responded_at = ?
      WHERE status = 'pending' AND created_at <= ?`,
    now,
    now - FRIEND_REQUEST_TTL_MS,
  ).changes;
}

export function friendsView(char: Character): FriendsView {
  sweepFriendRequests();
  const friends = all<{ char_id: string; name: string; level: number; species: string; since: number }>(
    `SELECT c.id AS char_id, c.name, c.level, c.species, COALESCE(f.responded_at, f.created_at) AS since
       FROM friendships f
       JOIN characters c
         ON c.id = CASE WHEN f.requester_char_id = ? THEN f.addressee_char_id ELSE f.requester_char_id END
      WHERE f.status = 'accepted' AND (f.requester_char_id = ? OR f.addressee_char_id = ?)
      ORDER BY c.name`,
    char.id,
    char.id,
    char.id,
  );

  const incoming = all<{ request_id: string; char_id: string; name: string; level: number; created_at: number }>(
    `SELECT f.id AS request_id, c.id AS char_id, c.name, c.level, f.created_at
       FROM friendships f
       JOIN characters c ON c.id = f.requester_char_id
      WHERE f.status = 'pending' AND f.addressee_char_id = ?
      ORDER BY f.created_at DESC`,
    char.id,
  );

  const outgoing = all<{ request_id: string; char_id: string; name: string; level: number; created_at: number }>(
    `SELECT f.id AS request_id, c.id AS char_id, c.name, c.level, f.created_at
       FROM friendships f
       JOIN characters c ON c.id = f.addressee_char_id
      WHERE f.status = 'pending' AND f.requester_char_id = ?
      ORDER BY f.created_at DESC`,
    char.id,
  );

  const lapsed = all<{
    request_id: string;
    char_id: string;
    name: string;
    level: number;
    created_at: number;
    responded_at: number;
  }>(
    `SELECT f.id AS request_id, c.id AS char_id, c.name, c.level, f.created_at, f.responded_at
       FROM friendships f
       JOIN characters c ON c.id = f.addressee_char_id
      WHERE f.status = 'declined' AND f.requester_char_id = ?
        AND f.responded_at IS NOT NULL
        AND f.responded_at - f.created_at >= ?
      ORDER BY f.responded_at DESC`,
    char.id,
    FRIEND_REQUEST_TTL_MS,
  );

  const blocked = blockedRows(char.id);

  // One batched read for all four lists, so a long friend list is still two queries.
  const avatars = avatarsFor([
    ...friends.map((row) => row.char_id),
    ...incoming.map((row) => row.char_id),
    ...outgoing.map((row) => row.char_id),
    ...lapsed.map((row) => row.char_id),
    ...blocked.map((row) => row.char_id),
  ]);

  return {
    friends: friends.map((row) => ({
      charId: row.char_id,
      name: row.name,
      level: row.level,
      species: row.species,
      friendsSince: row.since,
      avatar: avatars.get(row.char_id)!,
    })),
    incoming: incoming.map((row) => ({
      requestId: row.request_id,
      charId: row.char_id,
      name: row.name,
      level: row.level,
      createdAt: row.created_at,
      direction: 'incoming' as const,
      avatar: avatars.get(row.char_id)!,
    })),
    outgoing: outgoing.map((row) => ({
      requestId: row.request_id,
      charId: row.char_id,
      name: row.name,
      level: row.level,
      createdAt: row.created_at,
      direction: 'outgoing' as const,
      avatar: avatars.get(row.char_id)!,
    })),
    lapsed: lapsed.map((row) => ({
      requestId: row.request_id,
      charId: row.char_id,
      name: row.name,
      level: row.level,
      createdAt: row.created_at,
      lapsedAt: row.responded_at,
      direction: 'outgoing' as const,
      avatar: avatars.get(row.char_id)!,
    })),
    blocked: blocked.map((row) => ({
      charId: row.char_id,
      name: row.name,
      level: row.level,
      blockedSince: row.since,
      avatar: avatars.get(row.char_id)!,
    })),
  };
}

export const FRIEND_EVENT_REASONS = ['request', 'accepted', 'declined', 'removed'] as const;
export type FriendEventReason = (typeof FRIEND_EVENT_REASONS)[number];

/**
 * A bare "your lists changed" ping. It names nobody and states no outcome, so it
 * can never tell a client more than its own `/api/friends` answer already does:
 * the tab re-reads that endpoint and renders the server's view.
 */
function notifyFriends(charIds: string[], reason: FriendEventReason): void {
  const payload = { type: 'friends', reason, at: Date.now() };
  for (const charId of charIds) sendToChar(charId, payload);
}

export interface FriendRequestAck {
  ok: true;
  message: string;
}

/**
 * One answer for every outcome: a new request, a duplicate, a reverse request, a
declined pair, an accepted friendship, a blocked pair, or a name that does not
exist. Any difference here would let a client enumerate character names and read
other players' relationship state, so nothing outcome-specific is returned.
 */
export const FRIEND_REQUEST_ACK = 'If that character exists, your friend request has been sent.';

export function sendFriendRequest(char: Character, name: string): FriendRequestAck {
  sweepFriendRequests();
  const target = one<{ id: string; name: string }>(
    'SELECT id, name FROM characters WHERE name_lower = ?',
    String(name ?? '').normalize('NFC').trim().toLowerCase(),
  );

  // Only the caller's own name is answered specifically: it reveals nothing
  // about anyone else.
  if (target?.id === char.id) throw new HttpError(400, 'You cannot befriend yourself.', 'self_friend');

  if (target) {
    const existing = pairRow(char.id, target.id);
    if (!existing) {
      const requestId = randomUUID();
      run(
        `INSERT INTO friendships (id, requester_char_id, addressee_char_id, status, note, created_at)
         VALUES (?, ?, ?, 'pending', '', ?)`,
        requestId,
        char.id,
        target.id,
        Date.now(),
      );
      notifyFriends([target.id], 'request');
      notify(
        target.id,
        'friend_request',
        { name: char.name },
        { dedupeKey: `friend-request:${requestId}`, actorId: char.id },
      );
    } else if (existing.status === 'blocked') {
      // A block, in either direction, is answered exactly like an unknown name:
      // no row is touched, so a request cannot reveal who blocked whom.
    } else if (existing.status === 'declined') {
      // Reuse the pair row instead of violating the unique index.
      run(
        `UPDATE friendships
            SET requester_char_id = ?, addressee_char_id = ?, status = 'pending',
                note = '', created_at = ?, responded_at = NULL
          WHERE id = ?`,
        char.id,
        target.id,
        Date.now(),
        existing.id,
      );
      notifyFriends([target.id], 'request');
      // A second request reuses the pair row and its id, so the old notice is
      // cleared first: the new request deserves one unread row of its own.
      clearNotice(target.id, `friend-request:${existing.id}`);
      notify(
        target.id,
        'friend_request',
        { name: char.name },
        { dedupeKey: `friend-request:${existing.id}`, actorId: char.id },
      );
    }
    // pending, accepted or blocked: nothing changes, so there is nothing to announce.
  }

  return { ok: true, message: FRIEND_REQUEST_ACK };
}

export function respondToFriendRequest(char: Character, requestId: string, accept: boolean): FriendsView {
  sweepFriendRequests();
  // A request that does not exist and a request addressed to someone else must
  // be indistinguishable, or the id becomes a probe for other players' inboxes.
  const row = one<FriendshipRow>('SELECT * FROM friendships WHERE id = ?', requestId);
  if (!row || row.addressee_char_id !== char.id) {
    throw new HttpError(404, 'Friend request not found.', 'no_request');
  }
  if (row.status !== 'pending') {
    throw new HttpError(409, answeredMessage(row), 'request_answered');
  }
  const updated = run(
    'UPDATE friendships SET status = ?, responded_at = ? WHERE id = ? AND status = ?',
    accept ? 'accepted' : 'declined',
    Date.now(),
    row.id,
    'pending',
  );
  if (updated.changes === 0) throw new HttpError(409, 'That request was already answered.', 'request_answered');
  resolveNotice(char.id, `friend-request:${row.id}`);
  // Accepting changes both lists. Declining is private to the addressee, whose
  // inbox shrinks — announcing it would turn a silent "no" into an answer.
  if (accept) {
    notifyFriends([row.addressee_char_id, row.requester_char_id], 'accepted');
    // Both sides now keep a friend, so both checks are read against the row.
    awardFor(row.addressee_char_id);
    awardFor(row.requester_char_id);
  } else notifyFriends([row.addressee_char_id], 'declined');
  return friendsView(char);
}

export function withdrawFriendRequest(
  char: Character,
  requestIdOrTarget: string,
): FriendsView {
  sweepFriendRequests();
  let row: FriendshipRow | undefined;
  // Accept either a request id or a character id/name-ish value. A UUID-shaped
  // value is treated as a request id first; anything else resolves to a pair.
  const byId = one<FriendshipRow>('SELECT * FROM friendships WHERE id = ?', requestIdOrTarget);
  if (byId) row = byId;
  else {
    const target = one<{ id: string }>('SELECT id FROM characters WHERE id = ? OR name_lower = ?', requestIdOrTarget, String(requestIdOrTarget ?? '').normalize('NFC').trim().toLowerCase());
    if (target) row = pairRow(char.id, target.id);
  }
  if (!row || row.requester_char_id !== char.id) {
    throw new HttpError(404, 'Friend request not found.', 'no_request');
  }
  if (row.status !== 'pending') {
    throw new HttpError(409, answeredMessage(row), 'request_answered');
  }
  const addresseeId = row.addressee_char_id;
  const withdrawn = run(
    'UPDATE friendships SET status = ?, responded_at = ? WHERE id = ? AND status = ?',
    'declined',
    Date.now(),
    row.id,
    'pending',
  );
  if (withdrawn.changes === 0) throw new HttpError(409, 'That request was already answered.', 'request_answered');
  resolveNotice(addresseeId, `friend-request:${row.id}`);
  notifyFriends([char.id], 'declined');
  return friendsView(char);
}

export const cancelFriendRequest = withdrawFriendRequest;
export const retractFriendRequest = withdrawFriendRequest;
export const withdrawRequest = withdrawFriendRequest;
export const cancelRequest = withdrawFriendRequest;

export function removeFriend(char: Character, otherCharId: string): FriendsView {
  const row = pairRow(char.id, otherCharId);
  if (!row || row.status !== 'accepted') {
    throw new HttpError(404, 'You are not friends with that character.', 'not_friends');
  }
  run('DELETE FROM friendships WHERE id = ?', row.id);
  notifyFriends([char.id, otherCharId], 'removed');
  return friendsView(char);
}
