/**
 * Cross-server bosses.
 *
 * One instance, many rendezvous. The shared row lives in `world_bosses` under the
 * cross boss id, the same table and rules a world boss uses, so combat, damage,
 * settlement and the respawn timer need no second implementation. This module
 * owns the cross-specific part: creating the row from a cross definition and
 * reading the per-world board.
 *
 * Damage is credited to the world where a character first struck the instance
 * (`boss_damage.world_id`), so a later trip cannot move another world's share.
 */
import { all, one, run } from '../db.ts';
import { BOSS_BY_ID } from '../content/enemies.ts';
import { CROSS_BOSSES, crossBossAt, type CrossBossDef } from '../content/crossboss.ts';
import { LOCATION_BY_ID, WORLD_BY_ID } from '../content/worlds.ts';
import type { Character } from '../core.ts';
import type { WorldBossRow } from './worldboss.ts';
import { bossBoardPage, type BossBoardEntry } from './bossboard.ts';
import { blockedPeerIds } from './blocks.ts';

export interface CrossWorldShare {
  worldId: string;
  worldName: string;
  damage: number;
  /** Fraction of all damage on this instance, 0 to 1. */
  share: number;
  contributors: number;
}

export interface CrossBossView {
  id: string;
  name: string;
  tagline: string;
  bossId: string;
  bossName: string;
  bossLevel: number;
  colors: [string, string];
  callToArms: string;
  hp: number;
  maxHp: number;
  status: string;
  respawnAt: number;
  totalDamage: number;
  contributors: number;
  mine: number;
  worlds: CrossWorldShare[];
  top: BossBoardEntry[];
  topTotal: number;
  topPageSize: number;
  standing: BossBoardEntry | null;
  rendezvous: {
    worldId: string;
    worldName: string;
    locationId: string;
    locationName: string;
    here: boolean;
  }[];
}

interface DamageRow {
  char_id: string;
  damage: number;
  world_id: string;
}

/**
 * Creates the shared row for a cross boss, or returns the existing one. A
 * defeated row whose timer has passed is reset and its damage cleared, exactly
 * like a world boss.
 */
export function ensureCrossBoss(def: CrossBossDef, now = Date.now()): WorldBossRow {
  let row = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', def.id);
  if (!row) {
    const home = def.rendezvous[0]!;
    run(
      `INSERT INTO world_bosses (id, boss_id, world_id, location_id, hp, max_hp, phase, status, spawned_at, respawn_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
      def.id,
      def.bossId,
      home.worldId,
      home.locationId,
      def.maxHp,
      def.maxHp,
      'alive',
      now,
    );
    row = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', def.id)!;
  }
  if (row.status === 'defeated' && row.respawn_at > 0 && row.respawn_at <= now) {
    run(
      'UPDATE world_bosses SET hp = max_hp, phase = 1, status = ?, spawned_at = ?, respawn_at = 0 WHERE id = ?',
      'alive',
      now,
      def.id,
    );
    run('DELETE FROM boss_damage WHERE boss_instance = ?', def.id);
    row = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', def.id)!;
  }
  return row;
}

/** The cross boss whose rendezvous is this location, alive or not. */
export function crossBossAtLocation(
  locationId: string,
): { def: CrossBossDef; row: WorldBossRow; boss: NonNullable<ReturnType<typeof BOSS_BY_ID.get>> } | null {
  const def = crossBossAt(locationId);
  if (!def) return null;
  const boss = BOSS_BY_ID.get(def.bossId);
  if (!boss) return null;
  return { def, row: ensureCrossBoss(def), boss };
}

function damageRows(instanceId: string, viewerCharId?: string | null): DamageRow[] {
  const rows = all<DamageRow>(
    'SELECT char_id, damage, world_id FROM boss_damage WHERE boss_instance = ? ORDER BY damage DESC, char_id ASC',
    instanceId,
  );
  if (!viewerCharId) return rows;
  const blocked = blockedPeerIds(viewerCharId);
  if (blocked.size === 0) return rows;
  return rows.filter((entry) => !blocked.has(entry.char_id));
}

export function crossBossBoard(
  instanceId: string,
  viewerCharId?: string | null,
): {
  totalDamage: number;
  contributors: number;
  worlds: CrossWorldShare[];
} {
  const rows = damageRows(instanceId, viewerCharId);
  const totalDamage = rows.reduce((sum, entry) => sum + entry.damage, 0);
  return { totalDamage, contributors: rows.length, worlds: worldShares(rows, totalDamage) };
}

function worldShares(rows: DamageRow[], total: number): CrossWorldShare[] {
  const byWorld = new Map<string, { damage: number; contributors: number }>();
  for (const row of rows) {
    const key = row.world_id || 'unknown';
    const entry = byWorld.get(key) ?? { damage: 0, contributors: 0 };
    entry.damage += row.damage;
    entry.contributors += 1;
    byWorld.set(key, entry);
  }
  return [...byWorld.entries()]
    .map(([worldId, entry]) => ({
      worldId,
      worldName: WORLD_BY_ID.get(worldId)?.name ?? worldId,
      damage: entry.damage,
      share: total > 0 ? entry.damage / total : 0,
      contributors: entry.contributors,
    }))
    .sort((a, b) => b.damage - a.damage || a.worldId.localeCompare(b.worldId));
}

/** One cross boss, with its shared pool and the board across every world. */
export function crossBossView(char: Character, def: CrossBossDef, now = Date.now()): CrossBossView {
  const row = ensureCrossBoss(def, now);
  const boss = BOSS_BY_ID.get(def.bossId);
  const rows = damageRows(def.id, char.id);
  const board = crossBossBoard(def.id, char.id);
  const totalDamage = board.totalDamage;
  const page = bossBoardPage(def.id, char.id);
  const mine = rows.find((entry) => entry.char_id === char.id)?.damage ?? 0;

  return {
    id: def.id,
    name: def.name,
    tagline: def.tagline,
    bossId: def.bossId,
    bossName: boss?.name ?? def.bossId,
    bossLevel: boss?.level ?? 0,
    colors: def.colors,
    callToArms: def.callToArms,
    hp: Math.max(0, row.hp),
    maxHp: row.max_hp,
    status: row.status,
    respawnAt: row.respawn_at,
    totalDamage,
    contributors: board.contributors,
    mine,
    worlds: board.worlds,
    top: page.entries,
    topTotal: page.total,
    topPageSize: page.pageSize,
    standing: page.standing,
    rendezvous: def.rendezvous.map((door) => ({
      worldId: door.worldId,
      worldName: WORLD_BY_ID.get(door.worldId)?.name ?? door.worldId,
      locationId: door.locationId,
      locationName: LOCATION_BY_ID.get(door.locationId)?.name ?? door.locationId,
      here: char.locationId === door.locationId,
    })),
  };
}

/** Every cross boss, in content order, with the server clock that dated them. */
export function crossBossViews(
  char: Character,
  now = Date.now(),
): { bosses: CrossBossView[]; serverNow: number } {
  return { bosses: CROSS_BOSSES.map((def) => crossBossView(char, def, now)), serverNow: now };
}

/** Names of the worlds that struck this instance, for the kill announcement. */
export function crossBossWorldNames(instanceId: string, viewerCharId?: string | null): string[] {
  const blocked = viewerCharId ? blockedPeerIds(viewerCharId) : new Set<string>();
  const rows = all<{ char_id: string; world_id: string }>(
    'SELECT DISTINCT char_id, world_id FROM boss_damage WHERE boss_instance = ? ORDER BY world_id, char_id',
    instanceId,
  );
  const worlds = new Set<string>();
  for (const row of rows) {
    if (!blocked.has(row.char_id)) worlds.add(row.world_id);
  }
  return [...worlds].map((worldId) => WORLD_BY_ID.get(worldId)?.name ?? worldId).filter(Boolean);
}
