/**
 * Batch 57: a new name, same legend.
 *
 * A rename is free, and it always was: the Mirror costs nothing, so charging
 * for a name would be a paid shortcut hiding in a free game. The price is time
 * and memory instead.
 *
 *   * One change every 30 days. The first is immediate. The clock is the
 *     server's; the client only renders the date it was given.
 *   * A name you leave is reserved to you for good. Another character asking
 *     for it gets exactly the answer a live name gets, so the door never says
 *     who used to be called what.
 *   * You may return to your own former name after the same cooldown. A
 *     case-only restyle ("Ash" to "ash") is not a new name and does not consume
 *     the clock.
 *   * Only the display name changes. Friends, blocks, guild, party, mail,
 *     market listings and the ledger are keyed by character id, so they follow
 *     without a rewrite. Historical text (old mail, old chat lines, a ledger
 *     note) keeps the name it was written with.
 *
 * An operator rename writes the same history and the same audit row, but does
 * not consume or reset the player's cooldown. That is deliberate: support can
 * fix a name without spending the player's one change in a month.
 */
import { all, audit, dbKind, one, run, tx } from '../db.ts';
import { HttpError } from '../http.ts';
import type { Character } from '../core.ts';
import { loadCharacterOrThrow } from './character.ts';
import { validateCharacterName } from './creation.ts';
import { isUniqueViolation } from './names.ts';

/** How long a chosen name stands before the player may change it again. */
export const RENAME_COOLDOWN_DAYS = 30;
export const RENAME_COOLDOWN_MS = RENAME_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;

const NAME_TAKEN_MESSAGE = 'That name is already taken by another legend.';

export type RenameSource = 'player' | 'admin';

export interface NameHistoryEntry {
  name: string;
  nameLower: string;
  renamedAt: number;
  source: RenameSource;
}

/** The server's answer to "may this character rename, and when next?". */
export interface RenameView {
  name: string;
  cooldownDays: number;
  /** The last player rename, or null when the first one is still free. */
  lastRenamedAt: number | null;
  /** When the cooldown ends, or null when a rename is available now. */
  nextRenameAt: number | null;
  canRename: boolean;
  /** Always true: a rename is never sold. */
  free: true;
  /** The most recent vacated name, for the opt-in line. */
  formerName: string | null;
  /** Every vacated name this character has left behind, newest first. */
  formerNames: NameHistoryEntry[];
  formerNameHistory: NameHistoryEntry[];
  nameHistory: NameHistoryEntry[];
  /** The profile switch, stored server-side, off by default. */
  showFormerName: boolean;
}

interface RenameStateRow {
  last_renamed_at: number | null;
  show_former_name: number;
}

function renameStateFor(charId: string): RenameStateRow | undefined {
  return one<RenameStateRow>(
    'SELECT last_renamed_at, show_former_name FROM character_rename_state WHERE char_id = ?',
    charId,
  );
}

/** Names this character has vacated, newest first. */
export function formerNamesFor(charId: string): NameHistoryEntry[] {
  const order =
    dbKind === 'sqlite'
      ? 'ORDER BY renamed_at DESC, rowid DESC'
      : 'ORDER BY renamed_at DESC, name_lower ASC';
  return all<{ name: string; name_lower: string; renamed_at: number; source: RenameSource }>(
    `SELECT name, name_lower, renamed_at, source
       FROM character_name_history
      WHERE char_id = ?
      ${order}`,
    charId,
  ).map((row) => ({ name: row.name, nameLower: row.name_lower, renamedAt: row.renamed_at, source: row.source }));
}

/**
 * Remembers a name that has been left behind. The pair (character, folded
 * name) is the key, so returning to a former name and leaving it again keeps
 * one row and moves its date forward.
 */
export function recordVacatedName(charId: string, name: string, source: RenameSource, at = Date.now()): void {
  const display = String(name ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  run(
    `INSERT INTO character_name_history (char_id, name_lower, name, renamed_at, source)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(char_id, name_lower) DO UPDATE SET
       name = excluded.name,
       renamed_at = excluded.renamed_at,
       source = excluded.source`,
    charId,
    display.toLowerCase(),
    display,
    at,
    source,
  );
}

/** Moves the player's cooldown stamp. Admin renames must not call this. */
function stampPlayerRename(charId: string, at: number): void {
  run(
    `INSERT INTO character_rename_state (char_id, last_renamed_at, show_former_name, updated_at)
     VALUES (?, ?, 0, ?)
     ON CONFLICT(char_id) DO UPDATE SET
       last_renamed_at = excluded.last_renamed_at,
       updated_at = excluded.updated_at`,
    charId,
    at,
    at,
  );
}

/** The opt-in line on the public profile, or null when it is off or absent. */
export function publicFormerName(charId: string): string | null {
  const state = renameStateFor(charId);
  if (!state?.show_former_name) return null;
  const order =
    dbKind === 'sqlite'
      ? 'ORDER BY renamed_at DESC, rowid DESC'
      : 'ORDER BY renamed_at DESC, name_lower ASC';
  const row = one<{ name: string }>(
    `SELECT name FROM character_name_history WHERE char_id = ? ${order} LIMIT 1`,
    charId,
  );
  return row?.name ?? null;
}

function viewFor(char: Character, at: number): RenameView {
  const state = renameStateFor(char.id);
  const last = state?.last_renamed_at ?? null;
  const next = last === null ? null : last + RENAME_COOLDOWN_MS;
  const formerNames = formerNamesFor(char.id);
  const former = formerNames[0]?.name ?? null;
  return {
    name: char.name,
    cooldownDays: RENAME_COOLDOWN_DAYS,
    lastRenamedAt: last,
    nextRenameAt: next !== null && next > at ? next : null,
    canRename: next === null || at >= next,
    free: true,
    formerName: former,
    formerNames,
    formerNameHistory: formerNames,
    nameHistory: formerNames,
    showFormerName: Boolean(state?.show_former_name),
  };
}

/** Availability is computed here, never from a client clock. */
export function renameAvailability(charId: string, at = Date.now()): RenameView {
  return viewFor(loadCharacterOrThrow(charId), at);
}

function cooldownMessage(nextAt: number): string {
  const day = new Date(nextAt).toISOString().slice(0, 10);
  return `A name lasts ${RENAME_COOLDOWN_DAYS} days. You can change it again on ${day}.`;
}

export interface RenameResult {
  character: Character;
  rename: RenameView;
  message: string;
  /** True when only the display letters changed; no cooldown was spent. */
  caseOnly: boolean;
}

/**
 * Renames one character. Validation is the creation door plus the reservation
 * of other players' former names; the cooldown is the second gate. Everything
 * that changes is written in one transaction, and the history row always names
 * the name that was left.
 */
export function renameCharacter(char: Character, rawName: unknown, at = Date.now()): RenameResult {
  const next = validateCharacterName(rawName, char.id);
  if (next === char.name) {
    throw new HttpError(400, 'That is already your name.', 'name_unchanged');
  }
  const caseOnly = next.toLowerCase() === char.name.toLowerCase();
  const state = renameStateFor(char.id);
  const last = state?.last_renamed_at ?? null;
  if (!caseOnly && last !== null && at - last < RENAME_COOLDOWN_MS) {
    throw new HttpError(409, cooldownMessage(last + RENAME_COOLDOWN_MS), 'rename_cooldown');
  }

  try {
    tx(() => {
      const updated = run('UPDATE characters SET name = ?, name_lower = ? WHERE id = ? AND name = ?', next, next.toLowerCase(), char.id, char.name);
      if (updated.changes !== 1) {
        throw new HttpError(409, 'Your name changed before this could be saved.', 'name_changed');
      }
      if (!caseOnly) {
        recordVacatedName(char.id, char.name, 'player', at);
        stampPlayerRename(char.id, at);
      }
      audit(char.id, 'character.rename', {
        charId: char.id,
        oldName: char.name,
        newName: next,
        source: 'player',
        caseOnly,
      });
    });
  } catch (error) {
    // The unique index on `characters.name_lower` is the last word in a race
    // between two players asking for the same free name: the loser hears the
    // same refusal as any other taken name.
    if (isUniqueViolation(error)) {
      throw new HttpError(409, NAME_TAKEN_MESSAGE, 'name_taken');
    }
    throw error;
  }

  const updated = loadCharacterOrThrow(char.id);
  return {
    character: updated,
    rename: renameAvailability(char.id, at),
    message: caseOnly
      ? 'Your name is restyled. The letters are new; the name is not.'
      : `You are now ${updated.name}. ${char.name} stays reserved to you.`,
    caseOnly,
  };
}

/** Turns the opt-in "formerly ..." line on the public profile on or off. */
export function setFormerNameVisible(charId: string, show: boolean, at = Date.now()): RenameView {
  run(
    `INSERT INTO character_rename_state (char_id, last_renamed_at, show_former_name, updated_at)
     VALUES (?, NULL, ?, ?)
     ON CONFLICT(char_id) DO UPDATE SET
       show_former_name = excluded.show_former_name,
       updated_at = excluded.updated_at`,
    charId,
    show ? 1 : 0,
    at,
  );
  return renameAvailability(charId, at);
}
