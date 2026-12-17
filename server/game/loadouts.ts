/**
 * Gear loadouts.
 *
 * A loadout is a memory of an arrangement, not a copy of an item. It stores the
 * inventory row id and the item name for each equipment slot. The server reads
 * the ids back from the character's own bag at apply time, so a row that was
 * sold, listed, deleted or out-levelled is reported as skipped and is never
 * recreated. Four positions, free and unlimited, and no appearance, storage,
 * stat, gold or experience column exists here.
 */
import { all, audit, one, run, tx } from '../db.ts';
import type { Character, InventoryRow, Slot } from '../core.ts';
import { uid } from '../core.ts';
import { HttpError } from '../http.ts';
import { derivedFor, loadCharacterOrThrow, parseItem, saveCharacter } from './character.ts';
import { EQUIP_SLOTS, SLOT_LABELS, itemView, type ItemView } from './inventory.ts';
import { violatesBareHands } from './prestige.ts';

export const MAX_LOADOUTS = 4;
export const LOADOUT_NAME_MAX = 24;

export type LoadoutSlotStatus = 'present' | 'missing' | 'listed' | 'level' | 'not_equippable' | 'slot' | 'vow' | 'empty';

export interface LoadoutSlotSaved {
  id: string;
  name: string;
}

export type LoadoutSlots = Record<string, LoadoutSlotSaved | null>;

export interface LoadoutSlotView {
  slot: Slot;
  label: string;
  /** Remembered name, shown struck through when the row is not usable. */
  savedName: string | null;
  status: LoadoutSlotStatus;
  /** Human reason for a skipped slot; null when present or empty. */
  reason: string | null;
  /** The owned row, resolved from the bag. Null for missing, listed or empty. */
  item: ItemView | null;
  minLevel: number | null;
}

export interface LoadoutView {
  id: string;
  position: number;
  name: string;
  slots: LoadoutSlotView[];
  createdAt: number;
  updatedAt: number;
}

export interface LoadoutsView {
  max: number;
  slots: { id: Slot; label: string }[];
  loadouts: LoadoutView[];
}

export interface LoadoutSkip {
  slot: Slot;
  name: string;
  reason: string;
}

export interface LoadoutApplied {
  slot: Slot;
  name: string | null;
}

export interface LoadoutActionResult {
  view: LoadoutsView;
  message: string;
}

export interface LoadoutApplyResult extends LoadoutActionResult {
  applied: LoadoutApplied[];
  skipped: LoadoutSkip[];
}

export function validateLoadoutName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'Loadout names must be text.', 'bad_name');
  }
  const name = (typeof value === 'string' ? value.normalize('NFC') : value).trim().replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, '');
  const hasControl = [...name].some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 32 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
  });
  if (name.length < 1 || name.length > LOADOUT_NAME_MAX || hasControl) {
    throw new HttpError(
      400,
      `Loadout names must be 1 to ${LOADOUT_NAME_MAX} characters with no control characters.`,
      'bad_name',
    );
  }
  return name;
}

function parseSlots(json: string): LoadoutSlots {
  const slots = Object.fromEntries(EQUIP_SLOTS.map((slot) => [slot, null])) as LoadoutSlots;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return slots;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return slots;
  for (const slot of EQUIP_SLOTS) {
    const saved = (parsed as Record<string, unknown>)[slot];
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) continue;
    const id = (saved as { id?: unknown }).id;
    const name = (saved as { name?: unknown }).name;
    if (typeof id === 'string' && id.length > 0) {
      slots[slot] = { id, name: typeof name === 'string' ? name.slice(0, 80) : 'Unknown item' };
    }
  }
  return slots;
}

interface Inspected {
  status: LoadoutSlotStatus;
  reason: string | null;
  item: ItemView | null;
  minLevel: number | null;
}

function inspectSlot(char: Character, slot: Slot, saved: LoadoutSlotSaved | null, row: InventoryRow | undefined): Inspected {
  if (!saved) return { status: 'empty', reason: null, item: null, minLevel: null };
  if (!row) {
    return { status: 'missing', reason: 'Missing from your bag.', item: null, minLevel: null };
  }
  if (row.listed) {
    return { status: 'listed', reason: 'Listed on the market.', item: null, minLevel: null };
  }
  const item = parseItem(row.item_json);
  if (item.kind === 'material' || item.kind === 'consumable' || item.kind === 'manual' || !EQUIP_SLOTS.includes(item.slot)) {
    return { status: 'not_equippable', reason: 'That item can no longer be equipped.', item: null, minLevel: item.minLevel };
  }
  if (item.slot !== slot) {
    return { status: 'slot', reason: `No longer fits the ${SLOT_LABELS[slot] ?? slot} slot.`, item: null, minLevel: item.minLevel };
  }
  if (char.level < item.minLevel) {
    return { status: 'level', reason: `Requires level ${item.minLevel}.`, item: null, minLevel: item.minLevel };
  }
  if (violatesBareHands(char, item)) {
    return {
      status: 'vow',
      reason: 'Bare Hands: only common gear can be worn while the vow holds.',
      item: null,
      minLevel: item.minLevel,
    };
  }
  return { status: 'present', reason: null, item: itemView(row, 0), minLevel: item.minLevel };
}

function viewOf(
  char: Character,
  row: { id: string; position: number; name: string; slots_json: string; created_at: number; updated_at: number },
  inventory: Map<string, InventoryRow>,
): LoadoutView {
  const saved = parseSlots(row.slots_json);
  return {
    id: row.id,
    position: row.position,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    slots: EQUIP_SLOTS.map((slot) => {
      const entry = saved[slot] ?? null;
      const inspected = inspectSlot(char, slot, entry, entry ? inventory.get(entry.id) : undefined);
      return {
        slot,
        label: SLOT_LABELS[slot] ?? slot,
        savedName: entry?.name ?? null,
        status: inspected.status,
        reason: inspected.reason,
        item: inspected.item,
        minLevel: inspected.minLevel,
      };
    }),
  };
}

export function loadoutsFor(charId: string): LoadoutsView {
  const char = loadCharacterOrThrow(charId);
  const rows = all<{
    id: string;
    position: number;
    name: string;
    slots_json: string;
    created_at: number;
    updated_at: number;
  }>('SELECT id, position, name, slots_json, created_at, updated_at FROM character_loadouts WHERE char_id = ? ORDER BY position', charId);
  const inventoryRows = all<InventoryRow>('SELECT * FROM inventory WHERE char_id = ?', charId);
  const inventory = new Map(inventoryRows.map((row) => [row.id, row]));
  return {
    max: MAX_LOADOUTS,
    slots: EQUIP_SLOTS.map((slot) => ({ id: slot, label: SLOT_LABELS[slot] ?? slot })),
    loadouts: rows.map((row) => viewOf(char, row, inventory)),
  };
}

function ownedLoadout(charId: string, id: string): {
  id: string;
  char_id: string;
  position: number;
  name: string;
  slots_json: string;
  created_at: number;
  updated_at: number;
} {
  const row = one<{
    id: string;
    char_id: string;
    position: number;
    name: string;
    slots_json: string;
    created_at: number;
    updated_at: number;
  }>('SELECT * FROM character_loadouts WHERE id = ? AND char_id = ?', id, charId);
  if (!row) throw new HttpError(404, 'Loadout not found.', 'no_loadout');
  return row;
}

function assertPosition(position: number): void {
  if (!Number.isInteger(position) || position < 0 || position >= MAX_LOADOUTS) {
    throw new HttpError(400, `Loadout position must be a whole number from 0 to ${MAX_LOADOUTS - 1}.`, 'bad_position');
  }
}

/** Save the equipment that is on the character right now, wholesale. */
export function saveLoadout(charId: string, position: number, name: string): LoadoutActionResult {
  assertPosition(position);
  const clean = validateLoadoutName(name);
  return tx(() => {
    const equipped = all<InventoryRow>(
      'SELECT * FROM inventory WHERE char_id = ? AND slot IS NOT NULL AND listed = 0',
      charId,
    );
    const saved = Object.fromEntries(EQUIP_SLOTS.map((slot) => [slot, null])) as LoadoutSlots;
    for (const row of equipped) {
      if (!EQUIP_SLOTS.includes(row.slot as Slot)) continue;
      const item = parseItem(row.item_json);
      saved[row.slot!] = { id: row.id, name: item.name };
    }
    const existing = one<{ id: string; created_at: number }>(
      'SELECT id, created_at FROM character_loadouts WHERE char_id = ? AND position = ?',
      charId,
      position,
    );
    const now = Date.now();
    let id: string;
    if (existing) {
      id = existing.id;
      run(
        'UPDATE character_loadouts SET name = ?, slots_json = ?, updated_at = ? WHERE id = ? AND char_id = ?',
        clean,
        JSON.stringify(saved),
        now,
        id,
        charId,
      );
    } else {
      id = uid();
      run(
        'INSERT INTO character_loadouts (id, char_id, position, name, slots_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id,
        charId,
        position,
        clean,
        JSON.stringify(saved),
        now,
        now,
      );
    }
    const filled = EQUIP_SLOTS.filter((slot) => saved[slot]).length;
    audit(charId, 'loadout.save', { id, position, name: clean, filled, overwrite: Boolean(existing) });
    return {
      view: loadoutsFor(charId),
      message: existing
        ? `Loadout ${position + 1} overwritten with ${filled} equipped item${filled === 1 ? '' : 's'}.`
        : `Loadout ${position + 1} saved with ${filled} equipped item${filled === 1 ? '' : 's'}.`,
    };
  });
}

export function renameLoadout(charId: string, id: string, name: string): LoadoutActionResult {
  const clean = validateLoadoutName(name);
  return tx(() => {
    const row = ownedLoadout(charId, id);
    run('UPDATE character_loadouts SET name = ?, updated_at = ? WHERE id = ? AND char_id = ?', clean, Date.now(), row.id, charId);
    audit(charId, 'loadout.rename', { id: row.id, from: row.name, to: clean });
    return { view: loadoutsFor(charId), message: `Loadout renamed to ${clean}.` };
  });
}

export function deleteLoadout(charId: string, id: string): LoadoutActionResult {
  return tx(() => {
    const row = ownedLoadout(charId, id);
    run('DELETE FROM character_loadouts WHERE id = ? AND char_id = ?', row.id, charId);
    audit(charId, 'loadout.delete', { id: row.id, name: row.name, position: row.position });
    return { view: loadoutsFor(charId), message: `Loadout ${row.position + 1} deleted.` };
  });
}

/**
 * Apply one saved arrangement in a single transaction.
 *
 * A valid saved slot is equipped. An empty saved slot is unequipped. A missing,
 * listed, wrong-slot, wrong-kind, low-level or vow-blocked row is skipped and
 * the slot that is currently worn stays worn. Power is recomputed once at the
 * end, by the same `derivedFor` + `saveCharacter` path manual equipping uses.
 */
export function applyLoadout(charId: string, id: string): LoadoutApplyResult {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = ownedLoadout(charId, id);
    const saved = parseSlots(row.slots_json);
    const inventoryRows = all<InventoryRow>('SELECT * FROM inventory WHERE char_id = ?', charId);
    const inventory = new Map(inventoryRows.map((entry) => [entry.id, entry]));
    const applied: LoadoutApplied[] = [];
    const skipped: LoadoutSkip[] = [];
    const used = new Set<string>();

    for (const slot of EQUIP_SLOTS) {
      const entry = saved[slot] ?? null;
      if (!entry) {
        const current = one<InventoryRow>(
          'SELECT * FROM inventory WHERE char_id = ? AND slot = ? AND listed = 0',
          charId,
          slot,
        );
        if (current) run('UPDATE inventory SET slot = NULL WHERE id = ?', current.id);
        applied.push({ slot, name: null });
        continue;
      }

      const savedRow = inventory.get(entry.id);
      const inspected = inspectSlot(char, slot, entry, savedRow);
      if (inspected.status !== 'present' || !savedRow) {
        skipped.push({ slot, name: entry.name, reason: inspected.reason ?? 'Not available.' });
        continue;
      }
      if (used.has(savedRow.id)) {
        skipped.push({ slot, name: entry.name, reason: 'Already applied in another slot.' });
        continue;
      }
      used.add(savedRow.id);

      const current = one<InventoryRow>(
        'SELECT * FROM inventory WHERE char_id = ? AND slot = ? AND listed = 0',
        charId,
        slot,
      );
      if (current && current.id !== savedRow.id) run('UPDATE inventory SET slot = NULL WHERE id = ?', current.id);
      if (savedRow.slot !== slot) run('UPDATE inventory SET slot = ? WHERE id = ?', slot, savedRow.id);
      applied.push({ slot, name: parseItem(savedRow.item_json).name });
    }

    const stats = derivedFor(char);
    char.power = stats.power;
    saveCharacter(char);
    audit(charId, 'loadout.apply', {
      id: row.id,
      position: row.position,
      applied: applied.map((entry) => entry.slot),
      skipped: skipped.map((entry) => ({ slot: entry.slot, reason: entry.reason })),
    });
    const message =
      skipped.length === 0
        ? 'Loadout applied.'
        : `Loadout applied. ${skipped.length} slot${skipped.length === 1 ? '' : 's'} skipped.`;
    return { view: loadoutsFor(charId), message, applied, skipped };
  });
}
