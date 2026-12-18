/**
 * Player-visible value receipts.
 *
 * Every change to gold, experience or an item count can write one append-only
 * `player_transactions` row in the same transaction as the change, so a later
 * history view can answer what changed, when and why. `refType` is the
 * plain-language cause key (for example `market_tax` or `quest`), and `refId`
 * is the source row the movement came from.
 */
import { randomUUID } from 'node:crypto';
import { one, run } from '../db.ts';

export type ReceiptKind =
  | 'combat'
  | 'quest'
  | 'shop'
  | 'market'
  | 'mail'
  | 'guild'
  | 'repair'
  | 'enhance'
  | 'salvage'
  | 'admin'
  | 'transfer'
  | 'reward';

export interface ReceiptContext {
  kind: ReceiptKind;
  /** Plain-language cause key, e.g. `quest`, `market_tax`, `trade_give`. */
  refType: string;
  refId?: string | null;
  counterparty?: string | null;
  at?: number;
}

function insert(
  charId: string,
  currency: 'gold' | 'xp' | 'item',
  amount: number,
  balanceAfter: number,
  itemTemplateId: string | null,
  ctx: ReceiptContext,
): void {
  if (amount === 0) return;
  const counterparty = ctx.counterparty && ctx.counterparty !== charId ? ctx.counterparty : null;
  run(
    `INSERT INTO player_transactions
       (id, char_id, kind, currency, amount, balance_after, item_template_id, ref_type, ref_id, counterparty_char_id, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    randomUUID(),
    charId,
    ctx.kind,
    currency,
    amount,
    Math.max(0, balanceAfter),
    itemTemplateId,
    ctx.refType,
    ctx.refId ?? null,
    counterparty,
    ctx.at ?? Date.now(),
  );
}

/** Records a signed gold movement; balanceAfter is the balance it produced. */
export function recordGold(charId: string, amount: number, balanceAfter: number, ctx: ReceiptContext): void {
  insert(charId, 'gold', amount, balanceAfter, null, ctx);
}

/** Records a signed experience movement; balanceAfter is the bar after levels. */
export function recordXp(charId: string, amount: number, balanceAfter: number, ctx: ReceiptContext): void {
  insert(charId, 'xp', amount, balanceAfter, null, ctx);
}

/** Records an item quantity that moved. Item rows are always positive. */
export function recordItem(
  charId: string,
  templateId: string,
  qty: number,
  balanceAfter: number,
  ctx: ReceiptContext,
): void {
  if (qty <= 0) return;
  insert(charId, 'item', qty, balanceAfter, templateId, ctx);
}

/** Current total quantity of one template in a character's bag. */
export function itemBalance(charId: string, templateId: string): number {
  return (
    one<{ total: number | null }>(
      'SELECT SUM(qty) AS total FROM inventory WHERE char_id = ? AND template_id = ?',
      charId,
      templateId,
    )?.total ?? 0
  );
}
