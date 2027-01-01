/**
 * What a man wears in front gives way when he lies on it (GH-2961). His kit's groin plate, belt buckle and vest, and a scrap of
 * magazine the sculpt left at his belly, stand 7 to 170 mm out in front of his own chest and hips. All of it is stiff, on spine
 * and pelvis, and all kits share one death clip: so with it, no pose brought him to the ground, and the man who wears none of it
 * hung in the air as high.
 *
 * So whatever stands further out than his body at the same height gets a bone of its own (`FRONTS`), and the ground presses that
 * straight into him, as far as it needs to. He lies on the place: nothing of it shows, and only the faces that run round his side
 * stretch. The bones are leaves with no key in any living clip, so a living man wears everything exactly where he did.
 *
 * Five bones and not two: the ragdoll takes a leaf 0.35 m long (`LIMB_LEAF_M`) for a thing carried on a strap. Scrap and vest in
 * one piece were just that on f1, f0's whole vest at the first armour tier, and a belt from hip to hip on all three: it would have
 * dropped off them. `ragdoll-rig.test.ts` counts the bodies.
 */
import type { Document, Node } from '@gltf-transform/core';
import { add, qconj, qrot, scale, type V3 } from './math';
import { addBone, writeTrack } from './edit';
import type { PosedMesh } from './posed-mesh';
import { clipRange, Rig, tracksOf, type Pose } from './rig';

/** Each new bone, the one it hangs from, the mesh whose vertices it takes, and which side of him (0: both). */
const FRONTS = [
  ['frontscrap', 'spine', 'uniform', 0],
  ['frontvest_L', 'spine', 'kit_uniform', -1], ['frontvest_R', 'spine', 'kit_uniform', 1],
  ['frontbelt_L', 'pelvis', 'kit_uniform', -1], ['frontbelt_R', 'pelvis', 'kit_uniform', 1],
] as const;
export type Front = (typeof FRONTS)[number][0];
/** What every kit puts in front of a man; the scrap is the Rifle Squad's own sculpt's. */
export const KIT_FRONTS: readonly Front[] = ['frontvest_L', 'frontvest_R', 'frontbelt_L', 'frontbelt_R'];
export const frontBones = (prefix: string, fronts: readonly Front[]): readonly string[] => fronts.map((name) => `${prefix}_${name}`);
/** In the rest every man faces along +x. */
const AHEAD: V3 = [1, 0, 0];
/** Soft stuff against a belly: more than this and it would come out at his back (m). */
const PRESS_MAX_M = 0.25;
/** Kit is measured against his own body this far above and below it (m). */
const BAND_M = 0.04;
/** A piece of the sculpt with fewer faces than this hangs loose; the man himself is one piece of 8,000. */
const LOOSE_FACES = 200;
const spot = (p: ArrayLike<number>): string => [0, 1, 2].map((k) => Math.round(p[k] * 1e4)).join();

/** The loose scraps of the uniform: each place of one, and the scrap it is of. */
function scraps(doc: Document): Map<string, string> {
  const owner = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (owner.get(r) !== r) r = owner.get(r)!;
    return r;
  };
  const faces: string[] = [];
  const near = (p: ArrayLike<number>): string => [0, 1, 2].map((k) => Math.round(p[k] * 5e3)).join();
  const places = new Map<string, Set<string>>();
  for (const node of doc.getRoot().listNodes()) {
    if (node.getMesh()?.getName() !== 'uniform') continue;
    for (const prim of node.getMesh()!.listPrimitives()) {
      const pos = prim.getAttribute('POSITION')!;
      const n = prim.getIndices()?.getCount() ?? pos.getCount();
      for (let i = 0; i < n; i += 3) {
        const face = [0, 1, 2].map((k) => {
          const p = pos.getElement(prim.getIndices()?.getScalar(i + k) ?? i + k, []);
          const key = near(p);
          if (!owner.has(key)) owner.set(key, key);
          if (!places.has(key)) places.set(key, new Set());
          places.get(key)!.add(spot(p));
          return key;
        });
        for (const k of face) owner.set(find(k), find(face[0]));
        faces.push(face[0]);
      }
    }
  }
  const count = new Map<string, number>();
  for (const f of faces) count.set(find(f), (count.get(find(f)) ?? 0) + 1);
  return new Map([...owner.keys()].filter((k) => (count.get(find(k)) ?? 0) < LOOSE_FACES).flatMap((k) => [...places.get(k)!].map((p) => [p, find(k)] as const)));
}

/**
 * Every vertex mostly on `from` that `gives` says so for hangs on `to` by the same weight. The sculpt's weights are soft, and stay
 * as they are, or a living man would change (`rebind` in `edit.ts` makes a vertex rigid). Returns how many.
 */
function handOver(rig: Rig, from: Node, to: Node, gives: (mesh: string, p: readonly number[]) => boolean): number {
  const [a, b] = [from, to].map((n) => rig.skin.listJoints().indexOf(n));
  let moved = 0;
  for (const node of rig.skinNode) {
    const name = node.getMesh()?.getName() ?? '';
    if (name !== 'uniform' && name !== 'kit_uniform') continue;
    for (const prim of node.getMesh()!.listPrimitives()) {
      const [pos, joints, weights] = ['POSITION', 'JOINTS_0', 'WEIGHTS_0'].map((s) => prim.getAttribute(s)!);
      for (let i = 0; i < pos.getCount(); i++) {
        const w: number[] = weights.getElement(i, []);
        const j: number[] = joints.getElement(i, []);
        if (j[w.indexOf(Math.max(...w))] !== a || !gives(name, pos.getElement(i, []))) continue;
        joints.setElement(i, j.map((x) => (x === a ? b : x)));
        moved++;
      }
    }
  }
  return moved;
}

/** Gives each man's front its bones, still where it was in every clip. Returns how many vertices each took. */
export function addFronts(doc: Document, prefixes: readonly string[], fronts: readonly Front[], deathClips: readonly string[]): Record<string, number> {
  const loose = scraps(doc);
  const moved: Record<string, number> = {};
  for (const prefix of prefixes) {
    for (const [name, on, worn, side] of FRONTS) {
      if (!fronts.includes(name)) continue;
      let rig = new Rig(doc);
      const from = rig.node(`${prefix}_${on}`);
      const at = rig.restWorld.get(from)!;
      const joint = rig.skin.listJoints().indexOf(from);
      const body: V3[] = [];
      const hangs: V3[] = [];
      for (const node of rig.skinNode) {
        if (node.getMesh()?.getName() !== 'uniform') continue;
        for (const prim of node.getMesh()!.listPrimitives()) {
          const [pos, joints, weights] = ['POSITION', 'JOINTS_0', 'WEIGHTS_0'].map((s) => prim.getAttribute(s)!);
          for (let i = 0; i < pos.getCount(); i++) {
            const w: number[] = weights.getElement(i, []);
            const p = pos.getElement(i, []);
            if (joints.getElement(i, [])[w.indexOf(Math.max(...w))] !== joint) continue;
            if (loose.has(spot(p))) hangs.push([p[0], p[1], p[2]]);
            else body.push([p[0], p[1], p[2]]);
          }
        }
      }
      if (body.length === 0) throw new Error(`worn front: nothing of ${prefix}'s body is on his ${on}`);
      /** How far out his own body stands at this height. */
      const own = (y: number): number => body.reduce((m, p) => (Math.abs(p[1] - y) <= BAND_M && p[0] > m ? p[0] : m), at.t[0]);
      // A scrap goes whole, or stays whole: one that hangs at his side holds nobody up.
      const out = new Set(hangs.filter((p) => p[0] > own(p[1])).map((p) => loose.get(spot(p))));
      const bone = addBone(doc, rig, `${prefix}_${name}`, from, at);
      rig = new Rig(doc);
      moved[bone.getName()] = handOver(rig, rig.node(`${prefix}_${on}`), bone, (mesh, p) => mesh === worn && (side === 0 || (p[2] >= at.t[2]) === (side > 0)) && (worn === 'kit_uniform' ? p[0] > own(p[1]) : out.has(loose.get(spot(p)) ?? '')));
      if (moved[bone.getName()] < 20) throw new Error(`worn front: only ${moved[bone.getName()]} vertices stand in front of ${prefix}'s ${on}`);
      for (const anim of doc.getRoot().listAnimations()) {
        if (!deathClips.includes(anim.getName())) continue;
        const [a, b] = clipRange(tracksOf(anim));
        const t = bone.getTranslation();
        writeTrack(doc, anim, bone, 'translation', [a, b], [...t, ...t]);
      }
    }
  }
  return moved;
}

/** The way the ground presses it, straight back into the man, in its parent's frame. */
export function inwards(rig: Rig, bone: Node): V3 {
  return qrot(qconj(rig.restWorld.get(rig.parent.get(bone)!)!.r), scale(AHEAD, -1));
}

/** `pose` with what `bone` carries pressed in by `by` (m) along `into`. */
export function pressed(pose: Pose, bone: Node, into: V3, by: number): Pose {
  const x = pose.get(bone)!;
  return new Map(pose).set(bone, { ...x, t: add(x.t, scale(into, by)) });
}

/** How far (m) it must be pressed in until all of it is at or over `ground` in this pose. */
export function pressFor(rig: Rig, mesh: PosedMesh, bone: Node, pose: Pose, into: V3, ground: number): number {
  const verts: number[] = [];
  mesh.dominant.forEach((b, v) => { if (b === bone) verts.push(v); });
  const rise = qrot(rig.worldOf(rig.parent.get(bone)!, pose).r, into)[1];
  let by = 0;
  // Rigid, it would rise evenly with the push and one step would do; a few of the scrap's vertices hang partly on another bone.
  for (let i = 0; i < 12; i++) {
    const pos = mesh.positions(pressed(pose, bone, into, by));
    const short = ground - verts.reduce((m, v) => Math.min(m, pos[v * 3 + 1]), Infinity);
    if (short <= 1e-5) return by;
    by += short / rise;
    if (rise < 0.2 || by > PRESS_MAX_M) break;
  }
  throw new Error(`worn front: ${bone.getName()} is in the ground and cannot be pressed clear of it`);
}
