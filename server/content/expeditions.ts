/**
 * Guild expeditions: one shared job per guild per week.
 *
 * Each definition is a trip into a world the game already has, with three
 * stages worth 40 / 75 / 100 percent of a shared target. Every member's ordinary
 * solo victories feed the same bar, so an expedition needs no schedule and no
 * leader action. The week is the raid week: Monday 00:00 UTC, one calendar for
 * every weekly reset, not a second one.
 */
import { RAID_PERIOD_ANCHOR, RAID_WEEK_MS, raidPeriodStart, raidResetAt } from './raids.ts';

export interface ExpeditionDef {
  key: string;
  name: string;
  description: string;
  /** Kills here count double, and the flavour text says why. */
  worldId: string;
  /** Points a guild of four must earn to finish, before the roster scaling. */
  baseTarget: number;
  /** Three ascending thresholds as a fraction of the target. */
  stages: [number, number, number];
  /** The whole pool, paid in stage shares. */
  gold: number;
  /** Items drawn at settlement, 3 to 6. */
  itemCount: number;
  /** Item templates the pool draws from, mid-game only. */
  loot: string[];
  /** Total guild experience across all three stages, at most 400 a week. */
  guildXp: number;
}

/** The paid share of each stage, and the pool is split across all three. */
export const EXPEDITION_STAGE_SHARES: [number, number, number] = [0.4, 0.35, 0.25];
/** Where each stage sits on the bar: 40, 75 and 100 percent of the target. */
export const EXPEDITION_STAGE_THRESHOLDS: [number, number, number] = [0.4, 0.75, 1];
export const EXPEDITION_STAGE_LABELS = ['Scouted', 'Pushed back', 'Cleared'] as const;
/** Points a member may add to the shared bar in one UTC day. */
export const EXPEDITION_DAILY_CAP = 120;
/** The share of the pool paid as the equal minimum, for anyone at 10 points. */
export const EXPEDITION_FLOOR_SHARE = 0.25;
/** Smallest counted contribution that earns the equal minimum. */
export const EXPEDITION_FLOOR_POINTS = 10;
/** A member receives at most this many items from one settlement. */
export const EXPEDITION_ITEM_LIMIT = 2;

export const EXPEDITIONS: ExpeditionDef[] = [
  {
    key: 'ember-road',
    name: 'The Ember Road',
    description:
      'The Ashen Crown still smokes along the old pilgrim road. Walk it as a guild and keep the cinders off the grain carts.',
    worldId: 'ashen-crown',
    baseTarget: 1600,
    stages: [0.4, 0.75, 1],
    gold: 1200,
    itemCount: 4,
    loot: ['aegis-plate', 'aegis-helm', 'spirit-katana', 'greater-potion'],
    guildXp: 360,
  },
  {
    key: 'glass-tide',
    name: 'The Glass Tide',
    description:
      'Something under the Drowned Cathedral on the Hollow Moon turns the water to glass and back. Chart the tide before it closes the doors for good.',
    worldId: 'hollow-moon',
    baseTarget: 1600,
    stages: [0.4, 0.75, 1],
    gold: 1100,
    itemCount: 5,
    loot: ['spirit-weave-robe', 'spirit-weave-hood', 'thunder-wraps', 'insight-tonic', 'antidote'],
    guildXp: 340,
  },
  {
    key: 'lantern-watch',
    name: 'The Lantern Watch',
    description:
      'Every lamp in the Lantern Court must be counted and relit before the courtiers notice. A long walk, and a good one with company.',
    worldId: 'lantern-court',
    baseTarget: 1600,
    stages: [0.4, 0.75, 1],
    gold: 1000,
    itemCount: 4,
    loot: ['void-mantle', 'void-crown', 'vibro-blade', 'greater-potion'],
    guildXp: 360,
  },
  {
    key: 'iron-spearhead',
    name: 'The Iron Spearhead',
    description:
      'Ironhold Reach is quiet in the wrong way. Push the guild banner up the pass and see who has been waiting there.',
    worldId: 'ironhold-reach',
    baseTarget: 1600,
    stages: [0.4, 0.75, 1],
    gold: 1250,
    itemCount: 6,
    loot: ['aegis-greaves', 'aegis-gauntlets', 'spirit-weave-leggings', 'spirit-katana', 'antidote', 'thunder-wraps'],
    guildXp: 380,
  },
];

export const EXPEDITION_BY_KEY = new Map<string, ExpeditionDef>(EXPEDITIONS.map((def) => [def.key, def]));

/** The expedition everyone runs this week: the same one for every guild. */
export function expeditionDefForPeriod(periodStart: number): ExpeditionDef {
  const index = Math.floor((periodStart - RAID_PERIOD_ANCHOR) / RAID_WEEK_MS);
  return EXPEDITIONS[((index % EXPEDITIONS.length) + EXPEDITIONS.length) % EXPEDITIONS.length]!;
}

/** Monday 00:00 UTC, the same weekly anchor the raids use. */
export function expeditionPeriodStart(now = Date.now()): number {
  return raidPeriodStart(now);
}

export function expeditionPeriodEnd(now = Date.now()): number {
  return raidResetAt(now);
}

/**
 * A target a guild of four clears in a normal week. A roster of one gets a
 * quarter of it, a roster of twelve or more three times it, and anything in
 * between scales in steps. The roster used is the one that was active last
 * week, so a guild is never punished for a quiet week by a bar it cannot see
 * moving; the number is written once and never moves after that.
 */
export function expeditionTargetFor(def: ExpeditionDef, roster: number): number {
  const active = Math.min(12, Math.max(1, Math.floor(roster) || 1));
  return Math.round((def.baseTarget * active) / 4);
}

/** Points a single victory is worth, before the daily cap. */
export function expeditionPointsFor(options: {
  enemyLevel: number;
  boss: boolean;
  inExpeditionWorld: boolean;
}): number {
  const base = 2 + Math.floor(Math.max(0, options.enemyLevel) / 5) + (options.boss ? 25 : 0);
  return options.inExpeditionWorld ? base * 2 : base;
}

/** Paid gold for the stages a guild has banked: 40, 75 or 100 percent of the pool. */
export function expeditionBankedGold(def: ExpeditionDef, stage: number): number {
  const reached = Math.min(3, Math.max(0, stage));
  let share = 0;
  for (let index = 0; index < reached; index += 1) share += EXPEDITION_STAGE_SHARES[index]!;
  return Math.floor(def.gold * share);
}
