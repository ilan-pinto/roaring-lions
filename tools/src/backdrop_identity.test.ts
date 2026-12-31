/**
 * GH-3308: the maps that drew a valley before the limestone hills came draw the SAME valley, to the vertex. Every switch the hills
 * brought (a slope that keeps its height beyond a far edge, the flat roofs, the other olive) is keyed on the kit's or the block's own
 * data, never on a map id, so this pins what an accidental global change would move: the placed kit, its LOD1 twin, the olives and
 * the houses of all nine maps on `wadi_halam_kit`, and the kit file's own bytes.
 *
 * The digests are LITERALS taken on code without any of those switches: Wadi Halam IV's on dev 1676c8bc8, the other eight on
 * acfa3c1b4 (GH-3272, the head these maps were arranged on), where Wadi Halam IV reads the same. Coordinates are rounded to 1e-5 tile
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
  ein_qasab: { main: 'bdeede98605226e7', lod1: '50314089bad6de5f', olives: '47a2404a7bbe3cce', houses: 'c98c87edcdd37d8d', triangles: 154144, trees: 452 },
  ein_qasab_3: { main: 'd05a4ec374439029', lod1: '5dc25520062cb92b', olives: '40d72bc43457c303', houses: '70da3b62acacdfb6', triangles: 154200, trees: 458 },
  jebel_matar: { main: '05fd34d0b3907e67', lod1: '24a1f8f410ce9a2d', olives: 'c399c920c12507ac', houses: 'b26bd04d9e7b52f6', triangles: 154116, trees: 440 },
  tile_green: { main: '13b91fc0f21d3c85', lod1: 'a8c0706137e5fc56', olives: '2844a24da7b2d7ba', houses: 'ff260e3ebfaf2e37', triangles: 154144, trees: 458 },
  wadi_halam_2: { main: 'a0c0b0493637fcc2', lod1: 'df80b478e930a208', olives: 'e83bf093421556e7', houses: 'a3502e16149fbbf0', triangles: 162576, trees: 442 },
  wadi_halam_3: { main: '22dbab2cce0750d8', lod1: 'dec7f1b769526646', olives: 'dd2bd0dbbe3485ab', houses: '2ce26304256d6154', triangles: 166616, trees: 444 },
  wadi_halam_4: { main: '29c5e87334f8c836', lod1: '36696f64a160efe0', olives: '81f6b106919f4b6c', houses: 'b3af417b79498411', triangles: 170056, trees: 454 },
  wadi_halam_5: { main: 'a0499e81de896dbd', lod1: '69874ef68f852422', olives: '9427240ef6ec3845', houses: '00ac678af9ad7159', triangles: 165060, trees: 448 },
  wadi_halam_basin: { main: 'f4eeb08860ad23f9', lod1: '49a4faa517dd48a3', olives: '21d41d4ae9f14ad6', houses: '6b0cc4242c0bd292', triangles: 161636, trees: 436 },
};

describe('the maps on the Wadi Halam kit draw what they drew before the hills (GH-3308)', () => {
  it('covers every map on that kit', () => {
    const on = Object.entries(maps as Record<string, MapJson>).filter(([, m]) => m.backdrop?.kit === 'wadi_halam_kit').map(([id]) => id);
    expect(on.sort()).toEqual(Object.keys(PINNED).sort());
    expect(on).toHaveLength(9);
  });
  for (const id of Object.keys(PINNED)) {
    it(`${id}: every vertex, tree and house`, () => {
      expect(placedDigest(id)).toEqual(PINNED[id]);
    });
  }
  it("the kit's two files are the bytes they were", () => {
    expect([sha(readFileSync(repoPath(KIT))), sha(readFileSync(repoPath(SHIPPED)))]).toEqual(['fa6f668d9a4e58bc', 'f87560b5face910a']);
  });
});
