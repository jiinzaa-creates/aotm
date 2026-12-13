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
import type { GuildBadge } from './playersearch.ts';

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

export function leaderboards(): {
  power: LeaderboardEntry[];
  level: LeaderboardEntry[];
  bossDamage: { rank: number; name: string; damage: number; avatar: AvatarView }[];
} {
  // Public snapshots may lag a write by one replica interval; they never include
  // the caller's private state, so they are safe to serve from a read replica.
  const powerRows = readAll<{
    id: string;
    name: string;
    level: number;
    power: number;
    species: string;
    prestige: number;
  }>('SELECT id, name, level, power, species, prestige FROM characters ORDER BY power DESC, level DESC LIMIT 20');
  // A second journey is a greater deed than a first-level walk, so the level
  // board sorts journeys first and says so above the table.
  const levelRows = readAll<{
    id: string;
    name: string;
    level: number;
    power: number;
    species: string;
    prestige: number;
  }>(
    'SELECT id, name, level, power, species, prestige FROM characters ORDER BY prestige DESC, level DESC, xp DESC LIMIT 20',
  );
  const damageRows = readAll<{ char_id: string; damage: number }>(
    'SELECT char_id, SUM(damage) AS damage FROM boss_damage GROUP BY char_id ORDER BY damage DESC LIMIT 20',
  );
  // One read for every name on every board, so a full ladder is still two queries.
  const avatars = avatarsFor([
    ...new Set([...powerRows.map((r) => r.id), ...levelRows.map((r) => r.id), ...damageRows.map((r) => r.char_id)]),
  ]);
  return {
    power: powerRows.map((r, i) => ({
      rank: i + 1,
      name: r.name,
      level: r.level,
      power: r.power,
      species: r.species,
      prestige: r.prestige,
      pips: prestigePips(r.prestige, [], null),
      avatar: avatars.get(r.id)!,
    })),
    level: levelRows.map((r, i) => ({
      rank: i + 1,
      name: r.name,
      level: r.level,
      power: r.power,
      species: r.species,
      prestige: r.prestige,
      pips: prestigePips(r.prestige, [], null),
      avatar: avatars.get(r.id)!,
    })),
    bossDamage: damageRows.map((r, i) => ({
      rank: i + 1,
      name: loadCharacter(r.char_id)?.name ?? 'Unknown',
      damage: r.damage,
      avatar: avatars.get(r.char_id)!,
    })),
  };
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
  createdAt: number;
  /** Public look, so a profile shows cosmetics and not a generic sigil. */
  avatar: AvatarView;
  /** Role and name only: no location, presence or account detail. */
  mentorship: MentorshipChipView | null;
  /**
   * The last name this character left, and only when the owner switched the
   * line on. Off by default; never part of search, chat or any list.
   */
  formerName: string | null;
}

export function profileByName(name: string): ProfileView {
  const row = one<{ id: string }>('SELECT id FROM characters WHERE name_lower = ?', name.trim().toLowerCase());
  if (!row) throw new HttpError(404, 'No such legend.', 'no_profile');
  const char = loadCharacter(row.id);
  if (!char) throw new HttpError(404, 'No such legend.', 'no_profile');
  const { equipped } = inventoryView(char.id);
  const damage = one<{ total: number | null }>(
    'SELECT SUM(damage) AS total FROM boss_damage WHERE char_id = ?',
    char.id,
  );
  const created = one<{ created_at: number }>('SELECT created_at FROM characters WHERE id = ?', char.id);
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
    world: char.worldId,
    location: char.locationId,
    equipped: (Object.entries(equipped) as [string, ItemView | null][])
      .filter(([, item]) => Boolean(item))
      .map(([slot, item]) => ({ slot, name: item!.name, rarity: item!.rarity, upgrade: item!.upgrade })),
    bossDamage: damage?.total ?? 0,
    createdAt: created?.created_at ?? 0,
    avatar: avatarFor(char.id)!,
    mentorship: mentorshipChip(char.id),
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
    run(
      'UPDATE characters SET faction = ?, faction_rank = ?, faction_rep = ? WHERE id = ?',
      char.faction,
      char.factionRank,
      char.factionRep,
      char.id,
    );
    const view = factionViews(char).find((f) => f.id === factionId)!;
    return { message: `You are sworn to the ${faction.name}.`, faction: view };
  });
}

export function powerSnapshot(char: Character): { power: number; gearScore: number } {
  const stats = derivedFor(char);
  return { power: stats.power, gearScore: stats.gearScore };
}
