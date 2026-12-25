/**
 * Aether Shards: account-wide balance and append-only ledger.
 *
 * Every grant and every spend writes one row with the balance it produced. An
 * idempotency key makes a repeated grant or spend a no-op, so a retried webhook
 * or request can never pay twice. Spending is a conditional update: a balance
 * can never go below zero.
 */
import { randomUUID } from 'node:crypto';
import { one, run, tx } from '../db.ts';
import { HttpError } from '../http.ts';

export interface ShardLedgerOptions {
  reason: string;
  refType?: string | null;
  refId?: string | null;
  idempotencyKey?: string | null;
  now?: number;
}

export function shardBalance(userId: string): number {
  return one<{ balance: number }>('SELECT balance FROM shard_account WHERE user_id = ?', userId)?.balance ?? 0;
}

function existingGrant(userId: string, idempotencyKey: string | null | undefined): number | null {
  if (!idempotencyKey) return null;
  const row = one<{ id: string; balance_after: number }>(
    'SELECT id, balance_after FROM shard_ledger WHERE idempotency_key = ? AND user_id = ?',
    idempotencyKey,
    userId,
  );
  return row ? shardBalance(userId) : null;
}

/** Adds shards. Returns the new balance, and whether this call did the grant. */
export function grantShards(userId: string, amount: number, options: ShardLedgerOptions): { balance: number; granted: boolean } {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new HttpError(400, 'A shard grant must be a positive whole number.', 'bad_shards');
  }
  const now = options.now ?? Date.now();
  return tx(() => {
    const already = existingGrant(userId, options.idempotencyKey);
    if (already !== null) return { balance: already, granted: false };
    run(
      `INSERT INTO shard_account (user_id, balance, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET balance = shard_account.balance + excluded.balance, updated_at = excluded.updated_at`,
      userId,
      amount,
      now,
    );
    const balance = shardBalance(userId);
    run(
      `INSERT INTO shard_ledger (id, user_id, delta, balance_after, reason, ref_type, ref_id, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(),
      userId,
      amount,
      balance,
      options.reason,
      options.refType ?? null,
      options.refId ?? null,
      options.idempotencyKey ?? null,
      now,
    );
    return { balance, granted: true };
  });
}

/** Spends shards or refuses with `insufficient_shards`; nothing changes on refusal. */
export function spendShards(userId: string, amount: number, options: ShardLedgerOptions): { balance: number; spent: boolean } {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new HttpError(400, 'A shard cost must be a positive whole number.', 'bad_shards');
  }
  const now = options.now ?? Date.now();
  return tx(() => {
    const already = existingGrant(userId, options.idempotencyKey);
    if (already !== null) return { balance: already, spent: false };
    const updated = run(
      'UPDATE shard_account SET balance = balance - ?, updated_at = ? WHERE user_id = ? AND balance >= ?',
      amount,
      now,
      userId,
      amount,
    );
    if (updated.changes !== 1) {
      throw new HttpError(400, `That costs ${amount} Aether Shards; you have ${shardBalance(userId)}.`, 'insufficient_shards');
    }
    const balance = shardBalance(userId);
    run(
      `INSERT INTO shard_ledger (id, user_id, delta, balance_after, reason, ref_type, ref_id, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(),
      userId,
      -amount,
      balance,
      options.reason,
      options.refType ?? null,
      options.refId ?? null,
      options.idempotencyKey ?? null,
      now,
    );
    return { balance, spent: true };
  });
}

/**
 * Takes back shards after a refund or chargeback. The balance never goes
 * negative: whatever was already spent is not clawed back from progress.
 */
export function clawbackShards(userId: string, amount: number, options: ShardLedgerOptions): number {
  if (!Number.isInteger(amount) || amount <= 0) return shardBalance(userId);
  const now = options.now ?? Date.now();
  return tx(() => {
    const current = shardBalance(userId);
    const delta = -Math.min(current, amount);
    if (delta === 0) return current;
    run('UPDATE shard_account SET balance = balance + ?, updated_at = ? WHERE user_id = ?', delta, now, userId);
    const balance = shardBalance(userId);
    run(
      `INSERT INTO shard_ledger (id, user_id, delta, balance_after, reason, ref_type, ref_id, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      randomUUID(),
      userId,
      delta,
      balance,
      options.reason,
      options.refType ?? null,
      options.refId ?? null,
      now,
    );
    return balance;
  });
}
