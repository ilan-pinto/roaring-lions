/**
 * The 60 mm Mortar Team's own clips (the Mortar + Spike uplift, the lead's approval of 20 Nov 2026, plan section 5).
 * Three men on the Rifle Squad's skinned body: the gunner `mtr_crew0` on the tube's left at the sight, the assistant
 * gunner `mtr_crew1` on its right facing it, the ammunition bearer `mtr_no3` (the leader) behind him to his right.
 * Built LAST in the motion pass, over what the generic steps made (the replanted walk, the hold's carbines, the
 * huddle), and replacing `idle`, `fire`, `move`, `moveFire` and `pinned`; `down` and `wreck` keep their bodies and
 * gain the props' keys.
 *
 *   idle      all three kneel (`kneel.ts`'s kneel solve, from each man's own segments; the loader up on the ball of his
 *             back foot, `SEAT_HIGH_M`) and turn to the work; carbines hanging on their slings in front, where the sculpt
 *             holds them, each swung about its sling point just clear of his legs (`swingCarbine`). The gunner's
 *             support fist on the tube at the bipod collar, his firing fist on the elevating crank; the assistant
 *             gunner and the bearer each hold a round at the chest, fins down, both fists on it.
 *   fire      1.6 s (`FIRE_S`; the crew-fire mortar table's 1.5 s plus the hand-off): 0-0.12 s the assistant gunner
 *             lifts the round into the muzzle and lets it go (the hang-and-drop compressed into the clip's head, the
 *             plan's Q7 (a): `fire` latches on the shot, so the drop cannot come before it); everyone ducks from the
 *             blast to 0.7, the loader's hands down at his side and thigh; the bearer holds the next round out at 1.1-1.3
 *             and the assistant gunner turns to him and takes it, then swings it round him to his chest; the bearer takes
 *             another from the bag. The last key is the first: the clip loops onto `idle`.
 *   move      the walk the generic pass made, with the load: the gunner carries the tube and its folded bipod on his
 *             right shoulder (support fist on the tube, firing fist on a folded leg), the carbine slung, leaning
 *             `LOAD_LEAN_DEG`; the assistant gunner has the baseplate on his back and the bearer the round bag, both
 *             with their carbines at low ready (the hold's), leaning less.
 *   moveFire  `move`, key for key (the plan: "move's legs and carry, no aim"; `mesh_gait` wants every armed walker to
 *             have one).
 *   pinned    the huddle at the tube: the gunner folded over his hands on the collar and the crank, the assistant
 *             gunner folded over the round at his chest, the bearer folded over his carbine, held in both fists and swung
 *             clear of his folded legs.
 *
 * Every held object is a station table: a hand's ideal world transform is `object frame . F^-1 . handRest`, where F is
 * the frame of the CARBINE's own channel through that fist at rest (the support fist's: the bore line through it; the
 * firing fist's: the pistol grip's long axis), so a fist sculpted closed on the carbine closes the same way on a round,
 * a tube or a crank handle, rolled about the object's axis by whatever roll its arm reaches best (searched).
 * `hold.placeHand` then does what it does for the carbine: the hand bone exactly on its station (`locked`), the arm
 * reaching for the wrist by two-bone IK, the forearm's twist carrying the hand's pronation. The wrist's stretch (the
 * skinned wrist absorbing an arm too short for its station) is measured and refused over `MAX_WRIST_STRETCH_M`.
 *
 * Props, and which clip draws them (scale 0 elsewhere -- the runtime does not reset a bone a clip leaves unkeyed, so
 * every clip keys every prop bone):
 *   prop              the deployed mortar        idle, fire, pinned, down, wreck
 *   mtr_crew0_tube    the carried tube           move, moveFire
 *   mtr_crew1_plate   the carried baseplate      move, moveFire
 *   mtr_no3_bag       the round bag              on his back in move, moveFire, down, wreck; on the ground beside him
 *                                                in idle, fire, pinned (he takes the rounds from it)
 *   mtr_*_round       the two rounds             idle, fire, pinned (in hands, in the bag, in the tube)
 *
 * Fire points (`rl_fire`, the renderer's muzzle flash and baseplate dust): the mortar's measured muzzle and plate.
 */
import type { Animation, Document, Node } from '@gltf-transform/core';
import { writeTrack } from './edit';
import { describeHands, type HandStation } from './hands';
import { handMemoryOf, placeHand, rotateWorld, setHandMemoryOf, setHoldDt } from './hold';
import { kneelBody, kneelerOf, lowestY, plantLeg, shiftRoot, type Kneeler, type Pt, KNEEL_GROUND_CLEAR, KNEEL_HIP_FRAC } from './kneel';
import {
  add,
  compose,
  cross,
  deg,
  dot,
  invert,
  len,
  lerp3,
  norm,
  qaxis,
  qbasis,
  qconj,
  qmul,
  qnorm,
  qrot,
  qslerp,
  scale,
  smoothstep,
  sub,
  type Q,
  type V3,
  type Xf,
} from './math';
import { carry, clipRange, restSkinnedVertices, Rig, tracksOf, type Pose } from './rig';

export const MORTAR_CREW_VERSION = 1;
const G = 'mtr_crew0';
const A = 'mtr_crew1';
const B = 'mtr_no3';
const CREW = [G, A, B] as const;
type Who = (typeof CREW)[number];

/** The clip sample rate (the hold's own `HELD_KEY_STEP_S`: a hand on its station at two keys stays on it between). */
export const MORTAR_FPS = 30;
/** `fire`'s length, seconds: the crew-fire mortar table's 1.5 s, plus the hand-off of the next round. */
export const FIRE_S = 1.6;
/** Each man's turn to his work in the kneeling clips, degrees, positive to his LEFT (glTF +Y turn). */
export const SEAT_YAW_DEG: Readonly<Record<Who, number>> = { mtr_crew0: -40, mtr_crew1: 25, mtr_no3: 35 };
/** ...and the torso's further turn over those knees, degrees (left positive): the assistant gunner kneels with his feet to
 *  the front, clear of the baseplate and the bipod's leg (his front boot stood in the plate's rim when his whole body
 *  faced the tube), and turns his shoulders to it. */
export const SEAT_TWIST_DEG: Readonly<Record<Who, number>> = { mtr_crew0: 0, mtr_crew1: 35, mtr_no3: 0 };
/** The kneeling torso's lean toward the work, degrees forward (a man at a tube, not sighting a carbine). */
export const SEAT_LEAN_DEG: Readonly<Record<Who, number>> = { mtr_crew0: 14, mtr_crew1: 8, mtr_no3: 8 };
/** The load on the walk (the plan's Q10): the gunner under the tube leans this far forward, the others less. */
export const LOAD_LEAN_DEG: Readonly<Record<Who, number>> = { mtr_crew0: 6, mtr_crew1: 4, mtr_no3: 4 };
/** The pinned huddle's fold (`pinned.ts` folds 40/10; the two whose hands are on the work fold less to keep them). */
export const PINNED_FOLD: Readonly<Record<Who, { spine: number; neck: number }>> = {
  mtr_crew0: { spine: 22, neck: 12 },
  mtr_crew1: { spine: 28, neck: 10 },
  mtr_no3: { spine: 40, neck: 10 },
};
/** The most a hand's roll about its object changes between two keys of a running hold, degrees: 60 at 30 Hz is 1,800
 *  deg/s, under mesh_arm_pops' 2,400. An unbounded search mid-clip swung a forearm 5,083 deg/s. */
export const MAX_ROLL_STEP_DEG = 60;
/** The skinned wrist may stretch this far (metres) between the arm's reach and the hand on its station. */
export const MAX_WRIST_STRETCH_M = 0.03;
/** The tube's collar station: the support fist on the bore line this fraction of the way from the socket to the muzzle,
 *  just above the bipod's collar block. */
export const COLLAR_T = 0.7;
/** Where on the crank's handle the firing fist closes, as a fraction of the way from the face to its tip. */
export const CRANK_GRIP = 0.55;
/** The round's stations, fractions of its length from the tail: the assistant gunner's support fist high on the body,
 *  the bearer's lower on it, both firing fists round the fin boom. */
export const ROUND_STATION = { bodyHigh: 0.57, bodyLow: 0.5, boom: 0.16 } as const;
/** A round held at the chest: its centre in the holder's own frame (forward, up, right), and its lean back toward him. */
export const CHEST_ROUND: V3 = [0.3, 0.86, 0.02];
export const CHEST_ROUND_TILT_DEG = 12;
/** The hang: the round's tail this far up the tube's axis from the muzzle, at the moment it is let go. */
export const HANG_TAIL_M = 0.02;
/** The carried tube's stations in its own frame (breech on the origin, bore +X, metres): the support fist on the tube
 *  ahead of the shoulder, the firing fist on a folded bipod leg under it. */
export const CARRY_TUBE_X = 0.74;
export const CARRY_LEG_X = 0.62;
/** The bag on the ground at the bearer's knee, in his own frame (forward, -, right), standing on its bottom: ahead of
 *  him and a little to his right, where both his hands reach into it (at his side, the support hand crossing his body
 *  to it stood 0.21 m short). */
export const BAG_GROUND: V3 = [0.3, 0, 0.1];
/** The loader rises off his knee to hang the round (both feet planted, the knee lifting): metres his hips go up. The
 *  muzzle of a 1.02 m tube at 70 deg stands 1.12 m high, over the reach of a man sitting back on his heel. */
export const HANG_RISE_M = 0.12;
/** ...over this long, seconds (a smoothstep's peak speed is 1.5 x rise / time: 0.12 m in 0.09 s is 2 m/s, the review's F1
 *  bar; 0.22 m in 0.06 s was 5.5). */
export const HANG_RISE_S = 0.09;
/** The kneeling seat's hips this far (metres) above `kneel.ts`'s, in idle and fire: the loader kneels up on the ball of his
 *  back foot, so the hang is HANG_RISE_M more, not 0.22 (the review's F1). The huddle keeps the low seat. */
export const SEAT_HIGH_M: Readonly<Record<Who, number>> = { mtr_crew0: 0, mtr_crew1: 0.1, mtr_no3: 0 };
/** The rebuilt tube's radius (83 mm across, measured off the Meshy tube's own sections: `mortar_team_part.py`) over the
 *  support fist's channel (the carbine's handguard, about 47 mm across), metres: the support fist sits this much further off
 *  the tube's axis than off the carbine's bore. On the axis it sank into the tube and G3 read 13-16 % of the palm on it. */
export const TUBE_THICKER_M = 0.016;
/** After the drop the loader's support fist draws back toward him this far (metres, level) before it goes down. */
export const PULL_BACK_M = 0.2;
/** The round he takes at the hand-off swings round him to his chest: its tail never nearer his spine than this (metres,
 *  level). */
export const HOME_CLEAR_M = 0.3;
/** The carried tube sits this far further out from the gunner's head than the gear seats it (metres, square to the tube),
 *  read with the lift (`CARRY_ON_M`): further out it sinks into the carrying arm (0.06 m: 177 samples; 0.09: 781). */
export const CARRY_OUT_M = 0.04;
/** The loader's support fist between the drop and the hand-off: in his own frame, forward, height above the ground, out
 *  to its own side (metres). 0.72 m high is 400 mm under the muzzle. */
export const SUPPORT_REST: V3 = [0.22, 0.72, 0.2];
/** The carried tube's pitch in the world on the walk, degrees (the plan's Q10: 30; the review's B5 bar: 25 in every key).
 *  The tube rides the spine, so the walk's lean took 12-17 deg off the 30 it was seated at: each key turns it back up,
 *  about the point where it rests on the shoulder. 26, not 30: at 30 the folded legs under its rear stayed in the carrying
 *  arm whatever the lift (round 2's R2-B2). */
export const CARRY_WORLD_PITCH_DEG = 26;
/** Where the carried tube rests on the shoulder, along it from its foot (metres): the gear's CARRY_BEHIND_M. */
export const CARRY_REST_X = 0.4;
/** The carried tube's clearance over the shoulder, the neck and the helmet, metres, once lifted out of them (the lift reads
 *  capsules; at 12 mm the mesh still read 2-6 samples in the arm and the neck). */
export const CARRY_ON_M = 0.035;
/** The slung carbine's swing (the review's B1: kneeling, the front thigh rose into the carbine hanging at its sculpted
 *  chest pose -- 798-2,594 samples inside the legs): each key, the carbine turns about its sling point (its highest point
 *  at rest) by the least swing -- about the man's forward axis (its low end out to the side) and his lateral axis (fore
 *  and aft), SWING_STEP_DEG apart up to SWING_MAX_DEG -- that leaves every sample of it SWING_CLEAR_M outside his legs
 *  (each thigh and shin a capsule of its own vertices' 90th-percentile radius) and no deeper in his trunk than the sculpt
 *  holds it, preferring the last key's swing; where none does, the one that misses least. */
export const SWING_STEP_DEG = 5;
export const SWING_MAX_DEG = 60;
export const SWING_CLEAR_M = 0.012;
/** ...and that leaves no sample of it more than this (metres) deeper in his trunk -- the spine and both upper arms, capsules
 *  as the legs are -- than it sits at the sculpt (the round-2 review's R2-B1: clearing the legs alone drove the stocks into
 *  the chests, 1,476-4,982 samples in pinned). */
export const SWING_TRUNK_SLACK_M = 0.005;
/** The `fire` track's grid of swings, degrees (forward, right, up axes of the spine): SWING_KEY_MAX_DEG apart, pendulum
 *  axes to SWING_MAX_DEG, the turn about the vertical to 30. */
const TRACK_GRID: readonly (readonly [number, number, number])[] = (() => {
  const out: [number, number, number][] = [];
  for (let a = -60; a <= 60; a += 5) for (let b = -60; b <= 60; b += 5) for (let c = -30; c <= 30; c += 5) out.push([a, b, c]);
  return out;
})();
const TRACK_NEAR: readonly number[][] = (() => {
  const at = new Map(TRACK_GRID.map((g, i) => [g.join(','), i]));
  return TRACK_GRID.map(([a, b, c]) => {
    const out: number[] = [];
    for (const da of [-5, 0, 5]) for (const db of [-5, 0, 5]) for (const dc of [-5, 0, 5]) {
      // two axes at most a key: all three at 5 deg read 10.8 deg in the spine's frame (the bar is 10)
      if (da !== 0 && db !== 0 && dc !== 0) continue;
      const j = at.get([a + da, b + db, c + dc].join(','));
      if (j !== undefined) out.push(j);
    }
    return out;
  });
})();
/** A slung carbine hangs muzzle-down: its muzzle at least this far (metres) below its butt (R3-B1's bar is 0.15; the
 *  gunner's huddle carbine lay level across his face, 59 mm). */
export const CARBINE_HANG_M = 0.16;
/** The most the swing turns between two keys, degrees an axis (round 3 of the review, R3-B1: at 20 the carbines snapped up
 *  to 31 deg a key in the spine's frame; the bar is 10). */
export const SWING_KEY_MAX_DEG = 5;
/** How far (metres) a shoulder may slide toward a station out of reach: `crew-fire.ts`'s SHOULDER_REACH_M. */
export const SHOULDER_REACH_M = 0.06;
/** Where the hand-off happens: between the two men's seats, at this height. */
export const HANDOFF_Y = 0.86;
/** How far the loader turns his shoulders (degrees, left positive) to take the next round from the bearer. */
export const HANDOFF_TURN_DEG = -60;
/** The fire table: degrees of world-space turn on top of the kneeling idle. spine/head [pitch forward, yaw left]. */
export interface MortarKey {
  readonly t: number;
  readonly spine: readonly [number, number];
  readonly head: readonly [number, number];
}
export const FIRE_KEYS: Readonly<Record<Who, readonly MortarKey[]>> = {
  // On the tube's left, the muzzle on his right: he ducks and turns his head LEFT, away from it (crew-fire's mortar
  // table, mirrored), hands kept on the collar and the crank; rises at 0.7; back on the sight by 1.1.
  mtr_crew0: [
    { t: 0, spine: [0, 0], head: [0, 0] },
    { t: 0.15, spine: [10, 0], head: [20, 30] },
    { t: 0.7, spine: [10, 0], head: [20, 30] },
    { t: 1.1, spine: [0, 0], head: [0, 0] },
    { t: FIRE_S, spine: [0, 0], head: [0, 0] },
  ],
  // The loader: up into the hang (0-0.12), then the duck and the turn away (spine 25, head 40, crew-fire's mortar
  // mate), up again by 1.1 to take the next round.
  mtr_crew1: [
    { t: 0, spine: [0, 0], head: [0, 0] },
    { t: 0.1, spine: [10, 0], head: [-14, 0] },
    { t: 0.12, spine: [8, 0], head: [-14, 0] },
    { t: 0.25, spine: [25, -12], head: [10, -40] },
    { t: 0.7, spine: [25, -12], head: [10, -40] },
    { t: 1.1, spine: [0, 0], head: [0, 0] },
    // ...and turns his shoulders to the bearer behind him on his right to take it, then back to the tube with it (the round
    // came home through his chest when he took it facing the tube)
    { t: 1.22, spine: [6, HANDOFF_TURN_DEG], head: [0, -10] },
    { t: 1.34, spine: [6, HANDOFF_TURN_DEG], head: [0, -10] },
    { t: FIRE_S, spine: [0, 0], head: [0, 0] },
  ],
  // The bearer ducks too (less: he is furthest from the tube), then reaches out with the next round.
  mtr_no3: [
    { t: 0, spine: [0, 0], head: [0, 0] },
    { t: 0.2, spine: [12, 0], head: [15, -20] },
    { t: 0.7, spine: [12, 0], head: [15, -20] },
    { t: 1.05, spine: [0, 0], head: [0, 0] },
    // holding the round out to the loader he keeps his head up and aside, off its nose (at [10, -8] / [5, 0] his head came
    // down onto it: 106 samples in his head and neck at 1.27 s, between the gate's instants)
    { t: 1.25, spine: [5, -8], head: [-12, 25] },
    { t: 1.45, spine: [16, 10], head: [20, 15] },
    { t: FIRE_S, spine: [0, 0], head: [0, 0] },
  ],
};
/** The fire choreography's beats, seconds. */
const T = { hang: 0.1, drop: 0.12, gone: 0.125, pull: 0.2, freeA: 0.3, reach: 1.1, meet: 1.25, swap: 1.3, regrip: 1.37, bag: 1.45 } as const;

interface MortarExtras {
  readonly set: Record<string, V3>;
  readonly carry: Record<string, V3>;
  readonly plate: Record<string, V3>;
  readonly round: { readonly length: number; readonly body_d: number; readonly boom_d: number };
  readonly bag: { readonly size: V3 };
  readonly rest: Record<string, { t: V3; r: Q }>;
  readonly bones: Record<string, string>;
}

const UP: V3 = [0, 1, 0];
const restXf = (x: { t: V3; r: Q }): Xf => ({ t: x.t, r: x.r, s: 1 });

/** An object's frame: x along `axis`, y as near `ref` as the axis allows, at `point`. */
export function frame(point: V3, axis: V3, ref: V3): Xf {
  return { t: point, r: qbasis(axis, ref), s: 1 };
}

/** `ref` turned about `axis` by `theta`. */
export function rollAbout(axis: V3, ref: V3, theta: number): V3 {
  const a = norm(axis);
  const r0 = norm(sub(ref, scale(a, dot(ref, a))));
  return qrot(qaxis(a, theta), r0);
}

export function lerpXf(a: Xf, b: Xf, u: number): Xf {
  return { t: lerp3(a.t, b.t, u), r: qslerp(a.r, b.r, u), s: a.s + (b.s - a.s) * u };
}

function lerpKeys(keys: readonly MortarKey[], t: number): { spine: [number, number]; head: [number, number] } {
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1].t <= t) i++;
  const a = keys[i];
  const b = keys[Math.min(i + 1, keys.length - 1)];
  const u = b.t > a.t ? smoothstep((t - a.t) / (b.t - a.t)) : 0;
  const v = (x: readonly [number, number], y: readonly [number, number]): [number, number] => [x[0] + (y[0] - x[0]) * u, x[1] + (y[1] - x[1]) * u];
  return { spine: v(a.spine, b.spine), head: v(a.head, b.head) };
}

/** A held object's station for one hand: where on the object the fist closes and along which axis. */
interface Station {
  readonly point: V3;
  readonly axis: V3;
  /** A reference direction off the axis that `theta` is measured from (any; the roll is searched). */
  readonly ref: V3;
  /** How much thicker (metres, in radius) the object is here than the carbine's channel through the fist: the fist sits that
   *  much further off the axis, its palm on the surface (a tube's support fist; 0 for a round, a crank, a carbine). */
  readonly thicker?: number;
}

/** The fist's channel frame for a station: the carbine's, moved off the object's axis by `thicker`, toward the back of the
 *  hand (the frame's +y, `channelFrames`' ref). */
function fcOf(h: { readonly fc: Xf }, s: Station): Xf {
  return s.thicker ? compose(h.fc, { t: [0, -s.thicker, 0], r: [0, 0, 0, 1], s: 1 }) : h.fc;
}

/** One hand of one man, with the carbine's channel through that fist at rest. */
interface Hand {
  readonly st: HandStation;
  /** The carbine's channel frame through this fist at rest (x along the channel). */
  readonly fc: Xf;
  readonly upper: Node;
  readonly fore: Node;
  /** The roll that last served, and which way along the axis the fist faces. */
  theta: number;
  sign: 1 | -1;
  searched: boolean;
}

interface Man {
  readonly p: Who;
  readonly kneeler: Kneeler;
  readonly root: Node;
  readonly spine: Node;
  readonly neck: Node;
  readonly head: Node;
  readonly weapon: Node;
  readonly fire: Hand;
  readonly support: Hand;
  readonly body: Pt[];
}

/** The fist's own vertices (the hand bone's) at rest: their centroid. */
function fistCentroid(verts: readonly { joint: Node; p: V3 }[], hand: Node): V3 {
  const own = verts.filter((v) => v.joint === hand);
  if (own.length < 50) throw new Error(`mortar-crew: ${hand.getName()} carries ${own.length} vertices, no fist`);
  return scale(own.reduce((a, v) => add(a, v.p), [0, 0, 0] as V3), 1 / own.length);
}

/** PCA's major axis of a point set. */
function majorAxis(pts: readonly V3[]): { c: V3; axis: V3 } {
  const c = scale(pts.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / pts.length);
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of pts) {
    const d = sub(p, c);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i * 3 + j] += d[i] * d[j];
  }
  let v: V3 = [1, 0.3, 0.2];
  for (let it = 0; it < 60; it++) {
    v = norm([m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]);
  }
  return { c, axis: v };
}

/**
 * The carbine's channel through each fist, at rest. The support fist C-clamps the handguard: its channel is the bore line,
 * through the point of it nearest the fist. The firing fist is closed round the pistol grip: its channel is the grip's own
 * long axis, read off the weapon's vertices inside the fist below the bore (PCA), pointing down the grip. `ref` points from
 * the channel to the fist's mass: the back of the hand.
 */
export function channelFrames(verts: readonly { joint: Node; p: V3; role: string }[], weapon: Node, hands: { fire: HandStation; support: HandStation }, wf: { butt: V3; axis: V3; up: V3 }): { fire: Xf; support: Xf; gripPts: number } {
  const cS = fistCentroid(verts, hands.support.hand);
  const onBore = add(wf.butt, scale(wf.axis, dot(sub(cS, wf.butt), wf.axis)));
  const support = frame(onBore, wf.axis, sub(cS, onBore));
  const cF = fistCentroid(verts, hands.fire.hand);
  const gun = verts.filter((v) => v.joint === weapon && v.role === 'weapon').map((v) => v.p);
  const inGrip = gun.filter((q) => len(sub(q, cF)) < 0.07 && dot(sub(q, wf.butt), wf.up) < -0.02);
  let axis: V3;
  let c: V3;
  if (inGrip.length >= 20) {
    const m = majorAxis(inGrip);
    c = m.c;
    axis = dot(m.axis, wf.up) < 0 ? m.axis : scale(m.axis, -1);
  } else {
    // too few to read: a pistol grip raked 20 degrees back from straight down the weapon's own up
    c = cF;
    axis = norm(add(scale(wf.up, -Math.cos(deg(20))), scale(wf.axis, -Math.sin(deg(20)))));
  }
  const ref = sub(cF, add(c, scale(axis, dot(sub(cF, c), axis))));
  return { fire: frame(c, axis, len(ref) > 1e-4 ? ref : wf.axis), support, gripPts: inGrip.length };
}

export function applyMortarCrew(doc: Document, id: string): string[] {
  const root = doc.getRoot();
  const scene = root.listScenes()[0];
  const ex = (scene.getExtras() ?? {}) as { rl_mortar?: MortarExtras };
  const mx = ex.rl_mortar;
  if (!mx) throw new Error(`${id}: no rl_mortar on the scene (import_meshy_skinned_team.py writes it)`);
  const rig = new Rig(doc);
  const verts = restSkinnedVertices(rig);
  const lines: string[] = [];
  const anim = (name: string): Animation => {
    const a = root.listAnimations().find((x) => x.getName() === name);
    if (!a) throw new Error(`${id}: no ${name} clip to build from`);
    return a;
  };
  // ---- the men -----------------------------------------------------------
  const men = new Map<Who, Man>();
  for (const p of CREW) {
    const weapon = rig.node(`${p}_weapon`);
    const shoot = rig.restWorld.get(rig.node(`${p}_upperarm_L`))!.t[2] > rig.restWorld.get(rig.node(`${p}_upperarm_R`))!.t[2] ? 'L' : 'R';
    const hands = describeHands(rig, p, shoot);
    if (!hands) throw new Error(`${id}: ${p} has no modelled hands (rl_hands)`);
    // the weapon bone sits at the butt (apply-hold.ts `weaponRest`, identity rotation); the bore and the weapon's up are
    // the importer's frame (`rl_hands.weapons`), which the wedge never turns
    const rh = (scene.getExtras() as { rl_hands?: { weapons: Record<string, { q: Q }> } }).rl_hands!;
    const q = rh.weapons[p].q;
    const wframe = { butt: rig.restWorld.get(weapon)!.t, axis: qrot(q, [1, 0, 0]), up: qrot(q, [0, 1, 0]) };
    const hr = hands;
    const cf = channelFrames(verts, weapon, hands, wframe);
    const mk = (st: HandStation, fc: Xf): Hand => ({ st, fc, upper: st.upper, fore: st.fore, theta: 0, sign: 1, searched: false });
    const kneeler = kneelerOf(rig, p, verts);
    const body = verts.filter((v) => v.joint.getName().startsWith(`${p}_`) && !/_(weapon|round|tube|plate|bag)$/.test(v.joint.getName()))
      .map((v) => ({ joint: v.joint, p: v.p, ...(v.influences ? { influences: v.influences } : {}) }));
    men.set(p, {
      p, kneeler, body,
      root: rig.node(`${p}_root`), spine: rig.node(`${p}_spine`), neck: rig.node(`${p}_neck`), head: rig.node(`${p}_head`), weapon,
      fire: mk(hr.fire, cf.fire), support: mk(hr.support, cf.support),
    });
    lines.push(`mortar ${p}: firing fist's channel off ${cf.gripPts} grip vertices; support fist's the bore line`);
  }
  // ---- the props ---------------------------------------------------------
  const bone = (k: string): Node => rig.node(mx.bones[k]);
  const propBones = ['set', 'carry', 'plate', 'bag', 'mtr_crew1_round', 'mtr_no3_round'].map(bone);
  /** The bone's local pose that puts its part (whose bind placement is `mx.rest[k]`) at model transform `m`. */
  const place = (pose: Pose, k: string, m: Xf, s = 1): void => {
    const b = bone(k);
    const w = compose(compose(m, invert(restXf(mx.rest[k]))), rig.restWorld.get(b)!);
    const l = rig.localFor(b, w, pose);
    pose.set(b, { ...l, s });
  };
  const hide = (pose: Pose, k: string): void => {
    const b = bone(k);
    pose.set(b, { ...rig.rest.get(b)!, s: 0 });
  };
  const atRest = (pose: Pose, k: string): void => {
    const b = bone(k);
    pose.set(b, { ...rig.rest.get(b)!, s: 1 });
  };
  // the deployed mortar's stations (team frame, static)
  const socket = mx.set.socket;
  const muzzle = mx.set.muzzle;
  const tubeAxis = norm(sub(muzzle, socket));
  const tubeLen = len(sub(muzzle, socket));
  // the elevating crank's handle, added by `mortar_team_part.py` on the collar block's left face (glTF -Z) and measured
  // there: the firing fist closes round it at CRANK_GRIP of the way out from the face
  const cb = mx.set.crank_base;
  const ct = mx.set.crank_tip;
  if (!cb || !ct) throw new Error(`${id}: rl_mortar.set has no crank_base / crank_tip (mortar_team_part.py writes them)`);
  const crankAxis = norm(sub(ct, cb));
  const crank: Station = { point: lerp3(cb, ct, CRANK_GRIP), axis: crankAxis, ref: UP };
  const collar: Station = { point: add(socket, scale(tubeAxis, COLLAR_T * tubeLen)), axis: tubeAxis, ref: [-1, 0, 0], thicker: TUBE_THICKER_M };
  lines.push(
    `mortar set: tube ${tubeLen.toFixed(3)} m socket-to-muzzle at ${((Math.asin(tubeAxis[1]) * 180) / Math.PI).toFixed(1)} deg; ` +
      `collar station (${collar.point.map((x) => x.toFixed(3)).join(', ')}), crank (${crank.point.map((x) => x.toFixed(3)).join(', ')}) on its handle`
  );
  const roundLen = mx.round.length;
  const roundStation = (m: Xf, frac: number): Station => ({ point: add(m.t, qrot(m.r, [0, frac * roundLen, 0])), axis: qrot(m.r, UP), ref: qrot(m.r, [1, 0, 0]) });
  const carryStation = (m: Xf, x: number, below: number, thicker = 0): Station => ({ point: add(m.t, qrot(m.r, [x, below, 0])), axis: qrot(m.r, [1, 0, 0]), ref: qrot(m.r, [0, 1, 0]), thicker });

  // ---- per frame helpers ---------------------------------------------------
  /** The man's own frame at his seat: his root's world position, turned by his root's yaw (forward, up, right). */
  const own = (pose: Pose, m: Man): Xf => {
    const w = rig.worldOf(m.root, pose);
    // the root bone's own axes are Blender's (its +X points back): the man's forward is world +X turned by the root's
    // turn from its rest
    const f = qrot(qmul(w.r, qconj(rig.restWorld.get(m.root)!.r)), [1, 0, 0]);
    return { t: w.t, r: qbasis(norm([f[0], 0, f[2]]), UP), s: 1 };
  };
  const lateral = (pose: Pose, m: Man): V3 => {
    const f = qrot(own(pose, m).r, [1, 0, 0]);
    return norm(cross(f, UP)) as V3;   // the man's right; a turn about it by +a pitches forward... see turn()
  };
  /** World-space pitch (forward) then yaw (to his left) of a node about its own origin. */
  const turn = (pose: Pose, m: Man, node: Node, pitchDeg: number, yawDeg: number): void => {
    if (pitchDeg) rotateWorld(rig, pose, node, qaxis(scale(lateral(pose, m), -1), deg(pitchDeg)));
    if (yawDeg) rotateWorld(rig, pose, node, qaxis(UP, deg(yawDeg)));
  };
  const wristStretch = (pose: Pose, h: Hand): number => {
    const w = rig.worlds(pose);
    const wrist = carry(rig, w, h.fore, rig.restWorld.get(h.st.hand)!.t);
    return len(sub(wrist, w(h.st.hand).t));
  };
  /** Slide a shoulder up to SHOULDER_REACH_M toward a point (scapular protraction and elevation), in its parent's frame. */
  const protract = (pose: Pose, h: Hand, toward: V3, k: number): void => {
    const at = rig.worldOf(h.upper, pose).t;
    const d = sub(toward, at);
    const want = scale(norm(d), Math.min(SHOULDER_REACH_M * k, len(d)));
    const pw = rig.worldOf(rig.parent.get(h.upper)!, pose);
    const local = qrot(qconj(pw.r), scale(want, 1 / pw.s));
    const cur = pose.get(h.upper)!;
    pose.set(h.upper, { ...cur, t: add(rig.rest.get(h.upper)!.t, local) });
  };
  /** One fist onto a station, the shoulder sliding toward it where the arm falls short; the roll searched (afresh on a
   *  hold's first frame, or where the last roll no longer serves, else near the last one). */
  const grip = (pose: Pose, h: Hand, s: Station, fresh: boolean, toward?: { theta: number; sign: 1 | -1 }): { cost: number; stretch: number } => {
    const restUpper = rig.rest.get(h.upper)!;
    pose.set(h.upper, { ...pose.get(h.upper)!, t: restUpper.t });
    if (toward && h.searched) {
      // the clip's end: the roll walks back to the one its first key holds, 15 deg a key, so the loop closes
      const d = Math.atan2(Math.sin(toward.theta - h.theta), Math.cos(toward.theta - h.theta));
      h.sign = toward.sign;
      h.theta += Math.max(-deg(15), Math.min(deg(15), d));
      const fo = frame(s.point, scale(s.axis, h.sign), rollAbout(s.axis, s.ref, h.theta));
      placeHand(rig, pose, h.st, compose(fo, invert(fcOf(h, s))), h.st.restPole ?? [-0.2, -1, 0]);
      return { cost: 0, stretch: wristStretch(pose, h) };
    }
    let r = gripOnce(pose, h, s, fresh);
    for (const k of [0.5, 1]) {
      if (r.stretch < 0.004) break;
      const saved = [h.upper, h.fore, h.st.hand].map((n) => pose.get(n)!);
      const th = h.theta, sg = h.sign;
      pose.set(h.upper, { ...pose.get(h.upper)!, t: restUpper.t });
      protract(pose, h, s.point, k);
      const r2 = gripOnce(pose, h, s, false);
      if (r2.stretch < r.stretch - 0.002) r = r2;
      else {
        [h.upper, h.fore, h.st.hand].forEach((n, i) => pose.set(n, saved[i]));
        h.theta = th; h.sign = sg;
      }
    }
    return r;
  };
  const gripOnce = (pose: Pose, h: Hand, s: Station, fresh: boolean): { cost: number; stretch: number } => {
    const tryAt = (sign: 1 | -1, theta: number, keep: boolean): { cost: number; stretch: number; snap: Xf[] } => {
      const nodes = [h.upper, h.fore, h.st.hand];
      const saved = nodes.map((n) => pose.get(n)!);
      const fo = frame(s.point, scale(s.axis, sign), rollAbout(s.axis, s.ref, theta));
      const delta = compose(fo, invert(fcOf(h, s)));
      const st = keep ? h.st : { ...h.st };
      const r = placeHand(rig, pose, st, delta, h.st.restPole ?? [-0.2, -1, 0]);
      const stretch = wristStretch(pose, h);
      const snap = nodes.map((n) => pose.get(n)!);
      nodes.forEach((n, i) => pose.set(n, saved[i]));
      return { cost: r.cost + 4 * Math.max(0, stretch - 0.01) + 0.6 * stretch, stretch, snap };
    };
    let best: { sign: 1 | -1; theta: number; cost: number; stretch: number; snap: Xf[] } | null = null;
    const consider = (sign: 1 | -1, theta: number, keep = false): void => {
      const r = tryAt(sign, theta, keep);
      const cost = r.cost + (h.searched ? 0.0004 * Math.abs(theta - h.theta) * (180 / Math.PI) / 10 + (sign !== h.sign ? 0.05 : 0) : 0);
      if (!best || cost < best.cost) best = { sign, theta, cost, stretch: r.stretch, snap: r.snap };
    };
    const full = (): void => {
      for (const sign of [1, -1] as const) for (let k = 0; k < 24; k++) consider(sign, (k * Math.PI) / 12);
      const b0 = best!;
      for (const d of [-7.5, 7.5, -3.75, 3.75]) consider(b0.sign, b0.theta + deg(d));
    };
    if (fresh || !h.searched) full();
    else {
      // a running hold turns its roll by little, and at most MAX_ROLL_STEP_DEG a key: a fresh search mid-clip swung a forearm
      // 5,083 deg/s between two keys where the loader lets go of the round (mesh_arm_pops' bar is 2,400)
      for (const d of [0, -7.5, 7.5, -15, 15]) consider(h.sign, h.theta + deg(d));
      // ...and only where the near rolls leave the wrist stretched, wider, up to MAX_ROLL_STEP_DEG a key, never the far side
      if ((best as unknown as { stretch: number }).stretch > 0.006) {
        for (let d = 22.5; d <= MAX_ROLL_STEP_DEG + 1e-9; d += 7.5) { consider(h.sign, h.theta - deg(d)); consider(h.sign, h.theta + deg(d)); }
      }
    }
    const b = best!;
    h.theta = b.theta;
    h.sign = b.sign;
    h.searched = true;
    // re-run the winner on the man's own station, so the hold's memory paces the next frame from it
    const fo = frame(s.point, scale(s.axis, b.sign), rollAbout(s.axis, s.ref, b.theta));
    placeHand(rig, pose, h.st, compose(fo, invert(fcOf(h, s))), h.st.restPole ?? [-0.2, -1, 0]);
    return { cost: b.cost, stretch: wristStretch(pose, h) };
  };
  /** A free fist: on the front knee (support) or his own thigh (firing), kneeling. */
  const freeStation = (pose: Pose, m: Man, which: 'fire' | 'support'): Station => {
    const w = rig.worlds(pose);
    if (which === 'support') {
      // the support fist down at his chest on its own side, wide of the tube (the review's B3: at least 300 mm under the
      // muzzle from 0.30 s; resting on his knee, the slerp to it ran his forearm through the tube): SUPPORT_REST in his own
      // frame (forward, height above the ground, out to the support side)
      const o = own(pose, m);
      const lat = qrot(o.r, [0, 0, 1]);
      const side = Math.sign(dot(sub(w(m.support.upper).t, o.t), lat)) || 1;
      const at = add(add(o.t, scale(qrot(o.r, [1, 0, 0]), SUPPORT_REST[0])), scale(lat, side * SUPPORT_REST[2]));
      return { point: [at[0], SUPPORT_REST[1], at[2]], axis: qrot(o.r, [1, 0, 0]), ref: UP };
    }
    // the firing fist halfway up the up knee's thigh (on the back thigh, which the seat's twist turns away from him, it was
    // 96 mm out of reach)
    const leg = m.kneeler.front;
    const knee = w(leg.shin).t;
    const hip = w(leg.thigh).t;
    return { point: add(lerp3(hip, knee, 0.5), [0, 0.07, 0]), axis: norm(sub(knee, hip)), ref: UP };
  };
  /** The kneeling base: knelt, turned to the work, leaning to it (on top of the clip's own breath). */
  const kneelSeat = (pose: Pose, m: Man, lean: number, high = 0): void => {
    kneelBody(rig, pose, m.kneeler, KNEEL_HIP_FRAC + high / m.kneeler.hipRestY);
    rotateWorld(rig, pose, m.root, qaxis(UP, deg(SEAT_YAW_DEG[m.p])));
    if (SEAT_TWIST_DEG[m.p]) turn(pose, m, m.spine, 0, SEAT_TWIST_DEG[m.p]);
    if (lean) turn(pose, m, m.spine, lean, 0);
  };
  /** Up off the knee by `dy`: the hips rise, both feet stay planted, the back knee lifts. */
  const rise = (pose: Pose, m: Man, dy: number): void => {
    if (dy <= 0) return;
    shiftRoot(rig, pose, m.kneeler, dy);
    plantLeg(rig, pose, m.kneeler.front, m.kneeler.frontFoot, KNEEL_GROUND_CLEAR);
    plantLeg(rig, pose, m.kneeler.back, m.kneeler.backFoot, KNEEL_GROUND_CLEAR);
  };
  const ground = (pose: Pose, m: Man): number => {
    const lo = lowestY(rig, pose, m.body);
    if (lo < KNEEL_GROUND_CLEAR - 1e-4) shiftRoot(rig, pose, m.kneeler, KNEEL_GROUND_CLEAR - lo);
    return lo;
  };
  /** The carbine hangs on its sling in FRONT, exactly where the sculpt holds it across the chest (the weapon bone's rest
   *  pose in the spine's frame). Not across the back: the welded Meshy shell has no chest under its fused carbine -- cut
   *  free, the uniform is open there (a boundary loop of 115-119 edges, 0.33-0.36 x 0.42-0.44 m, on each man) and the
   *  gun's skirt faces cover it -- so the carbine stays over it, as a three-point sling holds a carbine on a man whose
   *  hands are busy. */
  const slingIt = (pose: Pose, m: Man): void => {
    pose.set(m.weapon, { ...rig.rest.get(m.weapon)! });
  };
  // ---- the carbine's swing clear of the legs (B1) ----------------------------
  const segDist = (q: V3, a: V3, b: V3): number => {
    const ab = sub(b, a);
    const u = Math.max(0, Math.min(1, dot(sub(q, a), ab) / Math.max(1e-12, dot(ab, ab))));
    return len(sub(q, add(a, scale(ab, u))));
  };
  interface Seg { a: Node; b: Node; r: number }
  interface Gun { pts: V3[]; pivot: V3; bind: Xf; legs: Seg[]; trunk: Seg[]; d0: number[][]; muzzle: V3 }
  const guns = new Map<Who, Gun>();
  for (const m of men.values()) {
    const all = verts.filter((v) => v.joint === m.weapon).map((v) => v.p);
    const pts = all.filter((_, i) => i % Math.max(1, Math.floor(all.length / 500)) === 0);
    const pivot = all.reduce((a, q) => (q[1] > a[1] ? q : a));
    const legs: { a: Node; b: Node; r: number }[] = [];
    for (const leg of [m.kneeler.front, m.kneeler.back]) {
      for (const [a, b] of [[leg.thigh, leg.shin], [leg.shin, leg.foot]] as const) {
        const A0 = rig.restWorld.get(a)!.t, B0 = rig.restWorld.get(b)!.t;
        const ds = verts.filter((v) => v.joint === a).map((v) => segDist(v.p, A0, B0)).sort((x, y) => x - y);
        legs.push({ a, b, r: ds[Math.floor(0.9 * (ds.length - 1))] });
      }
    }
    // the trunk: the spine (spine to neck) and both upper arms (shoulder to elbow), each a capsule of its own vertices' 90th
    // percentile radius; and how deep each carbine sample already sits in each at the sculpt (the open chest under the
    // welded gun: the sculpt holds it against the vest)
    const trunk: Seg[] = [];
    for (const [a, b] of [[m.spine, m.neck], [m.support.upper, m.support.fore], [m.fire.upper, m.fire.fore]] as const) {
      const A0 = rig.restWorld.get(a)!.t, B0 = rig.restWorld.get(b)!.t;
      const ds = verts.filter((v) => v.joint === a).map((v) => segDist(v.p, A0, B0)).sort((x, y) => x - y);
      trunk.push({ a, b, r: ds[Math.floor(0.9 * (ds.length - 1))] });
    }
    const d0 = trunk.map((sg) => pts.map((q) => sg.r - segDist(q, rig.restWorld.get(sg.a)!.t, rig.restWorld.get(sg.b)!.t)));
    const b0 = rig.restWorld.get(m.weapon)!.t;
    const muzzle = all.reduce((a, q) => (len(sub(q, b0)) > len(sub(a, b0)) ? q : a));
    guns.set(m.p, { pts, pivot, bind: rig.restWorld.get(m.weapon)!, legs, trunk, d0, muzzle });
  }
  const swingPrev = new Map<Who, [number, number, number]>();
  const swingStats = new Map<string, { worst: number; maxDeg: number; miss: number; step: number }>();
  /** The carbine slung (`slingIt`), then turned about its sling point clear of the legs; `held`: his two fists go with it,
   *  closed on it as the sculpt holds them (the bearer's huddle). Returns the clearance it found, metres. */
  /** `fixed`: this swing, no search (a held swing, idle's and pinned's); `toward`: the swing the clip's first key holds and
   *  the keys left to reach it (the loop closes on it, as the hand rolls do). */
  const swingCarbine = (pose: Pose, m: Man, tag: string, held = false, opts: { fixed?: readonly [number, number, number]; toward?: { at: readonly [number, number, number]; left: number }; costs?: (miss: Float32Array) => void } = {}): number => {
    slingIt(pose, m);
    const g = guns.get(m.p)!;
    const W0 = rig.worldOf(m.weapon, pose);
    const toNow = compose(W0, invert(g.bind));
    const pts = g.pts.map((q) => add(toNow.t, scale(qrot(toNow.r, q), toNow.s)));
    const pivot = add(toNow.t, scale(qrot(toNow.r, g.pivot), toNow.s));
    const w = rig.worlds(pose);
    const segs = g.legs.map((l) => ({ a: w(l.a).t, b: w(l.b).t, r: l.r }));
    // the swing's axes ride the SPINE (his forward, his right and his up at the sculpt, carried by the spine's turn since): a
    // swing held through a clip is then the same swing in his spine's frame at every key, however he ducks or folds (with the
    // axes off his root, a fixed swing still turned 6-12 deg a key in the spine's frame as he ducked)
    const sR = qmul(rig.worldOf(m.spine, pose).r, qconj(rig.restWorld.get(m.spine)!.r));
    const fwd = qrot(sR, [1, 0, 0]);
    const lat = qrot(sR, [0, 0, 1]);
    const upS = qrot(sR, UP);
    const rotAt = (a: number, b: number, c = 0): Q => qmul(qaxis(upS, deg(c)), qmul(qaxis(fwd, deg(a)), qaxis(lat, deg(b))));
    const tsegs = g.trunk.map((l) => ({ a: w(l.a).t, b: w(l.b).t, r: l.r }));
    // [leg clearance, the most any sample sits deeper in the trunk than it does at the sculpt]
    const butt = W0.t;
    const muz = add(toNow.t, scale(qrot(toNow.r, g.muzzle), toNow.s));
    // how far short of hanging muzzle-down by CARBINE_HANG_M a swing leaves it (a slung carbine; the held one is in his fists)
    const hangMiss = (q: Q): number => {
      if (held) return 0;
      const b = add(pivot, qrot(q, sub(butt, pivot)));
      const mz = add(pivot, qrot(q, sub(muz, pivot)));
      return Math.max(0, CARBINE_HANG_M - (b[1] - mz[1]));
    };
    const clear = (q: Q): [number, number] => {
      let worst = Infinity, deeper = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        const r = add(pivot, qrot(q, sub(pts[i], pivot)));
        for (const sg of segs) worst = Math.min(worst, segDist(r, sg.a, sg.b) - sg.r);
        for (let k = 0; k < tsegs.length; k++) {
          const d = tsegs[k].r - segDist(r, tsegs[k].a, tsegs[k].b);
          deeper = Math.max(deeper, d - Math.max(0, g.d0[k][i]));
        }
      }
      return [worst, deeper];
    };
    if (opts.costs) {
      // the miss of every swing on the track's grid at this key (a fifth of the samples: the track's cost, not the gate)
      const few = pts.filter((_, i) => i % 5 === 0);
      const fewD0 = g.d0.map((row) => row.filter((_, i) => i % 5 === 0));
      const out = new Float32Array(TRACK_GRID.length);
      TRACK_GRID.forEach(([a, b, c], gi) => {
        const q = rotAt(a, b, c);
        let worst = Infinity, deeper = -Infinity;
        for (let i = 0; i < few.length; i++) {
          const r = add(pivot, qrot(q, sub(few[i], pivot)));
          for (const sg of segs) worst = Math.min(worst, segDist(r, sg.a, sg.b) - sg.r);
          for (let k = 0; k < tsegs.length; k++) deeper = Math.max(deeper, tsegs[k].r - segDist(r, tsegs[k].a, tsegs[k].b) - Math.max(0, fewD0[k][i]));
        }
        out[gi] = Math.max(0, SWING_CLEAR_M - worst) + Math.max(0, deeper - SWING_TRUNK_SLACK_M) + hangMiss(q);
      });
      opts.costs(out);
    }
    const had = swingPrev.get(m.p);
    const prev = had ?? [0, 0, 0];
    // a running swing turns at most SWING_KEY_MAX_DEG a key in each axis (the carbine does not flip between keys)
    const tw = opts.toward;
    const near = (a: number, b: number, c: number): boolean =>
      (!had || (Math.abs(a - prev[0]) <= SWING_KEY_MAX_DEG && Math.abs(b - prev[1]) <= SWING_KEY_MAX_DEG && Math.abs(c - prev[2]) <= SWING_KEY_MAX_DEG)) &&
      (!tw || (Math.abs(a - tw.at[0]) <= tw.left * SWING_KEY_MAX_DEG && Math.abs(b - tw.at[1]) <= tw.left * SWING_KEY_MAX_DEG && Math.abs(c - tw.at[2]) <= tw.left * SWING_KEY_MAX_DEG));
    const cands: [number, number, number][] = [];
    for (let a = -SWING_MAX_DEG; a <= SWING_MAX_DEG; a += SWING_STEP_DEG) {
      for (let b = -SWING_MAX_DEG; b <= SWING_MAX_DEG; b += SWING_STEP_DEG) {
        if (!near(a, b, prev[2])) continue;
        cands.push([a, b, Math.abs(a) + Math.abs(b) + 0.5 * (Math.abs(a - prev[0]) + Math.abs(b - prev[1]))]);
      }
    }
    cands.sort((x, y) => x[2] - y[2]);
    let pick: [number, number] = [prev[0], prev[1]];
    let yaw = prev[2];
    let got = -Infinity;
    let bestMiss = Infinity;
    if (opts.fixed) {
      pick = [opts.fixed[0], opts.fixed[1]]; yaw = opts.fixed[2];
      const q0 = rotAt(pick[0], pick[1], yaw);
      const [c, deeper] = clear(q0);
      got = c; bestMiss = Math.max(0, SWING_CLEAR_M - c) + Math.max(0, deeper - SWING_TRUNK_SLACK_M) + hangMiss(q0);
    } else for (const [a, b] of cands) {
      if (!near(a, b, prev[2])) continue;
      const q0 = rotAt(a, b, prev[2]);
      const [c, deeper] = clear(q0);
      const miss = Math.max(0, SWING_CLEAR_M - c) + Math.max(0, deeper - SWING_TRUNK_SLACK_M) + hangMiss(q0);
      if (miss < bestMiss) { bestMiss = miss; got = c; pick = [a, b]; yaw = prev[2]; }
      if (miss === 0) break;
    }
    if (bestMiss > 0 && !opts.fixed) {
      // where no swing in the two pendulum axes clears, the carbine also turns about the vertical through its sling point
      // (round it, to his side), coarser
      for (let cz = -SWING_MAX_DEG; cz <= SWING_MAX_DEG && bestMiss > 0; cz += SWING_STEP_DEG) {
        if (cz === prev[2]) continue;
        for (let a = -SWING_MAX_DEG; a <= SWING_MAX_DEG; a += 2 * SWING_STEP_DEG) {
          for (let b = -SWING_MAX_DEG; b <= SWING_MAX_DEG; b += 2 * SWING_STEP_DEG) {
            if (!near(a, b, cz)) continue;
            const q0 = rotAt(a, b, cz);
            const [c, deeper] = clear(q0);
            const miss = Math.max(0, SWING_CLEAR_M - c) + Math.max(0, deeper - SWING_TRUNK_SLACK_M) + hangMiss(q0);
            if (miss < bestMiss - 1e-9) { bestMiss = miss; got = c; pick = [a, b]; yaw = cz; }
          }
        }
      }
    }
    swingPrev.set(m.p, [pick[0], pick[1], yaw]);
    const q = rotAt(pick[0], pick[1], yaw);
    const Wn: Xf = { t: add(pivot, qrot(q, sub(W0.t, pivot))), r: qnorm(qmul(q, W0.r)), s: W0.s };
    pose.set(m.weapon, rig.localFor(m.weapon, Wn, pose));
    if (held) {
      const delta = compose(Wn, invert(g.bind));
      for (const h of [m.support, m.fire]) placeHand(rig, pose, h.st, delta, h.st.restPole ?? [-0.2, -1, 0]);
    }
    const st = swingStats.get(`${tag} ${m.p}`) ?? { worst: Infinity, maxDeg: 0, miss: 0, step: 0 };
    swingStats.set(`${tag} ${m.p}`, {
      worst: Math.min(st.worst, got), maxDeg: Math.max(st.maxDeg, Math.hypot(pick[0], pick[1])), miss: Math.max(st.miss, bestMiss),
      step: had ? Math.max(st.step, Math.max(Math.abs(pick[0] - prev[0]), Math.abs(pick[1] - prev[1]), Math.abs(yaw - prev[2]))) : st.step,
    });
    return got;
  };
  const chestRound = (pose: Pose, m: Man): Xf => {
    const o = own(pose, m);
    // forward and to his right of his seat, at a height above the GROUND (his root has dropped with the kneel)
    const c = add(o.t, qrot(o.r, [CHEST_ROUND[0], 0, CHEST_ROUND[2]]));
    c[1] = CHEST_ROUND[1];
    // tail down, the nose leaning back toward his chest
    const r = qmul(o.r, qaxis([0, 0, 1], deg(CHEST_ROUND_TILT_DEG)));
    const tail = sub(c, qrot(r, [0, 0.5 * roundLen, 0]));
    return { t: tail, r, s: 1 };
  };
  const bagOnGround = (pose: Pose): Xf => {
    const o = own(pose, men.get(B)!);
    const at = add(o.t, qrot(o.r, BAG_GROUND));
    // standing on its bottom, its back face toward the bearer: the bag's own -X away from him
    const r = qmul(o.r, qaxis(UP, deg(90)));
    // 1 mm off the ground, as every planted foot is (`ground.ts`): exactly on it reads a hair under through the skin
    return { t: [at[0], 0.5 * mx.bag.size[0] + 0.001, at[2]], r, s: 1 };
  };
  const bagTopRound = (bag: Xf): Xf => ({ t: add(bag.t, qrot(bag.r, [-0.5 * mx.bag.size[2], 0.5 * mx.bag.size[0] - 0.06, 0])), r: qnorm(qmul(bag.r, qaxis([0, 0, 1], deg(8)))), s: 1 });

  const stats = { stretch: 0, where: '' };
  const byTag = new Map<string, number>();
  const byAt = new Map<string, number>();
  let clock = 0;
  const note = (who: string, r: { stretch: number }): void => {
    if (r.stretch > stats.stretch) { stats.stretch = r.stretch; stats.where = `${who} at ${clock.toFixed(2)} s`; }
    if (r.stretch > (byTag.get(who) ?? -1)) { byTag.set(who, r.stretch); byAt.set(who, clock); }
  };

  // ---- a clip's carbine swing, key by key (round 3's R3-B1: searched afresh at each key, the carbines snapped up to 31 deg) ----
  // `hold` (idle, pinned: the bodies barely move): the first key's swing, solved, then held through the clip. `loop` (fire):
  // the first key's solved, every key after seeded from the one before (`SWING_KEY_MAX_DEG`), and the last keys walk back to
  // the first's, so the step into the last key (a copy of the first) is a step like any other.
  const swingFirst = new Map<string, readonly [number, number, number]>();
  // `loop`: pass 1 of `fire` reads, at each key, the miss of every swing on a grid (`TRACK_GRID`, SWING_KEY_MAX_DEG apart);
  // between the passes the least-miss path through it that moves one grid step an axis a key at most and closes on itself
  // (`bestTrack`) is the clip's track, so the carbine turns early toward a swing a later key needs instead of snapping to it;
  // pass 2 plays it
  const swingTrack = new Map<string, Float32Array[]>();
  const swingSmooth = new Map<string, [number, number, number][]>();
  /** The least-miss path through the grid, one swing a key, each a neighbour of the last (one grid step an axis at most),
   *  closing on itself (the last key's swing a neighbour of the first's): dynamic programming from each of the best first
   *  keys. Its cost is the summed miss, plus a little for the size of the swing (the sculpt where nothing is gained). */
  const bestTrack = (costs: readonly Float32Array[]): [number, number, number][] => {
    const n = costs.length;
    const S = TRACK_GRID.length;
    const size = TRACK_GRID.map(([a, b, c]) => 0.00002 * (Math.abs(a) + Math.abs(b) + Math.abs(c)));
    const cost = (k: number, i: number): number => costs[k][i] * costs[k][i] * 1e4 + costs[k][i] + size[i];
    const starts = [...Array(S).keys()].sort((x, y) => cost(0, x) - cost(0, y)).slice(0, 12);
    let best: { total: number; path: number[] } = { total: Infinity, path: [] };
    for (const s0 of starts) {
      let acc = new Float64Array(S).fill(Infinity);
      acc[s0] = cost(0, s0);
      const back: Int32Array[] = [];
      for (let k = 1; k < n; k++) {
        const next = new Float64Array(S).fill(Infinity);
        const from = new Int32Array(S).fill(-1);
        for (let i = 0; i < S; i++) {
          if (acc[i] === Infinity) continue;
          for (const j of TRACK_NEAR[i]) {
            const v = acc[i] + cost(k, j);
            if (v < next[j]) { next[j] = v; from[j] = i; }
          }
        }
        back.push(from);
        acc = next;
      }
      for (const j of TRACK_NEAR[s0]) {
        if (acc[j] >= best.total) continue;
        const path = [j];
        for (let k = n - 2; k >= 0; k--) path.push(back[k][path[path.length - 1]]);
        best = { total: acc[j], path: path.reverse() };
      }
    }
    return best.path.map((i) => [...TRACK_GRID[i]] as [number, number, number]);
  };
  const swingKey = (pose: Pose, m: Man, tag: string, fi: number, n: number, mode: 'hold' | 'loop', held = false): void => {
    const k = `${tag} ${m.p}`;
    if (mode === 'loop') {
      if (pass === 1) {
        swingPrev.delete(m.p);
        const tr = swingTrack.get(k) ?? [];
        swingCarbine(pose, m, tag, held, { costs: (c) => { tr[fi] = c; } });
        swingTrack.set(k, tr);
        return;
      }
      if (!swingSmooth.has(k)) swingSmooth.set(k, bestTrack(swingTrack.get(k)!.slice(0, n)));
      swingCarbine(pose, m, tag, held, { fixed: swingSmooth.get(k)![fi % n] });
      return;
    }
    if (fi === 0) {
      swingCarbine(pose, m, tag, held);
      swingFirst.set(k, swingPrev.get(m.p)!);
      return;
    }
    swingCarbine(pose, m, tag, held, { fixed: swingFirst.get(k)! });
  };

  // ---- the gunner at the gun (idle, fire, pinned) ---------------------------
  const gunnerAtGun = (pose: Pose, fresh: boolean, tag: string, fi: number, n: number): void => {
    const m = men.get(G)!;
    note(`${tag} ${G} support`, grip(pose, m.support, collar, fresh));
    note(`${tag} ${G} fire`, grip(pose, m.fire, crank, fresh));
    // the swing reads his arms where the hands put them (swung first, it read the arms of the clip it was built on)
    swingKey(pose, m, tag, fi, n, tag === 'fire' ? 'loop' : 'hold');
  };

  // ---- idle ----------------------------------------------------------------
  const idle = anim('idle');
  const idleTracks = tracksOf(idle);
  const [i0, i1] = clipRange(idleTracks);
  const nIdle = Math.max(2, Math.round((i1 - i0) * MORTAR_FPS));
  const idleTimes = Array.from({ length: nIdle + 1 }, (_, i) => (i / nIdle) * (i1 - i0));
  const idleBase = (t: number): Pose => {
    const pose = rig.sample(idleTracks, i0 + t);
    for (const m of men.values()) kneelSeat(pose, m, SEAT_LEAN_DEG[m.p], SEAT_HIGH_M[m.p]);
    return pose;
  };
  setHoldDt(null);
  swingPrev.clear();
  const idlePoses = idleTimes.map((t, fi) => {
    clock = t;
    setHoldDt(fi === 0 ? null : 1 / MORTAR_FPS);
    const pose = idleBase(t);
    gunnerAtGun(pose, fi === 0, 'idle', fi, nIdle);
    for (const p of [A, B] as const) {
      const m = men.get(p)!;
      const rm = chestRound(pose, m);
      place(pose, `${p}_round`, rm);
      note(`idle ${p} support`, grip(pose, m.support, roundStation(rm, p === A ? ROUND_STATION.bodyHigh : ROUND_STATION.bodyLow), fi === 0));
      note(`idle ${p} fire`, grip(pose, m.fire, roundStation(rm, ROUND_STATION.boom), fi === 0));
      swingKey(pose, m, 'idle', fi, nIdle, 'hold');
    }
    atRest(pose, 'set');
    hide(pose, 'carry');
    hide(pose, 'plate');
    place(pose, 'bag', bagOnGround(pose));
    for (const m of men.values()) ground(pose, m);
    return pose;
  });
  setHoldDt(null);
  // a looping clip plays its last key then its first: they are the same pose (mesh_arm_pops' seam bar is 20 deg)
  idlePoses[idlePoses.length - 1] = new Map(idlePoses[0]);
  const idleStretch = stats.stretch;
  lines.push(`mortar idle: ${idleTimes.length} keys over ${(i1 - i0).toFixed(2)} s; worst wrist stretch ${(idleStretch * 1000).toFixed(1)} mm (${stats.where})`);

  // ---- fire ------------------------------------------------------------------
  stats.stretch = 0;
  const nFire = Math.round(FIRE_S * MORTAR_FPS);
  const fireTimes = Array.from({ length: nFire + 1 }, (_, i) => (i * FIRE_S) / nFire);
  const fireStart = new Map<Hand, { theta: number; sign: 1 | -1 }>();
  // A hand that holds nothing (the loader's between the drop and the next round, the bearer's between the hand-off and the
  // bag) is not solved key by key: its arm turns from the pose it let go in to the pose it takes hold in, bone by bone
  // (slerped), over the window, stopping only at a `via` key solved once (the loader's firing fist on his thigh, below).
  // Solved onto stations at every key between (knees, thighs), the roll search swung a forearm 5,083 deg/s and stretched
  // a wrist 96 mm. Pass 1 solves the clip to read the window ends; pass 2 writes it. The loader's SUPPORT arm has no stop:
  // it stays up from the hang to the hand-off (routed down to his knee it put 52 samples of the tube in his forearm).
  type ArmSnap = { readonly u: Xf; readonly f: Xf; readonly h: Xf; readonly theta: number; readonly sign: 1 | -1; readonly mem: readonly number[] | undefined };
  const idxAtOrBefore = (x: number): number => fireTimes.reduce((b, t, i) => (t <= x + 1e-9 ? i : b), 0);
  const idxAtOrAfter = (x: number): number => fireTimes.findIndex((t) => t >= x - 1e-9);
  // `toStart`: the window ends on the clip's FIRST key (the loop's close): the assistant gunner's arms come back to the round
  // at his chest by the slerp, from where he takes hold again, so the clip's last key is its first with no fist turned over
  // `via`: the window's end is a stop on the way, not a new hold. The loader's firing arm comes down to his thigh and goes
  // back up to the boom; slerped straight from the hang to the boom it swung his forearm through the tube (20 samples
  // inside at 0.57-0.63 s), so it is slerped hang -> thigh -> (held) -> boom, through two solved stops (the second at `reach`: by `swap`
  // his thigh is 96 mm out of the fist's reach).
  const freeWindows: { hand: () => Hand; from: number; to: number; toStart?: boolean; via?: boolean }[] = [
    { hand: () => men.get(A)!.support, from: idxAtOrBefore(T.drop), to: idxAtOrAfter(T.pull), via: true },
    { hand: () => men.get(A)!.support, from: idxAtOrAfter(T.pull), to: idxAtOrAfter(T.freeA), via: true },
    { hand: () => men.get(A)!.support, from: idxAtOrAfter(T.freeA), to: idxAtOrBefore(T.reach), via: true },
    { hand: () => men.get(A)!.support, from: idxAtOrBefore(T.reach), to: idxAtOrAfter(T.meet) },
    { hand: () => men.get(A)!.fire, from: idxAtOrBefore(T.drop), to: idxAtOrAfter(T.pull), via: true },
    { hand: () => men.get(A)!.fire, from: idxAtOrAfter(T.pull), to: idxAtOrAfter(T.freeA), via: true },
    { hand: () => men.get(A)!.fire, from: idxAtOrAfter(T.freeA), to: idxAtOrBefore(T.reach), via: true },
    { hand: () => men.get(A)!.fire, from: idxAtOrBefore(T.reach), to: idxAtOrAfter(T.regrip) },

    { hand: () => men.get(B)!.support, from: idxAtOrBefore(T.swap), to: idxAtOrAfter(T.bag) },
    { hand: () => men.get(B)!.fire, from: idxAtOrBefore(T.swap), to: idxAtOrAfter(T.bag) },
  ];
  const snaps = new Map<string, ArmSnap>();
  const snapKey = (h: Hand, fi: number): string => `${h.st.hand.getName()}@${fi}`;
  let pass = 1;
  const firmGrip = (pose: Pose, h: Hand, st: Station, fi: number, fresh: boolean, toward?: { theta: number; sign: 1 | -1 }): { cost: number; stretch: number } => {
    const w = freeWindows.find((x) => x.hand() === h && fi >= x.from && fi <= x.to && !(x.toStart && fi === x.from));
    if (pass === 2 && w && fi > w.from && fi <= w.to && w.toStart) {
      const a = snaps.get(snapKey(h, w.from))!, b = snaps.get(snapKey(h, 0))!;
      const u = smoothstep((fireTimes[fi] - fireTimes[w.from]) / (fireTimes[w.to] - fireTimes[w.from]));
      pose.set(h.upper, lerpXf(a.u, b.u, u));
      pose.set(h.fore, lerpXf(a.f, b.f, u));
      pose.set(h.st.hand, lerpXf(a.h, b.h, u));
      return { cost: 0, stretch: wristStretch(pose, h) };
    }
    if (pass === 2 && w && fi > w.from && fi < w.to) {
      const a = snaps.get(snapKey(h, w.from))!, b = snaps.get(snapKey(h, w.to))!;
      const u = smoothstep((fireTimes[fi] - fireTimes[w.from]) / (fireTimes[w.to] - fireTimes[w.from]));
      pose.set(h.upper, lerpXf(a.u, b.u, u));
      pose.set(h.fore, lerpXf(a.f, b.f, u));
      pose.set(h.st.hand, lerpXf(a.h, b.h, u));
      return { cost: 0, stretch: wristStretch(pose, h) };
    }
    if (pass === 2 && w && !w.toStart && fi === w.to) {
      // the end of the window IS its snapshot: re-solved here, the arm landed on another answer and popped
      const b = snaps.get(snapKey(h, w.to))!;
      h.theta = b.theta; h.sign = b.sign;
      setHandMemoryOf(h.st, b.mem);
      pose.set(h.upper, b.u); pose.set(h.fore, b.f); pose.set(h.st.hand, b.h);
      return { cost: 0, stretch: wristStretch(pose, h) };
    }
    // where it takes hold again, it takes the roll its first key held (the clip's end walks back to that key): solved from
    // there, not searched whole, so the loop closes without the fist turning over
    if (pass === 1 && w && !w.toStart && !w.via && fi === w.to && fireStart.has(h)) {
      const s0 = fireStart.get(h)!;
      h.theta = s0.theta; h.sign = s0.sign; h.searched = true;
    }
    const r = grip(pose, h, st, fresh, toward);
    const atEnd = freeWindows.some((x) => x.hand() === h && (fi === x.from || (fi === x.to && !x.toStart)));
    if (pass === 1 && (fi === 0 || atEnd)) {
      snaps.set(snapKey(h, fi), { u: pose.get(h.upper)!, f: pose.get(h.fore)!, h: pose.get(h.st.hand)!, theta: h.theta, sign: h.sign, mem: handMemoryOf(h.st) });
    }
    return r;
  };
  const fireFrame = (t: number, fi: number): Pose => {
    clock = t;
    setHoldDt(fi === 0 ? null : FIRE_S / nFire);
    const pose = rig.sample(idleTracks, i0);
    for (const m of men.values()) kneelSeat(pose, m, SEAT_LEAN_DEG[m.p], SEAT_HIGH_M[m.p]);
    // the loader up off his knee for the hang, and back down into the duck
    rise(pose, men.get(A)!, HANG_RISE_M * (t <= T.hang ? smoothstep(t / HANG_RISE_S) : 1 - smoothstep((t - T.drop - 0.04) / (T.freeA - T.drop - 0.04))));
    const mA = men.get(A)!;
    const mB = men.get(B)!;
    // a round held at the chest goes with the chest: read before the duck, carried by the spine's turn (the review's B2:
    // placed off the root at a fixed height, the bearer's 12 deg duck put his chest through it, 553 samples)
    const chest0 = { A: chestRound(pose, mA), B: chestRound(pose, mB) };
    const spine0 = { A: rig.worldOf(mA.spine, pose), B: rig.worldOf(mB.spine, pose) };
    for (const m of men.values()) {
      const k = lerpKeys(FIRE_KEYS[m.p], t);
      turn(pose, m, m.spine, k.spine[0], k.spine[1]);
      turn(pose, m, m.head, k.head[0], k.head[1]);
    }
    const withSpine = (m: Man, x0: Xf, s0: Xf): Xf => compose(compose(rig.worldOf(m.spine, pose), invert(s0)), x0);
    gunnerAtGun(pose, fi === 0, 'fire', fi, nFire);

    // the assistant gunner's round: chest -> hang -> into the tube; hidden; the next one from the bearer; to the chest
    const chestA = withSpine(mA, chest0.A, spine0.A);
    // the hang: the round's +Y (its nose) up the tube's axis, its tail HANG_TAIL_M over the muzzle
    const hangR = qfromToSafe(UP, tubeAxis);
    const hangXf: Xf = { t: add(muzzle, scale(tubeAxis, HANG_TAIL_M)), r: hangR, s: 1 };
    const inside: Xf = { t: sub(muzzle, scale(tubeAxis, roundLen + 0.02)), r: hangR, s: 1 };
    const chestB = withSpine(mB, chest0.B, spine0.B);
    const oA = own(pose, mA);
    const oB = own(pose, mB);
    const meet: Xf = { t: [(oA.t[0] + oB.t[0]) / 2, HANDOFF_Y - 0.5 * roundLen, (oA.t[2] + oB.t[2]) / 2], r: chestB.r, s: 1 };
    const bag = bagOnGround(pose);
    const fromBag = bagTopRound(bag);
    let roundA: Xf | null;
    let roundB: Xf | null;
    if (t <= T.hang) roundA = lerpXf(chestA, hangXf, smoothstep(t / T.hang));
    else if (t <= T.drop) roundA = lerpXf(hangXf, inside, (t - T.hang) / (T.drop - T.hang));
    else if (t < T.swap) roundA = null;
    else {
      // round his body, not through it: swung about his spine (the angle and the distance from it each eased from the
      // hand-off's to his chest round's, the height lerped), the short way round, which is past his front as he turns back
      // from the bearer to the tube (the chord between the two ran through his spine, 1,766 samples)
      const u = smoothstep((t - T.swap) / (FIRE_S - T.swap));
      const r0 = lerpXf(meet, chestA, u);
      const sp = rig.worldOf(mA.spine, pose).t;
      const polar = (q: V3): [number, number] => [Math.atan2(q[2] - sp[2], q[0] - sp[0]), Math.hypot(q[0] - sp[0], q[2] - sp[2])];
      const [a0, d0] = polar(meet.t);
      const [a1, d1] = polar(chestA.t);
      const da = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0));
      const ang = a0 + da * u;
      const dist = Math.max(HOME_CLEAR_M, d0 + (d1 - d0) * u);
      roundA = { ...r0, t: [sp[0] + dist * Math.cos(ang), r0.t[1], sp[2] + dist * Math.sin(ang)] };
    }
    if (t <= T.reach) roundB = chestB;
    else if (t <= T.meet) roundB = lerpXf(chestB, meet, smoothstep((t - T.reach) / (T.meet - T.reach)));
    else if (t < T.swap) roundB = meet;
    else if (t < T.bag) roundB = null;
    else roundB = lerpXf(fromBag, chestB, smoothstep((t - T.bag) / (FIRE_S - T.bag)));
    if (roundA && t > T.drop) {
      place(pose, `${A}_round`, roundA);
    } else if (roundA) {
      place(pose, `${A}_round`, roundA, t >= T.gone ? 0 : 1);
    } else if (fi === idxAtOrAfter(T.drop + 1e-6)) {
      // the first key after the drop: the round deep in the bore and shrunk to nothing about its tail (the bone's head), so
      // the sampler's lerp from the hang carries it straight DOWN the bore while it shrinks. Hidden at its rest place, the
      // lerp slid it off the axis and through the tube's wall (B7: 59 mm off the axis, 84 mm under the mouth at 0.11 s)
      place(pose, `${A}_round`, inside, 0);
    } else if (t < T.swap) {
      // ...then hidden where it reappears, so the next lerp is of a round of size 0
      place(pose, `${A}_round`, meet, 0);
    } else hide(pose, `${A}_round`);
    if (roundB) place(pose, `${B}_round`, roundB);
    // hidden in place (size 0 where it was handed over, then where it comes out of the bag), so the sampler's lerp between
    // a drawn key and a hidden one shrinks or grows it where it is instead of flying it to its rest place
    else place(pose, `${B}_round`, t < (T.swap + T.bag) / 2 ? meet : fromBag, 0);
    // the assistant gunner's hands
    const freeA = { support: freeStation(pose, mA, 'support'), fire: freeStation(pose, mA, 'fire') };
    const onA = (frac: number): Station | null => (roundA ? roundStation(roundA, frac) : null);
    const blend = (a: Station, b: Station, u: number): Station => ({ point: lerp3(a.point, b.point, u), axis: norm(lerp3(a.axis, b.axis, u)), ref: norm(lerp3(a.ref, b.ref, u)) });
    let sA: Station;
    let fA: Station;
    if (t <= T.drop) {
      sA = onA(ROUND_STATION.bodyHigh)!;
      fA = onA(ROUND_STATION.boom)!;
    } else if (t <= T.freeA) {
      const lastS = roundStation(hangXf, ROUND_STATION.bodyHigh);
      const lastF = roundStation(hangXf, ROUND_STATION.boom);
      // the support fist first draws back toward him off the muzzle (PULL_BACK_M, level), then goes down to his side: slerped
      // straight from the hang to his side, its forearm swept through the tube (127 samples at 0.20 s)
      const oNow = own(pose, mA);
      const back = norm([oNow.t[0] - lastS.point[0], 0, oNow.t[2] - lastS.point[2]]);
      const pull: Station = { ...lastS, point: add(lastS.point, scale(back, PULL_BACK_M)) };
      sA = t <= T.pull ? blend(lastS, pull, smoothstep((t - T.drop) / (T.pull - T.drop))) : blend(pull, freeA.support, smoothstep((t - T.pull) / (T.freeA - T.pull)));
      // ...and so does his firing fist (straight from the boom to his thigh it went through the tube: 179 samples at 0.167 s)
      const pullF: Station = { ...lastF, point: add(lastF.point, scale(back, PULL_BACK_M)) };
      fA = t <= T.pull ? blend(lastF, pullF, smoothstep((t - T.drop) / (T.pull - T.drop))) : blend(pullF, freeA.fire, smoothstep((t - T.pull) / (T.freeA - T.pull)));
    } else if (t < T.reach) {
      sA = freeA.support;
      fA = freeA.fire;
    } else if (t < T.swap) {
      const target = roundStation(meet, ROUND_STATION.bodyHigh + 0.12);
      sA = blend(freeA.support, target, smoothstep((t - T.reach) / (T.meet - T.reach)));
      fA = freeA.fire;
    } else {
      sA = onA(ROUND_STATION.bodyHigh + 0.12 * (1 - smoothstep((t - T.swap) / (T.regrip - T.swap))))!;
      fA = t < T.regrip ? blend(freeA.fire, onA(ROUND_STATION.boom)!, smoothstep((t - T.swap) / (T.regrip - T.swap))) : onA(ROUND_STATION.boom)!;
    }
    // from the regrip both fists are SOLVED on the round as it goes from the hand-off to his chest, each walking its roll
    // back to the one its first key holds (15 deg a key), so the loop closes with the fists on it (the review's B4: slerped
    // home with the round riding his support fist, the firing fist flicked 285 mm off the boom and back, and the round went
    // through his chest, 1,008 samples)
    const endA = t >= T.regrip + 0.03 ? fireStart : null;
    note(`fire ${A} support`, firmGrip(pose, mA.support, sA, fi, fi === 0, endA?.get(mA.support)));
    note(`fire ${A} fire`, firmGrip(pose, mA.fire, fA, fi, fi === 0, endA?.get(mA.fire)));
    // the bearer's hands
    let sB: Station;
    let fB: Station;
    if (roundB && t < T.swap) {
      sB = roundStation(roundB, ROUND_STATION.bodyLow);
      fB = roundStation(roundB, ROUND_STATION.boom);
    } else if (!roundB) {
      const u = smoothstep((t - T.swap) / (T.bag - T.swap));
      sB = blend(roundStation(meet, ROUND_STATION.bodyLow), roundStation(fromBag, ROUND_STATION.bodyLow), u);
      fB = blend(roundStation(meet, ROUND_STATION.boom), roundStation(fromBag, ROUND_STATION.boom), u);
    } else {
      sB = roundStation(roundB, ROUND_STATION.bodyLow);
      fB = roundStation(roundB, ROUND_STATION.boom);
    }
    const endB = t >= T.bag + 0.05 ? fireStart : null;
    note(`fire ${B} support`, firmGrip(pose, mB.support, sB, fi, fi === 0, endB?.get(mB.support)));
    note(`fire ${B} fire`, firmGrip(pose, mB.fire, fB, fi, fi === 0, endB?.get(mB.fire)));
    swingKey(pose, mA, 'fire', fi, nFire, 'loop');
    swingKey(pose, mB, 'fire', fi, nFire, 'loop');
    if (fi === 0) for (const h of [mA.support, mA.fire, mB.support, mB.fire]) fireStart.set(h, { theta: h.theta, sign: h.sign });
    atRest(pose, 'set');
    hide(pose, 'carry');
    hide(pose, 'plate');
    place(pose, 'bag', bag);
    for (const m of men.values()) ground(pose, m);
    return pose;
  };
  swingPrev.clear();
  fireTimes.forEach((t, fi) => fireFrame(t, fi));
  setHoldDt(null);
  pass = 2;
  stats.stretch = 0; stats.where = '';
  for (const k of [...byTag.keys()]) if (k.startsWith('fire ')) { byTag.delete(k); byAt.delete(k); }
  for (const m of men.values()) for (const h of [m.fire, m.support]) h.searched = false;
  swingPrev.clear();
  const firePoses = fireTimes.map((t, fi) => fireFrame(t, fi));
  setHoldDt(null);
  // `fire` loops onto itself and onto `idle`: its last key IS its first (the round at each loader's chest again)
  firePoses[firePoses.length - 1] = new Map(firePoses[0]);
  lines.push(`mortar fire: ${FIRE_S} s, ${fireTimes.length} keys; worst wrist stretch ${(stats.stretch * 1000).toFixed(1)} mm (${stats.where})`);
  const fireStretch = stats.stretch;

  // ---- move / moveFire -------------------------------------------------------
  stats.stretch = 0;
  const move = anim('move');
  const moveTracks = tracksOf(move);
  const [m0, m1] = clipRange(moveTracks);
  const moveTimes = Array.from(new Set([...moveTracks.values()].flatMap((tr) => Array.from(tr.times)))).sort((a, b) => a - b);
  const carryPts = (() => {
    const all = verts.filter((v) => v.joint === bone('carry')).map((v) => v.p);
    return all.filter((_, i) => i % Math.max(1, Math.floor(all.length / 400)) === 0);
  })();
  let carryLift = 0;
  // the gunner's upper arms, and his neck and helmet, as capsules of their vertices' FULL radius (99th percentile: the
  // deltoid the tube rests on; at the 90th the tube still sat 181 samples into his carrying arm)
  const shoulderCaps = (() => {
    const g = men.get(G)!;
    return [[g.support.upper, g.support.fore], [g.fire.upper, g.fire.fore], [g.neck, g.head]].map(([a, b]) => {
      const A0 = rig.restWorld.get(a)!.t, B0 = rig.restWorld.get(b)!.t;
      const ds = verts.filter((v) => v.joint === a).map((v) => segDist(v.p, A0, B0)).sort((x, y) => x - y);
      return { a, b, r: ds[Math.floor(0.99 * (ds.length - 1))] };
    });
  })();
  const movePoses = moveTimes.map((t, fi) => {
    clock = t;
    setHoldDt(fi === 0 ? null : (m1 - m0) / Math.max(1, moveTimes.length - 1));
    const pose = rig.sample(moveTracks, t);
    for (const m of men.values()) turn(pose, m, m.spine, LOAD_LEAN_DEG[m.p], 0);
    const g = men.get(G)!;
    slingIt(pose, g);
    atRest(pose, 'carry');
    {
      // turned back up to CARRY_WORLD_PITCH_DEG about where it rests on the shoulder (B5)
      const b = bone('carry');
      const cw0 = rig.worldOf(b, pose);
      const m0 = compose(compose(cw0, invert(rig.restWorld.get(b)!)), restXf(mx.rest.carry));
      const ax = qrot(m0.r, [1, 0, 0]);
      const h = norm([ax[0], 0, ax[2]]);
      const want = add(scale(h, Math.cos(deg(CARRY_WORLD_PITCH_DEG))), scale(UP, Math.sin(deg(CARRY_WORLD_PITCH_DEG))));
      const q = qfromToSafe(ax, want);
      const pivot = add(m0.t, qrot(m0.r, [CARRY_REST_X, 0, 0]));
      // ...and out from his head, square to the tube, level
      const head = rig.worldOf(g.head, pose).t;
      const off = sub(pivot, head);
      const outv = norm(sub([off[0], 0, off[2]], scale(norm([want[0], 0, want[2]]), dot([off[0], 0, off[2]], norm([want[0], 0, want[2]])))));
      const shift = scale(outv, CARRY_OUT_M);
      const placed: Xf = { t: add(add(pivot, qrot(q, sub(cw0.t, pivot))), shift), r: qnorm(qmul(q, cw0.r)), s: cw0.s };
      // ...and ON the shoulder, not in it: lifted until no sample of it is inside either upper arm (each a capsule of its
      // own vertices, as the carbine's trunk), plus CARRY_ON_M (the round-2 review's R2-B2: 177 samples in the carrying arm)
      const toNow = compose(placed, invert(rig.restWorld.get(b)!));
      const w = rig.worlds(pose);
      let sink = 0;
      for (const q0 of carryPts) {
        const pt = add(toNow.t, scale(qrot(toNow.r, q0), toNow.s));
        for (const sg of shoulderCaps) sink = Math.max(sink, sg.r - segDist(pt, w(sg.a).t, w(sg.b).t));
      }
      if (sink > 0) placed.t[1] += sink + CARRY_ON_M;
      carryLift = Math.max(carryLift, sink > 0 ? sink + CARRY_ON_M : 0);
      pose.set(b, { ...rig.localFor(b, placed, pose), s: 1 });
    }
    const cw = rig.worldOf(bone('carry'), pose);
    const model = compose(compose(cw, invert(rig.restWorld.get(bone('carry'))!)), restXf(mx.rest.carry));
    note(`move ${G} support`, grip(pose, g.support, carryStation(model, CARRY_TUBE_X, 0, TUBE_THICKER_M), fi === 0));
    note(`move ${G} fire`, grip(pose, g.fire, carryStation(model, CARRY_LEG_X, -0.07), fi === 0));
    hide(pose, 'set');
    atRest(pose, 'plate');
    atRest(pose, 'bag');
    hide(pose, `${A}_round`);
    hide(pose, `${B}_round`);
    return pose;
  });
  setHoldDt(null);
  movePoses[movePoses.length - 1] = new Map(movePoses[0]);
  lines.push(`mortar move: the carried tube lifted at most ${(carryLift * 1000).toFixed(0)} mm onto the shoulder`);
  lines.push(`mortar move: ${moveTimes.length} keys; the gunner's worst wrist stretch ${(stats.stretch * 1000).toFixed(1)} mm (${stats.where})`);
  const moveStretch = stats.stretch;

  // ---- pinned -----------------------------------------------------------------
  stats.stretch = 0;
  swingPrev.clear();
  const pinnedPoses = idleTimes.map((t, fi) => {
    clock = t;
    setHoldDt(fi === 0 ? null : 1 / MORTAR_FPS);
    const pose = rig.sample(idleTracks, i0 + t);
    for (const m of men.values()) {
      kneelSeat(pose, m, 0);
      turn(pose, m, m.spine, PINNED_FOLD[m.p].spine, 0);
      turn(pose, m, m.neck, PINNED_FOLD[m.p].neck, 0);
    }
    gunnerAtGun(pose, fi === 0, 'pinned', fi, nIdle);
    const mA = men.get(A)!;
    // the bearer folded over his carbine, held in both fists as the sculpt holds it, swung clear of his folded legs
    swingKey(pose, men.get(B)!, 'pinned', fi, nIdle, 'hold', true);
    // the round to his chest, under the fold: turned down with his spine, about its base
    const rm0 = chestRound(pose, mA);
    const pivot = rig.worldOf(mA.spine, pose).t;
    const fold = qaxis(scale(lateral(pose, mA), -1), deg(PINNED_FOLD[A].spine));
    const rm: Xf = { t: add(pivot, qrot(fold, sub(rm0.t, pivot))), r: qnorm(qmul(fold, rm0.r)), s: 1 };
    place(pose, `${A}_round`, rm);
    note(`pinned ${A} support`, grip(pose, mA.support, roundStation(rm, ROUND_STATION.bodyHigh), fi === 0));
    note(`pinned ${A} fire`, grip(pose, mA.fire, roundStation(rm, ROUND_STATION.boom), fi === 0));
    swingKey(pose, mA, 'pinned', fi, nIdle, 'hold');
    // the bearer keeps his carbine (the huddle's), its muzzle at the ground with the fold; his round in the bag
    hide(pose, `${B}_round`);
    atRest(pose, 'set');
    hide(pose, 'carry');
    hide(pose, 'plate');
    place(pose, 'bag', bagOnGround(pose));
    for (const m of men.values()) ground(pose, m);
    return pose;
  });
  setHoldDt(null);
  pinnedPoses[pinnedPoses.length - 1] = new Map(pinnedPoses[0]);
  lines.push(`mortar pinned: ${idleTimes.length} keys; worst wrist stretch ${(stats.stretch * 1000).toFixed(1)} mm (${stats.where})`);
  const pinnedStretch = stats.stretch;

  lines.push(`mortar carbines swung clear of the legs (least clearance, largest swing): ${[...swingStats].map(([k, v]) => `${k} ${(v.worst * 1000).toFixed(0)} mm ${v.maxDeg.toFixed(0)} deg (step ${v.step.toFixed(0)}, miss ${(v.miss * 1000).toFixed(0)} mm)`).join(', ')}`);
  const worst = Math.max(idleStretch, fireStretch, moveStretch, pinnedStretch);
  lines.push(`mortar wrist stretch by hand: ${[...byTag].filter(([, v]) => v > 0.002).map(([k, v]) => `${k} ${(v * 1000).toFixed(0)} mm at ${byAt.get(k)!.toFixed(2)} s`).join(', ')}`);
  if (worst > MAX_WRIST_STRETCH_M && !process.env.RL_MORTAR_DRAFT) {
    throw new Error(`${id}: a wrist stretches ${(worst * 1000).toFixed(1)} mm to its station (idle ${(idleStretch * 1000).toFixed(1)}, fire ${(fireStretch * 1000).toFixed(1)}, move ${(moveStretch * 1000).toFixed(1)}, pinned ${(pinnedStretch * 1000).toFixed(1)}); the bound is ${MAX_WRIST_STRETCH_M * 1000} mm`);
  }

  // ---- write -------------------------------------------------------------------
  const keyedOf = (a: Animation): Node[] => [...new Set([...tracksOf(a).values()].map((tr) => tr.node))];
  const idleNodes = [...new Set([...keyedOf(idle), ...propBones, ...CREW.flatMap((p) => {
    const m = men.get(p)!;
    return [m.root, m.spine, m.neck, m.head, m.weapon, m.fire.upper, m.fire.fore, m.fire.st.hand, m.support.upper, m.support.fore, m.support.st.hand,
      m.kneeler.back.thigh, m.kneeler.back.shin, m.kneeler.back.foot, m.kneeler.front.thigh, m.kneeler.front.shin, m.kneeler.front.foot];
  })])];
  const moveNodes = [...new Set([...keyedOf(move), ...propBones, ...CREW.flatMap((p) => {
    const m = men.get(p)!;
    return [m.spine, m.weapon, m.fire.upper, m.fire.fore, m.fire.st.hand, m.support.upper, m.support.fore, m.support.st.hand];
  })])];
  const replace = (name: string, nodes: Node[], times: number[], poses: Pose[]): void => {
    const old = root.listAnimations().find((a) => a.getName() === name);
    if (old) {
      const data = old.listSamplers().flatMap((s) => [s.getInput(), s.getOutput()]).filter((x): x is NonNullable<typeof x> => x !== null);
      for (const c of old.listChannels()) c.dispose();
      for (const s of old.listSamplers()) s.dispose();
      old.dispose();
      for (const acc of new Set(data)) if (acc.listParents().every((p) => p === root)) acc.dispose();
    }
    const a = doc.createAnimation(name);
    for (const n of nodes) {
      writeTrack(doc, a, n, 'translation', times, poses.flatMap((p) => [...(p.get(n) ?? rig.rest.get(n)!).t]));
      writeTrack(doc, a, n, 'rotation', times, poses.flatMap((p) => [...(p.get(n) ?? rig.rest.get(n)!).r]));
      writeTrack(doc, a, n, 'scale', times, poses.flatMap((p) => {
        const s = (p.get(n) ?? rig.rest.get(n)!).s;
        return [s, s, s];
      }));
    }
  };
  replace('idle', idleNodes, idleTimes, idlePoses);
  replace('fire', idleNodes, fireTimes, firePoses);
  replace('pinned', idleNodes, idleTimes, pinnedPoses);
  replace('move', moveNodes, moveTimes.map((t) => t - m0), movePoses);
  replace('moveFire', moveNodes, moveTimes.map((t) => t - m0), movePoses);
  // every other clip (the falls and the corpses, on the living bodies) keeps its bodies; the props get their keys: the bag
  // on his back, the mortar where it stood, nothing else drawn
  const built = new Set(['idle', 'fire', 'pinned', 'move', 'moveFire']);
  for (const a of root.listAnimations()) {
    if (built.has(a.getName())) continue;
    const tr = tracksOf(a);
    const [d0, d1] = clipRange(tr);
    const times = [d0, d1];
    for (const k of ['set', 'carry', 'plate', 'bag', 'mtr_crew1_round', 'mtr_no3_round']) {
      const b = bone(k);
      const r = rig.rest.get(b)!;
      const s = k === 'set' || k === 'bag' ? 1 : 0;
      writeTrack(doc, a, b, 'translation', times, [...r.t, ...r.t]);
      writeTrack(doc, a, b, 'rotation', times, [...r.r, ...r.r]);
      writeTrack(doc, a, b, 'scale', times, [s, s, s, s, s, s]);
    }
  }
  scene.setExtras({
    ...((scene.getExtras() ?? {}) as Record<string, unknown>),
    rl_fire: { muzzle: muzzle.map((x) => Math.round(x * 1e4) / 1e4), base: [socket[0], 0, socket[2]].map((x) => Math.round(x * 1e4) / 1e4) },
  });
  lines.push(`mortar: rl_fire muzzle (${muzzle.map((x) => x.toFixed(3)).join(', ')}), base (${[socket[0], 0, socket[2]].map((x) => x.toFixed(3)).join(', ')}, under the socket)`);
  return lines;
}

export function qfromToSafe(a: V3, b: V3): Q {
  const an = norm(a);
  const bn = norm(b);
  const c = cross(an, bn);
  const d = dot(an, bn);
  if (d < -0.999999) return qaxis(Math.abs(an[0]) < 0.9 ? norm(cross(an, [1, 0, 0])) : norm(cross(an, [0, 1, 0])), Math.PI);
  return qnorm([c[0], c[1], c[2], 1 + d]);
}
