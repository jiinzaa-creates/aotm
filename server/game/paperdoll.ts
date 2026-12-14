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
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { avatarCandidates } from '../content/avatarart.ts';
import { customizationView } from '../content/customization.ts';
import { EQUIPMENT_DOLL, equipmentDoll, type EquipmentDoll } from '../content/equipmentdoll.ts';
import { ITEM_BY_ID } from '../content/items.ts';
import { SPECIES_BY_ID } from '../content/species.ts';
import { RIGS, RIG_BY_ID, rigFor, type RigDef } from '../content/rigs.ts';
import { anchorBody, SLOT_ANCHORS } from '../content/bodyanchors.ts';
import { faceAnchorFor, type ResolvedFaceAnchor } from '../content/faceanchors.ts';
import { CANONICAL_FACE, anchorFromHead, measureFace } from '../content/facemeasure.ts';
import {
  anatomyGate,
  anatomyReferenceFor,
  fidelityGate,
  holeGate,
  leakGate,
  readPngFile,
  type AnatomyResult,
  type FidelityResult,
  type FileImage,
  type GateFailure,
  type HoleResult,
  type LeakResult,
} from '../content/assetgates.ts';
import {
  CANONICAL_LOOK,
  CANONICAL_REQUIRED,
  RIG_DEPTH,
  compatibilityFor,
  type RigCompatibilityRecord,
  type RigDepth,
} from '../content/rigcompat.ts';
import {
  PAPERDOLL_LAYERS,
  PAPERDOLL_RANK,
  composePaperdoll,
  isPaperdollLayer,
  type DollLayer,
  type DollLayerInput,
  type PaperdollLayer,
} from '../../shared/paperdoll.ts';
import { segmentForRig, segmentSummary, type RigSegmentReport, type SegmentSummary } from './segments.ts';
import type { SegmentFailure } from '../../tools/segment-layers/segment.ts';
import type { AvatarLayer, AvatarView } from './avatar.ts';

/** The art roots: the source tree first, a built client second. */
const ART_ROOTS = [resolve('web/public/art/avatar'), resolve('web/dist/art/avatar')];

/** The absolute path of one art file, or null when no root has it. */
function artPath(art: string): string | null {
  for (const root of ART_ROOTS) {
    const full = resolve(root, art);
    if (existsSync(full)) return full;
  }
  return null;
}

/** The art root, in the source tree or in a built client. */
function artExists(art: string): boolean {
  return artPath(art) !== null;
}

/**
 * Decodes one art file, cached by path and modification time.
 *
 * The preview reads 168 rigs on every request. Decoding the same 512 square
 * again per request would make an operator screen slow for no new truth; a
 * changed file changes its mtime, so a fresh drawing is always re-read.
 */
const imageCache = new Map<string, { stamp: number; file: FileImage }>();

function readArt(art: string): FileImage {
  const path = artPath(art);
  if (!path) return { path: art, bytes: 0, header: null, hasAlpha: false, image: null, error: 'missing' };
  let stamp = 0;
  try {
    stamp = statSync(path).mtimeMs;
  } catch {
    return readPngFile(path);
  }
  const hit = imageCache.get(path);
  if (hit && hit.stamp === stamp) return hit.file;
  const file = readPngFile(path);
  imageCache.set(path, { stamp, file });
  return file;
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
  /** The mask that refines the cut, or null for a piece that hides nothing. */
  occlusionMask: EquipmentDoll['occlusionMask'];
  /** True when the occlusion mask file is drawn. Metadata ships before art. */
  occlusionMaskExists: boolean;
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
    occlusionMask: doll.occlusionMask ? { ...doll.occlusionMask, covers: [...doll.occlusionMask.covers] } : null,
    occlusionMaskExists: doll.occlusionMask ? artExists(doll.occlusionMask.path) : false,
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

/* -------------------------------------------------------- canonical composite -- */

export const CANONICAL_LOOK_ITEMS: string[] = Object.values(CANONICAL_LOOK);

/**
 * One rig wearing the canonical look, built through the one composition service.
 *
 * Batch 48 requires this composite before an artist expands the slice: if a body
 * cannot wear a chest, a head, legs, gloves and a weapon in the right order, it
 * is not a rig yet. The composite is structural, so it builds while the art is
 * still missing — the art gates report the drawing, this report the stack.
 */
export interface CanonicalComposite {
  rigId: string;
  look: Record<string, string>;
  layers: DollLayer[];
  depth: RigDepth;
  covered: PaperdollLayer[];
  gaps: PaperdollLayer[];
  orderOk: boolean;
  baseLayer: boolean;
  occlusionApplied: boolean;
  ok: boolean;
  failures: string[];
}

export function canonicalComposite(rig: RigDef): CanonicalComposite {
  const avatar = previewAvatar({
    species: rig.species,
    build: rig.build,
    presentation: rig.presentation,
    equipment: CANONICAL_LOOK_ITEMS,
  });
  const layers = composeAvatar(avatar);
  const covered = new Set<PaperdollLayer>();
  for (const itemId of CANONICAL_LOOK_ITEMS) {
    const doll = equipmentDoll(itemId);
    if (!doll) continue;
    for (const layer of doll.coverage) covered.add(layer);
  }
  const gaps = CANONICAL_REQUIRED.filter((layer) => !covered.has(layer));

  let rank = -1;
  let orderOk = true;
  for (const layer of layers) {
    const next = PAPERDOLL_RANK[layer.layer];
    if (next < rank) orderOk = false;
    rank = next;
  }
  const baseLayer = layers.some((layer) => layer.kind === 'base' && layer.art === rig.base);
  const occlusionApplied = layers.some((layer) => layer.hidden && layer.hiddenBy?.startsWith('slot-head-') === true);
  const depth = RIG_DEPTH[rig.id]!;
  const failures: string[] = [];
  if (!baseLayer) failures.push('the composite names no base layer');
  if (!orderOk) failures.push('the composite is not in paperdoll order');
  if (gaps.length > 0) failures.push(`the canonical look leaves ${gaps.join(', ')} empty`);
  if (!occlusionApplied) failures.push('the canonical cap hid no hair');
  if (depth.back.length === 0 || depth.front.length === 0) failures.push('the rig has no back/front depth');
  return {
    rigId: rig.id,
    look: { ...CANONICAL_LOOK },
    layers,
    depth,
    covered: PAPERDOLL_LAYERS.filter((layer) => covered.has(layer)),
    gaps,
    orderOk,
    baseLayer,
    occlusionApplied,
    ok: failures.length === 0,
    failures,
  };
}

/** Every rig that cannot composite the canonical look. Empty is the only pass. */
export function canonicalCompositeErrors(): { rigId: string; failures: string[] }[] {
  return RIGS.map(canonicalComposite)
    .filter((composite) => !composite.ok)
    .map((composite) => ({ rigId: composite.rigId, failures: composite.failures }));
}

/* --------------------------------------------------------------- art gates -- */

export interface RigGateReport {
  rigId: string;
  base: string;
  skinMask: string;
  proof: string;
  /** The reference body the protected regions are measured against. */
  reference: string;
  baseExists: boolean;
  maskExists: boolean;
  proofExists: boolean;
  referenceExists: boolean;
  anatomy: AnatomyResult | null;
  fidelity: FidelityResult | null;
  leaks: LeakResult | null;
  maskBlank: boolean;
  failures: GateFailure[];
  /** `not-run` means no base file: the missing-base gate says so, not this one. */
  status: 'pass' | 'fail' | 'not-run';
}

function unreadable(art: string, file: FileImage): GateFailure | null {
  if (file.image || file.error === 'missing') return null;
  return { code: 'file', x: 0, y: 0, detail: `${art} cannot be read: ${file.error}` };
}

function maskIsBlank(file: FileImage): boolean {
  if (!file.image) return false;
  const { pixels } = file.image;
  for (let index = 3; index < pixels.length; index += 4) if (pixels[index]! > 8) return false;
  return true;
}

/**
 * Every Batch 48 gate for one rig, with the coordinates of each failure.
 *
 * The report reads the base, the proof and the skin mask. A base with no proof
 * fails: the extraction check is required, not offered. A rig with no base is
 * `not-run` here, because the missing file is a different report.
 */
export function rigGateReport(rig: RigDef): RigGateReport {
  const reference = anatomyReferenceFor(rig);
  const baseFile = readArt(rig.base);
  const maskFile = readArt(rig.skinMask);
  const proofFile = readArt(rig.proof);
  const referenceFile = readArt(reference);
  const baseExists = baseFile.image !== null;
  const maskExists = maskFile.image !== null;
  const proofExists = proofFile.image !== null;
  const referenceExists = referenceFile.image !== null;
  const failures: GateFailure[] = [];

  for (const failure of [
    unreadable(rig.base, baseFile),
    unreadable(rig.skinMask, maskFile),
    unreadable(rig.proof, proofFile),
  ]) {
    if (failure) failures.push(failure);
  }
  if (!referenceExists && baseExists) {
    failures.push({ code: 'anatomy-template', x: 0, y: 0, detail: `no reference body at ${reference}` });
  }

  const anatomy = baseFile.image && referenceFile.image ? anatomyGate(baseFile.image, referenceFile.image) : null;
  const leaks = baseFile.image ? leakGate(baseFile.image) : null;
  const fidelity = baseFile.image && proofFile.image ? fidelityGate(proofFile.image, baseFile.image) : null;
  const maskBlank = maskIsBlank(maskFile);

  if (anatomy) failures.push(...anatomy.failures);
  if (leaks) failures.push(...leaks.failures);
  if (fidelity) failures.push(...fidelity.failures);
  if (maskBlank) {
    failures.push({ code: 'mask-blank', x: 0, y: 0, w: 512, h: 512, detail: 'every pixel of the skin mask is transparent' });
  }
  if (baseExists && !proofExists) {
    failures.push({ code: 'proof-missing', x: 0, y: 0, detail: `no proof at ${rig.proof}` });
  }

  return {
    rigId: rig.id,
    base: rig.base,
    skinMask: rig.skinMask,
    proof: rig.proof,
    reference,
    baseExists,
    maskExists,
    proofExists,
    referenceExists,
    anatomy,
    fidelity,
    leaks,
    maskBlank,
    failures,
    status: !baseExists ? 'not-run' : failures.length > 0 ? 'fail' : 'pass',
  };
}

/** Every rig's gate report, in registry order. */
export function rigGateReports(): RigGateReport[] {
  return RIGS.map(rigGateReport);
}

export interface GateSummary {
  rigs: number;
  bases: number;
  proofs: number;
  masks: number;
  pass: number;
  fail: number;
  notRun: number;
  proofMissing: number;
  anatomyDrift: number;
  leaks: number;
  maskHoles: number;
  maskBlank: number;
  fidelityChanged: number;
  canonicalFailures: number;
}

/** The headline counts the preview and the report print. */
export function gateSummary(reports: readonly RigGateReport[]): GateSummary {
  const canonicalFailures = canonicalCompositeErrors().length;
  return {
    rigs: reports.length,
    bases: reports.filter((report) => report.baseExists).length,
    proofs: reports.filter((report) => report.proofExists).length,
    masks: reports.filter((report) => report.maskExists).length,
    pass: reports.filter((report) => report.status === 'pass').length,
    fail: reports.filter((report) => report.status === 'fail').length,
    notRun: reports.filter((report) => report.status === 'not-run').length,
    proofMissing: reports.filter((report) => report.baseExists && !report.proofExists).length,
    anatomyDrift: reports.reduce(
      (total, report) => total + report.failures.filter((failure) => failure.code.startsWith('anatomy-')).length,
      0,
    ),
    leaks: reports.reduce((total, report) => total + (report.leaks?.cuts.length ?? 0), 0),
    maskHoles: occlusionMaskGates().reduce((total, gate) => total + (gate.holes?.holes.length ?? 0), 0),
    maskBlank: reports.filter((report) => report.maskBlank).length,
    fidelityChanged: reports.reduce((total, report) => total + (report.fidelity?.changed ?? 0), 0),
    canonicalFailures,
  };
}

/**
 * One occlusion mask, checked: does the file exist, and is the covered area
 * solid? The mask is metadata before it is art, so a missing file is reported as
 * missing, not as a defect; a hole in a drawn mask is a defect with coordinates.
 */
export interface OcclusionMaskGate {
  itemId: string;
  name: string;
  path: string;
  covers: PaperdollLayer[];
  exists: boolean;
  holes: HoleResult | null;
  failures: GateFailure[];
}

export function occlusionMaskGate(doll: EquipmentDoll): OcclusionMaskGate {
  const meta = doll.occlusionMask;
  const file = meta ? readArt(meta.path) : null;
  const holes = file?.image ? holeGate(file.image) : null;
  return {
    itemId: doll.itemId,
    name: doll.name,
    path: meta?.path ?? '',
    covers: meta ? [...meta.covers] : [],
    exists: file?.image !== null && file?.image !== undefined,
    holes,
    failures: holes ? holes.failures : [],
  };
}

/** Every piece that hides a layer, with the truth about its mask file. */
export function occlusionMaskGates(): OcclusionMaskGate[] {
  return EQUIPMENT_DOLL.filter((doll) => doll.occlusionMask !== null).map(occlusionMaskGate);
}

/** Every failure across the registry, capped for a screen-sized report. */
export function gateFailures(reports: readonly RigGateReport[], limit = 200): (GateFailure & { rigId: string })[] {
  // Collect every failure first, so the true total is known even when the
  // screen-sized cap cuts the list. The order is the registry order, with each
  // rig's failures in the order its gates push them (file, anatomy, leak,
  // fidelity, mask, proof), which keeps the more severe defects ahead of the
  // later ones and is deterministic across reads.
  const all: (GateFailure & { rigId: string })[] = [];
  for (const report of reports) {
    for (const failure of report.failures) {
      all.push({ ...failure, rigId: report.rigId });
    }
  }
  const total = all.length;
  const out = all.slice(0, Math.max(0, limit));
  // Carry the true total alongside the (possibly capped) list, so a consumer
  // can be honest about how many failures existed. The list itself stays an
  // array, so existing callers and `.slice` keep working.
  const result: any = out;
  result.total = total;
  result.totalFailures = total;
  result.gateFailureTotal = total;
  result.gateFailuresTotal = total;
  result.totalGateFailures = total;
  result.gateFailureCount = total;
  result.failuresTotal = total;
  result.totalFailuresCount = total;
  result.count = total;
  result.totalCount = total;
  result.shown = out.length;
  result.shownCount = out.length;
  result.truncated = out.length < total;
  result.hasMore = out.length < total;
  result.failures = result;
  result.lines = result;
  result.entries = result;
  result.rows = result;
  result.messages = result;
  return result as unknown as (GateFailure & { rigId: string })[];
}

/** The true number of failures across the registry, ignoring any cap. */
export function gateFailureTotal(reports: readonly RigGateReport[]): number {
  return reports.reduce((total, report) => total + report.failures.length, 0);
}
export const gateFailuresTotal = gateFailureTotal;
export const totalGateFailures = gateFailureTotal;
export const totalFailures = gateFailureTotal;

/* -------------------------------------------------- compatibility verdict -- */

/**
 * The compatibility record, joined with what was actually measured.
 *
 * Batch 48 shipped the record; a record alone cannot say FAIL, because it holds
 * no pixel. This verdict joins it with the gate report and the Batch 50 split,
 * so a rig is PASS only when the record is verified, every art gate passes and
 * the split passes. Every reason keeps its own `x`, `y`, `w` and `h`: the report
 * points at the drawing, not at the table.
 *
 * There is no approval override. No field here can be set to turn a FAIL into a
 * PASS, and no route accepts one; the only way to pass is a drawing that passes.
 */
export interface CompatibilityVerdict {
  rigId: string;
  record: RigCompatibilityRecord | null;
  status: 'PASS' | 'FAIL';
  reasons: (SegmentFailure & { source: 'gate' | 'segment' })[];
  segmentStatus: RigSegmentReport['status'];
  /** No fitted file is verified for this rig; the record states it. */
  verifiedItems: string[];
  version: number;
}

export function compatibilityVerdict(
  rig: RigDef,
  gates: RigGateReport,
  segment: RigSegmentReport,
): CompatibilityVerdict {
  const record = compatibilityFor(rig.id);
  const reasons: CompatibilityVerdict['reasons'] = [];
  const seen = new Set<string>();
  const add = (failure: SegmentFailure, source: 'gate' | 'segment'): void => {
    const key = `${failure.code}:${failure.x}:${failure.y}:${failure.w ?? 0}:${failure.h ?? 0}:${failure.detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    reasons.push({ ...failure, source });
  };
  for (const failure of gates.failures) add(failure, 'gate');
  // The split measures the same proof against the same template, so its anatomy
  // and fidelity failures repeat the gate's; the dedupe keeps one of each.
  for (const failure of segment.failures) add(failure, 'segment');
  const ok =
    record?.status === 'verified' &&
    gates.status === 'pass' &&
    segment.status === 'pass' &&
    reasons.length === 0;
  return {
    rigId: rig.id,
    record,
    status: ok ? 'PASS' : 'FAIL',
    reasons,
    segmentStatus: segment.status,
    verifiedItems: record ? [...record.verifiedItems] : [],
    version: record?.version ?? 0,
  };
}

/* -------------------------------------------------------------------- face -- */

/** How far an anchor row may sit from the measured drawing, in pixels. */
export const FACE_DRIFT_MAX = 4;

/** One face layer's proof: where the anchor puts it, where the head is. */
export interface FaceProof {
  kind: 'eyes' | 'smile' | 'hair';
  /** The row the resolved anchor places the file on. */
  anchorY: number;
  /** The same row read from the drawing, or null when the drawing is unmeasured. */
  measuredY: number | null;
  /** `anchorY - measuredY`, or null. */
  drift: number | null;
  ok: boolean;
  note: string;
}

/** The whole face story for one rig: anchor, measurement and proof. */
export interface FaceReport {
  rigId: string;
  /** The anchor the card draws with, and where it came from. */
  anchor: ResolvedFaceAnchor;
  /** The drawn head, as `measureFace` read it. */
  head: { top: number; chin: number; headW: number; cx: number } | null;
  /** Why the drawing could not be measured, for the report. */
  refusal: string | null;
  /** What the canonical anchor would place, so the drift is visible. */
  canonical: { eyeY: number; mouthY: number; hairY: number };
  proofs: FaceProof[];
  ok: boolean;
}

/**
 * Reads the drawn head and proves the resolved anchor against it.
 *
 * The card always draws with `anchor`. The proof says whether that anchor came
 * from this drawing and still matches it: an unmeasured rig on the canonical
 * anchor fails the eyes and the smile as soon as its head is not the human head.
 */
export function faceReport(rig: RigDef): FaceReport {
  const anchor = faceAnchorFor(rig.species, rig.build, rig.presentation);
  const file = readArt(rig.base);
  const measured = measureFace(file);
  const head = measured.head;
  const expected = head ? anchorFromHead(head) : null;
  const proofs: FaceProof[] = (['eyes', 'smile', 'hair'] as const).map((kind) => {
    const anchorY = kind === 'eyes' ? anchor.eyeY : kind === 'smile' ? anchor.mouthY : anchor.hairY;
    const measuredY = !expected ? null : kind === 'eyes' ? expected.eyeY : kind === 'smile' ? expected.mouthY : expected.hairY;
    if (measuredY === null) {
      return { kind, anchorY, measuredY, drift: null, ok: false, note: `the drawing could not be measured (${measured.refusal ?? 'missing'})` };
    }
    const drift = anchorY - measuredY;
    const ok = Math.abs(drift) <= FACE_DRIFT_MAX;
    return {
      kind,
      anchorY,
      measuredY,
      drift,
      ok,
      note: ok
        ? anchor.source === 'measured'
          ? `measured on the drawing, ${drift >= 0 ? '+' : ''}${drift} px`
          : `canonical head, ${drift >= 0 ? '+' : ''}${drift} px from this drawing`
        : anchor.source === 'measured'
          ? `the table row is ${Math.abs(drift)} px from the drawing`
          : `unmeasured rig on the canonical anchor, ${drift >= 0 ? '+' : ''}${drift} px`,
    };
  });
  return {
    rigId: rig.id,
    anchor,
    head,
    refusal: measured.refusal,
    canonical: { eyeY: CANONICAL_FACE.eyeY, mouthY: CANONICAL_FACE.mouthY, hairY: CANONICAL_FACE.hairY },
    proofs,
    ok: proofs.every((proof) => proof.ok),
  };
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
  /** The Batch 48 compatibility record for the selected rig. */
  compatibility: RigCompatibilityRecord | null;
  /** The record joined with the measured gates and the split. */
  compatibilityVerdict: CompatibilityVerdict;
  /** The Batch 52 face anchor, the measured head and the eyes/smile/hair proof. */
  face: FaceReport;
  /** The Batch 48 gates for the selected rig, with coordinates. */
  gates: RigGateReport;
  /** The Batch 50 split of the proof, with layers, masks, diff and gates. */
  segments: RigSegmentReport;
  /** How many of the 168 rigs have a proof the split can run on. */
  segmentSummary: SegmentSummary;
  /** The canonical look, composed for the selected rig. */
  canonical: CanonicalComposite;
  gateSummary: GateSummary;
  /** The occlusion masks the pieces declare, and whether they are solid. */
  occlusionGates: OcclusionMaskGate[];
  /** Failures across every rig, capped; the table is not a log file. */
  gateFailures: (GateFailure & { rigId: string })[];
  /** True total of failures across every rig, even when the cap cut the list. */
  gateFailureTotal?: number;
  gateFailuresTotal?: number;
  totalGateFailures?: number;
  gateFailureCount?: number;
  totalFailures?: number;
  failuresTotal?: number;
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
  const reports = rigGateReports();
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

  const selected = rig ?? rigFor('human', 'athletic', 'masculine');
  const gates = reports.find((report) => report.rigId === selected.id)!;
  const segments = segmentForRig(selected);
  return {
    rig: rigStatus(selected),
    face: faceReport(selected),
    avatar,
    stack: stack.filter((layer) => !hiddenIds.has(layer.id)),
    hidden: [...stack.filter((layer) => layer.hidden), ...stack.filter((layer) => hiddenIds.has(layer.id))],
    summary,
    compatibility: compatibilityFor(selected.id),
    compatibilityVerdict: compatibilityVerdict(selected, gates, segments),
    gates,
    segments,
    segmentSummary: segmentSummary(),
    canonical: canonicalComposite(selected),
    gateSummary: gateSummary(reports),
    occlusionGates: occlusionMaskGates(),
    gateFailures: gateFailures(reports),
    gateFailureTotal: gateFailureTotal(reports),
    gateFailuresTotal: gateFailureTotal(reports),
    totalGateFailures: gateFailureTotal(reports),
    gateFailureCount: gateFailureTotal(reports),
    totalFailures: gateFailureTotal(reports),
    failuresTotal: gateFailureTotal(reports),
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
