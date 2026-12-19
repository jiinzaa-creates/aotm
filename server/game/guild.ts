/**
 * Guilds: creation, invitations, ranks and permissions, the treasury and bank,
 * shared missions and permanent upgrades.
 *
 * The caller's character is always the actor; every id in a request is only a
 * target. Permissions come from the roster (`guilds.leader_char_id` is the
 * leader, never a rank on a row), and gold, items and mission progress move in
 * the same transaction as the change they belong to. A guild is a single row
 * with a cascade behind it, so disbanding cannot leave a bank, a mission or an
 * invitation pointing at nothing.
 */
import { randomUUID } from 'node:crypto';
import { all, one, run, tx } from '../db.ts';
import { HttpError } from '../http.ts';
import type { Character } from '../core.ts';
import { RARITY_BY_ID } from '../content/items.ts';
import { sendToChar } from '../hub.ts';
import { avatarsFor, type AvatarView } from './avatar.ts';
import { activeCompanionsFor, type CompanionChipView } from './companions.ts';
import { prestigePips, type PrestigePip } from '../content/prestige.ts';
import { isReservedName, isUniqueViolation, normalizeGuildName } from './names.ts';

function titlesOf(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}
import { settleForDisband } from './expeditions.ts';
import { awardFor } from './achievements.ts';
import { clearNotice, notify, resolveNotice } from '../notices.ts';
import { blockedPeerIds, pairBlocked } from './blocks.ts';
import { isPassOnlyItem } from '../content/pass.ts';
import { addItem, parseItem, removeItem, spendGold } from './character.ts';
import {
  GUILD_ACTIVE_MISSIONS,
  GUILD_BASE_MEMBER_LIMIT,
  GUILD_CREATE_COST,
  GUILD_INVITE_TTL_MS,
  GUILD_MAX_MEMBER_LIMIT,
  GUILD_MISSIONS,
  GUILD_MISSION_BY_KEY,
  GUILD_RANK_BY_ID,
  GUILD_UPGRADES,
  GUILD_UPGRADE_BY_KEY,
  guildLevelFor,
  guildUpgradeCost,
  nextGuildLevel,
  type GuildMemberRank,
  type GuildMissionDef,
  type GuildMissionMetric,
  type GuildPermission,
} from '../content/guilds.ts';

export interface GuildRow {
  id: string;
  name: string;
  name_lower: string;
  tag: string;
  tag_lower: string;
  motto: string;
  announcement: string;
  announcement_by: string | null;
  announcement_at: number | null;
  leader_char_id: string;
  treasury: number;
  xp: number;
  member_limit: number;
  created_at: number;
  updated_at: number;
}

export interface GuildMemberView {
  charId: string;
  name: string;
  level: number;
  /** Journeys begun, and the pips the roster draws from one helper. */
  prestige: number;
  pips: PrestigePip[];
  species: string;
  rank: GuildMemberRank | 'leader';
  rankName: string;
  leader: boolean;
  contributedGold: number;
  contributedXp: number;
  joinedAt: number;
  /** Look for the roster row: species palette plus equipped cosmetics. */
  avatar: AvatarView;
  /** The companion walking beside this member, name and bond only. */
  companion: CompanionChipView | null;
}

export interface GuildMissionView {
  key: string;
  name: string;
  description: string;
  metric: GuildMissionMetric;
  progress: number;
  target: number;
  status: 'active' | 'complete';
  xp: number;
  gold: number;
}

export interface GuildUpgradeView {
  key: string;
  name: string;
  description: string;
  level: number;
  maxLevel: number;
  nextCost: number | null;
  effectText: string;
}

export interface GuildBankItemView {
  id: string;
  name: string;
  kind: string;
  rarity: string;
  rarityColor: string;
  tier: number;
  icon: string;
  qty: number;
  depositedByName: string | null;
  depositedAt: number;
}

export type GuildLogAction =
  | 'deposit'
  | 'withdraw'
  | 'gold_deposit'
  | 'gold_spend'
  | 'founded'
  | 'member_join'
  | 'member_leave'
  | 'member_kick'
  | 'member_rank'
  | 'member_transfer';

export interface GuildBankLogView {
  seq: number;
  id: string;
  charName: string;
  action: GuildLogAction;
  detail: string;
  amount: number;
  at: number;
}

export interface GuildBankLogPage {
  entries: GuildBankLogView[];
  total: number;
  pageSize: number;
}

export interface GuildInviteView {
  id: string;
  guildId: string;
  guildName: string;
  guildTag: string;
  inviterName: string;
  members: number;
  memberLimit: number;
  createdAt: number;
  expiresAt: number;
}

/** A pending invitation as the inviting guild sees it: who has not answered. */
export interface GuildPendingInviteView {
  id: string;
  inviteeName: string;
  createdAt: number;
  expiresAt: number;
}

export interface GuildView {
  id: string;
  name: string;
  tag: string;
  motto: string;
  announcement: { text: string; byName: string | null; at: number } | null;
  leaderCharId: string | null;
  leaderName: string;
  treasury: number;
  xp: number;
  level: number;
  levelXp: number;
  nextLevelXp: number | null;
  memberCount: number;
  memberLimit: number;
  bankSlotsUsed: number;
  bankSlotLimit: number;
  rank: GuildMemberRank | 'leader';
  permissions: GuildPermission[];
  members: GuildMemberView[];
  missions: GuildMissionView[];
  upgrades: GuildUpgradeView[];
  bank: GuildBankItemView[];
  log: GuildBankLogView[];
  /** Every movement the guild has logged, so the panel can say how many are left. */
  logTotal: number;
  logPageSize: number;
  invites: GuildPendingInviteView[];
}

export const GUILD_EVENT_REASONS = [
  'created',
  'joined',
  'left',
  'kicked',
  'promoted',
  'settings',
  'announcement',
  'bank',
  'mission',
  'upgraded',
  'disbanded',
  'invited',
  'invite_declined',
  'expedition',
] as const;
export type GuildEventReason = (typeof GUILD_EVENT_REASONS)[number];

/* ------------------------------------------------------------------ rows -- */

function guildRow(guildId: string): GuildRow | undefined {
  return one<GuildRow>('SELECT * FROM guilds WHERE id = ?', guildId);
}

/** The guild the character belongs to, leader included — membership is the roster. */
function rowForChar(charId: string): GuildRow | undefined {
  return one<GuildRow>(
    'SELECT g.* FROM guild_members m JOIN guilds g ON g.id = m.guild_id WHERE m.char_id = ?',
    charId,
  );
}

function requireGuild(charId: string): GuildRow {
  const row = rowForChar(charId);
  if (!row) throw new HttpError(400, 'You are not in a guild.', 'no_guild');
  return row;
}

function memberRank(guild: GuildRow, charId: string): GuildMemberRank | 'leader' | null {
  if (guild.leader_char_id === charId) return 'leader';
  const row = one<{ rank: GuildMemberRank }>(
    'SELECT rank FROM guild_members WHERE guild_id = ? AND char_id = ?',
    guild.id,
    charId,
  );
  return row?.rank ?? null;
}

function permissionsFor(guild: GuildRow, charId: string): GuildPermission[] {
  const rank = memberRank(guild, charId);
  return rank ? (GUILD_RANK_BY_ID.get(rank)?.permissions ?? []) : [];
}

function requirePermission(guild: GuildRow, charId: string, permission: GuildPermission, message: string): void {
  if (!permissionsFor(guild, charId).includes(permission)) {
    throw new HttpError(403, message, 'not_allowed');
  }
}

/**
 * Re-check the actor's permission inside the transaction that changes the
 * roster or moves shared assets. A demotion, kick or leadership handover that
 * committed first is seen here, so a stale panel check cannot authorize the
 * write after the actor lost the right to make it.
 */
function requireFreshPermission(guildId: string, charId: string, permission: GuildPermission, message: string): GuildRow {
  const guild = guildRow(guildId);
  if (!guild) throw new HttpError(404, 'Guild not found.', 'no_guild');
  if (!permissionsFor(guild, charId).includes(permission)) {
    throw new HttpError(403, message, 'not_allowed');
  }
  return guild;
}

function rosterIds(guildId: string): string[] {
  return all<{ char_id: string }>('SELECT char_id FROM guild_members WHERE guild_id = ?', guildId).map(
    (row) => row.char_id,
  );
}

/** Push a committed guild change to the open tabs of the characters it concerns. */
function notifyGuild(charIds: string[], reason: GuildEventReason, actor: Character): void {
  if (charIds.length === 0) return;
  const payload = { type: 'guild', reason, actorCharId: actor.id, actorName: actor.name, at: Date.now() };
  for (const charId of charIds) {
    // A blocked pair never receives a guild notice that names the other side,
    // in either direction; everyone else still hears it.
    if (pairBlocked(charId, actor.id)) continue;
    sendToChar(charId, payload);
  }
}

/* ------------------------------------------------------------- capacity -- */

function upgradeLevel(guildId: string, key: string): number {
  const row = one<{ level: number }>(
    'SELECT level FROM guild_upgrades WHERE guild_id = ? AND upgrade_key = ?',
    guildId,
    key,
  );
  return row?.level ?? 0;
}

function bankSlotLimitFor(guild: GuildRow): number {
  const level = guildLevelFor(guild.xp);
  const vault = GUILD_UPGRADE_BY_KEY.get('vault')!;
  return level.bankSlots + upgradeLevel(guild.id, 'vault') * (vault.effect.bankSlots ?? 0);
}

function memberLimitFor(guild: GuildRow, xp = guild.xp): number {
  const level = guildLevelFor(xp);
  const hall = GUILD_UPGRADE_BY_KEY.get('hall')!;
  return Math.min(
    GUILD_MAX_MEMBER_LIMIT,
    level.memberLimit + upgradeLevel(guild.id, 'hall') * (hall.effect.memberLimit ?? 0),
  );
}

/** Write the member limit the current level and upgrades imply. */
function syncMemberLimit(guildId: string, xp?: number): void {
  const guild = guildRow(guildId);
  if (!guild) return;
  run(
    'UPDATE guilds SET member_limit = ?, updated_at = ? WHERE id = ?',
    memberLimitFor(guild, xp ?? guild.xp),
    Date.now(),
    guildId,
  );
}

export function addGuildXp(guildId: string, amount: number): void {
  if (amount <= 0) return;
  const guild = guildRow(guildId);
  if (!guild) return;
  const xp = guild.xp + amount;
  run('UPDATE guilds SET xp = ?, updated_at = ? WHERE id = ?', xp, Date.now(), guildId);
  syncMemberLimit(guildId, xp);
}

/* --------------------------------------------------------------- missions -- */

interface MissionRow {
  id: string;
  mission_key: string;
  progress: number;
  target: number;
  status: 'active' | 'complete';
}

function startMission(guildId: string, def: GuildMissionDef, now: number): void {
  run(
    `INSERT INTO guild_missions (id, guild_id, mission_key, progress, target, status, started_at)
     VALUES (?, ?, ?, 0, ?, 'active', ?)`,
    randomUUID(),
    guildId,
    def.key,
    def.target,
    now,
  );
}

/** Fill the active slots with the next missions in the campaign nobody has done. */
function fillMissions(guildId: string, now: number): void {
  const rows = all<MissionRow>('SELECT * FROM guild_missions WHERE guild_id = ?', guildId);
  const used = new Set(rows.map((row) => row.mission_key));
  let active = rows.filter((row) => row.status === 'active').length;
  for (const def of GUILD_MISSIONS) {
    if (active >= GUILD_ACTIVE_MISSIONS) break;
    if (used.has(def.key)) continue;
    startMission(guildId, def, now);
    used.add(def.key);
    active++;
  }
}

/**
 * Move every active mission on a metric. Completion pays the guild its
 * experience and gold, credits the member who finished it, and starts the next
 * mission in the campaign — all inside the caller's transaction.
 */
function advanceMissions(guildId: string, metric: GuildMissionMetric, amount: number, charId: string): string[] {
  if (amount <= 0) return [];
  const completed: string[] = [];
  const active = all<MissionRow>(
    "SELECT * FROM guild_missions WHERE guild_id = ? AND status = 'active' ORDER BY started_at",
    guildId,
  );
  for (const row of active) {
    const def = GUILD_MISSION_BY_KEY.get(row.mission_key);
    if (!def || def.metric !== metric) continue;
    const progress = Math.min(row.target, row.progress + amount);
    if (progress === row.progress) continue;
    run('UPDATE guild_missions SET progress = ? WHERE id = ?', progress, row.id);
    if (progress < row.target) continue;
    const now = Date.now();
    run("UPDATE guild_missions SET status = 'complete', completed_at = ? WHERE id = ?", now, row.id);
    run(
      'UPDATE guild_members SET contributed_xp = contributed_xp + ? WHERE guild_id = ? AND char_id = ?',
      def.xp,
      guildId,
      charId,
    );
    addGuildXp(guildId, def.xp);
    if (def.gold > 0) {
      run('UPDATE guilds SET treasury = treasury + ? WHERE id = ?', def.gold, guildId);
    }
    fillMissions(guildId, now);
    completed.push(def.name);
  }
  return completed;
}

/** A member's kill counts once for the guild, whoever landed it. */
export function recordGuildKill(charId: string, count = 1): void {
  const guild = rowForChar(charId);
  if (!guild) return;
  advanceMissions(guild.id, 'kills', count, charId);
}

/* -------------------------------------------------------------- bank log -- */

/** The newest movements the guild view carries; older ones are read by cursor. */
export const GUILD_LOG_PAGE_SIZE = 12;

/** The cursor that reads the movements older than `entry`. */
export function guildBankLogCursor(entry: GuildBankLogView): string {
  return String(entry.seq);
}

/**
 * A cursor is the monotonic log sequence number. Several movements can land in
 * the same millisecond — a gold deposit and the upgrade that spends it — and
 * random ids do not reflect insertion order, so `at` or `id` alone would skip
 * one entry and repeat another at a page boundary. A cursor that does not parse
 * is ignored, so a hand-edited link still shows the newest page.
 */
function guildBankLogCursorOf(before: string | null | undefined): { seq: number } | null {
  if (!before) return null;
  const seq = Number(before);
  if (!Number.isInteger(seq) || seq <= 0) return null;
  return { seq };
}

/**
 * Ledger rows written by a character on the other side of a block never reach
 * this viewer, in either direction. Legacy rows with no char_id are kept: their
 * actor can no longer be linked to a block. The same filter feeds the page and
 * the total, so a page still fills with twelve visible rows and the count leaves
 * no gap to subtract.
 */
function guildBankLogBlockFilter(viewerCharId: string): { sql: string; params: string[] } {
  const blocked = [...blockedPeerIds(viewerCharId)];
  if (blocked.length === 0) return { sql: '', params: [] };
  return {
    sql: ` AND (char_id IS NULL OR char_id NOT IN (${blocked.map(() => '?').join(', ')}))`,
    params: blocked,
  };
}

function guildBankLogRows(
  guildId: string,
  cursor: { seq: number } | null,
  viewerCharId: string,
): GuildBankLogView[] {
  const block = guildBankLogBlockFilter(viewerCharId);
  return all<{
    seq: number;
    id: string;
    char_name: string;
    action: GuildBankLogView['action'];
    detail: string;
    amount: number;
    at: number;
  }>(
    'SELECT seq, id, char_name, action, detail, amount, at FROM guild_bank_log WHERE guild_id = ?' +
      block.sql +
      (cursor ? ' AND seq < ?' : '') +
      ' ORDER BY seq DESC LIMIT ?',
    ...(cursor
      ? [guildId, ...block.params, cursor.seq, GUILD_LOG_PAGE_SIZE]
      : [guildId, ...block.params, GUILD_LOG_PAGE_SIZE]),
  ).map((row) => ({
    seq: row.seq,
    id: row.id,
    charName: row.char_name,
    action: row.action,
    detail: row.detail,
    amount: row.amount,
    at: row.at,
  }));
}

function guildBankLogTotal(guildId: string, viewerCharId: string): number {
  const block = guildBankLogBlockFilter(viewerCharId);
  return (
    one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM guild_bank_log WHERE guild_id = ?' + block.sql,
      guildId,
      ...block.params,
    )?.n ?? 0
  );
}

/**
 * The guild's ledger, one page at a time. Every member already sees the newest
 * movements in the guild view, so this read adds no visibility: it only lets a
 * leader or an officer walk back past the newest page instead of losing the
 * older work. The order is fixed, so a page boundary never repeats or skips a
 * movement that landed in the same millisecond as its neighbour.
 */
export function guildBankLogPage(char: Character, before?: string | null): GuildBankLogPage {
  const guild = requireGuild(char.id);
  return {
    entries: guildBankLogRows(guild.id, guildBankLogCursorOf(before), char.id),
    total: guildBankLogTotal(guild.id, char.id),
    pageSize: GUILD_LOG_PAGE_SIZE,
  };
}

/* ------------------------------------------------------------------ view -- */

function guildView(guild: GuildRow, viewerCharId: string): GuildView {
  const level = guildLevelFor(guild.xp);
  const next = nextGuildLevel(guild.xp);
  const rank = memberRank(guild, viewerCharId) ?? 'recruit';
  const permissions = permissionsFor(guild, viewerCharId);
  const leaderBlocked = pairBlocked(viewerCharId, guild.leader_char_id);
  const leader = leaderBlocked
    ? null
    : one<{ name: string }>('SELECT name FROM characters WHERE id = ?', guild.leader_char_id);
  const allMemberRows = all<{
    char_id: string;
    name: string;
    level: number;
    prestige: number;
    titles_json: string;
    prestige_constraint: string | null;
    species: string;
    rank: GuildMemberRank;
    contributed_gold: number;
    contributed_xp: number;
    joined_at: number;
  }>(
    `SELECT m.char_id, c.name, c.level, c.prestige, c.titles_json, c.prestige_constraint, c.species, m.rank, m.contributed_gold, m.contributed_xp, m.joined_at
       FROM guild_members m
       JOIN characters c ON c.id = m.char_id
      WHERE m.guild_id = ?
      ORDER BY (m.char_id = ?) DESC, CASE m.rank WHEN 'officer' THEN 0 WHEN 'member' THEN 1 ELSE 2 END,
               m.joined_at, c.name`,
    guild.id,
    guild.leader_char_id,
  );
  const visibleMemberRows = allMemberRows.filter(
    (member) => !pairBlocked(viewerCharId, member.char_id),
  );
  const avatars = avatarsFor(visibleMemberRows.map((member) => member.char_id));
  const companions = activeCompanionsFor(visibleMemberRows.map((member) => member.char_id));
  const members: GuildMemberView[] = visibleMemberRows.map((member) => ({
    charId: member.char_id,
    name: member.name,
    level: member.level,
    prestige: member.prestige,
    pips: prestigePips(member.prestige, titlesOf(member.titles_json), member.prestige_constraint ?? null),
    species: member.species,
    rank: member.char_id === guild.leader_char_id ? ('leader' as const) : member.rank,
    rankName:
      member.char_id === guild.leader_char_id
        ? (GUILD_RANK_BY_ID.get('leader')?.name ?? 'Guild leader')
        : (GUILD_RANK_BY_ID.get(member.rank)?.name ?? member.rank),
    leader: member.char_id === guild.leader_char_id,
    contributedGold: member.contributed_gold,
    contributedXp: member.contributed_xp,
    joinedAt: member.joined_at,
    avatar: avatars.get(member.char_id)!,
    companion: companions.get(member.char_id) ?? null,
  }));

  const missions = all<MissionRow & { started_at: number }>(
    'SELECT * FROM guild_missions WHERE guild_id = ? ORDER BY status, started_at',
    guild.id,
  )
    .map((row) => {
      const def = GUILD_MISSION_BY_KEY.get(row.mission_key);
      if (!def) return null;
      return {
        key: def.key,
        name: def.name,
        description: def.description,
        metric: def.metric,
        progress: row.progress,
        target: row.target,
        status: row.status,
        xp: def.xp,
        gold: def.gold,
      } satisfies GuildMissionView;
    })
    .filter((mission): mission is GuildMissionView => mission !== null);

  const upgrades: GuildUpgradeView[] = GUILD_UPGRADES.map((def) => {
    const owned = upgradeLevel(guild.id, def.key);
    return {
      key: def.key,
      name: def.name,
      description: def.description,
      level: owned,
      maxLevel: def.maxLevel,
      nextCost: owned >= def.maxLevel ? null : guildUpgradeCost(def, owned),
      effectText:
        def.effect.bankSlots !== undefined
          ? `+${def.effect.bankSlots} vault slots per level`
          : `+${def.effect.memberLimit ?? 0} roster slots per level`,
    };
  });

  const bank = all<{
    id: string;
    item_json: string;
    qty: number;
    deposited_at: number;
    deposited_by: string | null;
    deposited_by_name: string | null;
  }>(
    `SELECT b.id, b.item_json, b.qty, b.deposited_at, b.deposited_by, c.name AS deposited_by_name
       FROM guild_bank b
       LEFT JOIN characters c ON c.id = b.deposited_by
      WHERE b.guild_id = ?
      ORDER BY b.deposited_at DESC`,
    guild.id,
  ).map((row) => {
    const item = parseItem(row.item_json);
    const blockedDepositor = row.deposited_by ? pairBlocked(viewerCharId, row.deposited_by) : false;
    return {
      id: row.id,
      name: item.name,
      kind: item.kind,
      rarity: item.rarity,
      rarityColor: RARITY_BY_ID.get(item.rarity)?.color ?? '#9aa4b2',
      tier: item.tier,
      icon: item.icon,
      qty: row.qty,
      depositedByName: blockedDepositor ? null : row.deposited_by_name,
      depositedAt: row.deposited_at,
    } satisfies GuildBankItemView;
  });

  // The newest page of the ledger. The count travels with it, so the panel can
  // say that older movements exist and offer them, instead of reading as if the
  // newest twelve were the whole history.
  const log = guildBankLogRows(guild.id, null, viewerCharId);
  const logTotal = guildBankLogTotal(guild.id, viewerCharId);

  // An invitation that lapsed, or one whose invitee is already in the guild, is
  // not pending: the row is swept here so a leader's window never offers to
  // wait on someone who already joined.
  run('DELETE FROM guild_invites WHERE expires_at <= ?', Date.now());
  const invites: GuildPendingInviteView[] = permissions.includes('invite')
    ? all<{ id: string; invitee_char_id: string; invitee_name: string; created_at: number; expires_at: number }>(
        `SELECT i.id, i.invitee_char_id, c.name AS invitee_name, i.created_at, i.expires_at
           FROM guild_invites i
           JOIN characters c ON c.id = i.invitee_char_id
          WHERE i.guild_id = ?
            AND i.expires_at > ?
            AND i.invitee_char_id NOT IN (SELECT m.char_id FROM guild_members m WHERE m.guild_id = i.guild_id)
          ORDER BY i.created_at DESC`,
        guild.id,
        Date.now(),
      )
        .filter((row) => !pairBlocked(viewerCharId, row.invitee_char_id))
        .map((row) => ({
          id: row.id,
          inviteeName: row.invitee_name,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
        }))
    : [];

  // The announcement belongs to the guild, not the author: a departed or
  // deleted author degrades the byline but never drops the note.
  let announcementByName: string | null = null;
  if (guild.announcement_by) {
    // The byline survives only while the author is still on this roster (or
    // still its leader); a departed or deleted author degrades to null.
    const stillMember =
      !pairBlocked(viewerCharId, guild.announcement_by) &&
      (guild.announcement_by === guild.leader_char_id ||
        !!one<{ ok: number }>(
          'SELECT 1 AS ok FROM guild_members WHERE guild_id = ? AND char_id = ?',
          guild.id,
          guild.announcement_by,
        ));
    if (stillMember) {
      const author = one<{ name: string }>('SELECT name FROM characters WHERE id = ?', guild.announcement_by);
      announcementByName = author?.name ?? null;
    }
  }
  const announcement =
    guild.announcement && guild.announcement.trim() !== '' && guild.announcement_at
      ? { text: guild.announcement, byName: announcementByName, at: guild.announcement_at }
      : null;

  return {
    id: guild.id,
    name: guild.name,
    tag: guild.tag,
    motto: guild.motto,
    announcement,
    leaderCharId: leader ? guild.leader_char_id : null,
    leaderName: leader?.name ?? 'Unknown',
    treasury: guild.treasury,
    xp: guild.xp,
    level: level.level,
    levelXp: level.xp,
    nextLevelXp: next?.xp ?? null,
    memberCount: members.length,
    memberLimit: guild.member_limit,
    bankSlotsUsed: bank.length,
    bankSlotLimit: bankSlotLimitFor(guild),
    rank,
    permissions,
    members,
    missions,
    upgrades,
    bank,
    log,
    logTotal,
    logPageSize: GUILD_LOG_PAGE_SIZE,
    invites,
  };
}

export function guildForChar(charId: string): GuildView | null {
  const guild = rowForChar(charId);
  return guild ? guildView(guild, charId) : null;
}

/** Invitations waiting for this character, swept of anything expired. */
export function guildInvitesFor(charId: string): GuildInviteView[] {
  run('DELETE FROM guild_invites WHERE expires_at <= ?', Date.now());
  const blocked = [...blockedPeerIds(charId)];
  const blockedMemberSql =
    blocked.length === 0
      ? ''
      : ` AND m.char_id NOT IN (${blocked.map(() => '?').join(', ')})`;
  const blockedGuildSql =
    blocked.length === 0
      ? ''
      : ` AND NOT EXISTS (SELECT 1 FROM guild_members m2 WHERE m2.guild_id = g.id AND m2.char_id IN (${blocked.map(() => '?').join(', ')}))`;
  return all<{
    id: string;
    guild_id: string;
    guild_name: string;
    guild_tag: string;
    inviter_char_id: string;
    inviter_name: string;
    members: number;
    member_limit: number;
    created_at: number;
    expires_at: number;
  }>(
    `SELECT i.id, g.id AS guild_id, g.name AS guild_name, g.tag AS guild_tag,
            i.inviter_char_id, c.name AS inviter_name, g.member_limit, i.created_at, i.expires_at,
            (SELECT COUNT(*) FROM guild_members m WHERE m.guild_id = g.id${blockedMemberSql}) AS members
       FROM guild_invites i
       JOIN guilds g ON g.id = i.guild_id
       JOIN characters c ON c.id = i.inviter_char_id
      WHERE i.invitee_char_id = ?${blockedGuildSql}
      ORDER BY i.created_at DESC`,
    ...(blocked.length > 0 ? [...blocked] : []),
    charId,
    ...(blocked.length > 0 ? [...blocked] : []),
  )
    .filter((row) => !pairBlocked(row.inviter_char_id, charId))
    .map((row) => ({
      id: row.id,
      guildId: row.guild_id,
      guildName: row.guild_name,
      guildTag: row.guild_tag,
      inviterName: row.inviter_name,
      members: row.members,
      memberLimit: row.member_limit,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    }));
}

/* --------------------------------------------------------------- creation -- */

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 '’-]{2,31}$/;
const TAG_PATTERN = /^[A-Za-z]{2,5}$/;

export function createGuild(char: Character, input: { name: string; tag: string; motto?: string }): GuildView {
  if (rowForChar(char.id)) {
    throw new HttpError(409, 'You are already in a guild. Leave it before founding another.', 'already_in_guild');
  }
  const name = normalizeGuildName(input.name);
  const tag = normalizeGuildName(input.tag);
  const motto = String(input.motto ?? '').normalize('NFC').trim();
  if (!NAME_PATTERN.test(name)) {
    throw new HttpError(400, 'A guild name is 3-32 letters, numbers, spaces, hyphens or apostrophes.', 'bad_guild_name');
  }
  if (!TAG_PATTERN.test(tag)) throw new HttpError(400, 'A guild tag is 2-5 letters.', 'bad_guild_tag');
  if (isReservedName(name)) throw new HttpError(400, 'That guild name is reserved.', 'reserved_name');
  if (isReservedName(tag)) throw new HttpError(400, 'That guild tag is reserved.', 'reserved_name');
  if (motto.length > 160) throw new HttpError(400, 'A motto is at most 160 characters.', 'bad_guild_motto');
  const nameLower = name.toLowerCase();
  const tagLower = tag.toLowerCase();
  if (one<{ ok: number }>('SELECT 1 AS ok FROM guilds WHERE name_lower = ?', nameLower)) {
    throw new HttpError(409, 'That guild name is already taken.', 'guild_name_taken');
  }
  if (one<{ ok: number }>('SELECT 1 AS ok FROM guilds WHERE tag_lower = ?', tagLower)) {
    throw new HttpError(409, 'That guild tag is already taken.', 'guild_tag_taken');
  }
  if (char.gold < GUILD_CREATE_COST) {
    throw new HttpError(400, `Founding a guild costs ${GUILD_CREATE_COST} gold.`, 'insufficient_gold');
  }

  const id = randomUUID();
  const now = Date.now();
  try {
    tx(() => {
      spendGold(char, GUILD_CREATE_COST, { kind: 'guild', refType: 'guild_create', refId: id });
      run(
        `INSERT INTO guilds
           (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
        id,
        name,
        nameLower,
        tag,
        tagLower,
        motto,
        char.id,
        GUILD_BASE_MEMBER_LIMIT,
        now,
        now,
      );
      // Leadership is stored on the guild row; the roster row carries the badge
      // every other officer has, and the view derives "leader" from the guild.
      run(
        "INSERT INTO guild_members (guild_id, char_id, rank, contributed_gold, contributed_xp, joined_at) VALUES (?, ?, 'officer', 0, 0, ?)",
        id,
        char.id,
        now,
      );
      fillMissions(id, now);
      guildLog(id, char, 'founded', 'the guild', 0);
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      const text = String((error as Error)?.message ?? error);
      if (/leader_char_id/i.test(text)) {
        throw new HttpError(409, 'You are already in a guild. Leave it before founding another.', 'already_in_guild');
      }
      if (/tag_lower|tag/i.test(text) && !/name_lower/i.test(text)) {
        throw new HttpError(409, 'That guild tag is already taken.', 'guild_tag_taken');
      }
      throw new HttpError(409, 'That guild name is already taken.', 'guild_name_taken');
    }
    throw error;
  }

  const guild = guildRow(id)!;
  const view = guildView(guild, char.id);
  notifyGuild(rosterIds(id), 'created', char);
  // The roster row exists now, so the Guilded check has something to read.
  awardFor(char.id);
  return view;
}

/* --------------------------------------------------------------- invites -- */

/**
 * One answer for every invitation outcome: an unknown name, a character already
 * in a guild and a delivery all read the same, so an invitation cannot be used
 * to test who exists or who is free. Only the caller's own guild being full is
 * specific.
 */
const INVITE_ACK = 'If that adventurer is free to join a guild, the invitation is waiting.';

export function inviteToGuild(char: Character, name: string): { message: string } {
  const guild = requireGuild(char.id);
  requirePermission(guild, char.id, 'invite', 'Only officers and the guild leader can invite.');

  const target = one<{ id: string }>('SELECT id FROM characters WHERE name_lower = ?', String(name ?? '').normalize('NFC').trim().toLowerCase());
  if (!target || target.id === char.id) return { message: INVITE_ACK };
  if (rowForChar(target.id)) return { message: INVITE_ACK };
  if (pairBlocked(char.id, target.id)) return { message: INVITE_ACK };

  const members = one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_members WHERE guild_id = ?', guild.id)!.n;
  if (members >= guild.member_limit) throw new HttpError(409, 'Your guild is full.', 'guild_full');

  const now = Date.now();
  const inviteId = randomUUID();
  const replaced = one<{ id: string }>(
    'SELECT id FROM guild_invites WHERE guild_id = ? AND invitee_char_id = ?',
    guild.id,
    target.id,
  );
  tx(() => {
    const freshGuild = requireFreshPermission(
      guild.id,
      char.id,
      'invite',
      'Only officers and the guild leader can invite.',
    );
    run('DELETE FROM guild_invites WHERE guild_id = ? AND invitee_char_id = ?', freshGuild.id, target.id);
    run(
      `INSERT INTO guild_invites (id, guild_id, inviter_char_id, invitee_char_id, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      inviteId,
      freshGuild.id,
      char.id,
      target.id,
      now,
      now + GUILD_INVITE_TTL_MS,
    );
  });
  sendToChar(target.id, { type: 'guild', reason: 'invited', actorCharId: char.id, actorName: char.name, at: now });
  if (replaced) clearNotice(target.id, `guild-invite:${replaced.id}`);
  notify(
    target.id,
    'guild_invite',
    { inviter: char.name, guild: guild.name, tag: guild.tag },
    { dedupeKey: `guild-invite:${inviteId}`, actorId: char.id },
  );
  return { message: INVITE_ACK };
}

export interface GuildInviteResponse {
  guild: GuildView | null;
  invites: GuildInviteView[];
  message: string;
}

export function respondToGuildInvite(char: Character, inviteId: string, accept: boolean): GuildInviteResponse {
  run('DELETE FROM guild_invites WHERE expires_at <= ?', Date.now());
  const invite = one<{ id: string; guild_id: string; inviter_char_id: string }>(
    'SELECT id, guild_id, inviter_char_id FROM guild_invites WHERE id = ? AND invitee_char_id = ?',
    inviteId,
    char.id,
  );
  if (invite && pairBlocked(char.id, invite.inviter_char_id)) {
    run('DELETE FROM guild_invites WHERE id = ?', invite.id);
    throw new HttpError(404, 'That invitation is no longer open.', 'no_invite');
  }
  const guild = invite ? guildRow(invite.guild_id) : undefined;
  if (!invite || !guild) throw new HttpError(404, 'That invitation is no longer open.', 'no_invite');
  resolveNotice(char.id, `guild-invite:${invite.id}`);

  if (!accept) {
    run('DELETE FROM guild_invites WHERE id = ?', invite.id);
    notifyGuild([invite.inviter_char_id], 'invite_declined', char);
    return {
      guild: guildForChar(char.id),
      invites: guildInvitesFor(char.id),
      message: 'Invitation declined.',
    };
  }

  // Defence in depth: a blocked pair must never be seated together, even when a
  // third-party officer issued the invitation. The pending invite row is
  // consumed so nobody waits on an invitation that can no longer be accepted.
  const currentMembers = all<{ char_id: string }>('SELECT char_id FROM guild_members WHERE guild_id = ?', guild.id);
  if (currentMembers.some((member) => pairBlocked(char.id, member.char_id))) {
    run('DELETE FROM guild_invites WHERE id = ?', invite.id);
    throw new HttpError(404, 'That invitation is no longer open.', 'no_invite');
  }
  if (rowForChar(char.id)) {
    throw new HttpError(409, 'You are already in a guild. Leave it before joining another.', 'already_in_guild');
  }
  const members = one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_members WHERE guild_id = ?', guild.id)!.n;
  if (members >= guild.member_limit) throw new HttpError(409, 'That guild is full.', 'guild_full');

  try {
    tx(() => {
      const freshGuild = guildRow(guild.id);
      if (!freshGuild) throw new HttpError(404, 'That invitation is no longer open.', 'no_invite');
      const freshMembers = one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM guild_members WHERE guild_id = ?',
        freshGuild.id,
      )!.n;
      if (freshMembers >= freshGuild.member_limit) throw new HttpError(409, 'That guild is full.', 'guild_full');
      run(
        "INSERT INTO guild_members (guild_id, char_id, rank, contributed_gold, contributed_xp, joined_at) VALUES (?, ?, 'recruit', 0, 0, ?)",
        freshGuild.id,
        char.id,
        Date.now(),
      );
      // The accepted invitation is consumed, and so is every other invitation
      // to this character: nobody should be waiting on someone already sworn in.
      run('DELETE FROM guild_invites WHERE invitee_char_id = ?', char.id);
      guildLog(freshGuild.id, char, 'member_join', 'as a recruit', 0);
    });
  } catch (err) {
    const message = String((err as Error).message);
    if (/guild member limit reached/.test(message)) throw new HttpError(409, 'That guild is full.', 'guild_full');
    if (isUniqueViolation(err)) {
      throw new HttpError(409, 'You are already in a guild.', 'already_in_guild');
    }
    throw err;
  }
  const view = guildView(guild, char.id);
  notifyGuild(rosterIds(guild.id), 'joined', char);
  notifyGuild([char.id], 'joined', char);
  awardFor(char.id);
  return {
    guild: view,
    invites: [],
    message: `You joined ${guild.name} as a recruit.`,
  };
}

/* -------------------------------------------------------- roster changes -- */

export function setGuildMotto(char: Character, motto: string): GuildView {
  const guild = requireGuild(char.id);
  const message = 'Only officers and the guild leader can change the motto.';
  requirePermission(guild, char.id, 'settings', message);
  const text = String(motto ?? '').normalize('NFC').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u0000-\u001f\u007f-\u009f]/g, '').trim();
  if (text.length > 160) throw new HttpError(400, 'A motto is at most 160 characters.', 'bad_guild_motto');
  tx(() => {
    const freshGuild = requireFreshPermission(guild.id, char.id, 'settings', message);
    run('UPDATE guilds SET motto = ?, updated_at = ? WHERE id = ?', text, Date.now(), freshGuild.id);
  });
  const view = guildView(guildRow(guild.id)!, char.id);
  notifyGuild(rosterIds(guild.id), 'settings', char);
  return view;
}

export function setGuildAnnouncement(char: Character, text: string): GuildView {
  const guild = requireGuild(char.id);
  const message = 'Only officers and the guild leader can post an announcement.';
  requirePermission(guild, char.id, 'settings', message);
  const cleaned = String(text ?? '').normalize('NFC').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u0000-\u001f\u007f-\u009f]/g, '').trim();
  const now = Date.now();
  if (cleaned.length > 500) throw new HttpError(400, 'An announcement is at most 500 characters.', 'bad_guild_announcement');
  tx(() => {
    const freshGuild = requireFreshPermission(guild.id, char.id, 'settings', message);
    if (cleaned === '') {
      run(
        'UPDATE guilds SET announcement = ?, announcement_by = NULL, announcement_at = NULL, updated_at = ? WHERE id = ?',
        '',
        now,
        freshGuild.id,
      );
    } else {
      run(
        'UPDATE guilds SET announcement = ?, announcement_by = ?, announcement_at = ?, updated_at = ? WHERE id = ?',
        cleaned,
        char.id,
        now,
        now,
        freshGuild.id,
      );
    }
  });
  const view = guildView(guildRow(guild.id)!, char.id);
  notifyGuild(rosterIds(guild.id), 'announcement', char);
  return view;
}

export function transferGuildLeadership(char: Character, targetCharId: string): GuildView {
  const guild = requireGuild(char.id);
  const message = 'Only the guild leader can hand over leadership.';
  requirePermission(guild, char.id, 'disband', message);
  if (targetCharId === char.id) throw new HttpError(400, 'You already lead this guild.', 'bad_input');

  try {
    tx(() => {
      const freshGuild = requireFreshPermission(guild.id, char.id, 'disband', message);
      if (targetCharId === char.id) throw new HttpError(400, 'You already lead this guild.', 'bad_input');
      const target = one<{ rank: GuildMemberRank; name: string }>(
        `SELECT m.rank, c.name
           FROM guild_members m JOIN characters c ON c.id = m.char_id
          WHERE m.guild_id = ? AND m.char_id = ?`,
        freshGuild.id,
        targetCharId,
      );
      if (!target || pairBlocked(char.id, targetCharId)) {
        throw new HttpError(404, 'That character is not in your guild.', 'not_in_guild');
      }
      run('UPDATE guilds SET leader_char_id = ?, updated_at = ? WHERE id = ?', targetCharId, Date.now(), freshGuild.id);
      guildLog(freshGuild.id, char, 'member_transfer', target.name, 0);
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new HttpError(409, 'That character already leads another guild.', 'already_leads');
    }
    throw err;
  }
  const view = guildView(guildRow(guild.id)!, char.id);
  notifyGuild(rosterIds(guild.id), 'promoted', char);
  return view;
}

export function setGuildRank(char: Character, targetCharId: string, rank: GuildMemberRank): GuildView {
  const guild = requireGuild(char.id);
  const message = 'Only officers and the guild leader can change ranks.';
  requirePermission(guild, char.id, 'promote', message);
  if (targetCharId === guild.leader_char_id) {
    throw new HttpError(400, 'The guild leader has no rank to change.', 'bad_input');
  }

  tx(() => {
    const freshGuild = requireFreshPermission(guild.id, char.id, 'promote', message);
    if (targetCharId === freshGuild.leader_char_id) {
      throw new HttpError(400, 'The guild leader has no rank to change.', 'bad_input');
    }
    const target = one<{ rank: GuildMemberRank; name: string }>(
      `SELECT m.rank, c.name
         FROM guild_members m JOIN characters c ON c.id = m.char_id
        WHERE m.guild_id = ? AND m.char_id = ?`,
      freshGuild.id,
      targetCharId,
    );
    if (!target || pairBlocked(char.id, targetCharId)) {
      throw new HttpError(404, 'That character is not in your guild.', 'not_in_guild');
    }

    const actor = GUILD_RANK_BY_ID.get(memberRank(freshGuild, char.id) ?? 'recruit')!;
    const targetDef = GUILD_RANK_BY_ID.get(target.rank)!;
    const nextDef = GUILD_RANK_BY_ID.get(rank)!;
    if (actor.order <= targetDef.order) {
      throw new HttpError(403, 'You can only change the rank of someone below you.', 'not_allowed');
    }
    if (nextDef.order >= actor.order) {
      throw new HttpError(403, 'You cannot grant a rank at or above your own.', 'not_allowed');
    }
    if (rank === 'officer' && actor.id !== 'leader') {
      throw new HttpError(403, 'Only the guild leader can make an officer.', 'not_allowed');
    }

    if (target.rank !== rank) {
      run('UPDATE guild_members SET rank = ? WHERE guild_id = ? AND char_id = ?', rank, freshGuild.id, targetCharId);
      guildLog(freshGuild.id, char, 'member_rank', `${target.name} to ${nextDef.name}`, 0);
    }
  });
  const view = guildView(guildRow(guild.id)!, char.id);
  notifyGuild(rosterIds(guild.id), 'promoted', char);
  return view;
}

export function kickFromGuild(char: Character, targetCharId: string): GuildView {
  const guild = requireGuild(char.id);
  const message = 'Only officers and the guild leader can remove a member.';
  requirePermission(guild, char.id, 'kick', message);
  if (targetCharId === guild.leader_char_id) {
    throw new HttpError(400, 'The guild leader cannot be removed. Disband instead.', 'bad_input');
  }

  tx(() => {
    const freshGuild = requireFreshPermission(guild.id, char.id, 'kick', message);
    if (targetCharId === freshGuild.leader_char_id) {
      throw new HttpError(400, 'The guild leader cannot be removed. Disband instead.', 'bad_input');
    }
    const target = one<{ rank: GuildMemberRank; name: string }>(
      `SELECT m.rank, c.name
         FROM guild_members m JOIN characters c ON c.id = m.char_id
        WHERE m.guild_id = ? AND m.char_id = ?`,
      freshGuild.id,
      targetCharId,
    );
    if (!target || pairBlocked(char.id, targetCharId)) {
      throw new HttpError(404, 'That character is not in your guild.', 'not_in_guild');
    }

    const actor = GUILD_RANK_BY_ID.get(memberRank(freshGuild, char.id) ?? 'recruit')!;
    if (actor.order <= GUILD_RANK_BY_ID.get(target.rank)!.order) {
      throw new HttpError(403, 'You can only remove someone below you.', 'not_allowed');
    }

    run('DELETE FROM guild_members WHERE guild_id = ? AND char_id = ?', freshGuild.id, targetCharId);
    guildLog(freshGuild.id, char, 'member_kick', `${target.name} from the guild`, 0);
  });
  const view = guildView(guildRow(guild.id)!, char.id);
  notifyGuild(rosterIds(guild.id), 'kicked', char);
  notifyGuild([targetCharId], 'kicked', char);
  return view;
}

/** A member leaves; the leader has to hand over leadership or disband instead. */
export function leaveGuild(char: Character): { guild: GuildView | null } {
  const guild = requireGuild(char.id);
  if (guild.leader_char_id === char.id) {
    throw new HttpError(409, 'You lead this guild. Hand over leadership or disband it instead.', 'leader_must_disband');
  }
  tx(() => {
    const freshGuild = rowForChar(char.id);
    if (!freshGuild) throw new HttpError(400, 'You are not in a guild.', 'no_guild');
    if (freshGuild.leader_char_id === char.id) {
      throw new HttpError(409, 'You lead this guild. Hand over leadership or disband it instead.', 'leader_must_disband');
    }
    const deleted = run('DELETE FROM guild_members WHERE guild_id = ? AND char_id = ?', freshGuild.id, char.id);
    if (deleted.changes === 1) guildLog(freshGuild.id, char, 'member_leave', 'the guild', 0);
  });
  notifyGuild(rosterIds(guild.id), 'left', char);
  notifyGuild([char.id], 'left', char);
  return { guild: null };
}

export function disbandGuild(char: Character): { guild: null } {
  const guild = requireGuild(char.id);
  requirePermission(guild, char.id, 'disband', 'Only the guild leader can disband the guild.');
  let roster: string[] = [];
  tx(() => {
    const freshGuild = requireFreshPermission(guild.id, char.id, 'disband', 'Only the guild leader can disband the guild.');
    roster = rosterIds(freshGuild.id);
    // The week's banked stages are paid before the guild row disappears, so a
    // disband cannot erase work the guild already earned.
    settleForDisband(freshGuild.id);
    run('DELETE FROM guilds WHERE id = ?', freshGuild.id);
  });
  notifyGuild(roster, 'disbanded', char);
  return { guild: null };
}

/* ------------------------------------------------------------------ bank -- */

function guildLog(
  guildId: string,
  char: Character,
  action: GuildLogAction,
  detail: string,
  amount: number,
): void {
  run(
    'INSERT INTO guild_bank_log (id, guild_id, char_id, char_name, action, detail, amount, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    randomUUID(),
    guildId,
    char.id,
    char.name,
    action,
    detail,
    amount,
    Date.now(),
  );
}

export function depositGoldToGuild(char: Character, amount: number): GuildView {
  const guild = requireGuild(char.id);
  const message = 'You cannot deposit into this guild bank.';
  requirePermission(guild, char.id, 'bank_deposit', message);
  if (!Number.isInteger(amount) || amount <= 0) throw new HttpError(400, 'Deposit a positive amount.', 'bad_amount');
  if (char.gold < amount) throw new HttpError(400, 'Not enough gold.', 'insufficient_gold');

  tx(() => {
    const freshGuild = requireFreshPermission(guild.id, char.id, 'bank_deposit', message);
    spendGold(char, amount, { kind: 'guild', refType: 'guild_deposit', refId: freshGuild.id });
    run('UPDATE guilds SET treasury = treasury + ?, updated_at = ? WHERE id = ?', amount, Date.now(), freshGuild.id);
    run(
      'UPDATE guild_members SET contributed_gold = contributed_gold + ? WHERE guild_id = ? AND char_id = ?',
      amount,
      freshGuild.id,
      char.id,
    );
    guildLog(freshGuild.id, char, 'gold_deposit', `Banked ${amount} gold`, amount);
    advanceMissions(freshGuild.id, 'gold', amount, char.id);
  });

  const view = guildView(guildRow(guild.id)!, char.id);
  notifyGuild(rosterIds(guild.id), 'bank', char);
  return view;
}

export function depositItemToGuild(char: Character, inventoryId: string): GuildView {
  const guild = requireGuild(char.id);
  const message = 'You cannot deposit into this guild bank.';
  requirePermission(guild, char.id, 'bank_deposit', message);
  const row = one<{ id: string; item_json: string; qty: number; kept: number }>(
    'SELECT id, item_json, qty, kept FROM inventory WHERE id = ? AND char_id = ? AND listed = 0 AND slot IS NULL',
    inventoryId,
    char.id,
  );
  if (!row || row.kept) throw new HttpError(404, 'That item is not in your bag, ready to deposit.', 'no_item');
  if (isPassOnlyItem(parseItem(row.item_json).templateId)) {
    throw new HttpError(400, 'A season reward stays with the account that earned it.', 'not_sellable');
  }

  tx(() => {
    const freshGuild = requireFreshPermission(guild.id, char.id, 'bank_deposit', message);
    if (
      bankSlotLimitFor(freshGuild) <=
      one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE guild_id = ?', freshGuild.id)!.n
    ) {
      throw new HttpError(409, 'The guild vault is full.', 'vault_full');
    }
    // Re-read the whole row inside the transaction so a concurrent enhancement,
    // use or move cannot deposit a stale copy of it.
    const freshRow = one<{ id: string; item_json: string; qty: number; kept: number }>(
      'SELECT id, item_json, qty, kept FROM inventory WHERE id = ? AND char_id = ? AND listed = 0 AND slot IS NULL',
      row.id,
      char.id,
    );
    if (!freshRow || freshRow.kept) throw new HttpError(404, 'That item is not in your bag, ready to deposit.', 'no_item');
    const item = parseItem(freshRow.item_json);
    if (isPassOnlyItem(item.templateId)) {
      throw new HttpError(400, 'A season reward stays with the account that earned it.', 'not_sellable');
    }
    run(
      'INSERT INTO guild_bank (id, guild_id, item_json, qty, deposited_by, deposited_at) VALUES (?, ?, ?, ?, ?, ?)',
      randomUUID(),
      freshGuild.id,
      freshRow.item_json,
      freshRow.qty,
      char.id,
      Date.now(),
    );
    if (!removeItem(char.id, freshRow.id, freshRow.qty, {
      kind: 'guild',
      refType: 'guild_deposit_item',
      refId: freshGuild.id,
    })) {
      throw new HttpError(409, 'That item moved before it could be deposited.', 'item_moved');
    }
    guildLog(freshGuild.id, char, 'deposit', `Deposited ${item.name} x${freshRow.qty}`, freshRow.qty);
    advanceMissions(freshGuild.id, 'items', freshRow.qty, char.id);
  });

  const view = guildView(guildRow(guild.id)!, char.id);
  notifyGuild(rosterIds(guild.id), 'bank', char);
  return view;
}

export function withdrawItemFromGuild(char: Character, bankId: string): GuildView {
  const guild = requireGuild(char.id);
  const message = 'Your rank can deposit but not withdraw.';
  requirePermission(guild, char.id, 'bank_withdraw', message);
  const row = one<{ id: string; item_json: string; qty: number; deposited_by: string | null }>(
    'SELECT id, item_json, qty, deposited_by FROM guild_bank WHERE id = ? AND guild_id = ?',
    bankId,
    guild.id,
  );
  if (!row) throw new HttpError(404, 'That item is no longer in the vault.', 'no_item');
  const item = parseItem(row.item_json);
  if (isPassOnlyItem(item.templateId) && row.deposited_by !== char.id) {
    throw new HttpError(400, 'A season reward stays with the account that earned it.', 'not_sellable');
  }

  tx(() => {
    const freshGuild = requireFreshPermission(guild.id, char.id, 'bank_withdraw', message);
    const freshRow = one<{ id: string; item_json: string; qty: number; deposited_by: string | null }>(
      'SELECT id, item_json, qty, deposited_by FROM guild_bank WHERE id = ? AND guild_id = ?',
      row.id,
      freshGuild.id,
    );
    if (!freshRow) throw new HttpError(409, 'That item is no longer in the vault.', 'no_item');
    const freshItem = parseItem(freshRow.item_json);
    if (isPassOnlyItem(freshItem.templateId) && freshRow.deposited_by !== char.id) {
      throw new HttpError(400, 'A season reward stays with the account that earned it.', 'not_sellable');
    }
    const deleted = run('DELETE FROM guild_bank WHERE id = ? AND guild_id = ?', freshRow.id, freshGuild.id);
    if (deleted.changes !== 1) throw new HttpError(409, 'That item is no longer in the vault.', 'no_item');
    addItem(char.id, freshItem, freshRow.qty, { kind: 'guild', refType: 'guild_withdraw_item', refId: freshGuild.id });
    guildLog(freshGuild.id, char, 'withdraw', `Withdrew ${freshItem.name} x${freshRow.qty}`, freshRow.qty);
  });

  const view = guildView(guildRow(guild.id)!, char.id);
  notifyGuild(rosterIds(guild.id), 'bank', char);
  return view;
}

/* -------------------------------------------------------------- upgrades -- */

export function purchaseGuildUpgrade(char: Character, key: string): GuildView {
  const guild = requireGuild(char.id);
  const message = 'Only the guild leader can buy upgrades.';
  requirePermission(guild, char.id, 'upgrade', message);
  const def = GUILD_UPGRADE_BY_KEY.get(key);
  if (!def) throw new HttpError(404, 'No such guild upgrade.', 'no_upgrade');

  tx(() => {
    const freshGuild = requireFreshPermission(guild.id, char.id, 'upgrade', message);
    const owned = upgradeLevel(freshGuild.id, key);
    if (owned >= def.maxLevel) throw new HttpError(409, 'That upgrade is already at its highest level.', 'max_level');
    const cost = guildUpgradeCost(def, owned);
    if (freshGuild.treasury < cost) {
      throw new HttpError(400, `That upgrade costs ${cost} gold from the treasury.`, 'insufficient_treasury');
    }
    const paid = run(
      'UPDATE guilds SET treasury = treasury - ?, updated_at = ? WHERE id = ? AND treasury >= ?',
      cost,
      Date.now(),
      freshGuild.id,
      cost,
    );
    if (paid.changes !== 1) throw new HttpError(400, `That upgrade costs ${cost} gold from the treasury.`, 'insufficient_treasury');
    if (owned === 0) {
      run(
        'INSERT INTO guild_upgrades (guild_id, upgrade_key, level, purchased_at) VALUES (?, ?, 1, ?)',
        freshGuild.id,
        key,
        Date.now(),
      );
    } else {
      run(
        'UPDATE guild_upgrades SET level = ?, purchased_at = ? WHERE guild_id = ? AND upgrade_key = ?',
        owned + 1,
        Date.now(),
        freshGuild.id,
        key,
      );
    }
    guildLog(freshGuild.id, char, 'gold_spend', `Bought ${def.name} level ${owned + 1}`, cost);
    syncMemberLimit(freshGuild.id);
  });

  const view = guildView(guildRow(guild.id)!, char.id);
  notifyGuild(rosterIds(guild.id), 'upgraded', char);
  return view;
}
