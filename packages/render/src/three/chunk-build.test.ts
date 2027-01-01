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
import { chunkCount, chunkGridFor, chunksTouching, orderChunksByPriority, sliceChunk, type ChunkGrid } from './terrain/chunks';
import { wholeBuilds, type TerrainBuildState } from './terrain/incremental';
import { srgbToLinearByte, toGeometry } from './terrain/mesh';
import { toneWork } from './terrain/tones';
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

function rig(source: string | MapJson): Rig {
  const parsed = parseMap(typeof source === 'string' ? (maps as Record<string, MapJson>)[source] : source);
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

// GH-3187: a map whose land block cuts its cliffs into blocks. The cutter keeps what it has worked out for a tile and reads
// the tiles round it, so a chunk emitted on its own asks for those in another order than a whole-map build does. Long Crest
// (96 x 96, a rock crest with a town on it) has the block written in here: the cut alone, on straight lines, whatever the file asks for.
describe('a chunk of a map with cut cliffs, built straight from the emitter, equals the chunk cut from the whole-map build (GH-3187)', () => {
  const cut: MapJson = { ...(maps as Record<string, MapJson>).long_crest, land: { cliffs: 'blocks', plants: 'clumps' } };
  const uncut: MapJson = { ...cut };
  delete uncut.land;

  it('long_crest with cliffs: every chunk of the ground and the scatter, float for float, and the cliffs are really cut', () => {
    const r = rig(cut);
    const grid = chunkGridFor(r.width, r.height, 'ground') as ChunkGrid;
    const fresh = r.build(null, 'chunks');
    expect(fresh.composed.input.cliffs).toBe(true);
    const oracle = wholeBuilds(r.build(null, 'whole').state);
    // The cut changes the ground: the same map without the block builds another mesh.
    const plain = wholeBuilds(rig(uncut).build(null, 'whole').state);
    expect(oracle.ground.mesh.positions.length).toBeGreaterThan(plain.ground.mesh.positions.length * 1.05);
    const ground = layerOf();
    const scatter = layerOf();
    ground.update(fresh.state.groundSource, null);
    scatter.update(fresh.state.scatterSource, null);
    expect(ground.meshCount).toBeGreaterThan(1);
    expect(layerDiff(ground, oracle.ground, grid), 'long_crest with cliffs, ground').toBeNull();
    expect(layerDiff(scatter, oracle.scatter, grid), 'long_crest with cliffs, scatter').toBeNull();
  }, 240_000);

  it('long_crest with cliffs at a 12-tile edge, so chunk lines cross the crest in many places', () => {
    const r = rig(cut);
    const grid = chunkGridFor(r.width, r.height, 'ground', 12, 0) as ChunkGrid;
    const fresh = r.build(null, 'chunks');
    const oracle = wholeBuilds(r.build(null, 'whole').state);
    const ground = layerOf(12);
    ground.update(fresh.state.groundSource, null);
    expect(ground.meshCount).toBeGreaterThan(32);
    expect(layerDiff(ground, oracle.ground, grid), 'long_crest with cliffs at 12, ground').toBeNull();
  }, 240_000);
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
      // Paced, as the renderer does it: ONE chunk now, the rest one a frame, the layers in step. A frame never cuts more than one.
      const paced = { priority: current.changedTiles, perFrame: 1 };
      const now = ground.update(current.state.groundSource, dirty, paced);
      scatter.update(current.state.scatterSource, dirty, paced);
      expect(now, `${id} s${s}: one chunk the frame it falls`).toBe(Math.min(1, touched.length));
      expect(ground.pendingCount, `${id} s${s}: the rest wait`).toBe(touched.length - now);
      let frames = now;
      while (ground.pendingCount > 0) {
        expect(ground.advance(1), `${id} s${s}: a frame cuts one chunk`).toBe(1);
        expect(scatter.advance(1)).toBe(1);
        frames++;
      }
      expect(frames, `${id} s${s}: as many frames as touched chunks`).toBe(touched.length);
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
    ground.update(current.state.groundSource, current.dirtyTiles, { priority: current.changedTiles, perFrame: 1 });
    scatter.update(current.state.scatterSource, current.dirtyTiles, { priority: current.changedTiles, perFrame: 1 });
    ground.advance(Infinity);
    scatter.advance(Infinity);
    const oracle = wholeBuilds(r.build(null, 'whole').state);
    expect(layerDiff(ground, oracle.ground, grid), 'ground').toBeNull();
    expect(layerDiff(scatter, oracle.scatter, grid), 'scatter').toBeNull();
  }, 120_000);
});

describe('the renderer asks for chunk sources on a chunked map and whole builds on the rest', () => {
  it('rebuildTerrain passes `chunks` exactly when chunkGridFor says the ground is chunked', () => {
    const src = readFileSync(new URL('./ThreeRenderer.ts', import.meta.url), 'utf8');
    expect(src).toContain("chunkGridFor(this.sim.width, this.sim.height, 'ground') === null ? 'whole' : 'chunks'");
    // GH-3100: a rebuild cuts no chunk itself; the frames after it do, one each
    expect(src).toContain('const paced = { priority: build.changedTiles, perFrame: 0 };');
    expect(src).toContain('this.groundLayer.update(build.state.groundSource, build.dirtyTiles, paced)');
    expect(src).toContain('this.scatterLayer.update(build.state.scatterSource, build.dirtyTiles, paced)');
    // a frame that did not rebuild cuts one waiting chunk (exactly one: the literal `advance(1)`), the node boot adopts it, and a
    // photograph does NOT drain the queue (it shows what the scene draws; a cut invalidates it)
    expect(src).toMatch(/\} else if \(!this\.terrainChunkSpent\) \{\s*\/\/ At most one chunk a frame[^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*this\.advanceTerrainChunks\(\);/);
    const advance = src.slice(src.indexOf('private advanceTerrainChunks(): void {'), src.indexOf('Renderer.captureGroundAlbedoAsync'));
    expect(advance).toContain('(this.groundLayer?.advance(1) ?? 0) + (this.scatterLayer?.advance(1) ?? 0)');
    expect(advance).toContain('this.queueNodeAdoption(this.terrainMesh)');
    const settle = src.slice(src.indexOf('private settleTerrainForPhoto(): void {'), src.indexOf('One waiting terrain chunk, ground and scatter together'));
    expect(settle).not.toMatch(/advance\(|drain/);
    // and the layers' own grid for the ground is that same predicate
    const layer = readFileSync(new URL('./terrain/chunk-layer.ts', import.meta.url), 'utf8');
    expect(layer).toContain("chunkGridFor(w, h, 'ground')");
  });
});

/** milh_flats_l on 12-tile chunks (81 of them): find a structure whose collapse touches several chunks. */
function straddling(): { r: Rig; structure: number; edge: number } {
  const edge = 12;
  const r = rig('milh_flats_l');
  const grid = chunkGridFor(r.width, r.height, 'ground', edge, 0) as ChunkGrid;
  for (let s = 0; s < r.structureCount; s++) {
    const probe = rig('milh_flats_l');
    const before = probe.build(null, 'chunks');
    probe.sim.debugDestroyStructure(s);
    const after = probe.build(before.state, 'chunks');
    const touched = chunksTouching(grid, after.dirtyTiles as Uint8Array);
    if (touched.length >= 3) return { r, structure: s, edge };
  }
  throw new Error('no milh_flats_l collapse touches 3 chunks on 12-tile chunks');
}

describe('a collapse is paced: one chunk a frame, the collapsed footprint first, the old mesh until its turn', () => {
  it('the footprint\'s chunk is cut first and the others keep their old bytes, then wait their turn, then equal a full build', () => {
    const { r, structure, edge } = straddling();
    const grid = chunkGridFor(r.width, r.height, 'ground', edge, 0) as ChunkGrid;
    const first = r.build(null, 'chunks');
    const ground = layerOf(edge);
    ground.update(first.state.groundSource, null);
    const oldBytes = wholeBuilds(rig('milh_flats_l').build(null, 'whole').state).ground; // the build the layer holds, as slices
    r.sim.debugDestroyStructure(structure);
    const next = r.build(first.state, 'chunks');
    const touched = chunksTouching(grid, next.dirtyTiles as Uint8Array);
    const before = touched.map((c) => ground.meshAt(c));
    const cutNow = ground.update(next.state.groundSource, next.dirtyTiles, { priority: next.changedTiles, perFrame: 1 });
    expect(cutNow).toBe(1);
    expect(ground.pendingCount).toBe(touched.length - 1);
    // exactly one touched chunk was replaced, and it is one that holds a tile whose own inputs changed
    const replaced = touched.filter((c, i) => ground.meshAt(c) !== before[i]);
    expect(replaced).toHaveLength(1);
    const changed = next.changedTiles as Uint8Array;
    const holdsChanged = (c: number): boolean => {
      for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) if (changed[y * r.width + x] !== 0 && chunksTouching(grid, singleTile(r.width, r.height, x, y))[0] === c) return true;
      return false;
    };
    expect(holdsChanged(replaced[0]), 'the first chunk cut is one holding the collapsed footprint').toBe(true);
    // the waiting chunks still hold the OLD geometry: the previous build's bytes, not garbage and not the new ones
    for (const c of touched) {
      if (c === replaced[0]) continue;
      expect(chunkDiff(ground.meshAt(c), sliceChunk(oldBytes, grid, c, srgbToLinearByte)), `chunk ${c} still shows the old ground`).toBeNull();
    }
    while (ground.pendingCount > 0) ground.advance(1);
    const oracle = wholeBuilds(r.build(null, 'whole').state);
    expect(layerDiff(ground, oracle.ground, grid)).toBeNull();
  }, 300_000);

  it('a second collapse while chunks wait merges into the queue, and every chunk ends equal to a full build of the latest world', () => {
    const { r, structure, edge } = straddling();
    const grid = chunkGridFor(r.width, r.height, 'ground', edge, 0) as ChunkGrid;
    let current = r.build(null, 'chunks');
    const ground = layerOf(edge);
    ground.update(current.state.groundSource, null);
    r.sim.debugDestroyStructure(structure);
    current = r.build(current.state, 'chunks');
    ground.update(current.state.groundSource, current.dirtyTiles, { priority: current.changedTiles, perFrame: 1 });
    const waiting = ground.pendingCount;
    expect(waiting).toBeGreaterThan(0);
    // a second structure falls before the first one's chunks are all cut: one whose own chunks are DISJOINT from the first's, so
    // the queue must carry the first's waiting chunks across (a queue that forgot them would leave them stale, and the final
    // comparison below would see it)
    const touchedOf = (s: number): number[] => {
      const probe = rig('milh_flats_l');
      const b = probe.build(null, 'chunks');
      probe.sim.debugDestroyStructure(s);
      return chunksTouching(grid, probe.build(b.state, 'chunks').dirtyTiles as Uint8Array);
    };
    const firstChunks = new Set(touchedOf(structure));
    let other = -1;
    for (let s = 0; s < r.structureCount && other < 0; s++) if (s !== structure && touchedOf(s).every((c) => !firstChunks.has(c))) other = s;
    expect(other, 'a structure whose collapse touches none of the first one\'s chunks').toBeGreaterThanOrEqual(0);
    r.sim.debugDestroyStructure(other);
    current = r.build(current.state, 'chunks');
    ground.update(current.state.groundSource, current.dirtyTiles, { priority: current.changedTiles, perFrame: 1 });
    expect(ground.pendingCount, 'the first collapse\'s waiting chunks are still queued beside the second\'s').toBeGreaterThanOrEqual(waiting);
    while (ground.pendingCount > 0) ground.advance(1);
    const oracle = wholeBuilds(r.build(null, 'whole').state);
    expect(layerDiff(ground, oracle.ground, grid)).toBeNull();
  }, 300_000);

  it('a second collapse that OVERLAPS the waiting chunks queues each chunk once, and every chunk ends equal to a full build', () => {
    const { r, structure, edge } = straddling();
    const grid = chunkGridFor(r.width, r.height, 'ground', edge, 0) as ChunkGrid;
    let current = r.build(null, 'chunks');
    const ground = layerOf(edge);
    ground.update(current.state.groundSource, null);
    const touchedOf = (s: number): number[] => {
      const probe = rig('milh_flats_l');
      const b = probe.build(null, 'chunks');
      probe.sim.debugDestroyStructure(s);
      return chunksTouching(grid, probe.build(b.state, 'chunks').dirtyTiles as Uint8Array);
    };
    const first = touchedOf(structure);
    // a structure whose collapse touches at least one of the chunks the first leaves waiting (all but the one cut now)
    let other = -1;
    for (let s = 0; s < r.structureCount && other < 0; s++) if (s !== structure && touchedOf(s).filter((c) => first.includes(c)).length >= 1) other = s;
    expect(other, 'a second structure whose chunks overlap the first one\'s').toBeGreaterThanOrEqual(0);
    r.sim.debugDestroyStructure(structure);
    current = r.build(current.state, 'chunks');
    const before = first.map((c) => ground.meshAt(c));
    ground.update(current.state.groundSource, current.dirtyTiles, { priority: current.changedTiles, perFrame: 1 });
    const waiting = new Set(first.filter((c, i) => ground.meshAt(c) === before[i]));
    expect(waiting.size).toBe(first.length - 1);
    r.sim.debugDestroyStructure(other);
    current = r.build(current.state, 'chunks');
    const second = chunksTouching(grid, current.dirtyTiles as Uint8Array);
    ground.update(current.state.groundSource, current.dirtyTiles, { priority: current.changedTiles, perFrame: 1 });
    // each chunk queued ONCE: the union of the two sets, less the one cut now
    const union = new Set([...waiting, ...second]);
    expect(ground.pendingCount).toBe(union.size - 1);
    expect([...waiting].filter((c) => second.includes(c)).length, 'the two really overlap').toBeGreaterThanOrEqual(1);
    let frames = 0;
    while (ground.pendingCount > 0) {
      expect(ground.advance(1)).toBe(1);
      frames++;
    }
    expect(frames).toBe(union.size - 1);
    const oracle = wholeBuilds(r.build(null, 'whole').state);
    expect(layerDiff(ground, oracle.ground, grid)).toBeNull();
  }, 600_000);

  it('a second collapse whose OWN footprint lies in a chunk still waiting from the first: that chunk is cut from the LATEST source', () => {
    const { r, structure, edge } = straddling();
    const grid = chunkGridFor(r.width, r.height, 'ground', edge, 0) as ChunkGrid;
    let current = r.build(null, 'chunks');
    const ground = layerOf(edge);
    ground.update(current.state.groundSource, null);
    const touchedOf = (s: number): number[] => {
      const probe = rig('milh_flats_l');
      const b = probe.build(null, 'chunks');
      probe.sim.debugDestroyStructure(s);
      return chunksTouching(grid, probe.build(b.state, 'chunks').dirtyTiles as Uint8Array);
    };
    /** the chunks holding a tile whose OWN inputs the collapse changed (not the splice margin: a margin-only chunk's bytes are the same under either source) */
    const ownChunksOf = (s: number): number[] => {
      const probe = rig('milh_flats_l');
      const b = probe.build(null, 'chunks');
      probe.sim.debugDestroyStructure(s);
      return chunksTouching(grid, probe.build(b.state, 'chunks').changedTiles as Uint8Array);
    };
    const first = touchedOf(structure);
    const firstCut = first.filter((c) => c === ownChunksOf(structure)[0] || false);
    r.sim.debugDestroyStructure(structure);
    current = r.build(current.state, 'chunks');
    const before = first.map((c) => ground.meshAt(c));
    ground.update(current.state.groundSource, current.dirtyTiles, { priority: current.changedTiles, perFrame: 1 });
    const waiting = first.filter((c, i) => ground.meshAt(c) === before[i]);
    expect(waiting.length, 'the first collapse leaves chunks waiting').toBeGreaterThan(0);
    expect(firstCut.length).toBeGreaterThan(0);
    /** Whether collapsing `s` (after `structure` has gone) changes the BYTES of a chunk in `waiting`: a margin chunk, or a low wall, reads the same under either source. */
    const changesAWaitingChunk = (s: number): boolean => {
      const probe = rig('milh_flats_l');
      const b0 = probe.build(null, 'chunks');
      probe.sim.debugDestroyStructure(structure);
      const b1 = probe.build(b0.state, 'chunks');
      probe.sim.debugDestroyStructure(s);
      const b2 = probe.build(b1.state, 'chunks');
      return waiting.some((c) => {
        const x = b1.state.groundSource.cut(grid, c);
        const y = b2.state.groundSource.cut(grid, c);
        if (x === null || y === null) return x !== y;
        return x.positions.length !== y.positions.length || x.positions.some((v, i) => v !== y.positions[i]) || x.colors.some((v, i) => v !== y.colors[i]);
      });
    };
    let other = -1;
    for (let s = 0; s < r.structureCount && other < 0; s++) if (s !== structure && changesAWaitingChunk(s)) other = s;
    expect(other, 'a second structure whose collapse changes the bytes of a chunk the first one left waiting').toBeGreaterThanOrEqual(0);
    r.sim.debugDestroyStructure(other);
    current = r.build(current.state, 'chunks');
    // a frame whose budget was spent (perFrame 0: what a photograph's rebuild leaves the next one) queues the second collapse's
    // chunks without cutting one, so the changed chunk is cut LATER, by advance, from whatever source the layer then holds. With
    // a cut now it would be cut from the source passed in and the layer's own source would never matter.
    expect(ground.update(current.state.groundSource, current.dirtyTiles, { priority: current.changedTiles, perFrame: 0 })).toBe(0);
    while (ground.pendingCount > 0) ground.advance(1);
    const oracle = wholeBuilds(r.build(null, 'whole').state);
    expect(layerDiff(ground, oracle.ground, grid), 'a chunk that waited holds the second collapse too').toBeNull();
  }, 600_000);

  it('advance(1) cuts exactly one chunk, advance(0) none, advance() the default of one, and advance with nothing waiting none', () => {
    const { r, structure, edge } = straddling();
    const grid = chunkGridFor(r.width, r.height, 'ground', edge, 0) as ChunkGrid;
    const first = r.build(null, 'chunks');
    const ground = layerOf(edge);
    expect(ground.advance(1), 'nothing built yet').toBe(0);
    ground.update(first.state.groundSource, null);
    expect(ground.advance(1), 'nothing waiting').toBe(0);
    r.sim.debugDestroyStructure(structure);
    const next = r.build(first.state, 'chunks');
    const touched = chunksTouching(grid, next.dirtyTiles as Uint8Array);
    ground.update(next.state.groundSource, next.dirtyTiles, { priority: next.changedTiles, perFrame: 1 });
    let waiting = ground.pendingCount;
    expect(waiting).toBe(touched.length - 1);
    expect(ground.advance(0)).toBe(0);
    expect(ground.pendingCount).toBe(waiting);
    expect(ground.advance(1)).toBe(1);
    expect(ground.pendingCount).toBe(waiting - 1);
    waiting = ground.pendingCount;
    expect(ground.advance()).toBe(1);
    expect(ground.pendingCount).toBe(waiting - 1);
  }, 300_000);

  it('orderChunksByPriority: the chunks holding most priority tiles first, ties by index, the rest by index; no priority keeps the order', () => {
    const grid = chunkGridFor(30, 30, 'ground', 10, 0) as ChunkGrid; // 3x3 chunks of 10x10
    const mark = new Uint8Array(900);
    mark[5 * 30 + 5] = 1; // chunk 0: one tile
    for (let x = 20; x < 24; x++) mark[15 * 30 + x] = 1; // chunk 5 (x 20..29, y 10..19): four tiles
    expect(orderChunksByPriority(grid, [0, 1, 2, 4, 5], mark)).toEqual([5, 0, 1, 2, 4]);
    expect(orderChunksByPriority(grid, [4, 2, 1], null)).toEqual([4, 2, 1]);
    expect(() => orderChunksByPriority(grid, [0], new Uint8Array(5))).toThrow('mask is 5 tiles');
  });
});

/** A one-tile mask, to ask which chunk holds a tile. */
function singleTile(w: number, h: number, x: number, y: number): Uint8Array {
  const m = new Uint8Array(w * h);
  m[y * w + x] = 1;
  return m;
}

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

  it('with chunks still WAITING from a paced collapse, a restore cuts every one at once from the latest source and forgets the queue', () => {
    (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
    const { gl } = makeFakeGl();
    const ec = eventCanvas();
    const renderer = new THREE.WebGLRenderer({ canvas: ec.canvas, context: gl });
    const { r: rr, structure, edge } = straddling();
    const g = chunkGridFor(rr.width, rr.height, 'ground', edge, 0) as ChunkGrid;
    let current = rr.build(null, 'chunks');
    const scene = new THREE.Scene();
    const ground = new ChunkedMeshLayer(scene, 'ground', new THREE.MeshBasicMaterial(), true, (d, o) => toGeometry(d, o), (w, h) => chunkGridFor(w, h, 'ground', edge, 0));
    ground.update(current.state.groundSource, null);
    const cam = new THREE.OrthographicCamera(-rr.width, rr.width, rr.height, -rr.height, -1000, 1000);
    cam.position.set(rr.width / 2, 100, rr.height / 2);
    cam.lookAt(rr.width / 2, 0, rr.height / 2);
    renderer.render(scene, cam); // every chunk uploaded, so its arrays are gone
    rr.sim.debugDestroyStructure(structure);
    current = rr.build(current.state, 'chunks');
    ground.update(current.state.groundSource, current.dirtyTiles, { priority: current.changedTiles, perFrame: 1 });
    expect(ground.pendingCount, 'chunks are waiting').toBeGreaterThan(0);
    refreshOnContextRestore(ec.canvas, () => [ground]);
    ec.fire('webglcontextlost');
    ec.fire('webglcontextrestored');
    expect(ground.pendingCount, 'the queue is forgotten: every chunk was cut').toBe(0);
    expect(layerDiff(ground, wholeBuilds(rr.build(null, 'whole').state).ground, g), 'ground after the restore').toBeNull();
    expect(() => renderer.render(scene, cam)).not.toThrow();
  }, 300_000);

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

// GH-3100: a collapse cuts a 32x32 chunk again on the frame a house falls, and that cut used to parse about 390,000 colour
// strings and run about 5,800 palette searches (the same hundred questions, tile after tile): most of its 60 ms. A count,
// not a clock: the machine this runs on is shared. The count is read AFTER a full build, which is when a collapse cuts in
// the game too, so it says what a cut costs on a loaded map, not what the first build of a map asks (117 parses and 46
// searches on long_crest, read once by hand on 23 Dec 2026).
describe('a chunk cut on a built map asks the tone module almost nothing (GH-3100)', () => {
  it('milh_flats_l, after a full build: every chunk of both layers parses and searches under 2,000 colours in all, and none when cut again', () => {
    const r = rig('milh_flats_l');
    const grid = chunkGridFor(r.width, r.height, 'ground') as ChunkGrid;
    const fresh = r.build(null, 'chunks');
    const sources = [fresh.state.groundSource, fresh.state.scatterSource];
    const cutAll = (): number => {
      let drawn = 0;
      for (let c = 0; c < chunkCount(grid); c++) for (const source of sources) if (source?.cut(grid, c) != null) drawn++;
      return drawn;
    };
    const before = toneWork();
    expect(cutAll()).toBe(2 * chunkCount(grid)); // nine chunks, both layers: the premise
    const first = toneWork();
    expect(first.parses - before.parses).toBeLessThan(2000);
    expect(first.searches - before.searches).toBeLessThan(2000);
    cutAll();
    expect(toneWork()).toEqual(first);
  }, 120_000);
});

/**
 * GH-3100: the update a collapse makes cuts NO chunk (`perFrame: 0`), so the frame a house falls pays for none; the footprint's
 * chunk comes with the next call. What that frame draws is the old ground: every waiting chunk keeps the mesh it had, in the
 * scene, and that mesh has triangles over every tile of the footprint (a building stands on a drawn pad, never on a hole).
 */
describe('a collapse whose own update cuts nothing (GH-3100): the old ground stays drawn, then one chunk a call, oldest first', () => {
  /** Whether `mesh` has a triangle whose centre lies over tile (x, y). Positions are world space: tile (x, y) -> (x, height, y). */
  function coversTile(mesh: THREE.Mesh | null, x: number, y: number): boolean {
    if (mesh === null) return false;
    const pos = (mesh.geometry.getAttribute('position') as THREE.BufferAttribute).array;
    const idx = (mesh.geometry.index as THREE.BufferAttribute).array;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const cx = (pos[idx[i] * 3] + pos[idx[i + 1] * 3] + pos[idx[i + 2] * 3]) / 3;
      const cz = (pos[idx[i] * 3 + 2] + pos[idx[i + 1] * 3 + 2] + pos[idx[i + 2] * 3 + 2]) / 3;
      if (cx >= x && cx < x + 1 && cz >= y && cz < y + 1) return true;
    }
    return false;
  }
  const chunkOfTile = (grid: ChunkGrid, w: number, h: number, x: number, y: number): number => chunksTouching(grid, singleTile(w, h, x, y))[0];
  const tilesOf = (mask: Uint8Array, w: number): { x: number; y: number }[] => {
    const out: { x: number; y: number }[] = [];
    for (let t = 0; t < mask.length; t++) if (mask[t] !== 0) out.push({ x: t % w, y: Math.floor(t / w) });
    return out;
  };
  /** The chunks a collapse of `s` alone touches, on a fresh rig. */
  const touchedAlone = (grid: ChunkGrid, s: number): number[] => {
    const probe = rig('milh_flats_l');
    const b = probe.build(null, 'chunks');
    probe.sim.debugDestroyStructure(s);
    return chunksTouching(grid, probe.build(b.state, 'chunks').dirtyTiles as Uint8Array);
  };
  /** A structure whose collapse touches none of the chunks in `taken`. */
  const disjointFrom = (r: Rig, grid: ChunkGrid, not: number, taken: ReadonlySet<number>): number => {
    for (let s = 0; s < r.structureCount; s++) if (s !== not && touchedAlone(grid, s).every((c) => !taken.has(c))) return s;
    throw new Error('no structure whose collapse touches none of the first one\'s chunks');
  };

  it('the frame a house falls: nothing is cut, every touched chunk is the SAME mesh, still in the scene, and the footprint is still covered', () => {
    const { r, structure, edge } = straddling();
    const grid = chunkGridFor(r.width, r.height, 'ground', edge, 0) as ChunkGrid;
    const scene = new THREE.Scene();
    const ground = new ChunkedMeshLayer(scene, 'ground', new THREE.MeshBasicMaterial(), true, (d, o) => toGeometry(d, o), (w, h) => chunkGridFor(w, h, 'ground', edge, 0));
    const first = r.build(null, 'chunks');
    ground.update(first.state.groundSource, null);
    r.sim.debugDestroyStructure(structure);
    const next = r.build(first.state, 'chunks');
    const touched = chunksTouching(grid, next.dirtyTiles as Uint8Array);
    const footprint = tilesOf(next.changedTiles as Uint8Array, r.width);
    expect(footprint.length, 'the collapse changed tiles of its own').toBeGreaterThan(0);
    // the premise: BEFORE the collapse the ground is drawn under the building (a pad, not a hole)
    for (const t of footprint) expect(coversTile(ground.meshAt(chunkOfTile(grid, r.width, r.height, t.x, t.y)), t.x, t.y), `tile ${t.x},${t.y} is drawn under the standing building`).toBe(true);
    const before = touched.map((c) => ground.meshAt(c));
    const cutNow = ground.update(next.state.groundSource, next.dirtyTiles, { priority: next.changedTiles, perFrame: 0 });
    expect(cutNow, 'the collapse\'s own update cuts no chunk').toBe(0);
    expect(ground.pendingCount).toBe(touched.length);
    touched.forEach((c, i) => {
      const mesh = ground.meshAt(c);
      expect(mesh, `chunk ${c} is still the mesh it was`).toBe(before[i]);
      // in the scene: the chunk group is the scene's child and the mesh is the group's
      expect(mesh?.parent?.parent, `chunk ${c} is still drawn`).toBe(scene);
      expect(mesh?.visible).toBe(true);
    });
    for (const t of footprint) expect(coversTile(ground.meshAt(chunkOfTile(grid, r.width, r.height, t.x, t.y)), t.x, t.y), `tile ${t.x},${t.y}: the old ground, not a hole`).toBe(true);
    // the first call after it cuts a chunk that holds the footprint, and every chunk ends equal to a full build
    const footprintChunks = new Set(footprint.map((t) => chunkOfTile(grid, r.width, r.height, t.x, t.y)));
    expect(ground.advance(1)).toBe(1);
    const replaced = touched.filter((c, i) => ground.meshAt(c) !== before[i]);
    expect(replaced).toHaveLength(1);
    expect(footprintChunks.has(replaced[0]), 'the first chunk cut holds the footprint').toBe(true);
    let calls = 1;
    while (ground.pendingCount > 0) {
      expect(ground.advance(1), 'one chunk a call').toBe(1);
      calls++;
    }
    expect(calls, 'every touched chunk was cut, each once').toBe(touched.length);
    expect(layerDiff(ground, wholeBuilds(r.build(null, 'whole').state).ground, grid)).toBeNull();
  }, 300_000);

  it('several houses on the same tick are one update: nothing cut then, one chunk a call after, both footprints before the rest, none forgotten', () => {
    const { r, structure, edge } = straddling();
    const grid = chunkGridFor(r.width, r.height, 'ground', edge, 0) as ChunkGrid;
    const ground = layerOf(edge);
    const first = r.build(null, 'chunks');
    ground.update(first.state.groundSource, null);
    const firstChunks = new Set(touchedAlone(grid, structure));
    const other = disjointFrom(r, grid, structure, firstChunks);
    r.sim.debugDestroyStructure(structure);
    r.sim.debugDestroyStructure(other);
    const next = r.build(first.state, 'chunks');
    const touched = chunksTouching(grid, next.dirtyTiles as Uint8Array);
    const footprintChunks = new Set(tilesOf(next.changedTiles as Uint8Array, r.width).map((t) => chunkOfTile(grid, r.width, r.height, t.x, t.y)));
    expect(footprintChunks.size, 'two houses in chunks of their own').toBeGreaterThanOrEqual(2);
    expect(touched.length).toBeGreaterThan(footprintChunks.size);
    const before = new Map(touched.map((c) => [c, ground.meshAt(c)] as const));
    expect(ground.update(next.state.groundSource, next.dirtyTiles, { priority: next.changedTiles, perFrame: 0 })).toBe(0);
    const order: number[] = [];
    while (ground.pendingCount > 0) {
      expect(ground.advance(1)).toBe(1);
      const cut = touched.filter((c) => ground.meshAt(c) !== before.get(c) && !order.includes(c));
      expect(cut, 'exactly one chunk changed in this call').toHaveLength(1);
      order.push(cut[0]);
    }
    expect([...order].sort((a, b) => a - b), 'none forgotten, none twice').toEqual([...touched].sort((a, b) => a - b));
    expect(order.slice(0, footprintChunks.size).every((c) => footprintChunks.has(c)), `both footprints come first: ${order.join(',')}`).toBe(true);
    expect(layerDiff(ground, wholeBuilds(r.build(null, 'whole').state).ground, grid)).toBeNull();
  }, 300_000);

  it('a second collapse while the first one\'s chunks wait goes BEHIND them: oldest first', () => {
    const { r, structure, edge } = straddling();
    const grid = chunkGridFor(r.width, r.height, 'ground', edge, 0) as ChunkGrid;
    const ground = layerOf(edge);
    let current = r.build(null, 'chunks');
    ground.update(current.state.groundSource, null);
    const firstChunks = touchedAlone(grid, structure);
    const other = disjointFrom(r, grid, structure, new Set(firstChunks));
    r.sim.debugDestroyStructure(structure);
    current = r.build(current.state, 'chunks');
    ground.update(current.state.groundSource, current.dirtyTiles, { priority: current.changedTiles, perFrame: 0 });
    expect(ground.pendingCount).toBe(firstChunks.length);
    r.sim.debugDestroyStructure(other);
    current = r.build(current.state, 'chunks');
    const secondChunks = chunksTouching(grid, current.dirtyTiles as Uint8Array);
    expect(secondChunks.every((c) => !firstChunks.includes(c)), 'the second collapse touches chunks of its own').toBe(true);
    const all = [...firstChunks, ...secondChunks];
    const before = new Map(all.map((c) => [c, ground.meshAt(c)] as const));
    ground.update(current.state.groundSource, current.dirtyTiles, { priority: current.changedTiles, perFrame: 0 });
    expect(ground.pendingCount).toBe(all.length);
    const order: number[] = [];
    while (ground.pendingCount > 0) {
      ground.advance(1);
      order.push(...all.filter((c) => ground.meshAt(c) !== before.get(c) && !order.includes(c)));
    }
    expect(order).toHaveLength(all.length);
    expect(order.slice(0, firstChunks.length).every((c) => firstChunks.includes(c)), `the first collapse's chunks are cut before the second's: ${order.join(',')}`).toBe(true);
    expect(layerDiff(ground, wholeBuilds(r.build(null, 'whole').state).ground, grid)).toBeNull();
  }, 300_000);
});

describe('GH-3389: a chunk made again after a fall copies the rock tiles the fall did not touch', () => {
  it('long_crest: the same bytes as a full build, fall after fall, with the untouched rock copied and the rest cut again', () => {
    // Falsify, one line each in tiled-mesh.ts: `unchangedPieces` keeping every piece, or one it should drop (a kept tile is
    // marked dirty); `keepingTiles` adding no `base` to a copied index (a chunk differs from the full build); and
    // `unchangedPieces` keeping none (nothing is copied).
    const r = rig('long_crest');
    const grid = chunkGridFor(r.width, r.height, 'ground') as ChunkGrid;
    let now = r.build(null, 'chunks');
    for (let c = 0; c < chunkCount(grid); c++) now.state.groundSource.cut(grid, c);
    const rock = now.state.rockTiles?.size ?? 0;
    expect(rock).toBe(310);
    let copied = 0;
    const cutAgain: number[] = [];
    // House 0 stands clear of the rock; 33 and 63 stand against it, in different places. ONE full build, after the last fall,
    // answers for all three: no fall cuts a rock tile another one cut, so what a fall left wrong is still there at the end.
    for (const s of [0, 33, 63]) {
      r.sim.debugDestroyStructure(s);
      const was = now.state.rockTiles as Map<number, unknown>;
      const before = new Map(was);
      now = r.build(now.state, 'chunks');
      const dirty = now.dirtyTiles as Uint8Array;
      const kept = now.state.rockTiles as Map<number, unknown>;
      expect([...kept].filter(([t, piece]) => piece !== before.get(t)), `fall ${s}: a kept tile is the last build's own piece`).toEqual([]);
      expect([...kept.keys()].filter((t) => dirty[t] !== 0), `fall ${s}: rock tiles copied that the fall changed`).toEqual([]);
      copied += kept.size;
      cutAgain.push(...[...before.keys()].filter((t) => !kept.has(t)));
      // the chunks the fall touched, as the game cuts them: the rock is whole again, and the last build's own map was not written
      for (const c of chunksTouching(grid, dirty)) now.state.groundSource.cut(grid, c);
      expect(kept.size).toBe(rock);
      expect(was.size).toBe(before.size);
    }
    expect(copied).toBeGreaterThan(2 * rock);
    // Not vacuous: these falls do reach the rock. And the premise of the one full build: no tile was cut again twice.
    expect(cutAgain.length).toBeGreaterThanOrEqual(20);
    expect(new Set(cutAgain).size).toBe(cutAgain.length);
    const oracle = wholeBuilds(r.build(null, 'whole').state).ground;
    for (let c = 0; c < chunkCount(grid); c++) {
      const got = now.state.groundSource.cut(grid, c);
      const want = sliceChunk(oracle, grid, c, srgbToLinearByte);
      for (const k of KEYS) expect(Buffer.from((got?.[k] as Float32Array).buffer).equals(Buffer.from((want?.[k] as Float32Array).buffer)), `chunk ${c} ${k}`).toBe(true);
    }
  }, 120_000);

  it('a map that cuts no cliff, and one that holds its whole build, keep none', () => {
    expect(rig('rujm_sawda').build(null, 'chunks').state.rockTiles).toBeUndefined();
    expect(rig('tel_marum_2').build(null, 'whole').state.rockTiles).toBeUndefined();
  }, 120_000);
});
