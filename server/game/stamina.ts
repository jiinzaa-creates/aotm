/**
 * Stamina recovery and travel cost.
 *
 * Stamina only returns while no fight is open. The rate is one point every two
 * minutes, read from the character's `last_seen` clock, so a player who closes
 * the tab still recovers at the same rate when they come back. A partial tick
 * is kept: the clock is moved back by the unused remainder instead of being
 * reset to now.
 */
import { one, run } from '../db.ts';
import type { Character } from '../core.ts';
import { derivedFor } from './character.ts';

/** One stamina point every two minutes, outside combat only. */
export const STAMINA_REGEN_MS = 120_000;
/** Every travel step costs this much, plus the destination's danger. */
export const TRAVEL_STAMINA_BASE = 4;

export function travelStaminaCost(danger: number): number {
  return TRAVEL_STAMINA_BASE + Math.max(0, danger);
}

export interface StaminaRecovery {
  regenerated: number;
  nextInMs: number;
  rateMs: number;
}

/** Applies whole regen ticks and reports when the next point arrives. */
export function applyOutOfCombatStaminaRegen(char: Character, now = Date.now()): StaminaRecovery {
  const inFight = one<{ id: string }>('SELECT id FROM encounters WHERE char_id = ?', char.id);
  if (inFight) return { regenerated: 0, nextInMs: STAMINA_REGEN_MS, rateMs: STAMINA_REGEN_MS };

  const row = one<{ last_seen: number }>('SELECT last_seen FROM characters WHERE id = ?', char.id);
  const lastSeen = Math.min(now, Number(row?.last_seen ?? now));
  const elapsed = Math.max(0, now - lastSeen);
  const max = derivedFor(char).maxStamina;
  const ticks = Math.floor(elapsed / STAMINA_REGEN_MS);
  const regenerated = Math.min(ticks, Math.max(0, max - char.stamina));
  const nextInMs = STAMINA_REGEN_MS - (elapsed % STAMINA_REGEN_MS);

  if (regenerated > 0) {
    char.stamina = Math.min(max, char.stamina + regenerated);
    run(
      'UPDATE characters SET stamina = ?, last_seen = ? WHERE id = ?',
      Math.round(char.stamina),
      now - (elapsed % STAMINA_REGEN_MS),
      char.id,
    );
  }
  return { regenerated, nextInMs, rateMs: STAMINA_REGEN_MS };
}
