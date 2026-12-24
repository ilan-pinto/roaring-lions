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
  /** The mean height of her vertices: her centre, as near as a mesh says. */
  readonly mean: number;
  /** The lowest vertex of her head and neck, and of her hips and spine. */
  readonly headLow: number;
  readonly trunkLow: number;
  /** Along the way she faces, in metres: her rearmost vertex, and the mean of them all. */
  readonly rear: number;
  readonly ahead: number;
}

/** Per geometry, each vertex's part by the bone that holds it most: 1 head and neck, 2 hips and spine, 0 a limb. */
const PARTS = new WeakMap<THREE.BufferGeometry, Uint8Array>();
function partsOf(mesh: THREE.SkinnedMesh): Uint8Array {
  let parts = PARTS.get(mesh.geometry);
  if (parts) return parts;
  const index = mesh.geometry.attributes.skinIndex;
  const weight = mesh.geometry.attributes.skinWeight;
  parts = new Uint8Array(index.count);
  for (let i = 0; i < index.count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (weight.getComponent(i, k) > weight.getComponent(i, best)) best = k;
    const bone = mesh.skeleton.bones[index.getComponent(i, best)].name;
    parts[i] = /head|neck/i.test(bone) ? 1 : /hips|spine/i.test(bone) ? 2 : 0;
  }
  PARTS.set(mesh.geometry, parts);
  return parts;
}

/** Every skinned vertex of `e` as it is drawn now. */
function body(e: MeshUnitEntity): Body {
  e.root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let low = Infinity;
  let high = -Infinity;
  let under = 0;
  let count = 0;
  let sum = 0;
  let headLow = Infinity;
  let trunkLow = Infinity;
  let rear = Infinity;
  let ahead = 0;
  // The way she faces: the kit's figures face local +X, and a death tips the figure, never the root.
  const facing = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), e.root.rotation.y);
  e.root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const parts = partsOf(mesh);
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      const y = mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).y * M;
      const a = (v.x * facing.x + v.z * facing.z) * M;
      rear = Math.min(rear, a);
      ahead += a;
      low = Math.min(low, y);
      high = Math.max(high, y);
      if (y < -UNDER_M) under++;
      count++;
      sum += y;
      if (parts[i] === 1) headLow = Math.min(headLow, y);
      else if (parts[i] === 2) trunkLow = Math.min(trunkLow, y);
    }
  });
  return { low, high, under: under / count, count, mean: sum / count, headLow, trunkLow, rear, ahead: ahead / count };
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
    '%s killed while pinned goes flat the way she was crawling, in 0.35 s, and nothing of her is left hanging',
    async (file) => {
      // Left as she was held (GH-3140) she lay propped on hands and knees with her head up, for 2 s.
      const t = await templateOf(file);
      // The manager's bound: nothing of her rests higher than the same file killed on her feet, standing or walking.
      let bound = 0;
      for (const clip of ['idle', 'move'] as const) {
        for (const [, killer] of KILLERS) {
          const scene = new THREE.Scene();
          const rest = die(living(t, scene, clip, 0.31), scene, killer).frames.find((f) => f.phase === 'lying');
          bound = Math.max(bound, rest?.body.high ?? Infinity);
        }
      }
      expect(bound, file).toBeLessThan(0.8);
      const rests: number[][] = [];
      for (const fps of [20, 60, 144]) {
        // Who shot her is not an input to this fall: all five at one frame rate, for the one rest below.
        for (const [who, killer] of fps === 60 ? KILLERS : KILLERS.slice(0, 1)) {
          const scene = new THREE.Scene();
          const e = living(t, scene, 'down', 0.31);
          const alive = body(e);
          const run = die(e, scene, killer, fps);
          const when = `${file} pinned, killed by ${who}, at ${fps} fps`;
          expect([...new Set(run.frames.map((f) => f.phase))], when).toEqual(['toppling', 'lying', 'fading']);
          const fall = run.frames.filter((f) => f.phase === 'toppling');
          // 0.35 s to the frame she lands on, and then the 2 s lying and the 0.4 s fade (literals).
          expect(Math.abs((fall.length + 1) / fps - 0.35), `${when}: how long she falls`).toBeLessThan(1.01 / fps);
          expect(Math.abs(run.frames.length / fps - 2.75), `${when}: how long in all`).toBeLessThan(2.5 / fps);
          // A body that is let go does not rise: her centre only comes down, and no point of her goes up past where
          // it was. (To a centimetre: the crawl is authored 7 to 12 cm under the ground, and she is brought up onto
          // it as she lands. Held on her lowest point alone she rose 9 cm on her straightening legs.) Her limbs reach
          // under the ground as they go out (0.17 m at most, measured), never deeper.
          let centre = alive.mean;
          for (const [k, f] of fall.entries()) {
            expect(f.body.mean, `${when}: centre, frame ${k + 1}`).toBeLessThan(centre + 0.012);
            centre = Math.min(centre, f.body.mean);
            expect(f.body.high, `${when}: top, frame ${k + 1}`).toBeLessThan(alive.high + 0.004);
            expect(f.body.low, `${when}: frame ${k + 1}`).toBeGreaterThan(-0.2);
          }
          // Nothing throws her forward: her toes stay where they were and the rest of her goes out from them. Tipped
          // about the ground under her hips, as a standing body is, her centre went 0.58 to 0.88 m forward in the
          // third of a second and her feet 0.45 to 0.68 m after it. Now 0.25 m at most (measured), her hips less
          // than a thigh's length.
          for (const [k, f] of run.frames.entries()) {
            expect(Math.abs(f.body.rear - alive.rear), `${when}: her rearmost point, frame ${k + 1}`).toBeLessThan(0.02);
            expect(f.body.ahead - alive.ahead, `${when}: her centre, forward, frame ${k + 1}`).toBeLessThan(0.3);
            expect(f.body.ahead - alive.ahead, `${when}: her centre, forward, frame ${k + 1}`).toBeGreaterThan(-0.05);
          }
          const lying = run.frames.filter((f) => f.phase !== 'toppling');
          const rest = lying[0];
          // Flat: on the ground, her centre well down from the crawl's, her head and her trunk on the ground.
          expect(Math.abs(rest.body.low), `${when}: on the ground`).toBeLessThan(0.015);
          expect(rest.body.mean, `${when}: centre at rest`).toBeLessThan(alive.mean - 0.08);
          expect(rest.body.mean, `${when}: centre at rest`).toBeLessThan(0.25);
          expect(rest.body.headLow, `${when}: head`).toBeLessThan(0.06);
          expect(rest.body.trunkLow, `${when}: trunk`).toBeLessThan(0.09);
          expect(rest.body.high, `${when}: highest point at rest`).toBeLessThanOrEqual(bound);
          expect(rest.body.high, `${when}: highest point at rest`).toBeLessThan(0.5);
          // And she lies there, still, to her last frame.
          for (const [k, f] of lying.entries()) expect(f.pose, `${when}: lying frame ${k + 1}`).toEqual(rest.pose);
          if (fps === 60) rests.push(rest.pose);
        }
      }
      // Forward, whoever shot her: one rest for all five.
      expect(rests.length, file).toBe(5);
      for (const pose of rests) expect(pose, file).toEqual(rests[0]);
    },
    300_000
  );

  it.each(FILES)(
    '%s killed on her way into the crawl or out of it: more than half down she goes flat from where she is, less and she falls as on her feet',
    async (file) => {
      // "In the crawl" is how far down she is, not which clip was last asked for. By the name alone, one killed 93% of
      // the way down stood all the way up before she fell (top 0.77 m at the kill, 1.63 m during the fall, the woman).
      const t = await templateOf(file);
      let flat = 0;
      let stood = 0;
      for (const [from, to] of [
        ['idle', 'down'],
        ['down', 'idle'],
      ] as const) {
        for (const seconds of [0.03, 0.06, 0.09, 0.12, 0.14]) {
          const scene = new THREE.Scene();
          const e = living(t, scene, from, 0.31);
          // Going down, her standing clip is late in its loop: where she lands is past its end, and round again.
          const loop = e.actions.get('idle')?.getClip().duration ?? 0;
          expect(loop, file).toBeGreaterThan(1);
          if (from === 'idle') e.mixer.update(loop - 0.25 - 0.31);
          applyMeshClip(e, to);
          // The blend's own clock, and then the bones: a mixer update alone leaves her where she was.
          advanceMeshClipFades(e, seconds);
          e.mixer.update(seconds);
          expect(e.fades.size, 'the blend is under way').toBeGreaterThan(0);
          // How much of her is the crawl: the blend is a straight line over 0.15 s (literals).
          const down = to === 'down' ? seconds / 0.15 : 1 - seconds / 0.15;
          const alive = body(e);
          const run = die(e, scene, { x: 5, y: 3 });
          const when = `${file}, ${seconds} s into ${from} to ${to}`;
          expect([...new Set(run.frames.map((f) => f.phase))], when).toEqual(['toppling', 'lying', 'fading']);
          const fall = run.frames.filter((f) => f.phase === 'toppling');
          const rest = run.frames[fall.length];
          expect(Math.abs(rest.body.low), `${when}: on the ground`).toBeLessThan(0.015);
          if (down < 0.5) {
            // As on her feet: half a second, the standing fall's own.
            expect(Math.abs((fall.length + 1) / 60 - 0.5), `${when}: how long she falls`).toBeLessThan(1.01 / 60);
            stood++;
            continue;
          }
          flat++;
          expect(Math.abs((fall.length + 1) / 60 - 0.35), `${when}: how long she falls`).toBeLessThan(1.01 / 60);
          let centre = alive.mean;
          for (const [k, f] of fall.entries()) {
            // She does not get up to fall: no point of her goes over where her top was, and her centre only comes down.
            expect(f.body.high, `${when}: top, frame ${k + 1}`).toBeLessThan(alive.high + 0.02);
            expect(f.body.mean, `${when}: centre, frame ${k + 1}`).toBeLessThan(centre + 0.012);
            centre = Math.min(centre, f.body.mean);
            expect(Math.abs(f.body.rear - alive.rear), `${when}: her rearmost point, frame ${k + 1}`).toBeLessThan(0.02);
          }
          expect(rest.body.high, `${when}: highest point at rest`).toBeLessThan(0.5);
        }
      }
      // Both ways were taken: 0.09, 0.12 and 0.14 s down and 0.03 and 0.06 s up go flat, the other five fall as standing.
      expect([flat, stood], file).toEqual([5, 5]);
    },
    300_000
  );

  it.each(FILES)(
    '%s killed going down with her standing clip at the end of its loop: where she will rest is read from the pose she lands in, round the loop',
    async (file) => {
      // Where she will rest is worked out at the kill, from her standing clip as it will be when she lands. One killed
      // going down still has that clip running, anywhere in its loop: a millisecond from its end here, so she lands
      // 0.349 s into the next round. One killed fully down has it started for her at the kill and lands 0.35 s in: the
      // same pose to a millisecond, so the same rest. A time set past the clip's end reads its last frame instead.
      const t = await templateOf(file);
      const rest = (late: boolean): number[][] => {
        const scene = new THREE.Scene();
        const e = living(t, scene, late ? 'idle' : 'down', 0.31);
        if (late) {
          const loop = e.actions.get('idle')?.getClip().duration ?? 0;
          expect(loop, file).toBeGreaterThan(1);
          e.mixer.update(loop - 0.31 - 0.12 - 0.001);
          applyMeshClip(e, 'down');
          advanceMeshClipFades(e, 0.12);
          e.mixer.update(0.12);
          // A millisecond from the end, or just round it.
          const at = e.actions.get('idle')?.time ?? -1;
          expect(Math.min(at, loop - at), file).toBeLessThan(0.002);
        }
        const d = beginMeshDeath(e, 5, null);
        expect(d.topple?.seconds, file).toBe(0.35);
        return (d.topple?.figures ?? []).map((f) => [f.restAngle, f.restCentre]);
      };
      const late = rest(true);
      const down = rest(false);
      expect(late.length, file).toBe(1);
      expect(down.length, file).toBe(1);
      expect(late[0][0], `${file}: the turn she rests at`).toBeCloseTo(down[0][0], 9);
      expect(Math.abs(late[0][1] - down[0][1]), `${file}: her centre's height at rest`).toBeLessThan(1e-4);
    },
    300_000
  );

  it.each(FILES)(
    '%s killed in the crawl: her blend to the standing clip is over when she lands, whatever the frame rate',
    async (file) => {
      // The blend is led by the tip, a share of it a frame. The shares do not sum to the whole exactly, and at 49, 54
      // and 96 fps (one rate in six) she landed with the crawl still scheduled at a weight of 2e-16.
      const t = await templateOf(file);
      for (const fps of [20, 49, 54, 60, 96, 144]) {
        const scene = new THREE.Scene();
        const e = living(t, scene, 'down', 0.31);
        const d = beginMeshDeath(e, 5, null);
        expect(e.fades.size, `${file} at ${fps} fps: the blend is under way at the kill`).toBeGreaterThan(0);
        // The question asked of her standing clip at the kill (where will she rest) left her as she was: all crawl,
        // until the tip leads her out of it.
        expect(e.actions.get('down')?.getEffectiveWeight(), `${file}: the crawl's weight at the kill`).toBe(1);
        expect(e.actions.get('idle')?.getEffectiveWeight(), `${file}: the standing clip's weight at the kill`).toBe(0);
        const world = env(scene);
        for (let k = 0; k < 2 * fps && d.phase === 'toppling'; k++) stepMeshDeath(d, 1 / fps, world);
        expect(d.phase, `${file} at ${fps} fps`).toBe('lying');
        expect(e.fades.size, `${file} at ${fps} fps`).toBe(0);
        expect(e.actions.get('idle')?.getEffectiveWeight(), `${file} at ${fps} fps`).toBe(1);
        expect(e.actions.get('down')?.isScheduled(), `${file} at ${fps} fps`).toBe(false);
      }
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

  // Men only: a machine has a fall of its own (GH-3175, `machine-fall.test.ts`).
  it.each(['rpg_team.glb', 'at_nlos_team.glb', 'mortar_crew.glb'])(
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
