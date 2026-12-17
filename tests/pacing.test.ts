import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('daily copy states claimed rewards stay yours', () => {
  const source = readFileSync(resolve(ROOT, 'web/src/panels/Daily.tsx'), 'utf8');
  assert.match(source, /rewards already claimed stay yours/);
});