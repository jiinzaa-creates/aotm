/**
 * Monetization launch: server-side prices, Stripe webhook grants and refunds,
 * Aether Shards, premium season track, Relic Banner gacha, Ascendant Boost and
 * rushing. Runs against the throwaway database supplied by scripts/test.mjs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { all, one, run } from '../server/db.ts';
import { HttpError } from '../server/errors.ts';
import { validateContent } from '../server/content/index.ts';
import { COSMETIC_BY_ID } from '../server/content/cosmetics.ts';
import { PASS_TIERS, passSeasonId } from '../server/content/pass.ts';
import {
  BOOST_OFFERS,
  DUPLICATE_SHARDS,
  FOUNDER_LAUNCH_START,
  FOUNDER_PRODUCT_ID,
  FOUNDER_WINDOW_MS,
  GACHA_EPIC_PITY,
  GACHA_LEGENDARY_PITY,
  GACHA_LEGENDARY_COMPANIONS,
  GACHA_RARITY_ODDS,
  GOLD_PACKS,
  PREMIUM_PASS_PRODUCT_ID,
  RUSH_OFFERS,
  SHARD_PACKS,
  STRIPE_PRODUCTS,
  STRIPE_PRODUCT_BY_ID,
  founderWindow,
  gachaBannerFor,
  monetizationContentErrors,
  nextGachaState,
  rollRarity,
  usdForShards,
} from '../server/content/monetization.ts';
import { grantShards, shardBalance, spendShards, clawbackShards } from '../server/game/shards.ts';
import {
  applyStripeEvent,
  buyBoost,
  buyGoldPack,
  buyShardCosmetic,
  gachaPull,
  rush,
  startCheckout,
  storeView,
} from '../server/game/store.ts';
import { buyCosmetic } from '../server/game/cosmetics.ts';
import { boostActive, boostExpiry, boostGoldFactor, boostXpFactor } from '../server/game/boost.ts';
import { claimPremiumPassTier, passFor } from '../server/game/pass.ts';
import { grantGold } from '../server/game/character.ts';
import { grantXp } from '../server/game/progression.ts';
import { renameAvailability } from '../server/game/rename.ts';
import { bountyDayStart } from '../server/content/bounties.ts';
import { paymentsEnabled } from '../server/stripe.ts';
import { verifyStripeSignature, stripeSignatureHeader } from '../server/stripe.ts';
import { derivedFor, loadCharacterOrThrow } from '../server/game/character.ts';

const NOW = Date.now();
const SEASON = passSeasonId(NOW);
const DAY = 86_400_000;
let seq = 0;

function seedCharacter(gold = 0): { userId: string; charId: string; username: string } {
  seq += 1;
  const userId = `u-mon-${seq}`;
  const charId = `c-mon-${seq}`;
  const username = `monster${seq}`;
  const name = `Monster Tester ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    username,
    username.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    gold,
    NOW,
    NOW,
  );
  return { userId, charId, username };
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof HttpError) return err.code;
    throw err;
  }
  return 'no_error';
}

async function asyncCodeOf(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof HttpError) return err.code;
    throw err;
  }
  return 'no_error';
}

function checkoutEvent(sessionId: string, productId: string, userId: string, extra: Record<string, unknown> = {}) {
  const product = STRIPE_PRODUCT_BY_ID.get(productId);
  return {
    id: `evt_${sessionId}`,
    type: 'checkout.session.completed',
    data: {
      object: {
        id: sessionId,
        payment_status: 'paid',
        amount_total: product?.amountCents ?? 0,
        currency: 'usd',
        payment_intent: `pi_${sessionId}`,
        metadata: { account_id: userId, product_id: productId, ...extra },
      },
    },
  };
}

function setPoints(userId: string, points: number): void {
  run(
    `INSERT INTO season_progress (user_id, season_id, points, last_event_id, day_start, day_points, updated_at)
     VALUES (?, ?, ?, 0, ?, 0, ?)
     ON CONFLICT(user_id, season_id) DO UPDATE SET points = excluded.points, updated_at = excluded.updated_at`,
    userId,
    SEASON,
    points,
    Math.floor(NOW / DAY) * DAY,
    NOW,
  );
}

/* ------------------------------------------------------------------ catalog --- */

test('the catalog is valid and the server-side prices match the launch spec', () => {
  assert.deepEqual(validateContent(), []);
  assert.deepEqual(monetizationContentErrors(), []);

  assert.equal(STRIPE_PRODUCT_BY_ID.get(FOUNDER_PRODUCT_ID)?.amountCents, 1499);
  assert.equal(STRIPE_PRODUCT_BY_ID.get(PREMIUM_PASS_PRODUCT_ID)?.amountCents, 499);
  assert.deepEqual(
    SHARD_PACKS.map((pack) => [pack.shards, pack.amountCents]),
    [
      [500, 499],
      [1100, 999],
      [2400, 1999],
      [6500, 4999],
    ],
  );
  for (const product of STRIPE_PRODUCTS) {
    assert.equal(STRIPE_PRODUCT_BY_ID.get(product.id), product);
    assert.ok(product.amountCents > 0);
  }
  assert.deepEqual(
    BOOST_OFFERS.map((offer) => [offer.shards, offer.days]),
    [
      [500, 7],
      [900, 28],
    ],
  );
  assert.equal(BOOST_OFFERS[0]!.xpPct, 50);
  assert.equal(BOOST_OFFERS[0]!.goldPct, 50);
  assert.equal(BOOST_OFFERS[0]!.lootPct, 25);
  assert.ok(RUSH_OFFERS.some((offer) => offer.id === 'pass_tier_skip' && offer.shards === 150));
  assert.ok(GOLD_PACKS.every((pack) => pack.shards > 0 && pack.gold > 0));
  assert.equal(usdForShards(100), 100);
});

test('founder window is 90 days from launch and closes after that', () => {
  assert.equal(founderWindow(FOUNDER_LAUNCH_START).open, true);
  assert.equal(founderWindow(FOUNDER_LAUNCH_START + FOUNDER_WINDOW_MS - 1).open, true);
  assert.equal(founderWindow(FOUNDER_LAUNCH_START + FOUNDER_WINDOW_MS).open, false);
  assert.equal(founderWindow(FOUNDER_LAUNCH_START - 1).open, false);
  assert.equal(founderWindow(FOUNDER_LAUNCH_START + FOUNDER_WINDOW_MS - DAY).daysLeft, 1);
});

test('checkout refuses a missing age attestation, an unknown product, and disabled payments', async () => {
  const { charId } = seedCharacter();
  const char = loadCharacterOrThrow(charId);
  assert.equal(await asyncCodeOf(() => startCheckout(char, 'shards-500', false, 'http://localhost', NOW)), 'age_attestation_required');
  assert.equal(await asyncCodeOf(() => startCheckout(char, 'not-a-product', true, 'http://localhost', NOW)), 'no_product');
  assert.equal(paymentsEnabled(), false, 'no Stripe keys are present in tests');
  assert.equal(
    await asyncCodeOf(() => startCheckout(char, 'shards-500', true, 'http://localhost', NOW)),
    'payments_disabled',
  );
  // Nothing was charged or granted by any refused checkout.
  assert.equal(shardBalance(char.userId), 0);
  assert.equal(one('SELECT COUNT(*) AS n FROM purchase_ledger')?.n, 0);
});

/* -------------------------------------------------------------------- shards --- */

test('shard grants and spends are ledgered and idempotent', () => {
  const { userId } = seedCharacter();
  const first = grantShards(userId, 500, { reason: 'test_grant', idempotencyKey: 'grant:one', now: NOW });
  assert.equal(first.granted, true);
  assert.equal(first.balance, 500);
  const again = grantShards(userId, 500, { reason: 'test_grant', idempotencyKey: 'grant:one', now: NOW });
  assert.equal(again.granted, false);
  assert.equal(again.balance, 500);
  assert.equal(all('SELECT * FROM shard_ledger WHERE user_id = ?', userId).length, 1);

  const spent = spendShards(userId, 100, { reason: 'test_spend', idempotencyKey: 'spend:one', now: NOW });
  assert.equal(spent.spent, true);
  assert.equal(spent.balance, 400);
  const spentAgain = spendShards(userId, 100, { reason: 'test_spend', idempotencyKey: 'spend:one', now: NOW });
  assert.equal(spentAgain.spent, false);
  assert.equal(spentAgain.balance, 400);

  assert.equal(codeOf(() => spendShards(userId, 900, { reason: 'too_much', now: NOW })), 'insufficient_shards');
  assert.equal(shardBalance(userId), 400);
  const rows = all<{ delta: number; balance_after: number }>(
    'SELECT delta, balance_after FROM shard_ledger WHERE user_id = ? ORDER BY created_at, rowid',
    userId,
  );
  assert.deepEqual(
    rows.map((row) => [row.delta, row.balance_after]),
    [
      [500, 500],
      [-100, 400],
    ],
  );
  // Clawback never takes the balance below zero.
  assert.equal(clawbackShards(userId, 1000, { reason: 'clawback', now: NOW }), 0);
  assert.equal(shardBalance(userId), 0);
});

/* ------------------------------------------------------------- webhook: grant --- */

test('Stripe webhook signatures verify, reject tampering, and reject old timestamps', () => {
  const secret = 'whsec_test_secret_value';
  const body = JSON.stringify({ id: 'evt_sig', type: 'checkout.session.completed' });
  const header = stripeSignatureHeader(body, secret, NOW);
  assert.equal(verifyStripeSignature(body, header, secret, NOW), true);
  assert.equal(verifyStripeSignature(`${body} `, header, secret, NOW), false, 'tampered body is refused');
  assert.equal(verifyStripeSignature(body, header, 'whsec_other', NOW), false, 'wrong secret is refused');
  assert.equal(verifyStripeSignature(body, '', secret, NOW), false);
  assert.equal(verifyStripeSignature(body, 'garbage', secret, NOW), false);
  assert.equal(
    verifyStripeSignature(body, stripeSignatureHeader(body, secret, NOW - 600_000), secret, NOW),
    false,
    'a replay older than the tolerance is refused',
  );
});

test('a paid checkout writes one ledger row and grants shards once; the redirect grants nothing', () => {
  const { userId, charId } = seedCharacter();
  const event = checkoutEvent('cs_shards_1', 'shards-1100', userId);
  const first = applyStripeEvent(event, NOW);
  assert.equal(first.outcome, 'granted');
  assert.equal(shardBalance(userId), 1100);
  const ledger = one<{ status: string; amount_cents: number; currency: string; user_id: string; paid_at: number }>(
    'SELECT status, amount_cents, currency, user_id, paid_at FROM purchase_ledger WHERE stripe_session_id = ?',
    'cs_shards_1',
  );
  assert.deepEqual(
    { ...ledger },
    { status: 'paid', amount_cents: 999, currency: 'USD', user_id: userId, paid_at: NOW },
  );
  const entry = one<{ reason: string; delta: number; ref_type: string }>(
    "SELECT reason, delta, ref_type FROM shard_ledger WHERE user_id = ? AND reason = 'purchase'",
    userId,
  );
  assert.equal(entry?.delta, 1100);
  assert.equal(entry?.ref_type, 'purchase_ledger');
  assert.ok(one("SELECT 1 AS ok FROM audit_log WHERE event = 'store.purchase'"));

  // The same event again, or a second event for the same session, grants nothing.
  assert.equal(applyStripeEvent(event, NOW + 1000).outcome, 'duplicate');
  assert.equal(shardBalance(userId), 1100);
  assert.equal(one('SELECT COUNT(*) AS n FROM purchase_ledger WHERE stripe_session_id = ?', 'cs_shards_1')?.n, 1);

  // A session that has not been paid grants nothing and writes no ledger row.
  const pending = checkoutEvent('cs_unpaid', 'shards-500', userId);
  pending.data.object.payment_status = 'unpaid';
  assert.equal(applyStripeEvent(pending, NOW).outcome, 'pending');
  assert.equal(shardBalance(userId), 1100);
  assert.equal(one('SELECT COUNT(*) AS n FROM purchase_ledger WHERE stripe_session_id = ?', 'cs_unpaid')?.n, 0);
  assert.ok(loadCharacterOrThrow(charId));
});

test('an unknown product id grants nothing but still writes an auditable ledger row', () => {
  const { userId } = seedCharacter();
  const result = applyStripeEvent(checkoutEvent('cs_unknown', 'not-a-product', userId), NOW);
  assert.equal(result.outcome, 'unknown_product');
  assert.equal(shardBalance(userId), 0);
  const row = one<{ status: string; detail_json: string }>(
    'SELECT status, detail_json FROM purchase_ledger WHERE stripe_session_id = ?',
    'cs_unknown',
  );
  assert.equal(row?.status, 'paid');
  assert.equal(JSON.parse(row!.detail_json).error, 'unknown_product');
});

test('the Founder pack is one-time, cosmetic only, grants the title and cannot be resold', async () => {
  const { userId, charId, username } = seedCharacter();
  const result = applyStripeEvent(checkoutEvent('cs_founder_1', 'founder-pack', userId), NOW);
  assert.equal(result.outcome, 'granted');
  const entitlement = one<{ kind: string; revoked_at: number | null }>(
    "SELECT kind, revoked_at FROM premium_entitlement WHERE user_id = ? AND kind = 'founder'",
    userId,
  );
  assert.equal(entitlement?.kind, 'founder');
  assert.equal(entitlement?.revoked_at, null);
  const founderPieces = all<{ cosmetic_id: string }>(
    "SELECT cosmetic_id FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id IN ('founder-mantle', 'founder-halo', 'founder-frame')",
    userId,
  );
  assert.equal(founderPieces.length, 3);
  assert.ok(loadCharacterOrThrow(charId).titles.includes('Founder'));

  const view = storeView(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.founder.owned, true);
  assert.ok(view.founder.hall.includes(username));
  assert.equal(view.founder.priceCents, 1499);
  // Already owned: checkout refuses before it could charge again (never resold).
  assert.equal(
    await asyncCodeOf(() => startCheckout(loadCharacterOrThrow(charId), 'founder-pack', true, 'http://localhost', NOW)),
    'already_owned',
  );
  // A different account cannot get a second founder grant on the same account,
  // and the founder window still closes for everyone else after 90 days.
  const late = seedCharacter();
  assert.equal(
    await asyncCodeOf(() =>
      startCheckout(loadCharacterOrThrow(late.charId), 'founder-pack', true, 'http://localhost', FOUNDER_LAUNCH_START + FOUNDER_WINDOW_MS + DAY),
    ),
    'founder_closed',
  );
});

/* ------------------------------------------------------------ webhook: refund --- */

test('a refund marks the ledger and claws back unspent shards; characters stay', () => {
  const { userId, charId } = seedCharacter();
  applyStripeEvent(checkoutEvent('cs_refund_1', 'shards-1100', userId), NOW);
  assert.equal(shardBalance(userId), 1100);
  spendShards(userId, 200, { reason: 'test_spend', now: NOW });
  assert.equal(shardBalance(userId), 900);

  const refund = {
    id: 'evt_refund_1',
    type: 'charge.refunded',
    data: { object: { payment_intent: 'pi_cs_refund_1' } },
  };
  assert.equal(applyStripeEvent(refund, NOW + 1000).outcome, 'refunded');
  const row = one<{ status: string; refunded_at: number | null }>(
    'SELECT status, refunded_at FROM purchase_ledger WHERE stripe_session_id = ?',
    'cs_refund_1',
  );
  assert.equal(row?.status, 'refunded');
  assert.equal(row?.refunded_at, NOW + 1000);
  assert.equal(shardBalance(userId), 0, 'only the remaining balance is clawed back');
  assert.ok(loadCharacterOrThrow(charId), 'the character is never deleted by a refund');
  assert.equal(applyStripeEvent(refund, NOW + 2000).outcome, 'duplicate');
});

test('a Founder chargeback revokes pack cosmetics and title but never deletes the character', () => {
  const { userId, charId } = seedCharacter();
  applyStripeEvent(checkoutEvent('cs_founder_cb', 'founder-pack', userId), NOW);
  assert.ok(loadCharacterOrThrow(charId).titles.includes('Founder'));

  const dispute = {
    id: 'evt_dispute_1',
    type: 'charge.dispute.created',
    data: { object: { payment_intent: 'pi_cs_founder_cb' } },
  };
  assert.equal(applyStripeEvent(dispute, NOW + 1000).outcome, 'chargeback');
  const entitlement = one<{ revoked_at: number | null }>(
    "SELECT revoked_at FROM premium_entitlement WHERE user_id = ? AND kind = 'founder'",
    userId,
  );
  assert.equal(entitlement?.revoked_at, NOW + 1000);
  assert.equal(
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id IN ('founder-mantle', 'founder-halo', 'founder-frame')",
      userId,
    )?.n,
    0,
  );
  const char = loadCharacterOrThrow(charId);
  assert.equal(char.titles.includes('Founder'), false);
  assert.equal(char.id, charId, 'progress and the character survive');
  const ledger = one<{ status: string }>('SELECT status FROM purchase_ledger WHERE stripe_session_id = ?', 'cs_founder_cb');
  assert.equal(ledger?.status, 'chargeback');
});

test('a premium track refund revokes unclaimed tiers and keeps claimed rewards', () => {
  const { userId, charId } = seedCharacter();
  setPoints(userId, 600);
  applyStripeEvent(checkoutEvent('cs_prem_refund', 'premium-pass', userId, { season_id: SEASON }), NOW);
  claimPremiumPassTier(charId, 1, NOW);
  const refund = { id: 'evt_r', type: 'charge.refunded', data: { object: { payment_intent: 'pi_cs_prem_refund' } } };
  assert.equal(applyStripeEvent(refund, NOW + 1000).outcome, 'refunded');
  assert.equal(codeOf(() => claimPremiumPassTier(charId, 2, NOW)), 'premium_required');
  assert.equal(one('SELECT 1 AS ok FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?', userId, 'premium-ember-crown')?.ok, 1);
});

/* ---------------------------------------------------------------- premium pass --- */

test('the premium track costs $4.99, pays +12 AP with no cap, and unlocks reached tiers mid-season', () => {
  const { userId, charId } = seedCharacter();
  assert.equal(codeOf(() => claimPremiumPassTier(charId, 1, NOW)), 'premium_required');
  setPoints(userId, 2200);
  applyStripeEvent(checkoutEvent('cs_premium_1', 'premium-pass', userId, { season_id: SEASON }), NOW);
  const view = passFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.premium.owned, true);
  assert.equal(view.premium.priceCents, 499);
  assert.equal(view.premium.priceUsd, '$4.99');
  assert.equal(view.premium.tiers.length, 6);
  assert.equal(
    view.premium.tiers.reduce((sum, tier) => sum + tier.attributePoints, 0),
    12,
  );
  assert.ok(view.premium.tiers.every((tier) => tier.reached && !tier.claimed));

  for (let tier = 1; tier <= 6; tier++) {
    claimPremiumPassTier(charId, tier, NOW);
  }
  const char = loadCharacterOrThrow(charId);
  assert.equal(char.attributePoints, 12, 'all 12 purchased points land and are not capped');
  const premiumShardRows = all<{ delta: number }>(
    "SELECT delta FROM shard_ledger WHERE user_id = ? AND reason = 'premium_pass'",
    userId,
  );
  assert.equal(premiumShardRows.length, 6);
  assert.equal(
    premiumShardRows.reduce((sum, row) => sum + row.delta, 0),
    300,
    '6 tiers × 50 shards',
  );
  assert.ok(shardBalance(userId) >= 300);
  const premiumCosmetics = all(
    "SELECT cosmetic_id FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id IN ('premium-ember-crown','premium-archive-halo','premium-cinder-stag','premium-gilded-frame','premium-sovereign-mantle','premium-eclipse-ring')",
    userId,
  );
  assert.equal(premiumCosmetics.length, 6);
  assert.equal(codeOf(() => claimPremiumPassTier(charId, 1, NOW)), 'already_claimed');
  assert.equal(one("SELECT 1 AS ok FROM audit_log WHERE event = 'pass.premium_claim'")?.ok, 1);
});

test('premium overflow tiers repeat past tier 6 for AP and shards', () => {
  const { userId, charId } = seedCharacter();
  setPoints(userId, 2200);
  applyStripeEvent(checkoutEvent('cs_premium_overflow', 'premium-pass', userId, { season_id: SEASON }), NOW);
  for (let tier = 1; tier <= 6; tier++) claimPremiumPassTier(charId, tier, NOW);
  const beforeShards = shardBalance(userId);
  const beforeAp = loadCharacterOrThrow(charId).attributePoints;

  // Tier 7 opens at 2600 points, tier 8 at 3000, tier 9 at 3400.
  setPoints(userId, 3400);
  assert.equal(codeOf(() => claimPremiumPassTier(charId, 9, NOW)), 'overflow_order');
  setPoints(userId, 3000);
  let view = passFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.premium.overflow.nextTier, 7);
  assert.equal(view.premium.overflow.nextPoints, 2600);
  assert.equal(view.premium.overflow.claimable, true);
  claimPremiumPassTier(charId, 7, NOW);
  assert.equal(loadCharacterOrThrow(charId).attributePoints, beforeAp + 1);
  assert.equal(shardBalance(userId), beforeShards + 40);
  claimPremiumPassTier(charId, 8, NOW);
  view = passFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.premium.overflow.nextTier, 9);
  assert.equal(view.premium.overflow.remaining, 400);
  assert.equal(view.premium.overflow.claimable, false);
  assert.equal(codeOf(() => claimPremiumPassTier(charId, 9, NOW)), 'tier_locked');
  assert.equal(codeOf(() => claimPremiumPassTier(charId, 999, NOW)), 'no_tier');
});

/* ---------------------------------------------------------------------- gacha --- */

test('Relic Banner odds match the published rates, have every reward kind, and pity guarantees', () => {
  assert.equal(GACHA_RARITY_ODDS.legendary, 0.01);
  assert.equal(GACHA_RARITY_ODDS.epic, 0.09);
  assert.equal(GACHA_RARITY_ODDS.rare, 0.3);
  assert.equal(GACHA_RARITY_ODDS.common, 0.6);
  assert.ok(Math.abs(Object.values(GACHA_RARITY_ODDS).reduce((a, b) => a + b, 0) - 1) < 1e-9);

  const { start, end } = { start: NOW - DAY, end: NOW + 27 * DAY };
  const banner = gachaBannerFor(NOW, SEASON, start, end);
  const kinds = new Set<string>(banner.pool.map((entry) => entry.kind));
  for (const kind of ['companion', 'cosmetic', 'item', 'attribute_points', 'gold']) {
    assert.ok(kinds.has(kind), `the pool includes ${kind}`);
  }
  const featured = banner.pool.find((entry) => entry.rarity === 'legendary');
  assert.equal(featured?.kind, 'companion');
  assert.equal(featured?.id, GACHA_LEGENDARY_COMPANIONS[0]!.id);
  assert.equal(banner.pool.filter((entry) => entry.rarity === 'legendary').length, 1, 'banner legendary is featured');
  assert.ok(DUPLICATE_SHARDS.legendary > DUPLICATE_SHARDS.epic && DUPLICATE_SHARDS.epic > DUPLICATE_SHARDS.rare);

  const counts = { common: 0, rare: 0, epic: 0, legendary: 0 };
  const trials = 20_000;
  for (let i = 0; i < trials; i++) {
    const { rarity } = rollRarity(`odds-seed-${i}`, { sinceEpic: 0, sinceLegendary: 0 });
    counts[rarity] += 1;
  }
  assert.ok(Math.abs(counts.legendary / trials - 0.01) < 0.004, `legendary rate ${counts.legendary}/20000`);
  assert.ok(Math.abs(counts.epic / trials - 0.09) < 0.012, `epic rate ${counts.epic}/20000`);
  assert.ok(Math.abs(counts.rare / trials - 0.3) < 0.02, `rare rate ${counts.rare}/20000`);
  assert.ok(Math.abs(counts.common / trials - 0.6) < 0.02, `common rate ${counts.common}/20000`);

  // Find a seed that rolls common without pity, then prove both pity floors.
  let commonSeed = '';
  for (let i = 0; i < 500 && !commonSeed; i++) {
    const seed = `pity-seed-${i}`;
    if (rollRarity(seed, { sinceEpic: 0, sinceLegendary: 0 }).rarity === 'common') commonSeed = seed;
  }
  assert.ok(commonSeed, 'found a common seed');
  assert.equal(rollRarity(commonSeed, { sinceEpic: GACHA_EPIC_PITY - 1, sinceLegendary: 0 }).rarity, 'epic');
  assert.equal(rollRarity(commonSeed, { sinceEpic: GACHA_EPIC_PITY - 1, sinceLegendary: 0 }).pity, true);
  const legendary = rollRarity(commonSeed, { sinceEpic: 0, sinceLegendary: GACHA_LEGENDARY_PITY - 1 });
  assert.equal(legendary.rarity, 'legendary');
  assert.equal(legendary.pity, true);
  assert.deepEqual(nextGachaState({ sinceEpic: 4, sinceLegendary: 10 }, 'rare'), { sinceEpic: 5, sinceLegendary: 11 });
  assert.deepEqual(nextGachaState({ sinceEpic: 4, sinceLegendary: 10 }, 'epic'), { sinceEpic: 0, sinceLegendary: 11 });
  assert.deepEqual(nextGachaState({ sinceEpic: 4, sinceLegendary: 10 }, 'legendary'), { sinceEpic: 0, sinceLegendary: 0 });
});

test('gacha pulls cost shards, log seed and result, persist pity across banners, and convert duplicates', () => {
  const { userId, charId } = seedCharacter();
  grantShards(userId, 2000, { reason: 'test', now: NOW });
  const single = gachaPull(charId, 1, NOW);
  assert.equal(single.balance, 1900);
  assert.equal(single.results.length, 1);
  assert.equal(single.results[0]!.seed.length, 32);
  const pullRow = one<{ banner_id: string; seed: string; cost_shards: number; rarity: string }>(
    'SELECT banner_id, seed, cost_shards, rarity FROM gacha_pull WHERE user_id = ? ORDER BY rowid DESC LIMIT 1',
    userId,
  );
  assert.equal(pullRow?.banner_id, `relic-${SEASON}`);
  assert.equal(pullRow?.seed, single.results[0]!.seed);
  assert.equal(pullRow?.cost_shards, 100);

  const ten = gachaPull(charId, 10, NOW);
  assert.equal(ten.balance, 1000);
  assert.equal(ten.results.length, 10);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM gacha_pull WHERE user_id = ?', userId)?.n,
    11,
  );
  const pity = one<{ total_pulls: number; since_epic: number; since_legendary: number }>(
    'SELECT total_pulls, since_epic, since_legendary FROM gacha_pity WHERE user_id = ?',
    userId,
  );
  assert.equal(pity?.total_pulls, 11);

  // Pity counters persist across banners: forcing the legendary pity pays the
  // banner companion once, then a second forced legendary is a duplicate -> 400 shards.
  const featured = GACHA_LEGENDARY_COMPANIONS[0]!.id;
  const dupe = seedCharacter();
  grantShards(dupe.userId, 1000, { reason: 'test', now: NOW });
  run(
    "INSERT INTO gacha_pity (user_id, since_epic, since_legendary, total_pulls, updated_at) VALUES (?, 0, 89, 0, ?)",
    dupe.userId,
    NOW,
  );
  const first = gachaPull(dupe.charId, 1, NOW);
  assert.equal(first.results[0]!.rarity, 'legendary');
  assert.equal(first.results[0]!.id, featured);
  assert.equal(first.results[0]!.duplicate, false);
  assert.equal(one('SELECT 1 AS ok FROM gacha_collectible WHERE user_id = ? AND collectible_id = ?', dupe.userId, featured)?.ok, 1);
  const firstPity = one<{ since_legendary: number; since_epic: number }>(
    'SELECT since_legendary, since_epic FROM gacha_pity WHERE user_id = ?',
    dupe.userId,
  );
  assert.deepEqual({ ...firstPity }, { since_legendary: 0, since_epic: 0 }, 'the legendary resets both counters');

  const balanceBefore = first.balance;
  run("UPDATE gacha_pity SET since_legendary = 89, since_epic = 0 WHERE user_id = ?", dupe.userId);
  const second = gachaPull(dupe.charId, 1, NOW);
  assert.equal(second.results[0]!.duplicate, true);
  assert.equal(second.results[0]!.shardsReturned, DUPLICATE_SHARDS.legendary);
  assert.equal(second.balance, balanceBefore - 100 + DUPLICATE_SHARDS.legendary);
  const dupeRow = one<{ duplicate: number; shards_returned: number }>(
    'SELECT duplicate, shards_returned FROM gacha_pull WHERE user_id = ? ORDER BY rowid DESC LIMIT 1',
    dupe.userId,
  );
  assert.equal(dupeRow?.duplicate, 1);
  assert.equal(dupeRow?.shards_returned, DUPLICATE_SHARDS.legendary);
  // The counter lives on the account, not the banner, so it is still there
  // after the season rotates to a new banner id.
  const nextBanner = gachaBannerFor(NOW + 28 * DAY, passSeasonId(NOW + 28 * DAY), NOW + 28 * DAY, NOW + 56 * DAY);
  assert.notEqual(nextBanner.id, `relic-${SEASON}`);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM gacha_pity WHERE user_id = ?', dupe.userId)?.n,
    1,
  );

  // A pull with no shards is refused and logs no pull.
  const broke = seedCharacter();
  assert.equal(codeOf(() => gachaPull(broke.charId, 1, NOW)), 'insufficient_shards');
  assert.equal(one('SELECT COUNT(*) AS n FROM gacha_pull WHERE user_id = ?', broke.userId)?.n, 0);
  assert.equal(codeOf(() => gachaPull(charId, 3, NOW)), 'bad_pull_count');
});

/* ---------------------------------------------------------------------- boost --- */

test('Ascendant Boost spends shards, expires on the server clock, extends without multiplying, and raises rewards', () => {
  const first = seedCharacter();
  assert.equal(codeOf(() => buyBoost(first.charId, 'boost-7d', NOW)), 'insufficient_shards');
  grantShards(first.userId, 1000, { reason: 'test', now: NOW });
  assert.equal(boostActive(first.userId, NOW), false);
  const bought = buyBoost(first.charId, 'boost-7d', NOW);
  assert.equal(shardBalance(first.userId), 500);
  assert.equal(bought.expiresAt, NOW + 7 * DAY);
  assert.equal(boostExpiry(first.userId, NOW), NOW + 7 * DAY);
  assert.equal(boostActive(first.userId, NOW + 7 * DAY), false, 'expired at the exact expiry instant');
  assert.equal(boostActive(first.userId, NOW + 7 * DAY - 1), true);
  assert.equal(boostXpFactor(first.userId, NOW), 1.5);
  assert.equal(boostGoldFactor(first.userId, NOW), 1.5);
  assert.equal(boostGoldFactor(first.userId, NOW + 7 * DAY), 1);

  // Buying 28 more days while 7 are active adds from the existing expiry, not from now × 2.
  grantShards(first.userId, 500, { reason: 'test', now: NOW });
  const extended = buyBoost(first.charId, 'boost-28d', NOW + 1);
  assert.equal(extended.expiresAt, NOW + 7 * DAY + 28 * DAY);
  assert.equal(boostExpiry(first.userId, NOW + 1), NOW + 7 * DAY + 28 * DAY);

  // XP: +50% for a boosted account against an identical unboosted one.
  const plain = seedCharacter();
  const baseXp = grantXp(loadCharacterOrThrow(plain.charId), 100).xpGained;
  const boostedXp = grantXp(loadCharacterOrThrow(first.charId), 100).xpGained;
  assert.equal(boostedXp, Math.round(baseXp * 1.5));

  // Gold: combat and quest receipts are +50%; shop receipts are not.
  const plainGold = loadCharacterOrThrow(plain.charId);
  const boostedGold = loadCharacterOrThrow(first.charId);
  grantGold(plainGold, 100, { kind: 'combat', refType: 'combat' });
  grantGold(boostedGold, 100, { kind: 'combat', refType: 'combat' });
  assert.equal(plainGold.gold, 100);
  assert.equal(boostedGold.gold, 150);
  grantGold(boostedGold, 100, { kind: 'shop', refType: 'sale' });
  assert.equal(boostedGold.gold, 250, 'shop sales are not boosted');
});

/* ----------------------------------------------------------------------- rush --- */

test('rush costs match the spec and quest objectives are never rushable', () => {
  const { userId, charId } = seedCharacter();
  grantShards(userId, 5000, { reason: 'test', now: NOW });
  const char = loadCharacterOrThrow(charId);
  const maxStamina = derivedFor(char).maxStamina;
  run('UPDATE characters SET stamina = 1 WHERE id = ?', charId);

  const before = shardBalance(userId);
  assert.equal(codeOf(() => rush(charId, 'quest_objective', undefined, NOW)), 'not_rushable');
  assert.equal(codeOf(() => rush(charId, 'quest_objective_completion', undefined, NOW)), 'not_rushable');
  assert.equal(shardBalance(userId), before, 'a refused quest rush costs nothing');

  rush(charId, 'stamina_refill', undefined, NOW);
  assert.equal(shardBalance(userId), before - 80);
  assert.equal(loadCharacterOrThrow(charId).stamina, maxStamina);

  // Pass tier skip: 150 shards for the next free tier, one tier at a time.
  setPoints(userId, 0);
  assert.equal(codeOf(() => rush(charId, 'pass_tier_skip', 3, NOW)), 'not_next_tier');
  rush(charId, 'pass_tier_skip', undefined, NOW);
  assert.equal(shardBalance(userId), before - 80 - 150);
  assert.equal(passFor(loadCharacterOrThrow(charId), NOW).points, PASS_TIERS[0]!.points);
  assert.equal(passFor(loadCharacterOrThrow(charId), NOW).tiers[0]!.reached, true);

  // Daily cap reset: clears today's used points but keeps season points.
  run('UPDATE season_progress SET day_points = 400, day_start = ? WHERE user_id = ? AND season_id = ?', Math.floor(NOW / DAY) * DAY, userId, SEASON);
  rush(charId, 'pass_cap_reset', undefined, NOW);
  const cap = one<{ day_points: number; points: number }>(
    'SELECT day_points, points FROM season_progress WHERE user_id = ? AND season_id = ?',
    userId,
    SEASON,
  );
  assert.equal(cap?.day_points, 0);
  assert.equal(cap?.points, PASS_TIERS[0]!.points);

  // Bounty refresh: clears today's daily hunt rows.
  run(
    'INSERT INTO bounty_progress (id, char_id, bounty_id, period_start, progress, claimed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)',
    `bp-${charId}`,
    charId,
    'test-bounty',
    bountyDayStart(NOW),
    1,
    NOW,
    NOW,
  );
  rush(charId, 'bounty_refresh', undefined, NOW);
  assert.equal(
    one('SELECT COUNT(*) AS n FROM bounty_progress WHERE char_id = ? AND period_start = ?', charId, bountyDayStart(NOW))?.n,
    0,
  );

  // Rename cooldown skip: clears the 30-day stamp so a rename is available now.
  run(
    "INSERT INTO character_rename_state (char_id, last_renamed_at, show_former_name, updated_at) VALUES (?, ?, 0, ?)",
    charId,
    NOW,
    NOW,
  );
  assert.equal(renameAvailability(charId, NOW).canRename, false);
  rush(charId, 'rename_cooldown_skip', undefined, NOW);
  assert.equal(renameAvailability(charId, NOW).canRename, true);
  assert.equal(shardBalance(userId), before - 80 - 150 - 100 - 100 - 200);

  assert.equal(codeOf(() => rush(charId, 'not-a-rush', undefined, NOW)), 'no_offer');
});

/* ------------------------------------------------------ shard store purchases --- */

test('shards buy premium cosmetics and gold packs; gold cosmetics stay gold-only', () => {
  const { userId, charId } = seedCharacter();
  grantShards(userId, 1000, { reason: 'test', now: NOW });
  assert.equal(codeOf(() => buyCosmetic(charId, 'shard-aether-frame')), 'not_for_sale');
  const bought = buyShardCosmetic(charId, 'shard-aether-frame', NOW);
  assert.match(bought.message, /250 Aether Shards/);
  assert.equal(shardBalance(userId), 750);
  assert.equal(COSMETIC_BY_ID.get('shard-aether-frame')?.source, 'shards');
  assert.equal(codeOf(() => buyShardCosmetic(charId, 'shard-aether-frame', NOW)), 'already_owned');
  assert.equal(codeOf(() => buyShardCosmetic(charId, 'ashen-duelist', NOW)), 'not_for_shards');

  const gold = buyGoldPack(charId, 'gold-1000', NOW);
  assert.match(gold.message, /1,000 gold/);
  assert.equal(shardBalance(userId), 700);
  assert.equal(loadCharacterOrThrow(charId).gold, 1000, 'gold pack pays gold and boost does not inflate shop gold');
  assert.equal(codeOf(() => buyGoldPack(charId, 'nope', NOW)), 'no_pack');
});

/* ------------------------------------------------------------------ store view --- */

test('the store view is honest when payments are disabled and shows every price, odd and policy', () => {
  const { charId } = seedCharacter();
  const view = storeView(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.paymentsEnabled, false);
  assert.equal(view.shards, 0);
  assert.equal(view.currency, 'USD');
  assert.equal(view.products.find((p) => p.id === 'founder-pack')?.priceUsd, '$14.99');
  assert.equal(view.products.find((p) => p.id === 'premium-pass')?.priceUsd, '$4.99');
  assert.equal(view.products.find((p) => p.id === 'shards-6500')?.priceUsd, '$49.99');
  assert.equal(view.founder.window.open, true);
  assert.equal(view.founder.contents.length >= 5, true);
  assert.equal(view.gacha.costs.single, 100);
  assert.equal(view.gacha.costs.ten, 900);
  assert.equal(view.gacha.pity.epicAt, GACHA_EPIC_PITY);
  assert.equal(view.gacha.pity.legendaryAt, GACHA_LEGENDARY_PITY);
  assert.equal(view.gacha.odds.length, 4);
  assert.ok(view.gacha.pool.length >= 5);
  assert.equal(view.boost.offers.length, 2);
  assert.equal(view.rushes.length, RUSH_OFFERS.length);
  for (const offer of view.rushes) {
    assert.equal(offer.priceUsd, `$${(usdForShards(offer.shards) / 100).toFixed(2)}`);
    assert.ok(offer.priceUsd.startsWith('$'));
  }
  assert.match(view.refundPolicy, /14 days on unused items/i);
  assert.match(view.refundPolicy, /chargeback/i);
  assert.match(view.receiptNote, /Stripe emails your receipt/i);
  assert.match(view.receiptNote, /never sees or stores your card/i);
  assert.ok(view.shardCosmetics.length >= 3);
  assert.ok(view.shardCosmetics.every((item) => item.shardPrice > 0 && !/^\$NaN/.test(item.priceUsd)));
  assert.ok(view.goldPacks.length >= 1);
});

/* ---------------------------------------------------------------------- legal --- */

test('legal pages no longer claim the game takes no money and state paid power, gacha, refunds and ledger retention', () => {
  const text = readFileSync('web/src/panels/Legal.tsx', 'utf8');
  const flat = text.replace(/\s+/g, ' ');
  assert.doesNotMatch(flat, /takes no money/i);
  assert.doesNotMatch(flat, /nothing in the game is sold for real money/i);
  assert.doesNotMatch(flat, /no premium currency/i);
  assert.doesNotMatch(flat, /no payment data/i);
  for (const phrase of [
    'Power is sold here',
    'Randomized items (Relic Banner)',
    'legendary 1%, epic 9%, rare 30%, common 60%',
    'within 30 pulls',
    'within 90 pulls',
    '18 or older, or have a parent or guardian’s consent',
    '14 days of purchase for unused items',
    'chargeback',
    'Stripe',
    'purchase ledger rows are kept after account deletion',
    'cleared to NULL',
    'No trading accounts, gold or items for real money',
    'stays spendable on cosmetics',
  ]) {
    assert.ok(flat.toLowerCase().includes(phrase.toLowerCase()), `legal never states: ${phrase}`);
  }
});
