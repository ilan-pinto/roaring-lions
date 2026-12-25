/**
 * The cloth a posed sculpt tears (GH-3112). A figure bought as ONE sculpt, rifle in hands, has his arms, his rifle and his chest in one
 * skin wherever they touched. Skinned to a skeleton, a face with one corner on the arm and another on the chest is pulled into a thread as
 * soon as the arm leaves the chest; and the bits of rifle and sleeve that hung on the chest by such faces stay behind in the air.
 *
 * This finds both, and takes them away. `pulledFaces` finds the first by posing every clip; `scrapFaces` the bits that ride his trunk and are
 * no part of it, `settleLooseBits` gives the rifle its own back. What they leave open is for the caller to close: a pass that cuts and does not close leaves holes.
 */
import type { Accessor, Document, Primitive } from '@gltf-transform/core';
import { PosedMesh } from './posed-mesh';
import { dropFaces } from './seam-scraps';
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
const TRUNK = /_(spine|pelvis|shreds)$/;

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

/** Bits of at most this many faces are no part of him ... */
export const BIT_FACES = 130;
/** ... but the pouch on his back, which has this many. */
export const WORN_FACES: readonly number[] = [96];
/** A bit this near his rifle as he was sculpted is a part of it (m): the magazine stands 10.5 mm off its well at most, the side of the sight on
 *  it, and the nearest scrap of him 81 mm away. */
const ON_RIFLE_M = 0.02;

export interface LooseBits {
  /** Faces that were his rifle's own and go back to it, all men together ... */
  readonly toRifle: number;
  /** ... faces that are nothing, and go ... */
  readonly off?: number;
  /** ... or that are nothing, and stay until a pass closes what taking them off opens. */
  readonly left?: number;
}

/**
 * Puts the bits that hang on his trunk where they belong. The cut between man and rifle left the MAGAZINE and a side of the sight on the man's
 * side, on his spine: in the hands they were sculpted in they sit in their places, and as soon as he raises the rifle they stay at his belly.
 * They become the rifle's, last in its mesh and stiff on its bone. The rest are scraps, and go, unless `expect` leaves them. Run it after `cutSeamScraps`: a shred of sleeve on
 * the rifle comes near a scrap. Refuses any counts but `expect`: they are a fact of one sculpt.
 */
export function settleLooseBits(doc: Document, men: readonly string[], expect: LooseBits): void {
  const rig = new Rig(doc);
  const guns = rig.skinNode.filter((n) => n.getName() === 'weapon').flatMap((n) => n.getMesh()!.listPrimitives());
  if (guns.length !== 1) throw new Error(`loose bits: ${guns.length} weapon primitives, not 1`);
  const [gun] = guns;
  const joints = rig.skin.listJoints().map((j) => j.getName());
  const at = (p: Primitive, v: number): number[] => p.getAttribute('POSITION')!.getElement(v, []);
  const cut = new Map<Primitive, Set<number>>();
  const back: { face: Face; joint: number }[] = [];
  let off = 0;
  for (const [man, bits] of scrapFaces(doc, men, [], BIT_FACES, WORN_FACES)) {
    const joint = joints.indexOf(`${man}_weapon`);
    if (joint < 0) throw new Error(`loose bits: ${man} has no weapon bone`);
    const [jo, we] = ['JOINTS_0', 'WEIGHTS_0'].map((s) => gun.getAttribute(s)!);
    const his = Array.from({ length: jo.getCount() }, (_, v) => v).filter((v) => jo.getElement(v, []).some((j, k) => j === joint && we.getElement(v, [])[k] > 0.5)).map((v) => at(gun, v));
    for (const bit of bits) {
      // A part built in code is no scrap of the sculpt, which is never `metal`: the Recon radio man's whip is 20 faces on his spine (GH-3164).
      if (bit.every((f) => f.body.mesh === 'metal')) continue;
      const near = bit.some((f) => corners(f).some((v) => { const p = at(f.body.prim, v - f.body.base); return his.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= ON_RIFLE_M); }));
      if (near) back.push(...bit.map((face) => ({ face, joint })));
      else {
        off += bit.length;
        if (expect.left !== undefined) continue;
      }
      for (const f of bit) (cut.get(f.body.prim) ?? cut.set(f.body.prim, new Set()).get(f.body.prim)!).add(f.at);
    }
  }
  const scraps = expect.left ?? expect.off ?? 0;
  if (back.length !== expect.toRifle || off !== scraps) throw new Error(`loose bits: ${back.length} faces of the rifles and ${off} of nothing hang on their trunks, not ${expect.toRifle} and ${scraps}`);
  addFaces(doc, gun, back);
  for (const [prim, faces] of cut) dropFaces(doc, prim, faces);
}

/** Adds copies of faces of other primitives at the end of `to`, each on one joint of the skin they share. */
function addFaces(doc: Document, to: Primitive, faces: readonly { readonly face: Face; readonly joint: number }[]): void {
  if (faces.length === 0) return;
  const had = to.getAttribute('POSITION')!.getCount();
  const src = faces.flatMap(({ face, joint }) => corners(face).map((v) => ({ prim: face.body.prim, v: v - face.body.base, joint })));
  const longer = (a: Accessor, more: readonly number[]): Accessor => {
    const old = a.getArray()!;
    const out = new (old.constructor as new (n: number) => typeof old)(old.length + more.length);
    out.set(old);
    out.set(more, old.length);
    return doc.createAccessor(a.getName()).setType(a.getType()).setNormalized(a.getNormalized()).setArray(out).setBuffer(a.getBuffer());
  };
  const was = [to.getIndices()!, ...to.listAttributes()];
  for (const s of to.listSemantics()) {
    to.setAttribute(s, longer(to.getAttribute(s)!, src.flatMap(({ prim, v, joint }) => {
      if (s === 'JOINTS_0') return [joint, 0, 0, 0];
      if (s === 'WEIGHTS_0') return [1, 0, 0, 0];
      return prim.getAttribute(s)!.getElement(v, []);
    })));
  }
  if (had + src.length > 65535) throw new Error('loose bits: too many corners for the rifles\' index');
  to.setIndices(longer(to.getIndices()!, src.map((_, i) => had + i)));
  // An accessor nothing uses is still written to the file.
  for (const a of was) if (!a.listParents().some((p) => p !== doc.getRoot())) a.dispose();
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
