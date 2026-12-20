import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  CUES,
  actLevelUps,
  actToastKind,
  getMasterGain,
  playCue,
  readSoundPrefs,
  resetSoundForTests,
  setSoundPrefs,
  unlockAudio,
} from '../web/src/sound.ts';

class MockGain {
  gain = {
    value: 0,
    setValueAtTime() {},
    exponentialRampToValueAtTime() {},
    linearRampToValueAtTime() {},
  };
  connect() {}
}

class MockOscillator {
  type = 'sine';
  frequency = {
    value: 0,
    setValueAtTime() {},
    exponentialRampToValueAtTime() {},
    linearRampToValueAtTime() {},
  };
  connect() {}
  start() {}
  stop() {}
}

class MockFilter {
  type = 'lowpass';
  frequency = { value: 0 };
  Q = { value: 0 };
  connect() {}
}

class MockBuffer {
  length: number;
  constructor(length: number) {
    this.length = length;
  }
  getChannelData() {
    return new Float32Array(this.length);
  }
}

class MockSource {
  buffer: unknown = null;
  connect() {}
  start() {}
  stop() {}
}

class MockAudioContext {
  state = 'running';
  currentTime = 0;
  sampleRate = 44100;
  destination = {};
  created = { oscillators: 0, gains: 0, buffers: 0, sources: 0, filters: 0 };
  resumeCalls = 0;
  resume() {
    this.resumeCalls += 1;
    return Promise.resolve();
  }
  createOscillator() {
    this.created.oscillators += 1;
    return new MockOscillator();
  }
  createGain() {
    this.created.gains += 1;
    return new MockGain();
  }
  createBuffer(_c: number, length: number, _sr: number) {
    this.created.buffers += 1;
    return new MockBuffer(length);
  }
  createBufferSource() {
    this.created.sources += 1;
    return new MockSource();
  }
  createBiquadFilter() {
    this.created.filters += 1;
    return new MockFilter();
  }
}

function withAudioContext(fn: (ctx: MockAudioContext) => void) {
  const original = (globalThis as { AudioContext?: unknown }).AudioContext;
  const ctx = new MockAudioContext();
  (globalThis as { AudioContext?: unknown }).AudioContext = function () {
    return ctx;
  } as unknown;
  resetSoundForTests();
  try {
    fn(ctx);
  } finally {
    (globalThis as { AudioContext?: unknown }).AudioContext = original;
    resetSoundForTests();
  }
}

test('sound is a permanent no-op when AudioContext is missing', () => {
  const original = (globalThis as { AudioContext?: unknown }).AudioContext;
  delete (globalThis as { AudioContext?: unknown }).AudioContext;
  resetSoundForTests();
  try {
    assert.equal(unlockAudio(), false);
    assert.equal(playCue('ui.tap'), false);
  } finally {
    (globalThis as { AudioContext?: unknown }).AudioContext = original;
    resetSoundForTests();
  }
});

test('unlock creates the context only when called', () => {
  withAudioContext((ctx) => {
    assert.equal(playCue('ui.tap'), false, 'nothing plays before unlock');
    assert.equal(unlockAudio(), true);
    assert.ok(ctx.created.gains >= 1, 'master gain created on unlock');
  });
});

test('hidden tab stays silent', () => {
  const doc = { hidden: true } as { hidden: boolean };
  (globalThis as { document?: unknown }).document = doc;
  withAudioContext((ctx) => {
    unlockAudio();
    const oscBefore = ctx.created.oscillators;
    assert.equal(playCue('ui.tap'), false);
    assert.equal(ctx.created.oscillators, oscBefore);
  });
  delete (globalThis as { document?: unknown }).document;
});

test('master off silences everything', () => {
  withAudioContext((ctx) => {
    unlockAudio();
    setSoundPrefs({ master: false });
    const before = ctx.created.oscillators;
    assert.equal(playCue('ui.tap'), false);
    assert.equal(ctx.created.oscillators, before);
  });
});

test('category off silences only that family', () => {
  withAudioContext((ctx) => {
    unlockAudio();
    setSoundPrefs({ combat: false });
    const before = ctx.created.oscillators;
    assert.equal(playCue('combat.hit'), false);
    assert.equal(playCue('ui.tap'), true);
    assert.ok(ctx.created.oscillators > before);
  });
});

test('volume scaling reaches the master gain', () => {
  withAudioContext(() => {
    unlockAudio();
    setSoundPrefs({ volume: 80 });
    playCue('ui.tap');
    const master = getMasterGain();
    assert.ok(master, 'master gain exists');
    assert.ok(Math.abs((master as { gain: { value: number } }).gain.value - 0.4) < 1e-9, 'volume scales master gain');
  });
});

test('coalescing collapses identical cues within 120ms', () => {
  withAudioContext(() => {
    unlockAudio();
    setSoundPrefs({ master: true });
    assert.equal(playCue('ui.tap'), true);
    assert.equal(playCue('ui.tap'), false);
  });
});

test('rate cap drops extras beyond six per second', () => {
  withAudioContext(() => {
    unlockAudio();
    setSoundPrefs({ master: true });
    const cues = ['combat.hit', 'combat.crit', 'combat.hurt', 'reward.loot', 'alert.invite', 'alert.bad'];
    for (const c of cues) assert.equal(playCue(c), true, c);
    assert.equal(playCue('ui.tap'), false, 'seventh cue in the window is dropped');
  });
});

test('every cue is short and quiet', () => {
  for (const [name, spec] of Object.entries(CUES)) {
    assert.ok(spec.duration <= 0.6, `${name} is too long`);
    assert.ok(spec.peakGain <= 0.5, `${name} is too loud`);
    assert.ok(spec.notes.length > 0 || spec.noise, `${name} has no sound`);
  }
});

test('a failed or loss response never resolves to the good-news cue', () => {
  assert.equal(
    actToastKind({ message: 'The enhancement collapses. Ember Blade drops to +4.', success: false }),
    'bad',
    'a collapsed enhancement is a loss, not good news',
  );
  assert.equal(actToastKind({ message: 'The enhancement fails. Ember Blade is unchanged.' }), 'bad');
  assert.equal(actToastKind({ message: 'Set down Old Debt. Its waiting rewards are forfeited.' }), 'bad');
  assert.equal(actToastKind({ message: 'Ember Blade glows and settles at +2.', success: true }), 'good');
});

test('confirmed reward and level-up shapes are read wherever the server sends them', () => {
  const bounty = { message: 'Dusk Hunt claimed: 50 gold and 60 experience. Level 2 reached.', gold: 50, xp: 60, levelUps: 1 };
  assert.equal(actToastKind(bounty), 'loot', 'a top-level bounty reward uses the reward cue');
  assert.equal(actLevelUps(bounty), 1, 'a top-level level-up count fires the level-up cue');
  assert.equal(actLevelUps({ message: 'Quest complete.', rewards: { levelUps: 2 } }), 2);
  assert.equal(actLevelUps({ message: 'You use a tonic.', use: { levelUps: 1 } }), 1);
  assert.equal(actLevelUps({ message: 'The enhancement fails.', success: false, levelUps: 1 }), 0);
});

test('daily claim rewards carry their level-up count so the cue can fire', () => {
  const daily = readFileSync(new URL('../server/game/daily.ts', import.meta.url), 'utf8');
  assert.match(daily, /reward: \{ gold, xp, cosmetic, levelUps: levelResult\.levelUps \}/);
  assert.match(daily, /reward: \{ gold: reward\.gold, xp: reward\.xp, levelUps: levelResult\.levelUps \}/);
});

test('pass claim answers as a reward and useGame sends cues from the shared helpers', () => {
  const routes = readFileSync(new URL('../server/routes.ts', import.meta.url), 'utf8');
  assert.match(
    routes,
    /claimPassTier\(char\.id, body\.tier\);\s*return \{ state: buildState\(char\.id\), message: result\.message, rewards: \{ tier: body\.tier \} \}/,
  );
  const game = readFileSync(new URL('../web/src/useGame.ts', import.meta.url), 'utf8');
  assert.match(game, /actLevelUps\(result\) > 0/, 'level-up cue reads the shared helper');
  assert.match(game, /actToastKind\(result\)/, 'toast cue reads the shared helper');
});

test('mapped toast kinds resolve to a cue or null', async () => {
  const mod = await import('../web/src/sound.ts');
  assert.equal(mod.toastCue('loot', 'x'), 'reward.loot');
  assert.equal(mod.toastCue('bad', 'x'), 'alert.bad');
  assert.equal(mod.toastCue('good', 'x'), 'reward.good');
  assert.equal(typeof mod.toastCue('info', 'you were invited'), 'string');
});