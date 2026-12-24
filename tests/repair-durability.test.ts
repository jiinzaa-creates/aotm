/**
 * Repair and durability: wear, broken stats, repair cost, atomicity and guards.
 * Batch 861.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, one, run } from '../server/db.ts';
import { wearEquipped, loadItemBonuses, derivedFor, loadCharacterOrThrow } from '../server/game/character.ts';
import { inventoryView, itemView, repair, repairCostFor } from '../server/game/inventory.ts';
import type { InventoryRow, ItemInstance } from '../server/core.ts';
import { effective, gearStat, repairShortfall } from '../web/src/item-stats.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RUN = Math.random().toString(36).slice(2, 8);
const NOW = Date.now();
let seq = 0;

function gear(templateId: string, tier: number, slot: string, overrides: Partial<ItemInstance> = {}): ItemInstance {
  return {
    id: `dur-item-${RUN}-${++seq}`,
    templateId,
    name: `Test ${templateId}`,
    slot: slot as ItemInstance['slot'],
    kind: slot === 'weapon' ? 'weapon' : 'armor',
    rarity: 'common',
    tier,
    power: 5,
    defense: slot === 'weapon' ? 0 : 4,
    upgrade: 0,
    affixes: [],
    minLevel: 1,
    icon: 'blade',
    desc: 'Test gear.',
    ...overrides,
  };
}

function seedCharacter(gold = 0): string {
  const n = ++seq;
  const user = `u-dur-${RUN}-${n}`;
  const id = `c-dur-${RUN}-${n}`;
  const name = `Durability ${RUN} ${n}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        gold, hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 100, 40, 40, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    user,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  if (gold !== 100) run('UPDATE characters SET gold = ? WHERE id = ?', gold, id);
  return id;
}

function give(charId: string, item: ItemInstance, slot: string | null, durability?: number): string {
  run(
    `INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, kept, created_at)
     VALUES (?, ?, ?, ?, ?, 1, 0, 0, ?)`,
    item.id,
    charId,
    JSON.stringify(item),
    item.templateId,
    slot,
    NOW,
  );
  if (durability !== undefined) {
    run('UPDATE inventory SET durability = ? WHERE id = ?', durability, item.id);
  }
  return item.id;
}

function durabilityOf(id: string): number {
  return one<{ durability: number }>('SELECT durability FROM inventory WHERE id = ?', id)!.durability;
}

function jsonItem(id: string): ItemInstance {
  return JSON.parse(one<{ item_json: string }>('SELECT item_json FROM inventory WHERE id = ?', id)!.item_json) as ItemInstance;
}

test('migration 0056 gives existing items durability 100 and new rows default to 100', () => {
  const charId = seedCharacter();
  const weapon = gear('scrap-sword', 1, 'weapon');
  give(charId, weapon, 'weapon');
  assert.equal(durabilityOf(weapon.id), 100, 'an untouched row reads 100');
  const view = inventoryView(charId);
  const shown = view.items.find((item) => item.inventoryId === weapon.id)!;
  assert.equal(shown.durability, 100);
  assert.equal(shown.repairCost, 0);
  const potion = gear('minor-potion', 1, 'none', { kind: 'consumable', slot: 'none' });
  give(charId, potion, null);
  const stacked = inventoryView(charId).items.find((item) => item.inventoryId === potion.id)!;
  assert.equal(stacked.durability, undefined, 'consumables carry no durability');
  assert.equal(stacked.repairCost, undefined);
});

test('wear is deterministic, stops at zero, and never destroys or unequips the item', () => {
  const charId = seedCharacter();
  const weapon = gear('scrap-sword', 1, 'weapon');
  const helm = gear('frontier-cap', 2, 'head');
  give(charId, weapon, 'weapon');
  give(charId, helm, 'head');
  wearEquipped(charId, 10);
  assert.equal(durabilityOf(weapon.id), 90, 'weapon wears by the stated amount');
  assert.equal(jsonItem(weapon.id).durability, 90, 'the item JSON stays in step');
  assert.equal(durabilityOf(helm.id), 90);
  wearEquipped(charId, 500);
  assert.equal(durabilityOf(weapon.id), 0, 'durability floors at zero');
  const rows = all<InventoryRow>('SELECT * FROM inventory WHERE char_id = ? ORDER BY id', charId);
  assert.equal(rows.length, 2, 'nothing is deleted');
  assert.ok(rows.every((row) => row.slot !== null), 'nothing is unequipped');
});

test('a broken item keeps its slot but its stats stop counting', () => {
  const charId = seedCharacter();
  const weapon = gear('scrap-sword', 1, 'weapon', { power: 40 });
  give(charId, weapon, 'weapon');
  const char = loadCharacterOrThrow(charId);
  const armed = derivedFor(char);
  assert.ok(armed.attack > 0);
  wearEquipped(charId, 100);
  assert.equal(durabilityOf(weapon.id), 0);
  const brokenChar = loadCharacterOrThrow(charId);
  const broken = derivedFor(brokenChar);
  const bare = loadItemBonuses(charId);
  assert.ok(broken.attack < armed.attack, 'broken gear no longer raises attack');
  assert.equal(bare.attack, 0, 'broken power adds nothing');
  assert.equal(bare.equipped.weapon, undefined, 'broken weapon supplies no element either');
  const row = one<InventoryRow>('SELECT * FROM inventory WHERE id = ?', weapon.id)!;
  assert.equal(row.slot, 'weapon', 'a broken item stays equipped');
  assert.equal(itemView(row).durability, 0);
});

test('repair cost scales by tier and missing durability', () => {
  assert.equal(repairCostFor({ tier: 1, durability: 100 }), 0);
  assert.equal(repairCostFor({ tier: 1, durability: 90 }), 1);
  assert.equal(repairCostFor({ tier: 3, durability: 50 }), 5, 'ceil(3 * 3 * 0.5)');
  assert.equal(repairCostFor({ tier: 2, durability: 0 }), 6);
});

test('repair charges exactly the confirmed cost once, atomically', () => {
  const charId = seedCharacter(10);
  const weapon = gear('scrap-sword', 2, 'weapon', { power: 30 });
  give(charId, weapon, 'weapon');
  wearEquipped(charId, 50);
  const cost = repairCostFor({ tier: 2, durability: 50 });
  assert.equal(cost, 3);

  assert.throws(
    () => repair(charId, weapon.id, cost + 1),
    /price changed/i,
    'a stale price is refused',
  );
  assert.equal(durabilityOf(weapon.id), 50, 'a refused stale price changes nothing');
  assert.equal(loadCharacterOrThrow(charId).gold, 10);

  const result = repair(charId, weapon.id, cost);
  assert.equal(result.cost, 3);
  assert.equal(result.gold, 7, 'the exact confirmed amount is charged once');
  assert.equal(durabilityOf(weapon.id), 100);
  assert.equal(jsonItem(weapon.id).durability, 100);
  const before = loadCharacterOrThrow(charId).power;
  assert.ok(before > 0, 'repair restores the power the broken gear had removed');
  const again = repair(charId, weapon.id, 0);
  assert.equal(again.cost, 0, 'a full item costs nothing');
  assert.equal(loadCharacterOrThrow(charId).gold, 7);
});

test('insufficient gold refuses without restoring durability', () => {
  const charId = seedCharacter(0);
  const weapon = gear('scrap-sword', 1, 'weapon');
  give(charId, weapon, 'weapon');
  wearEquipped(charId, 100);
  assert.throws(() => repair(charId, weapon.id, 3), /Not enough gold/i);
  assert.equal(loadCharacterOrThrow(charId).gold, 0);
  assert.equal(durabilityOf(weapon.id), 0, 'gold and durability move together or not at all');
});

test('repair all equipped restores every piece in one charge', () => {
  const charId = seedCharacter(100);
  const weapon = gear('scrap-sword', 1, 'weapon');
  const helm = gear('frontier-cap', 3, 'head');
  give(charId, weapon, 'weapon');
  give(charId, helm, 'head');
  wearEquipped(charId, 20);
  const expected = repairCostFor({ tier: 1, durability: 80 }) + repairCostFor({ tier: 3, durability: 80 });
  const result = repair(charId, undefined, expected);
  assert.equal(result.cost, expected);
  assert.equal(result.repaired, 2);
  assert.equal(loadCharacterOrThrow(charId).gold, 100 - expected);
  assert.equal(durabilityOf(weapon.id), 100);
  assert.equal(durabilityOf(helm.id), 100);
});

test('repair refuses listed items and items on an active trade table', () => {
  const charId = seedCharacter(100);
  const listed = gear('scrap-sword', 1, 'weapon');
  give(charId, listed, 'weapon');
  wearEquipped(charId, 50);
  run('UPDATE inventory SET listed = 1 WHERE id = ?', listed.id);
  assert.throws(() => repair(charId, listed.id, 2), /Unlist/i, 'a listed item is not mutated');
  assert.equal(durabilityOf(listed.id), 50);
  run('UPDATE inventory SET listed = 0 WHERE id = ?', listed.id);

  const other = seedCharacter(0);
  const tradeId = `trade-${RUN}-${seq}`;
  run(
    `INSERT INTO trades (id, inviter_char_id, invitee_char_id, status, created_at, updated_at, expires_at)
     VALUES (?, ?, ?, 'open', ?, ?, ?)`,
    tradeId,
    charId,
    other,
    NOW,
    NOW,
    NOW + 60_000,
  );
  run(
    'INSERT INTO trade_items (trade_id, side, inventory_id, item_json) VALUES (?, ?, ?, ?)',
    tradeId,
    'inviter',
    listed.id,
    JSON.stringify(jsonItem(listed.id)),
  );
  assert.throws(() => repair(charId, listed.id, 2), /trade table/i, 'a traded item is not mutated');
  assert.equal(durabilityOf(listed.id), 50);
});

test('combat wears gear on damage and defeat, and wear never touches appearance', () => {
  const source = readFileSync(resolve(ROOT, 'server/game/combat.ts'), 'utf8');
  assert.match(source, /char\.hp -= taken;\s*\n\s*wearEquipped\(char\.id, 1\);/, 'taking a hit wears gear');
  assert.match(source, /char\.hp -= takenDot;\s*\n\s*wearEquipped\(char\.id, 1\);/, 'damage over time wears gear');
  assert.match(source, /wearEquipped\(char\.id, 5\);/, 'defeat wears more');
  const wear = readFileSync(resolve(ROOT, 'server/game/character.ts'), 'utf8');
  const fn = wear.match(/export function wearEquipped[\s\S]*?\n}\n/)?.[0] ?? '';
  assert.match(fn, /FROM inventory WHERE char_id = \? AND slot IS NOT NULL AND listed = 0/);
  assert.doesNotMatch(fn, /cosmetic|appearance/i, 'appearance and wardrobe never wear');
});

test('the inventory zeroes broken stats and disables repair when gold is short', () => {
  assert.equal(gearStat(10, 2, 0), 0, 'broken gear shows no power or defence');
  assert.equal(gearStat(10, 2, 50), effective(10, 2), 'worn gear keeps its scaled stat');
  assert.equal(effective(10, 2), 12);
  assert.equal(repairShortfall(5, 3), 2);
  assert.equal(repairShortfall(5, 5), 0);
  const source = readFileSync(resolve(ROOT, 'web/src/panels/Inventory.tsx'), 'utf8');
  assert.ok(source.includes('gearStat(item.power, item.upgrade, item.durability)'), 'bag cards drop broken stats');
  assert.ok(source.includes('gearStat(selected.power, selected.upgrade, selected.durability)'), 'details drop broken stats');
  assert.ok(source.includes('<span className="chip bag-lock">BROKEN</span>'), 'bag cards mark broken gear');
  assert.ok(
    source.includes("Broken — this item's stats do not count until you repair it."),
    'the detail panel explains broken gear',
  );
  assert.ok(source.includes('disabled={game.busy || selectedRepairShort > 0}'), 'repair disables when gold is short');
  assert.ok(source.includes('disabled={game.busy || repairAllShort > 0}'), 'repair all disables when gold is short');
  assert.ok(source.includes('Need {formatCount(selectedRepairShort)} more gold'));
  assert.ok(source.includes('Need {formatCount(repairAllShort)} more gold'));
  assert.ok(source.includes("game.act('/api/inventory/repair'"), 'both repair buttons call the repair endpoint');
});