/** Equipment, enhancement, salvage, crafting, market. All transactional. */
import { all, one, run, tx, audit } from '../db.ts';
import { EQUIPMENT_KINDS, ITEM_BY_ID, RECIPES } from '../content/items.ts';
import { RARITY_BY_ID } from '../content/items.ts';
import type { Character, InventoryRow, ItemInstance, Slot } from '../core.ts';
import { chance, uid } from '../core.ts';
import { HttpError } from '../http.ts';
import {
  addItem,
  countMaterials,
  derivedFor,
  grantGold,
  loadCharacterOrThrow,
  parseItem,
  removeItem,
  saveCharacter,
  spendGold,
} from './character.ts';
import { generateItem } from './loot.ts';
import { charismaSellFactor, sellValue } from './formulas.ts';
import { saleCeilingFor } from './shop.ts';
import { grantXp } from './progression.ts';

export const EQUIP_SLOTS: Slot[] = ['weapon', 'head', 'chest', 'legs', 'hands', 'feet', 'ring', 'amulet', 'relic'];
const SLOT_LABELS: Record<string, string> = {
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
}

/** `cha` is the viewer's charisma: a silver tongue gets a better price from a vendor. */
export function itemView(row: InventoryRow, cha = 0): ItemView {
  const item = parseItem(row.item_json);
  const bonus = Math.round(sellValue(item) * charismaSellFactor(cha));
  const ceiling = saleCeilingFor(item.templateId, cha);
  return {
    ...item,
    inventoryId: row.id,
    qty: row.qty,
    equipped: Boolean(row.slot),
    slotLabel: SLOT_LABELS[row.slot ?? item.slot] ?? 'Misc',
    value: ceiling === null ? bonus : Math.min(bonus, ceiling),
    rarityColor: RARITY_BY_ID.get(item.rarity)?.color ?? '#9aa4b2',
  };
}

export function inventoryView(charId: string): { items: ItemView[]; equipped: Record<string, ItemView | null> } {
  const rows = all<InventoryRow>(
    'SELECT * FROM inventory WHERE char_id = ? AND listed = 0 ORDER BY slot IS NULL, created_at ASC',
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

export function sell(charId: string, inventoryId: string): { character: Character; gold: number; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = ownedRow(charId, inventoryId);
    if (row.slot) throw new HttpError(400, 'Unequip the item before selling it.', 'equipped');
    const item = parseItem(row.item_json);
    const cha = derivedFor(char).attrs.cha;
    // The charisma bonus scales with no ceiling, so the sale is held at or below
    // what a merchant asks for the same item: buying at the one-gold floor and
    // selling back must never profit.
    const ceiling = saleCeilingFor(item.templateId, cha);
    const bonus = Math.round(sellValue(item) * charismaSellFactor(cha));
    const unit = ceiling === null ? bonus : Math.min(bonus, ceiling);
    const value = unit * Math.max(1, row.qty);
    run('DELETE FROM inventory WHERE id = ?', row.id);
    grantGold(char, value);
    saveCharacter(char);
    audit(charId, 'sell', { item: item.name, value, qty: row.qty });
    return { character: char, gold: value, message: `Sold ${row.qty} × ${item.name} for ${value} gold.` };
  });
}

export function salvage(
  charId: string,
  inventoryId: string,
): { character: Character; message: string; dust: number; gold: number } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = ownedRow(charId, inventoryId);
    if (row.slot) throw new HttpError(400, 'Unequip the item before salvaging it.', 'equipped');
    const item = parseItem(row.item_json);
    if (item.kind === 'material') throw new HttpError(400, 'Materials cannot be salvaged.', 'bad_item');
    const dust = 1 + item.tier + item.affixes.length;
    const gold = Math.round(sellValue(item) * 0.35);
    run('DELETE FROM inventory WHERE id = ?', row.id);
    addItem(charId, generateItem('aether-dust', 'common'), dust);
    grantGold(char, gold);
    saveCharacter(char);
    audit(charId, 'salvage', { item: item.name, dust, gold });
    return { character: char, message: `Salvaged ${item.name} into ${dust} Aether Dust and ${gold} gold.`, dust, gold };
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
    if (countMaterials(charId, 'aether-dust') < preview.dust) {
      throw new HttpError(400, `Enhancement requires ${preview.dust} Aether Dust.`, 'no_materials');
    }

    spendGold(char, preview.cost);
    consumeMaterial(charId, 'aether-dust', preview.dust);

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
    run('UPDATE inventory SET item_json = ? WHERE id = ?', JSON.stringify(item), row.id);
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
  let remaining = qty;
  for (const row of rows) {
    if (remaining <= 0) break;
    const take = Math.min(row.qty, remaining);
    remaining -= take;
    if (take >= row.qty) run('DELETE FROM inventory WHERE id = ?', row.id);
    else run('UPDATE inventory SET qty = qty - ? WHERE id = ?', take, row.id);
  }
  if (remaining > 0) throw new HttpError(400, 'Not enough materials.', 'no_materials');
}

export function craft(charId: string, recipeId: string): { character: Character; message: string; output: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const recipe = RECIPES.find((r) => r.id === recipeId);
    if (!recipe) throw new HttpError(404, 'Unknown recipe.', 'no_recipe');
    if (char.level < recipe.minLevel) throw new HttpError(400, `Requires level ${recipe.minLevel}.`, 'low_level');
    if (char.gold < recipe.gold) throw new HttpError(400, `Crafting costs ${recipe.gold} gold.`, 'insufficient_gold');
    for (const material of recipe.materials) {
      if (countMaterials(charId, material.id) < material.qty) {
        throw new HttpError(
          400,
          `Requires ${material.qty} × ${ITEM_BY_ID.get(material.id)?.name ?? material.id}.`,
          'no_materials',
        );
      }
    }
    spendGold(char, recipe.gold);
    for (const material of recipe.materials) consumeMaterial(charId, material.id, material.qty);
    const item = generateItem(recipe.output, 'common');
    addItem(charId, item, recipe.qty);
    // Smithing is the equipment trade: forging a piece of gear advances it,
    // while brewing a draught or tonic still advances alchemy.
    const outputKind = ITEM_BY_ID.get(recipe.output)?.kind;
    const profession =
      outputKind && (EQUIPMENT_KINDS as readonly string[]).includes(outputKind) ? 'smithing' : 'alchemy';
    char.professions[profession] = (char.professions[profession] ?? 0) + 1;
    saveCharacter(char);
    audit(charId, 'craft', { recipe: recipe.id, output: recipe.output, qty: recipe.qty });
    return { character: char, message: `Crafted ${recipe.qty} × ${item.name}.`, output: item.name };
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

export function marketListings(): MarketListing[] {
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
     WHERE m.status = 'open' ORDER BY m.created_at DESC LIMIT 60`,
  );
  return rows.map((r) => ({
    id: r.id,
    sellerName: r.seller_name,
    price: r.price,
    createdAt: r.created_at,
    item: itemView({
      id: r.item_row_id,
      char_id: '',
      item_json: r.item_json,
      slot: r.slot,
      qty: r.qty,
      listed: 1,
      created_at: r.created_at,
      template_id: r.template_id,
    } as InventoryRow),
  }));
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
    run('UPDATE inventory SET listed = 1 WHERE id = ?', row.id);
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
  return tx(() => {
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
    if (buyer.gold < listing.price) throw new HttpError(400, 'Not enough gold.', 'insufficient_gold');

    const itemRow = one<InventoryRow>('SELECT * FROM inventory WHERE id = ? AND listed = 1', listing.item_id);
    if (!itemRow) throw new HttpError(409, 'That item is no longer available.', 'sold');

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

    const item = parseItem(itemRow.item_json);
    buyer.gold -= listing.price;
    audit(charId, 'market_buy', {
      listing: listing.id,
      item: item.name,
      price: listing.price,
      seller: listing.seller_char_id,
      payout,
    });
    saveCharacter(buyer);
    return { character: buyer, message: `Bought ${item.name} from ${listing.seller_name} for ${listing.price} gold.` };
  });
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
    run('UPDATE market SET status = ?, buyer_char_id = NULL WHERE id = ?', 'cancelled', listing.id);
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
     WHERE m.seller_char_id = ? AND m.status = 'open' ORDER BY m.created_at DESC`,
    charId,
  );
  return rows.map((r) => ({
    id: r.id,
    sellerName: r.seller_name,
    price: r.price,
    createdAt: r.created_at,
    item: itemView({
      id: r.item_row_id,
      char_id: charId,
      item_json: r.item_json,
      slot: r.slot,
      qty: r.qty,
      listed: 1,
      created_at: r.created_at,
      template_id: r.template_id,
    } as InventoryRow),
  }));
}

export function useConsumableOutOfCombat(
  charId: string,
  inventoryId: string,
): { character: Character; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = ownedRow(charId, inventoryId);
    const item = parseItem(row.item_json);
    if (item.kind === 'manual') {
      const teaches = item.effect?.teaches;
      if (!teaches) throw new HttpError(400, 'That manual teaches nothing.', 'bad_item');
      const existing = one<{ ability_id: string }>(
        'SELECT ability_id FROM abilities WHERE char_id = ? AND ability_id = ?',
        charId,
        teaches,
      );
      if (existing) throw new HttpError(400, 'You already know that art.', 'already_known');
      run('DELETE FROM inventory WHERE id = ?', row.id);
      run(
        'INSERT INTO abilities (id, char_id, ability_id, mastery, uses, learned_at) VALUES (?, ?, ?, 0, 0, ?)',
        `${charId}:${teaches}`,
        charId,
        teaches,
        Date.now(),
      );
      return { character: char, message: `You study ${item.name}. The technique is yours.` };
    }
    if (item.kind !== 'consumable') throw new HttpError(400, 'That item cannot be used.', 'bad_item');
    const stats = derivedFor(char);
    const effect = item.effect ?? {};
    const healed = effect.heal ? Math.min(effect.heal, Math.max(0, stats.maxHp - char.hp)) : 0;
    const gainedEnergy = effect.energy ? Math.min(effect.energy, Math.max(0, stats.maxEnergy - char.energy)) : 0;
    const gainedStamina = effect.stamina ? Math.min(effect.stamina, Math.max(0, stats.maxStamina - char.stamina)) : 0;

    // Never consume a draught that would do nothing. The old path removed the
    // item and reported success, which looked exactly like a broken item.
    if (healed === 0 && gainedEnergy === 0 && gainedStamina === 0 && !effect.xp) {
      const reason = effect.heal
        ? 'You are already at full health.'
        : effect.energy
          ? 'Your energy is already full.'
          : effect.cure
            ? 'There is nothing afflicting you outside a fight.'
            : 'Nothing would change.';
      throw new HttpError(400, `${reason} The item was not used.`, 'no_effect');
    }

    char.hp += healed;
    char.energy += gainedEnergy;
    char.stamina += gainedStamina;
    const level = effect.xp ? grantXp(char, effect.xp) : null;
    removeItem(charId, row.id, 1);
    saveCharacter(char);

    const parts: string[] = [];
    if (healed > 0) parts.push(`${Math.round(healed)} health`);
    if (gainedEnergy > 0) parts.push(`${Math.round(gainedEnergy)} energy`);
    if (gainedStamina > 0) parts.push(`${Math.round(gainedStamina)} stamina`);
    if (level) parts.push(`${level.xpGained} experience`);
    return { character: char, message: `You use ${item.name} — ${parts.join(', ')}.` };
  });
}

export function repairCost(equipped: ItemView[]): number {
  return equipped.reduce((sum, item) => sum + (item?.tier ?? 0) * 3, 0);
}
