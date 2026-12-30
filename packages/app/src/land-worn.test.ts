// GH-3389: `land.cliffs: "worn"`, the second value of the cliff setting. The same cut as "blocks", worn round: a sandstone
// bank for the coastal plain, where jointed blocks read as quarried stone. These checks hold what the worn bank IS (one
// sheet of top, few bed planes, a wandering face with no cracks, plumb faces, a brow in the light, no crease in the light) and
// what it may not do (cost more than the blocks, leave the blocked tile, open a hole). That "blocks" itself did not move
// is held elsewhere, to the bit: `terrain-defaults.test.ts` pins every shipped map's composed terrain, and
// `land-hills.test.ts` and `land-cliffs.test.ts` the cut maps' counts and shapes.
//
// Deir Amun III is the coast map with a bank (a `^` wall six tiles deep across the map); its file carries no `land`
// block on this branch, so the block is put on it here, as the land tests do. Tel Marum is measured too: a hill map's
// walls are taller and broken by collapses, which the bank's rules have to live with.
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, LAND_VALUES, type MapId, type MapJson } from '@lions/data';
import { maps } from './land-before.fixture';
import type { TerrainTones } from '@lions/render';
import { composeTerrainFrom } from '@lions/render/three';
import { buildGroundTiled, buildTerrainSurface, cliffBayAt, cliffBayDepth, cliffContext, cliffLine, cliffSeedHeight, cliffTile, cliffWander, crownMask, liftCrowns, pushCliffStones, type CliffColors, type CliffContext, type TerrainInput } from '@lions/render/terrain';
import { landTonesFor } from './renderer-options';

const note = (line: string): void => {
  if (process.env.LAND_NOTES !== undefined) console.log(line);
};
const BG = paletteColor('shadow.1');
/** One elevation level in world units (`WORLD_PER_LEVEL`), restated. */
const LEVEL = 0.255155;

type Cut = 'blocks' | 'worn';
const LANDS = { deir_amun_3: { plants: 'clumps', ground: 'coast' }, tel_marum: { plants: 'clumps', ground: 'calm', trees: 'olive' } } as const;
type Bank = keyof typeof LANDS;

interface Built {
  input: TerrainInput;
  tones: TerrainTones;
  ctx: CliffContext;
  g: ReturnType<typeof buildGroundTiled>;
  tiles: number[];
  /** Where each cut tile's ROCK ends in the ground's vertices and indices: its stones (`stonesOf`) are drawn after it. */
  rockV: Map<number, number>;
  rockI: Map<number, number>;
}

const GREY: readonly [number, number, number] = [0.5, 0.5, 0.5];
const ANY: CliffColors = { top: GREY, tread: GREY, treadLit: GREY, earth: GREY, scree: GREY, face: GREY, rim: GREY, floor: GREY };
/**
 * The stones a rock tile is given, drawn alone into an empty sink: their vertices, and their triangles as indices into
 * them. Used only to tell a tile's stones from its rock ('a rock tile draws its stones whole' holds the built ground to
 * it, vertex for vertex); what a stone must be is read from the built ground's own numbers.
 */
function stonesOf(ctx: CliffContext, input: TerrainInput, t: number): { positions: number[]; indices: number[] } {
  const sink = { positions: [] as number[], colors: [] as number[], indices: [] as number[], normals: [] as number[], wallAlbedo: [] as number[], groundUv: [] as number[] };
  pushCliffStones(sink, ctx, input, t % input.width, (t - (t % input.width)) / input.width, ANY);
  return { positions: sink.positions, indices: sink.indices };
}

/**
 * Where a rock tile's stones stand in the built ground's vertices, `[first, past the last)`: the run of the tile's own
 * vertices that is `stonesOf`, place for place (to 32-bit floats). Null where the tile has none, or the ground did not draw them.
 */
function stoneRange(b: Built, t: number): [number, number] | null {
  const want = stonesOf(b.ctx, b.input, t).positions;
  const n = want.length / 3;
  if (n === 0) return null;
  const P = b.g.mesh.positions;
  const from = b.g.vertexStart[t] as number;
  const end = b.g.vertexStart[t + 1] as number;
  for (let at = end - n; at >= from; at--) {
    let same = true;
    for (let k = 0; k < n * 3 && same; k++) same = Math.abs((P[at * 3 + k] as number) - (want[k] as number)) < 2e-5;
    if (same) return [at, at + n];
  }
  return null;
}

/** Whether a stone's vertex lies over a bay floor of its (cut) tile: every block under it is one. False on a tile that is not cut. */
function overBay(b: Built, t: number, v: number): boolean {
  if (b.ctx.mask[t] === 0) return false;
  const x = t % b.input.width;
  const px = b.g.mesh.positions[v * 3] as number;
  const pz = b.g.mesh.positions[v * 3 + 2] as number;
  const under = cliffTile(b.ctx, x, (t - x) / b.input.width).parts.filter((part) =>
    part.xs.every((ax, i) => {
      const j = i + 1 === part.xs.length ? 0 : i + 1;
      return (px - ax) * ((part.zs[j] as number) - (part.zs[i] as number)) - (pz - (part.zs[i] as number)) * ((part.xs[j] as number) - ax) <= 2e-5;
    })
  );
  return under.length > 0 && under.every((part) => part.seed.bay);
}

function build(id: Bank, cliffs: Cut | undefined): Omit<Built, 'ctx'> & { ctx: CliffContext | null } {
  const land = cliffs === undefined ? { ...LANDS[id] } : { ...LANDS[id], cliffs };
  const parsed = parseMap({ ...(maps[id as MapId] as MapJson), land } as MapJson);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const tones = landTonesFor(parsed, 'high');
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false);
  const input = built.composed.input as TerrainInput;
  const ctx = cliffContext(input, buildTerrainSurface(input));
  const tiles: number[] = [];
  if (ctx !== null) for (let t = 0; t < input.width * input.height; t++) if (ctx.mask[t] !== 0) tiles.push(t);
  const g = buildGroundTiled(input, tones, BG);
  const rockV = new Map<number, number>();
  const rockI = new Map<number, number>();
  for (const t of tiles) {
    const stones = stonesOf(ctx as CliffContext, input, t);
    rockV.set(t, (g.vertexStart[t + 1] as number) - stones.positions.length / 3);
    rockI.set(t, (g.indexStart[t + 1] as number) - stones.indices.length);
  }
  return { input, tones, ctx, g, tiles, rockV, rockI };
}
function cut(id: Bank, cliffs: Cut): Built {
  const b = build(id, cliffs);
  if (b.ctx === null) throw new Error(`${id} has no cliff tile with its cliffs cut`);
  return b as Built;
}

const BANKS: Record<Bank, Record<Cut, Built>> = {
  deir_amun_3: { blocks: cut('deir_amun_3', 'blocks'), worn: cut('deir_amun_3', 'worn') },
  tel_marum: { blocks: cut('tel_marum', 'blocks'), worn: cut('tel_marum', 'worn') },
};

/** The triangles a built ground draws on its cliff tiles. */
const cliffTriangles = (b: Built): number => b.tiles.reduce((sum, t) => sum + ((b.g.indexStart[t + 1] as number) - (b.g.indexStart[t] as number)) / 3, 0);

/** Every rock block of a cut map, once each (a block that spans two parts of one tile is one block). */
function rockBlocks(b: Built): { tile: number; level: number; top: number; tx: number; tz: number; tone: number; ledge: boolean; plain: boolean; notch: boolean; drop: number; reach: number }[] {
  const out: ReturnType<typeof rockBlocks> = [];
  const { width } = b.input;
  for (const t of b.tiles) {
    const seen = new Set<unknown>();
    for (const part of cliffTile(b.ctx, t % width, (t - (t % width)) / width).parts) {
      const s = part.seed;
      if (seen.has(s) || s.bay) continue;
      seen.add(s);
      out.push({ tile: t, level: s.level, top: s.top, tx: s.tx, tz: s.tz, tone: s.tone, ledge: s.ledge, plain: s.plain, notch: s.notch, drop: s.drop, reach: s.reach });
    }
  }
  return out;
}

/** The face seeds of every drop line of a cut map that stand on a cliff tile, each with the seed before it on its line. */
function lineSeeds(b: Built): { narrow: boolean; back: number; gap: number; step: number; tall: boolean }[] {
  const out: ReturnType<typeof lineSeeds> = [];
  const { width, height } = b.input;
  const levels = b.ctx.levels;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    for (let fixed = 0; fixed < (dy === 0 ? width : height); fixed++) {
      const line = cliffLine(b.ctx, fixed, dx, dy);
      for (let i = 0; i < line.length; i++) {
        const s = line[i] as (typeof line)[number];
        const q = Math.floor(s.at);
        const tx = dy === 0 ? fixed : q;
        const ty = dy === 0 ? q : fixed;
        if (tx >= width || ty >= height || tx + dx < 0 || ty + dy < 0 || tx + dx >= width || ty + dy >= height) continue;
        if (b.ctx.mask[ty * width + tx] === 0) continue;
        const drop = (levels[ty * width + tx] as number) - (levels[(ty + dy) * width + tx + dx] as number);
        if (drop < 1) continue;
        out.push({ narrow: s.narrow, back: s.back, gap: s.gap, step: i === 0 ? 0 : Math.abs(s.back - (line[i - 1] as (typeof line)[number]).back), tall: drop >= 2 });
      }
    }
  }
  return out;
}

interface Corner { v: number; nx: number; ny: number; nz: number }
/** A cut tile's vertices by where they stand, the tops' apart from the faces'. */
function cornersOf(b: Built, t: number): { tops: Map<string, Corner[]>; faces: Map<string, Corner[]> } {
  const P = b.g.mesh.positions;
  const N = b.g.mesh.normals as Float32Array;
  const W = b.g.mesh.wallAlbedo as Float32Array;
  const tops = new Map<string, Corner[]>();
  const faces = new Map<string, Corner[]>();
  for (let v = b.g.vertexStart[t] as number; v < (b.rockV.get(t) as number); v++) {
    const key = `${(P[v * 3] as number).toFixed(5)},${(P[v * 3 + 1] as number).toFixed(5)},${(P[v * 3 + 2] as number).toFixed(5)}`;
    const into = (W[v] as number) >= 0 ? faces : tops;
    const list = into.get(key) ?? [];
    list.push({ v, nx: N[v * 3] as number, ny: N[v * 3 + 1] as number, nz: N[v * 3 + 2] as number });
    into.set(key, list);
  }
  return { tops, faces };
}
const degrees = (a: Corner, b: Corner): number => (Math.acos(Math.max(-1, Math.min(1, a.nx * b.nx + a.ny * b.ny + a.nz * b.nz))) * 180) / Math.PI;

describe('GH-3389 land.cliffs: "worn" is a second value of the setting', () => {
  it('the data names two cuts, and a map that names either is cut; only "worn" is marked worn', () => {
    expect([...LAND_VALUES.cliffs]).toEqual(['blocks', 'worn']);
    for (const id of ['deir_amun_3', 'tel_marum'] as const) {
      const none = build(id, undefined);
      expect(none.tones.cliffs).toBeUndefined();
      expect(none.tones.cliffsWorn).toBeUndefined();
      expect(none.ctx).toBeNull();
      expect(BANKS[id].blocks.tones.cliffs).toBe(true);
      expect(BANKS[id].blocks.tones.cliffsWorn).toBeUndefined();
      expect(BANKS[id].blocks.input.cliffsWorn).toBeUndefined();
      expect(BANKS[id].blocks.ctx.worn).toBe(false);
      expect(BANKS[id].worn.tones.cliffs).toBe(true);
      expect(BANKS[id].worn.tones.cliffsWorn).toBe(true);
      expect(BANKS[id].worn.input.cliffs).toBe(true);
      expect(BANKS[id].worn.input.cliffsWorn).toBe(true);
      expect(BANKS[id].worn.ctx.worn).toBe(true);
    }
  });

  it('on every preset: Medium and Low draw the same bank', () => {
    for (const quality of ['medium', 'low'] as const) {
      const parsed = parseMap({ ...(maps['deir_amun_3' as MapId] as MapJson), land: { ...LANDS.deir_amun_3, cliffs: 'worn' } } as MapJson);
      const tones = landTonesFor(parsed, quality);
      expect(tones.cliffs).toBe(true);
      expect(tones.cliffsWorn).toBe(true);
    }
  });

  it('cuts the same tiles as the blocks do, but for the map\'s border: there the worn bank leaves the plain terrace', () => {
    // GH-3390: a worn bank that runs off the map ended in a face towards nothing, in slabs with a dark streak down each gap.
    // A border tile is left plain, and the worn shape starts one tile inside. The blocks are as they were.
    // Falsify: take the `worn && (x === 0 || ...)` line out of `cliffContext`: Deir Amun III's worn list is the blocks' 77.
    const inside = (id: Bank, t: number): boolean => {
      const { width, height } = BANKS[id].worn.input;
      const x = t % width;
      const y = (t - x) / width;
      return x > 0 && y > 0 && x < width - 1 && y < height - 1;
    };
    for (const id of ['deir_amun_3', 'tel_marum'] as const) expect(BANKS[id].worn.tiles, id).toEqual(BANKS[id].blocks.tiles.filter((t) => inside(id, t)));
    // Literals, counted off the map files: Deir Amun III's bank and its outcrops (four of its cliff tiles are on the west
    // and east borders), Tel Marum's ridge.
    expect(BANKS.deir_amun_3.blocks.tiles.length).toBe(77);
    expect(BANKS.deir_amun_3.worn.tiles.length).toBe(73);
    expect(BANKS.tel_marum.blocks.tiles.length).toBe(174);
    expect(BANKS.tel_marum.worn.tiles.length).toBe(170);
  });
});

describe.each(['deir_amun_3', 'tel_marum'] as const)('GH-3389 the worn bank on %s', (id) => {
  const blocks = BANKS[id].blocks;
  const worn = BANKS[id].worn;
  const { width } = worn.input;
  const elevation = worn.input.elevation as Uint8Array;

  it('draws fewer triangles than the blocks, on its cliff tiles and in all', () => {
    const was = cliffTriangles(blocks);
    const now = cliffTriangles(worn);
    note(`${id}: cliff tiles ${worn.tiles.length}; blocks ${was} triangles on them (${blocks.g.mesh.indices.length / 3} in the ground), worn ${now} (${worn.g.mesh.indices.length / 3})`);
    expect(now).toBeLessThan(was);
    expect(worn.g.mesh.indices.length).toBeLessThan(blocks.g.mesh.indices.length);
    // Measured, stones and all: 5,643 against 10,937 on Deir Amun III, 11,539 against 22,370 on Tel Marum (the rock alone
    // 4,909 and 10,846). No bevel, no joint, no earth under a top, no side of a leaning face, fewer and wider stretches of face.
    expect(now).toBeLessThanOrEqual(Math.floor(was * 0.55));
    const rock = worn.tiles.reduce((sum, t) => sum + ((worn.rockI.get(t) as number) - (worn.g.indexStart[t] as number)) / 3, 0);
    note(`${id}: of the worn bank's ${now} triangles on its cliff tiles, ${rock} are rock and ${now - rock} stones`);
    expect(rock).toBeLessThanOrEqual(Math.floor(was * 0.5));
  });

  it('draws nothing outside the blocked tile, no rock above its own level and no stone over a quarter of a level above it', () => {
    const P = worn.g.mesh.positions;
    for (const t of worn.tiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = (elevation[t] as number) * LEVEL;
      const rock = worn.rockV.get(t) as number;
      for (let v = worn.g.vertexStart[t] as number; v < (worn.g.vertexStart[t + 1] as number); v++) {
        expect(P[v * 3] as number).toBeGreaterThanOrEqual(x);
        expect(P[v * 3] as number).toBeLessThanOrEqual(x + 1);
        expect(P[v * 3 + 2] as number).toBeGreaterThanOrEqual(y);
        expect(P[v * 3 + 2] as number).toBeLessThanOrEqual(y + 1);
        expect(P[v * 3 + 1] as number).toBeLessThanOrEqual(top + (v < rock ? 0 : STONE_RISE * LEVEL) + 1e-4);
      }
    }
  });

  it('a rock tile draws its stones whole, a cut tile last of all, and only a worn bank has any', () => {
    let withStones = 0;
    let stoneVertices = 0;
    for (let t = 0; t < width * worn.input.height; t++) {
      expect(stonesOf(blocks.ctx, blocks.input, t).positions.length).toBe(0);
      const n = stonesOf(worn.ctx, worn.input, t).positions.length / 3;
      // Rock only: a building is blocked too, and gets none.
      if (worn.input.decor === null || worn.input.decor[t] !== RIDGE) {
        expect(n).toBe(0);
        continue;
      }
      if (n === 0) continue;
      const range = stoneRange(worn, t);
      expect(range).not.toBeNull();
      if (worn.ctx.mask[t] !== 0) expect((range as [number, number])[1]).toBe(worn.g.vertexStart[t + 1] as number);
      // A tile that is not cut is the blocks' tile and its stones, and nothing else.
      else expect((worn.g.vertexStart[t + 1] as number) - (worn.g.vertexStart[t] as number)).toBe((blocks.g.vertexStart[t + 1] as number) - (blocks.g.vertexStart[t] as number) + n);
      withStones++;
      stoneVertices += n;
    }
    note(`${id}: rock tiles with stones ${withStones}, stone vertices ${stoneVertices}`);
    expect(withStones).toBeGreaterThan(STONE_TILES[id]);
  });

  it('an edge with no drop is marked: a broken line of low stones on the rock tile\'s side of every side that meets open ground of its own level', () => {
    const P = worn.g.mesh.positions;
    const C = worn.g.mesh.colors as Float32Array;
    const levels = worn.ctx.levels;
    const h = worn.input.height;
    const hex = (v: number): string => [C[v * 3] as number, C[v * 3 + 1] as number, C[v * 3 + 2] as number].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
    const luma = (v: number): number => 0.2126 * (C[v * 3] as number) + 0.7152 * (C[v * 3 + 1] as number) + 0.0722 * (C[v * 3 + 2] as number);
    let sides = 0;
    let marked = 0;
    let uncutSides = 0;
    let uncutMarked = 0;
    let covered = 0;
    let sidesDrawn = 0;
    const tonesSeen = new Set<string>();
    let stoneLuma = 0;
    let stoneCount = 0;
    for (let t = 0; t < width * h; t++) {
      if (worn.input.blocked[t] === 0 || worn.input.decor === null || worn.input.decor[t] !== RIDGE) continue;
      const x = t % width;
      const y = (t - x) / width;
      const top = (levels[t] as number) * LEVEL;
      const [first, past] = stoneRange(worn, t) ?? [0, 0];
      // The stones that stand on the tile's own top: the fallen ones lie on a bay floor, at the foot.
      const high: number[] = [];
      for (let v = first; v < past; v++) if (!overBay(worn, t, v)) high.push(v);
      const level = ([[0, -1], [0, 1], [-1, 0], [1, 0]] as const).filter(([dx, dy]) => {
        const qx = x + dx;
        const qy = y + dy;
        return qx >= 0 && qy >= 0 && qx < width && qy < h && worn.input.blocked[qy * width + qx] === 0 && (levels[qy * width + qx] as number) === (levels[t] as number);
      });
      if (level.length === 0) {
        // No side without a drop: no stone on the top.
        expect(high.length).toBe(0);
        continue;
      }
      const thin = level.some(([dx, dy]) => level.some(([ex, ey]) => ex === -dx && ey === -dy));
      // A side of a stone that faces away from the camera (which looks from +X and +Z) is not drawn.
      const I = worn.g.mesh.indices;
      const W = worn.g.mesh.wallAlbedo as Float32Array;
      for (let k = worn.g.indexStart[t] as number; k < (worn.g.indexStart[t + 1] as number); k += 3) {
        const [a, b, c] = [I[k] as number, I[k + 1] as number, I[k + 2] as number];
        if (a < first || a >= past || (W[a] as number) < 0) continue;
        const ux = (P[b * 3] as number) - (P[a * 3] as number), uy = (P[b * 3 + 1] as number) - (P[a * 3 + 1] as number), uz = (P[b * 3 + 2] as number) - (P[a * 3 + 2] as number);
        const vx = (P[c * 3] as number) - (P[a * 3] as number), vy = (P[c * 3 + 1] as number) - (P[a * 3 + 1] as number), vz = (P[c * 3 + 2] as number) - (P[a * 3 + 2] as number);
        const up = uz * vx - ux * vz < 0 ? -1 : 1;
        const nx = (uy * vz - uz * vy) * up;
        const nz = (ux * vy - uy * vx) * up;
        const hl = Math.hypot(nx, nz);
        if (hl < 1e-12) continue;
        sidesDrawn++;
        expect((nx + nz) / hl).toBeGreaterThan(-0.75);
      }
      for (const v of high) {
        const px = (P[v * 3] as number) - x;
        const pz = (P[v * 3 + 2] as number) - y;
        // What it lies on is the tile's own top: on a cut tile, no ledge and no bay under any of its corners.
        if (worn.ctx.mask[t] !== 0) {
          const under = cliffTile(worn.ctx, x, y).parts.filter((part) =>
            part.xs.every((ax, i) => {
              const j = i + 1 === part.xs.length ? 0 : i + 1;
              return ((P[v * 3] as number) - ax) * ((part.zs[j] as number) - (part.zs[i] as number)) - ((P[v * 3 + 2] as number) - (part.zs[i] as number)) * ((part.xs[j] as number) - ax) <= 2e-5;
            })
          );
          expect(under.length).toBeGreaterThan(0);
          expect(under.some((part) => !part.seed.bay && Math.abs(cliffSeedHeight(worn.ctx, part.seed, x, y, P[v * 3] as number, P[v * 3 + 2] as number) - top) < 1e-4)).toBe(true);
        }
        // How far in from the nearest of the tile's level sides, and no deeper than a stone may lie.
        const inFrom = Math.min(...level.map(([dx, dy]) => (dx < 0 ? px : dx > 0 ? 1 - px : dy < 0 ? pz : 1 - pz)));
        expect(inFrom).toBeGreaterThanOrEqual(STONE_IN_MIN - STONE_ACROSS - 1e-6);
        expect(inFrom).toBeLessThanOrEqual((thin ? STONE_IN_THIN : STONE_IN_MAX) + STONE_ACROSS + 1e-6);
        // Low: on the top or a hair under it, and a quarter of a level over it at the most.
        expect(P[v * 3 + 1] as number).toBeGreaterThanOrEqual(top - 0.02 * LEVEL);
        expect(P[v * 3 + 1] as number).toBeLessThanOrEqual(top + STONE_RISE * LEVEL + 1e-6);
        tonesSeen.add(hex(v));
        stoneLuma += luma(v);
        stoneCount++;
      }
      for (const [dx, dy] of level) {
        sides++;
        if (worn.ctx.mask[t] === 0) uncutSides++;
        // This side's stones: the ones nearer to it than to any other level side of the tile.
        const reach = (v: number, ex: number, ey: number): number => {
          const px = (P[v * 3] as number) - x;
          const pz = (P[v * 3 + 2] as number) - y;
          return ex < 0 ? px : ex > 0 ? 1 - px : ey < 0 ? pz : 1 - pz;
        };
        const own = high.filter((v) => level.every(([ex, ey]) => (ex === dx && ey === dy) || reach(v, dx, dy) <= reach(v, ex, ey)));
        if (own.length === 0) continue;
        marked++;
        if (worn.ctx.mask[t] === 0) uncutMarked++;
        const along = own.map((v) => (dx === 0 ? (P[v * 3] as number) - x : (P[v * 3 + 2] as number) - y));
        const lo = Math.min(...along);
        const hi = Math.max(...along);
        if (level.length === 1) {
          // A broken line: a run of 0.3 to 0.8 of the side, a tenth of a tile or more from each of its ends, so two
          // tiles' runs are never nearer than a fifth of a tile.
          expect(lo).toBeGreaterThanOrEqual(STONE_END - 1e-6);
          expect(hi).toBeLessThanOrEqual(1 - STONE_END + 1e-6);
          expect(hi - lo).toBeLessThanOrEqual(STONE_RUN_MAX + 1e-6);
          // On a cut tile a run may lose stones to a ledge; on any other it is whole.
          if (worn.ctx.mask[t] === 0) expect(hi - lo).toBeGreaterThanOrEqual(STONE_RUN_MIN * 0.6);
          covered += hi - lo;
        }
      }
    }
    note(`${id}: sides of a rock tile that meet open ground of its level ${sides}, with stones ${marked}; on tiles that are not cut ${uncutSides}, with stones ${uncutMarked}; stone vertices ${stoneCount}, tones ${[...tonesSeen].join(' ')}`);
    expect(sides).toBe(LEVEL_SIDES[id]);
    // A stone is six vertices of crown and four to a side drawn; of its five sides the two or so that face away are left out.
    const stones = (stoneCount - sidesDrawn * 2) / 6;
    note(`${id}: stones on a top ${stones}, ${(sidesDrawn / 2 / Math.max(1, stones)).toFixed(2)} sides of five drawn to a stone; runs on a tile with one such side cover ${covered.toFixed(1)} tiles`);
    if (stones > 0) expect(sidesDrawn / 2 / stones).toBeLessThan(4);
    if (sides === 0) {
      // Tel Marum: every rock tile that meets open ground of its own level is a smooth summit, which has a wandering edge
      // of its own and takes no stones. Nothing stands on a top there.
      expect(stoneCount).toBe(0);
      return;
    }
    // On a tile that is not cut the whole top is the tile's level: every such side has its run.
    expect(uncutMarked).toBe(uncutSides);
    expect(uncutSides).toBeGreaterThan(sides / 2);
    // On a cut tile a stone lies only where the top under it is the tile's level, so a side may lose its run to a ledge.
    expect(marked / sides).toBeGreaterThan(0.85);
    // One tone, and it is darker than the top it lies on: the theme's rock, a step under the plateau's lifted tone.
    expect(tonesSeen.size).toBe(1);
    const topTone = worn.tiles.length > 0 ? luma(worn.g.vertexStart[worn.tiles[0] as number] as number) : 0;
    expect(stoneLuma / stoneCount).toBeLessThan(topTone - 0.03);
  });

  it('no earth at the foot: a bay\'s floor is the open ground\'s own tone, and a few fallen stones lie on it', () => {
    const P = worn.g.mesh.positions;
    const hexOf = (b: Built, v: number): string => {
      const C = b.g.mesh.colors as Float32Array;
      return [C[v * 3] as number, C[v * 3 + 1] as number, C[v * 3 + 2] as number].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
    };
    // The open ground's tone, read from the ground itself: the commonest tone of the tiles that are not blocked.
    const tally = new Map<string, number>();
    for (let t = 0; t < width * worn.input.height; t++) {
      if (worn.input.blocked[t] !== 0) continue;
      for (let v = worn.g.vertexStart[t] as number; v < (worn.g.vertexStart[t + 1] as number); v++) tally.set(hexOf(worn, v), (tally.get(hexOf(worn, v)) ?? 0) + 1);
    }
    const open = [...tally.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] as string;
    // What lies low on a cut tile's top: the tones of the top vertices a level or more under the tile's own height.
    const low = (b: Built): Map<string, number> => {
      const W = b.g.mesh.wallAlbedo as Float32Array;
      const Pb = b.g.mesh.positions;
      const out = new Map<string, number>();
      for (const t of b.tiles) {
        const top = (b.ctx.levels[t] as number) * LEVEL;
        for (let v = b.g.vertexStart[t] as number; v < (b.rockV.get(t) as number); v++) {
          if ((W[v] as number) >= 0 || (Pb[v * 3 + 1] as number) > top - 0.99 * LEVEL) continue;
          // A ledge's tone is the rock's; a bay floor's is what this check is about. Only floors lie at the foot's height.
          out.set(hexOf(b, v), (out.get(hexOf(b, v)) ?? 0) + 1);
        }
      }
      return out;
    };
    const now = low(worn);
    const was = low(blocks);
    note(`${id}: the open ground is ${open}; tones low on a cut tile's top, worn ${[...now.entries()].map(([k, n]) => `${k} x${n}`).join(' ')}; blocks ${[...was.entries()].map(([k, n]) => `${k} x${n}`).join(' ')}`);
    expect(now.get(open) ?? 0).toBeGreaterThan(FLOOR_VERTICES[id]);
    // The blocks' foot is another tone altogether (fallen rock over earth), which the worn bank draws nowhere.
    const earth = [...was.entries()].filter(([k]) => !now.has(k)).sort((p, q) => q[1] - p[1])[0];
    expect(earth).toBeDefined();
    expect((earth as [string, number])[1]).toBeGreaterThan(FLOOR_VERTICES[id]);
    expect(was.has(open)).toBe(false);
    for (const t of worn.tiles) for (let v = worn.g.vertexStart[t] as number; v < (worn.g.vertexStart[t + 1] as number); v++) expect(hexOf(worn, v)).not.toBe((earth as [string, number])[0]);
    // The fallen stones: the stones of a cut tile that lie a level or more under its top.
    let floors = 0;
    let fallen = 0;
    for (const t of worn.tiles) {
      const x = t % width;
      const top = (worn.ctx.levels[t] as number) * LEVEL;
      floors += new Set(cliffTile(worn.ctx, x, (t - x) / width).parts.filter((part) => part.seed.bay).map((part) => part.seed)).size;
      const end = worn.g.vertexStart[t + 1] as number;
      for (let v = worn.rockV.get(t) as number; v < end; v++) {
        if (!overBay(worn, t, v)) continue;
        fallen++;
        // It lies ON the floor: no higher over the floor under it than a stone may stand, and not sunk in it. (A floor
        // slopes with the ground it continues, so a stone's foot may be a little over or under the floor at its own edge.)
        const px = P[v * 3] as number;
        const pz = P[v * 3 + 2] as number;
        const y = (t - x) / width;
        const floor = cliffTile(worn.ctx, x, y).parts.filter((part) => part.seed.bay).map((part) => cliffSeedHeight(worn.ctx, part.seed, x, y, px, pz));
        const over = Math.min(...floor.map((f) => Math.abs((P[v * 3 + 1] as number) - f)));
        expect(over).toBeLessThanOrEqual((STONE_RISE + 0.15) * LEVEL);
        expect(P[v * 3 + 1] as number).toBeLessThanOrEqual(top + 1e-4);
      }
    }
    note(`${id}: bay floors ${floors}, vertices of fallen stones ${fallen}`);
    expect(fallen).toBeGreaterThan(0);
    // A few: a stone has 6 to 26 vertices, and one floor in three and a half carries one at the most.
    expect(fallen).toBeLessThan(floors * 0.3 * 26);
  });

  it('no hole from above: over every point of a cut tile a top is drawn', () => {
    const P = worn.g.mesh.positions;
    const I = worn.g.mesh.indices;
    const W = worn.g.mesh.wallAlbedo as Float32Array;
    let open = 0;
    let asked = 0;
    for (const t of worn.tiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (let j = 0; j < 12; j++) {
        for (let i = 0; i < 12; i++) {
          const px = x + (i + 0.5) / 12;
          const pz = y + (j + 0.5) / 12;
          asked++;
          let over = false;
          for (let k = worn.g.indexStart[t] as number; k < (worn.rockI.get(t) as number) && !over; k += 3) {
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
            if (w0 >= -1e-9 && w1 >= -1e-9 && 1 - w0 - w1 >= -1e-9) over = true;
          }
          if (!over) open++;
        }
      }
    }
    expect(asked).toBe(worn.tiles.length * 144);
    expect(open).toBe(0);
  });

  it('the top is one sheet: every block that is no ledge lies level at its tile\'s own height, unparted, with no notch; the blocks have all three', () => {
    const tops = rockBlocks(worn).filter((s) => !s.ledge);
    expect(tops.length).toBeGreaterThan(500);
    for (const s of tops) {
      expect(s.level).toBe(s.top);
      expect(s.plain).toBe(true);
      expect(s.notch).toBe(false);
    }
    // And no ledge of it is tilted, notched or of the darker rock: one tone.
    for (const s of rockBlocks(worn)) {
      expect(Math.abs(s.tx)).toBe(0);
      expect(Math.abs(s.tz)).toBe(0);
      expect(s.tone).toBe(0);
    }
    // The same measure finds them in the blocks, so it is not blind.
    const was = rockBlocks(blocks);
    expect(was.filter((s) => s.tx !== 0 || s.tz !== 0).length).toBeGreaterThan(100);
    expect(was.filter((s) => s.notch).length).toBeGreaterThan(5);
    expect(was.filter((s) => !s.ledge && !s.plain).length).toBeGreaterThan(100);
    expect(was.filter((s) => s.tone !== 0).length).toBeGreaterThan(50);
  });

  it('few bed planes: the ledges under one height of wall lie on four planes at the most across the whole map, and on under half as many as the blocks\' in all', () => {
    const planes = (b: Built): Map<string, Set<number>> => {
      const out = new Map<string, Set<number>>();
      for (const s of rockBlocks(b)) {
        if (!s.ledge) continue;
        const key = `${s.top}/${s.drop}`;
        const set = out.get(key) ?? new Set<number>();
        set.add(Math.round(s.level * 1000));
        out.set(key, set);
      }
      return out;
    };
    const now = planes(worn);
    const was = planes(blocks);
    const most = (m: Map<string, Set<number>>): number => Math.max(...[...m.values()].map((s) => s.size));
    const all = (m: Map<string, Set<number>>): number => [...m.values()].reduce((sum, s) => sum + s.size, 0);
    note(`${id}: ledge planes per wall height, worn ${JSON.stringify([...now].map(([k, s]) => [k, s.size]))}; blocks ${JSON.stringify([...was].map(([k, s]) => [k, s.size]))}`);
    expect(now.size).toBeGreaterThan(0);
    // Measured: 4 at the most and 24 in all on Deir Amun III (the blocks: 16 and 61), 4 and 16 on Tel Marum (24 and 56).
    expect(most(now)).toBeLessThanOrEqual(WORN_PLANES);
    expect(most(was)).toBeGreaterThan(WORN_PLANES);
    expect(all(now)).toBeLessThan(all(was) / 2);
  });

  it('the face has no cracks and wanders: every stretch is a wide one, and the set-backs take many depths under 0.3 of a tile, not four', () => {
    const now = lineSeeds(worn);
    const was = lineSeeds(blocks);
    const depths = (list: typeof now): Set<number> => new Set(list.filter((x) => x.tall).map((x) => Math.round(x.back * 1e6)));
    note(`${id}: face seeds worn ${now.length} (${now.filter((x) => x.tall).length} on a wall of two levels or more), blocks ${was.length} (${was.filter((x) => x.narrow).length} narrow); set-back depths worn ${depths(now).size}, blocks ${depths(was).size}; deepest worn ${Math.max(...now.map((x) => x.back)).toFixed(3)}; largest step between two neighbours worn ${Math.max(...now.map((x) => x.step)).toFixed(3)}, blocks ${Math.max(...was.map((x) => x.step)).toFixed(3)}`);
    expect(now.length).toBeGreaterThan(100);
    expect(now.filter((x) => x.narrow).length).toBe(0);
    // A wide stretch is 0.33 of a tile or more (`CLIFF_RUN_WIDE_MIN`, restated): a metre of face.
    for (const x of now) expect(x.gap).toBeGreaterThanOrEqual(0.33 - 1e-9);
    expect(was.filter((x) => x.narrow).length).toBeGreaterThan(40);
    expect(depths(was).size).toBeLessThanOrEqual(4);
    expect(depths(now).size).toBeGreaterThan(20);
    for (const x of now) expect(x.back).toBeLessThanOrEqual(0.3);
    // Two stretches side by side differ by less than the blocks' largest step (0.35).
    expect(Math.max(...now.map((x) => x.step))).toBeLessThan(0.3);
  });

  it('low rock: the bay\'s depth wanders along the line with no jump from one depth to another', () => {
    const { ctx } = worn;
    const levels = ctx.levels;
    let pairs = 0;
    let jumps = 0;
    let jumpsBlocks = 0;
    for (const t of worn.tiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= worn.input.height) continue;
        if ((levels[t] as number) - (levels[ny * width + nx] as number) !== 1) continue;
        // The line's key as `pushCliffTile` and `cliffSeedAt` make it: the tile line's index, rows offset by 7919.
        const line = dy === 0 ? (dx > 0 ? x + 1 : x) : (dy > 0 ? y + 1 : y) + 7919;
        const from = dy === 0 ? y : x;
        // The middle of the side, away from the corners' own rule (no bay within 0.4 of a corner whose other side drops).
        for (let k = 0; k < 15; k++) {
          const a = from + 0.42 + k * 0.01;
          const d0 = cliffBayAt(ctx, x, y, dx, dy, a, line);
          const d1 = cliffBayAt(ctx, x, y, dx, dy, a + 0.01, line);
          const b0 = cliffBayAt(blocks.ctx, x, y, dx, dy, a, line);
          const b1 = cliffBayAt(blocks.ctx, x, y, dx, dy, a + 0.01, line);
          pairs++;
          if (Math.abs(d1 - d0) > 0.005) jumps++;
          if (Math.abs(b1 - b0) > 0.005) jumpsBlocks++;
        }
      }
    }
    note(`${id}: low-rock bay depth, ${pairs} neighbouring samples a hundredth of a tile apart: jumps worn ${jumps}, blocks ${jumpsBlocks}`);
    expect(pairs).toBeGreaterThan(200);
    expect(jumps).toBe(0);
    expect(jumpsBlocks).toBeGreaterThan(0);
    // The wander starts from nothing and stays under the blocks' deepest bay (0.14 of a tile).
    for (let a = 0; a < 40; a += 0.013) {
      expect(cliffBayDepth(a, 5, true)).toBeGreaterThanOrEqual(0);
      expect(cliffBayDepth(a, 5, true)).toBeLessThanOrEqual(0.14);
    }
    // The wander itself has no step anywhere, at a whole number least of all: a thousandth along moves it by under a
    // five-hundredth of its range. It does move: over thirty steps it covers most of 0 to 1.
    let widest = 0;
    let low = 1;
    let high = 0;
    for (let k = 0; k < 30000; k++) {
      const v = k / 1000;
      const at = cliffWander(v, 947);
      widest = Math.max(widest, Math.abs(cliffWander(v + 0.001, 947) - at));
      low = Math.min(low, at);
      high = Math.max(high, at);
    }
    expect(widest).toBeLessThan(0.002);
    expect(high - low).toBeGreaterThan(0.6);
  });

  it('plumb and sharp: no face leans and no bevel falls', () => {
    const P = worn.g.mesh.positions;
    const I = worn.g.mesh.indices;
    const W = worn.g.mesh.wallAlbedo as Float32Array;
    const count = (b: Built): { faces: number; leaning: number } => {
      const Pb = b === worn ? P : b.g.mesh.positions;
      const Ib = b === worn ? I : b.g.mesh.indices;
      const Wb = b === worn ? W : (b.g.mesh.wallAlbedo as Float32Array);
      let faces = 0;
      let leaning = 0;
      for (const t of b.tiles) {
        for (let k = b.g.indexStart[t] as number; k < (b.rockI.get(t) as number); k += 3) {
          const a = Ib[k] as number;
          const bb = Ib[k + 1] as number;
          const c = Ib[k + 2] as number;
          if ((Wb[a] as number) < 0) continue;
          const ux = (Pb[bb * 3] as number) - (Pb[a * 3] as number), uy = (Pb[bb * 3 + 1] as number) - (Pb[a * 3 + 1] as number), uz = (Pb[bb * 3 + 2] as number) - (Pb[a * 3 + 2] as number);
          const vx = (Pb[c * 3] as number) - (Pb[a * 3] as number), vy = (Pb[c * 3 + 1] as number) - (Pb[a * 3 + 1] as number), vz = (Pb[c * 3 + 2] as number) - (Pb[a * 3 + 2] as number);
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const l = Math.hypot(nx, ny, nz);
          if (l < 1e-12) continue;
          faces++;
          if (Math.abs(ny / l) > 1e-4) leaning++;
        }
      }
      return { faces, leaning };
    };
    const now = count(worn);
    const was = count(blocks);
    note(`${id}: face triangles worn ${now.faces} (${now.leaning} leaning), blocks ${was.faces} (${was.leaning} leaning)`);
    expect(now.faces).toBeGreaterThan(1000);
    expect(now.leaning).toBe(0);
    expect(was.leaning).toBeGreaterThan(1000);
    // The brow: every triangle of a top with a corner that carries the brow's normal lies level. It is rounded in the
    // light alone; a bevel that fell stood as teeth and holes where two cells' faces part.
    const N = worn.g.mesh.normals as Float32Array;
    let strips = 0;
    let fallen = 0;
    for (const t of worn.tiles) {
      for (let k = worn.g.indexStart[t] as number; k < (worn.rockI.get(t) as number); k += 3) {
        const tri = [I[k] as number, I[k + 1] as number, I[k + 2] as number];
        if ((W[tri[0] as number] as number) >= 0) continue;
        if (!tri.some((v) => Math.abs((N[v * 3 + 1] as number) - Math.SQRT1_2) <= 1e-4)) continue;
        strips++;
        const ys = tri.map((v) => P[v * 3 + 1] as number);
        if (Math.max(...ys) - Math.min(...ys) > 1e-6) fallen++;
      }
    }
    note(`${id}: triangles of a top with a brow corner ${strips}, ${fallen} of them not level`);
    expect(strips).toBeGreaterThan(BROWS[id]);
    expect(fallen).toBe(0);
  });

  it('the brow is in the light: a top\'s corner on a drop and the head of the face under it carry one normal, half-way from up to the face\'s', () => {
    let brows = 0;
    let faced = 0;
    let matched = 0;
    let widest = 0;
    let heads = 0;
    let headsMet = 0;
    for (const t of worn.tiles) {
      const { tops, faces } = cornersOf(worn, t);
      for (const [key, list] of tops) {
        for (const top of list) {
          // Half-way from straight up to a level normal: 45 degrees off the vertical.
          if (Math.abs(top.ny - Math.SQRT1_2) > 1e-4) continue;
          brows++;
          // A face the camera never sees is not drawn (a north or west one): such a corner has no head under it.
          const under = (faces.get(key) ?? []).filter((f) => Math.abs(f.ny - Math.SQRT1_2) <= 1e-4);
          if (under.length === 0) continue;
          faced++;
          const nearest = Math.min(...under.map((f) => degrees(f, top)));
          if (nearest < 0.1) matched++;
          widest = Math.max(widest, nearest);
        }
      }
      for (const [key, list] of faces) {
        for (const f of list) {
          if (Math.abs(f.ny - Math.SQRT1_2) > 1e-4) continue;
          heads++;
          if ((tops.get(key) ?? []).some((top) => Math.abs(top.ny - Math.SQRT1_2) <= 1e-4)) headsMet++;
        }
      }
    }
    note(`${id}: brow corners on tops ${brows}, ${faced} with a face head under them: ${matched} of the same normal to a tenth of a degree, the widest apart ${widest.toFixed(3)} degrees; face heads ${heads}, ${headsMet} under a top's brow corner`);
    expect(brows).toBeGreaterThan(BROWS[id]);
    expect(faced).toBeGreaterThan(BROWS[id] / 2);
    // A corner on one drop carries that face's own head normal; a corner where two of the block's drops meet takes
    // their middle, so it matches neither to the hair. Measured: 0.85 match on both maps, the widest apart 16 and 42 degrees.
    expect(matched / faced).toBeGreaterThan(0.8);
    expect(widest).toBeLessThan(BROW_APART);
    expect(heads).toBeGreaterThan(BROWS[id]);
    expect(headsMet / heads).toBeGreaterThan(0.99);
  });

  it('no crease in the light: where two faces meet, their normals part by a fifth of what the blocks\' do', () => {
    const creases = (b: Built): { n: number; mean: number } => {
      let n = 0;
      let sum = 0;
      for (const t of b.tiles) {
        for (const list of cornersOf(b, t).faces.values()) {
          for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
              n++;
              sum += degrees(list[i] as Corner, list[j] as Corner);
            }
          }
        }
      }
      return { n, mean: n === 0 ? 0 : sum / n };
    };
    const now = creases(worn);
    const was = creases(blocks);
    note(`${id}: face corners that meet, worn ${now.n} at a mean of ${now.mean.toFixed(1)} degrees apart, blocks ${was.n} at ${was.mean.toFixed(1)}`);
    expect(now.n).toBeGreaterThan(500);
    // Measured: 9.1 against 51.7 on Deir Amun III, 9.6 against 50.6 on Tel Marum.
    expect(now.mean).toBeLessThan(12);
    expect(was.mean).toBeGreaterThan(40);
  });
});

/** The most bed planes the ledges under one height of a worn wall lie on, map-wide: a standing wall's one or two, and a
 *  collapsed stretch's own. */
const WORN_PLANES = 4;
/** Fewer brow corners than this on a map's tops and the brow is not being drawn: about half of what each map has. */
const BROWS: Record<Bank, number> = { deir_amun_3: 500, tel_marum: 900 };
/** The most a top's brow corner and the nearest face head under it may part, in degrees: half a right angle, the most the
 *  middle of two faces that meet square can stand from either. */
const BROW_APART = 46;
/** A ridge tile in the decor grid (`DECOR_RIDGE`), restated. */
const RIDGE = 4;
/** The stones' numbers (`CLIFF_WORN_STONE_*`), restated: the tallest in levels, how far in a stone's middle lies, the most on
 *  a rock one tile thick, a stone's half-width at the most, a run's length and its distance from the side's ends. */
const STONE_RISE = 0.25;
const STONE_IN_MIN = 0.15;
const STONE_IN_MAX = 0.35;
const STONE_IN_THIN = 0.5;
const STONE_ACROSS = 0.11;
const STONE_RUN_MIN = 0.3;
const STONE_RUN_MAX = 0.8;
const STONE_END = 0.1;
/** The sides of a flat-topped rock tile that meet open ground of its own level (Deir Amun III's grid has 96 such sides of
 *  rock, counted apart from this code by the coast's builder; five are of its six smooth-summit tiles, which take no
 *  stones), and floors under what each map was measured to have: 74 and 50 rock tiles with stones, 381 and 1,196 floor
 *  vertices in the open ground's tone. */
const LEVEL_SIDES: Record<Bank, number> = { deir_amun_3: 91, tel_marum: 0 };
const STONE_TILES: Record<Bank, number> = { deir_amun_3: 60, tel_marum: 30 };
const FLOOR_VERTICES: Record<Bank, number> = { deir_amun_3: 300, tel_marum: 900 };
