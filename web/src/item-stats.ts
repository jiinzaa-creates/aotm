/**
 * Display math shared by the inventory: upgrade scaling, broken-gear exclusion
 * and repair shortfall. Kept pure so tests can read the exact same rules.
 */

/** Upgrades add 8% of the base number, the same way the server reads them. */
export const effective = (base: number, upgrade: number) => Math.round(base * (1 + upgrade * 0.08));

/** At zero durability the server drops the item's stats, so the display does too. */
export const gearStat = (base: number, upgrade: number, durability?: number) =>
  durability !== undefined && durability <= 0 ? 0 : effective(base, upgrade);

/** Gold still needed for a repair, or 0 when the player can pay. */
export const repairShortfall = (cost: number, gold: number) => Math.max(0, cost - gold);
