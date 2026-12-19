import test from 'node:test';
import assert from 'node:assert/strict';
import { run, one } from '../server/db.ts';
import { loadCharacterOrThrow, derivedFor } from '../server/game/character.ts';
import { startWildEncounter, performAction, encounterForChar } from '../server/game/combat.ts';
import { HttpError } from '../server/errors.ts';

const NOW = Date.UTC(2026, 11, 15, 12);
let seq = 0;

function seedCharacter(level = 12): string {
  seq += 1;
  const userId = `u-cb-${seq}`;
  const charId = `c-cb-${seq}`;
  const name = `CB${seq}`;
  run('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)', userId, name, name.toLowerCase(), 'scrypt$test', NOW);
  const attrs = { str: 14, dex: 12, agi: 10, vit: 16, int: 12, wis: 10, per: 8, cha: 6, wil: 6, end: 12 };
  run(
    `INSERT INTO characters (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json, hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen) VALUES (?, ?, ?, ?, 'human', 'crossroads', 'street-orphan', 'neutral', ?, ?, 500, 200, 200, 'crossroads', 'duel-ring', 'gifted', 'sturdy', 'common', 100, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    level,
    JSON.stringify(attrs),
    NOW,
    NOW,
  );
  run('UPDATE characters SET level = ? WHERE id = ?', level, charId);
  return charId;
}

function setEnemyHp(charId: string, hp: number): void {
  const row = one<{ id: string; state_json: string }>('SELECT id, state_json FROM encounters WHERE char_id = ?', charId)!;
  const state = JSON.parse(row.state_json) as { enemy: { hp: number; maxHp: number } };
  state.enemy.hp = hp;
  state.enemy.maxHp = Math.max(state.enemy.maxHp, hp);
  run('UPDATE encounters SET state_json = ? WHERE id = ?', JSON.stringify(state), row.id);
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
    return 'no_error';
  } catch (err) {
    if (err instanceof HttpError) return err.code;
    throw err;
  }
}

test('engage -> ability-less victory: rewards and displayed stats agree with the ledger', () => {
  const charId = seedCharacter(12);
  const before = loadCharacterOrThrow(charId);
  const beforeGold = before.gold;
  startWildEncounter(charId, 'training-construct');

  let result: ReturnType<typeof performAction> | undefined;
  let guard = 0;
  do {
    result = performAction(charId, { action: 'attack' });
    guard += 1;
  } while (result.outcome === 'ongoing' && guard < 100);

  assert.equal(result!.outcome, 'victory');
  const after = loadCharacterOrThrow(charId);
  assert.ok(after.gold >= beforeGold + result!.rewards!.gold);
  assert.ok(result!.rewards!.gold > 0);
  assert.ok(result!.view.log.some((line) => line === `Victory. +${result!.rewards!.xp} experience, +${result!.rewards!.gold} gold.`));
  assert.equal(result!.view.player.maxHp, derivedFor(after).maxHp);
  assert.equal(result!.view.player.maxEnergy, derivedFor(after).maxEnergy);
});

test('engage -> defeat leaves the character alive at the hub', () => {
  const charId = seedCharacter(1);
  run('UPDATE characters SET hp = 1 WHERE id = ?', charId);
  startWildEncounter(charId, 'training-construct');
  setEnemyHp(charId, 100000);

  const result = performAction(charId, { action: 'attack' });
  assert.equal(result.outcome, 'defeat');
  const after = loadCharacterOrThrow(charId);
  assert.ok(after.hp >= 1);
  assert.ok(after.hp <= derivedFor(after).maxHp);
});

test('a fight resolves once: a second action after victory is refused', () => {
  const charId = seedCharacter(12);
  startWildEncounter(charId, 'training-construct');
  setEnemyHp(charId, 100000);

  let result = performAction(charId, { action: 'attack' });
  assert.equal(result.outcome, 'ongoing');

  // Bring the enemy within one blow, then finish. An attack can miss, so keep
  // swinging until the fight resolves; the refusal after victory is the point.
  setEnemyHp(charId, 1);
  let guard = 0;
  do {
    result = performAction(charId, { action: 'attack' });
    guard += 1;
  } while (result.outcome === 'ongoing' && guard < 20);
  assert.equal(result.outcome, 'victory');

  assert.equal(codeOf(() => performAction(charId, { action: 'attack' })), 'no_encounter');
  assert.equal(encounterForChar(charId), null);
});

test('mid-fight relog keeps the same encounter and resolves once', () => {
  const charId = seedCharacter(12);
  startWildEncounter(charId, 'training-construct');
  setEnemyHp(charId, 100000);

  const first = performAction(charId, { action: 'attack' });
  assert.equal(first.outcome, 'ongoing');

  // Simulate a relog: the authoritative encounter row survives.
  const reloaded = loadCharacterOrThrow(charId);
  assert.equal(reloaded.id, charId);
  assert.ok(encounterForChar(charId));

  setEnemyHp(charId, 1);
  let second = performAction(charId, { action: 'attack' });
  let guard = 0;
  while (second.outcome === 'ongoing' && guard < 20) {
    second = performAction(charId, { action: 'attack' });
    guard += 1;
  }
  assert.equal(second.outcome, 'victory');
  assert.equal(encounterForChar(charId), null);
});
