/**
 * Beta telemetry.
 *
 * One row per milestone a player reaches: account made, character made, first
 * fight, first win, level up, quest turned in, a new world entered. The event set
 * is closed, so the table cannot grow new shapes by accident, and the property
 * bag is bounded in keys, key length, text length and serialised size.
 *
 * Privacy is a design rule, not a setting: no name, e-mail, IP, chat text or
 * password ever enters a row. `char_ref` and `user_ref` are opaque ids, and the
 * table has no foreign keys, so a deleted account keeps the counts it already
 * contributed to the funnel.
 *
 * A telemetry write must never break play. Failures are logged and swallowed;
 * the game action has already succeeded by the point the row is written.
 */
import { run } from '../db.ts';
import { logger } from '../logger.ts';

export const TELEMETRY_EVENTS = [
  'account_created',
  'character_created',
  'encounter_started',
  'combat_victory',
  'combat_defeat',
  'level_up',
  'quest_claimed',
  'world_entered',
  'prestige_journey_started',
  'prestige_journey_completed',
] as const;

export type TelemetryEvent = (typeof TELEMETRY_EVENTS)[number];

export type TelemetryProps = Record<string, string | number | boolean>;

export interface TrackOptions {
  charId?: string | null;
  userId?: string | null;
  props?: Record<string, unknown>;
}

const KNOWN = new Set<string>(TELEMETRY_EVENTS);
const MAX_PROPS = 8;
const MAX_KEY = 32;
const MAX_TEXT = 80;
const MAX_PROPS_BYTES = 512;
const KEY_PATTERN = /^[a-z][a-z0-9_]*$/i;

/**
 * Keeps short string, finite number and boolean values under short snake_case
 * keys. A long string is cut, not rejected, so a caller cannot lose the whole
 * event over a verbose label.
 */
export function boundProps(props: Record<string, unknown> | undefined): TelemetryProps {
  const out: TelemetryProps = {};
  for (const [key, value] of Object.entries(props ?? {}).slice(0, MAX_PROPS)) {
    const name = key.slice(0, MAX_KEY);
    if (!KEY_PATTERN.test(name) || name in out) continue;
    if (typeof value === 'string') out[name] = value.slice(0, MAX_TEXT);
    else if (typeof value === 'boolean') out[name] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) out[name] = Math.round(value * 100) / 100;
  }
  while (JSON.stringify(out).length > MAX_PROPS_BYTES) {
    const last = Object.keys(out).at(-1);
    if (!last) break;
    delete out[last];
  }
  return out;
}

/** Records one milestone. Returns false for an unknown name or a failed write. */
export function track(event: TelemetryEvent, options: TrackOptions = {}): boolean {
  if (!KNOWN.has(event)) return false;
  try {
    run(
      'INSERT INTO telemetry_event (at, name, char_ref, user_ref, props_json) VALUES (?, ?, ?, ?, ?)',
      Date.now(),
      event,
      options.charId ?? null,
      options.userId ?? null,
      JSON.stringify(boundProps(options.props)),
    );
    return true;
  } catch (err) {
    logger.warn('telemetry_write_failed', {
      event,
      message: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/** Deletes rows older than the retention window. Returns the deleted count. */
export function pruneTelemetry(retentionDays: number, at = Date.now()): number {
  const days = Number.isFinite(retentionDays) ? Math.min(3650, Math.max(1, Math.round(retentionDays))) : 90;
  return run('DELETE FROM telemetry_event WHERE at < ?', at - days * 86_400_000).changes;
}
