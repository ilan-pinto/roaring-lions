/**
 * `&gate` (GH-1438 E2): where the sandbox stands one `compound_gate` and one `compound_gate_ns`.
 *
 * No shipped map places a gate, so the art (the leaf swing, the wreck) could be seen only in the test world. This is
 * the sandbox's own placement: a deterministic search for clear ground near the friendly anchor, handed to the sim's
 * one structure-placement entry (`Sim.addStructure`, before the first tick). Nothing here touches sim state.
 *
 * Pure: dimensions, a `free` predicate and two anchors in, tile indices out. No sim, no DOM, no URL parsing.
 *
 * The rules, each of which a test pins:
 * - a gate's footprint AND a one-tile apron around it are free, so a unit can walk up to either face;
 * - a gate sits at least `MIN_FROM_FRIENDLY` tiles from the friendly anchor, so the task force does not start inside the
 *   gate's 4-tile open radius, and `MIN_FROM_HOSTILE` from the hostile one;
 * - a gate sits at least `MIN_FROM_BODY` tiles from every body the caller lists (the task force spreads well past the
 *   anchor, and a gate opens for a side-0 body within 4 tiles), so both start shut;
 * - the two gates are at least `MIN_BETWEEN` tiles apart, clear of each other's 4-tile open radius;
 * - nothing fits means no gate (null), never a gate on blocked ground.
 */

import type { SandboxAnchors } from './sandbox-anchors';

/** The gate's own `open_radius_tiles` (data/structures.json), plus slack so a gate never opens at the start. */
export const MIN_FROM_FRIENDLY = 9;
export const MIN_FROM_HOSTILE = 8;
/** From any listed body: the gate's 4-tile open radius plus two tiles of slack. */
export const MIN_FROM_BODY = 6;
/** Between the two gates: outside the 4-tile open radius of each other with a margin. */
export const MIN_BETWEEN = 7;
/** How far from the friendly anchor the search looks. */
const MAX_FROM_FRIENDLY = 22;

export interface SandboxGates {
  /** `compound_gate`: 2 x 1, across x. Tile indices, left first. */
  ew: readonly number[];
  /** `compound_gate_ns`: 1 x 2, across y. Tile indices, top first. */
  ns: readonly number[];
}

interface Candidate {
  tiles: readonly number[];
  cx: number;
  cy: number;
}

const dist = (ax: number, ay: number, bx: number, by: number): number => Math.sqrt((ax - bx) ** 2 + (ay - by) ** 2);

export function sandboxGateTiles(
  width: number,
  height: number,
  free: (x: number, y: number) => boolean,
  anchors: SandboxAnchors,
  bodies: readonly (readonly [number, number])[] = [],
): SandboxGates | null {
  const clear = (x0: number, y0: number, w: number, h: number): boolean => {
    // The footprint plus a one-tile apron, all on the map and all free.
    for (let y = y0 - 1; y <= y0 + h; y++) {
      for (let x = x0 - 1; x <= x0 + w; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height || !free(x, y)) return false;
      }
    }
    return true;
  };
  const candidates = (w: number, h: number): Candidate[] => {
    const out: Candidate[] = [];
    for (let y = 0; y + h <= height; y++) {
      for (let x = 0; x + w <= width; x++) {
        const cx = x + w / 2;
        const cy = y + h / 2;
        const df = dist(cx, cy, anchors.friendly[0] + 0.5, anchors.friendly[1] + 0.5);
        if (df < MIN_FROM_FRIENDLY || df > MAX_FROM_FRIENDLY) continue;
        if (dist(cx, cy, anchors.hostile[0] + 0.5, anchors.hostile[1] + 0.5) < MIN_FROM_HOSTILE) continue;
        if (bodies.some((b) => dist(cx, cy, b[0] + 0.5, b[1] + 0.5) < MIN_FROM_BODY)) continue;
        if (!clear(x, y, w, h)) continue;
        const tiles: number[] = [];
        for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) tiles.push((y + dy) * width + x + dx);
        out.push({ tiles, cx, cy });
      }
    }
    // Nearest the friendly anchor first; ties by row then column, so the pick is the same on every engine.
    const d = (c: Candidate): number => dist(c.cx, c.cy, anchors.friendly[0] + 0.5, anchors.friendly[1] + 0.5);
    return out.sort((a, b) => d(a) - d(b) || a.cy - b.cy || a.cx - b.cx);
  };
  const ew = candidates(2, 1)[0];
  if (ew === undefined) return null;
  const ns = candidates(1, 2).find((c) => dist(c.cx, c.cy, ew.cx, ew.cy) >= MIN_BETWEEN);
  if (ns === undefined) return null;
  return { ew: ew.tiles, ns: ns.tiles };
}
