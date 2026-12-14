/**
 * One clock for every reset.
 *
 * The server owns every reset instant and every "now" that is compared with
 * one. Each time-bearing payload carries `serverNow`; this module keeps the
 * difference between that clock and the device clock, so a device set hours
 * wrong still reads the same countdown as a correct one. The correction is
 * display only: no request ever sends a time back to the server.
 *
 * Three shapes, and every panel uses them:
 *   - relative: "resets in 3h 12m", minute precision, never negative;
 *   - local absolute: "5:00 PM your time", in the player's own zone and locale;
 *   - combined: "resets in 3h 12m · 5:00 PM your time".
 */

/** Server clock minus device clock, in milliseconds. Zero until a payload says otherwise. */
let offset = 0;

/**
 * Takes the server's "now" from a payload. A payload without a number changes
 * nothing, so an old cached response never moves the clock.
 */
export function syncClock(serverNow: number | undefined): void {
  if (typeof serverNow !== 'number' || !Number.isFinite(serverNow) || serverNow <= 0) return;
  offset = serverNow - Date.now();
}

/** The server clock, corrected by the last payload. */
export function clockNow(): number {
  return Date.now() + offset;
}

/**
 * Reads `serverNow` from a response, at the top level or one level down, so
 * `{ state }`, `{ arena }`, `{ daily }` and a bare board all count.
 */
export function noteServerNow(payload: unknown): void {
  if (!payload || typeof payload !== 'object') return;
  const record = payload as Record<string, unknown>;
  if (typeof record.serverNow === 'number') syncClock(record.serverNow);
  for (const value of Object.values(record)) {
    if (value && typeof value === 'object') {
      const nested = (value as Record<string, unknown>).serverNow;
      if (typeof nested === 'number') syncClock(nested);
    }
  }
}

export interface ClockFormat {
  /** BCP 47 tag. Defaults to the device locale. */
  locale?: string;
  /** IANA zone. Defaults to the device zone. */
  timeZone?: string;
}

/**
 * "3h 12m", "2d 4h", "9m"; null once the instant has arrived. Minutes round up,
 * so a label never promises less time than is left.
 */
export function spanText(target: number, now: number): string | null {
  const left = target - now;
  if (left <= 0) return null;
  const minutes = Math.max(1, Math.ceil(left / 60_000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
  }
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  return hours === 0 ? `${days}d` : `${days}d ${hours}h`;
}

/**
 * "resets in 3h 12m" / "resetting now". The verb and its arrived form are
 * arguments, so every panel says what its own clock does.
 */
export function relativeText(target: number, now: number, verb = 'resets', arrived = 'resetting now'): string {
  const span = spanText(target, now);
  return span ? `${verb} in ${span}` : arrived;
}

function dayParts(at: number, locale?: string, timeZone?: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { year: get('year'), month: get('month'), day: get('day') };
}

/**
 * "5:00 PM your time" today, "tomorrow 5:00 PM your time" tomorrow, else
 * "Mon Dec 14, 5:00 PM your time". The device locale and zone decide both.
 */
export function localText(target: number, now: number, format: ClockFormat = {}): string {
  const { locale, timeZone } = format;
  const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone }).format(target);
  const today = dayParts(now, locale, timeZone);
  const that = dayParts(target, locale, timeZone);
  const days = Math.round(
    (Date.UTC(that.year, that.month - 1, that.day) - Date.UTC(today.year, today.month - 1, today.day)) / 86_400_000,
  );
  if (days === 0) return `${time} your time`;
  if (days === 1) return `tomorrow ${time} your time`;
  const date = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone }).format(
    target,
  );
  return `${date.replace(/^(\S+), /, '$1 ')}, ${time} your time`;
}

/** "resets in 3h 12m · 5:00 PM your time"; at or past the instant, "resetting now". */
export function resetText(target: number, now: number, format: ClockFormat = {}): string {
  const span = spanText(target, now);
  return span ? `resets in ${span} · ${localText(target, now, format)}` : 'resetting now';
}
