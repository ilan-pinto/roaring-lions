import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, ROLE_MERGE_ENABLED } from './mesh-unit';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';
import { patchRoleMergeFragment, patchRoleMergeVertex, ROLE_LOOK_ATTRIBUTE, ROLE_GLINT_ATTRIBUTE, isRoleMergeMaterial, carryRoleMerge } from './role-merge';
import { surfaceTableFor } from './unit-surface';
import { isRainRimMaterial, rimFlavourOf } from './rain-rim';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const DIR = `${REPO}art/meshes/`;
const TEAMS = readdirSync(DIR).filter((n) => n.endsWith('.glb')).map((n) => n.replace(/\.glb$/, ''));

const skinned = (root: THREE.Object3D): THREE.SkinnedMesh[] => {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) out.push(o as THREE.SkinnedMesh); });
  return out;
};

describe('the shipped teams merge to one skinned mesh', () => {
  it('the switch is on', () => expect(ROLE_MERGE_ENABLED).toBe(true));
  for (const team of TEAMS) {
    it(`${team}: one mesh, one skeleton per entity, every role's numbers per vertex`, async () => {
      const gltf = await parseGlbHeadless(readFileSync(`${DIR}${team}.glb`));
      const before = skinned(gltf.scene).filter((m) => !m.name.startsWith('kit_'));
      const verts = before.reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
      const t = buildMeshUnitTemplate(gltf, team.startsWith('sarim') ? 'enemy' : 'kdf', team, TEXTURED_INFANTRY_TYPES.has(team));
      const after = skinned(t.root);
      expect(after).toHaveLength(1);
      expect(t.geometries).toHaveLength(1);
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

// GH-3059: in the rain each side's figure is drawn by its own numbers, and the merged mesh is what the game draws. Its material is a new
// one, so the look its parts carried has to be put on it again. The mark is read, and so are the compiled shader's own uniforms: what the
// figure is drawn with. The numbers are literals, never `weather.ts`'s own.
describe('a merged team keeps its side\'s look in the rain', () => {
  const merged = async (team: string, faction: 'kdf' | 'enemy'): Promise<{ mat: THREE.MeshStandardMaterial; exposure: unknown; contrast: unknown; fragment: string }> => {
    const gltf = await parseGlbHeadless(readFileSync(`${DIR}${team}.glb`));
    const t = buildMeshUnitTemplate(gltf, faction, 'x', TEXTURED_INFANTRY_TYPES.has(team), undefined, true, surfaceTableFor('rain'));
    const meshes = skinned(t.root);
    expect(meshes).toHaveLength(1);
    const mat = meshes[0].material as THREE.MeshStandardMaterial;
    expect(isRoleMergeMaterial(mat)).toBe(true);
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader } as unknown as THREE.WebGLProgramParametersWithUniforms;
    mat.onBeforeCompile(shader, null as unknown as THREE.WebGLRenderer);
    const u = shader.uniforms as Record<string, THREE.IUniform | undefined>;
    return { mat, exposure: u.uRainExposure?.value, contrast: u.uRainContrast?.value, fragment: shader.fragmentShader };
  };
  // One team with a bake (its merged material is cloned from the loaded original) and one of ramp parts only (a fresh material).
  for (const [team, textured] of [['rpg_team', true], ['wounded_sarim', false]] as const) {
    it(`${team} (${textured ? 'textured' : 'ramp parts only'}): the enemy reads the enemy's numbers, its KDF twin the KDF's`, async () => {
      expect(TEXTURED_INFANTRY_TYPES.has(team)).toBe(textured);
      const enemy = await merged(team, 'enemy');
      expect(isRainRimMaterial(enemy.mat)).toBe(true);
      expect(rimFlavourOf(enemy.mat)).toBe('rain-enemy');
      expect(enemy.exposure).toBe(2.5);
      expect(enemy.contrast).toBe(1);
      expect(enemy.fragment).toContain('diffuseColor.rgb * uRainExposure');
      const kdf = await merged(team, 'kdf');
      expect(isRainRimMaterial(kdf.mat)).toBe(true);
      expect(rimFlavourOf(kdf.mat)).toBe('rain');
      expect(kdf.exposure).toBe(6);
      expect(kdf.contrast).toBe(1.5);
      expect(kdf.fragment).toContain('diffuseColor.rgb * uRainExposure');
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
