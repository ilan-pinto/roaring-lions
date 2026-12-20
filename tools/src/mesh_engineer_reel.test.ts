// The Combat Engineers' firing-cable reel (GH-2694; numbers sheet GH-2659, section 3), read off the shipped art bytes.
//
// What `mesh_gait.test.ts` cannot say about it: that the reel IS the reel the lead approved and not some other mesh that happens
// to clear the ground. Measured here, each with a control that builds the input to fail (a copy of the file with one thing moved):
//   - the spool is gone (no `metal` mesh) and a `webbing` mesh of exactly 284 triangles stands in its place;
//   - every reel vertex is rigid, weight 1, on `demo_b_spine` (the leader's trunk, never `demo_a`, never a limb);
//   - it is coloured by pinned texels of the body's own atlas (four of the team's five), never a texture of its own;
//   - its size is the CTS 100/200 m reel's: 0.175 m fore-aft (the frame), 0.300 m across (the flange);
//   - it is worn FLAT with its front face 33 mm behind the rear-most body surface of its own height band (0.55-0.85 m, 0.15 m
//     either side of his centre line), so it does not sink into the back or float off it at bind.
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const FILE = `${REPO}art/meshes/demo_squad.glb`;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** The team's pinned 5 x 5 texels the reel may use (`inf_kit_parts.TEAMS["demo_squad"].texels`), on the 2048 x 2048 atlas. */
const TEXELS: Readonly<Record<string, readonly [number, number]>> = {
  coyote_shade: [995, 704], // dust.6: cable facets
  glass: [1045, 983], // shadow.0: cable facets and the frame
  olive: [1969, 992], // olive.2: flange faces
  olive_dark: [1177, 1297], // olive.3: rims and straps
};
const ATLAS = 2048;
const REEL_TRIS = 284;
const FRONT_FACE_BEHIND_BODY_M = 0.033;

interface Reel {
  readonly names: string[];
  readonly tris: number;
  readonly pos: Float32Array;
  readonly uv: Float32Array;
  readonly joints: Uint16Array | Uint8Array | Uint32Array;
  readonly weights: Float32Array;
  readonly jointNames: string[];
  readonly bodyRearM: number;
}

function read(doc: Document): Reel {
  const root = doc.getRoot();
  const skin = root.listSkins()[0];
  const jointNames = skin.listJoints().map((j) => j.getName());
  const names: string[] = [];
  let reel: Reel | undefined;
  // the leader's body: vertices of uniform / boot / face whose strongest joint is one of demo_b's
  const body: number[][] = [];
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh || !node.getSkin()) continue;
    names.push(mesh.getName());
    const prim = mesh.listPrimitives()[0];
    const pos = prim.getAttribute('POSITION')!.getArray() as Float32Array;
    const J = prim.getAttribute('JOINTS_0')!.getArray()!;
    const W = prim.getAttribute('WEIGHTS_0')!.getArray() as Float32Array;
    if (['uniform', 'boot', 'face'].includes(mesh.getName())) {
      for (let v = 0; v < pos.length / 3; v++) {
        let best = 0;
        for (let k = 1; k < 4; k++) if (W[v * 4 + k] > W[v * 4 + best]) best = k;
        if (jointNames[J[v * 4 + best]].startsWith('demo_b_')) body.push([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
      }
    }
    if (mesh.getName() === 'webbing') {
      reel = {
        names,
        tris: prim.getIndices()!.getCount() / 3,
        pos,
        uv: prim.getAttribute('TEXCOORD_0')!.getArray() as Float32Array,
        joints: J as Uint16Array,
        weights: W,
        jointNames,
        bodyRearM: 0,
      };
    }
  }
  const spine = root.listNodes().find((n) => n.getName() === 'demo_b_spine');
  if (!spine) throw new Error('no demo_b_spine');
  const sz = spine.getWorldTranslation()[2];
  const rear = Math.min(...body.filter((p) => p[1] > 0.55 && p[1] < 0.85 && Math.abs(p[2] - sz) < 0.15).map((p) => p[0]));
  if (!reel) return { names, tris: 0, pos: new Float32Array(), uv: new Float32Array(), joints: new Uint16Array(), weights: new Float32Array(), jointNames, bodyRearM: rear };
  return { ...reel, names, bodyRearM: rear };
}

/** The facts, as pure numbers, so a control can feed a mutated copy through the same readings. */
function facts(r: Reel) {
  let offSpine = 0;
  let notWeightOne = 0;
  for (let v = 0; v < r.pos.length / 3; v++) {
    if (r.jointNames[r.joints[v * 4]] !== 'demo_b_spine') offSpine++;
    if (Math.abs(r.weights[v * 4] - 1) > 1e-3) notWeightOne++;
  }
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < r.pos.length / 3; v++) {
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], r.pos[v * 3 + a]);
      hi[a] = Math.max(hi[a], r.pos[v * 3 + a]);
    }
  }
  const texels = new Set<string>();
  for (let v = 0; v < r.uv.length / 2; v++) {
    const px = Math.floor(r.uv[v * 2] * ATLAS);
    const py = Math.floor(r.uv[v * 2 + 1] * ATLAS);
    const hit = Object.entries(TEXELS).find(([, [x, y]]) => Math.abs(px - x) <= 2 && Math.abs(py - y) <= 2);
    texels.add(hit ? hit[0] : `off(${px},${py})`);
  }
  return { offSpine, notWeightOne, size: hi.map((h, a) => h - lo[a]), frontX: hi[0], texels: [...texels].sort(), verts: r.pos.length / 3 };
}

async function load(file = FILE): Promise<Reel> {
  return read(await io.read(file));
}

describe('the Combat Engineers firing-cable reel (GH-2694)', () => {
  it('the spool is gone and a webbing mesh of 284 triangles stands in its place', async () => {
    const r = await load();
    expect(r.names).not.toContain('metal');
    expect(r.names.filter((n) => n === 'webbing')).toHaveLength(1);
    expect(r.tris).toBe(REEL_TRIS);
  });

  it('every reel vertex is rigid, weight 1, on demo_b_spine', async () => {
    const f = facts(await load());
    expect(f.verts).toBeGreaterThan(100);
    expect(f.offSpine).toBe(0);
    expect(f.notWeightOne).toBe(0);
  });

  it("is coloured by the team's own pinned texels: cable, frame, flanges, rims", async () => {
    const f = facts(await load());
    expect(f.texels).toEqual(['coyote_shade', 'glass', 'olive', 'olive_dark']);
  });

  it('is the CTS 100/200 m reel: 0.175 m deep (the frame), 0.300 m across (the flange)', async () => {
    const f = facts(await load());
    expect(f.size[0]).toBeCloseTo(0.175, 2);
    expect(f.size[2]).toBeCloseTo(0.3, 2);
  });

  it("is worn flat, its front face 33 mm behind the leader's rear-most body surface", async () => {
    const r = await load();
    const f = facts(r);
    // read off the exported bytes by vertex, not the build's ray cast: 30.5 mm measured against the 33 mm built, so a 5 mm window
    expect(r.bodyRearM - f.frontX).toBeCloseTo(FRONT_FACE_BEHIND_BODY_M, 2);
  });

  // The controls: each input is built to fail the reading above, and does.
  it('control: a reel moved 5 cm off the back reads 5 cm off the 33 mm stand-off', async () => {
    const r = await load();
    const moved = { ...r, pos: r.pos.map((x, i) => (i % 3 === 0 ? x - 0.05 : x)) as Float32Array };
    expect(r.bodyRearM - facts(moved).frontX).not.toBeCloseTo(FRONT_FACE_BEHIND_BODY_M, 2);
  });

  it('control: one vertex on another joint, or a half weight, is counted', async () => {
    const r = await load();
    const j = r.joints.slice() as Uint16Array;
    j[0] = j[0] === 0 ? 1 : 0;
    expect(facts({ ...r, joints: j }).offSpine).toBe(1);
    const w = r.weights.slice();
    w[4] = 0.5;
    expect(facts({ ...r, weights: w }).notWeightOne).toBe(1);
  });

  it('control: a UV off the pinned texels is named, and a 0.26 m flange fails the size', async () => {
    const r = await load();
    const uv = r.uv.slice();
    uv[0] += 0.05;
    expect(facts({ ...r, uv }).texels.some((t) => t.startsWith('off('))).toBe(true);
    const small = { ...r, pos: r.pos.map((x, i) => (i % 3 === 2 ? x * 0.87 : x)) as Float32Array };
    expect(facts(small).size[2]).not.toBeCloseTo(0.3, 2);
  });
});
