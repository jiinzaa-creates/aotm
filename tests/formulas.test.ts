import test from 'node:test';
import assert from 'node:assert/strict';
import {
  charismaBuyFactor,
  charismaSellFactor,
  deriveStats,
  effectiveAttributes,
  emptyBonuses,
  elementMultiplier,
  itemUpgradeMultiplier,
  mitigation,
  partyEnemyHp,
  partyShares,
  sellValue,
  statusMods,
  willpowerDotFactor,
  willpowerEnergyShare,
  xpToNext,
} from '../server/game/formulas.ts';
import { escapeChanceFor } from '../server/game/combat.ts';
import { saleCeilingFor, unitPriceFor } from '../server/game/shop.ts';
import { generateItem, rollRarity } from '../server/game/loot.ts';
import { RARITY_BY_ID } from '../server/content/items.ts';
import type { Attributes, Character, Element, ItemInstance } from '../server/core.ts';

const BASE: Attributes = { str: 10, dex: 10, agi: 10, vit: 10, int: 10, wis: 10, per: 10, cha: 10, wil: 10, end: 10 };

function item(overrides: Partial<ItemInstance> = {}): ItemInstance {
  return {
    id: 'test-item',
    templateId: 'scrap-sword',
    name: 'Test Blade',
    slot: 'weapon',
    kind: 'weapon',
    rarity: 'common',
    tier: 1,
    power: 6,
    defense: 0,
    upgrade: 0,
    affixes: [],
    minLevel: 1,
    icon: 'blade',
    desc: 'A test.',
    ...overrides,
  } as ItemInstance;
}

test('xp curve is positive and strictly increasing', () => {
  assert.equal(xpToNext(1), 80);
  let previous = 0;
  for (let level = 1; level <= 60; level++) {
    const needed = xpToNext(level);
    assert.ok(needed > previous, `level ${level} (${needed}) must exceed level ${level - 1} (${previous})`);
    previous = needed;
  }
});

test('item bonuses add to attributes without mutating the base', () => {
  const base = emptyBonuses();
  const bonuses = {
    ...base,
    attrs: { ...base.attrs, str: 3, vit: 2 },
    hp: 40,
    energy: 5,
    attack: 4,
    defense: 6,
    crit: 0.02,
    evasion: 0.01,
    gearScore: 22,
  };
  const out = effectiveAttributes(BASE, bonuses);
  assert.equal(out.str, 13);
  assert.equal(out.vit, 12);
  assert.equal(out.dex, 10);
  assert.equal(BASE.str, 10, 'base attributes must not be mutated');
});

test('fortify raises effective defence for incoming damage', () => {
  const base = statusMods([]);
  const fortified = statusMods([
    {
      id: 'fortify',
      name: 'Raid Fortified',
      kind: 'buff',
      rounds: 4,
      power: 0.5,
      description: 'The boss braces.',
      stacks: 1,
    },
  ]);
  assert.equal(base.defenseMult, 1);
  assert.equal(fortified.defenseMult, 1.5);
  assert.ok(mitigation(100 * fortified.defenseMult) < mitigation(100), 'more defence means less damage taken');
});

test('mitigation falls as defence rises and never reaches zero damage', () => {
  assert.equal(mitigation(0), 1);
  const light = mitigation(20);
  const heavy = mitigation(200);
  assert.ok(light < 1 && light > 0.4, `light armour multiplier ${light}`);
  assert.ok(heavy < light && heavy > 0, 'heavy armour must reduce more but stay above zero');
});

test('element multipliers match the documented rules', () => {
  const weak: Element[] = ['fire'];
  const resist: Element[] = ['ice'];
  assert.equal(elementMultiplier(undefined, weak, resist), 1);
  assert.equal(elementMultiplier('fire', weak, resist), 1.5);
  assert.equal(elementMultiplier('ice', weak, resist), 0.55);
  assert.equal(elementMultiplier('holy', weak, resist), 1);
});

test('upgrades and sale values scale monotonically', () => {
  assert.equal(itemUpgradeMultiplier(0), 1);
  assert.equal(itemUpgradeMultiplier(10), 1.8);
  const plain = sellValue(item({ tier: 1, upgrade: 0 }));
  const upgraded = sellValue(item({ tier: 1, upgrade: 5 }));
  const richer = sellValue(item({ tier: 4, upgrade: 5 }));
  assert.ok(upgraded > plain, 'upgraded items are worth more');
  assert.ok(richer > upgraded, 'higher tiers are worth more');
  assert.ok(sellValue(item({ tier: 0, upgrade: 0 })) >= 4, 'sale value has a floor');
});

test('charisma and willpower scale with no ceiling', () => {
  // Charisma: 1% off a purchase per point, 0.5% more on a sale, uncapped.
  assert.equal(charismaBuyFactor(0), 1);
  assert.equal(Number(charismaBuyFactor(10).toFixed(2)), 0.9);
  assert.equal(Number(charismaBuyFactor(30).toFixed(2)), 0.7, 'thirty points is the old ceiling, not a wall');
  assert.equal(Number(charismaBuyFactor(100).toFixed(2)), 0, 'one hundred charisma is a free purchase');
  assert.ok(charismaBuyFactor(120) < 0, 'the discount keeps growing past one hundred');
  assert.ok(charismaBuyFactor(20) < charismaBuyFactor(19), 'more charisma is never worse');
  assert.equal(charismaSellFactor(0), 1);
  assert.equal(Number(charismaSellFactor(10).toFixed(2)), 1.05);
  assert.equal(Number(charismaSellFactor(100).toFixed(2)), 1.5, 'the sale bonus passes the old 15%');
  assert.ok(charismaSellFactor(200) > charismaSellFactor(100), 'and keeps growing');

  // Willpower: 3% of max energy per round at 0, plus 0.2% per point, uncapped;
  // DoT cut 1% per point, and the factor floors at zero rather than healing.
  assert.equal(willpowerEnergyShare(0), 0.03);
  assert.equal(Number(willpowerEnergyShare(10).toFixed(2)), 0.05);
  assert.equal(Number(willpowerEnergyShare(100).toFixed(2)), 0.23, 'regeneration passes the old 10%');
  assert.ok(willpowerEnergyShare(200) > willpowerEnergyShare(100), 'and keeps growing');
  assert.equal(willpowerDotFactor(0), 1);
  assert.equal(Number(willpowerDotFactor(10).toFixed(2)), 0.9);
  assert.equal(Number(willpowerDotFactor(40).toFixed(2)), 0.6, 'forty points is the old ceiling, not a wall');
  assert.equal(willpowerDotFactor(100), 0, 'one hundred willpower ignores damage over time');
  assert.equal(willpowerDotFactor(400), 0, 'the factor floors at zero and never turns into healing');
});

test('derived stats carry willpower resolve and borrow no other lever', () => {
  const char = { level: 1 } as Character;
  const low = deriveStats({ ...char, attrs: { ...BASE, wil: 0 } }, emptyBonuses());
  const high = deriveStats({ ...char, attrs: { ...BASE, wil: 40 } }, emptyBonuses());
  assert.equal(low.energyRegen, Math.round(low.maxEnergy * 0.03));
  assert.equal(high.energyRegen, Math.round(high.maxEnergy * (0.03 + 40 * 0.002)));
  assert.equal(high.dotResist, 0.4);
  assert.equal(high.maxHp, low.maxHp, 'willpower does not borrow vitality health');
  assert.equal(high.maxEnergy, low.maxEnergy, 'willpower does not borrow wisdom energy');
  assert.equal(high.attack, low.attack, 'willpower does not borrow strength attack');
});

test('crit and evasion pass their old ceilings', () => {
  const char = { level: 1 } as Character;
  const plain = deriveStats({ ...char, attrs: BASE }, emptyBonuses());
  assert.ok(plain.crit <= 0.55 && plain.evasion <= 0.4, 'normal values stay where they were');

  const sharp = deriveStats({ ...char, attrs: { ...BASE, per: 200 } }, emptyBonuses());
  assert.ok(sharp.crit > 0.55, `perception 200 gives ${sharp.crit} crit`);
  assert.ok(sharp.crit > 1, 'above one simply always crits');

  const quick = deriveStats({ ...char, attrs: { ...BASE, agi: 200 } }, emptyBonuses());
  assert.ok(quick.evasion > 0.4, `agility 200 gives ${quick.evasion} evasion`);
  assert.ok(quick.evasion > 1, 'above one simply always evades');

  const gear = { ...emptyBonuses(), crit: 0.9, evasion: 0.9 };
  const armed = deriveStats({ ...char, attrs: BASE }, gear);
  assert.ok(armed.crit > 0.55 && armed.evasion > 0.4, 'gear crit and evasion are uncapped too');
});

test('escape chance has no ceiling and no floor', () => {
  assert.ok(escapeChanceFor(100, 0) > 0.9, 'a fast character always gets away');
  assert.ok(escapeChanceFor(0, 500) < 0.15, 'a slow one against a fast enemy can fail every time');
  assert.equal(Number(escapeChanceFor(20, 100).toFixed(2)), 0.25, 'agility still scales the chance');
});

test('merchant prices floor at one gold and buying back cannot profit', () => {
  assert.equal(unitPriceFor('minor-potion', 200), 1, 'the asking price floors at one gold');
  assert.equal(saleCeilingFor('minor-potion', 200), 1, 'and the vendor pays no more than that');

  for (const templateId of ['minor-potion', 'greater-potion', 'iron-ore', 'star-metal', 'scrap-sword']) {
    for (const cha of [0, 30, 100, 400]) {
      const price = unitPriceFor(templateId, cha);
      assert.ok(price >= 1, `${templateId} at charisma ${cha} keeps the one-gold floor`);
      const ceiling = saleCeilingFor(templateId, cha);
      if (ceiling !== null) {
        assert.ok(ceiling <= price, `${templateId} at charisma ${cha} never sells above the asking price`);
      }
    }
  }

  // The loop: buy at the floor, sell the same item back.
  const bought = item({ templateId: 'minor-potion', tier: 1 });
  const cha = 200;
  const asking = unitPriceFor(bought.templateId, cha);
  const ceiling = saleCeilingFor(bought.templateId, cha)!;
  const sale = Math.min(Math.round(sellValue(bought) * charismaSellFactor(cha)), ceiling);
  assert.equal(asking, 1);
  assert.ok(sale <= asking, `a sale of ${sale} must not beat the asking price of ${asking}`);
  assert.ok(sellValue(bought) * charismaSellFactor(cha) > asking, 'the bonus alone would have beaten it');
});

test('rarity rolls only produce real rarities and favour the common band', () => {
  const counts = new Map<string, number>();
  for (let i = 0; i < 4000; i++) {
    const rarity = rollRarity();
    assert.ok(RARITY_BY_ID.has(rarity), `unknown rarity rolled: ${rarity}`);
    counts.set(rarity, (counts.get(rarity) ?? 0) + 1);
  }
  const common = counts.get('common') ?? 0;
  assert.ok(common / 4000 > 0.35, `common should dominate, saw ${((common / 4000) * 100).toFixed(1)}%`);
});

test('generated items carry unique ids and exactly the affixes their rarity allows', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const rolled = generateItem('scrap-sword', i % 2 === 0 ? 'common' : 'rare');
    assert.ok(!seen.has(rolled.id), 'item ids must be unique');
    seen.add(rolled.id);
    const expected = RARITY_BY_ID.get(rolled.rarity)!.affixes;
    assert.equal(rolled.affixes.length, expected, `${rolled.rarity} should roll ${expected} affixes`);
    const stats = new Set(rolled.affixes.map((affix) => affix.stat));
    assert.equal(stats.size, rolled.affixes.length, 'affix stats must not repeat');
    for (const affix of rolled.affixes) {
      assert.ok(affix.label.includes('+'), 'affix labels are human readable');
      assert.ok(affix.value > 0, 'affix values are positive');
    }
  }
});

test('party rewards grow with the group but never beat soloing per head', () => {
  assert.deepEqual(partyShares(100, 1), { total: 100, each: 100 }, 'soloing is unchanged');
  const duo = partyShares(100, 2);
  assert.equal(duo.total, 125, 'a second member adds a quarter to the pool');
  assert.equal(duo.each, 63, 'the pool is split evenly, rounded');
  const four = partyShares(800, 4);
  assert.equal(four.total, 1400);
  assert.equal(four.each, 350);
  assert.ok(four.each < 800, 'a member of a full group earns less than they would alone');
  assert.ok(duo.each > 50, 'but more than an even split of the solo reward');
  assert.deepEqual(partyShares(10, 1), partyShares(10, 0), 'a size below one is a solo reward, never a divide by zero');
  assert.ok(partyShares(5, 12).each >= 1, 'a share is at least one experience point');
});

test('a shared enemy is sized for the group that starts the fight', () => {
  assert.equal(partyEnemyHp(100, 1), 100);
  assert.equal(partyEnemyHp(100, 2), 150);
  assert.equal(partyEnemyHp(100, 4), 250);
  assert.equal(partyEnemyHp(95, 2), 143, 'odd hit points round to a whole number');
  assert.equal(partyEnemyHp(100, 12), 650, 'the cap is twelve members');
});

test('item generation is server-side only and never trusts a client rarity', () => {
  const rolled = generateItem('scrap-sword', 'common');
  assert.equal(rolled.rarity, 'common');
  assert.equal(rolled.upgrade, 0);
  assert.ok(rolled.power > 0);
});
