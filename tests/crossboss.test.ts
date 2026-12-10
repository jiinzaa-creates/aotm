/**
 * Cross-server bosses: one shared pool reachable from several worlds.
 *
 * Every test runs on the throwaway database from `scripts/test.mjs`. The rules
 * under test are the shared instance (same row at every door), the world board
 * (damage credited to the world that first struck), the global payout and the
 * shared respawn timer.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { one, run } from '../server/db.ts';
import { CROSS_BOSSES, CROSS_BOSS_AT_LOCATION } from '../server/content/crossboss.ts';
import { validateContent } from '../server/content/index.ts';
import {
  crossBossAtLocation,
  crossBossBoard,
  crossBossView,
  crossBossViews,
  ensureCrossBoss,
} from '../server/game/crossboss.ts';
import {
  bossStateFor,
  finishWorldBoss,
  recordContribution,
  settleWorldBoss,
  worldBossAtLocation,
  type WorldBossRow,
} from '../server/game/worldboss.ts';
import { startWorldBossFight } from '../server/game/combat.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { HttpError } from '../server/errors.ts';

const NOW = Date.UTC(2026, 0, 10, 12);
let seq = 0;

function seedCharacter(worldId: string, locationId: string): { charId: string; name: string } {
  seq += 1;
  const userId = `u-cross-${seq}`;
  const charId = `c-cross-${seq}`;
  const name = `Cross Tester ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'street-orphan', 'neutral', '{}',
             100, 100, 100, ?, ?, 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    worldId,
    locationId,
    NOW,
    NOW,
  );
  return { charId, name };
}

function resetBoss(id: string): void {
  run('DELETE FROM boss_damage WHERE boss_instance = ?', id);
  run('DELETE FROM world_bosses WHERE id = ?', id);
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof HttpError) return err.code;
    throw err;
  }
  return 'no_error';
}

test('the cross-boss catalog is valid and every door is unique', () => {
  assert.deepEqual(validateContent(), []);
  assert.equal(CROSS_BOSSES.length, 3);
  const doors = new Set<string>();
  let total = 0;
  for (const boss of CROSS_BOSSES) {
    assert.ok(boss.rendezvous.length >= 2, `${boss.id} has at least two doors`);
    assert.ok(new Set(boss.rendezvous.map((door) => door.worldId)).size >= 2, `${boss.id} spans worlds`);
    for (const door of boss.rendezvous) {
      assert.equal(CROSS_BOSS_AT_LOCATION.get(door.locationId)?.id, boss.id);
      assert.equal(doors.has(door.locationId), false, `${door.locationId} is one door only`);
      doors.add(door.locationId);
      total += 1;
    }
  }
  assert.equal(total, 9);
});

test('the same instance answers at every rendezvous', () => {
  const boss = CROSS_BOSSES[1]!;
  resetBoss(boss.id);
  const doors = boss.rendezvous.map((door) => worldBossAtLocation(door.locationId));
  for (const found of doors) {
    assert.ok(found);
    assert.equal(found!.row.id, boss.id, 'one row for the whole boss');
    assert.equal(found!.row.hp, boss.maxHp);
    assert.equal(found!.row.max_hp, boss.maxHp);
    assert.equal(found!.cross, true, 'the instance is marked as cross-server');
  }
  assert.equal(new Set(doors.map((found) => found!.row.id)).size, 1);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM world_bosses WHERE id = ?', boss.id)?.n,
    1,
    'one row is created, not one per door',
  );
});

test('damage from several worlds lowers one pool and stays on the board', () => {
  const boss = CROSS_BOSSES[0]!;
  resetBoss(boss.id);
  ensureCrossBoss(boss);
  const west = seedCharacter('ashen-crown', 'broken-keep');
  const east = seedCharacter('aegis-metro', 'subway-depths');

  const first = recordContribution(boss.id, west.charId, 1200, 'ashen-crown');
  assert.equal(first.worldHp, boss.maxHp - 1200);
  const second = recordContribution(boss.id, east.charId, 800, 'aegis-metro');
  assert.equal(second.worldHp, boss.maxHp - 2000, 'both blows hit the same pool');
  assert.equal(second.totalDamage, 2000);

  const board = crossBossBoard(boss.id);
  assert.equal(board.totalDamage, 2000);
  assert.equal(board.contributors, 2);
  assert.deepEqual(
    board.worlds.map((entry) => [entry.worldId, entry.damage, entry.share]),
    [
      ['ashen-crown', 1200, 0.6],
      ['aegis-metro', 800, 0.4],
    ],
  );

  // A trip to another door cannot move damage the first world earned.
  recordContribution(boss.id, west.charId, 300, 'aegis-metro');
  const afterTravel = crossBossBoard(boss.id);
  assert.deepEqual(
    afterTravel.worlds.map((entry) => [entry.worldId, entry.damage]),
    [
      ['ashen-crown', 1500],
      ['aegis-metro', 800],
    ],
  );

  const view = crossBossView(loadCharacterOrThrow(west.charId), boss);
  assert.equal(view.mine, 1500);
  assert.equal(view.totalDamage, 2300);
  assert.equal(view.top[0]?.name, west.name);
  assert.equal(view.top[0]?.worldName, 'Ashen Crown');
  assert.equal(view.rendezvous.find((door) => door.here)?.locationId, 'broken-keep');
  assert.equal(crossBossViews(loadCharacterOrThrow(west.charId)).bosses.length, 3);

  const state = bossStateFor(one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', boss.id)!);
  assert.equal(state.kind, 'cross');
  assert.equal(state.worlds.length, 2);
  assert.equal(state.contributors, 2);
});

test('a character can join from every world, but not elsewhere', () => {
  const boss = CROSS_BOSSES[1]!;
  resetBoss(boss.id);
  const west = seedCharacter('ninefold-peaks', 'thunder-basin');
  const east = seedCharacter('lantern-court', 'silent-market');
  const elsewhere = seedCharacter('crossroads', 'nexus-plaza');

  const first = startWorldBossFight(west.charId);
  assert.equal(first.state.kind, 'worldboss');
  assert.equal(first.state.worldBossId, boss.id);
  assert.equal(first.state.enemy.hp, boss.maxHp);
  assert.equal(first.boss.id, boss.id);
  assert.equal(first.boss.kind, 'cross');

  const second = startWorldBossFight(east.charId);
  assert.equal(second.state.worldBossId, boss.id, 'the same instance, another world');
  assert.equal(
    codeOf(() => startWorldBossFight(elsewhere.charId)),
    'no_world_boss',
  );
});

test('a kill pays every world, stops the boss and resets on the timer', () => {
  const boss = CROSS_BOSSES[0]!;
  resetBoss(boss.id);
  ensureCrossBoss(boss);
  const west = seedCharacter('ashen-crown', 'broken-keep');
  const east = seedCharacter('aegis-metro', 'subway-depths');
  // Damage is capped by the pool, so the two blows must fit inside it: the first
  // lands in the middle reward step, the second in the top step.
  recordContribution(boss.id, west.charId, 2_000, 'ashen-crown');
  recordContribution(boss.id, east.charId, 7_000, 'aegis-metro');

  const row = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', boss.id)!;
  finishWorldBoss(row);
  const defeated = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', boss.id)!;
  assert.equal(defeated.status, 'defeated');
  assert.ok(defeated.respawn_at > Date.now());
  assert.equal(worldBossAtLocation(boss.rendezvous[0]!.locationId), null, 'a dead boss cannot be joined');

  const settled = settleWorldBoss(defeated);
  assert.equal(settled.payouts.length, 2, 'both worlds are paid');
  const paidWest = settled.payouts.find((payout) => payout.charId === west.charId);
  const paidEast = settled.payouts.find((payout) => payout.charId === east.charId);
  assert.ok(paidWest && paidWest.payout.xp > 0 && paidWest.payout.gold > 0);
  assert.ok(paidEast && paidEast.payout.gold > paidWest!.payout.gold, 'the higher tier pays more');
  assert.equal(loadCharacterOrThrow(west.charId).gold, paidWest!.payout.gold);
  assert.equal(loadCharacterOrThrow(east.charId).gold, paidEast!.payout.gold);

  const revived = ensureCrossBoss(boss, defeated.respawn_at + 1);
  assert.equal(revived.status, 'alive');
  assert.equal(revived.hp, boss.maxHp);
  assert.equal(revived.respawn_at, 0);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM boss_damage WHERE boss_instance = ?', boss.id)?.n,
    0,
    'the new spawn starts with a clean board',
  );
  assert.equal(crossBossBoard(boss.id).totalDamage, 0);
});

test('a world boss is unchanged and keeps its own door', () => {
  const found = worldBossAtLocation('peak-nine-echoes');
  assert.ok(found);
  assert.equal(found!.cross, false);
  assert.equal(found!.row.id, 'wb-abbot');
  assert.equal(bossStateFor(found!.row).kind, 'world');
  assert.deepEqual(bossStateFor(found!.row).worlds, []);
  assert.equal(crossBossAtLocation('peak-nine-echoes'), null);
});
