/**
 * GH-2817: the renderer keeps `surrender_arms` apart from the merged body and draws it only while a surrender clip gives
 * its bones a size (`surrender-arms.ts`).
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit } from './mesh-unit';
import { attachMeshSilhouette } from './silhouette';
import { SURRENDER_ARMS_NAME, SurrenderArmsMesh } from './surrender-arms';

const GLB = fileURLToPath(new URL('../../../../../art/meshes/sarim_rifles.glb', import.meta.url));

const skinned = (root: THREE.Object3D): THREE.SkinnedMesh[] => {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh && !(o.userData as { rl_silhouette?: boolean }).rl_silhouette) out.push(o as THREE.SkinnedMesh); });
  return out;
};
const load = async (mergeRoles?: boolean) => {
  const gltf = await parseGlbHeadless(readFileSync(GLB));
  return buildMeshUnitTemplate(gltf, 'enemy', 'sarim_rifles', true, undefined, undefined, undefined, mergeRoles);
};

describe('the worn arms are drawn only while he surrenders', () => {
  it('a mesh of their own, on the entity\'s skeleton, with bounds that hold the men', async () => {
    const t = await load();
    const entity = instantiateMeshUnit(t, 'sarim_rifles', 1);
    const arms = entity.root.getObjectByName(SURRENDER_ARMS_NAME) as SurrenderArmsMesh;
    expect(arms).toBeInstanceOf(SurrenderArmsMesh);
    const body = skinned(entity.root).filter((m) => m !== arms);
    expect(body).toHaveLength(1);
    expect(arms.parent).toBe(body[0].parent);
    expect(arms.boundingSphere!.radius).toBeGreaterThan(0.5);
  });

  it('hidden in every other clip, shown in both surrender clips, hidden again afterwards; its outline with it', async () => {
    const t = await load();
    const entity = instantiateMeshUnit(t, 'sarim_rifles', 2);
    const outlines = attachMeshSilhouette(entity.root, new THREE.MeshBasicMaterial());
    const arms = entity.root.getObjectByName(SURRENDER_ARMS_NAME) as THREE.SkinnedMesh;
    const outline = outlines.find((o) => o.name === `${SURRENDER_ARMS_NAME}__silhouette`)!;
    expect(outline.parent).toBe(arms);
    // what three draws: a mesh whose own flag and every parent's is up
    const drawn = (o: THREE.Object3D): boolean => o.visible && (o.parent === null || drawn(o.parent));
    const mixer = new THREE.AnimationMixer(entity.root);
    const at = (name: string, t01: number): boolean => {
      const clip = entity.actions.get(name as never)!.getClip();
      mixer.stopAllAction();
      mixer.clipAction(clip).play();
      mixer.setTime(t01 * clip.duration * 0.999);
      entity.root.updateMatrixWorld();
      expect(drawn(outline)).toBe(drawn(arms));
      return drawn(arms);
    };
    const others = [...entity.actions.keys()].filter((n) => !String(n).startsWith('surrender'));
    expect(others.length).toBeGreaterThan(8);
    for (const name of others) for (const t01 of [0, 0.5, 1]) expect(at(name, t01), `${name} ${t01}`).toBe(false);
    for (const t01 of [0, 0.5, 1]) expect(at('surrender', t01), `surrender ${t01}`).toBe(true);
    // the hands are on the weapon as `surrenderIn` starts, and the worn arms come on the way up
    expect(at('surrenderIn', 0)).toBe(false);
    for (const t01 of [0.75, 1]) expect(at('surrenderIn', t01), `surrenderIn ${t01}`).toBe(true);
    for (const name of others) expect(at(name, 0.5), `${name} after`).toBe(false);
  });
});
