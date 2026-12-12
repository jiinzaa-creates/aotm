/**
 * The world rotation: a published schedule of small, one-day events.
 *
 * Every UTC day has exactly one world-scoped event. Saturday and Sunday also
 * carry one global event. The board is pure arithmetic on the UTC day number, so
 * every server, every restart and every player sees the same two or three rows.
 * There is no random source, no reroll and no per-player choice.
 *
 * Labels do not repeat inside a fortnight: the fourteen world entries are walked
 * with a stride that is coprime to fourteen, and the four global entries are
 * spent two per weekend, so two weekends never share a label.
 *
 * A world that the cadence still holds closed is skipped by walking the same
 * fixed order to the next open world. The result stays deterministic for the
 * same day and the same open set. If no world is open, the world slot is absent
 * and only a weekend global can appear; no error is raised.
 */
import { WORLD_BY_ID } from './worlds.ts';

export const ROTATION_DAY_MS = 86_400_000;
/** Same UTC day epoch as the daily reward, the faction war and the bounty board. */
export const ROTATION_DAY_ANCHOR = Date.UTC(2026, 0, 1);
/** Monday 2026-01-05: the weekly anchor used by the rest of the game. */
export const ROTATION_WEEK_ANCHOR = Date.UTC(2026, 0, 5);
export const ROTATION_WORLD_MULTIPLIER = 1.25;
export const ROTATION_GLOBAL_MULTIPLIER = 1.5;
/** The stride through the fourteen world entries. Coprime with 14. */
export const ROTATION_WORLD_STRIDE = 5;

export type RotationScope = 'world' | 'global';
export type RotationKind = 'xp' | 'gold' | 'drops' | 'war' | 'quest';

export interface RotationDef {
  key: string;
  kind: RotationKind;
  label: string;
  note: string;
  multiplier: number;
  scope: RotationScope;
  /** Null for a global entry. */
  worldId: string | null;
}

export const ROTATION_WORLD_ENTRIES: RotationDef[] = [
  {
    key: 'crossroads-breath',
    kind: 'xp',
    label: 'The Crossroads Breathes',
    note: 'Every lesson on the road counts for a little more today.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'crossroads',
  },
  {
    key: 'verdant-give-take',
    kind: 'drops',
    label: 'Green Give and Take',
    note: 'The frontier is generous with what it grows and what it hides.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'verdant-frontier',
  },
  {
    key: 'ashen-debts',
    kind: 'war',
    label: 'Ash Pays Its Debts',
    note: 'Every wound struck in the Crown is counted twice by the war.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'ashen-crown',
  },
  {
    key: 'vale-coin',
    kind: 'gold',
    label: 'Vale Coin, Loosened',
    note: 'Purses in the Vale open a little wider for honest work.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'chakra-vale',
  },
  {
    key: 'metro-answers',
    kind: 'quest',
    label: 'The Metro Answers',
    note: 'The city pays more for a promise kept before the lights change.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'aegis-metro',
  },
  {
    key: 'iron-lessons',
    kind: 'xp',
    label: 'Iron Lessons',
    note: 'The Reach teaches quickly, and today the teaching sticks.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'ironhold-reach',
  },
  {
    key: 'peaks-drop',
    kind: 'drops',
    label: 'What the Peaks Drop',
    note: 'The storm leaves more behind than usual on the nine stairs.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'ninefold-peaks',
  },
  {
    key: 'lantern-gold',
    kind: 'gold',
    label: 'Lantern Light on Gold',
    note: 'The Court weighs every coin twice, and pays what it weighs.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'lantern-court',
  },
  {
    key: 'moon-wounds',
    kind: 'war',
    label: 'The Moon Counts Wounds',
    note: 'Under the Hollow Moon, every blow for a faction is remembered.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'hollow-moon',
  },
  {
    key: 'null-question',
    kind: 'quest',
    label: 'A Question in the Null',
    note: 'The Expanse pays for answers it cannot keep.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'null-expanse',
  },
  {
    key: 'throne-remembers',
    kind: 'xp',
    label: 'The Throne Remembers',
    note: 'Eternity notices the small deeds too, for one day.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'throne-eternity',
  },
  {
    key: 'tide-returns',
    kind: 'drops',
    label: 'The Tide Gives Back',
    note: 'The Coast returns what it borrowed from the unsuspecting.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'glass-coast',
  },
  {
    key: 'orchard-pays',
    kind: 'gold',
    label: 'The Orchard Pays',
    note: 'The bells ring a price, and the price is higher today.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'bell-orchard',
  },
  {
    key: 'crossroads-cross-purpose',
    kind: 'quest',
    label: 'Crossroads, Cross Purposes',
    note: 'Two roads argue at the plaza, and both pay for a verdict.',
    multiplier: ROTATION_WORLD_MULTIPLIER,
    scope: 'world',
    worldId: 'crossroads',
  },
];

export const ROTATION_GLOBAL_ENTRIES: RotationDef[] = [
  {
    key: 'every-world-notice',
    kind: 'xp',
    label: 'Every World Takes Notice',
    note: 'The whole multiverse learns a little faster this weekend.',
    multiplier: ROTATION_GLOBAL_MULTIPLIER,
    scope: 'global',
    worldId: null,
  },
  {
    key: 'gold-wind',
    kind: 'gold',
    label: 'A Gold Wind Everywhere',
    note: 'Coins blow through every world at once, and settle in your purse.',
    multiplier: ROTATION_GLOBAL_MULTIPLIER,
    scope: 'global',
    worldId: null,
  },
  {
    key: 'sky-pockets',
    kind: 'drops',
    label: 'The Sky Opens Its Pockets',
    note: 'Every world finds more than it expected this weekend.',
    multiplier: ROTATION_GLOBAL_MULTIPLIER,
    scope: 'global',
    worldId: null,
  },
  {
    key: 'all-roads-battle',
    kind: 'war',
    label: 'All Roads Offer Battle',
    note: 'Every faction counts its weekend blows for more.',
    multiplier: ROTATION_GLOBAL_MULTIPLIER,
    scope: 'global',
    worldId: null,
  },
];

export const ROTATION_POOL: RotationDef[] = [...ROTATION_WORLD_ENTRIES, ...ROTATION_GLOBAL_ENTRIES];

export interface RotationSlot {
  key: string;
  slot: RotationScope;
  kind: RotationKind;
  label: string;
  note: string;
  multiplier: number;
  scope: RotationScope;
  worldId: string | null;
  /** The full UTC day this slot covers. */
  startsAt: number;
  endsAt: number;
}

export interface RotationDay {
  dayKey: number;
  startsAt: number;
  endsAt: number;
  slots: RotationSlot[];
}

export function rotationDayKey(now: number): number {
  return Math.floor((now - ROTATION_DAY_ANCHOR) / ROTATION_DAY_MS);
}

export function rotationDayStart(dayKey: number): number {
  return ROTATION_DAY_ANCHOR + dayKey * ROTATION_DAY_MS;
}

export function rotationDayLabel(dayKey: number): string {
  return new Date(rotationDayStart(dayKey)).toISOString().slice(0, 10);
}

function mod(value: number, size: number): number {
  return ((value % size) + size) % size;
}

/**
 * The published day. Pure: same day number and same open set give the same
 * slots, in the same order. `openWorldIds` absent means every world is open.
 */
export function rotationForDay(dayKey: number, openWorldIds?: ReadonlySet<string>): RotationDay {
  const startsAt = rotationDayStart(dayKey);
  const endsAt = startsAt + ROTATION_DAY_MS;
  const open = (worldId: string | null): boolean => !openWorldIds || (worldId !== null && openWorldIds.has(worldId));
  const slots: RotationSlot[] = [];

  const base = mod(dayKey * ROTATION_WORLD_STRIDE, ROTATION_WORLD_ENTRIES.length);
  for (let step = 0; step < ROTATION_WORLD_ENTRIES.length; step += 1) {
    const entry = ROTATION_WORLD_ENTRIES[mod(base + step * ROTATION_WORLD_STRIDE, ROTATION_WORLD_ENTRIES.length)]!;
    if (!open(entry.worldId)) continue;
    slots.push({
      key: entry.key,
      slot: 'world',
      kind: entry.kind,
      label: entry.label,
      note: entry.note,
      multiplier: entry.multiplier,
      scope: entry.scope,
      worldId: entry.worldId,
      startsAt,
      endsAt,
    });
    break;
  }

  const weekday = new Date(startsAt).getUTCDay();
  if (weekday === 6 || weekday === 0) {
    const weekend = Math.floor((startsAt - ROTATION_WEEK_ANCHOR) / (7 * ROTATION_DAY_MS));
    const index = mod(weekend * 2 + (weekday === 6 ? 0 : 1), ROTATION_GLOBAL_ENTRIES.length);
    const entry = ROTATION_GLOBAL_ENTRIES[index]!;
    slots.push({
      key: entry.key,
      slot: 'global',
      kind: entry.kind,
      label: entry.label,
      note: entry.note,
      multiplier: entry.multiplier,
      scope: entry.scope,
      worldId: null,
      startsAt,
      endsAt,
    });
  }

  return { dayKey, startsAt, endsAt, slots };
}

/** Boot checks: every label is unique, every world exists, no multiplier is heavy. */
export function rotationContentErrors(): string[] {
  const errors: string[] = [];
  const labels = new Set<string>();
  const keys = new Set<string>();
  for (const entry of ROTATION_POOL) {
    if (keys.has(entry.key)) errors.push(`Rotation key ${entry.key} is defined twice`);
    keys.add(entry.key);
    if (labels.has(entry.label)) errors.push(`Rotation label "${entry.label}" is reused`);
    labels.add(entry.label);
    if (entry.label.trim().length < 3 || entry.label.length > 60) {
      errors.push(`Rotation ${entry.key} needs a label of 3 to 60 characters`);
    }
    if (entry.note.length > 200) errors.push(`Rotation ${entry.key} has a note over 200 characters`);
    if (entry.scope === 'world') {
      if (!entry.worldId || !WORLD_BY_ID.has(entry.worldId)) {
        errors.push(`Rotation ${entry.key} names an unknown world`);
      }
      if (entry.multiplier !== ROTATION_WORLD_MULTIPLIER) {
        errors.push(`Rotation ${entry.key} must pay ×${ROTATION_WORLD_MULTIPLIER}`);
      }
    } else {
      if (entry.worldId !== null) errors.push(`Rotation ${entry.key} is global but names a world`);
      if (entry.multiplier !== ROTATION_GLOBAL_MULTIPLIER) {
        errors.push(`Rotation ${entry.key} must pay ×${ROTATION_GLOBAL_MULTIPLIER}`);
      }
    }
  }
  // Fourteen world entries and four global entries are the smallest pool that
  // keeps every label off the board for a full fortnight.
  if (ROTATION_WORLD_ENTRIES.length < 14) errors.push('Rotation needs at least 14 world entries');
  if (ROTATION_GLOBAL_ENTRIES.length < 4) errors.push('Rotation needs at least 4 global entries');
  const kinds = new Set(ROTATION_POOL.map((entry) => entry.kind));
  for (const kind of ['xp', 'gold', 'drops', 'war', 'quest'] as const) {
    if (!kinds.has(kind)) errors.push(`Rotation has no ${kind} entry`);
  }
  return errors;
}
