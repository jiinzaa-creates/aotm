/**
 * Seasonal cosmetic pass.
 *
 * The pass has no gameplay of its own: it counts the milestones M29 telemetry
 * already records, weights them in `content/pass.ts` and unlocks cosmetic tiers.
 * `season_progress` is a ledger — it keeps the points already counted and the
 * highest telemetry row id counted, so a read is idempotent and keeps its value
 * after retention prunes old rows.
 *
 * A claim is account-wide and once per tier. It inserts the reward into
 * `cosmetic_owned` with `price_paid = 0`, so the wardrobe, the equip rules and
 * the audit trail are the same ones a purchase uses.
 */
import { all, audit, one, run, tx } from '../db.ts';
import { COSMETIC_BY_ID } from '../content/cosmetics.ts';
import {
  PASS_POINTS,
  PASS_DAILY_CAP,
  PASS_TIERS,
  passSeasonDaysLeft,
  passSeasonId,
  passSeasonName,
  passSeasonWindow,
  passTierDef,
  passTierFor,
} from '../content/pass.ts';
import type { Character } from '../core.ts';
import { HttpError } from '../http.ts';
import { loadCharacterOrThrow } from './character.ts';
import { awardFor } from './achievements.ts';

export interface PassRewardView {
  id: string;
  name: string;
  slot: string;
  rarity: string;
  colors: [string, string];
}

export interface PassTierView {
  tier: number;
  points: number;
  reward: PassRewardView;
  reached: boolean;
  claimed: boolean;
}

export interface PassView {
  season: { id: string; name: string; startsAt: number; endsAt: number; daysLeft: number };
  points: number;
  cap: { limit: number; usedToday: number };
  /** Highest tier reached at this point total (0 before the first tier). */
  tier: number;
  next: { tier: number; points: number; remaining: number } | null;
  tiers: PassTierView[];
}

interface ProgressRow {
  points: number;
  last_event_id: number;
  day_start: number;
  day_points: number;
}

const DAY = 86_400_000;

function utcDay(at: number): number {
  return Math.floor(at / DAY) * DAY;
}

/**
 * Adds points for telemetry rows the ledger has not counted yet, at most
 * PASS_DAILY_CAP per UTC day. Rows above the cap are marked as counted and
 * forfeited, so a long session cannot skip the track.
 */
function syncProgress(char: Character, season: string, now: number): { points: number; dayPoints: number } {
  return tx(() => {
    const row = one<ProgressRow>(
      'SELECT points, last_event_id, day_start, day_points FROM season_progress WHERE user_id = ? AND season_id = ?',
      char.userId,
      season,
    );
    const points = row?.points ?? 0;
    const lastEventId = row?.last_event_id ?? 0;
    let dayStart = row?.day_start ?? 0;
    let dayPoints = row?.day_points ?? 0;
    const { start, end } = passSeasonWindow(season);
    const events = all<{ id: number; name: string; at: number }>(
      `SELECT id, name, at FROM telemetry_event
        WHERE user_ref = ? AND id > ? AND at >= ? AND at < ?
        ORDER BY id`,
      char.userId,
      lastEventId,
      start,
      end,
    );
    if (events.length === 0) {
      return { points, dayPoints: dayStart === utcDay(now) ? dayPoints : 0 };
    }

    let gained = 0;
    for (const event of events) {
      const day = utcDay(event.at);
      if (day !== dayStart) {
        dayStart = day;
        dayPoints = 0;
      }
      const room = PASS_DAILY_CAP - dayPoints;
      if (room <= 0) continue;
      const add = Math.min(PASS_POINTS[event.name] ?? 0, room);
      gained += add;
      dayPoints += add;
    }
    const highest = events[events.length - 1]!.id;
    run(
      `INSERT INTO season_progress (user_id, season_id, points, last_event_id, day_start, day_points, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, season_id) DO UPDATE
         SET points = excluded.points, last_event_id = excluded.last_event_id,
             day_start = excluded.day_start, day_points = excluded.day_points,
             updated_at = excluded.updated_at`,
      char.userId,
      season,
      points + gained,
      highest,
      dayStart,
      dayPoints,
      now,
    );
    return { points: points + gained, dayPoints };
  });
}

/**
 * Season points as they stand right now, with every uncounted telemetry row
 * applied. Exported so a check that reads pass progress at the moment of an
 * event sees the tier the moment it is reached, instead of on the next pass
 * view: the Seasoned achievement reads this, not the raw ledger.
 */
export function syncedSeasonPoints(char: Character, now = Date.now()): number {
  return syncProgress(char, passSeasonId(now), now).points;
}

export function passFor(char: Character, now = Date.now()): PassView {
  const season = passSeasonId(now);
  const { points, dayPoints } = syncProgress(char, season, now);
  const claims = new Set(
    all<{ tier: number }>('SELECT tier FROM season_claim WHERE user_id = ? AND season_id = ?', char.userId, season).map(
      (row) => row.tier,
    ),
  );
  const { start, end } = passSeasonWindow(season);
  const tiers: PassTierView[] = [];
  for (const def of PASS_TIERS) {
    const cosmetic = COSMETIC_BY_ID.get(def.cosmeticId);
    if (!cosmetic) continue;
    tiers.push({
      tier: def.tier,
      points: def.points,
      reward: {
        id: cosmetic.id,
        name: cosmetic.name,
        slot: cosmetic.slot,
        rarity: cosmetic.rarity,
        colors: cosmetic.colors,
      },
      reached: points >= def.points,
      claimed: claims.has(def.tier),
    });
  }
  const nextDef = PASS_TIERS.find((def) => def.points > points);
  return {
    season: {
      id: season,
      name: passSeasonName(season),
      startsAt: start,
      endsAt: end,
      daysLeft: passSeasonDaysLeft(season, now),
    },
    points,
    cap: { limit: PASS_DAILY_CAP, usedToday: dayPoints },
    tier: passTierFor(points),
    next: nextDef ? { tier: nextDef.tier, points: nextDef.points, remaining: nextDef.points - points } : null,
    tiers,
  };
}

export function claimPassTier(charId: string, tier: number, now = Date.now()): { view: PassView; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const season = passSeasonId(now);
    const def = passTierDef(tier);
    if (!def) throw new HttpError(404, 'No such pass tier.', 'no_tier');

    const { points } = syncProgress(char, season, now);
    if (points < def.points) {
      throw new HttpError(400, `That tier needs ${def.points} season points.`, 'tier_locked');
    }
    const claimed = one<{ tier: number }>(
      'SELECT tier FROM season_claim WHERE user_id = ? AND season_id = ? AND tier = ?',
      char.userId,
      season,
      tier,
    );
    if (claimed) throw new HttpError(400, 'You already claimed that tier.', 'already_claimed');

    const cosmetic = COSMETIC_BY_ID.get(def.cosmeticId);
    if (!cosmetic) throw new HttpError(500, 'The reward is missing from the catalog.', 'bad_reward');

    run(
      'INSERT INTO season_claim (user_id, season_id, tier, cosmetic_id, claimed_at) VALUES (?, ?, ?, ?, ?)',
      char.userId,
      season,
      tier,
      cosmetic.id,
      now,
    );
    const owned = one<{ ok: number }>(
      'SELECT 1 AS ok FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?',
      char.userId,
      cosmetic.id,
    );
    if (!owned) {
      run(
        'INSERT INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, 0)',
        char.userId,
        cosmetic.id,
        now,
      );
    }
    audit(char.id, 'pass.claim', { season, tier, cosmeticId: cosmetic.id });
    // Points were synced above, so the tier check reads the season as it stands.
    awardFor(char.id, [], now);
    return { view: passFor(char, now), message: `Claimed ${cosmetic.name}.` };
  });
}
