import test from 'node:test';
import assert from 'node:assert/strict';
import { run, one } from '../server/db.ts';
import { uid, type ItemInstance } from '../server/core.ts';
import { applyPresenceUpdate } from '../server/hub.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { addItem, derivedFor } from '../server/game/character.ts';
import { sell, inventoryView, listOnMarket, marketListings, buyFromMarket, cancelListing } from '../server/game/inventory.ts';
import { buyFromMerchant } from '../server/game/shop.ts';
import { blockPlayer } from '../server/game/blocks.ts';
import {
  inviteTrade,
  acceptTrade,
  setTradeOffer,
  lockTrade,
  confirmTrade,
  tradeViewFor,
  TRADE_UNAVAILABLE_CODE,
} from '../server/game/trade.ts';

const NOW = Date.UTC(2026, 11, 15, 12);
let seq = 0;

function seed(locationId = 'bazaar-of-doors', worldId = 'crossroads', level = 10, gold = 100000): string {
  seq += 1;
  const user = `u-eco-${seq}`;
  const id = `c-eco-${seq}`;
  const name = `Eco ${seq}`;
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
  run('UPDATE characters SET level = ?, gold = ? WHERE id = ?', level, gold, id);
  return id;
}

function seedTradeFixture(gold = 1000): { charId: string; name: string; userId: string } {
  seq += 1;
  const userId = `u-ecot-${seq}`;
  const charId = `c-ecot-${seq}`;
  const name = `EcoTrader${seq}`;
  run('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)', userId, name, name.toLowerCase(), 'scrypt$test', NOW);
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}', 100, 100, 100, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', ?, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    gold,
    NOW,
    NOW,
  );
  return { charId, name, userId };
}

function gear(id: string): ItemInstance {
  return {
    id,
    templateId: `test-${id}`,
    name: `Test ${id}`,
    slot: 'weapon',
    kind: 'weapon',
    rarity: 'common',
    tier: 1,
    power: 10,
    defense: 0,
    upgrade: 0,
    affixes: [],
    minLevel: 1,
    icon: 'sword',
    desc: 'Test gear.',
  };
}

function fillBag(charId: string, count = 60): void {
  for (let i = 0; i < count; i++) {
    addItem(charId, gear(`fill-${seq}-${i}`));
  }
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
    return 'no_error';
  } catch (err) {
    return (err as { code?: string }).code ?? 'error';
  }
}

function goldOf(charId: string): number {
  return one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', charId)!.gold;
}

test('vendor buy charges the displayed total and delivers; sell credits the displayed value', () => {
  const charId = seed();
  const beforeGold = goldOf(charId);
  const result = buyFromMerchant(charId, 'broker-juno', 'minor-potion', 2);
  assert.equal(goldOf(charId), beforeGold - result.price);

  const row = inventoryView(charId).items.find((item) => item.templateId === 'minor-potion')!;
  assert.ok(row.qty >= 2);

  const beforeSellGold = goldOf(charId);
  const sale = sell(charId, row.inventoryId);
  assert.ok(sale.gold > 0);
  assert.equal(goldOf(charId), beforeSellGold + sale.gold);
  assert.equal(inventoryView(charId).items.some((item) => item.inventoryId === row.inventoryId), false);
});

test('vendor buy refuses insufficient gold and a full bag honestly', () => {
  const broke = seed('bazaar-of-doors', 'crossroads', 10, 0);
  const beforeGold = goldOf(broke);
  const beforeCount = inventoryView(broke).items.filter((item) => !item.equipped).length;
  assert.equal(codeOf(() => buyFromMerchant(broke, 'broker-juno', 'minor-potion', 1)), 'insufficient_gold');
  assert.equal(goldOf(broke), beforeGold);
  assert.equal(inventoryView(broke).items.filter((item) => !item.equipped).length, beforeCount);

  const full = seed('bazaar-of-doors', 'crossroads', 10, 100000);
  fillBag(full, 60);
  const fullGold = goldOf(full);
  const fullCount = inventoryView(full).items.filter((item) => !item.equipped).length;
  assert.equal(codeOf(() => buyFromMerchant(full, 'broker-juno', 'minor-potion', 1)), 'inventory_full');
  assert.equal(goldOf(full), fullGold);
  assert.equal(inventoryView(full).items.filter((item) => !item.equipped).length, fullCount);
});

test('market list -> buy -> proceeds pays the asking price and the taxed proceeds once', () => {
  const sellerId = seed();
  const buyerId = seed();
  const item = gear(`market-${seq}`);
  addItem(sellerId, item);
  const sellerName = loadCharacterOrThrow(sellerId).name;

  listOnMarket(sellerId, item.id, 100);
  const listing = marketListings(buyerId).find((entry) => entry.sellerName === sellerName)!;
  assert.ok(listing);

  const sellerBefore = goldOf(sellerId);
  const buyerBefore = goldOf(buyerId);
  const result = buyFromMarket(buyerId, listing.id);
  assert.equal(goldOf(buyerId), buyerBefore - 100);
  assert.equal(goldOf(sellerId), sellerBefore + 95);
  assert.equal(
    inventoryView(buyerId).items.some((row) => row.inventoryId === item.id),
    true,
  );
  assert.equal(
    marketListings(buyerId).some((entry) => entry.id === listing.id),
    false,
  );

  assert.equal(codeOf(() => buyFromMarket(buyerId, listing.id)), 'sold');
  assert.equal(goldOf(buyerId), buyerBefore - 100);
  assert.equal(goldOf(sellerId), sellerBefore + 95);
});

test('a blocked seller is absent from the market and their listing cannot be bought', () => {
  const sellerId = seed();
  const buyerId = seed();
  const item = gear(`blocked-market-${seq}`);
  addItem(sellerId, item);
  const sellerName = loadCharacterOrThrow(sellerId).name;
  listOnMarket(sellerId, item.id, 100);
  const listing = marketListings(buyerId).find((entry) => entry.sellerName === sellerName)!;

  blockPlayer(buyerId, sellerName);
  assert.equal(marketListings(buyerId).some((entry) => entry.sellerName === sellerName), false);
  assert.equal(codeOf(() => buyFromMarket(buyerId, listing.id)), 'sold');
});

test('a direct trade moves gold and whole rows once, and a retry is refused', () => {
  const a = seedTradeFixture(1000);
  const b = seedTradeFixture(500);
  applyPresenceUpdate({ charId: a.charId, online: true, name: a.name, level: 1, power: 10, worldId: 'crossroads', locationId: 'nexus-plaza' });
  applyPresenceUpdate({ charId: b.charId, online: true, name: b.name, level: 1, power: 10, worldId: 'crossroads', locationId: 'nexus-plaza' });

  inviteTrade(loadCharacterOrThrow(a.charId), b.name);
  acceptTrade(loadCharacterOrThrow(b.charId));

  const itemA = `i-eco-trade-${seq}`;
  const itemB = `i-eco-trade-${seq + 1}`;
  seq += 2;
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, NULL, ?, 0, ?)',
    itemA,
    a.charId,
    JSON.stringify(gear(itemA)),
    'rusty-blade',
    3,
    NOW,
  );
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, NULL, ?, 0, ?)',
    itemB,
    b.charId,
    JSON.stringify(gear(itemB)),
    'rusty-blade',
    1,
    NOW,
  );

  setTradeOffer(loadCharacterOrThrow(a.charId), 200, [itemA]);
  setTradeOffer(loadCharacterOrThrow(b.charId), 50, [itemB]);
  assert.equal(tradeViewFor(loadCharacterOrThrow(a.charId))!.you.items[0]!.qty, 3);

  lockTrade(loadCharacterOrThrow(a.charId));
  lockTrade(loadCharacterOrThrow(b.charId));

  const version = tradeViewFor(loadCharacterOrThrow(a.charId))!.version;
  assert.equal(confirmTrade(loadCharacterOrThrow(a.charId), version).settlement, null);
  const done = confirmTrade(loadCharacterOrThrow(b.charId), version);
  assert.equal(done.settlement?.gaveGold, 50);
  assert.equal(done.settlement?.receivedGold, 200);

  assert.equal(goldOf(a.charId), 850);
  assert.equal(goldOf(b.charId), 650);
  assert.equal(one<{ char_id: string }>('SELECT char_id FROM inventory WHERE id = ?', itemA)!.char_id, b.charId);
  assert.equal(one<{ char_id: string }>('SELECT char_id FROM inventory WHERE id = ?', itemB)!.char_id, a.charId);
  assert.equal(one<{ qty: number }>('SELECT qty FROM inventory WHERE id = ?', itemA)!.qty, 3);

  assert.equal(codeOf(() => confirmTrade(loadCharacterOrThrow(b.charId), version)), TRADE_UNAVAILABLE_CODE);
});

test('a blocked pair cannot start a trade', () => {
  const a = seedTradeFixture(500);
  const b = seedTradeFixture(500);
  applyPresenceUpdate({ charId: a.charId, online: true, name: a.name, level: 1, power: 10, worldId: 'crossroads', locationId: 'nexus-plaza' });
  applyPresenceUpdate({ charId: b.charId, online: true, name: b.name, level: 1, power: 10, worldId: 'crossroads', locationId: 'nexus-plaza' });

  blockPlayer(a.charId, b.name);
  assert.equal(codeOf(() => inviteTrade(loadCharacterOrThrow(a.charId), b.name)), TRADE_UNAVAILABLE_CODE);
});
