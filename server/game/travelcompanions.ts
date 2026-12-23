/**
 * Travel companions: earned, per-character travel discounts.
 *
 * The only numeric effect is a cut to travel stamina, applied after Wayfarer
 * in one shared quote used by travel and every exit or portal preview. Nothing
 * here touches combat stats, experience, gold, loot, tolls or encounters.
 * Ownership lives in character_travel_companions, one row per character and
 * companion, with at most one active row enforced by a partial unique index.
 * Cosmetic mounts live in their own account tables and are never read here.
 */
import { all, audit, one, run, tx } from '../db.ts';
import { HttpError } from '../http.ts';
import {
  TRAVEL_COMPANION_BY_ID,
  TRAVEL_COMPANIONS,
  TRAVEL_STAMINA_RULE,
  type TravelCompanionDef,
} from '../content/travelcompanions.ts';
import { WORLD_BY_ID } from '../content/worlds.ts';
import { hasAccess } from './achievements.ts';
import { activeRunForChar, dungeonLockMessage } from './dungeons.ts';
import { travelStaminaCost } from './stamina.ts';

export interface TravelCompanionView {
  id: string;
  name: string;
  species: string;
  worldId: string;
  worldName: string;
  description: string;
  staminaDiscountPct: number;
  glyph: string;
  condition: string;
  conditionMet: boolean;
  owned: boolean;
  active: boolean;
}

export interface TravelCompanionsView {
  activeId: string | null;
  active: TravelCompanionView | null;
  roster: TravelCompanionView[];
  rule: string;
}

export interface TravelCompanionChip {
  id: string;
  name: string;
  species: string;
  staminaDiscountPct: number;
}

export interface TravelStaminaQuote {
  baseCost: number;
  wayfarer: boolean;
  afterWayfarer: number;
  companionId: string | null;
  companionName: string | null;
  discountPct: number;
  discount: number;
  staminaCost: number;
}

/**
 * The companion step alone: cut the quoted cost by the printed percentage and
 * round the result down, never below 1. Integer arithmetic keeps it exact.
 */
export function companionStaminaCost(quotedCost: number, discountPct: number): number {
  const cost = Math.max(0, Math.floor(quotedCost));
  const pct = Math.min(95, Math.max(0, Math.floor(discountPct)));
  if (pct === 0) return Math.max(1, cost);
  return Math.max(1, Math.floor((cost * (100 - pct)) / 100));
}

function activeIdFor(charId: string): string | null {
  const row = one<{ companion_id: string }>(
    'SELECT companion_id FROM character_travel_companions WHERE char_id = ? AND active = 1',
    charId,
  );
  return row && TRAVEL_COMPANION_BY_ID.has(row.companion_id) ? row.companion_id : null;
}

function ownedIdsFor(charId: string): Set<string> {
  return new Set(
    all<{ companion_id: string }>(
      'SELECT companion_id FROM character_travel_companions WHERE char_id = ?',
      charId,
    ).map((row) => row.companion_id),
  );
}

function conditionMetFor(charId: string, def: TravelCompanionDef): boolean {
  if (def.unlock.kind === 'quest') {
    return Boolean(
      one<{ ok: number }>(
        `SELECT 1 AS ok FROM quests
          WHERE char_id = ? AND quest_id = ? AND (status = 'claimed' OR claimed_journey IS NOT NULL)`,
        charId,
        def.unlock.questId,
      ),
    );
  }
  return Boolean(
    one<{ ok: number }>(
      'SELECT 1 AS ok FROM encounter_ledger WHERE char_id = ? AND enemy_id = ? AND felled > 0',
      charId,
      def.unlock.bossId,
    ),
  );
}

function viewFor(
  def: TravelCompanionDef,
  owned: boolean,
  conditionMet: boolean,
  activeId: string | null,
): TravelCompanionView {
  return {
    id: def.id,
    name: def.name,
    species: def.species,
    worldId: def.worldId,
    worldName: WORLD_BY_ID.get(def.worldId)?.name ?? def.worldId,
    description: def.description,
    staminaDiscountPct: def.staminaDiscountPct,
    glyph: def.glyph,
    condition: def.condition,
    conditionMet,
    owned,
    active: owned && activeId === def.id,
  };
}

export function travelCompanionsFor(charId: string): TravelCompanionsView {
  const owned = ownedIdsFor(charId);
  const activeId = activeIdFor(charId);
  const roster = TRAVEL_COMPANIONS.map((def) =>
    viewFor(def, owned.has(def.id), owned.has(def.id) || conditionMetFor(charId, def), activeId),
  );
  return {
    activeId,
    active: roster.find((entry) => entry.active) ?? null,
    roster,
    rule: TRAVEL_STAMINA_RULE,
  };
}

/** The public label other players may see on the profile. */
export function activeTravelCompanionFor(charId: string): TravelCompanionChip | null {
  const id = activeIdFor(charId);
  if (!id) return null;
  const def = TRAVEL_COMPANION_BY_ID.get(id);
  if (!def) return null;
  return { id: def.id, name: def.name, species: def.species, staminaDiscountPct: def.staminaDiscountPct };
}

/**
 * One shared quote for every travel preview and the actual charge:
 * base danger cost -> Wayfarer half (rounded down, minimum 1) -> companion cut
 * (rounded down, minimum 1). Tolls are never part of this number.
 */
export function travelStaminaQuote(charId: string, danger: number): TravelStaminaQuote {
  const baseCost = travelStaminaCost(danger);
  const wayfarer = hasAccess(charId, 'wayfarer');
  const afterWayfarer = wayfarer ? Math.max(1, Math.floor(baseCost / 2)) : baseCost;
  const companionId = activeIdFor(charId);
  const def = companionId ? TRAVEL_COMPANION_BY_ID.get(companionId) : undefined;
  const discountPct = def?.staminaDiscountPct ?? 0;
  const staminaCost = companionStaminaCost(afterWayfarer, discountPct);
  return {
    baseCost,
    wayfarer,
    afterWayfarer,
    companionId: def?.id ?? null,
    companionName: def?.name ?? null,
    discountPct,
    discount: afterWayfarer - staminaCost,
    staminaCost,
  };
}

function lockedMessage(def: TravelCompanionDef): string {
  return `${def.name} is not earned yet: ${def.condition}`;
}

export interface TravelCompanionActionResult {
  view: TravelCompanionsView;
  already: boolean;
  message: string;
}

/** Unlock an earned companion for this character only. Free, no purchase. */
export function unlockTravelCompanion(charId: string, companionId: string): TravelCompanionActionResult {
  const def = TRAVEL_COMPANION_BY_ID.get(companionId);
  if (!def) throw new HttpError(404, 'No such travel companion.', 'travel_companion_not_found');
  return tx(() => {
    const existing = one<{ companion_id: string }>(
      'SELECT companion_id FROM character_travel_companions WHERE char_id = ? AND companion_id = ?',
      charId,
      def.id,
    );
    if (existing) {
      return {
        view: travelCompanionsFor(charId),
        already: true,
        message: `${def.name} already travels with you.`,
      };
    }
    if (!conditionMetFor(charId, def)) {
      throw new HttpError(400, lockedMessage(def), 'travel_companion_locked');
    }
    run(
      `INSERT INTO character_travel_companions (char_id, companion_id, unlocked_at, active)
       VALUES (?, ?, ?, 0)`,
      charId,
      def.id,
      Date.now(),
    );
    audit(charId, 'travel_companion.unlock', { companionId: def.id });
    return {
      view: travelCompanionsFor(charId),
      already: false,
      message: `${def.name} is now your travel companion.`,
    };
  });
}

/**
 * Switch the active travel companion: free, instant and allowed anywhere travel
 * is allowed. Refused mid-fight and during a persisted dungeon run with the
 * same honest errors travel uses. Never touches a cosmetic mount slot.
 */
export function activateTravelCompanion(charId: string, companionId: string): TravelCompanionActionResult {
  const def = TRAVEL_COMPANION_BY_ID.get(companionId);
  if (!def) throw new HttpError(404, 'No such travel companion.', 'travel_companion_not_found');
  return tx(() => {
    const activeRun = activeRunForChar(charId);
    if (activeRun) throw new HttpError(409, dungeonLockMessage(activeRun.id), 'dungeon_locked');
    const inFight = one<{ id: string }>('SELECT id FROM encounters WHERE char_id = ?', charId);
    if (inFight) throw new HttpError(409, 'Finish the fight before travelling.', 'in_encounter');
    const owned = one<{ active: number }>(
      'SELECT active FROM character_travel_companions WHERE char_id = ? AND companion_id = ?',
      charId,
      def.id,
    );
    if (!owned) throw new HttpError(400, lockedMessage(def), 'travel_companion_locked');
    if (owned.active === 1) {
      return {
        view: travelCompanionsFor(charId),
        already: true,
        message: `${def.name} already travels with you.`,
      };
    }
    run(
      'UPDATE character_travel_companions SET active = 0 WHERE char_id = ? AND active = 1',
      charId,
    );
    const changed = run(
      'UPDATE character_travel_companions SET active = 1 WHERE char_id = ? AND companion_id = ?',
      charId,
      def.id,
    );
    if (changed.changes !== 1) {
      throw new HttpError(409, 'That travel companion changed before it could be chosen.', 'travel_companion_changed');
    }
    audit(charId, 'travel_companion.activate', { companionId: def.id });
    return {
      view: travelCompanionsFor(charId),
      already: false,
      message: `${def.name} travels with you.`,
    };
  });
}
