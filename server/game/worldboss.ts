/** Shared world bosses: one HP pool, many players, contribution-weighted rewards. */
import { all, one, run, tx } from '../db.ts';
import { BOSS_BY_ID, WORLD_BOSSES, WORLD_BOSS_BY_BOSS_ID, type WorldBossDef } from '../content/enemies.ts';
import { CROSS_BOSS_BY_ID, type CrossBossDef } from '../content/crossboss.ts';
import { bossBoardPage, type BossBoardEntry } from './bossboard.ts';
import { crossBossAtLocation, crossBossBoard } from './crossboss.ts';
import { addItem, derivedFor, grantGold, hasBagRoom, loadCharacter, parseItem, saveCharacter } from './character.ts';
import { dropLuckBonus, eventModifiers } from './events.ts';
import { generateItem, rollRarity } from './loot.ts';
import { grantXp } from './progression.ts';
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
  // Atomic decrement: a concurrent blow must not overwrite another's damage.
  run('UPDATE world_bosses SET hp = MAX(0, hp - ?) WHERE id = ? AND status = ?', applied, worldBossId, 'alive');
  const fresh = one<WorldBossRow>('SELECT * FROM world_bosses WHERE id = ?', worldBossId);
  const newHp = fresh?.hp ?? 0;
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

export function finishWorldBoss(row: WorldBossRow): boolean {
  const def = WORLD_BOSSES.find((w) => w.id === row.id) ?? CROSS_BOSS_BY_ID.get(row.id);
  const respawn = Date.now() + (def?.respawnMinutes ?? 15) * 60 * 1000;
  // Only the request that actually flips the status from alive to defeated
  // settles the boss. A concurrent finish that arrives a moment later is a
  // no-op, so payouts are never granted twice.
  const result = run(
    "UPDATE world_bosses SET hp = 0, status = ?, respawn_at = ? WHERE id = ? AND status = 'alive'",
    'defeated',
    respawn,
    row.id,
  );
  return result.changes === 1;
}

export interface BossPayout {
  xp: number;
  gold: number;
  items: ItemInstance[];
  tierName: string;
  levelUps: number;
  titles: string[];
  skipped: string[];
}

/** Pays out every contributor, weighted by damage share, plus a finisher bonus. */
export function settleWorldBoss(row: WorldBossRow): {
  payouts: { charId: string; name: string; payout: BossPayout }[];
} {
  return tx(() => {
  const def = WORLD_BOSSES.find((w) => w.id === row.id) ?? CROSS_BOSS_BY_ID.get(row.id);
  const boss = BOSS_BY_ID.get(row.boss_id);
  if (!def || !boss) return { payouts: [] };
  const contributors = all<{ char_id: string; damage: number }>(
    'SELECT char_id, damage FROM boss_damage WHERE boss_instance = ? ORDER BY damage DESC, char_id ASC',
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
    const skipped: string[] = [];
    const luck = 0.15 + (char ? 0.1 : 0) + dropLuckBonus(modifiers);
    let rolled: ItemInstance;
    if (tier.item && ITEM_BY_ID.has(tier.item)) {
      rolled = generateItem(tier.item, rollRarity(luck, tier.rarityBonus));
    } else {
      const rarity = rollRarity(luck, tier.rarityBonus);
      const template = ['star-metal', 'void-shard', 'spirit-ember', 'aether-dust'].find((id) => ITEM_BY_ID.has(id))!;
      rolled = generateItem(template, rarity);
    }
    const receipt = { kind: 'combat' as const, refType: 'world_boss', refId: row.id };
    if (hasBagRoom(char.id, rolled, 1)) {
      addItem(char.id, rolled, 1, { ...receipt, refType: 'world_boss_loot' });
      items.push(rolled);
    } else {
      skipped.push(rolled.name);
    }
    grantGold(char, gold, receipt);
    const levelResult = grantXp(char, xp, {
      applyTalent: false,
      eventBoost: false,
      companionBoost: false,
      ledger: receipt,
    });
    if (levelResult.levelUps > 0) {
      const stats = derivedFor(char);
      char.hp = Math.min(stats.maxHp, char.hp + Math.round(stats.maxHp * 0.3));
      char.energy = stats.maxEnergy;
      char.stamina = stats.maxStamina;
    }
    // XP, level, points and the level-up refill live on the character object.
    // Save it in the settlement transaction or the payout is announced and
    // receipted but never reaches the saved character.
    saveCharacter(char);
    payouts.push({
      charId: char.id,
      name: char.name,
      payout: {
        xp: levelResult.xpGained,
        gold,
        items,
        tierName: tierLabel(tier.minDamage),
        levelUps: levelResult.levelUps,
        titles: levelResult.titles,
        skipped,
      },
    });
  }
  return { payouts };
  });
}

function tierLabel(minDamage: number): string {
  if (minDamage <= 1) return 'Participant';
  if (minDamage < 40000) return 'Vanguard';
  return 'Legend';
}

export function bossStateFor(row: WorldBossRow, viewerCharId?: string | null): {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  status: string;
  respawnAt: number;
  contributors: number;
  kind: 'world' | 'cross';
  worlds: ReturnType<typeof crossBossBoard>['worlds'];
  top: BossBoardEntry[];
  topTotal: number;
  topPageSize: number;
  standing: BossBoardEntry | null;
} {
  const boss = BOSS_BY_ID.get(row.boss_id);
  const cross = CROSS_BOSS_BY_ID.get(row.id);
  const board = bossBoardPage(row.id, viewerCharId ?? null);
  return {
    id: row.id,
    name: cross?.name ?? boss?.name ?? row.boss_id,
    hp: row.hp,
    maxHp: row.max_hp,
    status: row.status,
    respawnAt: row.respawn_at,
    contributors: board.total,
    kind: cross ? 'cross' : 'world',
    worlds: cross ? crossBossBoard(row.id, viewerCharId).worlds : [],
    top: board.entries,
    topTotal: board.total,
    topPageSize: board.pageSize,
    standing: board.standing,
  };
}

export function itemFromRow(json: string): ItemInstance {
  return parseItem(json);
}
