/**
 * Server-authoritative fishing casts.
 *
 * Mirrors `gather()` in world.ts: stamina is consumed inside the transaction
 * with a conditional UPDATE, a second request racing on the same character
 * cannot also move the row, and every refusal throws so the transaction rolls
 * the stamina back. One weighted server roll picks a catch or the empty result
 * from the same table the client shows.
 */
import { run, tx } from '../db.ts';
import { HttpError } from '../http.ts';
import { LOCATION_BY_ID } from '../content/worlds.ts';
import { FISHING_SPOT_BY_ID, FISHING_STAMINA, fishingTotalWeight, type FishingSpotDef } from '../content/fishing.ts';
import { ITEM_BY_ID, RECIPES } from '../content/items.ts';
import { PROFESSION_LABELS } from '../content/professions.ts';
import { addItem, loadCharacterOrThrow, saveCharacter } from './character.ts';
import { generateItem } from './loot.ts';
import { grantProfessionPoints, learnRecipe, professionPoints } from './professions.ts';
import { progressQuestObjectives } from './quests.ts';

export interface FishResult {
  message: string;
  spotId: string;
  caught: boolean;
  itemId: string | null;
  itemName: string | null;
  qty: number;
  points: number;
  stamina: number;
  fishing: number;
  learned: string[];
  tierUp: number | null;
}

/**
 * One roll in [0, 1). Catches are checked in table order, then the remaining
 * slice is the empty result. The displayed table uses the same order and the
 * same total weight, so each slice matches its printed chance exactly.
 */
export function rollFishingCatch(spot: FishingSpotDef, roll = Math.random()): string | null {
  const total = fishingTotalWeight(spot);
  let cursor = Math.max(0, roll) * total;
  for (const entry of spot.catches) {
    if (cursor < entry.weight) return entry.itemId;
    cursor -= entry.weight;
  }
  return null;
}

/** Points a catch pays: one, plus one more for a tier 3 or higher material. */
export function fishingPointsForCatch(itemId: string): number {
  return 1 + ((ITEM_BY_ID.get(itemId)?.tier ?? 1) >= 3 ? 1 : 0);
}

export function fish(charId: string, spotId: string): FishResult {
  return tx(() => {
    const spot = FISHING_SPOT_BY_ID.get(spotId);
    if (!spot) throw new HttpError(404, 'There is no fishing spot there.', 'no_spot');

    // Conditional consume: only the request that actually moves the row casts.
    // Any later refusal throws and the transaction restores the stamina.
    const consumed = run(
      'UPDATE characters SET stamina = stamina - ? WHERE id = ? AND stamina >= ?',
      FISHING_STAMINA,
      charId,
      FISHING_STAMINA,
    );
    if (consumed.changes !== 1) throw new HttpError(400, 'Not enough stamina to cast a line.', 'no_stamina');

    const char = loadCharacterOrThrow(charId);
    const location = LOCATION_BY_ID.get(char.locationId);
    if (!location) throw new HttpError(400, 'Unknown location.', 'bad_location');
    if (char.locationId !== spot.locationId) {
      const spotLocation = LOCATION_BY_ID.get(spot.locationId);
      throw new HttpError(
        400,
        `You must be at ${spotLocation?.name ?? spot.locationId} to fish at ${spot.name}.`,
        'wrong_location',
      );
    }

    const caughtId = rollFishingCatch(spot);
    if (!caughtId) {
      const message = `Nothing takes the line at ${spot.name}. You come up empty and still spend ${FISHING_STAMINA} stamina.`;
      return {
        message,
        spotId: spot.id,
        caught: false,
        itemId: null,
        itemName: null,
        qty: 0,
        points: 0,
        stamina: Math.round(char.stamina),
        fishing: professionPoints(char, 'fishing'),
        learned: [],
        tierUp: null,
      };
    }

    const template = ITEM_BY_ID.get(caughtId);
    if (!template) throw new HttpError(500, 'That catch is missing from the item catalog.', 'bad_catch');

    addItem(charId, generateItem(caughtId, 'common'), 1, {
      kind: 'reward',
      refType: 'fishing',
      refId: spot.id,
    });

    // A catch that names a recipe's condition reveals that recipe for good.
    const learned: string[] = [];
    for (const recipe of RECIPES) {
      if (recipe.discovery !== 'fish' || recipe.discoverOn?.kind !== 'fish') continue;
      if (recipe.discoverOn.itemId !== caughtId) continue;
      // The recipe ledger keeps its existing source values; fishing uses the
      // field-discovery source rather than adding a new schema value.
      const name = learnRecipe(charId, recipe.id, 'gather');
      if (name) learned.push(name);
    }

    const points = fishingPointsForCatch(caughtId);
    const award = grantProfessionPoints(char, 'fishing', points);
    saveCharacter(char);

    for (const p of progressQuestObjectives(charId, 'gather', caughtId, 1)) {
      void p;
    }

    const parts = [`You catch ${template.name} at ${spot.name}.`];
    if (award.tierUp) parts.push(`${PROFESSION_LABELS.fishing} reached ${award.tierName}.`);
    const revealed = [...award.learned, ...learned];
    if (revealed.length > 0) parts.push(`New recipe: ${revealed.join(', ')}.`);

    return {
      message: parts.join(' '),
      spotId: spot.id,
      caught: true,
      itemId: caughtId,
      itemName: template.name,
      qty: 1,
      points,
      stamina: Math.round(char.stamina),
      fishing: char.professions.fishing ?? 0,
      learned: revealed,
      tierUp: award.tierUp,
    };
  });
}
