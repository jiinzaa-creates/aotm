/**
 * Batch 50: the gold slice wiring.
 *
 * Batch 49 built the split and the gates. This batch puts them in front of the
 * operator: the preview runs the tool on the selected proof and template, shows
 * the layers, the masks, the diff map, the measurements and the pass/fail, and
 * joins the result with the Batch 48 compatibility record so a verdict names its
 * reasons with exact coordinates.
 *
 * These tests hold the wiring, not the split (that is `segmentation.test.ts`):
 *
 *   * a proof drawn in the rules' colours splits, measures and passes;
 *   * a wider proof fails with a pixel, and the layers are still shown;
 *   * a missing proof is `not-run`, with a `proof-missing` reason at 0,0 and the
 *     exact path an artist must draw — the base is never used as a proof;
 *   * the images are the proof's own PNG bytes as data URLs, so nothing is
 *     written into the art tree;
 *   * the gold rig `human-athletic-masculine` is FAIL with coordinate reasons,
 *     and there is no approval override anywhere: no override field on the
 *     report and no POST route that could set one;
 *   * the preview payload carries the split, the verdict and the summary.
 *
 * Every fixture is synthetic and made in a temp directory.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodePng, type PngImage } from '../shared/pngalpha.ts';
import { RIG_BY_ID } from '../server/content/rigs.ts';
import { compatibilityVerdict, paperdollPreview, rigGateReport } from '../server/game/paperdoll.ts';
import { SEGMENT_RULES_PATH, segmentForRig, segmentSummary } from '../server/game/segments.ts';

/* ------------------------------------------------------------------ fixtures -- */

type RGB = [number, number, number];

const SKIN: RGB = [232, 180, 148];
/** Hue 202, saturation 0.36, lightness 0.43: inside the example armour rule. */
const ARMOUR: RGB = [70, 120, 150];
/** Hue 222, saturation 0.55, lightness 0.35: inside the example cloak rule. */
const CLOAK: RGB = [40, 70, 140];

/** A standing figure with a one-pixel wobble, so no silhouette edge is straight. */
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

function inBody(x: number, y: number, scaleX: number): boolean {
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
  return Math.abs(x - 256) <= width / 2 + Math.sin(y / 7) * 1.5;
}

/** A drawing on the 512 square: the same silhouette, painted by a function. */
function drawing(paint: (x: number, y: number) => RGB, scaleX = 1): PngImage {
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

/** The skin, an armour band and a cloak band; everything else is the head layer. */
function painted(x: number, y: number): RGB {
  if (y < 150) return SKIN;
  if (y < 300) return ARMOUR;
  if (y < 430) return CLOAK;
  return SKIN;
}

const template = drawing(() => SKIN);

/** Writes a proof, the template and the shipped rules to a temp directory. */
function fixture(proof: PngImage): { dir: string; proof: string; template: string } {
  const dir = mkdtempSync(join(tmpdir(), 'segments-'));
  const proofPath = join(dir, 'proof.png');
  const templatePath = join(dir, 'template.png');
  writeFileSync(proofPath, encodePng(proof));
  writeFileSync(templatePath, encodePng(template));
  return { dir, proof: proofPath, template: templatePath };
}

const GOLD = RIG_BY_ID.get('human-athletic-masculine')!;

/* -------------------------------------------------------------------- split -- */

test('a drawn proof splits through the preview service and passes every gate', () => {
  const { dir, proof, template: templatePath } = fixture(drawing(painted));
  try {
    const report = segmentForRig(GOLD, { proof, template: templatePath, rules: SEGMENT_RULES_PATH });
    assert.equal(report.rigId, 'human-athletic-masculine');
    assert.equal(report.status, 'pass', report.problems.join('; '));
    assert.equal(report.proofExists, true);
    assert.equal(report.templateExists, true);
    assert.equal(report.rulesExists, true);
    assert.deepEqual(report.failures, []);
    assert.equal(report.anatomy?.ok, true);
    assert.equal(report.fidelity?.changed, 0, 'the split reassembles the proof');

    // Four rules produce five files: the cloak is behind, the weapon is absent
    // from this drawing, and the head is the remainder.
    const ids = report.layers.map((layer) => layer.id).sort();
    assert.deepEqual(ids, ['armour', 'cloak-back', 'head', 'weapon-back', 'weapon-front']);
    const armour = report.layers.find((layer) => layer.id === 'armour')!;
    assert.ok(armour.pixels > 0);
    assert.ok(armour.bbox);
    assert.equal(armour.layer, 'layers/armour.png');
    assert.equal(armour.mask, 'masks/armour.png');
    assert.ok(armour.share > 0 && armour.share < 1);
    assert.ok(report.layers.every((layer) => layer.pixels >= 0));

    // The images are the layers themselves, encoded from the proof's pixels.
    assert.equal(report.images.layers.length, 5);
    assert.equal(report.images.masks.length, 5);
    for (const image of [...report.images.layers, ...report.images.masks]) {
      assert.match(image.src, /^data:image\/png;base64,/);
      assert.ok(image.src.length > 60);
    }
    assert.ok(report.images.diff);
    assert.match(report.images.diff!.src, /^data:image\/png;base64,/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a wider proof fails with coordinates and still shows every layer', () => {
  const { dir, proof, template: templatePath } = fixture(drawing(painted, 1.2));
  try {
    const report = segmentForRig(GOLD, { proof, template: templatePath, rules: SEGMENT_RULES_PATH });
    assert.equal(report.status, 'fail');
    const drift = report.failures.filter((failure) => failure.code === 'anatomy-drift');
    assert.ok(drift.length > 0);
    for (const failure of drift) {
      assert.ok(Number.isInteger(failure.x) && failure.x >= 0);
      assert.ok(Number.isInteger(failure.y) && failure.y >= 0);
      assert.match(failure.detail, /limit 4/);
    }
    // A failure is reported, never repaired: the split is still there to inspect.
    assert.equal(report.images.layers.length, 5);
    assert.equal(report.fidelity?.changed, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------- inputs -- */

test('a missing proof is not run, with the exact path and no split', () => {
  const dir = mkdtempSync(join(tmpdir(), 'segments-empty-'));
  try {
    const report = segmentForRig(GOLD, {
      proof: join(dir, 'proofs', 'human-athletic-masculine.png'),
      template: join(dir, 'template.png'),
      rules: SEGMENT_RULES_PATH,
    });
    assert.equal(report.status, 'not-run');
    assert.equal(report.proofExists, false);
    const missing = report.failures.find((failure) => failure.code === 'proof-missing')!;
    assert.ok(missing, 'the report names the missing proof');
    assert.equal(missing.x, 0);
    assert.equal(missing.y, 0);
    assert.match(missing.detail, /no proof at .*human-athletic-masculine\.png/);
    assert.equal(report.layers.length, 0);
    assert.equal(report.images.layers.length, 0);
    assert.equal(report.images.diff, null);
    assert.equal(report.anatomy, null);
    assert.ok(report.problems.length > 0, 'the reason is readable');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ----------------------------------------------------------- gold slice FAIL -- */

test('human-athletic-masculine is FAIL with exact coordinates and no override', () => {
  const gates = rigGateReport(GOLD);
  const segment = segmentForRig(GOLD);
  const verdict = compatibilityVerdict(GOLD, gates, segment);

  assert.equal(verdict.rigId, 'human-athletic-masculine');
  assert.equal(verdict.status, 'FAIL');
  assert.ok(verdict.reasons.length > 0, 'a FAIL names its reasons');
  for (const reason of verdict.reasons) {
    assert.ok(Number.isInteger(reason.x) && reason.x >= 0, `${reason.code} has a column`);
    assert.ok(Number.isInteger(reason.y) && reason.y >= 0, `${reason.code} has a row`);
    assert.ok(reason.detail.length > 0);
    assert.ok(reason.source === 'gate' || reason.source === 'segment');
  }
  // Nothing verifies this rig: the record says so, and the verdict cannot hide it.
  assert.equal(verdict.record?.status, 'unverified');
  assert.deepEqual(verdict.verifiedItems, []);
  assert.equal(verdict.version, 1);

  // No approval override: there is no field to set and no value to pass.
  assert.equal('approved' in verdict, false);
  assert.equal('override' in verdict, false);
  assert.equal('override' in segment, false);
  const routes = readFileSync('server/routes.ts', 'utf8');
  assert.equal(/method:\s*'POST',\s*path:\s*'[^']*paperdoll/.test(routes), false, 'no paperdoll route writes');
  assert.equal(/method:\s*'DELETE',\s*path:\s*'[^']*paperdoll/.test(routes), false);
});

/* ------------------------------------------------------------------ summary -- */

test('the summary counts every rig and never treats a base as a proof', () => {
  const summary = segmentSummary();
  assert.equal(summary.rigs, 168);
  assert.equal(summary.ran + summary.notRun, 168);
  assert.equal(summary.pass + summary.fail, summary.ran);
  assert.ok(summary.proofs <= 168);
  const segment = segmentForRig(GOLD);
  if (!segment.proofExists) {
    assert.equal(segment.status, 'not-run');
    assert.ok(summary.notRun > 0);
  }
});

test('the preview payload carries the split, the verdict and the summary', () => {
  const preview = paperdollPreview({
    species: 'human',
    build: 'athletic',
    presentation: 'masculine',
    equipment: ['frontier-vest'],
  });
  assert.equal(preview.segments.rigId, 'human-athletic-masculine');
  assert.equal(preview.compatibilityVerdict.rigId, 'human-athletic-masculine');
  assert.ok(['pass', 'fail', 'not-run'].includes(preview.segments.status));
  assert.equal(preview.compatibilityVerdict.status, 'FAIL');
  assert.equal(preview.segmentSummary.rigs, 168);
  assert.equal(preview.segments.template, 'bases/human-athletic-masculine.png');
  assert.equal(preview.segments.rules, SEGMENT_RULES_PATH);
});
