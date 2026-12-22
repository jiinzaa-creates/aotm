/** Quest acceptance, objective progress, turn-in and rewards. */
import { all, one, run } from '../db.ts';
import { QUEST_BY_ID, QUESTS } from '../content/quests.ts';
import { LOCATION_BY_ID, NPC_BY_ID, WORLD_BY_ID } from '../content/worlds.ts';
import { ITEM_BY_ID, RECIPES } from '../content/items.ts';
import { FACTION_BY_ID, rankForReputation } from '../content/factions.ts';
import { ABILITY_BY_ID } from '../content/abilities.ts';
import type { Character, QuestDef, QuestObjective } from '../core.ts';
import { HttpError } from '../http.ts';
import {
  addItem,
  consumeUnkeptItems,
  countMaterials,
  countUnkeptMaterials,
  grantGold,
  loadCharacterOrThrow,
  safeJson,
  saveCharacter,
  teachAbility,
} from './character.ts';
import { worldIsOpen } from './cadence.ts';
import { learnedRecipeIds, recipeLock } from './professions.ts';
import { eventModifiers } from './events.ts';
import { generateItem } from './loot.ts';
import { grantXp } from './progression.ts';
import { syncFactionRankTitle } from './factionranks.ts';
import { track } from './telemetry.ts';
import { tx } from '../db.ts';
import { awardFor } from './achievements.ts';

interface QuestRow {
  id: string;
  char_id: string;
  quest_id: string;
  status: string;
  progress_json: string;
  accepted_at: number;
  completed_at: number | null;
  /** The prestige journey this acceptance belongs to. 0 is the first life. */
  journey: number;
  /** The journey the quest was last turned in, or null before the first claim. */
  claimed_journey: number | null;
}

/** A quest met in any journey still satisfies a prerequisite or a dialogue. */
function metEver(row: QuestRow | undefined): boolean {
  return Boolean(row && (['claimed', 'complete'].includes(row.status) || row.claimed_journey !== null));
}

export interface QuestProgressEntry {
  questName: string;
  done: number;
  total: number;
}

export interface QuestObjectiveView {
  id: string;
  text: string;
  done: number;
  count: number;
  type: QuestObjective['type'];
  target: string;
  npcName?: string;
  locationName?: string;
  itemName?: string;
  have?: number;
  canDeliver?: boolean;
  hint?: string;
}

export interface QuestView {
  id: string;
  name: string;
  status: 'active' | 'complete' | 'claimed';
  giverName: string;
  world: string;
  text: string;
  completion: string;
  objectives: QuestObjectiveView[];
  rewards: QuestDef['rewards'];
  repeatable: boolean;
}

export interface QuestOffer {
  id: string;
  name: string;
  minLevel: number;
  giverName: string;
  text: string;
  objectives: QuestDef['objectives'];
  rewards: QuestDef['rewards'];
  repeatable: boolean;
  locked?: string;
}

function questRow(charId: string, questId: string): QuestRow | undefined {
  return one<QuestRow>('SELECT * FROM quests WHERE char_id = ? AND quest_id = ?', charId, questId);
}

export function questsFor(charId: string): QuestRow[] {
  return all<QuestRow>('SELECT * FROM quests WHERE char_id = ? ORDER BY accepted_at ASC', charId);
}

function objectiveView(
  char: Character,
  learned: Set<string>,
  objective: QuestObjective,
  doneRaw: number,
): QuestObjectiveView {
  const done = Math.min(Math.max(0, doneRaw), objective.count);
  const view: QuestObjectiveView = {
    id: objective.id,
    text: objective.text,
    done,
    count: objective.count,
    type: objective.type,
    target: objective.target,
  };
  if (done >= objective.count) return view;

  if (objective.type === 'craft') {
    const recipe = RECIPES.find((entry) => entry.output === objective.target);
    if (!recipe) {
      view.hint = 'No recipe makes this item.';
    } else {
      const lock = recipeLock(char, learned, recipe);
      if (lock) view.hint = lock;
      else if (char.level < recipe.minLevel) view.hint = `Requires level ${recipe.minLevel}.`;
    }
  } else if (objective.type === 'talk') {
    const npc = NPC_BY_ID.get(objective.target);
    const loc = npc ? LOCATION_BY_ID.get(npc.locationId) : undefined;
    const world = loc ? WORLD_BY_ID.get(loc.worldId) : undefined;
    if (npc && loc && world && !worldIsOpen(world.id)) {
      view.hint = `${npc.name} is in ${world.name}, which is closed.`;
    }
  } else if (objective.type === 'deliver') {
    const item = ITEM_BY_ID.get(objective.target);
    const npc = objective.npc ? NPC_BY_ID.get(objective.npc) : undefined;
    const loc = npc ? LOCATION_BY_ID.get(npc.locationId) : undefined;
    const world = loc ? WORLD_BY_ID.get(loc.worldId) : undefined;
    const itemName = item?.name ?? objective.target;
    const npcName = npc?.name ?? objective.npc ?? 'the quest giver';
    view.itemName = itemName;
    view.npcName = npcName;
    view.locationName = loc?.name ?? 'the quest location';
    const have = countUnkeptMaterials(char.id, objective.target);
    const total = countMaterials(char.id, objective.target);
    view.have = have;
    if (world && loc && !worldIsOpen(world.id)) {
      view.hint = `${npcName} is in ${world.name}, which is closed.`;
    } else if (loc && char.locationId !== loc.id) {
      view.hint = `Stand with ${npcName} in ${view.locationName} to hand these over.`;
    } else if (have < objective.count) {
      view.hint =
        total >= objective.count
          ? `You have ${have} of ${objective.count} ${itemName} unkept. Unmark the kept ones first.`
          : `You have ${have} of ${objective.count} ${itemName}.`;
    }
    view.canDeliver = !view.hint && have >= objective.count;
  }
  return view;
}

export function activeQuestViews(charId: string): QuestView[] {
  // A claimed quest is finished: the panel counts it under completed, so it must
  // not sit in the in-progress list labelled active.
  const rows = questsFor(charId).filter((row) => row.status !== 'claimed');
  const char = loadCharacterOrThrow(charId);
  const learned = learnedRecipeIds(charId);
  const out: QuestView[] = [];
  for (const row of rows) {
    const def = QUEST_BY_ID.get(row.quest_id);
    if (!def) continue;
    const progress = safeJson<Record<string, number>>(row.progress_json, {});
    out.push({
      id: def.id,
      name: def.name,
      status: row.status as QuestView['status'],
      giverName: def.giverName,
      world: def.world,
      text: def.text,
      completion: def.completion,
      repeatable: def.repeatable,
      rewards: def.rewards,
      objectives: def.objectives.map((o) => objectiveView(char, learned, o, progress[o.id] ?? 0)),
    });
  }
  return out;
}

export function completedQuestViews(charId: string): QuestView[] {
  // Newest turn-in first, the same reading order the mail, notices and guild
  // log use; the quest id breaks a same-millisecond tie so the list holds still.
  const rows = questsFor(charId)
    .filter((row) => row.status === 'claimed')
    .sort(
      (a, b) =>
        (b.completed_at ?? b.accepted_at) - (a.completed_at ?? a.accepted_at) ||
        a.quest_id.localeCompare(b.quest_id),
    );
  const out: QuestView[] = [];
  for (const row of rows) {
    const def = QUEST_BY_ID.get(row.quest_id);
    if (!def) continue;
    out.push({
      id: def.id,
      name: def.name,
      status: 'claimed',
      giverName: def.giverName,
      world: def.world,
      text: def.text,
      completion: def.completion,
      repeatable: def.repeatable,
      rewards: def.rewards,
      objectives: def.objectives.map((o) => ({
        id: o.id,
        text: o.text,
        done: o.count,
        count: o.count,
        type: o.type,
        target: o.target,
      })),
    });
  }
  return out;
}

export function availableQuests(char: Character): QuestOffer[] {
  const out: QuestOffer[] = [];
  for (const def of QUESTS) {
    const npc = NPC_BY_ID.get(def.giver);
    if (!npc || npc.locationId !== char.locationId) continue;
    const existing = questRow(char.id, def.id);
    // A quest turned in on an earlier journey may be taken once more in this
    // one. A repeatable quest keeps its old rule. Nothing is offered twice in
    // the same journey.
    const again =
      existing &&
      !def.repeatable &&
      existing.status === 'claimed' && // A claimed row with no journey stamp predates the columns: journey 0.
      (existing.claimed_journey ?? 0) < char.prestige;
    if (existing && !again && !(def.repeatable && existing.status === 'claimed')) continue;
    const missingPrereq = def.prereq.find((p) => !metEver(questRow(char.id, p)));
    let locked: string | undefined;
    if (char.level < def.minLevel) locked = `Requires level ${def.minLevel}`;
    else if (missingPrereq) locked = `Requires: ${QUEST_BY_ID.get(missingPrereq)?.name ?? missingPrereq}`;
    out.push({
      id: def.id,
      name: def.name,
      minLevel: def.minLevel,
      giverName: def.giverName,
      // A locked offer names the work, not the story beats behind the lock.
      text: locked ? '' : def.text,
      objectives: locked ? [] : def.objectives,
      rewards: def.rewards,
      repeatable: def.repeatable,
      locked,
    });
  }
  return out;
}

export function acceptQuest(char: Character, questId: string): QuestView {
  const def = QUEST_BY_ID.get(questId);
  if (!def) throw new HttpError(404, 'Unknown quest.', 'no_quest');
  const npc = NPC_BY_ID.get(def.giver);
  if (!npc || npc.locationId !== char.locationId) {
    throw new HttpError(400, `You must speak to ${def.giverName} to take this quest.`, 'wrong_location');
  }
  if (char.level < def.minLevel) throw new HttpError(400, `Requires level ${def.minLevel}.`, 'low_level');
  for (const prereq of def.prereq) {
    if (!metEver(questRow(char.id, prereq))) {
      throw new HttpError(400, `You must finish ${QUEST_BY_ID.get(prereq)?.name ?? prereq} first.`, 'prereq');
    }
  }
  const existing = questRow(char.id, questId);
  if (existing && existing.status !== 'claimed') throw new HttpError(409, 'Quest already taken.', 'quest_taken');
  if (existing && (existing.claimed_journey ?? 0) >= char.prestige) {
    throw new HttpError(409, 'You already turned this quest in on this journey.', 'claimed');
  }

  try {
    tx(() => {
      if (existing) {
        const updated = run(
          'UPDATE quests SET status = ?, progress_json = ?, accepted_at = ?, completed_at = NULL, journey = ? WHERE id = ? AND status = ?',
          'active',
          '{}',
          Date.now(),
          char.prestige,
          existing.id,
          'claimed',
        );
        if (updated.changes !== 1) throw new HttpError(409, 'Quest already taken.', 'quest_taken');
      } else {
        run(
          'INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at, journey, claimed_journey) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL)',
          `${char.id}:${questId}`,
          char.id,
          questId,
          'active',
          '{}',
          Date.now(),
          char.prestige,
        );
      }
    });
  } catch (err) {
    const message = String((err as Error).message);
    if (/UNIQUE constraint failed/.test(message) || /quest already taken/i.test(message)) {
      throw new HttpError(409, 'Quest already taken.', 'quest_taken');
    }
    throw err;
  }

  const progress = questRow(char.id, questId)!;
  const progressJson = safeJson<Record<string, number>>(progress.progress_json, {});
  const learned = learnedRecipeIds(char.id);
  return {
    id: def.id,
    name: def.name,
    status: 'active',
    giverName: def.giverName,
    world: def.world,
    text: def.text,
    completion: def.completion,
    repeatable: def.repeatable,
    rewards: def.rewards,
    objectives: def.objectives.map((o) => objectiveView(char, learned, o, progressJson[o.id] ?? 0)),
  };
}

export type ProgressObjectiveType = Exclude<QuestObjective['type'], 'deliver'>;

export function progressQuestObjectives(
  charId: string,
  type: ProgressObjectiveType,
  target: string,
  count: number,
): QuestProgressEntry[] {
  const updates: QuestProgressEntry[] = [];
  const rows = all<QuestRow>('SELECT * FROM quests WHERE char_id = ? AND status = ?', charId, 'active');
  for (const row of rows) {
    const def = QUEST_BY_ID.get(row.quest_id);
    if (!def) continue;
    const progress = safeJson<Record<string, number>>(row.progress_json, {});
    let changed = false;
    for (const objective of def.objectives) {
      if (objective.type !== type || objective.target !== target) continue;
      const current = progress[objective.id] ?? 0;
      if (current >= objective.count) continue;
      progress[objective.id] = Math.min(objective.count, current + count);
      changed = true;
    }
    if (!changed) continue;
    const complete = def.objectives.every((o) => (progress[o.id] ?? 0) >= o.count);
    run(
      'UPDATE quests SET progress_json = ?, status = ?, completed_at = ? WHERE id = ?',
      JSON.stringify(progress),
      complete ? 'complete' : 'active',
      complete ? Date.now() : null,
      row.id,
    );
    updates.push({
      questName: def.name,
      done: complete ? 1 : Object.values(progress).reduce((s, v) => s + v, 0),
      total: complete ? 1 : def.objectives.reduce((s, o) => s + o.count, 0),
    });
  }
  return updates;
}

export interface DeliverResult {
  message: string;
  questName: string;
  itemName: string;
  qty: number;
  npcName: string;
  complete: boolean;
}

/**
 * Hand the exact items named by a deliver objective to its NPC. The bag is
 * checked and the items are consumed inside one transaction, so a short or
 * racing bag leaves the quest and inventory unchanged.
 */
export function deliverQuestItems(char: Character, questId: string, objectiveId: string): DeliverResult {
  return tx(() => {
    const def = QUEST_BY_ID.get(questId);
    if (!def) throw new HttpError(404, 'Unknown quest.', 'no_quest');
    const objective = def.objectives.find((o) => o.id === objectiveId && o.type === 'deliver');
    if (!objective) throw new HttpError(404, 'That is not a hand-in objective.', 'no_deliver');
    const npc = objective.npc ? NPC_BY_ID.get(objective.npc) : undefined;
    const item = ITEM_BY_ID.get(objective.target);
    if (!npc || !item) throw new HttpError(400, 'That hand-in is broken.', 'bad_quest');

    const current = loadCharacterOrThrow(char.id);
    if (current.locationId !== npc.locationId) {
      throw new HttpError(400, `You must stand with ${npc.name} to hand these over.`, 'wrong_location');
    }
    const row = questRow(current.id, questId);
    if (!row) throw new HttpError(400, 'You have not taken that quest.', 'no_quest');
    if (row.status === 'claimed') throw new HttpError(400, 'Already claimed.', 'claimed');
    const progress = safeJson<Record<string, number>>(row.progress_json, {});
    if ((progress[objective.id] ?? 0) >= objective.count) {
      throw new HttpError(409, 'That hand-in is already complete.', 'already_delivered');
    }
    if (row.status !== 'active') {
      throw new HttpError(400, 'That quest is not waiting for a hand-in.', 'bad_status');
    }

    const owned = countMaterials(current.id, objective.target);
    const usable = countUnkeptMaterials(current.id, objective.target);
    if (usable < objective.count) {
      if (owned >= objective.count) {
        throw new HttpError(
          400,
          `You have ${usable} of ${objective.count} × ${item.name} unkept. Unmark the kept ones first if you mean to hand them over.`,
          'kept',
        );
      }
      throw new HttpError(
        400,
        `You need ${objective.count} × ${item.name}; you have ${owned}.`,
        'no_items',
      );
    }

    const consumed = consumeUnkeptItems(current.id, objective.target, objective.count, {
      kind: 'quest',
      refType: 'quest_deliver',
      refId: `${def.id}:${objective.id}`,
    });
    if (!consumed) throw new HttpError(409, 'Those items moved before they could be handed over.', 'item_moved');

    progress[objective.id] = objective.count;
    const complete = def.objectives.every((o) => (progress[o.id] ?? 0) >= o.count);
    const updated = run(
      'UPDATE quests SET progress_json = ?, status = ?, completed_at = ? WHERE id = ? AND status = ?',
      JSON.stringify(progress),
      complete ? 'complete' : 'active',
      complete ? Date.now() : null,
      row.id,
      'active',
    );
    if (updated.changes !== 1) {
      throw new HttpError(409, 'That quest changed before the hand-in.', 'quest_changed');
    }
    return {
      message: `You hand over ${objective.count} × ${item.name} to ${npc.name}.`,
      questName: def.name,
      itemName: item.name,
      qty: objective.count,
      npcName: npc.name,
      complete,
    };
  });
}

export interface ClaimResult {
  xp: number;
  gold: number;
  items: string[];
  ability?: string;
  title?: string;
  reputation: number;
  factionRank?: number;
  levelUps?: number;
  level?: number;
}

/** One line naming every reward a turn-in paid, so nothing lands silently. */
export function claimMessage(result: ClaimResult): string {
  const parts = [`+${result.xp} XP`, `+${result.gold} gold`];
  for (const item of result.items) parts.push(`item: ${item}`);
  if (result.ability) parts.push(`learned ${result.ability}`);
  if (result.title) parts.push(`title: ${result.title}`);
  if (result.reputation) parts.push(`+${result.reputation} reputation`);
  if (result.levelUps && result.level) parts.push(`reached level ${result.level}`);
  return `Quest complete. ${parts.join(', ')}.`;
}

export function abandonQuest(char: Character, questId: string): { name: string; wasComplete: boolean } {
  const def = QUEST_BY_ID.get(questId);
  if (!def) throw new HttpError(404, 'Unknown quest.', 'no_quest');
  const row = questRow(char.id, questId);
  if (!row) throw new HttpError(400, 'You have not taken that quest.', 'no_quest');
  if (row.status === 'claimed') throw new HttpError(409, 'That quest is already turned in.', 'already_claimed');
  if (row.status !== 'active' && row.status !== 'complete') {
    throw new HttpError(400, 'That quest cannot be set down.', 'not_abandonable');
  }
  const wasComplete = row.status === 'complete';
  // A quest never claimed leaves no trace: deleting the row makes every reader
  // (availableQuests, acceptQuest, progressQuestObjectives, questCounts) treat it
  // as never taken. A quest claimed in an earlier journey keeps that claim's
  // high-water mark, so prerequisites and re-run gating survive.
  tx(() => {
    if (row.claimed_journey === null) {
      run('DELETE FROM quests WHERE id = ?', row.id);
    } else {
      run('UPDATE quests SET status = ?, progress_json = ? WHERE id = ?', 'claimed', '{}', row.id);
    }
  });
  return { name: def.name, wasComplete };
}

export function claimQuest(char: Character, questId: string): ClaimResult {
  const def = QUEST_BY_ID.get(questId);
  if (!def) throw new HttpError(404, 'Unknown quest.', 'no_quest');
  const existing = questRow(char.id, questId);
  if (!existing) throw new HttpError(400, 'You have not taken that quest.', 'no_quest');
  if (existing.status === 'claimed') throw new HttpError(400, 'Already claimed.', 'claimed');

  const existingProgress = safeJson<Record<string, number>>(existing.progress_json, {});
  const missingObjectives = def.objectives.filter(
    (objective) => (existingProgress[objective.id] ?? 0) < objective.count,
  );
  if (existing.status !== 'complete' || missingObjectives.length > 0) {
    const detail =
      missingObjectives.length > 0
        ? `: ${missingObjectives.map((objective) => objective.text).join(', ')}`
        : '';
    throw new HttpError(400, `Objectives are not complete yet${detail}.`, 'incomplete');
  }

  const result: ClaimResult = { xp: 0, gold: 0, items: [], reputation: 0 };
  // A later journey pays the full experience and half the gold. The item reward
  // is never paid again, so re-running the story cannot farm gear. A repeatable
  // quest keeps its own rules.
  const laterJourney = existing.journey > 0 && !def.repeatable;
  const receipt = { kind: 'quest' as const, refType: 'quest', refId: def.id };

  tx(() => {
    // Re-read the row inside the transaction: a stale screen or a racing claim
    // must not grant rewards for a quest that is no longer waiting to be turned in.
    const row = questRow(char.id, questId);
    if (!row || row.status !== 'complete') throw new HttpError(409, 'Already claimed.', 'claimed');
    const progress = safeJson<Record<string, number>>(row.progress_json, {});
    const stillMissing = def.objectives.filter(
      (objective) => (progress[objective.id] ?? 0) < objective.count,
    );
    if (stillMissing.length > 0) {
      throw new HttpError(400, 'Objectives are not complete yet.', 'incomplete');
    }

    const levelResult = grantXp(char, def.rewards.xp, { ledger: receipt });
    result.xp = levelResult.xpGained;
    result.levelUps = levelResult.levelUps;
    result.level = char.level;
    const baseGold = def.rewards.gold ?? 0;
    const rewardGold = laterJourney ? Math.floor(baseGold / 2) : baseGold;
    if (rewardGold > 0) {
      // Quest gold has its own channel: a combat-gold event must not pay out at
      // a turn-in. The boost is applied here, where the reward is granted.
      const boost = eventModifiers(char.worldId).quest;
      const gold = boost > 1 ? Math.max(rewardGold, Math.round(rewardGold * boost)) : rewardGold;
      grantGold(char, gold, receipt);
      result.gold = gold;
    }
    if (def.rewards.item && !laterJourney) {
      const item = generateItem(def.rewards.item, 'rare');
      addItem(char.id, item, 1, receipt);
      result.items.push(item.name);
    }
    if (def.rewards.ability && ABILITY_BY_ID.has(def.rewards.ability)) {
      teachAbility(char.id, def.rewards.ability);
      result.ability = ABILITY_BY_ID.get(def.rewards.ability)!.name;
    }
    if (def.rewards.title && !char.titles.includes(def.rewards.title)) {
      char.titles.push(def.rewards.title);
      result.title = def.rewards.title;
    }
    if (def.faction && def.rewards.reputation) {
      const rep = char.faction === def.faction ? def.rewards.reputation : Math.round(def.rewards.reputation * 0.4);
      char.factionRep += rep;
      result.reputation = rep;
      if (FACTION_BY_ID.has(def.faction)) {
        const rank = rankForReputation(def.faction, char.factionRep);
        char.factionRank = Math.max(char.factionRank, rank);
        result.factionRank = rank;
        // A new threshold can hand over a title without a separate turn-in.
        syncFactionRankTitle(char);
      }
    }
    char.titles = [...new Set(char.titles)];
    saveCharacter(char);

    if (def.repeatable) {
      const deleted = run('DELETE FROM quests WHERE id = ? AND status = ?', row.id, 'complete');
      if (deleted.changes !== 1) throw new HttpError(409, 'Already claimed.', 'claimed');
    } else {
      // claimed_journey is a high-water mark: re-accepting on a later journey
      // never erases the earlier claim, so achievements cannot regress.
      const updated = run(
        'UPDATE quests SET status = ?, completed_at = ?, claimed_journey = MAX(COALESCE(claimed_journey, 0), ?) WHERE id = ? AND status = ?',
        'claimed',
        Date.now(),
        char.prestige,
        row.id,
        'complete',
      );
      if (updated.changes !== 1) throw new HttpError(409, 'Already claimed.', 'claimed');
    }
  });
  track('quest_claimed', { charId: char.id, userId: char.userId, props: { questId: def.id } });
  // A turn-in is the event: titles, chains and the first-door quest are checked
  // here, against what the database now holds.
  awardFor(char.id);

  return result;
}

export function questCounts(charId: string): { active: number; complete: number; claimed: number } {
  const rows = questsFor(charId);
  return {
    active: rows.filter((r) => r.status === 'active').length,
    complete: rows.filter((r) => r.status === 'complete').length,
    claimed: rows.filter((r) => r.status === 'claimed').length,
  };
}
