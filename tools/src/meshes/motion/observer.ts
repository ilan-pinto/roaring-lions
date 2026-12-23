/**
 * The Sarim Observer Team's own clips (GH-2803, plan section 6.2). Runs after the hold, the kneel and the pinned
 * huddle, and before `fire-kneels` turns the finished `kneel` into `fire`.
 *
 * The observer (`${spot}`) keeps the rifle hold for the walk and is left out of the kneel's aim (`motion-pass.ts`), so
 * he takes the unarmed, upright kneel, as at_team's spotter does. This step then:
 *
 *  - **raises his glasses** (`${spot}_binos`, on his spine, hung on his chest at rest) into both fists in `idle`,
 *    `kneel` and `fire`, riding his head, and through `kneelIn` / `kneelOut` on the aim's own timing;
 *  - **hangs his rifle** muzzle-down on his chest in every halted clip, swung about its butt by the least angle that
 *    clears his legs and the ground (`motion/spotter.ts`'s rule); in `pinned` his right fist is on its grip;
 *  - keeps the rifle at the low ready in `moveFire` too (`move`'s upper body): he never shoulders it;
 *  - sweeps his head over the `kneel` loop.
 *
 * The radio man (`${radio}`) keeps the base's hold and kneel. This step turns him side-on in `idle`, so the set shows
 * behind his back (and squares him up through `kneelIn`, turns him again through `kneelOut`), leans him into the walk under the set's weight and sways the whip at the stride's rate.
 */
import type { Document, Node } from '@gltf-transform/core';
import { heldBones, holdFrame, type HoldContext } from './apply-hold';
import { writeTrack } from './edit';
import { rlElbowHinge, twoBoneIK } from './hold';
import { transitionAim } from './kneel';
import { add, apply, compose, cross, deg, dot, invert, len, lerp3, norm, qaxis, qconj, qfromTo, qmul, qrot, qslerp, scale, smoothstep, sub, type Q, type V3, type Xf } from './math';
import { clipRange, denseTimes, restVertices, Rig, tracksOf, type Pose } from './rig';
import { fistRest, SPOT_REACH_USE, SPOT_RAISE_BOW, SLING_CLEAR, SLING_DIRS_DEG, SLING_GROUND, SLING_MAX_DEG } from './spotter';

export interface ObserverSpec {
  /** The man with the binoculars. */
  readonly spot: string;
  /** The man with the radio set. */
  readonly radio: string;
  /** The bone side of the observer's ANATOMICAL right. */
  readonly right: 'L' | 'R';
  /** His eye height at rest, m. */
  readonly eyeY: number;
}

/** Glasses at his eyes (`w` 1) in these; through the two transitions on the aim's timing; on his chest otherwise. */
const RAISED = ['idle', 'kneel', 'fire'];
/** Rifle hung on his chest in these (and blended through the transitions); in his hands in `move` and `moveFire`. */
const HUNG = ['idle', 'kneel', 'fire', 'pinned'];
const HEAD_SWEEP_DEG = 20;
const LEAN_DEG = { spot: 2, radio: 5 };
const WHIP_SWAY_DEG = 4;
/** How much wider than the Spike spotter's the glasses' way up bows out from the chest: without it the elbow folds past
 *  what the militia's own does. */
const RAISE_BOW = 3 * SPOT_RAISE_BOW;
/** ...and dips under the straight line, m. */
const RAISE_DIP = 0.05;
/** How far the elbow's pole points down, against 1 out to the side. */
const ELBOW_DOWN = 0.6;
/** The radio man's share of the aim while he stands: the rifle a little up, his support hand out from under it. */
const STANDING_AIM = 0.5;
/** A fist's middle off its barrel's axis, m: further than the Spike spotter's, so the claw shows past the face. */
const FIST_OFF = 0.055;
/** The share of the glasses' rise over which the arms pass from the rifle hold to the glasses' solve. */
const EASE_W = 0.4;
/** How far the radio man stands turned from his facing in `idle`, deg: the set shows behind him. */
/** Negative turns him to his own right, away from the observer, who stands on his left front. */
const SIDE_ON_DEG = -90;
/** The hung rifle's middle, from the spine joint at rest (m): in front of his right chest. */
const HANG_AT: V3 = [0.2, 0.07, 0.09];
/** ...and in `pinned`, where his fist is on the grip: lower, or the arm folds past what the militia's own does. */
const PINNED_HANG_DROP = 0.05;
/** The fists' stations on a barrel: along it (share of half-length, + toward the eyepieces) and round it (degrees from
 *  under it toward its outer side). */
const ALONG = [-0.7, -0.35, 0, 0.3] as const;
const ROUND = [0, 30, 60, 90] as const;
/** Between the eyepieces and the face's front, m. */
const EYEPIECE_AHEAD = 0.004;
const FPS = 30;
const TRANSITION_FPS = 120;

interface Capsule { a: Node; b: Node; r: number }
function segDist(p: V3, a: V3, b: V3): number {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(1e-12, dot(ab, ab))));
  return len(sub(p, add(a, scale(ab, t))));
}
const centroid = (ps: readonly V3[]): V3 => scale(ps.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / ps.length);

/** A node's world turned by `q` about its own head. */
function turnWorld(rig: Rig, pose: Pose, node: Node, q: Q): void {
  const w = rig.worldOf(node, pose);
  pose.set(node, rig.localFor(node, { t: w.t, r: qmul(q, w.r), s: w.s }, pose));
}

export function applyObserver(doc: Document, id: string, spec: ObserverSpec, holds: readonly HoldContext[]): string[] {
  const rig = new Rig(doc);
  const verts = restVertices(rig);
  const hinge = rlElbowHinge(rig) ?? {};
  const N = (s: string) => rig.node(`${spec.spot}_${s}`);
  const R = (s: string) => rig.node(`${spec.radio}_${s}`);
  const hold = holds.find((h) => h.hold.prefix === spec.spot);
  if (!hold) throw new Error(`${id}: no hold for ${spec.spot}`);
  const radioHold = holds.find((h) => h.hold.prefix === spec.radio);
  if (!radioHold) throw new Error(`${id}: no hold for ${spec.radio}`);
  const [spine, neck, head, binos, weapon] = ['spine', 'neck', 'head', 'binos', 'weapon'].map(N);
  const left = spec.right === 'L' ? 'R' : 'L';
  const arms = { right: { up: N(`upperarm_${spec.right}`), fo: N(`forearm_${spec.right}`) }, left: { up: N(`upperarm_${left}`), fo: N(`forearm_${left}`) } };
  const fist = { right: fistRest(rig, verts, arms.right.fo), left: fistRest(rig, verts, arms.left.fo) };
  const reachOf = (who: 'right' | 'left'): number => {
    const S = rig.restWorld.get(arms[who].up)!.t, E = rig.restWorld.get(arms[who].fo)!.t;
    return len(sub(E, S)) + len(sub(fist[who], E));
  };
  const reach = { right: reachOf('right'), left: reachOf('left') };

  // --- the glasses at rest: the barrels hang down (toward the objectives), one each side along z
  const glass = verts.filter((v) => v.joint === binos).map((v) => v.p);
  if (glass.length < 40) throw new Error(`${id}: ${glass.length} vertices on the binoculars`);
  const binosRest = rig.restWorld.get(binos)!;
  const bc = centroid(glass);
  const axis: V3 = [0, 1, 0]; // toward the eyepieces, as they hang
  const half = Math.max(...glass.map((g) => g[1])) - bc[1];
  const barrel = [centroid(glass.filter((g) => g[2] > binosRest.t[2])), centroid(glass.filter((g) => g[2] <= binosRest.t[2]))];

  // --- raised: eyepieces at the front of his face, barrels level and forward
  const face = verts.filter((v) => v.joint === head && v.role === 'face').map((v) => v.p);
  if (face.length < 8) throw new Error(`${id}: ${face.length} face vertices`);
  const eye: V3 = [Math.max(...face.map((f) => f[0])) + EYEPIECE_AHEAD, spec.eyeY, centroid(face)[2]];
  // a quarter turn about z: the eyepieces' way (+y) goes back to his face, the face that was forward (+x) goes up
  const raisedQ: Q = qaxis([0, 0, 1], Math.PI / 2);
  const eyepieceLocal = apply(invert(binosRest), [binosRest.t[0], binosRest.t[1], binosRest.t[2]]);
  const raisedRest: Xf = { t: sub(eye, qrot(raisedQ, qrot(binosRest.r, eyepieceLocal))), r: qmul(raisedQ, binosRest.r), s: 1 };
  const barrelLocal = barrel.map((b) => apply(invert(binosRest), b));
  const axLocal = qrot(qconj(binosRest.r), axis);
  // each fist takes the barrel on its own side as they are raised (+z is his right)
  const zOf = (i: number): number => apply(raisedRest, barrelLocal[i])[2];
  const own = zOf(0) >= zOf(1) ? { right: 0, left: 1 } : { right: 1, left: 0 };
  const fistOn = (g: Xf, who: 'right' | 'left', st: readonly [number, number]): V3 => {
    const axisW = qrot(g.r, axLocal);
    const c = apply(g, barrelLocal[own[who]]);
    const out0 = sub(c, apply(g, barrelLocal[1 - own[who]]));
    const out = norm(sub(out0, scale(axisW, dot(out0, axisW))));
    const down = norm(sub([0, -1, 0], scale(axisW, -axisW[1])));
    return add(add(c, scale(axisW, st[0] * half)), scale(norm(add(scale(down, Math.cos(deg(st[1]))), scale(out, Math.sin(deg(st[1]))))), FIST_OFF));
  };

  // --- the rifle: its vertices in its bone's frame, the butt it swings about, and where it hangs
  const gunPts = verts.filter((v) => v.joint === weapon).map((v) => v.p);
  if (gunPts.length < 50) throw new Error(`${id}: ${gunPts.length} vertices on ${spec.spot}_weapon`);
  const gunRest = rig.restWorld.get(weapon)!;
  const gc = centroid(gunPts);
  const far = gunPts.reduce((a, q) => (len(sub(q, gc)) > len(sub(a, gc)) ? q : a));
  let bore = norm(sub(far, gc));
  if (bore[0] < 0) bore = scale(bore, -1); // at rest it points forward
  const tmin = Math.min(...gunPts.map((q) => dot(sub(q, gc), bore)));
  const butt = centroid(gunPts.filter((q) => dot(sub(q, gc), bore) < tmin + 0.03));
  // turn it muzzle-down, flat against his chest
  const hangQ = qmul(qaxis([0, 1, 0], Math.PI / 2), qfromTo(bore, [0, -1, 0]));
  const spineRest = rig.restWorld.get(spine)!;
  const hangAt = add(spineRest.t, HANG_AT);
  const hungRest: Xf = { t: add(hangAt, qrot(hangQ, sub(gunRest.t, gc))), r: qmul(hangQ, gunRest.r), s: 1 };
  const hungOnSpine = compose(invert(spineRest), hungRest);
  const gunLocal = gunPts.map((q) => apply(invert(gunRest), q));
  const buttLocal = apply(invert(gunRest), butt);
  const boreLocal = qrot(qconj(gunRest.r), bore);

  const caps: Capsule[] = [];
  for (const side of ['L', 'R'] as const)
    for (const [a, b] of [[`thigh_${side}`, `shin_${side}`], [`shin_${side}`, `foot_${side}`]] as const) {
      const na = N(a), nb = N(b);
      const A = rig.restWorld.get(na)!.t, B = rig.restWorld.get(nb)!.t;
      const ds = verts.filter((v) => v.joint === na && v.role !== 'weapon').map((v) => segDist(v.p, A, B)).sort((x, y) => x - y);
      if (ds.length < 8) throw new Error(`${id}: ${a} carries ${ds.length} vertices`);
      caps.push({ a: na, b: nb, r: ds[Math.floor(ds.length * 0.9)] });
    }

  // the right fist's place on the rifle: where the hold puts it at the start of `idle`
  const idle = doc.getRoot().listAnimations().find((a) => a.getName() === 'idle');
  if (!idle) throw new Error(`${id}: no idle`);
  const idleTracks = tracksOf(idle);
  const pose0 = rig.sample(idleTracks, clipRange(idleTracks)[0]);
  const fistHere = (pose: Pose, who: 'right' | 'left'): V3 => apply(rig.worldOf(arms[who].fo, pose), apply(invert(rig.restWorld.get(arms[who].fo)!), fist[who]));
  const gripLocal = apply(invert(rig.worldOf(weapon, pose0)), fistHere(pose0, 'right'));

  // he never shoulders it: `moveFire` is `move` above the hips (read before this step rewrites `move`)
  const stride = doc.getRoot().listAnimations().find((a) => a.getName() === 'move');
  if (!stride) throw new Error(`${id}: no move`);
  const moveTracks = tracksOf(stride);
  const [m0, m1] = clipRange(moveTracks);
  const cycle = m1 - m0;
  const upper = [...heldBones(spec.spot).map((b) => rig.node(b)), weapon];

  const lines = [`observer ${spec.spot}: glasses ${glass.length} verts, raised eyepieces at (${eye.map((x) => x.toFixed(3)).join(', ')}); rifle ${gunPts.length} verts`];
  const radioRoot = R('root');
  const ant = R('ant');
  const radioSpine = R('spine');

  for (const anim of doc.getRoot().listAnimations()) {
    const name = anim.getName();
    if (name === 'down' || name === 'wreck') continue;
    const tracks = tracksOf(anim);
    const transition = name === 'kneelIn' || name === 'kneelOut';
    const times = denseTimes(tracks, transition ? TRANSITION_FPS : FPS);
    if (times.length < 2) throw new Error(`${id}: ${name} has ${times.length} keys`);
    const [t0, t1] = [times[0], times[times.length - 1]];
    const walking = name === 'move' || name === 'moveFire';
    const uOf = (t: number): number => (t - t0) / Math.max(1e-9, t1 - t0);
    const raiseOf = (t: number): number => (RAISED.includes(name) ? 1 : transition ? transitionAim(name as 'kneelIn' | 'kneelOut', false, uOf(t)) : 0);
    const hungOf = (t: number): number => (HUNG.includes(name) ? 1 : transition ? transitionAim(name as 'kneelIn' | 'kneelOut', false, uOf(t)) : 0);

    // side-on in `idle`; he squares up through the drop and turns again through the rise, so neither starts with a snap
    const sideOf = (t: number): number =>
      name === 'idle' ? 1 : name === 'kneelIn' ? 1 - smoothstep(uOf(t)) : name === 'kneelOut' ? smoothstep(uOf(t)) : 0;

    const poses = times.map((t) => {
      const pose = rig.sample(tracks, t);
      if (name === 'moveFire') {
        const walk = rig.sample(moveTracks, m0 + ((t - t0) % cycle));
        for (const n of upper) pose.set(n, walk.get(n) ?? rig.rest.get(n)!);
      }
      if (name === 'idle') holdFrame(rig, pose, radioHold, STANDING_AIM);
      if (walking) {
        for (const [bone, deg_] of [[spine, LEAN_DEG.spot], [radioSpine, LEAN_DEG.radio]] as const) turnWorld(rig, pose, bone, qaxis([0, 0, 1], -deg(deg_)));
      }
      if (name === 'kneel') turnWorld(rig, pose, neck, qaxis([0, 1, 0], deg(HEAD_SWEEP_DEG) * Math.sin(2 * Math.PI * uOf(t))));
      return pose;
    });

    // the rifle's swing: per direction the least angle each frame needs; the clip takes the direction whose worst frame
    // needs the least (`motion/spotter.ts`)
    const hungAt = (pose: Pose): Xf => compose(rig.worldOf(spine, pose), hungOnSpine);
    const fwdOf = (pose: Pose): V3 => {
      const f = qrot(rig.worldOf(spine, pose).r, qrot(qconj(spineRest.r), [1, 0, 0]));
      return norm([f[0], 0, f[2]]);
    };
    const swing = (pose: Pose, dirDeg: number): { theta: number; k: V3; pivot: V3; base: Xf } => {
      const low = hungAt(pose);
      const base: Xf = name === 'pinned' ? { ...low, t: add(low.t, [0, -PINNED_HANG_DROP, 0]) } : low;
      const pivot = apply(base, buttLocal);
      const X = qrot(base.r, boreLocal);
      const fwd = fwdOf(pose);
      const leftW = norm(cross([0, 1, 0], fwd));
      const dRaw = add(scale(fwd, Math.cos(deg(dirDeg))), scale(leftW, Math.sin(deg(dirDeg))));
      const k = norm(cross(X, norm(sub(dRaw, scale(X, dot(dRaw, X))))));
      const capW = caps.map((c) => ({ a: rig.worldOf(c.a, pose).t, b: rig.worldOf(c.b, pose).t, r: c.r }));
      const pts = gunLocal.map((q) => apply(base, q));
      for (let a = 0; a <= SLING_MAX_DEG; a++) {
        const q = qaxis(k, deg(a));
        const ok = pts.every((pt) => {
          const w = add(pivot, qrot(q, sub(pt, pivot)));
          return w[1] >= SLING_GROUND && capW.every((c) => segDist(w, c.a, c.b) >= c.r + SLING_CLEAR);
        });
        if (ok) return { theta: a, k, pivot, base };
      }
      return { theta: Number.NaN, k, pivot, base };
    };
    let dir = 0, worstSwing = 0;
    if (times.some((t) => hungOf(t) > 0)) {
      worstSwing = Infinity;
      for (const dd of SLING_DIRS_DEG) {
        let worst = 0;
        for (const [i, t] of times.entries()) {
          if (hungOf(t) <= 0) continue;
          const n = swing(poses[i], dd).theta;
          worst = Math.max(worst, Number.isNaN(n) ? Infinity : n);
          if (worst >= worstSwing) break;
        }
        if (worst < worstSwing) { worstSwing = worst; dir = dd; }
      }
      if (!Number.isFinite(worstSwing)) throw new Error(`${id}: ${name}: no swing up to ${SLING_MAX_DEG} deg clears the rifle off his legs and the ground`);
    }

    const glassAt = (pose: Pose, t: number): Xf => {
      const w = raiseOf(t);
      const chest = compose(rig.worldOf(spine, pose), rig.rest.get(binos)!);
      const eyes = compose(compose(rig.worldOf(head, pose), invert(rig.restWorld.get(head)!)), raisedRest);
      return { t: lerp3(chest.t, eyes.t, w), r: qslerp(chest.r, eyes.r, w), s: 1 };
    };
    // each fist's station: the one farthest from its shoulder that the arm reaches in every raised frame
    const station = new Map<'right' | 'left', readonly [number, number]>();
    if (times.some((t) => raiseOf(t) > 0))
      for (const who of ['right', 'left'] as const) {
        let best: readonly [number, number] | undefined, bestD = -Infinity;
        for (const a of ALONG) for (const r of ROUND) {
          let d = 0, worst = 0;
          for (const [i, t] of times.entries()) {
            if (raiseOf(t) <= 0) continue;
            const di = len(sub(fistOn(glassAt(poses[i], t), who, [a, r]), rig.worldOf(arms[who].up, poses[i]).t));
            d += di;
            worst = Math.max(worst, di);
          }
          if (worst <= SPOT_REACH_USE * reach[who] && d > bestD + 1e-9) { bestD = d; best = [a, r]; }
        }
        if (!best) throw new Error(`${id}: ${name}: no station on the glasses within ${SPOT_REACH_USE} of the ${who} arm's ${reach[who].toFixed(3)} m`);
        station.set(who, best);
      }

    const out = new Map<Node, { t: number[]; r: number[] }>();
    const written: Node[] = [binos, ...new Set([...heldBones(spec.spot).map((b) => rig.node(b)), weapon, ...heldBones(spec.radio).map((b) => rig.node(b)), rig.node(radioHold.weaponName), ant, radioRoot])];
    let miss = 0;
    for (const [i, t] of times.entries()) {
      const pose = poses[i];
      const h = hungOf(t), w = raiseOf(t);
      if (h > 0) {
        const sw = swing(pose, dir);
        const q = qaxis(sw.k, deg(sw.theta));
        const hung: Xf = { t: add(sw.pivot, qrot(q, sub(sw.base.t, sw.pivot))), r: qmul(q, sw.base.r), s: 1 };
        const held = rig.worldOf(weapon, pose);
        pose.set(weapon, rig.localFor(weapon, { t: lerp3(held.t, hung.t, h), r: qslerp(held.r, hung.r, h), s: 1 }, pose));
      }
      const g = glassAt(pose, t);
      pose.set(binos, rig.localFor(binos, g, pose));
      const fwd = fwdOf(pose);
      const leftW = norm(cross([0, 1, 0], fwd));
      // elbows down and out
      const pole = (who: 'right' | 'left', fwdK: number): V3 => norm(add(add([0, -ELBOW_DOWN, 0], scale(leftW, who === 'right' ? -1 : 1)), scale(fwd, fwdK)));
      const solve = (who: 'right' | 'left', target: V3, p: V3): number => twoBoneIK(rig, pose, arms[who].up, arms[who].fo, fist[who], target, p, true, hinge[arms[who].up.getName()]);
      if (w > 0) {
        const arc = Math.sin(Math.PI * w);
        const bow = add(scale(fwd, RAISE_BOW * arc), [0, -RAISE_DIP * arc, 0]);
        for (const who of ['right', 'left'] as const) {
          const from = fistHere(pose, who);
          const joints = [arms[who].up, arms[who].fo];
          const was = joints.map((n) => pose.get(n) ?? rig.rest.get(n)!);
          const err = solve(who, add(lerp3(from, fistOn(g, who, station.get(who)!), w), bow), pole(who, 0));
          if (w >= EASE_W) miss = Math.max(miss, err);
          // the solver's elbow direction is not the hold's: ease into it, or the arm snaps on the first key of the rise
          else {
            const k = smoothstep(w / EASE_W);
            joints.forEach((n, j) => {
              const now = pose.get(n)!;
              pose.set(n, { t: lerp3(was[j].t, now.t, k), r: qslerp(was[j].r, now.r, k), s: now.s });
            });
          }
        }
      } else if (name === 'pinned') {
        solve('right', apply(rig.worldOf(weapon, pose), gripLocal), pole('right', 0.2));
      }
      if (walking) pose.set(ant, rig.localFor(ant, (() => {
        const base = compose(rig.worldOf(radioSpine, pose), rig.rest.get(ant)!);
        const q = qaxis([0, 0, 1], deg(WHIP_SWAY_DEG) * Math.sin((2 * Math.PI * (t - t0)) / cycle));
        return { t: base.t, r: qmul(q, base.r), s: 1 };
      })(), pose));
      if (sideOf(t) > 0) turnWorld(rig, pose, radioRoot, qaxis([0, 1, 0], deg(SIDE_ON_DEG) * sideOf(t)));
      for (const n of written) {
        const x = pose.get(n) ?? rig.rest.get(n)!;
        const o = out.get(n) ?? { t: [], r: [] };
        o.t.push(...x.t);
        o.r.push(...x.r);
        out.set(n, o);
      }
    }
    for (const [n, v] of out) {
      writeTrack(doc, anim, n, 'translation', times, v.t);
      writeTrack(doc, anim, n, 'rotation', times, v.r);
    }
    lines.push(
      `observer ${name}: ${times.length} keys, glasses ${RAISED.includes(name) ? 'raised' : transition ? 'on the aim timing' : 'on his chest'}, ` +
        `rifle ${HUNG.includes(name) ? 'hung' : transition ? 'blending' : 'in his hands'} (swing dir ${dir} deg, up to ${worstSwing.toFixed(0)} deg)` +
        (station.size ? `, fists at ${[...station].map(([k, v]) => `${k} ${v.join('/')}`).join(', ')}, worst miss ${(miss * 100).toFixed(1)} cm` : '')
    );
  }
  return lines;
}
