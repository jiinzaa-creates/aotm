/**
 * Autonomous world events: the rotation returns, and missing one costs nothing.
 * Batch 863.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one } from '../server/db.ts';
import { WORLDS } from '../server/content/worlds.ts';
import {
  rotationDayKey,
  rotationDayStart,
  rotationForDay,
} from '../server/content/rotation.ts';
import {
  activeEventViews,
  ensureRotationEvents,
  eventModifiers,
  loadEventCache,
  upcomingEventViews,
} from '../server/game/events.ts';

const ALL = new Set(WORLDS.map((world) => world.id));
const DAY = 86_400_000;
const START = 140; // Arbitrary Monday-adjacent day.

function counts(): Record<string, number> {
  const tables = ['characters', 'inventory', 'quests', 'player_transactions', 'abilities', 'encounters'];
  const out: Record<string, number> = {};
  for (const table of tables) {
    out[table] = one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)?.n ?? 0;
  }
  return out;
}

test('every world and weekend event returns within one rotation cycle', () => {
  const seen = new Map<string, number[]>();
  for (let day = START; day < START + 28; day += 1) {
    for (const slot of rotationForDay(day, ALL).slots) {
      const days = seen.get(slot.key) ?? [];
      days.push(day);
      seen.set(slot.key, days);
    }
  }
  for (const entry of [...rotationForDay(START, ALL).slots]) {
    const days = seen.get(entry.key);
    assert.ok(days && days.length >= 2, `${entry.key} returns inside 28 days`);
    const gap = days[1]! - days[0]!;
    assert.ok(gap <= 14, `${entry.key} returns within 14 days, got ${gap}`);
  }
});

test('a missed event has no penalty and writes no character state', () => {
  const now = rotationDayStart(rotationDayKey(Date.now()));
  const future = now + 2 * DAY;
  const before = counts();
  ensureRotationEvents(now);
  loadEventCache(now);
  activeEventViews(undefined, now);
  upcomingEventViews(undefined, now);
  eventModifiers(undefined, now);
  ensureRotationEvents(future);
  const after = counts();
  assert.deepEqual(after, before, 'reading or scheduling events writes no player state');
});

test('the rotation alone applies its displayed value and leaves other channels alone', () => {
  const now = rotationDayStart(rotationDayKey(Date.now()));
  ensureRotationEvents(now);
  loadEventCache(now);
  const day = rotationForDay(rotationDayKey(now), ALL);
  const worldSlot = day.slots.find((slot) => slot.slot === 'world')!;
  const modifiers = eventModifiers(worldSlot.worldId!, now);
  const rows = all<{ kind: string; multiplier: number }>(
    'SELECT kind, multiplier FROM live_events WHERE ended_at IS NULL AND starts_at <= ? AND ends_at > ? AND (world_id IS NULL OR world_id = ?)',
    now,
    now,
    worldSlot.worldId,
  );
  const expected = new Map<string, number>();
  for (const row of rows) expected.set(row.kind, (expected.get(row.kind) ?? 1) * row.multiplier);
  for (const kind of ['xp', 'gold', 'drops', 'war', 'quest'] as const) {
    const value = Math.min(3, Math.round((expected.get(kind) ?? 1) * 100) / 100);
    assert.equal(modifiers[kind], value, `${kind} applied equals the product of displayed rows`);
    if (!rows.some((row) => row.kind === kind)) assert.equal(modifiers[kind], 1, `${kind} is untouched`);
  }
});
