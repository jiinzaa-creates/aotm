import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ABILITIES,
  BOSSES,
  CONTENT_VERSION,
  ENEMIES,
  FACTIONS,
  CROSS_BOSSES,
  RAIDS,
  WORLD_BOSSES,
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
import { BESTIARY, BESTIARY_BOSSES } from '../server/content/enemies.ts';
import { STATUSES } from '../server/content/abilities.ts';
import { shopFor, priceFor } from '../server/game/shop.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

test('content validates with zero errors at boot', () => {
  const errors = validateContent();
  assert.deepEqual(errors, [], `content errors:\n${errors.join('\n')}`);
});

test('every species baseArt reference resolves to a shipped file', () => {
  for (const species of SPECIES) {
    if (species.baseArt) {
      assert.ok(
        existsSync(join(process.cwd(), 'web/public/art/avatar', species.baseArt)),
        `${species.id}: ${species.baseArt} does not resolve`,
      );
    }
  }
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
  assert.equal(FACTIONS.length, 12, 'ten factions plus the Moonfall Shrine and the Patient Court');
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

test('Nexus Plaza names the same number of roads as its world doors', () => {
  const plaza = LOCATION_BY_ID.get('nexus-plaza')!;
  const doors = PORTALS.filter((portal) => portal.from === 'nexus-plaza');
  assert.equal(doors.length, WORLDS.length - 1, 'one door leads to each non-hub world');
  assert.match(plaza.description, /twelve roads meet/, 'the plaza description matches those twelve doors');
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

test('the bestiary denominator counts only creatures placed in a real encounter', () => {
  const placed = new Set<string>();
  for (const location of LOCATIONS) {
    for (const id of location.enemies) placed.add(id);
    if (location.boss) placed.add(location.boss);
  }
  for (const raid of RAIDS) placed.add(raid.bossId);
  for (const boss of WORLD_BOSSES) placed.add(boss.bossId);
  for (const boss of CROSS_BOSSES) placed.add(boss.bossId);

  const catalog = [...ENEMIES, ...BOSSES];
  const reachable = catalog.filter((entry) => placed.has(entry.id));
  assert.deepEqual(
    BESTIARY.map((entry) => entry.id).sort(),
    reachable.map((entry) => entry.id).sort(),
    'the bestiary list and denominator are exactly the placed creatures',
  );
  assert.equal(BESTIARY.length, reachable.length, 'total denominator matches the listed set');
  assert.equal(
    BESTIARY_BOSSES.length,
    BOSSES.filter((boss) => placed.has(boss.id)).length,
    'boss total uses the same placed set',
  );
  assert.ok(!placed.has('villain-brute'), 'the Costumed Brute has no encounter path');
  assert.ok(!BESTIARY.some((entry) => entry.id === 'villain-brute'), 'unplaced enemy is excluded from the count');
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

test('the Hollow Moon carries the Moonfall Shrine chain', () => {
  const moon = QUESTS.filter((quest) => quest.world === 'hollow-moon');
  assert.ok(moon.length >= 5, `expected at least 5 Hollow Moon quests, saw ${moon.length}`);

  const shrine = FACTIONS.find((faction) => faction.id === 'moonfall-shrine');
  assert.ok(shrine, 'the Moonfall Shrine exists');
  assert.equal(shrine!.name, 'The Moonfall Shrine');
  assert.equal(shrine!.alignment, 'balance');
  assert.equal(shrine!.color, '#ff8f8f');
  assert.deepEqual(shrine!.rivals, []);
  assert.deepEqual(
    shrine!.ranks.map((rank) => rank.rep),
    [0, 150, 400, 1000, 2500],
    'the shrine uses the five shrine ranks',
  );
  assert.ok(WORLD_BY_ID.get('hollow-moon')!.factions.includes('moonfall-shrine'), 'the moon lists the shrine');

  const aoi = NPCS.find((npc) => npc.id === 'shrine-maiden-aoi');
  assert.ok(aoi, 'Shrine Maiden Aoi exists');
  assert.equal(aoi!.locationId, 'wisteria-road');
  assert.deepEqual(
    aoi!.quests,
    moon.map((quest) => quest.id),
    'Aoi offers every moon quest once',
  );

  const yue = NPCS.find((npc) => npc.id === 'merchant-yue');
  assert.ok(yue, 'Yue exists');
  assert.equal(yue!.locationId, 'wisteria-road');
  assert.equal(yue!.role, 'merchant');
  assert.equal(yue!.title, 'Moon-Moth Trader');
  assert.ok(LOCATION_BY_ID.get('wisteria-road')!.npcs.includes('merchant-yue'), 'Yue stands on Wisteria Road');
  for (const templateId of yue!.stock ?? []) {
    assert.ok(
      ITEM_TEMPLATES.some((item) => item.id === templateId),
      `Yue stocks real item ${templateId}`,
    );
  }

  // The shipped pair is untouched; the new chain waits on the last of it.
  const hunt = QUESTS.find((quest) => quest.id === 'moonlit-hunt')!;
  const blade = QUESTS.find((quest) => quest.id === 'echo-blade')!;
  assert.equal(hunt.name, 'Moonlit Hunt');
  assert.equal(hunt.repeatable, false, 'the hunt keeps its row so the blade can follow');
  assert.equal(blade.name, 'Echo of the Final Blade');
  assert.deepEqual(blade.prereq, ['moonlit-hunt']);
  assert.equal(blade.faction, 'moonfall-shrine', 'the blade is the shrine’s oldest deed');

  const chain = ['moonlit-hunt', 'echo-blade', 'moon-marsh', 'moon-bells', 'moon-crater'];
  assert.deepEqual(
    chain.map((id) => QUESTS.find((quest) => quest.id === id)!.prereq),
    [[], ['moonlit-hunt'], ['echo-blade'], ['moon-marsh'], ['moon-bells']],
    'the moon chain runs in one order',
  );
  let newRep = 0;
  for (const id of chain.slice(2)) {
    const quest = QUESTS.find((entry) => entry.id === id)!;
    assert.equal(quest.giver, 'shrine-maiden-aoi', `${id} is given by Aoi`);
    assert.equal(quest.giverName, 'Shrine Maiden Aoi');
    assert.equal(quest.faction, 'moonfall-shrine', `${id} counts for the shrine`);
    assert.equal(quest.repeatable, false, `${id} is not repeatable`);
    assert.ok(!quest.prereq.includes(id), `${id} does not require itself`);
    assert.ok(
      quest.prereq.every((p) => chain.indexOf(p) < chain.indexOf(id)),
      `${id} waits only on earlier steps`,
    );
    newRep += quest.rewards.reputation ?? 0;
  }
  assert.equal(newRep, 205, 'the three new steps are worth 205 reputation');

  // Objectives use the shipped vocabulary and real targets.
  const marsh = QUESTS.find((quest) => quest.id === 'moon-marsh')!;
  assert.deepEqual(
    marsh.objectives.map((objective) => [objective.type, objective.target]),
    [
      ['visit', 'blooded-marsh'],
      ['gather', 'void-shard'],
    ],
    'the marsh quest walks and gathers',
  );
  assert.ok(LOCATION_BY_ID.get('blooded-marsh')!.resources.includes('void-shard'), 'the marsh gives up void shards');

  const crater = QUESTS.find((quest) => quest.id === 'moon-crater')!;
  const hoard = QUESTS.find((quest) => quest.id === 'wrecker-hoard')!;
  assert.deepEqual(
    crater.objectives.map((objective) => objective.type),
    hoard.objectives.map((objective) => objective.type),
    'the crater mirrors the Wreckmaster hoard shape',
  );
  assert.equal(crater.rewards.title, 'Moonfall-Keeper');
  assert.equal(LOCATION_BY_ID.get('moonfall-shrine')!.boss, 'moonfall-oni');
});

test('the Throne of Eternity carries the Patient Court chain', () => {
  const throne = QUESTS.filter((quest) => quest.world === 'throne-eternity');
  assert.ok(throne.length >= 4, `expected at least 4 Throne quests, saw ${throne.length}`);

  const court = FACTIONS.find((faction) => faction.id === 'the-patient-court');
  assert.ok(court, 'the Patient Court exists');
  assert.equal(court!.name, 'The Patient Court');
  assert.equal(court!.alignment, 'balance');
  assert.equal(court!.color, '#ffe9a8');
  assert.deepEqual(court!.rivals, []);
  assert.deepEqual(
    court!.ranks.map((rank) => rank.rep),
    [0, 200, 500, 1200, 3000],
    'the court uses the five court ranks',
  );
  assert.ok(WORLD_BY_ID.get('throne-eternity')!.factions.includes('the-patient-court'), 'the throne lists the court');

  const herald = NPCS.find((npc) => npc.id === 'the-herald');
  assert.ok(herald, 'The Herald exists');
  assert.equal(herald!.locationId, 'first-gate');
  assert.equal(herald!.role, 'quest');
  assert.deepEqual(
    herald!.quests,
    throne.map((quest) => quest.id),
    'the herald offers the whole chain',
  );

  const plinth = NPCS.find((npc) => npc.id === 'merchant-plinth');
  assert.ok(plinth, 'the Plinth-Keeper exists');
  assert.equal(plinth!.locationId, 'first-gate');
  assert.equal(plinth!.role, 'merchant');
  assert.equal(plinth!.title, 'Plinth-Keeper');
  assert.ok(LOCATION_BY_ID.get('first-gate')!.npcs.includes('merchant-plinth'), 'the keeper stands at the First Gate');
  for (const templateId of plinth!.stock ?? []) {
    assert.ok(
      ITEM_TEMPLATES.some((item) => item.id === templateId),
      `the keeper stocks real item ${templateId}`,
    );
  }

  const chain = ['throne-names', 'throne-shards', 'throne-plinth', 'throne-sovereign'];
  assert.deepEqual(
    chain.map((id) => QUESTS.find((quest) => quest.id === id)!.prereq),
    [[], ['throne-names'], ['throne-shards'], ['throne-plinth']],
    'the court chain runs in one order',
  );
  let expectedRep = 0;
  for (const id of chain) {
    const quest = QUESTS.find((entry) => entry.id === id)!;
    assert.equal(quest.giver, 'the-herald', `${id} is given by the herald`);
    assert.equal(quest.giverName, 'The Herald');
    assert.equal(quest.faction, 'the-patient-court', `${id} counts for the court`);
    assert.equal(quest.repeatable, false, `${id} is not repeatable`);
    assert.ok(!quest.prereq.includes(id), `${id} does not require itself`);
    assert.ok(
      quest.prereq.every((p) => chain.indexOf(p) < chain.indexOf(id)),
      `${id} waits only on earlier steps`,
    );
    expectedRep += quest.rewards.reputation ?? 0;
  }
  assert.equal(expectedRep, 320, 'the whole chain is worth 320 reputation');

  const shards = QUESTS.find((quest) => quest.id === 'throne-shards')!;
  assert.ok(LOCATION_BY_ID.get('gallery-of-gods')!.enemies.includes('god-shard'), 'the gallery holds god-shards');
  assert.ok(LOCATION_BY_ID.get('gallery-of-gods')!.resources.includes('star-metal'), 'the gallery gives up star-metal');
  assert.ok(
    shards.objectives.some((objective) => objective.type === 'gather' && objective.target === 'star-metal'),
    'the shard quest gathers star-metal',
  );

  const sovereign = QUESTS.find((quest) => quest.id === 'throne-sovereign')!;
  const hoard = QUESTS.find((quest) => quest.id === 'wrecker-hoard')!;
  assert.deepEqual(
    sovereign.objectives.map((objective) => objective.type),
    hoard.objectives.map((objective) => objective.type),
    'the finale mirrors the Wreckmaster hoard shape',
  );
  assert.equal(sovereign.rewards.title, 'Heir Apparent');
  assert.equal(LOCATION_BY_ID.get('final-throne')!.boss, 'eternity-sovereign');
});

test('the Verdant Frontier carries the extended Wardens chain', () => {
  const verdant = QUESTS.filter((quest) => quest.world === 'verdant-frontier');
  assert.ok(verdant.length >= 5, `expected at least 5 Verdant quests, saw ${verdant.length}`);

  const maelin = NPCS.find((npc) => npc.id === 'warden-maelin');
  assert.ok(maelin, 'Warden Maelin exists');
  assert.equal(maelin!.locationId, 'hedgegate');
  assert.deepEqual(
    maelin!.quests,
    verdant.map((quest) => quest.id),
    'Maelin offers every Verdant quest once',
  );

  const chain = ['hedge-patrol', 'hollow-ledger', 'rootmother-rite', 'hedge-silence', 'hedge-ledger-found'];
  assert.deepEqual(
    chain.map((id) => QUESTS.find((quest) => quest.id === id)!.prereq),
    [[], ['hedge-patrol'], ['hollow-ledger'], ['rootmother-rite'], ['hedge-silence']],
    'the Wardens chain runs in one order',
  );
  let expectedRep = 0;
  for (const id of chain) {
    const quest = QUESTS.find((entry) => entry.id === id)!;
    assert.equal(quest.giver, 'warden-maelin', `${id} is given by Maelin`);
    assert.equal(quest.giverName, 'Warden Maelin');
    assert.equal(quest.faction, 'wardens-of-the-hedge', `${id} counts for the wardens`);
    assert.equal(quest.repeatable, false, `${id} is not repeatable`);
    assert.ok(!quest.prereq.includes(id), `${id} does not require itself`);
    assert.ok(
      quest.prereq.every((p) => chain.indexOf(p) < chain.indexOf(id)),
      `${id} waits only on earlier steps`,
    );
    expectedRep += quest.rewards.reputation ?? 0;
  }
  assert.equal(expectedRep, 270, 'the whole chain is worth 270 reputation');

  const silence = QUESTS.find((quest) => quest.id === 'hedge-silence')!;
  assert.deepEqual(
    silence.objectives.map((objective) => [objective.type, objective.target]),
    [
      ['visit', 'rootmother-grove'],
      ['gather', 'iron-ore'],
    ],
    'the silence step walks back and gathers iron',
  );
  assert.ok(LOCATION_BY_ID.get('rootmother-grove')!.boss === 'rootmother', 'the grove holds the Rootmother');

  const ledger = QUESTS.find((quest) => quest.id === 'hedge-ledger-found')!;
  assert.deepEqual(
    ledger.objectives.map((objective) => [objective.type, objective.target]),
    [['kill', 'bandit-cutthroat']],
    'the ledger step breaks the Hollow crew',
  );
  assert.equal(ledger.rewards.item, 'frontier-cap');
  assert.ok(
    ITEM_TEMPLATES.some((item) => item.id === 'frontier-cap'),
    'the cap exists',
  );
});

test('the Ashen Crown carries the extended Covenant chain', () => {
  const ashen = QUESTS.filter((quest) => quest.world === 'ashen-crown');
  assert.ok(ashen.length >= 5, `expected at least 5 Ashen quests, saw ${ashen.length}`);

  const vale = NPCS.find((npc) => npc.id === 'sister-vale');
  assert.ok(vale, 'Sister Vale exists');
  assert.equal(vale!.locationId, 'cinderfall');
  assert.deepEqual(
    vale!.quests,
    ashen.map((quest) => quest.id),
    'Vale offers every Ashen quest once',
  );

  const chain = ['cinder-salvage', 'ashen-throne', 'ashen-settling', 'ashen-crown-claim', 'ashen-ember'];
  assert.deepEqual(
    chain.map((id) => QUESTS.find((quest) => quest.id === id)!.prereq),
    [[], ['cinder-salvage'], ['ashen-throne'], ['ashen-settling'], ['ashen-crown-claim']],
    'the Covenant chain runs in one order',
  );
  let expectedRep = 0;
  for (const id of chain) {
    const quest = QUESTS.find((entry) => entry.id === id)!;
    assert.equal(quest.giver, 'sister-vale', `${id} is given by Vale`);
    assert.equal(quest.giverName, 'Sister Vale');
    assert.equal(quest.faction, 'ashen-covenant', `${id} counts for the covenant`);
    assert.equal(quest.repeatable, false, `${id} is not repeatable`);
    assert.ok(!quest.prereq.includes(id), `${id} does not require itself`);
    assert.ok(
      quest.prereq.every((p) => chain.indexOf(p) < chain.indexOf(id)),
      `${id} waits only on earlier steps`,
    );
    expectedRep += quest.rewards.reputation ?? 0;
  }
  assert.equal(expectedRep, 380, 'the whole chain is worth 380 reputation');

  const claim = QUESTS.find((quest) => quest.id === 'ashen-crown-claim')!;
  assert.deepEqual(
    claim.objectives.map((objective) => [objective.type, objective.target]),
    [['kill', 'cinder-knight']],
    'the claim step breaks the keep guard',
  );
  assert.equal(claim.rewards.item, 'aegis-plate');
  assert.ok(
    ITEM_TEMPLATES.some((item) => item.id === 'aegis-plate' && item.tier === 2),
    'the tier-two plate exists',
  );

  const ember = QUESTS.find((quest) => quest.id === 'ashen-ember')!;
  assert.deepEqual(
    ember.objectives.map((objective) => [objective.type, objective.target]),
    [
      ['gather', 'spirit-ember'],
      ['visit', 'sunken-crypt'],
    ],
    'the ember step gathers and descends',
  );
  assert.equal(ember.rewards.title, 'Emberkeeper');
  assert.ok(LOCATION_BY_ID.get('throne-of-ash')!.boss === 'the-ashen-king', 'the throne holds the king');
  assert.ok(LOCATION_BY_ID.has('sunken-crypt'), 'the crypt exists');
});

test('the Chakra Vale carries the extended Softpath chain', () => {
  const chakra = QUESTS.filter((quest) => quest.world === 'chakra-vale');
  assert.ok(chakra.length >= 5, `expected at least 5 Chakra quests, saw ${chakra.length}`);

  const ren = NPCS.find((npc) => npc.id === 'elder-ren');
  assert.ok(ren, 'Elder Ren exists');
  assert.equal(ren!.locationId, 'bamboo-crossing');
  assert.deepEqual(
    ren!.quests,
    chakra.map((quest) => quest.id),
    'Ren offers every Chakra quest once',
  );

  const chain = ['mist-patrol', 'scroll-recovery', 'serpent-shrine', 'vale-graduates', 'vale-scroll'];
  assert.deepEqual(
    chain.map((id) => QUESTS.find((quest) => quest.id === id)!.prereq),
    [[], ['mist-patrol'], ['scroll-recovery'], ['serpent-shrine'], ['vale-graduates']],
    'the Softpath chain runs in one order',
  );
  let expectedRep = 0;
  for (const id of chain) {
    const quest = QUESTS.find((entry) => entry.id === id)!;
    assert.equal(quest.giver, 'elder-ren', `${id} is given by Ren`);
    assert.equal(quest.giverName, 'Elder Ren');
    assert.equal(quest.faction, 'softpath-vale', `${id} counts for the vale`);
    assert.equal(quest.repeatable, false, `${id} is not repeatable`);
    assert.ok(!quest.prereq.includes(id), `${id} does not require itself`);
    assert.ok(
      quest.prereq.every((p) => chain.indexOf(p) < chain.indexOf(id)),
      `${id} waits only on earlier steps`,
    );
    expectedRep += quest.rewards.reputation ?? 0;
  }
  assert.equal(expectedRep, 355, 'the whole chain is worth 355 reputation');

  const graduates = QUESTS.find((quest) => quest.id === 'vale-graduates')!;
  assert.deepEqual(
    graduates.objectives.map((objective) => [objective.type, objective.target]),
    [['kill', 'mist-shinobi']],
    'the graduate step fights the mist patrols',
  );

  const scroll = QUESTS.find((quest) => quest.id === 'vale-scroll')!;
  assert.deepEqual(
    scroll.objectives.map((objective) => [objective.type, objective.target]),
    [
      ['visit', 'scroll-sanctum'],
      ['gather', 'spirit-ember'],
    ],
    'the apology step returns to the sanctum',
  );
  assert.equal(scroll.rewards.title, 'Sanctum Reader');
  assert.ok(LOCATION_BY_ID.get('scroll-sanctum')!.resources.includes('spirit-ember'), 'the sanctum gives up embers');
  assert.ok(LOCATION_BY_ID.get('serpent-shrine')!.boss === 'orochi-echo', 'the shrine holds the echo');
});

test('Aegis Metropolitan carries the extended Initiative chain', () => {
  const aegis = QUESTS.filter((quest) => quest.world === 'aegis-metro');
  assert.ok(aegis.length >= 5, `expected at least 5 Aegis quests, saw ${aegis.length}`);

  const holt = NPCS.find((npc) => npc.id === 'captain-holt');
  assert.ok(holt, 'Captain Holt exists');
  assert.equal(holt!.locationId, 'uptown-precinct');
  assert.deepEqual(
    holt!.quests,
    aegis.map((quest) => quest.id),
    'Holt offers every Aegis quest once',
  );

  const chain = ['subway-sweep', 'skyline-breach', 'aegis-aftermath', 'aegis-warehouse', 'aegis-license'];
  assert.deepEqual(
    chain.map((id) => QUESTS.find((quest) => quest.id === id)!.prereq),
    [[], ['subway-sweep'], ['skyline-breach'], ['aegis-aftermath'], ['aegis-warehouse']],
    'the Initiative chain runs in one order',
  );
  let expectedRep = 0;
  for (const id of chain) {
    const quest = QUESTS.find((entry) => entry.id === id)!;
    assert.equal(quest.giver, 'captain-holt', `${id} is given by Holt`);
    assert.equal(quest.giverName, 'Captain Holt');
    assert.equal(quest.faction, 'aegis-initiative', `${id} counts for the initiative`);
    assert.equal(quest.repeatable, false, `${id} is not repeatable`);
    assert.ok(
      quest.prereq.every((p) => chain.indexOf(p) < chain.indexOf(id)),
      `${id} waits only on earlier steps`,
    );
    expectedRep += quest.rewards.reputation ?? 0;
  }
  assert.equal(expectedRep, 415, 'the Aegis chain is worth 415 reputation in all');
  assert.equal(
    chain.slice(2).reduce((sum, id) => sum + (QUESTS.find((q) => q.id === id)!.rewards.reputation ?? 0), 0),
    240,
    'the new Aegis steps are worth 240',
  );

  const warehouse = QUESTS.find((quest) => quest.id === 'aegis-warehouse')!;
  assert.deepEqual(
    warehouse.objectives.map((objective) => [objective.type, objective.target]),
    [['kill', 'quirk-thug']],
    'the warehouse step fights the thugs who stand there',
  );
  assert.equal(warehouse.rewards.item, 'aegis-boots');
  assert.ok(
    ITEM_TEMPLATES.some((item) => item.id === 'aegis-boots' && item.tier === 2),
    'the tier-two boots exist',
  );

  const license = QUESTS.find((quest) => quest.id === 'aegis-license')!;
  assert.deepEqual(
    license.objectives.map((objective) => [objective.type, objective.target]),
    [
      ['visit', 'subway-depths'],
      ['kill', 'razor-drone'],
    ],
    'the licence step walks the tunnels and breaks the drones',
  );
  assert.equal(license.rewards.title, 'Licensed');
  assert.ok(LOCATION_BY_ID.get('skyline-breach')!.boss === 'skyline-harbinger', 'the rooftop holds the Harbinger');
});

test('Ironhold Reach carries the extended Syndicate chain', () => {
  const ironhold = QUESTS.filter((quest) => quest.world === 'ironhold-reach');
  assert.ok(ironhold.length >= 5, `expected at least 5 Ironhold quests, saw ${ironhold.length}`);

  const ix = NPCS.find((npc) => npc.id === 'foreman-ix');
  assert.ok(ix, 'Foreman IX exists');
  assert.equal(ix!.locationId, 'dustport');
  assert.deepEqual(
    ix!.quests,
    ironhold.map((quest) => quest.id),
    'IX offers every Ironhold quest once',
  );

  const chain = ['scrap-run', 'titan-core', 'ironhold-quiet', 'ironhold-rust', 'ironhold-hound'];
  assert.deepEqual(
    chain.map((id) => QUESTS.find((quest) => quest.id === id)!.prereq),
    [[], ['scrap-run'], ['titan-core'], ['ironhold-quiet'], ['ironhold-rust']],
    'the Syndicate chain runs in one order',
  );
  let expectedRep = 0;
  for (const id of chain) {
    const quest = QUESTS.find((entry) => entry.id === id)!;
    assert.equal(quest.giver, 'foreman-ix', `${id} is given by IX`);
    assert.equal(quest.giverName, 'Foreman IX');
    assert.equal(quest.faction, 'ironhold-syndicate', `${id} counts for the syndicate`);
    assert.equal(quest.repeatable, false, `${id} is not repeatable`);
    assert.ok(
      quest.prereq.every((p) => chain.indexOf(p) < chain.indexOf(id)),
      `${id} waits only on earlier steps`,
    );
    expectedRep += quest.rewards.reputation ?? 0;
  }
  assert.equal(expectedRep, 415, 'the Ironhold chain is worth 415 reputation in all');
  assert.equal(
    chain.slice(2).reduce((sum, id) => sum + (QUESTS.find((q) => q.id === id)!.rewards.reputation ?? 0), 0),
    240,
    'the new Ironhold steps are worth 240',
  );

  const quiet = QUESTS.find((quest) => quest.id === 'ironhold-quiet')!;
  assert.deepEqual(
    quiet.objectives.map((objective) => [objective.type, objective.target]),
    [
      ['visit', 'titan-cradle'],
      ['gather', 'star-metal'],
    ],
    'the quiet step returns to the cradle and hauls metal',
  );
  assert.ok(LOCATION_BY_ID.get('rust-flats')!.enemies.includes('rust-raider'), 'raiders stand on the flats');
  assert.ok(LOCATION_BY_ID.get('derelict-station')!.enemies.includes('mech-hound'), 'the hounds stand in the station');

  const rust = QUESTS.find((quest) => quest.id === 'ironhold-rust')!;
  assert.equal(rust.rewards.item, 'aegis-plate');
  assert.ok(
    ITEM_TEMPLATES.some((item) => item.id === 'aegis-plate' && item.tier === 2),
    'the tier-two plate ships',
  );
  assert.equal(QUESTS.find((quest) => quest.id === 'ironhold-hound')!.rewards.title, 'Houndbreaker');
});

test('Ninefold Peaks bridges the gap and carries the extended Order chain', () => {
  const ninefold = QUESTS.filter((quest) => quest.world === 'ninefold-peaks');
  assert.ok(ninefold.length >= 5, `expected at least 5 Ninefold quests, saw ${ninefold.length}`);

  const yun = NPCS.find((npc) => npc.id === 'peak-elder');
  assert.ok(yun, 'Peak Elder Yun exists');
  assert.equal(yun!.locationId, 'outer-steps');
  assert.deepEqual(
    yun!.quests,
    ninefold.map((quest) => quest.id),
    'Yun offers every Ninefold quest once',
  );

  const chain = ['thunder-trial', 'ninefold-steps', 'ninefold-storm', 'ninth-echo', 'ninefold-answer'];
  assert.deepEqual(
    chain.map((id) => QUESTS.find((quest) => quest.id === id)!.prereq),
    [[], ['thunder-trial'], ['ninefold-steps'], ['ninefold-storm'], ['ninth-echo']],
    'the Order chain runs through the two middle steps',
  );
  let expectedRep = 0;
  for (const id of chain) {
    const quest = QUESTS.find((entry) => entry.id === id)!;
    assert.equal(quest.giver, 'peak-elder', `${id} is given by Yun`);
    assert.equal(quest.giverName, 'Peak Elder Yun');
    assert.equal(quest.faction, 'ninefold-order', `${id} counts for the order`);
    assert.equal(quest.repeatable, false, `${id} is not repeatable`);
    assert.ok(
      quest.prereq.every((p) => chain.indexOf(p) < chain.indexOf(id)),
      `${id} waits only on earlier steps`,
    );
    expectedRep += quest.rewards.reputation ?? 0;
  }
  assert.equal(expectedRep, 470, 'the Ninefold chain is worth 470 reputation in all');

  // The gap: the trial opens at eighteen and the abbot at twenty-five.
  const trial = QUESTS.find((quest) => quest.id === 'thunder-trial')!;
  const abbot = QUESTS.find((quest) => quest.id === 'ninth-echo')!;
  const between = ninefold.filter((quest) => quest.minLevel > trial.minLevel && quest.minLevel < abbot.minLevel);
  assert.ok(between.length >= 2, 'two new steps sit inside the seven-level gap');
  for (const step of between) assert.ok(step.minLevel <= 22, `${step.id} is reachable at level twenty-two`);

  const storm = QUESTS.find((quest) => quest.id === 'ninefold-storm')!;
  assert.equal(storm.rewards.item, 'sage-beads');
  assert.ok(
    ITEM_TEMPLATES.some((item) => item.id === 'sage-beads' && item.tier === 3),
    'the tier-three beads ship',
  );
  assert.deepEqual(
    QUESTS.find((quest) => quest.id === 'ninefold-answer')!.objectives.map((o) => [o.type, o.target]),
    [
      ['visit', 'peak-nine-echoes'],
      ['gather', 'star-metal'],
    ],
    'the tenth answer returns to the peak for metal',
  );
});

test('Lantern Court carries the extended Order chain', () => {
  const lantern = QUESTS.filter((quest) => quest.world === 'lantern-court');
  assert.ok(lantern.length >= 5, `expected at least 5 Lantern quests, saw ${lantern.length}`);

  const lu = NPCS.find((npc) => npc.id === 'archivist-lu');
  assert.ok(lu, 'Archivist Lu exists');
  assert.equal(lu!.locationId, 'paper-ward');
  assert.deepEqual(
    lu!.quests,
    lantern.map((quest) => quest.id),
    'Lu offers every Lantern quest once',
  );

  const chain = ['paper-cull', 'warden-audit', 'lantern-market', 'lantern-shrine', 'lantern-echo'];
  assert.deepEqual(
    chain.map((id) => QUESTS.find((quest) => quest.id === id)!.prereq),
    [[], ['paper-cull'], ['warden-audit'], ['lantern-market'], ['lantern-shrine']],
    'the Lantern chain runs in one order',
  );
  let expectedRep = 0;
  for (const id of chain) {
    const quest = QUESTS.find((entry) => entry.id === id)!;
    assert.equal(quest.giver, 'archivist-lu', `${id} is given by Lu`);
    assert.equal(quest.giverName, 'Archivist Lu');
    assert.equal(quest.faction, 'lantern-court-order', `${id} counts for the court order`);
    assert.equal(quest.repeatable, false, `${id} is not repeatable`);
    assert.ok(
      quest.prereq.every((p) => chain.indexOf(p) < chain.indexOf(id)),
      `${id} waits only on earlier steps`,
    );
    expectedRep += quest.rewards.reputation ?? 0;
  }
  assert.equal(expectedRep, 535, 'the Lantern chain is worth 535 reputation in all');
  assert.equal(
    chain.slice(2).reduce((sum, id) => sum + (QUESTS.find((q) => q.id === id)!.rewards.reputation ?? 0), 0),
    280,
    'the new Lantern steps are worth 280',
  );

  const market = QUESTS.find((quest) => quest.id === 'lantern-market')!;
  assert.deepEqual(
    market.objectives.map((objective) => [objective.type, objective.target]),
    [
      ['visit', 'silent-market'],
      ['gather', 'void-shard'],
    ],
    'the market step buys shards where they are sold',
  );
  assert.ok(LOCATION_BY_ID.get('silent-market')!.resources.includes('void-shard'), 'the market stocks void shards');

  const shrine = QUESTS.find((quest) => quest.id === 'lantern-shrine')!;
  assert.deepEqual(
    shrine.objectives.map((objective) => [objective.type, objective.target]),
    [['kill', 'court-assassin']],
    'the shrine step clears the strongest enemy that stands there',
  );
  assert.ok(
    LOCATION_BY_ID.get('hollow-shrine')!.enemies.includes('court-assassin'),
    'the assassins stand in the shrine',
  );
  assert.equal(shrine.rewards.item, 'spirit-weave-hood');
  assert.ok(
    ITEM_TEMPLATES.some((item) => item.id === 'spirit-weave-hood' && item.tier === 3),
    'the tier-three hood ships',
  );

  const echo = QUESTS.find((quest) => quest.id === 'lantern-echo')!;
  assert.deepEqual(
    echo.objectives.map((objective) => [objective.type, objective.target]),
    [
      ['visit', 'court-of-echoes'],
      ['boss', 'lantern-warden'],
    ],
    'the echo step faces the Warden a second time',
  );
  assert.equal(echo.rewards.title, 'Echo Keeper');
});

test('Null Expanse carries the extended Choir chain', () => {
  const nulls = QUESTS.filter((quest) => quest.world === 'null-expanse');
  assert.ok(nulls.length >= 4, `expected at least 4 Null quests, saw ${nulls.length}`);

  const correspondent = NPCS.find((npc) => npc.id === 'the-correspondent');
  assert.ok(correspondent, 'The Correspondent exists');
  assert.equal(correspondent!.locationId, 'event-horizon');
  assert.deepEqual(
    correspondent!.quests,
    nulls.map((quest) => quest.id),
    'the Correspondent offers every Null quest once',
  );

  const chain = ['unnameable-rite', 'null-adjacent', 'null-choir', 'null-unnameable'];
  assert.deepEqual(
    chain.map((id) => QUESTS.find((quest) => quest.id === id)!.prereq),
    [[], ['unnameable-rite'], ['null-adjacent'], ['null-choir']],
    'the Choir chain runs in one order',
  );
  let expectedRep = 0;
  for (const id of chain) {
    const quest = QUESTS.find((entry) => entry.id === id)!;
    assert.equal(quest.giver, 'the-correspondent', `${id} is given by the Correspondent`);
    assert.equal(quest.giverName, 'The Correspondent');
    assert.equal(quest.faction, 'void-choir-faction', `${id} counts for the choir`);
    assert.equal(quest.repeatable, false, `${id} is not repeatable`);
    assert.ok(
      quest.prereq.every((p) => chain.indexOf(p) < chain.indexOf(id)),
      `${id} waits only on earlier steps`,
    );
    expectedRep += quest.rewards.reputation ?? 0;
  }
  assert.equal(expectedRep, 600, 'the Null chain is worth 600 reputation in all');
  assert.equal(
    chain.slice(1).reduce((sum, id) => sum + (QUESTS.find((q) => q.id === id)!.rewards.reputation ?? 0), 0),
    300,
    'the new Null steps are worth 300',
  );

  const adjacent = QUESTS.find((quest) => quest.id === 'null-adjacent')!;
  assert.deepEqual(
    adjacent.objectives.map((objective) => [objective.type, objective.target]),
    [
      ['visit', 'the-unnameable'],
      ['gather', 'void-shard'],
    ],
    'the adjacent step returns to the audience for shards',
  );
  assert.ok(LOCATION_BY_ID.get('event-horizon')!.resources.includes('void-shard'), 'the horizon gives shards');

  const choir = QUESTS.find((quest) => quest.id === 'null-choir')!;
  assert.deepEqual(
    choir.objectives.map((objective) => [objective.type, objective.target]),
    [['kill', 'screaming-shard']],
    'the choir step breaks the strongest enemy that walks the Expanse',
  );
  assert.equal(choir.rewards.item, 'void-signet');
  assert.ok(
    ITEM_TEMPLATES.some((item) => item.id === 'void-signet' && item.tier === 4),
    'the tier-four signet ships',
  );
  assert.equal(QUESTS.find((quest) => quest.id === 'null-unnameable')!.rewards.title, 'Unnameable');
});

test('no quest with a dependent is repeatable', () => {
  // A claimed repeatable quest loses its row, so a quest that waits on it can
  // never unlock. This is the Batch 6 Moonlit Hunt bug, checked for every quest.
  const parents = new Set(QUESTS.flatMap((quest) => quest.prereq));
  const broken = QUESTS.filter((quest) => parents.has(quest.id) && quest.repeatable).map((quest) => quest.id);
  assert.deepEqual(broken, [], `repeatable quests with dependents:\n${broken.join('\n')}`);
});

test('every art up to level twenty-eight carries lore', () => {
  const band = ABILITIES.filter((ability) => ability.minLevel <= 28);
  assert.ok(band.length >= 30, `expected at least 30 arts up to level twenty-eight, saw ${band.length}`);
  for (const ability of band) {
    assert.ok((ability.lore ?? '').trim().length > 20, `${ability.id} has no lore`);
  }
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
