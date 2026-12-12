/**
 * The one active companion bonus.
 *
 * Bond points are the only stored fact. The tier and the percentage are derived
 * here from `content/companions.ts`; no tier, percentage or stat is stored and
 * no client value is read. The query joins the active pointer, so a roster of
 * six companions can never stack. Both the derived-stat path and the experience
 * path call this module, which keeps one definition of "active companion".
 */
import { one } from '../db.ts';
import {
  BOND_MAX_TIER,
  COMPANION_BY_ID,
  bondTier,
  companionBonusPct,
  type CompanionBonusChannel,
} from '../content/companions.ts';

export interface ActiveCompanionBonus {
  companionId: string;
  name: string;
  channel: CompanionBonusChannel;
  label: string;
  description: string;
  tier: number;
  pct: number;
  nextTier: number | null;
  nextPct: number;
}

export function activeCompanionBonus(charId: string): ActiveCompanionBonus | null {
  const row = one<{ companion_id: string; name: string; bond_points: number }>(
    `SELECT cc.companion_id, cc.name, cc.bond_points
       FROM characters c
       JOIN character_companions cc
         ON cc.char_id = c.id AND cc.companion_id = c.active_companion_id
      WHERE c.id = ?`,
    charId,
  );
  if (!row) return null;
  const def = COMPANION_BY_ID.get(row.companion_id);
  if (!def) return null;
  const tier = bondTier(row.bond_points);
  return {
    companionId: def.id,
    name: row.name,
    channel: def.bonus.channel,
    label: def.bonus.label,
    description: def.bonus.description,
    tier,
    pct: companionBonusPct(tier),
    nextTier: tier >= BOND_MAX_TIER ? null : tier + 1,
    nextPct: companionBonusPct(Math.min(BOND_MAX_TIER, tier + 1)),
  };
}
