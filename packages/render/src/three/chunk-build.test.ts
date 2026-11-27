/**
 * GH-1819, cut C: a chunked map holds NO whole-map ground or scatter build. A chunk is built straight from the tile emitter,
 * and a collapse or a restored graphics context re-emits the chunks it touched from the inputs.
 *
 * The gate is one comparison, made over every path that can change a chunk: each chunk the chunk layer holds is compared, float
 * for float, with the same chunk cut (`sliceChunk`, the existing, separately tested path) from a FULL whole-map build of the same
 * world. The oracle is the retained-build path this change removes, so the two cannot share a mistake:
 *
 *  - a fresh build, every chunk of both layers, on every shipped chunked map;
 *  - after a collapse, spliced from the previous collapse (never from a fresh build), for every structure of the two 96x96 maps
 *    and a spread of Rujm Sawda's (its 144 walls and 12 others), the chunks the layer re-emitted AND the ones it kept;
 *  - after the graphics context is lost and restored, with the world changed in between (the chunks must show what the last
 *    build saw, not the sim's live array);
 *  - and the premise of each is shown not to be vacuous: a collapse that touches more than one chunk, and one that touches few.
 *
 * Each has a one-line mutation of the re-emit that turns it red (listed in the commit message).
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapJson } from '../../../data/src/index';
import { maps } from '../../../data/src/content';
import { rendererOptionsFor } from '../../../app/src/renderer-options';
import { FakeWebGL2RenderingContext, makeFakeGl } from './fake-gl';
import { composeTerrainFrom, type ComposedTerrainBuild } from './ThreeRenderer';
import { ChunkedMeshLayer, refreshOnContextRestore } from './terrain/chunk-layer';
import { chunkCount, chunkGridFor, chunksTouching, sliceChunk, type ChunkGrid } from './terrain/chunks';
import { wholeBuilds, type TerrainBuildState } from './terrain/incremental';
import { srgbToLinearByte, toGeometry } from './terrain/mesh';
import type { MeshData } from './terrain/types';

const HIGH = { colorVision: 'default', quality: 'high' } as const;
const BACKGROUND = paletteColor('shadow.1');

interface Rig {
  readonly sim: Sim;
  readonly width: number;
  readonly height: number;
  readonly structureCount: number;
  build(prev: TerrainBuildState | null, retain: 'whole' | 'chunks'): ComposedTerrainBuild;
}

function rig(id: string): Rig {
  const parsed = parseMap((maps as Record<string, MapJson>)[id]);
  const sim = new Sim({ seed: 20261127, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const tones = rendererOptionsFor(parsed, HIGH, '/').terrainTones;
  return {
    sim,
    width: parsed.width,
    height: parsed.height,
    structureCount: sim.structureCount,
    build: (prev, retain) =>
      composeTerrainFrom(prev, sim, parsed.decor, parsed.elevation, () => true, tones, paletteColor, BACKGROUND, null, false, true, retain),
  };
}

const KEYS = ['positions', 'colors', 'indices', 'normals', 'wallAlbedo', 'groundUv'] as const;
const ATTRIBUTE_OF: Record<(typeof KEYS)[number], string> = {
  positions: 'position', colors: 'color', indices: 'index', normals: 'normal', wallAlbedo: 'wallAlbedo', groundUv: 'groundUv',
};

/** What differs between a chunk mesh in the layer and the oracle's slice of it, or null when they are the same bytes. */
function chunkDiff(mesh: THREE.Mesh | null, oracle: MeshData | null): string | null {
  if (oracle === null) return mesh === null ? null : 'the layer draws a chunk the full build leaves empty';
  if (mesh === null) return 'the layer is missing a chunk the full build draws';
  const g = mesh.geometry;
  for (const k of KEYS) {
    const want = oracle[k];
    if (want === undefined) continue;
    const attr = k === 'indices' ? g.index : g.getAttribute(ATTRIBUTE_OF[k]);
    const got = attr === null || attr === undefined ? undefined : (attr as THREE.BufferAttribute).array;
    if (got === undefined || got === null) return `${k}: absent`;
    if (got.length !== want.length) return `${k}: length ${got.length} vs ${want.length}`;
    for (let i = 0; i < want.length; i++) if (got[i] !== want[i]) return `${k}[${i}]: ${got[i]} vs ${want[i]}`;
  }
  return null;
}

/** Every chunk of a layer against the same chunk of the full build; the first difference, or null. */
function layerDiff(layer: ChunkedMeshLayer, whole: ReturnType<typeof wholeBuilds>['ground'], grid: ChunkGrid): string | null {
  for (let c = 0; c < chunkCount(grid); c++) {
    const d = chunkDiff(layer.meshAt(c), sliceChunk(whole, grid, c, srgbToLinearByte));
    if (d !== null) return `chunk ${c}: ${d}`;
  }
  return null;
}

/** A layer over the game's chunk grid, or over one with another edge (`edge`) so a collapse can straddle several chunks. */
const layerOf = (edge?: number): ChunkedMeshLayer =>
  new ChunkedMeshLayer(
    new THREE.Scene(), 'ground', new THREE.MeshBasicMaterial(), true, (d, o) => toGeometry(d, o),
    edge === undefined ? undefined : (w, h) => chunkGridFor(w, h, 'ground', edge, 0)
  );

const CHUNKED = ['milh_flats_l', 'wadi_tarfan_l', 'rujm_sawda'] as const;

describe('a chunk built straight from the emitter equals the chunk cut from the whole-map build', () => {
  for (const id of CHUNKED) {
    it(`${id}: every chunk of the ground and the scatter, float for float`, () => {
      const r = rig(id);
      const grid = chunkGridFor(r.width, r.height, 'ground') as ChunkGrid;
      const fresh = r.build(null, 'chunks');
      const oracle = wholeBuilds(r.build(null, 'whole').state);
      // No whole-map build is held, and the chunked build hands back no whole-map mesh.
      expect(fresh.state.ground).toBeNull();
      expect(fresh.state.scatter).toBeNull();
      expect(fresh.composed.ground.positions.length).toBe(0);
      const ground = layerOf();
      const scatter = layerOf();
      ground.update(fresh.state.groundSource, null);
      scatter.update(fresh.state.scatterSource, null);
      expect(ground.meshCount, `${id}: the ground has chunks`).toBeGreaterThan(1);
      expect(layerDiff(ground, oracle.ground, grid), `${id} ground`).toBeNull();
      expect(layerDiff(scatter, oracle.scatter, grid), `${id} scatter`).toBeNull();
    }, 120_000);
  }
});

describe('after a collapse, spliced from the previous one, the layer holds the chunks a full build makes', () => {
  /** Walks `structures` one at a time; every chunk the layers hold is compared with a full build of the same world. */
  function walk(id: string, structures: readonly number[], edge?: number): { touchedSizes: number[]; chunks: number } {
    const r = rig(id);
    const grid = (edge === undefined ? chunkGridFor(r.width, r.height, 'ground') : chunkGridFor(r.width, r.height, 'ground', edge, 0)) as ChunkGrid;
    const total = chunkCount(grid);
    let current = r.build(null, 'chunks');
    const ground = layerOf(edge);
    const scatter = layerOf(edge);
    ground.update(current.state.groundSource, null);
    scatter.update(current.state.scatterSource, null);
    const touchedSizes: number[] = [];
    for (const s of structures) {
      if (r.sim.structures.alive[s] !== 1) continue;
      r.sim.debugDestroyStructure(s);
      current = r.build(current.state, 'chunks');
      const dirty = current.dirtyTiles as Uint8Array;
      expect(current.rebuiltTiles, `${id} s${s}: it really spliced`).toBeGreaterThan(0);
      const touched = chunksTouching(grid, dirty);
      touchedSizes.push(touched.length);
      expect(ground.update(current.state.groundSource, dirty), `${id} s${s}: the ground re-emitted the touched chunks`).toBe(touched.length);
      scatter.update(current.state.scatterSource, dirty);
      const oracle = wholeBuilds(r.build(null, 'whole').state);
      expect(layerDiff(ground, oracle.ground, grid), `${id} s${s}: ground`).toBeNull();
      expect(layerDiff(scatter, oracle.scatter, grid), `${id} s${s}: scatter`).toBeNull();
    }
    return { touchedSizes, chunks: total };
  }

  const all = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

  for (const id of ['milh_flats_l', 'wadi_tarfan_l'] as const) {
    it(`${id}: every structure, one after the other`, () => {
      const r = rig(id);
      const { touchedSizes, chunks } = walk(id, all(r.structureCount));
      expect(touchedSizes.length, `${id}: collapses walked`).toBe(r.structureCount);
      // Not vacuous: a collapse is local, never the whole map.
      expect(Math.max(...touchedSizes)).toBeLessThan(chunks);
    }, 600_000);
  }

  // On the game's 32-tile chunks no shipped collapse happens to straddle an edge; with 12-tile chunks (81 of them) most do, so
  // the touched-chunk selection is held against collapses that touch several chunks, and 10-tile chunks leave the last row and
  // column partial (96 is 9.6 of them), so the clipped chunk is held too.
  for (const edge of [12, 10]) {
    it(`milh_flats_l on ${edge}-tile chunks: every structure, collapses that straddle chunk edges`, () => {
      const r = rig('milh_flats_l');
      const { touchedSizes, chunks } = walk('milh_flats_l', all(r.structureCount), edge);
      expect(chunks).toBeGreaterThan(60);
      expect(touchedSizes.some((n) => n >= 2), 'a collapse that touches more than one chunk').toBe(true);
      expect(Math.max(...touchedSizes)).toBeLessThan(chunks / 2);
    }, 900_000);
  }

  it('rujm_sawda: every house and shed, and every twelfth wall, in a row', () => {
    const r = rig('rujm_sawda');
    // Its walls are one structure a tile (144 of 156); the others are the four houses, pump houses and shanties.
    const picks = all(r.structureCount).filter((s, i) => i % 12 === 0 || s >= r.structureCount - 12);
    const { touchedSizes, chunks } = walk('rujm_sawda', picks);
    expect(touchedSizes.length).toBeGreaterThan(12);
    expect(Math.max(...touchedSizes)).toBeLessThan(chunks);
  }, 600_000);
});

describe('the margin is held on the chunk path too (a relief map, where it matters)', () => {
  // umm_zeitoun_4's warehouse is the witness `terrain-splice.test.ts` found for the tile-level margin: a splice one tile narrower
  // draws the wrong ground. On 8-tile chunks the same collapse must leave the layer holding the full build's chunks, so a
  // narrower margin is caught on THIS path as well, not only in the whole-map splice.
  it.each([4, 5, 6, 7, 8, 9, 10, 11, 12])('umm_zeitoun_4, structure 1, on %i-tile chunks: re-emitted and kept chunks equal the full build', (edge) => {
    const r = rig('umm_zeitoun_4');
    const grid = chunkGridFor(r.width, r.height, 'ground', edge, 0) as ChunkGrid;
    let current = r.build(null, 'chunks');
    const ground = layerOf(edge);
    const scatter = layerOf(edge);
    ground.update(current.state.groundSource, null);
    scatter.update(current.state.scatterSource, null);
    r.sim.debugDestroyStructure(1);
    current = r.build(current.state, 'chunks');
    const touched = chunksTouching(grid, current.dirtyTiles as Uint8Array);
    expect(touched.length, 'the collapse touches at least one chunk and not the whole map').toBeGreaterThan(0);
    expect(touched.length).toBeLessThan(chunkCount(grid));
    ground.update(current.state.groundSource, current.dirtyTiles);
    scatter.update(current.state.scatterSource, current.dirtyTiles);
    const oracle = wholeBuilds(r.build(null, 'whole').state);
    expect(layerDiff(ground, oracle.ground, grid), 'ground').toBeNull();
    expect(layerDiff(scatter, oracle.scatter, grid), 'scatter').toBeNull();
  }, 120_000);
});

describe('the renderer asks for chunk sources on a chunked map and whole builds on the rest', () => {
  it('rebuildTerrain passes `chunks` exactly when chunkGridFor says the ground is chunked', () => {
    const src = readFileSync(new URL('./ThreeRenderer.ts', import.meta.url), 'utf8');
    expect(src).toContain("chunkGridFor(this.sim.width, this.sim.height, 'ground') === null ? 'whole' : 'chunks'");
    expect(src).toContain('this.groundLayer.update(build.state.groundSource, build.dirtyTiles)');
    expect(src).toContain('this.scatterLayer.update(build.state.scatterSource, build.dirtyTiles)');
    // and the layers' own grid for the ground is that same predicate
    const layer = readFileSync(new URL('./terrain/chunk-layer.ts', import.meta.url), 'utf8');
    expect(layer).toContain("chunkGridFor(w, h, 'ground')");
  });
});

describe('a graphics context that comes back re-emits the chunks from the inputs of the last build', () => {
  function eventCanvas(): { canvas: HTMLCanvasElement; fire(type: string): void } {
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const canvas = {
      width: 640, height: 480, style: {}, clientWidth: 640, clientHeight: 480, getContext: () => null,
      addEventListener: (t: string, f: (e: unknown) => void) => { (listeners.get(t) ?? listeners.set(t, new Set()).get(t) as Set<(e: unknown) => void>).add(f); },
      removeEventListener: (t: string, f: (e: unknown) => void) => { listeners.get(t)?.delete(f); },
    } as unknown as HTMLCanvasElement;
    return { canvas, fire: (type) => { for (const f of [...(listeners.get(type) ?? [])]) f({ preventDefault: () => {} }); } };
  }

  let r: Rig;
  let grid: ChunkGrid;
  let first: ComposedTerrainBuild;
  let built: ComposedTerrainBuild;
  let oracleBefore: ReturnType<typeof wholeBuilds>;
  beforeAll(() => {
    r = rig('rujm_sawda');
    grid = chunkGridFor(r.width, r.height, 'ground') as ChunkGrid;
    // One collapse first, so the chunks come from a SPLICED state, not from the first build.
    first = r.build(null, 'chunks');
    r.sim.debugDestroyStructure(r.structureCount - 1);
    built = r.build(first.state, 'chunks');
    oracleBefore = wholeBuilds(r.build(null, 'whole').state);
  }, 120_000);

  it('after a loss and a restore the chunks are new geometries with the same bytes as a full build, drawn again, with the world changed in between', () => {
    (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
    const { gl } = makeFakeGl();
    const ec = eventCanvas();
    const renderer = new THREE.WebGLRenderer({ canvas: ec.canvas, context: gl });
    const scene = new THREE.Scene();
    const ground = new ChunkedMeshLayer(scene, 'ground', new THREE.MeshBasicMaterial(), true, (d, o) => toGeometry(d, o));
    const scatter = new ChunkedMeshLayer(scene, 'scatter', new THREE.MeshBasicMaterial(), true, (d, o) => toGeometry(d, o));
    // The layers see the first build and then the splice, as the renderer's do: a restore must re-emit from the LATEST source.
    ground.update(first.state.groundSource, null);
    scatter.update(first.state.scatterSource, null);
    ground.update(built.state.groundSource, built.dirtyTiles);
    scatter.update(built.state.scatterSource, built.dirtyTiles);
    refreshOnContextRestore(ec.canvas, () => [ground, scatter]);
    const cam = new THREE.OrthographicCamera(-r.width, r.width, r.height, -r.height, -1000, 1000);
    cam.position.set(r.width / 2, 100, r.height / 2);
    cam.lookAt(r.width / 2, 0, r.height / 2);
    renderer.info.reset();
    renderer.render(scene, cam);
    const tris = renderer.info.render.triangles;
    expect(tris).toBeGreaterThan(100_000);
    // The world moves on BEFORE the restore: another structure falls in the sim, and no rebuild has run. A re-emit that read the
    // sim's live cover would now draw the new world; the chunks must show what the last build saw.
    r.sim.debugDestroyStructure(r.structureCount - 2);
    const before = new Set([...Array(chunkCount(grid)).keys()].map((c) => ground.meshAt(c)?.geometry).filter((g) => g !== undefined));
    ec.fire('webglcontextlost');
    ec.fire('webglcontextrestored');
    for (let c = 0; c < chunkCount(grid); c++) {
      const g = ground.meshAt(c)?.geometry;
      if (g !== undefined) expect(before.has(g), `chunk ${c} is a new geometry`).toBe(false);
    }
    expect(layerDiff(ground, oracleBefore.ground, grid), 'ground after the restore').toBeNull();
    expect(layerDiff(scatter, oracleBefore.scatter, grid), 'scatter after the restore').toBeNull();
    renderer.info.reset();
    expect(() => renderer.render(scene, cam)).not.toThrow();
    expect(renderer.info.render.triangles).toBe(tris);
  }, 120_000);
});
