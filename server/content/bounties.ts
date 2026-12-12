/**
 * The bounty board: named hunts that refresh on a fixed clock.
 *
 * Every hunt points at an enemy that already exists in a world. Nothing here
 * adds an enemy, a world, an item or a currency: a bounty pays gold and
 * experience for kills the player would already make, and only inside the named
 * world while the hunt is on the board.
 *
 * The slate is content, not a roll. A period key (UTC day or Monday-UTC week)
 * seeds an order over the same hunt pool for every player and every instance, so
 * two servers and a restart all show the same five daily hunts and two weekly
 * hunts. There is no reroll, no paid refresh and no per-player randomness.
 *
 * Composition rules, checked by the tests over a simulated year:
 *  - at most one hunt per world in a slate;
 *  - every daily slate includes at least one hunt a level-1 character can reach;
 *  - tiers follow the target's level band: standard 1–10, notable 11–25,
 *    dread 26 and above;
 *  - a slate shrinks when the pool cannot fill it, and never repeats a world.
 *
 * Gold is capped at the ordinary gold of the required kills plus a 25 percent
 * margin, so a bounty is a directed goal, not a better farm. Daily pays 5 hunts,
 * weekly pays 2.
 */
import { ENEMY_BY_ID } from './enemies.ts';
import { LOCATION_BY_ID, WORLD_BY_ID } from './worlds.ts';

export type BountyTier = 'standard' | 'notable' | 'dread';
export type BountySlateKind = 'daily' | 'weekly';

export const BOUNTY_DAY_MS = 86_400_000;
/** Same UTC day epoch as the daily reward and the faction war. */
export const BOUNTY_DAY_ANCHOR = Date.UTC(2026, 0, 1);
/** Monday 2026-01-05 00:00 UTC, the same weekly anchor as raids and expeditions. */
export const BOUNTY_WEEK_MS = 7 * BOUNTY_DAY_MS;
export const BOUNTY_WEEK_ANCHOR = Date.UTC(2026, 0, 5);

export const BOUNTY_DAILY_SIZE = 5;
export const BOUNTY_WEEKLY_SIZE = 2;
/** A bounty's gold may add this share over the ordinary gold of its kills. */
export const BOUNTY_GOLD_MARGIN = 0.25;
/** Progress older than this is pruned when the board is read. */
export const BOUNTY_PROGRESS_KEEP_MS = 60 * BOUNTY_DAY_MS;

export interface BountyTierDef {
  id: BountyTier;
  label: string;
  kills: number;
  /** Gold over the ordinary drop: 10, 15 and 20 percent. */
  goldBonus: number;
  /** Share of the kills' ordinary experience, so the hunt does not replace them. */
  xpShare: number;
  minLevel: number;
  maxLevel: number;
}

export const BOUNTY_TIERS: BountyTierDef[] = [
  { id: 'standard', label: 'Standard', kills: 3, goldBonus: 0.1, xpShare: 0.6, minLevel: 1, maxLevel: 10 },
  { id: 'notable', label: 'Notable', kills: 5, goldBonus: 0.15, xpShare: 0.7, minLevel: 11, maxLevel: 25 },
  { id: 'dread', label: 'Dread', kills: 8, goldBonus: 0.2, xpShare: 0.8, minLevel: 26, maxLevel: 99 },
];

export const BOUNTY_TIER_BY_ID = new Map<BountyTier, BountyTierDef>(BOUNTY_TIERS.map((tier) => [tier.id, tier]));

/** The fixed order of tiers in a slate; a short pool simply drops the extra. */
export const DAILY_SLATE_TIERS: BountyTier[] = ['standard', 'standard', 'notable', 'notable', 'dread'];
export const WEEKLY_SLATE_TIERS: BountyTier[] = ['notable', 'dread'];

export interface HuntTarget {
  worldId: string;
  enemyId: string;
  title: string;
  flavour: string;
}

/**
 * Hand-written hunt names and lines, one per existing enemy. A target outside
 * this list is never posted, so the slate can only name content that exists.
 */
export const BOUNTY_HUNT_POOL: HuntTarget[] = [
  {
    worldId: 'crossroads',
    enemyId: 'training-construct',
    title: 'Break the Practice Dummies',
    flavour: 'The yard constructs have started correcting the instructors. Put three back in their places.',
  },
  {
    worldId: 'verdant-frontier',
    enemyId: 'hedge-stalker',
    title: 'Thin the Hedgerows',
    flavour: 'Something in the green has learned to wait. Cut the waiting short.',
  },
  {
    worldId: 'verdant-frontier',
    enemyId: 'bandit-cutthroat',
    title: 'A Short Walk for a Long Blade',
    flavour: 'The toll on the forest road is paid in fear. Collect it back.',
  },
  {
    worldId: 'verdant-frontier',
    enemyId: 'thorn-wolf',
    title: 'Wolves at the Orchard Gate',
    flavour: 'The pack has stopped howling and started counting. Five fewer is a quiet night.',
  },
  {
    worldId: 'ashen-crown',
    enemyId: 'ash-wraith',
    title: 'Sweep the Cinders',
    flavour: 'The ash remembers names it should have forgotten. Send the wraiths back to the smoke.',
  },
  {
    worldId: 'ashen-crown',
    enemyId: 'grave-hound',
    title: 'Silence the Bone Hounds',
    flavour: 'They dig at the old barrows all night. Three mounds need their rest.',
  },
  {
    worldId: 'ashen-crown',
    enemyId: 'cinder-knight',
    title: 'Douse the Cinder Knight',
    flavour: 'A knight of embers still answers a forgotten oath. End the answering.',
  },
  {
    worldId: 'chakra-vale',
    enemyId: 'mist-shinobi',
    title: 'Count the Mist',
    flavour: 'Three shadows in the vale are not shadows. Count them once, and be done.',
  },
  {
    worldId: 'chakra-vale',
    enemyId: 'serpent-adept',
    title: 'The Vale Has Fangs',
    flavour: 'The serpent adepts sell patience by the coil. Break the stock.',
  },
  {
    worldId: 'aegis-metro',
    enemyId: 'quirk-thug',
    title: 'Street Toll, Refunded',
    flavour: 'The lower blocks pay for the privilege of walking home. Even the ledger.',
  },
  {
    worldId: 'aegis-metro',
    enemyId: 'razor-drone',
    title: 'Ground the Drones',
    flavour: 'They circle the transit lines looking for a reason. Give them none that flies.',
  },
  {
    worldId: 'ironhold-reach',
    enemyId: 'rust-raider',
    title: 'Rust in the Works',
    flavour: 'The raiders strip the reach one bolt at a time. Stop the inventory.',
  },
  {
    worldId: 'ironhold-reach',
    enemyId: 'scrap-scavenger',
    title: 'No Loose Parts',
    flavour: 'Every wreck in the reach has a buyer. Three buyers are too many.',
  },
  {
    worldId: 'ironhold-reach',
    enemyId: 'mech-hound',
    title: 'Leash the Mech Hounds',
    flavour: 'Their handlers left the signal on. Five hounds still hear it.',
  },
  {
    worldId: 'ninefold-peaks',
    enemyId: 'thunder-disciple',
    title: 'Quiet the Disciples',
    flavour: 'The peaks teach by striking. Take the lesson out of their hands.',
  },
  {
    worldId: 'ninefold-peaks',
    enemyId: 'cloud-beast',
    title: 'A Cloud That Bites',
    flavour: 'Something vast sleeps above the stair and wakes hungry. Do not let it finish waking.',
  },
  {
    worldId: 'lantern-court',
    enemyId: 'paper-wraith',
    title: 'Burn No Lamps',
    flavour: 'The wraiths fold themselves into invitations. Decline five of them.',
  },
  {
    worldId: 'lantern-court',
    enemyId: 'court-assassin',
    title: 'The Court Owes an Answer',
    flavour: 'An assassin in the lantern light is a message. Answer it.',
  },
  {
    worldId: 'hollow-moon',
    enemyId: 'oni-brute',
    title: 'Break the Moon Brutes',
    flavour: 'The brutes drink the pale light and call it wine. Eight hangovers are owed.',
  },
  {
    worldId: 'hollow-moon',
    enemyId: 'blood-moth',
    title: 'The Moths Are Hungry',
    flavour: 'They follow the moon, and the moon follows the wound. Close the door on both.',
  },
  {
    worldId: 'null-expanse',
    enemyId: 'void-choir',
    title: 'End the Choir',
    flavour: 'The expanse sings a note with no floor. Eight voices must finish.',
  },
  {
    worldId: 'null-expanse',
    enemyId: 'screaming-shard',
    title: 'Shatter the Scream',
    flavour: 'The shards scream where the world thinned. Make the thin place quieter.',
  },
  {
    worldId: 'throne-eternity',
    enemyId: 'god-shard',
    title: 'A Shard of a Throne',
    flavour: 'A splinter of something that called itself eternal still cuts the air. Eight cuts repaid.',
  },
  {
    worldId: 'glass-coast',
    enemyId: 'scrap-scavenger',
    title: 'The Coast Is Not a Scrapheap',
    flavour: 'The scavengers take what the tide leaves. The tide wants it back.',
  },
  {
    worldId: 'glass-coast',
    enemyId: 'razor-drone',
    title: 'Salt in the Rotors',
    flavour: 'Drones skim the glass for the sparkle of lost cargo. Ground the harvest.',
  },
  {
    worldId: 'bell-orchard',
    enemyId: 'orchard-wight',
    title: 'The Orchard Remembers',
    flavour: 'The wights tend trees older than the road. Tend them elsewhere.',
  },
  {
    worldId: 'bell-orchard',
    enemyId: 'bell-borer',
    title: 'Stop the Borers',
    flavour: 'Every bell in the orchard rings a different ruin. Silence the ones that chew.',
  },
];

export interface BountyDef {
  id: string;
  kind: BountySlateKind;
  periodStart: number;
  periodEnd: number;
  tier: BountyTier;
  tierLabel: string;
  worldId: string;
  worldName: string;
  enemyId: string;
  enemyName: string;
  level: number;
  count: number;
  gold: number;
  xp: number;
  title: string;
  flavour: string;
}

export function bountyTierForLevel(level: number): BountyTier {
  if (level >= 26) return 'dread';
  if (level >= 11) return 'notable';
  return 'standard';
}

/** FNV-1a: a stable order seed, no random source and no clock. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value;
}

export function bountyDayStart(now = Date.now()): number {
  return BOUNTY_DAY_ANCHOR + Math.floor((now - BOUNTY_DAY_ANCHOR) / BOUNTY_DAY_MS) * BOUNTY_DAY_MS;
}

export function bountyDayEnd(now = Date.now()): number {
  return bountyDayStart(now) + BOUNTY_DAY_MS;
}

export function bountyWeekStart(now = Date.now()): number {
  return BOUNTY_WEEK_ANCHOR + Math.floor((now - BOUNTY_WEEK_ANCHOR) / BOUNTY_WEEK_MS) * BOUNTY_WEEK_MS;
}

export function bountyWeekEnd(now = Date.now()): number {
  return bountyWeekStart(now) + BOUNTY_WEEK_MS;
}

export function bountyPeriodStart(kind: BountySlateKind, now = Date.now()): number {
  return kind === 'daily' ? bountyDayStart(now) : bountyWeekStart(now);
}

export function bountyPeriodIndex(kind: BountySlateKind, periodStart: number): number {
  const anchor = kind === 'daily' ? BOUNTY_DAY_ANCHOR : BOUNTY_WEEK_ANCHOR;
  const size = kind === 'daily' ? BOUNTY_DAY_MS : BOUNTY_WEEK_MS;
  return Math.floor((periodStart - anchor) / size);
}

/** Targets ordered for one period, tier by tier. Same input, same order, forever. */
function orderedTargets(tier: BountyTier, kind: BountySlateKind, periodStart: number): HuntTarget[] {
  const seed = `${kind}:${bountyPeriodIndex(kind, periodStart)}:${tier}`;
  return BOUNTY_HUNT_POOL.filter((target) => {
    const enemy = ENEMY_BY_ID.get(target.enemyId);
    return enemy && bountyTierForLevel(enemy.level) === tier;
  }).sort((a, b) => hash(`${seed}:${a.worldId}:${a.enemyId}`) - hash(`${seed}:${b.worldId}:${b.enemyId}`));
}

function makeBounty(
  target: HuntTarget,
  tier: BountyTier,
  kind: BountySlateKind,
  periodStart: number,
): BountyDef | null {
  const enemy = ENEMY_BY_ID.get(target.enemyId);
  const world = WORLD_BY_ID.get(target.worldId);
  if (!enemy || !world) return null;
  const tierDef = BOUNTY_TIER_BY_ID.get(tier)!;
  return {
    id: `${kind}-${bountyPeriodIndex(kind, periodStart)}-${target.worldId}`,
    kind,
    periodStart,
    periodEnd: periodStart + (kind === 'daily' ? BOUNTY_DAY_MS : BOUNTY_WEEK_MS),
    tier,
    tierLabel: tierDef.label,
    worldId: target.worldId,
    worldName: world.name,
    enemyId: enemy.id,
    enemyName: enemy.name,
    level: enemy.level,
    count: tierDef.kills,
    gold: Math.round(enemy.gold * tierDef.kills * (1 + tierDef.goldBonus)),
    xp: Math.round(enemy.xp * tierDef.kills * tierDef.xpShare),
    title: target.title,
    flavour: target.flavour,
  };
}

/**
 * The slate for one period. A tier slot is filled by the first ordered target
 * whose world is not already on the board; a tier with no free target leaves the
 * slate one card shorter. Daily always reserves the first standard slot for a
 * hunt a new character can reach (enemy level 1–2).
 */
export function bountySlateForPeriod(kind: BountySlateKind, periodStart: number): BountyDef[] {
  const slots = kind === 'daily' ? DAILY_SLATE_TIERS : WEEKLY_SLATE_TIERS;
  const used = new Set<string>();
  const out: BountyDef[] = [];
  const remaining = [...slots];

  if (kind === 'daily') {
    const reachable = orderedTargets('standard', kind, periodStart).find((target) => {
      const enemy = ENEMY_BY_ID.get(target.enemyId);
      return enemy && enemy.level <= 2;
    });
    const slot = remaining.indexOf('standard');
    if (reachable && slot >= 0) {
      const def = makeBounty(reachable, 'standard', kind, periodStart);
      if (def) {
        out.push(def);
        used.add(reachable.worldId);
        remaining.splice(slot, 1);
      }
    }
  }

  for (const tier of remaining) {
    const target = orderedTargets(tier, kind, periodStart).find((entry) => !used.has(entry.worldId));
    if (!target) continue;
    const def = makeBounty(target, tier, kind, periodStart);
    if (!def) continue;
    out.push(def);
    used.add(target.worldId);
  }
  return out;
}

export function bountySlatesAt(now = Date.now()): { daily: BountyDef[]; weekly: BountyDef[] } {
  return {
    daily: bountySlateForPeriod('daily', bountyDayStart(now)),
    weekly: bountySlateForPeriod('weekly', bountyWeekStart(now)),
  };
}

/**
 * Boot checks. Every hunt names a real enemy in its own world, its tier matches
 * the enemy's level band, the reward stays under the ceiling, and the pool can
 * fill the daily slate with a reachable hunt.
 */
export function bountyContentErrors(): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const target of BOUNTY_HUNT_POOL) {
    const enemy = ENEMY_BY_ID.get(target.enemyId);
    if (!enemy) {
      errors.push(`Bounty target ${target.enemyId} names an unknown enemy`);
      continue;
    }
    const homes = [...LOCATION_BY_ID.values()].filter((entry) => entry.enemies.includes(enemy.id));
    if (homes.length === 0) {
      errors.push(`Bounty enemy ${enemy.id} stands in no location`);
      continue;
    }
    if (!homes.some((entry) => entry.worldId === target.worldId)) {
      errors.push(`Bounty enemy ${enemy.id} is not in ${target.worldId}`);
    }
    if (!WORLD_BY_ID.has(target.worldId)) errors.push(`Bounty target ${target.enemyId} names an unknown world`);
    const key = `${target.worldId}:${target.enemyId}`;
    if (seen.has(key)) errors.push(`Bounty target ${key} is posted twice`);
    seen.add(key);
    if (target.title.trim().length < 3 || target.title.length > 80) {
      errors.push(`Bounty ${key} needs a title of 3 to 80 characters`);
    }
    if (target.flavour.trim().length < 10 || target.flavour.length > 240) {
      errors.push(`Bounty ${key} needs a flavour line of 10 to 240 characters`);
    }
    const tier = bountyTierForLevel(enemy.level);
    const tierDef = BOUNTY_TIER_BY_ID.get(tier)!;
    const gold = Math.round(enemy.gold * tierDef.kills * (1 + tierDef.goldBonus));
    const ordinary = enemy.gold * tierDef.kills;
    if (gold > Math.ceil(ordinary * (1 + BOUNTY_GOLD_MARGIN))) {
      errors.push(`Bounty ${key} pays ${gold} gold, over the ${ordinary} ordinary + margin`);
    }
    if (gold < 1 || Math.round(enemy.xp * tierDef.kills * tierDef.xpShare) < 1) {
      errors.push(`Bounty ${key} needs a positive reward`);
    }
  }

  const daily = bountySlateForPeriod('daily', BOUNTY_DAY_ANCHOR);
  const weekly = bountySlateForPeriod('weekly', BOUNTY_WEEK_ANCHOR);
  if (daily.length < 3) errors.push(`Daily slate has ${daily.length} hunts; the pool needs at least 3`);
  if (weekly.length < 2) errors.push(`Weekly slate has ${weekly.length} hunts; the pool needs at least 2`);
  for (const slate of [daily, weekly]) {
    const worlds = new Set<string>();
    for (const def of slate) {
      if (worlds.has(def.worldId)) errors.push(`Slate repeats world ${def.worldId}`);
      worlds.add(def.worldId);
      if (bountyTierForLevel(def.level) !== def.tier) {
        errors.push(`Bounty ${def.id} tier ${def.tier} does not match level ${def.level}`);
      }
    }
  }
  if (!daily.some((def) => def.level <= 2)) {
    errors.push('Daily slate has no hunt a new character can reach');
  }
  return errors;
}
