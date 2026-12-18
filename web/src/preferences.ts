/**
 * Player comfort preferences kept in this browser.
 *
 * These are presentation choices only: nothing here changes a character's
 * stats, inventory or progress. The helpers are pure so old and malformed
 * stored values can be repaired without losing a valid choice.
 */

export const UI_PREF_PREFIX = 'aotm.ui.';
export const LEGACY_PREFS_KEY = 'aotm.prefs';

export type TextSize = 'standard' | 'large' | 'xl';

export interface LegacyInterfacePrefs {
  reduceMotion?: boolean;
  compact?: boolean;
}

export interface InterfacePrefs {
  reduceMotion: boolean;
  compact: boolean;
  textSize: TextSize;
  highContrast: boolean;
}

/** Parse a stored boolean or legacy text/number form; null means unusable. */
export function parseBooleanPreference(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
    return null;
  }
  if (typeof value === 'string') {
    const key = value.trim().toLowerCase();
    if (key === 'true' || key === '1' || key === 'on') return true;
    if (key === 'false' || key === '0' || key === 'off') return false;
  }
  return null;
}

export function normalizeBooleanPreference(value: unknown, fallback: boolean): boolean {
  return parseBooleanPreference(value) ?? fallback;
}

export function normalizeTextSize(value: unknown, fallback: TextSize = 'standard'): TextSize {
  const key = String(value ?? '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (key === 'large' || key === 'l') return 'large';
  if (key === 'xl' || key === 'extralarge' || key === 'extra') return 'xl';
  if (key === 'standard' || key === 'default' || key === 'normal' || key === 'medium' || key === 'm') {
    return 'standard';
  }
  return fallback;
}

/** Parse a stored volume or numeric string; returns a clamped 0..100 value or null. */
export function parseVolumePreference(value: unknown): number | null {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(parsed)) return null;
  return Math.min(100, Math.max(0, parsed));
}

export function normalizeVolume(value: unknown, fallback = 50): number {
  const parsed = parseVolumePreference(value);
  if (parsed !== null) return parsed;
  return parseVolumePreference(fallback) ?? 50;
}

export function parseLegacyInterfacePrefs(raw: string | null | undefined): LegacyInterfacePrefs {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const obj = parsed as Record<string, unknown>;
    const out: LegacyInterfacePrefs = {};
    if (typeof obj.reduceMotion === 'boolean') out.reduceMotion = obj.reduceMotion;
    if (typeof obj.compact === 'boolean') out.compact = obj.compact;
    return out;
  } catch {
    return {};
  }
}

export function readLegacyInterfacePrefs(): LegacyInterfacePrefs {
  try {
    if (typeof window === 'undefined') return {};
    return parseLegacyInterfacePrefs(window.localStorage.getItem(LEGACY_PREFS_KEY));
  } catch {
    return {};
  }
}

function mediaMatches(query: string): boolean {
  try {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

export function osPrefersReducedMotion(): boolean {
  return mediaMatches('(prefers-reduced-motion: reduce)');
}

export function osPrefersHighContrast(): boolean {
  return mediaMatches('(prefers-contrast: more)');
}

export function defaultInterfacePrefs(
  legacy: LegacyInterfacePrefs,
  reducedMotionOS: boolean,
  highContrastOS: boolean,
): InterfacePrefs {
  return {
    reduceMotion: legacy.reduceMotion ?? reducedMotionOS,
    compact: legacy.compact ?? false,
    textSize: 'standard',
    highContrast: highContrastOS,
  };
}

export interface RootClassTarget {
  classList: {
    toggle(token: string, force?: boolean): unknown;
  };
}

export function applyInterfacePreferences(root: RootClassTarget, prefs: InterfacePrefs): void {
  root.classList.toggle('reduce-motion', prefs.reduceMotion);
  root.classList.toggle('compact', prefs.compact);
  root.classList.toggle('text-large', prefs.textSize === 'large');
  root.classList.toggle('text-xl', prefs.textSize === 'xl');
  root.classList.toggle('high-contrast', prefs.highContrast);
}
