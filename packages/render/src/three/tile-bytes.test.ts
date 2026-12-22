/**
 * GH-1819: who owns the per-tile ArrayBuffers of a large map, measured with no browser.
 *
 * GH-1816 read mission JS growing about 6 KiB a tile, ArrayBuffers 5.65 to 6.0 KiB of it. This builds the real map
 * into the real `ThreeRenderer` (the way `ThreeRenderer.reseed.test.ts` does: `seedFromSim` and `rebuildTerrain`
 * with the three.js WebGL renderer stood in for, since a context is the one thing a test cannot have), walks
 * everything the renderer and the sim hold with `arrayCensus`, and groups the bytes by owner. The byte counts are
 * typed-array lengths, so they do not move with load, GPU or machine; a browser walk adds the noise of a process.
 *
 *   TILE_BYTES=1 pnpm vitest run packages/render/src/three/tile-bytes.test.ts     # prints the table
 *   TILE_BYTES_OUT=<file.json> ...                                                # and writes it
 *
 * Why the numbers can be trusted: the ground and scatter geometry read here equals what `debugMemoryInventory()`
 * reads in the browser (5.1, 13.7 and 20.2 MiB at 48, 80 and 96 in GH-1816; the first test pins the two readings
 * together on every map), and the per-tile slope of the total lands in the 5.65 to 6.0 KiB GH-1816 measured.
 *
 * The ceilings below are today's readings with 2% of room. A change that adds a per-tile array turns this red; a
 * change that cuts one lowers its ceiling in the same commit.
 */
import { describe, expect, it, vi } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, type MapJson } from '../../../data/src/index';
import { maps } from '../../../data/src/content';
import { rendererOptionsFor } from '../../../app/src/renderer-options';
import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { ThreeRenderer } from './ThreeRenderer';
import { arrayCensus } from './array-census';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    info = { memory: { geometries: 0, textures: 0 }, programs: [] };
    setClearColor(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

/** The maps read: the 48x48 control, the 80x80 and the two shipped 96x96. */
export const MAPS = ['milh_flats', 'rujm_sawda', 'milh_flats_l', 'wadi_tarfan_l'] as const;

/** The owners the table names, by the census path they match. Order matters: the first match wins. */
const OWNERS: readonly [string, RegExp][] = [
  // The layers hold the build they were cut from (`ChunkedMeshLayer.source`, for a re-cut after a context restore): the SAME
  // arrays as `terrainState`, counted once, under whichever path the walk reaches first.
  ['ground, whole-map build kept for splices', /^renderer\.(terrainState\.ground|groundLayer\.source)/],
  ['ground, chunk geometry in the scene', /^renderer\.(terrainMesh|groundLayer\.(meshes|container))/],
  ['scatter, whole-map build kept for splices', /^renderer\.(terrainState\.scatter|scatterLayer\.source)/],
  ['scatter, chunk geometry in the scene', /^renderer\.(scatterMesh|scatterLayer\.(meshes|container))/],
  ['control map (two RGBA8 layers)', /^renderer\.controlMap/],
  // GH-3055: the hill read's field (RG8, 6 x 6 texels a tile, the CPU copy three keeps; the mips are GPU-made). Only a map with relief holds one.
  ['hill field (RG8, relief maps only)', /^renderer\.hillTex/],
  ['terrain state, the rest (surface, masks, decor placements)', /^renderer\.terrainState/],
];

interface Reading {
  map: string;
  width: number;
  height: number;
  tiles: number;
  renderer: number;
  sim: number;
  owners: Record<string, number>;
  /** The inventory's `ground` group, bytes. */
  inventoryGround: number;
  /** The sim's own arrays by field, largest first (bytes). */
  simOwners: [string, number][];
  /** The same owners and total once three has uploaded every geometry (`array-release.ts` drops the chunk arrays then). */
  uploaded: { renderer: number; owners: Record<string, number> };
}

const readings = new Map<string, Reading>();
const ELSE = 'everything else the renderer holds (overlays, vfx, decals, fixed batches)';

/** The renderer's owners from a census, by the table's names. */
function ownersOf(c: ReturnType<typeof arrayCensus>): Record<string, number> {
  const owners: Record<string, number> = {};
  let named = 0;
  for (const o of c.owners) {
    const hitOwner = OWNERS.find(([, re]) => re.test(o.path));
    if (hitOwner === undefined) continue;
    owners[hitOwner[0]] = (owners[hitOwner[0]] ?? 0) + o.bytes;
    named += o.bytes;
  }
  owners[ELSE] = c.total - named;
  return owners;
}

/** What a real first render does to every geometry: three calls each attribute's `onUploadCallback` as it uploads it. The
 *  fake WebGL renderer this file stands in cannot upload, so the callbacks are run here, the same ones, the same way. */
function uploadEverything(scene: THREE.Object3D): void {
  scene.traverse((o) => {
    const geometry = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!(geometry instanceof THREE.BufferGeometry)) return;
    for (const a of [...Object.values(geometry.attributes), geometry.index]) {
      if (a instanceof THREE.BufferAttribute) a.onUploadCallback();
    }
  });
}

function read(id: string): Reading {
  const hit = readings.get(id);
  if (hit !== undefined) return hit;
  const parsed = parseMap((maps as Record<string, MapJson>)[id]);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 512 });
  applyTerrain(parsed, sim);
  const r = new ThreeRenderer(sim, rendererOptionsFor(parsed, { colorVision: 'default', quality: 'high' } as never, '/'));
  r.setDecor(parsed.decor);
  r.setElevation(parsed.elevation);
  const p = r as unknown as { seedFromSim(): void; rebuildTerrain(): void; scene: THREE.Object3D };
  p.seedFromSim();
  p.rebuildTerrain();
  const c = arrayCensus({ renderer: r }, { depth: 3, skip: [sim] });
  const owners = ownersOf(c);
  const inventory = r.debugMemoryInventory().groups.find((g) => g.label === 'ground');
  const simCensus = arrayCensus({ sim }, { depth: 2 });
  uploadEverything(p.scene);
  const after = arrayCensus({ renderer: r }, { depth: 3, skip: [sim] });
  const reading: Reading = {
    map: id, width: parsed.width, height: parsed.height, tiles: parsed.width * parsed.height, renderer: c.total,
    sim: simCensus.total, owners, inventoryGround: inventory?.geometryBytes ?? 0,
    simOwners: simCensus.owners.map((o): [string, number] => [o.path, o.bytes]),
    uploaded: { renderer: after.total, owners: ownersOf(after) },
  };
  readings.set(id, reading);
  return reading;
}

const mib = (n: number): string => (n / 1048576).toFixed(2);

describe('the census agrees with the inventory it is checked against', () => {
  // A map of 48x48 or less is ONE mesh whose arrays ARE the whole-map build's (`toGeometry` wraps them), so the census,
  // which owns a buffer under the shortest path, reads them as the build's and the chunk line as the rest: the two
  // instruments split differently there. Above it the chunks are copies, and the two must agree.
  it.each(MAPS.filter((m) => m !== 'milh_flats'))('%s: ground and scatter chunk geometry read the same as debugMemoryInventory\'s ground group', (id) => {
    const r = read(id);
    const mine = (r.owners['ground, chunk geometry in the scene'] ?? 0) + (r.owners['scatter, chunk geometry in the scene'] ?? 0);
    // The inventory's group also holds the residual layer and the skirt (a few KiB); 1% is room for those and no more.
    expect(r.inventoryGround).toBeGreaterThan(1_000_000);
    expect(Math.abs(mine - r.inventoryGround) / r.inventoryGround).toBeLessThan(0.01);
  }, 120_000);
});

describe('the per-tile slope', () => {
  it('a chunked map keeps no per-tile geometry: the renderer holds LESS on a 96x96 than on the 48x48 control once uploaded', () => {
    const a = read('milh_flats');
    const b = read('milh_flats_l');
    // GH-1816 read 5.65 to 6.0 KiB a tile before cuts B and C (5.45 here, as the layout then stood: the whole-map build kept
    // for splices, plus the chunk copies of it). Now the chunked maps hold the control map, the masks and the surface, and
    // the 48x48, which is one mesh over its build, holds its ground: the slope is below zero.
    const slope = (b.uploaded.renderer + b.sim - a.uploaded.renderer - a.sim) / (b.tiles - a.tiles);
    expect(slope).toBeLessThan(600);
    expect(b.uploaded.renderer).toBeLessThan(a.uploaded.renderer);
  }, 120_000);

  it('no whole-map ground or scatter build is held on a chunked map, built or uploaded; the 48x48 still holds its own', () => {
    for (const id of MAPS) {
      const r = read(id);
      const whole = (r.owners['ground, whole-map build kept for splices'] ?? 0) + (r.owners['scatter, whole-map build kept for splices'] ?? 0);
      if (id === 'milh_flats') expect(whole, id).toBeGreaterThan(0);
      else expect(whole, id).toBe(0);
    }
  }, 120_000);
});

/** Today's readings at 96x96 AFTER the first upload (what a booted game holds), bytes a tile, plus 2%. A cut lowers its own
 *  line in the commit that makes it. The chunk geometry lines are 0: three has uploaded those arrays and `array-release.ts`
 *  dropped them (GH-1819, cut B); 1,596 and 700 B a tile before it. The whole-map build lines are 0: a chunked map holds no
 *  whole-map build, a collapse or a restored context re-emits the chunks it needs from the inputs (cut C); 1,604 and 508 B a
 *  tile before it. */
const CEILING_BYTES_PER_TILE: Readonly<Record<string, number>> = {
  'ground, whole-map build kept for splices': 0,
  'ground, chunk geometry in the scene': 0,
  'scatter, whole-map build kept for splices': 0,
  'scatter, chunk geometry in the scene': 0,
  'control map (two RGBA8 layers)': 525,
  'hill field (RG8, relief maps only)': 73.5, // GH-3055: 72 read (36 texels x 2 B); the CPU copy three keeps after upload
  'terrain state, the rest (surface, masks, decor placements)': 28.6, // GH-2007: +4 B a tile, the light field (one Float32 a tile); 28.0 read, was 26 with 25.5 read
};

describe('the ceilings: no owner grows a per-tile array unnoticed', () => {
  it.each(MAPS.filter((m) => m.endsWith('_l')))('%s (96x96): every named owner is inside its ceiling', (id) => {
    const r = read(id);
    for (const [owner, ceiling] of Object.entries(CEILING_BYTES_PER_TILE)) {
      // An owner the census cannot find reads 0 and would pass any ceiling: a regex in OWNERS that stopped matching
      // (a renamed field) must fail here, not move its bytes into "everything else". Read AS BUILT, where every owner
      // holds bytes (after the upload the chunk lines are legitimately 0).
      // On SOME map: the whole-map lines are 0 on a chunked map by design and read on the 48x48, which holds its build.
      expect(Math.max(...MAPS.map((m) => read(m).owners[owner] ?? 0)), `${owner}: the census found no bytes on any map`).toBeGreaterThan(0);
      expect((r.uploaded.owners[owner] ?? 0) / r.tiles, owner).toBeLessThanOrEqual(ceiling);
    }
  }, 120_000);

  it('the ceilings are not slack: each is within 10% of what the owner holds, so a doubling cannot hide', () => {
    const r = read('milh_flats_l');
    for (const [owner, ceiling] of Object.entries(CEILING_BYTES_PER_TILE)) {
      const per = (r.uploaded.owners[owner] ?? 0) / r.tiles;
      // The two chunk lines are released after the upload: their ceiling is exactly 0 and their reading is exactly 0.
      if (ceiling === 0) { expect(per, owner).toBe(0); continue; }
      expect(per, `${owner}: the census found no bytes`).toBeGreaterThan(0);
      expect(ceiling / per, owner).toBeLessThan(1.1);
    }
  }, 120_000);
});

describe('what is not named does not grow per tile either', () => {
  it('everything else the renderer holds (overlays, vfx, decals) grows under 130 B a tile, 48x48 to 96x96 (114 today)', () => {
    const a = read('milh_flats');
    const b = read('milh_flats_l');
    expect(((b.uploaded.owners[ELSE] ?? 0) - (a.uploaded.owners[ELSE] ?? 0)) / (b.tiles - a.tiles)).toBeLessThan(130);
  }, 120_000);

  it('the renderer as a whole grows under 600 B a tile once uploaded, 48x48 to 96x96 (-299 today; 5,579 before cuts B and C)', () => {
    const a = read('milh_flats');
    const b = read('milh_flats_l');
    expect((b.uploaded.renderer - a.uploaded.renderer) / (b.tiles - a.tiles)).toBeLessThan(600);
    // As built, before the first upload, the chunk copies are still in the heap (and gone once three has them): the cut is
    // what upload does, and the build holds nothing whole-map besides.
    expect((b.renderer - a.renderer) / (b.tiles - a.tiles)).toBeGreaterThan(2000);
  }, 120_000);

  it('the sim\'s own per-tile arrays are under 40 B a tile (22 today): the sim side is not where the memory is', () => {
    const a = read('milh_flats');
    const b = read('milh_flats_l');
    expect((b.sim - a.sim) / (b.tiles - a.tiles)).toBeLessThan(40);
  }, 120_000);
});

describe('the table', () => {
  it.skipIf(process.env.TILE_BYTES === undefined)('prints the attribution', () => {
    const all = MAPS.map(read);
    const lines: string[] = [];
    const names = [...OWNERS.map(([n]) => n), ELSE];
    const control = all[0];
    const big = all[2];
    const section = (title: string, ownersOf2: (r: Reading) => Record<string, number>, total: (r: Reading) => number): void => {
      lines.push(`${title}`);
      lines.push(`| owner (MiB of ArrayBuffer) | ${all.map((r) => `${r.map} ${r.width}x${r.height}`).join(' | ')} | B a tile, 48 to 96 |`);
      lines.push(`|---|${all.map(() => '---:').join('|')}|---:|`);
      for (const n of names) {
        const slope = ((ownersOf2(big)[n] ?? 0) - (ownersOf2(control)[n] ?? 0)) / (big.tiles - control.tiles);
        lines.push(`| ${n} | ${all.map((r) => mib(ownersOf2(r)[n] ?? 0)).join(' | ')} | ${slope.toFixed(0)} |`);
      }
      lines.push(`| renderer total | ${all.map((r) => mib(total(r))).join(' | ')} | ${((total(big) - total(control)) / (big.tiles - control.tiles)).toFixed(0)} |`);
      lines.push('');
    };
    section('AS BUILT (before three has uploaded anything)', (r) => r.owners, (r) => r.renderer);
    section('AFTER THE FIRST UPLOAD (what a booted game holds)', (r) => r.uploaded.owners, (r) => r.uploaded.renderer);
    lines.push(`| sim arrays (capacity 512, no orders) | ${all.map((r) => mib(r.sim)).join(' | ')} | ${((big.sim - control.sim) / (big.tiles - control.tiles)).toFixed(0)} |`);
    lines.push('');
    lines.push(`| sim array (96x96, capacity 512) | MiB | B a tile |`);
    lines.push('|---|---:|---:|');
    for (const [name, bytes] of big.simOwners.slice(0, 8)) lines.push(`| ${name} | ${mib(bytes)} | ${(bytes / big.tiles).toFixed(1)} |`);
    // One flow field is 5 bytes a cell (a Uint8 direction and an Int32 cost): the pool's cost is a count of fields, not tiles.
    lines.push('');
    lines.push(`| flow-field pool, 5 B a cell a field | ${all.map((r) => `${r.map}: ${mib(r.tiles * 5)} MiB a field, ${mib(r.tiles * 5 * 128)} at the 128 floor`).join(' | ')} |`);
    process.stdout.write(`\n${lines.join('\n')}\n`);
    const out = process.env.TILE_BYTES_OUT;
    if (out !== undefined && out !== '') writeFileSync(out, `${JSON.stringify(all, null, 2)}\n`);
    expect(lines.length).toBeGreaterThan(5);
  }, 240_000);
});
