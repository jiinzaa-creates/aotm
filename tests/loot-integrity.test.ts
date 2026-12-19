import test from 'node:test';
import assert from 'node:assert/strict';
import { generateItem, rollRarity } from '../server/game/loot.ts';
import { RARITIES } from '../server/content/items.ts';

const rank = (rarity: string): number => RARITIES.findIndex((entry) => entry.id === rarity);

test('a high-luck roll never lowers a rarity that already rolled higher', () => {
  for (let index = 0; index < 200; index += 1) {
    const item = generateItem('scrap-sword', 'rare', 100);
    assert.ok(rank(item.rarity) >= rank('rare'), `rolled ${item.rarity} below rare`);
  }
});

test('rollRarity always returns a known rarity tier', () => {
  for (let index = 0; index < 100; index += 1) {
    const rarity = rollRarity(0.5, 0.25);
    assert.ok(RARITIES.some((entry) => entry.id === rarity), `unknown rarity ${rarity}`);
  }
});