// GH-3103: the blood part mask over the WHOLE roster's real rigs, read straight from the GLBs on disk (gltf-transform, not the renderer).
//
// Claims, each with its failing input in the commit message:
//   1. a vertex whose dominant bone is a weapon, an arm, a hand, the head or a boot gets part 0 (a stain never paints a rifle or a whole arm);
//   2. every figure of every soldier type takes blood somewhere (its spine and pelvis own vertices), so the mask is not vacuously empty;
//   3. the types with NO figure to bleed are exactly the two known ones (the recon dog and the motorcycle rider's rig): a new soldier
//      type that loses its spine or pelvis bone name would silently stop bleeding, and this list is what notices;
//   4. no type has more figures than the shader's uniform array holds.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { KHRONOS_EXTENSIONS } from '@gltf-transform/extensions';
import { describe, expect, it } from 'vitest';
import { RIGGED_UNIT_MESHES } from '../../packages/app/src/mesh-catalogue';
import { BLOOD_MAX_FIGURES, bakeBloodParts, bloodFigurePrefixes, boneStem } from '../../packages/render/src/three/units/blood';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MESHES = path.join(HERE, '..', '..', 'art', 'meshes');
const io = new NodeIO().registerExtensions(KHRONOS_EXTENSIONS);

/** The two soldier-catalogue types with no spine and pelvis to bleed from, and why. Known, written down (the manager, 23 Dec 2026). */
const NO_FIGURE = ['moto_rpg', 'ugv_recon_dog'];

interface Skinned {
  readonly joints: string[];
  readonly ji: ArrayLike<number>;
  readonly jw: ArrayLike<number>;
}

async function load(file: string): Promise<{ names: string[]; skinned: Skinned[] }> {
  const doc = await io.read(path.join(MESHES, file));
  const all = new Set<string>();
  const skinned: Skinned[] = [];
  for (const n of doc.getRoot().listNodes()) {
    const skin = n.getSkin();
    if (skin === null) continue;
    const joints = skin.listJoints().map((j) => j.getName());
    for (const j of joints) all.add(j);
    for (const prim of n.getMesh()?.listPrimitives() ?? []) {
      const ji = prim.getAttribute('JOINTS_0')?.getArray();
      const jw = prim.getAttribute('WEIGHTS_0')?.getArray();
      if (ji && jw) skinned.push({ joints, ji, jw });
    }
  }
  return { names: [...all], skinned };
}

const soldiers = Object.entries(RIGGED_UNIT_MESHES).filter(([, e]) => e.faction !== 'civilian');

describe('the blood part mask over the roster', () => {
  const loaded = new Map<string, { names: string[]; skinned: Skinned[] }>();
  it('loads every soldier GLB', async () => {
    expect(soldiers.length).toBeGreaterThan(20);
    for (const [id, entry] of soldiers) {
      const file = entry.files[0];
      expect(existsSync(path.join(MESHES, file)), `${id}: ${file}`).toBe(true);
      loaded.set(id, await load(file));
    }
  }, 120000);

  it('exactly the known types have no figure to bleed, and none has more figures than the uniform array holds', () => {
    const none = soldiers.map(([id]) => id).filter((id) => bloodFigurePrefixes(loaded.get(id)?.names ?? []).length === 0).sort();
    expect(none).toEqual(NO_FIGURE);
    for (const [id] of soldiers) expect(bloodFigurePrefixes(loaded.get(id)?.names ?? []).length, id).toBeLessThanOrEqual(BLOOD_MAX_FIGURES);
  });

  it('marks only torso, pelvis, hip and thigh vertices, and every figure owns some', () => {
    let marked = 0;
    let vertices = 0;
    for (const [id] of soldiers) {
      const l = loaded.get(id);
      if (l === undefined) continue;
      const prefixes = bloodFigurePrefixes(l.names);
      if (prefixes.length === 0) continue;
      const figSeen = new Set<number>();
      for (const sk of l.skinned) {
        const raw = sk;
        const part = bakeBloodParts(sk.joints, raw.ji, raw.jw, prefixes);
        for (let v = 0; v < part.length; v++) {
          vertices += 1;
          // The dominant bone, recomputed here from the file, is the oracle.
          let best = 0;
          let bw = -1;
          for (let k = 0; k < 4; k++) if (raw.jw[v * 4 + k] > bw) { bw = raw.jw[v * 4 + k]; best = raw.ji[v * 4 + k]; }
          const name = sk.joints[best];
          const stem = boneStem(name)?.stem;
          const eligible = stem === 'spine' || stem === 'pelvis' || stem === 'thigh' || stem === 'hip';
          if (part[v] > 0) {
            marked += 1;
            figSeen.add(part[v]);
            expect(eligible, `${id}: a vertex owned by ${name} was marked`).toBe(true);
          } else if (eligible && prefixes.includes(boneStem(name)?.prefix ?? '#')) {
            throw new Error(`${id}: a vertex owned by ${name} was left unmarked`);
          }
          // Never a weapon, arm, hand, head or boot.
          expect(/weapon|upperarm|forearm|hand|head|neck|shin|foot/.test(name) && part[v] > 0, `${id}: ${name}`).toBe(false);
        }
      }
      expect(figSeen.size, `${id}: every figure owns torso vertices`).toBe(prefixes.length);
    }
    expect(vertices).toBeGreaterThan(100000);
    expect(marked).toBeGreaterThan(10000);
    expect(marked).toBeLessThan(vertices);
  }, 60000); // 5.6 s alone, over the 5 s default when the whole tree runs at once
});
