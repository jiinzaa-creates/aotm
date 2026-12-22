/**
 * PvP arena: asynchronous defense teams, live queues, seasonal ratings, rewards
 * and the anti-farm rules around them.
 *
 * The browser never sends a roll, a stat or a result. It sends one action for
 * the current round, the server resolves it against a snapshot or another
 * player's hidden action, and every rating change, reward and pair count is
 * written in the same transaction that finishes the match.
 *
 * Async matches are interactive: the attacker plays their rounds against the
 * defender's stored tactics. Live matches hold both actions for a round and
 * resolve them together, so neither player can see the other's choice first.
 */
import { randomUUID } from 'node:crypto';
import { all, one, readAll, run, tx } from '../db.ts';
import { notify } from '../notices.ts';
import { HttpError } from '../http.ts';
import { clamp, type AbilityDef, type Character, type StatusInstance } from '../core.ts';
import { ABILITY_BY_ID } from '../content/abilities.ts';
import {
  ARENA_ANTI_FARM,
  ARENA_BRACKETS,
  ARENA_HISTORY_LIMIT,
  ARENA_LADDER_LIMIT,
  ARENA_LIMITS,
  ARENA_MATCHMAKING,
  ARENA_POLICY,
  ARENA_RATING,
  ARENA_REWARDS,
  ARENA_SEASON,
  ARENA_TACTICS_IDS,
  bracketFor,
  previousSeasonId,
  seasonIdFor,
  seasonIndex,
  seasonWindow,
  type ArenaTactics,
} from '../content/arena.ts';
import {
  derivedFor,
  knownAbilityIds,
  loadCharacter,
  loadCharacterOrThrow,
  parseItem,
  removeItem,
  saveCharacter,
} from './character.ts';
import { awardTitle, grantXp } from './progression.ts';
import { blocksConsumables, constraintOf, violatesUntaught } from './prestige.ts';
import { prestigePips } from '../content/prestige.ts';
import { isPassOnlyItem } from '../content/pass.ts';
import { sendToChar } from '../hub.ts';
import { avatarsFor, type AvatarView } from './avatar.ts';
import { awardFor } from './achievements.ts';
import { blockedPeerIds, pairBlocked } from './blocks.ts';
import { takeForm } from './forms.ts';

/* ------------------------------------------------------------------ types -- */

interface Fighter {
  charId: string;
  name: string;
  level: number;
  prestige: number;
  titles: string[];
  prestigeConstraint: string | null;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  stamina: number;
  maxStamina: number;
  attack: number;
  spellPower: number;
  defense: number;
  crit: number;
  evasion: number;
  speed: number;
  abilities: string[];
  cooldowns: Record<string, number>;
  statuses: StatusInstance[];
  guard: boolean;
  evade: boolean;
  missedTurns: number;
  potions: number;
  tactics?: ArenaTactics;
}

export type ArenaAction = 'attack' | 'heavy' | 'guard' | 'evade' | 'ability' | 'item' | 'forfeit';

export interface ArenaActionInput {
  action: ArenaAction;
  abilityId?: string;
  itemId?: string;
}

interface MatchLog {
  text: string;
  kind: 'system' | 'action' | 'damage' | 'status' | 'heal' | 'result';
}

interface MatchState {
  attacker: Fighter;
  defender: Fighter;
  round: number;
  log: MatchLog[];
  pending: { attacker?: ArenaActionInput; defender?: ArenaActionInput };
  startedAt: number;
  lastActionAt: number;
  note?: string;
}

interface MatchRow {
  id: string;
  season: string;
  mode: 'async' | 'live';
  status: 'active' | 'finished' | 'forfeit' | 'expired';
  attacker_char_id: string;
  defender_char_id: string;
  attacker_rating: number;
  defender_rating: number;
  seed: string;
  state_json: string;
  winner_char_id: string | null;
  attacker_delta: number;
  defender_delta: number;
  rated: number;
  created_at: number;
  started_at: number;
  last_action_at: number;
  turn_deadline: number;
  finished_at: number | null;
}

interface LadderRow {
  char_id: string;
  name: string;
  rating: number;
  peak: number;
  wins: number;
  losses: number;
}

interface HistoryRow {
  id: string;
  mode: 'async' | 'live';
  status: string;
  winner_char_id: string | null;
  attacker_char_id: string;
  defender_char_id: string;
  attacker_delta: number;
  defender_delta: number;
  rated: number;
  finished_at: number;
  attacker_name: string;
  defender_name: string;
}

interface RatingRow {
  char_id: string;
  season: string;
  rating: number;
  peak: number;
  wins: number;
  losses: number;
  streak: number;
  rated_matches: number;
  updated_at: number;
}

interface DefenseRow {
  char_id: string;
  season: string;
  snapshot_json: string;
  power: number;
  tactics: ArenaTactics;
  version: number;
  updated_at: number;
}

interface DefenseSnapshot {
  stats: {
    maxHp: number;
    maxEnergy: number;
    maxStamina: number;
    attack: number;
    spellPower: number;
    defense: number;
    crit: number;
    evasion: number;
    speed: number;
    power: number;
  };
  abilities: string[];
  level: number;
  tactics: ArenaTactics;
}

interface QueueEntry {
  charId: string;
  rating: number;
  since: number;
}

export interface ArenaFighterView {
  name: string;
  level: number;
  prestige: number;
  pips: ReturnType<typeof prestigePips>;
  rating: number;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  stamina: number;
  maxStamina: number;
  statuses: { id: string; name: string; kind: string; remaining: number; description: string }[];
  guard: boolean;
  evade: boolean;
  missedTurns: number;
  abilities?: {
    id: string;
    name: string;
    cost: { energy?: number; stamina?: number };
    cooldown: number;
    ready: boolean;
    element: string;
    power: number;
    heal: number;
    description: string;
  }[];
  /** Public look, so the duel shows cosmetics instead of a generic blade. */
  avatar: AvatarView | null;
}

export interface ArenaMatchView {
  id: string;
  mode: 'async' | 'live';
  status: MatchRow['status'];
  round: number;
  you: ArenaFighterView;
  opponent: ArenaFighterView;
  opponentRating: number;
  waiting: boolean;
  deadline: number;
  outcome: 'ongoing' | 'victory' | 'defeat' | 'expired';
  ratingDelta: number;
  note: string | null;
  log: MatchLog[];
  logs: MatchLog[];
  lines: MatchLog[];
  entries: MatchLog[];
  messages: MatchLog[];
  rows: MatchLog[];
  logTotal: number;
  total: number;
  totalLog: number;
  logCount: number;
  totalLines: number;
  linesTotal: number;
  totalLogLines: number;
  logLines: number;
  logShown: number;
  shownLog: number;
  logCap: number;
  logLimit: number;
  logPageSize: number;
  pageSize: number;
  logDropped: number;
  hiddenLines: number;
  omittedLines: number;
  truncatedBy: number;
}

export interface ArenaDefenseView {
  tactics: ArenaTactics;
  power: number;
  version: number;
  updatedAt: number;
  abilities: number;
}

export interface ArenaHistoryEntry {
  id: string;
  mode: 'async' | 'live';
  opponentName: string;
  result: 'win' | 'loss' | 'expired';
  ratingDelta: number;
  rated: boolean;
  at: number;
}

export interface ArenaLadderEntry {
  rank: number;
  name: string;
  rating: number;
  bracket: string;
  wins: number;
  losses: number;
  avatar: AvatarView;
  /** An opaque place in the order; hand it back to read the next page. */
  cursor: string;
}

export interface ArenaLadderPage {
  entries: ArenaLadderEntry[];
  total: number;
  pageSize: number;
}

export interface ArenaHistoryPage {
  entries: ArenaHistoryEntry[];
  total: number;
  pageSize: number;
}

export interface ArenaView {
  /** The server clock when this view was built, in epoch milliseconds. */
  serverNow: number;
  season: string;
  seasonLabel: string;
  seasonEndsAt: number;
  rating: number;
  peak: number;
  bracket: { id: string; label: string; color: string; title: string; min: number };
  nextBracket: { label: string; min: number } | null;
  wins: number;
  losses: number;
  streak: number;
  ratedMatches: number;
  rank: number | null;
  /** This fighter's own place, whether or not the newest ladder page holds it. */
  standing: ArenaLadderEntry | null;
  defense: ArenaDefenseView | null;
  defensesToday: number;
  defenseCap: number;
  activeMatch: ArenaMatchView | null;
  queue: { queued: boolean; since: number | null; window: number } | null;
  /** The newest page of the season ladder; older ranks are read by cursor. */
  ladder: ArenaLadderEntry[];
  ladderTotal: number;
  ladderPageSize: number;
  /** The newest page of finished bouts; older bouts are read by cursor. */
  history: ArenaHistoryEntry[];
  historyTotal: number;
  historyPageSize: number;
  seasonPayout: { season: string; rank: number; gold: number } | null;
}

/* --------------------------------------------------------------- helpers -- */

const queue = new Map<string, QueueEntry>();

function seasonNow(now = Date.now()): string {
  return seasonIdFor(now);
}

export function dayStart(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function pairKey(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

/** Small deterministic PRNG so a stored seed reproduces a stored match. */
function rngFor(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ratingRow(charId: string, season = seasonNow()): RatingRow {
  const existing = one<RatingRow>('SELECT * FROM pvp_ratings WHERE char_id = ? AND season = ?', charId, season);
  if (existing) return existing;
  // Season ids are `sN`; ordering them as strings breaks at the digit boundary
  // (s9 vs s10), so read every row and order by the numeric season index.
  const previous = all<RatingRow>('SELECT * FROM pvp_ratings WHERE char_id = ?', charId)
    .filter((row) => seasonIndex(row.season) < seasonIndex(season))
    .sort((a, b) => seasonIndex(b.season) - seasonIndex(a.season))[0];
  const rating = previous
    ? Math.max(
        ARENA_RATING.floor,
        Math.round(ARENA_RATING.start + (previous.rating - ARENA_RATING.start) * ARENA_SEASON.softResetFactor),
      )
    : ARENA_RATING.start;
  run(
    'INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at) VALUES (?, ?, ?, ?, 0, 0, 0, 0, ?)',
    charId,
    season,
    rating,
    rating,
    Date.now(),
  );
  return one<RatingRow>('SELECT * FROM pvp_ratings WHERE char_id = ? AND season = ?', charId, season)!;
}

export function ratingFor(charId: string, season = seasonNow()): number {
  return ratingRow(charId, season).rating;
}

/** Elo with a K that narrows as a player becomes established. */
export function applyRating(
  winnerRating: number,
  loserRating: number,
  winnerMatches: number,
  pairMultiplier: number,
  guildmate: boolean,
): number {
  const k =
    winnerMatches < ARENA_RATING.establishedAt
      ? ARENA_RATING.provisionalK
      : winnerMatches < ARENA_RATING.veteranAt
        ? ARENA_RATING.establishedK
        : ARENA_RATING.veteranK;
  const expected = 1 / (1 + Math.pow(10, (loserRating - winnerRating) / 400));
  const raw = k * (1 - expected) * pairMultiplier * (guildmate ? ARENA_ANTI_FARM.guildmateRatingMultiplier : 1);
  return clamp(Math.round(raw), 1, ARENA_RATING.maxDelta);
}

function pairMultiplier(season: string, a: string, b: string, now = Date.now()): number {
  const [lo, hi] = pairKey(a, b);
  const row = one<{ rated_matches: number }>(
    'SELECT rated_matches FROM pvp_pair_history WHERE season = ? AND char_lo = ? AND char_hi = ?',
    season,
    lo,
    hi,
  );
  if (!row) return 1;
  const recent = one<{ rated_matches: number }>(
    'SELECT rated_matches FROM pvp_pair_history WHERE season = ? AND char_lo = ? AND char_hi = ? AND last_match_at >= ?',
    season,
    lo,
    hi,
    now - ARENA_ANTI_FARM.windowMs,
  );
  const count = recent?.rated_matches ?? 0;
  if (count < ARENA_ANTI_FARM.fullValueMatches) return 1;
  if (count < ARENA_ANTI_FARM.partialValueMatches) return ARENA_ANTI_FARM.partialMultiplier;
  return 0;
}

function sameGuild(a: string, b: string): boolean {
  const row = one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM guild_members ga
     JOIN guild_members gb ON gb.guild_id = ga.guild_id
     WHERE ga.char_id = ? AND gb.char_id = ?`,
    a,
    b,
  );
  return (row?.n ?? 0) > 0;
}

function defenseCountToday(charId: string, now = Date.now()): number {
  const row = one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM pvp_matches
     WHERE defender_char_id = ? AND mode = 'async' AND rated = 1
       AND status IN ('finished', 'forfeit') AND finished_at >= ?`,
    charId,
    dayStart(now),
  );
  return row?.n ?? 0;
}

function defenseRow(charId: string, season = seasonNow()): DefenseRow | undefined {
  return one<DefenseRow>('SELECT * FROM pvp_defense_teams WHERE char_id = ? AND season = ?', charId, season);
}

function fighterFromCharacter(char: Character): Fighter {
  const stats = derivedFor(char);
  const abilities = knownAbilityIds(char.id).filter((id) => ABILITY_BY_ID.has(id));
  return {
    charId: char.id,
    name: char.name,
    level: char.level,
    prestige: char.prestige,
    titles: Array.isArray(char.titles) ? char.titles : [],
    prestigeConstraint: char.prestigeConstraint ?? null,
    hp: stats.maxHp,
    maxHp: stats.maxHp,
    energy: stats.maxEnergy,
    maxEnergy: stats.maxEnergy,
    stamina: stats.maxStamina,
    maxStamina: stats.maxStamina,
    attack: stats.attack,
    spellPower: stats.spellPower,
    defense: stats.defense,
    crit: stats.crit,
    evasion: stats.evasion,
    speed: stats.speed,
    abilities,
    cooldowns: {},
    statuses: [],
    guard: false,
    evade: false,
    missedTurns: 0,
    potions: 2,
  };
}

function fighterFromDefense(row: DefenseRow, char: Character): Fighter {
  const snapshot = JSON.parse(row.snapshot_json) as DefenseSnapshot;
  return {
    charId: char.id,
    name: char.name,
    level: snapshot.level,
    prestige: char.prestige,
    titles: Array.isArray(char.titles) ? char.titles : [],
    prestigeConstraint: char.prestigeConstraint ?? null,
    hp: snapshot.stats.maxHp,
    maxHp: snapshot.stats.maxHp,
    energy: snapshot.stats.maxEnergy,
    maxEnergy: snapshot.stats.maxEnergy,
    stamina: snapshot.stats.maxStamina,
    maxStamina: snapshot.stats.maxStamina,
    attack: snapshot.stats.attack,
    spellPower: snapshot.stats.spellPower,
    defense: snapshot.stats.defense,
    crit: snapshot.stats.crit,
    evasion: snapshot.stats.evasion,
    speed: snapshot.stats.speed,
    abilities: snapshot.abilities,
    cooldowns: {},
    statuses: [],
    guard: false,
    evade: false,
    missedTurns: 0,
    potions: 2,
    tactics: snapshot.tactics,
  };
}

function fighterView(fighter: Fighter, rating: number, self: boolean, avatar: AvatarView | null): ArenaFighterView {
  return {
    name: fighter.name,
    avatar,
    level: fighter.level,
    prestige: fighter.prestige,
    pips: prestigePips(fighter.prestige, fighter.titles, fighter.prestigeConstraint),
    rating,
    hp: Math.max(0, Math.round(fighter.hp)),
    maxHp: fighter.maxHp,
    energy: Math.round(fighter.energy),
    maxEnergy: fighter.maxEnergy,
    stamina: Math.round(fighter.stamina),
    maxStamina: fighter.maxStamina,
    statuses: fighter.statuses.map((status) => ({
      id: status.id,
      name: status.name,
      kind: status.kind,
      remaining: status.rounds,
      description: status.description,
    })),
    guard: fighter.guard,
    evade: fighter.evade,
    missedTurns: fighter.missedTurns,
    abilities: self
      ? fighter.abilities
          .map((id) => ABILITY_BY_ID.get(id))
          .filter((ability): ability is AbilityDef => Boolean(ability))
          .map((ability) => ({
            id: ability.id,
            name: ability.name,
            cost: ability.cost,
            cooldown: ability.cooldown,
            ready: (fighter.cooldowns[ability.id] ?? 0) <= 0,
            element: ability.element,
            power: ability.power,
            heal: ability.heal ?? 0,
            description: ability.heal
              ? `${ability.description} In the arena, each point of spell power increases this healing by 1%.`
              : ability.description,
          }))
      : undefined,
  };
}

function sideFor(match: MatchRow, charId: string): 'attacker' | 'defender' {
  if (match.attacker_char_id === charId) return 'attacker';
  if (match.defender_char_id === charId) return 'defender';
  throw new HttpError(404, 'That match is not yours.', 'not_your_match');
}

function matchView(match: MatchRow, charId: string, state: MatchState): ArenaMatchView {
  const side = sideFor(match, charId);
  const rating = side === 'attacker' ? match.attacker_rating : match.defender_rating;
  const opponentRating = side === 'attacker' ? match.defender_rating : match.attacker_rating;
  const you = state[side];
  const opponent = state[side === 'attacker' ? 'defender' : 'attacker'];
  const avatars = avatarsFor([you.charId, opponent.charId]);
  const outcome: ArenaMatchView['outcome'] =
    match.status === 'active'
      ? 'ongoing'
      : match.status === 'expired'
        ? 'expired'
        : match.winner_char_id === charId
          ? 'victory'
          : 'defeat';
  const _view = {
    id: match.id,
    mode: match.mode,
    status: match.status,
    round: state.round,
    you: fighterView(you, rating, true, avatars.get(you.charId) ?? null),
    opponent: fighterView(opponent, opponentRating, false, avatars.get(opponent.charId) ?? null),
    opponentRating,
    waiting:
      match.status === 'active' &&
      Boolean(state.pending[side]) &&
      !state.pending[side === 'attacker' ? 'defender' : 'attacker'],
    deadline: match.turn_deadline,
    outcome,
    ratingDelta: side === 'attacker' ? match.attacker_delta : match.defender_delta,
    note: state.note ?? null,
    log: state.log.slice(-60),
  };
  const view: any = _view;
  const _log = view.log;
  const _total = state.log.length;
  view.logs = _log;
  view.lines = _log;
  view.entries = _log;
  view.messages = _log;
  view.rows = _log;
  view.logTotal = _total;
  view.total = _total;
  view.totalLog = _total;
  view.logCount = _total;
  view.totalLines = _total;
  view.linesTotal = _total;
  view.totalLogLines = _total;
  view.logLines = _total;
  view.logShown = _log.length;
  view.shownLog = _log.length;
  view.logCap = 60;
  view.logLimit = 60;
  view.logPageSize = 60;
  view.pageSize = 60;
  view.logDropped = Math.max(0, _total - _log.length);
  view.hiddenLines = Math.max(0, _total - _log.length);
  view.omittedLines = Math.max(0, _total - _log.length);
  view.truncatedBy = Math.max(0, _total - _log.length);
  return view as ArenaMatchView;
}

function matchRow(id: string): MatchRow | undefined {
  return one<MatchRow>('SELECT * FROM pvp_matches WHERE id = ?', id);
}

function activeMatchFor(charId: string): MatchRow | undefined {
  return one<MatchRow>(
    "SELECT * FROM pvp_matches WHERE status = 'active' AND (attacker_char_id = ? OR defender_char_id = ?) ORDER BY started_at DESC LIMIT 1",
    charId,
    charId,
  );
}

function requireActiveMatch(charId: string, matchId?: string): MatchRow {
  const row = matchId
    ? one<MatchRow>("SELECT * FROM pvp_matches WHERE id = ? AND status = 'active'", matchId)
    : activeMatchFor(charId);
  if (!row) throw new HttpError(409, 'You have no active arena match.', 'no_match');
  sideFor(row, charId);
  return row;
}

/* ---------------------------------------------------------------- damage -- */

function outgoing(fighter: Fighter): number {
  let mult = 1;
  for (const status of fighter.statuses) {
    if (status.id === 'surge' || status.id === 'bloodlust' || status.id === 'ascension') {
      mult += status.power ?? 0.2;
    }
    if (status.id === 'weaken') mult -= status.power ?? 0.25;
  }
  return Math.max(0.1, mult);
}

function incoming(fighter: Fighter): number {
  let mult = 1;
  for (const status of fighter.statuses) {
    if (status.id === 'fortify') mult += status.power ?? 0.4;
    if (status.id === 'mark') mult += status.power ?? 0.15;
  }
  return mult;
}

// A ward is a finite pool: absorb damage up to its remaining strength and fall
// away when depleted. Returns the damage that still reaches health.
function absorbWithShield(fighter: Fighter, state: MatchState, damage: number): number {
  if (damage <= 0) return 0;
  let remaining = damage;
  for (const status of fighter.statuses) {
    if (status.id === 'shield' && status.kind === 'buff' && (status.power ?? 0) > 0 && remaining > 0) {
      const pool = status.power ?? 0;
      const absorbed = Math.min(pool, remaining);
      status.power = pool - absorbed;
      remaining -= absorbed;
      state.log.push({ text: `${fighter.name}'s ward absorbs ${absorbed} damage.`, kind: 'status' });
    }
  }
  fighter.statuses = fighter.statuses.filter((status) => !(status.id === 'shield' && (status.power ?? 0) <= 0));
  return remaining;
}

function strike(
  state: MatchState,
  attacker: Fighter,
  defender: Fighter,
  base: number,
  opts: { heavy?: boolean; element?: string; crit?: boolean; label: string },
): void {
  const rng = rngFor(`${attacker.charId}:${state.round}:${opts.label}:${defender.hp}`);
  const evadeBonus = defender.evade ? 0.25 : 0;
  // Evasion is uncapped: a high enough value means nothing lands. No floor and no ceiling.
  const hitChance = 0.93 - defender.evasion - evadeBonus;
  if (rng() > hitChance) {
    state.log.push({ text: `${attacker.name} ${opts.label}, but ${defender.name} slips aside.`, kind: 'action' });
    return;
  }
  const crit = Boolean(opts.crit) && rng() < attacker.crit;
  const defense = Math.max(0, defender.defense) * (defender.guard ? 1.6 : 1);
  const mitigation = 100 / (100 + defense * 1.6);
  const damage = Math.max(
    1,
    Math.round(
      base * outgoing(attacker) * mitigation * incoming(defender) * (defender.guard ? 0.5 : 1) * (crit ? 1.75 : 1),
    ),
  );
  const dealt = absorbWithShield(defender, state, damage);
  if (dealt <= 0) {
    state.log.push({ text: `${attacker.name} ${opts.label}, but ${defender.name}'s ward holds.`, kind: 'status' });
    return;
  }
  defender.hp = Math.max(0, defender.hp - dealt);
  state.log.push({
    text: `${attacker.name} ${opts.label} ${defender.name} for ${dealt}${crit ? ' (critical)' : ''}.`,
    kind: 'damage',
  });
}

function tickStatuses(fighter: Fighter, state: MatchState): void {
  for (const status of fighter.statuses) {
    if (status.kind === 'dot') {
      const damage = absorbWithShield(fighter, state, Math.max(1, status.damage ?? 5));
      if (damage > 0) {
        fighter.hp = Math.max(0, fighter.hp - damage);
        state.log.push({ text: `${fighter.name} suffers ${damage} from ${status.name}.`, kind: 'status' });
      }
    }
    if (status.id === 'regen') {
      const healed = Math.min(fighter.maxHp - fighter.hp, status.power ?? 20);
      if (healed > 0) {
        fighter.hp += healed;
        state.log.push({ text: `${fighter.name} recovers ${healed} health.`, kind: 'heal' });
      }
    }
    status.rounds -= 1;
  }
  fighter.statuses = fighter.statuses.filter((status) => status.rounds > 0);
}

function applyAbility(state: MatchState, actor: Fighter, target: Fighter, ability: AbilityDef): void {
  if ((actor.cooldowns[ability.id] ?? 0) > 0) {
    throw new HttpError(409, `${ability.name} is still recovering.`, 'ability_cooldown');
  }
  const energy = ability.cost.energy ?? 0;
  const stamina = ability.cost.stamina ?? 0;
  if (actor.energy < energy) throw new HttpError(409, 'Not enough energy.', 'insufficient_energy');
  if (actor.stamina < stamina) throw new HttpError(409, 'Not enough stamina.', 'insufficient_stamina');
  actor.energy -= energy;
  actor.stamina -= stamina;
  actor.cooldowns[ability.id] = ability.cooldown + 1;
  if (ability.power > 0) {
    const base =
      (ability.physical ? actor.attack : actor.spellPower) * (1 + ability.coeff * 0.15) + ability.power * ability.coeff;
    strike(state, actor, target, base, { label: `unleashes ${ability.name} on`, element: ability.element });
  } else if (ability.heal) {
    const healed = Math.min(actor.maxHp - actor.hp, Math.round(actor.maxHp * ability.heal * (1 + actor.spellPower / 100)));
    actor.hp += healed;
    state.log.push({ text: `${actor.name} weaves ${ability.name} and recovers ${healed} health.`, kind: 'heal' });
  }
  for (const statusDef of [ability.status, ability.selfStatus]) {
    if (!statusDef) continue;
    const holder = statusDef === ability.selfStatus ? actor : target;
    const form = takeForm(holder.statuses, statusDef, holder.name, (text) =>
      state.log.push({ text, kind: 'status' }),
    );
    if (form === 'renewed') continue;
    if (form === 'new') {
      holder.statuses.push({ ...statusDef, stacks: 1 });
      state.log.push({ text: `${holder.name} is ${statusDef.name}.`, kind: 'status' });
      continue;
    }
    const existing = holder.statuses.find((status) => status.id === statusDef.id);
    if (existing) {
      if (statusDef.id === 'shield') {
        existing.rounds = Math.max(existing.rounds, statusDef.rounds);
        existing.power = Math.max(existing.power ?? 0, statusDef.power ?? 0);
        state.log.push({ text: `${holder.name}'s ward is renewed.`, kind: 'status' });
        continue;
      }
      existing.rounds = statusDef.rounds;
    } else {
      holder.statuses.push({ ...statusDef, stacks: 1 });
    }
    state.log.push({ text: `${holder.name} is ${statusDef.name}.`, kind: 'status' });
  }
}

function usePotion(state: MatchState, actor: Fighter, itemId: string | undefined): void {
  if (!itemId) throw new HttpError(400, 'Choose a potion.', 'bad_input');
  const row = one<{ id: string; item_json: string; kept: number }>(
    'SELECT id, item_json, kept FROM inventory WHERE id = ? AND char_id = ? AND listed = 0',
    itemId,
    actor.charId,
  );
  if (!row) throw new HttpError(404, 'That item is not in your bag.', 'no_item');
  const item = parseItem(row.item_json);
  if (actor.level < item.minLevel) throw new HttpError(400, `Requires level ${item.minLevel}.`, 'low_level');
  if (row.kept) throw new HttpError(400, "You've marked this as kept. Unmark it first if you mean to use it.", 'kept');
  if (isPassOnlyItem(item.templateId)) throw new HttpError(400, 'A season reward stays with the account that earned it.', 'not_sellable');
  if (item.kind !== 'consumable' || !item.effect?.heal) {
    throw new HttpError(400, 'That is not a healing consumable.', 'not_consumable');
  }
  // Drinking at full health would waste the draught. Refuse before the item is
  // removed, so a refused action leaves the bag and the round untouched.
  if (actor.hp >= actor.maxHp) {
    throw new HttpError(400, 'You are already at full health.', 'no_effect');
  }
  if (!removeItem(actor.charId, itemId, 1, { kind: 'combat', refType: 'arena_item_use', refId: item.kind })) {
    throw new HttpError(409, 'That item just moved.', 'no_item');
  }
  const healed = Math.min(actor.maxHp - actor.hp, item.effect.heal);
  actor.hp += healed;
  state.log.push({ text: `${actor.name} drinks ${item.name} and recovers ${healed} health.`, kind: 'heal' });
}

function performFighterAction(state: MatchState, actor: Fighter, target: Fighter, input: ArenaActionInput): void {
  switch (input.action) {
    case 'attack':
      strike(state, actor, target, actor.attack, { label: 'strikes' });
      return;
    case 'heavy': {
      if (actor.stamina < 12) throw new HttpError(409, 'Not enough stamina for a heavy blow.', 'insufficient_stamina');
      actor.stamina -= 12;
      strike(state, actor, target, actor.attack * 1.45, { heavy: true, label: 'drives a heavy blow into' });
      return;
    }
    case 'guard':
      actor.guard = true;
      actor.energy = Math.min(actor.maxEnergy, actor.energy + 5);
      state.log.push({ text: `${actor.name} sets a guard.`, kind: 'action' });
      return;
    case 'evade':
      actor.evade = true;
      actor.stamina = Math.min(actor.maxStamina, actor.stamina + 8);
      state.log.push({ text: `${actor.name} circles, ready to slip away.`, kind: 'action' });
      return;
    case 'ability': {
      const ability = input.abilityId ? ABILITY_BY_ID.get(input.abilityId) : undefined;
      if (!ability) throw new HttpError(404, 'No such art.', 'no_ability');
      if (!actor.abilities.includes(ability.id))
        throw new HttpError(403, 'You have not learned that art.', 'not_learned');
      const vow = constraintOf(actor.charId);
      if (violatesUntaught(vow.constraint, vow.level, ability)) {
        throw new HttpError(403, 'Untaught: that art is locked until its level is earned again.', 'constraint_vow');
      }
      applyAbility(state, actor, target, ability);
      return;
    }
    case 'item': {
      if (blocksConsumables(constraintOf(actor.charId).constraint)) {
        throw new HttpError(403, 'Ascetic: no potion can be drunk while the vow holds.', 'constraint_vow');
      }
      usePotion(state, actor, input.itemId);
      return;
    }
    case 'forfeit':
      throw new HttpError(400, 'Use the forfeit action to leave a match.', 'bad_input');
    default:
      throw new HttpError(400, 'That is not an arena action.', 'bad_input');
  }
}

/* ------------------------------------------------------------ defense AI -- */

// Known asymmetry, recorded rather than rebalanced: the defense AI heals from a
// reserve counter (`defender.potions`) that is not backed by any inventory row,
// and it returns a guard as its action after drinking, so it heals and guards in
// the same round while a player's item action uses the whole turn. Changing that
// is a balance decision for a later batch, not a QoL fix.
function chooseAiAction(state: MatchState, defender: Fighter): ArenaActionInput {
  const tactics = defender.tactics ?? 'balanced';
  const policy = ARENA_POLICY[tactics];
  const ratio = defender.hp / defender.maxHp;
  if (ratio <= policy.potionBelow && defender.potions > 0) {
    defender.potions -= 1;
    const healed = Math.min(defender.maxHp - defender.hp, Math.round(defender.maxHp * 0.35));
    defender.hp += healed;
    state.log.push({ text: `${defender.name} drinks a reserve draught and recovers ${healed} health.`, kind: 'heal' });
    return { action: 'guard' };
  }
  if (ratio <= policy.guardBelow) return { action: 'guard' };

  const ready = defender.abilities
    .map((id) => ABILITY_BY_ID.get(id))
    .filter((ability): ability is AbilityDef => Boolean(ability))
    .filter((ability) => ability.power > 0 && (defender.cooldowns[ability.id] ?? 0) <= 0)
    .filter(
      (ability) => defender.energy >= (ability.cost.energy ?? 0) && defender.stamina >= (ability.cost.stamina ?? 0),
    )
    .sort((a, b) => b.power - a.power);
  const rng = rngFor(`${defender.charId}:${state.round}:policy`);
  if (ready.length > 0 && rng() < policy.abilityBias) {
    return { action: 'ability', abilityId: ready[0]!.id };
  }
  if (defender.stamina >= 12 && policy.preferHeavy) return { action: 'heavy' };
  return { action: 'attack' };
}

/* ----------------------------------------------------------- match setup -- */

function snapshotDefense(char: Character, tactics: ArenaTactics): DefenseSnapshot {
  const stats = derivedFor(char);
  return {
    level: char.level,
    tactics,
    abilities: knownAbilityIds(char.id).filter((id) => ABILITY_BY_ID.has(id)),
    stats: {
      maxHp: stats.maxHp,
      maxEnergy: stats.maxEnergy,
      maxStamina: stats.maxStamina,
      attack: stats.attack,
      spellPower: stats.spellPower,
      defense: stats.defense,
      crit: stats.crit,
      evasion: stats.evasion,
      speed: stats.speed,
      power: stats.power,
    },
  };
}

export function setDefense(char: Character, input: { tactics?: string; refresh?: boolean }): ArenaView {
  const tactics = (input.tactics ?? 'balanced') as ArenaTactics;
  if (!ARENA_TACTICS_IDS.includes(tactics)) throw new HttpError(400, 'Unknown tactics.', 'bad_tactics');
  if (activeMatchFor(char.id)) throw new HttpError(409, 'Finish your match before changing defense.', 'match_active');
  const season = seasonNow();
  const existing = defenseRow(char.id, season);
  if (existing && input.refresh !== true) {
    run('UPDATE pvp_defense_teams SET tactics = ?, updated_at = ? WHERE char_id = ?', tactics, Date.now(), char.id);
  } else {
    const snapshot = snapshotDefense(char, tactics);
    run(
      `INSERT INTO pvp_defense_teams (char_id, season, snapshot_json, power, tactics, version, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(char_id) DO UPDATE SET
         season = excluded.season, snapshot_json = excluded.snapshot_json, power = excluded.power,
         tactics = excluded.tactics, version = pvp_defense_teams.version + 1, updated_at = excluded.updated_at`,
      char.id,
      season,
      JSON.stringify(snapshot),
      snapshot.stats.power,
      tactics,
      Date.now(),
    );
  }
  return arenaView(char);
}

export function pickAsyncOpponent(char: Character, rating: number): { row: DefenseRow; char: Character } {
  const candidates = all<{ char_id: string; power: number; rating: number }>(
    `SELECT d.char_id, d.power, r.rating
     FROM pvp_defense_teams d
     JOIN pvp_ratings r ON r.char_id = d.char_id AND r.season = d.season
     JOIN characters c ON c.id = d.char_id
     WHERE d.season = ? AND d.char_id <> ? AND c.user_id <> ?
       AND NOT EXISTS (
         SELECT 1 FROM pvp_matches m
         WHERE m.status = 'active' AND (m.attacker_char_id = d.char_id OR m.defender_char_id = d.char_id)
       )
       AND NOT EXISTS (
         SELECT 1 FROM friendships f
         WHERE f.status = 'blocked'
           AND (
             (f.requester_char_id = ? AND f.addressee_char_id = d.char_id)
             OR (f.requester_char_id = d.char_id AND f.addressee_char_id = ?)
           )
       )
     ORDER BY ABS(r.rating - ?) ASC, r.char_id ASC
     LIMIT 12`,
    seasonNow(),
    char.id,
    char.userId,
    char.id,
    char.id,
    rating,
  );
  const window =
    candidates.length > 0 && Math.abs(candidates[0]!.rating - rating) <= ARENA_MATCHMAKING.asyncWindow
      ? ARENA_MATCHMAKING.asyncWindow
      : ARENA_MATCHMAKING.asyncWideWindow;
  for (const candidate of candidates) {
    if (Math.abs(candidate.rating - rating) > window) continue;
    const row = defenseRow(candidate.char_id);
    const opponent = loadCharacter(candidate.char_id);
    if (row && opponent) return { row, char: opponent };
  }
  throw new HttpError(409, 'No defense team is close enough yet — the ladder is still forming.', 'no_opponent');
}

export function startAsyncMatch(char: Character): ArenaMatchView {
  if (activeMatchFor(char.id)) throw new HttpError(409, 'You already have an arena match.', 'match_active');
  const season = seasonNow();
  const rating = ratingRow(char.id, season).rating;
  const opponent = pickAsyncOpponent(char, rating);
  const attacker = fighterFromCharacter(char);
  const defender = fighterFromDefense(opponent.row, opponent.char);
  const state: MatchState = {
    attacker,
    defender,
    round: 0,
    log: [
      {
        text: `The arena accepts ${char.name} (${rating}) against ${opponent.char.name}'s defense (${opponent.row.power} power).`,
        kind: 'system',
      },
    ],
    pending: {},
    startedAt: Date.now(),
    lastActionAt: Date.now(),
  };
  const id = randomUUID();
  const now = Date.now();
  try {
    run(
      `INSERT INTO pvp_matches
         (id, season, mode, status, attacker_char_id, defender_char_id, attacker_rating, defender_rating,
          seed, state_json, rated, created_at, started_at, last_action_at, turn_deadline)
       VALUES (?, ?, 'async', 'active', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      id,
      season,
      char.id,
      opponent.char.id,
      rating,
      ratingRow(opponent.char.id, season).rating,
      randomUUID(),
      JSON.stringify(state),
      now,
      now,
      now,
      now + ARENA_LIMITS.asyncTtlMs,
    );
  } catch (err) {
    // The partial unique index is the concurrency guard: the chosen defender
    // may have entered a live match between selection and insert.
    if (err instanceof Error && /UNIQUE constraint failed/.test(err.message)) {
      throw new HttpError(409, 'That defense just entered another match. Try again.', 'no_opponent');
    }
    throw err;
  }
  return matchView(matchRow(id)!, char.id, state);
}

function createLiveMatch(a: Character, b: Character): MatchRow {
  const season = seasonNow();
  const ratingA = ratingRow(a.id, season).rating;
  const ratingB = ratingRow(b.id, season).rating;
  const state: MatchState = {
    attacker: fighterFromCharacter(a),
    defender: fighterFromCharacter(b),
    round: 0,
    log: [{ text: `${a.name} and ${b.name} step into the same arena.`, kind: 'system' }],
    pending: {},
    startedAt: Date.now(),
    lastActionAt: Date.now(),
  };
  const id = randomUUID();
  const now = Date.now();
  run(
    `INSERT INTO pvp_matches
       (id, season, mode, status, attacker_char_id, defender_char_id, attacker_rating, defender_rating,
        seed, state_json, rated, created_at, started_at, last_action_at, turn_deadline)
     VALUES (?, ?, 'live', 'active', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
    id,
    season,
    a.id,
    b.id,
    ratingA,
    ratingB,
    randomUUID(),
    JSON.stringify(state),
    now,
    now,
    now,
    now + ARENA_LIMITS.turnMs,
  );
  return matchRow(id)!;
}

/* --------------------------------------------------------------- rewards -- */

function credit(
  char: Character,
  matchId: string,
  kind: 'match' | 'defense' | 'season',
  gold: number,
  xp: number,
): void {
  if (gold <= 0 && xp <= 0) return;
  tx(() => {
  const existing = one<{ match_id: string }>(
    'SELECT match_id FROM pvp_payouts WHERE match_id = ? AND char_id = ? AND kind = ?',
    matchId,
    char.id,
    kind,
  );
  if (existing) return;
  run(
    'INSERT INTO pvp_payouts (match_id, char_id, kind, gold, xp, paid_at) VALUES (?, ?, ?, ?, ?, ?)',
    matchId,
    char.id,
    kind,
    gold,
    xp,
    Date.now(),
  );
  if (gold > 0) {
    run('UPDATE characters SET gold = gold + ? WHERE id = ?', gold, char.id);
    char.gold += gold;
    run(
      `INSERT INTO player_transactions (id, char_id, kind, currency, amount, balance_after, ref_type, ref_id, at)
       VALUES (?, ?, 'reward', 'gold', ?, ?, 'arena', ?, ?)`,
      randomUUID(),
      char.id,
      gold,
      char.gold,
      matchId,
      Date.now(),
    );
  }
  if (xp > 0) {
    const gained = grantXp(char, xp).xpGained;
    run(
      `INSERT INTO player_transactions (id, char_id, kind, currency, amount, balance_after, ref_type, ref_id, at)
       VALUES (?, ?, 'reward', 'xp', ?, ?, 'arena', ?, ?)`,
      randomUUID(),
      char.id,
      gained,
      char.xp,
      matchId,
      Date.now(),
    );
  }
  saveCharacter(char);
  });
}

function rewardFor(level: number, won: boolean): { gold: number; xp: number } {
  if (won) {
    return {
      gold: Math.round(ARENA_REWARDS.winGoldBase + level * ARENA_REWARDS.winGoldPerLevel),
      xp: Math.round(ARENA_REWARDS.winXpBase + level * ARENA_REWARDS.winXpPerLevel),
    };
  }
  return {
    gold: Math.round(ARENA_REWARDS.lossGoldBase + level * ARENA_REWARDS.lossGoldPerLevel),
    xp: Math.round(ARENA_REWARDS.lossXpBase + level * ARENA_REWARDS.lossXpPerLevel),
  };
}

function firstWinToday(charId: string, now = Date.now()): boolean {
  const row = one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM pvp_matches
     WHERE winner_char_id = ? AND status = 'finished' AND finished_at >= ?`,
    charId,
    dayStart(now),
  );
  return (row?.n ?? 0) === 0;
}

function awardBracketTitle(char: Character, rating: number): void {
  const bracket = bracketFor(rating);
  if (bracket.min < 900) return;
  if (awardTitle(char, bracket.title)) saveCharacter(char);
}

/* ---------------------------------------------------------------- finish -- */

interface Finished {
  winner: string;
  state: MatchState;
  attackerDelta: number;
  defenderDelta: number;
  rated: boolean;
}

function settleMatch(
  matchId: string,
  winnerCharId: string | null,
  status: 'finished' | 'forfeit' | 'expired',
  note: string,
): Finished | null {
  return tx(() => {
    const match = matchRow(matchId);
    if (!match || match.status !== 'active') return null;
    const state = JSON.parse(match.state_json) as MatchState;
    state.note = note;
    const now = Date.now();

    if (!winnerCharId || status === 'expired') {
      run(
        "UPDATE pvp_matches SET status = ?, state_json = ?, winner_char_id = NULL, attacker_delta = 0, defender_delta = 0, rated = 0, finished_at = ?, last_action_at = ? WHERE id = ?",
        status,
        JSON.stringify(state),
        now,
        now,
        matchId,
      );
      // Nobody won: the bout lapsed, and both fighters are told the same thing.
      for (const charId of [match.attacker_char_id, match.defender_char_id]) {
        notify(charId, 'arena_timeout', {}, { dedupeKey: `arena-timeout:${matchId}` });
      }
      return { winner: '', state, attackerDelta: 0, defenderDelta: 0, rated: false };
    }

    const attacker = loadCharacterOrThrow(match.attacker_char_id);
    const defender = loadCharacterOrThrow(match.defender_char_id);
    const attackerRating = ratingRow(attacker.id, match.season);
    const defenderRating = ratingRow(defender.id, match.season);
    const guildmate = sameGuild(attacker.id, defender.id);
    const pair = pairMultiplier(match.season, attacker.id, defender.id, now);
    const defenseCapHit =
      match.mode === 'async' &&
      defenseCountToday(defender.id, now) >= ARENA_ANTI_FARM.ratedDefensesPerDay;
    const rated = match.rated === 1 && pair > 0 && !defenseCapHit;

    let attackerDelta = 0;
    let defenderDelta = 0;
    if (rated) {
      const attackerWon = winnerCharId === attacker.id;
      const winner = attackerWon ? attackerRating : defenderRating;
      const loser = attackerWon ? defenderRating : attackerRating;
      const delta = applyRating(winner.rating, loser.rating, winner.rated_matches, pair, guildmate);
      if (attackerWon) {
        attackerDelta = delta;
        defenderDelta = -Math.min(delta, Math.max(0, defenderRating.rating - ARENA_RATING.floor));
      } else {
        defenderDelta = delta;
        attackerDelta = -Math.min(delta, Math.max(0, attackerRating.rating - ARENA_RATING.floor));
      }
      const apply = (row: RatingRow, char: Character, deltaValue: number, won: boolean): void => {
        const rating = Math.max(ARENA_RATING.floor, row.rating + deltaValue);
        const peak = Math.max(row.peak, rating);
        run(
          `UPDATE pvp_ratings SET rating = ?, peak = ?, wins = wins + ?, losses = losses + ?,
             streak = ?, rated_matches = rated_matches + 1, updated_at = ?
           WHERE char_id = ? AND season = ?`,
          rating,
          peak,
          won ? 1 : 0,
          won ? 0 : 1,
          won ? Math.max(1, row.streak + 1) : Math.min(-1, row.streak - 1),
          Date.now(),
          char.id,
          match.season,
        );
        awardBracketTitle(char, peak);
      };
      apply(attackerRating, attacker, attackerDelta, attackerDelta > 0);
      apply(defenderRating, defender, defenderDelta, defenderDelta > 0);
      // The streak is written: a five-win run is read from the row, not counted here.
      awardFor(attacker.id);
      awardFor(defender.id);

      const [lo, hi] = pairKey(attacker.id, defender.id);
      run(
        `INSERT INTO pvp_pair_history (season, char_lo, char_hi, rated_matches, last_match_at)
         VALUES (?, ?, ?, 1, ?)
         ON CONFLICT(season, char_lo, char_hi) DO UPDATE SET
           rated_matches = CASE WHEN pvp_pair_history.last_match_at >= ? THEN pvp_pair_history.rated_matches + 1 ELSE 1 END,
           last_match_at = excluded.last_match_at`,
        match.season,
        lo,
        hi,
        now,
        now - ARENA_ANTI_FARM.windowMs,
      );
    }

    const attackerWon = winnerCharId === attacker.id;
    const winner = attackerWon ? attacker : defender;
    const loser = attackerWon ? defender : attacker;
    const winnerReward = rewardFor(winner.level, true);
    const loserReward = rewardFor(loser.level, false);
    const rewardMultiplier = (guildmate ? ARENA_ANTI_FARM.guildmateRewardMultiplier : 1) * pair;
    let winnerGold = Math.round(winnerReward.gold * rewardMultiplier);
    let winnerXp = Math.round(winnerReward.xp * rewardMultiplier);
    if (attackerWon && match.mode === 'async') {
      winnerGold = Math.round(winnerGold);
    }
    if (!attackerWon && match.mode === 'async') {
      winnerGold = Math.round(winnerGold * ARENA_REWARDS.defenseRewardMultiplier);
      winnerXp = Math.round(winnerXp * ARENA_REWARDS.defenseRewardMultiplier);
    }
    if (rated && pair > 0 && winnerCharId === attacker.id && firstWinToday(attacker.id, now)) {
      winnerGold += ARENA_REWARDS.firstWinGold;
    }
    credit(winner, matchId, 'match', winnerGold, winnerXp);
    credit(
      loser,
      matchId,
      'match',
      Math.round(loserReward.gold * rewardMultiplier),
      Math.round(loserReward.xp * rewardMultiplier),
    );

    const ratedNote = !rated
      ? pair === 0
        ? ' Unrated: this pair has already fought too often today.'
        : defenseCapHit
          ? ' Unrated: the defender has reached the daily rated-defense limit.'
          : ' Unrated.'
      : '';
    state.log.push({
      text: `${winner.name} wins. ${attacker.name} ${attackerDelta >= 0 ? '+' : ''}${attackerDelta}, ${defender.name} ${defenderDelta >= 0 ? '+' : ''}${defenderDelta}.${ratedNote}`,
      kind: 'result',
    });
    run(
      `UPDATE pvp_matches SET status = ?, state_json = ?, winner_char_id = ?, attacker_delta = ?,
         defender_delta = ?, rated = ?, finished_at = ?, last_action_at = ? WHERE id = ?`,
      status,
      JSON.stringify(state),
      winnerCharId,
      attackerDelta,
      defenderDelta,
      rated ? 1 : 0,
      now,
      now,
      matchId,
    );
    // One result, one line each: both fighters read the same bout differently.
    for (const fighter of [attacker, defender]) {
      const won = winnerCharId === fighter.id;
      notify(
        fighter.id,
        'arena_result',
        {
          result: won ? 'win' : 'loss',
          opponent: fighter.id === attacker.id ? defender.name : attacker.name,
          delta: fighter.id === attacker.id ? attackerDelta : defenderDelta,
        },
        { dedupeKey: `arena-result:${matchId}`, actorId: fighter.id === attacker.id ? defender.id : attacker.id },
      );
    }
    return { winner: winnerCharId, state, attackerDelta, defenderDelta, rated };
  });
}

function notifyMatch(matchId: string, reason: 'matched' | 'turn' | 'finished' | 'expired'): void {
  const row = matchRow(matchId);
  if (!row) return;
  const state = JSON.parse(row.state_json) as MatchState;
  for (const charId of [row.attacker_char_id, row.defender_char_id]) {
    sendToChar(charId, {
      type: 'arena',
      reason,
      matchId,
      match: matchView(row, charId, state),
    });
  }
}

/* ------------------------------------------------------------- resolution -- */

function finishIfDead(match: MatchRow, state: MatchState): boolean {
  if (state.attacker.hp <= 0 || state.defender.hp <= 0) {
    let winner: string | null = null;
    if (state.attacker.hp <= 0 && state.defender.hp > 0) winner = match.defender_char_id;
    else if (state.defender.hp <= 0 && state.attacker.hp > 0) winner = match.attacker_char_id;
    else winner = state.attacker.hp >= state.defender.hp ? match.attacker_char_id : match.defender_char_id;
    settleMatch(
      match.id,
      winner,
      'finished',
      `${state[winner === match.attacker_char_id ? 'attacker' : 'defender'].name} stands.`,
    );
    notifyMatch(match.id, 'finished');
    return true;
  }
  if (state.round >= ARENA_LIMITS.maxRounds) {
    const attackerRatio = state.attacker.hp / state.attacker.maxHp;
    const defenderRatio = state.defender.hp / state.defender.maxHp;
    const winner = attackerRatio > defenderRatio ? match.attacker_char_id : match.defender_char_id;
    settleMatch(match.id, winner, 'finished', 'The judges call the bout on remaining health.');
    notifyMatch(match.id, 'finished');
    return true;
  }
  return false;
}

function advanceRound(
  match: MatchRow,
  state: MatchState,
  actions: { attacker?: ArenaActionInput; defender?: ArenaActionInput },
): void {
  state.round += 1;
  state.attacker.guard = false;
  state.attacker.evade = false;
  state.defender.guard = false;
  state.defender.evade = false;
  state.pending = {};
  state.log.push({ text: `— Round ${state.round} —`, kind: 'system' });

  const order: ('attacker' | 'defender')[] =
    state.attacker.speed >= state.defender.speed ? ['attacker', 'defender'] : ['defender', 'attacker'];
  for (const side of order) {
    const actor = state[side];
    const target = state[side === 'attacker' ? 'defender' : 'attacker'];
    if (actor.hp <= 0 || target.hp <= 0) continue;
    const input = actions[side] ?? { action: 'guard' };
    try {
      performFighterAction(state, actor, target, input);
    } catch (err) {
      // A stale item or a cooldown that changed between submission and
      // resolution must not abort the round: the fighter loses the action.
      if (!(err instanceof HttpError) || err.status >= 500) throw err;
      actor.guard = true;
      state.log.push({ text: `${actor.name} loses the action and guards.`, kind: 'action' });
    }
    if (target.hp <= 0) break;
  }
  if (state.attacker.hp > 0 && state.defender.hp > 0) {
    tickStatuses(state.attacker, state);
    tickStatuses(state.defender, state);
  }
  for (const fighter of [state.attacker, state.defender]) {
    fighter.energy = Math.min(fighter.maxEnergy, fighter.energy + 2);
    fighter.stamina = Math.min(fighter.maxStamina, fighter.stamina + 3);
    for (const id of Object.keys(fighter.cooldowns)) {
      fighter.cooldowns[id] = Math.max(0, (fighter.cooldowns[id] ?? 0) - 1);
    }
  }
  state.lastActionAt = Date.now();
}

function persistActive(match: MatchRow, state: MatchState, deadline: number): void {
  run(
    "UPDATE pvp_matches SET state_json = ?, last_action_at = ?, turn_deadline = ? WHERE id = ? AND status = 'active'",
    JSON.stringify(state),
    Date.now(),
    deadline,
    match.id,
  );
}

/* ------------------------------------------------------------------ entry -- */

export function submitArenaAction(char: Character, matchId: string, input: ArenaActionInput): ArenaMatchView {
  const match = requireActiveMatch(char.id, matchId);
  if (input.action === 'forfeit') return forfeitArenaMatch(char, matchId);
  if (match.mode === 'async') {
    if (match.attacker_char_id !== char.id) {
      throw new HttpError(403, 'The defender does not act in an asynchronous match.', 'not_attacker');
    }
    return tx(() => {
      const row = matchRow(matchId)!;
      if (row.status !== 'active') throw new HttpError(409, 'That match is already over.', 'match_over');
      const state = JSON.parse(row.state_json) as MatchState;
      // The player's action is checked before the defense AI spends its reserve
      // or sets a guard, so a refused action cannot leave the AI's choice behind.
      validateAction(state.attacker, input);
      const defenderInput = chooseAiAction(state, state.defender);
      advanceRound(row, state, { attacker: input, defender: defenderInput });
      if (finishIfDead(row, state)) {
        const done = matchRow(matchId)!;
        return matchView(done, char.id, JSON.parse(done.state_json) as MatchState);
      }
      persistActive(row, state, Date.now() + ARENA_LIMITS.asyncTtlMs);
      notifyMatch(matchId, 'turn');
      return matchView(matchRow(matchId)!, char.id, state);
    });
  }

  return tx(() => {
    const row = matchRow(matchId)!;
    if (row.status !== 'active') throw new HttpError(409, 'That match is already over.', 'match_over');
    const side = sideFor(row, char.id);
    const state = JSON.parse(row.state_json) as MatchState;
    if (state.pending[side]) throw new HttpError(409, 'Your action for this round is already in.', 'action_pending');
    validateAction(state[side], input);
    run(
      `INSERT INTO pvp_actions (match_id, char_id, round, action_json, submitted_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(match_id, char_id, round) DO NOTHING`,
      matchId,
      char.id,
      state.round + 1,
      JSON.stringify(input),
      Date.now(),
    );
    state.pending[side] = input;
    state[side].missedTurns = 0;
    row.last_action_at = Date.now();
    if (state.pending.attacker && state.pending.defender) {
      const actions = { ...state.pending };
      state.pending = {};
      advanceRound(row, state, actions);
      if (!finishIfDead(row, state)) {
        persistActive(row, state, Date.now() + ARENA_LIMITS.turnMs);
        notifyMatch(matchId, 'turn');
      } else {
        notifyMatch(matchId, 'finished');
      }
    } else {
      persistActive(row, state, row.turn_deadline);
      notifyMatch(matchId, 'turn');
    }
    return matchView(matchRow(matchId)!, char.id, state);
  });
}

function validateAction(fighter: Fighter, input: ArenaActionInput): void {
  // A vow is read live, so abandoning it takes effect on the next action.
  const vow = constraintOf(fighter.charId);
  if (input.action === 'ability') {
    const ability = input.abilityId ? ABILITY_BY_ID.get(input.abilityId) : undefined;
    if (!ability || !fighter.abilities.includes(ability.id)) throw new HttpError(404, 'No such art.', 'no_ability');
    if (violatesUntaught(vow.constraint, vow.level, ability)) {
      throw new HttpError(403, 'Untaught: that art is locked until its level is earned again.', 'constraint_vow');
    }
    if ((fighter.cooldowns[ability.id] ?? 0) > 0)
      throw new HttpError(409, 'That art is recovering.', 'ability_cooldown');
    if (fighter.energy < (ability.cost.energy ?? 0))
      throw new HttpError(409, 'Not enough energy.', 'insufficient_energy');
    if (fighter.stamina < (ability.cost.stamina ?? 0))
      throw new HttpError(409, 'Not enough stamina.', 'insufficient_stamina');
  }
  if (input.action === 'heavy' && fighter.stamina < 12) {
    throw new HttpError(409, 'Not enough stamina for a heavy blow.', 'insufficient_stamina');
  }
  if (input.action === 'item') {
    if (blocksConsumables(vow.constraint)) {
      throw new HttpError(403, 'Ascetic: no potion can be drunk while the vow holds.', 'constraint_vow');
    }
    if (!input.itemId) throw new HttpError(400, 'Choose a potion.', 'bad_input');
    const row = one<{ id: string; item_json: string }>(
      'SELECT id, item_json FROM inventory WHERE id = ? AND char_id = ? AND listed = 0',
      input.itemId,
      fighter.charId,
    );
    if (!row) throw new HttpError(404, 'That item is not in your bag.', 'no_item');
    const item = parseItem(row.item_json);
    if (item.kind !== 'consumable' || !item.effect?.heal) {
      throw new HttpError(400, 'That is not a healing consumable.', 'not_consumable');
    }
    // Checked at submit time, before the defense AI drinks or guards: a full
    // pool refuses the action, so neither the draught nor the round is spent.
    if (fighter.hp >= fighter.maxHp) throw new HttpError(400, 'You are already at full health.', 'no_effect');
  }
}

export function forfeitArenaMatch(char: Character, matchId: string): ArenaMatchView {
  const match = requireActiveMatch(char.id, matchId);
  const side = sideFor(match, char.id);
  const winner = side === 'attacker' ? match.defender_char_id : match.attacker_char_id;
  const state = JSON.parse(match.state_json) as MatchState;
  state.log.push({ text: `${char.name} concedes the bout.`, kind: 'result' });
  settleMatch(matchId, winner, 'forfeit', `${char.name} forfeits.`);
  notifyMatch(matchId, 'finished');
  const done = matchRow(matchId)!;
  return matchView(done, char.id, JSON.parse(done.state_json) as MatchState);
}

/* ------------------------------------------------------------------ queue -- */

export function queueView(charId: string): ArenaView['queue'] {
  const entry = queue.get(charId);
  if (!entry) return null;
  const elapsed = Date.now() - entry.since;
  const window = Math.min(
    ARENA_MATCHMAKING.liveMaxWindow,
    ARENA_MATCHMAKING.liveWindow + Math.floor(elapsed / ARENA_MATCHMAKING.widenEveryMs) * ARENA_MATCHMAKING.liveStep,
  );
  return { queued: true, since: entry.since, window };
}

export function joinQueue(char: Character): ArenaView {
  if (activeMatchFor(char.id)) throw new HttpError(409, 'You already have an arena match.', 'match_active');
  if (!queue.has(char.id)) {
    queue.set(char.id, { charId: char.id, rating: ratingRow(char.id).rating, since: Date.now() });
  }
  tryPairQueue();
  return arenaView(char);
}

export function leaveQueue(char: Character): ArenaView {
  queue.delete(char.id);
  return arenaView(char);
}

export function tryPairQueue(): void {
  const entries = [...queue.values()].sort(
    (a, b) => a.rating - b.rating || a.charId.localeCompare(b.charId),
  );
  const paired = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    const a = entries[i]!;
    if (paired.has(a.charId) || !queue.has(a.charId)) continue;
    let chosen = -1;
    for (let j = i + 1; j < entries.length; j++) {
      const b = entries[j]!;
      if (paired.has(b.charId) || !queue.has(b.charId)) continue;
      // A block is symmetric: neither side is told why the pair is skipped.
      if (pairBlocked(a.charId, b.charId)) continue;
      const elapsed = Math.min(Date.now() - a.since, Date.now() - b.since);
      const window = Math.min(
        ARENA_MATCHMAKING.liveMaxWindow,
        ARENA_MATCHMAKING.liveWindow +
          Math.floor(elapsed / ARENA_MATCHMAKING.widenEveryMs) * ARENA_MATCHMAKING.liveStep,
      );
      if (Math.abs(a.rating - b.rating) > window) continue;
      const charA = loadCharacter(a.charId);
      const charB = loadCharacter(b.charId);
      if (!charA || !charB || charA.userId === charB.userId) continue;
      if (activeMatchFor(charA.id) || activeMatchFor(charB.id)) {
        queue.delete(charA.id);
        queue.delete(charB.id);
        paired.add(a.charId);
        paired.add(b.charId);
        chosen = -2;
        break;
      }
      chosen = j;
      break;
    }
    if (chosen === -1 || chosen === -2) continue;
    const b = entries[chosen]!;
    const charA = loadCharacter(a.charId);
    const charB = loadCharacter(b.charId);
    if (!charA || !charB) continue;
    paired.add(a.charId);
    paired.add(b.charId);
    queue.delete(charA.id);
    queue.delete(charB.id);
    try {
      const match = createLiveMatch(charA, charB);
      notifyMatch(match.id, 'matched');
    } catch {
      /* a match row was created by another path; both are already out of the queue */
    }
  }
}

/* --------------------------------------------------------------- sweepers -- */

export function sweepArenas(now = Date.now()): void {
  tryPairQueue();
  for (const [charId, entry] of queue) {
    if (now - entry.since > ARENA_MATCHMAKING.queueTimeoutMs) {
      queue.delete(charId);
      sendToChar(charId, { type: 'arena', reason: 'queue_timeout' });
      notify(charId, 'arena_timeout', {}, { dedupeKey: `arena-queue:${charId}:${entry.since}` });
    }
  }
  const active = all<MatchRow>("SELECT * FROM pvp_matches WHERE status = 'active'");
  for (const match of active) {
    const state = JSON.parse(match.state_json) as MatchState;
    if (match.mode === 'async') {
      if (now - match.last_action_at > ARENA_LIMITS.asyncTtlMs) {
        settleMatch(match.id, null, 'expired', 'The challenge lapsed.');
        notifyMatch(match.id, 'expired');
      }
      continue;
    }
    if (now - match.started_at > ARENA_LIMITS.liveTtlMs) {
      settleMatch(match.id, null, 'expired', 'The bout ran out of time.');
      notifyMatch(match.id, 'expired');
      continue;
    }
    if (now < match.turn_deadline) continue;
    const missing: ('attacker' | 'defender')[] = [];
    if (!state.pending.attacker) missing.push('attacker');
    if (!state.pending.defender) missing.push('defender');
    if (missing.length === 2) {
      // Both players are away: no rating change, no winner.
      settleMatch(match.id, null, 'expired', 'Both fighters failed to act.');
      notifyMatch(match.id, 'expired');
      continue;
    }
    const actions: { attacker?: ArenaActionInput; defender?: ArenaActionInput } = { ...state.pending };
    for (const side of missing) {
      state[side].missedTurns += 1;
      actions[side] = { action: 'guard' };
    }
    for (const side of ['attacker', 'defender'] as const) {
      if (!missing.includes(side)) state[side].missedTurns = 0;
    }
    const quitter = missing.find((side) => state[side].missedTurns >= ARENA_LIMITS.maxMissedTurns);
    if (quitter) {
      const winner = quitter === 'attacker' ? match.defender_char_id : match.attacker_char_id;
      const loserChar = loadCharacter(quitter === 'attacker' ? match.attacker_char_id : match.defender_char_id);
      state.log.push({ text: `${loserChar?.name ?? 'A fighter'} is gone too long and forfeits.`, kind: 'result' });
      settleMatch(match.id, winner, 'forfeit', 'Two turns were missed.');
      notifyMatch(match.id, 'finished');
      continue;
    }
    state.pending = {};
    advanceRound(match, state, actions);
    if (!finishIfDead(match, state)) {
      persistActive(match, state, now + ARENA_LIMITS.turnMs);
      notifyMatch(match.id, 'turn');
    }
  }
}

/* ------------------------------------------------------------- season pay -- */

function settleSeasonRewards(char: Character, season: string, now = Date.now()): ArenaView['seasonPayout'] {
  const previous = previousSeasonId(season);
  const window = seasonWindow(previous);
  if (now < window.end) return null;
  // Rank only fighters who actually played a rated bout, the same set the season
  // ladder shows; an unplayed rating row must not dilute the top-20% payout.
  const ratings = all<RatingRow>(
    'SELECT r.* FROM pvp_ratings r JOIN characters c ON c.id = r.char_id WHERE r.season = ? AND r.rated_matches > 0 ORDER BY r.rating DESC, r.peak DESC, r.char_id ASC',
    previous,
  );
  const mine = ratings.find((row) => row.char_id === char.id);
  if (!mine || mine.rated_matches < ARENA_SEASON.minMatchesForPayout) return null;
  const claimed = one<{ gold: number }>(
    'SELECT gold FROM pvp_payouts WHERE match_id = ? AND char_id = ? AND kind = ?',
    `season:${previous}`,
    char.id,
    'season',
  );
  if (claimed) return { season: previous, rank: ratings.indexOf(mine) + 1, gold: claimed.gold };
  const rank = ratings.indexOf(mine) + 1;
  const top = Math.max(1, Math.ceil(ratings.length * ARENA_SEASON.payoutPercent));
  if (rank > top) return null;
  const gold =
    rank === 1
      ? ARENA_REWARDS.seasonPayouts[0]!.gold
      : rank <= 3
        ? ARENA_REWARDS.seasonPayouts[1]!.gold
        : rank <= Math.max(1, Math.ceil(ratings.length * 0.1))
          ? ARENA_REWARDS.seasonPayouts[2]!.gold
          : ARENA_REWARDS.seasonPayouts[3]!.gold;
  credit(char, `season:${previous}`, 'season', gold, 0);
  return { season: previous, rank, gold };
}

/* ------------------------------------------------------------------ views -- */

/**
 * One page of positions, ranked by rating. `peak` breaks a rating tie and the
 * character id breaks the last one, so the order is total: two fighters with the
 * same rating and the same peak keep a steady place, and a page boundary never
 * drops or repeats one of them.
 */
const LADDER_SELECT = `SELECT r.char_id, c.name, r.rating, r.peak, r.wins, r.losses
   FROM pvp_ratings r JOIN characters c ON c.id = r.char_id
  WHERE r.season = ? AND r.rated_matches > 0`;
const LADDER_NEWEST = ' ORDER BY r.rating DESC, r.peak DESC, r.char_id ASC LIMIT ?';
const LADDER_OLDER =
  ' AND (r.rating < ? OR (r.rating = ? AND (r.peak < ? OR (r.peak = ? AND r.char_id > ?))))';

function ladderBlockedClause(blocked: Set<string>): { sql: string; params: string[] } {
  if (blocked.size === 0) return { sql: '', params: [] };
  return {
    sql: ` AND r.char_id NOT IN (${[...blocked].map(() => '?').join(', ')})`,
    params: [...blocked],
  };
}

/** Rows that sort ahead of this place: the count is its rank minus one. */
function ladderRankBase(
  season: string,
  place: { rating: number; peak: number; charId: string },
  viewerCharId?: string | null,
): number {
  const blocked = viewerCharId ? blockedPeerIds(viewerCharId) : new Set<string>();
  const block = ladderBlockedClause(blocked);
  return (
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM pvp_ratings r JOIN characters c ON c.id = r.char_id
        WHERE r.season = ? AND r.rated_matches > 0
          AND (r.rating > ? OR (r.rating = ? AND (r.peak > ? OR (r.peak = ? AND r.char_id < ?))))${block.sql}`,
      season,
      place.rating,
      place.rating,
      place.peak,
      place.peak,
      place.charId,
      ...block.params,
    )?.n ?? 0
  );
}

function ladderCount(season: string, viewerCharId?: string | null): number {
  const blocked = viewerCharId ? blockedPeerIds(viewerCharId) : new Set<string>();
  const block = ladderBlockedClause(blocked);
  return (
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM pvp_ratings r JOIN characters c ON c.id = r.char_id WHERE r.season = ? AND r.rated_matches > 0${block.sql}`,
      season,
      ...block.params,
    )?.n ?? 0
  );
}

function ladderEntry(row: LadderRow, rank: number, avatar: AvatarView): ArenaLadderEntry {
  return {
    rank,
    name: row.name,
    rating: row.rating,
    bracket: bracketFor(row.rating).label,
    wins: row.wins,
    losses: row.losses,
    avatar,
    cursor: `${row.rating}:${row.peak}:${row.char_id}`,
  };
}

/**
 * The cursor is a rating, a peak and a character id. A cursor that does not
 * parse is ignored, so a hand-edited link shows the top of the ladder instead of
 * failing.
 */
function ladderCursorOf(before: string | null | undefined): { rating: number; peak: number; charId: string } | null {
  if (!before) return null;
  const parts = before.split(':');
  if (parts.length !== 3) return null;
  const rating = Number(parts[0]);
  const peak = Number(parts[1]);
  const charId = parts[2]!;
  if (!Number.isInteger(rating) || rating < 0 || !Number.isInteger(peak) || peak < 0) return null;
  if (!charId || charId.length > 64) return null;
  return { rating, peak, charId };
}

function historyCursorOf(before: string | null | undefined): { at: number; id: string } | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const at = Number(before.slice(0, cut));
  const id = before.slice(cut + 1);
  if (!Number.isInteger(at) || at <= 0 || id.length > 64) return null;
  return { at, id };
}

const HISTORY_SELECT = `SELECT m.id, m.mode, m.status, m.winner_char_id, m.attacker_char_id, m.defender_char_id, m.attacker_delta,
          m.defender_delta, m.rated, m.finished_at, a.name AS attacker_name, d.name AS defender_name
   FROM pvp_matches m
   JOIN characters a ON a.id = m.attacker_char_id
   JOIN characters d ON d.id = m.defender_char_id
  WHERE (m.attacker_char_id = ? OR m.defender_char_id = ?) AND m.status <> 'active'`;

/** One page of finished bouts, newest first, with the id breaking a time tie. */
function historyEntries(charId: string, cursor: { at: number; id: string } | null): ArenaHistoryEntry[] {
  const rows = all<HistoryRow>(
    HISTORY_SELECT +
      (cursor ? ' AND (m.finished_at < ? OR (m.finished_at = ? AND m.id < ?))' : '') +
      ' ORDER BY m.finished_at DESC, m.id DESC LIMIT ?',
    ...(cursor
      ? [charId, charId, cursor.at, cursor.at, cursor.id, ARENA_HISTORY_LIMIT]
      : [charId, charId, ARENA_HISTORY_LIMIT]),
  );
  const blocked = blockedPeerIds(charId);
  return rows.map((entry) => {
    const mine = entry.attacker_char_id === charId;
    const opponentId = mine ? entry.defender_char_id : entry.attacker_char_id;
    return {
      id: entry.id,
      mode: entry.mode,
      // A blocked former opponent is not named, like any other unavailable
      // opponent; the row stays because the result and rating change are ours.
      opponentName: blocked.has(opponentId) ? 'Someone' : mine ? entry.defender_name : entry.attacker_name,
      result: entry.status === 'expired' ? 'expired' : entry.winner_char_id === charId ? 'win' : 'loss',
      ratingDelta: mine ? entry.attacker_delta : entry.defender_delta,
      rated: entry.rated === 1,
      at: entry.finished_at,
    } as ArenaHistoryEntry;
  });
}

function historyCount(charId: string): number {
  return (
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM pvp_matches WHERE (attacker_char_id = ? OR defender_char_id = ?) AND status <> 'active'",
      charId,
      charId,
    )?.n ?? 0
  );
}

export function arenaView(char: Character, now = Date.now()): ArenaView {
  const season = seasonNow(now);
  const row = ratingRow(char.id, season);
  const bracket = bracketFor(row.rating);
  const next = ARENA_BRACKETS.find((entry) => entry.min > row.rating) ?? null;
  const blocked = blockedPeerIds(char.id);
  const ladderBlock = ladderBlockedClause(blocked);
  const ladderRows = all<LadderRow>(
    LADDER_SELECT + ladderBlock.sql + LADDER_NEWEST,
    season,
    ...ladderBlock.params,
    ARENA_LADDER_LIMIT,
  );
  const ladderTotal = ladderCount(season, char.id);
  // A rated fighter always has a place, even below the newest page: the count is
  // taken over the whole season, not over the fifty rows on screen.
  const standingRank =
    row.rated_matches > 0
      ? ladderRankBase(season, { rating: row.rating, peak: row.peak, charId: char.id }, char.id) + 1
      : null;
  const history = historyEntries(char.id, null);
  const historyTotal = historyCount(char.id);
  const active = activeMatchFor(char.id);
  const defense = defenseRow(char.id, season);
  const seasonPayout = settleSeasonRewards(char, season, now);
  const ladderAvatars = avatarsFor([...ladderRows.map((entry) => entry.char_id), char.id]);
  const myAvatar = ladderAvatars.get(char.id) ?? null;

  return {
    serverNow: now,
    season,
    seasonLabel: `Season ${Number(season.slice(1))}`,
    seasonEndsAt: seasonWindow(season).end,
    rating: row.rating,
    peak: row.peak,
    bracket: { id: bracket.id, label: bracket.label, color: bracket.color, title: bracket.title, min: bracket.min },
    nextBracket: next ? { label: next.label, min: next.min } : null,
    wins: row.wins,
    losses: row.losses,
    streak: row.streak,
    ratedMatches: row.rated_matches,
    rank: standingRank,
    standing:
      standingRank === null
        ? null
        : {
            rank: standingRank,
            name: char.name,
            rating: row.rating,
            bracket: bracket.label,
            wins: row.wins,
            losses: row.losses,
            avatar: myAvatar!,
            cursor: `${row.rating}:${row.peak}:${char.id}`,
          },
    defense: defense
      ? {
          tactics: defense.tactics,
          power: defense.power,
          version: defense.version,
          updatedAt: defense.updated_at,
          abilities: (JSON.parse(defense.snapshot_json) as DefenseSnapshot).abilities.length,
        }
      : null,
    defensesToday: defenseCountToday(char.id, now),
    defenseCap: ARENA_ANTI_FARM.ratedDefensesPerDay,
    activeMatch: active ? matchView(active, char.id, JSON.parse(active.state_json) as MatchState) : null,
    queue: queueView(char.id),
    ladder: ladderRows.map((entry, index) => ladderEntry(entry, index + 1, ladderAvatars.get(entry.char_id)!)),
    ladderTotal,
    ladderPageSize: ARENA_LADDER_LIMIT,
    history,
    historyTotal,
    historyPageSize: ARENA_HISTORY_LIMIT,
    seasonPayout,
  };
}

/**
 * The season ladder, one page at a time. The view carries the newest page; this
 * read walks lower, so a fighter ranked below it can still be found by name
 * instead of vanishing from the ladder. Only public rows are read.
 */
export function arenaLadderPage(
  before?: string | null,
  limit = ARENA_LADDER_LIMIT,
  viewerCharId?: string | null,
): ArenaLadderPage {
  const season = seasonNow();
  const parsedCursor = ladderCursorOf(before);
  const size = clamp(limit, 1, ARENA_LADDER_LIMIT);
  const blocked = viewerCharId ? blockedPeerIds(viewerCharId) : new Set<string>();
  const block = ladderBlockedClause(blocked);
  // A cursor is honoured only when it names a row this reader may see. A hidden
  // or missing fighter makes it fall back to the newest page, the same as a
  // cursor that does not parse, so probing cannot reveal a hidden row.
  let cursor: { rating: number; peak: number; charId: string } | null = null;
  if (parsedCursor) {
    const visible = readAll<{ ok: number }>(
      LADDER_SELECT + block.sql + ' AND r.rating = ? AND r.peak = ? AND r.char_id = ?',
      season,
      ...block.params,
      parsedCursor.rating,
      parsedCursor.peak,
      parsedCursor.charId,
    );
    if (visible.length > 0) cursor = parsedCursor;
  }
  // A cursor names the last row already read, so the page starts one rank later.
  const base = cursor ? ladderRankBase(season, cursor, viewerCharId) + 1 : 0;
  const rows = readAll<LadderRow>(
    LADDER_SELECT + block.sql + (cursor ? LADDER_OLDER : '') + LADDER_NEWEST,
    ...(cursor
      ? [
          season,
          ...block.params,
          cursor.rating,
          cursor.rating,
          cursor.peak,
          cursor.peak,
          cursor.charId,
          size,
        ]
      : [season, ...block.params, size]),
  );
  const avatars = avatarsFor(rows.map((entry) => entry.char_id));
  return {
    entries: rows.map((row, index) => ladderEntry(row, base + index + 1, avatars.get(row.char_id)!)),
    total: ladderCount(season, viewerCharId),
    pageSize: ARENA_LADDER_LIMIT,
  };
}

export function arenaLadder(
  limit = ARENA_LADDER_LIMIT,
  viewerCharId?: string | null,
): ArenaLadderEntry[] {
  // Public ladder only; personal arena state stays on the primary.
  return arenaLadderPage(null, limit, viewerCharId).entries;
}

/** One page of finished bouts, newest first, with the whole count beside it. */
export function arenaHistoryPage(char: Character, before?: string | null): ArenaHistoryPage {
  return {
    entries: historyEntries(char.id, historyCursorOf(before)),
    total: historyCount(char.id),
    pageSize: ARENA_HISTORY_LIMIT,
  };
}

export function arenaHistory(charId: string): ArenaHistoryEntry[] {
  return arenaHistoryPage(loadCharacterOrThrow(charId)).entries;
}

/** Test/ops hook: clear the in-memory queue without touching matches. */
export function clearQueue(): void {
  queue.clear();
}
