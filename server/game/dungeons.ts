/**
 * Dungeon run state: persisted room sequences, party participation, locked
 * travel, idempotent completion payouts and the read-only DTO the client shows.
 *
 * The fight engine stays in `combat.ts`: rooms are ordinary encounters tagged
 * with their run id, and the combat transaction calls the advance/fail helpers
 * here so every state change happens once and inside that transaction.
 */
import { all, one, run as runSql, tx } from '../db.ts';
import type { Character, EnemyDef } from '../core.ts';
import { HttpError } from '../http.ts';
import { ENEMY_BY_ID } from '../content/enemies.ts';
import { LOCATION_BY_ID, WORLD_BY_ID } from '../content/worlds.ts';
import {
  DUNGEON_BY_LOCATION,
  dungeonClearReward,
  type DungeonDef,
  type DungeonRoomDef,
} from '../content/dungeons.ts';
import { grantGold, loadCharacterOrThrow, saveCharacter } from './character.ts';
import { grantXp } from './progression.ts';
import { partyForChar, type PartyView } from './party.ts';

export type DungeonRunStatus = 'active' | 'cleared' | 'abandoned' | 'defeated';

export interface DungeonRunRow {
  id: string;
  dungeon_id: string;
  world_id: string;
  party_id: string | null;
  leader_char_id: string;
  rooms_json: string;
  room_index: number;
  rooms_cleared: number;
  status: DungeonRunStatus;
  started_at: number;
  updated_at: number;
  ended_at: number | null;
  cleared_at: number | null;
}

export interface DungeonParticipantView {
  charId: string;
  name: string;
  active: boolean;
}

export interface DungeonRoomView {
  number: number;
  enemyId: string;
  name: string;
  level: number;
  hp: number;
  attack: number;
  defense: number;
  miniBoss: boolean;
}

export interface DungeonRunView {
  id: string;
  status: DungeonRunStatus;
  roomIndex: number;
  roomsCleared: number;
  totalRooms: number;
  currentRoom: DungeonRoomView | null;
  rooms: DungeonRoomView[];
  inRoom: boolean;
  paid: boolean;
  reward: { gold: number; xp: number };
  startedAt: number;
  endedAt: number | null;
  clearedAt: number | null;
  participants: DungeonParticipantView[];
}

export interface DungeonView {
  locationId: string;
  worldId: string;
  name: string;
  tier: number;
  totalRooms: number;
  miniBoss: { name: string; level: number; hp: number };
  clearReward: { gold: number; xp: number };
  rooms: DungeonRoomView[];
  active: boolean;
  canStart: boolean;
  issue: string | null;
  run: DungeonRunView | null;
}

export function parseDungeonRooms(raw: string): DungeonRoomDef[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (room): room is DungeonRoomDef =>
        Boolean(room) &&
        typeof room === 'object' &&
        typeof (room as DungeonRoomDef).enemyId === 'string' &&
        typeof (room as DungeonRoomDef).name === 'string' &&
        Number.isFinite((room as DungeonRoomDef).hp),
    );
  } catch {
    return [];
  }
}

export function loadDungeonRun(runId: string): DungeonRunRow | undefined {
  return one<DungeonRunRow>('SELECT * FROM dungeon_runs WHERE id = ?', runId);
}

export function activeRunForChar(charId: string): DungeonRunRow | undefined {
  return one<DungeonRunRow>(
    `SELECT r.* FROM dungeon_runs r
       JOIN dungeon_run_participants p ON p.run_id = r.id
      WHERE p.char_id = ? AND p.active = 1 AND r.status = 'active'
      LIMIT 1`,
    charId,
  );
}

export function latestRunForCharAt(charId: string, dungeonId: string): DungeonRunRow | undefined {
  return one<DungeonRunRow>(
    `SELECT r.* FROM dungeon_runs r
       JOIN dungeon_run_participants p ON p.run_id = r.id
      WHERE p.char_id = ? AND r.dungeon_id = ?
      ORDER BY r.started_at DESC, r.id DESC
      LIMIT 1`,
    charId,
    dungeonId,
  );
}

export function runParticipants(runId: string, onlyActive = false): DungeonParticipantView[] {
  return all<{ char_id: string; name: string; active: number }>(
    `SELECT p.char_id, c.name, p.active
       FROM dungeon_run_participants p
       JOIN characters c ON c.id = p.char_id
      WHERE p.run_id = ? AND (? = 0 OR p.active = 1)
      ORDER BY p.joined_at, c.name`,
    runId,
    onlyActive ? 1 : 0,
  ).map((row) => ({ charId: row.char_id, name: row.name, active: row.active === 1 }));
}

export function dungeonRoomEnemyDef(room: DungeonRoomDef): EnemyDef | null {
  const base = ENEMY_BY_ID.get(room.enemyId);
  if (!base) return null;
  return {
    ...base,
    name: room.name,
    level: room.level,
    hp: room.hp,
    attack: room.attack,
    defense: room.defense,
  };
}

export function dungeonForLocationId(locationId: string): DungeonDef | null {
  return DUNGEON_BY_LOCATION.get(locationId) ?? null;
}

export function runDungeonName(run: DungeonRunRow): string {
  return LOCATION_BY_ID.get(run.dungeon_id)?.name ?? run.dungeon_id;
}

function runRooms(run: DungeonRunRow): DungeonRoomDef[] {
  return parseDungeonRooms(run.rooms_json);
}

export function runProgressLabel(run: DungeonRunRow): string {
  const total = runRooms(run).length;
  const room = Math.min(total, run.room_index + 1);
  return `${runDungeonName(run)} (room ${room} of ${total})`;
}

export function clearRewardForRun(run: DungeonRunRow): { gold: number; xp: number } {
  const location = LOCATION_BY_ID.get(run.dungeon_id);
  if (!location) return { gold: 0, xp: 0 };
  const reward = dungeonClearReward(location.danger);
  return { gold: reward.gold, xp: reward.xp };
}

/** Why a character cannot start a run here, or null when every server rule is met. */
export function startIssueFor(char: Character, locationId: string, party: PartyView | null): string | null {
  const location = LOCATION_BY_ID.get(locationId);
  if (!location) return 'That place does not exist.';
  if (location.kind !== 'dungeon') return 'Dungeon runs start in a dungeon.';
  const active = activeRunForChar(char.id);
  if (active) {
    return `A dungeon run is already active: ${runProgressLabel(active)}. Abandon it before starting another.`;
  }
  if (one<{ id: string }>('SELECT id FROM encounters WHERE char_id = ?', char.id)) {
    return 'Finish the fight before starting a dungeon run.';
  }
  if (one<{ char_id: string }>('SELECT char_id FROM party_encounter_participants WHERE char_id = ?', char.id)) {
    return 'You are already in a shared fight.';
  }
  if (party) {
    if (party.leaderCharId !== char.id) return 'Only the party leader can start a dungeon run.';
    if (one<{ id: string }>('SELECT id FROM party_encounters WHERE party_id = ?', party.id)) {
      return 'Your party is already in a fight.';
    }
    for (const member of party.members) {
      const memberChar = member.charId === char.id ? char : loadCharacterOrThrow(member.charId);
      if (memberChar.locationId !== location.id) return `${memberChar.name} is not at ${location.name}.`;
      if (activeRunForChar(memberChar.id)) return `${memberChar.name} already has an active dungeon run.`;
      if (one<{ id: string }>('SELECT id FROM encounters WHERE char_id = ?', memberChar.id)) {
        return `${memberChar.name} is already in a fight.`;
      }
      if (one<{ char_id: string }>('SELECT char_id FROM party_encounter_participants WHERE char_id = ?', memberChar.id)) {
        return `${memberChar.name} is already in a shared fight.`;
      }
    }
  }
  return null;
}

/** Pay one participant's completion bonus exactly once for this run. */
function claimDungeonBonus(run: DungeonRunRow, charId: string, actor?: Character): { gold: number; xp: number } | null {
  const reward = clearRewardForRun(run);
  const now = Date.now();
  const inserted = runSql(
    `INSERT INTO dungeon_run_claims (run_id, char_id, gold, xp, claimed_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(run_id, char_id) DO NOTHING`,
    run.id,
    charId,
    reward.gold,
    reward.xp,
    now,
  );
  if (inserted.changes !== 1) return null;
  const target = actor && actor.id === charId ? actor : loadCharacterOrThrow(charId);
  const receipt = { kind: 'reward' as const, refType: 'dungeon_clear', refId: run.id };
  grantGold(target, reward.gold, receipt);
  grantXp(target, reward.xp, {
    applyTalent: false,
    eventBoost: false,
    companionBoost: false,
    ledger: receipt,
  });
  saveCharacter(target);
  return reward;
}

/**
 * Advance a run after a room victory. The last room clears the run and pays
 * every participant once; an earlier room moves the stored index forward.
 * Guards the update on the stored index so a duplicate settlement pays nothing.
 */
export function advanceDungeonAfterVictory(
  char: Character,
  runId: string,
  roomIndex: number,
): string[] {
  const run = loadDungeonRun(runId);
  if (!run || run.status !== 'active' || run.room_index !== roomIndex) return [];
  const rooms = runRooms(run);
  const room = rooms[roomIndex];
  if (!room) return [];
  const now = Date.now();
  const dungeonName = runDungeonName(run);

  if (roomIndex + 1 >= rooms.length) {
    const changed = runSql(
      `UPDATE dungeon_runs
          SET status = 'cleared', room_index = ?, rooms_cleared = ?, cleared_at = ?, ended_at = ?, updated_at = ?
        WHERE id = ? AND status = 'active' AND room_index = ?`,
      rooms.length,
      rooms.length,
      now,
      now,
      now,
      run.id,
      roomIndex,
    );
    if (changed.changes !== 1) return [];
    const participants = runParticipants(run.id, true);
    runSql('UPDATE dungeon_run_participants SET active = 0 WHERE run_id = ?', run.id);
    for (const participant of participants) {
      claimDungeonBonus(run, participant.charId, char);
    }
    const reward = clearRewardForRun(run);
    return [
      `[DUNGEON] ${room.name} falls. ${dungeonName} is cleared! Completion bonus: ${reward.gold} gold and ${reward.xp} experience, paid once per run.`,
    ];
  }

  const changed = runSql(
    `UPDATE dungeon_runs
        SET room_index = ?, rooms_cleared = ?, updated_at = ?
      WHERE id = ? AND status = 'active' AND room_index = ?`,
    roomIndex + 1,
    roomIndex + 1,
    now,
    run.id,
    roomIndex,
  );
  if (changed.changes !== 1) return [];
  const next = rooms[roomIndex + 1]!;
  return [
    `[DUNGEON] ${room.name} falls. Room ${next.index + 1} of ${rooms.length}: ${next.name}.`,
  ];
}

/** End an active run and clean up any fight rows that belong to it. */
function endRun(run: DungeonRunRow, status: 'abandoned' | 'defeated'): boolean {
  const now = Date.now();
  const changed = runSql(
    `UPDATE dungeon_runs SET status = ?, ended_at = ?, updated_at = ?
      WHERE id = ? AND status = 'active'`,
    status,
    now,
    now,
    run.id,
  );
  if (changed.changes !== 1) return false;
  const participants = runParticipants(run.id, true);
  runSql('UPDATE dungeon_run_participants SET active = 0 WHERE run_id = ?', run.id);
  const sharedIds = new Set<string>();
  for (const participant of participants) {
    const row = one<{ state_json: string }>('SELECT state_json FROM encounters WHERE char_id = ?', participant.charId);
    if (!row) continue;
    try {
      const state = JSON.parse(row.state_json) as { dungeonRunId?: string | null; partyEncounterId?: string | null };
      if (state.dungeonRunId === run.id) {
        runSql('DELETE FROM encounters WHERE char_id = ?', participant.charId);
        if (state.partyEncounterId) sharedIds.add(state.partyEncounterId);
      }
    } catch {
      /* an unreadable encounter does not keep the run alive */
    }
  }
  for (const sharedId of sharedIds) {
    runSql('DELETE FROM party_encounter_participants WHERE encounter_id = ?', sharedId);
    runSql('DELETE FROM party_encounters WHERE id = ?', sharedId);
  }
  if (run.party_id) {
    // A party run owns its shared row: no stale enemy may outlive a run.
    const fight = one<{ id: string }>('SELECT id FROM party_encounters WHERE party_id = ?', run.party_id);
    if (fight) {
      runSql('DELETE FROM party_encounter_participants WHERE encounter_id = ?', fight.id);
      runSql('DELETE FROM party_encounters WHERE id = ?', fight.id);
    }
  }
  return true;
}

/** Called by combat when the player falls: existing defeat handling also applies. */
export function failDungeonRun(char: Character, runId: string): string[] {
  const run = loadDungeonRun(runId);
  if (!run || run.status !== 'active') return [];
  const participant = one<{ char_id: string }>(
    'SELECT char_id FROM dungeon_run_participants WHERE run_id = ? AND char_id = ? AND active = 1',
    run.id,
    char.id,
  );
  if (!participant) return [];
  if (!endRun(run, 'defeated')) return [];
  return [`[DUNGEON] You fall in ${runDungeonName(run)}. The run ends in defeat.`];
}

/** Explicit exit: ends the run with no penalty beyond losing its progress. */
export function abandonDungeonRun(charId: string): { runId: string; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const run = activeRunForChar(char.id);
    if (!run) throw new HttpError(409, 'You have no active dungeon run to abandon.', 'no_dungeon_run');
    if (!endRun(run, 'abandoned')) throw new HttpError(409, 'You have no active dungeon run to abandon.', 'no_dungeon_run');
    return {
      runId: run.id,
      message: `You abandon the run in ${runDungeonName(run)}. No penalty applies.`,
    };
  });
}

/**
 * Re-claiming a cleared run is a no-op. Normal play pays the bonus at the
 * killing blow through the same claim table, so this route can only answer
 * honestly that the reward was already paid.
 */
export function claimDungeonRun(
  charId: string,
  runId?: string,
): { paid: boolean; gold: number; xp: number; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    const run = runId
      ? loadDungeonRun(runId)
      : one<DungeonRunRow>(
          `SELECT r.* FROM dungeon_runs r
             JOIN dungeon_run_participants p ON p.run_id = r.id
            WHERE p.char_id = ? AND r.status = 'cleared'
            ORDER BY r.cleared_at DESC, r.id DESC
            LIMIT 1`,
          char.id,
        );
    if (!run) throw new HttpError(404, 'No cleared dungeon run found.', 'no_dungeon_run');
    const participant = one<{ char_id: string }>(
      'SELECT char_id FROM dungeon_run_participants WHERE run_id = ? AND char_id = ?',
      run.id,
      char.id,
    );
    if (!participant) throw new HttpError(403, 'That run is not yours.', 'not_participant');
    if (run.status !== 'cleared') {
      return { paid: false, gold: 0, xp: 0, message: 'That run is not cleared yet.' };
    }
    const reward = claimDungeonBonus(run, char.id, char);
    if (!reward) {
      return { paid: false, gold: 0, xp: 0, message: 'The completion bonus for that run was already paid.' };
    }
    return {
      paid: true,
      gold: reward.gold,
      xp: reward.xp,
      message: `Completion bonus paid: ${reward.gold} gold and ${reward.xp} experience.`,
    };
  });
}

function roomViews(rooms: DungeonRoomDef[]): DungeonRoomView[] {
  return rooms.map((room) => ({
    number: room.index + 1,
    enemyId: room.enemyId,
    name: room.name,
    level: room.level,
    hp: room.hp,
    attack: room.attack,
    defense: room.defense,
    miniBoss: room.miniBoss,
  }));
}

export function dungeonViewFor(char: Character): DungeonView | null {
  const location = LOCATION_BY_ID.get(char.locationId);
  if (!location || location.kind !== 'dungeon') return null;
  const def = dungeonForLocationId(location.id);
  if (!def) return null;
  const activeRun = activeRunForChar(char.id);
  const run = activeRun ?? latestRunForCharAt(char.id, location.id);
  const party = partyForChar(char.id);
  const issue = run && run.status === 'active' ? null : startIssueFor(char, location.id, party);
  const rooms = run ? runRooms(run) : def.rooms;
  const encounter = one<{ state_json: string }>('SELECT state_json FROM encounters WHERE char_id = ?', char.id);
  let inRoom = false;
  if (run && encounter) {
    try {
      const state = JSON.parse(encounter.state_json) as { dungeonRunId?: string | null };
      inRoom = state.dungeonRunId === run.id;
    } catch {
      inRoom = false;
    }
  }
  const reward = run ? clearRewardForRun(run) : def.clearReward;
  const paid = run
    ? Boolean(
        one<{ run_id: string }>(
          'SELECT run_id FROM dungeon_run_claims WHERE run_id = ? AND char_id = ?',
          run.id,
          char.id,
        ),
      )
    : false;
  const roomList = roomViews(rooms);
  const current = run && run.status === 'active' && run.room_index < roomList.length ? roomList[run.room_index]! : null;
  const runView: DungeonRunView | null = run
    ? {
        id: run.id,
        status: run.status,
        roomIndex: run.room_index,
        roomsCleared: run.rooms_cleared,
        totalRooms: rooms.length,
        currentRoom: current,
        rooms: roomList,
        inRoom,
        paid,
        reward,
        startedAt: run.started_at,
        endedAt: run.ended_at,
        clearedAt: run.cleared_at,
        participants: runParticipants(run.id),
      }
    : null;
  return {
    locationId: location.id,
    worldId: location.worldId,
    name: location.name,
    tier: def.tier,
    totalRooms: rooms.length || def.rooms.length,
    miniBoss: def.miniBoss,
    clearReward: def.clearReward,
    rooms: roomList.length > 0 ? roomList : roomViews(def.rooms),
    active: Boolean(activeRun),
    canStart: !activeRun && issue === null,
    issue,
    run: runView,
  };
}

/** A clear reminder used by the travel refusal; names the dungeon and exit. */
export function dungeonLockMessage(runId: string): string {
  const run = loadDungeonRun(runId);
  const name = run ? runDungeonName(run) : 'this dungeon';
  return `You cannot leave ${name} while a dungeon run is active. Clear the mini-boss or abandon the run.`;
}

export function dungeonNameForRun(runId: string): string {
  const run = loadDungeonRun(runId);
  return run ? runDungeonName(run) : 'Unknown dungeon';
}

export function worldNameForDungeon(run: DungeonRunRow): string {
  return WORLD_BY_ID.get(run.world_id)?.name ?? run.world_id;
}
