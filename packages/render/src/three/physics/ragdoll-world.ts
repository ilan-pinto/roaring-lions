/**
 * GH-1223 slice 1: one ragdoll INCIDENT -- the figures of one entity killed on one tick -- in its own Rapier world
 * (design section 2, rule 4: a shared world's bits depend on unrelated deaths; a world per incident is isolated).
 *
 * Three-free and sim-free: everything arrives as plain numbers (metres, world frame), built by `ragdoll-rig.ts`.
 *
 * - **The clock is the SIM's.** `advanceTo(simMs)` runs every step owed up to the presentation sim time, at a fixed
 *   `MS_PER_TICK / 3` (50/3 ms: three steps a 20 Hz tick). Frame time is never read, and owed steps are never dropped,
 *   so the state at any sim time is the same however the frames fell. The step count is integer arithmetic on the
 *   sim's own milliseconds (`stepsOwed`), never a float division that could land a hair under a whole step.
 * - **Bodies are created with the identity rotation** and their capsules rotated inside them, so every joint's two
 *   frames coincide at creation: a joint's angle 0 IS the handoff pose. The muscle tone (position motors toward 0,
 *   fading over `TONE_STEPS`) holds the handoff pose a moment, and a ball joint's limits are about it (a knee's and an elbow's are the limb's own: GH-3154, GH-3171). After it every joint is loose.
 * - **Settle and freeze in steps:** every body under `FREEZE_LIN_M_S` and `FREEZE_ANG_RAD_S` for `FREEZE_QUIET_STEPS`
 *   steps in a row, or `MAX_STEPS` steps (4 s), whichever is first. Once he has slowed,
 *   from `REST_STEP` on, he is damped, so that he gets there. The world is then freed and the last pose kept.
 * - **The guard (GH-3108):** after every step each body is asked what a falling body always answers yes to: does it turn and
 *   move like a body, is it still on its joint, is it still over the ground it was given. One no ENDS the incident (`broke`):
 *   the world is freed, nothing more is stepped, and the caller lets the death carry on by its clip rather than draw it.
 */
import type { ImpulseJoint, RevoluteImpulseJoint, RigidBody, World } from '@dimforge/rapier3d-deterministic-compat';
import { MS_PER_TICK } from '../decal-maths';
import type { Rapier } from './rapier';

export type V3 = readonly [number, number, number];
export type Q4 = readonly [number, number, number, number];

export const PHYSICS_STEPS_PER_TICK = 3;
/** 50/3 ms. Informational: the step count is `stepsOwed`, in integers. */
export const PHYSICS_STEP_MS = MS_PER_TICK / PHYSICS_STEPS_PER_TICK;
export const GRAVITY_M_S2 = -9.81;
export const FREEZE_LIN_M_S = 0.05;
export const FREEZE_ANG_RAD_S = 0.1;
export const FREEZE_QUIET_STEPS = 30;
export const MAX_STEPS = 240;
/** The muscle tone toward the handoff pose: acceleration-based stiffness and damping, faded out over 0.6 s. */
export const TONE_STIFFNESS = 40;
export const TONE_DAMPING = 4;
export const TONE_STEPS = 36;
/** What the tone's damping ends at, 1/s: nothing. Not 0: Rapier solves an acceleration motor of stiffness 0 and damping 0 as a
 *  brake, and every joint locked 0.6 s into the fall (GH-3150: from 0.65 to 1 s the median joint turned 9 degrees; loose, 46). */
const TONE_GONE_DAMPING = 1e-6;
/**
 * GH-3150: a fallen man comes to rest. A capsule has no flat side: his rifle, or an arm, rolled on level ground until the limit
 * stopped it. So every body is damped, rising over a second to 10 a second and its turning to 60 (tuning numbers: no measurement of a real body says them).
 * It begins at the first step from 1.5 s after the death at which nothing in the incident moves faster than `REST_SPEED_M_S`: 19 men
 * in 20 are down by then on flat ground, but one a howitzer threw down a steep slope is still in the air, and braked he floats. By
 * 2 s it begins whatever he does: later, on a long 51% slope, he slid off the ground he was given and the guard ended him (of 300
 * deaths 56 from 2.5 s, 3 from 2 s, 66 with no rest at all). Before it nothing slows him.
 */
export const REST_STEP = 90;
const REST_LATEST_STEP = 120;
const REST_SPEED_M_S = 3;
const REST_RAMP_STEPS = 60;
const REST_DAMPING = 10;
/** And his turning, six times as much, 1/s: a lying man trembles by turning, a leg against its hip's stop (GH-3169). His fall is not slowed by it. */
const REST_TURN_DAMPING = 60;
/**
 * The solver's rounds a step from `REST_STEP` on; until then Rapier's own 4. A lying man's limbs rest against their stops, and at 4 rounds his weight and
 * the stop push each other about: more of the deaths of a man with elbows were still moving at the limit once those had stops (GH-3171).
 */
const REST_SOLVER_ITERATIONS = 6;
/**
 * A knee's stop is a soft one, and Rapier's four solver passes do not always hold it under a man's own weight: of the re-exported
 * Sarim Rifles' 576 deaths, 6 came to rest with a leg folded up to 169 degrees, against 138 (it goes past from about 0.3 s, long before the
 * settling rounds). A man whose knee stays this far past
 * a stop for this many steps (0.1 s) is solved with more passes from then on. Rapier gives extra passes to everything
 * its bodies touch or join, so the men of the same incident are solved with him; other incidents are untouched. A pure function of the
 * bodies, so it replays. Read over every team, 24 bearings, on 24 Dec: no knee left past 150 (the suite's bound), 15 falling men in
 * 100 trip it (held 15 steps: 4 in 100, and one knee left at 150). Eight passes for everyone held the knees too, but turned
 * 30 of 192 running Charge Squad men heels over head (the bound is 1 in 10) and cost half as much again a step.
 */
const KNEE_PAST_RAD = (7 * Math.PI) / 180;
const KNEE_PAST_STEPS = 6;
const KNEE_EXTRA_PASSES = 4;
/** A hinge bends at most this far either way from the handoff pose, unless its body says how far (`bend`: a knee and an elbow do). */
export const HINGE_LIMIT_RAD = 1.4;
/** A ball joint (shoulder, hip, neck, waist) turns at most this far about each of its axes from the handoff pose. */
export const BALL_LIMIT_RAD = 1.0;
export const FIGURE_MASS_KG = 80;
/**
 * GH-3108: the guard's bounds. They are limits on the SOLVE, set between what a sound rig does and what a broken one does;
 * none is a claim about a human body (a thrown arm turns at about 130 rad/s). The guard is a net: it ends no ragdoll of a rig
 * the ragdolls can carry (`ragdoll-tally.test.ts`, the census), and `RagdollSystem.tally` counts the day it does.
 *
 * The margin, read on 24 Dec with the joints loose (GH-3150), with the strongest munition push, on the 23 shipped rigs of men who stand, walk or run (GH-3153)
 * (`ragdoll-guard.test.ts` holds a line for each row; `RAGDOLL_GUARD=<file>` writes the table). "Open" is flat open ground,
 * 48 deaths a rig; "worst" adds a wall at 1.5 m, a 5 m yard, a 25% slope each way and a terrace, 24 deaths a rig each:
 *
 * | bound                 | limit       | open            | worst            | limit / worst |
 * |---|---|---|---|---|
 * | spin                  | 1,000 rad/s | 201 (the Yahalom Squad) | 229 (the yard) | 4.4 |
 * | speed over a step     | 60 m/s      | 15.2            | 19.9 (the yard) | 3.0 |
 * | off its joint         | 0.5 m       | 0.14 (the Grenadiers) | 0.22 (the slope) | 2.3 |
 * | to the patch's edge   | 18 m from its centre | 10.1 from where the figure stood | 15.5 (down the slope) | 1.2 (about 3 m spare; a figure stands within a tile of the centre) |
 * | under the patch's lowest point | 3 m | 0.28 under    | the slope: 3.7 m under where it stood, on ground that falls 4.6 m to the edge | 2.7 m spare in the open |
 *
 * A civilian's bodies, 1.5 mm thick (GH-3106), over 192 deaths: the mildest spun one at 4,458 rad/s, the rest at 10,000 to
 * 430,000; they moved at up to 404 m/s, came up to 48 m off a joint and got up to 89 m away.
 *
 * The joint bound is half a metre, a limb's length: at 1 m a rig with thin bodies was drawn with joints 0.25 to 1 m apart for
 * most of its fall (the physics review's probe, a Rifle Squad forced to 12.5 mm bodies).
 */
export const GUARD_SPIN_RAD_S = 1000;
export const GUARD_SPEED_M_S = 60;
export const GUARD_GAP_M = 0.5;
/**
 * A body is over the ground it was given while it is inside the patch's own edges (the caller's `groundPatch`: 18 m each way
 * from the unit's place) and no further than this under the patch's lowest point. Past an edge, or through the mesh, it falls
 * for ever.
 */
export const GUARD_DROP_M = 3;
/** Which of the guard's questions a body failed: where it is is not a number, it spins too fast (or its spin is not a
 *  number: spin is asked first), it moves too fast, it left the ground it was given, or it left its joint. */
export type GuardCause = 'place' | 'spin' | 'speed' | 'ground' | 'joint';
export const GUARD_CAUSES: readonly GuardCause[] = ['place', 'spin', 'speed', 'ground', 'joint'];
export const RAGDOLL_FRICTION = 0.9;
export const RAGDOLL_RESTITUTION = 0.05;

/** Whole physics steps owed `simMs` after `t0Ms`: integer arithmetic on the sim's milliseconds. */
export function stepsOwed(simMs: number, t0Ms: number): number {
  return Math.max(0, Math.floor((PHYSICS_STEPS_PER_TICK * (simMs - t0Ms)) / MS_PER_TICK + 1e-9));
}

export interface RagdollCapsule {
  /** World centre and rotation (the capsule's axis is its local Y), metres. */
  readonly centre: V3;
  readonly rot: Q4;
  readonly halfHeight: number;
  readonly radius: number;
}

/**
 * A ball joint that turns further one way than the other about its first axis (GH-3169), with its angles counted from the middle of that range: Rapier measures an axis by a part of the turn's quaternion, which mixes the three once one of them is large.
 */
export interface BallJoint {
  /** The joint's axes, a turn of the world's. */
  readonly axes: Q4;
  /** Where it stands about the first axis at the handoff, radians from the middle; about the other two it stands at 0, with `BALL_LIMIT_RAD` either way. */
  readonly turned: number;
  /** The least and the most about the first axis, radians. */
  readonly bend: readonly [number, number];
}

export interface RagdollBodySpec {
  /** The parent body's index in the same figure, or -1. */
  readonly parent: number;
  /** The body's origin: its bone's origin, the joint to its parent. World metres. */
  readonly at: V3;
  readonly capsule: RagdollCapsule;
  /** Further capsules on the same body, for the long leaves that ride it (a forearm with no hand bone, a rifle). */
  readonly extra?: readonly RagdollCapsule[];
  /** A hinge's axis (world), or null for a ball joint. Ignored on a root body. */
  readonly hinge: V3 | null;
  /** How far a hinge may turn about its axis from the handoff pose, radians, least first (absent: `HINGE_LIMIT_RAD` either way). */
  readonly bend?: readonly [number, number];
  /** A ball joint's own axes, and its stops about the first (absent: the world's axes, `BALL_LIMIT_RAD` either way from the handoff pose). */
  readonly ball?: BallJoint;
  /** A thing the man carried (a rifle): no joint, only a rope to its parent body as long as it was held from it. */
  readonly slung?: boolean;
  /** A `slung` thing that was standing on its own legs (the Spike at the sight, GH-2955): fixed where it is, no rope, and nothing moves it. */
  readonly stands?: boolean;
  readonly linvel: V3;
  readonly angvel: V3;
}

export interface RagdollFigureSpec {
  readonly bodies: readonly RagdollBodySpec[];
}

export interface StaticBox {
  readonly centre: V3;
  readonly half: V3;
}

export interface IncidentSpec {
  /** Sim time (ms) of step 0: the handoff. */
  readonly t0Ms: number;
  readonly figures: readonly RagdollFigureSpec[];
  /** The drawn ground under the incident, a triangle mesh in world metres. */
  readonly ground: { readonly vertices: Float32Array; readonly indices: Uint32Array };
  readonly boxes: readonly StaticBox[];
}

/** Floats per body in a pose: x, y, z, qx, qy, qz, qw. */
export const POSE_STRIDE = 7;

const STATIC_GROUP = 15;

/** Collision groups: a figure never collides with itself (its capsules start touching), only with other figures and
 *  the static patch. */
function figureGroups(f: number): number {
  const bit = 1 << (f % STATIC_GROUP);
  return ((bit & 0xffff) << 16) | (0xffff & ~bit);
}
const STATIC_GROUPS = ((1 << STATIC_GROUP) << 16) | 0x7fff;

function capsuleVolume(c: RagdollCapsule): number {
  return Math.PI * c.radius * c.radius * (2 * c.halfHeight) + (4 / 3) * Math.PI * c.radius ** 3;
}

const capsulesOf = (b: RagdollBodySpec): readonly RagdollCapsule[] => (b.extra ? [b.capsule, ...b.extra] : [b.capsule]);

interface Tone {
  readonly joint: ImpulseJoint;
  readonly hinge: boolean;
  /** Where the handoff pose is about each axis: what the tone holds. */
  readonly held: readonly [number, number, number];
}

export class RagdollIncident {
  readonly t0Ms: number;
  /** Steps taken. */
  steps = 0;
  frozen = false;
  /** Frozen because `MAX_STEPS` ran out, not because every body had been still for `FREEZE_QUIET_STEPS`: drawn as it was then. */
  atLimit = false;
  /** GH-3108: the guard ended this incident (it is `frozen` too): its pose is not a pose to draw. */
  broke = false;
  /** GH-3108: the question the guard's last no was to (`sound`); null while it has said none. */
  brokeBy: GuardCause | null = null;
  /** The fastest any body was turning after the latest step, rad/s: the guard's own reading, kept for the specs that hold its bound. */
  spin = 0;
  readonly bodyCount: number;
  private world: World | null;
  private readonly bodies: RigidBody[] = [];
  private readonly tones: Tone[] = [];
  private prev: Float64Array;
  private cur: Float64Array;
  private quietSteps = 0;
  /** The step his rest began at, -1 before. */
  private restFrom = -1;
  private readonly R: Rapier;
  /** The guard's book, a body: its parent body's index (-1: a root, or a thing on a rope), and where the joint sits in the
   *  parent's frame. */
  private readonly jointParent: number[] = [];
  /** Each knee with its stops, and the man it belongs to (body indices); `held` once he has been given the extra passes. */
  private readonly knees: { thigh: number; shin: number; axis: V3; stops: readonly [number, number]; man: readonly [number, number]; past: number; held: boolean }[] = [];
  private readonly jointArm: number[] = [];
  /** The ground the incident was given, as a box: its edges in x and z, and the lowest a body may be. */
  private readonly over: { readonly x0: number; readonly x1: number; readonly z0: number; readonly z1: number; readonly floor: number };

  constructor(R: Rapier, spec: IncidentSpec) {
    this.R = R;
    this.t0Ms = spec.t0Ms;
    const world = new R.World({ x: 0, y: GRAVITY_M_S2, z: 0 });
    world.timestep = PHYSICS_STEP_MS / 1000;
    this.world = world;
    const v = spec.ground.vertices;
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    let low = Infinity;
    for (let i = 0; i + 2 < v.length; i += 3) {
      x0 = Math.min(x0, v[i]);
      x1 = Math.max(x1, v[i]);
      low = Math.min(low, v[i + 1]);
      z0 = Math.min(z0, v[i + 2]);
      z1 = Math.max(z1, v[i + 2]);
    }
    // No ground at all is no edge to leave.
    this.over = v.length < 3 ? { x0: -Infinity, x1: Infinity, z0: -Infinity, z1: Infinity, floor: -Infinity } : { x0, x1, z0, z1, floor: low - GUARD_DROP_M };
    world.createCollider(
      R.ColliderDesc.trimesh(spec.ground.vertices, spec.ground.indices).setCollisionGroups(STATIC_GROUPS).setFriction(RAGDOLL_FRICTION)
    );
    for (const b of spec.boxes) {
      world.createCollider(
        R.ColliderDesc.cuboid(b.half[0], b.half[1], b.half[2])
          .setTranslation(b.centre[0], b.centre[1], b.centre[2])
          .setCollisionGroups(STATIC_GROUPS)
          .setFriction(RAGDOLL_FRICTION)
      );
    }
    spec.figures.forEach((fig, f) => {
      const volume = fig.bodies.reduce((v, b) => v + capsulesOf(b).reduce((w, c) => w + capsuleVolume(c), 0), 0);
      const density = volume > 0 ? FIGURE_MASS_KG / volume : 1000;
      const own: RigidBody[] = [];
      const first = this.bodies.length;
      for (const b of fig.bodies) {
        const p = b.parent >= 0 && !b.slung ? fig.bodies[b.parent] : null;
        this.jointParent.push(p ? first + b.parent : -1);
        this.jointArm.push(p ? b.at[0] - p.at[0] : 0, p ? b.at[1] - p.at[1] : 0, p ? b.at[2] - p.at[2] : 0);
        const rb = world.createRigidBody(
          (b.stands ? R.RigidBodyDesc.fixed() : R.RigidBodyDesc.dynamic())
            .setTranslation(b.at[0], b.at[1], b.at[2])
            .setLinvel(b.linvel[0], b.linvel[1], b.linvel[2])
            .setAngvel({ x: b.angvel[0], y: b.angvel[1], z: b.angvel[2] })
        );
        for (const c of capsulesOf(b)) {
          world.createCollider(
            R.ColliderDesc.capsule(c.halfHeight, c.radius)
              .setTranslation(c.centre[0] - b.at[0], c.centre[1] - b.at[1], c.centre[2] - b.at[2])
              .setRotation({ x: c.rot[0], y: c.rot[1], z: c.rot[2], w: c.rot[3] })
              .setDensity(density)
              .setCollisionGroups(figureGroups(f))
              .setFriction(RAGDOLL_FRICTION)
              .setRestitution(RAGDOLL_RESTITUTION),
            rb
          );
        }
        own.push(rb);
        this.bodies.push(rb);
      }
      fig.bodies.forEach((b, i) => {
        if (b.parent < 0) return;
        const p = fig.bodies[b.parent];
        const a1 = { x: b.at[0] - p.at[0], y: b.at[1] - p.at[1], z: b.at[2] - p.at[2] };
        const a2 = { x: 0, y: 0, z: 0 };
        if (b.stands) return;
        if (b.slung) {
          // No limits and no tone: nothing holds it. The rope only keeps it by the man.
          world.createImpulseJoint(R.JointData.rope(Math.hypot(a1.x, a1.y, a1.z), a2, a2), own[b.parent], own[i], true).setContactsEnabled(false);
          return;
        }
        const data = b.hinge !== null
          ? R.JointData.revolute(a1, a2, { x: b.hinge[0], y: b.hinge[1], z: b.hinge[2] })
          : R.JointData.spherical(a1, a2);
        const joint = world.createImpulseJoint(data, own[b.parent], own[i], true);
        joint.setContactsEnabled(false);
        if (b.hinge !== null) (joint as RevoluteImpulseJoint).setLimits(...(b.bend ?? ([-HINGE_LIMIT_RAD, HINGE_LIMIT_RAD] as const)));
        else {
          if (b.ball) {
            const [x, y, z, w] = b.ball.axes;
            const [s, c] = [Math.sin(b.ball.turned / 2), Math.cos(b.ball.turned / 2)];
            joint.setFrameX1({ x, y, z, w });
            // The same axes turned about the first.
            joint.setFrameX2({ x: x * c + w * s, y: y * c + z * s, z: z * c - y * s, w: w * c - x * s });
          }
          const { rawSet, handle } = rawJoint(joint);
          this.ballAxes().forEach((axis, i) => rawSet.jointSetLimits(handle, axis, ...((i === 0 && b.ball?.bend) || ([-BALL_LIMIT_RAD, BALL_LIMIT_RAD] as const))));
        }
        // A knee: a hinge two bodies from the pelvis. An elbow has stops of its own too (GH-3171) and is left to the solver's rounds.
        if (b.hinge !== null && b.bend && b.parent >= 0 && fig.bodies[b.parent].parent === 0) this.knees.push({ thigh: first + b.parent, shin: first + i, axis: b.hinge, stops: b.bend, man: [first, first + fig.bodies.length], past: 0, held: false });
        this.tones.push({ joint, hinge: b.hinge !== null, held: [b.ball?.turned ?? 0, 0, 0] });
      });
    });
    this.bodyCount = this.bodies.length;
    this.cur = new Float64Array(this.bodyCount * POSE_STRIDE);
    this.readPose(this.cur);
    this.prev = this.cur.slice();
    this.applyTone();
  }

  /** Runs every step owed up to `simMs` (the presentation sim time), stopping at the freeze. Returns the steps run. */
  advanceTo(simMs: number): number {
    const want = Math.min(MAX_STEPS, stepsOwed(simMs, this.t0Ms));
    let ran = 0;
    while (!this.frozen && this.steps < want) {
      this.step();
      ran++;
    }
    return ran;
  }

  /**
   * The drawn pose at `simMs`, one step behind the simulation: the last two steps interpolated by how far `simMs` is
   * into the current one (a pure function of the sim time). After the freeze, the frozen pose.
   */
  poseAt(simMs: number, out: Float64Array): Float64Array {
    if (this.frozen || this.steps === 0) {
      out.set(this.cur);
      return out;
    }
    const into = (PHYSICS_STEPS_PER_TICK * (simMs - this.t0Ms)) / MS_PER_TICK - this.steps;
    const f = Math.min(1, Math.max(0, into));
    const a = this.prev;
    const b = this.cur;
    for (let k = 0; k < this.bodyCount; k++) {
      const o = k * POSE_STRIDE;
      for (let j = 0; j < 3; j++) out[o + j] = a[o + j] + (b[o + j] - a[o + j]) * f;
      const dot = a[o + 3] * b[o + 3] + a[o + 4] * b[o + 4] + a[o + 5] * b[o + 5] + a[o + 6] * b[o + 6];
      const s = dot < 0 ? -1 : 1;
      let n = 0;
      for (let j = 3; j < 7; j++) {
        out[o + j] = a[o + j] + (s * b[o + j] - a[o + j]) * f;
        n += out[o + j] * out[o + j];
      }
      n = Math.sqrt(n) || 1;
      for (let j = 3; j < 7; j++) out[o + j] /= n;
    }
    return out;
  }

  /** A copy of the latest stepped pose (the bits the determinism tests compare). */
  snapshot(): Float64Array {
    return this.cur.slice();
  }

  /** Frees the world (idempotent): at the freeze, or when the renderer is torn down. */
  dispose(): void {
    if (this.world !== null) {
      this.world.free();
      this.world = null;
    }
  }

  private step(): void {
    const world = this.world;
    if (world === null) return;
    this.applyRest();
    world.step();
    this.steps++;
    const t = this.prev;
    this.prev = this.cur;
    this.cur = t;
    this.readPose(this.cur);
    if (!this.sound()) {
      this.broke = true;
      this.frozen = true;
      this.dispose();
      return;
    }
    this.applyTone();
    this.holdKnees();
    let still = true;
    for (const b of this.bodies) {
      const v = b.linvel();
      const w = b.angvel();
      if (Math.hypot(v.x, v.y, v.z) >= FREEZE_LIN_M_S || Math.hypot(w.x, w.y, w.z) >= FREEZE_ANG_RAD_S) {
        still = false;
        break;
      }
    }
    this.quietSteps = still ? this.quietSteps + 1 : 0;
    if (this.quietSteps >= FREEZE_QUIET_STEPS || this.steps >= MAX_STEPS) {
      this.frozen = true;
      this.atLimit = this.quietSteps < FREEZE_QUIET_STEPS;
      this.prev = this.cur.slice();
      this.dispose();
    }
  }

  /** Gives the extra passes to a man whose knee has gone `KNEE_PAST_RAD` past a stop. Bodies start unturned, so a joint's angle is
   *  its shin's turn against its thigh's, about the hinge. */
  private holdKnees(): void {
    const p = this.cur;
    for (const k of this.knees) {
      if (k.held) continue;
      const a = k.thigh * POSE_STRIDE + 3;
      const b = k.shin * POSE_STRIDE + 3;
      const [ax, ay, az, aw, bx, by, bz, bw] = [p[a], p[a + 1], p[a + 2], p[a + 3], p[b], p[b + 1], p[b + 2], p[b + 3]];
      // conj(thigh) * shin
      const x = aw * bx - ax * bw - ay * bz + az * by;
      const y = aw * by + ax * bz - ay * bw - az * bx;
      const z = aw * bz - ax * by + ay * bx - az * bw;
      const w = aw * bw + ax * bx + ay * by + az * bz;
      const turn = 2 * Math.atan2((w < 0 ? -1 : 1) * (x * k.axis[0] + y * k.axis[1] + z * k.axis[2]), Math.abs(w));
      if (turn >= k.stops[0] - KNEE_PAST_RAD && turn <= k.stops[1] + KNEE_PAST_RAD) {
        k.past = 0;
        continue;
      }
      if (++k.past < KNEE_PAST_STEPS) continue;
      for (const other of this.knees) if (other.man[0] === k.man[0]) other.held = true;
      for (let i = k.man[0]; i < k.man[1]; i++) this.bodies[i].setAdditionalSolverIterations(KNEE_EXTRA_PASSES);
    }
  }

  /**
   * GH-3108: the guard. Every body is where a number can say, spins no faster than `GUARD_SPIN_RAD_S`, moved no faster than
   * `GUARD_SPEED_M_S` over the last step, is over the ground the incident was given (`over`), and is within `GUARD_GAP_M` of
   * the joint that holds it to its parent (the joint rides the parent: its arm, turned by the parent's rotation). A thing on a
   * rope has no joint to leave.
   */
  private sound(): boolean {
    const p = this.cur;
    const was = this.prev;
    const stride = (GUARD_SPEED_M_S * PHYSICS_STEP_MS) / 1000;
    const g = this.over;
    let fastest = 0;
    for (const b of this.bodies) {
      const w = b.angvel();
      const turn = Math.hypot(w.x, w.y, w.z);
      // A spin that is not a number is not under the bound either.
      fastest = turn > fastest || turn !== turn ? turn : fastest;
    }
    this.spin = fastest;
    if (!(fastest <= GUARD_SPIN_RAD_S)) return this.no('spin');
    for (let k = 0; k < this.bodyCount; k++) {
      const o = k * POSE_STRIDE;
      const x = p[o];
      const y = p[o + 1];
      const z = p[o + 2];
      if (!Number.isFinite(x + y + z + p[o + 3] + p[o + 4] + p[o + 5] + p[o + 6])) return this.no('place');
      if (Math.hypot(x - was[o], y - was[o + 1], z - was[o + 2]) > stride) return this.no('speed');
      const h = k * 3;
      if (x < g.x0 || x > g.x1 || z < g.z0 || z > g.z1 || y < g.floor) return this.no('ground');
      const j = this.jointParent[k];
      if (j < 0) continue;
      const q = j * POSE_STRIDE;
      // The arm turned by the parent's rotation: v + 2w(u x v) + 2u x (u x v), u the quaternion's vector part.
      const ux = p[q + 3];
      const uy = p[q + 4];
      const uz = p[q + 5];
      const w = p[q + 6];
      const vx = this.jointArm[h];
      const vy = this.jointArm[h + 1];
      const vz = this.jointArm[h + 2];
      const cx = uy * vz - uz * vy;
      const cy = uz * vx - ux * vz;
      const cz = ux * vy - uy * vx;
      const ax = vx + 2 * (w * cx + uy * cz - uz * cy);
      const ay = vy + 2 * (w * cy + uz * cx - ux * cz);
      const az = vz + 2 * (w * cz + ux * cy - uy * cx);
      if (Math.hypot(x - p[q] - ax, y - p[q + 1] - ay, z - p[q + 2] - az) > GUARD_GAP_M) return this.no('joint');
    }
    return true;
  }

  private no(cause: GuardCause): false {
    this.brokeBy = cause;
    return false;
  }

  private readPose(out: Float64Array): void {
    this.bodies.forEach((b, k) => {
      const p = b.translation();
      const q = b.rotation();
      const o = k * POSE_STRIDE;
      out[o] = p.x;
      out[o + 1] = p.y;
      out[o + 2] = p.z;
      out[o + 3] = q.x;
      out[o + 4] = q.y;
      out[o + 5] = q.z;
      out[o + 6] = q.w;
    });
  }

  private ballAxes(): number[] {
    const A = this.R.JointAxis;
    return [A.AngX, A.AngY, A.AngZ];
  }

  /** The damping that brings him to rest: when it begins, then written every step it rises. */
  private applyRest(): void {
    if (this.steps === REST_STEP) this.world!.integrationParameters.numSolverIterations = REST_SOLVER_ITERATIONS;
    if (this.restFrom < 0 && this.steps >= REST_STEP && (this.steps >= REST_LATEST_STEP || this.slow())) this.restFrom = this.steps;
    if (this.restFrom < 0) return;
    const into = this.steps - this.restFrom;
    if (into === 0 || into > REST_RAMP_STEPS) return;
    const part = into / REST_RAMP_STEPS;
    for (const b of this.bodies) {
      b.setLinearDamping(REST_DAMPING * part);
      b.setAngularDamping(REST_TURN_DAMPING * part);
    }
  }

  private slow(): boolean {
    return this.bodies.every((b) => {
      const v = b.linvel();
      return Math.hypot(v.x, v.y, v.z) < REST_SPEED_M_S;
    });
  }

  /** The decaying tone, written on step 0 and every step until it is gone (then once more, as nothing). */
  private applyTone(): void {
    if (this.steps > TONE_STEPS) return;
    const k = TONE_STIFFNESS * Math.max(0, 1 - this.steps / TONE_STEPS);
    const d = k > 0 ? TONE_DAMPING : TONE_GONE_DAMPING;
    const R = this.R;
    for (const t of this.tones) {
      if (t.hinge) {
        const j = t.joint as RevoluteImpulseJoint;
        j.configureMotorModel(R.MotorModel.AccelerationBased);
        j.configureMotorPosition(0, k, d);
      } else {
        // Rapier 0.21's JS `SphericalImpulseJoint` declares per-axis motors but its runtime class has none: the
        // joint set's own entry points are what the typed methods call.
        const { rawSet, handle } = rawJoint(t.joint);
        this.ballAxes().forEach((axis, i) => {
          rawSet.jointConfigureMotorModel(handle, axis, R.MotorModel.AccelerationBased);
          rawSet.jointConfigureMotorPosition(handle, axis, t.held[i], k, d);
        });
      }
    }
  }
}

interface RawJointSet {
  jointSetLimits(handle: number, axis: number, min: number, max: number): void;
  jointConfigureMotorModel(handle: number, axis: number, model: number): void;
  jointConfigureMotorPosition(handle: number, axis: number, target: number, stiffness: number, damping: number): void;
}

function rawJoint(j: ImpulseJoint): { rawSet: RawJointSet; handle: number } {
  return j as unknown as { rawSet: RawJointSet; handle: number };
}

/** FNV-1a (32-bit) over the bytes of a pose: a short, platform-independent name for its exact bits. */
export function poseDigest(pose: Float64Array): string {
  const bytes = new Uint8Array(pose.buffer, pose.byteOffset, pose.byteLength);
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}
