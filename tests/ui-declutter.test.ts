/**
 * Batch 24 — whole-game de-clutter. Extended in Batch 26 for the top bar.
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
const TOPNAV = readFileSync('web/src/components/TopNav.tsx', 'utf8');
const SHEET = readFileSync('web/src/panels/Character.tsx', 'utf8');
const AVATAR = readFileSync('web/src/components/AvatarCard.tsx', 'utf8');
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
  assert.match(
    rule(CSS, '.game-header'),
    /--gutter:\s*max\(var\(--sp-4\), calc\(\(100% - var\(--measure\)\)/,
    'the top bar lines up with the column',
  );
  assert.match(
    rule(CSS, '.world-header'),
    /padding:\s*var\(--sp-3\) var\(--gutter\)/,
    'the status row uses that gutter',
  );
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
  assert.match(SHELL, /onlineCountText\(game\.socketStatus, game\.online\)/, 'the online count is in the summary card');
  assert.match(SHELL, /label="stamina"/, 'stamina is in the summary card');
});

test('a hero number is never cut and never overlaps', () => {
  const stats = rule(CSS, '.sheet-stats');
  assert.match(stats, /display:\s*flex/, 'the hero row is a flex row');
  assert.match(stats, /flex-wrap:\s*wrap/, 'a row that runs out of space wraps, it does not squeeze');
  assert.match(stats, /gap:\s*var\(--sp-3\)/, 'the cells keep a real gap');
  const cell = rule(CSS, '.sheet-stats > div');
  assert.match(cell, /flex:\s*1 1 115px/, 'four cells share one row on a wide sheet');
  assert.match(cell, /min-width:\s*min-content/, 'a cell can never be narrower than its own figure');
  const value = rule(CSS, '.sheet-stats strong');
  // Batch 24 traded a collision for an unreadable "125,…"; Batch 25 traded it
  // for a figure broken over two lines ("125,7" over "53"). All three are banned.
  assert.doesNotMatch(value, /text-overflow:\s*ellipsis/, 'an ellipsis hides the player own gold');
  assert.doesNotMatch(value, /overflow:\s*hidden/, 'hidden overflow is the same cut');
  assert.doesNotMatch(
    value,
    /break-word|overflow-wrap:\s*anywhere/,
    'a break in the middle of a figure is a wrong number',
  );
  assert.match(value, /white-space:\s*nowrap/, 'the figure holds one line');
  // The sheet trusts the fields, so the whole value reaches the DOM.
  assert.match(SHEET, /<strong className="mono big">\{character\.power\}<\/strong>/, 'power is printed whole');
  assert.match(
    SHEET,
    /<strong className="mono big gold">\{character\.gold\.toLocaleString\(\)\}<\/strong>/,
    'gold is printed whole',
  );
});

test('every hero number holds one line, with its label, at every width', () => {
  // Batch 26 addendum: the owner read "125,7" over "53", and "54843" over "0".
  // A figure is one token, so each cell is floored at the width of its content.
  const value = rule(CSS, '.sheet-stats strong');
  assert.match(value, /font-variant-numeric:\s*tabular-nums/, 'digits keep one width');
  assert.match(value, /line-height:\s*1\.15/, 'a single line sets the cell height');
  assert.match(value, /white-space:\s*nowrap/, 'the figure cannot break in the middle');
  assert.match(rule(CSS, '.sheet-stats span'), /white-space:\s*nowrap/, 'the label stays on one line too');
  // The mechanism works in every browser: no container query decides this.
  assert.doesNotMatch(rule(CSS, '.sheet-stats'), /container-type/, 'the row does not wait for a container query');
  assert.ok(!CSS.includes('@container (max-width: 560px)'), 'no container query holds the four figures');
  // Two figures share a phone row, and the figure steps down a little.
  const phone = media('(max-width: 720px)');
  assert.match(
    phone,
    /\.sheet-stats > div \{\s*flex-basis:\s*calc\(50% - var\(--sp-2\)\);\s*\}/,
    'two cells share one phone row',
  );
  assert.match(phone, /\.sheet-stats strong \{\s*font-size:\s*1\.125rem;\s*\}/, 'the figure steps down on a phone');
});

test('Batch 27: the four hero labels hold one line, so their values align', () => {
  // The owner read a two-line "POWER RATING", which pushed 548430 a line below
  // the other three values. One line per label puts every value on one baseline.
  const cell = rule(CSS, '.sheet-stats > div');
  assert.match(cell, /display:\s*flex/, 'a cell is a column, not a text box');
  assert.match(cell, /flex-direction:\s*column/, 'the label sits above its figure');
  assert.match(cell, /gap:\s*var\(--sp-1\)/, 'the same 4px gap in every cell');
  assert.match(rule(CSS, '.sheet-stats span'), /white-space:\s*nowrap/, 'no label wraps onto a second line');
  assert.match(rule(CSS, '.sheet-stats strong'), /white-space:\s*nowrap/, 'the figure holds one line');
  // All four labels are still on the sheet, printed once each, in this order.
  const labels = ['power rating', 'gear score', 'gold', 'affinity'];
  const found = labels.map((label) => SHEET.indexOf(`>${label}</span>`));
  assert.ok(
    found.every((at) => at > 0),
    'every hero label is still on the sheet',
  );
  assert.deepEqual(
    [...found].sort((a, b) => a - b),
    found,
    'the labels keep their order, so the values line up under them',
  );
});

test('Batch 27: a small avatar draws the character, not a glyph', () => {
  // The layered look is no longer a md/lg privilege: sm stacks it too.
  assert.match(
    AVATAR,
    /const baseArt = customization\?\.baseArt \?\? avatar\?\.baseArt \?\? null;/,
    'the base is not gated by size',
  );
  assert.match(AVATAR, /const worn = avatar\?\.layers \?\? \[\];/, 'worn layers reach the small card');
  assert.match(AVATAR, /const features = avatar\?\.features \?\? \[\];/, 'species features reach it too');
  // The sigil stays underneath until the base file loads.
  assert.ok(AVATAR.includes('!baseArt || !(baseLoaded || baseComplete)'), 'a missing art file still falls back to the sigil');
  assert.ok(AVATAR.includes('<Glyph name="aura"'), 'and that fallback is the sigil');
  assert.ok(AVATAR.includes('BaseLayer'), 'the old face base is a fallback, not the primary');
  // Batch 52: every face layer is placed by the measured anchor, not by a
  // hardcoded offset, and the placement is one translate plus one uniform scale.
  assert.match(AVATAR, /faceLayerCssFor\(anchor, kind\)/, 'eyes and smile use the measured anchor');
  assert.match(AVATAR, /faceLayerCssFor\(anchor, 'hair'\)/, 'hair uses the measured anchor');
  assert.ok(AVATAR.includes("'--face-transform'"), 'the placement reaches the art as one CSS transform');
  assert.match(AVATAR, /avatar-base-aura-\$\{aura\.style\}/, 'the base aura is CSS, not art');
  // A 38px row would be crowded by chips; they stay at md and lg.
  assert.match(AVATAR, /const chips = size === 'sm' \? \[\] :/, 'the chip row stays on the big cards');
  // Long lists: art below the fold waits, and no layer can shift the row.
  assert.match(AVATAR, /loading="lazy"/, 'a layer below the fold is not fetched');
  assert.match(AVATAR, /decoding="async"/, 'decoding never blocks the row');
  // 38px: crop to head and shoulders instead of shrinking the whole body.
  const small = /^\.avatar-sm \.avatar-portrait \{([^}]*)\}/m.exec(AVATAR_CSS)?.[1] ?? '';
  assert.match(small, /overflow:\s*hidden/, 'the small portrait clips the crop');
  assert.match(
    AVATAR_CSS,
    /\.avatar-sm \.avatar-layer \{[^}]*transform:[^}]*scale\(2\.9\)/s,
    'the small card zooms on the head',
  );
  // The header and the rail read the real profile, not a stub view.
  assert.match(
    SHELL,
    /http<\{ avatar: AvatarView \}>\(`\/api\/profile\/\$\{encodeURIComponent/,
    'the shell reads the own look',
  );
  assert.equal((SHELL.match(/avatar=\{meAvatar\}/g) ?? []).length, 2, 'header and rail share it');
});

test('Batch 26: the navigation is one sticky header at the top', () => {
  const header = rule(CSS, '.game-header');
  assert.match(header, /position:\s*sticky/, 'the header stays with the page');
  assert.match(header, /top:\s*0/, 'it pins to the top');
  assert.match(header, /z-index:\s*30/, 'it rides above the panels');
  assert.doesNotMatch(rule(CSS, '.world-header'), /position:\s*sticky/, 'the status row is not a second sticky bar');
  // The rail left the body, so the panel column takes the freed width.
  assert.match(
    rule(CSS, '.game-body'),
    /grid-template-columns:\s*minmax\(0, 1fr\) 288px/,
    'no nav column is left in the body',
  );
  assert.match(
    media('(max-width: 1280px)'),
    /\.game-body \{\s*grid-template-columns:\s*minmax\(0, 1fr\) 280px;/,
    'the body stays two columns at 1280',
  );
  assert.match(SHELL, /<div className="game-header">/, 'status row and bar share one sticky container');
  assert.ok(!SHELL.includes('className="rail"'), 'the left rail is gone');
  const stuck = SHELL.slice(
    SHELL.indexOf('<div className="game-header">'),
    SHELL.indexOf('<div className="game-body">'),
  );
  assert.match(stuck, /<header className="world-header">/, 'the status row is inside it');
  assert.match(stuck, /<TopNav/, 'the bar is inside it');
});

test('Batch 26: the bar shows categories, and items only inside them', () => {
  assert.match(TOPNAV, /groups\.map\(\(group\) =>/, 'the row maps the categories, not every tab');
  assert.match(TOPNAV, /data-group=\{group\.id\}/, 'one button per category');
  assert.match(TOPNAV, /openGroup\.items\.map\(/, 'the items wait inside the open category');
  assert.match(TOPNAV, /onClick=\{\(\) => go\(item\.id\)\}/, 'one click on an item goes there');
  const nav = SHELL.slice(SHELL.indexOf('const NAV_GROUPS'), SHELL.indexOf('const NAV: NavItem[]'));
  assert.equal((nav.match(/^ {2}\{$/gm) ?? []).length, 6, 'six categories stand in the bar');
  const ids = [...nav.matchAll(/\{ id: '([a-z]+)', label:/g)].map((match) => match[1]);
  assert.equal(ids.length, 27, 'all 27 screens sit inside a category');
  assert.equal(new Set(ids).size, ids.length, 'no screen is listed twice');
  // Every destination opens from its own category, not from the bar itself.
  for (const id of ids) assert.ok(TOPNAV.includes('item.id'), `${id} is reached through its category`);
});

test('Batch 26: the active category and screen follow the hash', () => {
  assert.match(SHELL, /active=\{tab\}/, 'the bar reads the routed screen');
  assert.match(SHELL, /window\.addEventListener\('hashchange'/, 'the hash still drives the screen');
  assert.match(
    TOPNAV,
    /groups\.find\(\(group\) => group\.items\.some\(\(item\) => item\.id === active\)\)/,
    'the open screen names its category',
  );
  assert.match(TOPNAV, /hereGroup\?\.id === group\.id \? 'current'/, 'that category is marked');
  assert.match(TOPNAV, /aria-current=\{active === item\.id \? 'page' : undefined\}/, 'and the item too');
  assert.match(TOPNAV, /className="topnav-crumb"/, 'the bar names the open screen in words');
});

test('Batch 26: badges close with the category and open with the item', () => {
  assert.match(TOPNAV, /\{waiting > 0 && !isOpen && \(/, 'a closed category carries the count');
  assert.match(TOPNAV, /\{badge > 0 && \(/, 'the open item carries its own count');
  assert.match(TOPNAV, /aria-label=\{`\$\{waiting\} waiting`\}/, 'the count is spoken, not only coloured');
  assert.match(SHELL, /badges\.quests = state\.quests\.counts\.complete/);
  assert.match(SHELL, /badges\.character = unspent/);
  assert.match(SHELL, /badges\.daily = 1/);
  // Batch 61 moved the rule into one predicate, so the bar and the g-chord
  // cannot disagree about what a fight locks.
  assert.match(SHELL, /isDisabled=\{\(item\) => navClosed\(item\.id\)\}/, 'a fight still locks the bar');
  assert.match(SHELL, /const navClosed = useCallback\(\(id: TabId\) => inCombat && id !== 'world'/, 'one rule locks it');
});

test('Batch 26: the bar is keyboard driven', () => {
  assert.match(TOPNAV, /event\.key === 'Escape'/, 'Esc closes the open category');
  assert.match(TOPNAV, /\.topnav-btn\[data-group=/, 'and focus returns to that category');
  assert.match(TOPNAV, /event\.key === 'ArrowDown'/, 'the arrow keys walk the bar');
  assert.match(TOPNAV, /aria-expanded=\{isOpen\}/, 'a category says whether it is open');
  assert.match(TOPNAV, /aria-controls=\{`topnav-\$\{group\.id\}`\}/, 'and which panel it opens');
  assert.match(
    CSS,
    /\.topnav-btn:focus-visible,\s*\n\.topnav-item:focus-visible \{\s*outline: 2px solid var\(--accent\)/,
    'focus stays visible',
  );
});

test('Batch 26: a phone scrolls the bar, never the page', () => {
  const row = rule(CSS, '.topnav-row');
  assert.match(row, /overflow-x:\s*auto/, 'the row scrolls inside itself');
  assert.match(rule(CSS, '.topnav-btn'), /flex:\s*0 0 auto/, 'a category keeps its own width');
  assert.match(rule(CSS, '.topnav-btn'), /white-space:\s*nowrap/, 'a category label never breaks');
  assert.match(rule(CSS, '.topnav-btn'), /min-height:\s*44px/, 'the category is a real tap target');
  const phone = media('(max-width: 720px)');
  assert.match(phone, /\.topnav-menu \{\s*position:\s*static;/, 'the open category expands in place on a phone');
  assert.match(phone, /\.topnav-item \{\s*min-height:\s*44px;/, 'an item is a real tap target');
  assert.match(phone, /max-height:\s*40vh/, 'the open category never eats the viewport');
  assert.match(
    CSS,
    /\.stage > \*,\s*\.panel \{\s*scroll-margin-top:\s*calc\(var\(--header-h\)/,
    'no title hides under the bar',
  );
  assert.ok(Number(/(\d+)px/.exec(token('--header-h'))?.[1]) >= 90, 'the header height is declared');
});

test('the right rail is one card, not a stack of cards', () => {
  const side = rule(CSS, '.side');
  assert.match(side, /border:\s*1px solid var\(--line-soft\)/, 'the rail carries one border');
  assert.match(side, /border-radius:\s*14px/, 'and one rounded frame');
  assert.match(side, /background:\s*#0d0d19/, 'and one panel colour');
  assert.match(side, /gap:\s*0/, 'no gap between the tabs and the content');
  const tabs = rule(CSS, '.side-tabs');
  assert.match(tabs, /border:\s*0/, 'the tab strip is not its own card');
  assert.match(tabs, /border-bottom:\s*1px solid var\(--line-soft\)/, 'it is joined to the content by a rule');
  assert.match(tabs, /border-radius:\s*0/);
  const card = rule(CSS, '.side-card');
  assert.match(card, /border:\s*0/, 'a section inside the rail has no frame');
  assert.match(card, /background:\s*none/);
  assert.match(
    rule(CSS, '.side-card + .side-card'),
    /border-top:\s*1px solid var\(--line-soft\)/,
    'World sections divide, they do not stack',
  );
  assert.match(rule(CSS, '.chat'), /border:\s*0/, 'chat sits inside the same card');
});

test('the two sheet columns are balanced, not stretched', () => {
  assert.match(
    rule(CSS, '.character-grid'),
    /align-items:\s*start/,
    'a short panel does not stretch to match a long one',
  );
  const col = rule(CSS, '.character-col');
  assert.match(col, /display:\s*flex/);
  assert.match(col, /flex-direction:\s*column/);
  assert.match(col, /gap:\s*var\(--sp-4\)/);
  assert.equal((SHEET.match(/className="character-col"/g) ?? []).length, 2, 'the sheet has exactly two columns');
  // Nothing was dropped: every sheet block is still rendered once.
  for (const block of ['title="Attributes"', 'title="Origin & fate"', 'title="Faction"', 'title="Look"']) {
    assert.ok(SHEET.includes(block), `${block} is still on the sheet`);
    assert.equal(
      (SHEET.match(new RegExp(block.replace(/["/]/g, '\\$&'), 'g')) ?? []).length,
      1,
      `${block} is rendered once`,
    );
  }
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
  assert.match(AVATAR_CSS, /\.avatar-layer\.avatar-skin/, 'skin is still a masked layer');
  assert.match(AVATAR_CSS, /mask-image:\s*var\(--avatar-art/, 'the skin mask is still applied');
  assert.doesNotMatch(AVATAR_CSS, /mix-blend-mode:\s*soft-light/, 'the old whole-silhouette wash is gone');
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

test('lore surfaces keep their names and hide locked story text', () => {
  const quests = readFileSync('web/src/panels/Quests.tsx', 'utf8');
  const codex = readFileSync('web/src/panels/Codex.tsx', 'utf8');
  assert.match(quests, /title="Completed"/, 'the Quest journal has a Completed section');
  assert.match(quests, /No completed quests yet/, 'the Completed section has an empty state');
  assert.match(quests, /!quest\.locked && <p className="quest-text">/, 'locked offers hide their story text');
  assert.match(codex, /worldName\(quest\.world\)/, 'Codex quests show the world display name');
  assert.doesNotMatch(codex, /\{quest\.world\}/, 'Codex quests do not show the raw world id');
});

test('every screen still renders through one Panel', () => {
  // Presentation only: a screen is de-cluttered by the shared panel, spacing and
  // type rules, never by hiding a whole panel.
  const panels = [...SHELL.matchAll(/case '([a-z]+)':\s*\n\s*return <(\w+)Panel/g)].map((match) => match[1]);
  assert.ok(panels.length >= 24, `all ${panels.length} panels are still routed`);
});
