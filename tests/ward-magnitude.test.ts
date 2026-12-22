/**
 * Shield magnitude audit (Batch 868).
 *
 * A ward absorbs exactly its stated pool, overflow reaches health, renewal
 * tops up without stacking, the arena honours the same pool, and the Cinder
 * Knight gives Ash Bulwark to itself.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { run, one } from '../server/db.ts';
import { STATUSES } from '../server/content/abilities.ts';
import { applyStatus, absorbWithShield, performAction, startWildEncounter } from '../server/game/combat.ts';
import { loadCharacterOrThrow, teachAbility } from '../server/game/character.ts';
import { ratingFor, setDefense, startAsyncMatch, submitArenaAction } from '../server/game/arena.ts';

const NOW = Date.UTC(2026, 11, 22, 12);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function shieldStatus(power = 70, remaining = 3, stacks = 1) {
  return { ...STATUSES.shield, power, remaining, stacks };
}

function withRandom(value: number, fn: () => void): void {
  const original = Math.random;
  Math.random = () => value;
  try {
    fn();
  } finally {
    Math.random = original;
  }
}

function seedCharacter(options: { level?: number; attrs?: Record<string, number>; world?: string; location?: string } = {}): string {
  seq += 1;
  const userId = `u-ward-${RUN}-${seq}`;
  const charId = `c-ward-${RUN}-${seq}`;
  const name = `Ward ${RUN} ${seq}`;
  const attrs = options.attrs ?? {
    str: 14,
    dex: 12,
    agi: 10,
    vit: 16,
    int: 12,
    wis: 10,
    per: 8,
    cha: 6,
    wil: 6,
    end: 12,
  };
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json, hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'street-orphan', 'neutral', ?, ?, 5000, 500, 500, ?, ?, 'gifted', 'sturdy', 'common', 100, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    options.level ?? 12,
    JSON.stringify(attrs),
    options.world ?? 'crossroads',
    options.location ?? 'duel-ring',
    NOW,
    NOW,
  );
  return charId;
}

function readMatchState(matchId: string): any {
  const row = one<{ state_json: string }>('SELECT state_json FROM pvp_matches WHERE id = ?', matchId)!;
  return JSON.parse(row.state_json);
}

function mutateMatch(matchId: string, change: (state: any) => void): void {
  const state = readMatchState(matchId);
  change(state);
  run('UPDATE pvp_matches SET state_json = ? WHERE id = ?', JSON.stringify(state), matchId);
}

function startDuel(): { attackerId: string; matchId: string } {
  const attackerId = seedCharacter({ world: 'crossroads', location: 'crossroads.plaza' });
  const defenderId = seedCharacter({ world: 'crossroads', location: 'crossroads.plaza' });
  teachAbility(attackerId, 'arcane-barrier');
  ratingFor(defenderId);
  setDefense(loadCharacterOrThrow(defenderId), { tactics: 'balanced', refresh: true });
  const match = startAsyncMatch(loadCharacterOrThrow(attackerId));
  return { attackerId, matchId: match.id };
}

test('a ward absorbs exactly its pool, keeps the remainder, and passes overflow', () => {
  const logs: { text: string; kind: string }[] = [];
  const statuses = [shieldStatus(70)];
  const partial = absorbWithShield(statuses as any, 40, logs as any, 'You');
  assert.equal(partial, 0, 'a 40 hit is fully absorbed by a 70 ward');
  assert.equal(statuses[0]!.power, 30, 'the ward keeps exactly 30');
  assert.ok(logs.some((line) => line.text === "You's ward absorbs 40 damage."));

  const overflow = absorbWithShield(statuses as any, 100, logs as any, 'You');
  assert.equal(overflow, 70, 'only the amount beyond the remaining 30 reaches health');
  assert.equal(statuses.length, 0, 'the depleted ward falls away');
  assert.ok(logs.some((line) => line.text === "You's ward absorbs 30 damage."));
});

test('renewing an active ward tops it up to 70 without stacking or deepening', () => {
  const logs: { text: string; kind: string }[] = [];
  const list = [shieldStatus(30, 2, 1)];
  applyStatus(list as any, STATUSES.shield, logs as any, 'You');
  assert.equal(list.length, 1);
  assert.equal(list[0]!.power, 70, 'renewal restores the stated pool, not 30 + 70');
  assert.equal(list[0]!.remaining, 3, 'duration extends to the full stated rounds');
  assert.equal(list[0]!.stacks, 1, 'a renewed ward does not stack');
  assert.ok(logs.some((line) => /the ward is renewed/.test(line.text)));
  assert.equal(logs.some((line) => /deepens/.test(line.text)), false);

  const fullLogs: { text: string; kind: string }[] = [];
  applyStatus(list as any, STATUSES.shield, fullLogs as any, 'You');
  assert.equal(list[0]!.power, 70, 'a full ward stays at 70 and never double-counts');
});

test("Cinder Knight's Ash Bulwark wards the knight, absorbs 60, and does not ward the player", () => {
  const charId = seedCharacter({
    level: 50,
    world: 'ashen-crown',
    location: 'broken-keep',
    attrs: { str: 999, dex: 999, agi: 10, vit: 999, int: 10, wis: 10, per: 10, cha: 10, wil: 10, end: 10 },
  });
  startWildEncounter(charId, 'cinder-knight');

  let warded: ReturnType<typeof performAction> | undefined;
  withRandom(0.55, () => {
    warded = performAction(charId, { action: 'guard' });
  });
  assert.equal(warded!.outcome, 'ongoing');
  const knightShield = warded!.view.enemy.statuses.find((status: any) => status.id === 'shield') as any;
  assert.ok(knightShield, 'Ash Bulwark puts Warded on the Cinder Knight');
  assert.equal(knightShield.power, 60, 'the knight gets the stated 60-point ash ward');
  assert.equal(
    warded!.view.player.statuses.some((status: any) => status.id === 'shield'),
    false,
    'the player never receives the enemy ward',
  );

  let struck: ReturnType<typeof performAction> | undefined;
  withRandom(0.55, () => {
    struck = performAction(charId, { action: 'attack' });
  });
  assert.ok(struck!.view.log.some((line) => line === "Cinder Knight's ward absorbs 60 damage."));
});

test('an arena ward absorbs partial hits, keeps the remainder, and passes only overflow', () => {
  const { attackerId, matchId } = startDuel();
  mutateMatch(matchId, (state) => {
    Object.assign(state.attacker, {
      hp: 500,
      maxHp: 500,
      energy: 500,
      maxEnergy: 500,
      stamina: 500,
      maxStamina: 500,
      attack: 1,
      defense: 0,
      evasion: -100,
      crit: 0,
      speed: 100,
      abilities: ['arcane-barrier'],
      cooldowns: {},
      statuses: [],
    });
    Object.assign(state.defender, {
      hp: 1000,
      maxHp: 1000,
      energy: 0,
      maxEnergy: 0,
      stamina: 0,
      maxStamina: 0,
      attack: 40,
      defense: 0,
      evasion: 0,
      crit: 0,
      speed: 0,
      abilities: [],
      statuses: [],
      potions: 0,
      tactics: 'balanced',
    });
  });

  const first = submitArenaAction(loadCharacterOrThrow(attackerId), matchId, {
    action: 'ability',
    abilityId: 'arcane-barrier',
  });
  assert.ok(first.log.some((line) => line.text.includes('ward absorbs 40 damage.')));
  let state = readMatchState(matchId);
  assert.equal(state.attacker.hp, 500, 'a 40 hit never reaches health through a 70 ward');
  const remaining = state.attacker.statuses.find((status: any) => status.id === 'shield');
  assert.ok(remaining, 'the ward stays active with 30 left');
  assert.equal(remaining.power, 30);

  mutateMatch(matchId, (next) => {
    next.defender.attack = 100;
    next.attacker.hp = 500;
  });
  const second = submitArenaAction(loadCharacterOrThrow(attackerId), matchId, { action: 'attack' });
  assert.ok(second.log.some((line) => line.text.includes('ward absorbs 30 damage.')));
  state = readMatchState(matchId);
  assert.equal(state.attacker.hp, 430, 'only the 70 beyond the remaining ward reaches health');
  assert.equal(
    state.attacker.statuses.some((status: any) => status.id === 'shield'),
    false,
    'the depleted arena ward falls away',
  );
});

test('renewing an arena ward tops it up without stacking', () => {
  const { attackerId, matchId } = startDuel();
  mutateMatch(matchId, (state) => {
    Object.assign(state.attacker, {
      hp: 500,
      maxHp: 500,
      energy: 500,
      maxEnergy: 500,
      stamina: 500,
      maxStamina: 500,
      attack: 1,
      defense: 0,
      evasion: -100,
      crit: 0,
      speed: 100,
      abilities: ['arcane-barrier'],
      cooldowns: {},
      statuses: [shieldStatus(30, 1, 1)],
    });
    Object.assign(state.defender, {
      hp: 10,
      maxHp: 1000,
      energy: 0,
      maxEnergy: 0,
      stamina: 0,
      maxStamina: 0,
      attack: 100,
      defense: 0,
      evasion: 0,
      crit: 0,
      speed: 0,
      abilities: [],
      statuses: [],
      potions: 0,
      tactics: 'balanced',
    });
  });

  const view = submitArenaAction(loadCharacterOrThrow(attackerId), matchId, {
    action: 'ability',
    abilityId: 'arcane-barrier',
  });
  assert.ok(view.log.some((line) => /ward is renewed/.test(line.text)));
  assert.equal(view.log.some((line) => /deepens/.test(line.text)), false);
  const state = readMatchState(matchId);
  const shield = state.attacker.statuses.find((status: any) => status.id === 'shield');
  assert.ok(shield);
  assert.equal(shield.power, 70, 'renewed ward is 70, not 100');
  assert.equal(shield.stacks, 1, 'renewed ward does not stack');
  assert.equal(shield.rounds, 2, 'three stated rounds applied, then one end-of-round tick');
  assert.equal(state.attacker.hp, 500, 'the guarding defender deals no damage');
});
