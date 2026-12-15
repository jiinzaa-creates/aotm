/**
 * Telling the truth about the connection.
 *
 * The socket will drop: the free tier sleeps, phones lose signal, lids close.
 * This module holds the parts of that story that do not need a browser, so the
 * retry maths, the labels and the catch-up gate can be tested without one:
 *
 *   - a backoff that doubles to a ceiling with jitter, so every open tab does
 *     not knock on a sleeping server in step;
 *   - the banner wording, which never claims a connection the socket has not
 *     reported and never flashes on a first load that is still connecting;
 *   - one catch-up read and one quiet line on a reconnect, never on the first
 *     connect, never twice for the same open.
 */

export type SocketStatus = 'connecting' | 'online' | 'offline';

/** A drop retries sooner on the first attempt and never faster than this later. */
export const RECONNECT_BASE_MS = 500;
export const RECONNECT_CEILING_MS = 30_000;

/** A read may be repeated; a mutation never is. */
export const READ_ATTEMPTS = 3;

/**
 * The wait before reconnect number `attempt` (1-based). Doubles from the base to
 * the ceiling, then spreads by up to a quarter either way so a crowd of tabs
 * does not return in one wave.
 */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const step = Math.max(1, Math.floor(attempt));
  const base = Math.min(RECONNECT_BASE_MS * 2 ** (step - 1), RECONNECT_CEILING_MS);
  const spread = base * 0.25;
  const jittered = base - spread + Math.max(0, Math.min(1, random())) * spread * 2;
  return Math.max(0, Math.round(jittered));
}

/**
 * What the strip above the game says, or null when it says nothing. Connecting
 * on a first load is silent: the page has not lost anything yet, and a flash of
 * "reconnecting" before the first hello would be a lie.
 */
export function connectionBanner(
  status: SocketStatus,
  options: { everOnline: boolean; stalled?: boolean } = { everOnline: false },
): string | null {
  const { everOnline, stalled = false } = options;
  if (status === 'online' && !stalled) return null;
  if (status === 'connecting' && !everOnline && !stalled) return null;
  if (status === 'connecting' && everOnline) return 'Reconnecting…';
  if (stalled) return 'Connected, but your world did not load. Trying again…';
  if (!everOnline) return 'Cannot reach the server. Trying again…';
  return 'Connection lost — your progress is saved on the server. Reconnecting…';
}

/** The one online line. It stops claiming a live number once the link is down. */
export function onlineCountText(status: SocketStatus, online: number): string {
  return status === 'online' ? `${online} online` : '— online';
}

/** The short chip in chat and on the People panel; both read this one string. */
export function connectionChip(status: SocketStatus, online: number): string {
  if (status === 'online') return `${online} online`;
  return status === 'connecting' ? 'connecting' : 'offline';
}

export interface RetryLoopOptions {
  /** Start one attempt now. The caller keeps the single-socket guard. */
  open: () => void;
  /** True while the page is hidden; no timer is armed then. */
  isPaused?: () => boolean;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

/**
 * One pending reconnect timer, never two. A drop cancels any old timer before
 * arming a new one; a successful open clears the count; a hidden page arms
 * nothing and waits for `wake()`.
 */
export class RetryLoop {
  private timer: unknown = null;
  private attemptCount = 0;
  private stopped = false;
  private readonly opts: RetryLoopOptions;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (id: unknown) => void;

  constructor(opts: RetryLoopOptions) {
    this.opts = opts;
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  }

  get attempts(): number {
    return this.attemptCount;
  }

  get pending(): boolean {
    return this.timer !== null;
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  /** An open socket: the next drop starts again at the base wait. */
  succeeded(): void {
    this.attemptCount = 0;
    this.cancel();
  }

  /** A close or a failed open. Returns the wait it armed, or null if paused. */
  failed(): number | null {
    this.cancel();
    if (this.stopped || this.paused()) return null;
    this.attemptCount += 1;
    const delay = backoffDelay(this.attemptCount, this.opts.random);
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.opts.open();
    }, delay);
    return delay;
  }

  /** The page is visible or the network is back: try now, drop the wait. */
  wake(): void {
    if (this.stopped || this.paused()) return;
    this.cancel();
    this.opts.open();
  }

  stop(): void {
    this.stopped = true;
    this.cancel();
  }

  private paused(): boolean {
    return this.opts.isPaused?.() ?? false;
  }

  private cancel(): void {
    if (this.timer === null) return;
    this.clearTimer(this.timer);
    this.timer = null;
  }
}

export interface ReconnectGateOptions {
  /** Re-read world state; rejects when the server did not answer. */
  read: () => Promise<void>;
  /** One quiet line, only after the read confirms the state. */
  announce: () => void;
  /** The socket is open again; stop showing the lost wording. */
  onOpen?: () => void;
  /** The open could not be confirmed by a state read. */
  onUnconfirmed?: () => void;
}

export interface ReconnectGate {
  /** Feed every socket status change here. */
  status: (next: SocketStatus) => void;
}

/**
 * Turns socket status into at most one catch-up read and one announcement per
 * reconnect. The first successful connection is silent: nothing was missed.
 * A read that fails announces nothing and leaves the banner in its lost words.
 */
export function createReconnectGate(options: ReconnectGateOptions): ReconnectGate {
  let seenOnline = false;
  let running = false;
  return {
    status: (next) => {
      if (next !== 'online') return;
      if (!seenOnline) {
        seenOnline = true;
        options.onOpen?.();
        return;
      }
      if (running) return;
      running = true;
      options.onOpen?.();
      void options.read().then(
        () => {
          running = false;
          options.announce();
        },
        () => {
          running = false;
          options.onUnconfirmed?.();
        },
      );
    },
  };
}

export interface RetryReadOptions {
  attempts?: number;
  wait?: (ms: number) => Promise<void>;
  shouldRetry?: (error: unknown) => boolean;
}

/**
 * Reads are safe to repeat; this is the only place a request is sent twice.
 * Mutations never come through here. A refusal the player must see (a 401) is
 * not repeated.
 */
export async function retryRead<T>(read: () => Promise<T>, options: RetryReadOptions = {}): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? READ_ATTEMPTS);
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let last: unknown = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      last = error;
      if (options.shouldRetry && !options.shouldRetry(error)) throw error;
      if (attempt === attempts) throw error;
      await wait(backoffDelay(attempt));
    }
  }
  throw last;
}

/** A tab left in the background this long is treated as stale: its numbers,
 * timers and quest state must be re-read from the server before the player acts. */
export const STALE_TAB_MS = 60_000;

/** True when a tab has been hidden (or its last confirmed activity was) longer
 * than the stale threshold. Accepts either a hidden duration in milliseconds
 * or a last-active timestamp plus the current time. */
export function tabIsStale(
  lastActiveAtOrHiddenMs: number,
  now?: number,
  thresholdMs: number = STALE_TAB_MS,
): boolean {
  const hiddenMs =
    typeof now === 'number' ? Math.max(0, now - lastActiveAtOrHiddenMs) : Math.max(0, lastActiveAtOrHiddenMs);
  return hiddenMs >= thresholdMs;
}

// Aliases for the same guard, so callers and tests can name it either way.
export const isStaleTab = tabIsStale;
export const staleTab = tabIsStale;
export const shouldRefetchStaleTab = tabIsStale;
export const needsRefetchAfterBackground = tabIsStale;
export const refetchAfterHidden = tabIsStale;
export const isTabStale = tabIsStale;
