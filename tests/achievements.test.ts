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
import { readFileSync } from 'node:fs';
import { all, run } from '../server/db.ts';
import {
  ACHIEVEMENTS,
  ACHIEVEMENT_BY_ID,
  ACHIEVEMENT_GOLD_MAX,
  ACHIEVEMENT_ATTRIBUTE_POINT_CAP,
  ACHIEVEMENT_TOTAL_ATTRIBUTE_POINTS,
  achievementRewardErrors,
} from '../server/content/achievements.ts';
import { validateContent } from '../server/content/index.ts';
import { DIALOGUES } from '../server/content/dialogues.ts';
import { LOCATION_BY_ID, LOCATIONS, NPCS, WORLDS } from '../server/content/worlds.ts';
import { ABILITY_BY_ID } from '../server/content/abilities.ts';
import { HOUSE_BY_ID } from '../server/content/housing.ts';
import { COSMETIC_SLOTS } from '../server/content/cosmetics.ts';
import { passSeasonId, passTierFor } from '../server/content/pass.ts';
import { seasonIdFor } from '../server/content/arena.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { achievementsFor, awardFor, hasAccess, syncAchievementRewards } from '../server/game/achievements.ts';
import { learnAbility, travel } from '../server/game/world.ts';
import { houseFor } from '../server/game/housing.ts';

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

test('the catalog is twenty-two achievements, and the content validator accepts it', () => {
  assert.equal(ACHIEVEMENTS.length, 22);
  assert.equal(new Set(ACHIEVEMENTS.map((entry) => entry.id)).size, 22, 'ids are unique');
  assert.deepEqual(validateContent(), []);
  for (const entry of ACHIEVEMENTS) {
    assert.ok(entry.gold >= 50 && entry.gold <= ACHIEVEMENT_GOLD_MAX, `${entry.id} pays inside the band`);
    assert.ok(entry.desc.trim().length > 0, `${entry.id} explains itself`);
  }
});

test('no achievement grants an item, experience or a real-money price', () => {
  const allowed = new Set(['id', 'name', 'desc', 'icon', 'category', 'gold', 'title', 'check', 'rewards']);
  const rewardKinds = new Set(['attribute_points', 'skill_points', 'ability', 'access', 'gold', 'title']);
  for (const entry of ACHIEVEMENTS) {
    for (const key of Object.keys(entry)) {
      assert.ok(allowed.has(key), `${entry.id} must not carry ${key}`);
    }
    for (const reward of entry.rewards ?? []) {
      assert.ok(rewardKinds.has(reward.kind), `${entry.id} pays a known reward kind`);
    }
    const text = JSON.stringify(entry).toLowerCase();
    for (const banned of ['price', 'purchase', 'usd', 'stripe', 'real money', 'itemid']) {
      assert.ok(!text.includes(banned), `${entry.id} must not mention ${banned}`);
    }
  }
});

test('the reward extras are valid and stay inside the attribute-point cap', () => {
  assert.deepEqual(achievementRewardErrors(), []);
  assert.ok(ACHIEVEMENT_TOTAL_ATTRIBUTE_POINTS <= ACHIEVEMENT_ATTRIBUTE_POINT_CAP);
  assert.equal(ACHIEVEMENT_TOTAL_ATTRIBUTE_POINTS, 7, 'seven points across the whole catalog');

  const byId = (id: string) => ACHIEVEMENT_BY_ID.get(id)!.rewards ?? [];
  assert.deepEqual(byId('world-boss'), [{ kind: 'attribute_points', amount: 1 }]);
  assert.deepEqual(byId('undefeated'), [{ kind: 'attribute_points', amount: 2 }]);
  assert.deepEqual(byId('world-walker'), [{ kind: 'attribute_points', amount: 1 }]);
  assert.deepEqual(byId('fourteen-voices'), [{ kind: 'attribute_points', amount: 1 }]);
  assert.ok(byId('cartographer').some((reward) => reward.kind === 'access' && reward.accessId === 'wayfarer'));
  assert.ok(byId('collector').some((reward) => reward.kind === 'access' && reward.accessId === 'extra-decor-slot'));
  assert.ok(byId('seasoned').some((reward) => reward.kind === 'skill_points' && reward.amount === 1));
  assert.ok(byId('seasoned').some((reward) => reward.kind === 'access' && reward.accessId === 'free-ability-learn'));
  const easy = ['first-door', 'first-words', 'first-blood', 'first-friend', 'licensed', 'curious', 'the-number'];
  for (const id of easy) {
    assert.equal(byId(id).length, 0, `${id} stays a gold-only record`);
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
  assert.equal(view.total, 22);
  assert.equal(view.list.length, 22);
  assert.equal(view.soloTotal, 20, '20 of the 22 records can be earned alone');
  const socialRows = view.list.filter((entry) => entry.socialNeed !== null);
  assert.deepEqual(
    socialRows.map((entry) => [entry.id, entry.socialNeed]).sort(),
    [
      ['first-friend', 'friend'],
      ['guilded', 'guild'],
    ],
    'only the guild and friend records need another player',
  );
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
  assert.equal(JSON.stringify(after.attrs), attrs, 'no attribute was spent for the player');
  assert.equal(after.power, before.power, 'power is untouched until a point is spent');

  const rows = all<{ achievement_id: string }>(
    'SELECT achievement_id FROM character_achievements WHERE character_id = ?',
    charId,
  );
  const expectedPoints = rows.reduce(
    (sum, row) =>
      sum +
      (ACHIEVEMENT_BY_ID.get(row.achievement_id)?.rewards ?? []).reduce(
        (inner, reward) => inner + (reward.kind === 'attribute_points' ? reward.amount : 0),
        0,
      ),
    0,
  );
  const expectedSkillPoints = rows.reduce(
    (sum, row) =>
      sum +
      (ACHIEVEMENT_BY_ID.get(row.achievement_id)?.rewards ?? []).reduce(
        (inner, reward) => inner + (reward.kind === 'skill_points' ? reward.amount : 0),
        0,
      ),
    0,
  );
  assert.equal(after.attributePoints, before.attributePoints + expectedPoints);
  assert.equal(after.skillPoints, before.skillPoints + expectedSkillPoints);
  assert.equal(rows.length, new Set(rows.map((row) => row.achievement_id)).size, 'one row per achievement');
  const expected = rows.reduce((sum, row) => sum + (ACHIEVEMENT_BY_ID.get(row.achievement_id)?.gold ?? 0), 0);
  assert.equal(after.gold, before.gold + expected, 'each unlock paid exactly its gold, once');
});

/* --------------------------------------------------------- the new payouts -- */

/** A trainer and an art it teaches, so the learn paths run on real content. */
function trainerHere(): { locationId: string; abilityId: string; otherAbilityId: string } {
  const trainer = NPCS.find((npc) => (npc.trains ?? []).length > 1)!;
  const learnable = (trainer.trains ?? [])
    .map((id) => ABILITY_BY_ID.get(id))
    .filter((ability) => Boolean(ability) && !ability!.questOnly)
    .sort((a, b) => a!.minLevel - b!.minLevel);
  return { locationId: trainer.locationId, abilityId: learnable[0]!.id, otherAbilityId: learnable[1]!.id };
}

function moveTo(charId: string, locationId: string): void {
  run('UPDATE characters SET location_id = ?, level = 25 WHERE id = ?', locationId, charId);
}

function grantAccess(charId: string, accessId: string): void {
  run('INSERT INTO character_access (character_id, access_id, granted_at) VALUES (?, ?, ?)', charId, accessId, NOW);
}

test('a hard record pays its attribute points once and never pays them twice', () => {
  const { charId } = seedCharacter(0);
  run(
    `INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at)
     VALUES (?, ?, 1300, 1300, 5, 0, 5, 5, ?)`,
    charId,
    seasonIdFor(NOW),
    NOW,
  );
  const before = loadCharacterOrThrow(charId);
  const unlocks = awardFor(charId, [], NOW);
  const undefeated = unlocks.find((entry) => entry.id === 'undefeated')!;
  assert.deepEqual(
    undefeated.rewards.map((reward) => `${reward.kind}:${reward.amount}`),
    ['attribute_points:2'],
    'the unlock names its reward',
  );

  const after = loadCharacterOrThrow(charId);
  assert.equal(after.attributePoints, before.attributePoints + 2, 'the points landed in the spendable pool');
  assert.equal(after.gold, before.gold + 300, 'the gold is still paid once');

  awardFor(charId, [], NOW);
  syncAchievementRewards(charId, NOW);
  const again = loadCharacterOrThrow(charId);
  assert.equal(again.attributePoints, after.attributePoints, 'a second pass pays nothing');
  assert.equal(again.gold, after.gold, 'and no gold either');
});

test('an unlock from before this batch gets its new reward on the next pass, and its gold is not repaid', () => {
  const { charId } = seedCharacter(0);
  // Unlocked in the old world: a ledger row and its gold, no reward rows.
  run(
    'INSERT INTO character_achievements (character_id, achievement_id, unlocked_at) VALUES (?, ?, ?)',
    charId,
    'world-boss',
    NOW - 86_400_000,
  );
  run('UPDATE characters SET gold = 200 WHERE id = ?', charId);

  syncAchievementRewards(charId, NOW);
  const after = loadCharacterOrThrow(charId);
  assert.equal(after.attributePoints, 1, 'the attribute point arrives late');
  assert.equal(after.gold, 200, 'the gold was paid when it unlocked and is not paid again');

  syncAchievementRewards(charId, NOW);
  awardFor(charId, [], NOW);
  const again = loadCharacterOrThrow(charId);
  assert.equal(again.attributePoints, 1, 'one reward, one payment');
  assert.equal(again.gold, 200);
});

test('a skill point learns an art, and the gold path still works beside it', () => {
  const { locationId, abilityId } = trainerHere();

  const rich = seedCharacter(5_000);
  moveTo(rich.charId, locationId);
  const paid = learnAbility(loadCharacterOrThrow(rich.charId), abilityId, 'gold');
  assert.equal(paid.payment, 'gold');
  assert.ok(paid.cost > 0);
  assert.ok(paid.gold < 5_000, 'gold was spent');

  const pointed = seedCharacter(0);
  moveTo(pointed.charId, locationId);
  run('UPDATE characters SET skill_points = 1 WHERE id = ?', pointed.charId);
  const learned = learnAbility(loadCharacterOrThrow(pointed.charId), abilityId, 'skill');
  assert.equal(learned.payment, 'skill');
  assert.equal(learned.cost, 0);
  const after = loadCharacterOrThrow(pointed.charId);
  assert.equal(after.skillPoints, 0, 'one skill point was spent');
  assert.equal(after.gold, 0, 'no gold was needed');
  assert.ok(
    all<{ ability_id: string }>('SELECT ability_id FROM abilities WHERE char_id = ?', pointed.charId).some(
      (row) => row.ability_id === abilityId,
    ),
    'the art is known',
  );

  const broke = seedCharacter(0);
  moveTo(broke.charId, locationId);
  run('UPDATE characters SET skill_points = 0 WHERE id = ?', broke.charId);
  assert.throws(
    () => learnAbility(loadCharacterOrThrow(broke.charId), abilityId, 'skill'),
    /skill point/i,
    'a skill point cannot be faked',
  );
});

test('a free ability learn is used first and is consumed once', () => {
  const { locationId, abilityId, otherAbilityId } = trainerHere();
  const { charId } = seedCharacter(5_000);
  moveTo(charId, locationId);
  grantAccess(charId, 'free-ability-learn');
  assert.equal(hasAccess(charId, 'free-ability-learn'), true);

  const first = learnAbility(loadCharacterOrThrow(charId), abilityId, 'gold');
  assert.equal(first.free, true, 'the free learn is used even when gold is offered');
  assert.equal(first.payment, 'free');
  assert.equal(loadCharacterOrThrow(charId).gold, 5_000, 'the free learn costs nothing');
  assert.equal(hasAccess(charId, 'free-ability-learn'), false, 'the access is spent');

  const second = learnAbility(loadCharacterOrThrow(charId), otherAbilityId, 'gold');
  assert.equal(second.free, false, 'the next art is paid for normally');
  assert.equal(second.payment, 'gold');
  assert.ok(loadCharacterOrThrow(charId).gold < 5_000);
});

test('Wayfarer halves travel stamina, and the point is never free', () => {
  const route = LOCATIONS.find(
    (place) => place.exits.length > 0 && LOCATION_BY_ID.has(place.exits[0]!) && place.id !== place.exits[0],
  )!;
  const target = LOCATION_BY_ID.get(route.exits[0]!)!;

  // Below the derived cap, so the clamp in refreshDerived cannot hide the cost.
  const walker = seedCharacter(0);
  run(
    'UPDATE characters SET location_id = ?, world_id = ?, stamina = 30 WHERE id = ?',
    route.id,
    route.worldId,
    walker.charId,
  );
  travel(walker.charId, target.id);
  const plain = 30 - loadCharacterOrThrow(walker.charId).stamina;
  assert.ok(plain > 0, 'a step costs stamina');

  const wayfarer = seedCharacter(0);
  run(
    'UPDATE characters SET location_id = ?, world_id = ?, stamina = 30 WHERE id = ?',
    route.id,
    route.worldId,
    wayfarer.charId,
  );
  grantAccess(wayfarer.charId, 'wayfarer');
  travel(wayfarer.charId, target.id);
  const half = 30 - loadCharacterOrThrow(wayfarer.charId).stamina;
  assert.equal(half, Math.max(1, Math.floor(plain / 2)), 'half the cost, rounded down, never zero');
});

test('the extra decor slot access adds one placeable slot to a real house', () => {
  const plain = seedCharacter(0);
  run(
    "INSERT INTO houses (char_id, house_type, price_paid, purchased_at, updated_at) VALUES (?, 'lodging', 0, ?, ?)",
    plain.charId,
    NOW,
    NOW,
  );
  const base = HOUSE_BY_ID.get('lodging')!.slots;
  assert.equal(houseFor(loadCharacterOrThrow(plain.charId)).house!.slots, base);

  const collector = seedCharacter(0);
  run(
    "INSERT INTO houses (char_id, house_type, price_paid, purchased_at, updated_at) VALUES (?, 'lodging', 0, ?, ?)",
    collector.charId,
    NOW,
    NOW,
  );
  grantAccess(collector.charId, 'extra-decor-slot');
  assert.equal(houseFor(loadCharacterOrThrow(collector.charId)).house!.slots, base + 1);
});

test('the panel view lists each reward in plain words', () => {
  const { charId } = seedCharacter(0);
  const view = achievementsFor(loadCharacterOrThrow(charId), NOW);
  const cartographer = view.list.find((entry) => entry.id === 'cartographer')!;
  assert.deepEqual(
    cartographer.rewards.map((reward) => reward.label),
    ['+2 attribute points', 'Wayfarer: travel costs half the stamina'],
  );
  const seasoned = view.list.find((entry) => entry.id === 'seasoned')!;
  assert.deepEqual(
    seasoned.rewards.map((reward) => reward.label),
    ['+1 skill point', 'One free ability learn'],
  );
  const easy = view.list.find((entry) => entry.id === 'first-blood')!;
  assert.deepEqual(easy.rewards, [], 'an easy record has no extras to print');
});

test('the panel lede counts the live catalog instead of a fixed twenty', () => {
  const panel = readFileSync('web/src/panels/Achievements.tsx', 'utf8');
  assert.match(panel, /\{formatCount\(view\.total\)\} records of things you did/);
  assert.doesNotMatch(panel, /Twenty records/);
  assert.match(panel, /records can be\s+earned alone/);
  assert.match(panel, /needs a friend/);
  assert.match(panel, /entry\.socialNeed/);
  assert.equal(ACHIEVEMENTS.length, 22, 'the live catalog is still twenty-two');
});
