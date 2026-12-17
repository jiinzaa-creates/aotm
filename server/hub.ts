/**
 * WebSocket hub: presence, chat, private messages, live world events.
 *
 * Two modes, chosen by `HUB_MODE`:
 *
 * - `embedded` (default) — this process owns the sockets, exactly as before.
 * - `remote` — a separate gateway process (`server/gateway.ts`) owns every
 *   socket. Push frames are published to Redis channels (`aotm:world:<id>`,
 *   `aotm:char:<id>`, `aotm:all`, `aotm:kick:<id>`) and the gateway relays
 *   them. The gateway reports presence over the internal API, so `nearby`
 *   lists and online flags stay correct without sharing memory.
 */
import { WebSocketServer, type WebSocket } from 'ws';
import type { IncomingMessage, Server } from 'node:http';
import { readSession } from './auth.ts';
import { all } from './db.ts';
import { config } from './config.ts';
import { isMaintenanceMode, maintenanceState } from './maintenance.ts';
import { HttpError } from './http.ts';
import { requestOrigin, socketOriginAllowed } from './origins.ts';
import { busChannel, publishBus } from './bus.ts';
import { loadCharacterByUser } from './game/character.ts';
import { LOCATION_BY_ID } from './content/worlds.ts';
import { logger, recordSocket } from './logger.ts';
import { avatarsFor, type AvatarView } from './game/avatar.ts';
import { pairBlocked, blockedPeerIds } from './game/blocks.ts';
import { sendChatLine, sanitizeChat, type ChatDelivery } from './game/chat.ts';

export interface PresenceSummary {
  charId: string;
  /** How the player looks: species palette and equipped cosmetics. */
  avatar: AvatarView | null;
  name: string;
  level: number;
  power: number;
  worldId: string;
  locationId: string;
  locationName: string;
}

interface Presence {
  charId: string;
  name: string;
  level: number;
  power: number;
  worldId: string;
  locationId: string;
  sockets: Set<WebSocket>;
  messageCount: number;
  windowStart: number;
  /** Last presence report from a gateway; embedded entries never expire. */
  lastSeen: number;
}

const presence = new Map<string, Presence>();
const socketIndex = new Map<WebSocket, string>();

/** True when the sockets live in the gateway process, not this one. */
export const hubRemote = (): boolean => config.hubMode === 'remote';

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

export function broadcastToWorld(worldId: string, payload: unknown): void {
  if (hubRemote()) {
    publishBus(busChannel.world(worldId), payload);
    return;
  }
  const raw = JSON.stringify(payload);
  for (const p of presence.values()) {
    if (p.worldId !== worldId) continue;
    for (const socket of p.sockets) if (socket.readyState === socket.OPEN) socket.send(raw);
  }
}

export function broadcastAll(payload: unknown): void {
  if (hubRemote()) {
    publishBus(busChannel.all, payload);
    return;
  }
  const raw = JSON.stringify(payload);
  for (const p of presence.values()) {
    for (const socket of p.sockets) if (socket.readyState === socket.OPEN) socket.send(raw);
  }
}

/** One payload per online character, for views that depend on the viewer. */
export function broadcastPerChar(build: (charId: string) => unknown): void {
  if (hubRemote()) {
    for (const charId of presence.keys()) {
      publishBus(busChannel.char(charId), build(charId));
    }
    return;
  }
  for (const p of presence.values()) {
    const raw = JSON.stringify(build(p.charId));
    for (const socket of p.sockets) if (socket.readyState === socket.OPEN) socket.send(raw);
  }
}

/**
 * Deliver one event to every live socket of a single character. Domain modules
 * call this after they have committed, so a tab hears about the change it caused
 * and the changes others caused. Returns whether the character was online; an
 * absent character is not an error, because being offline is a normal state.
 */
export function sendToChar(charId: string, payload: unknown): boolean {
  if (hubRemote()) {
    if (!presence.has(charId)) return false;
    publishBus(busChannel.char(charId), payload);
    return true;
  }
  const entry = presence.get(charId);
  if (!entry) return false;
  const raw = JSON.stringify(payload);
  let delivered = false;
  for (const socket of entry.sockets) {
    if (socket.readyState !== socket.OPEN) continue;
    socket.send(raw);
    delivered = true;
  }
  return delivered;
}

export function announce(text: string): void {
  broadcastAll({ type: 'system', text, at: Date.now() });
}

export function presenceInWorld(worldId: string): PresenceSummary[] {
  const players = [...presence.values()].filter((p) => p.worldId === worldId);
  // One batched read for the whole world, so a busy plaza is still two queries.
  const avatars = avatarsFor(players.map((p) => p.charId));
  return players.map((p) => ({
    charId: p.charId,
    avatar: avatars.get(p.charId) ?? null,
    name: p.name,
    level: p.level,
    power: p.power,
    worldId: p.worldId,
    locationId: p.locationId,
    locationName: LOCATION_BY_ID.get(p.locationId)?.name ?? p.locationId,
  }));
}

export function onlineCount(): number {
  return presence.size;
}

/** Characters with a live socket in one world, for scoped chat delivery. */
export function characterIdsInWorld(worldId: string): string[] {
  return [...presence.values()].filter((p) => p.worldId === worldId).map((p) => p.charId);
}

/**
 * How the shared chat sender reaches live players from this process. The same
 * module serves the HTTP route; both paths pass their own delivery port so the
 * one send function has no import cycle with the hub.
 */
export const hubChatDelivery: ChatDelivery = {
  online: () => [...presence.keys()],
  inWorld: (worldId) => characterIdsInWorld(worldId),
  send: (charId, payload) => sendToChar(charId, payload),
};

/** Character ids with at least one live socket, for the admin player list. */
export function onlineCharacterIds(): Set<string> {
  return new Set(presence.keys());
}

function broadcastPresence(): void {
  const worlds = new Set([...presence.values()].map((p) => p.worldId));
  for (const worldId of worlds) {
    const players = presenceInWorld(worldId);
    if (hubRemote()) {
      for (const recipient of [...presence.values()].filter((p) => p.worldId === worldId)) {
        const blocked = blockedPeerIds(recipient.charId);
        const visibleOthers = players
          .filter((p) => p.charId !== recipient.charId && !blocked.has(p.charId))
          .slice()
          .sort((a, b) => {
            const aHere = a.locationId === recipient.locationId ? 0 : 1;
            const bHere = b.locationId === recipient.locationId ? 0 : 1;
            if (aHere !== bHere) return aHere - bHere;
            const byName = a.name.localeCompare(b.name);
            if (byName !== 0) return byName;
            return a.charId.localeCompare(b.charId);
          });
        const worldOnline = players.filter((p) => p.charId === recipient.charId || !blocked.has(p.charId)).length;
        const hereOnline = visibleOthers.filter((p) => p.locationId === recipient.locationId).length;
        const globalOnline = [...presence.values()].filter(
          (p) => p.charId === recipient.charId || !blocked.has(p.charId),
        ).length;
        publishBus(busChannel.world(worldId), {
          type: 'presence',
          players: visibleOthers,
          online: visibleOthers.length,
          globalOnline,
          worldOnline,
          hereOnline,
          recipientCharId: recipient.charId,
        });
      }
    } else {
      for (const recipient of [...presence.values()].filter((p) => p.worldId === worldId)) {
        const blocked = blockedPeerIds(recipient.charId);
        const visibleOthers = players
          .filter((p) => p.charId !== recipient.charId && !blocked.has(p.charId))
          .slice()
          .sort((a, b) => {
            const aHere = a.locationId === recipient.locationId ? 0 : 1;
            const bHere = b.locationId === recipient.locationId ? 0 : 1;
            if (aHere !== bHere) return aHere - bHere;
            const byName = a.name.localeCompare(b.name);
            if (byName !== 0) return byName;
            return a.charId.localeCompare(b.charId);
          });
        const worldOnline = players.filter((p) => p.charId === recipient.charId || !blocked.has(p.charId)).length;
        const hereOnline = visibleOthers.filter((p) => p.locationId === recipient.locationId).length;
        const globalOnline = [...presence.values()].filter(
          (p) => p.charId === recipient.charId || !blocked.has(p.charId),
        ).length;
        sendToChar(recipient.charId, {
          type: 'presence',
          players: visibleOthers,
          online: visibleOthers.length,
          globalOnline,
          worldOnline,
          hereOnline,
        });
      }
    }
  }
}

export interface RemotePresenceUpdate {
  charId: string;
  online: boolean;
  name?: string;
  level?: number;
  power?: number;
  worldId?: string;
  locationId?: string;
}

/**
 * Presence report from a gateway. The gateway owns the sockets; this process
 * owns the cache every `nearby` read, admin online flag and chat delivery uses.
 * A move refreshes both the old and the new world through `broadcastPresence`.
 */
export function applyPresenceUpdate(update: RemotePresenceUpdate): {
  players: PresenceSummary[];
  online: number;
} {
  const entry = presence.get(update.charId);
  if (!update.online) {
    presence.delete(update.charId);
    broadcastPresence();
    const worldId = update.worldId ?? entry?.worldId;
    const blocked = blockedPeerIds(update.charId);
    const visiblePlayers = worldId
      ? presenceInWorld(worldId).filter((player) => player.charId === update.charId || !blocked.has(player.charId))
      : [];
    const visibleOnline = [...presence.keys()].filter((id) => id === update.charId || !blocked.has(id)).length;
    return { players: visiblePlayers, online: visibleOnline };
  }
  if (!update.worldId || !update.locationId) {
    throw new HttpError(400, 'Presence needs a world and a location.', 'invalid_presence');
  }
  if (entry) {
    if (update.name) entry.name = update.name;
    if (typeof update.level === 'number') entry.level = update.level;
    if (typeof update.power === 'number') entry.power = update.power;
    entry.worldId = update.worldId;
    entry.locationId = update.locationId;
    entry.lastSeen = Date.now();
  } else {
    presence.set(update.charId, {
      charId: update.charId,
      name: update.name ?? 'Wanderer',
      level: typeof update.level === 'number' ? update.level : 1,
      power: typeof update.power === 'number' ? update.power : 0,
      worldId: update.worldId,
      locationId: update.locationId,
      sockets: new Set(),
      messageCount: 0,
      windowStart: Date.now(),
      lastSeen: Date.now(),
    });
  }
  broadcastPresence();
  const blocked = blockedPeerIds(update.charId);
  const visiblePlayers = presenceInWorld(update.worldId).filter(
    (player) => player.charId === update.charId || !blocked.has(player.charId),
  );
  const visibleOnline = [...presence.keys()].filter((id) => id === update.charId || !blocked.has(id)).length;
  return { players: visiblePlayers, online: visibleOnline };
}

/**
 * Drop gateway presence that stopped reporting. A gateway posts a heartbeat
 * every 30s while it is alive, so silence for longer than `maxAgeMs` means the
 * process died with sockets still open. Embedded sockets are never expired:
 * their map entry is removed by the socket close handler.
 */
export function sweepStalePresence(maxAgeMs = 90_000): number {
  if (!hubRemote()) return 0;
  const cutoff = Date.now() - maxAgeMs;
  let removed = 0;
  for (const [charId, entry] of presence) {
    if (entry.lastSeen < cutoff) {
      presence.delete(charId);
      removed++;
    }
  }
  if (removed > 0) {
    logger.warn('presence_expired', { count: removed });
    broadcastPresence();
  }
  return removed;
}

/**
 * Handle one client frame and return the direct replies for that socket.
 * Broadcasts (chat, presence) go out through the world/all channels, so the
 * same code serves the embedded socket and a gateway-forwarded message.
 */
export function handleClientMessage(charId: string, sessionUserId: string, msg: Record<string, unknown>): unknown[] {
  const entry = presence.get(charId);
  if (!entry) return [];

  if (msg.type === 'ping') return [{ type: 'pong', at: Date.now() }];

  if (isMaintenanceMode() && (msg.type === 'chat' || msg.type === 'pm')) {
    const state = maintenanceState();
    return [{ type: 'error', code: 'maintenance', message: state.message ?? 'The game is in maintenance mode.' }];
  }

  if (msg.type === 'refresh') {
    const fresh = loadCharacterByUser(sessionUserId);
    if (fresh) {
      entry.worldId = fresh.worldId;
      entry.locationId = fresh.locationId;
      entry.level = fresh.level;
      entry.power = fresh.power;
      broadcastPresence();
    }
    return [];
  }

  // Whispers keep their own 30-per-minute counter. Chat uses the shared limit
  // inside `sendChatLine`, so every channel and both paths draw from one bucket.
  if (msg.type === 'pm') {
    const now = Date.now();
    if (now - entry.windowStart > 60_000) {
      entry.windowStart = now;
      entry.messageCount = 0;
    }
    entry.messageCount++;
    if (entry.messageCount > 30) {
      return [{ type: 'error', message: 'Slow down — chat limit is 30 messages per minute.' }];
    }
  }

  if (msg.type === 'chat') {
    try {
      sendChatLine(
        { charId: entry.charId, name: entry.name, worldId: entry.worldId },
        msg.channel,
        msg.text,
        hubChatDelivery,
      );
    } catch (err) {
      const message = err instanceof HttpError ? err.message : 'Chat is unavailable right now.';
      return [{ type: 'error', message }];
    }
    return [];
  }

  if (msg.type === 'pm') {
    const to = sanitizeChat(msg.to).toLowerCase();
    const text = sanitizeChat(msg.text);
    if (!to || !text) return [];
    const targetChar = all<{ id: string; name: string }>('SELECT id, name FROM characters WHERE name_lower = ?', to)[0];
    if (!targetChar) return [{ type: 'error', message: 'No such character.' }];
    // A blocked whisper is refused in the same words as an offline one, so the
    // sender learns nothing about the block.
    if (pairBlocked(entry.charId, targetChar.id)) {
      return [{ type: 'error', message: `${targetChar.name} is not online right now.` }];
    }
    if (!sendToChar(targetChar.id, { type: 'pm', from: entry.name, text, at: Date.now() })) {
      return [{ type: 'error', message: `${targetChar.name} is not online right now.` }];
    }
    return [{ type: 'pm', from: entry.name, to: targetChar.name, text, at: Date.now(), self: true }];
  }

  return [];
}

function attach(ws: WebSocket, sessionUserId: string, token: string): void {
  const char = loadCharacterByUser(sessionUserId);
  if (!char) {
    send(ws, { type: 'error', message: 'No active character. Create or select one.' });
    ws.close(4001, 'no character');
    return;
  }
  const existing = presence.get(char.id);
  if (existing) {
    existing.sockets.add(ws);
    existing.level = char.level;
    existing.power = char.power;
    existing.worldId = char.worldId;
    existing.locationId = char.locationId;
  } else {
    presence.set(char.id, {
      charId: char.id,
      name: char.name,
      level: char.level,
      power: char.power,
      worldId: char.worldId,
      locationId: char.locationId,
      sockets: new Set([ws]),
      messageCount: 0,
      windowStart: Date.now(),
      lastSeen: Date.now(),
    });
  }
  socketIndex.set(ws, char.id);
  recordSocket('open');

  send(ws, {
    type: 'hello',
    character: char.name,
    worldId: char.worldId,
    online: [...presence.keys()].filter((id) => id === char.id || !blockedPeerIds(char.id).has(id)).length,
    players: presenceInWorld(char.worldId).filter(
      (player) => player.charId === char.id || !blockedPeerIds(char.id).has(player.charId),
    ),
    serverTime: Date.now(),
  });
  broadcastPresence();

  ws.on('message', (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      return;
    }
    // A socket must not outlive its session: logout from another tab, a
    // password reset or natural expiry closes it on the next frame.
    const fresh = readSession(token);
    if (!fresh || fresh.userId !== sessionUserId) {
      ws.close(4002, 'session ended');
      return;
    }
    for (const reply of handleClientMessage(char.id, sessionUserId, msg)) send(ws, reply);
  });

  const cleanup = () => {
    // Only count a close once, even if both 'close' and 'error' fire.
    if (socketIndex.delete(ws)) recordSocket('close');
    const entry = presence.get(char.id);
    if (!entry) return;
    entry.sockets.delete(ws);
    if (entry.sockets.size === 0) presence.delete(char.id);
    broadcastPresence();
  };
  ws.on('close', cleanup);
  ws.on('error', cleanup);
}

export function attachHub(server: Server): void {
  if (hubRemote()) {
    logger.info('hub_embedded_disabled', { reason: 'HUB_MODE=remote; the gateway process owns /ws' });
    return;
  }
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    // A socket carries the session cookie, so a page on another site must not be
    // able to open one for a visitor. Only an allowed origin passes.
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
    wss.handleUpgrade(req, socket, head, (ws) => {
      attach(ws as WebSocket, session.userId, token!);
    });
  });

  wss.on('close', () => {
    presence.clear();
  });
}

export function forceDisconnect(charId: string): void {
  const entry = presence.get(charId);
  if (hubRemote()) {
    publishBus(busChannel.kick(charId), { type: 'kick', reason: 'session ended' });
    if (entry) presence.delete(charId);
    broadcastPresence();
    return;
  }
  if (!entry) return;
  for (const socket of entry.sockets) socket.close(4002, 'session ended');
  presence.delete(charId);
  broadcastPresence();
}
