/**
 * `StructureInstances` (GH-974): the pure half of instanced per-tile
 * structures. What is proven here needs no renderer: the dense packing of one
 * set, a standing tile moving between scar states, and a destroyed tile leaving
 * the standing sets for the wreck's. `ThreeRenderer.structure-instances.test.ts`
 * proves the same through `updateBuildingMeshes` against the clone path.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  InstanceSet,
  StructureInstances,
  STRUCTURE_LOD1_BELOW_ZOOM,
  STRUCTURE_LOD1_HYSTERESIS,
  instanceableTemplate,
  lod1Active,
  partsOf,
  stateOfKey,
  structureChunkTilesFor,
  STRUCTURE_CHUNK_TILES,
  STRUCTURE_CHUNK_TILES_BUILDING,
  STRUCTURE_CHUNK_TILES_LARGE,
  BUILD_HEIGHT_FLOOR,
  buildHeightFactor,
} from './structure-instances';
import type { BuildingMeshTemplate } from './mesh-building';

function box(): THREE.BufferGeometry {
  return new THREE.BoxGeometry(1, 1, 1);
}

/** A two-mesh template (a wall and a roof, the shape a real wall GLB has) at the root's own frame. */
function template(offsetRoof?: THREE.Vector3): BuildingMeshTemplate {
  const root = new THREE.Group();
  root.scale.setScalar(2);
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x808080 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x404040 });
  const wall = new THREE.Mesh(box(), wallMat);
  wall.name = 'wall';
  const roof = new THREE.Mesh(box(), roofMat);
  roof.name = 'roof';
  if (offsetRoof) roof.position.copy(offsetRoof);
  root.add(wall, roof);
  return { root, materials: [wallMat, roofMat], geometries: [wall.geometry, roof.geometry] };
}

function at(x: number, y: number, z: number): THREE.Matrix4 {
  return new THREE.Matrix4().makeTranslation(x, y, z);
}

/** The translation of instance `i` of `mesh`. */
function posOf(mesh: THREE.InstancedMesh, i: number): THREE.Vector3 {
  const m = new THREE.Matrix4();
  mesh.getMatrixAt(i, m);
  return new THREE.Vector3().setFromMatrixPosition(m);
}

function newSet(scene: THREE.Object3D, capacity = 4): { set: InstanceSet; tpl: BuildingMeshTemplate } {
  const tpl = template();
  const part = partsOf(tpl)[0];
  return { set: new InstanceSet(part, part.mesh.material as THREE.Material, scene, capacity), tpl };
}

describe('instanceableTemplate', () => {
  it('accepts meshes at the root frame and refuses one carrying its own offset', () => {
    expect(instanceableTemplate(template())).toBe(true);
    // A part offset inside the root would be sheared by a non-uniform fit.
    expect(instanceableTemplate(template(new THREE.Vector3(0, 0.5, 0)))).toBe(false);
  });

  it('refuses a template with no mesh at all, which would instance nothing', () => {
    expect(instanceableTemplate({ root: new THREE.Group(), materials: [], geometries: [] })).toBe(false);
  });
});

describe('InstanceSet', () => {
  it('packs densely: count is what is drawn, and a removal moves the LAST instance into the hole', () => {
    const scene = new THREE.Group();
    const { set } = newSet(scene);
    set.set(10, at(1, 0, 0));
    set.set(11, at(2, 0, 0));
    set.set(12, at(3, 0, 0));
    expect(set.mesh.count).toBe(3);
    expect(set.remove(10)).toBe(true);
    expect(set.mesh.count).toBe(2);
    // 12 took slot 0; 11 stayed in slot 1: each key still has its OWN matrix.
    expect(posOf(set.mesh, 0).x).toBe(3);
    expect(posOf(set.mesh, 1).x).toBe(2);
    expect(set.has(10)).toBe(false);
    expect(set.remove(10)).toBe(false);
  });

  it('re-placing a key rewrites its slot and adds none', () => {
    const scene = new THREE.Group();
    const { set } = newSet(scene);
    set.set(1, at(1, 0, 0));
    set.set(1, at(9, 0, 0));
    expect(set.mesh.count).toBe(1);
    expect(posOf(set.mesh, 0).x).toBe(9);
  });

  it('grows past its first capacity without losing an instance, and the old mesh leaves the scene', () => {
    const scene = new THREE.Group();
    const { set } = newSet(scene, 4);
    const first = set.mesh;
    for (let k = 0; k < 11; k++) set.set(k, at(k, 0, 0));
    expect(set.mesh).not.toBe(first);
    expect(scene.children).toEqual([set.mesh]);
    expect(set.mesh.count).toBe(11);
    for (let k = 0; k < 11; k++) expect(posOf(set.mesh, k).x).toBe(k);
  });

  it('is invisible empty or hidden, and its culling sphere is rebuilt after a change', () => {
    const scene = new THREE.Group();
    const { set } = newSet(scene);
    set.flush(false);
    expect(set.mesh.visible).toBe(false);
    set.set(1, at(0, 0, 0));
    set.flush(false);
    expect(set.mesh.visible).toBe(true);
    set.mesh.computeBoundingSphere();
    const near = set.mesh.boundingSphere!.radius;
    set.set(2, at(500, 0, 0));
    set.flush(false);
    expect(set.mesh.boundingSphere).toBeNull();
    set.mesh.computeBoundingSphere();
    expect(set.mesh.boundingSphere!.radius).toBeGreaterThan(near + 200);
    set.flush(true);
    expect(set.mesh.visible).toBe(false);
  });

  it('draws as the clones did: world-order band, casting and receiving shadows', () => {
    const { set } = newSet(new THREE.Group());
    expect(set.mesh.renderOrder).toBe(-1);
    expect(set.mesh.castShadow).toBe(true);
    expect(set.mesh.receiveShadow).toBe(true);
  });
});

describe('structure chunk size by map (GH-974)', () => {
  const clean = (m: THREE.Mesh): THREE.Material => m.material as THREE.Material;
  /** Stands tiles at `xz` on a `size` x `size` map the way the renderer builds it; returns the sorted set keys. */
  function keysFor(size: number, xz: [number, number][]): string[] {
    const si = new StructureInstances(new THREE.Group(), structureChunkTilesFor(size, size));
    si.setIdleTemplate('wall', template());
    xz.forEach(([x, z], i) => si.addIdle(i + 1, 'wall', at(x + 0.5, 0, z + 0.5), 0, clean));
    return si.idleSetKeys('wall');
  }
  const SPREAD: [number, number][] = [[1, 1], [17, 1], [1, 17], [33, 33], [47, 47]];

  it('a 48x48 map keeps the 16-tile chunks: its set keys are pinned to what shipped', () => {
    expect(structureChunkTilesFor(48, 48)).toBe(STRUCTURE_CHUNK_TILES);
    expect(STRUCTURE_CHUNK_TILES).toBe(16);
    expect(keysFor(48, SPREAD)).toEqual(['0|0|0', '0|0|1', '0|1|0', '0|2|2'].sort());
  });

  it('a map above 48x48 takes the ground chunk edge, so a wall set is one per ground chunk', () => {
    expect(structureChunkTilesFor(80, 80)).toBe(STRUCTURE_CHUNK_TILES_LARGE);
    expect(structureChunkTilesFor(49, 48)).toBe(STRUCTURE_CHUNK_TILES_LARGE);
    expect(keysFor(80, [...SPREAD, [70, 70]])).toEqual(['0|0|0', '0|1|1', '0|2|2'].sort());
  });
});

describe('StructureInstances', () => {
  const clean = (m: THREE.Mesh): THREE.Material => m.material as THREE.Material;

  function arm(): { scene: THREE.Group; si: StructureInstances } {
    const scene = new THREE.Group();
    const si = new StructureInstances(scene);
    si.setIdleTemplate('wall', template());
    si.setWreckTemplate('wall', template());
    return { scene, si };
  }

  const instancedCount = (si: StructureInstances): number => si.meshes().reduce((n, m) => n + m.count, 0);

  it('builds one set per template MESH, not per tile', () => {
    const { si } = arm();
    for (const s of [1, 2, 3]) si.addIdle(s, 'wall', at(s, 0, 0), 0, clean);
    expect(si.meshes().length).toBe(2); // wall + roof
    expect(instancedCount(si)).toBe(6);
  });

  it('splits a run into map chunks, so a view that cannot see one chunk does not draw its tiles', () => {
    const { si } = arm();
    si.addIdle(1, 'wall', at(1, 0, 1), 0, clean);
    si.addIdle(2, 'wall', at(2, 0, 2), 0, clean);
    si.addIdle(3, 'wall', at(49, 0, 1), 0, clean);
    si.addIdle(4, 'wall', at(1, 0, 33), 0, clean);
    si.flush();
    // Three chunks x two template meshes; each chunk's sphere covers its own tiles only.
    const meshes = si.meshes();
    expect(meshes.length).toBe(6);
    expect(meshes.map((m) => m.count).sort()).toEqual([1, 1, 1, 1, 2, 2]);
    for (const m of meshes) {
      m.computeBoundingSphere();
      expect(m.boundingSphere!.radius, 'a chunk sphere spans the whole map').toBeLessThan(16);
    }
    // A wreck lands in the chunk its tile stands in, and a scar state keeps the chunk.
    si.removeIdle(3);
    si.addWreck(3, 'wall', at(49, 0, 1), 0);
    expect(si.meshes().filter((m) => m.count === 1 && posOf(m, 0).x > 32).length).toBe(2);
  });

  it('a destroyed tile leaves the standing sets and joins the wreck sets, once', () => {
    const { si } = arm();
    for (const s of [1, 2, 3]) si.addIdle(s, 'wall', at(s, 0, 0), 0, clean);
    expect(si.removeIdle(2)).toBe(true);
    expect(si.hasIdle(2)).toBe(false);
    si.addWreck(2, 'wall', at(2, 0, 0), 0);
    expect(si.hasWreck(2)).toBe(true);
    // 2 standing tiles x 2 meshes + 1 wreck x 2 meshes.
    expect(instancedCount(si)).toBe(6);
    expect(si.removeIdle(2)).toBe(false);
  });

  it('moves a standing tile to its scar state\'s set and back, keeping its place and yaw', () => {
    const { si } = arm();
    const scarred = new THREE.MeshStandardMaterial({ color: 0x202020 });
    const material = (m: THREE.Mesh, state: number): THREE.Material => (state === 0 ? clean(m) : scarred);
    for (const s of [1, 2]) si.addIdle(s, 'wall', at(s, 0, 0), s === 2 ? 1.5 : 0, material);
    const before = si.meshes().length;
    si.setIdleState(2, 4, material);
    // A new set per mesh for state 4, one tile in it; the clean sets lost one.
    expect(si.meshes().length).toBe(before + 2);
    expect(si.stateOf(2)).toBe(4);
    const scarMeshes = si.meshes().filter((m) => m.material === scarred);
    expect(scarMeshes.length).toBe(2);
    for (const m of scarMeshes) {
      expect(m.count).toBe(1);
      expect(posOf(m, 0).x).toBe(2);
    }
    expect(si.yawOf(2)).toBe(1.5);
    // Setting the same state again draws nothing new.
    si.setIdleState(2, 4, material);
    expect(si.meshes().length).toBe(before + 2);
  });

  it('GH-73 B2: re-placing a standing tile (it grows, or turns along its run) rewrites its own slot: no set, no mesh, no count', () => {
    const { si } = arm();
    for (const s of [1, 2]) si.addIdle(s, 'wall', at(s, 0, 0), 0, clean);
    const meshes = si.meshes().length;
    const grown = new THREE.Matrix4().compose(new THREE.Vector3(2, 0, 0), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1.5), new THREE.Vector3(1, 0.5, 1));
    si.setIdleRoot(2, grown, 1.5);
    expect(si.meshes().length).toBe(meshes);
    expect(instancedCount(si)).toBe(4);
    expect(si.yawOf(2)).toBe(1.5);
    for (const m of si.meshes()) {
      const got = new THREE.Matrix4();
      m.getMatrixAt(1, got);
      expect(got.elements[5]).toBeCloseTo(0.5); // the y scale of tile 2, in its own slot
      m.getMatrixAt(0, got);
      expect(got.elements[5]).toBeCloseTo(1); // tile 1 untouched
    }
    // A tile that is not standing is left alone.
    si.setIdleRoot(9, grown, 0);
    expect(instancedCount(si)).toBe(4);
  });

  it('GH-73 B2: an unfinished tile stands at its progress, never below the floor', () => {
    expect(buildHeightFactor(0)).toBe(BUILD_HEIGHT_FLOOR);
    expect(buildHeightFactor(32768)).toBe(0.5);
    expect(buildHeightFactor(65536)).toBe(1);
    expect(buildHeightFactor(70000)).toBe(1);
  });

  it('the hidden flag holds across flushes and answers how many meshes it covers', () => {
    const { si } = arm();
    si.addIdle(1, 'wall', at(1, 0, 0), 0, clean);
    si.flush();
    expect(si.meshes().every((m) => m.visible)).toBe(true);
    expect(si.setHidden(true)).toBe(2);
    si.addIdle(2, 'wall', at(2, 0, 0), 0, clean);
    si.flush();
    expect(si.meshes().every((m) => !m.visible)).toBe(true);
    si.setHidden(false);
    expect(si.meshes().every((m) => m.visible)).toBe(true);
  });

  it('switched off it tears every set down and refuses the type, so the clones take over', () => {
    const { scene, si } = arm();
    si.addIdle(1, 'wall', at(1, 0, 0), 0, clean);
    si.setEnabled(false);
    expect(si.handles('wall')).toBe(false);
    expect(si.handlesWreck('wall')).toBe(false);
    expect(si.hasIdle(1)).toBe(false);
    expect(scene.children.length).toBe(0);
    si.setEnabled(true);
    expect(si.handles('wall')).toBe(true);
  });

  it('dispose removes every mesh from the scene', () => {
    const { scene, si } = arm();
    si.addIdle(1, 'wall', at(1, 0, 0), 0, clean);
    si.addWreck(2, 'wall', at(2, 0, 0), 0);
    expect(scene.children.length).toBe(4);
    si.dispose();
    expect(scene.children.length).toBe(0);
  });
});

// GH-974 LOD1: the zoom band, and the swap at frame level.
describe('lod1Active (the zoom band)', () => {
  // Literals, not the constants under test: the band is 2.0 with 0.05 of headroom.
  it('is the twin below 2.0 and the full art at 2.0 and above, from either state', () => {
    expect(lod1Active(1.0, false)).toBe(true);
    expect(lod1Active(1.999, false)).toBe(true);
    expect(lod1Active(2.0, false)).toBe(false); // the exact boundary: full at zoom >= 2.0
    expect(lod1Active(3.0, false)).toBe(false);
    expect(lod1Active(1.0, true)).toBe(true);
    expect(lod1Active(3.0, true)).toBe(false);
  });

  it('holds the twin through the hysteresis band and releases it at 2.05', () => {
    expect(STRUCTURE_LOD1_BELOW_ZOOM).toBe(2.0);
    expect(STRUCTURE_LOD1_HYSTERESIS).toBe(0.05);
    expect(lod1Active(2.0, true)).toBe(true);
    expect(lod1Active(2.049, true)).toBe(true);
    expect(lod1Active(2.05, true)).toBe(false);
    // And entering is not eased: a zoom held at 2.04 coming from full art stays full.
    expect(lod1Active(2.04, false)).toBe(false);
  });

  it('a zoom oscillating across 2.0 flips at most once per crossing of the band, not per frame', () => {
    let on = false;
    const flips: boolean[] = [];
    for (const z of [2.2, 2.04, 2.01, 2.0, 1.99, 2.0, 2.01, 2.04, 1.99, 2.04, 2.049, 2.05]) {
      const next = lod1Active(z, on);
      if (next !== on) flips.push(next);
      on = next;
    }
    expect(flips).toEqual([true, false]);
  });
});

describe('StructureInstances LOD1 twin', () => {
  const clean = (m: THREE.Mesh): THREE.Material => m.material as THREE.Material;

  /** A twin of `template()`: the same roles, its own (smaller) geometry, and NO material of its own. */
  function twin(): BuildingMeshTemplate {
    const root = new THREE.Group();
    root.scale.setScalar(2);
    const geos: THREE.BufferGeometry[] = [];
    for (const name of ['wall', 'roof']) {
      const g = new THREE.PlaneGeometry(1, 1);
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
      mesh.name = name;
      root.add(mesh);
      geos.push(g);
    }
    return { root, materials: [], geometries: geos };
  }

  function arm(): {
    scene: THREE.Group;
    si: StructureInstances;
    full: BuildingMeshTemplate;
    lod: BuildingMeshTemplate;
    wreck: BuildingMeshTemplate;
  } {
    const scene = new THREE.Group();
    const si = new StructureInstances(scene);
    const full = template();
    const lod = twin();
    const wreck = template();
    si.setIdleTemplate('wall', full);
    si.setWreckTemplate('wall', wreck);
    expect(si.setIdleLod1('wall', lod)).toBe(true);
    return { scene, si, full, lod, wreck };
  }

  /** The geometries of the instanced meshes that are drawn this frame, with their counts. */
  const drawn = (si: StructureInstances): { geo: THREE.BufferGeometry; count: number }[] =>
    si.meshes().filter((m) => m.visible).map((m) => ({ geo: m.geometry, count: m.count }));

  it('draws the twin below 2.0 and the full art from 2.0, the same number of sets either way', () => {
    const { si, full, lod } = arm();
    for (const s of [1, 2, 3]) si.addIdle(s, 'wall', at(s, 0, 0), 0, clean);
    si.setZoom(1.5);
    si.flush();
    const lodGeos = new Set(lod.geometries);
    const fullGeos = new Set(full.geometries);
    expect(drawn(si).length).toBe(2);
    expect(drawn(si).every((d) => lodGeos.has(d.geo) && d.count === 3)).toBe(true);
    si.setZoom(2.05); // past the hysteresis band (2.0 itself holds the twin once it is on)
    si.flush();
    expect(drawn(si).length).toBe(2); // still one draw per template mesh
    expect(drawn(si).every((d) => fullGeos.has(d.geo) && d.count === 3)).toBe(true);
  });

  it('holds the twin at 2.0 once it is on, and lets go at 2.05', () => {
    const { si, lod } = arm();
    si.addIdle(1, 'wall', at(1, 0, 0), 0, clean);
    const lodGeos = new Set(lod.geometries);
    const isTwin = (): boolean => drawn(si).every((d) => lodGeos.has(d.geo));
    si.setZoom(1.9);
    si.flush();
    expect(isTwin()).toBe(true);
    si.setZoom(2.0);
    si.flush();
    expect(isTwin()).toBe(true);
    si.setZoom(2.05);
    si.flush();
    expect(isTwin()).toBe(false);
  });

  it('draws the twin with the FULL art\'s own material, role for role', () => {
    const { si, full } = arm();
    si.addIdle(1, 'wall', at(1, 0, 0), 0, clean);
    const matOf = new Map(full.root.children.map((c) => [c.name, (c as THREE.Mesh).material]));
    const twinSets = si.meshes().filter((m) => !full.geometries.includes(m.geometry) && m.count === 1);
    expect(twinSets.length).toBe(2);
    for (const m of twinSets) expect(full.materials).toContain(m.material);
    // wall -> the wall material, roof -> the roof material: not swapped.
    expect(twinSets.map((m) => m.material).sort()).toEqual([matOf.get('wall'), matOf.get('roof')].sort());
  });

  it('a scarred tile and a wreck keep the full geometry, and a tile healed back rejoins the twin', () => {
    const { si, full, lod, wreck } = arm();
    si.addIdle(1, 'wall', at(1, 0, 0), 0, clean);
    si.addIdle(2, 'wall', at(2, 0, 0), 0, clean);
    si.setIdleState(2, 3, clean);
    si.addIdle(3, 'wall', at(3, 0, 0), 0, clean);
    si.removeIdle(3);
    si.addWreck(3, 'wall', at(3, 0, 0), 0);
    si.setZoom(1.0);
    si.flush();
    const count = (geos: readonly THREE.BufferGeometry[]): number =>
      drawn(si).filter((d) => geos.includes(d.geo)).reduce((n, d) => n + d.count, 0);
    // The twin carries the one clean tile (per mesh: x2 meshes); the scarred tile and the wreck are drawn full.
    expect(count(lod.geometries)).toBe(2);
    expect(count(full.geometries)).toBe(2); // the scarred tile, one per mesh
    expect(count(wreck.geometries)).toBe(2); // the wreck, one per mesh
    si.setIdleState(2, 0, clean);
    si.flush();
    expect(count(lod.geometries)).toBe(4);
    expect(count(full.geometries)).toBe(0);
  });

  it('a destroyed or removed tile leaves the twin too', () => {
    const { si, lod } = arm();
    si.addIdle(1, 'wall', at(1, 0, 0), 0, clean);
    si.addIdle(2, 'wall', at(2, 0, 0), 0, clean);
    si.removeIdle(1);
    si.setZoom(1.0);
    si.flush();
    const lodCounts = si.meshes().filter((m) => lod.geometries.includes(m.geometry)).map((m) => m.count);
    expect(lodCounts).toEqual([1, 1]);
  });

  it('refuses a twin with a role the full art lacks, and draws full art at every zoom', () => {
    const { si } = arm();
    const odd = twin();
    odd.root.children[0].name = 'cupola';
    expect(si.setIdleLod1('wall', odd)).toBe(false);
    const none = new StructureInstances(new THREE.Group());
    expect(none.setIdleLod1('wall', twin())).toBe(false); // no standing template at all
  });

  /** A one-mesh twin (role `wall`, as the shipped wall_lod1): the roof and body joined. */
  function joinedTwin(name = 'wall'): BuildingMeshTemplate {
    const root = new THREE.Group();
    root.scale.setScalar(2);
    const g = new THREE.PlaneGeometry(1, 1);
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    mesh.name = name;
    root.add(mesh);
    return { root, materials: [], geometries: [g] };
  }

  it('a one-mesh twin pairs to the full art when every full part shares one material, and draws one set per chunk', () => {
    const scene = new THREE.Group();
    const si = new StructureInstances(scene);
    const full = template();
    const shared = new THREE.MeshStandardMaterial();
    full.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = shared; });
    si.setIdleTemplate('wall', full);
    const lod = joinedTwin('cap'); // no role match at all: only the shared material pairs it
    expect(si.setIdleLod1('wall', lod)).toBe(true);
    si.addIdle(1, 'wall', at(1, 0, 0), 0, clean);
    si.setZoom(1.0);
    si.flush();
    const twinDraws = si.meshes().filter((m) => m.visible && lod.geometries.includes(m.geometry));
    expect(twinDraws.length).toBe(1); // one draw, where the two-part twin cost two
    expect(twinDraws[0].material).toBe(shared);
  });

  it('refuses a one-mesh twin when the full parts carry different materials', () => {
    const si = new StructureInstances(new THREE.Group());
    si.setIdleTemplate('wall', template()); // wall and roof have distinct materials
    expect(si.setIdleLod1('wall', joinedTwin('cap'))).toBe(false);
    expect(si.hasLod1('wall')).toBe(false);
  });

  it('the A/B switch holds: with the twin disabled, full art is drawn at every zoom, every frame', () => {
    const { si, full } = arm();
    si.addIdle(1, 'wall', at(1, 0, 0), 0, clean);
    si.setLod1Enabled(false);
    for (const z of [0.5, 1.0, 1.9]) {
      si.setZoom(z);
      si.flush();
      expect(drawn(si).every((d) => full.geometries.includes(d.geo)), `zoom ${z}`).toBe(true);
    }
    si.setLod1Enabled(true);
    si.setZoom(1.0);
    si.flush();
    expect(drawn(si).every((d) => full.geometries.includes(d.geo))).toBe(false);
  });

  it('a type with no twin is untouched by the zoom', () => {
    const scene = new THREE.Group();
    const si = new StructureInstances(scene);
    const full = template();
    si.setIdleTemplate('fence', full);
    si.addIdle(1, 'fence', at(1, 0, 0), 0, clean);
    si.setZoom(0.5);
    si.flush();
    expect(drawn(si).length).toBe(2);
    expect(si.hasLod1('fence')).toBe(false);
  });

  it('dispose and a template reload tear the twin down with the rest', () => {
    const { scene, si, full } = arm();
    si.addIdle(1, 'wall', at(1, 0, 0), 0, clean);
    expect(scene.children.length).toBe(4);
    si.setIdleTemplate('wall', full); // a reload drops the old twin with the old sets
    expect(si.hasLod1('wall')).toBe(false);
    expect(scene.children.length).toBe(0);
    expect(si.setIdleLod1('wall', twin())).toBe(true);
    si.addIdle(1, 'wall', at(1, 0, 0), 0, clean);
    si.dispose();
    expect(scene.children.length).toBe(0);
  });
});

describe('StructureInstances clone-drawn buildings (GH-2030)', () => {
  const clean = (m: THREE.Mesh): THREE.Material => m.material as THREE.Material;

  /** A twin that ships its OWN material (the house's 512 px bake): distinct from the full art's, role for role. */
  function ownTwin(): { tpl: BuildingMeshTemplate; mat: THREE.MeshStandardMaterial } {
    const root = new THREE.Group();
    root.scale.setScalar(2);
    const mat = new THREE.MeshStandardMaterial({ color: 0x00ff00 });
    const geos: THREE.BufferGeometry[] = [];
    for (const name of ['wall', 'roof']) {
      const g = new THREE.PlaneGeometry(1, 1);
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = name;
      root.add(mesh);
      geos.push(g);
    }
    return { tpl: { root, materials: [mat], geometries: geos }, mat };
  }

  it('the building chunk is 32 tiles on every map, and a wall keeps its own edge', () => {
    expect(STRUCTURE_CHUNK_TILES_BUILDING).toBe(32);
    const scene = new THREE.Group();
    const si = new StructureInstances(scene, STRUCTURE_CHUNK_TILES);
    si.setIdleTemplate('wall', template());
    si.setIdleTemplate('house', template(), STRUCTURE_CHUNK_TILES_BUILDING);
    // x = 20 is chunk 1 on a 16-tile edge and chunk 0 on a 32-tile edge.
    si.addIdle(1, 'wall', at(20, 0, 1), 0, clean);
    si.addIdle(2, 'house', at(20, 0, 1), 0, clean);
    si.addIdle(3, 'house', at(40, 0, 1), 0, clean);
    expect(si.idleSetKeys('wall')).toEqual(['0|1|0']);
    expect(si.idleSetKeys('house')).toEqual(['0|0|0', '0|1|0']);
  });

  it("a wreck lands in its type's own chunk edge, and a wreck template registered later does not reset it", () => {
    const scene = new THREE.Group();
    const si = new StructureInstances(scene, STRUCTURE_CHUNK_TILES);
    si.setIdleTemplate('house', template(), STRUCTURE_CHUNK_TILES_BUILDING);
    si.setWreckTemplate('house', template()); // arrives later, with no edge of its own
    // x = 10 and x = 20 share a 32-tile chunk and are two on a 16-tile edge: two template meshes, so 2 sets, not 4.
    si.addWreck(1, 'house', at(10, 0, 1), 0);
    si.addWreck(2, 'house', at(20, 0, 1), 0);
    expect(si.meshes().filter((m) => m.count > 0)).toHaveLength(2);
    // The settle re-places a wreck in the chunk it stands in, and a removal finds it there.
    si.setWreckRoot(2, at(20, 1, 1));
    expect(si.meshes().filter((m) => m.count > 0)).toHaveLength(2);
    expect(si.removeWreck(1)).toBe(true);
    expect(si.removeWreck(2)).toBe(true);
    expect(si.meshes().every((m) => m.count === 0)).toBe(true);
  });

  it('draws an own-material twin with ITS material, not the full mesh\'s, and still only below 2.0', () => {
    const scene = new THREE.Group();
    const si = new StructureInstances(scene);
    const full = template();
    const { tpl, mat } = ownTwin();
    si.setIdleTemplate('house', full, STRUCTURE_CHUNK_TILES_BUILDING);
    expect(si.setIdleLod1('house', tpl, true)).toBe(true);
    si.addIdle(1, 'house', at(1, 0, 1), 0, clean);
    const fullMaterials = new Set(full.materials);
    const twinSets = si.meshes().filter((m) => m.material === mat);
    expect(twinSets, 'one twin set a twin mesh, in the twin\'s own material').toHaveLength(2);
    expect(si.meshes().filter((m) => fullMaterials.has(m.material as THREE.Material))).toHaveLength(2);
    si.setZoom(1.5);
    si.flush();
    expect(si.meshes().filter((m) => m.visible).every((m) => m.material === mat)).toBe(true);
    si.setZoom(2.5);
    si.flush();
    expect(si.meshes().filter((m) => m.visible).every((m) => m.material !== mat)).toBe(true);
  });

  it('an own-material twin keeps its template\'s geometry and material: tearing the sets down disposes neither', () => {
    const scene = new THREE.Group();
    const si = new StructureInstances(scene);
    const { tpl, mat } = ownTwin();
    si.setIdleTemplate('house', template(), STRUCTURE_CHUNK_TILES_BUILDING);
    si.setIdleLod1('house', tpl, true);
    si.addIdle(1, 'house', at(1, 0, 1), 0, clean);
    let disposed = 0;
    for (const g of tpl.geometries) g.addEventListener('dispose', () => disposed++);
    mat.addEventListener('dispose', () => disposed++);
    si.dropIdle('house');
    si.dispose();
    expect(disposed, 'the template still owns what it loaded').toBe(0);
  });

  it('a scarred tile keeps full art, and a healed one rejoins the own-material twin', () => {
    const scene = new THREE.Group();
    const si = new StructureInstances(scene);
    const { tpl, mat } = ownTwin();
    si.setIdleTemplate('house', template(), STRUCTURE_CHUNK_TILES_BUILDING);
    si.setIdleLod1('house', tpl, true);
    const scar = new THREE.MeshStandardMaterial({ color: 0x101010 });
    si.addIdle(1, 'house', at(1, 0, 1), 0, clean);
    si.setIdleState(1, 3, () => scar);
    si.setZoom(1.5);
    si.flush();
    expect(si.meshes().filter((m) => m.visible && m.count > 0).every((m) => m.material === scar)).toBe(true);
    si.setIdleState(1, 0, clean);
    si.flush();
    expect(si.meshes().filter((m) => m.visible && m.count > 0).every((m) => m.material === mat)).toBe(true);
  });

  it('idleIds lists the structures standing instanced of a type, through add, remove, scar, drop and the switch', () => {
    const scene = new THREE.Group();
    const si = new StructureInstances(scene);
    si.setIdleTemplate('house', template(), STRUCTURE_CHUNK_TILES_BUILDING);
    si.setIdleTemplate('shanty', template(), STRUCTURE_CHUNK_TILES_BUILDING);
    si.addIdle(1, 'house', at(1, 0, 1), 0, clean);
    si.addIdle(2, 'house', at(2, 0, 1), 0, clean);
    si.addIdle(3, 'shanty', at(3, 0, 1), 0, clean);
    expect([...si.idleIds('house')].sort()).toEqual([1, 2]);
    expect([...si.idleIds('shanty')]).toEqual([3]);
    si.setIdleState(1, 3, clean);
    expect([...si.idleIds('house')].sort(), 'a scarred tile is still standing instanced').toEqual([1, 2]);
    si.removeIdle(2);
    expect([...si.idleIds('house')]).toEqual([1]);
    si.dropIdle('house');
    expect([...si.idleIds('house')]).toEqual([]);
    expect([...si.idleIds('shanty')]).toEqual([3]);
    si.setEnabled(false);
    expect([...si.idleIds('shanty')]).toEqual([]);
    expect([...si.idleIds('nothing')]).toEqual([]);
  });

  // GH-3168: a type's full art can be HELD: its twin draws in its place, whatever the zoom or the scar state, until the caller
  // lets go (the renderer holds it while the full art's own picture goes to the graphics card in tiles).
  function heldHouse() {
    const scene = new THREE.Group();
    const si = new StructureInstances(scene);
    const full = template();
    const { tpl, mat } = ownTwin();
    si.setIdleTemplate('house', full, STRUCTURE_CHUNK_TILES_BUILDING);
    si.setIdleLod1('house', tpl, true);
    const scar = new THREE.MeshStandardMaterial({ color: 0x101010 });
    si.addIdle(1, 'house', at(1, 0, 1), 0, clean);
    si.addIdle(2, 'house', at(2, 0, 1), 0, clean);
    const drawn = (): THREE.InstancedMesh[] => si.meshes().filter((m) => m.visible && m.count > 0);
    return { si, mat, scar, drawn };
  }

  it('GH-3168: a held type draws its twin for every tile, zoomed in and scarred alike, and nothing of its full art', () => {
    const { si, mat, scar, drawn } = heldHouse();
    si.setFullHeld('house', true);
    expect(si.fullHeld('house')).toBe(true);
    si.setIdleState(1, 3, () => scar); // the first hit
    si.setZoom(2.5); // and the camera zoomed right in
    si.flush();
    // Red before this: the scarred tile drew in its scar set and the clean one in full art (both with the full picture).
    expect(drawn().every((m) => m.material === mat)).toBe(true);
    expect(drawn().map((m) => m.count), 'both tiles, in each of the twin\'s two meshes').toEqual([2, 2]);
  });

  it('GH-3168: letting go puts each tile where it belongs: the scarred one in its scar set, the clean one by the zoom', () => {
    const { si, mat, scar, drawn } = heldHouse();
    si.setFullHeld('house', true);
    si.setIdleState(1, 3, () => scar);
    si.setZoom(1.5);
    si.flush();
    si.setFullHeld('house', false);
    expect(si.fullHeld('house')).toBe(false);
    si.flush();
    expect(drawn().filter((m) => m.material === scar).map((m) => m.count), 'tile 1, full art, scarred').toEqual([1, 1]);
    expect(drawn().filter((m) => m.material === mat).map((m) => m.count), 'tile 2 alone in the twin').toEqual([1, 1]);
    expect(drawn().every((m) => m.material === scar || m.material === mat)).toBe(true);
  });

  it('GH-3168: a held tile that is scarred and then removed leaves the twin with the rest', () => {
    const { si, mat, scar, drawn } = heldHouse();
    si.setFullHeld('house', true);
    si.setIdleState(1, 3, () => scar);
    expect(si.removeIdle(1)).toBe(true);
    si.setZoom(1.5);
    si.flush();
    expect(drawn().every((m) => m.material === mat)).toBe(true);
    expect(drawn().map((m) => m.count)).toEqual([1, 1]);
    // And a tile healed while held is in the twin once, not twice.
    si.setIdleState(2, 3, () => scar);
    si.setIdleState(2, 0, clean);
    si.flush();
    expect(drawn().map((m) => m.count)).toEqual([1, 1]);
  });

  it('GH-3168: a hold on a type with no twin hides nothing, and a template reload ends the hold', () => {
    const scene = new THREE.Group();
    const si = new StructureInstances(scene);
    si.setIdleTemplate('house', template(), STRUCTURE_CHUNK_TILES_BUILDING);
    si.addIdle(1, 'house', at(1, 0, 1), 0, clean);
    si.setFullHeld('house', true);
    si.setZoom(1.5);
    si.flush();
    expect(si.meshes().filter((m) => m.visible && m.count > 0)).toHaveLength(2);
    si.dropIdle('house');
    expect(si.fullHeld('house')).toBe(false);
  });
});

describe('stateOfKey', () => {
  it('reads the scar state out of a set key, for every state and chunk', () => {
    expect(stateOfKey('0|3|4')).toBe(0);
    expect(stateOfKey('5|0|12')).toBe(5);
    expect(stateOfKey('10|1|1')).toBe(10);
  });
});
