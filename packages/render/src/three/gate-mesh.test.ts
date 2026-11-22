// GH-1438 E2. The gate's swing is a pure function of the sim's words; the proxy layer reads them and writes nothing.
// Each spec names the one-line mutation of gate-mesh.ts that turns it red.
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GATE_CLOSED, GATE_CLOSING, GATE_OPEN, GATE_OPENING } from '@lions/sim';
import {
  GATE_OPEN_RAD,
  GateProxyLayer,
  HINGE_HALF_SPAN_M,
  LEAF_M,
  slewToward,
  swingAngle,
  swingFraction,
  type GateReader,
} from './gate-mesh';
import { paletteHex } from './palette-hex';
import { hexToLinear } from './terrain/shared';
import { MESH_UNITS_PER_TILE } from './units/mesh-anim';
import { WORLD_RENDER_ORDER } from './units/render-order';

const DEG = Math.PI / 180;
const SWING = 40; // swing_s 2 at 20 Hz
const K = 1 / MESH_UNITS_PER_TILE;

afterEach(() => vi.restoreAllMocks());

describe('swingAngle', () => {
  // Mutation: reverse the sign (`return -swingFraction(...) * GATE_OPEN_RAD`): every open reading goes negative.
  it('is 0 shut and 95 degrees open, and CLOSED and OPEN ignore the timer', () => {
    expect(swingAngle(GATE_CLOSED, 0, SWING)).toBe(0);
    expect(swingAngle(GATE_CLOSED, 17, SWING)).toBe(0);
    expect(swingAngle(GATE_OPEN, 0, SWING)).toBeCloseTo(95 * DEG, 12);
    expect(swingAngle(GATE_OPEN, 9, SWING)).toBeCloseTo(95 * DEG, 12);
    expect(GATE_OPEN_RAD).toBeCloseTo(95 * DEG, 12);
  });

  // Mutation: `1 - left / swingTicks` -> `left / swingTicks` (opening runs backwards), or the reverse for closing.
  it('OPENING runs shut to open as its timer runs down: shut at the full timer, half at half, open at 0', () => {
    expect(swingAngle(GATE_OPENING, SWING, SWING)).toBeCloseTo(0, 12);
    expect(swingAngle(GATE_OPENING, SWING / 2, SWING)).toBeCloseTo(47.5 * DEG, 12);
    expect(swingAngle(GATE_OPENING, 0, SWING)).toBeCloseTo(95 * DEG, 12);
  });

  it('CLOSING runs open to shut as its timer runs down: open at the full timer, half at half, shut at 0', () => {
    expect(swingAngle(GATE_CLOSING, SWING, SWING)).toBeCloseTo(95 * DEG, 12);
    expect(swingAngle(GATE_CLOSING, SWING / 2, SWING)).toBeCloseTo(47.5 * DEG, 12);
    expect(swingAngle(GATE_CLOSING, 0, SWING)).toBeCloseTo(0, 12);
  });

  // Mutation: use `alpha` as a frame-time fraction, or drop the `(1 - alpha)` term: the interpolated readings move.
  it('interpolates between ticks on alpha, and holds its ends', () => {
    // OPENING with 20 of 40 ticks left, a quarter of the way into the tick: 20.75 left.
    expect(swingFraction(GATE_OPENING, 20, SWING, 0.25)).toBeCloseTo(1 - 20.75 / 40, 12);
    expect(swingFraction(GATE_OPENING, 20, SWING, 1)).toBeCloseTo(0.5, 12);
    expect(swingFraction(GATE_CLOSING, 20, SWING, 0.25)).toBeCloseTo(20.75 / 40, 12);
    // The first tick of a swing at alpha 0 would read 41 left: clamped, never past shut or past open.
    expect(swingFraction(GATE_OPENING, SWING, SWING, 0)).toBe(0);
    expect(swingFraction(GATE_CLOSING, SWING, SWING, 0)).toBe(1);
    expect(swingFraction(GATE_OPENING, 0, SWING, 1)).toBe(1);
  });

  it('is monotone through a whole opening and a whole closing, tick by tick', () => {
    let last = -1;
    for (let t = SWING; t >= 0; t--) {
      const a = swingAngle(GATE_OPENING, t, SWING);
      expect(a).toBeGreaterThan(last - 1e-12);
      last = a;
    }
    last = 10;
    for (let t = SWING; t >= 0; t--) {
      const a = swingAngle(GATE_CLOSING, t, SWING);
      expect(a).toBeLessThan(last + 1e-12);
      last = a;
    }
  });
});

describe('slewToward', () => {
  // Mutation: swap the Math.min and Math.max: the shown angle runs away from its target.
  it('moves toward the target by at most the step, either way, and never overshoots', () => {
    expect(slewToward(0, 1, 0.25)).toBe(0.25);
    expect(slewToward(0.9, 1, 0.25)).toBe(1);
    expect(slewToward(1, 0, 0.25)).toBe(0.75);
    expect(slewToward(0.1, 0, 0.25)).toBe(0);
    expect(slewToward(0.5, 0.5, 0.25)).toBe(0.5);
  });
});

// ---- the layer --------------------------------------------------------------------------------------------

interface Fake extends GateReader {
  state: Uint8Array;
  timer: Int32Array;
  alive: Uint8Array;
}

/** One gate at tiles (minX..maxX, minY..maxY), with a wall type in slot 1 to prove only gates are drawn. */
function fake(minX: number, minY: number, maxX: number, maxY: number, typeId = 'compound_gate'): Fake {
  const state = new Uint8Array(2);
  const timer = new Int32Array(2);
  const alive = new Uint8Array([1, 1]);
  return {
    structureCount: 2,
    structures: {
      alive,
      typeIdx: new Uint16Array([0, 1]),
      minX: new Int32Array([minX, 0]),
      minY: new Int32Array([minY, 0]),
      maxX: new Int32Array([maxX, 0]),
      maxY: new Int32Array([maxY, 0]),
      gate: state,
      gateTimer: timer,
    },
    structureTypes: [
      { id: typeId, color: 'signal.1', gate: { swingTicks: SWING } },
      { id: 'wall', color: 'limestone.5', gate: null },
    ],
    state,
    timer,
    alive,
  };
}

const NO_ART = (): boolean => false;

function layerOf(sim: Fake, hasArt: (id: string) => boolean = NO_ART): { layer: GateProxyLayer; scene: THREE.Scene } {
  const scene = new THREE.Scene();
  const layer = new GateProxyLayer(sim, scene, paletteHex, () => 0, hasArt);
  return { layer, scene };
}

/** The two leaves' free ends in world tiles, left then right. */
function freeEnds(layer: GateProxyLayer): THREE.Vector3[] {
  layer.root.updateMatrixWorld(true);
  const ends: THREE.Vector3[] = [];
  layer.root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) ends.push((o as THREE.Mesh).localToWorld(new THREE.Vector3(LEAF_M.length * K, 0, 0)));
  });
  return ends;
}

describe('GateProxyLayer', () => {
  it('draws two leaves per gate and nothing for any other structure type', () => {
    const sim = fake(4, 7, 5, 7);
    const { layer } = layerOf(sim);
    layer.update(0, 1);
    expect(layer.count).toBe(1);
    let meshes = 0;
    layer.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes++;
    });
    expect(meshes).toBe(2);
  });

  // Mutation: delete `group.position.set(cx, ..., cz)` or the hinge offsets: the leaves leave the footprint.
  it('shut: the leaves meet in the middle of the opening, a 0.6 m gap, hinged 3 m out (final dimensions)', () => {
    const sim = fake(4, 7, 5, 7); // two tiles across x: centre (5, 7.5)
    const { layer } = layerOf(sim);
    layer.update(0, 1);
    const [left, right] = freeEnds(layer);
    expect(left.x).toBeCloseTo(5 - (HINGE_HALF_SPAN_M - LEAF_M.length) * K, 9);
    expect(right.x).toBeCloseTo(5 + (HINGE_HALF_SPAN_M - LEAF_M.length) * K, 9);
    expect(left.z).toBeCloseTo(7.5, 9);
    expect(right.z).toBeCloseTo(7.5, 9);
    // 2.7 + 2.7 + 0.6 = 6.0 m = two tiles.
    expect(2 * LEAF_M.length + (right.x - left.x) / K).toBeCloseTo(6, 9);
    expect(LEAF_M).toEqual({ length: 2.7, height: 2.4, thickness: 0.12 });
  });

  // Mutation: the right leaf's `Math.PI - e.shown` -> `Math.PI + e.shown`: it swings the other way (not mirrored).
  it('open: both leaves swing 95 degrees to the SAME (outward) side, mirrored about the centre', () => {
    const sim = fake(4, 7, 5, 7);
    sim.state[0] = GATE_OPEN;
    const { layer } = layerOf(sim);
    layer.update(0, 1);
    const [left, right] = freeEnds(layer);
    const hingeL = 5 - HINGE_HALF_SPAN_M * K;
    const hingeR = 5 + HINGE_HALF_SPAN_M * K;
    expect(left.x - hingeL).toBeCloseTo(LEAF_M.length * K * Math.cos(95 * DEG), 9);
    expect(hingeR - right.x).toBeCloseTo(LEAF_M.length * K * Math.cos(95 * DEG), 9);
    expect(left.z).toBeCloseTo(7.5 - LEAF_M.length * K * Math.sin(95 * DEG), 9);
    expect(right.z).toBeCloseTo(left.z, 9);
    expect(left.z).toBeLessThan(7.5); // outward is -z for a gate across x
  });

  // Mutation: delete `group.rotation.y = alongX ? 0 : AXIS_Z_YAW`: a vertical gate draws across x.
  it('a gate across z (one tile wide, two deep) is drawn along z, and opens toward +x', () => {
    const sim = fake(9, 3, 9, 4, 'compound_gate_ns'); // centre (9.5, 4)
    sim.state[0] = GATE_OPEN;
    const { layer } = layerOf(sim);
    layer.update(0, 1);
    const [a, b] = freeEnds(layer);
    expect(a.x).toBeGreaterThan(9.5);
    expect(b.x).toBeCloseTo(a.x, 9);
    expect(Math.abs(a.z - 4)).toBeGreaterThan(Math.abs(0.3 * K));
    expect(a.z).not.toBeCloseTo(b.z, 3);
    expect((a.z + b.z) / 2).toBeCloseTo(4, 9);
  });

  // Mutation: step with a frame dt instead of the sim clock (`rate * dtMs`): the two clocks below would diverge.
  it('follows the SIM clock: a reversal runs at the swing speed, a held clock holds the leaf, and no frame time exists', () => {
    const sim = fake(4, 7, 5, 7);
    sim.state[0] = GATE_OPEN;
    const { layer } = layerOf(sim);
    layer.update(1000, 1);
    /** The LEFT leaf's pivot angle: the first mesh's parent. */
    const angleOf = (): number => {
      let first: THREE.Object3D | null = null;
      layer.root.traverse((o) => {
        if (first === null && (o as THREE.Mesh).isMesh) first = o;
      });
      return (first as THREE.Object3D | null)?.parent?.rotation.y ?? Number.NaN;
    };
    expect(angleOf()).toBeCloseTo(GATE_OPEN_RAD, 12);
    // The sim shuts it (CLOSING, full timer): the target is still open, then runs down. A held clock does not move it.
    sim.state[0] = GATE_CLOSING;
    sim.timer[0] = 20; // target = half
    layer.update(1000, 1);
    layer.update(1000, 1);
    expect(angleOf()).toBeCloseTo(GATE_OPEN_RAD, 12);
    // 10 ticks (500 ms) of sim time at 95/40 degrees per tick lowers it by 10/40 of the swing: from 1 to 0.75.
    layer.update(1500, 1);
    expect(angleOf() / GATE_OPEN_RAD).toBeCloseTo(0.75, 9);
    // 2 s of sim time reaches the target (0.5) and stops there, never past it.
    layer.update(3500, 1);
    expect(angleOf() / GATE_OPEN_RAD).toBeCloseTo(0.5, 9);
    // A rewind of the sim clock (a replay seek) snaps to the target rather than animating backwards.
    sim.state[0] = GATE_CLOSED;
    layer.update(100, 1);
    expect(angleOf()).toBeCloseTo(0, 12);
  });

  // Mutation: delete the `console.error`, or its `reported` guard (twice).
  it('says once, naming the missing GLB, that it is drawing a proxy', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sim = fake(4, 7, 5, 7);
    // A second gate of the same type: one report per TYPE, not per gate.
    sim.structures.typeIdx[1] = 0;
    sim.structures.maxX[1] = 1;
    const { layer } = layerOf(sim);
    layer.update(0, 1);
    layer.update(50, 1);
    layer.update(100, 1);
    expect(layer.count).toBe(2);
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0][0])).toContain('buildings/compound_gate.glb');
  });

  // Mutation: drop `!this.hasArt(type.id)` from `showing`: the proxy keeps drawing over the real art.
  it('stands down once the type has a standing template, and a destroyed gate draws nothing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const sim = fake(4, 7, 5, 7);
    let art = false;
    const { layer } = layerOf(sim, () => art);
    layer.update(0, 1);
    expect(layer.root.children[0].visible).toBe(true);
    art = true;
    layer.update(50, 1);
    expect(layer.root.children[0].visible).toBe(false);
    art = false;
    layer.update(100, 1);
    expect(layer.root.children[0].visible).toBe(true);
    sim.alive[0] = 0;
    layer.update(150, 1);
    expect(layer.root.children[0].visible).toBe(false);
  });

  // Mutation: build the material with `new THREE.Color(hex)` and a swapped key, or drop the linear conversion.
  it('is signal.1 in LINEAR colour, rough 0.55, metal 0.4, on the world band, casting and receiving shadow', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const sim = fake(4, 7, 5, 7);
    const { layer } = layerOf(sim);
    layer.update(0, 1);
    const mesh = [] as THREE.Mesh[];
    layer.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) mesh.push(o as THREE.Mesh);
    });
    const mat = mesh[0].material as THREE.MeshStandardMaterial;
    expect(mat.isMeshStandardMaterial).toBe(true);
    const [r, g, b] = hexToLinear('#C48F1E');
    expect(paletteHex('signal.1').toUpperCase()).toBe('#C48F1E');
    expect([mat.color.r, mat.color.g, mat.color.b]).toEqual([r, g, b].map((v) => expect.closeTo(v, 9)));
    expect(mat.roughness).toBe(0.55);
    expect(mat.metalness).toBe(0.4);
    expect(mesh[1].material).toBe(mat);
    for (const m of mesh) {
      expect(m.renderOrder).toBe(WORLD_RENDER_ORDER);
      expect(m.castShadow).toBe(true);
      expect(m.receiveShadow).toBe(true);
    }
  });

  // Mutation: delete `this.geometry.dispose()` or the materials loop.
  it('disposes its geometry and material exactly once on teardown, and leaves the scene', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const sim = fake(4, 7, 5, 7);
    const { layer, scene } = layerOf(sim);
    layer.update(0, 1);
    const meshes: THREE.Mesh[] = [];
    layer.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    const geo = vi.spyOn(meshes[0].geometry, 'dispose');
    const mat = vi.spyOn(meshes[0].material as THREE.Material, 'dispose');
    expect(scene.children).toContain(layer.root);
    layer.dispose();
    layer.dispose();
    expect(geo).toHaveBeenCalledTimes(1);
    expect(mat).toHaveBeenCalledTimes(1);
    expect(scene.children).not.toContain(layer.root);
    // After teardown an update is inert.
    layer.update(100, 1);
    expect(layer.root.children.length).toBe(1);
  });

  // Mutation: build a group per frame (move `this.stand(...)` out of its `e === undefined` guard).
  it('allocates no scene objects after the first frame', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const sim = fake(4, 7, 5, 7);
    const { layer } = layerOf(sim);
    layer.update(0, 1);
    let nodes = 0;
    layer.root.traverse(() => nodes++);
    for (let i = 1; i < 200; i++) {
      sim.state[0] = i % 7 < 3 ? GATE_OPENING : GATE_CLOSING;
      sim.timer[0] = i % SWING;
      layer.update(i * 16.7, (i % 3) / 3);
    }
    let after = 0;
    layer.root.traverse(() => after++);
    expect(after).toBe(nodes);
  });

  it('writes nothing back: the sim arrays are untouched by a frame', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const sim = fake(4, 7, 5, 7);
    sim.state[0] = GATE_OPENING;
    sim.timer[0] = 13;
    const before = [...sim.state, ...sim.timer, ...sim.alive];
    const { layer } = layerOf(sim);
    for (let i = 0; i < 10; i++) layer.update(i * 50, 0.5);
    expect([...sim.state, ...sim.timer, ...sim.alive]).toEqual(before);
  });
});
