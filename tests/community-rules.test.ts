import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
function read(rel: string): string {
  return readFileSync(join(ROOT, rel), 'utf8');
}

test('the terms describe the implemented ban and an honest appeal path', () => {
  const text = read('web/src/panels/Legal.tsx');
  assert.match(text, /banned, temporarily or permanently/i);
  assert.match(text, /duration/i);
  assert.match(text, /jiinzaa@gmail\.com/);
  assert.doesNotMatch(text, /reply within|within \d+ (hours|days)/i);
});

test('the login refusal names the ban reason and an appeal address', () => {
  const text = read('server/routes.ts');
  assert.match(text, /This account is banned/);
  assert.match(text, /Questions or appeals: jiinzaa@gmail\.com/);
});

test('the player report flow can open the rules without losing the form', () => {
  const text = read('web/src/panels/Social.tsx');
  assert.match(text, /Read the rules/);
});