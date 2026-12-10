#!/usr/bin/env node
/**
 * Boss balance check against the real combat engine.
 *
 *   npm run balance -- graft-mother 120   one boss, three characters at its band
 *   npm run balance -- spire-tyrant 20    one raid with a party of four
 *   npm run balance -- --band 20          every boss up to level 50, each fought
 *                                         at its own level; the two raids get four
 *                                         characters in a ready party; the shared
 *                                         bosses are measured by damage share
 *
 * The dice are seeded. Every roll in the game goes through `Math.random`, so the
 * probe replaces it with a seeded generator before it imports the engine: the
 * same seed and the same fight count replay the same numbers and the same
 * verdicts, which is what makes the band safe to use as a CI gate.
 * `--seed <n>` picks another sequence; the default is 1.
 *
 * Builds throwaway characters, gives them gear for their level and a few
 * healing draughts, then fights in a temporary database and reports what a
 * player would see: rounds to kill, damage taken, the lowest health reached
 * and how often the last phase appears.
 *
 * A character wears the best kit its own level allows: for every slot, the
 * top tier whose `minLevel` it already meets (tier 2 from level 6, tier 3 from
 * level 14, tier 4 from level 22–26, tier 5 from level 35), and the strongest
 * of two same-tier weapons. A kit piece the level cannot wear stops the run, so
 * a band verdict can never rest on gear the player does not have yet.
 *
 * Raid bosses are four-player content, so they are measured with a party: four
 * characters of the raid's level, the best kit each can wear, a ready party and
 * the leader opening the raid. One raid round is one pass over the group, the
 * same unit the solo band uses. A shared world boss can be live at the same lair as a
 * location boss; the probe parks it and fights the private door, because the
 * shared fight is a different encounter with its own large health pool.
 *
 * The fight policy is plain: a draught under 35% health, a heavy attack when
 * stamina allows, a basic strike otherwise. Abilities are never cast, so a
 * player with a full rotation wins more easily than these numbers show.
 *
 * Target band: 12–20 rounds, at least 70% wins for a prepared character at the
 * boss's level, and the last phase in at least 70% of fights.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const seedAt = argv.indexOf('--seed');
const seed = seedAt >= 0 ? Number(argv[seedAt + 1]) : 1;
if (!Number.isInteger(seed)) {
  console.error('Usage: --seed <integer>');
  process.exit(2);
}
if (seedAt >= 0) argv.splice(seedAt, 2);

const first = argv[0] ?? 'graft-mother';
const bandMode = first === '--band';
const bossId = bandMode ? 'graft-mother' : first;
const fights = Math.max(1, Number(argv[1] ?? (bandMode ? 20 : 100)));

/** Mulberry32: small, fast and fixed, so a seed replays the same sequence. */
function seededRandom(start) {
  let state = start >>> 0;
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Before any engine module loads: the content, loot and combat code rolls
// through `Math.random`, so this one line makes the whole sweep replayable.
Math.random = seededRandom(seed);

const dir = mkdtempSync(join(tmpdir(), 'aotm-balance-'));
process.env.NODE_ENV = 'test';
process.env.MULTIVERSE_DB = join(dir, 'balance.db');
// Keep the report replayable: an engine line carries a timestamp, and a
// slow-query warning carries a duration that depends on the machine, so either
// one would split two runs that otherwise match. Errors still print.
process.env.LOG_LEVEL ??= 'error';

const { run, one, closeDb } = await import('../server/db.ts');
const { startLocationBoss, startRaid, performAction, combatView } = await import('../server/game/combat.ts');
const { createParty, joinParty, setReady } = await import('../server/game/party.ts');
const { generateItem } = await import('../server/game/loot.ts');
const { deriveStats, partyEnemyHp } = await import('../server/game/formulas.ts');
const { loadItemBonuses, loadCharacterOrThrow, derivedFor } = await import('../server/game/character.ts');
const { BOSSES, BOSS_BY_ID, WORLD_BOSSES } = await import('../server/content/enemies.ts');
const { CROSS_BOSSES } = await import('../server/content/crossboss.ts');
const { startWorldBossFight } = await import('../server/game/combat.ts');
const { LOCATION_BY_ID } = await import('../server/content/worlds.ts');
const { ITEM_BY_ID } = await import('../server/content/items.ts');
const { RAIDS } = await import('../server/content/raids.ts');

/** Highest boss level the solo band covers. Above it the endgame fights need a party. */
const MAX_BOSS_LEVEL = 50;

const ROUNDS_MIN = 12;
const ROUNDS_MAX = 20;
const WIN_MIN = 70;
const PHASE_MIN = 70;
/** Share of a shared pool one prepared character should remove before it falls. */
const SHARE_MIN = 8;
const SHARE_MAX = 14;
/** A party in common gear with no draughts should not clear a raid on its own. */
const UNPREPARED_WIN_MAX = 70;

const KITS = {
  2: ['vibro-blade', 'aegis-plate', 'aegis-helm', 'aegis-greaves', 'aegis-gauntlets', 'aegis-boots'],
  3: [
    'spirit-katana',
    'spirit-weave-robe',
    'spirit-weave-hood',
    'spirit-weave-leggings',
    'spirit-weave-wraps',
    'spirit-weave-sandals',
  ],
  4: [
    'starfall-glaive',
    'singularity-orb',
    'void-mantle',
    'void-crown',
    'void-treads',
    'void-leggings',
    'void-gauntlets',
    'void-signet',
  ],
  5: [
    'eternity-edge',
    'void-mantle',
    'void-crown',
    'void-treads',
    'eternity-plate',
    'eternity-halo',
    'eternity-greaves',
    'eternity-gauntlets',
    'eternity-sabatons',
    'void-signet',
    'eternity-relic',
  ],
};

/** Lowest kit tier first, so `kitFor` can pick the best piece per slot. */
const TIERS = [2, 3, 4, 5];

/** A character who spent level-up points on strength and vitality, as most do. */
function attrsFor(level) {
  const steps = level - 1;
  return {
    str: Math.round(14 + 1.2 * steps),
    dex: Math.round(11 + 0.5 * steps),
    agi: Math.round(10 + 0.4 * steps),
    vit: Math.round(12 + 1.0 * steps),
    int: 6,
    wis: 8,
    per: Math.round(10 + 0.2 * steps),
    cha: 6,
    wil: 9,
    end: Math.round(15 + 0.2 * steps),
  };
}

/**
 * The best kit the level can actually wear: for every slot, the highest tier
 * whose `minLevel` the character already meets. A tier-4 chest needs level 24,
 * so a level-20 character keeps the tier-3 chest and only upgrades the weapon.
 *
 * The weapon follows the boss: no prepared player carries an arcane blade to a
 * boss that resists arcane, so a weapon the boss is weak to beats a stronger
 * neutral one, and a resisted weapon is only used when nothing better exists.
 */
function kitFor(level, boss = null) {
  const bySlot = new Map();
  for (const tier of TIERS) {
    for (const templateId of KITS[tier]) {
      const template = ITEM_BY_ID.get(templateId);
      if (!template) throw new Error(`Kit piece ${templateId} is not in the item table.`);
      if (!bySlot.has(template.slot)) bySlot.set(template.slot, []);
      bySlot.get(template.slot).push({ tier, templateId });
    }
  }
  const strength = (templateId) => {
    const template = ITEM_BY_ID.get(templateId);
    return template.power + template.defense;
  };
  const elementScore = (templateId) => {
    if (!boss) return 1;
    const element = ITEM_BY_ID.get(templateId).element;
    if (!element) return 1;
    if (boss.weak?.includes(element)) return 2;
    if (boss.resist?.includes(element)) return 0;
    return 1;
  };
  const pieces = [];
  for (const list of bySlot.values()) {
    const wearable = list.filter((entry) => ITEM_BY_ID.get(entry.templateId).minLevel <= level);
    if (wearable.length === 0) continue;
    const best = wearable.sort(
      (a, b) =>
        elementScore(b.templateId) - elementScore(a.templateId) ||
        b.tier - a.tier ||
        strength(b.templateId) - strength(a.templateId),
    )[0];
    pieces.push(best.templateId);
  }
  return pieces.sort();
}

/** Refuse a kit with a piece the level cannot wear, so the band stays reachable. */
function assertWearable(kit, level) {
  for (const templateId of kit) {
    const template = ITEM_BY_ID.get(templateId);
    if (!template) throw new Error(`Kit piece ${templateId} is not in the item table.`);
    if (template.minLevel > level) {
      throw new Error(
        `Level ${level} cannot wear ${template.name} (needs level ${template.minLevel}). Fix the kit table.`,
      );
    }
  }
}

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
    profile.lair.worldId,
    profile.lair.id,
    at,
    at,
  );
  for (const templateId of profile.kit) {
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
    profile.lair.worldId,
    profile.lair.id,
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
  if (started.kind === 'worldboss' && started.worldBossId) {
    // A shared world boss can be live at the same lair. The band is about the
    // private door, so park the shared fight and start the location boss.
    run(
      "UPDATE world_bosses SET status = 'defeated', respawn_at = ? WHERE id = ?",
      Date.now() + 60 * 60 * 1000,
      started.worldBossId,
    );
    return fight(charId, profile);
  }
  if (started.kind !== 'boss') throw new Error(`${profile.boss.id} did not start as a location boss.`);
  const character = loadCharacterOrThrow(charId);
  let view = combatView(started, derivedFor(character), character);
  const lastPhase = profile.boss.phases[profile.boss.phases.length - 1]?.name ?? null;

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

function runProfile(boss, lair, profile, count) {
  const full = { ...profile, boss, lair };
  assertWearable(full.kit, full.level);
  const charId = makeCharacter(full);
  const stats = deriveStats(
    { level: full.level, attrs: full.attrs, id: charId, faction: null },
    loadItemBonuses(charId),
  );
  const results = [];
  for (let i = 0; i < count; i++) results.push(fight(charId, full));
  const wins = results.filter((r) => r.outcome === 'victory');
  return {
    hp: stats.maxHp,
    attack: stats.attack,
    defense: stats.defense,
    power: stats.power,
    winRate: Math.round((wins.length / results.length) * 100),
    rounds: median(results.map((r) => r.rounds)),
    damage: median(results.map((r) => r.damage)),
    perRound: median(results.map((r) => Math.round(r.damage / Math.max(1, r.rounds)))),
    dealtPerRound: median(results.map((r) => Math.round(r.dealt / Math.max(1, r.rounds)))),
    lastPhase: Math.round((results.filter((r) => r.lastPhaseSeen).length / results.length) * 100),
    low: median(results.map((r) => Math.round((r.low / r.maxHp) * 100))),
    draughts: median(results.map((r) => r.draughts)),
  };
}

function verdict(row) {
  const notes = [];
  if (row.rounds < ROUNDS_MIN) notes.push('short');
  if (row.rounds > ROUNDS_MAX) notes.push('long');
  if (row.winRate < WIN_MIN) notes.push('too hard');
  if (row.lastPhase < PHASE_MIN) notes.push('last phase rare');
  return notes.length ? notes.join(', ') : 'ok';
}

/**
 * Three characters around one boss. Tier-2 bosses use the level 15–17 band from
 * M37; a higher boss uses characters at its own level, because a level-15
 * character cannot wear the gear those fights expect.
 */
function singleBossProfiles(boss) {
  if (boss.level > 17) {
    const level = boss.level;
    const kit = kitFor(level, boss);
    return [
      {
        name: `level ${level}, common best kit, 3 draughts`,
        level,
        attrs: attrsFor(level),
        kit,
        rarity: 'common',
        upgrade: 1,
        potions: 3,
      },
      {
        name: `level ${level}, rare best kit, 5 draughts`,
        level,
        attrs: attrsFor(level),
        kit,
        rarity: 'rare',
        upgrade: 1,
        potions: 5,
      },
      {
        name: `level ${level + 2}, rare best kit, 5 draughts`,
        level: level + 2,
        attrs: attrsFor(level + 2),
        kit: kitFor(level + 2, boss),
        rarity: 'rare',
        upgrade: 1,
        potions: 5,
      },
    ];
  }
  return [
    {
      name: 'level 15, common tier-2 kit, 3 draughts',
      level: 15,
      attrs: attrsFor(15),
      kit: KITS[2],
      rarity: 'common',
      upgrade: 0,
      potions: 3,
    },
    {
      name: 'level 15, rare tier-2 kit, 5 draughts',
      level: 15,
      attrs: attrsFor(15),
      kit: KITS[2],
      rarity: 'rare',
      upgrade: 1,
      potions: 5,
    },
    {
      name: 'level 17, rare tier-3 kit, 5 draughts',
      level: 17,
      attrs: attrsFor(17),
      kit: KITS[3],
      rarity: 'rare',
      upgrade: 2,
      potions: 5,
    },
  ];
}

/** Four characters of the raid's level, best kit, all standing at the door. */
function makeRaidGroup(raid, boss, level, rarity, potions) {
  const kit = kitFor(level, boss);
  const members = [];
  for (let i = 0; i < raid.partySize; i++) {
    members.push(
      makeCharacter({
        level,
        attrs: attrsFor(level),
        kit,
        rarity,
        upgrade: level >= 11 ? 1 : 0,
        lair: { worldId: raid.worldId, id: raid.locationId },
      }),
    );
  }
  return { members, kit, level, rarity, potions };
}

/** Form the party through the real services, so every raid rule applies. */
function formRaidParty(raid, group) {
  const party = createParty(loadCharacterOrThrow(group.members[0]), {
    maxSize: raid.partySize,
    lootRule: 'need_greed',
  });
  for (const charId of group.members.slice(1)) joinParty(loadCharacterOrThrow(charId), party.id);
  for (const charId of group.members) setReady(loadCharacterOrThrow(charId), true);
  return party.id;
}

/** A clean raid: full health, full draughts, no fight and no weekly lockout. */
function resetRaidAttempt(raid, group) {
  run('DELETE FROM party_encounters');
  run('DELETE FROM encounters');
  run('DELETE FROM raid_lockouts');
  for (const charId of group.members) {
    const stats = derivedFor(loadCharacterOrThrow(charId));
    // A member who fell woke at the world hub, so the attempt begins back at the door.
    run(
      'UPDATE characters SET hp = ?, energy = ?, stamina = ?, world_id = ?, location_id = ? WHERE id = ?',
      stats.maxHp,
      stats.maxEnergy,
      stats.maxStamina,
      raid.worldId,
      raid.locationId,
      charId,
    );
    run("DELETE FROM inventory WHERE char_id = ? AND template_id = 'greater-potion'", charId);
    if (group.potions <= 0) continue;
    const potion = generateItem('greater-potion', 'common');
    run(
      'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, NULL, ?, 0, ?)',
      potion.id,
      charId,
      JSON.stringify(potion),
      potion.templateId,
      group.potions,
      Date.now(),
    );
  }
}

/**
 * One raid attempt. Each member acts once per pass, in party order, and the
 * shared boss answers every action, so a pass is one group round. A member at
 * zero health stops acting; the party loses when nobody can act.
 */
function raidAttempt(raid, group) {
  resetRaidAttempt(raid, group);
  startRaid(group.members[0], raid.id);
  const boss = BOSS_BY_ID.get(raid.bossId);
  const lastPhase = boss?.phases[boss.phases.length - 1]?.name ?? null;
  const size = group.members.length;
  let turns = 0;
  let damage = 0;
  let dealt = 0;
  let draughts = 0;
  let lowest = Number.POSITIVE_INFINITY;
  let lastPhaseSeen = false;
  let outcome = 'timeout';
  const dead = new Set();
  const hpOf = (id) => one('SELECT hp FROM characters WHERE id = ?', id)?.hp ?? 0;
  const maxHpOf = new Map(group.members.map((id) => [id, derivedFor(loadCharacterOrThrow(id)).maxHp]));

  // Forty passes is already twice the band's ceiling; past that the fight is a loss.
  while (outcome === 'timeout' && turns < 40 * size && dead.size < size) {
    let acted = false;
    for (const charId of group.members) {
      if (dead.has(charId) || outcome === 'victory') continue;
      const before = new Map(group.members.map((id) => [id, hpOf(id)]));
      const char = loadCharacterOrThrow(charId);
      if (char.hp <= 0) {
        dead.add(charId);
        continue;
      }
      const stats = derivedFor(char);
      let action = { action: 'attack' };
      const draught = group.potions > 0 && char.hp < stats.maxHp * 0.35 ? draughtFor(charId) : null;
      if (draught) {
        action = { action: 'item', itemId: draught };
        draughts += 1;
      } else if (char.stamina >= 12) {
        action = { action: 'heavy' };
      }

      let result;
      try {
        result = performAction(charId, action);
      } catch {
        dead.add(charId);
        continue;
      }
      acted = true;
      turns += 1;
      for (const number of result.damageNumbers) {
        if (number.target !== 'player') dealt += number.amount;
      }
      // Health lost between the snapshots covers raid damage to members who did
      // not act, which their own damage numbers never mention.
      for (const [id, hp] of before) {
        const after = hpOf(id);
        if (after < hp) damage += hp - after;
        lowest = Math.min(lowest, after / (maxHpOf.get(id) ?? 1));
      }
      if (lastPhase && result.view.enemy.phaseName === lastPhase) lastPhaseSeen = true;
      if (result.outcome === 'victory') outcome = 'victory';
      else if (result.outcome === 'defeat') dead.add(charId);
    }
    if ((!acted || dead.size >= size) && outcome !== 'victory') {
      outcome = 'wipe';
      break;
    }
  }

  return {
    outcome,
    turns,
    rounds: Math.max(1, Math.round(turns / size)),
    damage,
    dealt,
    lastPhaseSeen,
    draughts,
    low: lowest,
  };
}

function runRaidProfile(raid, group, count) {
  const boss = BOSS_BY_ID.get(raid.bossId);
  formRaidParty(raid, group);
  const results = [];
  for (let i = 0; i < count; i++) results.push(raidAttempt(raid, group));
  const wins = results.filter((result) => result.outcome === 'victory');
  const stats = derivedFor(loadCharacterOrThrow(group.members[0]));
  return {
    hp: stats.maxHp,
    attack: stats.attack,
    winRate: Math.round((wins.length / results.length) * 100),
    rounds: median(results.map((result) => result.rounds)),
    damage: median(results.map((result) => Math.round(result.damage))),
    perRound: median(results.map((result) => Math.round(result.damage / Math.max(1, result.rounds)))),
    dealtPerRound: median(results.map((result) => Math.round(result.dealt / Math.max(1, result.rounds)))),
    lastPhase: Math.round((results.filter((result) => result.lastPhaseSeen).length / results.length) * 100),
    low: median(results.map((result) => Math.round(result.low * 100))),
    draughts: median(results.map((result) => result.draughts)),
    bossLevel: boss?.level ?? 0,
  };
}

function raidLine(raid, boss, row) {
  const kit = `4× lvl ${String(row.level).padStart(2)} ${row.rarity} kit${row.potions === 0 ? ', no draughts' : ''}`;
  return (
    `${boss.name.padEnd(22)} raid lvl ${String(boss.level).padStart(2)} · ${String(row.partyHp).padStart(6)} hp (four players) · ` +
    `${kit.padEnd(34)} · ` +
    `wins ${String(row.winRate).padStart(3)}% · ${String(row.rounds).padStart(2)} rounds · last phase ${String(row.lastPhase).padStart(3)}% · ` +
    `lowest ${String(row.low).padStart(3)}% · dealt ${String(row.dealtPerRound).padStart(5)}/round · took ${String(row.perRound).padStart(4)}/round each · ` +
    `${row.unprepared ? unpreparedVerdict(row) : verdict(row)}`
  );
}

/**
 * The unprepared line answers a different question from the band: how far a party
 * gets with common gear and no draughts. It is a report, not a target, but a raid
 * that such a party clears has lost its bite, so that fails the sweep.
 */
function unpreparedVerdict(row) {
  return row.winRate >= UNPREPARED_WIN_MAX ? 'clears without preparation' : 'stops here';
}

function singleRaid(raid, boss, count) {
  console.log(
    `\n${boss.name} — level ${boss.level}, ${boss.hp} solo health, ${boss.attack} attack, ${boss.defense} defense.`,
  );
  console.log(
    `Fighting as ${raid.name} with four ready characters. One round is one pass over the group; the boss answers every action.`,
  );
  console.log('Policy: draught under 35% health, heavy attack when stamina allows, basic strike otherwise.\n');
  for (const rarity of ['common', 'rare']) {
    const group = makeRaidGroup(raid, boss, boss.level, rarity, rarity === 'rare' ? 5 : 3);
    const row = runRaidProfile(raid, group, count);
    const partyHp = partyEnemyHp(boss.hp, raid.partySize);
    console.log(`party of four at level ${boss.level}, ${rarity} best kit, ${group.potions} draughts each`);
    console.log(`  player: ${row.hp} health each, ${row.attack} attack, party pool ${Math.round(partyHp)}`);
    console.log(
      `  wins ${row.winRate}% · median ${row.rounds} rounds · ${row.damage} damage taken (${row.perRound}/round) · ` +
        `last phase ${row.lastPhase}% · lowest health ${row.low}% · draughts ${row.draughts} · dealt ${row.dealtPerRound}/round`,
    );
    console.log(
      `  target: ${ROUNDS_MIN}–${ROUNDS_MAX} rounds, ${WIN_MIN}%+ wins, ${PHASE_MIN}%+ last phase — ${verdict(row)}`,
    );
  }
}

/** A shared boss has one door; a cross boss names several, so the probe uses the first. */
function sharedDoor(def) {
  return 'rendezvous' in def ? def.rendezvous[0] : { worldId: def.worldId, locationId: def.locationId };
}

/**
 * A clean shared fight: the pool is full and the character stands at the door
 * with full health, fresh draughts and no credit from an earlier attempt.
 */
function resetSharedFight(def, charId, door, potions) {
  const row = one('SELECT id FROM world_bosses WHERE id = ?', def.id);
  if (row) {
    run(
      "UPDATE world_bosses SET hp = ?, max_hp = ?, phase = 1, status = 'alive', respawn_at = 0 WHERE id = ?",
      def.maxHp,
      def.maxHp,
      def.id,
    );
  } else {
    run(
      'INSERT INTO world_bosses (id, boss_id, world_id, location_id, hp, max_hp, phase, status, spawned_at, respawn_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 0)',
      def.id,
      def.bossId,
      door.worldId,
      door.locationId,
      def.maxHp,
      def.maxHp,
      'alive',
      Date.now(),
    );
  }
  run('DELETE FROM boss_damage WHERE boss_instance = ?', def.id);
  run('DELETE FROM encounters WHERE char_id = ?', charId);
  const stats = derivedFor(loadCharacterOrThrow(charId));
  run(
    'UPDATE characters SET hp = ?, energy = ?, stamina = ?, world_id = ?, location_id = ? WHERE id = ?',
    stats.maxHp,
    stats.maxEnergy,
    stats.maxStamina,
    door.worldId,
    door.locationId,
    charId,
  );
  run("DELETE FROM inventory WHERE char_id = ? AND template_id = 'greater-potion'", charId);
  if (potions <= 0) return;
  const potion = generateItem('greater-potion', 'common');
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, NULL, ?, 0, ?)',
    potion.id,
    charId,
    JSON.stringify(potion),
    potion.templateId,
    potions,
    Date.now(),
  );
}

/**
 * One life against a shared pool. The same policy as a solo boss fight, for at
 * most the band's round ceiling; the fight ends early when the character falls.
 * The contribution is the damage the server credited to this character.
 */
function sharedAttempt(def, profile) {
  const door = sharedDoor(def);
  resetSharedFight(def, profile.charId, door, profile.potions);
  const started = startWorldBossFight(profile.charId);
  const character = loadCharacterOrThrow(profile.charId);
  let view = combatView(started.state, derivedFor(character), character);
  let rounds = 0;
  let damage = 0;
  let draughts = 0;
  let lowest = Number.POSITIVE_INFINITY;
  let outcome = 'timeout';

  while (rounds < ROUNDS_MAX) {
    const draught =
      profile.potions > 0 && view.player.hp < view.player.maxHp * 0.35 ? draughtFor(profile.charId) : null;
    let action = { action: 'attack' };
    if (draught) {
      action = { action: 'item', itemId: draught };
      draughts += 1;
    } else if (view.player.stamina >= 12) {
      action = { action: 'heavy' };
    }
    let result;
    try {
      result = performAction(profile.charId, action);
    } catch {
      break;
    }
    view = result.view;
    rounds += 1;
    for (const number of result.damageNumbers) {
      if (number.target !== 'player') damage += number.amount;
    }
    lowest = Math.min(lowest, view.player.hp / view.player.maxHp);
    if (result.outcome !== 'ongoing') {
      outcome = result.outcome;
      break;
    }
  }

  const credited =
    one('SELECT damage FROM boss_damage WHERE boss_instance = ? AND char_id = ?', def.id, profile.charId)?.damage ??
    damage;
  return { outcome, rounds, damage: credited, draughts, low: lowest };
}

function runSharedProfile(def, count) {
  const boss = BOSS_BY_ID.get(def.bossId);
  const level = boss?.level ?? 1;
  const kit = kitFor(level, boss);
  assertWearable(kit, level);
  const charId = makeCharacter({
    level,
    attrs: attrsFor(level),
    kit,
    rarity: 'rare',
    upgrade: level >= 11 ? 1 : 0,
    lair: { worldId: sharedDoor(def).worldId, id: sharedDoor(def).locationId },
  });
  const profile = { charId, potions: 5 };
  const results = [];
  for (let i = 0; i < count; i++) results.push(sharedAttempt(def, profile));
  const shares = results.map((result) => (result.damage / def.maxHp) * 100);
  const stats = derivedFor(loadCharacterOrThrow(charId));
  return {
    hp: stats.maxHp,
    attack: stats.attack,
    rounds: median(results.map((result) => result.rounds)),
    damage: median(results.map((result) => Math.round(result.damage))),
    share: Math.round(median(shares) * 10) / 10,
    low: median(results.map((result) => Math.round(result.low * 100))),
    draughts: median(results.map((result) => result.draughts)),
    level,
  };
}

/** A shared pool is right when one prepared character removes 8–14% of it. */
function shareVerdict(row) {
  if (row.share < SHARE_MIN) return 'pool too large';
  if (row.share > SHARE_MAX) return 'pool too small';
  return 'ok';
}

function sharedLine(def, boss, row) {
  return (
    `${(boss?.name ?? def.id).padEnd(22)} shared lvl ${String(row.level).padStart(2)} · ${String(def.maxHp).padStart(7)} pool · ` +
    `player ${String(row.hp).padStart(5)} hp ${String(row.attack).padStart(3)} atk · ${String(row.rounds).padStart(2)} rounds · ` +
    `${String(row.damage).padStart(5)} damage · ${String(row.share).padStart(4)}% of the pool · ` +
    `${Math.ceil(100 / Math.max(0.1, row.share))} players to clear · lowest ${String(row.low).padStart(3)}% · ${shareVerdict(row)}`
  );
}

function sharedBosses(count) {
  const rows = [];
  for (const def of [...WORLD_BOSSES, ...CROSS_BOSSES]) {
    const boss = BOSS_BY_ID.get(def.bossId);
    const row = runSharedProfile(def, count);
    rows.push({ def, row });
    console.log(sharedLine(def, boss, row));
  }
  return rows;
}

function singleShared(def, count) {
  const boss = BOSS_BY_ID.get(def.bossId);
  console.log(`\n${boss.name} — shared pool of ${def.maxHp}, level ${boss.level}.`);
  console.log(
    `One prepared character fights at the first door for at most ${ROUNDS_MAX} rounds and is paid for the damage the server credits.`,
  );
  console.log(
    `Target: ${SHARE_MIN}–${SHARE_MAX}% of the pool per character, so ${Math.ceil(100 / SHARE_MAX)}–${Math.ceil(100 / SHARE_MIN)} prepared characters clear it.\n`,
  );
  const row = runSharedProfile(def, count);
  console.log(sharedLine(def, boss, row));
  console.log(
    `  player: ${row.hp} health, ${row.attack} attack · ${row.draughts} draughts used · lowest health ${row.low}%`,
  );
}

function singleBoss(id, count) {
  // The shared ids are their own (`wb-abbot`, `xb-unwritten`), so the bare boss
  // id keeps meaning the solo door where one exists.
  const shared = [...WORLD_BOSSES, ...CROSS_BOSSES].find((entry) => entry.id === id);
  if (shared) return singleShared(shared, count);
  const boss = BOSS_BY_ID.get(id);
  if (!boss) {
    console.error(`Unknown boss: ${id}`);
    process.exit(1);
  }
  const raid = RAIDS.find((entry) => entry.bossId === id);
  if (raid) return singleRaid(raid, boss, count);
  const lair = [...LOCATION_BY_ID.values()].find((location) => location.boss === id);
  if (!lair) {
    console.error(`${id} has no location, so it cannot be fought.`);
    process.exit(1);
  }

  const profiles = singleBossProfiles(boss);

  console.log(
    `\n${boss.name} — level ${boss.level}, ${boss.hp} health, ${boss.attack} attack, ${boss.defense} defense`,
  );
  console.log('Policy: draught under 35% health, heavy attack when stamina allows, basic strike otherwise.');
  console.log('Abilities are not cast, so a full rotation wins more easily than this.\n');

  for (const profile of profiles) {
    const row = runProfile(boss, lair, profile, count);
    console.log(profile.name);
    console.log(`  player: ${row.hp} health, ${row.attack} attack, ${row.defense} defense, power ${row.power}`);
    console.log(
      `  wins ${row.winRate}% · median ${row.rounds} rounds · ${row.damage} damage taken (${row.perRound}/round) · ` +
        `last phase ${row.lastPhase}% · lowest health ${row.low}% · draughts ${row.draughts} · dealt ${row.dealtPerRound}/round`,
    );
    console.log(
      `  target: ${ROUNDS_MIN}–${ROUNDS_MAX} rounds, ${WIN_MIN}%+ wins, ${PHASE_MIN}%+ last phase — ${verdict(row)}`,
    );
  }
}

function bandBosses(count) {
  const rows = [];
  const skipped = [];
  const unprepared = [];
  console.log(
    `seed ${seed} · ${count} fights per encounter · one prepared character per boss; each raid also shows a party in common kit with no draughts`,
  );
  for (const boss of BOSSES.filter((b) => b.level <= MAX_BOSS_LEVEL)) {
    if (RAIDS.some((entry) => entry.bossId === boss.id)) continue;
    const lair = [...LOCATION_BY_ID.values()].find((location) => location.boss === boss.id);
    if (!lair) {
      skipped.push(`${boss.id}: no location`);
      continue;
    }
    const kit = kitFor(boss.level, boss);
    const profile = {
      name: `level ${boss.level}, best wearable kit, 5 draughts`,
      level: boss.level,
      attrs: attrsFor(boss.level),
      kit,
      rarity: 'rare',
      upgrade: boss.level >= 11 ? 1 : 0,
      potions: 5,
    };
    const row = runProfile(boss, lair, profile, count);
    rows.push({ boss, row });
    console.log(
      `${boss.name.padEnd(22)} lvl ${String(boss.level).padStart(2)} · ${String(boss.hp).padStart(5)} hp ${String(boss.attack).padStart(3)} atk · ` +
        `player ${String(row.hp).padStart(5)} hp ${String(row.attack).padStart(3)} atk · ` +
        `wins ${String(row.winRate).padStart(3)}% · ${String(row.rounds).padStart(2)} rounds · last phase ${String(row.lastPhase).padStart(3)}% · ` +
        `lowest ${String(row.low).padStart(3)}% · dealt ${String(row.dealtPerRound).padStart(5)}/round · took ${String(row.perRound).padStart(4)}/round · ` +
        `${verdict(row)}`,
    );
  }
  for (const raid of RAIDS) {
    const boss = BOSS_BY_ID.get(raid.bossId);
    if (!boss) {
      skipped.push(`${raid.id}: raid boss is missing from the enemy table`);
      continue;
    }
    const group = makeRaidGroup(raid, boss, boss.level, 'rare', 5);
    const row = runRaidProfile(raid, group, count);
    rows.push({ boss, row });
    console.log(
      raidLine(raid, boss, {
        ...row,
        partyHp: partyEnemyHp(boss.hp, raid.partySize),
        level: group.level,
        rarity: group.rarity,
      }),
    );
    // Same raid, same level, common kit and no draughts: where the party stops.
    const weak = makeRaidGroup(raid, boss, boss.level, 'common', 0);
    const weakRow = runRaidProfile(raid, weak, count);
    unprepared.push({ boss, row: weakRow });
    console.log(
      raidLine(raid, boss, {
        ...weakRow,
        partyHp: partyEnemyHp(boss.hp, raid.partySize),
        level: weak.level,
        rarity: weak.rarity,
        potions: 0,
        unprepared: true,
      }),
    );
  }
  const shared = sharedBosses(count);
  for (const entry of shared) rows.push({ boss: BOSS_BY_ID.get(entry.def.bossId), row: entry.row, shared: true });
  for (const line of skipped) console.log(`skipped ${line}`);
  const bad = rows.filter((entry) => (entry.shared ? shareVerdict(entry.row) !== 'ok' : verdict(entry.row) !== 'ok'));
  console.log(`\n${rows.length - bad.length}/${rows.length} bosses inside the band`);
  // The band is a gate, not a report: content that leaves it fails the run, so CI
  // catches a drift. An encounter the sweep cannot measure is a failure too.
  if (bad.length) {
    for (const entry of bad) {
      const reason = entry.shared ? shareVerdict(entry.row) : verdict(entry.row);
      const detail = entry.shared
        ? `${entry.row.share}% of the pool, band ${SHARE_MIN}–${SHARE_MAX}%`
        : `${entry.row.winRate}% wins, ${entry.row.rounds} rounds, last phase ${entry.row.lastPhase}%`;
      console.log(`Outside the band: ${entry.boss.name} — ${reason} (${detail})`);
    }
  }
  const soft = unprepared.filter((entry) => entry.row.winRate >= UNPREPARED_WIN_MAX);
  for (const entry of soft) {
    console.log(
      `Unprepared party clears ${entry.boss.name} at ${entry.row.winRate}% wins; the raid needs more pressure.`,
    );
  }
  if (skipped.length) console.log(`Unmeasured: ${skipped.join('; ')}`);
  if (bad.length || skipped.length || soft.length) {
    console.log('\nBalance failed the gate. Fix the content, or change the band and record why.');
    process.exitCode = 1;
  }
}

if (bandMode) bandBosses(fights);
else singleBoss(bossId, fights);

closeDb();
rmSync(dir, { recursive: true, force: true });
