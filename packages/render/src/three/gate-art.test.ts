// GH-1438 E2: the gate ART swings. A fixture tree stands in for the GLB: a frame plus `leaf_l` / `leaf_r` with their
// hinges at the node origins. Each spec names the one-line mutation of gate-mesh.ts that turns it red.
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GATE_CLOSED, GATE_CLOSING, GATE_OPEN, GATE_OPENING } from '@lions/sim';

// Count every constructor the layer could call per frame. Only the names gate-mesh.ts reaches through `THREE.` are
// wrapped (three's own internals use their module-local classes and are not counted, which is the point: the layer's
// own code is what is on trial).
const made = vi.hoisted(() => ({ Quaternion: 0, Vector3: 0, Matrix4: 0, Euler: 0 }));
vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class Quaternion extends actual.Quaternion {
    constructor(...a: ConstructorParameters<typeof actual.Quaternion>) {
      super(...a);
      made.Quaternion++;
    }
  }
  class Vector3 extends actual.Vector3 {
    constructor(...a: ConstructorParameters<typeof actual.Vector3>) {
      super(...a);
      made.Vector3++;
    }
  }
  class Matrix4 extends actual.Matrix4 {
    constructor() {
      super();
      made.Matrix4++;
    }
  }
  class Euler extends actual.Euler {
    constructor(...a: ConstructorParameters<typeof actual.Euler>) {
      super(...a);
      made.Euler++;
    }
  }
  return { ...actual, Quaternion, Vector3, Matrix4, Euler };
});

import {
  GATE_LEAF_NODES,
  GATE_OPEN_RAD,
  GateArtLayer,
  leafTurn,
  missingGateLeaves,
  reportGateLeavesMissing,
  type GateReader,
} from './gate-mesh';
import { freezeStatic } from './static-matrix';

const SWING = 40;
const DEG = Math.PI / 180;

afterEach(() => vi.restoreAllMocks());

interface Fake extends GateReader {
  state: Uint8Array;
  timer: Int32Array;
  alive: Uint8Array;
}
function fake(typeId = 'compound_gate'): Fake {
  const state = new Uint8Array(1);
  const timer = new Int32Array(1);
  const alive = new Uint8Array([1]);
  return {
    structureCount: 1,
    structures: {
      alive,
      typeIdx: new Uint16Array([0]),
      minX: new Int32Array(1),
      minY: new Int32Array(1),
      maxX: new Int32Array(1),
      maxY: new Int32Array(1),
      gate: state,
      gateTimer: timer,
    },
    structureTypes: [{ id: typeId, color: 'signal.1', gate: { swingTicks: SWING } }],
    state,
    timer,
    alive,
  };
}

/**
 * A gate GLB's tree: the frame (everything else) and the two leaves, each a node whose origin is its hinge and whose mesh
 * extends from it toward the centre. `across: 'x'` is `compound_gate` (hinges at +-3 on x), `'z'` is `compound_gate_ns`.
 */
function gateTree(across: 'x' | 'z' = 'x', leaves: { l: boolean; r: boolean } = { l: true, r: true }): THREE.Group {
  const root = new THREE.Group();
  root.name = 'compound_gate';
  const frame = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  frame.name = 'frame';
  root.add(frame);
  const leaf = (name: string, hinge: number): THREE.Group => {
    const g = new THREE.Group();
    g.name = name;
    const m = new THREE.Mesh(new THREE.BoxGeometry(2.7, 2.4, 0.12));
    // Closed: spans from the hinge toward the centre.
    const toward = -Math.sign(hinge) * 1.35;
    if (across === 'x') {
      g.position.set(hinge, 0, 0);
      m.position.set(toward, 1.2, 0);
    } else {
      g.position.set(0, 0, hinge);
      m.position.set(0, 1.2, toward);
      m.rotation.y = Math.PI / 2;
    }
    g.add(m);
    return g;
  };
  if (leaves.l) root.add(leaf(GATE_LEAF_NODES.left, -3));
  if (leaves.r) root.add(leaf(GATE_LEAF_NODES.right, 3));
  return root;
}

function rig(across: 'x' | 'z' = 'x', typeId = 'compound_gate') {
  const sim = fake(typeId);
  const root = gateTree(across);
  const scene = new THREE.Scene();
  scene.add(freezeStatic(root)); // a standing building is frozen: the layer must write the matrices itself
  const layer = new GateArtLayer(sim);
  expect(layer.bind(0, typeId, root)).toBe(true);
  const standing = new Map<number, THREE.Object3D>([[0, root]]);
  const l = root.getObjectByName('leaf_l') as THREE.Object3D;
  const r = root.getObjectByName('leaf_r') as THREE.Object3D;
  /** Run the layer well past the swing's duration so the slew has arrived, then read the nodes. */
  let t = 0;
  const settle = (state: number, timer: number, alpha = 1): void => {
    sim.state[0] = state;
    sim.timer[0] = timer;
    t += 10_000;
    layer.update(t, alpha, standing);
    scene.updateMatrixWorld(true);
  };
  return { sim, root, scene, layer, standing, l, r, settle, at: (): number => t };
}

/** A node's turn about +Y in radians, from its own quaternion (rest is identity in these fixtures). */
const yawOf = (n: THREE.Object3D): number => 2 * Math.atan2(n.quaternion.y, n.quaternion.w);

describe('GateArtLayer: the angle', () => {
  // Mutation: in `swingAngle` use `left / swingTicks` for OPENING (runs backwards); or return 0 from the layer.
  it('is shut, half and open, both OPENING and CLOSING, read through the same swingAngle as the proxy', () => {
    const a = rig();
    a.settle(GATE_CLOSED, 0);
    expect(yawOf(a.l)).toBeCloseTo(0, 12);
    a.settle(GATE_OPENING, SWING);
    expect(yawOf(a.l)).toBeCloseTo(0, 12);
    a.settle(GATE_OPENING, SWING / 2);
    expect(yawOf(a.l)).toBeCloseTo(47.5 * DEG, 9);
    a.settle(GATE_OPENING, 0);
    expect(yawOf(a.l)).toBeCloseTo(95 * DEG, 9);
    a.settle(GATE_OPEN, 0);
    expect(yawOf(a.l)).toBeCloseTo(GATE_OPEN_RAD, 12);
    a.settle(GATE_CLOSING, SWING);
    expect(yawOf(a.l)).toBeCloseTo(95 * DEG, 9);
    a.settle(GATE_CLOSING, SWING / 2);
    expect(yawOf(a.l)).toBeCloseTo(47.5 * DEG, 9);
    a.settle(GATE_CLOSING, 0);
    expect(yawOf(a.l)).toBeCloseTo(0, 12);
  });

  // Mutation: `leafTurn('r', ...)` returns `shown` (mirror dropped): the right leaf turns WITH the left, not against it.
  it('mirrors the leaves: the right turns by exactly minus the left', () => {
    const a = rig();
    a.settle(GATE_OPENING, SWING / 2);
    expect(yawOf(a.r)).toBeCloseTo(-yawOf(a.l), 12);
    expect(yawOf(a.r)).toBeCloseTo(-47.5 * DEG, 9);
    expect(leafTurn('l', 0.7)).toBe(0.7);
    expect(leafTurn('r', 0.7)).toBe(-0.7);
  });

  // Mutation: flip the sign in `leafTurn` (`side === 'l' ? -shown : shown`): both leaves open INWARD.
  it('opens OUTWARD: a gate across x toward -z, a gate across z toward +x, both leaf tips to the same side', () => {
    const ew = rig('x');
    ew.settle(GATE_OPEN, 0);
    for (const [leaf, tipX] of [
      [ew.l, 2.7],
      [ew.r, -2.7],
    ] as const) {
      const tip = leaf.localToWorld(new THREE.Vector3(tipX, 0, 0));
      expect(tip.z).toBeLessThan(-2.6); // 2.7 sin 95 = 2.69, toward -z
      expect(tip.x).toBeCloseTo(leaf.position.x - Math.sign(leaf.position.x) * 2.7 * Math.cos(95 * DEG), 9);
    }
    const ns = rig('z', 'compound_gate_ns');
    ns.settle(GATE_OPEN, 0);
    for (const [leaf, tipZ] of [
      [ns.l, 2.7],
      [ns.r, -2.7],
    ] as const) {
      const tip = leaf.localToWorld(new THREE.Vector3(0, 0, tipZ));
      expect(tip.x).toBeGreaterThan(2.6); // toward +x
      expect(tip.z).toBeCloseTo(leaf.position.z - Math.sign(leaf.position.z) * 2.7 * Math.cos(95 * DEG), 9);
    }
  });

  // Mutation: in `turn`, `copy(rest).multiply(q)` -> `copy(rest).premultiply(q)`; or drop `.copy(rest)`.
  it('composes with the REST rotation: rest * axisAngle(+Y), never axisAngle * rest, never the axis alone', () => {
    const sim = fake();
    const root = gateTree();
    const l = root.getObjectByName('leaf_l') as THREE.Object3D;
    const r = root.getObjectByName('leaf_r') as THREE.Object3D;
    const restL = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.3);
    const restR = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.2);
    l.quaternion.copy(restL);
    r.quaternion.copy(restR);
    const layer = new GateArtLayer(sim);
    layer.bind(0, 'compound_gate', root);
    sim.state[0] = GATE_OPEN;
    layer.update(0, 1, new Map([[0, root]]));
    const y = (a: number): THREE.Quaternion => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a);
    const want = restL.clone().multiply(y(GATE_OPEN_RAD));
    const wrongOrder = y(GATE_OPEN_RAD).multiply(restL);
    expect(l.quaternion.angleTo(want)).toBeLessThan(1e-6);
    expect(l.quaternion.angleTo(wrongOrder)).toBeGreaterThan(0.05); // the two orders differ, so the check can fail
    expect(r.quaternion.angleTo(restR.clone().multiply(y(-GATE_OPEN_RAD)))).toBeLessThan(1e-6);
    // Back to shut: exactly the authored rest, not a drifted copy.
    sim.state[0] = GATE_CLOSED;
    layer.update(100_000, 1, new Map([[0, root]]));
    expect(l.quaternion.angleTo(restL)).toBeLessThan(1e-6);
    expect(r.quaternion.angleTo(restR)).toBeLessThan(1e-6);
  });

  // Mutation: delete `node.updateMatrix()` in `turn`: a frozen clone's world matrix never changes.
  it('re-composes the matrix of a FROZEN clone, so the world position of the leaf tip really moves', () => {
    const a = rig();
    a.settle(GATE_CLOSED, 0);
    const shut = a.l.localToWorld(new THREE.Vector3(2.7, 0, 0));
    a.settle(GATE_OPEN, 0);
    const open = a.l.localToWorld(new THREE.Vector3(2.7, 0, 0));
    expect(a.l.matrixAutoUpdate).toBe(false);
    expect(open.distanceTo(shut)).toBeGreaterThan(2);
  });
});

describe('GateArtLayer: the clock is the sim clock', () => {
  // Mutation: step by a frame constant (`rate * 16.7`) instead of `nowSimMs - e.at` in stepSwingShown.
  it('holds on a held clock, runs at the swing speed per sim ms, stops at the target, and snaps on a rewind', () => {
    const a = rig();
    a.settle(GATE_OPEN, 0); // shown = open
    a.sim.state[0] = GATE_CLOSING;
    a.sim.timer[0] = 20; // target = half
    const t0 = a.at();
    a.layer.update(t0, 1, a.standing);
    a.layer.update(t0, 1, a.standing);
    a.layer.update(t0, 1, a.standing);
    expect(yawOf(a.l)).toBeCloseTo(GATE_OPEN_RAD, 12); // three frames at the same sim time: no movement
    a.layer.update(t0 + 500, 1, a.standing); // 10 ticks of sim time
    expect(yawOf(a.l) / GATE_OPEN_RAD).toBeCloseTo(0.75, 9);
    a.layer.update(t0 + 5000, 1, a.standing);
    expect(yawOf(a.l) / GATE_OPEN_RAD).toBeCloseTo(0.5, 9);
    a.sim.state[0] = GATE_CLOSED;
    a.layer.update(100, 1, a.standing); // the sim clock went backwards
    expect(yawOf(a.l)).toBeCloseTo(0, 12);
  });

  // Mutation: drop the `st.alive[rig.s] !== 1` continue; or the `standing.get(...) !== rig.root` drop.
  it('leaves a dead structure where it stopped, and drops a rig whose clone is gone', () => {
    const a = rig();
    a.settle(GATE_OPEN, 0);
    a.sim.alive[0] = 0;
    a.sim.state[0] = GATE_CLOSED;
    a.layer.update(a.at() + 10_000, 1, a.standing);
    expect(yawOf(a.l)).toBeCloseTo(GATE_OPEN_RAD, 12);
    expect(a.layer.count).toBe(1);
    a.layer.update(a.at() + 20_000, 1, new Map()); // the clone left the scene
    expect(a.layer.count).toBe(0);
  });
});

describe('GateArtLayer: allocation and writes', () => {
  // Mutation: in `turn`, `.multiply(new THREE.Quaternion().setFromAxisAngle(...))` or a fresh THREE.Vector3 axis.
  it('allocates no Quaternion, Vector3, Matrix4 or Euler per frame, however the gate moves', () => {
    const a = rig();
    a.settle(GATE_OPEN, 0);
    for (const k of Object.keys(made) as (keyof typeof made)[]) made[k] = 0;
    for (let i = 1; i < 400; i++) {
      a.sim.state[0] = i % 7 < 3 ? GATE_OPENING : GATE_CLOSING;
      a.sim.timer[0] = i % SWING;
      a.layer.update(a.at() + i * 16.7, (i % 3) / 3, a.standing);
    }
    expect(yawOf(a.l)).not.toBe(GATE_OPEN_RAD); // it did move
    expect(made).toEqual({ Quaternion: 0, Vector3: 0, Matrix4: 0, Euler: 0 });
  });

  // Mutation: a sim write added to update (`st.gateTimer[rig.s] = 0`).
  it('writes nothing to the sim', () => {
    const a = rig();
    a.sim.state[0] = GATE_OPENING;
    a.sim.timer[0] = 13;
    const before = [...a.sim.state, ...a.sim.timer, ...a.sim.alive];
    for (let i = 0; i < 20; i++) a.layer.update(i * 50, 0.5, a.standing);
    expect([...a.sim.state, ...a.sim.timer, ...a.sim.alive]).toEqual(before);
  });

  // Mutation: also rotate `frame` / the root in `update`, or write into the shared geometry.
  it('touches only the two leaf nodes: the frame and the geometry are byte-identical', () => {
    const a = rig();
    const frame = a.root.getObjectByName('frame') as THREE.Mesh;
    const geo = frame.geometry;
    const pos = Array.from(geo.attributes.position.array);
    const mat = frame.matrix.elements.slice();
    a.settle(GATE_OPEN, 0);
    expect(frame.geometry).toBe(geo);
    expect(Array.from(frame.geometry.attributes.position.array)).toEqual(pos);
    expect(frame.matrix.elements).toEqual(mat);
    expect(a.root.quaternion.angleTo(new THREE.Quaternion())).toBe(0);
  });
});

describe('a gate GLB without both leaf nodes', () => {
  // Mutation: `missingGateLeaves` returns [] (or only tests leaf_l).
  it('names exactly the missing nodes, whichever one or both', () => {
    expect(missingGateLeaves(gateTree())).toEqual([]);
    expect(missingGateLeaves(gateTree('x', { l: false, r: true }))).toEqual(['leaf_l']);
    expect(missingGateLeaves(gateTree('x', { l: true, r: false }))).toEqual(['leaf_r']);
    expect(missingGateLeaves(gateTree('x', { l: false, r: false }))).toEqual(['leaf_l', 'leaf_r']);
  });

  // Mutation: delete the `reported.has` guard, or the console.error.
  it('says so ONCE per type, naming buildings/<type>.glb and the missing nodes, and binds nothing', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sim = fake();
    const layer = new GateArtLayer(sim);
    const half = gateTree('x', { l: true, r: false });
    expect(layer.bind(0, 'compound_gate', half)).toBe(false);
    expect(layer.bind(0, 'compound_gate', half)).toBe(false);
    expect(layer.count).toBe(0);
    expect(err).toHaveBeenCalledTimes(1);
    const msg = String(err.mock.calls[0][0]);
    expect(msg).toContain('buildings/compound_gate.glb');
    expect(msg).toContain('"leaf_r"');
    expect(msg).not.toContain('"leaf_l"');
    // A different type is a different report.
    layer.bind(0, 'compound_gate_ns', gateTree('z', { l: false, r: false }));
    expect(err).toHaveBeenCalledTimes(2);
    expect(String(err.mock.calls[1][0])).toMatch(/"leaf_l" or "leaf_r"/);
    // The shared set is what keeps the proxy from a second report.
    const shared = new Set<string>();
    reportGateLeavesMissing('compound_gate', ['leaf_l'], shared);
    reportGateLeavesMissing('compound_gate', ['leaf_l'], shared);
    expect(err).toHaveBeenCalledTimes(3);
  });
});
