/**
 * Profession tiers, recipe discovery and crafted quality.
 *
 * The counter in `profession_json` is the only stored fact. Everything else --
 * the tier, the next threshold, the unlock list, which tier recipes are known --
 * is derived on the server and sent to the client, so the client never decides a
 * tier and a stored number can never disagree with the rules.
 *
 * All of this runs inside the caller's transaction. A refused craft writes no
 * points, no recipe row and no item, because the throw rolls the whole unit back.
 */
import { all, run } from '../db.ts';
import type { Character, RarityId } from '../core.ts';
import { chance } from '../core.ts';
import { grantTitle } from './character.ts';
import { sendToChar } from '../hub.ts';
import { notify } from '../notices.ts';
import { ITEM_BY_ID, RECIPES, type RecipeDef } from '../content/items.ts';
import {
  ALCHEMY_BONUS_TIER,
  MAX_TIER,
  PROFESSION_LABELS,
  TIER_TITLES,
  professionViewsFor,
  qualityChances,
  refundChance,
  tierFor,
  tierNameFor,
  type ProfessionId,
  type ProfessionView,
} from '../content/professions.ts';

export type { ProfessionView };

export function professionPoints(char: Character, profession: ProfessionId): number {
  return Math.max(0, Math.floor(char.professions[profession] ?? 0));
}

export function professionTier(char: Character, profession: ProfessionId): number {
  return tierFor(professionPoints(char, profession));
}

export function professionViews(char: Character): ProfessionView[] {
  return professionViewsFor(char.professions);
}

/* --------------------------------------------------------------- discovery -- */

/** Recipe ids this character has learned by discovery. Known and tier are derived. */
export function learnedRecipeIds(charId: string): Set<string> {
  const rows = all<{ recipe_id: string }>('SELECT recipe_id FROM character_recipes WHERE char_id = ?', charId);
  return new Set(rows.map((row) => row.recipe_id));
}

/**
 * True when the character knows a recipe. `known` recipes are known from the
 * first day; a `tier` recipe is known at its tier; a `gather`, `fish` or
 * `salvage` recipe needs the row its trigger wrote.
 */
export function recipeLearned(char: Character, learned: Set<string>, recipe: RecipeDef): boolean {
  if (recipe.discovery === 'known') return true;
  if (recipe.discovery === 'tier') return professionTier(char, recipe.profession) >= recipe.tier;
  return learned.has(recipe.id);
}

/** Why a recipe cannot be crafted, or null when it can. */
export function recipeLock(char: Character, learned: Set<string>, recipe: RecipeDef): string | null {
  if (!recipeLearned(char, learned, recipe)) {
    if (recipe.discovery === 'tier') {
      return `Requires ${PROFESSION_LABELS[recipe.profession]} tier ${recipe.tier}.`;
    }
    return `Not yet discovered. ${discoveryHint(recipe)}`;
  }
  if (professionTier(char, recipe.profession) < recipe.tier) {
    return `Requires ${PROFESSION_LABELS[recipe.profession]} tier ${recipe.tier}.`;
  }
  return null;
}

/** The printed condition for an undiscovered recipe. Deterministic, never a hint roll. */
export function discoveryHint(recipe: RecipeDef): string {
  if (recipe.discovery === 'tier') return `Reach ${PROFESSION_LABELS[recipe.profession]} tier ${recipe.tier}.`;
  const condition = recipe.discoverOn;
  if (condition?.kind === 'gather') {
    return `Gather ${ITEM_BY_ID.get(condition.itemId)?.name ?? condition.itemId} once.`;
  }
  if (condition?.kind === 'fish') {
    return `Catch ${ITEM_BY_ID.get(condition.itemId)?.name ?? condition.itemId} once.`;
  }
  if (condition?.kind === 'salvage') {
    return `Salvage a piece of equipment of tier ${condition.minTier} or higher.`;
  }
  return 'Keep working the trade.';
}

/** Learn one recipe for good. Returns the name when this call learned it. */
export function learnRecipe(charId: string, recipeId: string, source: 'tier' | 'gather' | 'salvage'): string | null {
  const recipe = RECIPES.find((entry) => entry.id === recipeId);
  if (!recipe) return null;
  const result = run(
    'INSERT INTO character_recipes (char_id, recipe_id, learned_at, source) VALUES (?, ?, ?, ?) ON CONFLICT(char_id, recipe_id) DO NOTHING',
    charId,
    recipeId,
    Date.now(),
    source,
  );
  if (result.changes === 0) return null;
  sendToChar(charId, {
    type: 'profession',
    reason: 'recipe',
    recipeId,
    name: recipe.name,
    source,
    at: Date.now(),
  });
  // A recipe is learned once, so the id of the recipe is the whole key.
  notify(charId, 'profession_recipe', { name: recipe.name }, { dedupeKey: `profession-recipe:${recipe.id}` });
  return recipe.name;
}

/** Learn every tier recipe the trade has reached. Returns the names newly learned. */
export function learnTierRecipes(char: Character): string[] {
  const names: string[] = [];
  for (const recipe of RECIPES) {
    if (recipe.discovery !== 'tier') continue;
    if (professionTier(char, recipe.profession) < recipe.tier) continue;
    const learned = learnRecipe(char.id, recipe.id, 'tier');
    if (learned) names.push(learned);
  }
  return names;
}

/**
 * Award points to one trade. Returns the tier reached (or null), the recipes the
 * new tier revealed and whether the top-tier title was granted. The caller saves
 * the character, inside the same transaction as the work that earned the points.
 */
export function grantProfessionPoints(
  char: Character,
  profession: ProfessionId,
  points: number,
): { tierUp: number | null; tierName: string; learned: string[]; titleGranted: boolean } {
  const amount = Math.max(0, Math.floor(points));
  const before = professionTier(char, profession);
  char.professions[profession] = professionPoints(char, profession) + amount;
  const after = professionTier(char, profession);
  const learned = after > before ? learnTierRecipes(char) : [];
  const titleGranted = after >= MAX_TIER && grantTitle(char, TIER_TITLES[profession]);
  if (after > before) {
    sendToChar(char.id, {
      type: 'profession',
      reason: 'tier',
      profession,
      tier: after,
      tierName: tierNameFor(profession, after),
      at: Date.now(),
    });
    // A trade cannot reach the same tier twice, so trade and tier are the key.
    notify(
      char.id,
      'profession_tier',
      { profession: PROFESSION_LABELS[profession], tier: after, tierName: tierNameFor(profession, after) },
      { dedupeKey: `profession-tier:${profession}:${after}` },
    );
  }
  return { tierUp: after > before ? after : null, tierName: tierNameFor(profession, after), learned, titleGranted };
}

/* ---------------------------------------------------------------- crafting -- */

/**
 * Roll the quality of a crafted piece of equipment from the tier of the craft.
 * Rarest step first, one roll, and nothing above epic: the bench is not a loot
 * table and a player can read the odds in the bench before committing.
 */
export function rollCraftRarity(tier: number): RarityId {
  const chances = qualityChances(tier);
  for (let index = chances.length - 1; index >= 0; index -= 1) {
    const entry = chances[index]!;
    if (chance(entry.chance)) return entry.rarity;
  }
  return 'common';
}

/** Alchemy at its top tiers adds a unit to a recipe that already makes a stack. */
export function craftedQty(recipe: RecipeDef, tier: number): number {
  const bonus = tier >= ALCHEMY_BONUS_TIER && recipe.profession === 'alchemy' && recipe.qty >= 2 ? 1 : 0;
  return recipe.qty + bonus;
}

/** The most plentiful input, which is the one unit a refund returns. */
export function refundInput(recipe: RecipeDef): { id: string; qty: number } | null {
  let best: { id: string; qty: number } | null = null;
  for (const material of recipe.materials) {
    if (!best || material.qty > best.qty) best = material;
  }
  return best;
}

export function craftRefundChance(tier: number): number {
  return refundChance(tier);
}
