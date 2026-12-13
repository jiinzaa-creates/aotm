/**
 * The composition service: one stack, built from data, drawn by one card.
 *
 * The audit found seven screens composing an avatar by hand. Creation, the
 * Mirror, a profile, the equipment sheet, the wardrobe, an inspection card and a
 * guild row now all render `AvatarCard`, and the card draws the stack this module
 * builds. The preview tool calls the same function with a synthetic view, so what
 * an operator sees in the preview is the stack the game will draw — not a
 * separate mock.
 *
 * This module is read-only. It never writes a character, never touches gold,
 * power or equipment, and it never invents art: a missing file is reported as
 * missing, so the card falls back to the sigil exactly as it does in play.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { avatarCandidates } from '../content/avatarart.ts';
import { customizationView } from '../content/customization.ts';
import { EQUIPMENT_DOLL, equipmentDoll, type EquipmentDoll } from '../content/equipmentdoll.ts';
import { ITEM_BY_ID } from '../content/items.ts';
import { SPECIES_BY_ID } from '../content/species.ts';
import { RIGS, RIG_BY_ID, rigFor, type RigDef } from '../content/rigs.ts';
import { anchorBody, SLOT_ANCHORS } from '../content/bodyanchors.ts';
import {
  PAPERDOLL_LAYERS,
  composePaperdoll,
  isPaperdollLayer,
  type DollLayer,
  type DollLayerInput,
  type PaperdollLayer,
} from '../../shared/paperdoll.ts';
import type { AvatarLayer, AvatarView } from './avatar.ts';

/** The art root, in the source tree or in a built client. */
function artExists(art: string): boolean {
  return (
    existsSync(resolve('web/public/art/avatar', art)) || existsSync(resolve('web/dist/art/avatar', art))
  );
}

/** The story a preview needs about one rig: the body, its base and its gaps. */
export interface RigStatus {
  id: string;
  species: string;
  build: string;
  presentation: string;
  base: string;
  skinMask: string;
  baseExists: boolean;
  skinMaskExists: boolean;
  regions: RigDef['regions'];
  anchors: Record<string, [number, number]>;
}

export function rigStatus(rig: RigDef): RigStatus {
  const body = anchorBody(rig.species, rig.build, rig.presentation);
  return {
    id: rig.id,
    species: rig.species,
    build: rig.build,
    presentation: rig.presentation,
    base: rig.base,
    skinMask: rig.skinMask,
    baseExists: artExists(rig.base),
    skinMaskExists: artExists(rig.skinMask),
    regions: rig.regions,
    anchors: body.points,
  };
}

/** Every rig, in registry order, with the truth about its art. */
export function rigStatuses(): RigStatus[] {
  return RIGS.map(rigStatus);
}

/** One row of the contact sheet: a rig and whether its base file is drawn. */
export interface RigListEntry {
  id: string;
  species: string;
  build: string;
  presentation: string;
  base: string;
  skinMask: string;
  baseExists: boolean;
  skinMaskExists: boolean;
}

export function rigList(statuses: readonly RigStatus[] = rigStatuses()): RigListEntry[] {
  return statuses.map((rig) => ({
    id: rig.id,
    species: rig.species,
    build: rig.build,
    presentation: rig.presentation,
    base: rig.base,
    skinMask: rig.skinMask,
    baseExists: rig.baseExists,
    skinMaskExists: rig.skinMaskExists,
  }));
}

/** The trainers the audit measured: 168 rigs, 57 bases drawn, 111 missing. */
export interface RigSummary {
  rigs: number;
  bases: number;
  missing: number;
  missingIds: string[];
  missingBySpecies: Record<string, number>;
}

export function rigSummary(statuses: readonly RigStatus[] = rigStatuses()): RigSummary {
  const missingIds = statuses.filter((rig) => !rig.baseExists).map((rig) => rig.id);
  const missingBySpecies: Record<string, number> = {};
  for (const id of missingIds) {
    const species = id.split('-')[0]!;
    missingBySpecies[species] = (missingBySpecies[species] ?? 0) + 1;
  }
  return {
    rigs: statuses.length,
    bases: statuses.length - missingIds.length,
    missing: missingIds.length,
    missingIds,
    missingBySpecies,
  };
}

/**
 * How one worn item stands against one rig.
 *
 * `all-unverified` means the piece draws one generic file. That is not a failure
 * of the item, it is the state of the art: correct on the body it was drawn on,
 * unconfirmed on the others. The preview says so instead of hiding it.
 */
export interface EquipmentFit {
  itemId: string;
  name: string;
  slot: string;
  layer: PaperdollLayer;
  anchors: string[];
  occlusion: { hidesHair: boolean; hidesFace: boolean };
  coverage: PaperdollLayer[];
  fullSuit: boolean;
  rigs: EquipmentDoll['rigs'];
  art: string;
  artExists: boolean;
  /** True only when the art was checked for this rig. */
  verifiedForRig: boolean;
  status: 'verified' | 'unverified' | 'incompatible';
}

export function equipmentFit(doll: EquipmentDoll, rigId = ''): EquipmentFit {
  const verifiedForRig =
    doll.rigs === 'all-verified' || (Array.isArray(doll.rigs) && doll.rigs.includes(rigId));
  const incompatible = Array.isArray(doll.rigs) && doll.rigs.length > 0 && !doll.rigs.includes(rigId);
  return {
    itemId: doll.itemId,
    name: doll.name,
    slot: doll.slot,
    layer: doll.layer,
    anchors: [...doll.anchors],
    occlusion: { ...doll.occlusion },
    coverage: [...doll.coverage],
    fullSuit: doll.fullSuit,
    rigs: doll.rigs,
    art: doll.art,
    artExists: artExists(doll.art),
    verifiedForRig,
    status: incompatible ? 'incompatible' : verifiedForRig ? 'verified' : 'unverified',
  };
}

/** The equipment matrix: one row per worn item, for every rig or for one. */
export function equipmentMatrix(rigId?: string): EquipmentFit[] {
  return EQUIPMENT_DOLL.map((doll) => equipmentFit(doll, rigId ?? ''));
}

/** One worn item as a card layer, with its paperdoll station and occlusion. */
function toAvatarLayer(doll: EquipmentDoll, build: string, presentation: string, tint?: string): AvatarLayer {
  const item = ITEM_BY_ID.get(doll.itemId);
  return {
    slot: doll.slot,
    itemId: doll.itemId,
    itemName: item?.name ?? doll.itemId,
    art: doll.art,
    candidates: avatarCandidates(doll.art, build, presentation),
    layer: doll.layer,
    hidesHair: doll.occlusion.hidesHair,
    hidesFace: doll.occlusion.hidesFace,
    tint,
  };
}

/**
 * The stack for one avatar view, built from the same content the game reads.
 *
 * The order is the paperdoll order from `shared/paperdoll.ts`; this function
 * only names the inputs. A view with no customization (an old payload) still
 * composes: the base and the equipment draw, the picks are skipped.
 */
export function dollInputsForView(avatar: AvatarView): DollLayerInput[] {
  const layers: DollLayerInput[] = [];
  const view = avatar.customization;
  const base = view?.baseArt ?? avatar.baseArt;
  if (base) layers.push({ id: 'base', layer: 'base', kind: 'base', art: base });

  const featureLayer: Record<string, PaperdollLayer> = { behind: 'back', body: 'under', front: 'effects' };
  for (const feature of avatar.features) {
    if (!feature.art) continue;
    layers.push({
      id: `feature-${feature.id}`,
      layer: featureLayer[feature.layer] ?? 'under',
      kind: 'feature',
      art: feature.art,
      label: feature.label,
    });
  }

  if (view) {
    layers.push(
      { id: 'ears', layer: 'face', kind: 'ears', art: view.ears.art, candidates: view.ears.candidates, label: view.ears.label },
      { id: 'eyes', layer: 'eyes', kind: 'eyes', art: view.eyes.art, candidates: view.eyes.candidates, label: view.eyes.label },
      { id: 'smile', layer: 'face', kind: 'smile', art: view.smile.art, candidates: view.smile.candidates, label: view.smile.label },
      {
        id: 'hair',
        layer: 'front-hair',
        kind: 'hair',
        art: view.hairStyle.art,
        candidates: view.hairStyle.candidates,
        label: view.hairStyle.label,
      },
    );
    if (view.skinMask) {
      layers.push({ id: 'skin', layer: 'skin', kind: 'skin', art: view.skinMask });
    }
    if (view.presentation.id !== 'masculine') {
      // Rear hair is a separate drawing the art does not ship yet. The slot is
      // named so a missing rear file is a known gap, not a silent one.
      layers.push({ id: 'rear-hair', layer: 'rear-hair', kind: 'hair', art: null });
    }
  }

  for (const layer of avatar.layers) {
    const station = layer.layer && isPaperdollLayer(layer.layer) ? layer.layer : null;
    if (!station) continue;
    layers.push({
      id: `slot-${layer.slot}-${layer.itemId}`,
      layer: station,
      kind: 'equipment',
      art: layer.art,
      candidates: layer.candidates,
      label: layer.itemName,
      slot: layer.slot,
      itemId: layer.itemId,
      hidesHair: layer.hidesHair,
      hidesFace: layer.hidesFace,
    });
  }

  if (avatar.aura.source !== 'none') {
    layers.push({ id: 'aura', layer: 'aura', kind: 'aura', label: avatar.aura.style });
  }
  return layers;
}

/** The drawn stack for one view, in order, with occlusion applied. */
export function composeAvatar(avatar: AvatarView): DollLayer[] {
  return composePaperdoll(dollInputsForView(avatar));
}

/* ------------------------------------------------------------------ preview -- */

export interface PreviewPicks {
  hairStyle?: string;
  eyes?: string;
  smile?: string;
  ears?: string;
  skinTone?: string;
  auraStyle?: string;
  auraColor?: string;
}

export interface PreviewRequest {
  species: string;
  build: string;
  presentation: string;
  picks?: PreviewPicks;
  equipment?: string[];
  cosmetic?: string | null;
  /** Layer ids the operator switched off, so the preview can show the bones. */
  hidden?: string[];
  label?: string;
}

/**
 * A synthetic view for the preview: the same shape the game sends, built from a
 * rig and a pick list. It is never stored and never attached to a character, so
 * the preview cannot change an account.
 */
export function previewAvatar(request: PreviewRequest): AvatarView {
  const species = SPECIES_BY_ID.get(request.species) ?? SPECIES_BY_ID.get('human')!;
  const rig = rigFor(species.id, request.build, request.presentation);
  const stored = {
    bodyShape: rig.build,
    presentation: rig.presentation as 'masculine' | 'feminine' | 'androgynous',
    ...(request.picks?.hairStyle ? { hairStyle: request.picks.hairStyle } : {}),
    ...(request.picks?.eyes ? { eyes: request.picks.eyes } : {}),
    ...(request.picks?.smile ? { smile: request.picks.smile } : {}),
    ...(request.picks?.ears ? { ears: request.picks.ears } : {}),
    ...(request.picks?.skinTone ? { skinTone: request.picks.skinTone } : {}),
    ...(request.picks?.auraStyle ? { auraStyle: request.picks.auraStyle } : {}),
    ...(request.picks?.auraColor ? { auraColor: request.picks.auraColor } : {}),
  };
  const view = customizationView(species.id, stored);
  const equipment = (request.equipment ?? []).map((id) => equipmentDoll(id)).filter((doll): doll is EquipmentDoll => !!doll);
  const worn = equipment.map((doll) => toAvatarLayer(doll, rig.build, rig.presentation));
  const auraStyle = view.auraStyle.id;
  return {
    characterId: `preview-${rig.id}`,
    name: request.label ?? `${species.name} ${rig.build} ${rig.presentation}`,
    level: 1,
    speciesId: species.id,
    speciesName: species.name,
    speciesPalette: species.palette,
    titles: [],
    equipped: request.cosmetic
      ? [{ slot: 'outfit', id: request.cosmetic, name: request.cosmetic, colors: species.palette, rarity: 'common' }]
      : [],
    baseArt: view.baseArt,
    customization: view,
    features: (species.features ?? []).map((feature) => ({
      id: feature.id,
      label: feature.label,
      art: feature.art ?? null,
      layer: feature.layer,
    })),
    layers: worn,
    chips: [],
    wardrobe: [],
    aura:
      auraStyle === 'none'
        ? { source: 'none', style: 'none', color: null, colors: null }
        : { source: 'base', style: auraStyle as AvatarView['aura']['style'], color: view.auraColor.tint, colors: null },
    warp: {
      target: `${rig.build}-${rig.presentation}`,
      slots: SLOT_ANCHORS,
      bodies: {
        [`${rig.build}-${rig.presentation}`]: anchorBody(rig.species, rig.build, rig.presentation),
      },
    },
  };
}

/** Everything the preview screen needs, in one read. */
export interface PaperdollPreview {
  rig: RigStatus;
  avatar: AvatarView;
  stack: DollLayer[];
  hidden: DollLayer[];
  summary: RigSummary;
  /** The whole contact sheet: 168 rigs, each with the truth about its base. */
  contactSheet: RigListEntry[];
  /** The fits for the selected equipment, in pick order. */
  equipment: EquipmentFit[];
  /** Every worn item, so the preview can offer the whole wardrobe. */
  catalog: EquipmentFit[];
  missing: string[];
  incompatible: string[];
  gaps: PaperdollLayer[];
  layers: readonly PaperdollLayer[];
}

/**
 * Builds one preview from a request. `hidden` names layer ids the operator
 * switched off; the stack still reports them, so the overlay can say what is
 * missing rather than the picture quietly losing a piece.
 */
export function paperdollPreview(request: PreviewRequest): PaperdollPreview {
  const statuses = rigStatuses();
  const summary = rigSummary(statuses);
  const rig = RIG_BY_ID.get(`${request.species}-${request.build}-${request.presentation}`);
  const safe: PreviewRequest = {
    ...request,
    species: rig?.species ?? 'human',
    build: rig?.build ?? 'athletic',
    presentation: rig?.presentation ?? 'masculine',
  };
  const avatar = previewAvatar(safe);
  const stack = composeAvatar(avatar);
  const hiddenIds = new Set(request.hidden ?? []);
  const equipment = (request.equipment ?? []).map((id) => equipmentDoll(id)).filter((doll): doll is EquipmentDoll => !!doll);
  const fits = equipment.map((doll) => equipmentFit(doll, avatar.warp.target));
  const covered = new Set<PaperdollLayer>();
  for (const fit of fits) for (const layer of fit.coverage) covered.add(layer);
  // A look must at least fill the body it claims to wear, so the report lists a
  // gap when nothing covers a station the worn pieces promise.
  const required: PaperdollLayer[] = ['chest', 'legs', 'gloves', 'head'];
  const gaps = required.filter((layer) => !covered.has(layer));

  return {
    rig: rigStatus(rig ?? rigFor('human', 'athletic', 'masculine')),
    avatar,
    stack: stack.filter((layer) => !hiddenIds.has(layer.id)),
    hidden: [...stack.filter((layer) => layer.hidden), ...stack.filter((layer) => hiddenIds.has(layer.id))],
    summary,
    contactSheet: rigList(statuses),
    equipment: fits,
    catalog: EQUIPMENT_DOLL.map((doll) => equipmentFit(doll, avatar.warp.target)),
    missing: summary.missingIds,
    incompatible: fits.filter((fit) => fit.status === 'incompatible').map((fit) => fit.itemId),
    gaps,
    layers: PAPERDOLL_LAYERS,
  };
}

/** The equipment matrix grouped by slot, so the preview can print it. */
export function equipmentBySlot(): Record<string, EquipmentFit[]> {
  const out: Record<string, EquipmentFit[]> = {};
  for (const doll of EQUIPMENT_DOLL) {
    const fit = equipmentFit(doll);
    (out[doll.slot] ??= []).push(fit);
  }
  return out;
}
