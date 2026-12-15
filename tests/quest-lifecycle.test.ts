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
  questCounts,
  abandonQuest,
} from '../server/game/quests.ts';
import { createParty, joinParty } from '../server/game/party.ts';
import { startWildEncounter, performAction } from '../server/game/combat.ts';
import { HttpError } from '../server/errors.ts';
import { blockPlayer } from '../server/game/blocks.ts';

const NOW = Date.UTC(2026, 11, 15, 12);
let seq = 0;

function seedCharacter(locationId = 'hall-of-instructors', worldId = 'crossroads', level = 12): string {
  seq += 1;
  const userId = `u-ql-${seq}`;
  const charId = `c-ql-${seq}`;
  const name = `QL${seq}`;
  run('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)', userId, name, name.toLowerCase(), 'scrypt$test', NOW);
  run(
    `INSERT INTO characters (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json, hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen) VALUES (?, ?, ?, ?, 'human', 'crossroads', 'street-orphan', 'neutral', ?, '{}', 500, 200, 200, ?, ?, 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    level,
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
    return 'no_error';
  } catch (err) {
    if (err instanceof HttpError) return err.code;
    throw err;
  }
}

test('a fresh character walks accept -> progress -> ready -> turn-in', () => {
  const charId = seedCharacter('nexus-plaza', 'crossroads', 1);
  const char = loadCharacterOrThrow(charId);
  const accepted = acceptQuest(char, 'first-door-number');
  assert.equal(accepted.status, 'active');

  progressQuestObjectives(charId, 'visit', 'hall-of-instructors', 1);
  const ready = activeQuestViews(charId).find((q) => q.id === 'first-door-number')!;
  assert.equal(ready.status, 'complete');

  const result = claimQuest(loadCharacterOrThrow(charId), 'first-door-number');
  assert.ok(result.xp > 0);
  assert.deepEqual(questCounts(charId), { active: 0, complete: 0, claimed: 1 });
});

test('abandoning and re-accepting resets progress', () => {
  const charId = seedCharacter('nexus-plaza', 'crossroads', 1);
  const char = loadCharacterOrThrow(charId);
  acceptQuest(char, 'first-door-number');
  progressQuestObjectives(charId, 'visit', 'hall-of-instructors', 1);
  assert.equal(activeQuestViews(charId).find((q) => q.id === 'first-door-number')!.status, 'complete');

  const abandon = abandonQuest(loadCharacterOrThrow(charId), 'first-door-number');
  assert.equal(abandon.wasComplete, true);
  assert.equal(activeQuestViews(charId).some((q) => q.id === 'first-door-number'), false);

  const reaccepted = acceptQuest(loadCharacterOrThrow(charId), 'first-door-number');
  assert.equal(reaccepted.status, 'active');
  assert.equal(reaccepted.objectives[0]!.done, 0);
});

test('progress survives a relog', () => {
  const charId = seedCharacter('nexus-plaza', 'crossroads', 1);
  const char = loadCharacterOrThrow(charId);
  acceptQuest(char, 'first-door-number');
  progressQuestObjectives(charId, 'visit', 'hall-of-instructors', 1);

  const reloaded = loadCharacterOrThrow(charId);
  const view = activeQuestViews(charId).find((q) => q.id === 'first-door-number')!;
  assert.equal(view.status, 'complete');
  assert.equal(view.objectives[0]!.done, 1);
  assert.ok(reloaded.id === charId);
});

test('a second turn-in is refused', () => {
  const charId = seedCharacter('nexus-plaza', 'crossroads', 1);
  const char = loadCharacterOrThrow(charId);
  acceptQuest(char, 'first-door-number');
  progressQuestObjectives(charId, 'visit', 'hall-of-instructors', 1);
  claimQuest(loadCharacterOrThrow(charId), 'first-door-number');
  assert.equal(codeOf(() => claimQuest(loadCharacterOrThrow(charId), 'first-door-number')), 'claimed');
});

test('a shared kill credits both party members with quest progress', () => {
  const leaderId = seedCharacter('hedgegate', 'verdant-frontier', 12);
  const memberId = seedCharacter('hedgegate', 'verdant-frontier', 12);
  const leader = loadCharacterOrThrow(leaderId);
  const member = loadCharacterOrThrow(memberId);

  acceptQuest(leader, 'hedge-patrol');
  acceptQuest(member, 'hedge-patrol');

  run("UPDATE characters SET location_id = 'whispering-hedge' WHERE id IN (?, ?)", leaderId, memberId);

  const leaderReady = loadCharacterOrThrow(leaderId);
  const memberReady = loadCharacterOrThrow(memberId);
  const party = createParty(leaderReady);
  joinParty(memberReady, party.id);

  startWildEncounter(leaderId, 'hedge-stalker');
  startWildEncounter(memberId, 'hedge-stalker');

  let result: ReturnType<typeof performAction> | undefined;
  let guard = 0;
  do {
    result = performAction(leaderId, { action: 'attack' });
    guard += 1;
  } while (result.outcome === 'ongoing' && guard < 200);

  assert.equal(result!.outcome, 'victory');

  const leaderProgress = activeQuestViews(leaderId).find((q) => q.id === 'hedge-patrol')!.objectives[0]!.done;
  const memberProgress = activeQuestViews(memberId).find((q) => q.id === 'hedge-patrol')!.objectives[0]!.done;
  assert.equal(leaderProgress, 1);
  assert.equal(memberProgress, 1);
});

test('a blocked pair cannot share a party, so no shared quest credit', () => {
  const aId = seedCharacter('hedgegate', 'verdant-frontier', 12);
  const bId = seedCharacter('hedgegate', 'verdant-frontier', 12);
  const a = loadCharacterOrThrow(aId);
  const b = loadCharacterOrThrow(bId);
  // block a -> b
  blockPlayer(a.id, b.name);
  const party = createParty(a);
  assert.equal(codeOf(() => joinParty(b, party.id)), 'no_party');
});