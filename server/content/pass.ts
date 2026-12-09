/**
 * Seasonal cosmetic pass.
 *
 * A season is a fixed 28-day window starting on the same UTC Monday as the arena
 * season, so "season 1" means one thing across both systems. The pass has no
 * gameplay of its own: it reads the milestones the game already records in
 * `telemetry_event` (fight, win, level, quest, new world), weights them and
 * unlocks cosmetic tiers. Points are tuned here so a balance change is one
 * reviewed diff.
 *
 * Rewards are cosmetic ids from `server/content/cosmetics.ts` with
 * `source: 'pass'`. A pass reward is never sold for gold.
 */

export const PASS_SEASON = {
  /** First season starts on this UTC Monday; seasons are fixed 28-day windows. */
  epoch: Date.UTC(2026, 0, 5),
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

export interface PassTierDef {
  /** 1-based tier number; claim keys use it. */
  tier: number;
  /** Season points needed to reach the tier. */
  points: number;
  /** Cosmetic id granted by a claim. */
  cosmeticId: string;
}

export const PASS_TIERS: PassTierDef[] = [
  { tier: 1, points: 100, cosmeticId: 'ember-initiate' },
  { tier: 2, points: 250, cosmeticId: 'archive-sparks' },
  { tier: 3, points: 500, cosmeticId: 'cinder-fox' },
  { tier: 4, points: 900, cosmeticId: 'ember-seal' },
  { tier: 5, points: 1500, cosmeticId: 'archivist-regalia' },
  { tier: 6, points: 2200, cosmeticId: 'solar-eclipse-aura' },
];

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
