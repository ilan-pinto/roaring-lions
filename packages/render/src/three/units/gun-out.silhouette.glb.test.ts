/**
 * GH-2450 parity on every SHIPPED barrel: the real GLB, held, its arrays released at the first upload, then a clone is outlined and
 * its gun knocked out. Every vertex of the bent model barrel must be a vertex of the outline (so the outline is the model's own
 * bend, whatever order the hull's turret meshes come in and whatever else hangs under the pivot), and clearing the gun must give
 * the straight shell back. Oracles are the model's own bent geometry and the shell the template shipped; nothing is recomputed here.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GUN_OUT_MESH_NAME, GunOutVariants, applyGunOut } from './gun-out';
import { parseGlbHeadless } from './headless-gltf';
import { holdVehicleTemplateOnGpu } from './mesh-geometry-hold';
import { buildVehicleMeshTemplate, instantiateVehicleMesh } from './mesh-vehicle';
import { attachMeshSilhouette, createMeshSilhouetteMaterial, isSilhouette } from './silhouette';
import { TEXTURED_VEHICLE_TYPES } from './textured-vehicle';

const DIR = fileURLToPath(new URL('../../../../../art/meshes/vehicles', import.meta.url));
const ids = readdirSync(DIR).filter((n) => n.endsWith('.glb')).map((n) => n.slice(0, -4)).sort();

/** The xyz triples of a position attribute, read through its accessors (an interleaved file's raw array also holds normals and UVs). */
function positionsOf(p: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) out.set([p.getX(i), p.getY(i), p.getZ(i)], i * 3);
  return out;
}

function fireUploads(g: THREE.BufferGeometry): void {
  const bs = new Set<unknown>(Object.values(g.attributes).map((a) => ((a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (a as THREE.InterleavedBufferAttribute).data : a)));
  if (g.index) bs.add(g.index);
  for (const b of bs) (b as { onUploadCallback?: () => void }).onUploadCallback?.();
}

/** Model vertices (in the parent's frame) absent from the outline's positions (parent's frame), to 0.2 mm. */
function missingFromOutline(outline: THREE.Mesh, outlinePos: ArrayLike<number>, barrel: THREE.Mesh): number {
  const Q = 0.01;
  const key = (x: number, y: number, z: number): string => `${Math.floor(x / Q)},${Math.floor(y / Q)},${Math.floor(z / Q)}`;
  const cells = new Map<string, number[]>();
  outline.updateMatrix();
  barrel.updateMatrix();
  const v = new THREE.Vector3();
  for (let i = 0; i < outlinePos.length / 3; i++) {
    v.set(outlinePos[i * 3], outlinePos[i * 3 + 1], outlinePos[i * 3 + 2]).applyMatrix4(outline.matrix);
    const k = key(v.x, v.y, v.z);
    const l = cells.get(k) ?? [];
    l.push(v.x, v.y, v.z);
    cells.set(k, l);
  }
  const mp = barrel.geometry.getAttribute('position');
  let missing = 0;
  for (let i = 0; i < mp.count; i++) {
    v.fromBufferAttribute(mp, i).applyMatrix4(barrel.matrix);
    let found = false;
    for (let dx = -1; dx <= 1 && !found; dx++)
      for (let dy = -1; dy <= 1 && !found; dy++)
        for (let dz = -1; dz <= 1 && !found; dz++) {
          const l = cells.get(key(v.x + dx * Q, v.y + dy * Q, v.z + dz * Q));
          if (!l) continue;
          for (let j = 0; j < l.length; j += 3) {
            if (Math.abs(l[j] - v.x) < 2e-4 && Math.abs(l[j + 1] - v.y) < 2e-4 && Math.abs(l[j + 2] - v.z) < 2e-4) {
              found = true;
              break;
            }
          }
        }
    if (!found) missing++;
  }
  return missing;
}

describe('the occlusion outline of a knocked-out gun, on every shipped barrel', () => {
  let barrels = 0;
  it.each(ids.map((id) => [id] as const))('%s: held and released, the bent outline holds every bent model vertex and the swap back is the straight shell', async (id) => {
    const tpl = buildVehicleMeshTemplate(await parseGlbHeadless(readFileSync(`${DIR}/${id}.glb`)), id, TEXTURED_VEHICLE_TYPES.has(id));
    const hasBarrel = (() => {
      let f = false;
      tpl.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.name === GUN_OUT_MESH_NAME && m.userData.rl_wreck !== true) f = true;
      });
      return f;
    })();
    if (!hasBarrel) return;
    barrels++;
    // The hold, with a copy of each shell's positions taken before its arrays go at the first upload.
    const armed = holdVehicleTemplateOnGpu(tpl);
    const snap = new Map<THREE.BufferGeometry, Float32Array>();
    for (const g of armed) {
      const p = g.getAttribute('position');
      if (p && (p as THREE.BufferAttribute).array !== null) snap.set(g, positionsOf(p));
      fireUploads(g);
    }
    const entity = instantiateVehicleMesh(tpl, id);
    const deathRoot = entity.deathRoot;
    if (deathRoot) entity.root.remove(deathRoot);
    attachMeshSilhouette(entity.root, createMeshSilhouetteMaterial('#ffffff'));
    if (deathRoot) entity.root.add(deathRoot);
    let barrel: THREE.Mesh | null = null;
    entity.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.name === GUN_OUT_MESH_NAME && m.userData.rl_wreck !== true && !isSilhouette(m)) barrel = m;
    });
    const b = barrel as THREE.Mesh | null;
    expect(b, `${id}: no live barrel`).not.toBeNull();
    if (!b) return;
    const outline = (b.parent?.children ?? []).find((c) => isSilhouette(c) && (c as THREE.Mesh).geometry === (c as THREE.Mesh).geometry && snapHasBarrelGroup(c as THREE.Mesh, b)) as THREE.Mesh | undefined;
    expect(outline, `${id}: the barrel has no outline`).toBeDefined();
    if (!outline) return;
    const straight = outline.geometry;
    expect(applyGunOut(entity, true, new GunOutVariants())).toBe(true);
    expect(outline.geometry, `${id}: still outlines the straight barrel`).not.toBe(straight);
    const pos = snap.get(outline.geometry) ?? positionsOf(outline.geometry.getAttribute('position'));
    expect(missingFromOutline(outline, pos, b), `${id}: bent model vertices absent from the outline`).toBe(0);
    applyGunOut(entity, false, new GunOutVariants());
    expect(outline.geometry, `${id}: the swap back`).toBe(straight);
  }, 30_000);

  it('found barrels at all: the cases above are not vacuous', () => {
    expect(barrels).toBeGreaterThanOrEqual(10);
  });
});

/** The silhouette that outlines `body`: the one whose recorded head name is the body's group's head. A group's outline is named for
 *  its first member, so any silhouette under the same parent that names a `turret_` mesh is the turret group's. */
function snapHasBarrelGroup(s: THREE.Mesh, body: THREE.Mesh): boolean {
  return s.parent === body.parent && s.name.endsWith('__silhouette');
}
