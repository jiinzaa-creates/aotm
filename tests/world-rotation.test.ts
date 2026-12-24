/**
 * The worlds take turns.
 *
 * The published board is pure arithmetic over the UTC day number: the same
 * three hundred and sixty-five days are walked here, with every world open, and
 * then again with a world closed. The materialiser is proved idempotent across
 * repeated boots, its dedupe index is proved to refuse a second row, an admin
 * ending a rotation event is proved final, and the single reward-channel cap is
 * proved at ×3. Real modules, a real database.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { all, one, run } from '../server/db.ts';
import { WORLDS } from '../server/content/worlds.ts';
import {
  ROTATION_GLOBAL_ENTRIES,
  ROTATION_POOL,
  ROTATION_WORLD_ENTRIES,
  rotationDayKey,
  rotationDayStart,
  rotationForDay,
  rotationContentErrors,
} from '../server/content/rotation.ts';
import { ensureWorldWindows } from '../server/game/cadence.ts';
import {
  EVENT_KINDS,
  EVENT_MULTIPLIER_CAP,
  activeEventViews,
  createEvent,
  endEvent,
  ensureRotationEvents,
  eventModifiers,
  loadEventCache,
  upcomingEventViews,
  type LiveEventRow,
} from '../server/game/events.ts';

const ALL_WORLDS = new Set(WORLDS.map((world) => world.id));
const DAY = 86_400_000;
const RUN = Math.random().toString(36).slice(2, 8);
const ADMIN_USER = `u-rotation-${RUN}`;
const ADMIN_CHAR = `c-rotation-${RUN}`;
const BASE_DAY = 120; // A Monday-adjacent window of a year; the weekday is asserted.

function openEveryWorld(): void {
  run('DELETE FROM world_windows');
  ensureWorldWindows();
  run('UPDATE world_windows SET opens_at = ?', Date.now() - DAY);
}

function rotationRows(): LiveEventRow[] {
  return all<LiveEventRow>("SELECT * FROM live_events WHERE source = 'rotation' ORDER BY starts_at, world_id");
}

test('the rotation content is valid, uses every kind and keeps labels unique', () => {
  assert.deepEqual(rotationContentErrors(), []);
  assert.equal(ROTATION_POOL.length, 18);
  assert.ok(ROTATION_WORLD_ENTRIES.length > ROTATION_GLOBAL_ENTRIES.length, 'world events are the majority');
  assert.equal(new Set(ROTATION_POOL.map((entry) => entry.label)).size, ROTATION_POOL.length);
  const kinds = new Set(ROTATION_POOL.map((entry) => entry.kind));
  assert.deepEqual([...kinds].sort(), ['drops', 'gold', 'quest', 'war', 'xp']);
  for (const entry of ROTATION_WORLD_ENTRIES) {
    assert.equal(entry.scope, 'world');
    assert.equal(entry.multiplier, 1.25);
    assert.ok(entry.worldId && ALL_WORLDS.has(entry.worldId));
  }
  for (const entry of ROTATION_GLOBAL_ENTRIES) {
    assert.equal(entry.scope, 'global');
    assert.equal(entry.multiplier, 1.5);
    assert.equal(entry.worldId, null);
  }
});

test('a year of days is deterministic, covers every world and never repeats a label in a fortnight', () => {
  const seenWorlds = new Set<string>();
  let previous: { worldId: string | null; kind: string } | null = null;
  const labelsByDay: string[][] = [];

  for (let dayKey = BASE_DAY; dayKey < BASE_DAY + 365; dayKey += 1) {
    const first = rotationForDay(dayKey, ALL_WORLDS);
    const second = rotationForDay(dayKey, ALL_WORLDS);
    assert.deepEqual(second, first, `day ${dayKey} is deterministic`);

    const start = rotationDayStart(dayKey);
    assert.equal(new Date(start).getUTCHours(), 0);
    assert.equal(first.startsAt, start);
    assert.equal(first.endsAt, start + DAY);

    const worldSlots = first.slots.filter((slot) => slot.slot === 'world');
    const globalSlots = first.slots.filter((slot) => slot.slot === 'global');
    assert.equal(worldSlots.length, 1, `day ${dayKey} has exactly one world event`);
    const worldSlot = worldSlots[0]!;
    assert.ok(worldSlot.worldId && ALL_WORLDS.has(worldSlot.worldId));
    assert.equal(worldSlot.scope, 'world');
    assert.equal(worldSlot.multiplier, 1.25);
    assert.ok(worldSlot.multiplier <= 1.5, 'the rotation never exceeds ×1.5');
    seenWorlds.add(worldSlot.worldId);

    const weekday = new Date(start).getUTCDay();
    const isWeekend = weekday === 0 || weekday === 6;
    assert.equal(globalSlots.length, isWeekend ? 1 : 0, `day ${dayKey} only has a global at the weekend`);
    for (const global of globalSlots) {
      assert.equal(global.scope, 'global');
      assert.equal(global.worldId, null);
      assert.equal(global.multiplier, 1.5);
      assert.ok(global.multiplier <= 1.5);
    }

    if (previous) {
      assert.ok(
        previous.worldId !== worldSlot.worldId || previous.kind !== worldSlot.kind,
        `day ${dayKey} does not repeat yesterday's world and kind`,
      );
    }
    previous = { worldId: worldSlot.worldId, kind: worldSlot.kind };
    labelsByDay.push(first.slots.map((slot) => slot.label));
  }

  assert.deepEqual([...seenWorlds].sort(), [...ALL_WORLDS].sort(), 'every world takes a turn');

  for (let start = 0; start + 14 <= labelsByDay.length; start += 1) {
    const labels = labelsByDay.slice(start, start + 14).flat();
    assert.equal(new Set(labels).size, labels.length, `a fortnight at day ${start} has no repeated label`);
  }
});

test('a closed world advances deterministically to the next open world', () => {
  // Find a day whose first choice is a real world, then close that world.
  const dayKey = BASE_DAY;
  const open = rotationForDay(dayKey, ALL_WORLDS);
  const closedWorld = open.slots.find((slot) => slot.slot === 'world')!.worldId!;
  const withoutWorld = new Set(ALL_WORLDS);
  withoutWorld.delete(closedWorld);

  const advanced = rotationForDay(dayKey, withoutWorld);
  const again = rotationForDay(dayKey, withoutWorld);
  assert.deepEqual(again, advanced);
  const worldSlot = advanced.slots.find((slot) => slot.slot === 'world');
  assert.ok(worldSlot, 'another open world takes the slot');
  assert.notEqual(worldSlot.worldId, closedWorld);
  assert.ok(worldSlot.worldId && withoutWorld.has(worldSlot.worldId));

  // No open worlds at all: the world slot is absent, a weekend global can stay,
  // and the call does not throw.
  const none = rotationForDay(dayKey, new Set());
  assert.equal(none.slots.filter((slot) => slot.slot === 'world').length, 0);
  const weekendDay = Array.from({ length: 7 }, (_, index) => BASE_DAY + index).find(
    (key) => new Date(rotationDayStart(key)).getUTCDay() === 6,
  )!;
  assert.equal(rotationForDay(weekendDay, new Set()).slots.length, 1);
});

test('ensure is idempotent across three boots, restart and a direct duplicate', () => {
  run('DELETE FROM live_events');
  openEveryWorld();
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    ADMIN_USER,
    ADMIN_USER,
    ADMIN_USER,
    'scrypt$test',
    Date.now(),
  );
  loadEventCache();

  const now = Date.now();
  const today = rotationDayKey(now);
  const expected = rotationForDay(today, ALL_WORLDS).slots.length + rotationForDay(today + 1, ALL_WORLDS).slots.length;

  const first = ensureRotationEvents(now);
  const firstRows = rotationRows();
  assert.equal(firstRows.length, expected);
  assert.equal(first.inserted.length, expected);
  assert.ok(firstRows.every((row) => row.dedupe_key?.startsWith('rotation:') && row.source === 'rotation'));

  const second = ensureRotationEvents(now);
  const third = ensureRotationEvents(now);
  assert.equal(second.inserted.length, 0);
  assert.equal(third.inserted.length, 0);
  assert.equal(rotationRows().length, expected, 'three boots leave one row per slot');
  assert.deepEqual(
    rotationRows().map((row) => row.id),
    firstRows.map((row) => row.id),
    'the same rows survive every boot',
  );

  // A simulated process restart reloads the cache and runs the sweep again.
  loadEventCache(now);
  ensureRotationEvents(now);
  assert.equal(rotationRows().length, expected);

  const row = firstRows[0]!;
  assert.throws(
    () =>
      run(
        `INSERT INTO live_events
           (id, kind, label, note, multiplier, world_id, starts_at, ends_at, created_at, source, dedupe_key)
         VALUES ('dup-rotation', 'xp', 'Duplicate', '', 1.25, NULL, 1, 2, 1, 'rotation', ?)`,
        row.dedupe_key,
      ),
    /UNIQUE|constraint/i,
    'the partial unique index refuses a second row for a day and slot',
  );
});

test('the upcoming payload is the published tomorrow, world-filtered and capped', () => {
  const now = Date.now();
  const today = rotationDayKey(now);
  const tomorrow = rotationForDay(today + 1, ALL_WORLDS);
  const worldId = rotationForDay(today, ALL_WORLDS).slots.find((slot) => slot.slot === 'world')!.worldId!;

  const upcoming = upcomingEventViews(worldId, now);
  const expected = tomorrow.slots.filter((slot) => slot.worldId === null || slot.worldId === worldId);
  assert.equal(upcoming.length, expected.length);
  for (const slot of expected) {
    const view = upcoming.find((candidate) => candidate.label === slot.label);
    assert.ok(view, `${slot.label} is in the payload`);
    assert.equal(view!.startsAt, rotationDayStart(today + 1));
    assert.equal(view!.multiplier, slot.multiplier);
    assert.ok(view!.multiplier <= 1.5);
  }
  assert.ok(upcoming.every((event) => event.startsAt > now && event.startsAt <= now + 48 * 3_600_000));
});

test('the reward channel is capped at ×3, and the rotation alone never reaches it', () => {
  run("DELETE FROM live_events WHERE source = 'operator'");
  loadEventCache();
  const now = Date.now();

  const first = createEvent(
    { kind: 'gold', label: 'Stack one', multiplier: 2, durationMinutes: 60 },
    ADMIN_CHAR,
    ADMIN_USER,
  );
  const second = createEvent(
    { kind: 'gold', label: 'Stack two', multiplier: 2, durationMinutes: 60 },
    ADMIN_CHAR,
    ADMIN_USER,
  );
  assert.equal(first.source, 'operator');
  assert.equal(second.source, 'operator');
  const at = Date.now();
  assert.equal(eventModifiers(undefined, at).gold, EVENT_MULTIPLIER_CAP);
  assert.equal(eventModifiers(undefined, at).gold, 3);

  const rotation = rotationForDay(rotationDayKey(now), ALL_WORLDS);
  for (const slot of rotation.slots) {
    assert.ok(slot.multiplier <= 1.5);
    assert.ok(slot.multiplier < EVENT_MULTIPLIER_CAP);
  }

  endEvent(first.id, ADMIN_CHAR, ADMIN_USER);
  endEvent(second.id, ADMIN_CHAR, ADMIN_USER);
});

test('a materialised world event moves rewards in that world only', () => {
  // Remove weekend globals so the comparison is about the world slot alone.
  run("UPDATE live_events SET ended_at = ? WHERE source = 'rotation' AND world_id IS NULL", Date.now());
  loadEventCache();
  const now = Date.now();
  const today = rotationDayKey(now);
  const slot = rotationForDay(today, ALL_WORLDS).slots.find((candidate) => candidate.slot === 'world')!;
  const worldId = slot.worldId!;
  const other = [...ALL_WORLDS].find((candidate) => candidate !== worldId)!;

  const inWorld = eventModifiers(worldId, now);
  assert.equal(inWorld[slot.kind], 1.25, 'the open world pays the world multiplier');
  const elsewhere = eventModifiers(other, now);
  assert.equal(elsewhere[slot.kind], 1, 'another world does not pay it');
});

test('an ended rotation event stays ended and is not resurrected', () => {
  const now = Date.now();
  const today = rotationDayKey(now);
  const row = one<LiveEventRow>(
    "SELECT * FROM live_events WHERE source = 'rotation' AND starts_at = ? AND world_id IS NOT NULL",
    rotationDayStart(today),
  )!;
  assert.ok(row, "today's world event exists");

  endEvent(row.id, ADMIN_CHAR, ADMIN_USER);
  const ended = one<LiveEventRow>('SELECT * FROM live_events WHERE id = ?', row.id)!;
  assert.ok(ended.ended_at);
  assert.equal(ended.ended_by, ADMIN_USER);
  assert.ok(!activeEventViews(ended.world_id!, now).some((event) => event.id === ended.id));

  const afterEnsure = ensureRotationEvents(now);
  assert.equal(afterEnsure.inserted.length, 0);
  const still = one<LiveEventRow>('SELECT * FROM live_events WHERE id = ?', row.id)!;
  assert.equal(still.ended_at, ended.ended_at, 'the end stamp is unchanged');
  assert.equal(
    rotationRows().filter((candidate) => candidate.dedupe_key === ended.dedupe_key).length,
    1,
    'no second row is created for the ended slot',
  );
});

test('the event strips print the server kind label, never a raw kind id', () => {
  const upcoming = upcomingEventViews(undefined, Date.now());
  assert.ok(upcoming.length > 0, 'there is a tomorrow event to label');
  for (const view of upcoming) {
    const info = EVENT_KINDS.find((entry) => entry.kind === view.kind);
    assert.ok(info, `known kind ${view.kind}`);
    assert.equal(view.kindLabel, info.label, 'upcoming kind label matches the server table');
  }
  for (const view of activeEventViews(undefined, Date.now())) {
    const info = EVENT_KINDS.find((entry) => entry.kind === view.kind);
    assert.ok(info);
    assert.equal(view.kindLabel, info.label, 'live kind label matches the server table');
  }
  const shell = readFileSync(new URL('../web/src/screens/GameShell.tsx', import.meta.url), 'utf8');
  assert.ok(shell.includes('×{event.multiplier} {event.kindLabel}'), 'tomorrow shows the kind label');
  assert.ok(shell.includes('{event.worldName ?? \'all worlds\'} · {event.kindLabel}'), 'live pill shows the kind label');
  assert.ok(!shell.includes('×{event.multiplier} {event.kind}'), 'tomorrow never prints a raw kind id');
  const social = readFileSync(new URL('../web/src/panels/Social.tsx', import.meta.url), 'utf8');
  assert.ok(social.includes("line.channel === 'system'"), 'session ledger reads the system feed');
});

test('reading tomorrow events does not hide live events that end before the horizon', () => {
  const now = Date.now();
  const at = new Date(now);
  const nextDay = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1);
  const id = `evt-live-${RUN}`;
  run(
    `INSERT INTO live_events (id, kind, label, note, multiplier, world_id, starts_at, ends_at, created_by, created_at, source)
     VALUES (?, 'war', 'Keep Live QA', '', 1.25, NULL, ?, ?, ?, ?, 'operator')`,
    id,
    now - 1000,
    nextDay,
    ADMIN_USER,
    now,
  );
  loadEventCache();
  assert.ok(
    activeEventViews(undefined, now).some((event) => event.id === id),
    'the event is live before the tomorrow read',
  );
  upcomingEventViews(undefined, nextDay, DAY);
  assert.ok(
    activeEventViews(undefined, now).some((event) => event.id === id),
    'the live event remains after reading tomorrow',
  );
});

after(() => {
  run("DELETE FROM live_events WHERE source = 'rotation' OR created_by = ?", ADMIN_USER);
  loadEventCache();
  run('DELETE FROM users WHERE id = ?', ADMIN_USER);
  run('DELETE FROM world_windows');
  ensureWorldWindows();
});
