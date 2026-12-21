/**
 * Batch 56: direct trade, hand to hand.
 *
 * Two characters build an offer, lock it, and confirm the same version. Nothing
 * moves before both confirmations, and settlement is one transaction that
 * re-reads every row it is about to touch.
 *
 * The rule that protects the game from itself is simple: every refusal is the
 * same refusal. A blocked player, an offline player, a character in a fight and
 * a character already in a trade all answer `trade_unavailable` with the same
 * sentence, so an invite cannot be used to learn who is online or who blocked
 * whom.
 *
 * Settlement reassigns existing inventory rows. It never generates an item and
 * never pays a reward, so trade volume is invisible to achievements, goals,
 * expeditions, bounties and the market. Both sides still get a ledger receipt
 * for the gold and items that moved.
 */
import { randomUUID } from 'node:crypto';
import { all, audit, one, run, tx } from '../db.ts';
import { HttpError } from '../http.ts';
import type { Character, InventoryRow, ItemInstance } from '../core.ts';
import { isPassOnlyItem } from '../content/pass.ts';
import { notify } from '../notices.ts';
import { onlineCharacterIds } from '../hub.ts';
import { pairBlocked } from './blocks.ts';
import { loadCharacterOrThrow, parseItem } from './character.ts';
import { itemBalance, recordGold, recordItem } from './receipts.ts';
import { logger } from '../logger.ts';

export const TRADE_ITEM_LIMIT = 8;
export const TRADE_INACTIVITY_MS = 5 * 60_000;
export const TRADE_LOGOUT_GRACE_MS = 60_000;
export const TRADE_GOLD_CAP = 5_000_000;
/** The one refusal every unavailable trade gives, whatever the reason. */
export const TRADE_UNAVAILABLE_MESSAGE = 'That trade is not available.';
export const TRADE_UNAVAILABLE_CODE = 'trade_unavailable';
export const TRADE_STALE_MESSAGE = 'The offer changed. Look at it again before you confirm.';
export const TRADE_SETTLED_MESSAGE = 'Trade settled. Both sides moved at once.';
export const TRADE_LOADOUT_NOTE = 'A loadout slot that names a traded item is skipped when applied.';

type Side = 'inviter' | 'invitee';
type TradeStatus = 'invited' | 'open' | 'locked' | 'settled' | 'declined' | 'cancelled' | 'expired';

interface TradeRow {
  id: string;
  inviter_char_id: string;
  invitee_char_id: string;
  status: TradeStatus;
  version: number;
  inviter_gold: number;
  invitee_gold: number;
  inviter_locked: number;
  invitee_locked: number;
  inviter_confirmed: number;
  invitee_confirmed: number;
  created_at: number;
  updated_at: number;
  expires_at: number;
  settled_at: number | null;
}

interface MemberRow {
  char_id: string;
  trade_id: string;
  side: Side;
  joined_at: number;
}

interface OfferRow {
  trade_id: string;
  side: Side;
  inventory_id: string;
  item_json: string;
}

export interface TradeItemView {
  inventoryId: string;
  name: string;
  slot: string;
  rarity: string;
  tier: number;
  upgrade: number;
  power: number;
  defense: number;
  qty: number;
  icon: string;
  affixes: ItemInstance['affixes'];
}

export interface TradeSideView {
  name: string;
  level: number;
  gold: number;
  items: TradeItemView[];
  locked: boolean;
  confirmed: boolean;
}

export interface TradeView {
  id: string;
  status: TradeStatus;
  version: number;
  side: Side;
  counterparty: { name: string; level: number };
  you: TradeSideView;
  them: TradeSideView;
  bothLocked: boolean;
  bothConfirmed: boolean;
  expiresAt: number;
  /** True while this character may still change the offer. */
  canEdit: boolean;
  /** Rows this character may add to the offer right now. Never the other bag. */
  eligible: TradeItemView[];
}

export interface TradeSettlement {
  id: string;
  partner: string;
  gaveGold: number;
  receivedGold: number;
  gaveItems: number;
  receivedItems: number;
}

function unavailable(): never {
  throw new HttpError(409, TRADE_UNAVAILABLE_MESSAGE, TRADE_UNAVAILABLE_CODE);
}

function other(side: Side): Side {
  return side === 'inviter' ? 'invitee' : 'inviter';
}

function memberFor(charId: string): MemberRow | undefined {
  return one<MemberRow>('SELECT * FROM trade_members WHERE char_id = ?', charId);
}

function tradeById(id: string): TradeRow | undefined {
  return one<TradeRow>('SELECT * FROM trades WHERE id = ?', id);
}

function tradeFor(charId: string): TradeRow | undefined {
  const member = memberFor(charId);
  return member ? tradeById(member.trade_id) : undefined;
}

function endTrade(id: string, status: 'declined' | 'cancelled' | 'expired', now: number): void {
  run('UPDATE trades SET status = ?, updated_at = ? WHERE id = ?', status, now, id);
  run('DELETE FROM trade_members WHERE trade_id = ?', id);
  audit(null, `trade.${status}`, { tradeId: id });
}

/** Expire every invite or offer that sat still for five minutes. Nothing moves. */
export function expireTrades(now = Date.now()): number {
  const due = all<{ id: string }>(
    `SELECT id FROM trades
      WHERE status IN ('invited', 'open', 'locked') AND expires_at <= ?`,
    now,
  );
  if (due.length === 0) return 0;
  tx(() => {
    for (const row of due) endTrade(row.id, 'expired', now);
  });
  return due.length;
}

/** A trade cannot start, continue or settle while either side is in a fight. */
function inCombat(charId: string): boolean {
  const pve = one<{ n: number }>('SELECT 1 AS n FROM encounters WHERE char_id = ? LIMIT 1', charId);
  if (pve) return true;
  const pvp = one<{ n: number }>(
    "SELECT 1 AS n FROM pvp_matches WHERE status = 'active' AND (attacker_char_id = ? OR defender_char_id = ?) LIMIT 1",
    charId,
    charId,
  );
  return Boolean(pvp);
}

function itemView(row: InventoryRow): TradeItemView {
  const item = parseItem(row.item_json);
  return {
    inventoryId: row.id,
    name: item.name,
    slot: item.slot,
    rarity: item.rarity,
    tier: item.tier,
    upgrade: item.upgrade,
    power: item.power,
    defense: item.defense,
    qty: row.qty,
    icon: item.icon,
    affixes: item.affixes,
  };
}

/** Unequipped, unlisted, not a season reward: the rows an offer may name. */
function eligibleRow(row: InventoryRow): boolean {
  return !row.slot && !row.listed && !row.kept && !isPassOnlyItem(row.template_id);
}

function eligibleItems(charId: string): TradeItemView[] {
  return all<InventoryRow>(
    'SELECT * FROM inventory WHERE char_id = ? AND slot IS NULL AND listed = 0 ORDER BY created_at ASC',
    charId,
  )
    .filter(eligibleRow)
    .map(itemView);
}

function offeredItems(tradeId: string, side: Side): TradeItemView[] {
  return all<OfferRow>(
    'SELECT * FROM trade_items WHERE trade_id = ? AND side = ? ORDER BY inventory_id',
    tradeId,
    side,
  ).map((row) => {
    // The agreed quantity is the one snapshotted when the offer was saved, so
    // a later change to the live row cannot make the two sides read different
    // numbers before settlement fails the swap.
    const snapshot = JSON.parse(row.item_json) as { qty?: unknown };
    const agreedQty =
      typeof snapshot.qty === 'number' && Number.isInteger(snapshot.qty) && snapshot.qty >= 1
        ? snapshot.qty
        : 1;
    return itemView({
      id: row.inventory_id,
      char_id: '',
      item_json: row.item_json,
      template_id: '',
      slot: null,
      qty: agreedQty,
      listed: 0,
      kept: 0,
      created_at: 0,
    });
  });
}

function characterCard(charId: string): { name: string; level: number; gold: number } {
  const row = one<{ name: string; level: number; gold: number }>(
    'SELECT name, level, gold FROM characters WHERE id = ?',
    charId,
  );
  if (!row) throw new HttpError(404, 'Character not found.', 'no_character');
  return row;
}

function buildView(trade: TradeRow, viewerId: string): TradeView {
  const member = memberFor(viewerId);
  if (!member || member.trade_id !== trade.id) unavailable();
  const side = member.side;
  const themSide = other(side);
  const mine = characterCard(viewerId);
  const theirs = characterCard(side === 'inviter' ? trade.invitee_char_id : trade.inviter_char_id);
  const goldFor = (s: Side) => (s === 'inviter' ? trade.inviter_gold : trade.invitee_gold);
  const lockedFor = (s: Side) => (s === 'inviter' ? trade.inviter_locked : trade.invitee_locked) === 1;
  const confirmedFor = (s: Side) => (s === 'inviter' ? trade.inviter_confirmed : trade.invitee_confirmed) === 1;
  return {
    id: trade.id,
    status: trade.status,
    version: trade.version,
    side,
    counterparty: { name: theirs.name, level: theirs.level },
    you: {
      name: mine.name,
      level: mine.level,
      gold: goldFor(side),
      items: offeredItems(trade.id, side),
      locked: lockedFor(side),
      confirmed: confirmedFor(side),
    },
    them: {
      name: theirs.name,
      level: theirs.level,
      gold: goldFor(themSide),
      items: offeredItems(trade.id, themSide),
      locked: lockedFor(themSide),
      confirmed: confirmedFor(themSide),
    },
    bothLocked: lockedFor('inviter') && lockedFor('invitee'),
    bothConfirmed: confirmedFor('inviter') && confirmedFor('invitee'),
    expiresAt: trade.expires_at,
    canEdit: trade.status === 'open',
    eligible: trade.status === 'invited' ? [] : eligibleItems(viewerId),
  };
}

/** The trade this character is in, or null. Expired rows are cleared on read. */
export function tradeViewFor(char: Character): TradeView | null {
  expireTrades();
  const trade = tradeFor(char.id);
  if (!trade) return null;
  const otherId = trade.inviter_char_id === char.id ? trade.invitee_char_id : trade.inviter_char_id;
  if (pairBlocked(char.id, otherId)) {
    endTrade(trade.id, 'cancelled', Date.now());
    return null;
  }
  return buildView(trade, char.id);
}

/* ----------------------------------------------------------------- invite -- */

/**
 * Invite by exact name. A blocked pair, an offline player, a fighter, someone
 * already trading and the inviter's own account all give the same answer.
 */
export function inviteTrade(char: Character, name: string): TradeView {
  expireTrades();
  const target = one<{ id: string; user_id: string }>(
    'SELECT id, user_id FROM characters WHERE name_lower = ?',
    String(name ?? '').normalize('NFC').trim().toLowerCase(),
  );
  if (!target) unavailable();
  if (target.id === char.id || target.user_id === char.userId) unavailable();
  if (pairBlocked(char.id, target.id)) unavailable();
  if (!onlineCharacterIds().has(target.id)) unavailable();
  if (memberFor(char.id) || memberFor(target.id)) unavailable();
  if (inCombat(char.id) || inCombat(target.id)) unavailable();

  const now = Date.now();
  const id = randomUUID();
  try {
    tx(() => {
      run(
        `INSERT INTO trades
           (id, inviter_char_id, invitee_char_id, status, version, created_at, updated_at, expires_at)
         VALUES (?, ?, ?, 'invited', 1, ?, ?, ?)`,
        id,
        char.id,
        target.id,
        now,
        now,
        now + TRADE_INACTIVITY_MS,
      );
      run(
        'INSERT INTO trade_members (char_id, trade_id, side, joined_at) VALUES (?, ?, ?, ?)',
        char.id,
        id,
        'inviter',
        now,
      );
      run(
        'INSERT INTO trade_members (char_id, trade_id, side, joined_at) VALUES (?, ?, ?, ?)',
        target.id,
        id,
        'invitee',
        now,
      );
    });
  } catch {
    // A racing invite hit the one-open-trade primary key. The answer is the
    // same answer a busy character gives.
    unavailable();
  }
  audit(char.id, 'trade.invite', { tradeId: id, targetCharId: target.id });
  return buildView(tradeById(id)!, char.id);
}

function activeMember(charId: string, allowed: TradeStatus[]): { member: MemberRow; trade: TradeRow } {
  expireTrades();
  const member = memberFor(charId);
  if (!member) unavailable();
  const trade = tradeById(member.trade_id);
  if (!trade || !allowed.includes(trade.status)) unavailable();
  // A block between the two traders ends the trade at once, even if the row
  // was not swept yet: neither side may keep trading once one of them closes
  // the door.
  const otherId = trade.inviter_char_id === charId ? trade.invitee_char_id : trade.inviter_char_id;
  if (pairBlocked(charId, otherId)) {
    endTrade(trade.id, 'cancelled', Date.now());
    unavailable();
  }
  return { member, trade };
}

export function acceptTrade(char: Character): TradeView {
  const { member, trade } = activeMember(char.id, ['invited']);
  if (member.side !== 'invitee') unavailable();
  const otherId = trade.inviter_char_id === char.id ? trade.invitee_char_id : trade.inviter_char_id;
  if (inCombat(char.id) || inCombat(otherId)) unavailable();
  const now = Date.now();
  const updated = run(
    "UPDATE trades SET status = 'open', updated_at = ?, expires_at = ? WHERE id = ? AND status = 'invited'",
    now,
    now + TRADE_INACTIVITY_MS,
    trade.id,
  );
  if (updated.changes !== 1) throw new HttpError(409, 'That trade was already answered.', 'trade_answered');
  audit(char.id, 'trade.accept', { tradeId: trade.id });
  return buildView(tradeById(trade.id)!, char.id);
}

/** A decline is silent: no notice, no mail, no line in the other player's chat. */
export function declineTrade(char: Character): { ok: true; message: string } {
  const { member, trade } = activeMember(char.id, ['invited']);
  if (member.side !== 'invitee') unavailable();
  endTrade(trade.id, 'declined', Date.now());
  return { ok: true, message: 'Invitation declined.' };
}

export function cancelTrade(char: Character): { ok: true; message: string } {
  const { trade } = activeMember(char.id, ['invited', 'open', 'locked']);
  endTrade(trade.id, 'cancelled', Date.now());
  audit(char.id, 'trade.cancel', { tradeId: trade.id });
  return { ok: true, message: 'Trade cancelled.' };
}

/* ------------------------------------------------------------------ offer -- */

function validateOfferItems(charId: string, itemIds: string[]): InventoryRow[] {
  if (itemIds.length > TRADE_ITEM_LIMIT) {
    throw new HttpError(400, `An offer holds at most ${TRADE_ITEM_LIMIT} rows.`, 'too_many_items');
  }
  if (new Set(itemIds).size !== itemIds.length) {
    throw new HttpError(400, 'That offer names the same row twice.', 'duplicate_item');
  }
  return itemIds.map((inventoryId) => {
    const row = one<InventoryRow>('SELECT * FROM inventory WHERE id = ? AND char_id = ?', inventoryId, charId);
    if (!row) {
      throw new HttpError(400, 'That item cannot be traded.', 'trade_item_unavailable');
    }
    if (row.kept) {
      throw new HttpError(400, "You've marked this as kept. Unmark it first if you mean to part with it.", 'kept');
    }
    if (!eligibleRow(row)) {
      throw new HttpError(400, 'That item cannot be traded.', 'trade_item_unavailable');
    }
    return row;
  });
}

/**
 * Replaces one side's offer. Any change clears both locks and both
 * confirmations and bumps the version: what the other player looked at is no
 * longer what is on the table.
 */
export function setTradeOffer(char: Character, gold: number, itemIds: string[]): TradeView {
  if (!Number.isInteger(gold) || gold < 0 || gold > TRADE_GOLD_CAP) {
    throw new HttpError(400, 'Gold must be a whole number between 0 and 5,000,000.', 'bad_gold');
  }
  const { member, trade } = activeMember(char.id, ['open', 'locked']);
  const rows = validateOfferItems(char.id, itemIds);
  const now = Date.now();
  tx(() => {
    run('DELETE FROM trade_items WHERE trade_id = ? AND side = ?', trade.id, member.side);
    for (const row of rows) {
      // Snapshot the whole row, including its quantity, so a later enhancement,
      // salvage, equip or consumption cannot change what the other side agreed
      // to. Settlement compares against this snapshot.
      const snapshot = { ...parseItem(row.item_json), qty: row.qty };
      run(
        'INSERT INTO trade_items (trade_id, side, inventory_id, item_json) VALUES (?, ?, ?, ?)',
        trade.id,
        member.side,
        row.id,
        JSON.stringify(snapshot),
      );
    }
    const goldColumn = member.side === 'inviter' ? 'inviter_gold' : 'invitee_gold';
    run(
      `UPDATE trades SET ${goldColumn} = ?, status = 'open', version = version + 1,
         inviter_locked = 0, invitee_locked = 0, inviter_confirmed = 0, invitee_confirmed = 0,
         updated_at = ?, expires_at = ?
       WHERE id = ?`,
      gold,
      now,
      now + TRADE_INACTIVITY_MS,
      trade.id,
    );
  });
  audit(char.id, 'trade.offer', { tradeId: trade.id, gold, items: rows.length });
  return buildView(tradeById(trade.id)!, char.id);
}

/* ------------------------------------------------------------- lock, confirm -- */

export function lockTrade(char: Character): TradeView {
  const { member, trade } = activeMember(char.id, ['open']);
  const current = characterCard(char.id);
  const gold = member.side === 'inviter' ? trade.inviter_gold : trade.invitee_gold;
  if (gold > current.gold) throw new HttpError(400, 'You do not have that much gold.', 'insufficient_gold');
  for (const offered of all<OfferRow>(
    'SELECT * FROM trade_items WHERE trade_id = ? AND side = ?',
    trade.id,
    member.side,
  )) {
    const row = one<InventoryRow>(
      'SELECT * FROM inventory WHERE id = ? AND char_id = ?',
      offered.inventory_id,
      char.id,
    );
    if (!row || !eligibleRow(row)) {
      throw new HttpError(400, 'That item cannot be traded.', 'trade_item_unavailable');
    }
  }
  const now = Date.now();
  const lockColumn = member.side === 'inviter' ? 'inviter_locked' : 'invitee_locked';
  tx(() => {
    run(
      `UPDATE trades SET ${lockColumn} = 1, updated_at = ?, expires_at = ? WHERE id = ?`,
      now,
      now + TRADE_INACTIVITY_MS,
      trade.id,
    );
    const both = one<{ inviter_locked: number; invitee_locked: number }>(
      'SELECT inviter_locked, invitee_locked FROM trades WHERE id = ?',
      trade.id,
    );
    if (both?.inviter_locked && both.invitee_locked) {
      run("UPDATE trades SET status = 'locked' WHERE id = ?", trade.id);
    }
  });
  audit(char.id, 'trade.lock', { tradeId: trade.id });
  return buildView(tradeById(trade.id)!, char.id);
}

export function unlockTrade(char: Character): TradeView {
  const { member, trade } = activeMember(char.id, ['open', 'locked']);
  const lockColumn = member.side === 'inviter' ? 'inviter_locked' : 'invitee_locked';
  const now = Date.now();
  tx(() => {
    run(
      `UPDATE trades SET ${lockColumn} = 0, status = 'open',
         inviter_confirmed = 0, invitee_confirmed = 0, updated_at = ?
       WHERE id = ?`,
      now,
      trade.id,
    );
  });
  return buildView(tradeById(trade.id)!, char.id);
}

/**
 * Confirm the version the player saw. Both locked, same version, and a second
 * confirmation settles. A stale version is refused before anything is touched.
 */
export function confirmTrade(
  char: Character,
  version: number,
): { view: TradeView | null; settlement: TradeSettlement | null; message: string } {
  // A stale version is named before any other refusal, so a client that looked
  // at an old offer is told to re-render instead of seeing "unavailable".
  const { member, trade } = activeMember(char.id, ['open', 'locked']);
  if (version !== trade.version) throw new HttpError(409, TRADE_STALE_MESSAGE, 'stale_offer');
  if (trade.status !== 'locked' || !trade.inviter_locked || !trade.invitee_locked) unavailable();
  if (trade.inviter_confirmed && trade.invitee_confirmed) unavailable();

  const confirmColumn = member.side === 'inviter' ? 'inviter_confirmed' : 'invitee_confirmed';
  const now = Date.now();
  run(
    `UPDATE trades SET ${confirmColumn} = 1, updated_at = ?
      WHERE id = ? AND version = ? AND status = 'locked'`,
    now,
    trade.id,
    version,
  );
  const fresh = tradeById(trade.id)!;
  if (!fresh.inviter_confirmed || !fresh.invitee_confirmed) {
    audit(char.id, 'trade.confirm', { tradeId: trade.id, version });
    return { view: buildView(fresh, char.id), settlement: null, message: 'Locked in. Waiting for the other side.' };
  }
  let settled: ReturnType<typeof settlePlanned>;
  try {
    settled = settlePlanned(fresh);
  } catch (err) {
    // A failed settlement leaves the session exactly as it was before this
    // confirmation: the offer is still locked, nothing moved, and neither side
    // is marked as having confirmed.
    run('UPDATE trades SET inviter_confirmed = 0, invitee_confirmed = 0 WHERE id = ?', trade.id);
    throw err;
  }
  return {
    view: null,
    settlement: member.side === 'inviter' ? settled.aSummary : settled.bSummary,
    message: TRADE_SETTLED_MESSAGE,
  };
}

/* --------------------------------------------------------------- settlement -- */

interface PlannedItem {
  row: OfferRow;
  item: TradeItemView;
  templateId: string;
  qty: number;
}

function settlePlanned(trade: TradeRow): { aSummary: TradeSettlement; bSummary: TradeSettlement } {
  const now = Date.now();
  const settlement = tx(() => {
    const inviter = loadCharacterOrThrow(trade.inviter_char_id);
    const invitee = loadCharacterOrThrow(trade.invitee_char_id);
    const rows = all<OfferRow>('SELECT * FROM trade_items WHERE trade_id = ?', trade.id);
    if (rows.length !== new Set(rows.map((row) => row.inventory_id)).size) unavailable();

    // The version and the locked state are re-checked inside the transaction.
    const moved = run(
      `UPDATE trades SET status = 'settled', settled_at = ?, updated_at = ?
        WHERE id = ? AND status = 'locked' AND version = ?
          AND inviter_locked = 1 AND invitee_locked = 1
          AND inviter_confirmed = 1 AND invitee_confirmed = 1`,
      now,
      now,
      trade.id,
      trade.version,
    );
    if (moved.changes === 0) throw new HttpError(409, TRADE_STALE_MESSAGE, 'stale_offer');

    const offerOf = (side: Side): PlannedItem[] =>
      rows
        .filter((row) => row.side === side)
        .map((row) => {
          const stored = one<InventoryRow>('SELECT * FROM inventory WHERE id = ?', row.inventory_id);
          if (!stored) {
            throw new HttpError(409, 'An item in the offer is gone. Nothing moved.', 'trade_changed');
          }
          // The snapshot carries the item JSON and quantity agreed to. Anything
          // that changed either field since then fails the swap instead of
          // slipping through: an enhancement, a salvage, an equip or a use.
          const snapshot = JSON.parse(row.item_json) as { qty?: unknown } & Record<string, unknown>;
          const { qty: snapshotQty, ...snapshotItem } = snapshot;
          if (JSON.stringify(snapshotItem) !== JSON.stringify(parseItem(stored.item_json))) {
            throw new HttpError(409, 'An item in the offer is no longer available. Nothing moved.', 'trade_changed');
          }
          if (stored.qty !== snapshotQty) {
            throw new HttpError(409, 'An item in the offer is no longer available. Nothing moved.', 'trade_changed');
          }
          return { row, item: itemView(stored), templateId: stored.template_id, qty: stored.qty };
        });

    const inviterItems = offerOf('inviter');
    const inviteeItems = offerOf('invitee');

    // Gold is checked against the live balance, not the offer.
    if (trade.inviter_gold > inviter.gold || trade.invitee_gold > invitee.gold) {
      throw new HttpError(409, 'A balance changed. Nothing moved.', 'insufficient_gold');
    }

    const move = (side: Side, from: Character, to: Character, items: PlannedItem[]): void => {
      for (const planned of items) {
        const owner = one<InventoryRow>(
          'SELECT * FROM inventory WHERE id = ? AND char_id = ? AND listed = 0 AND slot IS NULL',
          planned.row.inventory_id,
          from.id,
        );
        if (!owner || !eligibleRow(owner)) {
          throw new HttpError(409, 'An item in the offer is no longer available. Nothing moved.', 'trade_changed');
        }
        // Byte-for-byte: the item JSON is not rewritten, only the owner column.
        const changed = run('UPDATE inventory SET char_id = ? WHERE id = ? AND char_id = ?', to.id, owner.id, from.id);
        if (changed.changes === 0) {
          throw new HttpError(409, 'An item in the offer moved elsewhere. Nothing moved.', 'trade_changed');
        }
        audit(from.id, 'trade.item', {
          tradeId: trade.id,
          side,
          inventoryId: owner.id,
          templateId: owner.template_id,
          toCharId: to.id,
        });
      }
    };

    move('inviter', inviter, invitee, inviterItems);
    move('invitee', invitee, inviter, inviteeItems);

    const inviterGold = run(
      'UPDATE characters SET gold = gold - ? WHERE id = ? AND gold >= ?',
      trade.inviter_gold,
      inviter.id,
      trade.inviter_gold,
    );
    const inviteeGold = run(
      'UPDATE characters SET gold = gold - ? WHERE id = ? AND gold >= ?',
      trade.invitee_gold,
      invitee.id,
      trade.invitee_gold,
    );
    if (inviterGold.changes === 0 || inviteeGold.changes === 0) {
      throw new HttpError(409, 'A balance changed. Nothing moved.', 'insufficient_gold');
    }
    run('UPDATE characters SET gold = gold + ? WHERE id = ?', trade.invitee_gold, inviter.id);
    run('UPDATE characters SET gold = gold + ? WHERE id = ?', trade.inviter_gold, invitee.id);

    const inviterFinal = inviter.gold - trade.inviter_gold + trade.invitee_gold;
    const inviteeFinal = invitee.gold - trade.invitee_gold + trade.inviter_gold;
    const recordGoldSide = (char: Character, otherId: string, gave: number, got: number, final: number): void => {
      if (gave > 0) {
        recordGold(char.id, -gave, final - got, {
          kind: 'transfer',
          refType: 'trade',
          refId: trade.id,
          counterparty: otherId,
        });
      }
      if (got > 0) {
        recordGold(char.id, got, final, {
          kind: 'transfer',
          refType: 'trade',
          refId: trade.id,
          counterparty: otherId,
        });
      }
    };
    recordGoldSide(inviter, invitee.id, trade.inviter_gold, trade.invitee_gold, inviterFinal);
    recordGoldSide(invitee, inviter.id, trade.invitee_gold, trade.inviter_gold, inviteeFinal);

    const recordItemSide = (
      from: Character,
      to: Character,
      items: { templateId: string; qty: number }[],
    ): void => {
      const totals = new Map<string, number>();
      for (const item of items) {
        totals.set(item.templateId, (totals.get(item.templateId) ?? 0) + item.qty);
      }
      for (const [templateId, qty] of totals) {
        recordItem(from.id, templateId, qty, itemBalance(from.id, templateId), {
          kind: 'transfer',
          refType: 'trade_give',
          refId: trade.id,
          counterparty: to.id,
        });
        recordItem(to.id, templateId, qty, itemBalance(to.id, templateId), {
          kind: 'transfer',
          refType: 'trade_receive',
          refId: trade.id,
          counterparty: from.id,
        });
      }
    };
    recordItemSide(inviter, invitee, inviterItems);
    recordItemSide(invitee, inviter, inviteeItems);

    run('DELETE FROM trade_members WHERE trade_id = ?', trade.id);

    const summaryFor = (side: Side): TradeSettlement => {
      const mine = side === 'inviter' ? inviter : invitee;
      const them = side === 'inviter' ? invitee : inviter;
      const gave = side === 'inviter' ? inviterItems : inviteeItems;
      const got = side === 'inviter' ? inviteeItems : inviterItems;
      const gaveGold = side === 'inviter' ? trade.inviter_gold : trade.invitee_gold;
      const gotGold = side === 'inviter' ? trade.invitee_gold : trade.inviter_gold;
      return {
        id: trade.id,
        partner: them.name,
        gaveGold,
        receivedGold: gotGold,
        gaveItems: gave.length,
        receivedItems: got.length,
      };
    };

    const aSummary = summaryFor('inviter');
    const bSummary = summaryFor('invitee');
    audit(inviter.id, 'trade.settle', { ...aSummary, counterpartyCharId: invitee.id });
    audit(invitee.id, 'trade.settle', { ...bSummary, counterpartyCharId: inviter.id });
    return { aSummary, bSummary };
  });

  // A receipt is a courtesy; failing to write it must not fail the swap.
  for (const [charId, summary] of [
    [trade.inviter_char_id, settlement.aSummary],
    [trade.invitee_char_id, settlement.bSummary],
  ] as const) {
    try {
      notify(
        charId,
        'trade_settled',
        {
          partner: summary.partner,
          gaveGold: summary.gaveGold,
          gotGold: summary.receivedGold,
          gaveItems: summary.gaveItems,
          gotItems: summary.receivedItems,
        },
        {
          dedupeKey: `trade:${trade.id}:${charId}`,
          actorId: charId === trade.inviter_char_id ? trade.invitee_char_id : trade.inviter_char_id,
        },
      );
    } catch (err) {
      logger.warn('trade_receipt_failed', {
        tradeId: trade.id,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return settlement;
}

/* ------------------------------------------------------- block, logout, sweep -- */

/** A block ends an open trade at once. Nothing moves. */
export function cancelTradeBetween(a: string, b: string): boolean {
  const trade = one<{ id: string }>(
    `SELECT id FROM trades
      WHERE status IN ('invited', 'open', 'locked')
        AND ((inviter_char_id = ? AND invitee_char_id = ?) OR (inviter_char_id = ? AND invitee_char_id = ?))
      LIMIT 1`,
    a,
    b,
    b,
    a,
  );
  if (!trade) return false;
  endTrade(trade.id, 'cancelled', Date.now());
  audit(null, 'trade.cancel', { tradeId: trade.id, reason: 'blocked' });
  return true;
}

/**
 * A logout does not erase a trade: it starts a short grace. If the other side
 * confirms inside the grace the swap can still settle; after it, the trade
 * expires with nothing moved.
 */
export function graceTradeOnLogout(charId: string, now = Date.now()): boolean {
  expireTrades(now);
  const member = memberFor(charId);
  if (!member) return false;
  const trade = tradeById(member.trade_id);
  if (!trade || !['invited', 'open', 'locked'].includes(trade.status)) return false;
  const until = Math.min(trade.expires_at, now + TRADE_LOGOUT_GRACE_MS);
  run('UPDATE trades SET expires_at = ?, updated_at = ? WHERE id = ?', until, now, trade.id);
  audit(charId, 'trade.logout_grace', { tradeId: trade.id, expiresAt: until });
  return true;
}

/** Timed sweep, called by the server loop. */
export function sweepTrades(now = Date.now()): number {
  return expireTrades(now);
}
