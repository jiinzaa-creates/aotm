/** Premium entitlements: one Founder pack per account, one premium track per season. */
import { one } from '../db.ts';

export function isFounder(userId: string): boolean {
  return Boolean(
    one<{ id: string }>(
      "SELECT id FROM premium_entitlement WHERE user_id = ? AND kind = 'founder' AND revoked_at IS NULL",
      userId,
    ),
  );
}

export function everBoughtFounder(userId: string): boolean {
  return Boolean(
    one<{ id: string }>(
      "SELECT id FROM premium_entitlement WHERE user_id = ? AND kind = 'founder'",
      userId,
    ),
  ) || Boolean(
    one<{ id: string }>(
      "SELECT id FROM purchase_ledger WHERE user_id = ? AND product_id = 'founder-pack' AND status = 'paid'",
      userId,
    ),
  );
}

export function hasPremiumPass(userId: string, season: string): boolean {
  return Boolean(
    one<{ id: string }>(
      "SELECT id FROM premium_entitlement WHERE user_id = ? AND kind = 'premium_pass' AND season_id = ? AND revoked_at IS NULL",
      userId,
      season,
    ),
  );
}
