import test from 'node:test';
import assert from 'node:assert/strict';
import { ENEMIES } from '../server/content/enemies.ts';

test('previously orphaned set pieces now have a drop source', () => {
  const drops = ENEMIES.flatMap((enemy) => enemy.loot.map((entry) => entry.templateId));
  assert.ok(drops.includes('spirit-weave-sandals'), 'spirit-weave-sandals must drop somewhere');
  assert.ok(drops.includes('void-treads'), 'void-treads must drop somewhere');
});