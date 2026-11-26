/**
 * at_spot's binoculars graft (GH-1706): the approved geometry from literals, the "nothing else moved" proof seeing a
 * change, and the shipped files carrying the glasses on the chest. Each check was seen red under the one-line mutation
 * named beside it (the commit message lists them).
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
  // Literal oracle: 8-sided barrels of radius 0.034 with a vertex at pi/8, so 2 * 0.034 * cos(pi/8) = 0.06282 across a
  // barrel's flats-to-vertex; two of them 0.11 apart; 0.16 long; 0.005 off a chest front at x 0.
  const g = binoculars(0, 0, 1.3);
  const e = extent(g.pos);
  it('is 68 triangles, flat-shaded, three vertices each', () => {
    // mutation: BINO_SIDES 8 -> 10 gives 84
    expect(g.tris).toBe(68);
    expect(g.pos.length).toBe(68 * 9);
  });
  it('is 0.06 deep, 0.17 across and 0.16 tall, hanging from 1.38 to 1.22, 5 mm off the chest', () => {
    // mutation: BINO_SPACING 0.11 -> 0.12 makes it 0.183 across; BINO_GAP 0.005 -> 0 moves the back to 0
    const [deep, tall, across] = e.size; // glTF: x deep, y up, z across
    expect(deep).toBeCloseTo(0.0628, 3);
    expect(across).toBeCloseTo(0.1728, 3);
    expect(tall).toBeCloseTo(0.16, 6);
    expect(e.lo[1]).toBeCloseTo(1.22, 6);
    expect(e.hi[1]).toBeCloseTo(1.38, 6);
    expect(e.lo[0]).toBeCloseTo(0.005 + 0.034 - 0.034 * Math.cos(Math.PI / 8), 4);
  });
  it('has unit normals pointing out of each part', () => {
    // mutation: `if (out < 0)` -> `if (out >= 0)` in `flatten` turns every normal inward. (Dropping the flip entirely is
    // an equivalent mutant: the kit's own winding is already outward, so it changes no byte.)
    for (let i = 0; i < g.nrm.length; i += 3) expect(Math.hypot(g.nrm[i], g.nrm[i + 1], g.nrm[i + 2])).toBeCloseTo(1, 5);
    // a barrel's side faces point away from its own axis (the two axes are at z = -0.055 and +0.055, x = 0.039)
    let inward = 0;
    for (let t = 0; t < g.tris; t++) {
      const o = t * 9;
      const c = [0, 1, 2].map((k) => (g.pos[o + k] + g.pos[o + 3 + k] + g.pos[o + 6 + k]) / 3);
      if (Math.abs(g.nrm[o + 1]) > 0.5) continue; // caps
      if (c[1] > 1.3 + 0.08 - 0.04 - 1e-9 && Math.abs(c[2]) < 0.03) continue; // the bridge
      const axisZ = c[2] < 0 ? -0.055 : 0.055;
      if (g.nrm[o] * (c[0] - 0.039) + g.nrm[o + 2] * (c[2] - axisZ) < 0) inward++;
    }
    expect(inward).toBe(0);
  });
});

describe('proveUntouched', () => {
  it('reads nothing moved between a file and itself, and names a moved vertex and a moved key', async () => {
    // mutation: `same` -> `return true` reads [] for the mutated copy
    const a = await read('art/meshes/at_team.glb');
    expect(proveUntouched(a, await read('art/meshes/at_team.glb'))).toEqual([]);
    const b = await read('art/meshes/at_team.glb');
    const boot = b.getRoot().listNodes().find((n) => n.getName() === 'boot')!.getMesh()!.listPrimitives()[0];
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
  });
});

describe('the shipped at_team files', () => {
  it('art/meshes: no metal node; 204 vertices rigid on at_spot_spine, on the chest below the eye, on one helmet uv', async () => {
    // mutation: `joints[i * 4] = spine` -> `spine + 2` in `graft`, run on the pre-graft file: red here (scratch build, restored)
    const doc = await read('art/meshes/at_team.glb');
    const nodes = doc.getRoot().listNodes();
    expect(nodes.some((n) => n.getName() === 'metal')).toBe(false);
    const uniform = nodes.find((n) => n.getName() === 'uniform')!;
    const spine = uniform.getSkin()!.listJoints().findIndex((j) => j.getName() === 'at_spot_spine');
    const prim = uniform.getMesh()!.listPrimitives()[0];
    const pos = prim.getAttribute('POSITION')!.getArray()!;
    const jt = prim.getAttribute('JOINTS_0')!.getArray()!;
    const uv = prim.getAttribute('TEXCOORD_0')!.getArray()!;
    // The glasses are the appended tail: the last 204 vertices.
    const n = pos.length / 3;
    const tail = Array.from({ length: 204 }, (_, i) => n - 204 + i);
    expect(tail.every((v) => jt[v * 4] === spine)).toBe(true);
    const tp = new Float32Array(tail.flatMap((v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]));
    const e = extent(tp);
    // The eye is 1.596 (the old box's centre height); the barrels' centre 0.30 below it; the figure at y 0.34 (glTF z -0.34).
    expect((e.lo[1] + e.hi[1]) / 2).toBeCloseTo(1.296, 3);
    expect((e.lo[2] + e.hi[2]) / 2).toBeCloseTo(-0.34, 3);
    expect(e.size[2]).toBeCloseTo(0.1728, 3);
    const u0 = uv[tail[0] * 2], v0 = uv[tail[0] * 2 + 1];
    expect(tail.every((v) => uv[v * 2] === u0 && uv[v * 2 + 1] === v0)).toBe(true);
    expect(u0).toBeLessThan(0.5); // the figure's half of the figure+Spike atlas
  });
  it('assets/meshes (encoded): no metal node either', async () => {
    const enc = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
    const doc = await enc.readBinary(new Uint8Array(readFileSync(path.join(REPO, 'assets/meshes/at_team.glb'))));
    expect(doc.getRoot().listNodes().some((n) => n.getName() === 'metal')).toBe(false);
    expect(doc.getRoot().listMeshes().map((m) => m.getName()).sort()).toEqual(['boot', 'face', 'uniform', 'weapon']);
  });
});
