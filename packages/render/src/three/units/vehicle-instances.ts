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
 * Moving hulls (GH-2099 follow-up). A parked hull is in a plain set. The frame it first moves, its gear parts (geometry tagged
 * `_rl_wheel`/`_rl_track`) are pushed to a GEAR set instead: one `InstancedMesh` per (geometry, current material) whose material is a
 * clone drawing the wheels and tread from ONE ROW of a shared RGBA32F state table (`GearStateTable`, `RG_STATE_TEXELS` wide), read by
 * the instance index (`running-gear-material.ts`, `runningGearInstancedMaterial`). The clone-per-vehicle that the uniform path needed
 * (three re-uploads a material's uniforms only on a material change) becomes one clone per SET. A scar band is a different current
 * material, so a scarred moving hull is its own set, with no write into a per-entity clone.
 *
 * What stays a clone, by design:
 *  - a part whose geometry carries running gear, once it is BOUND (`bindRunningGear`: a per-entity material clone and per-entity
 *    wheel/track uniforms). With instancing ON nothing binds (the renderer binds only while the switch is off): a hull that has moved
 *    is drawn by a GEAR set instead (below), so this case is the switch-off A/B and a hull bound before the switch went on;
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
import { hasRunningGear, runningGearInstancedMaterial, type RunningGearInstancedUniforms } from './running-gear-material';
import { RG_MATRIX_TEXEL, RG_STATE_FLOATS, RG_STATE_TEXELS, writeGearRow, type RunningGearSpec, type RunningGearState } from './running-gear';
import { isSilhouette } from './silhouette';
import { legacyOf, recordLegacyBase } from '../twin-identity';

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
 * GH-2182: whether a running-gear part of `entity` has to stay on the CLONE because of a visible child it cannot draw through a set (the
 * reason in `drawnByClone`, with the gear NOT bound). A part kept there with its gear unbound draws the template's shared material: the
 * wheels would stand frozen while the hull moves. The renderer binds such a hull's gear per entity, as it does with instancing off, so
 * the clone's own wheels turn; `drawnByClone` then keeps every gear part of that hull on the clone. None ships today (no gear part
 * carries a child), which is why this is a guard and not a path.
 */
export function vehicleKeepsGearOnClone(entity: VehicleMeshEntity): boolean {
  for (const part of vehiclePartsOf(entity)) if (part.gear && drawnByClone(part, false)) return true;
  return false;
}

/** GH-3100: the meshes of `entity`'s gear parts, in collection order: what a moving hull sends to a gear set (`syncVehicleParts`). */
export function gearPartsOf(entity: VehicleMeshEntity): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  for (const part of vehiclePartsOf(entity)) if (part.gear) out.push(part.mesh);
  return out;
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

/**
 * The gear state of every moving instance of one frame: one row of `RG_STATE_TEXELS` RGBA32F texels each, rebuilt every frame from the
 * sets' staging arrays (`allocate`). One texture for the whole renderer, so no per-set texture binding is needed on either backend; its
 * `uniform` object is shared by every gear clone and its `value` follows the texture when it grows.
 */
class GearStateTable {
  /** ONE texture object for the life of the renderer (its `value` never changes), so neither backend rebinds anything: growth replaces its IMAGE. */
  private readonly texture: THREE.DataTexture;
  readonly uniform: { value: THREE.Texture | null };
  rows = 0;
  private capacity = 16;
  private data: Float32Array;

  constructor() {
    this.data = new Float32Array(this.capacity * RG_STATE_FLOATS);
    this.texture = new THREE.DataTexture(this.data, RG_STATE_TEXELS, this.capacity, THREE.RGBAFormat, THREE.FloatType);
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.name = 'vehicle-gear-state';
    this.uniform = { value: this.texture };
  }

  /** Texture rows. */
  get height(): number {
    return this.capacity;
  }

  get image(): THREE.DataTexture {
    return this.texture;
  }

  /** Reserves `rows` rows for this frame, growing the texture when it is too small (the old rows are not kept: every row is rewritten). */
  allocate(rows: number): void {
    this.rows = rows;
    if (rows <= this.capacity) return;
    let cap = this.capacity * 2;
    while (cap < rows) cap *= 2;
    this.capacity = cap;
    this.data = new Float32Array(cap * RG_STATE_FLOATS);
    // A texture's storage is fixed at its first upload on both backends: release it, then give the same object its larger image.
    this.texture.dispose();
    this.texture.image = { data: this.data, width: RG_STATE_TEXELS, height: cap };
  }

  write(base: number, from: Float32Array, rows: number): void {
    this.data.set(from.subarray(0, rows * RG_STATE_FLOATS), base * RG_STATE_FLOATS);
  }

  /** The frame's upload: only when a row was written. */
  publish(): void {
    if (this.rows > 0) this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
    this.rows = 0;
  }
}

/** What a gear set needs: the type's spec and the shared table. */
interface GearSetSpec {
  readonly spec: RunningGearSpec;
  readonly table: GearStateTable;
}

class PartSet {
  mesh: THREE.InstancedMesh;
  n = 0;
  private capacity: number;
  /** A gear set's own material clone and its uniforms (null for a plain set, which draws the source's shared material). */
  private readonly gearMaterial: THREE.Material | null;
  private readonly gearUniforms: RunningGearInstancedUniforms | null;
  /** A gear set's per-instance state rows, `RG_STATE_FLOATS` each, in instance order. */
  private stage: Float32Array;

  constructor(
    private readonly geometry: THREE.BufferGeometry,
    private readonly material: THREE.Material,
    private readonly template: THREE.Mesh,
    private readonly scene: THREE.Object3D,
    private readonly onNew: (mesh: THREE.InstancedMesh) => void,
    private readonly gear: GearSetSpec | null = null
  ) {
    this.capacity = FIRST_CAPACITY;
    if (gear !== null) {
      // The clone is cut from the LEGACY material (on a node boot `material` is the twin) and shares its node twin with every other set of it.
      const original = legacyOf(material, template);
      const made = runningGearInstancedMaterial(original, gear.spec, gear.table.uniform);
      recordLegacyBase(made.material, original);
      this.gearMaterial = made.material;
      this.gearUniforms = made.uniforms;
      this.stage = new Float32Array(this.capacity * RG_STATE_FLOATS);
    } else {
      this.gearMaterial = null;
      this.gearUniforms = null;
      this.stage = new Float32Array(0);
    }
    this.mesh = this.build();
    this.scene.add(this.mesh);
    this.onNew(this.mesh);
  }

  private build(): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.gearMaterial ?? this.material, this.capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.name = `vehicle-part:${this.template.name || 'mesh'}${this.gear !== null ? ':gear' : ''}`;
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

  push(world: THREE.Matrix4, row?: Float32Array): void {
    if (this.n >= this.capacity) this.grow();
    if (row !== undefined) {
      const at = this.n * RG_STATE_FLOATS;
      this.stage.set(row, at);
      // The instance matrix's 3x3, column by column (`RG_STATE_TEXELS`): what the node twin carries a wheel's displacement through.
      const e = world.elements;
      for (let c = 0; c < 3; c++) {
        const o = at + (RG_MATRIX_TEXEL + c) * 4;
        this.stage[o] = e[c * 4];
        this.stage[o + 1] = e[c * 4 + 1];
        this.stage[o + 2] = e[c * 4 + 2];
        this.stage[o + 3] = 0;
      }
    }
    this.mesh.setMatrixAt(this.n++, world);
  }

  private grow(): void {
    const old = this.mesh;
    this.capacity *= 2;
    const next = this.build();
    (next.instanceMatrix.array as Float32Array).set((old.instanceMatrix.array as Float32Array).subarray(0, this.n * 16));
    if (this.gear !== null) {
      const staged = new Float32Array(this.capacity * RG_STATE_FLOATS);
      staged.set(this.stage.subarray(0, this.n * RG_STATE_FLOATS));
      this.stage = staged;
    }
    this.scene.remove(old);
    old.dispose();
    this.mesh = next;
    this.scene.add(next);
    this.onNew(next);
  }

  /** This frame's state rows (a gear set), for the table to copy. */
  get stagedRows(): Float32Array {
    return this.stage;
  }

  /** The table row this set's instance 0 reads (a gear set). */
  setRowBase(base: number): void {
    if (this.gearUniforms !== null) this.gearUniforms.uRgRowBase.value = base;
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
    this.gearMaterial?.dispose();
    this.n = 0;
  }
}

/**
 * The instanced draw of the rigid parts of every living vehicle, one `InstancedMesh` per distinct (geometry, material), re-packed every
 * frame: `begin()`, `push` once per drawn part (through `syncVehicleParts`), `end()`.
 */
export class VehicleInstances {
  private readonly sets = new Map<THREE.BufferGeometry, Map<THREE.Material, PartSet>>();
  /** The gear sets: a moving hull's gear parts, one set per (geometry, current material), a different kind of draw from `sets`. */
  private readonly gearSets = new Map<THREE.BufferGeometry, Map<THREE.Material, PartSet>>();
  private readonly table = new GearStateTable();
  private hidden = false;
  private enabled = true;
  /** One entity's row, written once and copied into each gear part it pushes this frame. */
  private readonly rowScratch = new Float32Array(RG_STATE_FLOATS);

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

  /** The state table's texture (one object for the renderer's life) and its height. */
  get gearStateTexture(): THREE.DataTexture {
    return this.table.image;
  }
  get gearStateHeight(): number {
    return this.table.height;
  }

  private forEachSet(fn: (set: PartSet) => void): void {
    for (const byMaterial of this.sets.values()) for (const set of byMaterial.values()) fn(set);
    for (const byMaterial of this.gearSets.values()) for (const set of byMaterial.values()) fn(set);
  }

  /** The `units` debug layer and the ground photograph: hides every set without touching the clones. */
  setHidden(hidden: boolean): number {
    this.hidden = hidden;
    let n = 0;
    this.forEachSet((set) => {
      set.mesh.visible = !hidden && set.n > 0;
      n++;
    });
    return n;
  }

  begin(): void {
    this.forEachSet((set) => {
      set.n = 0;
    });
  }

  push(source: THREE.Mesh, world: THREE.Matrix4): void {
    this.setFor(this.sets, source, null).push(world);
  }

  /**
   * Pushes a moving hull's gear part: its world matrix and `row`, this frame's gear state (`writeGearRow`, `RG_STATE_FLOATS` floats).
   * Drawn by the gear set of its (geometry, current material); `spec` is the type's.
   */
  pushGear(source: THREE.Mesh, world: THREE.Matrix4, spec: RunningGearSpec, row: Float32Array): void {
    this.setFor(this.gearSets, source, { spec, table: this.table }).push(world, row);
  }

  /**
   * GH-3100: the mesh of the gear set `source` will draw through once its hull moves, made now if it is not there yet. A set with
   * no instance is not drawn (`flush`), so making one early changes no frame; it is there so its programs can be compiled before
   * the frame that first needs them (`gear-warm.ts`).
   */
  gearSetMesh(source: THREE.Mesh, spec: RunningGearSpec): THREE.InstancedMesh {
    return this.setFor(this.gearSets, source, { spec, table: this.table }).mesh;
  }

  /** One entity's gear row for this frame into a scratch buffer, the same one for every part it pushes. */
  gearRow(state: RunningGearState, entityId: number, spec: RunningGearSpec, hidden: boolean): Float32Array {
    writeGearRow(state, entityId, spec, hidden, this.rowScratch, 0);
    return this.rowScratch;
  }

  private setFor(map: Map<THREE.BufferGeometry, Map<THREE.Material, PartSet>>, source: THREE.Mesh, gear: GearSetSpec | null): PartSet {
    const geometry = source.geometry;
    const material = source.material as THREE.Material;
    let byMaterial = map.get(geometry);
    if (byMaterial === undefined) map.set(geometry, (byMaterial = new Map()));
    let set = byMaterial.get(material);
    if (set === undefined) byMaterial.set(material, (set = new PartSet(geometry, material, source, this.scene, this.onNew, gear)));
    return set;
  }

  end(): void {
    // The table: every gear set's instance 0 gets the next free row, so the sets' rows are one contiguous run of the texture.
    let rows = 0;
    for (const byMaterial of this.gearSets.values()) for (const set of byMaterial.values()) rows += set.n;
    this.table.allocate(rows);
    let base = 0;
    for (const byMaterial of this.gearSets.values()) {
      for (const set of byMaterial.values()) {
        set.setRowBase(base);
        if (set.n > 0) this.table.write(base, set.stagedRows, set.n);
        base += set.n;
      }
    }
    this.table.publish();
    this.forEachSet((set) => set.flush(this.hidden));
  }

  /** Drops every set over `geometries` (a reloaded template: its geometry is about to be disposed). */
  dropGeometries(geometries: Iterable<THREE.BufferGeometry>): void {
    for (const g of geometries) {
      for (const map of [this.sets, this.gearSets]) {
        const byMaterial = map.get(g);
        if (byMaterial === undefined) continue;
        for (const set of byMaterial.values()) set.dispose();
        map.delete(g);
      }
    }
  }

  /** Every set's mesh (the memory inventory and the census name them). */
  meshes(): THREE.InstancedMesh[] {
    const out: THREE.InstancedMesh[] = [];
    this.forEachSet((set) => out.push(set.mesh));
    return out;
  }

  /** Instances drawn this frame, summed over the sets. */
  get drawnInstances(): number {
    let n = 0;
    this.forEachSet((set) => {
      n += set.n;
    });
    return n;
  }

  /** Instances this frame that draw their wheels and tread from the state table: moving hull parts. */
  get gearInstances(): number {
    let n = 0;
    for (const byMaterial of this.gearSets.values()) for (const set of byMaterial.values()) n += set.n;
    return n;
  }

  /** Sets that drew at least one instance this frame (one call each in every pass). */
  get liveSets(): number {
    let n = 0;
    this.forEachSet((set) => {
      if (set.n > 0) n++;
    });
    return n;
  }

  dispose(): void {
    this.forEachSet((set) => set.dispose());
    this.sets.clear();
    this.gearSets.clear();
    this.table.dispose();
  }
}

/**
 * One living entity's parts for this frame, after the frame's last write to its node tree (the root pose, the turret pivot, the mixer):
 * a part with a shared material is pushed into its set and hidden on the clone; a part the clone must draw (a bound running-gear hull,
 * or any part while the switch is off) is shown on the clone. A hull the fog or the `units` layer hides pushes nothing, and its clone
 * parts are hidden with it (`root.visible`). Returns how many parts went through a set.
 */
export function syncVehicleParts(entity: VehicleMeshEntity, instances: VehicleInstances, gear?: GearDraw): number {
  const parts = vehiclePartsOf(entity);
  if (parts.length === 0) return 0;
  const gearBound = runningGearBinding(entity) !== undefined;
  const drawn = entity.root.visible;
  const through = instances.isEnabled;
  let pushed = 0;
  let matricesFresh = false;
  let row: Float32Array | null = null;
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
    if (part.gear && gear !== undefined) {
      // A moving hull's gear part: its wheels and tread come from this frame's row of the state table.
      row ??= instances.gearRow(gear.state, gear.entityId, gear.spec, gear.hidden);
      instances.pushGear(mesh, mesh.matrixWorld, gear.spec, row);
    } else {
      instances.push(mesh, mesh.matrixWorld);
    }
    pushed++;
  }
  return pushed;
}

/** A moving hull's gear, for `syncVehicleParts`: the renderer's state, the entity's id, the type's spec, and the `running-gear` debug layer's flag. */
export interface GearDraw {
  readonly state: RunningGearState;
  readonly entityId: number;
  readonly spec: RunningGearSpec;
  readonly hidden: boolean;
}
