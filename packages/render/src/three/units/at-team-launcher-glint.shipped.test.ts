/**
 * GH-2955 (24 Dec 2026, the manager's condition): the Anti-Tank Team's carbines still glint and its launcher does not.
 *
 * A textured team is merged into one draw (`role-merge.ts`), and what each part answers the sun with rides per vertex:
 * `rlGlint` is 1 where the part's surface class takes the sun-glint lobe (`sun-glint.ts`: `gunmetal`, `glass`). The Spike's
 * launch tube was part of the `weapon` node, so every vertex of it carried 1 and 1.2 m of straight painted tube drew as a
 * white rod in the game. It is its own node now, role `launcher`, class `gear`.
 *
 * Read on the shipped file through the loader the game uses, headless: every vertex whose dominant bone is one of the
 * launcher's carries 0, every vertex on a carbine's bone carries 1, and the team is still ONE mesh.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit } from './mesh-unit';
import { ROLE_GLINT_ATTRIBUTE } from './role-merge';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';

const MESHES = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));
const LAUNCHER_BONES = ['at_fire_spike', 'at_fire_leg_a', 'at_fire_leg_b', 'at_fire_leg_c', 'at_fire_grip_r', 'at_fire_grip_l'];
const CARBINE_BONES = ['at_fire_weapon', 'at_spot_weapon'];

/** Per bone: how many vertices it dominates in the drawn meshes of `file`, and how many of those carry the glint. */
async function glintByBone(file: string, id: string): Promise<{ meshes: string[]; bones: Map<string, { all: number; glint: number }> }> {
  const t = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(file)), 'kdf', `${id}.glb`, TEXTURED_INFANTRY_TYPES.has(id));
  const meshes: string[] = [];
  const bones = new Map<string, { all: number; glint: number }>();
  instantiateMeshUnit(t, id).root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    meshes.push(m.name);
    const g = m.geometry;
    const glint = g.getAttribute(ROLE_GLINT_ATTRIBUTE), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
    if (!glint) throw new Error(`${id} ${m.name}: no ${ROLE_GLINT_ATTRIBUTE} attribute (not a merged team)`);
    for (let i = 0; i < glint.count; i++) {
      let b = 0;
      for (let k = 1; k < 4; k++) if (sw.getComponent(i, k) > sw.getComponent(i, b)) b = k;
      const name = m.skeleton.bones[si.getComponent(i, b)].name;
      const row = bones.get(name) ?? { all: 0, glint: 0 };
      row.all++;
      if (glint.getX(i) > 0.5) row.glint++;
      bones.set(name, row);
    }
  });
  return { meshes, bones };
}

describe('at_team: the carbines glint, the launcher does not (GH-2955)', { timeout: 60_000 }, () => {
  it('every launcher vertex carries rlGlint 0 and every carbine vertex 1, in one mesh', async () => {
    const r = await glintByBone(`${MESHES}at_team.glb`, 'at_team');
    expect(r.meshes, 'a textured team is one draw').toEqual(['team_merged']);
    let launcher = 0;
    for (const b of LAUNCHER_BONES) {
      const row = r.bones.get(b);
      expect(row, `${b}: no vertex on it`).toBeDefined();
      expect(row!.glint, `${b}: ${row!.glint} of ${row!.all} vertices glint`).toBe(0);
      launcher += row!.all;
    }
    expect(launcher, 'launcher vertices read').toBeGreaterThan(3000);
    for (const b of CARBINE_BONES) {
      const row = r.bones.get(b);
      expect(row, `${b}: no vertex on it`).toBeDefined();
      // the observer's glasses and strap ride his own bones, not his carbine's: the carbine bone is the carbine alone
      expect(row!.all, `${b}: carbine vertices read`).toBeGreaterThan(2500);
      expect(row!.glint, `${b}: ${row!.glint} of ${row!.all} vertices glint`).toBe(row!.all);
    }
  });

  it('the reading sees a glint where there is one: the Rifle Squad\'s carbines carry it, its men do not', async () => {
    const r = await glintByBone(`${MESHES}inf_squad.glb`, 'inf_squad');
    const gun = r.bones.get('f1_weapon'), trunk = r.bones.get('f1_spine');
    expect(gun && gun.glint === gun.all && gun.all > 1000).toBe(true);
    expect(trunk && trunk.glint === 0 && trunk.all > 1000).toBe(true);
  });
});
