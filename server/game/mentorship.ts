/**
 * Mentorship services: request, accept, decline, end and claim.
 *
 * A pair is one row. The snapshot columns are written at acceptance, so a level,
 * quest count or trade tier that was already true before the pairing cannot pay.
 * The claimed ledger is the only new counter; every other milestone is read from
 * the tables the game already keeps.
 *
 * The mentee receives a small gold and consumable reward. The mentor receives
 * honour points and titles only. Nothing here touches experience, a combat stat,
 * a drop chance or a price.
 *
 * A refusal happens before a write. A claim is one conditional update on the
 * claimed ledger, so two claims cannot both pay. A pair that ends keeps what it
 * already claimed and forfeits the rest.
 */
import { randomUUID } from 'node:crypto';
import { all, audit, one, run, tx } from '../db.ts';
import { HttpError } from '../http.ts';
import type { Character } from '../core.ts';
import { ITEM_BY_ID } from '../content/items.ts';
import { PROFESSION_IDS, tierFor } from '../content/professions.ts';
import {
  GRADUATION_LEVEL,
  MAX_ACTIVE_MENTEES,
  MAX_NEW_PAIRS_PER_DAY,
  MENTEE_MAX_LEVEL,
  MENTORSHIP_GOLD_TOTAL,
  MENTORSHIP_MILESTONE_BY_ID,
  MENTORSHIP_MILESTONES,
  MENTORSHIP_POINTS_TOTAL,
  MENTORSHIP_REQUEST_TTL_DAYS,
  MENTORSHIP_REQUEST_TTL_MS,
  MENTOR_LIFETIME_TITLES,
  MENTOR_MILESTONE_TITLES,
  MENTOR_MIN_LEVEL,
  mentorLifetimeTitles,
  mentorMilestoneTitleCount,
  nextLifetimeTitle,
  type MentorshipMilestoneDef,
  type MentorshipMilestoneId,
} from '../content/mentorship.ts';
import {
  addItem,
  grantGold,
  grantTitle,
  loadCharacterOrThrow,
  saveCharacter,
} from './character.ts';
import { generateItem } from './loot.ts';
import { blockedPeerIds, pairBlocked } from './blocks.ts';
import { sendSystemMail } from './mail.ts';
import { sendToChar } from '../hub.ts';

type MentorshipStatus = 'pending' | 'active' | 'ended' | 'graduated' | 'expired';

interface MentorshipRow {
  id: string;
  mentor_char_id: string;
  mentee_char_id: string;
  status: MentorshipStatus;
  snapshot_level: number;
  snapshot_quests: number;
  snapshot_tier: number;
  milestones_claimed_json: string;
  created_at: number;
  accepted_at: number | null;
  closed_at: number | null;
  ended_by_char_id: string | null;
  requested_by_char_id: string;
}

interface CharFacts {
  id: string;
  userId: string;
  name: string;
  level: number;
  prestige: number;
  graduated: boolean;
  mentorPoints: number;
}

export interface MentorshipMilestoneView {
  id: MentorshipMilestoneId;
  label: string;
  description: string;
  points: number;
  gold: number;
  itemName: string;
  reached: boolean;
  preMet: boolean;
  claimed: boolean;
  graduates: boolean;
}

export interface MentorshipPairView {
  id: string;
  role: 'mentor' | 'mentee';
  otherName: string;
  otherLevel: number;
  status: MentorshipStatus;
  createdAt: number;
  acceptedAt: number | null;
  closedAt: number | null;
  claimedCount: number;
  pointsEarned: number;
  milestones: MentorshipMilestoneView[];
  /** Opaque cursor for paging settled mentorship pairs. */
  cursor: string;
}

export const MENTORSHIP_HISTORY_PAGE_SIZE = 5;
export const MENTORSHIP_HISTORY_LIMIT = MENTORSHIP_HISTORY_PAGE_SIZE;
export const MENTORSHIP_HISTORY_CAP = MENTORSHIP_HISTORY_PAGE_SIZE;

export interface MentorshipHistoryPage {
  history: MentorshipPairView[];
  /** Alias for readers that name the rows `entries`. */
  entries: MentorshipPairView[];
  /** Alias for readers that name the rows `items`. */
  items: MentorshipPairView[];
  total: number;
  /** Alias for readers that name the count `historyTotal`. */
  historyTotal: number;
  pageSize: number;
}
export type MentorshipPage = MentorshipHistoryPage;
export type MentorshipsPage = MentorshipHistoryPage;

export interface MentorshipRequestView {
  id: string;
  name: string;
  level: number;
  role: 'mentor' | 'mentee';
  createdAt: number;
  expiresAt: number;
}

export interface MentorshipView {
  role: 'mentor' | 'mentee' | null;
  eligibility: {
    canMentor: boolean;
    canMentee: boolean;
    graduated: boolean;
    reason: string;
  };
  points: {
    mentorPoints: number;
    nextLifetime: { points: number; title: string } | null;
    lifetimeTitles: { points: number; title: string; earned: boolean }[];
    milestoneTitles: { at: number; title: string; earned: boolean }[];
  };
  activeMentees: number;
  maxMentees: number;
  acceptedToday: number;
  maxNewPerDay: number;
  pairs: MentorshipPairView[];
  incoming: MentorshipRequestView[];
  outgoing: MentorshipRequestView[];
  history: MentorshipPairView[];
  historyTotal: number;
  historyPageSize: number;
  catalog: {
    milestones: { id: string; label: string; description: string; points: number; gold: number; itemName: string }[];
    mentorMilestoneTitles: { at: number; title: string }[];
    lifetimeTitles: { points: number; title: string }[];
    caps: {
      mentorMinLevel: number;
      menteeMaxLevel: number;
      graduationLevel: number;
      maxMentees: number;
      maxNewPerDay: number;
      requestTtlDays: number;
      goldTotal: number;
      pointsTotal: number;
    };
  };
}

/** The chip a profile or sheet shows: a role and a name, nothing else. */
export interface MentorshipChipView {
  role: 'mentor' | 'mentee';
  name: string;
}

function utcDayStart(now = Date.now()): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function parseClaimed(json: string): string[] {
  try {
    const raw = JSON.parse(json) as unknown;
    return Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

function factsFor(charId: string): CharFacts {
  const row = one<{
    id: string;
    user_id: string;
    name: string;
    level: number;
    prestige: number;
    mentorship_graduated: number;
    mentor_points: number;
  }>(
    'SELECT id, user_id, name, level, prestige, mentorship_graduated, mentor_points FROM characters WHERE id = ?',
    charId,
  );
  if (!row) throw new HttpError(404, 'Character not found.', 'no_character');
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    level: row.level,
    prestige: row.prestige,
    graduated: Boolean(row.mentorship_graduated),
    mentorPoints: row.mentor_points,
  };
}

function openAsMentee(charId: string, excludeId?: string): number {
  return (
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM mentorships
        WHERE mentee_char_id = ? AND status IN ('pending', 'active')${excludeId ? ' AND id <> ?' : ''}`,
      ...(excludeId ? [charId, excludeId] : [charId]),
    )?.n ?? 0
  );
}

function activeMentees(mentorId: string): number {
  return (
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM mentorships WHERE mentor_char_id = ? AND status = 'active'",
      mentorId,
    )?.n ?? 0
  );
}

function acceptedToday(mentorId: string, now = Date.now()): number {
  return (
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM mentorships WHERE mentor_char_id = ? AND accepted_at IS NOT NULL AND accepted_at >= ?",
      mentorId,
      utcDayStart(now),
    )?.n ?? 0
  );
}

function mentorEndedToday(mentorId: string, now = Date.now()): boolean {
  return Boolean(
    one<{ ok: number }>(
      `SELECT 1 AS ok FROM mentorships
        WHERE mentor_char_id = ? AND status = 'ended' AND ended_by_char_id = ?
          AND accepted_at IS NOT NULL AND closed_at >= ?
        LIMIT 1`,
      mentorId,
      mentorId,
      utcDayStart(now),
    ),
  );
}

function currentQuests(charId: string): number {
  return (
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM quests WHERE char_id = ? AND (status = 'claimed' OR claimed_journey IS NOT NULL)",
      charId,
    )?.n ?? 0
  );
}

function currentTier(char: Character): number {
  return Math.max(...PROFESSION_IDS.map((id) => tierFor(char.professions[id] ?? 0)));
}

function canMentor(facts: CharFacts): boolean {
  return facts.level >= MENTOR_MIN_LEVEL || facts.prestige >= 1;
}

function canMentee(facts: CharFacts): boolean {
  return facts.level <= MENTEE_MAX_LEVEL && !facts.graduated && openAsMentee(facts.id) === 0;
}

/**
 * Decide which side is the mentor. A character who is both old enough to mentor
 * and young enough to be mentored is resolved against the other side: a pure
 * mentee makes them the mentor, a pure mentor makes them the mentee. Two
 * ambiguous characters are refused rather than guessed.
 */
function resolveRoles(requester: CharFacts, target: CharFacts): { mentor: CharFacts; mentee: CharFacts } | null {
  const requesterMentor = canMentor(requester);
  const requesterMentee = canMentee(requester);
  const targetMentor = canMentor(target);
  const targetMentee = canMentee(target);
  if (requesterMentor && requesterMentee && targetMentor && targetMentee) return null;
  if (requesterMentee && targetMentor && !(requesterMentor && targetMentee)) {
    return { mentor: target, mentee: requester };
  }
  if (requesterMentor && targetMentee && !(requesterMentee && targetMentor)) {
    return { mentor: requester, mentee: target };
  }
  if (requesterMentee && targetMentor) return { mentor: target, mentee: requester };
  if (requesterMentor && targetMentee) return { mentor: requester, mentee: target };
  return null;
}

function sweep(now = Date.now()): void {
  run(
    "UPDATE mentorships SET status = 'expired', closed_at = ? WHERE status = 'pending' AND created_at <= ?",
    now,
    now - MENTORSHIP_REQUEST_TTL_MS,
  );
}

function rowFor(id: string): MentorshipRow | undefined {
  return one<MentorshipRow>('SELECT * FROM mentorships WHERE id = ?', id);
}

function pairRows(charId: string, statuses: MentorshipStatus[]): MentorshipRow[] {
  const placeholders = statuses.map(() => '?').join(', ');
  const blocked = [...blockedPeerIds(charId)];
  const blockedClause =
    blocked.length === 0
      ? ''
      : ` AND NOT ((mentor_char_id = ? AND mentee_char_id IN (${blocked.map(() => '?').join(', ')}))
            OR (mentee_char_id = ? AND mentor_char_id IN (${blocked.map(() => '?').join(', ')})))`;
  const params: any[] = [charId, charId, ...statuses];
  if (blocked.length > 0) {
    params.push(charId, ...blocked, charId, ...blocked);
  }
  return all<MentorshipRow>(
    `SELECT * FROM mentorships
      WHERE (mentor_char_id = ? OR mentee_char_id = ?) AND status IN (${placeholders})${blockedClause}
      ORDER BY COALESCE(accepted_at, created_at) DESC, id DESC`,
    ...params,
  );
}

function otherId(row: MentorshipRow, charId: string): string {
  return row.mentor_char_id === charId ? row.mentee_char_id : row.mentor_char_id;
}

function roleOf(row: MentorshipRow, charId: string): 'mentor' | 'mentee' {
  return row.mentor_char_id === charId ? 'mentor' : 'mentee';
}

function guildFacts(charId: string): { joinedAt: number | null; contributedAt: number | null } {
  const guild = one<{ joined_at: number }>('SELECT joined_at FROM guild_members WHERE char_id = ?', charId);
  const contribution = one<{ first_at: number | null }>(
    'SELECT MIN(first_at) AS first_at FROM guild_expedition_contributions WHERE char_id = ?',
    charId,
  );
  return { joinedAt: guild?.joined_at ?? null, contributedAt: contribution?.first_at ?? null };
}

function milestoneState(
  row: MentorshipRow,
  def: MentorshipMilestoneDef,
  mentee: CharFacts,
): { reached: boolean; preMet: boolean } {
  const acceptedAt = row.accepted_at ?? row.created_at;
  if (def.id === 'level-10' || def.id === 'level-20') {
    const threshold = def.id === 'level-10' ? 10 : 20;
    const preMet = row.snapshot_level >= threshold;
    return { preMet, reached: !preMet && mentee.level >= threshold };
  }
  if (def.id === 'quests-10') {
    const preMet = row.snapshot_quests >= 10;
    return { preMet, reached: !preMet && currentQuests(mentee.id) - row.snapshot_quests >= 10 };
  }
  if (def.id === 'profession-2') {
    const preMet = row.snapshot_tier >= 2;
    const tier = currentTier(loadCharacterOrThrow(mentee.id));
    return { preMet, reached: !preMet && tier >= 2 && tier > row.snapshot_tier };
  }
  if (def.id === 'guild') {
    const facts = guildFacts(mentee.id);
    const joinedAfter = facts.joinedAt !== null && facts.joinedAt >= acceptedAt;
    const contributedAfter = facts.contributedAt !== null && facts.contributedAt >= acceptedAt;
    const preMet = !joinedAfter && !contributedAfter && facts.joinedAt !== null && facts.joinedAt < acceptedAt;
    return { preMet, reached: joinedAfter || contributedAfter };
  }
  const preMet = row.snapshot_level >= GRADUATION_LEVEL;
  return { preMet, reached: !preMet && mentee.level >= GRADUATION_LEVEL };
}

function milestoneViews(row: MentorshipRow, mentee: CharFacts): MentorshipMilestoneView[] {
  const claimed = new Set(parseClaimed(row.milestones_claimed_json));
  return MENTORSHIP_MILESTONES.map((def) => {
    const state = milestoneState(row, def, mentee);
    return {
      id: def.id,
      label: def.label,
      description: def.description,
      points: def.points,
      gold: def.gold,
      itemName: ITEM_BY_ID.get(def.item)?.name ?? def.item,
      reached: state.reached,
      preMet: state.preMet,
      claimed: claimed.has(def.id),
      graduates: Boolean(def.graduates),
    };
  });
}

function pairView(row: MentorshipRow, charId: string): MentorshipPairView {
  const other = factsFor(otherId(row, charId));
  const mentee = factsFor(row.mentee_char_id);
  const claimed = parseClaimed(row.milestones_claimed_json);
  return {
    id: row.id,
    role: roleOf(row, charId),
    otherName: other.name,
    otherLevel: other.level,
    status: row.status,
    createdAt: row.created_at,
    acceptedAt: row.accepted_at,
    closedAt: row.closed_at,
    claimedCount: claimed.length,
    pointsEarned: MENTORSHIP_MILESTONES.filter((def) => claimed.includes(def.id)).reduce(
      (sum, def) => sum + def.points,
      0,
    ),
    milestones: milestoneViews(row, mentee),
    cursor: `${row.accepted_at ?? row.created_at}:${row.id}`,
  };
}

function requestView(row: MentorshipRow, charId: string): MentorshipRequestView {
  const other = factsFor(otherId(row, charId));
  return {
    id: row.id,
    name: other.name,
    level: other.level,
    role: roleOf(row, charId),
    createdAt: row.created_at,
    expiresAt: row.created_at + MENTORSHIP_REQUEST_TTL_MS,
  };
}

function claimedForMentor(mentorId: string): number {
  return all<{ milestones_claimed_json: string }>(
    'SELECT milestones_claimed_json FROM mentorships WHERE mentor_char_id = ?',
    mentorId,
  ).reduce((sum, row) => sum + parseClaimed(row.milestones_claimed_json).length, 0);
}

function mentorshipHistoryCursorOf(before: string | null | undefined): { at: number; id: string } | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const at = Number(before.slice(0, cut));
  const id = before.slice(cut + 1);
  if (!Number.isInteger(at) || at < 0 || id.length > 64) return null;
  return { at, id };
}


function mentorshipHistoryTotalFor(charId: string): number {
  const blocked = [...blockedPeerIds(charId)];
  const blockedClause =
    blocked.length === 0
      ? ''
      : ` AND NOT ((mentor_char_id = ? AND mentee_char_id IN (${blocked.map(() => '?').join(', ')}))
            OR (mentee_char_id = ? AND mentor_char_id IN (${blocked.map(() => '?').join(', ')})))`;
  const params: any[] = [charId, charId];
  if (blocked.length > 0) {
    params.push(charId, ...blocked, charId, ...blocked);
  }
  return (
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM mentorships
        WHERE (mentor_char_id = ? OR mentee_char_id = ?) AND status IN ('ended', 'graduated', 'expired')${blockedClause}`,
      ...params,
    )?.n ?? 0
  );
}

function mentorshipHistoryRows(charId: string, cursor: { at: number; id: string } | null): MentorshipRow[] {
  const statuses = ['ended', 'graduated', 'expired'];
  const placeholders = statuses.map(() => '?').join(', ');
  const blocked = [...blockedPeerIds(charId)];
  const blockedClause =
    blocked.length === 0
      ? ''
      : ` AND NOT ((mentor_char_id = ? AND mentee_char_id IN (${blocked.map(() => '?').join(', ')}))
            OR (mentee_char_id = ? AND mentor_char_id IN (${blocked.map(() => '?').join(', ')})))`;
  const params: any[] = [charId, charId, ...statuses];
  if (blocked.length > 0) {
    params.push(charId, ...blocked, charId, ...blocked);
  }
  return all<MentorshipRow>(
    `SELECT * FROM mentorships
      WHERE (mentor_char_id = ? OR mentee_char_id = ?) AND status IN (${placeholders})${blockedClause}` +
      (cursor
        ? ' AND (COALESCE(accepted_at, created_at) < ? OR (COALESCE(accepted_at, created_at) = ? AND id < ?))'
        : '') +
      ' ORDER BY COALESCE(accepted_at, created_at) DESC, id DESC LIMIT ?',
    ...params,
    ...(cursor ? [cursor.at, cursor.at, cursor.id] : []),
    MENTORSHIP_HISTORY_PAGE_SIZE,
  );
}

export function mentorshipHistoryPage(
  charOrId: string | { id: string },
  before?: string | null,
): MentorshipHistoryPage {
  const char = typeof charOrId === 'string' ? { id: charOrId } : (charOrId as { id: string });
  const charId = char.id;
  const cursor = mentorshipHistoryCursorOf(before ?? null);
  const rows = mentorshipHistoryRows(charId, cursor);
  const history = rows.map((row) => pairView(row, charId));
  const total = mentorshipHistoryTotalFor(charId);
  return {
    history,
    entries: history,
    items: history,
    total,
    historyTotal: total,
    pageSize: MENTORSHIP_HISTORY_PAGE_SIZE,
  };
}

export function mentorshipHistory(charOrId: string | { id: string }): MentorshipPairView[] {
  return mentorshipHistoryPage(charOrId).history;
}

export const mentorshipPage = mentorshipHistoryPage;
export const mentorshipsPage = mentorshipHistoryPage;
export const mentorshipForPage = mentorshipHistoryPage;
export const mentorshipForHistoryPage = mentorshipHistoryPage;
export const mentorshipsHistoryPage = mentorshipHistoryPage;
export const settledMentorshipsPage = mentorshipHistoryPage;

export function mentorshipTotal(charOrId: string | { id: string }): number {
  return mentorshipHistoryTotalFor(typeof charOrId === 'string' ? charOrId : (charOrId as { id: string }).id);
}
export function mentorshipHistoryTotal(charOrId: string | { id: string }): number {
  return mentorshipHistoryTotalFor(typeof charOrId === 'string' ? charOrId : (charOrId as { id: string }).id);
}

export function mentorshipCursor(entry: { acceptedAt?: number | null; createdAt?: number; id: string } | MentorshipPairView): string {
  const at = (entry as MentorshipPairView).acceptedAt ?? (entry as MentorshipPairView).createdAt ?? (entry as { createdAt?: number }).createdAt ?? 0;
  return `${at}:${(entry as MentorshipPairView).id ?? (entry as { id: string }).id}`;
}
export const mentorshipHistoryCursor = mentorshipCursor;

export function mentorshipView(charId: string, now = Date.now()): MentorshipView {
  sweep(now);
  const facts = factsFor(charId);
  const active = pairRows(charId, ['active']);
  const historyRows = mentorshipHistoryRows(charId, null);
  const history = historyRows.map((row) => pairView(row, charId));
  const incoming = pairRows(charId, ['pending'])
    .filter((row) => row.requested_by_char_id !== charId)
    .map((row) => requestView(row, charId));
  const outgoing = pairRows(charId, ['pending'])
    .filter((row) => row.requested_by_char_id === charId)
    .map((row) => requestView(row, charId));
  const role = active.some((row) => row.mentor_char_id === charId)
    ? 'mentor'
    : active.some((row) => row.mentee_char_id === charId)
      ? 'mentee'
      : null;
  const reason = facts.graduated
    ? 'You have graduated. You cannot be a mentee again, but you may mentor when eligible.'
    : facts.level > MENTEE_MAX_LEVEL
      ? `Mentees are level ${MENTEE_MAX_LEVEL} or below.`
      : canMentor(facts)
        ? 'You can mentor, and you can still be mentored while level 15 or below.'
        : 'Reach level 30 or begin a Second Journey to mentor.';

  return {
    role,
    eligibility: {
      canMentor: canMentor(facts),
      canMentee: canMentee(facts),
      graduated: facts.graduated,
      reason,
    },
    points: {
      mentorPoints: facts.mentorPoints,
      nextLifetime: nextLifetimeTitle(facts.mentorPoints),
      lifetimeTitles: MENTOR_LIFETIME_TITLES.map((entry) => ({
        ...entry,
        earned: facts.mentorPoints >= entry.points,
      })),
      milestoneTitles: MENTOR_MILESTONE_TITLES.map((entry) => ({
        ...entry,
        earned: claimedForMentor(charId) >= entry.at,
      })),
    },
    activeMentees: activeMentees(charId),
    maxMentees: MAX_ACTIVE_MENTEES,
    acceptedToday: acceptedToday(charId, now),
    maxNewPerDay: MAX_NEW_PAIRS_PER_DAY,
    pairs: active.map((row) => pairView(row, charId)),
    incoming,
    outgoing,
    history,
    historyTotal: mentorshipHistoryTotalFor(charId),
    historyPageSize: MENTORSHIP_HISTORY_PAGE_SIZE,
    catalog: {
      milestones: MENTORSHIP_MILESTONES.map((entry) => ({
        id: entry.id,
        label: entry.label,
        description: entry.description,
        points: entry.points,
        gold: entry.gold,
        itemName: ITEM_BY_ID.get(entry.item)?.name ?? entry.item,
      })),
      mentorMilestoneTitles: MENTOR_MILESTONE_TITLES,
      lifetimeTitles: MENTOR_LIFETIME_TITLES,
      caps: {
        mentorMinLevel: MENTOR_MIN_LEVEL,
        menteeMaxLevel: MENTEE_MAX_LEVEL,
        graduationLevel: GRADUATION_LEVEL,
        maxMentees: MAX_ACTIVE_MENTEES,
        maxNewPerDay: MAX_NEW_PAIRS_PER_DAY,
        requestTtlDays: MENTORSHIP_REQUEST_TTL_DAYS,
        goldTotal: MENTORSHIP_GOLD_TOTAL,
        pointsTotal: MENTORSHIP_POINTS_TOTAL,
      },
    },
  };
}

/**
 * The chip a profile shows: role and name only, no location or presence. A
 * viewer who is pair-blocked with the partner sees no chip at all, exactly as
 * when the profile owner has no active mentorship. The no-viewer form keeps its
 * old behavior for legacy callers.
 */
export function mentorshipChip(
  charId: string,
  viewerCharId?: string | null,
): MentorshipChipView | null {
  const row = one<MentorshipRow>(
    `SELECT * FROM mentorships
      WHERE (mentor_char_id = ? OR mentee_char_id = ?) AND status = 'active'
      ORDER BY accepted_at DESC LIMIT 1`,
    charId,
    charId,
  );
  if (!row) return null;
  const partnerId = otherId(row, charId);
  if (viewerCharId && pairBlocked(viewerCharId, partnerId)) return null;
  const partner = one<{ name: string }>('SELECT name FROM characters WHERE id = ?', partnerId);
  if (!partner) return null;
  return { role: roleOf(row, charId), name: partner.name };
}

export const MENTORSHIP_REQUEST_ACK = 'If that character can walk with you, the request is waiting.';

function notify(charId: string, reason: string, subject: string, body: string): void {
  const online = sendToChar(charId, { type: 'mentorship', reason, at: Date.now() });
  if (!online) sendSystemMail(charId, subject, body);
}

export interface MentorshipActionResult {
  view: MentorshipView;
  message: string;
}

/**
 * Ask one named character to pair. Every target-side refusal — unknown name,
 * same account, blocked pair, wrong level, already paired — answers the same
 * generic line, so a name cannot be used to read another player's state.
 */
export function requestMentorship(char: Character, name: string): MentorshipActionResult {
  sweep();
  const target = one<{ id: string }>('SELECT id FROM characters WHERE name_lower = ?', String(name ?? '').normalize('NFC').trim().toLowerCase());
  const generic = { view: mentorshipView(char.id), message: MENTORSHIP_REQUEST_ACK };
  if (!target || target.id === char.id) return generic;

  const requester = factsFor(char.id);
  const other = factsFor(target.id);
  if (requester.userId === other.userId) return generic;
  if (pairBlocked(char.id, target.id)) return generic;

  const roles = resolveRoles(requester, other);
  if (!roles) return generic;
  if (activeMentees(roles.mentor.id) >= MAX_ACTIVE_MENTEES) return generic;

  const existing = one<{ id: string }>(
    `SELECT id FROM mentorships
      WHERE mentor_char_id = ? AND mentee_char_id = ? AND status IN ('pending', 'active')`,
    roles.mentor.id,
    roles.mentee.id,
  );
  if (existing) return generic;

  const now = Date.now();
  try {
    tx(() => {
      run(
        `INSERT INTO mentorships
           (id, mentor_char_id, mentee_char_id, status, snapshot_level, snapshot_quests, snapshot_tier,
            milestones_claimed_json, created_at, accepted_at, closed_at, ended_by_char_id, requested_by_char_id)
         VALUES (?, ?, ?, 'pending', 0, 0, 0, '[]', ?, NULL, NULL, NULL, ?)`,
        randomUUID(),
        roles.mentor.id,
        roles.mentee.id,
        now,
        char.id,
      );
      audit(char.id, 'mentorship.request', {
        mentorCharId: roles.mentor.id,
        menteeCharId: roles.mentee.id,
      });
    });
  } catch (err) {
    // The partial unique indexes are the real guard; a race is the same answer.
    if (!/UNIQUE|duplicate key/i.test(String((err as Error).message))) throw err;
    return generic;
  }
  notify(
    other.id,
    'request',
    'A mentorship request',
    `${requester.name} asks to walk with you. Open People to answer. The request waits seven days.`,
  );
  return { view: mentorshipView(char.id), message: MENTORSHIP_REQUEST_ACK };
}

export function respondMentorship(char: Character, id: string, accept: boolean): MentorshipActionResult {
  sweep();
  const row = rowFor(id);
  if (!row || (row.mentor_char_id !== char.id && row.mentee_char_id !== char.id)) {
    throw new HttpError(404, 'Mentorship request not found.', 'no_mentorship');
  }
  if (row.requested_by_char_id === char.id) {
    throw new HttpError(404, 'Mentorship request not found.', 'no_mentorship');
  }
  if (row.status !== 'pending') throw new HttpError(409, 'That request was already answered.', 'mentorship_answered');
  // Defence in depth: a block that has not yet swept the row still refuses.
  if (pairBlocked(row.mentor_char_id, row.mentee_char_id)) {
    throw new HttpError(409, 'That request was already answered.', 'mentorship_answered');
  }

  if (!accept) {
    const now = Date.now();
    const closed = run(
      "UPDATE mentorships SET status = 'ended', closed_at = ?, ended_by_char_id = ? WHERE id = ? AND status = 'pending'",
      now,
      char.id,
      id,
    );
    if (closed.changes !== 1) throw new HttpError(409, 'That request was already answered.', 'mentorship_answered');
    audit(char.id, 'mentorship.decline', { mentorshipId: id });
    notify(
      row.requested_by_char_id,
      'declined',
      'A mentorship request',
      'Your mentorship request was declined. You can ask someone else.',
    );
    return { view: mentorshipView(char.id), message: 'Request declined.' };
  }

  const mentor = factsFor(row.mentor_char_id);
  const mentee = factsFor(row.mentee_char_id);
  if (!canMentor(mentor)) throw new HttpError(409, 'That mentor is no longer eligible.', 'mentorship_ineligible');
  if (mentee.level > MENTEE_MAX_LEVEL || mentee.graduated) {
    throw new HttpError(409, 'That mentee is no longer eligible.', 'mentorship_ineligible');
  }
  if (openAsMentee(mentee.id, row.id) > 0) {
    throw new HttpError(409, 'That mentee already walks with someone.', 'mentorship_ineligible');
  }
  if (activeMentees(mentor.id) >= MAX_ACTIVE_MENTEES) {
    throw new HttpError(409, 'That mentor already has three active mentees.', 'mentor_full');
  }
  if (acceptedToday(mentor.id) >= MAX_NEW_PAIRS_PER_DAY) {
    throw new HttpError(409, 'That mentor already took a new pair today. Try again tomorrow (UTC).', 'mentor_daily_cap');
  }
  if (mentorEndedToday(mentor.id)) {
    throw new HttpError(409, 'That mentor ended a pair today. They can take a new one tomorrow (UTC).', 'mentor_ended_today');
  }

  const now = Date.now();
  const snapshotLevel = mentee.level;
  const snapshotQuests = currentQuests(mentee.id);
  const snapshotTier = currentTier(loadCharacterOrThrow(mentee.id));
  const accepted = run(
    `UPDATE mentorships
        SET status = 'active', accepted_at = ?, snapshot_level = ?, snapshot_quests = ?, snapshot_tier = ?
      WHERE id = ? AND status = 'pending'`,
    now,
    snapshotLevel,
    snapshotQuests,
    snapshotTier,
    id,
  );
  if (accepted.changes !== 1) throw new HttpError(409, 'That request was already answered.', 'mentorship_answered');
  audit(char.id, 'mentorship.accept', {
    mentorshipId: id,
    mentorCharId: mentor.id,
    menteeCharId: mentee.id,
    snapshotLevel,
    snapshotQuests,
    snapshotTier,
  });
  notify(
    row.requested_by_char_id,
    'accepted',
    'A mentorship request',
    'Your mentorship request was accepted. Open People to see the road ahead.',
  );
  return { view: mentorshipView(char.id), message: 'You walk together now.' };
}

export function endMentorship(char: Character, id: string): MentorshipActionResult {
  sweep();
  const row = rowFor(id);
  if (!row || (row.mentor_char_id !== char.id && row.mentee_char_id !== char.id)) {
    throw new HttpError(404, 'Mentorship not found.', 'no_mentorship');
  }
  if (row.status !== 'active') throw new HttpError(409, 'That pair is not active.', 'mentorship_not_active');
  const now = Date.now();
  const closed = run(
    "UPDATE mentorships SET status = 'ended', closed_at = ?, ended_by_char_id = ? WHERE id = ? AND status = 'active'",
    now,
    char.id,
    id,
  );
  if (closed.changes !== 1) throw new HttpError(409, 'That pair is not active.', 'mentorship_not_active');
  audit(char.id, 'mentorship.end', { mentorshipId: id, role: roleOf(row, char.id) });
  notify(
    otherId(row, char.id),
    'ended',
    'A mentorship ended',
    'The mentorship ended. What was already claimed is kept; anything unclaimed is forfeited.',
  );
  return { view: mentorshipView(char.id), message: 'The pair ended. Claimed milestones are kept.' };
}

export interface MentorshipClaimResult extends MentorshipActionResult {
  reward: { gold: number; itemName: string; points: number };
}

/**
 * Claim one reached milestone. The claimed ledger is updated conditionally, so a
 * double claim pays once. The mentee receives gold and one consumable; the
 * mentor receives honour points and any title the total has reached.
 */
export function claimMentorshipMilestone(
  char: Character,
  id: string,
  milestoneId: string,
): MentorshipClaimResult {
  return tx(() => {
    sweep();
    const row = rowFor(id);
    if (!row || (row.mentor_char_id !== char.id && row.mentee_char_id !== char.id)) {
      throw new HttpError(404, 'Mentorship not found.', 'no_mentorship');
    }
    if (pairBlocked(row.mentor_char_id, row.mentee_char_id)) {
      throw new HttpError(409, 'That pair is not active. Unclaimed milestones are forfeited.', 'mentorship_not_active');
    }
    if (row.status !== 'active') {
      throw new HttpError(409, 'That pair is not active. Unclaimed milestones are forfeited.', 'mentorship_not_active');
    }
    const def = MENTORSHIP_MILESTONE_BY_ID.get(milestoneId as MentorshipMilestoneId);
    if (!def) throw new HttpError(404, 'No such milestone.', 'no_milestone');
    const claimed = parseClaimed(row.milestones_claimed_json);
    if (claimed.includes(def.id)) {
      throw new HttpError(409, 'That milestone was already claimed.', 'milestone_claimed');
    }
    const mentee = factsFor(row.mentee_char_id);
    const state = milestoneState(row, def, mentee);
    if (!state.reached) {
      throw new HttpError(
        409,
        state.preMet
          ? 'That milestone was already true when the pair began. It pays nothing.'
          : 'That milestone has not been reached yet.',
        'milestone_not_reached',
      );
    }

    const nextJson = JSON.stringify([...claimed, def.id]);
    const updated = run(
      `UPDATE mentorships SET milestones_claimed_json = ?
        WHERE id = ? AND status = 'active' AND milestones_claimed_json = ?`,
      nextJson,
      id,
      row.milestones_claimed_json,
    );
    if (updated.changes !== 1) throw new HttpError(409, 'That milestone was already claimed.', 'milestone_claimed');

    const menteeChar = loadCharacterOrThrow(row.mentee_char_id);
    const receipt = { kind: 'reward' as const, refType: 'mentorship', refId: id };
    grantGold(menteeChar, def.gold, receipt);
    const item = generateItem(def.item, 'common');
    addItem(menteeChar.id, item, 1, receipt);

    run('UPDATE characters SET mentor_points = mentor_points + ? WHERE id = ?', def.points, row.mentor_char_id);
    const mentorChar = loadCharacterOrThrow(row.mentor_char_id);
    const mentorPoints = one<{ mentor_points: number }>(
      'SELECT mentor_points FROM characters WHERE id = ?',
      row.mentor_char_id,
    )!.mentor_points;
    let titlesChanged = false;
    for (const title of mentorMilestoneTitleCount(claimedForMentor(row.mentor_char_id))) {
      if (grantTitle(mentorChar, title)) titlesChanged = true;
    }
    for (const title of mentorLifetimeTitles(mentorPoints)) {
      if (grantTitle(mentorChar, title)) titlesChanged = true;
    }
    if (titlesChanged) saveCharacter(mentorChar);

    if (def.graduates) {
      run(
        "UPDATE mentorships SET status = 'graduated', closed_at = ? WHERE id = ? AND status = 'active'",
        Date.now(),
        id,
      );
      run('UPDATE characters SET mentorship_graduated = 1 WHERE id = ?', row.mentee_char_id);
      notify(
        row.mentor_char_id,
        'graduated',
        'A mentorship completed',
        `${menteeChar.name} graduated. The pair is complete, and the honour is yours.`,
      );
    }

    audit(char.id, 'mentorship.claim', {
      mentorshipId: id,
      milestoneId: def.id,
      menteeCharId: row.mentee_char_id,
      mentorCharId: row.mentor_char_id,
      gold: def.gold,
      item: def.item,
      points: def.points,
      graduated: Boolean(def.graduates),
    });

    return {
      view: mentorshipView(char.id),
      message: def.graduates
        ? `${menteeChar.name} graduated. ${def.gold} gold and ${item.name} paid; ${def.points} honour points to the mentor.`
        : `${def.label} claimed. ${def.gold} gold and ${item.name} to the mentee; ${def.points} honour points to the mentor.`,
      reward: { gold: def.gold, itemName: item.name, points: def.points },
    };
  });
}
