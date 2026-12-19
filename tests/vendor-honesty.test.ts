/**
 * Shelf honesty: what a vendor shows is what the server sells, to this player,
 * right now.
 *
 * The promises under test:
 *   * a merchant shelf price follows the server's price after charisma changes,
 *     and the client reads the shelf again when charisma changes while open;
 *   * goods sold only by a faction quartermaster cannot be bought and sold back
 *     for a profit at any charisma;
 *   * a held buyback or an item sale moves gold and goods once, and a market
 *     listing that has sold cannot be cancelled over the sale;
 *   * merchant and quartermaster gates (level, faction, rank, location) refuse
 *     direct calls with the honest code;
 *   * buyback shelf expiry prunes an old sale and refuses to charge for it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, one, run } from '../server/db.ts';
import { addItem, derivedFor, loadCharacterOrThrow } from '../server/game/character.ts';
import {
  buyFromMerchant,
  factionPriceFloor,
  priceFor,
  saleCeilingFor,
  shopFor,
  unitPriceFor,
} from '../server/game/shop.ts';
import {
  BUYBACK_RETENTION_MS,
  buyBack,
  buybackShelf,
  buyFromMarket,
  cancelListing,
  listOnMarket,
  sell,
} from '../server/game/inventory.ts';
import { buyFactionItem } from '../server/game/factionwar.ts';
import { FACTION_VENDORS, FACTION_WAR } from '../server/content/war.ts';
import { ITEM_BY_ID } from '../server/content/items.ts';
import { NPC_BY_ID } from '../server/content/worlds.ts';
import { generateItem } from '../server/game/loot.ts';
import { charismaSellFactor, sellValue } from '../server/game/formulas.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.UTC(2026, 11, 18, 12);
let seq = 0;

function seed(opts: {
  locationId?: string;
  worldId?: string;
  level?: number;
  gold?: number;
  faction?: string | null;
  rep?: number;
  cha?: number;
} = {}): string {
  seq += 1;
  const user = `u-vendor-${seq}`;
  const id = `c-vendor-${seq}`;
  const name = `Vendor ${seq}`;
  const attrs = {
    str: 8,
    dex: 8,
    agi: 8,
    vit: 8,
    int: 8,
    wis: 8,
    per: 8,
    cha: opts.cha ?? 0,
    wil: 8,
    end: 8,
  };
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', ?, 100, 40, 40, ?, ?, 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    user,
    name,
    name.toLowerCase(),
    JSON.stringify(attrs),
    opts.worldId ?? 'crossroads',
    opts.locationId ?? 'bazaar-of-doors',
    NOW,
    NOW,
  );
  run(
    'UPDATE characters SET level = ?, gold = ?, faction = ?, faction_rep = ? WHERE id = ?',
    opts.level ?? 20,
    opts.gold ?? 100000,
    opts.faction ?? null,
    opts.rep ?? 0,
    id,
  );
  return id;
}

function goldOf(charId: string): number {
  return one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', charId)!.gold;
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
    return 'no_error';
  } catch (err) {
    return (err as { code?: string }).code ?? 'error';
  }
}

test('merchant shelf price follows the server charge after charisma changes', () => {
  const charId = seed({ cha: 0 });
  const first = shopFor('broker-juno', loadCharacterOrThrow(charId));
  const potion = first.items.find((entry) => entry.templateId === 'minor-potion')!;
  assert.equal(potion.price, unitPriceFor('minor-potion', derivedFor(loadCharacterOrThrow(charId)).attrs.cha));

  // Another tab puts points into charisma while this shelf is open.
  const attrs = JSON.parse(one<{ attr_json: string }>('SELECT attr_json FROM characters WHERE id = ?', charId)!.attr_json);
  attrs.cha = 30;
  run('UPDATE characters SET attr_json = ? WHERE id = ?', JSON.stringify(attrs), charId);
  const fresh = loadCharacterOrThrow(charId);
  const refreshed = shopFor('broker-juno', fresh).items.find((entry) => entry.templateId === 'minor-potion')!;
  assert.ok(refreshed.price < potion.price, 'higher charisma lowers the asking price');

  const before = goldOf(charId);
  const result = buyFromMerchant(charId, 'broker-juno', 'minor-potion', 1);
  assert.equal(result.price, refreshed.price, 'the charged price equals the refreshed shelf price');
  assert.equal(goldOf(charId), before - refreshed.price, 'gold moved by the charged amount once');

  const client = readFileSync(resolve(ROOT, 'web/src/panels/Market.tsx'), 'utf8');
  assert.match(client, /const cha = state\.character\.attrs\?\.cha \?\? 0/, 'the stall reads live charisma');
  assert.match(client, /shopCha === cha/, 'the stall refreshes when charisma changes');
  assert.match(client, /http<Shop>\(`\/api\/merchant\/\$\{npcId\}`\)/, 'the shelf comes from the server response');
});

test('faction-only goods sell back for no more than the quartermaster lowest price', () => {
  const merchantStock = new Set<string>();
  for (const npc of NPC_BY_ID.values()) {
    if (npc.role !== 'merchant') continue;
    for (const templateId of npc.stock ?? []) merchantStock.add(templateId);
  }
  const checked = new Set<string>();
  for (const vendor of FACTION_VENDORS) {
    for (const entry of vendor.stock) {
      if (merchantStock.has(entry.templateId) || checked.has(entry.templateId)) continue;
      checked.add(entry.templateId);
      const base = priceFor(entry.templateId);
      const lowest = Math.max(
        1,
        Math.round(
          Math.round(Math.round(base * FACTION_WAR.vendorMarkup) * (1 - FACTION_WAR.vendorDiscount)) * (1 - 0.05),
        ),
      );
      assert.equal(factionPriceFloor(entry.templateId), lowest, `${entry.templateId} price floor`);
      for (const cha of [0, 100, 200, 400, 1000]) {
        assert.equal(saleCeilingFor(entry.templateId, cha), lowest, `${entry.templateId} sale ceiling at cha ${cha}`);
      }
    }
  }
  assert.ok(checked.size > 0, 'there are quartermaster-only templates to check');

  // Concrete loop attempt: high charisma, sworn member, rank discount, buy the
  // epic relic and sell it straight back.
  const charId = seed({
    locationId: 'mirror-harbour',
    worldId: 'glass-coast',
    level: 80,
    gold: 100000,
    faction: 'light-ledger',
    rep: 300,
    cha: 400,
  });
  const before = goldOf(charId);
  const bought = buyFactionItem(charId, 'light-ledger', 'ledger-lantern');
  const item = bought.item;
  const bonus = Math.round(sellValue(item) * charismaSellFactor(400));
  assert.ok(bonus > bought.price, 'the old uncapped sale bonus would have beaten the quartermaster price');
  const sold = sell(charId, item.id);
  assert.equal(sold.gold, saleCeilingFor('ledger-lantern', 400), 'the sale is capped at the quartermaster floor');
  assert.ok(sold.gold <= bought.price, 'selling straight back never pays more than the purchase price');
  assert.ok(goldOf(charId) <= before, 'the loop cannot mint gold');
});

test('selling one item or buying one held sale twice moves gold and goods once', () => {
  const charId = seed({ gold: 100000 });
  const first = generateItem('minor-potion', 'common');
  addItem(charId, first, 1);
  const sale = sell(charId, first.id);
  assert.equal(codeOf(() => sell(charId, first.id)), 'no_item', 'a second sale of the same row is refused');

  const afterSale = goldOf(charId);
  const shelf = buybackShelf(charId);
  assert.equal(shelf.length, 1, 'the sale is on the shelf');
  const boughtBack = buyBack(charId, shelf[0]!.id);
  assert.equal(boughtBack.gold, afterSale - shelf[0]!.price, 'buyback charges the held price once');
  assert.equal(codeOf(() => buyBack(charId, shelf[0]!.id)), 'no_buyback', 'a second buyback of the same sale is refused');
  assert.equal(goldOf(charId), afterSale - shelf[0]!.price, 'the losing call moves no gold');
  assert.equal(
    all('SELECT id FROM inventory WHERE char_id = ? AND template_id = ?', charId, 'minor-potion').length,
    1,
    'the item exists once in the bag',
  );

  const source = readFileSync(resolve(ROOT, 'server/game/inventory.ts'), 'utf8');
  assert.match(
    source,
    /DELETE FROM inventory WHERE id = \? AND char_id = \? AND listed = 0 AND slot IS NULL/,
    'selling claims the row with a conditional delete',
  );
  assert.match(
    source,
    /DELETE FROM buyback WHERE id = \? AND char_id = \? AND sold_at >= \?/,
    'buyback claims the shelf row with a conditional delete',
  );
});

test('a sold market listing cannot be cancelled over the sale', () => {
  const sellerId = seed({ gold: 1000 });
  const buyerId = seed({ gold: 100000 });
  const item = generateItem('scrap-sword', 'common');
  addItem(sellerId, item, 1);
  listOnMarket(sellerId, item.id, 500);
  const listing = one<{ id: string }>(
    "SELECT id FROM market WHERE seller_char_id = ? AND status = 'open'",
    sellerId,
  )!;
  assert.equal(codeOf(() => cancelListing(sellerId, listing.id)), 'no_error');
  // List another and complete the sale, then attempt a stale cancel.
  const second = generateItem('scrap-sword', 'common');
  addItem(sellerId, second, 1);
  listOnMarket(sellerId, second.id, 500);
  const open = one<{ id: string }>(
    "SELECT id FROM market WHERE seller_char_id = ? AND status = 'open'",
    sellerId,
  )!;
  buyFromMarket(buyerId, open.id);
  assert.equal(codeOf(() => cancelListing(sellerId, open.id)), 'closed');
  assert.equal(one<{ status: string }>('SELECT status FROM market WHERE id = ?', open.id)!.status, 'sold');
  assert.equal(
    one<{ char_id: string }>('SELECT char_id FROM inventory WHERE id = ?', second.id)!.char_id,
    buyerId,
    'the item stays with the buyer',
  );
});

test('direct calls cannot bypass merchant or quartermaster gates', () => {
  const npc = NPC_BY_ID.get('broker-juno')!;
  const gated = npc.stock!
    .map((templateId) => ITEM_BY_ID.get(templateId))
    .find((template) => template && template.minLevel > 1)!;
  const low = seed({ level: 1 });
  assert.equal(codeOf(() => buyFromMerchant(low, 'broker-juno', gated.id, 1)), 'low_level');
  const away = seed({ locationId: 'nexus-plaza', level: 20 });
  assert.equal(codeOf(() => buyFromMerchant(away, 'broker-juno', gated.id, 1)), 'wrong_location');
  const here = seed({ level: 20 });
  assert.equal(codeOf(() => buyFromMerchant(here, 'broker-juno', 'void-shard', 1)), 'no_stock');

  const outsider = seed({
    locationId: 'mirror-harbour',
    worldId: 'glass-coast',
    level: 80,
    faction: 'row-keepers',
    rep: 1000,
  });
  assert.equal(codeOf(() => buyFactionItem(outsider, 'light-ledger', 'ledger-lantern')), 'wrong_faction');

  const unranked = seed({
    locationId: 'mirror-harbour',
    worldId: 'glass-coast',
    level: 80,
    faction: 'light-ledger',
    rep: 0,
  });
  assert.equal(codeOf(() => buyFactionItem(unranked, 'light-ledger', 'ledger-lantern')), 'low_rep');

  const far = seed({
    locationId: 'bazaar-of-doors',
    worldId: 'crossroads',
    level: 80,
    faction: 'light-ledger',
    rep: 1000,
  });
  assert.equal(codeOf(() => buyFactionItem(far, 'light-ledger', 'insight-tonic')), 'vendor_locked');

  const vendor = FACTION_VENDORS.find((entry) => entry.factionId === 'light-ledger')!;
  const levelGated = vendor.stock.find((entry) => (ITEM_BY_ID.get(entry.templateId)?.minLevel ?? 1) > 1)!;
  const young = seed({
    locationId: 'mirror-harbour',
    worldId: 'glass-coast',
    level: 1,
    faction: 'light-ledger',
    rep: 1000,
  });
  assert.equal(codeOf(() => buyFactionItem(young, 'light-ledger', levelGated.templateId)), 'low_level');
});

test('buyback expiry prunes the shelf and refuses to charge for an old sale', () => {
  const charId = seed({ gold: 100000 });
  const item = generateItem('minor-potion', 'common');
  addItem(charId, item, 1);
  const sale = sell(charId, item.id);
  run('UPDATE buyback SET sold_at = ? WHERE id = ?', Date.now() - BUYBACK_RETENTION_MS - 1000, sale.buybackId);
  assert.equal(buybackShelf(charId).length, 0, 'an expired sale is not shown');
  const before = goldOf(charId);
  assert.equal(codeOf(() => buyBack(charId, sale.buybackId)), 'no_buyback');
  assert.equal(goldOf(charId), before, 'an expired buyback moves no gold');
  const ui = readFileSync(resolve(ROOT, 'web/src/panels/Inventory.tsx'), 'utf8');
  assert.match(ui, /The merchant holds your last 12 sales for a week\./, 'the shelf states its retention rule');
});
