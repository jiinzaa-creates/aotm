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
import { STATUSES } from '../server/content/abilities.ts';
import { shopFor, priceFor } from '../server/game/shop.ts';

test('content validates with zero errors at boot', () => {
  const errors = validateContent();
  assert.deepEqual(errors, [], `content errors:\n${errors.join('\n')}`);
});

test('content version is present and semver-ish', () => {
  assert.match(CONTENT_VERSION, /^\d+\.\d+\.\d+$/);
});

test('the world graph reaches the agreed minimum size', () => {
  assert.equal(WORLDS.length, 13, 'hub plus twelve worlds');
  assert.ok(LOCATIONS.length >= 35, `expected at least 35 locations, saw ${LOCATIONS.length}`);
  assert.ok(SPECIES.length >= 14, `expected at least 14 species, saw ${SPECIES.length}`);
  assert.ok(ENEMIES.length >= 22, `expected at least 22 enemies, saw ${ENEMIES.length}`);
  assert.ok(ENEMIES.length + BOSSES.length >= 30, 'enemies plus bosses');
  assert.ok(ABILITIES.length >= 30, `expected at least 30 abilities, saw ${ABILITIES.length}`);
  assert.ok(ITEM_TEMPLATES.length >= 45, `expected at least 45 item templates, saw ${ITEM_TEMPLATES.length}`);
  assert.ok(QUESTS.length >= 15, `expected at least 15 quests, saw ${QUESTS.length}`);
  assert.equal(FACTIONS.length, 10, 'nine factions plus the Row-Keepers');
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

test('the Crossroads hub carries an authored starter chain', () => {
  const crossroads = QUESTS.filter((quest) => quest.world === 'crossroads');
  assert.ok(crossroads.length >= 4, `expected at least 4 Crossroads quests, saw ${crossroads.length}`);

  const oracle = NPCS.find((npc) => npc.id === 'the-oracle');
  assert.ok(oracle, 'The Oracle exists');
  assert.equal(oracle!.name, 'The Oracle');
  assert.equal(oracle!.locationId, 'nexus-plaza');
  assert.equal(LOCATION_BY_ID.get('nexus-plaza')!.worldId, 'crossroads');
  assert.deepEqual(oracle!.quests, ['first-door-number', 'first-door-notes', 'first-door-cost', 'first-door-teeth']);

  for (const id of oracle!.quests!) {
    const quest = QUESTS.find((q) => q.id === id);
    assert.ok(quest, `the Oracle offers a real quest: ${id}`);
    assert.equal(quest!.giver, 'the-oracle', `${id} is given by the Oracle`);
    assert.equal(quest!.world, 'crossroads', `${id} happens in the Crossroads`);
  }
  assert.deepEqual(
    ['first-door-number', 'first-door-notes', 'first-door-cost', 'first-door-teeth'].map(
      (id) => QUESTS.find((q) => q.id === id)!.prereq,
    ),
    [[], ['first-door-number'], ['first-door-notes'], ['first-door-cost']],
    'the chain runs in one order',
  );
});

test('a level-one character can reach every starter objective', () => {
  const plaza = LOCATION_BY_ID.get('nexus-plaza')!;
  assert.ok(plaza.exits.includes('hall-of-instructors'), 'the Hall is one exit from the plaza');
  assert.ok(plaza.exits.includes('duel-ring'), 'the Duel Ring is one exit from the plaza');
  assert.ok(
    LOCATION_BY_ID.get('duel-ring')!.enemies.includes('training-construct'),
    'the construct stands in the Duel Ring',
  );
  assert.ok(LOCATION_BY_ID.get('hedgegate')!.resources.includes('aether-dust'), 'Hedgegate has aether dust to gather');

  const verdant = PORTALS.find((portal) => portal.from === 'nexus-plaza' && portal.to === 'hedgegate');
  assert.ok(verdant, 'the Verdant door leaves the plaza');
  assert.equal(verdant!.requirement.minPower ?? 0, 0, 'the Verdant door asks for no power');
  assert.equal(verdant!.toll, 0, 'the Verdant door is free');
});

test('every art up to level ten carries lore', () => {
  const early = ABILITIES.filter((ability) => ability.minLevel <= 10);
  assert.ok(early.length >= 20, `expected at least 20 early arts, saw ${early.length}`);
  for (const ability of early) {
    assert.ok((ability.lore ?? '').trim().length > 20, `${ability.id} has no lore`);
  }
});

test('every art up to level eighteen carries lore', () => {
  const band = ABILITIES.filter((ability) => ability.minLevel <= 18);
  assert.ok(band.length >= 25, `expected at least 25 arts up to level eighteen, saw ${band.length}`);
  for (const ability of band) {
    assert.ok((ability.lore ?? '').trim().length > 20, `${ability.id} has no lore`);
  }
});

test('the Glass Coast carries the Ledger of Lights chain', () => {
  const glass = QUESTS.filter((quest) => quest.world === 'glass-coast');
  assert.ok(glass.length >= 7, `expected at least 7 Glass Coast quests, saw ${glass.length}`);

  const ledger = FACTIONS.find((faction) => faction.id === 'light-ledger');
  assert.ok(ledger, 'the Ledger of Lights exists');
  assert.equal(ledger!.alignment, 'balance');
  assert.deepEqual(
    ledger!.ranks.map((rank) => rank.rep),
    [0, 100, 300, 800, 2000],
    'the ledger uses the standard five ranks',
  );
  assert.ok(WORLD_BY_ID.get('glass-coast')!.factions.includes('light-ledger'), 'the Glass Coast lists the ledger');

  const sella = NPCS.find((npc) => npc.id === 'registrar-sella');
  assert.ok(sella, 'Sella Marrow exists');
  assert.equal(sella!.locationId, 'mirror-harbour');
  assert.ok(LOCATION_BY_ID.get('mirror-harbour')!.npcs.includes('registrar-sella'), 'Sella stands at Mirror Harbour');

  const petyr = NPCS.find((npc) => npc.id === 'merchant-petyr');
  assert.ok(petyr, 'Old Petyr exists');
  assert.equal(petyr!.locationId, 'the-landing');
  assert.equal(petyr!.role, 'merchant');
  assert.ok(LOCATION_BY_ID.get('the-landing')!.npcs.includes('merchant-petyr'), 'Petyr stands at The Landing');

  // One chain, one order, no cycle.
  const chain = ['ledger-arrival', 'ledger-iron', 'ledger-drones', 'ledger-ember', 'ledger-hooks'];
  assert.deepEqual(
    chain.map((id) => QUESTS.find((quest) => quest.id === id)!.prereq),
    [[], ['ledger-arrival'], ['ledger-iron'], ['ledger-drones'], ['ledger-ember']],
    'the ledger chain runs in one order',
  );
  for (const id of chain) {
    const quest = QUESTS.find((entry) => entry.id === id)!;
    assert.equal(quest.giver, 'registrar-sella', `${id} is given by the registrar`);
    assert.equal(quest.faction, 'light-ledger', `${id} counts for the ledger`);
    assert.ok(!quest.prereq.includes(id), `${id} does not require itself`);
  }

  const hoard = QUESTS.find((quest) => quest.id === 'wrecker-hoard')!;
  assert.deepEqual([...hoard.prereq].sort(), ['glass-lights', 'ledger-hooks'], 'the hoard waits on both chains');
  assert.equal(hoard.faction, 'light-ledger');
  assert.equal(QUESTS.find((quest) => quest.id === 'glass-lights')!.minLevel, 8, 'the Wick quest meets the coast band');
});

test('the Glass Coast ids from before the opening are unchanged', () => {
  assert.equal(QUESTS.find((quest) => quest.id === 'glass-lights')!.name, 'Lights for the Ledger');
  assert.equal(QUESTS.find((quest) => quest.id === 'wrecker-hoard')!.name, 'The Wreckmaster’s Hoard');
  assert.equal(LOCATION_BY_ID.get('mirror-harbour')!.worldId, 'glass-coast');
  assert.equal(WORLD_BY_ID.get('glass-coast')!.minPower, 300);
});

test('The Bell Orchard carries the Row-Keepers chain', () => {
  const orchard = QUESTS.filter((quest) => quest.world === 'bell-orchard');
  assert.ok(orchard.length >= 6, `expected at least 6 Bell Orchard quests, saw ${orchard.length}`);

  const keepers = FACTIONS.find((faction) => faction.id === 'row-keepers');
  assert.ok(keepers, 'the Row-Keepers exist');
  assert.equal(keepers!.name, 'The Row-Keepers');
  assert.equal(keepers!.alignment, 'balance');
  assert.equal(keepers!.color, '#d9b26a');
  assert.deepEqual(keepers!.rivals, []);
  assert.deepEqual(
    keepers!.ranks.map((rank) => [rank.name, rank.rep]),
    [
      ['Pruner', 0],
      ['Grafter', 100],
      ['Bell-Taker', 300],
      ['Row-Warden', 800],
      ['Keeper of the First Row', 2000],
    ],
    'the keepers use the standard five ranks',
  );
  assert.ok(WORLD_BY_ID.get('bell-orchard')!.factions.includes('row-keepers'), 'the orchard lists the keepers');

  const wren = NPCS.find((npc) => npc.id === 'wren-halloway');
  assert.ok(wren, 'Wren Halloway exists');
  assert.equal(wren!.locationId, 'orchard-yard');
  assert.equal(wren!.role, 'quest');
  assert.ok(LOCATION_BY_ID.get('orchard-yard')!.npcs.includes('wren-halloway'), 'Wren stands in the Orchard Yard');
  assert.deepEqual(
    wren!.quests,
    orchard.map((quest) => quest.id),
    'Wren offers the whole chain',
  );

  const sef = NPCS.find((npc) => npc.id === 'merchant-sef');
  assert.ok(sef, 'Copper Sef exists');
  assert.equal(sef!.locationId, 'orchard-yard');
  assert.equal(sef!.role, 'merchant');
  assert.ok(LOCATION_BY_ID.get('orchard-yard')!.npcs.includes('merchant-sef'), 'Sef stands in the Orchard Yard');
  assert.deepEqual(sef!.stock, ['minor-potion', 'greater-potion', 'antidote', 'spirit-ember', 'insight-tonic']);
  for (const templateId of sef!.stock!) {
    assert.ok(
      ITEM_TEMPLATES.some((item) => item.id === templateId),
      `Sef stocks real item ${templateId}`,
    );
  }

  // One chain, one order, no cycle.
  const chain = ['rows-arrival', 'rows-wights', 'rows-iron', 'rows-borers', 'rows-vault', 'rows-mother'];
  assert.deepEqual(
    chain.map((id) => QUESTS.find((quest) => quest.id === id)!.prereq),
    [[], ['rows-arrival'], ['rows-wights'], ['rows-iron'], ['rows-borers'], ['rows-vault']],
    'the chain runs in one order',
  );
  let expectedRep = 0;
  const types = new Set<string>();
  for (const id of chain) {
    const quest = QUESTS.find((entry) => entry.id === id)!;
    assert.equal(quest.giver, 'wren-halloway', `${id} is given by Wren`);
    assert.equal(quest.giverName, 'Wren Halloway');
    assert.equal(quest.faction, 'row-keepers', `${id} counts for the keepers`);
    assert.equal(quest.repeatable, false, `${id} is not repeatable, so its prerequisite keeps its row`);
    assert.ok(!quest.prereq.includes(id), `${id} does not require itself`);
    assert.ok(
      quest.prereq.every((p) => chain.indexOf(p) < chain.indexOf(id)),
      `${id} waits only on earlier steps`,
    );
    for (const objective of quest.objectives) {
      types.add(objective.type);
      if (objective.type === 'kill' || objective.type === 'boss') {
        assert.ok(
          ENEMIES.some((enemy) => enemy.id === objective.target) || BOSSES.some((boss) => boss.id === objective.target),
          `${id} target ${objective.target} exists`,
        );
      }
      if (objective.type === 'visit') {
        assert.ok(LOCATION_BY_ID.has(objective.target), `${id} visits ${objective.target}`);
      }
    }
    expectedRep += quest.rewards.reputation ?? 0;
  }
  assert.deepEqual([...types].sort(), ['boss', 'gather', 'kill', 'visit'], 'the chain uses the shipped vocabulary');
  assert.equal(expectedRep, 275, 'the whole chain is worth 275 reputation');

  const mother = QUESTS.find((quest) => quest.id === 'rows-mother')!;
  const hoard = QUESTS.find((quest) => quest.id === 'wrecker-hoard')!;
  assert.deepEqual(
    mother.objectives.map((objective) => objective.type),
    hoard.objectives.map((objective) => objective.type),
    'the finale mirrors the Wreckmaster hoard shape',
  );
  assert.equal(mother.rewards.title, 'Bell-Taker');
  assert.equal(LOCATION_BY_ID.get('graft-heart')!.boss, 'graft-mother');
});

test('no coined franchise term reaches a player-facing string', () => {
  const banned = /kaioken|spirit bomb|shadow clone|domain expansion|quirk|jounin|bankai/i;
  const strings: [string, string][] = [];
  for (const ability of ABILITIES) {
    strings.push([`ability ${ability.id} name`, ability.name]);
    strings.push([`ability ${ability.id} description`, ability.description]);
    strings.push([`ability ${ability.id} lore`, ability.lore ?? '']);
  }
  for (const status of Object.values(STATUSES)) {
    strings.push([`status ${status.id} name`, status.name]);
    strings.push([`status ${status.id} description`, status.description]);
  }
  for (const item of ITEM_TEMPLATES) {
    strings.push([`item ${item.id} name`, item.name]);
    strings.push([`item ${item.id} description`, item.desc]);
  }
  for (const quest of QUESTS) {
    strings.push([`quest ${quest.id} name`, quest.name]);
    strings.push([`quest ${quest.id} text`, quest.text]);
    strings.push([`quest ${quest.id} completion`, quest.completion]);
    for (const objective of quest.objectives) strings.push([`quest ${quest.id} objective`, objective.text]);
  }
  for (const npc of NPCS) {
    strings.push([`npc ${npc.id} name`, npc.name]);
    strings.push([`npc ${npc.id} title`, npc.title]);
    strings.push([`npc ${npc.id} greeting`, npc.greeting]);
  }
  for (const enemy of [...ENEMIES, ...BOSSES]) {
    strings.push([`enemy ${enemy.id} name`, enemy.name]);
    strings.push([`enemy ${enemy.id} lore`, enemy.lore]);
  }
  for (const faction of FACTIONS) {
    strings.push([`faction ${faction.id} name`, faction.name]);
    strings.push([`faction ${faction.id} description`, faction.description]);
    for (const rank of faction.ranks) {
      strings.push([`faction ${faction.id} rank`, rank.name]);
      strings.push([`faction ${faction.id} perk`, rank.perk]);
    }
  }

  const hits = strings.filter(([, value]) => banned.test(value));
  assert.deepEqual(
    hits,
    [],
    `coined terms are still displayed:\n${hits.map(([where, value]) => `${where}: ${value}`).join('\n')}`,
  );
});
