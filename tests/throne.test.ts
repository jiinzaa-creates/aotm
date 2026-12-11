/**
 * The Throne of Eternity: the Patient Court chain, its merchant and its origin.
 *
 * The throne window opened on 11 November 2026, so the door answers on power
 * alone. The four steps run in one order from the First Gate, the gallery is
 * read twice, the boss waits on the empty plinth, and the chain pays 320
 * reputation. A new character still cannot wake in a world an operator held.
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
  gold = 2000,
  worldId = 'throne-eternity',
  locationId = 'first-gate',
  faction: string | null = 'the-patient-court',
): string {
  const key = tag();
  const userId = `u-throne-${key}`;
  const charId = `c-throne-${key}`;
  const name = `Throne Tester ${seq}`;
  seedUser(userId, name);
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json,
        hp, energy, stamina, power, gold, world_id, location_id, talent, physique, bloodline, faction,
        faction_rank, faction_rep, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'throne-eternity', 'street-orphan', 'balance', ?, '{"str":12,"dex":12,"agi":12,"vit":12,"int":12,"wis":12,"per":12,"cha":12,"wil":12,"end":12}',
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
  run('UPDATE characters SET hp = 9999, energy = 9999, stamina = 9999, power = MAX(power, 900) WHERE id = ?', charId);
}

/** The status of a taken quest: `active`, `complete`, `claimed`, or `missing`. */
function questState(charId: string, questId: string): string {
  const entry = activeQuestViews(charId).find((view) => view.id === questId);
  return entry ? entry.status : 'missing';
}

test('the throne gate asks for 900 power, and its window has already opened', () => {
  assert.equal(windowOpensAt(0), Date.UTC(2026, 10, 11), 'the throne window is 11 Nov 2026');
  assert.ok(worldIsOpen('throne-eternity'), 'the throne window is open');

  const charId = seedCharacter(44, 899, 2000, 'crossroads', 'nexus-plaza', null);
  assert.equal(
    codeOf(() => travel(charId, 'first-gate')),
    'power_gate',
    '899 power is not enough',
  );

  run('UPDATE characters SET power = 900 WHERE id = ?', charId);
  topUp(charId);
  const arrival = travel(charId, 'first-gate');
  assert.equal(arrival.location.id, 'first-gate');
  assert.equal(loadCharacterOrThrow(charId).worldId, 'throne-eternity');
});

test('a level-forty-four character walks the Patient Court chain in order', () => {
  const charId = seedCharacter(44, 900);
  let char = loadCharacterOrThrow(charId);

  // The Herald stands at the First Gate and offers one path.
  const offers = availableQuests(char);
  assert.equal(offers.find((offer) => offer.id === 'throne-names')!.locked, undefined);
  assert.equal(offers.find((offer) => offer.id === 'throne-shards')!.locked, 'Requires: Every Failure, Memorised');
  assert.equal(offers.find((offer) => offer.id === 'throne-plinth')!.locked, 'Requires: Statues That Lost It');
  assert.equal(offers.find((offer) => offer.id === 'throne-sovereign')!.locked, 'Requires: The Empty Plinth');

  // Step one: walk the gallery.
  acceptQuest(char, 'throne-names');
  topUp(charId);
  travel(charId, 'gallery-of-gods');
  assert.equal(questState(charId, 'throne-names'), 'complete', 'walking the gallery credits the visit');
  const names = claimQuest(loadCharacterOrThrow(charId), 'throne-names');
  assert.ok(names.xp >= 2200, 'the first step pays its experience');
  assert.ok(names.gold >= 880);
  assert.equal(names.reputation, 40);

  // Step two: three shards and two measures of star-metal from the plinths.
  topUp(charId);
  travel(charId, 'first-gate');
  acceptQuest(loadCharacterOrThrow(charId), 'throne-shards');
  topUp(charId);
  travel(charId, 'gallery-of-gods');
  progressQuestObjectives(charId, 'kill', 'god-shard', 3);
  let tries = 0;
  while (questState(charId, 'throne-shards') === 'active' && tries < 8) {
    topUp(charId);
    gather(charId, 'star-metal');
    tries += 1;
  }
  assert.equal(questState(charId, 'throne-shards'), 'complete', 'the plinth metal credits the gather objective');
  const shards = claimQuest(loadCharacterOrThrow(charId), 'throne-shards');
  assert.ok(shards.xp >= 2600, 'the shard step pays its experience');
  assert.ok(shards.gold >= 1040);
  assert.equal(shards.reputation, 60);

  // Step three: read the empty plinth, which means walking the gallery again.
  topUp(charId);
  travel(charId, 'first-gate');
  acceptQuest(loadCharacterOrThrow(charId), 'throne-plinth');
  topUp(charId);
  travel(charId, 'gallery-of-gods');
  assert.equal(questState(charId, 'throne-plinth'), 'active', 'the second visit alone does not finish the plinth');
  tries = 0;
  while (questState(charId, 'throne-plinth') === 'active' && tries < 8) {
    topUp(charId);
    gather(charId, 'star-metal');
    tries += 1;
  }
  assert.equal(questState(charId, 'throne-plinth'), 'complete', 'the second visit and the metal credit the plinth');
  const plinth = claimQuest(loadCharacterOrThrow(charId), 'throne-plinth');
  assert.ok(plinth.xp >= 3000, 'the plinth step pays its experience');
  assert.ok(plinth.gold >= 1200);
  assert.equal(plinth.items.length, 1, 'the plinth step pays a greater potion');
  assert.equal(plinth.reputation, 80);

  // The throne waits on the plinth, and a boss before the quest counts for nothing.
  progressQuestObjectives(charId, 'boss', 'eternity-sovereign', 1);
  assert.equal(questState(charId, 'throne-sovereign'), 'missing', 'a boss before the quest counts for nothing');

  topUp(charId);
  travel(charId, 'first-gate');
  char = loadCharacterOrThrow(charId);
  const sovereignOffer = availableQuests(char).find((offer) => offer.id === 'throne-sovereign');
  assert.ok(sovereignOffer, 'the herald offers the throne');
  assert.equal(sovereignOffer!.locked, undefined, 'the plinth claim unlocks the throne');
  acceptQuest(char, 'throne-sovereign');
  topUp(charId);
  travel(charId, 'final-throne');
  progressQuestObjectives(charId, 'boss', 'eternity-sovereign', 1);
  assert.equal(questState(charId, 'throne-sovereign'), 'complete', 'the boss kill credits the finale');
  const sovereign = claimQuest(loadCharacterOrThrow(charId), 'throne-sovereign');
  assert.ok(sovereign.xp >= 4200, 'the finale pays its experience');
  assert.ok(sovereign.gold >= 1680);
  assert.equal(sovereign.reputation, 140);
  assert.equal(sovereign.title, 'Heir Apparent');

  char = loadCharacterOrThrow(charId);
  assert.equal(char.faction, 'the-patient-court');
  assert.equal(char.factionRep, 320, 'the whole chain is worth 320 reputation');
  assert.ok(char.factionRank >= 1, 'the chain reaches the second rank');
  assert.ok(char.titles.includes('Heir Apparent'));
});

test('a new character cannot wake in the throne while an operator holds it closed', () => {
  const key = tag();
  const userId = `u-throne-origin-${key}`;
  const letters = key
    .replace(/[^a-z]/g, '')
    .padEnd(5, 'x')
    .slice(0, 5);
  const name = `Throneborn ${letters}`;
  seedUser(userId, name);

  const origin = ORIGINS.find((entry) => entry.id === 'throne-eternity');
  assert.ok(origin, 'the throne origin resolves');
  assert.equal(
    origin!.description,
    'You were raised in the last room of the multiverse, where patience is the only inheritance.',
  );
  assert.equal(origin!.perk, '+1 Willpower');
  assert.equal(origin!.gold, 50);

  // The window is already open, so an operator hold is the only closed state
  // left to test. The reset returns the world to its own schedule.
  const admin = 'c-throne-origin-admin';
  holdWorld('throne-eternity', 24, admin);
  try {
    assert.equal(
      codeOf(() =>
        createCharacter(userId, {
          name,
          species: 'human',
          origin: 'throne-eternity',
          background: 'street-orphan',
          alignment: 'balance',
          attributes: {},
        }),
      ),
      'world_closed',
      'a held throne refuses a spawn',
    );
  } finally {
    resetWorldWindow('throne-eternity', admin);
  }

  const created = createCharacter(userId, {
    name,
    species: 'human',
    origin: 'throne-eternity',
    background: 'street-orphan',
    alignment: 'balance',
    attributes: {},
  });
  assert.equal(created.origin, 'throne-eternity');
  assert.equal(created.worldId, 'throne-eternity');
  assert.equal(created.locationId, 'first-gate', 'the character wakes at the First Gate');
});
