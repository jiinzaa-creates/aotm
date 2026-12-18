import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyInterfacePreferences,
  defaultInterfacePrefs,
  normalizeBooleanPreference,
  normalizeTextSize,
  normalizeVolume,
  parseLegacyInterfacePrefs,
} from '../web/src/preferences.ts';
import { readSoundPrefs, resetSoundForTests } from '../web/src/sound.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('settings copy states preferences are saved in this browser', () => {
  const source = readFileSync(resolve(ROOT, 'web/src/panels/Settings.tsx'), 'utf8');
  assert.match(source, /saved in this browser/);
});

test('interface preferences are applied at the app root, not only by the Settings panel', () => {
  const app = readFileSync(resolve(ROOT, 'web/src/App.tsx'), 'utf8');
  const hook = readFileSync(resolve(ROOT, 'web/src/usePreferences.ts'), 'utf8');
  const settings = readFileSync(resolve(ROOT, 'web/src/panels/Settings.tsx'), 'utf8');
  assert.match(app, /useInterfacePrefs\(\)/, 'the app applies them before any panel opens');
  assert.match(hook, /applyInterfacePreferences\(document\.documentElement/, 'the root element receives every class');
  assert.match(hook, /removeItem\(LEGACY_PREFS_KEY\)/, 'the old blob is cleaned after migration');
  assert.match(settings, /useInterfacePrefs\(\)/, 'Settings edits the same shared preferences');
  assert.doesNotMatch(settings, /classList\.toggle\('reduce-motion'/, 'Settings no longer owns the only application effect');
  assert.match(settings, /normalizeVolume/, 'the volume control stores a sanitized value');
});

test('shortcut and sound reads use the sanitized boolean preference everywhere', () => {
  for (const file of ['web/src/screens/GameShell.tsx', 'web/src/panels/Combat.tsx', 'web/src/panels/Arena.tsx']) {
    const source = readFileSync(resolve(ROOT, file), 'utf8');
    assert.match(source, /useBooleanPref\('settings\.singleKeys', true\)/, `${file} reads the safe value`);
  }
  const keyHelp = readFileSync(resolve(ROOT, 'web/src/components/KeyHelp.tsx'), 'utf8');
  assert.match(keyHelp, /useBooleanPref\('settings\.singleKeys', true\)/);
  assert.match(keyHelp, /Single-key shortcuts are off/);
});

test('text size accepts the current and legacy names and falls back safely', () => {
  assert.equal(normalizeTextSize('standard'), 'standard');
  assert.equal(normalizeTextSize('large'), 'large');
  assert.equal(normalizeTextSize('xl'), 'xl');
  assert.equal(normalizeTextSize('Extra-Large'), 'xl');
  assert.equal(normalizeTextSize('default'), 'standard');
  assert.equal(normalizeTextSize('huge'), 'standard');
  assert.equal(normalizeTextSize(42), 'standard');
  assert.equal(normalizeTextSize(null), 'standard');
});

test('booleans repair older text and number forms without losing valid choices', () => {
  assert.equal(normalizeBooleanPreference(true, false), true);
  assert.equal(normalizeBooleanPreference(false, true), false);
  assert.equal(normalizeBooleanPreference('false', true), false);
  assert.equal(normalizeBooleanPreference('0', true), false);
  assert.equal(normalizeBooleanPreference(0, true), false);
  assert.equal(normalizeBooleanPreference('true', false), true);
  assert.equal(normalizeBooleanPreference('on', false), true);
  assert.equal(normalizeBooleanPreference('loud', true), true);
  assert.equal(normalizeBooleanPreference(null, false), false);
});

test('volume clamps out-of-range and malformed stored values', () => {
  assert.equal(normalizeVolume(80), 80);
  assert.equal(normalizeVolume('35'), 35);
  assert.equal(normalizeVolume(999), 100);
  assert.equal(normalizeVolume(-5), 0);
  assert.equal(normalizeVolume('loud', 40), 40);
  assert.equal(normalizeVolume(Number.NaN, 40), 40);
  assert.equal(normalizeVolume(true, 40), 40);
});

test('legacy prefs migrate only valid booleans and drop corrupted fields', () => {
  assert.deepEqual(parseLegacyInterfacePrefs('{"reduceMotion":true,"compact":false}'), {
    reduceMotion: true,
    compact: false,
  });
  assert.deepEqual(parseLegacyInterfacePrefs('{"reduceMotion":"yes","compact":1}'), {});
  assert.deepEqual(parseLegacyInterfacePrefs('{bad json'), {});
  assert.deepEqual(parseLegacyInterfacePrefs('[]'), {});
});

test('defaults use the OS preference until the player chooses otherwise', () => {
  assert.deepEqual(defaultInterfacePrefs({}, true, true), {
    reduceMotion: true,
    compact: false,
    textSize: 'standard',
    highContrast: true,
  });
  assert.deepEqual(defaultInterfacePrefs({ reduceMotion: false, compact: true }, true, false), {
    reduceMotion: false,
    compact: true,
    textSize: 'standard',
    highContrast: false,
  });
});

test('applying interface prefs toggles every root class, including one text size at a time', () => {
  const classes = new Map<string, boolean>();
  const root = {
    classList: {
      toggle(token: string, force?: boolean) {
        classes.set(token, Boolean(force));
      },
    },
  };
  applyInterfacePreferences(root, {
    reduceMotion: true,
    compact: true,
    textSize: 'xl',
    highContrast: true,
  });
  assert.equal(classes.get('reduce-motion'), true);
  assert.equal(classes.get('compact'), true);
  assert.equal(classes.get('text-large'), false);
  assert.equal(classes.get('text-xl'), true);
  assert.equal(classes.get('high-contrast'), true);

  applyInterfacePreferences(root, {
    reduceMotion: false,
    compact: false,
    textSize: 'large',
    highContrast: false,
  });
  assert.equal(classes.get('reduce-motion'), false);
  assert.equal(classes.get('compact'), false);
  assert.equal(classes.get('text-large'), true);
  assert.equal(classes.get('text-xl'), false);
  assert.equal(classes.get('high-contrast'), false);
});

test('sound reading repairs bad stored values and keeps legacy aliases', () => {
  const original = (globalThis as { localStorage?: unknown }).localStorage;
  const store = new Map<string, string>([
    ['aotm.ui.settings.sound', JSON.stringify('false')],
    ['aotm.ui.settings.soundVolume', JSON.stringify(999)],
    ['aotm.ui.settings.soundCombat', 'not-json'],
    ['aotm.ui.settings.soundRewards', JSON.stringify('0')],
    ['aotm.ui.settings.soundLevel', JSON.stringify(25)],
  ]);
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
  };
  try {
    resetSoundForTests();
    const prefs = readSoundPrefs();
    assert.equal(prefs.master, false, 'a quoted false is still off');
    assert.equal(prefs.volume, 100, 'an over-range volume is clamped to the audible ceiling');
    assert.equal(prefs.combat, true, 'unreadable category falls back to its default');
    assert.equal(prefs.rewards, false, 'a text zero is off');
  } finally {
    (globalThis as { localStorage?: unknown }).localStorage = original;
    resetSoundForTests();
  }

  // A build that only wrote the old alias is still honored.
  const aliasStore = new Map<string, string>([
    ['aotm.ui.settings.soundMaster', JSON.stringify(false)],
    ['aotm.ui.settings.soundLevel', JSON.stringify(500)],
  ]);
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => aliasStore.get(key) ?? null,
  };
  try {
    resetSoundForTests();
    const prefs = readSoundPrefs();
    assert.equal(prefs.master, false);
    assert.equal(prefs.volume, 100);
  } finally {
    (globalThis as { localStorage?: unknown }).localStorage = original;
    resetSoundForTests();
  }
});
