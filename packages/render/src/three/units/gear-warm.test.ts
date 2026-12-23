/**
 * GH-3100: a vehicle type's running-gear programs are compiled when its first hull is cloned, not on the frame a hull first moves.
 *
 * A real three renderer over the fake GL context (`fake-gl.ts`), so the programs counted are the ones three's own program cache
 * makes: a parked frame, then a moving one, drawn into an off-screen target as the game's scene pass is. The count is three's
 * (`renderer.info.programs`), read with the two helpers the death warm-up is measured with.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FakeWebGL2RenderingContext, fakeCanvas, makeFakeGl } from '../fake-gl';
import { warmVehicleGear } from './gear-warm';
import type { VehicleMeshEntity } from './mesh-vehicle';
import { ProgramWarmer, programsSince, topProgramId } from './program-warm';
import { makeRunningGearState, parseRunningGear, type RunningGearSpec } from './running-gear';
import { RG_TRACK_GEOMETRY_ATTR, RG_WHEEL_GEOMETRY_ATTR, runningGearInstancedUniformsOf } from './running-gear-material';
import { collectVehicleParts, gearPartsOf, syncVehicleParts, VehicleInstances } from './vehicle-instances';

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

/** A geometry the running-gear pass has tagged: the wheel and track attributes are what make a part a gear part. */
function tagged(w: number, h: number, d: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const n = g.getAttribute('position').count;
  g.setAttribute(RG_WHEEL_GEOMETRY_ATTR, new THREE.BufferAttribute(new Float32Array(n), 1));
  g.setAttribute(RG_TRACK_GEOMETRY_ATTR, new THREE.BufferAttribute(new Float32Array(n).fill(-1), 1));
  return g;
}

interface World {
  readonly r: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly instances: VehicleInstances;
  /** A hull of the one template: a painted gear part, a rubber gear part with a texture (another program), and a turret. */
  hull(x: number, paint?: THREE.Material): VehicleMeshEntity;
  /** One frame: every hull given is drawn, the ones in `moving` through their gear sets. Returns the draw calls. */
  frame(hulls: readonly VehicleMeshEntity[], moving?: readonly VehicleMeshEntity[]): number;
  gearSets(): THREE.InstancedMesh[];
}

function world(shadows: boolean): World {
  (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
  const { gl } = makeFakeGl();
  const r = new THREE.WebGLRenderer({ canvas: fakeCanvas(640, 480), context: gl });
  r.shadowMap.enabled = shadows;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(-4, 8, 4);
  sun.castShadow = shadows;
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x404040, 1));
  const camera = new THREE.PerspectiveCamera(40, 4 / 3, 0.1, 200);
  camera.position.set(0, 14, 22);
  camera.lookAt(0, 0, 0);
  const target = new THREE.WebGLRenderTarget(64, 64);
  const instances = new VehicleInstances(scene);
  const state = makeRunningGearState(8);
  const body = tagged(3, 1, 1);
  const tread = tagged(3, 0.4, 1.2);
  const turret = new THREE.BoxGeometry(1, 1, 1);
  const paintOf = new THREE.MeshStandardMaterial({ color: 0x808080 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x202020, map: new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1) });
  const steel = new THREE.MeshStandardMaterial({ color: 0x606060 });
  const ids = new Map<VehicleMeshEntity, number>();
  return {
    r, scene, camera, instances,
    hull(x, paint = paintOf) {
      const root = new THREE.Group();
      root.position.set(x, 0, 0);
      const parts = [new THREE.Mesh(body, paint), new THREE.Mesh(tread, rubber), new THREE.Mesh(turret, steel)];
      parts[0].name = 'hull_hull';
      parts[1].name = 'hull_rubber';
      parts[2].name = 'turret';
      for (const p of parts) {
        p.castShadow = true;
        p.receiveShadow = true;
      }
      root.add(...parts);
      scene.add(root);
      const entity = { root, liveTop: parts } as unknown as VehicleMeshEntity;
      collectVehicleParts(entity);
      ids.set(entity, ids.size);
      return entity;
    },
    frame(hulls, moving = []) {
      instances.begin();
      for (const h of hulls) syncVehicleParts(h, instances, moving.includes(h) ? { state, entityId: ids.get(h) as number, spec: SPEC, hidden: false } : undefined);
      instances.end();
      r.info.reset();
      r.setRenderTarget(target);
      r.render(scene, camera);
      r.setRenderTarget(null);
      return r.info.render.calls;
    },
    gearSets: () => scene.children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh && c.name.endsWith(':gear')) as THREE.InstancedMesh[],
  };
}

for (const shadows of [false, true]) {
  describe(`a hull's first move, shadows ${shadows ? 'on' : 'off'} (GH-3100)`, () => {
    it('the premise: left alone, the frame a hull first moves compiles programs', () => {
      const w = world(shadows);
      const a = w.hull(0);
      w.frame([a]);
      const top = topProgramId(w.r);
      w.frame([a], [a]);
      expect(programsSince(w.r, top)).toBeGreaterThanOrEqual(2); // the painted part's and the textured part's, at least
    });

    it('warmed at the first clone, the frame a hull first moves compiles none', () => {
      const w = world(shadows);
      const a = w.hull(0);
      w.frame([a]);
      expect(warmVehicleGear(new ProgramWarmer(w.r), 'fixture', a, w.instances, SPEC, w.camera, w.scene)).toBeGreaterThanOrEqual(2);
      const top = topProgramId(w.r);
      w.frame([a], [a]);
      expect(programsSince(w.r, top)).toBe(0);
    });

    it('and it draws through the very sets the warm made: one per gear part, none added by the move', () => {
      const w = world(shadows);
      const a = w.hull(0);
      w.frame([a]);
      warmVehicleGear(new ProgramWarmer(w.r), 'fixture', a, w.instances, SPEC, w.camera, w.scene);
      const made = w.gearSets();
      expect(made.map((m) => m.name).sort()).toEqual(['vehicle-part:hull_hull:gear', 'vehicle-part:hull_rubber:gear']);
      expect(gearPartsOf(a)).toHaveLength(2);
      // Each is a real gear set: its own clone of the part's material, the one that reads the wheels from the state table.
      for (const m of made) expect(runningGearInstancedUniformsOf(m.material as THREE.Material)).toBeDefined();
      w.frame([a], [a]);
      expect(w.gearSets()).toEqual(made);
      expect(made.map((m) => m.count)).toEqual([1, 1]);
    });

    it('a parked frame is the frame it was: the same draw calls, the new sets empty and hidden', () => {
      const w = world(shadows);
      const a = w.hull(0);
      const b = w.hull(6);
      const before = w.frame([a, b]);
      expect(before).toBeGreaterThan(0);
      warmVehicleGear(new ProgramWarmer(w.r), 'fixture', a, w.instances, SPEC, w.camera, w.scene);
      expect(w.frame([a, b])).toBe(before);
      expect(w.gearSets().map((m) => [m.visible, m.count])).toEqual([[false, 0], [false, 0]]);
    });

    it('another hull of the type on another side\'s paint: its own set at its clone, the same program, no compile at its move', () => {
      const w = world(shadows);
      const a = w.hull(0);
      const foe = w.hull(6, new THREE.MeshStandardMaterial({ color: 0x804040 }));
      w.frame([a, foe]);
      const warmer = new ProgramWarmer(w.r);
      warmVehicleGear(warmer, 'fixture', a, w.instances, SPEC, w.camera, w.scene);
      // The renderer calls it for every hull: the foe's painted part gets its own set now, and nothing is compiled for it.
      expect(warmVehicleGear(warmer, 'fixture', foe, w.instances, SPEC, w.camera, w.scene)).toBe(0);
      const sets = w.gearSets();
      expect(sets).toHaveLength(3); // the two of the first hull, and the foe's painted part on its own material
      const top = topProgramId(w.r);
      w.frame([a, foe], [foe]);
      expect(programsSince(w.r, top)).toBe(0);
      expect(w.gearSets()).toEqual(sets);
    });
  });
}

describe('warmVehicleGear, the rest of its contract (GH-3100)', () => {
  it('once per template key: a second hull of the type on the same materials compiles nothing and makes no set', () => {
    const w = world(true);
    const a = w.hull(0);
    const b = w.hull(6);
    w.frame([a, b]);
    const warmer = new ProgramWarmer(w.r);
    expect(warmVehicleGear(warmer, 'fixture', a, w.instances, SPEC, w.camera, w.scene)).toBeGreaterThan(0);
    const sets = w.gearSets().length;
    expect(warmVehicleGear(warmer, 'fixture', b, w.instances, SPEC, w.camera, w.scene)).toBe(0);
    expect(w.gearSets()).toHaveLength(sets);
  });

  it('with the instanced draw switched off it makes no set and compiles nothing', () => {
    const w = world(true);
    const a = w.hull(0);
    w.instances.setEnabled(false);
    w.frame([a]);
    expect(warmVehicleGear(new ProgramWarmer(w.r), 'fixture', a, w.instances, SPEC, w.camera, w.scene)).toBe(0);
    expect(w.gearSets()).toHaveLength(0);
  });

  it('a hull with no gear part makes no set and compiles nothing', () => {
    const w = world(true);
    const root = new THREE.Group();
    const turret = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    root.add(turret);
    w.scene.add(root);
    const plain = { root, liveTop: [turret] } as unknown as VehicleMeshEntity;
    collectVehicleParts(plain);
    w.frame([plain]);
    expect(warmVehicleGear(new ProgramWarmer(w.r), 'plain', plain, w.instances, SPEC, w.camera, w.scene)).toBe(0);
    expect(w.gearSets()).toHaveLength(0);
  });
});
