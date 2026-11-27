/**
 * at_spot's binoculars graft (GH-1706): the approved geometry from literals, the "nothing else moved" proof seeing
 * each kind of change, and the shipped files carrying the glasses and strap on the chest. Each check was seen red
 * under the one-line mutation named beside it (the commit message lists them).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { binoculars, proveUntouched } from './binoculars-graft';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const read = (rel: string) => io.readBinary(new Uint8Array(readFileSync(path.join(REPO, rel))));

function extent(pos: ArrayLike<number>): { lo: number[]; hi: number[]; size: number[] } {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pos[i + k]); hi[k] = Math.max(hi[k], pos[i + k]); }
  return { lo, hi, size: hi.map((h, k) => h - lo[k]) };
}

describe('the approved glasses (lead, 26 Nov 2026)', () => {
  // Literal oracle, hung plumb: 8-sided barrels of radius 0.034 with a vertex at pi/8, so 2 * 0.034 * cos(pi/8) =
  // 0.06282 flats to vertex; two of them 0.11 apart; 0.16 long; the axis at x 0.039 (back face 5 mm off x 0).
  const g = binoculars(0.039, 0, 1.3, 0);
  const e = extent(g.pos);
  it('is 68 triangles, three vertices each', () => {
    // mutation: BINO_SIDES 8 -> 10 gives 84
    expect(g.tris).toBe(68);
    expect(g.pos.length).toBe(68 * 9);
    expect(g.strapFrom).toBe(204);
  });
  it('is 0.06 deep, 0.17 across and 0.16 tall, hanging from 1.38 to 1.22, 5 mm off the chest', () => {
    // mutation: BINO_SPACING 0.11 -> 0.12 makes it 0.183 across
    const [deep, tall, across] = e.size; // glTF: x deep, y up, z across
    expect(deep).toBeCloseTo(0.0628, 3);
    expect(across).toBeCloseTo(0.1728, 3);
    expect(tall).toBeCloseTo(0.16, 6);
    expect(e.lo[1]).toBeCloseTo(1.22, 6);
    expect(e.hi[1]).toBeCloseTo(1.38, 6);
    expect(e.lo[0]).toBeCloseTo(0.039 - 0.034 * Math.cos(Math.PI / 8), 4);
  });
  it('has unit normals pointing out of each part', () => {
    // mutation: `if (out < 0)` -> `if (out >= 0)` in `flatten` turns every flat normal inward. (Dropping the flip
    // entirely is an equivalent mutant: the kit's own winding is already outward, so it changes no byte.)
    for (let i = 0; i < g.nrm.length; i += 3) expect(Math.hypot(g.nrm[i], g.nrm[i + 1], g.nrm[i + 2])).toBeCloseTo(1, 5);
    let inward = 0;
    for (let v = 0; v < g.pos.length / 3; v++) {
      const o = v * 3;
      if (Math.abs(g.nrm[o + 1]) > 0.5) continue; // caps
      if (g.pos[o + 1] > 1.3 + 0.08 - 0.04 - 1e-9 && Math.abs(g.pos[o + 2]) <= 0.0251) continue; // the bridge (0.05 across)
      const axisZ = g.pos[o + 2] < 0 ? -0.055 : 0.055;
      if (g.nrm[o] * (g.pos[o] - 0.039) + g.nrm[o + 2] * (g.pos[o + 2] - axisZ) < 0) inward++;
    }
    expect(inward).toBe(0);
    // the flat faces: each barrel's bottom cap lit straight down, its top cap straight up
    let caps = 0;
    for (let v = 0; v < g.pos.length / 3; v++) {
      const y = g.pos[v * 3 + 1], ny = g.nrm[v * 3 + 1];
      if (Math.abs(y - 1.22) < 1e-6 && Math.abs(ny) > 0.5) { expect(ny).toBeCloseTo(-1, 6); caps++; }
      if (Math.abs(y - 1.38) < 1e-6 && Math.abs(ny) > 0.5) { expect(ny).toBeCloseTo(1, 6); caps++; }
    }
    // two barrels x two caps x six triangles (an octagon), plus the bridge's top face (two triangles) at 1.38
    expect(caps).toBe((2 * 2 * 6 + 2) * 3);
  });
  it('shades the barrel sides smooth: each side vertex lit straight out from its axis', () => {
    // mutation: `const smooth = part.axis && f.length === 4 ? part.axis : null` -> `null` (flat facets) reads 0 of 32
    let smoothSide = 0;
    for (let t = 0; t < g.tris; t++) {
      const o = t * 9;
      const ys = [g.nrm[o + 1], g.nrm[o + 4], g.nrm[o + 7]];
      if (ys.some((y) => Math.abs(y) > 1e-6)) continue; // a cap or a bridge top/bottom
      const differ = [3, 6].some((k) => Math.abs(g.nrm[o] - g.nrm[o + k]) > 1e-4 || Math.abs(g.nrm[o + 2] - g.nrm[o + k + 2]) > 1e-4);
      if (differ) smoothSide++;
    }
    expect(smoothSide).toBe(2 * 8 * 2); // two barrels, eight quads, two triangles each
  });
  it('leans 25 degrees with the top toward the chest, the lugs just under the eyepieces', () => {
    // mutation: BINO_TILT_DEG 25 -> 0 puts the lugs at x 0.039 (a plumb pair)
    const t = binoculars(0.039, 0, 1.3);
    const s25 = Math.sin((25 * Math.PI) / 180), c25 = Math.cos((25 * Math.PI) / 180);
    for (const [k, side] of [[0, -1], [1, 1]] as const) {
      expect(t.lugs[k][0]).toBeCloseTo(0.039 - 0.068 * s25, 6);
      expect(t.lugs[k][1]).toBeCloseTo(side * 0.089, 6);
      expect(t.lugs[k][2]).toBeCloseTo(1.3 + 0.068 * c25, 6);
    }
  });
  it('carries a 0.02 x 0.004 band from each lug to its collar point, 24 triangles', () => {
    // mutation: STRAP_WIDTH 0.02 -> 0.03 makes the band 0.03 across
    const collars: [[number, number, number], [number, number, number]] = [[-0.1, -0.07, 1.45], [-0.1, 0.07, 1.45]];
    const t = binoculars(0.039, 0, 1.3, 25, collars);
    expect(t.tris).toBe(92);
    expect(t.strapFrom).toBe(204);
    const strap = t.pos.slice(204 * 3);
    // One band = triangles 0..11 of the strap; its 36 vertices span the lug-to-collar segment and the band's section.
    const b0 = extent(strap.slice(0, 36 * 3));
    expect(b0.hi[1]).toBeGreaterThan(1.45 - 1e-6); // reaches the collar height (glTF y)
    expect(b0.hi[1]).toBeLessThan(1.45 + 0.011); // ... by no more than half a band width
    // the band's section at the collar end: 0.02 across the figure (glTF z)
    const top = [] as number[];
    for (let i = 0; i < 36; i++) if (strap[i * 3 + 1] > 1.44) top.push(strap[i * 3 + 2]);
    expect(Math.max(...top) - Math.min(...top)).toBeCloseTo(0.02, 2);
  });
});

describe('proveUntouched', () => {
  it('reads nothing moved between a file and itself, and names each kind of change', async () => {
    // mutation: `same` -> `return true` reads [] for the moved vertex and key; dropping the added-node, reparent,
    // type and material lines each leaves its own case unreported
    const a = await read('art/meshes/at_team.glb');
    expect(proveUntouched(a, await read('art/meshes/at_team.glb'))).toEqual([]);

    const b = await read('art/meshes/at_team.glb');
    const node = (d: typeof b, n: string) => d.getRoot().listNodes().find((x) => x.getName() === n)!;
    const boot = node(b, 'boot').getMesh()!.listPrimitives()[0];
    const p = boot.getAttribute('POSITION')!;
    const arr = new Float32Array(p.getArray() as Float32Array);
    arr[0] += 0.001;
    p.setArray(arr);
    const key = b.getRoot().listAnimations()[0].listChannels()[0].getSampler()!.getOutput()!;
    const k = new Float32Array(key.getArray() as Float32Array);
    k[0] += 0.001;
    key.setArray(k);
    const bad = proveUntouched(a, b);
    expect(bad).toContain('boot POSITION changed');
    expect(bad.some((s) => /keys changed/.test(s))).toBe(true);

    const c = await read('art/meshes/at_team.glb');
    c.getRoot().listScenes()[0].addChild(c.createNode('stray'));
    const face = node(c, 'face');
    node(c, 'weapon').addChild(face); // reparent
    const fj = face.getMesh()!.listPrimitives()[0].getAttribute('JOINTS_0')!;
    fj.setArray(Uint16Array.from(fj.getArray() as Uint8Array)); // same values, another component type
    c.getRoot().listMaterials()[0].setRoughnessFactor(0.123);
    const bad2 = proveUntouched(a, c);
    expect(bad2).toContain('node stray added');
    expect(bad2).toContain('node face reparented');
    expect(bad2).toContain('face JOINTS_0 type changed');
    expect(bad2.some((s) => / material changed$/.test(s))).toBe(true);

    // The three checks the steward found without a negative case (PR 1848): an inverse bind, the texture's bytes and
    // the scene extras, each changed alone and named by its own line.
    // mutation: deleting the inverse-bind line, the texture-bytes line or the scene-extras line each leaves its case unreported
    const d = await read('art/meshes/at_team.glb');
    const ibm = d.getRoot().listSkins()[0].getInverseBindMatrices()!;
    const m = new Float32Array(ibm.getArray() as Float32Array);
    m[12] += 0.001;
    ibm.setArray(m);
    expect(proveUntouched(a, d)).toEqual(['skin 0 inverse binds changed']);
    const e = await read('art/meshes/at_team.glb');
    const tex = e.getRoot().listTextures()[0];
    const img = new Uint8Array(tex.getImage()!);
    img[img.length - 3] ^= 1;
    tex.setImage(img);
    expect(proveUntouched(a, e)).toContain('texture 0 bytes changed');
    const f = await read('art/meshes/at_team.glb');
    const scene = f.getRoot().listScenes()[0];
    const extras = JSON.parse(JSON.stringify(scene.getExtras())) as { rl_gait: Record<string, unknown> };
    extras.rl_gait = { ...extras.rl_gait, stray: 1 };
    scene.setExtras(extras);
    expect(proveUntouched(a, f)).toEqual(['scene extras changed']);
  });
});

describe('the shipped at_team files', () => {
  it('art/meshes: no metal; the glasses (68 tris) and the strap (24) rigid on at_spot_spine (weight 1, no other influence)', async () => {
    // GH-1847: the shipped file is the importer's again (import_meshy_kdf_team.py builds the same glasses,
    // `_chest_binoculars`), which joins them into `uniform` in its own order and shares vertices the graft did not
    // (88 + 48 against 204 + 72). So each piece is found by what makes it one: every vertex on one pinned texel, on the
    // spotter's spine, on his centre line (glTF z -0.34; the two deltoid blobs are the other pinned groups there, at
    // either shoulder). The extents below were the graft's on 26 Nov and the importer's build reads the same.
    // mutation: `joints[i * 4] = spine` -> `spine + 2` in `graft`, run to the tree: red here (restored)
    const doc = await read('art/meshes/at_team.glb');
    const nodes = doc.getRoot().listNodes();
    expect(nodes.some((n) => n.getName() === 'metal')).toBe(false);
    const uniform = nodes.find((n) => n.getName() === 'uniform')!;
    const spine = uniform.getSkin()!.listJoints().findIndex((j) => j.getName() === 'at_spot_spine');
    const prim = uniform.getMesh()!.listPrimitives()[0];
    const pos = prim.getAttribute('POSITION')!.getArray()!;
    const jt = prim.getAttribute('JOINTS_0')!.getArray()!;
    const wt = prim.getAttribute('WEIGHTS_0')!.getArray()!;
    const uv = prim.getAttribute('TEXCOORD_0')!.getArray()!;
    const idx = prim.getIndices()!.getArray()!;
    const n = pos.length / 3;
    const groups = new Map<string, number[]>();
    for (let v = 0; v < n; v++) {
      if (jt[v * 4] !== spine) continue;
      const key = `${uv[v * 2]},${uv[v * 2 + 1]}`;
      groups.set(key, [...(groups.get(key) ?? []), v]);
    }
    const centred = [...groups.values()]
      .filter((vs) => vs.length >= 24)
      .filter((vs) => {
        const e = extent(new Float32Array(vs.flatMap((v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]])));
        return Math.abs((e.lo[2] + e.hi[2]) / 2 + 0.34) < 0.01;
      });
    expect(centred.length, 'two pinned pieces on the centre line').toBe(2);
    const lowY = (vs: number[]): number => Math.min(...vs.map((v) => pos[v * 3 + 1]));
    const [glasses, strap] = centred.sort((a, b) => lowY(a) - lowY(b));
    const tris = (vs: number[]): number => {
      const s = new Set(vs);
      let k = 0;
      for (let i = 0; i < idx.length; i += 3) if (s.has(idx[i]) && s.has(idx[i + 1]) && s.has(idx[i + 2])) k++;
      return k;
    };
    expect(tris(glasses), 'glasses').toBe(68);
    expect(tris(strap), 'strap').toBe(24);
    const tail = [...glasses, ...strap];
    expect(tail.every((v) => jt[v * 4] === spine && wt[v * 4] === 1 && wt[v * 4 + 1] === 0 && wt[v * 4 + 2] === 0 && wt[v * 4 + 3] === 0)).toBe(true);
    const box = (vs: number[]) => extent(new Float32Array(vs.flatMap((v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]])));
    const g = box(glasses);
    // Depth and height as built on 26 Nov 2026 (the graft's log): the pair leans 25 degrees and rests 5 mm off the
    // pouch row; it spans x -0.186..-0.0615, height 1.2106..1.3822, centred on the figure (glTF z -0.34).
    expect(g.lo[0]).toBeCloseTo(-0.186, 3);
    expect(g.hi[0]).toBeCloseTo(-0.0615, 3);
    expect(g.lo[1]).toBeCloseTo(1.2106, 3);
    expect(g.hi[1]).toBeCloseTo(1.3822, 3);
    expect((g.lo[2] + g.hi[2]) / 2).toBeCloseTo(-0.34, 3);
    const s = box(strap);
    expect(s.hi[1]).toBeCloseTo(1.4523, 3); // the collar
    expect(s.lo[0]).toBeCloseTo(-0.2992, 3);
    const same = (vs: number[]) => vs.every((v) => uv[v * 2] === uv[vs[0] * 2] && uv[v * 2 + 1] === uv[vs[0] * 2 + 1]);
    expect(same(glasses) && same(strap)).toBe(true);
    expect(uv[glasses[0] * 2] === uv[strap[0] * 2] && uv[glasses[0] * 2 + 1] === uv[strap[0] * 2 + 1]).toBe(false);
    expect(uv[glasses[0] * 2]).toBeLessThan(0.5); // the figure's half of the figure+Spike atlas
    // the strap texel at least ATLAS_MARGIN_PX (32 of 2048 across, 32 of 1024 down) inside the figure's half
    expect(uv[strap[0] * 2]).toBeGreaterThanOrEqual(32 / 2048);
    expect(uv[strap[0] * 2]).toBeLessThanOrEqual(0.5 - 32 / 2048);
    expect(uv[strap[0] * 2 + 1]).toBeGreaterThanOrEqual(32 / 1024);
    expect(uv[strap[0] * 2 + 1]).toBeLessThanOrEqual(1 - 32 / 1024);
    // These extents are a RATCHET of this build, not a fit check: a reseat re-derives them from the graft's log.
  });
  it('assets/meshes (encoded): no metal node either', async () => {
    const enc = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
    const doc = await enc.readBinary(new Uint8Array(readFileSync(path.join(REPO, 'assets/meshes/at_team.glb'))));
    expect(doc.getRoot().listNodes().some((n) => n.getName() === 'metal')).toBe(false);
    expect(doc.getRoot().listMeshes().map((m) => m.getName()).sort()).toEqual(['boot', 'face', 'uniform', 'weapon']);
  });
});
