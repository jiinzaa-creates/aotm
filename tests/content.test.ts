import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ABILITIES,
  BOSSES,
  CONTENT_VERSION,
  ENEMIES,
  FACTIONS,
  ITEM_TEMPLATES,
  LOCATION_BY_ID,
  LOCATIONS,
  NPCS,
  PORTALS,
  QUESTS,
  RECIPES,
  SPECIES,
  WORLD_BY_ID,
  WORLDS,
  validateContent,
} from '../server/content/index.ts';
import { shopFor, priceFor } from '../server/game/shop.ts';

test('content validates with zero errors at boot', () => {
  const errors = validateContent();
  assert.deepEqual(errors, [], `content errors:\n${errors.join('\n')}`);
});

test('content version is present and semver-ish', () => {
  assert.match(CONTENT_VERSION, /^\d+\.\d+\.\d+$/);
});

test('the world graph reaches the agreed minimum size', () => {
  assert.equal(WORLDS.length, 12, 'hub plus eleven worlds');
  assert.ok(LOCATIONS.length >= 35, `expected at least 35 locations, saw ${LOCATIONS.length}`);
  assert.ok(SPECIES.length >= 14, `expected at least 14 species, saw ${SPECIES.length}`);
  assert.ok(ENEMIES.length >= 22, `expected at least 22 enemies, saw ${ENEMIES.length}`);
  assert.ok(ENEMIES.length + BOSSES.length >= 30, 'enemies plus bosses');
  assert.ok(ABILITIES.length >= 30, `expected at least 30 abilities, saw ${ABILITIES.length}`);
  assert.ok(ITEM_TEMPLATES.length >= 45, `expected at least 45 item templates, saw ${ITEM_TEMPLATES.length}`);
  assert.ok(QUESTS.length >= 15, `expected at least 15 quests, saw ${QUESTS.length}`);
  assert.equal(FACTIONS.length, 8);
  assert.ok(PORTALS.length >= 15, `expected at least 15 portals, saw ${PORTALS.length}`);
  assert.ok(RECIPES.length >= 4);
});

test('every world is self-consistent and its hub belongs to it', () => {
  for (const world of WORLDS) {
    const hub = LOCATION_BY_ID.get(world.hubLocation);
    assert.ok(hub, `world ${world.id} has no hub`);
    assert.equal(hub!.worldId, world.id, `hub of ${world.id} lives in another world`);
    assert.ok(world.locations.length >= 3, `world ${world.id} needs at least three locations`);
    for (const location of world.locations) {
      assert.equal(location.worldId, world.id);
      for (const exit of location.exits) {
        const target = LOCATION_BY_ID.get(exit);
        assert.ok(target, `exit ${exit} from ${location.id} does not resolve`);
      }
    }
  }
});

test('power gates never decrease as tiers rise', () => {
  const sorted = [...WORLDS].sort((a, b) => a.tier - b.tier || a.minPower - b.minPower);
  let previous = -1;
  for (const world of sorted) {
    assert.ok(world.minPower >= 0, `${world.id} has a negative gate`);
    assert.ok(world.minPower >= previous, `${world.id} gate ${world.minPower} is below an earlier tier`);
    previous = world.minPower;
  }
});

test('identifiers are unique across every content kind', () => {
  const seen = new Set<string>();
  const register = (kind: string, ids: string[]) => {
    for (const id of ids) {
      const key = `${kind}:${id}`;
      assert.ok(!seen.has(key), `duplicate ${key}`);
      seen.add(key);
    }
  };
  register(
    'world',
    WORLDS.map((w) => w.id),
  );
  register(
    'location',
    LOCATIONS.map((l) => l.id),
  );
  register(
    'species',
    SPECIES.map((s) => s.id),
  );
  register(
    'enemy',
    ENEMIES.map((e) => e.id),
  );
  register(
    'boss',
    BOSSES.map((b) => b.id),
  );
  register(
    'ability',
    ABILITIES.map((a) => a.id),
  );
  register(
    'item',
    ITEM_TEMPLATES.map((i) => i.id),
  );
  register(
    'npc',
    NPCS.map((n) => n.id),
  );
  register(
    'quest',
    QUESTS.map((q) => q.id),
  );
  register(
    'faction',
    FACTIONS.map((f) => f.id),
  );
});

test('every location offers something to do', () => {
  for (const location of LOCATIONS) {
    const portals = PORTALS.filter((portal) => portal.from === location.id || portal.to === location.id).length;
    const activity =
      location.enemies.length + location.resources.length + location.npcs.length + (location.boss ? 1 : 0) + portals;
    assert.ok(activity > 0, `location ${location.id} has no enemies, resources, NPCs, boss or portal`);
  }
});

test('training NPCs teach real arts and merchants stock real goods at fixed prices', () => {
  const trainers = NPCS.filter((npc) => npc.role === 'trainer');
  assert.ok(trainers.length >= 5, 'at least five trainers');
  for (const trainer of trainers) {
    assert.ok((trainer.trains ?? []).length > 0, `trainer ${trainer.id} teaches nothing`);
  }
  const merchants = NPCS.filter((npc) => npc.role === 'merchant');
  assert.ok(merchants.length >= 4, 'at least four merchants');
  for (const merchant of merchants) {
    const shop = shopFor(merchant.id);
    assert.ok(shop.items.length > 0, `merchant ${merchant.id} sells nothing`);
    for (const entry of shop.items) {
      assert.ok(entry.price > 0, `${entry.templateId} has no price`);
      assert.equal(entry.price, priceFor(entry.templateId));
    }
  }
  const orsa = shopFor('trader-orsa');
  assert.ok(
    orsa.items.some((entry) => entry.templateId === 'minor-potion'),
    'the frontier trader sells potions',
  );
});

test('quests point at real givers, worlds and rewards', () => {
  const npcIds = new Set(NPCS.map((npc) => npc.id));
  const itemIds = new Set(ITEM_TEMPLATES.map((item) => item.id));
  const abilityIds = new Set(ABILITIES.map((ability) => ability.id));
  for (const quest of QUESTS) {
    assert.ok(npcIds.has(quest.giver), `quest ${quest.id} giver missing`);
    assert.ok(WORLD_BY_ID.has(quest.world), `quest ${quest.id} world missing`);
    assert.ok(quest.objectives.length > 0, `quest ${quest.id} has no objectives`);
    assert.ok(quest.rewards.xp > 0 && quest.rewards.gold >= 0, `quest ${quest.id} pays nothing`);
    if (quest.rewards.item) assert.ok(itemIds.has(quest.rewards.item));
    if (quest.rewards.ability) assert.ok(abilityIds.has(quest.rewards.ability));
  }
});
