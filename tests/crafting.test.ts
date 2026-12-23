/**
 * Crafting and profession depth: tiers, discovery, quality, the supply chain.
 *
 * These tests drive the real modules against the throwaway database from
 * `scripts/test.mjs`. They prove the promises the bench makes: a tier is derived
 * from the counter and never sent by a client, a locked recipe is refused before
 * a coin or a unit is spent, discovery is deterministic and kept forever, crafted
 * gear can never beat the epic cap, a refund returns one unit, alchemy adds a
 * dose, and no recipe can be bought and sold back to a vendor for a profit.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { validateContent } from '../server/content/index.ts';
import { ITEM_BY_ID, RECIPES, RECIPE_BY_ID } from '../server/content/items.ts';
import { LOCATIONS } from '../server/content/worlds.ts';
import {
  TIER_THRESHOLDS,
  gatherExtraChance,
  qualityChances,
  refundChance,
  tierFor,
  professionViewsFor,
} from '../server/content/professions.ts';
import { routes } from '../server/routes.ts';
import { addItem, countMaterials, loadCharacterOrThrow, saveCharacter } from '../server/game/character.ts';
import { buyFromMarket, craft, listOnMarket, salvage } from '../server/game/inventory.ts';
import { gather } from '../server/game/world.ts';
import { generateItem } from '../server/game/loot.ts';
import { learnedRecipeIds } from '../server/game/professions.ts';
import { sellValue } from '../server/game/formulas.ts';
import { depositItemToGuild, withdrawItemFromGuild } from '../server/game/guild.ts';

const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

/* ------------------------------------------------------------------ seed -- */

function seedCharacter(
  overrides: { gold?: number; level?: number; professions?: Record<string, number> } = {},
): string {
  seq += 1;
  const user = `u-craft-${RUN}-${seq}`;
  const charId = `c-craft-${RUN}-${seq}`;
  const name = `Craft ${RUN} ${seq}`;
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
  run(
    'UPDATE characters SET gold = ?, level = ?, profession_json = ? WHERE id = ?',
    overrides.gold ?? 0,
    overrides.level ?? 40,
    JSON.stringify(overrides.professions ?? {}),
    charId,
  );
  return charId;
}

function stock(charId: string, templateId: string, qty: number): void {
  addItem(charId, generateItem(templateId, 'common'), qty);
}

function pointsOf(charId: string, profession: string): number {
  return (
    JSON.parse(
      one<{ profession_json: string }>('SELECT profession_json FROM characters WHERE id = ?', charId)!.profession_json,
    )[profession] ?? 0
  );
}

function goldOf(charId: string): number {
  return one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', charId)!.gold;
}

function learnDirectly(charId: string, recipeId: string, source: 'tier' | 'gather' | 'salvage' = 'gather'): void {
  run(
    'INSERT INTO character_recipes (char_id, recipe_id, learned_at, source) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
    charId,
    recipeId,
    NOW,
    source,
  );
}

function rowIdFor(charId: string, templateId: string): string {
  return one<{ id: string }>(
    'SELECT id FROM inventory WHERE char_id = ? AND template_id = ? AND listed = 0 ORDER BY created_at DESC',
    charId,
    templateId,
  )!.id;
}

function craftError(charId: string, recipeId: string): { code?: string; message: string } {
  try {
    craft(charId, recipeId);
  } catch (error) {
    const err = error as { code?: string; message: string; status?: number };
    return { code: err.code, message: err.message };
  }
  assert.fail(`expected crafting ${recipeId} to fail`);
}

/* --------------------------------------------------------------- content -- */

test('content validates and the books hold nineteen recipes', () => {
  assert.deepEqual(validateContent(), [], 'content validates');
  assert.equal(RECIPES.length, 19, 'nineteen recipes ship');
  assert.equal(new Set(RECIPES.map((recipe) => recipe.id)).size, 19, 'recipe ids are unique');

  for (const recipe of RECIPES) {
    assert.ok(recipe.tier >= 1 && recipe.tier <= 5, `${recipe.id} has a real tier`);
    assert.ok(recipe.profession === 'smithing' || recipe.profession === 'alchemy');
    if (recipe.discovery === 'gather' || recipe.discovery === 'fish' || recipe.discovery === 'salvage') {
      assert.ok(recipe.discoverOn, `${recipe.id} names what reveals it`);
    }
  }

  // Every raw material is used by at least two recipes, so no node is scenery.
  for (const materialId of ['aether-dust', 'beast-hide', 'iron-ore', 'spirit-ember', 'void-shard', 'star-metal']) {
    const uses = RECIPES.filter((recipe) => recipe.materials.some((mat) => mat.id === materialId)).length;
    assert.ok(uses >= 2, `${materialId} is used by ${uses} recipes`);
  }
  // Each refined intermediate feeds at least two finished recipes.
  for (const refined of ['iron-ingot', 'ember-glass', 'void-filament']) {
    const uses = RECIPES.filter((recipe) => recipe.materials.some((mat) => mat.id === refined)).length;
    assert.ok(uses >= 2, `${refined} is used by ${uses} recipes`);
    assert.equal(ITEM_BY_ID.get(refined)?.kind, 'material', `${refined} is a material`);
  }
  // Two salvage discoveries and three gather discoveries exist, as promised.
  assert.equal(RECIPES.filter((recipe) => recipe.discovery === 'salvage').length, 2);
  assert.ok(RECIPES.filter((recipe) => recipe.discovery === 'gather').length >= 2);
  assert.equal(RECIPES.filter((recipe) => recipe.discovery === 'known').length, 4, 'the original four stay known');
});

test('the original four recipes keep their ids, outputs and costs', () => {
  const unchanged = [
    {
      id: 'brew-minor',
      output: 'minor-potion',
      qty: 2,
      gold: 10,
      materials: [{ id: 'aether-dust', qty: 2 }],
      minLevel: 1,
      profession: 'alchemy',
      tier: 1,
    },
    {
      id: 'brew-greater',
      output: 'greater-potion',
      qty: 1,
      gold: 45,
      materials: [
        { id: 'aether-dust', qty: 3 },
        { id: 'beast-hide', qty: 1 },
      ],
      minLevel: 5,
      profession: 'alchemy',
      tier: 2,
    },
    {
      id: 'brew-tonic',
      output: 'energy-tonic',
      qty: 2,
      gold: 30,
      materials: [
        { id: 'spirit-ember', qty: 1 },
        { id: 'aether-dust', qty: 1 },
      ],
      minLevel: 6,
      profession: 'alchemy',
      tier: 2,
    },
    {
      id: 'forge-pendant',
      output: 'aether-pendant',
      qty: 1,
      gold: 120,
      materials: [
        { id: 'star-metal', qty: 1 },
        { id: 'aether-dust', qty: 2 },
      ],
      minLevel: 10,
      profession: 'smithing',
      tier: 3,
    },
  ];
  for (const expected of unchanged) {
    const recipe = RECIPE_BY_ID.get(expected.id)!;
    assert.ok(recipe, `${expected.id} still exists`);
    assert.equal(recipe.output, expected.output);
    assert.equal(recipe.qty, expected.qty);
    assert.equal(recipe.gold, expected.gold);
    assert.deepEqual(recipe.materials, expected.materials);
    assert.equal(recipe.minLevel, expected.minLevel);
    assert.equal(recipe.profession, expected.profession);
    assert.equal(recipe.tier, expected.tier);
    assert.equal(recipe.discovery, 'known');
  }
});

/* ---------------------------------------------------------------- tiers -- */

test('one counter, five tiers, and the client is told what each tier unlocks', () => {
  assert.deepEqual(TIER_THRESHOLDS, [0, 10, 30, 70, 150]);
  assert.equal(tierFor(0), 1);
  assert.equal(tierFor(9), 1);
  assert.equal(tierFor(10), 2);
  assert.equal(tierFor(29), 2);
  assert.equal(tierFor(30), 3);
  assert.equal(tierFor(69), 3);
  assert.equal(tierFor(70), 4);
  assert.equal(tierFor(149), 4);
  assert.equal(tierFor(150), 5);
  assert.equal(tierFor(5_000), 5, 'there is no cap');
  assert.equal(tierFor(-12), 1, 'a negative counter cannot fall below tier 1');

  const views = professionViewsFor({ smithing: 30, alchemy: 4, gathering: 150 });
  const smith = views.find((view) => view.id === 'smithing')!;
  assert.equal(smith.tier, 3);
  assert.equal(smith.tierName, 'Journeyman Smith');
  assert.equal(smith.nextTierAt, 70);
  assert.ok(
    smith.unlocks.some((line) => line.includes('10%')),
    'tier 3 prints the refund',
  );
  const gatherView = views.find((view) => view.id === 'gathering')!;
  assert.equal(gatherView.tier, 5);
  assert.equal(gatherView.nextTierAt, null);
  assert.equal(gatherView.title, 'Grandmaster Gatherer');
  assert.ok(gatherView.unlocks.some((line) => line.includes('Title')));
  assert.equal(views.find((view) => view.id === 'alchemy')!.tier, 1);
});

test('a craft pays its recipe tier, a gather pays its units, a salvage pays one', () => {
  const smith = seedCharacter({ gold: 5_000, professions: { smithing: 10 } });
  learnDirectly(smith, 'refine-iron-ingot');
  stock(smith, 'iron-ore', 10);
  const first = craft(smith, 'refine-iron-ingot');
  assert.equal(first.professionPoints, 2, 'a tier 2 recipe pays two points');
  assert.equal(pointsOf(smith, 'smithing'), 12);
  assert.equal(first.character.professions.smithing, 12);

  const gatherer = seedCharacter({ professions: { gathering: 4 } });
  const oreSpot = LOCATIONS.find((location) => location.resources.includes('iron-ore'))!;
  run('UPDATE characters SET location_id = ?, stamina = 100 WHERE id = ?', oreSpot.id, gatherer);
  const gathered = gather(gatherer, 'iron-ore');
  assert.ok(gathered.qty === 1 || gathered.qty === 2);
  assert.equal(pointsOf(gatherer, 'gathering'), 4 + gathered.qty, 'a gather pays one point per unit');
  for (let index = 0; index < 4; index += 1) {
    run('UPDATE characters SET stamina = 100 WHERE id = ?', gatherer);
    gather(gatherer, 'iron-ore');
  }
  assert.ok(pointsOf(gatherer, 'gathering') > 8, 'gathering counts every unit');

  const salvager = seedCharacter({ professions: { smithing: 10 } });
  stock(salvager, 'hunter-tag', 1);
  const wrecked = salvage(salvager, rowIdFor(salvager, 'hunter-tag'));
  assert.equal(pointsOf(salvager, 'smithing'), 11, 'salvaging tier 2 equipment pays one smithing point');
  assert.ok(wrecked.dust >= 3);

  const tierOne = seedCharacter({ professions: { smithing: 10 } });
  stock(tierOne, 'scrap-sword', 1);
  salvage(tierOne, rowIdFor(tierOne, 'scrap-sword'));
  assert.equal(pointsOf(tierOne, 'smithing'), 10, 'salvaging tier 1 equipment pays nothing');
});

/* ------------------------------------------------------------ discovery -- */

test('a locked recipe is refused before a coin or a unit is spent', () => {
  const char = seedCharacter({ gold: 1_000 });
  stock(char, 'iron-ore', 2);
  const refused = craftError(char, 'refine-iron-ingot');
  assert.equal(refused.code, 'recipe_locked');
  assert.match(refused.message, /Not yet discovered/);
  assert.equal(goldOf(char), 1_000, 'no gold left the character');
  assert.equal(countMaterials(char, 'iron-ore'), 2, 'no material was consumed');
  assert.equal(pointsOf(char, 'smithing'), 0, 'no point was paid');
  assert.equal(learnedRecipeIds(char).size, 0, 'a refused craft learns nothing');
  assert.equal(all('SELECT id FROM inventory WHERE char_id = ? AND template_id != ?', char, 'iron-ore').length, 0);

  // A row saying the recipe is known is not enough: the tier gate is server-side.
  learnDirectly(char, 'refine-iron-ingot');
  const tooEarly = craftError(char, 'refine-iron-ingot');
  assert.equal(tooEarly.code, 'recipe_locked');
  assert.match(tooEarly.message, /Smithing tier 2/);
  assert.equal(countMaterials(char, 'iron-ore'), 2);
  assert.equal(pointsOf(char, 'smithing'), 0);

  // A recipe above the level is still refused, with nothing spent.
  const low = seedCharacter({ gold: 5_000, level: 1, professions: { smithing: 150 } });
  learnDirectly(low, 'forge-void-crown', 'tier');
  stock(low, 'void-filament', 1);
  stock(low, 'void-shard', 1);
  stock(low, 'star-metal', 1);
  const levelLocked = craftError(low, 'forge-void-crown');
  assert.equal(levelLocked.code, 'low_level');
  assert.equal(goldOf(low), 5_000);
  assert.equal(countMaterials(low, 'void-filament'), 1);
});

test('gathering and salvaging discover recipes once, for good, and say so', () => {
  const gatherer = seedCharacter({ professions: {} });
  const oreSpot = LOCATIONS.find((location) => location.resources.includes('iron-ore'))!;
  run('UPDATE characters SET location_id = ?, stamina = 100 WHERE id = ?', oreSpot.id, gatherer);
  const first = gather(gatherer, 'iron-ore');
  assert.ok(first.learned.includes('Smelt Iron Ingot'), 'the first ore reveals the smelt recipe');
  assert.match(first.message, /New recipe: Smelt Iron Ingot/);
  const rows = all<{ recipe_id: string; source: string }>(
    'SELECT recipe_id, source FROM character_recipes WHERE char_id = ?',
    gatherer,
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.recipe_id, 'refine-iron-ingot');
  assert.equal(rows[0]!.source, 'gather');

  run('UPDATE characters SET stamina = 100 WHERE id = ?', gatherer);
  const second = gather(gatherer, 'iron-ore');
  assert.deepEqual(second.learned, [], 'the second ore learns nothing');
  assert.doesNotMatch(second.message, /New recipe/);
  assert.equal(all('SELECT recipe_id FROM character_recipes WHERE char_id = ?', gatherer).length, 1);

  const salvager = seedCharacter({ professions: { smithing: 10 } });
  stock(salvager, 'hunter-tag', 2);
  const two = salvage(salvager, rowIdFor(salvager, 'hunter-tag'));
  assert.ok(two.learned.includes('Draw Void Filament'), 'salvaging tier 2 reveals the filament');
  assert.match(two.message, /New recipe: Draw Void Filament/);
  const three = salvage(salvager, rowIdFor(salvager, 'hunter-tag'));
  assert.deepEqual(three.learned, [], 'the second salvage learns nothing');
  assert.deepEqual(
    all<{ source: string }>(
      'SELECT source FROM character_recipes WHERE char_id = ? AND recipe_id = ?',
      salvager,
      'refine-void-filament',
    ).map((row) => row.source),
    ['salvage'],
  );

  stock(salvager, 'sage-beads', 1);
  const higher = salvage(salvager, rowIdFor(salvager, 'sage-beads'));
  assert.ok(higher.learned.includes('Brew Cleansing Antidote'), 'tier 3 salvage reveals the antidote');
  assert.equal(
    all('SELECT recipe_id FROM character_recipes WHERE char_id = ?', salvager).length,
    2,
    'two distinct recipes, no duplicates',
  );

  // A tier recipe is learned the moment the trade reaches it, and only then.
  const smith = seedCharacter({ gold: 1_000, professions: { smithing: 28 } });
  stock(smith, 'iron-ingot', 1);
  stock(smith, 'beast-hide', 1);
  const tag = craft(smith, 'forge-hunter-tag');
  assert.equal(pointsOf(smith, 'smithing'), 30, 'the craft pays its recipe tier');
  assert.equal(tag.tierUp, 3, 'thirty points is the third tier');
  assert.ok(tag.learned.includes('Forge Spirit Katana'), 'tier 3 reveals the katana');
  assert.ok(tag.learned.includes('Weave Spirit Hood'), 'tier 3 reveals the hood');
  assert.match(tag.message, /Smithing reached Journeyman Smith/);
  const after = professionViewsFor({ smithing: 30 }).find((view) => view.id === 'smithing')!;
  assert.equal(after.tier, 3);
  assert.equal(
    all('SELECT recipe_id FROM character_recipes WHERE char_id = ? AND source = ?', smith, 'tier').length >= 2,
    true,
    'the tier rows are recorded once',
  );
});

/* --------------------------------------------------------------- quality -- */

test('quality is rolled on the server and never beats the epic cap', () => {
  assert.deepEqual(qualityChances(1), []);
  assert.deepEqual(qualityChances(2), [{ rarity: 'uncommon', chance: 0.15 }]);
  assert.deepEqual(qualityChances(4), [
    { rarity: 'uncommon', chance: 0.15 },
    { rarity: 'rare', chance: 0.05 },
  ]);
  assert.deepEqual(qualityChances(5), [
    { rarity: 'uncommon', chance: 0.2 },
    { rarity: 'rare', chance: 0.08 },
    { rarity: 'epic', chance: 0.02 },
  ]);

  const smith = seedCharacter({ gold: 5_000_000, professions: { smithing: 150 } });
  stock(smith, 'iron-ore', 1_000);
  stock(smith, 'beast-hide', 1_000);
  let uncommon = 0;
  const seen = new Set<string>();
  for (let index = 0; index < 50; index += 1) {
    const result = craft(smith, 'forge-scrap-sword');
    seen.add(result.quality);
    if (result.quality !== 'common') uncommon += 1;
    const rarity = result.quality;
    if (rarity === 'legendary' || rarity === 'mythical' || rarity === 'divine' || rarity === 'unique') {
      assert.fail(`a bench craft produced ${rarity}`);
    }
  }
  assert.ok(uncommon > 0, `fifty crafts at tier 5 rolled ${uncommon} quality pieces`);
  assert.ok(seen.has('common'), 'quality is not guaranteed');
  assert.ok([...seen].every((rarity) => ['common', 'uncommon', 'rare', 'epic'].includes(rarity)));

  // Consumables and materials never roll.
  const alchemist = seedCharacter({ gold: 50_000, professions: { alchemy: 150 } });
  stock(alchemist, 'aether-dust', 20);
  const potion = craft(alchemist, 'brew-minor');
  assert.equal(potion.quality, 'common');
});

test('a refund returns at most one unit of the most plentiful input', () => {
  assert.equal(refundChance(1), 0);
  assert.equal(refundChance(2), 0);
  assert.equal(refundChance(3), 0.1);
  assert.equal(refundChance(4), 0.1);
  assert.equal(refundChance(5), 0.2);

  const smith = seedCharacter({ gold: 500_000, professions: { smithing: 150 } });
  learnDirectly(smith, 'refine-iron-ingot');
  stock(smith, 'iron-ore', 1_000);
  const before = countMaterials(smith, 'iron-ore');
  let refunds = 0;
  const crafts = 200;
  for (let index = 0; index < crafts; index += 1) {
    const result = craft(smith, 'refine-iron-ingot');
    assert.equal(result.quality, 'common', 'a material never rolls quality');
    if (result.refunded) {
      refunds += 1;
      assert.equal(result.refunded, 'Iron Ore', 'the refund names the most plentiful input');
      assert.match(result.message, /Refunded 1 × Iron Ore/);
    }
    // A refund is one unit, never a whole stack.
    assert.ok(countMaterials(smith, 'iron-ingot') >= index + 1);
  }
  assert.equal(countMaterials(smith, 'iron-ore'), before - crafts * 2 + refunds);
  assert.ok(refunds > 0, `two hundred tier 5 crafts refunded ${refunds} units`);
  assert.ok(refunds < crafts, 'a refund is a chance, not a guarantee');
});

test('alchemy at tier 4 adds a dose to a stack and leaves a single unit alone', () => {
  const tierFour = seedCharacter({ gold: 50_000, professions: { alchemy: 70 } });
  stock(tierFour, 'aether-dust', 20);
  const potionsBefore = countMaterials(tierFour, 'minor-potion');
  const bonus = craft(tierFour, 'brew-minor');
  assert.equal(countMaterials(tierFour, 'minor-potion'), potionsBefore + 3, 'two doses become three');
  assert.match(bonus.message, /Crafted 3 ×/);

  const tierThree = seedCharacter({ gold: 50_000, professions: { alchemy: 30 } });
  stock(tierThree, 'aether-dust', 20);
  craft(tierThree, 'brew-minor');
  assert.equal(countMaterials(tierThree, 'minor-potion'), 2, 'below tier 4 the recipe yields two');

  // A one-unit recipe does not get the bonus.
  const greater = seedCharacter({ gold: 50_000, professions: { alchemy: 150 } });
  stock(greater, 'aether-dust', 10);
  stock(greater, 'beast-hide', 5);
  craft(greater, 'brew-greater');
  assert.equal(countMaterials(greater, 'greater-potion'), 1, 'a single dose stays single');
});

test('the gather bonus is printed and exact', () => {
  assert.equal(Number(gatherExtraChance(0, 1).toFixed(2)), 0.2);
  assert.equal(Number(gatherExtraChance(10, 1).toFixed(2)), 0.3);
  assert.equal(Number(gatherExtraChance(10, 2).toFixed(2)), 0.4, 'tier 2 adds ten points of a percent');
  assert.equal(Number(gatherExtraChance(25, 5).toFixed(2)), 0.55);
});

test('salvage at smithing tier 4 returns one more dust', () => {
  const low = seedCharacter({ professions: { smithing: 30 } });
  stock(low, 'hunter-tag', 1);
  const plain = salvage(low, rowIdFor(low, 'hunter-tag'));
  const high = seedCharacter({ professions: { smithing: 70 } });
  stock(high, 'hunter-tag', 1);
  const bonus = salvage(high, rowIdFor(high, 'hunter-tag'));
  assert.equal(bonus.dust, plain.dust + 1);
  assert.match(bonus.message, /Aether Dust/);
});

/* -------------------------------------------------------------- economy -- */

test('no recipe can be bought from a vendor and sold back for a profit', () => {
  for (const recipe of RECIPES) {
    const output = generateItem(recipe.output, 'common');
    const materials = recipe.materials.reduce(
      (sum, material) => sum + sellValue(generateItem(material.id, 'common')) * material.qty,
      0,
    );
    const income = sellValue(output) * recipe.qty;
    const spend = recipe.gold + materials;
    assert.ok(income < spend, `${recipe.id}: sell ${income} is below fee plus materials ${spend}`);
  }
});

/* ------------------------------------------------------------ supply chain -- */

test('a crafted piece is listable, buyable by a second character, and survives the vault', () => {
  const smith = seedCharacter({ gold: 100_000, professions: { smithing: 10 } });
  stock(smith, 'iron-ore', 5);
  stock(smith, 'beast-hide', 5);
  craft(smith, 'forge-scrap-sword');
  const swordId = rowIdFor(smith, 'scrap-sword');

  listOnMarket(smith, swordId, 40);
  const listing = one<{ id: string }>(
    "SELECT id FROM market WHERE seller_char_id = ? AND status = 'open' ORDER BY created_at DESC",
    smith,
  )!;
  const buyer = seedCharacter({ gold: 100 });
  buyFromMarket(buyer, listing.id);
  assert.equal(
    one<{ char_id: string }>('SELECT char_id FROM inventory WHERE id = ?', swordId)!.char_id,
    buyer,
    'the crafted row moved to the buyer',
  );

  // A refined material is the same stack path as any material.
  const refiner = seedCharacter({ gold: 10_000, professions: { smithing: 10 } });
  learnDirectly(refiner, 'refine-iron-ingot');
  stock(refiner, 'iron-ore', 2);
  craft(refiner, 'refine-iron-ingot');
  const ingotId = rowIdFor(refiner, 'iron-ingot');
  listOnMarket(refiner, ingotId, 25);
  assert.equal(
    one<{ n: number }>("SELECT COUNT(*) AS n FROM market WHERE seller_char_id = ? AND status = 'open'", refiner)!.n,
    1,
    'the refined stack is listed as one row',
  );
});

test('a crafted piece goes into the guild vault and comes back unchanged', () => {
  const leader = seedCharacter({ gold: 10_000, professions: { smithing: 10 } });
  stock(leader, 'iron-ore', 1);
  stock(leader, 'beast-hide', 1);
  craft(leader, 'forge-scrap-sword');

  seq += 1;
  const guildId = `g-craft-${RUN}-${seq}`;
  run(
    `INSERT INTO guilds
       (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 20, ?, ?)`,
    guildId,
    `Craft guild ${guildId.slice(-6)}`,
    `craft guild ${guildId.slice(-6)}`.toLowerCase(),
    `C${seq}${RUN.slice(0, 2)}`,
    `c${seq}${RUN.slice(0, 2)}`.toLowerCase(),
    leader,
    NOW,
    NOW,
  );
  run(
    "INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, 'member', ?)",
    guildId,
    leader,
    NOW,
  );

  const swordId = rowIdFor(leader, 'scrap-sword');
  depositItemToGuild(loadCharacterOrThrow(leader), swordId);
  assert.equal(all('SELECT id FROM inventory WHERE id = ?', swordId).length, 0, 'the sword left the bag');
  const bankId = one<{ id: string }>('SELECT id FROM guild_bank WHERE guild_id = ?', guildId)!.id;
  assert.equal(countMaterials(leader, 'scrap-sword'), 0);

  withdrawItemFromGuild(loadCharacterOrThrow(leader), bankId);
  assert.equal(countMaterials(leader, 'scrap-sword'), 1, 'the sword came back');
  assert.equal(all('SELECT id FROM guild_bank WHERE guild_id = ?', guildId).length, 0);
});

/* ------------------------------------------------------------- guardrails -- */

test('a failed craft pays nothing and writes nothing', () => {
  const char = seedCharacter({ gold: 0 });
  stock(char, 'iron-ore', 1);
  stock(char, 'beast-hide', 1);
  const refused = craftError(char, 'forge-scrap-sword');
  assert.equal(refused.code, 'insufficient_gold');
  assert.equal(countMaterials(char, 'iron-ore'), 1);
  assert.equal(pointsOf(char, 'smithing'), 0);
  assert.equal(learnedRecipeIds(char).size, 0, 'no tier row was written by a failed craft');

  const poor = seedCharacter({ gold: 10_000 });
  const noMaterials = craftError(poor, 'forge-scrap-sword');
  assert.equal(noMaterials.code, 'no_materials');
  assert.equal(goldOf(poor), 10_000, 'the fee was not taken');
  assert.equal(pointsOf(poor, 'smithing'), 0);
});

test('the client sends a recipe id and nothing else', () => {
  const entries = routes.filter((route) => route.path === '/api/craft');
  assert.equal(entries.length, 1);
  assert.equal(entries[0]!.method, 'POST');
  assert.equal(craft.length, 2, 'craft takes a character and a recipe id');

  // The server derives the tier, the points and the roll from the character and
  // the recipe. There is no field a body could carry that moves them.
  const char = seedCharacter({ gold: 10_000, professions: { smithing: 10 } });
  learnDirectly(char, 'refine-iron-ingot');
  stock(char, 'iron-ore', 2);
  const result = craft(char, 'refine-iron-ingot');
  assert.equal(result.quality, 'common', 'materials never roll quality');
  assert.equal(result.professionPoints, 2, 'the recipe tier decides the points');
  assert.equal(pointsOf(char, 'smithing'), 12);
  // An unlearned, over-tier recipe is still refused even if a caller claims a
  // tier: the gate reads the stored counter, not the argument.
  const fake = seedCharacter({ gold: 10_000, professions: { smithing: 1 } });
  learnDirectly(fake, 'refine-iron-ingot');
  stock(fake, 'iron-ore', 2);
  assert.equal(craftError(fake, 'refine-iron-ingot').code, 'recipe_locked');
  assert.equal(pointsOf(fake, 'smithing'), 1);
});

test('points never decay and the four original crafts still work', () => {
  const char = seedCharacter({ gold: 50_000, level: 30, professions: { alchemy: 10, smithing: 30 } });
  stock(char, 'aether-dust', 20);
  stock(char, 'beast-hide', 10);
  stock(char, 'spirit-ember', 5);
  stock(char, 'star-metal', 5);
  const before = { alchemy: pointsOf(char, 'alchemy'), smithing: pointsOf(char, 'smithing') };
  craft(char, 'brew-minor');
  assert.equal(pointsOf(char, 'alchemy'), before.alchemy + 1, 'brewing a tier 1 recipe pays one point');
  assert.equal(pointsOf(char, 'smithing'), before.smithing, 'brewing does not advance smithing');
  craft(char, 'brew-greater');
  craft(char, 'brew-tonic');
  craft(char, 'forge-pendant');
  assert.equal(pointsOf(char, 'alchemy'), before.alchemy + 1 + 2 + 2);
  assert.equal(pointsOf(char, 'smithing'), before.smithing + 3, 'the pendant advances smithing by its tier');
  // Writing the character back never lowers a counter either.
  saveCharacter(loadCharacterOrThrow(char));
  assert.equal(pointsOf(char, 'alchemy'), before.alchemy + 5);
  assert.equal(pointsOf(char, 'smithing'), before.smithing + 3);
});
