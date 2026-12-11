/**
 * The middle roads, finished: Aegis, Ironhold, Ninefold, Lantern and Null in
 * one order each.
 *
 * Every chain walks to its boss and then past it. Reputation accrues to the
 * world's faction: 415 initiative, 415 syndicate, 470 order, 535 court order,
 * 600 void choir. The Ninefold run also proves the level gap is bridged: a
 * level-20 climber has a step open between the trial and the abbot, and the
 * abbot waits on the new step.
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

const NOW = Date.UTC(2026, 11, 11, 12);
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

function seedCharacter(level: number, worldId: string, locationId: string, faction: string): string {
  const key = tag();
  const userId = `u-roads2-${key}`;
  const charId = `c-roads2-${key}`;
  const name = `Middle Roads Tester ${key}`;
  seedUser(userId, name);
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json,
        hp, energy, stamina, power, gold, world_id, location_id, talent, physique, bloodline, faction,
        faction_rank, faction_rep, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', ?, 'street-orphan', 'balance', ?, '{"str":12,"dex":12,"agi":12,"vit":12,"int":12,"wis":12,"per":12,"cha":12,"wil":12,"end":12}',
             400, 400, 400, 900, 1000, ?, ?, 'gifted', 'sturdy', 'common', ?,
             0, 0, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    worldId,
    level,
    worldId,
    locationId,
    faction,
    NOW,
    NOW,
  );
  return charId;
}

/** Refills the pools and keeps every world gate met after a claim re-derives power. */
function topUp(charId: string): void {
  run('UPDATE characters SET hp = 9999, energy = 9999, stamina = 9999, power = MAX(power, 900) WHERE id = ?', charId);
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
  while (questState(charId, questId) === 'active' && tries < 12) {
    topUp(charId);
    gather(charId, itemId);
    tries += 1;
  }
}

function walk(charId: string, locationId: string): void {
  topUp(charId);
  travel(charId, locationId);
  topUp(charId);
}

test('the Initiative chain runs from the sweep to the licence', () => {
  const charId = seedCharacter(16, 'aegis-metro', 'uptown-precinct', 'aegis-initiative');
  const char = loadCharacterOrThrow(charId);

  assert.equal(offerLock(charId, 'skyline-breach'), 'Requires: Subway Sweep');
  acceptQuest(char, 'subway-sweep');
  progressQuestObjectives(charId, 'kill', 'quirk-thug', 4);
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'subway-sweep').reputation, 25);
  assert.equal(offerLock(charId, 'skyline-breach'), undefined, 'the sweep unlocks the rooftop');

  acceptQuest(loadCharacterOrThrow(charId), 'skyline-breach');
  progressQuestObjectives(charId, 'boss', 'skyline-harbinger', 1);
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'skyline-breach').reputation, 150);
  assert.equal(offerLock(charId, 'aegis-aftermath'), undefined, 'the rooftop unlocks the aftermath');

  acceptQuest(loadCharacterOrThrow(charId), 'aegis-aftermath');
  walk(charId, 'skyline-breach');
  walk(charId, 'uptown-precinct');
  walk(charId, 'villain-warehouse');
  gatherUntil(charId, 'aegis-aftermath', 'aether-dust');
  assert.equal(questState(charId, 'aegis-aftermath'), 'complete', 'the roof visit and the dust finish the step');
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'aegis-aftermath').reputation, 60);

  walk(charId, 'uptown-precinct');
  acceptQuest(loadCharacterOrThrow(charId), 'aegis-warehouse');
  progressQuestObjectives(charId, 'kill', 'quirk-thug', 4);
  const warehouse = claimQuest(loadCharacterOrThrow(charId), 'aegis-warehouse');
  assert.equal(warehouse.reputation, 80);
  assert.equal(warehouse.items.length, 1, 'the warehouse pays the tier-two boots');

  acceptQuest(loadCharacterOrThrow(charId), 'aegis-license');
  walk(charId, 'subway-depths');
  progressQuestObjectives(charId, 'kill', 'razor-drone', 3);
  assert.equal(questState(charId, 'aegis-license'), 'complete', 'the descent and the drones finish the exam');
  const license = claimQuest(loadCharacterOrThrow(charId), 'aegis-license');
  assert.equal(license.reputation, 100);
  assert.equal(license.title, 'Licensed');

  const done = loadCharacterOrThrow(charId);
  assert.equal(done.faction, 'aegis-initiative');
  assert.equal(done.factionRep, 415, 'the whole Aegis chain is worth 415 reputation');
});

test('the Syndicate chain runs from the scrap run to the hounds', () => {
  const charId = seedCharacter(18, 'ironhold-reach', 'dustport', 'ironhold-syndicate');

  assert.equal(offerLock(charId, 'titan-core'), 'Requires: Scrap Run');
  acceptQuest(loadCharacterOrThrow(charId), 'scrap-run');
  gatherUntil(charId, 'scrap-run', 'iron-ore');
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'scrap-run').reputation, 25);
  assert.equal(offerLock(charId, 'titan-core'), undefined, 'the scrap run unlocks the cradle');

  acceptQuest(loadCharacterOrThrow(charId), 'titan-core');
  progressQuestObjectives(charId, 'boss', 'titan-cradle-core', 1);
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'titan-core').reputation, 150);
  assert.equal(offerLock(charId, 'ironhold-quiet'), undefined, 'the cradle unlocks the quiet');

  acceptQuest(loadCharacterOrThrow(charId), 'ironhold-quiet');
  walk(charId, 'titan-cradle');
  walk(charId, 'dustport');
  walk(charId, 'rust-flats');
  gatherUntil(charId, 'ironhold-quiet', 'star-metal');
  assert.equal(questState(charId, 'ironhold-quiet'), 'complete', 'the cradle visit and the metal finish the step');
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'ironhold-quiet').reputation, 60);

  walk(charId, 'dustport');
  acceptQuest(loadCharacterOrThrow(charId), 'ironhold-rust');
  progressQuestObjectives(charId, 'kill', 'rust-raider', 4);
  const rust = claimQuest(loadCharacterOrThrow(charId), 'ironhold-rust');
  assert.equal(rust.reputation, 80);
  assert.equal(rust.items.length, 1, 'the flats pay the tier-two plate');

  acceptQuest(loadCharacterOrThrow(charId), 'ironhold-hound');
  progressQuestObjectives(charId, 'kill', 'mech-hound', 3);
  const hound = claimQuest(loadCharacterOrThrow(charId), 'ironhold-hound');
  assert.equal(hound.reputation, 100);
  assert.equal(hound.title, 'Houndbreaker');

  const done = loadCharacterOrThrow(charId);
  assert.equal(done.faction, 'ironhold-syndicate');
  assert.equal(done.factionRep, 415, 'the whole Ironhold chain is worth 415 reputation');
});

test('the Order chain bridges the gap and runs past the abbot', () => {
  const charId = seedCharacter(20, 'ninefold-peaks', 'outer-steps', 'ninefold-order');

  assert.equal(offerLock(charId, 'ninefold-steps'), 'Requires: Thunder Trial');

  acceptQuest(loadCharacterOrThrow(charId), 'thunder-trial');
  progressQuestObjectives(charId, 'kill', 'thunder-disciple', 5);
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'thunder-trial').reputation, 30);

  // The gap: after the trial a level-20 climber has a step, and the abbot waits
  // on the second new step instead of on the trial.
  assert.equal(offerLock(charId, 'ninefold-steps'), undefined, 'a level-20 climber has a step after the trial');
  run('UPDATE characters SET level = 25 WHERE id = ?', charId);
  assert.equal(offerLock(charId, 'ninth-echo'), 'Requires: Struck on Purpose', 'the abbot waits on the new step');

  acceptQuest(loadCharacterOrThrow(charId), 'ninefold-steps');
  walk(charId, 'cloud-terrace');
  walk(charId, 'outer-steps');
  gatherUntil(charId, 'ninefold-steps', 'spirit-ember');
  assert.equal(questState(charId, 'ninefold-steps'), 'complete', 'the climb and the embers finish the step');
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'ninefold-steps').reputation, 50);

  acceptQuest(loadCharacterOrThrow(charId), 'ninefold-storm');
  progressQuestObjectives(charId, 'kill', 'thunder-disciple', 4);
  const storm = claimQuest(loadCharacterOrThrow(charId), 'ninefold-storm');
  assert.equal(storm.reputation, 70);
  assert.equal(storm.items.length, 1, 'the basin pays the tier-three beads');
  assert.equal(offerLock(charId, 'ninth-echo'), undefined, 'the new step unlocks the abbot');

  acceptQuest(loadCharacterOrThrow(charId), 'ninth-echo');
  progressQuestObjectives(charId, 'boss', 'nine-echo-abbot', 1);
  const abbot = claimQuest(loadCharacterOrThrow(charId), 'ninth-echo');
  assert.equal(abbot.reputation, 200);
  assert.equal(abbot.title, 'Ninth Answer');
  assert.equal(offerLock(charId, 'ninefold-answer'), undefined, 'the abbot unlocks the tenth answer');

  acceptQuest(loadCharacterOrThrow(charId), 'ninefold-answer');
  walk(charId, 'cloud-terrace');
  walk(charId, 'peak-nine-echoes');
  walk(charId, 'cloud-terrace');
  walk(charId, 'thunder-basin');
  gatherUntil(charId, 'ninefold-answer', 'star-metal');
  assert.equal(questState(charId, 'ninefold-answer'), 'complete', 'the peak visit and the metal finish the step');
  const answer = claimQuest(loadCharacterOrThrow(charId), 'ninefold-answer');
  assert.equal(answer.reputation, 120);
  assert.equal(answer.title, 'Tenth Answer');

  const done = loadCharacterOrThrow(charId);
  assert.equal(done.faction, 'ninefold-order');
  assert.equal(done.factionRep, 470, 'the whole Ninefold chain is worth 470 reputation');
});

test('the Lantern chain runs from the cull to the second verdict', () => {
  const charId = seedCharacter(30, 'lantern-court', 'paper-ward', 'lantern-court-order');

  assert.equal(offerLock(charId, 'warden-audit'), 'Requires: Paper Cull');
  acceptQuest(loadCharacterOrThrow(charId), 'paper-cull');
  progressQuestObjectives(charId, 'kill', 'paper-wraith', 5);
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'paper-cull').reputation, 35);
  assert.equal(offerLock(charId, 'warden-audit'), undefined, 'the cull unlocks the audit');

  acceptQuest(loadCharacterOrThrow(charId), 'warden-audit');
  progressQuestObjectives(charId, 'boss', 'lantern-warden', 1);
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'warden-audit').reputation, 220);
  assert.equal(offerLock(charId, 'lantern-market'), undefined, 'the audit unlocks the market');

  acceptQuest(loadCharacterOrThrow(charId), 'lantern-market');
  walk(charId, 'silent-market');
  gatherUntil(charId, 'lantern-market', 'void-shard');
  assert.equal(questState(charId, 'lantern-market'), 'complete', 'the market visit and the shards finish the step');
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'lantern-market').reputation, 70);

  walk(charId, 'paper-ward');
  acceptQuest(loadCharacterOrThrow(charId), 'lantern-shrine');
  progressQuestObjectives(charId, 'kill', 'court-assassin', 4);
  const shrine = claimQuest(loadCharacterOrThrow(charId), 'lantern-shrine');
  assert.equal(shrine.reputation, 90);
  assert.equal(shrine.items.length, 1, 'the shrine pays the tier-three hood');

  acceptQuest(loadCharacterOrThrow(charId), 'lantern-echo');
  walk(charId, 'court-of-echoes');
  progressQuestObjectives(charId, 'boss', 'lantern-warden', 1);
  assert.equal(questState(charId, 'lantern-echo'), 'complete', 'a second Warden kill credits the echo');
  const echo = claimQuest(loadCharacterOrThrow(charId), 'lantern-echo');
  assert.equal(echo.reputation, 120);
  assert.equal(echo.title, 'Echo Keeper');

  const done = loadCharacterOrThrow(charId);
  assert.equal(done.faction, 'lantern-court-order');
  assert.equal(done.factionRep, 535, 'the whole Lantern chain is worth 535 reputation');
});

test('the Choir chain runs from the rite to the second audience', () => {
  const charId = seedCharacter(37, 'null-expanse', 'event-horizon', 'void-choir-faction');

  acceptQuest(loadCharacterOrThrow(charId), 'unnameable-rite');
  progressQuestObjectives(charId, 'boss', 'the-unnameable', 1);
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'unnameable-rite').reputation, 300);
  assert.equal(offerLock(charId, 'null-adjacent'), undefined, 'the rite unlocks the horizon');

  acceptQuest(loadCharacterOrThrow(charId), 'null-adjacent');
  walk(charId, 'the-unnameable');
  walk(charId, 'event-horizon');
  gatherUntil(charId, 'null-adjacent', 'void-shard');
  assert.equal(questState(charId, 'null-adjacent'), 'complete', 'the audience and the shards finish the step');
  assert.equal(claimQuest(loadCharacterOrThrow(charId), 'null-adjacent').reputation, 80);

  acceptQuest(loadCharacterOrThrow(charId), 'null-choir');
  progressQuestObjectives(charId, 'kill', 'screaming-shard', 4);
  const choir = claimQuest(loadCharacterOrThrow(charId), 'null-choir');
  assert.equal(choir.reputation, 100);
  assert.equal(choir.items.length, 1, 'the choir pays the tier-four signet');

  acceptQuest(loadCharacterOrThrow(charId), 'null-unnameable');
  walk(charId, 'the-unnameable');
  progressQuestObjectives(charId, 'boss', 'the-unnameable', 1);
  assert.equal(questState(charId, 'null-unnameable'), 'complete', 'a second audience credits the finale');
  const finale = claimQuest(loadCharacterOrThrow(charId), 'null-unnameable');
  assert.equal(finale.reputation, 120);
  assert.equal(finale.title, 'Unnameable');

  const done = loadCharacterOrThrow(charId);
  assert.equal(done.faction, 'void-choir-faction');
  assert.equal(done.factionRep, 600, 'the whole Null chain is worth 600 reputation');
});
