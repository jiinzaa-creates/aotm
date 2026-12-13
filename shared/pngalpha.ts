/**
 * A small PNG reader and the pixel measurements the art gates need.
 *
 * Batch 48 gates art on what the file really contains, not only on its name and
 * size. That needs decoded pixels: the anatomy of a silhouette, the pixels an
 * extraction changed, a straight cut that leaked, and a hole in a skin mask.
 * This module does that work once, so the preflight script and the admin preview
 * measure the same file the same way.
 *
 * It reads 8-bit, non-interlaced PNGs — the only layout the art standard allows
 * — and returns RGBA pixels. It never writes, resizes, warps or repairs an image:
 * a compensation is exactly what the Batch 48 directive forbids.
 *
 * Nothing here imports the server or the client, so both can use it.
 */
import { deflateSync, inflateSync } from 'node:zlib';

/** A decoded image: RGBA, four bytes per pixel, row major, top-left origin. */
export interface PngImage {
  width: number;
  height: number;
  pixels: Uint8Array;
}

export interface PngHeader {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  compression: number;
  filter: number;
  interlace: number;
}

export interface DecodedPng {
  image: PngImage | null;
  header: PngHeader | null;
  /** True when the file carries an alpha channel, directly or in tRNS. */
  hasAlpha: boolean;
  hasIdat: boolean;
  ended: boolean;
  /** A stable reason when the file cannot be read. Null on success. */
  error: string | null;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Bytes per pixel for the colour layouts a PNG may use. */
export function channelsFor(colorType: number): number {
  if (colorType === 6) return 4; // RGBA
  if (colorType === 4) return 2; // grey + alpha
  if (colorType === 3) return 1; // indexed, alpha in tRNS
  if (colorType === 2) return 3; // RGB
  if (colorType === 0) return 1; // grey
  return 0;
}

/** Unfilters one row in place. Filters 0 to 4 are the whole PNG standard. */
function unfilterRow(row: Uint8Array, previous: Uint8Array, filter: number, bpp: number): boolean {
  for (let x = 0; x < row.length; x += 1) {
    const left = x >= bpp ? row[x - bpp]! : 0;
    const up = previous[x] ?? 0;
    const upLeft = x >= bpp ? (previous[x - bpp] ?? 0) : 0;
    let value = row[x]!;
    if (filter === 1) value = (value + left) & 0xff;
    else if (filter === 2) value = (value + up) & 0xff;
    else if (filter === 3) value = (value + ((left + up) >> 1)) & 0xff;
    else if (filter === 4) {
      const p = left + up - upLeft;
      const pa = Math.abs(p - left);
      const pb = Math.abs(p - up);
      const pc = Math.abs(p - upLeft);
      value = (value + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 0xff;
    } else if (filter !== 0) return false;
    row[x] = value;
  }
  return true;
}

/**
 * Reads a PNG into RGBA. A broken, truncated or interlaced file returns an
 * `error` and no image, so every caller reports the same reason.
 */
export function decodePng(buffer: Buffer): DecodedPng {
  const empty: DecodedPng = { image: null, header: null, hasAlpha: false, hasIdat: false, ended: false, error: null };
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(SIGNATURE)) {
    return { ...empty, error: 'not-a-png' };
  }
  let pos = 8;
  let header: PngHeader | null = null;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  let hasIdat = false;
  let ended = false;
  const idat: Buffer[] = [];
  while (pos + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString('ascii', pos + 4, pos + 8);
    const start = pos + 8;
    const end = start + length;
    if (end + 4 > buffer.length) return { ...empty, header, hasIdat, ended, error: 'truncated' };
    const data = buffer.subarray(start, end);
    if (type === 'IHDR') {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8]!,
        colorType: data[9]!,
        compression: data[10]!,
        filter: data[11]!,
        interlace: data[12]!,
      };
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      hasIdat = true;
      idat.push(data);
    } else if (type === 'IEND') {
      ended = true;
      break;
    }
    pos = end + 4;
  }

  const hasAlpha = !!header && (header.colorType === 6 || header.colorType === 4 || (header.colorType === 3 && !!trns));
  if (!header) return { image: null, header, hasAlpha, hasIdat, ended, error: 'no-ihdr' };
  if (!hasIdat) return { image: null, header, hasAlpha, hasIdat, ended, error: 'no-idat' };
  if (!ended) return { image: null, header, hasAlpha, hasIdat, ended, error: 'no-iend' };
  if (header.bitDepth !== 8 || header.interlace !== 0) {
    return { image: null, header, hasAlpha, hasIdat, ended, error: 'unsupported-layout' };
  }
  const channels = channelsFor(header.colorType);
  if (!channels) return { image: null, header, hasAlpha, hasIdat, ended, error: 'unsupported-layout' };
  if (header.colorType === 3 && !palette) {
    return { image: null, header, hasAlpha, hasIdat, ended, error: 'missing-palette' };
  }

  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch {
    return { image: null, header, hasAlpha, hasIdat, ended, error: 'bad-data' };
  }

  const { width, height } = header;
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) {
    return { image: null, header, hasAlpha, hasIdat, ended, error: 'truncated' };
  }
  const pixels = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(stride);
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[offset]!;
    offset += 1;
    const row = new Uint8Array(raw.subarray(offset, offset + stride));
    offset += stride;
    if (!unfilterRow(row, previous, filter, channels)) {
      return { image: null, header, hasAlpha, hasIdat, ended, error: 'bad-filter' };
    }
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const src = x * channels;
      if (header.colorType === 6) {
        pixels[at] = row[src]!;
        pixels[at + 1] = row[src + 1]!;
        pixels[at + 2] = row[src + 2]!;
        pixels[at + 3] = row[src + 3]!;
      } else if (header.colorType === 4) {
        pixels[at] = row[src]!;
        pixels[at + 1] = row[src]!;
        pixels[at + 2] = row[src]!;
        pixels[at + 3] = row[src + 1]!;
      } else if (header.colorType === 3) {
        const index = row[src]!;
        pixels[at] = palette![index * 3] ?? 0;
        pixels[at + 1] = palette![index * 3 + 1] ?? 0;
        pixels[at + 2] = palette![index * 3 + 2] ?? 0;
        pixels[at + 3] = trns && index < trns.length ? trns[index]! : 255;
      } else if (header.colorType === 2) {
        pixels[at] = row[src]!;
        pixels[at + 1] = row[src + 1]!;
        pixels[at + 2] = row[src + 2]!;
        pixels[at + 3] = 255;
      } else {
        pixels[at] = row[src]!;
        pixels[at + 1] = row[src]!;
        pixels[at + 2] = row[src]!;
        pixels[at + 3] = 255;
      }
    }
    previous = row;
  }
  return { image: { width, height, pixels }, header, hasAlpha, hasIdat, ended, error: null };
}

/** One opaque pixel, by a threshold on alpha. 8 ignores near-invisible fuzz. */
export function alphaMask(image: PngImage, threshold = 8): Uint8Array {
  const mask = new Uint8Array(image.width * image.height);
  for (let index = 0; index < mask.length; index += 1) {
    mask[index] = image.pixels[index * 4 + 3]! > threshold ? 1 : 0;
  }
  return mask;
}

export interface AlphaBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  empty: boolean;
}

/** The box around every opaque pixel. An empty mask has `empty: true`. */
export function alphaBounds(mask: Uint8Array, width: number, height: number): AlphaBounds {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (mask[y * width + x] === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0, empty: true };
  return { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1, empty: false };
}

export interface BandSpan {
  /** The widest opaque run in the band, left edge. */
  x: number;
  /** The row that run was measured on. */
  y: number;
  width: number;
}

/**
 * The widest single run of opaque pixels across a band of rows.
 *
 * A run, not a union: at the hips two legs leave a gap, and the union would call
 * the gap body. The widest run is the body's width at that station.
 */
export function bandSpan(mask: Uint8Array, width: number, height: number, top: number, bottom: number): BandSpan | null {
  const from = Math.max(0, Math.min(height - 1, Math.floor(top)));
  const to = Math.max(from, Math.min(height - 1, Math.ceil(bottom)));
  let best: BandSpan | null = null;
  for (let y = from; y <= to; y += 1) {
    let run = 0;
    let runStart = 0;
    for (let x = 0; x < width; x += 1) {
      if (mask[y * width + x] === 1) {
        if (run === 0) runStart = x;
        run += 1;
        if (!best || run > best.width) best = { x: runStart, y, width: run };
      } else {
        run = 0;
      }
    }
  }
  return best;
}

/**
 * The union of every opaque pixel across a band of rows.
 *
 * The protected-region widths use this, not a single run: at the waist the arms
 * hang apart from the torso, and the figure's width there is the whole span, the
 * same thing an artist sees. The inner gaps are not body, but the width is.
 */
export function bandExtent(mask: Uint8Array, width: number, height: number, top: number, bottom: number): BandSpan | null {
  const from = Math.max(0, Math.min(height - 1, Math.floor(top)));
  const to = Math.max(from, Math.min(height - 1, Math.ceil(bottom)));
  let minX = width;
  let maxX = -1;
  let widestY = from;
  for (let y = from; y <= to; y += 1) {
    let rowMin = width;
    let rowMax = -1;
    for (let x = 0; x < width; x += 1) {
      if (mask[y * width + x] === 0) continue;
      if (x < rowMin) rowMin = x;
      if (x > rowMax) rowMax = x;
    }
    if (rowMax >= 0 && rowMax - rowMin > maxX - minX) {
      minX = rowMin;
      maxX = rowMax;
      widestY = y;
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: widestY, width: maxX - minX + 1 };
}

export interface DiffRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ImageDiff {
  changed: number;
  /** The box around every changed pixel. Null when nothing changed. */
  bbox: DiffRect | null;
  /** The first eight changed pixels, scan order, for a failure report. */
  samples: { x: number; y: number }[];
  /** True when the two images are not the same size. */
  sizeMismatch: boolean;
}

/**
 * The pixels that differ between two images.
 *
 * Two fully transparent pixels are the same pixel, whatever RGB they carry: a
 * cut may leave colour in an invisible corner. A visible pixel differs when its
 * alpha moves by more than the tolerance or, when both are visible, any colour
 * channel does. That is the diff map the extraction check counts.
 */
export function diffImages(a: PngImage, b: PngImage, tolerance = 8): ImageDiff {
  if (a.width !== b.width || a.height !== b.height) {
    return { changed: a.width * a.height, bbox: { x: 0, y: 0, w: a.width, h: a.height }, samples: [], sizeMismatch: true };
  }
  let changed = 0;
  let minX = a.width;
  let minY = a.height;
  let maxX = -1;
  let maxY = -1;
  const samples: { x: number; y: number }[] = [];
  for (let y = 0; y < a.height; y += 1) {
    for (let x = 0; x < a.width; x += 1) {
      const at = (y * a.width + x) * 4;
      const alphaA = a.pixels[at + 3]!;
      const alphaB = b.pixels[at + 3]!;
      const visibleA = alphaA > 8;
      const visibleB = alphaB > 8;
      let differs = visibleA !== visibleB;
      if (!differs && visibleA) {
        differs = Math.abs(alphaA - alphaB) > tolerance;
        if (!differs) {
          for (let channel = 0; channel < 3; channel += 1) {
            if (Math.abs(a.pixels[at + channel]! - b.pixels[at + channel]!) > tolerance) {
              differs = true;
              break;
            }
          }
        }
      }
      if (!differs) continue;
      changed += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (samples.length < 8) samples.push({ x, y });
    }
  }
  return {
    changed,
    bbox: maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
    samples,
    sizeMismatch: false,
  };
}

export interface EdgeRun {
  kind: 'left' | 'right' | 'top' | 'bottom';
  x: number;
  y: number;
  length: number;
}

/**
 * Straight silhouette edges, the signature of a rectangular cut.
 *
 * A drawn body curves. A crop made with a rectangle leaves a perfectly straight
 * vertical or horizontal boundary, hundreds of pixels long, where the cut ran.
 * The gate reports each run and the pixel it starts on. A short straight run is
 * normal (the flat of a foot); the threshold is long enough to tell them apart.
 */
export function straightEdges(mask: Uint8Array, width: number, height: number, minRun: number): EdgeRun[] {
  const runs: EdgeRun[] = [];
  for (let x = 0; x < width; x += 1) {
    let start = -1;
    let length = 0;
    let oppositeStart = -1;
    let oppositeLength = 0;
    const end = (): void => {
      if (length >= minRun) runs.push({ kind: 'left', x, y: start, length });
      if (oppositeLength >= minRun) runs.push({ kind: 'right', x, y: oppositeStart, length: oppositeLength });
      start = -1;
      length = 0;
      oppositeStart = -1;
      oppositeLength = 0;
    };
    for (let y = 0; y < height; y += 1) {
      const onLeftEdge = mask[y * width + x] === 1 && (x === 0 || mask[y * width + x - 1] === 0);
      const onRightEdge = mask[y * width + x] === 1 && (x === width - 1 || mask[y * width + x + 1] === 0);
      if (onLeftEdge) {
        if (length === 0) start = y;
        length += 1;
      } else if (length > 0) {
        if (length >= minRun) runs.push({ kind: 'left', x, y: start, length });
        start = -1;
        length = 0;
      }
      if (onRightEdge) {
        if (oppositeLength === 0) oppositeStart = y;
        oppositeLength += 1;
      } else if (oppositeLength > 0) {
        if (oppositeLength >= minRun) runs.push({ kind: 'right', x, y: oppositeStart, length: oppositeLength });
        oppositeStart = -1;
        oppositeLength = 0;
      }
    }
    end();
  }
  for (let y = 0; y < height; y += 1) {
    let start = -1;
    let length = 0;
    let oppositeStart = -1;
    let oppositeLength = 0;
    for (let x = 0; x < width; x += 1) {
      const onTopEdge = mask[y * width + x] === 1 && (y === 0 || mask[(y - 1) * width + x] === 0);
      const onBottomEdge = mask[y * width + x] === 1 && (y === height - 1 || mask[(y + 1) * width + x] === 0);
      if (onTopEdge) {
        if (length === 0) start = x;
        length += 1;
      } else if (length > 0) {
        if (length >= minRun) runs.push({ kind: 'top', x: start, y, length });
        start = -1;
        length = 0;
      }
      if (onBottomEdge) {
        if (oppositeLength === 0) oppositeStart = x;
        oppositeLength += 1;
      } else if (oppositeLength > 0) {
        if (oppositeLength >= minRun) runs.push({ kind: 'bottom', x: oppositeStart, y, length: oppositeLength });
        oppositeStart = -1;
        oppositeLength = 0;
      }
    }
    if (length >= minRun) runs.push({ kind: 'top', x: start, y, length });
    if (oppositeLength >= minRun) runs.push({ kind: 'bottom', x: oppositeStart, y, length: oppositeLength });
  }
  return runs;
}

/** A rectangle whose two edges form a right angle: a cut, not a drawing. */
export interface RectCut {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Rectangular cuts: a long straight edge that meets another at a right angle.
 *
 * One straight edge is normal anatomy — the inner line of a leg, the flat of a
 * foot. A cut made with a rectangle leaves two long edges that meet at a corner,
 * and that corner is what this finds. The box is the corner's extent, so a
 * failure report can point at the exact place the crop ran.
 */
export function rectangularCuts(mask: Uint8Array, width: number, height: number, minRun: number): RectCut[] {
  const runs = straightEdges(mask, width, height, minRun);
  const vertical = runs.filter((run) => run.kind === 'left' || run.kind === 'right');
  const horizontal = runs.filter((run) => run.kind === 'top' || run.kind === 'bottom');
  const cuts: RectCut[] = [];
  for (const v of vertical) {
    for (const h of horizontal) {
      const atTop = Math.abs(h.y - v.y) <= 1;
      const atBottom = Math.abs(h.y - (v.y + v.length - 1)) <= 1;
      const spans = h.x <= v.x + 1 && h.x + h.length >= v.x;
      if (!spans || (!atTop && !atBottom)) continue;
      const box = {
        x: Math.min(v.x, h.x),
        y: Math.min(v.y, h.y),
        w: Math.max(1, h.length),
        h: Math.max(1, v.length),
      };
      if (!cuts.some((cut) => cut.x === box.x && cut.y === box.y && cut.w === box.w && cut.h === box.h)) {
        cuts.push(box);
      }
    }
  }
  return cuts;
}

export interface HoleArea {
  pixels: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The island's pixel indexes, when the caller asked for them. */
  points?: number[];
}

/**
 * Transparent islands fully enclosed by opaque pixels.
 *
 * A skin mask is a solid silhouette; a transparent island inside it is a hole
 * the tint will not fill. The flood fill starts at the border, so the outside
 * background is never called a hole. Small islands are ignored by the caller's
 * threshold: anti-aliasing can enclose a pixel or two.
 */
export function transparentHoles(
  mask: Uint8Array,
  width: number,
  height: number,
  minPixels: number,
  collect = false,
): HoleArea[] {
  const outside = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  let head = 0;
  let tail = 0;
  const push = (index: number): void => {
    if (outside[index] === 1 || mask[index] === 1) return;
    outside[index] = 1;
    queue[tail++] = index;
  };
  for (let x = 0; x < width; x += 1) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    push(y * width);
    push(y * width + width - 1);
  }
  while (head < tail) {
    const index = queue[head++]!;
    const x = index % width;
    const y = (index - x) / width;
    if (x > 0) push(index - 1);
    if (x + 1 < width) push(index + 1);
    if (y > 0) push(index - width);
    if (y + 1 < height) push(index + width);
  }

  const seen = new Uint8Array(mask.length);
  const holes: HoleArea[] = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] === 1 || outside[start] === 1 || seen[start] === 1) continue;
    let area = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    const points: number[] | null = collect ? [] : null;
    head = 0;
    tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    while (head < tail) {
      const index = queue[head++]!;
      const x = index % width;
      const y = (index - x) / width;
      area += 1;
      if (points) points.push(index);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const visit = (next: number): void => {
        if (seen[next] === 1 || mask[next] === 1 || outside[next] === 1) return;
        seen[next] = 1;
        queue[tail++] = next;
      };
      if (x > 0) visit(index - 1);
      if (x + 1 < width) visit(index + 1);
      if (y > 0) visit(index - width);
      if (y + 1 < height) visit(index + width);
    }
    if (area >= minPixels) {
      holes.push({ pixels: area, x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, ...(points ? { points } : {}) });
    }
  }
  return holes.sort((a, b) => b.pixels - a.pixels);
}

/* --------------------------------------------------------------- writing -- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let bit = 0; bit < 8; bit += 1) c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const name = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}

/**
 * Writes an RGBA image as an 8-bit, non-interlaced PNG, the layout the art
 * standard allows and the decoder above reads.
 *
 * Batch 49 needs to write the layers it splits from a proof: an extraction tool
 * that cannot emit the pixels it measured cannot be checked. Rows use filter 0
 * and the zlib stream is deflated at level 9, so the same image gives the same
 * bytes on the same Node version. The function never resizes or warps: it writes
 * the canvas it is given, and the caller keeps the proof's coordinates.
 */
export function encodePng(image: PngImage): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(image.width, 0);
  header.writeUInt32BE(image.height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: RGBA
  header[10] = 0; // compression
  header[11] = 0; // filter
  header[12] = 0; // interlace
  const stride = image.width * 4;
  const raw = Buffer.alloc((stride + 1) * image.height);
  for (let y = 0; y < image.height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    Buffer.from(image.pixels.buffer, image.pixels.byteOffset + y * stride, stride).copy(raw, rowStart + 1);
  }
  return Buffer.concat([
    signature,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
