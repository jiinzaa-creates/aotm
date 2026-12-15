/**
 * One clock, the player's time.
 *
 * The promises under test:
 *   * the relative shape never goes negative and rounds minutes up;
 *   * the local shape reads today, tomorrow and a named weekday in the zone the
 *     test injects, never the runner's zone;
 *   * the combined shape is what a reset shows;
 *   * a device clock that is hours wrong reads the same label once the payload's
 *     server clock is applied, and a payload without one changes nothing;
 *   * every time-bearing payload carries the server clock, and the reset
 *     instants the game already used (daily, bounty, rotation) still land in the
 *     same place.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../server/db.ts';
import { clockNow, localText, noteServerNow, relativeText, resetText, spanText, syncClock } from '../web/src/time.ts';
import { DAILY_EPOCH, DAY_MS, dailyDay, dailyFor } from '../server/game/daily.ts';
import { bountyBoard } from '../server/game/bounties.ts';
import {
  BOUNTY_DAY_ANCHOR,
  bountyDayEnd,
  bountyDayStart,
  bountyWeekEnd,
  bountyWeekStart,
} from '../server/content/bounties.ts';
import { rotationDayKey } from '../server/content/rotation.ts';
import { passFor } from '../server/game/pass.ts';
import { crossBossViews } from '../server/game/crossboss.ts';
import { buildState } from '../server/game/state.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(): { userId: string; charId: string } {
  seq += 1;
  const userId = `u-clock-${RUN}-${seq}`;
  const charId = `c-clock-${RUN}-${seq}`;
  const name = `Clock${RUN}${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json,
        hp, energy, stamina, power, gold, world_id, location_id, talent, physique, bloodline,
        created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'street-orphan', 'balance', 20,
             '{"str":12,"dex":12,"agi":12,"vit":12,"int":12,"wis":12,"per":12,"cha":12,"wil":12,"end":12}',
             400, 400, 900, 900, 1000, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  return { userId, charId };
}

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

test('the relative shape rounds up, never shows a negative, and switches units at the day', () => {
  const at = NOW + 6 * DAY;
  assert.equal(spanText(at, at - 59 * MINUTE), '59m');
  assert.equal(spanText(at, at - 60 * MINUTE), '1h');
  assert.equal(spanText(at, at - (23 * 60 + 59) * MINUTE), '23h 59m');
  assert.equal(spanText(at, at - 24 * HOUR), '1d');
  assert.equal(spanText(at, at - (6 * 24 + 23) * HOUR), '6d 23h');
  assert.equal(spanText(at, at), null, 'exactly at the instant there is no span');
  assert.equal(spanText(at, at + MINUTE), null, 'a past instant is never negative');
  assert.equal(spanText(at, at - 30_000), '1m', 'under a minute still has an honest minute');
  assert.equal(relativeText(at, at + MINUTE), 'resetting now');
  assert.equal(relativeText(at, at - 2 * HOUR), 'resets in 2h');
});

test('the local shape reads today, tomorrow and a named weekday in an injected zone', () => {
  // 2026-12-15 01:00 UTC is 2026-12-14 17:00 in Los Angeles (PST, UTC-8).
  const target = Date.UTC(2026, 11, 15, 1, 0, 0);
  const format = { locale: 'en-US', timeZone: 'America/Los_Angeles' };
  assert.equal(localText(target, Date.UTC(2026, 11, 14, 20, 0, 0), format), '5:00 PM your time');
  assert.equal(localText(target, Date.UTC(2026, 11, 13, 20, 0, 0), format), 'tomorrow 5:00 PM your time');
  assert.equal(localText(target, Date.UTC(2026, 11, 10, 20, 0, 0), format), 'Mon Dec 14, 5:00 PM your time');
  // The same instant in Tokyo is already the next morning: 10:00 on the 15th.
  assert.equal(
    localText(target, Date.UTC(2026, 11, 14, 20, 0, 0), { locale: 'en-US', timeZone: 'Asia/Tokyo' }),
    '10:00 AM your time',
  );
});

test('the combined shape is what a reset shows, and it says "now" at the boundary', () => {
  const target = Date.UTC(2026, 11, 14, 22, 0, 0);
  const format = { locale: 'en-US', timeZone: 'America/Los_Angeles' };
  assert.equal(resetText(target, target - 3 * HOUR - 12 * MINUTE, format), 'resets in 3h 12m · 2:00 PM your time');
  assert.equal(resetText(target, target, format), 'resetting now');
});

test('a device clock hours wrong reads the same label after the payload clock is applied', () => {
  const realNow = Date.now;
  const target = NOW + 4 * HOUR;
  const serverNow = NOW;
  try {
    // Device six hours behind and six hours ahead must agree.
    for (const skew of [-6 * HOUR, 6 * HOUR]) {
      Date.now = () => realNow() + skew;
      syncClock(serverNow);
      assert.equal(clockNow(), serverNow, 'the corrected clock is the server clock');
      assert.equal(relativeText(target, clockNow()), 'resets in 4h');
    }
  } finally {
    Date.now = realNow;
  }
  syncClock(serverNow);
  // A payload without a clock, or with nonsense, leaves the offset alone.
  const before = clockNow();
  syncClock(undefined);
  syncClock(Number.NaN);
  assert.ok(Math.abs(clockNow() - before) < 50, 'nothing moved the clock');
  noteServerNow({ arena: { serverNow: serverNow + HOUR } });
  assert.ok(Math.abs(clockNow() - (serverNow + HOUR)) < 50, 'one level down is found');
  noteServerNow({ serverNow });
  assert.ok(Math.abs(clockNow() - serverNow) < 50);
  syncClock(Date.now());
});

test('daily, bounty and rotation periods land where they always did', () => {
  const sample = Date.UTC(2026, 5, 15, 12, 30, 0);
  assert.equal(dailyDay(sample), 165, 'June 15 is day 165 since the 2026 epoch');
  assert.equal(DAILY_EPOCH + dailyDay(sample) * DAY_MS, Date.UTC(2026, 5, 15));

  const dayStart = bountyDayStart(sample);
  const dayEnd = bountyDayEnd(sample);
  assert.equal(dayStart, Date.UTC(2026, 5, 15));
  assert.equal(dayEnd - dayStart, DAY_MS);
  assert.ok(dayStart <= sample && sample < dayEnd);

  const weekStart = bountyWeekStart(sample);
  const weekEnd = bountyWeekEnd(sample);
  assert.equal(weekStart, Date.UTC(2026, 5, 15), 'June 15 2026 is a Monday');
  assert.equal(weekEnd - weekStart, 7 * DAY_MS);
  assert.ok(weekStart <= sample && sample < weekEnd);
  assert.equal(BOUNTY_DAY_ANCHOR + dailyDay(sample) * DAY_MS, dayStart);

  const rotationStart = rotationDayKey(sample) * DAY + Date.UTC(2026, 0, 1);
  assert.ok(rotationStart <= sample && sample < rotationStart + DAY);
  assert.equal(rotationDayKey(sample), rotationDayKey(sample + 11 * HOUR));
});

test('every time-bearing payload carries the server clock', () => {
  const { charId } = seedCharacter();
  const char = loadCharacterOrThrow(charId);
  const near = (at: number) => assert.ok(Math.abs(at - Date.now()) < 5_000, 'the clock is this response');

  const state = buildState(charId);
  near(state.serverNow);
  near(state.factionWar.serverNow);

  const daily = dailyFor(char);
  near(daily.serverNow);
  assert.equal(daily.nextResetAt, DAILY_EPOCH + (daily.day + 1) * DAY_MS);
  assert.ok(daily.nextResetAt > daily.serverNow);

  const board = bountyBoard(char);
  near(board.serverNow);
  assert.ok(board.dailyEndsAt > board.serverNow);
  assert.ok(board.weeklyEndsAt > board.serverNow);

  const pass = passFor(char);
  near(pass.serverNow);
  assert.ok(pass.season.endsAt > pass.serverNow);
  assert.equal(pass.nextResetAt, Math.floor(Date.now() / DAY) * DAY + DAY, 'the cap refills at the next UTC midnight');

  const rifts = crossBossViews(char);
  near(rifts.serverNow);
  assert.ok(rifts.bosses.length > 0);
});
