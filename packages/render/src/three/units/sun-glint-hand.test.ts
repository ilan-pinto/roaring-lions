/**
 * GH-3183: a HAND weapon (a figure's `weapon` or `metal`) takes its own glint tier, `hand`, too weak to reach bloom. At the point
 * tier's gain 2 a lined-up rifle or launch tube read about 4.8 against a bloom threshold of 1.0, and drew a white haze or rod.
 * Oracles are LITERALS, never imports of what is under test.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate } from './mesh-unit';
import { isSunGlintMaterial, stepSunGlint, sunGlintTierOf } from './sun-glint';
import { surfaceMaterialFor } from './unit-surface';

/** The sun's strength on a white-lobe glint, per unit of gain: intensity 2.6 x the linear luminance 0.814 of `limestone.0`. */
const SUN_PER_GAIN = 2.12;
/** The brightest a gunmetal surface read UNDER its glint (the Lavi's barrel, Metal, GH-2158: 1.487 = 0.595 + 0.45 gain). */
const WORST_BASE = 0.55;
/** `bloom.ts`: only what is brighter than this, linear, blooms. */
const BLOOM_AT = 1.0;

const MESHES = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));
const TEAMS = readdirSync(MESHES).filter((f) => f.endsWith('.glb')).sort();

/** The gain a material's compiled program is handed. */
function gainOf(m: THREE.Material): number {
  const shader = { uniforms: {} as Record<string, { value: number }>, vertexShader: THREE.ShaderChunk.meshphysical_vert, fragmentShader: THREE.ShaderChunk.meshphysical_frag };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return shader.uniforms.uGlintGain.value;
}
const peak = (m: THREE.Material): number => WORST_BASE + SUN_PER_GAIN * gainOf(m);

async function glintMaterials(file: string): Promise<THREE.Material[]> {
  const template = buildMeshUnitTemplate(await parseGlbHeadless(new Uint8Array(readFileSync(`${MESHES}${file}`))), 'kdf', file.slice(0, -4));
  const found = new Set<THREE.Material>();
  template.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && !Array.isArray(mesh.material) && isSunGlintMaterial(mesh.material)) found.add(mesh.material);
  });
  return [...found];
}

describe('a hand weapon cannot reach bloom (GH-3183)', () => {
  it('a figure\'s weapon and metal are the hand tier; a vehicle\'s metal stays the barrel tier and its glass the point tier', () => {
    stepSunGlint();
    for (const role of ['weapon', 'metal']) {
      const m = surfaceMaterialFor(new THREE.MeshStandardMaterial(), role);
      expect(sunGlintTierOf(m), role).toBe('hand');
      expect(peak(m), role).toBeLessThan(BLOOM_AT);
      expect(gainOf(m), `${role}: a small highlight stays`).toBeGreaterThan(0);
    }
    expect(sunGlintTierOf(surfaceMaterialFor(new THREE.MeshStandardMaterial(), 'metal', undefined, undefined, false, { vehicle: true }))).toBe('barrel');
    expect(sunGlintTierOf(surfaceMaterialFor(new THREE.MeshStandardMaterial(), 'glass', undefined, undefined, false, { vehicle: true }))).toBe('point');
  });

  it('on every shipped team, merged materials included, no glint material can reach bloom', async () => {
    stepSunGlint();
    const over: string[] = [];
    let armed = 0;
    for (const file of TEAMS) {
      const materials = await glintMaterials(file);
      if (materials.length > 0) armed++;
      for (const m of materials) if (sunGlintTierOf(m) !== 'hand' || peak(m) >= BLOOM_AT) over.push(`${file}: ${sunGlintTierOf(m)} ${peak(m).toFixed(2)}`);
    }
    expect(armed, 'teams with a glint material (the check is not vacuous)').toBeGreaterThanOrEqual(22);
    expect(over).toEqual([]);
  }, 120_000);
});
