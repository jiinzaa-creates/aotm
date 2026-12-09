#!/usr/bin/env node
/**
 * Boss balance check against the real combat engine.
 *
 *   npm run balance -- graft-mother 120
 *
 * Builds throwaway characters at the boss's level band, gives them tier gear
 * and a few healing draughts, then fights the boss in a temporary database and
 * reports what a player would see: rounds to kill, damage taken, the lowest
 * health reached and how often the last phase appears.
 *
 * The fight policy is plain: a draught under 35% health, a heavy attack when
 * stamina allows, a basic strike otherwise. Abilities are never cast, so a
 * player with a full rotation wins more easily than these numbers show.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const bossId = process.argv[2] ?? 'graft-mother';
const fights = Math.max(1, Number(process.argv[3] ?? 100));

const dir = mkdtempSync(join(tmpdir(), 'aotm-balance-'));
process.env.NODE_ENV = 'test';
process.env.MULTIVERSE_DB = join(dir, 'balance.db');

const { run, one, closeDb } = await import('../server/db.ts');
const { startLocationBoss, performAction, combatView } = await import('../server/game/combat.ts');
const { generateItem } = await import('../server/game/loot.ts');
const { deriveStats } = await import('../server/game/formulas.ts');
const { loadItemBonuses, loadCharacterOrThrow, derivedFor } = await import('../server/game/character.ts');
const { BOSS_BY_ID } = await import('../server/content/enemies.ts');
const { LOCATION_BY_ID } = await import('../server/content/worlds.ts');

const boss = BOSS_BY_ID.get(bossId);
if (!boss) {
  console.error(`Unknown boss: ${bossId}`);
  process.exit(1);
}
const lair = [...LOCATION_BY_ID.values()].find((location) => location.boss === bossId);
if (!lair) {
  console.error(`${bossId} has no location, so it cannot be fought.`);
  process.exit(1);
}

const KIT = ['vibro-blade', 'aegis-plate', 'aegis-helm', 'aegis-greaves', 'aegis-gauntlets', 'aegis-boots'];
const ATTRS = {
  fighter: { str: 26, dex: 13, agi: 11, vit: 24, int: 6, wis: 8, per: 11, cha: 6, wil: 9, end: 16 },
  veteran: { str: 31, dex: 15, agi: 13, vit: 29, int: 6, wis: 9, per: 12, cha: 6, wil: 10, end: 18 },
};

let next = 0;
function makeCharacter(profile) {
  const id = `balance-${next++}`;
  const at = Date.now();
  run(
    `INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, 'scrypt$test', ?)`,
    `u-${id}`,
    id,
    id,
    at,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, level, xp, gold, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'vaelin', 'verdant-frontier', 'street-orphan', 'balance', ?, 0, 0, ?,
             99999, 99999, 99999, ?, ?, 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    `u-${id}`,
    `Balance ${next}`,
    `balance ${next}`,
    profile.level,
    JSON.stringify(profile.attrs),
    lair.worldId,
    lair.id,
    at,
    at,
  );
  for (const templateId of KIT) {
    const item = generateItem(templateId, profile.rarity);
    item.upgrade = profile.upgrade;
    run(
      'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)',
      item.id,
      id,
      JSON.stringify(item),
      item.templateId,
      item.slot,
      at,
    );
  }
  return id;
}

function resetFight(charId, profile) {
  run('DELETE FROM encounters WHERE char_id = ?', charId);
  run(
    'UPDATE characters SET hp = 99999, energy = 99999, stamina = 99999, world_id = ?, location_id = ? WHERE id = ?',
    lair.worldId,
    lair.id,
    charId,
  );
  run("DELETE FROM inventory WHERE char_id = ? AND template_id = 'greater-potion'", charId);
  if (profile.potions <= 0) return;
  const potion = generateItem('greater-potion', 'common');
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, NULL, ?, 0, ?)',
    potion.id,
    charId,
    JSON.stringify(potion),
    potion.templateId,
    profile.potions,
    Date.now(),
  );
}

function draughtFor(charId) {
  const row = one(
    "SELECT id FROM inventory WHERE char_id = ? AND template_id = 'greater-potion' AND qty > 0 AND listed = 0",
    charId,
  );
  return row?.id ?? null;
}

function fight(charId, profile) {
  resetFight(charId, profile);
  const started = startLocationBoss(charId);
  const character = loadCharacterOrThrow(charId);
  let view = combatView(started, derivedFor(character), character);
  const lastPhase = boss.phases[boss.phases.length - 1]?.name ?? null;

  let rounds = 0;
  let damage = 0;
  let dealt = 0;
  let lowest = Number.POSITIVE_INFINITY;
  let draughts = 0;
  let lastPhaseSeen = false;
  let outcome = 'timeout';

  while (rounds < 120) {
    const draught = profile.potions > 0 && view.player.hp < view.player.maxHp * 0.35 ? draughtFor(charId) : null;
    let action = { action: 'attack' };
    if (draught) {
      action = { action: 'item', itemId: draught };
      draughts += 1;
    } else if (view.player.stamina >= 12) {
      action = { action: 'heavy' };
    }

    let result;
    try {
      result = performAction(charId, action);
    } catch {
      break;
    }
    view = result.view;
    rounds += 1;
    for (const number of result.damageNumbers) {
      if (number.target === 'player') damage += number.amount;
      else dealt += number.amount;
    }
    lowest = Math.min(lowest, view.player.hp);
    if (lastPhase && view.enemy.phaseName === lastPhase) lastPhaseSeen = true;
    if (result.outcome !== 'ongoing') {
      outcome = result.outcome;
      break;
    }
  }

  return { outcome, rounds, damage, dealt, lastPhaseSeen, draughts, low: lowest, maxHp: view.player.maxHp };
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

const profiles = [
  {
    name: 'level 15, common kit, 3 draughts',
    level: 15,
    attrs: ATTRS.fighter,
    rarity: 'common',
    upgrade: 0,
    potions: 3,
  },
  { name: 'level 15, rare kit, 5 draughts', level: 15, attrs: ATTRS.fighter, rarity: 'rare', upgrade: 1, potions: 5 },
  { name: 'level 17, rare kit, 5 draughts', level: 17, attrs: ATTRS.veteran, rarity: 'rare', upgrade: 2, potions: 5 },
];

console.log(`\n${boss.name} — level ${boss.level}, ${boss.hp} health, ${boss.attack} attack, ${boss.defense} defense`);
console.log('Policy: draught under 35% health, heavy attack when stamina allows, basic strike otherwise.');
console.log('Abilities are not cast, so a full rotation wins more easily than this.\n');

for (const profile of profiles) {
  const charId = makeCharacter(profile);
  const stats = deriveStats(
    { level: profile.level, attrs: profile.attrs, id: charId, faction: null },
    loadItemBonuses(charId),
  );
  const results = [];
  for (let i = 0; i < fights; i++) results.push(fight(charId, profile));

  const wins = results.filter((r) => r.outcome === 'victory');
  const lastPhase = results.filter((r) => r.lastPhaseSeen).length;
  console.log(`${profile.name}`);
  console.log(
    `  player: ${stats.maxHp} health, ${stats.attack} attack, ${stats.defense} defense, power ${stats.power}`,
  );
  console.log(
    `  wins ${Math.round((wins.length / results.length) * 100)}% · median ${median(results.map((r) => r.rounds))} rounds · ` +
      `${median(results.map((r) => r.damage))} damage taken (${median(results.map((r) => Math.round(r.damage / Math.max(1, r.rounds))))}/round) · ` +
      `last phase ${Math.round((lastPhase / results.length) * 100)}% · lowest health ${median(results.map((r) => Math.round((r.low / r.maxHp) * 100)))}% · ` +
      `draughts ${median(results.map((r) => r.draughts))} · dealt ${median(results.map((r) => Math.round(r.dealt / Math.max(1, r.rounds))))}/round`,
  );
}

closeDb();
rmSync(dir, { recursive: true, force: true });
