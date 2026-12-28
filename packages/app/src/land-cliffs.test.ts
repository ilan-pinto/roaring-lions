/**
 * GH-3187: a map's `land.cliffs: "blocks"`, held on Tel Marum with the block written into its JSON here (no shipped map
 * carries it yet).
 *
 * The rule every check here serves: what the player sees equals what the sim does. The drawn cliff keeps the blocked
 * tiles' outline, and a map without the key is today's land to the bit.
 * Oracles are literals: the numbers below are restated from the issue and the plan, never imported from the code under
 * test.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson } from '@lions/data';
import { maps } from './land-before.fixture';
import type { TerrainTones } from '@lions/render';
import { composeTerrainFrom } from '@lions/render/three';
import {
  addRibCrowns,
  buildGroundTiled,
  buildScatterTiled,
  cliffCollapsed,
  cliffContext,
  cliffFloorY,
  cliffHeightAt,
  cliffMarkY,
  cliffRib,
  cliffSeeds,
  cliffTile,
  crownEdgeMask,
  crownMask,
  crownRockWeightAt,
  liftCrowns,
  buildTerrainSurface,
  isTerrace,
  smoothWorldY,
  surfaceWorldY,
  smoothLevel,
  type CliffSeed,
  type DecorPlacement,
  type TerrainInput,
} from '@lions/render/terrain';
import { landTonesFor } from './renderer-options';

/** A measurement line, printed only when `LAND_NOTES` is set: the numbers a report quotes, kept out of an ordinary run. */
const note = (line: string): void => {
  if (process.env.LAND_NOTES !== undefined) console.log(line);
};

const MAP = 'tel_marum' as MapId;
const BG = paletteColor('shadow.1');
/** One elevation level in world units (`WORLD_PER_LEVEL`), restated: 0.7655 m at 3 m a tile. */
const LEVEL = 0.255155;
/** One metre in world units, at 3 m a tile. */
const M3 = 1 / 3;
/** The ribs of six tiles or more on tel_marum_2, read off the map: rows 24, 25, 32, 33, 39, 40 and 41 each hold one. */
const RIB_RUNS_TEL_MARUM_2 = 7;
/** The ground's triangles with the cliffs cut, before a rib was cut as one body (measured on the commit before). */
const GROUND_TRIANGLES_BEFORE_RIBS: Record<string, number> = { tel_marum: 73426, tel_marum_1: 78284, tel_marum_2: 89445, tel_marum_3: 97588 };

/** The terrain as the renderer composes it. `land`: the block written into the map's file. */
function compose(
  land?: { cliffs?: 'blocks'; plants?: 'clumps' },
  id: MapId = MAP,
  quality: 'high' | 'medium' | 'low' = 'high',
  ribs?: 'beds' | 'smooth'
): { input: TerrainInput; decor: readonly DecorPlacement[]; tones: TerrainTones } {
  const parsed = parseMap(land === undefined ? (maps[id] as MapJson) : { ...(maps[id] as MapJson), land });
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  // `ribs`: the rib picture trial, as the app's sandbox flag hands it over (`land-rib-flag.ts`).
  const tones: TerrainTones = ribs === undefined ? landTonesFor(parsed, quality) : { ...landTonesFor(parsed, quality), ribs };
  // As the renderer composes it (`ThreeRenderer.applyCrowns`): the small rock summit is lifted and drawn smooth, not terraced.
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  if (ribs === 'smooth' && tones.cliffs === true) addRibCrowns(crown, parsed.decor, parsed.elevation, parsed.width, parsed.height);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false);
  return { input: built.composed.input as TerrainInput, decor: built.composed.decorPlacements, tones };
}

/** The drawn surface of tile `t` of a built ground at `(px, pz)` seen from above: the highest up-facing triangle over the point
 *  (with `faces`, a face counts too), or null. */
function drawnOn(g: ReturnType<typeof buildGroundTiled>, t: number, px: number, pz: number, faces = false): number | null {
  const P = g.mesh.positions;
  const I = g.mesh.indices;
  const wall = g.mesh.wallAlbedo as Float32Array;
  let best: number | null = null;
  for (let k = g.indexStart[t] as number; k < (g.indexStart[t + 1] as number); k += 3) {
    const a = I[k] as number;
    const b = I[k + 1] as number;
    const c = I[k + 2] as number;
    if (!faces && (wall[a] as number) >= 0) continue;
    const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
    const bx = P[b * 3] as number, bz = P[b * 3 + 2] as number;
    const cx = P[c * 3] as number, cz = P[c * 3 + 2] as number;
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(den) < 1e-12) continue;
    const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
    const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
    const w2 = 1 - w0 - w1;
    if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
    const h = w0 * (P[a * 3 + 1] as number) + w1 * (P[b * 3 + 1] as number) + w2 * (P[c * 3 + 1] as number);
    if (best === null || h > best) best = h;
  }
  return best;
}

/**
 * A software camera over a built ground, its numbers literals: the sight lines through each cut tile (`mask`, and `only`
 * where given) that meet nothing drawn. `grace` is in pixels. The check that calls it says what it stands for.
 */
function sightHoles(
  ground: ReturnType<typeof buildGroundTiled>,
  mask: Uint8Array,
  elevation: Uint8Array,
  width: number,
  height: number,
  grace: number,
  only?: (x: number, y: number) => boolean
): { tiles: number; open: number; worst: number; where: string[] } {
  const PX = 200;
  const R = Math.SQRT1_2;
  const UP_Y = 0.8660254;
  const UP_XZ = 0.5 * Math.SQRT1_2;
  const sx = (px: number, pz: number): number => (px - pz) * R * PX;
  const sy = (px: number, py: number, pz: number): number => (py * UP_Y - (px + pz) * UP_XZ) * PX;
  const Pg = ground.mesh.positions;
  const Ig = ground.mesh.indices;
    let tiles = 0;
    let open = 0;
    let worst = 0;
    const where: string[] = [];
    for (let t = 0; t < width * height; t++) {
      if (mask[t] === 0) continue;
      const x = t % width;
      const y = Math.floor(t / width);
      if (only !== undefined && !only(x, y)) continue;
      const topY = (elevation[t] as number) * LEVEL;
      // A sight line leaves the tile going north-west and down: 1.73 along the ground for each unit it falls, 1.22 a tile axis.
      const reach = Math.ceil(topY * 1.2248) + 1;
      if (x < reach || y < reach || x + 2 >= width || y + 2 >= height) continue;
      let low = elevation[t] as number;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) low = Math.min(low, elevation[(y + dy) * width + x + dx] as number);
      const lowY = low * LEVEL;
      // The outline: the square's four corners at the two heights. Its hull on the screen is a hexagon, taken as the union of
      // the two diamonds and the four posts between them, which is what the half-plane test below walks.
      const corners: [number, number][] = [];
      for (const [cx, cz] of [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]] as [number, number][]) {
        corners.push([sx(cx, cz), sy(cx, lowY, cz)], [sx(cx, cz), sy(cx, topY, cz)]);
      }
      // Hull by gift wrapping over eight points.
      const hull: [number, number][] = [];
      let at = corners.reduce((a, b) => (b[0] < a[0] || (b[0] === a[0] && b[1] < a[1]) ? b : a));
      const first = at;
      do {
        hull.push(at);
        let next = corners[0] as [number, number];
        for (const q of corners) {
          if (next === at) { next = q; continue; }
          const cross = (next[0] - at[0]) * (q[1] - at[1]) - (next[1] - at[1]) * (q[0] - at[0]);
          if (cross < -1e-9 || (Math.abs(cross) <= 1e-9 && Math.hypot(q[0] - at[0], q[1] - at[1]) > Math.hypot(next[0] - at[0], next[1] - at[1]))) next = q;
        }
        at = next;
      } while (at !== first && hull.length < 9);
      const x0 = Math.floor(Math.min(...hull.map((p) => p[0])));
      const x1 = Math.ceil(Math.max(...hull.map((p) => p[0])));
      const y0 = Math.floor(Math.min(...hull.map((p) => p[1])));
      const y1 = Math.ceil(Math.max(...hull.map((p) => p[1])));
      const w = x1 - x0;
      const h = y1 - y0;
      const cover = new Uint8Array(w * h);
      for (let ny = y - reach; ny <= y + 2; ny++) {
        for (let nx = x - reach; nx <= x + 2; nx++) {
          const n = ny * width + nx;
          for (let k = ground.indexStart[n] as number; k < (ground.indexStart[n + 1] as number); k += 3) {
            const a = Ig[k] as number;
            const b = Ig[k + 1] as number;
            const c = Ig[k + 2] as number;
            const ax = sx(Pg[a * 3] as number, Pg[a * 3 + 2] as number) - x0;
            const ay = sy(Pg[a * 3] as number, Pg[a * 3 + 1] as number, Pg[a * 3 + 2] as number) - y0;
            const bx = sx(Pg[b * 3] as number, Pg[b * 3 + 2] as number) - x0;
            const by = sy(Pg[b * 3] as number, Pg[b * 3 + 1] as number, Pg[b * 3 + 2] as number) - y0;
            const cx = sx(Pg[c * 3] as number, Pg[c * 3 + 2] as number) - x0;
            const cy = sy(Pg[c * 3] as number, Pg[c * 3 + 1] as number, Pg[c * 3 + 2] as number) - y0;
            const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 1));
            const maxX = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx) + 1));
            const minY = Math.max(0, Math.floor(Math.min(ay, by, cy) - 1));
            const maxY = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy) + 1));
            if (minX > maxX || minY > maxY) continue;
            const area2 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
            if (Math.abs(area2) < 1e-9) continue;
            const sgn = area2 < 0 ? -1 : 1;
            const la = Math.hypot(bx - ax, by - ay);
            const lb = Math.hypot(cx - bx, cy - by);
            const lc = Math.hypot(ax - cx, ay - cy);
            for (let py = minY; py <= maxY; py++) {
              for (let px = minX; px <= maxX; px++) {
                const qx = px + 0.5;
                const qy = py + 0.5;
                // Signed distances to the three edges, in px; inside by the grace.
                if (sgn * ((bx - ax) * (qy - ay) - (by - ay) * (qx - ax)) < -grace * la) continue;
                if (sgn * ((cx - bx) * (qy - by) - (cy - by) * (qx - bx)) < -grace * lb) continue;
                if (sgn * ((ax - cx) * (qy - cy) - (ay - cy) * (qx - cx)) < -grace * lc) continue;
                cover[py * w + px] = 1;
              }
            }
          }
        }
      }
      let holes = 0;
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          if (cover[py * w + px] === 1) continue;
          const qx = px + 0.5 + x0;
          const qy = py + 0.5 + y0;
          // Inside the hull by a pixel.
          let inside = true;
          for (let i = 0; i < hull.length && inside; i++) {
            const p = hull[i] as [number, number];
            const q = hull[(i + 1) % hull.length] as [number, number];
            const d = ((q[0] - p[0]) * (qy - p[1]) - (q[1] - p[1]) * (qx - p[0])) / Math.hypot(q[0] - p[0], q[1] - p[1]);
            if (d < 1) inside = false;
          }
          if (inside) holes++;
        }
      }
      tiles++;
      open += holes;
      worst = Math.max(worst, holes);
      if (holes > 0) where.push(`${x},${y}:${holes}`);
    }
    return { tiles, open, worst, where: where.sort((p, q) => Number(q.split(':')[1]) - Number(p.split(':')[1])).slice(0, 12) };
}

const today = compose();
const cliffs = compose({ cliffs: 'blocks' });
/** Both keys, as a map that turns its whole land on draws its plants and its rock. */
const both = compose({ cliffs: 'blocks', plants: 'clumps' });
const clumps = compose({ plants: 'clumps' });

describe('GH-3187 land.cliffs on Tel Marum: the drawn cliff keeps the blocked tiles\' outline', () => {
  const { input, tones } = cliffs;
  const { width, height } = input;
  const surface = buildTerrainSurface(input);
  const ctx = cliffContext(input, surface);
  if (ctx === null) throw new Error('Tel Marum has no cliff tile with its cliffs cut');
  const before = buildGroundTiled(today.input, today.tones, BG);
  // karst.2 (#8A857A), a literal: the theme's blocked tone karst.3 lifted 0.4 of the way to its lit rock karst.1.
  const PLATEAU_TONE = [0x8a, 0x85, 0x7a];
  const after = buildGroundTiled(input, tones, BG);
  const elevation = input.elevation as Uint8Array;
  const cliffTiles: number[] = [];
  for (let t = 0; t < width * height; t++) if (ctx.mask[t] !== 0) cliffTiles.push(t);
  // Tel Marum's one rock summit drawn smooth is the 3 by 2 crown at columns 23-25, rows 20-21 (read off the map file); with
  // the ring of ground round it, columns 22-26 by rows 19-22: twenty tiles, as literals.
  const SUMMIT_RING = new Set<number>();
  for (let y = 19; y <= 22; y++) for (let x = 22; x <= 26; x++) SUMMIT_RING.add(y * 48 + x);

  it('finds the cliff tiles: every one is a blocked ridge tile with lower ground beside it', () => {
    expect(cliffTiles.length).toBeGreaterThan(150);
    for (const t of cliffTiles) {
      expect(input.blocked[t]).not.toBe(0);
      // 4 is `DECOR_RIDGE`: a building's wall is never stepped.
      expect((input.decor as Uint8Array)[t]).toBe(4);
      const x = t % width;
      const y = (t - x) / width;
      let lower = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if ((elevation[ny * width + nx] as number) <= (elevation[t] as number) - 1) lower = true;
        }
      }
      expect(lower).toBe(true);
    }
  });

  it('steps a ridge and never a building: a blocked tile that is not a `^` keeps its straight wall', () => {
    // No Tel Marum building stands on a step, so this one rule is held on a hand-built 3x3: a ridge and a building, each two
    // levels above open ground.
    const n = 9;
    const tiny: TerrainInput = {
      width: 3,
      height: 3,
      decor: Uint8Array.from([0, 0, 0, 4, 0, 0, 0, 0, 0]),
      elevation: Uint8Array.from([0, 0, 0, 2, 0, 2, 0, 0, 0]),
      blocked: Uint8Array.from([0, 0, 0, 1, 0, 1, 0, 0, 0]),
      cover: new Uint8Array(n),
      cliffs: true,
    };
    const got = cliffContext(tiny, buildTerrainSurface(tiny));
    expect(got).not.toBeNull();
    expect(Array.from((got as NonNullable<typeof got>).mask)).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 0]);
  });

  it('no key on today\'s input, so today\'s build never asks', () => {
    expect('cliffs' in today.input).toBe(false);
    expect(cliffContext(today.input, buildTerrainSurface(today.input))).toBeNull();
  });

  it('changes no tile but a ridge tile: every other tile\'s vertices are today\'s, byte for byte; a plain ridge tile moves in colour only', () => {
    let compared = 0;
    let plainRidge = 0;
    let lifted = 0;
    let mixedTiles = 0;
    for (let t = 0; t < width * height; t++) {
      if (ctx.mask[t] !== 0) continue;
      const a0 = before.vertexStart[t] as number;
      const a1 = before.vertexStart[t + 1] as number;
      const b0 = after.vertexStart[t] as number;
      const b1 = after.vertexStart[t + 1] as number;
      expect(b1 - b0).toBe(a1 - a0);
      // `4` is DECOR_RIDGE, written as a literal: the plateau behind the cut blocks takes the lifted top tone and nothing else.
      const ridge = input.decor !== null && input.decor[t] === 4;
      // A smooth summit's tiles and the ring round them are mixed-tone patches (their own block below): colour only.
      const mixed = SUMMIT_RING.has(t);
      if (mixed) mixedTiles++;
      for (const [arr, size] of [['positions', 3], ['colors', 3], ['normals', 3], ['wallAlbedo', 1], ['groundUv', 2]] as const) {
        if ((ridge || mixed) && arr === 'colors') continue;
        const A = (before.mesh[arr] as Float32Array).subarray(a0 * size, a1 * size);
        const B = (after.mesh[arr] as Float32Array).subarray(b0 * size, b1 * size);
        expect(Buffer.from(B.buffer, B.byteOffset, B.byteLength).equals(Buffer.from(A.buffer, A.byteOffset, A.byteLength))).toBe(true);
      }
      if (ridge && !mixed) {
        plainRidge++;
        // Its top vertices (wallAlbedo -1) are the plateau tone, the same one a cut block's plain top carries: karst.2,
        // brighter than today's karst.3. Its faces keep today's colours.
        const C0 = before.mesh.colors;
        const C1 = after.mesh.colors;
        const W = after.mesh.wallAlbedo as Float32Array;
        for (let v = b0; v < b1; v++) {
          const same = C1[v * 3] === C0[(a0 + v - b0) * 3] && C1[v * 3 + 1] === C0[(a0 + v - b0) * 3 + 1] && C1[v * 3 + 2] === C0[(a0 + v - b0) * 3 + 2];
          if (W[v] !== -1) {
            expect(same).toBe(true);
            continue;
          }
          expect([C1[v * 3], C1[v * 3 + 1], C1[v * 3 + 2]].map((c) => Math.round((c as number) * 255))).toEqual(PLATEAU_TONE);
          lifted++;
        }
      }
      compared++;
    }
    expect(compared).toBe(width * height - cliffTiles.length);
    expect(mixedTiles).toBe(20);
    expect(plainRidge).toBeGreaterThan(20);
    expect(lifted).toBeGreaterThan(80);
  });

  it('draws nothing outside the blocked tile and nothing above its own level (no spire)', () => {
    const P = after.mesh.positions;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = (elevation[t] as number) * LEVEL;
      for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
        expect(P[v * 3] as number).toBeGreaterThanOrEqual(x);
        expect(P[v * 3] as number).toBeLessThanOrEqual(x + 1);
        expect(P[v * 3 + 2] as number).toBeGreaterThanOrEqual(y);
        expect(P[v * 3 + 2] as number).toBeLessThanOrEqual(y + 1);
        expect(P[v * 3 + 1] as number).toBeLessThanOrEqual(top + 1e-4);
      }
    }
  });

  /** The feet of a cliff tile: its neighbours on the map at least one level below it, as `[dx, dy, level]`. */
  const feetOf = (t: number): [number, number, number][] => {
    const x = t % width;
    const y = (t - x) / width;
    const out: [number, number, number][] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const level = elevation[ny * width + nx] as number;
        if (level <= (elevation[t] as number) - 1) out.push([dx, dy, level]);
      }
    }
    return out;
  };
  /** Tiles from `(px, pz)` to the nearest foot's square. */
  const footDistance = (t: number, px: number, pz: number): number => {
    const x = t % width;
    const y = (t - x) / width;
    let best = Infinity;
    for (const [dx, dy] of feetOf(t)) {
      best = Math.min(best, Math.hypot(Math.max(x + dx - px, 0, px - x - dx - 1), Math.max(y + dy - pz, 0, pz - y - dy - 1)));
    }
    return best;
  };
  /** The drawn surface of tile `t` at `(px, pz)` seen from above: the highest up-facing triangle over the point, or null. */
  const P = after.mesh.positions;
  const I = after.mesh.indices;
  const wall = after.mesh.wallAlbedo as Float32Array;
  const drawnAt = (t: number, px: number, pz: number, faces = false): number | null => {
    let best: number | null = null;
    for (let k = after.indexStart[t] as number; k < (after.indexStart[t + 1] as number); k += 3) {
      const a = I[k] as number;
      const b = I[k + 1] as number;
      const c = I[k + 2] as number;
      if (!faces && (wall[a] as number) >= 0) continue;
      const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
      const bx = P[b * 3] as number, bz = P[b * 3 + 2] as number;
      const cx = P[c * 3] as number, cz = P[c * 3 + 2] as number;
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-12) continue;
      const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
      const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      const h = w0 * (P[a * 3 + 1] as number) + w1 * (P[b * 3 + 1] as number) + w2 * (P[c * 3 + 1] as number);
      if (best === null || h > best) best = h;
    }
    return best;
  };

  it('cuts each cliff tile into blocks that cover it exactly once', () => {
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      let area = 0;
      for (const part of cliffTile(ctx, x, y).parts) {
        let a = 0;
        for (let i = 0; i < part.xs.length; i++) {
          const j = (i + 1) % part.xs.length;
          a += (part.xs[i] as number) * (part.zs[j] as number) - (part.xs[j] as number) * (part.zs[i] as number);
        }
        // The ground's own winding: every block's outline turns the same way.
        expect(a).toBeGreaterThan(0);
        area += a / 2;
      }
      expect(area).toBeCloseTo(1, 9);
      expect(area).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('no bay runs deeper than 0.45 of a tile from the line it opens on, and a bay opens on a side, never on a corner alone', () => {
    let bays = 0;
    let tallBays = 0;
    let atCorner = 0;
    const dropsFrom = (top: number, nx: number, ny: number): boolean => nx >= 0 && ny >= 0 && nx < width && ny < height && top - (elevation[ny * width + nx] as number) >= 1;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (const part of cliffTile(ctx, x, y).parts) {
        const s = part.seed;
        if (!s.bay) continue;
        bays++;
        expect(Math.abs(s.bayDx) + Math.abs(s.bayDy)).toBe(1);
        if ((elevation[s.tile] as number) - (elevation[((s.tile - (s.tile % width)) / width + s.bayDy) * width + (s.tile % width) + s.bayDx] as number) >= 2) tallBays++;
        const ox = s.tile % width;
        const oy = (s.tile - ox) / width;
        // Its seed's place along the side: within 0.4 of an end where the tile drops round that end too, it would cut the corner.
        const f = s.bayDx !== 0 ? s.z - oy : s.x - ox;
        const top = elevation[s.tile] as number;
        const lo = s.bayDx !== 0 ? dropsFrom(top, ox, oy - 1) : dropsFrom(top, ox - 1, oy);
        const hi = s.bayDx !== 0 ? dropsFrom(top, ox, oy + 1) : dropsFrom(top, ox + 1, oy);
        if ((f < 0.4 && lo) || (f > 0.6 && hi)) atCorner++;
        // The foot it opens on is lower ground, by a level or more.
        expect(elevation[(oy + s.bayDy) * width + ox + s.bayDx] as number).toBeLessThanOrEqual((elevation[s.tile] as number) - 1);
        for (let i = 0; i < part.xs.length; i++) {
          const vx = part.xs[i] as number;
          const vz = part.zs[i] as number;
          const depth = s.bayDx > 0 ? ox + 1 - vx : s.bayDx < 0 ? vx - ox : s.bayDy > 0 ? oy + 1 - vz : vz - oy;
          expect(depth).toBeLessThanOrEqual(0.45 + 1e-9);
          expect(depth).toBeGreaterThanOrEqual(-1e-9);
        }
        // Where its floor runs on into the next tile along the face, that tile drops to the same side.
        expect(elevation[(y + s.bayDy) * width + x + s.bayDx] as number).toBeLessThanOrEqual((elevation[t] as number) - 1);
      }
    }
    // Bays are shallow (0.15 to 0.42 m) and none opens beside a corner; on a wall two levels high the face is set back in
    // runs and no narrow bay opens (the slot check below).
    note(`[bays] ${bays}, on walls two levels high ${tallBays}`);
    expect(bays).toBeGreaterThan(80);
    expect(tallBays).toBeGreaterThan(30);
    expect(atCorner).toBe(0);
  });

  it('a pit has walls: a block below the flat-topped tile to its west gets a face that closes the step', () => {
    // The camera sees faces that look east or south, and the tile to the west draws none towards a cliff tile of its own
    // level. Tel Marum has no such place (a ridge tile beside a drop is itself a cliff tile, and open ground sags towards a
    // drop with the bay beside it), so this is held on a hand-built 3x3: a ridge tile two levels up, a building of its own
    // level to its west, and a drop of two levels along the south.
    const tiny: TerrainInput = {
      width: 3,
      height: 3,
      decor: Uint8Array.from([0, 0, 0, 0, 4, 0, 0, 0, 0]),
      elevation: Uint8Array.from([2, 2, 2, 2, 2, 2, 0, 0, 0]),
      blocked: Uint8Array.from([0, 0, 0, 1, 1, 0, 0, 0, 0]),
      cover: new Uint8Array(9),
      cliffs: true,
    };
    const s = buildTerrainSurface(tiny);
    const g = buildGroundTiled(tiny, tones, BG);
    const GP = g.mesh.positions;
    const GI = g.mesh.indices;
    const GW = g.mesh.wallAlbedo as Float32Array;
    const t = 4;
    const from = g.indexStart[t] as number;
    const to = g.indexStart[t + 1] as number;
    const topAt = (px: number, pz: number): number | null => {
      let best: number | null = null;
      for (let k = from; k < to; k += 3) {
        const [a, b, c] = [GI[k] as number, GI[k + 1] as number, GI[k + 2] as number];
        if ((GW[a] as number) >= 0) continue;
        const ax = GP[a * 3] as number, az = GP[a * 3 + 2] as number;
        const bx = GP[b * 3] as number, bz = GP[b * 3 + 2] as number;
        const cx = GP[c * 3] as number, cz = GP[c * 3 + 2] as number;
        const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
        if (Math.abs(den) < 1e-12) continue;
        const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
        const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
        if (w0 < -1e-9 || w1 < -1e-9 || 1 - w0 - w1 < -1e-9) continue;
        const h = w0 * (GP[a * 3 + 1] as number) + w1 * (GP[b * 3 + 1] as number) + (1 - w0 - w1) * (GP[c * 3 + 1] as number);
        if (best === null || h > best) best = h;
      }
      return best;
    };
    let low = 0;
    let closed = 0;
    expect(isTerrace(s, 0, 1)).toBe(true);
    {
      for (let k = 0; k < 40; k++) {
        const at = (k + 0.5) / 40;
        const px = 1.002;
        const pz = 1 + at;
        // What stands across the line: the building's flat top.
        const across = 2 * LEVEL;
        const h = topAt(px, pz);
        if (h === null || h > across - 0.02) continue;
        low++;
        let found = false;
        for (let q = from; q < to && !found; q += 3) {
          const ids = [GI[q] as number, GI[q + 1] as number, GI[q + 2] as number];
          if ((GW[ids[0] as number] as number) < 1) continue;
          if (!ids.every((v) => Math.abs((GP[v * 3] as number) - 1) < 1e-6)) continue;
          const span = ids.map((v) => (GP[v * 3 + 2] as number) - 1);
          const ys = ids.map((v) => GP[v * 3 + 1] as number);
          if (Math.min(...span) <= at + 1e-6 && Math.max(...span) >= at - 1e-6 && Math.max(...ys) >= across - 0.02 && Math.min(...ys) <= h + 0.03) found = true;
        }
        if (found) closed++;
      }
    }
    expect(low).toBeGreaterThanOrEqual(3);
    expect(closed).toBe(low);
  });

  it('a blocked tile never looks open: beyond half a tile from every drop, the rock stands at least 0.23 m over the lowest ground beside it', () => {
    // 0.3 of a level is 0.23 m. A bay's floor lies at the open ground's height, so this is the rule that keeps a bay shallow.
    let seen = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const feet = feetOf(t);
      const lowest = Math.min(...feet.map((f) => f[2]));
      for (let j = 0; j < 9; j++) {
        for (let i = 0; i < 9; i++) {
          const px = x + (i + 0.5) / 9;
          const pz = y + (j + 0.5) / 9;
          if (footDistance(t, px, pz) <= 0.5) continue;
          // Something is drawn over every point: a block's top, or the leaning face of the block beside it.
          expect(drawnAt(t, px, pz, true)).not.toBeNull();
          const h = drawnAt(t, px, pz);
          if (h === null) continue;
          expect(h).toBeGreaterThanOrEqual((lowest + 0.3) * LEVEL);
          seen++;
        }
      }
    }
    expect(seen).toBeGreaterThan(2000);
  });

  it('the first face: walking in from a drop\'s tile line, rock at least half the drop high, and at least 0.4 m, is met within half a tile', () => {
    // 0.52 of a level is 0.4 m. Before it lies either nothing (the face stands on the line) or a bay's floor at the ground's
    // own height, which a low talus lifts by 0.24 of a level at most.
    let onLine = 0;
    let inBay = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = elevation[t] as number;
      for (const [dx, dy, foot] of feetOf(t)) {
        if (dx !== 0 && dy !== 0) continue;
        const need = (foot + Math.max(0.5 * (top - foot), 0.52)) * LEVEL;
        for (let k = 0; k < 9; k++) {
          const along = (k + 0.5) / 9;
          // The open ground's own height on the line; a lower ridge terrace is flat.
          const lx = dx > 0 ? x + 1 : dx < 0 ? x : x + along;
          const lz = dy > 0 ? y + 1 : dy < 0 ? y : y + along;
          const ground = (isTerrace(surface, x + dx, y + dy) ? foot : smoothLevel(surface, lx, lz)) * LEVEL;
          let met = -1;
          // The deepest point of the walk that is this foot's own and still open floor.
          let open = 0;
          for (let step = 0; step <= 25 && met < 0; step++) {
            const d = 0.004 + step * 0.02;
            const px = dx !== 0 ? (dx > 0 ? x + 1 - d : x + d) : x + along;
            const pz = dy !== 0 ? (dy > 0 ? y + 1 - d : y + d) : y + along;
            // At a corner the walk runs into the bay of the tile's other dropping side. A point nearer another foot belongs to
            // that foot's own walk.
            if (footDistance(t, px, pz) < d - 1e-9) continue;
            // Tops and leaning faces alike: both are rock.
            const h = drawnAt(t, px, pz, true);
            if (h === null) continue;
            if (h >= need - 1e-6) met = d;
            else if (h <= ground + 0.3 * LEVEL) open = d;
            else {
              // Rock below the least face may only be a bevel, a joint or a face's lean on the way up: the full height stands
              // within 0.2 of a tile in, and 0.06 to either side (a walk can run along a joint).
              let peak = h;
              for (let more = 1; more <= 10; more++) {
                const e = d + more * 0.02;
                for (const side of [-0.06, -0.03, 0, 0.03, 0.06]) {
                  const at = Math.min(0.999, Math.max(0.001, along + side));
                  const qx = dx !== 0 ? (dx > 0 ? x + 1 - e : x + e) : x + at;
                  const qz = dy !== 0 ? (dy > 0 ? y + 1 - e : y + e) : y + at;
                  peak = Math.max(peak, drawnAt(t, qx, qz, true) ?? -Infinity);
                }
              }
              expect(peak).toBeGreaterThanOrEqual(need - 1e-6);
              met = d;
            }
          }
          // Rock is met, or the floor that is this foot's own stops within 0.45 of a tile.
          expect(open).toBeLessThanOrEqual(0.45);
          if (met < 0) continue;
          if (met < 0.1) onLine++;
          else inBay++;
        }
      }
    }
    // The foot is broken, and not gone: both kinds of stretch are common.
    expect(onLine).toBeGreaterThan(400);
    // A tall wall is set back in runs; a low rock keeps its bays.
    expect(inBay).toBeGreaterThan(100);
  });

  it('no face overhangs: each stands plumb or leans back, with a unit normal of its own', () => {
    const Nn = after.mesh.normals as Float32Array;
    let faces = 0;
    let lit = 0;
    let flat = 0;
    for (const t of cliffTiles) {
      for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
        const nx = Nn[v * 3] as number;
        const ny = Nn[v * 3 + 1] as number;
        const nz = Nn[v * 3 + 2] as number;
        expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 5);
        expect(ny).toBeGreaterThanOrEqual(-1e-6);
        if ((wall[v] as number) < 0) continue;
        faces++;
        // Steep is within 45 degrees of plumb.
        if (ny >= 0.71) flat++;
        // Towards the sun (-0.406, 0.819, 0.406): the scene's own light can reach it.
        if (-0.406 * nx + 0.819 * ny + 0.406 * nz > 0.05) lit++;
      }
    }
    // A face is one plane from its top to its foot (no bed line is cut into it).
    expect(faces).toBeGreaterThan(4000);
    // A low step's face may lie flatter: fewer than one face vertex in fifty.
    expect(flat / faces).toBeLessThan(0.02);
    // Today's walls carry the UP normal; these carry their own, and between a quarter and three quarters of them face the sun.
    expect(lit / faces).toBeGreaterThan(0.25);
    expect(lit / faces).toBeLessThan(0.75);
  });

  it('no joint follows the tile grid: of the faces off a tile line, fewer than one in eight runs within 3 degrees of an axis', () => {
    // Faces at every angle would put 12 in 180, one in fifteen, that near an axis.
    let off = 0;
    let onAxis = 0;
    for (const t of cliffTiles) {
      for (let k = after.indexStart[t] as number; k < (after.indexStart[t + 1] as number); k += 3) {
        const a = I[k] as number;
        const b = I[k + 1] as number;
        if ((wall[a] as number) < 0 || (wall[b] as number) < 0) continue;
        const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
        const bx = P[b * 3] as number, bz = P[b * 3 + 2] as number;
        const len = Math.hypot(bx - ax, bz - az);
        // The pair down a face's own side, and a face too short to read.
        if (len < 0.05) continue;
        // A face that stands on a tile line, and leans back from it by 0.06 of a tile at most, is the foot itself.
        const by = (u: number, v: number): boolean => Math.abs(u - Math.round(u)) < 0.065 && Math.abs(v - Math.round(v)) < 0.065 && Math.round(u) === Math.round(v);
        if (by(ax, bx) || by(az, bz)) continue;
        off++;
        const turn = (Math.atan2(Math.abs(bz - az), Math.abs(bx - ax)) * 180) / Math.PI;
        if (turn < 3 || turn > 87) onAxis++;
      }
    }
    expect(off).toBeGreaterThan(1200);
    expect(onAxis / off).toBeLessThan(0.125);
  });

  it('blocks of clearly different sizes, and wide ones at the face: no row of upright prisms along a foot', () => {
    // A tile is 9 square metres. A block is every part that shares a seed.
    const areas = new Map<number, number>();
    const atFace = new Set<number>();
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (const part of cliffTile(ctx, x, y).parts) {
        if (part.seed.plain) continue;
        if (!part.seed.bay && part.seed.reach < 0.3) atFace.add(part.seed.key);
        let a = 0;
        for (let i = 0; i < part.xs.length; i++) {
          const j = (i + 1) % part.xs.length;
          a += (part.xs[i] as number) * (part.zs[j] as number) - (part.xs[j] as number) * (part.zs[i] as number);
        }
        areas.set(part.seed.key, (areas.get(part.seed.key) ?? 0) + (a / 2) * 9);
      }
    }
    const all = [...areas.values()].sort((a, b) => a - b);
    // A steep face is cut by its own cracks alone, so the blocks are few and large: an even cut gave 1,500 and more.
    expect(all.length).toBeGreaterThan(700);
    expect(all.length).toBeLessThan(1300);
    const big = all.filter((m2) => m2 >= 1).length / all.length;
    const small = all.filter((m2) => m2 < 0.33).length / all.length;
    expect(big).toBeGreaterThan(0.25);
    expect(big).toBeLessThan(0.45);
    expect(small).toBeGreaterThan(0.1);
    // And the largest is over 3.5 square metres, at least four and a half times the middle one.
    expect(all[all.length - 1] as number).toBeGreaterThan(3.5);
    expect(all[all.length - 1] as number).toBeGreaterThan(4.5 * (all[all.length >> 1] as number));
    // The face: of the rock blocks seeded within 0.3 of a tile of a drop, few are under a third of a square metre. A face
    // cut from many of those stood as a row of upright prisms (the first Metal sheet showed it).
    const face = [...atFace].map((k) => areas.get(k) as number);
    const faceSmall = face.filter((m2) => m2 < 0.33).length / face.length;
    const faceMid = face.sort((a, b) => a - b)[face.length >> 1] as number;
    expect(faceSmall).toBeLessThan(0.15);
    expect(faceMid).toBeGreaterThan(0.7);
    // One face block in ten is over two square metres.
    expect(face.filter((m2) => m2 >= 2).length / face.length).toBeGreaterThan(0.1);
    // About two and a half rock blocks a cliff tile at the face (180 tiles), not five.
    // In front of a set-back face the seeds are ground, not rock: with every face on its line there were 380 and more.
    expect(face.length).toBeGreaterThan(200);
    expect(face.length).toBeLessThan(400);
  });

  // ---- Layered limestone. The walls the camera sees: a tile's east and south sides.
  /** The block of tile `(x, y)` under `(px, pz)`. */
  const blockAt = (x: number, y: number, px: number, pz: number): ReturnType<typeof cliffSeeds>[number] | null => {
    for (const part of cliffTile(ctx, x, y).parts) {
      let sign = 0;
      let inside = true;
      const n = part.xs.length;
      for (let i = 0; i < n && inside; i++) {
        const j = (i + 1) % n;
        const cr = ((part.xs[j] as number) - (part.xs[i] as number)) * (pz - (part.zs[i] as number)) - ((part.zs[j] as number) - (part.zs[i] as number)) * (px - (part.xs[i] as number));
        if (Math.abs(cr) < 1e-12) continue;
        if (sign === 0) sign = Math.sign(cr);
        else if (Math.sign(cr) !== sign) inside = false;
      }
      if (inside) return part.seed;
    }
    return null;
  };
  /** A seen wall: a run of tiles along one line that each drop two levels or more to the east (`side` 0) or the south (1). */
  interface Wall {
    side: number;
    line: number;
    from: number;
    to: number;
  }
  const walls: Wall[] = [];
  for (const side of [0, 1]) {
    for (let line = 0; line < 48; line++) {
      let from = -1;
      for (let q = 0; q <= 48; q++) {
        const x = side === 0 ? line : q;
        const y = side === 0 ? q : line;
        const nx = side === 0 ? x + 1 : x;
        const ny = side === 0 ? y : y + 1;
        const tall = q < 48 && nx < width && ny < height && ctx.mask[y * width + x] !== 0 && (elevation[y * width + x] as number) - (elevation[ny * width + nx] as number) >= 2;
        if (tall && from < 0) from = q;
        if (!tall && from >= 0) {
          walls.push({ side, line, from, to: q - 1 });
          from = -1;
        }
      }
    }
  }
  const wallTile = (w: Wall, q: number): [number, number, number, number] => (w.side === 0 ? [w.line, q, 1, 0] : [q, w.line, 0, 1]);
  const collapsedAt = (w: Wall, q: number): boolean => {
    const [x, y, dx, dy] = wallTile(w, q);
    return cliffCollapsed(ctx, x, y, dx, dy, x + 0.5, y + 0.5);
  };

  it('finds the seen walls of two levels or more: the west ridge\'s face in two lengths, the plateau\'s south face in three, and two short ones', () => {
    // Literals, read off the map file: the west ridge is columns 0-5 and the plateau band crosses it on rows 12-17; the band's
    // south face is row 17, broken by the boulder gully (columns 10-11) and by the pass and its benches (columns 19-29).
    expect(walls.map((w) => `${w.side === 0 ? 'east' : 'south'} ${w.line}: ${w.from}-${w.to}`)).toEqual(['east 5: 0-11', 'east 5: 18-47', 'east 17: 10-11', 'east 21: 12-14', 'south 17: 6-9', 'south 17: 12-18', 'south 17: 30-41']);
  });

  it('a long wall has collapsed in two or three places, two or three tiles each, with steep rock between; a wall\'s ends never collapse', () => {
    const shape = (w: Wall): string => {
      let out = '';
      for (let q = w.from; q <= w.to; q++) out += collapsedAt(w, q) ? 'C' : 's';
      return out;
    };
    // Literals for the two long walls of the west ridge, counted on the map: rows 0-11 and rows 18-47.
    const [north, south] = [walls[0] as Wall, walls[1] as Wall].map(shape) as [string, string];
    expect(north.match(/C+/g)).toHaveLength(1);
    expect(south.match(/C+/g)?.length).toBeGreaterThanOrEqual(2);
    expect(south.match(/C+/g)?.length).toBeLessThanOrEqual(3);
    let ended = 0;
    for (const w of walls) {
      const s = shape(w);
      // No collapse is wider than three tiles (9 m) or, away from a wall's end, narrower than two.
      for (const r of s.match(/C+/g) ?? []) expect(r.length).toBeLessThanOrEqual(3);
      for (const r of s.slice(1, -1).match(/(?<=s)C+(?=s)/g) ?? []) expect(r.length).toBeGreaterThanOrEqual(2);
      // Steep rock stands at least four tiles (12 m) between two collapses.
      for (const r of s.match(/(?<=C)s+(?=C)/g) ?? []) if (s.length >= 10) expect(r.length).toBeGreaterThanOrEqual(2);
      // Steep rock is the larger part of every wall of ten tiles or more.
      if (s.length >= 10) expect(s.split('s').length - 1).toBeGreaterThan(0.5 * s.length);
      // A wall's end stands (the pass's low corner read as a way up): where the tile beyond its last one is open ground or lower rock, that last tile has not
      // collapsed. The map's edge is no end, and neither is an inside corner under higher rock.
      const ends: [number, number][] = [[w.from, -1], [w.to, 1]];
      for (const [q, step] of ends) {
        if (q + step < 0 || q + step > 47) continue;
        const [x, y] = wallTile(w, q);
        const [bx, by] = wallTile(w, q + step);
        if (input.blocked[by * width + bx] !== 0 && (elevation[by * width + bx] as number) >= (elevation[y * width + x] as number)) continue;
        ended++;
        expect(collapsedAt(w, q)).toBe(false);
      }
    }
    expect(ended).toBeGreaterThanOrEqual(6);
  });

  it('where a wall has collapsed the rock is low and far back; where it stands the face is tall and the top is near', () => {
    // Read off the drawn mesh, in the middle third of each tile so a neighbour's stretch does not count: the height 0.17 of
    // a tile behind the face (the first face) and 0.4 behind it, as shares of the drop.
    const first: Record<string, number[]> = { steep: [], collapsed: [] };
    const half: Record<string, number[]> = { steep: [], collapsed: [] };
    for (const w of walls) {
      for (let q = w.from; q <= w.to; q++) {
        const [x, y, dx, dy] = wallTile(w, q);
        const t = y * width + x;
        const top = elevation[t] as number;
        const foot = elevation[(y + dy) * width + x + dx] as number;
        const kind = collapsedAt(w, q) ? 'collapsed' : 'steep';
        for (let k = 0; k < 7; k++) {
          const a = 0.35 + (0.3 * (k + 0.5)) / 7;
          // Where the face stands: the first point of the walk in from the line that is rock, 0.3 of a level over the foot. In
          // front of it a set-back face has its floor.
          let face = -1;
          for (let d = 0.01; d < 0.6 && face < 0; d += 0.02) {
            const h = drawnAt(t, dx > 0 ? x + 1 - d : x + a, dy > 0 ? y + 1 - d : y + a);
            if (h !== null && h / LEVEL >= foot + 0.3) face = d;
          }
          if (face < 0) continue;
          for (const [d, into] of [[face + 0.1, first], [face + 0.4, half]] as const) {
            if (d > 0.98) continue;
            const h = drawnAt(t, dx > 0 ? x + 1 - d : x + a, dy > 0 ? y + 1 - d : y + a);
            if (h === null) continue;
            (into[kind] as number[]).push((h / LEVEL - foot) / (top - foot));
          }
        }
      }
    }
    const mean = (a: number[]): number => a.reduce((s, v) => s + v, 0) / a.length;
    const med = (a: number[]): number => [...a].sort((p, q) => p - q)[a.length >> 1] as number;
    expect((first.steep as number[]).length).toBeGreaterThan(200);
    expect((first.collapsed as number[]).length).toBeGreaterThan(80);
    // The first face: 0.74 to 0.9 of the drop where the wall stands, half the drop (the least the outline rule allows) where
    // it has collapsed.
    expect(med(first.steep as number[])).toBeGreaterThan(0.7);
    // And not on the median alone: three quarters of a standing wall's length shows two thirds of the drop or more in one
    // face (0.72 measured), so the wall's height is seen in most places.
    expect([...(first.steep as number[])].sort((p, q) => p - q)[(first.steep as number[]).length >> 2] as number).toBeGreaterThan(0.65);
    // On a wall two levels high the collapsed face is 1.16 or 1.28 levels (0.89 or 0.98 m), not one: 0.58 or 0.64.
    expect(med(first.collapsed as number[])).toBeLessThan(0.66);
    expect(med(first.collapsed as number[])).toBeGreaterThanOrEqual(0.5 - 1e-6);
    // 0.4 of a tile behind the face a standing wall is at its top over six tenths of its length (0.79 measured); a collapsed one
    // is still on its ledges over six tenths of its own (0.31 at the top).
    const atTop = (a: number[]): number => a.filter((v) => v > 0.95).length / a.length;
    expect(atTop(half.steep as number[])).toBeGreaterThan(0.6);
    note(`[standing] first face ${med(first.steep as number[]).toFixed(2)} of the drop where the wall stands (lower quarter ${([...(first.steep as number[])].sort((p, q) => p - q)[(first.steep as number[]).length >> 2] as number).toFixed(2)}), ${med(first.collapsed as number[]).toFixed(2)} where it has collapsed; at the top 0.4 behind: ${atTop(half.steep as number[]).toFixed(2)} and ${atTop(half.collapsed as number[]).toFixed(2)}; means ${mean(half.steep as number[]).toFixed(3)} and ${mean(half.collapsed as number[]).toFixed(3)}; samples ${(first.steep as number[]).length} and ${(first.collapsed as number[]).length}`);
    expect(atTop(half.collapsed as number[])).toBeLessThan(0.4);
    // 0.78 against 0.955 of the drop.
    expect(mean(half.collapsed as number[])).toBeLessThan(mean(half.steep as number[]) - 0.08);
  });

  it('no slot: on a wall two levels high every bay is a block set back, 0.75 m wide or more at its mouth, never a gap between two near blocks', () => {
    // Walk each wall the camera sees 0.02 of a tile in from its line: where the drawn top there is the foot's own ground (under
    // 0.3 of a level over it) the wall is set back. A bay between two near seeds was 0.3 to 0.6 m wide and
    // ran to the ground: the gap between two books. So a set-back is a run of blocks and never one block wide. Its back is
    // turned off the line, so a bay is a wedge that runs out to one side: 0.27 of a tile at the least, 0.62 in the middle.
    const runs: number[] = [];
    let walked = 0;
    for (const w of walls) {
      let run = 0;
      for (let i = 0; i <= (w.to - w.from + 1) * 100; i++) {
        const q = w.from + i / 100;
        const [x, y, dx, dy] = wallTile(w, Math.min(w.to, Math.floor(q)));
        const t = y * width + x;
        const foot = elevation[(y + dy) * width + x + dx] as number;
        const h = i === (w.to - w.from + 1) * 100 ? null : drawnAt(t, dx > 0 ? x + 0.98 : q + 0.005, dy > 0 ? y + 0.98 : q + 0.005);
        walked++;
        // Against the ground as it is DRAWN on the line: open ground beside a wall's end rises to the next terrace, and the floor
        // in front of a set-back face rises with it.
        const ground = isTerrace(surface, x + dx, y + dy) ? foot : smoothLevel(surface, dx > 0 ? x + 1 : q + 0.005, dy > 0 ? y + 1 : q + 0.005);
        const bay = h !== null && h / LEVEL < ground + 0.3;
        if (bay) run++;
        else if (run > 0) {
          runs.push(run / 100);
          run = 0;
        }
      }
    }
    runs.sort((p, q) => p - q);
    note(`[slots] ${runs.length} bays on the seen walls, widths ${runs[0]} to ${runs[runs.length - 1]}, median ${runs[runs.length >> 1]}; walked ${walked}`);
    // A set-back is a stretch of the wall, 2 to 5 blocks long, never a gap between two near blocks: 0.25 of a tile (0.75 m) at
    // the least and half a tile and more in the middle. Rock still stands on the line between them: a sixth of the walls'
    // length at the least.
    expect(walked).toBeGreaterThan(5000);
    expect(runs.length).toBeGreaterThanOrEqual(12);
    for (const r of runs) expect(r).toBeGreaterThanOrEqual(0.25);
    expect(runs[runs.length >> 1] as number).toBeGreaterThan(0.45);
    const share = runs.reduce((p, q) => p + q, 0) / (walked / 100);
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(0.84);
  });

  it('a tall face is cut very unevenly: some blocks under half a metre wide, some over two metres', () => {
    // Walk each wall 0.17 of a tile in from its line and note where the block underfoot changes. A tile is 3 m.
    const widths: number[] = [];
    for (const w of walls) {
      let last: number | null = null;
      let run = 0;
      for (let q = w.from; q <= w.to; q++) {
        const [x, y, dx] = wallTile(w, q);
        for (let k = 0; k < 150; k++) {
          const a = (k + 0.5) / 150;
          const b = blockAt(x, y, dx > 0 ? x + 1 - 0.17 : x + a, dx > 0 ? y + a : y + 1 - 0.17);
          const key = b === null ? null : b.key;
          if (key !== last) {
            if (last !== null) widths.push(run * 0.02);
            last = key;
            run = 0;
          }
          run++;
        }
      }
    }
    widths.sort((a, b) => a - b);
    expect(widths.length).toBeGreaterThan(150);
    // With every tile's face cut on its own, 0.3 to 0.97 of a tile, nothing came out over 2.1 m: a row of books.
    expect(widths.filter((v) => v < 0.5).length).toBeGreaterThan(38);
    expect(widths.filter((v) => v > 2).length).toBeGreaterThanOrEqual(8);
    expect(widths[widths.length - 1] as number).toBeGreaterThan(2.3);
    const mid = widths[widths.length >> 1] as number;
    expect(mid).toBeGreaterThan(0.6);
    expect(mid).toBeLessThan(1.3);
  });

  it('the ledges of a stretch lie on two or three bedding planes, level, and a standing stretch has one ledge height or two', () => {
    // The bed lines every face draws, in levels, restated: 0.46, 0.76, 1.42, 1.64, 2.16 and 2.52 of every 2.52. A wall's first
    // rock is not a plane where the outline rule sets it: half the drop over the foot, and 0.52 of a level at least.
    const PLANES = [0, 0.46, 0.76, 1.42, 1.64, 2.16, 2.52];
    const groups = new Map<string, Map<number, number>>();
    let ledges = 0;
    for (const w of walls) {
      for (let q = w.from; q <= w.to; q++) {
        const [x, y, dx] = wallTile(w, q);
        const top = elevation[y * width + x] as number;
        // The outline rule's own heights: over each foot of the tile, half the drop and 0.52 of a level at least.
        const least = feetOf(y * width + x).map(([, , foot]) => foot + Math.max(0.5 * (top - foot), 0.52));
        for (const s of cliffSeeds(ctx, x, y)) {
          if (s.bay || !s.ledge || s.notch || s.tile !== y * width + x) continue;
          const d = dx > 0 ? x + 1 - s.x : y + 1 - s.z;
          // The ledges of THIS face: nearer to it than to the tile's other sides.
          if (d > 0.6 || Math.abs(s.reach - d) > 1e-9) continue;
          ledges++;
          expect(Math.abs(s.tx) + Math.abs(s.tz)).toBe(0);
          // No ledge of a wall two levels high stands under 0.88 m (1.15 levels) over its foot, collapsed or not: a lower
          // one (0.77 m, one level) read as a step a man could take.
          if (s.drop >= 2) expect(s.level - (top - s.drop)).toBeGreaterThanOrEqual(1.15);
          const onPlane = PLANES.some((plane) => Math.abs(plane - (s.level % 2.52)) < 1e-6) || least.some((at) => Math.abs(s.level - at) < 1e-6);
          expect(onPlane).toBe(true);
          const stretch = `${w.side}:${w.line}:${Math.floor((dx > 0 ? s.z : s.x) / 4)}:${s.collapsed ? 'C' : 's'}`;
          const g = groups.get(stretch) ?? new Map<number, number>();
          groups.set(stretch, g);
          const h = Math.round(s.level * 1e4) / 1e4;
          g.set(h, (g.get(h) ?? 0) + 1);
        }
      }
    }
    let n = 0;
    let top2 = 0;
    let top3 = 0;
    let standing = 0;
    for (const [k, g] of groups) {
      const counts = [...g.values()].sort((a, b) => b - a);
      n += counts.reduce((a, b) => a + b, 0);
      top2 += (counts[0] ?? 0) + (counts[1] ?? 0);
      top3 += (counts[0] ?? 0) + (counts[1] ?? 0) + (counts[2] ?? 0);
      if (!k.endsWith(':s')) continue;
      // A standing stretch: one face height for 12 m of wall, and the second height is a neighbour stretch's or a notch's.
      standing++;
      expect(g.size).toBeLessThanOrEqual(2);
    }
    expect(ledges).toBeGreaterThan(150);
    expect(standing).toBeGreaterThanOrEqual(12);
    // Of all ledges, nearly nine in ten lie on their stretch's two commonest planes, and nearly all on its three.
    expect(top2 / n).toBeGreaterThan(0.8);
    expect(top3 / n).toBeGreaterThan(0.92);
  });

  it('the rim: a few blocks just behind a tall ledge sit a hand or two down, open to the drop', () => {
    let notches = 0;
    let rim = 0;
    const depths: number[] = [];
    const seenKeys = new Set<number>();
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (const s of cliffSeeds(ctx, x, y)) {
        if (s.tile !== t || s.bay || seenKeys.has(s.key)) continue;
        seenKeys.add(s.key);
        if (s.drop >= 2 && s.reach < 0.8 && (!s.ledge || s.notch)) rim++;
        if (!s.notch) continue;
        notches++;
        depths.push((elevation[t] as number) - s.level);
        expect(s.drop).toBeGreaterThanOrEqual(2);
        expect(s.reach).toBeLessThan(0.82);
      }
    }
    note(`[rim] ${notches} notches among ${rim} rim blocks, ${Math.min(...depths).toFixed(2)} to ${Math.max(...depths).toFixed(2)} of a level down`);
    // A few: Tel Marum has about 130 top blocks at the rim of its tall walls. One in five or so was rolled a notch, and
    // those with taller rock between them and the drop were filled (run 9: they drew as black holes in the rim).
    expect(notches).toBeGreaterThanOrEqual(8);
    expect(notches).toBeLessThan(0.3 * rim);
    // A hand or two down: 0.22 to 0.36 of a level (17 to 28 cm). A bed or two (0.15 to 0.95) took no light from near.
    for (const d of depths) {
      expect(d).toBeGreaterThanOrEqual(0.22);
      expect(d).toBeLessThanOrEqual(0.36);
    }
  });

  it('cut rock meets the plain rock behind it with no step: along that line the cut tile stands at its own level', () => {
    let sides = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = elevation[t] as number;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const nt = ny * width + nx;
        // A neighbour that is plain: blocked rock, not cut, at this tile's level or above.
        if (ctx.mask[nt] !== 0 || input.blocked[nt] === 0 || (elevation[nt] as number) < top) continue;
        sides++;
        // Along the line but for its last 0.06 at either end, where at the map's edge the tile's outer face leans in.
        for (let k = 0; k < 20; k++) {
          const a = 0.06 + (0.88 * (k + 0.5)) / 20;
          // At the map's edge the tile's outer face leans in under a bevel: 0.11 of a tile together.
          if ((dx !== 0 && ((y === 0 && a < 0.12) || (y === height - 1 && a > 0.88))) || (dy !== 0 && ((x === 0 && a < 0.12) || (x === width - 1 && a > 0.88)))) continue;
          const h = drawnAt(t, dx > 0 ? x + 0.995 : dx < 0 ? x + 0.005 : x + a, dy > 0 ? y + 0.995 : dy < 0 ? y + 0.005 : y + a, true);
          expect(h).not.toBeNull();
          expect((h as number) / LEVEL).toBeGreaterThan(top - 0.02);
        }
      }
    }
    expect(sides).toBeGreaterThan(100);
  });

  it('lights no straight top edge on a stepped tile: the ground dressing draws nothing on its tile line', () => {
    const count = (inp: TerrainInput, tn: typeof tones): number => {
      const s = buildScatterTiled(inp, tn, BG);
      let n = 0;
      for (const t of cliffTiles) {
        const x = t % width;
        const y = (t - x) / width;
        for (let v = s.vertexStart[t] as number; v < (s.vertexStart[t + 1] as number); v++) {
          const px = s.mesh.positions[v * 3] as number;
          const pz = s.mesh.positions[v * 3 + 2] as number;
          const py = s.mesh.positions[v * 3 + 1] as number;
          if ((px === x + 1 || pz === y + 1) && py > ((elevation[t] as number) - 0.5) * LEVEL) n++;
        }
      }
      return n;
    };
    expect(count(today.input, today.tones)).toBeGreaterThan(150);
    expect(count(input, tones)).toBe(0);
  });

  it('adds no more than 60,000 triangles to the ground, in the same one mesh', () => {
    const a = before.mesh.indices.length / 3;
    const b = after.mesh.indices.length / 3;
    note(`[cost] the ground is ${a} triangles today and ${b} with the cliffs cut`);
    expect(b).toBeGreaterThan(a + 10000);
    expect(b).toBeLessThanOrEqual(a + 60000);
  });
});

describe('GH-3187 land.cliffs on Tel Marum: the smooth rock summit meets the sand along a broken edge', () => {
  const { input, tones } = cliffs;
  const { width } = input;
  const surface = buildTerrainSurface(input);
  const mask = crownEdgeMask(input, surface);
  if (mask === null) throw new Error('Tel Marum has no smooth rock summit with its cliffs cut');
  // Literals, read off the map file: the crown is columns 23-25, rows 20-21; with its ring, columns 22-26 by rows 19-22.
  const isSummit = (x: number, y: number): boolean => x >= 23 && x <= 25 && y >= 20 && y <= 21;
  const ring: [number, number][] = [];
  for (let y = 19; y <= 22; y++) for (let x = 22; x <= 26; x++) ring.push([x, y]);
  const weight = (px: number, pz: number): number => crownRockWeightAt(input, surface, px, pz, false);

  it('selects the summit and the ring of ground round it, twenty tiles; today\'s build selects none', () => {
    const got: number[] = [];
    for (let t = 0; t < mask.length; t++) if (mask[t] !== 0) got.push(t);
    expect(got).toEqual(ring.map(([x, y]) => y * 48 + x));
    for (const [x, y] of ring) expect(isTerrace(surface, x, y)).toBe(false);
    expect(crownEdgeMask(today.input, buildTerrainSurface(today.input))).toBeNull();
  });

  it('the summit\'s middle is all rock, and the ring\'s outer side is all ground: the edge never runs off the patch', () => {
    expect(weight(24.5, 21)).toBe(1);
    for (let k = 0; k <= 100; k++) {
      const a = k / 100;
      expect(weight(22 + a * 5, 19)).toBe(0);
      expect(weight(22 + a * 5, 23)).toBe(0);
      expect(weight(22, 19 + a * 4)).toBe(0);
      expect(weight(27, 19 + a * 4)).toBe(0);
    }
  });

  it('sand runs into the rock and rock into the sand: the edge crosses the tile line both ways, in several places', () => {
    // Walk round the summit a quarter of a tile INSIDE its outline and a quarter OUTSIDE it, 0.05 of a tile a step. On a
    // straight edge every inside point is rock and every outside point is ground.
    const walk = (inset: number): number[] => {
      const x0 = 23 + inset;
      const x1 = 26 - inset;
      const y0 = 20 + inset;
      const y1 = 22 - inset;
      // One side after another, so a tongue is a stretch of neighbouring points.
      const out: number[] = [];
      for (let x = x0; x <= x1 + 1e-9; x += 0.05) out.push(weight(x, y0));
      for (let y = y0; y <= y1 + 1e-9; y += 0.05) out.push(weight(x1, y));
      for (let x = x1; x >= x0 - 1e-9; x -= 0.05) out.push(weight(x, y1));
      for (let y = y1; y >= y0 - 1e-9; y -= 0.05) out.push(weight(x0, y));
      return out;
    };
    const inside = walk(0.25);
    const outside = walk(-0.25);
    const runs = (w: number[], sand: boolean): number => {
      // Count stretches, not points: how many separate tongues cross the line.
      let n = 0;
      let was = false;
      for (const v of w) {
        const is = sand ? v < 0.5 : v > 0.5;
        if (is && !was) n++;
        was = is;
      }
      return n;
    };
    const sandIn = inside.filter((v) => v < 0.5).length / inside.length;
    const rockOut = outside.filter((v) => v > 0.5).length / outside.length;
    note(`[summit] a quarter inside: ${(sandIn * 100).toFixed(0)}% sand in ${runs(inside, true)} tongues; a quarter outside: ${(rockOut * 100).toFixed(0)}% rock in ${runs(outside, false)} tongues`);
    expect(runs(inside, true)).toBeGreaterThanOrEqual(3);
    expect(runs(outside, false)).toBeGreaterThanOrEqual(3);
    // Broken, not moved: most of the inside walk is still rock, most of the outside walk still ground.
    expect(sandIn).toBeGreaterThan(0.08);
    expect(sandIn).toBeLessThan(0.45);
    expect(rockOut).toBeGreaterThan(0.08);
    expect(rockOut).toBeLessThan(0.45);
    // An edge, not a fog: most points are wholly one or the other.
    const all = [...inside, ...outside];
    expect(all.filter((v) => v === 0 || v === 1).length / all.length).toBeGreaterThan(0.6);
  });

  it('draws it: each top vertex of the twenty tiles is the ground\'s tone mixed towards the rock\'s by that weight, and shared vertices agree', () => {
    const before = buildGroundTiled(today.input, today.tones, BG);
    const after = buildGroundTiled(input, tones, BG);
    // karst.2 (#8A857A), the plateau top, as unit sRGB.
    const rock = [0x8a / 255, 0x85 / 255, 0x7a / 255];
    // The ground's tone: what today draws on a ring tile, the same on all fourteen.
    const groundOf = (x: number, y: number): number[] => {
      const v = before.vertexStart[y * width + x] as number;
      return [before.mesh.colors[v * 3] as number, before.mesh.colors[v * 3 + 1] as number, before.mesh.colors[v * 3 + 2] as number];
    };
    const ground = groundOf(22, 19);
    for (const [x, y] of ring) if (!isSummit(x, y)) expect(groundOf(x, y)).toEqual(ground);
    const seen = new Map<string, number[]>();
    let partial = 0;
    let tops = 0;
    const W = after.mesh.wallAlbedo as Float32Array;
    for (const [x, y] of ring) {
      const t = y * width + x;
      for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
        if (W[v] !== -1) continue;
        tops++;
        const px = after.mesh.positions[v * 3] as number;
        const pz = after.mesh.positions[v * 3 + 2] as number;
        const w = crownRockWeightAt(input, surface, px, pz, isSummit(x, y));
        if (w > 0 && w < 1) partial++;
        const got = [after.mesh.colors[v * 3] as number, after.mesh.colors[v * 3 + 1] as number, after.mesh.colors[v * 3 + 2] as number];
        for (let c = 0; c < 3; c++) expect(got[c] as number).toBeCloseTo((ground[c] as number) + ((rock[c] as number) - (ground[c] as number)) * w, 5);
        const k = `${px}|${pz}`;
        const other = seen.get(k);
        if (other !== undefined) expect(got).toEqual(other);
        seen.set(k, got);
      }
    }
    // Twenty tiles of 5 by 5 top vertices each.
    expect(tops).toBe(20 * 25);
    expect(partial).toBeGreaterThan(20);
  });
});

describe('GH-3187 land.cliffs on Tel Marum: stones at the foot, too low to read as cover', () => {
  const key = (p: DecorPlacement): string => `${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`;
  const had = new Set(today.decor.map(key));
  const rubble = cliffs.decor.filter((p) => !had.has(key(p)));
  const { input } = cliffs;
  const { width } = input;
  const surface = buildTerrainSurface(input);
  const elevation = input.elevation as Uint8Array;
  const ctx = cliffContext(input, surface);
  if (ctx === null) throw new Error('no cliff');

  // A flat-topped ridge tile: `4` is DECOR_RIDGE, a literal, and the draw mask terraces it (the smooth summit is not one).
  const flatTop = (t: number): boolean => input.decor !== null && input.decor[t] === 4 && isTerrace(surface, t % width, Math.floor(t / width));
  const tileOf = (p: DecorPlacement): number => Math.floor(p.z) * width + Math.floor(p.x);

  it('keeps today\'s slab on no flat-topped ridge tile, and moves nothing else', () => {
    let kept = 0;
    for (const p of cliffs.decor) {
      if (p.family !== 'slab' || !had.has(key(p))) continue;
      expect(flatTop(tileOf(p))).toBe(false);
      kept++;
    }
    // The smooth summit keeps the slabs it has today.
    expect(kept).toBeGreaterThan(0);
    const now = new Set(cliffs.decor.map(key));
    let gone = 0;
    for (const p of today.decor) {
      if (now.has(key(p))) continue;
      expect(p.family).toBe('slab');
      expect(flatTop(tileOf(p))).toBe(true);
      gone++;
    }
    expect(gone).toBeGreaterThan(300);
  });

  // An added object on a cliff tile is on the plateau's rim, on the tile's own top; every other one lies on the open ground at
  // a foot.
  const onRim = (p: DecorPlacement): boolean => {
    const t = Math.floor(p.z) * width + Math.floor(p.x);
    return ctx.mask[t] !== 0 && p.y > ((elevation[t] as number) - 0.5) * LEVEL;
  };
  // The flat top behind the cut blocks: an added object on a ridge tile that is not cut.
  const onPlateau = (p: DecorPlacement): boolean => ctx.mask[tileOf(p)] === 0 && flatTop(tileOf(p));
  // Its stones.
  const plateau = rubble.filter((p) => onPlateau(p) && (p.family === 'rock' || p.family === 'slab'));
  const rim = rubble.filter((p) => !onPlateau(p) && onRim(p));
  /** The ground as drawn, to ask what an object stands on. */
  const ground = buildGroundTiled(input, cliffs.tones, BG);
  const foot = rubble.filter((p) => !onPlateau(p) && !onRim(p));

  describe('the flat top: bare rock, with a few uneven groups of stones at the foot of steps and behind the rim', () => {
    // An independent reading of "beside a cut tile", from the elevation digits alone: a ridge neighbour that itself has a
    // neighbour a level or more below it. `higher` says the cut tile stands above this one (the foot of a step).
    const cutBeside = (t: number): { any: boolean; higher: boolean } => {
      const x = t % width;
      const y = Math.floor(t / width);
      let any = false;
      let higher = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if ((dx === 0 && dy === 0) || nx < 0 || ny < 0 || nx >= width || ny >= input.height) continue;
          const n = ny * width + nx;
          if (input.decor === null || input.decor[n] !== 4) continue;
          let drops = false;
          for (let ey = -1; ey <= 1; ey++) {
            for (let ex = -1; ex <= 1; ex++) {
              const mx = nx + ex;
              const my = ny + ey;
              if (mx < 0 || my < 0 || mx >= width || my >= input.height) continue;
              if ((elevation[my * width + mx] as number) <= (elevation[n] as number) - 1) drops = true;
            }
          }
          if (!drops) continue;
          any = true;
          if ((elevation[n] as number) > (elevation[t] as number)) higher = true;
        }
      }
      return { any, higher };
    };
    const plain: number[] = [];
    for (let t = 0; t < width * input.height; t++) if (ctx.mask[t] === 0 && flatTop(t)) plain.push(t);
    const todaySlabs = today.decor.filter((p) => p.family === 'slab' && ctx.mask[tileOf(p)] === 0 && flatTop(tileOf(p)));
    const perTile = new Map<number, DecorPlacement[]>();
    for (const p of plateau) perTile.set(tileOf(p), [...(perTile.get(tileOf(p)) ?? []), p]);

    it('about a quarter as many as the one slab on six tiles in ten it replaces', () => {
      note(`[plateau] ${plateau.length} stones on ${perTile.size} of ${plain.length} plain tiles; today ${todaySlabs.length} slabs there`);
      expect(todaySlabs.length).toBeGreaterThan(200);
      expect(plateau.length).toBeGreaterThanOrEqual(todaySlabs.length * 0.18);
      expect(plateau.length).toBeLessThanOrEqual(todaySlabs.length * 0.32);
    });

    it('every stone lies on its tile\'s own top, on a tile beside a cut one; a tile with no cut tile beside it is bare', () => {
      for (const p of plateau) {
        const t = tileOf(p);
        expect(cutBeside(t).any).toBe(true);
        expect(p.y).toBeCloseTo((elevation[t] as number) * LEVEL, 5);
        expect(p.x - Math.floor(p.x)).toBeGreaterThanOrEqual(0.06 - 1e-9);
        expect(p.x - Math.floor(p.x)).toBeLessThanOrEqual(0.94 + 1e-9);
      }
      const deep = plain.filter((t) => !cutBeside(t).any);
      expect(deep.length).toBeGreaterThan(100);
      for (const t of deep) expect(perTile.has(t)).toBe(false);
    });

    it('in uneven groups with bare rock between: most tiles beside a cut one hold nothing, the foot of a step holds more, group sizes differ', () => {
      const beside = plain.filter((t) => cutBeside(t).any);
      const atFoot = beside.filter((t) => cutBeside(t).higher);
      const behindRim = beside.filter((t) => !cutBeside(t).higher);
      const share = (tiles: number[]): number => tiles.filter((t) => perTile.has(t)).length / tiles.length;
      note(`[plateau] beside ${beside.length} (foot ${atFoot.length}, rim ${behindRim.length}); held: foot ${share(atFoot).toFixed(2)}, rim ${share(behindRim).toFixed(2)}`);
      // Tel Marum has eight such tiles: the ridge's one inner step, beside the boulder gap.
      expect(atFoot.length).toBeGreaterThanOrEqual(6);
      expect(behindRim.length).toBeGreaterThan(100);
      expect(share(beside)).toBeLessThan(0.4);
      expect(share(beside)).toBeGreaterThan(0.1);
      expect(share(atFoot)).toBeGreaterThanOrEqual(0.5);
      expect(share(atFoot)).toBeGreaterThan(share(behindRim) * 1.3);
      const sizes = new Set([...perTile.values()].map((g) => g.length));
      expect(sizes.size).toBeGreaterThanOrEqual(3);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(4);
      // Gathered, not sown one a tile: a held tile's stones lie within 0.62 of a tile of each other (twice the spread).
      for (const g of perTile.values()) for (const a of g) for (const b of g) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThanOrEqual(0.62);
      // Uneven along the rim: a run of at least six bare tiles in a row lies somewhere behind it.
      let run = 0;
      let longest = 0;
      for (const t of behindRim) {
        run = perTile.has(t) ? 0 : run + 1;
        longest = Math.max(longest, run);
      }
      expect(longest).toBeGreaterThanOrEqual(6);
    });

    it('mixed sizes and both stone families: most stones small, a few large, the largest four times the smallest', () => {
      const scales = plateau.map((p) => p.scale).sort((a, b) => a - b);
      const families = new Set(plateau.map((p) => p.family));
      expect([...families].sort()).toEqual(['rock', 'slab']);
      expect(scales[0] as number).toBeLessThan(0.36);
      expect(scales[scales.length - 1] as number).toBeGreaterThan(0.95);
      expect(scales[scales.length - 1] as number).toBeLessThanOrEqual(1.15);
      // The median sits in the lower third of the range 0.3 to 1.15.
      expect(scales[Math.floor(scales.length / 2)] as number).toBeLessThan(0.3 + (1.15 - 0.3) / 3);
    });
  });

  /** The stones at the feet, by wall: for each east-looking (side 0) or south-looking (side 1) line, where along it they lie. */
  const stonesByWall = (): Map<string, number[]> => {
    const walls = new Map<string, number[]>();
    for (const p of foot) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const fromWest = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && p.x - tx <= 0.7 + 1e-9;
      const fromNorth = ty > 0 && ctx.mask[(ty - 1) * width + tx] !== 0 && p.z - ty <= 0.7 + 1e-9;
      const west = fromWest && (!fromNorth || p.x - tx <= p.z - ty);
      const k = west ? `0:${tx}` : `1:${ty}`;
      walls.set(k, [...(walls.get(k) ?? []), west ? p.z : p.x]);
    }
    for (const alongs of walls.values()) alongs.sort((a, b) => a - b);
    return walls;
  };

  it('lays each added stone at a foot: on open ground, within 0.7 of a tile of a face the camera sees', () => {
    // 148 on Tel Marum since a fan is two to four stones and a heap adds five at most (it was three to six and seven, 210
    // stones: the frame's cost, RL Old Mac, 27 Dec). Each is 0.17 to 0.33 m tall, three to five pixels at play zoom.
    expect(foot.length).toBeGreaterThan(120);
    expect(foot.length).toBeLessThanOrEqual(158);
    for (const p of foot) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const t = ty * width + tx;
      expect(ctx.mask[t]).toBe(0);
      expect(input.blocked[t]).toBe(0);
      const fromWest = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && p.x - tx <= 0.7 + 1e-9;
      const fromNorth = ty > 0 && ctx.mask[(ty - 1) * width + tx] !== 0 && p.z - ty <= 0.7 + 1e-9;
      expect(fromWest || fromNorth).toBe(true);
    }
  });

  it('fallen stone lies in heaps under the collapsed stretches: every stone is in a group, the large groups are all under a collapse, and a standing wall is mostly bare', () => {
    // A stretch is told from the drawn rock alone: walking in from the line, the first rock stands at 0.66 of the drop or less
    // (collapsed: the wall steps back in ledges above it; 0.5 of it, or 1.28 levels of a two-level drop) or at 0.7 or more
    // (standing).
    const firstRock = (side: number, line: number, along: number): number | null => {
      const tx = side === 0 ? line - 1 : Math.floor(along);
      const ty = side === 0 ? Math.floor(along) : line - 1;
      const t = ty * width + tx;
      if (tx < 0 || ty < 0 || tx >= width || ty >= input.height || ctx.mask[t] === 0) return null;
      const top = elevation[t] as number;
      const low = elevation[(side === 0 ? ty : line) * width + (side === 0 ? line : tx)] as number;
      if (top - low < 2) return null;
      // As far in as a face is ever set back (0.35 of a tile) and its block's own turn.
      for (let step = 0; step <= 55; step++) {
        const d = 0.004 + step * 0.01;
        const h = drawnOn(ground, t, side === 0 ? line - d : along, side === 0 ? along : line - d);
        if (h !== null && h >= (low + 0.4 * (top - low)) * LEVEL) return (h / LEVEL - low) / (top - low);
      }
      return null;
    };
    const walls = stonesByWall();
    // A group: stones of one wall no more than 0.35 of a tile apart along it.
    let groups = 0;
    let grouped = 0;
    let underBroken = 0;
    let judged = 0;
    const sizesBroken: number[] = [];
    const sizesSteep: number[] = [];
    for (const [k, alongs] of walls) {
      const [side, line] = k.split(':').map(Number) as [number, number];
      let start = 0;
      for (let i = 1; i <= alongs.length; i++) {
        if (i < alongs.length && (alongs[i] as number) - (alongs[i - 1] as number) <= 0.35) continue;
        groups++;
        if (i - start >= 3) grouped += i - start;
        // A group is under what most of its stones are under (a collapse's pile runs into the fan beside it, so its
        // middle alone can lie past the collapse's end).
        let votes = 0;
        let broke = 0;
        for (let k = start; k < i; k++) {
          const share = firstRock(side, line, alongs[k] as number);
          if (share === null) continue;
          votes++;
          if (share <= 0.66) broke++;
        }
        if (votes > 0) {
          judged++;
          if (broke * 2 > votes) underBroken++;
          (broke * 2 > votes ? sizesBroken : sizesSteep).push(i - start);
        }
        start = i;
      }
    }
    // The stone is gathered: a dozen groups or so, not twenty and more small ones.
    expect(groups).toBeGreaterThanOrEqual(8);
    expect(groups).toBeLessThan(30);
    expect(grouped / foot.length).toBeGreaterThan(0.9);
    note(`[heaps] ${groups} groups, ${judged} judged, ${underBroken} under a collapse; sizes under a collapse ${sizesBroken.sort((p, q) => q - p).join(' ')}; under a standing wall ${sizesSteep.sort((p, q) => q - p).join(' ')}; grouped ${(grouped / foot.length).toFixed(2)}`);
    expect(judged).toBeGreaterThanOrEqual(8);
    // A collapse's fans run into one pile, so its groups are fewer and larger; by groups, half and more.
    expect(underBroken / judged).toBeGreaterThan(0.5);
    // The heaps: under a collapse a fan is fuller toward the collapse's middle and its fans run together. Five groups of
    // fourteen stones or more, every one of them under a collapse; under a standing wall no group passes ten.
    expect(sizesBroken.filter((n) => n >= 14).length).toBeGreaterThanOrEqual(5);
    expect(Math.max(...sizesSteep)).toBeLessThanOrEqual(10);
    const sum = (a: number[]): number => a.reduce((p, q) => p + q, 0);
    expect(sum(sizesBroken) / (sum(sizesBroken) + sum(sizesSteep))).toBeGreaterThan(0.75);
    // And along every wall the camera sees: a stone within 0.3 of a tile of most places under a broken stretch, of few under a steep one.
    let steep = 0;
    let steepStone = 0;
    let broken = 0;
    let brokenStone = 0;
    for (let ty = 0; ty < input.height; ty++) {
      for (let tx = 0; tx < width; tx++) {
        if (ctx.mask[ty * width + tx] === 0) continue;
        for (const side of [0, 1]) {
          const line = side === 0 ? tx + 1 : ty + 1;
          for (let q = 0; q < 10; q++) {
            const along = (side === 0 ? ty : tx) + (q + 0.5) / 10;
            const share = firstRock(side, line, along);
            if (share === null) continue;
            const has = (walls.get(`${side}:${line}`) ?? []).some((a) => Math.abs(a - along) <= 0.3);
            if (share >= 0.7) {
              steep++;
              if (has) steepStone++;
            } else if (share <= 0.66) {
              broken++;
              if (has) brokenStone++;
            }
          }
        }
      }
    }
    note(`[heaps] standing ${steepStone}/${steep} with a stone near, collapsed ${brokenStone}/${broken}`);
    expect(steep).toBeGreaterThan(200);
    expect(broken).toBeGreaterThan(100);
    expect(steepStone / steep).toBeLessThan(0.3);
    expect(brokenStone / broken).toBeGreaterThan(0.75);
    // The pile: under a collapse some stones lie on the ones under them, lifted 0.28 m (0.093 of a world unit) at
    // most, within 0.2 of a tile (0.6 m) of the face. With its lift the tallest stands 0.61 m over the ground, against the rock.
    const tallOf: Record<string, number> = { rock: 0.55, slab: 0.28 };
    let lifted = 0;
    let liftedJudged = 0;
    let liftedBroken = 0;
    let close = 0;
    for (const p of foot) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const fromWest = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && p.x - tx <= 0.7 + 1e-9;
      const fromNorth = ty > 0 && ctx.mask[(ty - 1) * width + tx] !== 0 && p.z - ty <= 0.7 + 1e-9;
      const west = fromWest && (!fromNorth || p.x - tx <= p.z - ty);
      const out = west ? p.x - tx : p.z - ty;
      const lift = p.y - surfaceWorldY(surface, p.x, p.z);
      expect(lift).toBeGreaterThanOrEqual(-1e-9);
      expect(lift).toBeLessThanOrEqual(0.093 + 1e-9);
      expect(lift * 3 + (tallOf[p.family] as number) * p.scale).toBeLessThanOrEqual(0.62);
      if (out <= 0.2 + 1e-9) close++;
      if (lift <= 1e-6) continue;
      lifted++;
      expect(out).toBeLessThanOrEqual(0.2 + 1e-9);
      const share = firstRock(west ? 0 : 1, west ? tx : ty, west ? p.z : p.x);
      if (share === null) continue;
      liftedJudged++;
      if (share <= 0.66) liftedBroken++;
    }
    note(`[heaps] lifted ${lifted}, judged ${liftedJudged}, under a collapse ${liftedBroken}; against the rock ${(close / foot.length).toFixed(2)} of ${foot.length}`);
    expect(lifted).toBeGreaterThan(60);
    expect(liftedJudged).toBeGreaterThan(40);
    // A pile lies under its own collapse: a stone thrown past the collapse's end is not laid (134 of 138; without that rule
    // 138 of 147).
    expect(liftedBroken / liftedJudged).toBeGreaterThan(0.95);
    // More than half of all the foot's stones are against the rock now (a third were).
    expect(close / foot.length).toBeGreaterThan(0.5);
  });

  it('no stone at a foot stands above 0.35 m', () => {
    // The tallest `rock` model is 0.55 m and the thickest `slab` 0.28 m at scale 1 (measured from art/meshes/decor).
    const tall: Record<string, number> = { rock: 0.55, slab: 0.28 };
    for (const p of foot) {
      expect(['rock', 'slab']).toContain(p.family);
      expect((tall[p.family] as number) * p.scale).toBeLessThanOrEqual(0.35);
    }
  });

  it('the plateau rim: dry plants in clumps and a few gravel patches on the top itself, within 0.97 of a tile of a drop, none tall', () => {
    // Model heights at scale 1, measured from art/meshes/decor: grass 0.40 m, bush 0.90 m, rock 0.552 m.
    const tall: Record<string, number> = { grass: 0.4, bush: 0.9, rock: 0.552 };
    const cap: Record<string, number> = { grass: 0.37, bush: 0.41, rock: 0.14 };
    const count: Record<string, number> = { grass: 0, bush: 0, rock: 0 };
    for (const p of rim) {
      expect(['grass', 'bush', 'rock']).toContain(p.family);
      expect((tall[p.family] as number) * p.scale).toBeLessThanOrEqual(cap[p.family] as number);
      count[p.family] = (count[p.family] as number) + 1;
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const top = elevation[ty * width + tx] as number;
      // On the top, not on a ledge: no higher than the tile's level and at most 0.27 of a level under it.
      expect(p.y).toBeLessThanOrEqual(top * LEVEL + 1e-6);
      expect(p.y).toBeGreaterThanOrEqual((top - 0.27) * LEVEL);
      // And the top is under it: a plant thrown past the top's own edge would hang in the air over a ledge.
      expect(drawnOn(ground, ty * width + tx, p.x, p.z)).toBeCloseTo(p.y, 3);
      // Near the edge, by brute force: the nearest tile that lies a level or more below, as a distance to its square.
      let best = Infinity;
      for (let ny = ty - 2; ny <= ty + 2; ny++) {
        for (let nx = tx - 2; nx <= tx + 2; nx++) {
          if (nx < 0 || ny < 0 || nx >= width || ny >= input.height) continue;
          if ((elevation[ny * width + nx] as number) > top - 1) continue;
          const dx = Math.max(nx - p.x, 0, p.x - (nx + 1));
          const dz = Math.max(ny - p.z, 0, p.z - (ny + 1));
          best = Math.min(best, Math.hypot(dx, dz));
        }
      }
      expect(best).toBeLessThanOrEqual(0.97);
    }
    expect((count.grass as number) + (count.bush as number)).toBeGreaterThan(40);
    expect(count.rock as number).toBeGreaterThan(20);
    expect(count.bush as number).toBeGreaterThan(2);
  });

  it('the rim is small groups with bare rock between them, not an even row of single things', () => {
    // The manager's limit on halving the rim (27 Dec): no row of evenly spread tufts or stones may stay behind. A place on
    // the rim holds a clump of two or three tufts or a patch of three or four stones, each member within 0.07 of a tile of
    // the place; the halving took places away, never members. Read off the placements: objects 0.2 of a tile apart or less
    // are one group.
    const group = rim.map(() => -1);
    const sizes: number[] = [];
    const mids: { x: number; z: number }[] = [];
    for (let i = 0; i < rim.length; i++) {
      if (group[i] !== -1) continue;
      const open = [i];
      group[i] = i;
      let n = 0;
      let sx = 0;
      let sz = 0;
      while (open.length > 0) {
        const at = rim[open.pop() as number] as DecorPlacement;
        n++;
        sx += at.x;
        sz += at.z;
        for (let j = 0; j < rim.length; j++) {
          const q = rim[j] as DecorPlacement;
          if (group[j] !== -1 || Math.hypot(q.x - at.x, q.z - at.z) > 0.2) continue;
          group[j] = i;
          open.push(j);
        }
      }
      sizes.push(n);
      mids.push({ x: sx / n, z: sz / n });
    }
    const single = sizes.filter((n) => n === 1).length;
    // From each group to the nearest other: an even row would have these all alike.
    const near = mids.map((m, i) => Math.min(...mids.map((o, j) => (i === j ? Infinity : Math.hypot(o.x - m.x, o.z - m.z))))).sort((a, b) => a - b);
    const lo = near[Math.floor(near.length * 0.1)] as number;
    const hi = near[Math.floor(near.length * 0.9)] as number;
    // Bare rock: the cut tiles whose top is within reach of a drop and holds no rim object at all.
    const held = new Set(rim.map((p) => Math.floor(p.z) * width + Math.floor(p.x)));
    let rimTiles = 0;
    for (let t = 0; t < width * input.height; t++) if (ctx.mask[t] !== 0) rimTiles++;
    note(`[rim] ${rim.length} objects in ${sizes.length} groups (${single} of one, the largest ${Math.max(...sizes)}); to the nearest other group a tenth under ${lo.toFixed(2)} and a tenth over ${hi.toFixed(2)} tiles; ${held.size} of ${rimTiles} cut tiles hold one`);
    expect(sizes.length).toBeGreaterThanOrEqual(30);
    expect(single / sizes.length).toBeLessThanOrEqual(0.25);
    expect(rim.length / sizes.length).toBeGreaterThanOrEqual(2);
    expect(hi / lo).toBeGreaterThanOrEqual(2);
    // 52 of 174 cut tiles on Tel Marum: seven tiles in ten are bare rock.
    expect(held.size / rimTiles).toBeLessThanOrEqual(0.38);
  });

  it('draws at most a fifth more objects than today', () => {
    expect(cliffs.decor.length).toBeLessThanOrEqual(today.decor.length * 1.2);
  });

  it('the small objects alone stay out of the shadow pass: nothing taller than 0.5 m, and no scrub, tree or boulder among them', () => {
    // `small` is what keeps an object out of the sun's map and the AO pre-pass (`decor-mesh.ts`). No map draws one without the
    // block. Model heights at scale 1 as in the rim test above: grass 0.40 m, bush 0.90 m, rock 0.552 m; a fallen slab lies
    // flat, at scale 1 or under.
    expect(today.decor.filter((p) => p.small === true).length).toBe(0);
    const small = both.decor.filter((p) => p.small === true);
    const count: Record<string, number> = {};
    for (const p of small) {
      count[p.family] = (count[p.family] ?? 0) + 1;
      expect(['grass', 'bush', 'rock', 'slab']).toContain(p.family);
      if (p.family === 'rock') expect(0.552 * p.scale).toBeLessThanOrEqual(0.34);
      if (p.family === 'bush') expect(0.9 * p.scale).toBeLessThanOrEqual(0.5);
      if (p.family === 'grass') expect(0.4 * p.scale).toBeLessThanOrEqual(0.5);
      if (p.family === 'slab') expect(p.scale).toBeLessThanOrEqual(1);
    }
    // The rim's tufts and stones and the fallen stone at the feet are all there: a hundred or more of each kind of thing.
    expect((count.grass ?? 0) + (count.bush ?? 0)).toBeGreaterThanOrEqual(100);
    expect((count.rock ?? 0) + (count.slab ?? 0)).toBeGreaterThanOrEqual(200);
    // And no more than the frame can pay for: 119 plants and 256 stones on this map since the rim's shares were cut (they
    // were 0.035 and 0.05, and the rim alone drew 361 objects here) and the fans of fallen stone made smaller.
    expect((count.grass ?? 0) + (count.bush ?? 0)).toBeLessThanOrEqual(135);
    expect((count.rock ?? 0) + (count.slab ?? 0)).toBeLessThanOrEqual(266);
    // And what throws a shadow a player can see still throws it: every bush 0.9 m tall or more, every tree, every boulder,
    // and every object of the open ground that today's map draws too.
    const todays = new Set(today.decor.map((p) => `${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`));
    let tallBushes = 0;
    let kept = 0;
    for (const p of both.decor) {
      const tall = (p.family === 'bush' && p.scale >= 1) || p.family === 'boulder' || p.family === 'cedar' || p.family === 'old_olive';
      if (tall) expect(p.small, `${p.family} at ${p.x},${p.z}`).toBeUndefined();
      if (p.family === 'bush' && p.scale >= 1) tallBushes++;
      if (todays.has(`${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`)) {
        kept++;
        expect(p.small, `today's ${p.family} at ${p.x},${p.z}`).toBeUndefined();
      }
    }
    note(`[small tel_marum] ${small.length} small objects of ${both.decor.length}: ${JSON.stringify(count)}; ${tallBushes} bushes 0.9 m tall or more, ${kept} of today's objects`);
    expect(tallBushes).toBeGreaterThanOrEqual(50);
    expect(kept).toBeGreaterThanOrEqual(300);
  });
});

describe('GH-3187 land.cliffs on Tel Marum: one rock tone, grain on the faces, a darker far rim, scrub at the seen foot, fans turned to the camera', () => {
  const { input, tones } = cliffs;
  const { width, height } = input;
  const surface = buildTerrainSurface(input);
  const ctx = cliffContext(input, surface);
  if (ctx === null) throw new Error('no cliff');
  const g = buildGroundTiled(input, tones, BG);
  const P = g.mesh.positions;
  const C = g.mesh.colors;
  const I = g.mesh.indices;
  const W = g.mesh.wallAlbedo as Float32Array;
  const UV = g.mesh.groundUv as Float32Array;
  const elevation = input.elevation as Uint8Array;
  const cliffTiles: number[] = [];
  for (let t = 0; t < width * height; t++) if (ctx.mask[t] !== 0) cliffTiles.push(t);
  // Literals: karst.1, karst.2 and karst.3, the highland's lit rock, its plateau top and its rock.
  const KARST_1 = '171,166,152';
  const KARST_2 = '138,133,122';
  const KARST_3 = '110,105,96';
  const rgb = (v: number): string => [C[v * 3], C[v * 3 + 1], C[v * 3 + 2]].map((c) => Math.round((c as number) * 255)).join(',');

  it('every face of a cut tile is the top\'s own tone, and a top is that tone or the darker rock: no brown beside a blue-grey, no pale slab', () => {
    let faces = 0;
    const tops = new Map<string, number>();
    for (const t of cliffTiles) {
      for (let v = g.vertexStart[t] as number; v < (g.vertexStart[t + 1] as number); v++) {
        if ((W[v] as number) >= 0) {
          faces++;
          expect(rgb(v)).toBe(KARST_2);
        } else tops.set(rgb(v), (tops.get(rgb(v)) ?? 0) + 1);
      }
    }
    expect(faces).toBeGreaterThan(4000);
    // The top's tone and the darker rock, and two more: the earth in a joint and a bay's floor. No lighter slab (karst.1):
    // those read as new paving.
    for (const k of [KARST_2, KARST_3]) expect(tops.has(k)).toBe(true);
    expect(tops.has(KARST_1)).toBe(false);
    expect(tops.size).toBeLessThanOrEqual(4);
    let all = 0;
    for (const n of tops.values()) all += n;
    // Most of the top is the one tone.
    expect((tops.get(KARST_2) as number) / all).toBeGreaterThan(0.5);
    expect((tops.get(KARST_3) as number) / all).toBeGreaterThan(0.04);
  });

  it('no earth lies over a block\'s worn edge: where a bevel comes down under the earth\'s plane, the earth has stopped', () => {
    // Run 8's close picture had thin ochre lines along the top edges of blocks: the earth that lies in the joints, 0.04 of
    // a level under the top, ran on to the foot of each bevel, and a bevel falls four times that, so past a quarter of
    // its width the earth lay OVER it as a flat ochre shelf. Read off the mesh: just inside each corner of every earth
    // triangle (a bevel is 0.05 of a tile wide, at the block's rim, so the middle of a triangle is never over one), no
    // other piece of a top (a bevel is one) lies within 0.05 under it. Literal: limestone.7, the highland's joint earth.
    const EARTH = '117,98,74';
    let earths = 0;
    let over = 0;
    for (const t of cliffTiles) {
      const from = g.indexStart[t] as number;
      const to = g.indexStart[t + 1] as number;
      for (let k = from; k < to; k += 3) {
        const a = I[k] as number;
        const b = I[k + 1] as number;
        const c = I[k + 2] as number;
        if ((W[a] as number) >= 0 || rgb(a) !== EARTH || rgb(b) !== EARTH || rgb(c) !== EARTH) continue;
        earths++;
        const gx = ((P[a * 3] as number) + (P[b * 3] as number) + (P[c * 3] as number)) / 3;
        const gy = ((P[a * 3 + 1] as number) + (P[b * 3 + 1] as number) + (P[c * 3 + 1] as number)) / 3;
        const gz = ((P[a * 3 + 2] as number) + (P[b * 3 + 2] as number) + (P[c * 3 + 2] as number)) / 3;
        let found = false;
        for (const v of [a, b, c]) {
        if (found) break;
        const mx = (P[v * 3] as number) + (gx - (P[v * 3] as number)) * 0.03;
        const my = (P[v * 3 + 1] as number) + (gy - (P[v * 3 + 1] as number)) * 0.03;
        const mz = (P[v * 3 + 2] as number) + (gz - (P[v * 3 + 2] as number)) * 0.03;
        for (let m = from; m < to; m += 3) {
          const d = I[m] as number;
          const e = I[m + 1] as number;
          const f = I[m + 2] as number;
          if ((W[d] as number) >= 0 || rgb(d) === EARTH) continue;
          const dx = P[d * 3] as number, dz = P[d * 3 + 2] as number;
          const ex = P[e * 3] as number, ez = P[e * 3 + 2] as number;
          const fx = P[f * 3] as number, fz = P[f * 3 + 2] as number;
          const den = (ez - fz) * (dx - fx) + (fx - ex) * (dz - fz);
          if (Math.abs(den) < 1e-12) continue;
          const w0 = ((ez - fz) * (mx - fx) + (fx - ex) * (mz - fz)) / den;
          const w1 = ((fz - dz) * (mx - fx) + (dx - fx) * (mz - fz)) / den;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const h = w0 * (P[d * 3 + 1] as number) + w1 * (P[e * 3 + 1] as number) + w2 * (P[f * 3 + 1] as number);
          if (h < my - 1e-4 && h > my - 0.05) {
            over++;
            found = true;
            break;
          }
        }
        }
      }
    }
    note(`[earth] ${earths} earth triangles on the cut tiles, ${over} of them over another piece of a top`);
    expect(earths).toBeGreaterThan(1000);
    expect(over).toBe(0);
  });

  it('the earth under a block is drawn after the top that covers it, so the covered part is not shaded', () => {
    // The earth of the joints is the block's whole outline 0.04 of a level (0.0102 world units) under its top, and the top
    // lies over all of it but the joints. A triangle is drawn in the order the index buffer holds it: with the top first the
    // earth under it fails the depth test before the ground program shades it; with the earth first every pixel of a jointed
    // block was shaded twice. Read off the mesh: where another piece of the tile lies within 0.02 OVER the middle of an earth
    // triangle, one such piece comes earlier in the buffer. Literal: limestone.7, the highland's joint earth.
    const EARTH = '117,98,74';
    let covered = 0;
    let late = 0;
    for (const t of cliffTiles) {
      const from = g.indexStart[t] as number;
      const to = g.indexStart[t + 1] as number;
      for (let k = from; k < to; k += 3) {
        const a = I[k] as number;
        const b = I[k + 1] as number;
        const c = I[k + 2] as number;
        if ((W[a] as number) >= 0 || rgb(a) !== EARTH || rgb(b) !== EARTH || rgb(c) !== EARTH) continue;
        const mx = ((P[a * 3] as number) + (P[b * 3] as number) + (P[c * 3] as number)) / 3;
        const my = ((P[a * 3 + 1] as number) + (P[b * 3 + 1] as number) + (P[c * 3 + 1] as number)) / 3;
        const mz = ((P[a * 3 + 2] as number) + (P[b * 3 + 2] as number) + (P[c * 3 + 2] as number)) / 3;
        let first = -1;
        for (let m = from; m < to && first === -1; m += 3) {
          const d = I[m] as number;
          const e = I[m + 1] as number;
          const f = I[m + 2] as number;
          if ((W[d] as number) >= 0 || rgb(d) === EARTH) continue;
          const dx = P[d * 3] as number, dz = P[d * 3 + 2] as number;
          const ex = P[e * 3] as number, ez = P[e * 3 + 2] as number;
          const fx = P[f * 3] as number, fz = P[f * 3 + 2] as number;
          const den = (ez - fz) * (dx - fx) + (fx - ex) * (dz - fz);
          if (Math.abs(den) < 1e-12) continue;
          const w0 = ((ez - fz) * (mx - fx) + (fx - ex) * (mz - fz)) / den;
          const w1 = ((fz - dz) * (mx - fx) + (dx - fx) * (mz - fz)) / den;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const h = w0 * (P[d * 3 + 1] as number) + w1 * (P[e * 3 + 1] as number) + w2 * (P[f * 3 + 1] as number);
          if (h > my + 1e-4 && h < my + 0.02) first = m;
        }
        if (first === -1) continue;
        covered++;
        if (first > k) late++;
      }
    }
    note(`[earth] ${covered} earth triangles lie under a piece of a top at their middle, ${late} of them drawn before it`);
    expect(covered).toBeGreaterThan(1000);
    // Two of 3,535 on Tel Marum are a bay's or a patch's earth under a neighbouring block of the same tile, which is cut
    // later. One in a hundred at most; with the earth first it was every one.
    expect(late).toBeLessThanOrEqual(covered / 100);
  });

  it('a face\'s rock image is laid twice as fine along the wall and five times as fine up it: grain that shows, in level streaks', () => {
    let edges = 0;
    let verts = 0;
    for (const t of cliffTiles) {
      for (let v = g.vertexStart[t] as number; v < (g.vertexStart[t + 1] as number); v++) {
        if ((W[v] as number) < 0) continue;
        // A face is four vertices: its top's two ends, then its foot's two, back the other way.
        for (let k = 0; k < 4; k++) {
          expect(W[v + k] as number).toBeGreaterThanOrEqual(0);
          verts++;
          expect(UV[(v + k) * 2 + 1] as number).toBeCloseTo(5 * (P[(v + k) * 3 + 1] as number), 4);
        }
        const len = Math.hypot((P[v * 3] as number) - (P[(v + 1) * 3] as number), (P[v * 3 + 2] as number) - (P[(v + 1) * 3 + 2] as number));
        expect(Math.abs((UV[v * 2] as number) - (UV[(v + 1) * 2] as number))).toBeCloseTo(2 * len, 4);
        expect(UV[(v + 3) * 2] as number).toBe(UV[v * 2] as number);
        expect(UV[(v + 2) * 2] as number).toBe(UV[(v + 1) * 2] as number);
        if (len > 0.05) edges++;
        v += 3;
      }
    }
    expect(verts).toBeGreaterThan(4000);
    expect(edges).toBeGreaterThan(300);
  });

  it('the darker rock lies in patches: three ledges in ten, and two ledges side by side are mostly of one tone', () => {
    // `1` is the darker ledge tone and `0` the top's, literals. A roll a block would give one tone to 58% of neighbours.
    const ledges: { x: number; z: number; tone: number }[] = [];
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (const part of cliffTile(ctx, x, y).parts) {
        const sd = part.seed;
        if (!sd.ledge || sd.bay) continue;
        expect([0, 1]).toContain(sd.tone);
        ledges.push({ x: sd.x, z: sd.z, tone: sd.tone });
      }
    }
    expect(ledges.length).toBeGreaterThan(300);
    const dark = ledges.filter((l) => l.tone === 1).length / ledges.length;
    expect(dark).toBeGreaterThan(0.1);
    expect(dark).toBeLessThan(0.4);
    let pairs = 0;
    let alike = 0;
    for (let i = 0; i < ledges.length; i++) {
      for (let j = i + 1; j < ledges.length; j++) {
        const a = ledges[i] as (typeof ledges)[number];
        const b = ledges[j] as (typeof ledges)[number];
        if (Math.hypot(a.x - b.x, a.z - b.z) > 0.3) continue;
        pairs++;
        if (a.tone === b.tone) alike++;
      }
    }
    note(`[ledges] ${ledges.length}, dark ${dark.toFixed(3)}; neighbours ${pairs}, alike ${(alike / pairs).toFixed(3)}`);
    expect(pairs).toBeGreaterThan(300);
    expect(alike / pairs).toBeGreaterThan(0.75);
  });

  /** The colour of the drawn top of tile `t` at a point: the highest up-facing triangle over it. */
  const topColour = (t: number, px: number, pz: number): string | null => {
    let best: number | null = null;
    let col: string | null = null;
    for (let k = g.indexStart[t] as number; k < (g.indexStart[t + 1] as number); k += 3) {
      const a = I[k] as number;
      const b = I[k + 1] as number;
      const c = I[k + 2] as number;
      if ((W[a] as number) >= 0) continue;
      const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
      const bx = P[b * 3] as number, bz = P[b * 3 + 2] as number;
      const cx = P[c * 3] as number, cz = P[c * 3 + 2] as number;
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-12) continue;
      const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
      const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      const h = w0 * (P[a * 3 + 1] as number) + w1 * (P[b * 3 + 1] as number) + w2 * (P[c * 3 + 1] as number);
      if (best === null || h > best) {
        best = h;
        col = rgb(a);
      }
    }
    return col;
  };

  it('the far rim: along a north or west side with lower ground beyond, the top\'s edge is the darker rock, 0.1 to 0.35 of a tile wide, with breaks', () => {
    // No face shows on those two sides, and the top met the sand past it at nearly its own brightness. One width a tile side,
    // and one side in seven has none: an even band with a ruled edge read as a painted stripe. Where the wall is set back
    // from its line, so is the top's edge, and the rim lies along that edge.
    let near = 0;
    let nearDark = 0;
    let inside = 0;
    let insideDark = 0;
    let sides = 0;
    let bare = 0;
    const widths = new Set<number>();
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = elevation[t] as number;
      for (const side of [0, 1]) {
        const fx = side === 0 ? x : x - 1;
        const fy = side === 0 ? y - 1 : y;
        if (fx < 0 || fy < 0 || top - (elevation[fy * width + fx] as number) < 1) continue;
        sides++;
        let darkHere = 0;
        // Where the top's own edge is at `along`: on the side's line, or behind the floor of a wall set back from it (the floor
        // is the lower ground's, under half a level over it).
        const floorMax = ((elevation[fy * width + fx] as number) + 0.45) * LEVEL;
        const edgeAt = (along: number): number => {
          for (let d = 0.005; d < 0.6; d += 0.01) {
            const h = drawnOn(g, t, side === 0 ? x + along : x + d, side === 0 ? y + d : y + along);
            if (h !== null && h > floorMax) return d - 0.005;
          }
          return 0.6;
        };
        // How far in the darker rock runs from that edge at the side's middle, to a hundredth of a tile.
        let reach = 0;
        const mid = edgeAt(0.5);
        for (let d = mid + 0.005; d < mid + 0.5 && d < 0.995; d += 0.01) {
          if (topColour(t, side === 0 ? x + 0.5 : x + d, side === 0 ? y + d : y + 0.5) !== KARST_3) break;
          reach = d + 0.005 - mid;
        }
        for (let q = 0; q < 9; q++) {
          const along = (q + 0.5) / 9;
          const edge = edgeAt(along);
          if (edge > 0.55) continue;
          const at = (d: number): string | null => topColour(t, side === 0 ? x + along : x + edge + d, side === 0 ? y + edge + d : y + along);
          const a = at(0.05);
          if (a !== null) {
            near++;
            if (a === KARST_3) {
              nearDark++;
              darkHere++;
            }
          }
          const b = at(0.42);
          if (b !== null) {
            inside++;
            if (b === KARST_3) insideDark++;
          }
        }
        if (darkHere === 0) bare++;
        else if (reach > 0.02 && reach < 0.45) widths.add(Math.round(reach * 100));
      }
    }
    note(`[rim] ${sides} far sides, ${bare} bare; dark at 0.05 ${(nearDark / near).toFixed(3)}, at 0.42 ${(insideDark / inside).toFixed(3)}; widths ${[...widths].sort((p, q) => p - q).join(' ')}`);
    expect(near).toBeGreaterThan(300);
    // A bay's floor there is its own tone and some sides are bare, so not every point.
    expect(nearDark / near).toBeGreaterThan(0.6);
    // Further in only a darker ledge is that tone.
    expect(insideDark / inside).toBeLessThan(0.3);
    // Broken: some sides bare, under a third of them.
    expect(bare).toBeGreaterThanOrEqual(5);
    expect(bare / sides).toBeLessThan(0.33);
    // Uneven: a dozen widths or more at the sides' middles, four in five of them 0.1 to 0.35 of a tile (a darker ledge
    // behind the rim, or a block's own edge before it, makes the rest).
    expect(widths.size).toBeGreaterThanOrEqual(12);
    expect([...widths].filter((wd) => wd >= 10 && wd <= 36).length / widths.size).toBeGreaterThanOrEqual(0.8);
  });

  it('no row of scree marks along a cut wall\'s foot: its fallen stone is the fans and the piles', () => {
    const was = buildScatterTiled(today.input, today.tones, BG);
    const now = buildScatterTiled(input, tones, BG);
    // A mark past a tile's own east or south line lies on the foot below it.
    const past = (m: ReturnType<typeof buildScatterTiled>, t: number): number => {
      const x = t % width;
      const y = (t - x) / width;
      let n = 0;
      for (let v = m.vertexStart[t] as number; v < (m.vertexStart[t + 1] as number); v++) {
        if ((m.mesh.positions[v * 3] as number) > x + 1 + 0.01 || (m.mesh.positions[v * 3 + 2] as number) > y + 1 + 0.01) n++;
      }
      return n;
    };
    let had = 0;
    for (const t of cliffTiles) {
      had += past(was, t);
      expect(past(now, t)).toBe(0);
    }
    expect(had).toBeGreaterThan(400);
  });

  const key = (p: DecorPlacement): string => `${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`;
  const known = new Set([...cliffs.decor, ...clumps.decor].map(key));
  /** The scrub: every bush both switches draw that neither draws alone. */
  const scrub = both.decor.filter((p) => p.family === 'bush' && !known.has(key(p)));
  const inPlayView = (p: DecorPlacement): boolean => Math.abs(p.x - 33 - (p.z - 22)) * 32 <= 720 && Math.abs(p.x - 33 + (p.z - 22)) * 16 <= 450;

  it('oak scrub stands against the seen foot of a standing wall: on open ground 0.2 to 0.4 of a tile out, under a man\'s height, and in the play view', () => {
    expect(scrub.length).toBeGreaterThanOrEqual(20);
    expect(scrub.filter(inPlayView).length).toBeGreaterThanOrEqual(8);
    let wide = 0;
    let standing = 0;
    for (const p of scrub) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      expect(input.blocked[ty * width + tx]).toBe(0);
      const here = elevation[ty * width + tx] as number;
      const west = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && (elevation[ty * width + tx - 1] as number) - here >= 2 && p.x - tx >= 0.22 - 1e-9 && p.x - tx <= 0.4 + 1e-9;
      const north = ty > 0 && ctx.mask[(ty - 1) * width + tx] !== 0 && (elevation[(ty - 1) * width + tx] as number) - here >= 2 && p.z - ty >= 0.22 - 1e-9 && p.z - ty <= 0.4 + 1e-9;
      expect(west || north).toBe(true);
      // The bush model is 0.9 m tall at scale 1: the wide one 1.17 to 1.62 m, the round ones 0.9 to 1.35 m.
      expect(0.9 * p.scale).toBeGreaterThanOrEqual((p.variant === 1 ? 1.17 : 0.9) - 1e-9);
      expect(0.9 * p.scale).toBeLessThanOrEqual((p.variant === 1 ? 1.62 : 1.35) + 1e-9);
      if (p.variant !== 1) continue;
      wide++;
      // Under a STANDING stretch: walking in from the line at the wide bush's own place, the first rock is 0.7 of the drop
      // high or more (a collapse's is 0.66 or less). The first rock met is its worn edge, which comes down as much as
      // 0.04 over 0.05 of a tile: the rock is read at its highest over the next 0.06, past the bevel.
      const ct = west ? ty * width + tx - 1 : (ty - 1) * width + tx;
      const top = elevation[ct] as number;
      // (A bay's back stands up to 0.45 of a tile in.)
      for (let step = 0; step <= 46; step++) {
        const d = 0.004 + step * 0.01;
        const h = drawnOn(g, ct, west ? tx - d : p.x, west ? p.z : ty - d);
        if (h === null || h < (here + 0.4 * (top - here)) * LEVEL) continue;
        let high = h;
        for (let more = 1; more <= 6; more++) {
          const e = d + more * 0.01;
          const h2 = e < 1 ? drawnOn(g, ct, west ? tx - e : p.x, west ? p.z : ty - e) : null;
          if (h2 !== null) high = Math.max(high, h2);
        }
        if ((high / LEVEL - here) / (top - here) >= 0.7) standing++;
        break;
      }
    }
    expect(wide).toBeGreaterThanOrEqual(10);
    expect(standing / wide).toBeGreaterThan(0.9);
  });

});

/** Stones found at wall ends over the four maps: the check on them must not pass on an empty list. */
let endStones = 0;
/** And ledge blocks under 0.3 m across, and samples beside standing ends, for the same reason. */
let sliverBlocks = 0;
let holdSamples = 0;
describe('GH-3187 land on Medium and Low: less of the small growth, by the player\'s preset', () => {
  // A bush is two draws in every pass and a rim tuft one, each its own draw on ANGLE. Measured over budget on Low too (RL
  // Old Mac, 27 Dec). The manager's rule: Low draws nothing on the rims and no scrub at a wall's foot; Medium keeps a little
  // of that scrub, so that the foot of a cliff does not look cut off; High draws it all.
  const key = (p: DecorPlacement): string => `${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`;
  const medium = compose({ cliffs: 'blocks', plants: 'clumps' }, MAP, 'medium');
  const low = compose({ cliffs: 'blocks', plants: 'clumps' }, MAP, 'low');
  const known = new Set([...cliffs.decor, ...clumps.decor].map(key));
  /** The scrub against the walls: bushes that only a map with both keys draws, a metre tall or more. */
  const scrubOf = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => p.family === 'bush' && p.small !== true && !known.has(key(p)));
  /** What stands on the rims: every small plant, and the small stones of a gravel patch (0.25 of the model or under; a
   *  fallen stone is 0.3 or over). No `landform` here, so no shrub of a top's earth is among them. */
  const rimOf = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => p.small === true && (p.family === 'grass' || p.family === 'bush' || (p.family === 'rock' && p.scale <= 0.25 + 1e-9)));
  const fallenOf = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => p.small === true && (p.family === 'slab' || (p.family === 'rock' && p.scale > 0.25 + 1e-9)));

  it('a map without the block is the same on every preset: no key, the same objects', () => {
    for (const q of ['medium', 'low'] as const) {
      const plain = compose(undefined, MAP, q);
      expect(plain.tones.landDetail).toBeUndefined();
      expect(plain.input.landDetail).toBeUndefined();
      expect(plain.decor.map(key)).toEqual(today.decor.map(key));
    }
    expect(both.tones.landDetail).toBeUndefined();
    expect(medium.input.landDetail).toBe('medium');
    expect(low.input.landDetail).toBe('low');
  });

  it('Medium: one bush of each group of wall scrub and nothing else gone; a bush taken out has one left beside it, but for one group', () => {
    const all = new Set(both.decor.map(key));
    for (const p of medium.decor) expect(all.has(key(p)), key(p)).toBe(true);
    const kept = new Set(medium.decor.map(key));
    const gone = both.decor.filter((p) => !kept.has(key(p)));
    const high = scrubOf(both.decor);
    const left = scrubOf(medium.decor);
    for (const p of gone) expect(high.some((q) => key(q) === key(p)), key(p)).toBe(true);
    // A group is 0.6 of a tile long at most (three bushes 0.3 apart), and its first bush is the one kept.
    let alone = 0;
    for (const p of gone) if (!left.some((q) => Math.hypot(q.x - p.x, q.z - p.z) <= 0.75)) alone++;
    note(`[presets] wall scrub on Tel Marum: ${high.length} bushes on High, ${left.length} on Medium (${gone.length} taken out, ${alone} of them with none left beside), ${scrubOf(low.decor).length} on Low`);
    expect(high.length).toBeGreaterThanOrEqual(50);
    expect(left.length).toBeGreaterThanOrEqual(25);
    expect(left.length).toBeLessThanOrEqual(high.length * 0.62);
    // 33 kept for 34 groups: the one group whose first bush that can stand lies in a cell of the wall under a collapse,
    // where the heap lies and the rule is never asked. Its two other bushes are the two with none left beside.
    expect(alone).toBeLessThanOrEqual(2);
    // The rims and the fallen stone are High's.
    expect(rimOf(medium.decor).length).toBe(rimOf(both.decor).length);
    expect(fallenOf(medium.decor).length).toBe(fallenOf(both.decor).length);
  });

  it('Low: no scrub at a wall\'s foot and nothing on the rims; the fallen stone and everything else is Medium\'s', () => {
    expect(rimOf(both.decor).length).toBeGreaterThanOrEqual(150);
    expect(rimOf(low.decor).length).toBe(0);
    expect(scrubOf(low.decor).length).toBe(0);
    expect(fallenOf(low.decor).length).toBe(fallenOf(both.decor).length);
    expect(fallenOf(low.decor).length).toBeGreaterThanOrEqual(120);
    const mid = new Set(medium.decor.map(key));
    for (const p of low.decor) expect(mid.has(key(p)), key(p)).toBe(true);
    expect(low.decor.length).toBe(medium.decor.length - rimOf(medium.decor).length - scrubOf(medium.decor).length);
    // And fewer objects than today's map draws.
    note(`[presets] objects on Tel Marum: ${today.decor.length} today, ${both.decor.length} High, ${medium.decor.length} Medium, ${low.decor.length} Low`);
    expect(low.decor.length).toBeLessThan(today.decor.length);
  });
});

/** Cut tiles the sight-line check looked through, over the four maps. */
let sightTiles = 0;
/** Ledges the pit check walked to their drop, over the four maps. */
let ledgesWalked = 0;
const SIGHT_TILES = 700;
/**
 * Bushes at the cliffs' feet over the four maps. The row they stood in before they were grouped held 519, and so did the
 * groups of one to four. The frame's cost on tel_marum_2 and tel_marum_3 (RL Old Mac, 27 Dec: +1.87 and +2.36 ms against a
 * ceiling of +0.85) took the groups down to one to three, as many groups as before: 354 bushes, two thirds.
 */
let scrubPlants = 0;
const SCRUB_PLANTS = 354;

/**
 * THE THREE FAULTS of the first cut of these cliffs: a long wall ruled along one plane, a side wall of
 * one flat face, and a wall's end that stepped down to the ground like a stair. Measured off the DRAWN mesh on all four Tel
 * Marum files, since the code is made for all four.
 */
describe.each(['tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3'] as const)('GH-3187 land.cliffs on %s: no ruled wall, no plain side wall, no stair at a wall\'s end', (id) => {
  const M = 1 / 3;
  const { input, tones } = compose({ cliffs: 'blocks' }, id as MapId);
  const { width, height } = input;
  const surface = buildTerrainSurface(input);
  const ctx = cliffContext(input, surface);
  if (ctx === null) throw new Error(`${id} has no cliff tile with its cliffs cut`);
  const ground = buildGroundTiled(input, tones, BG);
  const elevation = input.elevation as Uint8Array;
  const P = ground.mesh.positions;
  const I = ground.mesh.indices;
  const wall = ground.mesh.wallAlbedo as Float32Array;
  /** The drawn surface of tile `t` over `(px, pz)`: the highest triangle there (`faces`: the leaning faces count too). */
  const drawnAt = (t: number, px: number, pz: number, faces: boolean): number | null => {
    let best: number | null = null;
    for (let k = ground.indexStart[t] as number; k < (ground.indexStart[t + 1] as number); k += 3) {
      const a = I[k] as number;
      const b = I[k + 1] as number;
      const c = I[k + 2] as number;
      if (!faces && (wall[a] as number) >= 0) continue;
      const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
      const bx = P[b * 3] as number, bz = P[b * 3 + 2] as number;
      const cx = P[c * 3] as number, cz = P[c * 3 + 2] as number;
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-12) continue;
      const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
      const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      const h = w0 * (P[a * 3 + 1] as number) + w1 * (P[b * 3 + 1] as number) + w2 * (P[c * 3 + 1] as number);
      if (best === null || h > best) best = h;
    }
    return best;
  };
  /** The ground as drawn at `(px, pz)` of an open tile, or a lower terrace's own flat level. */
  const groundAt = (px: number, pz: number): number => {
    const x = Math.min(width - 1, Math.floor(px));
    const y = Math.min(height - 1, Math.floor(pz));
    return (isTerrace(surface, x, y) ? (elevation[y * width + x] as number) : smoothLevel(surface, px, pz)) * LEVEL;
  };
  /** A wall the camera sees: a run of cut tiles of one level along one line, each dropping two levels or more to the east
   *  (`side` 0) or the south (1). */
  interface Wall {
    side: number;
    line: number;
    from: number;
    to: number;
  }
  const walls: Wall[] = [];
  for (const side of [0, 1]) {
    for (let line = 0; line < (side === 0 ? width : height); line++) {
      const n = side === 0 ? height : width;
      let from = -1;
      let level = -1;
      for (let q = 0; q <= n; q++) {
        const x = side === 0 ? line : q;
        const y = side === 0 ? q : line;
        const nx = side === 0 ? x + 1 : x;
        const ny = side === 0 ? y : y + 1;
        const tall = q < n && nx < width && ny < height && ctx.mask[y * width + x] !== 0 && (elevation[y * width + x] as number) - (elevation[ny * width + nx] as number) >= 2;
        const lvl = tall ? (elevation[y * width + x] as number) : -1;
        if (from >= 0 && (!tall || lvl !== level)) {
          walls.push({ side, line, from, to: q - 1 });
          from = -1;
        }
        if (tall && from < 0) {
          from = q;
          level = lvl;
        }
      }
    }
  }
  /** How far in from its line wall `w`'s face stands at `a` along it, in tiles: the first rock 0.4 m over the ground drawn at
   *  the foot. */
  const faceDepth = (w: Wall, a: number): number => {
    const q = Math.floor(a);
    const x = w.side === 0 ? w.line : q;
    const y = w.side === 0 ? q : w.line;
    const t = y * width + x;
    const need = groundAt(w.side === 0 ? x + 1.02 : a, w.side === 0 ? a : y + 1.02) + 0.4 * M;
    const rock = (d: number): boolean => ((drawnAt(t, w.side === 0 ? x + 1 - d : a, w.side === 0 ? a : y + 1 - d, true) ?? -Infinity) >= need);
    // At a corner the walk runs into the floor of the tile's other dropping side: there this side has no face of its own.
    const off = a - q;
    const dropTo = (dx: number, dy: number): boolean => {
      const nx = x + dx;
      const ny = y + dy;
      return nx >= 0 && ny >= 0 && nx < width && ny < height && (elevation[t] as number) - (elevation[ny * width + nx] as number) >= 1;
    };
    const other = Math.min(dropTo(w.side === 0 ? 0 : -1, w.side === 0 ? -1 : 0) ? off : Infinity, dropTo(w.side === 0 ? 0 : 1, w.side === 0 ? 1 : 0) ? 1 - off : Infinity);
    let d = 0.004;
    while (d < 0.96 && d <= other && !rock(d)) d += 0.02;
    if (d > other || d >= 0.96) return Number.NaN;
    if (d <= 0.004) return 0;
    let lo = d - 0.02;
    let hi = d;
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2;
      if (rock(mid)) hi = mid;
      else lo = mid;
    }
    return hi;
  };
  let cornered = 0;
  const profiles = walls.map((w) => {
    const f: number[] = [];
    for (let a = w.from + 0.0125; a < w.to + 1; a += 0.025) {
      // At the map's edge the tile's outer face leans in under a bevel (0.06 of a tile): no face of this side's there either.
      const edge = a < 0.06 || a > (w.side === 0 ? height : width) - 0.06;
      const d = edge ? Number.NaN : faceDepth(w, a);
      if (Number.isNaN(d)) cornered++;
      // A corner's stretch reads as the face beside it.
      f.push(Number.isNaN(d) ? (f[f.length - 1] ?? 0) : d);
    }
    return f;
  });

  it('a long wall is not ruled: no seen wall keeps its face within 0.1 of a tile of one plane for more than 2.5 tiles', () => {
    let worst = 0;
    let deepest = 0;
    for (const f of profiles) {
      for (let i = 0; i < f.length; i++) {
        let lo = f[i] as number;
        let hi = lo;
        let j = i;
        for (; j < f.length; j++) {
          lo = Math.min(lo, f[j] as number);
          hi = Math.max(hi, f[j] as number);
          if (hi - lo > 0.1) break;
        }
        worst = Math.max(worst, (j - i) * 0.025);
        deepest = Math.max(deepest, f[i] as number);
      }
    }
    note(`[faults ${id}] ${walls.length} seen walls; the longest stretch on one plane ${worst.toFixed(2)} tiles; the deepest set-back ${deepest.toFixed(2)}; ${cornered} samples at corners`);
    expect(walls.length).toBeGreaterThanOrEqual(5);
    expect(worst).toBeLessThanOrEqual(2.5);
    // And nothing is set back past the middle of its own tile: the blocked tile keeps rock on its far half.
    expect(deepest).toBeLessThan(0.5);
  });

  it('a side wall is not one flat face: every seen wall of two tiles or more shows two fronts a tile or more, and a rib\'s shows one or more', () => {
    // A front: a stretch of the face in one plane. Between two the face steps or turns (its depth along the wall bends by 0.004
    // of a tile in 0.025: a turn of 9 degrees, or a step of 1.2 cm).
    // A RIB's wall (half its tiles or more drop on the far side too) is cut into fewer, wider blocks on purpose (run 12: two
    // fronts a tile on a ridge one tile wide read as a row of posts), so its bar is one front a tile.
    let least = Infinity;
    let leastRib = Infinity;
    let counted = 0;
    for (let k = 0; k < walls.length; k++) {
      const w = walls[k] as Wall;
      const f = profiles[k] as number[];
      const len = w.to - w.from + 1;
      if (len < 2) continue;
      let far = 0;
      for (let q = w.from; q <= w.to; q++) {
        const x = w.side === 0 ? w.line : q;
        const y = w.side === 0 ? q : w.line;
        const fx = w.side === 0 ? x - 1 : x;
        const fy = w.side === 0 ? y : y - 1;
        if (fx >= 0 && fy >= 0 && (elevation[y * width + x] as number) - (elevation[fy * width + fx] as number) >= 1) far++;
      }
      const rib = far * 2 >= len;
      let steps = 1;
      let last = -9;
      for (let i = 2; i < f.length; i++) {
        if (Math.abs((f[i] as number) - 2 * (f[i - 1] as number) + (f[i - 2] as number)) > 0.004 && i - last > 2) {
          steps++;
          last = i;
        }
      }
      counted++;
      if (rib) leastRib = Math.min(leastRib, steps / len);
      else least = Math.min(least, steps / len);
    }
    note(`[faults ${id}] ${counted} walls of two tiles or more; the fewest fronts ${least.toFixed(2)} a tile, on a rib ${leastRib.toFixed(2)}`);
    expect(counted).toBeGreaterThanOrEqual(3);
    expect(least).toBeGreaterThanOrEqual(2);
    expect(leastRib).toBeGreaterThanOrEqual(1);
    // tel_marum_2 is the map with ribs to read.
    if (id === 'tel_marum_2') expect(leastRib).toBeLessThan(Infinity);
  });

  it('no hole where a cut tile meets open ground: on an east or south line what it draws reaches down to that ground, on a north or west line up to it', () => {
    // A cut tile's edge on a tile line is a few straight runs; the open ground across is drawn in four pieces a tile and
    // curves. Off the mesh: every edge the cut tile draws ON such a line (a floor's rim, a face's foot or head), and at 40
    // points along the line those edges against the ground drawn just outside. The camera looks from the south-east: a
    // gap UNDER what stands on an east or south line is a hole it looks into, and so is a gap OVER a floor on a north or
    // west line, where the ground beyond stands higher.
    const onLine = new Map<string, number[]>();
    for (let k = 0; k < I.length; k += 3) {
      const tri = [I[k] as number, I[k + 1] as number, I[k + 2] as number] as const;
      for (const axis of [0, 2]) {
        const other = 2 - axis;
        const mid = ((P[tri[0] * 3 + axis] as number) + (P[tri[1] * 3 + axis] as number) + (P[tri[2] * 3 + axis] as number)) / 3;
        for (let e = 0; e < 3; e++) {
          const u = tri[e] as number;
          const v = tri[(e + 1) % 3] as number;
          const line = Math.round(P[u * 3 + axis] as number);
          if (Math.abs((P[u * 3 + axis] as number) - line) > 1e-5 || Math.abs((P[v * 3 + axis] as number) - line) > 1e-5) continue;
          // Told apart by which side of the line the triangle lies on: the open tile beyond draws its own ground there.
          // An upright face on the line itself counts for both.
          const along = Math.floor(((P[u * 3 + other] as number) + (P[v * 3 + other] as number)) / 2);
          for (const low of [0, 1]) {
            if (low === 0 ? mid > line + 1e-7 : mid < line - 1e-7) continue;
            const key = `${axis}:${line}:${along}:${low}`;
            const list = onLine.get(key) ?? [];
            list.push(u, v);
            onLine.set(key, list);
          }
        }
      }
    }
    /** The lowest (`sign` 1) or highest (-1) thing drawn on that line at `s` along it by the tile on its low-numbered
     *  (`from` 0) or high-numbered side, or null with nothing there. */
    const drawnOnLine = (axis: number, line: number, along: number, from: number, s: number, sign: number): number | null => {
      const list = onLine.get(`${axis}:${line}:${along}:${from}`);
      if (list === undefined) return null;
      const other = 2 - axis;
      let low: number | null = null;
      for (let k = 0; k < list.length; k += 2) {
        const u = list[k] as number;
        const v = list[k + 1] as number;
        const su = P[u * 3 + other] as number;
        const sv = P[v * 3 + other] as number;
        if ((su - s) * (sv - s) > 0 || su === sv) continue;
        const h = (P[u * 3 + 1] as number) + (((P[v * 3 + 1] as number) - (P[u * 3 + 1] as number)) * (s - su)) / (sv - su);
        if (low === null || (h - low) * sign < 0) low = h;
      }
      return low;
    };
    let points = 0;
    let holes = 0;
    let seenHoles = 0;
    let mouths = 0;
    let step = 0;
    let tallest = 0;
    let bare = 0;
    for (let t = 0; t < width * height; t++) {
      if (ctx.mask[t] === 0) continue;
      const x = t % width;
      const y = (t - x) / width;
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || input.blocked[ny * width + nx] !== 0) continue;
        const axis = dx !== 0 ? 0 : 2;
        const line = dx !== 0 ? x + (dx > 0 ? 1 : 0) : y + (dy > 0 ? 1 : 0);
        const out = dx + dy;
        const near = cliffTile(ctx, x, y).near;
        for (let k = 0; k < 40; k++) {
          const s = (dx !== 0 ? y : x) + (k + 0.5) / 40;
          const beyond = drawnAt(ny * width + nx, dx !== 0 ? line + out * 1e-4 : s, dx !== 0 ? s : line + out * 1e-4, false);
          if (beyond === null) continue;
          // On a far line only a floor is read: rock there stands over the ground, and the side of a leaning face is not
          // an edge of the tile.
          const ix = dx !== 0 ? line - out * 1e-4 : s;
          const iz = dx !== 0 ? s : line - out * 1e-4;
          const floor = cliffFloorY(ctx, ix, iz);
          if (out < 0 && floor === null) continue;
          points++;
          // A floor that opens on this very line is this ground carried in: the two meet with no step. (A floor's edge
          // is straight and the ground curves, so they part by a few centimetres between the floor's corners.)
          if (floor !== null) {
            let seed: (typeof near)[number] | null = null;
            let bd = Infinity;
            for (const sd of near) {
              const d = (sd.x - ix) * (sd.x - ix) + (sd.z - iz) * (sd.z - iz);
              if (d < bd) {
                bd = d;
                seed = sd;
              }
            }
            if (seed !== null && seed.bay && (seed.tile % width) + seed.bayDx === nx && Math.floor(seed.tile / width) + seed.bayDy === ny) {
              mouths++;
              step = Math.max(step, Math.abs(floor - beyond));
            }
          }
          const edge = drawnOnLine(axis, line, dx !== 0 ? y : x, out > 0 ? 0 : 1, s, out);
          if (edge === null) {
            bare++;
            continue;
          }
          // Seen side: the lowest thing drawn against the ground. Far side: the highest, against the ground or the tile's
          // own top where the ground stands over it.
          const gap = out > 0 ? edge - beyond : Math.min(beyond, (elevation[t] as number) * LEVEL) - edge;
          if (gap > 1e-4) {
            holes++;
            if (out > 0) seenHoles++;
            tallest = Math.max(tallest, gap);
          }
        }
      }
    }
    note(`[faults ${id}] a cut tile on a line with open ground beyond: ${points} points, ${holes} with a gap the camera looks into (${seenHoles} on east and south lines), the tallest ${(tallest * 3 * 100).toFixed(1)} cm; ${bare} with nothing drawn on the line`);
    note(`[faults ${id}] a floor where it opens on its line: ${mouths} points, at the most ${(step * 3 * 100).toFixed(1)} cm off the ground beyond`);
    expect(points).toBeGreaterThan(500);
    expect(bare).toBe(0);
    expect(holes).toBe(0);
    expect(mouths).toBeGreaterThan(300);
    // 0.08 of a world unit is 24 cm.
    expect(step).toBeLessThan(0.08);
  });

  it('no collapse runs up to a standing end: the half tile of wall beside one never reads as collapsed', () => {
    // An end stands where a tile drops a level or more on both axes and two or more on one (restated). The blocks of the
    // next tile along the wall stand with it for a quarter of a tile, so a collapse there would heap stone under rock
    // that stands.
    const dropOf = (x: number, y: number, dx: number, dy: number): number =>
      x + dx < 0 || y + dy < 0 || x + dx >= width || y + dy >= height ? 0 : (elevation[y * width + x] as number) - (elevation[(y + dy) * width + x + dx] as number);
    const stands = (x: number, y: number): boolean => {
      if (x < 0 || y < 0 || x >= width || y >= height || ctx.mask[y * width + x] === 0) return false;
      const across = Math.max(dropOf(x, y, 1, 0), dropOf(x, y, -1, 0));
      const along = Math.max(dropOf(x, y, 0, 1), dropOf(x, y, 0, -1));
      return across >= 1 && along >= 1 && Math.max(across, along) >= 2;
    };
    let samples = 0;
    let collapsedThere = 0;
    for (let t = 0; t < width * height; t++) {
      if (ctx.mask[t] === 0) continue;
      const x = t % width;
      const y = (t - x) / width;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        if (dropOf(x, y, dx, dy) < 2) continue;
        // The two tiles next along this face's line.
        for (const step of [-1, 1]) {
          const ex = dy === 0 ? x : x + step;
          const ey = dy === 0 ? y + step : y;
          if (!stands(ex, ey) || (elevation[ey * width + ex] as number) !== (elevation[t] as number)) continue;
          for (let k = 0; k < 10; k++) {
            // Within 0.45 of the line shared with the end.
            const f = step < 0 ? 0.02 + k * 0.045 : 0.98 - k * 0.045;
            const px = dy === 0 ? x + 0.5 : x + f;
            const pz = dy === 0 ? y + f : y + 0.5;
            samples++;
            if (cliffCollapsed(ctx, x, y, dx, dy, px, pz)) collapsedThere++;
          }
        }
      }
    }
    note(`[faults ${id}] beside standing ends: ${samples} samples, ${collapsedThere} read as collapsed`);
    holdSamples += samples;
    expect(collapsedThere).toBe(0);
  });

  it('no sliver of a ledge: a ledge block under 0.3 m across is drawn at the tile\'s own top', () => {
    // Every point of a 1/30-tile grid over the cut tiles belongs to the block whose seed is nearest. A LEDGE block's points
    // are gathered across tile lines, and its width is the least extent over twelve directions. The rule draws a ledge under
    // 0.4 m across as top; 0.3 m here leaves the grid's own error out.
    const cells = new Map<object, { top: number; xs: number[]; zs: number[] }>();
    for (let t = 0; t < width * height; t++) {
      if (ctx.mask[t] === 0) continue;
      const x = t % width;
      const y = (t - x) / width;
      const near = cliffTile(ctx, x, y).near;
      for (let j = 0; j < 30; j++) {
        for (let i = 0; i < 30; i++) {
          const px = x + (i + 0.5) / 30;
          const pz = y + (j + 0.5) / 30;
          let best: (typeof near)[number] | null = null;
          let bd = Infinity;
          for (const sd of near) {
            const d = (sd.x - px) * (sd.x - px) + (sd.z - pz) * (sd.z - pz);
            if (d < bd) {
              bd = d;
              best = sd;
            }
          }
          if (best === null || !best.ledge || best.bay) continue;
          const cell = cells.get(best) ?? { top: best.top, xs: [], zs: [] };
          cell.xs.push(px);
          cell.zs.push(pz);
          cells.set(best, cell);
        }
      }
    }
    let slivers = 0;
    let low = 0;
    let points = 0;
    for (const cell of cells.values()) {
      let least = Infinity;
      for (let k = 0; k < 12; k++) {
        const ux = Math.cos((k * Math.PI) / 12);
        const uz = Math.sin((k * Math.PI) / 12);
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = 0; i < cell.xs.length; i++) {
          const d = ux * (cell.xs[i] as number) + uz * (cell.zs[i] as number);
          if (d < lo) lo = d;
          if (d > hi) hi = d;
        }
        least = Math.min(least, hi - lo + 1 / 30);
      }
      if (least >= 0.3 * M || cell.xs.length < 4) continue;
      slivers++;
      for (let i = 0; i < cell.xs.length; i++) {
        points++;
        if (cliffHeightAt(ctx, cell.xs[i] as number, cell.zs[i] as number) < cell.top * LEVEL - 0.05 * M) low++;
      }
    }
    note(`[faults ${id}] ${cells.size} ledge blocks, ${slivers} under 0.3 m across; of their ${points} points ${low} stand under the top`);
    sliverBlocks += slivers;
    expect(low).toBe(0);
  });

  it('a seen wall\'s foot is not bare for long: fallen stone or scrub within 0.7 of a tile of it', () => {
    const withPlants = compose({ cliffs: 'blocks', plants: 'clumps' }, id as MapId);
    const todays = new Set(compose(undefined, id as MapId).decor.map((p) => `${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`));
    const added = withPlants.decor.filter((p) => !todays.has(`${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`));
    let long = 0;
    let bare = 0;
    let perThree = Infinity;
    let stonesOnly = 0;
    for (const w of walls) {
      // The stretch of the wall with PLAIN OPEN ground at its foot: no cover, no boulder, no road, no lower rock. Fallen
      // stone and scrub lie on nothing else. `1` is the road's symbol code, a literal.
      let len = 0;
      for (let q = w.from; q <= w.to; q++) {
        const ft = (w.side === 0 ? q : w.line + 1) * width + (w.side === 0 ? w.line + 1 : q);
        // A foot tile in an inner corner is the OTHER wall's (the wall on its west side): the scrub rule gives it to that one, so
        // that two groups never meet as one. It is not this wall's open foot.
        const corner = w.side === 1 && q > 0 && ctx.mask[ft - 1] !== 0 && (elevation[ft - 1] as number) - (elevation[ft] as number) >= 2;
        if (!corner && input.blocked[ft] === 0 && input.cover[ft] === 0 && (input.boulder === null || input.boulder === undefined || input.boulder[ft] === 0) && (input.decor === null || input.decor[ft] === 0)) len++;
      }
      if (len < 2) continue;
      long++;
      const at: number[] = [];
      let stones = 0;
      for (const p of added) {
        const out = w.side === 0 ? p.x - (w.line + 1) : p.z - (w.line + 1);
        const along = w.side === 0 ? p.z : p.x;
        if (out < 0 || out > 0.7 || along < w.from || along >= w.to + 1) continue;
        at.push(along);
        if (p.family === 'rock' || p.family === 'slab') stones++;
      }
      at.sort((p, q) => p - q);
      let groups = 0;
      for (let i = 0; i < at.length; i++) if (i === 0 || (at[i] as number) - (at[i - 1] as number) > 0.35) groups++;
      if (groups === 0) bare++;
      if (stones > 0) stonesOnly++;
      perThree = Math.min(perThree, (groups / len) * 3);
    }
    note(`[faults ${id}] ${long} walls with two tiles or more of open ground at the foot: ${bare} with nothing there, ${stonesOnly} with fallen stone; the fewest groups ${perThree.toFixed(2)} to three tiles`);
    expect(long).toBeGreaterThanOrEqual(2);
    expect(bare).toBe(0);
    expect(perThree).toBeGreaterThanOrEqual(1);
  });

  it('the scrub at a wall\'s foot stands in groups of one to three with gaps, not in a row', () => {
    // Run 8's pictures had an even row of bushes along the cliffs' feet, a hedge: every 0.55 of a tile of wall rolled its own
    // one or two. Read off the placements: bushes 0.6 of a tile apart or less are one group, round a corner too; the gaps
    // are read along each wall line.
    const key = (p: DecorPlacement): string => `${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`;
    const known = new Set([...compose({ cliffs: 'blocks' }, id as MapId).decor, ...compose({ plants: 'clumps' }, id as MapId).decor].map(key));
    const scrub = compose({ cliffs: 'blocks', plants: 'clumps' }, id as MapId).decor.filter((p) => p.family === 'bush' && !known.has(key(p)));
    const lines = new Map<string, number[]>();
    for (const p of scrub) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const here = elevation[ty * width + tx] as number;
      const west = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && (elevation[ty * width + tx - 1] as number) - here >= 2 && p.x - tx >= 0.22 - 1e-9 && p.x - tx <= 0.4 + 1e-9;
      const k = west ? `west of ${tx}` : `north of ${ty}`;
      lines.set(k, [...(lines.get(k) ?? []), west ? p.z : p.x]);
    }
    const sizes = [0, 0, 0, 0, 0];
    const gaps: number[] = [];
    let longest = 0;
    const group = scrub.map(() => -1);
    for (let i = 0; i < scrub.length; i++) {
      if (group[i] !== -1) continue;
      const open = [i];
      group[i] = i;
      let run = 0;
      while (open.length > 0) {
        const at = scrub[open.pop() as number] as DecorPlacement;
        run++;
        for (let j = 0; j < scrub.length; j++) {
          const q = scrub[j] as DecorPlacement;
          if (group[j] !== -1 || Math.hypot(q.x - at.x, q.z - at.z) > 0.6) continue;
          group[j] = i;
          open.push(j);
        }
      }
      longest = Math.max(longest, run);
      sizes[Math.min(4, run)]++;
    }
    // The gaps, from the middle of one group to the middle of the next along a wall line.
    for (const list of lines.values()) {
      list.sort((a, b) => a - b);
      const middles: number[] = [];
      let from = 0;
      for (let i = 1; i <= list.length; i++) {
        if (i < list.length && (list[i] as number) - (list[i - 1] as number) <= 0.6) continue;
        middles.push(((list[from] as number) + (list[i - 1] as number)) / 2);
        from = i;
      }
      for (let i = 1; i < middles.length; i++) if ((middles[i] as number) - (middles[i - 1] as number) < 4) gaps.push((middles[i] as number) - (middles[i - 1] as number));
    }
    // The row stood on a grid of 0.55 of a tile, the length of wall one fan of stones belongs to.
    const onGrid = gaps.filter((d) => Math.abs(d / 0.55 - Math.round(d / 0.55)) * 0.55 <= 0.04).length;
    const groups = (sizes[1] as number) + (sizes[2] as number) + (sizes[3] as number) + (sizes[4] as number);
    gaps.sort((a, b) => a - b);
    const low = gaps[Math.floor(gaps.length * 0.1)] as number;
    const high = gaps[Math.floor(gaps.length * 0.9)] as number;
    note(`[faults ${id}] ${scrub.length} bushes at the cliffs' feet in ${groups} groups: ${sizes[1]} of one, ${sizes[2]} of two, ${sizes[3]} of three, ${sizes[4]} of four or more, the longest ${longest}; ${gaps.length} gaps under 4 tiles from middle to middle, a tenth under ${low.toFixed(2)} and a tenth over ${high.toFixed(2)}, ${onGrid} on the row's grid`);
    scrubPlants += scrub.length;
    expect(groups).toBeGreaterThanOrEqual(10);
    expect(longest).toBeLessThanOrEqual(3);
    // Groups, not single bushes at a spacing: a third of them or more hold two or more.
    expect(((sizes[2] as number) + (sizes[3] as number) + (sizes[4] as number)) / groups).toBeGreaterThanOrEqual(0.33);
    // And the gaps are uneven: the long ones are a third longer than the short ones or more, and they keep to no grid (a
    // gap that fell anywhere would be within 0.04 of the grid one time in seven).
    expect(gaps.length).toBeGreaterThanOrEqual(8);
    expect(high / low).toBeGreaterThanOrEqual(1.3);
    expect(onGrid / gaps.length).toBeLessThanOrEqual(0.4);
  });

  it('a ground mark lies on the floor in front of a set-back face, and stays hidden in the rock', () => {
    // A mark's vertex stands 0.01 over the height it samples and its sag lift is capped at 0.08 (`MARK_EPSILON`,
    // `DECAL_LIFT_CAP`, restated). Under a blocked tile that height is the smooth field the open ground round it fills in.
    let floor = 0;
    let buried = 0;
    let rock = 0;
    let shows = 0;
    let raised = 0;
    let worst = 0;
    let off = 0;
    for (let t = 0; t < width * height; t++) {
      if (ctx.mask[t] === 0) continue;
      const x = t % width;
      const y = (t - x) / width;
      const top = (elevation[t] as number) * LEVEL;
      for (let j = 0; j < 12; j++) {
        for (let i = 0; i < 12; i++) {
          const px = x + (i + 0.5) / 12;
          const pz = y + (j + 0.5) / 12;
          const drawn = drawnAt(t, px, pz, false);
          if (drawn === null) continue;
          const under = smoothWorldY(surface, px, pz);
          const got = cliffFloorY(ctx, px, pz);
          if (got !== null) {
            // The floor's own height, as drawn: the mark lies a hair over it. (The floor is drawn in flat triangles over a
            // curved field, so the two differ by a few millimetres; at a floor's very edge the point is the next block's
            // bevel.)
            floor++;
            worst = Math.max(worst, Math.abs(got - drawn));
            if (Math.abs(got - drawn) >= 1e-4) off++;
            if (under + 0.01 < drawn) buried++;
            continue;
          }
          // Rock: the mark keeps the field under the tile, sunk where a ledge stands lower than that; the rock covers it even
          // at its full lift. (Before: `raised` counts where the field alone would have shown through.)
          const at = cliffMarkY(ctx, px, pz, under);
          expect(at).not.toBeNull();
          expect(at as number).toBeLessThanOrEqual(under + 1e-12);
          if (drawn < top - 0.3 * LEVEL && drawn < under + 0.09) raised++;
          if (drawn < (at as number) + 0.09) shows++;
          rock++;
        }
      }
    }
    note(`[faults ${id}] marks: ${floor} floor points (${buried} of them over the field a mark used to take), ${rock} rock points, ${shows} where a mark would show through (${raised} with the field alone); the floor's height off the drawn one by ${worst.toExponential(1)} at the most`);
    expect(floor).toBeGreaterThan(200);
    // Under the 0.01 a mark stands over its height, at all but a few edge points.
    expect(off).toBe(0);
    expect(worst).toBeLessThan(1e-4);
    // The fault this answers: over most of a floor the old height lay under it, so a crater stopped on the tile's line.
    expect(buried / floor).toBeGreaterThan(0.5);
    expect(rock).toBeGreaterThan(2000);
    expect(shows / rock).toBeLessThan(0.002);
  });

  it('the stone at a wall\'s end is no step: on the open tile, flat on the ground, under 0.3 m', () => {
    // The tallest `rock` model is 0.55 m and the thickest `slab` 0.28 m at scale 1 (measured from art/meshes/decor).
    const tallOf: Record<string, number> = { rock: 0.55, slab: 0.28 };
    const here = compose({ cliffs: 'blocks' }, id as MapId);
    const todays = new Set(compose(undefined, id as MapId).decor.map((p) => `${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`));
    const added = here.decor.filter((p) => (p.family === 'rock' || p.family === 'slab') && !todays.has(`${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`));
    let found = 0;
    let tallest = 0;
    for (const p of added) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      if (ctx.mask[ty * width + tx] !== 0) continue;
      // The stone of an end: within 0.7 of a tile east or south of an end tile, as an end is told in the test below.
      const isEnd = (x: number, y: number): boolean => {
        if (x < 0 || y < 0 || ctx.mask[y * width + x] === 0) return false;
        const top = elevation[y * width + x] as number;
        const drop = (dx: number, dy: number): number => (x + dx < 0 || y + dy < 0 || x + dx >= width || y + dy >= height ? 0 : top - (elevation[(y + dy) * width + x + dx] as number));
        const across = Math.max(drop(1, 0), drop(-1, 0));
        const along = Math.max(drop(0, 1), drop(0, -1));
        return across >= 1 && along >= 1 && Math.max(across, along) >= 2;
      };
      const west = isEnd(tx - 1, ty) && p.x - tx <= 0.7 && (elevation[ty * width + tx - 1] as number) - (elevation[ty * width + tx] as number) >= 1;
      const north = isEnd(tx, ty - 1) && p.z - ty <= 0.7 && (elevation[(ty - 1) * width + tx] as number) - (elevation[ty * width + tx] as number) >= 1;
      if (!west && !north) continue;
      found++;
      expect(input.blocked[ty * width + tx]).toBe(0);
      expect(p.y - surfaceWorldY(surface, p.x, p.z)).toBeLessThanOrEqual(1e-9);
      tallest = Math.max(tallest, (tallOf[p.family] as number) * p.scale);
    }
    note(`[faults ${id}] ${found} stones at wall ends, the tallest ${tallest.toFixed(3)} m`);
    expect(tallest).toBeLessThan(0.3);
    endStones += found;
  });

  it('a wall\'s end is no way up: every block of an end tile stands 1.2 m or more over the lower ground, and at the tile\'s own top', () => {
    let ends = 0;
    let least = Infinity;
    let rockSamples = 0;
    let atTop = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const t = y * width + x;
        if (ctx.mask[t] === 0) continue;
        const top = elevation[t] as number;
        // An end: it drops on two sides that meet, on one of them by two levels or more.
        const drop = (dx: number, dy: number): number => {
          const nx = x + dx;
          const ny = y + dy;
          return nx < 0 || ny < 0 || nx >= width || ny >= height ? 0 : top - (elevation[ny * width + nx] as number);
        };
        const across = Math.max(drop(1, 0), drop(-1, 0));
        const along = Math.max(drop(0, 1), drop(0, -1));
        if (across < 1 || along < 1 || Math.max(across, along) < 2) continue;
        ends++;
        const lower = (top - Math.max(across, along)) * LEVEL;
        for (let j = 0; j < 20; j++) {
          for (let i = 0; i < 20; i++) {
            const px = x + (i + 0.5) / 20;
            const pz = y + (j + 0.5) / 20;
            const h = drawnAt(t, px, pz, false);
            if (h === null) continue;
            // The floor in front of a set-back face is the ground's own, drawn at the nearest dropping side's line.
            let floor = false;
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
              if (drop(dx, dy) < 1) continue;
              const gx = dx > 0 ? x + 1.02 : dx < 0 ? x - 0.02 : px;
              const gz = dy > 0 ? y + 1.02 : dy < 0 ? y - 0.02 : pz;
              if (h <= Math.max(groundAt(gx, gz), (top - drop(dx, dy)) * LEVEL) + 0.45 * LEVEL) floor = true;
            }
            if (floor) continue;
            rockSamples++;
            least = Math.min(least, (h - lower) / M);
            if (h >= top * LEVEL - 0.05 * M) atTop++;
          }
        }
      }
    }
    note(`[faults ${id}] ${ends} wall ends; the lowest block top ${least.toFixed(2)} m over the lower ground; ${((atTop / rockSamples) * 100).toFixed(1)}% of their rock at the tile's own top`);
    expect(ends).toBeGreaterThanOrEqual(5);
    expect(least).toBeGreaterThanOrEqual(1.2);
    // No stair: but for the bevels at a block's edges, an end tile's rock is all at one height.
    expect(atTop / rockSamples).toBeGreaterThan(0.9);
  });

  it('no ledge lies in a pit or in a box under the rim: none has taller rock between it and its drop, none has it on both sides', () => {
    // Run 9's black holes in the rim. Literals: a wall is rock a quarter of a level (19 cm) or more over the ledge; the walk
    // to the drop goes 0.04 of a tile a step; a box is a ledge within a level of its tile's top with a wall within a quarter
    // of a tile on both sides along the face. A bay's floor is open ground, and ends a walk.
    const WALL = 0.25;
    const STEP = 0.04;
    const FLANK = 0.25;
    let walked = 0;
    let pits = 0;
    let boxes = 0;
    const where: string[] = [];
    for (let t = 0; t < width * height; t++) {
      if (ctx.mask[t] === 0) continue;
      const x = t % width;
      const y = (t - x) / width;
      const top = elevation[t] as number;
      const round: CliffSeed[] = [];
      const keys = new Set<number>();
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const nt = ny * width + nx;
          if (ctx.mask[nt] === 0 || (elevation[nt] as number) !== top) continue;
          for (const q of cliffSeeds(ctx, nx, ny)) {
            if (q.tile !== nt || keys.has(q.key)) continue;
            keys.add(q.key);
            round.push(q);
          }
        }
      }
      const nearest = (px: number, pz: number): CliffSeed | null => {
        let best: CliffSeed | null = null;
        let bd = Infinity;
        for (const q of round) {
          const d = (q.x - px) * (q.x - px) + (q.z - pz) * (q.z - pz);
          if (d < bd) {
            bd = d;
            best = q;
          }
        }
        return best;
      };
      for (const s of round) {
        if (s.tile !== t || s.bay || s.level >= top) continue;
        // The straight way to the nearest drop line.
        let reach = Infinity;
        let wx = 0;
        let wz = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            if (top - (elevation[ny * width + nx] as number) < 1) continue;
            const ddx = dx < 0 ? s.x - x : dx > 0 ? x + 1 - s.x : 0;
            const ddz = dy < 0 ? s.z - y : dy > 0 ? y + 1 - s.z : 0;
            const d = Math.hypot(ddx, ddz);
            if (d < reach) {
              reach = d;
              wx = dx * ddx;
              wz = dy * ddz;
            }
          }
        }
        if (!(reach < Infinity) || reach < 1e-9) continue;
        walked++;
        let tallest = -Infinity;
        for (let at = STEP; at < reach; at += STEP) {
          const q = nearest(s.x + (wx / reach) * at, s.z + (wz / reach) * at);
          if (q === null || q === s) continue;
          if (q.bay) break;
          tallest = Math.max(tallest, q.level);
        }
        if (tallest >= s.level + WALL) {
          pits++;
          if (where.length < 8) where.push(`pit ${s.x.toFixed(2)},${s.z.toFixed(2)} at ${s.level.toFixed(2)} behind ${tallest.toFixed(2)}`);
        }
        if (s.level <= top - 1) continue;
        let walls = 0;
        for (const side of [1, -1]) {
          for (let at = STEP; at <= FLANK; at += STEP) {
            const px = s.x - (side * wz * at) / reach;
            const pz = s.z + (side * wx * at) / reach;
            if (Math.floor(px) !== x || Math.floor(pz) !== y) {
              // Past the tile's own side: rock of this level or more is a wall, lower ground is open.
              if (px < 0 || pz < 0 || px >= width || pz >= height) break;
              const nt = Math.floor(pz) * width + Math.floor(px);
              if (ctx.mask[nt] === 0 || (elevation[nt] as number) !== top) {
                if ((elevation[nt] as number) >= top && (ctx.mask[nt] === 0 || (elevation[nt] as number) > top)) walls++;
                break;
              }
            }
            const q = nearest(px, pz);
            if (q === null || q === s) continue;
            if (q.bay) break;
            if (q.level >= s.level + WALL) {
              walls++;
              break;
            }
          }
        }
        if (walls === 2) {
          boxes++;
          if (where.length < 8) where.push(`box ${s.x.toFixed(2)},${s.z.toFixed(2)} at ${s.level.toFixed(2)}`);
        }
      }
    }
    note(`[faults ${id}] ${walked} ledges walked to their drop: ${pits} in a pit, ${boxes} in a box under the rim (${where.join('; ')})`);
    ledgesWalked += walked;
    expect(pits).toBe(0);
    expect(boxes).toBe(0);
  });

  it('the camera sees no hole in the cut rock: every sight line through a cut tile meets something drawn, at zoom 2.2 on a 2x screen', () => {
    // A software camera, its numbers literals: the game looks from the south-east at 30 degrees above the ground, so a point
    // lands at (x - z) / sqrt 2 across and y cos 30 - (x + z) sin 30 / sqrt 2 up. 200 px a world unit is zoom 2.2 at a device
    // pixel ratio of 2 (a tile is 45.25 px along that axis at zoom 1). Every triangle of the ground near a cut tile is filled
    // into a coverage picture, grown by a `grace` so two triangles that share an edge leave no crack of their own; then
    // every pixel inside the tile's own outline (its square, from the lowest ground beside it up to its top) must be covered.
    // The ground is drawn two-sided, so any triangle on the sight line counts. A sight line through the rock that meets
    // nothing shows the dark behind the map: the black wedge between two faces that lean by different amounts.
    // Twice: with half a pixel's grace nothing is open (no hole a pixel wide), and with a twentieth of a pixel's, which also
    // counts a crack under a pixel wide wherever a pixel's centre falls in it, a few stray pixels and no line of them.
    const look = (grace: number): { tiles: number; open: number; worst: number; where: string[] } => sightHoles(ground, ctx.mask, elevation, width, height, grace);
    const wide = look(0.5);
    const fine = look(0.05);
    note(`[faults ${id}] sight lines through ${wide.tiles} cut tiles at 200 px a unit: ${wide.open} open pixels with half a pixel's grace (${wide.where.join(' ')}); ${fine.open} with a twentieth's, the worst tile ${fine.worst} (${fine.where.join(' ')})`);
    sightTiles += wide.tiles;
    expect(wide.open).toBe(0);
    // Measured after the fix: 11, 11, 10 and 4 on the four maps (166, 76, 186 and 362 tiles), the worst tile 4. Before it
    // Tel Marum alone had 21,469 with half a pixel's grace, 832 on one tile.
    expect(fine.open).toBeLessThanOrEqual(20);
    expect(fine.worst).toBeLessThanOrEqual(6);
  }, 240_000);
});

/**
 * A RIB (run 12): a cliff one tile wide, dropping on two opposite sides. Each side cut it for itself, into two rows of
 * blocks with their own ledges and set-backs, and tel_marum_2's long ridges read as rows of fence posts. A rib is cut as
 * one body. The ribs are found here from the map's own heights, never asked of the code under test.
 */
let ribSections = 0;
describe.each([
  ['tel_marum', 0],
  // Row 17's one-tile ridge is a smooth summit (a crown), never cut: no rib.
  ['tel_marum_1', 0],
  ['tel_marum_2', 95],
  ['tel_marum_3', 5],
] as const)('GH-3187 land.cliffs on %s: a ridge one tile wide is one rib of rock, not a row of posts', (id, RIBS) => {
  const RIB_FACE = '#B8A182';
  const { input, tones } = compose({ cliffs: 'blocks' }, id as MapId);
  const { width, height } = input;
  const surface = buildTerrainSurface(input);
  const ctx = cliffContext(input, surface);
  if (ctx === null) throw new Error(`${id} has no cliff tile with its cliffs cut`);
  const g = buildGroundTiled(input, { ...tones, ribFace: RIB_FACE }, BG);
  const plainFaces = buildGroundTiled(input, tones, BG);
  const elevation = input.elevation as Uint8Array;
  const lvl = (x: number, y: number): number => (x < 0 || y < 0 || x >= width || y >= height ? Infinity : (elevation[y * width + x] as number));
  /** 1: the rib runs east-west (it drops north and south); 2: north-south; 0: no rib. */
  const ribOf = (x: number, y: number): 0 | 1 | 2 => {
    if (ctx.mask[y * width + x] === 0) return 0;
    const top = lvl(x, y);
    if (top - lvl(x, y - 1) >= 1 && top - lvl(x, y + 1) >= 1) return 1;
    if (top - lvl(x - 1, y) >= 1 && top - lvl(x + 1, y) >= 1) return 2;
    return 0;
  };
  const ribs: { x: number; y: number; way: 1 | 2 }[] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (ribOf(x, y) !== 0) ribs.push({ x, y, way: ribOf(x, y) as 1 | 2 });
  /** One cut across the rib at `along`: the share of its width that is rock, and the highest and lowest rock top. */
  const section = (r: { x: number; y: number; way: 1 | 2 }, along: number): { wide: number; lo: number; hi: number } => {
    const top = lvl(r.x, r.y);
    const feet = r.way === 1 ? [lvl(r.x, r.y - 1), lvl(r.x, r.y + 1)] : [lvl(r.x - 1, r.y), lvl(r.x + 1, r.y)];
    const need = (Math.max(...feet.filter((f) => f < top)) + 0.4) * LEVEL;
    let rock = 0;
    let lo = Infinity;
    let hi = -Infinity;
    const N = 40;
    for (let k = 0; k < N; k++) {
      const d = (k + 0.5) / N;
      const h = drawnOn(g, r.y * width + r.x, r.way === 1 ? along : r.x + d, r.way === 1 ? r.y + d : along);
      if (h === null || h < need) continue;
      rock++;
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
    return { wide: rock / N, lo, hi };
  };
  const sections = ribs.flatMap((r) => [0.125, 0.375, 0.625, 0.875].map((f) => ({ r, s: section(r, (r.way === 1 ? r.x : r.y) + f) })));
  ribSections += sections.length;

  it('finds them: every cut tile that drops on two opposite sides, and the builder agrees tile for tile', () => {
    expect(ribs.length).toBe(RIBS);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) expect(cliffRib(ctx, x, y)).toBe(ribOf(x, y));
  });

  it('the top is one bed across the rib: the two sides\' blocks lie within 0.25 m of each other on nine cuts in ten', () => {
    if (ribs.length === 0) return;
    const spread = sections.filter(({ s }) => s.wide > 0).map(({ s }) => (s.hi - s.lo) / M3).sort((a, b) => a - b);
    const p90 = spread[Math.floor(spread.length * 0.9)] as number;
    note(`[rib ${id}] ${sections.length} cuts across ${ribs.length} rib tiles; the top's spread across one cut: median ${(spread[spread.length >> 1] as number).toFixed(2)} m, nine in ten under ${p90.toFixed(2)} m, the most ${(spread[spread.length - 1] as number).toFixed(2)} m`);
    expect(p90).toBeLessThanOrEqual(0.25);
  });

  it('it keeps its width: rock over a third of the tile on every cut, and over half of it on nine cuts in ten', () => {
    if (ribs.length === 0) return;
    const wide = sections.map(({ s }) => s.wide).sort((a, b) => a - b);
    note(`[rib ${id}] the rock's share of the rib's width: the least ${(wide[0] as number).toFixed(2)}, a tenth under ${(wide[Math.floor(wide.length * 0.1)] as number).toFixed(2)}, median ${(wide[wide.length >> 1] as number).toFixed(2)}`);
    expect(wide[0] as number).toBeGreaterThanOrEqual(0.34);
    expect(wide[Math.floor(wide.length * 0.1)] as number).toBeGreaterThanOrEqual(0.5);
  });

  it('fewer and wider blocks: a rib tile is cut into six rock blocks at the most on average, where it was eight (thirteen on tel_marum_3)', () => {
    if (ribs.length === 0) return;
    let blocks = 0;
    for (const r of ribs) blocks += cliffSeeds(ctx, r.x, r.y).filter((b) => !b.bay).length;
    note(`[rib ${id}] ${(blocks / ribs.length).toFixed(2)} rock blocks a rib tile`);
    expect(blocks / ribs.length).toBeLessThanOrEqual(6);
  });

  it('the top rises and falls along it in beds: a rib of six tiles or more lies on two to four levels, none more than 0.7 m under the tile\'s own', () => {
    // A run of rib tiles in one row or column, of one level.
    const runs = new Map<string, { r: { x: number; y: number; way: 1 | 2 }; s: { wide: number; lo: number; hi: number } }[]>();
    for (const e of sections) {
      const key = `${e.r.way}:${e.r.way === 1 ? e.r.y : e.r.x}:${lvl(e.r.x, e.r.y)}`;
      runs.set(key, [...(runs.get(key) ?? []), e]);
    }
    let long = 0;
    for (const [key, list] of runs) {
      if (list.length < 24) continue;
      long++;
      const top = lvl((list[0] as (typeof list)[number]).r.x, (list[0] as (typeof list)[number]).r.y) * LEVEL;
      // How far under the tile's own top each cut's highest rock lies, in metres; two within 0.12 m are one bed (a block's
      // top is tilted a few degrees).
      const under = list.filter(({ s }) => s.wide > 0).map(({ s }) => (top - s.hi) / M3).sort((a, b) => a - b);
      const beds: number[] = [];
      for (const u of under) if (beds.length === 0 || u - (beds[beds.length - 1] as number) > 0.12) beds.push(u);
      note(`[rib ${id}] the rib ${key}: ${list.length / 4} tiles, its top ${beds.map((b) => b.toFixed(2)).join(', ')} m under the tile's own`);
      expect(beds.length).toBeGreaterThanOrEqual(2);
      expect(beds.length).toBeLessThanOrEqual(4);
      expect(under[under.length - 1] as number).toBeLessThanOrEqual(0.7);
    }
    note(`[rib ${id}] ${long} ribs of six tiles or more`);
    expect(long).toBe(id === 'tel_marum_2' ? RIB_RUNS_TEL_MARUM_2 : 0);
  });

  it('its faces are the tone the app names, every other cut tile\'s are untouched, and with no tone named nothing moves', () => {
    const C = g.mesh.colors;
    const W = g.mesh.wallAlbedo as Float32Array;
    const rgb = (v: number): string => [C[v * 3], C[v * 3 + 1], C[v * 3 + 2]].map((c) => Math.round((c as number) * 255)).join(',');
    let ribFaces = 0;
    let ribToned = 0;
    let otherFaces = 0;
    for (let t = 0; t < width * height; t++) {
      const rib = ctx.mask[t] !== 0 && ribOf(t % width, Math.floor(t / width)) !== 0;
      for (let v = g.vertexStart[t] as number; v < (g.vertexStart[t + 1] as number); v++) {
        // limestone.4, on a rib alone: its faces, and the caps and cheeks that close them (drawn as tops).
        if (rgb(v) === '184,161,130') {
          expect(rib).toBe(true);
          ribToned++;
        }
        if (ctx.mask[t] === 0 || (W[v] as number) < 0) continue;
        // Every face of a rib; karst.2, the top's own tone, on every other cut tile's.
        expect(rgb(v)).toBe(rib ? '184,161,130' : '138,133,122');
        if (rib) ribFaces++;
        else otherFaces++;
      }
    }
    expect(otherFaces).toBeGreaterThan(1000);
    if (ribs.length > 0) expect(ribFaces).toBeGreaterThan(ribs.length * 8);
    else expect(ribToned).toBe(0);
    // The same build but for the colour of those vertices.
    expect(plainFaces.mesh.positions).toEqual(g.mesh.positions);
    const D = plainFaces.mesh.colors;
    let moved = 0;
    for (let v = 0; v < W.length; v++) if (D[v * 3] !== C[v * 3] || D[v * 3 + 1] !== C[v * 3 + 1] || D[v * 3 + 2] !== C[v * 3 + 2]) moved++;
    expect(moved).toBe(ribToned);
  });

  it('draws fewer triangles than the two rows of posts did, and on a map with no rib exactly as many', () => {
    const triangles = g.mesh.indices.length / 3;
    note(`[rib ${id}] the ground with its cliffs cut: ${triangles} triangles`);
    if (ribs.length === 0) expect(triangles).toBe(GROUND_TRIANGLES_BEFORE_RIBS[id]);
    else expect(triangles).toBeLessThan(GROUND_TRIANGLES_BEFORE_RIBS[id] as number);
  });
});

/**
 * THE RIB TRIAL (run 13; the app's sandbox flag `&rib=a|b`, `land-rib-flag.ts`). Run 13's rib read as a palisade at play
 * zoom: many vertical joints at even spacing, two rock colours, a dead straight top. Two other ways to draw it are built
 * for the lead to choose from, both off unless the flag asks: `a`, bedded limestone; `b`, the smooth summit a short ridge
 * already is. Read on tel_marum_2, whose ridges are the ones in the picture. The numbers are literals.
 */
describe('GH-3187 the rib trial on tel_marum_2: bedded limestone (a) and the smooth summit (b), both off unless asked', () => {
  const ID = 'tel_marum_2' as MapId;
  const RIB_FACE = '#B8A182';
  const shipped = compose({ cliffs: 'blocks' }, ID);
  const beds = compose({ cliffs: 'blocks' }, ID, 'high', 'beds');
  const smooth = compose({ cliffs: 'blocks' }, ID, 'high', 'smooth');
  const { width, height } = shipped.input;
  const elevation = shipped.input.elevation as Uint8Array;
  const lvl = (x: number, y: number): number => (x < 0 || y < 0 || x >= width || y >= height ? Infinity : (elevation[y * width + x] as number));
  const shippedCtx = cliffContext(shipped.input, buildTerrainSurface(shipped.input));
  if (shippedCtx === null) throw new Error('tel_marum_2 has no cliff tile with its cliffs cut');
  /** 1: the rib runs east-west; 2: north-south; 0: none. A cut tile, and from the map's own heights. */
  const ribOf = (x: number, y: number): 0 | 1 | 2 => {
    if (x < 0 || y < 0 || x >= width || y >= height || shippedCtx.mask[y * width + x] === 0) return 0;
    const top = lvl(x, y);
    if (top - lvl(x, y - 1) >= 1 && top - lvl(x, y + 1) >= 1) return 1;
    if (top - lvl(x - 1, y) >= 1 && top - lvl(x + 1, y) >= 1) return 2;
    return 0;
  };
  /** A wall's end that stands: it drops on two sides that meet, one of them by two levels. Such a tile is cut as before. */
  const stands = (x: number, y: number): boolean => {
    const top = lvl(x, y);
    const d = [top - lvl(x + 1, y), top - lvl(x - 1, y), top - lvl(x, y + 1), top - lvl(x, y - 1)];
    return ((d[0] as number) >= 1 || (d[1] as number) >= 1) && ((d[2] as number) >= 1 || (d[3] as number) >= 1) && Math.max(...d.filter((v) => Number.isFinite(v))) >= 2;
  };
  const bedded = (x: number, y: number): boolean => ribOf(x, y) !== 0 && !stands(x, y);
  const bedsGround = buildGroundTiled(beds.input, { ...beds.tones, ribFace: RIB_FACE }, BG);
  const shippedGround = buildGroundTiled(shipped.input, { ...shipped.tones, ribFace: RIB_FACE }, BG);
  const smoothGround = buildGroundTiled(smooth.input, { ...smooth.tones, ribFace: RIB_FACE }, BG);
  const ribs: { x: number; y: number; way: 1 | 2 }[] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (bedded(x, y)) ribs.push({ x, y, way: ribOf(x, y) as 1 | 2 });
  /** The drawn top of rib tile `r` at `along` it and `d` of its width from its far side. */
  const topAt = (g: ReturnType<typeof buildGroundTiled>, r: { x: number; y: number; way: 1 | 2 }, along: number, d: number): number | null =>
    drawnOn(g, r.y * width + r.x, r.way === 1 ? along : r.x + d, r.way === 1 ? r.y + d : along);
  /** The runs of bedded tiles, each a straight stretch of one rib. */
  const runs: { way: 1 | 2; row: number; from: number; to: number }[] = [];
  for (const r of ribs) {
    const at = r.way === 1 ? r.x : r.y;
    const row = r.way === 1 ? r.y : r.x;
    const joined = runs.find((q) => q.way === r.way && q.row === row && q.to === at);
    if (joined !== undefined) joined.to = at + 1;
    else runs.push({ way: r.way, row, from: at, to: at + 1 });
  }
  /**
   * Where the bed at `d` across the run steps, read off the drawn ground every twentieth of a tile. The quarter of a tile
   * at each end of a run is not read: rock cut the old way stands beside it, and its blocks reach that far in.
   */
  const breaksOf = (run: { way: 1 | 2; row: number; from: number; to: number }, d: number): number[] => {
    const out: number[] = [];
    let before: number | null = null;
    for (let k = 0; k < (run.to - run.from) * 20; k++) {
      const along = run.from + (k + 0.5) / 20;
      if (along < run.from + 0.25 || along > run.to - 0.25) continue;
      const tile = { x: run.way === 1 ? Math.floor(along) : run.row, y: run.way === 1 ? run.row : Math.floor(along), way: run.way };
      const h = topAt(bedsGround, tile, along, d);
      if (h === null) continue;
      if (before !== null && Math.abs(h - before) > 0.02) out.push(along);
      before = h;
    }
    return out;
  };

  it('off the flag nothing is asked of the builder, and on a map with no rib the bedded build is the shipped one', () => {
    expect('ribs' in shipped.input).toBe(false);
    expect(beds.input.ribs).toBe('beds');
    expect(smooth.input.ribs).toBe('smooth');
    const plain = compose({ cliffs: 'blocks' }, 'tel_marum' as MapId);
    const asked = compose({ cliffs: 'blocks' }, 'tel_marum' as MapId, 'high', 'beds');
    const a = buildGroundTiled(plain.input, plain.tones, BG);
    const b = buildGroundTiled(asked.input, asked.tones, BG);
    expect(b.mesh.positions).toEqual(a.mesh.positions);
    expect(b.mesh.colors).toEqual(a.mesh.colors);
    expect(asked.decor).toEqual(plain.decor);
  });

  it('a: finds its ribs, eighty tiles or more in runs of two tiles or more', () => {
    note(`[rib trial] ${ribs.length} bedded tiles in ${runs.length} runs: ${runs.map((r) => `${r.way === 1 ? 'row' : 'col'} ${r.row} ${r.from}-${r.to - 1}`).join(', ')}`);
    expect(ribs.length).toBeGreaterThanOrEqual(70);
    expect(ribs.length).toBeLessThanOrEqual(95);
  });

  it('a: across the rib the rock steps down towards the camera and never up: a crest and one or two ledges, on bedding planes', () => {
    // The planes the beds part on, from level 0 up: courses of 0.46, 0.3, 0.66, 0.22, 0.52 and 0.36 of a level, repeating.
    const COURSES = [0.46, 0.3, 0.66, 0.22, 0.52, 0.36];
    const planes: number[] = [0];
    while ((planes[planes.length - 1] as number) < 10) planes.push((planes[planes.length - 1] as number) + (COURSES[(planes.length - 1) % COURSES.length] as number));
    const onPlane = (levels: number): boolean => planes.some((p) => Math.abs(p - levels) < 0.01);
    let sections = 0;
    let stepped = 0;
    let three = 0;
    for (const r of ribs) {
      const top = lvl(r.x, r.y);
      const seen = r.way === 1 ? lvl(r.x, r.y + 1) : lvl(r.x + 1, r.y);
      for (const f of [0.125, 0.375, 0.625, 0.875]) {
        const along = (r.way === 1 ? r.x : r.y) + f;
        // The quarter of a tile beside rock that is cut the old way holds that rock's blocks too: not read.
        const side = f < 0.5 ? -1 : 1;
        const nx = r.way === 1 ? r.x + side : r.x;
        const ny = r.way === 1 ? r.y : r.y + side;
        if ((f < 0.25 || f > 0.75) && nx >= 0 && ny >= 0 && nx < width && ny < height && shippedCtx.mask[ny * width + nx] !== 0 && !bedded(nx, ny)) continue;
        const hs: number[] = [];
        for (let k = 0; k < 40; k++) {
          const h = topAt(bedsGround, r, along, (k + 0.5) / 40);
          if (h !== null && h > (seen + 0.4) * LEVEL) hs.push(h);
        }
        expect(hs.length, `rock across ${r.x},${r.y} at ${along}`).toBeGreaterThanOrEqual(36);
        const levels: number[] = [];
        for (let k = 0; k < hs.length; k++) {
          const l = (hs[k] as number) / LEVEL;
          // Never up towards the camera, but for the worn edge of a block (a bevel falls a few centimetres).
          if (k > 0) expect(l, `${r.x},${r.y} at ${along}`).toBeLessThanOrEqual((hs[k - 1] as number) / LEVEL + 0.02);
          if (levels.every((q) => Math.abs(q - l) > 0.12)) levels.push(l);
        }
        // The first face stands 1.5 levels (1.15 m) or more: no step a man can take.
        expect(Math.min(...levels), `${r.x},${r.y} at ${along}`).toBeGreaterThanOrEqual(seen + 1.5 - 0.12);
        expect(Math.max(...levels)).toBeLessThanOrEqual(top + 1e-4);
        expect(levels.length).toBeLessThanOrEqual(3);
        for (const l of levels) if (l < top - 0.12) expect(onPlane(l) || planes.some((p) => Math.abs(p - l) < 0.12), `${l} at ${r.x},${r.y}`).toBe(true);
        sections++;
        if (levels.length >= 2) stepped++;
        if (levels.length === 3) three++;
      }
    }
    note(`[rib trial] ${sections} cuts across the bedded ribs: ${stepped} show a ledge, ${three} show two`);
    expect(sections).toBeGreaterThanOrEqual(ribs.length * 4 - 24);
    // Most of the rib shows a ledge, and a good part of it two.
    expect(stepped / sections).toBeGreaterThan(0.8);
    expect(three / sections).toBeGreaterThan(0.3);
  });

  it('a: a ledge runs unbroken for tiles: a bed breaks every three or four tiles and never twice within 1.9, at uneven distances', () => {
    // The lower ledge is read at 0.97 of the rib's width, the upper at 0.62 and the crest at 0.2.
    const read = ([['lower ledge', 0.97], ['upper ledge', 0.62], ['crest', 0.2]] as const).map(([name, d]) => {
      let breaks = 0;
      let tiles = 0;
      const gaps: number[] = [];
      for (const run of runs) {
        if (run.to - run.from < 2) continue;
        const at = breaksOf(run, d);
        breaks += at.length;
        tiles += run.to - run.from;
        for (let k = 1; k < at.length; k++) gaps.push((at[k] as number) - (at[k - 1] as number));
      }
      const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const spread = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) * (b - mean), 0) / gaps.length);
      note(`[rib trial] ${name}: ${breaks} breaks over ${tiles} tiles; gaps ${Math.min(...gaps).toFixed(2)} to ${Math.max(...gaps).toFixed(2)}, mean ${mean.toFixed(2)}, spread ${spread.toFixed(2)}`);
      return { name, breaks, tiles, least: Math.min(...gaps), mean, spread };
    });
    for (const { name, breaks, tiles, least, mean, spread } of read) {
      // A segment is 2 to 6 tiles, and a break falls at the joint of two blocks, a tenth of a tile or so off its end. The
      // shipped rib had a joint every 0.4 of a tile.
      expect(least, name).toBeGreaterThanOrEqual(1.9);
      expect(mean, name).toBeGreaterThanOrEqual(2.5);
      expect(mean, name).toBeLessThanOrEqual(6);
      expect(breaks / tiles, name).toBeLessThanOrEqual(0.25);
      expect(breaks / tiles, name).toBeGreaterThanOrEqual(0.08);
      // Uneven: the distances are not one distance.
      expect(spread / mean, name).toBeGreaterThan(0.2);
    }
  });

  it('a: its faces are every other cliff\'s tone, whatever tone the shipped rib is given', () => {
    const C = bedsGround.mesh.colors;
    const W = bedsGround.mesh.wallAlbedo as Float32Array;
    const rgb = (g: ReturnType<typeof buildGroundTiled>, v: number): string => [g.mesh.colors[v * 3], g.mesh.colors[v * 3 + 1], g.mesh.colors[v * 3 + 2]].map((c) => Math.round((c as number) * 255)).join(',');
    let faces = 0;
    for (let v = 0; v < W.length; v++) expect(rgb(bedsGround, v)).not.toBe('184,161,130');
    for (const r of ribs) {
      const t = r.y * width + r.x;
      for (let v = bedsGround.vertexStart[t] as number; v < (bedsGround.vertexStart[t + 1] as number); v++) {
        if ((W[v] as number) < 0) continue;
        expect(rgb(bedsGround, v)).toBe('138,133,122');
        faces++;
      }
    }
    expect(C.length).toBeGreaterThan(0);
    expect(faces).toBeGreaterThan(ribs.length * 8);
    // The shipped rib does take the named tone: the two builds differ in this.
    let toned = 0;
    for (let v = 0; v < (shippedGround.mesh.wallAlbedo as Float32Array).length; v++) if (rgb(shippedGround, v) === '184,161,130') toned++;
    expect(toned).toBeGreaterThan(ribs.length * 8);
  });

  it('a: one ledge has one face: a face that stands across the rib is drawn at a break alone, on under half the tiles', () => {
    const P = bedsGround.mesh.positions;
    const I = bedsGround.mesh.indices;
    const W = bedsGround.mesh.wallAlbedo as Float32Array;
    let withAcross = 0;
    for (const r of ribs) {
      const t = r.y * width + r.x;
      let across = 0;
      for (let k = bedsGround.indexStart[t] as number; k < (bedsGround.indexStart[t + 1] as number); k += 3) {
        const a = I[k] as number;
        const b = I[k + 1] as number;
        const c = I[k + 2] as number;
        if ((W[a] as number) < 0) continue;
        // The triangle's normal, along the ground: a face across the rib looks along it.
        const ux = (P[b * 3] as number) - (P[a * 3] as number), uy = (P[b * 3 + 1] as number) - (P[a * 3 + 1] as number), uz = (P[b * 3 + 2] as number) - (P[a * 3 + 2] as number);
        const vx = (P[c * 3] as number) - (P[a * 3] as number), vy = (P[c * 3 + 1] as number) - (P[a * 3 + 1] as number), vz = (P[c * 3 + 2] as number) - (P[a * 3 + 2] as number);
        const nx = uy * vz - uz * vy;
        const nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, uz * vx - ux * vz, nz);
        // Over a hand's breadth of a square metre: a sliver that closes a corner is not a face.
        if (nl / 2 < 0.004) continue;
        if (Math.abs(r.way === 1 ? nx : nz) / nl > 0.9) across++;
      }
      if (across > 0) withAcross++;
    }
    note(`[rib trial] ${withAcross} of ${ribs.length} bedded tiles draw a face across the rib`);
    expect(withAcross).toBeGreaterThan(0);
    expect(withAcross / ribs.length).toBeLessThan(0.5);
  });

  it('a: the camera sees no hole in it: every sight line through a bedded tile meets something drawn', () => {
    const ctx = cliffContext(beds.input, buildTerrainSurface(beds.input));
    if (ctx === null) throw new Error('no cliff tile with the cliffs cut');
    const wide = sightHoles(bedsGround, ctx.mask, elevation, width, height, 0.5, bedded);
    const fine = sightHoles(bedsGround, ctx.mask, elevation, width, height, 0.05, bedded);
    note(`[rib trial] sight lines through ${wide.tiles} bedded tiles: ${wide.open} open pixels with half a pixel's grace (${wide.where.join(' ')}); ${fine.open} with a twentieth's, the worst tile ${fine.worst} (${fine.where.join(' ')})`);
    expect(wide.tiles).toBeGreaterThanOrEqual(60);
    expect(wide.open).toBe(0);
    expect(fine.open).toBeLessThanOrEqual(10);
    expect(fine.worst).toBeLessThanOrEqual(8);
  }, 240_000);

  it('a: draws six thousand triangles fewer than the shipped rib, and places no more objects than a twentieth over it, none of a new kind', () => {
    const tri = (g: ReturnType<typeof buildGroundTiled>): number => g.mesh.indices.length / 3;
    note(`[rib trial] triangles: shipped ${tri(shippedGround)}, bedded ${tri(bedsGround)}, smooth ${tri(smoothGround)}; objects: shipped ${shipped.decor.length}, bedded ${beds.decor.length}, smooth ${smooth.decor.length}`);
    // LITERALS: 87,251 shipped and 79,866 bedded when this was written.
    expect(tri(shippedGround)).toBeGreaterThanOrEqual(87_000);
    expect(tri(bedsGround)).toBeLessThanOrEqual(81_000);
    expect(beds.decor.length).toBeLessThanOrEqual(shipped.decor.length * 1.05);
    const kinds = new Set(shipped.decor.map((p) => p.family));
    for (const p of beds.decor) expect(kinds.has(p.family)).toBe(true);
  });

  it('a: fallen stone lies at the foot under the breaks of the lower ledge: four times as thick there as along the rest of the foot', () => {
    // The stones at the seen foot of a bedded run: small rocks and slabs on the open tile south or east of it, within 0.75 of
    // a tile of the rib. "Under a break": within 0.75 of a tile along the rib of where the lower ledge steps.
    let near = 0;
    let far = 0;
    let nearLen = 0;
    let farLen = 0;
    for (const run of runs) {
      const at = breaksOf(run, 0.97);
      for (let k = 0; k < (run.to - run.from) * 20; k++) {
        const along = run.from + (k + 0.5) / 20;
        if (at.some((b) => Math.abs(b - along) < 0.75)) nearLen += 0.05;
        else farLen += 0.05;
      }
      for (const p of beds.decor) {
        if (p.small !== true || (p.family !== 'rock' && p.family !== 'slab')) continue;
        const along = run.way === 1 ? p.x : p.z;
        const out = (run.way === 1 ? p.z : p.x) - (run.row + 1);
        if (along < run.from || along >= run.to || out < 0 || out > 0.75) continue;
        if (at.some((b) => Math.abs(b - along) < 0.75)) near++;
        else far++;
      }
    }
    note(`[rib trial] foot stones: ${near} under breaks along ${nearLen.toFixed(1)} tiles, ${far} along the other ${farLen.toFixed(1)}`);
    expect(near).toBeGreaterThanOrEqual(30);
    expect(near / nearLen).toBeGreaterThan(4 * (far / farLen));
  });

  it('b: every rib is drawn smooth and stands two metres or more over the ground on both sides; a face is left where it meets cut rock alone', () => {
    const W = smoothGround.mesh.wallAlbedo as Float32Array;
    const S = shippedGround.mesh.wallAlbedo as Float32Array;
    const all: { x: number; y: number; way: 1 | 2 }[] = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (ribOf(x, y) !== 0) all.push({ x, y, way: ribOf(x, y) as 1 | 2 });
    expect(all.length).toBe(95);
    let shippedFaces = 0;
    const withFace: string[] = [];
    const rises: number[] = [];
    for (const r of all) {
      const t = r.y * width + r.x;
      let faced = 0;
      for (let v = smoothGround.vertexStart[t] as number; v < (smoothGround.vertexStart[t + 1] as number); v++) if ((W[v] as number) >= 0) faced++;
      if (faced > 0) withFace.push(`${r.x},${r.y}:${faced}`);
      for (let v = shippedGround.vertexStart[t] as number; v < (shippedGround.vertexStart[t + 1] as number); v++) if ((S[v] as number) >= 0) shippedFaces++;
      // The summit over the higher of the two grounds beside it, in metres.
      const feet = r.way === 1 ? [lvl(r.x, r.y - 1), lvl(r.x, r.y + 1)] : [lvl(r.x - 1, r.y), lvl(r.x + 1, r.y)];
      const crest = topAt(smoothGround, r, (r.way === 1 ? r.x : r.y) + 0.5, 0.5);
      if (crest !== null) rises.push((crest - Math.max(...feet) * LEVEL) * 3);
    }
    rises.sort((a, b) => a - b);
    note(`[rib trial] smooth: ${rises.length} summits stand ${(rises[0] as number).toFixed(2)} to ${(rises[rises.length - 1] as number).toFixed(2)} m over the higher ground beside them, median ${(rises[Math.floor(rises.length / 2)] as number).toFixed(2)}`);
    note(`[rib trial] smooth: rib tiles that still draw a face: ${withFace.join(' ') || 'none'}`);
    // Seven keep one: two at the map's edge, whose skirt it is, and five where the summit meets rock that is still cut.
    expect(withFace.map((w) => w.split(':')[0])).toEqual(['47,24', '28,32', '8,33', '38,39', '8,40', '47,40', '28,41']);
    expect(shippedFaces).toBeGreaterThan(all.length * 8);
    expect(rises.length).toBe(all.length);
    expect(rises[0] as number).toBeGreaterThanOrEqual(2);
  });
});

describe('GH-3187 land.cliffs: the checks that count over the four maps had something to count', () => {
  it('and the rib checks had ribs to cut across', () => {
    expect(ribSections).toBe(4 * (95 + 5));
  });
  it('over the four Tel Marum maps', () => {
    expect(endStones).toBeGreaterThanOrEqual(10);
  });
  it('and the sliver check had slivers to read', () => {
    expect(sliverBlocks).toBeGreaterThanOrEqual(10);
  });
  it('and the check beside standing ends had wall to read', () => {
    expect(holdSamples).toBeGreaterThanOrEqual(200);
  });
  it('and the pit check had ledges to walk', () => {
    expect(ledgesWalked).toBeGreaterThanOrEqual(2000);
  });
  it('and the sight lines had cut tiles to pass through', () => {
    expect(sightTiles).toBeGreaterThanOrEqual(SIGHT_TILES);
  });
  it('and the grouped scrub is two thirds of the bushes the row was, within a twentieth', () => {
    expect(scrubPlants).toBeGreaterThanOrEqual(SCRUB_PLANTS * 0.95);
    expect(scrubPlants).toBeLessThanOrEqual(SCRUB_PLANTS * 1.05);
  });
});
