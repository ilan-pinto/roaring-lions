/**
 * GH-3187: a ridge ONE TILE WIDE is drawn as a hump of rock inside its own tile (`terrain/crown.ts` `ridgeHumps`,
 * `terrain/surface.ts` `humpRise`), on the maps that cut their cliffs.
 *
 * What these checks hold, each from the picture runs that asked for it (run 13: the cut rib read as a palisade; run 14: the
 * smooth summit read as land but left a hole at a standing block, spread half a tile onto the ground beside it and had a
 * bare foot):
 *  - which tiles are humps, on the four Tel Marum maps, and that the sim's grid is untouched;
 *  - no hole: a hump's mesh comes down to the ground along every side it shares with anything that is not a hump, and
 *    meets a hump beside it vertex for vertex;
 *  - the ground beside a hump is the ground the map has with that ridge cut as a cliff, to the bit: a vehicle parked there
 *    stands as level as it does today;
 *  - the lowest crest stands about 3 m over the ground on its higher side;
 *  - scrub and small stones stand along the seen foot, inside the ridge's own tile.
 *
 * Oracles are literals: counts and metres restated from the maps and the brief, never imported from the code under test.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import {
  buildGroundTiled,
  buildTerrainSurface,
  crownMask,
  drawnRidges,
  fieldWorldY,
  HUMP_FOOT_MAX,
  HUMP_FOOT_MIN,
  humpRiseAt,
  isTerrace,
  liftCrowns,
  smoothLevel,
  terrainSurfaceFrom,
  unterraceCrowns,
  type DecorPlacement,
  type TerrainInput,
  type TerrainSurface,
} from '@lions/render/terrain';
import { landTonesFor } from './renderer-options';

/** A measurement line, printed only when `LAND_NOTES` is set. */
const note = (line: string): void => {
  if (process.env.LAND_NOTES !== undefined) console.log(line);
};

const BG = paletteColor('shadow.1');
/** One elevation level in world units, restated: 0.7655 m at 3 m a tile. */
const LEVEL = 0.255155;
/** One metre in world units, at 3 m a tile. */
const METRE = 1 / 3;
/**
 * The one-tile ridge tiles of each map, counted off the map files: a `^` whose two neighbours across it both lie a level or
 * more lower and are open ground, and that is not one of the map's small smooth summits. tel_marum_1's eight such tiles are
 * all summits already; tel_marum_3's five (row 17, columns 0 to 4) are a spine on a plateau, rock on both sides.
 */
const HUMPS: Record<string, number> = { tel_marum: 0, tel_marum_1: 0, tel_marum_2: 95, tel_marum_3: 0 };
const IDS = ['tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3'] as const;
const WITH_HUMPS = ['tel_marum_2'] as const;

interface Built {
  parsed: ReturnType<typeof parseMap>;
  sim: Sim;
  crown: Uint8Array;
  lifted: Uint8Array;
  input: TerrainInput;
  decor: readonly DecorPlacement[];
  surface: TerrainSurface;
  ground: ReturnType<typeof buildGroundTiled>;
}

const cache = new Map<string, Built>();
/** The terrain as the renderer composes it. `bare`: the map with its `land` block left out. */
function compose(id: string, quality: 'high' | 'medium' | 'low' = 'high', bare = false): Built {
  const key = `${id}:${quality}:${bare}`;
  const held = cache.get(key);
  if (held !== undefined) return held;
  const json = { ...(maps[id as MapId] as MapJson) };
  if (bare) delete json.land;
  const parsed = parseMap(json);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const tones = landTonesFor(parsed, quality);
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const lifted = liftCrowns(parsed.elevation, crown);
  const built = composeTerrainFrom(null, sim, parsed.decor, lifted, () => true, tones, paletteColor, BG, crown, false);
  const input = built.composed.input as TerrainInput;
  const out: Built = { parsed, sim, crown, lifted, input, decor: built.composed.decorPlacements, surface: buildTerrainSurface(input), ground: buildGroundTiled(input, tones, BG) };
  cache.set(key, out);
  return out;
}

const humpMask = (b: Built): Uint8Array => b.input.humps?.mask ?? new Uint8Array(b.input.width * b.input.height);

/** The vertices of tile `t`'s own top, each once: `[x, y, z, index]`. `faces`: its upright faces' vertices too. */
function tileVertices(b: Built, t: number, faces = false): [number, number, number, number][] {
  const P = b.ground.mesh.positions;
  const I = b.ground.mesh.indices;
  const wall = b.ground.mesh.wallAlbedo as Float32Array;
  const seen = new Set<number>();
  const out: [number, number, number, number][] = [];
  for (let k = b.ground.indexStart[t] as number; k < (b.ground.indexStart[t + 1] as number); k++) {
    const v = I[k] as number;
    if (seen.has(v) || (!faces && (wall[v] as number) >= 0)) continue;
    seen.add(v);
    out.push([P[v * 3] as number, P[v * 3 + 1] as number, P[v * 3 + 2] as number, v]);
  }
  return out;
}

/** The four sides of tile `(x, y)`: the neighbour across, and how to tell a vertex on the side and where along it. */
function sides(x: number, y: number): { nx: number; ny: number; on: (v: readonly number[]) => boolean; along: (v: readonly number[]) => number; at: (s: number) => [number, number] }[] {
  return [
    { nx: x - 1, ny: y, on: (v) => v[0] === x, along: (v) => (v[2] as number) - y, at: (s) => [x, y + s] },
    { nx: x + 1, ny: y, on: (v) => v[0] === x + 1, along: (v) => (v[2] as number) - y, at: (s) => [x + 1, y + s] },
    { nx: x, ny: y - 1, on: (v) => v[2] === y, along: (v) => (v[0] as number) - x, at: (s) => [x + s, y] },
    { nx: x, ny: y + 1, on: (v) => v[2] === y + 1, along: (v) => (v[0] as number) - x, at: (s) => [x + s, y + 1] },
  ];
}

describe('GH-3187 a one-tile ridge is a hump: which tiles, and the sim is not asked', () => {
  it.each(IDS)('%s has the humps its map file has one-tile ridges for', (id) => {
    const b = compose(id);
    let n = 0;
    for (const m of humpMask(b)) n += m;
    expect(n).toBe(HUMPS[id]);
    if (HUMPS[id] === 0) {
      // No hump: the build is handed the very levels it was given, and no hump layer.
      expect(b.input.humps).toBeUndefined();
      expect(b.input.elevation).toBe(b.lifted);
    }
  });

  it.each(WITH_HUMPS)('%s: a hump is rock the sim still blocks, drawn smooth, and the map\'s own grid is not written', (id) => {
    const b = compose(id);
    const fresh = parseMap(maps[id as MapId] as MapJson);
    expect(Array.from(b.parsed.elevation as Uint8Array)).toEqual(Array.from(fresh.elevation as Uint8Array));
    expect(Array.from(b.lifted)).toEqual(Array.from(liftCrowns(fresh.elevation, b.crown)));
    const mask = humpMask(b);
    for (let t = 0; t < mask.length; t++) {
      if (mask[t] === 0) continue;
      expect(b.sim.blocked[t]).toBe(1);
      expect(b.input.blocked[t]).toBe(0);
      expect(b.crown[t]).toBe(0);
      expect(isTerrace(b.surface, t % b.input.width, Math.floor(t / b.input.width))).toBe(false);
    }
  });

  it.each(WITH_HUMPS)('%s without its land block has no hump', (id) => {
    const b = compose(id, 'high', true);
    expect(b.input.humps).toBeUndefined();
    expect(b.input.elevation).toBe(b.lifted);
  });

  it.each(IDS)('%s with its summits not drawn (the crown debug layer hidden) has the same humps: a summit is never one', (id) => {
    const b = compose(id);
    // As the renderer composes it then: the raw grid, no crown. And as a harness does that passes no crown at all.
    const hidden = composeTerrainFrom(null, b.sim, b.parsed.decor, b.parsed.elevation, () => true, landTonesFor(b.parsed, 'high'), paletteColor, BG, null, false, true, 'whole', b.crown).composed.input as TerrainInput;
    const bare = composeTerrainFrom(null, b.sim, b.parsed.decor, b.parsed.elevation, () => true, landTonesFor(b.parsed, 'high'), paletteColor, BG).composed.input as TerrainInput;
    for (const input of [hidden, bare]) {
      let n = 0;
      for (const m of input.humps?.mask ?? []) n += m;
      expect(n).toBe(HUMPS[id]);
      for (let t = 0; t < b.crown.length; t++) if (b.crown[t] !== 0) expect(input.humps?.mask[t] ?? 0).toBe(0);
    }
  });

  it('the same arrays give the same humps and the same levels by reference, so a collapse still splices', () => {
    const b = compose('tel_marum_2');
    const a1 = drawnRidges(true, b.parsed.decor, b.lifted, b.crown, b.input.width, b.input.height);
    const a2 = drawnRidges(true, b.parsed.decor, b.lifted, b.crown, b.input.width, b.input.height);
    expect(a1).not.toBeNull();
    expect(a2).toBe(a1);
    expect(b.input.elevation).toBe(a1?.levels);
    expect(b.input.humps).toBe(a1?.humps);
    // And the renderer's own surface (what a mark or a shell's burst stands on) is the build's.
    const own = terrainSurfaceFrom(a1?.levels ?? null, unterraceCrowns(unterraceCrowns(b.sim.blocked, b.crown), (a1 as NonNullable<typeof a1>).humps.mask), b.input.width, b.input.height, a1?.humps ?? null);
    let compared = 0;
    const mask = humpMask(b);
    for (let t = 0; t < mask.length; t++) {
      if (mask[t] === 0) continue;
      const cx = (t % b.input.width) + 0.5;
      const cz = Math.floor(t / b.input.width) + 0.5;
      expect(smoothLevel(own, cx, cz)).toBe(smoothLevel(b.surface, cx, cz));
      expect(smoothLevel(own, cx, cz)).toBeGreaterThan((b.input.elevation as Uint8Array)[t] as number);
      compared++;
    }
    expect(compared).toBe(95);
  });
});

describe.each(WITH_HUMPS)('GH-3187 a one-tile ridge is a hump on %s: no hole, and the ground beside it is level', (id) => {
  it('the ground beside a hump is the ground the map has with that ridge cut as a cliff, to the bit', () => {
    const b = compose(id);
    const mask = humpMask(b);
    const { width, height } = b.input;
    // The same map with each hump tile a terrace again and no hump layer: how the ground lay before.
    const terraced = new Uint8Array(b.input.blocked);
    for (let t = 0; t < mask.length; t++) if (mask[t] !== 0) terraced[t] = 1;
    const before = buildTerrainSurface({ ...b.input, blocked: terraced, humps: null });
    let points = 0;
    let beside = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const t = y * width + x;
        if (mask[t] !== 0 || isTerrace(before, x, y)) continue;
        const near = (x > 0 && mask[t - 1] !== 0) || (x + 1 < width && mask[t + 1] !== 0) || (y > 0 && mask[t - width] !== 0) || (y + 1 < height && mask[t + width] !== 0);
        if (near) beside++;
        for (let j = 0; j <= 4; j++) {
          for (let i = 0; i <= 4; i++) {
            expect(smoothLevel(b.surface, x + i / 4, y + j / 4)).toBe(smoothLevel(before, x + i / 4, y + j / 4));
            points++;
          }
        }
      }
    }
    note(`[humps ${id}] ${points} points of open ground equal to the bit, ${beside} tiles of it beside a hump`);
    expect(beside).toBeGreaterThan(HUMPS[id] as number);
  });

  it('a hump comes down to the ground along every side it shares with what is not a hump, and meets a hump vertex for vertex', () => {
    const b = compose(id);
    const mask = humpMask(b);
    const { width, height } = b.input;
    const terraced = new Uint8Array(b.input.blocked);
    for (let t = 0; t < mask.length; t++) if (mask[t] !== 0) terraced[t] = 1;
    const before = buildTerrainSurface({ ...b.input, blocked: terraced, humps: null });
    let toOpen = 0;
    let toRock = 0;
    let toHump = 0;
    let worst = 0;
    for (let t = 0; t < mask.length; t++) {
      if (mask[t] === 0) continue;
      const x = t % width;
      const y = Math.floor(t / width);
      const own = tileVertices(b, t);
      // Twice an open tile's pieces: 9 x 9 vertices.
      expect(own.length).toBe(81);
      // And no upright face of its own, but the map's skirt where the tile stands on the rim: a hump is one surface.
      if (x + 1 < width && y + 1 < height) expect(tileVertices(b, t, true).length).toBe(81);
      for (const side of sides(x, y)) {
        const mine = own.filter(side.on).sort((p, q) => side.along(p) - side.along(q));
        expect(mine.length).toBe(9);
        const inside = side.nx >= 0 && side.ny >= 0 && side.nx < width && side.ny < height;
        const nt = side.ny * width + side.nx;
        if (inside && mask[nt] !== 0) {
          const theirs = tileVertices(b, nt)
            .filter((v) => (side.nx !== x ? v[0] === Math.max(x, side.nx) : v[2] === Math.max(y, side.ny)))
            .sort((p, q) => side.along(p) - side.along(q));
          expect(theirs.map((v) => [v[0], v[1], v[2]])).toEqual(mine.map((v) => [v[0], v[1], v[2]]));
          toHump++;
          continue;
        }
        // Not a hump across this side: the hump stands at 0 here. Its nine vertices lie on the four straight pieces the
        // ground is drawn in along a tile's side, at the height the ground had there before the ridge was a hump.
        const knot = (k: number): number => {
          const [px, pz] = side.at(k / 4);
          return smoothLevel(before, px, pz) * LEVEL;
        };
        for (const v of mine) {
          const s = side.along(v) * 4;
          const k = Math.min(3, Math.floor(s + 1e-9));
          const want = knot(k) * (1 - (s - k)) + knot(k + 1) * (s - k);
          worst = Math.max(worst, Math.abs((v[1] as number) - want));
        }
        const open = inside && b.input.blocked[nt] === 0;
        if (!open) {
          toRock++;
          continue;
        }
        // Open ground across: its own five vertices on this side are those knots, so the two meshes share the line.
        const theirs = tileVertices(b, nt).filter((v) => (side.nx !== x ? v[0] === Math.max(x, side.nx) : v[2] === Math.max(y, side.ny)));
        if (theirs.length === 5) {
          for (const v of theirs) worst = Math.max(worst, Math.abs((v[1] as number) - knot(Math.round(side.along(v) * 4))));
          toOpen++;
        }
      }
    }
    note(`[humps ${id}] sides: ${toOpen} to open ground, ${toRock} to standing rock or the rim, ${toHump} to a hump; worst gap ${worst.toExponential(2)} world units`);
    // 0.03 mm: the mesh holds 32-bit floats.
    expect(worst).toBeLessThan(1e-5);
    expect(toOpen).toBeGreaterThan(HUMPS[id] as number);
    expect(toHump).toBeGreaterThan(0);
  });

  it('the lowest crest stands about 3 m over the ground on its higher side, and none is clamped at the grid\'s top', () => {
    const b = compose(id);
    const mask = humpMask(b);
    const { width } = b.input;
    const raw = b.parsed.elevation as Uint8Array;
    let least = Infinity;
    let most = 0;
    let leastOwn = Infinity;
    for (let t = 0; t < mask.length; t++) {
      if (mask[t] === 0) continue;
      let crest = -Infinity;
      for (const v of tileVertices(b, t)) crest = Math.max(crest, v[1] as number);
      // The higher of the two neighbours across the ridge (whichever way it runs, the pair that both lie lower).
      const own = raw[t] as number;
      const pairs = [[raw[t - 1] as number, raw[t + 1] as number], [raw[t - width] as number, raw[t + width] as number]].filter(([p, q]) => own - (p as number) >= 1 && own - (q as number) >= 1);
      expect(pairs.length).toBeGreaterThan(0);
      const higher = Math.max(...pairs.map(([p, q]) => Math.max(p as number, q as number)));
      least = Math.min(least, crest - higher * LEVEL);
      most = Math.max(most, crest - higher * LEVEL);
      leastOwn = Math.min(leastOwn, crest - own * LEVEL);
    }
    note(`[humps ${id}] crest over the higher side: ${(least / METRE).toFixed(2)} to ${(most / METRE).toFixed(2)} m; least over the tile's own level ${(leastOwn / METRE).toFixed(2)} m`);
    expect(least / METRE).toBeGreaterThanOrEqual(2.95);
    expect(most / METRE).toBeLessThanOrEqual(5.5);
    // Every crest stands over the level the sim blocks at, the crest's own sag taken off: one clamped at level 9 would
    // stand under it (run 14's 2.3 m humps).
    expect(leastOwn / METRE).toBeGreaterThan(0.5);
  });

  it('a flank starts at a foot that wanders inside the tile, is too steep to read as a ramp, and is earth low down and rock at the crest', () => {
    const b = compose(id);
    const mask = humpMask(b);
    const { width } = b.input;
    const N = b.ground.mesh.normals as Float32Array;
    const C = b.ground.mesh.colors;
    type V = [number, number, number, number];
    const tone = (v: V): [number, number, number] => [C[v[3] * 3] as number, C[v[3] * 3 + 1] as number, C[v[3] * 3 + 2] as number];
    const apart = (p: readonly number[], q: readonly number[]): number => Math.hypot((p[0] as number) - (q[0] as number), (p[1] as number) - (q[1] as number), (p[2] as number) - (q[2] as number));
    let runs = 0;
    const feet: number[] = [];
    const low: number[] = [];
    const high: number[] = [];
    const lowRock: number[] = [];
    let leastLean = Infinity;
    let footRock = 0;
    let crestApart = Infinity;
    for (let t = 0; t < mask.length; t++) {
      if (mask[t] === 0) continue;
      const x = t % width;
      const y = Math.floor(t / width);
      const own = tileVertices(b, t);
      // A tile in the middle of a west-east run: humps west and east, open ground north and south.
      if (!(mask[t - 1] !== 0 && mask[t + 1] !== 0 && mask[t - width] === 0 && mask[t + width] === 0 && b.input.blocked[t - width] === 0 && b.input.blocked[t + width] === 0)) continue;
      runs++;
      // The column of vertices up the middle of the tile, north line to south line: line, foot, two rows, crest, and back.
      const col = own.filter((v) => v[0] === x + 0.5).sort((p, q) => (p[2] as number) - (q[2] as number)) as V[];
      expect(col.length).toBe(9);
      const [line, foot, row1, row2, crest] = [col[8] as V, col[7] as V, col[6] as V, col[5] as V, col[4] as V];
      // The foot's vertex is ON the rock's foot: 0.1 to 0.6 m inside the tile and at the ground's own height.
      const inBy = y + 1 - foot[2];
      feet.push(inBy);
      // (The mesh holds 32-bit floats.)
      expect(inBy).toBeGreaterThanOrEqual(HUMP_FOOT_MIN - 1e-5);
      expect(inBy).toBeLessThanOrEqual(HUMP_FOOT_MAX + 1e-5);
      expect(Math.abs(foot[1] - fieldWorldY(b.surface, foot[0], foot[2]))).toBeLessThan(0.02 * METRE);
      expect(Math.abs((col[1] as V)[1] - fieldWorldY(b.surface, (col[1] as V)[0], (col[1] as V)[2]))).toBeLessThan(0.02 * METRE);
      const rise = crest[1] - foot[1];
      low.push((row1[1] - foot[1]) / rise);
      high.push((row2[1] - foot[1]) / rise);
      // The south flank's own rows lean south (+z).
      for (const v of [row1, row2]) leastLean = Math.min(leastLean, N[v[3] * 3 + 2] as number);
      // Tone: how far each vertex is from the ground's tone at the tile's line, as a share of the crest's distance.
      const full = apart(tone(crest), tone(line));
      crestApart = Math.min(crestApart, full);
      footRock = Math.max(footRock, apart(tone(foot), tone(line)) / full);
      lowRock.push(apart(tone(row1), tone(line)) / full);
    }
    const lo = (a: number[]): number => Math.min(...a);
    const hi = (a: number[]): number => Math.max(...a);
    note(`[humps ${id}] ${runs} mid-run tiles: foot ${lo(feet).toFixed(3)}..${hi(feet).toFixed(3)} tiles in; first row at ${lo(low).toFixed(2)}..${hi(low).toFixed(2)} of the crest, second ${lo(high).toFixed(2)}..${hi(high).toFixed(2)}; least southward lean ${leastLean.toFixed(2)}`);
    note(`[humps ${id}] tone: crest ${crestApart.toFixed(3)} from the ground at the least; foot at most ${footRock.toFixed(3)} of that, first row ${lo(lowRock).toFixed(2)}..${hi(lowRock).toFixed(2)}`);
    expect(runs).toBeGreaterThan(20);
    // The foot is not one line along the run.
    expect(hi(feet) - lo(feet)).toBeGreaterThan(0.1);
    // A fifth of the way from the foot to the tile's middle the rock already stands a sixth to a half of its height (0.18
    // to 0.50 measured); half way, over half (0.54 to 0.90).
    expect(lo(low)).toBeGreaterThan(0.15);
    expect(hi(low)).toBeLessThan(0.55);
    expect(lo(high)).toBeGreaterThan(0.5);
    expect(hi(high)).toBeLessThan(0.97);
    expect(leastLean).toBeGreaterThan(0.5);
    // Earth at the foot, rock at the crest, and the first row up neither everywhere: the earth's edge wanders.
    expect(crestApart).toBeGreaterThan(0.05);
    expect(footRock).toBeLessThan(0.08);
    expect(lo(lowRock)).toBeLessThan(0.15);
    expect(hi(lowRock)).toBeGreaterThan(0.6);
  });

  it('the grain is not drawn out up a flank: the texture runs on with the rise, and plainly where the hump has not risen', () => {
    const b = compose(id);
    const mask = humpMask(b);
    const { width } = b.input;
    const UV = b.ground.mesh.groundUv as Float32Array;
    let runs = 0;
    let least = Infinity;
    for (let t = 0; t < mask.length; t++) {
      if (mask[t] === 0) continue;
      const x = t % width;
      if (!(mask[t - 1] !== 0 && mask[t + 1] !== 0 && mask[t - width] === 0 && mask[t + width] === 0)) continue;
      runs++;
      const col = tileVertices(b, t).filter((v) => v[0] === x + 0.5).sort((p, q) => (p[2] as number) - (q[2] as number));
      const uv = (k: number): [number, number] => [UV[(col[k] as number[])[3] as number * 2] as number, UV[((col[k] as number[])[3] as number) * 2 + 1] as number];
      // On the tile's line and on the foot the projection is the plain one, straight down.
      // (The foot's vertex is on the foot to a few millimetres, so its lean is a few thousandths of a tile at the most.)
      for (const k of [0, 1, 7, 8]) {
        expect(Math.abs(uv(k)[0] - ((col[k] as number[])[0] as number))).toBeLessThan(k === 0 || k === 8 ? 1e-6 : 0.005);
        expect(Math.abs(uv(k)[1] - ((col[k] as number[])[2] as number))).toBeLessThan(k === 0 || k === 8 ? 1e-6 : 0.005);
      }
      // Up the south flank, foot to crest: the texture covers a length near the face's own, where straight down it would
      // cover the 0.3 to 0.47 of a tile the face stands over (a grain drawn out three times and more).
      for (const [p, q] of [[7, 6], [6, 5], [5, 4]] as const) {
        const face = Math.hypot(((col[p] as number[])[1] as number) - ((col[q] as number[])[1] as number), ((col[p] as number[])[2] as number) - ((col[q] as number[])[2] as number));
        const tex = Math.hypot(uv(p)[0] - uv(q)[0], uv(p)[1] - uv(q)[1]);
        if (face > 0.1) least = Math.min(least, tex / face);
      }
    }
    note(`[humps ${id}] ${runs} mid-run tiles: the least texture length to face length up a south flank ${least.toFixed(2)}`);
    expect(runs).toBeGreaterThan(20);
    // 0.54 measured. Projected straight down, the first piece over the foot covers a tenth to a third of its own length.
    expect(least).toBeGreaterThan(0.45);
  });
});

describe('GH-3187 a one-tile ridge is a hump: scrub and small stones along the seen foot, inside its own tile', () => {
  /** What stands on hump tiles, each with how far it is from the nearer seen foot (east or south side) with open ground beyond. */
  function onHumps(b: Built): { p: DecorPlacement; inBy: number; east: boolean }[] {
    const mask = humpMask(b);
    const { width, height } = b.input;
    const out: { p: DecorPlacement; inBy: number; east: boolean }[] = [];
    for (const p of b.decor) {
      const x = Math.floor(p.x);
      const y = Math.floor(p.z);
      if (x < 0 || y < 0 || x >= width || y >= height || mask[y * width + x] === 0) continue;
      const open = (nx: number, ny: number): boolean => nx < width && ny < height && mask[ny * width + nx] === 0 && b.input.blocked[ny * width + nx] === 0 && b.input.cover[ny * width + nx] === 0;
      const east = open(x + 1, y) ? x + 1 - p.x : Infinity;
      const south = open(x, y + 1) ? y + 1 - p.z : Infinity;
      out.push({ p, inBy: Math.min(east, south), east: east < south });
    }
    return out;
  }

  it('on High: bushes and stones no bigger than a cut wall\'s, each on the level strip in front of a seen foot and at the ground\'s height', () => {
    const b = compose('tel_marum_2');
    const all = onHumps(b);
    const bushes = all.filter((e) => e.p.family !== 'rock' && e.p.family !== 'slab');
    const stones = all.filter((e) => e.p.family === 'rock' || e.p.family === 'slab');
    note(`[humps tel_marum_2] on hump tiles: ${bushes.length} bushes (${[...new Set(bushes.map((e) => e.p.family))].join(',')}), ${stones.length} stones; in by ${Math.min(...all.map((e) => e.inBy)).toFixed(3)}..${Math.max(...all.map((e) => e.inBy)).toFixed(3)} tiles`);
    expect(bushes.length).toBeGreaterThan(20);
    expect(stones.length).toBeGreaterThan(30);
    // Both seen feet are dressed: the south foot of a ridge that runs west-east, the east foot of one that runs north-south.
    const eastFoot = all.filter((e) => e.east).length;
    note(`[humps tel_marum_2] at an east foot ${eastFoot}, at a south foot ${all.length - eastFoot}`);
    expect(eastFoot).toBeGreaterThan(10);
    expect(all.length - eastFoot).toBeGreaterThan(10);
    let highest = 0;
    for (const e of all) {
      // In front of the rock: between the tile's line and the furthest foot, on ground the hump has not raised, and at
      // that ground's own height (run 15's bushes stood on the face, up to 1.8 m up it).
      expect(e.inBy).toBeGreaterThan(0.4 * HUMP_FOOT_MIN);
      expect(e.inBy).toBeLessThan(HUMP_FOOT_MAX);
      expect(humpRiseAt(b.surface, e.p.x, e.p.z)).toBe(0);
      highest = Math.max(highest, Math.abs(e.p.y - fieldWorldY(b.surface, e.p.x, e.p.z)));
    }
    note(`[humps tel_marum_2] the furthest any of them stands from the ground's own height: ${(highest / METRE).toFixed(4)} m`);
    expect(highest).toBeLessThan(1e-9);
    for (const e of stones) {
      expect(e.p.small).toBe(true);
      expect(e.p.scale).toBeLessThanOrEqual(e.p.family === 'rock' ? 0.5 : 1);
    }
    for (const e of bushes) {
      expect(new Set(bushes.map((q) => q.p.family)).size).toBe(1);
      expect(e.p.scale).toBeLessThanOrEqual(1.4);
      expect(e.p.scale).toBeGreaterThanOrEqual(0.9);
    }
  });

  it('the scrub stands in groups of one to three with gaps, never in a row along the ridge', () => {
    // Bushes 0.6 of a tile apart or less are one group (the measure the wall's foot is held to).
    const bushes = onHumps(compose('tel_marum_2')).filter((e) => e.p.family !== 'rock' && e.p.family !== 'slab').map((e) => e.p);
    const group = bushes.map(() => -1);
    const sizes = [0, 0, 0, 0, 0];
    for (let i = 0; i < bushes.length; i++) {
      if (group[i] !== -1) continue;
      const open = [i];
      group[i] = i;
      let run = 0;
      while (open.length > 0) {
        const at = bushes[open.pop() as number] as DecorPlacement;
        run++;
        for (let j = 0; j < bushes.length; j++) {
          const q = bushes[j] as DecorPlacement;
          if (group[j] !== -1 || Math.hypot(q.x - at.x, q.z - at.z) > 0.6) continue;
          group[j] = i;
          open.push(j);
        }
      }
      sizes[Math.min(4, run)]++;
    }
    note(`[humps tel_marum_2] scrub groups of 1, 2, 3 and more: ${sizes.slice(1).join(', ')}`);
    expect(sizes[4]).toBe(0);
    expect(sizes[1]).toBeGreaterThan(5);
    expect((sizes[2] as number) + (sizes[3] as number)).toBeGreaterThan(5);
  });

  it('on Medium one bush a foot at most, and on Low none; the stones stay', () => {
    const high = onHumps(compose('tel_marum_2'));
    const medium = onHumps(compose('tel_marum_2', 'medium'));
    const low = onHumps(compose('tel_marum_2', 'low'));
    const bushes = (a: { p: DecorPlacement }[]): number => a.filter((e) => e.p.family !== 'rock' && e.p.family !== 'slab').length;
    const stones = (a: { p: DecorPlacement }[]): number => a.length - bushes(a);
    note(`[humps tel_marum_2] bushes high ${bushes(high)}, medium ${bushes(medium)}, low ${bushes(low)}; stones ${stones(high)}, ${stones(medium)}, ${stones(low)}`);
    expect(bushes(low)).toBe(0);
    expect(bushes(medium)).toBeGreaterThan(0);
    expect(bushes(medium)).toBeLessThan(bushes(high));
    expect(stones(medium)).toBe(stones(high));
    expect(stones(low)).toBe(stones(high));
  });
});
