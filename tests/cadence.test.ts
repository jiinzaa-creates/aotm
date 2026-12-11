/**
 * The world cadence: one window per world, six weeks apart.
 *
 * The rules under test are the calendar (one window per world, consecutive
 * six-week steps), the closed world (no entry from another world before its
 * window, local travel still allowed), the operator actions (open now, hold,
 * reset) and the promise that a window changes no character stat.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import {
  CADENCE_DAYS,
  CADENCE_EPOCH_MS,
  CADENCE_MS,
  WORLD_WINDOWS,
  nextWindowAt,
  windowOpensAt,
} from '../server/content/cadence.ts';
import { validateContent } from '../server/content/index.ts';
import { LOCATION_BY_ID, WORLDS } from '../server/content/worlds.ts';
import {
  cadenceView,
  ensureWorldWindows,
  holdWorld,
  openWorldNow,
  resetWorldWindow,
  worldIsOpen,
} from '../server/game/cadence.ts';
import { travel } from '../server/game/world.ts';
import { derivedFor, loadCharacterOrThrow } from '../server/game/character.ts';
import { HttpError } from '../server/errors.ts';

// The clock is the real one: `travel()` reads `Date.now()` itself, so a fixed
// date would let a hold expire between the test's clock and the game's.
const NOW = Date.now();
const ADMIN = 'c-cadence-admin';
let seq = 0;

function seedCharacter(worldId: string, locationId: string): string {
  seq += 1;
  const userId = `u-cadence-${seq}`;
  const charId = `c-cadence-${seq}`;
  const name = `Cadence Tester ${seq}`;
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
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'street-orphan', 'neutral', '{}',
             100, 100, 100, ?, ?, 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    worldId,
    locationId,
    NOW,
    NOW,
  );
  return charId;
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

function resetAll(): void {
  run('DELETE FROM world_windows');
  ensureWorldWindows();
}

test('the calendar gives every world one window, six weeks apart', () => {
  assert.deepEqual(validateContent(), []);
  assert.equal(CADENCE_DAYS, 42);
  assert.equal(WORLD_WINDOWS.length, WORLDS.length, 'one window per world');
  assert.equal(new Set(WORLD_WINDOWS.map((entry) => entry.worldId)).size, WORLD_WINDOWS.length);

  const numbers = WORLD_WINDOWS.map((entry) => entry.window).sort((a, b) => a - b);
  for (let i = 1; i < numbers.length; i += 1) {
    assert.equal(numbers[i]! - numbers[i - 1]!, 1, 'windows are consecutive');
  }
  for (const entry of WORLD_WINDOWS) {
    assert.ok(entry.headline.length >= 1 && entry.headline.length <= 80, `${entry.worldId} has a headline`);
    assert.equal(windowOpensAt(entry.window + 1) - windowOpensAt(entry.window), CADENCE_MS);
  }
  assert.equal(windowOpensAt(0), CADENCE_EPOCH_MS, 'the newest world owns the epoch');
});

test('every shipped world opens on its own window, and the calendar names the next one', () => {
  resetAll();
  const now = Date.now();
  const glassAt = windowOpensAt(1);
  const bellsAt = windowOpensAt(2);
  assert.equal(bellsAt - glassAt, CADENCE_MS, 'The Bell Orchard is one six-week step after The Glass Coast');
  const waiting = now < glassAt;
  for (const entry of WORLD_WINDOWS) {
    assert.equal(
      worldIsOpen(entry.worldId, now),
      windowOpensAt(entry.window) <= now,
      `${entry.worldId} opens on its window`,
    );
  }
  const view = cadenceView(now);
  assert.equal(view.total, WORLDS.length);
  const closed = WORLD_WINDOWS.filter((entry) => windowOpensAt(entry.window) > now).sort((a, b) => a.window - b.window);
  assert.equal(view.open, WORLD_WINDOWS.length - closed.length);
  assert.equal(view.nextRelease?.worldId ?? null, closed[0]?.worldId ?? null, 'the calendar names the next release');
  const glass = view.windows.find((entry) => entry.worldId === 'glass-coast')!;
  const bells = view.windows.find((entry) => entry.worldId === 'bell-orchard')!;
  assert.equal(glass.opensAt, glassAt, 'The Glass Coast owns window 1');
  assert.equal(bells.opensAt, bellsAt, 'The Bell Orchard owns window 2');
  assert.equal(glass.scheduledAt, glassAt);
  assert.equal(bells.scheduledAt, bellsAt);
  if (waiting) {
    assert.equal(glass.open, false);
    assert.equal(bells.open, false);
    assert.equal(view.nextRelease?.worldId, 'glass-coast', 'the calendar names the waiting world');
    assert.ok(glass.daysLeft >= 1, 'the wait is at least a day');
  } else {
    assert.equal(glass.open, true);
    assert.equal(view.nextRelease?.worldId ?? null, now < bellsAt ? 'bell-orchard' : null);
  }
  const oneWeekBack = cadenceView(glassAt - 7 * 24 * 60 * 60 * 1000);
  assert.equal(oneWeekBack.nextRelease?.worldId, 'glass-coast', 'a week before its window the world waits');
  assert.equal(oneWeekBack.nextRelease?.daysLeft, 7);
  assert.equal(view.days, CADENCE_DAYS);
  assert.ok(view.cadence.nextWindowAt > now, 'the next window is ahead');
  assert.equal((view.cadence.nextWindowAt - CADENCE_EPOCH_MS) % CADENCE_MS, 0, 'the window sits on the grid');
  assert.equal(nextWindowAt(now), view.cadence.nextWindowAt);
  for (let i = 1; i < view.windows.length; i += 1) {
    assert.ok(view.windows[i]!.opensAt <= view.windows[i - 1]!.opensAt, 'the calendar is newest first');
  }
});

test('seeding is idempotent and keeps an operator change', () => {
  resetAll();
  ensureWorldWindows();
  ensureWorldWindows();
  const count = one<{ n: number }>('SELECT COUNT(*) AS n FROM world_windows')!.n;
  assert.equal(count, WORLDS.length);

  holdWorld('verdant-frontier', 24, ADMIN, NOW);
  const held = one<{ opens_at: number }>('SELECT opens_at FROM world_windows WHERE world_id = ?', 'verdant-frontier')!;
  ensureWorldWindows();
  const again = one<{ opens_at: number }>('SELECT opens_at FROM world_windows WHERE world_id = ?', 'verdant-frontier')!;
  assert.equal(again.opens_at, held.opens_at, 'a reseed does not undo a hold');
  resetAll();
});

test('a held world refuses entry but keeps local travel open', () => {
  resetAll();
  const charId = seedCharacter('crossroads', 'nexus-plaza');
  const before = derivedFor(loadCharacterOrThrow(charId));

  holdWorld('verdant-frontier', 48, ADMIN, NOW);
  const view = cadenceView(NOW);
  const verdant = view.windows.find((entry) => entry.worldId === 'verdant-frontier')!;
  assert.equal(verdant.open, false);
  assert.equal(verdant.onSchedule, false);
  assert.match(verdant.reason, /held 48h/);
  assert.equal(verdant.daysLeft, 2);
  assert.equal(view.nextRelease?.worldId, 'verdant-frontier');
  assert.equal(worldIsOpen('verdant-frontier', NOW), false);
  assert.equal(worldIsOpen('verdant-frontier', NOW + 49 * 60 * 60 * 1000), true, 'the hold ends');

  assert.equal(
    codeOf(() => travel(charId, 'hedgegate')),
    'world_closed',
  );
  try {
    travel(charId, 'hedgegate');
  } catch (err) {
    assert.match((err as Error).message, /Verdant Frontier is closed until/);
  }

  // A character already inside the world keeps moving inside it.
  run('UPDATE characters SET world_id = ?, location_id = ? WHERE id = ?', 'verdant-frontier', 'hedgegate', charId);
  const exit = LOCATION_BY_ID.get('hedgegate')!.exits[0]!;
  const local = travel(charId, exit);
  assert.equal(local.location.id, exit, 'local travel is not a world entry');

  const audit = one<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'world.hold'")!;
  assert.ok(audit.n >= 1, 'the hold is audited');

  resetWorldWindow('verdant-frontier', ADMIN, NOW);
  run('UPDATE characters SET world_id = ?, location_id = ? WHERE id = ?', 'crossroads', 'nexus-plaza', charId);
  const entered = travel(charId, 'hedgegate');
  assert.equal(entered.location.id, 'hedgegate', 'the reset window lets the world in');
  const after = derivedFor(loadCharacterOrThrow(charId));
  assert.equal(after.power, before.power, 'a window changes no stat');
  resetAll();
});

test('an operator can open a world now and put it back on the schedule', () => {
  resetAll();
  const charId = seedCharacter('crossroads', 'nexus-plaza');
  holdWorld('ninefold-peaks', 72, ADMIN, NOW);
  assert.equal(worldIsOpen('ninefold-peaks', NOW), false);

  const opened = openWorldNow('ninefold-peaks', ADMIN, NOW);
  const ninefold = opened.windows.find((entry) => entry.worldId === 'ninefold-peaks')!;
  assert.equal(ninefold.open, true);
  assert.equal(ninefold.onSchedule, false);
  assert.equal(worldIsOpen('ninefold-peaks', NOW), true);

  const row = one<{ changed_by: string; reason: string }>(
    'SELECT changed_by, reason FROM world_windows WHERE world_id = ?',
    'ninefold-peaks',
  )!;
  assert.equal(row.changed_by, ADMIN);
  assert.match(row.reason, /operator/);
  assert.ok(
    one<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'world.open_early'")!.n >= 1,
    'opening early is audited',
  );

  const reset = resetWorldWindow('ninefold-peaks', ADMIN, NOW);
  const back = reset.windows.find((entry) => entry.worldId === 'ninefold-peaks')!;
  assert.equal(back.onSchedule, true);
  assert.equal(back.reason, '');
  assert.equal(back.opensAt, back.scheduledAt);
  assert.ok(
    one<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'world.window_reset'")!.n >= 1,
    'the reset is audited',
  );
  assert.equal(charId.length > 0, true);
  resetAll();
});

test('the operator actions refuse a bad world and a bad hold', () => {
  resetAll();
  assert.equal(
    codeOf(() => openWorldNow('nowhere', ADMIN, NOW)),
    'bad_world',
  );
  assert.equal(
    codeOf(() => resetWorldWindow('nowhere', ADMIN, NOW)),
    'bad_world',
  );
  assert.equal(
    codeOf(() => holdWorld('verdant-frontier', 0, ADMIN, NOW)),
    'bad_hold',
  );
  // A hold has no ceiling any more: only whole hours from one up are accepted.
  const longHold = holdWorld('verdant-frontier', 5_000, ADMIN, NOW);
  assert.ok(longHold.windows.some((window) => window.worldId === 'verdant-frontier'));
  assert.equal(
    codeOf(() => holdWorld('verdant-frontier', 1.5, ADMIN, NOW)),
    'bad_hold',
  );
  assert.equal(worldIsOpen('nowhere', NOW), true, 'a world without a window is not blocked');
  const rows = all<{ world_id: string }>('SELECT world_id FROM world_windows');
  assert.equal(rows.length, WORLDS.length, 'a refused action writes nothing');
  resetAll();
});
