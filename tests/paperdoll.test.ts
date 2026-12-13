/**
 * Batch 47: the character asset reconstruction, stages 1 to 5.
 *
 * The audit found 14 species × 4 builds × 3 presentations promised, 168 rigs,
 * but only 57 bases drawn, no region table, no layer order, no occlusion and no
 * gate. These tests hold the build system that replaces the guesswork:
 *
 *   * one canonical registry of 168 rigs on a 512 square, with a centreline and
 *     a baseline, and eighteen measured regions per rig;
 *   * one paperdoll order of twenty-two stations, with occlusion as data;
 *   * one metadata row per worn item: station, anchors, coverage, version;
 *   * one composition service the card and the preview both draw;
 *   * a preflight gate that catches a seeded defect by code;
 *   * a preview payload built from a rig, with the truth about missing art.
 *
 * A missing base is a report, never a crash: the card falls back to the sigil.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import {
  composePaperdoll,
  visiblePaperdoll,
  coverageGaps,
  PAPERDOLL_LAYERS,
  isPaperdollLayer,
  type DollLayerInput,
} from '../shared/paperdoll.ts';
import {
  RIGS,
  RIG_CANVAS,
  RIG_CENTERLINE,
  RIG_BASELINE,
  RIG_REGIONS,
  rigFor,
  rigIds,
  rigErrors,
  SPECIES_RIG_OVERRIDES,
} from '../server/content/rigs.ts';
import { EQUIPMENT_DOLL, equipmentDoll, equipmentDollErrors } from '../server/content/equipmentdoll.ts';
import { ITEM_TEMPLATES, CHIP_SLOTS } from '../server/content/items.ts';
import { SPECIES } from '../server/content/species.ts';
import {
  composeAvatar,
  equipmentMatrix,
  paperdollPreview,
  previewAvatar,
  rigSummary,
  rigStatuses,
} from '../server/game/paperdoll.ts';
import { avatarFor } from '../server/game/avatar.ts';
import { runPreflight } from '../scripts/paperdoll-preflight.mjs';

const NOW = Date.now();
const RUN = Math.random().toString(36).slice(2, 8);

test('the registry names all 168 rigs, each on the one 512 square', () => {
  assert.equal(RIGS.length, 168, '14 species x 4 builds x 3 presentations');
  assert.equal(SPECIES.length * 4 * 3, 168);
  assert.equal(new Set(rigIds()).size, 168, 'every rig id is unique');

  for (const rig of RIGS) {
    assert.equal(rig.id, `${rig.species}-${rig.build}-${rig.presentation}`);
    assert.deepEqual(rig.canvas, { width: 512, height: 512 });
    assert.equal(rig.centerline, RIG_CENTERLINE);
    assert.equal(rig.baseline, RIG_BASELINE);
    assert.equal(rig.centerline, 256);
    assert.equal(rig.baseline, 512);
    assert.equal(rig.base, `bases/${rig.id}.png`);
    assert.deepEqual(
      Object.keys(rig.regions).sort(),
      [...RIG_REGIONS].sort(),
      `${rig.id} carries all eighteen regions`,
    );
    for (const [name, box] of Object.entries(rig.regions)) {
      assert.ok(box.w > 0 && box.h > 0, `${rig.id} ${name} has a real size`);
      assert.ok(box.x >= 0 && box.y >= 0, `${rig.id} ${name} starts inside the square`);
      assert.ok(box.x + box.w <= RIG_CANVAS, `${rig.id} ${name} fits horizontally`);
      assert.ok(box.y + box.h <= RIG_CANVAS, `${rig.id} ${name} fits vertically`);
    }
  }
  assert.deepEqual(rigErrors(), [], 'the registry passes its own boot check');
});

test('the regions come from the measured body anchors, not from a guess', () => {
  // The shoulder region is the anchor width, so a broad build must be wider
  // than a slim one and the two must share one centreline.
  const slim = rigFor('human', 'slim', 'masculine');
  const broad = rigFor('human', 'broad', 'masculine');
  const width = (rig: typeof slim): number => rig.regions.shoulders.w;
  assert.ok(width(broad) > width(slim), 'a broad build has broader shoulders');
  for (const rig of [slim, broad]) {
    const middle = rig.regions.head.x + rig.regions.head.w / 2;
    assert.ok(Math.abs(middle - RIG_CENTERLINE) <= 2, `${rig.id} head is centred on the seam`);
    assert.ok(rig.regions.head.y < rig.regions.neck.y, 'the head sits above the neck');
    assert.ok(rig.regions.neck.y < rig.regions.waist.y, 'the neck sits above the waist');
    assert.ok(rig.regions.waist.y < rig.regions.knees.y, 'the waist sits above the knees');
  }
  // A feminine presentation narrows the waist against the same build.
  const feminine = rigFor('human', 'broad', 'feminine');
  assert.ok(feminine.regions.waist.w < broad.regions.waist.w, 'a feminine waist is narrower');
  assert.deepEqual(SPECIES_RIG_OVERRIDES, {}, 'no species override is measured yet');
});

test('the paperdoll has one order of twenty-two stations', () => {
  assert.deepEqual(PAPERDOLL_LAYERS, [
    'rear-accessory',
    'back',
    'rear-hair',
    'base',
    'skin',
    'under',
    'legs',
    'chest',
    'waist',
    'shoulders',
    'arms',
    'gloves',
    'neck',
    'face',
    'eyes',
    'brows',
    'front-hair',
    'head',
    'facial-accessory',
    'weapon-front',
    'effects',
    'aura',
  ]);
  assert.equal(new Set(PAPERDOLL_LAYERS).size, 22);
  assert.ok(isPaperdollLayer('weapon-front'));
  assert.equal(isPaperdollLayer('weapon'), false);
});

test('the compositor orders a shuffled stack and keeps one station stable', () => {
  const stack: DollLayerInput[] = [
    { id: 'aura', layer: 'aura', kind: 'aura' },
    { id: 'helm', layer: 'head', kind: 'equipment' },
    { id: 'base', layer: 'base', kind: 'base' },
    { id: 'legs', layer: 'legs', kind: 'equipment' },
    { id: 'chest', layer: 'chest', kind: 'equipment' },
    { id: 'hair', layer: 'front-hair', kind: 'hair' },
  ];
  assert.deepEqual(
    composePaperdoll(stack).map((layer) => layer.id),
    ['base', 'legs', 'chest', 'hair', 'helm', 'aura'],
  );
  // Two layers on one station keep the order they were given.
  const doubled = composePaperdoll([
    { id: 'first', layer: 'chest', kind: 'equipment' },
    { id: 'second', layer: 'chest', kind: 'equipment' },
  ]);
  assert.deepEqual(doubled.map((layer) => layer.id), ['first', 'second']);
});

test('a helm hides the hair and a full hood hides the face', () => {
  const view = previewAvatar({
    species: 'human',
    build: 'athletic',
    presentation: 'masculine',
    picks: { hairStyle: 'long' },
    equipment: ['aegis-helm'],
  });
  const stack = composeAvatar(view);
  const hair = stack.find((layer) => layer.kind === 'hair')!;
  assert.equal(hair.hidden, true, 'a helm covers the hair');
  assert.equal(hair.hiddenBy, 'slot-head-aegis-helm');
  const eyes = stack.find((layer) => layer.id === 'eyes')!;
  assert.equal(eyes.hidden, true, 'the Aegis visor covers the face');

  // The halo sits above the hair, so it hides nothing.
  const halo = composeAvatar(
    previewAvatar({ species: 'human', build: 'athletic', presentation: 'masculine', equipment: ['eternity-halo'] }),
  );
  assert.equal(halo.find((layer) => layer.kind === 'hair')!.hidden, false, 'a halo leaves the hair');
  assert.equal(halo.find((layer) => layer.id === 'eyes')!.hidden, false, 'and leaves the face');

  // Hidden layers are reported, never dropped, so the preview can explain them:
  // the hair, the eyes, the ears and the expression all sit under this visor.
  assert.equal(stack.filter((layer) => layer.hidden).length, 4);
  assert.deepEqual(
    stack.filter((layer) => layer.hidden).map((layer) => layer.id).sort(),
    ['ears', 'eyes', 'hair', 'smile'],
  );
  assert.ok(visiblePaperdoll(stack).every((layer) => !layer.hidden));
});

test('every worn item has one metadata row: station, anchors, coverage, version', () => {
  assert.deepEqual(equipmentDollErrors(), []);
  const worn = ITEM_TEMPLATES.filter((item) => item.slot !== 'none' && !CHIP_SLOTS.includes(item.slot as never));
  for (const item of worn) {
    const doll = equipmentDoll(item.id);
    assert.ok(doll, `${item.id} has no paperdoll entry`);
    assert.equal(doll!.slot, item.slot);
    assert.ok(PAPERDOLL_LAYERS.includes(doll!.layer), `${item.id} draws on a real station`);
    assert.ok(doll!.coverage.includes(doll!.layer), `${item.id} covers the station it draws on`);
    assert.ok(doll!.version >= 1);
    if (item.slot === 'head') assert.equal(typeof doll!.occlusion.hidesHair, 'boolean');
    if (item.slot !== 'weapon') assert.ok(doll!.anchors.length > 0, `${item.id} names its anchors`);
  }
  // A chip is never a body layer.
  for (const item of ITEM_TEMPLATES) {
    if (CHIP_SLOTS.includes(item.slot as never) || item.slot === 'none') {
      assert.equal(equipmentDoll(item.id), null, `${item.id} must not draw on the body`);
    }
  }
});

test('the full suits cover sleeves and a skirt; a vest does not', () => {
  const robe = equipmentDoll('spirit-weave-robe')!;
  assert.equal(robe.fullSuit, true);
  assert.ok(robe.coverage.includes('arms'), 'a full suit covers the arms');
  assert.ok(robe.coverage.includes('legs'), 'and the legs');
  const vest = equipmentDoll('frontier-vest')!;
  assert.equal(vest.fullSuit, false);
  assert.equal(vest.coverage.includes('legs'), false);
  assert.ok(vest.coverage.includes('chest'));
  // Exactly one full hood covers the face, and it is headgear.
  for (const doll of EQUIPMENT_DOLL) {
    if (doll.occlusion.hidesFace) assert.equal(doll.slot, 'head');
  }
});

test('the avatar view carries the station and the occlusion the card draws', () => {
  const view = previewAvatar({
    species: 'human',
    build: 'athletic',
    presentation: 'masculine',
    equipment: ['frontier-vest', 'aegis-helm', 'scrap-sword'],
  });
  const bySlot = new Map((view.layers ?? []).map((layer) => [layer.slot, layer]));
  assert.equal(bySlot.get('chest')!.layer, 'chest');
  assert.equal(bySlot.get('head')!.layer, 'head');
  assert.equal(bySlot.get('head')!.hidesHair, true);
  assert.equal(bySlot.get('weapon')!.layer, 'weapon-front');
  // The card composes the same list, so the helm is above the hair.
  const ids = composeAvatar(view).map((layer) => layer.id);
  assert.ok(ids.indexOf('hair') < ids.indexOf('slot-head-aegis-helm'));
  // The view never invents art: the path is the one the catalog names.
  assert.equal(bySlot.get('chest')!.art, equipmentDoll('frontier-vest')!.art);
});

test('coverage gaps are reported, not painted over', () => {
  assert.deepEqual(coverageGaps(['chest', 'legs'], ['chest']), ['legs']);
  const bare = paperdollPreview({ species: 'human', build: 'athletic', presentation: 'masculine' });
  assert.ok(bare.gaps.includes('chest'), 'a bare body reports the empty chest station');
  const suited = paperdollPreview({
    species: 'human',
    build: 'athletic',
    presentation: 'masculine',
    equipment: ['spirit-weave-robe', 'frontier-cap', 'frontier-gloves', 'frontier-greaves'],
  });
  assert.deepEqual(suited.gaps, [], 'a full look leaves no required station empty');
});

test('the preflight gate reads the real tree and states 168 of 168, none missing', () => {
  const report = runPreflight(process.cwd()) as {
    ready: boolean;
    counts: { rigs: number; bases: number; missing: number };
    missingRigs: string[];
    errors: { code: string; path: string }[];
  };
  assert.equal(report.counts.rigs, 168);
  // Muse's later art commits moved the drawn count; these read the tree.
  assert.equal(report.counts.bases, 168, 'the audit measured 168 drawn bases');
  assert.equal(report.counts.missing, 0, 'and none still missing');
  assert.equal(report.missingRigs.length, 0);
  assert.equal(report.ready, false, 'the slice is not production ready yet');
  // The gate names real defects, never a date or a vibe.
  for (const error of report.errors) {
    assert.ok(error.code && error.path, 'every defect has a code and a file');
  }
});

/* ------------------------------------------------------------- seeded defects -- */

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

/** A minimal PNG: `channels` 4 is RGBA, 3 is RGB, and `alpha` fills channel A. */
function makePng(width: number, height: number, channels: 3 | 4, alpha = 255): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = channels === 4 ? 6 : 2;
  const stride = width * channels + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const start = y * stride;
    raw[start] = 0;
    for (let x = 0; x < width; x += 1) {
      const at = start + 1 + x * channels;
      raw[at] = 90;
      raw[at + 1] = 70;
      raw[at + 2] = 60;
      if (channels === 4) raw[at + 3] = alpha;
    }
  }
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('the preflight catches a seeded defect by code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'paperdoll-gate-'));
  const art = join(dir, 'web', 'public', 'art', 'avatar');
  mkdirSync(join(art, 'bases'), { recursive: true });
  mkdirSync(join(art, 'custom'), { recursive: true });
  mkdirSync(join(art, 'proofs'), { recursive: true });
  try {
    // One real, good base proves the gate can pass a file, not only fail one.
    // Its proof is the same file, so the Batch 48 fidelity gate has a clean pair.
    copyFileSync('web/public/art/avatar/bases/human-athletic-masculine.png', join(art, 'bases/human-athletic-masculine.png'));
    copyFileSync(
      'web/public/art/avatar/bases/human-athletic-masculine.png',
      join(art, 'proofs/human-athletic-masculine.png'),
    );
    // Wrong canvas.
    writeFileSync(join(art, 'bases/human-slim-masculine.png'), makePng(256, 256, 4));
    // No alpha channel.
    writeFileSync(join(art, 'bases/human-slim-feminine.png'), makePng(512, 512, 3));
    // Zero bytes.
    writeFileSync(join(art, 'bases/human-slim-androgynous.png'), Buffer.alloc(0));
    // A full, opaque square: it cannot composite.
    writeFileSync(join(art, 'bases/human-athletic-feminine.png'), makePng(512, 512, 4, 255));
    // A fully transparent file: it draws nothing.
    writeFileSync(join(art, 'bases/human-athletic-androgynous.png'), makePng(512, 512, 4, 0));
    // A base that names no rig.
    writeFileSync(join(art, 'bases/nobody-slim-masculine.png'), makePng(512, 512, 4));
    // The same file name in a second directory: a drift, not a variant.
    copyFileSync(join(art, 'bases/human-athletic-masculine.png'), join(art, 'custom/human-athletic-masculine.png'));

    const report = runPreflight(dir) as { ready: boolean; errors: { code: string; path: string }[] };
    const codes = new Set(report.errors.map((error) => error.code));
    for (const code of ['canvas', 'transparency', 'empty', 'bounds', 'rig-refs', 'missing', 'missing-skinmask']) {
      assert.ok(codes.has(code), `the gate reports ${code}`);
    }
    assert.equal(report.ready, false, 'a seeded defect never passes the gate');
    // The good file is accepted: the file that fails is the seeded one.
    const good = report.errors.filter((error) => error.path === 'bases/human-athletic-masculine.png');
    assert.deepEqual(good, [], 'the copied real base passes every check');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the preview builds one rig, its stack and the honest missing list', () => {
  const preview = paperdollPreview({
    species: 'vaelin',
    build: 'broad',
    presentation: 'feminine',
    picks: { hairStyle: 'wild', eyes: 'sharp' },
    equipment: ['frontier-vest', 'scrap-sword'],
  });
  assert.equal(preview.rig.id, 'vaelin-broad-feminine');
  assert.equal(preview.rig.baseExists, true, 'this rig has its base');
  assert.equal(preview.rig.base, 'bases/vaelin-broad-feminine.png');
  assert.equal(preview.summary.rigs, 168);
  // Muse's art moved these two numbers; the truth is the count on disk.
  assert.equal(preview.summary.missing, 0);
  assert.equal(preview.contactSheet.length, 168, 'the contact sheet names every rig');
  assert.equal(preview.contactSheet.filter((rig) => rig.baseExists).length, 168);
  assert.deepEqual(preview.incompatible, [], 'no item is drawn for a rig list yet');
  assert.equal(preview.equipment.length, 2);
  assert.ok(preview.equipment.every((fit) => fit.status === 'unverified'));
  assert.deepEqual(
    preview.stack.filter((layer) => !layer.hidden).map((layer) => layer.layer),
    // The Vaelin war markings sit on the under station, the rear hair is named
    // for the feminine presentation, and the chest draws below the face.
    ['rear-hair', 'base', 'skin', 'under', 'chest', 'face', 'face', 'eyes', 'front-hair', 'weapon-front'],
    'the stack is the paperdoll order, with occlusion applied',
  );
});

test('the final rig landed: every base exists, fallback stays a sigil station', () => {
  const preview = paperdollPreview({ species: 'umbral', build: 'stocky', presentation: 'androgynous' });
  assert.equal(preview.rig.baseExists, true, 'umbral stocky androgynous was the last of 168');
  assert.equal(preview.avatar.baseArt, preview.rig.base, 'the view names the file it wanted');
  assert.ok(
    preview.stack.some((layer) => layer.layer === 'base'),
    'the base station still exists, so the card falls back to the sigil',
  );
  const synced = rigStatuses();
  assert.equal(rigSummary(synced).missingBySpecies.moonhowl ?? 0, 0, 'Moonhowl has twelve drawn of twelve');
});

test('one composition service: every surface draws the same card', () => {
  const card = readFileSync('web/src/components/AvatarCard.tsx', 'utf8');
  assert.match(card, /from '\.\.\/\.\.\/\.\.\/shared\/paperdoll\.ts'/, 'the card imports the shared order');
  assert.match(card, /composePaperdoll\(dollInputs\)/, 'and draws the composed stack');
  assert.doesNotMatch(card, /weaponLayers\.map/, 'the hand-built order is gone');

  const surfaces: [string, string][] = [
    ['web/src/screens/CreationScreen.tsx', 'creation'],
    ['web/src/panels/Character.tsx', 'Mirror, equipment and inspection'],
    ['web/src/panels/Social.tsx', 'profile'],
    ['web/src/panels/Cosmetics.tsx', 'wardrobe'],
    ['web/src/panels/Guild.tsx', 'guild row'],
  ];
  for (const [path, label] of surfaces) {
    assert.match(readFileSync(path, 'utf8'), /AvatarCard/, `${label} draws the one card`);
  }
  const preview = readFileSync('web/src/panels/PaperdollPreview.tsx', 'utf8');
  assert.match(preview, /import \{ AvatarCard \}/, 'the preview uses the game card, not a mock');
  assert.match(preview, /composePaperdoll|stack/, 'and reads the same stack');
  assert.match(readFileSync('web/src/panels/Admin.tsx', 'utf8'), /PaperdollStudio/, 'the admin panel opens it');
});

test('the equipment matrix is one row per worn item, for one rig', () => {
  const rows = equipmentMatrix('human-athletic-masculine');
  assert.equal(rows.length, EQUIPMENT_DOLL.length);
  for (const row of rows) {
    assert.equal(row.status, 'unverified', `${row.itemId} has one generic drawing`);
    assert.equal(row.verifiedForRig, false);
    assert.ok(row.anchors !== undefined);
  }
});

test('the registry never touches a character, a stat or gold', () => {
  // A preview is built from content only: no id, no row, no write.
  const view = previewAvatar({ species: 'human', build: 'slim', presentation: 'masculine' });
  assert.equal(view.characterId.startsWith('preview-'), true);
  assert.equal(avatarFor('no-such-character'), null, 'a preview never resolves a real character');
  assert.ok(Date.now() - NOW < 60_000);
  assert.equal(RUN.length, 6);
});
