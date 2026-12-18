/**
 * Rolled loot for party kills.
 *
 * A drop never lands in an inventory directly: settlement writes a `loot_rolls`
 * row plus the characters who may win it, and the item is inserted into an
 * inventory only when the roll is awarded. That keeps the three party loot rules
 * honest — `leader` hands everything to the leader, `round_robin` rotates through
 * the eligible members, and `need_greed` waits for every eligible vote before the
 * server picks a winner.
 *
 * A roll cannot wait forever: five minutes after it was created, every member who
 * has not voted is treated as passing, and the next read settles it. There is no
 * background job, so the settlement is lazy but bounded — the same way an open
 * listing is only ever as stale as its last reader.
 */
import { randomUUID } from 'node:crypto';
import { all, one, run, tx } from '../db.ts';
import { pick } from '../core.ts';
import type { Character, ItemInstance } from '../core.ts';
import { HttpError } from '../http.ts';
import { sendToChar } from '../hub.ts';
import { blockedPeerIds, pairBlocked } from './blocks.ts';
import { addItem, hasBagRoom, loadCharacterOrThrow, parseItem } from './character.ts';
import type { LootRule } from './party.ts';

export const LOOT_CHOICES = ['need', 'greed', 'pass'] as const;
export type LootChoice = (typeof LOOT_CHOICES)[number];

export const LOOT_ROLL_TTL_MS = 5 * 60_000;

interface RollRow {
  id: string;
  party_id: string;
  encounter_id: string | null;
  item_json: string;
  rule: LootRule;
  status: 'open' | 'awarded' | 'unclaimed';
  winner_char_id: string | null;
  created_at: number;
  resolved_at: number | null;
  roll_values_json: string | null;
}

export interface LootRollView {
  id: string;
  item: { name: string; rarity: string; slot: string; icon: string; power: number };
  rule: LootRule;
  createdAt: number;
  expiresAt: number;
  eligible: number;
  votes: { name: string; choice: LootChoice }[];
  myChoice: LootChoice | null;
}

function rollView(roll: RollRow, viewerCharId: string): LootRollView {
  const blocked = blockedPeerIds(viewerCharId);
  const item = parseItem(roll.item_json);
  const eligible = all<{ char_id: string; name: string }>(
    `SELECT e.char_id, c.name FROM loot_roll_eligible e
       JOIN characters c ON c.id = e.char_id
      WHERE e.roll_id = ?
      ORDER BY e.joined_at, c.name`,
    roll.id,
  );
  const votes = all<{ char_id: string; choice: LootChoice }>(
    'SELECT char_id, choice FROM loot_roll_votes WHERE roll_id = ?',
    roll.id,
  );
  const visible = eligible.filter((entry) => !blocked.has(entry.char_id));
  return {
    id: roll.id,
    item: { name: item.name, rarity: item.rarity, slot: item.slot, icon: item.icon, power: item.power },
    rule: roll.rule,
    createdAt: roll.created_at,
    expiresAt: roll.created_at + LOOT_ROLL_TTL_MS,
    eligible: visible.length,
    votes: votes
      .filter((vote) => !blocked.has(vote.char_id))
      .map((vote) => ({
        name: visible.find((entry) => entry.char_id === vote.char_id)?.name ?? 'Someone',
        choice: vote.choice,
      })),
    myChoice: votes.find((vote) => vote.char_id === viewerCharId)?.choice ?? null,
  };
}

function notifyVoters(
  rollId: string,
  text: string | null | ((charId: string) => string | null),
  exceptCharId?: string,
): void {
  const eligible = all<{ char_id: string }>('SELECT char_id FROM loot_roll_eligible WHERE roll_id = ?', rollId);
  for (const entry of eligible) {
    if (entry.char_id === exceptCharId) continue;
    const message = typeof text === 'function' ? text(entry.char_id) : text;
    sendToChar(entry.char_id, { type: 'loot', ...(message ? { lootText: message } : {}), at: Date.now() });
  }
}

function award(roll: RollRow, charId: string, rollValuesJson: string | null = null): ItemInstance | null {
  const item = parseItem(roll.item_json);
  if (!hasBagRoom(charId, item, 1)) {
    run(
      'UPDATE loot_rolls SET status = ?, winner_char_id = NULL, resolved_at = ?, roll_values_json = ? WHERE id = ?',
      'unclaimed',
      Date.now(),
      rollValuesJson,
      roll.id,
    );
    return null;
  }
  addItem(charId, item, 1, { kind: 'combat', refType: 'party_loot', refId: roll.id });
  run(
    'UPDATE loot_rolls SET status = ?, winner_char_id = ?, resolved_at = ?, roll_values_json = ? WHERE id = ?',
    'awarded',
    charId,
    Date.now(),
    rollValuesJson,
    roll.id,
  );
  return item;
}

/**
 * Resolve one open roll: a need beats a greed, a greed beats silence, and
 * silence beats nothing. The winner among several needs is rolled here, on the
 * server, so a client can never pick its own winner.
 */
function distinctRollValues(contenderIds: string[]): Record<string, number> {
  const values: Record<string, number> = {};
  const used = new Set<number>();
  for (const charId of contenderIds) {
    let value = 0;
    do {
      value = 1 + Math.floor(Math.random() * 100);
    } while (used.has(value));
    used.add(value);
    values[charId] = value;
  }
  return values;
}

function resolveRoll(
  roll: RollRow,
  exceptCharId?: string,
): { winnerName: string | null; winnerId: string | null; itemName: string } {
  const item = parseItem(roll.item_json);
  // Resolution is final: a roll that has already settled never rolls again, even
  // if a reader or a duplicate request asks for it a second time.
  if (roll.status !== 'open') {
    const winnerName =
      roll.winner_char_id === null
        ? null
        : (one<{ name: string }>('SELECT name FROM characters WHERE id = ?', roll.winner_char_id)?.name ?? 'Someone');
    return { winnerName, winnerId: roll.winner_char_id, itemName: item.name };
  }
  const eligible = all<{ char_id: string; name: string }>(
    `SELECT e.char_id, c.name FROM loot_roll_eligible e
       JOIN characters c ON c.id = e.char_id
      WHERE e.roll_id = ?`,
    roll.id,
  );
  const votes = all<{ char_id: string; choice: LootChoice }>(
    'SELECT char_id, choice FROM loot_roll_votes WHERE roll_id = ?',
    roll.id,
  );
  const needs = votes.filter((vote) => vote.choice === 'need');
  const greeds = votes.filter((vote) => vote.choice === 'greed');
  const contenders = needs.length > 0 ? needs : greeds;

  if (contenders.length === 0) {
    run('UPDATE loot_rolls SET status = ?, resolved_at = ?, roll_values_json = NULL WHERE id = ?', 'unclaimed', Date.now(), roll.id);
    notifyVoters(roll.id, `${item.name} went unclaimed.`, exceptCharId);
    return { winnerName: null, winnerId: null, itemName: item.name };
  }

  // Every contender in the winning tier rolls 1-100 on the server. Ties are
  // re-rolled until the final values are distinct, so the highest value is
  // never shared.
  const values = distinctRollValues(contenders.map((vote) => vote.char_id));
  const winnerId = contenders.reduce((best, vote) =>
    values[vote.char_id]! > values[best.char_id]! ? vote : best,
  ).char_id;

  const awarded = award(roll, winnerId, JSON.stringify(values));
  if (!awarded) {
    notifyVoters(roll.id, `${item.name} went unclaimed.`, exceptCharId);
    return { winnerName: null, winnerId: null, itemName: item.name };
  }
  const winnerName = eligible.find((entry) => entry.char_id === winnerId)?.name ?? 'Someone';
  // The voter already gets this answer on their own request; everyone else is
  // told, so no one reads the result twice.
  notifyVoters(
    roll.id,
    (recipient) => `${pairBlocked(recipient, winnerId) ? 'Someone' : (eligible.find((entry) => entry.char_id === winnerId)?.name ?? 'Someone')} won ${item.name}.`,
    exceptCharId,
  );
  return { winnerName, winnerId, itemName: item.name };
}

/** Every open roll of a party, settled first if its window has passed. */
export function settleOverdueRolls(now = Date.now()): number {
  const overdue = all<RollRow>(
    'SELECT * FROM loot_rolls WHERE status = ? AND created_at + ? <= ?',
    'open',
    LOOT_ROLL_TTL_MS,
    now,
  );
  for (const roll of overdue) resolveRoll(roll);
  return overdue.length;
}

/**
 * Turn a kill's drops into rolls. `eligible` is the roster at the moment the
 * enemy fell, so a member who joins afterwards cannot claim loot from a fight
 * they were not in.
 */
export function enqueueRolls(
  partyId: string,
  encounterId: string | null,
  rule: LootRule,
  items: ItemInstance[],
  eligibleCharIds: string[],
  leaderCharId: string,
): LootRollView[] {
  if (items.length === 0) return [];
  return tx(() => {
    const placeholders = eligibleCharIds.map(() => '?').join(', ');
    const roster =
      eligibleCharIds.length === 0
        ? []
        : all<{ char_id: string; joined_at: number }>(
            `SELECT char_id, joined_at FROM party_members
              WHERE party_id = ? AND char_id IN (${placeholders})
              ORDER BY joined_at, char_id`,
            partyId,
            ...eligibleCharIds,
          );
    const created: LootRollView[] = [];
    for (const item of items) {
      const id = randomUUID();
      const now = Date.now();
      run(
        `INSERT INTO loot_rolls (id, party_id, encounter_id, item_json, rule, status, winner_char_id, created_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, 'open', NULL, ?, NULL)`,
        id,
        partyId,
        encounterId,
        JSON.stringify(item),
        rule,
        now,
      );
      for (const member of roster) {
        run(
          'INSERT INTO loot_roll_eligible (roll_id, char_id, joined_at) VALUES (?, ?, ?)',
          id,
          member.char_id,
          member.joined_at,
        );
      }
      const roll = one<RollRow>('SELECT * FROM loot_rolls WHERE id = ?', id)!;

      if (rule === 'leader') {
        const winner = roster.some((member) => member.char_id === leaderCharId) ? leaderCharId : null;
        const awarded = winner ? award(roll, winner) : null;
        const leaderName = winner
          ? (one<{ name: string }>('SELECT name FROM characters WHERE id = ?', winner)?.name ?? 'The leader')
          : null;
        if (awarded && leaderName) {
          notifyVoters(id, (recipient) =>
            `${pairBlocked(recipient, winner!) ? 'Someone' : leaderName} takes ${awarded.name} as leader.`,
          );
        }
        if (!awarded)
          run('UPDATE loot_rolls SET status = ?, resolved_at = ? WHERE id = ?', 'unclaimed', Date.now(), id);
      } else if (rule === 'round_robin') {
        const cursorRow = one<{ loot_cursor_char_id: string | null }>(
          'SELECT loot_cursor_char_id FROM parties WHERE id = ?',
          partyId,
        );
        let startIndex = 0;
        if (cursorRow?.loot_cursor_char_id) {
          const cursorIndex = roster.findIndex((member) => member.char_id === cursorRow.loot_cursor_char_id);
          if (cursorIndex >= 0) startIndex = (cursorIndex + 1) % roster.length;
        }
        const winner = roster.length > 0 ? roster[startIndex]! : null;
        if (winner) {
          const itemAwarded = award(roll, winner.char_id);
          if (itemAwarded) {
            const name = one<{ name: string }>('SELECT name FROM characters WHERE id = ?', winner.char_id)?.name;
            run('UPDATE parties SET loot_cursor_char_id = ?, updated_at = ? WHERE id = ?', winner.char_id, Date.now(), partyId);
            if (name) {
              notifyVoters(id, (recipient) =>
                `${pairBlocked(recipient, winner.char_id) ? 'Someone' : name} takes ${itemAwarded.name} in turn.`,
              );
            }
          } else {
            run('UPDATE loot_rolls SET status = ?, resolved_at = ? WHERE id = ?', 'unclaimed', Date.now(), id);
          }
        } else {
          run('UPDATE loot_rolls SET status = ?, resolved_at = ? WHERE id = ?', 'unclaimed', Date.now(), id);
        }
      } else if (roster.length === 0) {
        run('UPDATE loot_rolls SET status = ?, resolved_at = ? WHERE id = ?', 'unclaimed', Date.now(), id);
      }
      created.push(rollView(one<RollRow>('SELECT * FROM loot_rolls WHERE id = ?', id)!, eligibleCharIds[0] ?? ''));
    }
    return created;
  });
}

/** Open rolls in the caller's party, for the panel's loot tray. */
export function lootFor(char: Character): LootRollView[] {
  settleOverdueRolls();
  const party = one<{ party_id: string }>('SELECT party_id FROM party_members WHERE char_id = ?', char.id);
  if (!party) return [];
  const rolls = all<RollRow>(
    "SELECT * FROM loot_rolls WHERE party_id = ? AND status = 'open' ORDER BY created_at, id",
    party.party_id,
  );
  return rolls.map((roll) => rollView(roll, char.id));
}

export const SPOIL_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function pruneResolvedSpoils(now = Date.now()): void {
  run(
    "DELETE FROM loot_rolls WHERE status IN ('awarded', 'unclaimed') AND resolved_at IS NOT NULL AND resolved_at < ?",
    now - SPOIL_RETENTION_MS,
  );
}

export interface SpoilChoiceGroups {
  need: string[];
  greed: string[];
  pass: string[];
  noAnswer: string[];
}

export interface SpoilView {
  id: string;
  item: { name: string; rarity: string; slot: string; icon: string; power: number };
  rule: LootRule;
  resolvedAt: number;
  status: 'awarded' | 'unclaimed';
  winner: string | null;
  winnerCharId: string | null;
  winnerName: string | null;
  unclaimed: boolean;
  choices: SpoilChoiceGroups;
  need: string[];
  greed: string[];
  pass: string[];
  noAnswer: string[];
  eligible: number;
  /** Server roll per contender, highest first; empty for leader, round robin and unclaimed. */
  rolls: { name: string; value: number }[];
  callerChoice: LootChoice | null;
  callerOutcome: string;
  outcome: string;
  /** Opaque cursor for paging resolved spoils. */
  cursor: string;
}

/** Stored roll values are server-written JSON; a damaged row reads as no values, never a throw. */
function readRollValues(json: string | null): Record<string, number> {
  if (!json) return {};
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const values: Record<string, number> = {};
    for (const [charId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value)) values[charId] = value;
    }
    return values;
  } catch {
    return {};
  }
}

export const SPOILS_PAGE_SIZE = 20;
export const SPOILS_LIMIT = SPOILS_PAGE_SIZE;
export const SPOILS_CAP = SPOILS_PAGE_SIZE;
export const SPOILS_PAGE_LIMIT = SPOILS_PAGE_SIZE;

export interface SpoilPage {
  spoils: SpoilView[];
  /** Alias for readers that name the rows `entries`. */
  entries: SpoilView[];
  /** Alias for readers that name the rows `items`. */
  items: SpoilView[];
  total: number;
  /** Alias for readers that name the count `spoilsTotal`. */
  spoilsTotal: number;
  pageSize: number;
}
export type SpoilsPage = SpoilPage;

function spoilsCursorOf(before: string | null | undefined): { resolvedAt: number; id: string } | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const resolvedAt = Number(before.slice(0, cut));
  const id = before.slice(cut + 1);
  if (!Number.isInteger(resolvedAt) || resolvedAt < 0 || id.length > 64) return null;
  return { resolvedAt, id };
}

function spoilsTotalFor(charId: string): number {
  pruneResolvedSpoils();
  return one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM loot_rolls r
       JOIN loot_roll_eligible e ON e.roll_id = r.id
      WHERE e.char_id = ? AND r.status IN ('awarded', 'unclaimed') AND r.resolved_at IS NOT NULL`,
    charId,
  )?.n ?? 0;
}

function spoilRows(charId: string, cursor: { resolvedAt: number; id: string } | null): RollRow[] {
  pruneResolvedSpoils();
  return all<RollRow>(
    `SELECT r.* FROM loot_rolls r
       JOIN loot_roll_eligible e ON e.roll_id = r.id
      WHERE e.char_id = ? AND r.status IN ('awarded', 'unclaimed') AND r.resolved_at IS NOT NULL` +
      (cursor ? ' AND (r.resolved_at < ? OR (r.resolved_at = ? AND r.id < ?))' : '') +
      ' ORDER BY r.resolved_at DESC, r.id DESC LIMIT ?',
    ...(cursor
      ? [charId, cursor.resolvedAt, cursor.resolvedAt, cursor.id, SPOILS_PAGE_SIZE]
      : [charId, SPOILS_PAGE_SIZE]),
  );
}

function spoilView(row: RollRow, charId: string): SpoilView {
  const blocked = blockedPeerIds(charId);
  const item = parseItem(row.item_json);
  const eligible = all<{ char_id: string; name: string }>(
    `SELECT e.char_id, c.name FROM loot_roll_eligible e
       JOIN characters c ON c.id = e.char_id
      WHERE e.roll_id = ?`,
    row.id,
  ).filter((entry) => !blocked.has(entry.char_id));
  const votes = all<{ char_id: string; choice: LootChoice }>(
    'SELECT char_id, choice FROM loot_roll_votes WHERE roll_id = ?',
    row.id,
  );
  const voteByChar = new Map(votes.map((vote) => [vote.char_id, vote.choice]));
  const groups: SpoilChoiceGroups = { need: [], greed: [], pass: [], noAnswer: [] };
  for (const entry of eligible) {
    const choice = voteByChar.get(entry.char_id) ?? null;
    if (choice === 'need') groups.need.push(entry.name);
    else if (choice === 'greed') groups.greed.push(entry.name);
    else if (choice === 'pass') groups.pass.push(entry.name);
    else groups.noAnswer.push(entry.name);
  }
  // Counts must stay honest: degrading a blocked contender to 'Someone' must not
  // collapse two hidden contenders into one visible name, so the group lists
  // are not de-duplicated here. Real names are unique, so an unblocked view is
  // unchanged.
  groups.need = [...groups.need];
  groups.greed = [...groups.greed];
  groups.pass = [...groups.pass];
  groups.noAnswer = [...groups.noAnswer];

  const rawWinnerName =
    row.winner_char_id === null
      ? null
      : (one<{ name: string }>('SELECT name FROM characters WHERE id = ?', row.winner_char_id)?.name ?? null);
  const winnerBlocked = row.winner_char_id !== null && blocked.has(row.winner_char_id);
  const winnerName = winnerBlocked ? 'Someone' : rawWinnerName;
  const winnerCharId = winnerBlocked ? null : row.winner_char_id;
  const rollValues = readRollValues(row.roll_values_json);
  const rolls = eligible
    .filter((entry) => rollValues[entry.char_id] !== undefined)
    .map((entry) => ({ name: entry.name, value: rollValues[entry.char_id]! }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const callerChoice = voteByChar.get(charId) ?? null;
  let callerOutcome = 'lost';
  if (row.status === 'unclaimed') callerOutcome = 'unclaimed';
  else if (row.winner_char_id === charId) callerOutcome = 'won';
  else if (callerChoice === 'pass') callerOutcome = 'passed';

  return {
    id: row.id,
    item: { name: item.name, rarity: item.rarity, slot: item.slot, icon: item.icon, power: item.power },
    rule: row.rule,
    resolvedAt: row.resolved_at as number,
    status: row.status as 'awarded' | 'unclaimed',
    winner: winnerName,
    winnerCharId,
    winnerName,
    unclaimed: row.status === 'unclaimed',
    choices: groups,
    need: groups.need,
    greed: groups.greed,
    pass: groups.pass,
    noAnswer: groups.noAnswer,
    eligible: eligible.length,
    rolls,
    callerChoice,
    callerOutcome,
    outcome: callerOutcome,
    cursor: `${row.resolved_at}:${row.id}`,
  };
}

/** Resolved spoils the caller was eligible for, newest first, regardless of party. */
export function spoilsFor(char: Character): SpoilView[] {
  return spoilsPage(char).spoils;
}

export function spoilsPage(charOrId: string | { id: string }, before?: string | null): SpoilPage {
  const char = typeof charOrId === 'string' ? loadCharacterOrThrow(charOrId) : (charOrId as { id: string });
  const charId = (char as { id: string }).id;
  pruneResolvedSpoils();
  const cursor = spoilsCursorOf(before ?? null);
  const rows = spoilRows(charId, cursor);
  const spoils = rows.map((row) => spoilView(row, charId));
  const total = spoilsTotalFor(charId);
  return {
    spoils,
    entries: spoils,
    items: spoils,
    total,
    spoilsTotal: total,
    pageSize: SPOILS_PAGE_SIZE,
  };
}

export const spoilsForPage = spoilsPage;
export const spoilsPageFor = spoilsPage;
export const spoilsHistoryPage = spoilsPage;
export const spoilsForHistoryPage = spoilsPage;

export function spoilsTotal(charOrId: string | { id: string }): number {
  const char = typeof charOrId === 'string' ? loadCharacterOrThrow(charOrId) : (charOrId as { id: string });
  return spoilsTotalFor((char as { id: string }).id);
}

export function spoilsCursor(entry: { resolvedAt: number; id: string } | SpoilView): string {
  return `${(entry as SpoilView).resolvedAt ?? (entry as { resolvedAt: number }).resolvedAt}:${(entry as SpoilView).id ?? (entry as { id: string }).id}`;
}

export interface LootVoteResult {
  message: string;
  loot: LootRollView[];
}

export function voteOnRoll(char: Character, rollId: string, choice: LootChoice): LootVoteResult {
  return tx(() => {
    settleOverdueRolls();
    const roll = one<RollRow>('SELECT * FROM loot_rolls WHERE id = ?', rollId);
    // A missing roll and a roll the caller may not touch answer identically, so
    // the endpoint cannot be used to discover other parties' drops.
    if (!roll || roll.status !== 'open') throw new HttpError(404, 'That roll is no longer open.', 'no_roll');
    const eligible = all<{ char_id: string }>('SELECT char_id FROM loot_roll_eligible WHERE roll_id = ?', rollId);
    if (!eligible.some((entry) => entry.char_id === char.id)) {
      throw new HttpError(404, 'That roll is no longer open.', 'no_roll');
    }

    run(
      `INSERT INTO loot_roll_votes (roll_id, char_id, choice, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(roll_id, char_id) DO UPDATE SET choice = excluded.choice, created_at = excluded.created_at`,
      rollId,
      char.id,
      choice,
      Date.now(),
    );
    const votes = all<{ char_id: string }>('SELECT char_id FROM loot_roll_votes WHERE roll_id = ?', rollId);
    // The rest of the group watches the tally move without asking: a roll that
    // only updated for the person who voted reads as broken to everyone else.
    const item = parseItem(roll.item_json);
    notifyVoters(
      rollId,
      (recipient) =>
        pairBlocked(recipient, char.id)
          ? `${item.name} has a new roll answer.`
          : `${char.name} rolled ${choice} for ${item.name}.`,
      char.id,
    );
    if (votes.length >= eligible.length) {
      const outcome = resolveRoll(roll, char.id);
      const winnerName =
        outcome.winnerId && pairBlocked(char.id, outcome.winnerId) ? 'Someone' : outcome.winnerName;
      return {
        message: winnerName ? `${winnerName} won ${outcome.itemName}.` : `${outcome.itemName} went unclaimed.`,
        loot: lootFor(char),
      };
    }
    return { message: 'Roll recorded.', loot: lootFor(char) };
  });
}
