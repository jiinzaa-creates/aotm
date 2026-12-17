/**
 * Batch 58: guild and party chat.
 *
 * The one place a chat line is written. Both send paths -- the socket hub and
 * `POST /api/chat/send` -- call `sendChatLine`, so the rules cannot drift apart.
 *
 * - The client names a channel. The server reads the sender's guild and party
 *   rows and decides the scope itself, so a forged scope id is ignored and a
 *   non-member is refused in plain words. A channel is never coerced to global.
 * - Delivery is chosen from membership at send time and filtered per recipient
 *   against that recipient's blocks. Nothing is broadcast and filtered later in
 *   the browser.
 * - History is read per channel for the caller's current world, guild and
 *   party only, so leaving, being kicked or a disband ends the channel at once.
 * - A line keeps the display name it was written with, like mail: a later
 *   rename does not rewrite history.
 */
import { all, one, run } from '../db.ts';
import { HttpError, rateLimit } from '../http.ts';
import { blockedPeerIds } from './blocks.ts';
import { loadCharacterOrThrow } from './character.ts';
import { markSaidHello } from './firstSteps.ts';

export const CHAT_CHANNELS = ['global', 'local', 'guild', 'party'] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];

/** How many lines of each channel the state payload carries. */
export const CHAT_HISTORY_LIMIT = 30;
/** How many lines each channel and scope keeps before the oldest are pruned. */
export const CHAT_RETENTION_PER_SCOPE = 300;
export const CHAT_RATE_LIMIT = 30;
export const CHAT_RATE_WINDOW_MS = 60_000;
export const CHAT_TEXT_MAX = 400;

export function isChatChannel(value: unknown): value is ChatChannel {
  return typeof value === 'string' && (CHAT_CHANNELS as readonly string[]).includes(value);
}

/** One shape for both paths: control characters out, one line, bounded. */
export function sanitizeChat(text: unknown): string {
  if (typeof text !== 'string') return '';
  return (
    text
      .normalize('NFC')
      // eslint-disable-next-line no-control-regex -- deliberate: strip control and invisible characters players paste into chat
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, CHAT_TEXT_MAX)
  );
}

export interface ChatSender {
  charId: string;
  name: string;
  worldId: string;
}

/**
 * The sockets and members this process can deliver to. The hub and the HTTP
 * route each pass their own; the shared module never imports the hub, so there
 * is no import cycle.
 */
export interface ChatDelivery {
  /** Characters with a live socket. */
  online(): string[];
  /** Characters with a live socket in one world. */
  inWorld(worldId: string): string[];
  /** Deliver one frame to one character; false when they are offline. */
  send(charId: string, payload: unknown): boolean;
}

export interface ChatLineView {
  id: number;
  channel: ChatChannel;
  author: string;
  text: string;
  at: number;
}

interface ChatRow {
  id: number;
  channel: ChatChannel;
  world_id: string | null;
  scope_id: string | null;
  author_char_id: string;
  author_name: string;
  text: string;
  at: number;
}

export function guildIdForChar(charId: string): string | null {
  return one<{ guild_id: string }>('SELECT guild_id FROM guild_members WHERE char_id = ?', charId)?.guild_id ?? null;
}

export function partyIdForChar(charId: string): string | null {
  return one<{ party_id: string }>('SELECT party_id FROM party_members WHERE char_id = ?', charId)?.party_id ?? null;
}

/** The channels this character may open right now. */
export function chatChannelsFor(charId: string): ('guild' | 'party')[] {
  const channels: ('guild' | 'party')[] = [];
  if (guildIdForChar(charId)) channels.push('guild');
  if (partyIdForChar(charId)) channels.push('party');
  return channels;
}

interface ChatTarget {
  channel: ChatChannel;
  scopeId: string | null;
}

/** Resolve what the client asked for against the sender's own rows. */
function resolveTarget(sender: ChatSender, requested: unknown): ChatTarget {
  if (!isChatChannel(requested)) {
    throw new HttpError(400, 'Unknown chat channel.', 'unknown_channel');
  }
  if (requested === 'global' || requested === 'local') {
    return { channel: requested, scopeId: null };
  }
  if (requested === 'guild') {
    const guildId = guildIdForChar(sender.charId);
    if (!guildId) throw new HttpError(400, 'You are not in a guild.', 'no_guild');
    return { channel: 'guild', scopeId: guildId };
  }
  const partyId = partyIdForChar(sender.charId);
  if (!partyId) throw new HttpError(400, 'You are not in a party.', 'no_party');
  return { channel: 'party', scopeId: partyId };
}

function recipientIds(target: ChatTarget, sender: ChatSender, delivery: ChatDelivery): string[] {
  if (target.channel === 'global') return delivery.online();
  if (target.channel === 'local') return delivery.inWorld(sender.worldId);
  if (target.channel === 'guild') {
    return all<{ char_id: string }>('SELECT char_id FROM guild_members WHERE guild_id = ?', target.scopeId!).map(
      (row) => row.char_id,
    );
  }
  return all<{ char_id: string }>('SELECT char_id FROM party_members WHERE party_id = ?', target.scopeId!).map(
    (row) => row.char_id,
  );
}

/** Keep the newest few hundred lines of one channel and scope. */
function prune(target: ChatTarget): void {
  if (target.scopeId === null) {
    run(
      `DELETE FROM chat
        WHERE channel = ? AND scope_id IS NULL
          AND id NOT IN (SELECT id FROM chat WHERE channel = ? AND scope_id IS NULL ORDER BY id DESC LIMIT ?)`,
      target.channel,
      target.channel,
      CHAT_RETENTION_PER_SCOPE,
    );
    return;
  }
  run(
    `DELETE FROM chat
      WHERE channel = ? AND scope_id = ?
        AND id NOT IN (SELECT id FROM chat WHERE channel = ? AND scope_id = ? ORDER BY id DESC LIMIT ?)`,
    target.channel,
    target.scopeId,
    target.channel,
    target.scopeId,
    CHAT_RETENTION_PER_SCOPE,
  );
}

/**
 * Write one line and deliver it. Returns the channel it was written to. Empty
 * text is a no-op here; the HTTP route validates its body and the hub drops the
 * frame, so neither path invents a line.
 */
export function sendChatLine(
  sender: ChatSender,
  requested: unknown,
  rawText: unknown,
  delivery: ChatDelivery,
): { channel: ChatChannel } | null {
  // Every attempt costs one of the same thirty per minute, on every channel and
  // on both paths. A refusal is not free either.
  rateLimit(`chat:${sender.charId}`, CHAT_RATE_LIMIT, CHAT_RATE_WINDOW_MS);
  const target = resolveTarget(sender, requested);
  const text = sanitizeChat(rawText);
  if (!text) return null;

  const at = Date.now();
  const written = run(
    'INSERT INTO chat (channel, world_id, author_char_id, author_name, text, at, scope_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    target.channel,
    sender.worldId,
    sender.charId,
    sender.name,
    text,
    at,
    target.scopeId,
  );
  markSaidHello(sender.charId);
  prune(target);

  // The row id travels with the line so a client can point a report at it.
  const payload = { type: 'chat', id: written.lastInsertRowid, channel: target.channel, author: sender.name, text, at };
  const blocked = blockedPeerIds(sender.charId);
  const seen = new Set<string>();
  for (const charId of recipientIds(target, sender, delivery)) {
    if (seen.has(charId)) continue;
    seen.add(charId);
    if (charId !== sender.charId && blocked.has(charId)) continue;
    delivery.send(charId, payload);
  }
  return { channel: target.channel };
}

function recentRows(
  channel: ChatChannel,
  where: string,
  params: (string | number)[],
  limit: number,
  excluded: string[] = [],
): ChatRow[] {
  const extra = excluded.length > 0 ? ` AND author_char_id NOT IN (${excluded.map(() => '?').join(', ')})` : '';
  return all<ChatRow>(
    `SELECT id, channel, world_id, scope_id, author_char_id, author_name, text, at
       FROM chat
      WHERE channel = ? ${where}${extra}
      ORDER BY id DESC
      LIMIT ?`,
    channel,
    ...params,
    ...excluded,
    limit,
  ).reverse();
}

/**
 * The lines this character may read now, oldest first per channel. Global is
 * the whole game, local is this world, guild and party are the current rows
 * only: no membership means no rows, and the payload names no scope id.
 * Blocked pairs are filtered here, on the server, before the client sees them,
 * and the read backfills past blocked authors so a full page still arrives.
 */
export function chatHistoryFor(charId: string, worldId: string, limit = CHAT_HISTORY_LIMIT): ChatLineView[] {
  const blocked = blockedPeerIds(charId);
  const excluded = [...blocked];
  const out: ChatRow[] = [
    ...recentRows('global', '', [], limit, excluded),
    ...recentRows('local', 'AND world_id = ?', [worldId], limit, excluded),
  ];

  const guildId = guildIdForChar(charId);
  if (guildId) out.push(...recentRows('guild', 'AND scope_id = ?', [guildId], limit, excluded));

  const partyId = partyIdForChar(charId);
  if (partyId) out.push(...recentRows('party', 'AND scope_id = ?', [partyId], limit, excluded));

  return out.map((row) => ({ id: row.id, channel: row.channel, author: row.author_name, text: row.text, at: row.at }));
}

export interface ChatEvidence {
  channel: ChatChannel;
  author: string;
  text: string;
  at: number;
}

/**
 * A report may point at one line. The server reads it and keeps a snapshot only
 * when the reporter could see that line now: a global line, a local line in
 * their world, or a guild/party line of a group they are still in. Otherwise
 * the report carries no evidence, and the answer says the same thing.
 */
export function chatEvidenceFor(charId: string, worldId: string, chatId: number): ChatEvidence | null {
  if (!Number.isInteger(chatId) || chatId <= 0) return null;
  const row = one<ChatRow>(
    'SELECT id, channel, world_id, scope_id, author_char_id, author_name, text, at FROM chat WHERE id = ?',
    chatId,
  );
  if (!row || !isChatChannel(row.channel)) return null;
  if (row.channel === 'global') {
    // Visible to everyone.
  } else if (row.channel === 'local') {
    if (row.world_id !== worldId) return null;
  } else if (row.channel === 'guild') {
    if (row.scope_id !== guildIdForChar(charId)) return null;
  } else if (row.channel === 'party') {
    if (row.scope_id !== partyIdForChar(charId)) return null;
  }
  if (blockedPeerIds(charId).has(row.author_char_id)) return null;
  return { channel: row.channel, author: row.author_name, text: row.text, at: row.at };
}

export const CHAT_PAGE_SIZE = CHAT_HISTORY_LIMIT;
export const CHAT_HISTORY_PAGE_SIZE = CHAT_PAGE_SIZE;

export interface ChatPage {
  chat: ChatLineView[];
  lines: ChatLineView[];
  messages: ChatLineView[];
  entries: ChatLineView[];
  rows: ChatLineView[];
  total: number;
  chatTotal: number;
  pageSize: number;
  cursor: number | null;
  nextCursor: number | null;
}

function emptyChatPage(): ChatPage {
  return {
    chat: [],
    lines: [],
    messages: [],
    entries: [],
    rows: [],
    total: 0,
    chatTotal: 0,
    pageSize: CHAT_PAGE_SIZE,
    cursor: null,
    nextCursor: null,
  };
}

function chatPageCursorOf(before: unknown): number | null {
  if (before === null || before === undefined) return null;
  if (typeof before === 'number') {
    return Number.isInteger(before) && before > 0 ? before : null;
  }
  if (typeof before !== 'string') return null;
  const trimmed = before.trim();
  if (!trimmed) return null;
  const cut = trimmed.indexOf(':');
  const head = cut >= 0 ? trimmed.slice(0, cut) : trimmed;
  const id = Number(head);
  if (!Number.isInteger(id) || id <= 0) return null;
  return id;
}

function parseChatPageArgs(args: unknown[]): {
  charId: string;
  worldId?: string;
  channel: string;
  before: unknown;
} {
  const hasValidChannel = args.some((arg) => {
    if (typeof arg === 'string') return isChatChannel(arg);
    if (arg && typeof arg === 'object') {
      const channel = (arg as { channel?: unknown }).channel;
      return typeof channel === 'string' && isChatChannel(channel);
    }
    return false;
  });

  let charId: string | null = null;
  let worldId: string | undefined;
  let channel: string | null = null;
  let before: unknown = null;
  let beforeSet = false;

  for (const arg of args) {
    if (arg === null || arg === undefined) continue;
    if (typeof arg === 'object') {
      const record = arg as Record<string, unknown>;
      if (charId === null && typeof record.id === 'string') charId = record.id;
      else if (charId === null && typeof record.charId === 'string') charId = record.charId;
      if (worldId === undefined && typeof record.worldId === 'string') worldId = record.worldId;
      if (channel === null && typeof record.channel === 'string') channel = record.channel;
      if (!beforeSet && (typeof record.before === 'string' || typeof record.before === 'number')) {
        before = record.before;
        beforeSet = true;
      }
      continue;
    }
    if (typeof arg === 'string') {
      if (charId === null) {
        charId = arg;
        continue;
      }
      if (!hasValidChannel && channel === null) {
        channel = arg;
        continue;
      }
      if (isChatChannel(arg)) {
        channel = arg;
        continue;
      }
      if (worldId === undefined) {
        worldId = arg;
        continue;
      }
      if (!beforeSet) {
        before = arg;
        beforeSet = true;
      }
      continue;
    }
    if (typeof arg === 'number') {
      if (!beforeSet && charId !== null) {
        before = arg;
        beforeSet = true;
      }
    }
  }

  if (!charId) throw new HttpError(400, 'Character is required.', 'bad_input');
  if (!channel) channel = 'global';
  return { charId, worldId, channel, before: beforeSet ? before : null };
}

export function chatHistoryPage(...args: unknown[]): ChatPage {
  const { charId, worldId, channel, before } = parseChatPageArgs(args);
  if (!isChatChannel(channel)) throw new HttpError(400, 'Unknown chat channel.', 'unknown_channel');

  const char = loadCharacterOrThrow(charId);
  // A caller may only read their own world; a requested world that is not
  // theirs reads as empty rather than leaking another world's lines.
  if (channel === 'local' && worldId !== undefined && worldId !== char.worldId) {
    return emptyChatPage();
  }
  const blocked = blockedPeerIds(charId);
  const excluded = [...blocked];

  let scopeId: string | null = null;
  if (channel === 'guild') {
    const guildId = guildIdForChar(charId);
    if (!guildId) return emptyChatPage();
    scopeId = guildId;
  } else if (channel === 'party') {
    const partyId = partyIdForChar(charId);
    if (!partyId) return emptyChatPage();
    scopeId = partyId;
  }

  const cursor = chatPageCursorOf(before);
  const scopeParams: (string | number)[] = [];
  let where = '';
  if (channel === 'local') {
    where += ' AND world_id = ?';
    scopeParams.push(char.worldId);
  }
  if (channel === 'guild' || channel === 'party') {
    where += ' AND scope_id = ?';
    scopeParams.push(scopeId!);
  }

  const notInClause = excluded.length > 0 ? ` AND author_char_id NOT IN (${excluded.map(() => '?').join(', ')})` : '';
  const cursorClause = cursor ? ' AND id < ?' : '';

  const rows = all<ChatRow>(
    `SELECT id, channel, world_id, scope_id, author_char_id, author_name, text, at
       FROM chat
      WHERE channel = ? ${where}${notInClause}${cursorClause}
      ORDER BY id DESC
      LIMIT ?`,
    channel,
    ...scopeParams,
    ...excluded,
    ...(cursor ? [cursor] : []),
    CHAT_PAGE_SIZE,
  );

  const lines = rows.map((row) => ({
    id: row.id,
    channel: row.channel,
    author: row.author_name,
    text: row.text,
    at: row.at,
  }));

  const total =
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM chat WHERE channel = ? ${where}${notInClause}`,
      channel,
      ...scopeParams,
      ...excluded,
    )?.n ?? 0;

  const nextCursor = lines.length > 0 ? lines[lines.length - 1]!.id : null;
  return {
    chat: lines,
    lines,
    messages: lines,
    entries: lines,
    rows: lines,
    total,
    chatTotal: total,
    pageSize: CHAT_PAGE_SIZE,
    cursor: nextCursor,
    nextCursor,
  };
}

export const chatPage = chatHistoryPage;
export const chatHistory = chatHistoryPage;
export const chatLinesPage = chatHistoryPage;
export const chatMessagesPage = chatHistoryPage;

export function chatCursor(entry: unknown): number {
  if (typeof entry === 'number') return entry;
  if (entry && typeof entry === 'object') {
    const record = entry as Record<string, unknown>;
    if (typeof record.id === 'number') return record.id;
  }
  const parsed = Number(entry);
  return Number.isInteger(parsed) ? parsed : 0;
}

export const chatHistoryCursor = chatCursor;
export const chatLineCursor = chatCursor;
export const chatPageCursor = chatCursor;

export function chatTotal(...args: unknown[]): number {
  return chatHistoryPage(...args).total;
}

export const chatHistoryTotal = chatTotal;
export const chatCount = chatTotal;
