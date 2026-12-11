/**
 * Daily reward: the streak, the ladder and the day-seven cosmetic.
 *
 * These tests drive the module directly against the throwaway database from
 * `scripts/test.mjs`. They check the rules that matter — one claim a day, a
 * missed day resets the streak, the reward comes from the stored streak and not
 * from the caller, and day seven grants a store cosmetic the account does not
 * own yet, never a pass reward and never a duplicate.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { COSMETICS } from '../server/content/cosmetics.ts';
import { HttpError } from '../server/errors.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  DAILY_REWARDS,
  DAY_MS,
  claimDaily,
  dailyDay,
  dailyFor,
  dailySummary,
  nextRewardCosmetic,
  rewardForStreak,
} from '../server/game/daily.ts';

const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(gold = 0): { userId: string; charId: string; name: string } {
  seq += 1;
  const user = `u-daily-${RUN}-${seq}`;
  const charId = `c-daily-${RUN}-${seq}`;
  const name = `Daily ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    user,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  run('UPDATE characters SET gold = ? WHERE id = ?', gold, charId);
  return { userId: user, charId, name };
}

/** Puts the character on a streak that ended yesterday, so today's claim continues it. */
function seedStreak(charId: string, streak: number, now: number): void {
  run(
    `INSERT INTO character_daily (character_id, last_day, streak, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(character_id) DO UPDATE SET last_day = excluded.last_day, streak = excluded.streak`,
    charId,
    dailyDay(now) - 1,
    streak,
    now,
  );
}

function ownedIds(userId: string): string[] {
  return all<{ cosmetic_id: string }>('SELECT cosmetic_id FROM cosmetic_owned WHERE user_id = ?', userId).map(
    (row) => row.cosmetic_id,
  );
}

test('the ladder is the seven rungs the spec names, and day eight repeats day seven', () => {
  assert.deepEqual(
    DAILY_REWARDS.map((rung) => [rung.gold, rung.xp]),
    [
      [100, 50],
      [150, 75],
      [200, 100],
      [250, 125],
      [300, 150],
      [400, 200],
      [600, 300],
    ],
  );
  assert.equal(DAILY_REWARDS.filter((rung) => rung.cosmetic).length, 1, 'only day seven carries a cosmetic');
  assert.equal(rewardForStreak(7).gold, 600);
  assert.equal(rewardForStreak(8).gold, 600, 'day eight repeats day seven');
  assert.equal(rewardForStreak(40).xp, 300);
  assert.equal(rewardForStreak(0).day, 1, 'a broken streak starts at day one');
});

test('a fresh character can claim day one, and a second claim the same day is refused', () => {
  const { charId } = seedCharacter(0);
  const before = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(before.canClaim, true);
  assert.equal(before.streak, 0);
  assert.equal(before.today.gold, 100);
  assert.equal(before.today.xp, 50);
  assert.equal(before.ladder.filter((rung) => rung.upcoming).length, 1);
  assert.equal(before.ladder.find((rung) => rung.upcoming)!.day, 1);

  const result = claimDaily(charId, NOW);
  assert.equal(result.reward.gold, 100);
  assert.equal(result.reward.xp, 50);
  assert.equal(result.reward.cosmetic, null);
  assert.equal(result.view.streak, 1);
  assert.equal(result.view.claimedToday, true);
  assert.equal(result.view.canClaim, false);
  assert.equal(loadCharacterOrThrow(charId).gold, 100);

  assert.throws(
    () => claimDaily(charId, NOW + 60_000),
    (err: unknown) => err instanceof HttpError && err.code === 'already_claimed',
    'a second claim on the same UTC day is refused',
  );
  assert.equal(loadCharacterOrThrow(charId).gold, 100, 'the refused claim paid nothing');
});

test('claiming the next day continues the streak and pays the next rung', () => {
  const { charId } = seedCharacter(0);
  claimDaily(charId, NOW);
  const second = claimDaily(charId, NOW + DAY_MS);
  assert.equal(second.view.streak, 2);
  assert.equal(second.reward.gold, 150);
  assert.equal(second.reward.xp, 75);
  assert.equal(loadCharacterOrThrow(charId).gold, 250);
});

test('a skipped day resets the streak to one', () => {
  const { charId } = seedCharacter(0);
  claimDaily(charId, NOW);
  claimDaily(charId, NOW + DAY_MS);
  const afterGap = claimDaily(charId, NOW + 3 * DAY_MS);
  assert.equal(afterGap.view.streak, 1, 'two days without a claim break the streak');
  assert.equal(afterGap.reward.gold, 100);
});

test('day seven pays the top rung and one cheapest unowned store cosmetic', () => {
  const { charId, userId } = seedCharacter(0);
  seedStreak(charId, 6, NOW);

  const result = claimDaily(charId, NOW);
  assert.equal(result.view.streak, 7);
  assert.equal(result.reward.gold, 600);
  assert.equal(result.reward.xp, 300);
  assert.equal(result.reward.cosmetic, 'Bronze Laurel', 'the cheapest store item comes first');

  const owned = ownedIds(userId);
  assert.deepEqual(owned, ['bronze-laurel']);
  const row = one<{ price_paid: number }>(
    'SELECT price_paid FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?',
    userId,
    'bronze-laurel',
  );
  assert.equal(row!.price_paid, 0, 'a reward is recorded as paid nothing');
  assert.equal(COSMETICS.find((entry) => entry.id === 'bronze-laurel')!.source, 'store');
});

test('day eight pays day seven again and never repeats a cosmetic', () => {
  const { charId, userId } = seedCharacter(0);
  // Day seven already granted the cheapest item, so the next rung must move on.
  run(
    'INSERT INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, 0)',
    userId,
    'bronze-laurel',
    NOW,
  );
  seedStreak(charId, 7, NOW);
  const result = claimDaily(charId, NOW);
  assert.equal(result.view.streak, 8);
  assert.equal(result.reward.gold, 600);
  assert.equal(result.reward.cosmetic, 'Ember Aura', 'the next cheapest unowned store item');
  assert.deepEqual(ownedIds(userId).sort(), ['bronze-laurel', 'ember-aura']);
});

test('a pass reward is never offered, and an owned catalog pays no cosmetic', () => {
  const { charId, userId } = seedCharacter(0);
  // Own every store item: the day-seven rung then has nothing to grant.
  for (const cosmetic of COSMETICS.filter((entry) => entry.source === 'store')) {
    run(
      'INSERT INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, 0)',
      userId,
      cosmetic.id,
      NOW,
    );
  }
  assert.equal(nextRewardCosmetic(userId), null, 'no pass item is ever a daily reward');

  seedStreak(charId, 6, NOW);
  const result = claimDaily(charId, NOW);
  assert.equal(result.reward.cosmetic, null);
  assert.equal(result.reward.gold, 600, 'the gold is still paid');
  assert.equal(ownedIds(userId).length, COSMETICS.filter((entry) => entry.source === 'store').length);
});

test('the reward follows the stored streak, not anything the caller says', () => {
  const { charId } = seedCharacter(0);
  seedStreak(charId, 4, NOW);
  const view = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.streak, 4);
  assert.equal(view.today.gold, 300, 'day five is what a four-day streak continues into');
  assert.equal(view.next.gold, 400);

  const result = claimDaily(charId, NOW);
  assert.equal(result.reward.gold, rewardForStreak(5).gold);
  assert.equal(result.view.today.gold, 300, 'after the claim the panel shows what was paid');
  assert.equal(result.view.next.gold, 400);
});

test('the state summary carries the badge without the whole ladder', () => {
  const { charId } = seedCharacter(0);
  const before = dailySummary(loadCharacterOrThrow(charId), NOW);
  assert.deepEqual(before, { canClaim: true, streak: 0, gold: 100, xp: 50, cosmetic: false });
  claimDaily(charId, NOW);
  const after = dailySummary(loadCharacterOrThrow(charId), NOW);
  assert.equal(after.canClaim, false);
  assert.equal(after.streak, 1);
});
