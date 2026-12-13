/**
 * First Steps: the first hour, guided.
 *
 * The promises under test:
 *   * every step is read from a row the game already keeps, and one signal marks
 *     exactly one step;
 *   * any one of the four social doors counts as saying hello;
 *   * dismissal is permanent for the character until the Oracle is asked, and
 *     asking the Oracle brings the card back with the same next step the card
 *     highlights;
 *   * the First Door title is granted at most once, pays no gold or experience,
 *     and writes one completion audit row;
 *   * a character who has done everything gets a complete card and no next step;
 *   * the sign-in copy counts the worlds the content really ships.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { one, run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  FIRST_STEPS_TITLE,
  dismissFirstSteps,
  dismissPanelHint,
  firstStepsFor,
  isFirstStepsDismissed,
  oracleFirstStepsLine,
  panelHintsFor,
  syncFirstSteps,
} from '../server/game/firstSteps.ts';
import { chooseDialogue, startDialogue } from '../server/game/dialogue.ts';
import { createGuild } from '../server/game/guild.ts';
import { WORLDS } from '../server/content/worlds.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seed(gold = 100): { charId: string; name: string } {
  seq += 1;
  const userId = `u-first-${RUN}-${seq}`;
  const charId = `c-first-${RUN}-${seq}`;
  const name = `First${RUN}${seq}`;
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
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', ?, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    gold,
    NOW,
    NOW,
  );
  return { charId, name };
}

function doneIds(charId: string): string[] {
  return firstStepsFor(loadCharacterOrThrow(charId))
    .steps.filter((step) => step.done)
    .map((step) => step.id);
}

function markStep(charId: string, id: string): void {
  switch (id) {
    case 'meet-oracle':
      run(
        'INSERT INTO character_dialogue_visits (character_id, dialogue_id, node_id, visited_at) VALUES (?, ?, ?, ?)',
        charId,
        'oracle-first-talk',
        'oracle-root',
        NOW,
      );
      break;
    case 'first-fight':
      run(
        'INSERT INTO character_achievements (character_id, achievement_id, unlocked_at) VALUES (?, ?, ?)',
        charId,
        'first-blood',
        NOW,
      );
      break;
    case 'first-quest':
      run(
        `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at)
         VALUES (?, ?, 'first-door-number', 'claimed', '{}', ?)`,
        `q-first-${charId}`,
        charId,
        NOW,
      );
      break;
    case 'level-two':
      run('UPDATE characters SET level = 2 WHERE id = ?', charId);
      break;
    case 'first-skill':
      run(
        'INSERT INTO abilities (id, char_id, ability_id, mastery, uses, learned_at) VALUES (?, ?, ?, 0, 0, ?)',
        `a-first-${charId}`,
        charId,
        'basic-strike',
        NOW,
      );
      break;
    case 'first-equip':
      run(
        `INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at)
         VALUES (?, ?, '{}', 'rusty-blade', 'weapon', 1, 0, ?)`,
        `i-first-${charId}`,
        charId,
        NOW,
      );
      break;
    case 'second-world':
      run("UPDATE characters SET world_id = 'verdant-frontier', location_id = 'hedgegate' WHERE id = ?", charId);
      break;
    case 'say-hello': {
      const other = seed();
      run(
        `INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, created_at, expires_at)
         VALUES (?, ?, 'First Steps', ?, 'Hello', ?, ?)`,
        `m-first-${charId}`,
        charId,
        other.charId,
        NOW,
        NOW + 86_400_000,
      );
      break;
    }
    default:
      throw new Error(`No signal for ${id}`);
  }
}

test('a new character starts at the Oracle, with no other step done', () => {
  const { charId } = seed();
  const card = firstStepsFor(loadCharacterOrThrow(charId));
  assert.equal(card.steps.length, 8);
  assert.equal(card.nextId, 'meet-oracle');
  assert.equal(card.complete, false);
  assert.equal(card.dismissed, false);
  assert.deepEqual(
    card.steps.filter((step) => step.done),
    [],
  );
});

test('each step reads one durable row, and one signal marks exactly one step', () => {
  const ids = [
    'meet-oracle',
    'first-fight',
    'first-quest',
    'level-two',
    'first-skill',
    'first-equip',
    'second-world',
    'say-hello',
  ];
  for (const id of ids) {
    const { charId } = seed();
    markStep(charId, id);
    assert.deepEqual(doneIds(charId), [id], `${id} marks only itself`);
    assert.equal(
      firstStepsFor(loadCharacterOrThrow(charId)).nextId,
      id === 'meet-oracle' ? 'first-fight' : 'meet-oracle',
    );
  }
});

test('any one of the four social doors counts as saying hello', () => {
  for (const door of ['guild', 'friend', 'letter', 'mentor'] as const) {
    // Founding a guild costs 500 gold, so this fixture can afford one.
    const { charId } = seed(600);
    const other = seed();
    if (door === 'guild') {
      createGuild(loadCharacterOrThrow(charId), {
        name: `First Guild ${RUN}${seq}`,
        tag: `F${RUN.replace(/[^a-z]/gi, '').slice(0, 3)}`.toUpperCase(),
      });
    } else if (door === 'friend') {
      run(
        `INSERT INTO friendships (id, requester_char_id, addressee_char_id, status, created_at, responded_at)
         VALUES (?, ?, ?, 'accepted', ?, ?)`,
        `f-first-${charId}`,
        charId,
        other.charId,
        NOW,
        NOW,
      );
    } else if (door === 'letter') {
      run(
        `INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, created_at, expires_at)
         VALUES (?, ?, 'First Steps', ?, 'Hello', ?, ?)`,
        `m-first-${charId}`,
        charId,
        other.charId,
        NOW,
        NOW + 86_400_000,
      );
    } else {
      run(
        `INSERT INTO mentorships
           (id, mentor_char_id, mentee_char_id, status, snapshot_level, snapshot_quests, snapshot_tier,
            milestones_claimed_json, created_at, accepted_at, requested_by_char_id)
         VALUES (?, ?, ?, 'active', 1, 0, 0, '[]', ?, ?, ?)`,
        `t-first-${charId}`,
        other.charId,
        charId,
        NOW,
        NOW,
        charId,
      );
    }
    assert.ok(doneIds(charId).includes('say-hello'), `${door} counts as saying hello`);
  }
});

test('dismissal is permanent until the Oracle is asked again', () => {
  const { charId } = seed();
  const char = loadCharacterOrThrow(charId);
  const hidden = dismissFirstSteps(char);
  assert.equal(hidden.dismissed, true);
  // A second read, the way a reload reads, still remembers.
  assert.equal(firstStepsFor(loadCharacterOrThrow(charId)).dismissed, true);
  assert.equal(isFirstStepsDismissed(charId), true);

  const start = startDialogue(loadCharacterOrThrow(charId), 'the-oracle');
  assert.equal(start.node.id, 'oracle-root');
  const asked = chooseDialogue(loadCharacterOrThrow(charId), 'oracle-first-talk', 'oracle-root', 'ask-first-steps');
  assert.equal(asked.ended, false);
  assert.ok(asked.node, 'the Oracle answers');
  assert.equal(firstStepsFor(loadCharacterOrThrow(charId)).dismissed, false, 'asking the Oracle brings the card back');
  const next = firstStepsFor(loadCharacterOrThrow(charId)).steps.find((step) => !step.done)!;
  assert.match(asked.node!.text, new RegExp(next.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(asked.node!.text, /Come back when it is behind you/);
});

test('the Oracle and the card name the same door', () => {
  const { charId } = seed();
  const char = loadCharacterOrThrow(charId);
  const next = firstStepsFor(char).steps.find((step) => !step.done)!;
  assert.ok(oracleFirstStepsLine(char).includes(next.hint));

  markStep(charId, 'meet-oracle');
  const second = loadCharacterOrThrow(charId);
  const nextTwo = firstStepsFor(second).steps.find((step) => !step.done)!;
  assert.ok(oracleFirstStepsLine(second).includes(nextTwo.label));
});

test('a finished first hour turns the Oracle to a live system', () => {
  const { charId } = seed();
  for (const id of [
    'meet-oracle',
    'first-fight',
    'first-quest',
    'level-two',
    'first-skill',
    'first-equip',
    'second-world',
    'say-hello',
  ]) {
    markStep(charId, id);
  }
  const card = firstStepsFor(loadCharacterOrThrow(charId));
  assert.equal(card.complete, true, 'every step is done');
  assert.equal(card.nextId, null, 'no step is highlighted');
  assert.equal(
    card.steps.every((step) => step.done),
    true,
  );
  const line = oracleFirstStepsLine(loadCharacterOrThrow(charId));
  assert.match(line, /Bounty|world rotation|Ambition/);
});

test('the First Door title is paid once and pays nothing else', () => {
  const { charId } = seed(321);
  for (const id of [
    'meet-oracle',
    'first-fight',
    'first-quest',
    'level-two',
    'first-skill',
    'first-equip',
    'second-world',
    'say-hello',
  ]) {
    markStep(charId, id);
  }
  const before = one<{ gold: number; xp: number }>('SELECT gold, xp FROM characters WHERE id = ?', charId)!;
  assert.equal(syncFirstSteps(loadCharacterOrThrow(charId)), true);
  assert.equal(syncFirstSteps(loadCharacterOrThrow(charId)), false, 'a second pass grants nothing');

  const after = one<{ gold: number; xp: number; titles_json: string }>(
    'SELECT gold, xp, titles_json FROM characters WHERE id = ?',
    charId,
  )!;
  assert.equal(after.gold, before.gold, 'no gold from the checklist');
  assert.equal(after.xp, before.xp, 'no experience from the checklist');
  const titles = JSON.parse(after.titles_json) as string[];
  assert.equal(titles.filter((title) => title === FIRST_STEPS_TITLE).length, 1, 'the title is granted once');

  const audited = one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM audit_log WHERE actor_char_id = ? AND event = 'first_steps.completed'",
    charId,
  )!;
  assert.equal(audited.n, 1, 'one completion row, no PII');
});

test('dismissing writes one audit row, not one per read', () => {
  const { charId } = seed();
  dismissFirstSteps(loadCharacterOrThrow(charId));
  dismissFirstSteps(loadCharacterOrThrow(charId));
  const audited = one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM audit_log WHERE actor_char_id = ? AND event = 'first_steps.dismissed'",
    charId,
  )!;
  assert.equal(audited.n, 1);
});

test('panel hints cover at most six systems and respect dismissal', () => {
  const { charId } = seed();
  const hints = panelHintsFor(loadCharacterOrThrow(charId));
  assert.ok(hints.length <= 6);
  assert.deepEqual(hints.slice().sort(), ['arena', 'bounties', 'factions', 'guild', 'housing', 'market']);
  assert.equal(dismissPanelHint(charId, 'market'), true);
  assert.equal(dismissPanelHint(charId, 'market'), false, 'a second dismissal changes nothing');
  assert.equal(dismissPanelHint(charId, 'not-a-panel'), false);
  assert.deepEqual(panelHintsFor(loadCharacterOrThrow(charId)), ['guild', 'arena', 'housing', 'bounties', 'factions']);

  run(
    `INSERT INTO houses (char_id, house_type, price_paid, purchased_at, updated_at)
     VALUES (?, 'room', 100, ?, ?)`,
    charId,
    NOW,
    NOW,
  );
  assert.equal(
    panelHintsFor(loadCharacterOrThrow(charId)).includes('housing'),
    false,
    'a touched system earns no hint',
  );
});

test('the sign-in copy counts the worlds the content ships', () => {
  const screen = readFileSync('web/src/screens/AuthScreen.tsx', 'utf8');
  assert.match(screen, /boot\.worlds\.length/, 'the count is read from the shipped content');
  assert.doesNotMatch(screen, /Ten worlds/, 'the stale count is gone');
  assert.equal(WORLDS.length, 13, 'the content ships one hub and twelve worlds');
});
