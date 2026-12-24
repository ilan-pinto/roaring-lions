/**
 * GH-3150: a dead man's joints stay loose until he lies still, and he does lie still.
 *
 * The muscle tone used to end as a motor of stiffness 0 and damping 0, which Rapier solves as a brake: 0.6 s after the death every
 * joint locked. He stiffened while he was still falling, and the locked joints then crept him over the ground until the 4 s limit
 * stopped him dead. And a rifle, a capsule, rolls for ever on level ground.
 *
 * Two bare figures say each of the two on its own; then every shipped rig, in the falls the game gives it.
 */
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { instantiateMeshUnit } from '../units/mesh-unit';
import { loadRapier, type Rapier } from './rapier';
import { buildFigures, groundPatch, rigFault } from './ragdoll-rig';
import { play } from './ragdoll-settle-lib';
import { skinnedFiles, type SkinnedFile } from './ragdoll-throw-lib';
import { MAX_STEPS, POSE_STRIDE, RagdollIncident, type RagdollBodySpec, type RagdollFigureSpec, type V3 } from './ragdoll-world';

let R: Rapier;
let files: SkinnedFile[];
beforeAll(async () => {
  R = await loadRapier();
  files = (await skinnedFiles()).files;
}, 120_000);

const flat = (y: number, half = 18): { vertices: Float32Array; indices: Uint32Array } => ({
  vertices: new Float32Array([-half, y, -half, half, y, -half, half, y, half, -half, y, half]),
  indices: new Uint32Array([0, 2, 1, 0, 3, 2]),
});
const rod = (parent: number, at: V3, up: number, hinge: V3 | null, angvel: V3, linvel: V3 = [0, 0, 0]): RagdollBodySpec => ({
  parent, at, hinge, angvel, linvel, capsule: { centre: [at[0], at[1] + up, at[2]], rot: [0, 0, 0, 1], halfHeight: 0.15, radius: 0.05 },
});
/** The pose after every step, the start first; the last one again once it is frozen. */
function run(figures: readonly RagdollFigureSpec[], ground = flat(0)): { poses: Float64Array[]; inc: RagdollIncident } {
  const inc = new RagdollIncident(R, { t0Ms: 0, figures, ground, boxes: [] });
  const poses = [inc.snapshot()];
  for (let k = 1; k <= MAX_STEPS; k++) {
    inc.advanceTo((k * 50) / 3 + 1e-3);
    poses.push(inc.snapshot());
  }
  return { poses, inc };
}
/** How far body `b` has turned against body `a` between two poses, degrees. */
function turned(from: Float64Array, to: Float64Array, a: number, b: number): number {
  const rel = (p: Float64Array): number[] => {
    const [ax, ay, az, aw] = p.slice(a * POSE_STRIDE + 3, a * POSE_STRIDE + 7);
    const [bx, by, bz, bw] = p.slice(b * POSE_STRIDE + 3, b * POSE_STRIDE + 7);
    return [aw * bx - ax * bw - ay * bz + az * by, aw * by - ay * bw - az * bx + ax * bz, aw * bz - az * bw - ax * by + ay * bx, aw * bw + ax * bx + ay * by + az * bz];
  };
  const [u, v] = [rel(from), rel(to)];
  return (2 * Math.acos(Math.min(1, Math.abs(u.reduce((s, x, i) => s + x * v[i], 0)))) * 180) / Math.PI;
}
const median = (v: number[]): number => v.sort((x, y) => x - y)[v.length >> 1];

describe('the joints (GH-3150)', () => {
  it.each([['a hinge', [0, 0, 1] as V3], ['a ball joint', null]])('%s goes on turning after the tone is gone: it is loose, not locked', (_name, hinge) => {
    // Two rods in mid-air, bending at the joint between them.
    const { poses } = run([{ bodies: [rod(-1, [0, 0, 0], -0.2, null, [0, 0, -5]), rod(0, [0, 0, 0], 0.2, hinge, [0, 0, 5])] }], flat(-30));
    const [before, after] = [turned(poses[30], poses[36], 0, 1), turned(poses[80], poses[86], 0, 1)];
    expect(before).toBeGreaterThan(0.5);
    expect(after).toBeGreaterThan(before * 0.5);
  });

  it('a rolling rifle comes to rest, and the world is given back before the limit', () => {
    // On its side, rolling along x at 0.6 m/s.
    const s = Math.SQRT1_2;
    const rifle: RagdollBodySpec = { parent: -1, at: [0, 0.05, 0], hinge: null, linvel: [0.6, 0, 0], angvel: [0, 0, -12], capsule: { centre: [0, 0.05, 0], rot: [s, 0, 0, s], halfHeight: 0.4, radius: 0.05 } };
    const { inc } = run([{ bodies: [rifle] }]);
    expect(inc.atLimit).toBe(false);
  });

  it('nothing holds a man back while he falls: a dropped rod is in free fall at 1.5 s, and at 2 s if it is still falling; then it is braked', () => {
    const { poses } = run([{ bodies: [rod(-1, [0, 0, 0], 0, null, [0, 0, 1])] }], flat(-60));
    for (const s of [1.5, 2]) expect(Math.abs(poses[s * 60][1] + 0.5 * 9.81 * s * s), `${s} s`).toBeLessThan(0.25);
    // Metres a second at 3.25 s: 32 if nothing braked it.
    const falls = (poses[192][1] - poses[198][1]) * 10;
    expect(falls).toBeLessThan(2);
    expect(falls, 'slowed, not stopped').toBeGreaterThan(0.5);
  });
});

/** Where the far end of a body's first capsule is in `pose`, metres. */
function farEnd(b: RagdollBodySpec, pose: Float64Array, o: number): THREE.Vector3 {
  const c = b.capsule;
  const arm = new THREE.Vector3(...c.centre).sub(new THREE.Vector3(...b.at));
  const along = new THREE.Vector3(0, c.halfHeight + c.radius, 0).applyQuaternion(new THREE.Quaternion(...c.rot));
  arm.add(arm.dot(along) < 0 ? along.negate() : along).applyQuaternion(new THREE.Quaternion(pose[o + 3], pose[o + 4], pose[o + 5], pose[o + 6]));
  return arm.add(new THREE.Vector3(pose[o], pose[o + 1], pose[o + 2]));
}

describe('every rig, falling (GH-3150)', () => {
  // The median, so a rare bad death passes: the medics' `med_b` pinned, 1 death of 445 in the renderer, shakes an arm to the limit.
  it('no team trembles in its usual death: in the last second the median one\'s farthest-travelling part goes under 15 cm, there and back', () => {
    const read: string[] = [];
    const limit = { deaths: 0, moving: 0 };
    for (const { file, template, clips } of files) {
      if (rigFault(instantiateMeshUnit(template, file).root) !== null || clips.length === 0) continue;
      const paths: number[] = [];
      for (let k = 0; k < 16; k++) {
        const e = instantiateMeshUnit(template, file);
        play(e, clips[k % clips.length], 0.2);
        const bearing = 0.3 + (k * Math.PI) / 8;
        const { figures } = buildFigures(e, template, { x: 0, y: 0, z: 0, yaw: 0.7 }, { entityId: 9 + k, deathTick: 40, away: [Math.cos(bearing), Math.sin(bearing)] });
        if (figures.length === 0) continue;
        const { poses, inc } = run(figures, groundPatch(0, 0, () => 0));
        limit.deaths++;
        if (inc.atLimit) limit.moving++;
        const bodies = figures.flatMap((f) => f.bodies);
        paths.push(1000 * Math.max(...bodies.map((b, i) => {
          let went = 0;
          for (let s = 180; s < 240; s++) went += farEnd(b, poses[s], i * POSE_STRIDE).distanceTo(farEnd(b, poses[s + 1], i * POSE_STRIDE));
          return went;
        })));
      }
      read.push(file);
      expect.soft(median(paths), `${file}, mm`).toBeLessThan(150);
    }
    expect(read.length).toBeGreaterThanOrEqual(23);
    // GH-3171: and few are still moving when the limit stops them. Read 24 Dec: 96 of 360; 165 with the solver's rounds left at 4.
    expect(limit.moving / limit.deaths, `${limit.moving} of ${limit.deaths} at the limit`).toBeLessThan(0.36);
  }, 120_000);

  it('his joints still give between 0.65 and 1 s, and in the last second he lies still', () => {
    const joints: number[] = [];
    const creep: number[] = [];
    let rigs = 0;
    for (const { file, template, clips } of files) {
      if (rigFault(instantiateMeshUnit(template, file).root) !== null || clips.length === 0) continue;
      rigs++;
      for (let k = 0; k < 4; k++) {
        const e = instantiateMeshUnit(template, file);
        play(e, clips[k % clips.length], 0.2);
        const bearing = 0.3 + (k * Math.PI) / 2;
        const { figures } = buildFigures(e, template, { x: 0, y: 0, z: 0, yaw: 0.7 }, { entityId: 9 + k, deathTick: 40, away: [Math.cos(bearing), Math.sin(bearing)] });
        if (figures.length === 0) continue;
        const { poses } = run(figures, groundPatch(0, 0, () => 0));
        let o = 0;
        let worst = 0;
        for (const f of figures) {
          f.bodies.forEach((b, i) => {
            const at = (o + i) * POSE_STRIDE;
            if (b.parent >= 0 && !b.slung) joints.push(turned(poses[39], poses[60], o + b.parent, o + i));
            worst = Math.max(worst, Math.hypot(poses[240][at] - poses[180][at], poses[240][at + 1] - poses[180][at + 1], poses[240][at + 2] - poses[180][at + 2]));
          });
          o += f.bodies.length;
        }
        creep.push(worst * 1000);
      }
    }
    expect(rigs).toBeGreaterThanOrEqual(23);
    expect(creep.length).toBeGreaterThan(80);
    // Read 24 Dec: 47 degrees and under 1 mm. With the joints locking and nothing damped, 9 degrees and 75 mm.
    expect(median(joints), 'the median joint, degrees').toBeGreaterThan(25);
    expect(median(creep), 'the median death: its farthest body, mm').toBeLessThan(15);
  }, 60_000);
});
