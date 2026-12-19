/**
 * Companion services: claim, activate, rename, feed, and the small bond a
 * confirmed kill pays.
 *
 * Everything a player can change goes through one transaction. A refused feed
 * throws before the inventory row moves, so the caller either consumes the real
 * item and gains the bond, or nothing happens at all. Bond tiers and their
 * rewards are derived from `bond_points`; no tier is stored and no client value
 * is trusted.
 *
 * The active companion's one small specialty bonus is applied by the derived
 * stat and experience paths, never here. Bond is not bought, not rolled and
 * never traded; feeding a real item is the only repeatable way to raise it.
 */
import { all, audit, one, run, tx } from '../db.ts';
import { HttpError } from '../http.ts';
import { isReservedName } from './names.ts';
import type { Character } from '../core.ts';
import { ITEM_BY_ID } from '../content/items.ts';
import { isPassOnlyItem } from '../content/pass.ts';
import { WORLD_BY_ID } from '../content/worlds.ts';
import { PROFESSION_IDS, tierFor } from '../content/professions.ts';
import {
  BOND_BONUS_MAX_PCT,
  BOND_BONUS_PER_TIER,
  BOND_FEED_ORDINARY,
  BOND_FEEDS_PER_DAY,
  BOND_KILL_DAILY_CAP,
  BOND_KILL_POINTS,
  BOND_MAX_TIER,
  BOND_TIER_NAMES,
  BOND_THRESHOLDS,
  COMPANIONS,
  COMPANION_BY_ID,
  COMPANION_NAME_MAX,
  COMPANION_NAME_MIN,
  bondProgress,
  bondTier,
  bondThreshold,
  companionBonusPct,
  bondTitlesReached,
  feedValue,
  isFeedableItem,
  poseUnlocked,
  VENDOR_SOLD_ITEMS,
  type CompanionDef,
} from '../content/companions.ts';
import { grantTitle, loadCharacterOrThrow, parseItem, refreshDerived, removeItem, saveCharacter } from './character.ts';

interface CompanionRow {
  char_id: string;
  companion_id: string;
  name: string;
  bond_points: number;
  overflow_points: number;
  claimed_at: number;
  last_fed_day: string | null;
  feeds_today: number;
  last_kill_day: string | null;
  kills_today: number;
}

export interface CompanionFeedItemView {
  inventoryId: string;
  templateId: string;
  name: string;
  qty: number;
  favourite: boolean;
  vendorSold: boolean;
  value: number;
}

export interface CompanionTitleView {
  tier: number;
  title: string;
  earned: boolean;
}

export interface CompanionCodexView {
  tier: number;
  text: string;
  unlocked: boolean;
}

export interface CompanionView {
  id: string;
  name: string;
  species: string;
  worldId: string;
  worldName: string;
  art: string | null;
  palette: [string, string];
  lore: string[];
  unlocked: boolean;
  conditionMet: boolean;
  condition: string;
  levelNote: string | null;
  claimed: boolean;
  active: boolean;
  claimedAt: number | null;
  bondPoints: number;
  overflowPoints: number;
  tier: number;
  tierName: string;
  nextThreshold: number | null;
  progress: number;
  pips: { tier: number; reached: boolean }[];
  titles: CompanionTitleView[];
  pose: { label: string; unlocked: boolean };
  /** The one channel this companion improves, and where the next tier lands. */
  bonus: {
    channel: string;
    label: string;
    description: string;
    currentPct: number;
    nextTier: number | null;
    nextPct: number;
    active: boolean;
  };
  codex: CompanionCodexView[];
  favouriteFoods: { id: string; name: string; vendorSold: boolean; value: number }[];
  feedsToday: number;
  feedsLeft: number;
  killsToday: number;
  killCap: number;
  feedables: CompanionFeedItemView[];
}

export interface CompanionRosterView {
  companions: CompanionView[];
  activeId: string | null;
  caps: {
    bondTiers: readonly number[];
    killDailyCap: number;
    feedsPerDay: number;
    feedsPerCompanion: number;
    bonusPerTier: number;
    bonusMaxPct: number;
  };
  today: string;
}

/** The small shape a party or guild roster needs beside a name. */
export interface CompanionChipView {
  id: string;
  name: string;
  species: string;
  art: string | null;
  palette: [string, string];
  bond: number;
  tier: number;
  tierName: string;
  pose: string | null;
}

interface Facts {
  char: Character;
  quests: Set<string>;
  guildStage: number;
  activeId: string | null;
}

function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function factsFor(charId: string): Facts {
  const char = loadCharacterOrThrow(charId);
  const quests = new Set(
    all<{ quest_id: string }>(
      "SELECT quest_id FROM quests WHERE char_id = ? AND (status = 'claimed' OR claimed_journey IS NOT NULL)",
      charId,
    ).map((row) => row.quest_id),
  );
  const stage = one<{ stage: number | null }>(
    `SELECT MAX(e.stage) AS stage
       FROM guild_members m
       JOIN guild_expeditions e ON e.guild_id = m.guild_id
      WHERE m.char_id = ?`,
    charId,
  );
  const active = one<{ active_companion_id: string | null }>(
    'SELECT active_companion_id FROM characters WHERE id = ?',
    charId,
  );
  return { char, quests, guildStage: stage?.stage ?? 0, activeId: active?.active_companion_id ?? null };
}

function unlockMet(def: CompanionDef, facts: Facts): boolean {
  const unlock = def.unlock;
  if (unlock.kind === 'level') return facts.char.level >= unlock.level;
  if (unlock.kind === 'quest') return facts.quests.has(unlock.questId);
  if (unlock.kind === 'profession') {
    return PROFESSION_IDS.some((id) => tierFor(facts.char.professions[id] ?? 0) >= unlock.tier);
  }
  if (unlock.kind === 'expedition') {
    return facts.guildStage >= unlock.stage && facts.char.level >= unlock.level;
  }
  return facts.char.prestige >= unlock.journeys;
}

function rowFor(charId: string, companionId: string): CompanionRow | undefined {
  return one<CompanionRow>(
    'SELECT * FROM character_companions WHERE char_id = ? AND companion_id = ?',
    charId,
    companionId,
  );
}

function rowsFor(charId: string): Map<string, CompanionRow> {
  const rows = all<CompanionRow>('SELECT * FROM character_companions WHERE char_id = ?', charId);
  return new Map(rows.map((row) => [row.companion_id, row]));
}

function feedablesFor(charId: string, def: CompanionDef): CompanionFeedItemView[] {
  const rows = all<{ id: string; item_json: string; template_id: string; qty: number }>(
    'SELECT id, item_json, template_id, qty FROM inventory WHERE char_id = ? AND listed = 0 AND slot IS NULL ORDER BY created_at',
    charId,
  );
  const out: CompanionFeedItemView[] = [];
  for (const row of rows) {
    if (!isFeedableItem(def, row.template_id)) continue;
    let name = ITEM_BY_ID.get(row.template_id)?.name ?? row.template_id;
    try {
      name = parseItem(row.item_json).name || name;
    } catch {
      /* a bad row still shows its template name */
    }
    out.push({
      inventoryId: row.id,
      templateId: row.template_id,
      name,
      qty: row.qty,
      favourite: def.favouriteFoods.includes(row.template_id),
      vendorSold: VENDOR_SOLD_ITEMS.has(row.template_id),
      value: feedValue(def, row.template_id),
    });
  }
  return out;
}

function viewFor(
  def: CompanionDef,
  row: CompanionRow | undefined,
  activeId: string | null,
  unlocked: boolean,
  today: string,
): CompanionView {
  const claimed = Boolean(row);
  const bond = row?.bond_points ?? 0;
  const tier = bondTier(bond);
  const active = claimed && activeId === def.id;
  const feedsToday = row && row.last_fed_day === today ? row.feeds_today : 0;
  const killsToday = row && row.last_kill_day === today ? row.kills_today : 0;
  return {
    id: def.id,
    name: row?.name ?? def.name,
    species: def.species,
    worldId: def.worldId,
    worldName: WORLD_BY_ID.get(def.worldId)?.name ?? def.worldId,
    art: def.art,
    palette: def.palette,
    lore: def.lore,
    unlocked,
    conditionMet: unlocked,
    condition: def.condition,
    levelNote: def.levelNote,
    claimed,
    active,
    claimedAt: row?.claimed_at ?? null,
    bondPoints: bond,
    overflowPoints: row?.overflow_points ?? 0,
    tier,
    tierName: BOND_TIER_NAMES[tier] ?? 'New',
    nextThreshold: bondThreshold(tier),
    progress: bondProgress(bond),
    pips: Array.from({ length: BOND_MAX_TIER }, (_, index) => ({
      tier: index + 1,
      reached: tier >= index + 1,
    })),
    titles: ([2, 4, 5] as const).map((titleTier) => ({
      tier: titleTier,
      title: def.bondTitles[titleTier],
      earned: tier >= titleTier,
    })),
    pose: { label: def.pose, unlocked: poseUnlocked(tier) },
    bonus: {
      channel: def.bonus.channel,
      label: def.bonus.label,
      description: def.bonus.description,
      currentPct: companionBonusPct(tier),
      nextTier: tier >= BOND_MAX_TIER ? null : tier + 1,
      nextPct: companionBonusPct(Math.min(BOND_MAX_TIER, tier + 1)),
      active,
    },
    codex: def.codex.map((text, index) => ({ tier: index, text, unlocked: tier >= index })),
    favouriteFoods: def.favouriteFoods.map((id) => ({
      id,
      name: ITEM_BY_ID.get(id)?.name ?? id,
      vendorSold: VENDOR_SOLD_ITEMS.has(id),
      value: feedValue(def, id),
    })),
    feedsToday,
    feedsLeft: Math.max(0, BOND_FEEDS_PER_DAY - feedsToday),
    killsToday,
    killCap: BOND_KILL_DAILY_CAP,
    feedables: claimed && tier < BOND_MAX_TIER ? feedablesFor(row!.char_id, def) : [],
  };
}

/** The whole roster, locked entries included: a locked card prints its condition. */
export function companionRoster(charId: string, now = Date.now()): CompanionRosterView {
  const facts = factsFor(charId);
  const rows = rowsFor(charId);
  const today = utcDay(now);
  return {
    companions: COMPANIONS.map((def) => viewFor(def, rows.get(def.id), facts.activeId, unlockMet(def, facts), today)),
    activeId: facts.activeId,
    caps: {
      bondTiers: BOND_THRESHOLDS,
      killDailyCap: BOND_KILL_DAILY_CAP,
      feedsPerDay: BOND_FEEDS_PER_DAY,
      feedsPerCompanion: BOND_FEEDS_PER_DAY,
      bonusPerTier: BOND_BONUS_PER_TIER,
      bonusMaxPct: BOND_BONUS_MAX_PCT,
    },
    today,
  };
}

/**
 * Active companions for a set of characters, in one query. Party and guild
 * lists use this so no roster does a lookup per member.
 */
export function activeCompanionsFor(charIds: string[]): Map<string, CompanionChipView> {
  const ids = [...new Set(charIds.filter(Boolean))];
  const out = new Map<string, CompanionChipView>();
  if (ids.length === 0) return out;
  const placeholders = ids.map(() => '?').join(', ');
  const rows = all<{
    char_id: string;
    companion_id: string;
    name: string;
    bond_points: number;
  }>(
    `SELECT c.id AS char_id, cc.companion_id, cc.name, cc.bond_points
       FROM characters c
       JOIN character_companions cc ON cc.char_id = c.id AND cc.companion_id = c.active_companion_id
      WHERE c.id IN (${placeholders})`,
    ...ids,
  );
  for (const row of rows) {
    const def = COMPANION_BY_ID.get(row.companion_id);
    if (!def) continue;
    const tier = bondTier(row.bond_points);
    out.set(row.char_id, {
      id: def.id,
      name: row.name,
      species: def.species,
      art: def.art,
      palette: def.palette,
      bond: row.bond_points,
      tier,
      tierName: BOND_TIER_NAMES[tier] ?? 'New',
      pose: poseUnlocked(tier) ? def.pose : null,
    });
  }
  return out;
}

/** Grant every title the bond has reached. Returns true when the list changed. */
function grantBondTitles(char: Character, def: CompanionDef, bond: number): boolean {
  let changed = false;
  for (const title of bondTitlesReached(def, bondTier(bond))) {
    if (grantTitle(char, title)) changed = true;
  }
  return changed;
}

export interface ClaimResult {
  roster: CompanionRosterView;
  already: boolean;
  message: string;
}

export function claimCompanion(charId: string, companionId: string): ClaimResult {
  const def = COMPANION_BY_ID.get(companionId);
  if (!def) throw new HttpError(404, 'No such companion.', 'companion_not_found');
  const existing = rowFor(charId, companionId);
  if (existing) {
    return {
      roster: companionRoster(charId),
      already: true,
      message: `${existing.name} already walks with you.`,
    };
  }
  const facts = factsFor(charId);
  if (!unlockMet(def, facts)) {
    const note = def.levelNote ? ` ${def.levelNote}` : '';
    throw new HttpError(403, `${def.name} is not ready to join you. ${def.condition}${note}`, 'companion_locked');
  }

  const now = Date.now();
  tx(() => {
    const result = run(
      `INSERT INTO character_companions
         (char_id, companion_id, name, bond_points, overflow_points, claimed_at, last_fed_day, feeds_today, last_kill_day, kills_today)
       VALUES (?, ?, ?, 0, 0, ?, NULL, 0, NULL, 0)
       ON CONFLICT (char_id, companion_id) DO NOTHING`,
      charId,
      companionId,
      def.name,
      now,
    );
    if (result.changes === 0) return;
    // The first companion walked beside you already; later ones wait for a switch.
    run(
      'UPDATE characters SET active_companion_id = ? WHERE id = ? AND active_companion_id IS NULL',
      companionId,
      charId,
    );
    audit(charId, 'companion.claimed', { companionId, name: def.name });
  });
  return {
    roster: companionRoster(charId),
    already: false,
    message: `${def.name} falls in beside you. Name it, feed it, and it will stay.`,
  };
}

export function activateCompanion(charId: string, companionId: string): CompanionRosterView {
  const def = COMPANION_BY_ID.get(companionId);
  if (!def) throw new HttpError(404, 'No such companion.', 'companion_not_found');
  if (!rowFor(charId, companionId)) {
    throw new HttpError(409, 'Claim that companion before you walk with it.', 'companion_not_claimed');
  }
  run('UPDATE characters SET active_companion_id = ? WHERE id = ?', companionId, charId);
  // The pointer is the only stored switch. Re-derive immediately so a health
  // cap or an attack bonus cannot leave a residue from the old companion.
  const char = loadCharacterOrThrow(charId);
  refreshDerived(char);
  saveCharacter(char);
  audit(charId, 'companion.active', { companionId });
  return companionRoster(charId);
}

const NAME_RE = /^[A-Za-z][A-Za-z' -]{0,23}$/;

/** The same sanitisation as a character name, with a 1-24 length. */
export function validateCompanionName(name: unknown): string {
  if (typeof name !== 'string') throw new HttpError(400, 'A name is required.', 'bad_companion_name');
  const trimmed = (typeof name === 'string' ? name.normalize('NFC') : name).trim().replace(/\s+/g, ' ');
  if (trimmed.length < COMPANION_NAME_MIN || trimmed.length > COMPANION_NAME_MAX || !NAME_RE.test(trimmed)) {
    throw new HttpError(
      400,
      `A companion name is 1-${COMPANION_NAME_MAX} letters and may contain spaces, hyphens or apostrophes.`,
      'bad_companion_name',
    );
  }
  if (isReservedName(trimmed)) {
    throw new HttpError(400, 'That name is reserved.', 'reserved_name');
  }
  return trimmed;
}

export interface RenameResult {
  roster: CompanionRosterView;
  name: string;
  message: string;
}

export function renameCompanion(charId: string, companionId: string, rawName: unknown): RenameResult {
  const def = COMPANION_BY_ID.get(companionId);
  if (!def) throw new HttpError(404, 'No such companion.', 'companion_not_found');
  const row = rowFor(charId, companionId);
  if (!row) throw new HttpError(409, 'Claim that companion before you name it.', 'companion_not_claimed');
  const name = validateCompanionName(rawName);
  run('UPDATE character_companions SET name = ? WHERE char_id = ? AND companion_id = ?', name, charId, companionId);
  audit(charId, 'companion.renamed', { companionId, from: row.name, to: name });
  return {
    roster: companionRoster(charId),
    name,
    message: `${row.name} answers to ${name} now.`,
  };
}

export interface FeedResult {
  roster: CompanionRosterView;
  fed: { name: string; itemName: string; value: number; favourite: boolean };
  message: string;
}

/**
 * Feed one real item. The item leaves the bag in the same transaction that adds
 * the bond; a refusal (not owned, not food, daily cap) writes nothing.
 */
export function feedCompanion(charId: string, companionId: string, inventoryId: string): FeedResult {
  const def = COMPANION_BY_ID.get(companionId);
  if (!def) throw new HttpError(404, 'No such companion.', 'companion_not_found');

  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const row = rowFor(charId, companionId);
    if (!row) throw new HttpError(409, 'Claim that companion before you feed it.', 'companion_not_claimed');
    if (bondTier(row.bond_points) >= BOND_MAX_TIER) {
      throw new HttpError(
        409,
        `${row.name} is already at the highest bond tier. Feeding adds nothing more, and nothing was eaten.`,
        'companion_bond_max',
      );
    }
    const today = utcDay();
    const feedsToday = row.last_fed_day === today ? row.feeds_today : 0;
    if (feedsToday >= BOND_FEEDS_PER_DAY) {
      throw new HttpError(
        429,
        `${row.name} has had enough today. ${BOND_FEEDS_PER_DAY} meals a day is the rule (UTC day).`,
        'companion_fed_enough',
      );
    }

    const itemRow = one<{
      id: string;
      item_json: string;
      template_id: string;
      qty: number;
      slot: string | null;
      listed: number;
      kept: number;
    }>(
      'SELECT id, item_json, template_id, qty, slot, listed, kept FROM inventory WHERE id = ? AND char_id = ?',
      inventoryId,
      charId,
    );
    if (!itemRow || itemRow.listed !== 0 || itemRow.slot !== null) {
      throw new HttpError(404, 'That item is not in your bag, ready to feed.', 'no_item');
    }
    if (itemRow.kept) {
      throw new HttpError(400, "You've marked this as kept. Unmark it first if you mean to use it.", 'kept');
    }
    if (isPassOnlyItem(itemRow.template_id)) {
      throw new HttpError(400, 'A season reward stays with the account that earned it.', 'not_sellable');
    }
    if (!isFeedableItem(def, itemRow.template_id)) {
      throw new HttpError(400, `${row.name} will not eat that.`, 'not_food');
    }
    let itemName = ITEM_BY_ID.get(itemRow.template_id)?.name ?? itemRow.template_id;
    try {
      itemName = parseItem(itemRow.item_json).name || itemName;
    } catch {
      /* keep the template name */
    }
    const favourite = def.favouriteFoods.includes(itemRow.template_id);
    const value = feedValue(def, itemRow.template_id);
    const bond = row.bond_points + value;

    if (!removeItem(charId, itemRow.id, 1, { kind: 'transfer', refType: 'companion_feed', refId: itemRow.template_id })) {
      throw new HttpError(409, 'That item moved before it could be fed.', 'no_item');
    }
    run(
      `UPDATE character_companions
          SET bond_points = ?, last_fed_day = ?, feeds_today = ?
        WHERE char_id = ? AND companion_id = ?`,
      bond,
      today,
      feedsToday + 1,
      charId,
      companionId,
    );
    grantBondTitles(char, def, bond);
    // A meal can cross a tier while this companion is active. Re-derive so the
    // new percentage is live on the sheet and in the next fight, not only on
    // the next state read.
    refreshDerived(char);
    saveCharacter(char);
    audit(charId, 'companion.fed', {
      companionId,
      templateId: itemRow.template_id,
      value,
      favourite,
      bond,
    });

    return {
      roster: companionRoster(charId),
      fed: { name: row.name, itemName, value, favourite },
      message:
        value === BOND_FEED_ORDINARY && favourite
          ? `${row.name} eats ${itemName}. It is a favourite, but a trader sells it, so it counts as an ordinary meal (+1).`
          : `${row.name} eats ${itemName}. Bond +${value}.`,
    };
  });
}

/**
 * One confirmed victory, called from the fight's own transaction. The active
 * companion gains one bond point; after thirty counted points in a UTC day the
 * rest are recorded as overflow and move nothing. At the top bond tier a kill
 * adds nothing and is not counted. No companion means a no-op.
 */
export function recordCompanionKill(char: Character, now = Date.now()): void {
  const active = one<{ active_companion_id: string | null }>(
    'SELECT active_companion_id FROM characters WHERE id = ?',
    char.id,
  );
  const companionId = active?.active_companion_id;
  if (!companionId) return;
  const def = COMPANION_BY_ID.get(companionId);
  if (!def) return;
  const row = rowFor(char.id, companionId);
  if (!row) return;
  if (bondTier(row.bond_points) >= BOND_MAX_TIER) return;

  const today = utcDay(now);
  const countedToday = row.last_kill_day === today ? row.kills_today : 0;
  if (countedToday >= BOND_KILL_DAILY_CAP) {
    run(
      'UPDATE character_companions SET last_kill_day = ?, overflow_points = overflow_points + ? WHERE char_id = ? AND companion_id = ?',
      today,
      BOND_KILL_POINTS,
      char.id,
      companionId,
    );
    return;
  }
  const bond = row.bond_points + BOND_KILL_POINTS;
  run(
    `UPDATE character_companions
        SET bond_points = ?, last_kill_day = ?, kills_today = ?
      WHERE char_id = ? AND companion_id = ?`,
    bond,
    today,
    countedToday + 1,
    char.id,
    companionId,
  );
  // The caller saves the character after the fight, so a title granted here is
  // written by that save. Nothing is saved twice.
  grantBondTitles(char, def, bond);
}
