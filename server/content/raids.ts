/**
 * Raid content: four-player encounters with a weekly per-character lockout and
 * scripted mechanics. A raid is an endgame version of a party boss: the same
 * shared encounter pool, but every member must be present and ready, the boss
 * carries mechanics that fire at health thresholds, and a clear locks every
 * participant out until the next weekly reset.
 */
export type RaidMechanicEffect = 'quake' | 'fortify' | 'mend';

export interface RaidMechanicDef {
  id: string;
  name: string;
  /** Fires when the boss is at or below this fraction of its maximum health. */
  atHp: number;
  effect: RaidMechanicEffect;
  /** Fraction of max health for quake damage and mend healing; defense bonus for fortify. */
  value: number;
  description: string;
  line: string;
}

export interface RaidDef {
  id: string;
  name: string;
  worldId: string;
  locationId: string;
  bossId: string;
  minLevel: number;
  minPower: number;
  partySize: 4;
  description: string;
  lore: string;
  mechanics: RaidMechanicDef[];
}

export const RAID_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Monday 2026-01-05 00:00 UTC: the anchor for every weekly lockout. */
export const RAID_PERIOD_ANCHOR = Date.UTC(2026, 0, 5);

/** Heal a shared boss without ever exceeding its maximum health. */
export function mendBossHealth(hp: number, maxHp: number, value: number): number {
  const current = Math.min(Math.max(0, hp), maxHp);
  return Math.min(maxHp, current + Math.max(1, Math.round(maxHp * value)));
}

/** Start of the current weekly lockout period, in UTC. */
export function raidPeriodStart(now = Date.now()): number {
  return RAID_PERIOD_ANCHOR + Math.floor((now - RAID_PERIOD_ANCHOR) / RAID_WEEK_MS) * RAID_WEEK_MS;
}

export function raidResetAt(now = Date.now()): number {
  return raidPeriodStart(now) + RAID_WEEK_MS;
}

export const RAIDS: RaidDef[] = [
  {
    id: 'sundered-spire',
    name: 'The Sundered Spire',
    worldId: 'aegis-metro',
    locationId: 'sundered-spire',
    bossId: 'spire-tyrant',
    minLevel: 20,
    minPower: 380,
    partySize: 4,
    description:
      'A broadcast tower that kept transmitting after the city stopped listening. Its warden has been editing the signal ever since.',
    lore: 'Four channels, one voice. The Spire does not want an audience; it wants a consensus.',
    mechanics: [
      {
        id: 'spire-collapse',
        name: 'Floor Collapse',
        atHp: 0.8,
        effect: 'quake',
        value: 0.18,
        description: 'At 80% health, the spire sheds a floor and every raider takes 18% of their maximum health.',
        line: 'The floor drops away in a clean, broadcast-ready square. Everyone falls with it.',
      },
      {
        id: 'spire-lockdown',
        name: 'Signal Lockdown',
        atHp: 0.5,
        effect: 'fortify',
        value: 0.5,
        description: 'At 50% health, the Tyrant hardens the signal, gaining 50% defense for four rounds.',
        line: 'The Tyrant locks the frequency. Every blow arrives through six inches of static.',
      },
      {
        id: 'spire-last-bell',
        name: 'Last Bell',
        atHp: 0.2,
        effect: 'quake',
        value: 0.25,
        description: 'At 20% health, the final broadcast hits every raider for 25% of their maximum health.',
        line: 'A bell that has no bell rings once. The sound goes through armour, teeth and memory.',
      },
    ],
  },
  {
    id: 'drowned-cathedral',
    name: 'The Drowned Cathedral',
    worldId: 'hollow-moon',
    locationId: 'drowned-cathedral',
    bossId: 'drowned-choir',
    minLevel: 28,
    minPower: 620,
    partySize: 4,
    description:
      'A cathedral built below the tide line, where the choir never stopped practicing. The water remembers every note.',
    lore: 'The congregation is still here. It has simply stopped needing lungs.',
    mechanics: [
      {
        id: 'choir-dirge',
        name: 'Dirge',
        atHp: 0.75,
        effect: 'quake',
        value: 0.15,
        description: 'At 75% health, the choir sings a dirge that deals 15% of every raider’s maximum health.',
        line: 'The choir inhales together. The water follows the sound into your lungs.',
      },
      {
        id: 'choir-mend',
        name: 'Perfect Pitch',
        atHp: 0.45,
        effect: 'mend',
        value: 0.12,
        description: 'At 45% health, the choir heals itself for 12% of its maximum health.',
        line: 'Every voice finds the same note. The wound in the water closes.',
      },
      {
        id: 'choir-fortify',
        name: 'Drowned Chorus',
        atHp: 0.2,
        effect: 'fortify',
        value: 0.6,
        description: 'At 20% health, the choir gains 60% defense for four rounds.',
        line: 'The congregation stands. There are more of them than the room can hold.',
      },
    ],
  },
];

export const RAID_BY_ID = new Map(RAIDS.map((raid) => [raid.id, raid]));
export const RAID_AT_LOCATION = new Map(RAIDS.map((raid) => [raid.locationId, raid]));
