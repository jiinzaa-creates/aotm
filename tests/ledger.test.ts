/**
 * The Ledger of Lights: the Glass Coast chain, its registrar and its origin.
 *
 * Rules under test are the ones a level-twelve player meets on the coast: the
 * registrar's five steps run in one order, gathering from a resource node
 * credits a gather objective, reputation accrues per claim, the Wreckmaster
 * quest waits on both chains, and a new character cannot wake in a world that
 * is still closed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { createCharacter } from '../server/game/creation.ts';
import { openWorldNow, resetWorldWindow } from '../server/game/cadence.ts';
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

function seedCoastCharacter(level: number): string {
  const key = tag();
  const userId = `u-ledger-${key}`;
  const charId = `c-ledger-${key}`;
  const name = `Ledger Tester ${seq}`;
  seedUser(userId, name);
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json,
        hp, energy, stamina, power, world_id, location_id, talent, physique, bloodline, faction,
        faction_rank, faction_rep, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'glass-coast', 'street-orphan', 'balance', ?, '{"str":12,"dex":12,"agi":12,"vit":12,"int":12,"wis":12,"per":12,"cha":12,"wil":12,"end":12}',
             400, 400, 400, 400, 'glass-coast', 'mirror-harbour', 'gifted', 'sturdy', 'common', 'light-ledger',
             0, 0, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    level,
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
  run('UPDATE characters SET hp = 9999, energy = 9999, stamina = 9999 WHERE id = ?', charId);
}

/** The status of a taken quest: `active`, `complete`, `claimed`, or `missing`. */
function questState(charId: string, questId: string): string {
  const entry = activeQuestViews(charId).find((view) => view.id === questId);
  return entry ? entry.status : 'missing';
}

test('a level-twelve character walks the Ledger chain in order', () => {
  const charId = seedCoastCharacter(12);
  let char = loadCharacterOrThrow(charId);

  // Sella stands at Mirror Harbour. The first step is open; every later step
  // names the quest that must be finished first.
  const offers = availableQuests(char);
  const first = offers.find((offer) => offer.id === 'ledger-arrival');
  assert.ok(first, 'the registrar offers the first step at Mirror Harbour');
  assert.equal(first!.locked, undefined, 'a level-twelve character can take the first step');
  assert.equal(offers.find((offer) => offer.id === 'ledger-iron')!.locked, 'Requires: What the Coast Took');
  assert.equal(offers.find((offer) => offer.id === 'ledger-drones')!.locked, 'Requires: Iron for the Hooks');
  assert.equal(offers.find((offer) => offer.id === 'ledger-ember')!.locked, 'Requires: Things That Cut');
  assert.equal(offers.find((offer) => offer.id === 'ledger-hooks')!.locked, 'Requires: An Ember for the Lamp');

  // Step one: walk to The Landing.
  acceptQuest(char, 'ledger-arrival');
  topUp(charId);
  travel(charId, 'the-landing');
  const paidOne = claimQuest(loadCharacterOrThrow(charId), 'ledger-arrival');
  assert.ok(paidOne.xp >= 350, 'the first step pays its experience');
  assert.equal(paidOne.gold, 140);
  assert.equal(paidOne.reputation, 20);

  // Step two: three measures of iron, gathered from the node at The Landing.
  topUp(charId);
  travel(charId, 'mirror-harbour');
  acceptQuest(loadCharacterOrThrow(charId), 'ledger-iron');
  topUp(charId);
  travel(charId, 'the-landing');
  let tries = 0;
  while (questState(charId, 'ledger-iron') === 'active' && tries < 6) {
    gather(charId, 'iron-ore');
    tries += 1;
  }
  assert.equal(questState(charId, 'ledger-iron'), 'complete', 'gathering at the node credits the gather objective');
  const paidTwo = claimQuest(loadCharacterOrThrow(charId), 'ledger-iron');
  assert.ok(paidTwo.xp >= 500, 'the second step pays its experience');
  assert.equal(paidTwo.gold, 200);
  assert.equal(paidTwo.reputation, 25);

  // Step three: three razor drones on the flats.
  topUp(charId);
  travel(charId, 'mirror-harbour');
  acceptQuest(loadCharacterOrThrow(charId), 'ledger-drones');
  progressQuestObjectives(charId, 'kill', 'razor-drone', 3);
  const paidThree = claimQuest(loadCharacterOrThrow(charId), 'ledger-drones');
  assert.ok(paidThree.xp >= 800, 'the third step pays its experience');
  assert.equal(paidThree.reputation, 40);

  // Step four: climb to the lamp and gather two embers there.
  topUp(charId);
  travel(charId, 'the-landing');
  topUp(charId);
  travel(charId, 'mirror-harbour');
  acceptQuest(loadCharacterOrThrow(charId), 'ledger-ember');
  topUp(charId);
  travel(charId, 'the-landing');
  topUp(charId);
  travel(charId, 'lamp-of-hours');
  tries = 0;
  while (questState(charId, 'ledger-ember') === 'active' && tries < 6) {
    gather(charId, 'spirit-ember');
    tries += 1;
  }
  assert.equal(questState(charId, 'ledger-ember'), 'complete', 'the lamp embers credit the gather objective');
  const paidFour = claimQuest(loadCharacterOrThrow(charId), 'ledger-ember');
  assert.ok(paidFour.xp >= 950, 'the fourth step pays its experience');
  assert.equal(paidFour.items.length, 1, 'the fourth step pays a potion');
  assert.equal(paidFour.reputation, 40);

  // Step five: four scavengers, then the mouth of the trench.
  topUp(charId);
  travel(charId, 'the-landing');
  topUp(charId);
  travel(charId, 'mirror-harbour');
  char = loadCharacterOrThrow(charId);
  const repBefore = char.factionRep;
  acceptQuest(char, 'ledger-hooks');
  progressQuestObjectives(charId, 'kill', 'scrap-scavenger', 4);
  topUp(charId);
  travel(charId, 'the-landing');
  topUp(charId);
  travel(charId, 'glass-flats');
  topUp(charId);
  travel(charId, 'wrecker-trench');
  const paidFive = claimQuest(loadCharacterOrThrow(charId), 'ledger-hooks');
  assert.ok(paidFive.xp >= 1200, 'the last step pays its experience');
  assert.equal(paidFive.gold, 480);
  assert.equal(paidFive.reputation, 60);
  char = loadCharacterOrThrow(charId);
  assert.equal(char.factionRep, repBefore + 60, 'reputation accrues to the ledger');
  assert.equal(char.factionRep, 185, 'the whole chain is worth 185');
  assert.ok(char.factionRank >= 1, 'the chain reaches the second rank');

  // The Wreckmaster quest waits on both chains.
  topUp(charId);
  travel(charId, 'glass-flats');
  topUp(charId);
  travel(charId, 'the-landing');
  topUp(charId);
  travel(charId, 'lamp-of-hours');
  char = loadCharacterOrThrow(charId);
  const hoardBefore = availableQuests(char).find((offer) => offer.id === 'wrecker-hoard');
  assert.ok(hoardBefore, 'Keeper Wick offers the hoard');
  assert.equal(hoardBefore!.locked, 'Requires: Lights for the Ledger');
  assert.equal(
    codeOf(() => acceptQuest(loadCharacterOrThrow(charId), 'wrecker-hoard')),
    'prereq',
    'the hoard cannot be taken before both chains',
  );

  acceptQuest(loadCharacterOrThrow(charId), 'glass-lights');
  progressQuestObjectives(charId, 'kill', 'scrap-scavenger', 2);
  progressQuestObjectives(charId, 'visit', 'glass-flats', 1);
  claimQuest(loadCharacterOrThrow(charId), 'glass-lights');

  const opened = availableQuests(loadCharacterOrThrow(charId)).find((offer) => offer.id === 'wrecker-hoard');
  assert.ok(opened, 'the hoard is still offered');
  assert.equal(opened!.locked, undefined, 'both chains open the hoard');
});

test('a new character cannot wake in a world that is still closed', () => {
  const key = tag();
  const userId = `u-ledger-origin-${key}`;
  const letters = key
    .replace(/[^a-z]/g, '')
    .padEnd(5, 'x')
    .slice(0, 5);
  const name = `Bellborn ${letters}`;
  seedUser(userId, name);

  assert.equal(
    codeOf(() =>
      createCharacter(userId, {
        name,
        species: 'human',
        origin: 'bell-orchard',
        background: 'street-orphan',
        alignment: 'balance',
        attributes: {},
      }),
    ),
    'world_closed',
    'the orchard refuses a spawn before its window',
  );

  // An operator can open the orchard early. Then the same origin is allowed, and
  // the window goes back the way it was so later suites see it closed.
  const admin = 'c-ledger-admin';
  openWorldNow('bell-orchard', admin);
  try {
    const created = createCharacter(userId, {
      name,
      species: 'human',
      origin: 'bell-orchard',
      background: 'street-orphan',
      alignment: 'balance',
      attributes: {},
    });
    assert.equal(created.origin, 'bell-orchard');
    assert.equal(created.worldId, 'bell-orchard');
    assert.equal(created.locationId, 'orchard-yard', 'the character wakes at the orchard hub');
  } finally {
    resetWorldWindow('bell-orchard', admin);
  }
});
