/**
 * GH-3106's follow-up: a killed civilian stays down.
 *
 * A civilian's GLB carries `idle`, `move` and `down` and no `wreck`, so her death is the generic topple and then the
 * 0.4 s fade (`mesh-death.ts`). The fade used to advance the mixer, and the living clip it was still playing wrote the
 * standing pose back over the topple: she fell over in half a second, stood up again, and faded standing. Seen in play
 * on 0.140.0 (and on Low in 0.139.0; GH-3106 moved High and Medium onto the same path).
 *
 * This reads the four SHIPPED files, because a fixture's one bone cannot show a clip un-toppling a figure: every step
 * of the fade, the head is where the topple left it, and so is every other bone.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseGlbHeadless } from './headless-gltf';
import { applyMeshClip } from './mesh-clip';
import {
  LYING_SECONDS, MESH_DEATH_SECONDS, TOPPLE_SECONDS, beginMeshDeath, stepMeshDeath, type DyingMeshUnit, type MeshDeathEnv,
} from './mesh-death';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitEntity, type MeshUnitTemplate } from './mesh-unit';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';

const CIVILIANS = fileURLToPath(new URL('../../../../../art/meshes/civilians/', import.meta.url));
const FILES = readdirSync(CIVILIANS).filter((f) => f.endsWith('.glb')).sort();

async function templateOf(file: string): Promise<MeshUnitTemplate> {
  const gltf = await parseGlbHeadless(readFileSync(`${CIVILIANS}${file}`));
  return buildMeshUnitTemplate(gltf, 'civilian', file, TEXTURED_INFANTRY_TYPES.has('civilians'));
}

/** A civilian of `t` in `scene`, `seconds` into `clip`. */
function living(t: MeshUnitTemplate, scene: THREE.Scene, clip: 'idle' | 'move' | 'down', at = 3, seconds = 0.31): MeshUnitEntity {
  const e = instantiateMeshUnit(t, 'civilians');
  e.root.position.set(at, 0, 3);
  scene.add(e.root);
  applyMeshClip(e, clip, { cut: true });
  e.mixer.update(seconds);
  return e;
}

const bonesOf = (e: MeshUnitEntity): THREE.Bone[] => {
  const out: THREE.Bone[] = [];
  e.root.traverse((o) => {
    if ((o as THREE.Bone).isBone) out.push(o as THREE.Bone);
  });
  return out;
};

/** The bone that is highest while she stands: the top of her head. Named once, alive, and followed from then on (the
 *  highest bone of a LYING body is a hand or a foot, whichever the stride left up). */
function headBone(e: MeshUnitEntity): THREE.Bone {
  e.root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let top: THREE.Bone | null = null;
  let y = -Infinity;
  for (const b of bonesOf(e)) {
    const h = b.getWorldPosition(v).y;
    if (h > y) [top, y] = [b, h];
  }
  if (top === null) throw new Error('no bones');
  return top;
}

/** How high `bone` is over the unit's own origin, so the fade's sink is not read as a fall. */
function heightOf(e: MeshUnitEntity, bone: THREE.Bone): number {
  e.root.updateMatrixWorld(true);
  return bone.getWorldPosition(new THREE.Vector3()).y - e.root.position.y;
}

/** Every bone's own place, turn and size: the pose, to the bit. */
const pose = (e: MeshUnitEntity): number[] =>
  bonesOf(e).flatMap((b) => [...b.position.toArray(), ...b.quaternion.toArray(), ...b.scale.toArray()]);

const env = (scene: THREE.Scene): MeshDeathEnv => ({ scene, elevation: null, width: 10, height: 10, isExplored: () => true });

interface Fall {
  /** Head height while she lived, */
  standing: number;
  /** at the step the topple ended, */
  landed: number;
  /** and at every step of the fade after it. */
  fade: number[];
  landedPose: number[];
  fadePoses: number[][];
}

/** One death at `fps`, read step by step until the body is removed. */
function fall(e: MeshUnitEntity, scene: THREE.Scene, fps: number): Fall {
  const top = headBone(e);
  const head = (who: MeshUnitEntity): number => heightOf(who, top);
  const standing = head(e);
  const d = beginMeshDeath(e, 7, { x: 5, y: 4 });
  expect(d.phase).toBe('toppling');
  const dt = 1 / fps;
  const world = env(scene);
  let landed = Number.NaN;
  let landedPose: number[] = [];
  const fade: number[] = [];
  const fadePoses: number[][] = [];
  for (let k = 0; k < 10 * fps; k++) {
    const was = d.phase;
    const result = stepMeshDeath(d, dt, world);
    if (result === 'removed') return { standing, landed, fade, landedPose, fadePoses };
    expect(result).toBe('fading');
    // GH-3140: she lies whole for LYING_SECONDS before the fade; "the fade" below is all the time she is down.
    if (was === 'toppling' && d.phase === 'lying') {
      landed = head(e);
      landedPose = pose(e);
    } else if (was === 'lying' || was === 'fading') {
      fade.push(head(e));
      fadePoses.push(pose(e));
    }
  }
  throw new Error('the death never ended');
}

/** How high the top of her head may rest, as a share of her standing height: measured 0.10 to 0.17 on the adults and
 *  0.24 to 0.28 on the child (GH-3140), each bound a little over its file's worst. */
const HEAD_REST: Record<string, number> = {
  'civilian_child.glb': 0.3,
  'civilian_woman.glb': 0.2,
  'farm_worker.glb': 0.2,
  'office_worker.glb': 0.2,
};

describe('a killed civilian stays down through the fade (the four shipped files)', () => {
  it('finds all four on disk', () => {
    expect(FILES).toEqual(['civilian_child.glb', 'civilian_woman.glb', 'farm_worker.glb', 'office_worker.glb']);
  });

  for (const file of FILES) {
    for (const clip of ['idle', 'move'] as const) {
      for (const fps of [20, 60, 144]) {
        it(`${file}, killed in ${clip}, at ${fps} fps: the head never rises after the topple ends, and no bone moves`, async () => {
          const scene = new THREE.Scene();
          const f = fall(living(await templateOf(file), scene, clip), scene, fps);
          // She stood, and she is down. Since GH-3140 she lies ON the ground and not half under it, so the top of her
          // head is as far up as the body is thick where it rests: 0.10 to 0.17 of her standing height on the three
          // adults and 0.24 to 0.28 on the child, whose head is a quarter of her height (read 32 times through each
          // clip, on all four files).
          expect(f.standing).toBeGreaterThan(0.3);
          expect(f.landed).toBeGreaterThan(0);
          expect(f.landed).toBeLessThan(f.standing * HEAD_REST[file]);
          // She is drawn down for all of it: the time she lies and the 0.4 s fade, less the steps that entered them.
          expect(f.fade.length).toBeGreaterThanOrEqual(Math.floor((LYING_SECONDS + MESH_DEATH_SECONDS) * fps) - 2);
          expect(f.fade.length).toBeGreaterThan(0);
          for (const [k, h] of f.fade.entries()) expect(h, `fade step ${k + 1}`).toBeLessThanOrEqual(f.landed + 1e-9);
          // And she does not walk, sway or breathe lying there: the pose the topple left is the pose that fades.
          for (const [k, p] of f.fadePoses.entries()) expect(p, `fade step ${k + 1}`).toEqual(f.landedPose);
        });
      }
    }
  }

  it('at 32 times through the idle (2 s long) and the walk (0.63 s), all four files: down, and never up again', async () => {
    let worst = 0;
    for (const file of FILES) {
      const t = await templateOf(file);
      for (const clip of ['idle', 'move'] as const) {
        for (let k = 0; k < 32; k++) {
          const scene = new THREE.Scene();
          const f = fall(living(t, scene, clip, 3, (k * 2) / 32), scene, 30);
          worst = Math.max(worst, f.landed / f.standing);
          expect(f.landed, `${file} ${clip} phase ${k}`).toBeGreaterThan(0);
          expect(f.landed, `${file} ${clip} phase ${k}`).toBeLessThan(f.standing * HEAD_REST[file]);
          for (const p of f.fadePoses) expect(p, `${file} ${clip} phase ${k}`).toEqual(f.landedPose);
        }
      }
    }
    // The bounds are not slack by an order: the child's head rests a real fraction of her height off the ground.
    expect(worst).toBeGreaterThan(0.2);
  }, 300_000);

  it('killed part-way through a change of clip (0.05 s into the blend): she stays down in the blended pose', async () => {
    for (const file of FILES) {
      const t = await templateOf(file);
      for (const [from, to] of [['idle', 'move'], ['idle', 'down'], ['down', 'idle']] as const) {
        const scene = new THREE.Scene();
        const e = living(t, scene, from);
        applyMeshClip(e, to);
        e.mixer.update(0.05);
        // The blend is in flight: this is not the cut the other cases start from.
        expect(e.fades.size, `${file} ${from} to ${to}`).toBeGreaterThan(0);
        const d = beginMeshDeath(e, 7, { x: 5, y: 4 });
        const world = env(scene);
        while (d.phase === 'toppling') stepMeshDeath(d, 1 / 60, world);
        // GH-3140: one killed on her way down to the crawl is not tipped, and goes on down: read her once she is there.
        if (to === 'down') for (let k = 0; k < 15; k++) stepMeshDeath(d, 1 / 60, world);
        const landed = pose(e);
        let result: ReturnType<typeof stepMeshDeath> = 'fading';
        let steps = 0;
        for (; steps < 600 && result === 'fading'; steps++) {
          result = stepMeshDeath(d, 1 / 60, world);
          if (result === 'fading') expect(pose(e), `${file} ${from} to ${to}, fade step ${steps + 1}`).toEqual(landed);
        }
        expect(result).toBe('removed');
        expect(steps).toBeGreaterThan(20);
      }
    }
  });

  it('steps of no time move nothing and lose nothing, mid-topple and mid-fade (the pause menu is not this: a death runs on under it, on the frame clock)', async () => {
    const scene = new THREE.Scene();
    const e = living(await templateOf(FILES[1]), scene, 'move');
    const d = beginMeshDeath(e, 7, { x: 5, y: 4 });
    const world = env(scene);
    const held = (): void => {
      const [t, p, y] = [d.t, pose(e), e.root.position.y];
      for (let k = 0; k < 30; k++) expect(stepMeshDeath(d, 0, world)).toBe('fading');
      expect(d.t).toBe(t);
      expect(pose(e)).toEqual(p);
      expect(e.root.position.y).toBe(y);
    };
    for (let k = 0; k < 15; k++) stepMeshDeath(d, 1 / 60, world);
    expect(d.phase).toBe('toppling');
    held();
    while (d.phase === 'toppling') stepMeshDeath(d, 1 / 60, world);
    const landed = pose(e);
    for (let k = 0; k < 10; k++) stepMeshDeath(d, 1 / 60, world);
    expect(d.phase).toBe('lying');
    held();
    while (d.phase === 'lying') stepMeshDeath(d, 1 / 60, world);
    for (let k = 0; k < 10; k++) stepMeshDeath(d, 1 / 60, world);
    expect(d.phase).toBe('fading');
    held();
    expect(pose(e)).toEqual(landed);
    let result: ReturnType<typeof stepMeshDeath> = 'fading';
    for (let k = 0; k < 60 && result === 'fading'; k++) result = stepMeshDeath(d, 1 / 60, world);
    expect(result).toBe('removed');
  });

  it('two civilians of one template, killed a frame apart: each stays down through its own fade, and the first leaving does not raise the second', async () => {
    const scene = new THREE.Scene();
    const t = await templateOf(FILES[1]);
    const a = living(t, scene, 'idle', 3);
    const b = living(t, scene, 'move', 4);
    const world = env(scene);
    const dt = 1 / 60;
    const tops = new Map<MeshUnitEntity, THREE.Bone>([[a, headBone(a)], [b, headBone(b)]]);
    const head = (e: MeshUnitEntity): number => heightOf(e, tops.get(e)!);
    const da = beginMeshDeath(a, 7, { x: 5, y: 4 });
    stepMeshDeath(da, dt, world);
    const db = beginMeshDeath(b, 8, { x: 5, y: 4 });
    const landed = new Map<DyingMeshUnit, number>();
    const gone = new Map<DyingMeshUnit, number>();
    for (let k = 1; gone.size < 2 && k < 600; k++) {
      for (const [d, e] of [[da, a], [db, b]] as const) {
        if (gone.has(d)) continue;
        const was = d.phase;
        if (stepMeshDeath(d, dt, world) === 'removed') {
          gone.set(d, k);
          continue;
        }
        if (was === 'toppling' && d.phase === 'lying') landed.set(d, head(e));
        else if (was === 'lying' || was === 'fading') expect(head(e), `step ${k}`).toBeLessThanOrEqual((landed.get(d) ?? Number.NaN) + 1e-9);
      }
    }
    expect(landed.size).toBe(2);
    // The second was killed one frame later and leaves one frame later; it was still fading when the first was disposed.
    expect((gone.get(db) ?? 0) - (gone.get(da) ?? 0)).toBe(1);
    expect(a.root.parent).toBeNull();
    expect(b.root.parent).toBeNull();
  });

  it('the topple is as long as it was: half a second; then she lies, and the fade is made when it starts', async () => {
    const scene = new THREE.Scene();
    const e = living(await templateOf(FILES[0]), scene, 'idle');
    const d = beginMeshDeath(e, 7, null);
    const world = env(scene);
    let steps = 0;
    while (d.phase === 'toppling') {
      stepMeshDeath(d, 1 / 60, world);
      steps++;
    }
    expect(Math.abs(steps / 60 - TOPPLE_SECONDS)).toBeLessThan(2 / 60);
    expect(d.phase).toBe('lying');
    expect(d.swaps.length).toBe(0);
    while (d.phase === 'lying') stepMeshDeath(d, 1 / 60, world);
    expect(d.phase).toBe('fading');
    expect(d.swaps.length).toBeGreaterThan(0);
  });
});
