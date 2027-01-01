/**
 * GH-3187: a ridge ONE TILE WIDE is drawn as a hump (`terrain/crown.ts` `ridgeHumps`, `terrain/surface.ts` `humpRise`), on
 * the maps that cut their cliffs: a rise on the open ground's own field, from a foot about a metre into the open tile on
 * either side to a crest in the middle of the ridge's tile.
 *
 * What these checks hold, each from the picture runs that asked for it (run 13: the cut rib read as a palisade; run 14: the
 * smooth summit read as land but left a hole at a standing block and had a bare foot; runs 15 and 16: a hump kept inside
 * its own tile read as a wall):
 *  - which tiles are humps, on the four Tel Marum maps, and that the sim's grid is untouched;
 *  - no hole: a hump and the open tile its flank runs into meet vertex for vertex, and where either meets a tile drawn more
 *    coarsely or a wall, its vertices lie on that tile's own straight pieces;
 *  - the ground beyond a flank's reach (1.35 m from the ridge's tile at the most) is the ground the map has with that
 *    ridge cut as a cliff, to the bit;
 *  - the lowest crest stands about 3 m over the ground on its higher side;
 *  - the flank's foot is drawn where it is, wanders, and is earth; the crest is rock;
 *  - the ground image is never drawn out into lines on the two flanks the camera sees;
 *  - scrub and small stones stand low on the seen flank, on the ground as it is drawn.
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
  humpFlankAt,
  humpRiseAt,
  humpRockAt,
  isTerrace,
  liftCrowns,
  smoothLevel,
  surfaceWorldY,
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
/**
 * GH-3389: two hill maps whose humps touch at corners and are drawn joined (`land-joins.test.ts`). The mesh rules hold on
 * them too. Their ridges are short, so the checks that read a long straight run stay on Tel Marum II.
 * Per map: its humps, and how many sides with moved rows there must at least be to look at (Umm Zeitoun III's humps stand
 * alone, so no two flank tiles share a foot).
 */
const JOINED: Record<string, [number, number]> = { qarn_hadid_3: [55, 11], umm_zeitoun_3: [11, 0] };
const MESHED = [...WITH_HUMPS, ...Object.keys(JOINED)];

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
  // A mound's own shape is read straight. The curve that bends it (`land.outline`) is held by `land-round.test.ts`.
  else if (json.land !== undefined) {
    json.land = { ...json.land };
    delete json.land.outline;
  }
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
    const own = terrainSurfaceFrom(a1?.levels ?? null, unterraceCrowns(unterraceCrowns(b.sim.blocked, b.crown), (a1?.humps as NonNullable<NonNullable<typeof a1>['humps']>).mask), b.input.width, b.input.height, a1?.humps ?? null);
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

/** The flank's reach, restated in tiles of 3 m: 0.9 to 1.35 m. */
const REACH_MIN = 0.3;
const REACH_MAX = 0.45;

describe.each(MESHED)('GH-3187 a one-tile ridge is a hump on %s: no hole, and the ground beyond its flank is as it was', (id) => {
  const [humps, movedSides] = JOINED[id] ?? [HUMPS[id] as number, (HUMPS[id] as number) + 1];
  it('the ground beyond a flank is the ground the map has with that ridge cut as a cliff, to the bit, and a flank reaches 1.35 m at the most', () => {
    const b = compose(id);
    const mask = humpMask(b);
    const { width, height } = b.input;
    // The same map with each hump tile a terrace again and no hump layer: how the ground lay before.
    const terraced = new Uint8Array(b.input.blocked);
    for (let t = 0; t < mask.length; t++) if (mask[t] !== 0) terraced[t] = 1;
    const before = buildTerrainSurface({ ...b.input, blocked: terraced, humps: null });
    /** How far `(px, pz)` is from the nearest hump tile, in tiles. */
    const fromHump = (px: number, pz: number): number => {
      let least = Infinity;
      const tx = Math.floor(px);
      const ty = Math.floor(pz);
      for (let y = ty - 2; y <= ty + 2; y++) {
        for (let x = tx - 2; x <= tx + 2; x++) {
          if (x < 0 || y < 0 || x >= width || y >= height || mask[y * width + x] === 0) continue;
          least = Math.min(least, Math.hypot(Math.max(x - px, 0, px - x - 1), Math.max(y - pz, 0, pz - y - 1)));
        }
      }
      return least;
    };
    let same = 0;
    let risen = 0;
    let flanks = 0;
    let furthest = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const t = y * width + x;
        if (mask[t] !== 0 || isTerrace(before, x, y)) continue;
        if (humpFlankAt(b.surface, x, y)) flanks++;
        for (let j = 0; j <= 8; j++) {
          for (let i = 0; i <= 8; i++) {
            const px = x + i / 8;
            const pz = y + j / 8;
            const now = smoothLevel(b.surface, px, pz);
            const was = smoothLevel(before, px, pz);
            const d = fromHump(px, pz);
            if (now !== was) {
              // Only a flank moves the ground, only upward, and only within its reach of a hump.
              // Falsify: `HUMP_REACH_MAX` -> 0.55 in `surface.ts`.
              expect(now).toBeGreaterThan(was);
              expect(d).toBeLessThan(REACH_MAX);
              furthest = Math.max(furthest, d);
              risen++;
            } else {
              same++;
            }
            if (d > REACH_MAX) expect(now).toBe(was);
          }
        }
      }
    }
    note(`[humps ${id}] open ground: ${same} points as they were, ${risen} on a flank (the furthest ${(furthest * 3).toFixed(2)} m from the ridge's tile); ${flanks} flank tiles`);
    expect(flanks).toBeGreaterThan(humps);
    expect(risen).toBeGreaterThan(humps);
    // A flank does run out of the ridge's tile: two thirds of a metre or more somewhere. Falsify: `(d + reach)` -> `d`.
    expect(furthest * 3).toBeGreaterThan(0.66);
    expect(furthest * 3).toBeLessThan(1.36);
  });

  it('a hump and its flank are one mesh: vertex for vertex where two finely drawn tiles meet, and on the other tile\'s straight pieces where one meets a coarser tile or a wall', () => {
    const b = compose(id);
    const mask = humpMask(b);
    const { width, height } = b.input;
    const fine = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && (mask[y * width + x] !== 0 || humpFlankAt(b.surface, x, y));
    let toFine = 0;
    let toPlain = 0;
    let toWall = 0;
    let moved = 0;
    let worst = 0;
    for (let t = 0; t < mask.length; t++) {
      const x = t % width;
      const y = Math.floor(t / width);
      if (!fine(x, y)) continue;
      const own = tileVertices(b, t);
      // Twice an open tile's pieces: 9 x 9 vertices.
      expect(own.length).toBe(81);
      // A hump has no upright face of its own, but the map's skirt where the tile stands on the rim: it is one surface.
      if (mask[t] !== 0 && x + 1 < width && y + 1 < height) expect(tileVertices(b, t, true).length).toBe(81);
      for (const side of sides(x, y)) {
        const mine = own.filter(side.on).sort((p, q) => side.along(p) - side.along(q));
        expect(mine.length).toBe(9);
        const nt = side.ny * width + side.nx;
        if (fine(side.nx, side.ny)) {
          // Two finely drawn tiles: the same nine vertices, wherever either moved its rows.
          const theirs = tileVertices(b, nt)
            .filter((v) => (side.nx !== x ? v[0] === Math.max(x, side.nx) : v[2] === Math.max(y, side.ny)))
            .sort((p, q) => side.along(p) - side.along(q));
          expect(theirs.map((v) => [v[0], v[1], v[2]])).toEqual(mine.map((v) => [v[0], v[1], v[2]]));
          if (mine.some((v) => Math.abs(side.along(v) * 8 - Math.round(side.along(v) * 8)) > 1e-6)) moved++;
          toFine++;
          continue;
        }
        // A coarser tile, a wall or the rim across this side: the nine vertices stand evenly, and lie on the four straight
        // pieces the ground is drawn in along a tile's side, at the height the ground is drawn at there.
        const knot = (k: number): number => {
          const [px, pz] = side.at(k / 4);
          return smoothLevel(b.surface, px, pz) * LEVEL;
        };
        mine.forEach((v, k) => expect(Math.abs(side.along(v) - k / 8)).toBeLessThan(1e-6));
        for (const v of mine) {
          const s = side.along(v) * 4;
          const k = Math.min(3, Math.floor(s + 1e-9));
          const want = knot(k) * (1 - (s - k)) + knot(k + 1) * (s - k);
          worst = Math.max(worst, Math.abs((v[1] as number) - want));
        }
        const inside = side.nx >= 0 && side.ny >= 0 && side.nx < width && side.ny < height;
        const theirs = inside ? tileVertices(b, nt).filter((v) => (side.nx !== x ? v[0] === Math.max(x, side.nx) : v[2] === Math.max(y, side.ny))) : [];
        if (theirs.length === 5) {
          // Open ground across: its own five vertices on this side are those knots, so the two meshes share the line.
          for (const v of theirs) worst = Math.max(worst, Math.abs((v[1] as number) - knot(Math.round(side.along(v) * 4))));
          toPlain++;
        } else {
          toWall++;
        }
      }
    }
    note(`[humps ${id}] sides of finely drawn tiles: ${toFine} to another (${moved} with moved rows on the line), ${toPlain} to plain open ground, ${toWall} to a wall or the rim; worst gap ${worst.toExponential(2)} world units`);
    // 0.03 mm: the mesh holds 32-bit floats.
    expect(worst).toBeLessThan(1e-5);
    expect(toFine).toBeGreaterThan(2 * humps);
    expect(toPlain).toBeGreaterThan(humps);
    expect(toWall).toBeGreaterThan(0);
    // The check on moved rows had lines to look at: two flank tiles in a row share a line their foot's row crosses.
    expect(moved).toBeGreaterThanOrEqual(movedSides);
  });
});

describe.each(WITH_HUMPS)('GH-3187 a long one-tile ridge on %s: its crest, its foot and its tone', (id) => {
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

  it('a flank\'s foot is drawn where it is, 0.9 to 1.35 m out and not on one line; the flank is earth out there and rock at the crest', () => {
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
    const onLine: number[] = [];
    const lineRock: number[] = [];
    const ownLine: number[] = [];
    let leastLean = Infinity;
    let footRise = 0;
    let footRock = 0;
    let outerRock = 0;
    let crestApart = Infinity;
    let steepest = 0;
    let gentlest = 0;
    for (let t = 0; t < mask.length; t++) {
      if (mask[t] === 0) continue;
      const x = t % width;
      const y = Math.floor(t / width);
      // A tile in the middle of a west-east run: humps west and east, and plain open ground two tiles deep to the south.
      const south = t + width;
      if (!(mask[t - 1] !== 0 && mask[t + 1] !== 0 && mask[t - width] === 0 && humpFlankAt(b.surface, x, y + 1) && mask[south - 1] === 0 && mask[south + 1] === 0)) continue;
      if (b.input.blocked[south + width] !== 0 || mask[south + width] !== 0 || b.input.blocked[south - 1] !== 0 || b.input.blocked[south + 1] !== 0) continue;
      runs++;
      // The column of vertices up the middle of the two tiles: the hump's nine rows stand evenly, the flank's first three
      // rows out from the line are moved, the third ONTO the foot.
      const up = tileVertices(b, t).filter((v) => v[0] === x + 0.5).sort((p, q) => (p[2] as number) - (q[2] as number)) as V[];
      const out = tileVertices(b, south).filter((v) => v[0] === x + 0.5).sort((p, q) => (p[2] as number) - (q[2] as number)) as V[];
      expect(up.length).toBe(9);
      expect(out.length).toBe(9);
      up.forEach((v, k) => expect(Math.abs(v[2] - (y + k / 8))).toBeLessThan(1e-6));
      for (let k = 4; k <= 8; k++) expect(Math.abs((out[k] as V)[2] - (y + 1 + k / 8))).toBeLessThan(1e-6);
      const [crest, line, row1, row2, foot] = [up[4] as V, out[0] as V, out[1] as V, out[2] as V, out[3] as V];
      const outBy = foot[2] - (y + 1);
      feet.push(outBy);
      // (The mesh holds 32-bit floats.)
      expect(outBy).toBeGreaterThanOrEqual(REACH_MIN - 1e-5);
      expect(outBy).toBeLessThanOrEqual(REACH_MAX + 1e-5);
      expect(row1[2]).toBeGreaterThan(line[2]);
      expect(row2[2]).toBeGreaterThan(row1[2]);
      expect(foot[2]).toBeGreaterThan(row2[2]);
      // ON the foot: the ground has risen a centimetre at the most there, and not at all a row further out.
      const ground = (v: V): number => fieldWorldY(b.surface, v[0], v[2]);
      footRise = Math.max(footRise, foot[1] - ground(foot));
      expect((out[4] as V)[1]).toBeCloseTo(ground(out[4] as V), 6);
      const rise = crest[1] - ground(crest);
      onLine.push((line[1] - ground(line)) / rise);
      // The south flank leans south (+z) on both tiles: the hump's lower rows and the flank's inner ones.
      for (const v of [up[6] as V, up[7] as V, line, row1]) leastLean = Math.min(leastLean, N[v[3] * 3 + 2] as number);
      // No piece of the column is steeper than 75 degrees (a 3.7 m rise on the old 1.2 m run started at 80), and foot to
      // crest the steepest flank stands at 65 (inside its own tile it stood at 72 and more).
      gentlest = Math.max(gentlest, (crest[1] - foot[1]) / (foot[2] - crest[2]));
      const all = [...up.slice(4), ...out.slice(1, 4)];
      for (let k = 1; k < all.length; k++) {
        const p = all[k - 1] as V;
        const q = all[k] as V;
        steepest = Math.max(steepest, Math.abs(p[1] - q[1]) / Math.abs(p[2] - q[2]));
      }
      // Tone: how far each vertex is from the open ground's tone (the flank tile's far side), as a share of the crest's.
      const plain = tone(out[8] as V);
      const full = apart(tone(crest), plain);
      crestApart = Math.min(crestApart, full);
      footRock = Math.max(footRock, apart(tone(foot), plain) / full);
      outerRock = Math.max(outerRock, apart(tone(row2), plain) / full);
      lineRock.push(apart(tone(line), plain) / full);
      // The ridge's own tile, on the same line: earth too wherever the flank tile's is.
      ownLine.push(apart(tone(up[8] as V), plain) / full);
    }
    const lo = (a: number[]): number => Math.min(...a);
    const hi = (a: number[]): number => Math.max(...a);
    const mean = (a: number[]): number => a.reduce((p, q) => p + q, 0) / a.length;
    note(`[humps ${id}] ${runs} mid-run tiles: foot ${(lo(feet) * 3).toFixed(2)}..${(hi(feet) * 3).toFixed(2)} m out (mean ${(mean(feet) * 3).toFixed(2)}); on the tile's line the ground stands ${lo(onLine).toFixed(2)}..${hi(onLine).toFixed(2)} of the crest; the foot's vertex ${(footRise / METRE * 100).toFixed(1)} cm up at the most; steepest piece ${(Math.atan(steepest) * 180 / Math.PI).toFixed(0)} degrees, steepest flank foot to crest ${(Math.atan(gentlest) * 180 / Math.PI).toFixed(0)}; least southward lean ${leastLean.toFixed(2)}`);
    note(`[humps ${id}] tone: crest ${crestApart.toFixed(3)} from the open ground at the least; foot at most ${footRock.toFixed(3)} of that, the row inside it ${outerRock.toFixed(3)}, the tile's line ${lo(lineRock).toFixed(2)}..${hi(lineRock).toFixed(2)} (mean ${mean(lineRock).toFixed(2)})`);
    expect(runs).toBeGreaterThan(20);
    // The foot is not one line along the run, and stands about a metre out on the mean.
    expect(hi(feet) - lo(feet)).toBeGreaterThan(0.05);
    expect(mean(feet) * 3).toBeGreaterThan(1);
    expect(mean(feet) * 3).toBeLessThan(1.25);
    // Falsify: put the third row at 0.8 of the reach (`HUMP_FLANK_ROW_SHARES`), or read the reach on the line alone.
    expect(footRise / METRE).toBeLessThan(0.015);
    // On the ridge's own line the ground stands a tenth to two thirds of the way up.
    expect(lo(onLine)).toBeGreaterThan(0.07);
    expect(hi(onLine)).toBeLessThan(0.66);
    // And not at one share of it along the run: no two stretches of a flank are one surface (the reach's wander alone
    // moves that share by 0.14 at the most). Falsify: `HUMP_SHAPE_SWING` -> 0.
    expect(hi(onLine) - lo(onLine)).toBeGreaterThan(0.25);
    expect(leastLean).toBeGreaterThan(0.3);
    expect(Math.atan(steepest) * 180 / Math.PI).toBeLessThan(75);
    // Falsify: `(d + reach)` -> `d` in `humpShare` (the flank back inside its tile).
    expect(Math.atan(gentlest) * 180 / Math.PI).toBeLessThan(66);
    // Earth at the foot and on the row inside it, rock at the crest, and the tile's line neither everywhere.
    expect(crestApart).toBeGreaterThan(0.05);
    expect(footRock).toBeLessThan(0.02);
    expect(outerRock).toBeLessThan(0.08);
    expect(mean(lineRock)).toBeLessThan(0.4);
    expect(hi(lineRock) - lo(lineRock)).toBeGreaterThan(0.3);
    // The ridge's own tile is earth low down too, not rock from its line. Falsify: `Math.max(1, humpRockAt(...` in the
    // hump branch of `buildGround`.
    note(`[humps ${id}] the ridge tile's own vertex on that line: ${lo(ownLine).toFixed(2)}..${hi(ownLine).toFixed(2)} of the crest's tone (mean ${mean(ownLine).toFixed(2)})`);
    expect(mean(ownLine)).toBeLessThan(0.4);
    expect(lo(ownLine)).toBeLessThan(0.05);
  });

  it('the ground image is never drawn out into lines on a flank the camera sees: it covers more of the image there than on level ground, and never none', () => {
    const b = compose(id);
    const mask = humpMask(b);
    const { width } = b.input;
    const P = b.ground.mesh.positions;
    const I = b.ground.mesh.indices;
    const UV = b.ground.mesh.groundUv as Float32Array;
    const wall = b.ground.mesh.wallAlbedo as Float32Array;
    let seen = 0;
    let steep = 0;
    let least = Infinity;
    let plainWorst = 0;
    for (let t = 0; t < mask.length; t++) {
      const x = t % width;
      const y = Math.floor(t / width);
      if (mask[t] === 0 && !humpFlankAt(b.surface, x, y)) continue;
      for (let k = b.ground.indexStart[t] as number; k < (b.ground.indexStart[t + 1] as number); k += 3) {
        const v = [I[k] as number, I[k + 1] as number, I[k + 2] as number];
        if (v.some((i) => (wall[i] as number) >= 0)) continue;
        const [a, c, d] = v as [number, number, number];
        // The piece's area on the map and in the image (twice each, signed).
        const map = ((P[c * 3] as number) - (P[a * 3] as number)) * ((P[d * 3 + 2] as number) - (P[a * 3 + 2] as number)) - ((P[d * 3] as number) - (P[a * 3] as number)) * ((P[c * 3 + 2] as number) - (P[a * 3 + 2] as number));
        const image = ((UV[c * 2] as number) - (UV[a * 2] as number)) * ((UV[d * 2 + 1] as number) - (UV[a * 2 + 1] as number)) - ((UV[d * 2] as number) - (UV[a * 2] as number)) * ((UV[c * 2 + 1] as number) - (UV[a * 2 + 1] as number));
        if (Math.abs(map) < 1e-7) continue;
        const level = v.every((i) => humpRiseAt(b.surface, P[i * 3] as number, P[i * 3 + 2] as number) === 0);
        if (level) {
          // Where nothing has risen the image is the plain one, straight down.
          plainWorst = Math.max(plainWorst, Math.abs(image / map - 1));
          continue;
        }
        // A piece of a flank the camera sees from the south-east: the ridge falls to the east and to the south across it,
        // read off its own three corners (the image is not asked). `gx` and `gz` are the slope of the ridge's rise over
        // the ground it stands on, along x and z, in tiles of height a tile.
        const over = (i: number): number => (P[i * 3 + 1] as number) - fieldWorldY(b.surface, P[i * 3] as number, P[i * 3 + 2] as number);
        const ax = (P[c * 3] as number) - (P[a * 3] as number);
        const az = (P[c * 3 + 2] as number) - (P[a * 3 + 2] as number);
        const ah = over(c) - over(a);
        const bx = (P[d * 3] as number) - (P[a * 3] as number);
        const bz = (P[d * 3 + 2] as number) - (P[a * 3 + 2] as number);
        const bh = over(d) - over(a);
        const gx = (ah * bz - bh * az) / map;
        const gz = (bh * ax - ah * bx) / map;
        if (gx > 1e-6 || gz > 1e-6 || gx + gz > -0.2) continue;
        seen++;
        if (Math.min(gx, gz) < -1) steep++;
        least = Math.min(least, image / map);
      }
    }
    note(`[humps ${id}] ${seen} pieces of a seen flank (${steep} of them past 45 degrees): the image's area over the map's is ${least.toFixed(2)} at the least; on level pieces it is 1 to ${plainWorst.toExponential(1)}`);
    expect(seen).toBeGreaterThan(1000);
    expect(steep).toBeGreaterThan(100);
    // Falsify: `px - lean, pz - lean` -> `px + lean, pz + lean` in `pushSmoothTile` (run 16: the image stands still where a
    // seen flank passes 45 degrees, and is mirrored past it; the least is then under 0).
    expect(least).toBeGreaterThan(1.19);
    expect(plainWorst).toBeLessThan(1e-4);
  });
});

describe('GH-3187 a one-tile ridge is a hump: scrub and small stones low on the seen flank', () => {
  /** What the ridge's foot holds (`DecorPlacement.foot`), each with how far out it stands from the ridge's line. */
  function onFeet(b: Built): { p: DecorPlacement; outBy: number; east: boolean }[] {
    const mask = humpMask(b);
    const { width } = b.input;
    const out: { p: DecorPlacement; outBy: number; east: boolean }[] = [];
    for (const p of b.decor) {
      if (p.foot !== true) continue;
      const x = Math.floor(p.x);
      const y = Math.floor(p.z);
      // An east foot: the hump is the tile to the west. A south foot: the tile to the north.
      const east = x > 0 && mask[y * width + x - 1] !== 0 ? p.x - x : Infinity;
      const south = y > 0 && mask[(y - 1) * width + x] !== 0 ? p.z - y : Infinity;
      out.push({ p, outBy: Math.min(east, south), east: east < south });
    }
    return out;
  }

  it('on High: bushes and stones no bigger than a cut wall\'s, each on the open tile beside a seen foot, low on the flank\'s earth, on the ground as it is drawn', () => {
    const b = compose('tel_marum_2');
    const all = onFeet(b);
    const bushes = all.filter((e) => e.p.family !== 'rock' && e.p.family !== 'slab');
    const stones = all.filter((e) => e.p.family === 'rock' || e.p.family === 'slab');
    note(`[humps tel_marum_2] at the feet: ${bushes.length} bushes (${[...new Set(bushes.map((e) => e.p.family))].join(',')}), ${stones.length} stones; out by ${(Math.min(...all.map((e) => e.outBy)) * 3).toFixed(2)}..${(Math.max(...all.map((e) => e.outBy)) * 3).toFixed(2)} m`);
    expect(bushes.length).toBeGreaterThan(20);
    expect(stones.length).toBeGreaterThan(30);
    // Both seen feet are dressed: the south foot of a ridge that runs west-east, the east foot of one that runs north-south.
    const eastFoot = all.filter((e) => e.east).length;
    note(`[humps tel_marum_2] at an east foot ${eastFoot}, at a south foot ${all.length - eastFoot}`);
    expect(eastFoot).toBeGreaterThan(10);
    expect(all.length - eastFoot).toBeGreaterThan(10);
    let highest = 0;
    let off = 0;
    for (const e of all) {
      // On the open tile, 0.6 m from the ridge's line to just past the furthest foot (1.35 m): never on the ridge's own
      // tile, where run 15's bushes stood on the face up to 1.8 m up it.
      // Falsify: `HUMP_FOOT_SHARE_MIN` -> 0.2 in `decor-place.ts`.
      expect(e.outBy * 3).toBeGreaterThan(0.6);
      expect(e.outBy * 3).toBeLessThan(1.35 * 1.16);
      // Low: the ground has risen 0.6 m at the most there, and it is earth.
      highest = Math.max(highest, humpRiseAt(b.surface, e.p.x, e.p.z) * LEVEL);
      expect(humpRockAt(b.surface, e.p.x, e.p.z)).toBe(0);
      // On the ground as it is drawn. Falsify: `surfaceWorldY` -> the field without the rise in `emitHumpFoot`'s `at`.
      off = Math.max(off, Math.abs(e.p.y - surfaceWorldY(b.surface, e.p.x, e.p.z)));
    }
    note(`[humps tel_marum_2] the highest of them stands ${(highest / METRE).toFixed(2)} m up the flank; the furthest from the drawn ground ${(off / METRE).toFixed(4)} m`);
    expect(highest / METRE).toBeLessThan(0.6);
    expect(off).toBeLessThan(1e-9);
    // And some do stand on risen ground: the check above compares two different heights.
    expect(all.filter((e) => humpRiseAt(b.surface, e.p.x, e.p.z) > 0).length).toBeGreaterThan(20);
    for (const e of stones) {
      expect(e.p.small).toBe(true);
      expect(e.p.scale).toBeLessThanOrEqual(e.p.family === 'rock' ? 0.5 : 1);
    }
    for (const e of bushes) {
      expect(new Set(bushes.map((q) => q.p.family)).size).toBe(1);
      expect(e.p.scale).toBeLessThanOrEqual(1.4);
      expect(e.p.scale).toBeGreaterThanOrEqual(0.9);
    }
    // Nothing else carries the mark: no placement off a seen foot.
    expect(all.every((e) => Number.isFinite(e.outBy))).toBe(true);
    for (const other of ['tel_marum', 'tel_marum_1', 'tel_marum_3']) expect(compose(other).decor.some((p) => p.foot === true)).toBe(false);
  });

  it('the scrub stands in groups of one to three with gaps, never in a row along the ridge', () => {
    // Bushes 0.6 of a tile apart or less are one group (the measure the wall's foot is held to).
    const bushes = onFeet(compose('tel_marum_2')).filter((e) => e.p.family !== 'rock' && e.p.family !== 'slab').map((e) => e.p);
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
    const high = onFeet(compose('tel_marum_2'));
    const medium = onFeet(compose('tel_marum_2', 'medium'));
    const low = onFeet(compose('tel_marum_2', 'low'));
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
