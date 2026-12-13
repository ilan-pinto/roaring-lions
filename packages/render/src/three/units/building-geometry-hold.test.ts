// GH-2181: a building's geometry, held once on the GPU. Every building file the renderer loads goes through the same steps: the
// template is armed (`holdBuildingTemplateOnGpu`), three uploads it by drawing, the arrays go, and the two late readers
// (`surfaceAlong` for a hole, `worldGeometryOf` for the rim and the roof cut) must still return EXACTLY what they returned
// before. Real files, real three renderer over a fake GL context (`fake-gl.ts`), the same method as `vehicle-geometry-hold.test.ts`.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { attributeBytes, backingsOfGeometry, isReleased } from '../array-release';
import { FakeWebGL2RenderingContext, fakeCanvas, makeFakeGl } from '../fake-gl';
import { surfaceAlong, worldGeometryOf } from './building-geometry-read';
import { parseGlbHeadless } from './headless-gltf';
import { buildBuildingMeshTemplate, instantiateBuildingMesh, type BuildingMeshTemplate } from './mesh-building';
import { buildVehicleMeshTemplate, instantiateVehicleMesh } from './mesh-vehicle';
import { dropHeldGeometryFromDraw, holdBuildingTemplateOnGpu, holdVehicleTemplateOnGpu, patchBuildingGeometry, type DroppedMesh } from './mesh-geometry-hold';
import { TEXTURED_BUILDING_TYPES } from './textured-building';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const DIR = `${REPO}art/meshes/buildings`;

const shipped = (): string[] => readdirSync(DIR).filter((n) => n.endsWith('.glb')).map((n) => n.slice(0, -4)).sort();
/** A wreck, a construction site and a LOD1 twin are drawn and never read for triangles; the standing mesh is the one read. */
const roleOf = (id: string): 'standing' | 'other' => (/_(wreck|construction|lod1)$/.test(id) ? 'other' : 'standing');

async function building(id: string): Promise<BuildingMeshTemplate> {
  return buildBuildingMeshTemplate(await parseGlbHeadless(readFileSync(`${DIR}/${id}.glb`)), 'limestone.1', 'flat', TEXTURED_BUILDING_TYPES.has(id));
}

function renderer(): THREE.WebGLRenderer {
  (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
  const { gl } = makeFakeGl();
  return new THREE.WebGLRenderer({ canvas: fakeCanvas(640, 480), context: gl });
}

/** Draws `root` once from a camera that sees all of it: the first upload of every attribute of every mesh it shows. */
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

const meshesOf = (root: THREE.Object3D): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
};

/** A clone stood where the renderer stands one: off the origin and turned, so a world matrix is in every number. */
function stand(t: BuildingMeshTemplate): THREE.Object3D {
  const root = instantiateBuildingMesh(t);
  root.position.set(12.5, 0.3, 7.25);
  root.rotation.y = 0.7;
  return root;
}

/** The readers exactly as they stood before GH-2181 moved them, as literals: the oracle the module's are held to. */
const oracle = {
  surfaceAlong(root: THREE.Object3D, origin: THREE.Vector3, dir: THREE.Vector3, far: number): THREE.Vector3 | null {
    root.updateWorldMatrix(true, true);
    const hits = new THREE.Raycaster(origin, dir, 0, far).intersectObject(root, true);
    return hits.length > 0 ? hits[0].point : null;
  },
  worldGeometryOf(root: THREE.Object3D): { chunks: number[]; tri: number[] } {
    root.updateWorldMatrix(true, true);
    const chunks: number[] = [];
    const tri: number[] = [];
    const v = new THREE.Vector3();
    root.traverse((m) => {
      const mesh = m as THREE.Mesh;
      const pos = mesh.isMesh ? mesh.geometry.getAttribute('position') : undefined;
      if (pos === undefined) return;
      const idx = mesh.geometry.getIndex();
      const base = chunks.length / 3;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        chunks.push(v.x, v.y, v.z);
      }
      if (idx !== null) for (let i = 0; i < idx.count; i++) tri.push(base + idx.getX(i));
      else for (let i = 0; i < pos.count; i++) tri.push(base + i);
    });
    return { chunks, tri };
  },
};

/**
 * What the two readers return for a clone of `t`: the world geometry whole, and `surfaceAlong` over a grid of rays that
 * is the shape of the renderer's own (a roof ray down at nine points, wall rays across four faces at four heights).
 */
function readings(t: BuildingMeshTemplate, read: typeof oracle = oracle): { world: { chunks: number[]; tri: number[] }; hits: (number[] | null)[] } {
  const root = stand(t);
  const world = read.worldGeometryOf(root);
  const box = new THREE.Box3().setFromObject(root);
  const hits: (number[] | null)[] = [];
  const hit = (o: THREE.Vector3, d: THREE.Vector3, far: number): void => {
    const p = read.surfaceAlong(root, o, d, far);
    hits.push(p === null ? null : [p.x, p.y, p.z]);
  };
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const x = box.min.x + ((box.max.x - box.min.x) * (i + 0.5)) / 3;
      const z = box.min.z + ((box.max.z - box.min.z) * (j + 0.5)) / 3;
      hit(new THREE.Vector3(x, box.max.y + 2, z), new THREE.Vector3(0, -1, 0), box.max.y - box.min.y + 4);
    }
  }
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    for (let k = 0; k < 4; k++) {
      const y = box.min.y + ((box.max.y - box.min.y) * (k + 0.5)) / 4;
      hit(new THREE.Vector3(cx + nx * 20, y, cz + nz * 20), new THREE.Vector3(-nx, 0, -nz), 40);
    }
  }
  return { world, hits };
}

describe('the readers of a building clone, on every shipped building file', () => {
  it('finds the building files at all: a bad glob would make every case below vacuous', () => {
    const ids = shipped();
    expect(ids.length).toBeGreaterThanOrEqual(60);
    expect(ids).toContain('hall');
    expect(ids).toContain('house_wreck');
    expect(ids.filter((id) => roleOf(id) === 'standing').length).toBeGreaterThanOrEqual(25);
  });

  it('the readers read something on the standing meshes: every ray cases below is not a grid of misses', async () => {
    let hits = 0;
    let triangles = 0;
    for (const id of shipped().filter((i) => roleOf(i) === 'standing')) {
      const r = readings(await building(id));
      hits += r.hits.filter((h) => h !== null).length;
      triangles += r.world.tri.length / 3;
    }
    expect(hits).toBeGreaterThan(300);
    expect(triangles).toBeGreaterThan(10_000);
  }, 120_000);

  it.each(shipped().map((id) => [id] as const))('%s: after the template is drawn and its arrays are gone, the readers return exactly what they returned before', async (id) => {
    // Red if a reader's array is not kept: the positions or the index released (a null array throws in `fromBufferAttribute`
    // and in `Mesh.raycast`), or the held bounds changing what a raycast culls.
    const t = await building(id);
    const role = roleOf(id);
    // Only the standing mesh is ever read: a wreck, a construction site and a LOD1 twin are drawn, and all of their arrays go.
    const before = role === 'standing' ? readings(t) : null;
    const armed = holdBuildingTemplateOnGpu(t, role);
    expect(armed.length).toBeGreaterThan(0);
    const bytesBefore = armed.map((g) => [...backingsOfGeometry(g)].map((b) => b.array?.byteLength ?? 0));

    drawOnce(renderer(), instantiateBuildingMesh(t));

    // What stayed and what went. The standing mesh keeps the positions and the index of every geometry (and whatever shares their buffer).
    let released = 0;
    for (const g of armed) {
      const keep = new Set<unknown>();
      if (role === 'standing') {
        const pos = g.getAttribute('position') as THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
        keep.add((pos as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (pos as THREE.InterleavedBufferAttribute).data : pos);
        if (g.index !== null) keep.add(g.index);
      }
      for (const b of backingsOfGeometry(g)) {
        if (keep.has(b)) expect(b.array as unknown, `${id}: a reader's array is kept`).not.toBeNull();
        else if (b.array === null) released++;
      }
    }
    expect(released, `${id} released nothing`).toBeGreaterThan(0);
    // The bytes the geometry held are still on record, released or kept (the memory inventory reports them).
    armed.forEach((g, i) => [...backingsOfGeometry(g)].forEach((b, j) => expect(attributeBytes(b)).toBe(bytesBefore[i][j])));

    if (before === null) return;
    const after = readings(t, { surfaceAlong, worldGeometryOf });
    expect(after.world.chunks).toEqual(before.world.chunks);
    expect(after.world.tri).toEqual(before.world.tri);
    expect(after.hits).toEqual(before.hits);
  }, 60_000);

  it('the standing meshes keep a fraction of their bytes, which is the saving: the normals and the UVs go', async () => {
    let held = 0;
    let kept = 0;
    const r = renderer();
    for (const id of shipped().filter((i) => roleOf(i) === 'standing')) {
      const t = await building(id);
      for (const g of holdBuildingTemplateOnGpu(t, 'standing')) for (const b of backingsOfGeometry(g)) held += b.array?.byteLength ?? 0;
      drawOnce(r, instantiateBuildingMesh(t));
      for (const g of t.geometries) for (const b of backingsOfGeometry(g)) kept += b.array?.byteLength ?? 0;
    }
    expect(held).toBeGreaterThan(1_000_000);
    // Positions and index are 46% of the standing files' bytes; the rest (normal, uv) are released.
    expect(kept / held).toBeGreaterThan(0.3);
    expect(kept / held).toBeLessThan(0.6);
  }, 120_000);
});

describe('patchBuildingGeometry: the arrays come back into the same geometry objects', () => {
  const stateOf = (t: BuildingMeshTemplate): Float32Array[][] =>
    t.geometries.map((g) => [...backingsOfGeometry(g)].map((b) => new Float32Array((b.array as unknown as ArrayLike<number>) as ArrayLike<number>)));

  it('after a real release, the released arrays come back byte for byte from a second parse of the file', async () => {
    for (const id of ['hall', 'house', 'hall_wreck']) {
      const t = await building(id);
      const reference = stateOf(t);
      const armed = holdBuildingTemplateOnGpu(t, roleOf(id));
      drawOnce(renderer(), instantiateBuildingMesh(t));
      expect(armed.some((g) => [...backingsOfGeometry(g)].some((b) => isReleased(b))), `${id}: something was released`).toBe(true);

      const fresh = await building(id);
      expect(patchBuildingGeometry(armed, fresh.geometries)).toBe('');
      const now = stateOf(t);
      expect(now.length).toBe(reference.length);
      now.forEach((g, i) => g.forEach((a, j) => expect(Array.from(a)).toEqual(Array.from(reference[i][j]))));
    }
  }, 60_000);

  it('a parse that does not match changes nothing: no half-applied patch', async () => {
    // Red if the shape check is skipped: the arrays of the geometries that did match would be written and the rest not.
    const t = await building('hall');
    const armed = holdBuildingTemplateOnGpu(t, 'standing');
    drawOnce(renderer(), instantiateBuildingMesh(t));
    const other = await building('house');
    const problem = patchBuildingGeometry(armed, other.geometries);
    expect(problem).not.toBe('');
    for (const g of armed) {
      for (const b of backingsOfGeometry(g)) {
        if (isReleased(b)) expect(b.array as unknown).toBeNull();
      }
    }
    // The same count with different sizes is refused too, and names the bytes.
    const fresh = await building('hall');
    const g0 = fresh.geometries[0];
    const norm = g0.getAttribute('normal') as THREE.BufferAttribute;
    norm.array = new Float32Array(norm.array.length - 3);
    expect(patchBuildingGeometry(armed, fresh.geometries)).toMatch(/bytes held/);
  }, 60_000);
});

describe('what a context restore drops from the draw, and what it hands back', () => {
  it('records the building meshes it emptied (and only those): a vehicle hull is emptied for good', async () => {
    // Red if `restorable` is not consulted (every held mesh would come back) or not filled (a building would be gone for good).
    const bt = await building('hall');
    const vt = buildVehicleMeshTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/vehicles/technical.glb`)), 'technical', false);
    holdBuildingTemplateOnGpu(bt, 'standing');
    holdVehicleTemplateOnGpu(vt);
    const scene = new THREE.Scene();
    const bRoot = instantiateBuildingMesh(bt);
    const vRoot = instantiateVehicleMesh(vt, 'technical').root;
    scene.add(bRoot, vRoot);
    const bGeoms = meshesOf(bRoot).map((m) => m.geometry);
    const back: DroppedMesh[] = [];
    const n = dropHeldGeometryFromDraw([scene], back);
    expect(n).toBe(meshesOf(bRoot).length + meshesOf(vRoot).filter((m) => m.geometry.attributes.position === undefined).length);
    expect(back.map((d) => d.mesh).sort((a, b) => a.id - b.id)).toEqual(meshesOf(bRoot).sort((a, b) => a.id - b.id));
    expect(back.every((d) => bGeoms.includes(d.geometry))).toBe(true);
    // The meshes are emptied now: three skips a mesh with no position attribute.
    expect(meshesOf(bRoot).every((m) => m.geometry.attributes.position === undefined)).toBe(true);
    // Handing them back is a plain assignment of what was recorded.
    for (const d of back) d.mesh.geometry = d.geometry;
    expect(meshesOf(bRoot).every((m) => m.geometry.attributes.position !== undefined)).toBe(true);
  }, 60_000);
});
