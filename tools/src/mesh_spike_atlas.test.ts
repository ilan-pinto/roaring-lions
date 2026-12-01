// GH-1847: at_team's Spike keeps its bake. The Meshy remesh is lost, so the importer recovers the Spike from the shipped
// GLB (`import_meshy_kdf_team._recovered_spike`), its colour the right half of the 2048 x 1024 figure+Spike atlas that
// 65526e65d shipped; since 29 Nov (the spotter's carbine) the atlas is 3072 x 1024, the figure, the Spike and the
// carbine a third each, and the Spike's colour is the MIDDLE third. The
// first rebuild shipped that half ALL ZERO (a copy of a generated Blender image regenerates it, black) and nothing read
// the texture: the Spike drew black in the garage. Pinned on the colour the shipped half had before the rebuild
// (65526e65d: mean sRGB 58.3, 50.2, 27.1 of 255; the rebuild reads 58.4, 50.2, 27.2, one JPEG generation later).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../art/meshes/at_team.glb');
const SPIKE_MEAN = [58.3, 50.2, 27.1] as const;
const MEAN_TOL = 2;

describe("at_team's atlas carries the Spike's own bake (GH-1847)", () => {
  it('the middle third is the Spike olive, not black, and it varies like a bake', async () => {
    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(FILE);
    const textures = doc.getRoot().listTextures();
    expect(textures.length).toBe(1);
    const img = jpeg.decode(textures[0].getImage()!, { useTArray: true, formatAsRGBA: true });
    expect([img.width, img.height]).toEqual([3072, 1024]);
    const sum = [0, 0, 0];
    const sq = [0, 0, 0];
    let n = 0;
    for (let y = 0; y < img.height; y++) {
      for (let x = img.width / 3; x < (2 * img.width) / 3; x++) {
        const i = (y * img.width + x) * 4;
        for (let c = 0; c < 3; c++) {
          sum[c] += img.data[i + c];
          sq[c] += img.data[i + c] ** 2;
        }
        n++;
      }
    }
    const mean = sum.map((s) => s / n);
    const sd = sq.map((s, c) => Math.sqrt(s / n - mean[c] ** 2));
    for (let c = 0; c < 3; c++) expect(Math.abs(mean[c] - SPIKE_MEAN[c]), `channel ${c} mean ${mean[c].toFixed(1)}`).toBeLessThanOrEqual(MEAN_TOL);
    // a flat fill (black, or any one colour) has no spread; the bake does
    for (let c = 0; c < 3; c++) expect(sd[c], `channel ${c} spread`).toBeGreaterThan(5);
  });

  it('the last third is the carbine\'s own bake (the Rifle Squad atlas it was cut from), not the part file\'s black', async () => {
    // GH-1847, the spotter's carbine: `art/parts/kdf_carbine/kdf_carbine.glb` ships a flat black JPEG (its export wrote
    // a generated image), so the importer takes the bake from the right half of inf_squad.glb@13f667ff, the atlas the part
    // was cut from: mean sRGB 43.5, 43.2, 32.0, spread 29.9 / 27.4 / 18.8. mutation: `_carbine_part` keeps the part's own
    // image -> this third reads 0.0 everywhere, red.
    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(FILE);
    const img = jpeg.decode(doc.getRoot().listTextures()[0].getImage()!, { useTArray: true, formatAsRGBA: true });
    const sum = [0, 0, 0], sq = [0, 0, 0];
    let n = 0;
    for (let y = 0; y < img.height; y++) {
      for (let x = (2 * img.width) / 3; x < img.width; x++) {
        const i = (y * img.width + x) * 4;
        for (let c = 0; c < 3; c++) { sum[c] += img.data[i + c]; sq[c] += img.data[i + c] ** 2; }
        n++;
      }
    }
    const mean = sum.map((s) => s / n);
    const sd = sq.map((s, c) => Math.sqrt(s / n - mean[c] ** 2));
    const want = [43.5, 43.2, 32.0];
    for (let c = 0; c < 3; c++) expect(Math.abs(mean[c] - want[c]), `channel ${c} mean ${mean[c].toFixed(1)}`).toBeLessThanOrEqual(MEAN_TOL);
    for (let c = 0; c < 3; c++) expect(sd[c], `channel ${c} spread`).toBeGreaterThan(5);
  });

  it('the Spike keeps its smooth normals (the recovery carries them; Blender re-smoothing split vertices faceted it)', async () => {
    // The review of the first rebuild: 268 of 821 weapon normals off by more than 8 degrees, the launch unit drawn as
    // flat panels with hard facets. Read as the mean |vertex normal . face normal| over the Spike's corners (the
    // 350-tri loose component of `weapon`; the two kit boxes are flat by design and left out): 0.900 shipped
    // (65526e65d) and in this build, 0.995 faceted. A flat-shaded mesh reads 1.
    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(FILE);
    const prim = doc.getRoot().listMeshes().find((m) => m.getName() === 'weapon')!.listPrimitives()[0];
    const P = prim.getAttribute('POSITION')!.getArray()!;
    const N = prim.getAttribute('NORMAL')!.getArray()!;
    const I = prim.getIndices()!.getArray()!;
    // loose components, welded by position
    const key = (v: number): string => `${P[v * 3].toFixed(5)},${P[v * 3 + 1].toFixed(5)},${P[v * 3 + 2].toFixed(5)}`;
    const weld = new Map<string, number>();
    const rep = Array.from({ length: P.length / 3 }, (_, v) => weld.get(key(v)) ?? (weld.set(key(v), v), v));
    const root = rep.map((_, i) => i);
    const find = (x: number): number => (root[x] === x ? x : (root[x] = find(root[x])));
    for (let t = 0; t < I.length; t += 3) for (let k = 1; k < 3; k++) root[find(rep[I[t + k]])] = find(rep[I[t]]);
    const tris = new Map<number, number[]>();
    for (let t = 0; t < I.length; t += 3) {
      const c = find(rep[I[t]]);
      tris.set(c, [...(tris.get(c) ?? []), t]);
    }
    const spike = [...tris.values()].filter((ts) => ts.length === 350);
    expect(spike.length, 'one 350-tri Spike').toBe(1);
    let sum = 0;
    let n = 0;
    for (const t of spike[0]) {
      const [a, b, c] = [I[t], I[t + 1], I[t + 2]];
      const u = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]);
      const w = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
      const f = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const fl = Math.hypot(f[0], f[1], f[2]);
      if (fl < 1e-12) continue;
      for (const v of [a, b, c]) {
        sum += Math.abs((N[v * 3] * f[0] + N[v * 3 + 1] * f[1] + N[v * 3 + 2] * f[2]) / fl);
        n++;
      }
    }
    expect(sum / n, 'vertex/face normal agreement').toBeLessThan(0.95);
    expect(sum / n, 'vertex/face normal agreement').toBeGreaterThan(0.85);
  });
});
