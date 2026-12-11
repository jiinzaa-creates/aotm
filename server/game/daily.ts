/**
 * Daily reward: one claim per UTC day, a streak that resets when a day is
 * missed, and a seven-day ladder that repeats its last rung after that.
 *
 * The client sends nothing but the request itself. The day, the streak and the
 * reward are read from `character_daily` and the fixed ladder in this file, so a
 * second claim on the same day is a 400 and a player cannot ask for day seven on
 * their first visit.
 *
 * The day boundary uses the same UTC epoch as the faction war window
 * (`Date.UTC(2026, 0, 1)`), so "today" means one thing everywhere in the game.
 * The reward is gold, experience and, on day seven, one cosmetic the account does
 * not own yet — the cheapest store item, chosen by price then id, never a pass
 * reward and never a duplicate. Nothing here is bought with money or changes a
 * stat.
 */
import { audit, all, one, run, tx } from '../db.ts';
import { COSMETICS, type CosmeticDef } from '../content/cosmetics.ts';
import type { Character } from '../core.ts';
import { HttpError } from '../http.ts';
import { grantGold, loadCharacterOrThrow, saveCharacter } from './character.ts';
import { grantXp } from './progression.ts';

/** Same UTC epoch as the faction war, so one definition of a day in the game. */
export const DAILY_EPOCH = Date.UTC(2026, 0, 1);
export const DAY_MS = 86_400_000;

export interface DailyRewardDef {
  day: number;
  gold: number;
  xp: number;
  /** True on the seventh rung and every rung after it. */
  cosmetic: boolean;
}

/**
 * The ladder. Day seven pays the most gold, the most experience and one cosmetic;
 * day eight and later repeat it while the streak holds. Values are small on
 * purpose: a week of claims is worth less than one quest turn-in.
 */
export const DAILY_REWARDS: DailyRewardDef[] = [
  { day: 1, gold: 100, xp: 50, cosmetic: false },
  { day: 2, gold: 150, xp: 75, cosmetic: false },
  { day: 3, gold: 200, xp: 100, cosmetic: false },
  { day: 4, gold: 250, xp: 125, cosmetic: false },
  { day: 5, gold: 300, xp: 150, cosmetic: false },
  { day: 6, gold: 400, xp: 200, cosmetic: false },
  { day: 7, gold: 600, xp: 300, cosmetic: true },
];

export const DAILY_LADDER_DAYS = DAILY_REWARDS.length;

/** The UTC day index since the epoch. Negative before the epoch, which is past. */
export function dailyDay(now = Date.now()): number {
  return Math.floor((now - DAILY_EPOCH) / DAY_MS);
}

/** The rung a streak lands on. Day eight and later repeat day seven. */
export function rewardForStreak(streak: number): DailyRewardDef {
  const day = Math.min(Math.max(1, Math.floor(streak)), DAILY_LADDER_DAYS);
  return DAILY_REWARDS[day - 1]!;
}

/** Cheapest store cosmetic the account does not own. Pass rewards are never offered. */
export function nextRewardCosmetic(userId: string): CosmeticDef | null {
  const owned = new Set(
    all<{ cosmetic_id: string }>('SELECT cosmetic_id FROM cosmetic_owned WHERE user_id = ?', userId).map(
      (row) => row.cosmetic_id,
    ),
  );
  const available = COSMETICS.filter((entry) => entry.source === 'store' && !owned.has(entry.id)).sort(
    (a, b) => a.price - b.price || a.id.localeCompare(b.id),
  );
  return available[0] ?? null;
}

interface DailyRow {
  character_id: string;
  last_day: number;
  streak: number;
  updated_at: number;
}

export interface DailyLadderView {
  day: number;
  gold: number;
  xp: number;
  cosmetic: boolean;
  /** Already collected on this streak. */
  done: boolean;
  /** The rung the next claim lands on. */
  upcoming: boolean;
}

export interface DailyView {
  /** Index of the current UTC day. */
  day: number;
  /** Consecutive days claimed, counting a claim made today. */
  streak: number;
  claimedToday: boolean;
  canClaim: boolean;
  /** What a claim right now pays. After a claim it is what was just paid. */
  today: DailyRewardDef;
  /** What the claim after this one pays, so the panel can show it. */
  next: DailyRewardDef;
  /** The cosmetic a day-seven claim would grant, or null when all are owned. */
  cosmeticPreview: { id: string; name: string; slot: string; colors: [string, string] } | null;
  ladder: DailyLadderView[];
}

function rowFor(charId: string): DailyRow | undefined {
  return one<DailyRow>('SELECT * FROM character_daily WHERE character_id = ?', charId);
}

/**
 * Builds the view from stored state. A streak only survives if the last claim was
 * yesterday or today; anything older is broken and the next claim starts at one.
 */
export function dailyFor(char: Character, now = Date.now()): DailyView {
  const today = dailyDay(now);
  const row = rowFor(char.id);
  const lastDay = row?.last_day ?? null;
  const claimedToday = lastDay === today;
  // A streak survives only if the last claim was today or yesterday.
  const live = lastDay !== null && (lastDay === today || lastDay === today - 1) ? row!.streak : 0;
  /** The rung this streak is on once today is claimed (or already is). */
  const claimStreak = claimedToday ? live : lastDay === today - 1 ? live + 1 : 1;
  const cosmetic = nextRewardCosmetic(char.userId);

  const ladder: DailyLadderView[] = DAILY_REWARDS.map((rung) => ({
    day: rung.day,
    gold: rung.gold,
    xp: rung.xp,
    cosmetic: rung.cosmetic,
    done: rung.day <= live,
    upcoming: !claimedToday && rung.day === Math.min(claimStreak, DAILY_LADDER_DAYS),
  }));

  return {
    day: today,
    streak: live,
    claimedToday,
    canClaim: !claimedToday,
    today: rewardForStreak(claimStreak),
    next: rewardForStreak(claimStreak + 1),
    cosmeticPreview: cosmetic
      ? { id: cosmetic.id, name: cosmetic.name, slot: cosmetic.slot, colors: cosmetic.colors }
      : null,
    ladder,
  };
}

/** A small summary for the game state, so a tab can show a badge without a request. */
export interface DailySummary {
  canClaim: boolean;
  streak: number;
  gold: number;
  xp: number;
  cosmetic: boolean;
}

export function dailySummary(char: Character, now = Date.now()): DailySummary {
  const today = dailyDay(now);
  const row = rowFor(char.id);
  const claimedToday = row?.last_day === today;
  const live = row && (row.last_day === today || row.last_day === today - 1) ? row.streak : 0;
  const claimStreak = claimedToday ? live : row?.last_day === today - 1 ? live + 1 : 1;
  const reward = rewardForStreak(claimStreak);
  return { canClaim: !claimedToday, streak: live, gold: reward.gold, xp: reward.xp, cosmetic: reward.cosmetic };
}

export interface DailyClaimResult {
  view: DailyView;
  message: string;
  reward: { gold: number; xp: number; cosmetic: string | null };
  character: Character;
}

/**
 * Claims today's reward. Everything is decided here: the streak from the stored
 * last day, the rung from the streak, and the cosmetic from the catalog.
 */
export function claimDaily(charId: string, now = Date.now()): DailyClaimResult {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const today = dailyDay(now);
    const row = rowFor(charId);
    if (row && row.last_day === today) {
      throw new HttpError(400, 'You already claimed today’s reward. Come back tomorrow.', 'already_claimed');
    }

    const streak = row && row.last_day === today - 1 ? row.streak + 1 : 1;
    const reward = rewardForStreak(streak);

    grantXp(char, reward.xp, { applyTalent: false, eventBoost: false });
    grantGold(char, reward.gold);

    let cosmetic: string | null = null;
    if (reward.cosmetic) {
      const pick = nextRewardCosmetic(char.userId);
      if (pick) {
        run(
          'INSERT INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, 0)',
          char.userId,
          pick.id,
          now,
        );
        cosmetic = pick.name;
      }
    }

    saveCharacter(char);
    run(
      `INSERT INTO character_daily (character_id, last_day, streak, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(character_id) DO UPDATE SET
         last_day = excluded.last_day,
         streak = excluded.streak,
         updated_at = excluded.updated_at`,
      charId,
      today,
      streak,
      now,
    );
    audit(charId, 'daily.claim', { day: today, streak, gold: reward.gold, xp: reward.xp, cosmetic });

    const parts = [`Day ${streak}: +${reward.gold} gold, +${reward.xp} XP`];
    if (cosmetic) parts.push(`and ${cosmetic}`);
    return {
      view: dailyFor(char, now),
      message: `${parts.join(' ')}.`,
      reward: { gold: reward.gold, xp: reward.xp, cosmetic },
      character: char,
    };
  });
}
