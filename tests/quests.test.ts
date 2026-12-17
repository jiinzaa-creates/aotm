/**
 * Quest chains: a claimed quest leaves the active list, and a follow-up opens
 * only once its prerequisite has been claimed.
 *
 * The content under test is The Glass Coast chain: Keeper Wick's Lights for the
 * Ledger, then The Wreckmaster's Hoard. The rules are the ones the browser
 * showed to be easy to get wrong: a claimed quest must not stay in the
 * in-progress list labelled active, and a repeatable quest cannot satisfy a
 * prerequisite because claiming deletes its row.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { QUEST_BY_ID } from '../server/content/quests.ts';
import { buildState } from '../server/game/state.ts';
import {
  acceptQuest,
  activeQuestViews,
  availableQuests,
  claimQuest,
  completedQuestViews,
  progressQuestObjectives,
  questCounts,
} from '../server/game/quests.ts';
import { HttpError } from '../server/errors.ts';

const NOW = Date.UTC(2026, 11, 9, 12);
let seq = 0;

function seedCharacter(): string {
  seq += 1;
  const userId = `u-quests-${seq}`;
  const charId = `c-quests-${seq}`;
  const name = `Quest Tester ${seq}`;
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
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'street-orphan', 'neutral', 12, '{}',
             500, 200, 200, 'glass-coast', 'lamp-of-hours', 'gifted', 'sturdy', 'common', ?, ?)`,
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

test('a claimed quest leaves the active list and unlocks its follow-up', () => {
  const charId = seedCharacter();
  const char = loadCharacterOrThrow(charId);

  // The follow-up is offered at the Lamp of Hours, and the only thing missing
  // is the first quest. The level gate is already met, so a lock here is the
  // prerequisite and nothing else.
  const offerBefore = availableQuests(char).find((offer) => offer.id === 'wrecker-hoard');
  assert.ok(offerBefore, 'the follow-up is offered by Keeper Wick');
  assert.equal(offerBefore!.locked, 'Requires: Lights for the Ledger', 'the claim is the only missing step');
  assert.equal(offerBefore!.text, '', 'a locked offer does not spoil the story text');
  assert.deepEqual(offerBefore!.objectives, [], 'a locked offer does not show the later objectives');
  assert.equal(
    codeOf(() => acceptQuest(char, 'wrecker-hoard')),
    'prereq',
    'the follow-up cannot be taken first',
  );

  const accepted = acceptQuest(char, 'glass-lights');
  assert.equal(accepted.status, 'active');
  const running = activeQuestViews(charId);
  assert.equal(
    running.some((quest) => quest.id === 'glass-lights' && quest.status === 'active'),
    true,
  );

  // Both steps done: two Scrap Scavengers and a walk on the Glass Flats.
  progressQuestObjectives(charId, 'kill', 'scrap-scavenger', 2);
  progressQuestObjectives(charId, 'visit', 'glass-flats', 1);
  assert.equal(
    activeQuestViews(charId).find((quest) => quest.id === 'glass-lights')!.status,
    'complete',
    'both objectives are done',
  );

  claimQuest(char, 'glass-lights');

  // A claimed quest is finished: it is counted, not listed as active.
  const afterClaim = activeQuestViews(charId);
  assert.equal(
    afterClaim.some((quest) => quest.id === 'glass-lights'),
    false,
    'a claimed quest is gone from the active list',
  );
  assert.equal(
    afterClaim.some((quest) => quest.status === 'claimed'),
    false,
    'no claimed quest is shown as active',
  );
  assert.deepEqual(questCounts(charId), { active: 0, complete: 0, claimed: 1 });

  // A completed quest stays readable in the journal after the claim and relog.
  const def = QUEST_BY_ID.get('glass-lights')!;
  const completed = completedQuestViews(charId);
  assert.equal(completed.length, 1, 'the claimed quest is in the completed list');
  assert.equal(completed[0]!.id, 'glass-lights');
  assert.equal(completed[0]!.status, 'claimed');
  assert.equal(completed[0]!.text, def.text, 'the story text stays readable');
  assert.equal(completed[0]!.completion, def.completion, 'the completion text stays readable');
  assert.ok(completed[0]!.objectives.every((objective) => objective.done === objective.count));
  assert.equal(buildState(charId).quests.completed.length, 1, 'the game state carries the completed list');

  // The claim, not the takedown alone, opens the boss quest.
  const reloaded = loadCharacterOrThrow(charId);
  const offerAfter = availableQuests(reloaded).find((offer) => offer.id === 'wrecker-hoard');
  assert.ok(offerAfter, 'the follow-up is still offered after the claim');
  // The Wreckmaster quest waits on both chains: the Wick claim is one, and the
  // registrar's fifth step is the other.
  assert.equal(offerAfter!.locked, 'Requires: The Sound of Hooks', 'the ledger chain is the second key');
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at)
     VALUES (?, ?, 'ledger-hooks', 'claimed', '{}', ?, ?)`,
    `q-ledger-${charId}`,
    charId,
    NOW,
    NOW,
  );
  const unlockedOffer = availableQuests(loadCharacterOrThrow(charId)).find((offer) => offer.id === 'wrecker-hoard')!;
  assert.equal(unlockedOffer.locked, undefined, 'both chains open the hoard');
  assert.ok(unlockedOffer.text.length > 0, 'the story text appears once the offer unlocks');
  assert.ok(unlockedOffer.objectives.length > 0, 'the objectives appear once the offer unlocks');

  const bossQuest = acceptQuest(loadCharacterOrThrow(charId), 'wrecker-hoard');
  assert.equal(bossQuest.status, 'active');
  assert.deepEqual(
    bossQuest.objectives.map((objective) => [objective.done, objective.count]),
    [
      [0, 1],
      [0, 1],
    ],
  );
  const active = activeQuestViews(charId);
  assert.equal(active.length, 1, 'only the follow-up is active');
  assert.equal(active[0]!.id, 'wrecker-hoard');
  assert.equal(active[0]!.status, 'active');
});
