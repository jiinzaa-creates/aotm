/**
 * The world cadence: one new world every six weeks.
 *
 * A window is a date. Each world owns exactly one window, and windows run
 * `CADENCE_DAYS` apart from the epoch, which is the window of the newest world.
 * A world whose window has not arrived cannot be entered from another world;
 * players already inside keep playing.
 *
 * The calendar is content, so a new world is a content record and a window, not
 * a migration. Operator changes (open now, hold, reset) live in the database.
 */

/** Six weeks. Every window is this many days after the one before it. */
export const CADENCE_DAYS = 42;
export const CADENCE_DAY_MS = 24 * 60 * 60 * 1000;
export const CADENCE_MS = CADENCE_DAYS * CADENCE_DAY_MS;

/** Window 0, the anchor of the grid. Older worlds count backwards, newer ones forwards. */
export const CADENCE_EPOCH = '2026-11-11T00:00:00.000Z';
export const CADENCE_EPOCH_MS = Date.parse(CADENCE_EPOCH);

export interface WorldWindowDef {
  worldId: string;
  /** Window number. Consecutive, one per world, negative for older worlds. */
  window: number;
  /** One line the calendar shows beside this world. */
  headline: string;
}

export const WORLD_WINDOWS: WorldWindowDef[] = [
  { worldId: 'crossroads', window: -10, headline: 'The plaza that was never built.' },
  { worldId: 'verdant-frontier', window: -9, headline: 'Hedge country, patient for six hundred years.' },
  { worldId: 'ashen-crown', window: -8, headline: 'A court that burned and kept ruling.' },
  { worldId: 'chakra-vale', window: -7, headline: 'Seven gates, one breath.' },
  { worldId: 'aegis-metro', window: -6, headline: 'A city that never stopped signing.' },
  { worldId: 'ironhold-reach', window: -5, headline: 'The forge that outlived its makers.' },
  { worldId: 'ninefold-peaks', window: -4, headline: 'Nine mountains, nine answers.' },
  { worldId: 'lantern-court', window: -3, headline: 'Law kept by lamplight.' },
  { worldId: 'hollow-moon', window: -2, headline: 'A tide that runs the wrong way.' },
  { worldId: 'null-expanse', window: -1, headline: 'A map with nothing drawn on it.' },
  { worldId: 'throne-eternity', window: 0, headline: 'The last door, and the first king.' },
  { worldId: 'glass-coast', window: 1, headline: 'A shore that remembers the light.' },
  { worldId: 'bell-orchard', window: 2, headline: 'An orchard that rings when it is hungry.' },
];

export const WINDOW_BY_WORLD = new Map(WORLD_WINDOWS.map((entry) => [entry.worldId, entry]));

/** The moment a window opens. */
export function windowOpensAt(window: number): number {
  return CADENCE_EPOCH_MS + window * CADENCE_MS;
}

/** The first window after `now`, on the six-week grid. */
export function nextWindowAt(now: number): number {
  const steps = Math.floor((now - CADENCE_EPOCH_MS) / CADENCE_MS) + 1;
  return windowOpensAt(steps);
}

/** A short UTC date, for messages and the calendar: `23 Dec 2026`. */
export function formatCadenceDay(at: number): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const date = new Date(at);
  return `${date.getUTCDate()} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}
