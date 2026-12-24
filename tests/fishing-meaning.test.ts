/**
 * Fishing: the fourth profession, its spots, exact odds and server cast.
 *
 * These tests prove the promises the panel makes: a spot is usable only at its
 * location, one roll picks exactly the displayed odds, a racing second cast
 * cannot spend stamina twice, an empty cast still costs the stated stamina and
 * says so, catches use the normal reward path and pay fishing mastery, a tier up
 * is announced like other professions, existing characters keep their counters
 * and start fishing at 0, and fishing appears exactly once in every trade list.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { one, run } from '../server/db.ts';
import { validateContent } from '../server/content/index.ts';
import {
  FISHING_SPOTS,
  FISHING_SPOT_BY_ID,
  FISHING_STAMINA,
  fishingContentErrors,
  fishingOdds,
  fishingTotalWeight,
} from '../server/content/fishing.ts';
import { ITEM_BY_ID, RECIPES, RECIPE_BY_ID } from '../server/content/items.ts';
import {
  PROFESSION_IDS,
  TIER_NAMES,
  TIER_TITLES,
  professionViewsFor,
} from '../server/content/professions.ts';
import { PROFESSION_CHOICES } from '../server/content/prestige.ts';
import { GOALS, GOAL_PROFESSIONS } from '../server/content/goals.ts';
import { LOCATION_BY_ID } from '../server/content/worlds.ts';
import { fish, fishingPointsForCatch, rollFishingCatch } from '../server/game/fishing.ts';
import { addItem, countMaterials, loadCharacterOrThrow } from '../server/game/character.ts';
import { craft } from '../server/game/inventory.ts';
import { buildState } from '../server/game/state.ts';
import { generateItem } from '../server/game/loot.ts';
import { sellValue } from '../server/game/formulas.ts';
import { customizationFor } from '../server/game/playermanagement.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

/* ------------------------------------------------------------------ seed -- */

function seedCharacter(
  options: {
    locationId?: string;
    stamina?: number;
    level?: number;
    gold?: number;
    professions?: Record<string, number>;
    professionJson?: string;
  } = {},
): string {
  seq += 1;
  const user = `u-fish-${RUN}-${seq}`;
  const charId = `c-fish-${RUN}-${seq}`;
  const name = `Fish ${RUN} ${seq}`;
  const locationId = options.locationId ?? 'nexus-plaza';
  const worldId = LOCATION_BY_ID.get(locationId)?.worldId ?? 'crossroads';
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
             100, 100, 100, ?, ?, 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    user,
    name,
    name.toLowerCase(),
    worldId,
    locationId,
    NOW,
    NOW,
  );
  run(
    'UPDATE characters SET gold = ?, level = ?, profession_json = ?, stamina = ? WHERE id = ?',
    options.gold ?? 0,
    options.level ?? 40,
    options.professionJson ?? JSON.stringify(options.professions ?? {}),
    options.stamina ?? 100,
    charId,
  );
  return charId;
}

function withRandom<T>(value: number, fn: () => T): T {
  const original = Math.random;
  Math.random = () => value;
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

function professionJson(charId: string): Record<string, number> {
  return JSON.parse(
    one<{ profession_json: string }>('SELECT profession_json FROM characters WHERE id = ?', charId)!.profession_json,
  ) as Record<string, number>;
}

function pointsOf(charId: string, profession: string): number {
  return professionJson(charId)[profession] ?? 0;
}

function staminaOf(charId: string): number {
  return one<{ stamina: number }>('SELECT stamina FROM characters WHERE id = ?', charId)!.stamina;
}

/* --------------------------------------------------------- content/economy -- */

test('fishing content validates and catches connect to materials and recipes', () => {
  assert.deepEqual(validateContent(), [], 'content validates');
  assert.deepEqual(fishingContentErrors(), [], 'fishing content validates');

  const catchIds = [...new Set(FISHING_SPOTS.flatMap((spot) => spot.catches.map((entry) => entry.itemId)))];
  assert.equal(catchIds.length, 9, 'nine catches across three spots');
  assert.ok(catchIds.length >= 6 && catchIds.length <= 10);

  for (const spot of FISHING_SPOTS) {
    assert.ok(LOCATION_BY_ID.has(spot.locationId), `${spot.id} sits at a real location`);
    const weights = spot.catches.map((entry) => entry.weight);
    assert.deepEqual(weights, [...weights].sort((a, b) => b - a), `${spot.id} lists common-to-rare weights`);
    assert.equal(fishingTotalWeight(spot), 100, `${spot.id} odds are whole percentages`);
    assert.ok(spot.emptyWeight > 0, `${spot.id} has an honest empty slice`);
  }

  for (const catchId of catchIds) {
    const item = ITEM_BY_ID.get(catchId);
    assert.ok(item, `${catchId} exists`);
    assert.ok(item!.kind === 'material' || item!.kind === 'consumable', `${catchId} is a material or consumable`);
    assert.equal(item!.slot, 'none', `${catchId} is never worn`);
    assert.equal(item!.power, 0, `${catchId} grants no combat power`);
    assert.equal(item!.defense, 0, `${catchId} grants no combat defence`);
    assert.ok(sellValue(generateItem(catchId, 'common')) > 0, `${catchId} sells to a vendor like other materials`);
  }

  const fedRecipes = RECIPES.filter((recipe) => recipe.materials.some((material) => catchIds.includes(material.id)));
  assert.ok(fedRecipes.length >= 3, 'catches feed at least three recipes');
  assert.ok(fedRecipes.some((recipe) => recipe.profession === 'alchemy'), 'alchemy uses catches');
  assert.ok(fedRecipes.some((recipe) => recipe.profession === 'smithing'), 'smithing uses catches');

  const discovery = RECIPE_BY_ID.get('brew-coolant-tonic')!;
  assert.equal(discovery.discovery, 'fish');
  assert.deepEqual(discovery.discoverOn, { kind: 'fish', itemId: 'coolant-eel' });

  // A caught material really does become a crafted consumable at the bench.
  const crafter = seedCharacter({ gold: 1_000, level: 40, professions: { alchemy: 10 } });
  run(
    'INSERT INTO character_recipes (char_id, recipe_id, learned_at, source) VALUES (?, ?, ?, ?)',
    crafter,
    'brew-coolant-tonic',
    NOW,
    'gather',
  );
  addItem(crafter, generateItem('coolant-eel', 'common'), 1);
  addItem(crafter, generateItem('aether-dust', 'common'), 1);
  craft(crafter, 'brew-coolant-tonic');
  assert.equal(countMaterials(crafter, 'energy-tonic'), 2, 'the fish recipe brews its two doses');
  assert.equal(countMaterials(crafter, 'coolant-eel'), 0, 'the catch was consumed');
});

/* -------------------------------------------------------------- odds table -- */

test('the displayed odds table matches the server roll and weights exactly', () => {
  for (const spot of FISHING_SPOTS) {
    const total = fishingTotalWeight(spot);
    const odds = fishingOdds(spot);
    assert.equal(odds.length, spot.catches.length + 1, `${spot.id} lists every catch and the empty result`);
    assert.equal(odds[odds.length - 1]!.itemId, null, `${spot.id} puts the empty result last`);
    const sum = odds.reduce((accumulator, entry) => accumulator + entry.chance, 0);
    assert.ok(Math.abs(sum - 1) < 1e-12, `${spot.id} chances sum to 1`);
    let cursor = 0;
    for (const entry of odds) {
      assert.equal(entry.chance, entry.weight / total, `${spot.id} prints weight/total`);
      assert.equal(
        rollFishingCatch(spot, (cursor + entry.weight / 2) / total),
        entry.itemId,
        `${spot.id} roll lands on ${entry.itemId ?? 'empty'} in its slice`,
      );
      cursor += entry.weight;
    }
    assert.equal(cursor, total);
  }

  const char = seedCharacter({ locationId: 'dustport' });
  const state = buildState(char);
  const viewSpot = state.location.fishingSpots.find((spot) => spot.id === 'dustport-docks')!;
  assert.ok(viewSpot, 'the location view carries the spot');
  assert.equal(viewSpot.stamina, FISHING_STAMINA);
  const spot = FISHING_SPOT_BY_ID.get('dustport-docks')!;
  assert.deepEqual(
    viewSpot.odds.map((entry) => ({
      itemId: entry.itemId,
      name: entry.name,
      weight: entry.weight,
      chance: entry.chance,
    })),
    fishingOdds(spot).map((entry) => ({
      itemId: entry.itemId,
      name: entry.itemId ? ITEM_BY_ID.get(entry.itemId)!.name : 'Nothing',
      weight: entry.weight,
      chance: entry.chance,
    })),
    'the printed table is the roll table',
  );
  assert.equal(Math.round(viewSpot.odds[0]!.chance * 100), 50, 'common catch prints 50%');
});

/* ----------------------------------------------------------- server cast -- */

test('racing casts spend stamina once and never go negative', () => {
  const source = readFileSync(resolve(ROOT, 'server/game/fishing.ts'), 'utf8');
  assert.match(source, /UPDATE characters SET stamina = stamina - \? WHERE id = \? AND stamina >= \?/);
  assert.match(
    source,
    /if \(consumed\.changes !== 1\) throw new HttpError\(400, 'Not enough stamina to cast a line\.', 'no_stamina'\)/,
  );

  const char = seedCharacter({ locationId: 'dustport', stamina: 10 });
  const first = withRandom(0.1, () => fish(char, 'dustport-docks'));
  assert.equal(first.caught, true);
  assert.equal(first.itemId, 'rust-minnow');
  assert.equal(first.stamina, 4);
  assert.equal(first.points, 1);

  assert.throws(
    () => withRandom(0.1, () => fish(char, 'dustport-docks')),
    (error: unknown) => (error as { code?: string }).code === 'no_stamina',
    'the racing second cast is refused',
  );
  assert.equal(staminaOf(char), 4, 'only one cast spent stamina');
  assert.equal(pointsOf(char, 'fishing'), 1, 'only one cast paid points');
  assert.equal(countMaterials(char, 'rust-minnow'), 1, 'only one catch entered the bag');

  const receipt = one<{ item_template_id: string; ref_type: string; ref_id: string }>(
    "SELECT item_template_id, ref_type, ref_id FROM player_transactions WHERE char_id = ? AND ref_type = 'fishing' AND ref_id = 'dustport-docks'",
    char,
  );
  assert.ok(receipt, 'the catch wrote a fishing receipt');
  assert.equal(receipt!.item_template_id, 'rust-minnow');
});

test('a cast away from the fishing spot is refused and spends nothing', () => {
  const char = seedCharacter({ locationId: 'nexus-plaza', stamina: 20, professions: { fishing: 2 } });
  assert.throws(
    () => withRandom(0.1, () => fish(char, 'dustport-docks')),
    (error: unknown) => {
      const err = error as { code?: string; message?: string };
      return err.code === 'wrong_location' && /Dustport/.test(err.message ?? '');
    },
  );
  assert.equal(staminaOf(char), 20, 'the refused cast rolled the stamina back');
  assert.equal(pointsOf(char, 'fishing'), 2, 'no points were paid');
  assert.equal(countMaterials(char, 'rust-minnow'), 0, 'no catch was added');
});

test('an empty cast still costs the stated stamina and says so plainly', () => {
  const char = seedCharacter({ locationId: 'dustport', stamina: 20, professions: { fishing: 3 } });
  const result = withRandom(0.99, () => fish(char, 'dustport-docks'));
  assert.equal(result.caught, false);
  assert.equal(result.itemId, null);
  assert.equal(result.itemName, null);
  assert.equal(result.qty, 0);
  assert.equal(result.points, 0);
  assert.equal(result.stamina, 20 - FISHING_STAMINA);
  assert.equal(result.fishing, 3);
  assert.match(result.message, /come up empty/i);
  assert.match(result.message, /6 stamina/);
  assert.equal(staminaOf(char), 20 - FISHING_STAMINA, 'the stamina was spent');
  assert.equal(pointsOf(char, 'fishing'), 3, 'an empty cast pays no points');
  assert.equal(countMaterials(char, 'rust-minnow'), 0);
  assert.equal(countMaterials(char, 'coolant-eel'), 0);
  assert.equal(countMaterials(char, 'brass-carp'), 0);
});

test('a catch reveals its fish recipe and a tier-up is announced like other trades', () => {
  assert.equal(fishingPointsForCatch('rust-minnow'), 1);
  assert.equal(fishingPointsForCatch('brass-carp'), 2, 'tier 3 and higher catches pay two points');

  const char = seedCharacter({ locationId: 'dustport', stamina: 20, professions: { fishing: 9 } });
  const result = withRandom(0.6, () => fish(char, 'dustport-docks'));
  assert.equal(result.caught, true);
  assert.equal(result.itemId, 'coolant-eel');
  assert.equal(result.points, 1);
  assert.equal(result.tierUp, 2);
  assert.equal(result.fishing, 10);
  assert.match(result.message, /Fishing reached Apprentice Angler/);
  assert.match(result.message, /New recipe: .*Brew Coolant Tonic/);
  assert.ok(result.learned.includes('Brew Coolant Tonic'), 'the fish recipe is in the learned list');
  assert.equal(pointsOf(char, 'fishing'), 10);

  const recipeRow = one<{ source: string }>(
    'SELECT source FROM character_recipes WHERE char_id = ? AND recipe_id = ?',
    char,
    'brew-coolant-tonic',
  );
  assert.equal(recipeRow?.source, 'gather', 'the recipe row uses the existing field-discovery source');

  const notice = one<{ title: string; body: string }>(
    "SELECT title, body FROM notices WHERE character_id = ? AND kind = 'profession_tier'",
    char,
  );
  assert.ok(notice, 'the tier-up wrote a notice');
  assert.match(notice!.body, /Fishing reached Apprentice Angler/);
});

/* ---------------------------------------------------------- grandfathering -- */

test('existing characters keep their counters and start fishing at 0', () => {
  const legacy = JSON.stringify({ gathering: 5, smithing: 2, alchemy: 1 });
  const char = seedCharacter({ locationId: 'dustport', stamina: 20, professionJson: legacy });
  const loaded = loadCharacterOrThrow(char);
  const missingFishing = loaded.professions['fishing'] ?? 0;
  const before = professionViewsFor(loaded.professions);
  assert.equal(missingFishing, 0, 'a missing fishing counter reads as zero');
  assert.deepEqual(loaded.professions, { gathering: 5, smithing: 2, alchemy: 1 });
  const fishingBefore = before.find((view) => view.id === 'fishing')!;
  assert.equal(fishingBefore.points, 0);
  assert.equal(fishingBefore.tier, 1);
  assert.equal(fishingBefore.tierName, 'Novice Angler');
  assert.equal(before.find((view) => view.id === 'gathering')!.points, 5);
  assert.equal(before.find((view) => view.id === 'smithing')!.points, 2);
  assert.equal(before.find((view) => view.id === 'alchemy')!.points, 1);

  const result = withRandom(0.1, () => fish(char, 'dustport-docks'));
  assert.equal(result.caught, true);
  assert.deepEqual(professionJson(char), { gathering: 5, smithing: 2, alchemy: 1, fishing: 1 });
  assert.equal(professionViewsFor(professionJson(char)).find((view) => view.id === 'fishing')!.tier, 1);
});

/* ------------------------------------------------------------ enumeration -- */

test('profession views, goals, prestige and admin catalog list fishing exactly once', () => {
  for (const list of [PROFESSION_IDS, GOAL_PROFESSIONS, PROFESSION_CHOICES.map((entry) => entry.id)]) {
    assert.equal(list.filter((id) => id === 'fishing').length, 1, 'fishing is listed once');
    assert.equal(new Set(list).size, list.length, 'no trade is duplicated');
  }
  assert.equal(PROFESSION_IDS.length, 4);
  assert.equal(GOAL_PROFESSIONS.length, 4);

  const views = professionViewsFor({});
  assert.equal(views.length, 4);
  assert.equal(views.filter((view) => view.id === 'fishing').length, 1);
  const fishingView = views.find((view) => view.id === 'fishing')!;
  assert.equal(fishingView.label, 'Fishing');
  assert.equal(fishingView.tierName, 'Novice Angler');
  assert.equal(fishingView.title, 'Grandmaster Angler');
  assert.match(fishingView.unlocks[0]!, /odds and stamina cost stay the same/);
  assert.ok(!fishingView.unlocks.some((line) => /recipes/i.test(line)), 'fishing does not promise recipe tiers');

  const top = professionViewsFor({ fishing: 150 }).find((view) => view.id === 'fishing')!;
  assert.equal(top.tier, 5);
  assert.equal(top.tierName, 'Grandmaster Angler');
  assert.ok(top.unlocks.some((line) => line.includes('Title: Grandmaster Angler.')));
  assert.deepEqual(TIER_NAMES.fishing, [
    'Novice Angler',
    'Apprentice Angler',
    'Journeyman Angler',
    'Master Angler',
    'Grandmaster Angler',
  ]);
  assert.equal(TIER_TITLES.fishing, 'Grandmaster Angler');

  const fishingGoals = GOALS.filter((goal) => (goal.ref.professions ?? []).includes('fishing'));
  assert.equal(fishingGoals.length, 1, 'one goal names fishing');
  assert.equal(fishingGoals[0]!.key, 'first-catch');

  const admin = customizationFor(seedCharacter());
  assert.equal(admin.catalog.professions.filter((entry) => entry === 'fishing').length, 1);
  assert.equal(admin.catalog.professions.length, 4);
});

test('the fishing panel prints exact odds, cost and points, and disables a cast without stamina', () => {
  const source = readFileSync(resolve(ROOT, 'web/src/panels/Explore.tsx'), 'utf8');
  assert.ok(source.includes("game.act('/api/world/fish', { spotId: spot.id })"), 'the cast button calls the fish endpoint');
  assert.ok(source.includes('{Math.round(odd.chance * 100)}%'), 'each odds row prints its server chance');
  assert.ok(source.includes('One server roll picks one result from'), 'the panel explains the single roll');
  assert.ok(source.includes('an empty result still costs the stamina.'), 'the empty result is honest about cost');
  assert.ok(source.includes('{spot.stamina} stamina per cast'), 'the panel prints the server stamina cost');
  assert.ok(source.includes('const tired = character.stamina < spot.stamina;'));
  assert.ok(source.includes('disabled={game.busy || tired}'), 'a cast with too little stamina is disabled');
  assert.ok(source.includes('Needs ${spot.stamina} stamina; you have ${character.stamina}'), 'the disabled cast says why');
  assert.ok(source.includes('pays 1 fishing point, or 2 for a tier 3 or higher catch'));
  for (const spot of FISHING_SPOTS) {
    for (const entry of spot.catches) {
      const tier = ITEM_BY_ID.get(entry.itemId)?.tier ?? 1;
      assert.equal(fishingPointsForCatch(entry.itemId), tier >= 3 ? 2 : 1, 'printed point rule matches the server');
    }
  }
});
