// GH-2177 part 2: a rigid vehicle's geometry, held once on the GPU. Every vehicle file the renderer loads goes through the same
// steps: the template is armed (`holdVehicleTemplateOnGpu`), three uploads it by drawing (the live hull, and the wreck once
// it is shown), the arrays go, and a LATER spawn must still get its silhouette, its cull, its box and its knocked-out gun.
// Real files, real three renderer over a fake GL context (`fake-gl.ts`), the same method as `mesh-geometry-hold.test.ts`.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { isReleased } from '../array-release';
import { FakeWebGL2RenderingContext, fakeCanvas, makeFakeGl } from '../fake-gl';
import { GUN_OUT_MESH_NAME, GunOutVariants, applyGunOut, vehicleGunOutDrawn } from './gun-out';
import { parseGlbHeadless } from './headless-gltf';
import { holdVehicleTemplateOnGpu, isHeldGeometry, rebuildHeldOnContextRestore } from './mesh-geometry-hold';
import { VEHICLE_DEATH_ROOT_NAME, buildVehicleMeshTemplate, instantiateVehicleMesh, type VehicleMeshEntity, type VehicleMeshTemplate } from './mesh-vehicle';
import { attachMeshSilhouette, createMeshSilhouetteMaterial } from './silhouette';
import { TEXTURED_VEHICLE_TYPES } from './textured-vehicle';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const DIR = `${REPO}art/meshes/vehicles`;
/** A swarm's batch merges new geometry out of its template, and the renderer does not hold the template (`loadVehicleMesh`). */
const NOT_HELD = new Set(['drone_swarm']);

const shipped = (): string[] => readdirSync(DIR).filter((n) => n.endsWith('.glb')).map((n) => n.slice(0, -4)).filter((id) => !NOT_HELD.has(id)).sort();

async function vehicle(id: string): Promise<VehicleMeshTemplate> {
  return buildVehicleMeshTemplate(await parseGlbHeadless(readFileSync(`${DIR}/${id}.glb`)), id, TEXTURED_VEHICLE_TYPES.has(id));
}

function renderer(): THREE.WebGLRenderer {
  (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
  const { gl } = makeFakeGl();
  return new THREE.WebGLRenderer({ canvas: fakeCanvas(640, 480), context: gl });
}

/** Draws `root` once from a camera that sees all of it, which is the first upload of every attribute of every mesh it shows. */
function drawOnce(r: THREE.WebGLRenderer, root: THREE.Object3D): void {
  const scene = new THREE.Scene();
  scene.add(root);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const c = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3()).length();
  const cam = new THREE.PerspectiveCamera(40, 4 / 3, 0.01, size * 20);
  cam.position.set(c.x, c.y + size, c.z + size * 1.5);
  cam.lookAt(c);
  r.render(scene, cam);
  scene.remove(root);
}

/** What holds the arrays of `g`: each plain attribute, each interleaved buffer once, the index. */
const backingsOf = (g: THREE.BufferGeometry): (THREE.BufferAttribute | THREE.InterleavedBuffer)[] => {
  const out = new Set<THREE.BufferAttribute | THREE.InterleavedBuffer>();
  for (const a of Object.values(g.attributes)) {
    out.add((a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (a as THREE.InterleavedBufferAttribute).data : (a as THREE.BufferAttribute));
  }
  if (g.index) out.add(g.index);
  return [...out];
};

const meshesOf = (root: THREE.Object3D): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
};

/** The meshes three draws: every ancestor visible. */
const drawnMeshes = (root: THREE.Object3D): THREE.Mesh[] => meshesOf(root).filter((m) => {
  for (let o: THREE.Object3D | null = m; o !== null; o = o.parent) if (!o.visible) return false;
  return true;
});

/** The geometry of every live `turret_metal`: what gun-out is cut from. */
const barrelSources = (t: VehicleMeshTemplate): Set<THREE.BufferGeometry> => {
  const out = new Set<THREE.BufferGeometry>();
  for (const m of meshesOf(t.root)) if (m.name === GUN_OUT_MESH_NAME && m.userData.rl_wreck !== true) out.add(m.geometry);
  return out;
};

/** `ThreeRenderer`'s attach on a new vehicle clone: the death root is lifted out for the pass and put back last. */
function attachLikeTheRenderer(entity: VehicleMeshEntity): THREE.Mesh[] {
  const deathRoot = entity.deathRoot;
  if (deathRoot) entity.root.remove(deathRoot);
  const made = attachMeshSilhouette(entity.root, createMeshSilhouetteMaterial('#2F6FD9'));
  if (deathRoot) entity.root.add(deathRoot);
  return made;
}

describe('a spawn after the first upload, on every shipped vehicle file', () => {
  it('finds the vehicle files at all: a bad glob would make every case below vacuous', () => {
    const ids = shipped();
    expect(ids.length).toBeGreaterThanOrEqual(20);
    expect(ids).toContain('mbt_lavi');
    expect(ids).toContain('technical');
  });

  it('some shipped hull carries a `turret_metal` and some a wreck twin with its own geometry: the cases below are not about nothing', async () => {
    let barrels = 0;
    for (const id of shipped()) barrels += barrelSources(await vehicle(id)).size;
    expect(barrels).toBeGreaterThanOrEqual(6);
  }, 120_000);

  it.each(shipped().map((id) => [id] as const))('%s: after the template is drawn alive and dead and its arrays are gone, a new clone gets its silhouette, its cull, its box and its gun-out, and draws', async (id) => {
    // Red if a reader of the vertex arrays is not covered by the hold: a shell built late, a box taken late, the barrel's
    // source released (gun-out clones it), a sibling's box recomputed (`mantletXOf`).
    const t = await vehicle(id);
    const armed = holdVehicleTemplateOnGpu(t);
    expect(armed.length).toBeGreaterThan(0);
    const kept = barrelSources(t);
    const r = renderer();

    // The live hull, then the wreck: the death root is invisible until death (`mesh-vehicle-death.ts`), so it uploads only then.
    drawOnce(r, instantiateVehicleMesh(t, id).root);
    const dead = instantiateVehicleMesh(t, id);
    dead.root.traverse((o) => {
      if (o.name === VEHICLE_DEATH_ROOT_NAME) o.visible = true;
    });
    drawOnce(r, dead.root);

    // An interleaved file can put a neighbour's attributes in the barrel's buffer: that buffer stays, whoever draws it.
    const spared = new Set<unknown>();
    for (const g of kept) for (const b of backingsOf(g)) spared.add(b);
    let uploaded = 0;
    for (const m of drawnMeshes(t.root)) {
      for (const b of backingsOf(m.geometry)) {
        if (kept.has(m.geometry) || spared.has(b)) {
          expect(b.array as unknown, `${id} ${m.name} is, or shares a buffer with, the gun-out source and keeps its arrays`).not.toBeNull();
        } else if (isHeldGeometry(m.geometry)) {
          expect(b.array as unknown, `${id} ${m.name}`).toBeNull();
          uploaded++;
        }
      }
    }
    expect(uploaded, `${id} released nothing`).toBeGreaterThan(0);
    // The wreck twin released too, once the dead clone drew it: its own geometry, not the live hull's.
    const wreckOnly = meshesOf(dead.root).filter((m) => {
      for (let o: THREE.Object3D | null = m; o !== null; o = o.parent) if (o.name === VEHICLE_DEATH_ROOT_NAME) return !t.geometries.every((g) => g !== m.geometry) && !drawnMeshes(t.root).some((d) => d.geometry === m.geometry);
      return false;
    });
    for (const m of wreckOnly) for (const b of backingsOf(m.geometry)) if (!spared.has(b)) expect(b.array as unknown, `${id} wreck ${m.name}`).toBeNull();
    for (const g of t.geometries) expect(isHeldGeometry(g) || kept.has(g), `${id} a template geometry is neither held nor the barrel's source`).toBe(true);

    const late = instantiateVehicleMesh(t, id);
    const made = attachLikeTheRenderer(late);
    expect(made.length, `${id} got no silhouette`).toBeGreaterThan(0);
    for (const s of made) expect(s.geometry.getAttribute('position')).toBeTruthy();
    late.root.updateMatrixWorld(true);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().makePerspective(-1, 1, 1, -1, 0.01, 1000));
    for (const m of meshesOf(late.root)) expect(() => frustum.intersectsObject(m), `${id} ${m.name}`).not.toThrow();
    expect(() => new THREE.Box3().setFromObject(late.root)).not.toThrow();

    // The knocked-out gun is cut from the barrel's geometry, lazily, at the first knock-out of the type.
    const variants = new GunOutVariants();
    const hasBarrel = applyGunOut(late, true, variants);
    expect(hasBarrel).toBe(kept.size > 0);
    expect(vehicleGunOutDrawn(late)).toBe(true);
    if (hasBarrel) expect(variants.size).toBeGreaterThan(0);
    expect(() => drawOnce(r, late.root)).not.toThrow();
    applyGunOut(late, false, variants);
    expect(() => drawOnce(r, late.root)).not.toThrow();
  }, 120_000);
});

describe('what the hold leaves readable', () => {
  it('the barrel\'s source keeps its arrays and its box; its siblings\' boxes are read by `mantletXOf`, which does not recompute them', async () => {
    const t = await vehicle('mbt_lavi');
    holdVehicleTemplateOnGpu(t);
    const kept = barrelSources(t);
    expect(kept.size).toBeGreaterThan(0);
    for (const g of kept) {
      expect(isHeldGeometry(g)).toBe(false);
      expect(g.boundingBox).not.toBeNull();
    }
    const siblings = meshesOf(t.root).filter((m) => m.name.startsWith('turret_') && m.name !== GUN_OUT_MESH_NAME && !m.name.startsWith(`${GUN_OUT_MESH_NAME}_`) && !m.name.endsWith('__silhouette') && m.userData.rl_wreck !== true);
    expect(siblings.length).toBeGreaterThan(0);
    const r = renderer();
    drawOnce(r, instantiateVehicleMesh(t, 'mbt_lavi').root);
    expect(siblings.some((m) => backingsOf(m.geometry).some((b) => isReleased(b)))).toBe(true);
  }, 60_000);
});

describe('a lost graphics context that comes back, on a held vehicle (GH-2177 part 2)', () => {
  function eventCanvas(): { canvas: HTMLCanvasElement; fire(type: string): void } {
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const canvas = {
      width: 640, height: 480, style: {}, clientWidth: 640, clientHeight: 480, getContext: () => null,
      addEventListener: (t: string, f: (e: unknown) => void) => { (listeners.get(t) ?? listeners.set(t, new Set()).get(t) as Set<(e: unknown) => void>).add(f); },
      removeEventListener: (t: string, f: (e: unknown) => void) => { listeners.get(t)?.delete(f); },
    } as unknown as HTMLCanvasElement;
    return { canvas, fire: (type) => { for (const f of [...(listeners.get(type) ?? [])]) f({ preventDefault: () => {} }); } };
  }

  async function stage(wire: boolean): Promise<{ r: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.Camera; reloads: number[]; unheld: THREE.Mesh; lose(): void; restore(): void; hull: THREE.Object3D }> {
    (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
    const { gl } = makeFakeGl();
    const ec = eventCanvas();
    const r = new THREE.WebGLRenderer({ canvas: ec.canvas, context: gl });
    const t = await vehicle('technical');
    holdVehicleTemplateOnGpu(t);
    const entity = instantiateVehicleMesh(t, 'technical');
    const scene = new THREE.Scene();
    scene.add(entity.root);
    const unheld = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    scene.add(unheld);
    entity.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(entity.root);
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    const cam = new THREE.PerspectiveCamera(40, 4 / 3, 0.01, size * 20);
    cam.position.set(c.x, c.y + size, c.z + size * 1.5);
    cam.lookAt(c);
    const reloads: number[] = [];
    if (wire) rebuildHeldOnContextRestore(ec.canvas, () => [scene], () => { reloads.push(reloads.length); });
    r.render(scene, cam);
    return { r, scene, cam, reloads, unheld, lose: () => { ec.fire('webglcontextlost'); }, restore: () => { ec.fire('webglcontextrestored'); }, hull: entity.root };
  }

  it('premise: with nothing listening, the first render after a restore throws on a held hull', async () => {
    const s = await stage(false);
    s.lose();
    s.restore();
    expect(() => s.r.render(s.scene, s.cam)).toThrow();
  }, 60_000);

  it('with the listener the render after a restore does not throw, the held hull is out of the draw, the rest of the scene is not, and the owner is told to reload', async () => {
    // Red if the hold stops arming a geometry (the hull would still draw, and throw), or if the drop touches one nobody held.
    const s = await stage(true);
    const held = meshesOf(s.hull).filter((m) => isHeldGeometry(m.geometry));
    expect(held.length).toBeGreaterThan(2);
    s.lose();
    s.restore();
    expect(s.reloads).toHaveLength(1);
    expect(held.every((m) => m.geometry.attributes.position === undefined)).toBe(true);
    s.r.info.reset();
    expect(() => s.r.render(s.scene, s.cam)).not.toThrow();
    expect(s.unheld.geometry.attributes.position).toBeDefined();
    expect(s.r.info.render.triangles).toBeGreaterThanOrEqual(12);
  }, 60_000);
});
