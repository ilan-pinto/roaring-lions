// The Combat Engineers' firing-cable reel (GH-2694; numbers sheet GH-2659, section 3), read off the shipped art bytes.
//
// What `mesh_gait.test.ts` cannot say about it: that the reel IS the reel the lead approved and not some other mesh that happens
// to clear the ground. Measured here, each with a control that builds the input to fail (a copy of the file with one thing moved):
//   - the spool is gone (no `metal` mesh) and a `webbing` mesh of exactly 284 triangles stands in its place;
//   - every reel vertex is rigid, weight 1, on `demo_a_reel`, a leaf of `demo_a_spine` no living clip moves (the lead's ruling of 20 Dec:
//     "move it to demo_a", upper back);
//   - on the dead man it lies on his back and through nothing of him, in the thickest kit and in none (GH-1572);
//   - it is coloured by pinned texels of the body's own atlas (four of the team's five), never a texture of its own;
//   - its size is the CTS 100/200 m reel's: 0.175 m fore-aft (the frame), 0.300 m across (the flange), read in its own frame
//     (the 7.5 degree top-back tilt undone), centred where the build put it (x -0.074, y 1.260, z 0.200);
//   - its nearest approach to the body and the kit is 10 mm in bind pose (the bar is 5 mm clear, never touching): the carrier's back
//     bulges near the spine line, so the standoff is what keeps the disc out of it.
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { crossings, PosedMesh } from './meshes/motion/posed-mesh';
import { Rig, tracksOf } from './meshes/motion/rig';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const FILE = `${REPO}art/meshes/demo_squad.glb`;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** The team's pinned 5 x 5 texels the reel may use (`inf_kit_parts.TEAMS["demo_squad"].texels`), on the 2048 x 2048 atlas. */
const TEXELS: Readonly<Record<string, readonly [number, number]>> = {
  glass: [1045, 983], // shadow.0: the cable (one dark tone) and the frame
  olive: [1969, 992], // olive.2: flange faces
  olive_dark: [1177, 1297], // olive.3: rims and straps
};
const ATLAS = 2048;
const REEL_TRIS = 284;
const CENTRE = [-0.074, 1.26, 0.2] as const;
const TILT = (7.5 * Math.PI) / 180;
const HD = 0.0875;
const RAD = 0.15;
const NEAREST_M = 0.01;

interface Reel {
  readonly names: string[];
  readonly tris: number;
  readonly pos: Float32Array;
  readonly uv: Float32Array;
  readonly joints: Uint16Array | Uint8Array | Uint32Array;
  readonly weights: Float32Array;
  readonly jointNames: string[];
  readonly near: Float32Array;   // body and kit vertices (bind pose) that might be near the disc, xyz
}

function read(doc: Document): Reel {
  const root = doc.getRoot();
  const skin = root.listSkins()[0];
  const jointNames = skin.listJoints().map((j) => j.getName());
  const names: string[] = [];
  let reel: Reel | undefined;
  const near: number[] = [];
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh || !node.getSkin()) continue;
    names.push(mesh.getName());
    const prim = mesh.listPrimitives()[0];
    const pos = prim.getAttribute('POSITION')!.getArray() as Float32Array;
    const J = prim.getAttribute('JOINTS_0')!.getArray()!;
    const W = prim.getAttribute('WEIGHTS_0')!.getArray() as Float32Array;
    if (['uniform', 'boot', 'face'].includes(mesh.getName()) || node.getName() === 'kit_uniform') {
      for (let v = 0; v < pos.length / 3; v++) {
        // demo_a's neighbourhood only: the disc is on his back (z 0.08-0.38); demo_b stands at z -0.31
        if (pos[v * 3 + 2] > 0.0 && pos[v * 3 + 2] < 0.45) near.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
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
        near: new Float32Array(0),
      };
    }
  }
  if (!reel) return { names, tris: 0, pos: new Float32Array(), uv: new Float32Array(), joints: new Uint16Array(), weights: new Float32Array(), jointNames, near: new Float32Array(near) };
  return { ...reel, names, near: new Float32Array(near) };
}

/** The facts, as pure numbers, so a control can feed a mutated copy through the same readings. */
function facts(r: Reel) {
  let offBone = 0;
  let notWeightOne = 0;
  for (let v = 0; v < r.pos.length / 3; v++) {
    if (r.jointNames[r.joints[v * 4]] !== 'demo_a_reel') offBone++;
    if (Math.abs(r.weights[v * 4] - 1) > 1e-3) notWeightOne++;
  }
  // the reel's own frame: x fore-aft, y up, z across, the tilt undone about the drum centre; the straps (local y over 0.17 or x over 0.09) left out
  const c = Math.cos(TILT);
  const sn = Math.sin(TILT);
  const local = (x: number, y: number, z: number): [number, number, number] => {
    const dx = x - CENTRE[0];
    const dy = y - CENTRE[1];
    return [dx * c + dy * sn, -dx * sn + dy * c, z - CENTRE[2]];
  };
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < r.pos.length / 3; v++) {
    const q = local(r.pos[v * 3], r.pos[v * 3 + 1], r.pos[v * 3 + 2]);
    if (q[1] > 0.17 || q[0] > 0.09) continue;
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], q[a]);
      hi[a] = Math.max(hi[a], q[a]);
    }
  }
  // nearest approach of the body and kit to the disc's front face (positive: clear), in bind pose
  let nearest = Infinity;
  for (let v = 0; v < r.near.length / 3; v++) {
    const q = local(r.near[v * 3], r.near[v * 3 + 1], r.near[v * 3 + 2]);
    if (Math.hypot(q[1], q[2]) < RAD && q[0] > -0.3) nearest = Math.min(nearest, q[0] - HD);
  }
  const texels = new Set<string>();
  for (let v = 0; v < r.uv.length / 2; v++) {
    const px = Math.floor(r.uv[v * 2] * ATLAS);
    const py = Math.floor(r.uv[v * 2 + 1] * ATLAS);
    const hit = Object.entries(TEXELS).find(([, [x, y]]) => Math.abs(px - x) <= 2 && Math.abs(py - y) <= 2);
    texels.add(hit ? hit[0] : `off(${px},${py})`);
  }
  return { offBone, notWeightOne, size: hi.map((h, a) => h - lo[a]), mid: hi.map((h, a) => (h + lo[a]) / 2), lowY: lo[1], nearest, texels: [...texels].sort(), verts: r.pos.length / 3 };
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

  it('every reel vertex is rigid, weight 1, on demo_a_reel', async () => {
    const f = facts(await load());
    expect(f.verts).toBe(320);
    expect(f.offBone).toBe(0);
    expect(f.notWeightOne).toBe(0);
  });

  it('its bone is a leaf of his spine that only the death clips move', async () => {
    const doc = await io.read(FILE);
    const bone = doc.getRoot().listNodes().find((n) => n.getName() === 'demo_a_reel')!;
    expect(bone.getParentNode()?.getName()).toBe('demo_a_spine');
    expect(bone.listChildren()).toEqual([]);
    const keyed = doc.getRoot().listAnimations().filter((a) => a.listChannels().some((c) => c.getTargetNode() === bone)).map((a) => a.getName());
    expect(keyed.sort()).toEqual(['fall', 'wreck']);
  });

  it("is coloured by the team's own pinned texels: cable, frame, flanges, rims", async () => {
    const f = facts(await load());
    expect(f.texels).toEqual(['glass', 'olive', 'olive_dark']);
  });

  it('is the CTS 100/200 m reel: 0.175 m deep (the frame), 0.300 m across (the flange), centred where it was built', async () => {
    const f = facts(await load());
    expect(f.size[0]).toBeCloseTo(0.175, 2);
    expect(f.size[2]).toBeCloseTo(0.3, 2);
    for (const a of [0, 2]) expect(Math.abs(f.mid[a])).toBeLessThan(0.002);
    expect(Math.abs(f.lowY + RAD)).toBeLessThan(0.002);   // the flange's lowest rim, read from the drum centre
  });

  it('stands 10 mm clear of the body and the kit at its nearest point, the bar being 5 mm', async () => {
    const f = facts(await load());
    expect(f.nearest).toBeGreaterThanOrEqual(0.005);
    expect(f.nearest).toBeCloseTo(NEAREST_M, 2);
  });

  // The controls: each input is built to fail the reading above, and does.
  it('control: a reel moved 3 cm onto the back reads inside the 5 mm bar', async () => {
    const r = await load();
    const moved = { ...r, pos: r.pos.map((x, i) => (i % 3 === 0 ? x + 0.03 : x)) as Float32Array };
    // moving the reel is the same as moving the body the other way
    const f = facts({ ...r, near: r.near.map((x, i) => (i % 3 === 0 ? x - 0.03 : x)) as Float32Array });
    expect(f.nearest).toBeLessThan(0.005);
    expect(moved.pos.length).toBe(r.pos.length);
  });

  it('control: one vertex on another joint, or a half weight, is counted', async () => {
    const r = await load();
    const j = r.joints.slice() as Uint16Array;
    j[0] = j[0] === 0 ? 1 : 0;
    expect(facts({ ...r, joints: j }).offBone).toBe(1);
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

/**
 * How far (mm, to 1) the reel, its straps apart, could still drop straight down before it touches the dead man: 0 when it already
 * lies through him. `worn`: with the reel back where he wears it alive. `by` first lets it down that much (m).
 */
async function dropLeft(kit: boolean, worn = false, by = 0): Promise<number> {
  const doc = await io.read(FILE);
  const rig = new Rig(doc);
  const mesh = new PosedMesh(rig, ['demo_a', 'demo_b']);
  const mine = mesh.pieces.filter((p) => p.man === 'demo_a' && !p.weapon);
  const web = mine.find((p) => p.mesh === 'webbing')!;
  const bone = rig.node('demo_a_reel');
  const bind = mesh.positions(new Map(rig.rest));
  // Without the straps: the two bands from the front of its handle, over his yoke.
  const strap = (v: number): boolean => bind[v * 3 + 1] > 1.44 && [0.17, 0.23].some((z) => Math.abs(bind[v * 3 + 2] - z) < 0.02);
  const reel: number[] = [];
  for (let i = 0; i < web.tris.length; i += 3) {
    const face = [web.tris[i], web.tris[i + 1], web.tris[i + 2]];
    if (!face.some(strap)) reel.push(...face);
  }
  const tris = Uint32Array.from(reel);
  const him = Uint32Array.from(mine.filter((p) => p !== web && (kit || !p.mesh.startsWith('kit_'))).flatMap((p) => [...p.tris]));
  expect(tris.length / 3).toBeGreaterThan(260);
  expect(him.length / 3).toBeGreaterThan(kit ? 13_000 : 9_000);
  const dead = rig.sample(tracksOf(doc.getRoot().listAnimations().find((a) => a.getName() === 'wreck')!), 0);
  const pos = mesh.positions(worn ? new Map(dead).set(bone, rig.rest.get(bone)!) : dead);
  const at = (d: number): Float32Array => {
    const out = Float32Array.from(pos);
    for (const v of web.verts) out[v * 3 + 1] -= d;
    return out;
  };
  let mm = 0;
  while (mm < 200 && crossings(at(by + mm / 1000), tris, pos, him) === 0) mm++;
  return mm;
}

describe('the reel lies on the dead man (GH-1572)', () => {
  it('on the thickest vest, on his own back without one but for 25 mm, and through neither', async () => {
    const [vest, bare] = [await dropLeft(true), await dropLeft(false)];
    expect(vest).toBeGreaterThan(0);
    expect(vest).toBeLessThanOrEqual(4);
    expect(bare).toBeGreaterThan(0);
    expect(bare).toBeLessThanOrEqual(25);
  });

  it('control: where he wears it alive it hangs over both, and 1 cm lower it lies through the vest', async () => {
    const [vest, bare] = [await dropLeft(true, true), await dropLeft(false, true)];
    expect(vest).toBeGreaterThan(4);
    expect(bare).toBeGreaterThan(25);
    expect(await dropLeft(true, false, 0.01)).toBe(0);
  });
});
