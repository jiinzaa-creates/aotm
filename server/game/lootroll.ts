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
import { addItem, parseItem } from './character.ts';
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
  return {
    id: roll.id,
    item: { name: item.name, rarity: item.rarity, slot: item.slot, icon: item.icon, power: item.power },
    rule: roll.rule,
    createdAt: roll.created_at,
    expiresAt: roll.created_at + LOOT_ROLL_TTL_MS,
    eligible: eligible.length,
    votes: votes.map((vote) => ({
      name: eligible.find((entry) => entry.char_id === vote.char_id)?.name ?? 'Someone',
      choice: vote.choice,
    })),
    myChoice: votes.find((vote) => vote.char_id === viewerCharId)?.choice ?? null,
  };
}

function notifyVoters(rollId: string, text: string | null, exceptCharId?: string): void {
  const eligible = all<{ char_id: string }>('SELECT char_id FROM loot_roll_eligible WHERE roll_id = ?', rollId);
  for (const entry of eligible) {
    if (entry.char_id === exceptCharId) continue;
    sendToChar(entry.char_id, { type: 'loot', ...(text ? { lootText: text } : {}), at: Date.now() });
  }
}

function award(roll: RollRow, charId: string): ItemInstance {
  const item = parseItem(roll.item_json);
  addItem(charId, item, 1);
  run(
    'UPDATE loot_rolls SET status = ?, winner_char_id = ?, resolved_at = ? WHERE id = ?',
    'awarded',
    charId,
    Date.now(),
    roll.id,
  );
  return item;
}

/**
 * Resolve one open roll: a need beats a greed, a greed beats silence, and
 * silence beats nothing. The winner among several needs is rolled here, on the
 * server, so a client can never pick its own winner.
 */
function resolveRoll(roll: RollRow, exceptCharId?: string): { winnerName: string | null; itemName: string } {
  const item = parseItem(roll.item_json);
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
  const winner = needs.length > 0 ? pick(needs) : greeds.length > 0 ? pick(greeds) : null;

  if (!winner) {
    run('UPDATE loot_rolls SET status = ?, resolved_at = ? WHERE id = ?', 'unclaimed', Date.now(), roll.id);
    notifyVoters(roll.id, `${item.name} went unclaimed.`, exceptCharId);
    return { winnerName: null, itemName: item.name };
  }

  award(roll, winner.char_id);
  const winnerName = eligible.find((entry) => entry.char_id === winner.char_id)?.name ?? 'Someone';
  // The voter already gets this answer on their own request; everyone else is
  // told, so no one reads the result twice.
  notifyVoters(roll.id, `${winnerName} won ${item.name}.`, exceptCharId);
  return { winnerName, itemName: item.name };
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
        if (awarded && leaderName) notifyVoters(id, `${leaderName} takes ${awarded.name} as leader.`);
        if (!awarded)
          run('UPDATE loot_rolls SET status = ?, resolved_at = ? WHERE id = ?', 'unclaimed', Date.now(), id);
      } else if (rule === 'round_robin') {
        const awardedSoFar = one<{ n: number }>(
          "SELECT COUNT(*) AS n FROM loot_rolls WHERE party_id = ? AND rule = 'round_robin' AND status = 'awarded'",
          partyId,
        )!.n;
        const winner = roster.length > 0 ? roster[awardedSoFar % roster.length]! : null;
        if (winner) {
          const itemAwarded = award(roll, winner.char_id);
          const name = one<{ name: string }>('SELECT name FROM characters WHERE id = ?', winner.char_id)?.name;
          if (name) notifyVoters(id, `${name} takes ${itemAwarded.name} in turn.`);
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
    notifyVoters(rollId, `${char.name} rolled ${choice} for ${item.name}.`, char.id);
    if (votes.length >= eligible.length) {
      const outcome = resolveRoll(roll, char.id);
      return {
        message: outcome.winnerName
          ? `${outcome.winnerName} won ${outcome.itemName}.`
          : `${outcome.itemName} went unclaimed.`,
        loot: lootFor(char),
      };
    }
    return { message: 'Roll recorded.', loot: lootFor(char) };
  });
}
