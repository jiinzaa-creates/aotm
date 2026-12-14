/** Typed-ish HTTP + WebSocket client for the game server. */
import type { ApiErrorBody } from '../../shared/api.ts';
import { apiUrl, remoteServer, socketUrl } from './env.ts';
import { noteServerNow } from './time.ts';

/** A page left waiting on a dead backend should say so, not spin forever. */
const REQUEST_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = 'error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function http<T = unknown>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(apiUrl(path), {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    // Same origin keeps the cookie scoped tightly. A Pages build points at the
    // game server's own origin, which needs `include` for the session cookie to
    // travel; the server must then answer with CORS credentials enabled.
    credentials: remoteServer ? 'include' : 'same-origin',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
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
  onStatus: (status: 'connecting' | 'online' | 'offline') => void;
  onEvent: (event: Record<string, unknown>) => void;
}

export function connectGameSocket(handlers: SocketHandlers): { close: () => void; send: (payload: unknown) => void } {
  let socket: WebSocket | null = null;
  let closed = false;
  let retry = 0;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const connect = () => {
    if (closed) return;
    handlers.onStatus('connecting');
    socket = new WebSocket(socketUrl());

    socket.onopen = () => {
      retry = 0;
      handlers.onStatus('online');
      heartbeat = setInterval(() => {
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping' }));
      }, 25000);
    };

    socket.onmessage = (ev) => {
      try {
        handlers.onEvent(JSON.parse(ev.data) as Record<string, unknown>);
      } catch {
        /* ignore malformed frames */
      }
    };

    socket.onclose = () => {
      if (heartbeat) clearInterval(heartbeat);
      handlers.onStatus('offline');
      if (closed) return;
      retry = Math.min(retry + 1, 6);
      setTimeout(connect, 500 * retry);
    };

    socket.onerror = () => socket?.close();
  };

  connect();

  return {
    close: () => {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      socket?.close();
    },
    send: (payload: unknown) => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
    },
  };
}

export function formatGold(n: number): string {
  return n.toLocaleString('en-US');
}

export function timeAgo(ms: number): string {
  const diff = Math.max(0, Date.now() - ms);
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}
