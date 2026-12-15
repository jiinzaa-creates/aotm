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
  crossBossWorldNames,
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
import { performAction, startWorldBossFight } from '../server/game/combat.ts';
import { ensureFactionWars } from '../server/game/factionwar.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { blockPlayer, unblockPlayer } from '../server/game/blocks.ts';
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

test('a blocked contributor is absent from the killer war contribution line', () => {
  const boss = CROSS_BOSSES[0]!;
  const door = boss.rendezvous[0]!;
  resetBoss(boss.id);
  ensureCrossBoss(boss);
  const killer = seedCharacter(door.worldId, door.locationId);
  const blocked = seedCharacter('ashen-crown', 'broken-keep');
  run(
    "UPDATE characters SET faction = ?, level = 100, attr_json = ? WHERE id IN (?, ?)",
    'wardens-of-the-hedge',
    JSON.stringify({ str: 10000, dex: 10000, vit: 10000 }),
    killer.charId,
    blocked.charId,
  );
  ensureFactionWars();
  run(
    "UPDATE faction_wars SET status = 'active', starts_at = ?, ends_at = ?, settled_at = NULL WHERE world_id = ?",
    Date.now() - 60_000,
    Date.now() + 600_000,
    door.worldId,
  );
  blockPlayer(killer.charId, blocked.name);
  recordContribution(boss.id, blocked.charId, 100, 'ashen-crown');
  run('UPDATE world_bosses SET hp = 1 WHERE id = ?', boss.id);
  startWorldBossFight(killer.charId);
  const result = performAction(killer.charId, { action: 'attack' });
  assert.equal(result.outcome, 'victory');
  const line = result.view.logs.find((entry) => entry.startsWith('[WAR]')) ?? '';
  assert.ok(line.includes(killer.name), 'the killer is still named for their own contribution');
  assert.equal(line.includes(blocked.name), false, 'a blocked contributor is absent, not a placeholder');
  unblockPlayer(killer.charId, blocked.name);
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


function assertTotalsAgree(
  label: string,
  totalDamage: number,
  board: {
    contributors: number;
    topTotal: number;
    topPageSize: number;
    worlds: { damage: number; share: number; contributors: number }[];
    top: { damage: number }[];
  },
): void {
  assert.equal(board.contributors, board.topTotal, `${label}: contributor count matches board total`);
  const worldDamage = board.worlds.reduce((sum, world) => sum + world.damage, 0);
  const worldContributors = board.worlds.reduce((sum, world) => sum + world.contributors, 0);
  const worldShares = board.worlds.reduce((sum, world) => sum + world.share, 0);
  assert.equal(worldDamage, totalDamage, `${label}: world damage sums to total damage`);
  assert.equal(worldContributors, board.contributors, `${label}: world contributor counts sum to the board count`);
  if (totalDamage > 0) {
    assert.ok(Math.abs(worldShares - 1) < 1e-9, `${label}: world shares sum to one`);
    for (const world of board.worlds) {
      assert.ok(
        Math.abs(world.share - world.damage / totalDamage) < 1e-9,
        `${label}: each world share matches its damage`,
      );
    }
  } else {
    assert.equal(worldShares, 0, `${label}: no damage means no shares`);
  }
  if (board.topTotal <= board.topPageSize) {
    assert.equal(
      board.top.reduce((sum, row) => sum + row.damage, 0),
      totalDamage,
      `${label}: the visible page accounts for the whole total`,
    );
  }
}

test('a block keeps a refused fighter out of every total beside a cross boss board', () => {
  const boss = CROSS_BOSSES[0]!;
  resetBoss(boss.id);
  ensureCrossBoss(boss);
  const west = seedCharacter('ashen-crown', 'broken-keep');
  const east = seedCharacter('aegis-metro', 'subway-depths');
  const third = seedCharacter('verdant-frontier', 'hedgegate');

  recordContribution(boss.id, west.charId, 1200, 'ashen-crown');
  recordContribution(boss.id, east.charId, 800, 'aegis-metro');
  const row = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', boss.id)!;
  const hpAfterBoth = boss.maxHp - 2000;
  assert.equal(row.hp, hpAfterBoth, 'the shared pool took both blows');

  const fullBoard = crossBossBoard(boss.id);
  const fullState = bossStateFor(row);
  const fullWest = crossBossView(loadCharacterOrThrow(west.charId), boss);
  const fullEast = crossBossView(loadCharacterOrThrow(east.charId), boss);
  const fullThird = crossBossView(loadCharacterOrThrow(third.charId), boss);
  const fullWestState = bossStateFor(row, west.charId);
  const fullEastState = bossStateFor(row, east.charId);
  const fullThirdState = bossStateFor(row, third.charId);
  const fullWorldNames = crossBossWorldNames(boss.id);
  assert.equal(fullBoard.totalDamage, 2000);
  assert.equal(fullBoard.contributors, 2);
  assert.equal(fullWorldNames.length, 2);
  assertTotalsAgree('full west view', fullWest.totalDamage, fullWest);
  assertTotalsAgree('full state', 2000, fullState);

  // West blocks East. The pair is blocked in both directions.
  blockPlayer(west.charId, east.name);

  const blockedWest = crossBossView(loadCharacterOrThrow(west.charId), boss);
  const blockedEast = crossBossView(loadCharacterOrThrow(east.charId), boss);
  const blockedThird = crossBossView(loadCharacterOrThrow(third.charId), boss);
  const blockedWestState = bossStateFor(row, west.charId);
  const blockedEastState = bossStateFor(row, east.charId);
  const blockedThirdState = bossStateFor(row, third.charId);

  // West sees only their own row, damage and world, with no hidden remainder.
  assert.equal(blockedWest.mine, 1200);
  assert.equal(blockedWest.totalDamage, 1200);
  assert.equal(blockedWest.contributors, 1);
  assert.equal(blockedWest.topTotal, 1);
  assert.equal(blockedWest.top.length, 1);
  assert.equal(blockedWest.top[0]!.name, west.name);
  assert.deepEqual(blockedWest.standing, fullWest.standing, 'the blocker keeps their own place and damage');
  assert.equal(blockedWest.totalDamage - blockedWest.mine, 0, 'no hidden remainder in a two-fighter fight');
  assert.deepEqual(
    blockedWest.worlds.map((world) => [world.worldId, world.damage, world.contributors]),
    [['ashen-crown', 1200, 1]],
  );
  assert.equal(blockedWest.worlds[0]!.share, 1);
  assert.equal(blockedWest.top.some((entry) => entry.name === east.name), false);
  assert.equal(blockedWest.worlds.some((world) => world.worldId === 'aegis-metro'), false);
  assert.equal(blockedWest.hp, hpAfterBoth, 'the shared health bar keeps the truth');
  assert.equal(blockedWest.status, fullWest.status);
  assert.equal(blockedWest.respawnAt, fullWest.respawnAt);
  assertTotalsAgree('west blocked view', blockedWest.totalDamage, blockedWest);
  assert.equal(blockedWestState.contributors, 1);
  assert.equal(blockedWestState.topTotal, 1);
  assert.deepEqual(blockedWestState.worlds, blockedWest.worlds);
  assert.deepEqual(blockedWestState.standing, blockedWest.standing);
  assert.equal(blockedWestState.hp, hpAfterBoth);
  assertTotalsAgree('west blocked state', 1200, blockedWestState);

  // East sees only their own row, damage and world, with no hidden remainder.
  assert.equal(blockedEast.mine, 800);
  assert.equal(blockedEast.totalDamage, 800);
  assert.equal(blockedEast.contributors, 1);
  assert.equal(blockedEast.topTotal, 1);
  assert.equal(blockedEast.top.length, 1);
  assert.equal(blockedEast.top[0]!.name, east.name);
  assert.equal(blockedEast.standing?.rank, 1, 'their place counts only the board they can see');
  assert.equal(blockedEast.standing?.damage, 800, 'their own damage is unchanged');
  assert.equal(blockedEast.totalDamage - blockedEast.mine, 0, 'no hidden remainder in a two-fighter fight');
  assert.deepEqual(
    blockedEast.worlds.map((world) => [world.worldId, world.damage, world.contributors]),
    [['aegis-metro', 800, 1]],
  );
  assert.equal(blockedEast.worlds[0]!.share, 1);
  assert.equal(blockedEast.top.some((entry) => entry.name === west.name), false);
  assert.equal(blockedEast.worlds.some((world) => world.worldId === 'ashen-crown'), false);
  assert.equal(blockedEast.hp, hpAfterBoth, 'the shared health bar keeps the truth');
  assertTotalsAgree('east blocked view', blockedEast.totalDamage, blockedEast);
  assert.equal(blockedEastState.contributors, 1);
  assert.equal(blockedEastState.topTotal, 1);
  assert.deepEqual(blockedEastState.worlds, blockedEast.worlds);
  assert.deepEqual(blockedEastState.standing, blockedEast.standing);
  assert.equal(blockedEastState.hp, hpAfterBoth);
  assertTotalsAgree('east blocked state', 800, blockedEastState);

  // The board totals themselves agree for each side.
  assert.deepEqual(crossBossBoard(boss.id, west.charId), {
    totalDamage: 1200,
    contributors: 1,
    worlds: blockedWest.worlds,
  });
  assert.deepEqual(crossBossBoard(boss.id, east.charId), {
    totalDamage: 800,
    contributors: 1,
    worlds: blockedEast.worlds,
  });
  assert.deepEqual(crossBossWorldNames(boss.id, west.charId), ['Ashen Crown']);
  assert.deepEqual(crossBossWorldNames(boss.id, east.charId), ['Aegis Metropolitan']);

  // A third party and an unblocked reader see exactly what they saw before.
  assert.deepEqual(blockedThird, fullThird);
  assert.deepEqual(blockedThirdState, fullThirdState);
  assert.deepEqual(crossBossBoard(boss.id, third.charId), fullBoard);
  assert.deepEqual(crossBossWorldNames(boss.id, third.charId), fullWorldNames);
  assert.deepEqual(bossStateFor(row, third.charId), fullState);
  assertTotalsAgree('third-party state', 2000, blockedThirdState);

  // A blocked view is indistinguishable from a view where the other fighter never struck.
  const eastRow = one<{ damage: number; world_id: string }>(
    'SELECT damage, world_id FROM boss_damage WHERE boss_instance = ? AND char_id = ?',
    boss.id,
    east.charId,
  )!;
  run('DELETE FROM boss_damage WHERE boss_instance = ? AND char_id = ?', boss.id, east.charId);
  const westWithEastAbsent = crossBossView(loadCharacterOrThrow(west.charId), boss);
  const westStateWithEastAbsent = bossStateFor(
    one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', boss.id)!,
    west.charId,
  );
  assert.deepEqual(westWithEastAbsent, blockedWest, 'no response shape or value reveals the blocked row');
  assert.deepEqual(westStateWithEastAbsent, blockedWestState, 'the state shape matches an absent fighter too');
  run(
    'INSERT INTO boss_damage (boss_instance, char_id, damage, world_id, updated_at) VALUES (?, ?, ?, ?, ?)',
    boss.id,
    east.charId,
    eastRow.damage,
    eastRow.world_id,
    NOW,
  );

  const westRow = one<{ damage: number; world_id: string }>(
    'SELECT damage, world_id FROM boss_damage WHERE boss_instance = ? AND char_id = ?',
    boss.id,
    west.charId,
  )!;
  run('DELETE FROM boss_damage WHERE boss_instance = ? AND char_id = ?', boss.id, west.charId);
  const eastWithWestAbsent = crossBossView(loadCharacterOrThrow(east.charId), boss);
  const eastStateWithWestAbsent = bossStateFor(
    one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', boss.id)!,
    east.charId,
  );
  assert.deepEqual(eastWithWestAbsent, blockedEast, 'the other side sees no difference either');
  assert.deepEqual(eastStateWithWestAbsent, blockedEastState, 'the other state shape matches an absent fighter too');
  run(
    'INSERT INTO boss_damage (boss_instance, char_id, damage, world_id, updated_at) VALUES (?, ?, ?, ?, ?)',
    boss.id,
    west.charId,
    westRow.damage,
    westRow.world_id,
    NOW,
  );

  // Lifting the block restores the ordinary totals exactly.
  unblockPlayer(west.charId, east.name);
  assert.deepEqual(crossBossView(loadCharacterOrThrow(west.charId), boss), fullWest);
  assert.deepEqual(crossBossView(loadCharacterOrThrow(east.charId), boss), fullEast);
  assert.deepEqual(bossStateFor(row, west.charId), fullWestState);
  assert.deepEqual(bossStateFor(row, east.charId), fullEastState);
  assert.deepEqual(crossBossBoard(boss.id, west.charId), fullBoard);
  assert.deepEqual(crossBossBoard(boss.id), fullBoard);
  assert.deepEqual(crossBossWorldNames(boss.id), fullWorldNames);

  // A block the other way hides the same totals in both directions.
  blockPlayer(east.charId, west.name);
  assert.deepEqual(crossBossView(loadCharacterOrThrow(west.charId), boss), blockedWest);
  assert.deepEqual(crossBossView(loadCharacterOrThrow(east.charId), boss), blockedEast);
  assert.deepEqual(bossStateFor(row, west.charId), blockedWestState);
  assert.deepEqual(bossStateFor(row, east.charId), blockedEastState);
  assert.deepEqual(crossBossWorldNames(boss.id, west.charId), ['Ashen Crown']);
  assert.deepEqual(crossBossWorldNames(boss.id, east.charId), ['Aegis Metropolitan']);
  unblockPlayer(east.charId, west.name);
  assert.deepEqual(crossBossView(loadCharacterOrThrow(west.charId), boss), fullWest);
  resetBoss(boss.id);
});
