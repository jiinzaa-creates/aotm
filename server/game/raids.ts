/**
 * Raid services: weekly lockouts, entry eligibility and the read-only raid DTO.
 *
 * The encounter itself lives in `party_combat`; this module owns the rules that
 * are specific to raids: exactly four present and ready characters, no member
 * already locked for this week, and no member in another fight. The same
 * `entryIssueFor` is used by the panel and the entry route, so the button and the
 * server cannot disagree about whether a raid can be opened.
 */
import { all, one, run } from '../db.ts';
import type { Character } from '../core.ts';
import { BOSS_BY_ID } from '../content/enemies.ts';
import { RAID_BY_ID, raidPeriodStart, raidResetAt, type RaidDef } from '../content/raids.ts';
import { LOCATION_BY_ID, WORLD_BY_ID } from '../content/worlds.ts';
import { derivedFor, loadCharacterOrThrow } from './character.ts';
import type { PartyView } from './party.ts';

export interface RaidLockoutRow {
  char_id: string;
  raid_id: string;
  boss_id: string;
  period_start: number;
  cleared_at: number;
}

export interface RaidPartyView {
  id: string;
  size: number;
  maxSize: number;
  ready: number;
  leader: string;
  atLocation: number;
}

export interface RaidView {
  id: string;
  name: string;
  worldId: string;
  worldName: string;
  locationId: string;
  locationName: string;
  description: string;
  lore: string;
  minLevel: number;
  minPower: number;
  partySize: number;
  boss: { id: string; name: string; level: number; hp: number; icon: string };
  mechanics: { id: string; name: string; atHp: number; description: string }[];
  resetAt: number;
  locked: boolean;
  clearedAt: number | null;
  canEnter: boolean;
  issue: string | null;
  party: RaidPartyView | null;
}

export function raidLockoutFor(charId: string, raidId: string, now = Date.now()): RaidLockoutRow | undefined {
  return one<RaidLockoutRow>(
    'SELECT * FROM raid_lockouts WHERE char_id = ? AND raid_id = ? AND period_start = ?',
    charId,
    raidId,
    raidPeriodStart(now),
  );
}

function partyMembers(party: PartyView): Character[] {
  return party.members.map((member) => loadCharacterOrThrow(member.charId));
}

/** Why the party cannot enter, or null when every server rule is satisfied. */
export function entryIssueFor(
  char: Character,
  raid: RaidDef,
  party: PartyView | null,
  now = Date.now(),
): string | null {
  if (!party) return 'Raids require a party of four.';
  if (party.leaderCharId !== char.id) return 'Only the party leader can open the raid.';
  if (party.members.length !== raid.partySize) {
    return `${raid.name} needs exactly ${raid.partySize} characters; the party has ${party.members.length}.`;
  }
  if (!party.members.every((member) => member.ready)) return 'Every party member must be marked ready.';
  if (char.locationId !== raid.locationId) {
    return `Travel to ${LOCATION_BY_ID.get(raid.locationId)?.name ?? raid.locationId} before opening the raid.`;
  }

  const existingFight = one<{ id: string }>('SELECT id FROM party_encounters WHERE party_id = ?', party.id);
  if (existingFight) return 'Your party is already in a fight.';
  const locked = all<{ name: string }>(
    `SELECT c.name FROM raid_lockouts l
       JOIN characters c ON c.id = l.char_id
      WHERE l.raid_id = ? AND l.period_start = ?
        AND l.char_id IN (${party.members.map(() => '?').join(', ')})`,
    raid.id,
    raidPeriodStart(now),
    ...party.members.map((member) => member.charId),
  );
  if (locked.length > 0) {
    return `${locked.map((row) => row.name).join(', ')} already cleared this raid this week.`;
  }

  for (const member of partyMembers(party)) {
    if (member.locationId !== raid.locationId) return `${member.name} is not at the raid entrance.`;
    if (member.level < raid.minLevel) return `${member.name} must reach level ${raid.minLevel}.`;
    const power = derivedFor(member).power;
    if (power < raid.minPower) return `${member.name} needs power ${raid.minPower}.`;
    if (one<{ id: string }>('SELECT id FROM encounters WHERE char_id = ?', member.id))
      return `${member.name} is already in a fight.`;
    if (one<{ char_id: string }>('SELECT char_id FROM party_encounter_participants WHERE char_id = ?', member.id))
      return `${member.name} is already in a shared fight.`;
  }
  return null;
}

export function raidViewsFor(char: Character, party: PartyView | null, now = Date.now()): RaidView[] {
  return [...RAID_BY_ID.values()].map((raid) => {
    const boss = BOSS_BY_ID.get(raid.bossId);
    const lockout = raidLockoutFor(char.id, raid.id, now);
    const world = WORLD_BY_ID.get(raid.worldId);
    const issue = entryIssueFor(char, raid, party, now);
    return {
      id: raid.id,
      name: raid.name,
      worldId: raid.worldId,
      worldName: world?.name ?? raid.worldId,
      locationId: raid.locationId,
      locationName: LOCATION_BY_ID.get(raid.locationId)?.name ?? raid.locationId,
      description: raid.description,
      lore: raid.lore,
      minLevel: raid.minLevel,
      minPower: raid.minPower,
      partySize: raid.partySize,
      boss: {
        id: raid.bossId,
        name: boss?.name ?? raid.bossId,
        level: boss?.level ?? 0,
        hp: boss?.hp ?? 0,
        icon: boss?.icon ?? 'blade',
      },
      mechanics: raid.mechanics.map((mechanic) => ({
        id: mechanic.id,
        name: mechanic.name,
        atHp: mechanic.atHp,
        description: mechanic.description,
      })),
      resetAt: raidResetAt(now),
      locked: Boolean(lockout),
      clearedAt: lockout?.cleared_at ?? null,
      canEnter: issue === null,
      issue,
      party: party
        ? {
            id: party.id,
            size: party.members.length,
            maxSize: party.maxSize,
            ready: party.members.filter((member) => member.ready).length,
            leader: party.leaderCharId,
            atLocation: party.members.filter((member) => {
              try {
                return loadCharacterOrThrow(member.charId).locationId === raid.locationId;
              } catch {
                return false;
              }
            }).length,
          }
        : null,
    };
  });
}

/**
 * Record a clear for every participant, once per character per weekly period.
 * `INSERT OR IGNORE` plus the composite key means a repeated settlement cannot
 * extend or duplicate a lockout.
 */
export function recordRaidClear(
  charIds: string[],
  raidId: string,
  bossId: string,
  now = Date.now(),
): { resetAt: number; periodStart: number } {
  const periodStart = raidPeriodStart(now);
  for (const charId of charIds) {
    run(
      `INSERT OR IGNORE INTO raid_lockouts (char_id, raid_id, boss_id, period_start, cleared_at)
       VALUES (?, ?, ?, ?, ?)`,
      charId,
      raidId,
      bossId,
      periodStart,
      now,
    );
  }
  return { resetAt: raidResetAt(now), periodStart };
}
