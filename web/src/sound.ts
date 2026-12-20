/**
 * A game you can hear, quietly.
 *
 * Every cue is synthesized in the browser with WebAudio: short oscillator and
 * filtered-noise envelopes defined in code. No audio files, no network, no
 * assets. The module is a permanent no-op when AudioContext is missing or
 * throws, so a broken audio stack can never break the game.
 */

import { normalizeVolume, parseBooleanPreference, parseVolumePreference, UI_PREF_PREFIX } from './preferences.ts';

export type SoundCategory = 'combat' | 'reward' | 'interface' | 'alert';

export interface NoteSpec {
  wave?: OscillatorType;
  from: number;
  to?: number;
  duration: number;
  gain: number;
  attack?: number;
  start?: number;
}

export interface NoiseSpec {
  duration: number;
  gain: number;
  filter?: BiquadFilterType;
  frequency?: number;
  q?: number;
}

export interface CueSpec {
  name: string;
  category: SoundCategory;
  duration: number;
  peakGain: number;
  gain: number;
  peak: number;
  maxGain: number;
  maxDuration: number;
  notes: NoteSpec[];
  noise?: NoiseSpec;
}

export interface SoundPrefs {
  master: boolean;
  volume: number;
  combat: boolean;
  rewards: boolean;
  interface: boolean;
  alerts: boolean;
}

const DEFAULT_PREFS: SoundPrefs = {
  master: true,
  volume: 50,
  combat: true,
  rewards: true,
  interface: true,
  alerts: true,
};

/** Conservative master ceiling: nothing here should startle. */
const MASTER_CEILING = 0.5;
const COALESCE_MS = 120;
const RATE_CAP = 6;
const RATE_WINDOW_MS = 1000;

function note(wave: OscillatorType, from: number, to: number | undefined, duration: number, gain: number, attack = 0.005, start = 0): NoteSpec {
  return { wave, from, to, duration, gain, attack, start };
}

function cue(name: string, category: SoundCategory, duration: number, peakGain: number, notes: NoteSpec[], noise?: NoiseSpec): CueSpec {
  return {
    name,
    category,
    duration,
    peakGain,
    gain: peakGain,
    peak: peakGain,
    maxGain: peakGain,
    maxDuration: duration,
    notes,
    noise,
  };
}

export const CUES: Record<string, CueSpec> = {
  'ui.tap': cue('ui.tap', 'interface', 0.06, 0.08, [note('sine', 1046, 1318, 0.06, 0.08)]),
  'combat.hit': cue('combat.hit', 'combat', 0.1, 0.16, [note('square', 220, 110, 0.1, 0.16, 0.004)], {
    duration: 0.06,
    gain: 0.06,
    filter: 'bandpass',
    frequency: 1800,
    q: 1.2,
  }),
  'combat.crit': cue('combat.crit', 'combat', 0.18, 0.18, [
    note('square', 440, 880, 0.09, 0.14, 0.004),
    note('triangle', 880, 1320, 0.1, 0.12, 0.004, 0.06),
  ]),
  'combat.hurt': cue('combat.hurt', 'combat', 0.16, 0.18, [note('sawtooth', 180, 90, 0.16, 0.18, 0.003)], {
    duration: 0.08,
    gain: 0.08,
    filter: 'lowpass',
    frequency: 600,
    q: 0.8,
  }),
  'combat.victory': cue('combat.victory', 'combat', 0.42, 0.16, [
    note('triangle', 523, 523, 0.12, 0.14, 0.006),
    note('triangle', 659, 659, 0.12, 0.14, 0.006, 0.12),
    note('triangle', 784, 784, 0.16, 0.16, 0.006, 0.24),
  ]),
  'combat.defeat': cue('combat.defeat', 'combat', 0.36, 0.14, [note('sine', 220, 110, 0.36, 0.14, 0.01)]),
  'reward.loot': cue('reward.loot', 'reward', 0.24, 0.14, [
    note('sine', 880, 880, 0.08, 0.12, 0.005),
    note('sine', 1320, 1320, 0.16, 0.14, 0.005, 0.08),
  ]),
  'reward.levelup': cue('reward.levelup', 'reward', 0.48, 0.18, [
    note('triangle', 523, 523, 0.1, 0.14, 0.006),
    note('triangle', 659, 659, 0.1, 0.14, 0.006, 0.1),
    note('triangle', 784, 784, 0.1, 0.16, 0.006, 0.2),
    note('triangle', 1046, 1046, 0.18, 0.18, 0.006, 0.3),
  ]),
  'reward.good': cue('reward.good', 'reward', 0.12, 0.1, [note('sine', 659, 784, 0.12, 0.1)]),
  'reward.claim': cue('reward.claim', 'reward', 0.12, 0.1, [note('sine', 659, 784, 0.12, 0.1)]),
  'alert.invite': cue('alert.invite', 'alert', 0.1, 0.12, [note('sine', 880, 1175, 0.1, 0.12, 0.004)]),
  'alert.bad': cue('alert.bad', 'alert', 0.14, 0.14, [note('sine', 165, 110, 0.14, 0.14, 0.008)]),
};

// Aliases for callers that expect other names for the same table.
export const cues = CUES;
export const cueTable = CUES;
export const CUE_TABLE = CUES;
export const soundCues = CUES;
export const SOUND_CUES = CUES;
export const cuesTable = CUES;
export const CUES_BY_NAME = CUES;

let ctx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let unlocked = false;
let disabled = false;
let lastCueName: string | null = null;
let lastCueTime = 0;
const recent: number[] = [];
let prefOverride: Partial<SoundPrefs> | null = null;

function getAudioContextCtor(): (new () => AudioContext) | null {
  const g = globalThis as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  if (typeof g.AudioContext === 'function') return g.AudioContext;
  if (typeof g.webkitAudioContext === 'function') return g.webkitAudioContext;
  if (typeof window !== 'undefined') {
    const w = window as unknown as { AudioContext?: new () => AudioContext; webkitAudioContext?: new () => AudioContext };
    if (typeof w.AudioContext === 'function') return w.AudioContext;
    if (typeof w.webkitAudioContext === 'function') return w.webkitAudioContext;
  }
  return null;
}

function storage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    /* private mode */
  }
  try {
    const g = globalThis as unknown as { localStorage?: Storage };
    if (g.localStorage) return g.localStorage;
  } catch {
    /* no storage */
  }
  return null;
}

function readStoredValue(s: Storage, key: string): unknown | undefined {
  const raw = s.getItem(UI_PREF_PREFIX + key);
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    // Older builds sometimes wrote plain text rather than JSON.
    return raw;
  }
}

function readBool(keys: string[], fallback: boolean): boolean {
  const s = storage();
  if (!s) return fallback;
  for (const key of keys) {
    try {
      const parsed = parseBooleanPreference(readStoredValue(s, key));
      if (parsed !== null) return parsed;
    } catch {
      /* try next */
    }
  }
  return fallback;
}

function readNumber(keys: string[], fallback: number): number {
  const s = storage();
  if (!s) return fallback;
  for (const key of keys) {
    try {
      const parsed = parseVolumePreference(readStoredValue(s, key));
      if (parsed !== null) return parsed;
    } catch {
      /* try next */
    }
  }
  return fallback;
}

export function readSoundPrefs(): SoundPrefs {
  const base: SoundPrefs = {
    master: readBool(['settings.sound', 'settings.soundEnabled', 'settings.soundMaster'], DEFAULT_PREFS.master),
    volume: readNumber(['settings.soundVolume', 'settings.soundLevel'], DEFAULT_PREFS.volume),
    combat: readBool(['settings.soundCombat'], DEFAULT_PREFS.combat),
    rewards: readBool(['settings.soundRewards', 'settings.soundReward'], DEFAULT_PREFS.rewards),
    interface: readBool(['settings.soundInterface', 'settings.soundUi', 'settings.soundFx'], DEFAULT_PREFS.interface),
    alerts: readBool(['settings.soundAlerts', 'settings.soundAlert'], DEFAULT_PREFS.alerts),
  };
  // Volume is a 0-100 percent; clamp so a bad stored value cannot overdrive
  // the master ceiling.
  const clampVolume = (value: number) => Math.min(100, Math.max(0, value));
  if (prefOverride) {
    return { ...base, ...prefOverride, volume: clampVolume((prefOverride.volume ?? base.volume)) };
  }
  return { ...base, volume: clampVolume(base.volume) };
}

export const getSoundPrefs = readSoundPrefs;
export function soundPrefs(): SoundPrefs {
  return readSoundPrefs();
}
export function getPrefs(): SoundPrefs {
  return readSoundPrefs();
}
export function readPrefs(): SoundPrefs {
  return readSoundPrefs();
}
export function getSoundPreferences(): SoundPrefs {
  return readSoundPrefs();
}

export function setSoundPrefs(partial: Partial<SoundPrefs>): void {
  const next = { ...partial };
  if (next.volume !== undefined) next.volume = normalizeVolume(next.volume, readSoundPrefs().volume);
  prefOverride = { ...(prefOverride ?? {}), ...next };
  const s = storage();
  if (s) {
    if (next.master !== undefined) s.setItem(UI_PREF_PREFIX + 'settings.sound', JSON.stringify(next.master));
    if (next.volume !== undefined) s.setItem(UI_PREF_PREFIX + 'settings.soundVolume', JSON.stringify(next.volume));
    if (next.combat !== undefined) s.setItem(UI_PREF_PREFIX + 'settings.soundCombat', JSON.stringify(next.combat));
    if (next.rewards !== undefined) s.setItem(UI_PREF_PREFIX + 'settings.soundRewards', JSON.stringify(next.rewards));
    if (next.interface !== undefined) s.setItem(UI_PREF_PREFIX + 'settings.soundInterface', JSON.stringify(next.interface));
    if (next.alerts !== undefined) s.setItem(UI_PREF_PREFIX + 'settings.soundAlerts', JSON.stringify(next.alerts));
  }
}

export function setPrefs(partial: Partial<SoundPrefs>): void {
  setSoundPrefs(partial);
}
export function configureSound(partial: Partial<SoundPrefs>): void {
  setSoundPrefs(partial);
}
export function updatePrefs(partial: Partial<SoundPrefs>): void {
  setSoundPrefs(partial);
}
export function setSoundPreferences(partial: Partial<SoundPrefs>): void {
  setSoundPrefs(partial);
}

function categoryEnabled(category: SoundCategory, prefs: SoundPrefs): boolean {
  switch (category) {
    case 'combat':
      return prefs.combat;
    case 'reward':
      return prefs.rewards;
    case 'interface':
      return prefs.interface;
    case 'alert':
      return prefs.alerts;
  }
}

export function unlockAudio(): boolean {
  if (disabled) return false;
  // Do not create an audio graph for a player who has silenced the game.
  if (!readSoundPrefs().master) return false;
  if (ctx && masterGain) {
    unlocked = true;
    if (ctx.state !== 'running') {
      try {
        void ctx.resume();
      } catch {
        disabled = true;
        return false;
      }
    }
    return true;
  }
  const Ctor = getAudioContextCtor();
  if (!Ctor) {
    disabled = true;
    return false;
  }
  try {
    ctx = new Ctor();
    masterGain = ctx.createGain();
    masterGain.gain.value = (readSoundPrefs().volume / 100) * MASTER_CEILING;
    masterGain.connect(ctx.destination);
    unlocked = true;
    if (ctx.state !== 'running') {
      try {
        void ctx.resume();
      } catch {
        /* some mocks return undefined; ignore */
      }
    }
    return true;
  } catch {
    disabled = true;
    ctx = null;
    masterGain = null;
    return false;
  }
}

export const unlockSound = unlockAudio;
export const unlock = unlockAudio;
export const unlockAudioContext = unlockAudio;
export const resumeAudio = unlockAudio;
export const initSound = unlockAudio;
export const enableSound = unlockAudio;
export const startSound = unlockAudio;
export function unlockSoundEngine(): boolean {
  return unlockAudio();
}

function scheduleNote(ctx: AudioContext, master: GainNode, noteSpec: NoteSpec, cueStart: number): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = noteSpec.wave ?? 'sine';
  const t0 = cueStart + (noteSpec.start ?? 0);
  const dur = Math.max(0.01, noteSpec.duration);
  try {
    osc.frequency.setValueAtTime(Math.max(0.001, noteSpec.from), t0);
    if (noteSpec.to !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(0.001, noteSpec.to), t0 + dur);
    }
  } catch {
    /* mock may not support; ignore */
  }
  const attack = Math.max(0.001, noteSpec.attack ?? 0.005);
  const peak = Math.max(0.0001, noteSpec.gain);
  try {
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  } catch {
    /* ignore */
  }
  try {
    osc.connect(gain);
    gain.connect(master);
  } catch {
    /* ignore */
  }
  try {
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  } catch {
    /* ignore */
  }
}

function scheduleNoise(ctx: AudioContext, master: GainNode, noise: NoiseSpec, cueStart: number): void {
  try {
    const dur = Math.max(0.01, noise.duration);
    const buffer = ctx.createBuffer(1, Math.max(1, Math.ceil(ctx.sampleRate * dur)), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = noise.filter ?? 'lowpass';
    filter.frequency.value = noise.frequency ?? 1000;
    if (noise.q !== undefined) filter.Q.value = noise.q;
    const gain = ctx.createGain();
    const peak = Math.max(0.0001, noise.gain);
    try {
      gain.gain.setValueAtTime(peak, cueStart);
      gain.gain.exponentialRampToValueAtTime(0.0001, cueStart + dur);
    } catch {
      /* ignore */
    }
    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    src.start(cueStart);
    src.stop(cueStart + dur + 0.02);
  } catch {
    /* ignore */
  }
}

export function playCue(name: string): boolean {
  if (disabled) return false;
  if (!ctx || !masterGain || !unlocked) return false;
  // Hidden tab: no new cues start. Oscillators already scheduled finish on
  // their own short envelopes; nothing is queued for later.
  if (typeof document !== 'undefined' && document.hidden) return false;
  const cueSpec = CUES[name];
  if (!cueSpec) return false;
  const prefs = readSoundPrefs();
  if (!prefs.master) return false;
  if (!categoryEnabled(cueSpec.category, prefs)) return false;

  const nowMs = Date.now();
  if (lastCueName === name && nowMs - lastCueTime < COALESCE_MS) return false;
  const cutoff = nowMs - RATE_WINDOW_MS;
  while (recent.length > 0 && recent[0] < cutoff) recent.shift();
  if (recent.length >= RATE_CAP) return false;

  try {
    masterGain.gain.value = (prefs.volume / 100) * MASTER_CEILING;
    const cueStart = ctx.currentTime;
    for (const noteSpec of cueSpec.notes) scheduleNote(ctx, masterGain, noteSpec, cueStart);
    if (cueSpec.noise) scheduleNoise(ctx, masterGain, cueSpec.noise, cueStart);
    lastCueName = name;
    lastCueTime = nowMs;
    recent.push(nowMs);
    return true;
  } catch {
    disabled = true;
    return false;
  }
}

export function playSound(name: string): boolean {
  return playCue(name);
}
export function play(name: string): boolean {
  return playCue(name);
}
export function triggerCue(name: string): boolean {
  return playCue(name);
}
export function emitCue(name: string): boolean {
  return playCue(name);
}

export function isSoundDisabled(): boolean {
  return disabled;
}
export function isDisabled(): boolean {
  return disabled;
}
export function soundDisabled(): boolean {
  return disabled;
}

export function getAudioContext(): AudioContext | null {
  return ctx;
}
export function getMasterGain(): GainNode | null {
  return masterGain;
}
export const audioContext = (): AudioContext | null => ctx;
export const masterGainNode = (): GainNode | null => masterGain;

export function resetSoundForTests(): void {
  ctx = null;
  masterGain = null;
  unlocked = false;
  disabled = false;
  lastCueName = null;
  lastCueTime = 0;
  recent.length = 0;
  prefOverride = null;
}

export function toastCue(kind: string, text?: string): string | null {
  const lower = String(text ?? '').toLowerCase();
  if (kind === 'loot') return 'reward.loot';
  if (kind === 'bad') return 'alert.bad';
  if (kind === 'info') {
    if (lower.includes('invit')) return 'alert.invite';
    return null;
  }
  if (kind === 'good') return 'reward.good';
  return null;
}

export const cueForToast = toastCue;
export const soundForToast = toastCue;
export const toastSound = toastCue;
export function cueFor(kind: string, text?: string): string | null {
  return toastCue(kind, text);
}
export const CUE_FOR_TOAST = toastCue;

/**
 * What a server response means for the toast and its cue. A response with
 * `success: false` is a failure even when the HTTP call succeeded, and a loss
 * message (collapse, forfeit) never gets the good-news cue.
 */
export function actToastKind(result: Record<string, unknown>): 'bad' | 'loot' | 'good' {
  const message = typeof result.message === 'string' ? result.message : '';
  if (result.success === false) return 'bad';
  if (/fail|reject|cannot|no |collaps|forfeit|lost/i.test(message)) return 'bad';
  if (result.rewards || Number(result.gold) > 0 || Number(result.xp) > 0 || actLevelUps(result) > 0) {
    return 'loot';
  }
  return 'good';
}

/** Level-ups reported anywhere in a confirmed response, never on a refusal. */
export function actLevelUps(result: Record<string, unknown>): number {
  if (!result || typeof result !== 'object') return 0;
  if (result.success === false) return 0;
  const rewards = result.rewards as { levelUps?: unknown } | null | undefined;
  const use = result.use as { levelUps?: unknown } | null | undefined;
  for (const value of [rewards?.levelUps, result.levelUps, use?.levelUps]) {
    const count = Number(value ?? 0);
    if (Number.isFinite(count) && count > 0) return count;
  }
  return 0;
}

export function cueForEvent(event: { type?: string; reason?: string }): string | null {
  if (!event) return null;
  if (event.type === 'loot') return 'reward.loot';
  if (event.type === 'achievement') return 'reward.good';
  return null;
}

export default {
  CUES,
  cues: CUES,
  playCue,
  playSound,
  play,
  triggerCue,
  emitCue,
  unlockAudio,
  unlockSound,
  unlock,
  unlockAudioContext,
  readSoundPrefs,
  readPrefs,
  getSoundPrefs,
  soundPrefs,
  toastCue,
  cueForToast,
  soundForToast,
  resetSoundForTests,
  getAudioContext,
  getMasterGain,
};