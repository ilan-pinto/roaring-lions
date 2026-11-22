/**
 * GH-1438 E14 crowd readback: 64 civilians from the REAL shipped GLBs through `instantiateMeshUnit(template, type, entityId)`,
 * then the colour each instance's DRAWN meshes actually hold. A tint table that is built but never bound reads as one tone here.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit } from './mesh-unit';
import { meshRoleOf } from './civilian-tint';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';

const FIGURES = ['civilian_child', 'civilian_woman', 'farm_worker', 'office_worker'] as const;
const N = 256;

describe('civilian crowd: tones in use (GH-1438 E14)', () => {
  it('256 shipped civilians (64 per figure) draw at least 5 skin and 5 cloth colours per figure, on materials that differ', async () => {
    const templates = [];
    for (const f of FIGURES) {
      const bytes = readFileSync(fileURLToPath(new URL(`../../../../../art/meshes/civilians/${f}.glb`, import.meta.url)));
      const gltf = await parseGlbHeadless(bytes);
      // The headless parse decodes no image, so `material.map` is null and the template takes the PALETTE path. The browser decodes
      // the bake and takes the TEXTURED path: stand a placeholder map in, so this exercises the path that ships.
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) (m.material as THREE.MeshStandardMaterial).map = new THREE.Texture();
      });
      templates.push(buildMeshUnitTemplate(gltf, 'civilian', `${f}.glb`, TEXTURED_INFANTRY_TYPES.has('civilians')));
    }
    const skin = new Set<string>();
    const cloth = new Set<string>();
    const scarf = new Set<string>();
    const faceMats = new Set<THREE.Material>();
    const clothMats = new Set<THREE.Material>();
    const report: string[] = [];
    for (let id = 0; id < N; id++) {
      const root = instantiateMeshUnit(templates[id % 4], 'civilians', id).root;
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const role = meshRoleOf(m);
        const mat = m.material as THREE.MeshStandardMaterial;
        const key = `${id % 4}:${[mat.color.r, mat.color.g, mat.color.b].map((v) => v.toFixed(4)).join(",")}`;
        if (role === 'face') { skin.add(key); faceMats.add(mat); }
        if (role === 'uniform') { cloth.add(key); clothMats.add(mat); }
        if (role === 'keffiyeh') scarf.add(key);
        if (id < 4) report.push(`fig${id} role=${role} mat=${mat.name} color=${mat.color.getHexString()}`);
      });
    }
    console.log(report.join('\n'));
    console.log(`distinct skin(fig:color)=${skin.size} cloth=${cloth.size} scarf=${scarf.size} faceMats=${faceMats.size} clothMats=${clothMats.size}`);
    for (let f = 0; f < 4; f++) {
      expect([...skin].filter((k) => k.startsWith(`${f}:`)).length, `figure ${f} skin tones`).toBeGreaterThanOrEqual(5);
      expect([...cloth].filter((k) => k.startsWith(`${f}:`)).length, `figure ${f} cloth tones`).toBeGreaterThanOrEqual(5);
    }
    expect(faceMats.size).toBeGreaterThanOrEqual(20);
    expect(clothMats.size).toBeGreaterThanOrEqual(20);
  });
});
