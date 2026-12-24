/**
 * GH-3108: what happens to a death whose bodies fly apart. The incident's guard ends it (`ragdoll-guard.test.ts`); here, the rest
 * of the way: the SYSTEM draws none of it, puts the entity back as the screen had it at the handoff and hands it back with its
 * death sequence, and that sequence carries on by its clip to the end an untouched death reaches. On the shipped GLBs and the
 * real Rapier, in Node.
 *
 * The rig that flies apart is a civilian's as shipped (1.5 mm bodies, GH-3106), let past the claim's own fit test. With that
 * test in place (the last block), she is never taken at all.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { parseGlbHeadless } from '../units/headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitEntity, type MeshUnitTemplate } from '../units/mesh-unit';
import { applyMeshClip } from '../units/mesh-clip';
import {
  beginMeshDeath, endMeshDeathFade, resumeMeshDeath, stepMeshDeath, type DyingMeshUnit, type MeshDeathEnv, type MeshWreck,
} from '../units/mesh-death';
import { MS_PER_TICK } from '../decal-maths';
import { loadRapier, type Rapier } from './rapier';
import { HANDOFF_MS, buildFigures, captureScreenPose, restoreScreenPose } from './ragdoll-rig';
import { RagdollSystem } from './ragdoll-system';

const MESHES = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));
const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };
const DEATH_TICK = 40;
const ENV = { groundAt: (): number => 0, boxesNear: () => [] };

async function template(file: string, faction: 'kdf' | 'civilian' = 'kdf'): Promise<MeshUnitTemplate> {
  return buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${MESHES}${file}`)), faction, file, true);
}

function deathEnv(): MeshDeathEnv {
  return { scene: new THREE.Scene(), elevation: null, width: 20, height: 20, isExplored: () => true };
}

/** A living entity of `t` at the sim's place, `clip` a fifth of a second in, on `env`'s scene. */
function living(t: MeshUnitTemplate, typeId: string, clip: 'idle' | 'move', env: MeshDeathEnv): MeshUnitEntity {
  const e = instantiateMeshUnit(t, typeId);
  e.root.position.set(AT.x, AT.y, AT.z);
  e.root.rotation.y = AT.yaw;
  env.scene.add(e.root);
  applyMeshClip(e, clip, { cut: true });
  e.mixer.update(0.2);
  e.root.updateMatrixWorld(true);
  return e;
}

/** Every bone's local transform, as numbers. */
function locals(root: THREE.Object3D): number[] {
  const out: number[] = [];
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) out.push(...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray());
  });
  return out;
}

/** The farthest any drawn bone of `root` is from the sim's place, metres. */
function farthest(root: THREE.Object3D): number {
  root.updateMatrixWorld(true);
  let far = 0;
  const v = new THREE.Vector3();
  root.traverse((o) => {
    if (!(o as THREE.Bone).isBone || Math.abs(o.matrixWorld.determinant()) < 1e-12) return;
    v.setFromMatrixPosition(o.matrixWorld);
    far = Math.max(far, Math.hypot(v.x - AT.x, v.y - AT.y, v.z - AT.z) * 3);
  });
  return far;
}

const DT = 1 / 60;

/** Steps `d` to its end at 60 fps: the wreck it leaves, or 'removed', and the frames that took; null if it never ends. */
function finish(d: DyingMeshUnit, env: MeshDeathEnv, limit = 600): { end: MeshWreck | 'removed' | null; frames: number } {
  for (let i = 1; i <= limit; i++) {
    const r = stepMeshDeath(d, DT, env);
    if (r !== 'fading') return { end: r, frames: i };
  }
  return { end: null, frames: limit };
}

let R: Rapier;
let woman: MeshUnitTemplate;
beforeAll(async () => {
  R = await loadRapier();
  woman = await template('civilians/civilian_woman.glb', 'civilian');
}, 60_000);

describe('GH-3108: the system gives back a death whose bodies fly apart', () => {
  it('taken once, given back once with its death sequence, the bones as the screen had them, and nothing of it kept', async () => {
    const env = deathEnv();
    const e = living(woman, 'civilians', 'idle', env);
    // Drawn a little behind the sim's place and not yet turned to its facing, as a figure that was moving is: the screen's
    // root is not the root the ragdoll sets, and it is the screen's that comes back.
    e.root.position.set(AT.x - 0.07, AT.y, AT.z + 0.04);
    e.root.rotation.y = AT.yaw + 0.1;
    e.root.updateMatrixWorld(true);
    const d = beginMeshDeath(e, 7, null);
    // The rig that flies apart is let in (the claim refuses it, below): the guard is what this spec is about.
    const sys = new RagdollSystem<DyingMeshUnit>(4, ENV, () => Promise.resolve(R), () => null);
    await Promise.resolve();
    await Promise.resolve();
    expect(sys.claim({ entityId: 7, deathTick: DEATH_TICK, entity: e, template: woman, at: AT, away: [0.6, 0.8], handle: d })).toBe(true);

    let dying = true;
    let taken = 0;
    let refused = 0;
    let settled = 0;
    let screen: number[] = [];
    let heldFar = 0;
    let end: MeshWreck | 'removed' | null = null;
    const t0 = DEATH_TICK * MS_PER_TICK;
    for (let ms = t0; ms <= t0 + 8_000 && end === null; ms += DT * 1000) {
      // What the handoff will capture, should it come this frame (the renderer's order: the ragdolls, then the dying).
      const before = locals(e.root);
      const u = sys.update(ms);
      settled += u.settled.length;
      if (u.taken.length > 0) {
        expect(u.taken).toEqual([d]);
        expect(ms).toBeGreaterThanOrEqual(t0 + HANDOFF_MS);
        taken++;
        dying = false;
        screen = before;
      }
      if (u.refused.length > 0) {
        expect(u.refused).toHaveLength(1);
        expect(u.refused[0].entity).toBe(e);
        expect(u.refused[0].handle).toBe(d);
        // How long the ragdolls had her, on the sim clock, from the handoff to this frame.
        expect(u.refused[0].heldMs).toBeCloseTo(ms - (t0 + HANDOFF_MS), 6);
        expect(u.refused[0].heldMs).toBeGreaterThan(100);
        refused++;
        // Back as the screen had it, to the bit, and the system holds nothing more of it.
        expect(locals(e.root)).toEqual(screen);
        expect(e.root.position.toArray()).toEqual([AT.x - 0.07, AT.y, AT.z + 0.04]);
        expect(e.root.rotation.y).toBe(AT.yaw + 0.1);
        expect(sys.incidents).toBe(0);
        expect(sys.figuresInUse).toBe(0);
        resumeMeshDeath(d);
        dying = true;
      } else if (!dying) {
        heldFar = Math.max(heldFar, farthest(e.root));
      }
      if (dying) {
        const r = stepMeshDeath(d, DT, env);
        if (r !== 'fading') end = r;
      }
    }
    if (process.env.RAGDOLL_REFUSAL) writeFileSync(process.env.RAGDOLL_REFUSAL, `heldFar ${heldFar}\n`);
    expect(taken).toBe(1);
    expect(refused).toBe(1);
    expect(settled).toBe(0);
    // While the ragdolls held her, no bone was drawn further than this from where she stood (read 24 Dec: 1.6 m; with the guard
    // off the same death draws one 29.8 m away). She is 1.7 m tall.
    expect(heldFar).toBeLessThan(4);
    // A civilian has no wreck: her death topples, fades and is gone. It ENDS, which a death left stopped never does.
    expect(end).toBe('removed');
    sys.dispose();
  }, 60_000);
});

describe('GH-3108: a death given back ends where an untouched one ends', () => {
  type End = { corpse: number[] | 'removed' | null; frames: number; phase: string };

  /**
   * The same death twice: untouched, and taken at 0.2 s as the ragdolls take it, thrown about, put back and resumed. `held` is
   * how long the ragdolls are said to have had it; those frames are not stepped, as they are not while a ragdoll runs.
   */
  async function both(file: string, clip: 'idle' | 'move', resume: boolean, held = 0, takenIn?: 'settling'): Promise<{ plain: End; back: End }> {
    const t = await template(file);
    const run = (interrupt: boolean): End => {
      const env = deathEnv();
      const e = living(t, file, clip, env);
      const d = beginMeshDeath(e, 7, { x: AT.x - 3, y: AT.z - 4 });
      const phase = d.phase;
      for (let i = 0; i < 12; i++) stepMeshDeath(d, DT, env);
      // Or taken later, once the fall is over and the wreck clip is blending in.
      for (let i = 0; takenIn !== undefined && d.phase !== takenIn && i < 600; i++) stepMeshDeath(d, DT, env);
      if (takenIn !== undefined && d.phase !== takenIn) throw new Error(`${file}: never reached ${takenIn}`);
      if (interrupt) {
        const screen = captureScreenPose(e.root);
        // The takeover: the real pose sample (it stops every action), then bones thrown far, as an incident gone wrong leaves them.
        buildFigures(e, t, AT, { entityId: 7, deathTick: DEATH_TICK, away: [0.6, 0.8] });
        e.root.traverse((o) => {
          if ((o as THREE.Bone).isBone) o.position.x += 40;
        });
        restoreScreenPose(screen, e.root);
        if (resume) resumeMeshDeath(d, undefined, held);
      }
      const r = finish(d, env);
      return { corpse: r.end === null || r.end === 'removed' ? r.end : locals(r.end.root), frames: r.frames, phase };
    };
    return { plain: run(false), back: run(true) };
  }

  for (const [file, clip, phase] of [
    ['inf_squad.glb', 'move', 'falling'],
    ['sarim_rifles.glb', 'idle', 'falling'],
    ['sniper_team.glb', 'move', 'toppling'],
    ['atgm_cell.glb', 'idle', 'toppling'],
  ] as const) {
    it(`${file} (${phase}): the same corpse, bone for bone, on the same frame`, async () => {
      const { plain, back } = await both(file, clip, true);
      expect(plain.phase).toBe(phase);
      expect(Array.isArray(plain.corpse)).toBe(true);
      expect(Array.isArray(back.corpse)).toBe(true);
      const a = plain.corpse as number[];
      const b = back.corpse as number[];
      expect(b).toHaveLength(a.length);
      let worst = 0;
      for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
      expect(worst).toBeLessThan(1e-6);
      // A fall started again from its first frame would end late by the 0.2 s it had already played.
      expect(Math.abs(back.frames - plain.frames)).toBeLessThanOrEqual(1);
    }, 60_000);

    it(`${file} (${phase}): held 0.4 s by the ragdolls, it is moved on by 0.4 s: the same corpse, 24 frames sooner`, async () => {
      const { plain, back } = await both(file, clip, true, 0.4);
      const a = plain.corpse as number[];
      const b = back.corpse as number[];
      expect(Array.isArray(a) && Array.isArray(b)).toBe(true);
      let worst = 0;
      for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
      expect(worst).toBeLessThan(1e-6);
      // On the wall clock the corpse comes when it would have: the frames the ragdolls held it are not played again.
      expect(Math.abs(plain.frames - back.frames - 24)).toBeLessThanOrEqual(1);
    }, 60_000);
  }

  it('taken while its wreck clip is settling (a fall shorter than the handoff would do it): the same corpse', async () => {
    const { plain, back } = await both('sarim_rifles.glb', 'idle', true, 0.4, 'settling');
    const a = plain.corpse as number[];
    const b = back.corpse as number[];
    expect(Array.isArray(a) && Array.isArray(b)).toBe(true);
    expect(a.length).toBeGreaterThan(100);
    let worst = 0;
    for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    expect(worst).toBeLessThan(1e-6);
  }, 60_000);

  it('a fall that is put back but not resumed never ends: its clip was stopped under it', async () => {
    const { plain, back } = await both('inf_squad.glb', 'move', false);
    expect(Array.isArray(plain.corpse)).toBe(true);
    expect(back.corpse).toBeNull();
  }, 60_000);

  it('a fade given back gets its material clones again, and fades out', () => {
    const env = deathEnv();
    const e = living(woman, 'civilians', 'idle', env);
    const d = beginMeshDeath(e, 7, null);
    for (let i = 0; i < 600 && d.phase !== 'fading'; i++) stepMeshDeath(d, DT, env);
    expect(d.phase).toBe('fading');
    expect(d.swaps.length).toBeGreaterThan(0);
    // The takeover, as `ThreeRenderer.stepRagdolls` does it: the fade's clones are given up.
    endMeshDeathFade(d.swaps);
    d.swaps = [];
    resumeMeshDeath(d);
    expect(d.swaps.length).toBeGreaterThan(0);
    stepMeshDeath(d, 0.1, env);
    const clone = d.swaps[0].fade;
    expect(clone.opacity).toBeLessThan(1);
    expect(clone.opacity).toBeGreaterThan(0);
    expect(finish(d, env).end).toBe('removed');
  });
});

describe('GH-3108: a rig the ragdolls cannot carry is never taken', () => {
  const offer = async (sys: RagdollSystem<DyingMeshUnit>, t: MeshUnitTemplate, file: string): Promise<boolean> => {
    await Promise.resolve();
    await Promise.resolve();
    const env = deathEnv();
    const e = living(t, file, 'idle', env);
    return sys.claim({ entityId: 7, deathTick: DEATH_TICK, entity: e, template: t, at: AT, away: [0.6, 0.8], handle: beginMeshDeath(e, 7, null) });
  };

  it('a civilian as shipped is refused at the claim, and takes no place under the cap; a soldier is taken', async () => {
    const sys = new RagdollSystem<DyingMeshUnit>(4, ENV, () => Promise.resolve(R));
    expect(await offer(sys, woman, 'civilians')).toBe(false);
    expect(sys.incidents).toBe(0);
    expect(sys.figuresInUse).toBe(0);
    expect(await offer(sys, await template('sarim_rifles.glb'), 'sarim_rifles')).toBe(true);
    expect(sys.incidents).toBe(1);
    sys.dispose();
  });

  it('the Recon Dog (four unjoined legs) and the RPG Bike (no body) are refused too', async () => {
    const sys = new RagdollSystem<DyingMeshUnit>(16, ENV, () => Promise.resolve(R));
    expect(await offer(sys, await template('ugv_recon_dog.glb'), 'ugv_recon_dog')).toBe(false);
    expect(await offer(sys, await template('moto_rpg.glb'), 'moto_rpg')).toBe(false);
    expect(sys.incidents).toBe(0);
    sys.dispose();
  });

  it('the control: with the fit test told to pass, each of the three is taken', async () => {
    const sys = new RagdollSystem<DyingMeshUnit>(16, ENV, () => Promise.resolve(R), () => null);
    expect(await offer(sys, woman, 'civilians')).toBe(true);
    expect(await offer(sys, await template('ugv_recon_dog.glb'), 'ugv_recon_dog')).toBe(true);
    expect(await offer(sys, await template('moto_rpg.glb'), 'moto_rpg')).toBe(true);
    sys.dispose();
  });
});
