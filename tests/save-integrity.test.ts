/**
 * Save integrity: what survives a crash or impossible write.
 *
 * These tests prove that a world boss payout persists the experience it
 * reports for every contributor, that an interrupted arena payout rolls back
 * and pays exactly once on retry, and that the database refuses impossible
 * character state (negative gold, experience, points or pools, or level 0).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { applyMigrations, migrationStatus, rollbackMigration } from '../server/migrate.ts';
import { one, run, tx } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { arenaView } from '../server/game/arena.ts';
import { ARENA_REWARDS, ARENA_SEASON } from '../server/content/arena.ts';
import { WORLD_BOSSES } from '../server/content/enemies.ts';
import {
  ensureWorldBoss,
  finishWorldBoss,
  recordContribution,
  settleWorldBoss,
  type WorldBossRow,
} from '../server/game/worldboss.ts';

const BASE = Date.now() - 600_000;
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(): { id: string; name: string } {
  seq += 1;
  const user = `u-save-${RUN}-${seq}`;
  const id = `c-save-${RUN}-${seq}`;
  const name = `Save Tester ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    BASE,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 40, 40, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    user,
    name,
    name.toLowerCase(),
    BASE,
    BASE,
  );
  return { id, name };
}

function seedRating(charId: string, season: string, rating: number): void {
  run(
    `INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at)
     VALUES (?, ?, ?, ?, 5, 5, 0, 10, ?)`,
    charId,
    season,
    rating,
    rating,
    BASE,
  );
}

function seasonPayoutRows(charId: string): number {
  return (
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM pvp_payouts WHERE char_id = ? AND kind = 'season'",
      charId,
    )?.n ?? 0
  );
}

function arenaLedgerRows(charId: string): number {
  return (
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM player_transactions WHERE char_id = ? AND ref_type = 'arena'",
      charId,
    )?.n ?? 0
  );
}

test('an interrupted arena season payout rolls back and pays exactly once on retry', () => {
  const fakeNow = ARENA_SEASON.epoch + 4 * ARENA_SEASON.days * 86_400_000 + 1000;
  const top = seedCharacter();
  const viewer = seedCharacter();
  seedRating(top.id, 's4', 3000);
  seedRating(viewer.id, 's4', 2800);
  for (let index = 0; index < 8; index += 1) {
    const other = seedCharacter();
    seedRating(other.id, 's4', 2500 - index * 100);
  }
  const goldBefore = loadCharacterOrThrow(viewer.id).gold;
  const trigger = `test_abort_arena_${RUN}`;
  run(
    `CREATE TRIGGER ${trigger} BEFORE INSERT ON player_transactions
     WHEN NEW.ref_type = 'arena' AND NEW.char_id = '${viewer.id}'
     BEGIN SELECT RAISE(ABORT, 'simulated failure mid payout'); END`,
  );

  try {
    assert.throws(
      () => arenaView(loadCharacterOrThrow(viewer.id), fakeNow),
      /simulated failure mid payout/,
      'the injected failure aborts the payout',
    );
    assert.equal(loadCharacterOrThrow(viewer.id).gold, goldBefore, 'a failed payout credits no gold');
    assert.equal(seasonPayoutRows(viewer.id), 0, 'a failed payout leaves no payout receipt');
    assert.equal(arenaLedgerRows(viewer.id), 0, 'a failed payout leaves no ledger row');
  } finally {
    run(`DROP TRIGGER IF EXISTS ${trigger}`);
  }

  const paid = arenaView(loadCharacterOrThrow(viewer.id), fakeNow);
  const expectedGold = ARENA_REWARDS.seasonPayouts[1]!.gold;
  assert.equal(paid.seasonPayout?.season, 's4');
  assert.equal(paid.seasonPayout?.rank, 2);
  assert.equal(paid.seasonPayout?.gold, expectedGold);
  assert.equal(loadCharacterOrThrow(viewer.id).gold, goldBefore + expectedGold, 'retry pays once');
  assert.equal(seasonPayoutRows(viewer.id), 1);
  assert.equal(arenaLedgerRows(viewer.id), 1);

  const again = arenaView(loadCharacterOrThrow(viewer.id), fakeNow);
  assert.equal(again.seasonPayout?.gold, expectedGold);
  assert.equal(loadCharacterOrThrow(viewer.id).gold, goldBefore + expectedGold, 'a third read pays nothing more');
  assert.equal(seasonPayoutRows(viewer.id), 1);
  assert.equal(arenaLedgerRows(viewer.id), 1);
});

test('world boss payouts persist experience and gold for every contributor', () => {
  const boss = WORLD_BOSSES[0]!;
  run('DELETE FROM boss_damage WHERE boss_instance = ?', boss.id);
  run('DELETE FROM world_bosses WHERE id = ?', boss.id);
  ensureWorldBoss(boss);
  const first = seedCharacter();
  const second = seedCharacter();
  recordContribution(boss.id, first.id, 100, boss.worldId);
  recordContribution(boss.id, second.id, 50, boss.worldId);
  const beforeFirst = loadCharacterOrThrow(first.id);
  const beforeSecond = loadCharacterOrThrow(second.id);
  const row = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', boss.id)!;

  let payouts: ReturnType<typeof settleWorldBoss>['payouts'] = [];
  tx(() => {
    finishWorldBoss(row);
    payouts = settleWorldBoss(row).payouts;
  });

  assert.equal(payouts.length, 2, 'both contributors are paid');
  for (const [payout, before] of [
    [payouts.find((entry) => entry.charId === first.id)!, beforeFirst],
    [payouts.find((entry) => entry.charId === second.id)!, beforeSecond],
  ] as const) {
    assert.ok(payout, 'the contributor has a payout');
    const after = loadCharacterOrThrow(payout.charId);
    assert.ok(
      after.xp > before.xp || after.level > before.level,
      'the saved character keeps the granted experience or level',
    );
    assert.equal(after.gold, before.gold + payout.payout.gold, 'the saved gold matches the payout');
  }
});

test('a failed world boss payout rolls back every contributor and succeeds on retry', () => {
  const boss = WORLD_BOSSES[1]!;
  run('DELETE FROM boss_damage WHERE boss_instance = ?', boss.id);
  run('DELETE FROM world_bosses WHERE id = ?', boss.id);
  ensureWorldBoss(boss);
  const first = seedCharacter();
  const second = seedCharacter();
  recordContribution(boss.id, first.id, 100, boss.worldId);
  recordContribution(boss.id, second.id, 50, boss.worldId);
  const beforeFirst = loadCharacterOrThrow(first.id);
  const beforeSecond = loadCharacterOrThrow(second.id);
  const itemsBefore = one<{ n: number }>(
    'SELECT COUNT(*) AS n FROM inventory WHERE char_id IN (?, ?)',
    first.id,
    second.id,
  )!.n;
  const row = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', boss.id)!;
  const trigger = `test_abort_worldboss_${RUN}`;
  run(
    `CREATE TRIGGER ${trigger} BEFORE INSERT ON player_transactions
     WHEN NEW.ref_type = 'world_boss' AND NEW.char_id = '${second.id}'
     BEGIN SELECT RAISE(ABORT, 'simulated failure mid world boss payout'); END`,
  );

  try {
    assert.throws(
      () =>
        tx(() => {
          finishWorldBoss(row);
          settleWorldBoss(row);
        }),
      /simulated failure mid world boss payout/,
      'the injected failure aborts settlement',
    );
    const afterFailFirst = loadCharacterOrThrow(first.id);
    const afterFailSecond = loadCharacterOrThrow(second.id);
    assert.equal(afterFailFirst.gold, beforeFirst.gold, 'the first contributor keeps their pre-settlement gold');
    assert.equal(afterFailSecond.gold, beforeSecond.gold, 'the second contributor keeps their pre-settlement gold');
    assert.equal(afterFailFirst.xp, beforeFirst.xp, 'the first contributor keeps their pre-settlement experience');
    assert.equal(afterFailSecond.xp, beforeSecond.xp, 'the second contributor keeps their pre-settlement experience');
    const itemsAfter = one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM inventory WHERE char_id IN (?, ?)',
      first.id,
      second.id,
    )!.n;
    assert.equal(itemsAfter, itemsBefore, 'no item survives a rolled-back settlement');
    assert.equal(
      one<{ status: string }>('SELECT status FROM world_bosses WHERE id = ?', boss.id)?.status,
      'alive',
      'the boss stays alive when the settlement rolls back',
    );
  } finally {
    run(`DROP TRIGGER IF EXISTS ${trigger}`);
  }

  const freshRow = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', boss.id)!;
  let retried: ReturnType<typeof settleWorldBoss>['payouts'] = [];
  tx(() => {
    finishWorldBoss(freshRow);
    retried = settleWorldBoss(freshRow).payouts;
  });
  assert.equal(retried.length, 2, 'the retry pays both contributors');
  for (const payout of retried) {
    const before = payout.charId === first.id ? beforeFirst : beforeSecond;
    const after = loadCharacterOrThrow(payout.charId);
    assert.equal(after.gold, before.gold + payout.payout.gold, 'the retry pays the gold once');
    assert.ok(after.xp > before.xp || after.level > before.level, 'the retry saves the experience');
  }
});

test('the database rejects impossible character state at write time', () => {
  const char = seedCharacter();
  for (const [column, value] of [
    ['gold', -1],
    ['xp', -1],
    ['level', 0],
    ['skill_points', -1],
    ['attribute_points', -1],
    ['hp', -1],
    ['energy', -1],
    ['stamina', -1],
  ] as const) {
    assert.throws(
      () => run(`UPDATE characters SET ${column} = ? WHERE id = ?`, value, char.id),
      /CHECK constraint failed/,
      `${column} cannot be stored as ${value}`,
    );
  }
  run('UPDATE characters SET gold = 5, xp = 7, level = 2 WHERE id = ?', char.id);
  const saved = loadCharacterOrThrow(char.id);
  assert.equal(saved.gold, 5);
  assert.equal(saved.xp, 7);
  assert.equal(saved.level, 2);
});

test('the character state guard migration rolls back and reapplies cleanly on SQLite', () => {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
  const first = applyMigrations(db);
  assert.equal(first.applied.at(-1), '0058');
  assert.equal(rollbackMigration(db), '0058');
  assert.equal(migrationStatus(db).current, '0057');
  assert.equal(rollbackMigration(db), '0057');
  assert.equal(migrationStatus(db).current, '0056');
  assert.equal(rollbackMigration(db), '0056');
  assert.equal(migrationStatus(db).current, '0055');
  assert.equal(rollbackMigration(db), '0055');
  assert.equal(migrationStatus(db).current, '0054');
  assert.equal(rollbackMigration(db), '0054');
  assert.equal(migrationStatus(db).current, '0053');
  assert.equal(rollbackMigration(db), '0053');
  // Rolling back 0053 leaves its column behind on SQLite, so this test puts the
  // column back the way a manual repair would before migrating again. The
  // limitation itself is recorded in docs/MIGRATION-SAFETY.md.
  db.exec('ALTER TABLE characters DROP COLUMN displayed_titles_json');
  db.prepare("DELETE FROM schema_migrations WHERE version = '0052'").run();
  db.exec('ALTER TABLE guilds DROP COLUMN announcement');
  db.exec('ALTER TABLE guilds DROP COLUMN announcement_by');
  db.exec('ALTER TABLE guilds DROP COLUMN announcement_at');
  const again = applyMigrations(db);
  assert.deepEqual(again.applied, ['0052', '0053', '0054', '0055', '0056', '0057', '0058']);
  const triggers = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_characters_state_guard%' ORDER BY name")
    .all() as { name: string }[];
  assert.deepEqual(
    triggers.map((row) => row.name),
    ['trg_characters_state_guard_insert', 'trg_characters_state_guard_update'],
  );
  db.close();
});
