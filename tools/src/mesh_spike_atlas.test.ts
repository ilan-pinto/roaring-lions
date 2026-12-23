// GH-2955 (the lead's ruling of 22 Dec 2026): at_team's Spike, its sight and its tripod are BUILT IN CODE
// (`tools/units/at_team_gear.py`) and coloured from the bake the old Meshy Spike shipped with
// (`art/parts/at_team/spike.jpg`, cut by `at_team_part.py` from 970bc8826's atlas). The team's one atlas is 2048 x 2048:
// the saved man's bake squeezed into the top 2048 x 1536, the Spike's 512 x 512 bake at the bottom left, and two flat
// texel blocks for the glasses and the strap.
//
// History: GH-1847 pinned the RECOVERED Meshy Spike's third of a 3072 x 1024 atlas (mean sRGB 58.3, 50.2, 27.1), after a
// rebuild shipped that part ALL ZERO and the Spike drew black in the garage. The same failure is what the first test
// here holds against: the block is the Spike's olive, and it varies like a bake.
//
// Falsified, run: with SPIKE_MEAN at 0, 0, 0 (the black the first GH-1847 rebuild shipped) the row is red, "channel 0
// mean 58.2"; with the block read 512 px to the right (x 512..1024, the strip beside the bake) it is red, "channel 0 mean
// 68.9"; against the frozen rigid file (`fixtures/at_team_rigid_970bc8826.glb`) the size reads 3072 x 1024 and the
// code-built Spike's bones own 0 triangles, both rows red.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../art/meshes/at_team.glb');
/** The Spike's block of the atlas, pixels from the image's top left: x0, y0, x1, y1. */
const SPIKE_BLOCK = [0, 1536, 512, 2048] as const;
/** Its mean sRGB (of 255): the pin GH-1847 took off the shipped Meshy Spike's bake (65526e65d), which this block is. */
const SPIKE_MEAN = [58.3, 50.2, 27.1] as const;
const MEAN_TOL = 2;
/** The Spike, its sight and its tripod, triangles: the ruling's ceiling, and what the build reads. */
const SPIKE_TRIS_MAX = 2000;
const SPIKE_TRIS = 1582;
const SPIKE_BONES = /^at_fire_(spike|leg_[abc]|grip_[rl])$/;
/** The glasses and the strap, triangles (the lead's approved glasses, 26 Nov 2026: 68 and 24). */
const GLASSES_TRIS = { at_spot_binos: 68, at_spot_strap: 24 } as const;

function stats(img: { width: number; data: Uint8Array }, [x0, y0, x1, y1]: readonly [number, number, number, number]): { mean: number[]; sd: number[] } {
  const sum = [0, 0, 0], sq = [0, 0, 0];
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      for (let c = 0; c < 3; c++) { sum[c] += img.data[i + c]; sq[c] += img.data[i + c] ** 2; }
      n++;
    }
  }
  const mean = sum.map((s) => s / n);
  return { mean, sd: sq.map((s, c) => Math.sqrt(s / n - mean[c] ** 2)) };
}

describe("at_team's atlas carries the Spike's own bake (GH-2955)", () => {
  it('one 2048 x 2048 JPEG; its Spike block is the Spike olive, not black, and it varies like a bake', async () => {
    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(FILE);
    const textures = doc.getRoot().listTextures();
    expect(textures.length).toBe(1);
    expect(textures[0].getMimeType()).toBe('image/jpeg');
    const img = jpeg.decode(textures[0].getImage()!, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
    expect([img.width, img.height]).toEqual([2048, 2048]);
    const s = stats(img, SPIKE_BLOCK);
    for (let c = 0; c < 3; c++) expect(Math.abs(s.mean[c] - SPIKE_MEAN[c]), `channel ${c} mean ${s.mean[c].toFixed(1)}`).toBeLessThanOrEqual(MEAN_TOL);
    // a flat fill (black, or any one colour) has no spread; the bake does
    for (let c = 0; c < 3; c++) expect(s.sd[c], `channel ${c} spread ${s.sd[c].toFixed(1)}`).toBeGreaterThan(5);
    // ...and the men's bake above it is not black either
    const body = stats(img, [0, 0, 2048, 1536]);
    for (let c = 0; c < 3; c++) expect(body.sd[c], `body channel ${c} spread`).toBeGreaterThan(5);
    expect(Math.max(...body.mean)).toBeGreaterThan(20);
  });

  it(`the Spike, its sight and its tripod are ${SPIKE_TRIS} triangles (at most ${SPIKE_TRIS_MAX}); the glasses 68 and the strap 24`, async () => {
    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(FILE);
    const root = doc.getRoot();
    const skin = root.listSkins()[0];
    const joints = skin.listJoints().map((j) => j.getName());
    const by: Record<string, number> = {};
    for (const mesh of root.listMeshes()) {
      for (const prim of mesh.listPrimitives()) {
        const J = prim.getAttribute('JOINTS_0')!.getArray()!;
        const I = prim.getIndices()!.getArray()!;
        for (let t = 0; t < I.length; t += 3) {
          const j = joints[J[I[t] * 4]];
          by[j] = (by[j] ?? 0) + 1;
        }
      }
    }
    const spike = Object.entries(by).filter(([j]) => SPIKE_BONES.test(j)).reduce((a, [, n]) => a + n, 0);
    expect(spike).toBeLessThanOrEqual(SPIKE_TRIS_MAX);
    expect(spike).toBe(SPIKE_TRIS);
    for (const [j, n] of Object.entries(GLASSES_TRIS)) expect(by[j], j).toBe(n);
  });

  // What the launcher's FACES draw, not what the atlas holds (round 5, G). Through round 4 the block was right and the
  // launcher black: the gear's uv went out as TEXCOORD_1 and its TEXCOORD_0 was one corner of the atlas.
  it('one uv set a primitive; every corner of the Spike, its sight and its tripod samples the Spike block (the grips, the glasses and the strap their own blocks), and what they draw is its olive', async () => {
    const r = await drawn(process.env.RL_AT_TEAM_GLB ?? FILE);
    expect(r.sets).toEqual([]);
    expect(r.corners).toBeGreaterThan(3 * 1300);
    expect(r.outside, `${r.outside} of ${r.corners} corners outside the Spike block`).toBe(0);
    // linear luminance, by area: the old Meshy launcher's is 0.074 (L* 32.8) on the frozen rigid file
    expect(r.luma, `launcher luminance ${r.luma.toFixed(4)}`).toBeGreaterThan(LAUNCHER_LUMA[0]);
    expect(r.luma, `launcher luminance ${r.luma.toFixed(4)}`).toBeLessThan(LAUNCHER_LUMA[1]);
    expect(r.glassesOutside).toBe(0);
  });

  // The flat swatches (round 5 review): read off the bake they came to Y 0.006-0.009, darker than any real dielectric
  // (charcoal 0.02, rubber 0.023: rts-art-direction, references/materials-and-lighting.md section 2).
  it('the glasses, their strap and the CLU grips draw no darker than Y 0.02, and no lighter than 0.05', async () => {
    const r = await drawn(process.env.RL_AT_TEAM_GLB ?? FILE);
    for (const j of ['at_spot_binos', 'at_spot_strap', 'at_fire_grip_r', 'at_fire_grip_l']) {
      expect(r.by[j], `${j} luminance`).toBeGreaterThanOrEqual(0.02);
      expect(r.by[j], `${j} luminance`).toBeLessThan(0.05);
    }
  });
});

/** What the launcher draws, linear luminance by area: about the old launcher's 0.074, and under the top of the band the
 *  rts-art-direction skill gives olive drab paint (0.11 +- 0.03; `references/materials-and-lighting.md` section 2). */
const LAUNCHER_LUMA = [0.06, 0.14] as const;
/** The glasses' and the strap's texel blocks stand right of the Spike block, in the strip. */
const STRIP_BLOCKS = [512, 1536, 2048, 2048] as const;

async function drawn(file: string): Promise<{ sets: string[]; corners: number; outside: number; luma: number; glassesOutside: number; by: Record<string, number> }> {
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file);
  const root = doc.getRoot();
  const joints = root.listSkins()[0].listJoints().map((j) => j.getName());
  const img = jpeg.decode(root.listTextures()[0].getImage()!, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
  const lin = (c: number): number => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  const sets: string[] = [];
  let corners = 0, outside = 0, glassesOutside = 0, sum = 0, area = 0;
  const acc: Record<string, [number, number]> = {};
  const within = (u: number, v: number, [x0, y0, x1, y1]: readonly [number, number, number, number]): boolean =>
    u * img.width >= x0 && u * img.width <= x1 && v * img.height >= y0 && v * img.height <= y1;
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      sets.push(...prim.listSemantics().filter((x) => x.startsWith('TEXCOORD_') && x !== 'TEXCOORD_0'));
      const J = prim.getAttribute('JOINTS_0')!.getArray()!;
      const P = prim.getAttribute('POSITION')!.getArray()!;
      const UV = prim.getAttribute('TEXCOORD_0')!.getArray()!;
      const I = prim.getIndices()!.getArray()!;
      for (let t = 0; t < I.length; t += 3) {
        const j = joints[J[I[t] * 4]];
        const tri = [I[t], I[t + 1], I[t + 2]];
        const swatch = j in GLASSES_TRIS || /^at_fire_grip_[rl]$/.test(j);
        if (!swatch && !SPIKE_BONES.test(j)) continue;
        if (swatch) { for (const i of tri) if (!within(UV[i * 2], UV[i * 2 + 1], STRIP_BLOCKS)) glassesOutside++; }
        else for (const i of tri) { corners++; if (!within(UV[i * 2], UV[i * 2 + 1], SPIKE_BLOCK)) outside++; }
        const p = tri.map((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
        const e1 = p[1].map((x, k) => x - p[0][k]), e2 = p[2].map((x, k) => x - p[0][k]);
        const a = 0.5 * Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]);
        // four samples a face: its centroid and three points toward its corners
        for (const w of [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]]) {
          const u = w.reduce((s, x, k) => s + x * UV[tri[k] * 2], 0), v = w.reduce((s, x, k) => s + x * UV[tri[k] * 2 + 1], 0);
          const x = Math.min(img.width - 1, Math.max(0, Math.floor(u * img.width))), y = Math.min(img.height - 1, Math.max(0, Math.floor(v * img.height)));
          const o = (y * img.width + x) * 4;
          const yl = (a / 4) * (0.2126 * lin(img.data[o]) + 0.7152 * lin(img.data[o + 1]) + 0.0722 * lin(img.data[o + 2]));
          (acc[j] ??= [0, 0])[0] += yl;
          if (!swatch) sum += yl;
        }
        acc[j][1] += a;
        if (!swatch) area += a;
      }
    }
  }
  return { sets, corners, outside, luma: area ? sum / area : 0, glassesOutside, by: Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, v[1] ? v[0] / v[1] : 0])) };
}
