/**
 * Ambition board: suggested goals, pinning, server-side progress and the
 * one-time payment.
 *
 * These tests drive the module directly against the throwaway database from
 * `scripts/test.mjs`. They check the rules that matter: a suggestion points at
 * the next thing in the chain rather than at a random row, a character can hold
 * six goals and no more, progress comes from the tables the game already writes
 * and never from the caller, and a finished goal pays once and only once.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { all, one, run } from '../server/db.ts';
import { validateContent } from '../server/content/index.ts';
import { GOALS, GOAL_GOLD, GOAL_TOTAL_GOLD } from '../server/content/goals.ts';
import { DIALOGUES } from '../server/content/dialogues.ts';
import { LOCATIONS } from '../server/content/worlds.ts';
import { passSeasonId } from '../server/content/pass.ts';
import { HttpError } from '../server/errors.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { goalCue, goalsFor, pinGoal, unpinGoal, MAX_PINNED_GOALS } from '../server/game/goals.ts';

const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(gold = 0): { userId: string; charId: string; name: string } {
  seq += 1;
  const user = `u-goal-${RUN}-${seq}`;
  const charId = `c-goal-${RUN}-${seq}`;
  const name = `Goal ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    user,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  run('UPDATE characters SET gold = ? WHERE id = ?', gold, charId);
  return { userId: user, charId, name };
}

function claimQuest(charId: string, questId: string, at = NOW): void {
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at)
     VALUES (?, ?, ?, 'claimed', '{}', ?, ?)
     ON CONFLICT(char_id, quest_id) DO UPDATE SET status = 'claimed', completed_at = excluded.completed_at`,
    `${charId}:${questId}`,
    charId,
    questId,
    at,
    at,
  );
}

function setPassPoints(userId: string, points: number): void {
  run(
    `INSERT INTO season_progress (user_id, season_id, points, last_event_id, day_start, day_points, updated_at)
     VALUES (?, ?, ?, 0, 0, 0, ?)
     ON CONFLICT(user_id, season_id) DO UPDATE SET points = excluded.points`,
    userId,
    passSeasonId(NOW),
    points,
    NOW,
  );
}

/** Visits one end node of a tree, which is what "finished it" means. */
function finishDialogue(charId: string, dialogueId: string): void {
  const dialogue = DIALOGUES.find((entry) => entry.id === dialogueId)!;
  const end = dialogue.nodes.find((node) => node.choices.some((choice) => choice.nextNodeId === null))!;
  run(
    'INSERT INTO character_dialogue_visits (character_id, dialogue_id, node_id, visited_at) VALUES (?, ?, ?, ?)',
    charId,
    dialogueId,
    end.id,
    NOW,
  );
}

function seedGuild(charId: string, xp: number, missions: string[] = []): string {
  const guildId = `g-${charId}`;
  run(
    `INSERT INTO guilds
       (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 0, ?, 20, ?, ?)`,
    guildId,
    `Guild ${charId.slice(-6)}`,
    `guild ${charId.slice(-6)}`.toLowerCase(),
    'GG',
    'gg',
    charId,
    xp,
    NOW,
    NOW,
  );
  run(
    "INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, 'member', ?)",
    guildId,
    charId,
    NOW,
  );
  for (const key of missions) {
    run(
      `INSERT INTO guild_missions (id, guild_id, mission_key, progress, target, status, started_at, completed_at)
       VALUES (?, ?, ?, 1, 1, 'complete', ?, ?)`,
      `${guildId}:${key}`,
      guildId,
      key,
      NOW,
      NOW,
    );
  }
  return guildId;
}

function goldOf(charId: string): number {
  return one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', charId)!.gold;
}

function completionRows(charId: string, key: string): number {
  return all<{ goal_key: string }>(
    'SELECT goal_key FROM character_goals WHERE character_id = ? AND goal_key = ?',
    charId,
    key,
  ).length;
}

test('the goal catalog is valid and pays the gold its horizon allows', () => {
  assert.deepEqual(validateContent(), [], 'content validates');
  assert.ok(GOALS.length >= 18, `a curated set, not a handful: ${GOALS.length}`);
  assert.equal(GOAL_GOLD.short, 50);
  assert.equal(GOAL_GOLD.medium, 150);
  assert.equal(GOAL_GOLD.long, 300);
  const total = GOALS.reduce((sum, goal) => sum + GOAL_GOLD[goal.horizon], 0);
  assert.equal(GOAL_TOTAL_GOLD, total);
  for (const goal of GOALS) {
    assert.ok(['short', 'medium', 'long'].includes(goal.horizon), `${goal.key} has a horizon`);
    assert.ok(goal.desc.length > 10, `${goal.key} explains itself`);
  }
});

test('a fresh character has every goal open and nothing pinned', () => {
  const { charId } = seedCharacter();
  const view = goalsFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.counts.total, GOALS.length);
  assert.equal(view.counts.pinned, 0);
  assert.equal(view.counts.completed, 0);
  assert.equal(view.counts.max, MAX_PINNED_GOALS);
  assert.equal(view.counts.soloTotal, 24, '24 of the 28 goals can be finished without a guild');
  const allRows = [...view.short, ...view.medium, ...view.long];
  const guildRows = allRows.filter((row) => row.needsGuild).map((row) => row.key).sort();
  assert.deepEqual(guildRows, ['guild-join', 'guild-level-2', 'guild-level-4', 'guild-war-chest']);
  assert.equal(allRows.filter((row) => !row.needsGuild).length, 24);
  const panel = readFileSync('web/src/panels/Goals.tsx', 'utf8');
  assert.match(panel, /needs a guild/);
  assert.match(panel, /goals can be finished alone/);
  assert.match(panel, /view\.counts\.soloTotal/);
  assert.equal(view.pinned.length, 0);
  assert.equal(view.completed.length, 0);
  assert.equal(view.short.length + view.medium.length + view.long.length, GOALS.length);
  assert.equal(view.goldEarned, 0);
});

test('suggestions start with the next quest in the chain the player is on', () => {
  const { charId } = seedCharacter();
  claimQuest(charId, 'first-door-number');
  const view = goalsFor(loadCharacterOrThrow(charId), NOW);
  assert.ok(view.suggested.length > 0 && view.suggested.length <= 5, 'at most five suggestions');
  assert.equal(view.suggested[0]!.key, 'door-chain', 'the chain the player just started comes first');
  assert.ok(
    !view.suggested.some((row) => row.key === 'door-one'),
    'a goal whose need is already met is not a suggestion',
  );
  assert.equal(new Set(view.suggested.map((row) => row.kind)).size, view.suggested.length, 'one per kind');
});

test('suggestions follow the pass as points arrive', () => {
  const { charId, userId } = seedCharacter();
  setPassPoints(userId, 400);
  const view = goalsFor(loadCharacterOrThrow(charId), NOW);
  const suggested = new Set(view.suggested.map((row) => row.key));
  assert.ok(suggested.has('pass-third'), 'the nearest unreached tier is suggested');
  assert.ok(!suggested.has('pass-fifth'), 'a far tier is not');
  const third = view.medium.find((row) => row.key === 'pass-third')!;
  assert.deepEqual(third.progress, { have: 400, need: 500 });
});

test('pin and unpin round-trip through the table', () => {
  const { charId } = seedCharacter();
  const pinned = pinGoal(charId, 'door-chain', NOW);
  assert.equal(pinned.view.pinned.length, 1);
  assert.equal(pinned.view.pinned[0]!.key, 'door-chain');
  assert.equal(pinned.view.pinned[0]!.pinned, true);
  assert.equal(completionRows(charId, 'door-chain'), 1, 'the row is stored');

  // Pinning again is not an error and does not duplicate the row.
  pinGoal(charId, 'door-chain', NOW);
  assert.equal(
    all('SELECT goal_key FROM character_goals WHERE character_id = ?', charId).length,
    1,
    'one row per goal',
  );

  const unpinned = unpinGoal(charId, 'door-chain', NOW);
  assert.equal(unpinned.view.pinned.length, 0);
  assert.equal(completionRows(charId, 'door-chain'), 0, 'the row is gone');
});

test('a seventh pin is refused and changes nothing', () => {
  const { charId } = seedCharacter();
  const six = ['door-one', 'first-conversation', 'pass-first', 'one-cosmetic', 'guild-join', 'first-craft'];
  for (const key of six) pinGoal(charId, key, NOW);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM character_goals WHERE character_id = ?', charId)!.n,
    MAX_PINNED_GOALS,
  );

  let error: unknown = null;
  try {
    pinGoal(charId, 'three-worlds', NOW);
  } catch (err) {
    error = err;
  }
  assert.ok(error instanceof HttpError, 'the seventh pin throws');
  assert.equal((error as HttpError).code, 'pin_limit');
  assert.match((error as HttpError).message, /six/);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM character_goals WHERE character_id = ?', charId)!.n,
    MAX_PINNED_GOALS,
    'the board still holds six',
  );
});

test('an unknown goal is refused', () => {
  const { charId } = seedCharacter();
  assert.throws(
    () => pinGoal(charId, 'become-a-god', NOW),
    (err: unknown) => err instanceof HttpError && err.code === 'no_goal',
  );
  assert.throws(
    () => unpinGoal(charId, 'become-a-god', NOW),
    (err: unknown) => err instanceof HttpError && err.code === 'no_goal',
  );
});

test('progress is read from the stored data, not from the caller', () => {
  const { charId } = seedCharacter();
  pinGoal(charId, 'door-chain', NOW);
  const before = goalsFor(loadCharacterOrThrow(charId), NOW).medium.find((row) => row.key === 'door-chain')!;
  assert.deepEqual(before.progress, { have: 0, need: 4 });

  claimQuest(charId, 'first-door-number');
  claimQuest(charId, 'first-door-notes');
  const after = goalsFor(loadCharacterOrThrow(charId), NOW).medium.find((row) => row.key === 'door-chain')!;
  assert.deepEqual(after.progress, { have: 2, need: 4 }, 'the bar follows the quests table');
  assert.equal(after.completed, false, 'a part of the chain is not the chain');
});

test('a goal pays gold once, however often the board is read', () => {
  const { charId } = seedCharacter(100);
  pinGoal(charId, 'door-one', NOW);
  assert.equal(goldOf(charId), 100, 'pinning alone pays nothing');

  claimQuest(charId, 'first-door-number');
  const first = goalsFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(first.counts.completed, 1);
  assert.equal(first.completed[0]!.key, 'door-one');
  assert.equal(first.goldEarned, 50);
  assert.equal(goldOf(charId), 150, 'the short goal paid fifty');

  const second = goalsFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(goldOf(charId), 150, 'a second read pays nothing');
  assert.equal(second.completed[0]!.completedAt, first.completed[0]!.completedAt, 'the time does not move');

  const audits = all<{ n: number }>(
    "SELECT COUNT(*) AS n FROM audit_log WHERE actor_char_id = ? AND event = 'goal.complete'",
    charId,
  );
  assert.equal(audits[0]!.n, 1, 'one completion line');
});

test('pinning a goal already at its target pays only on the next board read', () => {
  const { charId } = seedCharacter(100);
  claimQuest(charId, 'first-door-number');

  const pinned = pinGoal(charId, 'door-one', NOW);
  assert.equal(goldOf(charId), 100, 'the pin itself pays nothing');
  const row = pinned.view.pinned.find((entry) => entry.key === 'door-one')!;
  assert.equal(row.pinned, true, 'the goal is on the board');
  assert.equal(row.completed, false, 'and it is not finished by the pin');
  assert.equal(row.completedAt, null);
  assert.equal(pinned.view.counts.completed, 0);
  assert.equal(
    one<{ completed_at: number | null }>(
      'SELECT completed_at FROM character_goals WHERE character_id = ? AND goal_key = ?',
      charId,
      'door-one',
    )!.completed_at,
    null,
    'no completion is written at pin time',
  );

  const first = goalsFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(goldOf(charId), 150, 'the next board read pays the goal');
  assert.equal(first.completed[0]!.key, 'door-one');

  const second = goalsFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(goldOf(charId), 150, 'a second read pays nothing');
  assert.equal(second.completed[0]!.completedAt, first.completed[0]!.completedAt, 'the time does not move');

  // The same rule on the way out: unpinning a goal at its target pays nothing,
  // and nothing settles afterwards either, because the pin is gone.
  const other = seedCharacter(0);
  claimQuest(other.charId, 'first-door-number');
  pinGoal(other.charId, 'door-one', NOW);
  const unpinned = unpinGoal(other.charId, 'door-one', NOW);
  assert.equal(goldOf(other.charId), 0, 'unpinning pays nothing');
  assert.equal(unpinned.view.counts.completed, 0);
  assert.equal(goalsFor(loadCharacterOrThrow(other.charId), NOW).counts.completed, 0, 'nothing settles unpinned');
});

test('a goal that is not pinned never pays', () => {
  const { charId } = seedCharacter(10);
  claimQuest(charId, 'first-door-number');
  const view = goalsFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.counts.completed, 0, 'nothing is completed without a pin');
  assert.equal(goldOf(charId), 10, 'and nothing is paid');
  const row = view.short.find((entry) => entry.key === 'door-one')!;
  assert.equal(row.progress.have, 1, 'the bar still shows the truth');
  assert.equal(row.pinned, false);
});

test('finishing a goal that names an achievement unlocks the achievement once', () => {
  const { charId } = seedCharacter();
  pinGoal(charId, 'rows-chain', NOW);
  for (const questId of ['rows-arrival', 'rows-wights', 'rows-iron', 'rows-borers', 'rows-vault', 'rows-mother']) {
    claimQuest(charId, questId);
  }

  const view = goalsFor(loadCharacterOrThrow(charId), NOW);
  assert.ok(
    view.completed.some((row) => row.key === 'rows-chain'),
    'the goal is finished',
  );

  const unlocked = all<{ achievement_id: string }>(
    'SELECT achievement_id FROM character_achievements WHERE character_id = ?',
    charId,
  ).map((row) => row.achievement_id);
  assert.equal(unlocked.filter((id) => id === 'chain-breaker').length, 1, 'the achievement fired once');
  // 150 for the medium goal and 200 for Chain Breaker, each paid by its own path.
  assert.equal(goldOf(charId), 350);

  goalsFor(loadCharacterOrThrow(charId), NOW);
  goalsFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(goldOf(charId), 350, 'neither path pays twice');
});

test('a goal grants gold, a title and nothing else', () => {
  const { charId, userId } = seedCharacter();
  const before = loadCharacterOrThrow(charId);
  const itemsBefore = one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE char_id = ?', charId)!.n;

  pinGoal(charId, 'ten-worlds', NOW);
  // One location in each of ten worlds is what "set foot in ten worlds" means.
  const visited = new Set<string>();
  for (const location of LOCATIONS) {
    if (visited.has(location.worldId)) continue;
    visited.add(location.worldId);
    run('INSERT INTO discoveries (char_id, location_id, found_at) VALUES (?, ?, ?)', charId, location.id, NOW);
    if (visited.size >= 10) break;
  }
  assert.equal(visited.size, 10, 'ten worlds have a location to stand in');
  const view = goalsFor(loadCharacterOrThrow(charId), NOW);
  assert.ok(view.completed.some((row) => row.key === 'ten-worlds'));

  const after = loadCharacterOrThrow(charId);
  assert.equal(after.gold, before.gold + 300, 'a long goal pays 300 gold');
  assert.ok(after.titles.includes('Far Walker'), 'and its title');
  assert.equal(after.attributePoints, before.attributePoints, 'no attribute point');
  assert.equal(after.skillPoints, before.skillPoints, 'no skill point');
  assert.deepEqual(after.attrs, before.attrs, 'no attribute moved');
  assert.equal(after.level, before.level, 'no level');
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE char_id = ?', charId)!.n,
    itemsBefore,
    'no item',
  );
  assert.ok(
    view.completed.every((row) => [50, 150, 300].includes(row.gold)),
    'every goal pays one of the three horizon amounts',
  );
  // The pass is untouched: a goal never adds season points of its own.
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM season_progress WHERE user_id = ?', userId)?.n ?? 0,
    0,
    'no season points were written',
  );
});

test('best arena rating is the highest peak across every season, not one final rating', () => {
  const { charId } = seedCharacter();
  run(
    "INSERT INTO pvp_ratings (char_id, season, rating, peak, updated_at) VALUES (?, 'season-a', 1200, 1500, ?)",
    charId,
    NOW,
  );
  run(
    "INSERT INTO pvp_ratings (char_id, season, rating, peak, updated_at) VALUES (?, 'season-b', 1400, 1450, ?)",
    charId,
    NOW,
  );
  const view = goalsFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(
    view.best.find((line) => line.label === 'Best arena rating')!.value,
    '1500',
    'the old season peak is the record, not this season’s final rating',
  );
});

test('pass goals follow live milestones without opening the pass', () => {
  const { charId, userId } = seedCharacter();
  pinGoal(charId, 'pass-first', NOW);
  const before = goalsFor(loadCharacterOrThrow(charId), NOW).short.find((row) => row.key === 'pass-first')!;
  assert.deepEqual(before.progress, { have: 0, need: 100 });

  // Four quest claims are 120 points; only the board is read, never the pass view.
  for (let index = 0; index < 4; index += 1) {
    run(
      'INSERT INTO telemetry_event (at, name, char_ref, user_ref, props_json) VALUES (?, ?, ?, ?, ?)',
      NOW - 5000 + index * 1000,
      'quest_claimed',
      charId,
      userId,
      '{}',
    );
  }
  const after = goalsFor(loadCharacterOrThrow(charId), NOW);
  const done = after.completed.find((row) => row.key === 'pass-first');
  assert.ok(done, 'the pass goal settles on the board read');
  assert.equal(done!.progress.have, 100);
  assert.equal(goldOf(charId), 50, 'the short goal pays its gold once');
  assert.equal(
    one<{ points: number }>(
      'SELECT points FROM season_progress WHERE user_id = ? AND season_id = ?',
      userId,
      passSeasonId(NOW),
    )!.points,
    120,
    'the sync wrote the season ledger from the live milestones',
  );
});

test('the cue names the oldest open pin and every best line is a stored number', () => {
  const { charId } = seedCharacter();
  assert.equal(goalCue(loadCharacterOrThrow(charId), NOW), null, 'no pin, no cue');
  pinGoal(charId, 'rows-chain', NOW);
  pinGoal(charId, 'pass-first', NOW);
  claimQuest(charId, 'rows-arrival');
  const cue = goalCue(loadCharacterOrThrow(charId), NOW);
  assert.equal(cue, 'Six Rows Down (1/6)');

  const view = goalsFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.best.length, 4);
  for (const line of view.best) assert.ok(line.label.length > 0 && line.value.length > 0);
  assert.ok(view.best.some((line) => line.label === 'Worlds visited' && line.value === '1'));
});

test('a guild goal reads the guild tables', () => {
  const { charId } = seedCharacter();
  pinGoal(charId, 'guild-level-2', NOW);
  pinGoal(charId, 'guild-war-chest', NOW);
  seedGuild(charId, 700, ['war-chest']);

  const view = goalsFor(loadCharacterOrThrow(charId), NOW);
  const level = view.medium.find((row) => row.key === 'guild-level-2')!;
  const mission = view.medium.find((row) => row.key === 'guild-war-chest')!;
  assert.deepEqual(level.progress, { have: 2, need: 2 });
  assert.deepEqual(mission.progress, { have: 1, need: 1 });
  assert.ok(view.completed.some((row) => row.key === 'guild-war-chest'));
  // Two medium goals at 150 each, plus the Guilded achievement (100) that a
  // guild membership unlocks through its own path.
  assert.equal(goldOf(charId), 400);
  assert.equal(
    all<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE actor_char_id = ? AND event = 'goal.complete'",
      charId,
    )[0]!.n,
    2,
    'each goal paid once',
  );
});

test('a finished conversation moves the dialogue goal without a pin', () => {
  const { charId } = seedCharacter();
  finishDialogue(charId, 'oracle-first-talk');
  const view = goalsFor(loadCharacterOrThrow(charId), NOW);
  const oracle = view.short.find((row) => row.key === 'oracle-talk')!;
  assert.deepEqual(oracle.progress, { have: 1, need: 1 });
  assert.equal(oracle.completed, false, 'still needs a pin before it pays');
});
