/**
 * Batch 50: the segmentation tool, inside the preview.
 *
 * Batch 49 built `tools/segment-layers` and ran it by hand. A tool an operator
 * must remember to run is a tool that is not part of the pipeline, so this
 * module runs the same split for the selected rig, on the proof and the
 * reference template, and hands the preview the layers, the masks, the diff map,
 * the measurements and the pass/fail result.
 *
 * It reads. It never writes a file: the PNGs travel to the browser as data URLs,
 * built from the proof's own bytes, so no split can land in the art tree and no
 * rig can load one by accident. Every layer keeps the proof's canvas and its
 * pixels, so a failure at x 206, y 82 is reported at x 206, y 82.
 *
 * There is no approval override, here or on any route. A split that fails a gate
 * is reported FAIL, and the only way to change that is to change the drawing.
 * The result is cached on the proof, template and rules modification times, so a
 * re-run after a fix measures the new files and a stale report cannot survive a
 * save.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { encodePng } from '../../shared/pngalpha.ts';
import {
  anatomyReferenceFor,
  readPngFile,
  type FileImage,
} from '../content/assetgates.ts';
import { RIGS, type RigDef } from '../content/rigs.ts';
import {
  segmentProof,
  type SegmentFailure,
  type SegmentLayer,
  type SegmentMeasurements,
  type SegmentRules,
} from '../../tools/segment-layers/segment.ts';

/** The art roots: the source tree first, a built client second. */
const ART_ROOTS = [resolve('web/public/art/avatar'), resolve('web/dist/art/avatar')];

/** The rules the preview applies. Operator input, not art. */
export const SEGMENT_RULES_PATH = 'tools/segment-layers/rules.example.json';

/** The absolute path of one art file, or null when no root has it. */
function artPath(art: string): string | null {
  for (const root of ART_ROOTS) {
    const full = resolve(root, art);
    if (existsSync(full)) return full;
  }
  return null;
}

/** A path the caller gave literally, absolute or relative to the project. */
function literalPath(path: string): string | null {
  if (isAbsolute(path)) return existsSync(path) ? path : null;
  const full = resolve(path);
  return existsSync(full) ? full : null;
}

function stampOf(path: string | null): number {
  if (!path) return 0;
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

/** One image as the browser takes it: the proof's own PNG bytes, base64. */
export interface SegmentImageRef {
  id: string;
  /** The name the CLI would write, so the two reports agree. */
  path: string;
  src: string;
}

export interface SegmentImages {
  layers: SegmentImageRef[];
  masks: SegmentImageRef[];
  diff: { path: string; src: string } | null;
}

const NO_IMAGES: SegmentImages = { layers: [], masks: [], diff: null };

function dataUrl(png: Uint8Array): string {
  return `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
}

/**
 * One rig's split, measured. `not-run` means the proof is not drawn yet: the
 * proof is the tool's input, so there is nothing to cut, and the report says so
 * instead of treating the extracted base as a proof.
 */
export interface RigSegmentReport {
  rigId: string;
  proof: string;
  template: string;
  rules: string;
  proofExists: boolean;
  templateExists: boolean;
  rulesExists: boolean;
  status: 'pass' | 'fail' | 'not-run';
  /** Why the tool stopped, when it did. Empty for a completed split. */
  problems: string[];
  /** Every defect, with its pixel, including the input ones. */
  failures: SegmentFailure[];
  layers: SegmentMeasurements['layers'];
  anatomy: SegmentMeasurements['anatomy'];
  fidelity: SegmentMeasurements['fidelity'];
  leaks: SegmentMeasurements['leaks'];
  holes: SegmentMeasurements['holes'];
  measurements: SegmentMeasurements | null;
  images: SegmentImages;
}

export interface SegmentPaths {
  proof?: string;
  template?: string;
  rules?: string;
}

interface SegmentRun {
  report: RigSegmentReport;
  layers: SegmentLayer[];
  diffMap: ReturnType<typeof segmentProof>['diffMap'];
}

/** Decoded rules and the reason they could not be decoded. */
interface ReadRules {
  rules: SegmentRules | null;
  error: string | null;
  exists: boolean;
}

function readRules(path: string | null): ReadRules {
  if (!path) return { rules: null, error: `no rules file at ${SEGMENT_RULES_PATH}`, exists: false };
  try {
    const rules = JSON.parse(readFileSync(path, 'utf8')) as SegmentRules;
    return { rules, error: null, exists: true };
  } catch (error) {
    return { rules: null, error: `${path}: ${error instanceof Error ? error.message : 'unreadable'}`, exists: true };
  }
}

function emptyMeasurements(problems: string[]): SegmentMeasurements {
  return {
    tool: 'segment-layers',
    version: 1,
    canvas: null,
    inputs: { proof: null, template: null, rules: null },
    layers: [],
    anatomy: null,
    fidelity: null,
    leaks: [],
    holes: [],
    failures: problems.map((detail) => ({ code: 'rules' as const, x: 0, y: 0, detail })),
    ok: false,
  };
}

/**
 * Runs the split for one rig and measures it.
 *
 * The proof is the rig's own `proofs/<rig>.png`; the template is the reference
 * body for the same build and presentation, the same file the anatomy gate
 * measures against. A missing proof is `not-run` with a `proof-missing` failure
 * at 0,0 and the exact path an artist must draw. A missing template or rules
 * file is a `fail`: the proof exists, so the split was asked for and cannot run.
 */
function runSegment(rig: RigDef, paths: SegmentPaths): SegmentRun {
  const proofRel = paths.proof ?? rig.proof;
  const templateRel = paths.template ?? anatomyReferenceFor(rig);
  const rulesRel = paths.rules ?? SEGMENT_RULES_PATH;

  const proofPath = paths.proof ? literalPath(proofRel) : artPath(proofRel);
  const templatePath = paths.template ? literalPath(templateRel) : artPath(templateRel);
  const rulesPath = literalPath(rulesRel);

  const proof: FileImage = proofPath ? readPngFile(proofPath) : missingFile(proofRel);
  const template: FileImage = templatePath ? readPngFile(templatePath) : missingFile(templateRel);
  const rules = readRules(rulesPath);

  const failures: SegmentFailure[] = [];
  const problems: string[] = [];
  if (!proof.image) {
    const detail =
      proof.error === 'missing' || !proofPath
        ? `no proof at ${proofRel}`
        : `${proofRel} cannot be read: ${proof.error}`;
    failures.push({ code: 'proof-missing', x: 0, y: 0, detail });
    problems.push(`${detail}; the proof is the tool's input, not the extracted base`);
  }
  if (!template.image) {
    const detail =
      template.error === 'missing' || !templatePath
        ? `no reference body at ${templateRel}`
        : `${templateRel} cannot be read: ${template.error}`;
    failures.push({ code: 'anatomy-template', x: 0, y: 0, detail });
    problems.push(detail);
  }
  if (rules.error) {
    failures.push({ code: 'rules', x: 0, y: 0, detail: rules.error });
    problems.push(rules.error);
  }

  if (!proof.image || !template.image || !rules.rules) {
    return {
      report: {
        rigId: rig.id,
        proof: proofRel,
        template: templateRel,
        rules: rulesRel,
        proofExists: proof.image !== null,
        templateExists: template.image !== null,
        rulesExists: rules.exists,
        status: proof.image ? 'fail' : 'not-run',
        problems,
        failures,
        layers: [],
        anatomy: null,
        fidelity: null,
        leaks: [],
        holes: [],
        measurements: {
          ...emptyMeasurements(problems),
          canvas: proof.image ? { width: proof.image.width, height: proof.image.height } : null,
          inputs: { proof: proofRel, template: templateRel, rules: rulesRel },
          failures,
        },
        images: NO_IMAGES,
      },
      layers: [],
      diffMap: null,
    };
  }

  const result = segmentProof({
    proof: proof.image,
    template: template.image,
    rules: rules.rules,
    proofPath: proofRel,
    templatePath: templateRel,
    rulesPath: rulesRel,
  });

  return {
    report: {
      rigId: rig.id,
      proof: proofRel,
      template: templateRel,
      rules: rulesRel,
      proofExists: true,
      templateExists: true,
      rulesExists: true,
      status: result.ok ? 'pass' : 'fail',
      problems: result.problems,
      failures: result.failures,
      layers: result.measurements.layers,
      anatomy: result.measurements.anatomy,
      fidelity: result.measurements.fidelity,
      leaks: result.measurements.leaks,
      holes: result.measurements.holes,
      measurements: result.measurements,
      images: NO_IMAGES,
    },
    layers: result.layers,
    diffMap: result.diffMap,
  };
}

function missingFile(path: string): FileImage {
  return { path, bytes: 0, header: null, hasAlpha: false, image: null, error: 'missing' };
}

/** Runs are cached on the three inputs' stamps: a save re-runs, a read does not. */
const runCache = new Map<string, SegmentRun>();
const RUN_CACHE_MAX = 8;

function runKey(rig: RigDef, paths: SegmentPaths): string {
  const proofRel = paths.proof ?? rig.proof;
  const templateRel = paths.template ?? anatomyReferenceFor(rig);
  const rulesRel = paths.rules ?? SEGMENT_RULES_PATH;
  const proofPath = paths.proof ? literalPath(proofRel) : artPath(proofRel);
  const templatePath = paths.template ? literalPath(templateRel) : artPath(templateRel);
  const rulesPath = literalPath(rulesRel);
  return [
    rig.id,
    proofPath ?? proofRel,
    stampOf(proofPath),
    templatePath ?? templateRel,
    stampOf(templatePath),
    rulesPath ?? rulesRel,
    stampOf(rulesPath),
  ].join('|');
}

function cachedRun(rig: RigDef, paths: SegmentPaths): SegmentRun {
  const key = runKey(rig, paths);
  const hit = runCache.get(key);
  if (hit) return hit;
  const run = runSegment(rig, paths);
  if (runCache.size >= RUN_CACHE_MAX) {
    const oldest = runCache.keys().next().value;
    if (oldest !== undefined) runCache.delete(oldest);
  }
  runCache.set(key, run);
  return run;
}

/** The layer and mask PNGs, encoded from the run's own pixels. */
function imagesFor(run: SegmentRun): SegmentImages {
  if (run.layers.length === 0) return NO_IMAGES;
  return {
    layers: run.layers.map((layer) => ({
      id: layer.id,
      path: `layers/${layer.id}.png`,
      src: dataUrl(encodePng(layer.image)),
    })),
    masks: run.layers.map((layer) => ({
      id: layer.id,
      path: `masks/${layer.id}.png`,
      src: dataUrl(encodePng(layer.mask)),
    })),
    diff: run.diffMap ? { path: 'diff-map.png', src: dataUrl(encodePng(run.diffMap)) } : null,
  };
}

/** One rig's split for the preview, with the images ready to draw. */
export function segmentForRig(rig: RigDef, paths: SegmentPaths = {}): RigSegmentReport {
  const run = cachedRun(rig, paths);
  return { ...run.report, images: imagesFor(run) };
}

export interface SegmentSummary {
  rigs: number;
  /** Rigs whose proof file is drawn: the only ones the tool can run on. */
  proofs: number;
  ran: number;
  pass: number;
  fail: number;
  notRun: number;
}

/** The headline counts across all 168 rigs. A run is cached, not repeated. */
export function segmentSummary(): SegmentSummary {
  const reports = RIGS.map((rig) => cachedRun(rig, {}).report);
  return {
    rigs: reports.length,
    proofs: reports.filter((report) => report.proofExists).length,
    ran: reports.filter((report) => report.status !== 'not-run').length,
    pass: reports.filter((report) => report.status === 'pass').length,
    fail: reports.filter((report) => report.status === 'fail').length,
    notRun: reports.filter((report) => report.status === 'not-run').length,
  };
}

/** A test and the CLI can clear the cache after swapping a fixture. */
export function clearSegmentCache(): void {
  runCache.clear();
}
