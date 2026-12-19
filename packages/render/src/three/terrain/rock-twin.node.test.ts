/**
 * @vitest-environment jsdom
 *
 * GH-2647: the node twin of the decor rock's M2 detail layer (`decor-mesh.node.ts`, `createRockTwinFactory`). Compiled on the real
 * rock `BatchedMesh` `buildDecorMesh` makes, by three's own `GLSLNodeBuilder` (no GPU), so these read the generated programs.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildDecorMesh } from './decor-mesh';
import { makeRockDetailUniforms, type RockDetailMaterial, type RockDetailUniforms } from './rock-detail';
import { createRockTwinFactory, nodeRockBindings, ROCK_TWIN_NAME } from './decor-mesh.node';
import { MATERIAL_MATHS } from '../material-maths';
import { censusUnported, PORTED_MATERIAL_KEYS } from '../backend/unported';
import { adoptMaterials, createTwinCache, legacyTwinSlot, NULL_P3_SLOTS } from '../node-material-adoption';
import type { MaterialKit } from '../backend/backend';

type W = typeof import('three/webgpu');

interface Fixture {
  readonly W: W;
  readonly rec: RockDetailUniforms;
  readonly group: THREE.Group;
  readonly mesh: THREE.BatchedMesh;
  readonly legacy: RockDetailMaterial;
  readonly twin: THREE.Material;
  readonly renderer: InstanceType<W['WebGPURenderer']>;
}

async function fixture(): Promise<Fixture> {
  const W = await import('three/webgpu');
  const TSL = await import('three/tsl');
  const rec = makeRockDetailUniforms();
  const parts = new Map([
    ['rock_0', [{ role: 'rock' as const, geometry: new THREE.BoxGeometry().translate(0, 0.5, 0) }]],
    ['sand_0', [{ role: 'sand' as const, geometry: new THREE.BoxGeometry() }]],
  ]);
  const group = buildDecorMesh(
    [
      { family: 'rock', variant: 0, x: 4.5, z: 7.25, y: 0.5, yawTurns: 0.125, scale: 1.2 },
      { family: 'rock', variant: 0, x: 11, z: 2, y: 0, yawTurns: 0, scale: 1 },
      { family: 'sand', variant: 0, x: 1, z: 1, y: 0, yawTurns: 0, scale: 1 },
    ],
    { parts },
    undefined,
    undefined,
    false,
    rec
  );
  const mesh = group.getObjectByName('decor-rock') as THREE.BatchedMesh;
  const legacy = mesh.material as RockDetailMaterial;
  const twin = createRockTwinFactory({ W, TSL, maths: MATERIAL_MATHS.rock })(legacy);
  const renderer = new W.WebGPURenderer({ forceWebGL: true });
  (renderer as unknown as { backend: { extensions: { has(): boolean } } }).backend.extensions = { has: () => false };
  return { W, rec, group, mesh, legacy, twin, renderer };
}

interface Built {
  readonly vertex: string;
  readonly fragment: string;
  readonly fragmentUniforms: ReadonlySet<unknown>;
}

function compile(f: Fixture, material: THREE.Material): Built {
  const builder = new f.W.GLSLNodeBuilder(f.mesh, f.renderer) as unknown as {
    scene: THREE.Scene;
    camera: THREE.Camera;
    material: unknown;
    build(): void;
    vertexShader: string;
    fragmentShader: string;
    uniforms: { fragment: Array<{ node: unknown; name: string }> };
  };
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.OrthographicCamera();
  builder.material = material;
  builder.build();
  return { vertex: builder.vertexShader, fragment: builder.fragmentShader, fragmentUniforms: new Set(builder.uniforms.fragment.map((u) => u.node)) };
}

describe('GH-2647: the rock twin', () => {
  it('adoption: the legacy rock material is the `rock` slot; sand, and the twin itself, are not', async () => {
    const f = await fixture();
    expect(legacyTwinSlot(f.legacy)).toBe('rock');
    const sand = (f.group.getObjectByName('decor-sand') as THREE.Mesh).material as THREE.Material;
    expect(legacyTwinSlot(sand)).toBe(null);
    expect(legacyTwinSlot(f.twin)).toBe(null);
    expect(f.twin.name).toBe(ROCK_TWIN_NAME);
  });

  it('the census: ported on the matched legacy arm, named `rl-rock-detail` when the twin is missing', async () => {
    const f = await fixture();
    const scene = new THREE.Scene();
    scene.add(f.group);
    expect(PORTED_MATERIAL_KEYS.has('rl-rock-detail')).toBe(true);
    expect(censusUnported(scene, { portedKeys: PORTED_MATERIAL_KEYS }).map((h) => h.key)).not.toContain('rl-rock-detail');
    expect(censusUnported(scene).map((h) => h.key)).toContain('rl-rock-detail');
  });

  it('adoption copies the legacy render state WHOLE: the rock is a P3-default twin, not a P2 slot (review)', async () => {
    const f = await fixture();
    // Fields the twin's factory does not name: only `copyRenderState` can carry them.
    f.legacy.polygonOffset = true;
    f.legacy.polygonOffsetFactor = 3;
    f.legacy.stencilWrite = true;
    f.legacy.stencilRef = 7;
    const TSL = await import('three/tsl');
    const kit: MaterialKit = { ...NULL_P3_SLOTS, ground: null, foliage: null, ring: null, rock: createRockTwinFactory({ W: f.W, TSL, maths: MATERIAL_MATHS.rock }) };
    expect(adoptMaterials(f.group, kit, createTwinCache())).toBeGreaterThan(0);
    const twin = f.mesh.material as THREE.MeshStandardMaterial;
    expect(twin.name).toBe(ROCK_TWIN_NAME);
    expect([twin.polygonOffset, twin.polygonOffsetFactor, twin.stencilWrite, twin.stencilRef]).toEqual([true, 3, true, 7]);
  });

  it('carries the ramp look: the colour object shared, roughness, metalness', async () => {
    const f = await fixture();
    const t = f.twin as THREE.MeshStandardMaterial;
    expect(t.color).toBe(f.legacy.color);
    expect([t.roughness, t.metalness]).toEqual([f.legacy.roughness, f.legacy.metalness]);
  });

  it('the program: three noise functions, the part height attribute, the derivative, the strength uniform', async () => {
    const f = await fixture();
    const b = compile(f, f.twin);
    // Three generated functions: hash and noise with three float parameters, the fbm with four (its footprint, the octave fade).
    expect(b.fragment.match(/float\s+\w+\s*\(\s*float\s+\w+\s*,\s*float\s+\w+\s*,\s*float\s+\w+\s*\)\s*\{/g)?.length).toBe(2);
    expect(b.fragment.match(/float\s+\w+\s*\(\s*float\s+\w+\s*,\s*float\s+\w+\s*,\s*float\s+\w+\s*,\s*float\s+\w+\s*\)\s*\{/g)?.length).toBe(1);
    expect(b.vertex).toMatch(/\brlRockH\b/);
    expect(b.fragment).toMatch(/\b(fwidth|dFdx)\b/);
    const bound = nodeRockBindings(f.twin);
    if (bound === null) throw new Error('spec: the twin registered no binding');
    expect(b.fragmentUniforms.has(bound.uRockDetail)).toBe(true);
    // The hash's own constants reach the program.
    for (const lit of ['0.3183099', '17.0']) expect(b.fragment).toContain(lit);
    // The inputs, pinned: the RAW part-local position (the legacy `position`, not a batched or world one) feeds the noise AND the
    // footprint (`fwidth` of that same varying, the octave fade); no normal is carried (no chip).
    const posVarying = /\b(nodeVarying\d+) = position;/.exec(b.vertex)?.[1];
    expect(posVarying).toBeDefined();
    expect(b.fragment).toContain(`fwidth( ${String(posVarying)} )`);
    expect(b.vertex).not.toMatch(/\bnodeVarying\d+ = normal;/);
    expect(b.vertex).toMatch(/\bnodeVarying\d+ = rlRockH;/);
  });

  it('a write to the record reaches the node on the next render update (the `rock-detail` debug layer)', async () => {
    const f = await fixture();
    const bound = nodeRockBindings(f.twin);
    if (bound === null) throw new Error('spec: the twin registered no binding');
    const node = bound.uRockDetail as unknown as { value: number; onRenderUpdate?: unknown; updateType: string; update?: (frame: unknown) => void };
    f.rec.strength.value = 0;
    (node as unknown as { update(frame: unknown): void }).update({});
    expect(node.value).toBe(0);
    f.rec.strength.value = 1;
    (node as unknown as { update(frame: unknown): void }).update({});
    expect(node.value).toBe(1);
  });
});
