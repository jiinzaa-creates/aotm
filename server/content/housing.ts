/**
 * Player housing content.
 *
 * A character owns one house. The house type sets how many decoration slots and
 * how much storage it has; the furniture catalog sets what can stand in a slot.
 * Slots are generic, so any piece fits any free slot and a player is never stuck
 * with a dead slot. Nothing here changes a stat: a house is a place and a chest.
 */

export interface HouseTypeDef {
  id: string;
  name: string;
  /** Gold price, charged once. */
  price: number;
  /** Decoration slots; 1–6. */
  slots: number;
  /** Item stacks the chest holds; 1–30. */
  storage: number;
  desc: string;
  colors: [string, string];
}

export const HOUSE_TYPES: HouseTypeDef[] = [
  {
    id: 'lodging',
    name: 'Lodging Room',
    price: 1_200,
    slots: 3,
    storage: 10,
    desc: 'One warm room above the Bazaar, with a window that looks at a different world each night.',
    colors: ['#8fa3c8', '#1b2233'],
  },
  {
    id: 'townhouse',
    name: 'Townhouse',
    price: 4_500,
    slots: 5,
    storage: 20,
    desc: 'A narrow stone house on a quiet lane. Two floors, a hearth, and a door that locks.',
    colors: ['#c9a86a', '#241b12'],
  },
  {
    id: 'estate',
    name: 'Estate',
    price: 12_000,
    slots: 6,
    storage: 30,
    desc: 'A walled estate with a garden court. The kind of place that makes visitors stand straighter.',
    colors: ['#9fd6b4', '#12241c'],
  },
];

export const HOUSE_BY_ID = new Map(HOUSE_TYPES.map((house) => [house.id, house]));

export type FurnitureCategory = 'light' | 'seat' | 'table' | 'garden' | 'wall' | 'trophy';

export interface FurnitureDef {
  id: string;
  name: string;
  price: number;
  category: FurnitureCategory;
  desc: string;
  colors: [string, string];
}

export const FURNITURE_CATEGORIES: FurnitureCategory[] = ['light', 'seat', 'table', 'garden', 'wall', 'trophy'];

export const FURNITURE: FurnitureDef[] = [
  {
    id: 'tallow-lamp',
    name: 'Tallow Lamp',
    price: 150,
    category: 'light',
    desc: 'A brass lamp with a warm, steady flame. The cheapest way to make a room yours.',
    colors: ['#ffd08a', '#3a2a12'],
  },
  {
    id: 'ember-brazier',
    name: 'Ember Brazier',
    price: 600,
    category: 'light',
    desc: 'A low iron bowl of coals that never quite go out. The room stays warm.',
    colors: ['#ff8a4c', '#2a1208'],
  },
  {
    id: 'oak-bench',
    name: 'Oak Bench',
    price: 300,
    category: 'seat',
    desc: 'Plain oak, worn smooth at the arms. It has heard a lot of plans.',
    colors: ['#c9a86a', '#2b1d0e'],
  },
  {
    id: 'velvet-chair',
    name: 'Velvet Chair',
    price: 900,
    category: 'seat',
    desc: 'Deep red velvet on dark wood. Too good for boots, so the boots come off.',
    colors: ['#b04a6a', '#2a0f18'],
  },
  {
    id: 'reading-desk',
    name: 'Reading Desk',
    price: 450,
    category: 'table',
    desc: 'A slanted desk with a candle gutter and a drawer that sticks in wet weather.',
    colors: ['#a8895c', '#241a0e'],
  },
  {
    id: 'long-table',
    name: 'Long Table',
    price: 1_100,
    category: 'table',
    desc: 'Six chairs fit if nobody is broad. Built for maps, meals and arguments.',
    colors: ['#c9a86a', '#1f150a'],
  },
  {
    id: 'herb-planter',
    name: 'Herb Planter',
    price: 350,
    category: 'garden',
    desc: 'A box of kitchen herbs that smells like rain when you water it.',
    colors: ['#8fc98a', '#16240f'],
  },
  {
    id: 'moon-well',
    name: 'Moon Well',
    price: 2_400,
    category: 'garden',
    desc: 'A small stone well. The water reflects a sky that is not the one above you.',
    colors: ['#9fd6e8', '#101e2a'],
  },
  {
    id: 'painted-shield',
    name: 'Painted Shield',
    price: 800,
    category: 'wall',
    desc: 'A shield from a war nobody won, hung where guests can ask about it.',
    colors: ['#c8d4e6', '#2a3440'],
  },
  {
    id: 'trophy-antlers',
    name: 'Trophy Antlers',
    price: 1_800,
    category: 'trophy',
    desc: 'Antlers of a beast from the Hollow Moon, mounted on a dark board.',
    colors: ['#e8c15a', '#241a0e'],
  },
];

export const FURNITURE_BY_ID = new Map(FURNITURE.map((item) => [item.id, item]));

/** Slot ceiling across all house types; the schema check uses the same bound. */
export const MAX_HOUSE_SLOTS = 6;
export const MAX_HOUSE_STORAGE = 30;

/** A chosen house name and a guestbook note have a hard upper bound. */
export const MAX_HOUSE_NAME = 40;
export const MAX_GUESTBOOK_NOTE = 160;
/** Only the newest entries are returned; the view also reports the total. */
export const GUESTBOOK_VIEW_LIMIT = 25;
