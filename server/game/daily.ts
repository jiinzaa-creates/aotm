/**
 * Daily reward: one claim per UTC day, a streak ladder, and the rules that keep a
 * short absence from throwing a long run away.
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
 *
 * Three rules soften a missed day. None of them changes a ladder value:
 *
 *  - Grace: one missed day per seven-day window keeps the streak. The claim
 *    pauses the run (the streak does not advance) and pays the rung it is on.
 *    "One missed day" is one day index: a claim on `last_day + 2` landed within
 *    48 hours of the last claim. Only the day index is stored, so that is the
 *    precision the rule has; `grace_used_day` records when the grace was spent.
 *  - Freeze: a seven-day run earns one freeze, kept up to two. A gap big enough
 *    to lose the streak spends one automatically. Never bought, never sold.
 *  - Reserve: up to three unclaimed days bank and pay on the next claim at the
 *    rung that claim is on, so a short absence is not free gold for a long one.
 *
 * The welcome-back bundle is the fourth: after seven days away, one claim of
 * three daily rewards at the player's current rung. It never moves the streak.
 */
import { audit, all, one, run, tx } from '../db.ts';
import { COSMETICS, type CosmeticDef } from '../content/cosmetics.ts';
import { guildLevelFor } from '../content/guilds.ts';
import { LOCATION_BY_ID, WORLD_BY_ID, WORLDS } from '../content/worlds.ts';
import type { Character } from '../core.ts';
import { HttpError } from '../http.ts';
import { sendToChar } from '../hub.ts';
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

/** Unclaimed days held in the reserve. */
export const DAILY_BANK_DAYS = 3;
/** Freezes a character may hold at once. */
export const DAILY_FREEZE_CAP = 2;
/** Days a spent grace needs before it comes back. */
export const DAILY_GRACE_WINDOW_DAYS = 7;
/** Days away that earn the welcome-back summary and bundle. */
export const DAILY_WELCOME_AFTER_DAYS = 7;
/** The bundle pays this many daily rewards at the current rung. */
export const DAILY_WELCOME_CLAIMS = 3;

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
  grace_used_day: number;
  freezes: number;
  banked: number;
  welcome_bundle_day: number;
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

/** How the streak survives the days the player was away. */
export type StreakState = 'live' | 'paused' | 'held' | 'reset';

export interface WelcomeView {
  /** Day indexes since the last claim. */
  daysAway: number;
  streakState: 'held' | 'paused' | 'reset';
  streakNote: string;
  /** Three daily rewards at the current rung, or null once taken this return. */
  bundle: { gold: number; xp: number } | null;
  /** True when the bundle was already taken since the last claim. */
  claimed: boolean;
  /** Worlds with a location found since the last claim. */
  since: string[];
  /** The character's guild as it stands now, or null when they have none. */
  guild: string | null;
}

export interface DailyView {
  /** The server clock when this view was built, in epoch milliseconds. */
  serverNow: number;
  /** The next UTC midnight, when the next claim opens. */
  nextResetAt: number;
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
  /** True when a missed day would still keep the streak. */
  graceAvailable: boolean;
  /** The UTC day the grace was last spent on, or null when it never was. */
  graceUsedDay: number | null;
  /** Freezes held, 0 to 2. */
  freezes: number;
  /** Unclaimed days held in the reserve. */
  bankedDays: number;
  /** What the reserve pays on the next claim, or null when it is empty. */
  banked: { gold: number; xp: number } | null;
  /** The welcome-back summary after a long absence, or null. */
  welcome: WelcomeView | null;
}

function rowFor(charId: string): DailyRow | undefined {
  return one<DailyRow>('SELECT * FROM character_daily WHERE character_id = ?', charId);
}

/**
 * Everything the view, the summary and the claim need, worked out once.
 *
 * `gap` is the number of day indexes between the last claim and today: zero when
 * the reward is already claimed, one when the last claim was yesterday, two when
 * one day was missed, and so on. `claimStreak` is the rung today's claim lands
 * on; it equals the stored streak when a grace, a freeze or the claimed day
 * holds the run, and it is one after a reset.
 */
interface DailyStatus {
  today: number;
  row: DailyRow | null;
  claimedToday: boolean;
  gap: number;
  /** Days without a claim between the last claim and today. */
  missed: number;
  /** The run the character holds right now. */
  streak: number;
  /** The rung today's claim lands on (or landed on, when already claimed). */
  claimStreak: number;
  state: StreakState;
  bankedDays: number;
  graceAvailable: boolean;
  graceSpent: boolean;
  freezeSpent: boolean;
}

function statusFor(row: DailyRow | undefined, now: number): DailyStatus {
  const today = dailyDay(now);
  const empty: DailyStatus = {
    today,
    row: row ?? null,
    claimedToday: false,
    gap: -1,
    missed: 0,
    streak: 0,
    claimStreak: 1,
    state: 'live',
    bankedDays: 0,
    graceAvailable: true,
    graceSpent: false,
    freezeSpent: false,
  };
  if (!row) return empty;

  const gap = today - row.last_day;
  const graceAvailable = row.grace_used_day < 0 || today - row.grace_used_day >= DAILY_GRACE_WINDOW_DAYS;

  // A claim for today, or a clock that moved backwards: the stored row stands.
  if (gap <= 0) {
    if (gap < 0) return { ...empty, gap, graceAvailable };
    return {
      ...empty,
      claimedToday: true,
      gap: 0,
      streak: row.streak,
      claimStreak: row.streak,
      graceAvailable,
    };
  }

  // Yesterday: the ordinary continuation, one rung further on.
  if (gap === 1) {
    return { ...empty, gap, streak: row.streak, claimStreak: row.streak + 1, graceAvailable };
  }

  const missed = gap - 1;
  const bankedDays = Math.min(DAILY_BANK_DAYS, missed);
  const held = { ...empty, gap, missed, bankedDays, streak: row.streak, claimStreak: row.streak, graceAvailable };

  // One missed day, and the grace has come back: the run pauses, it does not break.
  // The day the grace covers is not also banked: pausing the streak and paying a
  // rung for the same day would charge the reserve for one absence twice.
  if (gap === 2 && graceAvailable) {
    return { ...held, state: 'paused', graceSpent: true, bankedDays: 0 };
  }
  // A longer gap (or a grace already spent this week): a freeze holds the run.
  if (row.freezes > 0) {
    return { ...held, state: 'held', freezeSpent: true };
  }
  // Nothing holds it: the run ends and today starts a new one at day one.
  return { ...held, state: 'reset', streak: 0, claimStreak: 1 };
}

function guildLine(char: Character): string | null {
  const row = one<{ name: string; xp: number }>(
    `SELECT g.name, g.xp FROM guild_members m JOIN guilds g ON g.id = m.guild_id WHERE m.char_id = ?`,
    char.id,
  );
  if (!row) return null;
  const level = guildLevelFor(row.xp).level;
  return `${row.name} — guild level ${level}`;
}

/** Worlds where a location was found after the last claim, so the return has news. */
function sinceWorlds(char: Character, lastDay: number): string[] {
  const lastClaimAt = DAILY_EPOCH + lastDay * DAY_MS;
  const rows = all<{ location_id: string; found_at: number }>(
    'SELECT location_id, found_at FROM discoveries WHERE char_id = ? AND found_at > ?',
    char.id,
    lastClaimAt,
  );
  // Discoveries arrive in the order they were made; sort by that time first,
  // then by the world's place in the world list, so the panel never depends on
  // storage order and never silently drops a world.
  const worlds: string[] = [];
  const seen = new Set<string>();
  const ordered = rows.slice().sort((a, b) => {
    if (a.found_at !== b.found_at) return a.found_at - b.found_at;
    const aIndex = WORLD_BY_ID.has(LOCATION_BY_ID.get(a.location_id)?.worldId ?? '')
      ? WORLDS.findIndex((world) => world.id === (LOCATION_BY_ID.get(a.location_id)?.worldId ?? ''))
      : Number.MAX_SAFE_INTEGER;
    const bIndex = WORLD_BY_ID.has(LOCATION_BY_ID.get(b.location_id)?.worldId ?? '')
      ? WORLDS.findIndex((world) => world.id === (LOCATION_BY_ID.get(b.location_id)?.worldId ?? ''))
      : Number.MAX_SAFE_INTEGER;
    if (aIndex !== bIndex) return aIndex - bIndex;
    return a.location_id.localeCompare(b.location_id);
  });
  for (const row of ordered) {
    const location = LOCATION_BY_ID.get(row.location_id);
    const world = location ? WORLD_BY_ID.get(location.worldId) : undefined;
    if (world && !seen.has(world.id)) {
      seen.add(world.id);
      worlds.push(world.name);
    }
  }
  return worlds;
}

function welcomeFor(status: DailyStatus, char: Character): WelcomeView | null {
  const row = status.row;
  if (!row || status.gap < DAILY_WELCOME_AFTER_DAYS) return null;
  const rung = rewardForStreak(status.claimStreak);
  // Once per return: a bundle taken after the last claim is not offered twice.
  // Claiming a daily reward advances last_day past the bundle day, so the next
  // long absence offers a fresh bundle. Strictly greater keeps this true when a
  // bundle and a daily claim land on the same UTC day.
  const claimed = row.welcome_bundle_day > row.last_day;
  const note =
    status.state === 'paused'
      ? 'Your streak paused on the grace day instead of breaking.'
      : status.state === 'held'
        ? 'A streak freeze held your run while you were away.'
        : 'The run restarted at day one, so the next claim is the first rung.';
  return {
    daysAway: status.gap,
    streakState: status.state === 'paused' ? 'paused' : status.state === 'held' ? 'held' : 'reset',
    streakNote: note,
    bundle: claimed ? null : { gold: rung.gold * DAILY_WELCOME_CLAIMS, xp: rung.xp * DAILY_WELCOME_CLAIMS },
    claimed,
    since: sinceWorlds(char, row.last_day),
    guild: guildLine(char),
  };
}

/**
 * Builds the view from stored state. A streak survives yesterday, the one grace
 * day, or a freeze; anything else breaks it and the next claim starts at one.
 *
 * The only write on this read is the reserve count, so the stored number matches
 * what the panel shows. It is skipped when nothing changed.
 */
export function dailyFor(char: Character, now = Date.now()): DailyView {
  const row = rowFor(char.id);
  const status = statusFor(row, now);
  if (row && row.banked !== status.bankedDays) {
    run('UPDATE character_daily SET banked = ? WHERE character_id = ?', status.bankedDays, char.id);
    row.banked = status.bankedDays;
  }

  const rung = rewardForStreak(status.claimStreak);
  const cosmetic = nextRewardCosmetic(char.userId);
  const hasCosmetic = cosmetic !== null;
  // A rung only promises a cosmetic when the account still has one to receive.
  const paidRung = (entry: DailyRewardDef): DailyRewardDef =>
    entry.cosmetic && !hasCosmetic ? { ...entry, cosmetic: false } : entry;
  const ladder: DailyLadderView[] = DAILY_REWARDS.map((entry) => ({
    day: entry.day,
    gold: entry.gold,
    xp: entry.xp,
    cosmetic: entry.cosmetic && hasCosmetic,
    done: entry.day <= status.streak,
    upcoming: !status.claimedToday && entry.day === Math.min(status.claimStreak, DAILY_LADDER_DAYS),
  }));

  return {
    serverNow: now,
    nextResetAt: DAILY_EPOCH + (status.today + 1) * DAY_MS,
    day: status.today,
    streak: status.streak,
    claimedToday: status.claimedToday,
    canClaim: !status.claimedToday,
    today: paidRung(rung),
    next: paidRung(rewardForStreak(status.claimStreak + 1)),
    cosmeticPreview: cosmetic
      ? { id: cosmetic.id, name: cosmetic.name, slot: cosmetic.slot, colors: cosmetic.colors }
      : null,
    ladder,
    graceAvailable: status.graceAvailable,
    graceUsedDay: row && row.grace_used_day >= 0 ? row.grace_used_day : null,
    freezes: row?.freezes ?? 0,
    bankedDays: status.bankedDays,
    banked: status.bankedDays > 0 ? { gold: rung.gold * status.bankedDays, xp: rung.xp * status.bankedDays } : null,
    welcome: welcomeFor(status, char),
  };
}

/** A small summary for the game state, so a tab can show a badge without a request. */
export interface DailySummary {
  canClaim: boolean;
  streak: number;
  gold: number;
  xp: number;
  cosmetic: boolean;
  freezes: number;
  graceAvailable: boolean;
  bankedDays: number;
  welcomeReady: boolean;
}

export function dailySummary(char: Character, now = Date.now()): DailySummary {
  const status = statusFor(rowFor(char.id), now);
  const reward = rewardForStreak(status.claimStreak);
  const cosmetic = reward.cosmetic && nextRewardCosmetic(char.userId) !== null;
  const welcome = welcomeFor(status, char);
  return {
    canClaim: !status.claimedToday,
    streak: status.streak,
    gold: reward.gold,
    xp: reward.xp,
    cosmetic,
    freezes: status.row?.freezes ?? 0,
    graceAvailable: status.graceAvailable,
    bankedDays: status.bankedDays,
    welcomeReady: Boolean(welcome && !welcome.claimed),
  };
}

export interface DailyClaimResult {
  view: DailyView;
  message: string;
  reward: { gold: number; xp: number; cosmetic: string | null; levelUps: number };
  character: Character;
}

/**
 * Claims today's reward, plus the reserve. Everything is decided here: the rung
 * from the stored streak, the speed of the run, the cosmetic from the catalog and
 * the grace or freeze that held the streak.
 */
export function claimDaily(charId: string, now = Date.now()): DailyClaimResult {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = rowFor(charId);
    const status = statusFor(row, now);
    if (status.claimedToday) {
      throw new HttpError(400, 'You already claimed today’s reward. Come back tomorrow.', 'already_claimed');
    }

    const streak = status.claimStreak;
    const reward = rewardForStreak(streak);
    const gold = reward.gold * (1 + status.bankedDays);
    const xp = reward.xp * (1 + status.bankedDays);

    const receipt = { kind: 'reward' as const, refType: 'daily', refId: String(status.today) };
    const levelResult = grantXp(char, xp, {
      applyTalent: false,
      eventBoost: false,
      companionBoost: false,
      ledger: receipt,
    });
    grantGold(char, gold, receipt);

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

    // A freeze spent today cannot also be earned today: run the spend first, then
    // the seven-day reward, so the cap counts what the character keeps.
    let freezes = Math.max(0, (row?.freezes ?? 0) - (status.freezeSpent ? 1 : 0));
    const freezeEarned = streak % DAILY_LADDER_DAYS === 0;
    if (freezeEarned) freezes = Math.min(DAILY_FREEZE_CAP, freezes + 1);

    saveCharacter(char);
    const graceDay = status.graceSpent ? status.today : (row?.grace_used_day ?? -1);
    // Atomic claim: only the first concurrent claim for this UTC day writes the
    // row. A loser finds the row already advanced to today and is refused,
    // rolling back the grants above.
    const updated = run(
      `UPDATE character_daily
         SET last_day = ?, streak = ?, updated_at = ?, grace_used_day = ?, freezes = ?, banked = 0
       WHERE character_id = ? AND (last_day IS NULL OR last_day < ?)`,
      status.today,
      streak,
      now,
      graceDay,
      freezes,
      charId,
      status.today,
    );
    if (updated.changes === 0) {
      const existing = one<{ last_day: number | null }>(
        'SELECT last_day FROM character_daily WHERE character_id = ?',
        charId,
      );
      if (existing && existing.last_day !== null && existing.last_day >= status.today) {
        throw new HttpError(400, 'You already claimed today’s reward. Come back tomorrow.', 'already_claimed');
      }
      run(
        `INSERT INTO character_daily
           (character_id, last_day, streak, updated_at, grace_used_day, freezes, banked)
         VALUES (?, ?, ?, ?, ?, ?, 0)`,
        charId,
        status.today,
        streak,
        now,
        graceDay,
        freezes,
      );
    }
    audit(charId, 'daily.claim', {
      day: status.today,
      streak,
      gold,
      xp,
      cosmetic,
      bankedDays: status.bankedDays,
      graceSpent: status.graceSpent,
      freezeSpent: status.freezeSpent,
      freezeEarned,
    });

    const parts = [`Day ${streak}: +${gold} gold, +${xp} XP`];
    if (cosmetic) parts.push(`and ${cosmetic}`);
    const extras: string[] = [];
    if (status.bankedDays > 0) {
      extras.push(
        `${status.bankedDays} banked day${status.bankedDays === 1 ? '' : 's'} paid ${reward.gold * status.bankedDays} gold and ${reward.xp * status.bankedDays} XP.`,
      );
    }
    if (status.graceSpent) extras.push('Your grace day kept the streak.');
    if (status.freezeSpent) extras.push('A streak freeze kept the streak.');
    if (status.state === 'reset' && row) extras.push('The run started again at day one.');
    if (freezeEarned) extras.push('Seven days in a row earned a streak freeze.');
    if (levelResult.levelUps > 0) {
      extras.push(
        `Level ${char.level} reached: ${levelResult.levelUps * 3} attribute point${levelResult.levelUps * 3 === 1 ? '' : 's'} and ${levelResult.levelUps} skill point${levelResult.levelUps === 1 ? '' : 's'} earned.`,
      );
    }

    return {
      view: dailyFor(char, now),
      message: `${parts.join(' ')}.${extras.length ? ` ${extras.join(' ')}` : ''}`,
      reward: { gold, xp, cosmetic, levelUps: levelResult.levelUps },
      character: char,
    };
  });
}

export interface WelcomeClaimResult {
  view: DailyView;
  message: string;
  reward: { gold: number; xp: number; levelUps: number };
  character: Character;
}

/**
 * Claims the welcome-back bundle: three daily rewards at the rung the character
 * holds, once per return. It pays gold and experience and never touches the
 * streak, so a long absence cannot be replayed for a bigger run.
 */
export function claimWelcomeBundle(charId: string, now = Date.now()): WelcomeClaimResult {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = rowFor(charId);
    const status = statusFor(row, now);
    const welcome = welcomeFor(status, char);
    if (!row || !welcome) {
      throw new HttpError(400, 'You have not been away long enough for a welcome bundle.', 'no_bundle');
    }
    if (welcome.claimed || !welcome.bundle) {
      throw new HttpError(400, 'You already claimed the welcome bundle this return.', 'already_claimed');
    }

    const reward = welcome.bundle;
    const receipt = { kind: 'reward' as const, refType: 'daily_welcome', refId: String(status.today) };
    const levelResult = grantXp(char, reward.xp, {
      applyTalent: false,
      eventBoost: false,
      companionBoost: false,
      ledger: receipt,
    });
    grantGold(char, reward.gold, receipt);
    saveCharacter(char);
    const claimed = run(
      'UPDATE character_daily SET welcome_bundle_day = ?, updated_at = ? WHERE character_id = ? AND (welcome_bundle_day IS NULL OR welcome_bundle_day <= ?)',
      status.today,
      now,
      charId,
      row.last_day,
    );
    if (claimed.changes === 0) throw new HttpError(400, 'You already claimed the welcome bundle this return.', 'already_claimed');
    audit(charId, 'daily.welcome', { day: status.today, daysAway: welcome.daysAway, ...reward });
    sendToChar(charId, { type: 'daily', kind: 'welcome', gold: reward.gold, xp: reward.xp, at: now });

    return {
      view: dailyFor(char, now),
      message: `Welcome back: +${reward.gold} gold, +${reward.xp} XP.${
        levelResult.levelUps > 0 ? ` Level ${char.level} reached.` : ''
      }`,
      reward: { gold: reward.gold, xp: reward.xp, levelUps: levelResult.levelUps },
      character: char,
    };
  });
}
