#!/usr/bin/env node
/**
 * Character art preflight: the production gate for a paperdoll batch.
 *
 * The Batch 47 audit found art shipping faster than it was checked: rigs were
 * missing, a file could be a whole 512 square with no transparency, an item
 * named a layer it could not draw, and no report ever said so. This script reads
 * the files themselves and reports every defect with a stable code, so a failed
 * gate names the file and the reason.
 *
 * It never edits or generates art. It checks:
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
 * A missing file is a gate failure but not a crash: the report says how many of
 * the 168 are drawn, so a half-finished slice can be measured, not guessed at.
 *
 * Run: node scripts/paperdoll-preflight.mjs [--json] [--report]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { RIGS, RIG_BY_ID, rigIds } from '../server/content/rigs.ts';
import { EQUIPMENT_DOLL, EQUIPMENT_DOLL_BY_ID } from '../server/content/equipmentdoll.ts';
import { ITEM_TEMPLATES, CHIP_SLOTS } from '../server/content/items.ts';
import { AVATAR_ART_PATH } from '../server/content/avatarart.ts';
import { PAPERDOLL_LAYERS } from '../shared/paperdoll.ts';

const ART_ROOT = 'web/public/art/avatar';
const CANVAS = 512;

/** Reads the chunks of a PNG without a dependency. */
export function readPng(buffer) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(signature)) return { error: 'not-a-png' };
  let pos = 8;
  let header = null;
  let hasTrns = false;
  let hasIdat = false;
  let ended = false;
  const idat = [];
  while (pos + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString('ascii', pos + 4, pos + 8);
    const start = pos + 8;
    const end = start + length;
    if (end + 4 > buffer.length) return { error: 'truncated', header };
    const data = buffer.subarray(start, end);
    if (type === 'IHDR') {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12],
      };
    } else if (type === 'IDAT') {
      hasIdat = true;
      idat.push(data);
    } else if (type === 'tRNS') {
      hasTrns = true;
    } else if (type === 'IEND') {
      ended = true;
      break;
    }
    pos = end + 4;
  }
  return { header, hasTrns, hasIdat, ended, idat };
}

/** Bytes per pixel for the layouts a base may use. */
function channelsFor(colorType) {
  if (colorType === 6) return 4; // RGBA
  if (colorType === 4) return 2; // grey + alpha
  if (colorType === 3) return 1; // indexed, alpha in tRNS
  if (colorType === 2) return 3; // RGB
  if (colorType === 0) return 1; // grey
  return 0;
}

/**
 * The alpha bounding box of an 8-bit non-interlaced PNG.
 *
 * Returns null when the layout cannot be read here, so the caller reports an
 * unsupported format instead of pretending the file is fine.
 */
export function alphaBounds(png) {
  const { header, idat } = png;
  if (!header || header.bitDepth !== 8 || header.interlace !== 0) return null;
  const channels = channelsFor(header.colorType);
  if (!channels) return null;
  let raw;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }
  const stride = header.width * channels;
  const bytesPerPixel = channels;
  let previous = Buffer.alloc(stride);
  let offset = 0;
  let minX = header.width;
  let minY = header.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < header.height; y += 1) {
    const filter = raw[offset];
    offset += 1;
    const row = Buffer.from(raw.subarray(offset, offset + stride));
    offset += stride;
    if (row.length < stride) return null;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= bytesPerPixel ? row[x - bytesPerPixel] : 0;
      const up = previous[x] ?? 0;
      const upLeft = x >= bytesPerPixel ? (previous[x - bytesPerPixel] ?? 0) : 0;
      let value = row[x];
      if (filter === 1) value = (value + left) & 0xff;
      else if (filter === 2) value = (value + up) & 0xff;
      else if (filter === 3) value = (value + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value = (value + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 0xff;
      } else if (filter !== 0) return null;
      row[x] = value;
    }
    for (let x = 0; x < header.width; x += 1) {
      const base = x * channels;
      // Indexed art carries its transparency in tRNS; index 0 is the key.
      const alpha =
        header.colorType === 6
          ? row[base + 3]
          : header.colorType === 4
            ? row[base + 1]
            : header.colorType === 3
              ? png.hasTrns && row[base] === 0
                ? 0
                : 255
              : 255;
      if (alpha > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    previous = row;
  }
  if (maxX < 0) return { empty: true };
  return { minX, minY, maxX, maxY, empty: false };
}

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
  const fail = (code, path, detail) => errors.push({ code, path, detail });

  if (RIGS.length !== 168) fail('rig-count', 'server/content/rigs.ts', `${RIGS.length} rigs, not 168`);
  const rigIdList = rigIds();
  if (new Set(rigIdList).size !== rigIdList.length) fail('duplicate', 'server/content/rigs.ts', 'a rig id repeats');

  const files = listArt(artRoot);
  const byBase = new Map(files.map((file) => [file.path, file]));
  const seenRig = new Map();

  let drawn = 0;
  for (const rig of RIGS) {
    const base = byBase.get(rig.base);
    if (!base) {
      fail('missing', rig.base, `rig ${rig.id} has no base`);
      continue;
    }
    drawn += 1;
    if (inspectPng(root, base, rig, fail, { envelope: true }) !== 'ok') continue;
    const previous = seenRig.get(rig.id);
    if (previous) fail('unique-id', rig.base, `rig ${rig.id} is already claimed by ${previous}`);
    else seenRig.set(rig.id, rig.base);
  }

  let skinMasks = 0;
  for (const rig of RIGS) {
    const mask = byBase.get(rig.skinMask);
    if (!mask) {
      fail('missing-skinmask', rig.skinMask, `rig ${rig.id} has no skin mask`);
      continue;
    }
    if (inspectPng(root, mask, rig, fail, { envelope: false }) === 'ok') skinMasks += 1;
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

  // Equipment: art, entry, station, anchors and the live file.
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
  }
  for (const doll of EQUIPMENT_DOLL) {
    if (!ITEM_TEMPLATES.some((item) => item.id === doll.itemId)) {
      fail('compatibility', doll.itemId, 'paperdoll entry names no item');
    }
  }

  const ready = errors.length === 0;
  return {
    ready,
    counts: {
      rigs: RIGS.length,
      bases: drawn,
      missing: RIGS.length - drawn,
      skinMasks,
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
 * is equipment, which only has to be a real transparent drawing on the canvas.
 */
export function inspectPng(root, file, rig, fail, options = {}) {
  if (file.bytes === 0) {
    fail('empty', file.path, 'the file is zero bytes');
    return null;
  }
  const buffer = readFileSync(resolve(root, ART_ROOT, file.path));
  const png = readPng(buffer);
  if (png.error) {
    fail('format', file.path, png.error);
    return null;
  }
  if (!png.header) {
    fail('format', file.path, 'no IHDR');
    return null;
  }
  if (!png.hasIdat) {
    fail('empty', file.path, 'no image data');
    return null;
  }
  if (!png.ended) {
    fail('format', file.path, 'no IEND chunk');
    return null;
  }
  const { width, height, bitDepth, colorType, interlace, compression, filter } = png.header;
  if (width !== CANVAS || height !== CANVAS) {
    fail('canvas', file.path, `${width}x${height}, not ${CANVAS}x${CANVAS}`);
    return null;
  }
  if (bitDepth !== 8 || interlace !== 0 || compression !== 0 || filter !== 0) {
    fail('format', file.path, `bit depth ${bitDepth}, interlace ${interlace}`);
    return null;
  }
  const hasAlpha = colorType === 6 || colorType === 4 || (colorType === 3 && png.hasTrns);
  if (!hasAlpha) {
    fail('transparency', file.path, `colour type ${colorType} has no alpha`);
    return null;
  }
  const bounds = alphaBounds(png);
  if (!bounds) {
    fail('format', file.path, 'the pixel layout cannot be read');
    return null;
  }
  if (bounds.empty) {
    fail('empty', file.path, 'every pixel is transparent');
    return null;
  }
  const widthPx = bounds.maxX - bounds.minX + 1;
  const heightPx = bounds.maxY - bounds.minY + 1;
  if (widthPx >= CANVAS && heightPx >= CANVAS) {
    fail('bounds', file.path, 'the drawing fills the whole square, so it cannot composite');
    return null;
  }
  if (!rig || !options.envelope) return 'ok';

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
  return 'ok';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = runPreflight(process.cwd());
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `rigs ${report.counts.rigs} · bases ${report.counts.bases} · missing ${report.counts.missing} · ` +
        `skin masks ${report.counts.skinMasks} · equipment ${report.counts.equipment} · files ${report.counts.files}`,
    );
    for (const error of report.errors.slice(0, 40)) console.log(`  ${error.code.padEnd(17)} ${error.path} — ${error.detail}`);
    if (report.errors.length > 40) console.log(`  … ${report.errors.length - 40} more`);
    console.log(report.ready ? 'PRODUCTION READY' : `NOT PRODUCTION READY: ${report.errors.length} defect(s)`);
  }
  // `--report` prints without failing, for a slice that is still being drawn.
  process.exit(process.argv.includes('--report') || report.ready ? 0 : 1);
}
