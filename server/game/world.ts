/** Travel, scouting, gathering, resting, trainers. */
import { all, one, run, tx } from '../db.ts';
import { LOCATION_BY_ID, NPC_BY_ID, NPCS_AT, PORTALS_FROM, WORLD_BY_ID } from '../content/worlds.ts';
import { ABILITY_BY_ID, abilityCostGold } from '../content/abilities.ts';
import { SPECIES_BY_ID } from '../content/species.ts';
import { ITEM_BY_ID, RECIPES } from '../content/items.ts';
import { PROFESSION_LABELS, gatherExtraChance } from '../content/professions.ts';
import type { AbilityDef, Character, EncounterState, LocationDef, NpcDef } from '../core.ts';
import { chance, pick, rollInt } from '../core.ts';
import { HttpError } from '../http.ts';
import {
  addItem,
  countMaterials,
  derivedFor,
  grantGold,
  knownAbilityIds,
  loadCharacterOrThrow,
  refreshDerived,
  saveCharacter,
  spendGold,
  teachAbility,
} from './character.ts';
import { generateItem } from './loot.ts';
import { progressQuestObjectives } from './quests.ts';
import { startWildEncounter } from './combat.ts';
import { activeRunForChar, dungeonLockMessage } from './dungeons.ts';
import { track } from './telemetry.ts';
import { travelStaminaQuote } from './travelcompanions.ts';
import { tollWaivedFor } from './factionranks.ts';
import { awardFor, consumeAccess, hasAccess } from './achievements.ts';
import { grantProfessionPoints, learnRecipe, professionTier } from './professions.ts';
import { QUEST_BY_ID } from '../content/quests.ts';
import { assertWorldOpen } from './cadence.ts';
import { markSkillPointSpent } from './firstSteps.ts';
import { consumeFormResource, formRequirementFor, type FormRequirementView } from './forms.ts';

export function discoveriesFor(charId: string): Set<string> {
  return new Set(
    all<{ location_id: string }>('SELECT location_id FROM discoveries WHERE char_id = ?', charId).map(
      (r) => r.location_id,
    ),
  );
}

export function knownLocations(charId: string): Set<string> {
  return discoveriesFor(charId);
}

export interface TravelResult {
  character: Character;
  location: LocationDef;
  encounter: EncounterState | null;
  message: string;
  toll: number;
  staminaSpent: number;
  companionId: string | null;
  companionName: string | null;
}

export function canReach(char: Character, from: LocationDef, to: LocationDef, discovered: Set<string>): boolean {
  if (from.exits.includes(to.id)) return true;
  if (discovered.has(to.id)) return true;
  return (PORTALS_FROM.get(from.id) ?? []).some((p) => p.to === to.id);
}

export function travel(charId: string, toId: string): TravelResult {
  return tx(() => {
    const activeRun = activeRunForChar(charId);
    if (activeRun) throw new HttpError(409, dungeonLockMessage(activeRun.id), 'dungeon_locked');
    const inFight = one<{ id: string }>('SELECT id FROM encounters WHERE char_id = ?', charId);
    if (inFight) throw new HttpError(409, 'Finish the fight before travelling.', 'in_encounter');
    const char = loadCharacterOrThrow(charId);
    const from = LOCATION_BY_ID.get(char.locationId);
    const to = LOCATION_BY_ID.get(toId);
    if (!from) throw new HttpError(400, 'You are nowhere. This is a bug.', 'bad_location');
    if (!to) throw new HttpError(404, 'That place does not exist.', 'bad_location');
    if (to.id === from.id) throw new HttpError(400, 'You are already there.', 'same_location');

    const discovered = discoveriesFor(charId);
    const portal = (PORTALS_FROM.get(from.id) ?? []).find((p) => p.to === to.id);
    if (!canReach(char, from, to, discovered)) {
      throw new HttpError(403, 'There is no route from here to there.', 'no_route');
    }

    // A world whose cadence window has not arrived refuses entry from another
    // world, and says so before any other gate. Players already inside keep
    // playing and travelling locally.
    if (to.worldId !== from.worldId) assertWorldOpen(to.worldId);

    const targetWorld = WORLD_BY_ID.get(to.worldId);
    if (!targetWorld) throw new HttpError(404, 'Unknown world.', 'bad_world');
    if (targetWorld.minPower > char.power) {
      throw new HttpError(
        403,
        `${targetWorld.name} rejects you: it requires power rating ${targetWorld.minPower}, you have ${char.power}.`,
        'power_gate',
      );
    }

    // The stamina check comes before the toll, so a step nobody can pay for in
    // stamina never takes gold first. One shared quote applies Wayfarer first,
    // then the active travel companion, each rounded down and never below 1.
    const quote = travelStaminaQuote(charId, to.danger);
    const staminaCost = quote.staminaCost;
    if (char.stamina < staminaCost)
      throw new HttpError(400, 'You are too exhausted to travel. Rest first.', 'no_stamina');
    const spent = run(
      'UPDATE characters SET stamina = stamina - ? WHERE id = ? AND stamina >= ?',
      staminaCost,
      charId,
      staminaCost,
    );
    if (spent.changes !== 1)
      throw new HttpError(400, 'You are too exhausted to travel. Rest first.', 'no_stamina');
    char.stamina = Math.max(0, char.stamina - staminaCost);

    let toll = 0;
    if (portal) {
      const req = portal.requirement;
      if (req.minPower && char.power < req.minPower) {
        throw new HttpError(403, `${portal.name} requires power rating ${req.minPower}.`, 'power_gate');
      }
      if (req.minLevel && char.level < req.minLevel) {
        throw new HttpError(403, `${portal.name} requires level ${req.minLevel}.`, 'level_gate');
      }
      if (req.item && countMaterials(charId, req.item) < 1) {
        throw new HttpError(403, `${portal.name} requires ${ITEM_BY_ID.get(req.item)?.name ?? req.item}.`, 'item_gate');
      }
      if (req.quest) {
        const questRow = one<{ status: string }>(
          'SELECT status FROM quests WHERE char_id = ? AND quest_id = ?',
          charId,
          req.quest,
        );
        if (!questRow || questRow.status === 'active') {
          throw new HttpError(
            403,
            `${portal.name} requires ${QUEST_BY_ID.get(req.quest)?.name ?? req.quest}.`,
            'quest_gate',
          );
        }
      }
      // A rank that waives the toll into a world makes the step free. The
      // waiver is read from the rank effect, keyed on the destination world, so
      // the row does not care which portal leads there and a return step still
      // charges unless its own destination is waived.
      toll = tollWaivedFor(char, to.worldId) ? 0 : portal.toll;
      if (toll > 0) spendGold(char, toll, { kind: 'shop', refType: 'travel_toll', refId: to.id });
    }

    char.locationId = to.id;
    char.worldId = to.worldId;

    for (const p of progressQuestObjectives(charId, 'visit', to.id, 1)) {
      void p;
    }

    run('UPDATE characters SET location_id = ?, world_id = ? WHERE id = ?', char.locationId, char.worldId, char.id);
    if (to.worldId !== from.worldId) {
      track('world_entered', { charId: char.id, userId: char.userId, props: { worldId: char.worldId } });
    }
    refreshDerived(char);
    run(
      'UPDATE characters SET stamina = ?, power = ?, hp = ?, energy = ? WHERE id = ?',
      Math.round(char.stamina),
      char.power,
      Math.round(char.hp),
      Math.round(char.energy),
      char.id,
    );

    let encounter: EncounterState | null = null;
    // Tests walk fixed routes to assert exact costs and quest progress; random
    // ambushes stay in live play so a test walk cannot fail on an unrelated roll.
    if (process.env.NODE_ENV !== 'test' && to.enemies.length && chance(to.encounterRate * 0.45)) {
      encounter = startWildEncounter(charId, pick(to.enemies));
    }

    const companionLine = quote.companionName ? `${quote.companionName} travels with you. ` : '';
    const message = portal
      ? `${portal.flavor} You arrive in ${to.name}${toll ? `, ${toll} gold lighter` : ''}. ${companionLine}You spend ${staminaCost} stamina.`
      : `You travel to ${to.name}. ${companionLine}You spend ${staminaCost} stamina.`;
    // A new world or a new discovery can settle a mark: read it now so the
    // record does not wait for an unrelated action.
    awardFor(charId);
    return {
      character: char,
      location: to,
      encounter,
      message,
      toll,
      staminaSpent: staminaCost,
      companionId: quote.companionId,
      companionName: quote.companionName,
    };
  });
}

export interface ScoutResult {
  message: string;
  discovered?: string;
  gold?: number;
  item?: string;
  stamina: number;
}

export function scout(charId: string): ScoutResult {
  const result = tx(() => {
    const char = loadCharacterOrThrow(charId);
    const location = LOCATION_BY_ID.get(char.locationId);
    if (!location) throw new HttpError(400, 'Unknown location.', 'bad_location');
    if (char.stamina < 8) throw new HttpError(400, 'Not enough stamina to scout.', 'no_stamina');
    char.stamina -= 8;
    const stats = derivedFor(char);
    const discovered = discoveriesFor(charId);

    if (location.hidden && !discovered.has(location.hidden.reveals)) {
      const roll = rollInt(1, 20) + Math.floor(stats.attrs.per / 2);
      if (roll >= location.hidden.dc) {
        run(
          'INSERT INTO discoveries (char_id, location_id, found_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
          charId,
          location.hidden.reveals,
          Date.now(),
        );
        run('UPDATE characters SET stamina = ? WHERE id = ?', Math.round(char.stamina), charId);
        return {
          message: `${location.hidden.text} A new path opens: ${LOCATION_BY_ID.get(location.hidden.reveals)?.name ?? 'somewhere hidden'}.`,
          discovered: location.hidden.reveals,
          stamina: Math.round(char.stamina),
        };
      }
      run('UPDATE characters SET stamina = ? WHERE id = ?', Math.round(char.stamina), charId);
      return {
        message: `You search carefully (${roll} vs ${location.hidden.dc}) and find nothing this time.`,
        stamina: Math.round(char.stamina),
      };
    }

    const roll = rollFloatLocal();
    if (roll < 0.35) {
      const gold = 10 + char.level * 6 + rollInt(0, 10);
      grantGold(char, gold, { kind: 'reward', refType: 'scout', refId: location.id });
      run('UPDATE characters SET stamina = ? WHERE id = ?', Math.round(char.stamina), charId);
      return { message: `You turn over a loose stone and find ${gold} gold.`, gold, stamina: Math.round(char.stamina) };
    }
    if (roll < 0.6) {
      const templateId = pick(['aether-dust', 'iron-ore', 'beast-hide', 'spirit-ember']);
      addItem(charId, generateItem(templateId, 'common'), 1, {
        kind: 'reward',
        refType: 'scout',
        refId: location.id,
      });
      run('UPDATE characters SET stamina = ? WHERE id = ?', Math.round(char.stamina), charId);
      return {
        message: `You find a cache of ${ITEM_BY_ID.get(templateId)?.name ?? templateId}.`,
        item: templateId,
        stamina: Math.round(char.stamina),
      };
    }
    run('UPDATE characters SET stamina = ? WHERE id = ?', Math.round(char.stamina), charId);
    return {
      message: 'You scout the area thoroughly and find nothing worth carrying.',
      stamina: Math.round(char.stamina),
    };
  });
  awardFor(charId);
  return result;
}

function rollFloatLocal(): number {
  return Math.random();
}

export interface GatherResult {
  message: string;
  itemId: string;
  itemName: string;
  qty: number;
  stamina: number;
  gathering: number;
  learned: string[];
  tierUp: number | null;
}

export function gather(charId: string, itemId: string): GatherResult {
  return tx(() => {
    // Consume the stamina conditionally so two gather requests racing on the
    // same character cannot both pass the check and grant twice: only the one
    // that actually moved the stamina row gathers.
    const consumed = run('UPDATE characters SET stamina = stamina - 6 WHERE id = ? AND stamina >= 6', charId);
    if (consumed.changes !== 1) throw new HttpError(400, 'Not enough stamina to gather.', 'no_stamina');
    const char = loadCharacterOrThrow(charId);
    const location = LOCATION_BY_ID.get(char.locationId);
    if (!location) throw new HttpError(400, 'Unknown location.', 'bad_location');
    if (!location.resources.includes(itemId))
      throw new HttpError(400, 'That resource is not found here.', 'no_resource');
    const template = ITEM_BY_ID.get(itemId);
    if (!template) throw new HttpError(404, 'Unknown resource.', 'no_resource');

    const stats = derivedFor(char);
    // The trade tier is read before the points this gather pays: a tier earned
    // here unlocks the next gather, never the one that earned it.
    const tradeTier = professionTier(char, 'gathering');
    const qty = 1 + (chance(gatherExtraChance(stats.attrs.per, tradeTier)) ? 1 : 0);
    addItem(charId, generateItem(itemId, 'common'), qty, { kind: 'reward', refType: 'gather', refId: itemId });

    // A gather that names a recipe's condition reveals that recipe for good.
    const learned: string[] = [];
    for (const recipe of RECIPES) {
      if (recipe.discovery !== 'gather' || recipe.discoverOn?.kind !== 'gather') continue;
      if (recipe.discoverOn.itemId !== itemId) continue;
      const name = learnRecipe(charId, recipe.id, 'gather');
      if (name) learned.push(name);
    }

    const points = qty + (template.tier >= 3 ? 1 : 0);
    const award = grantProfessionPoints(char, 'gathering', points);
    saveCharacter(char);

    for (const p of progressQuestObjectives(charId, 'gather', itemId, qty)) {
      void p;
    }

    const parts = [`You gather ${qty} × ${template.name}.`];
    if (award.tierUp) parts.push(`${PROFESSION_LABELS.gathering} reached ${award.tierName}.`);
    const revealed = [...award.learned, ...learned];
    if (revealed.length > 0) parts.push(`New recipe: ${revealed.join(', ')}.`);

    return {
      message: parts.join(' '),
      itemId,
      itemName: template.name,
      qty,
      stamina: Math.round(char.stamina),
      gathering: char.professions.gathering ?? 0,
      learned: revealed,
      tierUp: award.tierUp,
    };
  });
}

export function rest(charId: string): { hp: number; energy: number; stamina: number; message: string } {
  return tx(() => {
    const inFight = one<{ id: string }>('SELECT id FROM encounters WHERE char_id = ?', charId);
    if (inFight) throw new HttpError(409, 'Finish the fight before resting.', 'in_encounter');
    const char = loadCharacterOrThrow(charId);
    const location = LOCATION_BY_ID.get(char.locationId);
    if (!location?.resting) throw new HttpError(400, 'You cannot rest here. Find an inn or a town.', 'no_rest');
    const stats = derivedFor(char);
    char.hp = stats.maxHp;
    char.energy = stats.maxEnergy;
    char.stamina = stats.maxStamina;
    run(
      'UPDATE characters SET hp = ?, energy = ?, stamina = ? WHERE id = ?',
      Math.round(char.hp),
      Math.round(char.energy),
      Math.round(char.stamina),
      charId,
    );
    return {
      hp: Math.round(char.hp),
      energy: Math.round(char.energy),
      stamina: Math.round(char.stamina),
      message: `You rest in ${location.name}. Health, energy and stamina restored.`,
    };
  });
}

/* ------------------------------------------------------------- trainers --- */

export interface TrainerOffer {
  abilityId: string;
  name: string;
  tree: string;
  description: string;
  rarity: string;
  minLevel: number;
  cost: number;
  trainer: string;
  known: boolean;
  locked?: string;
  mastery: number;
  form?: FormRequirementView;
}

export function trainerOffers(char: Character): TrainerOffer[] {
  const npcs = NPCS_AT(char.locationId).filter((n) => n.role === 'trainer');
  const known = new Set(knownAbilityIds(char.id));
  const masteryRows = all<{ ability_id: string; mastery: number }>(
    'SELECT ability_id, mastery FROM abilities WHERE char_id = ?',
    char.id,
  );
  const mastery = new Map(masteryRows.map((r) => [r.ability_id, r.mastery]));
  const species = SPECIES_BY_ID.get(char.species);
  const offers: TrainerOffer[] = [];
  for (const npc of npcs) {
    for (const abilityId of npc.trains ?? []) {
      const def = ABILITY_BY_ID.get(abilityId);
      if (!def) continue;
      const discount = species?.affinity === def.tree ? 0.75 : 1;
      const alreadyKnown = known.has(abilityId);
      const form = def.form && !alreadyKnown ? formRequirementFor(char.id, def) ?? undefined : undefined;
      let locked: string | undefined;
      if (alreadyKnown) locked = undefined;
      else if (def.questOnly) locked = 'This art cannot be taught — it must be earned.';
      else {
        const missing: string[] = [];
        if (char.level < def.minLevel) missing.push(`Requires level ${def.minLevel}`);
        if (form && !form.ready) missing.push(...form.missing);
        if (missing.length > 0) locked = missing.join(' · ');
      }
      offers.push({
        abilityId,
        name: def.name,
        tree: def.tree,
        description: def.description,
        rarity: def.rarity,
        minLevel: def.minLevel,
        cost: def.form ? 0 : Math.round(abilityCostGold(def) * discount),
        trainer: npc.name,
        known: alreadyKnown,
        locked,
        mastery: mastery.get(abilityId) ?? 0,
        form,
      });
    }
  }
  return offers;
}

export interface LearnResult {
  ability: AbilityDef;
  /** Gold charged, zero when a skill point or a free learn paid. */
  cost: number;
  gold: number;
  payment: 'gold' | 'skill' | 'free' | 'form';
  free: boolean;
}

/**
 * Learns one art from a trainer on the spot.
 *
 * Three ways to pay, in this order: an unspent free learn from an achievement
 * (always used first, because it is one-use and the panel says so), one skill
 * point when the player asks for it, or the gold price. The checks are the same
 * whichever way is chosen, so a skill point cannot buy an art the trainer does
 * not offer.
 */
export function learnAbility(char: Character, abilityId: string, payment: 'gold' | 'skill' = 'gold'): LearnResult {
  const def = ABILITY_BY_ID.get(abilityId);
  if (!def) throw new HttpError(404, 'Unknown ability.', 'no_ability');
  const npc = NPCS_AT(char.locationId).find((n) => (n.trains ?? []).includes(abilityId));
  if (!npc) throw new HttpError(400, 'No trainer here teaches that.', 'no_trainer');
  if (def.questOnly) throw new HttpError(400, 'That art must be earned, not bought.', 'quest_only');
  const known = one<{ ability_id: string }>(
    'SELECT ability_id FROM abilities WHERE char_id = ? AND ability_id = ?',
    char.id,
    abilityId,
  );
  if (known) throw new HttpError(400, 'You already know that ability.', 'already_known');
  const formRequirement = def.form ? formRequirementFor(char.id, def) : null;
  if (char.level < def.minLevel) {
    const extra = formRequirement && !formRequirement.ready ? ` Also missing: ${formRequirement.missing.join('; ')}.` : '';
    throw new HttpError(400, `Requires level ${def.minLevel}.${extra}`, 'low_level');
  }
  if (def.form && formRequirement) {
    if (!formRequirement.ready) {
      throw new HttpError(
        400,
        `Form requirement not met: ${formRequirement.missing.join('; ')}.`,
        'form_requirement',
      );
    }
    return tx(() => {
      const alreadyKnown = one<{ ability_id: string }>(
        'SELECT ability_id FROM abilities WHERE char_id = ? AND ability_id = ?',
        char.id,
        abilityId,
      );
      if (alreadyKnown) throw new HttpError(400, 'You already know that ability.', 'already_known');
      if (!consumeFormResource(char.id, def)) {
        throw new HttpError(409, 'The form resource moved before it could be consumed.', 'item_moved');
      }
      teachAbility(char.id, abilityId);
      return { ability: def, cost: 0, gold: char.gold, payment: 'form' as const, free: false };
    });
  }

  const species = SPECIES_BY_ID.get(char.species);
  const discount = species?.affinity === def.tree ? 0.75 : 1;
  const cost = Math.round(abilityCostGold(def) * discount);

  if (hasAccess(char.id, 'free-ability-learn')) {
    return tx(() => {
      const alreadyKnown = one<{ ability_id: string }>(
        'SELECT ability_id FROM abilities WHERE char_id = ? AND ability_id = ?',
        char.id,
        abilityId,
      );
      if (alreadyKnown) throw new HttpError(400, 'You already know that ability.', 'already_known');
      if (!consumeAccess(char.id, 'free-ability-learn')) {
        throw new HttpError(400, 'That free learn was already used.', 'access_spent');
      }
      teachAbility(char.id, abilityId);
      return { ability: def, cost: 0, gold: char.gold, payment: 'free' as const, free: true };
    });
  }

  if (payment === 'skill') {
    if (char.skillPoints < 1) throw new HttpError(400, 'A skill point is needed to learn this way.', 'no_skill_point');
    return tx(() => {
      const alreadyKnown = one<{ ability_id: string }>(
        'SELECT ability_id FROM abilities WHERE char_id = ? AND ability_id = ?',
        char.id,
        abilityId,
      );
      if (alreadyKnown) throw new HttpError(400, 'You already know that ability.', 'already_known');
      const spent = run(
        'UPDATE characters SET skill_points = skill_points - 1 WHERE id = ? AND skill_points > 0',
        char.id,
      );
      if (spent.changes === 0) throw new HttpError(400, 'A skill point is needed to learn this way.', 'no_skill_point');
      char.skillPoints -= 1;
      teachAbility(char.id, abilityId);
      markSkillPointSpent(char.id);
      return { ability: def, cost: 0, gold: char.gold, payment: 'skill' as const, free: false };
    });
  }

  if (char.gold < cost) throw new HttpError(400, `Training costs ${cost} gold.`, 'insufficient_gold');

  return tx(() => {
    const alreadyKnown = one<{ ability_id: string }>(
      'SELECT ability_id FROM abilities WHERE char_id = ? AND ability_id = ?',
      char.id,
      abilityId,
    );
    if (alreadyKnown) throw new HttpError(400, 'You already know that ability.', 'already_known');
    spendGold(char, cost, { kind: 'shop', refType: 'trainer', refId: abilityId });
    teachAbility(char.id, abilityId);
    return { ability: def, cost, gold: char.gold, payment: 'gold' as const, free: false };
  });
}

export function npcsHere(locationId: string): NpcDef[] {
  return NPCS_AT(locationId).map((n) => NPC_BY_ID.get(n.id) ?? n);
}

export function npcById(id: string): NpcDef | undefined {
  return NPC_BY_ID.get(id);
}
