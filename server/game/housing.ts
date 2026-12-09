/**
 * Player housing.
 *
 * One house per character, bought once for gold. The house type sets the slot
 * count and the chest size. Furniture is owned per character (a count per piece)
 * and placed in numbered slots; a piece can stand in one slot at a time. The
 * chest moves whole inventory instances in and out and keeps the instance id and
 * item JSON, so a stored sword comes back as the same sword.
 *
 * Nothing here touches a character stat. Every action writes an audit row.
 */
import { all, audit, one, run, tx } from '../db.ts';
import { FURNITURE, FURNITURE_BY_ID, HOUSE_BY_ID, HOUSE_TYPES } from '../content/housing.ts';
import type { Character, InventoryRow } from '../core.ts';
import { HttpError } from '../http.ts';
import { loadCharacterOrThrow, parseItem, saveCharacter, spendGold } from './character.ts';

export interface PlacedView {
  slot: number;
  id: string;
  name: string;
  category: string;
  colors: [string, string];
}

export interface OwnedFurnitureView {
  id: string;
  name: string;
  category: string;
  price: number;
  qty: number;
  placed: number;
  colors: [string, string];
}

export interface StorageItemView {
  inventoryId: string;
  templateId: string;
  name: string;
  rarity: string;
  qty: number;
}

export interface HouseView {
  owned: boolean;
  gold: number;
  types: {
    id: string;
    name: string;
    price: number;
    slots: number;
    storage: number;
    desc: string;
    colors: [string, string];
  }[];
  house: { typeId: string; name: string; slots: number; storageCapacity: number; purchasedAt: number } | null;
  placed: PlacedView[];
  ownedFurniture: OwnedFurnitureView[];
  catalog: { id: string; name: string; price: number; category: string; desc: string; colors: [string, string] }[];
  storage: StorageItemView[];
  storageUsed: number;
}

export interface HouseVisitView {
  owner: { name: string; level: number };
  house: { typeId: string; name: string; slots: number };
  placed: PlacedView[];
  storageUsed: number;
  storageCapacity: number;
}

interface HouseRow {
  char_id: string;
  house_type: string;
  price_paid: number;
  purchased_at: number;
  updated_at: number;
}

function houseRow(charId: string): HouseRow | undefined {
  return one<HouseRow>('SELECT * FROM houses WHERE char_id = ?', charId);
}

function requireHouse(char: Character): HouseRow {
  const row = houseRow(char.id);
  if (!row) throw new HttpError(400, 'You do not own a house yet.', 'no_house');
  return row;
}

function placedRows(charId: string): { slot: number; furniture_id: string }[] {
  return all<{ slot: number; furniture_id: string }>(
    'SELECT slot, furniture_id FROM house_furniture_placed WHERE char_id = ? ORDER BY slot',
    charId,
  );
}

function storageRows(charId: string): { inventory_id: string; item_json: string; template_id: string; qty: number }[] {
  return all<{ inventory_id: string; item_json: string; template_id: string; qty: number }>(
    'SELECT inventory_id, item_json, template_id, qty FROM house_storage WHERE char_id = ? ORDER BY stored_at ASC',
    charId,
  );
}

function placedView(rows: { slot: number; furniture_id: string }[]): PlacedView[] {
  const out: PlacedView[] = [];
  for (const row of rows) {
    const def = FURNITURE_BY_ID.get(row.furniture_id);
    if (!def) continue;
    out.push({ slot: row.slot, id: def.id, name: def.name, category: def.category, colors: def.colors });
  }
  return out;
}

function storageView(
  rows: { inventory_id: string; item_json: string; template_id: string; qty: number }[],
): StorageItemView[] {
  return rows.map((row) => {
    const item = parseItem(row.item_json);
    return {
      inventoryId: row.inventory_id,
      templateId: row.template_id,
      name: item.name,
      rarity: item.rarity,
      qty: row.qty,
    };
  });
}

export function houseFor(char: Character): HouseView {
  const row = houseRow(char.id);
  const type = row ? HOUSE_BY_ID.get(row.house_type) : undefined;
  const placed = row ? placedRows(char.id) : [];
  const stored = row ? storageRows(char.id) : [];
  const ownedRows = row
    ? all<{ furniture_id: string; qty: number }>(
        'SELECT furniture_id, qty FROM house_furniture_owned WHERE char_id = ? ORDER BY furniture_id',
        char.id,
      )
    : [];
  const placedCount = new Map<string, number>();
  for (const item of placed) placedCount.set(item.furniture_id, (placedCount.get(item.furniture_id) ?? 0) + 1);

  const ownedFurniture: OwnedFurnitureView[] = [];
  for (const owned of ownedRows) {
    const def = FURNITURE_BY_ID.get(owned.furniture_id);
    if (!def) continue;
    ownedFurniture.push({
      id: def.id,
      name: def.name,
      category: def.category,
      price: def.price,
      qty: owned.qty,
      placed: placedCount.get(def.id) ?? 0,
      colors: def.colors,
    });
  }

  return {
    owned: Boolean(row && type),
    gold: char.gold,
    types: HOUSE_TYPES.map((house) => ({ ...house })),
    house:
      row && type
        ? {
            typeId: type.id,
            name: type.name,
            slots: type.slots,
            storageCapacity: type.storage,
            purchasedAt: row.purchased_at,
          }
        : null,
    placed: placedView(placed),
    ownedFurniture,
    catalog: FURNITURE.map((item) => ({ ...item })),
    storage: storageView(stored),
    storageUsed: stored.length,
  };
}

export function buyHouse(
  charId: string,
  houseType: string,
): { view: HouseView; message: string; character: Character } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const def = HOUSE_BY_ID.get(houseType);
    if (!def) throw new HttpError(404, 'No such house.', 'no_house_type');
    if (houseRow(char.id)) throw new HttpError(400, 'You already own a house.', 'already_owned');
    if (char.gold < def.price) throw new HttpError(400, `That house costs ${def.price} gold.`, 'insufficient_gold');

    spendGold(char, def.price);
    saveCharacter(char);
    const now = Date.now();
    run(
      'INSERT INTO houses (char_id, house_type, price_paid, purchased_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      char.id,
      def.id,
      def.price,
      now,
      now,
    );
    audit(char.id, 'house.buy', { houseType: def.id, price: def.price });
    return { view: houseFor(char), message: `${def.name} bought for ${def.price} gold.`, character: char };
  });
}

export function buyFurniture(
  charId: string,
  furnitureId: string,
): { view: HouseView; message: string; character: Character } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    requireHouse(char);
    const def = FURNITURE_BY_ID.get(furnitureId);
    if (!def) throw new HttpError(404, 'No such furniture.', 'no_furniture');
    if (char.gold < def.price) throw new HttpError(400, `That costs ${def.price} gold.`, 'insufficient_gold');

    spendGold(char, def.price);
    saveCharacter(char);
    run(
      `INSERT INTO house_furniture_owned (char_id, furniture_id, qty) VALUES (?, ?, 1)
       ON CONFLICT(char_id, furniture_id) DO UPDATE SET qty = qty + 1`,
      char.id,
      def.id,
    );
    audit(char.id, 'house.furniture.buy', { furnitureId: def.id, price: def.price });
    return { view: houseFor(char), message: `Bought ${def.name} for ${def.price} gold.`, character: char };
  });
}

export function placeFurniture(
  charId: string,
  furnitureId: string,
  slot: number,
): { view: HouseView; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const house = requireHouse(char);
    const type = HOUSE_BY_ID.get(house.house_type);
    if (!type) throw new HttpError(500, 'The house type is missing from the catalog.', 'bad_house_type');
    if (!Number.isInteger(slot) || slot < 1 || slot > type.slots) {
      throw new HttpError(400, `That house has slots 1 to ${type.slots}.`, 'bad_slot');
    }
    const def = FURNITURE_BY_ID.get(furnitureId);
    if (!def) throw new HttpError(404, 'No such furniture.', 'no_furniture');

    const occupied = one<{ furniture_id: string }>(
      'SELECT furniture_id FROM house_furniture_placed WHERE char_id = ? AND slot = ?',
      char.id,
      slot,
    );
    if (occupied) throw new HttpError(400, 'That slot is taken. Remove what is there first.', 'slot_taken');

    const owned = one<{ qty: number }>(
      'SELECT qty FROM house_furniture_owned WHERE char_id = ? AND furniture_id = ?',
      char.id,
      def.id,
    );
    if (!owned) throw new HttpError(400, 'You do not own that furniture.', 'not_owned');
    const placed = one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM house_furniture_placed WHERE char_id = ? AND furniture_id = ?',
      char.id,
      def.id,
    );
    if ((placed?.n ?? 0) >= owned.qty) {
      throw new HttpError(400, 'Every piece you own of that furniture is already placed.', 'none_spare');
    }

    run(
      'INSERT INTO house_furniture_placed (char_id, slot, furniture_id, placed_at) VALUES (?, ?, ?, ?)',
      char.id,
      slot,
      def.id,
      Date.now(),
    );
    audit(char.id, 'house.place', { furnitureId: def.id, slot });
    return { view: houseFor(char), message: `${def.name} placed in slot ${slot}.` };
  });
}

export function removeFurniture(charId: string, slot: number): { view: HouseView; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    requireHouse(char);
    const row = one<{ furniture_id: string }>(
      'SELECT furniture_id FROM house_furniture_placed WHERE char_id = ? AND slot = ?',
      char.id,
      slot,
    );
    if (!row) throw new HttpError(400, 'That slot is empty.', 'empty_slot');

    run('DELETE FROM house_furniture_placed WHERE char_id = ? AND slot = ?', char.id, slot);
    audit(char.id, 'house.remove', { furnitureId: row.furniture_id, slot });
    return { view: houseFor(char), message: 'Furniture returned to your store.' };
  });
}

export function storeItem(charId: string, inventoryId: string): { view: HouseView; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const house = requireHouse(char);
    const type = HOUSE_BY_ID.get(house.house_type);
    if (!type) throw new HttpError(500, 'The house type is missing from the catalog.', 'bad_house_type');

    const row = one<InventoryRow>(
      'SELECT * FROM inventory WHERE id = ? AND char_id = ? AND listed = 0',
      inventoryId,
      char.id,
    );
    if (!row) throw new HttpError(404, 'Item not found in your inventory.', 'no_item');
    if (row.slot) throw new HttpError(400, 'Unequip that item first.', 'equipped_item');

    const used = one<{ n: number }>('SELECT COUNT(*) AS n FROM house_storage WHERE char_id = ?', char.id);
    if ((used?.n ?? 0) >= type.storage) {
      throw new HttpError(400, `Your chest holds ${type.storage} stacks.`, 'storage_full');
    }

    run(
      `INSERT INTO house_storage (char_id, inventory_id, item_json, template_id, qty, stored_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      char.id,
      row.id,
      row.item_json,
      row.template_id,
      row.qty,
      Date.now(),
    );
    run('DELETE FROM inventory WHERE id = ? AND char_id = ?', row.id, char.id);
    audit(char.id, 'house.store', { inventoryId: row.id, templateId: row.template_id, qty: row.qty });
    return { view: houseFor(char), message: 'Stored in your chest.' };
  });
}

export function takeItem(charId: string, inventoryId: string): { view: HouseView; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    requireHouse(char);
    const row = one<{ inventory_id: string; item_json: string; template_id: string; qty: number }>(
      'SELECT inventory_id, item_json, template_id, qty FROM house_storage WHERE char_id = ? AND inventory_id = ?',
      char.id,
      inventoryId,
    );
    if (!row) throw new HttpError(404, 'That item is not in your chest.', 'no_storage_item');

    run(
      `INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at)
       VALUES (?, ?, ?, ?, NULL, ?, 0, ?)`,
      row.inventory_id,
      char.id,
      row.item_json,
      row.template_id,
      row.qty,
      Date.now(),
    );
    run('DELETE FROM house_storage WHERE char_id = ? AND inventory_id = ?', char.id, row.inventory_id);
    audit(char.id, 'house.take', { inventoryId: row.inventory_id, templateId: row.template_id, qty: row.qty });
    return { view: houseFor(char), message: 'Taken from your chest.' };
  });
}

export function visitHouse(name: string): HouseVisitView {
  const owner = one<{ id: string; name: string; level: number }>(
    'SELECT id, name, level FROM characters WHERE name_lower = ?',
    name.trim().toLowerCase(),
  );
  if (!owner) throw new HttpError(404, 'No such character.', 'no_character');
  const house = houseRow(owner.id);
  const type = house ? HOUSE_BY_ID.get(house.house_type) : undefined;
  if (!house || !type) throw new HttpError(404, 'That character has no house yet.', 'no_house');

  return {
    owner: { name: owner.name, level: owner.level },
    house: { typeId: type.id, name: type.name, slots: type.slots },
    placed: placedView(placedRows(owner.id)),
    storageUsed: storageRows(owner.id).length,
    storageCapacity: type.storage,
  };
}
