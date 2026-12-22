/**
 * GH-2869: a killed figure's weapon stops catching the GH-1361 sun-glint lobe at the KILL, not at the settle. A falling weapon
 * swings through every angle, and one lined up with the sun bloomed mid-fall (seen on the GH-2694 Metal check). The living path
 * is pinned beside it: a figure that shares the same weapon material and is still alive keeps its glint.
 *
 * Gains are literals: the live point tier reads `HDR_GAINS.sunGlint` (2), a corpse reads the constant 0.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitEntity } from './mesh-unit';
import { parseFixture } from './mesh-fixture';
import { beginMeshDeath, beginMeshDeathFade } from './mesh-death';
import { applyMeshClip } from './mesh-clip';
import { applySunGlint, isDeadSunGlintMaterial, setSunGlintPass, stripSunGlint, sunGlintUniforms } from './sun-glint';
import { markTwin } from '../twin-identity';

/** The gain uniform the program would be compiled with, after the material's own hook chain. */
function gainOf(m: THREE.Material): { value: number } {
  const shader = {
    uniforms: {} as Record<string, { value: unknown }>,
    vertexShader: THREE.ShaderChunk.meshphysical_vert,
    fragmentShader: THREE.ShaderChunk.meshphysical_frag,
  };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return shader.uniforms.uGlintGain as { value: number };
}

function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
}

/** The three ways a kill starts (`beginMeshDeath`): a fall clip; "already down" (the living clip keys the wreck's scales); the topple. */
const PATHS = {
  falling: { clips: ['idle', 'fall', 'wreck'], live: 'idle' },
  settling: { clips: ['idle', 'move', 'wreck'], live: 'idle' },
  toppling: { clips: ['idle', 'move', 'wreck'], live: 'move' },
} as const;
const SCALES = { idle: { root: 0, deathRoot: 1 }, move: { root: 1, deathRoot: 0 }, wreck: { root: 0, deathRoot: 1 } };

/** Two figures of one template, every mesh drawn with ONE shared weapon material. */
async function twoFiguresSharing(weapon: THREE.Material, path: keyof typeof PATHS = 'falling'): Promise<[MeshUnitEntity, MeshUnitEntity]> {
  const p = PATHS[path];
  const gltf = await parseFixture({ roleName: 'uniform', clipName: [...p.clips], scaleClips: path === 'falling' ? undefined : SCALES });
  const template = buildMeshUnitTemplate(gltf, 'kdf');
  const a = instantiateMeshUnit(template, 'inf_squad');
  const b = instantiateMeshUnit(template, 'inf_squad');
  for (const e of [a, b]) {
    for (const m of meshesOf(e.root)) m.material = weapon;
    applyMeshClip(e, p.live);
  }
  return [a, b];
}

function weapon(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial();
  applySunGlint(m);
  return m;
}

describe('GH-2869: the glint ends at the kill', () => {
  it.each(['falling', 'settling', 'toppling'] as const)('the dying path (%s): the figure draws with gain 0 from the kill, before any frame of its death', async (path) => {
    setSunGlintPass(true);
    const w = weapon();
    const [dying] = await twoFiguresSharing(w, path);
    const d = beginMeshDeath(dying, 4);
    expect(d.phase).toBe(path);
    const mats = meshesOf(dying.root).map((m) => m.material as THREE.Material);
    expect(mats.length).toBeGreaterThan(0);
    for (const m of mats) {
      expect(m).not.toBe(w);
      expect(gainOf(m).value).toBe(0);
    }
  });

  it('the living path: a figure sharing the same weapon material keeps the live gain (2) while its neighbour dies', async () => {
    setSunGlintPass(true);
    const w = weapon();
    const [dying, living] = await twoFiguresSharing(w);
    beginMeshDeath(dying, 4);
    expect(meshesOf(living.root).length).toBeGreaterThan(0);
    for (const m of meshesOf(living.root)) {
      expect(m.material).toBe(w);
      expect(gainOf(m.material as THREE.Material)).toBe(sunGlintUniforms().gain);
    }
    expect(sunGlintUniforms().gain.value).toBe(2);
  });

  it('a death-fade clone cut from a stripped figure stays dead; a fade of a living one still glints', () => {
    setSunGlintPass(true);
    const deadRoot = new THREE.Group();
    deadRoot.add(new THREE.Mesh(new THREE.BufferGeometry(), weapon()));
    stripSunGlint(deadRoot);
    const [deadSwap] = beginMeshDeathFade(deadRoot);
    expect(isDeadSunGlintMaterial(deadSwap.fade)).toBe(true);
    expect(gainOf(deadSwap.fade).value).toBe(0);

    const liveRoot = new THREE.Group();
    liveRoot.add(new THREE.Mesh(new THREE.BufferGeometry(), weapon()));
    const [liveSwap] = beginMeshDeathFade(liveRoot);
    expect(isDeadSunGlintMaterial(liveSwap.fade)).toBe(false);
    expect(gainOf(liveSwap.fade)).toBe(sunGlintUniforms().gain);
    // The same program: the kill compiles nothing new, only the gain uniform differs.
    expect(deadSwap.fade.customProgramCacheKey()).toBe(liveSwap.fade.customProgramCacheKey());
  });

  it('leaves a node twin as it is: it copies the glint mark but has no glint term, and a clone would lose its legacy record', () => {
    const legacy = weapon();
    const twin = new THREE.MeshStandardMaterial();
    twin.userData = { ...legacy.userData };
    markTwin(twin, legacy);
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.BufferGeometry(), twin));
    stripSunGlint(root);
    expect((root.children[0] as THREE.Mesh).material).toBe(twin);
  });
});
