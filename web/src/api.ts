/** Typed-ish HTTP + WebSocket client for the game server. */
import type { ApiErrorBody } from '../../shared/api.ts';
import { apiUrl, remoteServer, socketUrl } from './env.ts';
import { RetryLoop, type SocketStatus } from './connection.ts';
import { noteServerNow, clockNow } from './time.ts';

/** A page left waiting on a dead backend should say so, not spin forever.
 * Render free tiers can take up to a minute to wake, so this must outlast a
 * realistic cold start rather than aborting a request that was still on its way. */
export const REQUEST_TIMEOUT_MS = 60_000;

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = 'error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * The wire failed, not the server's answer. Two kinds, because the player's next
 * step differs: a timeout may already have applied, an unreachable server did
 * not answer at all.
 */
export class ConnectionError extends Error {
  kind: 'timeout' | 'unreachable';
  constructor(kind: 'timeout' | 'unreachable', message: string) {
    super(message);
    this.name = 'ConnectionError';
    this.kind = kind;
  }
}

function wireFailure(error: unknown): ConnectionError {
  const name = typeof error === 'object' && error !== null ? String((error as { name?: unknown }).name ?? '') : '';
  if (name === 'TimeoutError' || name === 'AbortError') {
    return new ConnectionError('timeout', 'The server took too long to answer.');
  }
  return new ConnectionError('unreachable', 'Could not reach the server.');
}

export async function http<T = unknown>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiUrl(path), {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      // Same origin keeps the cookie scoped tightly. A Pages build points at the
      // game server's own origin, which needs `include` for the session cookie to
      // travel; the server must then answer with CORS credentials enabled.
      credentials: remoteServer ? 'include' : 'same-origin',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    throw wireFailure(error);
  }
  const text = await res.text();
  // A static host answers an unknown path with its HTML fallback, not with JSON.
  // Parsing that would throw a syntax error and hide the status from the player.
  let data: ApiErrorBody | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as ApiErrorBody;
    } catch {
      data = null;
    }
  }
  // Every reply may carry the server's clock; the shared offset follows it.
  noteServerNow(data);
  if (!res.ok) {
    const message = data?.error?.message ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, message, data?.error?.code ?? 'error');
  }
  return data as T;
}

export interface SocketHandlers {
  onStatus: (status: SocketStatus) => void;
  onEvent: (event: Record<string, unknown>) => void;
}

export interface GameSocket {
  close: () => void;
  /** True only when the frame left the browser on an open socket. */
  send: (payload: unknown) => boolean;
}

/**
 * One socket at a time, one pending reconnect at a time. A sleeping free-tier
 * server is left alone: the wait doubles to 30s with jitter, stops entirely in a
 * hidden tab, and returns at once when the tab is shown or the network is back.
 */
export function connectGameSocket(handlers: SocketHandlers): GameSocket {
  let socket: WebSocket | null = null;
  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const clearHeartbeat = () => {
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
  };

  const loop = new RetryLoop({
    open: () => connect(),
    isPaused: () => typeof document !== 'undefined' && document.hidden,
  });

  function connect() {
    if (closed) return;
    // A second socket would double every event and every reconnect.
    if (socket && (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)) return;
    handlers.onStatus('connecting');
    const next = new WebSocket(socketUrl());
    socket = next;

    next.onopen = () => {
      if (closed || socket !== next) {
        next.close();
        return;
      }
      clearHeartbeat();
      loop.succeeded();
      handlers.onStatus('online');
      heartbeat = setInterval(() => {
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping' }));
      }, 25000);
    };

    next.onmessage = (ev) => {
      try {
        handlers.onEvent(JSON.parse(ev.data) as Record<string, unknown>);
      } catch {
        /* ignore malformed frames */
      }
    };

    next.onclose = () => {
      if (socket === next) {
        clearHeartbeat();
        socket = null;
        handlers.onStatus('offline');
      }
      if (closed) return;
      loop.failed();
    };

    next.onerror = () => next.close();
  }

  const wake = () => loop.wake();
  const onVisible = () => {
    if (!document.hidden) loop.wake();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', onVisible);
  }

  connect();

  return {
    close: () => {
      closed = true;
      loop.stop();
      clearHeartbeat();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', wake);
        document.removeEventListener('visibilitychange', onVisible);
      }
      const current = socket;
      socket = null;
      current?.close();
    },
    send: (payload: unknown) => {
      if (!socket || socket.readyState !== WebSocket.OPEN) return false;
      try {
        socket.send(JSON.stringify(payload));
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function formatGold(n: number): string {
  return n.toLocaleString('en-US');
}

export function timeAgo(ms: number): string {
  const diff = Math.max(0, clockNow() - ms);
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}
