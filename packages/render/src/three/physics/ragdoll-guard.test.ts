/**
 * GH-3108: the incident's guard (`RagdollIncident.broke`). A falling body turns and moves like a body, stays on its joint and
 * stays over the ground it was given; an incident whose bodies do not is ended, and its death carries on by its clip. Two halves:
 *
 * - no death of a rig the ragdolls can carry ever trips it, with room to spare: every skinned file under `art/meshes` that
 *   `rigFault` passes, 48 deaths each (8 bearings, standing and walking, the default push and the strongest one `munitions.json`
 *   ships, then 16 of a squad down to its last man), and again against a wall, in a yard, on a slope and at a terrace;
 * - every death of a rig that flies apart does: the four civilian files as shipped, their bodies 1.5 mm thick (GH-3106), all
 *   192 deaths; and each of the bounds on a body made to break that one alone.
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
import { CARRIED_MAX_M_S, PATCH_HALF_TILES, groundPatch, rigFault } from './ragdoll-rig';

/** The patch an incident is given reaches this far each way from the unit's place, metres. */
const PATCH_HALF_M = PATCH_HALF_TILES * METRES_PER_TILE;
import {
  GUARD_DROP_M, GUARD_GAP_M, GUARD_SPEED_M_S, GUARD_SPIN_RAD_S, MAX_STEPS, PHYSICS_STEP_MS, RagdollIncident,
  type RagdollBodySpec, type RagdollFigureSpec, type StaticBox, type V3,
} from './ragdoll-world';
import { THROWN_AT, boneNamesOf, figuresOf, skinnedFiles, thrown, type SkinnedFile, type ThrowScene, type Thrown } from './ragdoll-throw-lib';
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
const lowest = (all: readonly Thrown[]): number => Math.min(...all.map((t) => t.lowM));
/** One line of the margin table (`RAGDOLL_GUARD=<file>` writes it): the worst of `all` against each bound. */
const margin = (name: string, all: readonly Thrown[]): string =>
  `${name}: deaths ${all.length} spin ${worst(all, 'spinRadS').toFixed(0)} rad/s speed ${worst(all, 'speedMS').toFixed(1)} m/s ` +
  `gap ${worst(all, 'gapM').toFixed(3)} m reach ${worst(all, 'reachM').toFixed(2)} m low ${lowest(all).toFixed(2)} m ended ${all.filter((t) => t.broke).length}`;
/** The rigs of men who stand or walk. The two wounded men's rigs pass the fit test and are never ragdolls: a wounded man's
 *  death starts already down (`settling`), which the renderer does not offer (`ThreeRenderer.ragdollOffer`). */
const standing = (f: SkinnedFile): boolean => f.clips.length > 0;

describe('GH-3108: a rig the ragdolls can carry never trips the guard', () => {
  it('every fit file, 48 deaths: none ended; spin and speed under a third of their bounds, joints under half, and on the patch', () => {
    const table: string[] = [];
    let read = 0;
    let deaths = 0;
    // A walk that dropped a rig would pass every line below: the ones left out are the two wounded men's, by name.
    expect(files.filter(fit).filter((f) => !standing(f)).map((f) => f.file)).toEqual(['wounded_kdf.glb', 'wounded_sarim.glb']);
    for (const f of files.filter(fit).filter(standing)) {
      const all = deathsOf(f).map((d) => thrown(R, figuresOf(f.template, f.file, d)));
      const spin = worst(all, 'spinRadS');
      const speed = worst(all, 'speedMS');
      const gap = worst(all, 'gapM');
      const reach = worst(all, 'reachM');
      table.push(margin(f.file, all));
      if (OUT) writeFileSync(OUT, `${table.join('\n')}\n`);
      expect.soft(all.filter((t) => t.broke).length, f.file).toBe(0);
      // Read 24 Dec, the worst of 23 files: 201 rad/s (the Yahalom Squad), 15.2 m/s, 0.14 m (the Grenadiers) and 10.13 m.
      // The joint bound is 3.5 times that worst, so its line here is a half, not a third.
      expect.soft(spin, `${f.file} spin`).toBeLessThan(GUARD_SPIN_RAD_S / 3);
      // One named exception (the factory manager, 24 Dec): since GH-3169's hips, the Anti-Tank gunner's carbine (GH-2955's art),
      // `at_fire_weapon`, swings on its rope at 20.4 m/s under the strongest push. The guard ends a fall at 60. Every other body
      // keeps the line, the launcher and the spotter's carbine too.
      if (f.file !== 'at_team.glb') expect.soft(speed, `${f.file} speed`).toBeLessThan(GUARD_SPEED_M_S / 3);
      else {
        let carbine = 0;
        let others = 0;
        deathsOf(f).forEach((d, k) => {
          const names = boneNamesOf(f.template, f.file, d);
          all[k].bodyMS.forEach((v, i) => {
            if (names[i] === 'at_fire_weapon') carbine = Math.max(carbine, v);
            else others = Math.max(others, v);
          });
        });
        expect.soft(others, `${f.file} speed`).toBeLessThan(GUARD_SPEED_M_S / 3);
        expect.soft(carbine, 'the gunner\'s carbine').toBeLessThan(22);
        expect.soft(carbine, 'the at_team exception is spent: delete it').toBeGreaterThanOrEqual(GUARD_SPEED_M_S / 3);
      }
      expect.soft(gap, `${f.file} gap`).toBeLessThan(GUARD_GAP_M / 2);
      // GH-3130: and no joint is seen to open. At 0.18 m a limb is 7 px off at zoom 2.5, for one step (17 ms). The Charge Squad's trunk came
      // 0.20 m apart while the joints locked in the fall (GH-3150).
      expect.soft(gap, `${f.file} joint seen open`).toBeLessThan(0.18);
      // From where its figure stood, which is within a tile of the patch's centre: a third of the patch to spare.
      expect.soft(reach, `${f.file} reach`).toBeLessThan(PATCH_HALF_M - 6);
      expect.soft(Math.min(...all.map((t) => t.lowM)), `${f.file} low`).toBeGreaterThan(-GUARD_DROP_M / 3);
      read++;
      deaths += all.length;
    }
    // Every soldier's rig on the disk: a walk that found none would pass every line above.
    // 23 today. An exact count on purpose: a new rig is one more row to read before this passes again.
    expect(read).toBe(23);
    expect(deaths).toBeGreaterThanOrEqual(23 * 48);
  }, 900_000);
});

describe('GH-3108: nor where the ground is not flat and open', () => {
  const cx = THROWN_AT.x * METRES_PER_TILE;
  const cz = THROWN_AT.z * METRES_PER_TILE;
  /** A wall 3 m high, its centre `dx`, `dz` metres from where the figures stand. */
  const wall = (dx: number, dz: number, hx: number, hz: number): StaticBox => ({ centre: [cx + dx, 1.5, cz + dz], half: [hx, 1.5, hz] });
  const SCENES: readonly (readonly [string, ThrowScene])[] = [
    ['a wall 1.5 m to one side', { boxes: [wall(1.8, 0, 0.3, 6)] }],
    ['a yard 5 m across', { boxes: [wall(2.8, 0, 0.3, 3), wall(-2.8, 0, 0.3, 3), wall(0, 2.8, 3, 0.3), wall(0, -2.8, 3, 0.3)] }],
    // One elevation level a tile, the steepest ground a map draws as a slope.
    ['a 25% slope down the way they run', { groundAt: (x, z) => -0.255 * ((x - THROWN_AT.x) * Math.cos(0.7) - (z - THROWN_AT.z) * Math.sin(0.7)) }],
    ['a 25% slope', { groundAt: (x) => 0.255 * (x - THROWN_AT.x) }],
    ['a terrace one level up, a tile away', { groundAt: (x) => (x > THROWN_AT.x + 1 ? 0.255 : 0) }],
  ];

  for (const [name, scene] of SCENES) {
    it(`${name}: every fit file thrown 24 ways by the strongest push, a third of them running, none ended`, () => {
      const push = { horizontalMS: STRONGEST.horizontal_m_s, upMS: STRONGEST.up_m_s };
      const all: Thrown[] = [];
      for (const f of files.filter(fit)) {
        let id = 3;
        for (let b = 0; b < 8; b++) for (const clip of f.clips) all.push(thrown(R, figuresOf(f.template, f.file, { entityId: id++, clip, bearing: (b * Math.PI) / 4 + 0.2, push }), false, scene));
        // GH-3153: and caught by it on the run, at the most a man carries.
        for (let b = 0; b < 8; b++) if (f.clips.includes('move')) all.push(thrown(R, figuresOf(f.template, f.file, { entityId: id++, clip: 'move', bearing: (b * Math.PI) / 4 - 0.7, push, walkMS: CARRIED_MAX_M_S }), false, scene));
      }
      if (OUT) writeFileSync(`${OUT}.${name.replace(/[^a-z0-9]+/gi, '-')}`, `${margin(name, all)}\n`);
      expect(all.length).toBeGreaterThanOrEqual(23 * 24);
      expect(all.filter((t) => t.broke).length).toBe(0);
      // Read 24 Dec, the worst of the five: 229 rad/s (the yard), 0.22 m (the slope), 15.5 m (down the way they run) and 19.9 m/s (a
      // running man in the yard).
      expect(worst(all, 'spinRadS')).toBeLessThan(GUARD_SPIN_RAD_S * 0.6);
      expect(worst(all, 'speedMS')).toBeLessThan(GUARD_SPEED_M_S * 0.4);
      expect(worst(all, 'gapM')).toBeLessThan(GUARD_GAP_M * 0.6);
      expect(worst(all, 'reachM')).toBeLessThan(PATCH_HALF_M - 2);
      // Under the ground it STARTED on (the slope falls 4.6 m to the patch's edge, and a body may follow it down).
      expect(Math.min(...all.map((t) => t.lowM))).toBeGreaterThan(-4);
    }, 300_000);
  }
});

describe('GH-3108: a rig that flies apart always does', () => {
  it('the four civilian files as shipped: 191 of 192 deaths are ended, most within a second', () => {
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
      // One of the child's is not: since GH-3150 her joints no longer lock, and it was the locking that threw her. (No civilian is a
      // ragdoll in the game: `rigFault` refuses them.)
      expect(steps.length, file).toBeGreaterThanOrEqual(file.includes('child') ? 47 : 48);
      // The median death is ended within a second or so, and the last one by the guard, not by the last step (step 83, the child).
      expect(steps[steps.length - 1], file).toBeLessThan(MAX_STEPS);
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

  it('a freeze says which it was: a box set down comes to rest; a body lobbed 46 m up is still in the air when the 4 s run out', () => {
    // A flat slab lying on the ground: nothing to roll.
    const slab = body([0, 0, 0], { at: [30, 0.06, 30], capsule: { centre: [30, 0.06, 30], rot: [0, 0, 0.7071068, 0.7071068], halfHeight: 0.2, radius: 0.05 } });
    const rested = run([{ bodies: [slab] }]);
    expect(rested.frozen).toBe(true);
    expect(rested.steps).toBeLessThan(MAX_STEPS);
    expect(rested.atLimit).toBe(false);
    const lobbed = run([{ bodies: [body([0, 30, 0])] }]);
    expect(lobbed.broke).toBe(false);
    expect(lobbed.frozen).toBe(true);
    expect(lobbed.steps).toBe(MAX_STEPS);
    expect(lobbed.atLimit).toBe(true);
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
    expect(fast.brokeBy).toBe('spin');
    const sound = told(300);
    expect(sound.broke).toBe(false);
    // No question failed, so none is named.
    expect(sound.brokeBy).toBeNull();
    sound.dispose();
    // A spin that is not a number is asked first, so it is put down to spin.
    const lost = told(Number.NaN);
    expect(lost.broke).toBe(true);
    expect(lost.brokeBy).toBe('spin');
    expect(300).toBeLessThan(GUARD_SPIN_RAD_S);
  });

  it('speed alone: a body thrown at 100 m/s is ended on its first step', () => {
    const inc = run([{ bodies: [body([100, 0, 0])] }]);
    expect(inc.broke).toBe(true);
    expect(inc.steps).toBe(1);
    expect(inc.brokeBy).toBe('speed');
  });

  it('the ground alone: a body lobbed at 45 m/s, under the speed bound, is ended as it passes the patch\'s edge, 18 m out', () => {
    const inc = run([{ bodies: [body([45, 12, 0])] }]);
    expect(inc.broke).toBe(true);
    // 18 m at 45 m/s is 0.4 s, 24 steps: it is ON the edge then and past it a step later. Not the first step, so not the
    // speed bound.
    const edge = (steps: number): boolean => steps === 24 || steps === 25;
    expect(edge(inc.steps)).toBe(true);
    expect(inc.brokeBy).toBe('ground');
    expect(Math.hypot(45, 12)).toBeLessThan(GUARD_SPEED_M_S);
    // And the other three edges.
    for (const v of [[-45, 12, 0], [0, 12, 45], [0, 12, -45]] as const) {
      const other = run([{ bodies: [body(v)] }]);
      expect(other.broke).toBe(true);
      expect(edge(other.steps)).toBe(true);
    }
  });

  it('the ground alone, a body at a time: of two figures, the second one\'s second body leaving ends the incident; standing 15 m apart does not', () => {
    const still = (x: number): RagdollBodySpec => body([0, 0, 0], { at: [x, 1, 30], capsule: { centre: [x, 1, 30], rot: [0, 0, 0, 1], halfHeight: 0.2, radius: 0.1 } });
    // Two men 15 m apart, both on the patch: where a figure stands against another is nothing the guard asks about.
    const apart = run([{ bodies: [still(22), still(23)] }, { bodies: [still(37), still(38)] }]);
    expect(apart.broke).toBe(false);
    // The last body of the last figure is thrown off the patch; every other body stands.
    const leaver: RagdollBodySpec = { ...still(38), linvel: [45, 12, 0] };
    const left = run([{ bodies: [still(22), still(23)] }, { bodies: [still(37), leaver] }]);
    expect(left.broke).toBe(true);
    expect(left.steps).toBeGreaterThan(5);
    expect(left.steps).toBeLessThan(30);
  });

  it('the ground alone: a body that falls through it is ended 3 m under its lowest point', () => {
    // A patch with a hole where the body stands: no triangles at all, only the far corner's.
    const far = groundPatch(10, 10, () => 0);
    const inc = new RagdollIncident(R, { t0Ms: 0, figures: [{ bodies: [body([0, 0, 0])] }], ground: { vertices: far.vertices, indices: far.indices.slice(0, 6) }, boxes: [] });
    inc.advanceTo(5_000);
    expect(inc.broke).toBe(true);
    // 1 m up, 3 m under: 4 m of free fall is 0.9 s, 54 steps.
    expect(inc.steps).toBeGreaterThan(50);
    expect(inc.steps).toBeLessThan(60);
    expect(inc.brokeBy).toBe('ground');
    expect(GUARD_DROP_M).toBe(3);
  });

  it('a place that is not a number: a body whose position reads NaN, its spin sound, is ended on that step', () => {
    const inc = new RagdollIncident(R, { t0Ms: 0, figures: [{ bodies: [body([0, 0, 0])] }], ground: groundPatch(10, 10, () => 0), boxes: [] });
    const b = (inc as unknown as { bodies: { translation: () => { x: number; y: number; z: number } }[] }).bodies[0];
    b.translation = () => ({ x: Number.NaN, y: 1, z: 30 });
    inc.advanceTo(PHYSICS_STEP_MS + 0.001);
    expect(inc.broke).toBe(true);
    expect(inc.steps).toBe(1);
    expect(inc.spin).toBeLessThan(1);
    expect(inc.brokeBy).toBe('place');
  });

  it('a joint alone: a body 0.7 m from the joint that holds it is ended at once, at 0.4 m it is not; nor is one on a rope 3 m off', () => {
    // The parent stands still and the child is `dx` metres from it. A joint built that long holds, and nothing is apart: so
    // the incident is told the joint sits AT the parent, and stepped once.
    const apart = (dx: number, slung = false): RagdollIncident => {
      const parent = body([0, 0, 0]);
      const at: V3 = [30 + dx, 1, 30];
      const child = body([0, 0, 0], { parent: 0, at, capsule: { centre: at, rot: [0, 0, 0, 1], halfHeight: 0.2, radius: 0.1 }, slung });
      const inc = new RagdollIncident(R, { t0Ms: 0, figures: [{ bodies: [parent, child] }], ground: groundPatch(10, 10, () => 0), boxes: [] });
      (inc as unknown as { jointArm: number[] }).jointArm.fill(0);
      inc.advanceTo(PHYSICS_STEP_MS + 0.001);
      return inc;
    };
    expect(apart(3).broke).toBe(true);
    expect(apart(3).steps).toBe(1);
    const torn = apart(0.7);
    expect(torn.broke).toBe(true);
    expect(torn.brokeBy).toBe('joint');
    const held = apart(0.4);
    expect(held.broke).toBe(false);
    held.dispose();
    expect(0.4).toBeLessThan(GUARD_GAP_M);
    expect(0.7).toBeGreaterThan(GUARD_GAP_M);
    const roped = apart(3, true);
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
