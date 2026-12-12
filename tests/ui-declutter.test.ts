/**
 * Batch 24 — whole-game de-clutter.
 *
 * The owner's sheet showed every panel at the same weight, a right rail of five
 * cards competing with the main panel, a top bar of eight readouts, and a gold
 * figure that ran into the next label. These tests lock the shipped contract of
 * the fix: one spacing scale, three type levels, a measured game column, a tabbed
 * right rail, a top bar that reads in one glance, and a stat row that cannot
 * collide. They also guard the earlier batches this pass must not break.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const CSS = readFileSync('web/src/styles.css', 'utf8');
const SHELL = readFileSync('web/src/screens/GameShell.tsx', 'utf8');
const SHEET = readFileSync('web/src/panels/Character.tsx', 'utf8');
const SHEET_CSS = readFileSync('web/src/panels/Character.css', 'utf8');
const AVATAR_CSS = readFileSync('web/src/components/avatar.css', 'utf8');

/** The declarations of one exact rule, e.g. `.panel`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^${escaped} \\{`, 'm').exec(css);
  assert.ok(match, `styles.css has no ${selector} rule`);
  const start = match.index + match[0].length;
  const end = css.indexOf('}', start);
  assert.ok(end > start, `the ${selector} rule is not closed`);
  return css.slice(start, end);
}

/** The declarations of one custom property in :root. */
function token(name: string): string {
  const match = new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm').exec(CSS);
  assert.ok(match, `:root has no ${name} token`);
  return match[1]!.trim();
}

/** One media block, from its opening line to its matching close. */
function media(query: string): string {
  const start = CSS.indexOf(`@media ${query}`);
  assert.ok(start >= 0, `styles.css has no @media ${query} block`);
  const open = CSS.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < CSS.length; i += 1) {
    if (CSS[i] === '{') depth += 1;
    if (CSS[i] === '}') {
      depth -= 1;
      if (depth === 0) return CSS.slice(open, i);
    }
  }
  assert.fail(`the @media ${query} block is not closed`);
}

/** The header markup of the game shell, without the rest of the page. */
const HEADER = SHELL.slice(SHELL.indexOf('<header className="world-header">'), SHELL.indexOf('</header>'));
/** The right rail markup of the game shell. */
const ASIDE = SHELL.slice(SHELL.indexOf('<aside className="side"'), SHELL.indexOf('</aside>'));

test('one spacing scale drives padding, gaps and section margins', () => {
  assert.deepEqual(
    ['--sp-1', '--sp-2', '--sp-3', '--sp-4', '--sp-5', '--sp-6'].map(token),
    ['4px', '8px', '12px', '16px', '24px', '32px'],
    'the scale is 4 / 8 / 12 / 16 / 24 / 32',
  );
  assert.match(rule(CSS, '.panel'), /padding:\s*var\(--sp-4\)/, 'panels pad on the scale');
  assert.match(rule(CSS, '.panel-head'), /margin-bottom:\s*var\(--sp-3\)/, 'a panel head sits on the scale');
  assert.match(rule(CSS, '.game-body'), /gap:\s*var\(--sp-4\)/, 'panels stand apart on the scale');
  assert.match(rule(CSS, '.side-card'), /padding:\s*var\(--sp-4\)/, 'rail cards use the same padding');
});

test('three type levels, and only three', () => {
  assert.equal(token('--fs-panel'), '17px', 'the panel title level is 17px');
  assert.equal(token('--fs-body'), '14.5px', 'the body level is 14.5px');
  assert.equal(token('--fs-label'), '10.5px', 'the label level is 10.5px');
  const screen = token('--fs-screen');
  const floor = Number(/clamp\(([\d.]+)rem/.exec(screen)?.[1]);
  assert.ok(Number.isFinite(floor) && floor * 16 > 17, 'the screen title is clearly the biggest level');
  assert.match(rule(CSS, '.panel-title'), /font-size:\s*var\(--fs-panel\)/);
  assert.match(rule(CSS, '.panel-headline h1'), /font-size:\s*var\(--fs-screen\)/);
  assert.match(rule(CSS, '.kicker'), /font-size:\s*var\(--fs-label\)/);
  assert.match(rule(CSS, 'body'), /font-size:\s*var\(--fs-body\)/, 'the body level is the default');
});

test('the game column sits in a centred measure', () => {
  const body = rule(CSS, '.game-body');
  assert.match(body, /max-width:\s*var\(--measure\)/, 'the column stops stretching edge to edge');
  assert.match(body, /margin-inline:\s*auto/, 'and it is centred');
  assert.match(body, /width:\s*100%/, 'the column fills the page up to that measure');
  assert.match(rule(CSS, '.world-header'), /var\(--measure\)/, 'the top bar lines up with the column');
});

test('the top bar reads in one glance', () => {
  assert.match(HEADER, /label="HP"/, 'health stays in the bar');
  assert.match(HEADER, /label="EN"/, 'energy stays in the bar');
  assert.match(HEADER, /header-gold/, 'gold stays in the bar');
  assert.match(HEADER, /header-level/, 'the level stays in the bar');
  assert.match(HEADER, /header-avatar/, 'the avatar stays in the bar');
  assert.ok(!HEADER.includes('header-xp'), 'the XP bar and percent left the bar');
  assert.ok(!HEADER.includes('header-count'), 'the online count left the bar');
  assert.doesNotMatch(HEADER, /label="ST"/, 'stamina left the bar');
  assert.doesNotMatch(HEADER, /socket-dot/, 'the connection dot left the bar for the chat tab');
});

test('the right rail is one tab group that defaults to the summary', () => {
  assert.match(SHELL, /useUiPref<SideTab>\('side\.tab', 'you'\)/, 'the summary is the default tab');
  assert.equal((ASIDE.match(/role="tab"/g) ?? []).length, 3, 'You, World and Chat are the only tabs');
  assert.equal((ASIDE.match(/className="side-tab"/g) ?? []).length, 3, 'three tab buttons');
  assert.match(ASIDE, /aria-selected=\{sideTab === 'you'\}/);
  // Every old card is still reachable, one tab away.
  assert.match(ASIDE, /sideTab === 'you' && \(\s*<section className="side-card">/, 'the summary is in You');
  assert.match(ASIDE, /sideTab === 'world'/, 'the world tab exists');
  assert.match(ASIDE, /sideTab === 'chat' && <ChatRoom game=\{game\} \/>/, 'chat stays one click away');
  assert.match(ASIDE, /worldboss-card/, 'the world boss moved, it did not vanish');
  assert.match(ASIDE, /presence-card/, 'nearby players moved, they did not vanish');
  assert.match(ASIDE, /pinnedQuest/, 'the quest tracker moved, it did not vanish');
  // Activity still signals while a tab is closed.
  assert.match(ASIDE, /className="side-dot"/, 'a dot marks a waiting tab');
  assert.match(SHELL, /const chatUnread = sideTab === 'chat' \? 0 : Math\.max\(0, game\.chat\.length - chatSeen\)/);
});

test('the top bar readouts live on in the summary card', () => {
  assert.match(SHELL, /experience · \$\{xpPercent\}%/, 'XP percent is in the summary card');
  assert.match(SHELL, /\{state\.onlineCount\} online/, 'the online count is in the summary card');
  assert.match(SHELL, /label="stamina"/, 'stamina is in the summary card');
});

test('the stat row cannot collide, whatever the numbers', () => {
  const stats = rule(CSS, '.sheet-stats');
  assert.match(stats, /grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/, 'four equal tracks that may shrink');
  assert.match(stats, /gap:\s*var\(--sp-3\)/, 'the cells keep a real gap');
  assert.match(rule(CSS, '.sheet-stats > div'), /min-width:\s*0/, 'a cell may shrink below its content');
  const value = rule(CSS, '.sheet-stats strong');
  assert.match(value, /white-space:\s*nowrap/, 'a figure stays on one line');
  assert.match(value, /text-overflow:\s*ellipsis/, 'a long figure shortens instead of overlapping');
  assert.match(value, /overflow:\s*hidden/);
});

test('fewer nested borders: empty slots and stat tiles go quiet', () => {
  assert.doesNotMatch(rule(CSS, '.equip-slot'), /dashed/, 'an empty slot is not a dashed box');
  assert.match(rule(CSS, '.attr-tile'), /border:\s*1px solid transparent/, 'a stat tile has no visible frame');
  assert.match(rule(CSS, '.equip-item'), /border-left:\s*2px solid currentColor/, 'rarity colour carries the signal');
  assert.match(SHEET_CSS, /grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/, 'nine slots sit in a 3 × 3 grid');
});

test('small screens: one column, the rail behind the same tabs', () => {
  const narrow = media('(max-width: 1080px)');
  assert.match(narrow, /\.game-body \{\s*grid-template-columns:\s*1fr;/, 'the body is one column');
  assert.match(narrow, /\.side \{\s*position: static;\s*display: flex;/, 'the rail stacks under the panel');
  const phone = media('(max-width: 720px)');
  assert.match(phone, /\.side-tab \{\s*min-height: 44px;/, 'the tabs are a real tap target on a phone');
  assert.match(rule(CSS, '.side-tab'), /min-height:\s*40px/, 'and 40px at the smallest desktop width');
  assert.match(rule(CSS, '.side-tab:focus-visible'), /outline:\s*2px solid var\(--accent\)/, 'focus stays visible');
});

test('Batch 7 equip and unequip is untouched', () => {
  assert.match(SHEET, /\/api\/inventory\/unequip/, 'one tap still unequips');
  assert.match(SHEET, /className="btn tiny ghost equip-unequip"/);
  const slots = /const SLOT_ORDER = \[([^\]]+)\]/.exec(SHEET)?.[1];
  assert.ok(slots, 'the sheet names its equipment slots');
  assert.equal(slots.split(',').length, 9, 'all nine slots are still on the sheet');
  for (const stat of ['power', 'gearScore', 'gold']) {
    assert.ok(SHEET.includes(`character.${stat}`), `${stat} is still visible`);
  }
});

test('Batches 22 and 23 survive the pass', () => {
  assert.match(SHEET, /\/api\/appearance/, 'the Mirror still saves');
  assert.match(SHEET, /size="lg"/, 'the sheet keeps the large portrait');
  assert.match(SHEET, /<AvatarCard avatar=\{avatar \?\? selfAvatar/, 'the sheet still reads the real layered avatar');
  assert.match(AVATAR_CSS, /#07070d/, 'the dark portrait plate is still there');
  assert.match(AVATAR_CSS, /mix-blend-mode:\s*soft-light/, 'the soft skin tint is still there');
});

test('nothing left the navigation', () => {
  const nav = SHELL.slice(SHELL.indexOf('const NAV_GROUPS'), SHELL.indexOf('const NAV: NavItem[]'));
  const labels = [...nav.matchAll(/label: '([^']+)'/g)].map((match) => match[1]);
  for (const label of [
    'World',
    'World Map',
    'Quests',
    'Rifts',
    'Character',
    'Inventory',
    'Abilities',
    'Cosmetics',
    'Housing',
    'Pass',
    'Daily',
    'Achievements',
    'Ambitions',
    'Market',
    'People',
    'Party',
    'Guild',
    'Factions',
    'Arena',
    'Rankings',
    'Raids',
    'Codex',
    'Settings',
    'Admin',
  ]) {
    assert.ok(labels.includes(label), `${label} is still a tab`);
  }
});

test('every screen still renders through one Panel', () => {
  // Presentation only: a screen is de-cluttered by the shared panel, spacing and
  // type rules, never by hiding a whole panel.
  const panels = [...SHELL.matchAll(/case '([a-z]+)':\s*\n\s*return <(\w+)Panel/g)].map((match) => match[1]);
  assert.ok(panels.length >= 24, `all ${panels.length} panels are still routed`);
});
