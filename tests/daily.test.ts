/**
 * Daily reward: the streak, the ladder, the cosmetic, and the rules that keep a
 * short absence from throwing a long run away.
 *
 * These tests drive the module directly against the throwaway database from
 * `scripts/test.mjs`. They check the rules that matter — one claim a day, the
 * reward comes from the stored streak and not from the caller, day seven grants
 * a store cosmetic the account does not own yet, a single missed day pauses the
 * streak on its grace, a freeze holds a longer gap, the reserve banks up to three
 * days, the welcome bundle pays once per return and never moves the streak, and
 * Seasoned unlocks the instant tier five is reached.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { all, one, run } from '../server/db.ts';
import { COSMETICS } from '../server/content/cosmetics.ts';
import { HttpError } from '../server/errors.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { awardFor } from '../server/game/achievements.ts';
import {
  DAILY_BANK_DAYS,
  DAILY_FREEZE_CAP,
  DAILY_GRACE_WINDOW_DAYS,
  DAILY_REWARDS,
  DAILY_WELCOME_AFTER_DAYS,
  DAY_MS,
  claimDaily,
  claimWelcomeBundle,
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

interface SeedDaily {
  /** Day indexes between the last claim and today. One means yesterday. */
  daysAgo: number;
  streak: number;
  freezes?: number;
  banked?: number;
  /** Day indexes between today and the day the grace was last spent. */
  graceUsedDaysAgo?: number;
  welcomeBundleDaysAgo?: number;
  now?: number;
}

/** Writes the stored daily row, so a test starts from a known run. */
function seedDaily(charId: string, seed: SeedDaily): void {
  const now = seed.now ?? NOW;
  const today = dailyDay(now);
  const graceUsed = seed.graceUsedDaysAgo === undefined ? -1 : today - seed.graceUsedDaysAgo;
  const bundle = seed.welcomeBundleDaysAgo === undefined ? -1 : today - seed.welcomeBundleDaysAgo;
  run(
    `INSERT INTO character_daily
       (character_id, last_day, streak, updated_at, grace_used_day, freezes, banked, welcome_bundle_day)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(character_id) DO UPDATE SET
       last_day = excluded.last_day,
       streak = excluded.streak,
       updated_at = excluded.updated_at,
       grace_used_day = excluded.grace_used_day,
       freezes = excluded.freezes,
       banked = excluded.banked,
       welcome_bundle_day = excluded.welcome_bundle_day`,
    charId,
    today - seed.daysAgo,
    seed.streak,
    now,
    graceUsed,
    seed.freezes ?? 0,
    seed.banked ?? 0,
    bundle,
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
  assert.equal(before.graceAvailable, true);
  assert.equal(before.freezes, 0);
  assert.equal(before.bankedDays, 0);
  assert.equal(before.welcome, null);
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

test('a single missed day pauses the streak on the grace and pays the rung it holds', () => {
  const { charId } = seedCharacter(0);
  // Day five claimed yesterday, so today is the sixth day in a row.
  seedDaily(charId, { daysAgo: 1, streak: 5 });
  claimDaily(charId, NOW);
  // Miss one day: two day indexes between the last claim and today.
  seedDaily(charId, { daysAgo: 2, streak: 6 });
  const view = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.canClaim, true);
  assert.equal(view.streak, 6, 'the run is still alive on the grace day');
  assert.equal(view.graceAvailable, true);
  assert.equal(view.bankedDays, 0, 'the day the grace covers is not banked as well');

  const result = claimDaily(charId, NOW);
  assert.equal(result.view.streak, 6, 'the grace pauses the run: it does not advance it');
  assert.equal(result.reward.gold, rewardForStreak(6).gold, 'exactly one rung: the grace is not a paid day');
  assert.equal(result.reward.xp, rewardForStreak(6).xp, 'one rung of experience, not two');
  assert.equal(result.view.graceUsedDay, dailyDay(NOW), 'the grace is recorded as spent today');
  assert.equal(result.view.bankedDays, 0, 'the reserve is empty after the claim');

  const next = claimDaily(charId, NOW + DAY_MS);
  assert.equal(next.view.streak, 7, 'the run moves again the day after a grace');
});

test('a day held by the grace is never also banked, whatever the stored reserve said', () => {
  const { charId } = seedCharacter(0);
  // A reserve left over from an earlier absence, and one missed day on a grace.
  seedDaily(charId, { daysAgo: 2, streak: 3, banked: 2 });
  const view = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.graceAvailable, true);
  assert.equal(view.bankedDays, 0, 'the grace day clears the reserve instead of adding to it');
  assert.equal(view.banked, null);

  const result = claimDaily(charId, NOW);
  assert.equal(result.view.streak, 3, 'the run is preserved, not advanced');
  assert.equal(result.reward.gold, rewardForStreak(3).gold, 'one rung paid, not three');
  assert.equal(
    one<{ banked: number }>('SELECT banked FROM character_daily WHERE character_id = ?', charId)!.banked,
    0,
    'the stored reserve is empty',
  );
  const audits = all<{ detail_json: string }>(
    "SELECT detail_json FROM audit_log WHERE actor_char_id = ? AND event = 'daily.claim' ORDER BY id DESC LIMIT 1",
    charId,
  );
  assert.match(audits[0]!.detail_json, /"bankedDays":0/, 'the audit line agrees: no banked day was paid');
});

test('a grace spent inside the seven-day window is not given twice', () => {
  const { charId } = seedCharacter(0);
  // The grace was spent three days ago, so it has not come back yet.
  seedDaily(charId, { daysAgo: 2, streak: 4, graceUsedDaysAgo: 3 });
  const view = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.graceAvailable, false);
  assert.equal(view.streak, 0, 'without a grace or a freeze the run breaks');

  const result = claimDaily(charId, NOW);
  assert.equal(result.view.streak, 1);
  assert.equal(result.reward.gold, rewardForStreak(1).gold * 2, 'the banked day still pays');
  assert.equal(result.view.graceUsedDay, dailyDay(NOW) - 3, 'no second grace was recorded');
});

test('two missed days break the run when no freeze is held', () => {
  const { charId } = seedCharacter(0);
  claimDaily(charId, NOW);
  claimDaily(charId, NOW + DAY_MS);
  const afterGap = claimDaily(charId, NOW + 4 * DAY_MS);
  assert.equal(afterGap.view.streak, 1, 'two missed days break the streak');
  // Two days were missed, so two banked days pay on top of today.
  assert.equal(afterGap.reward.gold, rewardForStreak(1).gold * 3, 'the reserve still paid');
});

test('a seven-day run earns one freeze, and the cap holds two', () => {
  const { charId } = seedCharacter(0);
  seedDaily(charId, { daysAgo: 1, streak: 6 });
  const earned = claimDaily(charId, NOW);
  assert.equal(earned.view.streak, 7);
  assert.equal(earned.view.freezes, 1, 'seven days in a row earns a freeze');

  seedDaily(charId, { daysAgo: 1, streak: 13, freezes: 2 });
  const capped = claimDaily(charId, NOW);
  assert.equal(capped.view.streak, 14);
  assert.equal(capped.view.freezes, DAILY_FREEZE_CAP, 'no more than two freezes are held');
});

test('a freeze holds the run across a gap that would have reset it', () => {
  const { charId } = seedCharacter(0);
  seedDaily(charId, { daysAgo: 4, streak: 9, freezes: 2 });
  const view = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.streak, 9);
  assert.equal(view.freezes, 2);
  assert.equal(view.bankedDays, 3, 'three days bank at most');

  const result = claimDaily(charId, NOW);
  assert.equal(result.view.streak, 9, 'the freeze holds the run');
  assert.equal(result.view.freezes, 1, 'the freeze was spent');
  assert.equal(result.reward.gold, rewardForStreak(9).gold * 4, 'today plus three banked days');
});

test('the reserve banks three days at most and pays them at the rung in hand', () => {
  const { charId } = seedCharacter(0);
  seedDaily(charId, { daysAgo: 10, streak: 5, freezes: 1 });
  const view = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.bankedDays, DAILY_BANK_DAYS);

  const result = claimDaily(charId, NOW);
  assert.equal(result.reward.gold, rewardForStreak(5).gold * 4, 'no backfill past the cap');
  assert.equal(result.view.bankedDays, 0, 'the reserve empties on the claim');
  assert.equal(one<{ banked: number }>('SELECT banked FROM character_daily WHERE character_id = ?', charId)!.banked, 0);
});

test('a welcome bundle needs seven days away and pays three claims at the current rung', () => {
  const { charId } = seedCharacter(0);
  seedDaily(charId, { daysAgo: DAILY_WELCOME_AFTER_DAYS, streak: 0 });
  const view = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.ok(view.welcome, 'seven days away earns the summary');
  assert.equal(view.welcome!.daysAway, DAILY_WELCOME_AFTER_DAYS);
  assert.equal(view.welcome!.streakState, 'reset');
  assert.equal(view.welcome!.claimed, false);
  assert.equal(view.welcome!.bundle!.gold, rewardForStreak(1).gold * 3);
  assert.equal(dailySummary(loadCharacterOrThrow(charId), NOW).welcomeReady, true);

  const result = claimWelcomeBundle(charId, NOW);
  assert.equal(result.reward.gold, rewardForStreak(1).gold * 3);
  assert.equal(result.view.streak, 0, 'the bundle never moves the streak');
  assert.equal(result.view.welcome!.claimed, true);
  assert.equal(result.view.welcome!.bundle, null);

  assert.throws(
    () => claimWelcomeBundle(charId, NOW + 60_000),
    (err: unknown) => err instanceof HttpError && err.code === 'already_claimed',
    'the bundle pays once per return',
  );
  assert.equal(loadCharacterOrThrow(charId).gold, rewardForStreak(1).gold * 3, 'the second call paid nothing');
});

test('a welcome bundle is offered again after another seven days away', () => {
  const { charId } = seedCharacter(0);
  seedDaily(charId, { daysAgo: DAILY_WELCOME_AFTER_DAYS, streak: 0 });

  // First return: take the bundle and claim the day's reward, which is how a
  // normal return ends.
  claimWelcomeBundle(charId, NOW);
  claimDaily(charId, NOW);
  assert.equal(dailyFor(loadCharacterOrThrow(charId), NOW + 60_000).welcome, null, 'no welcome once the daily is claimed');

  // Second return, seven days later: the bundle is a fresh return, not spent forever.
  const later = NOW + DAILY_WELCOME_AFTER_DAYS * DAY_MS;
  const view = dailyFor(loadCharacterOrThrow(charId), later);
  assert.ok(view.welcome, 'another long absence earns the summary again');
  assert.equal(view.welcome!.claimed, false);
  assert.equal(view.welcome!.bundle!.gold, rewardForStreak(1).gold * 3);
  const second = claimWelcomeBundle(charId, later);
  assert.equal(second.reward.gold, rewardForStreak(1).gold * 3);
});

test('claiming the day before the welcome bundle closes the welcome offer', () => {
  const { charId } = seedCharacter(0);
  seedDaily(charId, { daysAgo: DAILY_WELCOME_AFTER_DAYS, streak: 0 });
  const before = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.ok(before.welcome?.bundle, 'the welcome bundle is waiting on return');

  const claimed = claimDaily(charId, NOW);
  assert.equal(claimed.view.welcome, null, 'claiming the day first closes the welcome offer');
  assert.equal(claimed.view.streak, 1, 'the daily claim starts the new run');
  assert.throws(
    () => claimWelcomeBundle(charId, NOW + 60_000),
    (err: unknown) => err instanceof HttpError && err.code === 'no_bundle',
    'the closed bundle can no longer be claimed',
  );
  const goldAfter = loadCharacterOrThrow(charId).gold;
  assert.equal(goldAfter, claimed.reward.gold, 'only the daily rung and banked days paid, not the bundle');

  const daily = readFileSync('web/src/panels/Daily.tsx', 'utf8');
  assert.match(daily, /ConfirmDialog/, 'claiming the day with a bundle waiting asks first');
  assert.match(daily, /closes\s+this return’s welcome offer/, 'the panel warns beside the claim');
  assert.match(daily, /Claim day without bundle/, 'the confirm names what is lost');
  assert.match(daily, /Claim the welcome bundle first to get both/, 'the confirm names the safe order');
});

test('a thirty-day absence pays three banked days and the welcome bundle and keeps claimed rewards', () => {
  const { charId } = seedCharacter(0);
  seedDaily(charId, { daysAgo: 31, streak: 12, freezes: 0, graceUsedDaysAgo: 30 });
  const view = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.streak, 0, 'with no grace or freeze, the old streak ends');
  assert.equal(view.freezes, 0);
  assert.equal(view.bankedDays, 3, 'three missed days bank at most');
  assert.equal(view.welcome?.daysAway, 31);
  assert.equal(view.welcome?.bundle?.gold, rewardForStreak(1).gold * 3, 'the welcome bundle pays three day-one rungs');
  assert.equal(view.welcome?.bundle?.xp, rewardForStreak(1).xp * 3);

  const welcome = claimWelcomeBundle(charId, NOW);
  const claimed = claimDaily(charId, NOW);
  assert.equal(welcome.reward.gold, 300);
  assert.equal(claimed.reward.gold, 400, 'today plus three banked days at day one');
  assert.equal(claimed.reward.xp, 200);
  assert.equal(loadCharacterOrThrow(charId).gold, 700, 'no past reward is taken away');
  assert.equal(claimed.view.streak, 1, 'the next claim is the first rung of a new run');

  const daily = readFileSync('web/src/panels/Daily.tsx', 'utf8');
  assert.match(daily, /starts the streak again at day one; rewards already claimed stay yours/);
  assert.match(daily, /holds\s+one longer gap of any length/);
  assert.match(daily, /Seven days or\s+more since your last claim also offers a welcome bundle/);
});

test('a return shorter than seven days offers no bundle', () => {
  const { charId } = seedCharacter(0);
  seedDaily(charId, { daysAgo: 3, streak: 2, freezes: 1 });
  assert.equal(dailyFor(loadCharacterOrThrow(charId), NOW).welcome, null);
  assert.throws(
    () => claimWelcomeBundle(charId, NOW),
    (err: unknown) => err instanceof HttpError && err.code === 'no_bundle',
  );
});

test('day seven pays the top rung and one cheapest unowned store cosmetic', () => {
  const { charId, userId } = seedCharacter(0);
  seedDaily(charId, { daysAgo: 1, streak: 6 });
  const before = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(before.today.cosmetic, true, 'day seven promises a cosmetic while one is left');
  assert.equal(before.next.cosmetic, true, 'and the day after repeats day seven');
  assert.equal(before.ladder.find((rung) => rung.day === 7)!.cosmetic, true);
  assert.equal(dailySummary(loadCharacterOrThrow(charId), NOW).cosmetic, true);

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
  seedDaily(charId, { daysAgo: 1, streak: 7 });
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

  seedDaily(charId, { daysAgo: 1, streak: 6 });
  const before = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(before.today.cosmetic, false, 'no cosmetic is promised when none is left');
  assert.equal(before.next.cosmetic, false, 'the next rung does not promise one either');
  assert.equal(before.ladder.find((rung) => rung.day === 7)!.cosmetic, false, 'the ladder icon is absent');
  assert.equal(before.cosmeticPreview, null);
  assert.equal(dailySummary(loadCharacterOrThrow(charId), NOW).cosmetic, false, 'the sheet badge does not promise one');

  const result = claimDaily(charId, NOW);
  assert.equal(result.reward.cosmetic, null);
  assert.equal(result.reward.gold, 600, 'the gold is still paid');
  assert.equal(result.view.today.cosmetic, false);
  assert.equal(ownedIds(userId).length, COSMETICS.filter((entry) => entry.source === 'store').length);

  const daily = readFileSync('web/src/panels/Daily.tsx', 'utf8');
  assert.match(daily, /owns every cosmetic[\s\S]*sold for gold, the cosmetic icon is absent/);
  assert.match(daily, /day seven pays gold and experience only/);
});

test('the reward follows the stored streak, not anything the caller says', () => {
  const { charId } = seedCharacter(0);
  seedDaily(charId, { daysAgo: 1, streak: 4 });
  const view = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.streak, 4);
  assert.equal(view.today.gold, 300, 'day five is what a four-day streak continues into');
  assert.equal(view.next.gold, 400);

  const result = claimDaily(charId, NOW);
  assert.equal(result.reward.gold, rewardForStreak(5).gold);
  assert.equal(result.view.today.gold, 300, 'after the claim the panel shows what was paid');
  assert.equal(result.view.next.gold, 400);
});

test('the state summary carries the badge and the streak rules without the ladder', () => {
  const { charId } = seedCharacter(0);
  const before = dailySummary(loadCharacterOrThrow(charId), NOW);
  assert.deepEqual(before, {
    canClaim: true,
    streak: 0,
    gold: 100,
    xp: 50,
    cosmetic: false,
    freezes: 0,
    graceAvailable: true,
    bankedDays: 0,
    welcomeReady: false,
  });
  claimDaily(charId, NOW);
  const after = dailySummary(loadCharacterOrThrow(charId), NOW);
  assert.equal(after.canClaim, false);
  assert.equal(after.streak, 1);
  assert.equal(after.graceAvailable, true);
});

test('the grace window is seven days, so the rule is readable from the exported constant', () => {
  assert.equal(DAILY_GRACE_WINDOW_DAYS, 7);
  const { charId } = seedCharacter(0);
  seedDaily(charId, { daysAgo: 2, streak: 3, graceUsedDaysAgo: DAILY_GRACE_WINDOW_DAYS });
  assert.equal(dailyFor(loadCharacterOrThrow(charId), NOW).graceAvailable, true, 'exactly seven days back is enough');
});

test('Seasoned unlocks the instant tier five is reached, with no pass view', () => {
  const { charId, userId } = seedCharacter(0);
  // Seven level-ups a day at 60 points each is 420, capped to 400 per UTC day.
  // Four days inside the season window reach tier five (1500 points).
  for (let day = 3; day >= 0; day -= 1) {
    for (let i = 0; i < 7; i += 1) {
      run(
        'INSERT INTO telemetry_event (at, name, char_ref, user_ref, props_json) VALUES (?, ?, ?, ?, ?)',
        NOW - day * DAY_MS + i * 1000,
        'level_up',
        charId,
        userId,
        '{}',
      );
    }
  }
  const before = all<{ achievement_id: string }>(
    'SELECT achievement_id FROM character_achievements WHERE character_id = ?',
    charId,
  ).map((row) => row.achievement_id);
  assert.equal(before.includes('seasoned'), false, 'nothing unlocked yet');

  // The event that earns it: any award call at this moment must see the points.
  const unlocks = awardFor(charId, [], NOW);
  assert.ok(
    unlocks.some((unlock) => unlock.id === 'seasoned'),
    'tier five unlocks Seasoned without opening the pass',
  );
  const after = all<{ achievement_id: string }>(
    'SELECT achievement_id FROM character_achievements WHERE character_id = ?',
    charId,
  ).map((row) => row.achievement_id);
  assert.ok(after.includes('seasoned'));
});
