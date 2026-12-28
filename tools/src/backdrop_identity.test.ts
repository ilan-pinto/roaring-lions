/**
 * GH-3308: the maps that drew a valley before the limestone hills came draw the SAME valley, to the vertex. Every switch the hills
 * brought (a slope that keeps its height beyond a far edge, the flat roofs, the other olive) is keyed on the kit's or the block's own
 * data, never on a map id, so this pins what an accidental global change would move: the placed kit, its LOD1 twin, the olives and
 * the houses of all three maps on `wadi_halam_kit`, and the kit file's own bytes.
 *
 * The digests are LITERALS taken on dev 1676c8bc8, before any of those switches existed. Coordinates are rounded to 1e-5 tile
 * (0.03 mm) so another machine's last bit does not count as a change.
 *
 * Falsification, run and watched: see the commit message (each switch made global in turn, and each goes red here).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMap, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { groundWorldY } from '../../packages/render/src/three/ground-height';
import { terrainSurfaceFrom } from '../../packages/render/src/three/terrain/surface';
import { placeKit, type BackdropSpec } from '../../packages/render/src/three/terrain/backdrop';
import { readKitFixture, repoPath } from '../../packages/render/src/three/terrain/backdrop-kit-fixture';

const KIT = 'art/meshes/backdrop/wadi_halam_kit.glb';
const SHIPPED = 'assets/meshes/backdrop/wadi_halam_kit.glb';
const kit = readKitFixture(KIT);
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex').slice(0, 16);
const rounded = (xs: Iterable<number>): Int32Array => Int32Array.from(xs, (v) => Math.round(v * 1e5));
const digest = (xs: Iterable<number>): string => sha(new Uint8Array(rounded(xs).buffer));

function placedDigest(id: string): Record<string, string | number> {
  const map = parseMap((maps as Record<string, MapJson>)[id]);
  const { width: w, height: h } = map;
  const surf = terrainSurfaceFrom(map.elevation, map.blocked, w, h);
  const rim = (x: number, z: number): number => groundWorldY(surf, w, h, Math.min(w - 0.01, Math.max(0.01, x)), Math.min(h - 0.01, Math.max(0.01, z)));
  const { placed: p } = placeKit(map.backdrop as BackdropSpec, kit, rim, w, h);
  const mesh = (m: typeof p.lod1): string => sha(Buffer.from([m.positions, m.normals, m.uvs, m.indices].map((a) => digest(a)).join()));
  return {
    main: mesh(p),
    lod1: mesh(p.lod1),
    olives: digest(p.olives.flatMap((o) => [o.x, o.y, o.z, o.yaw, o.scale, o.scaleY])),
    houses: digest(p.houses.flatMap((o) => [o.x, o.y, o.z, o.yaw, o.size, o.tall])),
    triangles: p.triangles,
    trees: p.olives.length,
  };
}

const PINNED: Readonly<Record<string, Record<string, string | number>>> = {
  ein_qasab_3: { main: 'c42d06847a00e720', lod1: 'afbc7df413c428c8', olives: '76d9b2e8f8adc8fb', houses: '2fb7c44ec4e7397a', triangles: 170070, trees: 454 },
  jebel_matar: { main: 'eb81d8aa923435e2', lod1: 'c2db70dd0522e5c5', olives: '2a7395983d3f5c22', houses: '6a6d4034c6f5b0bd', triangles: 170070, trees: 454 },
  wadi_halam_4: { main: '29c5e87334f8c836', lod1: '36696f64a160efe0', olives: '81f6b106919f4b6c', houses: 'b3af417b79498411', triangles: 170056, trees: 454 },
};

describe('the maps on the Wadi Halam kit draw what they drew before the hills (GH-3308)', () => {
  it('covers every map on that kit', () => {
    const on = Object.entries(maps as Record<string, MapJson>).filter(([, m]) => m.backdrop?.kit === 'wadi_halam_kit').map(([id]) => id);
    expect(on.sort()).toEqual(['ein_qasab_3', 'jebel_matar', 'wadi_halam_4']);
    expect(Object.keys(PINNED).sort()).toEqual(on.sort());
  });
  for (const id of ['ein_qasab_3', 'jebel_matar', 'wadi_halam_4']) {
    it(`${id}: every vertex, tree and house`, () => {
      expect(placedDigest(id)).toEqual(PINNED[id]);
    });
  }
  it("the kit's two files are the bytes they were", () => {
    expect([sha(readFileSync(repoPath(KIT))), sha(readFileSync(repoPath(SHIPPED)))]).toEqual(['fa6f668d9a4e58bc', 'f87560b5face910a']);
  });
});
