/**
 * The surrender (GH-2817, the lead's ruling of 23 Dec): one knee down, the weapon
 * laid on the ground in front, open hands beside the head. Two clips:
 *
 *   surrenderIn  1.6 s, once. From `pinned`'s first frame (the frame the game
 *                starts a prisoner from, PR 2943): he folds further and lays the
 *                weapon down with both hands on it, then lets go, comes upright,
 *                brings the hands out and up, and bows his head.
 *   surrender    3.0 s, loops. A breath at the spine.
 *
 * The legs and the root are the huddle's own, key for key, so no foot slides and
 * the knee stays where the huddle put it. The weapon is keyed in WORLD space
 * (it is a child of the spine, which moves): it travels from where the huddle
 * holds it to flat on the ground, muzzle forward and a little to the man's left, and
 * then stays.
 *
 * Idempotent, like `pinned.ts`: it reads only clips it does not write (`pinned`),
 * so a re-run replaces its own two clips with the same bytes
 * (`--step=surrender` runs it alone on a file already through the pass).
 */
import type { Accessor, Animation, Document, Node } from '@gltf-transform/core';
import { add, apply, compose, cross, deg, dot, invert, len, norm, qaxis, qbasis, qconj, qmul, qnorm, qrot, qslerp, scale, smoothstep, sub, type Q, type V3, type Xf } from './math';
import { rotateWorld, twoBoneIK, handPoint } from './hold';
import { KNEEL_GROUND_CLEAR, lowestY, type Pt } from './kneel';
import { carry, restVertices, Rig, tracksOf, type Pose, type RestVertex } from './rig';
import { figurePrefixes } from './pinned';
import { addBone, rebind, writeTrack } from './edit';
import { OPEN_ARM_TEAMS, openArms, splitOpenArms } from './surrender-arms';
import { MOTION_TEAMS } from './teams';
import { applyPlaces } from './places';

export const SURRENDER_VERSION = 1;
/** The teams that have been looked at: each is its own look (GH-2817). */
export const SURRENDER_TEAMS: ReadonlySet<string> = new Set([
  'sarim_rifles', 'rpg_team', 'militia_cell', 'manpad_team', 'mortar_crew', 'recoilless_team',
  'atgm_cell',
]);
export const SURRENDER_CLIPS = ['surrenderIn', 'surrender'] as const;

export const SURRENDER_IN_S = 1.6;
export const SURRENDER_IN_FPS = 30;
export const SURRENDER_LOOP_S = 3.0;
export const SURRENDER_LOOP_FPS = 12;

/** When each thing happens in `surrenderIn`, seconds, per team. */
interface Timing {
  /** The weapon leaves the huddle's hold and is on the ground between these. */
  readonly go: number;
  readonly down: number;
  /** The hands let go of it: after it is down. */
  readonly off: number;
  /** The arms and the spine are at the surrender pose from here; the rest of the clip settles. */
  readonly up: number;
  /** Where the weapon comes to rest, when not the rifle's place: metres ahead of the planted foot, degrees its
   *  muzzle is turned toward his left, metres to his right. */
  readonly rest?: { readonly ahead: number; readonly yaw: number; readonly right: number; readonly pitch?: number };
  /** The weapon's CENTRE goes in a straight line from the hold to the rest, not its bone: a long tube turned about
   *  its bone's origin would swing its middle round a longer way. */
  readonly aboutCentre?: true;
  /** The weapon's centre bows this far off its straight way down, metres in the man's frame, most at half way;
   *  its turn then runs on `turn` (above 1: the turn comes later). */
  readonly bow?: { readonly ahead: number; readonly up: number; readonly right: number; readonly turn?: number };
  /** The head's forward pitch while laying, degrees; `LAY_HEAD_DEG` when absent. */
  readonly layHead?: number;
  /** When a man with nothing to lay starts his arms, s; `FREE_ARMS_FROM_S` when absent. */
  readonly freeArms?: number;
  /** ...and has them up by, s; `up` when absent. */
  readonly freeUp?: number;
  /** The way his arms go up: through a pose with the upper arm `drop` below level and the forearm tipped `inDeg`
   *  in. A stand team has one by itself. */
  readonly flare?: { readonly drop: number; readonly inDeg: number; readonly fwd?: number };
  /** The share of the descent spent speeding up (and again slowing down): a flatter peak than a smooth step's.
   *  Absent: a smooth step. */
  readonly ramp?: number;
  /** The same for the worn arms' way up, where the hands let go so late that a smooth step snaps them: they then
   *  also turn from hold to surrender at one rate each (`openArms`' `from`). */
  readonly wornRamp?: number;
}
const TIMING: Readonly<Record<string, Timing>> = {
  sarim_rifles: { go: 0.05, down: 1.0, off: 1.05, up: 1.52 },
  // The RPG leaves the gunner's shoulder 0.9 m up: at 1.0 m/s it needs longer, and no surge in the middle.
  rpg_team: { go: 0, down: 1.17, off: 1.2, up: 1.58, ramp: 0.12, wornRamp: 0.15 },
  militia_cell: { go: 0.05, down: 1.0, off: 1.05, up: 1.52 },
  // The thick tube rests further out and to his right than a rifle, clear of him; the spotter, just behind, takes
  // his arms down by his sides before they go up, or they sweep through the gunner's hips.
  manpad_team: { go: 0, down: 1.17, off: 1.2, up: 1.58, ramp: 0.12, aboutCentre: true,
    rest: { ahead: 0.45, yaw: 25, right: 0.12 }, flare: { drop: 80, inDeg: -10, fwd: 170 } },
  recoilless_team: { go: 0, down: 1.35, off: 1.37, up: 1.58, ramp: 0.12, rest: { ahead: 0.36, yaw: 25, right: 0.04, pitch: 36 }, aboutCentre: true,
    // the loader waits for the gun to be down before his arms go out, or a hand meets the gunner
    freeArms: 0.9,
    wornRamp: 0.15,
    // straight down, the gun passes through his chest: it bows forward and out to his left, round him
    bow: { ahead: 0.12, up: 0, right: -0.18 } },
  // A stand team carries nothing to lay: only `up` is read.
  mortar_crew: { go: 0, down: 1.0, off: 0.4, up: 1.3 },
  atgm_cell: { go: 0, down: 1.0, off: 0.4, up: 1.3 },
};
/** A man with nothing to lay starts straight up out of the huddle here, s. */
const FREE_FROM_S = 0.15;
/** ...his arms only from here, the chest already on its way up and away from whatever he knelt at. */
const FREE_ARMS_FROM_S = 0.15;
/** Half way up, his arms: the upper arm this far below level, the forearm tipped this far in (negative: out). */
const FLARE_DROP_DEG = 45;
const FLARE_IN_DEG = -20;
/** Each man's own small difference, by his place in the team: where in the breath he is, and degrees added to the
 *  head's bow and the forearms' forward tip. Fixed, not random. */
const OWN: readonly { readonly phase: number; readonly head: number; readonly fore: number }[] = [
  { phase: 0, head: 0, fore: 0 },
  { phase: 1 / 3, head: 2, fore: -2 },
  { phase: 2 / 3, head: -1.5, fore: 2 },
];
/** The spotter's optic is off his face and on his chest between these, s; it hangs this far below his neck joint. */
const OPTIC_DROP_FROM_S = 0.15;
const OPTIC_DROP_TO_S = 0.8;
const OPTIC_BELOW_NECK_M = 0.14;
/** ...and this far out from the jacket's front, clear of the scarf that hangs over his chest. */
const OPTIC_PROUD_M = 0.01;
/** 0 to 1 over `u`: speed up over `r` of it, hold, slow down over `r`. */
const trapezoid = (u: number, r: number): number => {
  const c = Math.min(1, Math.max(0, u));
  const v = 1 / (1 - r);
  if (c < r) return (v * c * c) / (2 * r);
  if (c > 1 - r) return 1 - (v * (1 - c) * (1 - c)) / (2 * r);
  return v * (c - r / 2);
};

/** The spine's forward lean laying the weapon down, degrees from vertical. */
const LAY_LEAN_DEG = 78;
/** ...and upright, surrendered. The breath runs from here to here + BREATH_DEG. */
const UPRIGHT_LEAN_DEG = 7;
const BREATH_DEG = 1.2;
/** The head's bow, degrees from upright. */
const HEAD_BOW_DEG = 10;
/** ...and looking down at the weapon as he lays it. */
const LAY_HEAD_DEG = 35;

/** The upper arm: this far below level, and this far forward of straight out. */
const UPPER_DROP_DEG = 10;
const UPPER_FORWARD_DEG = 8;
/** The forearm: straight up, tipped this far in toward the head and forward. */
const FOREARM_IN_DEG = 0;
const FOREARM_FORWARD_DEG = 4;

/** The weapon's rest: its centre this far ahead of the planted (front) ankle,
 *  metres, and this far to the man's right of his root. */
const REST_AHEAD_M = 0.36;
/** ...its muzzle turned this far from straight ahead toward his left. Square across
 *  him the muzzle would have to sweep a long way, and the hands could not stay on it. */
const REST_YAW_DEG = 25;
const REST_RIGHT_M = 0.04;
/** ...with its lowest point this far over the ground. */
const REST_CLEAR_M = KNEEL_GROUND_CLEAR;
/** Laying it down, each hand comes this far to its own side of the weapon's middle. */
const LAY_GRIP_APART_M = 0.15;
/** A weapon that stands no higher than this lying down is flat, metres. */
const FLAT_ENOUGH_M = 0.11;
/** A vertex this far along the forearm from the elbow is the hand, metres. */
export const HAND_FROM_ELBOW_M = 0.3;
const HAND_LENGTH_M = 0.16;
/** A forearm part that ends nearer the elbow than this has its hand in its last `HAND_LENGTH_M`. */
const SHORT_ARM_M = 0.4;

/** A part an importer welded to a bone it must leave: it gets its own bone, a child of that one, so every other
 *  clip plays as before, and the two surrender clips can move it. `_weapon` is laid down by his hands; the spotter's
 *  optic has no hand on it: it drops from his face to hang on his chest. */
const SPLITS: Readonly<Record<string, readonly Split[]>> = {
  manpad_team: [{ bone: 'mpd_spot_optic', from: 'mpd_spot_head', role: 'metal' }],
  // The gun hangs from the SPINE and is keyed to ride the forearm: hung from the forearm itself it would wobble off a
  // straight path between keys, a metre-long lever on a turning joint.
  recoilless_team: [{ bone: 'rcl_fire_weapon', from: 'rcl_fire_forearm_R', role: 'weapon', under: 'rcl_fire_spine' }],
};
interface Split {
  readonly bone: string;
  readonly from: string;
  readonly role: string;
  /** The bone's parent when not `from`: it is then keyed in every clip to go where `from` goes. */
  readonly under?: string;
}

/** Key `bone` (a child of another joint) in every clip so it moves as if it were `from`'s child. */
function follow(doc: Document, rig: Rig, bone: Node, from: Node): void {
  const held = compose(invert(rig.restWorld.get(from)!), rig.restWorld.get(bone)!);
  for (const anim of doc.getRoot().listAnimations()) {
    if ((SURRENDER_CLIPS as readonly string[]).includes(anim.getName())) continue;
    const tracks = tracksOf(anim);
    const times = [...new Set([...tracks.values()].flatMap((t) => Array.from(t.times)))].sort((a, b) => a - b);
    const keys = times.map((t) => {
      const pose = rig.sample(tracks, t);
      const under = rig.worldOf(rig.parent.get(bone)!, pose);
      // a figure scaled out of the clip takes the gun with it
      return under.s < 1e-6 ? rig.rest.get(bone)! : compose(invert(under), compose(rig.worldOf(from, pose), held));
    });
    writeTrack(doc, anim, bone, 'translation', times, keys.flatMap((k) => [...k.t]));
    writeTrack(doc, anim, bone, 'rotation', times, keys.flatMap((k) => [...k.r]));
    writeTrack(doc, anim, bone, 'scale', times, keys.flatMap((k) => [k.s, k.s, k.s]));
  }
}

function splitWelded(doc: Document, id: string): void {
  for (const split of SPLITS[id] ?? []) {
    const rig = new Rig(doc);
    if (rig.has(split.bone)) continue;
    const from = rig.node(split.from);
    const part = restVertices(rig).filter((v) => v.joint === from && v.role === split.role);
    if (part.length < 20) throw new Error(`${id}: ${part.length} ${split.role} vertices on ${split.from}`);
    const at = scale(part.reduce((a, v) => add(a, v.p), [0, 0, 0] as V3), 1 / part.length);
    const bone = addBone(doc, rig, split.bone, split.under ? rig.node(split.under) : from, { t: at, r: [0, 0, 0, 1], s: 1 });
    rebind(new Rig(doc), split.role, from, bone);
    if (split.under) follow(doc, new Rig(doc), bone, from);
  }
}

/** Symmetric 3x3 eigenvectors by Jacobi sweeps, ascending eigenvalue. */
function principalAxes(points: readonly V3[]): { c: V3; axes: [V3, V3, V3] } {
  const c = scale(points.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / points.length);
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) {
    const d = sub(p, c);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i][j] += d[i] * d[j];
  }
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    for (const [a, b] of [[0, 1], [0, 2], [1, 2]] as const) {
      if (Math.abs(m[a][b]) < 1e-12) continue;
      const th = 0.5 * Math.atan2(2 * m[a][b], m[b][b] - m[a][a]);
      const co = Math.cos(th);
      const si = Math.sin(th);
      for (const row of [m, v]) {
        for (let k = 0; k < 3; k++) {
          const x = row[k][a], y = row[k][b];
          row[k][a] = co * x - si * y;
          row[k][b] = si * x + co * y;
        }
      }
      for (let k = 0; k < 3; k++) {
        const x = m[a][k], y = m[b][k];
        m[a][k] = co * x - si * y;
        m[b][k] = si * x + co * y;
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => m[i][i] - m[j][j]);
  const col = (i: number): V3 => norm([v[0][i], v[1][i], v[2][i]]);
  return { c, axes: [col(order[0]), col(order[1]), col(order[2])] };
}

interface Arm {
  readonly upper: Node;
  readonly fore: Node;
  /** +1 the man's right (+Z), -1 his left. */
  readonly side: 1 | -1;
  /** The hand's grip point, as a rest point on the forearm. */
  readonly hand: V3;
  /** Rest world directions: shoulder to elbow, elbow to hand, and the palm. */
  readonly upperDir: V3;
  readonly foreDir: V3;
  readonly palm: V3;
}

interface Man {
  readonly prefix: string;
  readonly root: Node;
  readonly spine: Node;
  readonly neck: Node;
  readonly head: Node;
  /** Null: nothing in his hands (a spotter, a crewman at a stand). */
  readonly weapon: Node | null;
  readonly arms: readonly Arm[];
  readonly weaponPts: readonly Pt[];
  /** The planted (front) foot: the joint it rides and a rest point on it. */
  readonly frontFoot: Pt | null;
}

function manOf(rig: Rig, verts: readonly RestVertex[], prefix: string, sling: boolean): Man {
  const n = (s: string): Node => rig.node(`${prefix}_${s}`);
  const weapon = rig.has(`${prefix}_weapon`) ? n('weapon') : null;
  const all = verts as RestVertex[];
  const arms = (['L', 'R'] as const).map((s): Arm => {
    const upper = n(`upperarm_${s}`);
    const fore = n(`forearm_${s}`);
    const S = rig.restWorld.get(upper)!.t;
    const E = rig.restWorld.get(fore)!.t;
    const hand = handPoint(rig, all, fore, sling);
    const foreDir = norm(sub(hand, E));
    // The mitten is flat: its thinnest axis is the palm's normal, and at rest (the
    // forearm forward) the palm is the face that looks down.
    const along = all.filter((v) => v.joint === fore).map((v) => v.p);
    const reach = Math.max(...along.map((p) => len(sub(p, E))));
    const from = reach < SHORT_ARM_M ? reach - HAND_LENGTH_M : HAND_FROM_ELBOW_M;
    const mitten = along.filter((p) => len(sub(p, E)) > from);
    let palm = principalAxes(mitten).axes[0];
    if (palm[1] > 0) palm = scale(palm, -1);
    return { upper, fore, side: S[2] > rig.restWorld.get(n('spine'))!.t[2] ? 1 : -1, hand, upperDir: norm(sub(E, S)), foreDir, palm };
  });
  // The kneel puts the anatomical right (+Z) knee down: the other foot is planted flat.
  let frontFoot: Pt | null = null;
  if (weapon) {
    if (rig.has(`${prefix}_shin_f`)) {
      // a crew rig has no foot bone: the sole of its front shin
      const sole = all.filter((v) => v.joint === n('shin_f')).map((v) => v.p);
      const floor = Math.min(...sole.map((p) => p[1]));
      const low = sole.filter((p) => p[1] < floor + 0.1);
      frontFoot = { joint: n('shin_f'), p: scale(low.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / low.length) };
    } else {
      const zL = rig.restWorld.get(n('thigh_L'))!.t[2];
      const zR = rig.restWorld.get(n('thigh_R'))!.t[2];
      const foot = n(zL > zR ? 'foot_R' : 'foot_L');
      frontFoot = { joint: foot, p: rig.restWorld.get(foot)!.t };
    }
  }
  return {
    prefix,
    root: n('root'),
    spine: n('spine'),
    neck: n('neck'),
    head: n('head'),
    weapon,
    arms,
    weaponPts: weapon ? verts.filter((v) => v.joint === weapon).map((v) => ({ joint: v.joint, p: v.p })) : [],
    frontFoot,
  };
}

/** The middle of an old hand, rest mesh: the mean of the forearm's vertices past the wrist, or of the hand's own
 *  faces where the two are more than 5 mm apart (a few corners of long faces skew a low-polygon hand's mean). */
function handMiddle(rig: Rig, verts: readonly RestVertex[], fore: Node): V3 {
  const E = rig.restWorld.get(fore)!.t;
  const along = verts.filter((v) => v.joint === fore).map((v) => v.p);
  const reach = Math.max(...along.map((p) => len(sub(p, E))));
  const from = reach < SHORT_ARM_M ? reach - HAND_LENGTH_M : HAND_FROM_ELBOW_M;
  // each place once: a corner shared by many faces is stored many times
  const hand = [...new Map(along.filter((p) => len(sub(p, E)) > from).map((p) => [p.join(), p])).values()];
  const all = scale(hand.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / hand.length);
  const faces = handFaces(rig, verts, fore);
  return len(sub(faces, all)) > 0.005 ? faces : all;
}

/** ...of the triangles lying wholly past the wrist: the hand's own faces, not the long ones that run back into the
 *  forearm. */
function handFaces(rig: Rig, verts: readonly RestVertex[], fore: Node): V3 {
  const E = rig.restWorld.get(fore)!.t;
  const reach = Math.max(...verts.filter((v) => v.joint === fore).map((v) => len(sub(v.p, E))));
  const from = reach < SHORT_ARM_M ? reach - HAND_LENGTH_M : HAND_FROM_ELBOW_M;
  const joint = rig.skin.listJoints().indexOf(fore);
  const hand = new Map<string, V3>();
  for (const node of rig.skinNode) {
    for (const prim of node.getMesh()!.listPrimitives()) {
      const pos = prim.getAttribute('POSITION')!.getArray()!;
      const j = prim.getAttribute('JOINTS_0')!.getArray()!;
      const index = prim.getIndices()!.getArray()!;
      for (let i = 0; i < index.length; i += 3) {
        const t = [index[i], index[i + 1], index[i + 2]];
        const ps = t.map((k): V3 => [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]]);
        if (t.every((k, m) => j[k * 4] === joint && len(sub(ps[m], E)) > from)) for (const p of ps) hand.set(p.join(), p);
      }
    }
  }
  if (hand.size === 0) throw new Error(`no hand on ${fore.getName()}`);
  return scale([...hand.values()].reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / hand.size);
}

/** The old hand's middle, as the surrender gate reads it. A kit-built crewman's hand can be three long faces on one
 *  side of it, and `handFaces` then lands 83 mm off (the mortar crew's right hands). With ten or fewer faces past the
 *  wrist: every triangle reaching past it, cut off there. */
function wornPalm(rig: Rig, verts: readonly RestVertex[], fore: Node): V3 {
  const E = rig.restWorld.get(fore)!.t;
  const own = verts.filter((v) => v.joint === fore).map((v) => sub(v.p, E));
  const tip = own.reduce((best, p) => (len(p) > len(best) ? p : best));
  const reach = len(tip);
  if (reach >= SHORT_ARM_M) return handMiddle(rig, verts, fore);
  const from = reach - HAND_LENGTH_M;
  const bore = scale(tip, 1 / reach);
  const joint = rig.skin.listJoints().indexOf(fore);
  const cut = new Map<string, V3>();
  let whole = 0;
  for (const node of rig.skinNode) {
    for (const prim of node.getMesh()!.listPrimitives()) {
      const pos = prim.getAttribute('POSITION')!.getArray()!;
      const j = prim.getAttribute('JOINTS_0')!.getArray()!;
      const index = prim.getIndices()!.getArray()!;
      for (let i = 0; i < index.length; i += 3) {
        const t = [index[i], index[i + 1], index[i + 2]];
        if (!t.every((k) => j[k * 4] === joint)) continue;
        const ps = t.map((k): V3 => [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]]);
        if (ps.every((p) => len(sub(p, E)) > from)) whole++;
        for (let a = 0; a < 3; a++) {
          const P = ps[a], Q = ps[(a + 1) % 3];
          const dp = dot(sub(P, E), bore) - from, dq = dot(sub(Q, E), bore) - from;
          if (dp >= 0) cut.set(P.map((x) => x.toFixed(6)).join(), P);
          if (dp < 0 !== dq < 0) {
            const c = add(P, scale(sub(Q, P), dp / (dp - dq)));
            cut.set(c.map((x) => x.toFixed(6)).join(), c);
          }
        }
      }
    }
  }
  if (whole > 10) return handMiddle(rig, verts, fore);
  return scale([...cut.values()].reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / cut.size);
}

/** A man's own frame, as a rotation of the armature's (+X forward, +Z his right): what
 *  his root has turned from its rest. The root's rotation alone is not it -- these
 *  rigs rest their bones turned (the root half a turn about Y). */
const frameOf = (rig: Rig, pose: Pose, root: Node): Q => qnorm(qmul(rig.worldOf(root, pose).r, qconj(rig.restWorld.get(root)!.r)));

/** Put `node` at its rest world attitude turned by `turn` in the man's frame. */
function attitude(rig: Rig, pose: Pose, root: Node, node: Node, turn: Q): void {
  const world = qmul(qmul(frameOf(rig, pose, root), turn), rig.restWorld.get(node)!.r);
  pose.set(node, { ...pose.get(node)!, r: qnorm(qmul(qconj(rig.worldOf(rig.parent.get(node)!, pose).r), world)) });
}

/** The spine's forward lean, degrees from vertical, in the man's own frame. */
export function spineLeanDeg(rig: Rig, pose: Pose, prefix: string): number {
  const w = rig.worlds(pose);
  const d = qrot(qconj(frameOf(rig, pose, rig.node(`${prefix}_root`))), sub(w(`${prefix}_neck`).t, w(`${prefix}_spine`).t));
  return (Math.atan2(d[0], d[1]) * 180) / Math.PI;
}

/** A positive angle tips the man FORWARD (about his own lateral axis). */
const pitch = (degrees: number): Q => qaxis([0, 0, 1], -deg(degrees));

/** Where one man's weapon comes to rest, world: lying on its side, in front of him. */
function restOf(rig: Rig, pinned: Pose, m: Man, place: NonNullable<Timing['rest']> = { ahead: REST_AHEAD_M, yaw: REST_YAW_DEG, right: REST_RIGHT_M }): Xf {
  const rootR = frameOf(rig, pinned, m.root);
  const rootT = rig.worldOf(m.root, pinned).t;
  const pts = m.weaponPts.map((p) => p.p);
  const { c, axes } = principalAxes(pts);
  const [thin, , long] = axes;
  const weapon = m.weapon!;
  const now = rig.worldOf(weapon, pinned);
  // muzzle forward and to his left, the way a right-handed man lays a rifle down
  const bore = long[0] < 0 ? scale(long, -1) : long;
  const y = deg(place.yaw);
  const across: V3 = qrot(rootR, [Math.cos(y), 0, -Math.sin(y)]);
  // The two sides he could lay it on: take the one that lies lower.
  let best: Xf | null = null;
  let bestTop = Infinity;
  /** The weapon laid with the rest-mesh direction `up` to the sky, and how high it then stands. */
  const lieAt = (up: V3, along: V3 = across): { top: number; xf: Xf } => {
    // rest-mesh frame (bore, side) -> world (across, up).
    const r = qnorm(qmul(qbasis(along, [0, 1, 0]), qconj(qbasis(bore, up))));
    const restW = rig.restWorld.get(weapon)!;
    const offs = pts.map((p) => qrot(r, sub(p, c)));
    const lo = Math.min(...offs.map((o) => o[1]));
    const hi = Math.max(...offs.map((o) => o[1]));
    const foot = carry(rig, (n) => rig.worldOf(n, pinned), m.frontFoot!.joint, m.frontFoot!.p);
    const fwd = qrot(rootR, [1, 0, 0]);
    const right = qrot(rootR, [0, 0, 1]);
    const ahead = dot(sub(foot, rootT), fwd) + place.ahead;
    const centre = add(add(rootT, scale(fwd, ahead)), scale(right, place.right));
    centre[1] = REST_CLEAR_M - lo;
    // the bone's origin, from where the weapon's centre has to be
    const origin = add(centre, qrot(r, sub(restW.t, c)));
    return { top: hi - lo, xf: { t: origin, r: qnorm(qmul(r, restW.r)), s: now.s } };
  };
  for (const flip of [1, -1]) {
    const lie = lieAt(scale(thin, flip));
    if (lie.top >= bestTop) continue;
    bestTop = lie.top;
    best = lie.xf;
  }
  // A tube with grips and a sight does not lie flat on the side its thinnest axis says: where that lie stands
  // higher than a rifle's, take the lie of all of them (rolled about the bore) that stands lowest.
  if (bestTop > FLAT_ENOUGH_M) {
    for (let roll = 0; roll < 360; roll += 3) {
      for (let tip = -12; tip <= 12; tip += 1.5) {
        const lie = lieAt(qrot(qaxis(bore, deg(roll)), qrot(qaxis(norm(cross(thin, bore)), deg(tip)), thin)));
        if (lie.top < bestTop) {
          bestTop = lie.top;
          best = lie.xf;
        }
      }
    }
  }
  // A thick gun whose bore need not be level: it may rest on its two ends, one a little high.
  if (place.pitch !== undefined) {
    for (let p = -place.pitch; p <= place.pitch; p += 1.5) {
      const along: V3 = [across[0] * Math.cos(deg(p)), Math.sin(deg(p)), across[2] * Math.cos(deg(p))];
      for (let roll = 0; roll < 360; roll += 3) {
        const lie = lieAt(qrot(qaxis(bore, deg(roll)), thin), along);
        if (lie.top < bestTop) {
          bestTop = lie.top;
          best = lie.xf;
        }
      }
    }
  }
  return best!;
}

/** The final arm: out, a little forward and below level; the forearm up, palm forward. */
function raiseArm(rig: Rig, pose: Pose, m: Man, a: Arm, foreDeg: number, drop = UPPER_DROP_DEG, inDeg = FOREARM_IN_DEG): void {
  const c = Math.cos;
  const s = Math.sin;
  const d = deg(drop);
  const f = deg(UPPER_FORWARD_DEG);
  const upper: V3 = [c(d) * s(f), -s(d), a.side * c(d) * c(f)];
  const i = deg(inDeg);
  const g = deg(FOREARM_FORWARD_DEG + foreDeg);
  const fore = norm([s(g), c(g) * c(i), -a.side * c(g) * s(i)]);
  // the upper arm: its rest direction onto the target, by the shortest turn from the rest
  const k = cross(a.upperDir, upper);
  attitude(rig, pose, m.root, a.upper, qnorm([k[0], k[1], k[2], 1 + dot(a.upperDir, upper)]));
  // the forearm: its bore AND its palm, so the roll is decided
  attitude(rig, pose, m.root, a.fore, qmul(qbasis(fore, [1, 0, 0]), qconj(qbasis(a.foreDir, a.palm))));
}

/** Square to the man (no twist, no blade), leaning `lean` forward. */
function squareSpine(rig: Rig, pose: Pose, m: Man, lean: number): void {
  attitude(rig, pose, m.root, m.spine, pitch(0));
  attitude(rig, pose, m.root, m.spine, pitch(lean - spineLeanDeg(rig, pose, m.prefix)));
}

/** How far forward (the man's own +X) a shoulder's local offset puts it. */
const forwardOf = (rig: Rig, m: Man, local: V3): number =>
  qrot(rig.restWorld.get(m.spine)!.r, local)[0];

/** The breath's lean at `phase` of the loop, degrees. */
const breathLean = (phase: number): number => UPRIGHT_LEAN_DEG + (BREATH_DEG / 2) * (1 - Math.cos(2 * Math.PI * phase));

/** The upright body, each man his own: spine where his breath starts, neck with it, head bowed, arms raised. */
function surrendered(rig: Rig, base: Pose, men: readonly Man[], bows?: readonly number[]): Pose {
  const pose: Pose = new Map(base);
  men.forEach((m, i) => {
    const own = OWN[i % OWN.length];
    squareSpine(rig, pose, m, breathLean(own.phase));
    pose.set(m.neck, { ...pose.get(m.neck)!, r: rig.rest.get(m.neck)!.r });
    attitude(rig, pose, m.root, m.head, pitch(bows ? bows[i % bows.length] : HEAD_BOW_DEG + own.head));
    for (const a of m.arms) {
      // the shoulder back where it sits: the huddle's reach for the weapon is over
      pose.set(a.upper, { ...pose.get(a.upper)!, t: rig.rest.get(a.upper)!.t });
      raiseArm(rig, pose, m, a, own.fore);
    }
  });
  return pose;
}

const blend = (a: Xf, b: Xf, u: number): Xf => ({
  t: add(a.t, scale(sub(b.t, a.t), u)),
  r: qslerp(a.r, b.r, u),
  s: a.s + (b.s - a.s) * u,
});

/** Every node `pinned` keys, one time grid, constant channels cut to two keys and
 *  identical key data shared: a clip costs what moves in it. A node in `follows` is keyed as the node it follows
 *  (a headcloth's bone as its head, GH-2961): the same keys, so the same data, and it costs no key of its own. */
function writeClipShared(
  doc: Document, name: string, nodes: readonly Node[], times: readonly number[], poses: readonly Pose[], stepped: readonly Node[] = [],
  follows: ReadonlyMap<Node, Node> = new Map(),
): Animation {
  const anim = doc.createAnimation(name);
  const buffer = doc.getRoot().listBuffers()[0];
  const cache = new Map<string, Accessor>();
  const shared = (type: 'SCALAR' | 'VEC3' | 'VEC4', values: readonly number[]): Accessor => {
    const array = new Float32Array(values);
    const key = `${type}:${Array.from(array).join(',')}`;
    let acc = cache.get(key);
    if (!acc) {
      acc = doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
      cache.set(key, acc);
    }
    return acc;
  };
  for (const node of nodes) {
    // a bone that only ever changes size keeps its rest place without a key
    const paths = /_(openliner|shball_[LR])$/.test(node.getName()) ? (['scale'] as const) : (['translation', 'rotation', 'scale'] as const);
    for (const path of paths) {
      const rows = poses.map((p) => {
        const x = p.get(follows.get(node) ?? node)!;
        return path === 'translation' ? [...x.t] : path === 'rotation' ? [...x.r] : [x.s, x.s, x.s];
      });
      const still = rows.every((r) => r.every((v, i) => Math.abs(v - rows[0][i]) <= 1e-6));
      // the worn arms also drop every key inside a held run, which draws the same
      const same = (i: number, j: number): boolean => rows[i].every((v, k) => Math.abs(v - rows[j][k]) <= 1e-6);
      const keep = stepped.includes(node) ? rows.map((_, i) => i).filter((i) => i === 0 || i === rows.length - 1 || !(same(i, i - 1) && same(i, i + 1))) : rows.map((_, i) => i);
      const input = shared('SCALAR', still ? [times[0], times[times.length - 1]] : keep.map((i) => times[i]));
      const output = shared(path === 'rotation' ? 'VEC4' : 'VEC3', (still ? [rows[0], rows[0]] : keep.map((i) => rows[i])).flat());
      const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation(path === 'scale' && stepped.includes(node) ? 'STEP' : 'LINEAR');
      anim.addSampler(sampler);
      anim.addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(path).setSampler(sampler));
    }
  }
  return anim;
}

/** Remove this step's own clips and their key data: a re-run replaces them. */
export function dropSurrender(doc: Document): void {
  const root = doc.getRoot();
  for (const a of root.listAnimations()) {
    if (!(SURRENDER_CLIPS as readonly string[]).includes(a.getName())) continue;
    const data = a.listSamplers().flatMap((s) => [s.getInput(), s.getOutput()]).filter((x): x is Accessor => x !== null);
    for (const c of a.listChannels()) c.dispose();
    for (const s of a.listSamplers()) s.dispose();
    a.dispose();
    for (const acc of new Set(data)) if (!acc.isDisposed() && acc.listParents().every((p) => p === root)) acc.dispose();
  }
}

/** `places` shifts a root's rest translation and not its bind, and the surrender reads the bind: the places come off,
 *  the clips are built, the places go back (over the new clips too). The whole pass gets this by its order. */
export function applySurrender(doc: Document, id: string): string[] {
  const placed = (doc.getRoot().listScenes()[0].getExtras() as { rl_places?: Record<string, readonly [number, number]> }).rl_places;
  if (!placed) return surrender(doc, id);
  applyPlaces(doc, id, Object.fromEntries(Object.keys(placed).map((k) => [k, [0, 0] as const])));
  const lines = surrender(doc, id);
  applyPlaces(doc, id, placed);
  return lines;
}

function surrender(doc: Document, id: string): string[] {
  dropSurrender(doc);
  splitWelded(doc, id);
  const root = doc.getRoot();
  // The walkers are scaled away in the huddle: they are no part of this.
  const kneeling = (r: Rig): string[] => {
    const clip = root.listAnimations().find((a) => a.getName() === 'pinned');
    if (!clip) throw new Error(`${id}: no pinned clip to surrender from`);
    const at = r.sample(tracksOf(clip), 0);
    return figurePrefixes(r).filter((p) => r.worldOf(r.node(`${p}_root`), at).s > 0.5);
  };
  if (OPEN_ARM_TEAMS[id]) splitOpenArms(doc, id, kneeling(new Rig(doc)));
  const rig = new Rig(doc);
  const timing = TIMING[id];
  if (!timing) throw new Error(`${id}: no surrender timing`);
  const huddleClip = root.listAnimations().find((a) => a.getName() === 'pinned');
  if (!huddleClip) throw new Error(`${id}: no pinned clip to surrender from`);
  const tracks = tracksOf(huddleClip);
  const huddle = rig.sample(tracks, 0);
  const verts = restVertices(rig);
  const men = kneeling(rig)
    .map((p) => manOf(rig, verts, p, MOTION_TEAMS[id]?.sling ?? false));
  const armed = men.flatMap((m, i) => (m.weapon ? [i] : []));
  // What a man wears at his eyes and lets drop: the bone, and the rest point on his chest it comes to hang at.
  const optics = men.flatMap((m) => {
    if (!rig.has(`${m.prefix}_optic`)) return [];
    const bone = rig.node(`${m.prefix}_optic`);
    const neck = rig.restWorld.get(m.neck)!.t;
    const z = rig.restWorld.get(m.spine)!.t[2];
    const y = neck[1] - OPTIC_BELOW_NECK_M;
    const chest = verts.filter((v) => v.joint === m.spine && Math.abs(v.p[1] - y) < 0.1 && Math.abs(v.p[2] - z) < 0.1);
    const depth = verts.filter((v) => v.joint === bone).map((v) => v.p[0]);
    const hang: V3 = [Math.max(...chest.map((v) => v.p[0])) + (Math.max(...depth) - Math.min(...depth)) / 2 + OPTIC_PROUD_M, y, z];
    return [{ man: m, bone, hang }];
  });
  const worn = OPEN_ARM_TEAMS[id] ? men.flatMap((m) => ['openup_L', 'openup_R', 'openfore_L', 'openfore_R', 'openliner', 'shball_L', 'shball_R'].map((n) => rig.node(`${m.prefix}_${n}`)).concat(m.arms.map((a) => a.upper))) : [];
  const nodes = [...new Set([...tracks.values()].map((t) => t.node).concat(armed.map((i) => men[i].weapon!), optics.map((o) => o.bone), worn))];

  // GH-2961 gives a headcloth a bone of its own, a sibling of the head with the head's rest, and every living clip keys it as the head
  // (`motion/headcloth.ts`). This step lifts and turns the head, so its two clips key the cloth as the head too: left at the huddle's
  // keys it stayed where the bowed head had been. A file with no such bone is written as before, to the byte.
  const clothFollows = new Map(men.flatMap((m) => (rig.has(`${m.prefix}_cloth`) ? [[rig.node(`${m.prefix}_cloth`), m.head] as const] : [])));

  const carried = (pose: Pose, joint: Node, p: V3): V3 => carry(rig, (n) => rig.worldOf(n, pose), joint, p);
  // The huddle's own hold, per man: where each hand sits on the weapon and which way its elbow points.
  const holds = men.map((m) => {
    if (!m.weapon) return null;
    const w0 = rig.worldOf(m.weapon, huddle);
    const rest = restOf(rig, huddle, m, timing.rest);
    // where each hand ends on the weapon as it lies: to its own side of the middle, on the edge nearest him
    const lie: Pose = new Map(huddle);
    lie.set(m.weapon, rig.localFor(m.weapon, rest, lie));
    const pts = m.weaponPts.map((v) => carried(lie, v.joint, v.p));
    const mid = scale(pts.reduce((a, q) => add(a, q), [0, 0, 0] as V3), 1 / pts.length);
    const frame = frameOf(rig, huddle, m.root);
    const right = qrot(frame, [0, 0, 1]);
    const fwd = qrot(frame, [1, 0, 0]);
    // along the bore as it lies, the trigger hand's end toward his right
    const flat = qrot(qmul(rest.r, qconj(rig.restWorld.get(m.weapon)!.r)), principalAxes(m.weaponPts.map((v) => v.p)).axes[2]);
    const along = norm([flat[0], 0, flat[2]]);
    const bore = dot(along, right) < 0 ? scale(along, -1) : along;
    const layGrip = (side: 1 | -1): V3 => {
      const at = dot(mid, bore) + side * LAY_GRIP_APART_M;
      const off = (q: V3): number => Math.abs(dot(q, bore) - at);
      const closest = Math.min(...pts.map(off));
      const near = pts.filter((q) => off(q) < closest + 0.04);
      return near.reduce((best, q) => (dot(q, fwd) < dot(best, fwd) ? q : best), near[0]);
    };
    return {
      w0,
      rest,
      arms: m.arms.map((a) => {
        const S = rig.worldOf(a.upper, huddle).t;
        const E = rig.worldOf(a.fore, huddle).t;
        const H = carried(huddle, a.fore, a.hand);
        const dn = norm(sub(H, S));
        const off = sub(sub(E, S), scale(dn, dot(sub(E, S), dn)));
        return { grip: apply(invert(w0), H), lay: apply(invert(rest), layGrip(a.side)), pole: norm(off) };
      }),
    };
  });

  /** Where the weapon is at `t`, world: its own path, whatever the hands do. */
  const weaponShare = (t: number): number => {
    const u = (t - timing.go) / (timing.down - timing.go);
    return timing.ramp === undefined ? smoothstep(u) : trapezoid(u, timing.ramp);
  };
  const weaponAt = (i: number, t: number): Xf => {
    const { w0, rest } = holds[i]!;
    const u = weaponShare(t);
    const way = blend(w0, rest, timing.bow?.turn === undefined ? u : u ** timing.bow.turn);
    if (!timing.aboutCentre) return way;
    // where the weapon's middle sits in its own bone's frame
    const pts = men[i].weaponPts.map((v) => v.p);
    const mid = scale(pts.reduce((a, q) => add(a, q), [0, 0, 0] as V3), 1 / pts.length);
    const own = apply(invert(rig.restWorld.get(men[i].weapon!)!), mid);
    const from = apply(w0, own);
    const to = apply(rest, own);
    let at = add(from, scale(sub(to, from), u));
    if (timing.bow) {
      const frame = frameOf(rig, huddle, men[i].root);
      at = add(at, scale(qrot(frame, [timing.bow.ahead, timing.bow.up, timing.bow.right]), Math.sin(Math.PI * u)));
    }
    return { ...way, t: sub(at, qrot(way.r, scale(own, way.s))) };
  };

  const grid = (dur: number, fps: number): number[] => {
    const n = Math.round(dur * fps);
    return Array.from({ length: n + 1 }, (_, i) => (i / n) * dur);
  };
  const gaps: number[] = [0];
  /** The pose at `t` of the laying phase: the huddle, folding, the weapon going
   *  down, both hands on it. */
  const laying = (t: number): Pose => {
    const p: Pose = new Map(huddle);
    men.forEach((m, i) => {
      const h = holds[i];
      if (!h || !m.weapon) return;
      const fold = smoothstep(t / (timing.down - 0.1));
      const bent: Pose = new Map(huddle);
      squareSpine(rig, bent, m, LAY_LEAN_DEG);
      // he looks at what he is setting down, the head up off his chest
      attitude(rig, bent, m.root, m.head, pitch(timing.layHead ?? LAY_HEAD_DEG));
      for (const n of [m.spine, m.head]) p.set(n, blend(huddle.get(n)!, bent.get(n)!, fold));
      // both shoulders reach down and forward, as far as the further-reaching one already is in the huddle
      const reach = m.arms.map((a) => huddle.get(a.upper)!.t).reduce((x, y) => (forwardOf(rig, m, x) > forwardOf(rig, m, y) ? x : y));
      for (const a of m.arms) {
        const t0 = huddle.get(a.upper)!.t;
        const to = add(rig.rest.get(a.upper)!.t, sub(reach, rig.rest.get(m.arms.find((b) => huddle.get(b.upper)!.t === reach)!.upper)!.t));
        to[2] = t0[2];
        p.set(a.upper, { ...p.get(a.upper)!, t: add(t0, scale(sub(to, t0), fold)) });
      }
      const u = weaponShare(t);
      const w = weaponAt(i, t);
      m.arms.forEach((a, j) => {
        const grip = apply(w, add(h.arms[j].grip, scale(sub(h.arms[j].lay, h.arms[j].grip), u)));
        // the fingers reach past the grip point: where they would go into the ground, the wrist comes up by as much
        const hand: Pt[] = verts.filter((v) => v.joint === a.fore).map((v) => ({ joint: v.joint, p: v.p }));
        let lift = 0;
        let gap = twoBoneIK(rig, p, a.upper, a.fore, a.hand, grip, h.arms[j].pole);
        for (let round = 0; round < 6; round++) {
          const under = KNEEL_GROUND_CLEAR - lowestY(rig, p, hand);
          if (under <= 0) break;
          lift += under;
          gap = twoBoneIK(rig, p, a.upper, a.fore, a.hand, add(grip, [0, lift, 0]), h.arms[j].pole);
        }
        gaps.push(gap);
      });
      p.set(m.weapon, rig.localFor(m.weapon, w, p));
    });
    return p;
  };

  const released = armed.length ? laying(timing.off) : new Map(huddle);
  const up = surrendered(rig, released, men, OPEN_ARM_TEAMS[id]?.map((a) => a.head));
  const flared: Pose = new Map(up);
  for (const m of men) for (const a of m.arms) raiseArm(rig, flared, m, a, timing.flare?.fwd ?? 0, timing.flare?.drop ?? FLARE_DROP_DEG, timing.flare?.inDeg ?? FLARE_IN_DEG);
  /** The arms are swapped on the first key at which his hands are off the weapon. */
  const swapS = grid(SURRENDER_IN_S, SURRENDER_IN_FPS).find((t) => t >= timing.off - 1e-9)!;
  let arms: ReturnType<typeof openArms> | null = null;
  const rise = (t: number): number => {
    const u = (t - swapS) / (timing.up - swapS);
    return timing.wornRamp === undefined ? smoothstep(u) : trapezoid(u, timing.wornRamp);
  };
  /** The pose at `t`: an armed man lays his weapon and then rises; a man with nothing rises at once. */
  const poseAt = (t: number): Pose => {
    const p = bodyAt(t);
    arms?.apply(p, rise(t), t >= swapS - 1e-9);
    return p;
  };
  const bodyAt = (t: number): Pose => {
    if (t <= 0) return new Map(huddle);
    const p: Pose = armed.length && t < timing.off ? laying(t) : new Map(released);
    men.forEach((m, i) => {
      const from = m.weapon ? timing.off : FREE_FROM_S;
      const u = smoothstep((t - from) / (timing.up - from));
      if (u > 0) for (const n of [m.spine, m.neck, m.head]) p.set(n, blend(released.get(n)!, up.get(n)!, u));
      const fromArms = m.weapon ? timing.off : (timing.freeArms ?? FREE_ARMS_FROM_S);
      const v = smoothstep((t - fromArms) / ((m.weapon ? timing.up : (timing.freeUp ?? timing.up)) - fromArms));
      if (v > 0) {
        for (const a of m.arms) {
          for (const n of [a.upper, a.fore]) {
            if (m.weapon || (armed.length && !timing.flare)) p.set(n, blend(released.get(n)!, up.get(n)!, v));
            // out by his own sides on the way up, round the stand rather than through it
            else if (v < 0.5) p.set(n, blend(released.get(n)!, flared.get(n)!, 2 * v));
            else p.set(n, blend(flared.get(n)!, up.get(n)!, 2 * v - 1));
          }
        }
      }
      if (m.weapon && t >= timing.off) p.set(m.weapon, rig.localFor(m.weapon, weaponAt(i, t), p));
    });
    for (const o of optics) {
      // from wherever his head holds it to wherever his chest does, both as they are now
      const onFace = rig.worldOf(o.bone, p);
      const turn = qmul(rig.worldOf(o.man.spine, p).r, qconj(rig.restWorld.get(o.man.spine)!.r));
      const onChest: Xf = { t: carry(rig, (n) => rig.worldOf(n, p), o.man.spine, o.hang), r: qnorm(qmul(turn, rig.restWorld.get(o.bone)!.r)), s: onFace.s };
      const u = smoothstep((t - OPTIC_DROP_FROM_S) / (OPTIC_DROP_TO_S - OPTIC_DROP_FROM_S));
      p.set(o.bone, rig.localFor(o.bone, blend(onFace, onChest, u), p));
    }
    return p;
  };

  if (OPEN_ARM_TEAMS[id]) {
    const worn = men.map((m) => ({ ...m, arms: m.arms.map((a) => ({ upper: a.upper, fore: a.fore, side: a.side, palm: wornPalm(rig, verts, a.fore), normal: a.palm })) }));
    arms = openArms(rig, id, worn, verts, up, timing.wornRamp === undefined ? undefined : bodyAt(swapS));
  }

  const inTimes = grid(SURRENDER_IN_S, SURRENDER_IN_FPS);
  const inPoses = inTimes.map(poseAt);
  // hidden, the worn arms hold the pose they appear in: nothing to key until then
  if (arms) {
    const shown = inPoses[inTimes.findIndex((t) => t >= swapS - 1e-9)];
    for (const [i, t] of inTimes.entries()) {
      if (t < swapS - 1e-9) for (const n of arms.hiddenHold) inPoses[i].set(n, { ...shown.get(n)!, s: inPoses[i].get(n)!.s });
    }
  }
  writeClipShared(doc, 'surrenderIn', nodes, inTimes, inPoses, arms?.stepped, clothFollows);

  const loopTimes = grid(SURRENDER_LOOP_S, SURRENDER_LOOP_FPS);
  const loopPoses = loopTimes.map((t, i) => {
    // the last key IS the first: a loop with no seam
    const phase = i === loopTimes.length - 1 ? 0 : t / SURRENDER_LOOP_S;
    // the arms ride the chest, so the hands keep their place beside the head
    const p: Pose = new Map(inPoses[inPoses.length - 1]);
    men.forEach((m, j) => {
      const own = OWN[j % OWN.length];
      const lateral = qrot(frameOf(rig, p, m.root), [0, 0, 1]);
      rotateWorld(rig, p, m.spine, qaxis(lateral, -deg(breathLean(phase + own.phase) - breathLean(own.phase))));
    });
    for (const j of armed) p.set(men[j].weapon!, rig.localFor(men[j].weapon!, holds[j]!.rest, p));
    return p;
  });
  writeClipShared(doc, 'surrender', nodes, loopTimes, loopPoses, arms?.stepped, clothFollows);

  const scene = root.listScenes()[0];
  scene.setExtras({ ...((scene.getExtras() ?? {}) as Record<string, unknown>), rl_surrender: { version: SURRENDER_VERSION } });
  const end = inPoses[inPoses.length - 1];
  return [
    `surrender: ${men.map((m) => m.prefix).join(', ')}; lean ${men.map((m) => spineLeanDeg(rig, huddle, m.prefix).toFixed(1)).join('/')} -> ${LAY_LEAN_DEG} -> ${men.map((m) => spineLeanDeg(rig, end, m.prefix).toFixed(1)).join('/')} deg`,
    `surrender: worst hand-to-grip gap while laying ${Math.max(...gaps).toFixed(3)} m; weapon rest lowest ${Math.min(Infinity, ...armed.map((i) => lowestY(rig, end, men[i].weaponPts))).toFixed(4)} m`,
    ...(arms?.lines ?? []),
  ];
}

