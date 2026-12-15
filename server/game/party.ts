/**
 * Party lifecycle: forming, joining, leaving, leadership, readiness and settings.
 *
 * Every rule is enforced here on the server, never trusted from the client: the
 * actor is always the caller's active character, ids in a request are only ever
 * *targets*, and "one party per character" is checked both by this module and by
 * the `party_members.char_id` unique index behind it.
 *
 * Parties are anchored to the world they were formed in. Joining requires being
 * in that world, so a party cannot silently collect members from another plane;
 * the leader moving on does not teleport the group.
 */
import { randomUUID } from 'node:crypto';
import { all, one, run, tx } from '../db.ts';
import { HttpError } from '../http.ts';
import type { Character } from '../core.ts';
import { broadcastToWorld, sendToChar } from '../hub.ts';
import { clearSharedFight, detachFighter } from './partycombat.ts';
import { avatarsFor, type AvatarView } from './avatar.ts';
import { activeCompanionsFor, type CompanionChipView } from './companions.ts';
import { clearNotice, notify, resolveNotice } from '../notices.ts';
import { blockedPeerIds, pairBlocked } from './blocks.ts';

export const LOOT_RULES = ['need_greed', 'round_robin', 'leader'] as const;
export type LootRule = (typeof LOOT_RULES)[number];

export const PARTY_STATUSES = ['open', 'closed', 'disbanded'] as const;
export type PartyStatus = (typeof PARTY_STATUSES)[number];

export const MIN_PARTY_SIZE = 2;
export const MAX_PARTY_SIZE = 12;

/** An unanswered invitation lapses; the row is swept whenever invitations are read. */
export const PARTY_INVITE_TTL_MS = 10 * 60_000;

interface PartyRow {
  id: string;
  leader_char_id: string;
  world_id: string;
  location_id: string;
  max_size: number;
  loot_rule: LootRule;
  status: PartyStatus;
  created_at: number;
  updated_at: number;
  loot_cursor_char_id: string | null;
}

export interface PartyMemberView {
  charId: string;
  name: string;
  level: number;
  species: string;
  leader: boolean;
  ready: boolean;
  joinedAt: number;
  /** Look for the roster: species palette plus equipped cosmetics. */
  avatar: AvatarView;
  /** The companion walking beside this member, name and bond only. */
  companion: CompanionChipView | null;
}

export interface PartyView {
  id: string;
  leaderCharId: string;
  worldId: string;
  locationId: string;
  maxSize: number;
  lootRule: LootRule;
  status: PartyStatus;
  createdAt: number;
  updatedAt: number;
  members: PartyMemberView[];
  /** Who takes the next round-robin spoils, when that rule is in use. */
  nextSpoilsName: string | null;
}

export interface PartyInviteView {
  id: string;
  partyId: string;
  inviterCharId: string;
  inviterName: string;
  inviterLevel: number;
  inviterAvatar: AvatarView;
  members: number;
  maxSize: number;
  lootRule: LootRule;
  worldId: string;
  locationId: string;
  createdAt: number;
  expiresAt: number;
}

export interface OpenPartyView {
  id: string;
  leaderName: string;
  leaderAvatar: AvatarView;
  worldId: string;
  locationId: string;
  members: number;
  maxSize: number;
  lootRule: LootRule;
  createdAt: number;
}

export const PARTY_EVENT_REASONS = [
  'created',
  'joined',
  'left',
  'kicked',
  'promoted',
  'ready',
  'settings',
  'disbanded',
  'invited',
  'invite_declined',
] as const;
export type PartyEventReason = (typeof PARTY_EVENT_REASONS)[number];

/**
 * Push a committed roster change to the open tabs of the characters it concerns.
 *
 * The payload carries the whole party view, so it goes only to characters that
 * are in that party; a character who was just removed is told `party: null`
 * instead, which clears their panel rather than leaving a stale roster on it.
 */
function notifyParty(charIds: string[], party: PartyView | null, reason: PartyEventReason, actorCharId: string): void {
  if (charIds.length === 0) return;
  // Naming the actor lets a client tell its own action from someone else's, so it
  // only announces a kick, promotion or disband it did not make.
  const payload = { type: 'party', party, reason, actorCharId, at: Date.now() };
  for (const charId of charIds) sendToChar(charId, payload);
}

/**
 * The open-party listing is already readable by anyone standing in the world, so
 * a change to it is announced world-wide. The frame carries no roster and no
 * party id — just "re-read the listing" — and only changes that alter who can
 * join are announced, never a readiness flip or a leadership change.
 */
function announceOpenParties(worldId: string): void {
  broadcastToWorld(worldId, { type: 'parties', worldId, at: Date.now() });
}

function membershipFor(charId: string): PartyRow | undefined {
  return one<PartyRow>(
    'SELECT p.* FROM party_members m JOIN parties p ON p.id = m.party_id WHERE m.char_id = ?',
    charId,
  );
}

function requireMembership(charId: string): PartyRow {
  const row = membershipFor(charId);
  if (!row) throw new HttpError(400, 'You are not in a party.', 'no_party');
  return row;
}

function requireLeader(charId: string): PartyRow {
  const row = one<PartyRow>('SELECT * FROM parties WHERE leader_char_id = ?', charId);
  if (!row) throw new HttpError(403, 'Only the party leader can do that.', 'not_leader');
  return row;
}

/** Current party view, or null when the character is not grouped. */
export function partyForChar(charId: string): PartyView | null {
  const row = membershipFor(charId);
  return row ? partyView(row.id) : null;
}

export function partyView(partyId: string): PartyView | null {
  const row = one<PartyRow>('SELECT * FROM parties WHERE id = ?', partyId);
  if (!row) return null;
  const members = all<{
    char_id: string;
    name: string;
    level: number;
    species: string;
    ready: number;
    joined_at: number;
  }>(
    `SELECT m.char_id, c.name, c.level, c.species, m.ready, m.joined_at
       FROM party_members m
       JOIN characters c ON c.id = m.char_id
      WHERE m.party_id = ?
      ORDER BY (m.char_id = ?) DESC, m.joined_at, c.name`,
    partyId,
    row.leader_char_id,
  );
  const avatars = avatarsFor(members.map((member) => member.char_id));
  const companions = activeCompanionsFor(members.map((member) => member.char_id));
  return {
    id: row.id,
    leaderCharId: row.leader_char_id,
    worldId: row.world_id,
    locationId: row.location_id,
    maxSize: row.max_size,
    lootRule: row.loot_rule,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    members: members.map((member) => ({
      charId: member.char_id,
      name: member.name,
      level: member.level,
      species: member.species,
      leader: member.char_id === row.leader_char_id,
      ready: member.ready === 1,
      joinedAt: member.joined_at,
      avatar: avatars.get(member.char_id)!,
      companion: companions.get(member.char_id) ?? null,
    })),
    nextSpoilsName:
      row.loot_rule === 'round_robin' && members.length > 0
        ? (() => {
            const ordered = [...members].sort((a, b) => a.joined_at - b.joined_at || a.char_id.localeCompare(b.char_id));
            let startIndex = 0;
            if (row.loot_cursor_char_id) {
              const cursorIndex = ordered.findIndex((member) => member.char_id === row.loot_cursor_char_id);
              if (cursorIndex >= 0) startIndex = (cursorIndex + 1) % ordered.length;
            }
            return ordered[startIndex]?.name ?? null;
          })()
        : null,
  };
}

function refuseLoneRoad(char: Character): void {
  if (char.prestigeConstraint === 'lone-road') {
    throw new HttpError(403, 'Lone Road: you walk without a party while the vow holds.', 'constraint_vow');
  }
}

export function createParty(char: Character, options: { maxSize?: number; lootRule?: LootRule } = {}): PartyView {
  refuseLoneRoad(char);
  if (membershipFor(char.id) || one<{ ok: number }>('SELECT 1 AS ok FROM parties WHERE leader_char_id = ?', char.id)) {
    throw new HttpError(409, 'You are already in a party. Leave it before forming another.', 'already_in_party');
  }
  const id = randomUUID();
  const now = Date.now();
  const maxSize = options.maxSize ?? 4;
  if (maxSize < MIN_PARTY_SIZE || maxSize > MAX_PARTY_SIZE) {
    throw new HttpError(400, `A party holds between ${MIN_PARTY_SIZE} and ${MAX_PARTY_SIZE}.`, 'bad_party_size');
  }

  tx(() => {
    run(
      `INSERT INTO parties (id, leader_char_id, world_id, location_id, max_size, loot_rule, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
      id,
      char.id,
      char.worldId,
      char.locationId,
      maxSize,
      options.lootRule ?? 'need_greed',
      now,
      now,
    );
    run('INSERT INTO party_members (party_id, char_id, ready, joined_at) VALUES (?, ?, 0, ?)', id, char.id, now);
  });

  const view = partyView(id)!;
  notifyParty([char.id], view, 'created', char.id);
  announceOpenParties(view.worldId);
  return view;
}

export function joinParty(char: Character, partyId: string): PartyView {
  refuseLoneRoad(char);
  if (membershipFor(char.id)) {
    throw new HttpError(409, 'You are already in a party. Leave it before joining another.', 'already_in_party');
  }
  const target = one<PartyRow>('SELECT * FROM parties WHERE id = ?', partyId);
  if (!target || target.status === 'disbanded') throw new HttpError(404, 'No such party.', 'no_party');
  const partyMembers = all<{ char_id: string }>('SELECT char_id FROM party_members WHERE party_id = ?', partyId);
  if (partyMembers.some((member) => pairBlocked(char.id, member.char_id))) {
    throw new HttpError(404, 'No such party.', 'no_party');
  }
  if (target.status !== 'open') {
    throw new HttpError(409, 'That party is not accepting new members.', 'party_closed');
  }
  if (target.world_id !== char.worldId) {
    throw new HttpError(409, 'That party is in another world.', 'wrong_world');
  }

  const members = one<{ n: number }>('SELECT COUNT(*) AS n FROM party_members WHERE party_id = ?', partyId)!.n;
  if (members >= target.max_size) throw new HttpError(409, 'That party is full.', 'party_full');

  try {
    run(
      'INSERT INTO party_members (party_id, char_id, ready, joined_at) VALUES (?, ?, 0, ?)',
      partyId,
      char.id,
      Date.now(),
    );
  } catch (err) {
    // The unique index and the capacity trigger are the real guards; translate
    // them into the same answers the pre-checks give so races read identically.
    const message = String((err as Error).message);
    if (/party is full/.test(message)) throw new HttpError(409, 'That party is full.', 'party_full');
    if (/UNIQUE constraint failed/.test(message)) {
      throw new HttpError(409, 'You are already in a party.', 'already_in_party');
    }
    throw err;
  }

  const view = partyView(partyId)!;
  notifyParty(
    view.members.map((member) => member.charId),
    view,
    'joined',
    char.id,
  );
  announceOpenParties(view.worldId);
  return view;
}

/** Leaving as the leader disbands the party; the roster is removed by the schema cascade. */
export function leaveParty(char: Character): { party: PartyView | null; disbanded: boolean } {
  const row = requireMembership(char.id);
  // A shared fight belongs to the party, so it cannot outlive the leaver's place
  // in it. The character's own encounter row is dropped with their membership.
  if (row.leader_char_id === char.id) clearSharedFight(row.id);
  else detachFighter(row.id, char.id);
  // Read the roster before the rows go: after a disband there is no membership
  // left to address the farewell event to.
  const roster = all<{ char_id: string }>('SELECT char_id FROM party_members WHERE party_id = ?', row.id).map(
    (member) => member.char_id,
  );
  if (row.leader_char_id === char.id) {
    run('DELETE FROM parties WHERE id = ?', row.id);
    notifyParty(roster, null, 'disbanded', char.id);
    announceOpenParties(row.world_id);
    return { party: null, disbanded: true };
  }
  if (row.loot_cursor_char_id === char.id) {
    run('UPDATE parties SET loot_cursor_char_id = NULL, updated_at = ? WHERE id = ?', Date.now(), row.id);
  }
  run('DELETE FROM party_members WHERE party_id = ? AND char_id = ?', row.id, char.id);
  const view = partyView(row.id);
  notifyParty(
    roster.filter((charId) => charId !== char.id),
    view,
    'left',
    char.id,
  );
  notifyParty([char.id], null, 'left', char.id);
  announceOpenParties(row.world_id);
  return { party: view, disbanded: false };
}

export function kickFromParty(char: Character, targetCharId: string): PartyView {
  const party = requireLeader(char.id);
  if (targetCharId === char.id) {
    throw new HttpError(400, 'You cannot remove yourself. Leave or disband instead.', 'bad_input');
  }
  const member = one<{ ok: number }>(
    'SELECT 1 AS ok FROM party_members WHERE party_id = ? AND char_id = ?',
    party.id,
    targetCharId,
  );
  if (!member) throw new HttpError(404, 'That character is not in your party.', 'not_in_party');
  detachFighter(party.id, targetCharId);
  if (party.loot_cursor_char_id === targetCharId) {
    run('UPDATE parties SET loot_cursor_char_id = NULL, updated_at = ? WHERE id = ?', Date.now(), party.id);
  }
  run('DELETE FROM party_members WHERE party_id = ? AND char_id = ?', party.id, targetCharId);
  const view = partyView(party.id)!;
  notifyParty(
    view.members.map((member) => member.charId),
    view,
    'kicked',
    char.id,
  );
  notifyParty([targetCharId], null, 'kicked', char.id);
  announceOpenParties(view.worldId);
  return view;
}

export function transferLeadership(char: Character, targetCharId: string): PartyView {
  const party = requireLeader(char.id);
  if (targetCharId === char.id) throw new HttpError(400, 'You already lead this party.', 'bad_input');
  const member = one<{ ok: number }>(
    'SELECT 1 AS ok FROM party_members WHERE party_id = ? AND char_id = ?',
    party.id,
    targetCharId,
  );
  if (!member) throw new HttpError(404, 'That character is not in your party.', 'not_in_party');

  try {
    run('UPDATE parties SET leader_char_id = ?, updated_at = ? WHERE id = ?', targetCharId, Date.now(), party.id);
  } catch (err) {
    if (/UNIQUE constraint failed/.test(String((err as Error).message))) {
      throw new HttpError(409, 'That character already leads another party.', 'already_leads');
    }
    throw err;
  }
  const view = partyView(party.id)!;
  notifyParty(
    view.members.map((member) => member.charId),
    view,
    'promoted',
    char.id,
  );
  return view;
}

export function setReady(char: Character, ready: boolean): PartyView {
  const row = requireMembership(char.id);
  run('UPDATE party_members SET ready = ? WHERE party_id = ? AND char_id = ?', ready ? 1 : 0, row.id, char.id);
  const view = partyView(row.id)!;
  notifyParty(
    view.members.map((member) => member.charId),
    view,
    'ready',
    char.id,
  );
  return view;
}

export function updateParty(char: Character, patch: { lootRule?: LootRule; status?: 'open' | 'closed' }): PartyView {
  const party = requireLeader(char.id);
  if (!patch.lootRule && !patch.status) throw new HttpError(400, 'Nothing to change.', 'bad_input');
  run(
    'UPDATE parties SET loot_rule = ?, status = ?, updated_at = ? WHERE id = ?',
    patch.lootRule ?? party.loot_rule,
    patch.status ?? party.status,
    Date.now(),
    party.id,
  );
  if (patch.status && patch.status !== party.status) announceOpenParties(party.world_id);
  const view = partyView(party.id)!;
  notifyParty(
    view.members.map((member) => member.charId),
    view,
    'settings',
    char.id,
  );
  return view;
}

/** One read of the open-party listing carries this many parties. */
export const OPEN_PARTY_PAGE_SIZE = 20;

export interface OpenPartyPage {
  parties: OpenPartyView[];
  /** Every open party in the caller's world with a free slot, not only this page. */
  total: number;
  pageSize: number;
}

interface OpenPartyRow {
  id: string;
  leader_char_id: string;
  leader_name: string;
  world_id: string;
  location_id: string;
  members: number;
  max_size: number;
  loot_rule: LootRule;
  created_at: number;
}

/** The cursor that reads the parties older than `entry`. */
export function openPartyCursor(entry: OpenPartyView): string {
  return `${entry.createdAt}:${entry.id}`;
}

/**
 * A cursor is a formed time plus a party id. Two parties can be formed in the
 * same millisecond, so the id breaks the tie; `created_at` alone would skip one
 * party and repeat another at a page boundary. A cursor that does not parse is
 * ignored, so a hand-edited link still shows the newest page.
 */
function openPartyCursorOf(before: string | null | undefined): { createdAt: number; id: string } | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const createdAt = Number(before.slice(0, cut));
  const id = before.slice(cut + 1);
  if (!Number.isInteger(createdAt) || createdAt <= 0 || id.length > 64) return null;
  return { createdAt, id };
}

export function openPartyRows(char: Character, cursor: { createdAt: number; id: string } | null): OpenPartyView[] {
  const blocked = blockedPeerIds(char.id);
  const placeholders = [...blocked].map(() => '?').join(', ');
  const blockedSql =
    blocked.size === 0
      ? ''
      : ` AND NOT EXISTS (SELECT 1 FROM party_members m2 WHERE m2.party_id = p.id AND m2.char_id IN (${placeholders}))`;
  const rows = all<OpenPartyRow>(
    `SELECT p.id, p.leader_char_id, c.name AS leader_name, p.world_id, p.location_id,
            (SELECT COUNT(*) FROM party_members m WHERE m.party_id = p.id) AS members,
            p.max_size, p.loot_rule, p.created_at
       FROM parties p
       JOIN characters c ON c.id = p.leader_char_id
      WHERE p.status = 'open' AND p.world_id = ?
        AND (SELECT COUNT(*) FROM party_members m WHERE m.party_id = p.id) < p.max_size${blockedSql}` +
      (cursor ? ' AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))' : '') +
      `
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT ?`,
    char.worldId,
    ...[...blocked],
    ...(cursor ? [cursor.createdAt, cursor.createdAt, cursor.id] : []),
    OPEN_PARTY_PAGE_SIZE,
  );
  const leaderAvatars = avatarsFor(rows.map((row) => row.leader_char_id));
  return rows.map((row) => ({
    id: row.id,
    leaderName: row.leader_name,
    leaderAvatar: leaderAvatars.get(row.leader_char_id)!,
    worldId: row.world_id,
    locationId: row.location_id,
    members: row.members,
    maxSize: row.max_size,
    lootRule: row.loot_rule,
    createdAt: row.created_at,
  }));
}

/** Every party the listing could carry, so the panel can say how many are left. */
export function openPartyTotal(worldId: string, viewerCharId?: string | null): number {
  const blocked = viewerCharId ? blockedPeerIds(viewerCharId) : new Set<string>();
  const placeholders = [...blocked].map(() => '?').join(', ');
  const blockedSql =
    blocked.size === 0
      ? ''
      : ` AND NOT EXISTS (SELECT 1 FROM party_members m2 WHERE m2.party_id = p.id AND m2.char_id IN (${placeholders}))`;
  return (
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM parties p
        WHERE p.status = 'open' AND p.world_id = ?
          AND (SELECT COUNT(*) FROM party_members m WHERE m.party_id = p.id) < p.max_size${blockedSql}`,
      worldId,
      ...[...blocked],
    )?.n ?? 0
  );
}

/**
 * Parties the caller could actually join: same world, open, and with a free slot.
 *
 * A full party is omitted rather than listed-but-unusable, and a caller who is
 * already grouped is offered nothing at all, so the listing never hands out ids
 * for parties the caller cannot join. One read carries the newest page; the rest
 * of the list is reachable with the cursor the last row prints, so an older open
 * party is never starved of joiners just because newer ones were formed.
 */
export function openPartyPage(char: Character, before?: string | null): OpenPartyPage {
  if (membershipFor(char.id)) return { parties: [], total: 0, pageSize: OPEN_PARTY_PAGE_SIZE };
  return {
    parties: openPartyRows(char, openPartyCursorOf(before)),
    total: openPartyTotal(char.worldId, char.id),
    pageSize: OPEN_PARTY_PAGE_SIZE,
  };
}

/** The newest page of the listing. */
export function openParties(char: Character): OpenPartyView[] {
  return openPartyPage(char).parties;
}

/* --------------------------------------------------------------- invites -- */

/**
 * One answer for every invitation outcome, exactly like a friend request: an
 * unknown name, a character in another world, a grouped character and a delivery
 * all read the same, so an invitation cannot be used to test who exists or where
 * they are. Only the caller's own state (not grouped, party full) is specific.
 */
const INVITE_ACK = 'If that adventurer is in this world and free to group, the invitation is waiting.';

export function invitesFor(charId: string): PartyInviteView[] {
  run('DELETE FROM party_invites WHERE expires_at <= ?', Date.now());
  const blocked = [...blockedPeerIds(charId)];
  const blockedMemberSql =
    blocked.length === 0
      ? ''
      : ` AND m.char_id NOT IN (${blocked.map(() => '?').join(', ')})`;
  const blockedPartySql =
    blocked.length === 0
      ? ''
      : ` AND NOT EXISTS (SELECT 1 FROM party_members m2 WHERE m2.party_id = p.id AND m2.char_id IN (${blocked.map(() => '?').join(', ')}))`;
  const rows = all<{
    id: string;
    party_id: string;
    inviter_char_id: string;
    inviter_name: string;
    inviter_level: number;
    members: number;
    max_size: number;
    loot_rule: LootRule;
    world_id: string;
    location_id: string;
    created_at: number;
    expires_at: number;
  }>(
    `SELECT i.id, i.party_id, i.inviter_char_id, c.name AS inviter_name, c.level AS inviter_level,
            p.world_id, p.location_id, p.max_size, p.loot_rule, i.created_at, i.expires_at,
            (SELECT COUNT(*) FROM party_members m WHERE m.party_id = p.id${blockedMemberSql}) AS members
       FROM party_invites i
       JOIN characters c ON c.id = i.inviter_char_id
       JOIN parties p ON p.id = i.party_id
      WHERE i.invitee_char_id = ?${blockedPartySql}
      ORDER BY i.created_at DESC`,
    ...(blocked.length > 0 ? [...blocked] : []),
    charId,
    ...(blocked.length > 0 ? [...blocked] : []),
  ).filter((row) => !pairBlocked(row.inviter_char_id, charId));
  const avatars = avatarsFor(rows.map((row) => row.inviter_char_id));
  return rows.map((row) => ({
    id: row.id,
    partyId: row.party_id,
    inviterCharId: row.inviter_char_id,
    inviterName: row.inviter_name,
    inviterLevel: row.inviter_level,
    inviterAvatar: avatars.get(row.inviter_char_id)!,
    members: row.members,
    maxSize: row.max_size,
    lootRule: row.loot_rule,
    worldId: row.world_id,
    locationId: row.location_id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  }));
}

export function inviteToParty(char: Character, name: string): { message: string } {
  const party = membershipFor(char.id);
  if (!party) throw new HttpError(400, 'You are not in a party.', 'no_party');

  const target = one<{ id: string; world_id: string }>(
    'SELECT id, world_id FROM characters WHERE name_lower = ?',
    name.trim().toLowerCase(),
  );
  if (!target || target.id === char.id) return { message: INVITE_ACK };
  if (target.world_id !== party.world_id) return { message: INVITE_ACK };
  if (membershipFor(target.id)) return { message: INVITE_ACK };
  if (pairBlocked(char.id, target.id)) return { message: INVITE_ACK };
  // A traveller on the Lone Road cannot be gathered into a party, and the vow
  // is silent about why: the invitation simply never arrives.
  const targetConstraint = one<{ prestige_constraint: string | null }>(
    'SELECT prestige_constraint FROM characters WHERE id = ?',
    target.id,
  );
  if (targetConstraint?.prestige_constraint === 'lone-road') return { message: INVITE_ACK };

  const members = one<{ n: number }>('SELECT COUNT(*) AS n FROM party_members WHERE party_id = ?', party.id)!.n;
  if (members >= party.max_size) throw new HttpError(409, 'Your party is full.', 'party_full');

  const now = Date.now();
  // The invitation id is made here so the notice and the row it names share one.
  const inviteId = randomUUID();
  // A refreshed invitation replaces the old row, so it replaces its notice too:
  // one invitation waiting means one row on the board.
  const replaced = one<{ id: string }>(
    'SELECT id FROM party_invites WHERE party_id = ? AND invitee_char_id = ?',
    party.id,
    target.id,
  );
  tx(() => {
    // Re-inviting refreshes the pending row instead of stacking invitations.
    run('DELETE FROM party_invites WHERE party_id = ? AND invitee_char_id = ?', party.id, target.id);
    run(
      `INSERT INTO party_invites (id, party_id, inviter_char_id, invitee_char_id, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      inviteId,
      party.id,
      char.id,
      target.id,
      now,
      now + PARTY_INVITE_TTL_MS,
    );
  });

  sendToChar(target.id, {
    type: 'party',
    reason: 'invited',
    actorCharId: char.id,
    actorName: char.name,
    at: now,
  });
  // The board says the same thing for someone who is offline.
  if (replaced) clearNotice(target.id, `party-invite:${replaced.id}`);
  notify(
    target.id,
    'party_invite',
    { inviter: char.name, members: members + 1, maxSize: party.max_size },
    { dedupeKey: `party-invite:${inviteId}`, actorId: char.id },
  );
  return { message: INVITE_ACK };
}

export interface InviteResponse {
  party: PartyView | null;
  invites: PartyInviteView[];
  message: string;
}

export function respondToPartyInvite(char: Character, inviteId: string, accept: boolean): InviteResponse {
  run('DELETE FROM party_invites WHERE expires_at <= ?', Date.now());
  const invite = one<{ id: string; party_id: string; inviter_char_id: string }>(
    'SELECT id, party_id, inviter_char_id FROM party_invites WHERE id = ? AND invitee_char_id = ?',
    inviteId,
    char.id,
  );
  if (invite && pairBlocked(char.id, invite.inviter_char_id)) {
    run('DELETE FROM party_invites WHERE id = ?', invite.id);
    throw new HttpError(404, 'That invitation is no longer open.', 'no_invite');
  }
  const party = invite ? one<PartyRow>('SELECT * FROM parties WHERE id = ?', invite.party_id) : undefined;
  if (!invite || !party) throw new HttpError(404, 'That invitation is no longer open.', 'no_invite');
  // Answering the invitation, either way, ends its notice being unread.
  resolveNotice(char.id, `party-invite:${invite.id}`);

  if (!accept) {
    run('DELETE FROM party_invites WHERE id = ?', invite.id);
    const view = partyView(party.id);
    if (view && invite.inviter_char_id !== char.id) {
      sendToChar(invite.inviter_char_id, {
        type: 'party',
        party: view,
        reason: 'invite_declined',
        actorCharId: char.id,
        actorName: char.name,
        at: Date.now(),
      });
    }
    return { party: partyForChar(char.id), invites: invitesFor(char.id), message: 'Invitation declined.' };
  }

  if (membershipFor(char.id)) {
    throw new HttpError(409, 'You are already in a party. Leave it before joining another.', 'already_in_party');
  }
  if (party.world_id !== char.worldId) {
    throw new HttpError(409, 'That party is in another world now.', 'wrong_world');
  }
  const currentMembers = all<{ char_id: string }>('SELECT char_id FROM party_members WHERE party_id = ?', party.id);
  if (currentMembers.some((member) => pairBlocked(char.id, member.char_id))) {
    run('DELETE FROM party_invites WHERE id = ?', invite.id);
    throw new HttpError(404, 'That invitation is no longer open.', 'no_invite');
  }
  const members = one<{ n: number }>('SELECT COUNT(*) AS n FROM party_members WHERE party_id = ?', party.id)!.n;
  if (members >= party.max_size) throw new HttpError(409, 'That party is full.', 'party_full');

  try {
    run(
      'INSERT INTO party_members (party_id, char_id, ready, joined_at) VALUES (?, ?, 0, ?)',
      party.id,
      char.id,
      Date.now(),
    );
  } catch (err) {
    const message = String((err as Error).message);
    if (/party is full/.test(message)) throw new HttpError(409, 'That party is full.', 'party_full');
    if (/UNIQUE constraint failed/.test(message)) {
      throw new HttpError(409, 'You are already in a party.', 'already_in_party');
    }
    throw err;
  }

  // Every other invitation to this character is moot once they are grouped.
  run('DELETE FROM party_invites WHERE invitee_char_id = ?', char.id);
  const view = partyView(party.id)!;
  notifyParty(
    view.members.map((member) => member.charId),
    view,
    'joined',
    char.id,
  );
  announceOpenParties(view.worldId);
  const leaderName = view.members.find((member) => member.leader)?.name ?? 'the';
  return { party: view, invites: [], message: `You joined ${leaderName}'s party.` };
}
