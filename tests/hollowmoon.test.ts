/**
 * The Hollow Moon: the Moonfall Shrine chain, its merchant and its origin.
 *
 * The moon window opened on 19 August 2026, so the door answers on power alone.
 * The new chain starts after the shipped pair, runs in one order, gathers from
 * the marsh shallows, pays 205 reputation on top of the blade quest's 150, and
 * keeps the crater boss behind its own step. A new character still cannot wake
 * in a world an operator has held closed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { createCharacter } from '../server/game/creation.ts';
import { holdWorld, resetWorldWindow, worldIsOpen } from '../server/game/cadence.ts';
import { windowOpensAt } from '../server/content/cadence.ts';
import { ORIGINS } from '../server/content/species.ts';
import {
  acceptQuest,
  activeQuestViews,
  availableQuests,
  claimQuest,
  progressQuestObjectives,
} from '../server/game/quests.ts';
import { gather, travel } from '../server/game/world.ts';
import { HttpError } from '../server/errors.ts';

const NOW = Date.UTC(2026, 11, 9, 12);
let seq = 0;

function tag(): string {
  seq += 1;
  return `${Math.random().toString(36).slice(2, 8)}-${seq}`;
}

function seedUser(id: string, name: string): void {
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    id,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
}

function seedCharacter(
  level: number,
  power: number,
  gold = 1000,
  worldId = 'hollow-moon',
  locationId = 'wisteria-road',
  faction: string | null = 'moonfall-shrine',
): string {
  const key = tag();
  const userId = `u-moon-${key}`;
  const charId = `c-moon-${key}`;
  const name = `Moon Tester ${seq}`;
  seedUser(userId, name);
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json,
        hp, energy, stamina, power, gold, world_id, location_id, talent, physique, bloodline, faction,
        faction_rank, faction_rep, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'hollow-moon', 'street-orphan', 'balance', ?, '{"str":12,"dex":12,"agi":12,"vit":12,"int":12,"wis":12,"per":12,"cha":12,"wil":12,"end":12}',
             400, 400, 400, ?, ?, ?, ?, 'gifted', 'sturdy', 'common', ?,
             0, 0, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    level,
    power,
    gold,
    worldId,
    locationId,
    faction,
    NOW,
    NOW,
  );
  return charId;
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

/** Refills the pools so a long walk is not a stamina test. */
function topUp(charId: string): void {
  // A claim re-derives power from bare attributes, so keep the gate met.
  run('UPDATE characters SET hp = 9999, energy = 9999, stamina = 9999, power = MAX(power, 540) WHERE id = ?', charId);
}

/** The status of a taken quest: `active`, `complete`, `claimed`, or `missing`. */
function questState(charId: string, questId: string): string {
  const entry = activeQuestViews(charId).find((view) => view.id === questId);
  return entry ? entry.status : 'missing';
}

test('the moon gate asks for 540 power, and its window has already opened', () => {
  assert.equal(windowOpensAt(-2), Date.UTC(2026, 7, 19), 'the moon window is 19 Aug 2026');
  assert.ok(worldIsOpen('hollow-moon'), 'the moon window is open');

  const charId = seedCharacter(30, 539, 1000, 'crossroads', 'nexus-plaza', null);
  assert.equal(
    codeOf(() => travel(charId, 'wisteria-road')),
    'power_gate',
    '539 power is not enough',
  );

  run('UPDATE characters SET power = 540 WHERE id = ?', charId);
  topUp(charId);
  const arrival = travel(charId, 'wisteria-road');
  assert.equal(arrival.location.id, 'wisteria-road');
  assert.equal(loadCharacterOrThrow(charId).worldId, 'hollow-moon');
});

test('a level-thirty character walks the extended moon chain in order', () => {
  const charId = seedCharacter(30, 540);
  let char = loadCharacterOrThrow(charId);

  // Aoi stands on Wisteria Road. The shipped pair comes first, and the new
  // chain names the last of it as its prerequisite.
  const offers = availableQuests(char);
  assert.ok(
    offers.find((offer) => offer.id === 'moonlit-hunt'),
    'Aoi offers the shipped hunt',
  );
  assert.equal(
    offers.find((offer) => offer.id === 'moon-marsh')!.locked,
    'Requires: Echo of the Final Blade',
    'the new chain waits on the blade',
  );
  assert.equal(offers.find((offer) => offer.id === 'moon-bells')!.locked, 'Requires: What the Water Drains Into');
  assert.equal(offers.find((offer) => offer.id === 'moon-crater')!.locked, 'Requires: Good Manners for Oni');

  // The shipped hunt: four oni, no reputation.
  acceptQuest(char, 'moonlit-hunt');
  progressQuestObjectives(charId, 'kill', 'oni-brute', 4);
  const hunted = claimQuest(loadCharacterOrThrow(charId), 'moonlit-hunt');
  assert.equal(hunted.reputation, 0, 'the hunt pays no reputation');

  // The shipped blade: the boss, worth 150 to the shrine.
  acceptQuest(loadCharacterOrThrow(charId), 'echo-blade');
  progressQuestObjectives(charId, 'boss', 'moonfall-oni', 1);
  const blade = claimQuest(loadCharacterOrThrow(charId), 'echo-blade');
  assert.equal(blade.reputation, 150);
  assert.equal(loadCharacterOrThrow(charId).factionRep, 150, 'the blade starts the shrine ledger');

  // Step one: walk the marsh and gather its shards.
  acceptQuest(loadCharacterOrThrow(charId), 'moon-marsh');
  topUp(charId);
  travel(charId, 'blooded-marsh');
  let tries = 0;
  while (questState(charId, 'moon-marsh') === 'active' && tries < 8) {
    topUp(charId);
    gather(charId, 'void-shard');
    tries += 1;
  }
  assert.equal(questState(charId, 'moon-marsh'), 'complete', 'the marsh shards credit the gather objective');
  const marsh = claimQuest(loadCharacterOrThrow(charId), 'moon-marsh');
  assert.ok(marsh.xp >= 1500, 'the marsh step pays its experience');
  assert.ok(marsh.gold >= 600);
  assert.equal(marsh.reputation, 40);

  // Step two: three oni in the den.
  topUp(charId);
  travel(charId, 'wisteria-road');
  acceptQuest(loadCharacterOrThrow(charId), 'moon-bells');
  progressQuestObjectives(charId, 'kill', 'oni-brute', 3);
  assert.equal(questState(charId, 'moon-bells'), 'complete', 'the oni kills credit the step');
  const bells = claimQuest(loadCharacterOrThrow(charId), 'moon-bells');
  assert.equal(bells.items.length, 1, 'the oni step pays a greater potion');
  assert.equal(bells.reputation, 55);

  // The crater waits on the bells, and a boss before the quest counts for nothing.
  progressQuestObjectives(charId, 'boss', 'moonfall-oni', 1);
  assert.equal(questState(charId, 'moon-crater'), 'missing', 'a boss before the quest counts for nothing');

  acceptQuest(loadCharacterOrThrow(charId), 'moon-crater');
  topUp(charId);
  travel(charId, 'moonfall-shrine');
  progressQuestObjectives(charId, 'boss', 'moonfall-oni', 1);
  assert.equal(questState(charId, 'moon-crater'), 'complete', 'the boss kill credits the finale');
  const crater = claimQuest(loadCharacterOrThrow(charId), 'moon-crater');
  assert.ok(crater.xp >= 2600, 'the finale pays its experience');
  assert.ok(crater.gold >= 1040);
  assert.equal(crater.reputation, 110);
  assert.equal(crater.title, 'Moonfall-Keeper');

  char = loadCharacterOrThrow(charId);
  assert.equal(char.faction, 'moonfall-shrine');
  assert.equal(char.factionRep, 355, 'the shipped blade plus the new chain is worth 355 reputation');
  assert.ok(char.factionRank >= 1, 'the chain reaches the second rank');
  assert.ok(char.titles.includes('Moonfall-Keeper'));
});

test('a new character cannot wake in the moon while an operator holds it closed', () => {
  const key = tag();
  const userId = `u-moon-origin-${key}`;
  const letters = key
    .replace(/[^a-z]/g, '')
    .padEnd(5, 'x')
    .slice(0, 5);
  const name = `Moonborn ${letters}`;
  seedUser(userId, name);

  const origin = ORIGINS.find((entry) => entry.id === 'hollow-moon');
  assert.ok(origin, 'the moon origin resolves');
  assert.equal(
    origin!.description,
    'You grew up under a moon with a hole in it, and learned to read the schedule of what comes down.',
  );
  assert.equal(origin!.perk, '+1 Perception');
  assert.equal(origin!.gold, 40);

  // The window is already open, so an operator hold is the only closed state
  // left to test. The reset returns the world to its own schedule.
  const admin = 'c-moon-origin-admin';
  holdWorld('hollow-moon', 24, admin);
  try {
    assert.equal(
      codeOf(() =>
        createCharacter(userId, {
          name,
          species: 'human',
          origin: 'hollow-moon',
          background: 'street-orphan',
          alignment: 'balance',
          attributes: {},
        }),
      ),
      'world_closed',
      'a held moon refuses a spawn',
    );
  } finally {
    resetWorldWindow('hollow-moon', admin);
  }

  const created = createCharacter(userId, {
    name,
    species: 'human',
    origin: 'hollow-moon',
    background: 'street-orphan',
    alignment: 'balance',
    attributes: {},
  });
  assert.equal(created.origin, 'hollow-moon');
  assert.equal(created.worldId, 'hollow-moon');
  assert.equal(created.locationId, 'wisteria-road', 'the character wakes on Wisteria Road');
});
