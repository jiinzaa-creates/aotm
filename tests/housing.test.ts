/**
 * Player housing: purchase, decoration and the storage chest.
 *
 * Runs on the throwaway database from `scripts/test.mjs`. The rules under test are
 * the money path (catalog price, once), placement (one piece per slot, no more
 * pieces than owned), the chest (a whole instance in and the same instance out,
 * a hard limit) and privacy (a visitor sees the room, never the chest contents).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { one, run } from '../server/db.ts';
import { HOUSE_BY_ID, HOUSE_TYPES } from '../server/content/housing.ts';
import { validateContent } from '../server/content/index.ts';
import {
  buyFurniture,
  buyHouse,
  houseFor,
  placeFurniture,
  removeFurniture,
  renameHouse,
  signGuestbook,
  storeItem,
  takeItem,
  upgradeHouse,
  visitHouse,
} from '../server/game/housing.ts';
import { addItem, derivedFor, loadCharacterOrThrow } from '../server/game/character.ts';
import { blockPlayer, unblockPlayer } from '../server/game/blocks.ts';
import { guestbookPage } from '../server/game/guestbook.ts';
import { HttpError } from '../server/errors.ts';
import type { ItemInstance } from '../server/core.ts';

const NOW = Date.UTC(2026, 0, 10, 12);
let seq = 0;

function seedCharacter(gold = 0): { userId: string; charId: string; name: string } {
  seq += 1;
  const user = `u-house-${seq}`;
  const charId = `c-house-${seq}`;
  const name = `House Tester ${seq}`;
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
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'street-orphan', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    user,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  run('UPDATE characters SET gold = ? WHERE id = ?', gold, charId);
  return { userId: user, charId, name };
}

function makeItem(id: string, name = 'Test Relic'): ItemInstance {
  return {
    id,
    templateId: `test-${id}`,

    name,
    slot: 'none',
    kind: 'material',
    rarity: 'common',
    tier: 1,
    power: 0,
    defense: 0,
    upgrade: 0,
    affixes: [],
    minLevel: 1,
    icon: 'chest',
    desc: 'A test item.',
  };
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof HttpError) return err.code;
    throw err;
  }
  return 'no_error';
}

function refusal(fn: () => unknown): { status: number; code: string; message: string } {
  try {
    fn();
  } catch (err) {
    if (err instanceof HttpError) return { status: err.status, code: err.code, message: err.message };
    throw err;
  }
  throw new Error('expected a refusal');
}

test('the housing catalog is valid', () => {
  assert.deepEqual(validateContent(), []);
  assert.equal(HOUSE_TYPES.length, 3);
  assert.ok(HOUSE_TYPES.some((house) => house.slots === 6));
  for (const house of HOUSE_TYPES) {
    assert.ok(Number.isInteger(house.price) && house.price > 0, `${house.id} price`);
    assert.ok(house.slots >= 1 && house.slots <= 6, `${house.id} slots`);
    assert.ok(house.storage >= 1 && house.storage <= 30, `${house.id} storage`);
  }
});

test('without a house, every house action is refused', () => {
  const { charId } = seedCharacter(50_000);
  const view = houseFor(loadCharacterOrThrow(charId));
  assert.equal(view.owned, false);
  assert.equal(view.house, null);
  assert.equal(view.placed.length, 0);
  assert.equal(
    codeOf(() => buyFurniture(charId, 'tallow-lamp')),
    'no_house',
  );
  assert.equal(
    codeOf(() => placeFurniture(charId, 'tallow-lamp', 1)),
    'no_house',
  );
  const { inventoryId } = addItemFor(charId);
  assert.equal(
    codeOf(() => storeItem(charId, inventoryId)),
    'no_house',
  );
});

function addItemFor(charId: string): { inventoryId: string } {
  const item = makeItem(`item-${++seq}`);
  addItem(charId, item);
  return { inventoryId: item.id };
}

test('a house is bought once for its catalog price', () => {
  const { charId } = seedCharacter(20_000);
  const result = buyHouse(charId, 'lodging');
  assert.equal(result.message, 'Lodging Room bought for 1200 gold.');
  assert.equal(result.character.gold, 18_800);
  const view = houseFor(loadCharacterOrThrow(charId));
  assert.equal(view.owned, true);
  assert.equal(view.house?.typeId, 'lodging');
  assert.equal(view.house?.slots, 3);
  assert.equal(view.house?.storageCapacity, 10);

  const gold = loadCharacterOrThrow(charId).gold;
  assert.equal(
    codeOf(() => buyHouse(charId, 'townhouse')),
    'already_owned',
  );
  assert.equal(loadCharacterOrThrow(charId).gold, gold, 'a refused purchase moves no gold');
  assert.equal(
    codeOf(() => buyHouse(charId, 'castle')),
    'no_house_type',
  );

  const { charId: poor } = seedCharacter(100);
  assert.equal(
    codeOf(() => buyHouse(poor, 'estate')),
    'insufficient_gold',
  );
  assert.equal(houseFor(loadCharacterOrThrow(poor)).owned, false);

  const audited = one<{ detail_json: string }>(
    "SELECT detail_json FROM audit_log WHERE actor_char_id = ? AND event = 'house.buy'",
    charId,
  );
  assert.ok(audited);
  assert.deepEqual(JSON.parse(audited!.detail_json), { houseType: 'lodging', price: 1200 });
});

test('furniture is bought, placed in one free slot, and removed', () => {
  const { charId } = seedCharacter(20_000);
  buyHouse(charId, 'lodging');

  const bought = buyFurniture(charId, 'tallow-lamp');
  assert.equal(bought.message, 'Bought Tallow Lamp for 150 gold.');
  // 20 000 - 1 200 for the house - 150 for the lamp, plus the 150 the Homeowner
  // record paid when the house was bought.
  assert.equal(bought.character.gold, 18_800);
  const owned = houseFor(loadCharacterOrThrow(charId)).ownedFurniture.find((item) => item.id === 'tallow-lamp');
  assert.equal(owned?.qty, 1);
  assert.equal(owned?.placed, 0);

  const placed = placeFurniture(charId, 'tallow-lamp', 1);
  assert.equal(placed.message, 'Tallow Lamp placed in slot 1.');
  assert.equal(placed.view.placed[0]?.id, 'tallow-lamp');
  assert.equal(placed.view.placed[0]?.slot, 1);

  assert.equal(
    codeOf(() => placeFurniture(charId, 'tallow-lamp', 1)),
    'slot_taken',
  );
  assert.equal(
    codeOf(() => placeFurniture(charId, 'tallow-lamp', 4)),
    'bad_slot',
  );
  assert.equal(
    codeOf(() => placeFurniture(charId, 'oak-bench', 2)),
    'not_owned',
  );

  const removed = removeFurniture(charId, 1);
  assert.equal(removed.message, 'Furniture returned to your store.');
  assert.equal(removed.view.placed.length, 0);
  assert.equal(
    codeOf(() => removeFurniture(charId, 1)),
    'empty_slot',
  );

  placeFurniture(charId, 'tallow-lamp', 2);
  assert.equal(houseFor(loadCharacterOrThrow(charId)).placed[0]?.slot, 2, 'the piece can go back in another slot');
});

test('two copies of one piece can stand in two slots, and no more', () => {
  const { charId } = seedCharacter(20_000);
  buyHouse(charId, 'lodging');
  buyFurniture(charId, 'tallow-lamp');
  buyFurniture(charId, 'tallow-lamp');
  placeFurniture(charId, 'tallow-lamp', 1);
  placeFurniture(charId, 'tallow-lamp', 2);
  assert.equal(
    codeOf(() => placeFurniture(charId, 'tallow-lamp', 3)),
    'none_spare',
  );
});

test('the chest returns the same item instance it took', () => {
  const { charId } = seedCharacter(20_000);
  buyHouse(charId, 'lodging');
  const item = makeItem(`chest-${++seq}`, 'Ashwood Bow');
  addItem(charId, item);

  const stored = storeItem(charId, item.id);
  assert.equal(stored.message, 'Stored in your chest.');
  assert.equal(stored.view.storage.length, 1);
  assert.equal(stored.view.storage[0]?.name, 'Ashwood Bow');
  assert.equal(
    one<{ ok: number }>('SELECT 1 AS ok FROM inventory WHERE id = ?', item.id),
    undefined,
    'the item left the bag',
  );

  const taken = takeItem(charId, item.id);
  assert.equal(taken.message, 'Taken from your chest.');
  assert.equal(taken.view.storage.length, 0);
  const row = one<{ item_json: string; qty: number }>('SELECT item_json, qty FROM inventory WHERE id = ?', item.id);
  assert.ok(row, 'the same instance id is back');
  assert.equal(JSON.parse(row!.item_json).name, 'Ashwood Bow');
  assert.equal(row!.qty, 1);
  assert.equal(
    codeOf(() => takeItem(charId, item.id)),
    'no_storage_item',
  );
});

test('an equipped or listed item cannot be stowed', () => {
  const { charId } = seedCharacter(20_000);
  buyHouse(charId, 'lodging');
  const worn = makeItem(`worn-${++seq}`, 'Worn Blade');
  addItem(charId, worn);
  run("UPDATE inventory SET slot = 'weapon' WHERE id = ?", worn.id);
  assert.equal(
    codeOf(() => storeItem(charId, worn.id)),
    'equipped_item',
  );

  const listed = makeItem(`listed-${++seq}`, 'Listed Blade');
  addItem(charId, listed);
  run('UPDATE inventory SET listed = 1 WHERE id = ?', listed.id);
  assert.equal(
    codeOf(() => storeItem(charId, listed.id)),
    'no_item',
  );
});

test('the chest has a hard limit set by the house type', () => {
  const { charId } = seedCharacter(20_000);
  buyHouse(charId, 'lodging');
  const ids: string[] = [];
  for (let i = 0; i < 11; i++) {
    const item = makeItem(`stack-${++seq}`, `Stack ${i}`);
    addItem(charId, item);
    ids.push(item.id);
  }
  for (let i = 0; i < 10; i++) storeItem(charId, ids[i]!);
  assert.equal(houseFor(loadCharacterOrThrow(charId)).storageUsed, 10);
  assert.equal(
    codeOf(() => storeItem(charId, ids[10]!)),
    'storage_full',
  );
  takeItem(charId, ids[0]!);
  storeItem(charId, ids[10]!);
  assert.equal(houseFor(loadCharacterOrThrow(charId)).storageUsed, 10);
});

test('another character cannot reach into your chest or bag', () => {
  const owner = seedCharacter(20_000);
  const other = seedCharacter(20_000);
  buyHouse(owner.charId, 'lodging');
  buyHouse(other.charId, 'lodging');
  const item = makeItem(`guarded-${++seq}`, 'Guarded Relic');
  addItem(owner.charId, item);
  storeItem(owner.charId, item.id);

  assert.equal(
    codeOf(() => takeItem(other.charId, item.id)),
    'no_storage_item',
  );
  assert.equal(
    codeOf(() => storeItem(other.charId, item.id)),
    'no_item',
  );

  const { charId: homeless } = seedCharacter(20_000);
  assert.equal(
    codeOf(() => takeItem(homeless, item.id)),
    'no_house',
  );
  assert.equal(
    codeOf(() => storeItem(homeless, item.id)),
    'no_house',
  );
  assert.equal(houseFor(loadCharacterOrThrow(owner.charId)).storage.length, 1, 'the owner keeps the item');
});

test('a visitor sees the room and the chest size, never its contents', () => {
  const owner = seedCharacter(20_000);
  buyHouse(owner.charId, 'townhouse');
  buyFurniture(owner.charId, 'oak-bench');
  placeFurniture(owner.charId, 'oak-bench', 1);
  const item = makeItem(`secret-${++seq}`, 'Secret Relic');
  addItem(owner.charId, item);
  storeItem(owner.charId, item.id);

  const visit = visitHouse(`  ${owner.name.toUpperCase()} `);
  assert.equal(visit.owner.name, owner.name);
  assert.equal(visit.house.typeId, 'townhouse');
  assert.equal(visit.house.slots, 5);
  assert.equal(visit.placed[0]?.name, 'Oak Bench');
  assert.equal(visit.storageUsed, 1);
  assert.equal(visit.storageCapacity, 20);
  assert.equal(JSON.stringify(visit).includes('Secret Relic'), false, 'the chest contents stay private');

  const { charId: homeless } = seedCharacter();
  assert.equal(
    codeOf(() => visitHouse(loadCharacterOrThrow(homeless).name)),
    'no_house',
  );
  assert.equal(
    codeOf(() => visitHouse('Nobody At All')),
    'no_character',
  );
});

test('a house can be named by its owner and visitors see the name', () => {
  const { charId } = seedCharacter(20_000);
  buyHouse(charId, 'lodging');
  const before = houseFor(loadCharacterOrThrow(charId));
  assert.equal(before.house?.name, 'Lodging Room', 'a new house shows its type name');
  assert.equal(before.house?.typeName, 'Lodging Room');

  const renamed = renameHouse(charId, '  The Quiet Nook  ');
  assert.equal(renamed.message, 'Your house is now called The Quiet Nook.');
  assert.equal(renamed.view.house?.name, 'The Quiet Nook');
  assert.equal(renamed.view.house?.typeName, 'Lodging Room');

  const visitor = seedCharacter(0);
  assert.equal(visitHouse(loadCharacterOrThrow(charId).name).house.name, 'The Quiet Nook');
  assert.equal(
    codeOf(() => renameHouse(visitor.charId, 'Squatter House')),
    'no_house',
    'only the owner can rename',
  );
  assert.equal(
    codeOf(() => renameHouse(charId, '   ')),
    'bad_house_name',
  );
  assert.equal(
    codeOf(() => renameHouse(charId, 'x'.repeat(41))),
    'bad_house_name',
  );

  const cleaned = renameHouse(charId, '  Nook\t\tTwo  ');
  assert.equal(cleaned.view.house?.name, 'Nook Two', 'spaces collapse and ends are trimmed');

  const audited = one<{ detail_json: string }>(
    "SELECT detail_json FROM audit_log WHERE actor_char_id = ? AND event = 'house.rename'",
    charId,
  );
  assert.ok(audited);
});

test('the guestbook records one note per visitor and the owner sees who visited', () => {
  const owner = seedCharacter(20_000);
  buyHouse(owner.charId, 'townhouse');
  renameHouse(owner.charId, 'The Lantern House');
  const first = seedCharacter(0);
  const second = seedCharacter(0);

  const signed = signGuestbook(owner.name, first.charId, '  A warm room.  ');
  assert.equal(signed.message, 'Your note is in the guestbook.');
  assert.equal(signed.view.house.name, 'The Lantern House');
  assert.equal(signed.view.guestbook.length, 1);
  assert.equal(signed.view.guestbook[0]?.visitorName, first.name);
  assert.equal(signed.view.guestbook[0]?.note, 'A warm room.');
  assert.ok((signed.view.guestbook[0]?.at ?? 0) > 0);

  const ownerView = houseFor(loadCharacterOrThrow(owner.charId));
  assert.equal(ownerView.guestbookCount, 1);
  assert.equal(ownerView.guestbook[0]?.visitorName, first.name);
  assert.equal(visitHouse(owner.name).guestbookCount, 1, 'a visitor reads the same book');

  // A second note replaces the first instead of stacking.
  const replaced = signGuestbook(owner.name, first.charId, 'I came back for the lamp.');
  assert.equal(replaced.view.guestbookCount, 1);
  assert.equal(replaced.view.guestbook[0]?.note, 'I came back for the lamp.');

  signGuestbook(owner.name, second.charId, 'Good tea, bad stairs.');
  const two = houseFor(loadCharacterOrThrow(owner.charId));
  assert.equal(two.guestbookCount, 2);
  assert.deepEqual(two.guestbook.map((entry) => entry.visitorName).sort(), [first.name, second.name].sort());

  assert.equal(
    codeOf(() => signGuestbook(owner.name, owner.charId, 'Hello me.')),
    'own_guestbook',
    'the owner cannot sign their own book',
  );
  assert.equal(
    codeOf(() => signGuestbook('Nobody At All', first.charId, 'Hello.')),
    'no_character',
  );
  const homeless = seedCharacter(0);
  assert.equal(
    codeOf(() => signGuestbook(homeless.name, first.charId, 'Hello.')),
    'no_house',
  );
  assert.equal(
    codeOf(() => signGuestbook(owner.name, first.charId, '   ')),
    'bad_note',
  );
  assert.equal(
    codeOf(() => signGuestbook(owner.name, first.charId, 'x'.repeat(161))),
    'bad_note',
  );

  const audited = one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM audit_log WHERE actor_char_id IN (?, ?) AND event = 'house.guestbook.sign'",
    first.charId,
    second.charId,
  );
  assert.equal(audited?.n, 3, 'first note, replacement and second visitor');
});

test('a lodging can grow into a townhouse and then an estate for the difference', () => {
  const { charId } = seedCharacter(20_000);
  buyHouse(charId, 'lodging');
  const start = loadCharacterOrThrow(charId).gold;

  const town = upgradeHouse(charId, 'townhouse');
  assert.equal(town.message, 'Townhouse — the Lodging Room grew around your things. Paid 3,300 gold; nothing moved.');
  assert.equal(loadCharacterOrThrow(charId).gold, start - 3_300);
  assert.equal(town.view.house?.typeId, 'townhouse');
  assert.equal(town.view.house?.slots, 5);
  assert.equal(town.view.house?.storageCapacity, 20);

  const estate = upgradeHouse(charId, 'estate');
  assert.equal(estate.message, 'Estate — the Townhouse grew around your things. Paid 7,500 gold; nothing moved.');
  assert.equal(loadCharacterOrThrow(charId).gold, start - 3_300 - 7_500);
  const row = one<{ house_type: string; price_paid: number }>(
    'SELECT house_type, price_paid FROM houses WHERE char_id = ?',
    charId,
  );
  assert.equal(row?.house_type, 'estate');
  assert.equal(row?.price_paid, HOUSE_BY_ID.get('estate')!.price, 'the ladder never costs more than the catalog');
  assert.equal(
    codeOf(() => buyHouse(charId, 'estate')),
    'already_owned',
    'a grown house still refuses a second purchase',
  );
});

test('a lodging can grow straight into an estate for 10,800 gold', () => {
  const { charId } = seedCharacter(20_000);
  buyHouse(charId, 'lodging');
  const start = loadCharacterOrThrow(charId).gold;
  const result = upgradeHouse(charId, 'estate');
  assert.equal(result.message, 'Estate — the Lodging Room grew around your things. Paid 10,800 gold; nothing moved.');
  assert.equal(loadCharacterOrThrow(charId).gold, start - 10_800);
  const row = one<{ house_type: string; price_paid: number }>(
    'SELECT house_type, price_paid FROM houses WHERE char_id = ?',
    charId,
  );
  assert.equal(row?.price_paid, 12_000);
});

test('an upgrade cannot go down, sideways, unknown or unpaid', () => {
  const { charId: homeless } = seedCharacter(20_000);
  assert.equal(
    codeOf(() => upgradeHouse(homeless, 'townhouse')),
    'no_house',
    'there is no silent purchase',
  );
  assert.equal(houseFor(loadCharacterOrThrow(homeless)).owned, false);

  const { charId } = seedCharacter(20_000);
  buyHouse(charId, 'townhouse');
  const gold = loadCharacterOrThrow(charId).gold;
  assert.equal(codeOf(() => upgradeHouse(charId, 'townhouse')), 'same_house');
  assert.equal(codeOf(() => upgradeHouse(charId, 'lodging')), 'no_downgrade');
  assert.equal(codeOf(() => upgradeHouse(charId, 'castle')), 'no_house_type');
  assert.equal(loadCharacterOrThrow(charId).gold, gold, 'refusals move no gold');
  const kept = one<{ house_type: string; price_paid: number }>(
    'SELECT house_type, price_paid FROM houses WHERE char_id = ?',
    charId,
  );
  assert.equal(kept?.house_type, 'townhouse');
  assert.equal(kept?.price_paid, 4_500);

  const { charId: short } = seedCharacter(1_200);
  buyHouse(short, 'lodging');
  run('UPDATE characters SET gold = 3299 WHERE id = ?', short);
  assert.equal(codeOf(() => upgradeHouse(short, 'townhouse')), 'insufficient_gold', 'one gold short');
  assert.equal(codeOf(() => upgradeHouse(short, 'estate')), 'insufficient_gold');
  assert.equal(loadCharacterOrThrow(short).gold, 3_299);
  const unchanged = one<{ house_type: string; price_paid: number }>(
    'SELECT house_type, price_paid FROM houses WHERE char_id = ?',
    short,
  );
  assert.equal(unchanged?.house_type, 'lodging');
  assert.equal(unchanged?.price_paid, 1_200);
  assert.equal(houseFor(loadCharacterOrThrow(short)).house?.slots, 3, 'no slot was gained');
});

test('an upgrade keeps the furniture, the chest, the book and the name', () => {
  const { charId } = seedCharacter(60_000);
  buyHouse(charId, 'lodging');
  renameHouse(charId, 'The Long Room');
  buyFurniture(charId, 'tallow-lamp');
  placeFurniture(charId, 'tallow-lamp', 3);
  const stored: string[] = [];
  for (let i = 0; i < 10; i++) {
    const item = makeItem(`kept-${++seq}`, `Kept ${i}`);
    addItem(charId, item);
    storeItem(charId, item.id);
    stored.push(item.id);
  }
  const visitor = seedCharacter(0);
  signGuestbook(loadCharacterOrThrow(charId).name, visitor.charId, 'Warm, and the stairs complain.');

  upgradeHouse(charId, 'townhouse');
  upgradeHouse(charId, 'estate');

  const view = houseFor(loadCharacterOrThrow(charId));
  assert.equal(view.house?.typeId, 'estate');
  assert.equal(view.house?.typeName, 'Estate');
  assert.equal(view.house?.name, 'The Long Room');
  assert.equal(view.placed.find((item) => item.slot === 3)?.id, 'tallow-lamp', 'the lamp stayed in slot 3');
  assert.equal(view.storageUsed, 10, 'the chest kept every stack');
  assert.equal(view.house?.storageCapacity, 30);
  assert.equal(view.guestbookCount, 1);
  assert.equal(view.guestbook[0]?.note, 'Warm, and the stairs complain.');
  assert.equal(view.ownedFurniture.find((item) => item.id === 'tallow-lamp')?.qty, 1);

  // The new slots 4 to 6 accept furniture, and the bigger chest takes 30 stacks.
  buyFurniture(charId, 'oak-bench');
  buyFurniture(charId, 'oak-bench');
  buyFurniture(charId, 'oak-bench');
  for (const slot of [4, 5, 6]) placeFurniture(charId, 'oak-bench', slot);
  assert.equal(houseFor(loadCharacterOrThrow(charId)).placed.length, 4);
  for (let i = 0; i < 21; i++) {
    const item = makeItem(`more-${++seq}`, `More ${i}`);
    addItem(charId, item);
    if (i < 20) storeItem(charId, item.id);
    else assert.equal(codeOf(() => storeItem(charId, item.id)), 'storage_full', 'the chest stops at 30');
  }
  assert.equal(houseFor(loadCharacterOrThrow(charId)).storageUsed, 30);
});

test('the Collector slot follows the house up', () => {
  const { charId } = seedCharacter(60_000);
  buyHouse(charId, 'lodging');
  run(
    'INSERT INTO character_access (character_id, access_id, granted_at) VALUES (?, ?, ?)',
    charId,
    'extra-decor-slot',
    NOW,
  );
  assert.equal(houseFor(loadCharacterOrThrow(charId)).house?.slots, 4, 'lodging 3 + 1');
  upgradeHouse(charId, 'townhouse');
  assert.equal(houseFor(loadCharacterOrThrow(charId)).house?.slots, 6, 'townhouse 5 + 1');
  upgradeHouse(charId, 'estate');
  assert.equal(houseFor(loadCharacterOrThrow(charId)).house?.slots, 7, 'estate 6 + 1');
});

test('the panel offers only bigger homes, with the exact difference', () => {
  const { charId } = seedCharacter(20_000);
  assert.deepEqual(houseFor(loadCharacterOrThrow(charId)).upgrades, [], 'a homeless character has nothing to grow');
  buyHouse(charId, 'lodging');
  const view = houseFor(loadCharacterOrThrow(charId));
  assert.deepEqual(
    view.upgrades.map((upgrade) => [upgrade.typeId, upgrade.charge]),
    [
      ['townhouse', 3_300],
      ['estate', 10_800],
    ],
  );
  assert.equal(view.upgrades[0]?.slots, 5);
  assert.equal(view.upgrades[0]?.storage, 20);
  assert.equal(view.upgrades[0]?.affordable, true);

  run('UPDATE characters SET gold = 3300 WHERE id = ?', charId);
  assert.equal(
    houseFor(loadCharacterOrThrow(charId)).upgrades[0]?.affordable,
    true,
    'gold equal to the charge is affordable',
  );
  run('UPDATE characters SET gold = 3299 WHERE id = ?', charId);
  assert.equal(houseFor(loadCharacterOrThrow(charId)).upgrades[0]?.affordable, false);

  run('UPDATE characters SET gold = 20000 WHERE id = ?', charId);
  upgradeHouse(charId, 'townhouse');
  assert.deepEqual(
    houseFor(loadCharacterOrThrow(charId)).upgrades.map((upgrade) => [upgrade.typeId, upgrade.charge]),
    [['estate', 7_500]],
  );
  upgradeHouse(charId, 'estate');
  assert.deepEqual(houseFor(loadCharacterOrThrow(charId)).upgrades, [], 'the estate is the top of the catalog');
});

test('one upgrade writes one audit row and a refusal writes none', () => {
  const { charId } = seedCharacter(20_000);
  buyHouse(charId, 'lodging');
  upgradeHouse(charId, 'townhouse');
  const row = one<{ detail_json: string }>(
    "SELECT detail_json FROM audit_log WHERE actor_char_id = ? AND event = 'house.upgrade'",
    charId,
  );
  assert.ok(row);
  assert.deepEqual(JSON.parse(row!.detail_json), { from: 'lodging', to: 'townhouse', charge: 3_300, pricePaid: 4_500 });

  const { charId: other } = seedCharacter(20_000);
  buyHouse(other, 'lodging');
  const gold = loadCharacterOrThrow(other).gold;
  assert.equal(codeOf(() => upgradeHouse(other, 'lodging')), 'same_house');
  assert.equal(codeOf(() => upgradeHouse(other, 'castle')), 'no_house_type');
  assert.equal(loadCharacterOrThrow(other).gold, gold);
  const count = one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM audit_log WHERE actor_char_id = ? AND event = 'house.upgrade'",
    other,
  );
  assert.equal(count?.n, 0, 'a refusal leaves no audit row');
});

test('a block shuts the house door and guestbook page in both directions', () => {
  const owner = seedCharacter(20_000);
  buyHouse(owner.charId, 'townhouse');
  renameHouse(owner.charId, 'The Shut Door');
  buyFurniture(owner.charId, 'oak-bench');
  placeFurniture(owner.charId, 'oak-bench', 1);
  const item = makeItem(`behind-${++seq}`, 'Chest Secret');
  addItem(owner.charId, item);
  storeItem(owner.charId, item.id);
  const visitor = seedCharacter(0);
  const third = seedCharacter(0);
  const homeless = seedCharacter(0);
  signGuestbook(owner.name, third.charId, 'Still welcome.');

  const ordinaryVisit = visitHouse(owner.name);
  const ordinaryPage = guestbookPage(owner.name);
  const thirdVisit = visitHouse(owner.name, third.charId);
  const thirdPage = guestbookPage(owner.name, null, third.charId);
  const ownerVisit = visitHouse(owner.name, owner.charId);
  const noHouseVisit = refusal(() => visitHouse(homeless.name));
  const noHousePage = refusal(() => guestbookPage(homeless.name));
  const cursor = ordinaryPage.entries[0]!.cursor;
  const noHousePageCursor = refusal(() => guestbookPage(homeless.name, cursor));
  assert.equal(noHouseVisit.code, 'no_house');
  assert.equal(noHousePage.code, 'no_house');

  blockPlayer(owner.charId, visitor.name);

  assert.deepEqual(
    refusal(() => visitHouse(owner.name, visitor.charId)),
    noHouseVisit,
    'a blocked visit matches the no-house answer',
  );
  assert.deepEqual(
    refusal(() => guestbookPage(owner.name, null, visitor.charId)),
    noHousePage,
    'a blocked page matches the no-house answer',
  );
  assert.deepEqual(
    refusal(() => guestbookPage(owner.name, cursor, visitor.charId)),
    noHousePageCursor,
    'a real cursor reveals nothing while blocked',
  );
  const blockedSign = refusal(() => signGuestbook(owner.name, visitor.charId, 'Let me in.'));
  assert.equal(blockedSign.code, noHouseVisit.code);
  assert.equal(blockedSign.message, noHouseVisit.message);

  // The owner's own view and unblocked readers are unchanged.
  assert.deepEqual(visitHouse(owner.name, owner.charId), ownerVisit);
  assert.deepEqual(visitHouse(owner.name, owner.charId), visitHouse(owner.name));
  assert.deepEqual(guestbookPage(owner.name, null, owner.charId), ordinaryPage);
  assert.deepEqual(visitHouse(owner.name, third.charId), thirdVisit);
  assert.deepEqual(guestbookPage(owner.name, null, third.charId), thirdPage);
  assert.deepEqual(visitHouse(owner.name), ordinaryVisit);
  assert.equal(JSON.stringify(ordinaryVisit).includes('Chest Secret'), false);

  unblockPlayer(owner.charId, visitor.name);
  assert.deepEqual(visitHouse(owner.name, visitor.charId), ordinaryVisit, 'unblock restores the visit');
  assert.deepEqual(guestbookPage(owner.name, null, visitor.charId), ordinaryPage, 'unblock restores the book');
  signGuestbook(owner.name, visitor.charId, 'Back again.');
  assert.equal(visitHouse(owner.name, visitor.charId).guestbookCount, 2);

  // The other direction closes the same door.
  blockPlayer(visitor.charId, owner.name);
  assert.deepEqual(
    refusal(() => visitHouse(owner.name, visitor.charId)),
    noHouseVisit,
    'blocking the owner shuts the same door',
  );
  assert.deepEqual(refusal(() => guestbookPage(owner.name, null, visitor.charId)), noHousePage);
  assert.deepEqual(refusal(() => guestbookPage(owner.name, cursor, visitor.charId)), noHousePageCursor);
  unblockPlayer(visitor.charId, owner.name);
  assert.deepEqual(visitHouse(owner.name, visitor.charId), visitHouse(owner.name));
});

test('a house and its furniture change no stat', () => {
  const { charId } = seedCharacter(20_000);
  const before = derivedFor(loadCharacterOrThrow(charId));
  buyHouse(charId, 'estate');
  buyFurniture(charId, 'moon-well');
  buyFurniture(charId, 'trophy-antlers');
  placeFurniture(charId, 'moon-well', 1);
  placeFurniture(charId, 'trophy-antlers', 2);
  const after = derivedFor(loadCharacterOrThrow(charId));
  assert.deepEqual(after, before);
});
