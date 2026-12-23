/**
 * GH-3100 on the shipped vehicles: for every vehicle file that carries running gear, on its own side's paint and on a
 * hostile's, the frame its hull first moves compiles no program once `warmVehicleGear` has run at its first clone. Real
 * files, the real team variants (the mark is part of a program's key), a real three renderer over the fake GL context.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FakeWebGL2RenderingContext, fakeCanvas, makeFakeGl } from '../fake-gl';
import { warmVehicleGear } from './gear-warm';
import { parseGlbHeadless } from './headless-gltf';
import { buildVehicleMeshTemplate, instantiateVehicleMesh, type VehicleMeshEntity, type VehicleMeshTemplate } from './mesh-vehicle';
import { ProgramWarmer, programsSince, topProgramId } from './program-warm';
import { makeRunningGearState } from './running-gear';
import { TeamMaskSlots, VehicleTeamMaterials } from './team-mask';
import { TEXTURED_VEHICLE_TYPES } from './textured-vehicle';
import { collectVehicleParts, gearPartsOf, syncVehicleParts, VehicleInstances } from './vehicle-instances';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const DIR = `${REPO}art/meshes/vehicles`;
const IDS = readdirSync(DIR).filter((n) => n.endsWith('.glb')).map((n) => n.slice(0, -4)).sort();

async function vehicle(id: string): Promise<VehicleMeshTemplate> {
  return buildVehicleMeshTemplate(await parseGlbHeadless(readFileSync(`${DIR}/${id}.glb`)), id, TEXTURED_VEHICLE_TYPES.has(id));
}

function stage() {
  (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
  const { gl } = makeFakeGl();
  const r = new THREE.WebGLRenderer({ canvas: fakeCanvas(640, 480), context: gl });
  r.shadowMap.enabled = true;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(-4, 8, 4);
  sun.castShadow = true;
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x404040, 1));
  const camera = new THREE.PerspectiveCamera(40, 4 / 3, 0.1, 500);
  camera.position.set(0, 40, 60);
  camera.lookAt(0, 0, 0);
  const target = new THREE.WebGLRenderTarget(64, 64);
  const instances = new VehicleInstances(scene);
  const state = makeRunningGearState(8);
  const draw = (t: VehicleMeshTemplate, hulls: readonly VehicleMeshEntity[], moving: readonly VehicleMeshEntity[]): void => {
    instances.begin();
    hulls.forEach((h, id) => {
      const spec = t.runningGear;
      syncVehicleParts(h, instances, spec && moving.includes(h) ? { state, entityId: id, spec, hidden: false } : undefined);
    });
    instances.end();
    r.setRenderTarget(target);
    r.render(scene, camera);
    r.setRenderTarget(null);
  };
  return { r, scene, camera, instances, draw };
}

describe('the shipped vehicles: a first move compiles nothing after the warm (GH-3100)', () => {
  it('the roster has vehicles with running gear at all (the loop below is not empty)', async () => {
    let withGear = 0;
    for (const id of IDS) if ((await vehicle(id)).runningGear) withGear++;
    expect(withGear).toBeGreaterThanOrEqual(17); // 17 of the 26 files on 23 Dec 2026
  });

  for (const id of IDS) {
    it(`${id}: own and hostile hulls move without a compile`, async () => {
      const t = await vehicle(id);
      const spec = t.runningGear;
      if (!spec) return; // no running gear on this file: the first test counts the ones that have it
      const s = stage();
      const team = new VehicleTeamMaterials(new TeamMaskSlots(['#3366cc', '#cc3333', '#cccccc', '#33cc66']));
      const hulls = [0, 1].map((slot) => {
        const e = instantiateVehicleMesh(t, id, id);
        collectVehicleParts(e);
        team.applyTo(e, slot);
        e.root.position.set(slot * 12, 0, 0);
        s.scene.add(e.root);
        return e;
      });
      expect(gearPartsOf(hulls[0]).length).toBeGreaterThan(0);
      s.draw(t, hulls, []);

      const warmed = warmVehicleGear(new ProgramWarmer(s.r), id, hulls[0], s.instances, spec, s.camera, s.scene);
      expect(warmed).toBeGreaterThan(0);
      const top = topProgramId(s.r);
      s.draw(t, hulls, [hulls[0]]);
      s.draw(t, hulls, hulls);
      expect(programsSince(s.r, top)).toBe(0);
    });
  }

  it('the premise on a shipped file: with no warm, the first move compiles', async () => {
    const id = IDS.find((n) => n === 'mbt_lavi') ?? IDS[0];
    const t = await vehicle(id);
    expect(t.runningGear).toBeTruthy();
    const s = stage();
    const e = instantiateVehicleMesh(t, id, id);
    collectVehicleParts(e);
    s.scene.add(e.root);
    s.draw(t, [e], []);
    const top = topProgramId(s.r);
    s.draw(t, [e], [e]);
    expect(programsSince(s.r, top)).toBeGreaterThan(0);
  });
});
