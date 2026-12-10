/**
 * The Bell Orchard: the Row-Keepers chain, its yard and its origin.
 *
 * Rules under test are the ones a level-fourteen player meets in the orchard:
 * the power gate opens before the window can be crossed, the six steps run in
 * one order, gathering from a row node credits a gather objective, reputation
 * accrues per claim to 275, the Graft-Mother quest waits on the vault, and a
 * new character cannot wake in a world that is still closed.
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

function seedCharacter(
  level: number,
  power: number,
  gold = 1000,
  worldId = 'bell-orchard',
  locationId = 'orchard-yard',
): string {
  const key = tag();
  const userId = `u-orchard-${key}`;
  const charId = `c-orchard-${key}`;
  const name = `Orchard Tester ${seq}`;
  seedUser(userId, name);
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json,
        hp, energy, stamina, power, gold, world_id, location_id, talent, physique, bloodline, faction,
        faction_rank, faction_rep, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'bell-orchard', 'street-orphan', 'balance', ?, '{"str":12,"dex":12,"agi":12,"vit":12,"int":12,"wis":12,"per":12,"cha":12,"wil":12,"end":12}',
             400, 400, 400, ?, ?, ?, ?, 'gifted', 'sturdy', 'common', 'row-keepers',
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

test('the orchard gate asks for 340 power and the calendar window opens first', () => {
  const charId = seedCharacter(14, 339, 1000, 'crossroads', 'nexus-plaza');

  // The window is still closed, so the door refuses on the calendar before power.
  assert.equal(
    codeOf(() => travel(charId, 'orchard-yard')),
    'world_closed',
    'the orchard is closed until its window',
  );

  const admin = 'c-orchard-admin';
  openWorldNow('bell-orchard', admin);
  try {
    topUp(charId);
    assert.equal(
      codeOf(() => travel(charId, 'orchard-yard')),
      'power_gate',
      '339 power is not enough',
    );

    run('UPDATE characters SET power = 340 WHERE id = ?', charId);
    topUp(charId);
    const arrival = travel(charId, 'orchard-yard');
    assert.equal(arrival.location.id, 'orchard-yard');
    assert.equal(loadCharacterOrThrow(charId).worldId, 'bell-orchard');
  } finally {
    // Put the window back so later suites see the orchard closed again.
    run('UPDATE characters SET world_id = ?, location_id = ? WHERE id = ?', 'crossroads', 'nexus-plaza', charId);
    resetWorldWindow('bell-orchard', admin);
  }
});

test('a level-fourteen character walks the Row-Keepers chain in order', () => {
  const charId = seedCharacter(14, 340);
  let char = loadCharacterOrThrow(charId);

  // Wren stands in the yard. The first step is open; every later step names
  // the quest that must be finished first.
  const offers = availableQuests(char);
  const first = offers.find((offer) => offer.id === 'rows-arrival');
  assert.ok(first, 'Wren offers the first step at the Orchard Yard');
  assert.equal(first!.locked, undefined, 'a level-fourteen character can take the first step');
  assert.equal(offers.find((offer) => offer.id === 'rows-wights')!.locked, 'Requires: The Well Answers');
  assert.equal(offers.find((offer) => offer.id === 'rows-iron')!.locked, 'Requires: Cuttings With Opinions');
  assert.equal(offers.find((offer) => offer.id === 'rows-borers')!.locked, 'Requires: Iron for the Ties');
  assert.equal(offers.find((offer) => offer.id === 'rows-vault')!.locked, 'Requires: The Note Inside');
  assert.equal(offers.find((offer) => offer.id === 'rows-mother')!.locked, 'Requires: The Year With Your Name');

  // Step one: walk the first row.
  acceptQuest(char, 'rows-arrival');
  topUp(charId);
  travel(charId, 'the-rows');
  const paidOne = claimQuest(loadCharacterOrThrow(charId), 'rows-arrival');
  assert.ok(paidOne.xp >= 400, 'the first step pays its experience');
  assert.equal(paidOne.gold, 160);
  assert.equal(paidOne.reputation, 20);

  // Step two: three wights. Wren works from the yard, so walk back first.
  topUp(charId);
  travel(charId, 'orchard-yard');
  acceptQuest(loadCharacterOrThrow(charId), 'rows-wights');
  progressQuestObjectives(charId, 'kill', 'orchard-wight', 3);
  assert.equal(questState(charId, 'rows-wights'), 'complete', 'killing wights credits the kill objective');
  const paidTwo = claimQuest(loadCharacterOrThrow(charId), 'rows-wights');
  assert.ok(paidTwo.xp >= 650, 'the second step pays its experience');
  assert.equal(paidTwo.reputation, 30);

  // Step three: three measures of iron, gathered from the rows.
  acceptQuest(loadCharacterOrThrow(charId), 'rows-iron');
  topUp(charId);
  travel(charId, 'the-rows');
  let tries = 0;
  while (questState(charId, 'rows-iron') === 'active' && tries < 8) {
    topUp(charId);
    gather(charId, 'iron-ore');
    tries += 1;
  }
  assert.equal(questState(charId, 'rows-iron'), 'complete', 'gathering in the rows credits the gather objective');
  const paidThree = claimQuest(loadCharacterOrThrow(charId), 'rows-iron');
  assert.ok(paidThree.xp >= 800, 'the third step pays its experience');
  assert.equal(paidThree.reputation, 35);

  // Step four: three borers.
  topUp(charId);
  travel(charId, 'orchard-yard');
  acceptQuest(loadCharacterOrThrow(charId), 'rows-borers');
  progressQuestObjectives(charId, 'kill', 'bell-borer', 3);
  const paidFour = claimQuest(loadCharacterOrThrow(charId), 'rows-borers');
  assert.ok(paidFour.xp >= 1000, 'the fourth step pays its experience');
  assert.equal(paidFour.items.length, 1, 'the fourth step pays a potion');
  assert.equal(paidFour.reputation, 45);

  // Step five: descend into the vault and gather two embers there.
  topUp(charId);
  travel(charId, 'the-rows');
  topUp(charId);
  travel(charId, 'orchard-yard');
  acceptQuest(loadCharacterOrThrow(charId), 'rows-vault');
  topUp(charId);
  travel(charId, 'bell-vault');
  tries = 0;
  while (questState(charId, 'rows-vault') === 'active' && tries < 8) {
    topUp(charId);
    gather(charId, 'spirit-ember');
    tries += 1;
  }
  assert.equal(questState(charId, 'rows-vault'), 'complete', 'the vault embers credit the gather objective');
  const paidFive = claimQuest(loadCharacterOrThrow(charId), 'rows-vault');
  assert.ok(paidFive.xp >= 1200, 'the fifth step pays its experience');
  assert.equal(paidFive.reputation, 55);

  // The finale waits on the vault, and the boss objective only counts once it
  // has been taken.
  topUp(charId);
  travel(charId, 'the-rows');
  topUp(charId);
  travel(charId, 'orchard-yard');
  char = loadCharacterOrThrow(charId);
  const motherBefore = availableQuests(char).find((offer) => offer.id === 'rows-mother');
  assert.ok(motherBefore, 'Wren offers the finale');
  assert.equal(motherBefore!.locked, undefined, 'the vault claim unlocks the finale');
  progressQuestObjectives(charId, 'boss', 'graft-mother', 1);
  assert.equal(questState(charId, 'rows-mother'), 'missing', 'a boss before the quest counts for nothing');

  acceptQuest(char, 'rows-mother');
  topUp(charId);
  travel(charId, 'the-rows');
  topUp(charId);
  travel(charId, 'graft-heart');
  progressQuestObjectives(charId, 'boss', 'graft-mother', 1);
  assert.equal(questState(charId, 'rows-mother'), 'complete', 'the boss kill credits the finale');
  const paidSix = claimQuest(loadCharacterOrThrow(charId), 'rows-mother');
  assert.ok(paidSix.xp >= 1900, 'the finale pays its experience');
  assert.equal(paidSix.gold, 760);
  assert.equal(paidSix.reputation, 90);
  assert.equal(paidSix.title, 'Bell-Taker');
  char = loadCharacterOrThrow(charId);
  assert.equal(char.factionRep, 275, 'the whole chain is worth 275 reputation');
  assert.equal(char.faction, 'row-keepers');
  assert.ok(char.factionRank >= 1, 'the chain reaches the second rank');
  assert.ok(char.titles.includes('Bell-Taker'));
});

test('a new character cannot wake in the orchard before its window', () => {
  const key = tag();
  const userId = `u-orchard-origin-${key}`;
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

  // An operator can open the orchard early. Then the same origin is allowed,
  // and the window goes back the way it was so later suites see it closed.
  const admin = 'c-orchard-origin-admin';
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
