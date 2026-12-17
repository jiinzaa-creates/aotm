import test from 'node:test';
import assert from 'node:assert/strict';
import { spanText } from '../web/src/time.ts';

test('spanText returns null once the target instant has arrived', () => {
  const now = 1_000_000;
  assert.equal(spanText(now, now), null);
  assert.equal(spanText(now - 1, now), null);
  assert.equal(spanText(now + 60_000, now), '1m');
});