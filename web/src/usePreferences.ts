import { useEffect, useMemo, useRef } from 'react';
import { useBooleanPref, useUiPref } from './ui.tsx';
import {
  applyInterfacePreferences,
  defaultInterfacePrefs,
  LEGACY_PREFS_KEY,
  normalizeTextSize,
  osPrefersHighContrast,
  osPrefersReducedMotion,
  readLegacyInterfacePrefs,
  type LegacyInterfacePrefs,
  type TextSize,
  UI_PREF_PREFIX,
} from './preferences.ts';

/**
 * Interface comfort preferences, read once and applied to the page root for
 * every screen. Settings edits the same keys; the shared `aotm:ui-pref` event
 * syncs both copies on the page at once.
 */
export function useInterfacePrefs() {
  const legacyRef = useRef<LegacyInterfacePrefs | null>(null);
  if (legacyRef.current === null) legacyRef.current = readLegacyInterfacePrefs();
  const legacy = legacyRef.current;

  const defaults = useMemo(
    () => defaultInterfacePrefs(legacy, osPrefersReducedMotion(), osPrefersHighContrast()),
    [legacy],
  );

  const [reduceMotion, setReduceMotion] = useBooleanPref('settings.reduceMotion', defaults.reduceMotion);
  const [compact, setCompact] = useBooleanPref('settings.compact', defaults.compact);
  const [textSize, setTextSize] = useUiPref<TextSize>('settings.textSize', defaults.textSize, normalizeTextSize);
  const [highContrast, setHighContrast] = useBooleanPref('settings.highContrast', defaults.highContrast);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    applyInterfacePreferences(document.documentElement, { reduceMotion, compact, textSize, highContrast });
  }, [reduceMotion, compact, textSize, highContrast]);

  // The old build stored two live switches in one blob. Their values were read
  // above as defaults for the new keys; once those keys are written the old
  // blob has nothing left to contribute.
  useEffect(() => {
    try {
      const store = window.localStorage;
      const migrated = ['reduceMotion', 'compact', 'textSize', 'highContrast'].every(
        (key) => store.getItem(`${UI_PREF_PREFIX}settings.${key}`) !== null,
      );
      // Do not throw away the old copy if the new keys could not be written.
      if (migrated) store.removeItem(LEGACY_PREFS_KEY);
    } catch {
      /* private mode or no storage: the current session still works */
    }
  }, []);

  return {
    reduceMotion,
    setReduceMotion,
    compact,
    setCompact,
    textSize,
    setTextSize,
    highContrast,
    setHighContrast,
  };
}
