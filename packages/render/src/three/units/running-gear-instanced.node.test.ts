/**
 * @vitest-environment jsdom
 *
 * GH-2099 follow-up: the node twin of the INSTANCED running gear (`rl-running-gear-i1`, `runningGearInstancedTerms`), built from REAL gear
 * sets (`VehicleInstances.pushGear`), adopted through the real memo and compiled by three's own GLSL and WGSL node builders (text only:
 * no GPU runs here, so the WebGPU witness is the CI `visual-backends (webgpu)` job). Oracles are LITERALS. Falsifications, each run by hand
 * and listed in the commit message:
 *  - the row: drop `instanceIndex` from the row (`rowBase` alone) and the program no longer reads an instance;
 *  - the carry: drop the matrix texels and the displacement is not carried through the instance's rotation;
 *  - one twin per original material: key the memo on the clone and two sets stop sharing it.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RG_MATRIX_TEXEL, RG_TRACK_TEXEL, makeRunningGearState, parseRunningGear, type RunningGearSpec } from './running-gear';
import { RG_INSTANCED_PROGRAM_KEY, runningGearInstancedUniformsOf } from './running-gear-material';
import { RUNNING_GEAR_INSTANCED_SEGMENT } from './running-gear.node';
import { collectVehicleParts, syncVehicleParts, VehicleInstances } from './vehicle-instances';
import type { VehicleMeshEntity } from './mesh-vehicle';
import { adoptUnits, bindingsOf, builderRenderer, compile, compileWgsl, laviMaterial, mainOf, runUpdate, taggedGeometry, uniformOf, unitDeps } from './unit-twin.test-support';

const SPEC = parseRunningGear(
  {
    rl_running_gear: {
      version: 1,
      wheels: [
        { side: 'r', index: 0, centre: [0, 0.4, 1], radius: 0.4, cutRadius: 0.41, steer: false, maxSteerRad: 0 },
        { side: 'l', index: 0, centre: [0, 0.4, -1], radius: 0.4, cutRadius: 0.41, steer: false, maxSteerRad: 0 },
      ],
      tracks: [{ side: 'r', loopLength: 6, pitch: 0.2, gauge: 1 }],
    },
  },
  'fixture'
) as RunningGearSpec;

function hull(geometry: THREE.BufferGeometry, material: THREE.Material, at: number): VehicleMeshEntity {
  const root = new THREE.Group();
  root.position.set(at, 0, 0);
  const mesh = new THREE.Mesh(geometry, material);
  root.add(mesh);
  return { root, liveTop: [mesh] } as unknown as VehicleMeshEntity;
}

/** Two gear sets of ONE original material (two geometries), 3 and 2 instances, adopted. */
async function adopted(): Promise<{ scene: THREE.Group; sets: THREE.InstancedMesh[]; twin: THREE.Material; d: Awaited<ReturnType<typeof unitDeps>> }> {
  const d = await unitDeps();
  const base = laviMaterial();
  base.userData = {};
  const scene = new THREE.Group();
  const instances = new VehicleInstances(scene);
  const state = makeRunningGearState(8);
  const ga = taggedGeometry(1, 0.5);
  const gb = taggedGeometry(2, 0.25);
  const entities = [hull(ga, base, 0), hull(ga, base, 4), hull(ga, base, 8), hull(gb, base, 12), hull(gb, base, 16)];
  entities.forEach((e) => collectVehicleParts(e));
  instances.begin();
  entities.forEach((e, i) => syncVehicleParts(e, instances, { state, entityId: i, spec: SPEC, hidden: false }));
  instances.end();
  const sets = scene.children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh[];
  adoptUnits(d, scene);
  const twin = sets[0].material as THREE.Material;
  return { scene, sets, twin, d };
}

describe('the instanced running gear on the node twin', () => {
  it('two sets of one original material share ONE twin on the instanced segment, and each set reads ITS row base per object', async () => {
    const { sets, twin } = await adopted();
    expect(sets).toHaveLength(2);
    expect(sets[1].material).toBe(twin);
    expect(bindingsOf(twin).applied).toEqual([RG_INSTANCED_PROGRAM_KEY]);
    expect(RUNNING_GEAR_INSTANCED_SEGMENT).toBe(RG_INSTANCED_PROGRAM_KEY);
    const base = uniformOf(twin, 'uRgRowBase');
    // The sets' own legacy clones carry the row base (set 0 holds 3 instances, set 1 holds 2: bases 0 and 3).
    const legacy = sets.map((s) => runningGearInstancedUniformsOf(s.userData.rlLegacy as THREE.Material));
    expect(legacy.map((u) => u?.uRgRowBase.value)).toEqual([0, 3]);
    runUpdate(base, sets[0]);
    expect(base.value).toBe(0);
    runUpdate(base, sets[1]);
    expect(base.value).toBe(3);
    expect((base as unknown as { updateType: string }).updateType).toBe('object');
  });

  it('the GLSL reads the state texture by instance: the row from the row base and the instance index, the wheel, the tread and the matrix texels', async () => {
    const { sets, twin, d } = await adopted();
    // An instanced mesh reads three's uniform-buffer limit to choose how it fetches its matrix; the GL-less builder has no capabilities.
    (builderRenderer(d) as unknown as { backend: { capabilities: unknown } }).backend.capabilities = { getUniformBufferLimit: () => 65536 };
    const built = compile(d, sets[0], twin);
    const v = mainOf(built.vertex);
    // One fetch for the wheel rotation, one for the tread, three for the instance matrix's columns.
    expect((v.match(/texelFetch\(/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(built.vertex).toContain('gl_InstanceID');
    // The row IS the set's base plus the instance index, and the texels fetched at that row are the tread (16) and the matrix's three columns
    // (17, 18, 19), each by its literal: a fetch of the wrong column, or a row without the instance, reads another vehicle's state.
    expect(v).toMatch(/rlRgRow = \( int\( uRgRowBase \) \+ int\( uint\( gl_InstanceID \) \) \)/);
    expect([...v.matchAll(/ivec2\( int\( (\d+)\.0 \), rlRgRow \)/g)].map((m) => Number(m[1])).sort()).toEqual([16, 17, 18, 19]);
    for (const name of ['uRgAxle', 'uRgRowBase']) expect(built.usedVertex.has(uniformOf(twin, name)), `${name} not in the vertex program`).toBe(true);
    expect(built.usedFragment.has(uniformOf(twin, 'uRgPitchInv'))).toBe(true);
    // The tread arrives in the fragment stage as a varying carrying the row's texel; no per-vehicle track uniform exists on this twin.
    expect(built.fragment).toContain('vRgTrackState');
    expect(bindingsOf(twin).uniforms.has('uRgTrack')).toBe(false);
    expect(bindingsOf(twin).uniforms.has('uRgRot')).toBe(false);
  });

  it('the WGSL does the same with textureLoad and the instance index', async () => {
    const { sets, twin, d } = await adopted();
    const w = compileWgsl(d, sets[0], twin);
    expect((w.vertex.match(/textureLoad\(/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(w.vertex).toContain('instanceIndex');
    expect(w.vertex).toMatch(/rlRgRow = \( i32\( object\.uRgRowBase \) \+ i32\( instanceIndex \) \)/);
    expect([...w.vertex.matchAll(/vec2<i32>\( i32\( (\d+)\.0 \), rlRgRow \)/g)].map((m) => Number(m[1])).sort()).toEqual([16, 17, 18, 19]);
    expect(w.fragment).toContain('vRgTrackState');
  });

  it('the texel indices the twin reads are the ones the table writes', async () => {
    const { twin } = await adopted();
    expect(twin.name).toContain('running-gear-i1');
    expect(RG_TRACK_TEXEL).toBe(16);
    expect(RG_MATRIX_TEXEL).toBe(17);
  });
});
