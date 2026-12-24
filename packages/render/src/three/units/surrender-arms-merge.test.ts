/**
 * GH-2817: `surrender_arms`, the worn arms of a surrendering team, as the GLB ships them (`sarim_rifles.glb`): they can
 * merge into the body (same skeleton, storage and draw state), and their bones step, and are no body of the ragdoll.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit } from './mesh-unit';
import { mergeRefusal, planRoleMerge, type RolePart } from './role-merge';
import { figureLinks } from '../physics/ragdoll-rig';

const GLB = fileURLToPath(new URL('../../../../../art/meshes/sarim_rifles.glb', import.meta.url));
const SURRENDER_ARMS_NAME = 'surrender_arms';
const skinned = (root: THREE.Object3D): THREE.SkinnedMesh[] => {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh && !(o.userData as { rl_silhouette?: boolean }).rl_silhouette) out.push(o as THREE.SkinnedMesh); });
  return out;
};
const load = async (mergeRoles?: boolean) => {
  const gltf = await parseGlbHeadless(readFileSync(GLB));
  return buildMeshUnitTemplate(gltf, 'enemy', 'sarim_rifles', true, undefined, undefined, undefined, mergeRoles);
};

describe('the worn arms could merge into the body', () => {
  it('the merge refuses nothing, and they land in the uniform\'s draw group', async () => {
    // built unmerged, the arms still stand apart as a part of their own
    const t = await load(false);
    const parts: RolePart[] = skinned(t.root).map((mesh) => ({ mesh, material: mesh.material as THREE.MeshStandardMaterial }));
    expect(parts.map((p) => p.mesh.name)).toContain(SURRENDER_ARMS_NAME);
    expect(mergeRefusal(parts)).toBeNull();
    const group = planRoleMerge(parts).find((g) => g.some((p) => p.mesh.name === SURRENDER_ARMS_NAME))!;
    expect(group.map((p) => p.mesh.name)).toContain('uniform');
  });
});

describe('the worn arms\' bones, to the readers of the skeleton', () => {
  const WORN = /_open(up|fore|liner)(_[LR])?$/;

  it('three\'s own mixer steps their size, never part of the way', async () => {
    const t = await load();
    const entity = instantiateMeshUnit(t, 'sarim_rifles', 3);
    const bones: THREE.Object3D[] = [];
    entity.root.traverse((o) => { if ((o as THREE.Bone).isBone && (WORN.test(o.name) || /_(shball|upperarm)_[LR]$/.test(o.name))) bones.push(o); });
    expect(bones.length).toBe(3 * 9);
    const clip = entity.actions.get('surrenderIn' as never)!.getClip();
    const mixer = new THREE.AnimationMixer(entity.root);
    mixer.clipAction(clip).play();
    for (let k = 0; k < 400; k++) {
      mixer.setTime((k / 400) * clip.duration);
      for (const b of bones) expect(Math.min(Math.abs(b.scale.x), Math.abs(b.scale.x - 1)), `${b.name} ${k}`).toBeLessThan(1e-6);
    }
  });

  it('none becomes a body of the ragdoll', async () => {
    const t = await load();
    const figures: THREE.Bone[] = [];
    t.root.traverse((o) => { if ((o as THREE.Bone).isBone && /^sar[0-9]_root$/.test(o.name)) figures.push(o as THREE.Bone); });
    expect(figures).toHaveLength(3);
    for (const f of figures) {
      const names = figureLinks(f).map((l) => l.bone.name);
      expect(names.length).toBeGreaterThan(8);
      expect(names.filter((n) => WORN.test(n) || n.includes('_shball'))).toEqual([]);
    }
  });
});

describe('the worn arms\' bones rest at no size', () => {
  it('and nothing read off the skeleton at rest is infinite or not a number', async () => {
    const t = await load();
    const entity = instantiateMeshUnit(t, 'sarim_rifles', 9);
    entity.root.updateMatrixWorld(true);
    let worn = 0;
    entity.root.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      if (/_open(up|fore|liner)(_[LR])?$/.test(o.name)) {
        worn++;
        expect([o.scale.x, o.scale.y, o.scale.z], o.name).toEqual([0, 0, 0]);
      }
      expect(o.matrixWorld.elements.every(Number.isFinite), o.name).toBe(true);
    });
    expect(worn).toBe(3 * 5);
    entity.root.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      for (const inverse of mesh.skeleton.boneInverses) {
        expect(inverse.elements.every(Number.isFinite)).toBe(true);
        expect(Math.abs(inverse.determinant())).toBeGreaterThan(1e-6);
      }
      mesh.computeBoundingSphere();
      expect(Number.isFinite(mesh.boundingSphere!.radius) && mesh.boundingSphere!.center.toArray().every(Number.isFinite), mesh.name).toBe(true);
    });
  });
});
