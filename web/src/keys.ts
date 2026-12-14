/**
 * Batch 61 — every shortcut in one place.
 *
 * Before this file each panel carried its own `keydown` listener, its own focus
 * guard and its own wording in Settings, and the three lists had drifted apart.
 * The registry below is the single source: the handlers look their key up here,
 * and the help overlay and the Settings panel print the same rows. A key with no
 * label cannot compile into the list, and a handler cannot invent a key that the
 * list does not name.
 *
 * Nothing here grants anything. Each key calls the same client function its
 * button already calls; the server still validates, the busy guard still holds
 * and every cooldown is untouched.
 */
import type { TabId } from './game-types.ts';

/** Where a key is answered. The overlay prints these groups in this order. */
export type KeyContext = 'global' | 'nav' | 'combat' | 'arena' | 'modal';

export interface Shortcut {
  /** Stable id, unique across the registry. */
  id: string;
  context: KeyContext;
  /** The keys exactly as printed to the player. */
  keys: string[];
  /** The `KeyboardEvent.key` values this entry answers to. */
  on: string[];
  /** Plain words, never a key name alone. */
  label: string;
  /** The command a handler sends; a panel maps it to its own button's call. */
  action?: string;
}

export const CONTEXT_TITLES: Record<KeyContext, string> = {
  global: 'Anywhere',
  nav: 'Moving between screens',
  combat: 'In a fight',
  arena: 'In an arena bout',
  modal: 'In the result dialog',
};

export const CONTEXT_NOTES: Partial<Record<KeyContext, string>> = {
  global: 'Nothing here fires while you are typing in a box, and every one of them can be switched off in Settings.',
  nav: 'Press g first, then the letter shown beside the panel.',
};

/** `g` then one of these letters opens that panel. One letter per panel. */
export const NAV_KEYS: { letter: string; tab: TabId; label: string }[] = [
  { letter: 'a', tab: 'abilities', label: 'Abilities' },
  { letter: 'b', tab: 'bounties', label: 'Bounties' },
  { letter: 'c', tab: 'character', label: 'Character' },
  { letter: 'd', tab: 'daily', label: 'Daily' },
  { letter: 'e', tab: 'market', label: 'Market' },
  { letter: 'f', tab: 'factions', label: 'Factions' },
  { letter: 'g', tab: 'guild', label: 'Guild' },
  { letter: 'h', tab: 'housing', label: 'Housing' },
  { letter: 'i', tab: 'inventory', label: 'Inventory' },
  { letter: 'j', tab: 'arena', label: 'Arena' },
  { letter: 'k', tab: 'cosmetics', label: 'Cosmetics' },
  { letter: 'l', tab: 'rankings', label: 'Rankings' },
  { letter: 'm', tab: 'map', label: 'World Map' },
  { letter: 'n', tab: 'notes', label: "What's New" },
  { letter: 'o', tab: 'goals', label: 'Ambitions' },
  { letter: 'p', tab: 'pass', label: 'Pass' },
  { letter: 'q', tab: 'quests', label: 'Quests' },
  { letter: 'r', tab: 'raids', label: 'Raids' },
  { letter: 's', tab: 'social', label: 'People' },
  { letter: 't', tab: 'trade', label: 'Direct Trade' },
  { letter: 'u', tab: 'codex', label: 'Codex' },
  { letter: 'v', tab: 'achievements', label: 'Achievements' },
  { letter: 'w', tab: 'world', label: 'World' },
  { letter: 'x', tab: 'crossboss', label: 'Rifts' },
  { letter: 'y', tab: 'party', label: 'Party' },
  { letter: 'z', tab: 'settings', label: 'Settings' },
];

const NAV_SHORTCUTS: Shortcut[] = NAV_KEYS.map((entry) => ({
  id: `nav-${entry.tab}`,
  context: 'nav' as const,
  keys: ['g', entry.letter],
  on: [entry.letter],
  label: entry.label,
  action: `goto:${entry.tab}`,
}));

export const SHORTCUTS: Shortcut[] = [
  {
    id: 'help',
    context: 'global',
    keys: ['?'],
    on: ['?'],
    label: 'Show or hide this list of keys',
  },
  {
    id: 'search',
    context: 'global',
    keys: ['/'],
    on: ['/'],
    label: 'Jump to the search box, where the panel has one',
  },
  {
    id: 'close',
    context: 'global',
    keys: ['Esc'],
    on: ['Escape'],
    label: 'Close a dialog, or clear a search box',
  },
  {
    id: 'nav-chord',
    context: 'nav',
    keys: ['g', 'letter'],
    on: [],
    label: 'Open a panel: press g, then the letter beside it',
  },
  ...NAV_SHORTCUTS,
  {
    id: 'nav-along',
    context: 'nav',
    keys: ['←', '→'],
    on: ['ArrowLeft', 'ArrowRight'],
    label: 'Move along the top bar',
  },
  {
    id: 'nav-into',
    context: 'nav',
    keys: ['↑', '↓'],
    on: ['ArrowUp', 'ArrowDown'],
    label: 'Open a category, or move through its items',
  },
  {
    id: 'nav-ends',
    context: 'nav',
    keys: ['Home', 'End'],
    on: ['Home', 'End'],
    label: 'Jump to the first or the last item in the bar',
  },
  {
    id: 'combat-attack',
    context: 'combat',
    keys: ['1'],
    on: ['1'],
    label: 'Attack',
    action: 'attack',
  },
  {
    id: 'combat-heavy',
    context: 'combat',
    keys: ['2'],
    on: ['2'],
    label: 'Heavy attack',
    action: 'heavy',
  },
  {
    id: 'combat-guard',
    context: 'combat',
    keys: ['3'],
    on: ['3'],
    label: 'Guard',
    action: 'guard',
  },
  {
    id: 'combat-evade',
    context: 'combat',
    keys: ['4'],
    on: ['4'],
    label: 'Evade',
    action: 'evade',
  },
  {
    id: 'combat-repeat',
    context: 'combat',
    keys: ['R'],
    on: ['r', 'R'],
    label: 'Repeat the last action',
    action: 'repeat',
  },
  {
    id: 'arena-attack',
    context: 'arena',
    keys: ['1'],
    on: ['1'],
    label: 'Attack',
    action: 'attack',
  },
  {
    id: 'arena-heavy',
    context: 'arena',
    keys: ['2'],
    on: ['2'],
    label: 'Heavy attack',
    action: 'heavy',
  },
  {
    id: 'arena-guard',
    context: 'arena',
    keys: ['3'],
    on: ['3'],
    label: 'Guard',
    action: 'guard',
  },
  {
    id: 'arena-evade',
    context: 'arena',
    keys: ['4'],
    on: ['4'],
    label: 'Evade',
    action: 'evade',
  },
  {
    id: 'arena-close',
    context: 'arena',
    keys: ['Esc'],
    on: ['Escape'],
    label: 'Close the bout summary',
    action: 'close-summary',
  },
  {
    id: 'modal-close',
    context: 'modal',
    keys: ['Esc'],
    on: ['Escape'],
    label: 'Close the dialog',
    action: 'close',
  },
  {
    id: 'modal-again',
    context: 'modal',
    keys: ['Enter'],
    on: ['Enter'],
    label: 'Fight the same enemy again',
    action: 'again',
  },
];

/** The registry in the order the overlay prints it. */
export const SHORTCUT_GROUPS: { context: KeyContext; title: string; note?: string; rows: Shortcut[] }[] = (
  ['global', 'nav', 'combat', 'arena', 'modal'] as KeyContext[]
)
  .map((context) => ({
    context,
    title: CONTEXT_TITLES[context],
    note: CONTEXT_NOTES[context],
    rows: SHORTCUTS.filter((entry) => entry.context === context),
  }))
  .filter((group) => group.rows.length > 0);

/** The context the overlay opens on. */
export const ALL_SHORTCUTS: readonly Shortcut[] = SHORTCUTS;

/**
 * One guard for every listener: no shortcut fires from a box that takes text.
 * Buttons are not text boxes, so a focused button keeps its own Enter behaviour.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.tagName !== 'string') return false;
  const tag = element.tagName.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return element.isContentEditable === true;
}

/**
 * WCAG 2.1.4: a single-character shortcut must be switchable off. Control keys
 * (Esc, the arrows, Enter, Home, End) are not single-character shortcuts, so they
 * keep working even when the switch is off.
 */
export function keyAllowed(key: string, singleKeys: boolean): boolean {
  if (singleKeys) return true;
  return key.length > 1;
}

/** The action a key sends in a context, or null when that key does nothing here. */
export function actionForKey(context: KeyContext, key: string): string | null {
  const hit = SHORTCUTS.find(
    (entry) => entry.context === context && entry.action !== undefined && entry.on.some((name) => name === key),
  );
  return hit?.action ?? null;
}

/** Every action registered for a context, for the panels that wire them up. */
export function actionsIn(context: KeyContext): string[] {
  return SHORTCUTS.filter((entry) => entry.context === context && entry.action !== undefined).map(
    (entry) => entry.action as string,
  );
}

export function shortcutFor(context: KeyContext, action: string): Shortcut | null {
  return SHORTCUTS.find((entry) => entry.context === context && entry.action === action) ?? null;
}

/** How long `g` waits for its letter. */
export const CHORD_WINDOW_MS = 1000;

export interface ChordStep {
  /** `g` was pressed: the chord is waiting for a letter. */
  pending: boolean;
  /** The letter that completed the chord, lower case. */
  letter: string | null;
  /** An open chord was dropped by this press. */
  cancelled: boolean;
}

/**
 * The `g` chord, as a pure step so it can be tested without a browser. `pendingAt`
 * is when the last `g` was pressed, or null when no chord is open.
 */
export function pressChord(
  key: string,
  pendingAt: number | null,
  at: number,
  windowMs = CHORD_WINDOW_MS,
): ChordStep {
  // A second g inside an open window is the guild letter, not a fresh window.
  if (key === 'g' || key === 'G') {
    const live = pendingAt !== null && at - pendingAt <= windowMs;
    return live
      ? { pending: false, letter: 'g', cancelled: false }
      : { pending: true, letter: null, cancelled: false };
  }
  if (pendingAt === null) return { pending: false, letter: null, cancelled: false };
  if (at - pendingAt > windowMs) return { pending: false, letter: null, cancelled: true };
  if (!/^[a-z]$/i.test(key)) return { pending: false, letter: null, cancelled: true };
  return { pending: false, letter: key.toLowerCase(), cancelled: false };
}

/** The panel a chord letter opens. */
export function navTargetFor(letter: string): TabId | null {
  return NAV_KEYS.find((entry) => entry.letter === letter.toLowerCase())?.tab ?? null;
}

/**
 * The open panel's own search box, or null where it has none. The stage is the
 * panel area; the side rail and the header are skipped.
 */
export function panelSearchInput(root?: ParentNode | null): HTMLInputElement | null {
  const scope = root ?? document.querySelector('main.stage');
  return scope?.querySelector<HTMLInputElement>('input[type="search"]') ?? null;
}

/** Focus that box. Focusing first would let the `/` land inside it, so the
 *  caller stops the key before it calls this. */
export function focusPanelSearch(root?: ParentNode | null): boolean {
  const input = panelSearchInput(root);
  if (!input) return false;
  input.focus();
  return true;
}
