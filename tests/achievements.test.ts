/**
 * Achievements: the checks fire on the real events, pay once, and never grant
 * power or anything bought with money.
 *
 * The module is driven directly against the throwaway database from
 * `scripts/test.mjs`. Each test seeds the data the check reads — a claimed quest,
 * a visited dialogue node, an arena streak — and then calls `awardFor` the way the
 * game module does, so a check that only passes because the panel was opened
 * would fail here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, run } from '../server/db.ts';
import { ACHIEVEMENTS, ACHIEVEMENT_BY_ID, ACHIEVEMENT_GOLD_MAX } from '../server/content/achievements.ts';
import { validateContent } from '../server/content/index.ts';
import { DIALOGUES } from '../server/content/dialogues.ts';
import { LOCATIONS, WORLDS } from '../server/content/worlds.ts';
import { COSMETIC_SLOTS } from '../server/content/cosmetics.ts';
import { passSeasonId, passTierFor } from '../server/content/pass.ts';
import { seasonIdFor } from '../server/content/arena.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { achievementsFor, awardFor } from '../server/game/achievements.ts';

const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(gold = 0): { userId: string; charId: string; name: string } {
  seq += 1;
  const user = `u-ach-${RUN}-${seq}`;
  const charId = `c-ach-${RUN}-${seq}`;
  const name = `Ach ${RUN} ${seq}`;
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

function unlockedIds(charId: string): string[] {
  return all<{ achievement_id: string }>(
    'SELECT achievement_id FROM character_achievements WHERE character_id = ?',
    charId,
  ).map((row) => row.achievement_id);
}

function claimQuest(charId: string, questId: string): void {
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at)
     VALUES (?, ?, ?, 'claimed', '{}', ?, ?)`,
    `${charId}:${questId}`,
    charId,
    questId,
    NOW,
    NOW,
  );
}

test('the catalog is twenty achievements, and the content validator accepts it', () => {
  assert.equal(ACHIEVEMENTS.length, 20);
  assert.equal(new Set(ACHIEVEMENTS.map((entry) => entry.id)).size, 20, 'ids are unique');
  assert.deepEqual(validateContent(), []);
  for (const entry of ACHIEVEMENTS) {
    assert.ok(entry.gold >= 50 && entry.gold <= ACHIEVEMENT_GOLD_MAX, `${entry.id} pays inside the band`);
    assert.ok(entry.desc.trim().length > 0, `${entry.id} explains itself`);
  }
});

test('no achievement grants power, an item or a real-money price', () => {
  const allowed = new Set(['id', 'name', 'desc', 'icon', 'category', 'gold', 'title', 'check']);
  for (const entry of ACHIEVEMENTS) {
    for (const key of Object.keys(entry)) {
      assert.ok(allowed.has(key), `${entry.id} must not carry ${key}`);
    }
    const text = JSON.stringify(entry).toLowerCase();
    for (const banned of ['price', 'purchase', 'usd', 'stripe', 'attribute', 'power', 'attack', 'defense']) {
      assert.ok(!text.includes(banned), `${entry.id} must not mention ${banned}`);
    }
  }
});

test('a fresh character has nothing, and an event check only fires from its event', () => {
  const { charId } = seedCharacter(0);
  assert.deepEqual(awardFor(charId), [], 'opening the panel unlocks nothing');
  assert.deepEqual(unlockedIds(charId), []);

  const unlocks = awardFor(charId, ['combat_win']);
  assert.deepEqual(
    unlocks.map((entry) => entry.id),
    ['first-blood'],
  );
  assert.equal(loadCharacterOrThrow(charId).gold, 50);
  assert.deepEqual(awardFor(charId, ['combat_win']), [], 'a second win does not pay twice');
  assert.equal(loadCharacterOrThrow(charId).gold, 50);
});

test('a boss win and a world-boss contribution are separate events', () => {
  const { charId } = seedCharacter(0);
  const boss = awardFor(charId, ['combat_win', 'boss_win']).map((entry) => entry.id);
  assert.deepEqual(boss.sort(), ['boss-down', 'first-blood']);
  const world = awardFor(charId, ['world_boss']).map((entry) => entry.id);
  assert.deepEqual(world, ['world-boss']);
});

test('a claimed quest unlocks the quest records', () => {
  const { charId } = seedCharacter(0);
  claimQuest(charId, 'first-door-teeth');
  const ids = awardFor(charId).map((entry) => entry.id);
  assert.ok(ids.includes('first-door'), 'the first-door quest is read from the quests table');
});

test('a five-quest chain unlocks Chain Breaker, and a chain in five worlds unlocks World Walker', () => {
  const { charId } = seedCharacter(0);
  // The Glass Coast ledger chain: arrival -> iron -> drones -> ember -> hooks.
  for (const questId of ['ledger-arrival', 'ledger-iron', 'ledger-drones', 'ledger-ember', 'ledger-hooks']) {
    claimQuest(charId, questId);
  }
  const ids = awardFor(charId).map((entry) => entry.id);
  assert.ok(ids.includes('chain-breaker'), 'five linked quests are a chain');

  // One linked pair in four more worlds reaches five worlds.
  for (const [first, second] of [
    ['cinder-salvage', 'ashen-throne'],
    ['mist-patrol', 'scroll-recovery'],
    ['subway-sweep', 'skyline-breach'],
    ['scrap-run', 'titan-core'],
  ]) {
    claimQuest(charId, first!);
    claimQuest(charId, second!);
  }
  assert.ok(
    awardFor(charId)
      .map((entry) => entry.id)
      .includes('world-walker'),
  );
});

test('titles unlock the two title records', () => {
  const { charId } = seedCharacter(0);
  run('UPDATE characters SET titles_json = ? WHERE id = ?', JSON.stringify(['Licensed', 'Heir Apparent']), charId);
  const ids = awardFor(charId).map((entry) => entry.id);
  assert.ok(ids.includes('licensed'));
  assert.ok(ids.includes('heir-apparent'));
});

test('finishing a tree, asking three branches and the Oracle’s number are read from the dialogue tables', () => {
  const { charId } = seedCharacter(0);
  const oracle = DIALOGUES.find((dialogue) => dialogue.id === 'oracle-first-talk')!;
  const endNode = oracle.nodes.find((node) => node.choices.some((choice) => choice.nextNodeId === null))!;
  const visit = (nodeId: string) =>
    run(
      'INSERT INTO character_dialogue_visits (character_id, dialogue_id, node_id, visited_at) VALUES (?, ?, ?, ?)',
      charId,
      oracle.id,
      nodeId,
      NOW,
    );

  visit(endNode.id);
  assert.ok(
    awardFor(charId, [], NOW)
      .map((entry) => entry.id)
      .includes('first-words'),
  );

  // The end node may be one of the branches, so only add the ones not seen yet.
  for (const nodeId of ['oracle-number', 'oracle-doors', 'oracle-self']) {
    if (nodeId !== endNode.id) visit(nodeId);
  }
  run(
    `INSERT INTO character_dialogue_state (character_id, dialogue_id, current_node_id, flags_json, updated_at)
     VALUES (?, ?, '', ?, ?)`,
    charId,
    oracle.id,
    JSON.stringify(['asked-number']),
    NOW,
  );
  const ids = awardFor(charId, [], NOW).map((entry) => entry.id);
  assert.ok(ids.includes('curious'), 'three branches in one tree');
  assert.ok(ids.includes('the-number'), 'the Oracle was asked about the number');
});

test('an arena win streak of five unlocks Undefeated and grants its title', () => {
  const { charId } = seedCharacter(0);
  run(
    `INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at)
     VALUES (?, ?, 1300, 1300, 5, 0, 5, 5, ?)`,
    charId,
    seasonIdFor(NOW),
    NOW,
  );
  const ids = awardFor(charId, [], NOW).map((entry) => entry.id);
  assert.ok(ids.includes('undefeated'));
  assert.ok(loadCharacterOrThrow(charId).titles.includes('Undefeated'), 'the title is on the character');
});

test('exploration, social and collection records read their own tables', () => {
  const { charId, userId } = seedCharacter(0);

  for (const world of WORLDS) {
    const location = LOCATIONS.find((entry) => entry.worldId === world.id)!;
    run(
      'INSERT INTO discoveries (char_id, location_id, found_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      charId,
      location.id,
      NOW,
    );
  }
  run(
    "INSERT INTO houses (char_id, house_type, price_paid, purchased_at, updated_at) VALUES (?, 'cottage', 0, ?, ?)",
    charId,
    NOW,
    NOW,
  );
  run(
    `INSERT INTO guilds (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 20, ?, ?)`,
    `g-ach-${RUN}`,
    `Ach Guild ${RUN}`,
    `ach guild ${RUN}`,
    `A${RUN.slice(0, 2)}`,
    `a${RUN.slice(0, 2)}`,
    charId,
    NOW,
    NOW,
  );
  run(
    "INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, 'officer', ?)",
    `g-ach-${RUN}`,
    charId,
    NOW,
  );
  const other = seedCharacter(0);
  run(
    "INSERT INTO friendships (id, requester_char_id, addressee_char_id, status, created_at, responded_at) VALUES (?, ?, ?, 'accepted', ?, ?)",
    `f-ach-${RUN}`,
    charId,
    other.charId,
    NOW,
    NOW,
  );
  for (const slot of COSMETIC_SLOTS) {
    run(
      'INSERT INTO cosmetic_equipped (character_id, slot, cosmetic_id, equipped_at) VALUES (?, ?, ?, ?)',
      charId,
      slot.id,
      slot.id === 'outfit'
        ? 'ashen-duelist'
        : slot.id === 'mount'
          ? 'star-moth'
          : slot.id === 'vfx'
            ? 'ember-aura'
            : 'bronze-laurel',
      NOW,
    );
  }
  for (const cosmeticId of ['ashen-duelist', 'star-moth', 'ember-aura', 'bronze-laurel', 'paper-crane']) {
    run(
      'INSERT INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, 0)',
      userId,
      cosmeticId,
      NOW,
    );
  }
  run(
    'INSERT INTO season_progress (user_id, season_id, points, last_event_id, day_start, day_points, updated_at) VALUES (?, ?, 1500, 0, 0, 0, ?)',
    userId,
    passSeasonId(NOW),
    NOW,
  );

  const ids = awardFor(charId, [], NOW).map((entry) => entry.id);
  for (const id of ['cartographer', 'homeowner', 'guilded', 'first-friend', 'dressed', 'collector', 'seasoned']) {
    assert.ok(ids.includes(id), `${id} should unlock from the seeded data`);
  }
  assert.equal(passTierFor(1500), 5, 'tier five is the pass milestone the record names');
});

test('the panel view reports progress from the same data the checks use', () => {
  const { charId } = seedCharacter(0);
  const oracle = DIALOGUES.find((dialogue) => dialogue.id === 'oracle-first-talk')!;
  const endNode = oracle.nodes.find((node) => node.choices.some((choice) => choice.nextNodeId === null))!;
  run(
    'INSERT INTO character_dialogue_visits (character_id, dialogue_id, node_id, visited_at) VALUES (?, ?, ?, ?)',
    charId,
    oracle.id,
    endNode.id,
    NOW,
  );

  const view = achievementsFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(view.total, 20);
  assert.equal(view.list.length, 20);
  const voices = view.list.find((entry) => entry.id === 'fourteen-voices')!;
  assert.equal(voices.progress.have, 1);
  assert.equal(voices.progress.need, DIALOGUES.length);
  assert.equal(voices.unlocked, false, 'one tree is not all fourteen');
  const firstWords = view.list.find((entry) => entry.id === 'first-words')!;
  assert.equal(firstWords.progress.have, 1);
  assert.equal(firstWords.progress.need, 1);
  assert.equal(firstWords.unlocked, false, 'the view never unlocks anything by itself');

  awardFor(charId);
  const after = achievementsFor(loadCharacterOrThrow(charId), NOW);
  assert.equal(after.list.find((entry) => entry.id === 'first-words')!.unlocked, true);
  assert.equal(after.unlocked, 1);
  assert.equal(after.goldEarned, ACHIEVEMENT_BY_ID.get('first-words')!.gold);
});

test('a full unlock pays every achievement once and leaves the character sheet alone', () => {
  const { charId } = seedCharacter(0);
  const before = loadCharacterOrThrow(charId);
  const attrs = JSON.stringify(before.attrs);

  // Every data check at once, plus the three events.
  for (const quest of [
    'first-door-teeth',
    'ledger-arrival',
    'ledger-iron',
    'ledger-drones',
    'ledger-ember',
    'ledger-hooks',
  ]) {
    claimQuest(charId, quest);
  }
  run('UPDATE characters SET titles_json = ? WHERE id = ?', JSON.stringify(['Licensed', 'Heir Apparent']), charId);
  run(
    `INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at)
     VALUES (?, ?, 1300, 1300, 5, 0, 5, 5, ?)`,
    charId,
    seasonIdFor(NOW),
    NOW,
  );
  awardFor(charId, ['combat_win', 'boss_win', 'world_boss'], NOW);

  const after = loadCharacterOrThrow(charId);
  assert.equal(JSON.stringify(after.attrs), attrs, 'no attribute point was granted');
  assert.equal(after.power, before.power, 'no power was granted');
  assert.equal(after.attributePoints, before.attributePoints);
  assert.equal(after.skillPoints, before.skillPoints);

  const rows = all<{ achievement_id: string }>(
    'SELECT achievement_id FROM character_achievements WHERE character_id = ?',
    charId,
  );
  assert.equal(rows.length, new Set(rows.map((row) => row.achievement_id)).size, 'one row per achievement');
  const expected = rows.reduce((sum, row) => sum + (ACHIEVEMENT_BY_ID.get(row.achievement_id)?.gold ?? 0), 0);
  assert.equal(after.gold, before.gold + expected, 'each unlock paid exactly its gold, once');
});
