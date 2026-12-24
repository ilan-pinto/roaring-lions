/**
 * The cloth a posed sculpt tears (GH-3112). A figure bought as ONE sculpt, rifle in hands, has his arms, his rifle and his chest in one
 * skin wherever they touched. Skinned to a skeleton, a face with one corner on the arm and another on the chest is pulled into a thread as
 * soon as the arm leaves the chest; and the bits of rifle and sleeve that hung on the chest by such faces stay behind in the air.
 *
 * This finds both, and takes them away. `pulledFaces` finds the first by posing every clip; `scrapFaces` the bits that ride his trunk and are
 * no part of it. What they leave open is for the caller to close: a pass that cuts and does not close leaves holes.
 */
import type { Document, Primitive } from '@gltf-transform/core';
import { PosedMesh } from './posed-mesh';
import { clipRange, Rig, tracksOf } from './rig';

/** One primitive a man's body is drawn from, with the number its first vertex has in `PosedMesh.positions`. */
export interface BodyPrim {
  readonly prim: Primitive;
  readonly mesh: string;
  readonly base: number;
}

/** A face, as the primitive it is in and where its three corners start in that primitive's index. */
export interface Face {
  readonly body: BodyPrim;
  readonly at: number;
}

export interface Torn {
  /** An edge longer than this in some clip (m) ... */
  readonly overM: number;
  /** ... and this many times as long as the sculptor made it. */
  readonly times: number;
}

const LEG = /_(thigh|shin|foot)_[LR]$/;
const ARM = /_(upperarm|forearm|hand)_[LR]$/;
const TRUNK = /_(spine|pelvis|frontscrap|shreds)$/;

/** Every body primitive in the file but the kit's and the rifles'. */
export function bodyPrims(rig: Rig): BodyPrim[] {
  const out: BodyPrim[] = [];
  let base = 0;
  for (const node of rig.skinNode) {
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      if (!node.getName().startsWith('kit_') && node.getName() !== 'weapon') out.push({ prim, mesh: node.getName(), base });
      base += prim.getAttribute('POSITION')!.getCount();
    }
  }
  return out;
}

const corners = (f: Face): [number, number, number] => {
  const index = f.body.prim.getIndices()!.getArray()!;
  return [index[f.at] + f.body.base, index[f.at + 1] + f.body.base, index[f.at + 2] + f.body.base];
};

const edge = (p: Float32Array, a: number, b: number): number => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);

/** How long the longest edge of each face gets over all clips, looked at `perS` times a second, for the faces over the limit. Faces with a
 *  corner on a leg are left out, and those all on the arms: a knee, a boot and an elbow fold their own way, and nothing was fused there. */
export function pulledFaces(doc: Document, men: readonly string[], torn: Torn, perS: number): Map<Face, number> {
  const rig = new Rig(doc);
  const mesh = new PosedMesh(rig, men);
  const made = mesh.positions(new Map(rig.rest));
  const faces: { f: Face; v: [number, number, number]; made: [number, number, number] }[] = [];
  for (const body of bodyPrims(rig)) {
    const n = body.prim.getIndices()!.getCount();
    for (let at = 0; at < n; at += 3) {
      const f = { body, at };
      const v = corners(f);
      const bones = v.map((x) => mesh.dominant[x].getName());
      if (bones.some((b) => LEG.test(b)) || bones.every((b) => ARM.test(b))) continue;
      faces.push({ f, v, made: [edge(made, v[0], v[1]), edge(made, v[1], v[2]), edge(made, v[2], v[0])] });
    }
  }
  const out = new Map<Face, number>();
  for (const anim of doc.getRoot().listAnimations()) {
    const tracks = tracksOf(anim);
    const [t0, t1] = clipRange(tracks);
    const steps = Math.max(1, Math.ceil((t1 - t0) * perS));
    for (let i = 0; i <= steps; i++) {
      const pos = mesh.positions(rig.sample(tracks, t0 + ((t1 - t0) * i) / steps));
      for (const { f, v, made: m } of faces) {
        for (let k = 0; k < 3; k++) {
          const l = edge(pos, v[k], v[(k + 1) % 3]);
          if (l > torn.overM && l > torn.times * m[k] && l > (out.get(f) ?? 0)) out.set(f, l);
        }
      }
    }
  }
  return out;
}

/** The parts of a man's body, joined where corners stand on one spot: each a list of faces. `without` are left out. */
function parts(rig: Rig, mesh: PosedMesh, man: string, without: ReadonlySet<string>): Face[][] {
  const made = mesh.positions(new Map(rig.rest));
  const up = new Map<number, number>();
  const root = (x: number): number => {
    let r = x;
    while (up.get(r) !== r) r = up.get(r)!;
    up.set(x, r);
    return r;
  };
  const spot = new Map<string, number>();
  const see = (v: number): void => {
    if (up.has(v)) return;
    up.set(v, v);
    const key = [0, 1, 2].map((k) => Math.round(made[v * 3 + k] * 2e4)).join();
    const there = spot.get(key);
    if (there === undefined) spot.set(key, v);
    else up.set(v, root(there));
  };
  const mine: Face[] = [];
  for (const body of bodyPrims(rig)) {
    const n = body.prim.getIndices()!.getCount();
    for (let at = 0; at < n; at += 3) {
      const f = { body, at };
      const v = corners(f);
      if (without.has(name(f)) || !mesh.dominant[v[0]].getName().startsWith(`${man}_`)) continue;
      v.forEach(see);
      up.set(root(v[0]), root(v[1]));
      up.set(root(v[1]), root(v[2]));
      mine.push(f);
    }
  }
  const out = new Map<number, Face[]>();
  for (const f of mine) {
    const r = root(corners(f)[0]);
    const list = out.get(r);
    if (list) list.push(f);
    else out.set(r, [f]);
  }
  return [...out.values()];
}

/** A face by its place in the file. */
export const name = (f: Face): string => `${f.body.base} ${f.at}`;

/** With `pulled` gone, the bits on his trunk that are no part of him: every part of at most `most` faces whose corners all ride the trunk, but
 *  those of `keep` faces (what he does wear). By man, each bit a list of faces. */
export function scrapFaces(doc: Document, men: readonly string[], pulled: Iterable<Face>, most: number, keep: readonly number[]): Map<string, Face[][]> {
  const rig = new Rig(doc);
  const mesh = new PosedMesh(rig, men);
  const gone = new Set([...pulled].map(name));
  return new Map(men.map((man) => [man, parts(rig, mesh, man, gone).filter((p) => p.length <= most && !keep.includes(p.length) && p.every((f) => corners(f).every((v) => TRUNK.test(mesh.dominant[v].getName()))))]));
}

/** Faces of the rifles' mesh that ride `<man>_shreds`: scraps of the sculpt on the rifle, hidden in the death clips by GH-1572. */
export function shredFaces(doc: Document, men: readonly string[]): Map<string, number[]> {
  const rig = new Rig(doc);
  const mesh = new PosedMesh(rig, men);
  const out = new Map<string, number[]>(men.map((m) => [m, []]));
  let base = 0;
  for (const node of rig.skinNode) {
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const index = prim.getIndices()!.getArray()!;
      if (node.getName() === 'weapon') {
        for (let at = 0; at < index.length; at += 3) {
          const bone = mesh.dominant[index[at] + base].getName();
          const man = men.find((m) => bone === `${m}_shreds`);
          if (man !== undefined) out.get(man)!.push(at);
        }
      }
      base += prim.getAttribute('POSITION')!.getCount();
    }
  }
  return out;
}
