/**
 * GH-3184: each civilian and the Sarim fighter, laid down, pulled and carried as himself, read on the shipped files.
 * The medics are posed by their own clips; every point is a drawn vertex. Metres, in the unit's frame (x ahead, y up, z right).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, type MeshUnitTemplate } from './mesh-unit';
import { WEARS_KEY } from './light-casualty';
import { dropLeft, FALL_S, layOwnCasualty, leaveBehind, leaveOff, OWN_FIGURES, ownShapeOf, poseOwnInHands, poseOwnOnGround, raiseOwnCasualty, type OwnCasualty, type OwnShape } from './own-casualty';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const FILES = {
  civilian_child: 'civilians/civilian_child', civilian_woman: 'civilians/civilian_woman', farm_worker: 'civilians/farm_worker',
  office_worker: 'civilians/office_worker', wounded_sarim: 'wounded_sarim',
} as const;
type Name = keyof typeof FILES;
const NAMES = Object.keys(FILES) as Name[];
const STANDING = NAMES.filter((n) => n !== 'wounded_sarim');
type P = readonly [number, number, number];

const templates = new Map<string, MeshUnitTemplate>();
beforeAll(async () => {
  for (const n of [...NAMES, 'inf_medic_squad'] as const) {
    const file = n === 'inf_medic_squad' ? n : FILES[n];
    const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${file}.glb`));
    templates.set(n, buildMeshUnitTemplate(gltf, n === 'inf_medic_squad' ? 'kdf' : n === 'wounded_sarim' ? 'enemy' : 'civilian', n, true));
  }
});

/** Every drawn vertex under `root`, or only those of `bones`. */
function drawn(root: THREE.Object3D, bones?: RegExp, meshes: (m: THREE.Object3D) => boolean = () => true): P[] {
  const out: P[] = [];
  const v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh || !meshes(m)) return;
    const [index, weight] = [m.geometry.getAttribute('skinIndex'), m.geometry.getAttribute('skinWeight')];
    for (let i = 0; i < index.count; i++) {
      if (bones) {
        let k = 0;
        for (let j = 1; j < 4; j++) if (weight.getComponent(i, j) > weight.getComponent(i, k)) k = j;
        if (!bones.test(m.skeleton.bones[index.getComponent(i, k)].name)) continue;
      }
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
      out.push([v.x, v.y, v.z]);
    }
  });
  return out;
}
const low = (p: readonly P[]): number => p.reduce((m, q) => Math.min(m, q[1]), Infinity);
const mean = (p: readonly P[], k: number): number => p.reduce((m, q) => m + q[k], 0) / p.length;
const at = (root: THREE.Object3D, name: string): THREE.Vector3 => {
  root.updateMatrixWorld(true);
  return root.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
};

/** A figure in a clip's pose, at life size. */
function stand(n: string, clip: 'idle' | 'move' | 'idleWounded' | 'drag' | 'carry', t = 0): THREE.Object3D {
  const template = templates.get(n)!;
  const root = cloneSkinned(template.root);
  root.scale.setScalar(1);
  const mixer = new THREE.AnimationMixer(root);
  mixer.clipAction(template.clips.get(clip)!).play();
  mixer.update(t);
  root.updateMatrixWorld(true);
  return root;
}
function laid(n: Name, fallen = true, shape: OwnShape = ownShapeOf(templates.get(n)!, n)!): { root: THREE.Object3D; man: OwnCasualty } {
  const root = stand(n, n === 'wounded_sarim' ? 'idleWounded' : 'idle');
  return { root, man: layOwnCasualty(root, shape, 0, fallen) };
}
/** Held long enough for the change of hold to be over. */
function held(n: Name, clip: 'drag' | 'carry', t: number, shape?: OwnShape): { him: P[]; root: THREE.Object3D; rig: THREE.Object3D } {
  const { root, man } = laid(n, true, shape);
  const rig = stand('inf_medic_squad', clip, t);
  for (let k = 0; k < 10; k++) poseOwnInHands(man, clip, rig, 0.1);
  return { him: drawn(root), root, rig };
}
const soldier = (m: THREE.Object3D): boolean => m.userData[WEARS_KEY] !== undefined;

/** What is wrong with how a standing figure lies. */
function lieBreaks(n: Name, shape?: OwnShape): string[] {
  const { root } = laid(n, true, shape);
  const all = drawn(root);
  const out: string[] = [];
  if (low(all) < 0) out.push('under the ground');
  if (low(all) > 0.01) out.push('off the ground');
  const [hips, neck, head] = ['Hips', 'neck', 'Head'].map((b) => at(root, b));
  const under = (from: number, to: number): number => low(all.filter((p) => p[0] >= from && p[0] < to && Math.abs(p[2]) < 0.12));
  if (under(neck.x - 0.19, neck.x) > 0.065) out.push('shoulders in the air');
  if (under(hips.x - 0.12, hips.x + 0.06) > 0.065) out.push('seat in the air');
  const heels = drawn(root, /Foot$|Toe/);
  if (low(heels) > 0.03) out.push('heels in the air');
  if (!(mean(heels, 0) < hips.x && hips.x < neck.x && neck.x < head.x)) out.push('not head first');
  // Toes up: he is on his back.
  if (!(at(root, 'LeftToeBase').y > at(root, 'LeftFoot').y + 0.04)) out.push('not on his back');
  for (const side of ['Left', 'Right']) {
    const hand = at(root, `${side}Hand`);
    const arm = at(root, `${side}Arm`);
    if (!(hand.x < arm.x - 0.2 && Math.abs(hand.z) < 0.4 && hand.y > 0 && hand.y < 0.3)) out.push(`${side} arm not at his side`);
  }
  return out;
}

describe('a casualty of his own shape (GH-3184)', () => {
  it('has a row for every civilian and the Sarim fighter, and none for a KDF soldier', () => {
    expect(Object.keys(OWN_FIGURES).sort()).toEqual([...NAMES].sort());
    expect(ownShapeOf(templates.get('inf_medic_squad')!, 'inf_medic_squad')).toBeNull();
  });

  it.each(STANDING)('%s lies on the back, on the ground, arms at the sides', (n) => {
    expect(lieBreaks(n)).toEqual([]);
  });

  it('control: laid 3 cm lower, tipped 12 degrees or face down, that is seen', () => {
    const shape = ownShapeOf(templates.get('office_worker')!, 'office_worker')!;
    expect(lieBreaks('office_worker', { ...shape, p: shape.p.clone().add(new THREE.Vector3(0, -0.03, 0)) })).toContain('under the ground');
    const tip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.21);
    expect(lieBreaks('office_worker', { ...shape, q: tip.multiply(shape.q) }).length).toBeGreaterThan(0);
    const over = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    expect(lieBreaks('office_worker', { ...shape, q: over.multiply(shape.q) })).toContain('not on his back');
  });

  it('the farm worker\'s hoe lies there in one piece, and stays there when he is taken', () => {
    /** How far the handle is off the straight line between its ends, metres. */
    const kink = (root: THREE.Object3D): number => {
      const p = drawn(root, undefined, (m) => m.name === 'wood').map((v) => new THREE.Vector3(...v));
      const g = (root.getObjectByName('wood_left') as THREE.Mesh | undefined)?.geometry.getAttribute('position');
      for (let i = 0; g && i < g.count; i++) p.push(new THREE.Vector3().fromBufferAttribute(g, i));
      const a = p.reduce((x, y) => (y.distanceTo(p[0]) > x.distanceTo(p[0]) ? y : x));
      const b = p.reduce((x, y) => (y.distanceTo(a) > x.distanceTo(a) ? y : x));
      const way = b.clone().sub(a).normalize();
      return Math.max(...p.map((v) => v.clone().sub(a).cross(way).length()));
    };
    const stands = kink(stand('farm_worker', 'idle'));
    expect(kink(laid('farm_worker').root)).toBeLessThan(stands + 0.01);
    const root = stand('farm_worker', 'idle');
    const man = layOwnCasualty(root, ownShapeOf(templates.get('farm_worker')!, 'farm_worker')!, -Math.PI, true); // his head ahead, as his unit's root is
    const lies = drawn(root, undefined, (m) => /^(wood|metal)$/.test(m.name));
    const left = leaveBehind(man)!;
    expect(left.position.y).toBeGreaterThan(0.15); // off him, and down
    for (let k = 0; k < 8; k++) dropLeft(left, 0.025);
    expect(left.position.y).toBe(0);
    left.updateMatrixWorld(true);
    const stays: P[] = [];
    left.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      const g = (o as THREE.Mesh).geometry;
      const normal = g.getAttribute('normal');
      for (let i = 0; i < normal.count; i++) {
        expect(new THREE.Vector3().fromBufferAttribute(normal, i).length()).toBeCloseTo(1, 3);
        const v = new THREE.Vector3().fromBufferAttribute(g.getAttribute('position'), i).applyMatrix4(o.matrixWorld);
        stays.push([v.x, v.y, v.z]);
      }
    });
    expect(stays.length).toBe(lies.length);
    const far = (a: readonly P[], b: readonly P[]): number => Math.max(...a.map((p) => Math.min(...b.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])))));
    // Where it lay on him, but on the ground: it touches at both ends, and nothing of it is under.
    const seen = (p: readonly P[]): P[] => p.map(([x, , z]) => [x, 0, z]);
    expect(far(seen(stays), seen(lies))).toBeLessThan(0.12);
    expect(far(seen(lies), seen(stays))).toBeLessThan(0.15);
    expect(Math.max(...stays.map((p) => p[1]))).toBeLessThan(0.25);
    expect(low(stays)).toBeGreaterThan(-1e-4);
    for (const end of [(p: P) => p[0] < -0.7, (p: P) => p[0] > 0.1]) expect(low(stays.filter(end))).toBeLessThan(0.03);
    // Straight again: in his hand the handle bends.
    expect(kink(left)).toBeLessThan(0.06);
    for (const n of ['wood', 'metal']) expect(root.getObjectByName(n)!.visible).toBe(false);
    leaveOff(man, true);
    for (const n of ['wood', 'metal']) expect(root.getObjectByName(n)!.visible).toBe(true);
    for (const n of NAMES.filter((x) => x !== 'farm_worker')) expect(leaveBehind(laid(n).man)).toBeNull();
  });

  it.each(STANDING)('%s falls there from standing: never under the ground, no jump', (n) => {
    const { root, man } = laid(n, false);
    const start = drawn(stand(n, 'idle'));
    const first = drawn(root);
    // From how he stood, seen in his own frame turned to where his head will point.
    expect(Math.max(...first.map((p, i) => Math.hypot(p[0] + start[i][0], p[1] - start[i][1], p[2] + start[i][2])))).toBeLessThan(1e-4);
    let was = at(root, 'Head');
    for (let t = 0; t < FALL_S + 0.05; t += 0.025) {
      poseOwnOnGround(man, 0.025);
      expect(low(drawn(root)), `at ${t.toFixed(2)} s`).toBeGreaterThan(-0.005);
      const now = at(root, 'Head');
      expect(now.distanceTo(was), `his head at ${t.toFixed(2)} s`).toBeLessThan(0.3);
      was = now;
    }
    expect(at(root, 'Head').y).toBeLessThan(0.35);
  });

  it.each(STANDING)('%s falls out of any step of a walk, and gets up again, never under the ground', (n) => {
    const s = templates.get(n)!.clips.get('move')!.duration;
    const lows: number[] = [];
    for (let k = 0; k < 8; k++) {
      const root = stand(n, 'move', (k / 8) * s);
      const man = layOwnCasualty(root, ownShapeOf(templates.get(n)!, n)!, 0, false);
      const dip = Math.min(0, low(drawn(root)));
      for (let t = 0; t < FALL_S; t += 0.03) { poseOwnOnGround(man, 0.03); lows.push(low(drawn(root)) - dip); }
      man.walked = 1;
      for (let t = 0; t < FALL_S && man.fallen > 0; t += 0.03) { poseOwnOnGround(man, 0.03); lows.push(low(drawn(root)) - dip); }
      expect(man.fallen, 'on his feet').toBe(0);
    }
    expect(Math.min(...lows)).toBeGreaterThan(-0.006);
  });

  it.each(NAMES)('%s is pulled by the shoulders, heels on the ground', (n) => {
    for (const t of [0, 0.3, 0.6]) {
      const { him, rig, root } = held(n, 'drag', t);
      expect(low(him), 'under the ground').toBeGreaterThan(-0.005);
      expect(low(him), 'off the ground').toBeLessThan(0.04);
      const nape = at(rig, 'med_a_casualty_nape');
      expect(at(root, n === 'wounded_sarim' ? 'w0_neck' : 'neck').distanceTo(nape)).toBeLessThan(0.01);
      for (const [fore, side] of [['med_a_forearm_R', 1], ['med_b_forearm_L', -1]] as const) {
        const elbow = at(rig, fore);
        const arm = drawn(rig, new RegExp(`^${fore}$`), (m) => !soldier(m));
        const far = [...arm].sort((a, b) => Math.hypot(b[0] - elbow.x, b[1] - elbow.y, b[2] - elbow.z) - Math.hypot(a[0] - elbow.x, a[1] - elbow.y, a[2] - elbow.z)).slice(0, 40);
        let gap = Infinity;
        for (const h of far) for (const q of him) gap = Math.min(gap, Math.hypot(q[0] - h[0], q[1] - h[1], q[2] - h[2]));
        expect(gap, `${fore} (${side}) to him`).toBeLessThan(0.06);
      }
    }
  });

  it.each(NAMES)('%s lies on the stretcher, level with where the soldier lies', (n) => {
    for (const t of [0, 0.3, 0.6]) {
      const { him, rig } = held(n, 'carry', t);
      const his = drawn(rig, undefined, soldier);
      expect(Math.abs(low(him) - low(his))).toBeLessThan(0.02);
      const xs = him.map((p) => p[0]);
      expect(Math.max(...xs)).toBeLessThan(Math.max(...his.map((p) => p[0])) + 0.1);
      expect(Math.min(...xs)).toBeGreaterThan(-1.15);
      expect(Math.max(...him.map((p) => Math.abs(p[2])))).toBeLessThan(0.46);
    }
  });

  it('control: a man left lying on the ground is on no stretcher and in nobody\'s hands', () => {
    const { root } = laid('farm_worker');
    const rig = stand('inf_medic_squad', 'carry');
    expect(Math.abs(low(drawn(root)) - low(drawn(rig, undefined, soldier)))).toBeGreaterThan(0.5);
    expect(at(root, 'neck').distanceTo(at(stand('inf_medic_squad', 'drag'), 'med_a_casualty_nape'))).toBeGreaterThan(0.3);
  });

  it.each(['office_worker', 'wounded_sarim'] as const)('%s: a change from lying to the pull and back has no jump, and he can stand again', (who) => {
    const { root, man } = laid(who);
    const before = drawn(root);
    const rig = stand('inf_medic_squad', 'drag');
    poseOwnInHands(man, 'drag', rig, 0);
    const jump = (a: P[], b: P[]): number => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1], p[2] - b[i][2])));
    expect(jump(before, drawn(root))).toBeLessThan(0.02);
    for (let k = 0; k < 10; k++) poseOwnInHands(man, 'drag', rig, 0.1);
    const pulled = drawn(root);
    expect(jump(before, pulled)).toBeGreaterThan(0.3);
    poseOwnOnGround(man, 0);
    expect(jump(pulled, drawn(root))).toBeLessThan(0.02);
    raiseOwnCasualty(man);
    expect(root.getObjectByName('own_casualty')).toBeUndefined();
    expect(jump(drawn(stand(who, who === 'wounded_sarim' ? 'idleWounded' : 'idle')), drawn(root))).toBeLessThan(0.001);
  });
});
