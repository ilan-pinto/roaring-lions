/**
 * GH-2099 (Performance C2c): the RIGID parts of the living vehicles, drawn INSTANCED.
 *
 * Why. A living vehicle is a clone of its template: every part (hull, turret, gun, skirts, kit) a `THREE.Mesh` of its own, and each is
 * three draw calls (the sun's depth pass, the AO normal pre-pass, the colour pass). Vehicles were 1,412 of the 3,297 calls of the 300-unit
 * census frame, 43% of the figure, though a type's vehicles draw the SAME geometry with the SAME material and differ only in a matrix.
 *
 * What it does. The clone keeps everything it had: the node tree, the turret pivot, the mixer, the team variant, the damage scar, the
 * bent gun. Those are the per-entity STATE, and nothing in it changes. What changes is who DRAWS: a part whose material is shared
 * (not a per-entity running-gear clone) is hidden on the clone (`mesh.visible = false`) and its WORLD matrix, read after the frame's
 * last write to the node tree, is pushed into the instanced set keyed by the part's CURRENT (geometry, material). So the swaps the
 * other modules make on the clone (`applyTeam`, `applyVehicleDamageBand`, `applyGunOut`, a debug tint) move a part from one set to
 * another with no code of ours: the key is read every frame, never remembered.
 *
 * What stays a clone, by design:
 *  - a part whose geometry carries running gear, once it is BOUND (`bindRunningGear`: a per-entity material clone and per-entity
 *    wheel/track uniforms). A parked hull is still shared and still instanced; it leaves the set the frame it first moves. Per-instance
 *    wheel uniforms are the follow-up that would take the hull too;
 *  - a mesh added after instantiation (the gun-out scorch shell), and every silhouette (one merged mesh a unit, the outline);
 *  - the death root: a dying hull is handed back whole (`releaseVehicleParts`) and fades as a clone, exactly as before.
 *
 * Culling is the WHOLE set's bounding sphere (as `StructureInstances`); the sphere is rebuilt from the frame's matrices, so a set none
 * of whose vehicles is in view costs nothing and a set with one in view draws its off-screen siblings' vertices (a few thousand
 * triangles each, no fill). A fogged or `units`-hidden hull (`root.visible` false) is not pushed at all.
 *
 * A part that carries a child (the gun-out char shell hangs on the barrel, `gun-out.ts`) stays on the clone while the child is there:
 * three skips the children of an invisible object, so hiding the part to draw it as an instance would hide the child with it.
 *
 * Presentation only: nothing here reads or writes sim state.
 */
import * as THREE from 'three';
import type { VehicleMeshEntity } from './mesh-vehicle';
import { runningGearBinding } from './running-gear-binding';
import { hasRunningGear } from './running-gear-material';
import { isSilhouette } from './silhouette';

/** One mesh of a living vehicle that may be drawn through an instanced set. */
export interface VehiclePart {
  readonly mesh: THREE.Mesh;
  /** Its geometry carries the running-gear attributes: it leaves the set once the entity's gear is bound. */
  readonly gear: boolean;
  /** `mesh.visible` as the template left it: what the part goes back to when it is not drawn through a set. */
  readonly baseVisible: boolean;
}

const partsByEntity = new WeakMap<VehicleMeshEntity, readonly VehiclePart[]>();
/** The recorded parts by mesh, so a part can ask whether a child of it is another part (and which). */
const partOfMesh = new WeakMap<THREE.Object3D, VehiclePart>();

/** The recorded parts of `entity` (none if it was never collected). */
export function vehiclePartsOf(entity: VehicleMeshEntity): readonly VehiclePart[] {
  return partsByEntity.get(entity) ?? NO_PARTS;
}
const NO_PARTS: readonly VehiclePart[] = [];

/**
 * Records the meshes of `entity`'s LIVE nodes (never the death root) that an instanced set may draw: a plain `Mesh` with one material.
 * Called once, right after `instantiateVehicleMesh` and before anything adds a child (silhouette, scorch shell).
 */
export function collectVehicleParts(entity: VehicleMeshEntity): readonly VehiclePart[] {
  const parts: VehiclePart[] = [];
  for (const top of entity.liveTop) {
    top.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh !== true || (mesh as THREE.SkinnedMesh).isSkinnedMesh === true || Array.isArray(mesh.material) || isSilhouette(mesh)) return;
      const part: VehiclePart = { mesh, gear: hasRunningGear(mesh.geometry), baseVisible: mesh.visible };
      partOfMesh.set(mesh, part);
      parts.push(part);
    });
  }
  partsByEntity.set(entity, parts);
  return parts;
}

/**
 * A part the clone still draws itself:
 *  - a part whose geometry carries running gear once the entity's gear is bound (a per-entity material clone and per-entity uniforms);
 *  - a part with a visible CHILD the clone must draw: a child that is not a recorded part (the gun-out scorch shell on a barrel, added
 *    after collection), or a recorded part that is itself clone-drawn. Three does not draw the children of an invisible object, so
 *    hiding the parent to draw it through a set would hide the child with it. The child leaves when its own state does
 *    (`applyGunOut` removes the shell) and the part is instanced again that frame.
 */
function drawnByClone(part: VehiclePart, gearBound: boolean): boolean {
  if (part.gear && gearBound) return true;
  const children = part.mesh.children;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (!child.visible) continue;
    const recorded = partOfMesh.get(child);
    if (recorded === undefined || (recorded.gear && gearBound)) return true;
  }
  return false;
}

/**
 * Hands every part back to the clone's own draw (a dying hull, a reloaded template, a torn-down renderer): `visible` as the template
 * authored it. Safe on an entity that was never collected.
 */
export function releaseVehicleParts(entity: VehicleMeshEntity): void {
  for (const p of vehiclePartsOf(entity)) p.mesh.visible = p.baseVisible;
}

/** Instances a set starts with; it doubles when a frame needs more. */
const FIRST_CAPACITY = 8;

class PartSet {
  mesh: THREE.InstancedMesh;
  n = 0;
  private capacity: number;

  constructor(
    private readonly geometry: THREE.BufferGeometry,
    private readonly material: THREE.Material,
    private readonly template: THREE.Mesh,
    private readonly scene: THREE.Object3D,
    private readonly onNew: (mesh: THREE.InstancedMesh) => void
  ) {
    this.capacity = FIRST_CAPACITY;
    this.mesh = this.build();
    this.scene.add(this.mesh);
    this.onNew(this.mesh);
  }

  private build(): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, this.capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.name = `vehicle-part:${this.template.name || 'mesh'}`;
    mesh.count = 0;
    // What the clone it replaces was: the template's own flags, so the set casts and receives exactly as its members did.
    mesh.castShadow = this.template.castShadow;
    mesh.receiveShadow = this.template.receiveShadow;
    mesh.renderOrder = this.template.renderOrder;
    mesh.userData = { ...(this.template.userData as Record<string, unknown>) };
    // A set never moves as a whole: its instances carry the world matrices.
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.visible = false;
    return mesh;
  }

  push(world: THREE.Matrix4): void {
    if (this.n >= this.capacity) this.grow();
    this.mesh.setMatrixAt(this.n++, world);
  }

  private grow(): void {
    const old = this.mesh;
    this.capacity *= 2;
    const next = this.build();
    (next.instanceMatrix.array as Float32Array).set((old.instanceMatrix.array as Float32Array).subarray(0, this.n * 16));
    this.scene.remove(old);
    old.dispose();
    this.mesh = next;
    this.scene.add(next);
    this.onNew(next);
  }

  /** Publishes this frame's `n`: the draw count, the upload, the culling sphere, the visibility. */
  flush(hidden: boolean): void {
    this.mesh.count = this.n;
    if (this.n > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      // Rebuilt lazily from this frame's matrices, once the renderer asks for it.
      this.mesh.boundingSphere = null;
    }
    this.mesh.visible = !hidden && this.n > 0;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.dispose();
    this.n = 0;
  }
}

/**
 * The instanced draw of the rigid parts of every living vehicle, one `InstancedMesh` per distinct (geometry, material), re-packed every
 * frame: `begin()`, `push` once per drawn part (through `syncVehicleParts`), `end()`.
 */
export class VehicleInstances {
  private readonly sets = new Map<THREE.BufferGeometry, Map<THREE.Material, PartSet>>();
  private hidden = false;
  private enabled = true;

  constructor(
    private readonly scene: THREE.Object3D,
    /** Called with each new `InstancedMesh`: the node path adopts its material's twin. */
    private readonly onNew: (mesh: THREE.InstancedMesh) => void = () => undefined
  ) {}

  /** The A/B switch: off, every part draws on its clone, as before this slice. */
  get isEnabled(): boolean {
    return this.enabled;
  }
  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  /** The `units` debug layer and the ground photograph: hides every set without touching the clones. */
  setHidden(hidden: boolean): number {
    this.hidden = hidden;
    let n = 0;
    for (const byMaterial of this.sets.values()) {
      for (const set of byMaterial.values()) {
        set.mesh.visible = !hidden && set.n > 0;
        n++;
      }
    }
    return n;
  }

  begin(): void {
    for (const byMaterial of this.sets.values()) for (const set of byMaterial.values()) set.n = 0;
  }

  push(source: THREE.Mesh, world: THREE.Matrix4): void {
    const geometry = source.geometry;
    const material = source.material as THREE.Material;
    let byMaterial = this.sets.get(geometry);
    if (byMaterial === undefined) this.sets.set(geometry, (byMaterial = new Map()));
    let set = byMaterial.get(material);
    if (set === undefined) byMaterial.set(material, (set = new PartSet(geometry, material, source, this.scene, this.onNew)));
    set.push(world);
  }

  end(): void {
    for (const byMaterial of this.sets.values()) for (const set of byMaterial.values()) set.flush(this.hidden);
  }

  /** Drops every set over `geometries` (a reloaded template: its geometry is about to be disposed). */
  dropGeometries(geometries: Iterable<THREE.BufferGeometry>): void {
    for (const g of geometries) {
      const byMaterial = this.sets.get(g);
      if (byMaterial === undefined) continue;
      for (const set of byMaterial.values()) set.dispose();
      this.sets.delete(g);
    }
  }

  /** Every set's mesh (the memory inventory and the census name them). */
  meshes(): THREE.InstancedMesh[] {
    const out: THREE.InstancedMesh[] = [];
    for (const byMaterial of this.sets.values()) for (const set of byMaterial.values()) out.push(set.mesh);
    return out;
  }

  /** Instances drawn this frame, summed over the sets. */
  get drawnInstances(): number {
    let n = 0;
    for (const byMaterial of this.sets.values()) for (const set of byMaterial.values()) n += set.n;
    return n;
  }

  /** Sets that drew at least one instance this frame (one call each in every pass). */
  get liveSets(): number {
    let n = 0;
    for (const byMaterial of this.sets.values()) for (const set of byMaterial.values()) if (set.n > 0) n++;
    return n;
  }

  dispose(): void {
    for (const byMaterial of this.sets.values()) for (const set of byMaterial.values()) set.dispose();
    this.sets.clear();
  }
}

/**
 * One living entity's parts for this frame, after the frame's last write to its node tree (the root pose, the turret pivot, the mixer):
 * a part with a shared material is pushed into its set and hidden on the clone; a part the clone must draw (a bound running-gear hull,
 * or any part while the switch is off) is shown on the clone. A hull the fog or the `units` layer hides pushes nothing, and its clone
 * parts are hidden with it (`root.visible`). Returns how many parts went through a set.
 */
export function syncVehicleParts(entity: VehicleMeshEntity, instances: VehicleInstances): number {
  const parts = vehiclePartsOf(entity);
  if (parts.length === 0) return 0;
  const gearBound = runningGearBinding(entity) !== undefined;
  const drawn = entity.root.visible;
  const through = instances.isEnabled;
  let pushed = 0;
  let matricesFresh = false;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const mesh = part.mesh;
    if (!through || drawnByClone(part, gearBound)) {
      mesh.visible = part.baseVisible;
      continue;
    }
    mesh.visible = false;
    if (!drawn || !part.baseVisible) continue;
    if (!matricesFresh) {
      // The scene's own pass runs later in the frame and recomputes these; ours is for the instance matrices alone.
      entity.root.updateMatrixWorld(true);
      matricesFresh = true;
    }
    instances.push(mesh, mesh.matrixWorld);
    pushed++;
  }
  return pushed;
}
