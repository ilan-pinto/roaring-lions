/**
 * GH-2817: the renderer keeps `surrender_arms` apart from the merged body and draws it only while a surrender clip gives
 * its bones a size (`surrender-arms.ts`).
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, disposeMeshUnitTemplate, instantiateMeshUnit } from './mesh-unit';
import { attachMeshSilhouette } from './silhouette';
import { holdMeshTemplateOnGpu } from './mesh-geometry-hold';
import { applyMeshClip } from './mesh-clip';
import { beginMeshEvac, stepMeshEvac } from './mesh-evac';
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

const skinnedArms = (root: THREE.Object3D): THREE.SkinnedMesh => root.getObjectByName(SURRENDER_ARMS_NAME) as THREE.SkinnedMesh;
const bonesOf = (root: THREE.Object3D, re: RegExp): THREE.Bone[] => {
  const out: THREE.Bone[] = [];
  root.traverse((o) => { if ((o as THREE.Bone).isBone && re.test(o.name)) out.push(o as THREE.Bone); });
  if (out.length === 0) throw new Error(`no bone ${re}`);
  return out;
};
const WORN = /_open(up|fore|liner)(_[LR])?$/;
const OWN = /_(upperarm|shball)_[LR]$/;
/** Every worn bone at full size (or none), his own the other way. */
const wears = (root: THREE.Object3D, worn: boolean): void => {
  for (const b of bonesOf(root, WORN)) expect(b.scale.x, b.name).toBeCloseTo(worn ? 1 : 0, 6);
  for (const b of bonesOf(root, OWN)) expect(b.scale.x, b.name).toBeCloseTo(worn ? 0 : 1, 6);
};

describe('the worn arms\' bounds, as the game has them', () => {
  it('after the template is held, every arm vertex of both surrender clips is inside', async () => {
    const t = await load();
    holdMeshTemplateOnGpu(t);
    const entity = instantiateMeshUnit(t, 'sarim_rifles', 4);
    const arms = skinnedArms(entity.root);
    const mixer = new THREE.AnimationMixer(entity.root);
    const v = new THREE.Vector3();
    let posed = 0;
    for (const name of ['surrenderIn', 'surrender']) {
      const clip = entity.actions.get(name as never)!.getClip();
      mixer.stopAllAction();
      const action = mixer.clipAction(clip);
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.play();
      for (let k = 0; k <= 30; k++) {
        mixer.setTime((k / 30) * clip.duration);
        entity.root.updateMatrixWorld(true);
        if (!arms.visible) continue;
        posed++;
        let far = 0;
        for (let i = 0; i < arms.geometry.getAttribute('position').count; i++) {
          arms.getVertexPosition(i, v);
          far = Math.max(far, v.distanceTo(arms.boundingSphere!.center));
          expect(arms.boundingBox!.containsPoint(v), `${name} ${k} ${i} box`).toBe(true);
        }
        expect(far, `${name} ${k}`).toBeLessThanOrEqual(arms.boundingSphere!.radius);
      }
    }
    expect(posed).toBeGreaterThan(30);
  });
});

describe('the worn arms when the clip stops, or he is led away', () => {
  it('a stopped mixer shows his own arms only', async () => {
    const t = await load();
    const entity = instantiateMeshUnit(t, 'sarim_rifles', 5);
    const arms = skinnedArms(entity.root);
    entity.root.updateMatrixWorld(true);
    expect(arms.visible, 'never posed').toBe(false);
    wears(entity.root, false);
    applyMeshClip(entity, 'surrender', { cut: true });
    entity.mixer.update(0.5);
    entity.root.updateMatrixWorld(true);
    expect(arms.visible).toBe(true);
    wears(entity.root, true);
    entity.mixer.stopAllAction();
    entity.root.updateMatrixWorld(true);
    expect(arms.visible).toBe(false);
    wears(entity.root, false);
  });

  it('fading out alive from `surrender` (`beginMeshEvac`), he keeps his raised arms and only those, to the end', async () => {
    const t = await load();
    const entity = instantiateMeshUnit(t, 'sarim_rifles', 6);
    const arms = skinnedArms(entity.root);
    const scene = new THREE.Scene();
    scene.add(entity.root);
    applyMeshClip(entity, 'surrender', { cut: true });
    entity.mixer.update(0.2);
    const leaving = beginMeshEvac(entity);
    let steps = 0;
    for (;;) {
      const state = stepMeshEvac(leaving, 1 / 20, scene);
      if (state === 'removed') break;
      steps++;
      entity.root.updateMatrixWorld(true);
      expect(arms.visible, `step ${steps}`).toBe(true);
      wears(entity.root, true);
      const opacity = (arms.material as THREE.Material).opacity;
      expect(opacity, `the arms fade with the body, step ${steps}`).toBeLessThan(1);
    }
    expect(steps).toBeGreaterThan(10);
  });
});

describe('the worn arms\' mesh', () => {
  it('any one of its joints at any size shows it', async () => {
    const t = await load();
    const entity = instantiateMeshUnit(t, 'sarim_rifles', 7);
    const arms = skinnedArms(entity.root);
    const bones = bonesOf(entity.root, WORN);
    for (const bone of bones) {
      // one man may play a clip of his own, and a cross-fade leaves a bone part of the way
      bone.scale.setScalar(0.5);
      entity.root.updateMatrixWorld(true);
      expect(arms.visible, bone.name).toBe(true);
      bone.scale.setScalar(0);
      entity.root.updateMatrixWorld(true);
      expect(arms.visible, bone.name).toBe(false);
    }
  });

  it('draws as the body does, and keeps its role', async () => {
    const t = await load();
    const arms = skinnedArms(t.root);
    const body = skinned(t.root).find((m) => m !== arms)!;
    expect([arms.castShadow, arms.receiveShadow, arms.renderOrder]).toEqual([true, true, body.renderOrder]);
    expect((arms.userData as { rl_role?: string }).rl_role).toBe('uniform');
  });

  // Only `template.materials` get the sky light (`adoptEnvironment`) and are freed with the mission. The merge threw the uniform's
  // away with the part, and the arms went on drawing with it: near black in the shade beside a body that was not.
  it('its material is the template\'s: listed for the sky light, alive after the merge, freed once with the template', async () => {
    const freed = new Map<THREE.Material, number>();
    const dispose = THREE.Material.prototype.dispose;
    THREE.Material.prototype.dispose = function (this: THREE.Material) { freed.set(this, (freed.get(this) ?? 0) + 1); dispose.call(this); };
    try {
      // The headless parse decodes no bake, and unbaked each part has a ramp material of its own. The browser's parts share one baked one.
      const gltf = await parseGlbHeadless(readFileSync(GLB));
      const baked = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, map: new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1) });
      for (const m of skinned(gltf.scene)) m.material = baked;
      const t = buildMeshUnitTemplate(gltf, 'enemy', 'sarim_rifles', true);
      let arms: THREE.SkinnedMesh | null = null;
      t.root.traverse((o) => { if (o.name === SURRENDER_ARMS_NAME) arms = o as THREE.SkinnedMesh; });
      const material = (arms as unknown as THREE.SkinnedMesh).material as THREE.Material;
      expect(t.materials.filter((m) => m === material)).toHaveLength(1);
      expect(freed.get(material) ?? 0).toBe(0);
      disposeMeshUnitTemplate(t);
      expect(freed.get(material)).toBe(1);
    } finally {
      THREE.Material.prototype.dispose = dispose;
    }
  });

  it('on a build that merges nothing it still keeps an outline of its own', async () => {
    const t = await load(false);
    const entity = instantiateMeshUnit(t, 'sarim_rifles', 8);
    const outlines = attachMeshSilhouette(entity.root, new THREE.MeshBasicMaterial());
    const arms = skinnedArms(entity.root);
    const own = outlines.filter((o) => o.parent === arms);
    expect(own).toHaveLength(1);
    expect(own[0].geometry.getAttribute('position').count).toBeLessThanOrEqual(arms.geometry.getAttribute('position').count);
    // and no other outline draws the arms' vertices with the body's
    const others = outlines.filter((o) => o !== own[0]).reduce((n, o) => n + o.geometry.getIndex()!.count, 0);
    const bodies = skinned(entity.root).filter((m) => m !== arms).reduce((n, m) => n + m.geometry.getIndex()!.count, 0);
    expect(others).toBeLessThanOrEqual(bodies);
  });
});
