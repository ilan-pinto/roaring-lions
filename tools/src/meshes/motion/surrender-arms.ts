/**
 * The surrender's own arms (GH-2817): a sleeved upper arm, a sleeved forearm with an open hand and a liner in the
 * armhole (`art/parts/hands/open_arm_lib.glb`), shown ONLY in `surrenderIn` and `surrender`, from the key where his
 * hands leave the rifle. The figure's own arms are too short above the elbow to put a hand beside the ear with the
 * elbow down.
 *
 * Seven bones a man, every one a LEAF under the spine, so none becomes a ragdoll body:
 *   openup_L/R, openfore_L/R  the new arm; scaled 0 in every other clip
 *   openliner                 the armhole liners; scaled 0 in every other clip
 *   shball_L/R                the figure's flat shoulder balls, off the spine: they leave with the old arms. One bone
 *                             each: both on one would be as wide as the shoulders, a limb to the ragdoll's ropes
 * The swap is a STEP scale key, so nothing is ever drawn half size.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Document, Node } from '@gltf-transform/core';
import { addVertex, dominant, readPrim, vert, writePrim, type PartMesh, type PrimData } from '../hands-geometry';
import { addBone, writeTrack } from './edit';
import { add, cross, dot, len, norm, qbasis, qconj, qmul, qnorm, qrot, qslerp, scale, sub, type Q, type V3, type Xf } from './math';
import { Rig, tracksOf, type Pose, type RestVertex } from './rig';

const LIB = path.join(fileURLToPath(new URL('../../../..', import.meta.url)), 'art', 'parts', 'hands', 'open_arm_lib.glb');
/** The figure's flat shoulder ball: a closed shell of the spine's own with no texture area, centred on the shoulder
 *  pivot (to the pose the rig was cut in: up to 31 mm off). 72 triangles on some bodies, 42 on others. */
const BALL_CENTRE_M = 0.05;
const BALL_MIN_TRIANGLES = 40;

/** One man's own surrender, clip data only. */
export interface ManArms {
  /** The middle of his palms over ear height, metres. */
  readonly rise: number;
  /** The head's bow, degrees. */
  readonly head: number;
  /** Each forearm's lean in toward the head, degrees: anatomical right, left. */
  readonly lean: readonly [number, number];
  /** Each upper arm's angle forward of straight out, degrees: anatomical right, left. The head sits to one side of
   *  the shoulders, so the two arms differ to hold the hands evenly beside it. */
  readonly forward: readonly [number, number];
}
export const OPEN_ARM_TEAMS: Readonly<Record<string, readonly ManArms[]>> = {
  sarim_rifles: [
    { rise: -0.01, head: 10, lean: [20, 14], forward: [32, 18] },
    { rise: 0.02, head: 18, lean: [20, 13], forward: [32, 18] },
    { rise: -0.045, head: 6, lean: [22, 17], forward: [32, 20] },
  ],
  militia_cell: [
    { rise: -0.04, head: 10, lean: [20, 14], forward: [32, 18] },
    { rise: -0.01, head: 18, lean: [20, 13], forward: [32, 18] },
  ],
  atgm_cell: [
    { rise: -0.04, head: 10, lean: [10, 15], forward: [32, 18] },
    { rise: -0.01, head: 18, lean: [7, 13], forward: [32, 18] },
  ],
  mortar_crew: [
    { rise: -0.04, head: 10, lean: [10, 4], forward: [32, 18] },
    { rise: -0.01, head: 18, lean: [7, 1], forward: [32, 18] },
  ],
  rpg_team: [
    { rise: -0.048, head: 10, lean: [16, 17.1], forward: [24, 16] },
    { rise: -0.022, head: 18, lean: [15, 11.9], forward: [28, 14] },
  ],
  manpad_team: [
    { rise: -0.04, head: 10, lean: [20, 14], forward: [32, 18] },
    { rise: -0.01, head: 18, lean: [20, 13], forward: [32, 18] },
  ],
  recoilless_team: [
    { rise: -0.045, head: 10, lean: [20, 14], forward: [32, 18] },
    { rise: -0.015, head: 18, lean: [20, 13], forward: [32, 18] },
  ],
};
/** The forearm's forward tip. */
const FOREARM_FORWARD_DEG = 4;
/** The armhole liner sits at least this far behind the shirt's own wall, m. */
const LINER_BEHIND_M = 0.005;
/** ...the wall read at the vertex's place and this far round it, so a vertex over the hole takes the rim's depth. */
const LINER_ROUND_M = [0, 0.02, 0.04] as const;
/** A column moves inward no nearer the man's midline than this; past it the lens's outline comes in toward its
 *  middle instead (a chest that narrows to the front would otherwise drag a corner deep enough to come out the other
 *  side). The midline, not the pivot, is the measure: a crew rig's pivot can stand 100 mm proud of its chest. */
const LINER_FROM_MIDLINE_M = 0.06;
const LINER_DRAW_IN = [1, 0.85, 0.7, 0.55, 0.4, 0.25] as const;

const deg = (d: number): number => (d * Math.PI) / 180;

/** The libraries' parts are read once, synchronously: the motion step is synchronous. */
let library: { parts: Map<string, PartMesh>; figures: Record<string, { upper_m: number }> } | null = null;
export async function loadOpenArms(): Promise<void> {
  if (library) return;
  const { readParts } = await import('../hands-geometry');
  const { parts, sceneExtras } = await readParts(LIB);
  const lib = JSON.parse(sceneExtras.rl_open_arm_lib as string) as { figures: Record<string, { upper_m: number }> };
  library = { parts, figures: lib.figures };
}
await loadOpenArms();

export const ARMS_NODE = 'surrender_arms';
/** The worn arms' parts, each on a bone of its name that rests at no size (`mesh_openings.ts` reads them by these names). */
export const OPEN_ARM_PARTS = ['openup_L', 'openup_R', 'openfore_L', 'openfore_R', 'openliner'] as const;
const PARTS = OPEN_ARM_PARTS;

/** Bone `_L` is the anatomical right (+Z) arm, and takes the library's `_R` part. */
const libSide = (bone: 'L' | 'R'): 'R' | 'L' => (bone === 'L' ? 'R' : 'L');

function mesh(id: string, kind: string, side: 'L' | 'R'): PartMesh {
  const m = library!.parts.get(`inf_${kind}_${id}_${libSide(side)}`);
  if (!m) throw new Error(`${id}: the open-arm library has no inf_${kind}_${id}_${libSide(side)}`);
  return m;
}

/** The vertices of the flat shell centred on each shoulder pivot: corners of one place are one vertex. */
function shoulderBalls(U: PrimData, spineJoint: number, shoulders: readonly V3[]): number[][] {
  const flat: number[][] = [];
  for (let f = 0; f < U.idx.length / 3; f++) {
    const t = [U.idx[f * 3], U.idx[f * 3 + 1], U.idx[f * 3 + 2]];
    if (t.some((i) => dominant(U, i) !== spineJoint)) continue;
    const [a, b, c] = t;
    const area = Math.abs((U.uv[b * 2] - U.uv[a * 2]) * (U.uv[c * 2 + 1] - U.uv[a * 2 + 1]) - (U.uv[c * 2] - U.uv[a * 2]) * (U.uv[b * 2 + 1] - U.uv[a * 2 + 1])) / 2;
    if (area <= 1e-7) flat.push(t);
  }
  const place = (i: number): string => vert(U, i).map((x) => Math.round(x * 1e5)).join();
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    const up = parent.get(k) ?? k;
    if (up === k) return k;
    const top = find(up);
    parent.set(k, top);
    return top;
  };
  for (const [a, b, c] of flat) for (const i of [b, c]) parent.set(find(place(i)), find(place(a)));
  const shells = new Map<string, number[][]>();
  for (const t of flat) shells.set(find(place(t[0])), [...(shells.get(find(place(t[0]))) ?? []), t]);
  return shoulders.map((s) =>
    [...shells.values()]
      .filter((shell) => {
        if (shell.length < BALL_MIN_TRIANGLES) return false;
        const pts = shell.flat().map((i) => vert(U, i));
        const mid = [0, 1, 2].map((k) => (Math.min(...pts.map((p) => p[k])) + Math.max(...pts.map((p) => p[k]))) / 2) as unknown as V3;
        return len(sub(mid, s)) <= BALL_CENTRE_M;
      })
      .flat(2),
  );
}

/**
 * The liner as this figure's shirt allows it (GH-2817: the library's lens, 40 mm inside the pivot, stood up to 45 mm
 * proud of a shirt that is 30 to 80 mm inside it at the armhole, a disc on his chest). Each column of the lens moves
 * inward, along the man's side axis, until it is behind the wall there and round it; it keeps its outline and its
 * thickness, and never moves out.
 */
function behindTheShirt(part: PartMesh, at: V3, side: 1 | -1, shirt: readonly (readonly V3[])[], midZ: number): PartMesh {
  /** The pivot's own distance from the midline. */
  const half = (at[2] - midZ) * side;
  /** The shirt's outermost point on the line through (x, y), outward of the pivot; NaN over a hole. */
  const wall = (x: number, y: number): number => {
    let best = -Infinity;
    for (const [a, b, c] of shirt) {
      const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(det) < 1e-9) continue;
      const u = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / det;
      const v = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / det;
      if (u < 0 || v < 0 || u + v > 1) continue;
      best = Math.max(best, ((1 - u - v) * a[2] + u * b[2] + v * c[2] - at[2]) * side);
    }
    // a "wall" across the midline is the far side of the chest, seen through the hole
    return best > -half ? best : NaN;
  };
  /** The library lens's outermost depth: its centre plane and half its thickness. */
  let outer = -Infinity;
  for (let i = 0; i < part.pos.length / 3; i++) outer = Math.max(outer, part.pos[i * 3 + 2] * side);
  const pos = Array.from(part.pos);
  for (let i = 0; i < pos.length / 3; i++) {
    /** The shallowest wall round the vertex drawn in to `f` of its place. */
    const read = (f: number): number => {
      let least = Infinity;
      for (const r of LINER_ROUND_M) {
        for (let k = 0; k < (r ? 8 : 1); k++) {
          const w = wall(at[0] + f * part.pos[i * 3] + r * Math.cos((k * Math.PI) / 4), at[1] + f * part.pos[i * 3 + 1] + r * Math.sin((k * Math.PI) / 4));
          if (w < least) least = w;
        }
      }
      return least;
    };
    const move = (least: number): number => (least === Infinity ? 0 : Math.min(0, least - LINER_BEHIND_M - outer));
    const deepest = Math.max(0, half + outer - LINER_FROM_MIDLINE_M);
    const f = LINER_DRAW_IN.find((x) => move(read(x)) >= -deepest) ?? LINER_DRAW_IN[LINER_DRAW_IN.length - 1];
    pos[i * 3] *= f;
    pos[i * 3 + 1] *= f;
    pos[i * 3 + 2] += side * Math.max(-deepest, move(read(f)));
  }
  // flat shaded, every corner its own vertex: each face's normal again
  const nrm = Array.from(part.nrm);
  for (let f = 0; f < part.idx.length; f += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => part.idx[f + k]);
    const p = (i: number): V3 => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const n = cross(sub(p(b), p(a)), sub(p(c), p(a)));
    const l = len(n);
    if (l < 1e-12) continue;
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) nrm[i * 3 + k] = n[k] / l;
  }
  return { ...part, pos: new Float32Array(pos), nrm: new Float32Array(nrm) };
}

/** Put the arms on the figures, once: a file that has them is left alone. */
export function splitOpenArms(doc: Document, id: string, figures: readonly string[]): void {
  if (!OPEN_ARM_TEAMS[id] || new Rig(doc).has(`${figures[0]}_shball_L`)) return;
  const node = doc.getRoot().listNodes().find((n) => n.getName() === 'uniform' && n.getMesh())!;
  const prim = node.getMesh()!.listPrimitives()[0];
  const U = readPrim(prim);
  // the new parts, apart: their own skinned node, so the renderer can leave them undrawn
  const A: PrimData = { pos: [], nrm: [], uv: [], joints: [], weights: [], idx: [] };
  const spineAt = new Map<string, Xf>();
  for (const p of figures) {
    let rig = new Rig(doc);
    const spine = rig.node(`${p}_spine`);
    const spineRest = rig.restWorld.get(spine)!;
    spineAt.set(p, spineRest);
    const bone = (name: string, at: V3, r: Q = [0, 0, 0, 1]): number => {
      rig = new Rig(doc);
      const b = addBone(doc, rig, `${p}_${name}`, spine, { t: at, r, s: 1 });
      // The worn arms rest at no size (their inverse bind matrix is still taken at full size), so a file with no
      // animation running draws his own arms alone.
      if ((PARTS as readonly string[]).includes(name)) b.setScale([0, 0, 0]);
      return rig.skin.listJoints().indexOf(b);
    };
    const place = (part: PartMesh, at: V3, joint: number): void => {
      const base = A.pos.length / 3;
      for (let i = 0; i < part.pos.length / 3; i++) {
        addVertex(A, add(at, [part.pos[i * 3], part.pos[i * 3 + 1], part.pos[i * 3 + 2]]), [part.nrm[i * 3], part.nrm[i * 3 + 1], part.nrm[i * 3 + 2]], [part.uv[i * 2], part.uv[i * 2 + 1]], joint);
      }
      for (const i of part.idx) A.idx.push(base + i);
    };
    const shoulders = (['L', 'R'] as const).map((s) => rig.restWorld.get(rig.node(`${p}_upperarm_${s}`))!.t);
    // the balls, before anything is added
    const spineJoint = rig.skin.listJoints().indexOf(spine);
    const balls = shoulderBalls(U, spineJoint, shoulders);
    for (const [k, b] of balls.entries()) {
      if (b.length === 0) throw new Error(`${id} ${p}: no shoulder ball at shoulder ${k}`);
    }
    for (const [k, s] of (['L', 'R'] as const).entries()) {
      const ball = bone(`shball_${s}`, spineRest.t, spineRest.r);
      for (const i of new Set(balls[k])) U.joints[i * 4] = ball;
    }
    const shirt: V3[][] = [];
    for (let f = 0; f < U.idx.length / 3; f++) {
      const t = [U.idx[f * 3], U.idx[f * 3 + 1], U.idx[f * 3 + 2]];
      // the balls are bound to their own bones by now: what is left on the spine is shirt and vest
      if (t.every((i) => U.joints[i * 4] === spineJoint)) shirt.push(t.map((i) => vert(U, i)));
    }
    const liner = bone('openliner', spineRest.t);
    for (const [k, s] of (['L', 'R'] as const).entries()) {
      const up = bone(`openup_${s}`, shoulders[k]);
      place(mesh(id, 'upperarm', s), shoulders[k], up);
      const elbow = add(shoulders[k], [0, library!.figures[id].upper_m, 0]);
      const fore = bone(`openfore_${s}`, elbow);
      place(mesh(id, 'forearm', s), elbow, fore);
      place(mesh(id, 'hand', s), elbow, fore);
      place(behindTheShirt(mesh(id, 'liner', s), shoulders[k], Math.sign(shoulders[k][2] - spineRest.t[2]) as 1 | -1, shirt, spineRest.t[2]), shoulders[k], liner);
    }
  }
  writePrim(prim, U);
  addArmsNode(doc, node, A);
  // hidden in every clip the file already has; the two surrender clips key them themselves
  const rig = new Rig(doc);
  for (const anim of doc.getRoot().listAnimations()) {
    const times = [...tracksOf(anim).values()].flatMap((t) => Array.from(t.times));
    const ends = [Math.min(...times), Math.max(...times)];
    for (const p of figures) {
      for (const name of PARTS) writeTrack(doc, anim, rig.node(`${p}_${name}`), 'scale', ends, [0, 0, 0, 0, 0, 0]);
    }
  }
}

/** `surrender_arms`: one skinned mesh on the same skin, the same material and the same attribute layout as `uniform`
 *  (so the renderer may merge it with the body, or keep it apart), holding the new parts and nothing else. */
function addArmsNode(doc: Document, uniform: Node, d: PrimData): void {
  const buffer = doc.getRoot().listBuffers()[0];
  const acc = (type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4', array: Float32Array<ArrayBuffer> | Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const prim = doc
    .createPrimitive()
    .setMaterial(uniform.getMesh()!.listPrimitives()[0].getMaterial())
    .setAttribute('POSITION', acc('VEC3', new Float32Array(d.pos)))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array(d.nrm)))
    .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(d.uv)))
    .setAttribute('JOINTS_0', acc('VEC4', new Uint8Array(d.joints)))
    .setAttribute('WEIGHTS_0', acc('VEC4', new Float32Array(d.weights)))
    .setIndices(acc('SCALAR', new Uint16Array(d.idx)));
  const node = doc.createNode(ARMS_NODE).setMesh(doc.createMesh(ARMS_NODE).addPrimitive(prim)).setSkin(uniform.getSkin()).setExtras({ rl_role: 'uniform' });
  const parent = uniform.getParentNode();
  if (parent) parent.addChild(node);
  else doc.getRoot().listScenes()[0].addChild(node);
}

/** The hand past the sleeve's hem, metres along the forearm from the elbow. */
const HAND_FROM_M = 0.262;
/** The vertex mean of a hand part, in the forearm's frame: the middle of the palm. */
function palmLocal(id: string, side: 'L' | 'R'): V3 {
  const m = mesh(id, 'hand', side);
  const past = new Map<string, V3>();
  for (let i = 0; i < m.pos.length / 3; i++) {
    const p: V3 = [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]];
    if (p[1] > HAND_FROM_M) past.set(p.join(), p);
  }
  return scale([...past.values()].reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / past.size);
}

/** A frame whose +Y runs along `y` and whose -Z is `towards` squared off `y`. */
function frameY(y: V3, towards: V3): Q {
  const z = norm(scale(sub(towards, scale(y, dot(towards, y))), -1));
  return qbasis(cross(y, z), y);
}

export interface ArmInput {
  readonly upper: Node;
  readonly fore: Node;
  readonly side: 1 | -1;
  /** The old hand's middle, rest mesh, and its palm's normal at rest. */
  readonly palm: V3;
  readonly normal: V3;
}
export interface ManInput {
  readonly prefix: string;
  readonly root: Node;
  readonly spine: Node;
  readonly arms: readonly ArmInput[];
}

/** What one arm is at one pose, world. */
interface Solved {
  readonly up: Xf;
  readonly fore: Xf;
}

export interface OpenArms {
  /**
   * Key the new arms into `pose` (the old arms' own motion already in it). `v` is how far up he is, 0 at the swap and
   * before; `shown` is whether the swap has happened.
   */
  apply(pose: Pose, v: number, shown: boolean): void;
  /** The bones whose scale steps. */
  readonly stepped: readonly Node[];
  readonly nodes: readonly Node[];
  /** The bones that may hold one pose while hidden. */
  readonly hiddenHold: readonly Node[];
  readonly lines: readonly string[];
}

/**
 * `from`, when given, is the body's pose at the swap: the arms then TURN from where the old hands held to where they
 * end, at one rate each, carried by the chest, instead of being solved for the hand's path at every key. For a man
 * who lets go so late that the solved path would whip his forearms round in a few keys.
 */
export function openArms(rig: Rig, id: string, men: readonly ManInput[], verts: readonly RestVertex[], up: Pose, from?: Pose): OpenArms {
  const table = OPEN_ARM_TEAMS[id];
  const Lu = library!.figures[id].upper_m;
  const carry = (pose: Pose, joint: Node, p: V3): V3 => {
    const w = rig.worldOf(joint, pose);
    return add(w.t, qrot(qmul(w.r, qconj(rig.restWorld.get(joint)!.r)), sub(p, rig.restWorld.get(joint)!.t)));
  };
  const manFrame = (pose: Pose, root: Node): Q => qnorm(qmul(rig.worldOf(root, pose).r, qconj(rig.restWorld.get(root)!.r)));
  const lines: string[] = [];

  const arms = men.flatMap((m, i) => {
    const own = table[i % table.length];
    const head = verts.filter((v) => v.role === 'face' && v.joint.getName() === `${m.prefix}_head`).map((v) => carry(up, v.joint, v.p)[1]);
    const ear = (Math.min(...head) + Math.max(...head)) / 2;
    return m.arms.map((a) => {
      const s = a.upper.getName().endsWith('_L') ? 'L' : 'R';
      const local = palmLocal(id, s);
      const reach = len(local);
      const frame = manFrame(up, m.root);
      const forward = qrot(frame, [1, 0, 0]);
      const S = rig.worldOf(a.upper, up).t;
      const lean = own.lean[a.side > 0 ? 0 : 1];
      const ahead = own.forward[a.side > 0 ? 0 : 1];
      const at = (drop: number): { u: V3; f: V3; palm: V3; foreQ: Q; E: V3 } => {
        const d = deg(drop), fw = deg(ahead), i2 = deg(lean), g = deg(FOREARM_FORWARD_DEG);
        const u = qrot(frame, [Math.cos(d) * Math.sin(fw), -Math.sin(d), a.side * Math.cos(d) * Math.cos(fw)]);
        const f = qrot(frame, norm([Math.sin(g), Math.cos(g) * Math.cos(i2), -a.side * Math.cos(g) * Math.sin(i2)]));
        // palm forward, the wrist straight: the forearm's own -Z looks the way he does
        const foreQ = frameY(f, forward);
        const E = add(S, scale(u, Lu));
        return { u, f, E, foreQ, palm: add(E, qrot(foreQ, local)) };
      };
      // the elbow's drop is what gives: find it from the hand's height
      const want = ear + own.rise;
      let lo = -40, hi = 40;
      for (let k = 0; k < 50; k++) {
        const mid = (lo + hi) / 2;
        if (at(mid).palm[1] > want) lo = mid;
        else hi = mid;
      }
      const final = at(lo);
      if (Math.abs(final.palm[1] - want) > 0.002) throw new Error(`${id} ${m.prefix}: no elbow angle puts the palm at ${want.toFixed(3)} m`);
      lines.push(`${m.prefix} ${a.side > 0 ? 'right' : 'left'} arm: elbow ${lo.toFixed(1)} deg below level, palm ${(want - ear).toFixed(3)} m over the ear`);
      const oldFinal = carry(up, a.fore, a.palm);
      const elbowDir = sub(final.E, S);
      const chord = norm(sub(final.palm, S));
      return { m, a, s, local, reach, delta: sub(final.palm, oldFinal), pole: norm(sub(elbowDir, scale(chord, dot(elbowDir, chord)))) };
    });
  });

  const solve = (arm: (typeof arms)[number], pose: Pose, v: number): Solved => {
    const { a, m, local, reach } = arm;
    const frame = manFrame(pose, m.root);
    const S = rig.worldOf(a.upper, pose).t;
    const P = add(carry(pose, a.fore, a.palm), scale(arm.delta, v));
    const span = len(sub(P, S));
    if (span > Lu + reach - 1e-4) throw new Error(`${id} ${m.prefix}: the new arm cannot reach ${span.toFixed(3)} m`);
    const dir = norm(sub(P, S));
    // the elbow: where the old one points while the hands are on the rifle, the surrender's own place at the end
    const old = sub(rig.worldOf(a.fore, pose).t, S);
    const oldPole = norm(sub(old, scale(dir, dot(old, dir))));
    const wish = add(scale(oldPole, 1 - v), scale(arm.pole, v));
    const pole = norm(sub(wish, scale(dir, dot(wish, dir))));
    const cosA = Math.max(-1, Math.min(1, (Lu * Lu + span * span - reach * reach) / (2 * Lu * span)));
    const E = add(S, add(scale(dir, Lu * cosA), scale(pole, Lu * Math.sqrt(1 - cosA * cosA))));
    const along = norm(sub(P, E));
    // the palm: as the old hand holds, turning to face the way he does
    const held = qrot(qmul(rig.worldOf(a.fore, pose).r, qconj(rig.restWorld.get(a.fore)!.r)), a.normal);
    const face = norm(add(scale(held, 1 - v), scale(qrot(frame, [1, 0, 0]), v)));
    const l1 = norm(local);
    const l2 = norm(sub([0, 0, -1], scale(l1, -l1[2])));
    const t2 = norm(sub(face, scale(along, dot(face, along))));
    const foreQ = qnorm(qmul(qbasis(along, t2), qconj(qbasis(l1, l2))));
    const u = norm(sub(E, S));
    return { up: { t: S, r: frameY(u, along), s: 1 }, fore: { t: E, r: foreQ, s: 1 } };
  };

  /** The two arms' attitudes against the chest at the swap and at the end, by arm. */
  const ends = from && new Map(arms.map((arm) => {
    const rel = (pose: Pose, v: number): [Q, Q] => {
      const chest = qconj(rig.worldOf(arm.m.spine, pose).r);
      const x = solve(arm, pose, v);
      return [qnorm(qmul(chest, x.up.r)), qnorm(qmul(chest, x.fore.r))];
    };
    return [arm, [rel(from, 0), rel(up, 1)] as const];
  }));
  const turned = (arm: (typeof arms)[number], pose: Pose, v: number): Solved => {
    const [a, b] = ends!.get(arm)!;
    const chest = rig.worldOf(arm.m.spine, pose).r;
    const S = rig.worldOf(arm.a.upper, pose).t;
    const u = qnorm(qmul(chest, qslerp(a[0], b[0], v)));
    return { up: { t: S, r: u, s: 1 }, fore: { t: add(S, qrot(u, [0, Lu, 0])), r: qnorm(qmul(chest, qslerp(a[1], b[1], v))), s: 1 } };
  };

  const bone = (p: string, name: string): Node => rig.node(`${p}_${name}`);
  const stepped = men.flatMap((m) => [...PARTS.map((n) => bone(m.prefix, n)), bone(m.prefix, 'shball_L'), bone(m.prefix, 'shball_R'), ...m.arms.map((a) => a.upper)]);
  return {
    stepped,
    nodes: [...new Set(stepped)],
    hiddenHold: men.flatMap((m) => PARTS.filter((n) => n !== 'openliner').map((n) => bone(m.prefix, n))),
    lines,
    apply(pose, v, shown) {
      for (const arm of arms) {
        const x = ends && shown ? turned(arm, pose, v) : solve(arm, pose, v);
        for (const [name, w] of [[`openup_${arm.s}`, x.up], [`openfore_${arm.s}`, x.fore]] as const) {
          const n = bone(arm.m.prefix, name);
          pose.set(n, { ...rig.localFor(n, w, pose), s: shown ? 1 : 0 });
        }
      }
      for (const m of men) {
        pose.set(bone(m.prefix, 'openliner'), { ...rig.rest.get(bone(m.prefix, 'openliner'))!, s: shown ? 1 : 0 });
        for (const s of ['L', 'R'] as const) pose.set(bone(m.prefix, `shball_${s}`), { ...rig.rest.get(bone(m.prefix, `shball_${s}`))!, s: shown ? 0 : 1 });
        for (const a of m.arms) pose.set(a.upper, { ...pose.get(a.upper)!, s: shown ? 0 : 1 });
      }
    },
  };
}
