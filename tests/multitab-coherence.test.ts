import test from 'node:test';
import assert from 'node:assert/strict';
import { onlineCountText } from '../web/src/connection.ts';

test('online count is hidden when the socket is not online', () => {
  assert.equal(onlineCountText('offline', 7), '— online');
  assert.equal(onlineCountText('connecting', 7), '— online');
  assert.equal(onlineCountText('online', 7), '7 online');
});