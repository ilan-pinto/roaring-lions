/**
 * GH-3108: how far one death THROWS its bodies, in numbers: the pure half of the specs that ask whether a rig falls like a body or
 * flies apart (it lives here because of the physics fence, as `ragdoll-settle-lib.ts` does; nothing in the renderer imports it).
 *
 * One death is run on a flat patch, a physics step at a time, and read off the bodies themselves: how thin they are, how fast and
 * how far they went, and how far any of them came off the joint that holds it: the three readings the incident's own guard takes
 * (`ragdoll-world.ts`), taken here from outside it, so its bounds can be held against what a sound rig really does.
 *
 * Also the list every such spec walks: `skinnedFiles`, each GLB under `art/meshes` that draws a figure on bones.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { parseGlbHeadless } from '../units/headless-gltf';
import { liveFigureRoots } from '../units/mesh-death';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitTemplate } from '../units/mesh-unit';
import { concealFigures } from '../units/squad-rig';
import { MS_PER_TICK } from '../decal-maths';
import type { Rapier } from './rapier';
import { HANDOFF_MS, buildFigures, groundPatch } from './ragdoll-rig';
import { MAX_STEPS, PHYSICS_STEP_MS, POSE_STRIDE, RagdollIncident, type RagdollFigureSpec, type StaticBox } from './ragdoll-world';
import { play, walkOf, type Death } from './ragdoll-settle-lib';

export interface Thrown {
  readonly figures: number;
  readonly bodies: number;
  /** The thinnest and the fattest capsule, millimetres. */
  readonly thinMm: number;
  readonly fatMm: number;
  /** The farthest any body got from where its figure's first body started, metres, and where the farthest was at the end. */
  readonly reachM: number;
  readonly restM: number;
  /** The fastest any body moved over one step, m/s, and the fastest any body was turning after a step, rad/s. */
  readonly speedMS: number;
  readonly spinRadS: number;
  /** `speedMS` body by body, in the order of the figures' bodies (`boneNamesOf` names them). */
  readonly bodyMS: readonly number[];
  /** The farthest any jointed body got from the joint that holds it to its parent, metres. */
  readonly gapM: number;
  /** The lowest and the highest any body's origin went, metres over the ground. */
  readonly lowM: number;
  readonly highM: number;
  readonly steps: number;
  /** The incident's own guard ended it (`RagdollIncident.broke`). */
  readonly broke: boolean;
}

const MESHES = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));

function glbsUnder(dir: string): string[] {
  return readdirSync(`${MESHES}${dir}`).flatMap((name) => {
    const rel = `${dir}${name}`;
    return statSync(`${MESHES}${rel}`).isDirectory() ? glbsUnder(`${rel}/`) : name.endsWith('.glb') ? [rel] : [];
  });
}

export interface SkinnedFile {
  /** Its path under `art/meshes`, with forward slashes. */
  readonly file: string;
  readonly template: MeshUnitTemplate;
  /** The clips a figure of it can die standing in. */
  readonly clips: readonly ('idle' | 'move')[];
}

/**
 * Every GLB under `art/meshes`, subfolders included, that draws a figure on bones (a skinned mesh, and a live figure root in its
 * rest pose): the files a rigged unit type can load, found on the disk so that a new one is read without anyone naming it.
 * `faction` only picks a tint. A file the template builder refuses is returned by name in `refused`.
 */
export async function skinnedFiles(): Promise<{ files: SkinnedFile[]; refused: string[] }> {
  const files: SkinnedFile[] = [];
  const refused: string[] = [];
  for (const file of glbsUnder('').sort()) {
    const gltf = await parseGlbHeadless(readFileSync(`${MESHES}${file}`));
    let skinned = false;
    gltf.scene.traverse((o) => {
      skinned ||= (o as THREE.SkinnedMesh).isSkinnedMesh === true;
    });
    if (!skinned) continue;
    let template: MeshUnitTemplate;
    try {
      template = buildMeshUnitTemplate(gltf, 'kdf', file, true);
    } catch {
      refused.push(file);
      continue;
    }
    const e = instantiateMeshUnit(template, file);
    e.root.updateMatrixWorld(true);
    if (liveFigureRoots(e.root).length === 0) continue;
    files.push({ file, template, clips: (['idle', 'move'] as const).filter((c) => e.actions.has(c)) });
  }
  return { files, refused };
}

const DEATH_TICK = 40;
const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };

/** The bodies of one death of `t`, as the renderer would build them (`ragdoll-settle-lib.ts`'s own start). */
export function figuresOf(t: MeshUnitTemplate, typeId: string, d: Death): RagdollFigureSpec[] {
  return builtOf(t, typeId, d).figures;
}

/** The bone each of `figuresOf`'s bodies is drawn by, in the same order. */
export function boneNamesOf(t: MeshUnitTemplate, typeId: string, d: Death): string[] {
  return builtOf(t, typeId, d).driver.bones.map((b) => b.name);
}

function builtOf(t: MeshUnitTemplate, typeId: string, d: Death): ReturnType<typeof buildFigures> {
  const e = instantiateMeshUnit(t, typeId);
  play(e, d.clip, 0.2);
  if (d.left !== undefined && e.squad) concealFigures(e.squad, d.left);
  return buildFigures(e, t, AT, {
    entityId: d.entityId, deathTick: DEATH_TICK, away: [Math.cos(d.bearing), Math.sin(d.bearing)], push: d.push, walk: walkOf(d, AT.yaw),
  });
}

/** Where a death is thrown: the ground's height (tiles, at a place in tiles; flat at 0 by default) and what stands on it (metres). */
export interface ThrowScene {
  readonly groundAt?: (x: number, z: number) => number;
  readonly boxes?: readonly StaticBox[];
}
/** Where `figuresOf` stands its figures, tiles. */
export const THROWN_AT: { readonly x: number; readonly z: number } = AT;

/**
 * Runs `figures` to the freeze, or to where the incident's guard ends it, and reads the throw. `unguarded` runs the physics
 * as it was before the guard (GH-3108), to read what a broken rig does when nothing stops it: the guard still reads, and is
 * not obeyed.
 */
export function thrown(R: Rapier, figures: readonly RagdollFigureSpec[], unguarded = false, scene: ThrowScene = {}): Thrown {
  const first: number[] = [];
  const flat: { fig: number; parent: number; slung: boolean; arm: THREE.Vector3 }[] = [];
  let thinMm = Infinity;
  let fatMm = 0;
  figures.forEach((fig, f) => {
    first.push(flat.length);
    for (const b of fig.bodies) {
      const p = b.parent >= 0 ? fig.bodies[b.parent] : null;
      flat.push({
        fig: f, parent: b.parent, slung: b.slung === true,
        arm: p ? new THREE.Vector3(b.at[0] - p.at[0], b.at[1] - p.at[1], b.at[2] - p.at[2]) : new THREE.Vector3(),
      });
      for (const c of [b.capsule, ...(b.extra ?? [])]) {
        thinMm = Math.min(thinMm, c.radius * 1000);
        fatMm = Math.max(fatMm, c.radius * 1000);
      }
    }
  });
  const t0 = DEATH_TICK * MS_PER_TICK + HANDOFF_MS;
  const inc = new RagdollIncident(R, { t0Ms: t0, figures, ground: groundPatch(AT.x, AT.z, scene.groundAt ?? (() => 0)), boxes: scene.boxes ?? [] });
  if (unguarded) {
    const guard = inc as unknown as { sound: () => boolean };
    const reads = guard.sound.bind(inc);
    guard.sound = () => {
      reads();
      return true;
    };
  }
  const start = inc.snapshot();
  let prev = start;
  const bodyMS = flat.map(() => 0);
  let reachM = 0;
  let restM = 0;
  let spinRadS = 0;
  let gapM = 0;
  let lowM = Infinity;
  let highM = -Infinity;
  const q = new THREE.Quaternion();
  const a = new THREE.Vector3();
  for (let k = 1; k <= MAX_STEPS && !inc.frozen; k++) {
    // One step a call: the sim time of step k, a hair in (the count is whole steps owed, `stepsOwed`).
    inc.advanceTo(t0 + k * PHYSICS_STEP_MS + 0.001);
    const p = inc.snapshot();
    spinRadS = Math.max(spinRadS, inc.spin);
    restM = 0;
    flat.forEach((b, i) => {
      const o = i * POSE_STRIDE;
      const h = first[b.fig] * POSE_STRIDE;
      const far = Math.hypot(p[o] - start[h], p[o + 1] - start[h + 1], p[o + 2] - start[h + 2]);
      reachM = Math.max(reachM, far);
      restM = Math.max(restM, far);
      bodyMS[i] = Math.max(bodyMS[i], Math.hypot(p[o] - prev[o], p[o + 1] - prev[o + 1], p[o + 2] - prev[o + 2]) / (PHYSICS_STEP_MS / 1000));
      lowM = Math.min(lowM, p[o + 1]);
      highM = Math.max(highM, p[o + 1]);
      if (b.parent < 0 || b.slung) return;
      const j = (first[b.fig] + b.parent) * POSE_STRIDE;
      a.copy(b.arm).applyQuaternion(q.set(p[j + 3], p[j + 4], p[j + 5], p[j + 6]));
      gapM = Math.max(gapM, Math.hypot(p[o] - p[j] - a.x, p[o + 1] - p[j + 1] - a.y, p[o + 2] - p[j + 2] - a.z));
    });
    prev = p;
  }
  const { steps, broke } = inc;
  inc.dispose();
  return { figures: figures.length, bodies: flat.length, thinMm, fatMm, reachM, restM, speedMS: Math.max(...bodyMS), bodyMS, spinRadS, gapM, lowM, highM, steps, broke };
}
