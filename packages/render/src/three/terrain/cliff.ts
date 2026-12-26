/**
 * MOCK (GH-3187, the lead: "Yes, mock it first"): a `^` cliff drawn as broken, stepped limestone and not as a slab.
 *
 * Today a ridge tile is one flat quad and a vertical wall (`ground.ts`), so a `^` area reads as a concrete block. With
 * `TerrainInput.cliffs` set (the sandbox switch `&cliffs`, nothing else sets it), every ridge terrace tile that stands at least one
 * level above one of its eight neighbours is re-cut into `CLIFF_CELLS` x `CLIFF_CELLS` flat blocks on jittered joint lines:
 * limestone's own bedding planes and joint sets, which is why real ledges are rectangular in plan. The blocks nearest the drop
 * step down in two or three ledges; the rest keep the tile's own level, so the top joins the ridge tiles behind it without a seam.
 *
 * WHAT THE PLAYER SEES STILL EQUALS WHAT THE SIM DOES. Three rules, each held by `cliff.test.ts`:
 *  - the first face stands VERTICAL on the tile line and takes at least `CLIFF_FOOT_SHARE` of the drop and at least
 *    `CLIFF_FOOT_MIN_LEVELS`, so a blocked tile never ramps down to the open ground beside it;
 *  - nothing is drawn outside the blocked tile and nothing rises above the tile's own level (no spire, GH-2026);
 *  - an open tile's own geometry does not change by a byte.
 *
 * Presentation only: this file reads the draw inputs and writes vertices. The sim's mask, elevation and sight are untouched, and
 * with the switch absent `groundTileEmitter` never calls in here, so every shipped frame is the same bytes.
 */
import { tileHash } from '../../tile-hash';
import { DECOR_RIDGE, WORLD_PER_LEVEL } from './shared';
import { isTerrace, smoothLevel, type TerrainSurface } from './surface';
import type { TerrainInput } from './types';
import type { TileSink } from './tiled-mesh';

/** Blocks along one side of a cliff tile. 8 puts a joint every 25 to 50 cm at 3 m a tile. */
export const CLIFF_CELLS = 8;
/** How far an inner joint line may sit from its even place, as a share of one cell. A tile's own edges never move. */
export const CLIFF_JOINT_JITTER = 0.6;
/** The ledges step back over this depth, in tiles, drawn per block of the edge. */
export const CLIFF_BAND_MIN = 0.2;
export const CLIFF_BAND_MAX = 0.45;
/** Blocks per tile along an edge that share one band depth. */
export const CLIFF_BLOCKS_PER_TILE = 2.3;
/** The share of the drop the first, vertical face takes, and its least height in levels (0.52 level is 0.4 m). */
export const CLIFF_FOOT_SHARE = 0.5;
export const CLIFF_FOOT_MIN_LEVELS = 0.52;
/** A neighbour is a foot when it lies at least this many levels below the tile. */
export const CLIFF_MIN_DROP_LEVELS = 1;
/** The worn top: a block within `CLIFF_WEAR_REACH` band depths of the drop may sit this many levels low (5 to 15 cm). */
export const CLIFF_WEAR_MIN_LEVELS = 0.065;
export const CLIFF_WEAR_MAX_LEVELS = 0.2;
export const CLIFF_WEAR_REACH = 1.8;
export const CLIFF_WEAR_SHARE = 0.6;
/** The share of ledge stretches that hold red earth and not bare rock. */
export const CLIFF_EARTH_SHARE = 0.12;
/** Stretches per tile along an edge: a ledge keeps one step and one tone over a stretch (about 0.65 m). */
export const CLIFF_STRETCHES_PER_TILE = 4.6;
/** The share of ledge blocks drawn as the darker rock whatever their stretch: single weathered blocks. */
export const CLIFF_GAP_SHARE = 0.08;

/** How far a foot face runs below the open ground it meets, in levels (about 6 cm). */
export const CLIFF_FOOT_SINK_LEVELS = 0.08;

const EPS = 1e-6;

export interface CliffContext {
  readonly width: number;
  readonly height: number;
  /** 1 on every tile this module draws. */
  readonly mask: Uint8Array;
  readonly levels: Uint8Array;
  readonly surface: TerrainSurface;
  /** Each cliff tile's blocks, filled as they are asked for: a tile's east and south faces read its neighbours' too. */
  readonly blocks: Map<number, CliffBlocks>;
}

/** One cliff tile's joint lines and, row-major (`j * CLIFF_CELLS + i`), each block's level and tone. */
export interface CliffBlocks {
  readonly xs: readonly number[];
  readonly zs: readonly number[];
  readonly levels: Float64Array;
  readonly tones: Uint8Array;
}

/** The colours a cliff tile is drawn in, as unit RGB triples the caller resolved from palette keys. */
export interface CliffColors {
  readonly top: readonly [number, number, number];
  readonly tread: readonly [number, number, number];
  readonly treadLit: readonly [number, number, number];
  readonly earth: readonly [number, number, number];
  readonly east: readonly [number, number, number];
  readonly eastLit: readonly [number, number, number];
  readonly south: readonly [number, number, number];
  readonly southLit: readonly [number, number, number];
}

/**
 * The cliff tiles of a build, or null when the switch is off, the map is flat or it has no cliff. A cliff tile is a ridge
 * TERRACE (so a crown summit, which draws as a dome, is never one) with one of its eight neighbours on the map at least
 * `CLIFF_MIN_DROP_LEVELS` below it.
 */
export function cliffContext(input: TerrainInput, surface: TerrainSurface): CliffContext | null {
  if (input.cliffs !== true || surface.flat || surface.levels === null || input.decor === null) return null;
  const { width, height } = input;
  const levels = surface.levels;
  const mask = new Uint8Array(width * height);
  let any = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      if (input.decor[t] !== DECOR_RIDGE || !isTerrace(surface, x, y)) continue;
      const top = levels[t] as number;
      let foot = false;
      for (let dy = -1; dy <= 1 && !foot; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if ((levels[ny * width + nx] as number) <= top - CLIFF_MIN_DROP_LEVELS) {
            foot = true;
            break;
          }
        }
      }
      if (foot) {
        mask[t] = 1;
        any = true;
      }
    }
  }
  return any ? { width, height, mask, levels, surface, blocks: new Map() } : null;
}

/** Where joint line `i` (0..CLIFF_CELLS) of tile coordinate `tile` lies, on axis 0 (x) or 1 (z). One line per GLOBAL index, so
 *  two tiles agree on the joints they share; the tile's own edges (i = 0 and i = CLIFF_CELLS) are exact. */
export function cliffJoint(tile: number, i: number, axis: 0 | 1): number {
  if (i <= 0) return tile;
  if (i >= CLIFF_CELLS) return tile + 1;
  const g = tile * CLIFF_CELLS + i;
  const j = (tileHash(g + 9011 + axis * 4099, 577 + axis * 131) - 0.5) * CLIFF_JOINT_JITTER;
  return tile + (i + j) / CLIFF_CELLS;
}

/** How many ledges a drop of `drop` levels is cut into above the foot face. */
export function cliffLedges(drop: number): number {
  return drop >= 3 ? 3 : drop >= 2 ? 2 : 1;
}

/** The share of the drop the vertical foot face takes. */
export function cliffFootShare(drop: number): number {
  return Math.min(1, Math.max(CLIFF_FOOT_SHARE, CLIFF_FOOT_MIN_LEVELS / drop));
}

/**
 * The level (in LEVELS, not world units) of the block of tile `(x, y)` whose centre is `(cx, cz)`; `gi`, `gj` are the block's
 * global indices, which seed its own rolls. Never above the tile's level, never below the foot face of the deepest drop beside
 * it.
 */
export function cliffBlockLevel(c: CliffContext, x: number, y: number, cx: number, cz: number, gi: number, gj: number): number {
  return cliffBlock(c, x, y, cx, cz, gi, gj).level;
}

/** What a block's top is drawn as: the tile's own top, a bare ledge (the upper ones lighter), or a pocket of red earth. */
export const CLIFF_TOP = 0;
export const CLIFF_TREAD = 1;
export const CLIFF_TREAD_LIT = 2;
export const CLIFF_EARTH = 3;

/** `cliffBlockLevel` with the block's tone. A ledge's rolls are keyed on its STRETCH of the edge (`CLIFF_STRETCHES_PER_TILE`) and
 *  its step, not on the block, so a ledge reads as one slab along the face and breaks where the next stretch begins. */
export function cliffBlock(c: CliffContext, x: number, y: number, cx: number, cz: number, gi: number, gj: number): { level: number; tone: number } {
  const { width, height, levels } = c;
  const top = levels[y * width + x] as number;
  let level = top;
  let tone = CLIFF_TOP;
  let nearest = Infinity;
  let wearKey = 0;
  // The highest foot face of any drop this block stands in the band of. A corner block beside a deep drop and a shallow one
  // must still clear the shallow side's ground by that side's own face, or it would sit in a pit below open ground.
  let floor = -Infinity;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const foot = levels[ny * width + nx] as number;
      const drop = top - foot;
      if (drop < CLIFF_MIN_DROP_LEVELS) continue;
      const ddx = dx < 0 ? cx - x : dx > 0 ? x + 1 - cx : 0;
      const ddz = dy < 0 ? cz - y : dy > 0 ? y + 1 - cz : 0;
      const d = Math.hypot(ddx, ddz);
      // One band depth per block of the edge, keyed on the edge's own line so both tiles along it agree.
      const along = dy === 0 ? cz : dx === 0 ? cx : cx + cz;
      const line = dy === 0 ? (dx > 0 ? x + 1 : x) : dx === 0 ? (dy > 0 ? y + 1 : y) + 7919 : nx * 31 + ny * 17 + 15401;
      const roll = tileHash(Math.floor(along * CLIFF_BLOCKS_PER_TILE) + 7001, line + 313);
      const band = (CLIFF_BAND_MIN + (CLIFF_BAND_MAX - CLIFF_BAND_MIN) * roll) * Math.min(1, 0.45 + 0.2 * drop);
      const s = d / band;
      const stretch = Math.floor(along * CLIFF_STRETCHES_PER_TILE);
      if (s < nearest) {
        nearest = s;
        wearKey = stretch * 131 + line;
      }
      if (s >= 1) continue;
      const n = cliffLedges(drop);
      const share = cliffFootShare(drop);
      const jitter = (tileHash(stretch + 2203, line + 1499) - 0.5) * 0.9;
      const m = Math.max(0, Math.min(n - 1, Math.floor(s * n + jitter)));
      const here = foot + drop * (share + ((1 - share) * m) / n);
      if (foot + drop * share > floor) floor = foot + drop * share;
      if (here < level) {
        level = here;
        const roll = tileHash(stretch + 5003 + m * 977, line + 2707);
        tone = roll < CLIFF_EARTH_SHARE ? CLIFF_EARTH : m >= n - 1 && n > 1 ? CLIFF_TREAD_LIT : roll < 0.4 ? CLIFF_TREAD_LIT : CLIFF_TREAD;
      }
    }
  }
  if (level === top && nearest < CLIFF_WEAR_REACH && tileHash(wearKey + 449, 823) < CLIFF_WEAR_SHARE) {
    level -= CLIFF_WEAR_MIN_LEVELS + (CLIFF_WEAR_MAX_LEVELS - CLIFF_WEAR_MIN_LEVELS) * tileHash(wearKey + 977, 311);
  }
  // `gi`, `gj` stay in the signature for the one roll that is the block's own: a block in `CLIFF_GAP_SHARE` has fallen out, and
  // sits one ledge lower than its stretch (never below the foot face).
  if (tone !== CLIFF_TOP && tileHash(gi + 2203, gj + 1499) < CLIFF_GAP_SHARE) tone = CLIFF_TREAD;
  if (level < floor) level = floor;
  return { level, tone };
}

/**
 * Every block of one cliff tile.
 *
 * The west column and the north row keep the tile's own level unless the tile across that line is a foot or a cliff tile itself.
 * Only east and south faces are ever drawn, and a plain tile draws its own from its whole-tile level: a block lowered against
 * one would leave an open slot under that tile's edge, with nothing to close it.
 */
export function cliffTileBlocks(c: CliffContext, x: number, y: number): CliffBlocks {
  const key = y * c.width + x;
  const cached = c.blocks.get(key);
  if (cached !== undefined) return cached;
  const top = c.levels[key] as number;
  const mayStep = (nx: number, ny: number): boolean => {
    if (nx < 0 || ny < 0 || nx >= c.width || ny >= c.height) return true;
    const nt = ny * c.width + nx;
    return c.mask[nt] !== 0 || (c.levels[nt] as number) <= top - CLIFF_MIN_DROP_LEVELS;
  };
  const westSteps = mayStep(x - 1, y);
  const northSteps = mayStep(x, y - 1);
  const xs: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i <= CLIFF_CELLS; i++) {
    xs.push(cliffJoint(x, i, 0));
    zs.push(cliffJoint(y, i, 1));
  }
  const out = new Float64Array(CLIFF_CELLS * CLIFF_CELLS);
  const tones = new Uint8Array(CLIFF_CELLS * CLIFF_CELLS);
  for (let j = 0; j < CLIFF_CELLS; j++) {
    for (let i = 0; i < CLIFF_CELLS; i++) {
      const cx = ((xs[i] as number) + (xs[i + 1] as number)) / 2;
      const cz = ((zs[j] as number) + (zs[j + 1] as number)) / 2;
      const held = (i === 0 && !westSteps) || (j === 0 && !northSteps);
      const b = held ? { level: top, tone: CLIFF_TOP } : cliffBlock(c, x, y, cx, cz, x * CLIFF_CELLS + i, y * CLIFF_CELLS + j);
      out[j * CLIFF_CELLS + i] = b.level;
      tones[j * CLIFF_CELLS + i] = b.tone;
    }
  }
  const built: CliffBlocks = { xs, zs, levels: out, tones };
  c.blocks.set(key, built);
  return built;
}

/**
 * One cliff tile into `sink`: its block tops (runs of equal level along x merged into one quad), and every east and south face
 * between blocks, and between a block and the tile beside it. West and north faces are never drawn, as on every other tile: the
 * camera looks from +X and +Z.
 */
export function pushCliffTile(sink: TileSink, c: CliffContext, x: number, y: number, colors: CliffColors): void {
  const { width, height, mask, levels: tileLevels, surface } = c;
  const positions = sink.positions;
  const cols = sink.colors;
  const indices = sink.indices;
  const normals = sink.normals as number[];
  const wallAlbedo = sink.wallAlbedo as number[];
  const groundUv = sink.groundUv as number[];
  const here = cliffTileBlocks(c, x, y);
  const { xs, zs } = here;
  const N = CLIFF_CELLS;

  const vertex = (px: number, py: number, pz: number, u: number, v: number, col: readonly [number, number, number], wall: number): void => {
    positions.push(px, py, pz);
    cols.push(col[0], col[1], col[2]);
    normals.push(0, 1, 0);
    wallAlbedo.push(wall);
    groundUv.push(u, v);
  };

  const byTone = [colors.top, colors.tread, colors.treadLit, colors.earth] as const;
  const topColor = (i: number, j: number): readonly [number, number, number] => byTone[here.tones[j * N + i] as number] as readonly [number, number, number];

  // Tops: one quad per run of blocks at the same level and colour along x.
  for (let j = 0; j < N; j++) {
    let i = 0;
    while (i < N) {
      const level = here.levels[j * N + i] as number;
      const col = topColor(i, j);
      let k = i + 1;
      while (k < N && (here.levels[j * N + k] as number) === level && topColor(k, j) === col) k++;
      const x0 = xs[i] as number;
      const x1 = xs[k] as number;
      const z0 = zs[j] as number;
      const z1 = zs[j + 1] as number;
      const wy = level * WORLD_PER_LEVEL;
      const base = positions.length / 3;
      vertex(x0, wy, z0, x0, z0, col, -1);
      vertex(x1, wy, z0, x1, z0, col, -1);
      vertex(x1, wy, z1, x1, z1, col, -1);
      vertex(x0, wy, z1, x0, z1, col, -1);
      indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
      i = k;
    }
  }

  // What stands beyond this tile on an axis, at block row or column `k`: the two bottom levels of the face.
  const beyond = (nx: number, ny: number, axis: 0 | 1, k: number, a0: number, a1: number): [number, number] => {
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) return [0, 0];
    const nt = ny * width + nx;
    if (mask[nt] !== 0) {
      const there = cliffTileBlocks(c, nx, ny).levels;
      const l = axis === 0 ? (there[k * N] as number) : (there[k] as number);
      return [l, l];
    }
    if (isTerrace(surface, nx, ny)) {
      const l = tileLevels[nt] as number;
      return [l, l];
    }
    // Open ground: its edge is a polyline over its own subdivisions, and these joints fall between them, so the face runs
    // `CLIFF_FOOT_SINK_LEVELS` into the ground and no crack opens where the two disagree by a curve's sagitta.
    const sink = CLIFF_FOOT_SINK_LEVELS;
    return axis === 0
      ? [smoothLevel(surface, x + 1, a0) - sink, smoothLevel(surface, x + 1, a1) - sink]
      : [smoothLevel(surface, a0, y + 1) - sink, smoothLevel(surface, a1, y + 1) - sink];
  };

  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const level = here.levels[j * N + i] as number;
      const lit = tileHash(Math.floor(((xs[i] as number) + (xs[i + 1] as number)) * 1.3) + 1777, Math.floor(((zs[j] as number) + (zs[j + 1] as number)) * 1.3) + 919) < 0.35;
      const x0 = xs[i] as number;
      const x1 = xs[i + 1] as number;
      const z0 = zs[j] as number;
      const z1 = zs[j + 1] as number;
      const wy = level * WORLD_PER_LEVEL;

      // East face.
      const [e0, e1] = i < N - 1 ? [here.levels[j * N + i + 1] as number, here.levels[j * N + i + 1] as number] : beyond(x + 1, y, 0, j, z0, z1);
      const be0 = Math.min(e0, level) * WORLD_PER_LEVEL;
      const be1 = Math.min(e1, level) * WORLD_PER_LEVEL;
      if (wy - be0 > EPS || wy - be1 > EPS) {
        const col = lit ? colors.eastLit : colors.east;
        const base = positions.length / 3;
        vertex(x1, wy, z0, z0, wy, col, 1);
        vertex(x1, wy, z1, z1, wy, col, 1);
        vertex(x1, be1, z1, z1, be1, col, 1);
        vertex(x1, be0, z0, z0, be0, col, 1);
        if (wy - be1 > EPS) indices.push(base, base + 1, base + 2);
        if (wy - be0 > EPS) indices.push(base, base + 2, base + 3);
      }

      // South face.
      const [s0, s1] = j < N - 1 ? [here.levels[(j + 1) * N + i] as number, here.levels[(j + 1) * N + i] as number] : beyond(x, y + 1, 1, i, x0, x1);
      const bs0 = Math.min(s0, level) * WORLD_PER_LEVEL;
      const bs1 = Math.min(s1, level) * WORLD_PER_LEVEL;
      if (wy - bs0 > EPS || wy - bs1 > EPS) {
        const col = lit ? colors.southLit : colors.south;
        const base = positions.length / 3;
        vertex(x0, wy, z1, x0, wy, col, 1);
        vertex(x1, wy, z1, x1, wy, col, 1);
        vertex(x1, bs1, z1, x1, bs1, col, 1);
        vertex(x0, bs0, z1, x0, bs0, col, 1);
        if (wy - bs1 > EPS) indices.push(base, base + 2, base + 1);
        if (wy - bs0 > EPS) indices.push(base, base + 3, base + 2);
      }
    }
  }
}
