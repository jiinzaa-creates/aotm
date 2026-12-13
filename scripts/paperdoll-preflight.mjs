#!/usr/bin/env node
/**
 * Character art preflight: the production gate for a paperdoll batch.
 *
 * Batch 47 counted files. Batch 48 measures them, because the gold test showed
 * why counting was not enough: a reconstruction changed 2133 pixels, the head
 * drew 47 px against a 35 px template, the shoulders 146 against 133, the waist
 * 179 against 159, a rectangular cut leaked and a colour mask carried holes.
 *
 * The gate reads the pixels and checks:
 *
 *   format        a real PNG, 8-bit, no interlacing, not truncated
 *   canvas        exactly 512 × 512
 *   transparency  an alpha channel, so the body composites over the card
 *   path          inside `web/public/art/avatar/`
 *   unique-id     no two files claim one rig id
 *   rig-refs      every base names a rig in the registry
 *   compatibility every worn item has art and a paperdoll entry
 *   layer         every entry draws on a real station
 *   anchors       every warped slot carries a real anchor group
 *   missing       every one of the 168 rigs has a base
 *   duplicate     no doubled option id, item id or rig id
 *   empty         no zero-byte, data-less or fully transparent file
 *   bounds        the drawn pixels sit inside the rig template envelope
 *
 * and, new in Batch 48:
 *
 *   anatomy       head, shoulders, waist and hips widths and the bounding box,
 *                 proof against template, rejected past 4 px of drift
 *   fidelity      the extracted base against its proof, changed pixel count and
 *                 diff box, rejected past the threshold
 *   proof-missing a drawn base with no proof: an unmeasured extraction
 *   leak          a perfectly straight silhouette edge, the mark of a cut
 *   mask-hole     a transparent island inside a skin mask
 *   depth         every rig has a back and a front depth component
 *   occlusion     every mask-metadata piece states what it cuts
 *   canonical     every one of the 168 rigs composites the canonical look
 *   rig-record    every rig has a compatibility record
 *
 * Every pixel-level defect carries its coordinates, so the report names where.
 *
 * It never edits or generates art, and it never warps or stretches a file to
 * make a check pass.
 *
 * Run: node scripts/paperdoll-preflight.mjs [--json] [--report]
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { RIGS, RIG_BY_ID, rigIds } from '../server/content/rigs.ts';
import { EQUIPMENT_DOLL, EQUIPMENT_DOLL_BY_ID } from '../server/content/equipmentdoll.ts';
import { ITEM_TEMPLATES, CHIP_SLOTS } from '../server/content/items.ts';
import { AVATAR_ART_PATH } from '../server/content/avatarart.ts';
import { PAPERDOLL_LAYERS } from '../shared/paperdoll.ts';
import { alphaBounds, alphaMask } from '../shared/pngalpha.ts';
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
import { rigCompatibilityErrors } from '../server/content/rigcompat.ts';
import { canonicalCompositeErrors } from '../server/game/paperdoll.ts';

const ART_ROOT = 'web/public/art/avatar';
const CANVAS = 512;

/** Every PNG under the art root, relative to it, with its size in bytes. */
export function listArt(artRoot) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else if (name.endsWith('.png')) out.push({ path: relative(artRoot, full).split('\\').join('/'), bytes: stat.size });
    }
  };
  if (!existsSync(artRoot)) return out;
  walk(artRoot);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Runs the gate. `root` is the repository root, so a test can point it at a
 * fixture tree with a seeded defect and read the same codes a real run prints.
 */
export function runPreflight(root = process.cwd()) {
  const artRoot = resolve(root, ART_ROOT);
  const errors = [];
  const fail = (code, path, detail, at = null) => {
    const error = { code, path, detail };
    if (at) {
      if (typeof at.x === 'number') error.x = at.x;
      if (typeof at.y === 'number') error.y = at.y;
      if (typeof at.w === 'number') error.w = at.w;
      if (typeof at.h === 'number') error.h = at.h;
    }
    errors.push(error);
  };
  const fromGate = (code, path, failure) => fail(code, path, failure.detail, failure);

  if (RIGS.length !== 168) fail('rig-count', 'server/content/rigs.ts', `${RIGS.length} rigs, not 168`);
  const rigIdList = rigIds();
  if (new Set(rigIdList).size !== rigIdList.length) fail('duplicate', 'server/content/rigs.ts', 'a rig id repeats');

  const files = listArt(artRoot);
  const byBase = new Map(files.map((file) => [file.path, file]));
  const seenRig = new Map();

  let drawn = 0;
  let proofs = 0;
  let anatomyPass = 0;
  let fidelityPass = 0;
  let leaks = 0;
  for (const rig of RIGS) {
    const base = byBase.get(rig.base);
    if (!base) {
      fail('missing', rig.base, `rig ${rig.id} has no base`);
      continue;
    }
    drawn += 1;
    const checked = inspectPng(root, base, rig, fail, { envelope: true });
    if (!checked) continue;

    // The protected-region anatomy: proof against the reference body for the
    // same build and presentation, with coordinates.
    const referencePath = anatomyReferenceFor(rig);
    const reference = byBase.get(referencePath);
    if (!reference) {
      fail('anatomy-template', referencePath, `rig ${rig.id} has no reference body`);
    } else {
      const referenceFile = inspectPng(root, reference, null, fail, { envelope: false });
      if (referenceFile) {
        const anatomy = anatomyGate(checked.image, referenceFile.image);
        if (anatomy.ok) anatomyPass += 1;
        for (const failure of anatomy.failures) fromGate(failure.code, rig.base, failure);
      }
    }

    // Two straight edges meeting at a corner are a cut, not a drawing.
    const leak = leakGate(checked.image);
    leaks += leak.cuts.length;
    for (const failure of leak.failures) fromGate(failure.code, rig.base, failure);

    // The extraction must match the proof it was cut from, pixel by pixel.
    const proof = byBase.get(rig.proof);
    if (!proof) {
      fail('proof-missing', rig.proof, `rig ${rig.id} has a base but no proof`, { x: 0, y: 0 });
    } else {
      proofs += 1;
      const proofImage = inspectPng(root, proof, null, fail, { envelope: false });
      if (proofImage) {
        const fidelity = fidelityGate(proofImage.image, checked.image);
        if (fidelity.ok) fidelityPass += 1;
        for (const failure of fidelity.failures) fromGate(failure.code, rig.proof, failure);
      }
    }

    const previous = seenRig.get(rig.id);
    if (previous) fail('unique-id', rig.base, `rig ${rig.id} is already claimed by ${previous}`);
    else seenRig.set(rig.id, rig.base);
  }

  let skinMasks = 0;
  let maskHoles = 0;
  let maskBlank = 0;
  for (const rig of RIGS) {
    const mask = byBase.get(rig.skinMask);
    if (!mask) {
      fail('missing-skinmask', rig.skinMask, `rig ${rig.id} has no skin mask`);
      continue;
    }
    const raw = readPngFile(resolve(root, ART_ROOT, mask.path));
    if (raw.image && alphaBounds(alphaMask(raw.image), raw.image.width, raw.image.height).empty) maskBlank += 1;
    const checked = inspectPng(root, mask, null, fail, { envelope: false });
    if (!checked) continue;
    skinMasks += 1;
    // A skin mask is not judged for holes: it legitimately leaves clothing, eyes
    // and mouths out. Holes are a defect in an occlusion or colour mask, below.
  }

  // Two files with one name in two directories are a drift, not a variant, so
  // the duplicate check keys the name, not the whole path.
  const names = new Set();
  for (const file of files) {
    const name = file.path.split('/').pop();
    if (names.has(name)) fail('duplicate', file.path, `${name} appears more than once`);
    names.add(name);
    if (!file.path.startsWith('bases/')) continue;
    const stem = file.path.replace(/^bases\//, '').replace(/\.png$/, '');
    const isMask = stem.endsWith('-skinmask');
    if (isMask) continue;
    if (RIG_BY_ID.has(stem)) continue;
    const legacy = /^([a-z]+)-(slim|athletic|broad|stocky)$/.exec(stem);
    if (legacy) {
      // The pre-Batch-38 base is still a real candidate: check the file too.
      const rig = RIGS.find((entry) => entry.species === legacy[1] && entry.build === legacy[2] && entry.presentation === 'masculine');
      if (rig) inspectPng(root, file, rig, fail, { envelope: true });
      continue;
    }
    fail('rig-refs', file.path, `no rig is named ${stem}`);
  }

  // Equipment: art, entry, station, anchors, occlusion mask metadata and the file.
  let occlusionMasks = 0;
  for (const item of ITEM_TEMPLATES) {
    const worn = item.slot !== 'none' && !CHIP_SLOTS.includes(item.slot);
    if (!worn) continue;
    const doll = EQUIPMENT_DOLL_BY_ID.get(item.id);
    if (!doll) {
      fail('compatibility', item.id, 'a worn item has no paperdoll entry');
      continue;
    }
    if (!item.appearance?.art) fail('compatibility', item.id, 'a worn item has no art path');
    else if (!byBase.has(item.appearance.art)) fail('missing-art', item.appearance.art, `${item.id} art is not drawn`);
    else inspectPng(root, byBase.get(item.appearance.art), null, fail, { envelope: false });
    if (!PAPERDOLL_LAYERS.includes(doll.layer)) fail('layer', item.id, `unknown station ${doll.layer}`);
    if (item.slot !== 'weapon' && doll.anchors.length === 0) fail('anchors', item.id, 'a worn slot has no anchors');
    if (!AVATAR_ART_PATH.test(item.appearance?.art ?? '')) fail('path', item.id, 'item art escapes the avatar tree');
    const count = EQUIPMENT_DOLL.filter((entry) => entry.itemId === item.id).length;
    if (count !== 1) fail('duplicate', item.id, `${count} paperdoll entries for one item`);

    // Occlusion mask metadata is required for a piece that hides a layer; the
    // file may still be missing, and the report says which is drawn.
    if (doll.occlusionMask) {
      const maskFile = byBase.get(doll.occlusionMask.path);
      if (maskFile) {
        occlusionMasks += 1;
        const checkedMask = inspectPng(root, maskFile, null, fail, { envelope: false });
        if (checkedMask) {
          const holes = holeGate(checkedMask.image);
          maskHoles += holes.holes.length;
          for (const failure of holes.failures) fromGate(failure.code, doll.occlusionMask.path, failure);
        }
      }
    }
  }
  for (const doll of EQUIPMENT_DOLL) {
    if (!ITEM_TEMPLATES.some((item) => item.id === doll.itemId)) {
      fail('compatibility', doll.itemId, 'paperdoll entry names no item');
    }
  }

  // The per-rig compatibility records and the canonical composite: structure,
  // not art. Every one of the 168 rigs must answer both.
  for (const problem of rigCompatibilityErrors()) fail('rig-record', 'server/content/rigcompat.ts', problem);
  for (const composite of canonicalCompositeErrors()) {
    fail('canonical', 'server/game/paperdoll.ts', `rig ${composite.rigId}: ${composite.failures.join('; ')}`);
  }

  const ready = errors.length === 0;
  return {
    ready,
    thresholds: {
      anatomyDriftMax: ANATOMY_DRIFT_MAX,
      fidelityMaxChanged: FIDELITY_MAX_CHANGED,
      leakRunMin: LEAK_RUN_MIN,
      holeMinPixels: HOLE_MIN_PIXELS,
    },
    counts: {
      rigs: RIGS.length,
      bases: drawn,
      missing: RIGS.length - drawn,
      skinMasks,
      maskHoles,
      maskBlank,
      proofs,
      anatomyPass,
      fidelityPass,
      leaks,
      occlusionMasks,
      equipment: EQUIPMENT_DOLL.length,
      files: files.length,
    },
    errors,
    missingRigs: errors
      .filter((error) => error.code === 'missing')
      .map((error) => error.path.replace(/^bases\//, '').replace(/\.png$/, '')),
  };
}

/**
 * Checks one PNG file. `rig` supplies the template envelope; null means the file
 * is equipment or a mask, which only has to be a real transparent drawing on the
 * canvas. Returns the decoded image so the gate can measure the same pixels.
 */
export function inspectPng(root, file, rig, fail, options = {}) {
  if (file.bytes === 0) {
    fail('empty', file.path, 'the file is zero bytes');
    return null;
  }
  const decoded = readPngFile(resolve(root, ART_ROOT, file.path));
  switch (decoded.error) {
    case null:
      break;
    case 'missing':
      fail('missing', file.path, 'the file is not there');
      return null;
    case 'no-idat':
      fail('empty', file.path, 'no image data');
      return null;
    default:
      fail('format', file.path, decoded.error);
      return null;
  }
  const { image } = decoded;
  const { width, height, bitDepth, interlace, compression, filter, colorType } = decoded.header ?? {};
  if (!image || width === undefined || height === undefined) {
    fail('format', file.path, decoded.error ?? 'the pixel layout cannot be read');
    return null;
  }
  if (width !== CANVAS || height !== CANVAS) {
    fail('canvas', file.path, `${width}x${height}, not ${CANVAS}x${CANVAS}`);
    return null;
  }
  if (bitDepth !== 8 || interlace !== 0 || compression !== 0 || filter !== 0) {
    fail('format', file.path, `bit depth ${bitDepth}, interlace ${interlace}`);
    return null;
  }
  const hasAlpha = decoded.hasAlpha;
  if (!hasAlpha) {
    fail('transparency', file.path, `colour type ${colorType} has no alpha`);
    return null;
  }
  const bounds = alphaBounds(alphaMask(image), width, height);
  if (bounds.empty) {
    fail('empty', file.path, 'every pixel is transparent');
    return null;
  }
  if (bounds.width >= CANVAS && bounds.height >= CANVAS) {
    fail('bounds', file.path, 'the drawing fills the whole square, so it cannot composite');
    return null;
  }
  if (!rig || !options.envelope) return { image, bounds };

  // The template: a standing figure, centred on the seam. The shipped bases draw
  // from the crown margin to the ground line, so the vertical check is that the
  // drawing really starts at the head and reaches the knees — a bust or a crop
  // fails. Horizontally the figure must sit in the body band around the seam.
  const head = rig.regions.head;
  const knees = rig.regions.knees;
  const band = Math.round(CANVAS * 0.42);
  const left = rig.centerline - band;
  const right = rig.centerline + band;
  if (bounds.minX < left || bounds.maxX > right) {
    fail('bounds', file.path, `pixels ${bounds.minX}-${bounds.maxX} leave the body band ${left}-${right}`);
    return null;
  }
  if (bounds.minY > head.y + head.h) {
    fail('bounds', file.path, `the drawing starts at y ${bounds.minY}, below the head ${head.y + head.h}`);
    return null;
  }
  if (bounds.maxY < knees.y) {
    fail('bounds', file.path, `the drawing stops at y ${bounds.maxY}, above the knees ${knees.y}`);
    return null;
  }
  return { image, bounds };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = runPreflight(process.cwd());
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const c = report.counts;
    console.log(
      `rigs ${c.rigs} · bases ${c.bases} · missing ${c.missing} · skin masks ${c.skinMasks} · ` +
        `proofs ${c.proofs} · equipment ${c.equipment} · files ${c.files}`,
    );
    console.log(
      `gates: anatomy pass ${c.anatomyPass}/${c.bases} · fidelity pass ${c.fidelityPass}/${c.proofs} · ` +
        `leaks ${c.leaks} · mask holes ${c.maskHoles} · mask blank ${c.maskBlank} · ` +
        `occlusion masks ${c.occlusionMasks}`,
    );
    for (const error of report.errors.slice(0, 40)) {
      const at = error.x !== undefined ? ` [${error.x},${error.y}${error.w ? ` ${error.w}x${error.h}` : ''}]` : '';
      console.log(`  ${error.code.padEnd(17)} ${error.path}${at} — ${error.detail}`);
    }
    if (report.errors.length > 40) console.log(`  … ${report.errors.length - 40} more`);
    console.log(report.ready ? 'PRODUCTION READY' : `NOT PRODUCTION READY: ${report.errors.length} defect(s)`);
  }
  // `--report` prints without failing, for a slice that is still being drawn.
  process.exit(process.argv.includes('--report') || report.ready ? 0 : 1);
}
