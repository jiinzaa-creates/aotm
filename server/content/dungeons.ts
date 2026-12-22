/**
 * Dungeon run content: every dungeon-kind location defines a short room
 * sequence drawn from the enemies that already live there, ending in a named
 * mini-boss built from an existing enemy definition with server-side stat
 * scaling. No new art or enemy assets are needed, and the composition is
 * deterministic so a stored run and its preview cannot disagree.
 */
import type { LocationDef } from '../core.ts';
import { ENEMY_BY_ID } from './enemies.ts';
import { LOCATIONS, WORLD_BY_ID } from './worlds.ts';

export const DUNGEON_MIN_ROOMS = 3;
export const DUNGEON_MAX_ROOMS = 5;

export interface DungeonRoomDef {
  index: number;
  enemyId: string;
  name: string;
  level: number;
  hp: number;
  attack: number;
  defense: number;
  miniBoss: boolean;
}

export interface DungeonRewardDef {
  gold: number;
  xp: number;
}

export interface DungeonDef {
  locationId: string;
  worldId: string;
  name: string;
  tier: number;
  rooms: DungeonRoomDef[];
  clearReward: DungeonRewardDef;
  miniBoss: { name: string; level: number; hp: number };
}

/** The dungeon's tier follows its danger rating, from 1 to 5. */
export function dungeonTierFor(danger: number): number {
  return Math.max(1, Math.min(5, Math.ceil(Math.max(0, danger) / 8)));
}

/** The completion bonus shown to the player and paid once per run. */
export function dungeonClearReward(danger: number): { tier: number; gold: number; xp: number } {
  const tier = dungeonTierFor(danger);
  return { tier, gold: 60 * tier, xp: 120 * tier };
}

/** Build the ordered room list: normal rooms from the local table, then a mini-boss. */
export function composeDungeonRooms(location: LocationDef): DungeonRoomDef[] {
  const enemyIds = location.enemies.filter((id) => ENEMY_BY_ID.has(id));
  if (enemyIds.length === 0) return [];
  const tier = dungeonTierFor(location.danger);
  const roomCount = Math.min(DUNGEON_MAX_ROOMS, Math.max(DUNGEON_MIN_ROOMS, tier + 2));
  const rooms: DungeonRoomDef[] = [];
  for (let index = 0; index < roomCount - 1; index += 1) {
    const def = ENEMY_BY_ID.get(enemyIds[index % enemyIds.length])!;
    rooms.push({
      index,
      enemyId: def.id,
      name: def.name,
      level: def.level,
      hp: def.hp,
      attack: def.attack,
      defense: def.defense,
      miniBoss: false,
    });
  }
  const candidates = enemyIds.map((id) => ENEMY_BY_ID.get(id)!);
  const base = candidates.slice().sort((a, b) => b.level - a.level || a.id.localeCompare(b.id))[0]!;
  rooms.push({
    index: roomCount - 1,
    enemyId: base.id,
    name: `${base.name} Warden`,
    level: base.level + 1,
    hp: Math.max(1, Math.round(base.hp * 2.1)),
    attack: Math.max(1, Math.round(base.attack * 1.3)),
    defense: Math.round(base.defense * 1.25),
    miniBoss: true,
  });
  return rooms;
}

export function dungeonDefForLocation(location: LocationDef): DungeonDef | null {
  if (location.kind !== 'dungeon') return null;
  const rooms = composeDungeonRooms(location);
  if (rooms.length === 0) return null;
  const reward = dungeonClearReward(location.danger);
  const bossRoom = rooms[rooms.length - 1]!;
  return {
    locationId: location.id,
    worldId: location.worldId,
    name: location.name,
    tier: reward.tier,
    rooms,
    clearReward: { gold: reward.gold, xp: reward.xp },
    miniBoss: { name: bossRoom.name, level: bossRoom.level, hp: bossRoom.hp },
  };
}

export const DUNGEONS: DungeonDef[] = LOCATIONS.map(dungeonDefForLocation).filter(
  (def): def is DungeonDef => Boolean(def),
);
export const DUNGEON_BY_LOCATION = new Map(DUNGEONS.map((def) => [def.locationId, def]));

/** Boot-time checks: every dungeon has a valid ordered run and a reachable boss. */
export function dungeonContentErrors(): string[] {
  const errors: string[] = [];
  for (const location of LOCATIONS) {
    if (location.kind !== 'dungeon') continue;
    if (!WORLD_BY_ID.has(location.worldId)) errors.push(`Dungeon ${location.id} has unknown world ${location.worldId}`);
    if (location.enemies.length === 0) errors.push(`Dungeon ${location.id} has no enemies for a run`);
    const rooms = composeDungeonRooms(location);
    if (rooms.length < DUNGEON_MIN_ROOMS || rooms.length > DUNGEON_MAX_ROOMS) {
      errors.push(`Dungeon ${location.id} needs ${DUNGEON_MIN_ROOMS} to ${DUNGEON_MAX_ROOMS} rooms`);
    }
    if (rooms.length > 0 && !rooms[rooms.length - 1]!.miniBoss) {
      errors.push(`Dungeon ${location.id} must end in a mini-boss`);
    }
    for (const room of rooms) {
      if (!ENEMY_BY_ID.has(room.enemyId)) errors.push(`Dungeon ${location.id} names unknown enemy ${room.enemyId}`);
      if (!location.enemies.includes(room.enemyId)) {
        errors.push(`Dungeon ${location.id} room ${room.index} enemy ${room.enemyId} is not in its encounter table`);
      }
    }
    const reward = dungeonClearReward(location.danger);
    if (reward.gold < 1 || reward.xp < 1) errors.push(`Dungeon ${location.id} needs a positive completion bonus`);
  }
  return errors;
}
