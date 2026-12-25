/** Experience, levels, titles, attribute points. */
import { TALENTS } from '../content/species.ts';
import type { Character } from '../core.ts';
import { xpToNext } from './formulas.ts';
import { EVENT_MULTIPLIER_CAP, eventModifiers } from './events.ts';
import { activeCompanionBonus } from './companionbonus.ts';
import { track } from './telemetry.ts';
import { CONSTRAINT_BY_ID, PRESTIGE_GATE_LEVEL } from '../content/prestige.ts';
import { xpKeepsakeBonusFor } from './prestige.ts';
import { sendToChar } from '../hub.ts';
import { factionXpFactorFor } from './factionranks.ts';
import { recordXp, type ReceiptContext } from './receipts.ts';
import { boostActive } from './boost.ts';

export function talentMultiplier(talent: string): number {
  return TALENTS.find((t) => t.id === talent)?.xpMultiplier ?? 1;
}

export function xpMultiplier(char: Character): number {
  // A Long Memory keepsake is a permanent share of every future journey. It is
  // read from the keepsake table, capped at +25%, and never sent by a client.
  return talentMultiplier(char.talent) * (char.potential || 1) * (1 + xpKeepsakeBonusFor(char.id));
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
  /** Apply the active companion's XP bonus. Fixed rewards turn this off. */
  companionBoost?: boolean;
  /** Apply the Ascendant Boost. Fixed rewards turn this off. */
  boost?: boolean;
  /** When present, the gained experience is written as a player receipt. */
  ledger?: ReceiptContext;
}

/**
 * One composition point for an XP event and the active companion's XP bonus.
 * The companion bonus is applied inside the event ceiling, so a +5% Tallow can
 * never push a ×3 event to ×3.15. At the cap the companion simply adds nothing
 * more, which is what "respect the cap" means.
 */
export function eventXpFactor(event: number, companionPct: number): number {
  const safeEvent = Math.max(0, event);
  const safeCompanion = Math.max(0, Math.min(5, companionPct));
  return Math.min(EVENT_MULTIPLIER_CAP, safeEvent * (1 + safeCompanion / 100));
}

export function grantXp(char: Character, amount: number, options: GrantXpOptions = {}): LevelResult {
  // A faction rank that pays experience in its own world joins the same
  // product as talent and the event, so the reward is rounded once. A fixed
  // grant (admin, daily, bounty) turns talent off and keeps its typed number.
  const talent =
    options.applyTalent === false ? 1 : xpMultiplier(char) * factionXpFactorFor(char, char.worldId);
  const event = options.eventBoost === false ? 1 : eventModifiers(char.worldId).xp;
  let companionPct = 0;
  if (options.companionBoost !== false) {
    const companion = activeCompanionBonus(char.id);
    if (companion?.channel === 'xp') companionPct = companion.pct;
  }
  const boostFactor =
    options.applyTalent !== false && options.boost !== false && boostActive(char.userId) ? 1.5 : 1;
  const gained = Math.max(0, Math.round(amount * talent * eventXpFactor(event, companionPct) * boostFactor));
  char.xp += gained;
  const startLevel = char.level;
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
  if (options.ledger && gained > 0) recordXp(char.id, gained, char.xp, options.ledger);
  if (levelUps > 0) track('level_up', { charId: char.id, userId: char.userId, props: { level: char.level } });
  // Reaching the gate closes the current journey. A vow held all the way is
  // paid its title here, once, and the player hears about the Second Journey
  // one time rather than on every level-up afterwards.
  if (startLevel < PRESTIGE_GATE_LEVEL && char.level >= PRESTIGE_GATE_LEVEL) {
    if (char.prestigeConstraint) {
      const vow = CONSTRAINT_BY_ID.get(char.prestigeConstraint);
      if (vow && !char.titles.includes(vow.title)) {
        char.titles.push(vow.title);
        titles.push(vow.title);
      }
    }
    track('prestige_journey_completed', {
      charId: char.id,
      userId: char.userId,
      props: { prestige: char.prestige, constraint: char.prestigeConstraint ?? 'none' },
    });
    sendToChar(char.id, {
      type: 'prestige',
      reason: 'open',
      count: char.prestige,
      gateLevel: PRESTIGE_GATE_LEVEL,
      at: Date.now(),
    });
  }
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
