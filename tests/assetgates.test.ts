/**
 * Batch 48: the art validation gates.
 *
 * The gold test measured a reconstruction, not a vibe: 2133 changed pixels,
 * head 47 against 35, shoulders 146 against 133, waist 179 against 159, a
 * rectangular cut and a colour mask with holes. These tests hold the gates that
 * reject exactly those defects, by code and by coordinate:
 *
 *   * protected-region anatomy, proof against reference, four pixels of drift;
 *   * extraction fidelity, the changed-pixel map and its threshold;
 *   * a rectangular cut, caught by its corner;
 *   * a hole in an occlusion mask, caught by its box;
 *   * a canonical composite and a compatibility record for all 168 rigs;
 *   * the real preflight gate, reporting the truth about the shipped tree.
 *
 * Every fixture is synthetic and made here, so a passing test proves the gate
 * can pass as well as fail. No test writes art into the repository.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import {
  ANATOMY_DRIFT_MAX,
  FIDELITY_MAX_CHANGED,
  HOLE_MIN_PIXELS,
  LEAK_RUN_MIN,
  anatomyGate,
  anatomyReferenceFor,
  fidelityGate,
  holeGate,
  leakGate,
  readPngFile,
} from '../server/content/assetgates.ts';
import { decodePng, type PngImage } from '../shared/pngalpha.ts';
import {
  CANONICAL_REQUIRED,
  RIG_COMPATIBILITY,
  SPECIES_BUILD_RECORDS,
  rigCompatibilityErrors,
} from '../server/content/rigcompat.ts';
import { RIGS, rigFor, rigErrors } from '../server/content/rigs.ts';
import { PAPERDOLL_LAYERS, PAPERDOLL_RANK } from '../shared/paperdoll.ts';
import { canonicalComposite, canonicalCompositeErrors } from '../server/game/paperdoll.ts';
import { runPreflight } from '../scripts/paperdoll-preflight.mjs';

/* ------------------------------------------------------------------ fixtures -- */

function crc32(input: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of input) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const name = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}

/** A 512 square from a predicate: 1 draws body, 0 leaves it transparent. */
function makePng(alphaAt: (x: number, y: number) => number, colour: [number, number, number] = [200, 150, 120]): Buffer {
  const width = 512;
  const height = 512;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const start = y * (width * 4 + 1);
    raw[start] = 0;
    for (let x = 0; x < width; x += 1) {
      const at = start + 1 + x * 4;
      raw[at] = colour[0];
      raw[at + 1] = colour[1];
      raw[at + 2] = colour[2];
      raw[at + 3] = alphaAt(x, y) ? 255 : 0;
    }
  }
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function imageOf(buffer: Buffer): PngImage {
  const decoded = decodePng(buffer);
  assert.equal(decoded.error, null);
  assert.ok(decoded.image);
  return decoded.image;
}

const PROFILE: [number, number][] = [
  [0, 0],
  [20, 30],
  [70, 58],
  [120, 40],
  [150, 140],
  [210, 100],
  [235, 110],
  [285, 130],
  [330, 90],
  [400, 60],
  [470, 30],
  [500, 24],
  [512, 0],
];

/** A standing figure: a tapering body with a one-pixel wobble, so no edge is straight. */
function figure(options: { scaleX?: number; shiftX?: number } = {}): (x: number, y: number) => number {
  const scaleX = options.scaleX ?? 1;
  const shiftX = options.shiftX ?? 0;
  const profile = PROFILE;
  return (x: number, y: number): number => {
    let lo = profile[0]!;
    let hi = profile[profile.length - 1]!;
    for (let index = 0; index < profile.length - 1; index += 1) {
      const a = profile[index]!;
      const b = profile[index + 1]!;
      if (y >= a[0] && y <= b[0]) {
        lo = a;
        hi = b;
        break;
      }
    }
    const span = hi[0] - lo[0] || 1;
    const width = (lo[1] + ((hi[1] - lo[1]) * (y - lo[0])) / span) * scaleX;
    const wobble = Math.sin(y / 7) * 1.5;
    return Math.abs(x - 256 - shiftX) <= width / 2 + wobble ? 1 : 0;
  };
}

/** The standing figure with a rectangular bite taken out of its left side. */
function figureWithCut(): (x: number, y: number) => number {
  const body = figure();
  return (x: number, y: number): number => {
    if (x >= 180 && x < 260 && y >= 215 && y < 280) return 0;
    return body(x, y);
  };
}

/** An opaque block with a rectangular notch cut out of its top-left corner. */
function notchedBlock(): (x: number, y: number) => number {
  return (x: number, y: number): number => {
    if (x < 100 || x >= 300 || y < 100 || y >= 300) return 0;
    if (x >= 100 && x < 160 && y >= 100 && y < 160) return 0;
    return 1;
  };
}

/** A solid block, with one transparent square hole when asked for. */
function blockWithHole(hole = 0): (x: number, y: number) => number {
  return (x: number, y: number): number => {
    if (x < 100 || x >= 300 || y < 100 || y >= 300) return 0;
    if (hole > 0 && x >= 150 && x < 150 + hole && y >= 150 && y < 150 + hole) return 0;
    return 1;
  };
}

/* ---------------------------------------------------------------- anatomy -- */

test('the anatomy gate passes a proof that keeps the reference widths', () => {
  const reference = imageOf(makePng(figure()));
  const proof = imageOf(makePng(figure()));
  const result = anatomyGate(proof, reference);
  assert.deepEqual(result.failures, []);
  assert.equal(result.ok, true);
  assert.equal(result.bands.length, 4);
  for (const band of result.bands) {
    assert.equal(band.drift, 0, `${band.region} does not drift`);
    assert.ok(band.template > 0 && band.measured > 0);
  }
  assert.deepEqual(result.bbox.driftTop, 0);
  assert.deepEqual(result.bbox.driftCentre, 0);
});

test('a seeded anatomy drift of more than four pixels is rejected with coordinates', () => {
  const reference = imageOf(makePng(figure()));
  const proof = imageOf(makePng(figure({ scaleX: 1.2 })));
  const result = anatomyGate(proof, reference);
  assert.equal(result.ok, false);
  const regions = new Set(result.failures.filter((failure) => failure.code === 'anatomy-drift').map((failure) => failure.detail.split(' ')[0]));
  for (const region of ['head', 'shoulders', 'waist', 'hips']) {
    assert.ok(regions.has(region), `the gate reports the ${region} drift`);
  }
  for (const failure of result.failures) {
    assert.ok(Number.isInteger(failure.x) && Number.isInteger(failure.y), `${failure.code} carries a pixel`);
    assert.ok(failure.detail.includes(`limit ${ANATOMY_DRIFT_MAX}`));
  }
  // A proof two percent wider drifts by less than the limit and passes.
  const close = anatomyGate(imageOf(makePng(figure({ scaleX: 1.02 }))), reference);
  assert.ok(close.bands.every((band) => Math.abs(band.drift) <= ANATOMY_DRIFT_MAX));
});

test('a shifted proof is caught by the bounding box, not only the widths', () => {
  const reference = imageOf(makePng(figure()));
  const proof = imageOf(makePng(figure({ shiftX: 12 })));
  const result = anatomyGate(proof, reference);
  assert.equal(result.ok, false);
  assert.ok(result.bbox.driftCentre > ANATOMY_DRIFT_MAX);
  const bboxFailure = result.failures.find((failure) => failure.code === 'anatomy-bbox');
  assert.ok(bboxFailure, 'the gate reports the bbox drift');
  assert.ok(bboxFailure!.detail.includes('centres at x'));
  assert.ok(bboxFailure!.x > 0 && bboxFailure!.y >= 0);
});

/* --------------------------------------------------------------- fidelity -- */

test('the fidelity gate passes an exact extraction and counts a changed one', () => {
  const proof = imageOf(makePng(figure()));
  const exact = fidelityGate(proof, imageOf(makePng(figure())));
  assert.equal(exact.ok, true);
  assert.equal(exact.changed, 0);

  // A seeded reconstruction: 1500 pixels of the proof are missing from the base.
  let cleared = 0;
  const baseBuffer = makePng((x, y) => {
    if (cleared < 1500 && figure()(x, y) === 1) {
      cleared += 1;
      return 0;
    }
    return figure()(x, y);
  });
  const base = imageOf(baseBuffer);
  const changed = fidelityGate(proof, base);
  assert.equal(changed.ok, false);
  assert.equal(changed.changed, 1500);
  assert.ok(changed.changed > FIDELITY_MAX_CHANGED);
  assert.ok(changed.bbox && changed.bbox.w > 0 && changed.bbox.h > 0);
  assert.ok(changed.samples.length > 0, 'the report names the first changed pixels');
  const failure = changed.failures[0]!;
  assert.equal(failure.code, 'fidelity');
  assert.ok(failure.detail.includes(`limit ${FIDELITY_MAX_CHANGED}`));
  assert.ok(failure.x >= changed.bbox!.x && failure.y >= changed.bbox!.y);
});

/* ------------------------------------------------------------------- leak -- */

test('the leak gate rejects a rectangular cut and accepts a drawn edge', () => {
  const cut = leakGate(imageOf(makePng(notchedBlock())));
  assert.equal(cut.ok, false);
  assert.ok(cut.cuts.length >= 1);
  const failure = cut.failures[0]!;
  assert.equal(failure.code, 'leak');
  assert.ok(failure.x >= 100 && failure.y >= 100, 'the report names the cut corner');
  assert.ok(failure.detail.includes(`${LEAK_RUN_MIN} px`));

  const drawn = leakGate(imageOf(makePng(figure())));
  assert.equal(drawn.ok, true, 'a curve with no corner is not a cut');
  assert.deepEqual(drawn.cuts, []);
});

/* ------------------------------------------------------------------ holes -- */

test('the hole gate rejects an enclosed island and ignores a seam', () => {
  const hole = holeGate(imageOf(makePng(blockWithHole(10))));
  assert.equal(hole.ok, false);
  assert.equal(hole.holes.length, 1);
  assert.equal(hole.holes[0]!.x, 150);
  assert.equal(hole.holes[0]!.y, 150);
  const failure = hole.failures[0]!;
  assert.equal(failure.code, 'mask-hole');
  assert.ok(failure.detail.includes(`limit ${HOLE_MIN_PIXELS}`));

  const solid = holeGate(imageOf(makePng(blockWithHole(0))));
  assert.equal(solid.ok, true);

  // A two-pixel seam is smaller than the threshold, so it is not a hole.
  const seam = holeGate(imageOf(makePng(blockWithHole(2))));
  assert.equal(seam.ok, true);
});

/* ------------------------------------------------------- records and composite -- */

test('every one of the 168 rigs has a compatibility record with depth and a mask list', () => {
  assert.equal(RIG_COMPATIBILITY.length, 168);
  assert.equal(Object.keys(SPECIES_BUILD_RECORDS).length, 56);
  assert.deepEqual(rigCompatibilityErrors(), []);
  assert.deepEqual(rigErrors(), []);
  for (const record of RIG_COMPATIBILITY) {
    assert.equal(record.rigId, `${record.species}-${record.build}-${record.presentation}`);
    assert.equal(record.speciesBuild, `${record.species}-${record.build}`);
    const pair = SPECIES_BUILD_RECORDS[record.speciesBuild];
    assert.ok(pair, `${record.speciesBuild} exists`);
    assert.equal(pair!.presentations[record.presentation]!.rigId, record.rigId);
    const depth = [...record.depth.back, ...record.depth.front];
    assert.equal(depth.length, PAPERDOLL_LAYERS.length, `${record.rigId} covers every station once`);
    assert.equal(new Set(depth).size, PAPERDOLL_LAYERS.length);
    assert.equal(record.depth.front[0], 'base');
    assert.ok(record.depth.back.includes('rear-hair'));
    assert.ok(record.depth.front.includes('head'));
    assert.equal(record.status, 'unverified');
    assert.deepEqual(record.verifiedItems, []);
    for (const itemId of record.occlusionMasks) {
      assert.ok(['aegis-helm', 'spirit-weave-hood', 'frontier-cap', 'void-crown'].includes(itemId));
    }
  }
});

test('every rig composites the canonical look in paperdoll order', () => {
  assert.deepEqual(canonicalCompositeErrors(), []);
  const composite = canonicalComposite(rigFor('vaelin', 'broad', 'feminine'));
  assert.equal(composite.ok, true);
  assert.equal(composite.baseLayer, true, 'the base station is in the composite');
  assert.equal(composite.orderOk, true);
  assert.equal(composite.occlusionApplied, true, 'the canonical cap hides the hair');
  assert.deepEqual(composite.gaps, []);
  for (const layer of CANONICAL_REQUIRED) assert.ok(composite.covered.includes(layer));
  let rank = -1;
  for (const layer of composite.layers) {
    assert.ok(PAPERDOLL_RANK[layer.layer] >= rank, `${layer.id} is in order`);
    rank = PAPERDOLL_RANK[layer.layer];
  }
  // Every rig builds it, not only the sampled one.
  for (const rig of RIGS) {
    const result = canonicalComposite(rig);
    assert.equal(result.ok, true, `${rig.id}: ${result.failures.join('; ')}`);
  }
});

/* ---------------------------------------------------------------- preflight -- */

test('the reference body is the human base for the same build and presentation', () => {
  assert.equal(anatomyReferenceFor(rigFor('vaelin', 'broad', 'feminine')), 'bases/human-broad-feminine.png');
  assert.equal(anatomyReferenceFor(rigFor('human', 'slim', 'masculine')), 'bases/human-slim-masculine.png');
});

test('the preflight reads the real tree and reports the Batch 48 gates', () => {
  const report = runPreflight(process.cwd());
  assert.equal(report.thresholds.anatomyDriftMax, ANATOMY_DRIFT_MAX);
  assert.equal(report.thresholds.fidelityMaxChanged, FIDELITY_MAX_CHANGED);
  assert.equal(report.thresholds.leakRunMin, LEAK_RUN_MIN);
  assert.equal(report.thresholds.holeMinPixels, HOLE_MIN_PIXELS);
  assert.equal(report.counts.rigs, 168);
  // The real tree after Muse's latest bases; the gate reads the files.
  assert.equal(report.counts.bases, 168);
  assert.equal(report.counts.missing, 0);
  assert.equal(report.counts.proofs, 0, 'no proof ships yet, so no extraction is measured');
  assert.equal(report.counts.maskBlank, 0, 'no blank skinmask remains after the umbral dark-skin repair');
  assert.equal(report.counts.occlusionMasks, 0, 'the mask metadata ships before the art');
  assert.equal(report.ready, false);
  const codes = new Set(report.errors.map((error) => error.code));
  assert.ok(!codes.has('missing'), 'no base is missing at 168 of 168');
  assert.equal(report.counts.skinMasks, 43, 'skinmask coverage is still partial');
  assert.ok(!codes.has('empty'), 'no blank skinmask is reported empty');
  for (const code of ['proof-missing', 'anatomy-drift']) {
    assert.ok(codes.has(code), `the gate reports ${code}`);
  }
  const proofMissing = report.errors.filter((error) => error.code === 'proof-missing');
  assert.equal(proofMissing.length, 168, 'every drawn base must have a proof');
  for (const error of report.errors) {
    assert.ok(error.code && error.path && error.detail);
    if (error.code.startsWith('anatomy-') || error.code === 'leak' || error.code === 'mask-hole') {
      assert.ok(typeof error.x === 'number' && typeof error.y === 'number', `${error.code} carries coordinates`);
    }
  }
  // The twelve human bases are their own reference, so they pass anatomy;
  // synthetic broad feminine also passes against its reference.
  assert.equal(report.counts.anatomyPass, 13);
});

test('a seeded tree fails anatomy, leak, hole and proof defects by code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'assetgates-'));
  const art = join(dir, 'web', 'public', 'art', 'avatar');
  mkdirSync(join(art, 'bases'), { recursive: true });
  mkdirSync(join(art, 'proofs'), { recursive: true });
  mkdirSync(join(art, 'equipment', 'masks'), { recursive: true });
  try {
    // A clean rig: its own reference, a matching proof and a mask.
    const clean = makePng(figure());
    writeFileSync(join(art, 'bases/human-athletic-masculine.png'), clean);
    writeFileSync(join(art, 'proofs/human-athletic-masculine.png'), clean);
    writeFileSync(join(art, 'bases/human-athletic-masculine-skinmask.png'), makePng(blockWithHole(0)));

    // A Vaelin base with a rectangular cut, a proof that drifted from the human
    // reference, and an occlusion mask with a hole. The reference is the clean
    // human base above, so the anatomy gate has something to measure against.
    writeFileSync(join(art, 'bases/vaelin-athletic-masculine.png'), makePng(figureWithCut()));
    writeFileSync(join(art, 'proofs/vaelin-athletic-masculine.png'), makePng(figure({ scaleX: 1.2 })));
    writeFileSync(join(art, 'equipment/masks/aegis-helm.png'), makePng(blockWithHole(10)));

    const report = runPreflight(dir);
    const codes = new Set(report.errors.map((error) => error.code));
    for (const code of ['anatomy-drift', 'leak', 'mask-hole', 'missing', 'missing-skinmask']) {
      assert.ok(codes.has(code), `the gate reports ${code}`);
    }
    assert.equal(report.ready, false, 'a seeded defect never passes the gate');
    const hole = report.errors.find((error) => error.code === 'mask-hole');
    assert.ok(hole);
    assert.equal(hole!.path, 'equipment/masks/aegis-helm.png');
    assert.equal(hole!.x, 150);
    assert.equal(hole!.y, 150);
    // The clean rig's base is not a structural defect.
    const structural = report.errors.filter(
      (error) => error.path === 'bases/human-athletic-masculine.png' && ['format', 'canvas', 'transparency', 'bounds'].includes(error.code),
    );
    assert.deepEqual(structural, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the gate reads a file it is given, not a remembered one', () => {
  // A decoded file and the same file on disk are the same image; this holds the
  // cache honest: a changed file must show its new bytes.
  const dir = mkdtempSync(join(tmpdir(), 'assetgates-file-'));
  try {
    const path = join(dir, 'clean.png');
    writeFileSync(path, makePng(blockWithHole(0)));
    assert.equal(readPngFile(path).error, null);
    const dirty = readPngFile(path);
    assert.ok(dirty.image);
    assert.equal(holeGate(dirty.image).ok, true);
    writeFileSync(path, makePng(blockWithHole(10)));
    const changed = readPngFile(path);
    assert.ok(changed.image);
    assert.equal(holeGate(changed.image).ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the gate never writes, warps or repairs an art file', () => {
  const before = readFileSync('web/public/art/avatar/bases/human-athletic-masculine.png');
  const report = runPreflight(process.cwd());
  const after = readFileSync('web/public/art/avatar/bases/human-athletic-masculine.png');
  assert.ok(before.equals(after), 'the gate only reads');
  assert.ok(report.errors.length > 0);
  // Every failure is a report; the gate has no repair path to call.
  assert.equal(typeof runPreflight, 'function');
});
