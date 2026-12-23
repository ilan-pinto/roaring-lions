/**
 * A loose headcloth that hangs (GH-2961). kit.py's scarf is one stiff sheet on the head bone, so a head thrown back 80 degrees
 * swung its front, 0.4 m of it, straight out like a board. Two edits:
 *
 * 1. `addCloth`: what hangs below the head joint gets a bone of its own, `<prefix>_cloth`, at the head joint and with the
 *    head's rest, so the cut runs through the cloth as `addFeet`'s runs through a boot: a vertex rides one bone, and only the
 *    faces between brow and chin stretch. It hangs on the NECK: a bone under the head would make the head a ragdoll body of its
 *    own (`figureLinks`). Every clip gets the head's own keys, so a living man's cloth moves exactly as it did.
 * 2. `hang`: in a fall it swings instead. A weight on a string from the head joint, damped like cloth (it lags, and does not
 *    ring), that cannot go into his chest or the ground. Lying on his back it therefore lies on his chest, where it hung.
 */
import type { Document, Node } from '@gltf-transform/core';
import { add, len, norm, qconj, qfromTo, qmul, qrot, scale, sub, type Q, type V3, type Xf } from './math';
import { addBone, rebind, writeTrack } from './edit';
import { restVertices, Rig, tracksOf } from './rig';

export const CLOTH_ROLE = 'keffiyeh';
const PATHS = ['translation', 'rotation', 'scale'] as const;

/** Gives each man's cloth its bone. Returns how many vertices each took. */
export function addCloth(doc: Document, prefixes: readonly string[]): Record<string, number> {
  const moved: Record<string, number> = {};
  for (const prefix of prefixes) {
    let rig = new Rig(doc);
    const head = rig.restWorld.get(rig.node(`${prefix}_head`))!;
    const bone = addBone(doc, rig, `${prefix}_cloth`, rig.node(`${prefix}_neck`), head);
    rig = new Rig(doc);
    const loose = looseCloth(rig, rig.node(`${prefix}_head`), head.t[1]);
    moved[prefix] = rebind(rig, CLOTH_ROLE, rig.node(`${prefix}_head`), bone, (p) => loose.has(spot(p)));
    if (moved[prefix] < 20) throw new Error(`headcloth: only ${moved[prefix]} vertices hang below ${prefix}'s head joint`);
    for (const anim of doc.getRoot().listAnimations()) {
      const tracks = tracksOf(anim);
      for (const path of PATHS) {
        const t = tracks.get(`${prefix}_head.${path}`);
        if (!t) throw new Error(`headcloth: ${anim.getName()} has no ${prefix}_head.${path}`);
        writeTrack(doc, anim, bone, path, [...t.times], [...t.values]);
      }
    }
  }
  return moved;
}

/** A sheet that hangs reaches this far below the head joint; the wrap round the crown ends well above it (m). */
const HANGS_M = 0.15;
const spot = (p: ArrayLike<number>): string => [0, 1, 2].map((k) => Math.round(p[k] * 1e4)).join();

/** The places of the head's cloth that swing: everything below the joint of each separate sheet that hangs (`HANGS_M`). */
function looseCloth(rig: Rig, head: Node, y: number): Set<string> {
  const joint = rig.skin.listJoints().indexOf(head);
  const sheetOf = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (sheetOf.get(r) !== r) r = sheetOf.get(r)!;
    return r;
  };
  const heights = new Map<string, number>();
  for (const node of rig.skinNode) {
    const mesh = node.getMesh();
    if (mesh?.getName() !== CLOTH_ROLE) continue;
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION')!;
      const joints = prim.getAttribute('JOINTS_0')!;
      const index = prim.getIndices()!.getArray()!;
      for (let i = 0; i < index.length; i += 3) {
        if (joints.getElement(index[i], [])[0] !== joint) continue;
        const face = [0, 1, 2].map((k) => {
          const p = pos.getElement(index[i + k], []);
          const key = spot(p);
          heights.set(key, p[1]);
          if (!sheetOf.has(key)) sheetOf.set(key, key);
          return find(key);
        });
        for (const f of face) sheetOf.set(find(f), find(face[0]));
      }
    }
  }
  const low = new Map<string, number>();
  for (const [k, h] of heights) low.set(find(k), Math.min(low.get(find(k)) ?? Infinity, h));
  return new Set([...heights].filter(([k, h]) => h < y && low.get(find(k))! < y - HANGS_M).map(([k]) => k));
}

/** What the cloth hangs from and lies on, at one instant: the head joint, and the turn of the chest (with his face) from the rest. */
export interface ClothAt {
  readonly pivot: V3;
  readonly chest: Q;
}
/** The cloth in the figure's rest, from the head joint: where its weight is, and every vertex. */
export interface ClothShape {
  readonly weight: V3;
  readonly points: readonly V3[];
  /** Straight ahead of the man in that frame, level. */
  readonly ahead: V3;
}

/** Of its speed against the head joint's, what is left after one second is e^-DAMPING. Twice the swing's own rate (6.4 to 6.8 a
 *  second for this length) is critical: it comes back to hanging once, and does not swing through. */
const DAMPING = 13;
const GRAVITY = 9.81;
const STEP_S = 1 / 960;
/** How far from the way it hung it may swing: out from the chest, and to either side (degrees). It is wound under his chin, so it
 *  never hangs square to a chest that is level; and short of square, the ground meets its hem first and folds it back evenly
 *  (at 100 it had swung past straight down, and the ground threw it across in one instant: 4,700 to 5,900 degrees a second). */
const OUT_MAX_DEG = 60;
const SIDE_MAX_DEG = 35;
const GROUND_M = 0.0015;
/** Where the ground will leave it less room, it is drawn back in time to be moving no faster than this (degrees a second). */
const DRAWN_IN_DEG_S = 300;

const rad = (deg: number): number => (deg * Math.PI) / 180;

/** How far it may swing at one instant: out, and to either side (radians). */
interface Room {
  readonly most: number;
  readonly least: number;
  readonly side: number;
}

/** The turn of the cloth from its rest at each of `times`, given what it hangs from at each, over a ground `floor` high. */
export function hang(shape: ClothShape, times: readonly number[], at: readonly ClothAt[], floor: (x: number, z: number) => number = () => 0): Q[] {
  const rest = norm(shape.weight);
  // A hanging strip swings as a point two thirds down its length: 4/3 of the way to its middle.
  const long = (len(shape.weight) * 4) / 3;
  const across: V3 = norm([shape.ahead[2], 0, -shape.ahead[0]]);
  const angles = (d: V3): [number, number] => {
    const [f, y, s] = [d[0] * shape.ahead[0] + d[2] * shape.ahead[2], d[1], d[0] * across[0] + d[2] * across[2]];
    return [Math.atan2(f, -y), Math.asin(Math.max(-1, Math.min(1, s)))];
  };
  const [out0, side0] = angles(rest);
  const turned = (chest: Q, dir: V3): Q => qmul(qfromTo(qrot(chest, rest), dir), chest);
  const wayTo = (w: ClothAt, a: number, s: number): V3 => qrot(w.chest, add(scale(shape.ahead, Math.sin(a) * Math.cos(s)), add([0, -Math.cos(a) * Math.cos(s), 0], scale(across, Math.sin(s)))));
  /** How far over the ground its lowest point is, swung out by `a` and to the side by `s`. */
  const lowestAt = (w: ClothAt, a: number, s: number): number => {
    const q = turned(w.chest, wayTo(w, a, s));
    return Math.min(...shape.points.map((p) => {
      const d = qrot(q, p);
      return w.pivot[1] + d[1] - floor(w.pivot[0] + d[0], w.pivot[2] + d[2]);
    }));
  };
  /** How far out the ground lets it swing, of the swings that join up with his chest (or with the first the ground leaves). */
  const roomAt = (w: ClothAt, s: number): number => {
    let a = 0;
    while (a < OUT_MAX_DEG && lowestAt(w, out0 + rad(a), s) < GROUND_M) a++;
    while (a < OUT_MAX_DEG && lowestAt(w, out0 + rad(a + 1), s) >= GROUND_M) a++;
    return out0 + rad(a);
  };
  /** How far to each side the ground lets it slide while it lies against him. Where it has no room there even as it hung, the
   *  ground is under all of it, and only swinging out gets it clear: then the sides are free. */
  const sidesAt = (w: ClothAt): readonly [number, number] => {
    const reach = (sign: number): number => {
      let b = 0;
      while (b < SIDE_MAX_DEG && lowestAt(w, out0, side0 + sign * rad(b + 1)) >= GROUND_M) b++;
      return side0 + sign * rad(b);
    };
    return lowestAt(w, out0, side0) < GROUND_M ? [side0 - rad(SIDE_MAX_DEG), side0 + rad(SIDE_MAX_DEG)] : [reach(-1), reach(1)];
  };
  /** How far out it hung at the last step, and how far to the side. */
  let sideways = side0;
  let held = out0;
  /** The nearest way it may point: not into the chest, not past its reach, not under the ground. */
  const allowed = (dir: V3, w: ClothAt, { most, least, side: far }: Room): V3 => {
    const [out, side] = angles(qrot(qconj(w.chest), dir));
    let o = Math.max(out0, Math.min(most, out < out0 - Math.PI / 2 ? out + 2 * Math.PI : out));
    const s = Math.max(least, Math.min(far, side));
    const way = (a: number): V3 => wayTo(w, a, s);
    const lowest = (a: number): number => lowestAt(w, a, s);
    sideways = s;
    // From where it was, as far towards where it would go as the ground lets it. Ground that has come up under it moves it back
    // against his chest; where that is on the ground itself (he is on his back or his side), out from it.
    if (lowest(held) < GROUND_M) {
      const from = held;
      for (let x = from; x > out0 && lowest(held) < GROUND_M; x -= rad(0.1)) held = Math.max(out0, x - rad(0.1));
      if (lowest(held) < GROUND_M) for (held = from; held < out0 + rad(OUT_MAX_DEG) && lowest(held) < GROUND_M; held += rad(0.1));
    }
    const steps = Math.max(1, Math.ceil(Math.abs(o - held) / rad(1)));
    let free = 0;
    while (free < steps && lowest(held + ((o - held) * (free + 1)) / steps) >= GROUND_M) free++;
    o = held + ((o - held) * free) / steps;
    held = o;
    return way(o);
  };
  const swing = (room: readonly Room[]): { readonly turns: Q[]; readonly sides: number[] } => {
    let k = 0;
    const sample = (t: number): ClothAt & Room => {
      while (k + 2 < times.length && times[k + 1] <= t) k++;
      const f = Math.max(0, Math.min(1, (t - times[k]) / (times[k + 1] - times[k])));
      const mix = (of: (r: Room) => number): number => of(room[k]) * (1 - f) + of(room[k + 1]) * f;
      const [a, b] = [at[k], at[k + 1]];
      const sign = a.chest.reduce((n, x, i) => n + x * b.chest[i], 0) < 0 ? -1 : 1;
      const q = a.chest.map((x, i) => x * (1 - f) + sign * b.chest[i] * f);
      const l = Math.hypot(...q);
      return { pivot: add(scale(a.pivot, 1 - f), scale(b.pivot, f)), chest: q.map((x) => x / l) as unknown as Q, most: mix((r) => r.most), least: mix((r) => r.least), side: mix((r) => r.side) };
    };
    held = out0;
    let dir = allowed([0, -1, 0], at[0], room[0]);
    let pivot = at[0].pivot;
    let v: V3 = [0, 0, 0];
    const turns: Q[] = [turned(at[0].chest, dir)];
    const sides = [sideways];
    let t = times[0];
    const left = Math.exp(-DAMPING * STEP_S);
    for (let i = 1; i < times.length; i++) {
      const steps = Math.max(1, Math.round((times[i] - t) / STEP_S));
      const h = (times[i] - t) / steps;
      for (let s = 0; s < steps; s++) {
        t += h;
        const w = sample(t);
        const drag = scale(sub(w.pivot, pivot), 1 / h);
        v = add(drag, scale(sub(add(v, [0, -GRAVITY * h, 0]), drag), left));
        const was = add(pivot, scale(dir, long));
        dir = allowed(norm(sub(add(was, scale(v, h)), w.pivot)), w, w);
        v = scale(sub(add(w.pivot, scale(dir, long)), was), 1 / h);
        pivot = w.pivot;
      }
      t = times[i];
      turns.push(turned(at[i].chest, dir));
      sides.push(sideways);
    }
    return { turns, sides };
  };
  // Once as if the ground never closed in on it, for how it hangs sideways; then the room it has at each instant, and never more
  // at an instant than it can be drawn back from by the time there is less. Three times over, for it hangs otherwise when drawn back.
  const drawn = (room: number[], sign: number): number[] => {
    for (let i = room.length - 2; i >= 0; i--) room[i] = sign * Math.min(sign * room[i], sign * room[i + 1] + rad(DRAWN_IN_DEG_S) * (times[i + 1] - times[i]));
    return room;
  };
  const sides = at.map(sidesAt);
  const least = drawn(sides.map((x) => x[0]), -1);
  const side = drawn(sides.map((x) => x[1]), 1);
  let last = swing(times.map((_, i) => ({ most: out0 + rad(OUT_MAX_DEG), least: least[i], side: side[i] })));
  for (let round = 0; round < 3; round++) {
    const most = drawn(at.map((w, i) => roomAt(w, last.sides[i])), 1);
    last = swing(most.map((m, i) => ({ most: m, least: least[i], side: side[i] })));
  }
  last.turns.forEach((q, i) => {
    const low = Math.min(...shape.points.map((p) => add(at[i].pivot, qrot(q, p))).map((p) => p[1] - floor(p[0], p[2])));
    if (low < -GROUND_M) throw new Error(`headcloth: ${(-low * 1000).toFixed(1)} mm under what it lies on at ${times[i].toFixed(3)} s, and no swing clears it`);
  });
  return last.turns;
}

/** A man's cloth as `hang` wants it, off the rig. `ahead` is where his face is from the head joint. */
export function clothShape(rig: Rig, prefix: string): ClothShape {
  const bone = rig.node(`${prefix}_cloth`);
  const head = rig.node(`${prefix}_head`);
  const o = rig.restWorld.get(bone)!.t;
  const verts = restVertices(rig);
  const points = verts.filter((v) => v.joint === bone).map((v) => sub(v.p as V3, o));
  const face = verts.filter((v) => v.role === 'face' && v.joint === head).map((v) => sub(v.p as V3, o));
  if (points.length === 0 || face.length === 0) throw new Error(`headcloth: ${prefix} has no cloth or no face`);
  const mean = (ps: readonly V3[]): V3 => scale(ps.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / ps.length);
  const f = mean(face);
  // A flat-shaded sheet has a vertex for every corner of every face: one a place is enough to know where it is.
  return { weight: mean(points), points: [...new Map(points.map((p) => [spot(p), p])).values()], ahead: norm([f[0], 0, f[2]]) };
}

/** The cloth bone's place in the world at each instant of a fall. */
export function hangingCloth(rig: Rig, prefix: string, times: readonly number[], worldOf: (i: number, node: string) => Xf, floor: (x: number, z: number) => number): Xf[] {
  const bone = rig.node(`${prefix}_cloth`);
  const turnOf = (i: number, node: string): Q => qmul(worldOf(i, `${prefix}_${node}`).r, qconj(rig.restWorld.get(rig.node(`${prefix}_${node}`))!.r));
  const at = times.map((_, i): ClothAt => {
    // It lies on his chest, but it is wound round his head: it turns with his face, about the chest's own upright.
    const chest = turnOf(i, 'spine');
    const head = qmul(qconj(chest), turnOf(i, 'head'));
    const l = Math.hypot(head[1], head[3]);
    const face: Q = l < 1e-6 ? [0, 0, 0, 1] : [0, head[1] / l, 0, head[3] / l];
    return { pivot: worldOf(i, `${prefix}_head`).t, chest: qmul(chest, face) };
  });
  const rest = rig.restWorld.get(bone)!;
  return hang(clothShape(rig, prefix), times, at, floor).map((q, i) => ({ t: at[i].pivot, r: qmul(q, rest.r), s: rest.s }));
}
