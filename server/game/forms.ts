/**
 * Transformation forms: exclusive statuses and earned unlock requirements.
 *
 * Forms are statuses tagged in content, not a separate combat engine. The
 * exclusivity helper keeps combat, raids and arena on the same rule, and the
 * requirement helpers read the existing quest, encounter ledger and inventory
 * rows so no new save state is needed.
 */
import { one } from '../db.ts';
import type { AbilityDef, StatusDef } from '../core.ts';
import { FORM_STATUS_IDS } from '../content/abilities.ts';
import { BOSS_BY_ID } from '../content/enemies.ts';
import { ITEM_BY_ID } from '../content/items.ts';
import { QUEST_BY_ID } from '../content/quests.ts';
import { countMaterials, countUnkeptMaterials, consumeUnkeptItems } from './character.ts';

export interface FormRequirementView {
  questId: string;
  questName: string;
  questMet: boolean;
  bossId: string;
  bossName: string;
  bossMet: boolean;
  itemId: string;
  itemName: string;
  itemQty: number;
  itemHave: number;
  itemUnkept: number;
  itemMet: boolean;
  missing: string[];
  ready: boolean;
}

export interface ActiveFormView {
  id: string;
  name: string;
  icon: string;
  remaining: number;
  effect: string;
}

interface FormStatusLike {
  id: string;
  name: string;
  rounds: number;
  stacks: number;
}

function verb(who: string, second: string, third: string): string {
  return who === 'You' ? second : third;
}

/**
 * Enforces one active form per holder. Removing another form writes a plain
 * log line; renewing the same form keeps its strength and does not stack.
 * Returns 'none' for an ordinary status, 'new' for a form the caller must push,
 * and 'renewed' when the existing form was already refreshed in place.
 */
export function takeForm<T extends FormStatusLike>(
  statuses: T[],
  incoming: Pick<StatusDef, 'id' | 'name' | 'rounds'>,
  who: string,
  log: (text: string) => void,
): 'none' | 'new' | 'renewed' {
  if (!FORM_STATUS_IDS.has(incoming.id)) return 'none';
  for (let i = statuses.length - 1; i >= 0; i--) {
    const current = statuses[i]!;
    if (FORM_STATUS_IDS.has(current.id) && current.id !== incoming.id) {
      statuses.splice(i, 1);
      log(`${who} ${verb(who, 'shed', 'sheds')} ${current.name} as ${incoming.name} takes hold.`);
    }
  }
  const existing = statuses.find((status) => status.id === incoming.id);
  if (existing) {
    existing.rounds = Math.max(existing.rounds, incoming.rounds);
    existing.stacks = 1;
    log(`${who} ${verb(who, 'refresh', 'refreshes')} ${incoming.name} — a form does not stack.`);
    return 'renewed';
  }
  return 'new';
}

function questMet(charId: string, questId: string): boolean {
  return Boolean(
    one(
      "SELECT 1 AS ok FROM quests WHERE char_id = ? AND quest_id = ? AND (status = 'claimed' OR claimed_journey IS NOT NULL)",
      charId,
      questId,
    ),
  );
}

function bossMet(charId: string, bossId: string): boolean {
  return Boolean(
    one('SELECT 1 AS ok FROM encounter_ledger WHERE char_id = ? AND enemy_id = ? AND felled > 0', charId, bossId),
  );
}

/**
 * The exact requirement as the player currently stands. Empty `missing` means
 * the form can be unlocked. `itemMet` requires unkept units because the unlock
 * consumes them.
 */
export function formRequirementFor(charId: string, def: AbilityDef): FormRequirementView | null {
  if (!def.form) return null;
  const quest = QUEST_BY_ID.get(def.form.questId);
  const boss = BOSS_BY_ID.get(def.form.bossId);
  const item = ITEM_BY_ID.get(def.form.itemId);
  const questName = quest?.name ?? def.form.questId;
  const bossName = boss?.name ?? def.form.bossId;
  const itemName = item?.name ?? def.form.itemId;
  const questDone = questMet(charId, def.form.questId);
  const bossDone = bossMet(charId, def.form.bossId);
  const itemHave = countMaterials(charId, def.form.itemId);
  const itemUnkept = countUnkeptMaterials(charId, def.form.itemId);
  const itemDone = itemUnkept >= def.form.itemQty;
  const missing: string[] = [];
  if (!questDone) missing.push(`Claim "${questName}"`);
  if (!bossDone) missing.push(`Defeat ${bossName}`);
  if (!itemDone) {
    if (itemHave >= def.form.itemQty) {
      missing.push(`Have ${def.form.itemQty} × ${itemName} unmarked (some are marked kept)`);
    } else {
      missing.push(`Bring ${def.form.itemQty} × ${itemName} (you have ${itemUnkept} unmarked)`);
    }
  }
  return {
    questId: def.form.questId,
    questName,
    questMet: questDone,
    bossId: def.form.bossId,
    bossName,
    bossMet: bossDone,
    itemId: def.form.itemId,
    itemName,
    itemQty: def.form.itemQty,
    itemHave,
    itemUnkept,
    itemMet: itemDone,
    missing,
    ready: missing.length === 0,
  };
}

/** Consume the form's resource exactly once inside the caller's transaction. */
export function consumeFormResource(charId: string, def: AbilityDef): boolean {
  if (!def.form) return false;
  return consumeUnkeptItems(charId, def.form.itemId, def.form.itemQty, {
    kind: 'transfer',
    refType: 'form_unlock',
    refId: def.id,
  });
}

/** The exact stat effect a form status applies in `statusMods`. */
export function formEffectFor(status: { id: string; power?: number }): string {
  const pct = Math.round((status.power ?? 0) * 100);
  if (status.id === 'surge') return `+${pct}% attack`;
  if (status.id === 'bloodlust') return `+${pct}% attack`;
  if (status.id === 'ascension') return `+${pct}% attack and +${pct}% defence`;
  return '';
}

/** The active form on a character, or null. Only one can be active. */
export function activeFormFromStatuses(
  statuses: Array<{ id: string; name: string; power?: number; remaining?: number }>,
  icons: Map<string, string>,
): ActiveFormView | null {
  const status = statuses.find((entry) => FORM_STATUS_IDS.has(entry.id));
  if (!status) return null;
  return {
    id: status.id,
    name: status.name,
    icon: icons.get(status.id) ?? 'aura',
    remaining: Math.max(0, Number(status.remaining ?? 0)),
    effect: formEffectFor(status),
  };
}
