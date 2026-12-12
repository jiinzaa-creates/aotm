/**
 * Dressed for the door.
 *
 * These tests drive the real loadout services against the throwaway database.
 * A loadout stores inventory ids and remembered names only. Applying one is the
 * same transaction manual equipping uses, so the derived stats must match byte
 * for byte. Missing, listed, out-levelled and forged rows are skipped and never
 * recreated. Gold, experience, storage and appearance never move.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { uid, type ItemInstance, type Slot } from '../server/core.ts';
import {
  applyLoadout,
  deleteLoadout,
  loadoutsFor,
  renameLoadout,
  saveLoadout,
} from '../server/game/loadouts.ts';
import { addItem, derivedFor, loadCharacterOrThrow } from '../server/game/character.ts';
import { EQUIP_SLOTS, equip, inventoryView, unequip } from '../server/game/inventory.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seed(level = 10): string {
  seq += 1;
  const user = `u-loadout-${RUN}-${seq}`;
  const id = `c-loadout-${RUN}-${seq}`;
  const name = `Loadout Walker ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  const attrs = { str: 12, dex: 10, agi: 8, vit: 15, int: 12, wis: 9, per: 7, cha: 6, wil: 5, end: 11 };
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', ?,
             100, 40, 40, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    user,
    name,
    name.toLowerCase(),
    JSON.stringify(attrs),
    NOW,
    NOW,
  );
  run('UPDATE characters SET level = ? WHERE id = ?', level, id);
  return id;
}

function gear(id: string, name: string, slot: Slot, minLevel = 1, power = 10): ItemInstance {
  const kind = slot === 'relic' ? 'relic' : slot === 'weapon' ? 'weapon' : slot === 'ring' || slot === 'amulet' ? 'accessory' : 'armor';
  return {
    id,
    templateId: `test-${id}`,
    name,
    slot,
    kind,
    rarity: 'common',
    tier: 1,
    power,
    defense: slot === 'weapon' ? 0 : power,
    upgrade: 0,
    affixes: [],
    minLevel,
    icon: 'sword',
    desc: 'Test gear.',
  };
}

function wear(charId: string, item: ItemInstance): void {
  if (!one<{ id: string }>('SELECT id FROM inventory WHERE id = ?', item.id)) addItem(charId, item);
  equip(charId, item.id);
}

function takeOff(charId: string, item: ItemInstance): void {
  unequip(charId, item.id);
}

function slotsOf(id: string): Record<string, { id: string; name: string } | null> {
  const row = one<{ slots_json: string }>('SELECT slots_json FROM character_loadouts WHERE id = ?', id);
  assert.ok(row, `loadout ${id} exists`);
  return JSON.parse(row.slots_json) as Record<string, { id: string; name: string } | null>;
}

function equippedIds(charId: string): Record<string, string | null> {
  const { equipped } = inventoryView(charId);
  return Object.fromEntries(EQUIP_SLOTS.map((slot) => [slot, equipped[slot]?.inventoryId ?? null]));
}

function stats(charId: string): string {
  return JSON.stringify(derivedFor(loadCharacterOrThrow(charId)));
}

function errorOf(fn: () => unknown): { code?: string; message: string; status?: number } {
  try {
    fn();
  } catch (error) {
    return error as { code?: string; message: string; status?: number };
  }
  assert.fail('expected a refusal');
}

test('save captures each equipped row id and leaves empty slots empty', () => {
  const id = seed();
  const weapon = gear(`w-${RUN}-1`, 'Door Blade', 'weapon');
  const chest = gear(`c-${RUN}-1`, 'Door Coat', 'chest');
  const ring = gear(`r-${RUN}-1`, 'Door Ring', 'ring');
  wear(id, weapon);
  wear(id, chest);
  wear(id, ring);

  const saved = saveLoadout(id, 0, '  Boss  ');
  assert.equal(saved.view.loadouts.length, 1);
  assert.equal(saved.view.max, 4);
  assert.equal(saved.view.loadouts[0]!.name, 'Boss');
  const slots = slotsOf(saved.view.loadouts[0]!.id);
  assert.deepEqual(slots.weapon, { id: weapon.id, name: 'Door Blade' });
  assert.deepEqual(slots.chest, { id: chest.id, name: 'Door Coat' });
  assert.deepEqual(slots.ring, { id: ring.id, name: 'Door Ring' });
  assert.equal(slots.head, null);
  assert.equal(slots.relic, null);

  const view = loadoutsFor(id).loadouts[0]!;
  assert.equal(view.slots.find((slot) => slot.slot === 'weapon')!.status, 'present');
  assert.equal(view.slots.find((slot) => slot.slot === 'head')!.status, 'empty');
  assert.equal(view.slots.find((slot) => slot.slot === 'head')!.savedName, null);

  for (const item of [weapon, chest, ring]) takeOff(id, item);
  const empty = saveLoadout(id, 1, 'Empty');
  assert.equal(empty.view.loadouts.length, 2);
  const emptySlots = slotsOf(empty.view.loadouts.find((entry) => entry.position === 1)!.id);
  assert.deepEqual(
    EQUIP_SLOTS.map((slot) => emptySlots[slot]),
    EQUIP_SLOTS.map(() => null),
  );
  assert.equal(loadoutsFor(id).loadouts.find((entry) => entry.position === 1)!.slots.every((slot) => slot.status === 'empty'), true);

  // An empty saved slot means "take this off", not "leave it as it is".
  wear(id, weapon);
  const emptied = applyLoadout(id, empty.view.loadouts.find((entry) => entry.position === 1)!.id);
  assert.equal(emptied.applied.every((entry) => entry.name === null), true);
  assert.deepEqual(equippedIds(id), Object.fromEntries(EQUIP_SLOTS.map((slot) => [slot, null])));
});

test('apply scramble restores exactly the arrangement manual equipping makes', () => {
  const id = seed();
  const a = {
    weapon: gear(`aw-${RUN}`, 'A Blade', 'weapon', 1, 20),
    chest: gear(`ac-${RUN}`, 'A Coat', 'chest', 1, 16),
    ring: gear(`ar-${RUN}`, 'A Ring', 'ring', 1, 8),
  };
  const b = {
    weapon: gear(`bw-${RUN}`, 'B Blade', 'weapon', 1, 30),
    chest: gear(`bc-${RUN}`, 'B Coat', 'chest', 1, 24),
    ring: gear(`br-${RUN}`, 'B Ring', 'ring', 1, 12),
  };
  for (const item of Object.values(a)) wear(id, item);
  const manualA = stats(id);
  const manualAIds = equippedIds(id);
  const loadout = saveLoadout(id, 0, 'A set').view.loadouts[0]!;

  for (const item of Object.values(a)) takeOff(id, item);
  for (const item of Object.values(b)) wear(id, item);
  assert.notEqual(stats(id), manualA, 'B set is a different arrangement');
  assert.notDeepEqual(equippedIds(id), manualAIds);

  const result = applyLoadout(id, loadout.id);
  assert.deepEqual(result.skipped, []);
  const appliedStats = stats(id);
  assert.equal(appliedStats, manualA, 'applied stats are byte-identical to manual A');
  assert.deepEqual(equippedIds(id), manualAIds, 'applied ids are exactly manual A');
  assert.equal(loadCharacterOrThrow(id).power, (JSON.parse(manualA) as { power: number }).power);

  for (const item of Object.values(b)) takeOff(id, item);
  for (const item of Object.values(a)) wear(id, item);
  assert.equal(stats(id), appliedStats, 'manual equipping A again gives the same bytes');
});

test('missing, listed and level-gated slots are skipped and the worn slot stays', () => {
  const id = seed();
  const savedWeapon = gear(`sw-${RUN}`, 'Saved Blade', 'weapon');
  const savedChest = gear(`sc-${RUN}`, 'Saved Coat', 'chest');
  const savedRing = gear(`sr-${RUN}`, 'Saved Ring', 'ring');
  const savedHead = gear(`sh-${RUN}`, 'Saved Helm', 'head', 10);
  const currentChest = gear(`cc-${RUN}`, 'Current Coat', 'chest');
  const currentRing = gear(`cr-${RUN}`, 'Current Ring', 'ring');
  const currentHead = gear(`ch-${RUN}`, 'Current Helm', 'head');
  for (const item of [savedWeapon, savedChest, savedRing, savedHead]) wear(id, item);
  const loadout = saveLoadout(id, 0, 'Broken set').view.loadouts[0]!;

  // The saved coat is destroyed, the saved ring is put on the market, and the
  // saved helm is now above the level of a character who stepped back to 1.
  run('DELETE FROM inventory WHERE id = ?', savedChest.id);
  run('UPDATE inventory SET slot = NULL WHERE id = ?', savedRing.id);
  run('UPDATE inventory SET listed = 1 WHERE id = ?', savedRing.id);
  run('UPDATE characters SET level = 1 WHERE id = ?', id);

  wear(id, currentChest);
  wear(id, currentRing);
  wear(id, currentHead);
  const before = equippedIds(id);
  const inventoryBefore = one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE char_id = ?', id)!.n;

  const result = applyLoadout(id, loadout.id);
  assert.equal(result.skipped.length, 3);
  assert.deepEqual(
    result.skipped.map((entry) => [entry.slot, entry.reason]),
    [
      ['head', 'Requires level 10.'],
      ['chest', 'Missing from your bag.'],
      ['ring', 'Listed on the market.'],
    ],
  );
  assert.equal(result.applied.find((entry) => entry.slot === 'weapon')!.name, 'Saved Blade');
  assert.deepEqual(equippedIds(id), { ...before, weapon: savedWeapon.id });
  assert.equal(one<{ listed: number }>('SELECT listed FROM inventory WHERE id = ?', savedRing.id)!.listed, 1);
  assert.equal(one<{ slot: string | null }>('SELECT slot FROM inventory WHERE id = ?', savedHead.id)!.slot, null);
  const view = loadoutsFor(id).loadouts[0]!;
  assert.equal(view.slots.find((slot) => slot.slot === 'chest')!.status, 'missing');
  assert.equal(view.slots.find((slot) => slot.slot === 'chest')!.savedName, 'Saved Coat');
  assert.equal(view.slots.find((slot) => slot.slot === 'chest')!.item, null);
  assert.equal(view.slots.find((slot) => slot.slot === 'ring')!.status, 'listed');
  assert.equal(view.slots.find((slot) => slot.slot === 'head')!.status, 'level');
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE char_id = ?', id)!.n,
    inventoryBefore,
    'a skipped row is never recreated',
  );
  assert.ok(
    all<{ event: string }>('SELECT event FROM audit_log WHERE actor_char_id = ?', id).some(
      (entry) => entry.event === 'loadout.apply',
    ),
  );
});

test('four positions, one name rule, ownership and delete are enforced', () => {
  const a = seed();
  const b = seed();
  const weapon = gear(`pw-${RUN}`, 'Position Blade', 'weapon');
  wear(a, weapon);
  const first = saveLoadout(a, 0, 'One').view.loadouts[0]!;
  const overwritten = saveLoadout(a, 0, 'Two').view.loadouts[0]!;
  assert.equal(overwritten.id, first.id, 'overwrite keeps one row');
  assert.equal(overwritten.name, 'Two');
  assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM character_loadouts WHERE char_id = ?', a)!.n, 1);

  assert.equal(errorOf(() => saveLoadout(a, 4, 'Five')).status, 400);
  assert.equal(errorOf(() => saveLoadout(a, 0, '   ')).code, 'bad_name');
  assert.equal(errorOf(() => saveLoadout(a, 0, 'Bad\nName')).code, 'bad_name');
  assert.equal(errorOf(() => saveLoadout(a, 0, 'x'.repeat(25))).code, 'bad_name');
  assert.equal(errorOf(() => renameLoadout(a, first.id, '')).code, 'bad_name');

  assert.equal(errorOf(() => applyLoadout(b, first.id)).status, 404);
  assert.equal(errorOf(() => renameLoadout(b, first.id, 'Stolen')).status, 404);
  assert.equal(errorOf(() => deleteLoadout(b, first.id)).status, 404);

  for (const position of [1, 2, 3]) saveLoadout(a, position, `Slot ${position}`);
  assert.equal(loadoutsFor(a).loadouts.length, 4);
  assert.equal(errorOf(() => saveLoadout(a, 4, 'Fifth')).status, 400);
  assert.throws(
    () =>
      run(
        `INSERT INTO character_loadouts (id, char_id, position, name, slots_json, created_at, updated_at)
         VALUES (?, ?, 4, 'Bad', '{}', ?, ?)`,
        uid(),
        a,
        NOW,
        NOW,
      ),
    /CHECK constraint failed/,
  );

  const renamed = renameLoadout(a, first.id, 'Renamed');
  assert.equal(renamed.view.loadouts.find((entry) => entry.id === first.id)!.name, 'Renamed');
  const deleted = deleteLoadout(a, first.id);
  assert.equal(deleted.view.loadouts.length, 3);
  assert.equal(errorOf(() => deleteLoadout(a, first.id)).status, 404);
  const events = all<{ event: string }>('SELECT event FROM audit_log WHERE actor_char_id = ? ORDER BY at', a).map(
    (entry) => entry.event,
  );
  assert.ok(events.includes('loadout.save'));
  assert.ok(events.includes('loadout.rename'));
  assert.ok(events.includes('loadout.delete'));
});

test('a no-op apply succeeds and never moves gold, experience or appearance', () => {
  const id = seed();
  const weapon = gear(`nw-${RUN}`, 'No-op Blade', 'weapon');
  const chest = gear(`nc-${RUN}`, 'No-op Coat', 'chest');
  wear(id, weapon);
  wear(id, chest);
  const loadout = saveLoadout(id, 0, 'Same set').view.loadouts[0]!;
  run(
    "INSERT INTO wardrobe_override (character_id, slot, source, source_id, set_at) VALUES (?, 'head', 'item', ?, ?)",
    id,
    weapon.id,
    NOW,
  );
  run(
    "INSERT INTO character_customization (character_id, customization_json, updated_at) VALUES (?, '{}', ?)",
    id,
    NOW,
  );
  const before = loadCharacterOrThrow(id);
  const wardrobe = all('SELECT * FROM wardrobe_override WHERE character_id = ?', id);
  const customization = all('SELECT * FROM character_customization WHERE character_id = ?', id);

  const result = applyLoadout(id, loadout.id);
  assert.equal(result.skipped.length, 0);
  assert.equal(result.applied.filter((entry) => entry.name).length, 2);
  assert.equal(result.applied.filter((entry) => entry.name === null).length, 7);
  const after = loadCharacterOrThrow(id);
  assert.equal(after.gold, before.gold);
  assert.equal(after.xp, before.xp);
  assert.equal(after.level, before.level);
  assert.deepEqual(all('SELECT * FROM wardrobe_override WHERE character_id = ?', id), wardrobe);
  assert.deepEqual(all('SELECT * FROM character_customization WHERE character_id = ?', id), customization);
});
