/**
 * Batch 49: the segmentation extraction tool.
 *
 * The gold evidence says which splits work and which do not: a morph-close and
 * fill-holes armour mask works, the weapon depth-splits at the purple orb, the
 * cloak takes the navy mask, but the shoulder occlusion, the skin arms and the
 * anatomy drift still fail review. These tests hold the tool that splits those
 * layers, and the Batch 48 gates that judge the result:
 *
 *   * a clean proof passes: four layers, masks, an empty diff map and no drift;
 *   * a drifted proof is rejected by the anatomy gate, with coordinates;
 *   * a rectangular block is rejected as a leak in the armour mask;
 *   * a transparent island in a colour mask is rejected as a hole;
 *   * the weapon splits into back and front on the operator's line;
 *   * a layer keeps the proof's coordinates and pixels, byte for byte;
 *   * bad rules and a size mismatch are refused before a file is written.
 *
 * Every fixture is synthetic and made here. No test writes art into the
 * repository, and no test asks the tool to stretch or repair a pixel.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { alphaMask, decodePng, encodePng, type PngImage } from '../shared/pngalpha.ts';
import { readPngFile } from '../server/content/assetgates.ts';
import {
  SEGMENT_LAYERS,
  hsl,
  isArtPath,
  segmentProof,
  validateRules,
  writeSegmentation,
  type SegmentResult,
  type SegmentRules,
} from '../tools/segment-layers/segment.ts';

/* ------------------------------------------------------------------ fixtures -- */

type RGB = [number, number, number];

const SKIN: RGB = [232, 180, 148];
const ARMOUR: RGB = [64, 150, 96];
const CLOAK: RGB = [38, 64, 140];
const WEAPON: RGB = [140, 64, 180];

/** A standing figure: a tapering body with a one-pixel wobble, so no edge is straight. */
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

function inBody(x: number, y: number, scaleX = 1): boolean {
  let lo = PROFILE[0]!;
  let hi = PROFILE[PROFILE.length - 1]!;
  for (let index = 0; index < PROFILE.length - 1; index += 1) {
    const a = PROFILE[index]!;
    const b = PROFILE[index + 1]!;
    if (y >= a[0] && y <= b[0]) {
      lo = a;
      hi = b;
      break;
    }
  }
  const span = hi[0] - lo[0] || 1;
  const width = (lo[1] + ((hi[1] - lo[1]) * (y - lo[0])) / span) * scaleX;
  const wobble = Math.sin(y / 7) * 1.5;
  return Math.abs(x - 256) <= width / 2 + wobble;
}

/** A drawing: the body silhouette painted by a function, on the 512 square. */
function imageOf(paint: (x: number, y: number) => RGB, scaleX = 1): PngImage {
  const width = 512;
  const height = 512;
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!inBody(x, y, scaleX)) continue;
      const [r, g, b] = paint(x, y);
      const at = (y * width + x) * 4;
      pixels[at] = r;
      pixels[at + 1] = g;
      pixels[at + 2] = b;
      pixels[at + 3] = 255;
    }
  }
  return { width, height, pixels };
}

/** The proof's own paint: skin, a green armour band, a navy cloak and a purple orb. */
function painted(x: number, y: number): RGB {
  const dx = x - 256;
  const dy = y - 230;
  if (dx * dx + dy * dy <= 28 * 28) return WEAPON;
  if (y < 130) return SKIN;
  if (y < 300) return ARMOUR;
  if (y < 430) return CLOAK;
  return SKIN;
}

function withArmourBlock(x: number, y: number): RGB {
  // A rectangular cut in the cloak band: 52 by 60 px, fully inside the body, so
  // the silhouette does not move but the armour mask has a corner.
  if (x >= 232 && x < 284 && y >= 330 && y < 390) return ARMOUR;
  return painted(x, y);
}

function withSkinHole(x: number, y: number): RGB {
  if (x >= 200 && x < 210 && y >= 180 && y < 190) return SKIN;
  return painted(x, y);
}

const RULES: SegmentRules = {
  layers: [
    { id: 'weapon', match: { hue: [255, 300], sat: [0.25, 1], light: [0.15, 0.85] }, depthSplit: { axis: 'y', at: 250 } },
    { id: 'cloak', match: { hue: [205, 240], sat: [0.2, 1], light: [0.08, 0.75] }, depth: 'back' },
    { id: 'armour', match: { hue: [130, 160], sat: [0.15, 1], light: [0.15, 0.85] } },
    { id: 'head' },
  ],
};

function rulesCopy(): SegmentRules {
  return JSON.parse(JSON.stringify(RULES)) as SegmentRules;
}

function template(): PngImage {
  return imageOf(() => SKIN);
}

function segment(proof: PngImage = imageOf(painted), rules: SegmentRules = rulesCopy()): SegmentResult {
  return segmentProof({ proof, template: template(), rules });
}

function layerNamed(result: SegmentResult, id: string) {
  const layer = result.layers.find((entry) => entry.id === id);
  assert.ok(layer, `the result has a ${id} layer; it has ${result.layers.map((entry) => entry.id).join(', ')}`);
  return layer!;
}

function pixelOf(image: PngImage, x: number, y: number): number[] {
  const at = (y * image.width + x) * 4;
  return [...image.pixels.subarray(at, at + 4)];
}

function bodyPixels(image: PngImage): number {
  const mask = alphaMask(image);
  let count = 0;
  for (let index = 0; index < mask.length; index += 1) if (mask[index] === 1) count += 1;
  return count;
}

/* -------------------------------------------------------------- clean split -- */

test('a clean proof splits into four layers and passes every Batch 48 gate', () => {
  // The colours are inside the hue bands the rules name; a band drift would
  // silently send a whole piece to the head, so hold it here.
  assert.ok(hsl(...SKIN).h < 130);
  assert.ok(hsl(...ARMOUR).h >= 130 && hsl(...ARMOUR).h <= 160);
  assert.ok(hsl(...CLOAK).h >= 205 && hsl(...CLOAK).h <= 240);
  assert.ok(hsl(...WEAPON).h >= 255 && hsl(...WEAPON).h <= 300);

  const proof = imageOf(painted);
  const result = segment(proof);

  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.failures, []);
  assert.equal(result.ok, true);
  assert.equal(result.anatomy?.ok, true);
  assert.equal(result.fidelity?.changed, 0, 'the recomposition is the proof');
  assert.ok(result.diffMap);

  for (const id of ['armour', 'cloak-back', 'weapon-back', 'weapon-front', 'head']) {
    const layer = layerNamed(result, id);
    assert.equal(layer.image.width, 512);
    assert.equal(layer.image.height, 512);
    assert.ok(layer.pixels > 0, `${id} is not empty`);
  }
  assert.equal(result.layers.length, 5);
  const maskIds = new Set(result.layers.map((layer) => layer.ruleId));
  for (const id of SEGMENT_LAYERS) assert.ok(maskIds.has(id), `the ${id} rule owns a layer`);

  const total = result.layers.reduce((sum, layer) => sum + layer.pixels, 0);
  assert.equal(total, bodyPixels(proof), 'every drawn pixel belongs to exactly one layer');

  // Coordinates and pixels do not move: the orb at 256,210 is the same bytes.
  const back = layerNamed(result, 'weapon-back');
  assert.deepEqual(pixelOf(back.image, 256, 210), [...WEAPON, 255]);
  assert.deepEqual(pixelOf(back.mask, 256, 210), [255, 255, 255, 255]);
  assert.equal(pixelOf(layerNamed(result, 'head').image, 256, 210)[3], 0, 'the head does not own the orb');
  assert.deepEqual(pixelOf(layerNamed(result, 'head').image, 256, 470), [...SKIN, 255], 'a leg stays in the head layer');

  // The diff map is empty because nothing changed.
  for (let index = 3; index < result.diffMap!.pixels.length; index += 4) {
    assert.equal(result.diffMap!.pixels[index], 0);
  }
});

test('a clean split writes layers, masks, the diff map and the measurements', () => {
  const dir = mkdtempSync(join(tmpdir(), 'segmentation-'));
  try {
    const proofBuffer = encodePng(imageOf(painted));
    const proofPath = join(dir, 'proof.png');
    writeFileSync(proofPath, proofBuffer);
    const result = segmentProof({
      proof: imageOf(painted),
      template: template(),
      rules: rulesCopy(),
      proofPath: 'proofs/test.png',
      templatePath: 'bases/human-athletic-masculine.png',
      rulesPath: 'tools/segment-layers/rules.example.json',
    });
    assert.equal(result.ok, true);
    const written = writeSegmentation(join(dir, 'out'), result);
    assert.ok(written.includes('layers/armour.png'));
    assert.ok(written.includes('masks/armour.png'));
    assert.ok(written.includes('layers/cloak-back.png'), 'the cloak keeps its back depth name');
    assert.ok(written.includes('diff-map.png'));
    assert.ok(written.includes('measurements.json'));

    const armour = readPngFile(join(dir, 'out', 'layers', 'armour.png'));
    assert.equal(armour.error, null);
    assert.deepEqual(pixelOf(armour.image!, 256, 140), [...ARMOUR, 255]);

    const measurements = JSON.parse(readFileSync(join(dir, 'out', 'measurements.json'), 'utf8'));
    assert.equal(measurements.ok, true);
    assert.equal(measurements.canvas.width, 512);
    assert.equal(measurements.inputs.proof, 'proofs/test.png');
    assert.equal(measurements.anatomy.ok, true);
    assert.equal(measurements.fidelity.changed, 0);
    assert.equal(measurements.layers.length, 5);
    assert.equal(measurements.leaks.length, 0);
    assert.equal(measurements.holes.length, 0);

    assert.ok(readFileSync(proofPath).equals(proofBuffer), 'the proof is read, never rewritten');
    const decoded = decodePng(readFileSync(join(dir, 'out', 'masks', 'cloak-back.png')));
    assert.equal(decoded.error, null);
    assert.equal(decoded.image!.width, 512);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* -------------------------------------------------------------------- gates -- */

test('a drifted proof is rejected by the anatomy gate with coordinates', () => {
  const result = segment(imageOf(painted, 1.2));
  assert.equal(result.ok, false);
  const drift = result.failures.filter((failure) => failure.code === 'anatomy-drift');
  assert.ok(drift.length > 0, 'the widened proof drifts at the protected regions');
  for (const failure of drift) {
    assert.ok(Number.isInteger(failure.x) && Number.isInteger(failure.y), `${failure.detail} carries a pixel`);
    assert.ok(failure.w && failure.w > 0);
    assert.ok(failure.detail.includes('limit 4'));
  }
  assert.ok(result.layers.length > 0, 'the split is still written for inspection');
  assert.equal(result.fidelity?.changed, 0, 'segmentation itself is lossless, even when the drawing drifts');
});

test('a rectangular armour block is rejected as a leak in the armour mask', () => {
  const result = segment(imageOf(withArmourBlock));
  assert.equal(result.ok, false);
  const leak = result.failures.find((failure) => failure.code === 'leak' && failure.layer === 'armour');
  assert.ok(leak, 'the cut is reported on the armour mask');
  // The same block punches a rectangular hole in the cloak mask behind it, so
  // the cloak reports a corner too: a cut is a cut from both sides.
  assert.ok(result.failures.some((failure) => failure.code === 'leak' && failure.layer === 'cloak-back'));
  assert.ok(leak!.x >= 200 && leak!.y >= 200, 'the report names the cut corner');
  assert.ok(leak!.detail.includes('48 px'));
  assert.equal(result.fidelity?.changed, 0);
});

test('a transparent island in the armour mask is rejected as a hole', () => {
  const result = segment(imageOf(withSkinHole));
  assert.equal(result.ok, false);
  const hole = result.failures.find((failure) => failure.code === 'mask-hole');
  assert.ok(hole, 'the hole is reported');
  assert.equal(hole!.layer, 'armour');
  assert.equal(hole!.x, 200);
  assert.equal(hole!.y, 180);
  assert.ok(hole!.detail.includes('limit 32'));
});

test('a weapon in front of armour does not count as a mask hole', () => {
  // The orb cuts the armour mask by design. Only the base body showing through
  // is a hole, and the clean proof has none.
  const result = segment();
  const armourHole = result.failures.find((failure) => failure.code === 'mask-hole' && failure.layer === 'armour');
  assert.equal(armourHole, undefined);
});

/* -------------------------------------------------------------- depth split -- */

test('the weapon depth-splits on the operator line and keeps both halves', () => {
  const result = segment();
  const back = layerNamed(result, 'weapon-back');
  const front = layerNamed(result, 'weapon-front');
  assert.equal(back.depth, 'back');
  assert.equal(front.depth, 'front');
  // Every orb pixel before y 250 is behind, the rest in front; none is lost.
  for (let y = 200; y <= 258; y += 1) {
    for (let x = 226; x <= 286; x += 1) {
      const inBack = pixelOf(back.mask, x, y)[3] === 255;
      const inFront = pixelOf(front.mask, x, y)[3] === 255;
      assert.ok(!(inBack && inFront), `${x},${y} is in one half only`);
      if (!inBack && !inFront) continue;
      assert.equal(inBack, y < 250, `${x},${y} is on the right side of the line`);
    }
  }
  assert.ok(back.pixels > 0 && front.pixels > 0);
  const orb = back.pixels + front.pixels;
  const expected = [...Array(512)].reduce((sum, _unused, y) => {
    if (y < 202 || y > 258) return sum;
    let row = 0;
    for (let x = 226; x <= 286; x += 1) {
      if ((x - 256) ** 2 + (y - 230) ** 2 <= 28 * 28 && inBody(x, y)) row += 1;
    }
    return sum + row;
  }, 0);
  assert.equal(orb, expected, 'the two halves hold every orb pixel');
});

/* -------------------------------------------------------------------- rules -- */

test('the rules are checked before a pixel is read', () => {
  const noHead = rulesCopy();
  noHead.layers = noHead.layers.filter((rule) => rule.id !== 'head');
  assert.ok(validateRules(noHead).some((problem) => problem.includes('no head layer')));

  const headMatches = rulesCopy();
  headMatches.layers[3] = { id: 'head', match: { hue: [0, 360] } };
  assert.ok(validateRules(headMatches).some((problem) => problem.includes('head is the remainder')));

  const duplicate = rulesCopy();
  duplicate.layers.push({ id: 'cloak', match: { hue: [0, 10] } });
  assert.ok(validateRules(duplicate).some((problem) => problem.includes('repeats')));

  const noMatch = rulesCopy();
  noMatch.layers[2] = { id: 'armour' };
  assert.ok(validateRules(noMatch).some((problem) => problem.includes('needs a match')));

  const both = rulesCopy();
  both.layers[0] = { ...both.layers[0]!, depth: 'back' };
  assert.ok(validateRules(both).some((problem) => problem.includes('cannot both')));

  const outside = rulesCopy();
  outside.layers[0] = { ...outside.layers[0]!, depthSplit: { axis: 'y', at: 900 } };
  assert.ok(validateRules(outside, { width: 512, height: 512 }).some((problem) => problem.includes('outside the canvas')));

  const badHue = rulesCopy();
  badHue.layers[2] = { id: 'armour', match: { hue: [10, 400] } };
  assert.ok(validateRules(badHue).some((problem) => problem.includes('0–360')));
});

test('bad rules and a size mismatch are refused before an image is written', () => {
  const bad = rulesCopy();
  bad.layers = bad.layers.filter((rule) => rule.id !== 'weapon');
  const refused = segmentProof({ proof: imageOf(painted), template: template(), rules: bad });
  assert.equal(refused.ok, false);
  assert.equal(refused.layers.length, 0);
  assert.equal(refused.diffMap, null);
  assert.ok(refused.failures.every((failure) => failure.code === 'rules'));

  const small: PngImage = { width: 256, height: 256, pixels: new Uint8Array(256 * 256 * 4) };
  const mismatch = segmentProof({ proof: imageOf(painted), template: small, rules: rulesCopy() });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.layers.length, 0);
  assert.ok(mismatch.failures.some((failure) => failure.code === 'size'));
});

/* ---------------------------------------------------------------------- cli -- */

test('the command writes its report and exits 0 or 1 on the gates', () => {
  const dir = mkdtempSync(join(tmpdir(), 'segmentation-cli-'));
  try {
    const proofPath = join(dir, 'proof.png');
    const templatePath = join(dir, 'template.png');
    const rulesPath = join(dir, 'rules.json');
    writeFileSync(proofPath, encodePng(imageOf(painted)));
    writeFileSync(templatePath, encodePng(template()));
    writeFileSync(rulesPath, JSON.stringify(RULES));
    const cli = 'tools/segment-layers/cli.mjs';
    const args = ['--no-warnings', cli, '--proof', proofPath, '--template', templatePath, '--rules', rulesPath];

    const out = join(dir, 'out');
    const summary = execFileSync(process.execPath, [...args, '--out', out], { encoding: 'utf8' });
    assert.match(summary, /weapon-back/);
    assert.match(summary, /PASS/);
    assert.ok(readFileSync(join(out, 'measurements.json'), 'utf8').includes('"ok": true'));

    writeFileSync(proofPath, encodePng(imageOf(withArmourBlock)));
    let code = 0;
    try {
      execFileSync(process.execPath, [...args, '--out', join(dir, 'leak')], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      code = (error as { status?: number }).status ?? 0;
    }
    assert.equal(code, 1, 'a leak exits 1');

    let rulesCode = 0;
    writeFileSync(rulesPath, '{"layers": []}');
    try {
      execFileSync(process.execPath, [...args, '--out', join(dir, 'bad')], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      rulesCode = (error as { status?: number }).status ?? 0;
    }
    assert.equal(rulesCode, 2, 'bad rules exit 2');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ output -- */

test('the tool refuses to write inside the art tree', () => {
  assert.equal(isArtPath('web/public/art/avatar/bases/human-athletic-masculine.png'), true);
  assert.equal(isArtPath('/workspace/web/public/art/avatar/proofs/x.png'), true);
  assert.equal(isArtPath('out/segments/human-athletic-masculine/layers/armour.png'), false);
  assert.equal(isArtPath('/tmp/segments/x'), false);
});
