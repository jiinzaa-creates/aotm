/**
 * Loot-rule tests at the service layer.
 *
 * A kill cannot be made to drop a specific item, so the rules a kill cannot
 * exercise deterministically — leader takes all, round-robin rotation, and the
 * five-minute window — are driven directly against a real migrated database.
 * The HTTP suite covers the same service through its endpoints for the
 * need/greed votes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Character, ItemInstance } from '../server/core.ts';

const workDir = mkdtempSync(join(tmpdir(), 'aotm-loot-'));
process.env.NODE_ENV = 'test';
process.env.MULTIVERSE_DB = join(workDir, 'loot.db');

const { one, run, closeDb } = await import('../server/db.ts');
const { LOOT_ROLL_TTL_MS, enqueueRolls, settleOverdueRolls, voteOnRoll } = await import('../server/game/lootroll.ts');

const NOW = Date.now();

function seedCharacter(id: string, name: string): void {
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    `u-${id}`,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'vaelin', 'verdant-frontier', 'street-orphan', 'balance', '{}',
             100, 100, 100, 'verdant-frontier', 'hedgegate', 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    `u-${id}`,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
}

function seedParty(id: string, leader: string, members: string[], lootRule = 'need_greed'): void {
  run(
    `INSERT INTO parties (id, leader_char_id, world_id, location_id, max_size, loot_rule, status, created_at, updated_at)
     VALUES (?, ?, 'verdant-frontier', 'hedgegate', 4, ?, 'open', ?, ?)`,
    id,
    leader,
    lootRule,
    NOW,
    NOW,
  );
  members.forEach((charId, index) => {
    run('INSERT INTO party_members (party_id, char_id, ready, joined_at) VALUES (?, ?, 0, ?)', id, charId, NOW + index);
  });
}

function item(name: string): ItemInstance {
  return {
    id: `item-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.round(Math.random() * 1e9)}`,
    templateId: `fixture-${name.toLowerCase().replace(/\s+/g, '-')}`,
    name,
    slot: 'weapon',
    kind: 'weapon',
    rarity: 'rare',
    tier: 1,
    power: 12,
    defense: 0,
    upgrade: 0,
    affixes: [],
    element: 'physical',
    minLevel: 1,
    icon: 'blade',
    desc: 'fixture',
  } as ItemInstance;
}

function inventoryRows(charId: string, name: string): number {
  return Number(
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM inventory WHERE char_id = ? AND json_extract(item_json, '$.name') = ?",
      charId,
      name,
    )!.n,
  );
}

function roll(id: string): { status: string; winner: string | null; rule: string } {
  const row = one<{ status: string; winner: string | null; rule: string }>(
    'SELECT status, winner_char_id AS winner, rule FROM loot_rolls WHERE id = ?',
    id,
  )!;
  // node:sqlite rows have a null prototype; return a plain object for deepEqual.
  return { status: row.status, winner: row.winner, rule: row.rule };
}

const asChar = (id: string) => ({ id }) as Character;

test('party loot rules are decided by the server', async (t) => {
  t.after(() => {
    closeDb();
    rmSync(workDir, { recursive: true, force: true });
  });

  seedCharacter('c-a', 'Alpha');
  seedCharacter('c-b', 'Bravo');
  seedCharacter('c-c', 'Charlie');
  seedCharacter('c-d', 'Delta');
  // One party holds all three; the outsider is a fourth character with none.
  seedParty('p-one', 'c-a', ['c-a', 'c-b', 'c-c']);

  await t.test('leader takes every drop, wherever the leader stands', () => {
    const blade = item('Leader Blade');
    const [view] = enqueueRolls('p-one', null, 'leader', [blade], ['c-a', 'c-b'], 'c-a');
    assert.ok(view, 'the roll is reported back');
    assert.deepEqual(roll(view.id), { status: 'awarded', winner: 'c-a', rule: 'leader' });
    assert.equal(inventoryRows('c-a', 'Leader Blade'), 1);
    assert.equal(inventoryRows('c-b', 'Leader Blade'), 0);
  });

  await t.test('round robin rotates through the roster across kills', () => {
    const first = enqueueRolls('p-one', null, 'round_robin', [item('Turn One')], ['c-a', 'c-b', 'c-c'], 'c-a');
    const second = enqueueRolls('p-one', null, 'round_robin', [item('Turn Two')], ['c-a', 'c-b', 'c-c'], 'c-a');
    const third = enqueueRolls('p-one', null, 'round_robin', [item('Turn Three')], ['c-a', 'c-b', 'c-c'], 'c-a');
    assert.equal(roll(first[0]!.id).winner, 'c-a');
    assert.equal(roll(second[0]!.id).winner, 'c-b');
    assert.equal(roll(third[0]!.id).winner, 'c-c');
    assert.equal(inventoryRows('c-c', 'Turn Three'), 1);
  });

  await t.test('need greed waits for the roster and a need beats a greed', () => {
    const [view] = enqueueRolls('p-one', null, 'need_greed', [item('Contested Blade')], ['c-a', 'c-b'], 'c-a');
    assert.equal(roll(view!.id).status, 'open', 'a drop is not handed out before the roll resolves');
    assert.equal(inventoryRows('c-a', 'Contested Blade'), 0, 'nothing reaches an inventory while the roll is open');

    const first = voteOnRoll(asChar('c-a'), view!.id, 'greed');
    assert.equal(first.loot.length, 1, 'one vote is not enough');
    const second = voteOnRoll(asChar('c-b'), view!.id, 'need');
    assert.equal(second.loot.length, 0);
    assert.deepEqual(roll(view!.id), { status: 'awarded', winner: 'c-b', rule: 'need_greed' });
    assert.equal(inventoryRows('c-b', 'Contested Blade'), 1);
  });

  await t.test('an outsider cannot vote, and a missing roll answers the same', () => {
    const [view] = enqueueRolls('p-one', null, 'need_greed', [item('Private Blade')], ['c-a', 'c-b'], 'c-a');
    for (const [rollId, label] of [
      [view!.id, 'another party'],
      ['00000000-0000-0000-0000-000000000000', 'a missing roll'],
    ] as const) {
      assert.throws(
        () => voteOnRoll(asChar('c-d'), rollId, 'need'),
        (err: any) => err?.status === 404 && err?.code === 'no_roll',
        `${label} answers 404 no_roll`,
      );
    }
  });

  await t.test('silence settles as a pass once the window closes', () => {
    const [view] = enqueueRolls('p-one', null, 'need_greed', [item('Forgotten Blade')], ['c-a', 'c-b'], 'c-a');
    voteOnRoll(asChar('c-a'), view!.id, 'need');
    run('UPDATE loot_rolls SET created_at = ? WHERE id = ?', Date.now() - LOOT_ROLL_TTL_MS - 1, view!.id);
    assert.equal(settleOverdueRolls(), 1);
    assert.deepEqual(roll(view!.id), { status: 'awarded', winner: 'c-a', rule: 'need_greed' });

    const [abandoned] = enqueueRolls('p-one', null, 'need_greed', [item('Abandoned Blade')], ['c-a', 'c-b'], 'c-a');
    run('UPDATE loot_rolls SET created_at = ? WHERE id = ?', Date.now() - LOOT_ROLL_TTL_MS - 1, abandoned!.id);
    assert.equal(settleOverdueRolls(), 1);
    assert.equal(roll(abandoned!.id).status, 'unclaimed', 'a roll nobody wanted is not awarded to anyone');
  });
});
