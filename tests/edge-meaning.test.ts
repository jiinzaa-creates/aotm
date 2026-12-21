/**
 * Guard: an edge means the same thing everywhere, and focus stays its own mark.
 *
 * Batch 663. Danger panels and error text use the shared danger token, never a
 * dead --bad fallback. Keyboard focus keeps one outer accent outline, separate
 * from selection rings and rarity borders. A selected ItemCard uses the shared
 * accent ring instead of a second rarity-coloured ring, and rarity tier stripes
 * and daily rung edges keep their word labels. Avatar frames stay player-chosen
 * colour and never read a standing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';
import { BOUNTY_TIERS } from '../server/content/bounties.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

/** The declarations of one exact selector, e.g. `.item-card.selected`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^${escaped} \\{`, 'm').exec(css);
  assert.ok(match, `${selector} has no rule`);
  const start = match.index + match[0].length;
  const end = css.indexOf('}', start);
  assert.ok(end > start, `${selector} rule is not closed`);
  return css.slice(start, end);
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(resolve(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(resolve(ROOT, rel)).isDirectory()) out.push(...sourceFiles(rel));
    else if (rel.endsWith('.css') || rel.endsWith('.tsx')) out.push(rel);
  }
  return out;
}

test('danger edges and errors use the shared danger token, never an undefined --bad fallback', () => {
  const gameplay = read('web/src/panels/gameplay.css');
  assert.match(rule(gameplay, '.danger-zone'), /border:\s*1px solid var\(--danger\);/, 'the danger zone border uses the shared danger token');

  const appearance = read('web/src/components/appearance.css');
  assert.match(
    rule(appearance, '.appearance-mirror-error'),
    /color:\s*var\(--danger\);/,
    'the appearance preview error uses the shared danger text token',
  );

  const root = read('web/src/styles.css');
  assert.match(root, /:root\s*\{[\s\S]*?--danger:\s*#[0-9a-fA-F]{6};/, 'the shared danger token exists');
  assert.doesNotMatch(root, /--bad\s*:/, 'no second danger token is defined');

  for (const file of sourceFiles('web/src')) {
    assert.doesNotMatch(read(file), /var\(--bad\b/, `${file} uses the shared danger token, not a dead --bad reference`);
  }
});

test('keyboard focus stays one outer outline, and every removed outline has a visible focus ring', () => {
  const styles = read('web/src/styles.css');
  assert.match(styles, /^:focus-visible \{\s*outline:\s*2px solid var\(--accent\);\s*outline-offset:\s*2px;\s*\}/m, 'focus is one shared outer outline');
  assert.match(
    styles,
    /^\.high-contrast :focus-visible \{\s*outline-width:\s*3px;\s*outline-offset:\s*3px;\s*\}/m,
    'high contrast strengthens the same focus outline',
  );
  assert.match(
    styles,
    /^input:focus-visible,\s*\ntextarea:focus-visible,\s*\nselect:focus-visible \{\s*outline:\s*2px solid var\(--accent\);\s*outline-offset:\s*2px;\s*\}/m,
    'text fields restore the shared focus outline after the plain focus style',
  );

  const uiCss = read('web/src/ui.css');
  assert.match(
    rule(uiCss, '.ui-search input:focus-visible'),
    /outline:\s*2px solid var\(--accent\);/,
    'the search field restores the shared focus outline',
  );

  // Only three rules remove a native outline, and each one is safe.
  const removed: string[] = [];
  for (const file of sourceFiles('web/src')) {
    if (!file.endsWith('.css')) continue;
    for (const match of read(file).matchAll(/^([^{}]*)\{[^{}]*outline:\s*none;[^{}]*\}/gm)) {
      removed.push(match[1]!.replace(/\s+/g, ' ').trim());
    }
  }
  assert.deepEqual(
    removed.sort(),
    ['.key-help', '.ui-search input', 'input:focus, textarea:focus'].sort(),
    'no other control hides its focus outline',
  );
  // The key-help list is a programmatically focused dialog container, not a control.
  const keyHelp = read('web/src/components/KeyHelp.tsx');
  assert.match(keyHelp, /<div className="key-help" tabIndex=\{-1\} aria-label="Every keyboard shortcut">/);
  assert.match(keyHelp, /panel\?\.focus\(\);/);
  // The two input rules are both overridden by the later :focus-visible rules above.
  assert.match(styles, /input:focus,\s*\ntextarea:focus \{\s*outline:\s*none;/);
});

test('a selected ItemCard uses the shared accent ring, never a second rarity-coloured ring', () => {
  const styles = read('web/src/styles.css');
  assert.match(rule(styles, '.item-card.selected'), /box-shadow:\s*0 0 0 1px var\(--accent\);/, 'selection is the shared accent ring');

  const ui = read('web/src/ui.tsx');
  assert.match(ui, /style=\{\{ borderColor: `\$\{color\}55` \}\}/, 'the rarity colour stays on the card border only');
  assert.doesNotMatch(ui, /boxShadow:\s*selected/, 'the selected ring does not take the rarity colour inline');

  const inventoryCss = read('web/src/panels/Inventory.css');
  assert.match(rule(inventoryCss, '.bag-card.selected'), /box-shadow:\s*0 0 0 1px var\(--accent\);/, 'bag selection uses the same accent ring');
  const inventory = read('web/src/panels/Inventory.tsx');
  assert.match(inventory, /style=\{\{ borderColor: `\$\{color\}55` \}\}/, 'bag rarity stays on the card border');
  assert.doesNotMatch(inventory, /selected \? `0 0 0 1px/, 'bag selection does not use the rarity colour');
});

test('tier stripes, rung edges and loadout edges keep a word that names the state', () => {
  const bounties = read('web/src/panels/Bounties.tsx');
  const bountyCss = read('web/src/panels/Bounties.css');
  assert.equal(BOUNTY_TIERS.length, 3, 'the server defines the three bounty tiers');
  for (const tier of BOUNTY_TIERS) {
    assert.match(rule(bountyCss, `.bounty-card.tier-${tier.id}`), /border-left-color:/, `${tier.id} keeps its tier stripe`);
  }
  assert.match(bounties, /className=\{`bounty-card tier-\$\{bounty\.tier\} \$\{bounty\.claimed \? 'is-claimed' : ''\}`\}/);
  assert.match(bounties, /<span className="bounty-tier">\{bounty\.tierLabel\}<\/span>/, 'the tier stripe is named in words');
  assert.match(bounties, /\{bounty\.claimed \? \(\s*<Chip color="var\(--good\)">claimed<\/Chip>/, 'a settled bounty is named in words');

  const dailyCss = read('web/src/panels/Daily.css');
  assert.match(rule(dailyCss, '.daily-rung.done'), /border-color:/);
  assert.match(rule(dailyCss, '.daily-rung.upcoming'), /border-color:/);
  const daily = read('web/src/panels/Daily.tsx');
  assert.match(daily, /\{rung\.done && <Chip color="var\(--good\)">✓ done<\/Chip>\}/, 'a done rung says done');
  assert.match(daily, /\{rung\.upcoming && <Chip color="var\(--gold\)">next<\/Chip>\}/, 'the next rung says next');

  const inventoryCss = read('web/src/panels/Inventory.css');
  assert.match(rule(inventoryCss, '.loadout-card'), /border:\s*1px dashed/, 'an empty loadout keeps the dashed placeholder edge');
  assert.match(rule(inventoryCss, '.loadout-card.filled'), /border-style:\s*solid/, 'a filled loadout has a solid edge');
  assert.match(rule(inventoryCss, '.loadout-slot.present'), /color:\s*var\(--good\);/, 'a present slot keeps its good colour');
  const inventory = read('web/src/panels/Inventory.tsx');
  assert.match(inventory, /const blocked = loadout\?\.slots\.filter\(\(slot\) => slot\.status !== 'present' && slot\.status !== 'empty'\)\.length \?\? 0;/);
  assert.match(inventory, /\{loadout \? \(blocked > 0 \? `\$\{blocked\} blocked` : 'ready'\) : 'empty'\}/, 'a filled loadout names ready or blocked');
  assert.match(inventory, /\{slot\.label\}: <s>\{slot\.savedName \?\? 'Unknown item'\}<\/s> —\{' '\}\s*\{slot\.reason \?\? 'not available'\}/, 'each blocked slot names its reason');
});

test('a player-chosen avatar frame keeps its own colour and never reads a standing', () => {
  const card = read('web/src/components/AvatarCard.tsx');
  assert.match(card, /'--avatar-frame': frame\?\.colors\[0\] \?\? 'var\(--line, #2a2f3d\)'/, 'the frame colour comes from the free cosmetic');
  assert.doesNotMatch(card, /frame\?\.(rarity|tier|rank|power)/, 'no frame edge reads rarity, tier, rank or power');
  const css = read('web/src/components/avatar.css');
  assert.match(rule(css, '.avatar-card'), /border:\s*1px solid var\(--avatar-frame\);/, 'the avatar edge is the chosen frame only');
});

test("the What's New feed names the edge fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-danger-edges-use-one-red');
  assert.ok(note, 'the edge note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /account danger zone border/);
  assert.match(note.body, /appearance preview error/);
  assert.match(note.body, /shared danger red/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-market-level-tags-say-buy-or-use'),
    'the edge note stays ahead of the market note',
  );
});
