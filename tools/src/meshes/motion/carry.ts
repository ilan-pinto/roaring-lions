/**
 * A long item carried in one hand while walking (ground-fix, 6 Oct).
 *
 * yahalom_squad's yah_a holds a 1.45 m sensor mast LEVEL in his right hand
 * (`import_meshy_crew_team.py`: 1.25 m of it ahead of the hand, 0.20 m
 * behind). rig.py's walk swings that arm like any other, and a mast rigid on
 * the forearm turns a 10-degree swing into a 0.2 m dip at its head: measured
 * on main's bytes it went 114.5 mm into the ground in `move` and `moveFire`
 * (after the stride pass had lowered his hips into the replanted stride; 15 mm
 * before it). Nobody walks with a pole swinging from one hand.
 *
 * The carry: through `move` and `moveFire` the carrying arm stops swinging --
 * the upper arm hangs at its rest under the torso, so it follows the lean and
 * the bob and nothing else -- and the forearm bends at the elbow until the
 * item points `pitchDeg` above level along the figure's own heading. The
 * item's direction is read from its own vertices (their principal axis,
 * turned to point away from the elbow), never assumed. Every other clip keeps
 * the item as it was: level at hand height in `idle`, swung clear of the
 * ground by `kneel.ts`'s `liftArm` in the kneel clips.
 *
 * The LIFT (ground-debt, 6 Oct) is the same idea for an item worn on the
 * torso rather than held in a hand: breach_team's brc_point wears a 1.2 m
 * ballistic shield on his spine (`import_meshy_crew_team.py`: his left arm
 * is baked into the torso, so the forearm bone it would ride swings with a
 * gait the arm never makes), and it hangs to 30 mm off the ground standing.
 * The run leans his torso and drops his hips, and on main's bytes the
 * shield's foot went 54-148 mm into the ground through the whole of `move`
 * and `moveFire`. So the shield moves onto a bone of its own under the spine
 * -- keyed at its rest in every clip, where it rides the torso exactly as it
 * did -- and through `move` and `moveFire` that bone is carried up the
 * torso's own axis by the least amount that keeps its foot, at every sample
 * of both clips, no lower than it stands: the man lifts it to run.
 *
 * The TILT (GH-3141, 24 Dec): held square to the torso, the running man's
 * knees and boots came through the plate, up to 399 mm past its back face.
 * So in those two clips it also swings its foot forward about the point where
 * his hand holds it, by the least angle that keeps every leg `TILT_BEHIND_M`
 * behind the plate. The face is then carried along its normal until the hand is
 * as near to it as standing, and the lift runs along the plate's own axis, so
 * the hand only slides along it, and by less than before.
 */
import type { Document } from '@gltf-transform/core';
import { addBone, rebind, writeTrack } from './edit';
import { rotateWorld } from './hold';
import { lowestY } from './kneel';
import { add, cross, deg, dot, len, norm, qaxis, qconj, qfromTo, qmul, qrot, scale, sub, type V3 } from './math';
import { carry, denseTimes, keyTimes, restVertices, Rig, tracksOf } from './rig';
import type { MotionTeam } from './teams';

export const CARRY_CLIPS: readonly string[] = ['move', 'moveFire'];
export const CARRY_FPS = 120;
/** How far behind the lifted plate's back face the carrying man's legs stay (m). */
export const TILT_BEHIND_M = 0.01;
/** How close behind the back face a hand is, at rest, to count as holding the item (m). */
const GRIP_REACH_M = 0.04;
const TILT_STEP_DEG = 0.25;
const TILT_MAX_DEG = 45;

/** The principal axis of a point set (power iteration on its covariance). */
function principalAxis(pts: readonly V3[]): { centre: V3; axis: V3 } {
  const c = scale(pts.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / pts.length);
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of pts) {
    const d = sub(p, c);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i * 3 + j] += d[i] * d[j];
  }
  let v: V3 = [1, 0.3, 0.2];
  for (let it = 0; it < 64; it++) {
    v = norm([
      m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
      m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
      m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
    ]);
  }
  return { centre: c, axis: v };
}

export function applyCarry(doc: Document, id: string, spec: MotionTeam): string[] {
  const lines: string[] = [];
  for (const f of spec.figures) {
    if (f.lift) lines.push(...liftCarry(doc, id, f.prefix, f.lift));
    if (!f.carry) continue;
    const rig = new Rig(doc);
    const p = f.prefix;
    const side = f.carry.forearm;
    const upper = rig.node(`${p}_upperarm_${side}`);
    const fore = rig.node(`${p}_forearm_${side}`);
    const root = rig.node(`${p}_root`);
    // The item: the forearm's own kit -- what is not sleeve.
    const item = restVertices(rig).filter((v) => v.joint === fore && (v.role === 'metal' || v.role === 'weapon'));
    if (item.length < 8) throw new Error(`${id}: ${p} carries nothing on ${fore.getName()} (${item.length} vertices)`);
    const { centre, axis: a0 } = principalAxis(item.map((v) => v.p));
    // Point it AWAY from the arm: its centre sits on the side it reaches
    // out to, measured from the elbow (the forearm bone's origin).
    const elbow = rig.restWorld.get(fore)!.t;
    const axisRest = dot(a0, sub(centre, elbow)) >= 0 ? a0 : scale(a0, -1);
    const reach = Math.max(...item.map((v) => dot(sub(v.p, elbow), axisRest)));
    // Its heading at rest, level: where the man points it. A clip that turns
    // the figure's root turns that heading with it.
    const restHeading = norm([axisRest[0], 0, axisRest[2]]);
    if (len(restHeading) < 0.5) throw new Error(`${id}: ${p}'s carried item stands upright at rest -- no heading to carry it along`);
    const rootRest = rig.restWorld.get(root)!.r;
    const pitch = deg(f.carry.pitchDeg);
    for (const anim of doc.getRoot().listAnimations()) {
      if (!CARRY_CLIPS.includes(anim.getName())) continue;
      const tracks = tracksOf(anim);
      const times = denseTimes(tracks, CARRY_FPS);
      const rotU: number[] = [];
      const rotF: number[] = [];
      let lo = Infinity;
      let hi = -Infinity;
      for (const t of times) {
        const pose = rig.sample(tracks, t);
        // The carrying arm hangs from the torso and does not swing.
        pose.set(upper, { ...pose.get(upper)!, r: rig.rest.get(upper)!.r });
        pose.set(fore, { ...pose.get(fore)!, r: rig.rest.get(fore)!.r });
        const fw = rig.worldOf(fore, pose).r;
        const cur = qrot(qmul(fw, qconj(rig.restWorld.get(fore)!.r)), axisRest);
        const head = qrot(qmul(rig.worldOf(root, pose).r, qconj(rootRest)), restHeading);
        const flat = norm([head[0], 0, head[2]]);
        const want: V3 = add(scale(flat, Math.cos(pitch)), [0, Math.sin(pitch), 0]);
        rotateWorld(rig, pose, fore, qfromTo(cur, want));
        rotU.push(...pose.get(upper)!.r);
        rotF.push(...pose.get(fore)!.r);
        const now = qrot(qmul(rig.worldOf(fore, pose).r, qconj(rig.restWorld.get(fore)!.r)), axisRest);
        const err = Math.asin(Math.min(1, len(cross(now, want))));
        if (err > deg(0.5)) throw new Error(`${id} ${anim.getName()} ${p}: carry off by ${(err * 180 / Math.PI).toFixed(2)} deg`);
        const el = Math.asin(Math.max(-1, Math.min(1, now[1])));
        lo = Math.min(lo, el);
        hi = Math.max(hi, el);
      }
      writeTrack(doc, anim, upper, 'rotation', times, rotU);
      writeTrack(doc, anim, fore, 'rotation', times, rotF);
      lines.push(
        `carry ${p} ${anim.getName()}: ${fore.getName()}'s item (${item.length} vertices, ${reach.toFixed(2)} m past the elbow) ` +
          `at ${((lo * 180) / Math.PI).toFixed(1)}..${((hi * 180) / Math.PI).toFixed(1)} deg, ${times.length} keys`
      );
    }
  }
  return lines;
}

/**
 * The lift (see the header): `prefix`'s `role` vertices on its spine move to
 * a bone `${prefix}_${bone}` of their own, keyed at rest in every clip, and
 * carried up the torso in `move` and `moveFire` until the item's lowest
 * vertex is never under its own standing clearance.
 */
function liftCarry(doc: Document, id: string, p: string, lift: { readonly role: string; readonly bone: string }): string[] {
  const lines: string[] = [];
  let rig = new Rig(doc);
  const spineName = `${p}_spine`;
  const name = `${p}_${lift.bone}`;
  const item = restVertices(rig).filter((v) => v.joint === rig.node(spineName) && v.role === lift.role);
  if (item.length < 8) throw new Error(`${id}: ${p} wears no ${lift.role} on ${spineName} (${item.length} vertices)`);
  // How far off the ground it stands: the clearance the carry keeps.
  const clear = Math.min(...item.map((v) => v.p[1]));
  if (clear < 0) throw new Error(`${id}: ${p}'s ${lift.role} stands ${clear.toFixed(4)} m under the ground at rest`);
  const centre = scale(item.reduce((a, v) => add(a, v.p), [0, 0, 0] as V3), 1 / item.length);
  addBone(doc, rig, name, rig.node(spineName), { t: centre, r: [0, 0, 0, 1], s: 1 });
  rig = new Rig(doc);
  const moved = rebind(rig, lift.role, rig.node(spineName), rig.node(name));
  if (moved !== item.length) throw new Error(`${id}: ${name} took ${moved} of ${item.length} ${lift.role} vertices`);
  rig = new Rig(doc);
  const bone = rig.node(name);
  const rest = rig.rest.get(bone)!;
  // Every clip keys the new bone at its rest (rig.py's rule, `feet.ts`'s
  // reason: an untouched bone keeps whatever the last clip left in it).
  for (const anim of doc.getRoot().listAnimations()) {
    const times = keyTimes(tracksOf(anim), spineName);
    writeTrack(doc, anim, bone, 'translation', times, times.flatMap(() => [...rest.t]));
    writeTrack(doc, anim, bone, 'rotation', times, times.flatMap(() => [...rest.r]));
    writeTrack(doc, anim, bone, 'scale', times, times.flatMap(() => [1, 1, 1]));
  }
  lines.push(...poseLift(doc, id, p, lift));
  return [`lift ${p}: ${moved} ${lift.role} vertices onto ${name}`, ...lines];
}

/**
 * Writes the lifted item's `move` and `moveFire` pose from the file's own
 * bytes: the bone's rest and the man's clips. So it is safe to run again on a
 * file already through the pass (`--step=lift`), and gives the same bytes as
 * the pass itself.
 */
export function poseLift(doc: Document, id: string, p: string, lift: { readonly role: string; readonly bone: string }): string[] {
  const rig = new Rig(doc);
  const spine = rig.node(`${p}_spine`);
  const name = `${p}_${lift.bone}`;
  const bone = rig.node(name);
  const rest = rig.rest.get(bone)!;
  const sw = rig.restWorld.get(spine)!;
  // Everything below is in the spine's own frame, where the item is rigid.
  const toSpine = (w: V3, t: V3, r: typeof sw.r, sc: number): V3 => scale(qrot(qconj(r), sub(w, t)), 1 / sc);
  const all = restVertices(rig);
  const item = all.filter((v) => v.joint === bone).map((v) => ({ joint: v.joint, p: v.p }));
  if (item.length < 8) throw new Error(`${id}: ${name} carries ${item.length} vertices`);
  const plate = item.map((v) => toSpine(v.p, sw.t, sw.r, sw.s));
  const up = scale(qrot(qconj(sw.r), [0, 1, 0]), 1 / sw.s);
  const upHat = norm(up);
  // The item's own face: level, away from the man.
  const centreW = scale(item.reduce((a, v) => add(a, v.p), [0, 0, 0] as V3), 1 / item.length);
  const awayW = norm([centreW[0] - sw.t[0], 0, centreW[2] - sw.t[2]]);
  const fwd = norm(qrot(qconj(sw.r), awayW));
  const side = norm(cross(upHat, fwd));
  const span = (pts: readonly V3[], axis: V3): [number, number] => {
    const d = pts.map((q) => dot(q, axis));
    return [Math.min(...d), Math.max(...d)];
  };
  const [back] = span(plate, fwd);
  const [bottom, top] = span(plate, upHat);
  const [left, right] = span(plate, side);
  const within = (q: V3): boolean => dot(q, upHat) >= bottom && dot(q, upHat) <= top && dot(q, side) >= left && dot(q, side) <= right;
  // The grip: the man's own uniform against the back face at rest, his hand.
  const hand = all
    .filter((v) => v.joint === spine && v.role === 'uniform')
    .map((v) => toSpine(v.p, sw.t, sw.r, sw.s))
    .filter((q) => within(q) && dot(q, fwd) <= back && dot(q, fwd) >= back - GRIP_REACH_M / sw.s);
  if (hand.length === 0) throw new Error(`${id}: nothing of ${p}'s hand is against ${name}`);
  // It swings about the middle of his hand, its foot away from him. (Where the
  // centre is does not move the result: the face is carried to the hand below.)
  const grip = scale(hand.reduce((a, q) => add(a, q), [0, 0, 0] as V3), 1 / hand.length);
  const axis = norm(cross(scale(upHat, -1), fwd));
  const centre = plate.reduce((a, q) => add(a, q), [0, 0, 0] as V3);
  const c = scale(centre, 1 / plate.length);
  const boneRest = rest.t;

  // Every sample of the two clips: the torso's pose, and the legs in its frame.
  const legs = all.filter((v) => v.joint.getName().startsWith(`${p}_`) && /_(thigh|shin|foot)_[LR]$/.test(v.joint.getName()));
  if (legs.length === 0) throw new Error(`${id}: ${p} has no legs to clear`);
  const samples: { wt: V3; wr: typeof sw.r; ws: number; legs: V3[] }[] = [];
  for (const anim of doc.getRoot().listAnimations()) {
    if (!CARRY_CLIPS.includes(anim.getName())) continue;
    const tracks = tracksOf(anim);
    for (const t of denseTimes(tracks, CARRY_FPS)) {
      const pose = rig.sample(tracks, t);
      const w = rig.worldOf(spine, pose);
      const cache = new Map();
      const world = (n: Parameters<typeof rig.worldOf>[0]) => rig.worldOf(n, pose, cache);
      samples.push({ wt: w.t, wr: w.r, ws: w.s, legs: legs.map((v) => toSpine(carry(rig, world, v.joint, v.p), w.t, w.r, w.s)) });
    }
  }

  // Tilted by `a`: the least lift along the item's own axis that keeps its foot
  // no lower than it stands, and whether the legs are then behind its face.
  const clear = Math.min(...item.map((v) => v.p[1]));
  // How far the hand reaches toward the face, standing.
  const standing = Math.max(...hand.map((h) => dot(sub(h, grip), fwd)));
  const solve = (a: number): { need: number; push: V3; through: number } => {
    const q = qaxis(axis, a);
    // Swinging alone would leave the face off the hand (or in it): carry it
    // along its own normal until the hand is as near as it was standing.
    const near = Math.max(...hand.map((h) => dot(qrot(qconj(q), sub(h, grip)), fwd)));
    const push = scale(qrot(q, fwd), near - standing);
    const axisUp = qrot(q, up);
    let need = 0;
    for (const s of samples) {
      const k = qrot(s.wr, scale(axisUp, s.ws))[1];
      if (k <= 0.5) throw new Error(`${id} ${p}: ${name} leans past 60 deg -- no up to carry along`);
      let low = Infinity;
      for (const v of plate) {
        const at = add(add(grip, qrot(q, sub(v, grip))), push);
        low = Math.min(low, add(s.wt, qrot(s.wr, scale(at, s.ws)))[1]);
      }
      need = Math.max(need, (clear - low) / k);
    }
    let through = -Infinity;
    for (const s of samples) {
      for (const leg of s.legs) {
        // Back into the item's rest frame.
        const local = sub(add(grip, qrot(qconj(q), sub(sub(leg, grip), push))), scale(up, need));
        if (within(local)) through = Math.max(through, (dot(local, fwd) - back) * s.ws);
      }
    }
    return { need, push, through };
  };
  let angle = 0;
  let found = solve(0);
  while (found.through > -TILT_BEHIND_M) {
    angle += TILT_STEP_DEG;
    if (angle > TILT_MAX_DEG) throw new Error(`${id} ${p}: no tilt to ${TILT_MAX_DEG} deg clears the legs of ${name}`);
    found = solve(deg(angle));
  }

  const q = qaxis(axis, deg(angle));
  const at = add(add(grip, qrot(q, sub(add(c, scale(up, found.need)), grip))), found.push);
  // The bone sits at the item's centre; carry its own offset from it along.
  const offset = sub(boneRest, c);
  const t = add(at, qrot(q, offset));
  const r = qmul(q, rest.r);
  const lines: string[] = [];
  for (const anim of doc.getRoot().listAnimations()) {
    if (!CARRY_CLIPS.includes(anim.getName())) continue;
    const times = keyTimes(tracksOf(anim), `${p}_spine`);
    writeTrack(doc, anim, bone, 'translation', times, times.flatMap(() => [...t]));
    writeTrack(doc, anim, bone, 'rotation', times, times.flatMap(() => [...r]));
    let lo = Infinity;
    const now = tracksOf(anim);
    for (const at of denseTimes(now, CARRY_FPS)) lo = Math.min(lo, lowestY(rig, rig.sample(now, at), item));
    if (lo < clear - 1e-6) throw new Error(`${id} ${anim.getName()} ${p}: carried ${name} reads ${lo.toFixed(4)} m, under its ${clear.toFixed(4)}`);
    lines.push(
      `lift ${p} ${anim.getName()}: ${name} (${item.length} ${lift.role} vertices) tilted ${angle.toFixed(2)} deg about the grip ` +
        `and up its own axis ${(found.need * 1000).toFixed(0)} mm, legs ${(-found.through * 1000).toFixed(0)} mm behind it, ` +
        `lowest ${(lo * 1000).toFixed(1)} mm (it stands ${(clear * 1000).toFixed(1)} mm off the ground), ${times.length} keys`
    );
  }
  return lines;
}
