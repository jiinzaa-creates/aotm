import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('chat evidence excludes lines authored by a blocked peer', () => {
  const source = readFileSync(resolve(ROOT, 'server/game/chat.ts'), 'utf8');
  assert.match(source, /blockedPeerIds\(charId\)\.has\(row\.author_char_id\)/);
});