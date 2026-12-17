import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('timeout copy tells the player the action may have already happened', () => {
  const source = readFileSync(resolve(ROOT, 'web/src/useGame.ts'), 'utf8');
  assert.match(source, /may already have happened/);
  assert.match(source, /Check before trying again/);
});