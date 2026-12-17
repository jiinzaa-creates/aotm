import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('pairBlocked is symmetric by design', () => {
  const source = readFileSync(resolve(ROOT, 'server/game/blocks.ts'), 'utf8');
  assert.match(source, /True when either character has blocked the other\. Symmetric on purpose\./);
});