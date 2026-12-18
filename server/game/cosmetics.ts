/**
 * Cosmetics store.
 *
 * Ownership is per account and equipping is per character, one cosmetic per
 * slot. The server is the only authority: the price comes from the catalog, the
 * gold is spent inside the same transaction that records the purchase, and an
 * equip is refused unless the account owns the item. A cosmetic never touches a
 * stat, so nothing here can make a character stronger.
 */
import { all, audit, one, run, tx } from '../db.ts';
import {
  COSMETIC_BY_ID,
  COSMETIC_SLOTS,
  COSMETICS,
  type CosmeticDef,
  type CosmeticSlot,
} from '../content/cosmetics.ts';
import type { Character } from '../core.ts';
import { HttpError } from '../http.ts';
import { loadCharacterOrThrow, saveCharacter, spendGold } from './character.ts';
import { awardFor } from './achievements.ts';

export interface CosmeticView extends CosmeticDef {
  owned: boolean;
  equipped: boolean;
}

export interface CosmeticsView {
  gold: number;
  slots: { id: CosmeticSlot; label: string; description: string }[];
  items: CosmeticView[];
  equipped: Record<CosmeticSlot, string | null>;
}

export interface EquippedCosmetic {
  slot: CosmeticSlot;
  id: string;
  name: string;
  colors: [string, string];
}

function ownedIds(userId: string): Set<string> {
  const rows = all<{ cosmetic_id: string }>('SELECT cosmetic_id FROM cosmetic_owned WHERE user_id = ?', userId);
  return new Set(rows.map((row) => row.cosmetic_id));
}

function equippedBySlot(charId: string): Map<CosmeticSlot, string> {
  const rows = all<{ slot: CosmeticSlot; cosmetic_id: string }>(
    'SELECT slot, cosmetic_id FROM cosmetic_equipped WHERE character_id = ?',
    charId,
  );
  return new Map(rows.map((row) => [row.slot, row.cosmetic_id]));
}

function owns(userId: string, cosmeticId: string): boolean {
  return Boolean(
    one<{ ok: number }>('SELECT 1 AS ok FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?', userId, cosmeticId),
  );
}

export function cosmeticsFor(char: Character): CosmeticsView {
  const owned = ownedIds(char.userId);
  const equipped = equippedBySlot(char.id);
  const slots = Object.fromEntries(COSMETIC_SLOTS.map((slot) => [slot.id, null])) as Record<
    CosmeticSlot,
    string | null
  >;
  for (const [slot, id] of equipped) slots[slot] = id;
  return {
    gold: char.gold,
    slots: COSMETIC_SLOTS.map((slot) => ({ ...slot })),
    items: COSMETICS.map((cosmetic) => ({
      ...cosmetic,
      owned: owned.has(cosmetic.id),
      equipped: equipped.get(cosmetic.slot) === cosmetic.id,
    })),
    equipped: slots,
  };
}

/** What the character card shows. Unknown ids are skipped, never rendered raw. */
export function equippedCosmetics(charId: string): EquippedCosmetic[] {
  const out: EquippedCosmetic[] = [];
  for (const [slot, id] of equippedBySlot(charId)) {
    const def = COSMETIC_BY_ID.get(id);
    if (def) out.push({ slot, id: def.id, name: def.name, colors: def.colors });
  }
  return out.sort(
    (a, b) => COSMETIC_SLOTS.findIndex((s) => s.id === a.slot) - COSMETIC_SLOTS.findIndex((s) => s.id === b.slot),
  );
}

export function buyCosmetic(
  charId: string,
  cosmeticId: string,
): { view: CosmeticsView; message: string; character: Character } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const def = COSMETIC_BY_ID.get(cosmeticId);
    if (!def) throw new HttpError(404, 'No such cosmetic.', 'no_cosmetic');
    if (def.source !== 'store') {
      throw new HttpError(400, 'That reward comes from the season pass, not the store.', 'not_for_sale');
    }
    if (owns(char.userId, def.id)) throw new HttpError(400, 'You already own that cosmetic.', 'already_owned');
    if (char.gold < def.price) throw new HttpError(400, `That costs ${def.price} gold.`, 'insufficient_gold');

    spendGold(char, def.price, { kind: 'shop', refType: 'cosmetic', refId: def.id });
    saveCharacter(char);
    const inserted = run(
      'INSERT OR IGNORE INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, ?)',
      char.userId,
      def.id,
      Date.now(),
      def.price,
    );
    if (inserted.changes === 0) throw new HttpError(400, 'You already own that cosmetic.', 'already_owned');
    audit(char.id, 'cosmetic.buy', { cosmeticId: def.id, price: def.price });
    // A purchase is the event: the five-item collection is counted here.
    awardFor(char.id);
    return {
      view: cosmeticsFor(char),
      message: `Bought ${def.name} for ${def.price} gold.`,
      character: char,
    };
  });
}

export function equipCosmetic(charId: string, cosmeticId: string): { view: CosmeticsView; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const def = COSMETIC_BY_ID.get(cosmeticId);
    if (!def) throw new HttpError(404, 'No such cosmetic.', 'no_cosmetic');
    if (!owns(char.userId, def.id)) throw new HttpError(400, 'You do not own that cosmetic.', 'not_owned');

    run(
      `INSERT INTO cosmetic_equipped (character_id, slot, cosmetic_id, equipped_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(character_id, slot) DO UPDATE SET cosmetic_id = excluded.cosmetic_id, equipped_at = excluded.equipped_at`,
      char.id,
      def.slot,
      def.id,
      Date.now(),
    );
    audit(char.id, 'cosmetic.equip', { cosmeticId: def.id, slot: def.slot });
    // Wearing one in every slot is read from cosmetic_equipped right now.
    awardFor(char.id);
    return { view: cosmeticsFor(char), message: `${def.name} equipped.` };
  });
}

export function unequipCosmetic(charId: string, slot: CosmeticSlot): { view: CosmeticsView; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = one<{ cosmetic_id: string }>(
      'SELECT cosmetic_id FROM cosmetic_equipped WHERE character_id = ? AND slot = ?',
      char.id,
      slot,
    );
    if (!row) throw new HttpError(400, 'Nothing is equipped in that slot.', 'empty_slot');

    run('DELETE FROM cosmetic_equipped WHERE character_id = ? AND slot = ?', char.id, slot);
    audit(char.id, 'cosmetic.unequip', { cosmeticId: row.cosmetic_id, slot });
    return { view: cosmeticsFor(char), message: 'Cosmetic removed.' };
  });
}
