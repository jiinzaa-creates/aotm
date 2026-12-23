/**
 * The four trades, their five tiers and what each tier unlocks.
 *
 * A profession is still one counter in `profession_json`, exactly as it shipped:
 * this module turns that counter into a tier and prints the unlock. Nothing here
 * stores state, so an old character gains the right tier on the next read and no
 * data migration is needed. There is no cap and nothing decays: a point earned
 * once is kept.
 *
 * All numbers are validated by the balance test and printed in the client before
 * a craft commits, so a player never pays for an outcome they could not see.
 */
import type { RarityId } from '../core.ts';

export type ProfessionId = 'gathering' | 'fishing' | 'smithing' | 'alchemy';

export const PROFESSION_IDS: ProfessionId[] = ['gathering', 'fishing', 'smithing', 'alchemy'];

export const PROFESSION_LABELS: Record<ProfessionId, string> = {
  gathering: 'Gathering',
  fishing: 'Fishing',
  smithing: 'Smithing',
  alchemy: 'Alchemy',
};

/** Five tiers, one counter. Tier 1 is where every trade starts. */
export const TIER_THRESHOLDS = [0, 10, 30, 70, 150];

export const MAX_TIER = TIER_THRESHOLDS.length;

export const TIER_NAMES: Record<ProfessionId, string[]> = {
  gathering: [
    'Novice Gatherer',
    'Apprentice Gatherer',
    'Journeyman Gatherer',
    'Master Gatherer',
    'Grandmaster Gatherer',
  ],
  fishing: [
    'Novice Angler',
    'Apprentice Angler',
    'Journeyman Angler',
    'Master Angler',
    'Grandmaster Angler',
  ],
  smithing: ['Novice Smith', 'Apprentice Smith', 'Journeyman Smith', 'Master Smith', 'Grandmaster Smith'],
  alchemy: [
    'Novice Alchemist',
    'Apprentice Alchemist',
    'Journeyman Alchemist',
    'Master Alchemist',
    'Grandmaster Alchemist',
  ],
};

/** The title a trade pays at tier 5, through the existing titles list. */
export const TIER_TITLES: Record<ProfessionId, string> = {
  gathering: TIER_NAMES.gathering[MAX_TIER - 1]!,
  fishing: TIER_NAMES.fishing[MAX_TIER - 1]!,
  smithing: TIER_NAMES.smithing[MAX_TIER - 1]!,
  alchemy: TIER_NAMES.alchemy[MAX_TIER - 1]!,
};

/** Gathering finds a second unit more often from tier 2: +10 percentage points. */
export const GATHER_BONUS_TIER = 2;
export const GATHER_BONUS = 0.1;

/** Alchemy at tier 4 adds one unit to a consumable recipe that already makes two or more. */
export const ALCHEMY_BONUS_TIER = 4;

export function isProfessionId(value: string): value is ProfessionId {
  return (PROFESSION_IDS as string[]).includes(value);
}

/** Tier for a raw counter. Points are whole and never negative. */
export function tierFor(points: number): number {
  const safe = Math.max(0, Math.floor(points));
  let tier = 1;
  for (let index = 0; index < TIER_THRESHOLDS.length; index += 1) {
    if (safe >= TIER_THRESHOLDS[index]!) tier = index + 1;
  }
  return tier;
}

export function tierNameFor(profession: ProfessionId, tier: number): string {
  const names = TIER_NAMES[profession];
  return names[Math.min(Math.max(0, tier - 1), names.length - 1)]!;
}

/** Points needed for the next tier, or null at the top. */
export function nextTierAt(points: number): number | null {
  const tier = tierFor(points);
  return tier >= MAX_TIER ? null : TIER_THRESHOLDS[tier]!;
}

/** Share of the way from this tier's floor to the next tier's floor, 0 to 1. */
export function tierProgress(points: number): number {
  const tier = tierFor(points);
  if (tier >= MAX_TIER) return 1;
  const floor = TIER_THRESHOLDS[tier - 1]!;
  const next = TIER_THRESHOLDS[tier]!;
  return Math.max(0, Math.min(1, (points - floor) / (next - floor)));
}

/**
 * Quality chances for crafted equipment, by the tier of the craft that made it.
 * The roll is a single server-side roll from the rarest step down; the list is
 * printed in the bench, and nothing above epic ever comes off a bench.
 */
export function qualityChances(tier: number): { rarity: RarityId; chance: number }[] {
  if (tier >= 5) {
    return [
      { rarity: 'uncommon', chance: 0.2 },
      { rarity: 'rare', chance: 0.08 },
      { rarity: 'epic', chance: 0.02 },
    ];
  }
  if (tier >= 4) {
    return [
      { rarity: 'uncommon', chance: 0.15 },
      { rarity: 'rare', chance: 0.05 },
    ];
  }
  if (tier >= 2) return [{ rarity: 'uncommon', chance: 0.15 }];
  return [];
}

/**
 * Chance that one gather returns a second unit. Perception raises it, and a
 * gathering trade at tier 2 adds ten percentage points. Printed in the client.
 */
export function gatherExtraChance(perception: number, tier: number): number {
  return 0.2 + Math.max(0, perception) * 0.01 + (tier >= GATHER_BONUS_TIER ? GATHER_BONUS : 0);
}

/** Share of one consumed unit returned when the trade is high enough. */
export function refundChance(tier: number): number {
  if (tier >= 5) return 0.2;
  if (tier >= 3) return 0.1;
  return 0;
}

/** Everything the Character sheet and the bench need about one trade. */
export interface ProfessionView {
  id: ProfessionId;
  label: string;
  points: number;
  tier: number;
  tierName: string;
  nextTierAt: number | null;
  nextTierName: string | null;
  /** 0 to 1 between this tier's floor and the next. */
  progress: number;
  unlocks: string[];
  nextUnlocks: string[];
  /** The title this trade pays at tier 5, earned or not. */
  title: string;
}

/** One trade's view, derived only from its counter. */
export function professionView(profession: ProfessionId, rawPoints: number): ProfessionView {
  const points = Math.max(0, Math.floor(rawPoints));
  const tier = tierFor(points);
  const nextAt = nextTierAt(points);
  return {
    id: profession,
    label: PROFESSION_LABELS[profession],
    points,
    tier,
    tierName: tierNameFor(profession, tier),
    nextTierAt: nextAt,
    nextTierName: nextAt === null ? null : tierNameFor(profession, tier + 1),
    progress: tierProgress(points),
    unlocks: tierUnlocks(profession, tier),
    nextUnlocks: tier >= MAX_TIER ? [] : tierUnlocks(profession, tier + 1),
    title: TIER_TITLES[profession],
  };
}

/** All four trades, always in the same order. */
export function professionViewsFor(counters: Record<string, number>): ProfessionView[] {
  return PROFESSION_IDS.map((id) => professionView(id, counters[id] ?? 0));
}

/** What a tier gives, in the words the client shows. */
export function tierUnlocks(profession: ProfessionId, tier: number): string[] {
  if (profession === 'fishing') {
    const lines = [`Fishing tier ${tier}: catch odds and stamina cost stay the same at every tier.`];
    if (tier >= 5) lines.push(`Title: ${TIER_TITLES.fishing}.`);
    return lines;
  }
  const lines: string[] = [`Tier ${tier} recipes.`];
  if (tier >= 2) {
    if (profession === 'smithing') lines.push('Crafted gear can roll Uncommon.');
    if (profession === 'gathering') lines.push('A gather finds a second unit 10 points of a percent more often.');
  }
  if (tier >= 3) lines.push('Crafting has a 10% chance to refund one unit of the most plentiful material.');
  if (tier >= 4) {
    if (profession === 'smithing') lines.push('Crafted gear can roll Rare. Salvage yields one more Aether Dust.');
    if (profession === 'alchemy') lines.push('A brewed stack of two or more yields one extra unit.');
    if (profession === 'gathering') lines.push('Gathered tier 3 and 4 materials also pay one extra point.');
  }
  if (tier >= 5) {
    lines.push('Crafted gear can roll Epic. The refund chance is 20%.');
    lines.push(`Title: ${TIER_TITLES[profession]}.`);
  }
  return lines;
}
