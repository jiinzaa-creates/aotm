/**
 * Seasonal pass and the season calendar both systems share.
 *
 * A season is a fixed 28-day window starting on the same UTC Monday as the
 * arena season, so "season 1" means one thing across both systems. Season 1
 * begins on Monday 7 December 2026: that calendar window used to be season 13
 * under the old epoch, and migration 0029 archives everything older under a
 * legacy key so the new season starts clean.
 *
 * The pass has no gameplay of its own: it reads the milestones the game already
 * records in `telemetry_event` (fight, win, level, quest, new world), weights
 * them and unlocks a bundle at each tier. A tier pays a cosmetic, and the later
 * ones also pay an attribute point or a unique item with predetermined stats, so
 * the season gives a build something to aim at without selling power for money.
 * Everything in a bundle is granted by the server on claim, once per account.
 */
import { COSMETIC_BY_ID } from './cosmetics.ts';
import { ITEM_BY_ID } from './items.ts';

export const PASS_SEASON = {
  /** Season 1 starts on this UTC Monday; seasons are fixed 28-day windows. */
  epoch: Date.UTC(2026, 11, 7),
  days: 28,
  /** Display name of the first season; later seasons fall back to `Season N`. */
  firstName: 'Season of the Ember Archive',
};

export const PASS_SEASON_DAYS = PASS_SEASON.days;

export function passSeasonIndex(season: string): number {
  return Number(season.replace(/^s/, '')) || 1;
}

export function passSeasonId(now: number): string {
  const cycle = Math.floor((now - PASS_SEASON.epoch) / (PASS_SEASON.days * 86_400_000));
  return `s${cycle + 1}`;
}

export function passSeasonWindow(season: string): { start: number; end: number } {
  const start = PASS_SEASON.epoch + (passSeasonIndex(season) - 1) * PASS_SEASON.days * 86_400_000;
  return { start, end: start + PASS_SEASON.days * 86_400_000 };
}

export function passSeasonDaysLeft(season: string, now: number): number {
  const { end } = passSeasonWindow(season);
  return Math.max(0, Math.ceil((end - now) / 86_400_000));
}

export function passSeasonName(season: string): string {
  return passSeasonIndex(season) === 1 ? PASS_SEASON.firstName : `Season ${passSeasonIndex(season)}`;
}

/**
 * Points per telemetry event. Events absent from this map are worth nothing, so a
 * new telemetry name never becomes a reward by accident.
 */
export const PASS_POINTS: Record<string, number> = {
  combat_victory: 15,
  quest_claimed: 30,
  level_up: 60,
  world_entered: 10,
};

/**
 * Points an account can earn in one UTC day. The pass counts every milestone the
 * game records, so without a cap a long session would skip the whole track. A
 * capped day forfeits the excess: the rows are still marked as counted.
 */
export const PASS_DAILY_CAP = 400;

/**
 * One tier's bundle. The cosmetic is the constant; the later tiers add a unique
 * item, an attribute point or the season title. `attributePoints` lands in the
 * same spendable pool a level-up fills.
 */
export interface PassTierDef {
  /** 1-based tier number; claim keys use it. */
  tier: number;
  /** Season points needed to reach the tier. */
  points: number;
  /** Cosmetic id from the pass catalog. Every tier has one. */
  cosmeticId: string;
  /** Unique item id from the item catalog, granted once per account. */
  itemId?: string;
  /** Attribute points added to the spendable pool. */
  attributePoints?: number;
  /** A title added to the character's list on claim. */
  title?: string;
  /** Aether Shards paid slowly along the free track. */
  shards?: number;
}

export const PASS_TIERS: PassTierDef[] = [
  { tier: 1, points: 100, cosmeticId: 'ember-initiate', shards: 10 },
  { tier: 2, points: 250, cosmeticId: 'archive-sparks', attributePoints: 1, shards: 10 },
  { tier: 3, points: 500, cosmeticId: 'cinder-fox', itemId: 'ember-archive-blade', shards: 10 },
  { tier: 4, points: 900, cosmeticId: 'ember-seal', itemId: 'cinder-fox-mantle', attributePoints: 1, shards: 10 },
  { tier: 5, points: 1500, cosmeticId: 'archivist-regalia', itemId: 'solar-eclipse-signet', attributePoints: 2, shards: 10 },
  {
    tier: 6,
    points: 2200,
    cosmeticId: 'solar-eclipse-aura',
    itemId: 'archivists-oath',
    attributePoints: 2,
    title: 'Ember Sovereign',
    shards: 10,
  },
];

/** The most attribute points one season may pay. Three level-ups' worth. */
export const PASS_ATTRIBUTE_CAP = 10;

/** Every attribute point a whole season pays, for the panel and the report. */
export const PASS_ATTRIBUTE_TOTAL = PASS_TIERS.reduce((sum, tier) => sum + (tier.attributePoints ?? 0), 0);

/**
 * Item ids a season pays. They are pass-only: never on a vendor, never in a loot
 * table and never sold back for gold, which the sell and salvage paths check.
 */
export const PASS_ONLY_ITEM_IDS = new Set<string>(
  PASS_TIERS.map((tier) => tier.itemId).filter((id): id is string => Boolean(id)),
);

export function isPassOnlyItem(itemId: string): boolean {
  return PASS_ONLY_ITEM_IDS.has(itemId);
}

export function passTierFor(points: number): number {
  let reached = 0;
  for (const tier of PASS_TIERS) {
    if (points >= tier.points) reached = tier.tier;
  }
  return reached;
}

export function passTierDef(tier: number): PassTierDef | undefined {
  return PASS_TIERS.find((entry) => entry.tier === tier);
}

/**
 * Boot-time check of the reward bundles: every reference exists, a pass reward
 * only ever grants a pass cosmetic, the thresholds rise, and the season cannot
 * pay more attribute points than the cap.
 */
export function passRewardErrors(): string[] {
  const errors: string[] = [];
  const tiers = new Set<number>();
  const items = new Map<string, number>();
  const titles = new Map<string, number>();
  let lastPoints = 0;
  let attributeTotal = 0;

  for (const tier of PASS_TIERS) {
    if (!Number.isInteger(tier.tier) || tier.tier < 1) {
      errors.push(`Pass tier ${tier.tier} needs a positive tier number`);
    }
    if (tiers.has(tier.tier)) errors.push(`Pass tier ${tier.tier} is defined more than once`);
    tiers.add(tier.tier);

    if (!Number.isInteger(tier.points) || tier.points <= lastPoints) {
      errors.push(`Pass tier ${tier.tier} needs more points than the tier before it`);
    }
    lastPoints = tier.points;

    if (!tier.cosmeticId) {
      errors.push(`Pass tier ${tier.tier} grants no cosmetic`);
    } else {
      const cosmetic = COSMETIC_BY_ID.get(tier.cosmeticId);
      if (!cosmetic) {
        errors.push(`Pass tier ${tier.tier} names unknown cosmetic ${tier.cosmeticId}`);
      } else if (cosmetic.source !== 'pass') {
        errors.push(`Pass tier ${tier.tier} grants ${tier.cosmeticId}, which is not a pass cosmetic`);
      }
    }

    if (tier.itemId) {
      const other = items.get(tier.itemId);
      if (other !== undefined) {
        errors.push(`Pass tier ${tier.tier} grants ${tier.itemId}, also given by tier ${other}`);
      }
      items.set(tier.itemId, tier.tier);
      if (!ITEM_BY_ID.has(tier.itemId)) {
        errors.push(`Pass tier ${tier.tier} names unknown item ${tier.itemId}`);
      }
    }

    if (tier.attributePoints !== undefined) {
      if (!Number.isInteger(tier.attributePoints) || tier.attributePoints <= 0) {
        errors.push(`Pass tier ${tier.tier} grants a bad attribute point count`);
      } else {
        attributeTotal += tier.attributePoints;
      }
    }

    if (tier.title !== undefined) {
      if (tier.title.trim().length === 0 || tier.title.length > 40) {
        errors.push(`Pass tier ${tier.tier} needs a title of 1 to 40 characters`);
      }
      const other = titles.get(tier.title);
      if (other !== undefined) {
        errors.push(`Pass tier ${tier.tier} grants the title ${tier.title}, also given by tier ${other}`);
      }
      titles.set(tier.title, tier.tier);
    }
  }

  if (attributeTotal > PASS_ATTRIBUTE_CAP) {
    errors.push(
      `The pass pays ${attributeTotal} attribute points across one season, over the ${PASS_ATTRIBUTE_CAP} cap`,
    );
  }

  return errors;
}
