/**
 * First Steps through real handlers, not seeded step rows.
 *
 * A brand-new character is created by `createCharacter`, then every step is
 * earned through the same server handler the hint names: travel, dialogue,
 * quest accept and claim, equip, paid trainer learning, a won fight and chat.
 * Existing characters without the new-rules marker keep the old signals.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { one, run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { createCharacter } from '../server/game/creation.ts';
import {
  FIRST_STEPS_TITLE,
  firstStepsFor,
  syncFirstSteps,
} from '../server/game/firstSteps.ts';
import { travel, learnAbility } from '../server/game/world.ts';
import { startDialogue } from '../server/game/dialogue.ts';
import { acceptQuest, claimQuest } from '../server/game/quests.ts';
import { equip } from '../server/game/inventory.ts';
import { startWildEncounter, performAction } from '../server/game/combat.ts';
import { sendChatLine } from '../server/game/chat.ts';
import { blockPlayer } from '../server/game/blocks.ts';
import { FRIEND_REQUEST_ACK, sendFriendRequest } from '../server/game/friends.ts';
import { sendMail } from '../server/game/mail.ts';
import { renameCharacter } from '../server/game/rename.ts';
import { ABILITY_BY_ID } from '../server/content/abilities.ts';
import { NPCS_AT } from '../server/content/worlds.ts';
import { HttpError } from '../server/errors.ts';

const NOW = Date.UTC(2026, 11, 15, 12);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

const quietDelivery = { online: () => [], inWorld: () => [], send: () => false };

function seedUser(): string {
  seq += 1;
  const userId = `u-fsflow-${RUN}-${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    userId,
    userId.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  return userId;
}

function letterTag(length = 6): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(97 + Math.floor(Math.random() * 26));
  return out;
}

function freshName(prefix = 'Flow'): string {
  return `${prefix}${letterTag()}`;
}

function newCharacter(userId: string, origin: string, name = freshName()) {
  return createCharacter(userId, {
    name,
    species: 'human',
    origin,
    background: 'street-orphan',
    alignment: 'balance',
    attributes: { str: 10 },
  });
}

function doneIds(charId: string): string[] {
  return firstStepsFor(loadCharacterOrThrow(charId))
    .steps.filter((step) => step.done)
    .map((step) => step.id);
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

test('a real new character starts with all steps waiting and keeps progress through relog, rename and a second character', () => {
  const userId = seedUser();
  const created = newCharacter(userId, 'verdant-frontier');
  const charId = created.id;

  // Creation gives a starting art and a starting item, but neither is the deed
  // the guide asks for. The origin world alone is not a second world.
  assert.ok(one('SELECT 1 AS n FROM abilities WHERE char_id = ?', charId), 'creation teaches a starting art');
  assert.ok(
    one("SELECT 1 AS n FROM inventory WHERE char_id = ? AND template_id = 'scrap-sword'", charId),
    'creation adds the background starting weapon',
  );
  const fresh = firstStepsFor(loadCharacterOrThrow(charId));
  assert.equal(fresh.steps.length, 8);
  assert.deepEqual(doneIds(charId), []);
  assert.equal(fresh.nextId, 'meet-oracle');

  // Walking from the origin to the Crossroads is a real second world, but it
  // does not skip ahead of the Oracle.
  const trip = travel(charId, 'nexus-plaza');
  assert.equal(trip.character.worldId, 'crossroads');
  assert.deepEqual(doneIds(charId), ['second-world']);
  assert.equal(firstStepsFor(loadCharacterOrThrow(charId)).nextId, 'meet-oracle');

  // Relog reads the same state.
  const relogged = loadCharacterOrThrow(charId);
  assert.deepEqual(doneIds(charId), ['second-world']);

  // A rename does not reset or regrant any step.
  const renamed = renameCharacter(relogged, freshName('Ren'), NOW);
  assert.notEqual(renamed.character.name, created.name);
  assert.deepEqual(doneIds(charId), ['second-world']);

  // A second character on the same account starts its own card at zero.
  const second = newCharacter(userId, 'crossroads', freshName('Two'));
  assert.deepEqual(doneIds(second.id), []);
  assert.equal(firstStepsFor(loadCharacterOrThrow(second.id)).nextId, 'meet-oracle');
});

test('every First Step completes through the real handler its hint names', () => {
  const id = newCharacter(seedUser(), 'verdant-frontier').id;

  // Meet the Oracle: travel through the free Verdant door and start her talk.
  travel(id, 'nexus-plaza');
  assert.deepEqual(doneIds(id), ['second-world']);
  const dialogue = startDialogue(loadCharacterOrThrow(id), 'the-oracle');
  assert.equal(dialogue.dialogueId, 'oracle-first-talk');
  assert.ok(doneIds(id).includes('meet-oracle'));

  // Claim a quest and reach level 2: take the first Oracle quest, walk to the
  // Hall of Instructors, then claim the real reward.
  acceptQuest(loadCharacterOrThrow(id), 'first-door-number');
  travel(id, 'hall-of-instructors');
  assert.ok(!doneIds(id).includes('first-quest'), 'an active quest is not yet a claim');
  const claimed = claimQuest(loadCharacterOrThrow(id), 'first-door-number');
  assert.ok(claimed.xp > 0, 'the first quest pays experience, scaled by the character\'s fate');
  assert.ok(claimed.gold >= 30, 'the first quest pays at least its base thirty gold');
  assert.ok(doneIds(id).includes('first-quest'));

  // Wear something: equip the real starting weapon from creation.
  const item = one<{ id: string }>(
    "SELECT id FROM inventory WHERE char_id = ? AND template_id = 'scrap-sword' AND slot IS NULL LIMIT 1",
    id,
  );
  assert.ok(item, 'the character owns an unequipped starting weapon');
  const equipped = equip(id, item!.id);
  assert.match(equipped.message, /^Equipped /);
  assert.ok(doneIds(id).includes('first-equip'));

  // Learn a skill: spend a real skill point at a real Hall trainer.
  const beforeLearn = loadCharacterOrThrow(id);
  const trainerArt = NPCS_AT('hall-of-instructors')
    .flatMap((npc) => npc.trains ?? [])
    .find((abilityId) => {
      const def = ABILITY_BY_ID.get(abilityId);
      return (
        def &&
        !def.questOnly &&
        def.minLevel <= beforeLearn.level &&
        !one('SELECT 1 AS n FROM abilities WHERE char_id = ? AND ability_id = ?', id, abilityId)
      );
    });
  assert.ok(trainerArt, 'a Hall instructor offers an art the character can learn');
  const learned = learnAbility(beforeLearn, trainerArt, 'skill');
  assert.equal(learned.payment, 'skill');
  assert.equal(learned.cost, 0);
  assert.ok(doneIds(id).includes('first-skill'));

  // Win a fight: walk to the Duel Ring and beat the Training Construct.
  travel(id, 'nexus-plaza');
  travel(id, 'duel-ring');
  startWildEncounter(id, 'training-construct');
  let outcome = 'ongoing';
  let rounds = 0;
  while (outcome === 'ongoing' && rounds < 80) {
    outcome = performAction(id, { action: 'attack' }).outcome;
    rounds += 1;
  }
  assert.equal(outcome, 'victory', `the construct fight ended in victory after ${rounds} rounds`);
  assert.ok(doneIds(id).includes('first-fight'));

  // A low fate roll can leave the first quest just short of level 2. The hint
  // says "Fight or quest until level 2", so one more spar is the honest path.
  if (!doneIds(id).includes('level-two')) {
    startWildEncounter(id, 'training-construct');
    let extraOutcome = 'ongoing';
    let extraRounds = 0;
    while (extraOutcome === 'ongoing' && extraRounds < 80) {
      extraOutcome = performAction(id, { action: 'attack' }).outcome;
      extraRounds += 1;
    }
    assert.equal(extraOutcome, 'victory', `the second construct fight ended in victory after ${extraRounds} rounds`);
  }
  assert.ok(doneIds(id).includes('level-two'), 'quest and fight together reach level 2');

  // Say hello: a solo local chat line is enough, with no second player.
  const speaker = loadCharacterOrThrow(id);
  const sent = sendChatLine(
    { charId: speaker.id, name: speaker.name, worldId: speaker.worldId },
    'local',
    'Hello from the Duel Ring',
    quietDelivery,
  );
  assert.equal(sent?.channel, 'local');
  assert.ok(doneIds(id).includes('say-hello'));

  // Graduation: all eight done, First Door granted once, no gold or experience.
  const complete = firstStepsFor(loadCharacterOrThrow(id));
  assert.equal(complete.complete, true);
  assert.equal(complete.nextId, null);
  const beforeSync = loadCharacterOrThrow(id);
  const goldBefore = beforeSync.gold;
  const xpBefore = beforeSync.xp;
  assert.equal(syncFirstSteps(beforeSync), true, 'the first sync grants the title');
  const afterSync = loadCharacterOrThrow(id);
  assert.equal(afterSync.gold, goldBefore, 'graduation pays no gold');
  assert.equal(afterSync.xp, xpBefore, 'graduation pays no experience');
  assert.equal(
    afterSync.titles.filter((title) => title === FIRST_STEPS_TITLE).length,
    1,
    'First Door is granted once',
  );
  assert.equal(syncFirstSteps(afterSync), false, 'a later read does not grant it again');

  // Relog after completion: still complete, still one title, no second audit.
  const relogged = loadCharacterOrThrow(id);
  assert.equal(firstStepsFor(relogged).complete, true);
  assert.equal(syncFirstSteps(relogged), false);
  assert.equal(relogged.titles.filter((title) => title === FIRST_STEPS_TITLE).length, 1);
});

test('a blocked pair cannot leak into or strand the social step', () => {
  const a = newCharacter(seedUser(), 'crossroads');
  const b = newCharacter(seedUser(), 'crossroads');
  blockPlayer(a.id, b.name);

  const blocked = one<{ status: string }>(
    `SELECT status FROM friendships
      WHERE (requester_char_id = ? AND addressee_char_id = ?)
         OR (requester_char_id = ? AND addressee_char_id = ?)`,
    a.id,
    b.id,
    b.id,
    a.id,
  );
  assert.equal(blocked?.status, 'blocked');

  // A blocked friend request is a quiet acknowledgement and stays blocked.
  const aChar = loadCharacterOrThrow(a.id);
  const ack = sendFriendRequest(aChar, b.name);
  assert.equal(ack.message, FRIEND_REQUEST_ACK);
  const afterRequest = one<{ status: string }>(
    `SELECT status FROM friendships
      WHERE (requester_char_id = ? AND addressee_char_id = ?)
         OR (requester_char_id = ? AND addressee_char_id = ?)`,
    a.id,
    b.id,
    b.id,
    a.id,
  );
  assert.equal(afterRequest?.status, 'blocked');
  assert.equal(
    codeOf(() => sendMail(aChar, { toName: b.name, subject: 'Hello', body: 'Hello there.' })),
    'mail_refused',
  );
  assert.ok(!doneIds(a.id).includes('say-hello'), 'blocked ways to reach out do not complete the step');

  // Chat still gives a solo path, and the blocked character receives nothing.
  const delivered: string[] = [];
  const delivery = {
    online: () => [b.id],
    inWorld: () => [b.id],
    send: (target: string) => {
      delivered.push(target);
      return true;
    },
  };
  sendChatLine({ charId: aChar.id, name: aChar.name, worldId: aChar.worldId }, 'local', 'Hello', delivery);
  assert.deepEqual(delivered, [], 'the blocked pair gets no chat delivery');
  assert.ok(doneIds(a.id).includes('say-hello'));

  // The other side can also finish through chat without unblocking anyone.
  const bChar = loadCharacterOrThrow(b.id);
  sendChatLine({ charId: bChar.id, name: bChar.name, worldId: bChar.worldId }, 'local', 'Hello', quietDelivery);
  assert.ok(doneIds(b.id).includes('say-hello'));
});

test('existing characters keep the old First Step signals with no rules marker', () => {
  seq += 1;
  const userId = `u-fsflow-legacy-${RUN}-${seq}`;
  const charId = `c-fsflow-legacy-${RUN}-${seq}`;
  const name = freshName('Old');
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
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'verdant-frontier', 'street-orphan', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', 100, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  run(
    `INSERT INTO abilities (id, char_id, ability_id, mastery, uses, learned_at)
     VALUES (?, ?, 'iron-fist', 0, 0, ?)`,
    `a-fsflow-legacy-${RUN}-${seq}`,
    charId,
    NOW,
  );

  // Old characters were not given the rules marker by creation. The starting
  // art still satisfies the old first-skill signal, but an origin world alone
  // must not turn into a second-world step they never earned.
  assert.deepEqual(doneIds(charId), ['first-skill']);
});
