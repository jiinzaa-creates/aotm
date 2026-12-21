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
import {
  FURNITURE,
  FURNITURE_BY_ID,
  HOUSE_BY_ID,
  HOUSE_TYPES,
  MAX_GUESTBOOK_NOTE,
  MAX_HOUSE_NAME,
} from '../content/housing.ts';
import { guestbookTop, guestbookTotal } from './guestbook.ts';
import { pairBlocked } from './blocks.ts';
import { uid, type Character, type InventoryRow } from '../core.ts';
import { HttpError } from '../http.ts';
import { hasBagRoom, loadCharacterOrThrow, parseItem, saveCharacter, spendGold } from './character.ts';
import { itemBalance, recordItem } from './receipts.ts';
import { awardFor, hasAccess } from './achievements.ts';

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

export interface GuestbookEntryView {
  visitorName: string;
  note: string;
  at: number;
  cursor: string;
}

export interface HouseUpgradeOption {
  typeId: string;
  typeName: string;
  slots: number;
  storage: number;
  /** What the bigger home costs beyond what was already paid. */
  charge: number;
  affordable: boolean;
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
  house: {
    typeId: string;
    typeName: string;
    name: string;
    slots: number;
    storageCapacity: number;
    purchasedAt: number;
  } | null;
  upgrades: HouseUpgradeOption[];
  placed: PlacedView[];
  ownedFurniture: OwnedFurnitureView[];
  catalog: { id: string; name: string; price: number; category: string; desc: string; colors: [string, string] }[];
  storage: StorageItemView[];
  storageUsed: number;
  guestbook: GuestbookEntryView[];
  guestbookCount: number;
}

export interface HouseVisitView {
  owner: { name: string; level: number };
  house: { typeId: string; typeName: string; name: string; slots: number };
  placed: PlacedView[];
  storageUsed: number;
  storageCapacity: number;
  guestbook: GuestbookEntryView[];
  guestbookCount: number;
}

interface HouseRow {
  char_id: string;
  house_type: string;
  name: string;
  price_paid: number;
  purchased_at: number;
  updated_at: number;
}

/**
 * Decor slots: the house type's own count, plus one when the character holds the
 * Collector access. One helper, so the panel, the placement check and a visit
 * all agree on how many slots a house has.
 */
function decorSlots(charId: string, base: number): number {
  return base + (hasAccess(charId, 'extra-decor-slot') ? 1 : 0);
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

function guestbookCount(charId: string, viewerId?: string | null): number {
  return guestbookTotal(charId, viewerId);
}

/** One line, no control characters, 1–40 characters. */
function cleanHouseName(value: string): string {
  const name = value
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex -- deliberate: strip control and invisible characters from a display name
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name || name.length > MAX_HOUSE_NAME) {
    throw new HttpError(400, `A house name must be 1 to ${MAX_HOUSE_NAME} characters.`, 'bad_house_name');
  }
  return name;
}

/** One line, no control characters, 1–160 characters. */
function cleanNote(value: string): string {
  const note = value
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex -- deliberate: strip control and invisible characters from a public note
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!note || note.length > MAX_GUESTBOOK_NOTE) {
    throw new HttpError(400, `A note must be 1 to ${MAX_GUESTBOOK_NOTE} characters.`, 'bad_note');
  }
  return note;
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
  const typeIndex = type ? HOUSE_TYPES.findIndex((house) => house.id === type.id) : -1;
  const placed = row ? placedRows(char.id) : [];
  const stored = row ? storageRows(char.id) : [];
  const book = row ? guestbookTop(char.id, char.id) : [];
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

  // Only strictly bigger homes are offered; the catalog order decides what is
  // bigger, so a new tier is a content change and never a client guess.
  const upgrades: HouseUpgradeOption[] =
    row && type && typeIndex >= 0
      ? HOUSE_TYPES.slice(typeIndex + 1).map((higher) => {
          const charge = Math.max(0, higher.price - row.price_paid);
          return {
            typeId: higher.id,
            typeName: higher.name,
            slots: decorSlots(char.id, higher.slots),
            storage: higher.storage,
            charge,
            affordable: char.gold >= charge,
          };
        })
      : [];

  return {
    owned: Boolean(row && type),
    gold: char.gold,
    types: HOUSE_TYPES.map((house) => ({ ...house })),
    upgrades,
    house:
      row && type
        ? {
            typeId: type.id,
            typeName: type.name,
            name: row.name.trim() || type.name,
            slots: decorSlots(char.id, type.slots),
            storageCapacity: type.storage,
            purchasedAt: row.purchased_at,
          }
        : null,
    placed: placedView(placed),
    ownedFurniture,
    catalog: FURNITURE.map((item) => ({ ...item })),
    storage: storageView(stored),
    storageUsed: stored.length,
    guestbook: book as GuestbookEntryView[],
    guestbookCount: row ? guestbookCount(char.id, char.id) : 0,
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

    spendGold(char, def.price, { kind: 'shop', refType: 'house_buy', refId: def.id });
    saveCharacter(char);
    const now = Date.now();
    let inserted;
    try {
      inserted = run(
        'INSERT INTO houses (char_id, house_type, price_paid, purchased_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        char.id,
        def.id,
        def.price,
        now,
        now,
      );
    } catch (err) {
      throw new HttpError(400, 'You already own a house.', 'already_owned');
    }
    if (!inserted || inserted.changes !== 1) {
      throw new HttpError(400, 'You already own a house.', 'already_owned');
    }
    audit(char.id, 'house.buy', { houseType: def.id, price: def.price });
    awardFor(char.id);
    return { view: houseFor(char), message: `${def.name} bought for ${def.price} gold.`, character: char };
  });
}

/**
 * Growing into a bigger home. The charge is the difference between the target's
 * catalog price and what the character has already paid, so an upgrade ladder
 * never costs more than buying the biggest home outright. The type changes in
 * place: furniture, chest, guestbook and the chosen name all stay.
 */
export function upgradeHouse(
  charId: string,
  houseType: string,
): { view: HouseView; message: string; character: Character } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const house = requireHouse(char);
    const def = HOUSE_BY_ID.get(houseType);
    if (!def) throw new HttpError(404, 'No such house.', 'no_house_type');
    const from = HOUSE_BY_ID.get(house.house_type);
    const fromIndex = from ? HOUSE_TYPES.findIndex((entry) => entry.id === from.id) : -1;
    const toIndex = HOUSE_TYPES.findIndex((entry) => entry.id === def.id);
    if (!from || fromIndex < 0 || toIndex < 0) {
      throw new HttpError(500, 'The house type is missing from the catalog.', 'bad_house_type');
    }
    if (toIndex === fromIndex) throw new HttpError(400, 'You already live in that house.', 'same_house');
    if (toIndex < fromIndex) {
      throw new HttpError(400, 'A home only grows. There is no way back down.', 'no_downgrade');
    }

    const charge = Math.max(0, def.price - house.price_paid);
    if (char.gold < charge) {
      throw new HttpError(
        400,
        `Growing into the ${def.name} costs ${charge} gold more than you have paid.`,
        'insufficient_gold',
      );
    }

    spendGold(char, charge, { kind: 'shop', refType: 'house_upgrade', refId: def.id });
    saveCharacter(char);
    const paid = house.price_paid + charge;
    run(
      'UPDATE houses SET house_type = ?, price_paid = ?, updated_at = ? WHERE char_id = ?',
      def.id,
      paid,
      Date.now(),
      char.id,
    );
    audit(char.id, 'house.upgrade', { from: from.id, to: def.id, charge, pricePaid: paid });
    awardFor(char.id);
    return {
      view: houseFor(char),
      message: `${def.name} — the ${from.name} grew around your things. Paid ${charge.toLocaleString('en-US')} gold; nothing moved.`,
      character: char,
    };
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

    spendGold(char, def.price, { kind: 'shop', refType: 'house_furniture', refId: def.id });
    saveCharacter(char);
    run(
      `INSERT INTO house_furniture_owned (char_id, furniture_id, qty) VALUES (?, ?, 1)
       ON CONFLICT(char_id, furniture_id) DO UPDATE SET qty = house_furniture_owned.qty + 1`,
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
    const slots = decorSlots(char.id, type.slots);
    if (!Number.isInteger(slot) || slot < 1 || slot > slots) {
      throw new HttpError(400, `That house has slots 1 to ${slots}.`, 'bad_slot');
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

    const inserted = run(
      `INSERT INTO house_furniture_placed (char_id, slot, furniture_id, placed_at)
       SELECT ?, ?, ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM house_furniture_placed WHERE char_id = ? AND slot = ?
       )
       AND (
         SELECT COUNT(*) FROM house_furniture_placed WHERE char_id = ? AND furniture_id = ?
       ) < (
         SELECT qty FROM house_furniture_owned WHERE char_id = ? AND furniture_id = ?
       )`,
      char.id,
      slot,
      def.id,
      Date.now(),
      char.id,
      slot,
      char.id,
      def.id,
      char.id,
      def.id,
    );
    if (inserted.changes !== 1) {
      throw new HttpError(409, 'That slot or piece moved before it could be placed.', 'item_moved');
    }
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

    const removed = run(
      'DELETE FROM inventory WHERE id = ? AND char_id = ? AND listed = 0 AND slot IS NULL',
      row.id,
      char.id,
    );
    if (removed.changes !== 1) {
      throw new HttpError(409, 'That item moved before it could be stored.', 'item_moved');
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
    recordItem(char.id, row.template_id, row.qty, itemBalance(char.id, row.template_id), {
      kind: 'transfer',
      refType: 'house_store',
      refId: row.template_id,
    });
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
    const item = parseItem(row.item_json);
    if (!hasBagRoom(char.id, item, row.qty)) {
      throw new HttpError(409, 'Your bag is full.', 'inventory_full');
    }

    const claimed = run(
      'DELETE FROM house_storage WHERE char_id = ? AND inventory_id = ?',
      char.id,
      row.inventory_id,
    );
    if (claimed.changes !== 1) {
      throw new HttpError(409, 'That item is no longer in your chest.', 'no_storage_item');
    }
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
    recordItem(char.id, row.template_id, row.qty, itemBalance(char.id, row.template_id), {
      kind: 'transfer',
      refType: 'house_take',
      refId: row.template_id,
    });
    audit(char.id, 'house.take', { inventoryId: row.inventory_id, templateId: row.template_id, qty: row.qty });
    return { view: houseFor(char), message: 'Taken from your chest.' };
  });
}

export function visitHouse(name: string, viewerId?: string | null): HouseVisitView {
  const owner = one<{ id: string; name: string; level: number }>(
    'SELECT id, name, level FROM characters WHERE name_lower = ?',
    String(name ?? '').normalize('NFC').trim().toLowerCase(),
  );
  if (!owner) throw new HttpError(404, 'No such character.', 'no_character');
  // A pair-blocked visitor reads the same answer a character without a house
  // gives, before any house detail or count is built.
  if (viewerId && pairBlocked(viewerId, owner.id)) {
    throw new HttpError(404, 'That character has no house yet.', 'no_house');
  }
  const house = houseRow(owner.id);
  const type = house ? HOUSE_BY_ID.get(house.house_type) : undefined;
  if (!house || !type) throw new HttpError(404, 'That character has no house yet.', 'no_house');

  return {
    owner: { name: owner.name, level: owner.level },
    house: {
      typeId: type.id,
      typeName: type.name,
      name: house.name.trim() || type.name,
      slots: decorSlots(owner.id, type.slots),
    },
    placed: placedView(placedRows(owner.id)),
    storageUsed: storageRows(owner.id).length,
    storageCapacity: type.storage,
    guestbook: guestbookTop(owner.id, viewerId) as GuestbookEntryView[],
    guestbookCount: guestbookCount(owner.id, viewerId),
  };
}

export function renameHouse(charId: string, name: string): { view: HouseView; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    requireHouse(char);
    const clean = cleanHouseName(name);
    run('UPDATE houses SET name = ?, updated_at = ? WHERE char_id = ?', clean, Date.now(), char.id);
    audit(char.id, 'house.rename', { name: clean });
    return { view: houseFor(char), message: `Your house is now called ${clean}.` };
  });
}

/** One note per visitor per house; a second note replaces the first. */
export function signGuestbook(
  ownerName: string,
  visitorId: string,
  note: string,
): { view: HouseVisitView; message: string } {
  return tx(() => {
    const visitor = loadCharacterOrThrow(visitorId);
    const owner = one<{ id: string; name: string; level: number }>(
      'SELECT id, name, level FROM characters WHERE name_lower = ?',
      String(ownerName ?? '').normalize('NFC').trim().toLowerCase(),
    );
    if (!owner) throw new HttpError(404, 'No such character.', 'no_character');
    if (owner.id === visitor.id) throw new HttpError(400, 'You cannot sign your own guestbook.', 'own_guestbook');
    if (pairBlocked(visitor.id, owner.id)) throw new HttpError(404, 'That character has no house yet.', 'no_house');
    const house = houseRow(owner.id);
    if (!house) throw new HttpError(404, 'That character has no house yet.', 'no_house');
    const clean = cleanNote(note);

    run(
      `INSERT INTO house_guestbook (id, house_char_id, visitor_char_id, visitor_name, note, visited_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(house_char_id, visitor_char_id) DO UPDATE SET
         visitor_name = excluded.visitor_name, note = excluded.note, visited_at = excluded.visited_at`,
      uid(),
      owner.id,
      visitor.id,
      visitor.name,
      clean,
      Date.now(),
    );
    audit(visitor.id, 'house.guestbook.sign', { ownerCharId: owner.id, noteLength: clean.length });
    return { view: visitHouse(owner.name, visitor.id), message: 'Your note is in the guestbook.' };
  });
}
