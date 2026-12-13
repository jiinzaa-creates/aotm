/**
 * What a faction rank actually does, read from the structured effect beside the
 * rank and never from its prose. Only the character's own faction counts, and a
 * rank qualifies at or above its reputation threshold.
 */
import { FACTION_BY_ID } from '../content/factions.ts';
import type { Character, FactionRankEffect } from '../core.ts';
import { grantTitle } from './character.ts';

/** The rank effects that qualify for this character, highest threshold first. */
export function qualifyingEffects(char: Character, kind: FactionRankEffect['kind']): FactionRankEffect[] {
  const faction = char.faction ? FACTION_BY_ID.get(char.faction) : undefined;
  if (!faction) return [];
  return faction.ranks
    .filter((rank) => rank.effect?.kind === kind && char.factionRep >= rank.rep)
    .map((rank) => rank.effect!)
    .reverse();
}

/** True when a qualifying rank waives the toll into this world. */
export function tollWaivedFor(char: Character, worldId: string): boolean {
  return qualifyingEffects(char, 'toll-waiver').some((effect) => effect.kind === 'toll-waiver' && effect.worldId === worldId);
}

/** The experience factor this character's ranks add while in this world. */
export function factionXpFactorFor(char: Character, worldId: string): number {
  let factor = 1;
  for (const effect of qualifyingEffects(char, 'xp-bonus')) {
    if (effect.kind !== 'xp-bonus' || effect.worldId !== worldId) continue;
    factor = Math.max(factor, 1 + effect.rate);
  }
  return factor;
}

/**
 * Grants the title of every qualifying title rank, once, and never takes one
 * back. Returns the title granted by this call, or null when nothing changed.
 */
export function syncFactionRankTitle(char: Character): string | null {
  let granted: string | null = null;
  for (const effect of qualifyingEffects(char, 'title')) {
    if (effect.kind !== 'title') continue;
    if (grantTitle(char, effect.title)) granted = effect.title;
  }
  return granted;
}
