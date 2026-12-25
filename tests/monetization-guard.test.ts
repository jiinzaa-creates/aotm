import test from 'node:test';
import assert from 'node:assert/strict';
import { COSMETICS } from '../server/content/cosmetics.ts';
import { CUSTOM_FIELD_DEFS } from '../server/content/customization.ts';
import { PASS_TIERS } from '../server/content/pass.ts';

const COSMETIC_KEYS = new Set([
  'id',
  'name',
  'slot',
  'source',
  'season',
  'rarity',
  'price',
  'desc',
  'colors',
  'shardPrice',
]);

const CUSTOM_OPTION_KEYS = new Set(['id', 'label', 'art', 'tint', 'blend', 'opacity']);

const PASS_TIER_KEYS = new Set([
  'tier',
  'points',
  'cosmeticId',
  'itemId',
  'attributePoints',
  'title',
  'shards',
]);

test('cosmetics carry appearance data only', () => {
  for (const cosmetic of COSMETICS) {
    for (const key of Object.keys(cosmetic)) {
      assert.ok(COSMETIC_KEYS.has(key), `${cosmetic.id} carries an unexpected field: ${key}`);
    }
    assert.equal(typeof cosmetic.price, 'number', `${cosmetic.id} price is not a number`);
  }
});

test('customization options carry appearance data only', () => {
  for (const field of CUSTOM_FIELD_DEFS) {
    for (const option of field.options) {
      for (const key of Object.keys(option)) {
        assert.ok(
          CUSTOM_OPTION_KEYS.has(key),
          `${field.id}/${option.id} carries an unexpected field: ${key}`,
        );
      }
    }
  }
});

test('pass tiers carry only the existing reward kinds', () => {
  for (const tier of PASS_TIERS) {
    for (const key of Object.keys(tier)) {
      assert.ok(PASS_TIER_KEYS.has(key), `pass tier ${tier.tier} carries an unexpected field: ${key}`);
    }
  }
});