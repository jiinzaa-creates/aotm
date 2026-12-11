/**
 * The avatar view: how one character looks to anybody else.
 *
 * Cosmetics were visible only to their owner. This module turns the equipped
 * rows into a small, public read model — species palette, the top three titles
 * and the equipped appearance — so friends, party, guild, ladders and arena can
 * show the same look the owner sees on their own sheet.
 *
 * It is deliberately narrow: no gold, no ownership, no account or user id, so a
 * payload cannot be turned into a ledger or a purchase list. A character with
 * nothing equipped still gets a full avatar: the species palette is the base
 * layer, and the client draws that exactly as the sheet always has.
 */
import { all } from '../db.ts';
import { COSMETIC_BY_ID, COSMETIC_SLOTS, type CosmeticRarity, type CosmeticSlot } from '../content/cosmetics.ts';
import { SPECIES_BY_ID } from '../content/species.ts';

export interface AvatarEquipped {
  slot: CosmeticSlot;
  id: string;
  name: string;
  colors: [string, string];
  rarity: CosmeticRarity;
}

export interface AvatarView {
  characterId: string;
  name: string;
  level: number;
  speciesId: string;
  speciesName: string;
  speciesPalette: [string, string];
  /** The same three the character sheet prints, in the same order. */
  titles: string[];
  equipped: AvatarEquipped[];
}

interface AvatarRow {
  id: string;
  name: string;
  level: number;
  species: string;
  titles_json: string;
}

function parseTitles(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((title): title is string => typeof title === 'string').slice(0, 3)
      : [];
  } catch {
    return [];
  }
}

function build(row: AvatarRow, equipped: AvatarEquipped[]): AvatarView {
  const species = SPECIES_BY_ID.get(row.species);
  return {
    characterId: row.id,
    name: row.name,
    level: row.level,
    speciesId: row.species,
    speciesName: species?.name ?? row.species,
    speciesPalette: species?.palette ?? ['#9aa4b2', '#1b2030'],
    titles: parseTitles(row.titles_json),
    equipped,
  };
}

function equippedFor(charIds: string[]): Map<string, AvatarEquipped[]> {
  const out = new Map<string, AvatarEquipped[]>();
  if (charIds.length === 0) return out;
  const placeholders = charIds.map(() => '?').join(', ');
  const rows = all<{ character_id: string; slot: CosmeticSlot; cosmetic_id: string }>(
    `SELECT character_id, slot, cosmetic_id FROM cosmetic_equipped WHERE character_id IN (${placeholders})`,
    ...charIds,
  );
  for (const row of rows) {
    const def = COSMETIC_BY_ID.get(row.cosmetic_id);
    if (!def) continue;
    const list = out.get(row.character_id) ?? [];
    list.push({ slot: def.slot, id: def.id, name: def.name, colors: def.colors, rarity: def.rarity });
    out.set(row.character_id, list);
  }
  for (const list of out.values()) {
    list.sort(
      (a, b) => COSMETIC_SLOTS.findIndex((s) => s.id === a.slot) - COSMETIC_SLOTS.findIndex((s) => s.id === b.slot),
    );
  }
  return out;
}

/** Every avatar for a set of characters, in two queries: never one per member. */
export function avatarsFor(charIds: string[]): Map<string, AvatarView> {
  const ids = [...new Set(charIds.filter(Boolean))];
  const out = new Map<string, AvatarView>();
  if (ids.length === 0) return out;
  const placeholders = ids.map(() => '?').join(', ');
  const rows = all<AvatarRow>(
    `SELECT id, name, level, species, titles_json FROM characters WHERE id IN (${placeholders})`,
    ...ids,
  );
  const equipped = equippedFor(ids);
  for (const row of rows) out.set(row.id, build(row, equipped.get(row.id) ?? []));
  return out;
}

/** One character's public look, or null when the id is unknown. */
export function avatarFor(characterId: string): AvatarView | null {
  return avatarsFor([characterId]).get(characterId) ?? null;
}
