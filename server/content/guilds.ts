/**
 * Guild content: what a rank may do, how a guild levels, what it can build and
 * which missions it works through.
 *
 * These are content, not client policy. The server reads them to decide every
 * permission and price; the client only mirrors them so a player can see what a
 * button will do before pressing it.
 */

export type GuildPermission =
  'invite' | 'kick' | 'promote' | 'settings' | 'bank_deposit' | 'bank_withdraw' | 'upgrade' | 'disband';

/** Ranks below the leader. Leadership is stored on `guilds.leader_char_id`. */
export type GuildMemberRank = 'officer' | 'member' | 'recruit';

export interface GuildRankDef {
  id: 'leader' | GuildMemberRank;
  name: string;
  order: number;
  permissions: GuildPermission[];
}

const EVERY_PERMISSION: GuildPermission[] = [
  'invite',
  'kick',
  'promote',
  'settings',
  'bank_deposit',
  'bank_withdraw',
  'upgrade',
  'disband',
];

export const GUILD_RANKS: GuildRankDef[] = [
  { id: 'leader', name: 'Guild leader', order: 4, permissions: EVERY_PERMISSION },
  {
    id: 'officer',
    name: 'Officer',
    order: 3,
    permissions: ['invite', 'kick', 'promote', 'settings', 'bank_deposit', 'bank_withdraw'],
  },
  { id: 'member', name: 'Member', order: 2, permissions: ['bank_deposit', 'bank_withdraw'] },
  // A recruit can put things into the vault but not take them out, which is
  // what makes the rank worth having.
  { id: 'recruit', name: 'Recruit', order: 1, permissions: ['bank_deposit'] },
];

export const GUILD_RANK_BY_ID = new Map<string, GuildRankDef>(GUILD_RANKS.map((rank) => [rank.id, rank]));
export const GUILD_MEMBER_RANKS: GuildMemberRank[] = ['officer', 'member', 'recruit'];

export const GUILD_CREATE_COST = 500;
export const GUILD_INVITE_TTL_MS = 10 * 60_000;
export const GUILD_MAX_MEMBER_LIMIT = 100;
/** A guild starts here; levels and the Great Hall upgrade raise it. */
export const GUILD_BASE_MEMBER_LIMIT = 20;

export interface GuildLevelDef {
  level: number;
  xp: number;
  bankSlots: number;
  memberLimit: number;
}

/** Guild experience is earned from guild missions; level is derived from it. */
export const GUILD_LEVELS: GuildLevelDef[] = [
  { level: 1, xp: 0, bankSlots: 8, memberLimit: 20 },
  { level: 2, xp: 600, bankSlots: 10, memberLimit: 22 },
  { level: 3, xp: 1800, bankSlots: 12, memberLimit: 24 },
  { level: 4, xp: 4200, bankSlots: 14, memberLimit: 26 },
  { level: 5, xp: 8000, bankSlots: 16, memberLimit: 28 },
  { level: 6, xp: 14_000, bankSlots: 18, memberLimit: 30 },
];

export function guildLevelFor(xp: number): GuildLevelDef {
  let current = GUILD_LEVELS[0]!;
  for (const level of GUILD_LEVELS) if (xp >= level.xp) current = level;
  return current;
}

export function nextGuildLevel(xp: number): GuildLevelDef | null {
  return GUILD_LEVELS.find((level) => level.xp > xp) ?? null;
}

export interface GuildUpgradeDef {
  key: string;
  name: string;
  description: string;
  maxLevel: number;
  baseCost: number;
  /** Each level after the first costs this much more. */
  costStep: number;
  effect: { bankSlots?: number; memberLimit?: number };
}

export const GUILD_UPGRADES: GuildUpgradeDef[] = [
  {
    key: 'vault',
    name: 'Deep Vault',
    description: 'Reinforced shelving and a second warded door. Each level adds four vault slots.',
    maxLevel: 3,
    baseCost: 700,
    costStep: 500,
    effect: { bankSlots: 4 },
  },
  {
    key: 'hall',
    name: 'Great Hall',
    description: 'Room at the long table. Each level raises the roster limit by four.',
    maxLevel: 3,
    baseCost: 900,
    costStep: 600,
    effect: { memberLimit: 4 },
  },
];

export const GUILD_UPGRADE_BY_KEY = new Map<string, GuildUpgradeDef>(
  GUILD_UPGRADES.map((upgrade) => [upgrade.key, upgrade]),
);

export function guildUpgradeCost(upgrade: GuildUpgradeDef, ownedLevel: number): number {
  return upgrade.baseCost + upgrade.costStep * ownedLevel;
}

export type GuildMissionMetric = 'kills' | 'gold' | 'items';

export interface GuildMissionDef {
  key: string;
  name: string;
  description: string;
  metric: GuildMissionMetric;
  target: number;
  xp: number;
  gold: number;
}

/**
 * The campaign, in order. A guild works on the first few unfinished missions;
 * completing one starts the next, so a small guild always has something to do
 * and the last mission is a real end.
 */
export const GUILD_MISSIONS: GuildMissionDef[] = [
  {
    key: 'war-chest',
    name: 'War Chest',
    description: 'Bank 500 gold into the guild treasury.',
    metric: 'gold',
    target: 500,
    xp: 180,
    gold: 0,
  },
  {
    key: 'stockpile',
    name: 'Stockpile',
    description: 'Place 10 items in the guild vault.',
    metric: 'items',
    target: 10,
    xp: 160,
    gold: 80,
  },
  {
    key: 'first-blood',
    name: 'First Blood',
    description: 'Slay 15 enemies as a guild.',
    metric: 'kills',
    target: 15,
    xp: 220,
    gold: 120,
  },
  {
    key: 'long-campaign',
    name: 'Long Campaign',
    description: 'Slay 40 enemies as a guild.',
    metric: 'kills',
    target: 40,
    xp: 400,
    gold: 250,
  },
  {
    key: 'deep-vault',
    name: 'Deep Vault',
    description: 'Place 25 items in the guild vault.',
    metric: 'items',
    target: 25,
    xp: 320,
    gold: 180,
  },
];

export const GUILD_MISSION_BY_KEY = new Map<string, GuildMissionDef>(
  GUILD_MISSIONS.map((mission) => [mission.key, mission]),
);

/** How many missions a guild works on at once. */
export const GUILD_ACTIVE_MISSIONS = 2;
