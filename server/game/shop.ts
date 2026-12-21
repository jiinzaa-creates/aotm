/** NPC merchants: fixed stock, server prices, real gold sink. */
import { NPC_BY_ID, LOCATION_BY_ID } from '../content/worlds.ts';
import { ITEM_BY_ID } from '../content/items.ts';
import { FACTION_BY_ID } from '../content/factions.ts';
import { FACTION_VENDORS, FACTION_WAR } from '../content/war.ts';
import type { Character, ItemInstance } from '../core.ts';
import { HttpError } from '../http.ts';
import { addItem, derivedFor, grantGold, loadCharacterOrThrow, saveCharacter, spendGold } from './character.ts';
import { charismaBuyFactor } from './formulas.ts';
import { generateItem } from './loot.ts';
import { tx } from '../db.ts';

export interface ShopEntry {
  templateId: string;
  name: string;
  kind: string;
  slot: string;
  tier: number;
  icon: string;
  minLevel: number;
  desc: string;
  price: number;
}

export function priceFor(templateId: string): number {
  const template = ITEM_BY_ID.get(templateId);
  if (!template) return 0;
  const base = 18 + template.tier * 44 + template.power * 2.2 + template.defense * 1.8;
  const kindFactor = template.kind === 'consumable' ? 0.55 : template.kind === 'material' ? 0.7 : 1;
  return Math.max(5, Math.round(base * kindFactor));
}

/** What this character actually pays: the list price less the charisma discount. */
export function unitPriceFor(templateId: string, cha = 0): number {
  return Math.max(1, Math.round(priceFor(templateId) * charismaBuyFactor(cha)));
}

/**
 * The lowest price any faction quartermaster can ever charge for a template: the
 * marked-up price with both the territory discount and the best rank perk applied.
 * Null when no quartermaster stocks it. A quartermaster's price ignores charisma,
 * so this is a fixed floor that caps resale of quartermaster-only goods.
 */
export function factionPriceFloor(templateId: string): number | null {
  if (!ITEM_BY_ID.has(templateId)) return null;
  const base = priceFor(templateId);
  let floor: number | null = null;
  for (const vendor of FACTION_VENDORS) {
    if (!vendor.stock.some((entry) => entry.templateId === templateId)) continue;
    const faction = FACTION_BY_ID.get(vendor.factionId);
    const rankRate = faction
      ? faction.ranks.reduce((best, rank) => Math.max(best, rank.merchantDiscount ?? 0), 0)
      : 0;
    let price = Math.round(base * FACTION_WAR.vendorMarkup);
    price = Math.max(1, Math.round(price * (1 - FACTION_WAR.vendorDiscount)));
    price = Math.max(1, Math.round(price * (1 - rankRate)));
    if (floor === null || price < floor) floor = price;
  }
  return floor;
}

/**
 * The most a vendor pays for an item: the cheapest asking price any merchant sets
 * for the same template, including the lowest price a quartermaster can charge for
 * stock only they carry. Selling never beats buying back, so uncapped charisma
 * cannot turn the one-gold floor or a quartermaster-only shelf into a loop.
 */
export function saleCeilingFor(templateId: string, cha = 0): number | null {
  if (!ITEM_BY_ID.has(templateId)) return null;
  let merchantStocked = false;
  for (const npc of NPC_BY_ID.values()) {
    if (npc.role !== 'merchant') continue;
    if ((npc.stock ?? []).includes(templateId)) merchantStocked = true;
  }
  const factionFloor = factionPriceFloor(templateId);
  if (!merchantStocked && factionFloor === null) return null;
  const merchantCeiling = merchantStocked ? unitPriceFor(templateId, cha) : Infinity;
  return Math.min(merchantCeiling, factionFloor ?? Infinity);
}

export function shopFor(
  npcId: string,
  char?: Character,
): { npc: string; title: string; greeting: string; items: ShopEntry[] } {
  const npc = NPC_BY_ID.get(npcId);
  if (!npc) throw new HttpError(404, 'No such merchant.', 'no_npc');
  if (!npc.stock || npc.stock.length === 0) throw new HttpError(400, 'They have nothing to sell.', 'empty_shop');
  if (char && char.locationId !== npc.locationId) {
    throw new HttpError(400, 'You must be at that merchant to trade.', 'wrong_location');
  }
  const cha = char ? derivedFor(char).attrs.cha : 0;
  const items: ShopEntry[] = npc.stock
    .map((templateId) => ITEM_BY_ID.get(templateId))
    .filter((t): t is NonNullable<typeof t> => Boolean(t))
    .map((template) => ({
      templateId: template.id,
      name: template.name,
      kind: template.kind,
      slot: template.slot,
      tier: template.tier,
      icon: template.icon,
      minLevel: template.minLevel,
      desc: template.desc,
      price: unitPriceFor(template.id, cha),
    }));
  return { npc: npc.name, title: npc.title, greeting: npc.greeting, items };
}

export function buyFromMerchant(
  charId: string,
  npcId: string,
  templateId: string,
  qty = 1,
): {
  character: Character;
  item: ItemInstance;
  price: number;
  message: string;
} {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const npc = NPC_BY_ID.get(npcId);
    if (!npc) throw new HttpError(404, 'No such merchant.', 'no_npc');
    if (char.locationId !== npc.locationId)
      throw new HttpError(400, 'You must be at that merchant to trade.', 'wrong_location');
    if (!(npc.stock ?? []).includes(templateId)) throw new HttpError(400, 'They do not stock that item.', 'no_stock');
    const template = ITEM_BY_ID.get(templateId);
    if (!template) throw new HttpError(404, 'Unknown item.', 'no_item');
    if (char.level < template.minLevel) throw new HttpError(400, `Requires level ${template.minLevel}.`, 'low_level');
    const amount = Number.isFinite(qty)
      ? Math.max(1, Math.min(10, Math.round(qty)))
      : 1;
    const price = unitPriceFor(templateId, derivedFor(char).attrs.cha) * amount;
    if (char.gold < price) throw new HttpError(400, `That costs ${price} gold.`, 'insufficient_gold');

    const receipt = { kind: 'shop' as const, refType: 'merchant', refId: npcId };
    spendGold(char, price, receipt);
    const item = generateItem(templateId, 'common');
    addItem(charId, item, amount, receipt);
    saveCharacter(char);
    return {
      character: char,
      item,
      price,
      message: `Bought ${amount} × ${template.name} for ${price} gold.`,
    };
  });
}

export function merchantHere(locationId: string): string | null {
  const location = LOCATION_BY_ID.get(locationId);
  if (!location) return null;
  const npc = [...NPC_BY_ID.values()].find((n) => n.locationId === locationId && n.role === 'merchant');
  return npc?.id ?? null;
}

export function refundGold(char: Character, amount: number): void {
  grantGold(char, amount);
}
