import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { HttpError } from '../server/http.ts';
import { claimDaily, claimWelcomeBundle, dailyFor } from '../server/game/daily.ts';
import { DAILY_WELCOME_AFTER_DAYS } from '../server/game/daily.ts';

const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(): { userId: string; charId: string } {
  seq += 1;
  const userId = `u-wbg-${RUN}-${seq}`;
  const charId = `c-wbg-${RUN}-${seq}`;
  const name = `Wbg${RUN}${seq}`;
  run('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)', userId, name, name.toLowerCase(), 'scrypt$test', NOW);
  run(`INSERT INTO characters (id, user_id, name, name_lower, species, origin, background, alignment, attr_json, hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen) VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}', 100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`, charId, userId, name, name.toLowerCase(), NOW, NOW);
  return { userId, charId };
}

function seedDaily(charId: string, daysAgo: number): void {
  const today = Math.floor((NOW - Date.UTC(2026, 0, 1)) / 86_400_000);
  run(`INSERT INTO character_daily (character_id, last_day, streak, updated_at, grace_used_day, freezes, banked, welcome_bundle_day) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(character_id) DO UPDATE SET last_day=excluded.last_day, streak=excluded.streak, updated_at=excluded.updated_at, grace_used_day=excluded.grace_used_day, freezes=excluded.freezes, banked=excluded.banked, welcome_bundle_day=excluded.welcome_bundle_day`,
    charId, today - daysAgo, 0, NOW, -1, 0, 0, -1);
}

test('a bundle taken this return cannot be re-claimed before a daily claim lands', () => {
  const { charId } = seedCharacter();
  seedDaily(charId, DAILY_WELCOME_AFTER_DAYS);
  const before = dailyFor(loadCharacterOrThrow(charId), NOW);
  assert.ok(before.welcome?.bundle, 'bundle waits on return');
  claimWelcomeBundle(charId, NOW);
  // Fourteen days pass without a daily claim: still the same absence, so the
  // board must keep saying the bundle was taken and refuse a second pay.
  const later = NOW + 14 * 86_400_000;
  const view = dailyFor(loadCharacterOrThrow(charId), later);
  assert.ok(view.welcome, 'the long absence still reports');
  assert.equal(view.welcome!.claimed, true, 'the bundle stays taken');
  assert.equal(view.welcome!.bundle, null, 'no second bundle is offered');
  assert.throws(
    () => claimWelcomeBundle(charId, later),
    (err: unknown) => err instanceof HttpError && err.code === 'already_claimed',
    'the guard refuses a second pay',
  );
});

test('a bundle taken and then a daily claim opens a fresh bundle on the next return', () => {
  const { charId } = seedCharacter();
  seedDaily(charId, DAILY_WELCOME_AFTER_DAYS);
  claimWelcomeBundle(charId, NOW);
  claimDaily(charId, NOW);
  const later = NOW + DAILY_WELCOME_AFTER_DAYS * 86_400_000;
  const view = dailyFor(loadCharacterOrThrow(charId), later);
  assert.ok(view.welcome?.bundle, 'a new return offers a fresh bundle');
  const second = claimWelcomeBundle(charId, later);
  assert.ok(second.reward.gold > 0);
});