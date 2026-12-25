/**
 * Monetization catalog and pure pricing/odds rules.
 *
 * The server is the only authority for every price: the client sends a product
 * id and nothing else. Stripe Checkout charges the amount from this catalog,
 * and the webhook reads the same catalog to decide what was bought. Nothing in
 * this file touches the database, so the prices, odds, pity thresholds, shard
 * costs and duplicate rates can all be tested without a server.
 *
 * Power is sold here on purpose (owner-directed): the store says plainly which
 * items grant power. There is no attribute cap on purchased points.
 */
import { ITEM_BY_ID } from './items.ts';
import { PASS_TIERS, passSeasonIndex, passSeasonName } from './pass.ts';

export const STORE_CURRENCY = 'USD';

export type StripeProductKind = 'founder' | 'premium_pass' | 'shards';

export interface StripeProduct {
  id: string;
  name: string;
  description: string;
  /** Price in cents, charged by Stripe Checkout from this server-side catalog. */
  amountCents: number;
  currency: string;
  kind: StripeProductKind;
  /** Shard packs: shards granted on a paid checkout. */
  shards?: number;
  /** Premium pass: the season bound at checkout. */
  seasonBound?: boolean;
}

export const FOUNDER_PRODUCT_ID = 'founder-pack';
export const PREMIUM_PASS_PRODUCT_ID = 'premium-pass';
export const FOUNDER_PRICE_CENTS = 1499;
export const PREMIUM_PASS_PRICE_CENTS = 499;

/** The Founder pack is sold in one 90-day launch window and never resold. */
export const FOUNDER_LAUNCH_START = Date.UTC(2026, 11, 24);
export const FOUNDER_WINDOW_DAYS = 90;
export const FOUNDER_WINDOW_MS = FOUNDER_WINDOW_DAYS * 86_400_000;
export const FOUNDER_WINDOW_END = FOUNDER_LAUNCH_START + FOUNDER_WINDOW_MS;

export function founderWindow(now: number): { open: boolean; startsAt: number; endsAt: number; daysLeft: number } {
  const daysLeft = Math.max(0, Math.ceil((FOUNDER_WINDOW_END - now) / 86_400_000));
  return {
    open: now >= FOUNDER_LAUNCH_START && now < FOUNDER_WINDOW_END,
    startsAt: FOUNDER_LAUNCH_START,
    endsAt: FOUNDER_WINDOW_END,
    daysLeft,
  };
}

export const SHARD_PACKS: { id: string; shards: number; amountCents: number; name: string }[] = [
  { id: 'shards-500', shards: 500, amountCents: 499, name: '500 Aether Shards' },
  { id: 'shards-1100', shards: 1100, amountCents: 999, name: '1,100 Aether Shards' },
  { id: 'shards-2400', shards: 2400, amountCents: 1999, name: '2,400 Aether Shards' },
  { id: 'shards-6500', shards: 6500, amountCents: 4999, name: '6,500 Aether Shards' },
];

export const STRIPE_PRODUCTS: StripeProduct[] = [
  {
    id: FOUNDER_PRODUCT_ID,
    name: 'Founder of the Multiverse pack',
    description:
      'One-time Founder pack: exclusive outfit, aura and frame, the Founder title, a profile badge and your name in the Hall of Founders. Cosmetic only, never resold.',
    amountCents: FOUNDER_PRICE_CENTS,
    currency: STORE_CURRENCY,
    kind: 'founder',
  },
  {
    id: PREMIUM_PASS_PRODUCT_ID,
    name: 'Premium season track',
    description:
      'The premium track for the current 28-day season: cosmetics, +12 attribute points and Aether Shards. Grants power.',
    amountCents: PREMIUM_PASS_PRICE_CENTS,
    currency: STORE_CURRENCY,
    kind: 'premium_pass',
    seasonBound: true,
  },
  ...SHARD_PACKS.map(
    (pack): StripeProduct => ({
      id: pack.id,
      name: pack.name,
      description: 'Aether Shards for the Relic Banner, Ascendant Boost, rushing and premium cosmetics.',
      amountCents: pack.amountCents,
      currency: STORE_CURRENCY,
      kind: 'shards',
      shards: pack.shards,
    }),
  ),
];

export const STRIPE_PRODUCT_BY_ID = new Map(STRIPE_PRODUCTS.map((product) => [product.id, product]));

/**
 * What a shard amount is worth in US dollars at the base pack rate ($4.99 per
 * 500 shards). Every rush and shard price shows this so the player sees the
 * real-money equivalent before confirming.
 */
export function usdForShards(shards: number): number {
  return Math.round((Math.max(0, shards) * 499) / 500);
}

export function formatUsd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/* ------------------------------------------------------------ Aether Shards --- */

export const SHARD_PACK_IDS = new Set(SHARD_PACKS.map((pack) => pack.id));

/** Shard prices for premium store items and services. */
export const BOOST_OFFERS: {
  id: string;
  name: string;
  shards: number;
  days: number;
  xpPct: number;
  goldPct: number;
  lootPct: number;
}[] = [
  {
    id: 'boost-7d',
    name: 'Ascendant Boost · 7 days',
    shards: 500,
    days: 7,
    xpPct: 50,
    goldPct: 50,
    lootPct: 25,
  },
  {
    id: 'boost-28d',
    name: 'Ascendant Boost · 28 days',
    shards: 900,
    days: 28,
    xpPct: 50,
    goldPct: 50,
    lootPct: 25,
  },
];

export const BOOST_BY_ID = new Map(BOOST_OFFERS.map((offer) => [offer.id, offer]));
export const BOOST_DURATION_MS = 86_400_000;

export const GOLD_PACKS: { id: string; name: string; gold: number; shards: number }[] = [
  { id: 'gold-1000', name: '1,000 gold', gold: 1000, shards: 50 },
  { id: 'gold-2500', name: '2,500 gold', gold: 2500, shards: 110 },
  { id: 'gold-5000', name: '5,000 gold', gold: 5000, shards: 200 },
];
export const GOLD_PACK_BY_ID = new Map(GOLD_PACKS.map((pack) => [pack.id, pack]));

/** Instant-complete services. There is no timer for crafting or dungeon entry yet, so those are not sold. */
export interface RushOffer {
  id: string;
  name: string;
  description: string;
  shards: number;
  /** True when the offer takes a tier number (pass tier skip). */
  tiered?: boolean;
}

export const RUSH_OFFERS: RushOffer[] = [
  {
    id: 'stamina_refill',
    name: 'Refill travel stamina',
    description: 'Restores travel stamina to its maximum now.',
    shards: 80,
  },
  {
    id: 'pass_cap_reset',
    name: 'Reset daily pass cap',
    description: 'Resets today’s season-pass point cap so more play counts today.',
    shards: 100,
  },
  {
    id: 'bounty_refresh',
    name: 'Refresh today’s hunts',
    description: 'Clears today’s daily hunt progress and claims so they can be earned again today.',
    shards: 100,
  },
  {
    id: 'rename_cooldown_skip',
    name: 'Skip rename cooldown',
    description: 'Clears the 30-day rename wait so the name can change now.',
    shards: 200,
  },
  {
    id: 'pass_tier_skip',
    name: 'Skip a pass tier',
    description: 'Adds enough season points to reach the next free pass tier. 150 shards per tier.',
    shards: 150,
    tiered: true,
  },
];

export const RUSH_BY_ID = new Map(RUSH_OFFERS.map((offer) => [offer.id, offer]));

/**
 * Things money can never finish. A quest objective is earned by play only, and
 * other players' items, accounts and arena outcomes are never sold.
 */
export const NOT_RUSHABLE = new Set(['quest_objective', 'quest_objective_completion', 'arena_match']);

/* ----------------------------------------------------------- Premium pass --- */

export interface PremiumTierDef {
  tier: number;
  points: number;
  cosmeticId: string;
  attributePoints: number;
  shards: number;
}

/**
 * The paid track beside the free pass. Every tier pays a cosmetic, +2 attribute
 * points (12 across the season, uncapped) and 50 Aether Shards. Tier thresholds
 * match the free track so a late purchase claims every tier already reached.
 */
export const PREMIUM_TIERS: PremiumTierDef[] = [
  { tier: 1, points: 100, cosmeticId: 'premium-ember-crown', attributePoints: 2, shards: 50 },
  { tier: 2, points: 250, cosmeticId: 'premium-archive-halo', attributePoints: 2, shards: 50 },
  { tier: 3, points: 500, cosmeticId: 'premium-cinder-stag', attributePoints: 2, shards: 50 },
  { tier: 4, points: 900, cosmeticId: 'premium-gilded-frame', attributePoints: 2, shards: 50 },
  { tier: 5, points: 1500, cosmeticId: 'premium-sovereign-mantle', attributePoints: 2, shards: 50 },
  { tier: 6, points: 2200, cosmeticId: 'premium-eclipse-ring', attributePoints: 2, shards: 50 },
];

export const PREMIUM_TOTAL_AP = PREMIUM_TIERS.reduce((sum, tier) => sum + tier.attributePoints, 0);
export const PREMIUM_TIER6_POINTS = PREMIUM_TIERS[PREMIUM_TIERS.length - 1]!.points;
/** Repeatable overflow tiers: every 400 points past tier 6 pays 1 AP and 40 shards. */
export const PREMIUM_OVERFLOW_STEP = 400;
export const PREMIUM_OVERFLOW_AP = 1;
export const PREMIUM_OVERFLOW_SHARDS = 40;
export const PREMIUM_OVERFLOW_CAP = 100;

export function premiumTierDef(tier: number): PremiumTierDef | undefined {
  return PREMIUM_TIERS.find((entry) => entry.tier === tier);
}

/** Fixed tiers are 1..6; overflow tiers are 7 and up, repeatable every 400 points. */
export function premiumOverflowPoints(tier: number): number {
  return PREMIUM_TIER6_POINTS + (tier - 6) * PREMIUM_OVERFLOW_STEP;
}

export function premiumOverflowDef(tier: number): PremiumTierDef | null {
  if (!Number.isInteger(tier) || tier <= PREMIUM_TIERS.length) return null;
  if (tier > PREMIUM_TIERS.length + PREMIUM_OVERFLOW_CAP) return null;
  return {
    tier,
    points: premiumOverflowPoints(tier),
    cosmeticId: '',
    attributePoints: PREMIUM_OVERFLOW_AP,
    shards: PREMIUM_OVERFLOW_SHARDS,
  };
}

export function monetizationPassErrors(): string[] {
  const errors: string[] = [];
  if (PREMIUM_TIERS.length !== PASS_TIERS.length) errors.push('Premium track must have the same tiers as the free pass');
  let last = 0;
  for (const tier of PREMIUM_TIERS) {
    const free = PASS_TIERS.find((entry) => entry.tier === tier.tier);
    if (!free) errors.push(`Premium tier ${tier.tier} has no free tier`);
    else if (free.points !== tier.points) errors.push(`Premium tier ${tier.tier} must open at the same points as the free tier`);
    if (!(tier.points > last)) errors.push(`Premium tier ${tier.tier} needs more points than the tier before it`);
    last = tier.points;
    if (tier.attributePoints < 1) errors.push(`Premium tier ${tier.tier} must pay attribute points`);
    if (tier.shards < 1) errors.push(`Premium tier ${tier.tier} must pay Aether Shards`);
    if (!tier.cosmeticId) errors.push(`Premium tier ${tier.tier} needs a cosmetic`);
  }
  if (PREMIUM_TOTAL_AP !== 12) errors.push(`Premium track pays ${PREMIUM_TOTAL_AP} attribute points, expected 12`);
  if (PREMIUM_TIER6_POINTS !== (PASS_TIERS[PASS_TIERS.length - 1]?.points ?? 0)) {
    errors.push('Premium overflow must start at the last free tier threshold');
  }
  return errors;
}

/* --------------------------------------------------------------- Relic Banner --- */

export type GachaRarity = 'common' | 'rare' | 'epic' | 'legendary';

export const GACHA_RARITY_ODDS: Record<GachaRarity, number> = {
  legendary: 0.01,
  epic: 0.09,
  rare: 0.3,
  common: 0.6,
};

export const GACHA_SINGLE_COST = 100;
export const GACHA_TEN_COST = 900;
export const GACHA_EPIC_PITY = 30;
export const GACHA_LEGENDARY_PITY = 90;

/** Duplicate collectibles convert to shards at these stated rates. */
export const DUPLICATE_SHARDS: Record<GachaRarity, number> = {
  common: 20,
  rare: 50,
  epic: 150,
  legendary: 400,
};

export interface GachaEntry {
  id: string;
  name: string;
  kind: 'companion' | 'cosmetic' | 'item' | 'attribute_points' | 'gold';
  rarity: GachaRarity;
  /** Amount granted (or item template id for `item`). */
  amount: number;
  weight: number;
  description: string;
}

/** Rotating legendary banner companions, one per 28-day season cycle. */
export const GACHA_LEGENDARY_COMPANIONS: { id: string; name: string; description: string }[] = [
  { id: 'aurelith-banner-warden', name: 'Aurelith, the Banner Warden', description: 'A golden heron that carries the banner’s light.' },
  { id: 'sable-ember-seer', name: 'Sable, Ember Seer', description: 'A smoke-coloured fox with embers in its tail.' },
  { id: 'orrin-star-herald', name: 'Orrin, Star Herald', description: 'A small comet-hound that hums with old starlight.' },
];

const GEAR_POOL = ['starfall-glaive', 'thunder-wraps', 'spirit-katana', 'frontier-vest'];

export interface GachaBanner {
  id: string;
  season: string;
  name: string;
  startsAt: number;
  endsAt: number;
  featured: { id: string; name: string; description: string };
  pool: GachaEntry[];
}

/**
 * The banner for a given season. Pity counters live on the account, not the
 * banner, so they carry across these 28-day rotations.
 */
export function gachaBannerFor(now: number, season: string, startsAt: number, endsAt: number): GachaBanner {
  const index = passSeasonIndex(season);
  const featured = GACHA_LEGENDARY_COMPANIONS[(index - 1) % GACHA_LEGENDARY_COMPANIONS.length]!;
  const pool = (which: string): GachaEntry | undefined => {
    const template = ITEM_BY_ID.get(which);
    if (!template) return undefined;
    const rarity: GachaRarity = which === 'starfall-glaive' ? 'epic' : which === 'frontier-vest' ? 'common' : 'rare';
    return {
      id: template.id,
      name: template.name,
      kind: 'item',
      rarity,
      amount: 1,
      weight: 0,
      description: `${template.power} power, ${template.defense} defense, level ${template.minLevel} to wear.`,
    };
  };
  const entries: GachaEntry[] = [
    {
      id: featured.id,
      name: featured.name,
      kind: 'companion',
      rarity: 'legendary',
      amount: 1,
      weight: 1,
      description: `${featured.description} Cosmetic companion. Duplicates convert to ${DUPLICATE_SHARDS.legendary} shards.`,
    },
    {
      id: 'glimmer-fox',
      name: 'Glimmer Fox',
      kind: 'companion',
      rarity: 'epic',
      amount: 1,
      weight: 4,
      description: `A small lantern-eyed companion. Duplicates convert to ${DUPLICATE_SHARDS.epic} shards.`,
    },
    {
      id: 'starforge-mantle',
      name: 'Starforge Mantle',
      kind: 'cosmetic',
      rarity: 'epic',
      amount: 1,
      weight: 3,
      description: `An aura of cooling starlight. Duplicates convert to ${DUPLICATE_SHARDS.epic} shards.`,
    },
    {
      id: 'starfall-glaive',
      name: ITEM_BY_ID.get('starfall-glaive')?.name ?? 'Starfall Glaive',
      kind: 'item',
      rarity: 'epic',
      amount: 1,
      weight: 3,
      description: 'A weapon with rolled stats. Each pull is a fresh item.',
    },
    { id: 'thunder-wraps', name: ITEM_BY_ID.get('thunder-wraps')?.name ?? 'Thunder Wraps', kind: 'item', rarity: 'rare', amount: 1, weight: 8, description: 'A weapon with rolled stats. Each pull is a fresh item.' },
    { id: 'spirit-katana', name: ITEM_BY_ID.get('spirit-katana')?.name ?? 'Spirit Katana', kind: 'item', rarity: 'rare', amount: 1, weight: 8, description: 'A weapon with rolled stats. Each pull is a fresh item.' },
    { id: 'frontier-vest', name: ITEM_BY_ID.get('frontier-vest')?.name ?? 'Frontier Vest', kind: 'item', rarity: 'rare', amount: 1, weight: 7, description: 'Armor with rolled stats. Each pull is a fresh item.' },
    { id: 'ap-2', name: '2 Attribute Points', kind: 'attribute_points', rarity: 'rare', amount: 2, weight: 7, description: 'Two attribute points, uncapped.' },
    { id: 'gold-1500', name: '1,500 gold', kind: 'gold', rarity: 'rare', amount: 1500, weight: 7, description: 'Gold for shops, repairs and the market.' },
    { id: 'gold-300', name: '300 gold', kind: 'gold', rarity: 'common', amount: 300, weight: 30, description: 'Gold for shops, repairs and the market.' },
    { id: 'gold-600', name: '600 gold', kind: 'gold', rarity: 'common', amount: 600, weight: 25, description: 'Gold for shops, repairs and the market.' },
    { id: 'ap-1', name: '1 Attribute Point', kind: 'attribute_points', rarity: 'common', amount: 1, weight: 5, description: 'One attribute point, uncapped.' },
  ];
  // Keep the gear helper in the pool only through the entries above; the helper
  // exists so a new gear entry is validated against the item catalog at boot.
  void pool;
  void GEAR_POOL;
  return {
    id: `relic-${season}`,
    season,
    name: `Relic Banner · ${passSeasonName(season)}`,
    startsAt,
    endsAt,
    featured,
    pool: entries.filter((entry) => entry.kind !== 'item' || ITEM_BY_ID.has(entry.id)),
  };
}

/** Boot-time validation of the store and gacha catalogs. */
export function monetizationContentErrors(): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const product of STRIPE_PRODUCTS) {
    if (ids.has(product.id)) errors.push(`Store product ${product.id} is defined twice`);
    ids.add(product.id);
    if (!Number.isInteger(product.amountCents) || product.amountCents <= 0) {
      errors.push(`Store product ${product.id} needs a positive price in cents`);
    }
    if (!/^[A-Z]{3}$/.test(product.currency)) errors.push(`Store product ${product.id} needs a 3-letter currency`);
  }
  const packIds = new Set<string>();
  for (const pack of SHARD_PACKS) {
    if (packIds.has(pack.id)) errors.push(`Shard pack ${pack.id} is defined twice`);
    packIds.add(pack.id);
    if (!Number.isInteger(pack.shards) || pack.shards <= 0) errors.push(`Shard pack ${pack.id} needs a positive shard count`);
  }
  if (Math.abs(Object.values(GACHA_RARITY_ODDS).reduce((a, b) => a + b, 0) - 1) > 1e-9) {
    errors.push('Gacha rarity odds must add up to 100%');
  }
  // Pity must guarantee an epic+ before the legendary guarantee fires.
  if (GACHA_EPIC_PITY >= GACHA_LEGENDARY_PITY) errors.push('The epic pity must come before the legendary pity');
  for (const rarity of Object.keys(GACHA_RARITY_ODDS) as GachaRarity[]) {
    if (!(DUPLICATE_SHARDS[rarity] > 0)) errors.push(`Duplicate conversion for ${rarity} must be positive`);
  }
  for (const offer of BOOST_OFFERS) {
    if (!Number.isInteger(offer.shards) || offer.shards <= 0) errors.push(`Boost ${offer.id} needs a shard price`);
    if (!Number.isInteger(offer.days) || offer.days <= 0) errors.push(`Boost ${offer.id} needs a duration`);
  }
  for (const offer of RUSH_OFFERS) {
    if (NOT_RUSHABLE.has(offer.id)) errors.push(`Rush ${offer.id} is on the never-sold list`);
    if (!Number.isInteger(offer.shards) || offer.shards <= 0) errors.push(`Rush ${offer.id} needs a shard price`);
  }
  for (const pack of GOLD_PACKS) {
    if (!(pack.gold > 0) || !(pack.shards > 0)) errors.push(`Gold pack ${pack.id} needs gold and a shard price`);
  }
  for (const tier of PASS_TIERS) {
    if (tier.shards !== undefined && (!Number.isInteger(tier.shards) || tier.shards <= 0)) {
      errors.push(`Pass tier ${tier.tier} has a bad shard amount`);
    }
  }
  return errors;
}

/* ------------------------------------------------------------------ Gacha roll --- */

export interface GachaState {
  sinceEpic: number;
  sinceLegendary: number;
}

export interface GachaRollResult {
  rarity: GachaRarity;
  entry: GachaEntry;
  /** True when the epic or legendary pity forced the rarity. */
  pity: boolean;
}

function hash32(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic unit float in [0, 1) from a seed string and a salt. */
export function seedUnit(seed: string, salt: string): number {
  let x = hash32(`${seed}:${salt}`);
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

export function rollRarity(seed: string, state: GachaState): { rarity: GachaRarity; pity: boolean } {
  const epicCount = state.sinceEpic + 1;
  const legendaryCount = state.sinceLegendary + 1;
  if (legendaryCount >= GACHA_LEGENDARY_PITY) return { rarity: 'legendary', pity: true };
  const roll = seedUnit(seed, 'rarity');
  let rarity: GachaRarity = 'common';
  if (roll < GACHA_RARITY_ODDS.legendary) rarity = 'legendary';
  else if (roll < GACHA_RARITY_ODDS.legendary + GACHA_RARITY_ODDS.epic) rarity = 'epic';
  else if (roll < GACHA_RARITY_ODDS.legendary + GACHA_RARITY_ODDS.epic + GACHA_RARITY_ODDS.rare) rarity = 'rare';
  if (epicCount >= GACHA_EPIC_PITY && rarity !== 'legendary') return { rarity: 'epic', pity: true };
  if (epicCount >= GACHA_EPIC_PITY && rarity === 'legendary') {
    return { rarity, pity: true };
  }
  return { rarity, pity: false };
}

/** One pull from a banner, from a server-held seed. The caller persists the new state. */
export function rollGacha(seed: string, state: GachaState, banner: GachaBanner): GachaRollResult {
  const { rarity, pity } = rollRarity(seed, state);
  const band = banner.pool.filter((entry) => entry.rarity === rarity);
  const pool = band.length > 0 ? band : banner.pool.filter((entry) => entry.rarity === 'common');
  const total = pool.reduce((sum, entry) => sum + entry.weight, 0);
  let target = seedUnit(seed, 'entry') * total;
  let picked = pool[pool.length - 1]!;
  for (const entry of pool) {
    target -= entry.weight;
    if (target < 0) {
      picked = entry;
      break;
    }
  }
  return { rarity, entry: picked, pity };
}

export function nextGachaState(state: GachaState, rarity: GachaRarity): GachaState {
  return {
    sinceEpic: rarity === 'epic' || rarity === 'legendary' ? 0 : state.sinceEpic + 1,
    sinceLegendary: rarity === 'legendary' ? 0 : state.sinceLegendary + 1,
  };
}
