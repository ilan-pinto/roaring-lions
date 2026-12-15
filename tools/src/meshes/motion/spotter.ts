/**
 * The Spike team's spotter (GH-1847, the lead, 29 Nov 2026: "the second soldier should hold a gun or a rifle and watch
 * with the binoculars to point out to the other soldier where to shoot"; approved from the mock sheets the same day: the
 * KDF carbine slung muzzle-down on his chest, his right fist on its grip in idle and move, the binoculars raised to his
 * eyes in both fists in fire, moveFire and the kneel, no pointing arm).
 *
 * The importer (`tools/units/import_meshy_kdf_team.py`) gives him three bones of his own on his spine, each at rest
 * exactly where its part hung: `${p}_binos` (the glasses, hung on his chest), `${p}_strap` (their neck strap, its head at
 * the collar) and `${p}_sling` (the carbine, its head at the pistol grip). This step keys all three in every clip, and
 * his arms where a fist holds something:
 *
 *  - **The glasses.** Raised, they ride his HEAD: the eyepieces `SPOT_EYEPIECE_AHEAD` ahead of his face's front at
 *    `eyeY`, the barrels along the head's forward, solved once at rest and carried by the head's turn. Each fist closes
 *    on one barrel, `SPOT_FIST_OFF` off its axis: of the stations `SPOT_FIST_ALONG` (the front half, toward the
 *    objectives) x `SPOT_FIST_ROUND` (under the barrel round to its outer side), the one FARTHEST from that shoulder
 *    over the clip that the arm still reaches at `SPOT_REACH_USE` of its length. The elbow's angle is the cosine law's
 *    (upper arm 0.27 m, elbow to fist 0.42, shoulder to the fist on the glasses at his eyes), and the glasses are 0.13 m
 *    long, so where on them the fist closes moves it only a little; the farthest reachable station is the most open of
 *    these (GH-1847 shoulder re-cut, 30 Nov, the elbows' inner angle in fire / moveFire / kneel: the front ends' outer
 *    sides, the pick, 45-53 deg; the eyepiece ends' 47-53; straight under the barrels 40-47; a man's elbows with
 *    binoculars at his eyes are about 55-65).
 *    The arm is solved for the fist's own centroid (the forearm's outer tenth, as the hand gates read it), not for a
 *    point short of it. Through kneelIn / kneelOut the glasses travel between the chest and the eyes on the gunner's own
 *    aim timing (`transitionAim`, GH-1877's formula-hands path), and each fist travels with them from where it was.
 *  - **The strap** is drawn up into its collar (scale toward its head) over the first `STRAP_FOLD` of a raise: a band
 *    from the collar to glasses held at the eyes is not modelled, and a rigid band would stand out from his chest.
 *  - **The carbine** hangs where the importer slung it, carried by his spine, and SWINGS about its butt, as a sling lets
 *    it, by the least angle that keeps every one of its vertices `SLING_CLEAR` off his legs (capsules round thigh and
 *    shin, their radius measured off his own mesh) and `SLING_GROUND` over the ground: the stride's thigh and the
 *    kneel's raised knee push the muzzle forward and out. The swing's direction is chosen once per clip (the one whose
 *    worst frame needs the least), its angle per frame, so a looping clip loops. In idle and move his right fist rides
 *    the swung grip.
 *
 * Runs after the kneel and the pinned clip are built (it reads their bodies and replaces their arms).
 */
import type { Document, Node } from '@gltf-transform/core';
import { writeTrack } from './edit';
import { rlElbowHinge, twoBoneIK } from './hold';
import { transitionAim } from './kneel';
import { add, apply, compose, cross, deg, dot, invert, len, lerp3, norm, qaxis, qconj, qfromTo, qmul, qrot, qslerp, scale, sub, type Q, type V3, type Xf } from './math';
import { clipRange, denseTimes, restVertices, Rig, tracksOf, type Pose, type RestVertex } from './rig';

export interface SpotterSpec {
  readonly prefix: string;
  /** Clips with the glasses at his eyes in both fists. */
  readonly raised: readonly string[];
  /** Clips with his right fist on the carbine's pistol grip. */
  readonly grip: readonly string[];
  /** The bone side of his ANATOMICAL right (rig.py names the -y side "L"). */
  readonly right: 'L' | 'R';
  /** His eye height at rest, m (the importer's EYE_F 0.935 x the figure's 1.78 m: where the gunner's sight is set). */
  readonly eyeY: number;
}

/** The eyepieces' face at his face's front (the nose tip; the eyecups are on his eyes): 1.5 cm further back put 4-10
 *  glasses samples inside his head in fire, moveFire, the kneel and its transitions. */
export const SPOT_EYEPIECE_AHEAD = 0;
/** The fist's centroid this far off its barrel's axis (the barrel's radius is 0.034). */
export const SPOT_FIST_OFF = 0.04;
/** Where along its barrel a fist may close (fractions of the glasses' half-length, + toward the eyepieces: the front
 *  half only, see above), and round it, degrees from straight under it toward its outer side. */
export const SPOT_FIST_ALONG = [-0.8, -0.4, 0] as const;
/** A station is reachable when, in every raised frame, it is no farther from the shoulder than this share of the
 *  arm's own length (shoulder to elbow plus elbow to fist, at rest). */
export const SPOT_REACH_USE = 0.97;
export const SPOT_FIST_ROUND = [0, 30, 60, 90] as const;
export const SPOT_RAISE_BOW = 0.08;
export const STRAP_FOLD = 0.3;
export const SLING_CLEAR = 0.012;
export const SLING_GROUND = 0.01;
export const SLING_MAX_DEG = 85;
/** The swing directions tried, degrees: 0 swings the muzzle straight forward, 90 straight out to his left. */
export const SLING_DIRS_DEG = [-30, -15, 0, 15, 30, 45, 60, 75, 90] as const;
const FPS = 30;
const TRANSITION_FPS = 120;

interface Capsule { a: Node; b: Node; r: number }

function segDist(p: V3, a: V3, b: V3): number {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(1e-12, dot(ab, ab))));
  return len(sub(p, add(a, scale(ab, t))));
}

function centroid(ps: readonly V3[]): V3 {
  return scale(ps.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / ps.length);
}

/** The fist: the centroid of the forearm's outer tenth (its vertices farthest from the elbow), at rest. */
export function fistRest(rig: Rig, verts: readonly RestVertex[], fore: Node): V3 {
  const elbow = rig.restWorld.get(fore)!.t;
  const own = verts.filter((v) => v.joint === fore && v.role !== 'weapon' && v.role !== 'metal');
  if (own.length < 8) throw new Error(`spotter: ${fore.getName()} carries ${own.length} vertices, no fist`);
  const d = own.map((v) => len(sub(v.p, elbow)));
  const cut = [...d].sort((a, b) => a - b)[Math.floor(d.length * 0.9)];
  return centroid(own.filter((_, i) => d[i] >= cut).map((v) => v.p));
}

export function applySpotter(doc: Document, id: string, spec: SpotterSpec): string[] {
  const p = spec.prefix;
  const left = spec.right === 'L' ? 'R' : 'L';
  const rig = new Rig(doc);
  const verts = restVertices(rig);
  const hinge = rlElbowHinge(rig) ?? {};
  const N = (s: string) => rig.node(`${p}_${s}`);
  const [spine, head, binos, strap, sling] = ['spine', 'head', 'binos', 'strap', 'sling'].map(N);
  const arm = (side: 'L' | 'R') => ({ up: N(`upperarm_${side}`), fo: N(`forearm_${side}`) });
  const arms = { right: arm(spec.right), left: arm(left) };
  const fist = { right: fistRest(rig, verts, arms.right.fo), left: fistRest(rig, verts, arms.left.fo) };
  const reachOf = (who: 'right' | 'left'): number => {
    const S = rig.restWorld.get(arms[who].up)!.t, E = rig.restWorld.get(arms[who].fo)!.t;
    return len(sub(E, S)) + len(sub(fist[who], E));
  };
  const reach = { right: reachOf('right'), left: reachOf('left') };

  // --- the glasses at rest: centre, barrel axis (toward the eyepieces, up), half-length, the two barrels' centres
  const glass = verts.filter((v) => v.joint === binos).map((v) => v.p);
  if (glass.length < 16) throw new Error(`${id}: ${glass.length} vertices on ${p}_binos`);
  const bc = centroid(glass);
  let sxx = 0, sxy = 0, syy = 0;
  for (const g of glass) { const dx = g[0] - bc[0], dy = g[1] - bc[1]; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let ax: V3 = [Math.cos(th), Math.sin(th), 0];
  if (ax[1] < 0) ax = scale(ax, -1);
  const ext = Math.max(...glass.map((g) => dot(sub(g, bc), ax)));
  // glTF +Z is his anatomical right; a barrel is the half on one side of the centre
  const barrelRest = { right: centroid(glass.filter((g) => g[2] > bc[2])), left: centroid(glass.filter((g) => g[2] <= bc[2])) };

  // --- his face at rest (head-bound face vertices): its front, and its centre across
  const face = verts.filter((v) => v.joint === head && v.role === 'face').map((v) => v.p);
  if (face.length < 8) throw new Error(`${id}: ${face.length} face vertices on ${p}_head`);
  const faceFront = Math.max(...face.map((f) => f[0]));
  const faceZ = centroid(face)[2];
  const eye: V3 = [faceFront + SPOT_EYEPIECE_AHEAD, spec.eyeY, faceZ];
  const raisedR: Q = qfromTo(ax, [-1, 0, 0]);
  const raisedRest: Xf = { t: sub(eye, qrot(raisedR, scale(ax, ext))), r: raisedR, s: 1 };
  const binosRest = rig.restWorld.get(binos)!;
  const headRest = rig.restWorld.get(head)!;
  // the barrels in the glasses' own frame
  const barrelLocal = { right: apply(invert(binosRest), barrelRest.right), left: apply(invert(binosRest), barrelRest.left) };
  const axGlass = qrot(qconj(binosRest.r), ax);
  // Each fist closes on the barrel on ITS side as the glasses are RAISED (glTF +Z, his right). Keyed by the barrels'
  // sides as they hang on his chest, the raise's turn swapped them and the forearms crossed under his chin, each fist
  // on the far barrel (GH-1847 shoulder re-cut, 30 Nov; the shipped 29 Nov file did it too: right fist at the left
  // barrel's outer edge, read in Blender).
  const zRaised = (k: 'right' | 'left'): number => apply(raisedRest, barrelLocal[k])[2];
  const own: Record<'right' | 'left', 'right' | 'left'> = zRaised('right') >= zRaised('left') ? { right: 'right', left: 'left' } : { right: 'left', left: 'right' };
  /** A fist's target on its barrel, glasses at world `g`: station [along, round]. */
  const fistOn = (g: Xf, who: 'right' | 'left', st: readonly [number, number]): V3 => {
    const axisW = qrot(g.r, axGlass);
    const c = apply(g, barrelLocal[own[who]]);
    const outW0 = sub(c, g.t);
    const outW = norm(sub(outW0, scale(axisW, dot(outW0, axisW))));
    const downW = norm(sub([0, -1, 0], scale(axisW, -axisW[1])));
    const dir = norm(add(scale(downW, Math.cos(deg(st[1]))), scale(outW, Math.sin(deg(st[1])))));
    return add(add(c, scale(axisW, st[0] * ext)), scale(dir, SPOT_FIST_OFF));
  };

  // --- the carbine: its vertices in the sling bone's frame, its butt (the swing's pivot)
  const slingRest = rig.restWorld.get(sling)!;
  const carb = verts.filter((v) => v.joint === sling).map((v) => v.p);
  if (carb.length < 50) throw new Error(`${id}: ${carb.length} vertices on ${p}_sling: no carbine`);
  const cc = centroid(carb);
  // the carbine's long axis: the farthest vertex from the centroid, oriented butt -> muzzle (downward)
  const far = carb.reduce((a, q) => (len(sub(q, cc)) > len(sub(a, cc)) ? q : a));
  let cax = norm(sub(far, cc));
  if (cax[1] > 0) cax = scale(cax, -1);
  const tmin = Math.min(...carb.map((q) => dot(sub(q, cc), cax)));
  const butt = centroid(carb.filter((q) => dot(sub(q, cc), cax) < tmin + 0.03));
  const carbLocal = carb.map((q) => apply(invert(slingRest), q));
  const buttLocal = apply(invert(slingRest), butt);
  const axLocal = qrot(qconj(slingRest.r), cax);

  // --- his legs as capsules, radius the 90th percentile of the part's vertices off the bone's segment
  const caps: Capsule[] = [];
  for (const side of ['L', 'R'] as const) {
    for (const [a, b] of [[`thigh_${side}`, `shin_${side}`], [`shin_${side}`, `foot_${side}`]] as const) {
      const na = N(a), nb = N(b);
      const A = rig.restWorld.get(na)!.t, B = rig.restWorld.get(nb)!.t;
      const ds = verts.filter((v) => v.joint === na && v.role !== 'weapon').map((v) => segDist(v.p, A, B)).sort((x, y) => x - y);
      if (ds.length < 8) throw new Error(`${id}: ${a} carries ${ds.length} vertices`);
      caps.push({ a: na, b: nb, r: ds[Math.floor(ds.length * 0.9)] });
    }
  }

  const lines: string[] = [];
  lines.push(
    `spotter ${p}: glasses ${glass.length} verts, half-length ${ext.toFixed(3)} m, raised eyepieces at ` +
      `(${eye.map((x) => x.toFixed(3)).join(', ')}); carbine ${carb.length} verts, butt at (${butt.map((x) => x.toFixed(3)).join(', ')}); ` +
      `leg capsules r ${caps.map((c) => c.r.toFixed(3)).join('/')}; right fist on the ${own.right === 'right' ? 'barrel that hangs on his right' : 'barrel that hangs on his left (the raise turns them)'}; arms reach ${reach.right.toFixed(3)} / ${reach.left.toFixed(3)} m to the fist`
  );

  for (const anim of doc.getRoot().listAnimations()) {
    const name = anim.getName();
    const tracks = tracksOf(anim);
    const living = !(name === 'down' || name === 'wreck');
    const transition = name === 'kneelIn' || name === 'kneelOut';
    const times = living ? denseTimes(tracks, transition ? TRANSITION_FPS : FPS) : [];
    if (!living || times.length < 2) {
      // the corpse shows: every new bone at rest, keyed over the clip's own range (glTF wants strictly increasing times)
      const [r0, r1] = clipRange(tracks);
      const t0 = r0, t1 = r1 > r0 ? r1 : r0 + 1 / FPS;
      for (const n of [binos, strap, sling]) {
        const r = rig.rest.get(n)!;
        writeTrack(doc, anim, n, 'translation', [t0, t1], [...r.t, ...r.t]);
        writeTrack(doc, anim, n, 'rotation', [t0, t1], [...r.r, ...r.r]);
      }
      writeTrack(doc, anim, strap, 'scale', [t0, t1], [1, 1, 1, 1, 1, 1]);
      continue;
    }
    const t0 = times[0], t1 = times[times.length - 1];
    const raiseOf = (t: number): number => {
      if (spec.raised.includes(name)) return 1;
      if (transition) return transitionAim(name as 'kneelIn' | 'kneelOut', false, (t - t0) / Math.max(1e-9, t1 - t0));
      return 0;
    };
    const holdsGrip = spec.grip.includes(name) || transition;
    const poses = times.map((t) => rig.sample(tracks, t));

    // the carbine's swing: per direction, the least angle each frame needs; the clip takes the direction whose worst
    // frame needs the least
    const fwdOf = (pose: Pose): V3 => {
      const f = qrot(rig.worldOf(spine, pose).r, qrot(qconj(rig.restWorld.get(spine)!.r), [1, 0, 0]));
      return norm([f[0], 0, f[2]]);
    };
    const swingNeed = (pose: Pose, dirDeg: number): { theta: number; k: V3; pivot: V3; base: Xf } => {
      // from the sling's REST on his spine, never the clip's own key: a re-run must not swing an already swung carbine
      const base = compose(rig.worldOf(spine, pose), rig.rest.get(sling)!);
      const pivot = apply(base, buttLocal);
      const X = qrot(base.r, axLocal);
      const fwd = fwdOf(pose);
      const leftW = norm(cross([0, 1, 0], fwd)); // up x forward = his anatomical left (glTF -Z at rest)
      const dRaw = add(scale(fwd, Math.cos(deg(dirDeg))), scale(leftW, Math.sin(deg(dirDeg))));
      const d = norm(sub(dRaw, scale(X, dot(dRaw, X))));
      const k = norm(cross(X, d));
      const capW = caps.map((c) => ({ a: rig.worldOf(c.a, pose).t, b: rig.worldOf(c.b, pose).t, r: c.r }));
      const pts = carbLocal.map((q) => apply(base, q));
      for (let a = 0; a <= SLING_MAX_DEG; a++) {
        const q = qaxis(k, deg(a));
        let ok = true;
        for (const pt of pts) {
          const w = add(pivot, qrot(q, sub(pt, pivot)));
          if (w[1] < SLING_GROUND) { ok = false; break; }
          for (const c of capW) if (segDist(w, c.a, c.b) < c.r + SLING_CLEAR) { ok = false; break; }
          if (!ok) break;
        }
        if (ok) return { theta: a, k, pivot, base };
      }
      return { theta: Number.NaN, k, pivot, base };
    };
    let bestDir = 0, bestWorst = Infinity;
    for (const dd of SLING_DIRS_DEG) {
      let worst = 0;
      for (const pose of poses) {
        const n = swingNeed(pose, dd).theta;
        worst = Math.max(worst, Number.isNaN(n) ? Infinity : n);
        if (worst >= bestWorst) break;
      }
      if (worst < bestWorst) { bestWorst = worst; bestDir = dd; }
    }
    if (!Number.isFinite(bestWorst)) throw new Error(`${id}: ${name}: no swing up to ${SLING_MAX_DEG} deg clears the carbine off his legs and the ground`);

    // each fist's station on its barrel: the one farthest from its shoulder, summed over the clip's raised frames (the
    // glasses as they will be drawn: the chest-to-eyes blend of each frame), that the arm reaches in every one of them
    const glassAt = (pose: Pose, t: number): Xf => {
      const w = raiseOf(t);
      const chestW = compose(rig.worldOf(spine, pose), rig.rest.get(binos)!);
      const eyesW = compose(compose(rig.worldOf(head, pose), invert(headRest)), raisedRest);
      return { t: lerp3(chestW.t, eyesW.t, w), r: qslerp(chestW.r, eyesW.r, w), s: 1 };
    };
    const station = new Map<'right' | 'left', readonly [number, number]>();
    for (const who of ['right', 'left'] as const) {
      let best: readonly [number, number] | undefined, bestD = -Infinity;
      for (const a of SPOT_FIST_ALONG) for (const r of SPOT_FIST_ROUND) {
        let d = 0, far = 0;
        for (const [i, t] of times.entries()) {
          if (raiseOf(t) <= 0) continue;
          const di = len(sub(fistOn(glassAt(poses[i], t), who, [a, r]), rig.worldOf(arms[who].up, poses[i]).t));
          d += di;
          far = Math.max(far, di);
        }
        if (far <= SPOT_REACH_USE * reach[who] && d > bestD + 1e-9) { bestD = d; best = [a, r]; }
      }
      if (!best) throw new Error(`${id}: ${name}: no station on the glasses' front half within ${SPOT_REACH_USE} of the ${who} arm's ${reach[who].toFixed(3)} m`);
      station.set(who, best);
    }
    const out = new Map<string, number[]>();
    const push = (k: string, v: readonly number[]) => { const a = out.get(k) ?? []; a.push(...v); out.set(k, a); };
    let fistWorst = 0, gripWorst = 0;
    for (const [i, t] of times.entries()) {
      const pose = poses[i];
      // the sling
      const sw = swingNeed(pose, bestDir);
      const q = qaxis(sw.k, deg(sw.theta));
      const slingW: Xf = { t: add(sw.pivot, qrot(q, sub(sw.base.t, sw.pivot))), r: qmul(q, sw.base.r), s: sw.base.s };
      const slingL = rig.localFor(sling, slingW, pose);
      pose.set(sling, slingL);
      // the glasses: chest (carried by the spine) to eyes (carried by the head)
      const w = raiseOf(t);
      const chestW = compose(rig.worldOf(spine, pose), rig.rest.get(binos)!);
      const headW = rig.worldOf(head, pose);
      const eyesW = compose(compose(headW, invert(headRest)), raisedRest);
      const glassW: Xf = { t: lerp3(chestW.t, eyesW.t, w), r: qslerp(chestW.r, eyesW.r, w), s: 1 };
      const binosL = rig.localFor(binos, glassW, pose);
      pose.set(binos, binosL);
      // the fists
      const onBarrel = (who: 'right' | 'left'): V3 => fistOn(glassW, who, station.get(who)!);
      const fwd = fwdOf(pose);
      const leftW = norm(cross([0, 1, 0], fwd));
      const solve = (who: 'right' | 'left', target: V3, pole: V3): number =>
        twoBoneIK(rig, pose, arms[who].up, arms[who].fo, fist[who], target, pole, true, hinge[arms[who].up.getName()]);
      // pole: elbows down and out, the right one out to his right (-leftW), the left one to his left
      const poleOut = (who: 'right' | 'left', fwdK: number): V3 => norm(add(add([0, -1, 0], scale(leftW, who === 'right' ? -1.0 : 1.0)), scale(fwd, fwdK)));
      const gripAt = slingW.t; // the sling bone's head is the pistol grip
      if (w > 0) {
        const here = (who: 'right' | 'left') => apply(rig.worldOf(arms[who].fo, pose), apply(invert(rig.restWorld.get(arms[who].fo)!), fist[who]));
        const fromRight = holdsGrip ? gripAt : here('right');
        const fromLeft = here('left');
        // between the chest and the eyes a fist travels on an arc bowed SPOT_RAISE_BOW forward of the straight line,
        // which would carry the arm across his chest
        const bow = scale(fwd, SPOT_RAISE_BOW * Math.sin(Math.PI * w));
        fistWorst = Math.max(fistWorst, solve('right', add(lerp3(fromRight, onBarrel('right'), w), bow), poleOut('right', 0)));
        fistWorst = Math.max(fistWorst, solve('left', add(lerp3(fromLeft, onBarrel('left'), w), bow), poleOut('left', 0)));
      } else if (holdsGrip) {
        gripWorst = Math.max(gripWorst, solve('right', gripAt, poleOut('right', 0.2)));
      }
      push('binos:t', binosL.t); push('binos:r', binosL.r);
      push('sling:t', slingL.t); push('sling:r', slingL.r);
      const s = Math.max(0, 1 - w / STRAP_FOLD);
      push('strap:s', [s, s, s]);
      for (const who of ['right', 'left'] as const) {
        push(`${arms[who].up.getName()}:r`, pose.get(arms[who].up)!.r);
        push(`${arms[who].fo.getName()}:r`, pose.get(arms[who].fo)!.r);
      }
    }
    for (const [k, v] of out) {
      const [n, path] = k.split(':');
      const node = n === 'binos' ? binos : n === 'sling' ? sling : n === 'strap' ? strap : rig.node(n);
      writeTrack(doc, anim, node, path === 't' ? 'translation' : path === 'r' ? 'rotation' : 'scale', times, v);
    }
    const sr = rig.rest.get(strap)!;
    writeTrack(doc, anim, strap, 'translation', [t0, t1], [...sr.t, ...sr.t]);
    writeTrack(doc, anim, strap, 'rotation', [t0, t1], [...sr.r, ...sr.r]);
    lines.push(
      `spotter ${name}: ${times.length} keys, glasses ${spec.raised.includes(name) ? 'raised' : transition ? 'raised on the aim timing' : 'on his chest'}, ` +
        `carbine swing dir ${bestDir} deg, up to ${bestWorst.toFixed(0)} deg; fists at ${[...station].map(([k, v]) => `${k} ${v.join('/')}`).join(', ')}; worst fist miss on the glasses ${(fistWorst * 100).toFixed(1)} cm, on the grip ${(gripWorst * 100).toFixed(1)} cm`
    );
  }
  return lines;
}
