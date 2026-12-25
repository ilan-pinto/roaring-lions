/**
 * GH-3184: the treating hands on a casualty who is not the KDF soldier.
 *
 * The medics' `treat` clip was made on the soldier, whose chest is deep with his vest. A civilian is thinner, and the hands stopped
 * 5 to 20 cm over him. Each hand is brought down onto the casualty's own shape (`TopOf`), its arm bent at the shoulder and the elbow
 * as an arm bends; the clip's own working movement stays. After the mixer, and off again before it (`liftHands`).
 *
 * Presentation only.
 */
import * as THREE from 'three';

/** How high a casualty is, metres over the ground, at (x ahead, z right) of the middle of him; null beside him. */
export type TopOf = (x: number, z: number) => number | null;

const CELL_M = 0.04;
/** From the middle of a hand to its palm, metres. */
const PALM_M = 0.045;
/** A hand this far beside him still reaches over to him, metres. */
const BESIDE_M = 0.24;
/** No hand is moved further than this, metres. */
const REACH_M = 0.26;
/** The hand is down within about three times this, seconds. */
const SETTLE_S = 0.1;
/** The furthest vertices of a forearm from its elbow are its hand. */
const HAND_VERTICES = 40;

/** The casualty's upper surface, read off his vertices as he lies: `points` in his unit's frame, metres. */
export function topOf(points: readonly THREE.Vector3[]): TopOf {
  const cells = new Map<number, number>();
  const key = (i: number, j: number): number => (i + 500) * 1000 + j + 500;
  for (const p of points) {
    const k = key(Math.round(p.x / CELL_M), Math.round(p.z / CELL_M));
    cells.set(k, Math.max(cells.get(k) ?? -Infinity, p.y));
  }
  return (x, z) => {
    const [i, j] = [Math.round(x / CELL_M), Math.round(z / CELL_M)];
    let top = -Infinity;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) top = Math.max(top, cells.get(key(i + a, j + b)) ?? -Infinity);
    return top === -Infinity ? null : top;
  };
}

/** One arm of a medic. */
export interface HandRest {
  readonly upper: THREE.Object3D;
  readonly fore: THREE.Object3D;
  /** The middle of the hand, in the forearm's frame. */
  readonly tip: THREE.Vector3;
  /** How far the hand is moved now, in the world. */
  readonly by: THREE.Vector3;
  /** The clip's own pose of the two bones, and whether they are off it. */
  readonly clean: readonly [THREE.Quaternion, THREE.Quaternion];
  bent: boolean;
}

/** The arms of the figure whose bones start with `prefix`. */
export function handsOf(root: THREE.Object3D, prefix: string): HandRest[] {
  const out: HandRest[] = [];
  for (const side of ['L', 'R']) {
    const [upper, fore] = [root.getObjectByName(`${prefix}_upperarm_${side}`), root.getObjectByName(`${prefix}_forearm_${side}`)];
    const tip = upper && fore ? tipOf(root, fore) : null;
    if (upper && fore && tip) out.push({ upper, fore, tip, by: new THREE.Vector3(), clean: [new THREE.Quaternion(), new THREE.Quaternion()], bent: false });
  }
  return out;
}

/** By a geometry the medics are drawn from: each forearm's outermost points, in that bone's frame. */
const outer = new WeakMap<THREE.BufferGeometry, ReadonlyMap<string, readonly THREE.Vector3[]>>();

/** Read the hands off a medic's mesh. At load (`holdMeshTemplateOnGpu`): once he is on the graphics card his vertices are let go. */
export function recordHands(m: THREE.SkinnedMesh): void {
  const [p, index, weight] = [m.geometry.getAttribute('position'), m.geometry.getAttribute('skinIndex'), m.geometry.getAttribute('skinWeight')];
  const byBone = new Map<string, THREE.Vector3[]>();
  m.skeleton.bones.forEach((b, k) => {
    if (!/_forearm_[LR]$/.test(b.name)) return;
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < p.count; i++) {
      let w = 0;
      for (let c = 0; c < 4; c++) if (index.getComponent(i, c) === k) w += weight.getComponent(i, c);
      if (w > 0.5) points.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m.bindMatrix).applyMatrix4(m.skeleton.boneInverses[k]));
    }
    if (points.length > 0) byBone.set(b.name, outermost(points));
  });
  outer.set(m.geometry, byBone);
}

const outermost = (points: THREE.Vector3[]): THREE.Vector3[] => points.sort((a, b) => b.lengthSq() - a.lengthSq()).slice(0, HAND_VERTICES);

function tipOf(root: THREE.Object3D, fore: THREE.Object3D): THREE.Vector3 | null {
  const points: THREE.Vector3[] = [];
  root.traverse((o) => { points.push(...(outer.get((o as THREE.Mesh).geometry)?.get(fore.name) ?? [])); });
  if (points.length === 0) return null;
  const hand = outermost(points);
  return hand.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(hand.length);
}

/** The clip's own arms again. Before anything plays or updates a clip. */
export function liftHands(hands: readonly HandRest[]): void {
  for (const h of hands) {
    if (!h.bent) continue;
    h.upper.quaternion.copy(h.clean[0]);
    h.fore.quaternion.copy(h.clean[1]);
    h.bent = false;
  }
}

const local = new THREE.Vector3();
const to = new THREE.Vector3();
const [S, E, H, T, dir, pole] = Array.from({ length: 6 }, () => new THREE.Vector3());
const q = new THREE.Quaternion();
const parent = new THREE.Quaternion();

/** One frame, after the mixer. `him`: the casualty's unit root and his shape; null, and the hands go back to their clip. */
export function restHands(hands: readonly HandRest[], him: { readonly root: THREE.Object3D; readonly top: TopOf } | null, dt: number): void {
  if (hands.length === 0 || (him === null && hands.every((h) => h.by.lengthSq() === 0))) return;
  him?.root.updateMatrixWorld(true);
  for (const h of hands) {
    h.upper.updateWorldMatrix(true, true);
    H.copy(h.tip).applyMatrix4(h.fore.matrixWorld);
    to.set(0, 0, 0);
    if (him) {
      const goal = onHim(him.top, him.root.worldToLocal(local.copy(H)));
      if (goal) to.copy(him.root.localToWorld(goal)).sub(H);
    }
    h.by.lerp(to, 1 - Math.exp(-dt / SETTLE_S));
    if (h.by.lengthSq() < 1e-8) { h.by.set(0, 0, 0); continue; }
    h.clean[0].copy(h.upper.quaternion);
    h.clean[1].copy(h.fore.quaternion);
    h.bent = true;
    bend(h, T.copy(H).add(h.by));
  }
}

/** Where the hand at `p` lies on him, both in his unit's frame; null when he is out of its reach. */
function onHim(top: TopOf, p: THREE.Vector3): THREE.Vector3 | null {
  for (let r = 0; r <= BESIDE_M; r += CELL_M) {
    // Straight in to the line along the middle of him.
    const z = p.z - Math.sign(p.z) * Math.min(r, Math.abs(p.z));
    const y = top(p.x, z);
    if (y === null) continue;
    const goal = new THREE.Vector3(p.x, y + PALM_M, z);
    return goal.distanceTo(p) <= REACH_M ? goal : null;
  }
  return null;
}

/** Turn `bone` by `by`, given in the world. */
function turnWorld(bone: THREE.Object3D, by: THREE.Quaternion): void {
  bone.parent!.getWorldQuaternion(parent);
  bone.quaternion.premultiply(parent).premultiply(by).premultiply(parent.invert());
  bone.updateWorldMatrix(false, true);
}

/** Shoulder and elbow, so that the hand is at `goal`; the elbow stays on its own side. */
function bend(h: HandRest, goal: THREE.Vector3): void {
  h.upper.getWorldPosition(S);
  h.fore.getWorldPosition(E);
  const [a, b] = [E.distanceTo(S), H.distanceTo(E)];
  dir.copy(goal).sub(S);
  const d = Math.min(a + b - 1e-4, Math.max(Math.abs(a - b) + 1e-4, dir.length()));
  dir.normalize();
  pole.copy(E).sub(S);
  pole.addScaledVector(dir, -pole.dot(dir)).normalize();
  const along = (a * a + d * d - b * b) / (2 * d);
  const elbow = S.clone().addScaledVector(dir, along).addScaledVector(pole, Math.sqrt(Math.max(0, a * a - along * along)));
  turnWorld(h.upper, q.setFromUnitVectors(E.sub(S).normalize(), elbow.sub(S).normalize()));
  h.fore.getWorldPosition(E);
  H.copy(h.tip).applyMatrix4(h.fore.matrixWorld).sub(E).normalize();
  turnWorld(h.fore, q.setFromUnitVectors(H, dir.copy(goal).sub(E).normalize()));
}
