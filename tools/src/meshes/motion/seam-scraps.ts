/**
 * The scraps of cloth a sculpted rifle carries off when it is dropped (GH-2961). A figure bought as ONE sculpt, rifle in
 * hands, was cut in two along the seam between them, and the faces ON the seam went to both sides (`_split_roles`,
 * `tools/units/import_meshy_skinned_team.py`). In his hands the rifle's copy lies on the man's and nothing shows; on the
 * ground it is a shred of sleeve hanging off a rifle.
 *
 * This takes the rifle's copy away where the seam runs over CLOTH. Where it runs over a hand the copy stays: it closes the
 * handguard under his fingers in every aimed clip. The man himself is not touched.
 */
import type { Animation, Document, Node, Primitive } from '@gltf-transform/core';
import { addBone, writeTrack } from './edit';
import { clipRange, Rig, tracksOf } from './rig';

const near = (p: readonly number[]): string => p.map((x) => Math.round(x * 1e4)).join();

/** The one primitive all the men's rifles are in. */
function rifleOf(doc: Document): Primitive {
  const prims = doc.getRoot().listNodes().filter((n) => n.getName() === 'weapon').flatMap((n) => n.getMesh()?.listPrimitives() ?? []);
  if (prims.length !== 1) throw new Error(`seam scraps: ${prims.length} weapon primitives, not 1`);
  return prims[0];
}

/** The rifle's faces with a corner on the man's own surface, by man: those over cloth, and those over a hand. */
export function seamFaces(doc: Document, men: readonly string[]): Map<string, { readonly cloth: number[]; readonly hand: number[] }> {
  const node = doc.getRoot().listNodes().filter((n) => n.getMesh() && n.getSkin() && !n.getName().startsWith('kit_'));
  const joints = node[0].getSkin()!.listJoints();
  const read = (p: Primitive) => {
    const [pos, uv, jo, we] = ['POSITION', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0'].map((s) => p.getAttribute(s)!);
    const index = p.getIndices()!.getArray()!;
    const bone = (v: number): string => {
      const j = jo.getElement(v, [0, 0, 0, 0]);
      const w = we.getElement(v, [0, 0, 0, 0]);
      return joints[j[w.indexOf(Math.max(...w))]].getName();
    };
    const man = (t: number): string => men.find((m) => bone(index[t]).startsWith(`${m}_`)) ?? '';
    // The same face on both sides has the same three texels.
    const texels = (t: number): string => `${man(t)} ${[0, 1, 2].map((k) => uv.getElement(index[t + k], [0, 0]).map((x) => Math.round(x * 32768)).join(':')).sort().join(' ')}`;
    const at = (t: number, k: number): string => `${man(t)} ${near(pos.getElement(index[t + k], [0, 0, 0]))}`;
    return { index, bone, man, texels, at };
  };
  const gun = read(rifleOf(doc));
  const copies = new Set<string>();
  for (let t = 0; t < gun.index.length; t += 3) copies.add(gun.texels(t));
  // The man's surface away from the copies: a corner shared with it is a corner on the man.
  const skin = new Map<string, Set<string>>();
  for (const n of node) {
    if (n.getName() === 'weapon') continue;
    for (const p of n.getMesh()!.listPrimitives()) {
      // What was built and strapped on is no part of the sculpt, and has no picture.
      if (!p.getAttribute('TEXCOORD_0')) continue;
      const body = read(p);
      for (let t = 0; t < body.index.length; t += 3) {
        if (copies.has(body.texels(t))) continue;
        for (let k = 0; k < 3; k++) {
          const key = body.at(t, k);
          const on = skin.get(key) ?? new Set<string>();
          on.add(body.bone(body.index[t + k]));
          skin.set(key, on);
        }
      }
    }
  }
  const out = new Map(men.map((m) => [m, { cloth: [] as number[], hand: [] as number[] }]));
  for (let t = 0; t < gun.index.length; t += 3) {
    const on = [0, 1, 2].flatMap((k) => [...(skin.get(gun.at(t, k)) ?? [])]);
    if (on.length === 0) continue;
    out.get(gun.man(t))![on.some((b) => /_hand_[LR]$/.test(b)) ? 'hand' : 'cloth'].push(t);
  }
  return out;
}

/** Takes the faces that start at `cut` in its index off a primitive, with the corners only they used. The rest keep their order and their bytes. */
export function dropFaces(doc: Document, prim: Primitive, cut: ReadonlySet<number>): void {
  const indices = prim.getIndices()!;
  const old = indices.getArray()!;
  const kept: number[] = [];
  for (let t = 0; t < old.length; t += 3) if (!cut.has(t)) kept.push(old[t], old[t + 1], old[t + 2]);
  // The corners keep their order. `tools/inf_kit_pierce.py` files an edge between two bones under its first corner's: numbered afresh, sleeve
  // edges moved from the hand's row to the forearm's, over a ceiling, though nothing had moved.
  const fresh = new Map([...new Set(kept)].sort((x, y) => x - y).map((v, i) => [v, i]));
  const Index = old.constructor as new (n: ArrayLike<number>) => typeof old;
  prim.setIndices(doc.createAccessor(indices.getName()).setType('SCALAR').setArray(new Index(kept.map((v) => fresh.get(v)!))).setBuffer(indices.getBuffer()));
  for (const s of prim.listSemantics()) {
    const a = prim.getAttribute(s)!;
    const from = a.getArray()!;
    const n = a.getElementSize();
    const Data = from.constructor as new (n: number) => typeof from;
    const to = new Data(fresh.size * n);
    for (const [v, i] of fresh) to.set(from.subarray(v * n, v * n + n), i * n);
    prim.setAttribute(s, doc.createAccessor(a.getName()).setType(a.getType()).setNormalized(a.getNormalized()).setArray(to).setBuffer(a.getBuffer()));
    if (!a.listParents().some((p) => p !== doc.getRoot())) a.dispose();
  }
  if (!indices.listParents().some((p) => p !== doc.getRoot())) indices.dispose();
}

/** Takes the cloth faces off the rifles, with the corners only they used. Refuses any count but `expect`: the seam is a fact of
 *  one sculpt, and another count means another sculpt. Returns how many went, by man. */
export function cutSeamScraps(doc: Document, men: readonly string[], expect: number): Map<string, number> {
  const seam = seamFaces(doc, men);
  const cut = new Set([...seam.values()].flatMap((s) => s.cloth));
  if (cut.size !== expect) throw new Error(`seam scraps: ${cut.size} faces of cloth on the rifles, not ${expect}`);
  dropFaces(doc, rifleOf(doc), cut);
  return new Map([...seam].map(([m, s]) => [m, s.cloth.length]));
}

/**
 * The same shreds where the man has no copy of them (the Mortar Team): cut, a living man would change. They get a bone of their
 * own that goes where the rifle goes, key for key, and are shrunk to nothing in the death clips, as the tube and the plate are that
 * the team carries. It hangs BESIDE the rifle's bone, never under it: the ragdoll lets go of what the trunk carries only while that has
 * no bone of its own below it, and with one the dead man's rifle was a stiff limb. Returns how many corners went, by man.
 */
export function addShreds(doc: Document, men: readonly string[], expect: number, deathClips: readonly string[]): Record<string, number> {
  const seam = seamFaces(doc, men);
  const faces = [...seam.values()].reduce((a, s) => a + s.cloth.length, 0);
  if (faces !== expect) throw new Error(`seam scraps: ${faces} faces of cloth on the rifles, not ${expect}`);
  const prim = rifleOf(doc);
  const index = prim.getIndices()!.getArray()!;
  const cut = new Set([...seam.values()].flatMap((s) => s.cloth));
  const kept = new Set<number>();
  for (let t = 0; t < index.length; t += 3) if (!cut.has(t)) for (let k = 0; k < 3; k++) kept.add(index[t + k]);
  const moved: Record<string, number> = {};
  for (const man of men) {
    const rig = new Rig(doc);
    const gun = rig.node(`${man}_weapon`);
    const bone = addBone(doc, rig, `${man}_shreds`, gun.getParentNode()!, rig.restWorld.get(gun)!);
    const joints = rig.skin.listJoints();
    const [from, to] = [joints.indexOf(gun), joints.indexOf(bone)];
    const [jo, we] = [prim.getAttribute('JOINTS_0')!, prim.getAttribute('WEIGHTS_0')!];
    const corners = new Set(seam.get(man)!.cloth.flatMap((t) => [index[t], index[t + 1], index[t + 2]]));
    for (const v of corners) {
      if (kept.has(v)) throw new Error(`seam scraps: ${man}'s rifle shares a corner with a shred`);
      const w = we.getElement(v, [0, 0, 0, 0]);
      const j = jo.getElement(v, [0, 0, 0, 0]);
      if (w.some((x, k) => x > 0 && j[k] !== from)) throw new Error(`seam scraps: a shred of ${man}'s rifle does not ride it`);
      jo.setElement(v, j.map((x) => (x === from ? to : x)));
    }
    moved[bone.getName()] = corners.size;
    for (const anim of doc.getRoot().listAnimations()) {
      const tracks = tracksOf(anim);
      rideAlong(doc, anim, bone, gun);
      if (deathClips.includes(anim.getName())) writeTrack(doc, anim, bone, 'scale', [...clipRange(tracks)], [0, 0, 0, 0, 0, 0]);
    }
  }
  return moved;
}

/** Gives `bone` the keys `gun` has in this clip, but its size where that is hidden already. */
export function rideAlong(doc: Document, anim: Animation, bone: Node, gun: Node, paths: readonly ('translation' | 'rotation' | 'scale')[] = ['translation', 'rotation', 'scale']): void {
  const tracks = tracksOf(anim);
  for (const path of paths) {
    const t = tracks.get(`${gun.getName()}.${path}`);
    if (t) writeTrack(doc, anim, bone, path, [...t.times], [...t.values]);
  }
}

/** The proof that a cut took faces away and did nothing else: the rifles' faces that are left are the original's, in order, every
 *  corner's bytes and place in the order the same, and `gone` are missing. Written without `cutSeamScraps`, so that a fault in the cut shows. */
export function cutFaults(original: Document, written: Document, gone: number, added = 0): string[] {
  return dropFaults(rifleOf(original), rifleOf(written), gone, added);
}

/** The same of any two primitives; the last `added` faces of `b` are no business of this proof. */
export function dropFaults(a: Primitive, b: Primitive, gone: number, added = 0): string[] {
  const names = a.listSemantics();
  if (names.join() !== b.listSemantics().join()) return [`attributes ${b.listSemantics().join()}, were ${names.join()}`];
  const faces = (p: Primitive): string[] => {
    const index = p.getIndices()!.getArray()!;
    const data = names.map((s) => ({ s, raw: p.getAttribute(s)!.getArray()!, n: p.getAttribute(s)!.getElementSize() }));
    const corner = (v: number): string => data.map((d) => `${d.s} ${d.raw.subarray(v * d.n, v * d.n + d.n).join()}`).join(' ');
    return Array.from({ length: index.length / 3 }, (_, t) => [0, 1, 2].map((k) => corner(index[t * 3 + k])).join(' | '));
  };
  const [was, is] = [faces(a), faces(b).slice(0, b.getIndices()!.getCount() / 3 - added)];
  const out: string[] = [];
  if (was.length - is.length !== gone) out.push(`${was.length - is.length} faces are gone, not ${gone}`);
  const [ia, ib] = [a, b].map((p) => p.getIndices()!.getArray()!);
  const came = new Map<number, number>();
  let at = 0;
  for (const [i, f] of is.entries()) {
    while (at < was.length && was[at] !== f) at++;
    if (at === was.length) return [...out, `face ${i} is not the original's, or not in its order`];
    for (let k = 0; k < 3; k++) came.set(ib[i * 3 + k], ia[at * 3 + k]);
    at++;
  }
  const order = [...came].sort((x, y) => x[0] - y[0]);
  const shuffled = order.findIndex(([, v], i) => i > 0 && v <= order[i - 1][1]);
  if (shuffled > 0) out.push(`corner ${order[shuffled][0]} is not in the original's order`);
  return out;
}
