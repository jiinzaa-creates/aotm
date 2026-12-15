/**
 * The avatar view: how one character looks to anybody else.
 *
 * Cosmetics were visible only to their owner. This module turns the equipped
 * rows into a small, public read model — species palette, the top three titles
 * and the equipped appearance — so friends, party, guild, ladders and arena can
 * show the same look the owner sees on their own sheet.
 *
 * Layered art arrived with Batch 21. A character now also carries a species base
 * image, its species features (wings, horns, war paint) and one layer per worn
 * item that has art. Every one of those is optional: an item without art adds no
 * layer, and a species without a base draws the sigil exactly as it did before,
 * so missing files never break a card.
 *
 * A wardrobe override lets a player show the look of an owned item while the
 * stats stay on the item actually equipped. It is stored per equipment slot and
 * validated here, server-side: an override can never change power, derived
 * stats or gold, because nothing in this file touches the character row.
 *
 * It is deliberately narrow: no gold, no ownership, no account or user id, so a
 * payload cannot be turned into a ledger or a purchase list.
 */
import { all, audit, one, run } from '../db.ts';
import { COSMETIC_BY_ID, COSMETIC_SLOTS, type CosmeticRarity, type CosmeticSlot } from '../content/cosmetics.ts';
import { CHIP_SLOTS, ITEM_BY_ID } from '../content/items.ts';
import { avatarCandidates } from '../content/avatarart.ts';
import { equipmentDoll } from '../content/equipmentdoll.ts';
import type { PaperdollLayer } from '../../shared/paperdoll.ts';
import { SLOT_ANCHORS, warpBodiesFor, type AnchorBody } from '../content/bodyanchors.ts';
import { SPECIES_BY_ID } from '../content/species.ts';
import type { AuraStyle, AvatarCustomizationView, Customization } from '../content/customization.ts';
import { HttpError } from '../http.ts';
import { avatarCustomization, storedLooks } from './appearance.ts';
import { EQUIP_SLOTS } from './inventory.ts';

export interface AvatarEquipped {
  slot: CosmeticSlot;
  id: string;
  name: string;
  colors: [string, string];
  rarity: CosmeticRarity;
}

/** One worn item's art, in the order the compositor draws it. */
export interface AvatarLayer {
  slot: string;
  itemId: string;
  itemName: string;
  /** Path under `web/public/art/avatar/`; the last, most generic candidate. */
  art: string;
  /**
   * Ordered files to try for this body, most specific first: fitted for this
   * build and presentation, then one of them, then the generic file. The client
   * draws the first that loads and hides the layer when all fail.
   */
  candidates: string[];
  /** Optional recolour the client can apply; absent means draw as-is. */
  tint?: string;
  /** The paperdoll station from the one draw order (Batch 47). */
  layer?: PaperdollLayer;
  /** A helm covers the hair under it; a full hood also covers the face. */
  hidesHair?: boolean;
  hidesFace?: boolean;
}

/** The body a layer is drawn on, so its fitted art can be named. */
interface BodyFit {
  build: string;
  presentation: string;
}

export interface AvatarFeatureView {
  id: string;
  label: string;
  art: string | null;
  /** Where the feature is drawn relative to the base body. */
  layer: 'behind' | 'body' | 'front';
}

export interface AvatarWardrobeView {
  slot: string;
  source: 'item' | 'cosmetic';
  sourceId: string;
  /** What the player sees: the item or outfit name shown in that slot. */
  label: string;
}

/** The equipped vfx wins; with none, the chosen base aura shows; else none. */
export interface AvatarAuraView {
  source: 'base' | 'equipped' | 'none';
  style: AuraStyle | 'equipped' | 'none';
  color: string | null;
  colors: [string, string] | null;
}

/**
 * The warp a card draws with. `bodies` holds only the four bodies this
 * character's files can name — its own and the three fitted variants — so a
 * nearby list stays small, and `target` is the body wearing the art.
 */
export interface AvatarWarpView {
  target: string;
  slots: Record<string, string[]>;
  bodies: Record<string, { id: string; build: string; presentation: string; points: AnchorBody['points']; scale: number }>;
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
  /**
   * The base body image for this character's species and build. The file may
   * be missing; the card then falls back to the sigil.
   */
  baseArt: string;
  /** Hair, eyes, face, ears, skin and build, resolved by the server. */
  customization: AvatarCustomizationView;
  /** Anatomy in draw order: behind, body, front. */
  features: AvatarFeatureView[];
  /** Worn armour art, bottom layer first. Ring, amulet and relic never draw here. */
  layers: AvatarLayer[];
  /** Ring, amulet and relic icons: too small to wear, so the card shows a chip. */
  chips: AvatarLayer[];
  /** Slots whose look is overridden, so the client can label them. */
  wardrobe: AvatarWardrobeView[];
  /** One aura only: equipped vfx first, then the free base aura. */
  aura: AvatarAuraView;
  /** Where this body's seams sit, so a file drawn on another body can warp. */
  warp: AvatarWarpView;
}

interface AvatarRow {
  id: string;
  name: string;
  level: number;
  species: string;
  titles_json: string;
  displayed_titles_json: string;
}

/** Draw order for equipment: legs first, weapon last. Ring and relic never draw. */
const LAYER_ORDER = ['legs', 'feet', 'chest', 'hands', 'head', 'weapon', 'ring', 'amulet', 'relic'];

interface LayerRow {
  character_id: string;
  slot: string;
  template_id: string;
}

interface WardrobeRow {
  character_id: string;
  slot: string;
  source: 'item' | 'cosmetic';
  source_id: string;
}

/** A wardrobe row with the label and art it resolves to, read in the same query. */
interface ResolvedWardrobe extends WardrobeRow {
  label: string;
  art: string | null;
  /** Catalog id behind the row, so the layer can name the item it draws. */
  templateId: string | null;
}

function ownedTitles(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((title): title is string => typeof title === 'string')
      : [];
  } catch {
    return [];
  }
}

function parseTitles(ownedRaw: string | null, displayedRaw?: string | null): string[] {
  const owned = [...new Set(ownedTitles(ownedRaw))];
  let chosen: string[] = [];
  if (displayedRaw) {
    try {
      const parsed = JSON.parse(displayedRaw) as unknown;
      if (Array.isArray(parsed)) {
        chosen = parsed.filter((title): title is string => typeof title === 'string');
      }
    } catch {
      chosen = [];
    }
  }
  const chosenClean = [...new Set(chosen.filter((title) => owned.includes(title)))].slice(0, 3);
  if (chosenClean.length > 0) return chosenClean;
  // Default: the first three earned, unchanged from before.
  return owned.slice(0, 3);
}

function featuresOf(speciesId: string): AvatarFeatureView[] {
  const species = SPECIES_BY_ID.get(speciesId);
  const order = { behind: 0, body: 1, front: 2 } as const;
  return [...(species?.features ?? [])]
    .sort((a, b) => order[a.layer] - order[b.layer])
    .map((feature) => ({ id: feature.id, label: feature.label, art: feature.art ?? null, layer: feature.layer }));
}

/**
 * The paperdoll station and occlusion one item declares, so the card draws it in
 * the one order every other screen uses.
 */
function stationFor(itemId: string): { layer?: PaperdollLayer; hidesHair?: boolean; hidesFace?: boolean } {
  const doll = equipmentDoll(itemId);
  if (!doll) return {};
  // Only a true flag travels: a false one is the default and would cost bytes on
  // every list payload for nothing.
  return {
    layer: doll.layer,
    ...(doll.occlusion.hidesHair ? { hidesHair: true } : {}),
    ...(doll.occlusion.hidesFace ? { hidesFace: true } : {}),
  };
}

/**
 * The layers a character shows: one per worn item that has art, with any
 * override applied. A cosmetic override has no equipment art of its own (the
 * slice ships no cosmetic art), so it hides the slot's layer and shows the
 * outfit's colours instead — the wardrobe row still names it.
 */
function layersFor(
  worn: { slot: string; templateId: string }[],
  overrides: Map<string, ResolvedWardrobe>,
  fit: BodyFit,
): { layers: AvatarLayer[]; chips: AvatarLayer[]; wardrobe: AvatarWardrobeView[] } {
  const layers: AvatarLayer[] = [];
  const chips: AvatarLayer[] = [];
  const wardrobe: AvatarWardrobeView[] = [];
  const put = (slot: string, layer: AvatarLayer): void => {
    if (CHIP_SLOTS.includes(slot as never)) chips.push(layer);
    else layers.push(layer);
  };

  for (const [slot, override] of overrides) {
    wardrobe.push({ slot, source: override.source, sourceId: override.source_id, label: override.label });
  }

  for (const item of worn) {
    const template = ITEM_BY_ID.get(item.templateId);
    const override = overrides.get(item.slot);
    if (override) {
      if (override.source === 'item' && override.art && override.templateId) {
        // An override draws the same fitted list and the same paperdoll station
        // as the item it stands in for: a look never changes how a slot draws.
        put(item.slot, {
          slot: item.slot,
          itemId: override.templateId,
          itemName: override.label,
          art: override.art,
          candidates: avatarCandidates(override.art, fit.build, fit.presentation),
          ...stationFor(override.templateId),
        });
        continue;
      }
      if (override.source === 'item') {
        // The item the override pointed at is gone: draw the truly worn item
        // instead of hiding the slot. Stats never changed, so nothing else moves.
      } else {
        continue;
      }
    }
    if (!template?.appearance) continue;
    put(item.slot, {
      slot: item.slot,
      itemId: template.id,
      itemName: template.name,
      art: template.appearance.art,
      candidates: avatarCandidates(template.appearance.art, fit.build, fit.presentation),
      ...stationFor(template.id),
    });
  }

  layers.sort((a, b) => LAYER_ORDER.indexOf(a.slot) - LAYER_ORDER.indexOf(b.slot));
  chips.sort((a, b) => CHIP_SLOTS.indexOf(a.slot as never) - CHIP_SLOTS.indexOf(b.slot as never));
  wardrobe.sort((a, b) => EQUIP_SLOTS.indexOf(a.slot as never) - EQUIP_SLOTS.indexOf(b.slot as never));
  return { layers, chips, wardrobe };
}

function build(
  row: AvatarRow,
  equipped: AvatarEquipped[],
  worn: { slot: string; templateId: string }[],
  overrides: Map<string, ResolvedWardrobe>,
  stored: Partial<Customization>,
): AvatarView {
  const species = SPECIES_BY_ID.get(row.species);
  const customization = avatarCustomization(row.species, stored);
  const fit: BodyFit = { build: customization.bodyShape.id, presentation: customization.presentation.id };
  const { layers, chips, wardrobe } = layersFor(worn, overrides, fit);
  const warpBodies = warpBodiesFor(row.species, fit.build, fit.presentation);
  const warp: AvatarWarpView = {
    target: `${fit.build}-${fit.presentation}`,
    slots: SLOT_ANCHORS,
    bodies: warpBodies,
  };
  const vfx = equipped.find((piece) => piece.slot === 'vfx') ?? null;
  const aura: AvatarAuraView = vfx
    ? { source: 'equipped', style: 'equipped', color: vfx.colors[0], colors: vfx.colors }
    : customization.auraStyle.id === 'none'
      ? { source: 'none', style: 'none', color: null, colors: null }
      : {
          source: 'base',
          style: customization.auraStyle.id as AuraStyle,
          color: customization.auraColor.tint,
          colors: null,
        };
  return {
    characterId: row.id,
    name: row.name,
    level: row.level,
    speciesId: row.species,
    speciesName: species?.name ?? row.species,
    speciesPalette: species?.palette ?? ['#9aa4b2', '#1b2030'],
    titles: parseTitles(row.titles_json, row.displayed_titles_json),
    equipped,
    baseArt: customization.baseArt,
    customization,
    features: featuresOf(row.species),
    layers,
    chips,
    wardrobe,
    aura,
    warp,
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

/** Worn equipment rows for a set of characters, in one query. */
function wornFor(charIds: string[]): Map<string, { slot: string; templateId: string }[]> {
  const out = new Map<string, { slot: string; templateId: string }[]>();
  if (charIds.length === 0) return out;
  const placeholders = charIds.map(() => '?').join(', ');
  const rows = all<LayerRow>(
    `SELECT char_id AS character_id, slot, template_id FROM inventory
      WHERE char_id IN (${placeholders}) AND slot IS NOT NULL AND listed = 0`,
    ...charIds,
  );
  for (const row of rows) {
    const list = out.get(row.character_id) ?? [];
    list.push({ slot: row.slot, templateId: row.template_id });
    out.set(row.character_id, list);
  }
  return out;
}

/**
 * Wardrobe rows for a set of characters, in one query. An item override joins
 * the inventory row it points at, so the label and the art come back with it and
 * no lookup runs per character or per slot.
 */
function overridesFor(charIds: string[]): Map<string, Map<string, ResolvedWardrobe>> {
  const out = new Map<string, Map<string, ResolvedWardrobe>>();
  if (charIds.length === 0) return out;
  const placeholders = charIds.map(() => '?').join(', ');
  const rows = all<WardrobeRow & { template_id: string | null }>(
    `SELECT w.character_id, w.slot, w.source, w.source_id, i.template_id
       FROM wardrobe_override w
       LEFT JOIN inventory i ON w.source = 'item' AND i.id = w.source_id
      WHERE w.character_id IN (${placeholders})`,
    ...charIds,
  );
  for (const row of rows) {
    let label = row.source_id;
    let art: string | null = null;
    let templateId: string | null = null;
    if (row.source === 'item') {
      const template = row.template_id ? ITEM_BY_ID.get(row.template_id) : undefined;
      templateId = template?.id ?? null;
      label = template?.name ?? 'Missing item';
      art = template?.appearance?.art ?? null;
    } else {
      const cosmetic = COSMETIC_BY_ID.get(row.source_id);
      label = cosmetic?.name ?? row.source_id;
    }
    const map = out.get(row.character_id) ?? new Map<string, ResolvedWardrobe>();
    map.set(row.slot, { ...row, label, art, templateId });
    out.set(row.character_id, map);
  }
  return out;
}

/**
 * Every avatar for a set of characters, in five queries: characters, cosmetics,
 * worn equipment, wardrobe overrides and appearance. Never one query per member.
 */
export function avatarsFor(charIds: string[]): Map<string, AvatarView> {
  const ids = [...new Set(charIds.filter(Boolean))];
  const out = new Map<string, AvatarView>();
  if (ids.length === 0) return out;
  const placeholders = ids.map(() => '?').join(', ');
  const rows = all<AvatarRow>(
    `SELECT id, name, level, species, titles_json, displayed_titles_json FROM characters WHERE id IN (${placeholders})`,
    ...ids,
  );
  const equipped = equippedFor(ids);
  const worn = wornFor(ids);
  const overrides = overridesFor(ids);
  const looks = storedLooks(ids);
  for (const row of rows) {
    out.set(
      row.id,
      build(
        row,
        equipped.get(row.id) ?? [],
        worn.get(row.id) ?? [],
        overrides.get(row.id) ?? new Map(),
        looks.get(row.id) ?? {},
      ),
    );
  }
  return out;
}

/** One character's public look, or null when the id is unknown. */
export function avatarFor(characterId: string): AvatarView | null {
  return avatarsFor([characterId]).get(characterId) ?? null;
}

/* ----------------------------------------------------------------- wardrobe -- */

function assertSlot(slot: string): void {
  if (!EQUIP_SLOTS.includes(slot as never)) {
    throw new HttpError(400, 'That is not an equipment slot.', 'bad_slot');
  }
}

/**
 * Shows `sourceId` in `slot` without touching what the character wears.
 *
 * Everything is checked here: the slot exists, the item belongs to this
 * character and has art, the cosmetic is owned and is an outfit. Nothing on the
 * character row changes, so an override cannot move power or gold.
 */
export function setWardrobeOverride(
  charId: string,
  slot: string,
  source: string,
  sourceId: string,
  now = Date.now(),
): void {
  assertSlot(slot);
  if (source !== 'item' && source !== 'cosmetic') {
    throw new HttpError(400, 'An override comes from an item or an outfit.', 'bad_source');
  }

  const owner = one<{ user_id: string }>('SELECT user_id FROM characters WHERE id = ?', charId);
  if (!owner) throw new HttpError(404, 'No such character.', 'no_character');

  if (source === 'item') {
    const row = one<{ id: string; template_id: string }>(
      'SELECT id, template_id FROM inventory WHERE id = ? AND char_id = ? AND listed = 0',
      sourceId,
      charId,
    );
    if (!row) throw new HttpError(400, 'You do not own that item.', 'not_owned');
    const template = ITEM_BY_ID.get(row.template_id);
    if (!template?.appearance) {
      throw new HttpError(400, 'That item has no art to show.', 'no_appearance');
    }
    if (template.slot !== slot) {
      throw new HttpError(400, `That item is worn in ${template.slot}.`, 'wrong_slot');
    }
  } else {
    const cosmetic = COSMETIC_BY_ID.get(sourceId);
    if (!cosmetic) throw new HttpError(400, 'No such outfit.', 'not_owned');
    const owned = one<{ ok: number }>(
      'SELECT 1 AS ok FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?',
      owner.user_id,
      sourceId,
    );
    if (!owned) throw new HttpError(400, 'You do not own that outfit.', 'not_owned');
    if (cosmetic.slot !== 'outfit') {
      throw new HttpError(400, 'Only an outfit can stand in for a slot.', 'no_appearance');
    }
  }

  run(
    `INSERT INTO wardrobe_override (character_id, slot, source, source_id, set_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(character_id, slot) DO UPDATE SET
       source = excluded.source, source_id = excluded.source_id, set_at = excluded.set_at`,
    charId,
    slot,
    source,
    sourceId,
    now,
  );
  audit(charId, 'wardrobe.set', { slot, source, sourceId });
}

/** Drops the override in one slot, so the true equipped look shows again. */
export function clearWardrobeOverride(charId: string, slot: string, now = Date.now()): void {
  assertSlot(slot);
  run('DELETE FROM wardrobe_override WHERE character_id = ? AND slot = ?', charId, slot);
  audit(charId, 'wardrobe.clear', { slot, at: now });
}

/** The override rows a client needs to label a slot, without building a whole view. */
export function wardrobeFor(charId: string): AvatarWardrobeView[] {
  return [...(overridesFor([charId]).get(charId)?.values() ?? [])].map((row) => ({
    slot: row.slot,
    source: row.source,
    sourceId: row.source_id,
    label: row.label,
  }));
}
