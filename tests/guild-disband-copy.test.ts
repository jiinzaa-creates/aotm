import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the guild disband confirmation says expeditions settle first', () => {
  const source = readFileSync('web/src/panels/Guild.tsx', 'utf8');
  assert.match(source, /Any expedition in progress is settled and its rewards paid first/);
});