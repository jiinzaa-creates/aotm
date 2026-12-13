/**
 * The Batch 48 art gates: measured proof against reference, not a promise.
 *
 * Batch 47 counted files. The gold test showed why counting is not enough: a
 * reconstruction changed 2133 pixels, the head drew 47 px wide against a 35 px
 * template, the shoulders 146 against 133, the waist 179 against 159, a
 * rectangular cut leaked and a colour mask carried holes. Every one of those is
 * a measurement, so every one is a gate here.
 *
 * A gate never repairs a defect. There is no stretch, no warp compensation and
 * no fill: the directive forbids them, and a masked defect is worse than a
 * reported one. Each result carries the exact coordinates of the failure, so a
 * report can say where the art is wrong, not only that it is.
 *
 * The threshold table is deliberately small and named. It lives here, not in a
 * test, so the preflight script and the admin preview cannot disagree.
 */
import { readFileSync } from 'node:fs';
import type { RigDef } from './rigs.ts';
import {
  alphaBounds,
  alphaMask,
  bandExtent,
  decodePng,
  diffImages,
  rectangularCuts,
  transparentHoles,
  type AlphaBounds,
  type ImageDiff,
  type PngHeader,
  type PngImage,
  type RectCut,
} from '../../shared/pngalpha.ts';

/** A proof may drift this far from its reference before the gate rejects it. */
export const ANATOMY_DRIFT_MAX = 4;
/** An extraction may change this many pixels of the proof before it fails. */
export const FIDELITY_MAX_CHANGED = 1024;
/** A cut needs two straight edges this long, meeting at a corner. */
export const LEAK_RUN_MIN = 48;
/** A tint hole must cover this much body under the mask to be a defect. */
export const HOLE_MIN_PIXELS = 32;

/** The protected regions the anatomy gate measures, in body order. */
export const ANATOMY_REGIONS = ['head', 'shoulders', 'waist', 'hips'] as const;
export type AnatomyRegion = (typeof ANATOMY_REGIONS)[number];

/**
 * Where each protected band sits on the reference figure, as a fraction of the
 * figure's own height. The reference is the human base for the same build and
 * presentation; the human set is complete, so every rig has one.
 */
export const ANATOMY_BANDS: Record<AnatomyRegion, [number, number]> = {
  head: [0.02, 0.16],
  shoulders: [0.22, 0.34],
  waist: [0.42, 0.52],
  hips: [0.52, 0.64],
};

/** One defect with the pixel it was found on. */
export interface GateFailure {
  code: GateCode;
  /** Left edge of the failing region, in art-square pixels. */
  x: number;
  /** Top edge of the failing region, in art-square pixels. */
  y: number;
  /** Width of the failing region, when the defect has one. */
  w?: number;
  /** Height of the failing region, when the defect has one. */
  h?: number;
  detail: string;
}

export type GateCode =
  | 'file'
  | 'anatomy-template'
  | 'anatomy-drift'
  | 'anatomy-bbox'
  | 'fidelity'
  | 'proof-missing'
  | 'leak'
  | 'mask-hole'
  | 'mask-blank';

/** One art file, decoded. `error` is `missing` for a file that is not there. */
export interface FileImage {
  path: string;
  bytes: number;
  header: PngHeader | null;
  /** True when the file carries an alpha channel, directly or in tRNS. */
  hasAlpha: boolean;
  image: PngImage | null;
  error: string | null;
}

/** Reads and decodes one PNG from disk, with the same reasons as the gate. */
export function readPngFile(path: string): FileImage {
  let buffer: Buffer;
  try {
    buffer = readFileSync(path);
  } catch {
    return { path, bytes: 0, header: null, hasAlpha: false, image: null, error: 'missing' };
  }
  const decoded = decodePng(buffer);
  return {
    path,
    bytes: buffer.length,
    header: decoded.header,
    hasAlpha: decoded.hasAlpha,
    image: decoded.image,
    error: decoded.error,
  };
}

export interface AnatomyBand {
  region: AnatomyRegion;
  /** The reference width at this band, in pixels. */
  template: number;
  /** The width the proof actually draws there. */
  measured: number;
  /** `measured - template`: positive is wider than the reference. */
  drift: number;
  /** The band the measurement covered, top row and bottom row. */
  top: number;
  bottom: number;
  /** The widest row of the band on the proof. */
  x: number;
  y: number;
  w: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AnatomyBbox {
  template: Box;
  proof: Box;
  driftTop: number;
  driftBottom: number;
  driftCentre: number;
}

export interface AnatomyResult {
  ok: boolean;
  bands: AnatomyBand[];
  bbox: AnatomyBbox;
  failures: GateFailure[];
}

/**
 * Compares a proof's silhouette with the reference body.
 *
 * The reference is the human base for the same build and presentation: the one
 * drawing the whole set is aligned to. Each protected region is measured over a
 * band of rows fixed by the reference's own figure height, so a proof drawn at a
 * different scale is measured in the wrong place and shows the drift at once.
 *
 * The width is the union of opaque pixels across the band, the figure's visual
 * width; at the waist the arms hang apart from the torso, and the artist sees
 * the whole span. The bounding box is the other half: crown, soles and seam must
 * each stay within the same four pixels. A failure names the row that measured
 * widest and the drift, so the report points at the drawing, not the table.
 */
export function anatomyGate(proof: PngImage, template: PngImage): AnatomyResult {
  const width = proof.width;
  const height = proof.height;
  const proofMask = alphaMask(proof);
  const templateMask = alphaMask(template);
  const templateBounds: AlphaBounds = alphaBounds(templateMask, template.width, template.height);
  const proofBounds: AlphaBounds = alphaBounds(proofMask, width, height);
  const bands: AnatomyBand[] = [];
  const failures: GateFailure[] = [];

  if (templateBounds.empty) {
    failures.push({ code: 'anatomy-template', x: 0, y: 0, w: template.width, h: template.height, detail: 'the reference body is fully transparent' });
  } else {
    for (const region of ANATOMY_REGIONS) {
      const [from, to] = ANATOMY_BANDS[region];
      const top = Math.round(templateBounds.minY + templateBounds.height * from);
      const bottom = Math.round(templateBounds.minY + templateBounds.height * to);
      const reference = bandExtent(templateMask, template.width, template.height, top, bottom);
      const measured = bandExtent(proofMask, width, height, top, bottom);
      const band: AnatomyBand = {
        region,
        template: reference?.width ?? 0,
        measured: measured?.width ?? 0,
        drift: (measured?.width ?? 0) - (reference?.width ?? 0),
        top,
        bottom,
        x: measured?.x ?? 0,
        y: measured?.y ?? top,
        w: measured?.width ?? 0,
      };
      bands.push(band);
      if (Math.abs(band.drift) > ANATOMY_DRIFT_MAX) {
        failures.push({
          code: 'anatomy-drift',
          x: band.x,
          y: band.y,
          w: Math.max(1, band.w),
          h: 1,
          detail: `${region} is ${band.measured} px wide at y ${band.y}, reference ${band.template} px (drift ${band.drift >= 0 ? '+' : ''}${band.drift}, limit ${ANATOMY_DRIFT_MAX})`,
        });
      }
    }
  }

  const templateBox: Box = {
    x: templateBounds.empty ? 0 : templateBounds.minX,
    y: templateBounds.empty ? 0 : templateBounds.minY,
    w: templateBounds.width,
    h: templateBounds.height,
  };
  const proofBox: Box = {
    x: proofBounds.empty ? 0 : proofBounds.minX,
    y: proofBounds.empty ? 0 : proofBounds.minY,
    w: proofBounds.width,
    h: proofBounds.height,
  };
  const bbox: AnatomyBbox = {
    template: templateBox,
    proof: proofBox,
    driftTop: proofBox.y - templateBox.y,
    driftBottom: proofBox.y + proofBox.h - (templateBox.y + templateBox.h),
    driftCentre: proofBox.x + proofBox.w / 2 - (templateBox.x + templateBox.w / 2),
  };
  if (proofBounds.empty) {
    failures.push({ code: 'anatomy-bbox', x: 0, y: 0, w: width, h: height, detail: 'the proof is fully transparent' });
  } else {
    if (Math.abs(bbox.driftTop) > ANATOMY_DRIFT_MAX) {
      failures.push({
        code: 'anatomy-bbox',
        x: proofBox.x,
        y: proofBox.y,
        w: proofBox.w,
        h: 1,
        detail: `the crown starts at y ${proofBox.y}, reference y ${templateBox.y} (drift ${bbox.driftTop >= 0 ? '+' : ''}${bbox.driftTop}, limit ${ANATOMY_DRIFT_MAX})`,
      });
    }
    if (Math.abs(bbox.driftBottom) > ANATOMY_DRIFT_MAX) {
      failures.push({
        code: 'anatomy-bbox',
        x: proofBox.x,
        y: Math.max(0, proofBox.y + proofBox.h - 1),
        w: proofBox.w,
        h: 1,
        detail: `the soles end at y ${proofBox.y + proofBox.h}, reference y ${templateBox.y + templateBox.h} (drift ${bbox.driftBottom >= 0 ? '+' : ''}${bbox.driftBottom}, limit ${ANATOMY_DRIFT_MAX})`,
      });
    }
    if (Math.abs(bbox.driftCentre) > ANATOMY_DRIFT_MAX) {
      failures.push({
        code: 'anatomy-bbox',
        x: Math.round(proofBox.x + proofBox.w / 2),
        y: proofBox.y,
        w: 1,
        h: proofBox.h,
        detail: `the figure centres at x ${(proofBox.x + proofBox.w / 2).toFixed(1)}, reference x ${(templateBox.x + templateBox.w / 2).toFixed(1)} (drift ${bbox.driftCentre >= 0 ? '+' : ''}${bbox.driftCentre.toFixed(1)}, limit ${ANATOMY_DRIFT_MAX})`,
      });
    }
  }
  return { ok: failures.length === 0, bands, bbox, failures };
}

/** The rig's reference body: the human base for the same build and presentation. */
export function anatomyReferenceFor(rig: RigDef): string {
  return `bases/human-${rig.build}-${rig.presentation}.png`;
}

export interface FidelityResult {
  ok: boolean;
  changed: number;
  threshold: number;
  bbox: ImageDiff['bbox'];
  samples: ImageDiff['samples'];
  sizeMismatch: boolean;
  failures: GateFailure[];
}

/**
 * Counts the pixels an extraction changed, and where.
 *
 * A proof and its extracted base should be the same drawing. When they are not,
 * the diff map names the box and the first pixels, so an operator can look at
 * the exact spot instead of comparing two images by eye.
 */
export function fidelityGate(proof: PngImage, base: PngImage, threshold = FIDELITY_MAX_CHANGED): FidelityResult {
  const diff = diffImages(proof, base);
  const failures: GateFailure[] = [];
  if (diff.sizeMismatch) {
    failures.push({
      code: 'fidelity',
      x: 0,
      y: 0,
      w: Math.min(proof.width, base.width),
      h: Math.min(proof.height, base.height),
      detail: `the proof and the base are different sizes: ${proof.width}x${proof.height} and ${base.width}x${base.height}`,
    });
  } else if (diff.changed > threshold) {
    const first = diff.samples[0] ?? { x: 0, y: 0 };
    failures.push({
      code: 'fidelity',
      x: diff.bbox?.x ?? first.x,
      y: diff.bbox?.y ?? first.y,
      w: diff.bbox?.w ?? 1,
      h: diff.bbox?.h ?? 1,
      detail: `the extraction changed ${diff.changed} px, limit ${threshold}; diff box ${diff.bbox ? `${diff.bbox.x},${diff.bbox.y} ${diff.bbox.w}x${diff.bbox.h}` : 'none'}; first changed px ${first.x},${first.y}`,
    });
  }
  return {
    ok: failures.length === 0,
    changed: diff.changed,
    threshold,
    bbox: diff.bbox,
    samples: diff.samples,
    sizeMismatch: diff.sizeMismatch,
    failures,
  };
}

export interface LeakResult {
  ok: boolean;
  cuts: RectCut[];
  threshold: number;
  failures: GateFailure[];
}

/**
 * Finds rectangular cuts: two long straight edges meeting at a corner.
 *
 * A rectangular crop leaves a right angle in the silhouette, and that corner is
 * the leak. One straight edge is not enough to fail: the inner line of a leg and
 * the flat of a foot are straight and correct. The failing box is the corner's
 * extent, so the report names the whole cut.
 */
export function leakGate(image: PngImage, minRun = LEAK_RUN_MIN): LeakResult {
  const mask = alphaMask(image);
  const cuts = rectangularCuts(mask, image.width, image.height, minRun);
  const failures: GateFailure[] = cuts.slice(0, 8).map((cut) => ({
    code: 'leak',
    x: cut.x,
    y: cut.y,
    w: cut.w,
    h: cut.h,
    detail: `a rectangular cut ${cut.w}x${cut.h} at ${cut.x},${cut.y}: two straight edges of ${minRun} px or more meet at a corner`,
  }));
  return { ok: cuts.length === 0, cuts, threshold: minRun, failures };
}

export interface HoleOptions {
  minPixels?: number;
  /** A box where transparent cut-outs are by design: the face features. */
  exempt?: Box | null;
  /** The base drawing: only a hole that covers body is a defect. */
  base?: PngImage | null;
}

export interface HoleResult {
  ok: boolean;
  holes: { pixels: number; x: number; y: number; w: number; h: number; bodyPixels: number }[];
  totalPixels: number;
  threshold: number;
  failures: GateFailure[];
}

/**
 * Finds holes: transparent islands fully enclosed by a mask's opaque pixels.
 *
 * The gate runs on an occlusion or colour mask, where the covered area must be
 * solid: a hole means the piece hides nothing there, so the layer under it shows
 * through. A skin mask is NOT judged this way — it legitimately leaves clothing,
 * eyes and mouths out — which is why the preflight runs this on equipment masks,
 * not on `bases/*-skinmask.png`.
 *
 * Small islands are ignored: an anti-aliased seam encloses a few pixels and is
 * not a hole. When a base drawing is passed, only islands over drawn body count,
 * and an exempt box (a face) is skipped, so the same code can judge a colour
 * mask later without a second implementation.
 */
export function holeGate(image: PngImage, options: HoleOptions = {}): HoleResult {
  const minPixels = options.minPixels ?? HOLE_MIN_PIXELS;
  const mask = alphaMask(image);
  const baseMask = options.base ? alphaMask(options.base) : null;
  const islands = transparentHoles(mask, image.width, image.height, minPixels, baseMask !== null);
  const holes: HoleResult['holes'] = [];
  for (const island of islands) {
    if (options.exempt) {
      const box = options.exempt;
      const inside =
        island.x >= box.x && island.y >= box.y && island.x + island.w <= box.x + box.w && island.y + island.h <= box.y + box.h;
      if (inside) continue;
    }
    let bodyPixels = island.pixels;
    if (baseMask && island.points) {
      bodyPixels = 0;
      for (const index of island.points) if (baseMask[index] === 1) bodyPixels += 1;
    }
    if (baseMask && bodyPixels < minPixels) continue;
    holes.push({ pixels: island.pixels, x: island.x, y: island.y, w: island.w, h: island.h, bodyPixels });
  }
  holes.sort((a, b) => b.bodyPixels - a.bodyPixels);
  const totalPixels = holes.reduce((sum, hole) => sum + hole.bodyPixels, 0);
  const failures: GateFailure[] = holes.slice(0, 8).map((hole) => ({
    code: 'mask-hole',
    x: hole.x,
    y: hole.y,
    w: hole.w,
    h: hole.h,
    detail: `a hole of ${hole.pixels} px at ${hole.x},${hole.y} ${hole.w}x${hole.h} skips ${hole.bodyPixels} drawn body px (limit ${minPixels})`,
  }));
  return { ok: holes.length === 0, holes, totalPixels, threshold: minPixels, failures };
}
