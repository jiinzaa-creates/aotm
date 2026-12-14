/**
 * When the doorway flickers.
 *
 * The promises under test:
 *   - a reconnect waits longer each time, up to a ceiling, with jitter, and a
 *     hidden page arms no timer at all;
 *   - one timer, never two, and a successful open clears the count;
 *   - the banner is silent on a first load, says the truth while the socket is
 *     down, and hides only when the socket is back;
 *   - a reconnect reads state once and says "Reconnected." once, never on the
 *     first connect, never twice for one open, and never when the read failed;
 *   - only reads are repeated, and never more than three times.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  READ_ATTEMPTS,
  RECONNECT_BASE_MS,
  RECONNECT_CEILING_MS,
  RetryLoop,
  backoffDelay,
  connectionBanner,
  connectionChip,
  createReconnectGate,
  onlineCountText,
  retryRead,
} from '../web/src/connection.ts';

/** A timer table the test drives by hand, so nothing waits in real time. */
function fakeTimers() {
  const armed = new Map<number, { fn: () => void; ms: number }>();
  let seq = 1;
  return {
    armed,
    setTimer: (fn: () => void, ms: number) => {
      const id = seq++;
      armed.set(id, { fn, ms });
      return id;
    },
    clearTimer: (id: unknown) => {
      armed.delete(id as number);
    },
    fireAll: () => {
      const pending = [...armed.values()];
      armed.clear();
      for (const entry of pending) entry.fn();
      return pending.map((entry) => entry.ms);
    },
  };
}

test('a reconnect waits longer each time, up to the ceiling', () => {
  const fixed = () => 0.5; // the middle of the jitter spread
  const waits = [1, 2, 3, 4, 5, 6, 7, 8].map((attempt) => backoffDelay(attempt, fixed));
  assert.deepEqual(waits.slice(0, 5), [500, 1000, 2000, 4000, 8000]);
  assert.equal(waits[5], 16_000, 'the sixth wait doubles again');
  assert.equal(waits[6], RECONNECT_CEILING_MS, 'the seventh reaches the ceiling');
  assert.equal(waits[7], RECONNECT_CEILING_MS, 'and never passes it');
});

test('the wait is spread by up to a quarter either way', () => {
  for (const attempt of [1, 3, 6, 9]) {
    const base = Math.min(RECONNECT_BASE_MS * 2 ** (attempt - 1), RECONNECT_CEILING_MS);
    const low = backoffDelay(attempt, () => 0);
    const high = backoffDelay(attempt, () => 1);
    assert.ok(low >= base * 0.75 - 1, `attempt ${attempt} low ${low} stays near ${base}`);
    assert.ok(high <= base * 1.25 + 1, `attempt ${attempt} high ${high} stays near ${base}`);
    assert.ok(high > low, 'the spread is real');
  }
});

test('one pending reconnect timer, never two', () => {
  const timers = fakeTimers();
  let opens = 0;
  const loop = new RetryLoop({ open: () => opens++, setTimer: timers.setTimer, clearTimer: timers.clearTimer, random: () => 0.5 });
  loop.failed();
  loop.failed();
  loop.failed();
  assert.equal(timers.armed.size, 1, 'a second drop replaces the timer, it does not add one');
  assert.equal(loop.attempts, 3, 'but the wait still knows how many drops happened');
  timers.fireAll();
  assert.equal(opens, 1);
  assert.equal(loop.pending, false);
  loop.succeeded();
  assert.equal(loop.attempts, 0, 'an open resets the wait to the base');
});

test('a hidden page arms nothing and wakes at once when shown', () => {
  const timers = fakeTimers();
  let hidden = true;
  let opens = 0;
  const loop = new RetryLoop({
    open: () => opens++,
    isPaused: () => hidden,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    random: () => 0.5,
  });
  assert.equal(loop.failed(), null);
  assert.equal(timers.armed.size, 0, 'no timer while hidden');
  loop.wake();
  assert.equal(opens, 0, 'waking a hidden page does nothing');
  hidden = false;
  loop.wake();
  assert.equal(opens, 1, 'becoming visible retries immediately');
});

test('the strip is silent on first load and honest afterwards', () => {
  assert.equal(connectionBanner('connecting', { everOnline: false }), null, 'first load shows nothing');
  assert.equal(connectionBanner('online', { everOnline: false }), null);
  assert.equal(connectionBanner('online', { everOnline: true }), null, 'a live socket says nothing');
  assert.equal(
    connectionBanner('offline', { everOnline: true }),
    'Connection lost — your progress is saved on the server. Reconnecting…',
  );
  assert.match(connectionBanner('connecting', { everOnline: true }) ?? '', /^Reconnecting/);
  assert.match(connectionBanner('offline', { everOnline: false }) ?? '', /^Cannot reach the server/);
  assert.match(connectionBanner('online', { everOnline: true, stalled: true }) ?? '', /did not load/);
});

test('the online count and chat chip stop claiming a live number', () => {
  assert.equal(onlineCountText('online', 12), '12 online');
  assert.equal(onlineCountText('offline', 12), '— online');
  assert.equal(onlineCountText('connecting', 12), '— online');
  assert.equal(connectionChip('online', 12), '12 online');
  assert.equal(connectionChip('offline', 12), 'offline');
  assert.equal(connectionChip('connecting', 12), 'connecting');
});

test('a reconnect reads and announces once; a first connect does neither', async () => {
  const calls: string[] = [];
  let reads = 0;
  const gate = createReconnectGate({
    read: async () => {
      reads += 1;
    },
    announce: () => calls.push('reconnected'),
  });
  gate.status('connecting');
  gate.status('online');
  assert.equal(reads, 0, 'the first connect has nothing to catch up on');
  assert.deepEqual(calls, []);

  gate.status('offline');
  gate.status('connecting');
  gate.status('online');
  gate.status('online');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(reads, 1, 'one state read per reconnect');
  assert.deepEqual(calls, ['reconnected'], 'one quiet line, not one per status event');
});

test('a reconnect whose read fails says nothing and admits it', async () => {
  const calls: string[] = [];
  const gate = createReconnectGate({
    read: async () => {
      throw new Error('no answer');
    },
    announce: () => calls.push('reconnected'),
    onUnconfirmed: () => calls.push('unconfirmed'),
  });
  gate.status('online');
  gate.status('offline');
  gate.status('online');
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(calls, ['unconfirmed'], 'no "reconnected" without a state read');
});

test('a read is retried at most three times', async () => {
  const waits: number[] = [];
  let attempts = 0;
  await assert.rejects(
    retryRead(
      async () => {
        attempts += 1;
        throw new Error('down');
      },
      { wait: async (ms) => void waits.push(ms) },
    ),
  );
  assert.equal(attempts, READ_ATTEMPTS);
  assert.equal(attempts, 3);
  assert.equal(waits.length, 2, 'two waits between three attempts');
});

test('a read that succeeds on a later attempt returns its answer', async () => {
  let attempts = 0;
  const value = await retryRead(
    async () => {
      attempts += 1;
      if (attempts < 3) throw new Error('down');
      return 'state';
    },
    { wait: async () => {} },
  );
  assert.equal(value, 'state');
  assert.equal(attempts, 3);
});

test('a refusal that must be shown is not repeated', async () => {
  let attempts = 0;
  await assert.rejects(
    retryRead(
      async () => {
        attempts += 1;
        throw new Error('401');
      },
      { wait: async () => {}, shouldRetry: () => false },
    ),
  );
  assert.equal(attempts, 1);
});
