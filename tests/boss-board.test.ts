/**
 * The board of a shared boss.
 *
 * A rift lists the newest ten fighters and damages. These tests prove what the
 * board now promises: the count covers every contributor, the order is total so a
 * damage tie cannot hide or repeat a fighter, a fighter below the ten keeps a
 * place of their own and can be reached by paging, someone who never struck the
 * boss reads the same board as before, and the damage, world shares and rewards
 * are exactly what they were.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { one, run } from '../server/db.ts';
import { CROSS_BOSSES } from '../server/content/crossboss.ts';
import { BOSS_BOARD_PAGE_SIZE, bossBoardPage } from '../server/game/bossboard.ts';
import { bossStateFor, finishWorldBoss, recordContribution, settleWorldBoss } from '../server/game/worldboss.ts';
import { crossBossAtLocation, crossBossView } from '../server/game/crossboss.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { routes } from '../server/routes.ts';

const NOW = Date.now();
const RUN = Math.random().toString(36).slice(2, 8);
const BOSS = CROSS_BOSSES[0]!;
let seq = 0;

/* ------------------------------------------------------------------ seed -- */

function seedCharacter(): { charId: string; name: string } {
  seq += 1;
  const userId = `u-bossboard-${RUN}-${seq}`;
  const charId = `c-bossboard-${RUN}-${seq}`;
  const name = `Blow ${RUN} ${seq}`;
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
             100, 100, 100, 'verdant-frontier', 'old-watchtower', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  return { charId, name };
}

/** Clear the instance, so a file that runs before this one cannot date it. */
function reset(): void {
  run('DELETE FROM boss_damage WHERE boss_instance = ?', BOSS.id);
  run('DELETE FROM world_bosses WHERE id = ?', BOSS.id);
}

function credit(charId: string, damage: number, worldId = 'verdant-frontier'): void {
  run(
    'INSERT INTO boss_damage (boss_instance, char_id, damage, world_id, updated_at) VALUES (?, ?, ?, ?, ?)',
    BOSS.id,
    charId,
    damage,
    worldId,
    NOW,
  );
}

function cursorParts(cursor: string): { damage: number; charId: string } {
  const cut = cursor.indexOf(':');
  return { damage: Number(cursor.slice(0, cut)), charId: cursor.slice(cut + 1) };
}

/** The whole board, walked exactly as the panel walks it. */
function walkBoard(viewer: string | null): { cursors: string[]; ranks: number[]; total: number; pages: number } {
  let page = bossBoardPage(BOSS.id, viewer);
  const cursors = page.entries.map((entry) => entry.cursor);
  const ranks = page.entries.map((entry) => entry.rank);
  const total = page.total;
  let pages = 1;
  let guard = 0;
  while (page.entries.length === page.pageSize && guard < 20) {
    guard += 1;
    page = bossBoardPage(BOSS.id, viewer, page.entries[page.entries.length - 1]!.cursor);
    cursors.push(...page.entries.map((entry) => entry.cursor));
    ranks.push(...page.entries.map((entry) => entry.rank));
    pages += 1;
  }
  return { cursors, ranks, total, pages };
}

after(() => {
  run('DELETE FROM boss_damage WHERE boss_instance = ?', BOSS.id);
  run('DELETE FROM characters WHERE id LIKE ?', `c-bossboard-${RUN}-%`);
  run('DELETE FROM users WHERE id LIKE ?', `u-bossboard-${RUN}-%`);
});

/* ----------------------------------------------------------------- tests -- */

test('the board read is a page, and it is never cached', () => {
  const route = routes.find((entry) => entry.method === 'GET' && entry.path === '/api/boss/board');
  assert.ok(route, 'GET /api/boss/board is registered');
  assert.equal(route!.cacheControl, 'no-store', 'a page read is never cached');
  assert.equal(BOSS_BOARD_PAGE_SIZE, 10, 'the page is the ten the board already carried');
});

test('a full board pages by damage, then by the character id', () => {
  reset();
  // Fourteen fighters: two tie at 3000, so a page boundary falls inside a tie.
  for (let index = 0; index < 12; index += 1) {
    credit(seedCharacter().charId, 9000 - index * 500);
  }
  credit(`c-bossboard-${RUN}-tie-a`, 3000);
  credit(`c-bossboard-${RUN}-tie-b`, 3000);

  const whole = walkBoard(null);
  assert.equal(whole.pages, 2, 'two pages hold the board');
  assert.equal(whole.total, 14, 'the count covers every contributor');
  assert.equal(whole.cursors.length, 14, 'every fighter arrived once');
  assert.equal(new Set(whole.cursors).size, 14, 'no fighter appears on two pages');
  for (let index = 1; index < whole.ranks.length; index += 1) {
    assert.equal(whole.ranks[index], whole.ranks[index - 1]! + 1, `ranks stay contiguous at ${index}`);
  }
  for (let index = 1; index < whole.cursors.length; index += 1) {
    const before = cursorParts(whole.cursors[index - 1]!);
    const here = cursorParts(whole.cursors[index]!);
    assert.ok(
      before.damage > here.damage || (before.damage === here.damage && before.charId < here.charId),
      `order is damage DESC, id ASC at ${index}`,
    );
  }
  assert.deepEqual(walkBoard(null).cursors, whole.cursors, 'a second walk gives the same order');
});

test('a fighter below the tenth place keeps their own row and can be reached', () => {
  reset();
  const fighters = Array.from({ length: 14 }, () => seedCharacter());
  fighters.forEach((fighter, index) => credit(fighter.charId, 8000 - index * 100));
  const low = fighters[13]!;

  const page = bossBoardPage(BOSS.id, low.charId);
  assert.equal(page.entries.length, BOSS_BOARD_PAGE_SIZE, 'the read carries the newest page');
  assert.ok(page.standing, 'a contributor always has a standing');
  assert.equal(page.standing!.rank, 14, 'and it counts from the whole board');
  assert.equal(page.standing!.damage, 8000 - 13 * 100, 'with the damage they landed');
  assert.equal(page.total, 14);
  assert.equal(
    page.entries.some((entry) => entry.rank === page.standing!.rank),
    false,
    'the reader is below the page',
  );

  // The same place is reached by paging, so the standing is not a special case.
  const whole = walkBoard(low.charId);
  assert.equal(cursorParts(whole.cursors[page.standing!.rank - 1]!).charId, low.charId, 'paging reaches them');

  // The boss view and the side card carry the same place.
  const atDoor = crossBossAtLocation(BOSS.rendezvous[0]!.locationId)!;
  const view = crossBossView(loadCharacterOrThrow(low.charId), BOSS);
  assert.equal(view.top.length, BOSS_BOARD_PAGE_SIZE);
  assert.equal(view.topTotal, 14);
  assert.equal(view.topPageSize, BOSS_BOARD_PAGE_SIZE);
  assert.equal(view.standing!.rank, 14);
  const side = bossStateFor(atDoor.row, low.charId);
  assert.equal(side.topTotal, 14);
  assert.equal(side.contributors, 14, 'the contributor count is the board count');
  assert.equal(side.standing!.rank, 14);
});

test('a fighter who never struck the boss reads the board unchanged', () => {
  reset();
  const fighters = Array.from({ length: 12 }, () => seedCharacter());
  fighters.forEach((fighter, index) => credit(fighter.charId, 5000 - index * 200));
  const outsider = seedCharacter();

  const page = bossBoardPage(BOSS.id, outsider.charId);
  assert.equal(page.standing, null, 'a nonparticipant has no place');
  assert.equal(page.total, 12, 'the board still counts every contributor');
  assert.equal(page.entries.length, BOSS_BOARD_PAGE_SIZE);
  assert.deepEqual(
    page.entries.map((entry) => entry.rank),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    'the ranks are the same as before',
  );
  const anonymous = bossBoardPage(BOSS.id, null);
  assert.equal(anonymous.standing, null);
  assert.deepEqual(anonymous.entries, page.entries, 'the board does not depend on the reader');
  assert.equal(side().contributors, 12, 'the side card still counts every fighter');
});

function side() {
  const atDoor = crossBossAtLocation(BOSS.rendezvous[0]!.locationId)!;
  return bossStateFor(atDoor.row);
}

test('damage, the shared pool and the payouts behave as before', () => {
  reset();
  const atDoor = crossBossAtLocation(BOSS.rendezvous[0]!.locationId)!;
  const first = seedCharacter();
  const second = seedCharacter();

  const firstBlow = recordContribution(BOSS.id, first.charId, 4000, 'verdant-frontier');
  assert.equal(firstBlow.worldHp, BOSS.maxHp - 4000, 'the blow lands on the shared pool');
  assert.equal(firstBlow.defeated, false);
  const two = recordContribution(BOSS.id, second.charId, 2500, 'ashen-crown');
  assert.equal(two.worldHp, BOSS.maxHp - 6500);
  assert.equal(two.totalDamage, 6500, 'the total is the sum of both blows');
  // A later blow from another world never moves damage already credited.
  recordContribution(BOSS.id, first.charId, 500, 'ashen-crown');
  const world = one<{ world_id: string }>(
    'SELECT world_id FROM boss_damage WHERE boss_instance = ? AND char_id = ?',
    BOSS.id,
    first.charId,
  );
  assert.equal(world?.world_id, 'verdant-frontier');

  const board = bossBoardPage(BOSS.id, second.charId);
  assert.equal(board.total, 2);
  assert.equal(board.entries[0]!.damage, 4500, 'the board shows the summed damage');
  assert.equal(board.standing!.rank, 2, 'and the reader their own place');

  // Every contributor is paid, once, in the same shape as before.
  finishWorldBoss(atDoor.row);
  const row = atDoor.row;
  const settled = settleWorldBoss(row);
  assert.equal(settled.payouts.length, 2, 'every contributor is paid');
  for (const payout of settled.payouts) {
    assert.ok(payout.payout.gold > 0, 'a contributor still earns gold');
    assert.ok(payout.payout.xp > 0, 'and experience');
    assert.ok(payout.payout.items.length === 1, 'and one item');
    assert.ok(['Participant', 'Vanguard', 'Legend'].includes(payout.payout.tierName));
  }
  const top = settled.payouts.find((payout) => payout.charId === first.charId)!;
  const bottom = settled.payouts.find((payout) => payout.charId === second.charId)!;
  assert.ok(top.payout.gold >= bottom.payout.gold, 'the bigger share still pays more');
  assert.equal(bossBoardPage(BOSS.id, first.charId).total, 2, 'a payout leaves the board as it was');
});
