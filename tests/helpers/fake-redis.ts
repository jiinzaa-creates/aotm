/**
 * Minimal in-process Redis for pub/sub tests.
 *
 * Understands only AUTH, SELECT, PING, SUBSCRIBE, UNSUBSCRIBE, PUBLISH and
 * QUIT, which is exactly what `server/redis.ts` sends. It is a real TCP server,
 * so the code under test parses real RESP replies and its UNSUBSCRIBE commands
 * arrive over the wire. Subscriber counts are exposed so a test can prove that
 * channels were dropped again.
 */
import { createServer as createTcpServer, type Server as TcpServer, type Socket } from 'node:net';

export interface FakeRedis {
  port: number;
  server: TcpServer;
  /** Connections subscribed to one channel. */
  subscribers: (channel: string) => number;
  /** Every channel that at least one connection listens on. */
  channels: () => string[];
  /** Total channel entries across all connections. */
  subscriptionCount: () => number;
  close: () => Promise<void>;
}

function encodeArray(parts: (string | number)[]): string {
  let out = `*${parts.length}\r\n`;
  for (const part of parts) {
    const text = String(part);
    out += `$${Buffer.byteLength(text)}\r\n${text}\r\n`;
  }
  return out;
}

/** Parse RESP arrays sent by the client; returns complete commands and the rest. */
function parseCommands(buffer: Buffer): { commands: string[][]; rest: Buffer } {
  const commands: string[][] = [];
  let offset = 0;
  for (;;) {
    if (buffer[offset] !== 0x2a /* * */) break;
    const lineEnd = buffer.indexOf('\r\n', offset, 'latin1');
    if (lineEnd < 0) break;
    const count = Number(buffer.toString('utf8', offset + 1, lineEnd));
    let cursor = lineEnd + 2;
    const args: string[] = [];
    let complete = true;
    for (let i = 0; i < count; i++) {
      if (buffer[cursor] !== 0x24 /* $ */) {
        complete = false;
        break;
      }
      const sizeEnd = buffer.indexOf('\r\n', cursor, 'latin1');
      if (sizeEnd < 0) {
        complete = false;
        break;
      }
      const size = Number(buffer.toString('utf8', cursor + 1, sizeEnd));
      const start = sizeEnd + 2;
      if (buffer.length < start + size + 2) {
        complete = false;
        break;
      }
      args.push(buffer.toString('utf8', start, start + size));
      cursor = start + size + 2;
    }
    if (!complete) break;
    commands.push(args);
    offset = cursor;
  }
  return { commands, rest: buffer.subarray(offset) };
}

export async function startFakeRedis(): Promise<FakeRedis> {
  const subscribers = new Map<Socket, Set<string>>();
  const server = createTcpServer((socket) => {
    subscribers.set(socket, new Set());
    let buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    const write = (parts: (string | number)[]) => socket.write(encodeArray(parts));
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      const parsed = parseCommands(buffer);
      buffer = parsed.rest;
      for (const [command, ...args] of parsed.commands) {
        const name = command!.toUpperCase();
        if (name === 'AUTH' || name === 'SELECT') socket.write('+OK\r\n');
        else if (name === 'PING') socket.write('+PONG\r\n');
        else if (name === 'SUBSCRIBE') {
          for (const channel of args) {
            subscribers.get(socket)?.add(channel);
            write(['subscribe', channel, subscribers.get(socket)?.size ?? 0]);
          }
        } else if (name === 'UNSUBSCRIBE') {
          for (const channel of args) {
            subscribers.get(socket)?.delete(channel);
            write(['unsubscribe', channel, subscribers.get(socket)?.size ?? 0]);
          }
        } else if (name === 'PUBLISH') {
          const [channel, payload] = args;
          let delivered = 0;
          for (const [peer, channels] of subscribers) {
            if (!channels.has(channel!)) continue;
            peer.write(encodeArray(['message', channel!, payload ?? '']));
            delivered++;
          }
          socket.write(`:${delivered}\r\n`);
        } else if (name === 'QUIT') {
          socket.end('+OK\r\n');
        } else {
          socket.write('-ERR unknown command\r\n');
        }
      }
    });
    socket.on('error', () => {
      /* the owner tears sockets down */
    });
    socket.on('close', () => subscribers.delete(socket));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 6399;

  const channelList = (): string[] => {
    const seen = new Set<string>();
    for (const channels of subscribers.values()) for (const channel of channels) seen.add(channel);
    return [...seen];
  };

  return {
    port,
    server,
    subscribers: (channel) => {
      let count = 0;
      for (const channels of subscribers.values()) if (channels.has(channel)) count++;
      return count;
    },
    channels: channelList,
    subscriptionCount: () => {
      let total = 0;
      for (const channels of subscribers.values()) total += channels.size;
      return total;
    },
    close: () =>
      new Promise<void>((done) => {
        for (const socket of subscribers.keys()) socket.destroy();
        server.close(() => done());
      }),
  };
}
