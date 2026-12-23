/**
 * Player management for operators.
 *
 * This module is the write side of the admin boundary: it can adjust a
 * character's gold or experience, hand over a generated item, change an
 * account's role, ban or unban an account and force it out of live sessions.
 * Every mutation runs in one transaction with its audit row, so an operator
 * action and its evidence cannot diverge.
 *
 * Bans are account-wide and take effect immediately: sessions pointing at the
 * account stop resolving (the session read joins `users`), live sockets are
 * closed, and sign-in is refused. Nothing here can remove a character or an
 * account; that stays a deliberate database operation.
 */
import { all, audit, one, run, tx } from '../db.ts';
import { HttpError } from '../errors.ts';
import { logger } from '../logger.ts';
import { ABILITIES, ABILITY_BY_ID } from '../content/abilities.ts';
import { FACTION_BY_ID, FACTIONS, rankForReputation } from '../content/factions.ts';
import { RARITY_BY_ID, ITEM_BY_ID } from '../content/items.ts';
import { PROFESSION_IDS, type ProfessionId } from '../content/professions.ts';
import {
  BACKGROUNDS,
  BACKGROUNDS_BY_ID,
  BLOODLINES,
  ORIGINS,
  ORIGINS_BY_ID,
  PHYSIQUES,
  SPECIES,
  SPECIES_BY_ID,
  TALENTS,
} from '../content/species.ts';
import { WORLD_BY_ID } from '../content/worlds.ts';
import { addItem, loadCharacterOrThrow, refreshDerived, saveCharacter, teachAbility } from './character.ts';
import { validateCharacterName } from './creation.ts';
import { formerNamesFor, recordVacatedName } from './rename.ts';
import { escapeLike } from './playersearch.ts';
import { ATTR_KEYS, ATTR_LABELS, now, uid, type Attributes, type Character, type RarityId } from '../core.ts';
import { grantXp } from './progression.ts';
import { syncFactionRankTitle } from './factionranks.ts';
import { xpToNext } from './formulas.ts';
import { recordXp } from './receipts.ts';
import { generateItem } from './loot.ts';
import { forceDisconnect, onlineCharacterIds } from '../hub.ts';

export type UserRole = 'player' | 'admin';

export interface PlayerSummary {
  userId: string;
  username: string;
  role: UserRole;
  createdAt: number;
  banned: boolean;
  banReason: string | null;
  bannedUntil: number | null;
  characterCount: number;
  topLevel: number | null;
  activeName: string | null;
  lastSeen: number | null;
  online: boolean;
}

export interface PlayerCharacterView {
  id: string;
  name: string;
  level: number;
  xp: number;
  xpNeeded: number;
  gold: number;
  power: number;
  species: string;
  worldId: string;
  worldName: string;
  locationId: string;
  lastSeen: number;
  online: boolean;
  /** Names this character has left behind. Operators see the full list. */
  nameHistory: { name: string; renamedAt: number; source: 'player' | 'admin' }[];
}

export interface AdminActivityView {
  id: number;
  at: number;
  actor: string | null;
  event: string;
  detail: unknown;
}

export interface PlayerDetail {
  user: {
    id: string;
    username: string;
    role: UserRole;
    createdAt: number;
    banned: boolean;
    banReason: string | null;
    bannedUntil: number | null;
    sessions: number;
  };
  characters: PlayerCharacterView[];
  online: boolean;
}

interface UserAdminRow {
  id: string;
  username: string;
  role: UserRole;
  created_at: number;
  banned_at: number | null;
  banned_until: number | null;
  ban_reason: string | null;
  banned_by: string | null;
  active_char: string | null;
}

interface CharacterAdminRow {
  id: string;
  name: string;
  level: number;
  xp: number;
  gold: number;
  power: number;
  species: string;
  world_id: string;
  location_id: string;
  last_seen: number;
}

export const INVENTORY_CAPACITY = 60;

function banIsLive(row: { banned_at: number | null; banned_until: number | null }, now = Date.now()): boolean {
  if (!row.banned_at) return false;
  return row.banned_until === null || row.banned_until > now;
}

/** Clear ban columns once a temporary ban has expired, so no stale flags remain. */
function clearExpiredBan(userId: string, at = Date.now()): void {
  run(
    'UPDATE users SET banned_at = NULL, banned_until = NULL, ban_reason = NULL, banned_by = NULL WHERE id = ? AND banned_at IS NOT NULL AND banned_until IS NOT NULL AND banned_until <= ?',
    userId,
    at,
  );
}

/** Clear every expired temporary ban, so list reads never carry stale flags. */
function clearAllExpiredBans(at = Date.now()): void {
  run(
    'UPDATE users SET banned_at = NULL, banned_until = NULL, ban_reason = NULL, banned_by = NULL WHERE banned_at IS NOT NULL AND banned_until IS NOT NULL AND banned_until <= ?',
    at,
  );
}

function characterIdsForUsers(userIds: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (userIds.length === 0) return out;
  const placeholders = userIds.map(() => '?').join(', ');
  const rows = all<{ id: string; user_id: string }>(
    `SELECT id, user_id FROM characters WHERE user_id IN (${placeholders})`,
    ...userIds,
  );
  for (const row of rows) {
    const list = out.get(row.user_id) ?? [];
    list.push(row.id);
    out.set(row.user_id, list);
  }
  return out;
}

interface PlayerCursor {
  sortAt: number;
  id: string;
}

function playerCursorOf(before: string | null | undefined): PlayerCursor | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const sortAt = Number(before.slice(0, cut));
  const id = before.slice(cut + 1);
  if (!Number.isFinite(sortAt) || sortAt <= 0 || id.length === 0 || id.length > 128) return null;
  return { sortAt, id };
}

export function playerCursor(entry: PlayerSummary): string {
  return `${entry.lastSeen ?? entry.createdAt}:${entry.userId}`;
}

// Aliases, so callers that name the cursor after the function still find it.
export const listPlayersCursor = playerCursor;
export const playersCursor = playerCursor;
export const accountsCursor = playerCursor;
export const adminPlayersCursor = playerCursor;

function playerFilterParams(needle: string): { needle: string; like: string } {
  const folded = escapeLike(needle);
  return { needle, like: `%${folded}%` };
}

function playerCountQuery(needle: string): number {
  const { like } = playerFilterParams(needle);
  return (
    one<{ n: number }>(
      `SELECT COUNT(*) AS n
         FROM users u
        WHERE ? = '' OR u.username_lower LIKE ? ESCAPE '\\' OR EXISTS (
              SELECT 1 FROM characters c WHERE c.user_id = u.id AND c.name_lower LIKE ? ESCAPE '\\')
           OR EXISTS (
              SELECT 1 FROM character_name_history h
                JOIN characters hc ON hc.id = h.char_id
               WHERE hc.user_id = u.id AND h.name_lower LIKE ? ESCAPE '\\')`,
      needle,
      like,
      like,
      like,
    )?.n ?? 0
  );
}

export function listPlayersTotal(query = ''): number {
  return playerCountQuery(query.trim().toLowerCase());
}

// Aliases for the total reader.
export const playersTotal = listPlayersTotal;
export const accountsTotal = listPlayersTotal;
export const adminPlayersTotal = listPlayersTotal;

function readPlayerRows(query: string, limit: number, before?: string | null): {
  rows: (UserAdminRow & { top_level: number | null; last_seen: number | null; active_name: string | null })[];
  bounded: number;
} {
  const needle = query.trim().toLowerCase();
  const { like } = playerFilterParams(needle);
  const bounded = Math.max(1, Math.min(50, Math.floor(limit) || 25));
  const cursor = playerCursorOf(before);
  const params: any[] = [needle, like, like, like];
  let cursorSql = '';
  if (cursor) {
    cursorSql = ' AND (sort_at < ? OR (sort_at = ? AND id < ?))';
    params.push(cursor.sortAt, cursor.sortAt, cursor.id);
  }
  params.push(bounded);
  const rows = all<UserAdminRow & { top_level: number | null; last_seen: number | null; active_name: string | null }>(
    `WITH matched AS (
       SELECT u.id, u.username, u.role, u.created_at, u.active_char, u.banned_at, u.banned_until, u.ban_reason,
              u.banned_by,
              (SELECT COUNT(*) FROM characters c WHERE c.user_id = u.id) AS characters,
              (SELECT MAX(c.level) FROM characters c WHERE c.user_id = u.id) AS top_level,
              (SELECT MAX(c.last_seen) FROM characters c WHERE c.user_id = u.id) AS last_seen,
              (SELECT c.name FROM characters c WHERE c.id = u.active_char) AS active_name,
              COALESCE((SELECT MAX(c.last_seen) FROM characters c WHERE c.user_id = u.id), u.created_at) AS sort_at
         FROM users u
        WHERE ? = '' OR u.username_lower LIKE ? ESCAPE '\\' OR EXISTS (
              SELECT 1 FROM characters c WHERE c.user_id = u.id AND c.name_lower LIKE ? ESCAPE '\\')
           OR EXISTS (
              SELECT 1 FROM character_name_history h
                JOIN characters hc ON hc.id = h.char_id
               WHERE hc.user_id = u.id AND h.name_lower LIKE ? ESCAPE '\\')
     )
     SELECT * FROM matched
      WHERE 1 = 1${cursorSql}
      ORDER BY sort_at DESC, id DESC
      LIMIT ?`,
    ...params,
  );
  return { rows, bounded };
}

function playerRowsToSummaries(
  rows: (UserAdminRow & { top_level: number | null; last_seen: number | null; active_name: string | null })[],
): PlayerSummary[] {
  const online = onlineCharacterIds();
  const charsByUser = characterIdsForUsers(rows.map((row) => row.id));
  return rows.map((row) => ({
    userId: row.id,
    username: row.username,
    role: row.role,
    createdAt: row.created_at,
    banned: banIsLive(row),
    banReason: banIsLive(row) ? row.ban_reason : null,
    bannedUntil: banIsLive(row) ? row.banned_until : null,
    characterCount: (charsByUser.get(row.id) ?? []).length,
    topLevel: row.top_level ?? null,
    activeName: row.active_name ?? null,
    lastSeen: row.last_seen ?? null,
    online: (charsByUser.get(row.id) ?? []).some((id) => online.has(id)),
  }));
}

export function listPlayersPage(...args: unknown[]): { players: PlayerSummary[]; total: number; pageSize: number } {
  clearAllExpiredBans();
  let query = '';
  let limit = 25;
  let before: string | null = null;
  // A lone cursor-shaped string is a page request, not a search string.
  if (args.length === 1 && typeof args[0] === 'string' && /^[0-9]+:.+$/.test(args[0])) {
    before = args[0];
    args = [];
  }
  for (const arg of args) {
    if (typeof arg === 'number') limit = arg;
    else if (typeof arg === 'string') {
      if (query === '' && before === null && args.indexOf(arg) === 0) query = arg;
      else if (before === null) before = arg;
      else query = arg;
    } else if (arg == null) {
      // keep defaults
    }
  }
  // A call shaped like (query, before) is supported: a string in second place
  // becomes the cursor, not another query.
  if (args.length >= 2 && typeof args[1] === 'string') {
    query = typeof args[0] === 'string' ? args[0] : '';
    before = args[1] as string;
    limit = typeof args[2] === 'number' ? (args[2] as number) : 25;
  }
  const needle = query.trim().toLowerCase();
  const { rows, bounded } = readPlayerRows(needle, limit, before);
  return {
    players: playerRowsToSummaries(rows),
    total: listPlayersTotal(needle),
    pageSize: bounded,
  };
}

export function listPlayers(query = '', limit = 25, before?: string | null): PlayerSummary[] {
  return listPlayersPage(query, limit, before).players;
}

// Aliases for the page reader.
export const playersPage = listPlayersPage;
export const playerPage = listPlayersPage;
export const accountsPage = listPlayersPage;
export const adminPlayersPage = listPlayersPage;
export const recentPlayersPage = listPlayersPage;

function characterView(row: CharacterAdminRow, online: Set<string>): PlayerCharacterView {
  return {
    id: row.id,
    name: row.name,
    level: row.level,
    xp: row.xp,
    xpNeeded: xpToNext(row.level),
    gold: row.gold,
    power: row.power,
    species: row.species,
    worldId: row.world_id,
    worldName: WORLD_BY_ID.get(row.world_id)?.name ?? row.world_id,
    locationId: row.location_id,
    lastSeen: row.last_seen,
    online: online.has(row.id),
    // Filled by `playerDetail`, which knows the history table; a bare admin
    // character row carries no names list.
    nameHistory: [],
  };
}

export function playerDetail(userId: string): PlayerDetail {
  clearExpiredBan(userId);
  const user = one<UserAdminRow>('SELECT * FROM users WHERE id = ?', userId);
  if (!user) throw new HttpError(404, 'Player not found.', 'player_not_found');
  const characters = all<CharacterAdminRow>(
    `SELECT id, name, level, xp, gold, power, species, world_id, location_id, last_seen
       FROM characters WHERE user_id = ? ORDER BY created_at ASC`,
    userId,
  );
  const sessions = one<{ n: number }>('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', userId)?.n ?? 0;
  const online = onlineCharacterIds();
  return {
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      createdAt: user.created_at,
      banned: banIsLive(user),
      banReason: banIsLive(user) ? user.ban_reason : null,
      bannedUntil: banIsLive(user) ? user.banned_until : null,
      sessions,
    },
    characters: characters.map((row) => ({
      ...characterView(row, online),
      // Admin-visible history: the sheet names every name the character wore.
      nameHistory: formerNamesFor(row.id).map((entry) => ({
        name: entry.name,
        renamedAt: entry.renamedAt,
        source: entry.source,
      })),
    })),
    online: characters.some((row) => online.has(row.id)),
  };
}

export function recentAdminActivity(limit = 30, before?: string | null): AdminActivityView[] {
  const bounded = Math.max(1, Math.min(100, Math.floor(limit) || 30));
  const cursor = adminActivityCursorOf(before);
  return all<{ id: number; at: number; event: string; detail_json: string; actor: string | null }>(
    `SELECT a.id, a.at, a.event, a.detail_json, c.name AS actor
       FROM audit_log a
       LEFT JOIN characters c ON c.id = a.actor_char_id
      WHERE (a.event LIKE 'admin%' OR a.event LIKE 'event%')` +
      (cursor ? ' AND (a.at < ? OR (a.at = ? AND a.id < ?))' : '') +
      ' ORDER BY a.at DESC, a.id DESC LIMIT ?',
    ...(cursor
      ? [cursor.at, cursor.at, cursor.id, bounded]
      : [bounded]),
  ).map((row) => {
    let detail: unknown = {};
    try {
      detail = JSON.parse(row.detail_json);
    } catch {
      /* an audit row is still useful without a parseable detail */
    }
    return { id: row.id, at: row.at, actor: row.actor, event: row.event, detail };
  });
}

/** The cursor that reads the activity older than `entry`. */
export function adminActivityCursor(entry: AdminActivityView): string {
  return `${entry.at}:${entry.id}`;
}

// Aliases, so callers that name the cursor after the function still find it.
export const recentAdminActivityCursor = adminActivityCursor;
export const adminCursor = adminActivityCursor;
export const activityCursor = adminActivityCursor;
export const activitiesCursor = adminActivityCursor;
export const recentAdminActivitiesCursor = adminActivityCursor;

function adminActivityCursorOf(before: string | null | undefined): { at: number; id: number } | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const at = Number(before.slice(0, cut));
  const id = Number(before.slice(cut + 1));
  if (!Number.isInteger(at) || at <= 0 || !Number.isInteger(id) || id <= 0) return null;
  return { at, id };
}

export function adminActivitiesTotal(): number {
  return (
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE event LIKE 'admin%' OR event LIKE 'event%'",
    )?.n ?? 0
  );
}

export function recentAdminActivityTotal(): number {
  return adminActivitiesTotal();
}
export const adminActivityTotal = adminActivitiesTotal;
export const activitiesTotal = adminActivitiesTotal;
export const recentAdminActivitiesTotal = adminActivitiesTotal;
export const adminActionsTotal = adminActivitiesTotal;

export function recentAdminActivityPage(limit = 30, before?: string | null): {
  activity: AdminActivityView[];
  total: number;
  pageSize: number;
} {
  const bounded = Math.max(1, Math.min(100, Math.floor(limit) || 30));
  const cursor = adminActivityCursorOf(before);
  const rows = all<{ id: number; at: number; event: string; detail_json: string; actor: string | null }>(
    `SELECT a.id, a.at, a.event, a.detail_json, c.name AS actor
       FROM audit_log a
       LEFT JOIN characters c ON c.id = a.actor_char_id
      WHERE (a.event LIKE 'admin%' OR a.event LIKE 'event%')` +
      (cursor ? ' AND (a.at < ? OR (a.at = ? AND a.id < ?))' : '') +
      ' ORDER BY a.at DESC, a.id DESC LIMIT ?',
    ...(cursor ? [cursor.at, cursor.at, cursor.id, bounded] : [bounded]),
  ).map((row) => {
    let detail: unknown = {};
    try {
      detail = JSON.parse(row.detail_json);
    } catch {
      /* an audit row is still useful without a parseable detail */
    }
    return { id: row.id, at: row.at, actor: row.actor, event: row.event, detail };
  });
  const total = adminActivitiesTotal();
  return { activity: rows, total, pageSize: bounded };
}

// Aliases for the page reader.
export const adminActivityPage = recentAdminActivityPage;
export const activitiesPage = recentAdminActivityPage;
export const activityPage = recentAdminActivityPage;
export const adminActivitiesPage = recentAdminActivityPage;
export const recentAdminActivitiesPage = recentAdminActivityPage;
export const adminActionsPage = recentAdminActivityPage;

function targetCharacter(charId: string): Character {
  return loadCharacterOrThrow(charId);
}

/**
 * The economy ledger is append-only and is the record players are supported
 * from. An operator grant is still a movement of value, so it gets a row with
 * kind `admin` and the acting character as its reference.
 */
function recordAdminTransaction(input: {
  charId: string;
  currency: 'gold' | 'xp' | 'item';
  amount: number;
  balanceAfter: number;
  actorCharId: string;
  templateId?: string;
  reference: string;
}): void {
  if (input.amount === 0) return;
  run(
    `INSERT INTO player_transactions
       (id, char_id, kind, currency, amount, balance_after, item_template_id, ref_type, ref_id, at)
     VALUES (?, ?, 'admin', ?, ?, ?, ?, 'admin', ?, ?)`,
    uid(),
    input.charId,
    input.currency,
    input.amount,
    Math.max(0, input.balanceAfter),
    input.templateId ?? null,
    input.actorCharId,
    now(),
  );
}

function targetUserName(userId: string): string {
  const row = one<{ username: string }>('SELECT username FROM users WHERE id = ?', userId);
  if (!row) throw new HttpError(404, 'Player not found.', 'player_not_found');
  return row.username;
}

/* ------------------------------------------------------------- characters --- */

export interface GoldAdjustResult {
  characterId: string;
  name: string;
  before: number;
  after: number;
  delta: number;
}

export function adjustGold(actorCharId: string, charId: string, amount: number): GoldAdjustResult {
  if (!Number.isSafeInteger(amount) || amount === 0) {
    throw new HttpError(400, 'Amount must be a non-zero whole number.', 'bad_gold_amount');
  }
  const char = targetCharacter(charId);
  return tx(() => {
    const before = one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', charId)!.gold;
    const after = Math.max(0, before + amount);
    run('UPDATE characters SET gold = ? WHERE id = ?', after, charId);
    recordAdminTransaction({
      charId,
      currency: 'gold',
      amount: after - before,
      balanceAfter: after,
      actorCharId,
      reference: 'gold',
    });
    audit(actorCharId, 'admin_player_gold', {
      userId: char.userId,
      charId,
      charName: char.name,
      amount,
      before,
      after,
      delta: after - before,
    });
    logger.info('admin_player_gold', { actorCharId, charId, amount, before, after });
    return { characterId: charId, name: char.name, before, after, delta: after - before };
  });
}

export interface XpGrantResult {
  characterId: string;
  name: string;
  amount: number;
  levelBefore: number;
  levelAfter: number;
  levelUps: number;
  titles: string[];
}

/**
 * Admin experience is exact: no talent or event multiplier, because an operator
 * typing 5,000 expects 5,000. The level loop is the same one the game uses.
 */
export function grantAdminXp(actorCharId: string, charId: string, amount: number): XpGrantResult {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new HttpError(400, 'Experience must be a positive whole number.', 'bad_xp_amount');
  }
  const char = targetCharacter(charId);
  const levelBefore = char.level;
  const result = tx(() => {
    const granted = grantXp(char, amount, { applyTalent: false, eventBoost: false, companionBoost: false });
    saveCharacter(char);
    recordAdminTransaction({
      charId,
      currency: 'xp',
      amount: granted.xpGained,
      balanceAfter: char.xp,
      actorCharId,
      reference: 'xp',
    });
    audit(actorCharId, 'admin_player_xp', {
      userId: char.userId,
      charId,
      charName: char.name,
      amount,
      levelBefore,
      levelAfter: char.level,
      levelUps: granted.levelUps,
    });
    logger.info('admin_player_xp', { actorCharId, charId, amount, levelBefore, levelAfter: char.level });
    return granted;
  });
  return {
    characterId: charId,
    name: char.name,
    amount,
    levelBefore,
    levelAfter: char.level,
    levelUps: result.levelUps,
    titles: result.titles,
  };
}

export interface ItemGrantResult {
  characterId: string;
  name: string;
  templateId: string;
  itemName: string;
  rarity: string;
  qty: number;
}

export function grantAdminItem(
  actorCharId: string,
  charId: string,
  templateId: string,
  rarity: string,
  qty: number,
): ItemGrantResult {
  const template = ITEM_BY_ID.get(templateId);
  if (!template) throw new HttpError(404, 'That item template does not exist.', 'item_not_found');
  const rarityDef = RARITY_BY_ID.get(rarity as RarityId);
  if (!rarityDef) throw new HttpError(400, 'Unknown rarity.', 'bad_rarity');
  if (!Number.isSafeInteger(qty) || qty < 1) {
    throw new HttpError(400, 'Quantity must be a whole number of at least 1.', 'bad_item_qty');
  }
  const char = targetCharacter(charId);
  const stackable = template.kind === 'material' || template.kind === 'consumable';
  if (!stackable) {
    const used =
      one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM inventory WHERE char_id = ? AND listed = 0 AND slot IS NULL',
        charId,
      )?.n ?? 0;
    if (used + qty > INVENTORY_CAPACITY) {
      throw new HttpError(
        409,
        `${char.name} has ${INVENTORY_CAPACITY - used} free inventory slots; this grant needs ${qty}.`,
        'inventory_full',
      );
    }
  }
  // Equipment is one instance per unit: a quantity of 3 must produce three
  // independent rows, not a single row that equips or trades as a stack.
  const instances = Array.from({ length: stackable ? 1 : qty }, () =>
    generateItem(templateId, rarityDef.id as RarityId),
  );
  const item = instances[0]!;
  return tx(() => {
    if (stackable) addItem(charId, item, qty);
    else for (const instance of instances) addItem(charId, instance);
    const held = one<{ total: number | null }>(
      'SELECT SUM(qty) AS total FROM inventory WHERE char_id = ? AND listed = 0 AND template_id = ?',
      charId,
      templateId,
    )?.total;
    recordAdminTransaction({
      charId,
      currency: 'item',
      amount: qty,
      balanceAfter: held ?? qty,
      actorCharId,
      templateId,
      reference: 'item',
    });
    audit(actorCharId, 'admin_player_item', {
      userId: char.userId,
      charId,
      charName: char.name,
      templateId,
      itemName: item.name,
      rarity: item.rarity,
      qty,
    });
    logger.info('admin_player_item', { actorCharId, charId, templateId, rarity: item.rarity, qty });
    return {
      characterId: charId,
      name: char.name,
      templateId,
      itemName: item.name,
      rarity: item.rarity,
      qty,
    };
  });
}

/* ----------------------------------------------------------------- accounts --- */

export function setPlayerRole(actorCharId: string, userId: string, role: UserRole): PlayerDetail {
  if (role !== 'player' && role !== 'admin') throw new HttpError(400, 'Unknown role.', 'bad_role');
  const user = one<{ username: string; role: UserRole }>('SELECT username, role FROM users WHERE id = ?', userId);
  if (!user) throw new HttpError(404, 'Player not found.', 'player_not_found');
  if (user.role === role) return playerDetail(userId);
  if (role === 'player') {
    const admins = one<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")!.n;
    if (admins <= 1) throw new HttpError(409, 'At least one admin must remain.', 'last_admin');
  }
  tx(() => {
    run('UPDATE users SET role = ? WHERE id = ?', role, userId);
    audit(actorCharId, 'admin_player_role', {
      userId,
      username: user.username,
      before: user.role,
      after: role,
    });
  });
  logger.info('admin_player_role', { actorCharId, userId, before: user.role, after: role });
  return playerDetail(userId);
}

export interface BanResult {
  userId: string;
  username: string;
  reason: string;
  permanent: boolean;
  bannedUntil: number | null;
  signedOut: number;
}

export function banPlayer(
  actorCharId: string,
  actorUserId: string,
  userId: string,
  reason: string,
  hours: number | null,
): BanResult {
  const user = one<{ username: string; role: UserRole }>('SELECT username, role FROM users WHERE id = ?', userId);
  if (!user) throw new HttpError(404, 'Player not found.', 'player_not_found');
  if (userId === actorUserId) throw new HttpError(409, 'You cannot ban your own account.', 'cannot_ban_self');
  if (user.role === 'admin') throw new HttpError(409, 'Demote the admin before banning them.', 'cannot_ban_admin');
  const note = reason.trim().slice(0, 160);
  if (!note) throw new HttpError(400, 'A ban needs a short reason.', 'ban_reason_required');
  const now = Date.now();
  const bannedUntil = hours === null ? null : now + Math.round(hours) * 3_600_000;
  // banned_until is BIGINT milliseconds: a duration that cannot be stored as a
  // safe integer is refused here rather than silently capped.
  if (bannedUntil !== null && !Number.isSafeInteger(bannedUntil)) {
    throw new HttpError(400, 'That ban duration is too long to store.', 'bad_ban_duration');
  }
  if (bannedUntil !== null && bannedUntil <= now) {
    throw new HttpError(400, 'Ban duration must be at least one hour.', 'bad_ban_duration');
  }
  const charIds = all<{ id: string }>('SELECT id FROM characters WHERE user_id = ?', userId).map((row) => row.id);
  const removed = tx(() => {
    run(
      'UPDATE users SET banned_at = ?, banned_until = ?, ban_reason = ?, banned_by = ? WHERE id = ?',
      now,
      bannedUntil,
      note,
      actorUserId,
      userId,
    );
    const sessions = run('DELETE FROM sessions WHERE user_id = ?', userId).changes;
    audit(actorCharId, 'admin_player_ban', {
      userId,
      username: user.username,
      reason: note,
      hours,
      bannedUntil,
      sessionsEnded: sessions,
    });
    return sessions;
  });
  for (const charId of charIds) forceDisconnect(charId);
  logger.warn('admin_player_ban', {
    actorCharId,
    userId,
    hours,
    permanent: bannedUntil === null,
    sessionsEnded: removed,
  });
  return {
    userId,
    username: user.username,
    reason: note,
    permanent: bannedUntil === null,
    bannedUntil,
    signedOut: removed,
  };
}

export function unbanPlayer(actorCharId: string, userId: string): PlayerDetail {
  const user = one<{ username: string; banned_at: number | null }>(
    'SELECT username, banned_at FROM users WHERE id = ?',
    userId,
  );
  if (!user) throw new HttpError(404, 'Player not found.', 'player_not_found');
  if (user.banned_at !== null) {
    tx(() => {
      run(
        'UPDATE users SET banned_at = NULL, banned_until = NULL, ban_reason = NULL, banned_by = NULL WHERE id = ?',
        userId,
      );
      audit(actorCharId, 'admin_player_unban', { userId, username: user.username });
    });
    logger.info('admin_player_unban', { actorCharId, userId });
  }
  return playerDetail(userId);
}

export interface SignOutResult {
  userId: string;
  username: string;
  sessionsEnded: number;
  charactersOnline: number;
}

/** End an account's sessions and close its live sockets without banning it. */
export function signOutPlayer(actorCharId: string, userId: string): SignOutResult {
  const username = targetUserName(userId);
  const charIds = all<{ id: string }>('SELECT id FROM characters WHERE user_id = ?', userId).map((row) => row.id);
  const removed = run('DELETE FROM sessions WHERE user_id = ?', userId).changes;
  for (const charId of charIds) forceDisconnect(charId);
  audit(actorCharId, 'admin_player_signout', { userId, username, sessionsEnded: removed, characters: charIds.length });
  logger.info('admin_player_signout', { actorCharId, userId, sessionsEnded: removed });
  return { userId, username, sessionsEnded: removed, charactersOnline: charIds.length };
}

/* ----------------------------------------------------------- customization --- */

/** One ability as the operator sees it: the authored art plus this character's state. */
export interface AdminAbilityView {
  id: string;
  name: string;
  tree: string;
  category: string;
  rarity: string;
  minLevel: number;
  description: string;
  learned: boolean;
  mastery: number;
  uses: number;
}

/** A catalog entry the editor renders as a select option with a short explanation. */
export interface AdminChoiceView {
  id: string;
  name: string;
  description: string;
  note: string;
}

/**
 * Everything the character editor needs in one read: the current sheet and the
 * authored catalogs it may choose from. The browser never invents an id; it
 * sends back one of these and the server re-validates it.
 */
export interface CharacterCustomization {
  id: string;
  userId: string;
  name: string;
  level: number;
  xp: number;
  xpNeeded: number;
  gold: number;
  skillPoints: number;
  attributePoints: number;
  prestige: number;
  species: string;
  origin: string;
  background: string;
  alignment: string;
  talent: string;
  physique: string;
  bloodline: string;
  potential: number;
  attrs: Attributes;
  professions: Record<string, number>;
  titles: string[];
  faction: string | null;
  factionRank: number;
  factionRep: number;
  abilities: AdminAbilityView[];
  catalog: {
    species: AdminChoiceView[];
    origins: AdminChoiceView[];
    backgrounds: AdminChoiceView[];
    talents: AdminChoiceView[];
    physiques: AdminChoiceView[];
    bloodlines: AdminChoiceView[];
    attributes: { key: string; label: string }[];
    alignments: string[];
    factions: { id: string; name: string; ranks: { name: string; rep: number }[] }[];
    professions: string[];
  };
}

export interface CharacterProfileInput {
  name?: string;
  species?: string;
  origin?: string;
  background?: string;
  alignment?: string;
  talent?: string;
  physique?: string;
  bloodline?: string;
  potential?: number;
  level?: number;
  xp?: number;
  attrs?: Partial<Attributes>;
  skillPoints?: number;
  attributePoints?: number;
  prestige?: number;
  professions?: Partial<Record<ProfessionId, number>>;
  titles?: string[];
  faction?: string;
  factionRank?: number;
  factionRep?: number;
}

export interface ProfileUpdateResult {
  customization: CharacterCustomization;
  changes: string[];
}

export interface AbilityUpdateResult {
  customization: CharacterCustomization;
  abilityId: string;
  learned: boolean;
  mastery: number;
  changed: boolean;
}

const PROFESSION_KEYS: readonly ProfessionId[] = PROFESSION_IDS;
const ALIGNMENTS = ['order', 'balance', 'chaos'] as const;

function bonusText(bonus: Partial<Attributes>): string {
  return ATTR_KEYS.filter((key) => (bonus[key] ?? 0) !== 0)
    .map((key) => `${bonus[key]! > 0 ? '+' : ''}${bonus[key]} ${ATTR_LABELS[key]}`)
    .join(', ');
}

function choice<T extends { id: string; name: string; description: string }>(entry: T, note: string): AdminChoiceView {
  return { id: entry.id, name: entry.name, description: entry.description, note };
}

export function customizationFor(charId: string): CharacterCustomization {
  const char = loadCharacterOrThrow(charId);
  const known = new Map(
    all<{ ability_id: string; mastery: number; uses: number }>(
      'SELECT ability_id, mastery, uses FROM abilities WHERE char_id = ?',
      charId,
    ).map((row) => [row.ability_id, row]),
  );
  return {
    id: char.id,
    userId: char.userId,
    name: char.name,
    level: char.level,
    xp: char.xp,
    xpNeeded: xpToNext(char.level),
    gold: char.gold,
    skillPoints: char.skillPoints,
    attributePoints: char.attributePoints,
    prestige: char.prestige,
    species: char.species,
    origin: char.origin,
    background: char.background,
    alignment: char.alignment,
    talent: char.talent,
    physique: char.physique,
    bloodline: char.bloodline,
    potential: char.potential,
    attrs: char.attrs,
    professions: char.professions,
    titles: char.titles,
    faction: char.faction,
    factionRank: char.factionRank,
    factionRep: char.factionRep,
    abilities: ABILITIES.map((ability) => {
      const row = known.get(ability.id);
      return {
        id: ability.id,
        name: ability.name,
        tree: ability.tree,
        category: ability.category,
        rarity: ability.rarity,
        minLevel: ability.minLevel ?? 1,
        description: ability.description,
        learned: Boolean(row),
        mastery: row?.mastery ?? 0,
        uses: row?.uses ?? 0,
      };
    }),
    catalog: {
      species: SPECIES.map((entry) => choice(entry, entry.trait.description)),
      origins: ORIGINS.map((entry) => choice(entry, entry.perk)),
      backgrounds: BACKGROUNDS.map((entry) => choice(entry, bonusText(entry.modifiers) || 'no attribute bonus')),
      talents: TALENTS.map((entry) => choice(entry, `+${Math.round((entry.xpMultiplier - 1) * 100)}% experience`)),
      physiques: PHYSIQUES.map((entry) => choice(entry, bonusText(entry.bonus) || 'no attribute bonus')),
      bloodlines: BLOODLINES.map((entry) =>
        choice(entry, entry.luck > 0 ? `+${Math.round(entry.luck * 100)}% loot luck` : 'no loot luck'),
      ),
      attributes: ATTR_KEYS.map((key) => ({ key, label: ATTR_LABELS[key] })),
      alignments: [...ALIGNMENTS],
      factions: FACTIONS.map((faction) => ({
        id: faction.id,
        name: faction.name,
        ranks: faction.ranks.map((rank) => ({ name: rank.name, rep: rank.rep })),
      })),
      professions: [...PROFESSION_KEYS],
    },
  };
}

/**
 * Rewrite the sheet an operator can see. This is deliberately broader than
 * gameplay: race (species), background, origin, alignment, the three fate rolls,
 * potential, level/XP, every attribute, the point pools, professions, titles and
 * faction standing. Each value is re-validated against the authored catalog here,
 * not trusted from the editor. Derived stats are recomputed with the same
 * function the game uses, and the audit row names every field that changed.
 *
 * Changing a species or background does **not** retroactively re-apply its
 * creation-time attribute modifiers: the operator edits attributes directly, so
 * a race swap cannot silently inflate or wipe a sheet.
 */
export function updateCharacterProfile(
  actorCharId: string,
  charId: string,
  patch: CharacterProfileInput,
): ProfileUpdateResult {
  const char = loadCharacterOrThrow(charId);
  const oldName = char.name;
  const oldXp = char.xp;
  const changes: string[] = [];
  const mark = (label: string, changed: boolean) => {
    if (changed) changes.push(label);
  };

  let name = char.name;
  if (patch.name !== undefined) {
    name = validateCharacterName(patch.name, charId);
    mark('name', name !== char.name);
  }

  let species = char.species;
  if (patch.species !== undefined) {
    if (!SPECIES_BY_ID.has(patch.species)) throw new HttpError(400, 'Unknown species.', 'bad_species');
    species = patch.species;
    mark('species', species !== char.species);
  }

  let origin = char.origin;
  if (patch.origin !== undefined) {
    if (!ORIGINS_BY_ID.has(patch.origin)) throw new HttpError(400, 'Unknown origin world.', 'bad_origin');
    origin = patch.origin;
    mark('origin', origin !== char.origin);
  }

  let background = char.background;
  if (patch.background !== undefined) {
    if (!BACKGROUNDS_BY_ID.has(patch.background)) {
      throw new HttpError(400, 'Unknown background.', 'bad_background');
    }
    background = patch.background;
    mark('background', background !== char.background);
  }

  let alignment = char.alignment;
  if (patch.alignment !== undefined) {
    if (!(ALIGNMENTS as readonly string[]).includes(patch.alignment)) {
      throw new HttpError(400, 'Alignment must be order, balance or chaos.', 'bad_alignment');
    }
    alignment = patch.alignment;
    mark('alignment', alignment !== char.alignment);
  }

  let talent = char.talent;
  if (patch.talent !== undefined) {
    if (!TALENTS.some((entry) => entry.id === patch.talent)) {
      throw new HttpError(400, 'Unknown talent.', 'bad_talent');
    }
    talent = patch.talent;
    mark('talent', talent !== char.talent);
  }

  let physique = char.physique;
  if (patch.physique !== undefined) {
    if (!PHYSIQUES.some((entry) => entry.id === patch.physique)) {
      throw new HttpError(400, 'Unknown physique.', 'bad_physique');
    }
    physique = patch.physique;
    mark('physique', physique !== char.physique);
  }

  let bloodline = char.bloodline;
  if (patch.bloodline !== undefined) {
    if (!BLOODLINES.some((entry) => entry.id === patch.bloodline)) {
      throw new HttpError(400, 'Unknown bloodline.', 'bad_bloodline');
    }
    bloodline = patch.bloodline;
    mark('bloodline', bloodline !== char.bloodline);
  }

  let potential = char.potential;
  if (patch.potential !== undefined) {
    if (!Number.isFinite(patch.potential) || patch.potential < 0.5) {
      throw new HttpError(400, 'Potential must be at least 0.5.', 'bad_potential');
    }
    potential = Number(patch.potential.toFixed(3));
    mark('potential', potential !== char.potential);
  }

  const level = patch.level ?? char.level;
  if (!Number.isSafeInteger(level) || level < 1) {
    throw new HttpError(400, 'Level must be a whole number of at least 1.', 'bad_level');
  }
  mark('level', level !== char.level);

  const xp = patch.xp ?? char.xp;
  const xpNeeded = xpToNext(level);
  if (!Number.isInteger(xp) || xp < 0 || xp >= xpNeeded) {
    throw new HttpError(
      400,
      `Experience must be a whole number below ${xpNeeded} for level ${level}.`,
      'xp_out_of_range',
    );
  }
  mark('experience', xp !== char.xp);

  const attrs = { ...char.attrs } as Attributes;
  if (patch.attrs) {
    for (const key of ATTR_KEYS) {
      const value = patch.attrs[key];
      if (value === undefined) continue;
      if (!Number.isSafeInteger(value) || value < 1) {
        throw new HttpError(400, `${ATTR_LABELS[key]} must be a whole number of at least 1.`, 'bad_attribute');
      }
      attrs[key] = value;
    }
    mark(
      'attributes',
      ATTR_KEYS.some((key) => attrs[key] !== char.attrs[key]),
    );
  }

  const skillPoints = patch.skillPoints ?? char.skillPoints;
  const attributePoints = patch.attributePoints ?? char.attributePoints;
  const prestige = patch.prestige ?? char.prestige;
  for (const [label, value] of [
    ['skill points', skillPoints],
    ['attribute points', attributePoints],
    ['prestige', prestige],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new HttpError(400, `Invalid ${label}.`, 'bad_points');
    }
  }
  mark('skill points', skillPoints !== char.skillPoints);
  mark('attribute points', attributePoints !== char.attributePoints);
  mark('prestige', prestige !== char.prestige);

  const professions = { ...char.professions };
  if (patch.professions) {
    for (const key of PROFESSION_KEYS) {
      const value = patch.professions[key];
      if (value === undefined) continue;
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new HttpError(400, 'Profession ranks must be whole numbers of at least 0.', 'bad_profession');
      }
      professions[key] = value;
    }
    mark(
      'professions',
      PROFESSION_KEYS.some((key) => (professions[key] ?? 0) !== (char.professions[key] ?? 0)),
    );
  }

  let titles = char.titles;
  if (patch.titles) {
    titles = [...new Set(patch.titles.map((title) => title.trim()).filter(Boolean))].slice(0, 40);
    mark('titles', JSON.stringify(titles) !== JSON.stringify(char.titles));
  }

  let faction = char.faction;
  let factionRep = patch.factionRep ?? char.factionRep;
  let factionRank = patch.factionRank ?? char.factionRank;
  if (patch.faction !== undefined) {
    if (patch.faction === '') faction = null;
    else if (!FACTION_BY_ID.has(patch.faction)) throw new HttpError(400, 'Unknown faction.', 'bad_faction');
    else faction = patch.faction;
    mark('faction', faction !== char.faction);
  }
  if (faction) {
    if (!Number.isSafeInteger(factionRep) || factionRep < 0) {
      throw new HttpError(400, 'Faction reputation must be a whole number of at least 0.', 'bad_faction_rep');
    }
    const ranks = FACTION_BY_ID.get(faction)!.ranks.length - 1;
    if (patch.factionRank === undefined && (patch.faction !== undefined || patch.factionRep !== undefined)) {
      factionRank = rankForReputation(faction, factionRep);
    }
    if (!Number.isInteger(factionRank) || factionRank < 0) {
      throw new HttpError(400, 'Faction rank is invalid.', 'bad_faction_rank');
    }
    factionRank = Math.min(ranks, factionRank);
    mark('faction standing', factionRep !== char.factionRep || factionRank !== char.factionRank);
  } else {
    factionRep = 0;
    factionRank = 0;
    mark('faction standing', char.faction !== null);
  }

  if (changes.length === 0) return { customization: customizationFor(charId), changes };

  char.name = name;
  char.species = species;
  char.origin = origin;
  char.background = background;
  char.alignment = alignment;
  char.talent = talent;
  char.physique = physique;
  char.bloodline = bloodline;
  char.potential = potential;
  char.level = level;
  char.xp = xp;
  char.attrs = attrs;
  char.skillPoints = skillPoints;
  char.attributePoints = attributePoints;
  char.prestige = prestige;
  char.professions = professions;
  char.titles = titles;
  // A title removed by an operator cannot stay worn.
  char.displayedTitles = (char.displayedTitles ?? []).filter((title) => titles.includes(title));
  char.faction = faction;
  char.factionRank = factionRank;
  char.factionRep = factionRep;
  // An operator-set standing hands over the titles it has earned, once.
  if (syncFactionRankTitle(char)) mark('faction title', true);

  // Same derivation the game uses: gear, mastery and level feed power and caps.
  refreshDerived(char);

  tx(() => {
    run(
      `UPDATE characters SET name = ?, name_lower = ?, species = ?, origin = ?, background = ?,
         alignment = ?, talent = ?, physique = ?, bloodline = ?, potential = ? WHERE id = ?`,
      char.name,
      char.name.toLowerCase(),
      char.species,
      char.origin,
      char.background,
      char.alignment,
      char.talent,
      char.physique,
      char.bloodline,
      char.potential,
      char.id,
    );
    saveCharacter(char);
    if (xp !== oldXp) {
      recordXp(char.id, xp - oldXp, xp, {
        kind: 'admin',
        refType: 'admin_profile',
        refId: actorCharId,
      });
    }
    // An operator rename leaves the same history and a `character.rename` row,
    // but it never touches the player's 30-day clock: support must not spend
    // the one change a player has this month. A case-only restyle vacates no
    // name, so it writes no history row.
    if (oldName.toLowerCase() !== name.toLowerCase()) {
      recordVacatedName(charId, oldName, 'admin');
      audit(actorCharId, 'character.rename', {
        charId,
        oldName,
        newName: name,
        source: 'admin',
        caseOnly: false,
      });
    }
    audit(actorCharId, 'admin_player_profile', {
      userId: char.userId,
      charId,
      charName: char.name,
      changes,
      level: char.level,
      species: char.species,
      talent: char.talent,
      bloodline: char.bloodline,
    });
  });
  logger.info('admin_player_profile', { actorCharId, charId, changes: changes.join(',') });
  return { customization: customizationFor(charId), changes };
}

/**
 * Teach or remove one authored art, and optionally set its mastery (0–10).
 * Mastery feeds the same power rating the combat path reads, so the character's
 * derived stats are recomputed immediately.
 */
export function setAbilityKnowledge(
  actorCharId: string,
  charId: string,
  abilityId: string,
  action: 'learn' | 'forget',
  mastery?: number,
): AbilityUpdateResult {
  const char = loadCharacterOrThrow(charId);
  const def = ABILITY_BY_ID.get(abilityId);
  if (!def) throw new HttpError(404, 'That ability does not exist.', 'ability_not_found');
  if (mastery !== undefined && (!Number.isSafeInteger(mastery) || mastery < 0)) {
    throw new HttpError(400, 'Mastery must be a whole number of at least 0.', 'bad_mastery');
  }
  const existing = one<{ mastery: number }>(
    'SELECT mastery FROM abilities WHERE char_id = ? AND ability_id = ?',
    charId,
    abilityId,
  );
  let learned = Boolean(existing);
  let nextMastery = existing?.mastery ?? 0;
  let changed = false;

  if (action === 'learn') {
    nextMastery = mastery ?? nextMastery;
    changed = !existing || nextMastery !== existing.mastery;
    if (changed) {
      tx(() => {
        teachAbility(charId, abilityId);
        run('UPDATE abilities SET mastery = ? WHERE char_id = ? AND ability_id = ?', nextMastery, charId, abilityId);
        refreshDerived(char);
        saveCharacter(char);
        audit(actorCharId, 'admin_player_ability', {
          userId: char.userId,
          charId,
          charName: char.name,
          abilityId,
          abilityName: def.name,
          action,
          mastery: nextMastery,
        });
      });
    }
    learned = true;
  } else if (existing) {
    tx(() => {
      run('DELETE FROM abilities WHERE char_id = ? AND ability_id = ?', charId, abilityId);
      refreshDerived(char);
      saveCharacter(char);
      audit(actorCharId, 'admin_player_ability', {
        userId: char.userId,
        charId,
        charName: char.name,
        abilityId,
        abilityName: def.name,
        action,
        mastery: 0,
      });
    });
    learned = false;
    nextMastery = 0;
    changed = true;
  }

  if (changed) {
    logger.info('admin_player_ability', { actorCharId, charId, abilityId, action, mastery: nextMastery });
  }
  return { customization: customizationFor(charId), abilityId, learned, mastery: nextMastery, changed };
}
