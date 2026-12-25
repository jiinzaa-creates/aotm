/** Character persistence and derived-stat assembly. */
import { all, audit, one, run, tx } from '../db.ts';
import { boostActive } from './boost.ts';
import {
  ATTR_KEYS,
  uid,
  type Attributes,
  type Character,
  type CharacterRow,
  type InventoryRow,
  type ItemInstance,
  type Slot,
} from '../core.ts';
import { ITEM_SETS } from '../content/items.ts';
import { speciesPercent } from '../content/species.ts';
import { HttpError } from '../http.ts';
import { activeCompanionBonus } from './companionbonus.ts';
import { itemBalance, recordGold, recordItem, type ReceiptContext } from './receipts.ts';
import { deriveStats, emptyBonuses, type DerivedStats, type ItemBonuses } from './formulas.ts';

export function parseAttrs(json: string): Attributes {
  const raw = JSON.parse(json) as Partial<Attributes>;
  const attrs = {} as Attributes;
  for (const key of ATTR_KEYS) attrs[key] = Math.max(0, Number(raw[key] ?? 5));
  return attrs;
}

export function characterFromRow(row: CharacterRow): Character {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    species: row.species,
    origin: row.origin,
    background: row.background,
    alignment: row.alignment,
    level: row.level,
    xp: row.xp,
    gold: row.gold,
    power: row.power,
    attrs: parseAttrs(row.attr_json),
    hp: row.hp,
    energy: row.energy,
    stamina: row.stamina,
    worldId: row.world_id,
    locationId: row.location_id,
    talent: row.talent,
    physique: row.physique,
    bloodline: row.bloodline,
    potential: row.potential,
    faction: row.faction,
    factionRank: row.faction_rank,
    factionRep: row.faction_rep,
    prestige: row.prestige,
    prestigeConstraint: row.prestige_constraint ?? null,
    constraintBroken: Boolean(row.constraint_broken),
    skillPoints: row.skill_points,
    attributePoints: row.attribute_points,
    titles: safeJson<string[]>(row.titles_json, []),
    displayedTitles: safeJson<string[]>(row.displayed_titles_json, []),
    professions: safeJson<Record<string, number>>(row.profession_json, {}),
    respecUsed: Boolean(row.respec_used),
  };
}

export function safeJson<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

export function loadCharacter(id: string): Character | undefined {
  const row = one<CharacterRow>('SELECT * FROM characters WHERE id = ?', id);
  return row ? characterFromRow(row) : undefined;
}

export function loadCharacterOrThrow(id: string): Character {
  const char = loadCharacter(id);
  if (!char) throw new HttpError(404, 'Character not found.', 'no_character');
  return char;
}

export function loadCharacterByUser(userId: string): Character | undefined {
  const row = one<{ active_char: string | null }>('SELECT active_char FROM users WHERE id = ?', userId);
  if (row?.active_char) {
    const char = loadCharacter(row.active_char);
    if (char && char.userId === userId) return char;
  }
  return undefined;
}

export function charactersForUser(userId: string): Character[] {
  return all<CharacterRow>('SELECT * FROM characters WHERE user_id = ? ORDER BY created_at ASC', userId).map(
    characterFromRow,
  );
}

export function saveCharacter(char: Character): void {
  run(
    `UPDATE characters SET
       level = ?, xp = ?, gold = ?, power = ?, attr_json = ?, hp = ?, energy = ?, stamina = ?,
       world_id = ?, location_id = ?, faction = ?, faction_rank = ?, faction_rep = ?,
       prestige = ?, prestige_constraint = ?, constraint_broken = ?, skill_points = ?, attribute_points = ?,
       titles_json = ?, displayed_titles_json = ?, profession_json = ?, respec_used = ?, last_seen = ?
     WHERE id = ?`,
    char.level,
    Math.max(0, Math.floor(char.xp)),
    Math.max(0, Math.floor(char.gold)),
    char.power,
    JSON.stringify(char.attrs),
    Math.max(0, Math.round(char.hp)),
    Math.max(0, Math.round(char.energy)),
    Math.max(0, Math.round(char.stamina)),
    char.worldId,
    char.locationId,
    char.faction,
    char.factionRank,
    char.factionRep,
    char.prestige,
    char.prestigeConstraint,
    char.constraintBroken ? 1 : 0,
    char.skillPoints,
    char.attributePoints,
    JSON.stringify(char.titles),
    JSON.stringify(char.displayedTitles ?? []),
    JSON.stringify(char.professions),
    char.respecUsed ? 1 : 0,
    Date.now(),
    char.id,
  );
}

/** A respec always starts from the base attribute value. */
export const ATTR_BASE = 5;
/** The first respec is free; every later one costs this much per level. */
export const RESPEC_GOLD_PER_LEVEL = 50;

export function respecCost(char: Character): number {
  return RESPEC_GOLD_PER_LEVEL * char.level;
}

/** Attribute points poured into the sheet, which a respec gives back. */
export function refundablePoints(char: Character): number {
  return ATTR_KEYS.reduce((sum, key) => sum + Math.max(0, char.attrs[key] - ATTR_BASE), 0);
}

/**
 * Returns every allocated attribute point to the pool. The first respec on a
 * character is free, later ones cost 50 × level. Level, experience and gear are
 * not touched: only the attribute spread is unwound.
 */
export function respec(charId: string, expectedCost?: number | null): {
  character: Character;
  refund: number;
  cost: number;
  free: boolean;
  message: string;
} {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const refund = refundablePoints(char);
    if (refund <= 0) {
      throw new HttpError(400, 'You have no allocated attribute points to refund.', 'nothing_to_refund');
    }
    const free = !char.respecUsed;
    const cost = free ? 0 : respecCost(char);
    // A stale screen can show the first respec as free, or an older price after
    // a level-up. Refuse before any gold moves when the price changed since the
    // client rendered it.
    if (expectedCost !== undefined && expectedCost !== null) {
      if (!Number.isInteger(expectedCost) || expectedCost < 0) {
        throw new HttpError(400, 'The expected respec cost must be a whole number.', 'bad_expected_cost');
      }
      if (expectedCost !== cost) {
        throw new HttpError(
          409,
          `The respec costs ${cost} gold now. Nothing was charged. Read the sheet again.`,
          'price_changed',
        );
      }
    }
    if (cost > 0) spendGold(char, cost, { kind: 'shop', refType: 'respec' });
    for (const key of ATTR_KEYS) char.attrs[key] = ATTR_BASE;
    char.attributePoints += refund;
    char.respecUsed = true;
    refreshDerived(char);
    saveCharacter(char);
    audit(charId, 'respec', { refund, cost, free });
    return {
      character: char,
      refund,
      cost,
      free,
      message: free
        ? `Your first respec is free. ${refund} attribute point${refund === 1 ? '' : 's'} returned.`
        : `Respec paid for with ${cost} gold. ${refund} attribute point${refund === 1 ? '' : 's'} returned.`,
    };
  });
}

export function parseItem(json: string): ItemInstance {
  return JSON.parse(json) as ItemInstance;
}

export function inventoryRows(charId: string, includeListed = false): InventoryRow[] {
  return all<InventoryRow>(
    `SELECT * FROM inventory WHERE char_id = ? ${includeListed ? '' : 'AND listed = 0'} ORDER BY created_at ASC`,
    charId,
  );
}

export function loadItemBonuses(charId: string, excludeInventoryIds?: Set<string>): ItemBonuses {
  const bonuses = emptyBonuses();
  const rows = all<InventoryRow>(
    'SELECT * FROM inventory WHERE char_id = ? AND slot IS NOT NULL AND listed = 0',
    charId,
  );
  for (const row of rows) {
    // A prestige preview reads the sheet it would have after the unequip, so the
    // rows that would leave the slots are named and skipped here.
    if (excludeInventoryIds?.has(row.id)) continue;
    const item = parseItem(row.item_json);
    // Broken gear is still worn, but its stats stop applying until repaired.
    if ((item.durability ?? row.durability ?? 100) <= 0) continue;
    bonuses.equipped[row.slot ?? item.slot] = item;
    const scale = 1 + item.upgrade * 0.08;
    bonuses.attack += Math.round(item.power * scale);
    bonuses.power += Math.round(item.power * scale);
    bonuses.defense += Math.round(item.defense * scale);
    bonuses.gearScore += item.tier * 8 + item.upgrade * 6 + item.affixes.length * 5;
    for (const affix of item.affixes) {
      const stat = affix.stat;
      if (stat === 'hp') bonuses.hp += affix.value;
      else if (stat === 'energy') bonuses.energy += affix.value;
      else if (stat === 'attack') bonuses.attack += affix.value;
      else if (stat === 'power') bonuses.power += affix.value;
      else if (stat === 'defense') bonuses.defense += affix.value;
      else if (stat === 'crit') bonuses.crit += affix.value;
      else if (stat === 'evasion') bonuses.evasion += affix.value;
      else if ((ATTR_KEYS as string[]).includes(stat)) {
        const key = stat as keyof Attributes;
        bonuses.attrs[key] = (bonuses.attrs[key] ?? 0) + affix.value;
      }
    }
  }

  // Set bonuses count equipped pieces only, and every reached tier applies, so
  // the fourth piece keeps the two-piece bonus. The totals land in the same
  // fields item stats use, which means deriveStats (and combat) picks them up.
  const pieces = new Map<string, number>();
  for (const item of Object.values(bonuses.equipped)) {
    if (item?.setId) pieces.set(item.setId, (pieces.get(item.setId) ?? 0) + 1);
  }
  for (const set of ITEM_SETS) {
    const worn = pieces.get(set.id) ?? 0;
    for (const tier of set.bonuses) {
      if (worn < tier.pieces) continue;
      bonuses.attack += tier.attack ?? 0;
      bonuses.power += tier.power ?? 0;
      bonuses.defense += tier.defense ?? 0;
      bonuses.hp += tier.hp ?? 0;
      bonuses.energy += tier.energy ?? 0;
      bonuses.crit += tier.crit ?? 0;
      bonuses.evasion += tier.evasion ?? 0;
    }
  }
  return bonuses;
}

export function masteryBonus(charId: string): number {
  const row = one<{ total: number | null }>('SELECT SUM(mastery) AS total FROM abilities WHERE char_id = ?', charId);
  return (row?.total ?? 0) * 2;
}

export function derivedFor(char: Character): DerivedStats {
  // The active companion is read from the same pointer the roster writes. Only
  // that one row is passed into the derived formula, so a full roster cannot
  // stack and switching swaps the one bonus.
  const companion = activeCompanionBonus(char.id);
  return deriveStats(
    char,
    loadItemBonuses(char.id),
    masteryBonus(char.id),
    companion ? { channel: companion.channel, pct: companion.pct } : null,
    // Born strength: read from the species on every derivation, never stored on
    // the character, so a sheet saved before this rule gains it at once.
    speciesPercent(char.species),
  );
}

export function refreshDerived(char: Character): DerivedStats {
  const stats = derivedFor(char);
  char.power = stats.power;
  char.hp = Math.min(char.hp, stats.maxHp);
  char.energy = Math.min(char.energy, stats.maxEnergy);
  char.stamina = Math.min(char.stamina, stats.maxStamina);
  return stats;
}

/**
 * Add one or more units to a bag. Materials and consumables stack onto one row;
 * every other kind is a distinct instance with its own row and item id. A stack
 * of equipment would let one equip, market listing or salvage move several
 * items at once, so it is never created.
 */
export function addItem(charId: string, item: ItemInstance, qty = 1, receipt?: ReceiptContext): void {
  const units = Math.max(1, Math.floor(qty));
  if (!hasBagRoom(charId, item, units)) {
    throw new HttpError(409, 'Your bag is full.', 'inventory_full');
  }
  const insert = (instance: ItemInstance, quantity: number) =>
    run(
      'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, durability, created_at) VALUES (?, ?, ?, ?, NULL, ?, 0, ?, ?)',
      instance.id,
      charId,
      JSON.stringify(instance),
      instance.templateId,
      quantity,
      Math.max(0, Math.min(100, Math.round(instance.durability ?? 100))),
      Date.now(),
    );

  if (item.kind === 'material' || item.kind === 'consumable') {
    const existing = one<InventoryRow>(
      'SELECT * FROM inventory WHERE char_id = ? AND listed = 0 AND slot IS NULL AND template_id = ?',
      charId,
      item.templateId,
    );
    if (existing) {
      run('UPDATE inventory SET qty = qty + ? WHERE id = ?', units, existing.id);
      if (receipt) recordItem(charId, item.templateId, units, itemBalance(charId, item.templateId), receipt);
      return;
    }
    insert(item, units);
    if (receipt) recordItem(charId, item.templateId, units, itemBalance(charId, item.templateId), receipt);
    return;
  }

  for (let index = 0; index < units; index++) {
    insert(index === 0 ? item : { ...item, id: uid() }, 1);
  }
  if (receipt) recordItem(charId, item.templateId, units, itemBalance(charId, item.templateId), receipt);
}

/**
 * Wear every equipped piece by `amount` durability points. Server-side only:
 * no client value and no appearance choice can change it. An item stops at 0
 * (broken), never below, and is never destroyed or unequipped.
 */
export function wearEquipped(charId: string, amount: number): void {
  const loss = Math.max(0, Math.round(amount));
  if (loss <= 0) return;
  const rows = all<InventoryRow>(
    'SELECT * FROM inventory WHERE char_id = ? AND slot IS NOT NULL AND listed = 0',
    charId,
  );
  for (const row of rows) {
    const item = parseItem(row.item_json);
    const current = Math.max(0, Math.min(100, Math.round(item.durability ?? row.durability ?? 100)));
    const next = Math.max(0, current - loss);
    if (next === current) continue;
    item.durability = next;
    run(
      'UPDATE inventory SET item_json = ?, durability = ? WHERE id = ? AND char_id = ?',
      JSON.stringify(item),
      next,
      row.id,
      charId,
    );
  }
}

export function bagUsedSlots(charId: string): number {
  const row = one<{ n: number }>(
    'SELECT COUNT(*) AS n FROM inventory WHERE char_id = ? AND listed = 0 AND slot IS NULL',
    charId,
  );
  return row?.n ?? 0;
}

export function hasBagRoom(charId: string, item: ItemInstance, qty: number): boolean {
  const units = Math.max(1, Math.floor(qty));
  if (item.kind === 'material' || item.kind === 'consumable') {
    return bagUsedSlots(charId) + 1 <= 60;
  }
  return bagUsedSlots(charId) + units <= 60;
}

export function removeItem(charId: string, itemId: string, qty = 1, receipt?: ReceiptContext): boolean {
  // A non-positive or non-integer request removes nothing: it is a caller bug,
  // not a silent success.
  if (!Number.isInteger(qty) || qty <= 0) return false;
  const row = one<InventoryRow>('SELECT * FROM inventory WHERE id = ? AND char_id = ? AND listed = 0', itemId, charId);
  if (!row || row.qty < qty) return false;
  // Claim the row conditionally so a concurrent reader cannot remove more than
  // is there: the update matches only when enough units still exist.
  const result =
    row.qty === qty
      ? run('DELETE FROM inventory WHERE id = ? AND char_id = ? AND listed = 0 AND qty = ?', itemId, charId, row.qty)
      : run(
          'UPDATE inventory SET qty = qty - ? WHERE id = ? AND char_id = ? AND listed = 0 AND qty >= ?',
          qty,
          itemId,
          charId,
          qty,
        );
  if (result.changes !== 1) return false;
  if (receipt) recordItem(charId, row.template_id, qty, itemBalance(charId, row.template_id), receipt);
  return true;
}

export function consumeUnkeptItems(
  charId: string,
  templateId: string,
  qty: number,
  receipt?: ReceiptContext,
): boolean {
  if (!Number.isInteger(qty) || qty <= 0) return false;
  const rows = all<InventoryRow>(
    "SELECT * FROM inventory WHERE char_id = ? AND listed = 0 AND template_id = ? AND (kept = 0 OR kept IS NULL) ORDER BY created_at ASC",
    charId,
    templateId,
  );
  let remaining = qty;
  for (const row of rows) {
    if (remaining <= 0) break;
    const take = Math.min(row.qty, remaining);
    remaining -= take;
    let changed = false;
    if (take >= row.qty) {
      const removed = run(
        'DELETE FROM inventory WHERE id = ? AND char_id = ? AND listed = 0 AND qty = ?',
        row.id,
        charId,
        row.qty,
      );
      changed = removed.changes === 1;
    } else {
      const updated = run(
        'UPDATE inventory SET qty = qty - ? WHERE id = ? AND char_id = ? AND listed = 0 AND qty >= ?',
        take,
        row.id,
        charId,
        take,
      );
      changed = updated.changes === 1;
    }
    if (!changed) return false;
    if (receipt) recordItem(charId, templateId, take, itemBalance(charId, templateId), receipt);
  }
  return remaining === 0;
}

export function countMaterials(charId: string, templateId: string): number {
  const row = one<{ total: number | null }>(
    'SELECT SUM(qty) AS total FROM inventory WHERE char_id = ? AND listed = 0 AND template_id = ?',
    charId,
    templateId,
  );
  return row?.total ?? 0;
}

export function countUnkeptMaterials(charId: string, templateId: string): number {
  const row = one<{ total: number | null }>(
    'SELECT SUM(qty) AS total FROM inventory WHERE char_id = ? AND listed = 0 AND template_id = ? AND (kept = 0 OR kept IS NULL)',
    charId,
    templateId,
  );
  return row?.total ?? 0;
}

export function spendGold(char: Character, amount: number, receipt?: ReceiptContext): void {
  if (amount <= 0) return;
  const res = run('UPDATE characters SET gold = gold - ? WHERE id = ? AND gold >= ?', amount, char.id, amount);
  if (res.changes === 0) throw new HttpError(400, 'Not enough gold.', 'insufficient_gold');
  char.gold -= amount;
  if (receipt) recordGold(char.id, -amount, char.gold, receipt);
}

export function grantGold(char: Character, amount: number, receipt?: ReceiptContext): void {
  if (amount <= 0) return;
  // Ascendant Boost raises gold earned from combat and quests by 50%. Fixed
  // grants, sales, salvage, repairs and market trades are not boosted.
  const gameplay = receipt && (receipt.kind === 'combat' || receipt.kind === 'quest');
  if (gameplay && boostActive(char.userId)) {
    amount = Math.round(amount * 1.5);
  }
  run('UPDATE characters SET gold = gold + ? WHERE id = ?', amount, char.id);
  char.gold += amount;
  if (receipt) recordGold(char.id, amount, char.gold, receipt);
}

/**
 * Adds to the same spendable pool a level-up fills, so a reward point and a
 * levelled point are one currency and the respec path already understands them.
 * A caller that must pay only once records the grant before calling this.
 */
export function grantAttributePoints(char: Character, amount: number): void {
  if (amount <= 0) return;
  run('UPDATE characters SET attribute_points = attribute_points + ? WHERE id = ?', amount, char.id);
  char.attributePoints += amount;
}

/** Adds to the skill-point pool that `learnAbility` can spend. */
export function grantSkillPoints(char: Character, amount: number): void {
  if (amount <= 0) return;
  run('UPDATE characters SET skill_points = skill_points + ? WHERE id = ?', amount, char.id);
  char.skillPoints += amount;
}

/** Adds a title once. Returns true when the list changed, so a caller can save. */
export function grantTitle(char: Character, title: string): boolean {
  if (!title || char.titles.includes(title)) return false;
  char.titles.push(title);
  return true;
}

/** The owned titles, de-duplicated, in grant order. */
export function ownedTitles(char: Character): string[] {
  return [...new Set(char.titles)];
}

/** The titles the player has chosen to wear, validated against what they own. */
export function chosenTitles(char: Character): string[] {
  const owned = new Set(char.titles);
  return [
    ...new Set((char.displayedTitles ?? []).filter((title) => typeof title === 'string' && owned.has(title))),
  ].slice(0, 3);
}

/** The titles that actually show on the sheet and card: choice, or first three owned. */
export function displayedTitles(char: Character): string[] {
  const chosen = chosenTitles(char);
  if (chosen.length > 0) return chosen;
  return ownedTitles(char).slice(0, 3);
}

/** Player chooses which owned titles to wear. Unknowns are dropped, not granted. */
export function setDisplayedTitles(charId: string, input: unknown): string[] {
  const char = loadCharacterOrThrow(charId);
  const owned = new Set(char.titles);
  const list = Array.isArray(input) ? input : [];
  const chosen: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const title = String(raw ?? '').trim();
    if (!title) continue;
    if (!owned.has(title)) continue;
    if (seen.has(title)) continue;
    seen.add(title);
    chosen.push(title);
    if (chosen.length >= 3) break;
  }
  char.displayedTitles = chosen;
  saveCharacter(char);
  audit(charId, 'titles.display', { titles: chosen });
  return chosen;
}

export function equipSlotFor(item: ItemInstance): Slot {
  return item.slot;
}

export function knownAbilityIds(charId: string): string[] {
  return all<{ ability_id: string }>('SELECT ability_id FROM abilities WHERE char_id = ?', charId).map(
    (r) => r.ability_id,
  );
}

export function teachAbility(charId: string, abilityId: string): void {
  run(
    'INSERT INTO abilities (id, char_id, ability_id, mastery, uses, learned_at) VALUES (?, ?, ?, 0, 0, ?) ON CONFLICT(char_id, ability_id) DO NOTHING',
    `${charId}:${abilityId}`,
    charId,
    abilityId,
    Date.now(),
  );
}
