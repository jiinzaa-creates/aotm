import test from 'node:test';
import assert from 'node:assert/strict';
import { validateContent } from '../server/content/index.ts';
import { companionContentErrors } from '../server/content/companions.ts';
import { HOUSE_TYPES, FURNITURE } from '../server/content/housing.ts';

test('housing and companion content validates', () => {
  assert.deepEqual(validateContent(), []);
  assert.deepEqual(companionContentErrors(), []);
  assert.ok(HOUSE_TYPES.length >= 1, 'at least one house type exists');
  assert.ok(FURNITURE.length >= 1, 'at least one furniture piece exists');
});