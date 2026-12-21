/**
 * Player mail: letters that wait.
 *
 * Mail is ordinary game state, not a side channel. A letter is written in one
 * transaction with the gold and items it carries, so a refused send leaves the
 * sender exactly as they were. Claiming is one conditional update; if the row
 * moves, the attachments move, and if it does not, nothing does.
 *
 * Attachments are gold and plain template stacks only. An enhanced, affixed,
 * equipped, listed or season-only item has no faithful {templateId, qty}
 * representation, so it is refused by name instead of being rerolled into a
 * different instance. Every claim grants a fresh common instance of the stored
 * template, which is exactly what was removed.
 *
 * Expiry is lazy: reading the inbox sweeps this recipient's expired letters.
 * A player letter with value comes back once as a system letter ("Returned:
 * ...") with its own thirty days; an unread system letter that expires is
 * deleted with an audit row. A returned letter is never returned again because
 * only player-sent letters are swept for return.
 */
import { randomUUID } from 'node:crypto';
import { all, audit, one, run, tx } from '../db.ts';
import { HttpError } from '../http.ts';
import type { Character } from '../core.ts';
import { ITEM_BY_ID } from '../content/items.ts';
import { isPassOnlyItem } from '../content/pass.ts';
import { addItem, loadCharacterOrThrow, removeItem } from './character.ts';
import { generateItem } from './loot.ts';
import { pairBlocked, blockedPeerIds } from './blocks.ts';
import { avatarsFor, type AvatarView } from './avatar.ts';
import { sendToChar } from '../hub.ts';
import { itemBalance, recordItem } from './receipts.ts';

export const MAIL_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const MAIL_PAGE_SIZE = 50;
export const MAIL_INBOX_CAP = 100;
export const MAIL_SEND_PER_MINUTE = 10;
/** Content-defined sender for letters the world writes. */
export const MAIL_SYSTEM_SENDER = 'The Multiverse Post';

export interface MailAttachment {
  templateId: string;
  qty: number;
}

export interface MailItemView extends MailAttachment {
  name: string;
  icon: string;
}

export interface MailEntry {
  id: string;
  senderName: string;
  /** Null for system letters and for senders whose character is gone. */
  senderAvatar: AvatarView | null;
  fromSystem: boolean;
  subject: string;
  body: string;
  gold: number;
  items: MailItemView[];
  createdAt: number;
  expiresAt: number;
  readAt: number | null;
  claimedAt: number | null;
  expired: boolean;
  /** A returned letter, written by the post when an earlier one expired. */
  returned: boolean;
}

export interface MailInbox {
  mail: MailEntry[];
  unread: number;
  cap: number;
  pageSize: number;
  /** Every letter the mailbox holds, not only the ones this page carries. */
  total: number;
}

type MailRow = {
  id: string;
  sender_char_id: string | null;
  sender_name: string;
  recipient_char_id: string;
  subject: string;
  body: string;
  gold: number;
  items_json: string;
  created_at: number;
  expires_at: number;
  read_at: number | null;
  claimed_at: number | null;
};

function parseAttachments(json: string): MailAttachment[] {
  try {
    const raw = JSON.parse(json) as unknown;
    if (!Array.isArray(raw)) return [];
    const out: MailAttachment[] = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      const templateId = typeof record.templateId === 'string' ? record.templateId : '';
      const qty = Number(record.qty);
      if (!templateId || !Number.isInteger(qty) || qty < 1) continue;
      out.push({ templateId, qty });
    }
    return out;
  } catch {
    return [];
  }
}

function itemViews(attachments: MailAttachment[]): MailItemView[] {
  return attachments.map((entry) => {
    const def = ITEM_BY_ID.get(entry.templateId);
    return {
      templateId: entry.templateId,
      qty: entry.qty,
      name: def?.name ?? entry.templateId,
      icon: def?.icon ?? 'box',
    };
  });
}

function entryFromRow(row: MailRow, avatars: Map<string, AvatarView>, now = Date.now()): MailEntry {
  return {
    id: row.id,
    senderName: row.sender_name,
    senderAvatar: row.sender_char_id ? (avatars.get(row.sender_char_id) ?? null) : null,
    fromSystem: row.sender_char_id === null,
    subject: row.subject,
    body: row.body,
    gold: row.gold,
    items: itemViews(parseAttachments(row.items_json)),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    readAt: row.read_at,
    claimedAt: row.claimed_at,
    expired: row.claimed_at === null && row.expires_at <= now,
    returned: row.sender_char_id === null && row.subject.startsWith('Returned: '),
  };
}

export function mailUnread(charId: string, now?: number): number {
  const { sql: blockedSql, params: blockedParams } = blockedSenderClause(charId);
  if (now === undefined) {
    return (
      one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM mail WHERE recipient_char_id = ? AND read_at IS NULL' + blockedSql,
        charId,
        ...blockedParams,
      )?.n ?? 0
    );
  }
  return (
    one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM mail WHERE recipient_char_id = ? AND read_at IS NULL AND expires_at > ?' + blockedSql,
      charId,
      now,
      ...blockedParams,
    )?.n ?? 0
  );
}

function hasValue(row: MailRow): boolean {
  return row.gold > 0 || parseAttachments(row.items_json).length > 0;
}

function writeLedger(entry: {
  charId: string;
  amount: number;
  balanceAfter: number;
  mailId: string;
  counterparty: string | null;
}): void {
  run(
    `INSERT INTO player_transactions
       (id, char_id, kind, currency, amount, balance_after, item_template_id, ref_type, ref_id, counterparty_char_id, at)
     VALUES (?, ?, 'mail', 'gold', ?, ?, NULL, 'mail', ?, ?, ?)`,
    randomUUID(),
    entry.charId,
    entry.amount,
    entry.balanceAfter,
    entry.mailId,
    entry.counterparty,
    Date.now(),
  );
}

/**
 * Expire and prune this recipient's mail. Idempotent: every step is conditional
 * on a state the previous step has already changed.
 */
export function sweepMail(charId: string, now = Date.now()): void {
  const expiredPlayer = all<MailRow>(
    `SELECT * FROM mail
      WHERE recipient_char_id = ? AND sender_char_id IS NOT NULL
        AND claimed_at IS NULL AND expires_at <= ?`,
    charId,
    now,
  );
  for (const row of expiredPlayer) {
    if (hasValue(row)) {
      const returnedId = randomUUID();
      const subject = `Returned: ${row.subject}`.slice(0, 80);
      const body = 'This letter came back unclaimed after thirty days.'.slice(0, 4000);
      run(
        `INSERT INTO mail
           (id, sender_char_id, sender_name, recipient_char_id, subject, body, gold, items_json, created_at, expires_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        returnedId,
        MAIL_SYSTEM_SENDER,
        charId,
        subject,
        body,
        row.gold,
        row.items_json,
        now,
        now + MAIL_LIFETIME_MS,
      );
      run('UPDATE mail SET claimed_at = ?, read_at = COALESCE(read_at, ?) WHERE id = ?', now, now, row.id);
      audit(charId, 'mail.return', {
        mailId: row.id,
        returnedId,
        gold: row.gold,
        items: parseAttachments(row.items_json).length,
      });
    } else {
      run('DELETE FROM mail WHERE id = ?', row.id);
      audit(charId, 'mail.expire', { mailId: row.id, gold: 0, items: 0 });
    }
  }

  // A returned or world letter has nobody to return it to: once it expires it
  // is removed, and only the audit row remembers it.
  const expiredSystem = all<{ id: string; gold: number; items_json: string }>(
    `SELECT id, gold, items_json FROM mail
      WHERE recipient_char_id = ? AND sender_char_id IS NULL
        AND claimed_at IS NULL AND expires_at <= ?`,
    charId,
    now,
  );
  for (const row of expiredSystem) {
    run('DELETE FROM mail WHERE id = ?', row.id);
    audit(charId, 'mail.expire', { mailId: row.id, gold: row.gold, items: parseAttachments(row.items_json).length });
  }

  // A letter that was read and claimed thirty days ago is history.
  const pruned = run(
    `DELETE FROM mail
      WHERE recipient_char_id = ? AND claimed_at IS NOT NULL AND read_at IS NOT NULL AND claimed_at < ?`,
    charId,
    now - MAIL_LIFETIME_MS,
  );
  if (pruned.changes > 0) audit(charId, 'mail.prune', { count: pruned.changes });
}

/** The cursor that reads the letters older than `entry`. */
export function mailCursor(entry: MailEntry): string {
  return `${entry.createdAt}:${entry.id}`;
}

/**
 * A cursor is a created time plus a letter id. Two letters can share a
 * millisecond, so the id is the tiebreaker: `created_at` alone would skip one
 * row and repeat another at a page boundary. A cursor that does not parse is
 * ignored, so a hand-edited link still shows the newest page.
 */
function mailCursorOf(before: string | null | undefined): { createdAt: number; id: string } | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const createdAt = Number(before.slice(0, cut));
  const id = before.slice(cut + 1);
  if (!Number.isInteger(createdAt) || createdAt <= 0 || id.length > 64) return null;
  return { createdAt, id };
}

function blockedSenderClause(charId: string): { sql: string; params: string[] } {
  const blocked = blockedPeerIds(charId);
  if (blocked.size === 0) return { sql: '', params: [] };
  const placeholders = [...blocked].map(() => '?').join(', ');
  return { sql: ` AND (sender_char_id IS NULL OR sender_char_id NOT IN (${placeholders}))`, params: [...blocked] };
}

function mailRows(charId: string, cursor: { createdAt: number; id: string } | null, now: number): MailEntry[] {
  const { sql: blockedSql, params: blockedParams } = blockedSenderClause(charId);
  const rows = all<MailRow>(
    cursor
      ? `SELECT * FROM mail
          WHERE recipient_char_id = ? AND (created_at < ? OR (created_at = ? AND id < ?))${blockedSql}
          ORDER BY created_at DESC, id DESC LIMIT ?`
      : `SELECT * FROM mail
          WHERE recipient_char_id = ?${blockedSql}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
    ...(cursor
      ? [charId, cursor.createdAt, cursor.createdAt, cursor.id, ...blockedParams, MAIL_PAGE_SIZE]
      : [charId, ...blockedParams, MAIL_PAGE_SIZE]),
  );
  const senders = rows.map((row) => row.sender_char_id).filter((id): id is string => Boolean(id));
  const avatars = senders.length > 0 ? avatarsFor(senders) : new Map<string, AvatarView>();
  return rows.map((row) => entryFromRow(row, avatars, now));
}

/** Every letter in the mailbox, so the client can say how much it has not read. */
export function mailTotal(charId: string): number {
  const { sql: blockedSql, params: blockedParams } = blockedSenderClause(charId);
  return one<{ n: number }>('SELECT COUNT(*) AS n FROM mail WHERE recipient_char_id = ?' + blockedSql, charId, ...blockedParams)?.n ?? 0;
}

function inboxPage(charId: string, cursor: { createdAt: number; id: string } | null, now: number): MailInbox {
  return {
    mail: mailRows(charId, cursor, now),
    unread: mailUnread(charId, now),
    cap: MAIL_INBOX_CAP,
    pageSize: MAIL_PAGE_SIZE,
    total: mailTotal(charId),
  };
}

/** The newest page of the inbox, which is what the People panel opens with. */
export function mailInbox(char: Character, now = Date.now()): MailInbox {
  sweepMail(char.id, now);
  return inboxPage(char.id, null, now);
}

/** One page of the inbox, newest first, plus the size of the whole mailbox. */
export function mailPage(char: Character, before?: string | null, now = Date.now()): MailInbox {
  sweepMail(char.id, now);
  return inboxPage(char.id, mailCursorOf(before), now);
}

/** One refusal for an unknown name, your own name, a blocked pair, or a full inbox. */
function refuseRecipient(): never {
  throw new HttpError(400, 'That character cannot receive mail.', 'mail_refused');
}

export interface MailSendInput {
  toName: string;
  subject: string;
  body: string;
  gold?: number;
  items?: { inventoryId: string; qty: number }[];
}

export interface MailSendResult {
  message: string;
  mailId: string;
}

/**
 * Post one letter. Every refusal happens before a row is written, so a failed
 * send does not move gold, items or the inbox.
 */
export function sendMail(char: Character, input: MailSendInput): MailSendResult {
  const subject = String(input.subject ?? '').normalize('NFC').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u0000-\u001f\u007f-\u009f]/g, '').trim();
  const body = String(input.body ?? '').normalize('NFC').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u0000-\u001f\u007f-\u009f]/g, '');
  if (subject.length < 1 || subject.length > 80) {
    throw new HttpError(400, 'A subject is 1 to 80 characters.', 'bad_subject');
  }
  if (body.length > 4000) throw new HttpError(400, 'A letter body is at most 4,000 characters.', 'bad_body');
  const gold = input.gold ?? 0;
  if (!Number.isInteger(gold) || gold < 0) throw new HttpError(400, 'Gold must be a whole number.', 'bad_gold');
  const items = input.items ?? [];
  if (!Array.isArray(items)) throw new HttpError(400, 'Attachments must be a list.', 'bad_items');

  return tx(() => {
    const sender = loadCharacterOrThrow(char.id);
    const target = one<{ id: string; name: string }>(
      'SELECT id, name FROM characters WHERE name_lower = ?',
      String(input.toName ?? '').normalize('NFC').trim().toLowerCase(),
    );
    if (!target || target.id === sender.id) refuseRecipient();
    // A block is symmetric here: neither side can post to the other. The answer
    // is the same one an unknown name gets, so the block stays private.
    if (pairBlocked(sender.id, target.id)) refuseRecipient();

    const open = one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM mail
        WHERE recipient_char_id = ? AND sender_char_id IS NOT NULL
          AND (claimed_at IS NULL OR read_at IS NULL)`,
      target.id,
    )?.n;
    if ((open ?? 0) >= MAIL_INBOX_CAP) refuseRecipient();

    if (gold > 0 && sender.gold < gold) {
      throw new HttpError(400, 'Not enough gold.', 'insufficient_gold');
    }

    // Validate every attachment before removing anything. Stack rows are read
    // once and their quantities summed, so two entries cannot draw the same unit.
    const totals = new Map<string, number>();
    for (const attachment of items) {
      const qty = Math.floor(Number(attachment.qty));
      if (!Number.isInteger(qty) || qty < 1)
        throw new HttpError(400, 'Attachment quantity must be at least 1.', 'bad_qty');
      totals.set(attachment.inventoryId, (totals.get(attachment.inventoryId) ?? 0) + qty);
    }
    const attachments: MailAttachment[] = [];
    for (const [inventoryId, qty] of totals) {
      const row = one<{
        id: string;
        item_json: string;
        template_id: string;
        slot: string | null;
        qty: number;
        listed: number;
        kept: number;
      }>(
        'SELECT id, item_json, template_id, slot, qty, listed, kept FROM inventory WHERE id = ? AND char_id = ?',
        inventoryId,
        sender.id,
      );
      if (!row) throw new HttpError(404, 'Item not found in your inventory.', 'no_item');
      if (row.listed) throw new HttpError(400, 'A listed item cannot be mailed.', 'listed');
      if (row.slot) throw new HttpError(400, 'Unequip the item before mailing it.', 'equipped');
      if (row.kept) throw new HttpError(400, "You've marked this as kept. Unmark it first if you mean to mail it.", 'kept');
      if (qty > row.qty) throw new HttpError(400, 'You do not have that many.', 'not_enough');
      const item = JSON.parse(row.item_json) as {
        templateId: string;
        name: string;
        kind: string;
        rarity: string;
        upgrade: number;
        affixes: unknown[];
      };
      // A season reward is refused before its shape matters: it stays with the
      // account that earned it, whatever else is true about the row.
      if (isPassOnlyItem(item.templateId)) {
        throw new HttpError(400, 'A season reward stays with the account that earned it.', 'not_sellable');
      }
      if (item.upgrade > 0) {
        throw new HttpError(400, `${item.name} is enhanced. Only plain items can be mailed.`, 'enhanced');
      }
      if (Array.isArray(item.affixes) && item.affixes.length > 0) {
        throw new HttpError(400, `${item.name} has affixes. Only plain items can be mailed.`, 'affixed');
      }
      if (item.kind !== 'material' && item.kind !== 'consumable') {
        throw new HttpError(400, `${item.name} cannot be mailed. Only materials and potions can.`, 'not_stackable');
      }
      if (item.rarity !== 'common') {
        throw new HttpError(400, `${item.name} is not a plain stack.`, 'not_plain');
      }
      attachments.push({ templateId: item.templateId, qty });
    }

    if (gold > 0) {
      const paid = run('UPDATE characters SET gold = gold - ? WHERE id = ? AND gold >= ?', gold, sender.id, gold);
      if (paid.changes === 0) throw new HttpError(400, 'Not enough gold.', 'insufficient_gold');
      sender.gold -= gold;
    }

    for (const [inventoryId, qty] of totals) {
      // Re-read the whole row inside the transaction so a concurrent equip,
      // list, keep, enhance or move cannot mail a stale copy of it.
      const fresh = one<{
        id: string;
        item_json: string;
        template_id: string;
        slot: string | null;
        qty: number;
        listed: number;
        kept: number;
      }>(
        'SELECT id, item_json, template_id, slot, qty, listed, kept FROM inventory WHERE id = ? AND char_id = ?',
        inventoryId,
        sender.id,
      );
      if (!fresh || fresh.listed || fresh.slot || fresh.kept) {
        throw new HttpError(409, 'The item moved before it could be mailed.', 'item_moved');
      }
      if (fresh.qty < qty) {
        throw new HttpError(409, 'The item moved before it could be mailed.', 'item_moved');
      }
      const freshItem = JSON.parse(fresh.item_json) as {
        templateId: string;
        kind: string;
        rarity: string;
        upgrade: number;
        affixes: unknown[];
      };
      if (
        isPassOnlyItem(freshItem.templateId) ||
        freshItem.upgrade > 0 ||
        (Array.isArray(freshItem.affixes) && freshItem.affixes.length > 0) ||
        (freshItem.kind !== 'material' && freshItem.kind !== 'consumable') ||
        freshItem.rarity !== 'common'
      ) {
        throw new HttpError(409, 'The item moved before it could be mailed.', 'item_moved');
      }
      if (!removeItem(sender.id, inventoryId, qty)) {
        throw new HttpError(409, 'The item moved before it could be mailed.', 'item_moved');
      }
    }

    const mailId = randomUUID();
    const now = Date.now();
    run(
      `INSERT INTO mail
         (id, sender_char_id, sender_name, recipient_char_id, subject, body, gold, items_json, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      mailId,
      sender.id,
      sender.name,
      target.id,
      subject,
      body,
      gold,
      JSON.stringify(attachments),
      now,
      now + MAIL_LIFETIME_MS,
    );
    if (gold > 0) {
      writeLedger({
        charId: sender.id,
        amount: -gold,
        balanceAfter: sender.gold,
        mailId,
        counterparty: target.id,
      });
    }
    const sentTotals = new Map<string, number>();
    for (const entry of attachments) {
      sentTotals.set(entry.templateId, (sentTotals.get(entry.templateId) ?? 0) + entry.qty);
    }
    for (const [templateId, qty] of sentTotals) {
      recordItem(sender.id, templateId, qty, itemBalance(sender.id, templateId), {
        kind: 'mail',
        refType: 'mail_sent_item',
        refId: mailId,
        counterparty: target.id,
      });
    }
    audit(sender.id, 'mail.send', {
      mailId,
      to: target.id,
      gold,
      items: attachments.reduce((sum, entry) => sum + entry.qty, 0),
    });
    // A live recipient sees only that the count changed; the letter is read from
    // the server when they open the panel.
    sendToChar(target.id, { type: 'mail', unread: mailUnread(target.id, now), at: now });

    return {
      message: `Letter sent to ${target.name}. It waits for them.`,
      mailId,
    };
  });
}

/** Tell the recipient only that their count changed, never the letter itself. */
export function pingMailbox(charId: string): void {
  const now = Date.now();
  sendToChar(charId, { type: 'mail', unread: mailUnread(charId, now), at: now });
}

export interface MailClaimResult {
  message: string;
  gold: number;
  items: string[];
  unread: number;
}

export function readMail(char: Character, mailId: string): { entry: MailEntry; unread: number } {
  sweepMail(char.id);
  const row = one<MailRow>('SELECT * FROM mail WHERE id = ? AND recipient_char_id = ?', mailId, char.id);
  if (!row || (row.sender_char_id && pairBlocked(char.id, row.sender_char_id))) {
    throw new HttpError(404, 'Letter not found.', 'no_mail');
  }
  const now = Date.now();
  run('UPDATE mail SET read_at = COALESCE(read_at, ?) WHERE id = ?', now, row.id);
  const fresh = one<MailRow>('SELECT * FROM mail WHERE id = ?', row.id)!;
  const avatars = fresh.sender_char_id ? avatarsFor([fresh.sender_char_id]) : new Map<string, AvatarView>();
  return { entry: entryFromRow(fresh, avatars, now), unread: mailUnread(char.id, now) };
}

export function claimMail(char: Character, mailId: string): MailClaimResult {
  return tx(() => {
    sweepMail(char.id);
    const row = one<MailRow>('SELECT * FROM mail WHERE id = ? AND recipient_char_id = ?', mailId, char.id);
    if (!row || (row.sender_char_id && pairBlocked(char.id, row.sender_char_id))) {
      throw new HttpError(404, 'Letter not found.', 'no_mail');
    }
    if (row.claimed_at !== null) throw new HttpError(409, 'This letter was already claimed.', 'mail_claimed');

    const attachments = parseAttachments(row.items_json);
    for (const entry of attachments) {
      if (!ITEM_BY_ID.has(entry.templateId)) {
        throw new HttpError(409, 'An attachment is no longer in the game. The letter is unchanged.', 'bad_attachment');
      }
    }

    const now = Date.now();
    const claimed = run(
      'UPDATE mail SET claimed_at = ?, read_at = COALESCE(read_at, ?) WHERE id = ? AND claimed_at IS NULL AND expires_at > ?',
      now,
      now,
      row.id,
      now,
    );
    if (claimed.changes !== 1)
      throw new HttpError(409, 'This letter has expired or was already claimed.', 'mail_claimed');

    const recipient = loadCharacterOrThrow(char.id);
    if (row.gold > 0) {
      run('UPDATE characters SET gold = gold + ? WHERE id = ?', row.gold, recipient.id);
      recipient.gold += row.gold;
      writeLedger({
        charId: recipient.id,
        amount: row.gold,
        balanceAfter: recipient.gold,
        mailId: row.id,
        counterparty: row.sender_char_id,
      });
    }
    const names: string[] = [];
    for (const entry of attachments) {
      const item = generateItem(entry.templateId, 'common');
      addItem(recipient.id, item, entry.qty, {
        kind: 'mail',
        refType: 'mail_claimed_item',
        refId: row.id,
        counterparty: row.sender_char_id,
      });
      names.push(`${item.name} × ${entry.qty}`);
    }
    audit(recipient.id, 'mail.claim', {
      mailId: row.id,
      gold: row.gold,
      items: attachments.reduce((sum, entry) => sum + entry.qty, 0),
    });
    const parts: string[] = [];
    if (row.gold > 0) parts.push(`${row.gold} gold`);
    if (names.length > 0) parts.push(names.join(', '));
    return {
      message: parts.length > 0 ? `Claimed ${parts.join(' and ')}.` : 'Letter claimed.',
      gold: row.gold,
      items: names,
      unread: mailUnread(recipient.id, now),
    };
  });
}

export function deleteMail(
  char: Character,
  mailId: string,
  discardAttachments = false,
): { message: string; unread: number } {
  sweepMail(char.id);
  const row = one<MailRow>('SELECT * FROM mail WHERE id = ? AND recipient_char_id = ?', mailId, char.id);
  if (!row || (row.sender_char_id && pairBlocked(char.id, row.sender_char_id))) {
    throw new HttpError(404, 'Letter not found.', 'no_mail');
  }
  if (row.claimed_at === null && hasValue(row) && !discardAttachments) {
    throw new HttpError(
      400,
      'This letter still holds attachments. Claim them, or delete with discard.',
      'discard_required',
    );
  }
  run('DELETE FROM mail WHERE id = ?', row.id);
  audit(char.id, 'mail.delete', {
    mailId: row.id,
    gold: row.claimed_at === null ? row.gold : 0,
    discarded: row.claimed_at === null && hasValue(row),
  });
  return { message: 'Letter deleted.', unread: mailUnread(char.id, Date.now()) };
}

/**
 * A letter from the world. System mail skips the rate limit, the inbox cap and
 * the block list, and is ledgered like any other gold grant. The sender name is
 * fixed by content, so no player text is ever attributed to the post.
 */
export function sendSystemMail(
  recipientCharId: string,
  subject: string,
  body: string,
  options: { gold?: number; items?: MailAttachment[]; senderName?: string; expiresInMs?: number } = {},
): { id: string; unread: number } {
  const senderName = options.senderName ?? MAIL_SYSTEM_SENDER;
  const cleanSubject = String(subject ?? '').normalize('NFC').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 80) || 'A letter from the post';
  const cleanBody = String(body ?? '').normalize('NFC').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 4000);
  const gold = Math.max(0, Math.floor(options.gold ?? 0));
  const items = (options.items ?? []).filter(
    (entry) => ITEM_BY_ID.has(entry.templateId) && Number.isInteger(entry.qty) && entry.qty > 0,
  );
  const id = randomUUID();
  const now = Date.now();
  const lifetime = Math.max(1, Math.floor(options.expiresInMs ?? MAIL_LIFETIME_MS));

  tx(() => {
    run(
      `INSERT INTO mail
         (id, sender_char_id, sender_name, recipient_char_id, subject, body, gold, items_json, created_at, expires_at)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      String(senderName ?? '').normalize('NFC').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 32) || MAIL_SYSTEM_SENDER,
      recipientCharId,
      cleanSubject,
      cleanBody,
      gold,
      JSON.stringify(items),
      now,
      now + lifetime,
    );
    if (gold > 0) {
      const recipient = loadCharacterOrThrow(recipientCharId);
      run('UPDATE characters SET gold = gold + ? WHERE id = ?', gold, recipientCharId);
      recipient.gold += gold;
      writeLedger({
        charId: recipientCharId,
        amount: gold,
        balanceAfter: recipient.gold,
        mailId: id,
        counterparty: null,
      });
    }
    audit(null, 'mail.system', { mailId: id, to: recipientCharId, gold, items: items.length });
  });
  return { id, unread: mailUnread(recipientCharId, now) };
}
