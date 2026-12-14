import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeLike } from '../server/game/playersearch.ts';

test('escapeLike prefixes each LIKE special with one backslash', () => {
  assert.equal(escapeLike('%'), '\\%');
  assert.equal(escapeLike('_'), '\\_');
  assert.equal(escapeLike('\\'), '\\\\');
  assert.equal(escapeLike('a%b_c\\d'), 'a\\%b\\_c\\\\d');
  assert.equal(escapeLike('abc'), 'abc');
  assert.equal(escapeLike('plain text 123'), 'plain text 123');
});