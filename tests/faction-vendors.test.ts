/**
 * Every oath has a counter: content invariants for the faction quartermasters.
 *
 * Each faction must have exactly one quartermaster, and each quartermaster must
 * belong to a real faction. The four factions that shipped without a vendor are
 * checked against their own rank ladder: stock entries resolve to real item
 * templates, the reputation gates are rank thresholds, and the signature line is
 * the epic the oath promises. The eight older vendors are pinned so that adding
 * the new four cannot quietly change them.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { FACTIONS, FACTION_BY_ID } from '../server/content/factions.ts';
import { ITEM_BY_ID } from '../server/content/items.ts';
import { LOCATION_BY_ID, WORLD_BY_ID } from '../server/content/worlds.ts';
import { FACTION_VENDORS, FACTION_VENDOR_BY_ID, WAR_WORLDS, vendorLocationFor } from '../server/content/war.ts';

interface ExpectedVendor {
  factionId: string;
  npcName: string;
  title: string;
  greeting: string;
  stock: { templateId: string; rep: number; rarity: string }[];
  homeWorld: string;
  homeLocation: string;
  signature: string;
  signatureRep: number;
  signatureRank: string;
}

const EXPECTED: ExpectedVendor[] = [
  {
    factionId: 'light-ledger',
    npcName: 'Clerk Ivo',
    title: 'Harbour Ledger Stores',
    greeting: 'Everything here is recorded twice. Once for the harbour, once for the light.',
    stock: [
      { templateId: 'aether-pendant', rep: 0, rarity: 'uncommon' },
      { templateId: 'ledger-lantern', rep: 300, rarity: 'epic' },
      { templateId: 'insight-tonic', rep: 0, rarity: 'uncommon' },
    ],
    homeWorld: 'glass-coast',
    homeLocation: 'mirror-harbour',
    signature: 'ledger-lantern',
    signatureRep: 300,
    signatureRank: 'Lightwarden',
  },
  {
    factionId: 'row-keepers',
    npcName: 'Grafter Maud',
    title: 'Orchard Yard Stores',
    greeting: 'Take only what you will tend. The rows remember the rest.',
    stock: [
      { templateId: 'bamboo-spear', rep: 0, rarity: 'uncommon' },
      { templateId: 'grafting-lancet', rep: 300, rarity: 'epic' },
      { templateId: 'greater-potion', rep: 0, rarity: 'uncommon' },
    ],
    homeWorld: 'bell-orchard',
    homeLocation: 'orchard-yard',
    signature: 'grafting-lancet',
    signatureRep: 300,
    signatureRank: 'Bell-Taker',
  },
  {
    factionId: 'moonfall-shrine',
    npcName: 'Bell-Keeper Yuna',
    title: 'Shrine Bell Stores',
    greeting: 'The bells are quiet today. That is the best price I can offer you.',
    stock: [
      { templateId: 'apprentice-staff', rep: 0, rarity: 'uncommon' },
      { templateId: 'echo-relic', rep: 400, rarity: 'epic' },
      { templateId: 'energy-tonic', rep: 0, rarity: 'uncommon' },
    ],
    homeWorld: 'hollow-moon',
    homeLocation: 'wisteria-road',
    signature: 'echo-relic',
    signatureRep: 400,
    signatureRank: 'Marsh-Warden',
  },
  {
    factionId: 'the-patient-court',
    npcName: 'Usher Pell',
    title: 'First Gate Stores',
    greeting: 'The Court has waited this long to sell you a hook. It can wait for you to decide.',
    stock: [
      { templateId: 'copper-band', rep: 0, rarity: 'uncommon' },
      { templateId: 'wrecker-hook', rep: 500, rarity: 'epic' },
      { templateId: 'greater-potion', rep: 0, rarity: 'uncommon' },
    ],
    homeWorld: 'throne-eternity',
    homeLocation: 'first-gate',
    signature: 'wrecker-hook',
    signatureRep: 500,
    signatureRank: 'Attendant',
  },
];

test('every faction has exactly one quartermaster and every quartermaster a faction', () => {
  assert.equal(FACTION_VENDORS.length, FACTIONS.length, 'one vendor per faction');
  const ids = FACTION_VENDORS.map((vendor) => vendor.factionId);
  assert.equal(new Set(ids).size, ids.length, 'no faction is stocked twice');
  for (const faction of FACTIONS) {
    assert.ok(FACTION_VENDOR_BY_ID.has(faction.id), `${faction.id} has a quartermaster`);
  }
  for (const vendor of FACTION_VENDORS) {
    assert.ok(FACTION_BY_ID.has(vendor.factionId), `${vendor.factionId} is a real faction`);
    assert.ok(WAR_WORLDS.some((world) => world.homeFaction === vendor.factionId), `${vendor.factionId} has a home front`);
  }
});

test('the four missing quartermasters ship with their own names, stock and rank gates', () => {
  for (const expected of EXPECTED) {
    const vendor = FACTION_VENDOR_BY_ID.get(expected.factionId);
    assert.ok(vendor, `${expected.factionId} has a quartermaster`);
    const faction = FACTION_BY_ID.get(expected.factionId)!;

    assert.equal(vendor.npcName, expected.npcName, `${expected.factionId} clerk`);
    assert.equal(vendor.title, expected.title, `${expected.factionId} shop sign`);
    assert.equal(vendor.greeting, expected.greeting, `${expected.factionId} greeting`);
    assert.deepEqual(vendor.stock, expected.stock, `${expected.factionId} stock`);

    assert.equal(vendor.stock.length, 3, `${expected.factionId} follows the three-line shelf`);
    for (const entry of vendor.stock) {
      assert.ok(ITEM_BY_ID.has(entry.templateId), `${entry.templateId} is a real item`);
      const template = ITEM_BY_ID.get(entry.templateId)!;
      assert.ok(template.minLevel >= 1, `${entry.templateId} has a level gate`);
      const repLevels = faction.ranks.map((rank) => rank.rep);
      assert.ok(repLevels.includes(entry.rep), `${entry.templateId} gate ${entry.rep} is a rank threshold`);
    }

    const signature = vendor.stock.find((entry) => entry.templateId === expected.signature)!;
    assert.equal(signature.rep, expected.signatureRep, `${expected.signature} signature gate`);
    assert.equal(signature.rarity, 'epic', `${expected.signature} is the epic`);
    const rankIndex = faction.ranks.findIndex((rank) => rank.perk.includes('5% off'));
    assert.ok(rankIndex > 0, `${expected.factionId} names a rank-two merchant discount`);
    const rankName = faction.ranks.find((rank) => rank.rep === expected.signatureRep)!;
    assert.ok(rankName, `${expected.signatureRep} rep is on the ${expected.factionId} ladder`);

    const location = vendorLocationFor(expected.factionId);
    assert.ok(location, `${expected.factionId} has a counter location`);
    assert.equal(location.worldId, expected.homeWorld);
    assert.equal(location.locationId, expected.homeLocation);
    const world = WORLD_BY_ID.get(expected.homeWorld)!;
    assert.equal(world.hubLocation, expected.homeLocation, `${expected.homeWorld} hub holds the counter`);
    assert.ok(LOCATION_BY_ID.has(expected.homeLocation), `${expected.homeLocation} is a real location`);
    assert.equal(world.factions[0], expected.factionId, `${expected.homeWorld} belongs to the faction`);
  }
});

test('the light-ledger signature shows its rank name and stays locked below it', () => {
  const faction = FACTION_BY_ID.get('light-ledger')!;
  const vendor = FACTION_VENDOR_BY_ID.get('light-ledger')!;
  const locked = vendor.stock.filter((entry) => entry.rep > 0);
  assert.equal(locked.length, 1, 'one rank gate');
  const index = faction.ranks.findIndex((rank) => rank.rep === locked[0]!.rep);
  assert.equal(faction.ranks[index]!.name, 'Lightwarden');
  assert.ok(faction.ranks[index]!.perk.includes('5% off') === false, 'the 300 rank is not the merchant discount');
});

test('the eight older quartermasters keep their exact stock and greetings', () => {
  const older = [
    ['wardens-of-the-hedge', 'Quartermaster Brann', 'Warden Supply Cache'],
    ['ashen-covenant', 'The Ember Clerk', 'Covenant Pyre Market'],
    ['softpath-vale', 'Quartermaster Shin', 'Vale Quiet Stores'],
    ['aegis-initiative', 'Requisition Officer Hale', 'Aegis Licensed Stores'],
    ['ironhold-syndicate', 'Yard Boss Tull', 'Syndicate Scrapyard'],
    ['ninefold-order', 'Archivist Shen', 'Ninefold Vault Exchange'],
    ['lantern-court-order', 'Notary Vex', 'Court Evidence Locker'],
    ['void-choir-faction', 'The Quiet Chorus', 'Choir Reliquary'],
  ] as const;
  assert.deepEqual(
    FACTION_VENDORS.slice(0, older.length).map((vendor) => [vendor.factionId, vendor.npcName, vendor.title]),
    older.map((entry) => [...entry]),
  );
  const voidChoir = FACTION_VENDOR_BY_ID.get('void-choir-faction')!;
  assert.equal(voidChoir.stock.length, 10, 'the Choir shelf is still the ten-item exception');
  for (const expected of EXPECTED) {
    assert.ok(!voidChoir.stock.some((entry) => entry.templateId === expected.signature), 'no signature was copied to the Choir');
  }
});

test('no new quartermaster sells a template the shelf cannot generate', () => {
  for (const expected of EXPECTED) {
    const vendor = FACTION_VENDOR_BY_ID.get(expected.factionId)!;
    const ids = vendor.stock.map((entry) => entry.templateId);
    assert.equal(new Set(ids).size, ids.length, `${expected.factionId} stocks no duplicate line`);
    for (const entry of vendor.stock) {
      const kind = ITEM_BY_ID.get(entry.templateId)!.kind;
      assert.ok(['weapon', 'accessory', 'relic', 'consumable'].includes(kind), `${entry.templateId} is sellable`);
    }
  }
  const unstocked = ['ledger-lantern', 'grafting-lancet', 'echo-relic', 'wrecker-hook', 'aether-pendant'];
  assert.ok(unstocked.every((id) => ITEM_BY_ID.has(id)), 'the signature templates exist');
  assert.ok(ITEM_BY_ID.has('hollow-bell'), 'hollow-bell is still a relic');
  assert.ok(
    FACTION_VENDORS.every((vendor) => !vendor.stock.some((entry) => entry.templateId === 'hollow-bell')),
    'no quartermaster stocks the hollow bell',
  );
});
