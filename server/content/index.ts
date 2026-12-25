/** Content registry + boot-time integrity validation. Broken content refuses to boot. */
import { ABILITIES, ABILITY_BY_ID, FORM_STATUS_IDS } from './abilities.ts';
import { BOSSES, BOSS_BY_ID, ENEMIES, WORLD_BOSSES } from './enemies.ts';
import { ITEM_BY_ID, ITEM_SET_BY_ID, ITEM_SETS, ITEM_TEMPLATES, RECIPES, itemAppearanceErrors } from './items.ts';
import { NPCS, PORTALS, LOCATION_BY_ID, LOCATIONS, WORLD_BY_ID, WORLDS } from './worlds.ts';
import { QUESTS } from './quests.ts';
import { DIALOGUES, DIALOGUE_LABEL_LIMIT, DIALOGUE_TEXT_LIMIT } from './dialogues.ts';
import { FACTIONS, factionRankErrors } from './factions.ts';
import { RAIDS } from './raids.ts';
import { COSMETIC_BY_ID, COSMETICS, COSMETIC_SLOTS } from './cosmetics.ts';
import { PASS_TIERS, passRewardErrors } from './pass.ts';
import { PREMIUM_TIERS, monetizationContentErrors, monetizationPassErrors } from './monetization.ts';
import { FURNITURE, FURNITURE_CATEGORIES, HOUSE_TYPES, MAX_HOUSE_SLOTS, MAX_HOUSE_STORAGE } from './housing.ts';
import { BACKGROUNDS, speciesFeatureErrors, speciesPercentErrors } from './species.ts';
import { avatarCandidateErrors, customizationContentErrors } from './customization.ts';
import { bodyAnchorErrors } from './bodyanchors.ts';
import { rigErrors } from './rigs.ts';
import { equipmentDollErrors } from './equipmentdoll.ts';
import { rigCompatibilityErrors } from './rigcompat.ts';
import { CROSS_BOSSES } from './crossboss.ts';
import { CADENCE_DAYS, CADENCE_EPOCH_MS, WORLD_WINDOWS } from './cadence.ts';
import {
  ACHIEVEMENTS,
  ACHIEVEMENT_BY_ID,
  ACHIEVEMENT_CATEGORIES,
  ACHIEVEMENT_GOLD_MAX,
  ACHIEVEMENT_GOLD_MIN,
  ACHIEVEMENT_ICONS,
  achievementRewardErrors,
} from './achievements.ts';
import { prestigeContentErrors } from './prestige.ts';
import { GOALS, GOAL_GOLD, GOAL_HORIZONS, GOAL_ICONS, GOAL_KINDS, GOAL_PROFESSIONS } from './goals.ts';
import { GUILD_LEVELS, GUILD_MISSION_BY_KEY } from './guilds.ts';
import { EXPEDITIONS } from './expeditions.ts';
import { bountyContentErrors } from './bounties.ts';
import { rotationContentErrors } from './rotation.ts';
import { companionContentErrors } from './companions.ts';
import { travelCompanionContentErrors } from './travelcompanions.ts';
import { mentorshipContentErrors } from './mentorship.ts';
import { noteContentErrors } from './notes.ts';
import { dungeonContentErrors } from './dungeons.ts';
import { fishingContentErrors } from './fishing.ts';

/** Bumped when the bootstrap payload gains content, so a cached client refetches it. */
export const CONTENT_VERSION = '1.1.0';

export function validateContent(): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  const unique = (kind: string, id: string) => {
    const key = `${kind}:${id}`;
    if (seen.has(key)) errors.push(`Duplicate ${kind} id: ${id}`);
    seen.add(key);
  };

  for (const w of WORLDS) unique('world', w.id);
  for (const l of LOCATIONS) unique('location', l.id);
  for (const e of [...ENEMIES, ...BOSSES]) unique('enemy', e.id);
  for (const a of ABILITIES) unique('ability', a.id);
  for (const i of ITEM_TEMPLATES) unique('item', i.id);
  for (const s of ITEM_SETS) unique('item set', s.id);
  for (const n of NPCS) unique('npc', n.id);
  for (const q of QUESTS) unique('quest', q.id);
  for (const d of DIALOGUES) unique('dialogue', d.id);
  for (const f of FACTIONS) unique('faction', f.id);
  for (const p of PORTALS) unique('portal', p.id);
  for (const r of RAIDS) unique('raid', r.id);
  for (const c of COSMETICS) unique('cosmetic', c.id);
  for (const b of CROSS_BOSSES) unique('cross boss', b.id);
  for (const a of ACHIEVEMENTS) unique('achievement', a.id);
  for (const g of GOALS) unique('goal', g.key);

  for (const i of ITEM_TEMPLATES) {
    if (i.setId && !ITEM_SET_BY_ID.has(i.setId)) errors.push(`Item ${i.id} belongs to unknown set ${i.setId}`);
    if (i.element && i.kind !== 'weapon') errors.push(`Item ${i.id} is a ${i.kind} with a weapon element`);
  }
  for (const set of ITEM_SETS) {
    const members = ITEM_TEMPLATES.filter((i) => i.setId === set.id).length;
    if (members < set.pieceCount) {
      errors.push(`Item set ${set.id} needs ${set.pieceCount} pieces but only ${members} exist`);
    }
  }

  const slots = new Set(COSMETIC_SLOTS.map((slot) => slot.id));
  for (const cosmetic of COSMETICS) {
    if (!slots.has(cosmetic.slot)) errors.push(`Cosmetic ${cosmetic.id} has unknown slot ${cosmetic.slot}`);
    if (cosmetic.source === 'store') {
      if (!Number.isInteger(cosmetic.price) || cosmetic.price <= 0) {
        errors.push(`Cosmetic ${cosmetic.id} needs a positive whole-number price`);
      }
      if (cosmetic.season) errors.push(`Store cosmetic ${cosmetic.id} must not carry a season`);
    } else if (cosmetic.source === 'pass') {
      if (cosmetic.price !== 0) errors.push(`Pass cosmetic ${cosmetic.id} must cost 0, not ${cosmetic.price}`);
      if (!cosmetic.season || !/^s\d+$/.test(cosmetic.season)) {
        errors.push(`Pass cosmetic ${cosmetic.id} needs a season tag like s1`);
      }
    } else if (cosmetic.source === 'premium') {
      if (cosmetic.price !== 0) errors.push(`Premium cosmetic ${cosmetic.id} must cost 0 gold, not ${cosmetic.price}`);
      if (!cosmetic.season || !/^s\d+$/.test(cosmetic.season)) {
        errors.push(`Premium cosmetic ${cosmetic.id} needs a season tag like s1`);
      }
    } else if (cosmetic.source === 'founder') {
      if (cosmetic.price !== 0) errors.push(`Founder cosmetic ${cosmetic.id} must cost 0 gold, not ${cosmetic.price}`);
      if (cosmetic.season) errors.push(`Founder cosmetic ${cosmetic.id} must not carry a season`);
    } else if (cosmetic.source === 'shards') {
      if (cosmetic.price !== 0) errors.push(`Shard cosmetic ${cosmetic.id} must cost 0 gold, not ${cosmetic.price}`);
      if (!Number.isInteger(cosmetic.shardPrice) || (cosmetic.shardPrice ?? 0) <= 0) {
        errors.push(`Shard cosmetic ${cosmetic.id} needs a positive whole-number shard price`);
      }
    } else {
      errors.push(`Cosmetic ${cosmetic.id} has unknown source ${String(cosmetic.source)}`);
    }
    if (cosmetic.source !== 'shards' && cosmetic.shardPrice !== undefined) {
      errors.push(`Cosmetic ${cosmetic.id} has a shard price without the shards source`);
    }
    for (const color of cosmetic.colors) {
      if (!/^#[0-9a-f]{6}$/i.test(color)) errors.push(`Cosmetic ${cosmetic.id} has a non-hex colour ${color}`);
    }
  }
  for (const slot of COSMETIC_SLOTS) {
    if (!COSMETICS.some((cosmetic) => cosmetic.slot === slot.id)) {
      errors.push(`Cosmetic slot ${slot.id} has no items`);
    }
  }

  // Guild expeditions: one definition per theme, each tied to a real world and
  // a real loot template, with ascending stage thresholds and a bounded week.
  for (const expedition of EXPEDITIONS) {
    unique('expedition', expedition.key);
    if (!WORLD_BY_ID.has(expedition.worldId)) {
      errors.push(`Expedition ${expedition.key} names unknown world ${expedition.worldId}`);
    }
    let lastStage = 0;
    for (const stage of expedition.stages) {
      if (!(stage > lastStage) || stage > 1) {
        errors.push(`Expedition ${expedition.key} needs ascending stage thresholds up to 1`);
      }
      lastStage = stage;
    }
    if (expedition.stages.length !== 3) errors.push(`Expedition ${expedition.key} needs exactly three stages`);
    for (const templateId of expedition.loot) {
      if (!ITEM_BY_ID.has(templateId)) {
        errors.push(`Expedition ${expedition.key} names unknown item ${templateId}`);
      }
    }
    if (expedition.itemCount < 3 || expedition.itemCount > 6) {
      errors.push(`Expedition ${expedition.key} must pay 3 to 6 items, not ${expedition.itemCount}`);
    }
    if (expedition.gold < 1) errors.push(`Expedition ${expedition.key} needs a gold pool`);
    if (expedition.guildXp < 1 || expedition.guildXp > 400) {
      errors.push(`Expedition ${expedition.key} must pay 1 to 400 guild experience a week`);
    }
    if (expedition.baseTarget < 1) errors.push(`Expedition ${expedition.key} needs a target`);
  }
  if (EXPEDITIONS.length < 2) errors.push('Expeditions need at least two definitions to rotate');

  const tiers = new Set<number>();
  let lastPoints = -1;
  for (const tier of PASS_TIERS) {
    if (tiers.has(tier.tier)) errors.push(`Pass tier ${tier.tier} is defined twice`);
    tiers.add(tier.tier);
    if (!Number.isInteger(tier.points) || tier.points <= lastPoints) {
      errors.push(`Pass tier ${tier.tier} needs points above the previous tier`);
    }
    lastPoints = tier.points;
    const reward = COSMETIC_BY_ID.get(tier.cosmeticId);
    if (!reward) errors.push(`Pass tier ${tier.tier} grants unknown cosmetic ${tier.cosmeticId}`);
    else if (reward.source !== 'pass') errors.push(`Pass tier ${tier.tier} grants a store item ${tier.cosmeticId}`);
  }
  for (const cosmetic of COSMETICS) {
    if (cosmetic.source === 'pass' && !PASS_TIERS.some((tier) => tier.cosmeticId === cosmetic.id)) {
      errors.push(`Pass cosmetic ${cosmetic.id} is not granted by any tier`);
    }
    if (cosmetic.source === 'premium' && !PREMIUM_TIERS.some((tier) => tier.cosmeticId === cosmetic.id)) {
      errors.push(`Premium cosmetic ${cosmetic.id} is not granted by any premium tier`);
    }
  }
  errors.push(...monetizationPassErrors());
  errors.push(...monetizationContentErrors());

  const houseIds = new Set<string>();
  for (const house of HOUSE_TYPES) {
    if (houseIds.has(house.id)) errors.push(`House ${house.id} is defined twice`);
    houseIds.add(house.id);
    if (!Number.isInteger(house.price) || house.price <= 0) {
      errors.push(`House ${house.id} needs a positive whole-number price`);
    }
    if (!Number.isInteger(house.slots) || house.slots < 1 || house.slots > MAX_HOUSE_SLOTS) {
      errors.push(`House ${house.id} needs 1 to ${MAX_HOUSE_SLOTS} slots`);
    }
    if (!Number.isInteger(house.storage) || house.storage < 1 || house.storage > MAX_HOUSE_STORAGE) {
      errors.push(`House ${house.id} needs 1 to ${MAX_HOUSE_STORAGE} storage stacks`);
    }
    for (const color of house.colors) {
      if (!/^#[0-9a-f]{6}$/i.test(color)) errors.push(`House ${house.id} has a non-hex colour ${color}`);
    }
  }

  const furnitureIds = new Set<string>();
  for (const item of FURNITURE) {
    if (furnitureIds.has(item.id)) errors.push(`Furniture ${item.id} is defined twice`);
    furnitureIds.add(item.id);
    if (!Number.isInteger(item.price) || item.price <= 0) {
      errors.push(`Furniture ${item.id} needs a positive whole-number price`);
    }
    if (!FURNITURE_CATEGORIES.includes(item.category)) {
      errors.push(`Furniture ${item.id} has unknown category ${String(item.category)}`);
    }
    for (const color of item.colors) {
      if (!/^#[0-9a-f]{6}$/i.test(color)) errors.push(`Furniture ${item.id} has a non-hex colour ${color}`);
    }
  }

  for (const w of WORLDS) {
    const hub = LOCATION_BY_ID.get(w.hubLocation);
    if (!hub) errors.push(`World ${w.id} hub location missing: ${w.hubLocation}`);
    else if (hub.worldId !== w.id) errors.push(`World ${w.id} hub ${hub.id} belongs to ${hub.worldId}`);
  }

  if (!Number.isInteger(CADENCE_DAYS) || CADENCE_DAYS < 7 || CADENCE_DAYS > 365) {
    errors.push(`The cadence needs 7 to 365 days, not ${CADENCE_DAYS}`);
  }
  if (!Number.isFinite(CADENCE_EPOCH_MS)) errors.push('The cadence epoch is not a date');
  const windows = new Map<number, string>();
  const scheduled = new Set<string>();
  for (const entry of WORLD_WINDOWS) {
    if (!WORLD_BY_ID.has(entry.worldId)) {
      errors.push(`Window names unknown world ${entry.worldId}`);
      continue;
    }
    if (scheduled.has(entry.worldId)) errors.push(`World ${entry.worldId} has two windows`);
    scheduled.add(entry.worldId);
    if (!Number.isInteger(entry.window)) errors.push(`World ${entry.worldId} has a non-integer window`);
    const owner = windows.get(entry.window);
    if (owner) errors.push(`Window ${entry.window} is shared by ${owner} and ${entry.worldId}`);
    windows.set(entry.window, entry.worldId);
    if (entry.headline.trim().length < 1 || entry.headline.length > 80) {
      errors.push(`World ${entry.worldId} needs a headline of 1 to 80 characters`);
    }
  }
  for (const w of WORLDS) {
    if (!scheduled.has(w.id)) errors.push(`World ${w.id} has no window`);
  }
  const numbers = [...windows.keys()].sort((a, b) => a - b);
  for (let i = 1; i < numbers.length; i += 1) {
    if (numbers[i]! !== numbers[i - 1]! + 1) {
      errors.push(`Windows ${numbers[i - 1]} and ${numbers[i]} skip a six-week step`);
    }
  }

  for (const l of LOCATIONS) {
    if (!WORLD_BY_ID.has(l.worldId)) errors.push(`Location ${l.id} has unknown world ${l.worldId}`);
    for (const exit of l.exits) if (!LOCATION_BY_ID.has(exit)) errors.push(`Location ${l.id} exit missing: ${exit}`);
    for (const e of l.enemies)
      if (!new Set([...ENEMIES.map((x) => x.id), ...BOSSES.map((b) => b.id)]).has(e))
        errors.push(`Location ${l.id} enemy missing: ${e}`);
    for (const r of l.resources) if (!ITEM_BY_ID.has(r)) errors.push(`Location ${l.id} resource missing: ${r}`);
    if (l.boss && !BOSSES.some((b) => b.id === l.boss)) errors.push(`Location ${l.id} boss missing: ${l.boss}`);
    if (l.hidden && !LOCATION_BY_ID.has(l.hidden.reveals))
      errors.push(`Location ${l.id} hidden target missing: ${l.hidden.reveals}`);
    if (l.raid && !RAIDS.some((r) => r.id === l.raid)) errors.push(`Location ${l.id} raid missing: ${l.raid}`);
  }

  for (const r of RAIDS) {
    if (!WORLD_BY_ID.has(r.worldId)) errors.push(`Raid ${r.id} world missing: ${r.worldId}`);
    const location = LOCATION_BY_ID.get(r.locationId);
    if (!location) errors.push(`Raid ${r.id} location missing: ${r.locationId}`);
    else if (location.raid !== r.id) errors.push(`Raid ${r.id} is not declared at ${r.locationId}`);
    if (!BOSSES.some((b) => b.id === r.bossId)) errors.push(`Raid ${r.id} boss missing: ${r.bossId}`);
    if (r.partySize !== 4) errors.push(`Raid ${r.id} must be a four-player encounter`);
    if (r.mechanics.length === 0) errors.push(`Raid ${r.id} has no mechanics`);
    for (const mechanic of r.mechanics) {
      if (mechanic.atHp <= 0 || mechanic.atHp > 1)
        errors.push(`Raid ${r.id} mechanic ${mechanic.id} has an invalid health threshold`);
      if (mechanic.value <= 0) errors.push(`Raid ${r.id} mechanic ${mechanic.id} has no value`);
    }
  }

  for (const n of NPCS) {
    if (!LOCATION_BY_ID.has(n.locationId)) errors.push(`NPC ${n.id} at unknown location ${n.locationId}`);
    for (const a of n.trains ?? []) if (!ABILITY_BY_ID.has(a)) errors.push(`NPC ${n.id} trains unknown ability ${a}`);
    for (const s of n.stock ?? []) if (!ITEM_BY_ID.has(s)) errors.push(`NPC ${n.id} stocks unknown item ${s}`);
  }

  for (const p of PORTALS) {
    if (!LOCATION_BY_ID.has(p.from)) errors.push(`Portal ${p.id} from missing: ${p.from}`);
    if (!LOCATION_BY_ID.has(p.to)) errors.push(`Portal ${p.id} to missing: ${p.to}`);
  }

  for (const q of QUESTS) {
    const giver = NPCS.find((n) => n.id === q.giver);
    if (!giver) errors.push(`Quest ${q.id} giver missing: ${q.giver}`);
    if (!WORLD_BY_ID.has(q.world)) errors.push(`Quest ${q.id} world missing: ${q.world}`);
    if (giver && LOCATION_BY_ID.get(giver.locationId)?.worldId !== q.world) {
      errors.push(`Quest ${q.id} giver ${q.giver} does not stand in ${q.world}`);
    }
    if (q.rewards.item && !ITEM_BY_ID.has(q.rewards.item))
      errors.push(`Quest ${q.id} reward item missing: ${q.rewards.item}`);
    if (q.rewards.ability && !ABILITY_BY_ID.has(q.rewards.ability))
      errors.push(`Quest ${q.id} reward ability missing: ${q.rewards.ability}`);
    for (const o of q.objectives) {
      if (o.type === 'kill' || o.type === 'boss') {
        const exists = ENEMIES.some((e) => e.id === o.target) || BOSSES.some((b) => b.id === o.target);
        if (!exists) errors.push(`Quest ${q.id} objective target missing: ${o.target}`);
      }
      if (o.type === 'gather' && !ITEM_BY_ID.has(o.target))
        errors.push(`Quest ${q.id} gather target missing: ${o.target}`);
      if (o.type === 'visit' && !LOCATION_BY_ID.has(o.target))
        errors.push(`Quest ${q.id} visit target missing: ${o.target}`);
      if (o.type === 'craft' && !RECIPES.some((recipe) => recipe.output === o.target))
        errors.push(`Quest ${q.id} craft target missing recipe: ${o.target}`);
      if (o.type === 'talk') {
        if (!NPCS.some((npc) => npc.id === o.target)) {
          errors.push(`Quest ${q.id} talk target missing: ${o.target}`);
        } else if (!DIALOGUES.some((dialogue) => dialogue.npcId === o.target)) {
          errors.push(`Quest ${q.id} talk target has no dialogue: ${o.target}`);
        }
      }
      if (o.type === 'deliver') {
        if (!ITEM_BY_ID.has(o.target)) errors.push(`Quest ${q.id} deliver item missing: ${o.target}`);
        if (!o.npc) errors.push(`Quest ${q.id} deliver objective needs an NPC`);
        else if (!NPCS.some((npc) => npc.id === o.npc)) {
          errors.push(`Quest ${q.id} deliver NPC missing: ${o.npc}`);
        }
      }
    }
    for (const pre of q.prereq)
      if (!QUESTS.some((x) => x.id === pre)) errors.push(`Quest ${q.id} prereq missing: ${pre}`);
  }
  // A prerequisite chain that loops would lock every quest on it forever, so
  // catch it at content load instead of in production.
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const hasCycle = (id: string): boolean => {
    if (visited.has(id)) return false;
    if (visiting.has(id)) return true;
    visiting.add(id);
    const def = QUESTS.find((x) => x.id === id);
    for (const pre of def?.prereq ?? []) if (hasCycle(pre)) return true;
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  for (const q of QUESTS) {
    if (hasCycle(q.id)) {
      errors.push(`Quest prerequisite cycle involving ${q.id}`);
      break;
    }
  }

  const dialogueNpcs = new Map<string, string>();
  for (const d of DIALOGUES) {
    if (!NPCS.some((n) => n.id === d.npcId)) errors.push(`Dialogue ${d.id} npc missing: ${d.npcId}`);
    else if (dialogueNpcs.has(d.npcId)) {
      errors.push(`NPC ${d.npcId} has two dialogues: ${dialogueNpcs.get(d.npcId)} and ${d.id}`);
    } else dialogueNpcs.set(d.npcId, d.id);

    const nodes = new Map<string, (typeof d.nodes)[number]>();
    for (const node of d.nodes) {
      if (nodes.has(node.id)) errors.push(`Dialogue ${d.id} node ${node.id} is defined twice`);
      nodes.set(node.id, node);
    }
    // Links are checked once every node is known, so order in the file is free.
    for (const node of d.nodes) {
      if (node.text.trim().length === 0) errors.push(`Dialogue ${d.id} node ${node.id} has no text`);
      if (node.text.length > DIALOGUE_TEXT_LIMIT) {
        errors.push(`Dialogue ${d.id} node ${node.id} text is over ${DIALOGUE_TEXT_LIMIT} characters`);
      }
      if (node.choices.length === 0) errors.push(`Dialogue ${d.id} node ${node.id} has no choices`);
      if (node.choices.length > 3) errors.push(`Dialogue ${d.id} node ${node.id} has more than three choices`);
      const choiceIds = new Set<string>();
      for (const choice of node.choices) {
        if (choiceIds.has(choice.id)) {
          errors.push(`Dialogue ${d.id} node ${node.id} has duplicate choice id ${choice.id}`);
        }
        choiceIds.add(choice.id);
        if (choice.label.trim().length === 0 || choice.label.length > DIALOGUE_LABEL_LIMIT) {
          errors.push(`Dialogue ${d.id} choice ${choice.id} needs a label of 1 to ${DIALOGUE_LABEL_LIMIT} characters`);
        }
        if (choice.nextNodeId !== null && !nodes.has(choice.nextNodeId)) {
          errors.push(`Dialogue ${d.id} choice ${choice.id} points at unknown node ${choice.nextNodeId}`);
        }
        if (choice.requiresQuest && !QUESTS.some((q) => q.id === choice.requiresQuest)) {
          errors.push(`Dialogue ${d.id} choice ${choice.id} needs unknown quest ${choice.requiresQuest}`);
        }
      }
    }

    if (!nodes.has(d.startNodeId)) {
      errors.push(`Dialogue ${d.id} start node missing: ${d.startNodeId}`);
      continue;
    }

    // Links may only loop through the start node: a branch can offer
    // "ask something else" back to the root, and nothing else may close a cycle.
    const onPath = new Set<string>();
    const seen = new Set<string>();
    const walk = (id: string): void => {
      const node = nodes.get(id);
      if (!node) return;
      if (onPath.has(id)) {
        errors.push(`Dialogue ${d.id} links back to ${id} without passing through the start node`);
        return;
      }
      if (seen.has(id)) return;
      seen.add(id);
      onPath.add(id);
      for (const choice of node.choices) {
        const next = choice.nextNodeId;
        if (next === null || next === d.startNodeId) continue;
        walk(next);
      }
      onPath.delete(id);
    };
    walk(d.startNodeId);

    const reached = new Set<string>();
    const stack = [d.startNodeId];
    while (stack.length) {
      const id = stack.pop()!;
      if (reached.has(id)) continue;
      reached.add(id);
      for (const choice of nodes.get(id)?.choices ?? []) {
        if (choice.nextNodeId !== null) stack.push(choice.nextNodeId);
      }
    }
    for (const node of d.nodes) {
      if (!reached.has(node.id))
        errors.push(`Dialogue ${d.id} node ${node.id} cannot be reached from ${d.startNodeId}`);
    }
  }

  for (const b of BACKGROUNDS) {
    if (!ABILITY_BY_ID.has(b.ability)) errors.push(`Background ${b.id} ability missing: ${b.ability}`);
    if (!ITEM_BY_ID.has(b.itemTemplate)) errors.push(`Background ${b.id} item missing: ${b.itemTemplate}`);
  }

  for (const e of [...ENEMIES, ...BOSSES]) {
    for (const l of e.loot)
      if (!ITEM_BY_ID.has(l.templateId)) errors.push(`Enemy ${e.id} loot missing: ${l.templateId}`);
  }
  for (const b of BOSSES) {
    for (const g of b.guaranteedLoot) if (!ITEM_BY_ID.has(g)) errors.push(`Boss ${b.id} guaranteed loot missing: ${g}`);
  }

  for (const wb of WORLD_BOSSES) {
    if (!BOSSES.some((b) => b.id === wb.bossId)) errors.push(`World boss ${wb.id} missing boss ${wb.bossId}`);
    if (!LOCATION_BY_ID.has(wb.locationId)) errors.push(`World boss ${wb.id} missing location ${wb.locationId}`);
    for (const t of wb.rewardTiers)
      if (t.item && !ITEM_BY_ID.has(t.item)) errors.push(`World boss ${wb.id} reward missing ${t.item}`);
  }

  const doors = new Map<string, string>();
  for (const xb of CROSS_BOSSES) {
    if (!BOSSES.some((b) => b.id === xb.bossId)) errors.push(`Cross boss ${xb.id} missing boss ${xb.bossId}`);
    if (!Number.isInteger(xb.maxHp) || xb.maxHp <= 0) errors.push(`Cross boss ${xb.id} needs a positive health pool`);
    if (!Number.isInteger(xb.respawnMinutes) || xb.respawnMinutes <= 0) {
      errors.push(`Cross boss ${xb.id} needs a positive respawn time`);
    }
    if (xb.rendezvous.length < 2) errors.push(`Cross boss ${xb.id} needs at least two rendezvous points`);
    const worlds = new Set(xb.rendezvous.map((door) => door.worldId));
    if (worlds.size < 2) errors.push(`Cross boss ${xb.id} must reach at least two worlds`);
    for (const door of xb.rendezvous) {
      if (!WORLD_BY_ID.has(door.worldId)) {
        errors.push(`Cross boss ${xb.id} rendezvous has unknown world ${door.worldId}`);
        continue;
      }
      const location = LOCATION_BY_ID.get(door.locationId);
      if (!location) {
        errors.push(`Cross boss ${xb.id} rendezvous has unknown location ${door.locationId}`);
        continue;
      }
      if (location.worldId !== door.worldId) {
        errors.push(`Cross boss ${xb.id} rendezvous ${door.locationId} belongs to ${location.worldId}`);
      }
      if (location.boss) errors.push(`Cross boss ${xb.id} rendezvous ${door.locationId} already has a boss`);
      if (WORLD_BOSSES.some((wb) => wb.locationId === door.locationId)) {
        errors.push(`Cross boss ${xb.id} rendezvous ${door.locationId} is a world-boss location`);
      }
      const owner = doors.get(door.locationId);
      if (owner) errors.push(`Cross boss ${xb.id} shares rendezvous ${door.locationId} with ${owner}`);
      doors.set(door.locationId, xb.id);
    }
    if (xb.rewardTiers.length === 0) errors.push(`Cross boss ${xb.id} has no reward tiers`);
    let lastDamage = 0;
    for (const tier of xb.rewardTiers) {
      if (!Number.isInteger(tier.minDamage) || tier.minDamage <= lastDamage) {
        errors.push(`Cross boss ${xb.id} needs reward tiers in rising damage order`);
      }
      lastDamage = tier.minDamage;
      if (!Number.isInteger(tier.gold) || tier.gold < 0) errors.push(`Cross boss ${xb.id} has a bad gold reward`);
      if (!Number.isInteger(tier.xp) || tier.xp <= 0) errors.push(`Cross boss ${xb.id} has a bad experience reward`);
      if (tier.item && !ITEM_BY_ID.has(tier.item)) errors.push(`Cross boss ${xb.id} reward missing ${tier.item}`);
    }
    for (const color of xb.colors) {
      if (!/^#[0-9a-f]{6}$/i.test(color)) errors.push(`Cross boss ${xb.id} has a non-hex colour ${color}`);
    }
  }

  const trades = new Set(['smithing', 'alchemy']);
  const discoveries = new Set(['known', 'tier', 'gather', 'fish', 'salvage']);
  for (const r of RECIPES) {
    if (!ITEM_BY_ID.has(r.output)) errors.push(`Recipe ${r.id} output missing ${r.output}`);
    for (const m of r.materials) if (!ITEM_BY_ID.has(m.id)) errors.push(`Recipe ${r.id} material missing ${m.id}`);
    if (!trades.has(r.profession)) errors.push(`Recipe ${r.id} names unknown trade ${String(r.profession)}`);
    if (!Number.isInteger(r.tier) || r.tier < 1 || r.tier > 5) {
      errors.push(`Recipe ${r.id} has a tier outside 1 to 5: ${r.tier}`);
    }
    if (!discoveries.has(r.discovery)) errors.push(`Recipe ${r.id} names unknown discovery ${String(r.discovery)}`);
    if (r.discovery === 'tier' && r.tier < 1) errors.push(`Recipe ${r.id} is found at a tier it can never reach`);
    if (r.discovery === 'gather' || r.discovery === 'fish' || r.discovery === 'salvage') {
      const condition = r.discoverOn;
      if (!condition) errors.push(`Recipe ${r.id} is discovered by a condition it does not name`);
      else if (condition.kind === 'gather' && !ITEM_BY_ID.has(condition.itemId)) {
        errors.push(`Recipe ${r.id} is discovered by gathering missing ${condition.itemId}`);
      } else if (condition.kind === 'fish' && !ITEM_BY_ID.has(condition.itemId)) {
        errors.push(`Recipe ${r.id} is discovered by catching missing ${condition.itemId}`);
      } else if (condition.kind === 'salvage' && (condition.minTier < 1 || condition.minTier > 5)) {
        errors.push(`Recipe ${r.id} is discovered by an impossible salvage tier`);
      }
    }
  }

  // Achievements may only name data that exists: a glyph the client draws, a
  // quest, a title, a dialogue, a pass tier. Gold stays inside the band so an
  // achievement is never a balance lever, and no title is granted twice.
  const icons = new Set<string>(ACHIEVEMENT_ICONS);
  const categories = new Set<string>(ACHIEVEMENT_CATEGORIES.map((entry) => entry.id));
  const grantedTitles = new Map<string, string>();
  const questTitles = new Set(
    QUESTS.map((quest) => quest.rewards.title).filter((title): title is string => Boolean(title)),
  );
  for (const achievement of ACHIEVEMENTS) {
    if (!icons.has(achievement.icon)) {
      errors.push(`Achievement ${achievement.id} uses unknown glyph ${achievement.icon}`);
    }
    if (!categories.has(achievement.category)) {
      errors.push(`Achievement ${achievement.id} has unknown category ${String(achievement.category)}`);
    }
    if (!Number.isInteger(achievement.gold) || achievement.gold < ACHIEVEMENT_GOLD_MIN) {
      errors.push(`Achievement ${achievement.id} pays under ${ACHIEVEMENT_GOLD_MIN} gold`);
    }
    if (achievement.gold > ACHIEVEMENT_GOLD_MAX) {
      errors.push(`Achievement ${achievement.id} pays over ${ACHIEVEMENT_GOLD_MAX} gold`);
    }
    if (achievement.title) {
      if (achievement.title.trim().length === 0 || achievement.title.length > 40) {
        errors.push(`Achievement ${achievement.id} needs a title of 1 to 40 characters`);
      }
      const other = grantedTitles.get(achievement.title);
      if (other)
        errors.push(`Achievement ${achievement.id} grants the title ${achievement.title}, also given by ${other}`);
      grantedTitles.set(achievement.title, achievement.id);
    }
    const check = achievement.check;
    if (check.kind === 'quest' && !QUESTS.some((quest) => quest.id === check.questId)) {
      errors.push(`Achievement ${achievement.id} names unknown quest ${check.questId}`);
    }
    if (check.kind === 'title' && !questTitles.has(check.title)) {
      errors.push(`Achievement ${achievement.id} names unknown title ${check.title}`);
    }
    if (check.kind === 'dialogue_flag' && !DIALOGUES.some((dialogue) => dialogue.id === check.dialogueId)) {
      errors.push(`Achievement ${achievement.id} names unknown dialogue ${check.dialogueId}`);
    }
    if (check.kind === 'pass_tier' && !PASS_TIERS.some((tier) => tier.tier === check.tier)) {
      errors.push(`Achievement ${achievement.id} names unknown pass tier ${check.tier}`);
    }
    if (check.kind === 'chain' && (check.length < 2 || check.length > QUESTS.length)) {
      errors.push(`Achievement ${achievement.id} needs a chain of 2 to ${QUESTS.length} quests`);
    }
    if (check.kind === 'chain_worlds' && (check.worlds < 2 || check.worlds > WORLDS.length)) {
      errors.push(`Achievement ${achievement.id} needs 2 to ${WORLDS.length} worlds`);
    }
    if (check.kind === 'arena_streak' && check.streak < 1) {
      errors.push(`Achievement ${achievement.id} needs a positive arena streak`);
    }
    if (check.kind === 'cosmetics' && check.count < 1) {
      errors.push(`Achievement ${achievement.id} needs a positive cosmetic count`);
    }
    if (check.kind === 'prestige' && (!Number.isInteger(check.count) || check.count < 1 || check.count > 100)) {
      errors.push(`Achievement ${achievement.id} needs a prestige count of 1 to 100`);
    }
  }

  // A goal is a promise: it says it can be finished. Every reference it names
  // must exist, its gold must match its horizon, and no two goals may hand out
  // the same title. A broken reference is a boot failure, not a row a player can
  // pin and never complete.
  const goalIcons = new Set<string>(GOAL_ICONS);
  const goalKinds = new Set<string>(GOAL_KINDS);
  const goalHorizons = new Set<string>(GOAL_HORIZONS.map((entry) => entry.id));
  const goalTitles = new Map<string, string>();
  if (GOAL_GOLD.short !== 50 || GOAL_GOLD.medium !== 150 || GOAL_GOLD.long !== 300) {
    errors.push('Goal gold must be 50 short, 150 medium and 300 long');
  }
  for (const goal of GOALS) {
    if (!goalIcons.has(goal.icon)) errors.push(`Goal ${goal.key} uses unknown glyph ${goal.icon}`);
    if (!goalKinds.has(goal.kind)) errors.push(`Goal ${goal.key} has unknown kind ${String(goal.kind)}`);
    if (!goalHorizons.has(goal.horizon)) {
      errors.push(`Goal ${goal.key} has unknown horizon ${String(goal.horizon)}`);
    }
    if (goal.title) {
      if (goal.title.trim().length === 0 || goal.title.length > 40) {
        errors.push(`Goal ${goal.key} needs a title of 1 to 40 characters`);
      }
      const other = goalTitles.get(goal.title);
      if (other) errors.push(`Goal ${goal.key} grants the title ${goal.title}, also given by ${other}`);
      goalTitles.set(goal.title, goal.key);
    }

    const ref = goal.ref;
    const questIds = ref.questIds ?? [];
    for (const questId of questIds) {
      if (!QUESTS.some((quest) => quest.id === questId)) errors.push(`Goal ${goal.key} names unknown quest ${questId}`);
    }
    for (let index = 1; index < questIds.length; index += 1) {
      const quest = QUESTS.find((entry) => entry.id === questIds[index]);
      if (quest && !quest.prereq.includes(questIds[index - 1]!)) {
        errors.push(`Goal ${goal.key} lists ${quest.id} after a quest that is not its prerequisite`);
      }
    }
    if (ref.achievementId && !ACHIEVEMENT_BY_ID.has(ref.achievementId)) {
      errors.push(`Goal ${goal.key} names unknown achievement ${ref.achievementId}`);
    }
    if (ref.dialogueId && !DIALOGUES.some((dialogue) => dialogue.id === ref.dialogueId)) {
      errors.push(`Goal ${goal.key} names unknown dialogue ${ref.dialogueId}`);
    }
    if (ref.passTier !== undefined && !PASS_TIERS.some((tier) => tier.tier === ref.passTier)) {
      errors.push(`Goal ${goal.key} names unknown pass tier ${ref.passTier}`);
    }
    if (ref.guildLevel !== undefined && !GUILD_LEVELS.some((level) => level.level === ref.guildLevel)) {
      errors.push(`Goal ${goal.key} names unknown guild level ${ref.guildLevel}`);
    }
    if (ref.guildMission && !GUILD_MISSION_BY_KEY.has(ref.guildMission)) {
      errors.push(`Goal ${goal.key} names unknown guild mission ${ref.guildMission}`);
    }
    for (const profession of ref.professions ?? []) {
      if (!(GOAL_PROFESSIONS as readonly string[]).includes(profession)) {
        errors.push(`Goal ${goal.key} names unknown profession ${profession}`);
      }
    }
    if (ref.questCount !== undefined && (!Number.isInteger(ref.questCount) || ref.questCount < 1)) {
      errors.push(`Goal ${goal.key} needs a positive quest count`);
    }
    if (ref.prestige !== undefined && (!Number.isInteger(ref.prestige) || ref.prestige < 1)) {
      errors.push(`Goal ${goal.key} needs a positive journey count`);
    }
    if (ref.cosmetics !== undefined && (ref.cosmetics < 1 || ref.cosmetics > COSMETICS.length)) {
      errors.push(`Goal ${goal.key} needs a cosmetic count of 1 to ${COSMETICS.length}`);
    }
    if (ref.worlds !== undefined && (ref.worlds < 2 || ref.worlds > WORLDS.length)) {
      errors.push(`Goal ${goal.key} needs 2 to ${WORLDS.length} worlds`);
    }
    if (ref.factionRep !== undefined && (!Number.isInteger(ref.factionRep) || ref.factionRep < 1)) {
      errors.push(`Goal ${goal.key} needs a positive faction reputation`);
    }
    if (ref.factionRank !== undefined) {
      const highest = Math.max(...FACTIONS.map((faction) => faction.ranks.length - 1));
      if (!Number.isInteger(ref.factionRank) || ref.factionRank < 1 || ref.factionRank > highest) {
        errors.push(`Goal ${goal.key} needs a faction rank of 1 to ${highest}`);
      }
    }
  }

  // Batches 19 to 21 keep their own rules beside their own data: achievement
  // extras, pass bundles, avatar art paths and species features.
  errors.push(...achievementRewardErrors());
  // The Second Journey's keepsakes and vows are data beside the batch that
  // applies them; an impossible cap or a reused title fails the boot.
  errors.push(...prestigeContentErrors());
  // The bounty board names existing enemies only, in the world they stand in,
  // and its reward stays under the ordinary-gold ceiling.
  errors.push(...bountyContentErrors());
  // The rotation is the published calendar: unique labels, real worlds and a
  // pool large enough that a fortnight never repeats a label.
  errors.push(...rotationContentErrors());
  // Companions name real worlds, quests, items and trades, and their bond
  // rewards are titles and a pose only.
  errors.push(...companionContentErrors());
  // Travel companions are earned through real quests or bosses, carry only a
  // stated stamina discount, and stay distinct from cosmetic mounts.
  errors.push(...travelCompanionContentErrors());
  // Mentorship names real consumables and keeps its honour titles unique.
  errors.push(...mentorshipContentErrors());
  // Patch notes are content: unique slug ids, real UTC dates, honest length
  // caps and newest-first order, so a typo cannot ship silently.
  errors.push(...noteContentErrors());
  // Every dungeon location owns a valid run: local enemies, 3 to 5 rooms and
  // a final mini-boss built from an existing definition.
  errors.push(...dungeonContentErrors());
  // Fishing spots name real locations and real material catches, with honest
  // weights and 6 to 10 catches across the set.
  errors.push(...fishingContentErrors());
  errors.push(...passRewardErrors());
  errors.push(...itemAppearanceErrors());
  errors.push(...speciesFeatureErrors());
  errors.push(...speciesPercentErrors());
  errors.push(...customizationContentErrors());
  errors.push(...avatarCandidateErrors());
  errors.push(...bodyAnchorErrors());
  // Batch 47: the canonical rig registry and one paperdoll entry per worn item.
  // A missing base file is reported by the preflight script, not a boot error.
  errors.push(...rigErrors());
  errors.push(...equipmentDollErrors());
  // Batch 48: one compatibility record per rig, with a back/front depth split,
  // a canonical look and the mask items that can land on it.
  errors.push(...rigCompatibilityErrors());
  // Every faction rank carries exactly one thing it does: a merchant discount
  // or one structured effect, with real worlds and exact titles.
  errors.push(...factionRankErrors());
  // Transformation forms are content: each form status belongs to one ability
  // that names a real quest, boss and consumable resource. No quest grants a
  // form directly, so the resource cannot be skipped.
  const formByStatus = new Map<string, string>();
  for (const ability of ABILITIES) {
    if (ability.form) {
      if (!ability.selfStatus || !FORM_STATUS_IDS.has(ability.selfStatus.id)) {
        errors.push(`Form ability ${ability.id} needs a form selfStatus`);
      }
      if (!QUESTS.some((quest) => quest.id === ability.form!.questId)) {
        errors.push(`Form ability ${ability.id} names unknown quest ${ability.form.questId}`);
      }
      if (!BOSS_BY_ID.has(ability.form.bossId)) {
        errors.push(`Form ability ${ability.id} names unknown boss ${ability.form.bossId}`);
      }
      const item = ITEM_BY_ID.get(ability.form.itemId);
      if (!item) errors.push(`Form ability ${ability.id} names unknown item ${ability.form.itemId}`);
      else if (item.kind !== 'material') errors.push(`Form ability ${ability.id} needs a material resource, not ${item.kind}`);
      if (!Number.isInteger(ability.form.itemQty) || ability.form.itemQty < 1) {
        errors.push(`Form ability ${ability.id} needs a positive whole resource quantity`);
      }
    }
    if (ability.selfStatus && FORM_STATUS_IDS.has(ability.selfStatus.id)) {
      if (!ability.form) errors.push(`Form ability ${ability.id} needs a form requirement`);
      const prior = formByStatus.get(ability.selfStatus.id);
      if (prior) errors.push(`Form status ${ability.selfStatus.id} belongs to ${prior} and ${ability.id}`);
      formByStatus.set(ability.selfStatus.id, ability.id);
    }
  }
  for (const statusId of FORM_STATUS_IDS) {
    if (!formByStatus.has(statusId)) errors.push(`Form status ${statusId} has no ability`);
  }
  for (const quest of QUESTS) {
    const grant = quest.rewards.ability;
    if (!grant) continue;
    const granted = ABILITY_BY_ID.get(grant);
    if (granted?.form) errors.push(`Quest ${quest.id} grants form ability ${grant} directly`);
  }

  return errors;
}

export function assertContentValid(): void {
  const errors = validateContent();
  if (errors.length) {
    console.error(`Content validation failed with ${errors.length} error(s):`);
    for (const e of errors) console.error(` - ${e}`);
    process.exit(1);
  }
}

export * from './worlds.ts';
export * from './abilities.ts';
export * from './enemies.ts';
export * from './items.ts';
export * from './species.ts';
export * from './quests.ts';
export * from './dialogues.ts';
export * from './factions.ts';
export * from './raids.ts';
export * from './expeditions.ts';
export * from './crossboss.ts';
export * from './cadence.ts';
export * from './companions.ts';
export * from './travelcompanions.ts';
export * from './mentorship.ts';
export * from './notes.ts';
export * from './fishing.ts';
