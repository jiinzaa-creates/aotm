import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('settings copy states preferences are saved in this browser', () => {
  const source = readFileSync(resolve(ROOT, 'web/src/panels/Settings.tsx'), 'utf8');
  assert.match(source, /saved in this browser/);
});