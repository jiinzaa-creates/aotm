/**
 * Batch 871: earned travel companions.
 *
 * These tests drive the real content and game services against the throwaway
 * database. They pin the shared travel quote (the price previewed equals the
 * stamina charged), Wayfarer-then-companion order and rounding, each roster
 * value, unlock paths and refusal copy, per-character ownership, free switching,
 * encounter and dungeon-run locks, tolls, blocked-profile visibility, cosmetic
 * mount independence, grandfathering, and the fact that combat, experience,
 * gold and loot modules never read travel-companion state.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { all, one, run } from '../server/db.ts';
import { applyMigrations, migrationStatus, rollbackMigration } from '../server/migrate.ts';
import { HttpError } from '../server/errors.ts';
import { validateContent } from '../server/content/index.ts';
import { NOTES } from '../server/content/notes.ts';
import { COSMETICS } from '../server/content/cosmetics.ts';
import {
  TRAVEL_COMPANIONS,
  TRAVEL_COMPANION_BY_ID,
  TRAVEL_STAMINA_RULE,
  travelCompanionContentErrors,
} from '../server/content/travelcompanions.ts';
import { LOCATION_BY_ID } from '../server/content/worlds.ts';
import { buildState } from '../server/game/state.ts';
import { travel } from '../server/game/world.ts';
import { derivedFor, loadCharacterOrThrow } from '../server/game/character.ts';
import { blockPlayer } from '../server/game/blocks.ts';
import { profileByName } from '../server/game/social.ts';
import {
  activateTravelCompanion,
  activeTravelCompanionFor,
  companionStaminaCost,
  travelCompanionsFor,
  travelStaminaQuote,
  unlockTravelCompanion,
} from '../server/game/travelcompanions.ts';

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

interface Seeded {
  userId: string;
  charId: string;
  name: string;
}

function seedCharacter(options: { locationId?: string; worldId?: string; stamina?: number; gold?: number } = {}): Seeded {
  seq += 1;
  const userId = `u-travel-${RUN}-${seq}`;
  const charId = `c-travel-${RUN}-${seq}`;
  const name = `Traveller ${RUN} ${seq}`;
  const worldId = options.worldId ?? 'verdant-frontier';
  const locationId = options.locationId ?? 'hedgegate';
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  const attrs = {
    str: 30, dex: 24, agi: 20, vit: 30, int: 20, wis: 20, per: 20, cha: 10, wil: 20, end: 30,
  };
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json,
        hp, energy, stamina, power, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', 40, ?,
             2000, 500, ?, 9999, ?, ?, 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    JSON.stringify(attrs),
    options.stamina ?? 100,
    worldId,
    locationId,
    NOW,
    NOW,
  );
  run('UPDATE characters SET gold = ? WHERE id = ?', options.gold ?? 10_000, charId);
  return { userId, charId, name };
}

function claimQuest(charId: string, questId: string): void {
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at)
     VALUES (?, ?, ?, 'claimed', '{}', ?, ?)`,
    `${charId}:${questId}`,
    charId,
    questId,
    NOW,
    NOW,
  );
}

function fellBoss(charId: string, bossId: string): void {
  run(
    `INSERT INTO encounter_ledger (char_id, enemy_id, faced, felled, first_faced_at, last_faced_at, first_felled_at)
     VALUES (?, ?, 1, 1, ?, ?, ?)`,
    charId,
    bossId,
    NOW,
    NOW,
    NOW,
  );
}

function grantWayfarer(charId: string): void {
  run(
    'INSERT INTO character_access (character_id, access_id, granted_at) VALUES (?, ?, ?)',
    charId,
    'wayfarer',
    NOW,
  );
}

function satisfy(charId: string, companionId: string): void {
  const def = TRAVEL_COMPANION_BY_ID.get(companionId)!;
  if (def.unlock.kind === 'quest') claimQuest(charId, def.unlock.questId);
  else fellBoss(charId, def.unlock.bossId);
}

function errorOf(fn: () => unknown): { code: string; message: string } {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof HttpError, `expected HttpError, got ${String(err)}`);
    return { code: err.code, message: err.message };
  }
  assert.fail('expected an HttpError');
}

function equipCosmeticMount(seeded: Seeded, cosmeticId = 'star-moth'): void {
  run(
    'INSERT INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, ?)',
    seeded.userId,
    cosmeticId,
    NOW,
    1600,
  );
  run(
    'INSERT INTO cosmetic_equipped (character_id, slot, cosmetic_id, equipped_at) VALUES (?, ?, ?, ?)',
    seeded.charId,
    'mount',
    cosmeticId,
    NOW,
  );
}

test('roster is valid, earn-only, and distinct from cosmetic mounts', () => {
  assert.deepEqual(validateContent(), []);
  assert.deepEqual(travelCompanionContentErrors(), []);
  assert.ok(TRAVEL_COMPANIONS.length >= 4 && TRAVEL_COMPANIONS.length <= 6);
  const mountIds = new Set(COSMETICS.filter((entry) => entry.slot === 'mount').map((entry) => entry.id));
  const mountNames = new Set(COSMETICS.filter((entry) => entry.slot === 'mount').map((entry) => entry.name));
  for (const def of TRAVEL_COMPANIONS) {
    assert.ok(def.unlock.kind === 'quest' || def.unlock.kind === 'boss', `${def.id} is earned, never bought`);
    assert.equal(mountIds.has(def.id), false, `${def.id} does not reuse a cosmetic mount id`);
    assert.equal(mountNames.has(def.name), false, `${def.id} does not reuse a cosmetic mount name`);
    assert.ok(def.staminaDiscountPct >= 1 && def.staminaDiscountPct <= 90);
    assert.equal(JSON.stringify(def).toLowerCase().includes('price'), false, `${def.id} carries no price`);
  }
  assert.equal(TRAVEL_STAMINA_RULE.includes('Wayfarer halves it, rounded down, minimum 1'), true);
  assert.equal(TRAVEL_STAMINA_RULE.toLowerCase().includes('then the active travel companion cuts'), true);
  const note = NOTES.find((entry) => entry.id === '2026-12-23-travel-companions-ease-the-road');
  assert.ok(note, 'the player-facing note ships with the system');
  assert.equal(note!.date, '2026-12-23');
  assert.match(note!.body, /never combat, experience, gold, loot, encounters or tolls/);
  for (const def of TRAVEL_COMPANIONS) assert.ok(note!.body.includes(def.name), `note names ${def.name}`);
});

test('companion math rounds down at every roster value and never falls below 1', () => {
  for (const def of TRAVEL_COMPANIONS) {
    const pct = def.staminaDiscountPct;
    for (const quoted of [2, 3, 4, 5, 7, 8, 10, 13, 25, 100]) {
      const expected = Math.max(1, Math.floor((quoted * (100 - pct)) / 100));
      assert.equal(companionStaminaCost(quoted, pct), expected, `${def.id} ${pct}% of ${quoted}`);
    }
    assert.equal(companionStaminaCost(1, pct), 1, `${def.id} never makes travel free`);
    assert.equal(companionStaminaCost(2, pct), 1, `${def.id} floors to the minimum 1`);
  }
  assert.equal(companionStaminaCost(7, 25), 5, 'floor(5.25) = 5');
  assert.equal(companionStaminaCost(7, 30), 4, 'floor(4.9) = 4');
  assert.equal(companionStaminaCost(7, 35), 4, 'floor(4.55) = 4');
  assert.equal(companionStaminaCost(7, 40), 4, 'floor(4.2) = 4');
  assert.equal(companionStaminaCost(7, 50), 3, 'floor(3.5) = 3');
});

test('each companion applies its printed discount through the shared quote', () => {
  for (const def of TRAVEL_COMPANIONS) {
    const seeded = seedCharacter();
    satisfy(seeded.charId, def.id);
    unlockTravelCompanion(seeded.charId, def.id);
    activateTravelCompanion(seeded.charId, def.id);
    const quote = travelStaminaQuote(seeded.charId, 9);
    assert.equal(quote.baseCost, 13);
    assert.equal(quote.wayfarer, false);
    assert.equal(quote.afterWayfarer, 13);
    assert.equal(quote.companionId, def.id);
    assert.equal(quote.companionName, def.name);
    assert.equal(quote.discountPct, def.staminaDiscountPct);
    assert.equal(quote.staminaCost, Math.max(1, Math.floor((13 * (100 - def.staminaDiscountPct)) / 100)));
    assert.equal(travelCompanionsFor(seeded.charId).activeId, def.id);
  }
});

test('Wayfarer halves first, then the companion cuts the quoted price, then floors', () => {
  const seeded = seedCharacter();
  satisfy(seeded.charId, 'mossback');
  unlockTravelCompanion(seeded.charId, 'mossback');
  activateTravelCompanion(seeded.charId, 'mossback');
  grantWayfarer(seeded.charId);
  // danger 7: base 11 -> Wayfarer floor(5.5) = 5 -> Mossback floor(3.75) = 3.
  // Companion-first would have been floor(8.25) = 8, then half = 4: a different number.
  const quote = travelStaminaQuote(seeded.charId, 7);
  assert.equal(quote.baseCost, 11);
  assert.equal(quote.wayfarer, true);
  assert.equal(quote.afterWayfarer, 5);
  assert.equal(quote.companionId, 'mossback');
  assert.equal(quote.staminaCost, 3);
  assert.equal(companionStaminaCost(quote.afterWayfarer, 25), 3);
});

test('exit preview equals the stamina charged, with and without Wayfarer and companion', () => {
  // Plain walk: danger 4 -> base 8, no discounts.
  const plain = seedCharacter({ stamina: 80 });
  const plainPreview = buildState(plain.charId).location.exits.find((exit) => exit.id === 'old-watchtower')!;
  assert.equal(plainPreview.staminaCost, 8);
  const plainBefore = loadCharacterOrThrow(plain.charId).stamina;
  const plainTrip = travel(plain.charId, 'old-watchtower');
  const plainAfter = loadCharacterOrThrow(plain.charId).stamina;
  assert.equal(plainTrip.staminaSpent, plainPreview.staminaCost, 'plain charge equals preview');
  assert.equal(plainBefore - plainAfter, plainPreview.staminaCost);
  assert.equal(plainTrip.companionId, null);
  assert.equal(plainTrip.message.includes('You spend 8 stamina.'), true);

  // Wayfarer + Mossback: danger 4 -> base 8 -> Wayfarer 4 -> 25% floor 3.
  const eased = seedCharacter({ stamina: 80 });
  grantWayfarer(eased.charId);
  satisfy(eased.charId, 'mossback');
  unlockTravelCompanion(eased.charId, 'mossback');
  activateTravelCompanion(eased.charId, 'mossback');
  const easedPreview = buildState(eased.charId).location.exits.find((exit) => exit.id === 'old-watchtower')!;
  assert.equal(easedPreview.staminaCost, 3);
  const easedBefore = loadCharacterOrThrow(eased.charId).stamina;
  const easedTrip = travel(eased.charId, 'old-watchtower');
  const easedAfter = loadCharacterOrThrow(eased.charId).stamina;
  assert.equal(easedTrip.staminaSpent, easedPreview.staminaCost, 'eased charge equals preview');
  assert.equal(easedBefore - easedAfter, easedPreview.staminaCost);
  assert.equal(easedTrip.companionId, 'mossback');
  assert.equal(easedTrip.companionName, 'Mossback');
  assert.match(easedTrip.message, /Mossback travels with you/);
  assert.match(easedTrip.message, /You spend 3 stamina\./);
  assert.equal(buildState(eased.charId).character.activeTravelCompanion?.name, 'Mossback');
});

test('portal preview equals the charge and keeps the toll unchanged', () => {
  const seeded = seedCharacter({
    worldId: 'crossroads',
    locationId: 'nexus-plaza',
    stamina: 80,
    gold: 10_000,
  });
  grantWayfarer(seeded.charId);
  satisfy(seeded.charId, 'mossback');
  unlockTravelCompanion(seeded.charId, 'mossback');
  activateTravelCompanion(seeded.charId, 'mossback');
  const state = buildState(seeded.charId);
  const portal = state.location.portals.find((entry) => entry.to === 'bamboo-crossing')!;
  const danger = LOCATION_BY_ID.get('bamboo-crossing')!.danger;
  const afterWayfarer = Math.max(1, Math.floor((4 + danger) / 2));
  const expected = Math.max(1, Math.floor((afterWayfarer * 75) / 100));
  assert.equal(portal.staminaCost, expected);
  assert.equal(portal.toll, 40);
  const before = loadCharacterOrThrow(seeded.charId);
  const trip = travel(seeded.charId, 'bamboo-crossing');
  const after = loadCharacterOrThrow(seeded.charId);
  assert.equal(trip.staminaSpent, portal.staminaCost, 'portal charge equals preview');
  assert.equal(before.stamina - after.stamina, portal.staminaCost);
  assert.equal(trip.toll, portal.toll, 'companion leaves the toll unchanged');
  assert.equal(before.gold - after.gold, 40, 'the portal still takes exactly its toll');
  assert.match(trip.message, /Mossback travels with you/);
  assert.match(trip.message, new RegExp(`You spend ${expected} stamina\\.`));
});

test('racing travel cannot double-spend or go negative', () => {
  const seeded = seedCharacter({ stamina: 8 });
  const first = travel(seeded.charId, 'old-watchtower');
  assert.equal(first.staminaSpent, 8);
  assert.equal(loadCharacterOrThrow(seeded.charId).stamina, 0, 'the pool stops at zero');
  const at = loadCharacterOrThrow(seeded.charId).locationId;
  run('DELETE FROM encounters WHERE char_id = ?', seeded.charId);
  const second = errorOf(() => travel(seeded.charId, 'bandit-hollow'));
  assert.equal(second.code, 'no_stamina');
  assert.equal(loadCharacterOrThrow(seeded.charId).stamina, 0, 'a second request spends nothing');
  assert.equal(loadCharacterOrThrow(seeded.charId).locationId, at, 'the second request moves nobody');
  // A pool one short of the price refuses before charging.
  const short = seedCharacter({ stamina: 7 });
  assert.equal(errorOf(() => travel(short.charId, 'old-watchtower')).code, 'no_stamina');
  assert.equal(loadCharacterOrThrow(short.charId).stamina, 7);
  assert.equal(loadCharacterOrThrow(short.charId).locationId, 'hedgegate');
});

test('unlock refusal names the missing requirement and unlock is free and per character', () => {
  const seeded = seedCharacter({ gold: 500 });
  const refusal = errorOf(() => unlockTravelCompanion(seeded.charId, 'mossback'));
  assert.equal(refusal.code, 'travel_companion_locked');
  assert.match(refusal.message, /The Rootmother Rite/);
  assert.match(refusal.message, /not earned yet/);
  const bossRefusal = errorOf(() => unlockTravelCompanion(seeded.charId, 'soot-pacer'));
  assert.equal(bossRefusal.code, 'travel_companion_locked');
  assert.match(bossRefusal.message, /The Ashen King/);
  assert.equal(travelCompanionsFor(seeded.charId).roster.every((entry) => !entry.owned), true);
  assert.equal(loadCharacterOrThrow(seeded.charId).gold, 500, 'a refusal costs nothing');

  // A second character on the same account does not inherit the first one's unlock.
  const sibling = seedCharacter();
  run('UPDATE characters SET user_id = ? WHERE id = ?', seeded.userId, sibling.charId);
  claimQuest(seeded.charId, 'rootmother-rite');
  const unlocked = unlockTravelCompanion(seeded.charId, 'mossback');
  assert.equal(unlocked.already, false);
  assert.equal(loadCharacterOrThrow(seeded.charId).gold, 500, 'unlocking is free');
  assert.equal(loadCharacterOrThrow(seeded.charId).xp, 0, 'unlocking grants no experience');
  assert.equal(travelCompanionsFor(seeded.charId).roster.find((entry) => entry.id === 'mossback')!.owned, true);
  assert.equal(travelCompanionsFor(sibling.charId).roster.find((entry) => entry.id === 'mossback')!.owned, false);
  assert.equal(
    errorOf(() => activateTravelCompanion(sibling.charId, 'mossback')).code,
    'travel_companion_locked',
    'the sibling cannot activate an unowned companion',
  );
  assert.equal(unlockTravelCompanion(seeded.charId, 'mossback').already, true, 'unlock is idempotent');
});

test('switching is free, instant, keeps one active row, and works anywhere travel is allowed', () => {
  const seeded = seedCharacter({ locationId: 'hedgegate', gold: 500 });
  claimQuest(seeded.charId, 'rootmother-rite');
  claimQuest(seeded.charId, 'paper-cull');
  unlockTravelCompanion(seeded.charId, 'mossback');
  unlockTravelCompanion(seeded.charId, 'lantern-heron');
  const first = activateTravelCompanion(seeded.charId, 'mossback');
  assert.equal(first.already, false);
  assert.match(first.message, /Mossback travels with you/);
  const second = activateTravelCompanion(seeded.charId, 'lantern-heron');
  assert.equal(second.already, false);
  assert.equal(travelCompanionsFor(seeded.charId).activeId, 'lantern-heron');
  const activeRows = all<{ companion_id: string; active: number }>(
    'SELECT companion_id, active FROM character_travel_companions WHERE char_id = ? ORDER BY companion_id',
    seeded.charId,
  );
  assert.equal(activeRows.filter((row) => row.active === 1).length, 1, 'exactly one active companion');
  assert.equal(activeRows.find((row) => row.active === 1)!.companion_id, 'lantern-heron');
  assert.equal(loadCharacterOrThrow(seeded.charId).gold, 500, 'switching costs no gold');
  assert.equal(loadCharacterOrThrow(seeded.charId).xp, 0, 'switching grants no experience');
  assert.equal(activateTravelCompanion(seeded.charId, 'lantern-heron').already, true);
  const quote = travelStaminaQuote(seeded.charId, 4);
  assert.equal(quote.companionId, 'lantern-heron');
  assert.equal(quote.staminaCost, 4, '50% of base 8');
});

test('mid-encounter and dungeon-run switching is refused with the errors travel uses', () => {
  const seeded = seedCharacter();
  claimQuest(seeded.charId, 'rootmother-rite');
  claimQuest(seeded.charId, 'paper-cull');
  unlockTravelCompanion(seeded.charId, 'mossback');
  unlockTravelCompanion(seeded.charId, 'lantern-heron');
  activateTravelCompanion(seeded.charId, 'mossback');

  run(
    `INSERT INTO encounters (id, char_id, kind, state_json, created_at, updated_at)
     VALUES (?, ?, 'wild', '{}', ?, ?)`,
    `enc-${seeded.charId}`,
    seeded.charId,
    NOW,
    NOW,
  );
  const travelFight = errorOf(() => travel(seeded.charId, 'old-watchtower'));
  const switchFight = errorOf(() => activateTravelCompanion(seeded.charId, 'lantern-heron'));
  assert.equal(switchFight.code, 'in_encounter');
  assert.equal(travelFight.code, 'in_encounter');
  assert.equal(switchFight.message, travelFight.message, 'same honest error as travel');
  assert.equal(travelCompanionsFor(seeded.charId).activeId, 'mossback', 'active stayed unchanged');
  run('DELETE FROM encounters WHERE char_id = ?', seeded.charId);

  const runId = `run-${seeded.charId}`;
  run(
    `INSERT INTO dungeon_runs
       (id, dungeon_id, world_id, party_id, leader_char_id, rooms_json, room_index, rooms_cleared,
        status, started_at, updated_at, ended_at, cleared_at)
     VALUES (?, 'old-watchtower', 'verdant-frontier', NULL, ?, '[]', 0, 0, 'active', ?, ?, NULL, NULL)`,
    runId,
    seeded.charId,
    NOW,
    NOW,
  );
  run(
    'INSERT INTO dungeon_run_participants (run_id, char_id, active, joined_at) VALUES (?, ?, 1, ?)',
    runId,
    seeded.charId,
    NOW,
  );
  const travelDungeon = errorOf(() => travel(seeded.charId, 'old-watchtower'));
  const switchDungeon = errorOf(() => activateTravelCompanion(seeded.charId, 'lantern-heron'));
  assert.equal(switchDungeon.code, 'dungeon_locked');
  assert.equal(travelDungeon.code, 'dungeon_locked');
  assert.equal(switchDungeon.message, travelDungeon.message, 'same dungeon lock as travel');
  assert.equal(travelCompanionsFor(seeded.charId).activeId, 'mossback', 'active stayed unchanged');
});

test('a cosmetic mount grants no unlock or discount and is untouched by companion switching', () => {
  const seeded = seedCharacter({ worldId: 'crossroads', locationId: 'nexus-plaza', stamina: 80 });
  equipCosmeticMount(seeded, 'star-moth');
  const plainQuote = travelStaminaQuote(seeded.charId, 7);
  assert.equal(plainQuote.baseCost, 11);
  assert.equal(plainQuote.staminaCost, 11, 'the cosmetic mount cuts nothing');
  assert.equal(plainQuote.companionId, null);
  const roster = travelCompanionsFor(seeded.charId);
  assert.equal(roster.activeId, null);
  assert.equal(roster.roster.every((entry) => !entry.owned), true, 'a cosmetic mount unlocks nothing');
  assert.equal(activeTravelCompanionFor(seeded.charId), null);

  claimQuest(seeded.charId, 'rootmother-rite');
  claimQuest(seeded.charId, 'paper-cull');
  unlockTravelCompanion(seeded.charId, 'mossback');
  unlockTravelCompanion(seeded.charId, 'lantern-heron');
  activateTravelCompanion(seeded.charId, 'mossback');
  activateTravelCompanion(seeded.charId, 'lantern-heron');
  const equipped = all<{ slot: string; cosmetic_id: string }>(
    'SELECT slot, cosmetic_id FROM cosmetic_equipped WHERE character_id = ?',
    seeded.charId,
  );
  assert.deepEqual(
    equipped.map((row) => ({ slot: row.slot, cosmetic_id: row.cosmetic_id })),
    [{ slot: 'mount', cosmetic_id: 'star-moth' }],
  );
  const owned = one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = 'star-moth'",
    seeded.userId,
  );
  assert.equal(owned!.n, 1);
  const state = buildState(seeded.charId);
  assert.equal(state.cosmetics.equipped.find((entry) => entry.slot === 'mount')?.name, 'Star Moth');
  assert.equal(state.character.activeTravelCompanion?.name, 'Lantern Heron');
});

test('existing characters start with no companion and lose nothing; migration 0058 rolls back cleanly', () => {
  const seeded = seedCharacter({ stamina: 80, gold: 1000 });
  equipCosmeticMount(seeded, 'star-moth');
  const roster = travelCompanionsFor(seeded.charId);
  assert.equal(roster.activeId, null);
  assert.equal(roster.roster.every((entry) => !entry.owned && !entry.active), true);
  assert.equal(loadCharacterOrThrow(seeded.charId).gold, 1000);
  assert.equal(loadCharacterOrThrow(seeded.charId).stamina, 80);
  assert.equal(travelStaminaQuote(seeded.charId, 4).staminaCost, 8, 'an old character keeps the old price');

  // The additive migration removes only its own table on rollback and leaves
  // existing characters and cosmetic rows in place when it is applied again.
  const mem = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
  try {
    applyMigrations(mem);
    assert.equal(migrationStatus(mem).current, '0058');
    mem.prepare(
      'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run('u-old', 'Old Timer', 'old timer', 'scrypt$test', NOW);
    mem.prepare(
      `INSERT INTO characters
         (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
          hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
       VALUES ('c-old', 'u-old', 'Old Timer', 'old timer', 'human', 'crossroads', 'wanderer', 'neutral', '{}',
               100, 40, 40, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    ).run(NOW, NOW);
    mem.prepare(
      'INSERT INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, ?)',
    ).run('u-old', 'star-moth', NOW, 1600);
    mem.prepare(
      'INSERT INTO cosmetic_equipped (character_id, slot, cosmetic_id, equipped_at) VALUES (?, ?, ?, ?)',
    ).run('c-old', 'mount', 'star-moth', NOW);
    assert.equal(rollbackMigration(mem), '0058');
    assert.equal(migrationStatus(mem).current, '0057');
    const stillChar = mem.prepare("SELECT COUNT(*) AS n FROM characters WHERE id = 'c-old'").get() as { n: number };
    assert.equal(stillChar.n, 1);
    const stillCos = mem.prepare('SELECT COUNT(*) AS n FROM cosmetic_equipped').get() as { n: number };
    assert.equal(stillCos.n, 1, 'rollback leaves cosmetic equipment alone');
    const applied = applyMigrations(mem);
    assert.deepEqual(applied.applied, ['0058']);
    assert.equal(migrationStatus(mem).current, '0058');
    const rows = mem.prepare('SELECT COUNT(*) AS n FROM character_travel_companions').get() as { n: number };
    assert.equal(rows.n, 0, 'existing characters start with no travel companions');
    const cosAfter = mem.prepare('SELECT COUNT(*) AS n FROM cosmetic_equipped').get() as { n: number };
    assert.equal(cosAfter.n, 1, 'reapply leaves cosmetic equipment alone');
  } finally {
    mem.close();
  }
});

test('profile shows the active travel companion and withholds it for a blocked pair', () => {
  const target = seedCharacter();
  claimQuest(target.charId, 'rootmother-rite');
  unlockTravelCompanion(target.charId, 'mossback');
  activateTravelCompanion(target.charId, 'mossback');
  const viewer = seedCharacter();
  assert.equal(travelCompanionName(profileByName(target.name)), 'Mossback');
  assert.equal(travelCompanionName(profileByName(viewer.charId, target.name)), 'Mossback');
  blockPlayer(viewer.charId, target.name);
  const blocked = profileByName(viewer.charId, target.name);
  assert.equal(blocked.travelCompanion, null, 'a blocked pair does not learn the active companion');
  assert.equal(blocked.world, '', 'blocked always hides the world');
  assert.equal(blocked.location, '', 'blocked always hides the location');
  assert.equal(travelCompanionName(profileByName(target.name)), 'Mossback', 'public view still shows it');
});

function travelCompanionName(profile: { travelCompanion: { name: string } | null }): string | null {
  return profile.travelCompanion?.name ?? null;
}

test('combat, experience, gold and loot modules never read travel-companion state', () => {
  const dir = join(import.meta.dirname, '..', 'server', 'game');
  const allowed = new Set(['travelcompanions.ts', 'world.ts', 'state.ts', 'social.ts']);
  const files = readdirSync(dir).filter((name) => name.endsWith('.ts') && !allowed.has(name));
  for (const required of ['combat.ts', 'partycombat.ts', 'loot.ts', 'progression.ts']) {
    assert.ok(files.includes(required), `${required} is covered by the scan`);
  }
  for (const file of files) {
    const source = readFileSync(join(dir, file), 'utf8');
    assert.equal(
      /travel[_-]?companion/i.test(source),
      false,
      `${file} must not read travel-companion state`,
    );
    assert.equal(
      /character_travel_companions/.test(source),
      false,
      `${file} must not read the travel-companion table`,
    );
  }
  // Functional companion check: stats are byte-for-byte identical with or without an active companion.
  const plain = seedCharacter();
  const mounted = seedCharacter();
  claimQuest(mounted.charId, 'paper-cull');
  unlockTravelCompanion(mounted.charId, 'lantern-heron');
  activateTravelCompanion(mounted.charId, 'lantern-heron');
  assert.deepEqual(derivedFor(loadCharacterOrThrow(mounted.charId)), derivedFor(loadCharacterOrThrow(plain.charId)));
});

test('the roster, map and profiles print earned counts, conditions, effects and discounts', () => {
  const character = readFileSync(new URL('../web/src/panels/Character.tsx', import.meta.url), 'utf8');
  assert.ok(
    character.includes('.filter((entry) => entry.owned).length} of ${state.travelCompanions.roster.length} earned'),
    'the earned count stays visible while a companion is active',
  );
  assert.ok(character.includes("state.travelCompanions.active ? ` · ${state.travelCompanions.active.name} active` : ''"));
  assert.ok(character.includes("entry.conditionMet ? 'Unlock' : 'Locked'"), 'locked cards say why they cannot unlock');
  assert.ok(character.includes('entry.staminaDiscountPct}% less travel stamina'), 'each card prints its effect');
  assert.ok(character.includes('/api/travel-companions/${entry.id}/unlock'));
  assert.ok(character.includes('/api/travel-companions/${entry.id}/activate'));

  const explore = readFileSync(new URL('../web/src/panels/Explore.tsx', import.meta.url), 'utf8');
  assert.ok(explore.includes('staminaDiscountPct}% less travel stamina after Wayfarer.'), 'routes print the discount');
  assert.ok(explore.includes('none active. Unlock or switch one on the Character sheet.'), 'no companion says so');

  for (const file of ['Rankings.tsx', 'Social.tsx']) {
    const source = readFileSync(new URL(`../web/src/panels/${file}`, import.meta.url), 'utf8');
    assert.ok(source.includes('profile.travelCompanion'), `${file} reads the active companion`);
    assert.ok(
      source.includes('profile.travelCompanion.staminaDiscountPct}% less travel stamina after Wayfarer.'),
      `${file} prints the printed discount`,
    );
  }
});
