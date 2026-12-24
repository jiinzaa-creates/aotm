/**
 * Operator-run live events.
 *
 * A live event is a window with a multiplier over one reward channel: experience
 * from any source, gold from combat, or drop chance (and a little rarity luck).
 * Events are stored in `live_events` and can be scoped to one world, scheduled
 * ahead, and ended early. Nothing about an event is client-trusted: the reward
 * paths ask this module for the multiplier, and the multiplier comes from the
 * database.
 *
 * The active rows are cached in memory because every kill reads them and every
 * reward path is synchronous. The cache is loaded at boot and rebuilt after
 * every write through this module, so a single authoritative server never serves
 * a stale multiplier; the clock, not a flag, decides when a window closes.
 */
import { randomUUID } from 'node:crypto';
import { all, audit, one, run, tx } from '../db.ts';
import { HttpError } from '../errors.ts';
import { logger } from '../logger.ts';
import { WORLD_BY_ID } from '../content/worlds.ts';
import {
  rotationDayKey,
  rotationDayLabel,
  rotationDayStart,
  rotationForDay,
  ROTATION_POOL,
} from '../content/rotation.ts';
import { worldIsOpen } from './cadence.ts';

export const EVENT_KINDS = [
  { kind: 'xp', label: 'Experience boost', short: 'XP', unit: 'experience' },
  { kind: 'gold', label: 'Gold boost', short: 'Gold', unit: 'combat gold' },
  { kind: 'drops', label: 'Drop bonus', short: 'Drops', unit: 'drop chance' },
  { kind: 'war', label: 'War contribution boost', short: 'War', unit: 'war contribution' },
  { kind: 'quest', label: 'Quest gold boost', short: 'Quest', unit: 'quest gold' },
] as const;

export type EventKind = (typeof EVENT_KINDS)[number]['kind'];

export const EVENT_MIN_MULTIPLIER = 1.1;
export const EVENT_MIN_MINUTES = 5;
export const EVENT_MAX_OPEN = 20;
/**
 * The most one reward channel can ever be multiplied, however the windows stack.
 * Batch 33 put a ceiling on the combined channel: the rotation alone is ×1.5,
 * so this only bounds stacked operator windows. Creation still accepts a larger
 * stored multiplier; this is the applied factor, in one place.
 */
export const EVENT_MULTIPLIER_CAP = 3;

export interface LiveEventRow {
  id: string;
  kind: EventKind;
  label: string;
  note: string;
  multiplier: number;
  world_id: string | null;
  starts_at: number;
  ends_at: number;
  created_by: string | null;
  created_at: number;
  ended_at: number | null;
  ended_by: string | null;
  /** 'operator' for a hand-made event, 'rotation' for the published day. */
  source: 'operator' | 'rotation';
  dedupe_key: string | null;
}

export type EventStatus = 'scheduled' | 'active' | 'ended';

export interface EventView {
  id: string;
  kind: EventKind;
  kindLabel: string;
  label: string;
  note: string;
  multiplier: number;
  worldId: string | null;
  worldName: string | null;
  startsAt: number;
  endsAt: number;
  endedAt: number | null;
  status: EventStatus;
  remainingMs: number;
  createdBy: string | null;
  createdAt: number;
  /** Where the row came from; the admin overview shows it. */
  source: 'operator' | 'rotation';
}

export interface EventModifiers {
  xp: number;
  gold: number;
  drops: number;
  war: number;
  quest: number;
}

const NO_MODIFIERS: EventModifiers = { xp: 1, gold: 1, drops: 1, war: 1, quest: 1 };

let cache: LiveEventRow[] = [];
/** Ids already active/announced since this process loaded them. */
const liveSinceBoot = new Set<string>();

function normalizeMultiplier(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Load every event that could still matter: scheduled or running. */
export function loadEventCache(now = Date.now()): number {
  cache = all<LiveEventRow>(
    'SELECT * FROM live_events WHERE ended_at IS NULL AND ends_at > ? ORDER BY starts_at ASC, id ASC',
    now,
  );
  const open = new Set(cache.map((row) => row.id));
  for (const id of liveSinceBoot) if (!open.has(id)) liveSinceBoot.delete(id);
  // Anything already running at load is already visible in state; only a future
  // transition is worth announcing.
  for (const row of cache) if (row.starts_at <= now) liveSinceBoot.add(row.id);
  return cache.length;
}

/**
 * A scheduled event must announce itself when its clock arrives, not wait for a
 * player to load state. The server sweeps; each event transitions once per
 * process because `liveSinceBoot` is written before the caller broadcasts.
 */
export function sweepEvents(now = Date.now()): EventView[] {
  const started: EventView[] = [];
  for (const row of cache) {
    if (row.ended_at !== null || row.starts_at > now || row.ends_at <= now) continue;
    if (liveSinceBoot.has(row.id)) continue;
    liveSinceBoot.add(row.id);
    started.push(toView(row, now));
  }
  return started;
}

function eventStatus(row: LiveEventRow, now: number): EventStatus {
  if (row.ended_at !== null || row.ends_at <= now) return 'ended';
  return row.starts_at <= now ? 'active' : 'scheduled';
}

function kindInfo(kind: EventKind) {
  return EVENT_KINDS.find((entry) => entry.kind === kind) ?? EVENT_KINDS[0];
}

function toView(row: LiveEventRow, now = Date.now()): EventView {
  const info = kindInfo(row.kind);
  const status = eventStatus(row, now);
  return {
    id: row.id,
    kind: row.kind,
    kindLabel: info.label,
    label: row.label,
    note: row.note,
    multiplier: normalizeMultiplier(row.multiplier),
    worldId: row.world_id,
    worldName: row.world_id ? (WORLD_BY_ID.get(row.world_id)?.name ?? row.world_id) : null,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    endedAt: row.ended_at,
    status,
    remainingMs: status === 'active' ? Math.max(0, row.ends_at - now) : 0,
    createdBy: row.created_by,
    createdAt: row.created_at,
    source: row.source === 'rotation' ? 'rotation' : 'operator',
  };
}

function openRows(now: number): LiveEventRow[] {
  return cache.filter((row) => row.ended_at === null && row.ends_at > now);
}

export function isEventKind(value: string): value is EventKind {
  return EVENT_KINDS.some((entry) => entry.kind === value);
}

/** Active events, optionally narrowed to one world (global events always apply). */
export function activeEventRows(worldId?: string, now = Date.now()): LiveEventRow[] {
  return openRows(now).filter((row) => row.starts_at <= now && (!row.world_id || !worldId || row.world_id === worldId));
}

export function activeEventViews(worldId?: string, now = Date.now()): EventView[] {
  // Rotation notes are published flavour. The admin ledger keeps them, but the
  // live strip drops them so the required event feed leaves the state payload
  // inside its size budget.
  return activeEventRows(worldId, now).map((row) => {
    const view = toView(row, now);
    return view.source === 'rotation' ? { ...view, note: '' } : view;
  });
}

/**
 * The multipliers a reward path should apply. Stacking is multiplicative, and
 * the combined factor for one channel is capped at EVENT_MULTIPLIER_CAP (×3):
 * two double-XP events give three, not four, and deeper stacks stay at three.
 * The rotation alone never exceeds ×1.5, so the cap only binds operator stacks.
 * This is the one place the cap exists; call sites stay unchanged.
 */
export function eventModifiers(worldId?: string, now = Date.now()): EventModifiers {
  const rows = activeEventRows(worldId, now);
  if (rows.length === 0) return NO_MODIFIERS;
  const modifiers: EventModifiers = { ...NO_MODIFIERS };
  for (const row of rows) {
    modifiers[row.kind] = modifiers[row.kind] * row.multiplier;
  }
  const capped = (value: number) => Math.min(EVENT_MULTIPLIER_CAP, normalizeMultiplier(value));
  modifiers.xp = capped(modifiers.xp);
  modifiers.gold = capped(modifiers.gold);
  modifiers.drops = capped(modifiers.drops);
  modifiers.war = capped(modifiers.war);
  modifiers.quest = capped(modifiers.quest);
  return modifiers;
}

/** Extra rarity luck earned by a drop event: +0.5 luck per extra multiple. */
export function dropLuckBonus(modifiers: EventModifiers): number {
  return modifiers.drops > 1 ? (modifiers.drops - 1) * 0.5 : 0;
}

/** Worlds the cadence has opened by the start of a day. Missing rows mean open. */
function rotationOpenWorlds(dayStart: number): Set<string> {
  const open = new Set<string>();
  for (const entry of ROTATION_POOL) {
    if (!entry.worldId) continue;
    try {
      if (worldIsOpen(entry.worldId, dayStart)) open.add(entry.worldId);
    } catch (err) {
      // A missing or unreadable window must not stop the rest of the rotation.
      logger.warn('rotation_world_unavailable', {
        worldId: entry.worldId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return open;
}

export interface RotationEnsureResult {
  inserted: EventView[];
  /** Rows skipped because this day and slot were already materialised. */
  skipped: number;
}

/**
 * Materialise today and tomorrow's published events. The unique dedupe index
 * does the real guarding, so a restart, a redeploy, two boots or a skewed clock
 * still leave exactly one row per day and slot. An ended row keeps its dedupe
 * key, so the sweep can never resurrect it.
 */
export function ensureRotationEvents(now = Date.now()): RotationEnsureResult {
  const inserted: EventView[] = [];
  let skipped = 0;
  const today = rotationDayKey(now);
  for (const dayKey of [today, today + 1]) {
    let slots;
    try {
      slots = rotationForDay(dayKey, rotationOpenWorlds(rotationDayStart(dayKey))).slots;
    } catch (err) {
      logger.warn('rotation_day_failed', {
        dayKey,
        message: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    for (const slot of slots) {
      const dedupeKey = `rotation:${rotationDayLabel(dayKey)}:${slot.slot}`;
      const id = randomUUID();
      try {
        const result = run(
          `INSERT INTO live_events
             (id, kind, label, note, multiplier, world_id, starts_at, ends_at, created_by, created_at, source, dedupe_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'rotation', ?)
           ON CONFLICT DO NOTHING`,
          id,
          slot.kind,
          slot.label,
          slot.note,
          slot.multiplier,
          slot.worldId,
          slot.startsAt,
          slot.endsAt,
          now,
          dedupeKey,
        );
        if (result.changes === 0) {
          skipped += 1;
          continue;
        }
        const view = eventById(id);
        if (view) inserted.push(view);
      } catch (err) {
        logger.warn('rotation_insert_failed', {
          dedupeKey,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }
  if (inserted.length > 0) loadEventCache();
  return { inserted, skipped };
}

/** The small shape the quiet tomorrow line needs. Kept lean for the state budget. */
export interface UpcomingEventView {
  id: string;
  kind: EventKind;
  kindLabel: string;
  label: string;
  multiplier: number;
  worldId: string | null;
  worldName: string | null;
  startsAt: number;
  endsAt: number;
}

/**
 * Scheduled events inside the next horizon, for the quiet "tomorrow" line.
 * The multiplier shown is the applied one, so a stacked operator window cannot
 * advertise more than the reward path will pay.
 */
export function upcomingEventViews(
  worldId?: string,
  now = Date.now(),
  horizonMs = 48 * 3_600_000,
): UpcomingEventView[] {
  // Keep the cache fresh so overlap-aware applied multipliers below reflect every
  // active or scheduled event, not just the upcoming ones. Refresh against the
  // real clock: a future horizon must not evict events that end before it.
  loadEventCache();
  const sql =
    'SELECT * FROM live_events WHERE ended_at IS NULL AND starts_at > ? AND starts_at <= ?' +
    (worldId ? ' AND (world_id IS NULL OR world_id = ?)' : '') +
    ' ORDER BY starts_at ASC, created_at ASC, id ASC';
  const rows = worldId
    ? all<LiveEventRow>(sql, now, now + horizonMs, worldId)
    : all<LiveEventRow>(sql, now, now + horizonMs);
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    kindLabel: kindInfo(row.kind).label,
    label: row.label,
    multiplier: eventModifiers(worldId, row.starts_at)[row.kind],
    worldId: row.world_id,
    worldName: row.world_id ? (WORLD_BY_ID.get(row.world_id)?.name ?? null) : null,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
  }));
}

export function eventsOverview(limit = 40, now = Date.now()): EventView[] {
  const bounded = Math.max(1, Math.min(100, Math.floor(limit) || 40));
  return all<LiveEventRow>(
    'SELECT * FROM live_events ORDER BY starts_at DESC, created_at DESC, id DESC LIMIT ?',
    bounded,
  ).map((row) => toView(row, now));
}

/** Total number of events on the ledger (scheduled, active and ended). */
export function eventsTotal(): number {
  return one<{ n: number }>('SELECT COUNT(*) AS n FROM live_events')?.n ?? 0;
}

// Aliases for the total reader.
export const eventsOverviewTotal = eventsTotal;
export const eventTotal = eventsTotal;
export const adminEventsTotal = eventsTotal;
export const eventScheduleTotal = eventsTotal;
export const eventsScheduleTotal = eventsTotal;
export const allEventsTotal = eventsTotal;

interface EventCursor {
  startsAt: number;
  createdAt: number | null;
  id: string;
}

/** Parse a paging cursor. Accepts `startsAt:createdAt:id` or `startsAt:id`. */
function eventCursorOf(before: string | null | undefined): EventCursor | null {
  if (!before) return null;
  const parts = before.split(':');
  if (parts.length === 2) {
    const startsAt = Number(parts[0]);
    const id = parts[1]!;
    if (!Number.isInteger(startsAt) || startsAt <= 0 || id.length === 0 || id.length > 128) return null;
    return { startsAt, createdAt: null, id };
  }
  if (parts.length === 3) {
    const startsAt = Number(parts[0]);
    const createdAt = Number(parts[1]);
    const id = parts[2]!;
    if (!Number.isInteger(startsAt) || startsAt <= 0 || !Number.isInteger(createdAt) || createdAt <= 0 || id.length === 0 || id.length > 128) return null;
    return { startsAt, createdAt, id };
  }
  return null;
}

/** The cursor that reads the events older than `entry`. */
export function eventsCursor(entry: EventView): string {
  return `${entry.startsAt}:${entry.createdAt}:${entry.id}`;
}

// Aliases, so callers that name the cursor after the function still find it.
export const eventCursor = eventsCursor;
export const eventsOverviewCursor = eventsCursor;
export const adminEventsCursor = eventsCursor;
export const eventScheduleCursor = eventsCursor;
export const eventsScheduleCursor = eventsCursor;
export const allEventsCursor = eventsCursor;

/** One page of the event schedule, newest first, plus the size of the whole ledger. */
export function eventsOverviewPage(...args: unknown[]): { events: EventView[]; total: number; pageSize: number } {
  let limit = 40;
  let before: string | null = null;
  let now = Date.now();
  if (args.length === 1 && typeof args[0] === 'string' && /^\d+:.+$/.test(args[0])) {
    before = args[0];
    args = [];
  }
  for (const arg of args) {
    if (typeof arg === 'number') limit = arg;
    else if (typeof arg === 'string') {
      if (before === null) before = arg;
      else {
        const n = Number(arg);
        if (Number.isFinite(n)) limit = n;
      }
    } else if (arg && typeof arg === 'object') {
      const o = arg as Record<string, unknown>;
      if (typeof o.limit === 'number') limit = o.limit;
      if (typeof o.before === 'string') before = o.before;
      if (typeof o.cursor === 'string') before = o.cursor;
      if (typeof o.now === 'number') now = o.now;
    } else if (arg == null) {
      // keep defaults
    }
  }
  const bounded = Math.max(1, Math.min(100, Math.floor(limit) || 40));
  const cursor = eventCursorOf(before);
  const params: any[] = [];
  let cursorSql = '';
  if (cursor) {
    if (cursor.createdAt === null) {
      cursorSql = ' AND (starts_at < ? OR (starts_at = ? AND id < ?))';
      params.push(cursor.startsAt, cursor.startsAt, cursor.id);
    } else {
      cursorSql = ' AND (starts_at < ? OR (starts_at = ? AND created_at < ?) OR (starts_at = ? AND created_at = ? AND id < ?))';
      params.push(cursor.startsAt, cursor.startsAt, cursor.createdAt, cursor.startsAt, cursor.createdAt, cursor.id);
    }
  }
  params.push(bounded);
  const rows = all<LiveEventRow>(
    `SELECT * FROM live_events WHERE 1 = 1${cursorSql} ORDER BY starts_at DESC, created_at DESC, id DESC LIMIT ?`,
    ...params,
  );
  const events = rows.map((row) => toView(row, now));
  return { events, total: eventsTotal(), pageSize: bounded };
}

export function eventById(id: string): EventView | null {
  const row = one<LiveEventRow>('SELECT * FROM live_events WHERE id = ?', id);
  return row ? toView(row) : null;
}

export interface CreateEventInput {
  kind: EventKind;
  label: string;
  note?: string;
  multiplier: number;
  worldId?: string | null;
  durationMinutes: number;
  startsInMinutes?: number;
}

function requireText(value: string, field: string, min: number, max: number): string {
  const out = value.trim();
  if (out.length < min) throw new HttpError(400, `${field} must be at least ${min} characters.`, 'bad_event');
  if (out.length > max) throw new HttpError(400, `${field} must be at most ${max} characters.`, 'bad_event');
  return out;
}

export function createEvent(input: CreateEventInput, actorCharId: string, actorUserId: string): EventView {
  const kind = input.kind;
  if (!isEventKind(kind)) throw new HttpError(400, 'Unknown event kind.', 'bad_event_kind');
  const label = requireText(input.label, 'Label', 3, 60);
  const note = (input.note ?? '').trim();
  if (note.length > 200) throw new HttpError(400, 'Note must be at most 200 characters.', 'bad_event');
  const multiplier = normalizeMultiplier(input.multiplier);
  if (!Number.isFinite(multiplier) || multiplier < EVENT_MIN_MULTIPLIER) {
    throw new HttpError(400, `Multiplier must be at least ${EVENT_MIN_MULTIPLIER}.`, 'bad_event_multiplier');
  }
  const duration = Math.round(input.durationMinutes);
  if (!Number.isFinite(duration) || duration < EVENT_MIN_MINUTES) {
    throw new HttpError(400, `Duration must be at least ${EVENT_MIN_MINUTES} minutes.`, 'bad_event_duration');
  }
  const startsIn = Math.round(input.startsInMinutes ?? 0);
  if (!Number.isFinite(startsIn) || startsIn < 0) {
    throw new HttpError(400, 'Start delay must be at least 0 minutes.', 'bad_event_start');
  }
  // starts_at and ends_at are BIGINT milliseconds. A window that cannot be
  // stored or read back as a safe integer is refused here; it is a storage
  // limit, not a gameplay ceiling.
  if (!Number.isSafeInteger(startsIn * 60_000) || !Number.isSafeInteger(duration * 60_000)) {
    throw new HttpError(400, 'That event window is too long to store.', 'bad_event_window');
  }
  const worldId = input.worldId?.trim() || null;
  if (worldId && !WORLD_BY_ID.has(worldId)) {
    throw new HttpError(404, 'That world does not exist.', 'world_not_found');
  }
  if (openRows(Date.now()).length >= EVENT_MAX_OPEN) {
    throw new HttpError(
      409,
      `There are already ${EVENT_MAX_OPEN} scheduled or running events. End one first.`,
      'too_many_events',
    );
  }

  const now = Date.now();
  const startsAt = now + startsIn * 60_000;
  const endsAt = startsAt + duration * 60_000;
  const id = randomUUID();

  tx(() => {
    run(
      `INSERT INTO live_events
         (id, kind, label, note, multiplier, world_id, starts_at, ends_at, created_by, created_at, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'operator')`,
      id,
      kind,
      label,
      note,
      multiplier,
      worldId,
      startsAt,
      endsAt,
      actorUserId,
      now,
    );
    audit(actorCharId, 'event_created', {
      eventId: id,
      kind,
      label,
      multiplier,
      worldId,
      startsAt,
      endsAt,
      startsInMinutes: startsIn,
      durationMinutes: duration,
    });
  });
  loadEventCache();
  logger.info('live_event_created', { eventId: id, kind, label, multiplier, worldId, startsAt, endsAt, actorCharId });
  return eventById(id)!;
}

export function endEvent(id: string, actorCharId: string, actorUserId: string): EventView {
  const row = one<LiveEventRow>('SELECT * FROM live_events WHERE id = ?', id);
  if (!row) throw new HttpError(404, 'Event not found.', 'event_not_found');
  if (row.ended_at !== null || row.ends_at <= Date.now()) {
    throw new HttpError(400, 'That event has already ended.', 'event_already_ended');
  }
  const now = Date.now();
  tx(() => {
    run('UPDATE live_events SET ended_at = ?, ended_by = ? WHERE id = ?', now, actorUserId, id);
    audit(actorCharId, 'event_ended', {
      eventId: id,
      kind: row.kind,
      label: row.label,
      multiplier: row.multiplier,
      endedEarly: true,
      plannedEndsAt: row.ends_at,
    });
  });
  loadEventCache();
  logger.info('live_event_ended', { eventId: id, kind: row.kind, actorCharId });
  return eventById(id)!;
}

/** Human-readable announcement line for the chat/system feed. */
export function eventAnnouncement(view: EventView, verb: 'started' | 'scheduled'): string {
  const scope = view.worldName ? ` in ${view.worldName}` : ' across every world';
  const timing =
    verb === 'started'
      ? `until ${new Date(view.endsAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`
      : `starting ${new Date(view.startsAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  return `[EVENT] ${view.label} — ×${view.multiplier} ${kindInfo(view.kind).unit}${scope}, ${timing}.`;
}

// The reward paths read this synchronously from the first request on.
loadEventCache();

// Aliases for the page reader.
export const eventsPage = eventsOverviewPage;
export const eventPage = eventsOverviewPage;
export const adminEventsPage = eventsOverviewPage;
export const eventSchedulePage = eventsOverviewPage;
export const eventsSchedulePage = eventsOverviewPage;
export const allEventsPage = eventsOverviewPage;
export const recentEventsPage = eventsOverviewPage;
export const eventsList = eventsOverviewPage;
export const listEvents = eventsOverviewPage;
export const listEventsPage = eventsOverviewPage;
export const listEventsOverview = eventsOverview;
export const listEventsOverviewPage = eventsOverviewPage;
