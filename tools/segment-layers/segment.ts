/**
 * Batch 49: the segmentation extraction tool.
 *
 * Muse's gold evidence says which splits work and which do not: a morph-close
 * and fill-holes armour mask works, the weapon depth-splits at the purple orb,
 * the cloak takes the navy mask, but the shoulder occlusion, the skin arms and
 * the anatomy drift still fail review. This module does the split by named
 * colour rules, then runs the Batch 48 gates on the result. It does not repair
 * what it finds: no fill, no morph, no scale and no warp. The arm mask is the
 * arm mask, even when it is wrong, and the report says where.
 *
 * Coordinates do not move. Every layer is the proof's own canvas with the
 * proof's own pixels copied byte for byte, so a defect at x 206, y 82 is still
 * at x 206, y 82 in the layer, the mask, the diff map and the report.
 *
 * The rules file is operator input, not art. It names a layer, the colours that
 * belong to it and, when the drawing needs it, a depth split. Matching is HSL:
 * a hue band, a saturation band and a lightness band. A layer that matches no
 * pixel is allowed — that piece is not in this proof. The `head` layer is the
 * remainder: every drawn pixel no other rule claims.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  alphaBounds,
  alphaMask,
  encodePng,
  type PngImage,
} from '../../shared/pngalpha.ts';
import {
  anatomyGate,
  fidelityGate,
  holeGate,
  leakGate,
  type AnatomyBbox,
  type AnatomyBand,
  type Box,
  type GateCode,
  type GateFailure,
} from '../../server/content/assetgates.ts';

/** The four layers the directive names. */
export const SEGMENT_LAYERS = ['armour', 'cloak', 'weapon', 'head'] as const;
export type SegmentLayerId = (typeof SEGMENT_LAYERS)[number];

/** One inclusive band of a colour property. */
export type Range = [number, number];

export interface ColourMatch {
  /** Hue in degrees, 0–360. A band that crosses 360 wraps: [350, 10]. */
  hue?: Range;
  /** Saturation, 0–1. */
  sat?: Range;
  /** Lightness, 0–1. */
  light?: Range;
  /** Only match inside this box, in art-square pixels. */
  region?: Box;
}

export interface DepthSplit {
  /** The axis the operator splits on. */
  axis: 'x' | 'y';
  /** Pixels before this coordinate are behind the body; the rest are in front. */
  at: number;
}

export interface LayerRule {
  /** armour, cloak, weapon, head, or an extra piece the operator names. */
  id: string;
  /** The colours this layer owns. The head rule has none: it is the remainder. */
  match?: ColourMatch;
  /** Put the whole layer behind or in front of the body. */
  depth?: 'back' | 'front';
  /** Split the layer into `<id>-back` and `<id>-front` on a line. */
  depthSplit?: DepthSplit;
}

export interface SegmentRules {
  layers: LayerRule[];
}

export type SegmentFailureCode = GateCode | 'rules' | 'canvas' | 'size';

/** One defect, with the pixel it was found on. */
export interface SegmentFailure {
  code: SegmentFailureCode;
  x: number;
  y: number;
  w?: number;
  h?: number;
  /** The output layer the defect belongs to, when it is layer-local. */
  layer?: string;
  detail: string;
}

export interface SegmentLayer {
  /** The output name: `armour`, `weapon-back`, `cloak-front`, … */
  id: string;
  /** The rule that produced it. */
  ruleId: string;
  depth: 'back' | 'front' | null;
  image: PngImage;
  mask: PngImage;
  pixels: number;
  bbox: Box | null;
}

export interface SegmentInputs {
  proof: PngImage;
  template: PngImage;
  rules: SegmentRules;
  proofPath?: string;
  templatePath?: string;
  rulesPath?: string;
}

export interface SegmentMeasurements {
  tool: 'segment-layers';
  version: 1;
  canvas: { width: number; height: number } | null;
  inputs: { proof: string | null; template: string | null; rules: string | null };
  layers: {
    id: string;
    rule: string;
    depth: 'back' | 'front' | null;
    layer: string;
    mask: string;
    pixels: number;
    share: number;
    bbox: Box | null;
  }[];
  anatomy: {
    ok: boolean;
    bands: AnatomyBand[];
    bbox: AnatomyBbox;
  } | null;
  fidelity: {
    ok: boolean;
    changed: number;
    threshold: number;
    bbox: Box | null;
    samples: { x: number; y: number }[];
  } | null;
  leaks: { layer: string; cuts: number }[];
  holes: { layer: string; holes: number; pixels: number }[];
  failures: SegmentFailure[];
  ok: boolean;
}

export interface SegmentResult {
  ok: boolean;
  problems: string[];
  failures: SegmentFailure[];
  layers: SegmentLayer[];
  anatomy: ReturnType<typeof anatomyGate> | null;
  fidelity: ReturnType<typeof fidelityGate> | null;
  diffMap: PngImage | null;
  measurements: SegmentMeasurements;
}

/* ------------------------------------------------------------------ colours -- */

interface Hsl {
  h: number;
  s: number;
  l: number;
}

/** RGB to HSL. Hue is undefined for grey, so a hue band never matches it. */
export function hsl(r: number, g: number, b: number): Hsl {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const l = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return { h: Number.NaN, s: 0, l };
  const s = delta / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === red) h = 60 * (((green - blue) / delta) % 6);
  else if (max === green) h = 60 * ((blue - red) / delta + 2);
  else h = 60 * ((red - green) / delta + 4);
  if (h < 0) h += 360;
  return { h, s, l };
}

function inRange(value: number, range: Range): boolean {
  return value >= range[0] && value <= range[1];
}

function inHue(hue: number, range: Range): boolean {
  if (Number.isNaN(hue)) return false;
  return range[0] <= range[1] ? inRange(hue, range) : hue >= range[0] || hue <= range[1];
}

function inBox(x: number, y: number, box: Box): boolean {
  return x >= box.x && y >= box.y && x < box.x + box.w && y < box.y + box.h;
}

/** True when one pixel's colour and position satisfy the rule's match. */
export function matches(match: ColourMatch, x: number, y: number, colour: Hsl): boolean {
  if (match.region && !inBox(x, y, match.region)) return false;
  if (match.hue && !inHue(colour.h, match.hue)) return false;
  if (match.sat && !inRange(colour.s, match.sat)) return false;
  if (match.light && !inRange(colour.l, match.light)) return false;
  return true;
}

/* ------------------------------------------------------------------- rules -- */

/**
 * Checks the rules file before a single pixel is read.
 *
 * The four named layers must each appear exactly once, the head must be the
 * remainder (no match and no depth), every other layer must name a match, and a
 * layer cannot be both wholly behind the body and split into two. A rule that
 * cannot be applied is an error, not a silent default.
 */
export function validateRules(rules: SegmentRules, canvas?: { width: number; height: number }): string[] {
  const problems: string[] = [];
  if (!rules || typeof rules !== 'object' || !Array.isArray(rules.layers)) {
    return ['the rules file must be an object with a layers array'];
  }
  const seen = new Set<string>();
  for (const [index, rule] of rules.layers.entries()) {
    const at = `layer ${index + 1}`;
    if (!rule || typeof rule !== 'object') {
      problems.push(`${at} is not an object`);
      continue;
    }
    if (typeof rule.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(rule.id)) {
      problems.push(`${at} needs a lowercase id`);
      continue;
    }
    if (seen.has(rule.id)) problems.push(`${at}: the id ${rule.id} repeats`);
    seen.add(rule.id);
    if (rule.depth && !['back', 'front'].includes(rule.depth)) problems.push(`${rule.id}: depth must be back or front`);
    if (rule.depth && rule.depthSplit) problems.push(`${rule.id}: depth and depthSplit cannot both be set`);
    if (rule.depthSplit) {
      const split = rule.depthSplit;
      if (split.axis !== 'x' && split.axis !== 'y') problems.push(`${rule.id}: depthSplit axis must be x or y`);
      if (!Number.isInteger(split.at) || split.at < 0) problems.push(`${rule.id}: depthSplit at must be a whole pixel`);
      if (canvas && Number.isInteger(split.at) && split.at > (split.axis === 'x' ? canvas.width : canvas.height)) {
        problems.push(`${rule.id}: depthSplit at ${split.at} is outside the canvas`);
      }
    }
    if (rule.id === 'head') {
      if (rule.match) problems.push('head is the remainder and cannot match a colour');
      if (rule.depth || rule.depthSplit) problems.push('head is the base body and cannot be depth-split');
      continue;
    }
    if (!rule.match) problems.push(`${rule.id}: a colour layer needs a match`);
    else problems.push(...validateMatch(rule.id, rule.match, canvas));
  }
  for (const id of SEGMENT_LAYERS) {
    if (!seen.has(id)) problems.push(`the rules file has no ${id} layer`);
  }
  return problems;
}

function validateMatch(id: string, match: ColourMatch, canvas?: { width: number; height: number }): string[] {
  const problems: string[] = [];
  for (const [key, range] of [
    ['hue', match.hue],
    ['sat', match.sat],
    ['light', match.light],
  ] as const) {
    if (!range) continue;
    if (!Array.isArray(range) || range.length !== 2 || !range.every((value) => Number.isFinite(value))) {
      problems.push(`${id}: ${key} must be two finite numbers`);
      continue;
    }
    const [min, max] = range;
    const limit = key === 'hue' ? 360 : 1;
    if (min < 0 || max > limit) problems.push(`${id}: ${key} must be inside 0–${limit}`);
    if (key !== 'hue' && min > max) problems.push(`${id}: ${key} starts above it ends`);
  }
  if (match.region) {
    const box = match.region;
    if (![box.x, box.y, box.w, box.h].every((value) => Number.isFinite(value))) problems.push(`${id}: region needs four numbers`);
    else if (box.w <= 0 || box.h <= 0) problems.push(`${id}: region needs a positive size`);
    else if (canvas && (box.x < 0 || box.y < 0 || box.x + box.w > canvas.width || box.y + box.h > canvas.height)) {
      problems.push(`${id}: region is outside the canvas`);
    }
  }
  return problems;
}

/** The output names a rule produces: one layer, a depth name, or two halves. */
export function outputNames(rule: LayerRule): string[] {
  if (rule.depthSplit) return [`${rule.id}-back`, `${rule.id}-front`];
  if (rule.depth) return [`${rule.id}-${rule.depth}`];
  return [rule.id];
}

/* ------------------------------------------------------------------ images -- */

function blankImage(width: number, height: number): PngImage {
  return { width, height, pixels: new Uint8Array(width * height * 4) };
}

function copyPixel(from: PngImage, to: PngImage, x: number, y: number): void {
  const at = (y * from.width + x) * 4;
  for (let channel = 0; channel < 4; channel += 1) to.pixels[at + channel] = from.pixels[at + channel]!;
}

function makeMask(layer: PngImage): PngImage {
  const mask = blankImage(layer.width, layer.height);
  const alpha = alphaMask(layer);
  for (let index = 0; index < alpha.length; index += 1) {
    if (alpha[index] === 0) continue;
    mask.pixels[index * 4] = 255;
    mask.pixels[index * 4 + 1] = 255;
    mask.pixels[index * 4 + 2] = 255;
    mask.pixels[index * 4 + 3] = 255;
  }
  return mask;
}

/** The pixels that differ between two images, drawn red on a transparent map. */
function makeDiffMap(a: PngImage, b: PngImage): PngImage {
  const map = blankImage(a.width, a.height);
  for (let y = 0; y < a.height; y += 1) {
    for (let x = 0; x < a.width; x += 1) {
      const at = (y * a.width + x) * 4;
      const alphaA = a.pixels[at + 3]!;
      const alphaB = b.pixels[at + 3]!;
      const visibleA = alphaA > 8;
      const visibleB = alphaB > 8;
      let differs = visibleA !== visibleB;
      if (!differs && visibleA) {
        differs = Math.abs(alphaA - alphaB) > 8;
        if (!differs) {
          for (let channel = 0; channel < 3; channel += 1) {
            if (Math.abs(a.pixels[at + channel]! - b.pixels[at + channel]!) > 8) {
              differs = true;
              break;
            }
          }
        }
      }
      if (!differs) continue;
      map.pixels[at] = 255;
      map.pixels[at + 3] = 255;
    }
  }
  return map;
}

/**
 * The output must stay out of the art tree. This tool reads a proof and writes
 * a working copy; it never adds a file that the paperdoll could load.
 */
export function isArtPath(path: string): boolean {
  const normal = path.replace(/\\/g, '/').toLowerCase();
  return /(^|\/)web\/public\/art\//.test(normal);
}

/* -------------------------------------------------------------- segmentation -- */

interface Assignment {
  rule: LayerRule;
  output: string;
  depth: 'back' | 'front' | null;
}

function assignmentFor(rule: LayerRule, x: number, y: number): Assignment {
  if (rule.depthSplit) {
    const before = rule.depthSplit.axis === 'x' ? x < rule.depthSplit.at : y < rule.depthSplit.at;
    const depth = before ? 'back' : 'front';
    return { rule, output: `${rule.id}-${depth}`, depth };
  }
  return { rule, output: rule.depth ? `${rule.id}-${rule.depth}` : rule.id, depth: rule.depth ?? null };
}

/**
 * Splits a proof into layers by rule, then measures the result.
 *
 * One pass over the proof: each drawn pixel goes to the first rule that matches
 * it, or to the head remainder. A second pass recomposes the layers and diffs
 * them against the proof; the two should be identical to the byte. Then the
 * Batch 48 gates run on the output: anatomy against the template, fidelity
 * against the proof, a leak on every mask and a hole on every non-head mask.
 */
export function segmentProof(input: SegmentInputs): SegmentResult {
  const { proof, template, rules } = input;
  const ruleProblems = validateRules(rules);
  const sizeProblems: string[] = [];
  const width = proof.width;
  const height = proof.height;
  const canvas = { width, height };
  if (proof.width !== proof.height) sizeProblems.push(`the proof is ${proof.width}x${proof.height}, not a square`);
  if (template.width !== template.height) sizeProblems.push(`the template is ${template.width}x${template.height}, not a square`);
  if (proof.width !== template.width || proof.height !== template.height) {
    sizeProblems.push(`the proof is ${proof.width}x${proof.height} and the template is ${template.width}x${template.height}`);
  }
  const problems = [...ruleProblems, ...sizeProblems];
  if (problems.length > 0) {
    return emptyResult(input, problems, ruleProblems.length);
  }

  const head = rules.layers.find((rule) => rule.id === 'head')!;
  const colourRules = rules.layers.filter((rule) => rule.id !== 'head');
  const outputs = new Map<string, Assignment>();
  for (const rule of rules.layers) {
    for (const name of outputNames(rule)) {
      const depth = rule.depthSplit ? (name.endsWith('-back') ? 'back' : 'front') : (rule.depth ?? null);
      outputs.set(name, { rule, output: name, depth });
    }
  }
  const images = new Map<string, PngImage>();
  for (const name of outputs.keys()) images.set(name, blankImage(width, height));

  const bodyMask = alphaMask(proof);
  let bodyPixels = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (bodyMask[index] === 0) continue;
      bodyPixels += 1;
      const at = index * 4;
      const colour = hsl(proof.pixels[at]!, proof.pixels[at + 1]!, proof.pixels[at + 2]!);
      let assignment: Assignment | null = null;
      for (const rule of colourRules) {
        if (rule.match && matches(rule.match, x, y, colour)) {
          assignment = assignmentFor(rule, x, y);
          break;
        }
      }
      if (!assignment) assignment = { rule: head, output: head.id, depth: null };
      copyPixel(proof, images.get(assignment.output)!, x, y);
    }
  }

  const layers: SegmentLayer[] = [];
  for (const [name, assignment] of outputs) {
    const image = images.get(name)!;
    const bounds = alphaBounds(alphaMask(image), width, height);
    layers.push({
      id: name,
      ruleId: assignment.rule.id,
      depth: assignment.depth,
      image,
      mask: makeMask(image),
      pixels: bounds.empty ? 0 : countOpaque(image),
      bbox: bounds.empty ? null : { x: bounds.minX, y: bounds.minY, w: bounds.width, h: bounds.height },
    });
  }

  const recomposed = blankImage(width, height);
  for (const layer of layers) {
    const mask = alphaMask(layer.image);
    for (let index = 0; index < mask.length; index += 1) {
      if (mask[index] === 0) continue;
      const at = index * 4;
      for (let channel = 0; channel < 4; channel += 1) recomposed.pixels[at + channel] = layer.image.pixels[at + channel]!;
    }
  }

  const anatomy = anatomyGate(proof, template);
  const fidelity = fidelityGate(proof, recomposed);
  const failures: SegmentFailure[] = [...anatomy.failures, ...fidelity.failures];
  const leaks: SegmentMeasurements['leaks'] = [];
  const holes: SegmentMeasurements['holes'] = [];
  // A piece in front legitimately cuts the piece behind it: the weapon covers
  // the armour, so the armour mask has no pixels there. A hole is only a hole
  // when the base body shows through — no other worn layer stands in front.
  const overlap = new Uint16Array(width * height);
  for (const layer of layers) {
    if (layer.id === 'head') continue;
    const mask = alphaMask(layer.image);
    for (let index = 0; index < mask.length; index += 1) if (mask[index] === 1) overlap[index] += 1;
  }
  for (const layer of layers) {
    const leak = leakGate(layer.mask);
    if (!leak.ok) leaks.push({ layer: layer.id, cuts: leak.cuts.length });
    for (const failure of leak.failures) failures.push({ ...failure, layer: layer.id });
    // The head is the base body, like a skin mask: its gaps are the drawing, not
    // a hole. Occlusion and colour masks must cover what they claim.
    if (layer.id === 'head') continue;
    const own = alphaMask(layer.image);
    const behind = blankImage(width, height);
    for (let index = 0; index < bodyMask.length; index += 1) {
      if (bodyMask[index] === 0) continue;
      if (overlap[index]! - own[index]! > 0) continue;
      const at = index * 4;
      for (let channel = 0; channel < 4; channel += 1) behind.pixels[at + channel] = proof.pixels[at + channel]!;
    }
    const hole = holeGate(layer.mask, { base: behind });
    if (!hole.ok) holes.push({ layer: layer.id, holes: hole.holes.length, pixels: hole.totalPixels });
    for (const failure of hole.failures) failures.push({ ...failure, layer: layer.id });
  }

  const measurements: SegmentMeasurements = {
    tool: 'segment-layers',
    version: 1,
    canvas,
    inputs: {
      proof: input.proofPath ?? null,
      template: input.templatePath ?? null,
      rules: input.rulesPath ?? null,
    },
    layers: layers.map((layer) => ({
      id: layer.id,
      rule: layer.ruleId,
      depth: layer.depth,
      layer: `layers/${layer.id}.png`,
      mask: `masks/${layer.id}.png`,
      pixels: layer.pixels,
      share: bodyPixels === 0 ? 0 : Number((layer.pixels / bodyPixels).toFixed(4)),
      bbox: layer.bbox,
    })),
    anatomy: anatomy ? { ok: anatomy.ok, bands: anatomy.bands, bbox: anatomy.bbox } : null,
    fidelity: fidelity
      ? { ok: fidelity.ok, changed: fidelity.changed, threshold: fidelity.threshold, bbox: fidelity.bbox, samples: fidelity.samples }
      : null,
    leaks,
    holes,
    failures,
    ok: failures.length === 0,
  };

  return {
    ok: measurements.ok,
    problems,
    failures,
    layers,
    anatomy,
    fidelity,
    diffMap: makeDiffMap(proof, recomposed),
    measurements,
  };
}

function countOpaque(image: PngImage): number {
  let count = 0;
  const alpha = alphaMask(image);
  for (let index = 0; index < alpha.length; index += 1) if (alpha[index] === 1) count += 1;
  return count;
}

function emptyResult(input: SegmentInputs, problems: string[], ruleProblems: number): SegmentResult {
  const failures: SegmentFailure[] = problems.map((detail, index) => ({
    code: index < ruleProblems ? 'rules' : 'size',
    x: 0,
    y: 0,
    detail,
  }));
  const width = input.proof.width;
  const height = input.proof.height;
  return {
    ok: false,
    problems,
    failures,
    layers: [],
    anatomy: null,
    fidelity: null,
    diffMap: null,
    measurements: {
      tool: 'segment-layers',
      version: 1,
      canvas: { width, height },
      inputs: {
        proof: input.proofPath ?? null,
        template: input.templatePath ?? null,
        rules: input.rulesPath ?? null,
      },
      layers: [],
      anatomy: null,
      fidelity: null,
      leaks: [],
      holes: [],
      failures,
      ok: false,
    },
  };
}

/* ----------------------------------------------------------------- writing -- */

/**
 * Writes a result to `root`: the layers, their masks, the diff map and the
 * measurements JSON. Returns the paths it wrote, relative to `root`.
 *
 * The canvas is never changed here; every file has the proof's own size and the
 * pixels sit where the proof put them.
 */
export function writeSegmentation(root: string, result: SegmentResult): string[] {
  const written: string[] = [];
  mkdirSync(join(root, 'layers'), { recursive: true });
  mkdirSync(join(root, 'masks'), { recursive: true });
  for (const layer of result.layers) {
    writeFileSync(join(root, 'layers', `${layer.id}.png`), encodePng(layer.image));
    writeFileSync(join(root, 'masks', `${layer.id}.png`), encodePng(layer.mask));
    written.push(`layers/${layer.id}.png`, `masks/${layer.id}.png`);
  }
  if (result.diffMap) {
    writeFileSync(join(root, 'diff-map.png'), encodePng(result.diffMap));
    written.push('diff-map.png');
  }
  writeFileSync(join(root, 'measurements.json'), `${JSON.stringify(result.measurements, null, 2)}\n`);
  written.push('measurements.json');
  return written.sort();
}

export type { GateFailure };
