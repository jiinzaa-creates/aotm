/**
 * Seasonal pass.
 *
 * The pass has no gameplay of its own: it counts the milestones M29 telemetry
 * already records, weights them in `content/pass.ts` and unlocks a bundle at
 * each tier. `season_progress` is a ledger — it keeps the points already counted
 * and the highest telemetry row id counted, so a read is idempotent and keeps
 * its value after retention prunes old rows.
 *
 * A claim is account-wide and once per tier. The cosmetic goes into
 * `cosmetic_owned` with `price_paid = 0`, so the wardrobe, the equip rules and
 * the audit trail are the same ones a purchase uses; the item is a fixed-stat
 * instance, and an attribute point lands in the same pool a level-up fills.
 */
import { all, audit, one, run, tx } from '../db.ts';
import { COSMETIC_BY_ID } from '../content/cosmetics.ts';
import {
  PREMIUM_PASS_PRICE_CENTS,
  PREMIUM_PASS_PRODUCT_ID,
  PREMIUM_TIERS,
  PREMIUM_OVERFLOW_AP,
  PREMIUM_OVERFLOW_CAP,
  PREMIUM_OVERFLOW_SHARDS,
  PREMIUM_OVERFLOW_STEP,
  formatUsd,
  premiumOverflowDef,
  premiumTierDef,
} from '../content/monetization.ts';
import { ITEM_BY_ID, ITEM_SET_BY_ID } from '../content/items.ts';
import {
  PASS_POINTS,
  PASS_DAILY_CAP,
  PASS_TIERS,
  passSeasonDaysLeft,
  passSeasonId,
  passSeasonName,
  passSeasonWindow,
  passTierDef,
  passTierFor,
} from '../content/pass.ts';
import { uid, type Character, type ItemInstance } from '../core.ts';
import { HttpError } from '../http.ts';
import { addItem, grantAttributePoints, grantTitle, loadCharacterOrThrow, saveCharacter } from './character.ts';
import { awardFor } from './achievements.ts';
import { grantShards } from './shards.ts';
import { hasPremiumPass } from './entitlements.ts';
import { paymentsEnabled } from '../stripe.ts';

export interface PassRewardView {
  id: string;
  name: string;
  slot: string;
  rarity: string;
  colors: [string, string];
}

/** A season item, with the stats a player needs to judge it before claiming. */
export interface PassItemView {
  id: string;
  name: string;
  slot: string;
  power: number;
  defense: number;
  minLevel: number;
  rarity: string;
  /** The one-piece bonus this item carries, as the panel prints it. */
  setBonus: string | null;
}

export interface PassTierView {
  tier: number;
  points: number;
  reward: PassRewardView;
  /** The whole bundle. Every field is what the claim grants. */
  item: PassItemView | null;
  attributePoints: number;
  title: string | null;
  shards: number;
  reached: boolean;
  claimed: boolean;
}

export interface PremiumTierView {
  tier: number;
  points: number;
  cosmetic: PassRewardView | null;
  attributePoints: number;
  shards: number;
  reached: boolean;
  claimed: boolean;
}

export interface PremiumTrackView {
  productId: string;
  priceCents: number;
  priceUsd: string;
  paymentsEnabled: boolean;
  season: string;
  owned: boolean;
  tiers: PremiumTierView[];
  overflow: {
    stepPoints: number;
    nextTier: number;
    nextPoints: number;
    remaining: number;
    claimable: boolean;
    claimedCount: number;
    attributePoints: number;
    shards: number;
    maxTier: number;
  };
}

export interface PassView {
  /** The server clock when this view was built, in epoch milliseconds. */
  serverNow: number;
  /** The next UTC midnight, when the daily point cap is whole again. */
  nextResetAt: number;
  season: { id: string; name: string; startsAt: number; endsAt: number; daysLeft: number };
  points: number;
  cap: { limit: number; usedToday: number };
  /** Highest tier reached at this point total (0 before the first tier). */
  tier: number;
  next: { tier: number; points: number; remaining: number } | null;
  tiers: PassTierView[];
  /** The paid track: $4.99 per 28-day season, no attribute cap. */
  premium: PremiumTrackView;
}

interface ProgressRow {
  points: number;
  last_event_id: number;
  day_start: number;
  day_points: number;
}

const DAY = 86_400_000;

function utcDay(at: number): number {
  return Math.floor(at / DAY) * DAY;
}

/**
 * Adds points for telemetry rows the ledger has not counted yet, at most
 * PASS_DAILY_CAP per UTC day. Rows above the cap are marked as counted and
 * forfeited, so a long session cannot skip the track.
 */
function syncProgress(char: Character, season: string, now: number): { points: number; dayPoints: number } {
  return tx(() => {
    const row = one<ProgressRow>(
      'SELECT points, last_event_id, day_start, day_points FROM season_progress WHERE user_id = ? AND season_id = ?',
      char.userId,
      season,
    );
    const points = row?.points ?? 0;
    const lastEventId = row?.last_event_id ?? 0;
    let dayStart = row?.day_start ?? 0;
    let dayPoints = row?.day_points ?? 0;
    const { start, end } = passSeasonWindow(season);
    const events = all<{ id: number; name: string; at: number }>(
      `SELECT id, name, at FROM telemetry_event
        WHERE user_ref = ? AND id > ? AND at >= ? AND at < ?
        ORDER BY id`,
      char.userId,
      lastEventId,
      start,
      end,
    );
    if (events.length === 0) {
      return { points, dayPoints: dayStart === utcDay(now) ? dayPoints : 0 };
    }

    let gained = 0;
    for (const event of events) {
      const day = utcDay(event.at);
      if (day !== dayStart) {
        dayStart = day;
        dayPoints = 0;
      }
      const room = PASS_DAILY_CAP - dayPoints;
      if (room <= 0) continue;
      const add = Math.min(PASS_POINTS[event.name] ?? 0, room);
      gained += add;
      dayPoints += add;
    }
    const highest = events[events.length - 1]!.id;
    run(
      `INSERT INTO season_progress (user_id, season_id, points, last_event_id, day_start, day_points, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, season_id) DO UPDATE
         SET points = excluded.points, last_event_id = excluded.last_event_id,
             day_start = excluded.day_start, day_points = excluded.day_points,
             updated_at = excluded.updated_at`,
      char.userId,
      season,
      points + gained,
      highest,
      dayStart,
      dayPoints,
      now,
    );
    return { points: points + gained, dayPoints };
  });
}

/**
 * Season points as they stand right now, with every uncounted telemetry row
 * applied. Exported so a check that reads pass progress at the moment of an
 * event sees the tier the moment it is reached, instead of on the next pass
 * view: the Seasoned achievement reads this, not the raw ledger.
 */
export function syncedSeasonPoints(char: Character, now = Date.now()): number {
  return syncProgress(char, passSeasonId(now), now).points;
}

/** The item a tier pays, with its one-piece bonus spelled out for the panel. */
function passItemView(itemId: string | undefined): PassItemView | null {
  if (!itemId) return null;
  const template = ITEM_BY_ID.get(itemId);
  if (!template) return null;
  const set = template.setId ? ITEM_SET_BY_ID.get(template.setId) : undefined;
  return {
    id: template.id,
    name: template.name,
    slot: template.slot,
    power: template.power,
    defense: template.defense,
    minLevel: template.minLevel,
    rarity: 'unique',
    setBonus: set?.bonuses[0]?.label ?? null,
  };
}

/**
 * A season item, made at the template's own numbers: a unique rarity, no rolled
 * affixes and no rarity multiplier, so "predetermined stats" stays true from one
 * account to the next.
 */
function passItemInstance(itemId: string): ItemInstance {
  const template = ITEM_BY_ID.get(itemId);
  if (!template) throw new HttpError(500, 'The reward is missing from the catalog.', 'bad_reward');
  return {
    id: uid(),
    templateId: template.id,
    name: template.name,
    slot: template.slot,
    kind: template.kind,
    rarity: 'unique',
    tier: template.tier,
    power: template.power,
    defense: template.defense,
    upgrade: 0,
    affixes: [],
    element: template.element,
    minLevel: template.minLevel,
    icon: template.icon,
    desc: template.desc,
    effect: template.effect,
    setId: template.setId,
  };
}

/** "a, b and c" — the claim line reads like a sentence, not a list of keys. */
function listParts(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

export function passFor(char: Character, now = Date.now()): PassView {
  const season = passSeasonId(now);
  const { points, dayPoints } = syncProgress(char, season, now);
  const claims = new Set(
    all<{ tier: number }>('SELECT tier FROM season_claim WHERE user_id = ? AND season_id = ?', char.userId, season).map(
      (row) => row.tier,
    ),
  );
  const { start, end } = passSeasonWindow(season);
  const tiers: PassTierView[] = [];
  for (const def of PASS_TIERS) {
    const cosmetic = COSMETIC_BY_ID.get(def.cosmeticId);
    if (!cosmetic) continue;
    tiers.push({
      tier: def.tier,
      points: def.points,
      reward: {
        id: cosmetic.id,
        name: cosmetic.name,
        slot: cosmetic.slot,
        rarity: cosmetic.rarity,
        colors: cosmetic.colors,
      },
      item: passItemView(def.itemId),
      attributePoints: def.attributePoints ?? 0,
      title: def.title ?? null,
      shards: def.shards ?? 0,
      reached: points >= def.points,
      claimed: claims.has(def.tier),
    });
  }
  const premiumClaims = new Set(
    all<{ tier: number }>(
      'SELECT tier FROM premium_pass_claim WHERE user_id = ? AND season_id = ?',
      char.userId,
      season,
    ).map((row) => row.tier),
  );
  const premiumTiers: PremiumTierView[] = PREMIUM_TIERS.map((def) => {
    const cosmetic = def.cosmeticId ? COSMETIC_BY_ID.get(def.cosmeticId) : undefined;
    return {
      tier: def.tier,
      points: def.points,
      cosmetic: cosmetic
        ? {
            id: cosmetic.id,
            name: cosmetic.name,
            slot: cosmetic.slot,
            rarity: cosmetic.rarity,
            colors: cosmetic.colors,
          }
        : null,
      attributePoints: def.attributePoints,
      shards: def.shards,
      reached: points >= def.points,
      claimed: premiumClaims.has(def.tier),
    };
  });
  let overflowClaimed = 0;
  for (const tier of premiumClaims) if (tier > PREMIUM_TIERS.length) overflowClaimed += 1;
  const nextOverflowTier = PREMIUM_TIERS.length + 1 + overflowClaimed;
  const nextOverflowPoints = premiumOverflowDef(nextOverflowTier)?.points ?? 0;
  const nextDef = PASS_TIERS.find((def) => def.points > points);
  return {
    serverNow: now,
    nextResetAt: utcDay(now) + DAY,
    season: {
      id: season,
      name: passSeasonName(season),
      startsAt: start,
      endsAt: end,
      daysLeft: passSeasonDaysLeft(season, now),
    },
    points,
    cap: { limit: PASS_DAILY_CAP, usedToday: dayPoints },
    tier: passTierFor(points),
    next: nextDef ? { tier: nextDef.tier, points: nextDef.points, remaining: nextDef.points - points } : null,
    tiers,
    premium: {
      productId: PREMIUM_PASS_PRODUCT_ID,
      priceCents: PREMIUM_PASS_PRICE_CENTS,
      priceUsd: formatUsd(PREMIUM_PASS_PRICE_CENTS),
      paymentsEnabled: paymentsEnabled(),
      season,
      owned: hasPremiumPass(char.userId, season),
      tiers: premiumTiers,
      overflow: {
        stepPoints: PREMIUM_OVERFLOW_STEP,
        nextTier: nextOverflowTier,
        nextPoints: nextOverflowPoints,
        remaining: Math.max(0, nextOverflowPoints - points),
        claimable: nextOverflowTier <= PREMIUM_TIERS.length + PREMIUM_OVERFLOW_CAP && points >= nextOverflowPoints,
        claimedCount: overflowClaimed,
        attributePoints: PREMIUM_OVERFLOW_AP,
        shards: PREMIUM_OVERFLOW_SHARDS,
        maxTier: PREMIUM_TIERS.length + PREMIUM_OVERFLOW_CAP,
      },
    },
  };
}

export function claimPassTier(charId: string, tier: number, now = Date.now()): { view: PassView; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const season = passSeasonId(now);
    const def = passTierDef(tier);
    if (!def) throw new HttpError(404, 'No such pass tier.', 'no_tier');

    const { points } = syncProgress(char, season, now);
    if (points < def.points) {
      throw new HttpError(400, `That tier needs ${def.points} season points.`, 'tier_locked');
    }
    const claimed = one<{ tier: number }>(
      'SELECT tier FROM season_claim WHERE user_id = ? AND season_id = ? AND tier = ?',
      char.userId,
      season,
      tier,
    );
    if (claimed) throw new HttpError(400, 'You already claimed that tier.', 'already_claimed');

    const cosmetic = COSMETIC_BY_ID.get(def.cosmeticId);
    if (!cosmetic) throw new HttpError(500, 'The reward is missing from the catalog.', 'bad_reward');

    // The claim row is written first: it is the one-per-tier gate, and every
    // part of the bundle is inside the same transaction, so a failure pays none
    // of it and a second claim finds the row and is refused. INSERT OR IGNORE
    // makes the gate hold under concurrent duplicate requests.
    const inserted = run(
      'INSERT OR IGNORE INTO season_claim (user_id, season_id, tier, cosmetic_id, claimed_at) VALUES (?, ?, ?, ?, ?)',
      char.userId,
      season,
      tier,
      cosmetic.id,
      now,
    );
    if (inserted.changes !== 1) throw new HttpError(400, 'You already claimed that tier.', 'already_claimed');
    const owned = one<{ ok: number }>(
      'SELECT 1 AS ok FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?',
      char.userId,
      cosmetic.id,
    );
    if (!owned) {
      run(
        'INSERT INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, 0)',
        char.userId,
        cosmetic.id,
        now,
      );
    }

    const parts = [cosmetic.name];

    if (def.itemId) {
      const instance = passItemInstance(def.itemId);
      addItem(char.id, instance, 1, {
        kind: 'reward',
        refType: 'pass',
        refId: `${season}:${tier}`,
      });
      parts.push(instance.name);
    }

    if (def.attributePoints) {
      grantAttributePoints(char, def.attributePoints);
      parts.push(`+${def.attributePoints} attribute point${def.attributePoints === 1 ? '' : 's'}`);
    }

    if (def.title && grantTitle(char, def.title)) {
      saveCharacter(char);
      parts.push(`the title ${def.title}`);
    }

    if (def.shards) {
      grantShards(char.userId, def.shards, {
        reason: 'pass_claim',
        refType: 'pass',
        refId: `${season}:${tier}`,
        idempotencyKey: `pass:${char.userId}:${season}:${tier}`,
        now,
      });
      parts.push(`+${def.shards} Aether Shards`);
    }

    audit(char.id, 'pass.claim', {
      season,
      tier,
      cosmeticId: cosmetic.id,
      itemId: def.itemId ?? null,
      attributePoints: def.attributePoints ?? 0,
      title: def.title ?? null,
      shards: def.shards ?? 0,
    });
    // Points were synced above, so the tier check reads the season as it stands.
    awardFor(char.id, [], now);
    return { view: passFor(char, now), message: `Claimed ${listParts(parts)}.` };
  });
}

/**
 * Claims one tier of the paid track. A mid-season purchase is retroactive: as
 * long as the entitlement for this season is active, every tier whose points
 * threshold is already reached can be claimed. Paid attribute points are never
 * capped. Overflow tiers past tier 6 repeat every 400 season points.
 */
export function claimPremiumPassTier(
  charId: string,
  tier: number,
  now = Date.now(),
): { view: PassView; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const season = passSeasonId(now);
    if (!hasPremiumPass(char.userId, season)) {
      throw new HttpError(403, 'Buy the premium season track to claim this reward.', 'premium_required');
    }
    const fixed = premiumTierDef(tier);
    const overflow = fixed ? null : premiumOverflowDef(tier);
    const def = fixed ?? overflow;
    if (!def) throw new HttpError(404, 'No such premium pass tier.', 'no_tier');
    const { points } = syncProgress(char, season, now);
    if (points < def.points) {
      throw new HttpError(400, `That tier needs ${def.points} season points.`, 'tier_locked');
    }
    if (overflow) {
      const claimedOverflow = all<{ tier: number }>(
        'SELECT tier FROM premium_pass_claim WHERE user_id = ? AND season_id = ? AND tier > ?',
        char.userId,
        season,
        PREMIUM_TIERS.length,
      ).length;
      if (tier > PREMIUM_TIERS.length + 1 + claimedOverflow) {
        throw new HttpError(400, 'Claim the earlier overflow tiers first.', 'overflow_order');
      }
    }
    const inserted = run(
      'INSERT OR IGNORE INTO premium_pass_claim (user_id, season_id, tier, claimed_at) VALUES (?, ?, ?, ?)',
      char.userId,
      season,
      tier,
      now,
    );
    if (inserted.changes !== 1) throw new HttpError(400, 'You already claimed that tier.', 'already_claimed');
    const parts: string[] = [];
    if (def.cosmeticId) {
      const cosmetic = COSMETIC_BY_ID.get(def.cosmeticId);
      if (cosmetic) {
        const owned = one<{ ok: number }>(
          'SELECT 1 AS ok FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?',
          char.userId,
          cosmetic.id,
        );
        if (!owned) {
          run(
            'INSERT INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, 0)',
            char.userId,
            cosmetic.id,
            now,
          );
          parts.push(cosmetic.name);
        }
      }
    }
    if (def.attributePoints > 0) {
      grantAttributePoints(char, def.attributePoints);
      parts.push(`+${def.attributePoints} attribute point${def.attributePoints === 1 ? '' : 's'}`);
    }
    if (def.shards > 0) {
      grantShards(char.userId, def.shards, {
        reason: 'premium_pass',
        refType: 'premium_pass',
        refId: `${season}:${tier}`,
        idempotencyKey: `premium:${char.userId}:${season}:${tier}`,
        now,
      });
      parts.push(`+${def.shards} Aether Shards`);
    }
    saveCharacter(char);
    audit(char.id, 'pass.premium_claim', {
      season,
      tier,
      cosmeticId: def.cosmeticId || null,
      attributePoints: def.attributePoints,
      shards: def.shards,
      overflow: Boolean(overflow),
    });
    awardFor(char.id, [], now);
    return { view: passFor(char, now), message: `Claimed premium tier ${tier}: ${listParts(parts)}.` };
  });
}
