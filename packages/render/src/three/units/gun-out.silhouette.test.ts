/**
 * GH-2450: the occlusion outline of a gun-out tank follows the bent barrel (`gun-out.ts`, `silhouette.ts`). The fixture's parts are
 * literal triangles under one turret pivot, so the turret group merges into ONE outline mesh, as a shipped hull's does.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { GUN_OUT_MESH_NAME, GunOutVariants, applyGunOut } from './gun-out';
import { holdVehicleTemplateOnGpu } from './mesh-geometry-hold';
import { buildVehicleMeshTemplate, instantiateVehicleMesh } from './mesh-vehicle';
import { parseRigidFixture } from './rigid-mesh-fixture';
import { attachMeshSilhouette, createMeshSilhouetteMaterial, isSilhouette, swapSilhouetteVariant } from './silhouette';

async function template(barrelFirst = false, splitTurret = false) {
  const parts = barrelFirst
    ? [
        { nodeName: 'hull_hull', extrasRole: 'hull' },
        { nodeName: GUN_OUT_MESH_NAME, extrasRole: 'metal' },
        { nodeName: 'turret_hull', extrasRole: 'hull' },
        { nodeName: 'aerial_hull', extrasRole: 'hull' },
      ]
    : [
        { nodeName: 'hull_hull', extrasRole: 'hull' },
        { nodeName: 'turret_hull', extrasRole: 'hull' },
        { nodeName: GUN_OUT_MESH_NAME, extrasRole: 'metal' },
        { nodeName: 'aerial_hull', extrasRole: 'hull' },
      ];
  const gltf = await parseRigidFixture({
    parts,
    pivot: { pivotName: 'turret_pivot', pivotChildren: [1, 2, 3] },
    clipNames: ['idle', 'wreck'],
    deathRoot: { parts: ['hull_hull'] },
  });
  const tpl = buildVehicleMeshTemplate(gltf, 'mbt_lavi');
  // The fixture hands every part ONE geometry object; a shipped hull's parts own theirs, and the outline caches key on the first.
  // Literal boxes, so a bent barrel is unmistakable: a hull body, a turret body ending at x = 1, a barrel from x = -1 to 4, and an
  // aerial under the pivot that is NOT a `turret_` part and reaches x = 9 (the mantlet must not be read off it).
  const own: Record<string, THREE.BufferGeometry> = {
    hull_hull: bar(-2, 2),
    // `splitTurret`: a non-indexed turret body cannot share an outline with the indexed barrel, so the turret splits in two groups.
    turret_hull: splitTurret ? bar(-1, 1).toNonIndexed() : bar(-1, 1),
    [GUN_OUT_MESH_NAME]: bar(-1, 4),
    aerial_hull: bar(5, 9),
  };
  tpl.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.userData.rl_wreck !== true && own[m.name]) m.geometry = own[m.name];
  });
  // What the hold arms is the template's own list: it must name the geometries the parts now draw.
  (tpl.geometries as THREE.BufferGeometry[]).push(...Object.values(own));
  return tpl;
}

/** A bar along +x from `x0` to `x1`, in 24 steps (so the bend has vertices to bend). */
function bar(x0: number, x1: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(x1 - x0, 0.2, 0.2, 24, 1, 1);
  g.translate((x0 + x1) / 2, 0, 0);
  return g;
}

/** A clone with its outline attached, the way `ThreeRenderer` does it (death root lifted out first). */
function outlined(tpl: Awaited<ReturnType<typeof template>>) {
  const entity = instantiateVehicleMesh(tpl, 'mbt_lavi');
  const deathRoot = entity.deathRoot;
  if (deathRoot) entity.root.remove(deathRoot);
  attachMeshSilhouette(entity.root, createMeshSilhouetteMaterial('#ffffff'));
  if (deathRoot) entity.root.add(deathRoot);
  const found: THREE.Mesh[] = [];
  entity.turretPivot?.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && isSilhouette(m)) found.push(m);
  });
  expect(found.length).toBe(1); // the turret group is one merged outline
  return { entity, outline: found[0] };
}

function barrelOf(entity: ReturnType<typeof instantiateVehicleMesh>): THREE.Mesh {
  let found: THREE.Mesh | null = null;
  entity.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.name === GUN_OUT_MESH_NAME && m.userData.rl_wreck !== true && !isSilhouette(m)) found = m;
  });
  if (!found) throw new Error('no barrel');
  return found;
}

function minY(g: THREE.BufferGeometry): number {
  g.computeBoundingBox();
  return (g.boundingBox as THREE.Box3).min.y;
}


/** Every vertex of `barrel`'s drawn geometry, in the parent's frame, is a vertex of `outline`'s (to 0.2 mm), and the outline has none lower. */
function expectOutlineHoldsModel(outline: THREE.Mesh, barrel: THREE.Mesh, snap?: ReadonlyMap<THREE.BufferGeometry, Float32Array>): number {
  const Q = 0.01;
  const cells = new Map<string, number[]>();
  const key = (x: number, y: number, z: number): string => `${Math.floor(x / Q)},${Math.floor(y / Q)},${Math.floor(z / Q)}`;
  outline.updateMatrix();
  barrel.updateMatrix();
  // A held shell's arrays are gone after its upload: the copy taken before it stands in for them.
  const arr = snap?.get(outline.geometry) ?? positionsOf(outline.geometry.getAttribute('position'));
  const v = new THREE.Vector3();
  for (let i = 0; i < arr.length / 3; i++) {
    v.set(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]).applyMatrix4(outline.matrix);
    const k = key(v.x, v.y, v.z);
    const list = cells.get(k) ?? [];
    list.push(v.x, v.y, v.z);
    cells.set(k, list);
  }
  const mp = barrel.geometry.getAttribute('position');
  let missing = 0;
  for (let i = 0; i < mp.count; i++) {
    v.fromBufferAttribute(mp, i).applyMatrix4(barrel.matrix);
    let found = false;
    for (let dx = -1; dx <= 1 && !found; dx++)
      for (let dy = -1; dy <= 1 && !found; dy++)
        for (let dz = -1; dz <= 1 && !found; dz++) {
          const list = cells.get(key(v.x + dx * Q, v.y + dy * Q, v.z + dz * Q));
          if (!list) continue;
          for (let j = 0; j < list.length; j += 3) {
            if (Math.abs(list[j] - v.x) < 2e-4 && Math.abs(list[j + 1] - v.y) < 2e-4 && Math.abs(list[j + 2] - v.z) < 2e-4) {
              found = true;
              break;
            }
          }
        }
    if (!found) missing++;
  }
  expect(missing, 'bent model vertices absent from the outline').toBe(0);
  return mp.count;
}

/** What three does at a mesh's first upload: runs every `onUpload` callback `releaseAfterUpload` armed on `g`. */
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

/** What `holdVehicleTemplateOnGpu` does, then the first upload of everything it armed. Returns the armed geometries. */
function holdAndUpload(tpl: Awaited<ReturnType<typeof template>>): { armed: readonly THREE.BufferGeometry[]; snap: Map<THREE.BufferGeometry, Float32Array> } {
  const armed = holdVehicleTemplateOnGpu(tpl);
  const snap = new Map<THREE.BufferGeometry, Float32Array>();
  for (const g of armed) {
    const p = g.getAttribute('position');
    if (p && (p as THREE.BufferAttribute).array !== null) snap.set(g, positionsOf(p));
    fireUploads(g);
  }
  return { armed, snap };
}

describe('applyGunOut: the occlusion outline follows the bend', () => {
  it('bends at the model\'s mantlet when the barrel\'s outline group does not hold the turret body', async () => {
    // The turret body is outlined on its own, so the barrel's outline group is [barrel, aerial]: no `turret_` sibling in it. The
    // mantlet must still be the turret body's front (x = 1), as the model's is, not the 55% fallback of the barrel's own span.
    const tpl = await template(false, true);
    const entity = instantiateVehicleMesh(tpl, 'mbt_lavi');
    const deathRoot = entity.deathRoot;
    if (deathRoot) entity.root.remove(deathRoot);
    attachMeshSilhouette(entity.root, createMeshSilhouetteMaterial('#ffffff'));
    if (deathRoot) entity.root.add(deathRoot);
    const outlines: THREE.Mesh[] = [];
    entity.turretPivot?.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && isSilhouette(m)) outlines.push(m);
    });
    expect(outlines.map((m) => m.name).sort()).toEqual(['turret_hull__silhouette', `${GUN_OUT_MESH_NAME}__silhouette`].sort());
    const outline = outlines.find((m) => m.name === `${GUN_OUT_MESH_NAME}__silhouette`) as THREE.Mesh;
    const straight = outline.geometry;
    expect(applyGunOut(entity, true, new GunOutVariants())).toBe(true);
    expect(outline.geometry).not.toBe(straight);
    expectOutlineHoldsModel(outline, barrelOf(entity));
  });

  it('outlines the bent barrel while the gun is out and the straight one again once it clears', async () => {
    const tpl = await template();
    const { entity, outline } = outlined(tpl);
    const variants = new GunOutVariants();
    const straight = outline.geometry;
    const shippedBarrel = barrelOf(entity).geometry;
    const straightMin = minY(straight);
    expect(straightMin).toBeGreaterThan(-0.2);

    applyGunOut(entity, true, variants);
    const bent = outline.geometry;
    expect(bent).not.toBe(straight);
    // The barrel drops: the outline's lowest point is lower than the straight one's, and it still carries the expand attribute.
    expect(minY(bent)).toBeLessThan(straightMin - 0.01);
    expect(bent.getAttribute('aExpand')).toBeDefined();
    // The barrel's whole drop is 3 x sin(14 degrees) at the tip (the mount is long, so it does not tilt).
    expect(minY(bent)).toBeLessThan(-3 * Math.sin((14 * Math.PI) / 180) + 0.05);
    // The model is bent too, and every vertex of its bent barrel is a vertex of the outline (the outline is the model's own bend).
    expectOutlineHoldsModel(outline, barrelOf(entity));
    expect(barrelOf(entity).geometry).not.toBe(shippedBarrel);
    expect(minY(barrelOf(entity).geometry)).toBeLessThan(minY(shippedBarrel) - 0.01);

    applyGunOut(entity, false, variants);
    expect(outline.geometry).toBe(straight);
    expect(minY(outline.geometry)).toBe(straightMin);
  });

  it('shares one bent outline between two hulls of a type, and a healthy twin keeps the template outline', async () => {
    const tpl = await template();
    const a = outlined(tpl);
    const b = outlined(tpl);
    const healthy = outlined(tpl);
    const variants = new GunOutVariants();
    // The straight outline is already the shared one.
    expect(a.outline.geometry).toBe(b.outline.geometry);
    const straight = a.outline.geometry;

    applyGunOut(a.entity, true, variants);
    applyGunOut(b.entity, true, variants);
    expect(a.outline.geometry).not.toBe(straight);
    expect(a.outline.geometry).toBe(b.outline.geometry);
    expect(healthy.outline.geometry).toBe(straight);

    // A hull spawned AFTER the knock-out outlines the template's straight shell: the bent build did not evict it.
    const late = outlined(tpl);
    expect(late.outline.geometry).toBe(straight);
  });

  for (const barrelFirst of [false, true]) {
    it(`is cut before a held template lets go of its arrays (barrel ${barrelFirst ? 'first' : 'last'}): the swap is a cache hit with nothing left to read`, async () => {
      const tpl = await template(barrelFirst);
      // The hold: arms every shell and every geometry, spares the barrel's source, and fires the release at the first upload.
      const { armed, snap } = holdAndUpload(tpl);
      const { entity, outline } = outlined(tpl);
      const straight = outline.geometry;
      // The turret body and the aerial really have let go (else a late rebuild would succeed and this test could not see the cache).
      let released = 0;
      tpl.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.userData.rl_wreck !== true && (m.name === 'turret_hull' || m.name === 'aerial_hull')) {
          expect((m.geometry.getAttribute('position') as THREE.BufferAttribute).array as unknown, m.name).toBeNull();
          released++;
        }
      });
      expect(released).toBe(2);
      expect(armed.length).toBeGreaterThan(0);
      applyGunOut(entity, true, new GunOutVariants());
      expect(outline.geometry).not.toBe(straight);
      expectOutlineHoldsModel(outline, barrelOf(entity), snap);
      applyGunOut(entity, false, new GunOutVariants());
      expect(outline.geometry).toBe(straight);
    });
  }

  it('the bent outline is armed like the straight one: its box is taken, and its arrays go at ITS first upload, not before', async () => {
    const tpl = await template();
    const armed = holdVehicleTemplateOnGpu(tpl);
    // The shells in the list: the straight turret group's and the bent twin (same attribute set, one lower).
    const shells = armed.filter((g) => g.getAttribute('aExpand') !== undefined);
    expect(shells.length).toBe(3); // the hull's, the turret group's, the turret group's bent twin
    const bent = shells.find((g) => minY(g) < -0.3);
    expect(bent).toBeDefined();
    const g = bent as THREE.BufferGeometry;
    expect(g.boundingBox).not.toBeNull();
    expect(g.boundingSphere).not.toBeNull();
    expect((g.getAttribute('position') as THREE.BufferAttribute).array as unknown).not.toBeNull();
    fireUploads(g);
    expect((g.getAttribute('position') as THREE.BufferAttribute).array as unknown).toBeNull();
    expect(g.index === null || (g.index.array as unknown) === null).toBe(true);
  });

  it('an UNPREPARED template that has already released its arrays keeps its straight outline and does not throw', async () => {
    const tpl = await template(true);
    const { entity, outline } = outlined(tpl);
    const straight = outline.geometry;
    // Every turret-group source goes but the barrel's own, as the hold leaves it; nothing was prepared, so no bent shell exists.
    for (const o of [tpl.root]) {
      o.traverse((m) => {
        const mesh = m as THREE.Mesh;
        if (!mesh.isMesh || mesh.userData.rl_wreck === true || mesh.name === GUN_OUT_MESH_NAME) return;
        mesh.geometry.computeBoundingBox();
        mesh.geometry.computeBoundingSphere();
        for (const a of Object.values(mesh.geometry.attributes)) (a as unknown as { array: unknown }).array = null;
        if (mesh.geometry.index) (mesh.geometry.index as unknown as { array: unknown }).array = null;
      });
    }
    expect(() => applyGunOut(entity, true, new GunOutVariants())).not.toThrow();
    expect(outline.geometry).toBe(straight);
    expect(() => applyGunOut(entity, false, new GunOutVariants())).not.toThrow();
    expect(outline.geometry).toBe(straight);
    // And a released BARREL is answered the same way: the hook is not asked to clone it.
    const b2 = await template(true);
    const o2 = outlined(b2);
    const straight2 = o2.outline.geometry;
    b2.root.traverse((m) => {
      const mesh = m as THREE.Mesh;
      if (mesh.isMesh && mesh.name === GUN_OUT_MESH_NAME) for (const a of Object.values(mesh.geometry.attributes)) (a as unknown as { array: unknown }).array = null;
    });
    expect(() => swapSilhouetteVariant(barrelOf(o2.entity), true)).not.toThrow();
    expect(o2.outline.geometry).toBe(straight2);
  });
});
