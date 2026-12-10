/** Shared world bosses: one HP pool, many players, contribution-weighted rewards. */
import { all, one, run } from '../db.ts';
import { BOSS_BY_ID, WORLD_BOSSES, WORLD_BOSS_BY_BOSS_ID, type WorldBossDef } from '../content/enemies.ts';
import { CROSS_BOSS_BY_ID, type CrossBossDef } from '../content/crossboss.ts';
import { crossBossAtLocation, crossBossBoard } from './crossboss.ts';
import { addItem, loadCharacter, parseItem } from './character.ts';
import { dropLuckBonus, eventModifiers } from './events.ts';
import { generateItem, rollRarity } from './loot.ts';
import { ITEM_BY_ID } from '../content/items.ts';
import type { BossDef, ItemInstance } from '../core.ts';

export interface WorldBossRow {
  id: string;
  boss_id: string;
  world_id: string;
  location_id: string;
  hp: number;
  max_hp: number;
  phase: number;
  status: string;
  spawned_at: number;
  respawn_at: number;
}

export function ensureWorldBoss(def: WorldBossDef): WorldBossRow {
  const id = def.id;
  let row = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', id);
  if (!row) {
    run(
      'INSERT INTO world_bosses (id, boss_id, world_id, location_id, hp, max_hp, phase, status, spawned_at, respawn_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 0)',
      id,
      def.bossId,
      def.worldId,
      def.locationId,
      def.maxHp,
      def.maxHp,
      'alive',
      Date.now(),
    );
    row = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', id)!;
  }
  if (row.status === 'defeated' && row.respawn_at > 0 && row.respawn_at <= Date.now()) {
    run(
      'UPDATE world_bosses SET hp = max_hp, phase = 1, status = ?, spawned_at = ?, respawn_at = 0 WHERE id = ?',
      'alive',
      Date.now(),
      id,
    );
    run('DELETE FROM boss_damage WHERE boss_instance = ?', id);
    row = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', id)!;
  }
  return row;
}

export function worldBossAtLocation(
  locationId: string,
): { def: WorldBossDef | CrossBossDef; row: WorldBossRow; boss: BossDef; cross: boolean } | null {
  const def = WORLD_BOSSES.find((w) => w.locationId === locationId);
  if (def) {
    const boss = BOSS_BY_ID.get(def.bossId);
    if (!boss) return null;
    const row = ensureWorldBoss(def);
    if (row.status !== 'alive') return null;
    return { def, row, boss, cross: false };
  }
  const cross = crossBossAtLocation(locationId);
  if (!cross || cross.row.status !== 'alive') return null;
  return { def: cross.def, row: cross.row, boss: cross.boss, cross: true };
}

export function worldBossDefForBoss(bossId: string): WorldBossDef | undefined {
  return WORLD_BOSS_BY_BOSS_ID.get(bossId);
}

export interface ContributionResult {
  worldHp: number;
  worldMax: number;
  defeated: boolean;
  totalDamage: number;
}

export function recordContribution(
  worldBossId: string,
  charId: string,
  damage: number,
  worldId = '',
): ContributionResult {
  const row = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', worldBossId);
  if (!row || row.status !== 'alive') {
    return { worldHp: 0, worldMax: row?.max_hp ?? 1, defeated: true, totalDamage: 0 };
  }
  const applied = Math.max(0, Math.min(damage, row.hp));
  const newHp = row.hp - applied;
  run('UPDATE world_bosses SET hp = ? WHERE id = ? AND status = ?', newHp, worldBossId, 'alive');
  // world_id is set by the first blow and never overwritten: a later trip must
  // not move damage that another world already earned.
  run(
    `INSERT INTO boss_damage (boss_instance, char_id, damage, world_id, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(boss_instance, char_id) DO UPDATE SET damage = boss_damage.damage + excluded.damage, updated_at = excluded.updated_at`,
    worldBossId,
    charId,
    applied,
    worldId,
    Date.now(),
  );
  const contrib = one<{ total: number | null }>(
    'SELECT SUM(damage) AS total FROM boss_damage WHERE boss_instance = ?',
    worldBossId,
  );
  return { worldHp: newHp, worldMax: row.max_hp, defeated: newHp <= 0, totalDamage: contrib?.total ?? 0 };
}

export function finishWorldBoss(row: WorldBossRow): void {
  const def = WORLD_BOSSES.find((w) => w.id === row.id) ?? CROSS_BOSS_BY_ID.get(row.id);
  const respawn = Date.now() + (def?.respawnMinutes ?? 15) * 60 * 1000;
  run('UPDATE world_bosses SET hp = 0, status = ?, respawn_at = ? WHERE id = ?', 'defeated', respawn, row.id);
}

export interface BossPayout {
  xp: number;
  gold: number;
  items: ItemInstance[];
  tierName: string;
}

/** Pays out every contributor, weighted by damage share, plus a finisher bonus. */
export function settleWorldBoss(row: WorldBossRow): {
  payouts: { charId: string; name: string; payout: BossPayout }[];
} {
  const def = WORLD_BOSSES.find((w) => w.id === row.id) ?? CROSS_BOSS_BY_ID.get(row.id);
  const boss = BOSS_BY_ID.get(row.boss_id);
  if (!def || !boss) return { payouts: [] };
  const contributors = all<{ char_id: string; damage: number }>(
    'SELECT char_id, damage FROM boss_damage WHERE boss_instance = ? ORDER BY damage DESC',
    row.id,
  );
  const payouts: { charId: string; name: string; payout: BossPayout }[] = [];
  const modifiers = eventModifiers(row.world_id);
  for (const c of contributors) {
    const char = loadCharacter(c.char_id);
    if (!char) continue;
    const tier = [...def.rewardTiers].reverse().find((t) => c.damage >= t.minDamage) ?? def.rewardTiers[0]!;
    const share = Math.min(1, c.damage / Math.max(1, row.max_hp * 0.35));
    const xp = Math.round(tier.xp * (0.5 + share * 0.5));
    const gold = Math.round(tier.gold * (0.5 + share * 0.5) * modifiers.gold);
    const items: ItemInstance[] = [];
    const luck = 0.15 + (char ? 0.1 : 0) + dropLuckBonus(modifiers);
    if (tier.item && ITEM_BY_ID.has(tier.item)) {
      items.push(generateItem(tier.item, rollRarity(luck, tier.rarityBonus)));
    } else {
      const rarity = rollRarity(luck, tier.rarityBonus);
      const template = ['star-metal', 'void-shard', 'spirit-ember', 'aether-dust'].find((id) => ITEM_BY_ID.has(id))!;
      items.push(generateItem(template, rarity));
    }
    for (const item of items) addItem(char.id, item, 1);
    run('UPDATE characters SET gold = gold + ? WHERE id = ?', gold, char.id);
    payouts.push({
      charId: char.id,
      name: char.name,
      payout: { xp, gold, items, tierName: tierLabel(tier.minDamage) },
    });
  }
  return { payouts };
}

function tierLabel(minDamage: number): string {
  if (minDamage <= 1) return 'Participant';
  if (minDamage < 40000) return 'Vanguard';
  return 'Legend';
}

export function bossLeaderboard(worldBossId: string): { name: string; damage: number }[] {
  const rows = all<{ char_id: string; damage: number }>(
    'SELECT char_id, damage FROM boss_damage WHERE boss_instance = ? ORDER BY damage DESC LIMIT 10',
    worldBossId,
  );
  return rows.map((r) => {
    const char = loadCharacter(r.char_id);
    return { name: char?.name ?? 'Unknown', damage: r.damage };
  });
}

export function bossStateFor(row: WorldBossRow): {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  status: string;
  respawnAt: number;
  contributors: number;
  kind: 'world' | 'cross';
  worlds: ReturnType<typeof crossBossBoard>['worlds'];
  top: { name: string; damage: number }[];
} {
  const boss = BOSS_BY_ID.get(row.boss_id);
  const count = one<{ n: number }>('SELECT COUNT(*) AS n FROM boss_damage WHERE boss_instance = ?', row.id);
  const cross = CROSS_BOSS_BY_ID.get(row.id);
  return {
    id: row.id,
    name: cross?.name ?? boss?.name ?? row.boss_id,
    hp: row.hp,
    maxHp: row.max_hp,
    status: row.status,
    respawnAt: row.respawn_at,
    contributors: count?.n ?? 0,
    kind: cross ? 'cross' : 'world',
    worlds: cross ? crossBossBoard(row.id).worlds : [],
    top: bossLeaderboard(row.id),
  };
}

export function itemFromRow(json: string): ItemInstance {
  return parseItem(json);
}
