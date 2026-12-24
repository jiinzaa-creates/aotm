/**
 * Guard: craft, talk and deliver quest objectives advance only from their real
 * server paths and keep the existing quest lifecycle rules (Batch 867).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { one, run } from '../server/db.ts';
import { QUEST_BY_ID } from '../server/content/quests.ts';
import { ensureWorldWindows } from '../server/game/cadence.ts';
import {
  addItem,
  countMaterials,
  loadCharacterOrThrow,
} from '../server/game/character.ts';
import { generateItem } from '../server/game/loot.ts';
import {
  acceptQuest,
  activeQuestViews,
  claimQuest,
  deliverQuestItems,
  questsFor,
} from '../server/game/quests.ts';
import { craft } from '../server/game/inventory.ts';
import { chooseDialogue, startDialogue } from '../server/game/dialogue.ts';
import { HttpError } from '../server/errors.ts';
import type { QuestDef } from '../server/core.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');
const NOW = Date.UTC(2026, 11, 22, 12);
let seq = 0;

function seedCharacter(
  locationId = 'hall-of-instructors',
  worldId = 'crossroads',
  level = 1,
  gold = 0,
): string {
  seq += 1;
  const userId = `u-qtype-${seq}`;
  const charId = `c-qtype-${seq}`;
  const name = `QT${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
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
  run('UPDATE characters SET gold = ?, profession_json = ? WHERE id = ?', gold, '{}', charId);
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

function move(charId: string, locationId: string, worldId = 'crossroads') {
  run('UPDATE characters SET location_id = ?, world_id = ? WHERE id = ?', locationId, worldId, charId);
  return loadCharacterOrThrow(charId);
}

function seedClaimed(charId: string, questId: string): void {
  run(
    "INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at) VALUES (?, ?, ?, 'claimed', '{}', ?, ?)",
    `seed-${charId}-${questId}`,
    charId,
    questId,
    NOW,
    NOW,
  );
}

test('the three-quest chain runs craft -> talk -> deliver in order', () => {
  const charId = seedCharacter('hall-of-instructors', 'crossroads', 1, 10);

  const acceptedCraft = acceptQuest(loadCharacterOrThrow(charId), 'mercy-in-measure');
  assert.equal(acceptedCraft.objectives[0]!.type, 'craft');
  assert.equal(acceptedCraft.objectives[0]!.target, 'minor-potion');
  assert.equal(acceptedCraft.objectives[0]!.count, 2);

  assert.equal(
    codeOf(() => acceptQuest(loadCharacterOrThrow(charId), 'ask-before-you-pour')),
    'prereq',
    'the talk step waits for the craft step',
  );

  addItem(charId, generateItem('aether-dust', 'common'), 2);
  const crafted = craft(charId, 'brew-minor');
  assert.match(crafted.message, /Quest updated: Mercy in Measure/, 'crafting reports quest progress');
  assert.equal(activeQuestViews(charId).find((q) => q.id === 'mercy-in-measure')!.status, 'complete');
  claimQuest(loadCharacterOrThrow(charId), 'mercy-in-measure');

  const acceptedTalk = acceptQuest(loadCharacterOrThrow(charId), 'ask-before-you-pour');
  assert.equal(acceptedTalk.objectives[0]!.type, 'talk');
  assert.match(acceptedTalk.objectives[0]!.text, /The Oracle in Nexus Plaza/);
  assert.equal(
    codeOf(() => acceptQuest(loadCharacterOrThrow(charId), 'the-draught-delivered')),
    'prereq',
    'the hand-in step waits for the talk step',
  );

  const atOracle = move(charId, 'nexus-plaza');
  startDialogue(atOracle, 'the-oracle');
  assert.equal(
    activeQuestViews(charId).find((q) => q.id === 'ask-before-you-pour')!.objectives[0]!.done,
    0,
    'opening a conversation does not count as finishing it',
  );
  chooseDialogue(atOracle, 'oracle-first-talk', 'oracle-root', 'ask-number');
  const ended = chooseDialogue(atOracle, 'oracle-first-talk', 'oracle-number', 'leave');
  assert.equal(ended.ended, true);
  assert.equal(ended.questProgress?.length, 1);
  assert.equal(activeQuestViews(charId).find((q) => q.id === 'ask-before-you-pour')!.status, 'complete');
  claimQuest(loadCharacterOrThrow(charId), 'ask-before-you-pour');

  const backAtHall = move(charId, 'hall-of-instructors');
  acceptQuest(backAtHall, 'the-draught-delivered');
  const atOracleAgain = move(charId, 'nexus-plaza');
  const deliverView = activeQuestViews(charId).find((q) => q.id === 'the-draught-delivered')!.objectives[0]!;
  assert.equal(deliverView.type, 'deliver');
  assert.equal(deliverView.itemName, 'Minor Healing Draught');
  assert.equal(deliverView.npcName, 'The Oracle');
  assert.equal(deliverView.locationName, 'Nexus Plaza');
  assert.equal(deliverView.have, 2);
  assert.equal(deliverView.canDeliver, true);

  const handed = deliverQuestItems(atOracleAgain, 'the-draught-delivered', 'o1');
  assert.equal(handed.qty, 2);
  assert.equal(handed.complete, true);
  assert.equal(countMaterials(charId, 'minor-potion'), 0, 'the two crafted draughts were consumed');
  assert.equal(activeQuestViews(charId).find((q) => q.id === 'the-draught-delivered')!.status, 'complete');
  const claimed = claimQuest(loadCharacterOrThrow(charId), 'the-draught-delivered');
  assert.ok(claimed.xp > 0);
});

test('craft progress comes only from a real craft, not from receiving the item', () => {
  const charId = seedCharacter('hall-of-instructors', 'crossroads', 1, 10);
  acceptQuest(loadCharacterOrThrow(charId), 'mercy-in-measure');

  addItem(charId, generateItem('minor-potion', 'common'), 2);
  assert.equal(
    activeQuestViews(charId).find((q) => q.id === 'mercy-in-measure')!.objectives[0]!.done,
    0,
    'holding the item does not count as crafting it',
  );

  assert.equal(codeOf(() => craft(charId, 'brew-minor')), 'no_materials');
  assert.equal(
    activeQuestViews(charId).find((q) => q.id === 'mercy-in-measure')!.objectives[0]!.done,
    0,
    'a refused craft writes no progress',
  );

  addItem(charId, generateItem('aether-dust', 'common'), 2);
  craft(charId, 'brew-minor');
  assert.equal(
    activeQuestViews(charId).find((q) => q.id === 'mercy-in-measure')!.objectives[0]!.done,
    2,
  );
});

test('talk progress comes only from completing the dialogue', () => {
  const charId = seedCharacter('hall-of-instructors', 'crossroads', 1, 0);
  seedClaimed(charId, 'mercy-in-measure');
  acceptQuest(loadCharacterOrThrow(charId), 'ask-before-you-pour');

  const atOracle = move(charId, 'nexus-plaza');
  const started = startDialogue(atOracle, 'the-oracle');
  assert.equal(started.resumed, false);
  assert.equal(
    activeQuestViews(charId).find((q) => q.id === 'ask-before-you-pour')!.objectives[0]!.done,
    0,
  );
  const ended = chooseDialogue(atOracle, 'oracle-first-talk', 'oracle-root', 'ask-number');
  assert.equal(ended.ended, false);
  assert.equal(
    activeQuestViews(charId).find((q) => q.id === 'ask-before-you-pour')!.objectives[0]!.done,
    0,
    'an unfinished branch still does not count',
  );
  const closed = chooseDialogue(atOracle, 'oracle-first-talk', 'oracle-number', 'leave');
  assert.equal(closed.ended, true);
  assert.equal(activeQuestViews(charId).find((q) => q.id === 'ask-before-you-pour')!.status, 'complete');
});

test('deliver consumes exactly the stated count, refuses short bags and names the target', () => {
  const charId = seedCharacter('hall-of-instructors', 'crossroads', 1, 0);
  seedClaimed(charId, 'ask-before-you-pour');
  acceptQuest(loadCharacterOrThrow(charId), 'the-draught-delivered');

  addItem(charId, generateItem('minor-potion', 'common'), 1);
  assert.equal(
    codeOf(() => deliverQuestItems(loadCharacterOrThrow(charId), 'the-draught-delivered', 'o1')),
    'wrong_location',
    'handing over away from the NPC is refused',
  );
  assert.equal(countMaterials(charId, 'minor-potion'), 1, 'a refused hand-in takes nothing');

  let atOracle = move(charId, 'nexus-plaza');
  let view = activeQuestViews(charId).find((q) => q.id === 'the-draught-delivered')!.objectives[0]!;
  assert.equal(view.have, 1);
  assert.equal(view.canDeliver, false);
  assert.match(view.hint ?? '', /You have 1 of 2 Minor Healing Draught/);
  assert.equal(
    codeOf(() => deliverQuestItems(atOracle, 'the-draught-delivered', 'o1')),
    'no_items',
  );
  assert.equal(countMaterials(charId, 'minor-potion'), 1, 'a short bag is left untouched');

  addItem(charId, generateItem('minor-potion', 'common'), 2);
  view = activeQuestViews(charId).find((q) => q.id === 'the-draught-delivered')!.objectives[0]!;
  assert.equal(view.have, 3);
  assert.equal(view.canDeliver, true);
  atOracle = loadCharacterOrThrow(charId);
  const first = deliverQuestItems(atOracle, 'the-draught-delivered', 'o1');
  assert.equal(first.qty, 2);
  assert.match(first.message, /2 × Minor Healing Draught to The Oracle/);
  assert.equal(countMaterials(charId, 'minor-potion'), 1, 'exactly two units were taken');
  assert.equal(
    codeOf(() => deliverQuestItems(loadCharacterOrThrow(charId), 'the-draught-delivered', 'o1')),
    'already_delivered',
  );
  assert.equal(countMaterials(charId, 'minor-potion'), 1, 'a second hand-in takes nothing');
});

test('blocked craft and talk objectives state plainly why they cannot finish yet', () => {
  const charId = seedCharacter('hall-of-instructors', 'crossroads', 1, 0);
  const craftId = 'test-objective-craft-hint';
  const talkId = 'test-objective-talk-hint';
  const defs: QuestDef[] = [
    {
      id: craftId,
      name: 'Hint Craft',
      world: 'crossroads',
      giver: 'instructor-divine',
      giverName: 'Cantor Elyn',
      minLevel: 1,
      repeatable: false,
      prereq: [],
      objectives: [{ id: 'o1', type: 'craft', target: 'iron-ingot', count: 1, text: 'Smelt an Iron Ingot' }],
      rewards: { xp: 1, gold: 0 },
      text: '',
      completion: '',
    },
    {
      id: talkId,
      name: 'Hint Talk',
      world: 'crossroads',
      giver: 'instructor-divine',
      giverName: 'Cantor Elyn',
      minLevel: 1,
      repeatable: false,
      prereq: [],
      objectives: [{ id: 'o1', type: 'talk', target: 'captain-holt', count: 1, text: 'Finish talking to Captain Holt' }],
      rewards: { xp: 1, gold: 0 },
      text: '',
      completion: '',
    },
  ];
  ensureWorldWindows();
  run('UPDATE world_windows SET opens_at = ? WHERE world_id = ?', Date.now() + 24 * 60 * 60 * 1000, 'aegis-metro');
  for (const def of defs) {
    QUEST_BY_ID.set(def.id, def);
    run(
      "INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at) VALUES (?, ?, ?, 'active', '{}', ?, NULL)",
      `${charId}:${def.id}`,
      charId,
      def.id,
      NOW,
    );
  }
  try {
    const views = activeQuestViews(charId);
    assert.match(
      views.find((q) => q.id === craftId)!.objectives[0]!.hint ?? '',
      /Not yet discovered\. Gather Iron Ore once\./,
    );
    assert.match(views.find((q) => q.id === talkId)!.objectives[0]!.hint ?? '', /Captain Holt.*closed/);
  } finally {
    for (const def of defs) QUEST_BY_ID.delete(def.id);
  }
});

test('repeatable new-type quests still delete their row on claim and keep prereq behavior', () => {
  const charId = seedCharacter('hall-of-instructors', 'crossroads', 1, 10);
  const repeatable: QuestDef = {
    id: 'test-repeatable-craft',
    name: 'Repeatable Craft',
    world: 'crossroads',
    giver: 'instructor-divine',
    giverName: 'Cantor Elyn',
    minLevel: 1,
    repeatable: true,
    prereq: [],
    objectives: [{ id: 'o1', type: 'craft', target: 'minor-potion', count: 1, text: 'Brew a Minor Healing Draught' }],
    rewards: { xp: 5, gold: 5 },
    text: '',
    completion: '',
  };
  const follower: QuestDef = {
    id: 'test-repeatable-follower',
    name: 'After the Repeatable',
    world: 'crossroads',
    giver: 'instructor-divine',
    giverName: 'Cantor Elyn',
    minLevel: 1,
    repeatable: false,
    prereq: [repeatable.id],
    objectives: [{ id: 'o1', type: 'talk', target: 'the-oracle', count: 1, text: 'Finish talking to The Oracle' }],
    rewards: { xp: 5, gold: 5 },
    text: '',
    completion: '',
  };
  QUEST_BY_ID.set(repeatable.id, repeatable);
  QUEST_BY_ID.set(follower.id, follower);
  try {
    acceptQuest(loadCharacterOrThrow(charId), repeatable.id);
    addItem(charId, generateItem('aether-dust', 'common'), 2);
    craft(charId, 'brew-minor');
    assert.equal(activeQuestViews(charId).find((q) => q.id === repeatable.id)!.status, 'complete');
    claimQuest(loadCharacterOrThrow(charId), repeatable.id);
    assert.equal(
      questsFor(charId).some((row) => row.quest_id === repeatable.id),
      false,
      'claiming a repeatable quest deletes its row, even with a new objective type',
    );
    assert.equal(
      codeOf(() => acceptQuest(loadCharacterOrThrow(charId), follower.id)),
      'prereq',
      'a deleted repeatable row still cannot satisfy a prerequisite',
    );
    const again = acceptQuest(loadCharacterOrThrow(charId), repeatable.id);
    assert.equal(again.status, 'active');
    assert.equal(again.objectives[0]!.done, 0, 're-accepting starts fresh');
  } finally {
    QUEST_BY_ID.delete(repeatable.id);
    QUEST_BY_ID.delete(follower.id);
  }
  // Leave no claimed row behind for another run of this file.
  const row = one<{ n: number }>('SELECT COUNT(*) AS n FROM quests WHERE char_id = ? AND quest_id = ?', charId, repeatable.id);
  assert.equal(row?.n, 1);
});

test('the quest panel renders hints and confirms the exact hand-in', () => {
  const source = read('web/src/panels/Quests.tsx');
  assert.ok(source.includes('{objective.hint}'), 'objective hints are rendered');
  assert.ok(source.includes("'/api/quests/deliver'"), 'the panel calls the hand-in endpoint');
  assert.ok(source.includes('Hand over ${objective.count} × ${objective.itemName}'), 'the button names exact items and count');
  assert.ok(source.includes('These items will be taken from your bag.'), 'the confirm warns what is taken');
});
