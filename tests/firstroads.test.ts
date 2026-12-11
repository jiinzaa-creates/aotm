/**
 * The first roads, finished: the Verdant, Ashen and Chakra chains in one order.
 *
 * Each chain starts with the quest that used to be repeatable. Claiming it must
 * leave the row in place so the next step unlocks — the Batch 6 Moonlit Hunt
 * bug — and each run walks to the boss and past it, paying faction reputation
 * as it goes: 270 wardens, 380 covenant, 355 vale.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  acceptQuest,
  activeQuestViews,
  availableQuests,
  claimQuest,
  progressQuestObjectives,
} from '../server/game/quests.ts';
import { gather, travel } from '../server/game/world.ts';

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

function seedCharacter(level: number, worldId: string, locationId: string, faction: string, power = 200): string {
  const key = tag();
  const userId = `u-roads-${key}`;
  const charId = `c-roads-${key}`;
  const name = `Roads Tester ${seq}`;
  seedUser(userId, name);
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json,
        hp, energy, stamina, power, gold, world_id, location_id, talent, physique, bloodline, faction,
        faction_rank, faction_rep, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', ?, 'street-orphan', 'balance', ?, '{"str":12,"dex":12,"agi":12,"vit":12,"int":12,"wis":12,"per":12,"cha":12,"wil":12,"end":12}',
             400, 400, 400, ?, 1000, ?, ?, 'gifted', 'sturdy', 'common', ?,
             0, 0, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    worldId,
    level,
    power,
    worldId,
    locationId,
    faction,
    NOW,
    NOW,
  );
  return charId;
}

/** Refills the pools and keeps the world gate met after a claim re-derives power. */
function topUp(charId: string): void {
  run('UPDATE characters SET hp = 9999, energy = 9999, stamina = 9999, power = MAX(power, 200) WHERE id = ?', charId);
}

function questState(charId: string, questId: string): string {
  const entry = activeQuestViews(charId).find((view) => view.id === questId);
  return entry ? entry.status : 'missing';
}

function offerLock(charId: string, questId: string): string | undefined {
  return availableQuests(loadCharacterOrThrow(charId)).find((offer) => offer.id === questId)?.locked;
}

function gatherUntil(charId: string, questId: string, itemId: string): void {
  let tries = 0;
  while (questState(charId, questId) === 'active' && tries < 10) {
    topUp(charId);
    gather(charId, itemId);
    tries += 1;
  }
}

test('the Wardens chain runs from the first patrol to the ledger', () => {
  const charId = seedCharacter(6, 'verdant-frontier', 'hedgegate', 'wardens-of-the-hedge');
  let char = loadCharacterOrThrow(charId);

  assert.equal(offerLock(charId, 'hollow-ledger'), 'Requires: Hedge Patrol');
  acceptQuest(char, 'hedge-patrol');
  progressQuestObjectives(charId, 'kill', 'hedge-stalker', 3);
  const patrol = claimQuest(loadCharacterOrThrow(charId), 'hedge-patrol');
  assert.equal(patrol.reputation, 20);

  // The regression: the claimed first step keeps its row, so the ledger opens.
  assert.equal(offerLock(charId, 'hollow-ledger'), undefined, 'the claimed patrol unlocks the ledger');

  acceptQuest(loadCharacterOrThrow(charId), 'hollow-ledger');
  progressQuestObjectives(charId, 'kill', 'bandit-cutthroat', 3);
  const ledger = claimQuest(loadCharacterOrThrow(charId), 'hollow-ledger');
  assert.equal(ledger.reputation, 40);
  assert.equal(ledger.items.length, 1, 'the ledger pays the hunter knife');

  assert.equal(offerLock(charId, 'rootmother-rite'), undefined);
  acceptQuest(loadCharacterOrThrow(charId), 'rootmother-rite');
  progressQuestObjectives(charId, 'boss', 'rootmother', 1);
  const rite = claimQuest(loadCharacterOrThrow(charId), 'rootmother-rite');
  assert.equal(rite.reputation, 90);
  assert.equal(rite.title, 'Thornbreaker');

  // The new chain: back to the grove, then iron from the Hollow.
  acceptQuest(loadCharacterOrThrow(charId), 'hedge-silence');
  topUp(charId);
  travel(charId, 'rootmother-grove');
  topUp(charId);
  travel(charId, 'hedgegate');
  topUp(charId);
  travel(charId, 'bandit-hollow');
  gatherUntil(charId, 'hedge-silence', 'iron-ore');
  assert.equal(questState(charId, 'hedge-silence'), 'complete', 'the grove visit and the iron finish the step');
  const silence = claimQuest(loadCharacterOrThrow(charId), 'hedge-silence');
  assert.equal(silence.reputation, 50);

  topUp(charId);
  travel(charId, 'hedgegate');
  acceptQuest(loadCharacterOrThrow(charId), 'hedge-ledger-found');
  progressQuestObjectives(charId, 'kill', 'bandit-cutthroat', 4);
  const found = claimQuest(loadCharacterOrThrow(charId), 'hedge-ledger-found');
  assert.equal(found.reputation, 70);
  assert.equal(found.items.length, 1, 'the ledger pays the frontier cap');

  char = loadCharacterOrThrow(charId);
  assert.equal(char.faction, 'wardens-of-the-hedge');
  assert.equal(char.factionRep, 270, 'the whole Wardens chain is worth 270 reputation');
  assert.ok(char.titles.includes('Thornbreaker'));
});

test('the Covenant chain runs from salvage to the last ember', () => {
  const charId = seedCharacter(10, 'ashen-crown', 'cinderfall', 'ashen-covenant');
  let char = loadCharacterOrThrow(charId);

  assert.equal(offerLock(charId, 'ashen-throne'), 'Requires: Cinder Salvage');
  acceptQuest(char, 'cinder-salvage');
  gatherUntil(charId, 'cinder-salvage', 'iron-ore');
  const salvage = claimQuest(loadCharacterOrThrow(charId), 'cinder-salvage');
  assert.equal(salvage.reputation, 20);
  assert.equal(offerLock(charId, 'ashen-throne'), undefined, 'the claimed salvage unlocks the throne');

  acceptQuest(loadCharacterOrThrow(charId), 'ashen-throne');
  progressQuestObjectives(charId, 'boss', 'the-ashen-king', 1);
  const throne = claimQuest(loadCharacterOrThrow(charId), 'ashen-throne');
  assert.equal(throne.reputation, 120);
  assert.equal(throne.title, 'Ashwalker');

  acceptQuest(loadCharacterOrThrow(charId), 'ashen-settling');
  topUp(charId);
  travel(charId, 'throne-of-ash');
  topUp(charId);
  travel(charId, 'cinderfall');
  gatherUntil(charId, 'ashen-settling', 'iron-ore');
  assert.equal(questState(charId, 'ashen-settling'), 'complete', 'the throne visit and the iron finish the step');
  const settling = claimQuest(loadCharacterOrThrow(charId), 'ashen-settling');
  assert.equal(settling.reputation, 60);

  acceptQuest(loadCharacterOrThrow(charId), 'ashen-crown-claim');
  progressQuestObjectives(charId, 'kill', 'cinder-knight', 4);
  const claim = claimQuest(loadCharacterOrThrow(charId), 'ashen-crown-claim');
  assert.equal(claim.reputation, 80);
  assert.equal(claim.items.length, 1, 'the claim pays the tier-two plate');

  acceptQuest(loadCharacterOrThrow(charId), 'ashen-ember');
  topUp(charId);
  travel(charId, 'sunken-crypt');
  // No Ashen node drops spirit embers; the item is shipped and gathered elsewhere.
  progressQuestObjectives(charId, 'gather', 'spirit-ember', 2);
  assert.equal(questState(charId, 'ashen-ember'), 'complete', 'the crypt visit and the embers finish the step');
  const ember = claimQuest(loadCharacterOrThrow(charId), 'ashen-ember');
  assert.equal(ember.reputation, 100);
  assert.equal(ember.title, 'Emberkeeper');

  char = loadCharacterOrThrow(charId);
  assert.equal(char.faction, 'ashen-covenant');
  assert.equal(char.factionRep, 380, 'the whole Covenant chain is worth 380 reputation');
});

test('the Softpath chain runs from the patrol to the apology', () => {
  const charId = seedCharacter(13, 'chakra-vale', 'bamboo-crossing', 'softpath-vale');
  let char = loadCharacterOrThrow(charId);

  assert.equal(offerLock(charId, 'scroll-recovery'), 'Requires: Mist Patrol');
  acceptQuest(char, 'mist-patrol');
  progressQuestObjectives(charId, 'kill', 'mist-shinobi', 4);
  const patrol = claimQuest(loadCharacterOrThrow(charId), 'mist-patrol');
  assert.equal(patrol.reputation, 25);
  assert.equal(offerLock(charId, 'scroll-recovery'), undefined, 'the claimed patrol unlocks the sanctum');

  acceptQuest(loadCharacterOrThrow(charId), 'scroll-recovery');
  topUp(charId);
  travel(charId, 'scroll-sanctum');
  gatherUntil(charId, 'scroll-recovery', 'spirit-ember');
  const recovery = claimQuest(loadCharacterOrThrow(charId), 'scroll-recovery');
  assert.equal(recovery.reputation, 40);

  topUp(charId);
  travel(charId, 'bamboo-crossing');
  acceptQuest(loadCharacterOrThrow(charId), 'serpent-shrine');
  progressQuestObjectives(charId, 'boss', 'orochi-echo', 1);
  const shrine = claimQuest(loadCharacterOrThrow(charId), 'serpent-shrine');
  assert.equal(shrine.reputation, 130);
  assert.equal(shrine.title, 'Softpath Hand');

  acceptQuest(loadCharacterOrThrow(charId), 'vale-graduates');
  progressQuestObjectives(charId, 'kill', 'mist-shinobi', 5);
  const graduates = claimQuest(loadCharacterOrThrow(charId), 'vale-graduates');
  assert.equal(graduates.reputation, 70);

  acceptQuest(loadCharacterOrThrow(charId), 'vale-scroll');
  topUp(charId);
  travel(charId, 'scroll-sanctum');
  gatherUntil(charId, 'vale-scroll', 'spirit-ember');
  assert.equal(questState(charId, 'vale-scroll'), 'complete', 'the sanctum visit and the embers finish the step');
  const scroll = claimQuest(loadCharacterOrThrow(charId), 'vale-scroll');
  assert.equal(scroll.reputation, 90);
  assert.equal(scroll.title, 'Sanctum Reader');

  char = loadCharacterOrThrow(charId);
  assert.equal(char.faction, 'softpath-vale');
  assert.equal(char.factionRep, 355, 'the whole Softpath chain is worth 355 reputation');
});
