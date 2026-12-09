/**
 * Cross-server bosses.
 *
 * A cross-server boss is one instance that players from several worlds can reach.
 * Content lists its rendezvous points; the fight itself is the existing shared
 * world-boss pool. The rendezvous is the only new idea: the same door exists in
 * more than one world, and every blow from any of them lands on one health bar.
 *
 * A rendezvous must not share a location with a world boss or another cross boss,
 * so the side card and the Join button always name one enemy.
 */

export interface CrossBossRendezvousDef {
  worldId: string;
  locationId: string;
}

export interface CrossBossDef {
  id: string;
  /** Boss content id; the enemy stats and abilities come from there. */
  bossId: string;
  name: string;
  tagline: string;
  /** Shared health pool, larger than a single-world boss. */
  maxHp: number;
  respawnMinutes: number;
  /** Two or more doors; each lists the world that owns the location. */
  rendezvous: CrossBossRendezvousDef[];
  rewardTiers: { minDamage: number; gold: number; xp: number; item?: string; rarityBonus: number }[];
  callToArms: string;
  colors: [string, string];
}

export const CROSS_BOSSES: CrossBossDef[] = [
  {
    id: 'xb-ember-crown',
    bossId: 'the-ashen-king',
    name: 'The Ember Crown',
    tagline: 'A crown of ash that surfaces wherever the ground remembers fire.',
    maxHp: 80_000,
    respawnMinutes: 25,
    rendezvous: [
      { worldId: 'verdant-frontier', locationId: 'old-watchtower' },
      { worldId: 'ashen-crown', locationId: 'broken-keep' },
      { worldId: 'aegis-metro', locationId: 'subway-depths' },
    ],
    rewardTiers: [
      { minDamage: 1, gold: 180, xp: 650, rarityBonus: 0.15 },
      { minDamage: 10_000, gold: 700, xp: 2400, item: 'aegis-plate', rarityBonus: 0.6 },
      { minDamage: 30_000, gold: 1800, xp: 6200, item: 'hunter-tag', rarityBonus: 1.1 },
    ],
    callToArms: 'The Ember Crown is above three ruins at once. Pick a door and hit it.',
    colors: ['#ff9d6b', '#2a1417'],
  },
  {
    id: 'xb-ninefold-echo',
    bossId: 'nine-echo-abbot',
    name: 'The Ninefold Echo',
    tagline: 'One answer, repeated in every room that kept a copy of it.',
    maxHp: 260_000,
    respawnMinutes: 35,
    rendezvous: [
      { worldId: 'ninefold-peaks', locationId: 'thunder-basin' },
      { worldId: 'lantern-court', locationId: 'silent-market' },
      { worldId: 'hollow-moon', locationId: 'oni-den' },
    ],
    rewardTiers: [
      { minDamage: 1, gold: 900, xp: 3000, rarityBonus: 0.25 },
      { minDamage: 25_000, gold: 2800, xp: 10_000, item: 'thunder-wraps', rarityBonus: 0.8 },
      { minDamage: 80_000, gold: 7000, xp: 24_000, item: 'spirit-weave-robe', rarityBonus: 1.5 },
    ],
    callToArms: 'The Ninefold Echo is answering from three worlds. Every hit lands on the same wound.',
    colors: ['#c4a6ff', '#1b1730'],
  },
  {
    id: 'xb-unwritten',
    bossId: 'the-unnameable',
    name: 'The Unwritten',
    tagline: 'A thing the multiverse has not decided how to finish.',
    maxHp: 900_000,
    respawnMinutes: 50,
    rendezvous: [
      { worldId: 'null-expanse', locationId: 'choir-of-static' },
      { worldId: 'throne-eternity', locationId: 'gallery-of-gods' },
      { worldId: 'hollow-moon', locationId: 'drowned-cathedral' },
    ],
    rewardTiers: [
      { minDamage: 1, gold: 3200, xp: 13_000, rarityBonus: 0.45 },
      { minDamage: 60_000, gold: 10_000, xp: 36_000, item: 'singularity-orb', rarityBonus: 1.2 },
      { minDamage: 180_000, gold: 24_000, xp: 90_000, item: 'void-crown', rarityBonus: 2.1 },
    ],
    callToArms: 'The Unwritten is open in three worlds. Its health is one number, and everyone can lower it.',
    colors: ['#9d9dff', '#0f0f1c'],
  },
];

export const CROSS_BOSS_BY_ID = new Map(CROSS_BOSSES.map((boss) => [boss.id, boss]));

/** Location to cross boss. A location can belong to at most one cross boss. */
export const CROSS_BOSS_AT_LOCATION = new Map(
  CROSS_BOSSES.flatMap((boss) => boss.rendezvous.map((door) => [door.locationId, boss] as const)),
);

export function crossBossAt(locationId: string): CrossBossDef | undefined {
  return CROSS_BOSS_AT_LOCATION.get(locationId);
}
