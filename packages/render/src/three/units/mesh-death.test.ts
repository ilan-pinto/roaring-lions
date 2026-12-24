/**
 * `mesh-death.ts` -- the fade curve, the material swap, and the dying ->
 * wreck/removed handoff, all exercised headlessly. `environment: 'node'`
 * (`vitest.config.ts`): every object here (`THREE.Scene`, `THREE.Group`,
 * `THREE.Mesh`, `GLTFLoader.parse`, `THREE.AnimationMixer`) is plain JS-side
 * construction with no `WebGLRenderer` needed -- `mesh-unit.test.ts` and
 * `fog-mesh.test.ts` both already established this precedent; this file
 * reuses `mesh-unit.test.ts`'s own fixture builder (now `./mesh-fixture.ts`)
 * rather than inventing a second GLB.
 *
 * Per this project's own testing standard: every assertion below that
 * matters was verified by breaking the corresponding line in
 * `mesh-death.ts` by hand and confirming the SPECIFIC test named goes red,
 * then reverting. Each break is named at its own test, in this task's own
 * report.
 */
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitEntity } from './mesh-unit';
import { parseFixture } from './mesh-fixture';
import { rampMaterial } from '../world-materials';
import { groundWorldY } from '../ground-height';
import { WORLD_Y_PER_LIFT_PIXEL } from '../../project';
import { applyMeshClip } from './mesh-clip';
import { MESH_SCALE } from './mesh-anim';
import { TEAM_MASK_PROGRAM_KEY, TeamMaskSlots, VehicleTeamMaterials, teamHookOf } from './team-mask';
import {
  LYING_SECONDS,
  MESH_DEATH_SECONDS,
  meshDeathOpacity,
  meshDeathSinkPx,
  beginMeshDeathFade,
  setMeshDeathOpacity,
  endMeshDeathFade,
  beginMeshDeath,
  stepMeshDeath,
  pushMeshWreck,
  updateMeshWrecks,
  toppleAngle,
  toppleDirection,
  liveFigureRoots,
  yawCorpseRoots,
  TOPPLE_SECONDS,
  TOPPLE_STAGGER_SECONDS,
  type MeshWreck,
  type MeshDeathEnv,
} from './mesh-death';

async function buildEntity(
  spec:
    | string
    | string[]
    | {
        clips: string[];
        scaleClips?: Record<string, { root: number; deathRoot: number }>;
        rootOffset?: [number, number, number];
        extraRoots?: number;
        clipSeconds?: number;
      }
): Promise<MeshUnitEntity> {
  const opts =
    typeof spec === 'string' || Array.isArray(spec)
      ? { roleName: 'uniform', clipName: spec }
      : {
          roleName: 'uniform',
          clipName: spec.clips,
          scaleClips: spec.scaleClips,
          rootOffset: spec.rootOffset,
          extraRoots: spec.extraRoots,
          clipSeconds: spec.clipSeconds,
        };
  const gltf = await parseFixture(opts);
  const template = buildMeshUnitTemplate(gltf, 'kdf');
  return instantiateMeshUnit(template, 'inf_squad');
}

function findBone(entity: MeshUnitEntity): THREE.Bone {
  let bone: THREE.Bone | null = null;
  entity.root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) bone = (o as THREE.SkinnedMesh).skeleton.bones[1];
  });
  if (!bone) throw new Error('fixture has no skinned mesh');
  return bone;
}

function findMeshMaterial(entity: MeshUnitEntity): THREE.Material {
  let mat: THREE.Material | null = null;
  entity.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) mat = m.material as THREE.Material;
  });
  if (!mat) throw new Error('fixture has no mesh');
  return mat;
}

// --- the curve -------------------------------------------------------------

describe('meshDeathOpacity', () => {
  it('starts fully opaque at t=0', () => {
    expect(meshDeathOpacity(0)).toBe(1);
  });

  it('fades to exactly half at MESH_DEATH_SECONDS -- toward half, never to nothing', () => {
    // Break check (verified by hand, then reverted): in `meshDeathOpacity`,
    // change `* 0.5` to `* 1`. This assertion then reads 0 instead of 0.5
    // and goes red.
    expect(meshDeathOpacity(MESH_DEATH_SECONDS)).toBe(0.5);
  });

  it('is linear -- 3/4 opacity at the midpoint', () => {
    expect(meshDeathOpacity(MESH_DEATH_SECONDS / 2)).toBeCloseTo(0.75, 10);
  });

  it('clamps at 0.5 past the death window rather than continuing to fade', () => {
    // Break check (verified by hand, then reverted): in `meshDeathProgress`,
    // change `Math.min(1, t / deathSeconds)` to the bare `t / deathSeconds`
    // (no clamp). This assertion then reads far below 0.5 (progress keeps
    // growing past 1) and goes red.
    expect(meshDeathOpacity(999)).toBe(0.5);
  });
});

describe('meshDeathSinkPx', () => {
  it('starts at 0 at t=0', () => {
    expect(meshDeathSinkPx(0)).toBe(0);
  });

  it('reaches exactly 3px at MESH_DEATH_SECONDS -- renderer.ts:1263\'s own p * 3', () => {
    // Break check (verified by hand, then reverted): change `* 3` to `* 5`
    // in `meshDeathSinkPx`. This assertion then reads 5 instead of 3 and
    // goes red.
    expect(meshDeathSinkPx(MESH_DEATH_SECONDS)).toBe(3);
  });

  it('clamps at 3px past the death window', () => {
    expect(meshDeathSinkPx(999)).toBe(3);
  });
});

// --- material swap -----------------------------------------------------

describe('beginMeshDeathFade / setMeshDeathOpacity / endMeshDeathFade', () => {
  it('clones a distinct material per identity, installs it with transparent:true, and leaves the original untouched', () => {
    // `rampMaterial`, the SAME constructor `buildMeshUnitTemplate` calls in
    // production -- not a hand-rolled stand-in -- so this exercises the
    // clone path against the real `MeshStandardMaterial` shape it actually
    // runs on. Two overlapping windows of the same "olive" example ramp
    // give two materials whose lit tone (`liftTone` picks index 1 of a
    // >=3-step ramp) differs -- A lands on `#6E7449`, B on `#4E5433` -- so
    // they stay distinguishable by more than object identity alone.
    const materialA = rampMaterial(['#8F9464', '#6E7449', '#4E5433']);
    const materialB = rampMaterial(['#6E7449', '#4E5433', '#333821']);
    const root = new THREE.Group();
    const meshA1 = new THREE.Mesh(new THREE.BufferGeometry(), materialA);
    const meshA2 = new THREE.Mesh(new THREE.BufferGeometry(), materialA); // shares materialA
    const meshB = new THREE.Mesh(new THREE.BufferGeometry(), materialB);
    root.add(meshA1, meshA2, meshB);

    const swaps = beginMeshDeathFade(root);
    expect(swaps).toHaveLength(3);

    // Break check (verified by hand, then reverted): delete `fade.transparent
    // = true;` in `beginMeshDeathFade`. This assertion then reads `false`
    // (three.js's own `Material` default) and goes red.
    for (const s of swaps) expect(s.fade.transparent).toBe(true);

    expect(meshA1.material).not.toBe(materialA);
    expect(materialA.transparent).toBe(false);
    expect(materialB.transparent).toBe(false);

    // Dedup by identity: two meshes sharing materialA get the SAME fade
    // clone, not two independent ones.
    // Break check (verified by hand, then reverted): remove the
    // `cloned.get`/`cloned.set` shortcut in `beginMeshDeathFade` so every
    // mesh gets its own clone unconditionally. This assertion then goes
    // red (`meshA1`'s and `meshA2`'s fade clones are no longer the same
    // object).
    const fadeForA = swaps.find((s) => s.mesh === meshA1)!.fade;
    expect(swaps.find((s) => s.mesh === meshA2)!.fade).toBe(fadeForA);
    expect(swaps.find((s) => s.mesh === meshB)!.fade).not.toBe(fadeForA);

    setMeshDeathOpacity(swaps, 0.6);
    expect(fadeForA.opacity).toBeCloseTo(0.6, 10);
    // The ORIGINAL material's own opacity is untouched -- proof the clone
    // is a genuinely separate object, not an alias.
    expect(materialA.opacity).toBe(1.0);

    const disposeSpyA = vi.spyOn(fadeForA, 'dispose');
    const fadeForB = swaps.find((s) => s.mesh === meshB)!.fade;
    const disposeSpyB = vi.spyOn(fadeForB, 'dispose');
    endMeshDeathFade(swaps);

    expect(meshA1.material).toBe(materialA);
    expect(meshA2.material).toBe(materialA);
    expect(meshB.material).toBe(materialB);
    // Break check (verified by hand, then reverted): remove the
    // `disposed.has`/`disposed.add` guard in `endMeshDeathFade` so every
    // SWAP disposes its clone, rather than every distinct clone once. With
    // two swaps sharing `fadeForA`, this assertion then reads 2 instead of
    // 1 and goes red.
    expect(disposeSpyA).toHaveBeenCalledTimes(1);
    expect(disposeSpyB).toHaveBeenCalledTimes(1);
  });
});

// --- beginMeshDeath ------------------------------------------------------

describe('beginMeshDeath', () => {
  it('a GLB with a fall clip plays it once, no fade clone, phase falling (D3/D4)', async () => {
    const entity = await buildEntity(['idle', 'fall', 'wreck']);
    entity.root.position.set(2, 5, 3);
    const dying = beginMeshDeath(entity, 3);
    // Break (verified by hand, then reverted): make beginMeshDeath play
    // `down` instead of `pick.fall` -- this reads 'down'.
    expect(entity.currentClip).toBe('fall');
    expect(dying.phase).toBe('falling');
    expect(dying.swaps).toHaveLength(0);
    expect(dying.fallAction).toBe(entity.actions.get('fall'));
    expect(dying.t).toBe(0);
    expect(dying.baseWorldY).toBe(5);
  });

  it('picks fallAlt for the ids that pick wreckAlt, so the fall ends in its own corpse', async () => {
    const ids = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const seen = new Set<string>();
    for (const id of ids) {
      const fresh = await buildEntity(['idle', 'fall', 'fallAlt', 'wreck', 'wreckAlt']);
      beginMeshDeath(fresh, id);
      seen.add(fresh.currentClip ?? 'none');
    }
    expect(seen).toEqual(new Set(['fall', 'fallAlt']));
  });

  it('"already down": a living clip that keys the same scales as wreck goes straight to settling', async () => {
    const entity = await buildEntity({
      clips: ['idle', 'move', 'wreck'],
      scaleClips: { idle: { root: 0, deathRoot: 1 }, move: { root: 1, deathRoot: 0 }, wreck: { root: 0, deathRoot: 1 } },
    });
    applyMeshClip(entity, 'idle'); // the sniper on overwatch: prone rig live
    const dying = beginMeshDeath(entity);
    expect(dying.phase).toBe('settling');
    expect(entity.currentClip).toBe('wreck');
    expect(dying.swaps).toHaveLength(0);
  });

  it('the same rig killed on the move (standing rig live) does NOT take the already-down path', async () => {
    const entity = await buildEntity({
      clips: ['idle', 'move', 'wreck'],
      scaleClips: { idle: { root: 0, deathRoot: 1 }, move: { root: 1, deathRoot: 0 }, wreck: { root: 0, deathRoot: 1 } },
    });
    applyMeshClip(entity, 'move');
    const dying = beginMeshDeath(entity);
    expect(dying.phase).not.toBe('settling');
  });

});

// --- C1: the wreck handoff blend must run to completion --------------------

/** Steps `d` in real 1/60s frames (the granularity a running game actually
 *  ticks the renderer at, unlike the file's other tests' big single-shot
 *  steps) until `stepMeshDeath` stops returning `'fading'` or `maxFrames` is
 *  exhausted. Returns the final result plus whether the loop ever observed
 *  the settling branch mid-blend -- `wreckAction.paused` already true (the
 *  short fixture wreck clip has clamped) while `entity.fades.size` is still
 *  > 0 (the 150ms crossfade has not) -- which is exactly the state the
 *  pre-fix code mistook for "done". */
function stepUntilSettled(
  d: ReturnType<typeof beginMeshDeath>,
  env: MeshDeathEnv,
  maxFrames = 60
): { result: ReturnType<typeof stepMeshDeath>; sawMidBlend: boolean } {
  const dt = 1 / 60;
  let result: ReturnType<typeof stepMeshDeath> = 'fading';
  let sawMidBlend = false;
  for (let i = 0; i < maxFrames && result === 'fading'; i++) {
    result = stepMeshDeath(d, dt, env);
    if (d.phase === 'settling' && d.wreckAction?.paused && d.entity.fades.size > 0) {
      sawMidBlend = true;
      // Break check (verified by hand, then reverted): drop the
      // `|| d.entity.fades.size > 0` term from `stepMeshDeath`'s settling
      // guard. This assertion then goes red the very first frame the wreck
      // action clamps -- `stepMeshDeath` returns a `MeshWreck` here instead
      // of `'fading'`, one third of the way through the crossfade.
      expect(result).toBe('fading');
    }
  }
  return { result, sawMidBlend };
}

describe('C1: the wreck handoff blend completes before the MeshWreck is built', () => {
  it('fall path: a short wreck clip clamps well before the 150ms blend ends', async () => {
    // `clipSeconds: 0.04` applies to every clip in this fixture, including
    // `fall` -- so the fall itself also clamps almost immediately, and this
    // exercises the SAME blend-outlives-the-clip shape D3's fall->wreck
    // hand-off uses. No `scaleClips`: both clips key no scale track at all
    // (`scaleSignature` reads null for each), so `transitionIsCut(null,
    // null)` is false and the hand-off is a genuine 150ms BLEND, not a cut.
    const entity = await buildEntity({ clips: ['idle', 'fall', 'wreck'], clipSeconds: 0.04 });
    entity.root.position.set(2, 0, 3);
    const dying = beginMeshDeath(entity, 11);
    expect(dying.phase).toBe('falling');
    const env = makeEnv();

    const { result, sawMidBlend } = stepUntilSettled(dying, env);

    // The loop must actually have PASSED THROUGH the buggy window (wreck
    // clamped, blend still running) for the test to mean anything -- a
    // fixture whose wreck clip outlives the blend would make `sawMidBlend`
    // false and the break-check assertion above unreachable, silently.
    expect(sawMidBlend).toBe(true);
    expect(result).not.toBe('fading');
    expect(result).not.toBe('removed');

    // Once the MeshWreck comes back: every OTHER scheduled action is
    // stopped, and the wreck itself sits at effective weight exactly 1 --
    // not the ~0.333 `action.paused` alone would have frozen it at.
    for (const [name, action] of entity.actions) {
      if (name === entity.currentClip) continue;
      expect(action.isScheduled()).toBe(false);
    }
    const wreckAction = entity.actions.get(entity.currentClip!);
    expect(wreckAction?.getEffectiveWeight()).toBe(1);
    expect(entity.fades.size).toBe(0);
  });

  it('already-down path: the sniper-on-overwatch blend also runs to completion', async () => {
    // Same short-clip shape, on the "already down" branch (D2's blend,
    // `meshy_mortar_team`'s own real shape per Ruling 12): the living clip
    // keys the same scale signature as `wreck`, so `beginMeshDeath` goes
    // straight to `settling` via a blend rather than a cut or a topple.
    const entity = await buildEntity({
      clips: ['idle', 'wreck'],
      scaleClips: { idle: { root: 0, deathRoot: 1 }, wreck: { root: 0, deathRoot: 1 } },
      clipSeconds: 0.04,
    });
    applyMeshClip(entity, 'idle');
    entity.mixer.update(0.01);
    entity.root.position.set(0, 0, 0);
    const dying = beginMeshDeath(entity, 4);
    expect(dying.phase).toBe('settling');
    expect(entity.fades.size).toBeGreaterThan(0); // a blend, not a cut
    const env = makeEnv();

    const { result, sawMidBlend } = stepUntilSettled(dying, env);

    expect(sawMidBlend).toBe(true);
    expect(result).not.toBe('fading');
    expect(result).not.toBe('removed');
    for (const [name, action] of entity.actions) {
      if (name === entity.currentClip) continue;
      expect(action.isScheduled()).toBe(false);
    }
    expect(entity.actions.get(entity.currentClip!)?.getEffectiveWeight()).toBe(1);
    expect(entity.fades.size).toBe(0);
  });
});

// --- the generic topple (D5) -----------------------------------------------

/** The fixture's live root is `root_joint` (scale 1) with `death_root` at 0
 *  -- one figure, standing `rootOffset` away from the entity origin so the
 *  per-figure pivot is distinguishable from an entity-root pivot. */
const KIT_LIKE = {
  clips: ['idle', 'move', 'down', 'wreck'],
  scaleClips: {
    idle: { root: 1, deathRoot: 0 },
    move: { root: 1, deathRoot: 0 },
    down: { root: 0, deathRoot: 1 },
    wreck: { root: 0, deathRoot: 1 },
  },
  rootOffset: [0.5, 0, 0] as [number, number, number],
};

function boneNamed(entity: MeshUnitEntity, name: string): THREE.Bone {
  let hit: THREE.Bone | null = null;
  entity.root.traverse((o) => {
    if ((o as THREE.Bone).isBone && o.name === name) hit = o as THREE.Bone;
  });
  if (!hit) throw new Error(`no bone ${name}`);
  return hit;
}

function rotationDeg(b: THREE.Bone): number {
  return (2 * Math.acos(Math.min(1, Math.abs(b.quaternion.w))) * 180) / Math.PI;
}

async function standing(): Promise<MeshUnitEntity> {
  const entity = await buildEntity(KIT_LIKE);
  entity.root.position.set(10, 0, 10); // ground at y = 0
  applyMeshClip(entity, 'move');
  entity.mixer.update(0.01); // writes the scale keys onto the bones
  entity.root.updateWorldMatrix(true, true);
  return entity;
}

describe('the generic topple (D5)', () => {
  it('toppleAngle is 90 deg * p^2 -- 22.5 at a quarter second, 90 at the end, clamped', () => {
    expect((toppleAngle(0.25) * 180) / Math.PI).toBeCloseTo(22.5, 6); // Break: drop the square -> 45
    expect((toppleAngle(0.5) * 180) / Math.PI).toBeCloseTo(90, 6);
    expect(toppleAngle(-0.1)).toBe(0);
    expect((toppleAngle(9) * 180) / Math.PI).toBeCloseTo(90, 6);
  });

  it('falls away from the killer, and straight back from its facing with no killer', async () => {
    const e = await standing();
    e.root.rotation.y = 0; // facing local +X = world +X
    expect(toppleDirection(e, { x: 9, y: 10 }).x).toBeCloseTo(1, 6); // killer to the -x side
    expect(toppleDirection(e, { x: 10, y: 12 }).z).toBeCloseTo(-1, 6);
    expect(toppleDirection(e, null).x).toBeCloseTo(-1, 6); // backward
    e.root.rotation.y = Math.PI / 2; // three.js: +90 deg yaw turns +X toward -Z
    expect(toppleDirection(e, null).z).toBeCloseTo(1, 6);
  });

  it('a no-fall rig enters toppling with its live root pitched about its OWN feet; the feet never move', async () => {
    const e = await standing();
    const root = boneNamed(e, 'root_joint');
    const feetBefore = root.getWorldPosition(new THREE.Vector3());
    const d = beginMeshDeath(e, 4, { x: 9, y: 10 }); // falls toward +x
    expect(d.phase).toBe('toppling');
    expect(e.currentClip).toBe('move'); // no clip applied: the pose freezes
    const env = makeEnv();

    stepMeshDeath(d, 0.25, env);
    expect(rotationDeg(root)).toBeCloseTo(22.5, 4);
    e.root.updateWorldMatrix(true, true);
    // Break (verified, reverted): pivot on the entity root instead -- this
    // point moves by 0.5 m, the figure's own offset from the origin.
    // GH-3147: on the ground plane. The tipping body is carried straight up or down to stay on the ground, so the
    // point's height is no longer pinned.
    const feetMid = root.getWorldPosition(new THREE.Vector3());
    expect(Math.hypot(feetMid.x - feetBefore.x, feetMid.z - feetBefore.z)).toBeLessThan(1e-6);
    // No clip is applied while toppling, so the mixer never advances --
    // `move`'s own action sits exactly where `standing()`'s setup left it.
    expect(e.actions.get('move')?.time).toBeCloseTo(0.01, 6);

    // This second step stops a hair SHORT of TOPPLE_SECONDS (one figure, no
    // stagger): the last frame the topple itself draws. The call that reaches
    // TOPPLE_SECONDS cuts to the wreck AND writes the wreck's pose (GH-3135),
    // which scales this living root away, so the landed pose is read here.
    stepMeshDeath(d, 0.25 - 1e-9, env);
    expect(d.phase).toBe('toppling');
    expect(rotationDeg(root)).toBeCloseTo(90, 4);
    // The head (bone1, +1 up from the root) now lies +1 along the fall direction.
    e.root.updateWorldMatrix(true, true);
    const head = boneNamed(e, 'bone1').getWorldPosition(new THREE.Vector3());
    const feet = root.getWorldPosition(new THREE.Vector3());
    expect(head.y).toBeCloseTo(feet.y, 4);
    expect(feet.z).toBeCloseTo(feetBefore.z, 6);
    expect(head.x - feetBefore.x).toBeCloseTo(MESH_SCALE, 4); // 1 m in the GLB, scaled to world
  });

  it('after the last figure lands: a one-frame cut to the wreck, the corpse root yawed to the bearing, then a MeshWreck', async () => {
    const e = await standing();
    e.root.rotation.y = 0;
    const scene = new THREE.Scene();
    scene.add(e.root);
    const d = beginMeshDeath(e, 4, { x: 10, y: 12 }); // falls toward -z: bearing +90 deg from +x
    const env = makeEnv({ scene });
    stepMeshDeath(d, 0.5, env);
    expect(d.phase).toBe('settling');
    expect(e.currentClip).toBe('wreck');
    expect(e.actions.get('wreck')?.getEffectiveWeight()).toBe(1); // a cut, not a blend
    expect(e.actions.get('move')?.isRunning()).toBe(false);
    stepMeshDeath(d, 0.1, env);
    const corpse = boneNamed(e, 'death_root');
    const yawDeg = (2 * Math.atan2(corpse.quaternion.y, corpse.quaternion.w) * 180) / Math.PI;
    // SIGNED, not just magnitude: forward is +X, direction is -Z, so
    // atan2((forward x direction).up, forward.direction) is +90 deg, and the
    // corpse root's parent carries no rotation in this fixture, so
    // 2*atan2(q.y, q.w) reads +90 too. A sign flip here would ship a corpse
    // whose head lies 180 deg from the fall bearing with only the magnitude
    // check above still green -- confirmed by mutation (fix round 1).
    expect(yawDeg).toBeCloseTo(90, 3);
    // Convention-free check: the corpse's local head axis (local +X on the
    // kit prone build) transformed into world space must lie along the fall
    // direction itself -- "the head lies where the body fell" -- rather than
    // trusting the quaternion-component reading above alone.
    e.root.updateWorldMatrix(true, true);
    const headAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(corpse.getWorldQuaternion(new THREE.Quaternion()));
    expect(headAxis.z).toBeCloseTo(-1, 3);
    expect(Math.abs(headAxis.x)).toBeLessThan(1e-3);
    let result: ReturnType<typeof stepMeshDeath> = 'fading';
    for (let i = 0; i < 20 && result === 'fading'; i++) result = stepMeshDeath(d, 0.1, env);
    expect(result).not.toBe('fading');
    expect(result).not.toBe('removed');
    expect(findMeshMaterial(e).opacity).toBe(1); // D4: never faded
  });

  it('GH-3135: a corpse root is turned once for each pose the mixer writes, never twice for the same one', async () => {
    const e = await standing();
    e.root.rotation.y = 0;
    const scene = new THREE.Scene();
    scene.add(e.root);
    const d = beginMeshDeath(e, 4, { x: 10, y: 12 }); // falls toward -z: +90 deg from the facing
    const env = makeEnv({ scene });
    stepMeshDeath(d, 0.5, env);
    const corpse = boneNamed(e, 'death_root');
    const yawDeg = (): number => (2 * Math.atan2(corpse.quaternion.y, corpse.quaternion.w) * 180) / Math.PI;
    // The call that cuts to the wreck has already written its pose and turned it: nothing is left for the next frame.
    expect(yawDeg()).toBeCloseTo(90, 3);
    if (d.topple === null) throw new Error('a topple');
    // The mixer does not write a held pose again, so every further call must leave it alone...
    for (let i = 0; i < 5; i++) yawCorpseRoots(e, d.topple);
    expect(yawDeg()).toBeCloseTo(90, 3);
    // ...and a pose the mixer DOES write (an animated collapse's next key: here 30 deg about up) is turned from there.
    corpse.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 6);
    yawCorpseRoots(e, d.topple);
    expect(yawDeg()).toBeCloseTo(120, 3);
    yawCorpseRoots(e, d.topple);
    expect(yawDeg()).toBeCloseTo(120, 3);
  });

  it('a no-wreck rig topples, lies for LYING_SECONDS, then takes the fade and is removed (GH-3140)', async () => {
    const e = await buildEntity(['idle', 'down']); // civilians' shape: no wreck
    e.root.position.set(3, 0, 3);
    applyMeshClip(e, 'idle');
    e.mixer.update(0.01);
    const scene = new THREE.Scene();
    scene.add(e.root);
    const d = beginMeshDeath(e);
    expect(d.phase).toBe('toppling');
    const env = makeEnv({ scene });
    stepMeshDeath(d, 0.5, env);
    // It lies whole first: no fade clone is made until the fade starts.
    expect(d.phase).toBe('lying');
    expect(d.swaps.length).toBe(0);
    expect(stepMeshDeath(d, LYING_SECONDS - 0.01, env)).toBe('fading');
    expect(d.phase).toBe('lying');
    expect(stepMeshDeath(d, 0.01, env)).toBe('fading');
    expect(d.phase).toBe('fading');
    expect(d.swaps.length).toBeGreaterThan(0);
    let result: ReturnType<typeof stepMeshDeath> = 'fading';
    for (let i = 0; i < 10 && result === 'fading'; i++) result = stepMeshDeath(d, 0.1, env);
    expect(result).toBe('removed');
  });

  it('GH-3140: a no-wreck rig runs its mixer through the topple only to straighten -- with no `idle` clip the pose freezes, as on every other topple', async () => {
    const env = makeEnv();
    // With a standing clip: the blend to it is asked for at the kill, and the mixer's clock moves with the fall.
    const straightens = await buildEntity(['idle', 'move', 'down']);
    applyMeshClip(straightens, 'move');
    straightens.mixer.update(0.01);
    const a = beginMeshDeath(straightens);
    expect(a.topple?.ground?.straightens).toBe(true);
    expect(straightens.currentClip).toBe('idle');
    const t0 = straightens.mixer.time;
    stepMeshDeath(a, 0.1, env);
    expect(straightens.mixer.time).toBeCloseTo(t0 + 0.1, 10);

    // Without one there is nothing to straighten to: no clip is asked for, and the walk does not go on through the fall.
    const frozen = await buildEntity(['move', 'down']);
    applyMeshClip(frozen, 'move');
    frozen.mixer.update(0.01);
    const b = beginMeshDeath(frozen);
    expect(b.phase).toBe('toppling');
    expect(b.topple?.ground?.straightens).toBe(false);
    expect(frozen.currentClip).toBe('move');
    const t1 = frozen.mixer.time;
    stepMeshDeath(b, 0.1, env);
    expect(frozen.mixer.time).toBe(t1);
    // A rig that leaves a wreck: kept on the ground too (GH-3147), but frozen. It does not straighten, and its mixer is
    // not run.
    const soldier = await buildEntity(KIT_LIKE);
    applyMeshClip(soldier, 'move');
    soldier.mixer.update(0.01);
    const c = beginMeshDeath(soldier);
    expect(c.phase).toBe('toppling');
    expect(c.topple?.ground?.straightens).toBe(false);
    expect(c.topple?.ground?.rigid).not.toBeNull();
    expect(soldier.currentClip).toBe('move');
    const t2 = soldier.mixer.time;
    stepMeshDeath(c, 0.1, env);
    expect(soldier.mixer.time).toBe(t2);
  });

  it('C2: stagger -- the second live figure starts 0.1 s after the first (a real two-figure fixture)', async () => {
    // C2: the old version of this test called `toppleAngle` and the
    // constant only -- it never reached `beginTopple`, `ToppleFigure.
    // delaySeconds`, `liveFigureRoots`' sort, or `totalSeconds`, and
    // `mesh-fixture.ts` could only ever build ONE parentless bone at scale
    // 1, so no render test could have two live figure roots to actually
    // stagger. `extraRoots: 1` (added for this fix) gives a second,
    // structurally real figure root -- `root_joint_1`, with its own Bone
    // child -- so this now exercises the real per-figure pipeline.
    const e = await buildEntity({ ...KIT_LIKE, extraRoots: 1 });
    e.root.position.set(10, 0, 10); // ground at y = 0
    applyMeshClip(e, 'move');
    e.mixer.update(0.01); // writes the scale keys onto both figures' bones
    e.root.updateWorldMatrix(true, true);

    const d = beginMeshDeath(e, 4, { x: 9, y: 10 }); // falls toward +x
    expect(d.phase).toBe('toppling');
    // Sorted by name (`root_joint` < `root_joint_1`), which is also the
    // stagger order: figure 0 has no delay, figure 1 is delayed by
    // TOPPLE_STAGGER_SECONDS.
    expect(d.topple?.figures.map((f) => f.bone.name)).toEqual(['root_joint', 'root_joint_1']);
    // TOPPLE_SECONDS (0.5) + TOPPLE_STAGGER_SECONDS (0.1) * (2 figures - 1).
    expect(d.topple?.totalSeconds).toBe(0.6);

    const env = makeEnv();
    stepMeshDeath(d, 0.25, env);
    const root0 = boneNamed(e, 'root_joint');
    const root1 = boneNamed(e, 'root_joint_1');
    // Figure 0 (no delay): toppleAngle(0.25) = 22.5 deg, same as the
    // single-figure test above.
    expect(rotationDeg(root0)).toBeCloseTo(22.5, 4);
    // Figure 1 (delayed 0.1s): toppleAngle(0.25 - 0.1) = toppleAngle(0.15) --
    // measured, not guessed, at ~8.1 deg. Strictly less than figure 0's
    // angle at the same instant, which is the property the stagger exists
    // for.
    expect(rotationDeg(root1)).toBeCloseTo((toppleAngle(0.25 - TOPPLE_STAGGER_SECONDS) * 180) / Math.PI, 6);
    expect(rotationDeg(root1)).toBeCloseTo(8.1, 3);
    expect(rotationDeg(root1)).toBeLessThan(rotationDeg(root0));

    // Break check (verified by hand, then reverted): in `beginTopple`,
    // change `delaySeconds: i * TOPPLE_STAGGER_SECONDS` to a flat `0`. Both
    // figures then read the IDENTICAL angle (22.5 deg) at t=0.25s --
    // `rotationDeg(root1)` reads ~22.5 instead of ~8.1 and the
    // `toBeLessThan` assertion above goes red, along with `totalSeconds`
    // (reads 0.5, not 0.6).
  });

  it('I1: a parentless, childless bone at scale 1 is not a figure root -- a prop/ground/neutral_bone stand-in', async () => {
    // `death_root` here plays the part of a mount bone: parentless (per the
    // fixture's own node layout) and, with no `bone1`-style child of its
    // own, exactly the shape `rig.py`'s `_prop_bone`/`_digger_extras`'
    // `ground` and the exporter's `neutral_bone` all share. Keying it to
    // scale 1 on the SAME clip as `root_joint` (rather than the usual
    // living/dead 1/0 split) is what a real prop bone does too -- it sits
    // at scale 1 in every LIVING clip, never swapped by the death convention
    // at all.
    const entity = await buildEntity({
      clips: ['idle'],
      scaleClips: { idle: { root: 1, deathRoot: 1 } },
    });
    applyMeshClip(entity, 'idle');
    entity.mixer.update(0.01);
    const roots = liveFigureRoots(entity.root);
    // Break check (verified by hand, then reverted): drop the
    // `hasBoneChild` term in `liveFigureRoots`. `death_root` (childless) is
    // then included and this reads `['death_root', 'root_joint']` instead.
    expect(roots.map((b) => b.name)).toEqual(['root_joint']);
  });
});

// --- stepMeshDeath ---------------------------------------------------------

function makeEnv(overrides: Partial<MeshDeathEnv> = {}): MeshDeathEnv {
  return {
    scene: new THREE.Scene(),
    elevation: null,
    width: 10,
    height: 10,
    isExplored: () => true,
    ...overrides,
  };
}

describe('stepMeshDeath', () => {
  it('while still fading: advances t and writes this frame\'s opacity; a body that toppled is NOT lowered (GH-3140), one that fell by a clip is -- returns "fading"', async () => {
    // No `wreck` clip: D4/D5 mean a wreck-carrying rig topples straight into
    // its wreck and never fades at all (see the topple describe block above)
    // -- this is the shape (a civilian's `down`-only GLB) that still reaches
    // this file's own Pixi-ported fade curve.
    const entity = await buildEntity(['idle', 'down']);
    entity.root.position.set(2, 7, 3);
    const dying = beginMeshDeath(entity);
    const env = makeEnv();
    stepMeshDeath(dying, TOPPLE_SECONDS, env); // completes the topple; it lies
    stepMeshDeath(dying, LYING_SECONDS, env); // ...and the fade starts at t=0

    const result = stepMeshDeath(dying, 0.1, env);

    expect(result).toBe('fading');
    expect(dying.t).toBeCloseTo(0.1, 10);
    // Break check (verified by hand, then reverted): comment out the
    // `setMeshDeathOpacity(d.swaps, meshDeathOpacity(d.t));` line in
    // `stepMeshDeath`. This assertion then reads 1.0 (the material's own
    // untouched default) instead of the faded value and goes red.
    // GH-3140: a body that lay is seen whole until the fade, so its fade goes to nothing, not to half: 0.1 s of 0.4 s.
    const opacityNow = dying.swaps[0].fade.opacity;
    expect(opacityNow).toBeCloseTo(0.75, 10);
    stepMeshDeath(dying, 0.25, env);
    expect(dying.swaps[0].fade.opacity).toBeCloseTo(0.125, 10);
    // The sink was written for an upright figure; it took a lying body under the ground whole.
    expect(entity.root.position.y).toBe(7);

    // A body that fell by its own clip and has no wreck to leave (no shipped file) fades as it always did, sink and all.
    const fell = await buildEntity({ clips: ['idle', 'fall'], clipSeconds: 0.04 });
    fell.root.position.set(2, 7, 3);
    const d2 = beginMeshDeath(fell);
    expect(d2.phase).toBe('falling');
    for (let k = 0; k < 20 && d2.phase === 'falling'; k++) stepMeshDeath(d2, 0.02, env);
    expect(d2.phase).toBe('fading');
    stepMeshDeath(d2, 0.1, env);
    expect(fell.root.position.y).toBeCloseTo(7 - meshDeathSinkPx(d2.t) * WORLD_Y_PER_LIFT_PIXEL, 10);
    expect(fell.root.position.y).toBeLessThan(7);
    // ...and to half, as it always did: it was never seen lying. 0.1 s, then 0.35 s, of 0.4 s.
    expect(d2.swaps[0].fade.opacity).toBeCloseTo(0.875, 10);
    stepMeshDeath(d2, 0.25, env);
    expect(d2.swaps[0].fade.opacity).toBeCloseTo(0.5625, 10);
  });

  it('at the topple boundary: starts the wreck one-shot but does not settle until its OWN clip duration has elapsed', async () => {
    // This fixture's wreck clip runs t=0..1 (buildFixtureGlb's own fixed
    // 1-second animInput) -- a stand-in for a real future animated
    // collapse, proving the settle phase genuinely waits for it rather than
    // assuming a duration of zero the way the earlier, pre-`{ once: true }`
    // implementation had to. A wreck-carrying rig topples first (D5) and the
    // swap onto the wreck one-shot is a one-frame CUT the instant the topple
    // completes -- TOPPLE_SECONDS here, not MESH_DEATH_SECONDS, since this
    // body never fades at all (D4).
    const entity = await buildEntity(['idle', 'down', 'wreck']);
    entity.root.position.set(1, 0, 1);
    const dying = beginMeshDeath(entity);
    const scene = new THREE.Scene();
    scene.add(entity.root);
    const env = makeEnv({ scene });

    // Break check (verified by hand, then reverted): in `stepMeshDeath`,
    // change the final `return 'fading';` (right after `d.settling = true`)
    // to instead build and return a `MeshWreck` immediately, in the SAME
    // call that starts the wreck one-shot. This assertion then goes red (a
    // `MeshWreck` object, not the string `'fading'`).
    const atBoundary = stepMeshDeath(dying, TOPPLE_SECONDS, env);
    expect(atBoundary).toBe('fading');
    expect(dying.phase).toBe('settling');
    expect(entity.currentClip).toBe('wreck');

    // Break check (verified by hand, then reverted): in `stepMeshDeath`'s
    // settle branch, drop the `!action.paused` half of the guard (always
    // treat the settle phase as finished on its very first tick). This
    // assertion then goes red (a `MeshWreck` comes back after only 0.1s of
    // a 1-second clip).
    const midSettle = stepMeshDeath(dying, 0.1, env);
    expect(midSettle).toBe('fading');

    const settled = stepMeshDeath(dying, 1.0, env); // comfortably past the remaining ~0.9s
    expect(settled).not.toBe('fading');
    expect(settled).not.toBe('removed');
  });

  it('becomes a MeshWreck at full opacity, on the ground, playing the wreck clip -- once settled', async () => {
    const entity = await buildEntity(['idle', 'down', 'wreck']);
    const originalMaterial = findMeshMaterial(entity);
    entity.root.position.set(4, 9, 6);
    const dying = beginMeshDeath(entity);

    const elevation = new Uint8Array(10 * 10);
    elevation[6 * 10 + 4] = 3; // row-major y*width+x, matching this codebase's other per-tile arrays (fog, etc.)
    const expectedGroundY = groundWorldY(elevation, 10, 10, 4, 6);
    expect(expectedGroundY).toBeGreaterThan(0); // sanity: the elevation array actually took effect

    const scene = new THREE.Scene();
    scene.add(entity.root);
    const env = makeEnv({ scene, elevation, isExplored: (x, y) => x === 4 && y === 6 });

    stepMeshDeath(dying, TOPPLE_SECONDS, env); // topple closes, wreck one-shot starts (D5: a cut, never a fade)
    const result = stepMeshDeath(dying, 1.5, env); // settles (fixture's wreck clip is 1s)

    expect(result).not.toBe('fading');
    expect(result).not.toBe('removed');
    const wreck = result as MeshWreck;
    expect(wreck.root).toBe(entity.root);
    expect(wreck.x).toBe(4);
    expect(wreck.y).toBe(6);
    expect(wreck.shown).toBe(true);
    expect(entity.root.visible).toBe(true);
    // Ground height, not the sunk death position.
    // Break check (verified by hand, then reverted): delete the
    // `d.entity.root.position.y = groundWorldY(...)` line in `stepMeshDeath`'s
    // settle branch. This assertion then reads the SUNK death position
    // (~8.9 world units, from `meshDeathSinkPx`'s max settle carried through
    // the whole fade) instead of the flat elevation-3 ground height
    // (~0.77) and goes red.
    expect(entity.root.position.y).toBeCloseTo(expectedGroundY, 10);
    expect(entity.currentClip).toBe('wreck');
    // Materials restored to the ORIGINAL, shared template material -- a
    // wreck draws at full opacity, matching Pixi's own addWreck.
    expect(findMeshMaterial(entity)).toBe(originalMaterial);
    // Still in the scene -- a wreck persists, it is not removed.
    expect(scene.children).toContain(entity.root);
  });

  it('starts a wreck HIDDEN when its tile has never been explored', async () => {
    const entity = await buildEntity(['idle', 'down', 'wreck']);
    entity.root.position.set(1, 0, 1);
    const dying = beginMeshDeath(entity);
    const scene = new THREE.Scene();
    scene.add(entity.root);
    // Break check (verified by hand, then reverted): in `stepMeshDeath`,
    // replace `env.isExplored(x, y)` with a hardcoded `true` for the wreck's
    // `shown` computation. This assertion then reads `true` instead of
    // `false` and goes red.
    const env = makeEnv({ scene, isExplored: () => false });

    stepMeshDeath(dying, TOPPLE_SECONDS, env); // topple closes, wreck one-shot starts
    const result = stepMeshDeath(dying, 1.5, env) as MeshWreck;

    expect(result.shown).toBe(false);
    expect(entity.root.visible).toBe(false);
  });

  it('is REMOVED, not persisted, when the GLB has no wreck clip', async () => {
    const entity = await buildEntity(['idle', 'down']); // no wreck clip
    entity.root.position.set(1, 0, 1);
    const dying = beginMeshDeath(entity);
    const scene = new THREE.Scene();
    scene.add(entity.root);
    const env = makeEnv({ scene });

    // No wreck clip: the topple's own completion (D5) falls through to
    // `beginFadePhase` rather than `startWreck`, so this body still needs
    // the FULL fade window on top of the topple before it is torn down.
    // Break check (verified by hand, then reverted): in `stepMeshDeath`'s
    // `toppling` branch, change `if (d.entity.actions.has('wreck'))
    // startWreck(d, true); else beginFadePhase(d);` to always call
    // `startWreck(d, true)`. `applyMeshClip` then silently resolves the
    // missing `wreck` clip to `idle` (its own existing fallback for a
    // genuinely missing clip), `d.wreckAction` reads `null`, and the entity
    // is neither removed nor ever settles into a real `MeshWreck` -- stuck
    // fading forever instead of the intended no-wreck-clip removal.
    stepMeshDeath(dying, TOPPLE_SECONDS, env); // topple closes; it lies (no wreck)
    stepMeshDeath(dying, LYING_SECONDS, env); // the fade starts
    const result = stepMeshDeath(dying, MESH_DEATH_SECONDS, env);

    expect(result).toBe('removed');
    expect(scene.children).not.toContain(entity.root);
  });

  it('freezes the wreck pose permanently -- a later mixer.update does not move it', async () => {
    const entity = await buildEntity(['idle', 'down', 'wreck']);
    entity.root.position.set(1, 0, 1);
    const dying = beginMeshDeath(entity);
    const scene = new THREE.Scene();
    scene.add(entity.root);
    const env = makeEnv({ scene });

    stepMeshDeath(dying, TOPPLE_SECONDS, env); // topple closes, wreck one-shot starts
    stepMeshDeath(dying, 1.5, env); // settles -- the clip's own duration (1s) has elapsed

    const bone = findBone(entity);
    const frozen = bone.quaternion.clone();
    // Sanity: the settled pose is the clip's genuine END rotation, not the
    // identity bind pose -- proof this is testing a real held ANIMATION
    // frame (`THREE.LoopOnce` + `clampWhenFinished`), not merely a value
    // that never moved because nothing ever played.
    expect(frozen.x).not.toBeCloseTo(0, 3);
    // `stepMeshDeath`'s settle branch deliberately does NOT call
    // `disposeMeshUnitEntity` here -- see that function's own doc comment
    // for why calling it would be actively wrong (it calls
    // `restoreOriginalState`, snapping every bound property back to BIND
    // pose, not holding the last-drawn one -- measured against the real
    // `art/meshes/inf_squad.glb`, where bind pose shows the standing AND
    // prone geometry both visible at once). The freeze this test asserts is
    // therefore entirely `THREE.LoopOnce` + `clampWhenFinished`'s own doing
    // (`_effectiveTimeScale = paused ? 0 : timeScale`, `AnimationAction.js`)
    // -- a later `mixer.update` call is a real, if harmless, no-op.
    //
    // Break check (verified by hand, then reverted): in `applyMeshClip`
    // (`mesh-unit.ts`), change the `once: true` branch's `next.
    // clampWhenFinished = true` to `false` (leaving `LoopOnce` alone). Per
    // `AnimationAction.js`'s own finish handling, a `LoopOnce` action that
    // is NOT clamped sets `enabled = false` instead of `paused = true` --
    // and this file's settle guard checks `.paused`, so `stepMeshDeath`
    // then never reports the wreck settled at all: four tests in this
    // file go red, not just this one (`at the topple boundary`, `becomes a
    // MeshWreck`, `starts a wreck HIDDEN` all time out waiting for a
    // `MeshWreck` that never arrives). THIS test goes red on its OWN sanity
    // line above (`frozen.x` reads back at identity, not the rotated end
    // pose) rather than on the freeze assertion itself: with no clamp, the
    // wreck action falls back to whatever `applyMeshClip`'s DEFAULT branch
    // would have given it, and the two `stepMeshDeath` calls above never
    // let it settle before `frozen` is captured.
    entity.mixer.update(0.37);
    expect(bone.quaternion.equals(frozen)).toBe(true);
  });

  it('falling: no opacity write, no sink, mixer advances; becomes settling only once the fall action pauses', async () => {
    const entity = await buildEntity(['idle', 'fall', 'wreck']); // fixture clips are 1 s
    entity.root.position.set(1, 4, 1);
    const scene = new THREE.Scene();
    scene.add(entity.root);
    const dying = beginMeshDeath(entity, 5);
    const env = makeEnv({ scene });
    const material = findMeshMaterial(entity);

    expect(stepMeshDeath(dying, 0.5, env)).toBe('fading');
    expect(dying.phase).toBe('falling');
    expect(material.opacity).toBe(1); // Break: call beginMeshDeathFade in the fall path -- a clone at < 1 appears
    expect(entity.root.position.y).toBe(4);

    expect(stepMeshDeath(dying, 0.6, env)).toBe('fading'); // fall (1 s) has now paused; wreck starts
    expect(dying.phase).toBe('settling');
    expect(entity.currentClip).toBe('wreck');
    expect(dying.swaps).toHaveLength(0);

    stepMeshDeath(dying, 0.5, env);
    const done = stepMeshDeath(dying, 0.6, env);
    expect(done).not.toBe('fading');
    expect(done).not.toBe('removed');
    expect((done as MeshWreck).root).toBe(entity.root);
    expect(material.opacity).toBe(1);
  });

  it('a template with fall but no wreck is impossible by contract; the module still removes it after the fall', async () => {
    const entity = await buildEntity(['idle', 'fall']);
    const scene = new THREE.Scene();
    scene.add(entity.root);
    const dying = beginMeshDeath(entity);
    const env = makeEnv({ scene });
    stepMeshDeath(dying, 1.1, env);
    expect(dying.phase).toBe('fading');
    let result: ReturnType<typeof stepMeshDeath> = 'fading';
    for (let i = 0; i < 6 && result === 'fading'; i++) result = stepMeshDeath(dying, 0.1, env);
    expect(result).toBe('removed');
    expect(scene.children).not.toContain(entity.root);
  });

  it('and that fade, with no topple before it, runs the mixer as it always did (a toppled body\'s does not: civilian-stays-down.test.ts)', async () => {
    const entity = await buildEntity(['idle', 'fall']);
    const scene = new THREE.Scene();
    scene.add(entity.root);
    const dying = beginMeshDeath(entity);
    const env = makeEnv({ scene });
    stepMeshDeath(dying, 1.1, env);
    expect(dying.phase).toBe('fading');
    expect(dying.topple).toBeNull();
    const before = entity.mixer.time;
    expect(stepMeshDeath(dying, 0.1, env)).toBe('fading');
    expect(entity.mixer.time).toBeCloseTo(before + 0.1, 9);
  });
});

// --- pushMeshWreck / updateMeshWrecks ---------------------------------------

describe('pushMeshWreck', () => {
  it('evicts the OLDEST wreck once max is exceeded, removing it from the scene', () => {
    const scene = new THREE.Scene();
    const roots = [0, 1, 2].map(() => new THREE.Object3D());
    const wrecks: MeshWreck[] = [];

    pushMeshWreck(wrecks, { root: roots[0], x: 0, y: 0, shown: true }, scene, 2);
    pushMeshWreck(wrecks, { root: roots[1], x: 1, y: 0, shown: true }, scene, 2);
    pushMeshWreck(wrecks, { root: roots[2], x: 2, y: 0, shown: true }, scene, 2);

    expect(wrecks).toHaveLength(2);
    // Break check (verified by hand, then reverted): swap `wrecks.shift()`
    // for `wrecks.pop()` in `pushMeshWreck`. This assertion then reads
    // `[roots[0], roots[1]]` (the NEWEST evicted instead of the oldest) and
    // goes red.
    expect(wrecks.map((w) => w.root)).toEqual([roots[1], roots[2]]);
  });
});

describe('updateMeshWrecks', () => {
  it('reveals a wreck once its tile is explored, and never re-hides it once shown', () => {
    const rootA = new THREE.Object3D();
    rootA.visible = false;
    const rootB = new THREE.Object3D();
    rootB.visible = false;
    const wrecks: MeshWreck[] = [
      { root: rootA, x: 1, y: 1, shown: false },
      { root: rootB, x: 5, y: 5, shown: false },
    ];

    updateMeshWrecks(wrecks, (x, y) => x === 1 && y === 1);
    expect(wrecks[0].shown).toBe(true);
    expect(rootA.visible).toBe(true);
    expect(wrecks[1].shown).toBe(false);
    expect(rootB.visible).toBe(false);

    // Break check (verified by hand, then reverted): change
    // `if (!w.shown && isExplored(w.x, w.y))` to the unconditional
    // `if (isExplored(w.x, w.y))` in `updateMeshWrecks`. Calling with an
    // `isExplored` that now always returns false would flip an
    // already-shown wreck back to hidden -- this assertion (still `true`
    // after that call) goes red.
    updateMeshWrecks(wrecks, () => false);
    expect(wrecks[0].shown).toBe(true);
    expect(rootA.visible).toBe(true);
  });
});

describe('the death fade keeps a vehicle\'s team mark (L3, GH-943)', () => {
  const MARK = {
    roof: { x: [-1.7, -0.4], z_half: 0.7, y: [2.28, 2.56], min_ny: 0.6 },
    band: { x: [-1.7, -0.4], y: [2.12, 2.3], min_nz: 0.6 },
    exclude_uv: [[0.28149, 0.21069], [0.26978, 0.26538], [0.86938, 0.82397]],
    exclude_radius: 0.0002,
    luma: 0.17655,
  };

  it('the fade clone carries the hook, so the mark does not pop off for the 0.4 s of the fade', () => {
    const base = new THREE.MeshStandardMaterial({ map: new THREE.DataTexture(new Uint8Array([1, 2, 3, 255]), 1, 1) });
    base.userData = { rl_team_mark: MARK };
    const variant = new VehicleTeamMaterials(new TeamMaskSlots(['#2F6FD9', '#D93A2B', '#F2E8D5'])).materialFor(base, 0);
    expect(teamHookOf(variant)).toBeDefined();
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.BufferGeometry(), variant));
    const [swap] = beginMeshDeathFade(root);
    const fade = swap!.fade;
    expect(fade).not.toBe(variant);
    expect(teamHookOf(fade)).toBe(teamHookOf(variant));
    expect(fade.customProgramCacheKey()).toContain(TEAM_MASK_PROGRAM_KEY);
    const shader = { uniforms: {}, vertexShader: THREE.ShaderChunk.meshphysical_vert, fragmentShader: THREE.ShaderChunk.meshphysical_frag };
    fade.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain('rlTeamMask');
    expect(shader.vertexShader).toContain('vMarkPos = position;');
    expect(fade.transparent).toBe(true);
  });

  it('a material with no mark fades exactly as before: no hook, no key', () => {
    const plain = new THREE.MeshStandardMaterial();
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.BufferGeometry(), plain));
    const fade = beginMeshDeathFade(root)[0]!.fade;
    expect(teamHookOf(fade)).toBeUndefined();
    expect(fade.customProgramCacheKey()).not.toContain(TEAM_MASK_PROGRAM_KEY);
  });
});
