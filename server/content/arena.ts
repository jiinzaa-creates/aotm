/**
 * Arena tuning. Every bracket, rating constant, window, multiplier and reward
 * the PvP service uses lives here so a balance change is one reviewed diff and
 * the tests can reason about the same numbers the server runs.
 */
export type ArenaTactics = 'aggressive' | 'balanced' | 'defensive';

export const ARENA_TACTICS: { id: ArenaTactics; label: string; description: string }[] = [
  {
    id: 'aggressive',
    label: 'Aggressive',
    description: 'Spends energy on the strongest art whenever it is ready; guards only when nearly dead.',
  },
  {
    id: 'balanced',
    label: 'Balanced',
    description: 'Attacks, drinks when wounded, and guards against a low health pool.',
  },
  {
    id: 'defensive',
    label: 'Defensive',
    description: 'Guards early, drinks at half health and answers with heavy blows.',
  },
];

export const ARENA_TACTICS_IDS = ARENA_TACTICS.map((entry) => entry.id);

export interface ArenaBracketDef {
  id: string;
  label: string;
  min: number;
  max: number | null;
  color: string;
  title: string;
}

export const ARENA_BRACKETS: ArenaBracketDef[] = [
  { id: 'bronze', label: 'Bronze', min: 100, max: 899, color: '#b0794a', title: 'Bronze Aspirant' },
  { id: 'silver', label: 'Silver', min: 900, max: 1099, color: '#b9c2cf', title: 'Silver Duelist' },
  { id: 'gold', label: 'Gold', min: 1100, max: 1299, color: '#e8c15a', title: 'Gold Champion' },
  { id: 'platinum', label: 'Platinum', min: 1300, max: 1499, color: '#7fd6d0', title: 'Platinum Sovereign' },
  { id: 'diamond', label: 'Diamond', min: 1500, max: null, color: '#9ec5ff', title: 'Diamond Legend' },
];

export function bracketFor(rating: number): ArenaBracketDef {
  return (
    ARENA_BRACKETS.find((bracket) => rating >= bracket.min && (bracket.max === null || rating <= bracket.max)) ??
    ARENA_BRACKETS[0]!
  );
}

export const ARENA_RATING = {
  start: 1000,
  floor: 100,
  provisionalK: 48,
  establishedK: 32,
  veteranK: 24,
  establishedAt: 10,
  veteranAt: 30,
  maxDelta: 40,
};

export const ARENA_SEASON = {
  /**
   * Season 1 starts on this UTC Monday. Seasons are fixed 28-day windows and the
   * epoch is the same one the pass uses, so both systems name the same season on
   * the same day. The window starting 7 December 2026 was season 13 under the old
   * epoch; migration 0029 keeps the ladder that was already being fought in that
   * window and archives every older season under a legacy key.
   */
  epoch: Date.UTC(2026, 11, 7),
  days: 28,
  softResetFactor: 0.25,
  minMatchesForPayout: 5,
  payoutPercent: 0.2,
};

export function seasonIdFor(now: number): string {
  const cycle = Math.floor((now - ARENA_SEASON.epoch) / (ARENA_SEASON.days * 86_400_000));
  return `s${cycle + 1}`;
}

export function seasonIndex(season: string): number {
  return Number(season.replace(/^s/, '')) || 1;
}

export function seasonWindow(season: string): { start: number; end: number } {
  const start = ARENA_SEASON.epoch + (seasonIndex(season) - 1) * ARENA_SEASON.days * 86_400_000;
  return { start, end: start + ARENA_SEASON.days * 86_400_000 };
}

export function previousSeasonId(season: string): string {
  return `s${Math.max(1, seasonIndex(season) - 1)}`;
}

export const ARENA_MATCHMAKING = {
  asyncWindow: 150,
  asyncWidenAfterMs: 15_000,
  asyncWideWindow: 400,
  liveWindow: 100,
  liveStep: 50,
  liveMaxWindow: 400,
  widenEveryMs: 20_000,
  queueTimeoutMs: 90_000,
};

export const ARENA_ANTI_FARM = {
  windowMs: 24 * 60 * 60 * 1000,
  fullValueMatches: 2,
  partialValueMatches: 4,
  partialMultiplier: 0.25,
  guildmateRatingMultiplier: 0.75,
  guildmateRewardMultiplier: 0.5,
  ratedDefensesPerDay: 5,
};

export const ARENA_REWARDS = {
  winGoldBase: 40,
  winGoldPerLevel: 4,
  winXpBase: 30,
  winXpPerLevel: 8,
  lossGoldBase: 8,
  lossGoldPerLevel: 1,
  lossXpBase: 10,
  lossXpPerLevel: 2,
  firstWinGold: 75,
  defenseRewardMultiplier: 0.6,
  seasonPayouts: [
    { rank: 1, gold: 2500 },
    { rank: 3, gold: 1200 },
    { percent: 10, gold: 600 },
    { percent: 20, gold: 300 },
  ],
};

export const ARENA_LIMITS = {
  turnMs: 45_000,
  maxMissedTurns: 2,
  asyncTtlMs: 30 * 60 * 1000,
  liveTtlMs: 15 * 60 * 1000,
  maxRounds: 50,
  actionPerSecond: 12,
  startsPerMinute: 20,
};

/** How the defense AI weighs actions. */
export const ARENA_POLICY: Record<
  ArenaTactics,
  { potionBelow: number; guardBelow: number; preferHeavy: boolean; abilityBias: number }
> = {
  aggressive: { potionBelow: 0.28, guardBelow: 0.12, preferHeavy: true, abilityBias: 1 },
  balanced: { potionBelow: 0.4, guardBelow: 0.2, preferHeavy: true, abilityBias: 0.65 },
  defensive: { potionBelow: 0.5, guardBelow: 0.35, preferHeavy: true, abilityBias: 0.4 },
};

export const ARENA_SEASON_LABEL = (season: string): string => `Season ${seasonIndex(season)}`;

export const ARENA_HISTORY_LIMIT = 20;
export const ARENA_LADDER_LIMIT = 50;
