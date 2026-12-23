/**
 * Every rank keeps its word.
 *
 * The faction ladders carry 60 ranks. Twelve sell at a discount, twelve hand
 * over a title, one waives the toll into Ironhold, one pays extra experience in
 * the Ninefold Peaks, and the other 34 are recognition that promise no
 * mechanic. This suite pins that split, the boot validation, and the three
 * places a title arrives from: a quest turn-in, an operator patch, and the next
 * `/api/state` read of an older save.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../server/db.ts';
import type { FactionDef, FactionRankDef } from '../server/core.ts';
import { FACTIONS, FACTION_BY_ID, factionRankErrors } from '../server/content/factions.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { claimQuest } from '../server/game/quests.ts';
import { updateCharacterProfile } from '../server/game/playermanagement.ts';
import { buildState } from '../server/game/state.ts';
import { factionXpFactorFor, syncFactionRankTitle, tollWaivedFor } from '../server/game/factionranks.ts';
import { grantXp, xpMultiplier } from '../server/game/progression.ts';
import { eventModifiers } from '../server/game/events.ts';
import { travel } from '../server/game/world.ts';

const NOW = Date.UTC(2026, 11, 13, 12);
let seq = 0;

/** The twelve exact titles, one per faction. */
const TITLES: Record<string, string> = {
  'wardens-of-the-hedge': 'Marshal of the Thornwall',
  'ashen-covenant': 'Heir to the Ash Throne',
  'softpath-vale': 'Walker of the Quiet Road',
  'aegis-initiative': 'Licensed for Anything',
  'ironhold-syndicate': 'Owner of a Dead Star',
  'ninefold-order': 'Ninth Answer',
  'lantern-court-order': 'Most Honest Liar',
  'void-choir-faction': 'A Sound With No Source',
  'light-ledger': 'Keeper of the Second Book',
  'row-keepers': 'Keeper of the First Row',
  'moonfall-shrine': 'Keeper of the Moonfall',
  'the-patient-court': 'Heir Apparent',
};

function tag(): string {
  seq += 1;
  return `${Math.random().toString(36).slice(2, 8)}-${seq}`;
}

function seedCharacter(options: {
  worldId: string;
  locationId: string;
  faction: string | null;
  rep: number;
  power?: number;
  level?: number;
  gold?: number;
}): string {
  const key = tag();
  const userId = `u-rank-${key}`;
  const charId = `c-rank-${key}`;
  const name = `Rank Tester ${seq}`;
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
        hp, energy, stamina, power, gold, world_id, location_id, talent, physique, bloodline, faction,
        faction_rank, faction_rep, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'street-orphan', 'balance', ?, '{"str":12,"dex":12,"agi":12,"vit":12,"int":12,"wis":12,"per":12,"cha":12,"wil":12,"end":12}',
             400, 400, 900, ?, ?, ?, ?, 'gifted', 'sturdy', 'common', ?,
             0, ?, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    options.level ?? 20,
    options.power ?? 900,
    options.gold ?? 1000,
    options.worldId,
    options.locationId,
    options.faction,
    options.rep,
    NOW,
    NOW,
  );
  return charId;
}

/** A five-rank ladder that passes validation, for probing one broken rank. */
function fakeFaction(): FactionDef {
  return {
    id: 'fake-order',
    name: 'Fake Order',
    alignment: 'balance',
    description: 'A ladder built to break.',
    color: '#ffffff',
    rivals: [],
    ranks: [
      {
        name: 'One',
        rep: 0,
        perk: 'The door knows you.',
        effect: { kind: 'honour', text: 'The door knows you.' },
      },
      { name: 'Two', rep: 100, perk: 'Fake merchants sell at 5% off.', merchantDiscount: 0.05 },
      { name: 'Three', rep: 300, perk: 'Title: Three.', effect: { kind: 'title', title: 'Three' } },
      {
        name: 'Four',
        rep: 800,
        perk: 'Free portal tolls to Ironhold.',
        effect: { kind: 'toll-waiver', worldId: 'ironhold-reach' },
      },
      {
        name: 'Five',
        rep: 2000,
        perk: '+5% experience while in the Ninefold Peaks.',
        effect: { kind: 'xp-bonus', rate: 0.05, worldId: 'ninefold-peaks' },
      },
    ],
  };
}

test('sixty ranks split into twelve discounts, twelve titles, one toll, one experience bonus and 34 honours', () => {
  const ranks = FACTIONS.flatMap((faction) => faction.ranks.map((rank) => ({ faction: faction.id, rank })));
  assert.equal(ranks.length, 60, 'twelve factions of five ranks');
  assert.equal(FACTIONS.length, 12);

  const discounts = ranks.filter((entry) => entry.rank.merchantDiscount !== undefined);
  const effects = ranks.filter((entry) => entry.rank.effect !== undefined);
  assert.equal(discounts.length, 12, 'one merchant discount per faction');
  assert.equal(effects.length, 48, 'every other rank carries one effect');
  assert.equal(
    ranks.filter((entry) => entry.rank.merchantDiscount !== undefined && entry.rank.effect !== undefined).length,
    0,
    'no rank carries both',
  );

  const byKind = (kind: string) =>
    effects.filter((entry) => entry.rank.effect?.kind === kind).map((entry) => entry.faction);
  assert.equal(byKind('title').length, 12, 'twelve titles');
  assert.equal(byKind('toll-waiver').length, 1, 'one toll waiver');
  assert.equal(byKind('xp-bonus').length, 1, 'one experience bonus');
  assert.equal(byKind('honour').length, 34, 'the other 34 are recognition only');

  for (const faction of FACTIONS) {
    const titles = faction.ranks.filter((rank) => rank.effect?.kind === 'title');
    assert.equal(titles.length, 1, `${faction.id} has one title rank`);
    const only = titles[0]!;
    assert.equal(only.rep >= 2000, true, `${faction.id} title sits at the top of the ladder`);
    assert.equal(faction.ranks[faction.ranks.length - 1]!.name, only.name, `${faction.id} title is the last rank`);
    assert.equal(only.effect?.kind, 'title');
    assert.equal(only.effect?.title, TITLES[faction.id], `${faction.id} exact title`);
    assert.equal(only.perk, `Title: ${TITLES[faction.id]}.`, `${faction.id} prose names the title`);
  }
  for (const key of Object.keys(TITLES)) assert.ok(FACTION_BY_ID.has(key), `${key} is a real faction`);
  assert.equal(new Set(Object.values(TITLES)).size, 12, 'twelve different titles');

  const toll = effects.find((entry) => entry.rank.effect?.kind === 'toll-waiver')!;
  assert.equal(toll.faction, 'ironhold-syndicate');
  assert.equal(toll.rank.name, 'Dock Boss');
  assert.equal(toll.rank.rep, 800);
  assert.deepEqual(toll.rank.effect, { kind: 'toll-waiver', worldId: 'ironhold-reach' });

  const xp = effects.find((entry) => entry.rank.effect?.kind === 'xp-bonus')!;
  assert.equal(xp.faction, 'ninefold-order');
  assert.equal(xp.rank.name, 'Inner Disciple');
  assert.equal(xp.rank.rep, 100);
  assert.deepEqual(xp.rank.effect, { kind: 'xp-bonus', rate: 0.05, worldId: 'ninefold-peaks' });
  assert.equal(xp.rank.perk, '+5% experience while in the Ninefold Peaks.');
});

test('the boot validation accepts the shipped ladders and refuses a broken one', () => {
  assert.deepEqual(factionRankErrors(), []);

  const both = fakeFaction();
  both.ranks[0] = {
    ...both.ranks[0]!,
    merchantDiscount: 0.05,
  } as FactionRankDef;
  assert.match(factionRankErrors([both]).join('\n'), /not both and not neither/);

  const neither = fakeFaction();
  neither.ranks[0] = { name: 'One', rep: 0, perk: 'Nothing at all.' };
  assert.match(factionRankErrors([neither]).join('\n'), /not both and not neither/);

  const wrongTitle = fakeFaction();
  wrongTitle.ranks[2] = { name: 'Three', rep: 300, perk: 'Title: Wrong.', effect: { kind: 'title', title: 'Right' } };
  assert.match(factionRankErrors([wrongTitle]).join('\n'), /perk does not name the title Right/);

  const unknownWorld = fakeFaction();
  unknownWorld.ranks[3] = {
    name: 'Four',
    rep: 800,
    perk: 'Free portal tolls to Nowhere.',
    effect: { kind: 'toll-waiver', worldId: 'nowhere' },
  };
  assert.match(factionRankErrors([unknownWorld]).join('\n'), /names unknown world nowhere/);

  const driftingHonour = fakeFaction();
  driftingHonour.ranks[0] = {
    name: 'One',
    rep: 0,
    perk: 'A bed is kept for you.',
    effect: { kind: 'honour', text: 'The door knows you.' },
  };
  assert.match(factionRankErrors([driftingHonour]).join('\n'), /honour line and perk must be the same sentence/);
});

test('a quest turn-in hands over the top title once, and never takes it back', () => {
  // The trial at the fourth peak is worth 30 reputation. At 1980 the turn-in
  // crosses the 2000 title threshold; the quest itself pays no title.
  const charId = seedCharacter({
    worldId: 'ninefold-peaks',
    locationId: 'outer-steps',
    faction: 'ninefold-order',
    rep: 1980,
  });
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at)
     VALUES (?, ?, 'thunder-trial', 'complete', '{"o1":5}', ?, ?)`,
    `${charId}:thunder-trial`,
    charId,
    NOW,
    NOW,
  );

  const claimed = claimQuest(loadCharacterOrThrow(charId), 'thunder-trial');
  assert.equal(claimed.reputation, 30);
  const after = loadCharacterOrThrow(charId);
  assert.equal(after.factionRep, 2010, 'the turn-in crosses the threshold');
  assert.equal(after.factionRank, 4, 'the top rank is reached');
  assert.deepEqual(after.titles.filter((title) => title === 'Ninth Answer'), ['Ninth Answer']);

  // A second sync adds nothing, and lowering reputation never revokes the title.
  assert.equal(syncFactionRankTitle(loadCharacterOrThrow(charId)), null, 'a second sync is a no-op');
  run('UPDATE characters SET faction_rep = 0, faction_rank = 0 WHERE id = ?', charId);
  const demoted = loadCharacterOrThrow(charId);
  assert.equal(syncFactionRankTitle(demoted), null);
  assert.ok(demoted.titles.includes('Ninth Answer'), 'a title is never revoked');
});

test('an operator patch hands over the title the new standing has earned', () => {
  const charId = seedCharacter({
    worldId: 'ninefold-peaks',
    locationId: 'outer-steps',
    faction: 'ninefold-order',
    rep: 0,
  });
  const result = updateCharacterProfile(charId, charId, { factionRep: 2000 });
  assert.ok(result.changes.includes('faction title'), `changes: ${result.changes.join(', ')}`);
  assert.ok(loadCharacterOrThrow(charId).titles.includes('Ninth Answer'));

  const again = updateCharacterProfile(charId, charId, { factionRep: 2000 });
  assert.deepEqual(again.changes, [], 'the same standing changes nothing');
});

test('the next state read pays an older save its title and saves it once', () => {
  const charId = seedCharacter({
    worldId: 'throne-eternity',
    locationId: 'first-gate',
    faction: 'the-patient-court',
    rep: 3000,
  });
  assert.ok(!loadCharacterOrThrow(charId).titles.includes('Heir Apparent'), 'the save predates the grant');

  buildState(charId);
  const after = loadCharacterOrThrow(charId);
  assert.deepEqual(after.titles.filter((title) => title === 'Heir Apparent'), ['Heir Apparent'], 'the read saved it');

  buildState(charId);
  const twice = loadCharacterOrThrow(charId);
  assert.equal(twice.titles.filter((title) => title === 'Heir Apparent').length, 1, 'the second read does not duplicate it');
});

test('the Dock Boss enters Ironhold Reach free, and every other gate still charges', () => {
  const dockBoss = seedCharacter({
    worldId: 'crossroads',
    locationId: 'nexus-plaza',
    faction: 'ironhold-syndicate',
    rep: 800,
  });
  const arrival = travel(dockBoss, 'dustport');
  assert.equal(arrival.location.id, 'dustport');
  assert.equal(arrival.toll, 0, 'the Door of Rust is free');
  assert.equal(loadCharacterOrThrow(dockBoss).gold, 1000, 'no gold leaves the purse');
  assert.equal(arrival.message.includes('gold lighter'), false, 'the arrival does not claim a payment');

  const char = loadCharacterOrThrow(dockBoss);
  assert.equal(char.factionRep, 800);
  assert.equal(tollWaivedFor(char, 'ironhold-reach'), true);
  assert.equal(tollWaivedFor(char, 'crossroads'), false, 'the waiver names one destination, not the whole map');
  assert.equal(tollWaivedFor(char, 'ashen-crown'), false);

  // The return door still belongs to the map: it is free by its own content,
  // not by the rank.
  const back = buildState(dockBoss).location.portals.find((portal) => portal.to === 'nexus-plaza');
  assert.ok(back, 'the return door is listed');
  assert.equal(back!.toll, 0, 'the return door keeps its own toll');

  // Another gate out of the plaza keeps its price.
  const traveller = seedCharacter({
    worldId: 'crossroads',
    locationId: 'nexus-plaza',
    faction: 'ironhold-syndicate',
    rep: 800,
  });
  const other = travel(traveller, 'cinderfall');
  assert.equal(other.toll, 20, 'the Door of Ash still charges its toll');
  assert.equal(loadCharacterOrThrow(traveller).gold, 980);
});

test('below the threshold the toll is charged as before', () => {
  const foreman = seedCharacter({
    worldId: 'crossroads',
    locationId: 'nexus-plaza',
    faction: 'ironhold-syndicate',
    rep: 799,
  });
  const arrival = travel(foreman, 'dustport');
  assert.equal(arrival.toll, 60, '799 reputation does not waive the toll');
  assert.equal(loadCharacterOrThrow(foreman).gold, 940);

  // A qualifying rank in another faction waives nothing here.
  const stranger = seedCharacter({
    worldId: 'crossroads',
    locationId: 'nexus-plaza',
    faction: 'wardens-of-the-hedge',
    rep: 2000,
  });
  assert.equal(travel(stranger, 'dustport').toll, 60, 'another faction holds no Ironhold waiver');
});

test('the state lists the qualifying gate at zero and the other gates at their own price', () => {
  const dockBoss = seedCharacter({
    worldId: 'crossroads',
    locationId: 'nexus-plaza',
    faction: 'ironhold-syndicate',
    rep: 800,
  });
  const portals = buildState(dockBoss).location.portals;
  assert.equal(portals.find((portal) => portal.to === 'dustport')!.toll, 0, 'the qualifying gate is free in the state');
  assert.equal(portals.find((portal) => portal.to === 'cinderfall')!.toll, 20, 'the other gate keeps its toll');
});

test('the Inner Disciple earns +5% only in the Ninefold Peaks, on the ordinary channels', () => {
  const disciple = seedCharacter({
    worldId: 'ninefold-peaks',
    locationId: 'outer-steps',
    faction: 'ninefold-order',
    rep: 100,
    level: 20,
  });

  const inside = loadCharacterOrThrow(disciple);
  const event = eventModifiers('ninefold-peaks').xp;
  const expectedInside = Math.round(100 * xpMultiplier(inside) * 1.05 * event);
  assert.equal(grantXp(inside, 100).xpGained, expectedInside, 'talent, rank and event round once');
  assert.equal(factionXpFactorFor(inside, 'ninefold-peaks'), 1.05);

  // Outside the peaks the same character earns the ordinary amount.
  run('UPDATE characters SET world_id = ?, location_id = ? WHERE id = ?', 'crossroads', 'nexus-plaza', disciple);
  const outside = loadCharacterOrThrow(disciple);
  assert.equal(factionXpFactorFor(outside, 'crossroads'), 1);
  assert.equal(grantXp(outside, 100).xpGained, Math.round(100 * xpMultiplier(outside) * event), 'no bonus elsewhere');

  // A fixed grant keeps its typed number.
  run('UPDATE characters SET world_id = ?, location_id = ? WHERE id = ?', 'ninefold-peaks', 'outer-steps', disciple);
  const fixed = loadCharacterOrThrow(disciple);
  assert.equal(
    grantXp(fixed, 100, { applyTalent: false, eventBoost: false, companionBoost: false }).xpGained,
    100,
    'an admin, daily or bounty grant is exact',
  );

  // Below the rank and without the faction, nothing is added.
  const outsider = seedCharacter({
    worldId: 'ninefold-peaks',
    locationId: 'outer-steps',
    faction: 'ninefold-order',
    rep: 99,
    level: 20,
  });
  const short = loadCharacterOrThrow(outsider);
  assert.equal(factionXpFactorFor(short, 'ninefold-peaks'), 1, '99 reputation is not Inner Disciple');
  assert.equal(grantXp(short, 100).xpGained, Math.round(100 * xpMultiplier(short) * event), 'no bonus below the rank');

  const unsworn = seedCharacter({
    worldId: 'ninefold-peaks',
    locationId: 'outer-steps',
    faction: null,
    rep: 5000,
    level: 20,
  });
  const free = loadCharacterOrThrow(unsworn);
  assert.equal(factionXpFactorFor(free, 'ninefold-peaks'), 1, 'standing without an oath pays nothing');
});
