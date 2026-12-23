/**
 * @vitest-environment jsdom
 */
// GH-3103: the body blood stain on the node backend. The twin is built by the backend's own factory from a REAL bloodied legacy
// material (`bloodMaterialFor`) and compiled by three's own builders (no GPU), so these read generated programs.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { censusUnported } from '../backend/unported';
import { BLOOD_MAX_FIGURES, BLOOD_PART_ATTRIBUTE, bloodMaterialFor, bloodTones } from './blood';
import { adoptUnits, bindingsOf, compile, compileWgsl, runUpdate, uniformOf, unitDeps } from './unit-twin.test-support';
import type { UN } from './unit-material.node';

const tones = bloodTones({ fresh: '#8E1210', mid: '#6A1511', dry: '#4A2012' });

/** One template's geometry and material, as every clone of a template shares them. */
const GEOMETRY = ((): THREE.BufferGeometry => {
  const g = new THREE.BoxGeometry();
  const n = g.getAttribute('position').count;
  g.setAttribute(BLOOD_PART_ATTRIBUTE, new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
  return g;
})();
function man(seed: number, wx: number, base: THREE.MeshStandardMaterial = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.6 })): THREE.Mesh {
  const g = GEOMETRY;
  const wounds: [number, number, number][] = [[wx, 1.1, 0.2]];
  return new THREE.Mesh(g, bloodMaterialFor(base, seed, false, 12.5, wounds, tones));
}

describe('the node twin of the body stain', () => {
  it('adopts a bloodied material as a unit twin with no unported term, and binds the man\'s uniforms', async () => {
    const d = await unitDeps();
    const m = man(7, 0.1);
    const root = new THREE.Group().add(m);
    adoptUnits(d, root);
    const twin = m.material as THREE.Material;
    expect(twin.name).toContain('blood');
    expect(censusUnported(root)).toEqual([]);
    for (const name of ['uBloodNow', 'uBloodSeed', 'uBloodBirth', 'uBloodLie', 'uBloodW', 'uBloodCol']) expect(bindingsOf(twin).uniforms.has(name), name).toBe(true);
    expect(bindingsOf(twin).applied).toContain('rl-blood');
  });

  it('two men of one template share ONE twin and each draws its own seed, birth and wound (read per drawn object)', async () => {
    const d = await unitDeps();
    const template = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.6 });
    const a = man(7, 0.1, template);
    const b = man(19, -0.3, template);
    // One template material, two men: the legacy clones differ (their records), the twin is memoised on the shared base.
    adoptUnits(d, new THREE.Group().add(a, b));
    const ta = a.material as THREE.Material;
    expect(b.material).toBe(ta);
    const seed = uniformOf(ta, 'uBloodSeed');
    runUpdate(seed, a);
    expect((seed as unknown as { value: number }).value).toBe(7);
    runUpdate(seed, b);
    expect((seed as unknown as { value: number }).value).toBe(19);
    compile(d, a, ta); // the array's buffer is made when the graph is built
    const w = uniformOf(ta, 'uBloodW') as UN;
    runUpdate(w, b);
    expect((w.array as THREE.Vector3[])[0]?.x).toBeCloseTo(-0.3, 6);
    expect((w.array as THREE.Vector3[]).length).toBe(BLOOD_MAX_FIGURES);
  });

  it('compiles on GLSL and WGSL, reads the part attribute and draws the stained surface (roughness 0.72)', async () => {
    const d = await unitDeps();
    const m = man(7, 0.1);
    adoptUnits(d, new THREE.Group().add(m));
    const glsl = compile(d, m, m.material as THREE.Material);
    expect(glsl.vertex).toContain(BLOOD_PART_ATTRIBUTE);
    expect(glsl.fragment).toContain('0.72');
    const wgsl = compileWgsl(d, m, m.material as THREE.Material);
    expect(wgsl.vertex).toContain(BLOOD_PART_ATTRIBUTE);
    expect(wgsl.fragment).toContain('0.72');
  });
});
