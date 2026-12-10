/**
 * The First Door: the Crossroads starter chain taught by The Oracle.
 *
 * Rules under test are the ones a new player meets in the first ten minutes:
 * a level-one character can take the first step at Nexus Plaza, each later
 * step stays locked until the one before it is claimed, the Verdant door is
 * open to a character with no power, and the chain pays out and grants the
 * Doorwalker title.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { acceptQuest, availableQuests, claimQuest, progressQuestObjectives } from '../server/game/quests.ts';
import { HttpError } from '../server/errors.ts';

const NOW = Date.UTC(2026, 11, 9, 12);
let seq = 0;

function seedNewCharacter(): string {
  seq += 1;
  // A tag keeps a rerun against an existing database from colliding on ids.
  const tag = Math.random().toString(36).slice(2, 8);
  const userId = `u-firstdoor-${tag}-${seq}`;
  const charId = `c-firstdoor-${tag}-${seq}`;
  const name = `Door Tester ${seq}${tag.slice(0, 4)}`;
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
       (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'street-orphan', 'neutral', 1, '{}',
             100, 100, 100, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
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

test('a level-one character walks the whole First Door chain in order', () => {
  const charId = seedNewCharacter();
  let char = loadCharacterOrThrow(charId);

  // The Oracle stands in Nexus Plaza. The first step is open; every later step
  // names the quest that must be finished first.
  const offers = availableQuests(char);
  const first = offers.find((offer) => offer.id === 'first-door-number');
  assert.ok(first, 'the Oracle offers Number Nine Thousand at the plaza');
  assert.equal(first!.locked, undefined, 'a level-one character can take the first step');
  assert.equal(offers.find((offer) => offer.id === 'first-door-notes')!.locked, 'Requires: Number Nine Thousand');
  assert.equal(offers.find((offer) => offer.id === 'first-door-cost')!.locked, 'Requires: Fourteen Million Notes');
  assert.equal(offers.find((offer) => offer.id === 'first-door-teeth')!.locked, 'Requires level 2');

  // Step one: stand in the Hall of Instructors.
  const goldBefore = char.gold;
  acceptQuest(char, 'first-door-number');
  progressQuestObjectives(charId, 'visit', 'hall-of-instructors', 1);
  const paidOne = claimQuest(char, 'first-door-number');
  assert.ok(paidOne.xp >= 80, 'the first step pays its eighty experience');
  assert.equal(paidOne.gold, 30);
  assert.equal(char.gold, goldBefore + 30);
  assert.ok(char.level >= 2, 'eighty experience carries a new character to level two');

  // Step two: two entries in the construct's notes, paid with a potion.
  char = loadCharacterOrThrow(charId);
  assert.equal(
    codeOf(() => acceptQuest(char, 'first-door-cost')),
    'prereq',
    'step three stays shut',
  );
  acceptQuest(char, 'first-door-notes');
  progressQuestObjectives(charId, 'kill', 'training-construct', 2);
  const paidTwo = claimQuest(char, 'first-door-notes');
  assert.ok(paidTwo.xp >= 140, 'the second step pays its experience');
  assert.equal(paidTwo.gold, 50);
  assert.equal(paidTwo.items.length, 1, 'the second step pays a potion');

  // Step three: gather 2 Aether Dust past the Verdant door.
  char = loadCharacterOrThrow(charId);
  assert.equal(
    codeOf(() => acceptQuest(char, 'first-door-teeth')),
    'prereq',
    'the last step stays shut',
  );
  acceptQuest(char, 'first-door-cost');
  progressQuestObjectives(charId, 'gather', 'aether-dust', 2);
  const paidThree = claimQuest(char, 'first-door-cost');
  assert.ok(paidThree.xp >= 180, 'the third step pays its experience');
  assert.equal(paidThree.gold, 60);

  // Step four: report to Hedgegate. The level gate is met, so only the chain remains.
  char = loadCharacterOrThrow(charId);
  assert.ok(char.level >= 2, 'the chain has carried the character to level two');
  const lastOffer = availableQuests(char).find((o) => o.id === 'first-door-teeth');
  assert.equal(lastOffer?.locked, undefined, 'the last step unlocks once step three is claimed');
  acceptQuest(char, 'first-door-teeth');
  progressQuestObjectives(charId, 'visit', 'hedgegate', 1);
  const paidFour = claimQuest(char, 'first-door-teeth');
  assert.ok(paidFour.xp >= 220, 'the last step pays its experience');
  assert.equal(paidFour.gold, 80);
  assert.equal(paidFour.title, 'Doorwalker');
  assert.ok(char.titles.includes('Doorwalker'), 'the title sticks to the character');
});
