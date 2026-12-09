/**
 * Minimal RESP2 Redis client for hub fan-out.
 *
 * Only what the bus needs: AUTH, SELECT, PUBLISH and SUBSCRIBE, over a plain
 * TCP or TLS socket. Two connections (publish and subscribe) are used because
 * RESP2 forbids other commands on a subscribed connection. A dropped socket
 * reconnects with a capped backoff and restores its subscriptions, so a Redis
 * restart does not silently stop live updates.
 */
import { connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { logger } from './logger.ts';

type RedisReply = string | number | null | RedisReply[];

const CRLF = '\r\n';

interface RedisTarget {
  host: string;
  port: number;
  username: string | null;
  password: string | null;
  db: number;
  tls: boolean;
}

export function parseRedisUrl(raw: string): RedisTarget {
  const url = new URL(raw);
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new Error(`Unsupported Redis URL scheme: ${url.protocol}`);
  }
  const dbText = url.pathname.replace(/^\//, '');
  const db = dbText ? Number(dbText) : 0;
  return {
    host: url.hostname || '127.0.0.1',
    port: url.port ? Number(url.port) : 6379,
    username: url.username ? decodeURIComponent(url.username) : null,
    password: url.password ? decodeURIComponent(url.password) : null,
    db: Number.isInteger(db) && db >= 0 ? db : 0,
    tls: url.protocol === 'rediss:',
  };
}

function encodeCommand(args: (string | number)[]): string {
  let out = `*${args.length}${CRLF}`;
  for (const arg of args) {
    const text = String(arg);
    out += `$${Buffer.byteLength(text)}${CRLF}${text}${CRLF}`;
  }
  return out;
}

class RedisError extends Error {}

function parseAt(buffer: Buffer, offset: number): { value: RedisReply; next: number } | null {
  if (offset >= buffer.length) return null;
  const kind = String.fromCharCode(buffer[offset]!);
  const lineEnd = buffer.indexOf(CRLF, offset + 1, 'latin1');
  if (lineEnd < 0) return null;
  const line = buffer.toString('utf8', offset + 1, lineEnd);
  switch (kind) {
    case '+':
      return { value: line, next: lineEnd + 2 };
    case '-':
      throw new RedisError(line);
    case ':':
      return { value: Number(line), next: lineEnd + 2 };
    case '$': {
      const length = Number(line);
      if (length === -1) return { value: null, next: lineEnd + 2 };
      const start = lineEnd + 2;
      if (buffer.length < start + length + 2) return null;
      return { value: buffer.toString('utf8', start, start + length), next: start + length + 2 };
    }
    case '*': {
      const count = Number(line);
      if (count === -1) return { value: null, next: lineEnd + 2 };
      const items: RedisReply[] = [];
      let cursor = lineEnd + 2;
      for (let i = 0; i < count; i++) {
        const parsed = parseAt(buffer, cursor);
        if (!parsed) return null;
        items.push(parsed.value);
        cursor = parsed.next;
      }
      return { value: items, next: cursor };
    }
    default:
      throw new RedisError(`Unknown RESP type "${kind}"`);
  }
}

export class RedisConnection {
  private socket: Socket | null = null;
  private buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  private pending: { resolve: (value: RedisReply) => void; reject: (error: Error) => void }[] = [];
  private handlers = new Map<string, (payload: string) => void>();
  private queue: string[] = [];
  private attempts = 0;
  private closed = false;
  private ready = false;
  private readyWaiters: (() => void)[] = [];

  private readonly target: RedisTarget;

  constructor(target: RedisTarget) {
    this.target = target;
  }

  connect(timeoutMs = 5000): Promise<void> {
    if (this.ready) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Redis did not become ready in ${timeoutMs}ms`));
        this.close();
      }, timeoutMs);
      this.readyWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
      this.open();
    });
  }

  publish(channel: string, payload: string): void {
    this.write(encodeCommand(['PUBLISH', channel, payload]));
  }

  subscribe(channel: string, handler: (payload: string) => void): void {
    if (this.handlers.has(channel)) {
      this.handlers.set(channel, handler);
      return;
    }
    this.handlers.set(channel, handler);
    if (this.ready) this.write(encodeCommand(['SUBSCRIBE', channel]));
  }

  /**
   * Drop a channel and its handler. A queued SUBSCRIBE is removed too, so a
   * channel removed before the handshake finishes is never sent.
   */
  unsubscribe(channel: string): void {
    if (!this.handlers.delete(channel)) return;
    if (!this.ready) {
      const command = encodeCommand(['SUBSCRIBE', channel]);
      this.queue = this.queue.filter((entry) => entry !== command);
      return;
    }
    this.write(encodeCommand(['UNSUBSCRIBE', channel]));
  }

  async close(): Promise<void> {
    this.closed = true;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.removeAllListeners();
      socket.destroy();
    }
  }

  private open(): void {
    if (this.closed || this.socket) return;
    const socket = this.target.tls
      ? tlsConnect({ host: this.target.host, port: this.target.port })
      : netConnect({ host: this.target.host, port: this.target.port });
    this.socket = socket;
    this.buffer = Buffer.alloc(0);

    socket.setNoDelay(true);
    socket.on('data', (chunk: Buffer) => this.onData(chunk));
    socket.on('error', (err: Error) => {
      if (!this.closed) logger.warn('redis_socket_error', { message: err.message });
    });
    socket.on('close', () => this.onClose());
    socket.on('connect', () => {
      this.handshake().catch((err: Error) => {
        logger.warn('redis_handshake_failed', { message: err.message });
        socket.destroy();
      });
    });
  }

  private async handshake(): Promise<void> {
    if (this.target.password) {
      const args = this.target.username
        ? ['AUTH', this.target.username, this.target.password]
        : ['AUTH', this.target.password];
      await this.request(args);
    }
    if (this.target.db > 0) await this.request(['SELECT', String(this.target.db)]);
    this.attempts = 0;
    this.ready = true;
    const queued = this.queue;
    this.queue = [];
    for (const command of queued) this.socket?.write(command);
    for (const channel of this.handlers.keys()) this.write(encodeCommand(['SUBSCRIBE', channel]));
    for (const waiter of this.readyWaiters.splice(0)) waiter();
  }

  private onClose(): void {
    this.ready = false;
    this.socket = null;
    for (const entry of this.pending.splice(0)) entry.reject(new Error('Redis connection closed'));
    if (this.closed) return;
    const delay = Math.min(5000, 250 * 2 ** this.attempts++);
    setTimeout(() => this.open(), delay).unref?.();
  }

  private write(command: string): void {
    if (!this.ready || !this.socket) {
      this.queue.push(command);
      return;
    }
    this.socket.write(command);
  }

  private request(args: (string | number)[]): Promise<RedisReply> {
    return new Promise((resolve, reject) => {
      if (!this.socket) {
        reject(new Error('Redis socket is not open'));
        return;
      }
      this.pending.push({ resolve, reject });
      this.socket.write(encodeCommand(args));
    });
  }

  private onData(chunk: Buffer): void {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    try {
      for (;;) {
        const parsed = parseAt(this.buffer, 0);
        if (!parsed) break;
        this.buffer = this.buffer.subarray(parsed.next);
        this.dispatch(parsed.value);
      }
    } catch (err) {
      logger.warn('redis_protocol_error', { message: err instanceof Error ? err.message : String(err) });
      this.socket?.destroy();
    }
  }

  private dispatch(reply: RedisReply): void {
    if (Array.isArray(reply) && typeof reply[0] === 'string') {
      const kind = reply[0];
      if (kind === 'message') {
        const channel = String(reply[1]);
        const handler = this.handlers.get(channel);
        if (handler) handler(String(reply[2]));
        return;
      }
      if (kind === 'subscribe' || kind === 'unsubscribe' || kind === 'pong') return;
    }
    const waiter = this.pending.shift();
    if (!waiter) return;
    if (typeof reply === 'string' && reply.startsWith('ERR')) waiter.reject(new Error(reply));
    else waiter.resolve(reply);
  }
}

/** Publisher and subscriber pair with JSON payloads and channel callbacks. */
export class RedisBus {
  readonly publisher: RedisConnection;
  readonly subscriber: RedisConnection;
  private readonly registered = new Set<string>();

  constructor(url: string) {
    const target = parseRedisUrl(url);
    this.publisher = new RedisConnection(target);
    this.subscriber = new RedisConnection(target);
  }

  async connect(): Promise<void> {
    await Promise.all([this.publisher.connect(), this.subscriber.connect()]);
  }

  publish(channel: string, payload: unknown): void {
    this.publisher.publish(channel, JSON.stringify(payload));
  }

  subscribe(channel: string, handler: (payload: unknown) => void): void {
    if (this.registered.has(channel)) return;
    this.registered.add(channel);
    this.subscriber.subscribe(channel, (raw) => {
      try {
        handler(JSON.parse(raw));
      } catch {
        logger.warn('bus_payload_invalid', { channel });
      }
    });
  }

  /** Stop listening on a channel and forget its handler. */
  unsubscribe(channel: string): void {
    if (!this.registered.delete(channel)) return;
    this.subscriber.unsubscribe(channel);
  }

  /** Channels this bus currently listens on; used by the gateway health check. */
  channels(): string[] {
    return [...this.registered];
  }

  async close(): Promise<void> {
    await Promise.all([this.publisher.close(), this.subscriber.close()]);
  }
}
