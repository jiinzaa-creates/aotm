/**
 * Batch 52: the facial anchor.
 *
 * The eyes, smile, ears and hair are drawn once, on the human head. A rig's head
 * is not always the human head, so the server sends an anchor measured on the
 * drawing, and the card places each layer with one translate and one uniform
 * scale. These tests pin the resolution, the math, the fallback and the promise
 * that occlusion did not move.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CANONICAL_FACE, MEASURED_FACE_ANCHORS, faceAnchorFor, hasMeasuredFace } from '../server/content/faceanchors.ts';
import { faceLayerCssFor, faceLayerPlacement } from '../shared/faceanchor.ts';
import { customizationView } from '../server/content/customization.ts';
import { composeAvatar, faceReport, previewAvatar } from '../server/game/paperdoll.ts';
import { RIGS } from '../server/content/rigs.ts';

test('a measured rig answers with its own row and says so', () => {
  const anchor = faceAnchorFor('celestial', 'athletic', 'masculine');
  assert.equal(anchor.source, 'measured');
  assert.equal(anchor.rigId, 'celestial-athletic-masculine');
  assert.deepEqual(anchor, { ...MEASURED_FACE_ANCHORS['celestial-athletic-masculine'], rigId: anchor.rigId, source: 'measured' });
  // The measured celestial head hangs lower than the human head, which is the
  // drift this batch exists to fix.
  assert.ok(anchor.eyeY > CANONICAL_FACE.eyeY + 20, `eyes at ${anchor.eyeY}`);
  assert.equal(hasMeasuredFace('celestial-athletic-masculine'), true);
});

test('a rig with no measured row falls back to the canonical head, and says so', () => {
  const human = faceAnchorFor('human', 'athletic', 'masculine');
  assert.equal(human.source, 'canonical');
  assert.deepEqual(
    { cx: human.cx, eyeY: human.eyeY, mouthY: human.mouthY, headW: human.headW, hairW: human.hairW, hairY: human.hairY },
    { ...CANONICAL_FACE },
  );
  assert.equal(human.rigId, 'human-athletic-masculine');
  assert.equal(hasMeasuredFace('human-athletic-masculine'), false);

  const unknown = faceAnchorFor('kitsune', 'tall', 'neither');
  assert.equal(unknown.source, 'canonical');
  assert.equal(unknown.rigId, 'kitsune-tall-neither');
  assert.equal(unknown.eyeY, 36);
});

test('every measured row is a whole, in-bounds head on the art square', () => {
  for (const [rigId, anchor] of Object.entries(MEASURED_FACE_ANCHORS)) {
    assert.ok(rigId.split('-').length >= 3, rigId);
    for (const [name, value] of Object.entries(anchor)) {
      assert.ok(Number.isInteger(value), `${rigId}.${name} is a whole pixel: ${value}`);
      assert.ok(value >= 0 && value <= 512, `${rigId}.${name} is on the square: ${value}`);
    }
    assert.ok(anchor.cx > 200 && anchor.cx < 312, `${rigId} stays near the seam: ${anchor.cx}`);
    assert.ok(anchor.headW >= 26 && anchor.headW <= 100, `${rigId} head width ${anchor.headW}`);
    assert.ok(anchor.eyeY < anchor.mouthY, `${rigId} eyes above the mouth`);
    assert.ok(anchor.hairY <= anchor.eyeY, `${rigId} hair above the eyes`);
  }
});

test('the canonical anchor is the identity transform', () => {
  for (const kind of ['eyes', 'smile', 'ears', 'hair'] as const) {
    const placement = faceLayerPlacement(CANONICAL_FACE, kind);
    assert.equal(placement.scale, 1, `${kind} is not scaled`);
    assert.equal(placement.dx, 0, `${kind} is not moved sideways`);
    assert.equal(placement.dy, 0, `${kind} is not moved vertically`);
  }
});

test('one uniform scale and one translation land each layer on the measured head', () => {
  const anchor = faceAnchorFor('celestial', 'athletic', 'masculine');
  const eyes = faceLayerPlacement(anchor, 'eyes');
  // A single scale: the head's width over the canonical head's width.
  const round3 = (value: number): number => Math.round(value * 1000) / 1000;
  assert.equal(eyes.scale, round3(anchor.headW / 49));
  assert.equal(eyes.dx, round3(anchor.cx - 256));
  assert.equal(eyes.dy, round3(anchor.eyeY - 36));
  const css = faceLayerCssFor(anchor, 'eyes');
  assert.match(css.transform, /^translate\(-?[\d.]+%, -?[\d.]+%\) scale\([\d.]+\)$/);
  assert.equal(css.transform.match(/scale\(/g)?.length, 1, 'exactly one scale, so nothing is stretched');
  assert.equal(css.transformOrigin, `${((256 / 512) * 100).toFixed(0)}% ${((36 / 512) * 100).toFixed(3)}%`);

  // The smile and the hair use their own rows, and the hair keeps the mask tint
  // path because only its placement changes.
  assert.equal(faceLayerPlacement(anchor, 'smile').dy, anchor.mouthY - 54);
  const hair = faceLayerPlacement(anchor, 'hair');
  assert.equal(hair.dy, anchor.hairY);
  assert.equal(hair.scale, round3(anchor.hairW / 55));
  assert.equal(faceLayerPlacement(anchor, 'smile').scale, eyes.scale, 'face layers share one uniform scale');
});

test('the customization view and the preview both carry the resolved anchor', () => {
  const view = customizationView('celestial', { presentation: 'masculine', bodyShape: 'athletic' });
  assert.deepEqual(view.faceAnchor, faceAnchorFor('celestial', 'athletic', 'masculine'));

  const avatar = previewAvatar({ species: 'demonborn', build: 'athletic', presentation: 'feminine', picks: { hairStyle: 'long' } });
  assert.equal(avatar.customization?.faceAnchor.source, 'measured');
  assert.equal(avatar.customization?.faceAnchor.rigId, 'demonborn-athletic-feminine');
});

test('the face proof names the drawing, the rows and the drift', () => {
  const rig = RIGS.find((entry) => entry.id === 'celestial-athletic-masculine')!;
  const report = faceReport(rig);
  assert.equal(report.anchor.source, 'measured');
  assert.ok(report.head, 'the drawn head was measured');
  assert.equal(report.proofs.length, 3);
  for (const proof of report.proofs) {
    assert.equal(proof.ok, true, `${proof.kind}: ${proof.note}`);
    assert.equal(proof.drift, 0, `${proof.kind} sits on the measured row`);
  }
  assert.equal(report.ok, true);

  // A rig with no measured row reports the canonical head against the drawing.
  const human = faceReport(RIGS.find((entry) => entry.id === 'human-athletic-masculine')!);
  assert.equal(human.anchor.source, 'canonical');
  assert.equal(human.proofs.every((proof) => Math.abs(proof.drift ?? 99) <= 4), true, 'the canonical rows are within 4 px of the human head');
});

test('occlusion is unchanged: a helm still hides the hair', () => {
  const avatar = previewAvatar({
    species: 'celestial',
    build: 'athletic',
    presentation: 'masculine',
    picks: { hairStyle: 'long' },
    equipment: ['aegis-helm'],
  });
  assert.equal(avatar.customization?.faceAnchor.source, 'measured');
  const stack = composeAvatar(avatar);
  const hair = stack.find((layer) => layer.kind === 'hair')!;
  assert.equal(hair.hidden, true, 'a helm covers the hair with a face anchor in place');
  const face = stack.find((layer) => layer.kind === 'eyes');
  if (face) assert.equal(face.hidden, true, 'a full helm covers the face too');
});
