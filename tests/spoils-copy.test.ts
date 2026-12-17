import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the spoils panel states the roll rules', () => {
  const source = readFileSync('web/src/panels/Party.tsx', 'utf8');
  assert.match(source, /Need beats greed, and a greed beats silence/);
  assert.match(source, /rolls 1 to 100 on the server/);
  assert.match(source, /ties re-roll until the values are distinct/);
  assert.match(source, /the highest value/);
});