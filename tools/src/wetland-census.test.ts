// The rain maps' decor budget (GH-871, GH-3195), counted on the GLBs the game draws.
//
// ein_qasab_3 stands at 97% of its ceiling with the trees at their caps. Ein Qasab III's own census (ein_qasab_3_marsh.test.ts)
// pins one map's figures by file name; this one reads whatever file the catalogue names, on all three maps, and holds the
// approved caps on the shipped files.
//
// The ceiling and the caps are written out here, not imported, so a change to either in the census is caught too.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DECOR_MESHES } from '../../packages/app/src/mesh-catalogue';
import { cappedTriangles, census, drawnTriangles, overCap, placedVariants, RAIN_MAPS, terrainInputOf, type RainMap } from './wetland-census';

const CEILING = 900_000;
const REPO = join(__dirname, '../..');
const placed = Object.fromEntries(RAIN_MAPS.map((id) => [id, placedVariants(terrainInputOf(id))])) as Record<RainMap, Record<string, number>>;

/** A folder of GLBs of a chosen size: only the JSON chunk's index count is read, so that is all they hold. */
const tmp = mkdtempSync(join(tmpdir(), 'wetland-census-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
function glbOf(name: string, triangles: number): string {
  const body = JSON.stringify({ meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], accessors: [{ count: 3 }, { count: triangles * 3 }] });
  const json = Buffer.from(body.padEnd(Math.ceil(body.length / 4) * 4));
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + json.length, 8);
  head.writeUInt32LE(json.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  writeFileSync(join(tmp, name), Buffer.concat([head, json]));
  return name;
}

describe('the rain maps: placed decor under 900,000 triangles', () => {
  it.each(RAIN_MAPS)('%s, with the trees it draws today and with every tree at its cap', (id) => {
    const drawn = census(placed[id]);
    const caps = census(placed[id], cappedTriangles);
    const line = (n: number): string => `${n.toLocaleString('en-US')} (${((n / CEILING) * 100).toFixed(1)}%)`;
    process.stdout.write(`${id}: drawn ${line(drawn.total)}, trees at their caps ${line(caps.total)}, room left at the caps ${(CEILING - caps.total).toLocaleString('en-US')}\n`);
    expect(drawn.total).toBeLessThanOrEqual(CEILING);
    expect(caps.total).toBeLessThanOrEqual(CEILING);
    // Not vacuous: every family the wetland theme places is in the count, and none is free.
    expect(Object.keys(drawn.byFamily).sort()).toEqual(['boulder', 'oak', 'reed', 'rock', 'shrub', 'slab', 'wet_grass', 'willow']);
    for (const [family, t] of Object.entries(drawn.byFamily)) expect(t, family).toBeGreaterThan(1_000);
  });

  it('a heavier tree file puts ein_qasab_3 over the ceiling (falsified)', () => {
    // 9,000 is the re-cut terebinth of GH-2049, the tree most likely to be reused as the oak.
    const files = { ...DECOR_MESHES, oak: [glbOf('heavy.glb', 9_000), 'heavy.glb', 'heavy.glb'] };
    const oak = (key: string): number => (key.startsWith('oak_') ? drawnTriangles(key, files, tmp) : drawnTriangles(key));
    expect(census(placed.ein_qasab_3, oak).total).toBeGreaterThan(CEILING);
  });
});

describe('the approved caps, on the shipped files', () => {
  it('no oak or willow is over 2,500 triangles and no shrub over 600', () => {
    expect(overCap()).toEqual([]);
    expect([cappedTriangles('oak_0'), cappedTriangles('willow_1'), cappedTriangles('shrub_2')]).toEqual([2_500, 2_500, 600]);
  });

  it('one triangle over a cap is caught, by name (falsified)', () => {
    const files = { oak: [glbOf('oak_ok.glb', 2_500), glbOf('oak_over.glb', 2_501)], willow: ['oak_ok.glb'], shrub: [glbOf('shrub_over.glb', 601)] };
    expect(overCap(files, tmp)).toEqual(['oak_1 (oak_over.glb): 2501 triangles, cap 2500', 'shrub_0 (shrub_over.glb): 601 triangles, cap 600']);
  });
});

describe('the files behind the count', () => {
  it('a family that is placed but has no file is an error that names it', () => {
    expect(() => census({ poplar_0: 1 })).toThrow('decor family "poplar" is placed (poplar_0) but mesh-catalogue.ts names no file');
    expect(() => drawnTriangles('oak_3')).toThrow('decor family "oak" is placed (oak_3)');
    expect(() => drawnTriangles('oak_0', { oak: ['decor/not_there.glb'] })).toThrow('decor family "oak" is placed (oak_0) but its file is missing: decor/not_there.glb');
  });

  it('wetland_census.py reads the same triangles for every variant, from the source GLBs and the builders', () => {
    const py = JSON.parse(execFileSync('python3', [join(REPO, 'tools/terrain/wetland_census.py'), '--tris'], { encoding: 'utf8' })) as Record<string, number>;
    const variants = [...new Set(RAIN_MAPS.flatMap((id) => Object.keys(placed[id])))].sort();
    expect(variants).toHaveLength(24);
    expect(py).toEqual(Object.fromEntries(variants.map((k) => [k, drawnTriangles(k)])));
  });
});
