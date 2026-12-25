/**
 * Shared party encounters.
 *
 * A party fights one enemy at a time: the row in `party_encounters` owns the hit
 * points, statuses, phase and telegraph, and every participant keeps their own
 * `encounters` row (their vouchers, cooldowns and log) pointing at it. That way a
 * party member's action is resolved by the same combat engine as a solo fight,
 * but everyone strikes the same pool — one player's damage is visible to the rest
 * as the enemy's health drops.
 *
 * Rewards are settled once, for the whole group, by whoever lands the killing
 * blow; every participant is paid from the same pool (`partyShares`) and the drops
 * go through loot rolls, never straight into an inventory.
 */
import { randomUUID } from 'node:crypto';
import { all, one, run, tx } from '../db.ts';
import { BOSS_BY_ID, ENEMY_BY_ID } from '../content/enemies.ts';
import { RAID_BY_ID, mendBossHealth } from '../content/raids.ts';
import { WORLD_BY_ID } from '../content/worlds.ts';
import { BLOODLINES } from '../content/species.ts';
import type { Character, CombatRewards, EncounterState, EnemyDef, ItemInstance, StatusInstance } from '../core.ts';
import { sendToChar } from '../hub.ts';
import { derivedFor, grantGold, grantTitle, loadCharacterOrThrow, saveCharacter } from './character.ts';
import { partyEnemyHp, partyShares } from './formulas.ts';
import { generateItem, rollLootTable, rollRarity } from './loot.ts';
import { enqueueRolls } from './lootroll.ts';
import { grantXp } from './progression.ts';
import { boostLootFactor } from './boost.ts';
import { progressQuestObjectives } from './quests.ts';
import { recordFactionKill } from './factionwar.ts';
import { recordBountyKill } from './bounties.ts';
import { recordFaced, recordFelled } from './ledger.ts';
import { recordRaidClear } from './raids.ts';
import { dropLuckBonus, eventModifiers } from './events.ts';
import type { PartyView } from './party.ts';

export interface SharedEnemyRow {
  id: string;
  party_id: string;
  kind: 'wild' | 'boss';
  world_id: string;
  location_id: string;
  enemy_id: string;
  hp: number;
  max_hp: number;
  phase: number;
  phase_name: string | null;
  telegraph: string | null;
  statuses_json: string;
  ability_cooldowns_json: string;
  round: number;
  log_json: string;
  /** Set when this shared fight is a four-player raid. */
  raid_id?: string | null;
  /** Health-threshold mechanics already fired for this fight. */
  mechanics_json?: string;
  created_at: number;
  updated_at: number;
}

export interface SharedFighter {
  charId: string;
  name: string;
  level: number;
  damage: number;
}

export interface SharedFight extends SharedEnemyRow {
  fighters: SharedFighter[];
}

function fightersFor(encounterId: string): SharedFighter[] {
  return all<{ char_id: string; name: string; level: number; damage: number }>(
    `SELECT p.char_id, c.name, c.level, p.damage
       FROM party_encounter_participants p
       JOIN characters c ON c.id = p.char_id
      WHERE p.encounter_id = ?
      ORDER BY p.joined_at, c.name`,
    encounterId,
  ).map((row) => ({ charId: row.char_id, name: row.name, level: row.level, damage: row.damage }));
}

export function loadSharedFight(encounterId: string): SharedEnemyRow | undefined {
  return one<SharedEnemyRow>('SELECT * FROM party_encounters WHERE id = ?', encounterId);
}

export function sharedFightForParty(partyId: string): SharedFight | null {
  const row = one<SharedEnemyRow>('SELECT * FROM party_encounters WHERE party_id = ?', partyId);
  return row ? { ...row, fighters: fightersFor(row.id) } : null;
}

export function sharedFightForChar(charId: string): SharedFight | null {
  const participant = one<{ encounter_id: string }>(
    'SELECT encounter_id FROM party_encounter_participants WHERE char_id = ?',
    charId,
  );
  if (!participant) return null;
  const row = loadSharedFight(participant.encounter_id);
  return row ? { ...row, fighters: fightersFor(row.id) } : null;
}

function membersAtLocation(partyId: string, locationId: string): number {
  return (
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM party_members m
         JOIN characters c ON c.id = m.char_id
        WHERE m.party_id = ? AND c.location_id = ?`,
      partyId,
      locationId,
    )?.n ?? 1
  );
}

export interface SharedHandle {
  id: string;
  hp: number;
  maxHp: number;
  joined: boolean;
  enemyId: string;
}

/**
 * Enter the party's shared fight, creating it at the group's size if this is the
 * first member to engage. Returns null when the party already fights somewhere
 * else — the caller then starts an ordinary solo encounter, because a fight in
 * another location is not one this character can walk into.
 */
export function enterSharedFight(
  char: Character,
  def: EnemyDef,
  kind: 'wild' | 'boss',
  party: PartyView,
): SharedHandle | null {
  const handle = tx(() => {
    const existing = one<SharedEnemyRow>('SELECT * FROM party_encounters WHERE party_id = ?', party.id);
    if (existing) {
      if (existing.location_id !== char.locationId) return null;
      run(
        `INSERT INTO party_encounter_participants (encounter_id, char_id, damage, joined_at)
         VALUES (?, ?, 0, ?) ON CONFLICT(char_id) DO NOTHING`,
        existing.id,
        char.id,
        Date.now(),
      );
      appendSharedLog(existing.id, `${char.name} joins the fight.`);
      return { id: existing.id, hp: existing.hp, maxHp: existing.max_hp, joined: true, enemyId: existing.enemy_id };
    }

    const id = randomUUID();
    const hp = partyEnemyHp(def.hp, membersAtLocation(party.id, char.locationId));
    const now = Date.now();
    run(
      `INSERT INTO party_encounters
         (id, party_id, kind, world_id, location_id, enemy_id, hp, max_hp, phase, phase_name, telegraph,
          statuses_json, ability_cooldowns_json, round, log_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, '[]', '{}', 1, ?, ?, ?)`,
      id,
      party.id,
      kind,
      char.worldId,
      char.locationId,
      def.id,
      hp,
      hp,
      BOSS_BY_ID.get(def.id)?.phases[0]?.name ?? null,
      JSON.stringify({ lines: [`${char.name} engages ${def.name}.`], total: 1 }),
      now,
      now,
    );
    run(
      'INSERT INTO party_encounter_participants (encounter_id, char_id, damage, joined_at) VALUES (?, ?, 0, ?)',
      id,
      char.id,
      now,
    );
    return { id, hp, maxHp: hp, joined: false, enemyId: def.id };
  });
  // Outside the transaction, so the group only re-reads a fight that exists.
  if (handle?.joined) notifySharedFight(handle.id, char.id);
  return handle;
}

/** Add a participant to an already-created shared fight (used by raid entry). */
export function addSharedParticipant(encounterId: string, charId: string, name: string): void {
  const inserted = run(
    `INSERT INTO party_encounter_participants (encounter_id, char_id, damage, joined_at)
     VALUES (?, ?, 0, ?) ON CONFLICT(char_id) DO NOTHING`,
    encounterId,
    charId,
    Date.now(),
  );
  if (inserted.changes > 0) appendSharedLog(encounterId, `${name} joins the raid.`);
}

/** Append to the fight's own log — the one every participant reads. */
export function parseSharedLog(raw: string): { lines: string[]; total: number } {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return { lines: parsed as string[], total: parsed.length };
    if (parsed && Array.isArray(parsed.lines)) {
      const lines = parsed.lines as string[];
      const total = typeof parsed.total === 'number' ? parsed.total : lines.length;
      return { lines, total };
    }
  } catch {
    // fall through
  }
  return { lines: [], total: 0 };
}

function appendSharedLog(encounterId: string, ...lines: string[]): void {
  const row = one<{ log_json: string }>('SELECT log_json FROM party_encounters WHERE id = ?', encounterId);
  if (!row) return;
  const parsed = parseSharedLog(row.log_json);
  const log = parsed.lines.slice();
  log.push(...lines);
  const capped = log.slice(-60);
  const newTotal = parsed.total + lines.length;
  run(
    'UPDATE party_encounters SET log_json = ?, updated_at = ? WHERE id = ?',
    JSON.stringify({ lines: capped, total: newTotal }),
    Date.now(),
    encounterId,
  );
}

/** Damage the shared pool and credit the character who caused it. */
export function damageSharedFight(encounterId: string, charId: string, amount: number): number {
  run(
    'UPDATE party_encounters SET hp = MAX(0, hp - ?), updated_at = ? WHERE id = ?',
    Math.max(0, Math.round(amount)),
    Date.now(),
    encounterId,
  );
  run(
    'UPDATE party_encounter_participants SET damage = damage + ? WHERE encounter_id = ? AND char_id = ?',
    Math.max(0, Math.round(amount)),
    encounterId,
    charId,
  );
  return one<{ hp: number }>('SELECT hp FROM party_encounters WHERE id = ?', encounterId)?.hp ?? 0;
}

const IRREGULAR_VERBS: Record<string, string> = { is: 'is', are: 'is', have: 'has', do: 'does', go: 'goes' };

function thirdPersonVerb(verb: string): string {
  const lower = verb.toLowerCase();
  const irregular = IRREGULAR_VERBS[lower];
  if (irregular) return irregular;
  if (/(?:s|x|z|ch|sh|o)$/i.test(lower)) return `${verb}es`;
  if (/[^aeiou]y$/i.test(lower)) return `${verb.slice(0, -1)}ies`;
  return `${verb}s`;
}

/**
 * Read one member's exchange as that member's. An exchange is written in the voice
 * of the character who made it, so "You strike..." is only true for them; another
 * member reads the actor's name there instead.
 */
export function thirdPerson(line: string, name: string): string {
  return (
    line
      .replace(/(^|[.!?]\s+)Your\b/g, (_match, lead: string) => `${lead}${name}'s`)
      .replace(/\bYour\b/g, 'their')
      .replace(/\byour\b/g, 'their')
      // A subject "You" takes the name and a conjugated verb; an object ("cuts off
      // your escape") is possessive and already handled above.
      .replace(
        /(^|[.!?]\s+|\u2014\s*)(?:You|you)\s+(\w+)/g,
        (_match, lead: string, verb: string) => `${lead}${name} ${thirdPersonVerb(verb)}`,
      )
  );
}

/**
 * The group's log as one member reads it: their own exchanges as "You", every
 * other member's under that member's name. Sections keep their `— Name —` header.
 */
export function sharedLogFor(log: string[], viewerName: string): string[] {
  const out: string[] = [];
  let actor: string | null = null;
  for (const line of log) {
    const header = /^\u2014 (.+) \u2014$/.exec(line);
    if (header) {
      actor = header[1]!;
      // Your own exchange needs no name above it: the words already say "You".
      if (actor === viewerName) continue;
      out.push(line);
      continue;
    }
    out.push(actor === null || actor === viewerName ? line : thirdPerson(line, actor));
  }
  return out;
}

/** Write the enemy's shared state back after a participant's exchange. */
export function persistSharedFight(
  encounterId: string,
  patch: {
    hp: number;
    phase: number;
    phaseName: string | null;
    telegraph: string | null;
    statuses: StatusInstance[];
    abilityCooldowns: Record<string, number>;
    round: number;
    actorName: string;
    /** Only this exchange's lines: the fight's log is shared, not per-member. */
    lines: string[];
  },
): void {
  // Each exchange is filed under the name of the character it happened to, and
  // `sharedLogFor` turns it around for everyone else. A run of the same name is
  // not re-labelled.
  const header = `\u2014 ${patch.actorName} \u2014`;
  const row = one<{ log_json: string }>('SELECT log_json FROM party_encounters WHERE id = ?', encounterId);
  const log = row ? (JSON.parse(row.log_json) as string[]) : [];
  if (log[log.length - 1] !== header) appendSharedLog(encounterId, header);
  // Round separators count each member's own turns; in a shared log they only
  // repeat the same round number, so the group log leaves them out.
  appendSharedLog(encounterId, ...patch.lines.filter((line) => !/^\u2014\s*Round \d+\s*\u2014$/.test(line)));
  run(
    `UPDATE party_encounters SET
       hp = MAX(0, ?), phase = ?, phase_name = ?, telegraph = ?, statuses_json = ?,
       ability_cooldowns_json = ?, round = ?, updated_at = ?
     WHERE id = ?`,
    Math.round(patch.hp),
    patch.phase,
    patch.phaseName,
    patch.telegraph,
    JSON.stringify(patch.statuses),
    JSON.stringify(patch.abilityCooldowns),
    patch.round,
    Date.now(),
    encounterId,
  );
}

export function participantsOf(encounterId: string): string[] {
  return all<{ char_id: string }>(
    'SELECT char_id FROM party_encounter_participants WHERE encounter_id = ?',
    encounterId,
  ).map((row) => row.char_id);
}

/**
 * Fire every raid mechanic whose health threshold has been reached and that has
 * not fired yet. Quake damages every participant; fortify and mend change the
 * shared boss. The returned lines belong in the acting member's combat log and
 * are also written into the shared log on the next persist.
 */
export function applyRaidMechanics(actor: Character, state: EncounterState, fight: SharedEnemyRow): string[] {
  if (!fight.raid_id || state.enemy.hp <= 0) return [];
  const raid = RAID_BY_ID.get(fight.raid_id);
  if (!raid) return [];
  const triggered = new Set<string>(JSON.parse(fight.mechanics_json ?? '[]') as string[]);
  const ratio = state.enemy.maxHp > 0 ? state.enemy.hp / state.enemy.maxHp : 0;
  const lines: string[] = [];

  for (const mechanic of raid.mechanics) {
    if (ratio > mechanic.atHp || triggered.has(mechanic.id)) continue;
    triggered.add(mechanic.id);
    lines.push(`[RAID] ${mechanic.name} — ${mechanic.line}`);

    if (mechanic.effect === 'quake') {
      for (const charId of participantsOf(fight.id)) {
        const member = charId === actor.id ? actor : loadCharacterOrThrow(charId);
        const maxHp = derivedFor(member).maxHp;
        const damage = Math.max(1, Math.round(maxHp * mechanic.value));
        member.hp = Math.max(1, member.hp - damage);
        if (member.id !== actor.id) saveCharacter(member);
        lines.push(`${member.name} takes ${damage} raid damage.`);
      }
    } else if (mechanic.effect === 'mend') {
      const before = state.enemy.hp;
      state.enemy.hp = mendBossHealth(before, state.enemy.maxHp, mechanic.value);
      lines.push(`${state.enemy.name} recovers ${state.enemy.hp - before} health.`);
    } else if (mechanic.effect === 'fortify') {
      const existing = state.enemy.statuses.find((status) => status.id === 'fortify') as
        (StatusInstance & { remaining?: number }) | undefined;
      if (existing) {
        existing.remaining = 4;
        existing.power = Math.max(existing.power ?? 0, mechanic.value);
      } else {
        state.enemy.statuses.push({
          id: 'fortify',
          name: 'Raid Fortified',
          kind: 'buff',
          rounds: 4,
          remaining: 4,
          power: mechanic.value,
          description: 'The boss braces against the next wave.',
          stacks: 1,
        } as StatusInstance & { remaining: number });
      }
      lines.push(`${state.enemy.name} gains ${Math.round(mechanic.value * 100)}% defense.`);
    }
  }

  if (lines.length > 0) {
    run(
      'UPDATE party_encounters SET mechanics_json = ?, updated_at = ? WHERE id = ?',
      JSON.stringify([...triggered]),
      Date.now(),
      fight.id,
    );
  }
  return lines;
}

/** Tell the rest of the group the shared enemy moved, so their fight stays live. */
export function notifySharedFight(encounterId: string, actorCharId: string): void {
  for (const charId of participantsOf(encounterId)) {
    if (charId === actorCharId) continue;
    sendToChar(charId, { type: 'combat', partyEncounterId: encounterId, at: Date.now() });
  }
}

function deleteEncountersFor(charIds: string[]): void {
  if (charIds.length === 0) return;
  const placeholders = charIds.map(() => '?').join(', ');
  run(`DELETE FROM encounters WHERE char_id IN (${placeholders})`, ...charIds);
}

/** Remove one character from a fight: they keep their rewards earned so far. */
export function leaveSharedFight(encounterId: string, charId: string): void {
  run('DELETE FROM party_encounter_participants WHERE encounter_id = ? AND char_id = ?', encounterId, charId);
  const left = one<{ n: number }>(
    'SELECT COUNT(*) AS n FROM party_encounter_participants WHERE encounter_id = ?',
    encounterId,
  )!.n;
  if (left === 0) run('DELETE FROM party_encounters WHERE id = ?', encounterId);
}

/** Called when a character leaves or is removed from a party mid-fight. */
export function detachFighter(partyId: string, charId: string): void {
  const fight = one<{ id: string }>('SELECT id FROM party_encounters WHERE party_id = ?', partyId);
  if (!fight) return;
  const row = one<{ state_json: string }>('SELECT state_json FROM encounters WHERE char_id = ?', charId);
  if (row) {
    const state = JSON.parse(row.state_json) as { partyEncounterId?: string | null };
    if (state.partyEncounterId === fight.id) run('DELETE FROM encounters WHERE char_id = ?', charId);
  }
  leaveSharedFight(fight.id, charId);
}

/** Called when a party disbands: no shared fight outlives the party. */
export function clearSharedFight(partyId: string): void {
  const fight = one<{ id: string }>('SELECT id FROM party_encounters WHERE party_id = ?', partyId);
  if (!fight) return;
  deleteEncountersFor(participantsOf(fight.id));
  run('DELETE FROM party_encounters WHERE id = ?', fight.id);
}

export interface PartySettlement {
  rewards: CombatRewards;
  logs: string[];
}

/**
 * Pay the whole group for one kill. Every participant is loaded, granted their
 * share, saved and credited with the quest objective; the drops become rolls
 * under the party's current rule, then the shared fight and every participant's
 * encounter row are removed and the survivors are pinged.
 */
export function settleSharedVictory(
  actor: Character,
  fight: SharedEnemyRow,
  party: PartyView,
  def: EnemyDef | undefined,
  enemyLevel: number,
): PartySettlement {
  const participants = fightersFor(fight.id);
  // Only the killing blow that actually removes the shared fight settles it.
  // A concurrent finish that arrives a moment later finds nothing to claim and
  // pays nothing, so the group is never paid twice.
  const claimed = run('DELETE FROM party_encounters WHERE id = ?', fight.id);
  if (claimed.changes !== 1) {
    return {
      rewards: { xp: 0, gold: 0, items: [], levelUps: 0, titles: [] },
      logs: ['That party fight had already been settled.'],
    };
  }
  const size = participants.length;
  const xpBase = def?.xp ?? Math.round(enemyLevel * 20);
  const goldBase = def?.gold ?? Math.round(enemyLevel * 5);
  const xp = partyShares(xpBase, size);
  const gold = partyShares(goldBase, size);
  const luck = BLOODLINES.find((b) => b.id === actor.bloodline)?.luck ?? 0;
  const modifiers = eventModifiers(fight.world_id);
  const lootLuck = luck + dropLuckBonus(modifiers);
  const eachGold = Math.round(gold.each * modifiers.gold);
  const totalGold = eachGold * size;

  const items: ItemInstance[] = [];
  if (def) {
    items.push(...rollLootTable(def.loot, lootLuck, modifiers.drops * boostLootFactor(actor.userId)));
    const boss = BOSS_BY_ID.get(def.id);
    if (boss)
      for (const guaranteed of boss.guaranteedLoot) items.push(generateItem(guaranteed, rollRarity(lootLuck, 0.35)));
  }

  let actorRewards: CombatRewards = { xp: 0, gold: 0, items: [], levelUps: 0, titles: [] };
  const receipt = { kind: 'combat' as const, refType: 'party_kill', refId: fight.id };
  const warLines: string[] = [];
  const logs: string[] = [];
  const initialEnemyName = def?.name ?? ENEMY_BY_ID.get(fight.enemy_id)?.name ?? 'the enemy';
  logs.push(
    `${initialEnemyName} falls. The party splits ${xp.total} experience and ${totalGold} gold, ${xp.each} and ${eachGold} each.`,
  );

  for (const participant of participants) {
    // The actor is already loaded by the combat transaction; reusing their object
    // keeps the rewards from being overwritten by that transaction's own save.
    const member = participant.charId === actor.id ? actor : loadCharacterOrThrow(participant.charId);
    const result = grantXp(member, xp.each, { ledger: receipt });
    grantGold(member, eachGold, receipt);
    if (result.levelUps > 0) {
      const stats = derivedFor(member);
      member.hp = Math.min(stats.maxHp, member.hp + Math.round(stats.maxHp * 0.3));
      member.energy = stats.maxEnergy;
      member.stamina = stats.maxStamina;
    }
    if (def) {
      progressQuestObjectives(member.id, BOSS_BY_ID.has(def.id) ? 'boss' : 'kill', def.id, 1);
    }
    // A shared kill credits every participant's own faction in the world where
    // the fight happened. It uses the same cap and ledger as a solo kill.
    const contribution = recordFactionKill(member, enemyLevel, fight.world_id);
    if (contribution > 0) warLines.push(`${member.name} +${contribution}`);
    // Every participant at the fight gets the bounty credit too, for the hunt
    // that names this enemy in this world.
    recordBountyKill(member, def?.id ?? fight.enemy_id, fight.world_id);

    const enemyId = def?.id ?? fight.enemy_id;
    const enemyName = def?.name ?? ENEMY_BY_ID.get(fight.enemy_id)?.name ?? 'the enemy';
    const encounterExists = one<{ ok: number }>('SELECT 1 AS ok FROM encounters WHERE char_id = ?', participant.charId);
    if (encounterExists) recordFaced(participant.charId, enemyId);
    const fell = recordFelled(participant.charId, enemyId);
    if (fell.firstFelled && participant.charId === actor.id) {
      logs.push(`First time felled: ${enemyName}.`);
    }
    for (const title of fell.milestones) {
      if (grantTitle(member, title)) {
        if (participant.charId === actor.id) logs.push(`Title earned: ${title}.`);
      }
    }
    saveCharacter(member);
    if (member.id === actor.id) {
      actorRewards = {
        xp: result.xpGained,
        gold: eachGold,
        items: [],
        levelUps: result.levelUps,
        titles: result.titles,
      };
    }
  }

  // The shared fight row was deleted above as the once-only claim, so loot
  // rolls cannot point at it; the nullable encounter link is left empty.
  const rolls = enqueueRolls(
    party.id,
    null,
    party.lootRule,
    items,
    participants.map((participant) => participant.charId),
    party.leaderCharId,
  );
  // The killer's reward card says where the drops went, so a party kill cannot
  // claim loot that is still waiting in the tray.
  actorRewards = { ...actorRewards, partyRolls: rolls.length };

  const participantsIds = participants.map((participant) => participant.charId);
  const enemyName = def?.name ?? ENEMY_BY_ID.get(fight.enemy_id)?.name ?? 'the enemy';
  if (fight.raid_id) {
    const raid = RAID_BY_ID.get(fight.raid_id);
    if (raid) {
      const clear = recordRaidClear(participantsIds, raid.id, fight.enemy_id);
      logs.push(
        `[RAID] ${raid.name} cleared. Every participant is locked until ${new Date(clear.resetAt).toISOString()}.`,
      );
    }
  }
  for (const item of items) {
    const roll = rolls.find((entry) => entry.item.name === item.name);
    logs.push(
      roll
        ? `Loot: ${item.name} (${item.rarity}) — ${party.lootRule.replace('_', ' / ')}.`
        : `Loot: ${item.name} (${item.rarity}).`,
    );
  }
  if (warLines.length > 0) {
    const worldName = WORLD_BY_ID.get(fight.world_id)?.name ?? fight.world_id;
    logs.push(`[WAR] ${worldName} contribution: ${warLines.join(', ')}.`);
  }

  deleteEncountersFor(participantsIds);
  run('DELETE FROM party_encounter_participants WHERE encounter_id = ?', fight.id);

  const lootText =
    items.length === 0
      ? `${enemyName} is down. No drops this time.`
      : `${enemyName} is down — ${items.length} drop${items.length > 1 ? 's' : ''} in the loot tray.`;
  for (const charId of participantsIds) {
    sendToChar(charId, { type: 'loot', lootText, at: Date.now() });
  }
  return { rewards: actorRewards, logs };
}
