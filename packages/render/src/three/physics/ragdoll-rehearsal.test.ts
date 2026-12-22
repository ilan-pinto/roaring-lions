/**
 * GH-3000: the rehearsal handoff (`RagdollSystem.rehearse`). It exists to take the cold start of a handoff out of the first death's
 * frame, and it must change NOTHING a body does: it runs on a throwaway clone in a world of its own, which is freed before any real
 * one is made. Real GLB, real Rapier, Node.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { parseGlbHeadless } from '../units/headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitTemplate } from '../units/mesh-unit';
import { loadRapier, type Rapier } from './rapier';
import { buildFigures, groundPatch, HANDOFF_MS } from './ragdoll-rig';
import { RagdollIncident, poseDigest } from './ragdoll-world';
import { RagdollSystem, rehearsalCount, resetRehearsalForTests } from './ragdoll-system';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const ENV = { groundAt: (): number => 0, boxesNear: () => [] };
const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };
const SEED = { entityId: 7, deathTick: 40, away: [0.6, 0.8] as const };

let R: Rapier;
let squad: MeshUnitTemplate;
beforeAll(async () => {
  R = await loadRapier();
  squad = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/inf_squad.glb`)), 'kdf', 'inf_squad.glb');
}, 60_000);
beforeEach(() => resetRehearsalForTests());

/** The digest of one whole real incident from a fresh entity of the shared template. */
function realDigest(): string {
  const e = instantiateMeshUnit(squad, 'inf_squad');
  const { figures } = buildFigures(e, squad, AT, SEED);
  const t0 = SEED.deathTick * 50 + HANDOFF_MS;
  const inc = new RagdollIncident(R, { t0Ms: t0, figures, ground: groundPatch(AT.x, AT.z, () => 0), boxes: [] });
  for (let s = t0; s <= t0 + 5_000; s += 16.7) inc.advanceTo(s);
  return String(poseDigest(inc.snapshot()));
}

/** Every bone's local transform of the template, as one string. */
function templatePose(): string {
  const out: string[] = [];
  squad.root.traverse((o) => {
    if ((o as THREE.Bone).isBone) out.push(`${o.position.toArray()}|${o.quaternion.toArray()}|${o.scale.toArray()}`);
  });
  return out.join(';');
}

const settleTasks = (): Promise<void> => new Promise((r) => setTimeout(r, 400));

describe('the rehearsal handoff (GH-3000)', () => {
  it('runs once, and the next real incident is bit-identical to one made without it', async () => {
    const before = realDigest();
    const pose0 = templatePose();
    const sys = new RagdollSystem<number>(16, ENV, () => Promise.resolve(R));
    const freed = vi.spyOn(THREE.AnimationMixer.prototype, 'uncacheRoot');
    sys.rehearse(squad, 'inf_squad');
    await settleTasks();
    expect(rehearsalCount()).toBe(1);
    // The throwaway entity was disposed (its mixer let go of the clone's root), exactly once.
    expect(freed).toHaveBeenCalledTimes(1);
    freed.mockRestore();
    expect(realDigest()).toBe(before);
    // The throwaway was a clone: the template's own bones were never posed.
    expect(templatePose()).toBe(pose0);
    sys.dispose();
  }, 60_000);

  it('runs once per page: a second system and a second type ask in vain', async () => {
    const a = new RagdollSystem<number>(16, ENV, () => Promise.resolve(R));
    a.rehearse(squad, 'inf_squad');
    a.rehearse(squad, 'inf_squad');
    const b = new RagdollSystem<number>(8, ENV, () => Promise.resolve(R));
    b.rehearse(squad, 'sniper_team');
    await settleTasks();
    expect(rehearsalCount()).toBe(1);
    a.dispose();
    b.dispose();
  }, 60_000);

  it('a cap of 0 (low, and every preset until the switch flips) rehearses nothing and never asks for Rapier', async () => {
    const load = vi.fn(() => Promise.resolve(R));
    const sys = new RagdollSystem<number>(0, ENV, load);
    sys.rehearse(squad, 'inf_squad');
    await settleTasks();
    expect(load).not.toHaveBeenCalled();
    expect(rehearsalCount()).toBe(0);
  });

  it('asked before Rapier has loaded, it waits for it and then runs', async () => {
    let release: (r: Rapier) => void = () => undefined;
    const sys = new RagdollSystem<number>(16, ENV, () => new Promise<Rapier>((res) => (release = res)));
    sys.rehearse(squad, 'inf_squad');
    await settleTasks();
    expect(rehearsalCount()).toBe(0);
    release(R);
    await settleTasks();
    expect(rehearsalCount()).toBe(1);
    sys.dispose();
  }, 60_000);

  it('a world that will not be made (second task) costs only its saving, and still frees the clone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const freed = vi.spyOn(THREE.AnimationMixer.prototype, 'uncacheRoot');
    const broken = { ...R, World: function World(): never { throw new Error('no world'); } } as unknown as Rapier;
    const sys = new RagdollSystem<number>(16, ENV, () => Promise.resolve(broken));
    sys.rehearse(squad, 'inf_squad');
    await settleTasks();
    expect(rehearsalCount()).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(freed).toHaveBeenCalledTimes(1);
    freed.mockRestore();
    warn.mockRestore();
    sys.dispose();
  }, 60_000);

  it('a rehearsal that throws costs only its saving: a warning, no throw, no count', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const sys = new RagdollSystem<number>(16, ENV, () => Promise.resolve(R));
    sys.rehearse({} as MeshUnitTemplate, 'inf_squad');
    await settleTasks();
    expect(rehearsalCount()).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(sys.ready).toBe(true);
    warn.mockRestore();
    sys.dispose();
  }, 60_000);
});
