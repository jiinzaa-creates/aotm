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

export const LOOT_RULES = ['need_greed', 'round_robin', 'leader'] as const;
export type LootRule = (typeof LOOT_RULES)[number];

export const PARTY_STATUSES = ['open', 'closed', 'disbanded'] as const;
export type PartyStatus = (typeof PARTY_STATUSES)[number];

export const MIN_PARTY_SIZE = 2;
export const MAX_PARTY_SIZE = 12;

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
}

export interface PartyMemberView {
  charId: string;
  name: string;
  level: number;
  species: string;
  leader: boolean;
  ready: boolean;
  joinedAt: number;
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
}

export interface OpenPartyView {
  id: string;
  leaderName: string;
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
    })),
  };
}

export function createParty(char: Character, options: { maxSize?: number; lootRule?: LootRule } = {}): PartyView {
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
  if (membershipFor(char.id)) {
    throw new HttpError(409, 'You are already in a party. Leave it before joining another.', 'already_in_party');
  }
  const target = one<PartyRow>('SELECT * FROM parties WHERE id = ?', partyId);
  if (!target || target.status === 'disbanded') throw new HttpError(404, 'No such party.', 'no_party');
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

/**
 * Parties the caller could actually join: same world, open, and with a free slot.
 *
 * A full party is omitted rather than listed-but-unusable, and a caller who is
 * already grouped is offered nothing at all, so the listing never hands out ids
 * for parties the caller cannot join.
 */
export function openParties(char: Character): OpenPartyView[] {
  if (membershipFor(char.id)) return [];

  const rows = all<{
    id: string;
    leader_name: string;
    world_id: string;
    location_id: string;
    members: number;
    max_size: number;
    loot_rule: LootRule;
    created_at: number;
  }>(
    `SELECT p.id, c.name AS leader_name, p.world_id, p.location_id,
            (SELECT COUNT(*) FROM party_members m WHERE m.party_id = p.id) AS members,
            p.max_size, p.loot_rule, p.created_at
       FROM parties p
       JOIN characters c ON c.id = p.leader_char_id
      WHERE p.status = 'open' AND p.world_id = ?
        AND (SELECT COUNT(*) FROM party_members m WHERE m.party_id = p.id) < p.max_size
      ORDER BY p.created_at DESC
      LIMIT 20`,
    char.worldId,
  );
  return rows.map((row) => ({
    id: row.id,
    leaderName: row.leader_name,
    worldId: row.world_id,
    locationId: row.location_id,
    members: row.members,
    maxSize: row.max_size,
    lootRule: row.loot_rule,
    createdAt: row.created_at,
  }));
}
