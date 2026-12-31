/**
 * GH-3187: what a map's `land` block costs the terrain build on the CPU, at load and when a building falls.
 *
 *   LAND_TIMES=1 node_modules/.bin/vitest run tools/src/perf/land-build-times.test.ts --disable-console-intercept
 *       [LAND_TIMES=tel_marum,tel_marum_2] [LAND_TIMES_RUNS=7] [LAND_TIMES_MAX_LOAD=20]
 *
 * A TOOL IN A TEST FILE, skipped unless `LAND_TIMES` is set (as `wetland_p3_dump.test.ts` is): the app's own modules read
 * Vite's `import.meta.env`, which a plain `tsx` script does not have, and the build must be the one the app makes. The
 * test sweep and CI therefore skip it; it asserts nothing about speed, and prints.
 *
 * TWO WAYS of each map, built as the app builds them on the High preset by day (`rendererOptionsFor`, then
 * `withLandGround`): `today`, the file with no block (a block its file carries is left out), and `land`, the same file with its own block, or where it has none the whole block written into it in
 * memory (`cliffs: "blocks"`, `plants: "clumps"`, `ground: "calm"`, `trees: "olive"`).
 *
 * TWO TIMES of each way, both of `composeTerrainFrom`, which is the whole CPU build of the ground, the scatter and the
 * decor placements:
 *   - `load`: a full build from nothing, as at a mission's boot;
 *   - `splice`: the rebuild after ONE building has fallen (`debugDestroyStructure`, the path a shell takes), spliced from
 *     the build before it, as in play.
 * Each sample is a fresh `Sim` and a fresh full build. EVERY building of the map falls `LAND_TIMES_RUNS` times (7) in each
 * way, the two ways turn and turn about so neither is timed on a colder compiler, and two builds of each are thrown away
 * first. Printed: the load's median over all samples; the splice of the MEDIAN building and of the SLOWEST building (each
 * building's own median), since a building beside a cut cliff re-cuts rock and one on the plain does not.
 *
 * ON A MAP ABOVE 48x48 (GH-3348) the game holds no whole-map mesh: it builds the ground and the scatter chunk by chunk, and a
 * fall is two or more frames, one for the rebuild and one for each chunk cut again (`terrain/chunk-layer.ts`). Such a map is
 * timed on that path: `load` is the rebuild and every chunk, `splice` the rebuild frame alone, and `chunk` the slowest chunk of
 * that fall. Before 31 Dec 2026 this tool timed the whole-map path on every map, which no map above 48x48 takes.
 *
 * NOT TIMED: the plants' and props' own meshes, which every fall makes again; anything on the GPU (the ground program, texture uploads, the draw), the GLB loads, and the renderer's own
 * upload of the built arrays. This is one part of a mission's load, not the load.
 *
 * ONE DIFFERENCE from a map whose FILE carries the block: the tree rule reads the tiles the fight is written at from the
 * generated content manifest, which lists them only for a map whose file says `clumps`. A block written in memory gets
 * no clearing, so trees may stand here where the rule would have cleared them.
 *
 * REFUSED (the test fails and prints no number): a one-minute load average over `LAND_TIMES_MAX_LOAD` before the first run or after the last, because a busy
 * machine prints a number that means nothing; a map with no building to fell; a `land` build that cut no cliff, or a
 * `today` build that cut one (the two ways would be one); a splice that re-emitted no tile, or every tile (it was not a
 * splice). Timing lives here, in tools/, never in the sim.
 */
import { loadavg } from 'node:os';
import { describe, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom, type ComposedTerrainBuild } from '../../../packages/render/src/three/ThreeRenderer';
import { buildTerrainSurface, cliffContext, crownMask, liftCrowns, type TerrainInput } from '../../../packages/render/src/three/terrain';
import { chunkCount, chunkGridFor, chunksTouching } from '../../../packages/render/src/three/terrain/chunks';
import { rendererOptionsFor } from '../../../packages/app/src/renderer-options';
import { withLandGround } from '../../../packages/app/src/land-ground';

const ASKED = process.env.LAND_TIMES;
const MAPS = (ASKED === undefined || ASKED === '1' ? 'tel_marum,tel_marum_2' : ASKED).split(',');
const RUNS = Number(process.env.LAND_TIMES_RUNS ?? '7');
const MAX_LOAD = Number(process.env.LAND_TIMES_MAX_LOAD ?? '20');
const WARM_UP = 2;
/** The whole block, for a map whose file carries none. A file's own block is built as it is, its round ends included. */
const LAND = { cliffs: 'blocks', plants: 'clumps', ground: 'calm', trees: 'olive' } as const;
const HIGH = { colorVision: 'default', quality: 'high' } as const;
const BACKGROUND = paletteColor('shadow.1');

function refuse(why: string): never {
  throw new Error(`land-build-times: REFUSED: ${why}`);
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

interface Rig {
  readonly sim: Sim;
  readonly buildings: number;
  build(prev: ComposedTerrainBuild | null): ComposedTerrainBuild;
}

function rig(id: string, land: boolean): Rig {
  const file = maps[id as MapId] as MapJson | undefined;
  if (file === undefined) refuse(`no shipped map is called ${id}`);
  const bare = { ...file };
  delete bare.land;
  const parsed = parseMap(land ? { ...bare, land: file.land ?? LAND } : bare);
  const sim = new Sim({ seed: 20261227, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) {
    const t = typeIdx.get(b.type);
    if (t === undefined) refuse(`${id}: unknown structure type ${b.type}`);
    sim.addStructure(t, b.tiles);
  }
  // As the app hands them over at boot: the map's tones, then the calm ground where the block asks for it.
  const tones = withLandGround(rendererOptionsFor(parsed, HIGH, '/'), parsed, { preset: 'high' }).options.terrainTones;
  if (tones === undefined) refuse(`${id}: the renderer options carry no terrain tones`);
  // As the renderer composes it (`ThreeRenderer.applyCrowns`): a small rock summit is lifted and drawn smooth.
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const elevation = liftCrowns(parsed.elevation, crown);
  return {
    sim,
    buildings: parsed.structures.length,
    build: (prev) => composeTerrainFrom(prev?.state ?? null, sim, parsed.decor, elevation, () => true, tones, paletteColor, BACKGROUND, crown, false, true, chunkGridFor(parsed.width, parsed.height, 'ground') === null ? 'whole' : 'chunks'),
  };
}

interface Sample {
  readonly load: number;
  readonly splice: number;
  /** The slowest chunk cut again after the fall; 0 on a map drawn whole. */
  readonly chunk: number;
  readonly spliced: number;
  readonly cliffs: boolean;
  readonly triangles: number;
  readonly scatter: number;
}

/** One fresh world of `id`, built whole and then spliced after building `b` has fallen. */
function sample(id: string, land: boolean, b: number): Sample {
  const r = rig(id, land);
  if (r.buildings === 0) refuse(`${id} has no building to fell`);
  const grid = chunkGridFor(r.sim.width, r.sim.height, 'ground');
  let triangles = 0;
  let scatter = 0;
  const t0 = performance.now();
  const full = r.build(null);
  if (grid !== null) {
    for (let c = 0; c < chunkCount(grid); c++) {
      triangles += (full.state.groundSource.cut(grid, c)?.indices.length ?? 0) / 3;
      scatter += (full.state.scatterSource.cut(grid, c)?.indices.length ?? 0) / 3;
    }
  }
  const t1 = performance.now();
  r.sim.debugDestroyStructure(b % r.buildings);
  const t2 = performance.now();
  const after = r.build(full);
  const t3 = performance.now();
  const all = r.sim.width * r.sim.height;
  if (after.dirtyTiles === null || after.rebuiltTiles <= 0 || after.rebuiltTiles >= all) {
    refuse(`${id} ${land ? 'land' : 'today'}: felling building ${b} re-emitted ${after.rebuiltTiles} of ${all} tiles, which is not a splice`);
  }
  let chunk = 0;
  if (grid !== null) {
    for (const c of chunksTouching(grid, after.dirtyTiles)) {
      const from = performance.now();
      after.state.groundSource.cut(grid, c);
      after.state.scatterSource.cut(grid, c);
      chunk = Math.max(chunk, performance.now() - from);
    }
  }
  const input = full.composed.input as TerrainInput;
  return {
    load: t1 - t0,
    splice: t3 - t2,
    chunk,
    spliced: after.rebuiltTiles,
    cliffs: cliffContext(input, buildTerrainSurface(input)) !== null,
    triangles: grid === null ? full.composed.ground.indices.length / 3 : triangles,
    scatter: grid === null ? full.composed.scatter.indices.length / 3 : scatter,
  };
}

interface Reading {
  readonly load: number;
  /** The median building's splice, and the slowest building's (each building's own median over its repeats). */
  readonly splice: number;
  readonly slowest: number;
  readonly slowestAt: number;
  /** The slowest chunk of the median fall, and of the worst one (each building's own median); 0 on a map drawn whole. */
  readonly chunk: number;
  readonly slowestChunk: number;
  readonly spliced: number;
  readonly cliffs: boolean;
  readonly triangles: number;
  readonly scatter: number;
}

/**
 * Both ways of `id`, turn and turn about, so neither is timed on a colder compiler than the other: every building of the
 * map falls `RUNS` times in each way.
 */
function time(id: string): { today: Reading; land: Reading; buildings: number } {
  const buildings = rig(id, false).buildings;
  if (buildings === 0) refuse(`${id} has no building to fell`);
  for (let k = 0; k < WARM_UP; k++) {
    sample(id, false, k);
    sample(id, true, k);
  }
  const got = { today: [] as Sample[][], land: [] as Sample[][] };
  for (let b = 0; b < buildings; b++) {
    got.today.push([]);
    got.land.push([]);
  }
  for (let k = 0; k < RUNS; k++) {
    for (let b = 0; b < buildings; b++) {
      // Which way goes first alternates too.
      const first = (k + b) % 2 === 0;
      (first ? got.today : got.land)[b]?.push(sample(id, !first, b));
      (first ? got.land : got.today)[b]?.push(sample(id, first, b));
    }
  }
  const read = (per: Sample[][]): Reading => {
    const each = per.map((list) => median(list.map((x) => x.splice)));
    const slowest = Math.max(...each);
    const chunks = per.map((list) => median(list.map((x) => x.chunk)));
    const flat = per.flat();
    return {
      load: median(flat.map((x) => x.load)),
      splice: median(each),
      slowest,
      slowestAt: each.indexOf(slowest),
      chunk: median(chunks),
      slowestChunk: Math.max(...chunks),
      spliced: median(flat.map((x) => x.spliced)),
      cliffs: flat.every((x) => x.cliffs),
      triangles: (flat[0] as Sample).triangles,
      scatter: (flat[0] as Sample).scatter,
    };
  };
  return { today: read(got.today), land: read(got.land), buildings };
}

describe.skipIf(ASKED === undefined)('GH-3187 land build times (a tool: set LAND_TIMES to run it)', () => {
  it('prints the load and the splice of each map, today and with the land block', () => {
    const before = loadavg()[0] as number;
    if (before > MAX_LOAD) refuse(`the one-minute load average is ${before.toFixed(1)}, over ${MAX_LOAD}: wait for a quiet machine`);
    if (!(RUNS >= 5)) refuse('LAND_TIMES_RUNS must be 5 or more for a median to mean anything');
    const lines: string[] = [];
    for (const id of MAPS) {
      const { today, land, buildings } = time(id);
      if (today.cliffs) refuse(`${id}: the map as it ships already cuts its cliffs, so "today" is not today`);
      if (!land.cliffs) refuse(`${id}: the land block cut no cliff, so the two ways are one`);
      lines.push(
        `${id}: load ${today.load.toFixed(1)} ms today, ${land.load.toFixed(1)} ms with the land block (ground ${today.triangles} and ${land.triangles} triangles, scatter ${today.scatter} and ${land.scatter}); ` +
          `one fallen building, the median of ${buildings} building${buildings === 1 ? '' : 's'}: ${today.splice.toFixed(1)} ms today, ${land.splice.toFixed(1)} ms with the land block; ` +
          `the slowest building: ${today.slowest.toFixed(1)} ms today (building ${today.slowestAt}), ${land.slowest.toFixed(1)} ms with the land block (building ${land.slowestAt}); ` +
          (land.chunk === 0 ? '' : `then one chunk a frame, the slowest of the fall: ${today.chunk.toFixed(1)} ms today and ${land.chunk.toFixed(1)} ms with the land block at the median building, ${today.slowestChunk.toFixed(1)} and ${land.slowestChunk.toFixed(1)} ms at the worst; `) +
          `${today.spliced} and ${land.spliced} tiles ${land.chunk === 0 ? 're-emitted' : 'touched'}`
      );
    }
    const after = loadavg()[0] as number;
    if (after > MAX_LOAD) refuse(`the one-minute load average rose to ${after.toFixed(1)} during the run, over ${MAX_LOAD}: the numbers are not printed`);
    for (const line of lines) console.log(`[land-times] ${line}`);
    console.log(`[land-times] each building falls ${RUNS} times in each way, the two ways turn and turn about, after ${WARM_UP} builds of each thrown away; node ${process.version}; one-minute load ${before.toFixed(1)} before, ${after.toFixed(1)} after`);
  }, 600_000);
});
