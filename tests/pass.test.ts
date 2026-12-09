/**
 * Seasonal cosmetic pass: season math, the telemetry ledger and claim rules.
 *
 * These run against the throwaway database supplied by `scripts/test.mjs`. The
 * point is the accounting: a telemetry row is worth its weight once, only inside
 * the season window, and a claim needs the tier reached, happens once, and grants
 * the reward to the account with no gold moving.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { one, run } from '../server/db.ts';
import {
  PASS_POINTS,
  PASS_SEASON,
  PASS_TIERS,
  passSeasonDaysLeft,
  passSeasonId,
  passSeasonWindow,
  passTierFor,
} from '../server/content/pass.ts';
import { COSMETIC_BY_ID } from '../server/content/cosmetics.ts';
import { validateContent } from '../server/content/index.ts';
import { claimPassTier, passFor } from '../server/game/pass.ts';
import { cosmeticsFor, equipCosmetic } from '../server/game/cosmetics.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { HttpError } from '../server/errors.ts';

const NOW = Date.UTC(2026, 0, 10, 12);
const DAY = 86_400_000;
let seq = 0;

function seedCharacter(gold = 0, userId?: string): { userId: string; charId: string } {
  seq += 1;
  const user = userId ?? `u-pass-${seq}`;
  const charId = `c-pass-${seq}`;
  const name = `Pass Tester ${seq}`;
  if (!userId) {
    run(
      'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      user,
      name,
      name.toLowerCase(),
      'scrypt$test',
      NOW,
    );
  }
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
  return { userId: user, charId };
}

function event(userId: string, name: string, at: number, charId: string | null = null): void {
  run(
    'INSERT INTO telemetry_event (at, name, char_ref, user_ref, props_json) VALUES (?, ?, ?, ?, ?)',
    at,
    name,
    charId,
    userId,
    '{}',
  );
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof HttpError) return err.code;
    throw err;
  }
  return 'no_error';
}

test('seasons are fixed 28-day windows from the arena epoch', () => {
  assert.equal(passSeasonId(PASS_SEASON.epoch), 's1');
  assert.equal(passSeasonId(PASS_SEASON.epoch + 27 * DAY), 's1');
  assert.equal(passSeasonId(PASS_SEASON.epoch + 28 * DAY), 's2');
  const window = passSeasonWindow('s1');
  assert.equal(window.start, PASS_SEASON.epoch);
  assert.equal(window.end, PASS_SEASON.epoch + 28 * DAY);
  assert.equal(passSeasonDaysLeft('s1', window.start), 28);
  assert.equal(passSeasonDaysLeft('s1', window.end), 0);
});

test('tierForPoints returns the highest reached tier', () => {
  assert.equal(passTierFor(0), 0);
  assert.equal(passTierFor(99), 0);
  assert.equal(passTierFor(100), 1);
  assert.equal(passTierFor(249), 1);
  assert.equal(passTierFor(250), 2);
  assert.equal(passTierFor(2200), 6);
  assert.equal(passTierFor(99_999), 6);
});

test('the pass rewards are valid pass cosmetics', () => {
  assert.deepEqual(validateContent(), []);
  assert.equal(PASS_TIERS.length, 6);
  for (const tier of PASS_TIERS) {
    const cosmetic = COSMETIC_BY_ID.get(tier.cosmeticId);
    assert.ok(cosmetic, `${tier.cosmeticId} exists`);
    assert.equal(cosmetic!.source, 'pass');
    assert.equal(cosmetic!.price, 0);
  }
  assert.equal(PASS_POINTS.combat_victory, 15);
  assert.equal(PASS_POINTS.combat_defeat, undefined);
});

test('a fresh account starts at zero with the first tier next', () => {
  const { charId } = seedCharacter();
  const view = passFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.season.id, 's1');
  assert.equal(view.season.name, 'Season of the Ember Archive');
  assert.equal(view.points, 0);
  assert.deepEqual(view.cap, { limit: 400, usedToday: 0 });
  assert.equal(view.tier, 0);
  assert.deepEqual(view.next, { tier: 1, points: 100, remaining: 100 });
  assert.equal(
    view.tiers.every((tier) => !tier.reached && !tier.claimed),
    true,
  );
});

test('telemetry rows add weighted points once, only inside the season window', () => {
  const { userId, charId } = seedCharacter();
  const char = loadCharacterOrThrow(charId);
  const { start } = passSeasonWindow('s1');

  event(userId, 'combat_victory', NOW, charId); // 15
  event(userId, 'combat_victory', NOW, charId); // 15
  event(userId, 'quest_claimed', NOW, charId); // 30
  event(userId, 'level_up', NOW, charId); // 60
  event(userId, 'world_entered', NOW, charId); // 10
  event(userId, 'combat_defeat', NOW, charId); // 0
  event(userId, 'combat_victory', start - 1, charId); // previous season, ignored

  const view = passFor(char, NOW);
  assert.equal(view.points, 130);
  assert.equal(view.tier, 1);
  assert.equal(view.tiers[0]!.reached, true);
  assert.deepEqual(view.next, { tier: 2, points: 250, remaining: 120 });

  const again = passFor(char, NOW);
  assert.equal(again.points, 130, 'a second read counts nothing twice');
});

test('the daily cap stops points at 400 in one UTC day', () => {
  const { userId, charId } = seedCharacter();
  const char = loadCharacterOrThrow(charId);
  for (let i = 0; i < 30; i++) event(userId, 'combat_victory', NOW, charId); // 450 raw points
  const first = passFor(char, NOW);
  assert.equal(first.points, 400, 'the cap counts 400 of 450');
  assert.equal(first.cap.usedToday, 400);
  assert.equal(first.tier, 2, '400 points reaches tier 2');

  event(userId, 'combat_victory', NOW + 3_600_000, charId);
  assert.equal(passFor(char, NOW + 3_600_000).points, 400, 'no more points today');

  event(userId, 'combat_victory', NOW + DAY, charId);
  const next = passFor(char, NOW + DAY);
  assert.equal(next.points, 415, 'the next UTC day opens a fresh cap');
  assert.equal(next.cap.usedToday, 15);
});

test('points stay in the ledger after telemetry retention deletes the rows', () => {
  const { userId, charId } = seedCharacter();
  const char = loadCharacterOrThrow(charId);
  event(userId, 'level_up', NOW, charId);
  assert.equal(passFor(char, NOW).points, 60);

  run('DELETE FROM telemetry_event WHERE user_ref = ?', userId);
  assert.equal(passFor(char, NOW).points, 60);
});

test('a locked tier cannot be claimed', () => {
  const { charId } = seedCharacter();
  assert.equal(
    codeOf(() => claimPassTier(charId, 1, NOW)),
    'tier_locked',
  );
  assert.equal(
    codeOf(() => claimPassTier(charId, 99, NOW)),
    'no_tier',
  );
});

test('a reached tier is claimed once and grants the cosmetic for free', () => {
  const { userId, charId } = seedCharacter(5_000);
  const char = loadCharacterOrThrow(charId);
  const gold = char.gold;
  // 100 points: three claimed quests (90) and one new world (10).
  event(userId, 'quest_claimed', NOW, charId);
  event(userId, 'quest_claimed', NOW, charId);
  event(userId, 'quest_claimed', NOW, charId);
  event(userId, 'world_entered', NOW, charId);
  assert.equal(passFor(char, NOW).points, 100);

  const result = claimPassTier(charId, 1, NOW);
  assert.equal(result.message, 'Claimed Ember Initiate Garb.');
  const reward = COSMETIC_BY_ID.get('ember-initiate')!;
  const owned = one<{ price_paid: number }>(
    'SELECT price_paid FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?',
    userId,
    reward.id,
  );
  assert.equal(owned?.price_paid, 0);
  assert.equal(loadCharacterOrThrow(charId).gold, gold, 'no gold moves');

  const claimed = result.view.tiers.find((tier) => tier.tier === 1)!;
  assert.equal(claimed.claimed, true);
  assert.equal(
    codeOf(() => claimPassTier(charId, 1, NOW)),
    'already_claimed',
  );
  assert.equal(
    codeOf(() => claimPassTier(charId, 2, NOW)),
    'tier_locked',
  );

  const audited = one<{ detail_json: string }>(
    "SELECT detail_json FROM audit_log WHERE actor_char_id = ? AND event = 'pass.claim'",
    charId,
  );
  assert.ok(audited);
  assert.equal(JSON.parse(audited!.detail_json).cosmeticId, reward.id);

  assert.equal(cosmeticsFor(loadCharacterOrThrow(charId)).items.find((item) => item.id === reward.id)?.owned, true);
  equipCosmetic(charId, reward.id);
  assert.equal(cosmeticsFor(loadCharacterOrThrow(charId)).equipped.outfit, reward.id);
});

test('progress and claims are account-wide', () => {
  const first = seedCharacter();
  const second = seedCharacter(0, first.userId);
  event(first.userId, 'level_up', NOW, first.charId);
  event(first.userId, 'level_up', NOW, first.charId);
  event(first.userId, 'quest_claimed', NOW, first.charId); // 150 points

  assert.equal(passFor(loadCharacterOrThrow(first.charId), NOW).points, 150);
  const other = passFor(loadCharacterOrThrow(second.charId), NOW);
  assert.equal(other.points, 150, 'the second character sees the account total');
  assert.equal(other.tiers[0]!.reached, true);

  claimPassTier(first.charId, 1, NOW);
  const after = passFor(loadCharacterOrThrow(second.charId), NOW);
  assert.equal(after.tiers[0]!.claimed, true, 'the claim is visible on the account');
  assert.equal(
    codeOf(() => claimPassTier(second.charId, 1, NOW)),
    'already_claimed',
  );
});
