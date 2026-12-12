/**
 * Reading and changing a character's customization.
 *
 * A row in `character_customization` is the look its owner picked. A character
 * without a row is not missing anything: the species default resolves, so every
 * character made before this batch keeps the face it had and nothing is
 * rewritten. Nothing in this module reads or writes a stat, so the Mirror is
 * free, unlimited, has no cooldown and can never be sold.
 */
import { all, audit, one, run } from '../db.ts';
import { HttpError } from '../http.ts';
import { SPECIES_BY_ID } from '../content/species.ts';
import {
  customizationView,
  defaultCustomization,
  normalizeCustomization,
  storedCustomization,
  type AvatarCustomizationView,
  type Customization,
} from '../content/customization.ts';

interface CustomRow {
  character_id: string;
  customization_json: string;
}

/**
 * The stored look of many characters, in one query. The avatar read adds this
 * fifth query once; there is no per-character lookup anywhere.
 */
export function storedLooks(charIds: string[]): Map<string, Partial<Customization>> {
  const out = new Map<string, Partial<Customization>>();
  if (charIds.length === 0) return out;
  const placeholders = charIds.map(() => '?').join(', ');
  const rows = all<CustomRow>(
    `SELECT character_id, customization_json FROM character_customization WHERE character_id IN (${placeholders})`,
    ...charIds,
  );
  for (const row of rows) out.set(row.character_id, storedCustomization(row.customization_json));
  return out;
}

/** One character's complete look: the stored pick over the species default. */
export function lookFor(charId: string): Customization | null {
  const row = one<{ species: string }>('SELECT species FROM characters WHERE id = ?', charId);
  if (!row) return null;
  const stored = storedLooks([charId]).get(charId) ?? {};
  return { ...defaultCustomization(row.species), ...stored };
}

/** The resolved view for one character's species and stored pick. */
export function avatarCustomization(speciesId: string, stored: Partial<Customization>): AvatarCustomizationView {
  return customizationView(speciesId, stored);
}

/** Writes a complete look. Used by creation and by the Mirror. */
export function writeCustomization(charId: string, look: Customization, now = Date.now()): void {
  run(
    `INSERT INTO character_customization (character_id, customization_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(character_id) DO UPDATE SET
       customization_json = excluded.customization_json, updated_at = excluded.updated_at`,
    charId,
    JSON.stringify(look),
    now,
  );
}

/**
 * Changes the look of one character. Ids are checked against the catalog and
 * the species anatomy here; the client sends no art path, so there is nothing
 * to sanitise. It costs nothing: no gold, no cooldown, no limit.
 */
export function setCustomization(charId: string, patch: unknown, now = Date.now()): AvatarCustomizationView {
  const row = one<{ species: string }>('SELECT species FROM characters WHERE id = ?', charId);
  if (!row) throw new HttpError(404, 'No such character.', 'no_character');
  if (!SPECIES_BY_ID.has(row.species)) throw new HttpError(400, 'Unknown species.', 'bad_species');
  const current = storedLooks([charId]).get(charId) ?? {};
  const look = normalizeCustomization(row.species, current, patch);
  writeCustomization(charId, look, now);
  audit(charId, 'appearance.set', { look });
  return customizationView(row.species, look);
}
