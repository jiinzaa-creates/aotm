/** Experience, levels, titles, attribute points. */
import { TALENTS } from '../content/species.ts';
import type { Character } from '../core.ts';
import { xpToNext } from './formulas.ts';
import { eventModifiers } from './events.ts';
import { track } from './telemetry.ts';

export function talentMultiplier(talent: string): number {
  return TALENTS.find((t) => t.id === talent)?.xpMultiplier ?? 1;
}

export function xpMultiplier(char: Character): number {
  return talentMultiplier(char.talent) * (char.potential || 1);
}

export const LEVEL_TITLES: { level: number; title: string }[] = [
  { level: 5, title: 'Initiate of the Collapse' },
  { level: 10, title: 'Walker Between Worlds' },
  { level: 20, title: 'Named in Three Realms' },
  { level: 30, title: 'Dimensional Threat' },
  { level: 40, title: 'Peer of Gods' },
  { level: 50, title: 'Sovereign Candidate' },
];

export interface LevelResult {
  levelUps: number;
  titles: string[];
  xpGained: number;
}

export interface GrantXpOptions {
  /** Apply the character's talent/potential multiplier. Admin grants turn this off. */
  applyTalent?: boolean;
  /** Apply live XP events. Admin grants turn this off so a typed number is exact. */
  eventBoost?: boolean;
}

export function grantXp(char: Character, amount: number, options: GrantXpOptions = {}): LevelResult {
  const talent = options.applyTalent === false ? 1 : xpMultiplier(char);
  const event = options.eventBoost === false ? 1 : eventModifiers(char.worldId).xp;
  const gained = Math.max(0, Math.round(amount * talent * event));
  char.xp += gained;
  let levelUps = 0;
  const titles: string[] = [];
  let guard = 0;
  while (char.xp >= xpToNext(char.level) && guard++ < 500) {
    char.xp -= xpToNext(char.level);
    char.level += 1;
    char.attributePoints += 3;
    char.skillPoints += 1;
    levelUps++;
    for (const entry of LEVEL_TITLES) {
      if (entry.level === char.level && !char.titles.includes(entry.title)) {
        char.titles.push(entry.title);
        titles.push(entry.title);
      }
    }
  }
  if (levelUps > 0) track('level_up', { charId: char.id, userId: char.userId, props: { level: char.level } });
  return { levelUps, titles, xpGained: gained };
}

export function awardTitle(char: Character, title: string): boolean {
  if (!title || char.titles.includes(title)) return false;
  char.titles.push(title);
  return true;
}

export function xpBar(char: Character): { current: number; needed: number; percent: number } {
  const needed = xpToNext(char.level);
  return { current: char.xp, needed, percent: Math.min(100, Math.round((char.xp / needed) * 100)) };
}
