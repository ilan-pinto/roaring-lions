// The Heavy MG Team's own gates (GH-2802 plan section 7). Only G3's BOUND is here so far: plan section 8 step 0 fixes it
// on the shipped `militia_cell`, whose men the team is cut from, before any `hmg_team` reading exists. The team's rows
// join it when the team is built.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { surfaceTableFor } from '../../packages/render/src/three/units/unit-surface';
import { computeSkinMats, measureArmInBody, measureMountedPartInBody, nodeWorlds, readAccessor, readClip, readGlb, skinPoint, type GlbFile } from './mesh_gait';
import { distToTriSq, measureJointGaps, type JointReading } from './meshes/joint-gap';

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

/**
 * G2, the export census of the team file. Men and gear share one 3072 x 1024 atlas: the men's bake in the first two
 * thirds, the part's tile in the last. The gear bones do NOT start with a man's prefix (the plan's `hmg_gun_dep` would
 * read as one of the gunner's bones wherever a man is matched by name).
 */
const TEAM = fileURLToPath(new URL('../../art/meshes/hmg_team.glb', import.meta.url));
const TILE_U = 2 / 3;
/** Mesh triangles by role. Men: 2 x 4,023. Part: gun 1,360 on the tripod and 1,164 carried (no cradle), the belt 144,
 * tripod 500 + 500, box 60 + 60. */
const ROLE_TRIS: Readonly<Record<string, number>> = { boot: 554, face: 74, keffiyeh: 710, uniform: 5830, sling: 200 };
const TEAM_TRIS = 8046 + 1360 + 1164 + 144 + 500 + 500 + 60 + 60;
const GEAR_BONES = ['hmg_box', 'hmg_carry_box', 'hmg_carry_gun', 'hmg_carry_tripod', 'hmg_dep_gun', 'prop'];

describe('G2: what the Heavy MG Team file holds', () => {
  const census = () => {
    const glb = readGlb(TEAM);
    const nodes = glb.json.nodes!;
    const names = glb.json.skins![0].joints.map((n) => nodes[n].name!);
    const meshes = nodes
      .filter((n) => n.mesh !== undefined)
      .map((n) => {
        const prim = glb.json.meshes![n.mesh!].primitives[0];
        const uv = readAccessor(glb, prim.attributes.TEXCOORD_0).data;
        const jt = readAccessor(glb, prim.attributes.JOINTS_0).data;
        const idx = readAccessor(glb, prim.indices!).data;
        return { name: n.name!, uv, bones: Array.from(idx, (v) => names[jt[v * 4]]), corners: Array.from(idx) };
      });
    return { names, meshes };
  };

  it('holds the men\'s six role meshes, plus wood and charge, and nothing else', () => {
    expect(census().meshes.map((m) => m.name).sort()).toEqual(['boot', 'charge', 'face', 'keffiyeh', 'sling', 'uniform', 'weapon', 'wood']);
  });

  it('has the two men, their sixteen joints and two ankles, and the six gear bones', () => {
    const { names } = census();
    for (const man of ['hmg_gun', 'hmg_load']) expect(names.filter((n) => n.startsWith(`${man}_`)).length, man).toBe(18);
    expect(names.filter((n) => !n.startsWith('hmg_gun_') && !n.startsWith('hmg_load_')).sort()).toEqual(GEAR_BONES);
    expect(names.filter((n) => /^mil\d/.test(n))).toEqual([]);
  });

  it('has each man\'s rifle on his back, and none in a hand', () => {
    const glb = readGlb(TEAM);
    const nodes = glb.json.nodes!;
    const names = glb.json.skins![0].joints.map((n) => nodes[n].name!);
    const seen: Record<string, number> = {};
    for (const n of nodes) {
      if (n.name !== 'weapon' && n.name !== 'sling') continue;
      const prim = glb.json.meshes![n.mesh!].primitives[0];
      const pos = readAccessor(glb, prim.attributes.POSITION).data;
      const jt = readAccessor(glb, prim.attributes.JOINTS_0).data;
      for (let v = 0; v < jt.length / 4; v++) {
        const bone = names[jt[v * 4]];
        expect(bone, n.name).not.toContain('forearm');
        if (!bone.endsWith('_spine')) continue;
        seen[bone] = (seen[bone] ?? 0) + 1;
        // the spine joints stand at x = 0 and 0.12: a slung rifle is wholly behind the man's back
        expect(pos[v * 3], `${n.name} ${bone}`).toBeLessThan((bone === 'hmg_gun_spine' ? 0 : 0.12) - 0.04);
      }
    }
    expect(Object.keys(seen).sort()).toEqual(['hmg_gun_spine', 'hmg_load_spine']);
  });

  it('carries the spare box in the loader\'s right hand, which is +Z of him whatever its bone is called', () => {
    const glb = readGlb(TEAM);
    const nodes = glb.json.nodes!;
    const box = nodes.findIndex((n) => n.name === 'hmg_carry_box');
    const parent = nodes.findIndex((n) => n.children?.includes(box));
    expect(nodes[parent].name).toMatch(/^hmg_load_forearm_[LR]$/);
    const world = nodeWorlds(glb, new Map(), 0);
    const root = nodes.findIndex((n) => n.name === 'hmg_load_root');
    expect(world[parent][14]).toBeGreaterThan(world[root][14]);
  });

  it('counts its triangles', () => {
    const { meshes } = census();
    for (const [role, n] of Object.entries(ROLE_TRIS)) expect(meshes.find((m) => m.name === role)!.corners.length / 3, role).toBe(n);
    expect(meshes.reduce((sum, m) => sum + m.corners.length / 3, 0)).toBe(TEAM_TRIS);
    expect(TEAM_TRIS).toBeLessThanOrEqual(12500);
  });

  it('no face of a man samples the part\'s tile, and no face of the part samples the men\'s', () => {
    let gear = 0;
    let men = 0;
    for (const m of census().meshes)
      m.corners.forEach((v, i) => {
        const u = m.uv[v * 2];
        if (GEAR_BONES.includes(m.bones[i])) {
          gear++;
          expect(u, `${m.name} ${m.bones[i]} u`).toBeGreaterThan(TILE_U);
        } else {
          men++;
          expect(u, `${m.name} ${m.bones[i]} u`).toBeLessThanOrEqual(TILE_U);
        }
      });
    expect(gear / 3).toBe(TEAM_TRIS - 8046);
    expect(men / 3).toBe(8046);
  });
});

/**
 * A copy's shape: how far each triangle corner is from the copy's middle (unchanged by any rigid move; changed by a
 * scale, a lost face or one piece shifted against the rest) and the signed volume its faces sweep about that middle
 * (turns sign under a mirror).
 */
function shape(glb: GlbFile, keep: (node: string, bone: string) => boolean): { radii: number[]; volume: number } {
  const nodes = glb.json.nodes!;
  const names = glb.json.skins?.[0].joints.map((n) => nodes[n].name!);
  const tris: number[][][] = [];
  for (const n of nodes) {
    if (n.mesh === undefined) continue;
    const prim = glb.json.meshes![n.mesh].primitives[0];
    const pos = readAccessor(glb, prim.attributes.POSITION).data;
    const idx = readAccessor(glb, prim.indices!).data;
    const jt = names ? readAccessor(glb, prim.attributes.JOINTS_0).data : null;
    for (let t = 0; t < idx.length; t += 3) {
      if (!keep(n.name!, jt ? names![jt[idx[t] * 4]] : '')) continue;
      tris.push([0, 1, 2].map((k) => [0, 1, 2].map((c) => pos[idx[t + k] * 3 + c])));
    }
  }
  const mid = [0, 1, 2].map((c) => tris.reduce((s, t) => s + t[0][c] + t[1][c] + t[2][c], 0) / (tris.length * 3));
  const local = tris.map((t) => t.map((p) => p.map((x, c) => x - mid[c])));
  const radii = local.flatMap((t) => t.map((p) => Math.hypot(...p))).sort((a, b) => a - b);
  const volume = local.reduce((s, [a, b, c]) => s + (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6, 0);
  return { radii, volume };
}

const part = (file: string): GlbFile => readGlb(fileURLToPath(new URL(`../../art/parts/hmg_team/${file}`, import.meta.url)));
type Pieces = readonly (readonly [string, (node: string) => boolean])[];
const gunPieces: Pieces = [['dshk.glb', (n) => n !== 'cradle__weapon']];
const tripodPiece = (name: string): Pieces => [['tripod.glb', (n) => n === name]];

const partShape = ([[file, keep]]: Pieces): { radii: number[]; volume: number } => shape(part(file), keep);

/** G14, the team half: every copy in the team file is the part, moved and turned, never resized, mirrored or cut down. */
describe('G14: the team draws the part as it was built', () => {
  const copies: readonly (readonly [string, Pieces])[] = [
    ['hmg_dep_gun', gunPieces],
    ['hmg_carry_gun', gunPieces],
    ['hmg_carry_tripod', tripodPiece('folded__charge')],
    ['hmg_box', tripodPiece('box__charge')],
    ['hmg_carry_box', tripodPiece('box__charge')],
    ['prop', tripodPiece('spread__charge')],
  ];
  it.each(copies)('%s', (bone, pieces) => {
    const want = partShape(pieces);
    // `prop` also carries the cradle, which is checked on its own: the tripod is its `charge` faces.
    // `hmg_box` also carries the belt (`weapon`), checked on its own below.
    const got = shape(readGlb(TEAM), (node, b) => b === bone && ((bone !== 'prop' && bone !== 'hmg_box') || node === 'charge'));
    expect(got.radii.length, 'corners').toBe(want.radii.length);
    expect(Math.max(...got.radii.map((r, i) => Math.abs(r - want.radii[i]))), 'worst corner, m').toBeLessThan(2e-4);
    expect(got.volume, 'signed volume').toBeCloseTo(want.volume, 5);
  });

  it('the belt goes with the spare box', () => {
    const want = shape(part('tripod.glb'), (n) => n === 'belt__weapon');
    const got = shape(readGlb(TEAM), (node, b) => b === 'hmg_box' && node === 'weapon');
    expect(got.radii.length).toBe(want.radii.length);
    expect(Math.max(...got.radii.map((r, i) => Math.abs(r - want.radii[i])))).toBeLessThan(2e-4);
    expect(got.volume).toBeCloseTo(want.volume, 5);
  });

  it('the cradle stands on the tripod', () => {
    const want = shape(part('dshk.glb'), (n) => n === 'cradle__weapon');
    const got = shape(readGlb(TEAM), (node, b) => b === 'prop' && node === 'weapon');
    expect(got.radii.length).toBe(want.radii.length);
    expect(Math.max(...got.radii.map((r, i) => Math.abs(r - want.radii[i])))).toBeLessThan(2e-4);
    expect(got.volume).toBeCloseTo(want.volume, 5);
  });
});

/** G15: in every clip, at every key, one gun, one tripod and one box are drawn: the standing set or the carried set. */
describe('G15: one gun, one tripod, one box', () => {
  const PAIRS = [['hmg_dep_gun', 'hmg_carry_gun'], ['prop', 'hmg_carry_tripod'], ['hmg_box', 'hmg_carry_box']] as const;

  it('draws the standing copy outside a march and the carried one in it', () => {
    const glb = readGlb(TEAM);
    const nodes = glb.json.nodes!;
    const scaleOf = (m: ArrayLike<number>): number => Math.hypot(m[0], m[1], m[2]);
    const clips = glb.json.animations!.map((a) => a.name!);
    for (const clip of clips) {
      const { tracks, start, end } = readClip(glb, clip);
      const times = new Set<number>([start, end]);
      for (const tr of tracks.values()) for (const t of tr.times) times.add(t);
      const carried = clip === 'move' || clip === 'moveFire';
      for (const t of times) {
        const world = nodeWorlds(glb, tracks, t);
        for (const [standing, borne] of PAIRS) {
          const at = (name: string): number => scaleOf(world[nodes.findIndex((n) => n.name === name)]);
          expect(at(standing), `${clip} @${t} ${standing}`).toBeCloseTo(carried ? 0 : 1, 5);
          expect(at(borne), `${clip} @${t} ${borne}`).toBeCloseTo(carried ? 1 : 0, 5);
        }
      }
    }
    expect(clips.sort()).toEqual(['down', 'fire', 'idle', 'move', 'moveFire', 'pinned', 'wreck']);
  });
});

/** The gun stays standing when the team dies, so neither body may lie through its tripod. */
describe('the dead lie clear of the gun', () => {
  it.each(['down', 'wreck'])('%s: every corpse vertex is outside the tripod\'s width', (clip) => {
    const glb = readGlb(TEAM);
    const nodes = glb.json.nodes!;
    const skin = glb.json.skins![0];
    const { tracks, end } = readClip(glb, clip);
    const mats = computeSkinMats(skin, nodeWorlds(glb, tracks, end), readAccessor(glb, skin.inverseBindMatrices!));
    let seen = 0;
    for (const n of nodes) {
      if (n.mesh === undefined) continue;
      const prim = glb.json.meshes![n.mesh].primitives[0];
      const joints = readAccessor(glb, prim.attributes.JOINTS_0);
      const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
      const points = readAccessor(glb, prim.attributes.POSITION);
      const jt = joints.data;
      for (let v = 0; v < joints.count; v++) {
        const name = nodes[skin.joints[jt[v * 4]]].name!;
        const who = /^(hmg_gun|hmg_load)_death_/.exec(name)?.[1];
        if (!who) continue;
        const z = skinPoint(points, joints, weights, v, mats)[2];
        seen++;
        expect(who === 'hmg_gun' ? z : -z, `${who} ${n.name}`).toBeGreaterThan(0.66);
      }
    }
    expect(seen).toBeGreaterThan(1000);
  });
});

const TEAM_CLIPS = ['fire', 'idle', 'move', 'moveFire', 'pinned'];
const MEN = ['hmg_gun', 'hmg_load'];

/** G3 on the team itself: no pose of its own opens a rim further than the shipped militia's own clips do. */
describe('G3: the team tears no joint', () => {
  it('reads all fifteen joints of both men in all five living clips, each within the militia\'s bound', () => {
    const readings = measureJointGaps(readGlb(TEAM));
    for (const man of MEN) expect(readings.filter((r) => r.man === man).map((r) => r.joint).sort()).toEqual(JOINTS);
    for (const r of readings) {
      expect(Object.keys(r.byClip).sort(), `${r.man} ${r.joint} clips`).toEqual(TEAM_CLIPS);
      expect.soft(mm(r), `${r.man} ${r.joint} mm`).toBeLessThanOrEqual(JOINT_GAP_BOUND_MM[kind(r.joint)]);
    }
  }, 120_000);
});

type P3 = [number, number, number];
interface Drawn {
  readonly role: string;
  readonly bone: string;
  readonly tris: readonly (readonly [P3, P3, P3])[];
}

/** The team at one key of one clip: every triangle that is drawn (its joint not scaled away), skinned. */
function drawn(glb: GlbFile, clip: string, t: number): Drawn[] {
  const nodes = glb.json.nodes!;
  const skin = glb.json.skins![0];
  const worlds = nodeWorlds(glb, readClip(glb, clip).tracks, t);
  const mats = computeSkinMats(skin, worlds, readAccessor(glb, skin.inverseBindMatrices!));
  const out = new Map<string, { role: string; bone: string; tris: [P3, P3, P3][] }>();
  for (const n of nodes) {
    if (n.mesh === undefined) continue;
    const prim = glb.json.meshes![n.mesh].primitives[0];
    const pos = readAccessor(glb, prim.attributes.POSITION);
    const joints = readAccessor(glb, prim.attributes.JOINTS_0);
    const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
    const idx = readAccessor(glb, prim.indices!).data;
    for (let i = 0; i < idx.length; i += 3) {
      const joint = skin.joints[joints.data[idx[i] * 4]];
      if (Math.hypot(worlds[joint][0], worlds[joint][1], worlds[joint][2]) < 0.5) continue;
      const bone = nodes[joint].name!;
      const key = `${n.name} ${bone}`;
      if (!out.has(key)) out.set(key, { role: n.name!, bone, tris: [] });
      out.get(key)!.tris.push([0, 1, 2].map((k) => skinPoint(pos, joints, weights, idx[i + k], mats)) as [P3, P3, P3]);
    }
  }
  return [...out.values()];
}

/** Every key time of a clip, thinned to at most `n` of them. */
function keysOf(glb: GlbFile, clip: string, n = 9): number[] {
  const all = [...new Set([...readClip(glb, clip).tracks.values()].flatMap((tr) => [...tr.times]))].sort((a, b) => a - b);
  const step = Math.max(1, Math.ceil(all.length / n));
  return all.filter((_, i) => i % step === 0);
}

const least = (points: readonly P3[], tris: Drawn['tris']): number =>
  Math.sqrt(points.reduce((best, p) => tris.reduce((m, [a, b, c]) => Math.min(m, distToTriSq(p, a, b, c)), best), Infinity));
const corners = (parts: readonly Drawn[]): P3[] => parts.flatMap((d) => d.tris.flat());

/**
 * Where one hand closes: 85 % of the way from the elbow to the middle of the forearm's farthest tenth, and no more than
 * 0.38 m. One point, not the fingers: a row that passes on any fingertip passes with the hand a palm off the thing.
 */
function hand(all: readonly Drawn[], man: string, side: 'L' | 'R', elbow: P3): P3 {
  const pts = corners(all.filter((d) => d.bone === `${man}_forearm_${side}` && d.role === 'uniform'));
  const far = pts.map((p) => Math.hypot(p[0] - elbow[0], p[1] - elbow[1], p[2] - elbow[2]));
  const cut = [...far].sort((a, b) => a - b)[Math.floor(far.length * 0.9)];
  const end = pts.filter((_, i) => far[i] >= cut);
  const mid = [0, 1, 2].map((k) => end.reduce((s, p) => s + p[k], 0) / end.length);
  const reach = Math.hypot(mid[0] - elbow[0], mid[1] - elbow[1], mid[2] - elbow[2]);
  return [0, 1, 2].map((k) => elbow[k] + ((mid[k] - elbow[k]) / reach) * Math.min(0.38, reach * 0.85)) as P3;
}

/** The man's anatomical right arm, by where it is at rest: +Z, whatever its bone is called. */
function rightSide(glb: GlbFile, man: string): 'L' | 'R' {
  const world = nodeWorlds(glb, new Map(), 0);
  const z = (s: string): number => world[glb.json.nodes!.findIndex((n) => n.name === `${man}_upperarm_${s}`)][14];
  return z('L') > z('R') ? 'L' : 'R';
}

/** G9: the hands hold what the clip says they hold. Each row: the man, which hand, and what it must touch. */
describe('G9: hands on the gun and the loads', () => {
  const ROWS: readonly (readonly [string, readonly string[], string, 'right' | 'left', (d: Drawn) => boolean])[] = [
    ['the right grip', ['idle', 'fire'], 'hmg_gun', 'right', (d) => d.bone === 'hmg_dep_gun' && d.role === 'wood'],
    ['the left grip', ['idle', 'fire'], 'hmg_gun', 'left', (d) => d.bone === 'hmg_dep_gun' && d.role === 'wood'],
    ['the carried barrel', ['move', 'moveFire'], 'hmg_gun', 'right', (d) => d.bone === 'hmg_carry_gun'],
    ['the folded tripod', ['move', 'moveFire'], 'hmg_load', 'left', (d) => d.bone === 'hmg_carry_tripod'],
    ['the box handle', ['move', 'moveFire'], 'hmg_load', 'right', (d) => d.bone === 'hmg_carry_box'],
  ];
  it.each(ROWS)('%s, within 40 mm in %s', (_, clips, man, which, what) => {
    const glb = readGlb(TEAM);
    const right = rightSide(glb, man);
    const side = which === 'right' ? right : right === 'L' ? 'R' : 'L';
    const elbowNode = glb.json.nodes!.findIndex((n) => n.name === `${man}_forearm_${side}`);
    for (const clip of clips) {
      for (const t of keysOf(glb, clip)) {
        const all = drawn(glb, clip, t);
        const m = nodeWorlds(glb, readClip(glb, clip).tracks, t)[elbowNode];
        const tris = all.filter(what).flatMap((d) => d.tris);
        expect(tris.length, `${clip} @${t}: nothing to hold`).toBeGreaterThan(0);
        expect(least([hand(all, man, side, [m[12], m[13], m[14]])], tris), `${clip} @${t}`).toBeLessThanOrEqual(0.04);
      }
    }
  }, 120_000);
});

/** G5: no slung rifle passes through the gun, the tripod or the box, in any clip that draws them together. */
describe('G5: the slung rifles are clear of the gear', () => {
  it.each(TEAM_CLIPS)('%s', (clip) => {
    const glb = readGlb(TEAM);
    let read = 0;
    for (const t of keysOf(glb, clip, 6)) {
      const all = drawn(glb, clip, t);
      const held = all.filter((d) => !MEN.some((m) => d.bone.startsWith(`${m}_`)));
      const gear = held.flatMap((d) => d.tris);
      for (const man of MEN) {
        const rifle = corners(all.filter((d) => d.bone === `${man}_spine` && d.role === 'weapon'));
        expect(rifle.length, `${man} rifle`).toBeGreaterThan(0);
        read++;
        expect(least(rifle, gear), `${clip} @${t} ${man}`).toBeGreaterThan(0.01);
        const own = all.filter((d) => d.bone === `${man}_spine` && d.role === 'weapon').flatMap((d) => d.tris);
        expect(least(corners(held), own), `${clip} @${t} ${man}, the gear against his rifle`).toBeGreaterThan(0.01);
      }
    }
    expect(read).toBeGreaterThan(1);
  }, 120_000);

  // The living men, rifles and all, are scaled away here, and the militia's corpses carry none: the only weapon left is
  // the standing gun, its cradle (on `prop`) and its belt (on `hmg_box`).
  it.each(['down', 'wreck'])('%s: no slung rifle is drawn, only the standing gun and its cradle', (clip) => {
    const glb = readGlb(TEAM);
    for (const t of keysOf(glb, clip, 6)) {
      const armed = drawn(glb, clip, t).filter((d) => d.role === 'weapon');
      expect(armed.map((d) => d.bone).sort(), `${clip} @${t}`).toEqual(['hmg_box', 'hmg_dep_gun', 'prop']);
      expect(armed.find((d) => d.bone === 'prop')!.tris.length, `${clip} @${t} cradle`).toBe(196);
    }
  }, 120_000);
});

/**
 * G4: each man buries no more of his arms than he did when the team was built, clip by clip. Zero is not to be had: a
 * cut figure's upper arm starts inside its chest, and `militia_cell`'s own two men read 129 to 249 vertices inside
 * (23 Dec), so no ceiling here passes the militia's worst.
 */
const ARM_INSIDE: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  hmg_gun: { fire: 210, idle: 210, move: 152, moveFire: 152, pinned: 206 },
  hmg_load: { fire: 134, idle: 134, move: 174, moveFire: 174, pinned: 134 },
};
describe('G4: no arm inside the body', () => {
  it.each(MEN.flatMap((man) => TEAM_CLIPS.map((clip) => [man, clip] as const)))('%s %s', (man, clip) => {
    const r = measureArmInBody(TEAM, clip, man);
    expect(r.instants, 'instants drawn').toBeGreaterThan(0);
    expect(r.samples, 'arm vertices').toBeGreaterThan(200);
    expect(ARM_INSIDE[man][clip]).toBeLessThanOrEqual(249);
    expect(r.worstInside, 'arm vertices inside').toBeLessThanOrEqual(ARM_INSIDE[man][clip]);
  }, 120_000);
});

/** G6: neither man stands inside the gun, the tripod or the box. */
describe('G6: the gear stays out of the men', () => {
  const trunkOf = (men: readonly string[]) => (name: string): boolean =>
    men.some((m) => ['head', 'neck', 'spine', 'pelvis', 'thigh_L', 'thigh_R'].some((b) => name === `${m}_${b}`));
  const ROWS: readonly (readonly [string, readonly string[], readonly string[], number])[] = [
    ['prop', ['idle', 'fire', 'pinned'], MEN, 500],
    ['hmg_dep_gun', ['idle', 'fire', 'pinned'], MEN, 500],
    ['hmg_box', ['idle', 'fire', 'pinned'], MEN, 100],
    ['hmg_carry_gun', ['move', 'moveFire'], MEN, 500],
    ['hmg_carry_tripod', ['move', 'moveFire'], MEN, 500],
    ['hmg_carry_box', ['move', 'moveFire'], MEN, 100],
  ];
  it.each(ROWS)('%s', (joint, clips, men, atLeast) => {
    for (const clip of clips) {
      const r = measureMountedPartInBody(TEAM, clip, { roles: ['weapon', 'charge', 'wood'], joint, bodyJoint: trunkOf(men) });
      expect(r.instants, `${clip}: instants drawn`).toBeGreaterThan(0);
      expect(r.samples, `${clip}: gear samples`).toBeGreaterThan(atLeast);
      expect.soft(r.worstInside, `${clip}: samples inside a man`).toBe(0);
    }
  }, 120_000);
});

/**
 * G8: the gun reads as drawn. The game draws metal as albedo x (1 - metalness) under its sky, so the tone judged is that
 * shaded one. The manager's ruling of 23 Dec reverses the plan's mid grey: the steel is near black, like every other gun
 * in the game (the militia rifle's mean is L* 14.7, the recoilless tube's 13.6, the ATGM's 17.9), with lighter steel on
 * the barrel's edges so it does not become a hole at play zoom. So: a mean of 13 to 22, and lighter edges (L* 33 and up)
 * over 8 to 35 % of it. Sampled over each face of the standing gun, weighted by the face's area.
 */
describe('G8: the gun reads', () => {
  const METAL = 0.7;
  const linear = (c: number): number => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const lightness = (y: number): number => (y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y);

  it('the metalness judged by is the one the game draws with', () => {
    expect(surfaceTableFor('clear', true).gunmetal.metalness).toBe(METAL);
  });

  it('the gun\'s steel is near black (L* 13 to 22 shaded) with lighter edges, and the gun is 1,625 mm', () => {
    const glb = readGlb(TEAM);
    const bv = glb.json.bufferViews![glb.json.images![0].bufferView!];
    const img = jpeg.decode(glb.bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength), { useTArray: true });
    const nodes = glb.json.nodes!;
    const names = glb.json.skins![0].joints.map((n) => nodes[n].name!);
    const node = nodes.find((n) => n.name === 'weapon')!;
    const prim = glb.json.meshes![node.mesh!].primitives[0];
    const pos = readAccessor(glb, prim.attributes.POSITION).data;
    const uv = readAccessor(glb, prim.attributes.TEXCOORD_0).data;
    const jt = readAccessor(glb, prim.attributes.JOINTS_0).data;
    const idx = readAccessor(glb, prim.indices!).data;
    let area = 0;
    let sum = 0;
    let light = 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
      if (names[jt[a * 4]] !== 'hmg_dep_gun') continue;
      for (const v of [a, b, c]) {
        lo = Math.min(lo, pos[v * 3]);
        hi = Math.max(hi, pos[v * 3]);
      }
      const e = [0, 1, 2].map((k) => pos[b * 3 + k] - pos[a * 3 + k]);
      const f = [0, 1, 2].map((k) => pos[c * 3 + k] - pos[a * 3 + k]);
      const face = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2;
      const N = 4;
      const n = (N * (N + 1)) / 2;
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N - i; j++) {
          const u = (i + 1 / 3) / N;
          const w = (j + 1 / 3) / N;
          const at = (k: number): number => uv[a * 2 + k] * (1 - u - w) + uv[b * 2 + k] * u + uv[c * 2 + k] * w;
          const px = (Math.floor(at(1) * img.height) * img.width + Math.floor(at(0) * img.width)) * 4;
          const y = (0.2126 * linear(img.data[px]) + 0.7152 * linear(img.data[px + 1]) + 0.0722 * linear(img.data[px + 2])) * (1 - METAL);
          area += face / n;
          sum += lightness(y) * (face / n);
          if (lightness(y) >= 33) light += face / n;
        }
      }
    }
    expect(hi - lo).toBeCloseTo(1.625, 2);
    expect(sum / area, 'mean shaded L*').toBeGreaterThanOrEqual(13);
    expect(sum / area, 'mean shaded L*').toBeLessThanOrEqual(22);
    expect(light / area, 'share of lighter edges').toBeGreaterThanOrEqual(0.08);
    expect(light / area, 'share of lighter edges').toBeLessThanOrEqual(0.35);
  });
});

/**
 * G9, at every key of the gun served and carried: where each hand closes (85 % of the way to the far tenth of the
 * forearm's skin, as the motion step seats it) is within `GRIP_MM` of the place it holds, taken from the part's own
 * `points.json` and hung on the joint that carries it.
 */
describe('G9: the hands stay on the grips at every key', () => {
  const GRIP_MM = 5;
  /** `hmg_team_build.py`'s GUN_BALANCE: the carried gun's joint sits at this point of the gun. */
  const BALANCE: P3 = [0.2, 0.195, 0];
  const POINTS = JSON.parse(readFileSync(fileURLToPath(new URL('../../art/parts/hmg_team/points.json', import.meta.url)), 'utf8')) as {
    gun: Record<'grip_l' | 'grip_r' | 'barrel_hold' | 'trunnion', P3>;
    folded: Record<'shoulder' | 'leg_hold', P3>;
  };
  const from = (p: P3, o: P3): P3 => [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
  /** Man, anatomical hand, the gear joint, the place on it from that joint's rest, the clips. */
  const ROWS: readonly (readonly [string, 'right' | 'left', string, P3, readonly string[]])[] = [
    // the standing gun's joint is its trunnion, where it would swing on the tripod
    ['hmg_gun', 'right', 'hmg_dep_gun', from(POINTS.gun.grip_r, POINTS.gun.trunnion), ['idle', 'fire']],
    ['hmg_gun', 'left', 'hmg_dep_gun', from(POINTS.gun.grip_l, POINTS.gun.trunnion), ['idle', 'fire']],
    ['hmg_gun', 'right', 'hmg_carry_gun', from(POINTS.gun.barrel_hold, BALANCE), ['move', 'moveFire']],
    ['hmg_load', 'left', 'hmg_carry_tripod', from(POINTS.folded.leg_hold, POINTS.folded.shoulder), ['move', 'moveFire']],
    ['hmg_load', 'right', 'hmg_carry_box', [0, 0, 0], ['move', 'moveFire']],
    // the belt is on the standing tripod's joint, whose rest is the ground under the socket
    ['hmg_load', 'right', 'prop', [0.021, 1.011, -0.465], ['idle', 'fire']],
  ];

  it.each(ROWS)('%s %s hand on %s', (man, side, gear, place, clips) => {
    const glb = readGlb(TEAM);
    const skin = glb.json.skins![0];
    const nodes = glb.json.nodes!;
    const names = skin.joints.map((n) => nodes[n].name!);
    const ibm = readAccessor(glb, skin.inverseBindMatrices!);
    const rest = (joint: string): P3 => {
      const m = ibm.data.subarray(names.indexOf(joint) * 16, names.indexOf(joint) * 16 + 16);
      return [0, 4, 8].map((o) => -(m[o] * m[12] + m[o + 1] * m[13] + m[o + 2] * m[14])) as P3;
    };
    const right = rest(`${man}_upperarm_L`)[2] > rest(`${man}_upperarm_R`)[2] ? 'L' : 'R';
    const bone = `${man}_forearm_${(side === 'right') === (right === 'L') ? 'L' : 'R'}`;
    const elbow = rest(bone);
    const own: P3[] = [];
    for (const node of nodes) {
      if (node.mesh === undefined || node.name === 'weapon') continue;
      const prim = glb.json.meshes![node.mesh].primitives[0];
      const pos = readAccessor(glb, prim.attributes.POSITION).data;
      const jt = readAccessor(glb, prim.attributes.JOINTS_0).data;
      for (let v = 0; v < jt.length / 4; v++) if (names[jt[v * 4]] === bone) own.push([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
    }
    expect(own.length, `${bone} vertices`).toBeGreaterThan(50);
    const far = own.map((p) => Math.hypot(...from(p, elbow)));
    const cut = [...far].sort((a, b) => a - b)[Math.floor(far.length * 0.9)];
    const end = own.filter((_, i) => far[i] >= cut);
    const mid = [0, 1, 2].map((k) => end.reduce((s, p) => s + p[k], 0) / end.length) as P3;
    const reach = Math.hypot(...from(mid, elbow));
    const hand = [0, 1, 2].map((k) => elbow[k] + ((mid[k] - elbow[k]) / reach) * Math.min(0.38, reach * 0.85)) as P3;
    const held = [0, 1, 2].map((k) => rest(gear)[k] + place[k]) as P3;
    const at = (m: ArrayLike<number>, p: P3): P3 =>
      [0, 1, 2].map((k) => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]) as P3;
    for (const clip of clips) {
      const { tracks } = readClip(glb, clip);
      const times = [...new Set([...tracks.values()].flatMap((t) => [...t.times]))];
      expect(times.length, `${clip} keys`).toBeGreaterThan(20);
      let worst = 0;
      for (const t of times) {
        const mats = computeSkinMats(skin, nodeWorlds(glb, tracks, t), ibm);
        worst = Math.max(worst, Math.hypot(...from(at(mats[names.indexOf(bone)], hand), at(mats[names.indexOf(gear)], held))));
      }
      expect.soft(worst * 1000, `${clip}: mm`).toBeLessThanOrEqual(GRIP_MM);
    }
  }, 120_000);
});

/**
 * G16 (the manager, 23 Dec): the gunner is braced and looks along the gun, not a man standing beside it. In `idle` and
 * `fire`: the eyes on the line over the two sights, behind the rear one; the foot on his own left ahead; the trunk
 * leaning in. The sight tops are literals from the part (gun frame x, height over the pin's foot), hung at the socket;
 * the eye is where the face has it at rest, carried by the head joint.
 */
describe('G16: the gunner is braced, eyes behind the sights', () => {
  const SOCKET: P3 = [0.45, 1.205, 0];
  const REAR = { x: -0.128, y: 0.32 };
  const FRONT = { x: 0.921, y: 0.272 };
  const EYE_FROM_HEAD: P3 = [0.078, 0.121, 0];

  it.each(['idle', 'fire'])('%s', (clip) => {
    const glb = readGlb(TEAM);
    const skin = glb.json.skins![0];
    const nodes = glb.json.nodes!;
    const node = (name: string): number => nodes.findIndex((n) => n.name === name);
    const ibm = readAccessor(glb, skin.inverseBindMatrices!);
    const slot = skin.joints.indexOf(node('hmg_gun_head'));
    const m = ibm.data.subarray(slot * 16, slot * 16 + 16);
    const headRest = [0, 4, 8].map((o) => -(m[o] * m[12] + m[o + 1] * m[13] + m[o + 2] * m[14]));
    const eyeRest = [0, 1, 2].map((k) => headRest[k] + EYE_FROM_HEAD[k]);
    const right = rightSide(glb, 'hmg_gun');
    const left = right === 'L' ? 'R' : 'L';
    const { tracks } = readClip(glb, clip);
    for (const t of keysOf(glb, clip)) {
      const world = nodeWorlds(glb, tracks, t);
      const at = (name: string): P3 => [world[node(name)][12], world[node(name)][13], world[node(name)][14]];
      // inverse bind, then the posed joint: m4 column-major
      const local = [0, 1, 2].map((k) => m[k] * eyeRest[0] + m[4 + k] * eyeRest[1] + m[8 + k] * eyeRest[2] + m[12 + k]);
      const w = world[node('hmg_gun_head')];
      const eye = [0, 1, 2].map((k) => w[k] * local[0] + w[4 + k] * local[1] + w[8 + k] * local[2] + w[12 + k]) as P3;
      expect(at(`hmg_gun_foot_${left}`)[0] - at(`hmg_gun_foot_${right}`)[0], `${clip} @${t}: left foot ahead, m`).toBeGreaterThanOrEqual(0.25);
      const [pelvis, neck] = [at('hmg_gun_pelvis'), at('hmg_gun_neck')];
      const leanDeg = (Math.atan2(neck[0] - pelvis[0], neck[1] - pelvis[1]) * 180) / Math.PI;
      expect(leanDeg, `${clip} @${t}: the trunk leans in`).toBeGreaterThanOrEqual(8);
      expect(leanDeg, `${clip} @${t}: a little, not a crouch`).toBeLessThanOrEqual(25);
      const rear = SOCKET[0] + REAR.x;
      const line = SOCKET[1] + REAR.y + ((eye[0] - rear) * (FRONT.y - REAR.y)) / (FRONT.x - REAR.x);
      expect(eye[0], `${clip} @${t}: the eye is behind the rear sight`).toBeLessThan(rear - 0.15);
      expect(Math.abs(eye[1] - line), `${clip} @${t}: the eye on the sight line, m`).toBeLessThanOrEqual(0.04);
      expect(Math.abs(eye[2] - SOCKET[2]), `${clip} @${t}: the eye over the gun, m`).toBeLessThanOrEqual(0.07);
    }
  }, 120_000);
});

/**
 * G17 (plan section 6, the march): a man with 34 kg on one shoulder does not stride out. The plan asks for a 0.72 m
 * step (0.75 at most), which cannot be had: `mesh_gait.test.ts` holds a walk under 2 m/s to fewer than 2.4 steps a
 * second, and at the unit's 1.8 m/s that is a step over 0.75 m. So this pins the shortest walk that gate allows.
 * `rl_gait.strideM` is one cycle, two steps, as the gait pass measured it on these bytes (G11 holds the declaration to
 * a fresh measure).
 */
describe('G17: the march is short quick steps', () => {
  it('steps 0.65 to 0.775 m in move and moveFire', () => {
    const glb = readGlb(fileURLToPath(new URL('../../art/meshes/hmg_team.glb', import.meta.url)));
    const gait = (glb.json.scenes![0] as { extras?: { rl_gait?: Record<string, { strideM: number }> } }).extras?.rl_gait;
    for (const clip of ['move', 'moveFire']) {
      const step = (gait?.[clip]?.strideM ?? 0) / 2;
      expect(step, `${clip}: step, m`).toBeLessThanOrEqual(0.775);
      expect(step, `${clip}: step, m`).toBeGreaterThanOrEqual(0.65);
    }
  });
});
