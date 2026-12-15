/**
 * GH-2099 follow-up: a MOVING hull's running gear through an instanced set. Proved without a GL context: a hull that has moved
 * pushes its gear parts into a GEAR set (its own material clone, one per set) whose rows of the shared state table carry each
 * instance's wheel rotations and tread, in instance order, with literal oracles; a parked hull stays in the plain set; the instanced
 * program reads the table by instance index and no per-vehicle uniform; the rest pose and the off switch.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { VehicleMeshEntity } from './mesh-vehicle';
import { RG_MATRIX_TEXEL, RG_MAX_WHEELS, RG_STATE_FLOATS, RG_STATE_TEXELS, makeRunningGearState, parseRunningGear, writeGearRow, type RunningGearSpec } from './running-gear';
import { RG_INSTANCED_PROGRAM_KEY, RG_TRACK_GEOMETRY_ATTR, RG_WHEEL_GEOMETRY_ATTR, runningGearInstancedMaterial, runningGearInstancedUniformsOf } from './running-gear-material';
import { collectVehicleParts, syncVehicleParts, VehicleInstances, type GearDraw } from './vehicle-instances';

const SPEC = parseRunningGear(
  {
    rl_running_gear: {
      version: 1,
      wheels: [
        { side: 'r', index: 0, centre: [0, 0.4, 1], radius: 0.4, cutRadius: 0.41, steer: false, maxSteerRad: 0 },
        { side: 'l', index: 0, centre: [0, 0.4, -1], radius: 0.4, cutRadius: 0.41, steer: true, maxSteerRad: 0.3 },
      ],
      tracks: [{ side: 'r', loopLength: 6, pitch: 0.2, gauge: 1 }],
    },
  },
  'fixture'
) as RunningGearSpec;

const gearGeometry = new THREE.BoxGeometry(3, 1, 1);
const verts = gearGeometry.getAttribute('position').count;
gearGeometry.setAttribute(RG_WHEEL_GEOMETRY_ATTR, new THREE.BufferAttribute(new Float32Array(verts), 1));
gearGeometry.setAttribute(RG_TRACK_GEOMETRY_ATTR, new THREE.BufferAttribute(new Float32Array(verts).fill(-1), 1));
const turretGeometry = new THREE.BoxGeometry(1, 1, 1);
const hullMaterial = new THREE.MeshStandardMaterial({ color: 0x808080 });
const scarMaterial = new THREE.MeshStandardMaterial({ color: 0x404040 });
const turretMaterial = new THREE.MeshStandardMaterial({ color: 0x606060 });

function hull(at: [number, number, number], material: THREE.Material = hullMaterial): VehicleMeshEntity {
  const root = new THREE.Group();
  root.position.set(...at);
  const body = new THREE.Mesh(gearGeometry, material);
  body.name = 'hull';
  const turret = new THREE.Mesh(turretGeometry, turretMaterial);
  turret.name = 'turret';
  root.add(body, turret);
  return { root, liveTop: [body, turret] } as unknown as VehicleMeshEntity;
}

function gearSets(scene: THREE.Group): THREE.InstancedMesh[] {
  return scene.children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh && c.name.endsWith(':gear')) as THREE.InstancedMesh[];
}

/** The state table's data, as the renderer uploads it. */
function table(instances: VehicleInstances): Float32Array {
  return instances.gearStateTexture.image.data as Float32Array;
}

function draw(state: ReturnType<typeof makeRunningGearState>, id: number, hidden = false): GearDraw {
  return { state, entityId: id, spec: SPEC, hidden };
}

describe('instanced running gear: the state table', () => {
  it('a moved hull draws its gear part in a gear set and its other parts in a plain set; a parked hull stays plain', () => {
    const scene = new THREE.Group();
    const instances = new VehicleInstances(scene);
    const state = makeRunningGearState(4);
    const moving = hull([0, 0, 0]);
    const parked = hull([9, 0, 0]);
    collectVehicleParts(moving);
    collectVehicleParts(parked);
    instances.begin();
    syncVehicleParts(moving, instances, draw(state, 0));
    syncVehicleParts(parked, instances);
    instances.end();
    const sets = gearSets(scene);
    expect(sets).toHaveLength(1);
    expect(sets[0].count).toBe(1);
    expect(instances.gearInstances).toBe(1);
    // The parked hull's body is the plain set of the same geometry: two sets of `gearGeometry`, one instance each.
    const plain = scene.children.filter((c) => (c as THREE.InstancedMesh).geometry === gearGeometry && !c.name.endsWith(':gear')) as THREE.InstancedMesh[];
    expect(plain).toHaveLength(1);
    expect(plain[0].count).toBe(1);
    // The gear set's material is its own clone, on the instanced program, and the plain set draws the shared one.
    const m = sets[0].material as THREE.Material;
    expect(m).not.toBe(hullMaterial);
    expect(m.customProgramCacheKey().endsWith(`|${RG_INSTANCED_PROGRAM_KEY}`)).toBe(true);
    expect(plain[0].material).toBe(hullMaterial);
    expect(runningGearInstancedUniformsOf(m)).toBeDefined();
  });

  it("each instance's row carries ITS wheel angles and tread (literals), in instance order, rows contiguous across sets", () => {
    const scene = new THREE.Group();
    const instances = new VehicleInstances(scene);
    const state = makeRunningGearState(4);
    // Entity 1 and 3 move, with different spin, steer and tread.
    state.angle[1 * RG_MAX_WHEELS + 0] = Math.PI / 2;
    state.angle[1 * RG_MAX_WHEELS + 1] = Math.PI;
    state.steer[1] = 0.2;
    state.phase[1 * 2] = 0.25;
    state.phase[1 * 2 + 1] = 0.75;
    state.amp[1] = 1;
    state.angle[3 * RG_MAX_WHEELS + 0] = -Math.PI / 2;
    state.phase[3 * 2] = 0.5;
    state.amp[3] = 0.5;
    const a = hull([0, 0, 0]);
    const b = hull([5, 0, 0], scarMaterial); // a scarred hull: a different current material, so another gear set
    collectVehicleParts(a);
    collectVehicleParts(b);
    instances.begin();
    syncVehicleParts(a, instances, draw(state, 1));
    syncVehicleParts(b, instances, draw(state, 3));
    instances.end();
    expect(gearSets(scene)).toHaveLength(2);
    const t = table(instances);
    const row = (r: number, k: number): number[] => Array.from(t.subarray(r * RG_STATE_FLOATS + k * 4, r * RG_STATE_FLOATS + k * 4 + 4));
    const near = (got: number[], want: number[]): void => got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 5));
    // Row 0: entity 1. Wheel 0 a quarter turn, wheel 1 a half turn and steered (alpha = -0.2: cos 0.2, sin -0.2).
    near(row(0, 0), [0, 1, 1, 0]);
    near(row(0, 1), [-1, 0, Math.cos(0.2), -Math.sin(0.2)]);
    // Slots past the spec's two wheels are the rest rotation.
    near(row(0, 2), [1, 0, 1, 0]);
    near(row(0, RG_MAX_WHEELS - 1), [1, 0, 1, 0]);
    // The tread texel: (phase right, phase left, strength).
    near(row(0, RG_MAX_WHEELS), [0.25, 0.75, 1, 0]);
    // Row 1: entity 3, the second set's instance 0.
    near(row(1, 0), [0, -1, 1, 0]);
    near(row(1, RG_MAX_WHEELS), [0.5, 0, 0.5, 0]);
    // The matrix texels: the first three columns of the instance's WORLD matrix (entity 1's hull sits at x = 0, entity 3's at x = 5; no rotation).
    near(row(0, RG_MATRIX_TEXEL), [1, 0, 0, 0]);
    near(row(0, RG_MATRIX_TEXEL + 2), [0, 0, 1, 0]);
    near(row(1, RG_MATRIX_TEXEL + 1), [0, 1, 0, 0]);
    // Each set reads from its own base.
    const bases = gearSets(scene).map((s) => runningGearInstancedUniformsOf(s.material as THREE.Material)?.uRgRowBase.value);
    expect(bases.sort()).toEqual([0, 1]);
    // 16 wheel slots, the tread, and the 3x3 of the instance matrix.
    expect(RG_STATE_TEXELS).toBe(20);
    expect(instances.gearStateTexture.image.width).toBe(RG_STATE_TEXELS);
  });

  it('the running-gear debug layer writes the rest pose and no tread into the row, while the state keeps its value', () => {
    const scene = new THREE.Group();
    const instances = new VehicleInstances(scene);
    const state = makeRunningGearState(2);
    state.angle[0] = 1;
    state.amp[0] = 1;
    state.phase[0] = 0.3;
    const a = hull([0, 0, 0]);
    collectVehicleParts(a);
    instances.begin();
    syncVehicleParts(a, instances, draw(state, 0, true));
    instances.end();
    const t = table(instances);
    expect(Array.from(t.subarray(0, 4))).toEqual([1, 0, 1, 0]);
    expect(t[RG_MAX_WHEELS * 4 + 2]).toBe(0);
    expect(state.angle[0]).toBe(1);
  });

  it('grows its table past the first capacity and every row is still its own instance', () => {
    const scene = new THREE.Group();
    const instances = new VehicleInstances(scene);
    const n = 40;
    const state = makeRunningGearState(n);
    const entities = Array.from({ length: n }, (_, i) => hull([i * 4, 0, 0]));
    entities.forEach((e, i) => {
      collectVehicleParts(e);
      state.angle[i * RG_MAX_WHEELS] = (i / n) * Math.PI;
    });
    instances.begin();
    entities.forEach((e, i) => syncVehicleParts(e, instances, draw(state, i)));
    instances.end();
    expect(instances.gearInstances).toBe(n);
    expect(instances.gearStateHeight).toBeGreaterThanOrEqual(n);
    const t = table(instances);
    for (let i = 0; i < n; i++) expect(t[i * RG_STATE_FLOATS]).toBeCloseTo(Math.cos((i / n) * Math.PI), 5);
  });

  it("a rotated and scaled hull's matrix texels are its world matrix's 3x3 columns, so the node twin can carry a displacement through them", () => {
    const scene = new THREE.Group();
    const instances = new VehicleInstances(scene);
    const state = makeRunningGearState(1);
    const a = hull([7, 1, 2]);
    a.root.rotation.y = Math.PI / 2;
    a.root.scale.setScalar(2);
    collectVehicleParts(a);
    instances.begin();
    syncVehicleParts(a, instances, draw(state, 0));
    instances.end();
    const t = table(instances);
    const at = (k: number): number[] => Array.from(t.subarray(RG_MATRIX_TEXEL * 4 + k * 4, RG_MATRIX_TEXEL * 4 + k * 4 + 4));
    // Yaw 90 degrees about +Y carries +X to -Z and +Z to +X; scale 2.
    const close = (got: number[], want: number[]): void => got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 5));
    close(at(0), [0, 0, -2, 0]);
    close(at(1), [0, 2, 0, 0]);
    close(at(2), [2, 0, 0, 0]);
  });

  it('switched off, a moved hull is handed back to its clone and nothing is in the table', () => {
    const scene = new THREE.Group();
    const instances = new VehicleInstances(scene);
    instances.setEnabled(false);
    const state = makeRunningGearState(1);
    const a = hull([0, 0, 0]);
    collectVehicleParts(a);
    instances.begin();
    syncVehicleParts(a, instances, draw(state, 0));
    instances.end();
    expect(instances.gearInstances).toBe(0);
    expect(instances.drawnInstances).toBe(0);
    expect(a.root.children.every((c) => c.visible)).toBe(true);
  });
});

describe('instanced running gear: the program', () => {
  function compiled(): { vertex: string; fragment: string } {
    const { material } = runningGearInstancedMaterial(hullMaterial, SPEC, { value: null });
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>\n',
      fragmentShader: '#include <common>\n#include <map_fragment>\n',
    };
    (material.onBeforeCompile as (s: unknown, r: unknown) => void)(shader, null);
    return { vertex: shader.vertexShader, fragment: shader.fragmentShader };
  }

  it('reads the wheel rotations and the tread from the state table by instance index, and has no per-vehicle uniform', () => {
    const { vertex, fragment } = compiled();
    expect(vertex).toContain('uniform highp sampler2D uRgState;');
    expect(vertex).toContain('uRgRowBase + gl_InstanceID');
    expect(vertex).toContain('texelFetch(uRgState, ivec2(rgK, rgRow), 0)');
    expect(vertex).toContain(`texelFetch(uRgState, ivec2(${RG_MAX_WHEELS}, rgRow), 0).xyz`);
    expect(vertex).not.toContain('uRgRot');
    expect(vertex).not.toContain('uRgTrack');
    expect(fragment).toContain('vRgTrackState');
    expect(fragment).not.toContain('uRgTrack');
  });

  it('its uniforms hold the type: the axle centres and 1 / pitch, and the table object is the one it was given', () => {
    const state = { value: null };
    const { material, uniforms } = runningGearInstancedMaterial(hullMaterial, SPEC, state);
    expect(uniforms.uRgState).toBe(state);
    expect(uniforms.uRgAxle.value[0].toArray()).toEqual([0, 0.4, 1, 0]);
    expect(uniforms.uRgAxle.value[1].toArray()).toEqual([0, 0.4, -1, 0]);
    expect(uniforms.uRgPitchInv.value.toArray()).toEqual([5, 0]);
    expect(material.userData.rlRunningGearInstanced).toBe(true);
  });

  it('writeGearRow is the clone path\'s wheelRotation and tread, texel for texel', () => {
    const state = makeRunningGearState(1);
    state.angle[0] = 0.7;
    state.angle[1] = -1.2;
    state.steer[0] = 0.1;
    state.phase[0] = 0.4;
    state.phase[1] = 0.6;
    state.amp[0] = 0.8;
    const out = new Float32Array(RG_STATE_FLOATS);
    writeGearRow(state, 0, SPEC, false, out, 0);
    expect(out[0]).toBeCloseTo(Math.cos(0.7), 6);
    expect(out[1]).toBeCloseTo(Math.sin(0.7), 6);
    // Wheel 1 steers: alpha = -steer.
    expect(out[4 + 2]).toBeCloseTo(Math.cos(-0.1), 6);
    expect(out[4 + 3]).toBeCloseTo(Math.sin(-0.1), 6);
    expect(out[RG_MAX_WHEELS * 4 + 2]).toBeCloseTo(0.8, 6);
  });
});
