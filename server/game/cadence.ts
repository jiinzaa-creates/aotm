/**
 * The world cadence.
 *
 * Every world has one window. A window in the future keeps the world closed to
 * travel from another world; a window in the past leaves it open. Content owns
 * the schedule (`scheduled_at`), an operator can open a world early or hold it
 * (`opens_at`), and a reset puts the world back on the schedule.
 *
 * `ensureWorldWindows()` seeds one row per world and follows content changes, so
 * a deploy that moves a window moves the calendar without a migration.
 */
import { all, audit, one, run } from '../db.ts';
import {
  CADENCE_DAYS,
  CADENCE_DAY_MS,
  CADENCE_EPOCH,
  WINDOW_BY_WORLD,
  WORLD_WINDOWS,
  formatCadenceDay,
  nextWindowAt,
  windowOpensAt,
} from '../content/cadence.ts';
import { WORLD_BY_ID } from '../content/worlds.ts';
import { HttpError } from '../http.ts';

export interface WorldWindowRow {
  world_id: string;
  opens_at: number;
  scheduled_at: number;
  changed_at: number;
  changed_by: string | null;
  reason: string;
}

export interface WorldWindowView {
  worldId: string;
  worldName: string;
  tier: number;
  headline: string;
  opensAt: number;
  opensOn: string;
  scheduledAt: number;
  scheduledOn: string;
  open: boolean;
  daysLeft: number;
  /** False once an operator has moved the window. */
  onSchedule: boolean;
  reason: string;
}

export interface CadenceView {
  days: number;
  epoch: string;
  now: number;
  cadence: {
    nextWindowAt: number;
    nextWindowOn: string;
    daysToNextWindow: number;
  };
  open: number;
  total: number;
  nextRelease: {
    worldId: string;
    worldName: string;
    opensAt: number;
    opensOn: string;
    daysLeft: number;
  } | null;
  windows: WorldWindowView[];
}

function daysUntil(at: number, now: number): number {
  return Math.max(0, Math.ceil((at - now) / CADENCE_DAY_MS));
}

/**
 * Seeds a row for every world and follows a changed content schedule. An
 * operator change is kept: only a world that is still on its schedule moves
 * when content moves the window.
 */
export function ensureWorldWindows(): void {
  for (const def of WORLD_WINDOWS) {
    const scheduled = windowOpensAt(def.window);
    const row = one<WorldWindowRow>('SELECT * FROM world_windows WHERE world_id = ?', def.worldId);
    if (!row) {
      run(
        `INSERT INTO world_windows (world_id, opens_at, scheduled_at, changed_at, changed_by, reason)
         VALUES (?, ?, ?, 0, NULL, '')`,
        def.worldId,
        scheduled,
        scheduled,
      );
      continue;
    }
    if (row.scheduled_at !== scheduled) {
      run(
        'UPDATE world_windows SET scheduled_at = ?, opens_at = ? WHERE world_id = ?',
        scheduled,
        row.changed_at > 0 ? row.opens_at : scheduled,
        def.worldId,
      );
    }
  }
}

function windowRow(worldId: string): WorldWindowRow | undefined {
  ensureWorldWindows();
  return one<WorldWindowRow>('SELECT * FROM world_windows WHERE world_id = ?', worldId);
}

function rowOrThrow(worldId: string): WorldWindowRow {
  const row = windowRow(worldId);
  if (!row) throw new HttpError(404, 'That world has no window.', 'bad_world');
  return row;
}

/** True when the world has no window or its window has arrived. */
export function worldIsOpen(worldId: string, now = Date.now()): boolean {
  const row = windowRow(worldId);
  return !row || row.opens_at <= now;
}

/** Refuses entry to a world whose window has not arrived. */
export function assertWorldOpen(worldId: string, now = Date.now()): void {
  const row = windowRow(worldId);
  if (!row || row.opens_at <= now) return;
  const days = Math.max(1, daysUntil(row.opens_at, now));
  const name = WORLD_BY_ID.get(worldId)?.name ?? 'This world';
  throw new HttpError(
    403,
    `${name} is closed until ${formatCadenceDay(row.opens_at)} — ${days} day${days === 1 ? '' : 's'} to wait.`,
    'world_closed',
  );
}

function toView(row: WorldWindowRow, now: number): WorldWindowView {
  const world = WORLD_BY_ID.get(row.world_id);
  const def = WINDOW_BY_WORLD.get(row.world_id);
  const changed = row.changed_at > 0;
  return {
    worldId: row.world_id,
    worldName: world?.name ?? row.world_id,
    tier: world?.tier ?? 0,
    headline: def?.headline ?? '',
    opensAt: row.opens_at,
    opensOn: formatCadenceDay(row.opens_at),
    scheduledAt: row.scheduled_at,
    scheduledOn: formatCadenceDay(row.scheduled_at),
    open: row.opens_at <= now,
    daysLeft: daysUntil(row.opens_at, now),
    onSchedule: !changed,
    reason: row.reason,
  };
}

/** The calendar: every window, the open worlds and the next one. */
export function cadenceView(now = Date.now()): CadenceView {
  ensureWorldWindows();
  // Newest window first, so the next release is the first row a player reads.
  const rows = all<WorldWindowRow>('SELECT * FROM world_windows ORDER BY opens_at DESC');
  const windows = rows.map((row) => toView(row, now));
  const upcoming = windows.filter((entry) => !entry.open).sort((a, b) => a.opensAt - b.opensAt)[0] ?? null;
  const next = nextWindowAt(now);
  return {
    days: CADENCE_DAYS,
    epoch: CADENCE_EPOCH,
    now,
    cadence: {
      nextWindowAt: next,
      nextWindowOn: formatCadenceDay(next),
      daysToNextWindow: daysUntil(next, now),
    },
    open: windows.filter((entry) => entry.open).length,
    total: windows.length,
    nextRelease: upcoming
      ? {
          worldId: upcoming.worldId,
          worldName: upcoming.worldName,
          opensAt: upcoming.opensAt,
          opensOn: upcoming.opensOn,
          daysLeft: upcoming.daysLeft,
        }
      : null,
    windows,
  };
}

/** Opens a world now, ahead of its window or out of a hold. */
export function openWorldNow(worldId: string, adminCharId: string, now = Date.now()): CadenceView {
  const row = rowOrThrow(worldId);
  run(
    'UPDATE world_windows SET opens_at = ?, changed_at = ?, changed_by = ?, reason = ? WHERE world_id = ?',
    now,
    now,
    adminCharId,
    'opened by an operator',
    worldId,
  );
  audit(adminCharId, 'world.open_early', { worldId, was: row.opens_at, now });
  return cadenceView(now);
}

/** Pushes a world window back by a number of hours. No ceiling: one hour or more. */
export function holdWorld(worldId: string, hours: number, adminCharId: string, now = Date.now()): CadenceView {
  if (!Number.isSafeInteger(hours) || hours < 1) {
    throw new HttpError(400, 'A hold is one whole hour or more.', 'bad_hold');
  }
  // opens_at is BIGINT milliseconds: a hold that cannot be stored as a safe
  // integer is refused here, not silently shortened.
  if (!Number.isSafeInteger(hours * 60 * 60 * 1000)) {
    throw new HttpError(400, 'That hold is too long to store.', 'bad_hold');
  }
  const row = rowOrThrow(worldId);
  const opensAt = Math.max(row.opens_at, now) + hours * 60 * 60 * 1000;
  run(
    'UPDATE world_windows SET opens_at = ?, changed_at = ?, changed_by = ?, reason = ? WHERE world_id = ?',
    opensAt,
    now,
    adminCharId,
    `held ${hours}h`,
    worldId,
  );
  audit(adminCharId, 'world.hold', { worldId, was: row.opens_at, opensAt, hours });
  return cadenceView(now);
}

/** Puts a world back on its content schedule. */
export function resetWorldWindow(worldId: string, adminCharId: string, now = Date.now()): CadenceView {
  const row = rowOrThrow(worldId);
  run(
    'UPDATE world_windows SET opens_at = scheduled_at, changed_at = 0, changed_by = NULL, reason = ? WHERE world_id = ?',
    '',
    worldId,
  );
  audit(adminCharId, 'world.window_reset', { worldId, was: row.opens_at, scheduled: row.scheduled_at });
  return cadenceView(now);
}
