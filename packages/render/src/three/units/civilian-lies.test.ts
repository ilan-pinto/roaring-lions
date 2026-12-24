/**
 * GH-3140: a killed civilian lies ON the ground, and is seen lying.
 *
 * A civilian's file has no wreck to leave, so her death is the generic topple and then a fade (`mesh-death.ts`). After
 * GH-3106's follow-up she no longer stood up again, and what was left showed: the topple turned her about the ground
 * point under her hips, so she landed with her centre line AT ground level, 25 to 70% of her under it; the fade then
 * lowered her 0.23 m more, a sink written for an upright figure; one killed while pinned was tipped a quarter turn out
 * of the crawl she was held in; and she was gone 0.4 s after landing.
 *
 * Bones cannot see a buried body (a head bone 2 cm under the ground is a face 12 cm under it), so this reads every
 * skinned VERTEX of the four shipped files, in metres.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { followFarShadow, setFarShadow } from './far-shadow';
import { parseGlbHeadless } from './headless-gltf';
import { advanceMeshClipFades, applyMeshClip } from './mesh-clip';
import {
  LYING_SECONDS,
  MESH_DEATH_SECONDS,
  TOPPLE_SECONDS,
  beginMeshDeath,
  stepMeshDeath,
  type DyingMeshUnit,
  type KillerRef,
  type MeshDeathEnv,
} from './mesh-death';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitEntity, type MeshUnitTemplate } from './mesh-unit';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';

const CIVILIANS = fileURLToPath(new URL('../../../../../art/meshes/civilians/', import.meta.url));
const MESHES = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));
const FILES = readdirSync(CIVILIANS)
  .filter((f) => f.endsWith('.glb'))
  .sort();
/** Metres to a world unit: a tile is 3 m (a literal, not the renderer's own constant). */
const M = 3;
/** The issue's bound: nothing more than 5 cm under the ground. */
const UNDER_M = 0.05;
/** She stands at world (3, 3) facing +x; the killers are in front, behind, to each side, and nobody. */
const KILLERS: readonly (readonly [string, KillerRef | null])[] = [
  ['in front', { x: 5, y: 3 }],
  ['behind', { x: 1, y: 3 }],
  ['to one side', { x: 3, y: 5 }],
  ['to the other', { x: 3, y: 1 }],
  ['nobody', null],
];

async function templateOf(file: string): Promise<MeshUnitTemplate> {
  const gltf = await parseGlbHeadless(readFileSync(`${CIVILIANS}${file}`));
  return buildMeshUnitTemplate(gltf, 'civilian', file, TEXTURED_INFANTRY_TYPES.has('civilians'));
}

function living(t: MeshUnitTemplate, scene: THREE.Scene, clip: 'idle' | 'move' | 'down', seconds: number): MeshUnitEntity {
  const e = instantiateMeshUnit(t, 'civilians');
  e.root.position.set(3, 0, 3);
  scene.add(e.root);
  applyMeshClip(e, clip, { cut: true });
  e.mixer.update(seconds);
  return e;
}

const env = (scene: THREE.Scene): MeshDeathEnv => ({ scene, elevation: null, width: 10, height: 10, isExplored: () => true });

interface Body {
  /** The lowest and highest skinned vertex over the ground (y = 0), in metres. */
  readonly low: number;
  readonly high: number;
  /** The share of her vertices more than 5 cm under the ground. */
  readonly under: number;
  readonly count: number;
}

/** Every skinned vertex of `e` as it is drawn now. */
function body(e: MeshUnitEntity): Body {
  e.root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let low = Infinity;
  let high = -Infinity;
  let under = 0;
  let count = 0;
  e.root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      const y = mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).y * M;
      low = Math.min(low, y);
      high = Math.max(high, y);
      if (y < -UNDER_M) under++;
      count++;
    }
  });
  return { low, high, under: under / count, count };
}

const pose = (e: MeshUnitEntity): number[] => {
  const out: number[] = [];
  e.root.traverse((o) => {
    if ((o as THREE.Bone).isBone) out.push(...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray());
  });
  return out;
};

/** The lowest opacity any of her materials has now. */
function opacity(e: MeshUnitEntity): number {
  let least = 1;
  e.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) least = Math.min(least, m.opacity);
  });
  return least;
}

/** How many of her meshes the sun's shadow pass would draw now. */
function casting(e: MeshUnitEntity): number {
  let n = 0;
  e.root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && o.castShadow) n++;
  });
  return n;
}

interface Frame {
  readonly phase: DyingMeshUnit['phase'];
  readonly casts: number;
  readonly body: Body;
  readonly rootY: number;
  readonly opacity: number;
  readonly pose: number[];
}

/** One death at `fps`, every frame that is drawn (the call that removes her draws nothing). */
function die(e: MeshUnitEntity, scene: THREE.Scene, killer: KillerRef | null, fps = 60): { d: DyingMeshUnit; frames: Frame[] } {
  const d = beginMeshDeath(e, 5, killer);
  const world = env(scene);
  const frames: Frame[] = [];
  for (let k = 0; k < 40 * fps; k++) {
    if (stepMeshDeath(d, 1 / fps, world) !== 'fading') return { d, frames };
    frames.push({
      phase: d.phase,
      casts: casting(e),
      body: body(e),
      rootY: e.root.position.y,
      opacity: opacity(e),
      pose: pose(e),
    });
  }
  throw new Error('the death never ended');
}

describe('GH-3140: a killed civilian lies on the ground and is seen lying (the shipped files)', () => {
  it('finds the four civilians', () => {
    expect(FILES).toEqual(['civilian_child.glb', 'civilian_woman.glb', 'farm_worker.glb', 'office_worker.glb']);
  });

  it.each(FILES)(
    '%s killed standing or walking: from the kill to her last frame, nothing is more than 5 cm under the ground',
    async (file) => {
      const t = await templateOf(file);
      let frames = 0;
      for (const [clip, times] of [
        ['idle', [0.31, 1, 1.7]],
        ['move', [0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.75, 0.9]],
      ] as const) {
        for (const at of times) {
          for (const [who, killer] of KILLERS) {
            const scene = new THREE.Scene();
            const e = living(t, scene, clip, at);
            const alive = body(e);
            // The living pose stands on the ground: the bound below is about the death, not the clip.
            expect(alive.low, `${file} alive in ${clip}`).toBeGreaterThan(-UNDER_M);
            const run = die(e, scene, killer);
            for (const [k, f] of run.frames.entries()) {
              const when = `${file} from ${clip} at ${at} s, killed by ${who}, frame ${k + 1} (${f.phase})`;
              expect(f.body.low, `${when}: lowest point, m`).toBeGreaterThan(-UNDER_M);
              // The code reads a few hundred of her vertices each frame, not all of them. Read in full here, her lowest
              // point is never more than 15 mm under where it is held (8.5 mm at worst when this was written; with
              // each bone's outermost vertex kept along the six axes alone it is 19 to 41 mm).
              expect(f.body.low, `${when}: under where it is held, m`).toBeGreaterThan(Math.min(0, alive.low) - 0.015);
              // And she is not lifted off it either: her lowest point stays where a body tipping over its own edge has it.
              expect(f.body.low, `${when}: floats`).toBeLessThan(Math.max(0, alive.low) + 0.01);
              frames++;
            }
            // Down: once she has landed nothing of her is higher than a lying body is thick, or than a limb the stride left up.
            const landed = run.frames.filter((f) => f.phase !== 'toppling');
            expect(landed.length).toBeGreaterThan(0);
            // Flat: under half her standing height (0.24 to 0.41 of it when this was written; propped at 45 degrees she is 0.7).
            for (const f of landed) expect(f.body.high, `${file} ${clip} ${who}: still up`).toBeLessThan(0.5 * alive.high);
          }
        }
      }
      expect(frames).toBeGreaterThan(1000);
    },
    300_000
  );

  it.each(FILES)(
    '%s lies whole for LYING_SECONDS, then fades for 0.4 s where she lies: never lowered, never moved',
    async (file) => {
      const t = await templateOf(file);
      for (const fps of [30, 60, 144]) {
        for (const [who, killer] of [KILLERS[0], KILLERS[1], KILLERS[4]]) {
          const scene = new THREE.Scene();
          const e = living(t, scene, 'idle', 0.31);
          const run = die(e, scene, killer, fps);
          const phases = run.frames.map((f) => f.phase);
          const when = `${file} at ${fps} fps, killed by ${who}`;
          // In order, each one once: she falls, lies, fades.
          expect([...new Set(phases)], when).toEqual(['toppling', 'lying', 'fading']);
          const count = (p: Frame['phase']): number => phases.filter((x) => x === p).length;
          // The fall is still half a second; the frame that ends it is the first one lying.
          expect(Math.abs(count('toppling') / fps - TOPPLE_SECONDS), `${when}: the fall`).toBeLessThan(1.5 / fps);
          expect(Math.abs(count('lying') / fps - LYING_SECONDS), `${when}: lying`).toBeLessThan(1.5 / fps);
          expect(Math.abs(count('fading') / fps - MESH_DEATH_SECONDS), `${when}: the fade`).toBeLessThan(1.5 / fps);
          const down = run.frames.filter((f) => f.phase !== 'toppling');
          for (const [k, f] of down.entries()) {
            expect(f.rootY, `${when}: lowered on frame ${k + 1} lying`).toBe(0);
            expect(f.pose, `${when}: moved on frame ${k + 1} lying`).toEqual(down[0].pose);
            // Whole while she lies; thinning only in the fade.
            if (f.phase === 'lying') expect(f.opacity, `${when}: frame ${k + 1} lying`).toBe(1);
          }
        }
      }
    },
    300_000
  );

  it.each(FILES)(
    '%s fades to nothing: the last frame she is drawn on is one step short of gone',
    async (file) => {
      // To half and then removed, she went from a solid body to nothing between two frames, at half strength.
      const t = await templateOf(file);
      for (const fps of [20, 30, 60, 144]) {
        for (const clip of ['idle', 'down'] as const) {
          const scene = new THREE.Scene();
          const e = living(t, scene, clip, 0.31);
          const fade = die(e, scene, { x: 5, y: 3 }, fps).frames.filter((f) => f.phase === 'fading');
          const when = `${file} killed in ${clip} at ${fps} fps`;
          expect(fade.length, when).toBeGreaterThan(0.4 * fps - 1);
          // A straight line from whole to nothing over 0.4 s (a literal): the first frame of the fade is the last whole one.
          fade.forEach((f, k) => expect(f.opacity, `${when}, frame ${k}`).toBeCloseTo(Math.max(0, 1 - k / fps / 0.4), 6));
          for (let k = 1; k < fade.length; k++) expect(fade[k].opacity, `${when}, frame ${k}`).toBeLessThan(fade[k - 1].opacity);
          // One step of the fade is 1 / (0.4 fps) of her: at most that is left when she is removed.
          expect(fade.at(-1)?.opacity, when).toBeLessThan(1 / (0.4 * fps) + 1e-6);
        }
      }
    },
    300_000
  );

  it.each(FILES)(
    '%s takes her shadow with her: it is cast while she is more than half there, and on no frame after',
    async (file) => {
      // A shadow map has no half strength: a caster is in the pass or out of it. Left in to the end, a body that was
      // nearly gone still threw a full shadow, and the shadow went out a frame after her.
      const t = await templateOf(file);
      for (const fps of [20, 30, 60, 144]) {
        for (const clip of ['idle', 'move', 'down'] as const) {
          const scene = new THREE.Scene();
          const e = living(t, scene, clip, 0.31);
          const alive = casting(e);
          expect(alive, `${file}: meshes that cast`).toBeGreaterThan(0);
          const run = die(e, scene, { x: 5, y: 3 }, fps).frames;
          const when = `${file} killed in ${clip} at ${fps} fps`;
          // Tipping and lying, all of her casts.
          const before = run.filter((f) => f.phase !== 'fading');
          expect(before.length, when).toBeGreaterThan(LYING_SECONDS * fps - 2);
          for (const [k, f] of before.entries()) expect(f.casts, `${when}: frame ${k + 1} (${f.phase})`).toBe(alive);
          const fade = run.filter((f) => f.phase === 'fading');
          for (const [k, f] of fade.entries())
            expect(f.casts, `${when}: fade frame ${k}, at ${f.opacity.toFixed(3)} of her`).toBe(f.opacity > 0.5 ? alive : 0);
          // Half of the 0.4 s fade each way (literals), give or take the frame the half falls on.
          const lit = fade.filter((f) => f.casts > 0).length;
          expect(Math.abs(lit - 0.2 * fps), `${when}: fade frames with a shadow`).toBeLessThanOrEqual(1.01);
          expect(fade.length - lit, `${when}: fade frames without one`).toBeGreaterThan(0.2 * fps - 2.01);
          // Once out, out: no frame casts after one that did not.
          const firstOut = fade.findIndex((f) => f.casts === 0);
          expect(firstOut, when).toBeGreaterThan(0);
          expect(
            fade.slice(firstOut).every((f) => f.casts === 0),
            when
          ).toBe(true);
        }
      }
    },
    300_000
  );

  it.each(FILES)(
    '%s killed with the camera far out does not get her shadow back when it comes in on her last frames',
    async (file) => {
      // Far out, no foot figure casts (GH-2067), and coming back in puts back what the far state took. Not hers, once gone.
      const t = await templateOf(file);
      const world = (scene: THREE.Scene): MeshDeathEnv => env(scene);
      for (const comesIn of ['before she is half gone', 'after she is half gone'] as const) {
        const scene = new THREE.Scene();
        const e = living(t, scene, 'idle', 0.31);
        const alive = casting(e);
        setFarShadow(e.root, true);
        expect(casting(e), file).toBe(0);
        const d = beginMeshDeath(e, 5, { x: 5, y: 3 });
        const w = world(scene);
        const seen: { opacity: number; casts: number }[] = [];
        let near = false;
        for (let k = 0; k < 2000; k++) {
          if (stepMeshDeath(d, 1 / 60, w) !== 'fading') break;
          // The renderer's order: the deaths step, then the dead follow the far state.
          const o = d.phase === 'fading' ? opacity(e) : 1;
          if (!near && d.phase === 'fading' && (comesIn === 'before she is half gone' ? o < 0.9 : o < 0.4)) near = true;
          followFarShadow(e.root, !near);
          if (near) seen.push({ opacity: o, casts: casting(e) });
        }
        const when = `${file}, the camera comes in ${comesIn}`;
        expect(seen.length, when).toBeGreaterThan(5);
        for (const [k, f] of seen.entries())
          expect(f.casts, `${when}: frame ${k} near, at ${f.opacity.toFixed(3)} of her`).toBe(f.opacity > 0.5 ? alive : 0);
        if (comesIn === 'before she is half gone')
          expect(
            seen.some((f) => f.casts === alive),
            when
          ).toBe(true);
      }
    },
    300_000
  );

  it.each(FILES)(
    '%s killed while pinned is not tipped: she lies as she was held, and fades there',
    async (file) => {
      const t = await templateOf(file);
      for (const [who, killer] of KILLERS) {
        const scene = new THREE.Scene();
        const e = living(t, scene, 'down', 0.31);
        const alive = body(e);
        const held = pose(e);
        const run = die(e, scene, killer);
        const when = `${file} pinned, killed by ${who}`;
        expect([...new Set(run.frames.map((f) => f.phase))], when).toEqual(['lying', 'fading']);
        expect(Math.abs(run.frames.length / 60 - (LYING_SECONDS + MESH_DEATH_SECONDS)), `${when}: how long`).toBeLessThan(
          1.5 / 60
        );
        for (const [k, f] of run.frames.entries()) {
          expect(f.pose, `${when}: frame ${k + 1}`).toEqual(held);
          expect(f.rootY, `${when}: frame ${k + 1}`).toBe(0);
          // To the bit where she was alive: no lower, no higher.
          expect(f.body.low, `${when}: frame ${k + 1}`).toBe(alive.low);
          expect(f.body.high, `${when}: frame ${k + 1}`).toBe(alive.high);
        }
      }
    },
    300_000
  );

  it.each(FILES)(
    '%s killed part-way down to the crawl goes on down, and is never tipped',
    async (file) => {
      const t = await templateOf(file);
      const scene = new THREE.Scene();
      // The crawl she would have reached, for the pose to compare with.
      const pinned = living(t, new THREE.Scene(), 'down', 0.31);
      const crawl = body(pinned);
      const e = living(t, scene, 'idle', 0.31);
      const standing = body(e);
      applyMeshClip(e, 'down');
      e.mixer.update(0.05);
      expect(e.fades.size, 'the blend is under way').toBeGreaterThan(0);
      const run = die(e, scene, { x: 5, y: 3 });
      expect([...new Set(run.frames.map((f) => f.phase))]).toEqual(['lying', 'fading']);
      let last = Infinity;
      for (const f of run.frames) {
        // Her highest point only comes down.
        expect(f.body.high).toBeLessThanOrEqual(last + 1e-9);
        last = f.body.high;
      }
      expect(run.frames[0].body.high).toBeLessThan(standing.high);
      // By the time she fades she is in the crawl.
      const fading = run.frames.filter((f) => f.phase === 'fading');
      expect(fading[0].body.high).toBeCloseTo(crawl.high, 6);
      expect(fading[0].body.low).toBeCloseTo(crawl.low, 6);
    },
    300_000
  );

  it.each(FILES)(
    '%s lands on the ground when the kill is the first thing to read her matrices',
    async (file) => {
      // The renderer does not measure her before she dies. A skinned mesh keeps the inverse of its own world matrix, which
      // only a full matrix update refreshes; read stale, her vertices are off by wherever she has moved since. Sideways
      // that changes no height, so she is moved UP, onto a rise, between her last frame alive and the kill.
      const RISE = 0.4;
      const scene = new THREE.Scene();
      const e = living(await templateOf(file), scene, 'move', 0.45);
      e.root.updateMatrixWorld(true);
      e.root.position.set(6.5, RISE, 2.25);
      const d = beginMeshDeath(e, 5, { x: 9, y: 2.25 });
      const world = env(scene);
      // Not read once on the way down: `body` refreshes the matrices itself, and one read would mend every frame after it.
      let frames = 0;
      for (; d.phase === 'toppling'; frames++) stepMeshDeath(d, 1 / 60, world);
      expect(frames).toBeGreaterThan(20);
      const low = body(e).low - RISE * M;
      expect(low, file).toBeGreaterThan(-UNDER_M);
      expect(low, file).toBeLessThan(0.05);
    },
    300_000
  );

  it.each(FILES)(
    '%s killed while getting up from the crawl is on the ground by the time she lands',
    async (file) => {
      // The crawl is authored 7 to 12 cm under the ground. One frame to eight into the blend up out of it she is no longer
      // in `down`, so she topples, and she starts the fall as deep as the blend has her (9 to 28 cm at worst).
      const t = await templateOf(file);
      let deepest = 0;
      for (const to of ['idle', 'move'] as const) {
        for (const framesUp of [1, 2, 4, 8]) {
          const scene = new THREE.Scene();
          const e = living(t, scene, 'down', 0.31);
          applyMeshClip(e, to);
          for (let k = 0; k < framesUp; k++) {
            advanceMeshClipFades(e, 1 / 60);
            e.mixer.update(1 / 60);
          }
          deepest = Math.min(deepest, body(e).low);
          const run = die(e, scene, { x: 5, y: 3 });
          expect(run.frames[0].phase).toBe('toppling');
          const landed = run.frames.filter((f) => f.phase !== 'toppling');
          expect(landed.length).toBeGreaterThan(0);
          for (const f of landed) {
            expect(f.body.low, `${file} up to ${to}, ${framesUp} frames in (${f.phase})`).toBeGreaterThan(-0.015);
            expect(f.body.low, `${file} up to ${to}, ${framesUp} frames in (${f.phase})`).toBeLessThan(0.015);
          }
        }
      }
      // She did start under the ground: this is not the standing case again.
      expect(deepest).toBeLessThan(-UNDER_M);
    },
    300_000
  );

  it('the four civilians are the only rigged files with no wreck to leave', () => {
    // Read from each file's own header, not through the loader: every GLB under art/meshes that has a skin.
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
        d.isDirectory() ? walk(`${dir}${d.name}/`) : d.name.endsWith('.glb') ? [`${dir}${d.name}`] : []
      );
    const rigged: string[] = [];
    const leaveNothing: string[] = [];
    for (const path of walk(MESHES).sort()) {
      const bytes = readFileSync(path);
      const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8')) as {
        skins?: unknown[];
        animations?: { name?: string }[];
      };
      if (!json.skins?.length) continue;
      rigged.push(path);
      if (!json.animations?.some((a) => a.name === 'wreck')) leaveNothing.push(path.slice(MESHES.length));
    }
    expect(rigged.length).toBeGreaterThan(25);
    expect(leaveNothing).toEqual(FILES.map((f) => `civilians/${f}`));
  });

  it.each(['rpg_team.glb', 'at_nlos_team.glb', 'mortar_crew.glb', 'ugv_recon_dog.glb', 'moto_rpg.glb'])(
    '%s leaves a wreck: kept on the ground since GH-3147, but frozen as before. No clip asked for, no straightening, no time lying',
    async (file) => {
      const gltf = await parseGlbHeadless(readFileSync(`${MESHES}${file}`));
      const soldiers = instantiateMeshUnit(buildMeshUnitTemplate(gltf, 'kdf', file, true), file);
      // From the walk: asked to straighten, they would be sent to `idle`.
      applyMeshClip(soldiers, 'move', { cut: true });
      soldiers.mixer.update(0.31);
      expect(soldiers.currentClip).toBe('move');
      const scene = new THREE.Scene();
      scene.add(soldiers.root);
      const d = beginMeshDeath(soldiers, 5, { x: 5, y: 3 });
      expect(d.phase).toBe('toppling');
      expect(d.topple?.figures.length).toBeGreaterThan(0);
      expect(d.topple?.ground?.straightens).toBe(false);
      expect(d.topple?.ground?.rigid).not.toBeNull();
      expect(soldiers.currentClip).toBe('move');
      expect(soldiers.fades.size).toBe(0);
      const world = env(scene);
      const phases = new Set<string>();
      // A body that leaves a wreck keeps its shadow on every frame: only one that fades to nothing loses it.
      const alive = casting(soldiers);
      expect(alive).toBeGreaterThan(0);
      for (let k = 0; k < 300 && d.phase !== 'settling'; k++) {
        stepMeshDeath(d, 1 / 60, world);
        phases.add(d.phase);
        expect(casting(soldiers), `${file}: frame ${k + 1}`).toBe(alive);
      }
      expect([...phases].sort()).toEqual(['settling', 'toppling']);
      for (let k = 0; k < 120; k++) {
        stepMeshDeath(d, 1 / 60, world);
        expect(casting(soldiers), `${file}: wreck frame ${k + 1}`).toBe(alive);
      }
    }
  );

  it('the civilian is kept on the ground by a few hundred of her vertices, all hers', async () => {
    const scene = new THREE.Scene();
    const e = living(await templateOf(FILES[0]), scene, 'move', 0.31);
    const count = body(e).count;
    const ground = beginMeshDeath(e, 5, { x: 5, y: 3 }).topple?.ground ?? null;
    if (ground === null) throw new Error('a civilian is kept on the ground');
    expect(ground.straightens).toBe(true);
    const read = ground.meshes.reduce((n, m) => n + m.vertices.length, 0);
    expect(read).toBeGreaterThan(100);
    expect(read).toBeLessThan(count / 4);
    for (const m of ground.meshes) expect([...m.owner].every((o) => o === 0)).toBe(true);
  });
});
