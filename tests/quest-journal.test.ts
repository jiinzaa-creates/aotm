import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('objective progress renders server done/count', () => {
  const source = readFileSync(resolve(ROOT, 'web/src/screens/GameShell.tsx'), 'utf8');
  assert.match(source, /right=\{`\$\{objective\.done\}\/\$\{objective\.count\}`\}/);
});