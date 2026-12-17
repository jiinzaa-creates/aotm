/**
 * The canvas half of the warp: draw one file through the mesh.
 *
 * Nothing here runs until a card is on screen. The pure grid comes from
 * `avatarwarp.ts`; this file turns it into pixels: one canvas, one triangle at a
 * time, each source triangle drawn through the affine transform that lands it on
 * the warped one. The output is a PNG data URL.
 *
 * It is cached per file, body, slot and size, so a list of forty rows still
 * paints each combination once. A file that fails to load returns null, and the
 * card walks to its next candidate or hides the layer — never a broken image.
 */
import type { AvatarWarp } from '../types.ts';
import { meshTriangles, needsWarp, sourceBodyFor, warpMesh, type WarpMesh } from './avatarwarp.ts';

/** The art square a card draws at: small enough to stay cheap, sharp at 148px. */
function pixelsFor(size: 'md' | 'lg'): number {
  return size === 'lg' ? 384 : 256;
}

const cache = new Map<string, string>();
const MAX_CACHE = 400;

function remember(key: string, value: string): string {
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
  return value;
}

export function warpCacheKey(file: string, warp: AvatarWarp, slot: string, size: string, tint: string | null): string {
  return `${file}|${warp.target}|${slot}|${size}|${tint ?? ''}|${JSON.stringify(warp.bodies)}|${JSON.stringify(warp.slots)}`;
}

/** The cached warp for this file, or null when it has not been drawn yet. */
export function cachedWarp(file: string, warp: AvatarWarp, slot: string, size: string, tint: string | null): string | null {
  return cache.get(warpCacheKey(file, warp, slot, size, tint)) ?? null;
}

interface Point {
  x: number;
  y: number;
}

/**
 * The affine transform that maps one triangle onto another, or null when the
 * source triangle has no area (which cannot happen on a grid, but a guard costs
 * one comparison and avoids a silent NaN).
 */
function affine(from: [Point, Point, Point], to: [Point, Point, Point]): [number, number, number, number, number, number] | null {
  const [s0, s1, s2] = from;
  const [d0, d1, d2] = to;
  const den = (s1.x - s0.x) * (s2.y - s0.y) - (s2.x - s0.x) * (s1.y - s0.y);
  if (Math.abs(den) < 1e-9) return null;
  const a = ((d1.x - d0.x) * (s2.y - s0.y) - (d2.x - d0.x) * (s1.y - s0.y)) / den;
  const b = ((d1.y - d0.y) * (s2.y - s0.y) - (d2.y - d0.y) * (s1.y - s0.y)) / den;
  const c = ((d2.x - d0.x) * (s1.x - s0.x) - (d1.x - d0.x) * (s2.x - s0.x)) / den;
  const d = ((d2.y - d0.y) * (s1.x - s0.x) - (d1.y - d0.y) * (s2.x - s0.x)) / den;
  return [a, b, c, d, d0.x - a * s0.x - c * s0.y, d0.y - b * s0.x - d * s0.y];
}

/** Grows a triangle by a hair, so neighbouring cells do not leave a seam. */
function expand(points: [Point, Point, Point], by: number): [Point, Point, Point] {
  const cx = (points[0].x + points[1].x + points[2].x) / 3;
  const cy = (points[0].y + points[1].y + points[2].y) / 3;
  return points.map((point) => {
    const dx = point.x - cx;
    const dy = point.y - cy;
    const length = Math.hypot(dx, dy) || 1;
    return { x: point.x + (dx / length) * by, y: point.y + (dy / length) * by };
  }) as [Point, Point, Point];
}

function paint(ctx: CanvasRenderingContext2D, image: HTMLImageElement, mesh: WarpMesh, size: number): void {
  const stride = mesh.cols + 1;
  for (const [a, b, c] of meshTriangles(mesh)) {
    const corners: [Point, Point, Point] = [mesh.points[a]!, mesh.points[b]!, mesh.points[c]!];
    const from: [Point, Point, Point] = [a, b, c].map((index) => ({
      x: (index % stride) / mesh.cols,
      y: Math.floor(index / stride) / mesh.rows,
    })) as [Point, Point, Point];
    const to: [Point, Point, Point] = corners.map((point) => ({
      x: point.x * size,
      y: point.y * size,
    })) as [Point, Point, Point];
    const matrix = affine(from, to);
    if (!matrix) continue;
    const clip = expand(to, 0.7);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(clip[0].x, clip[0].y);
    ctx.lineTo(clip[1].x, clip[1].y);
    ctx.lineTo(clip[2].x, clip[2].y);
    ctx.closePath();
    ctx.clip();
    ctx.transform(matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5]);
    // The matrix maps the normalized art square onto the canvas, so the image is
    // drawn as one unit and the transform does the scaling.
    ctx.drawImage(image, 0, 0, 1, 1);
    ctx.restore();
  }
}

function load(url: string): Promise<HTMLImageElement | null> {
  return new Promise((done) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => done(image);
    image.onerror = () => done(null);
    image.src = url;
  });
}

export type WarpOutcome =
  | { state: 'warped'; url: string }
  /** A file that loaded and was drawn for this very body: draw it untouched. */
  | { state: 'plain'; file: string }
  | { state: 'none' };

/**
 * Walks the candidate list in order and returns the first file that loads, as a
 * warped PNG. When the file was drawn on this very body the mesh is the identity,
 * so the caller draws the plain file instead of paying for a canvas.
 *
 * `tint` fills the drawn alpha through the mask: hair is one silhouette that the
 * server colours, and the warp must carry the colour with the shape.
 */
export async function renderWarped(
  candidates: string[],
  warp: AvatarWarp,
  slot: string,
  size: 'md' | 'lg',
  tint: string | null,
  artUrl: (file: string) => string,
): Promise<WarpOutcome> {
  const target = warp.bodies[warp.target];
  if (!target) return { state: 'none' };
  for (const file of candidates) {
    const cached = cachedWarp(file, warp, slot, size, tint);
    if (cached) return { state: 'warped', url: cached };
    // The file is loaded before its name is trusted: a fitted name whose art has
    // not shipped must not end the walk, and a loaded file drawn for this body
    // needs no canvas at all.
    const image = await load(artUrl(file));
    if (!image) continue;
    const sourceId = sourceBodyFor(file, warp.bodies);
    if (!needsWarp(sourceId, warp.target)) return { state: 'plain', file };
    const source = warp.bodies[sourceId] ?? target;
    const pixels = pixelsFor(size);
    const canvas = document.createElement('canvas');
    canvas.width = pixels;
    canvas.height = pixels;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { state: 'none' };
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const mesh = warpMesh(source, target, slot, warp.slots);
    paint(ctx, image, mesh, pixels);
    if (tint) {
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = tint;
      ctx.fillRect(0, 0, pixels, pixels);
      ctx.globalCompositeOperation = 'source-over';
    }
    const url = remember(warpCacheKey(file, warp, slot, size, tint), canvas.toDataURL('image/png'));
    return { state: 'warped', url };
  }
  return { state: 'none' };
}
