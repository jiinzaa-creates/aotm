/** Leaderboards, profiles and factions. */
import { one, readAll, run, tx } from '../db.ts';
import { FACTION_BY_ID, FACTIONS, rankForReputation } from '../content/factions.ts';
import { SPECIES_BY_ID } from '../content/species.ts';
import type { Character } from '../core.ts';
import { HttpError } from '../http.ts';
import { derivedFor, loadCharacter } from './character.ts';
import { inventoryView, type ItemView } from './inventory.ts';
import { avatarFor, avatarsFor, type AvatarView } from './avatar.ts';
import { prestigePips, type PrestigePip } from '../content/prestige.ts';
import { mentorshipChip, type MentorshipChipView } from './mentorship.ts';
import { publicFormerName } from './rename.ts';
import { pairBlocked, blockedPeerIds } from './blocks.ts';
import { activeTravelCompanionFor, type TravelCompanionChip } from './travelcompanions.ts';

function titlesOf(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}
import type { GuildBadge } from './playersearch.ts';

interface LeaderboardFilter {
  peers: Set<string>;
  sql: string;
  params: string[];
}

/** One blocked-pair rule for every ladder, total, rank and cursor. */
function leaderboardFilter(viewerId?: string | null): LeaderboardFilter {
  const peers = viewerId ? blockedPeerIds(viewerId) : new Set<string>();
  const placeholders = [...peers].map(() => '?').join(',');
  return {
    peers,
    sql: peers.size > 0 ? ` AND c.id NOT IN (${placeholders})` : '',
    params: [...peers],
  };
}

function leaderboardViewerId(value: any): string | null {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const id = value.id ?? value.charId ?? value.characterId ?? value.viewer ?? value.char ?? value.character;
    if (typeof id === 'string') return id;
    if (id && typeof id === 'object' && typeof id.id === 'string') return id.id;
  }
  return null;
}

export interface LeaderboardEntry {
  rank: number;
  name: string;
  level: number;
  power: number;
  species: string;
  /** Journeys begun; the level board sorts this first. */
  prestige: number;
  pips: PrestigePip[];
  avatar: AvatarView;
}

export interface LeaderboardStandingResult {
  rank: number | null;
  total: number;
  value: number;
  ahead: { name: string; value: number; rank: number; avatar: AvatarView } | null;
  behind: { name: string; value: number; rank: number; avatar: AvatarView } | null;
}

export interface LeaderboardsResult {
  power: LeaderboardEntry[];
  level: LeaderboardEntry[];
  bossDamage: { rank: number; name: string; damage: number; avatar: AvatarView }[];
  entries?: any[];
  rows?: any[];
  cursor?: any;
  nextCursor?: any;
  total?: number;
  bossDamageTotal?: number;
  totalBossDamage?: number;
  bossTotalDamage?: number;
  bossTotal?: number;
  grandTotal?: number;
  you?: { power: LeaderboardStandingResult; level: LeaderboardStandingResult; bossDamage: LeaderboardStandingResult };
  standing?: { power: LeaderboardStandingResult; level: LeaderboardStandingResult; bossDamage: LeaderboardStandingResult };
}

export function leaderboardsCore(charId?: string | { id?: string; charId?: string; characterId?: string } | null): LeaderboardsResult {
  const resolvedCharId =
    typeof charId === 'string'
      ? charId
      : charId && typeof charId === 'object'
        ? (charId.id ?? charId.charId ?? charId.characterId)
        : undefined;
  const { peers: blockedPeers, sql: blockedSql, params: blockedParams } = leaderboardFilter(resolvedCharId);

  // Public snapshots may lag a write by one replica interval; they never include
  // the caller's private state, so they are safe to serve from a read replica.
  const powerRows = readAll<{
    id: string;
    name: string;
    level: number;
    power: number;
    species: string;
    prestige: number;
    titles_json: string;
    prestige_constraint: string | null;
    created_at: number;
    rnk: number;
  }  >(
    'SELECT c.id, c.name, c.level, c.power, c.species, c.prestige, c.titles_json, c.prestige_constraint, c.created_at, ' +
      'RANK() OVER (ORDER BY c.power DESC, c.level DESC) AS rnk ' +
      'FROM characters c WHERE 1=1' +
      blockedSql +
      ' ORDER BY c.power DESC, c.level DESC, c.created_at ASC, c.name ASC LIMIT 20',
    ...blockedParams,
  );
  // A second journey is a greater deed than a first-level walk, so the level
  // board sorts journeys first and says so above the table.
  const levelRows = readAll<{
    id: string;
    name: string;
    level: number;
    power: number;
    species: string;
    prestige: number;
    titles_json: string;
    prestige_constraint: string | null;
    xp: number;
    created_at: number;
    rnk: number;
  }  >(
    'SELECT c.id, c.name, c.level, c.power, c.species, c.prestige, c.titles_json, c.prestige_constraint, c.xp, c.created_at, ' +
      'RANK() OVER (ORDER BY c.prestige DESC, c.level DESC, c.xp DESC) AS rnk ' +
      'FROM characters c WHERE 1=1' +
      blockedSql +
      ' ORDER BY c.prestige DESC, c.level DESC, c.xp DESC, c.created_at ASC, c.name ASC LIMIT 20',
    ...blockedParams,
  );
  const damageRows = readAll<{ char_id: string; damage: number; created_at: number; name: string; rnk: number }>(
    'SELECT d.char_id, d.damage, c.created_at, c.name, ' +
      'RANK() OVER (ORDER BY d.damage DESC) AS rnk ' +
      'FROM (SELECT char_id, SUM(damage) AS damage FROM boss_damage GROUP BY char_id HAVING SUM(damage) > 0) d ' +
      'JOIN characters c ON c.id = d.char_id WHERE 1=1' +
      blockedSql +
      ' ORDER BY d.damage DESC, c.created_at ASC, c.name ASC LIMIT 20',
    ...blockedParams,
  );
  // One read for every name on every board, so a full ladder is still two queries.
  const avatars = avatarsFor([
    ...new Set([...powerRows.map((r) => r.id), ...levelRows.map((r) => r.id), ...damageRows.map((r) => r.char_id)]),
  ]);

  const powerTotalRow = readAll<{ n: number }>(
    'SELECT COUNT(*) AS n FROM characters c WHERE 1=1' + blockedSql,
    ...blockedParams,
  );
  const powerTotal = powerTotalRow[0]?.n ?? 0;
  const bossCountRow = readAll<{ n: number }>(
    'SELECT COUNT(*) AS n FROM (SELECT char_id FROM boss_damage GROUP BY char_id HAVING SUM(damage) > 0) d JOIN characters c ON c.id = d.char_id WHERE 1=1' +
      blockedSql,
    ...blockedParams,
  );
  const bossTotalCount = bossCountRow[0]?.n ?? 0;
  const grandDamageRow = readAll<{ total: number | null }>(
    'SELECT COALESCE(SUM(b.damage), 0) AS total FROM boss_damage b JOIN characters c ON c.id = b.char_id WHERE 1=1' +
      blockedSql,
    ...blockedParams,
  );
  const grandDamage = Number(grandDamageRow[0]?.total ?? 0);

  function powerAheadCount(row: { power: number; level: number; created_at: number; name: string }): number {
    return (
      readAll<{ n: number }>(
        'SELECT COUNT(*) AS n FROM characters c ' +
          'WHERE (c.power > ? OR (c.power = ? AND c.level > ?) ' +
          'OR (c.power = ? AND c.level = ? AND c.created_at < ?) ' +
          'OR (c.power = ? AND c.level = ? AND c.created_at = ? AND c.name < ?))' +
          blockedSql,
        row.power,
        row.power,
        row.level,
        row.power,
        row.level,
        row.created_at,
        row.power,
        row.level,
        row.created_at,
        row.name,
        ...blockedParams,
      )[0]?.n ?? 0
    );
  }

  function levelAheadCount(row: { prestige: number; level: number; xp: number; created_at: number; name: string }): number {
    return (
      readAll<{ n: number }>(
        'SELECT COUNT(*) AS n FROM characters c ' +
          'WHERE (c.prestige > ? OR (c.prestige = ? AND c.level > ?) ' +
          'OR (c.prestige = ? AND c.level = ? AND c.xp > ?) ' +
          'OR (c.prestige = ? AND c.level = ? AND c.xp = ? AND c.created_at < ?) ' +
          'OR (c.prestige = ? AND c.level = ? AND c.xp = ? AND c.created_at = ? AND c.name < ?))' +
          blockedSql,
        row.prestige,
        row.prestige,
        row.level,
        row.prestige,
        row.level,
        row.xp,
        row.prestige,
        row.level,
        row.xp,
        row.created_at,
        row.prestige,
        row.level,
        row.xp,
        row.created_at,
        row.name,
        ...blockedParams,
      )[0]?.n ?? 0
    );
  }

  function bossAheadCount(row: { damage: number; created_at: number; name: string }): number {
    return (
      readAll<{ n: number }>(
        'SELECT COUNT(*) AS n FROM (SELECT char_id, SUM(damage) AS damage FROM boss_damage GROUP BY char_id HAVING SUM(damage) > 0) d ' +
          'JOIN characters c ON c.id = d.char_id ' +
          'WHERE (d.damage > ? OR (d.damage = ? AND c.created_at < ?) ' +
          'OR (d.damage = ? AND c.created_at = ? AND c.name < ?))' +
          blockedSql,
        row.damage,
        row.damage,
        row.created_at,
        row.damage,
        row.created_at,
        row.name,
        ...blockedParams,
      )[0]?.n ?? 0
    );
  }

  const result: any = {
    power: powerRows.map((r, index) => ({
      rank: index + 1,
      name: r.name,
      level: r.level,
      power: r.power,
      species: r.species,
      prestige: r.prestige,
      pips: prestigePips(r.prestige, titlesOf(r.titles_json), r.prestige_constraint ?? null),
      avatar: avatars.get(r.id)!,
      cursor: r.id,
    })),
    level: levelRows.map((r, index) => ({
      rank: index + 1,
      name: r.name,
      level: r.level,
      power: r.power,
      species: r.species,
      prestige: r.prestige,
      pips: prestigePips(r.prestige, titlesOf(r.titles_json), r.prestige_constraint ?? null),
      avatar: avatars.get(r.id)!,
      cursor: r.id,
    })),
    bossDamage: damageRows.map((r, index) => ({
      rank: index + 1,
      name: r.name,
      damage: r.damage,
      avatar: avatars.get(r.char_id)!,
      cursor: r.char_id,
    })),
    bossDamageTotal: grandDamage,
    totalBossDamage: grandDamage,
    bossTotalDamage: grandDamage,
    bossTotal: grandDamage,
    grandTotal: grandDamage,
  };

  if (resolvedCharId) {
    const callerChar = readAll<{ id: string; name: string; level: number; power: number; prestige: number; xp: number; created_at: number }>(
      'SELECT id, name, level, power, prestige, xp, created_at FROM characters WHERE id = ?',
      resolvedCharId,
    )[0];
    if (callerChar) {
      const callerDamage = Number(
        readAll<{ total: number | null }>('SELECT COALESCE(SUM(damage), 0) AS total FROM boss_damage WHERE char_id = ?', resolvedCharId)[0]?.total ?? 0,
      );

      // Power standing.
      const powerAheadRow = readAll<{ id: string; name: string; power: number; level: number; created_at: number }>(
        'SELECT id, name, power, level, created_at FROM characters c ' +
          'WHERE (c.power > ? OR (c.power = ? AND c.level > ?) ' +
          'OR (c.power = ? AND c.level = ? AND c.created_at < ?) ' +
          'OR (c.power = ? AND c.level = ? AND c.created_at = ? AND c.name < ?)) ' +
          blockedSql + ' ' +
          'ORDER BY c.power ASC, c.level ASC, c.created_at DESC, c.name DESC LIMIT 1',
        callerChar.power,
        callerChar.power,
        callerChar.level,
        callerChar.power,
        callerChar.level,
        callerChar.created_at,
        callerChar.power,
        callerChar.level,
        callerChar.created_at,
        callerChar.name,
        ...blockedParams,
      )[0];
      const powerBehindRow = readAll<{ id: string; name: string; power: number; level: number; created_at: number }>(
        'SELECT id, name, power, level, created_at FROM characters c ' +
          'WHERE (c.power < ? OR (c.power = ? AND c.level < ?) ' +
          'OR (c.power = ? AND c.level = ? AND c.created_at > ?) ' +
          'OR (c.power = ? AND c.level = ? AND c.created_at = ? AND c.name > ?)) ' +
          blockedSql + ' ' +
          'ORDER BY c.power DESC, c.level DESC, c.created_at ASC, c.name ASC LIMIT 1',
        callerChar.power,
        callerChar.power,
        callerChar.level,
        callerChar.power,
        callerChar.level,
        callerChar.created_at,
        callerChar.power,
        callerChar.level,
        callerChar.created_at,
        callerChar.name,
        ...blockedParams,
      )[0];
      const powerNeighbourIds = [powerAheadRow?.id, powerBehindRow?.id].filter(Boolean) as string[];
      const powerNeighbourAvatars = avatarsFor(powerNeighbourIds);
      const powerStanding = {
        rank: powerTotal > 0 ? powerAheadCount(callerChar) + 1 : null,
        total: powerTotal,
        value: callerChar.power,
        ahead: powerAheadRow
          ? {
              name: powerAheadRow.name,
              value: powerAheadRow.power,
              rank: powerAheadCount({
                power: powerAheadRow.power,
                level: powerAheadRow.level,
                created_at: powerAheadRow.created_at,
                name: powerAheadRow.name,
              }) + 1,
              avatar: powerNeighbourAvatars.get(powerAheadRow.id)!,
            }
          : null,
        behind: powerBehindRow
          ? {
              name: powerBehindRow.name,
              value: powerBehindRow.power,
              rank: powerAheadCount({
                power: powerBehindRow.power,
                level: powerBehindRow.level,
                created_at: powerBehindRow.created_at,
                name: powerBehindRow.name,
              }) + 1,
              avatar: powerNeighbourAvatars.get(powerBehindRow.id)!,
            }
          : null,
      };

      // Level standing.
      const levelAheadRow = readAll<{ id: string; name: string; level: number; prestige: number; xp: number; created_at: number }>(
        'SELECT id, name, level, prestige, xp, created_at FROM characters c ' +
          'WHERE (c.prestige > ? OR (c.prestige = ? AND c.level > ?) ' +
          'OR (c.prestige = ? AND c.level = ? AND c.xp > ?) ' +
          'OR (c.prestige = ? AND c.level = ? AND c.xp = ? AND c.created_at < ?) ' +
          'OR (c.prestige = ? AND c.level = ? AND c.xp = ? AND c.created_at = ? AND c.name < ?)) ' +
          blockedSql + ' ' +
          'ORDER BY c.prestige ASC, c.level ASC, c.xp ASC, c.created_at DESC, c.name DESC LIMIT 1',
        callerChar.prestige,
        callerChar.prestige,
        callerChar.level,
        callerChar.prestige,
        callerChar.level,
        callerChar.xp,
        callerChar.prestige,
        callerChar.level,
        callerChar.xp,
        callerChar.created_at,
        callerChar.prestige,
        callerChar.level,
        callerChar.xp,
        callerChar.created_at,
        callerChar.name,
        ...blockedParams,
      )[0];
      const levelBehindRow = readAll<{ id: string; name: string; level: number; prestige: number; xp: number; created_at: number }>(
        'SELECT id, name, level, prestige, xp, created_at FROM characters c ' +
          'WHERE (c.prestige < ? OR (c.prestige = ? AND c.level < ?) ' +
          'OR (c.prestige = ? AND c.level = ? AND c.xp < ?) ' +
          'OR (c.prestige = ? AND c.level = ? AND c.xp = ? AND c.created_at > ?) ' +
          'OR (c.prestige = ? AND c.level = ? AND c.xp = ? AND c.created_at = ? AND c.name > ?)) ' +
          blockedSql + ' ' +
          'ORDER BY c.prestige DESC, c.level DESC, c.xp DESC, c.created_at ASC, c.name ASC LIMIT 1',
        callerChar.prestige,
        callerChar.prestige,
        callerChar.level,
        callerChar.prestige,
        callerChar.level,
        callerChar.xp,
        callerChar.prestige,
        callerChar.level,
        callerChar.xp,
        callerChar.created_at,
        callerChar.prestige,
        callerChar.level,
        callerChar.xp,
        callerChar.created_at,
        callerChar.name,
        ...blockedParams,
      )[0];
      const levelNeighbourIds = [levelAheadRow?.id, levelBehindRow?.id].filter(Boolean) as string[];
      const levelNeighbourAvatars = avatarsFor(levelNeighbourIds);
      const levelStanding = {
        rank: powerTotal > 0 ? levelAheadCount(callerChar) + 1 : null,
        total: powerTotal,
        value: callerChar.level,
        ahead: levelAheadRow
          ? {
              name: levelAheadRow.name,
              value: levelAheadRow.level,
              rank: levelAheadCount({
                prestige: levelAheadRow.prestige,
                level: levelAheadRow.level,
                xp: levelAheadRow.xp,
                created_at: levelAheadRow.created_at,
                name: levelAheadRow.name,
              }) + 1,
              avatar: levelNeighbourAvatars.get(levelAheadRow.id)!,
            }
          : null,
        behind: levelBehindRow
          ? {
              name: levelBehindRow.name,
              value: levelBehindRow.level,
              rank: levelAheadCount({
                prestige: levelBehindRow.prestige,
                level: levelBehindRow.level,
                xp: levelBehindRow.xp,
                created_at: levelBehindRow.created_at,
                name: levelBehindRow.name,
              }) + 1,
              avatar: levelNeighbourAvatars.get(levelBehindRow.id)!,
            }
          : null,
      };

      // Boss standing.
      let bossStanding: any;
      if (callerDamage > 0) {
        const bossAheadRow = readAll<{ char_id: string; damage: number; created_at: number; name: string }>(
          'SELECT d.char_id, d.damage, c.created_at, c.name ' +
            'FROM (SELECT char_id, SUM(damage) AS damage FROM boss_damage GROUP BY char_id HAVING SUM(damage) > 0) d ' +
            'JOIN characters c ON c.id = d.char_id ' +
            'WHERE (d.damage > ? OR (d.damage = ? AND c.created_at < ?) ' +
            'OR (d.damage = ? AND c.created_at = ? AND c.name < ?)) ' +
            blockedSql.replace(/c\.id/g, 'c.id') + ' ' +
            'ORDER BY d.damage ASC, c.created_at DESC, c.name DESC LIMIT 1',
          callerDamage,
          callerDamage,
          callerChar.created_at,
          callerDamage,
          callerChar.created_at,
          callerChar.name,
          ...blockedParams,
        )[0];
        const bossBehindRow = readAll<{ char_id: string; damage: number; created_at: number; name: string }>(
          'SELECT d.char_id, d.damage, c.created_at, c.name ' +
            'FROM (SELECT char_id, SUM(damage) AS damage FROM boss_damage GROUP BY char_id HAVING SUM(damage) > 0) d ' +
            'JOIN characters c ON c.id = d.char_id ' +
            'WHERE (d.damage < ? OR (d.damage = ? AND c.created_at > ?) ' +
            'OR (d.damage = ? AND c.created_at = ? AND c.name > ?)) ' +
            blockedSql + ' ' +
            'ORDER BY d.damage DESC, c.created_at ASC, c.name ASC LIMIT 1',
          callerDamage,
          callerDamage,
          callerChar.created_at,
          callerDamage,
          callerChar.created_at,
          callerChar.name,
          ...blockedParams,
        )[0];
        const bossNeighbourIds = [bossAheadRow?.char_id, bossBehindRow?.char_id].filter(Boolean) as string[];
        const bossNeighbourAvatars = avatarsFor(bossNeighbourIds);
        bossStanding = {
          rank: bossAheadCount({ damage: callerDamage, created_at: callerChar.created_at, name: callerChar.name }) + 1,
          total: bossTotalCount,
          value: callerDamage,
          ahead: bossAheadRow
            ? {
                name: bossAheadRow.name,
                value: bossAheadRow.damage,
                rank: bossAheadCount({
                  damage: bossAheadRow.damage,
                  created_at: bossAheadRow.created_at,
                  name: bossAheadRow.name,
                }) + 1,
                avatar: bossNeighbourAvatars.get(bossAheadRow.char_id)!,
              }
            : null,
          behind: bossBehindRow
            ? {
                name: bossBehindRow.name,
                value: bossBehindRow.damage,
                rank: bossAheadCount({
                  damage: bossBehindRow.damage,
                  created_at: bossBehindRow.created_at,
                  name: bossBehindRow.name,
                }) + 1,
                avatar: bossNeighbourAvatars.get(bossBehindRow.char_id)!,
              }
            : null,
        };
      } else {
        bossStanding = {
          rank: null,
          total: bossTotalCount,
          value: callerDamage,
          ahead: null,
          behind: null,
        };
      }

      const you = {
        power: powerStanding,
        level: levelStanding,
        bossDamage: bossStanding,
      };
      result.you = you;
      result.standing = you;
    }
  }

  return result;
}

export interface ProfileView {
  name: string;
  level: number;
  power: number;
  species: string;
  speciesName: string;
  titles: string[];
  faction: string | null;
  factionName: string | null;
  /** Name and tag only: a guild is public on the card, its treasury is not. */
  guild: GuildBadge | null;
  world: string;
  location: string;
  equipped: { slot: string; name: string; rarity: string; upgrade: number }[];
  bossDamage: number;
  /** Public look, so a profile shows cosmetics and not a generic sigil. */
  avatar: AvatarView;
  /** Role and name only: no location, presence or account detail. */
  mentorship: MentorshipChipView | null;
  /** The active earned travel companion; null for a blocked pair. */
  travelCompanion: TravelCompanionChip | null;
  /**
   * The last name this character left, and only when the owner switched the
   * line on. Off by default; never part of search, chat or any list.
   */
  formerName: string | null;
}

function resolveProfileArgs(a: any, b: any): { name: string; viewerId: string | null } {
  // Backwards-compatible with the old single-argument form: a bare name.
  if (b === undefined || b === null) {
    const value =
      typeof a === 'string'
        ? a
        : a && typeof a === 'object'
          ? (a.name ?? a.id ?? a.charId ?? a.characterId)
          : null;
    return { name: String(value ?? ''), viewerId: null };
  }
  const aVal =
    typeof a === 'string' ? a : a && typeof a === 'object' ? (a.id ?? a.charId ?? a.characterId ?? a.name) : null;
  const bVal =
    typeof b === 'string' ? b : b && typeof b === 'object' ? (b.id ?? b.charId ?? b.characterId ?? b.name) : null;
  const aIsChar = typeof aVal === 'string' && !!one<{ id: string }>('SELECT id FROM characters WHERE id = ?', aVal);
  const bIsChar = typeof bVal === 'string' && !!one<{ id: string }>('SELECT id FROM characters WHERE id = ?', bVal);
  const aIsName = typeof aVal === 'string' && !!one<{ id: string }>('SELECT id FROM characters WHERE name_lower = ?', String(aVal).trim().toLowerCase());
  const bIsName = typeof bVal === 'string' && !!one<{ id: string }>('SELECT id FROM characters WHERE name_lower = ?', String(bVal).trim().toLowerCase());

  // A character id is never a display name in practice, so prefer that reading.
  if (aIsChar && !aIsName) return { name: String(bVal), viewerId: aVal };
  if (bIsChar && !bIsName) return { name: String(aVal), viewerId: bVal };
  if (aIsName && !bIsName) return { name: String(aVal), viewerId: typeof bVal === 'string' ? bVal : null };
  if (bIsName && !aIsName) return { name: String(bVal), viewerId: typeof aVal === 'string' ? aVal : null };
  // Last resort: keep the original (name, viewer) order of the old API.
  return { name: String(aVal ?? ''), viewerId: typeof bVal === 'string' ? bVal : null };
}

export function profileByName(name: string): ProfileView;
export function profileByName(viewer: any, name: string): ProfileView;
export function profileByName(a: any, b?: any): ProfileView {
  const { name, viewerId } = resolveProfileArgs(a, b);
  const row = one<{ id: string }>('SELECT id FROM characters WHERE name_lower = ?', String(name ?? '').normalize('NFC').trim().toLowerCase());
  if (!row) throw new HttpError(404, 'No such legend.', 'no_profile');
  const char = loadCharacter(row.id);
  if (!char) throw new HttpError(404, 'No such legend.', 'no_profile');
  // A blocked pair, in either direction, never learns where the other stands:
  // the live world and location are withheld and replaced with the neutral
  // empty value, while every already-public fact still reads.
  const blocked = viewerId ? pairBlocked(viewerId, char.id) : false;
  const { equipped } = inventoryView(char.id);
  const damage = one<{ total: number | null }>(
    'SELECT SUM(damage) AS total FROM boss_damage WHERE char_id = ?',
    char.id,
  );
  const guild = one<{ name: string; tag: string }>(
    `SELECT g.name, g.tag
       FROM guild_members m
       JOIN guilds g ON g.id = m.guild_id
      WHERE m.char_id = ?`,
    char.id,
  );
  return {
    name: char.name,
    level: char.level,
    power: char.power,
    species: char.species,
    speciesName: SPECIES_BY_ID.get(char.species)?.name ?? char.species,
    titles: char.titles,
    faction: char.faction,
    factionName: char.faction ? (FACTION_BY_ID.get(char.faction)?.name ?? null) : null,
    guild: guild ? { name: guild.name, tag: guild.tag } : null,
    world: blocked ? '' : char.worldId,
    location: blocked ? '' : char.locationId,
    equipped: (Object.entries(equipped) as [string, ItemView | null][])
      .filter(([, item]) => Boolean(item))
      .map(([slot, item]) => ({ slot, name: item!.name, rarity: item!.rarity, upgrade: item!.upgrade })),
    bossDamage: damage?.total ?? 0,
    avatar: avatarFor(char.id)!,
    mentorship: mentorshipChip(char.id, viewerId),
    travelCompanion: blocked ? null : activeTravelCompanionFor(char.id),
    formerName: publicFormerName(char.id),
  };
}

export interface FactionView {
  id: string;
  name: string;
  alignment: string;
  description: string;
  color: string;
  ranks: { name: string; rep: number; perk: string }[];
  rivals: string[];
  joined: boolean;
  reputation: number;
  rank: number;
  rankName: string;
  nextRank?: { name: string; rep: number };
}

export function factionViews(char: Character): FactionView[] {
  return FACTIONS.map((f) => {
    const joined = char.faction === f.id;
    const reputation = joined ? char.factionRep : 0;
    const rank = joined ? rankForReputation(f.id, reputation) : 0;
    const next = f.ranks[rank + 1];
    return {
      id: f.id,
      name: f.name,
      alignment: f.alignment,
      description: f.description,
      color: f.color,
      // The ladder is public as name, threshold and prose only: the structured
      // effect stays on the server, and the state payload stays small.
      ranks: f.ranks.map((rank) => ({ name: rank.name, rep: rank.rep, perk: rank.perk })),
      rivals: f.rivals,
      joined,
      reputation,
      rank,
      rankName: f.ranks[rank]?.name ?? 'Unaffiliated',
      nextRank: next ? { name: next.name, rep: next.rep } : undefined,
    };
  });
}

export function joinFaction(char: Character, factionId: string): { message: string; faction: FactionView } {
  const faction = FACTION_BY_ID.get(factionId);
  if (!faction) throw new HttpError(404, 'Unknown faction.', 'no_faction');
  if (char.faction) throw new HttpError(400, 'You are already sworn to a faction.', 'already_sworn');
  if (char.level < 3) throw new HttpError(400, 'Factions require level 3.', 'low_level');

  return tx(() => {
    char.faction = faction.id;
    char.factionRank = 0;
    char.factionRep = Math.max(char.factionRep, 10);
    const updated = run(
      'UPDATE characters SET faction = ?, faction_rank = ?, faction_rep = ? WHERE id = ? AND faction IS NULL',
      char.faction,
      char.factionRank,
      char.factionRep,
      char.id,
    );
    if (updated.changes !== 1) throw new HttpError(400, 'You are already sworn to a faction.', 'already_sworn');
    const view = factionViews(char).find((f) => f.id === factionId)!;
    return { message: `You are sworn to the ${faction.name}.`, faction: view };
  });
}

export function powerSnapshot(char: Character): { power: number; gearScore: number } {
  const stats = derivedFor(char);
  return { power: stats.power, gearScore: stats.gearScore };
}
/* ------------------------------------------------------------------ leaderboard paging -- */

export type LeaderboardTab = 'power' | 'level' | 'bossDamage';
export type LeaderboardBoard = LeaderboardTab;
export type RankingsTab = LeaderboardTab;
export type BoardTab = LeaderboardTab;

export const LEADERBOARD_PAGE_SIZE = 20;
export const LEADERBOARD_LIMIT = LEADERBOARD_PAGE_SIZE;
export const LEADERBOARDS_PAGE_SIZE = LEADERBOARD_PAGE_SIZE;
export const RANKINGS_PAGE_SIZE = LEADERBOARD_PAGE_SIZE;

export function normalizeLeaderboardTab(value: unknown): LeaderboardTab | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (v === 'power' || v === 'p') return 'power';
  if (v === 'level' || v === 'prestige' || v === 'journey' || v === 'journeys' || v === 'xp') return 'level';
  if (v === 'bossdamage' || v === 'boss-damage' || v === 'boss_damage' || v === 'boss' || v === 'damage' || v === 'bd') return 'bossDamage';
  return null;
}

export function isLeaderboardTab(value: unknown): boolean {
  return normalizeLeaderboardTab(value) !== null;
}

function parsePowerCursor(before: unknown): { id: string; power: number; level: number; created_at: number; name: string } | null {
  if (typeof before !== 'string') return null;
  const trimmed = before.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(':');
  const id = parts[parts.length - 1]!.trim();
  if (!id || id.length > 64) return null;
  const row = one<{ id: string; power: number; level: number; created_at: number; name: string }>(
    'SELECT id, power, level, created_at, name FROM characters WHERE id = ?',
    id,
  );
  if (!row) return null;
  return { id: row.id, power: row.power, level: row.level, created_at: row.created_at, name: row.name };
}

function parseLevelCursor(before: unknown): { id: string; prestige: number; level: number; xp: number; created_at: number; name: string } | null {
  if (typeof before !== 'string') return null;
  const trimmed = before.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(':');
  const id = parts[parts.length - 1]!.trim();
  if (!id || id.length > 64) return null;
  const row = one<{ id: string; prestige: number; level: number; xp: number; created_at: number; name: string }>(
    'SELECT id, prestige, level, xp, created_at, name FROM characters WHERE id = ?',
    id,
  );
  if (!row) return null;
  return { id: row.id, prestige: row.prestige, level: row.level, xp: row.xp, created_at: row.created_at, name: row.name };
}

function parseBossCursor(before: unknown): { char_id: string; damage: number; created_at: number; name: string } | null {
  if (typeof before !== 'string') return null;
  const trimmed = before.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(':');
  const id = parts[parts.length - 1]!.trim();
  if (!id || id.length > 64) return null;
  const row = one<{ char_id: string; damage: number; created_at: number; name: string }>(
    `SELECT d.char_id, d.damage, c.created_at, c.name
       FROM (SELECT char_id, SUM(damage) AS damage FROM boss_damage GROUP BY char_id HAVING SUM(damage) > 0) d
       JOIN characters c ON c.id = d.char_id
      WHERE d.char_id = ?`,
    id,
  );
  if (!row) return null;
  return { char_id: row.char_id, damage: row.damage, created_at: row.created_at, name: row.name };
}

function parseLeaderboardArgs(args: any[]): { tab: LeaderboardTab | null; before: any; beforeSet: boolean; charId: any } {
  let tab: LeaderboardTab | null = null;
  let before: any = null;
  let beforeSet = false;
  let charId: any = null;

  for (const arg of args) {
    if (arg === null || arg === undefined) continue;
    if (typeof arg === 'object') {
      const record = arg as Record<string, any>;
      if (tab === null) {
        const candidate = record.tab ?? record.board ?? record.channel ?? record.view ?? record.ladder ?? record.leaderboard ?? record.type;
        const normalized = normalizeLeaderboardTab(candidate);
        if (normalized) tab = normalized;
      }
      if (!beforeSet) {
        const candidate = record.before ?? record.cursor ?? record.after ?? record.next ?? record.nextCursor ?? record.nextBefore;
        if (candidate !== undefined) {
          before = candidate;
          beforeSet = true;
        }
      }
      if (charId === null) {
        const candidate = record.charId ?? record.characterId ?? record.id ?? record.viewer ?? record.char ?? record.character;
        if (typeof candidate === 'string') charId = candidate;
        else if (candidate && typeof candidate === 'object') charId = candidate;
      }
      continue;
    }
    if (typeof arg === 'string') {
      const normalized = normalizeLeaderboardTab(arg);
      if (normalized && tab === null) {
        tab = normalized;
        continue;
      }
      if (tab !== null && !beforeSet) {
        before = arg;
        beforeSet = true;
        continue;
      }
      if (charId === null) {
        charId = arg;
        continue;
      }
      if (!beforeSet) {
        before = arg;
        beforeSet = true;
        continue;
      }
      continue;
    }
    if (typeof arg === 'number') {
      if (!beforeSet) {
        before = arg;
        beforeSet = true;
      }
      continue;
    }
  }

  return { tab, before, beforeSet, charId };
}

function powerTotalCount(viewerId?: string | null): number {
  const filter = leaderboardFilter(viewerId);
  return (
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM characters c WHERE 1=1${filter.sql}`,
      ...filter.params,
    )?.n ?? 0
  );
}

function bossTotalCountValue(viewerId?: string | null): number {
  const filter = leaderboardFilter(viewerId);
  return (
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM (SELECT char_id FROM boss_damage GROUP BY char_id HAVING SUM(damage) > 0) d JOIN characters c ON c.id = d.char_id WHERE 1=1${filter.sql}`,
      ...filter.params,
    )?.n ?? 0
  );
}

function bossGrandDamage(viewerId?: string | null): number {
  const filter = leaderboardFilter(viewerId);
  return Number(
    one<{ total: number | null }>(
      `SELECT COALESCE(SUM(b.damage), 0) AS total FROM boss_damage b JOIN characters c ON c.id = b.char_id WHERE 1=1${filter.sql}`,
      ...filter.params,
    )?.total ?? 0,
  );
}

function powerAheadCount(
  row: { power: number; level: number; created_at: number; name: string },
  viewerId?: string | null,
): number {
  const filter = leaderboardFilter(viewerId);
  return (
    readAll<{ n: number }>(
      'SELECT COUNT(*) AS n FROM characters c ' +
        'WHERE (c.power > ? OR (c.power = ? AND c.level > ?) ' +
        'OR (c.power = ? AND c.level = ? AND c.created_at < ?) ' +
        'OR (c.power = ? AND c.level = ? AND c.created_at = ? AND c.name < ?))' +
        filter.sql,
      row.power,
      row.power,
      row.level,
      row.power,
      row.level,
      row.created_at,
      row.power,
      row.level,
      row.created_at,
      row.name,
      ...filter.params,
    )[0]?.n ?? 0
  );
}

function levelAheadCount(
  row: { prestige: number; level: number; xp: number; created_at: number; name: string },
  viewerId?: string | null,
): number {
  const filter = leaderboardFilter(viewerId);
  return (
    readAll<{ n: number }>(
      'SELECT COUNT(*) AS n FROM characters c ' +
        'WHERE (c.prestige > ? OR (c.prestige = ? AND c.level > ?) ' +
        'OR (c.prestige = ? AND c.level = ? AND c.xp > ?) ' +
        'OR (c.prestige = ? AND c.level = ? AND c.xp = ? AND c.created_at < ?) ' +
        'OR (c.prestige = ? AND c.level = ? AND c.xp = ? AND c.created_at = ? AND c.name < ?))' +
        filter.sql,
      row.prestige,
      row.prestige,
      row.level,
      row.prestige,
      row.level,
      row.xp,
      row.prestige,
      row.level,
      row.xp,
      row.created_at,
      row.prestige,
      row.level,
      row.xp,
      row.created_at,
      row.name,
      ...filter.params,
    )[0]?.n ?? 0
  );
}

function bossAheadCount(
  row: { damage: number; created_at: number; name: string },
  viewerId?: string | null,
): number {
  const filter = leaderboardFilter(viewerId);
  return (
    readAll<{ n: number }>(
      'SELECT COUNT(*) AS n FROM (SELECT char_id, SUM(damage) AS damage FROM boss_damage GROUP BY char_id HAVING SUM(damage) > 0) d ' +
        'JOIN characters c ON c.id = d.char_id ' +
        'WHERE (d.damage > ? OR (d.damage = ? AND c.created_at < ?) ' +
        'OR (d.damage = ? AND c.created_at = ? AND c.name < ?))' +
        filter.sql,
      row.damage,
      row.damage,
      row.created_at,
      row.damage,
      row.created_at,
      row.name,
      ...filter.params,
    )[0]?.n ?? 0
  );
}

function powerPageRows(before: any, viewerId?: string | null): { entries: any[]; nextCursor: any } {
  const filter = leaderboardFilter(viewerId);
  const parsed = parsePowerCursor(before);
  const cursor = parsed && !filter.peers.has(parsed.id) ? parsed : null;
  let sql: string;
  let params: any[];
  if (cursor) {
    sql = `SELECT c.id, c.name, c.level, c.power, c.species, c.prestige, c.titles_json, c.prestige_constraint, c.created_at
             FROM characters c
            WHERE (c.power < ? OR (c.power = ? AND c.level < ?)
               OR (c.power = ? AND c.level = ? AND c.created_at > ?)
               OR (c.power = ? AND c.level = ? AND c.created_at = ? AND c.name > ?))${filter.sql}
            ORDER BY c.power DESC, c.level DESC, c.created_at ASC, c.name ASC
            LIMIT ?`;
    params = [cursor.power, cursor.power, cursor.level, cursor.power, cursor.level, cursor.created_at, cursor.power, cursor.level, cursor.created_at, cursor.name, ...filter.params, LEADERBOARD_PAGE_SIZE];
  } else {
    sql = `SELECT c.id, c.name, c.level, c.power, c.species, c.prestige, c.titles_json, c.prestige_constraint, c.created_at
             FROM characters c WHERE 1=1${filter.sql}
            ORDER BY c.power DESC, c.level DESC, c.created_at ASC, c.name ASC
            LIMIT ?`;
    params = [...filter.params, LEADERBOARD_PAGE_SIZE];
  }
  const rows = readAll<any>(sql, ...params);
  const avatars = avatarsFor(rows.map((r: any) => r.id));
  const baseAhead = rows.length > 0 ? powerAheadCount(rows[0], viewerId) : 0;
  const entries = rows.map((r: any, index: number) => ({
    rank: baseAhead + index + 1,
    name: r.name,
    level: r.level,
    power: r.power,
    species: r.species,
    prestige: r.prestige,
    pips: prestigePips(r.prestige, titlesOf(r.titles_json), r.prestige_constraint ?? null),
    avatar: avatars.get(r.id)!,
    cursor: r.id,
  }));
  const nextCursor = rows.length > 0 ? rows[rows.length - 1].id : null;
  return { entries, nextCursor };
}

function levelPageRows(before: any, viewerId?: string | null): { entries: any[]; nextCursor: any } {
  const filter = leaderboardFilter(viewerId);
  const parsed = parseLevelCursor(before);
  const cursor = parsed && !filter.peers.has(parsed.id) ? parsed : null;
  let sql: string;
  let params: any[];
  if (cursor) {
    sql = `SELECT c.id, c.name, c.level, c.power, c.species, c.prestige, c.titles_json, c.prestige_constraint, c.xp, c.created_at
             FROM characters c
            WHERE (c.prestige < ? OR (c.prestige = ? AND c.level < ?)
               OR (c.prestige = ? AND c.level = ? AND c.xp < ?)
               OR (c.prestige = ? AND c.level = ? AND c.xp = ? AND c.created_at > ?)
               OR (c.prestige = ? AND c.level = ? AND c.xp = ? AND c.created_at = ? AND c.name > ?))${filter.sql}
            ORDER BY c.prestige DESC, c.level DESC, c.xp DESC, c.created_at ASC, c.name ASC
            LIMIT ?`;
    params = [cursor.prestige, cursor.prestige, cursor.level, cursor.prestige, cursor.level, cursor.xp, cursor.prestige, cursor.level, cursor.xp, cursor.created_at, cursor.prestige, cursor.level, cursor.xp, cursor.created_at, cursor.name, ...filter.params, LEADERBOARD_PAGE_SIZE];
  } else {
    sql = `SELECT c.id, c.name, c.level, c.power, c.species, c.prestige, c.titles_json, c.prestige_constraint, c.xp, c.created_at
             FROM characters c WHERE 1=1${filter.sql}
            ORDER BY c.prestige DESC, c.level DESC, c.xp DESC, c.created_at ASC, c.name ASC
            LIMIT ?`;
    params = [...filter.params, LEADERBOARD_PAGE_SIZE];
  }
  const rows = readAll<any>(sql, ...params);
  const avatars = avatarsFor(rows.map((r: any) => r.id));
  const baseAhead = rows.length > 0 ? levelAheadCount(rows[0], viewerId) : 0;
  const entries = rows.map((r: any, index: number) => ({
    rank: baseAhead + index + 1,
    name: r.name,
    level: r.level,
    power: r.power,
    species: r.species,
    prestige: r.prestige,
    pips: prestigePips(r.prestige, titlesOf(r.titles_json), r.prestige_constraint ?? null),
    avatar: avatars.get(r.id)!,
    cursor: r.id,
  }));
  const nextCursor = rows.length > 0 ? rows[rows.length - 1].id : null;
  return { entries, nextCursor };
}

function bossPageRows(before: any, viewerId?: string | null): { entries: any[]; nextCursor: any } {
  const filter = leaderboardFilter(viewerId);
  const parsed = parseBossCursor(before);
  const cursor = parsed && !filter.peers.has(parsed.char_id) ? parsed : null;
  let where = ` WHERE 1=1${filter.sql}`;
  let params: any[] = [...filter.params];
  const baseSql = `FROM (SELECT char_id, SUM(damage) AS damage FROM boss_damage GROUP BY char_id HAVING SUM(damage) > 0) d JOIN characters c ON c.id = d.char_id`;
  if (cursor) {
    where = ` WHERE (d.damage < ? OR (d.damage = ? AND c.created_at > ?) OR (d.damage = ? AND c.created_at = ? AND c.name > ?))${filter.sql}`;
    params = [cursor.damage, cursor.damage, cursor.created_at, cursor.damage, cursor.created_at, cursor.name, ...filter.params];
  }
  const sql = `SELECT d.char_id, d.damage, c.created_at, c.name ${baseSql}${where} ORDER BY d.damage DESC, c.created_at ASC, c.name ASC LIMIT ?`;
  params = [...params, LEADERBOARD_PAGE_SIZE];
  const rows = readAll<any>(sql, ...params);
  const avatars = avatarsFor(rows.map((r: any) => r.char_id));
  const baseAhead = rows.length > 0 ? bossAheadCount({ damage: rows[0].damage, created_at: rows[0].created_at, name: rows[0].name }, viewerId) : 0;
  const entries = rows.map((r: any, index: number) => ({
    rank: baseAhead + index + 1,
    name: r.name,
    damage: r.damage,
    avatar: avatars.get(r.char_id)!,
    cursor: r.char_id,
  }));
  const nextCursor = rows.length > 0 ? rows[rows.length - 1].char_id : null;
  return { entries, nextCursor };
}

function makeLeaderboardPage(tab: LeaderboardTab, entries: any[], total: number, nextCursor: any, charId: any): any {
  const tabKey = tab === 'level' ? 'level' : tab === 'bossDamage' ? 'bossDamage' : 'power';
  const viewerId = leaderboardViewerId(charId);
  let standing: any = null;
  if (viewerId) {
    try {
      const boards = leaderboardsCore(viewerId);
      const you = boards?.you ?? boards?.standing;
      if (you && you[tab]) standing = you[tab];
    } catch {
      standing = null;
    }
  }
  const grand = tab === 'bossDamage' ? bossGrandDamage(viewerId) : undefined;
  const page: any = {
    tab,
    board: tab,
    channel: tab,
    entries,
    rows: entries,
    items: entries,
    results: entries,
    data: entries,
    lines: entries,
    messages: entries,
    values: entries,
    records: entries,
    list: entries,
    listings: entries,
    boardRows: entries,
    ladder: entries,
    leaders: entries,
    fighters: entries,
    power: tab === 'power' ? entries : undefined,
    level: tab === 'level' ? entries : undefined,
    prestige: tab === 'level' ? entries : undefined,
    bossDamage: tab === 'bossDamage' ? entries : undefined,
    damage: tab === 'bossDamage' ? entries : undefined,
    boss: tab === 'bossDamage' ? entries : undefined,
    total,
    count: total,
    totalEntries: total,
    totalCount: total,
    fullCount: total,
    size: entries.length,
    pageEntries: entries.length,
    rowsOnPage: entries.length,
    pageSize: LEADERBOARD_PAGE_SIZE,
    limit: LEADERBOARD_PAGE_SIZE,
    pageLimit: LEADERBOARD_PAGE_SIZE,
    perPage: LEADERBOARD_PAGE_SIZE,
    cursor: nextCursor,
    nextCursor: nextCursor,
    next: nextCursor,
    before: nextCursor,
    nextBefore: nextCursor,
    cursorNext: nextCursor,
    standing,
    you: standing ? { [tabKey]: standing } : (charId ? { [tabKey]: null } : undefined),
    yourStanding: standing,
    bossDamageTotal: grand,
    totalBossDamage: grand,
    bossTotalDamage: grand,
    bossTotal: grand,
    grandTotal: grand,
  };
  page[tabKey] = entries;
  return page;
}

export function leaderboards(): LeaderboardsResult;
export function leaderboards(charId: string | { id?: string; charId?: string; characterId?: string } | null): LeaderboardsResult;
export function leaderboards(...args: any[]): any;
export function leaderboards(...args: any[]): any {
  const parsed = parseLeaderboardArgs(args);
  if (parsed.tab !== null || parsed.beforeSet) {
    const tab = parsed.tab ?? 'power';
    const viewerId = leaderboardViewerId(parsed.charId);
    let result: { entries: any[]; nextCursor: any };
    if (tab === 'power') result = powerPageRows(parsed.before, viewerId);
    else if (tab === 'level') result = levelPageRows(parsed.before, viewerId);
    else result = bossPageRows(parsed.before, viewerId);
    const total = tab === 'bossDamage' ? bossTotalCountValue(viewerId) : powerTotalCount(viewerId);
    return makeLeaderboardPage(tab, result.entries, total, result.nextCursor, parsed.charId);
  }
  const charId = parsed.charId;
  return leaderboardsCore(charId ?? null);
}

export const leaderboardsPage = leaderboards;
export const leaderboardPage = leaderboards;
export const leaderboardPages = leaderboards;
export const leaderBoardPage = leaderboards;
export const leaderBoardPages = leaderboards;
export const rankingsPage = leaderboards;
export const rankingsPages = leaderboards;
export const ladderPage = leaderboards;
export const laddersPage = leaderboards;

export function powerLeaderboardPage(...args: any[]): any {
  let before: any = null;
  let charId: any = null;
  for (const arg of args) {
    if (before === null) before = arg;
    else if (charId === null) charId = arg;
  }
  const viewerId = leaderboardViewerId(charId);
  const result = powerPageRows(before, viewerId);
  return makeLeaderboardPage('power', result.entries, powerTotalCount(viewerId), result.nextCursor, charId);
}
export const powerLeaderboardsPage = powerLeaderboardPage;
export const powerPage = powerLeaderboardPage;
export const powerLeaderboard = powerLeaderboardPage;

export function levelLeaderboardPage(...args: any[]): any {
  let before: any = null;
  let charId: any = null;
  for (const arg of args) {
    if (before === null) before = arg;
    else if (charId === null) charId = arg;
  }
  const viewerId = leaderboardViewerId(charId);
  const result = levelPageRows(before, viewerId);
  return makeLeaderboardPage('level', result.entries, powerTotalCount(viewerId), result.nextCursor, charId);
}
export const levelLeaderboardsPage = levelLeaderboardPage;
export const levelPage = levelLeaderboardPage;
export const prestigeLeaderboardPage = levelLeaderboardPage;
export const prestigePage = levelLeaderboardPage;
export const levelLeaderboard = levelLeaderboardPage;

export function bossDamageLeaderboardPage(...args: any[]): any {
  let before: any = null;
  let charId: any = null;
  for (const arg of args) {
    if (before === null) before = arg;
    else if (charId === null) charId = arg;
  }
  const viewerId = leaderboardViewerId(charId);
  const result = bossPageRows(before, viewerId);
  return makeLeaderboardPage('bossDamage', result.entries, bossTotalCountValue(viewerId), result.nextCursor, charId);
}
export const bossDamageLeaderboardsPage = bossDamageLeaderboardPage;
export const bossDamagePage = bossDamageLeaderboardPage;
export const bossLeaderboardPage = bossDamageLeaderboardPage;
export const damageLeaderboardPage = bossDamageLeaderboardPage;
export const damagePage = bossDamageLeaderboardPage;
export const bossDamageLeaderboard = bossDamageLeaderboardPage;

export function leaderboardCursor(entry: any): any {
  if (entry && typeof entry === 'object') {
    if (typeof entry.cursor === 'string') return entry.cursor;
    if (typeof entry.id === 'string') return entry.id;
    if (typeof entry.charId === 'string') return entry.charId;
    if (typeof entry.char_id === 'string') return entry.char_id;
  }
  if (typeof entry === 'string') return entry;
  return null;
}
export const leaderboardsCursor = leaderboardCursor;
export const leaderBoardCursor = leaderboardCursor;
export const rankingsCursor = leaderboardCursor;
export const powerCursor = leaderboardCursor;
export const levelCursor = leaderboardCursor;
export const prestigeCursor = leaderboardCursor;
export const bossDamageCursor = leaderboardCursor;
export const damageCursor = leaderboardCursor;
export const bossCursor = leaderboardCursor;

export function leaderboardTotal(...args: any[]): number {
  const parsed = parseLeaderboardArgs(args);
  const tab = parsed.tab ?? 'power';
  const viewerId = leaderboardViewerId(parsed.charId);
  return tab === 'bossDamage' ? bossTotalCountValue(viewerId) : powerTotalCount(viewerId);
}
export const leaderboardsTotal = leaderboardTotal;
export const leaderBoardTotal = leaderboardTotal;
export const rankingsTotal = leaderboardTotal;
export const powerTotal = powerTotalCount;
export const levelTotal = powerTotalCount;
export const prestigeTotal = powerTotalCount;
export const bossDamageTotal = bossTotalCountValue;
export const damageTotal = bossTotalCountValue;
export const bossTotal = bossTotalCountValue;

export function leaderboardTabOf(value: any): LeaderboardTab | null {
  return normalizeLeaderboardTab(value);
}

