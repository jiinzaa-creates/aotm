/**
 * Keys that tell the truth.
 *
 * The promises under test:
 *   * no shortcut fires from a box that takes text, including a contentEditable;
 *   * with single-key shortcuts switched off every bare key is inert, while Esc
 *     and the arrows still work (WCAG 2.1.4);
 *   * `g` then a letter opens that panel, the window closes on its own, and one
 *     letter per panel covers every panel a chord can reach;
 *   * the registry is the only list: every row has a label and keys, ids are
 *     unique, and no key is claimed twice in one context.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHORD_WINDOW_MS,
  NAV_KEYS,
  SHORTCUTS,
  actionForKey,
  focusPanelSearch,
  isTypingTarget,
  keyAllowed,
  navTargetFor,
  pressChord,
} from '../web/src/keys.ts';

const element = (tagName: string, extra: Record<string, unknown> = {}) =>
  ({ tagName, ...extra }) as unknown as EventTarget;

test('a box that takes text never answers a shortcut', () => {
  assert.equal(isTypingTarget(element('INPUT')), true);
  assert.equal(isTypingTarget(element('TEXTAREA')), true);
  assert.equal(isTypingTarget(element('SELECT')), true);
  // A contentEditable region is a text box without being an input.
  assert.equal(isTypingTarget(element('DIV', { isContentEditable: true })), true);
  // The chat composer and search boxes are inputs, so they are covered above.
  assert.equal(isTypingTarget(element('DIV')), false);
  assert.equal(isTypingTarget(element('BUTTON')), false);
  assert.equal(isTypingTarget(null), false);
});

test('the off switch silences single keys and leaves control keys alive', () => {
  for (const key of ['1', '2', '3', '4', 'r', 'R', 'g', '/', '?', 'w']) {
    assert.equal(keyAllowed(key, false), false, `${key} must be inert when the switch is off`);
    assert.equal(keyAllowed(key, true), true, `${key} must work when the switch is on`);
  }
  for (const key of ['Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter', 'Tab']) {
    assert.equal(keyAllowed(key, false), true, `${key} is not a single-character shortcut`);
  }
});

test('every single-character key in the registry is behind the off switch', () => {
  const singleChar = SHORTCUTS.filter((entry) => entry.on.some((key) => key.length === 1));
  assert.ok(singleChar.length > 0);
  for (const entry of singleChar) {
    for (const key of entry.on.filter((name) => name.length === 1)) {
      assert.equal(keyAllowed(key, false), false, `${entry.id} (${key}) must be inert`);
    }
  }
});

test('g then a letter opens that panel, and the window closes by itself', () => {
  const start = 10_000;
  const open = pressChord('g', null, start);
  assert.deepEqual(open, { pending: true, letter: null, cancelled: false });

  // The letter lands inside the window.
  const done = pressChord('w', start, start + 400);
  assert.deepEqual(done, { pending: false, letter: 'w', cancelled: false });
  assert.equal(navTargetFor('w'), 'world');

  // Waiting too long drops the chord instead of acting on a stale press.
  const late = pressChord('w', start, start + CHORD_WINDOW_MS + 1);
  assert.deepEqual(late, { pending: false, letter: null, cancelled: true });
  assert.equal(CHORD_WINDOW_MS, 1000);

  // A letter with no g in front of it is not a chord.
  const stray = pressChord('w', null, start);
  assert.deepEqual(stray, { pending: false, letter: null, cancelled: false });

  // A second g inside the window is the guild letter, not a restart.
  const twice = pressChord('g', start, start + 300);
  assert.deepEqual(twice, { pending: false, letter: 'g', cancelled: false });
  assert.equal(navTargetFor('g'), 'guild');

  // A non-letter cancels an open chord and does nothing else.
  const escape = pressChord('Escape', start, start + 200);
  assert.equal(escape.cancelled, true);
  assert.equal(escape.letter, null);
});

test('one letter per panel, and every panel a chord can reach is mapped', () => {
  const letters = NAV_KEYS.map((entry) => entry.letter);
  assert.equal(new Set(letters).size, letters.length, 'two panels cannot share a letter');
  for (const letter of letters) assert.match(letter, /^[a-z]$/);
  const tabs = NAV_KEYS.map((entry) => entry.tab);
  assert.equal(new Set(tabs).size, tabs.length, 'a panel is listed once');
  // The admin screen is not a chord: it is gated by role.
  assert.equal(navTargetFor('§'), null);
  assert.ok(!tabs.includes('admin' as never));
  // The overlay and Settings print the panel name next to the letter.
  for (const entry of NAV_KEYS) assert.ok(entry.label.trim().length > 0);
});

test('the registry is complete and cannot name the same key twice', () => {
  const ids = SHORTCUTS.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');

  for (const entry of SHORTCUTS) {
    assert.ok(entry.label.trim().length > 0, `${entry.id} has no label`);
    assert.ok(entry.keys.length > 0, `${entry.id} prints no key`);
    assert.ok(entry.on.length > 0 || entry.id === 'nav-chord', `${entry.id} answers to nothing`);
  }

  for (const context of ['global', 'nav', 'combat', 'arena', 'modal'] as const) {
    const claimed = SHORTCUTS.filter((entry) => entry.context === context).flatMap((entry) => entry.on);
    const printable = claimed.filter((key) => key.length === 1);
    assert.equal(new Set(printable).size, printable.length, `a key is claimed twice in ${context}`);
  }
});

test('the handlers read their keys from the registry', () => {
  assert.equal(actionForKey('combat', '1'), 'attack');
  assert.equal(actionForKey('combat', '2'), 'heavy');
  assert.equal(actionForKey('combat', '3'), 'guard');
  assert.equal(actionForKey('combat', '4'), 'evade');
  assert.equal(actionForKey('combat', 'r'), 'repeat');
  assert.equal(actionForKey('combat', 'R'), 'repeat');
  assert.equal(actionForKey('arena', '2'), 'heavy');
  assert.equal(actionForKey('arena', 'Escape'), 'close-summary');
  assert.equal(actionForKey('modal', 'Enter'), 'again');
  assert.equal(actionForKey('modal', 'Escape'), 'close');
  // Nothing outside a fight answers combat keys, and no key answers twice.
  assert.equal(actionForKey('global', '1'), null);
  assert.equal(actionForKey('combat', '9'), null);
  assert.equal(actionForKey('nav', '1'), null);
});

test('the search shortcut finds nothing where a panel has no search', () => {
  const empty = { querySelector: () => null } as unknown as ParentNode;
  assert.equal(focusPanelSearch(empty), false);
  let focused = false;
  const withSearch = {
    querySelector: () => ({ focus: () => (focused = true) }),
  } as unknown as ParentNode;
  assert.equal(focusPanelSearch(withSearch), true);
  assert.equal(focused, true);
});
