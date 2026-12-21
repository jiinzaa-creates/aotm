import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { run } from '../server/db.ts';
import { uid, type ItemInstance, type Slot } from '../server/core.ts';
import { loadCharacterOrThrow, addItem, derivedFor } from '../server/game/character.ts';
import { EQUIP_SLOTS, enhance, enhancePreview, equip, inventoryView, sell, hasBagRoom, unequip } from '../server/game/inventory.ts';
import { saveLoadout, applyLoadout, loadoutsFor } from '../server/game/loadouts.ts';
import { setWardrobeOverride, clearWardrobeOverride } from '../server/game/avatar.ts';
import { buyFromMerchant } from '../server/game/shop.ts';
import { claimMail, sendSystemMail } from '../server/game/mail.ts';
import { claimQuest, acceptQuest, progressQuestObjectives } from '../server/game/quests.ts';
import { gather } from '../server/game/world.ts';
import { blockPlayer } from '../server/game/blocks.ts';
import { marketListings, listOnMarket } from '../server/game/inventory.ts';
import { generateItem } from '../server/game/loot.ts';

const NOW = Date.UTC(2026, 11, 15, 12);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seed(locationId = 'crossroads.plaza', worldId = 'crossroads', level = 10): string {
  seq += 1;
  const user = `u-inv-${RUN}-${seq}`;
  const id = `c-inv-${RUN}-${seq}`;
  const name = `Inv Walker ${RUN} ${seq}`;
  run('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)', user, name, name.toLowerCase(), 'scrypt$test', NOW);
  const attrs = { str: 12, dex: 10, agi: 8, vit: 15, int: 12, wis: 9, per: 7, cha: 6, wil: 5, end: 11 };
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', ?,
             100, 40, 40, ?, ?, 'gifted', 'sturdy', 'common', ?, ?)`,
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
  run('UPDATE characters SET level = ? WHERE id = ?', level, id);
  run('UPDATE characters SET gold = 100000 WHERE id = ?', id);
  return id;
}

function gear(id: string, slot: Slot = 'weapon', power = 10): ItemInstance {
  return {
    id,
    templateId: `test-${id}`,
    name: `Test ${id}`,
    slot,
    kind: slot === 'relic' ? 'relic' : slot === 'weapon' ? 'weapon' : slot === 'ring' || slot === 'amulet' ? 'accessory' : 'armor',
    rarity: 'common',
    tier: 1,
    power,
    defense: slot === 'weapon' ? 0 : power,
    upgrade: 0,
    affixes: [],
    minLevel: 1,
    icon: 'sword',
    desc: 'Test gear.',
  };
}

function fillBag(charId: string, count = 60): void {
  for (let i = 0; i < count; i++) {
    addItem(charId, gear(`${RUN}-fill-${seq}-${i}`, 'weapon', 1));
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

test('acquire -> equip -> loadout save/apply -> unequip -> sell walks the real handlers', () => {
  const charId = seed();
  const item = gear(`${RUN}-life-1`, 'weapon', 12);
  addItem(charId, item);
  const beforePower = derivedFor(loadCharacterOrThrow(charId)).power;

  equip(charId, item.id);
  const equippedPower = derivedFor(loadCharacterOrThrow(charId)).power;
  assert.ok(equippedPower > beforePower);

  const saved = saveLoadout(charId, 0, 'Life Set');
  const loadoutId = saved.view.loadouts[0]!.id;

  // Unequip, then apply restores the saved arrangement byte-for-byte.
  unequip(charId, item.id);
  const applied = applyLoadout(charId, loadoutId);
  assert.deepEqual(applied.skipped, []);
  assert.equal(derivedFor(loadCharacterOrThrow(charId)).power, equippedPower);

  // Unequip again and sell.
  unequip(charId, item.id);
  const sale = sell(charId, item.id);
  assert.ok(sale.gold > 0);
  assert.equal(inventoryView(charId).items.some((row) => row.inventoryId === item.id), false);
});


test('a full bag refuses a shop purchase honestly', () => {
  const charId = seed('bazaar-of-doors', 'crossroads', 10);
  fillBag(charId, 60);
  const beforeGold = loadCharacterOrThrow(charId).gold;
  const beforeCount = inventoryView(charId).items.filter((i) => !i.equipped).length;
  assert.equal(codeOf(() => buyFromMerchant(charId, 'broker-juno', 'minor-potion', 1)), 'inventory_full');
  assert.equal(loadCharacterOrThrow(charId).gold, beforeGold);
  assert.equal(inventoryView(charId).items.filter((i) => !i.equipped).length, beforeCount);
});

test('a full bag refuses a mail claim honestly', () => {
  const charId = seed('crossroads.plaza', 'crossroads', 10);
  fillBag(charId, 60);
  const mail = sendSystemMail(charId, 'Loot', 'A gift.', { items: [{ templateId: 'minor-potion', qty: 1 }] });
  // find mail id by reading? sendSystemMail returns id
  const mailId = (mail as { id: string }).id;
  const beforeCount = inventoryView(charId).items.filter((i) => !i.equipped).length;
  assert.equal(codeOf(() => claimMail(loadCharacterOrThrow(charId), mailId)), 'inventory_full');
  assert.equal(inventoryView(charId).items.filter((i) => !i.equipped).length, beforeCount);
});

test('a full bag refuses a quest turn-in item honestly', () => {
  const charId = seed('nexus-plaza', 'crossroads', 1);
  acceptQuest(loadCharacterOrThrow(charId), 'first-door-number');
  progressQuestObjectives(charId, 'visit', 'hall-of-instructors', 1);
  claimQuest(loadCharacterOrThrow(charId), 'first-door-number');
  acceptQuest(loadCharacterOrThrow(charId), 'first-door-notes');
  progressQuestObjectives(charId, 'kill', 'training-construct', 2);
  fillBag(charId, 60);
  const beforeCount = inventoryView(charId).items.filter((i) => !i.equipped).length;
  assert.equal(codeOf(() => claimQuest(loadCharacterOrThrow(charId), 'first-door-notes')), 'inventory_full');
  assert.equal(inventoryView(charId).items.filter((i) => !i.equipped).length, beforeCount);
});

test('a full bag refuses gathering honestly', () => {
  const charId = seed('whispering-hedge', 'verdant-frontier', 10);
  fillBag(charId, 60);
  const beforeStamina = loadCharacterOrThrow(charId).stamina;
  const beforeCount = inventoryView(charId).items.filter((i) => !i.equipped).length;
  assert.equal(codeOf(() => gather(charId, 'aether-dust')), 'inventory_full');
  assert.equal(loadCharacterOrThrow(charId).stamina, beforeStamina);
  assert.equal(inventoryView(charId).items.filter((i) => !i.equipped).length, beforeCount);
});

test('a wardrobe override never changes derived stats', () => {
  const charId = seed();
  const equipped = gear(`${RUN}-ward-1`, 'weapon', 15);
  addItem(charId, equipped);
  equip(charId, equipped.id);
  const before = derivedFor(loadCharacterOrThrow(charId)).power;

  const lookItem = generateItem('scrap-sword', 'common');
  addItem(charId, lookItem);
  setWardrobeOverride(charId, 'weapon', 'item', lookItem.id);
  const after = derivedFor(loadCharacterOrThrow(charId)).power;
  assert.equal(after, before);

  clearWardrobeOverride(charId, 'weapon');
  assert.equal(derivedFor(loadCharacterOrThrow(charId)).power, before);
});

test('a blocked seller is absent from the market list', () => {
  const sellerId = seed('bazaar-of-doors', 'crossroads', 10);
  const viewerId = seed('bazaar-of-doors', 'crossroads', 10);
  const item = gear(`${RUN}-market-1`, 'weapon', 5);
  addItem(sellerId, item);
  listOnMarket(sellerId, item.id, 10);
  const seller = loadCharacterOrThrow(sellerId);
  blockPlayer(viewerId, seller.name);
  const listings = marketListings(viewerId);
  assert.equal(listings.some((entry) => entry.sellerName === seller.name), false);
});

test('maximum enhancement +10 is finished and refuses +11, and the panel disables it', () => {
  const charId = seed();
  const item = { ...gear(`${RUN}-maxed-1`, 'weapon', 10), upgrade: 10 };
  addItem(charId, item);
  const beforeGold = loadCharacterOrThrow(charId).gold;
  assert.equal(enhancePreview(item).maxed, true, 'server preview marks +10 as maxed');
  assert.equal(enhancePreview({ ...item, upgrade: 9 }).maxed, false, '+9 can still be enhanced');
  assert.equal(codeOf(() => enhance(charId, item.id)), 'maxed', 'server refuses +11');
  assert.equal(loadCharacterOrThrow(charId).gold, beforeGold, 'no gold is spent on the refusal');
  const panel = readFileSync('web/src/panels/Inventory.tsx', 'utf8');
  assert.match(panel, /selected\.upgrade >= 10/);
  assert.match(panel, /disabled=\{game\.busy \|\| enhanceMaxed \|\| enhanceBlocked\}/);
  assert.match(panel, /Maximum \+10/);
  assert.match(panel, /No further enhancement/);
});