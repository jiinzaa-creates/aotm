import test from 'node:test';
import assert from 'node:assert/strict';
import { validateContent } from '../server/content/index.ts';
import { GOALS } from '../server/content/goals.ts';
import { PASS_TIERS } from '../server/content/pass.ts';

test('endgame content validates and tracks exist', () => {
  assert.deepEqual(validateContent(), []);
  assert.ok(GOALS.length >= 1, 'ambition goals exist');
  assert.ok(PASS_TIERS.length >= 1, 'pass tiers exist');
});