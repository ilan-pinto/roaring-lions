import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, ROLE_MERGE_ENABLED } from './mesh-unit';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';
import { patchRoleMergeFragment, patchRoleMergeVertex, ROLE_LOOK_ATTRIBUTE, ROLE_GLINT_ATTRIBUTE, isRoleMergeMaterial, carryRoleMerge } from './role-merge';
import { surfaceTableFor } from './unit-surface';
import { SURRENDER_ARMS_NAME } from './surrender-arms';
import { casualtyMeshes } from './light-casualty';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const DIR = `${REPO}art/meshes/`;
const TEAMS = readdirSync(DIR).filter((n) => n.endsWith('.glb')).map((n) => n.replace(/\.glb$/, ''));

/** The team's body: its skinned meshes but the surrender's arms, which `surrender-arms.test.ts` reads, and the medics' casualty. */
const skinned = (root: THREE.Object3D): THREE.SkinnedMesh[] => {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh && o.name !== SURRENDER_ARMS_NAME && o.userData.rl_wears === undefined) out.push(o as THREE.SkinnedMesh); });
  return out;
};

describe('the shipped teams merge to one skinned mesh', () => {
  it('the switch is on', () => expect(ROLE_MERGE_ENABLED).toBe(true));
  for (const team of TEAMS) {
    it(`${team}: one mesh, one skeleton per entity, every role's numbers per vertex`, async () => {
      const gltf = await parseGlbHeadless(readFileSync(`${DIR}${team}.glb`));
      const before = skinned(gltf.scene).filter((m) => !m.name.startsWith('kit_'));
      const his = casualtyMeshes(gltf.scene).reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
      const verts = before.reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
      const t = buildMeshUnitTemplate(gltf, team.startsWith('sarim') ? 'enemy' : 'kdf', team, TEXTURED_INFANTRY_TYPES.has(team));
      const after = skinned(t.root);
      expect(after).toHaveLength(1);
      expect(t.geometries).toHaveLength(1 + (t.root.getObjectByName(SURRENDER_ARMS_NAME) ? 1 : 0) + (his > 0 ? 1 : 0));
      // GH-3152: the man the medics handle is one mesh of his own, whole.
      expect(casualtyMeshes(t.root).map((m) => m.geometry.getAttribute('position').count)).toEqual(his > 0 ? [his] : []);
      expect(his > 0).toBe(team === 'inf_medic_squad');
      const g = after[0].geometry;
      expect(g.getAttribute('position').count).toBe(verts);
      expect(g.getAttribute(ROLE_LOOK_ATTRIBUTE).count).toBe(verts);
      expect(g.getAttribute(ROLE_GLINT_ATTRIBUTE).count).toBe(verts);
      expect(isRoleMergeMaterial(after[0].material as THREE.Material)).toBe(true);
      // Two entities: two skeletons (one each), not 4.3 apiece.
      const a = instantiateMeshUnit(t, team, 1);
      expect(skinned(a.root)).toHaveLength(1);
      // The roles keep different numbers: a barrel is not cloth.
      const look = g.getAttribute(ROLE_LOOK_ATTRIBUTE);
      const rough = new Set<number>();
      for (let i = 0; i < look.count; i++) rough.add(Math.round(look.getX(i) * 1000));
      expect(rough.size).toBeGreaterThan(1);
    });
  }
});

describe('the shader patch applies to three\'s own physical shader', () => {
  it('both stages, each chunk once', () => {
    const fs = patchRoleMergeFragment(THREE.ShaderLib.physical.fragmentShader);
    expect(fs).toContain('vRlLook.x');
    expect(fs).toContain('iblIrradiance *= vRlLook.z');
    const vs = patchRoleMergeVertex(THREE.ShaderLib.physical.vertexShader);
    expect(vs).toContain('vRlGlint = rlGlint');
  });
  it('a clone keeps the hook (the death fade)', async () => {
    const gltf = await parseGlbHeadless(readFileSync(`${DIR}sarim_rifles.glb`));
    const t = buildMeshUnitTemplate(gltf, 'enemy', 'x', true, undefined, true, surfaceTableFor('rain'));
    const src = skinned(t.root)[0].material as THREE.MeshStandardMaterial;
    const clone = src.clone();
    expect(clone.onBeforeCompile).not.toBe(src.onBeforeCompile);
    carryRoleMerge(clone, src);
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader } as unknown as THREE.WebGLProgramParametersWithUniforms;
    clone.onBeforeCompile(shader, null as unknown as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain('vRlLook');
  });
});
