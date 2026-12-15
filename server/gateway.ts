/**
 * WebSocket gateway: the only process that owns live sockets when
 * `HUB_MODE=remote`.
 *
 * It authenticates the session against the shared database, fetches the
 * player's world, and refuses a character whose world belongs to another
 * shard (close code 4003). Push frames arrive over Redis from the game process;
 * client chat/PM frames go back over the internal HTTP API so rate limits,
 * chat persistence and PM delivery stay in one place.
 *
 * Run with `npm run gateway`. Requires `HUB_MODE=remote`, `REDIS_URL`,
 * `INTERNAL_TOKEN` and `GAME_HTTP_URL`.
 */
import { createServer, type IncomingMessage } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { readSession } from './auth.ts';
import { config } from './config.ts';
import { closeDb } from './db.ts';
import { loadCharacterByUser } from './game/character.ts';
import { WORLDS } from './content/worlds.ts';
import { busChannel, hubBus, startBus, stopBus } from './bus.ts';
import { shardForWorld } from './shard.ts';
import { logger, recordSocket } from './logger.ts';
import { requestOrigin, socketOriginAllowed } from './origins.ts';

interface Client {
  ws: WebSocket;
  charId: string;
  userId: string;
  token: string;
  name: string;
  level: number;
  power: number;
  worldId: string;
  locationId: string;
}

interface PresenceReply {
  players: unknown[];
  online: number;
}

const clients = new Map<WebSocket, Client>();
const byChar = new Map<string, Set<WebSocket>>();

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function send(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
}

function sendToChar(charId: string, payload: unknown): void {
  for (const ws of byChar.get(charId) ?? []) send(ws, payload);
}

function sendToWorld(worldId: string, payload: unknown): void {
  const recipientCharId = (payload as { recipientCharId?: string } | null)?.recipientCharId;
  for (const client of clients.values()) {
    if (client.worldId !== worldId) continue;
    if (recipientCharId && client.charId !== recipientCharId) continue;
    send(client.ws, payload);
  }
}

async function postInternal<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${config.gameHttpUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.internalToken ?? ''}`,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`internal ${path} failed with ${response.status}`);
  }
  return (await response.json()) as T;
}

async function reportPresence(client: Client, online: boolean): Promise<PresenceReply> {
  return postInternal<PresenceReply>('/api/internal/presence', {
    charId: client.charId,
    online,
    name: client.name,
    level: client.level,
    power: client.power,
    worldId: client.worldId,
    locationId: client.locationId,
  });
}

function subscribeCharacter(charId: string): void {
  const bus = startBus(config.redisUrl!);
  bus.subscribe(busChannel.char(charId), (payload) => sendToChar(charId, payload));
  bus.subscribe(busChannel.kick(charId), () => {
    for (const ws of byChar.get(charId) ?? []) ws.close(4002, 'session ended');
  });
}

/** The last socket for a character is gone: stop its Redis channels. */
function unsubscribeCharacter(charId: string): void {
  const bus = hubBus();
  if (!bus) return;
  bus.unsubscribe(busChannel.char(charId));
  bus.unsubscribe(busChannel.kick(charId));
}

function removeClient(ws: WebSocket, reportOffline = true): void {
  const client = clients.get(ws);
  if (!client) return;
  clients.delete(ws);
  recordSocket('close');
  const sockets = byChar.get(client.charId);
  if (sockets) {
    sockets.delete(ws);
    if (sockets.size === 0) {
      byChar.delete(client.charId);
      unsubscribeCharacter(client.charId);
    }
  }
  if (reportOffline) {
    void reportPresence(client, false).catch((err: Error) =>
      logger.warn('gateway_presence_offline_failed', { message: err.message }),
    );
  }
}

async function register(ws: WebSocket, userId: string, characterId: string, token: string): Promise<void> {
  const char = loadCharacterByUser(userId);
  if (!char || char.id !== characterId) {
    ws.close(4001, 'no character');
    return;
  }
  if (shardForWorld(char.worldId, config.gatewayShards) !== config.gatewayShard) {
    ws.close(4003, `wrong shard for world ${char.worldId}`);
    return;
  }

  recordSocket('open');
  const client: Client = {
    ws,
    charId: char.id,
    userId,
    token,
    name: char.name,
    level: char.level,
    power: char.power,
    worldId: char.worldId,
    locationId: char.locationId,
  };
  clients.set(ws, client);
  const sockets = byChar.get(char.id) ?? new Set<WebSocket>();
  const firstSocket = sockets.size === 0;
  sockets.add(ws);
  byChar.set(char.id, sockets);
  if (firstSocket) subscribeCharacter(char.id);

  let presence: PresenceReply = { players: [], online: 0 };
  try {
    presence = await reportPresence(client, true);
  } catch (err) {
    logger.warn('gateway_presence_online_failed', { message: err instanceof Error ? err.message : String(err) });
  }

  send(ws, {
    type: 'hello',
    character: client.name,
    worldId: client.worldId,
    online: presence.online,
    players: presence.players,
    shard: config.gatewayShard,
    serverTime: Date.now(),
  });

  ws.on('message', (raw: unknown) => {
    void handleMessage(client, String(raw));
  });
  ws.on('close', () => removeClient(ws));
  ws.on('error', () => removeClient(ws));
  // The socket can close while the presence call above is in flight; its close
  // event then already fired, so drop it here to keep the maps clean.
  if (ws.readyState !== ws.OPEN) removeClient(ws);
}

async function handleMessage(client: Client, raw: string): Promise<void> {
  let message: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    message = parsed as Record<string, unknown>;
  } catch {
    return;
  }

  if (message.type === 'ping') {
    send(client.ws, { type: 'pong', at: Date.now() });
    return;
  }

  // Revalidate the session on every real frame: a socket must not outlive
  // logout, a password reset or expiry.
  const freshSession = readSession(client.token);
  if (!freshSession || freshSession.userId !== client.userId) {
    client.ws.close(4002, 'session ended');
    return;
  }

  if (message.type === 'refresh') {
    const fresh = loadCharacterByUser(client.userId);
    if (!fresh) {
      client.ws.close(4001, 'no character');
      return;
    }
    if (shardForWorld(fresh.worldId, config.gatewayShards) !== config.gatewayShard) {
      client.ws.close(4003, `wrong shard for world ${fresh.worldId}`);
      return;
    }
    client.worldId = fresh.worldId;
    client.locationId = fresh.locationId;
    client.level = fresh.level;
    client.power = fresh.power;
    try {
      await reportPresence(client, true);
    } catch (err) {
      logger.warn('gateway_presence_refresh_failed', {
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  try {
    const result = await postInternal<{ replies: unknown[] }>('/api/internal/ws-message', {
      charId: client.charId,
      message,
    });
    for (const reply of result.replies) send(client.ws, reply);
  } catch (err) {
    logger.warn('gateway_forward_failed', { message: err instanceof Error ? err.message : String(err) });
    send(client.ws, { type: 'error', message: 'The game server did not answer. Try again.' });
  }
}

function start(): void {
  if (config.hubMode !== 'remote') {
    logger.error('gateway_requires_remote_hub', { hint: 'set HUB_MODE=remote, REDIS_URL and INTERNAL_TOKEN' });
    process.exit(1);
  }

  const bus = startBus(config.redisUrl!);
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (url.pathname === '/health' || url.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      const memory = process.memoryUsage();
      res.end(
        JSON.stringify({
          ok: true,
          service: 'gateway',
          shard: config.gatewayShard,
          shards: config.gatewayShards,
          clients: clients.size,
          characters: byChar.size,
          subscriptions: bus.channels().length,
          memory: {
            rss: memory.rss,
            heapUsed: memory.heapUsed,
            heapTotal: memory.heapTotal,
            external: memory.external,
          },
          uptimeMs: Math.round(performance.now()),
        }),
      );
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  });
  const wss = new WebSocketServer({ noServer: true });

  bus.connect().then(() => {
    bus.subscribe(busChannel.all, (payload) => {
      for (const client of clients.values()) send(client.ws, payload);
    });
    for (const world of WORLDS) {
      if (shardForWorld(world.id, config.gatewayShards) !== config.gatewayShard) continue;
      bus.subscribe(busChannel.world(world.id), (payload) => sendToWorld(world.id, payload));
    }
    server.listen(config.gatewayPort, config.host, () => {
      logger.info('gateway_ready', {
        port: config.gatewayPort,
        shard: config.gatewayShard,
        shards: config.gatewayShards,
        worlds: WORLDS.filter((world) => shardForWorld(world.id, config.gatewayShards) === config.gatewayShard).length,
        game: config.gameHttpUrl,
      });
    });
  });

  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    // Same rule as the embedded hub: another site's page may not open a socket
    // with this browser's session cookie.
    if (!socketOriginAllowed(req)) {
      logger.warn('socket_origin_rejected', { origin: requestOrigin(req) });
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const token = parseCookies(req.headers.cookie).mv_session;
    const session = token ? readSession(token) : null;
    if (!session) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const char = loadCharacterByUser(session.userId);
    if (!char) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      void register(ws as WebSocket, session.userId, char.id, token!);
    });
  });

  // Keep the game process's presence cache correct if it restarted after these
  // sockets connected. The gateway is the source of truth for who is online.
  const heartbeat = setInterval(() => {
    for (const client of clients.values()) {
      void reportPresence(client, true).catch((err: Error) => {
        logger.warn('gateway_presence_heartbeat_failed', { message: err.message });
      });
    }
  }, 30_000);
  heartbeat.unref?.();

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('gateway_shutdown', { signal });
    for (const ws of clients.keys()) ws.close(1001, 'gateway shutting down');
    wss.close();
    server.close(() => {
      void stopBus().finally(() => {
        closeDb();
        process.exit(0);
      });
    });
    setTimeout(() => process.exit(0), 3000).unref?.();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    logger.error('gateway_unhandled_rejection', {
      message: reason instanceof Error ? reason.message : String(reason),
    });
  });
}

start();
