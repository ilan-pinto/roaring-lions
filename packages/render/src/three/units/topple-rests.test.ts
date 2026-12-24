/**
 * GH-3147: where a toppled body comes to rest, on the shipped files.
 *
 * The cut from a topple to the wreck (GH-3135 made it one frame, turned once) still moved the body: measured on every
 * shipped file that topples, a man's wreck lay 0.8 to 1 m back from where he landed and a third of a metre higher, and
 * the two files whose wreck is a machine were turned to the fall as if they were men.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { plainTemplate, shippedFigures, type ShippedFigure } from './held-figure.test-support';
import { applyMeshClip } from './mesh-clip';
import {
  WRECK_KEEPS_HEADING,
  beginMeshDeath,
  stepMeshDeath,
  type DyingMeshUnit,
  type KillerRef,
  type MeshDeathEnv,
} from './mesh-death';
import { instantiateMeshUnit, type MeshUnitEntity } from './mesh-unit';

const FIGURES = shippedFigures();
const figure = (id: string): ShippedFigure => {
  const f = FIGURES.find((x) => x.id === id);
  if (!f) throw new Error(`no shipped figure file ${id}`);
  return f;
};
/** The unit stands at world (3, 3) facing +x; the killers are in front, behind, to each side, and nobody. */
const KILLERS: readonly (readonly [string, KillerRef | null])[] = [
  ['in front', { x: 5, y: 3 }],
  ['behind', { x: 1, y: 3 }],
  ['to one side', { x: 3, y: 5 }],
  ['to the other', { x: 3, y: 1 }],
  ['nobody', null],
];
const env = (scene: THREE.Scene): MeshDeathEnv => ({ scene, elevation: null, width: 10, height: 10, isExplored: () => true });

/** Kills `f` standing and steps it at `fps` until its wreck has settled. */
async function wrecked(f: ShippedFigure, killer: KillerRef | null, fps = 60): Promise<{ e: MeshUnitEntity; d: DyingMeshUnit }> {
  const scene = new THREE.Scene();
  const e = instantiateMeshUnit(await plainTemplate(f), f.id);
  e.root.position.set(3, 0, 3);
  scene.add(e.root);
  applyMeshClip(e, 'idle', { cut: true });
  e.mixer.update(0.2);
  const d = beginMeshDeath(e, 5, killer);
  expect(d.phase, `${f.id} topples`).toBe('toppling');
  let out = stepMeshDeath(d, 1 / fps, env(scene));
  for (let k = 0; k < 20 * fps && out === 'fading'; k++) out = stepMeshDeath(d, 1 / fps, env(scene));
  expect(out, `${f.id}: the death never ended`).not.toBe('fading');
  e.root.updateMatrixWorld(true);
  return { e, d };
}

/** The world heading (about the upright axis, radians) of every parentless bone that is shown, by name. */
function headings(e: MeshUnitEntity): Map<string, number> {
  const out = new Map<string, number>();
  const x = new THREE.Vector3();
  e.root.traverse((o) => {
    const b = o as THREE.Bone;
    if (!b.isBone || (b.parent as THREE.Bone | null)?.isBone || b.scale.x <= 0.5) return;
    x.set(1, 0, 0).applyQuaternion(b.getWorldQuaternion(new THREE.Quaternion()));
    out.set(b.name, Math.atan2(-x.z, x.x));
  });
  return out;
}

/** Literals, not read from the code under test. */
const MACHINES = ['moto_rpg', 'ugv_recon_dog'] as const;

const turn = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

describe('a machine that topples leaves its wreck as it stood, not turned to the fall (GH-3147)', () => {
  it('names the two shipped files whose wreck is a machine, and both are there and topple', async () => {
    expect([...WRECK_KEEPS_HEADING].sort()).toEqual([...MACHINES]);
    for (const id of MACHINES) await wrecked(figure(id), null);
  });

  it.each(MACHINES)('%s: the wreck rests at one heading whoever killed it, at 20, 60 and 144 fps', async (id) => {
    const reference = headings((await wrecked(figure(id), { x: 1, y: 3 })).e);
    expect(reference.size, id).toBeGreaterThan(0);
    for (const fps of [20, 60, 144]) {
      for (const [name, killer] of KILLERS) {
        const got = headings((await wrecked(figure(id), killer, fps)).e);
        expect([...got.keys()], `${id}, killer ${name}`).toEqual([...reference.keys()]);
        for (const [bone, h] of got)
          expect(turn(h, reference.get(bone) ?? NaN), `${id} ${bone}, killer ${name}, ${fps} fps`).toBeLessThan(1e-6);
      }
    }
  });

  it('a man is still turned to his fall: the same reading tells two killers apart on a team of men', async () => {
    const behind = headings((await wrecked(figure('rpg_team'), { x: 1, y: 3 })).e);
    const front = headings((await wrecked(figure('rpg_team'), { x: 5, y: 3 })).e);
    expect(behind.size).toBeGreaterThan(0);
    for (const [bone, h] of behind) expect(turn(h, front.get(bone) ?? NaN), bone).toBeCloseTo(Math.PI, 5);
  });
});
