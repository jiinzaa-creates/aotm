/**
 * Ascendant Boost: server-side expiry and reward multipliers.
 *
 * One row per account. Buying another boost extends the same expiry from
 * max(now, current expiry) and never multiplies durations. Expiry is read on
 * the server clock; no client sends a state or a duration.
 */
import { one, run } from '../db.ts';
import { BOOST_DURATION_MS } from '../content/monetization.ts';

export interface BoostRow {
  expires_at: number;
  updated_at: number;
}

export function boostExpiry(userId: string, now = Date.now()): number | null {
  const row = one<BoostRow>('SELECT expires_at, updated_at FROM account_boost WHERE user_id = ?', userId);
  if (!row || row.expires_at <= now) return null;
  return row.expires_at;
}

export function boostActive(userId: string, now = Date.now()): boolean {
  return boostExpiry(userId, now) !== null;
}

/** Extends the single expiry. Never multiplies: the longer of now/expiry plus days. */
export function extendBoost(userId: string, days: number, now = Date.now()): number {
  const current = boostExpiry(userId, now) ?? now;
  const expiresAt = current + days * BOOST_DURATION_MS;
  run(
    `INSERT INTO account_boost (user_id, expires_at, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
    userId,
    expiresAt,
    now,
  );
  return expiresAt;
}

/** XP factor from the boost (1.5 while active, 1 otherwise). */
export function boostXpFactor(userId: string, now = Date.now()): number {
  return boostActive(userId, now) ? 1.5 : 1;
}

/** Gold factor from the boost (1.5 while active, 1 otherwise). */
export function boostGoldFactor(userId: string, now = Date.now()): number {
  return boostActive(userId, now) ? 1.5 : 1;
}

/** Loot-chance factor from the boost (1.25 while active, 1 otherwise). */
export function boostLootFactor(userId: string, now = Date.now()): number {
  return boostActive(userId, now) ? 1.25 : 1;
}
