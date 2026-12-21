/**
 * Guard: one state tells one story across every channel that shows it.
 *
 * Batch 662. A level-locked player market listing can still be bought; only
 * using it waits for the level. So its tag says "use at level N" instead of the
 * merchant's "needs level N", which marks a blocked purchase. Level-lock chips
 * and locked shop rows use the shared danger token, and faction discount chips
 * use the shared good and gold tokens, so one state does not drift across
 * surfaces.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

/** The declarations of one exact selector, e.g. `.shop-entry.locked`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^${escaped} \\{`, 'm').exec(css);
  assert.ok(match, `${selector} has no rule`);
  const start = match.index + match[0].length;
  const end = css.indexOf('}', start);
  assert.ok(end > start, `${selector} rule is not closed`);
  return css.slice(start, end);
}

/** Text of one exported function up to the next top-level export. */
function functionBody(source: string, name: string): string {
  const start = source.indexOf(`export function ${name}`);
  assert.ok(start >= 0, `${name} is still exported`);
  const rest = source.slice(start + 1);
  const next = rest.search(/\nexport (?:function|const|interface|type) /);
  return next >= 0 ? source.slice(start, start + 1 + next) : source.slice(start);
}

test('the player market says a level-locked listing can still be bought, and merchant stock says it cannot', () => {
  const market = read('web/src/panels/Market.tsx');

  // List row and inspect drawer: the same "use at level" fact in both places.
  assert.match(
    market,
    /\{row\.locked && <Chip color="var\(--danger\)">use at level \{row\.listing\.item\.minLevel\}<\/Chip>\}/,
    'the listing row tag says the level is needed to use the item',
  );
  assert.match(
    market,
    /\{row\.locked && <Chip color="var\(--danger\)">use at level \{item\.minLevel\}<\/Chip>\}/,
    'the inspect drawer tag says the level is needed to use the item',
  );
  assert.doesNotMatch(
    market,
    /<Chip color="var\(--danger\)">needs level \{row\.listing\.item\.minLevel\}/,
    'a listing tag never borrows the merchant buy-lock wording',
  );
  assert.match(
    market,
    /\{row\.locked && <p className="fineprint">You can buy this, but you need level \{item\.minLevel\} to use it\.<\/p>\}/,
    'the details explain that buying works and using waits for the level',
  );

  // Buy stays open on a locked listing; it is disabled only by busy, own, or gold.
  assert.match(market, /disabled=\{game\.busy \|\| row\.own \|\| !row\.affordable\}/);
  assert.match(market, /disabled=\{busy \|\| row\.own \|\| !row\.affordable\}/);

  // Merchant stock keeps the stronger wording because there the level blocks the buy.
  assert.match(
    market,
    /\{locked \? `needs level \$\{entry\.minLevel\}` : `level \$\{entry\.minLevel\}`\}/,
    'merchant stock still says the level blocks the purchase',
  );
  assert.match(market, /const locked = entry\.minLevel > state\.character\.level;/);
  assert.match(market, /disabled=\{game\.busy \|\| locked \|\| state\.character\.gold < total\}/);
  assert.match(market, /className=\{`shop-entry \$\{locked \? 'locked' : ''\}`\}/);

  // Server truth this presentation decorates.
  const buyListing = functionBody(read('server/game/inventory.ts'), 'buyFromMarket');
  assert.doesNotMatch(buyListing, /minLevel/, 'the server lets you buy a listing above your level');
  const buyMerchant = functionBody(read('server/game/shop.ts'), 'buyFromMerchant');
  assert.match(
    buyMerchant,
    /if \(char\.level < template\.minLevel\) throw new HttpError\(400, `Requires level \$\{template\.minLevel\}\.`, 'low_level'\);/,
    'the server blocks a merchant purchase below the level',
  );
});

test('level-lock and discount signals use the shared meaning tokens on every surface', () => {
  const bagLock = rule(read('web/src/panels/Inventory.css'), '.bag-lock');
  assert.match(bagLock, /color:\s*var\(--danger\);/, 'the bag level-lock tag uses the shared danger colour');
  assert.match(
    bagLock,
    /border-color:\s*color-mix\(in srgb, var\(--danger\) 40%, transparent\);/,
    'the bag level-lock tag uses the same soft border as a danger chip',
  );
  assert.doesNotMatch(bagLock, /#[0-9a-fA-F]{3,8}/, 'no one-off red replaces the shared danger token');

  const shopLock = rule(read('web/src/panels/Market.css'), '.shop-entry.locked');
  assert.match(shopLock, /opacity:\s*0\.7;/, 'the locked merchant row keeps its dim treatment');
  assert.match(
    shopLock,
    /border-color:\s*color-mix\(in srgb, var\(--danger\) 40%, transparent\);/,
    'the locked merchant row border uses the same danger tint as its tag',
  );
  assert.doesNotMatch(shopLock, /#[0-9a-fA-F]{3,8}/, 'no one-off red replaces the shared danger token');

  const factions = read('web/src/panels/Factions.tsx');
  assert.match(factions, /\{vendor\.discount && <Chip color="var\(--good\)">territory discount −10%<\/Chip>\}/);
  assert.match(factions, /\{vendor\.rankDiscount && <Chip color="var\(--gold\)">rank perk −5%<\/Chip>\}/);
  assert.doesNotMatch(factions, /#8fdc8a|#ffd98a/, 'discount chips use the shared good and gold tokens');
});

test('the same locked level state uses the shared danger chip in the bag, box and market', () => {
  const inventory = read('web/src/panels/Inventory.tsx');
  assert.match(inventory, /<span className="chip bag-lock">needs level \{item\.minLevel\}<\/span>/);
  assert.match(
    inventory,
    /\{selected\.minLevel > state\.character\.level && \(\s*<Chip color="var\(--danger\)">needs level \{selected\.minLevel\}<\/Chip>\s*\)\}/,
  );
  const market = read('web/src/panels/Market.tsx');
  assert.match(market, /\{row\.locked && <Chip color="var\(--danger\)">use at level /);
  assert.match(market, /\{locked \? `needs level \$\{entry\.minLevel\}` :/);

  // Level-lock is never a stat, tier or priority mark on appearance choices.
  const picker = read('web/src/components/AppearancePicker.tsx');
  assert.doesNotMatch(picker, /needs level|use at level|minLevel/);
});

test("the What's New feed names the vocabulary fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-market-level-tags-say-buy-or-use');
  assert.ok(note, 'the vocabulary note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /use at level/);
  assert.match(note.body, /needs level/);
  assert.match(note.body, /still buy them/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-empty-loadout-slots-say-what-they-do'),
    'the vocabulary note stays ahead of the opacity note in the 2026-12-21 run',
  );
  assert.ok(existsSync(resolve(ROOT, 'tests/vocabulary-agreement.test.ts')));
});
