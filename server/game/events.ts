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

export const EVENT_KINDS = [
  { kind: 'xp', label: 'Experience boost', short: 'XP', unit: 'experience' },
  { kind: 'gold', label: 'Gold boost', short: 'Gold', unit: 'combat gold' },
  { kind: 'drops', label: 'Drop bonus', short: 'Drops', unit: 'drop chance' },
  { kind: 'war', label: 'War contribution boost', short: 'War', unit: 'war contribution' },
  { kind: 'quest', label: 'Quest gold boost', short: 'Quest', unit: 'quest gold' },
] as const;

export type EventKind = (typeof EVENT_KINDS)[number]['kind'];

export const EVENT_MAX_MULTIPLIER = 10;
export const EVENT_MIN_MULTIPLIER = 1.1;
export const EVENT_MAX_MINUTES = 10_080; // one week
export const EVENT_MIN_MINUTES = 5;
export const EVENT_MAX_OPEN = 20;
/** Stacked events can multiply, but a typo cannot turn the economy inside out. */
export const EVENT_MAX_COMBINED = 20;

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
    'SELECT * FROM live_events WHERE ended_at IS NULL AND ends_at > ? ORDER BY starts_at ASC',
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
  return activeEventRows(worldId, now).map((row) => toView(row, now));
}

/**
 * The multipliers a reward path should apply. Stacking is multiplicative and
 * clamped as a whole, so two double-XP events are four times, not a number that
 * a chain of mistyped events can push to infinity.
 */
export function eventModifiers(worldId?: string, now = Date.now()): EventModifiers {
  const rows = activeEventRows(worldId, now);
  if (rows.length === 0) return NO_MODIFIERS;
  const modifiers: EventModifiers = { ...NO_MODIFIERS };
  for (const row of rows) {
    modifiers[row.kind] = Math.min(EVENT_MAX_COMBINED, modifiers[row.kind] * row.multiplier);
  }
  modifiers.xp = normalizeMultiplier(modifiers.xp);
  modifiers.gold = normalizeMultiplier(modifiers.gold);
  modifiers.drops = normalizeMultiplier(modifiers.drops);
  modifiers.war = normalizeMultiplier(modifiers.war);
  modifiers.quest = normalizeMultiplier(modifiers.quest);
  return modifiers;
}

/** Extra rarity luck earned by a drop event: +0.5 luck per extra multiple. */
export function dropLuckBonus(modifiers: EventModifiers): number {
  return modifiers.drops > 1 ? (modifiers.drops - 1) * 0.5 : 0;
}

export function eventsOverview(limit = 40, now = Date.now()): EventView[] {
  const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
  return all<LiveEventRow>('SELECT * FROM live_events ORDER BY starts_at DESC, created_at DESC LIMIT ?', bounded).map(
    (row) => toView(row, now),
  );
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
  if (!Number.isFinite(multiplier) || multiplier < EVENT_MIN_MULTIPLIER || multiplier > EVENT_MAX_MULTIPLIER) {
    throw new HttpError(
      400,
      `Multiplier must be between ${EVENT_MIN_MULTIPLIER} and ${EVENT_MAX_MULTIPLIER}.`,
      'bad_event_multiplier',
    );
  }
  const duration = Math.round(input.durationMinutes);
  if (!Number.isFinite(duration) || duration < EVENT_MIN_MINUTES || duration > EVENT_MAX_MINUTES) {
    throw new HttpError(
      400,
      `Duration must be between ${EVENT_MIN_MINUTES} and ${EVENT_MAX_MINUTES} minutes.`,
      'bad_event_duration',
    );
  }
  const startsIn = Math.round(input.startsInMinutes ?? 0);
  if (!Number.isFinite(startsIn) || startsIn < 0 || startsIn > EVENT_MAX_MINUTES) {
    throw new HttpError(400, 'Start delay must be between 0 and 10080 minutes.', 'bad_event_start');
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
         (id, kind, label, note, multiplier, world_id, starts_at, ends_at, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
