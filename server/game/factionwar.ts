/**
 * Faction wars: timed windows over the faction worlds, contribution from kills
 * and supplied gold, territory that changes hands when a window settles, and
 * each faction's rank-gated quartermaster.
 *
 * The server owns every number. A kill reports the enemy level, never a point
 * value; supply converts stored gold at a fixed rate; the winner is the faction
 * with the most contribution when the window closes. Controlling a world gives
 * its holders an experience bonus there and a discount at their quartermaster.
 */
import { randomUUID } from 'node:crypto';
import { all, audit, one, run, tx } from '../db.ts';
import { notifyMany } from '../notices.ts';
import { HttpError } from '../http.ts';
import { FACTION_BY_ID, rankForReputation } from '../content/factions.ts';
import { ITEM_BY_ID } from '../content/items.ts';
import { LOCATION_BY_ID, WORLD_BY_ID } from '../content/worlds.ts';
import {
  FACTION_VENDOR_BY_ID,
  FACTION_WAR,
  WAR_WORLD_BY_ID,
  WAR_WORLDS,
  vendorLocationFor,
  warWindow,
  type WarWindow,
} from '../content/war.ts';
import type { Character, ItemInstance } from '../core.ts';
import { addItem, loadCharacterOrThrow, saveCharacter, spendGold } from './character.ts';
import { eventModifiers } from './events.ts';
import { generateItem } from './loot.ts';
import { priceFor } from './shop.ts';
import { announce, broadcastAll, sendToChar } from '../hub.ts';

interface WarRow {
  id: string;
  world_id: string;
  cycle: number;
  starts_at: number;
  ends_at: number;
  status: 'scheduled' | 'active' | 'settled';
  winner_faction_id: string | null;
  settled_at: number | null;
  created_at: number;
}

interface TerritoryRow {
  world_id: string;
  faction_id: string;
  control_since: number;
  updated_at: number;
}

export interface FactionRef {
  id: string;
  name: string;
  color: string;
}

export interface WarStanding extends FactionRef {
  points: number;
}

export interface WarWorldView {
  id: string;
  name: string;
  owner: FactionRef | null;
  status: WarRow['status'];
  open: boolean;
  startsAt: number;
  endsAt: number;
  nextOpensAt: number;
  myPoints: number;
  standings: WarStanding[];
  minPointsToClaim: number;
}

export interface VendorItemView {
  templateId: string;
  name: string;
  kind: string;
  slot: string;
  tier: number;
  icon: string;
  minLevel: number;
  desc: string;
  price: number;
  basePrice: number;
  repRequired: number;
  rankName: string;
  unlocked: boolean;
  affordable: boolean;
}

export interface FactionVendorView {
  factionId: string;
  factionName: string;
  color: string;
  npcName: string;
  title: string;
  greeting: string;
  location: { worldId: string; worldName: string; locationId: string; name: string };
  accessible: boolean;
  reason: string;
  discount: boolean;
  rankDiscount: boolean;
  items: VendorItemView[];
}

export interface FactionWarView {
  /** The server clock when this view was built, in epoch milliseconds. */
  serverNow: number;
  worlds: WarWorldView[];
  me: (FactionRef & { points: number }) | null;
  openWorlds: number;
  nextWindowAt: number;
  history: {
    worldId: string;
    worldName: string;
    cycle: number;
    settledAt: number;
    winner: FactionRef | null;
  }[];
  vendor: FactionVendorView | null;
}

export interface SupplyResult {
  war: FactionWarView;
  points: number;
  gold: number;
  message: string;
}

/* --------------------------------------------------------------- windows -- */

let ensuredCycle = -1;

function warIdFor(worldId: string, cycle: number): string {
  return `war-${worldId}-${cycle}`;
}

function statusFor(window: WarWindow, now: number): WarRow['status'] {
  if (now < window.startsAt) return 'scheduled';
  if (now >= window.endsAt) return 'settled';
  return 'active';
}

function currentWar(worldId: string, window: WarWindow): WarRow | undefined {
  return one<WarRow>('SELECT * FROM faction_wars WHERE world_id = ? AND cycle = ?', worldId, window.cycle);
}

/**
 * Creates the current cycle's rows once per process cycle. Insert-or-ignore is
 * the concurrency guard: two requests at midnight cannot make two wars.
 */
export function ensureFactionWars(now = Date.now()): void {
  const window = warWindow(now);
  if (ensuredCycle !== window.cycle) {
    const status = statusFor(window, now);
    tx(() => {
      for (const world of WAR_WORLDS) {
        run(
          `INSERT INTO faction_wars (id, world_id, cycle, starts_at, ends_at, status, settled_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(world_id, cycle) DO NOTHING`,
          warIdFor(world.id, window.cycle),
          world.id,
          window.cycle,
          window.startsAt,
          window.endsAt,
          status,
          status === 'settled' ? now : null,
          now,
        );
      }
    });
    ensuredCycle = window.cycle;
  }
  settleDueWars(now);
}

function settleDueWars(now: number): void {
  const due = all<WarRow>("SELECT * FROM faction_wars WHERE status != 'settled' AND ends_at <= ?", now);
  // A settled war names itself to the people who fought in it. Collected inside
  // the transaction, written to the board after it commits.
  const closed: { warId: string; world: string; winner: string; points: number }[] = [];
  for (const row of due) {
    const message = tx(() => {
      const fresh = one<WarRow>('SELECT * FROM faction_wars WHERE id = ?', row.id);
      if (!fresh || fresh.status === 'settled') return null;
      const standings = all<{ faction_id: string; points: number }>(
        `SELECT faction_id, SUM(points) AS points FROM faction_war_contributions
         WHERE war_id = ? GROUP BY faction_id ORDER BY points DESC, faction_id ASC`,
        fresh.id,
      );
      const top = standings[0];
      const winner = top && top.points >= FACTION_WAR.minPointsToClaim ? top.faction_id : null;
      const territory = one<TerritoryRow>('SELECT * FROM faction_territories WHERE world_id = ?', fresh.world_id);
      let changed = false;
      if (winner && territory?.faction_id !== winner) {
        run(
          `INSERT INTO faction_territories (world_id, faction_id, control_since, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(world_id) DO UPDATE SET faction_id = excluded.faction_id,
             control_since = excluded.control_since, updated_at = excluded.updated_at`,
          fresh.world_id,
          winner,
          now,
          now,
        );
        changed = true;
      }
      run(
        "UPDATE faction_wars SET status = 'settled', winner_faction_id = ?, settled_at = ? WHERE id = ?",
        winner,
        now,
        fresh.id,
      );
      const world = WAR_WORLD_BY_ID.get(fresh.world_id);
      const faction = winner ? FACTION_BY_ID.get(winner) : undefined;
      if (!world) return null;
      closed.push({
        warId: fresh.id,
        world: world.name,
        winner: faction?.name ?? '',
        points: top?.points ?? 0,
      });
      if (faction) {
        return changed
          ? `${faction.name} takes ${world.name}. The quartermaster opens the good shelf.`
          : `${faction.name} holds ${world.name} with ${top!.points} war contribution.`;
      }
      return `${world.name} ends its war window with no faction claiming it.`;
    });
    if (message) {
      announce(message);
      broadcastAll({ type: 'factionWar', reason: 'settled', at: now });
    }
    const settled = closed.pop();
    if (settled) {
      // The people who gave points are the ones the result concerns.
      const contributors = all<{ char_id: string }>(
        'SELECT char_id FROM faction_war_contributions WHERE war_id = ?',
        settled.warId,
      );
      notifyMany(
        contributors.map((row) => row.char_id),
        'faction_war_closed',
        { world: settled.world, winner: settled.winner, points: settled.points },
        { dedupeKey: `faction-war:${settled.warId}` },
      );
    }
  }
}

/** Sweeper entry point: crosses a window boundary without needing a request. */
export function sweepFactionWars(now = Date.now()): void {
  ensureFactionWars(now);
}

/* ---------------------------------------------------------- contribution -- */

function warPointsFor(charId: string, warId: string): number {
  const row = one<{ points: number }>(
    'SELECT points FROM faction_war_contributions WHERE war_id = ? AND char_id = ?',
    warId,
    charId,
  );
  return row?.points ?? 0;
}

function addPoints(char: Character, war: WarRow, points: number, source: 'kill' | 'supply', gold = 0): number {
  if (!char.faction) return 0;
  const used = warPointsFor(char.id, war.id);
  const granted = Math.max(0, Math.min(points, FACTION_WAR.maxPointsPerWar - used));
  if (granted <= 0) return 0;
  const now = Date.now();
  run(
    `INSERT INTO faction_war_contributions (war_id, char_id, faction_id, points, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(war_id, char_id) DO UPDATE SET faction_id = excluded.faction_id,
       points = faction_war_contributions.points + excluded.points, updated_at = excluded.updated_at`,
    war.id,
    char.id,
    char.faction,
    granted,
    now,
  );
  run(
    `INSERT INTO faction_war_ledger (id, war_id, char_id, faction_id, source, points, gold, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    randomUUID(),
    war.id,
    char.id,
    char.faction,
    source,
    granted,
    gold,
    now,
  );
  return granted;
}

/**
 * A PvE victory counts for the war in the world where it happened. This is
 * called inside the combat transaction; a closed window simply contributes
 * nothing.
 *
 * A live `war` event multiplies the points here — the one place every kill path
 * (solo, party and world-boss) passes through — so an operator boost cannot be
 * missed by one of them. Supplied gold is not a kill and is not multiplied, and
 * the per-window cap still clamps the boosted award in `addPoints`.
 */
export function recordFactionKill(char: Character, enemyLevel: number, worldId = char.worldId): number {
  if (!char.faction) return 0;
  const now = Date.now();
  ensureFactionWars(now);
  const window = warWindow(now);
  const war = currentWar(worldId, window);
  if (!war || war.status !== 'active' || now >= war.ends_at) return 0;
  const base = FACTION_WAR.killBasePoints + Math.floor(Math.max(0, enemyLevel) / FACTION_WAR.killLevelDivisor);
  const boost = eventModifiers(worldId, now).war;
  const points = boost > 1 ? Math.max(1, Math.round(base * boost)) : base;
  return tx(() => addPoints(char, war, points, 'kill'));
}

/** The controlling faction's members earn more experience in that world. */
export function territoryXpMultiplier(char: Character): number {
  if (!char.faction) return 0;
  const row = one<TerritoryRow>('SELECT * FROM faction_territories WHERE world_id = ?', char.worldId);
  return row?.faction_id === char.faction ? FACTION_WAR.xpBonus : 0;
}

export function supplyWar(charId: string, worldId: string, gold: number): SupplyResult {
  const world = WAR_WORLD_BY_ID.get(worldId);
  if (!world) throw new HttpError(404, 'That world has no war front.', 'no_war_world');
  const amount = Math.round(gold);
  if (!Number.isSafeInteger(amount) || amount < FACTION_WAR.minSupply || amount > FACTION_WAR.maxSupply) {
    throw new HttpError(
      400,
      `Supply between ${FACTION_WAR.minSupply} and ${FACTION_WAR.maxSupply} gold.`,
      'supply_range',
    );
  }
  const points = Math.floor(amount / FACTION_WAR.goldPerPoint);
  const cost = points * FACTION_WAR.goldPerPoint;

  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    if (!char.faction) throw new HttpError(400, 'Swear to a faction before supplying a war.', 'no_faction');
    ensureFactionWars();
    const window = warWindow();
    const war = currentWar(worldId, window);
    if (!war || war.status !== 'active' || Date.now() >= war.ends_at) {
      throw new HttpError(409, 'That war window is closed.', 'war_closed');
    }
    const used = warPointsFor(char.id, war.id);
    if (used >= FACTION_WAR.maxPointsPerWar) {
      throw new HttpError(400, 'You have already contributed the limit for this window.', 'war_capped');
    }
    if (used + points > FACTION_WAR.maxPointsPerWar) {
      throw new HttpError(
        400,
        `That would exceed your ${FACTION_WAR.maxPointsPerWar}-point limit for this window.`,
        'war_capped',
      );
    }
    if (char.gold < cost) throw new HttpError(400, `That supply run costs ${cost} gold.`, 'insufficient_gold');

    spendGold(char, cost);
    const granted = addPoints(char, war, points, 'supply', cost);
    if (granted !== points) throw new HttpError(400, 'That contribution exceeds the window limit.', 'war_capped');
    saveCharacter(char);
    audit(char.id, 'faction_war_supply', { worldId, points, gold: cost });
    const view = factionWarState(char);
    sendToChar(char.id, { type: 'factionWar', reason: 'contribution', worldId, points });
    return {
      war: view,
      points,
      gold: cost,
      message: `Supplied ${world.name} for ${cost} gold. ${points} war contribution added.`,
    };
  });
}

/* --------------------------------------------------------------- vendors -- */

function factionRef(id: string | null): FactionRef | null {
  if (!id) return null;
  const faction = FACTION_BY_ID.get(id);
  if (!faction) return null;
  return { id: faction.id, name: faction.name, color: faction.color };
}

function controlsWorld(factionId: string, worldId: string): boolean {
  const row = one<TerritoryRow>('SELECT * FROM faction_territories WHERE world_id = ?', worldId);
  return row?.faction_id === factionId;
}

function vendorAccess(char: Character, factionId: string): { accessible: boolean; reason: string } {
  if (char.faction !== factionId) {
    const faction = FACTION_BY_ID.get(factionId);
    return {
      accessible: false,
      reason: `Swear to the ${faction?.name ?? factionId} to requisition from this quartermaster.`,
    };
  }
  const location = vendorLocationFor(factionId);
  if (!location) return { accessible: false, reason: 'This faction has no quartermaster yet.' };
  if (char.locationId === location.locationId) return { accessible: true, reason: 'You are at the quartermaster.' };
  if (controlsWorld(factionId, char.worldId)) {
    return { accessible: true, reason: 'Your faction controls this world, so the quartermaster sends supplies here.' };
  }
  const place = LOCATION_BY_ID.get(location.locationId);
  const world = WORLD_BY_ID.get(location.worldId);
  return {
    accessible: false,
    reason: `Travel to ${place?.name ?? location.locationId} in ${world?.name ?? location.worldId}, or take control of the world you are in.`,
  };
}

/**
 * The merchant discount a rank actually grants. The perk line is prose and is
 * never read: the rank carries a structured rate, and only the sworn faction's
 * own ladder counts. A higher qualifying rank keeps the best rate.
 */
export function merchantDiscountFor(char: Character): number {
  const faction = char.faction ? FACTION_BY_ID.get(char.faction) : undefined;
  if (!faction) return 0;
  let rate = 0;
  for (const rank of faction.ranks) {
    if (rank.merchantDiscount !== undefined && char.factionRep >= rank.rep) {
      rate = Math.max(rate, rank.merchantDiscount);
    }
  }
  return rate;
}

/**
 * The price at the counter: the common price with the faction markup, then the
 * held-world discount, then the rank perk. Each step rounds to a whole gold and
 * stops at one, so a perk can never pay the buyer.
 */
export function priceForFaction(base: number, discounted: boolean, rankRate = 0): number {
  let price = Math.round(base * FACTION_WAR.vendorMarkup);
  if (discounted) price = Math.max(1, Math.round(price * (1 - FACTION_WAR.vendorDiscount)));
  if (rankRate > 0) price = Math.max(1, Math.round(price * (1 - rankRate)));
  return price;
}

function vendorView(char: Character): FactionVendorView | null {
  if (!char.faction) return null;
  const vendor = FACTION_VENDOR_BY_ID.get(char.faction);
  const faction = FACTION_BY_ID.get(char.faction);
  const location = vendorLocationFor(char.faction);
  if (!vendor || !faction || !location) return null;
  const place = LOCATION_BY_ID.get(location.locationId);
  const world = WORLD_BY_ID.get(location.worldId);
  const access = vendorAccess(char, char.faction);
  const discount = controlsWorld(char.faction, char.worldId);
  const rankRate = merchantDiscountFor(char);
  const items = vendor.stock
    .map((entry): VendorItemView | null => {
      const template = ITEM_BY_ID.get(entry.templateId);
      if (!template) return null;
      const base = priceFor(entry.templateId);
      return {
        templateId: template.id,
        name: template.name,
        kind: template.kind,
        slot: template.slot,
        tier: template.tier,
        icon: template.icon,
        minLevel: template.minLevel,
        desc: template.desc,
        basePrice: Math.round(base * FACTION_WAR.vendorMarkup),
        price: priceForFaction(base, discount, rankRate),
        repRequired: entry.rep,
        rankName: faction.ranks[rankForReputation(faction.id, entry.rep)]?.name ?? 'Member',
        unlocked: char.factionRep >= entry.rep,
        affordable: char.gold >= priceForFaction(base, discount, rankRate),
      };
    })
    .filter((entry): entry is VendorItemView => Boolean(entry));

  return {
    factionId: faction.id,
    factionName: faction.name,
    color: faction.color,
    npcName: vendor.npcName,
    title: vendor.title,
    greeting: vendor.greeting,
    location: {
      worldId: location.worldId,
      worldName: world?.name ?? location.worldId,
      locationId: location.locationId,
      name: place?.name ?? location.locationId,
    },
    accessible: access.accessible,
    reason: access.reason,
    discount,
    rankDiscount: rankRate > 0,
    items,
  };
}

export function buyFactionItem(
  charId: string,
  factionId: string,
  templateId: string,
): { character: Character; item: ItemInstance; price: number; message: string } {
  return tx(() => {
    const char = loadCharacterOrThrow(charId);
    if (char.faction !== factionId) throw new HttpError(403, 'That is not your faction.', 'wrong_faction');
    const vendor = FACTION_VENDOR_BY_ID.get(factionId);
    if (!vendor) throw new HttpError(404, 'That faction has no quartermaster.', 'no_vendor');
    const entry = vendor.stock.find((item) => item.templateId === templateId);
    if (!entry) throw new HttpError(404, 'The quartermaster does not stock that.', 'no_stock');
    const template = ITEM_BY_ID.get(templateId);
    if (!template) throw new HttpError(404, 'Unknown item.', 'no_item');
    const access = vendorAccess(char, factionId);
    if (!access.accessible) throw new HttpError(403, access.reason, 'vendor_locked');
    if (char.factionRep < entry.rep) {
      throw new HttpError(
        403,
        `Requires ${entry.rep} reputation with the ${FACTION_BY_ID.get(factionId)?.name}.`,
        'low_rep',
      );
    }
    if (char.level < template.minLevel) throw new HttpError(400, `Requires level ${template.minLevel}.`, 'low_level');
    const discount = controlsWorld(factionId, char.worldId);
    const rankRate = merchantDiscountFor(char);
    const rankDiscount = rankRate > 0;
    const price = priceForFaction(priceFor(templateId), discount, rankRate);
    if (char.gold < price) throw new HttpError(400, `That costs ${price} gold.`, 'insufficient_gold');

    spendGold(char, price);
    const item = generateItem(templateId, entry.rarity);
    addItem(char.id, item, 1);
    saveCharacter(char);
    audit(char.id, 'faction_vendor_buy', { factionId, templateId, price, discount, rankDiscount });
    const notes = [discount ? 'territory discount' : '', rankDiscount ? 'rank perk' : ''].filter(Boolean);
    return {
      character: char,
      item,
      price,
      message: `Requisitioned ${item.name} for ${price} gold${notes.length > 0 ? ` (${notes.join(' + ')})` : ''}.`,
    };
  });
}

/* ------------------------------------------------------------------ view -- */

export function factionWarState(char: Character): FactionWarView {
  const now = Date.now();
  ensureFactionWars();
  const window = warWindow(now);
  const territory = new Map(all<TerritoryRow>('SELECT * FROM faction_territories').map((row) => [row.world_id, row]));
  const wars = new Map(
    all<WarRow>('SELECT * FROM faction_wars WHERE cycle = ?', window.cycle).map((row) => [row.world_id, row]),
  );
  const warIds = [...wars.values()].map((row) => row.id);
  const standingsByWar = new Map<string, WarStanding[]>();
  const myPointsByWar = new Map<string, number>();
  if (warIds.length > 0) {
    const marks = warIds.map(() => '?').join(', ');
    for (const row of all<{ war_id: string; faction_id: string; points: number }>(
      `SELECT war_id, faction_id, SUM(points) AS points FROM faction_war_contributions
       WHERE war_id IN (${marks}) GROUP BY war_id, faction_id
       ORDER BY war_id, points DESC, faction_id ASC`,
      ...warIds,
    )) {
      const ref = factionRef(row.faction_id);
      if (!ref) continue;
      const list = standingsByWar.get(row.war_id) ?? [];
      list.push({ ...ref, points: row.points });
      standingsByWar.set(row.war_id, list);
    }
    for (const row of all<{ war_id: string; points: number }>(
      `SELECT war_id, points FROM faction_war_contributions WHERE char_id = ? AND war_id IN (${marks})`,
      char.id,
      ...warIds,
    )) {
      myPointsByWar.set(row.war_id, row.points);
    }
  }

  const worlds: WarWorldView[] = WAR_WORLDS.map((world) => {
    const war = wars.get(world.id);
    const standings = war ? (standingsByWar.get(war.id) ?? []) : [];
    const mine = war ? myPointsByWar.get(war.id) : undefined;
    const owner = territory.get(world.id);
    const open = Boolean(war && war.status === 'active' && now < war.ends_at);
    return {
      id: world.id,
      name: world.name,
      owner: factionRef(owner?.faction_id ?? null),
      status: war?.status ?? 'scheduled',
      open,
      startsAt: war?.starts_at ?? window.startsAt,
      endsAt: war?.ends_at ?? window.endsAt,
      nextOpensAt: open ? war!.ends_at : window.startsAt + FACTION_WAR.cycleHours * 60 * 60 * 1000,
      myPoints: mine ?? 0,
      standings,
      minPointsToClaim: FACTION_WAR.minPointsToClaim,
    };
  });

  const history = all<WarRow>(
    `SELECT * FROM faction_wars
     WHERE status = 'settled' AND winner_faction_id IS NOT NULL AND settled_at IS NOT NULL
     ORDER BY settled_at DESC LIMIT ?`,
    FACTION_WAR.historyLimit,
  ).map((row) => ({
    worldId: row.world_id,
    worldName: WAR_WORLD_BY_ID.get(row.world_id)?.name ?? row.world_id,
    cycle: row.cycle,
    settledAt: row.settled_at!,
    winner: factionRef(row.winner_faction_id),
  }));

  const myPoints = worlds.reduce((sum, world) => sum + world.myPoints, 0);
  const me = factionRef(char.faction);

  return {
    serverNow: now,
    worlds,
    me: me ? { ...me, points: myPoints } : null,
    openWorlds: worlds.filter((world) => world.open).length,
    nextWindowAt: window.endsAt,
    history,
    vendor: vendorView(char),
  };
}
