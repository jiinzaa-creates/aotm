/**
 * The warp: draw a file made for one body on another body.
 *
 * The source art is cut into a grid of at least 4 × 6 cells, each cell into two
 * triangles. Every grid corner is moved by the anchors the slot covers: the
 * corner is pulled toward the target body's shape, weighted by how close it is
 * to each anchor, so a shoulder point moves the chest art near the shoulder and
 * leaves the hem alone. A weapon is not stretched at all: it is scaled about the
 * centre, because a held item follows the hand, not the seams.
 *
 * Everything here is pure and unit-tested: the anchor table comes from the
 * server, the mesh comes from this file, and only the last step touches a
 * canvas.
 */
import type { AvatarWarp, AvatarWarpBody } from '../types.ts';

export interface WarpVertex {
  x: number;
  y: number;
}

export interface WarpMesh {
  cols: number;
  rows: number;
  /** Row-major corners: (cols + 1) × (rows + 1) points, in 0..1 space. */
  points: WarpVertex[];
}

/** Six by eight cells: 48 quads, 96 triangles, 63 corners. */
export const GRID_COLS = 6;
export const GRID_ROWS = 8;

/** A tiny weight floor: an anchor is never infinitely strong at its own point. */
const WEIGHT_EPSILON = 0.0004;

/**
 * The body a drawn file came from, read from its name.
 *
 * The server names a fitted file `-<build>-<presentation>`, `-<presentation>`
 * (drawn on the athletic body) or `-<build>` (drawn on the masculine body). The
 * plain file is the one every card drew before any fit existed, drawn on the
 * athletic masculine base. A name that matches nothing is treated as plain: a
 * wrong guess must never move art it does not describe.
 */
export function sourceBodyFor(file: string, bodies: Record<string, AvatarWarpBody>): string {
  const stem = file.replace(/\.png$/, '');
  const ids = Object.keys(bodies);
  const find = (build: string, presentation: string): string | undefined =>
    ids.find((id) => bodies[id]!.build === build && bodies[id]!.presentation === presentation);
  const plain = find('athletic', 'masculine') ?? ids[0]!;

  // Every suffix a name can carry, longest first, so `-broad-feminine` is read
  // as the fitted file and not as a presentation-only `-feminine`.
  const options: { suffix: string; id: string }[] = [];
  for (const id of ids) {
    const body = bodies[id]!;
    options.push({ suffix: `-${id}`, id });
    options.push({ suffix: `-${body.presentation}`, id: find('athletic', body.presentation) ?? plain });
    options.push({ suffix: `-${body.build}`, id: find(body.build, 'masculine') ?? plain });
  }
  options.sort((a, b) => b.suffix.length - a.suffix.length);
  return options.find((option) => stem.endsWith(option.suffix))?.id ?? plain;
}

/** True when the file needs no work at all: it was drawn on this body. */
export function needsWarp(sourceId: string, targetId: string): boolean {
  return sourceId !== targetId;
}

function weightAt(point: WarpVertex, anchor: [number, number]): number {
  const dx = point.x - anchor[0];
  const dy = point.y - anchor[1];
  return 1 / (dx * dx + dy * dy + WEIGHT_EPSILON);
}

/**
 * The grid for one slot: `source` is the body the file was drawn on, `target`
 * the body wearing it.
 *
 * With the same body on both sides every displacement is exactly zero, so the
 * mesh is the identity and the card draws the file untouched. A weapon slot has
 * no anchors, so it only scales.
 */
export function warpMesh(
  source: AvatarWarpBody,
  target: AvatarWarpBody,
  slot: string,
  slots: Record<string, string[]>,
  cols = GRID_COLS,
  rows = GRID_ROWS,
): WarpMesh {
  const anchors = slots[slot] ?? [];
  const points: WarpVertex[] = [];
  const scale = source.scale > 0 ? target.scale / source.scale : 1;
  for (let row = 0; row <= rows; row += 1) {
    for (let col = 0; col <= cols; col += 1) {
      const point = { x: col / cols, y: row / rows };
      if (anchors.length === 0) {
        // A weapon: one uniform scale about the centre of the art square. A scale
        // of one is the identity, kept exact so nothing drifts by a rounding.
        points.push(
          scale === 1
            ? point
            : { x: 0.5 + (point.x - 0.5) * scale, y: 0.5 + (point.y - 0.5) * scale },
        );
        continue;
      }
      let total = 0;
      let dx = 0;
      let dy = 0;
      for (const anchor of anchors) {
        const from = source.points[anchor];
        const to = target.points[anchor];
        if (!from || !to) continue;
        const weight = weightAt(point, from);
        total += weight;
        dx += weight * (to[0] - from[0]);
        dy += weight * (to[1] - from[1]);
      }
      points.push(total > 0 ? { x: point.x + dx / total, y: point.y + dy / total } : point);
    }
  }
  return { cols, rows, points };
}

/** Two triangles per cell, as corner indices into `mesh.points`. */
export function meshTriangles(mesh: WarpMesh): [number, number, number][] {
  const triangles: [number, number, number][] = [];
  const stride = mesh.cols + 1;
  for (let row = 0; row < mesh.rows; row += 1) {
    for (let col = 0; col < mesh.cols; col += 1) {
      const topLeft = row * stride + col;
      const topRight = topLeft + 1;
      const bottomLeft = topLeft + stride;
      const bottomRight = bottomLeft + 1;
      triangles.push([topLeft, topRight, bottomLeft], [topRight, bottomRight, bottomLeft]);
    }
  }
  return triangles;
}

/** The widest point of a body, so a layout check can read a build at a glance. */
export function shoulderWidth(body: AvatarWarpBody): number {
  return body.points.shoulderR![0] - body.points.shoulderL![0];
}

/** The waist width of a body, in the same normalized units. */
export function waistWidth(body: AvatarWarpBody): number {
  return body.points.waistR![0] - body.points.waistL![0];
}

/** The warp a view carries, or null for a view built before it existed. */
export function warpOf(view: { warp?: AvatarWarp } | null | undefined): AvatarWarp | null {
  return view?.warp ?? null;
}
