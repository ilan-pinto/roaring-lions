/**
 * GH-1438 E2: the compound gate's presentation, drawn on a PROXY until its art lands.
 *
 * Presentation only (invariant 4). Every frame this reads the structure view the sim already publishes
 * (`structures.gate`, `structures.gateTimer`, `alive`, the footprint) and swings two leaves about their hinges.
 * It writes nothing back, and the sim never reads anything from here.
 *
 * ## The clock is the SIM's
 *
 * `swingAngle` is a pure function of the sim's words (`state`, `timer`, `swingTicks`) and of the interpolation
 * `alpha` the other sim-driven presentation takes, never of frame time. The layer's one extra piece of state, the
 * angle it is SHOWING, advances by the elapsed SIM time (`presentationSimMs`), so a paused sim holds the gate where
 * it is and a 144 Hz monitor swings it no faster than a 60 Hz one. It exists because the sim reverses a closing
 * gate to OPEN in one tick (`stepGates`: "the renderer reverses the swing"): the target jumps from part-way to fully
 * open, and the leaves must run there at the swing's own speed rather than teleport.
 *
 * ## The proxy
 *
 * `art/meshes/buildings/compound_gate.glb` (and `_ns`) does not exist yet: the lead builds it as a separate change.
 * Until a standing template is loaded for the type (`hasArt`), each gate draws two boxes at the FINAL dimensions
 * (each leaf 2.7 m x 2.4 m x 0.12 m, hinged at the outer ends of a 6 m opening), in `signal.1`, beside one
 * `console.error` naming the missing GLB: the house contract that a missing GLB draws a visible proxy and says so,
 * never nothing. The moment a template exists for the type this layer stands down and the real art draws.
 *
 * Direction: the leaves swing OUTWARD, both to the same side, mirrored. The sim does not know which side of a wall is
 * the outside, so the layer picks one per axis (`OUTWARD_*` below: a gate across x opens toward -z, a gate across z
 * opens toward +x) and the art PR can flip it in one place.
 */
import * as THREE from 'three';
import { GATE_CLOSED, GATE_CLOSING, GATE_OPEN, GATE_OPENING, type Sim } from '@lions/sim';
import { MS_PER_TICK } from './decal-maths';
import { WORLD_RENDER_ORDER } from './units/render-order';
import { MESH_UNITS_PER_TILE } from './units/mesh-anim';
import { hexToLinear } from './terrain/shared';

/** How far a leaf swings open, from shut (0): the sheet's 95 degrees, so it clears the post and lies back. */
export const GATE_OPEN_RAD = (95 * Math.PI) / 180;

/** One leaf, in metres (the art contract's unit; a tile is `MESH_UNITS_PER_TILE` of them). */
export const LEAF_M = { length: 2.7, height: 2.4, thickness: 0.12 } as const;
/** The hinge posts stand 3 m either side of the centre of a 6 m (two-tile) opening: a 0.6 m gap between shut leaves. */
export const HINGE_HALF_SPAN_M = 3.0;

/** The gate_steel look the sheet fixes (gunmetal.2's values, rough 0.55, metal 0.4); colour comes from the type's key. */
export const GATE_ROUGHNESS = 0.55;
export const GATE_METALNESS = 0.4;

/**
 * 0 shut to 1 open: the fraction of the swing done at `alpha` between the previous tick and this one.
 *
 * `timer` counts a swing DOWN from `swingTicks` to 0, so the ticks still to run, interpolated to the frame, are
 * `timer + (1 - alpha)` (at `alpha` 1 the state is read as of its own tick). OPENING is `1 - left / swingTicks`,
 * CLOSING is `left / swingTicks`; CLOSED is 0 and OPEN is 1 whatever the timer says.
 */
export function swingFraction(state: number, timer: number, swingTicks: number, alpha = 1): number {
  if (state === GATE_CLOSED) return 0;
  if (state === GATE_OPEN) return 1;
  if (swingTicks <= 0) return state === GATE_OPENING ? 1 : 0;
  const left = Math.min(swingTicks, Math.max(0, timer + (1 - alpha)));
  if (state === GATE_OPENING) return 1 - left / swingTicks;
  if (state === GATE_CLOSING) return left / swingTicks;
  return 0;
}

/** The leaf angle, radians: 0 shut to `GATE_OPEN_RAD` open (the left leaf's; the right is its mirror). */
export function swingAngle(state: number, timer: number, swingTicks: number, alpha = 1): number {
  return swingFraction(state, timer, swingTicks, alpha) * GATE_OPEN_RAD;
}

/** Move `shown` toward `target` by at most `maxStep` (>= 0): the layer's slew, pure so it is testable alone. */
export function slewToward(shown: number, target: number, maxStep: number): number {
  if (target > shown) return Math.min(target, shown + maxStep);
  return Math.max(target, shown - maxStep);
}

/** The slice of `Sim` this layer reads. `Sim` satisfies it structurally; nothing here is writable by it. */
export interface GateReader {
  readonly structureCount: number;
  readonly structures: Pick<Sim['structures'], 'alive' | 'typeIdx' | 'minX' | 'minY' | 'maxX' | 'maxY' | 'gate' | 'gateTimer'>;
  readonly structureTypes: readonly { readonly id: string; readonly color: string; readonly gate: { readonly swingTicks: number } | null }[];
}

interface GateEntry {
  readonly group: THREE.Group;
  readonly left: THREE.Group;
  readonly right: THREE.Group;
  readonly typeId: string;
  /** The footprint centre in tiles, where the ground is sampled each frame. */
  readonly cx: number;
  readonly cz: number;
  /** The angle on show, radians. */
  shown: number;
  /** The sim clock (ms) `shown` was last advanced at, or -1 before the first frame. */
  at: number;
}

/** Local frame: the gate runs along +x with its outward side at -z. The axis group turns it onto a gate across z. */
const AXIS_Z_YAW = -Math.PI / 2;

export class GateProxyLayer {
  readonly root = new THREE.Group();
  private readonly entries = new Map<number, GateEntry>();
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly geometry: THREE.BoxGeometry;
  private readonly gates: number[] = [];
  private scannedCount = -1;
  private readonly reported = new Set<string>();
  private disposed = false;

  constructor(
    private readonly sim: GateReader,
    private readonly scene: THREE.Object3D,
    private readonly resolveColor: (paletteKey: string) => string,
    /** Ground height of the DRAWN surface at a world (x, z) in tiles (`groundWorldY` over the renderer's own surface). */
    private readonly groundY: (x: number, z: number) => number,
    /** True once the type's real standing template is loaded: the proxy stands down. */
    private readonly hasArt: (structureId: string) => boolean
  ) {
    this.root.name = 'rl-gate-proxy';
    const k = 1 / MESH_UNITS_PER_TILE;
    // The leaf extends along +x from its hinge (the origin), standing on the ground.
    this.geometry = new THREE.BoxGeometry(LEAF_M.length * k, LEAF_M.height * k, LEAF_M.thickness * k);
    this.geometry.translate((LEAF_M.length * k) / 2, (LEAF_M.height * k) / 2, 0);
    scene.add(this.root);
  }

  /** Structure indices drawn this frame, for tests and the debug census. */
  get count(): number {
    return this.entries.size;
  }

  /** Per structure: `view.alive`, `gate`, `gateTimer`, read; `nowSimMs` is `presentationSimMs(tick, alpha)`. */
  update(nowSimMs: number, alpha: number): void {
    if (this.disposed) return;
    const sim = this.sim;
    if (sim.structureCount !== this.scannedCount) this.scan();
    const st = sim.structures;
    for (let k = 0; k < this.gates.length; k++) {
      const s = this.gates[k];
      const type = sim.structureTypes[st.typeIdx[s]];
      const gate = type.gate;
      if (gate === null) continue;
      const showing = st.alive[s] === 1 && !this.hasArt(type.id);
      let e = this.entries.get(s);
      if (!showing) {
        if (e !== undefined) e.group.visible = false;
        continue;
      }
      if (e === undefined) e = this.stand(s, type.id, type.color);
      e.group.visible = true;
      // Each frame, not once: a gate's tiles block and unblock (`gateOpened`, `gateClosed`) and the drawn surface under
      // them follows, so a base sampled at stand-up would float or sink. One sample of a pure function, no allocation.
      e.group.position.y = this.groundY(e.cx, e.cz);
      const target = swingAngle(st.gate[s], st.gateTimer[s], gate.swingTicks, alpha);
      if (e.at < 0 || nowSimMs < e.at) {
        e.shown = target;
      } else {
        const rate = GATE_OPEN_RAD / (Math.max(1, gate.swingTicks) * MS_PER_TICK);
        e.shown = slewToward(e.shown, target, rate * (nowSimMs - e.at));
      }
      e.at = nowSimMs;
      e.left.rotation.y = e.shown;
      e.right.rotation.y = Math.PI - e.shown;
    }
  }

  /** The debug `buildings` layer hides the proxies with the real buildings. */
  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.root);
    this.entries.clear();
    this.geometry.dispose();
    for (const m of this.materials.values()) m.dispose();
    this.materials.clear();
  }

  /** Re-list the gate structures: only when the sim's structure count changed (field works can add one). */
  private scan(): void {
    this.scannedCount = this.sim.structureCount;
    this.gates.length = 0;
    const st = this.sim.structures;
    for (let s = 0; s < this.scannedCount; s++) {
      if (this.sim.structureTypes[st.typeIdx[s]].gate !== null) this.gates.push(s);
    }
  }

  private materialFor(colorKey: string): THREE.MeshStandardMaterial {
    let m = this.materials.get(colorKey);
    if (m === undefined) {
      m = new THREE.MeshStandardMaterial({ roughness: GATE_ROUGHNESS, metalness: GATE_METALNESS });
      const [r, g, b] = hexToLinear(this.resolveColor(colorKey));
      m.color.setRGB(r, g, b, THREE.LinearSRGBColorSpace);
      this.materials.set(colorKey, m);
    }
    return m;
  }

  /** Build gate `s`'s two leaves, once. Placement is static, so nothing here runs again. */
  private stand(s: number, typeId: string, colorKey: string): GateEntry {
    if (!this.reported.has(typeId)) {
      this.reported.add(typeId);
      console.error(
        `[lions] gate art missing: buildings/${typeId}.glb is not shipped, so structure type "${typeId}" draws proxy leaves (GH-1438 E2)`
      );
    }
    const st = this.sim.structures;
    const k = 1 / MESH_UNITS_PER_TILE;
    const alongX = st.maxX[s] - st.minX[s] >= st.maxY[s] - st.minY[s];
    const cx = (st.minX[s] + st.maxX[s] + 1) / 2;
    const cz = (st.minY[s] + st.maxY[s] + 1) / 2;
    const group = new THREE.Group();
    group.name = `rl-gate-${typeId}-${s}`;
    group.position.set(cx, this.groundY(cx, cz), cz);
    group.rotation.y = alongX ? 0 : AXIS_Z_YAW;
    const material = this.materialFor(colorKey);
    const makeLeaf = (hingeX: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(hingeX * k, 0, 0);
      const mesh = new THREE.Mesh(this.geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.renderOrder = WORLD_RENDER_ORDER;
      pivot.add(mesh);
      group.add(pivot);
      return pivot;
    };
    const left = makeLeaf(-HINGE_HALF_SPAN_M);
    const right = makeLeaf(HINGE_HALF_SPAN_M);
    right.rotation.y = Math.PI;
    this.root.add(group);
    const entry: GateEntry = { group, left, right, typeId, cx, cz, shown: 0, at: -1 };
    this.entries.set(s, entry);
    return entry;
  }
}
