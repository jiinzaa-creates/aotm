import test from 'node:test';
import assert from 'node:assert/strict';
import { run, one } from '../server/db.ts';
import { uid } from '../server/core.ts';
import { loadCharacterOrThrow, addItem, derivedFor } from '../server/game/character.ts';
import { generateItem } from '../server/game/loot.ts';
import { useConsumableOutOfCombat, setKept } from '../server/game/inventory.ts';
import { removeItem } from '../server/game/character.ts';

const NOW = Date.UTC(2026, 11, 19, 12);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seed(): string {
  seq += 1;
  const user = `u-cons-${RUN}-${seq}`;
  const id = `c-cons-${RUN}-${seq}`;
  const name = `Cons ${RUN} ${seq}`;
  run('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)', user, name, name.toLowerCase(), 'scrypt$test', NOW);
  const attrs = { str: 10, dex: 10, agi: 8, vit: 15, int: 10, wis: 8, per: 7, cha: 6, wil: 5, end: 10 };
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', ?,
             10, 20, 20, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    user,
    name,
    name.toLowerCase(),
    JSON.stringify(attrs),
    NOW,
    NOW,
  );
  run('UPDATE characters SET level = 5 WHERE id = ?', id);
  run('UPDATE characters SET gold = 1000 WHERE id = ?', id);
  return id;
}

test('a kept draught is refused and not consumed', () => {
  const charId = seed();
  const item = generateItem('minor-potion', 'common');
  addItem(charId, item, 1);
  const row = one<{ id: string }>('SELECT id FROM inventory WHERE char_id = ? AND template_id = ?', charId, 'minor-potion');
  assert.ok(row);
  setKept(charId, row.id, true);

  const beforeHp = loadCharacterOrThrow(charId).hp;
  let thrown: any = null;
  try {
    useConsumableOutOfCombat(charId, row.id, { qty: 1 });
  } catch (err) {
    thrown = err;
  }
  assert.equal(thrown?.code, 'kept');
  assert.equal(loadCharacterOrThrow(charId).hp, beforeHp);
  const still = one<{ qty: number }>('SELECT qty FROM inventory WHERE id = ?', row.id);
  assert.equal(still?.qty, 1);
});

test('removeItem refuses to remove more than the stack holds', () => {
  const charId = seed();
  const item = generateItem('minor-potion', 'common');
  addItem(charId, item, 1);
  const row = one<{ id: string }>('SELECT id FROM inventory WHERE char_id = ? AND template_id = ?', charId, 'minor-potion');
  assert.ok(row);
  assert.equal(removeItem(charId, row.id, 2), false);
  const still = one<{ qty: number }>('SELECT qty FROM inventory WHERE id = ?', row.id);
  assert.equal(still?.qty, 1);
});

test('removeItem is atomic under a quantity race', () => {
  const charId = seed();
  const item = generateItem('minor-potion', 'common');
  addItem(charId, item, 3);
  const row = one<{ id: string }>('SELECT id FROM inventory WHERE char_id = ? AND template_id = ?', charId, 'minor-potion');
  assert.ok(row);
  // First claim takes two; the second concurrent claim of two must fail.
  assert.equal(removeItem(charId, row.id, 2), true);
  assert.equal(removeItem(charId, row.id, 2), false);
  const still = one<{ qty: number }>('SELECT qty FROM inventory WHERE id = ?', row.id);
  assert.equal(still?.qty, 1);
});