/**
 * Guild expeditions: the weekly shared job.
 *
 * Every guild always has exactly one expedition for the current week. It is
 * created lazily on the first read or contribution and settles lazily on the
 * first read or contribution of the next week, so there is no cron and no
 * leader action. A member's ordinary solo victories are the only feed: the
 * server resolves the points from the enemy it already knows, and the client
 * never sends a number.
 *
 * Settlement is one transaction guarded by `settled_at IS NULL`, then a payout
 * ledger. Gold is split with an equal minimum for anyone at ten counted points
 * and the rest by points; the rounding remainder goes to the guild treasury.
 * Items are drawn once, weighted by points, at most two to anyone, and go to a
 * bag or the vault, never away.
 */
import { randomUUID } from 'node:crypto';
import { all, one, run, tx } from '../db.ts';
import { HttpError } from '../http.ts';
import { weightedPick } from '../core.ts';
import {
  EXPEDITION_BY_KEY,
  EXPEDITION_DAILY_CAP,
  EXPEDITION_FLOOR_POINTS,
  EXPEDITION_FLOOR_SHARE,
  EXPEDITION_ITEM_LIMIT,
  EXPEDITION_STAGE_LABELS,
  EXPEDITION_STAGE_SHARES,
  EXPEDITION_STAGE_THRESHOLDS,
  expeditionBankedGold,
  expeditionDefForPeriod,
  expeditionPeriodEnd,
  expeditionPeriodStart,
  expeditionPointsFor,
  expeditionTargetFor,
  type ExpeditionDef,
} from '../content/expeditions.ts';
import { GUILD_LEVELS, GUILD_UPGRADE_BY_KEY } from '../content/guilds.ts';
import { WORLD_BY_ID } from '../content/worlds.ts';
import { loadCharacterOrThrow } from './character.ts';
import { blockedPeerIds } from './blocks.ts';
import { addGuildXp } from './guild.ts';
import { INVENTORY_CAPACITY } from './playermanagement.ts';
import { addItem } from './character.ts';
import { generateItem } from './loot.ts';
import { recordGold } from './receipts.ts';
import { sendToChar } from '../hub.ts';
import { sendSystemMail } from './mail.ts';
import { blocksExpedition } from './prestige.ts';
import type { ItemInstance } from '../core.ts';

export const EXPEDITION_HISTORY_PAGE_SIZE = 4;
export const EXPEDITION_HISTORY_LIMIT = EXPEDITION_HISTORY_PAGE_SIZE;
export const EXPEDITION_CONTRIBUTOR_PAGE_SIZE = 12;
export const EXPEDITION_CONTRIBUTORS_LIMIT = EXPEDITION_CONTRIBUTOR_PAGE_SIZE;
export const EXPEDITION_HISTORY_CONTRIBUTOR_PAGE_SIZE = 5;
export const EXPEDITION_HISTORY_CONTRIBUTORS_LIMIT = EXPEDITION_HISTORY_CONTRIBUTOR_PAGE_SIZE;

interface ExpeditionRow {
  id: string;
  guild_id: string;
  expedition_key: string;
  period_start: number;
  target: number;
  progress: number;
  stage: number;
  status: 'active' | 'settled';
  settled_at: number | null;
  created_at: number;
}

interface ContributionRow {
  expedition_id: string;
  char_id: string;
  points: number;
  overflow_points: number;
  first_at: number;
  last_at: number;
}

interface PayoutRow {
  expedition_id: string;
  char_id: string;
  gold: number;
  items_json: string;
  paid_at: number;
}

export interface ExpeditionStageView {
  at: number;
  label: string;
  reached: boolean;
}

export interface ExpeditionContributorView {
  name: string;
  points: number;
  you: boolean;
  /** Opaque cursor for paging within this week's contributor roster. */
  cursor?: string;
}

export interface ExpeditionContributorsPage {
  contributors: ExpeditionContributorView[];
  entries: ExpeditionContributorView[];
  results: ExpeditionContributorView[];
  rows: ExpeditionContributorView[];
  total: number;
  totalContributors: number;
  contributorsTotal: number;
  pageSize: number;
  contributorsPageSize: number;
  hasMore: boolean;
  cursor: string | null;
  nextCursor: string | null;
  next: string | null;
  before: string | null;
  nextBefore: string | null;
  nextOffset: number | null;
  standing: ExpeditionContributorView | null;
}

export type ExpeditionContributorPage = ExpeditionContributorsPage;

export interface ExpeditionHistoryView {
  key: string;
  name: string;
  periodStart: number;
  stage: number;
  target: number;
  progress: number;
  gold: number;
  yourGold: number;
  yourItems: string[];
  yourPoints: number;
  contributors: ExpeditionContributorView[];
  /** Total contributors for that week, capped display notwithstanding. */
  contributorsTotal: number;
  /** How many contributors the display list carries at once. */
  contributorsPageSize: number;
  /** Opaque cursor for the next page of this week's contributors, if any. */
  contributorsCursor: string | null;
  /** Whether more contributors remain beyond the ones shown. */
  contributorsHasMore: boolean;
  /** Opaque cursor for paging settled expeditions. */
  cursor: string;
}

export interface ExpeditionView {
  /** The server clock when this view was built, in epoch milliseconds. */
  serverNow: number;
  /** The next UTC midnight, when every member's daily cap is whole again. */
  capResetsAt: number;
  key: string;
  name: string;
  description: string;
  worldId: string;
  worldName: string;
  periodStart: number;
  periodEnd: number;
  target: number;
  progress: number;
  percent: number;
  stage: number;
  stages: ExpeditionStageView[];
  /** Gold the guild has banked so far, and the whole pool. */
  bankedGold: number;
  poolGold: number;
  itemCount: number;
  guildXp: number;
  /** How this week's target was set, in words the player can check. */
  targetNote: string;
  you: {
    points: number;
    today: number;
    cap: number;
    overflow: number;
    /** Gold from the most recent settlement, or null when none is settled yet. */
    lastGold: number | null;
  };
  contributors: ExpeditionContributorView[];
  /** Total contributors this week, capped display notwithstanding. */
  contributorsTotal: number;
  /** How many contributors the display list carries at once. */
  contributorsPageSize: number;
  /** Opaque cursor for the next page of this week's contributors, if any. */
  contributorsCursor: string | null;
  /** Whether more contributors remain beyond the ones shown. */
  contributorsHasMore: boolean;
  /** Item names appear only after settlement. */
  pool: { gold: number; items: number };
  history: ExpeditionHistoryView[];
  /** Total settled expeditions kept for this guild. */
  historyTotal: number;
  /** How many settled expeditions the view carries at once. */
  historyPageSize: number;
  cue: string | null;
}

export interface ExpeditionHistoryPage {
  history: ExpeditionHistoryView[];
  total: number;
  pageSize: number;
}

/* ------------------------------------------------------------------- db -- */

function guildOf(charId: string): { id: string } | undefined {
  return one<{ id: string }>(
    'SELECT g.id FROM guild_members m JOIN guilds g ON g.id = m.guild_id WHERE m.char_id = ?',
    charId,
  );
}

function rosterSize(guildId: string): number {
  return one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_members WHERE guild_id = ?', guildId)!.n;
}

/** Members who put points on last week's bar; zero when nobody did. */
function contributorsLastPeriod(guildId: string, periodStart: number): number {
  const previous = one<{ id: string }>(
    'SELECT id FROM guild_expeditions WHERE guild_id = ? AND period_start < ? ORDER BY period_start DESC LIMIT 1',
    guildId,
    periodStart,
  );
  if (!previous) return 0;
  return one<{ n: number }>(
    'SELECT COUNT(DISTINCT char_id) AS n FROM guild_expedition_contributions WHERE expedition_id = ?',
    previous.id,
  )!.n;
}

function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function stageFor(progress: number, target: number, def: ExpeditionDef): number {
  let stage = 0;
  for (const threshold of EXPEDITION_STAGE_THRESHOLDS) {
    if (progress >= Math.ceil(target * threshold)) stage += 1;
  }
  return Math.min(3, stage, def.stages.length);
}

function stageThresholds(target: number): number[] {
  return EXPEDITION_STAGE_THRESHOLDS.map((threshold) => Math.ceil(target * threshold));
}

function worldName(worldId: string): string {
  return WORLD_BY_ID.get(worldId)?.name ?? worldId;
}

/* ------------------------------------------------------------- lifecycle -- */

function rowFor(guildId: string, periodStart: number): ExpeditionRow | undefined {
  return one<ExpeditionRow>(
    'SELECT * FROM guild_expeditions WHERE guild_id = ? AND period_start = ?',
    guildId,
    periodStart,
  );
}

/**
 * The guild's row for this week, created on first use. The target is written
 * once: a mid-week join or leave does not move the bar under anyone's feet.
 */
export function ensureExpedition(guildId: string, now = Date.now()): ExpeditionRow {
  const periodStart = expeditionPeriodStart(now);
  const existing = rowFor(guildId, periodStart);
  if (existing) return existing;

  const def = expeditionDefForPeriod(periodStart);
  const active = contributorsLastPeriod(guildId, periodStart);
  const roster = active > 0 ? active : Math.max(1, rosterSize(guildId));
  const target = expeditionTargetFor(def, roster);
  const row: ExpeditionRow = {
    id: randomUUID(),
    guild_id: guildId,
    expedition_key: def.key,
    period_start: periodStart,
    target,
    progress: 0,
    stage: 0,
    status: 'active',
    settled_at: null,
    created_at: now,
  };
  try {
    run(
      `INSERT INTO guild_expeditions
         (id, guild_id, expedition_key, period_start, target, progress, stage, status, settled_at, created_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, 'active', NULL, ?)`,
      row.id,
      guildId,
      def.key,
      periodStart,
      target,
      now,
    );
  } catch (err) {
    // Two requests can race the first read of a new week; the unique row wins.
    if (!/UNIQUE|duplicate key/i.test(String((err as Error).message))) throw err;
    return rowFor(guildId, periodStart)!;
  }
  return row;
}

/** Every expedition of this guild whose week has ended is settled, once. */
function settleExpired(guildId: string, now: number): void {
  const current = expeditionPeriodStart(now);
  const stale = all<ExpeditionRow>(
    "SELECT * FROM guild_expeditions WHERE guild_id = ? AND status = 'active' AND period_start < ?",
    guildId,
    current,
  );
  for (const row of stale) settleExpedition(row.id, now);
}

/** The bag first, then the guild vault. Nothing is ever deleted. */
function deliverItem(charId: string, item: ItemInstance, guildId: string, expeditionId: string): 'bag' | 'vault' | 'lost' {
  const used = one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE char_id = ?', charId)!.n;
  if (used < INVENTORY_CAPACITY) {
    addItem(charId, item, 1, {
      kind: 'reward',
      refType: 'guild_expedition_item',
      refId: expeditionId,
    });
    return 'bag';
  }
  if (vaultHasRoom(guildId)) {
    run(
      'INSERT INTO guild_bank (id, guild_id, item_json, qty, deposited_by, deposited_at) VALUES (?, ?, ?, 1, NULL, ?)',
      randomUUID(),
      guildId,
      JSON.stringify(item),
      Date.now(),
    );
    return 'vault';
  }
  // The last resort: say so in the ledger rather than drop the item silently.
  return 'lost';
}

function vaultHasRoom(guildId: string): boolean {
  const guild = one<{ xp: number }>('SELECT xp FROM guilds WHERE id = ?', guildId);
  if (!guild) return false;
  const level = [...GUILD_LEVELS].reverse().find((entry) => guild.xp >= entry.xp)!;
  const vault = one<{ level: number }>(
    "SELECT level FROM guild_upgrades WHERE guild_id = ? AND upgrade_key = 'vault'",
    guildId,
  );
  const limit = level.bankSlots + (vault?.level ?? 0) * (GUILD_UPGRADE_BY_KEY.get('vault')!.effect.bankSlots ?? 0);
  const used = one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE guild_id = ?', guildId)!.n;
  return used < limit;
}

function notify(charIds: string[], reason: 'mission' | 'expedition', actorName: string): void {
  for (const charId of charIds) {
    sendToChar(charId, { type: 'guild', reason, actorCharId: '', actorName, at: Date.now() });
  }
}

/**
 * Pay one expedition and close it. The guard and the payout ledger make a second
 * call a no-op, so a lazy read and a lazy contribution can both try.
 */
export function settleExpedition(expeditionId: string, now = Date.now()): boolean {
  return tx(() => {
    const row = one<ExpeditionRow>(
      "SELECT * FROM guild_expeditions WHERE id = ? AND status = 'active' AND settled_at IS NULL",
      expeditionId,
    );
    if (!row) return false;
    const def = EXPEDITION_BY_KEY.get(row.expedition_key);
    if (!def) {
      run("UPDATE guild_expeditions SET status = 'settled', settled_at = ? WHERE id = ?", now, expeditionId);
      return false;
    }

    const contributions = all<ContributionRow>(
      'SELECT * FROM guild_expedition_contributions WHERE expedition_id = ? ORDER BY points DESC, char_id',
      expeditionId,
    );

    // Banked stages pay their share of the pool whether or not the bar reached
    // 100 percent. An unfinished expedition simply ends with what it banked.
    const poolGold = expeditionBankedGold(def, row.stage);
    const paid = new Map<string, number>();
    let paidTotal = 0;
    if (poolGold > 0 && contributions.length > 0) {
      const qualified = contributions.filter((c) => c.points >= EXPEDITION_FLOOR_POINTS);
      const floorEach = qualified.length > 0 ? Math.floor((poolGold * EXPEDITION_FLOOR_SHARE) / qualified.length) : 0;
      const rest = poolGold - floorEach * qualified.length;
      const totalPoints = contributions.reduce((sum, c) => sum + c.points, 0);
      for (const contributor of contributions) {
        const minimum = contributor.points >= EXPEDITION_FLOOR_POINTS ? floorEach : 0;
        const proportional = totalPoints > 0 ? Math.floor((rest * contributor.points) / totalPoints) : 0;
        const gold = minimum + proportional;
        if (gold > 0) {
          paid.set(contributor.char_id, gold);
          paidTotal += gold;
        }
      }
    }
    // Rounding never creates gold: whatever the floors and shares leave behind
    // stays with the guild.
    if (poolGold > paidTotal) {
      run(
        'UPDATE guilds SET treasury = treasury + ?, updated_at = ? WHERE id = ?',
        poolGold - paidTotal,
        now,
        row.guild_id,
      );
    }

    // Items only at a completed bar (stage 3), drawn weighted by points with at
    // most two to anyone. Everything is server-side.
    const delivered = new Map<string, string[]>();
    if (row.stage >= 3) {
      const eligible = contributions.filter((c) => c.points > 0);
      for (let index = 0; index < def.itemCount && eligible.length > 0; index += 1) {
        const open = eligible.filter((c) => (delivered.get(c.char_id)?.length ?? 0) < EXPEDITION_ITEM_LIMIT);
        if (open.length === 0) break;
        const winner = weightedPick(open.map((c) => ({ item: c, weight: Math.max(1, c.points) })));
        const template = def.loot[index % def.loot.length]!;
        const item = generateItem(template, 'uncommon');
        const where = deliverItem(winner.char_id, item, row.guild_id, expeditionId);
        if (where === 'lost') continue;
        delivered.set(winner.char_id, [...(delivered.get(winner.char_id) ?? []), item.name]);
      }
    }

    // The ledger is written in the same transaction as the grants; each row is
    // the receipt for what that member received, items included.
    for (const contributor of contributions) {
      if (!paid.has(contributor.char_id) && !delivered.has(contributor.char_id)) continue;
      run(
        `INSERT INTO guild_expedition_payouts (expedition_id, char_id, gold, items_json, paid_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (expedition_id, char_id) DO NOTHING`,
        expeditionId,
        contributor.char_id,
        paid.get(contributor.char_id) ?? 0,
        JSON.stringify(delivered.get(contributor.char_id) ?? []),
        now,
      );
      const goldPaid = paid.get(contributor.char_id) ?? 0;
      if (goldPaid > 0) {
        run('UPDATE characters SET gold = gold + ? WHERE id = ?', goldPaid, contributor.char_id);
        recordGold(contributor.char_id, goldPaid, loadCharacterOrThrow(contributor.char_id).gold, {
          kind: 'reward',
          refType: 'guild_expedition',
          refId: expeditionId,
          at: now,
        });
      }
      const gold = paid.get(contributor.char_id) ?? 0;
      const items = delivered.get(contributor.char_id) ?? [];
      if (gold > 0 || items.length > 0) {
        const online = sendToChar(contributor.char_id, {
          type: 'guild',
          reason: 'expedition',
          actorCharId: '',
          actorName: `${def.name} settled: ${gold} gold${items.length > 0 ? `, ${items.join(', ')}` : ''}`,
          at: now,
        });
        // An offline member still receives their share: gold is paid directly
        // above, and the post leaves a letter that says what arrived. This is
        // the one real system-mail caller; nothing is paid twice.
        if (!online) {
          sendSystemMail(
            contributor.char_id,
            `${def.name} settled`,
            `Your guild expedition came to rest. Your share was ${gold} gold${items.length > 0 ? `, and the party found ${items.join(', ')}` : ''}. The gold is already with you.`,
          );
        }
      }
    }

    run(
      "UPDATE guild_expeditions SET status = 'settled', settled_at = ?, progress = ? WHERE id = ? AND settled_at IS NULL",
      now,
      Math.min(row.target, row.progress),
      expeditionId,
    );
    return true;
  });
}

/** Disbanding pays the banked stages before the guild row goes away. */
export function settleForDisband(guildId: string, now = Date.now()): void {
  const rows = all<ExpeditionRow>("SELECT * FROM guild_expeditions WHERE guild_id = ? AND status = 'active'", guildId);
  for (const row of rows) settleExpedition(row.id, now);
}

/* ---------------------------------------------------------- contribution -- */

/**
 * One victory, from inside the fight's own transaction. The guild gets the
 * points the server resolves; a failed fight never reaches here, and a
 * non-member is a no-op. Over the daily cap the points are recorded as overflow
 * and move nothing.
 */
export function recordExpeditionContribution(
  charId: string,
  options: { enemyLevel: number; boss: boolean; worldId: string },
): void {
  const guild = guildOf(charId);
  if (!guild) return;
  // Lone Road: the vow earns nothing from the weekly shared job. The guild is
  // not punished, because no points are written for this member at all.
  if (blocksExpedition(charId)) return;
  const now = Date.now();
  tx(() => {
    settleExpired(guild.id, now);
    const row = ensureExpedition(guild.id, now);
    if (row.status !== 'active') return;
    const def = EXPEDITION_BY_KEY.get(row.expedition_key);
    if (!def) return;

    const points = expeditionPointsFor({
      enemyLevel: options.enemyLevel,
      boss: options.boss,
      inExpeditionWorld: options.worldId === def.worldId,
    });
    if (points <= 0) return;

    const day = utcDay(now);
    const usedRow = one<{ points: number }>(
      'SELECT points FROM guild_expedition_daily WHERE expedition_id = ? AND char_id = ? AND day = ?',
      row.id,
      charId,
      day,
    );
    const used = usedRow?.points ?? 0;
    const counted = Math.min(points, Math.max(0, EXPEDITION_DAILY_CAP - used));
    const overflow = points - counted;
    if (counted > 0) {
      run(
        `INSERT INTO guild_expedition_daily (expedition_id, char_id, day, points) VALUES (?, ?, ?, ?)
         ON CONFLICT (expedition_id, char_id, day) DO UPDATE SET points = guild_expedition_daily.points + excluded.points`,
        row.id,
        charId,
        day,
        counted,
      );
    }
    run(
      `INSERT INTO guild_expedition_contributions
         (expedition_id, char_id, points, overflow_points, first_at, last_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (expedition_id, char_id) DO UPDATE SET
         points = guild_expedition_contributions.points + excluded.points,
         overflow_points = guild_expedition_contributions.overflow_points + excluded.overflow_points,
         last_at = excluded.last_at`,
      row.id,
      charId,
      counted,
      overflow,
      now,
      now,
    );

    if (counted > 0) {
      const progress = Math.min(row.target, row.progress + counted);
      const stage = stageFor(progress, row.target, def);
      run('UPDATE guild_expeditions SET progress = ?, stage = ? WHERE id = ?', progress, stage, row.id);
      if (stage > row.stage) {
        // A stage banks its guild experience the moment it is reached; the gold
        // and items are held for settlement so every contributor shares them.
        for (let index = row.stage; index < stage; index += 1) {
          const xp = Math.round(def.guildXp * EXPEDITION_STAGE_SHARES[index]!);
          if (xp > 0) addGuildXp(guild.id, xp);
        }
        notify(
          all<{ char_id: string }>('SELECT char_id FROM guild_members WHERE guild_id = ?', guild.id).map(
            (member) => member.char_id,
          ),
          'mission',
          `${def.name} reached ${EXPEDITION_STAGE_LABELS[stage - 1] ?? 'a stage'}`,
        );
      }
    }
  });
}

/* ------------------------------------------------------------------ view -- */

function contributorNames(ids: string[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const id of ids) {
    const row = one<{ name: string }>('SELECT name FROM characters WHERE id = ?', id);
    names.set(id, row?.name ?? 'Departed member');
  }
  return names;
}

function blockedClause(blocked: Set<string>): { sql: string; params: string[] } {
  if (blocked.size === 0) return { sql: '', params: [] };
  const placeholders = [...blocked].map(() => '?').join(', ');
  return { sql: ` AND char_id NOT IN (${placeholders})`, params: [...blocked] };
}

function expeditionHistoryCursorOf(before: string | null | undefined): { periodStart: number; id: string } | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const periodStart = Number(before.slice(0, cut));
  const id = before.slice(cut + 1);
  if (!Number.isInteger(periodStart) || periodStart < 0 || id.length > 64) return null;
  return { periodStart, id };
}

function expeditionHistoryTotal(guildId: string): number {
  return one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM guild_expeditions WHERE guild_id = ? AND status = 'settled'",
    guildId,
  )?.n ?? 0;
}

function settledExpeditionRows(guildId: string, cursor: { periodStart: number; id: string } | null): ExpeditionRow[] {
  return all<ExpeditionRow>(
    "SELECT * FROM guild_expeditions WHERE guild_id = ? AND status = 'settled'" +
      (cursor ? ' AND (period_start < ? OR (period_start = ? AND id < ?))' : '') +
      ' ORDER BY period_start DESC, id DESC LIMIT ?',
    ...(cursor
      ? [guildId, cursor.periodStart, cursor.periodStart, cursor.id, EXPEDITION_HISTORY_PAGE_SIZE]
      : [guildId, EXPEDITION_HISTORY_PAGE_SIZE]),
  );
}

function historyEntry(row: ExpeditionRow, charId: string): ExpeditionHistoryView {
  const blocked = blockedPeerIds(charId);
  const { sql: blockedSql, params: blockedParams } = blockedClause(blocked);
  const def = EXPEDITION_BY_KEY.get(row.expedition_key);
  const payouts = all<PayoutRow>('SELECT * FROM guild_expedition_payouts WHERE expedition_id = ?', row.id);
  const mine = payouts.find((payout) => payout.char_id === charId);
  const contributions = all<ContributionRow>(
    'SELECT * FROM guild_expedition_contributions WHERE expedition_id = ?' + blockedSql + ' ORDER BY points DESC, char_id ASC LIMIT ?',
    row.id,
    ...blockedParams,
    EXPEDITION_HISTORY_CONTRIBUTOR_PAGE_SIZE,
  );
  const contributorTotal =
    one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_expedition_contributions WHERE expedition_id = ?' + blockedSql, row.id, ...blockedParams)?.n ?? 0;
  const contributorsCursor =
    contributions.length > 0 && contributions.length < contributorTotal
      ? `${contributions[contributions.length - 1]!.points}:${contributions[contributions.length - 1]!.char_id}`
      : null;
  const mineContribution = one<{ points: number }>(
    'SELECT points FROM guild_expedition_contributions WHERE expedition_id = ? AND char_id = ?',
    row.id,
    charId,
  );
  const names = contributorNames(contributions.map((contribution) => contribution.char_id));
  let yourItems: string[] = [];
  try {
    yourItems = mine ? (JSON.parse(mine.items_json) as string[]) : [];
  } catch {
    yourItems = [];
  }
  return {
    key: row.expedition_key,
    name: def?.name ?? row.expedition_key,
    periodStart: row.period_start,
    stage: row.stage,
    target: row.target,
    progress: row.progress,
    gold: def ? expeditionBankedGold(def, row.stage) : 0,
    yourGold: mine?.gold ?? 0,
    yourItems,
    yourPoints: mineContribution?.points ?? 0,
    contributors: contributions.map((contribution) => ({
      name: names.get(contribution.char_id) ?? 'Departed member',
      points: contribution.points,
      you: contribution.char_id === charId,
      cursor: `${contribution.points}:${contribution.char_id}`,
    })),
    contributorsTotal: contributorTotal,
    contributorsPageSize: EXPEDITION_HISTORY_CONTRIBUTOR_PAGE_SIZE,
    contributorsCursor,
    contributorsHasMore: contributions.length < contributorTotal,
    cursor: `${row.period_start}:${row.id}`,
  };
}

function historyFor(guildId: string, charId: string, cursor: { periodStart: number; id: string } | null = null): ExpeditionHistoryView[] {
  return settledExpeditionRows(guildId, cursor).map((row) => historyEntry(row, charId));
}

function isCharacterId(value: unknown): boolean {
  if (typeof value === 'string') {
    return Boolean(one<{ id: string }>('SELECT id FROM characters WHERE id = ?', value));
  }
  if (value && typeof value === 'object' && 'id' in (value as Record<string, unknown>)) {
    const id = (value as { id: unknown }).id;
    return typeof id === 'string' && Boolean(one<{ id: string }>('SELECT id FROM characters WHERE id = ?', id));
  }
  return false;
}

function expeditionCharIdOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'id' in (value as Record<string, unknown>)) {
    return String((value as { id: unknown }).id);
  }
  throw new HttpError(400, 'You are not in a guild.', 'no_guild');
}

function expeditionContributorCursorOf(before: unknown): { points: number; charId: string } | null {
  if (!before) return null;
  if (typeof before === 'object') {
    const obj = before as Record<string, unknown>;
    const value =
      obj.cursor ?? obj.before ?? obj.nextCursor ?? obj.next ?? obj.nextBefore ?? obj.contributorCursor ?? obj.contributorsCursor;
    return expeditionContributorCursorOf(value);
  }
  if (typeof before !== 'string') return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const points = Number(before.slice(0, cut));
  const charId = before.slice(cut + 1);
  if (!Number.isInteger(points) || points < 0 || charId.length === 0 || charId.length > 64) return null;
  return { points, charId };
}

function expeditionContributorRankBase(expeditionId: string, points: number, charId: string, viewerCharId?: string | null): number {
  const blocked = viewerCharId ? blockedPeerIds(viewerCharId) : new Set<string>();
  const { sql: blockedSql, params: blockedParams } = blockedClause(blocked);
  return (
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM guild_expedition_contributions
        WHERE expedition_id = ? AND (points > ? OR (points = ? AND char_id < ?))${blockedSql}`,
      expeditionId,
      points,
      points,
      charId,
      ...blockedParams,
    )?.n ?? 0
  );
}

function pageExpeditionContributors(
  row: ExpeditionRow,
  viewerCharId: string,
  before: unknown,
  pageSize: number,
): ExpeditionContributorsPage {
  const blocked = blockedPeerIds(viewerCharId);
  const { sql: blockedSql, params: blockedParams } = blockedClause(blocked);

  const parsedCursor = expeditionContributorCursorOf(before);
  let cursor: { points: number; charId: string } | null = null;
  if (parsedCursor) {
    const visible = one<{ ok: number }>(
      'SELECT 1 AS ok FROM guild_expedition_contributions WHERE expedition_id = ? AND points = ? AND char_id = ?' + blockedSql,
      row.id,
      parsedCursor.points,
      parsedCursor.charId,
      ...blockedParams,
    );
    if (visible) cursor = parsedCursor;
  }

  const base = cursor ? expeditionContributorRankBase(row.id, cursor.points, cursor.charId, viewerCharId) + 1 : 0;
  const rows = all<ContributionRow>(
    'SELECT * FROM guild_expedition_contributions WHERE expedition_id = ?' + blockedSql +
      (cursor ? ' AND (points < ? OR (points = ? AND char_id > ?))' : '') +
      ' ORDER BY points DESC, char_id ASC LIMIT ?',
    ...(cursor
      ? [row.id, ...blockedParams, cursor.points, cursor.points, cursor.charId, pageSize]
      : [row.id, ...blockedParams, pageSize]),
  );
  const total =
    one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_expedition_contributions WHERE expedition_id = ?' + blockedSql, row.id, ...blockedParams)?.n ?? 0;
  const nameMap = contributorNames([
    ...rows.map((contribution) => contribution.char_id),
    viewerCharId,
  ]);
  const contributors = rows.map((contribution) => ({
    name: nameMap.get(contribution.char_id) ?? 'Departed member',
    points: contribution.points,
    you: contribution.char_id === viewerCharId,
    cursor: `${contribution.points}:${contribution.char_id}`,
  }));
  let standing: ExpeditionContributorView | null = null;
  const mine = one<ContributionRow>(
    'SELECT * FROM guild_expedition_contributions WHERE expedition_id = ? AND char_id = ?' + blockedSql,
    row.id,
    viewerCharId,
    ...blockedParams,
  );
  if (mine) {
    standing = {
      name: nameMap.get(viewerCharId) ?? 'Departed member',
      points: mine.points,
      you: true,
      cursor: `${mine.points}:${viewerCharId}`,
    };
  }
  const hasMore = base + contributors.length < total;
  const nextCursor = hasMore && contributors.length > 0 ? contributors[contributors.length - 1]!.cursor ?? null : null;
  return {
    contributors,
    entries: contributors,
    results: contributors,
    rows: contributors,
    total,
    totalContributors: total,
    contributorsTotal: total,
    pageSize,
    contributorsPageSize: pageSize,
    hasMore,
    cursor: nextCursor,
    nextCursor,
    next: nextCursor,
    before: nextCursor,
    nextBefore: nextCursor,
    nextOffset: null,
    standing,
  };
}

export function expeditionContributorsPage(charOrId: unknown, before: unknown = null): ExpeditionContributorsPage {
  const charId = expeditionCharIdOf(charOrId);
  const guild = guildOf(charId);
  if (!guild) throw new HttpError(400, 'You are not in a guild.', 'no_guild');
  const now = Date.now();
  settleExpired(guild.id, now);
  const row = ensureExpedition(guild.id, now);
  return pageExpeditionContributors(row, charId, before, EXPEDITION_CONTRIBUTOR_PAGE_SIZE);
}

function resolveSettledExpedition(guildId: string, week: unknown): ExpeditionRow | undefined {
  if (week == null) {
    return one<ExpeditionRow>(
      "SELECT * FROM guild_expeditions WHERE guild_id = ? AND status = 'settled' ORDER BY period_start DESC, id DESC LIMIT 1",
      guildId,
    );
  }
  if (typeof week === 'object') {
    const obj = week as Record<string, unknown>;
    week = obj.cursor ?? obj.before ?? obj.week ?? obj.id ?? obj.periodStart ?? obj.period_start ?? obj.expeditionId;
  }
  if (typeof week === 'string') {
    const parsed = expeditionHistoryCursorOf(week);
    if (parsed) {
      const row = one<ExpeditionRow>(
        "SELECT * FROM guild_expeditions WHERE guild_id = ? AND status = 'settled' AND period_start = ? AND id = ?",
        guildId,
        parsed.periodStart,
        parsed.id,
      );
      if (row) return row;
    }
    const byId = one<ExpeditionRow>(
      "SELECT * FROM guild_expeditions WHERE guild_id = ? AND status = 'settled' AND id = ?",
      guildId,
      week,
    );
    if (byId) return byId;
    const number = Number(week);
    if (Number.isInteger(number)) {
      const byPeriod = one<ExpeditionRow>(
        "SELECT * FROM guild_expeditions WHERE guild_id = ? AND status = 'settled' AND period_start = ?",
        guildId,
        number,
      );
      if (byPeriod) return byPeriod;
    }
    return undefined;
  }
  if (typeof week === 'number') {
    return one<ExpeditionRow>(
      "SELECT * FROM guild_expeditions WHERE guild_id = ? AND status = 'settled' AND period_start = ?",
      guildId,
      week,
    );
  }
  return undefined;
}

export function expeditionHistoryContributorsPage(...args: unknown[]): ExpeditionContributorsPage {
  let viewer: unknown = null;
  let week: unknown = null;
  let before: unknown = null;
  if (args.length === 1) {
    viewer = args[0];
  } else if (args.length === 2) {
    if (isCharacterId(args[0]) && !isCharacterId(args[1])) {
      viewer = args[0];
      week = args[1];
    } else if (!isCharacterId(args[0]) && isCharacterId(args[1])) {
      week = args[0];
      viewer = args[1];
    } else {
      viewer = args[0];
      before = args[1];
    }
  } else if (args.length >= 3) {
    const chars = args.filter(isCharacterId);
    const nonChars = args.filter((value) => !isCharacterId(value));
    viewer = chars[0] ?? args[0];
    week = nonChars[0];
    before = nonChars[1] ?? null;
  }
  const charId = expeditionCharIdOf(viewer);
  const guild = guildOf(charId);
  if (!guild) throw new HttpError(400, 'You are not in a guild.', 'no_guild');
  const row = resolveSettledExpedition(guild.id, week);
  if (!row) throw new HttpError(400, 'You are not in a guild.', 'no_guild');
  return pageExpeditionContributors(row, charId, before, EXPEDITION_HISTORY_CONTRIBUTOR_PAGE_SIZE);
}

export function expeditionContributors(charOrId: unknown): ExpeditionContributorView[] {
  return expeditionContributorsPage(charOrId).contributors;
}

export function expeditionHistoryContributors(...args: unknown[]): ExpeditionContributorView[] {
  return expeditionHistoryContributorsPage(...args).contributors;
}

export const expeditionContributorPage = expeditionContributorsPage;
export const expeditionCurrentContributorsPage = expeditionContributorsPage;
export const currentExpeditionContributorsPage = expeditionContributorsPage;
export const expeditionRosterPage = expeditionContributorsPage;
export const expeditionContributorsRosterPage = expeditionContributorsPage;

export const expeditionHistoryContributorPage = expeditionHistoryContributorsPage;
export const expeditionSettledContributorsPage = expeditionHistoryContributorsPage;
export const settledExpeditionContributorsPage = expeditionHistoryContributorsPage;
export const expeditionHistoryContributorRosterPage = expeditionHistoryContributorsPage;

export function expeditionHistoryPage(charOrId: string | { id: string }, before?: string | null): ExpeditionHistoryPage {
  const char = typeof charOrId === 'string' ? loadCharacterOrThrow(charOrId) : (charOrId as { id: string });
  // Accept either a Character-like object or a plain id holder.
  const charId = (char as { id: string }).id;
  const guild = guildOf(charId);
  if (!guild) throw new HttpError(400, 'You are not in a guild.', 'no_guild');
  const cursor = expeditionHistoryCursorOf(before ?? null);
  return {
    history: historyFor(guild.id, charId, cursor),
    total: expeditionHistoryTotal(guild.id),
    pageSize: EXPEDITION_HISTORY_PAGE_SIZE,
  };
}

export function expeditionHistory(charOrId: string | { id: string }): ExpeditionHistoryView[] {
  return expeditionHistoryPage(charOrId).history;
}

export const settledExpeditionsPage = expeditionHistoryPage;
export const settledExpeditionPage = expeditionHistoryPage;

/** The whole current expedition, as the player sees it. Reading it rolls over. */
export function expeditionView(charId: string): ExpeditionView | null {
  const guild = guildOf(charId);
  if (!guild) return null;
  const now = Date.now();
  settleExpired(guild.id, now);
  const row = ensureExpedition(guild.id, now);
  const def = EXPEDITION_BY_KEY.get(row.expedition_key);
  if (!def) return null;

  const blocked = blockedPeerIds(charId);
  const { sql: blockedSql, params: blockedParams } = blockedClause(blocked);
  const contributions = all<ContributionRow>(
    'SELECT * FROM guild_expedition_contributions WHERE expedition_id = ?' + blockedSql + ' ORDER BY points DESC, char_id ASC LIMIT ?',
    row.id,
    ...blockedParams,
    EXPEDITION_CONTRIBUTOR_PAGE_SIZE,
  );
  const contributorTotal =
    one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_expedition_contributions WHERE expedition_id = ?' + blockedSql, row.id, ...blockedParams)?.n ?? 0;
  const contributorsCursor =
    contributions.length > 0 && contributions.length < contributorTotal
      ? `${contributions[contributions.length - 1]!.points}:${contributions[contributions.length - 1]!.char_id}`
      : null;
  // The roster the target was set from is recovered from the stored target, so
  // the explanation matches the bar even after the roster has changed.
  const roster = Math.max(1, Math.round((row.target * 4) / def.baseTarget));
  const names = contributorNames(contributions.map((contribution) => contribution.char_id));
  const youRow = one<ContributionRow>(
    'SELECT * FROM guild_expedition_contributions WHERE expedition_id = ? AND char_id = ?',
    row.id,
    charId,
  );
  const day = utcDay(now);
  const today = one<{ points: number }>(
    'SELECT points FROM guild_expedition_daily WHERE expedition_id = ? AND char_id = ? AND day = ?',
    row.id,
    charId,
    day,
  );
  const history = historyFor(guild.id, charId, null);
  const historyTotal = expeditionHistoryTotal(guild.id);
  const thresholds = stageThresholds(row.target);

  return {
    serverNow: now,
    // The next UTC midnight: the same boundary utcDay() reads the day from.
    capResetsAt: Math.floor(now / 86_400_000) * 86_400_000 + 86_400_000,
    key: def.key,
    name: def.name,
    description: def.description,
    worldId: def.worldId,
    worldName: worldName(def.worldId),
    periodStart: row.period_start,
    periodEnd: expeditionPeriodEnd(now),
    target: row.target,
    progress: row.progress,
    percent: row.target > 0 ? Math.min(100, Math.round((row.progress / row.target) * 100)) : 0,
    stage: row.stage,
    stages: thresholds.map((at, index) => ({
      at,
      label: EXPEDITION_STAGE_LABELS[index] ?? `Stage ${index + 1}`,
      reached: row.progress >= at,
    })),
    bankedGold: expeditionBankedGold(def, row.stage),
    poolGold: def.gold,
    itemCount: def.itemCount,
    guildXp: def.guildXp,
    targetNote: `Target ${row.target}: ${roster} active ${roster === 1 ? 'member' : 'members'} last week, from ${def.baseTarget} for a guild of four.`,
    you: {
      points: youRow?.points ?? 0,
      today: today?.points ?? 0,
      cap: EXPEDITION_DAILY_CAP,
      overflow: youRow?.overflow_points ?? 0,
      lastGold: history[0]?.yourGold ?? null,
    },
    contributors: contributions.map((contribution) => ({
      name: names.get(contribution.char_id) ?? 'Departed member',
      points: contribution.points,
      you: contribution.char_id === charId,
      cursor: `${contribution.points}:${contribution.char_id}`,
    })),
    contributorsTotal: contributorTotal,
    contributorsPageSize: EXPEDITION_CONTRIBUTOR_PAGE_SIZE,
    contributorsCursor,
    contributorsHasMore: contributions.length < contributorTotal,
    // Item names appear after settlement, in the history. Until then the pool
    // only says how many there are: nobody is promised one.
    pool: { gold: def.gold, items: def.itemCount },
    history,
    historyTotal,
    historyPageSize: EXPEDITION_HISTORY_PAGE_SIZE,
    cue:
      row.stage > 0
        ? `${def.name}: stage ${row.stage} of 3 · ${row.progress}/${row.target}`
        : history.length > 0
          ? `Last expedition settled: ${history[0]!.yourGold} gold, ${history[0]!.yourPoints} points`
          : null,
  };
}
