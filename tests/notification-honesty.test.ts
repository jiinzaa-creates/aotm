import test from 'node:test';
import assert from 'node:assert/strict';
import { createReconnectGate } from '../web/src/connection.ts';

test('first successful connection does not announce', () => {
  let announced = 0;
  const gate = createReconnectGate({
    read: async () => {},
    announce: () => { announced += 1; },
  });
  gate.status('online');
  assert.equal(announced, 0);
});