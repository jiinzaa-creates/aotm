/** WebSocket hub: presence, chat, private messages, live world events. */
import { WebSocketServer, type WebSocket } from 'ws';
import type { IncomingMessage, Server } from 'node:http';
import { readSession } from './auth.ts';
import { all, run } from './db.ts';
import { loadCharacterByUser } from './game/character.ts';
import { LOCATION_BY_ID } from './content/worlds.ts';
import { recordSocket } from './logger.ts';

export interface PresenceSummary {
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
}

const presence = new Map<string, Presence>();
const socketIndex = new Map<WebSocket, string>();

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
  const raw = JSON.stringify(payload);
  for (const p of presence.values()) {
    if (p.worldId !== worldId) continue;
    for (const socket of p.sockets) if (socket.readyState === socket.OPEN) socket.send(raw);
  }
}

export function broadcastAll(payload: unknown): void {
  const raw = JSON.stringify(payload);
  for (const p of presence.values()) {
    for (const socket of p.sockets) if (socket.readyState === socket.OPEN) socket.send(raw);
  }
}

/**
 * Deliver one event to every live socket of a single character. Domain modules
 * call this after they have committed, so a tab hears about the change it caused
 * and the changes others caused. Returns whether any socket was open; an absent
 * character is not an error, because being offline is a normal state.
 */
export function sendToChar(charId: string, payload: unknown): boolean {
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
  return [...presence.values()]
    .filter((p) => p.worldId === worldId)
    .map((p) => ({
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

function sanitizeChat(text: unknown): string {
  if (typeof text !== 'string') return '';
  return (
    text
      // eslint-disable-next-line no-control-regex -- deliberate: strip control characters players paste into chat
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 400)
  );
}

function broadcastPresence(): void {
  const worlds = new Set([...presence.values()].map((p) => p.worldId));
  for (const worldId of worlds) {
    broadcastToWorld(worldId, { type: 'presence', players: presenceInWorld(worldId), online: presence.size });
  }
}

function attach(ws: WebSocket, sessionUserId: string): void {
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
    });
  }
  socketIndex.set(ws, char.id);
  recordSocket('open');

  send(ws, {
    type: 'hello',
    character: char.name,
    worldId: char.worldId,
    online: presence.size,
    players: presenceInWorld(char.worldId),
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
    const entry = presence.get(char.id);
    if (!entry) return;

    if (msg.type === 'ping') {
      send(ws, { type: 'pong', at: Date.now() });
      return;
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
      return;
    }

    if (msg.type === 'chat' || msg.type === 'pm') {
      const now = Date.now();
      if (now - entry.windowStart > 60_000) {
        entry.windowStart = now;
        entry.messageCount = 0;
      }
      entry.messageCount++;
      if (entry.messageCount > 30) {
        send(ws, { type: 'error', message: 'Slow down — chat limit is 30 messages per minute.' });
        return;
      }
    }

    if (msg.type === 'chat') {
      const channel = msg.channel === 'local' ? 'local' : 'global';
      const text = sanitizeChat(msg.text);
      if (!text) return;
      run(
        'INSERT INTO chat (channel, world_id, author_char_id, author_name, text, at) VALUES (?, ?, ?, ?, ?, ?)',
        channel,
        entry.worldId,
        entry.charId,
        entry.name,
        text,
        Date.now(),
      );
      const payload = { type: 'chat', channel, author: entry.name, text, at: Date.now() };
      if (channel === 'local') broadcastToWorld(entry.worldId, payload);
      else broadcastAll(payload);
      return;
    }

    if (msg.type === 'pm') {
      const to = sanitizeChat(msg.to).toLowerCase();
      const text = sanitizeChat(msg.text);
      if (!to || !text) return;
      const targetChar = all<{ id: string; name: string }>(
        'SELECT id, name FROM characters WHERE name_lower = ?',
        to,
      )[0];
      if (!targetChar) {
        send(ws, { type: 'error', message: 'No such character.' });
        return;
      }
      const target = presence.get(targetChar.id);
      if (!target) {
        send(ws, { type: 'error', message: `${targetChar.name} is not online right now.` });
        return;
      }
      for (const socket of target.sockets) send(socket, { type: 'pm', from: entry.name, text, at: Date.now() });
      send(ws, { type: 'pm', from: entry.name, to: targetChar.name, text, at: Date.now(), self: true });
    }
  });

  const cleanup = () => {
    const entry = presence.get(char.id);
    // Only count a close once, even if both 'close' and 'error' fire.
    if (socketIndex.delete(ws)) recordSocket('close');
    if (!entry) return;
    entry.sockets.delete(ws);
    if (entry.sockets.size === 0) presence.delete(char.id);
    broadcastPresence();
  };
  ws.on('close', cleanup);
  ws.on('error', cleanup);
}

export function attachHub(server: Server): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (url.pathname !== '/ws') {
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
      attach(ws as WebSocket, session.userId);
    });
  });

  wss.on('close', () => {
    presence.clear();
  });
}

export function forceDisconnect(charId: string): void {
  const entry = presence.get(charId);
  if (!entry) return;
  for (const socket of entry.sockets) socket.close(4002, 'session ended');
  presence.delete(charId);
  broadcastPresence();
}
