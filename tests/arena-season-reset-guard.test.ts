import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { arenaView } from '../server/game/arena.ts';
import { ARENA_RATING, ARENA_SEASON, seasonIdFor } from '../server/content/arena.ts';

const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(): string {
  seq += 1;
  const user = `u-arena-reset-guard-${RUN}-${seq}`;
  const id = `c-arena-reset-guard-${RUN}-${seq}`;
  const name = `Arena Reset Guard ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    Date.now(),
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 40, 40, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    user,
    name,
    name.toLowerCase(),
    Date.now(),
    Date.now(),
  );
  return id;
}

test('arena soft reset uses the numerically previous season, not a lexicographically smaller one', () => {
  // Land in season 10 (index 10) so the previous season is s9 and a stale row
  // in s1 must not win a string comparison.
  const fakeNow = ARENA_SEASON.epoch + 9 * ARENA_SEASON.days * 86_400_000 + 1000;
  const currentSeason = seasonIdFor(fakeNow);
  assert.equal(currentSeason, 's10');

  const charId = seedCharacter();
  // A rating left in season 1 must never be used for the season-10 soft reset.
  run(
    `INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at)
     VALUES (?, 's1', 1000, 1000, 3, 1, 0, 4, ?)`,
    charId,
    fakeNow,
  );
  // The real previous season's rating.
  run(
    `INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at)
     VALUES (?, 's9', 2000, 2000, 3, 1, 0, 4, ?)`,
    charId,
    fakeNow,
  );

  const realNow = Date.now;
  Date.now = () => fakeNow;
  try {
    const view = arenaView(loadCharacterOrThrow(charId));
    const expected = Math.round(ARENA_RATING.start + (2000 - ARENA_RATING.start) * ARENA_SEASON.softResetFactor);
    assert.equal(view.rating, expected, 'soft reset must come from s9, not s1');
  } finally {
    Date.now = realNow;
  }
});
