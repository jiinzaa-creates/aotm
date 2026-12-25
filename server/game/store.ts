/**
 * Monetization domain: purchases, entitlements, Aether Shards, the Relic
 * Banner, Ascendant Boost, rushing and the store view.
 *
 * Grants happen in one place: the signed Stripe webhook. The client success
 * redirect grants nothing. Every webhook event is idempotent on the Stripe
 * session id, and the ledger row, entitlement and shards are written in one
 * transaction. Refunds and chargebacks mark the ledger and revoke what was
 * stated: unclaimed premium track and Founder pack items. Characters, items
 * and progress are never deleted.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { all, audit, one, run, tx } from '../db.ts';
import { HttpError } from '../http.ts';
import {
  BOOST_BY_ID,
  BOOST_OFFERS,
  DUPLICATE_SHARDS,
  FOUNDER_PRODUCT_ID,
  FOUNDER_PRICE_CENTS,
  GACHA_EPIC_PITY,
  GACHA_LEGENDARY_COMPANIONS,
  GACHA_LEGENDARY_PITY,
  GACHA_RARITY_ODDS,
  GACHA_SINGLE_COST,
  GACHA_TEN_COST,
  GOLD_PACKS,
  GOLD_PACK_BY_ID,
  NOT_RUSHABLE,
  PREMIUM_PASS_PRICE_CENTS,
  PREMIUM_PASS_PRODUCT_ID,
  RUSH_BY_ID,
  RUSH_OFFERS,
  SHARD_PACKS,
  STRIPE_PRODUCT_BY_ID,
  STRIPE_PRODUCTS,
  formatUsd,
  founderWindow,
  gachaBannerFor,
  nextGachaState,
  rollGacha,
  usdForShards,
  type GachaRarity,
  type StripeProduct,
} from '../content/monetization.ts';
import { COSMETICS, COSMETIC_BY_ID } from '../content/cosmetics.ts';
import { PASS_TIERS, passSeasonId, passSeasonWindow } from '../content/pass.ts';
import { bountyDayStart } from '../content/bounties.ts';
import type { Character } from '../core.ts';
import {
  addItem,
  derivedFor,
  grantAttributePoints,
  grantGold,
  grantTitle,
  loadCharacterByUser,
  loadCharacterOrThrow,
  saveCharacter,
} from './character.ts';
import { generateItem } from './loot.ts';
import { syncedSeasonPoints } from './pass.ts';
import { clawbackShards, grantShards, shardBalance, spendShards } from './shards.ts';
import { everBoughtFounder, hasPremiumPass, isFounder } from './entitlements.ts';
import { paymentsEnabled } from '../stripe.ts';
import { extendBoost, boostExpiry } from './boost.ts';

export { grantShards, shardBalance, spendShards } from './shards.ts';
export { hasPremiumPass, isFounder } from './entitlements.ts';
export { paymentsEnabled } from '../stripe.ts';

const DAY = 86_400_000;
const utcDay = (at: number) => Math.floor(at / DAY) * DAY;

/* ------------------------------------------------------------- entitlements --- */

function userCharacterIds(userId: string): string[] {
  return all<{ id: string }>('SELECT id FROM characters WHERE user_id = ?', userId).map((row) => row.id);
}

function grantFounderCosmetics(userId: string, now: number): void {
  for (const cosmetic of COSMETICS) {
    if (cosmetic.source !== 'founder') continue;
    run(
      'INSERT OR IGNORE INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, 0)',
      userId,
      cosmetic.id,
      now,
    );
  }
}

function revokeFounder(userId: string, now: number): void {
  const cosmeticIds = COSMETICS.filter((c) => c.source === 'founder').map((c) => c.id);
  for (const cosmeticId of cosmeticIds) {
    run('DELETE FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?', userId, cosmeticId);
    run(
      'DELETE FROM cosmetic_equipped WHERE cosmetic_id = ? AND character_id IN (SELECT id FROM characters WHERE user_id = ?)',
      cosmeticId,
      userId,
    );
  }
  for (const charId of userCharacterIds(userId)) {
    const char = loadCharacterOrThrow(charId);
    if (char.titles.includes('Founder')) {
      char.titles = char.titles.filter((title) => title !== 'Founder');
      saveCharacter(char);
    }
  }
  void now;
}

function insertEntitlement(
  userId: string,
  kind: 'founder' | 'premium_pass',
  productId: string,
  seasonId: string | null,
  sourceRef: string,
  now: number,
): void {
  run(
    `INSERT INTO premium_entitlement (id, user_id, kind, product_id, season_id, source_ref, granted_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
    `ent-${randomUUID()}`,
    userId,
    kind,
    productId,
    seasonId,
    sourceRef,
    now,
  );
}

/* ----------------------------------------------------------------- webhooks --- */

export interface StripeEventLike {
  id?: string;
  type?: string;
  data?: { object?: Record<string, unknown> };
}

export interface StripeEventResult {
  outcome: string;
  sessionId?: string;
  productId?: string;
  userId?: string;
}

interface PurchaseRow {
  id: string;
  user_id: string | null;
  product_id: string;
  amount_cents: number;
  currency: string;
  stripe_session_id: string;
  stripe_payment_intent: string | null;
  status: string;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function markLedgerStatus(
  row: PurchaseRow,
  status: 'refunded' | 'chargeback',
  now: number,
  detail: Record<string, unknown>,
): void {
  run(
    'UPDATE purchase_ledger SET status = ?, refunded_at = ?, detail_json = ? WHERE id = ?',
    status,
    now,
    JSON.stringify({ ...JSON.parse(JSON.stringify(detail)), at: now }),
    row.id,
  );
}

function revokeForPurchase(row: PurchaseRow, status: 'refunded' | 'chargeback', now: number): void {
  const userId = row.user_id;
  if (!userId) return;
  const product = STRIPE_PRODUCT_BY_ID.get(row.product_id);
  if (!product) return;
  if (product.kind === 'founder') {
    run(
      "UPDATE premium_entitlement SET revoked_at = ? WHERE user_id = ? AND kind = 'founder' AND source_ref = ? AND revoked_at IS NULL",
      now,
      userId,
      row.stripe_session_id,
    );
    revokeFounder(userId, now);
    audit(null, 'store.founder_revoked', { ledgerId: row.id, status });
  } else if (product.kind === 'premium_pass') {
    run(
      "UPDATE premium_entitlement SET revoked_at = ? WHERE user_id = ? AND kind = 'premium_pass' AND source_ref = ? AND revoked_at IS NULL",
      now,
      userId,
      row.stripe_session_id,
    );
    audit(null, 'store.premium_revoked', { ledgerId: row.id, status });
  } else if (product.kind === 'shards') {
    clawbackShards(userId, product.shards ?? 0, {
      reason: `purchase_${status}`,
      refType: 'purchase_ledger',
      refId: row.id,
      now,
    });
  }
}

/**
 * Applies one verified Stripe event. Safe to call twice with the same event:
 * a ledger row in a final state is returned as `duplicate` and nothing is
 * granted or revoked twice.
 */
export function applyStripeEvent(event: StripeEventLike, now = Date.now()): StripeEventResult {
  const type = event.type ?? '';
  const obj = asRecord(event.data?.object);
  const metadata = asRecord(obj.metadata);

  if (type === 'checkout.session.completed') {
    const sessionId = asString(obj.id);
    if (!sessionId) return { outcome: 'ignored' };
    const productId = asString(metadata.product_id) ?? '';
    const userId = asString(metadata.account_id) ?? '';
    const paymentStatus = asString(obj.payment_status);
    const existing = one<PurchaseRow>('SELECT * FROM purchase_ledger WHERE stripe_session_id = ?', sessionId);
    if (existing && existing.status !== 'pending' && existing.status !== 'failed') {
      return { outcome: 'duplicate', sessionId, productId: existing.product_id, userId: existing.user_id ?? undefined };
    }
    if (!productId || !userId) {
      // Nothing identifies what was bought or who bought it. Record the refusal
      // for audit and grant nothing.
      audit(null, 'store.webhook_ignored', { sessionId, type, reason: 'missing_metadata' });
      return { outcome: 'ignored', sessionId };
    }
    const product = STRIPE_PRODUCT_BY_ID.get(productId);
    if (paymentStatus && paymentStatus !== 'paid' && paymentStatus !== 'no_payment_required') {
      audit(null, 'store.checkout_pending', { sessionId, productId, paymentStatus });
      return { outcome: 'pending', sessionId, productId, userId };
    }
    const amountCents = Number.isInteger(obj.amount_total) ? Number(obj.amount_total) : (product?.amountCents ?? 0);
    const currency = (asString(obj.currency) ?? product?.currency ?? 'usd').toUpperCase();
    const paymentIntent = asString(obj.payment_intent) ?? null;
    const accountExists = Boolean(one<{ id: string }>('SELECT id FROM users WHERE id = ?', userId));
    const ledgerId = `pl-${randomUUID()}`;

    return tx(() => {
      if (existing) {
        run(
          `UPDATE purchase_ledger SET status = 'paid', paid_at = ?, stripe_payment_intent = ?, amount_cents = ?, currency = ?, detail_json = ?
            WHERE id = ?`,
          now,
          paymentIntent,
          amountCents,
          currency,
          JSON.stringify({ source: 'checkout.session.completed', eventId: event.id ?? null }),
          existing.id,
        );
      } else {
        run(
          `INSERT INTO purchase_ledger
             (id, user_id, product_id, amount_cents, currency, stripe_session_id, stripe_payment_intent, status, created_at, paid_at, refunded_at, detail_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, NULL, ?)`,
          ledgerId,
          userId,
          productId,
          amountCents,
          currency,
          sessionId,
          paymentIntent,
          now,
          now,
          JSON.stringify({ source: 'checkout.session.completed', eventId: event.id ?? null }),
        );
      }
      const rowId = existing?.id ?? ledgerId;
      if (!product) {
        run("UPDATE purchase_ledger SET detail_json = ? WHERE id = ?", JSON.stringify({ error: 'unknown_product' }), rowId);
        audit(null, 'store.purchase', { ledgerId: rowId, productId, userId, amountCents, currency, granted: 'none' });
        return { outcome: 'unknown_product', sessionId, productId, userId };
      }
      if (!accountExists) {
        audit(null, 'store.purchase', { ledgerId: rowId, productId, userId: null, amountCents, currency, granted: 'account_missing' });
        return { outcome: 'account_missing', sessionId, productId, userId };
      }
      let granted = 'none';
      if (product.kind === 'founder') {
        if (isFounder(userId)) {
          granted = 'already_owned';
        } else {
          insertEntitlement(userId, 'founder', product.id, null, sessionId, now);
          grantFounderCosmetics(userId, now);
          for (const charId of userCharacterIds(userId)) {
            const char = loadCharacterOrThrow(charId);
            if (grantTitle(char, 'Founder')) saveCharacter(char);
          }
          granted = 'founder';
        }
      } else if (product.kind === 'premium_pass') {
        const season = asString(metadata.season_id) ?? passSeasonId(now);
        if (hasPremiumPass(userId, season)) {
          granted = 'already_owned';
        } else {
          insertEntitlement(userId, 'premium_pass', product.id, season, sessionId, now);
          granted = `premium_pass:${season}`;
        }
      } else if (product.kind === 'shards') {
        grantShards(userId, product.shards ?? 0, {
          reason: 'purchase',
          refType: 'purchase_ledger',
          refId: rowId,
          idempotencyKey: `purchase:${sessionId}`,
          now,
        });
        granted = `shards:${product.shards ?? 0}`;
      }
      audit(null, 'store.purchase', {
        ledgerId: rowId,
        productId,
        userId,
        amountCents,
        currency,
        sessionId,
        granted,
      });
      return { outcome: 'granted', sessionId, productId, userId };
    });
  }

  if (type === 'charge.refunded' || type === 'charge.dispute.created' || type === 'refund.created') {
    const status: 'refunded' | 'chargeback' = type === 'charge.dispute.created' ? 'chargeback' : 'refunded';
    const metadataSession = asString(metadata.session_id);
    const paymentIntent = asString(obj.payment_intent) ?? asString(obj.charge) ?? undefined;
    let row: PurchaseRow | undefined;
    if (metadataSession) row = one<PurchaseRow>('SELECT * FROM purchase_ledger WHERE stripe_session_id = ?', metadataSession);
    if (!row && paymentIntent) {
      row = one<PurchaseRow>('SELECT * FROM purchase_ledger WHERE stripe_payment_intent = ?', paymentIntent);
    }
    if (!row) {
      const ledgerId = asString(metadata.ledger_id);
      if (ledgerId) row = one<PurchaseRow>('SELECT * FROM purchase_ledger WHERE id = ?', ledgerId);
    }
    if (!row) {
      audit(null, 'store.webhook_unmatched', { type, eventId: event.id ?? null });
      return { outcome: 'not_found' };
    }
    if (row.status === 'refunded' || row.status === 'chargeback') {
      return { outcome: 'duplicate', sessionId: row.stripe_session_id, productId: row.product_id, userId: row.user_id ?? undefined };
    }
    return tx(() => {
      markLedgerStatus(row!, status, now, { type, eventId: event.id ?? null });
      revokeForPurchase(row!, status, now);
      audit(null, status === 'chargeback' ? 'store.chargeback' : 'store.refund', {
        ledgerId: row!.id,
        productId: row!.product_id,
        status,
      });
      return { outcome: status, sessionId: row!.stripe_session_id, productId: row!.product_id, userId: row!.user_id ?? undefined };
    });
  }

  return { outcome: 'ignored' };
}

/* ---------------------------------------------------------------- checkout --- */

export interface CheckoutStart {
  url: string;
  productId: string;
}

export async function startCheckout(
  char: Character,
  productId: string,
  ageAttested: boolean,
  baseUrl: string,
  now = Date.now(),
): Promise<CheckoutStart> {
  if (ageAttested !== true) {
    throw new HttpError(400, 'Confirm that you are 18 or older, or have a parent or guardian’s consent, before checkout.', 'age_attestation_required');
  }
  const product = STRIPE_PRODUCT_BY_ID.get(productId);
  if (!product) throw new HttpError(404, 'No such store item.', 'no_product');
  if (!/^https?:\/\//.test(baseUrl)) throw new HttpError(400, 'Checkout needs a valid site address.', 'bad_origin');
  const base = baseUrl.replace(/\/+$/, '');
  if (product.kind === 'founder') {
    const window = founderWindow(now);
    if (!window.open) throw new HttpError(400, 'The Founder pack window has closed.', 'founder_closed');
    if (everBoughtFounder(char.userId)) throw new HttpError(400, 'You already bought the Founder pack. It is never resold.', 'already_owned');
  }
  if (product.kind === 'premium_pass') {
    const season = passSeasonId(now);
    if (hasPremiumPass(char.userId, season)) {
      throw new HttpError(400, 'You already own the premium track for this season.', 'already_owned');
    }
  }
  if (!paymentsEnabled()) {
    throw new HttpError(503, 'Payments are not enabled yet. No charge can be made and nothing is granted.', 'payments_disabled');
  }
  const { createStripeCheckoutSession } = await import('../stripe.ts');
  const season = product.kind === 'premium_pass' ? passSeasonId(now) : undefined;
  const session = await createStripeCheckoutSession({
    product,
    accountId: char.userId,
    season,
    successUrl: `${base}/?checkout=success&product=${encodeURIComponent(product.id)}`,
    cancelUrl: `${base}/?checkout=cancel`,
  });
  audit(char.id, 'store.checkout_started', { productId: product.id, amountCents: product.amountCents, season: season ?? null });
  return { url: session.url, productId: product.id };
}

/* ---------------------------------------------------- shard-priced goods --- */

export function buyShardCosmetic(charId: string, cosmeticId: string, now = Date.now()): { message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const def = COSMETIC_BY_ID.get(cosmeticId);
    if (!def) throw new HttpError(404, 'No such cosmetic.', 'no_cosmetic');
    if (def.source !== 'shards' || !def.shardPrice) {
      throw new HttpError(400, 'That cosmetic is not sold for Aether Shards.', 'not_for_shards');
    }
    const owned = one<{ ok: number }>(
      'SELECT 1 AS ok FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?',
      char.userId,
      def.id,
    );
    if (owned) throw new HttpError(400, 'You already own that cosmetic.', 'already_owned');
    spendShards(char.userId, def.shardPrice, {
      reason: 'shard_cosmetic',
      refType: 'cosmetic',
      refId: def.id,
      now,
    });
    run(
      'INSERT INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, 0)',
      char.userId,
      def.id,
      now,
    );
    audit(char.id, 'cosmetic.buy_shards', { cosmeticId: def.id, shards: def.shardPrice });
    return { message: `Bought ${def.name} for ${def.shardPrice} Aether Shards.` };
  });
}

export function buyGoldPack(charId: string, packId: string, now = Date.now()): { message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const pack = GOLD_PACK_BY_ID.get(packId);
    if (!pack) throw new HttpError(404, 'No such gold pack.', 'no_pack');
    spendShards(char.userId, pack.shards, { reason: 'gold_pack', refType: 'gold_pack', refId: pack.id, now });
    grantGold(char, pack.gold, { kind: 'shop', refType: 'gold_pack', refId: pack.id, at: now });
    saveCharacter(char);
    audit(char.id, 'store.gold_pack', { packId: pack.id, gold: pack.gold, shards: pack.shards });
    return { message: `Bought ${pack.gold.toLocaleString('en-US')} gold for ${pack.shards} Aether Shards.` };
  });
}

export function buyBoost(charId: string, offerId: string, now = Date.now()): { message: string; expiresAt: number } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const offer = BOOST_BY_ID.get(offerId);
    if (!offer) throw new HttpError(404, 'No such boost.', 'no_boost');
    spendShards(char.userId, offer.shards, { reason: 'boost', refType: 'boost', refId: offer.id, now });
    const expiresAt = extendBoost(char.userId, offer.days, now);
    audit(char.id, 'store.boost', { offerId: offer.id, shards: offer.shards, days: offer.days, expiresAt });
    return { message: `Ascendant Boost active until ${new Date(expiresAt).toISOString().slice(0, 16).replace('T', ' ')} UTC.`, expiresAt };
  });
}

/* ------------------------------------------------------------------- gacha --- */

export interface GachaPullResult {
  slot: number;
  rarity: GachaRarity;
  kind: string;
  id: string;
  name: string;
  amount: number;
  duplicate: boolean;
  shardsReturned: number;
  pity: boolean;
  seed: string;
}

function gachaCollectibleName(id: string): string {
  const companion = GACHA_LEGENDARY_COMPANIONS.find((entry) => entry.id === id);
  if (companion) return companion.name;
  if (id === 'glimmer-fox') return 'Glimmer Fox';
  const cosmetic = COSMETIC_BY_ID.get(id);
  return cosmetic?.name ?? id;
}

export function gachaPull(charId: string, count: number, now = Date.now()): { results: GachaPullResult[]; balance: number; message: string } {
  if (count !== 1 && count !== 10) throw new HttpError(400, 'Pull one or ten times.', 'bad_pull_count');
  const cost = count === 10 ? GACHA_TEN_COST : GACHA_SINGLE_COST;
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const season = passSeasonId(now);
    const { start, end } = passSeasonWindow(season);
    const banner = gachaBannerFor(now, season, start, end);
    const balance = spendShards(char.userId, cost, {
      reason: 'gacha_pull',
      refType: 'gacha_banner',
      refId: banner.id,
      now,
    }).balance;
    const row = one<{ since_epic: number; since_legendary: number; total_pulls: number }>(
      'SELECT since_epic, since_legendary, total_pulls FROM gacha_pity WHERE user_id = ?',
      char.userId,
    );
    let state = { sinceEpic: row?.since_epic ?? 0, sinceLegendary: row?.since_legendary ?? 0 };
    const batchId = `pull-${randomUUID()}`;
    const results: GachaPullResult[] = [];
    let changed = false;
    for (let slot = 1; slot <= count; slot++) {
      const seed = randomBytes(16).toString('hex');
      const roll = rollGacha(seed, state, banner);
      state = nextGachaState(state, roll.rarity);
      const entry = roll.entry;
      const pullId = randomUUID();
      let duplicate = false;
      let shardsReturned = 0;
      let amount = entry.amount;
      if (entry.kind === 'companion') {
        const owned = one<{ ok: number }>(
          'SELECT 1 AS ok FROM gacha_collectible WHERE user_id = ? AND collectible_id = ?',
          char.userId,
          entry.id,
        );
        if (owned) {
          duplicate = true;
          shardsReturned = DUPLICATE_SHARDS[roll.rarity];
          grantShards(char.userId, shardsReturned, {
            reason: 'gacha_duplicate',
            refType: 'gacha_pull',
            refId: pullId,
            now,
          });
        } else {
          run(
            "INSERT INTO gacha_collectible (user_id, collectible_id, kind, acquired_at) VALUES (?, ?, 'companion', ?)",
            char.userId,
            entry.id,
            now,
          );
        }
      } else if (entry.kind === 'cosmetic') {
        const owned = one<{ ok: number }>(
          'SELECT 1 AS ok FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?',
          char.userId,
          entry.id,
        );
        if (owned) {
          duplicate = true;
          shardsReturned = DUPLICATE_SHARDS[roll.rarity];
          grantShards(char.userId, shardsReturned, {
            reason: 'gacha_duplicate',
            refType: 'gacha_pull',
            refId: pullId,
            now,
          });
        } else {
          run(
            'INSERT OR IGNORE INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, 0)',
            char.userId,
            entry.id,
            now,
          );
        }
      } else if (entry.kind === 'item') {
        const item = generateItem(entry.id, entry.rarity as 'common' | 'rare' | 'epic' | 'legendary');
        addItem(char.id, item, 1, { kind: 'reward', refType: 'gacha_pull', refId: pullId, at: now });
        changed = false;
      } else if (entry.kind === 'attribute_points') {
        grantAttributePoints(char, entry.amount);
        changed = true;
      } else if (entry.kind === 'gold') {
        grantGold(char, entry.amount, { kind: 'reward', refType: 'gacha_pull', refId: pullId, at: now });
        changed = true;
      }
      run(
        `INSERT INTO gacha_pull
           (id, user_id, batch_id, slot, banner_id, rarity, reward_kind, reward_id, reward_amount, duplicate, shards_returned, seed, cost_shards, pity_epic, pity_legendary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        pullId,
        char.userId,
        batchId,
        slot,
        banner.id,
        roll.rarity,
        entry.kind,
        entry.id,
        amount,
        duplicate ? 1 : 0,
        shardsReturned,
        seed,
        slot === 1 ? cost : 0,
        state.sinceLegendary,
        state.sinceEpic,
        now,
      );
      results.push({
        slot,
        rarity: roll.rarity,
        kind: entry.kind,
        id: entry.id,
        name: entry.name,
        amount,
        duplicate,
        shardsReturned,
        pity: roll.pity,
        seed,
      });
      void pullId;
    }
    run(
      `INSERT INTO gacha_pity (user_id, since_epic, since_legendary, total_pulls, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         since_epic = excluded.since_epic,
         since_legendary = excluded.since_legendary,
         total_pulls = gacha_pity.total_pulls + excluded.total_pulls,
         updated_at = excluded.updated_at`,
      char.userId,
      state.sinceEpic,
      state.sinceLegendary,
      count,
      now,
    );
    if (changed) saveCharacter(char);
    audit(char.id, 'store.gacha_pull', { count, cost, banner: banner.id, shards: results.filter((r) => r.duplicate).map((r) => r.shardsReturned).reduce((a, b) => a + b, 0) });
    return {
      results,
      balance: shardBalance(char.userId),
      message: `${count === 1 ? 'One pull' : 'Ten pulls'} done for ${cost} Aether Shards.`,
    };
  });
}

/* -------------------------------------------------------------------- rush --- */

export function rush(charId: string, kind: string, tier: number | undefined, now = Date.now()): { message: string; shards: number } {
  if (NOT_RUSHABLE.has(kind)) {
    throw new HttpError(400, 'Quest objectives cannot be rushed. Finish the objective by playing.', 'not_rushable');
  }
  const offer = RUSH_BY_ID.get(kind);
  if (!offer) throw new HttpError(404, 'No such rush.', 'no_offer');
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const season = passSeasonId(now);
    if (offer.id === 'pass_tier_skip') {
      const points = syncedSeasonPoints(char, now);
      const next = PASS_TIERS.find((entry) => entry.points > points);
      if (!next) throw new HttpError(400, 'Every free tier this season is already reached.', 'no_tier');
      if (tier !== undefined && tier !== next.tier) {
        throw new HttpError(400, `The next free tier is tier ${next.tier}.`, 'not_next_tier');
      }
      spendShards(char.userId, offer.shards, {
        reason: 'rush_pass_tier',
        refType: 'pass',
        refId: `${season}:${next.tier}`,
        now,
      });
      run(
        `INSERT INTO season_progress (user_id, season_id, points, last_event_id, day_start, day_points, updated_at)
         VALUES (?, ?, ?, 0, ?, 0, ?)
         ON CONFLICT(user_id, season_id) DO UPDATE SET points = excluded.points, updated_at = excluded.updated_at`,
        char.userId,
        season,
        next.points,
        utcDay(now),
        now,
      );
      audit(char.id, 'store.rush', { kind: offer.id, tier: next.tier, shards: offer.shards });
      return { message: `Tier ${next.tier} reached with Aether Shards. Claim it on the Pass panel.`, shards: offer.shards };
    }
    spendShards(char.userId, offer.shards, { reason: `rush_${offer.id}`, refType: 'rush', refId: offer.id, now });
    if (offer.id === 'stamina_refill') {
      const max = derivedFor(char).maxStamina;
      char.stamina = max;
      saveCharacter(char);
    } else if (offer.id === 'pass_cap_reset') {
      run(
        `INSERT INTO season_progress (user_id, season_id, points, last_event_id, day_start, day_points, updated_at)
         VALUES (?, ?, 0, 0, ?, 0, ?)
         ON CONFLICT(user_id, season_id) DO UPDATE SET day_start = excluded.day_start, day_points = 0, updated_at = excluded.updated_at`,
        char.userId,
        season,
        utcDay(now),
        now,
      );
    } else if (offer.id === 'bounty_refresh') {
      run('DELETE FROM bounty_progress WHERE char_id = ? AND period_start = ?', char.id, bountyDayStart(now));
    } else if (offer.id === 'rename_cooldown_skip') {
      run(
        'UPDATE character_rename_state SET last_renamed_at = NULL, updated_at = ? WHERE char_id = ?',
        now,
        char.id,
      );
    }
    audit(char.id, 'store.rush', { kind: offer.id, shards: offer.shards });
    return { message: `${offer.name} done for ${offer.shards} Aether Shards.`, shards: offer.shards };
  });
}

/* --------------------------------------------------------------- store view --- */

export interface StoreView {
  serverNow: number;
  paymentsEnabled: boolean;
  currency: string;
  shards: number;
  boost: {
    active: boolean;
    expiresAt: number | null;
    xpPct: number;
    goldPct: number;
    lootPct: number;
    offers: { id: string; name: string; shards: number; usdCents: number; priceUsd: string; days: number; effects: string }[];
  };
  products: {
    id: string;
    name: string;
    description: string;
    kind: string;
    amountCents: number;
    priceUsd: string;
    owned: boolean;
    available: boolean;
    unavailableReason: string | null;
  }[];
  founder: {
    productId: string;
    priceCents: number;
    priceUsd: string;
    owned: boolean;
    window: { open: boolean; startsAt: number; endsAt: number; daysLeft: number };
    contents: string[];
    hall: string[];
  };
  gacha: {
    banner: { id: string; name: string; startsAt: number; endsAt: number; featured: { id: string; name: string; description: string } };
    odds: { rarity: string; chancePct: number }[];
    pity: { sinceEpic: number; sinceLegendary: number; epicAt: number; legendaryAt: number; epicIn: number; legendaryIn: number; totalPulls: number };
    costs: { single: number; ten: number; singleUsd: string; tenUsd: string };
    duplicates: { rarity: string; shards: number }[];
    pool: { id: string; name: string; kind: string; rarity: string; description: string }[];
    collectibles: { id: string; name: string; kind: string; acquiredAt: number }[];
  };
  shardCosmetics: {
    id: string;
    name: string;
    slot: string;
    rarity: string;
    desc: string;
    colors: [string, string];
    shardPrice: number;
    priceUsd: string;
    owned: boolean;
    equipped: boolean;
  }[];
  goldPacks: { id: string; name: string; gold: number; shards: number; priceUsd: string }[];
  rushes: { id: string; name: string; description: string; shards: number; priceUsd: string; tiered: boolean }[];
  notRushable: string;
  refundPolicy: string;
  receiptNote: string;
}

export function storeView(char: Character, now = Date.now()): StoreView {
  const season = passSeasonId(now);
  const window = founderWindow(now);
  const ownedFounder = isFounder(char.userId);
  const ownedPremium = hasPremiumPass(char.userId, season);
  const expiry = boostExpiry(char.userId, now);
  const products = STRIPE_PRODUCTS.map((product: StripeProduct) => {
    let owned = false;
    let available = true;
    let unavailableReason: string | null = null;
    if (product.kind === 'founder') {
      owned = ownedFounder;
      if (!window.open) {
        available = false;
        unavailableReason = 'The 90-day Founder window has closed.';
      }
      if (everBoughtFounder(char.userId)) {
        available = false;
        unavailableReason = owned ? 'Owned' : 'Already bought once. The Founder pack is never resold.';
      }
    } else if (product.kind === 'premium_pass') {
      owned = ownedPremium;
      if (owned) {
        available = false;
        unavailableReason = 'Owned for this season';
      }
    }
    return {
      id: product.id,
      name: product.name,
      description: product.description,
      kind: product.kind,
      amountCents: product.amountCents,
      priceUsd: formatUsd(product.amountCents),
      owned,
      available,
      unavailableReason,
    };
  });
  const { start, end } = passSeasonWindow(season);
  const banner = gachaBannerFor(now, season, start, end);
  const pityRow = one<{ since_epic: number; since_legendary: number; total_pulls: number }>(
    'SELECT since_epic, since_legendary, total_pulls FROM gacha_pity WHERE user_id = ?',
    char.userId,
  );
  const sinceEpic = pityRow?.since_epic ?? 0;
  const sinceLegendary = pityRow?.since_legendary ?? 0;
  const equipped = new Map(
    all<{ slot: string; cosmetic_id: string }>(
      'SELECT slot, cosmetic_id FROM cosmetic_equipped WHERE character_id = ?',
      char.id,
    ).map((row) => [row.slot, row.cosmetic_id]),
  );
  const ownedCosmetics = new Set(
    all<{ cosmetic_id: string }>('SELECT cosmetic_id FROM cosmetic_owned WHERE user_id = ?', char.userId).map(
      (row) => row.cosmetic_id,
    ),
  );
  const hall = all<{ username: string }>(
    `SELECT u.username FROM premium_entitlement e JOIN users u ON u.id = e.user_id
      WHERE e.kind = 'founder' AND e.revoked_at IS NULL ORDER BY e.granted_at ASC LIMIT 100`,
  ).map((row) => row.username);

  return {
    serverNow: now,
    paymentsEnabled: paymentsEnabled(),
    currency: 'USD',
    shards: shardBalance(char.userId),
    boost: {
      active: expiry !== null,
      expiresAt: expiry,
      xpPct: 50,
      goldPct: 50,
      lootPct: 25,
      offers: BOOST_OFFERS.map((offer) => ({
        id: offer.id,
        name: offer.name,
        shards: offer.shards,
        usdCents: usdForShards(offer.shards),
        priceUsd: formatUsd(usdForShards(offer.shards)),
        days: offer.days,
        effects: `+${offer.xpPct}% XP, +${offer.goldPct}% gold, +${offer.lootPct}% loot chance.`,
      })),
    },
    products,
    founder: {
      productId: FOUNDER_PRODUCT_ID,
      priceCents: FOUNDER_PRICE_CENTS,
      priceUsd: formatUsd(FOUNDER_PRICE_CENTS),
      owned: ownedFounder,
      window,
      contents: [
        'Founder’s Mantle outfit',
        'Founder’s Halo aura',
        'Founder’s Frame',
        'The “Founder” title on every character',
        'A Founder profile badge',
        'Your name in the Hall of Founders',
      ],
      hall,
    },
    gacha: {
      banner: {
        id: banner.id,
        name: banner.name,
        startsAt: banner.startsAt,
        endsAt: banner.endsAt,
        featured: banner.featured,
      },
      odds: (['legendary', 'epic', 'rare', 'common'] as const).map((rarity) => ({
        rarity,
        chancePct: Math.round(GACHA_RARITY_ODDS[rarity] * 100),
      })),
      pity: {
        sinceEpic,
        sinceLegendary,
        epicAt: GACHA_EPIC_PITY,
        legendaryAt: GACHA_LEGENDARY_PITY,
        epicIn: Math.max(0, GACHA_EPIC_PITY - sinceEpic),
        legendaryIn: Math.max(0, GACHA_LEGENDARY_PITY - sinceLegendary),
        totalPulls: pityRow?.total_pulls ?? 0,
      },
      costs: {
        single: GACHA_SINGLE_COST,
        ten: GACHA_TEN_COST,
        singleUsd: formatUsd(usdForShards(GACHA_SINGLE_COST)),
        tenUsd: formatUsd(usdForShards(GACHA_TEN_COST)),
      },
      duplicates: (['legendary', 'epic', 'rare', 'common'] as const).map((rarity) => ({
        rarity,
        shards: DUPLICATE_SHARDS[rarity],
      })),
      pool: banner.pool.map((entry) => ({
        id: entry.id,
        name: entry.name,
        kind: entry.kind,
        rarity: entry.rarity,
        description: entry.description,
      })),
      collectibles: all<{ collectible_id: string; kind: string; acquired_at: number }>(
        'SELECT collectible_id, kind, acquired_at FROM gacha_collectible WHERE user_id = ? ORDER BY acquired_at DESC',
        char.userId,
      ).map((row) => ({
        id: row.collectible_id,
        name: gachaCollectibleName(row.collectible_id),
        kind: row.kind,
        acquiredAt: row.acquired_at,
      })),
    },
    shardCosmetics: COSMETICS.filter((cosmetic) => cosmetic.source === 'shards').map((cosmetic) => ({
      id: cosmetic.id,
      name: cosmetic.name,
      slot: cosmetic.slot,
      rarity: cosmetic.rarity,
      desc: cosmetic.desc,
      colors: cosmetic.colors,
      shardPrice: cosmetic.shardPrice ?? 0,
      priceUsd: formatUsd(usdForShards(cosmetic.shardPrice ?? 0)),
      owned: ownedCosmetics.has(cosmetic.id),
      equipped: equipped.get(cosmetic.slot) === cosmetic.id,
    })),
    goldPacks: GOLD_PACKS.map((pack) => ({
      id: pack.id,
      name: pack.name,
      gold: pack.gold,
      shards: pack.shards,
      priceUsd: formatUsd(usdForShards(pack.shards)),
    })),
    rushes: RUSH_OFFERS.map((offer) => ({
      id: offer.id,
      name: offer.name,
      description: offer.description,
      shards: offer.shards,
      priceUsd: formatUsd(usdForShards(offer.shards)),
      tiered: Boolean(offer.tiered),
    })),
    notRushable: 'Quest objectives are never rushable. Play the objective to finish it.',
    refundPolicy:
      'Refunds: 14 days on unused items. A refund or chargeback revokes unclaimed premium track tiers and Founder pack items; claimed rewards and all character progress stay.',
    receiptNote: 'Stripe emails your receipt to the address you enter at checkout. The game never sees or stores your card and keeps no email address.',
  };
}

/** `/api/store/purchase-status` — a read of the ledger, never a grant. */
export function purchaseStatus(userId: string, sessionId: string): { status: string; productId: string | null } | null {
  const row = one<{ status: string; product_id: string }>(
    'SELECT status, product_id FROM purchase_ledger WHERE stripe_session_id = ? AND user_id = ?',
    sessionId,
    userId,
  );
  return row ? { status: row.status, productId: row.product_id } : null;
}

