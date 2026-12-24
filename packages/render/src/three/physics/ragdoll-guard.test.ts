/**
 * GH-3108: the incident's guard (`RagdollIncident.broke`). A falling body turns and moves like a body, stays on its joint and
 * stays over the ground it was given; an incident whose bodies do not is ended, and its death carries on by its clip. Two halves:
 *
 * - no death of a rig the ragdolls can carry ever trips it, with room to spare: every skinned file under `art/meshes` that
 *   `rigFault` passes, 48 deaths each (8 bearings, standing and walking, the default push and the strongest one `munitions.json`
 *   ships, then 16 of a squad down to its last man);
 * - every death of a rig that flies apart does: the four civilian files as shipped, their bodies 1.5 mm thick (GH-3106), all
 *   192 deaths; and each of the four bounds on a body made to break that one alone.
 *
 *   RAGDOLL_GUARD=<file> pnpm exec vitest run packages/render/src/three/physics/ragdoll-guard.test.ts
 *
 * writes each file's worst reading.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { instantiateMeshUnit } from '../units/mesh-unit';
import { METRES_PER_TILE } from '../units/squad-motion';
import { loadRapier, type Rapier } from './rapier';
import { PATCH_HALF_TILES, groundPatch, rigFault } from './ragdoll-rig';
import {
  GUARD_GAP_M, GUARD_REACH_M, GUARD_SPEED_M_S, GUARD_SPIN_RAD_S, PHYSICS_STEP_MS, RagdollIncident,
  type RagdollBodySpec, type RagdollFigureSpec, type V3,
} from './ragdoll-world';
import { figuresOf, skinnedFiles, thrown, type SkinnedFile, type Thrown } from './ragdoll-throw-lib';
import type { Death } from './ragdoll-settle-lib';

const OUT = process.env.RAGDOLL_GUARD;

interface PushJson {
  readonly horizontal_m_s: number;
  readonly up_m_s: number;
}
// Read as a file: `render` does not depend on `@lions/data`.
const munitions = JSON.parse(readFileSync(new URL('../../../../../data/vfx/munitions.json', import.meta.url), 'utf8')) as {
  classes: Record<string, { ragdoll_push?: PushJson }>;
};
const STRONGEST = Object.values(munitions.classes)
  .flatMap((c) => (c.ragdoll_push ? [c.ragdoll_push] : []))
  .reduce((a, b) => (b.horizontal_m_s > a.horizontal_m_s ? b : a));

/** 48 deaths of a file with both clips: 8 bearings x its clips x the two pushes, then 16 more of the last man alone. */
function deathsOf(f: SkinnedFile): Death[] {
  const pushes = [undefined, { horizontalMS: STRONGEST.horizontal_m_s, upMS: STRONGEST.up_m_s }];
  const out: Death[] = [];
  let id = 3;
  for (let b = 0; b < 8; b++) for (const clip of f.clips) for (const push of pushes) out.push({ entityId: id++, clip, bearing: (b * Math.PI) / 4 + 0.2, push });
  for (let b = 0; b < 4; b++) for (const clip of f.clips) for (const push of pushes) out.push({ entityId: id++, clip, bearing: (b * Math.PI) / 2 + 1.1, push, left: 1 });
  return out;
}

let R: Rapier;
let files: SkinnedFile[];
beforeAll(async () => {
  R = await loadRapier();
  files = (await skinnedFiles()).files;
}, 120_000);

const fit = (f: SkinnedFile): boolean => rigFault(instantiateMeshUnit(f.template, f.file).root) === null;
const worst = (all: readonly Thrown[], key: 'gapM' | 'speedMS' | 'reachM' | 'spinRadS'): number => Math.max(...all.map((t) => t[key]));

describe('GH-3108: a rig the ragdolls can carry never trips the guard', () => {
  it('the reach bound is the edge of the ground an incident is given', () => {
    expect(GUARD_REACH_M).toBe(PATCH_HALF_TILES * METRES_PER_TILE);
  });

  it('every fit file, 48 deaths: none ended; spin, speed and joints under a third of their bounds, and on the patch', () => {
    const table: string[] = [];
    let read = 0;
    let deaths = 0;
    for (const f of files.filter(fit)) {
      // A figure with neither clip never dies standing (the two wounded men lie where they are): nothing to throw.
      if (f.clips.length === 0) continue;
      const all = deathsOf(f).map((d) => thrown(R, figuresOf(f.template, f.file, d)));
      const spin = worst(all, 'spinRadS');
      const speed = worst(all, 'speedMS');
      const gap = worst(all, 'gapM');
      const reach = worst(all, 'reachM');
      table.push(
        `${f.file}: deaths ${all.length} spin ${spin.toFixed(0)} rad/s speed ${speed.toFixed(1)} m/s gap ${gap.toFixed(3)} m reach ${reach.toFixed(2)} m ` +
          `ended ${all.filter((t) => t.broke).length}`
      );
      if (OUT) writeFileSync(OUT, `${table.join('\n')}\n`);
      expect.soft(all.filter((t) => t.broke).length, f.file).toBe(0);
      // Read 24 Dec, the worst of 23 files: 234 rad/s (the Digger Crew), 14.4 m/s, 0.22 m (the Charge Squad) and 9.65 m.
      expect.soft(spin, `${f.file} spin`).toBeLessThan(GUARD_SPIN_RAD_S / 3);
      expect.soft(speed, `${f.file} speed`).toBeLessThan(GUARD_SPEED_M_S / 3);
      expect.soft(gap, `${f.file} gap`).toBeLessThan(GUARD_GAP_M / 3);
      expect.soft(reach, `${f.file} reach`).toBeLessThan(GUARD_REACH_M - 1);
      read++;
      deaths += all.length;
    }
    // Every soldier's rig on the disk: a walk that found none would pass every line above.
    expect(read).toBeGreaterThanOrEqual(23);
    expect(deaths).toBeGreaterThanOrEqual(23 * 48);
  }, 900_000);
});

describe('GH-3108: a rig that flies apart always does', () => {
  it('the four civilian files as shipped: every one of 192 deaths is ended, most within a second', () => {
    const civilians = files.filter((f) => f.file.startsWith('civilians/'));
    expect(civilians).toHaveLength(4);
    const table: string[] = [];
    const read = civilians.map((f) => {
      const all = deathsOf(f).map((d) => thrown(R, figuresOf(f.template, f.file, d)));
      const steps = all.filter((t) => t.broke).map((t) => t.steps).sort((x, y) => x - y);
      table.push(`${f.file}: deaths ${all.length} ended ${steps.length} at step ${steps[0]}..${steps[steps.length - 1]}, median ${steps[steps.length >> 1]}`);
      return { file: f.file, all, steps };
    });
    if (OUT) writeFileSync(`${OUT}.civilians`, `${table.join('\n')}\n`);
    for (const { file, all, steps } of read) {
      expect(all.length, file).toBe(48);
      expect(steps.length, file).toBe(48);
      // Read 24 Dec: the last death of a file is ended at step 69 to 120 (2 s), its median death at 48 to 58 (0.8 to 1 s).
      expect(steps[steps.length - 1], file).toBeLessThanOrEqual(150);
      expect(steps[steps.length >> 1], file).toBeLessThan(70);
    }
  }, 300_000);

  /** One free capsule, standing 1 m up, thrown at `v`. */
  const body = (v: V3, extra: Partial<RagdollBodySpec> = {}): RagdollBodySpec => ({
    parent: -1, at: [30, 1, 30], capsule: { centre: [30, 1, 30], rot: [0, 0, 0, 1], halfHeight: 0.2, radius: 0.1 }, hinge: null, linvel: v, angvel: [0, 0, 0], ...extra,
  });
  const run = (figures: RagdollFigureSpec[]): RagdollIncident => {
    const inc = new RagdollIncident(R, { t0Ms: 0, figures, ground: groundPatch(10, 10, () => 0), boxes: [] });
    inc.advanceTo(5_000);
    return inc;
  };

  it('a body that only falls is left alone', () => {
    const inc = run([{ bodies: [body([1, 0.4, 0])] }]);
    expect(inc.broke).toBe(false);
    expect(inc.frozen).toBe(true);
  });

  it('spin alone: a body that reports turning at 2,000 rad/s is ended on that step; at 300, more than any sound one does, it is not', () => {
    // No throw makes a free body turn that fast: one thrown turning at 20,000 rad/s reads 47 after a step (the library holds it).
    // Only a joint solved wrong gets past that, so the body's own report is what is set here.
    const told = (radS: number): RagdollIncident => {
      const inc = new RagdollIncident(R, { t0Ms: 0, figures: [{ bodies: [body([0, 0, 0])] }], ground: groundPatch(10, 10, () => 0), boxes: [] });
      (inc as unknown as { bodies: { angvel: () => { x: number; y: number; z: number } }[] }).bodies[0].angvel = () => ({ x: 0, y: radS, z: 0 });
      inc.advanceTo(PHYSICS_STEP_MS + 0.001);
      return inc;
    };
    const fast = told(2000);
    expect(fast.broke).toBe(true);
    expect(fast.steps).toBe(1);
    expect(fast.spin).toBe(2000);
    const sound = told(300);
    expect(sound.broke).toBe(false);
    sound.dispose();
    expect(told(Number.NaN).broke).toBe(true);
    expect(300).toBeLessThan(GUARD_SPIN_RAD_S);
  });

  it('speed alone: a body thrown at 100 m/s is ended on its first step', () => {
    const inc = run([{ bodies: [body([100, 0, 0])] }]);
    expect(inc.broke).toBe(true);
    expect(inc.steps).toBe(1);
  });

  it('reach alone: a body lobbed at 45 m/s, under the speed bound, is ended as it passes 18 m', () => {
    const inc = run([{ bodies: [body([45, 12, 0])] }]);
    expect(inc.broke).toBe(true);
    // 18 m at 45 m/s is 0.4 s: 24 steps. Not the first step, so not the speed bound.
    expect(inc.steps).toBeGreaterThan(20);
    expect(inc.steps).toBeLessThan(30);
    expect(Math.hypot(45, 12)).toBeLessThan(GUARD_SPEED_M_S);
  });

  it('a joint alone: a body whose joint sits 3 m from where it is, is ended at once; the same body on a rope is not', () => {
    // The parent stands still; the child is 3 m from the joint it is said to hang on, by a spec that says where each one is.
    const parent = body([0, 0, 0]);
    const child = body([0, 0, 0], { parent: 0, at: [33, 1, 30], capsule: { centre: [33, 1, 30], rot: [0, 0, 0, 1], halfHeight: 0.2, radius: 0.1 } });
    // A joint built 3 m long holds: nothing is apart. So the incident is told the joint is at the parent, and stepped once.
    const inc = new RagdollIncident(R, { t0Ms: 0, figures: [{ bodies: [parent, child] }], ground: groundPatch(10, 10, () => 0), boxes: [] });
    (inc as unknown as { jointArm: number[] }).jointArm.fill(0);
    inc.advanceTo(PHYSICS_STEP_MS + 0.001);
    expect(inc.broke).toBe(true);
    expect(inc.steps).toBe(1);
    const roped = new RagdollIncident(R, {
      t0Ms: 0, figures: [{ bodies: [parent, { ...child, slung: true }] }], ground: groundPatch(10, 10, () => 0), boxes: [],
    });
    (roped as unknown as { jointArm: number[] }).jointArm.fill(0);
    roped.advanceTo(PHYSICS_STEP_MS + 0.001);
    expect(roped.broke).toBe(false);
    roped.dispose();
  });

  it('an ended incident steps no more and frees its world', () => {
    const inc = run([{ bodies: [body([100, 0, 0])] }]);
    const at = inc.steps;
    expect(inc.advanceTo(60_000)).toBe(0);
    expect(inc.steps).toBe(at);
    expect((inc as unknown as { world: unknown }).world).toBeNull();
  });
});
