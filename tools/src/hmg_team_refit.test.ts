// The Heavy MG Team's own gates (GH-2802 plan section 7). Only G3's BOUND is here so far: plan section 8 step 0 fixes it
// on the shipped `militia_cell`, whose men the team is cut from, before any `hmg_team` reading exists. The team's rows
// join it when the team is built.
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { readAccessor, readGlb, type GlbFile } from './mesh_gait';
import { measureJointGaps, type JointReading } from './meshes/joint-gap';

/**
 * G3, millimetres: the most `militia_cell`'s own rims open at each joint, over its living clips and both men (measured
 * 23 Dec 2026, `measureJointGaps`, rounded UP to 0.1). Left and right are one joint: the militia holds a rifle on one
 * side, which says nothing about what the other arm can do. The plan asked for one file-wide number (the worst); one
 * number a joint is tighter everywhere else.
 *
 * What the gate does NOT catch, measured on the militia's own gunner-to-be in `fire`: at the shoulder (bound 109.9) a
 * 25 degree turn of the upper arm goes over in 3 of its 6 directions (115 to 127 mm; the others read 57, 90, 104), and
 * a 40 mm shift in 3 of 6 (113 to 138; the others 81, 88, 106). It catches a gross tear, not every one.
 *
 * `foot` is 0 because the boot is welded to the shin (see the bridge test). Any opening there is a red.
 */
export const JOINT_GAP_BOUND_MM: Readonly<Record<string, number>> = {
  head: 66.8,
  neck: 81.0,
  spine: 37.4,
  upperarm: 109.9,
  forearm: 44.3,
  hip: 8.3,
  thigh: 102.7,
  shin: 104.1,
  foot: 0,
};

/** Every joint a man has, as the measure must report them: a reading that skips one passes it vacuously. */
const JOINTS = ['foot_L', 'foot_R', 'forearm_L', 'forearm_R', 'head', 'hip_L', 'hip_R', 'neck', 'shin_L', 'shin_R', 'spine', 'thigh_L', 'thigh_R', 'upperarm_L', 'upperarm_R'];
/** The clips that draw the living men. `down` and `wreck` draw only the death figures. */
const LIVING_CLIPS = ['fire', 'idle', 'kneel', 'kneelIn', 'kneelOut', 'move', 'moveFire', 'pinned'];

const MILITIA = fileURLToPath(new URL('../../art/meshes/militia_cell.glb', import.meta.url));
const mm = (r: JointReading): number => r.worst * 1000;
const kind = (joint: string): string => joint.replace(/_[LR]$/, '');

/** A copy of the file with one joint moved `d` metres along one axis, at rest and in every key. */
function detached(glb: GlbFile, joint: string, axis: number, d: number): GlbFile {
  const json = structuredClone(glb.json);
  const bin = new Uint8Array(glb.bin);
  const index = json.nodes!.findIndex((n) => n.name === joint);
  const node = json.nodes![index] as { translation?: number[] };
  const rest = [...(node.translation ?? [0, 0, 0])];
  rest[axis] += d;
  node.translation = rest;
  const done = new Set<number>();
  for (const anim of json.animations!)
    for (const ch of anim.channels) {
      if (ch.target.node !== index || ch.target.path !== 'translation') continue;
      const output = anim.samplers[ch.sampler].output;
      if (done.has(output)) continue;
      done.add(output);
      const acc = json.accessors![output];
      const view = json.bufferViews![acc.bufferView!];
      const data = new DataView(bin.buffer, bin.byteOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0), acc.count * 12);
      for (let i = 0; i < acc.count; i++) data.setFloat32(i * 12 + axis * 4, data.getFloat32(i * 12 + axis * 4, true) + d, true);
    }
  return { json, bin };
}

/**
 * The boot's triangles whose corners sit on both of the two named bones. With `cut`, a copy of the file in which each
 * of them is shrunk to a point: the weld is gone and the two rims are open.
 */
function bootBridges(glb: GlbFile, a: string, b: string, cut: boolean): { count: number; glb: GlbFile } {
  const nodes = glb.json.nodes!;
  const names = glb.json.skins![0].joints.map((n) => nodes[n].name);
  const boot = glb.json.meshes![nodes.find((n) => n.name === 'boot')!.mesh!].primitives[0];
  const joints = readAccessor(glb, boot.attributes.JOINTS_0).data;
  const acc = glb.json.accessors![boot.indices!];
  const view = glb.json.bufferViews![acc.bufferView!];
  const bin = new Uint8Array(glb.bin);
  const size = acc.componentType === 5123 ? 2 : 4;
  const data = new DataView(bin.buffer, bin.byteOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0), acc.count * size);
  const read = (i: number): number => (size === 2 ? data.getUint16(i * 2, true) : data.getUint32(i * 4, true));
  const write = (i: number, v: number): void => (size === 2 ? data.setUint16(i * 2, v, true) : data.setUint32(i * 4, v, true));
  let count = 0;
  for (let t = 0; t < acc.count; t += 3) {
    const bones = new Set([0, 1, 2].map((k) => names[joints[read(t + k) * 4]]));
    if (bones.size !== 2 || !bones.has(a) || !bones.has(b)) continue;
    count++;
    if (!cut) continue;
    write(t + 1, read(t));
    write(t + 2, read(t));
  }
  return { count, glb: { json: glb.json, bin } };
}

describe('G3: the joint gaps of the figure the Heavy MG Team is cut from', () => {
  let militia: GlbFile;
  let readings: JointReading[];
  const gunner = (glb: GlbFile, joint: string): number =>
    mm(measureJointGaps(glb, ['fire']).find((r) => r.man === 'mil0' && r.joint === joint)!);
  beforeAll(() => {
    militia = readGlb(MILITIA);
    readings = measureJointGaps(militia);
  }, 120_000);

  it('reads all fifteen joints of both men, in every clip that draws them', () => {
    for (const man of ['mil0', 'mil1']) expect(readings.filter((r) => r.man === man).map((r) => r.joint).sort()).toEqual(JOINTS);
    for (const r of readings) {
      expect(r.rimPoints, `${r.man} ${r.joint} rim points`).toBeGreaterThan(0);
      expect(Object.keys(r.byClip).sort(), `${r.man} ${r.joint} clips`).toEqual(LIVING_CLIPS);
    }
  });

  it('the bound is the measurement: no joint of the militia passes it, and each kind comes within 0.1 mm', () => {
    for (const [name, bound] of Object.entries(JOINT_GAP_BOUND_MM)) {
      const worst = Math.max(...readings.filter((r) => kind(r.joint) === name).map(mm));
      expect(worst, name).toBeLessThanOrEqual(bound);
      expect(worst, name).toBeGreaterThan(bound - 0.1);
    }
    expect([...new Set(readings.map((r) => kind(r.joint)))].sort()).toEqual(Object.keys(JOINT_GAP_BOUND_MM).sort());
  });

  it('goes over the bound when an upper arm comes 40 mm away from its shoulder', () => {
    expect(gunner(detached(militia, 'mil0_upperarm_R', 0, -0.04), 'upperarm_R')).toBeGreaterThan(JOINT_GAP_BOUND_MM.upperarm);
  }, 120_000);

  it('the ankle reads 0 because the boot bridges it, and reads an opening once the bridge is cut', () => {
    expect(bootBridges(militia, 'mil0_foot_L', 'mil0_shin_L', false).count).toBe(21);
    // welded, the foot can go 300 mm and the surface stretches after it
    expect(gunner(detached(militia, 'mil0_foot_L', 1, -0.3), 'foot_L')).toBe(0);
    const unwelded = bootBridges(militia, 'mil0_foot_L', 'mil0_shin_L', true).glb;
    expect(gunner(detached(unwelded, 'mil0_foot_L', 1, -0.3), 'foot_L')).toBeGreaterThan(100);
  }, 120_000);
});
