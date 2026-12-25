/**
 * Account export and account deletion.
 *
 * Two promises live here.
 *
 * 1. **Your data, in your hands.** One authenticated GET returns everything the
 *    account and its characters hold, as JSON. It is a read: it writes one audit
 *    row with counts only, and nothing else. A password hash, a session token, an
 *    IP or another player's private row is never in the answer.
 *
 * 2. **Your door, closed.** One POST removes the account, all its characters and
 *    every row that belongs to them, in a single transaction. A refusal changes
 *    nothing. Two traps are handled explicitly instead of by a cascade: a guild
 *    is never deleted through its leader (the delete is refused and the guild is
 *    named), and a party is disbanded quietly. A listing is the seller's own row
 *    and goes with them, because `market.seller_char_id` is NOT NULL; the other
 *    player's mail, ledger and listing keep their rows with the deleted id
 *    nulled, so a counterparty still reads what happened without a ghost id.
 *
 * After the rows are gone, two tombstones remember the names: the username and
 * every character name, lower-cased, with the date. No email, no reason, no
 * character data. Registration and character creation refuse a tombstoned name
 * exactly as they refuse a live one.
 */
import { all, audit, one, run, tx } from '../db.ts';
import { HttpError } from '../http.ts';
import { verifyPassword, type UserRow } from '../auth.ts';
import { itemView, type ItemView } from './inventory.ts';
import { tombstoneName } from './tombstones.ts';
import type { InventoryRow } from '../core.ts';

export const EXPORT_NOTICE = 'aotm-account-export.json';

/* -------------------------------------------------------------------- export -- */

export interface ExportItem {
  id: string;
  templateId: string;
  name: string;
  kind: string;
  slot: string | null;
  rarity: string;
  tier: number;
  qty: number;
  listed: boolean;
  equipped: boolean;
  upgrade: number;
  affixes: { label: string; stat: string; value: number }[];
}

export interface ExportCharacter {
  id: string;
  name: string;
  species: string;
  origin: string;
  background: string;
  alignment: string;
  level: number;
  xp: number;
  gold: number;
  power: number;
  attributes: Record<string, number>;
  health: number;
  energy: number;
  stamina: number;
  world: string;
  location: string;
  talent: string;
  physique: string;
  bloodline: string;
  potential: number;
  titles: string[];
  professions: Record<string, number>;
  prestige: number;
  skillPoints: number;
  attributePoints: number;
  faction: { id: string; rank: number; reputation: number } | null;
  guild: { id: string; name: string; tag: string; rank: string } | null;
  house: {
    type: string;
    pricePaid: number;
    purchasedAt: number;
    furnitureOwned: { id: string; qty: number }[];
    furniturePlaced: { slot: number; id: string }[];
  } | null;
  quests: { id: string; status: string; progress: Record<string, number>; acceptedAt: number; completedAt: number | null }[];
  achievements: { id: string; unlockedAt: number }[];
  inventory: ExportItem[];
  equipment: ExportItem[];
}

export interface ExportTelemetry {
  at: number;
  event: string;
  props: Record<string, unknown>;
}

export interface AccountExport {
  exportedAt: string;
  file: string;
  account: {
    id: string;
    username: string;
    role: string;
    createdAt: string;
    ageConfirmed: boolean;
    characters: number;
  };
  characters: ExportCharacter[];
  telemetry: ExportTelemetry[];
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function exportItem(row: InventoryRow): ExportItem {
  const view: ItemView = itemView(row);
  return {
    id: view.id,
    templateId: view.templateId,
    name: view.name,
    kind: view.kind,
    slot: row.slot ?? null,
    rarity: view.rarity,
    tier: view.tier,
    qty: row.qty,
    listed: Boolean(row.listed),
    equipped: Boolean(row.slot),
    upgrade: view.upgrade,
    affixes: view.affixes.map((affix) => ({ label: affix.label, stat: affix.stat, value: affix.value })),
  };
}

/**
 * Everything this account and its characters hold, as one plain object. Read-only
 * apart from the single audit row. No password hash, session, IP or other
 * player's row can reach it: none of those columns is selected.
 */
export function exportAccount(user: UserRow, at = Date.now()): AccountExport {
  const chars = all<Record<string, unknown>>(
    'SELECT * FROM characters WHERE user_id = ? ORDER BY created_at ASC',
    user.id,
  );
  const characters: ExportCharacter[] = chars.map((raw) => {
    const id = String(raw.id);
    const rows = all<InventoryRow>('SELECT * FROM inventory WHERE char_id = ? ORDER BY created_at ASC', id);
    const items = rows.map(exportItem);
    const house = one<{ house_type: string; price_paid: number; purchased_at: number }>(
      'SELECT house_type, price_paid, purchased_at FROM houses WHERE char_id = ?',
      id,
    );
    const guild = one<{ guild_id: string; rank: string; name: string; tag: string }>(
      `SELECT m.guild_id, m.rank, g.name, g.tag
         FROM guild_members m JOIN guilds g ON g.id = m.guild_id
        WHERE m.char_id = ?`,
      id,
    );
    const lead = one<{ id: string; name: string; tag: string }>(
      'SELECT id, name, tag FROM guilds WHERE leader_char_id = ?',
      id,
    );
    return {
      id,
      name: String(raw.name),
      species: String(raw.species),
      origin: String(raw.origin),
      background: String(raw.background),
      alignment: String(raw.alignment),
      level: Number(raw.level),
      xp: Number(raw.xp),
      gold: Number(raw.gold),
      power: Number(raw.power),
      attributes: parseJson<Record<string, number>>(String(raw.attr_json), {}),
      health: Number(raw.hp),
      energy: Number(raw.energy),
      stamina: Number(raw.stamina),
      world: String(raw.world_id),
      location: String(raw.location_id),
      talent: String(raw.talent),
      physique: String(raw.physique),
      bloodline: String(raw.bloodline),
      potential: Number(raw.potential),
      titles: parseJson<string[]>(String(raw.titles_json), []),
      professions: parseJson<Record<string, number>>(String(raw.profession_json), {}),
      prestige: Number(raw.prestige),
      skillPoints: Number(raw.skill_points),
      attributePoints: Number(raw.attribute_points),
      faction: raw.faction ? { id: String(raw.faction), rank: Number(raw.faction_rank), reputation: Number(raw.faction_rep) } : null,
      // Own membership only: the roster of other players is not this account's data.
      guild: lead
        ? { id: lead.id, name: lead.name, tag: lead.tag, rank: 'leader' }
        : guild
          ? { id: guild.guild_id, name: guild.name, tag: guild.tag, rank: guild.rank }
          : null,
      house: house
                  ? {
            type: house.house_type,
            pricePaid: house.price_paid,
            purchasedAt: house.purchased_at,
            furnitureOwned: all<{ furniture_id: string; qty: number }>(
              'SELECT furniture_id, qty FROM house_furniture_owned WHERE char_id = ?',
              id,
            ).map((row) => ({ id: row.furniture_id, qty: row.qty })),
            furniturePlaced: all<{ slot: number; furniture_id: string }>(
              'SELECT slot, furniture_id FROM house_furniture_placed WHERE char_id = ? ORDER BY slot',
              id,
            ).map((row) => ({ slot: row.slot, id: row.furniture_id })),
          }
        : null,
      quests: all<{ quest_id: string; status: string; progress_json: string; accepted_at: number; completed_at: number | null }>(
        'SELECT quest_id, status, progress_json, accepted_at, completed_at FROM quests WHERE char_id = ?',
        id,
      ).map((row) => ({
        id: row.quest_id,
        status: row.status,
        progress: parseJson<Record<string, number>>(row.progress_json, {}),
        acceptedAt: row.accepted_at,
        completedAt: row.completed_at,
      })),
      achievements: all<{ achievement_id: string; unlocked_at: number }>(
        'SELECT achievement_id, unlocked_at FROM character_achievements WHERE character_id = ? ORDER BY unlocked_at',
        id,
      ).map((row) => ({ id: row.achievement_id, unlockedAt: row.unlocked_at })),
      inventory: items,
      equipment: items.filter((item) => item.equipped),
    };
  });

  // The account's own milestone rows: counts and bounded props only, never
  // another player's row. They are anonymised on deletion, so they stop here.
  const telemetry = all<{ at: number; name: string; props_json: string }>(
    'SELECT at, name, props_json FROM telemetry_event WHERE user_ref = ? ORDER BY at ASC',
    user.id,
  ).map((row) => ({
    at: Number(row.at),
    event: row.name,
    props: parseJson<Record<string, unknown>>(row.props_json, {}),
  }));

  // One audit row, counts only: no name, no account id, no item.
  audit(null, 'account.export', {
    characters: characters.length,
    items: characters.reduce((sum, c) => sum + c.inventory.length, 0),
  });

  return {
    exportedAt: new Date(at).toISOString(),
    file: EXPORT_NOTICE,
    account: {
      id: user.id,
      username: user.username,
      role: user.role,
      createdAt: new Date(user.created_at).toISOString(),
      ageConfirmed: user.age_confirmed_at !== null,
      characters: characters.length,
    },
    characters,
    telemetry,
  };
}

/* -------------------------------------------------------------------- delete -- */

export interface DeleteInput {
  password: string;
  confirmUsername: string;
}

export interface DeleteResult {
  message: string;
  counts: { characters: number; listings: number; chat: number };
}

export function placeholders(count: number): string {
  return new Array(count).fill('?').join(', ');
}

/**
 * Removes every row that belongs to these characters, except the character rows
 * themselves and the guild-leader check, which the caller handles. Shared by
 * account deletion and single-character deletion so the cleanup never drifts.
 */
export function cleanupCharacters(charIds: string[]): { listings: number; chat: number } {
  if (charIds.length === 0) return { listings: 0, chat: 0 };
  const list = placeholders(charIds.length);
  // A party led by a deleted character is dissolved quietly.
  run(`DELETE FROM parties WHERE leader_char_id IN (${list})`, ...charIds);
  const listings = run(`DELETE FROM market WHERE seller_char_id IN (${list})`, ...charIds).changes;
  run(`UPDATE market SET buyer_char_id = NULL WHERE buyer_char_id IN (${list})`, ...charIds);
  // Active trades that involve a deleted character can never settle; drop them
  // so no later read tries to load a missing participant.
  run(`DELETE FROM trade_items WHERE trade_id IN (SELECT id FROM trades WHERE inviter_char_id IN (${list}) OR invitee_char_id IN (${list}))`, ...charIds, ...charIds);
  run(`DELETE FROM trade_members WHERE trade_id IN (SELECT id FROM trades WHERE inviter_char_id IN (${list}) OR invitee_char_id IN (${list}))`, ...charIds, ...charIds);
  run(`DELETE FROM trades WHERE inviter_char_id IN (${list}) OR invitee_char_id IN (${list})`, ...charIds, ...charIds);
  // Party membership and mail/notices/guestbook/mentorship rows must not outlive
  // the character they point at.
  run(`DELETE FROM party_members WHERE char_id IN (${list})`, ...charIds);
  run(`DELETE FROM mail WHERE recipient_char_id IN (${list})`, ...charIds);
  // Mail from a deleted sender survives: the sender id is nulled and the
  // sender_name snapshot is kept, so the counterparty still reads their letter.
  run(`UPDATE mail SET sender_char_id = NULL WHERE sender_char_id IN (${list})`, ...charIds);
  run(`DELETE FROM notices WHERE character_id IN (${list})`, ...charIds);
  run(`DELETE FROM house_guestbook WHERE visitor_char_id IN (${list}) OR house_char_id IN (${list})`, ...charIds, ...charIds);
  run(`DELETE FROM mentorships WHERE mentor_char_id IN (${list}) OR mentee_char_id IN (${list})`, ...charIds, ...charIds);
  run(`DELETE FROM guild_members WHERE char_id IN (${list})`, ...charIds);
  const chat = run(`DELETE FROM chat WHERE author_char_id IN (${list})`, ...charIds).changes;
  run(`UPDATE audit_log SET actor_char_id = NULL WHERE actor_char_id IN (${list})`, ...charIds);
  run(`UPDATE telemetry_event SET char_ref = NULL WHERE char_ref IN (${list})`, ...charIds);
  run(`DELETE FROM boss_damage WHERE char_id IN (${list})`, ...charIds);
  run(`DELETE FROM encounter_ledger WHERE char_id IN (${list})`, ...charIds);
  run(`DELETE FROM buyback WHERE char_id IN (${list})`, ...charIds);
  run(`UPDATE loot_rolls SET winner_char_id = NULL WHERE winner_char_id IN (${list})`, ...charIds);
  run(`DELETE FROM loot_roll_votes WHERE char_id IN (${list})`, ...charIds);
  run(`DELETE FROM loot_roll_eligible WHERE char_id IN (${list})`, ...charIds);
  run(`DELETE FROM guild_expedition_daily WHERE char_id IN (${list})`, ...charIds);
  // Guild expedition contributions and payouts are keyed to the character but
  // have no foreign key, so they must be removed here or a deleted member's
  // points and unpaid share stay in the ledger.
  run(`DELETE FROM guild_expedition_contributions WHERE char_id IN (${list})`, ...charIds);
  run(`DELETE FROM guild_expedition_payouts WHERE char_id IN (${list})`, ...charIds);
  return { listings, chat };
}

/**
 * Deletes one account and everything that belongs to it.
 *
 * The order of the checks is the contract: the typed username, then the password,
 * then the admin rule, then the guild rule. A refusal throws before the
 * transaction opens, so a refused delete writes nothing at all.
 */
export function deleteAccount(user: UserRow, input: DeleteInput, at = Date.now()): DeleteResult {
  if (input.confirmUsername !== user.username) {
    throw new HttpError(400, 'Type your username exactly to confirm.', 'confirm_mismatch');
  }
  if (!verifyPassword(input.password, user.pass_hash)) {
    throw new HttpError(403, 'That password is not correct.', 'bad_password');
  }
  if (user.role === 'admin') {
    throw new HttpError(
      409,
      'An administrator account cannot be deleted from the game. Use the operator tools.',
      'admin_account',
    );
  }

  const chars = all<{ id: string; name: string }>('SELECT id, name FROM characters WHERE user_id = ?', user.id);
  const ids = chars.map((row) => row.id);
  // Names left behind by a rename are the account's too, and they are reserved
  // exactly like the names still worn. They are read before the rows cascade.
  const formerNames =
    ids.length > 0
      ? all<{ name: string }>(
          `SELECT name FROM character_name_history WHERE char_id IN (${placeholders(ids.length)})`,
          ...ids,
        )
      : [];
  if (ids.length > 0) {
    const led = all<{ name: string }>(
      `SELECT name FROM guilds WHERE leader_char_id IN (${placeholders(ids.length)}) ORDER BY name`,
      ...ids,
    );
    if (led.length > 0) {
      const names = led.map((row) => row.name).join(', ');
      throw new HttpError(
        409,
        `You lead ${names}. Disband the guild first, then delete your account.`,
        'leader_must_disband',
      );
    }
  }

  return tx(() => {
    let listings = 0;
    let chat = 0;

    if (ids.length > 0) {
      const cleaned = cleanupCharacters(ids);
      listings = cleaned.listings;
      chat = cleaned.chat;
    }
    run('UPDATE telemetry_event SET user_ref = NULL WHERE user_ref = ?', user.id);
    // The purchase ledger is kept for tax and accounting records with the account
    // identifier cleared; Stripe holds no email here and the amount stays.
    run('UPDATE purchase_ledger SET user_id = NULL WHERE user_id = ?', user.id);

    // Remember only the names, so nobody can take them and stand in.
    tombstoneName('username', user.username, at);
    for (const char of chars) tombstoneName('character', char.name, at);
    for (const former of formerNames) tombstoneName('character', former.name, at);

    // One statement removes the account, its characters and every row that
    // cascades from either.
    run('DELETE FROM users WHERE id = ?', user.id);

    // Counts only: the actor is gone, and no name is written back.
    audit(null, 'account.delete', { characters: chars.length, listings, chat });

    return {
      message: 'Account deleted. The doors close behind you.',
      counts: { characters: chars.length, listings, chat },
    };
  });
}

export interface CharacterDeleteResult {
  message: string;
  counts: { listings: number; chat: number };
}

/**
 * Deletes one character and the rows that belong to it, in one transaction.
 * Refusals throw before the transaction opens, so a refused delete writes
 * nothing at all.
 */
export function deleteCharacter(user: UserRow, charId: string, confirmName: string, at = Date.now()): CharacterDeleteResult {
  const row = one<{ id: string; user_id: string; name: string }>(
    'SELECT id, user_id, name FROM characters WHERE id = ?',
    charId,
  );
  if (!row || row.user_id !== user.id) {
    throw new HttpError(404, 'Character not found.', 'no_character');
  }
  if (String(confirmName ?? '').normalize('NFC').trim().toLowerCase() !== String(row.name ?? '').normalize('NFC').trim().toLowerCase()) {
    throw new HttpError(400, 'Type the character name exactly to confirm.', 'name_mismatch');
  }
  const led = all<{ name: string }>('SELECT name FROM guilds WHERE leader_char_id = ?', charId);
  if (led.length > 0) {
    const names = led.map((r) => r.name).join(', ');
    throw new HttpError(409, `You lead ${names}. Disband the guild first, then delete your character.`, 'leader_must_disband');
  }

  const formerNames = all<{ name: string }>('SELECT name FROM character_name_history WHERE char_id = ?', charId);

  return tx(() => {
    const { listings, chat } = cleanupCharacters([charId]);
    tombstoneName('character', row.name, at);
    for (const former of formerNames) tombstoneName('character', former.name, at);
    run('DELETE FROM characters WHERE id = ?', charId);
    audit(null, 'character.delete', { characters: 1, listings, chat });
    return { message: 'Character deleted.', counts: { listings, chat } };
  });
}
