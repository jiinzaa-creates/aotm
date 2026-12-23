/**
 * Fishing spots, their catch tables and the one shared odds calculation.
 *
 * A spot belongs to an existing location. The client prints `fishingOdds` and
 * the server rolls from the same weights in `server/game/fishing.ts`, so a shown
 * percentage and the server roll can never disagree. Catches are ordinary
 * materials; nothing here grants combat stats or a paid advantage.
 */
import { ITEM_BY_ID } from './items.ts';
import { LOCATION_BY_ID } from './worlds.ts';

/** Every cast costs the same stamina, whether or not it catches anything. */
export const FISHING_STAMINA = 6;

export interface FishingCatchDef {
  itemId: string;
  /** Relative weight in the spot's single roll. */
  weight: number;
}

export interface FishingSpotDef {
  id: string;
  locationId: string;
  name: string;
  description: string;
  catches: FishingCatchDef[];
  /** Weight of the empty result; still consumes the cast's stamina. */
  emptyWeight: number;
}

export const FISHING_SPOTS: FishingSpotDef[] = [
  {
    id: 'dustport-docks',
    locationId: 'dustport',
    name: 'Dustport Docks',
    description:
      'Crane hooks and sump pipes hang over a black basin. The water is warm, mineral, and not entirely water.',
    catches: [
      { itemId: 'rust-minnow', weight: 50 },
      { itemId: 'coolant-eel', weight: 25 },
      { itemId: 'brass-carp', weight: 10 },
    ],
    emptyWeight: 15,
  },
  {
    id: 'mirror-harbour-shallows',
    locationId: 'mirror-harbour',
    name: 'Mirror Harbour Shallows',
    description:
      'At the edge of the glass harbour, a thin tidal channel still moves. Your reflection breaks before the line hits.',
    catches: [
      { itemId: 'glassfin', weight: 45 },
      { itemId: 'prism-ray', weight: 25 },
      { itemId: 'hourglass-sturgeon', weight: 10 },
    ],
    emptyWeight: 20,
  },
  {
    id: 'drowned-cathedral-tidepool',
    locationId: 'drowned-cathedral',
    name: 'Drowned Cathedral Tidepool',
    description:
      'A still basin inside the drowned nave. Old choir notes hang in the water like silt, and something moves beneath them.',
    catches: [
      { itemId: 'choirfish', weight: 40 },
      { itemId: 'tidewell-roe', weight: 25 },
      { itemId: 'drowned-pearl', weight: 10 },
    ],
    emptyWeight: 25,
  },
];

export const FISHING_SPOT_BY_ID = new Map(FISHING_SPOTS.map((spot) => [spot.id, spot]));

export const FISHING_SPOTS_BY_LOCATION = new Map<string, FishingSpotDef[]>();
for (const spot of FISHING_SPOTS) {
  const list = FISHING_SPOTS_BY_LOCATION.get(spot.locationId) ?? [];
  list.push(spot);
  FISHING_SPOTS_BY_LOCATION.set(spot.locationId, list);
}

export interface FishingOddsEntry {
  /** Null is the empty result: no catch, stamina still spent. */
  itemId: string | null;
  weight: number;
  chance: number;
}

export function fishingTotalWeight(spot: FishingSpotDef): number {
  return spot.catches.reduce((sum, entry) => sum + entry.weight, spot.emptyWeight);
}

/** The exact displayed table: catches in roll order, then the empty result. */
export function fishingOdds(spot: FishingSpotDef): FishingOddsEntry[] {
  const total = fishingTotalWeight(spot);
  const entries: FishingOddsEntry[] = spot.catches.map((entry) => ({
    itemId: entry.itemId,
    weight: entry.weight,
    chance: entry.weight / total,
  }));
  if (spot.emptyWeight > 0) {
    entries.push({ itemId: null, weight: spot.emptyWeight, chance: spot.emptyWeight / total });
  }
  return entries;
}

/** Boot checks: real locations, real materials or consumables, honest weights. */
export function fishingContentErrors(): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(FISHING_STAMINA) || FISHING_STAMINA < 1) {
    errors.push('Fishing needs a positive whole stamina cost');
  }
  const seenSpots = new Set<string>();
  const seenLocations = new Set<string>();
  let catchCount = 0;
  for (const spot of FISHING_SPOTS) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(spot.id)) errors.push(`Fishing spot ${spot.id} needs a lowercase slug id`);
    if (seenSpots.has(spot.id)) errors.push(`Fishing spot ${spot.id} is defined twice`);
    seenSpots.add(spot.id);
    if (!LOCATION_BY_ID.has(spot.locationId)) {
      errors.push(`Fishing spot ${spot.id} names unknown location ${spot.locationId}`);
    } else if (seenLocations.has(spot.locationId)) {
      errors.push(`Location ${spot.locationId} has more than one fishing spot`);
    }
    seenLocations.add(spot.locationId);
    if (!spot.name.trim()) errors.push(`Fishing spot ${spot.id} needs a name`);
    if (!spot.description.trim()) errors.push(`Fishing spot ${spot.id} needs a description`);
    if (!Number.isInteger(spot.emptyWeight) || spot.emptyWeight < 0) {
      errors.push(`Fishing spot ${spot.id} needs a whole, non-negative empty weight`);
    }
    if (spot.catches.length === 0) errors.push(`Fishing spot ${spot.id} needs at least one catch`);
    const seenItems = new Set<string>();
    for (const entry of spot.catches) {
      catchCount += 1;
      if (!Number.isInteger(entry.weight) || entry.weight <= 0) {
        errors.push(`Fishing spot ${spot.id} catch ${entry.itemId} needs a positive whole weight`);
      }
      if (seenItems.has(entry.itemId)) {
        errors.push(`Fishing spot ${spot.id} lists ${entry.itemId} more than once`);
      }
      seenItems.add(entry.itemId);
      const item = ITEM_BY_ID.get(entry.itemId);
      if (!item) {
        errors.push(`Fishing spot ${spot.id} names unknown catch ${entry.itemId}`);
      } else if (item.kind !== 'material' && item.kind !== 'consumable') {
        errors.push(`Fishing spot ${spot.id} catch ${entry.itemId} must be a material or consumable, not ${item.kind}`);
      }
    }
    if (fishingTotalWeight(spot) <= 0) errors.push(`Fishing spot ${spot.id} needs a positive total weight`);
  }
  if (catchCount < 6 || catchCount > 10) {
    errors.push(`Fishing needs 6 to 10 catches across its spots, found ${catchCount}`);
  }
  return errors;
}
