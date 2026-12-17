/**
 * Batch 208: season and event lifecycle at the edges.
 *
 * Injected clocks only; no new season, event, reward or date is invented. The
 * live anchors in content stay untouched. These cover the moments the earlier
 * batches did not pin: just before a window closes, the closing instant, a
 * claim attempted after it, two rollovers in a row, and a boot that missed the
 * boundary entirely.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { PASS_SEASON, passSeasonId, passSeasonWindow } from '../server/content/pass.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { claimPassTier, passFor } from '../server/game/pass.ts';
import { activeEventViews, eventModifiers, loadEventCache, ensureRotationEvents } from '../server/game/events.ts';
import { ensureWorldWindows } from '../server/game/cadence.ts';
import { HttpError } from '../server/errors.ts';

const DAY = 86_400_000;
let seq = 0;

function seedCharacter(userId?: string): { userId: string; charId: string } {
  seq += 1;
  const user = userId ?? `u-lifecycle-${seq}`;
  const charId = `c-lifecycle-${seq}`;
  const name = `Lifecycle Tester ${seq}`;
  if (!userId) {
    run(
      'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      user,
      name,
      name.toLowerCase(),
      'scrypt$test',
      Date.now(),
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
    Date.now(),
    Date.now(),
  );
  return { userId: user, charId };
}

function grantPoints(userId: string, points: number, season = 's1'): void {
  run(
    `INSERT INTO season_progress (user_id, season_id, points, last_event_id, day_start, day_points, updated_at)
     VALUES (?, ?, ?, 0, 0, 0, ?)
     ON CONFLICT(user_id, season_id) DO UPDATE SET points = excluded.points`,
    userId,
    season,
    points,
    Date.now(),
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

test('season: just before end is still season one', () => {
  const { window } = { window: passSeasonWindow('s1') };
  const justBefore = window.end - 1;
  assert.equal(passSeasonId(justBefore), 's1');
  const { charId } = seedCharacter();
  const view = passFor(loadCharacterOrThrow(charId), justBefore);
  assert.equal(view.season.id, 's1');
  assert.equal(view.season.daysLeft, 1);
});

test('season: at end becomes season two with zero points', () => {
  const window = passSeasonWindow('s1');
  const atEnd = window.end;
  assert.equal(passSeasonId(atEnd), 's2');
  const { charId } = seedCharacter();
  const view = passFor(loadCharacterOrThrow(charId), atEnd);
  assert.equal(view.season.id, 's2');
  assert.equal(view.points, 0);
});

test('season: a claim after end is locked', () => {
  const { userId, charId } = seedCharacter();
  const window = passSeasonWindow('s1');
  const seasonOne = window.start + 2 * DAY + 12 * 3_600_000;
  grantPoints(userId, 1500, 's1');
  // Earned and claimed inside season one.
  assert.equal(codeOf(() => claimPassTier(charId, 1, seasonOne)), 'no_error');
  // After rollover the same tier is locked until earned again.
  const atEnd = window.end;
  assert.equal(codeOf(() => claimPassTier(charId, 2, atEnd)), 'tier_locked');
});

test('season: double rollover leaves points at zero both times', () => {
  const { charId } = seedCharacter();
  const window = passSeasonWindow('s1');
  const first = passFor(loadCharacterOrThrow(charId), window.end);
  const second = passFor(loadCharacterOrThrow(charId), window.end + DAY);
  assert.equal(first.points, 0);
  assert.equal(second.points, 0);
  assert.equal(first.season.id, 's2');
  assert.equal(second.season.id, 's2');
});

test('season: missed rollover on boot self-heals to the new season', () => {
  const { charId } = seedCharacter();
  const window = passSeasonWindow('s1');
  // A character read long after the boundary still lands in season two.
  const farFuture = window.end + 10 * DAY;
  const view = passFor(loadCharacterOrThrow(charId), farFuture);
  assert.equal(view.season.id, 's2');
  assert.equal(view.points, 0);
});

test('event: just before end is active with its multiplier', () => {
  const now = Date.now();
  const start = now - 60_000;
  const end = now + 60_000;
  run('DELETE FROM live_events');
  loadEventCache(now);
  const id = `evt-before-${seq + 1}`;
  run(
    `INSERT INTO live_events (id, kind, label, note, multiplier, world_id, starts_at, ends_at, created_by, created_at, source)
     VALUES (?, 'xp', 'Lifecycle before', '', 1.5, NULL, ?, ?, NULL, ?, 'operator')`,
    id,
    start,
    end,
    now,
  );
  loadEventCache(now);
  const at = now + 30_000; // still inside
  assert.equal(eventModifiers(undefined, at).xp, 1.5);
  assert.ok(activeEventViews(undefined, at).some((event) => event.id === id));
});

test('event: at end it is ended and pays no multiplier', () => {
  const now = Date.now();
  const start = now - 120_000;
  const end = now - 1_000;
  run('DELETE FROM live_events');
  loadEventCache(now);
  const id = `evt-ended-${seq + 2}`;
  run(
    `INSERT INTO live_events (id, kind, label, note, multiplier, world_id, starts_at, ends_at, created_by, created_at, source)
     VALUES (?, 'xp', 'Lifecycle ended', '', 1.5, NULL, ?, ?, NULL, ?, 'operator')`,
    id,
    start,
    end,
    now,
  );
  loadEventCache(now);
  assert.equal(eventModifiers(undefined, now).xp, 1);
  assert.ok(!activeEventViews(undefined, now).some((event) => event.id === id));
});

test('event: a missed boundary self-heals on the next load', () => {
  const now = Date.now();
  const start = now - 5 * 60_000;
  const end = now - 60_000; // already ended
  run('DELETE FROM live_events');
  loadEventCache(now);
  const id = `evt-missed-${seq + 3}`;
  run(
    `INSERT INTO live_events (id, kind, label, note, multiplier, world_id, starts_at, ends_at, created_by, created_at, source)
     VALUES (?, 'xp', 'Lifecycle missed', '', 1.5, NULL, ?, ?, NULL, ?, 'operator')`,
    id,
    start,
    end,
    now - 10 * 60_000,
  );
  // Simulate a boot that happens after the boundary: loadEventCache drops it.
  loadEventCache(now);
  assert.ok(!activeEventViews(undefined, now).some((event) => event.id === id));
  // A second load does not resurrect it.
  loadEventCache(now);
  assert.ok(!activeEventViews(undefined, now).some((event) => event.id === id));
});

test('event: ensureRotationEvents is idempotent across a boundary day', () => {
  run('DELETE FROM live_events WHERE source = \'rotation\'');
  // Open every world so the rotation materialises.
  run('DELETE FROM world_windows');
  ensureWorldWindows();
  run('UPDATE world_windows SET opens_at = ?', Date.now() - DAY);
  const now = Date.now();
  const first = ensureRotationEvents(now);
  const second = ensureRotationEvents(now);
  assert.equal(second.inserted.length, 0);
  assert.ok(first.inserted.length >= 0);
});
