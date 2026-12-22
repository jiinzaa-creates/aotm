/** Equipment, enhancement, salvage, crafting, market. All transactional. */
import { all, one, run, tx, audit } from '../db.ts';
import { EQUIPMENT_KINDS, ITEM_BY_ID, RECIPE_BY_ID, RECIPES } from '../content/items.ts';
import { RARITY_BY_ID } from '../content/items.ts';
import { PROFESSION_LABELS, tierFor } from '../content/professions.ts';
import {
  craftRefundChance,
  craftedQty,
  grantProfessionPoints,
  learnRecipe,
  learnedRecipeIds,
  professionTier,
  recipeLock,
  refundInput,
  rollCraftRarity,
} from './professions.ts';
import { isPassOnlyItem } from '../content/pass.ts';
import { notify } from '../notices.ts';
import type { Character, InventoryRow, ItemInstance, Slot } from '../core.ts';
import { chance, uid } from '../core.ts';
import { HttpError } from '../http.ts';
import {
  addItem,
  countMaterials,
  countUnkeptMaterials,
  bagUsedSlots,
  derivedFor,
  grantGold,
  hasBagRoom,
  loadCharacterOrThrow,
  parseItem,
  removeItem,
  saveCharacter,
  spendGold,
} from './character.ts';
import { generateItem } from './loot.ts';
import { charismaSellFactor, sellValue } from './formulas.ts';
import { saleCeilingFor } from './shop.ts';
import { blockedPeerIds, pairBlocked } from './blocks.ts';
import { grantXp } from './progression.ts';
import { progressQuestObjectives } from './quests.ts';
import { violatesBareHands } from './prestige.ts';
import { itemBalance, recordGold, recordItem, recordXp } from './receipts.ts';

export const EQUIP_SLOTS: Slot[] = ['weapon', 'head', 'chest', 'legs', 'hands', 'feet', 'ring', 'amulet', 'relic'];

/**
 * A season reward is paid to the account once, so it stays with that account: it
 * cannot be sold to a vendor, salvaged, or listed on the market. Every other
 * item in the bag keeps the paths it always had.
 */
function refusePassOnly(item: ItemInstance): void {
  if (isPassOnlyItem(item.templateId)) {
    throw new HttpError(400, 'A season reward stays with the account that earned it.', 'not_sellable');
  }
}

/**
 * A kept item stays in the bag: it cannot be sold, salvaged, listed, consumed
 * as crafting material, or offered in a trade. The player must unmark it first.
 */
function refuseKept(row: InventoryRow): void {
  if (row.kept) {
    throw new HttpError(400, "You've marked this as kept. Unmark it first if you mean to part with it.", 'kept');
  }
}
export const SLOT_LABELS: Record<string, string> = {
  weapon: 'Weapon',
  head: 'Head',
  chest: 'Chest',
  legs: 'Legs',
  hands: 'Hands',
  feet: 'Feet',
  ring: 'Ring',
  amulet: 'Amulet',
  relic: 'Relic',
};

export interface ItemView extends ItemInstance {
  inventoryId: string;
  qty: number;
  equipped: boolean;
  slotLabel: string;
  value: number;
  rarityColor: string;
  /** Gold to restore this piece to 100 durability; 0 when full, absent when it has none. */
  repairCost?: number;
  /** Player-set keep flag. Private bag state: never shown to other players. */
  kept?: boolean;
  /** Avatar art from the template, when it has any. Null for most items. */
  appearance?: { art: string; layer: string };
}

/** `cha` is the viewer's charisma: a silver tongue gets a better price from a vendor. */
export function itemView(row: InventoryRow, cha = 0): ItemView {
  const item = parseItem(row.item_json);
  const bonus = Math.round(sellValue(item) * charismaSellFactor(cha));
  const ceiling = saleCeilingFor(item.templateId, cha);
  const hasWear = (EQUIPMENT_KINDS as readonly string[]).includes(item.kind);
  const durability = hasWear
    ? Math.max(0, Math.min(100, Math.round(item.durability ?? row.durability ?? 100)))
    : undefined;
  return {
    ...item,
    durability,
    repairCost: hasWear ? repairCostFor({ tier: item.tier, durability }) : undefined,
    inventoryId: row.id,
    qty: row.qty,
    equipped: Boolean(row.slot),
    slotLabel: SLOT_LABELS[row.slot ?? item.slot] ?? 'Misc',
    value: ceiling === null ? bonus : Math.min(bonus, ceiling),
    rarityColor: RARITY_BY_ID.get(item.rarity)?.color ?? '#9aa4b2',
    kept: Boolean(row.kept),
    appearance: ITEM_BY_ID.get(item.templateId)?.appearance,
  };
}

export function setKept(
  charId: string,
  inventoryId: string,
  kept: boolean,
): { message: string; item: ItemView } {
  return tx(() => {
    const row = one<InventoryRow>('SELECT * FROM inventory WHERE id = ?', inventoryId);
    if (!row || row.char_id !== charId) {
      throw new HttpError(404, 'Item not found in your inventory.', 'no_item');
    }
    if (row.listed) {
      throw new HttpError(400, 'Unlist the item before changing its kept state.', 'listed');
    }
    const updated = run('UPDATE inventory SET kept = ? WHERE id = ? AND char_id = ? AND listed = 0', kept ? 1 : 0, row.id, charId);
    if (updated.changes !== 1) throw new HttpError(404, 'Item not found in your inventory.', 'no_item');
    row.kept = kept ? 1 : 0;
    const cha = derivedFor(loadCharacterOrThrow(charId)).attrs.cha;
    const item = itemView(row, cha);
    return { message: kept ? 'Kept.' : 'Unkept.', item };
  });
}

export function inventoryView(charId: string): { items: ItemView[]; equipped: Record<string, ItemView | null> } {
  // One pickup order for every owned row, worn or carried: oldest first, newest
  // last, with the row id breaking a same-millisecond tie. Panels that promise
  // "newest last" or sort by Newest read this order instead of guessing it.
  const rows = all<InventoryRow>(
    'SELECT * FROM inventory WHERE char_id = ? AND listed = 0 ORDER BY created_at ASC, id ASC',
    charId,
  );
  const cha = derivedFor(loadCharacterOrThrow(charId)).attrs.cha;
  const view = (row: InventoryRow) => itemView(row, cha);
  const items = rows.map(view);
  const equipped: Record<string, ItemView | null> = {};
  for (const slot of EQUIP_SLOTS) equipped[slot] = null;
  for (const row of rows) {
    if (!row.slot) continue;
    equipped[row.slot] = view(row);
  }
  return { items, equipped };
}

function ownedRow(charId: string, inventoryId: string): InventoryRow {
  const row = one<InventoryRow>(
    'SELECT * FROM inventory WHERE id = ? AND char_id = ? AND listed = 0',
    inventoryId,
    charId,
  );
  if (!row) throw new HttpError(404, 'Item not found in your inventory.', 'no_item');
  return row;
}

export function equip(charId: string, inventoryId: string): { character: Character; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = ownedRow(charId, inventoryId);
    const item = parseItem(row.item_json);
    if (item.kind === 'material' || item.kind === 'consumable' || item.kind === 'manual') {
      throw new HttpError(400, 'That item cannot be equipped.', 'not_equippable');
    }
    const slot = item.slot;
    if (!EQUIP_SLOTS.includes(slot)) throw new HttpError(400, 'That item has no equipment slot.', 'not_equippable');
    if (char.level < item.minLevel) throw new HttpError(400, `Requires level ${item.minLevel}.`, 'low_level');
    // A Bare Hands vow is checked on the server at the moment of equipping, so
    // no client can put an uncommon piece back on the character.
    if (violatesBareHands(char, item)) {
      throw new HttpError(400, 'Bare Hands: only common gear can be worn while the vow holds.', 'constraint_vow');
    }

    const current = one<InventoryRow>(
      'SELECT * FROM inventory WHERE char_id = ? AND slot = ? AND listed = 0',
      charId,
      slot,
    );
    if (current && current.id !== row.id) run('UPDATE inventory SET slot = NULL WHERE id = ?', current.id);
    run('UPDATE inventory SET slot = ? WHERE id = ?', slot, row.id);

    const stats = derivedFor(char);
    char.power = stats.power;
    saveCharacter(char);
    return { character: char, message: `Equipped ${item.name}.` };
  });
}

export function unequip(charId: string, inventoryId: string): { character: Character; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = ownedRow(charId, inventoryId);
    const item = parseItem(row.item_json);
    run('UPDATE inventory SET slot = NULL WHERE id = ?', row.id);
    const stats = derivedFor(char);
    char.power = stats.power;
    saveCharacter(char);
    return { character: char, message: `Unequipped ${item.name}.` };
  });
}

export function sell(
  charId: string,
  inventoryId: string,
  confirm: boolean | string | Record<string, unknown> = false,
): { character: Character; gold: number; message: string; buybackId: string } {
  const confirmed =
    confirm === true ||
    (typeof confirm === 'string' && ['confirm', 'force', 'yes', 'ok', 'allow', 'displace', 'replace', 'overwrite', 'true'].includes(confirm.toLowerCase())) ||
    (typeof confirm === 'object' && confirm !== null && !!(
      (confirm as any).confirm || (confirm as any).force || (confirm as any).confirmed ||
      (confirm as any).allow || (confirm as any).accept || (confirm as any).replace ||
      (confirm as any).overwrite || (confirm as any).displace || (confirm as any).ok ||
      (confirm as any).yes
    ));

  // A full shelf means this sale will push the oldest held sale off. Tell the
  // player which one before anything is written, and prune nothing on refusal.
  const nowCheck = Date.now();
  pruneBuyback(charId, nowCheck);
  const shelfRows = all<{ id: string; item_json: string; sold_at: number }>(
    'SELECT id, item_json, sold_at FROM buyback WHERE char_id = ? ORDER BY sold_at DESC, id DESC',
    charId,
  );
  const toDrop = Math.max(0, shelfRows.length + 1 - BUYBACK_LIMIT);
  if (toDrop > 0 && !confirmed) {
    const displaced = shelfRows.slice(shelfRows.length - toDrop);
    const names = displaced
      .map((row) => {
        try {
          return parseItem(row.item_json).name;
        } catch {
          return 'a held item';
        }
      })
      .join(', ');
    throw new HttpError(
      409,
      `Selling this pushes ${names} off the merchant's shelf. Confirm to sell anyway.`,
      'buyback_displace',
    );
  }
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = ownedRow(charId, inventoryId);
    if (row.slot) throw new HttpError(400, 'Unequip the item before selling it.', 'equipped');
    refuseKept(row);
    // An item already on a trade table cannot be sold under the other side:
    // the snapshot they agreed on must still resolve or cancel cleanly.
    const onTrade = one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM trade_items ti JOIN trades t ON t.id = ti.trade_id WHERE ti.inventory_id = ? AND t.status IN ('open', 'locked', 'invited')`,
      row.id,
    );
    if (onTrade && onTrade.n > 0) throw new HttpError(400, 'That item is on the trade table.', 'in_trade');
    const item = parseItem(row.item_json);
    refusePassOnly(item);
    const cha = derivedFor(char).attrs.cha;
    // The charisma bonus scales with no ceiling, so the sale is held at or below
    // what a merchant asks for the same item: buying at the one-gold floor and
    // selling back must never profit.
    const ceiling = saleCeilingFor(item.templateId, cha);
    const bonus = Math.round(sellValue(item) * charismaSellFactor(cha));
    const unit = ceiling === null ? bonus : Math.min(bonus, ceiling);
    const value = unit * Math.max(1, row.qty);
    // Claim the row atomically: if a second tab sold or moved it after the read,
    // the delete matches nothing and no gold is minted twice for one item.
    const removed = run(
      'DELETE FROM inventory WHERE id = ? AND char_id = ? AND listed = 0 AND slot IS NULL AND (kept = 0 OR kept IS NULL)',
      row.id,
      charId,
    );
    if (removed.changes !== 1) {
      throw new HttpError(409, 'That item is no longer in your bag.', 'no_item');
    }
    const receipt = { kind: 'shop' as const, refType: 'merchant_sale', refId: item.templateId };
    recordItem(charId, item.templateId, Math.max(1, row.qty), itemBalance(charId, item.templateId), {
      ...receipt,
      refType: 'merchant_sale_item',
    });
    grantGold(char, value, receipt);
    // The merchant keeps a copy of what was just sold, so a misclick can be
    // undone for exactly what was paid. Written in the same transaction as the
    // delete and the gold, so a failure here rolls the whole sale back.
    const buybackId = uid();
    run(
      'INSERT INTO buyback (id, char_id, item_json, qty, price_paid, sold_at) VALUES (?, ?, ?, ?, ?, ?)',
      buybackId,
      charId,
      row.item_json,
      Math.max(1, row.qty),
      value,
      Date.now(),
    );
    pruneBuyback(charId, Date.now());
    saveCharacter(char);
    audit(charId, 'sell', { item: item.name, value, qty: row.qty });
    return {
      character: char,
      gold: value,
      message: `Sold ${row.qty} × ${item.name} for ${value} gold. It's on the merchant's shelf if that was a mistake.`,
      buybackId,
    };
  });
}

export const BUYBACK_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const BUYBACK_LIMIT = 12;

interface BuybackRow {
  id: string;
  char_id: string;
  item_json: string;
  qty: number;
  price_paid: number;
  sold_at: number;
}

export interface BuybackView {
  id: string;
  buybackId: string;
  item: ItemView;
  name: string;
  qty: number;
  price: number;
  pricePaid: number;
  soldAt: number;
  expiresAt: number;
  timeLeft: number;
  timeLeftMs: number;
  remainingMs: number;
  timeLeftLabel: string;
  timeLeftText: string;
  timeLeftFormatted: string;
  remainingText: string;
  timeText: string;
}

export function formatBuybackTime(ms: number): string {
  const capped = Math.max(0, Math.min(Number(ms) || 0, BUYBACK_RETENTION_MS));
  if (capped <= 0) return 'expired';
  const minutes = Math.max(1, Math.ceil(capped / 60_000));
  if (minutes < 60) return `${minutes}m left`;
  if (minutes < 1440) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? `${hours}h left` : `${hours}h ${rest}m left`;
  }
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  return hours === 0 ? `${days}d left` : `${days}d ${hours}h left`;
}
export const formatBuybackTimeLeft = formatBuybackTime;
export const formatBuybackRemaining = formatBuybackTime;
export const buybackTimeLeft = formatBuybackTime;
export const buybackTimeText = formatBuybackTime;
export const formatTimeLeft = formatBuybackTime;

function pruneBuyback(charId: string, now = Date.now()): void {
  run('DELETE FROM buyback WHERE char_id = ? AND sold_at < ?', charId, now - BUYBACK_RETENTION_MS);
  const rows = all<{ id: string }>(
    'SELECT id FROM buyback WHERE char_id = ? ORDER BY sold_at DESC, id DESC',
    charId,
  );
  for (const row of rows.slice(BUYBACK_LIMIT)) {
    run('DELETE FROM buyback WHERE id = ?', row.id);
  }
}

export function buybackShelf(charId: string): BuybackView[] {
  pruneBuyback(charId, Date.now());
  const rows = all<BuybackRow>(
    'SELECT * FROM buyback WHERE char_id = ? ORDER BY sold_at DESC, id DESC LIMIT ?',
    charId,
    BUYBACK_LIMIT,
  );
  const now = Date.now();
  const cha = derivedFor(loadCharacterOrThrow(charId)).attrs.cha;
  return rows.map((row) => {
    const item = parseItem(row.item_json);
    const view = itemView(
      {
        id: row.id,
        char_id: charId,
        item_json: row.item_json,
        slot: null,
        qty: row.qty,
        listed: 0,
        kept: 0,
        created_at: row.sold_at,
        template_id: item.templateId,
      } as InventoryRow,
      cha,
    );
    view.inventoryId = row.id;
    const expiresAt = row.sold_at + BUYBACK_RETENTION_MS;
    const remaining = Math.max(0, expiresAt - now);
    return {
      id: row.id,
      buybackId: row.id,
      item: view,
      name: item.name,
      qty: row.qty,
      price: row.price_paid,
      pricePaid: row.price_paid,
      soldAt: row.sold_at,
      expiresAt,
      timeLeft: remaining,
      timeLeftMs: remaining,
      remainingMs: remaining,
      timeLeftLabel: formatBuybackTime(remaining),
      timeLeftText: formatBuybackTime(remaining),
      timeLeftFormatted: formatBuybackTime(remaining),
      remainingText: formatBuybackTime(remaining),
      timeText: formatBuybackTime(remaining),
    };
  });
}

export function buyBack(
  charId: string,
  buybackId: string,
): { character: Character; message: string; gold?: number } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    // Owner-only: a row that belongs to someone else answers exactly like a
    // missing one, so the endpoint cannot probe other characters' shelves.
    const row = one<BuybackRow>('SELECT * FROM buyback WHERE id = ? AND char_id = ?', buybackId, charId);
    if (!row) throw new HttpError(404, 'That sale is no longer on the shelf.', 'no_buyback');
    const now = Date.now();
    if (row.sold_at < now - BUYBACK_RETENTION_MS) {
      run('DELETE FROM buyback WHERE id = ?', row.id);
      throw new HttpError(404, 'That sale is no longer on the shelf.', 'no_buyback');
    }
    const item = parseItem(row.item_json);
    const price = row.price_paid;
    if (char.gold < price) {
      throw new HttpError(400, `Buying back costs ${price} gold.`, 'insufficient_gold');
    }
    if (!hasBagRoom(charId, item, row.qty)) {
      throw new HttpError(409, 'Your bag is full.', 'inventory_full');
    }
    // Claim the shelf row atomically before paying. Two tabs buying the same
    // held sale cannot both pass: only the delete that changes one row wins.
    const claimed = run(
      'DELETE FROM buyback WHERE id = ? AND char_id = ? AND sold_at >= ?',
      row.id,
      charId,
      now - BUYBACK_RETENTION_MS,
    );
    if (claimed.changes !== 1) {
      throw new HttpError(404, 'That sale is no longer on the shelf.', 'no_buyback');
    }
    const paid = run('UPDATE characters SET gold = gold - ? WHERE id = ? AND gold >= ?', price, charId, price);
    if (paid.changes === 0) {
      throw new HttpError(400, `Buying back costs ${price} gold.`, 'insufficient_gold');
    }
    char.gold -= price;
    const receipt = { kind: 'shop' as const, refType: 'buyback', refId: item.templateId };
    recordGold(charId, -price, char.gold, receipt);
    run(
      'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, kept, created_at) VALUES (?, ?, ?, ?, NULL, ?, 0, 0, ?)',
      uid(),
      charId,
      row.item_json,
      item.templateId,
      Math.max(1, row.qty),
      Date.now(),
    );
    recordItem(charId, item.templateId, Math.max(1, row.qty), itemBalance(charId, item.templateId), receipt);
    saveCharacter(char);
    audit(charId, 'buyback', { item: item.name, value: price, qty: row.qty });
    return {
      character: char,
      gold: char.gold,
      message: `Bought back ${row.qty} × ${item.name} for ${price} gold.`,
    };
  });
}

export function salvage(
  charId: string,
  inventoryId: string,
): { character: Character; message: string; dust: number; gold: number; learned: string[]; tierUp: number | null } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = ownedRow(charId, inventoryId);
    if (row.slot) throw new HttpError(400, 'Unequip the item before salvaging it.', 'equipped');
    refuseKept(row);
    // An item already on a trade table cannot be destroyed under the other
    // side: the snapshot they agreed on must still resolve or cancel cleanly.
    const onTrade = one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM trade_items ti JOIN trades t ON t.id = ti.trade_id WHERE ti.inventory_id = ? AND t.status IN ('open', 'locked', 'invited')`,
      row.id,
    );
    if (onTrade && onTrade.n > 0) throw new HttpError(400, 'That item is on the trade table.', 'in_trade');
    const item = parseItem(row.item_json);
    refusePassOnly(item);
    if (item.kind === 'material') throw new HttpError(400, 'Materials cannot be salvaged.', 'bad_item');
    // The smithing trade learns a little from every wreck: a second-tier piece
    // teaches the salvage recipes it can reveal, and tier 4 on the trade returns
    // one more unit of dust.
    const equipment = (EQUIPMENT_KINDS as readonly string[]).includes(item.kind);
    const tradeTier = tierFor(char.professions.smithing ?? 0);
    const learned: string[] = [];
    for (const recipe of RECIPES) {
      if (recipe.discovery !== 'salvage' || !equipment) continue;
      const condition = recipe.discoverOn;
      if (!condition || condition.kind !== 'salvage' || item.tier < condition.minTier) continue;
      const name = learnRecipe(charId, recipe.id, 'salvage');
      if (name) learned.push(name);
    }
    const perUnitDust = 1 + item.tier + item.affixes.length + (tradeTier >= 4 ? 1 : 0);
    const perUnitGold = Math.round(sellValue(item) * 0.35);
    const units = Math.max(1, row.qty);
    const dust = perUnitDust * units;
    const gold = perUnitGold * units;
    // Re-read the whole row inside the transaction so a concurrent equip,
    // list, keep, enhance or move cannot destroy a stale copy of it.
    const fresh = one<{
      id: string;
      item_json: string;
      template_id: string;
      slot: string | null;
      qty: number;
      listed: number;
      kept: number;
    }>(
      'SELECT id, item_json, template_id, slot, qty, listed, kept FROM inventory WHERE id = ? AND char_id = ?',
      row.id,
      charId,
    );
    if (!fresh || fresh.listed || fresh.slot || fresh.kept) {
      throw new HttpError(409, 'That item moved before it could be salvaged.', 'item_moved');
    }
    if (fresh.qty !== row.qty) {
      throw new HttpError(409, 'That item moved before it could be salvaged.', 'item_moved');
    }
    const freshItem = parseItem(fresh.item_json);
    if (
      isPassOnlyItem(freshItem.templateId) ||
      freshItem.kind === 'material'
    ) {
      throw new HttpError(409, 'That item moved before it could be salvaged.', 'item_moved');
    }
    const removed = run(
      'DELETE FROM inventory WHERE id = ? AND char_id = ? AND listed = 0 AND slot IS NULL AND (kept = 0 OR kept IS NULL) AND qty = ?',
      row.id,
      charId,
      row.qty,
    );
    if (removed.changes !== 1) throw new HttpError(409, 'That item moved before it could be salvaged.', 'item_moved');
    recordItem(charId, item.templateId, Math.max(1, row.qty), itemBalance(charId, item.templateId), {
      kind: 'salvage',
      refType: 'salvage_input',
      refId: item.templateId,
    });
    addItem(charId, generateItem('aether-dust', 'common'), dust, {
      kind: 'salvage',
      refType: 'salvage_output',
      refId: item.templateId,
    });
    grantGold(char, gold, { kind: 'salvage', refType: 'salvage', refId: item.templateId });
    const award = equipment && item.tier >= 2 ? grantProfessionPoints(char, 'smithing', 1) : null;
    saveCharacter(char);
    audit(charId, 'salvage', { item: item.name, dust, gold, points: equipment && item.tier >= 2 ? 1 : 0 });
    const parts = [`Salvaged ${units > 1 ? `${units} × ` : ''}${item.name} into ${dust} Aether Dust and ${gold} gold.`];
    if (award?.tierUp) parts.push(`${PROFESSION_LABELS.smithing} reached ${award.tierName}.`);
    if (learned.length > 0) parts.push(`New recipe: ${learned.join(', ')}.`);
    return {
      character: char,
      message: parts.join(' '),
      dust,
      gold,
      learned,
      tierUp: award?.tierUp ?? null,
    };
  });
}

export interface EnhancePreview {
  cost: number;
  dust: number;
  chance: number;
  upgrade: number;
  maxed: boolean;
}

export function enhancePreview(item: ItemInstance): EnhancePreview {
  const upgrade = item.upgrade;
  return {
    cost: 40 * item.tier * (upgrade + 1),
    dust: 1 + Math.floor(upgrade / 2) + item.tier,
    chance: Math.max(0.35, 0.95 - upgrade * 0.06),
    upgrade,
    maxed: upgrade >= 10,
  };
}

export function enhance(
  charId: string,
  inventoryId: string,
): {
  character: Character;
  success: boolean;
  upgrade: number;
  message: string;
} {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = ownedRow(charId, inventoryId);
    const item = parseItem(row.item_json);
    if (!['weapon', 'armor', 'accessory', 'relic'].includes(item.kind)) {
      throw new HttpError(400, 'Only equipment can be enhanced.', 'bad_item');
    }
    const preview = enhancePreview(item);
    if (preview.maxed) throw new HttpError(400, 'This item is already at maximum enhancement.', 'maxed');
    if (char.gold < preview.cost)
      throw new HttpError(400, `Enhancement costs ${preview.cost} gold.`, 'insufficient_gold');
    const totalDust = countMaterials(charId, 'aether-dust');
    const unkeptDust = countUnkeptMaterials(charId, 'aether-dust');
    if (totalDust < preview.dust) {
      throw new HttpError(400, `Enhancement requires ${preview.dust} Aether Dust.`, 'no_materials');
    }
    if (unkeptDust < preview.dust) {
      throw new HttpError(400, 'Enhancement requires unkept Aether Dust; some of what you own is marked kept.', 'kept');
    }

    spendGold(char, preview.cost, { kind: 'enhance', refType: 'enhance', refId: item.templateId });
    consumeMaterial(charId, 'aether-dust', preview.dust);
    recordItem(charId, 'aether-dust', preview.dust, itemBalance(charId, 'aether-dust'), {
      kind: 'enhance',
      refType: 'enhance_dust',
      refId: item.templateId,
    });

    const success = chance(preview.chance);
    let message: string;
    if (success) {
      item.upgrade += 1;
      message = `${item.name} glows and settles at +${item.upgrade}.`;
    } else if (item.upgrade >= 5 && chance(0.35)) {
      item.upgrade -= 1;
      message = `The enhancement collapses. ${item.name} drops to +${item.upgrade}.`;
    } else {
      message = `The enhancement fails. ${item.name} is unchanged.`;
    }
    // Claim the row we read: a concurrent enhance or any other writer that
    // moved the item in the meantime loses the race instead of overwriting it.
    const written = run(
      'UPDATE inventory SET item_json = ? WHERE id = ? AND item_json = ?',
      JSON.stringify(item),
      row.id,
      row.item_json,
    );
    if (written.changes !== 1) throw new HttpError(409, 'That item moved before it could be enhanced.', 'item_moved');
    const stats = derivedFor(char);
    char.power = stats.power;
    saveCharacter(char);
    audit(charId, 'enhance', { item: item.name, success, upgrade: item.upgrade, cost: preview.cost });
    return { character: char, success, upgrade: item.upgrade, message };
  });
}

function consumeMaterial(charId: string, templateId: string, qty: number): void {
  const rows = all<InventoryRow>(
    'SELECT * FROM inventory WHERE char_id = ? AND listed = 0 AND template_id = ? ORDER BY created_at ASC',
    charId,
    templateId,
  );
  const unkeptRows = rows.filter((row) => !row.kept);
  const unkeptTotal = unkeptRows.reduce((sum, row) => sum + row.qty, 0);
  const allTotal = rows.reduce((sum, row) => sum + row.qty, 0);
  if (unkeptTotal < qty) {
    if (allTotal >= qty) {
      throw new HttpError(
        400,
        'Not enough unkept material: some of what you own is marked kept. Unmark it first if you mean to use it.',
        'kept',
      );
    }
    throw new HttpError(400, 'Not enough materials.', 'no_materials');
  }
  let remaining = qty;
  for (const row of unkeptRows) {
    if (remaining <= 0) break;
    const take = Math.min(row.qty, remaining);
    remaining -= take;
    if (take >= row.qty) {
      const removed = run('DELETE FROM inventory WHERE id = ? AND char_id = ? AND listed = 0 AND qty = ?', row.id, charId, row.qty);
      if (removed.changes !== 1) throw new HttpError(409, 'Materials moved before they could be used.', 'item_moved');
    } else {
      const updated = run('UPDATE inventory SET qty = qty - ? WHERE id = ? AND char_id = ? AND listed = 0 AND qty >= ?', take, row.id, charId, take);
      if (updated.changes !== 1) throw new HttpError(409, 'Materials moved before they could be used.', 'item_moved');
    }
  }
  if (remaining > 0) throw new HttpError(400, 'Not enough materials.', 'no_materials');
}

export interface CraftResult {
  character: Character;
  message: string;
  output: string;
  /** Server-rolled quality of the crafted instance. Materials and potions stay common. */
  quality: string;
  qualityLabel: string;
  /** Name of the one unit a refund returned, or null. */
  refunded: string | null;
  /** Points this craft paid the trade. */
  professionPoints: number;
  tierUp: number | null;
  learned: string[];
}

/**
 * Craft one recipe. The client sends a recipe id and nothing else: the tier, the
 * quality roll, the refund, the points and the quantity are all resolved here,
 * inside one transaction. A recipe the character has not discovered, or a tier
 * the trade has not reached, is refused before a coin or a unit is spent.
 */
export function craft(charId: string, recipeId: string): CraftResult {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const recipe = RECIPE_BY_ID.get(recipeId);
    if (!recipe) throw new HttpError(404, 'Unknown recipe.', 'no_recipe');
    const learnedRows = learnedRecipeIds(charId);
    const lock = recipeLock(char, learnedRows, recipe);
    if (lock) throw new HttpError(400, lock, 'recipe_locked');
    if (char.level < recipe.minLevel) throw new HttpError(400, `Requires level ${recipe.minLevel}.`, 'low_level');
    if (char.gold < recipe.gold) throw new HttpError(400, `Crafting costs ${recipe.gold} gold.`, 'insufficient_gold');
    for (const material of recipe.materials) {
      const total = countMaterials(charId, material.id);
      const unkept = countUnkeptMaterials(charId, material.id);
      if (total < material.qty) {
        throw new HttpError(
          400,
          `Requires ${material.qty} × ${ITEM_BY_ID.get(material.id)?.name ?? material.id}.`,
          'no_materials',
        );
      }
      if (unkept < material.qty) {
        throw new HttpError(
          400,
          `Requires ${material.qty} × ${ITEM_BY_ID.get(material.id)?.name ?? material.id}, but some of what you own is marked kept.`,
          'kept',
        );
      }
    }

    const tier = professionTier(char, recipe.profession);
    const craftReceipt = { kind: 'enhance' as const, refType: 'craft', refId: recipe.id };
    spendGold(char, recipe.gold, { ...craftReceipt, refType: 'craft_gold' });
    for (const material of recipe.materials) {
      consumeMaterial(charId, material.id, material.qty);
      recordItem(charId, material.id, material.qty, itemBalance(charId, material.id), {
        ...craftReceipt,
        refType: 'craft_material',
      });
    }

    const outputKind = ITEM_BY_ID.get(recipe.output)?.kind;
    const equipment = Boolean(outputKind && (EQUIPMENT_KINDS as readonly string[]).includes(outputKind));
    const quality = equipment ? rollCraftRarity(tier) : 'common';
    const item = generateItem(recipe.output, quality);
    const qty = craftedQty(recipe, tier);
    addItem(charId, item, qty, { ...craftReceipt, refType: 'craft_output' });

    // A refund returns one unit of the most plentiful input, in the same
    // transaction. It is a chance the bench prints, never a hidden bonus.
    let refunded: string | null = null;
    const input = refundInput(recipe);
    if (input && chance(craftRefundChance(tier))) {
      addItem(charId, generateItem(input.id, 'common'), 1, { ...craftReceipt, refType: 'craft_refund' });
      refunded = ITEM_BY_ID.get(input.id)?.name ?? input.id;
    }

    const award = grantProfessionPoints(char, recipe.profession, recipe.tier);
    saveCharacter(char);
    audit(charId, 'craft', {
      recipe: recipe.id,
      output: recipe.output,
      qty,
      quality,
      refunded,
      points: recipe.tier,
    });

    const questUpdates = progressQuestObjectives(charId, 'craft', recipe.output, qty);
    const qualityLabel = RARITY_BY_ID.get(quality)?.name ?? quality;
    const parts = [`Crafted ${qty} × ${item.name}${quality !== 'common' ? ` (${qualityLabel})` : ''}.`];
    if (refunded) parts.push(`Refunded 1 × ${refunded}.`);
    if (award.tierUp) parts.push(`${PROFESSION_LABELS[recipe.profession]} reached ${award.tierName}.`);
    if (award.learned.length > 0) parts.push(`New recipe: ${award.learned.join(', ')}.`);
    for (const update of questUpdates) parts.push(`Quest updated: ${update.questName} (${update.done}/${update.total}).`);

    return {
      character: char,
      message: parts.join(' '),
      output: item.name,
      quality,
      qualityLabel,
      refunded,
      professionPoints: recipe.tier,
      tierUp: award.tierUp,
      learned: award.learned,
    };
  });
}

/* ------------------------------------------------------------------ market -- */

export interface MarketListing {
  id: string;
  sellerName: string;
  price: number;
  item: ItemView;
  createdAt: number;
}

/** How many listings one page of the board carries. */
export const MARKET_PAGE_SIZE = 60;

/** One page of the board, and how many listings are open in all. */
export interface MarketPage {
  listings: MarketListing[];
  /** Every open listing, not only the ones this page carries. */
  total: number;
}

/** The cursor that reads the listings older than `listing`. */
export function marketCursor(listing: MarketListing): string {
  return `${listing.createdAt}:${listing.id}`;
}

/**
 * A cursor is a created time plus a listing id. Two listings can share a
 * millisecond, so the id is the tiebreaker: `created_at` alone would skip one
 * row and repeat another at a page boundary. A cursor that does not parse is
 * ignored, so a hand-edited link still shows the newest page.
 */
function marketCursorOf(before: string | null | undefined): { createdAt: number; id: string } | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const createdAt = Number(before.slice(0, cut));
  const id = before.slice(cut + 1);
  if (!Number.isInteger(createdAt) || createdAt <= 0 || id.length > 64) return null;
  return { createdAt, id };
}

function marketCursorStringIsCursor(value: string): boolean {
  const cut = value.indexOf(':');
  if (cut <= 0 || cut === value.length - 1) return false;
  const createdAt = Number(value.slice(0, cut));
  return Number.isInteger(createdAt) && createdAt > 0;
}

function blockedSellerClause(blocked: Set<string>): { sql: string; params: string[] } {
  if (blocked.size === 0) return { sql: '', params: [] };
  const placeholders = [...blocked].map(() => '?').join(', ');
  return { sql: ` AND m.seller_char_id NOT IN (${placeholders})`, params: [...blocked] };
}

function marketRows(viewerCharId: string | null, cursor: { createdAt: number; id: string } | null): MarketListing[] {
  const blocked = viewerCharId ? blockedPeerIds(viewerCharId) : new Set<string>();
  const { sql: blockedSql, params: blockedParams } = blockedSellerClause(blocked);
  const rows = all<{
    id: string;
    seller_name: string;
    price: number;
    created_at: number;
    item_json: string;
    qty: number;
    slot: string | null;
    item_row_id: string;
    template_id: string;
  }>(
    cursor
      ? `SELECT m.id, m.seller_name, m.price, m.created_at, i.item_json, i.qty, i.slot, i.id AS item_row_id, i.template_id
         FROM market m JOIN inventory i ON i.id = m.item_id
         WHERE m.status = 'open'${blockedSql} AND (m.created_at < ? OR (m.created_at = ? AND m.id < ?))
         ORDER BY m.created_at DESC, m.id DESC LIMIT ${MARKET_PAGE_SIZE}`
      : `SELECT m.id, m.seller_name, m.price, m.created_at, i.item_json, i.qty, i.slot, i.id AS item_row_id, i.template_id
         FROM market m JOIN inventory i ON i.id = m.item_id
         WHERE m.status = 'open'${blockedSql} ORDER BY m.created_at DESC, m.id DESC LIMIT ${MARKET_PAGE_SIZE}`,
    ...blockedParams,
    ...(cursor ? [cursor.createdAt, cursor.createdAt, cursor.id] : []),
  );
  return rows.map((r) => {
    const item = itemView({
      id: r.item_row_id,
      char_id: '',
      item_json: r.item_json,
      slot: r.slot,
      qty: r.qty,
      listed: 1,
      kept: 0,
      created_at: r.created_at,
      template_id: r.template_id,
    } as InventoryRow);
    delete item.kept;
    return {
      id: r.id,
      sellerName: r.seller_name,
      price: r.price,
      createdAt: r.created_at,
      item,
    };
  });
}

/** The newest page of the board, which is what a character state carries. */
export function marketListings(viewerCharId?: string | null): MarketListing[] {
  return marketRows(viewerCharId ?? null, null);
}

/** Every open listing, so the client can say how much it has not read yet. */
export function marketTotal(viewerCharId?: string | null): number {
  const blocked = viewerCharId ? blockedPeerIds(viewerCharId) : new Set<string>();
  const { sql, params } = blockedSellerClause(blocked);
  return one<{ n: number }>(`SELECT COUNT(*) AS n FROM market m WHERE m.status = 'open'${sql}`, ...params)?.n ?? 0;
}

/** One page of the board, newest first, plus the size of the whole board. */
export function marketPage(a?: string | null, b?: string | null): MarketPage {
  let beforeStr: string | null = null;
  let viewer: string | null = null;
  const classify = (value: string | null | undefined) => {
    if (value == null) return;
    if (marketCursorStringIsCursor(value)) {
      if (beforeStr == null) beforeStr = value;
    } else {
      if (viewer == null) viewer = value;
    }
  };
  if (a != null && b != null) {
    classify(a);
    classify(b);
  } else if (a != null) {
    classify(a);
  }
  return { listings: marketRows(viewer, marketCursorOf(beforeStr)), total: marketTotal(viewer) };
}

const MARKET_TAX = 0.05;

export function listOnMarket(charId: string, inventoryId: string, price: number): { message: string } {
  if (!Number.isInteger(price) || price < 1 || price > 5_000_000) {
    throw new HttpError(400, 'Price must be a whole number between 1 and 5,000,000.', 'bad_price');
  }
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = ownedRow(charId, inventoryId);
    if (row.slot) throw new HttpError(400, 'Unequip the item before listing it.', 'equipped');
    refuseKept(row);
    // An item already on a trade table cannot be listed under the other side.
    const onTrade = one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM trade_items ti JOIN trades t ON t.id = ti.trade_id WHERE ti.inventory_id = ? AND t.status IN ('open', 'locked', 'invited')`,
      row.id,
    );
    if (onTrade && onTrade.n > 0) throw new HttpError(400, 'That item is on the trade table.', 'in_trade');
    refusePassOnly(parseItem(row.item_json));
    const marked = run(
      'UPDATE inventory SET listed = 1 WHERE id = ? AND char_id = ? AND listed = 0',
      row.id,
      charId,
    );
    if (marked.changes !== 1) {
      const still = one<{ listed: number }>(
        'SELECT listed FROM inventory WHERE id = ? AND char_id = ?',
        row.id,
        charId,
      );
      if (!still) throw new HttpError(404, 'Item not found in your inventory.', 'no_item');
      throw new HttpError(409, 'That item is already listed.', 'listed');
    }
    run(
      'INSERT INTO market (id, seller_char_id, seller_name, item_id, price, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      uid(),
      charId,
      char.name,
      row.id,
      price,
      Date.now(),
      'open',
    );
    audit(charId, 'market_list', { item: row.id, price });
    const item = parseItem(row.item_json);
    return { message: `${item.name} listed for ${price} gold.` };
  });
}

export function buyFromMarket(charId: string, listingId: string): { character: Character; message: string } {
  const outcome = tx(() => {
    const buyer = loadCharacterOrThrow(charId);
    const listing = one<{
      id: string;
      seller_char_id: string;
      item_id: string;
      price: number;
      status: string;
      seller_name: string;
    }>('SELECT id, seller_char_id, item_id, price, status, seller_name FROM market WHERE id = ?', listingId);
    if (!listing) throw new HttpError(404, 'Listing not found.', 'no_listing');
    if (listing.status !== 'open') throw new HttpError(409, 'That listing is no longer available.', 'sold');
    if (listing.seller_char_id === charId) throw new HttpError(400, 'You cannot buy your own listing.', 'self_trade');
    if (pairBlocked(charId, listing.seller_char_id)) throw new HttpError(409, 'That listing is no longer available.', 'sold');
    if (buyer.gold < listing.price) throw new HttpError(400, 'Not enough gold.', 'insufficient_gold');

    const itemRow = one<InventoryRow>('SELECT * FROM inventory WHERE id = ? AND listed = 1', listing.item_id);
    if (!itemRow) throw new HttpError(409, 'That item is no longer available.', 'sold');
    const item = parseItem(itemRow.item_json);
    if (!hasBagRoom(charId, item, itemRow.qty)) throw new HttpError(409, 'Your bag is full.', 'inventory_full');

    // money first (conditional), then ownership
    const paid = run(
      'UPDATE characters SET gold = gold - ? WHERE id = ? AND gold >= ?',
      listing.price,
      charId,
      listing.price,
    );
    if (paid.changes === 0) throw new HttpError(400, 'Not enough gold.', 'insufficient_gold');

    const claimed = run(
      'UPDATE market SET status = ?, buyer_char_id = ? WHERE id = ? AND status = ?',
      'sold',
      charId,
      listing.id,
      'open',
    );
    if (claimed.changes === 0) throw new HttpError(409, 'Someone else bought it first.', 'sold');

    run(
      'UPDATE inventory SET char_id = ?, listed = 0, slot = NULL, template_id = template_id WHERE id = ?',
      charId,
      itemRow.id,
    );
    const payout = Math.floor(listing.price * (1 - MARKET_TAX));
    run('UPDATE characters SET gold = gold + ? WHERE id = ?', payout, listing.seller_char_id);

    buyer.gold -= listing.price;
    const marketReceipt = { kind: 'market' as const, refType: 'market_buy', refId: listing.id, counterparty: listing.seller_char_id };
    recordGold(charId, -listing.price, buyer.gold, marketReceipt);
    recordItem(charId, item.templateId, itemRow.qty, itemBalance(charId, item.templateId), {
      ...marketReceipt,
      refType: 'market_buy_item',
    });
    const sellerFinal = one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', listing.seller_char_id)?.gold ?? payout;
    const fee = listing.price - payout;
    recordGold(listing.seller_char_id, listing.price, sellerFinal + fee, {
      kind: 'market',
      refType: 'market_sale',
      refId: listing.id,
      counterparty: charId,
    });
    if (fee > 0) {
      recordGold(listing.seller_char_id, -fee, sellerFinal, {
        kind: 'market',
        refType: 'market_tax',
        refId: listing.id,
        counterparty: charId,
      });
    }
    recordItem(listing.seller_char_id, item.templateId, itemRow.qty, itemBalance(listing.seller_char_id, item.templateId), {
      kind: 'market',
      refType: 'market_sell_item',
      refId: listing.id,
      counterparty: charId,
    });
    audit(charId, 'market_buy', {
      listing: listing.id,
      item: item.name,
      price: listing.price,
      seller: listing.seller_char_id,
      payout,
    });
    saveCharacter(buyer);
    return {
      result: {
        character: buyer,
        message: `Bought ${item.name} from ${listing.seller_name} for ${listing.price} gold.`,
      },
      // What the seller is told, once the sale has committed. A second buyer
      // that loses the race changes no row and so writes no notice.
      sale: {
        listingId: listing.id,
        sellerId: listing.seller_char_id,
        item: item.name,
        buyer: buyer.name,
        price: listing.price,
        payout,
      },
    };
  });
  notify(outcome.sale.sellerId, 'market_sold', outcome.sale, {
    dedupeKey: `market-sold:${outcome.sale.listingId}`,
    actorId: charId,
  });
  return outcome.result;
}

export function cancelListing(charId: string, listingId: string): { message: string } {
  return tx(() => {
    const listing = one<{ id: string; seller_char_id: string; item_id: string; status: string }>(
      'SELECT * FROM market WHERE id = ?',
      listingId,
    );
    if (!listing) throw new HttpError(404, 'Listing not found.', 'no_listing');
    if (listing.seller_char_id !== charId) throw new HttpError(403, 'Not your listing.', 'not_yours');
    if (listing.status !== 'open') throw new HttpError(400, 'That listing is closed.', 'closed');
    const itemRow = one<InventoryRow>('SELECT * FROM inventory WHERE id = ?', listing.item_id);
    if (itemRow) {
      const item = parseItem(itemRow.item_json);
      if (!hasBagRoom(charId, item, itemRow.qty)) {
        throw new HttpError(409, 'Your bag is full.', 'inventory_full');
      }
    }
    const cancelled = run(
      "UPDATE market SET status = ?, buyer_char_id = NULL WHERE id = ? AND status = 'open'",
      'cancelled',
      listing.id,
    );
    if (cancelled.changes !== 1) {
      throw new HttpError(400, 'That listing is closed.', 'closed');
    }
    run('UPDATE inventory SET listed = 0 WHERE id = ?', listing.item_id);
    return { message: 'Listing cancelled. The item is back in your inventory.' };
  });
}

export function myListings(charId: string): MarketListing[] {
  const rows = all<{
    id: string;
    seller_name: string;
    price: number;
    created_at: number;
    item_json: string;
    qty: number;
    slot: string | null;
    item_row_id: string;
    template_id: string;
  }>(
    `SELECT m.id, m.seller_name, m.price, m.created_at, i.item_json, i.qty, i.slot, i.id AS item_row_id, i.template_id
     FROM market m JOIN inventory i ON i.id = m.item_id
     WHERE m.seller_char_id = ? AND m.status = 'open' ORDER BY m.created_at DESC, m.id DESC`,
    charId,
  );
  return rows.map((r) => {
    const item = itemView({
      id: r.item_row_id,
      char_id: charId,
      item_json: r.item_json,
      slot: r.slot,
      qty: r.qty,
      listed: 1,
      kept: 0,
      created_at: r.created_at,
      template_id: r.template_id,
    } as InventoryRow);
    delete item.kept;
    return {
      id: r.id,
      sellerName: r.seller_name,
      price: r.price,
      createdAt: r.created_at,
      item,
    };
  });
}

export interface ConsumableUseSummary {
  requested: number;
  used: number;
  remaining: number;
  healed: number;
  energyRestored: number;
  staminaRestored: number;
  xpGained: number;
  levelUps: number;
  stoppedAtFull: boolean;
  cured: boolean;
}

/**
 * Uses one or more units of a carried consumable.
 *
 * `qty` is clamped to what is owned, and `stopAtFull` (the default) shortens the
 * batch to the units that still do something: one draught at 10 health short of
 * full is used, the other four stay in the bag. A batch that would do nothing
 * at all refuses and consumes none. Manuals always use exactly one.
 */
export function useConsumableOutOfCombat(
  charId: string,
  inventoryId: string,
  options: { qty?: number; stopAtFull?: boolean } = {},
): { character: Character; message: string; use: ConsumableUseSummary } {
  return tx(() => {
    // A draught cannot be drunk in the middle of a turn-based fight: combat has
    // its own item action, and using the bag would skip the enemy's answer.
    const inFight = one<{ id: string }>('SELECT id FROM encounters WHERE char_id = ?', charId);
    if (inFight) {
      throw new HttpError(409, 'Finish the fight before using an item from your bag.', 'in_encounter');
    }
    const char = loadCharacterOrThrow(charId);
    const row = ownedRow(charId, inventoryId);
    if (row.kept) {
      throw new HttpError(400, "You've marked this as kept. Unmark it first if you mean to use it.", 'kept');
    }
    const item = parseItem(row.item_json);
    refusePassOnly(item);
    if (item.kind === 'manual') {
      if (char.level < item.minLevel) {
        throw new HttpError(400, `Requires level ${item.minLevel}.`, 'low_level');
      }
      const teaches = item.effect?.teaches;
      if (!teaches) throw new HttpError(400, 'That manual teaches nothing.', 'bad_item');
      const existing = one<{ ability_id: string }>(
        'SELECT ability_id FROM abilities WHERE char_id = ? AND ability_id = ?',
        charId,
        teaches,
      );
      if (existing) throw new HttpError(400, 'You already know that art.', 'already_known');
      const removed = run('DELETE FROM inventory WHERE id = ? AND char_id = ? AND listed = 0 AND slot IS NULL AND (kept = 0 OR kept IS NULL) AND qty = ?', row.id, charId, row.qty);
      if (removed.changes !== 1) {
        throw new HttpError(409, 'That item moved before it could be used.', 'item_moved');
      }
      recordItem(charId, item.templateId, 1, itemBalance(charId, item.templateId), {
        kind: 'transfer',
        refType: 'consumable_manual',
        refId: item.templateId,
      });
      run(
        'INSERT INTO abilities (id, char_id, ability_id, mastery, uses, learned_at) VALUES (?, ?, ?, 0, 0, ?)',
        `${charId}:${teaches}`,
        charId,
        teaches,
        Date.now(),
      );
      return {
        character: char,
        message: `You study ${item.name}. The technique is yours.`,
        use: {
          requested: 1,
          used: 1,
          remaining: Math.max(0, row.qty - 1),
          healed: 0,
          energyRestored: 0,
          staminaRestored: 0,
          xpGained: 0,
          levelUps: 0,
          stoppedAtFull: false,
          cured: false,
        },
      };
    }
    if (item.kind !== 'consumable') throw new HttpError(400, 'That item cannot be used.', 'bad_item');
    if (char.level < item.minLevel) {
      throw new HttpError(400, `Requires level ${item.minLevel}.`, 'low_level');
    }

    const stats = derivedFor(char);
    const effect = item.effect ?? {};
    const owned = row.qty;
    const asked = Math.max(1, Math.min(999, Math.floor(Number(options.qty ?? 1) || 1)));
    const requested = Math.min(asked, owned);
    const stopAtFull = options.stopAtFull !== false;
    const healDeficit = Math.max(0, stats.maxHp - char.hp);
    const energyDeficit = Math.max(0, stats.maxEnergy - char.energy);
    const staminaDeficit = Math.max(0, stats.maxStamina - char.stamina);

    // How many units still do something. A cure outside a fight does nothing,
    // and experience has no ceiling, so an insight tonic is useful by itself.
    let useful = requested;
    const restoresResource = Boolean(effect.heal || effect.energy || effect.stamina);
    if (restoresResource) {
      const unitsToFull = Math.max(
        effect.heal ? Math.ceil(healDeficit / effect.heal) : 0,
        effect.energy ? Math.ceil(energyDeficit / effect.energy) : 0,
        effect.stamina ? Math.ceil(staminaDeficit / effect.stamina) : 0,
      );
      useful = stopAtFull ? Math.min(requested, unitsToFull) : requested;
    } else if (effect.cure) {
      useful = Math.min(requested, 1);
    } else if (!effect.xp) {
      useful = 0;
    }
    if (effect.cure && !restoresResource && !effect.xp) useful = 0;

    if (useful === 0) {
      const reason = effect.heal
        ? 'You are already at full health.'
        : effect.energy
          ? 'Your energy is already full.'
          : effect.stamina
            ? 'Your stamina is already full.'
            : effect.cure
              ? 'There is nothing afflicting you outside a fight.'
              : 'Nothing would change.';
      throw new HttpError(400, `${reason} The item was not used.`, 'no_effect');
    }

    const used = useful;
    const useReceipt = { kind: 'transfer' as const, refType: 'consumable_use', refId: item.templateId };
    // Consume first, so a race that empties the stack cannot grant the effect
    // for free: if the row is gone, nothing else is written.
    if (!removeItem(charId, row.id, used, useReceipt)) {
      throw new HttpError(409, 'That item moved before it could be used.', 'item_moved');
    }
    const healed = effect.heal ? Math.min(effect.heal * used, healDeficit) : 0;
    const gainedEnergy = effect.energy ? Math.min(effect.energy * used, energyDeficit) : 0;
    const gainedStamina = effect.stamina ? Math.min(effect.stamina * used, staminaDeficit) : 0;
    char.hp += healed;
    char.energy += gainedEnergy;
    char.stamina += gainedStamina;

    // Experience is granted one unit at a time, so each unit rounds and levels
    // exactly as a separate tonic would. The totals reported are the sums.
    let xpGained = 0;
    let levelUps = 0;
    if (effect.xp) {
      for (let index = 0; index < used; index++) {
        const level = grantXp(char, effect.xp);
        xpGained += level.xpGained;
        levelUps += level.levelUps;
      }
    }
    const cured = Boolean(effect.cure);
    if (xpGained > 0) recordXp(charId, xpGained, char.xp, useReceipt);
    saveCharacter(char);

    const parts: string[] = [];
    if (healed > 0) parts.push(`${Math.round(healed)} health`);
    if (gainedEnergy > 0) parts.push(`${Math.round(gainedEnergy)} energy`);
    if (gainedStamina > 0) parts.push(`${Math.round(gainedStamina)} stamina`);
    if (xpGained > 0) parts.push(`${xpGained} experience`);
    const amount = used === 1 ? item.name : `${used} × ${item.name}`;
    return {
      character: char,
      message: `You use ${amount} — ${parts.join(', ')}.`,
      use: {
        requested,
        used,
        remaining: owned - used,
        healed: Math.round(healed),
        energyRestored: Math.round(gainedEnergy),
        staminaRestored: Math.round(gainedStamina),
        xpGained,
        levelUps,
        stoppedAtFull: restoresResource && used < requested,
        cured,
      },
    };
  });
}

export function repairCostFor(item: { tier: number; durability?: number }): number {
  const durability = Math.max(0, Math.min(100, Math.round(item.durability ?? 100)));
  const missing = 100 - durability;
  if (missing <= 0) return 0;
  return Math.max(1, Math.ceil((item.tier ?? 0) * 3 * (missing / 100)));
}

export function repairCost(equipped: ItemView[]): number {
  return equipped.reduce((sum, item) => sum + repairCostFor(item), 0);
}

/**
 * Repairs one equipped item or every equipped item for gold. The rows are read
 * again inside the transaction, the gold is spent atomically with the restore,
 * and a listed or trade-table item is never touched. The amount charged is the
 * amount the player confirmed; if it changed in between, the action refuses.
 */
export function repair(
  charId: string,
  inventoryId?: string,
  expectedCost?: number,
): { character: Character; gold: number; cost: number; repaired: number; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    let rows: InventoryRow[];
    if (inventoryId) {
      const row = one<InventoryRow>('SELECT * FROM inventory WHERE id = ? AND char_id = ?', inventoryId, charId);
      if (!row) throw new HttpError(404, 'Item not found in your inventory.', 'no_item');
      if (row.listed) throw new HttpError(400, 'Unlist the item before repairing it.', 'listed');
      if (!row.slot) throw new HttpError(400, 'Only equipped items can be repaired.', 'not_equipped');
      rows = [row];
    } else {
      rows = all<InventoryRow>(
        'SELECT * FROM inventory WHERE char_id = ? AND slot IS NOT NULL AND listed = 0 ORDER BY created_at ASC, id ASC',
        charId,
      );
    }
    for (const row of rows) {
      const onTrade = one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM trade_items ti JOIN trades t ON t.id = ti.trade_id WHERE ti.inventory_id = ? AND t.status IN ('open', 'locked', 'invited')`,
        row.id,
      );
      if (onTrade && onTrade.n > 0) {
        throw new HttpError(400, 'That item is on the trade table.', 'in_trade');
      }
    }
    const targets = rows
      .map((row) => {
        const item = parseItem(row.item_json);
        const durability = Math.max(0, Math.min(100, Math.round(item.durability ?? row.durability ?? 100)));
        return { row, item, durability, cost: repairCostFor({ tier: item.tier, durability }) };
      })
      .filter((entry) => entry.cost > 0);
    const cost = targets.reduce((sum, entry) => sum + entry.cost, 0);
    if (expectedCost !== undefined && expectedCost !== cost) {
      throw new HttpError(409, 'The repair price changed. Review the new price and try again.', 'repair_cost_changed');
    }
    if (cost <= 0) {
      return {
        character: char,
        gold: char.gold,
        cost: 0,
        repaired: 0,
        message: 'Everything equipped is already at full durability.',
      };
    }
    spendGold(char, cost);
    for (const entry of targets) {
      entry.item.durability = 100;
      const updated = run(
        'UPDATE inventory SET item_json = ?, durability = 100 WHERE id = ? AND char_id = ? AND listed = 0',
        JSON.stringify(entry.item),
        entry.row.id,
        charId,
      );
      if (updated.changes !== 1) throw new HttpError(409, 'That item changed while repairing. Try again.', 'repair_changed');
    }
    const stats = derivedFor(char);
    char.power = stats.power;
    saveCharacter(char);
    const message =
      targets.length === 1
        ? `Repaired ${targets[0]!.item.name} for ${cost} gold.`
        : `Repaired ${targets.length} items for ${cost} gold.`;
    return { character: char, gold: char.gold, cost, repaired: targets.length, message };
  });
}

/* ----------------------------------------------------------------- buyback aliases --- */

export function buyback(...args: any[]): any {
  if (args.length >= 2) return buyBack(args[0], args[1]);
  return buybackShelf(args[0]);
}
export const buyBackItem = buyBack;
export const buyFromBuyback = buyBack;
export const purchaseBuyback = buyBack;
export const rebuy = buyBack;
export const undoSell = buyBack;

export const buybacks = buybackShelf;
export const buybackList = buybackShelf;
export const listBuyback = buybackShelf;
export const getBuybackShelf = buybackShelf;
export const buybackEntries = buybackShelf;
export const buybackFor = buybackShelf;
export const buybackView = buybackShelf;
export const buybackRows = buybackShelf;
export const buybackItems = buybackShelf;
export const soldRecently = buybackShelf;
export const buybackShelfView = buybackShelf;

export { hasBagRoom } from './character.ts';
