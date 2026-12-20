/**
 * Combat motion only shows amounts the server actually applied. A zero heal at
 * full health, or any negative amount, draws no float and plays no hit cue.
 */
export function appliedDamageNumbers<T extends { amount: number }>(damage: readonly T[]): T[] {
  return damage.filter((entry) => Number.isFinite(entry.amount) && entry.amount > 0);
}
