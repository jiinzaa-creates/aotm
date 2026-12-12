/**
 * Every item that can be worn or held carries its own avatar art, per Batch 22.
 *
 * The data is complete in this batch even where the PNG is not drawn yet: a
 * missing file is allowed and the card drops that layer, but a missing
 * appearance field, a layer the compositor cannot draw, or a path that leaves
 * `web/public/art/avatar/` is a boot error.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHIP_SLOTS, ITEM_TEMPLATES, itemAppearanceErrors, type ItemTemplate } from '../server/content/items.ts';
import { validateContent } from '../server/content/index.ts';

const EQUIPPABLE = ITEM_TEMPLATES.filter((item) => item.slot !== 'none');
const CHIPS = EQUIPPABLE.filter((item) => (CHIP_SLOTS as readonly string[]).includes(item.slot));
const BODY = EQUIPPABLE.filter((item) => !(CHIP_SLOTS as readonly string[]).includes(item.slot));

test('the appearance data passes every boot check', () => {
  assert.deepEqual(itemAppearanceErrors(), []);
  const failures = validateContent().filter((error) => /appearance|avatar art|draws on layer|chip/.test(error));
  assert.deepEqual(failures, [], 'validateContent() reports no item art problem');
});

test('the catalog is 70 items, 57 of them equippable', () => {
  assert.equal(ITEM_TEMPLATES.length, 70);
  assert.equal(EQUIPPABLE.length, 57);
  const perSlot = (slot: string): number => EQUIPPABLE.filter((item) => item.slot === slot).length;
  assert.deepEqual(
    {
      weapon: perSlot('weapon'),
      chest: perSlot('chest'),
      head: perSlot('head'),
      legs: perSlot('legs'),
      hands: perSlot('hands'),
      feet: perSlot('feet'),
      ring: perSlot('ring'),
      amulet: perSlot('amulet'),
      relic: perSlot('relic'),
    },
    { weapon: 18, chest: 6, head: 5, legs: 5, hands: 5, feet: 5, ring: 3, amulet: 3, relic: 7 },
  );
});

test('every equippable item has its own appearance field', () => {
  for (const item of EQUIPPABLE) {
    assert.ok(item.appearance, `${item.id} has no appearance`);
  }
});

test('a ring, amulet or relic shows as a chip, never as a body layer', () => {
  assert.equal(CHIPS.length, 13, 'ring 3, amulet 3, relic 7');
  for (const item of CHIPS) {
    assert.equal(item.appearance!.layer, 'chip', `${item.id} must be a chip`);
    assert.ok(item.appearance!.art.startsWith('equipment/chip-'), `${item.id} needs a chip file`);
  }
});

test('worn gear draws on the layer of its own slot', () => {
  assert.equal(BODY.length, 44, 'weapon, chest, head, legs, hands and feet: 44 items');
  for (const item of BODY) {
    assert.equal(item.appearance!.layer, item.slot, `${item.id} draws on the wrong layer`);
    assert.ok(item.appearance!.art.startsWith(`equipment/${item.slot}-`), `${item.id} needs a ${item.slot}- file`);
  }
});

test('every art path stays inside the avatar tree with a unique file', () => {
  const paths = new Set<string>();
  for (const item of EQUIPPABLE) {
    const art = item.appearance!.art;
    assert.match(art, /^[a-z0-9-]+\/[a-z0-9-]+\.png$/, `${item.id} has a path outside the tree: ${art}`);
    assert.ok(art.startsWith('equipment/'), `${item.id} art must sit under equipment/: ${art}`);
    assert.ok(!art.includes('..'), `${item.id} art must not climb out: ${art}`);
    assert.ok(!art.startsWith('/'), `${item.id} art must be relative: ${art}`);
    assert.ok(!paths.has(art), `${item.id} reuses the file ${art}`);
    paths.add(art);
  }
  assert.equal(paths.size, EQUIPPABLE.length);
});

test('a consumable, material or manual is never worn and has no appearance', () => {
  const never = ITEM_TEMPLATES.filter((item) => item.slot === 'none');
  assert.equal(never.length, 13);
  for (const item of never) {
    assert.equal(item.appearance, undefined, `${item.id} is not worn and must not claim a layer`);
  }
});

test('the four Season 1 pass items show on the character', () => {
  const expected: [string, string, string][] = [
    ['ember-archive-blade', 'weapon', 'equipment/weapon-ember-archive-blade.png'],
    ['cinder-fox-mantle', 'chest', 'equipment/chest-cinder-fox-mantle.png'],
    ['solar-eclipse-signet', 'ring', 'equipment/chip-solar-eclipse-signet.png'],
    ['archivists-oath', 'relic', 'equipment/chip-archivists-oath.png'],
  ];
  for (const [id, slot, art] of expected) {
    const item = ITEM_TEMPLATES.find((entry) => entry.id === id)!;
    assert.ok(item, `${id} exists`);
    assert.equal(item.slot, slot);
    assert.deepEqual(item.appearance, { art, layer: slot === 'ring' || slot === 'relic' ? 'chip' : slot });
  }
});

test('the validators refuse a missing field, a chip on a body slot and art outside the tree', () => {
  const probe = (patch: Partial<ItemTemplate>): string[] => {
    ITEM_TEMPLATES.push({
      id: 'probe-item',
      name: 'Probe',
      slot: 'chest',
      kind: 'armor',
      tier: 1,
      power: 0,
      defense: 0,
      icon: 'chest',
      minLevel: 1,
      desc: 'A test item that never reaches the catalog.',
      appearance: { art: 'equipment/chest-probe-item.png', layer: 'chest' },
      ...patch,
    });
    try {
      return itemAppearanceErrors();
    } finally {
      ITEM_TEMPLATES.pop();
    }
  };

  assert.ok(probe({ appearance: undefined }).some((error) => error.includes('no appearance art')));
  assert.ok(probe({ appearance: { art: 'equipment/chest-probe.png', layer: 'chip' } }).length > 0);
  assert.ok(
    probe({ appearance: { art: '../secrets/probe.png', layer: 'chest' } }).some((error) =>
      error.includes('outside the avatar tree'),
    ),
  );
  assert.ok(
    probe({ slot: 'none', kind: 'material', appearance: { art: 'equipment/chest-probe.png', layer: 'chest' } }).some(
      (error) => error.includes('never worn'),
    ),
  );
  assert.deepEqual(itemAppearanceErrors(), [], 'the catalog is clean again after each probe');
});
