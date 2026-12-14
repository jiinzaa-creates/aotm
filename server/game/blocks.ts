/**
 * Blocking, the one social refusal a player owns.
 *
 * The pair row in `friendships` already allows the `blocked` status, so no new
 * table is needed. The blocker is always the row's requester: that is how a
 * block list can be shown to the blocker and to nobody else. A block replaces
 * whatever the pair had, so an accepted friendship ends the moment one side
 * blocks; unblocking clears the row and both sides may ask again.
 *
 * Mail, friend requests and whispers all read `pairBlocked`, so a blocked player
 * cannot find out which of the three doors closed: every refusal is the same
 * one an unknown or offline character gives.
 */
import { all, one, run } from '../db.ts';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../http.ts';
import { resolveNotice } from '../notices.ts';

type FriendshipRow = {
  id: string;
  requester_char_id: string;
  addressee_char_id: string;
  status: 'pending' | 'accepted' | 'declined' | 'blocked';
};

export interface BlockedRow {
  char_id: string;
  name: string;
  level: number;
  since: number;
}

function pair(charId: string, otherId: string): [string, string] {
  return charId < otherId ? [charId, otherId] : [otherId, charId];
}

function pairRow(charId: string, otherId: string): FriendshipRow | undefined {
  const [low, high] = pair(charId, otherId);
  return one<FriendshipRow>('SELECT * FROM friendships WHERE pair_low = ? AND pair_high = ?', low, high);
}

/** True when either character has blocked the other. Symmetric on purpose. */
export function pairBlocked(charId: string, otherId: string): boolean {
  if (charId === otherId) return false;
  return pairRow(charId, otherId)?.status === 'blocked';
}

/**
 * Every character id on the other side of a block that involves this one,
 * whether this player blocked them or they blocked this player. Chat reads this
 * once per delivery or history read, so a blocked pair never meets in a line.
 */
export function blockedPeerIds(charId: string): Set<string> {
  const rows = all<{ requester_char_id: string; addressee_char_id: string }>(
    "SELECT requester_char_id, addressee_char_id FROM friendships WHERE status = 'blocked' AND (requester_char_id = ? OR addressee_char_id = ?)",
    charId,
    charId,
  );
  const peers = new Set<string>();
  for (const row of rows) peers.add(row.requester_char_id === charId ? row.addressee_char_id : row.requester_char_id);
  return peers;
}

/** The characters this player has blocked, oldest first. Never another's list. */
export function blockedRows(charId: string): BlockedRow[] {
  return all<BlockedRow>(
    `SELECT c.id AS char_id, c.name, c.level, COALESCE(f.responded_at, f.created_at) AS since
       FROM friendships f
       JOIN characters c ON c.id = f.addressee_char_id
      WHERE f.status = 'blocked' AND f.requester_char_id = ?
      ORDER BY c.name`,
    charId,
  );
}

/**
 * Block a character by exact name. A block on an existing accepted or pending
 * pair replaces it, so the friendship is gone in the same statement that starts
 * the block. Blocking someone who already blocked you keeps one row: the latest
 * blocker owns it, which changes nothing about what either side may do.
 */
export function blockPlayer(
  charId: string,
  name: string,
): { block: { charId: string; name: string }; message: string } {
  const target = one<{ id: string; name: string }>(
    'SELECT id, name FROM characters WHERE name_lower = ?',
    name.trim().toLowerCase(),
  );
  if (!target || target.id === charId) throw new HttpError(404, 'No such character.', 'no_character');

  const existing = pairRow(charId, target.id);
  if (existing) {
    run(
      `UPDATE friendships
          SET requester_char_id = ?, addressee_char_id = ?, status = 'blocked',
              note = '', created_at = ?, responded_at = NULL
        WHERE id = ?`,
      charId,
      target.id,
      Date.now(),
      existing.id,
    );
  } else {
    run(
      `INSERT INTO friendships (id, requester_char_id, addressee_char_id, status, note, created_at)
       VALUES (?, ?, ?, 'blocked', '', ?)`,
      randomUUID(),
      charId,
      target.id,
      Date.now(),
    );
  }

  // A block ends any pending party or guild invitation between the pair, the
  // same way it ends a live trade. The stale notices resolve quietly rather
  // than announcing anything.
  const partyInvites = all<{ id: string; invitee_char_id: string }>(
    `SELECT id, invitee_char_id FROM party_invites
      WHERE (inviter_char_id = ? AND invitee_char_id = ?)
         OR (inviter_char_id = ? AND invitee_char_id = ?)`,
    charId,
    target.id,
    target.id,
    charId,
  );
  for (const row of partyInvites) resolveNotice(row.invitee_char_id, `party-invite:${row.id}`);
  run(
    `DELETE FROM party_invites
      WHERE (inviter_char_id = ? AND invitee_char_id = ?)
         OR (inviter_char_id = ? AND invitee_char_id = ?)`,
    charId,
    target.id,
    target.id,
    charId,
  );

  const guildInvites = all<{ id: string; invitee_char_id: string }>(
    `SELECT id, invitee_char_id FROM guild_invites
      WHERE (inviter_char_id = ? AND invitee_char_id = ?)
         OR (inviter_char_id = ? AND invitee_char_id = ?)`,
    charId,
    target.id,
    target.id,
    charId,
  );
  for (const row of guildInvites) resolveNotice(row.invitee_char_id, `guild-invite:${row.id}`);
  run(
    `DELETE FROM guild_invites
      WHERE (inviter_char_id = ? AND invitee_char_id = ?)
         OR (inviter_char_id = ? AND invitee_char_id = ?)`,
    charId,
    target.id,
    target.id,
    charId,
  );

  // A block ends any mentorship entanglement between the pair, the same way it
  // ends pending party or guild invitations: pending requests close so they can
  // no longer be accepted, and an active pair ends. Neither side is told, and
  // the closed pair reads in history like an ordinarily ended pair. Claimed
  // milestones, earned points and titles are kept; the close does not count
  // against either side's daily caps or mentor-ended-today, because the row is
  // stamped ended_by NULL rather than by the blocker.
  run(
    `UPDATE mentorships
        SET status = 'ended', closed_at = ?, ended_by_char_id = NULL
      WHERE ((mentor_char_id = ? AND mentee_char_id = ?)
          OR (mentor_char_id = ? AND mentee_char_id = ?))
        AND status IN ('pending', 'active')`,
    Date.now(),
    charId,
    target.id,
    target.id,
    charId,
  );

  return { block: { charId: target.id, name: target.name }, message: `${target.name} is blocked. They are not told.` };
}

/**
 * Lift a block. Only the blocker can clear it; anyone else's call changes
 * nothing and still answers the same way, so a block cannot be probed by the
 * character it silences. The old friendship is not restored: both sides may
 * send a new request.
 */
export function unblockPlayer(charId: string, name: string): { message: string } {
  const target = one<{ id: string; name: string }>(
    'SELECT id, name FROM characters WHERE name_lower = ?',
    name.trim().toLowerCase(),
  );
  if (!target) throw new HttpError(404, 'No such character.', 'no_character');
  const row = pairRow(charId, target.id);
  if (row?.status === 'blocked' && row.requester_char_id === charId) {
    run('DELETE FROM friendships WHERE id = ?', row.id);
  }
  return { message: 'That block is lifted.' };
}
