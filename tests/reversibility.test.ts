import test from 'node:test';
import assert from 'node:assert/strict';
import { undoSell, buyBack } from '../server/game/inventory.ts';

test('undoSell is the buyBack path', () => {
  assert.equal(undoSell, buyBack);
});