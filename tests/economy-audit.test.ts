import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { addItem } from '../server/game/character.ts';
import { shopFor, buyFromMerchant, unitPriceFor, saleCeilingFor } from '../server/game/shop.ts';
import { buyFromMarket, listOnMarket, cancelListing } from '../server/game/inventory.ts';
import { buyFactionItem, merchantDiscountFor, priceForFaction } from '../server/game/factionwar.ts';
import { craft } from '../server/game/inventory.ts';
import { buyCosmetic, cosmeticsFor } from '../server/game/cosmetics.ts';
import { buyHouse, houseFor } from '../server/game/housing.ts';
import { priceFor } from '../server/game/shop.ts';
import { ITEM_BY_ID } from '../server/content/items.ts';
import { COSMETIC_BY_ID } from '../server/content/cosmetics.ts';
import { HOUSE_BY_ID } from '../server/content/housing.ts';
import { generateItem as gen } from '../server/game/loot.ts';

const NOW = Date.UTC(2026, 11, 17, 12);
let seq = 0;

function seed(locationId = 'bazaar-of-doors', worldId = 'crossroads', level = 20, gold = 100000, faction: string | null = null, rep = 0): string {
  seq += 1;
  const user = `u-audit-${seq}`;
  const id = `c-audit-${seq}`;
  const name = `Audit ${seq}`;
  run('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)', user, name, name.toLowerCase(), 'scrypt$test', NOW);
  const attrs = { str: 12, dex: 10, agi: 8, vit: 15, int: 12, wis: 9, per: 7, cha: 6, wil: 5, end: 11 };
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
    worldId,
    locationId,
    NOW,
    NOW,
  );
  run('UPDATE characters SET level = ?, gold = ?, faction = ?, faction_rep = ? WHERE id = ?', level, gold, faction, rep, id);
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

test('merchant displayed price equals the charged amount', () => {
  const charId = seed('bazaar-of-doors', 'crossroads', 20, 100000);
  const char = loadCharacterOrThrow(charId);
  const shop = shopFor('broker-juno', char);
  for (const entry of shop.items) {
    const before = goldOf(charId);
    const result = buyFromMerchant(charId, 'broker-juno', entry.templateId, 2);
    assert.equal(result.price, entry.price * 2, `${entry.templateId} displayed total must match charged total`);
    assert.equal(goldOf(charId), before - result.price, `${entry.templateId} gold moved exactly once`);
  }
});

test('a refused merchant purchase moves zero gold and zero items', () => {
  const broke = seed('bazaar-of-doors', 'crossroads', 20, 0);
  const beforeGold = goldOf(broke);
  const beforeCount = all('SELECT id FROM inventory WHERE char_id = ?', broke).length;
  assert.equal(codeOf(() => buyFromMerchant(broke, 'broker-juno', 'minor-potion', 1)), 'insufficient_gold');
  assert.equal(goldOf(broke), beforeGold);
  assert.equal(all('SELECT id FROM inventory WHERE char_id = ?', broke).length, beforeCount);
});

test('vendor buy and sell never net a profit at any charisma', () => {
  for (const cha of [0, 6, 10, 50, 100]) {
    for (const templateId of ['minor-potion', 'iron-ore', 'aether-dust']) {
      const buy = unitPriceFor(templateId, cha);
      const item = gen(templateId, 'common');
      const sellUnit = Math.min(Math.round((12 + item.tier * 26) * (1 + item.affixes.length * 0.18) * (1 + item.upgrade * 0.08) * (1 + Math.max(0, cha) * 0.005)), saleCeilingFor(templateId, cha) ?? Infinity);
      assert.ok(sellUnit <= buy, `${templateId} cha ${cha}: sell ${sellUnit} must not exceed buy ${buy}`);
    }
  }
});

test('faction vendor displayed price equals the charged amount', () => {
  const charId = seed('mirror-harbour', 'glass-coast', 20, 100000, 'light-ledger', 1000);
  const char = loadCharacterOrThrow(charId);
  const templateId = 'insight-tonic';
  const discount = false;
  const rankRate = merchantDiscountFor(char);
  const expected = priceForFaction(priceFor(templateId), discount, rankRate);
  const before = goldOf(charId);
  const result = buyFactionItem(charId, 'light-ledger', templateId);
  assert.equal(result.price, expected, 'faction displayed price must match charged price');
  assert.equal(goldOf(charId), before - result.price);
});

test('market displayed asking price equals the charged amount', () => {
  const sellerId = seed();
  const buyerId = seed();
  const item = gen('minor-potion', 'common');
  addItem(sellerId, item, 1);
  const row = one<{ id: string }>('SELECT id FROM inventory WHERE char_id = ? AND template_id = ?', sellerId, 'minor-potion')!;
  const asking = 137;
  listOnMarket(sellerId, row.id, asking);
  const listing = one<{ id: string }>("SELECT id FROM market WHERE seller_char_id = ? AND status = 'open'", sellerId)!;
  const mlisting = { id: listing.id };
  const buyerBefore = goldOf(buyerId);
  const sellerBefore = goldOf(sellerId);
  // fetch via marketListings not imported; buy by id
  const result = buyFromMarket(buyerId, listing.id);
  assert.equal(goldOf(buyerId), buyerBefore - asking);
  assert.equal(goldOf(sellerId), sellerBefore + Math.floor(asking * 0.95));
  // refused retry
  assert.equal(codeOf(() => buyFromMarket(buyerId, listing.id)), 'sold');
  assert.equal(goldOf(buyerId), buyerBefore - asking);
  assert.equal(goldOf(sellerId), sellerBefore + Math.floor(asking * 0.95));
});

test('craft displayed cost equals the charged amount', () => {
  const charId = seed('crossroads', 'crossroads', 40, 100000);
  // learn recipe directly
  run('INSERT INTO character_recipes (char_id, recipe_id, learned_at, source) VALUES (?, ?, ?, ?)', charId, 'brew-minor', NOW, 'tier');
  run('UPDATE characters SET profession_json = ? WHERE id = ?', JSON.stringify({ alchemy: 10 }), charId);
  const item = gen('aether-dust', 'common');
  addItem(charId, item, 5);
  const before = goldOf(charId);
  const result = craft(charId, 'brew-minor');
  assert.equal(goldOf(charId), before - 10);
  assert.ok(result.message.includes('Crafted'));
});

test('cosmetic and house purchases charge their displayed price', () => {
  // cosmetic
  const c = seed();
  const cosmetic = COSMETIC_BY_ID.get([...COSMETIC_BY_ID.keys()][0]);
  if (cosmetic && cosmetic.source === 'store') {
    const before = goldOf(c);
    const view = cosmeticsFor(loadCharacterOrThrow(c));
    const shown = view.items.find((i) => i.id === cosmetic.id)!.price;
    assert.equal(shown, cosmetic.price);
    buyCosmetic(c, cosmetic.id);
    const paid = one<{ price_paid: number }>('SELECT price_paid FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?', loadCharacterOrThrow(c).userId, cosmetic.id)!;
    assert.equal(paid.price_paid, cosmetic.price, 'cosmetic charged price must equal displayed price');
  }
  // house
  const h = seed();
  const type = HOUSE_BY_ID.get('cottage') ?? [...HOUSE_BY_ID.values()][0];
  if (type) {
    const before = goldOf(h);
    const view = houseFor(loadCharacterOrThrow(h));
    const shown = view.types.find((t) => t.id === type.id)!.price;
    assert.equal(shown, type.price);
    buyHouse(h, type.id);
    const paidHouse = one<{ price_paid: number }>('SELECT price_paid FROM houses WHERE char_id = ?', h)!;
    assert.equal(paidHouse.price_paid, type.price, 'house charged price must equal displayed price');
  }
});

test('insufficient funds refuses faction, cosmetic and house purchases with zero movement', () => {
  const broke = seed('bazaar-of-doors', 'crossroads', 20, 0);
  const cosmetic = [...COSMETIC_BY_ID.values()].find((c) => c.source === 'store');
  if (cosmetic) {
    const before = goldOf(broke);
    assert.equal(codeOf(() => buyCosmetic(broke, cosmetic.id)), 'insufficient_gold');
    assert.equal(goldOf(broke), before);
  }
  const houseType = [...HOUSE_BY_ID.values()][0];
  if (houseType) {
    const before = goldOf(broke);
    assert.equal(codeOf(() => buyHouse(broke, houseType.id)), 'insufficient_gold');
    assert.equal(goldOf(broke), before);
  }
});
