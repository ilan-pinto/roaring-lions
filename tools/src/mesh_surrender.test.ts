// GH-2817, the surrender pilot (`motion/surrender.ts`): the gates on the SHIPPED
// source bytes of every team that surrenders. Nothing under the ground is `mesh_gait.test.ts`'s
// own census, and facing is its facing sweep; both read these two clips too.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NodeIO, type Document, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { beforeAll, describe, expect, it } from 'vitest';
import { add, apply, cross, dot, len, qangle, qconj, qmul, qrot, scale, sub, type V3 } from './meshes/motion/math';
import { clipRange, Rig, tracksOf, type Pose } from './meshes/motion/rig';
import { applySurrender, dropSurrender } from './meshes/motion/surrender';

/** How high a weapon may stand lying at rest, metres: a rifle's 0.12, unless a man's is named. Three tubes are
 *  named, each because no lie is under its least thickness over every orientation: the RPG launcher 0.172 m (bell,
 *  sight and grips), the MANPAD tube 0.231 m, the recoilless gun 0.271 m. */
const FLAT_M = 0.12;

/** The teams that surrender: their men, which of them lay a weapon down, and whether a weapon on a stand stays up.
 *  Literals, so a team or a man that fell out of the step is still asked for. */
interface Team {
  readonly id: string;
  readonly men: readonly string[];
  readonly armed: readonly string[];
  /** `surrenderIn` is settled from here, s. */
  readonly settledS: number;
  readonly highM?: Readonly<Record<string, number>>;
  readonly stand?: true;
  /** A man whose shipped huddle already touches the stand (the ATGM gunner, his hand at his launcher): his forearms
   *  alone may, and only up to `untilS`. */
  readonly onStand?: { readonly man: string; readonly untilS: number };
  /** A man who drops an optic from his face to hang on his chest. */
  readonly optic?: string;
  /** A gun an importer welded to a forearm, now on its own bone: it must still go where the forearm goes. */
  readonly welded?: { readonly gun: string; readonly forearm: string };
  /** The team draws the surrender's own arms (`surrender_arms`) from the key its hands leave the weapon. */
  readonly worn?: true;
  /** The worn upper arm, pivot to elbow, m: 0.31 on every team's figure but the taller RPG men. */
  readonly upperArmM?: number;
  /** When the hands leave the weapon, s: the arms are swapped on the next key. */
  readonly offS?: number;
}
const TEAMS: readonly Team[] = [
  { id: 'sarim_rifles', men: ['sar0', 'sar1', 'sar2'], armed: ['sar0', 'sar1', 'sar2'], settledS: 1.52, worn: true, offS: 1.05 },
  { id: 'rpg_team', men: ['rpg_fire', 'rpg_load'], armed: ['rpg_fire', 'rpg_load'], settledS: 1.58, highM: { rpg_fire: 0.19 }, worn: true, offS: 1.2, upperArmM: 0.336 },
  { id: 'militia_cell', men: ['mil0', 'mil1'], armed: ['mil0', 'mil1'], settledS: 1.52, worn: true, offS: 1.05 },
  { id: 'manpad_team', men: ['mpd_fire', 'mpd_spot'], armed: ['mpd_fire'], settledS: 1.58, highM: { mpd_fire: 0.24 }, optic: 'mpd_spot', worn: true, offS: 1.2 },
  { id: 'recoilless_team', men: ['rcl_fire', 'rcl_load'], armed: ['rcl_fire'], settledS: 1.58, highM: { rcl_fire: 0.28 }, welded: { gun: 'rcl_fire_weapon', forearm: 'rcl_fire_forearm_R' }, worn: true, offS: 1.37 },
  { id: 'mortar_crew', men: ['emtr_crew0', 'emtr_crew1'], armed: [], settledS: 1.3, stand: true, worn: true, offS: 0.4 },
  { id: 'atgm_cell', men: ['atgm_crew0', 'atgm_crew1'], armed: [], settledS: 1.3, stand: true, worn: true, offS: 0.4, onStand: { man: 'atgm_crew0', untilS: 0.25 } },
];
const CLIPS = ['surrenderIn', 'surrender'] as const;

/** Accepted teams whose weapon goes further into its own man than the limit allows, mm: open, not allowed. */
const INTO_HIMSELF_OPEN: Readonly<Record<string, number>> = { rpg_team: 65, militia_cell: 65 };

/** One vertex: its joint and its place in that joint's own frame. */
interface Vert {
  readonly joint: Node;
  readonly local: V3;
}
type Tri = readonly [Vert, Vert, Vert];
type P3 = readonly [V3, V3, V3];

/** Every skinned triangle of the file (rigid binding: one joint a vertex). */
function triangles(rig: Rig): Tri[] {
  const joints = rig.skin.listJoints();
  const ibm = rig.skin.getInverseBindMatrices()!.getArray()!;
  const out: Tri[] = [];
  for (const node of rig.skinNode) {
    for (const prim of node.getMesh()!.listPrimitives()) {
      const pos = prim.getAttribute('POSITION')!.getArray()!;
      const j = prim.getAttribute('JOINTS_0')!.getArray()!;
      const w = prim.getAttribute('WEIGHTS_0')!.getArray()!;
      const index = prim.getIndices()?.getArray() ?? Array.from({ length: pos.length / 3 }, (_, i) => i);
      const vert = (i: number): Vert => {
        let best = 0;
        for (let k = 1; k < 4; k++) if (w[i * 4 + k] > w[i * 4 + best]) best = k;
        const ji = j[i * 4 + best];
        const m = ibm.subarray(ji * 16, ji * 16 + 16);
        const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
        return {
          joint: joints[ji],
          local: [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]],
        };
      };
      for (let i = 0; i < index.length; i += 3) out.push([vert(index[i]), vert(index[i + 1]), vert(index[i + 2])]);
    }
  }
  return out;
}

function posed(rig: Rig, pose: Pose, tris: readonly Tri[]): P3[] {
  const world = rig.worlds(pose);
  const at = (v: Vert): V3 => apply(world(v.joint), v.local);
  return tris.map((t) => [at(t[0]), at(t[1]), at(t[2])] as const);
}

// -- distances between triangle soups ---------------------------------------

function pointTri(p: V3, [a, b, c]: P3): number {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return len(ap);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return len(bp);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return len(sub(ap, scale(ab, d1 / (d1 - d3))));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return len(cp);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return len(sub(ap, scale(ac, d2 / (d2 - d6))));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return len(sub(bp, scale(sub(c, b), (d4 - d3) / (d4 - d3 + d5 - d6))));
  const k = 1 / (va + vb + vc);
  return len(sub(ap, add(scale(ab, vb * k), scale(ac, vc * k))));
}

function segSeg(p: V3, q: V3, r: V3, s: V3): number {
  const d1 = sub(q, p), d2 = sub(s, r), w = sub(p, r);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, w), c = dot(d1, w), b = dot(d1, d2);
  const clamp = (x: number): number => Math.max(0, Math.min(1, x));
  if (a < 1e-12 && e < 1e-12) return len(w);
  let u = 0, v: number;
  const den = a * e - b * b;
  if (a >= 1e-12) u = den > 1e-12 ? clamp((b * f - c * e) / den) : 0;
  v = e < 1e-12 ? 0 : (b * u + f) / e;
  if (v < 0) { v = 0; u = a < 1e-12 ? 0 : clamp(-c / a); }
  else if (v > 1) { v = 1; u = a < 1e-12 ? 0 : clamp((b - c) / a); }
  return len(sub(add(p, scale(d1, u)), add(r, scale(d2, v))));
}

/** Does the segment pass through the triangle? */
function pierces(p: V3, q: V3, [a, b, c]: P3): boolean {
  const n = cross(sub(b, a), sub(c, a));
  const dp = dot(n, sub(p, a)), dq = dot(n, sub(q, a));
  if (dp * dq >= 0) return false;
  const x = add(p, scale(sub(q, p), dp / (dp - dq)));
  return [[a, b], [b, c], [c, a]].every(([s, e]) => dot(n, cross(sub(e, s), sub(x, s))) >= 0);
}

/** The nearer of two readings. A sliver with no area reads NaN (0/0) on `pointTri`; its edges are read by `segSeg`. */
const nearer = (best: number, m: number): number => (m < best ? m : best);

const bounds = (t: P3): [V3, V3] => [
  [0, 1, 2].map((k) => Math.min(t[0][k], t[1][k], t[2][k])) as V3,
  [0, 1, 2].map((k) => Math.max(t[0][k], t[1][k], t[2][k])) as V3,
];

/** The least distance between two soups, metres: 0 where they cross or one holds the
 *  other's point inside it. Reads no further than `far`. */
function soupDistance(one: readonly P3[], two: readonly P3[], far = 0.15): number {
  if (one.length === 0 || two.length === 0) throw new Error('surrender gate: an empty soup proves nothing');
  const boxes = two.map(bounds);
  let best = far;
  for (const t of one) {
    const [lo, hi] = bounds(t);
    for (let i = 0; i < two.length; i++) {
      const [blo, bhi] = boxes[i];
      const gap = Math.hypot(...[0, 1, 2].map((k) => Math.max(0, lo[k] - bhi[k], blo[k] - hi[k])));
      if (gap >= best) continue;
      const u = two[i];
      for (let e = 0; e < 3; e++) {
        if (pierces(t[e], t[(e + 1) % 3], u) || pierces(u[e], u[(e + 1) % 3], t)) return 0;
        best = nearer(best, pointTri(t[e], u));
        best = nearer(best, pointTri(u[e], t));
        for (let f = 0; f < 3; f++) best = nearer(best, segSeg(t[e], t[(e + 1) % 3], u[f], u[(f + 1) % 3]));
      }
    }
    // wholly inside a closed part: the generalised winding number of the soup about one point of it
    let winding = 0;
    for (const u of two) {
      const a = sub(u[0], t[0]), b = sub(u[1], t[0]), c = sub(u[2], t[0]);
      const la = len(a), lb = len(b), lc = len(c);
      winding += 2 * Math.atan2(dot(a, cross(b, c)), la * lb * lc + dot(a, b) * lc + dot(b, c) * la + dot(c, a) * lb);
    }
    if (Math.abs(winding / (4 * Math.PI)) > 0.75) return 0;
  }
  return best;
}

/** Is the point inside the closed parts of the soup (generalised winding number)? */
function holds(soup: readonly P3[], p: V3): boolean {
  let winding = 0;
  for (const u of soup) {
    const a = sub(u[0], p), b = sub(u[1], p), c = sub(u[2], p);
    const la = len(a), lb = len(b), lc = len(c);
    winding += 2 * Math.atan2(dot(a, cross(b, c)), la * lb * lc + dot(a, b) * lc + dot(b, c) * la + dot(c, a) * lb);
  }
  return Math.abs(winding / (4 * Math.PI)) > 0.5;
}

/** How far a weapon's point may sit inside the man laying it, metres: two screen pixels at zoom 2.5 (37.5 px a metre,
 *  26.7 mm a pixel). Under that an overlap cannot be told from a touch. */
const INTO_HIMSELF_M = 0.053;

// -- the files ---------------------------------------------------------------

function surrenderGates({ id, men: MEN, armed: ARMED, settledS, highM = {}, stand, onStand, optic, welded, worn, offS = 0, upperArmM = 0.31 }: Team): void {
const GLB = fileURLToPath(new URL(`../../art/meshes/${id}.glb`, import.meta.url));

let doc: Document;
let rig: Rig;
let all: Tri[];
let io: NodeIO;

beforeAll(async () => {
  io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  doc = await io.readBinary(new Uint8Array(readFileSync(GLB)));
  rig = new Rig(doc);
  all = triangles(rig);
});

const clip = (name: string) => {
  const a = doc.getRoot().listAnimations().find((x) => x.getName() === name);
  if (!a) throw new Error(`surrender gate: no clip ${name}`);
  return tracksOf(a);
};
const keysOf = (name: string): number[] =>
  [...new Set([...clip(name).values()].flatMap((t) => Array.from(t.times)))].sort((a, b) => a - b);
const poseAt = (name: string, t: number): Pose => rig.sample(clip(name), t);

/** The spine's forward lean, degrees from vertical, read off the bones alone: the line from the spine joint to the
 *  neck joint, in the man's own frame (+X is the way he faces at rest, turned by what his root has turned). */
function leanOf(pose: Pose, man: string): number {
  const w = rig.worlds(pose);
  const root = rig.node(`${man}_root`);
  const forward = qrot(qmul(w(root).r, qconj(rig.restWorld.get(root)!.r)), [1, 0, 0]);
  const up = sub(w(`${man}_neck`).t, w(`${man}_spine`).t);
  return (Math.atan2(dot(up, forward), up[1]) * 180) / Math.PI;
}

const onJoint = (re: RegExp): Tri[] => all.filter((t) => t.every((v) => re.test(v.joint.getName())));
/** The part of a forearm triangle `from` metres or more along the forearm's own run (elbow to furthest point). */
function clipPast(t: Tri, from: number): Tri[] {
  const along = (v: Vert): number => v.local[0] * BORE[0] + v.local[1] * BORE[1] + v.local[2] * BORE[2];
  const out: Vert[] = [];
  for (let i = 0; i < 3; i++) {
    const a = t[i], b = t[(i + 1) % 3];
    const da = along(a) - from, db = along(b) - from;
    if (da >= 0) out.push(a);
    if ((da < 0) !== (db < 0)) out.push({ joint: a.joint, local: add(a.local, scale(sub(b.local, a.local), da / (da - db))) });
  }
  return out.slice(2).map((c, i) => [out[0], out[i + 1], c] as Tri);
}
let BORE: V3 = [1, 0, 0];

/** A hand: the forearm's triangles more than 0.3 m from the elbow, or in its last 0.16 m on an arm
 *  whose part ends inside 0.4 m of it. */
const handTris = (man: string, side: 'L' | 'R'): Tri[] => {
  const fore = onJoint(new RegExp(`^${man}_forearm_${side}$`));
  const far = fore.flat().reduce((best, v) => (len(v.local) > len(best.local) ? v : best));
  const reach = len(far.local);
  BORE = scale(far.local, 1 / reach);
  const from = reach < 0.4 ? reach - 0.16 : 0.3;
  const whole = fore.filter((t) => t.every((v) => len(v.local) > from));
  // a kit-built crewman's hand is a few long faces: take every triangle that reaches into it, cut off at the wrist
  return whole.length > 10 ? whole : fore.flatMap((t) => clipPast(t, from));
};

/** The open hand, past the sleeve's hem: the worn forearm's triangles this far along it from the elbow. */
const WORN_HAND_FROM_M = 0.262;
const wornHand = (man: string, side: 'L' | 'R'): Tri[] => {
  const tris = onJoint(new RegExp(`^${man}_openfore_${side}$`)).filter((t) => t.every((v) => v.local[1] > WORN_HAND_FROM_M));
  if (tris.length < 200) throw new Error(`${man} ${side}: ${tris.length} triangles of open hand`);
  return tris;
};
/** Which arm is drawn at this pose. */
const isWorn = (pose: Pose, man: string, side: 'L' | 'R'): boolean => !!worn && rig.worlds(pose)(`${man}_openfore_${side}`).s > 0.5;
/** The hand on screen: the figure's own until the swap, the worn one after it. */
const hands = (pose: Pose, man: string, side: 'L' | 'R'): P3[] => posed(rig, pose, isWorn(pose, man, side) ? wornHand(man, side) : handTris(man, side));

describe('surrender: the two clips', () => {
  it('are there, at their lengths', () => {
    for (const [name, s] of [['surrenderIn', 1.6], ['surrender', 3]] as const) {
      const [lo, hi] = clipRange(clip(name));
      expect(lo).toBe(0);
      expect(hi).toBeCloseTo(s, 5);
      expect(keysOf(name).length).toBeGreaterThan(30);
    }
    for (const man of MEN) {
      for (const side of ['L', 'R'] as const) {
        const hand = handTris(man, side);
        expect(hand.length).toBeGreaterThan(10);
        // a hand, not a forearm: no point of it more than 0.17 m back from the furthest, or nearer the elbow than
        // 0.29 m on a long arm
        const reach = Math.max(...onJoint(new RegExp(`^${man}_forearm_${side}$`)).flat().map((v) => len(v.local)));
        const nearest = Math.min(...hand.flat().map((v) => len(v.local)));
        expect(nearest, `${man} ${side}`).toBeGreaterThanOrEqual(Math.min(0.29, reach - 0.17));
      }
    }
  });

  it('a re-run of the step writes the same bytes', async () => {
    const before = await io.readBinary(new Uint8Array(readFileSync(GLB)));
    applySurrender(before, id);
    expect(Buffer.from(await io.writeBinary(before)).equals(readFileSync(GLB))).toBe(true);
  }, 120_000);
});

// Watched red with FOREARM_IN_DEG 28 (the forearms tipped in toward the head): the least reads 0.0 mm. A 5 cm step
// (FOREARM_IN_DEG 7) stays green at 109 mm, because the hands rest 150 mm out.
describe('surrender: a hand never cuts into anything', () => {
  for (const name of CLIPS) {
    it(`${name}: every hand 10 mm or more off his own head and every other man and weapon, at every key`, () => {
      let least = { m: Infinity, at: '' };
      for (const t of keysOf(name)) {
        const pose = poseAt(name, t);
        for (const man of MEN) {
          const head = posed(rig, pose, onJoint(new RegExp(`^${man}_(head|neck)$`)));
          const others = posed(rig, pose, onJoint(new RegExp(`^(?!${man}_)(${MEN.join('|')})_(?!death)`)));
          for (const side of ['L', 'R'] as const) {
            const hand = hands(pose, man, side);
            for (const [what, soup] of [['own head', head], ['another man', others]] as const) {
              const m = soupDistance(hand, soup);
              if (m < least.m) least = { m, at: `${man} ${side} to ${what} at ${t.toFixed(3)} s` };
            }
          }
        }
      }
      console.log(`${id} surrender hands, ${name}: least ${(least.m * 1000).toFixed(1)} mm (${least.at})`);
      expect(least.m, least.at).toBeGreaterThanOrEqual(0.01);
    }, 600_000);
  }
});

/**
 * "Beside the head" has a far side too. The photos' pose (the plan's reference notes): elbows about 90 degrees, the
 * hands at crown height, clear of the head by less than a head's width. This figure's keffiyeh head is 0.30 m across,
 * so a hand more than 0.25 m from it is no longer beside it: it is a man stretching his arms out. The accepted pose
 * reads 0.150 m; the forearms tipped 20 degrees outward read past the bound.
 */
const HAND_FAR_M = 0.25;

describe('surrender: the hands stay beside the head', () => {
  it('every hand within 0.25 m of his own head at every settled key', () => {
    let far = { m: 0, at: '' };
    const settled = [
      ...keysOf('surrenderIn').filter((t) => t >= settledS - 1e-6).map((t) => ['surrenderIn', t] as const),
      ...keysOf('surrender').map((t) => ['surrender', t] as const),
    ];
    expect(settled.length).toBeGreaterThan(30);
    expect(settled.some(([name]) => name === 'surrenderIn')).toBe(true);
    for (const [name, t] of settled) {
      const pose = poseAt(name, t);
      for (const man of MEN) {
        const head = posed(rig, pose, onJoint(new RegExp(`^${man}_(head|neck)$`)));
        for (const side of ['L', 'R'] as const) {
          const m = soupDistance(hands(pose, man, side), head, 1);
          if (m > far.m) far = { m, at: `${man} ${side} in ${name} at ${t.toFixed(3)} s` };
        }
      }
    }
    console.log(`${id} surrender hands beside the head: furthest ${(far.m * 1000).toFixed(1)} mm (${far.at})`);
    expect(far.m, far.at).toBeLessThanOrEqual(HAND_FAR_M);
  }, 600_000);
});

if (ARMED.length) describe('surrender: the weapon is laid, not thrown', () => {
  const weapon = (man: string): Tri[] => onJoint(new RegExp(`^${man}_weapon$`));
  const points = (t: number, man: string): V3[] => posed(rig, poseAt('surrenderIn', t), weapon(man)).flat();
  const rest = (man: string): V3[] => points(1.6, man);

  // Two speeds: the weapon's CENTRE (thrown, or laid) and its FASTEST POINT (a rifle swung round as
  // it goes down moves its muzzle faster than its middle, and a swung muzzle reads as flung too).
  // Watched red on the fastest point alone: a spin about the weapon's own centre while it goes down
  // (`weaponAt`, 1.1 rad sin(pi u) about the vertical) leaves the centre at 0.99 and reads 2.24.
  it('its centre never faster than 1.0 m/s, and its fastest point never faster than 2.0 m/s', () => {
    let worst = 0;
    let tip = 0;
    const dt = 1 / 120;
    const centre = (p: V3[]): V3 => scale(p.reduce((a, q) => add(a, q), [0, 0, 0] as V3), 1 / p.length);
    for (const man of ARMED) {
      let was = points(0, man);
      for (let t = dt; t <= 1.6 + 1e-9; t += dt) {
        const now = points(t, man);
        worst = Math.max(worst, len(sub(centre(now), centre(was))) / dt);
        for (let i = 0; i < now.length; i++) tip = Math.max(tip, len(sub(now[i], was[i])) / dt);
        was = now;
      }
    }
    console.log(`${id} surrender weapon: centre peak ${worst.toFixed(3)} m/s, fastest point ${tip.toFixed(3)} m/s`);
    expect(worst).toBeGreaterThan(0.2);
    expect(worst, 'centre').toBeLessThanOrEqual(1.0);
    expect(tip, 'fastest point').toBeLessThanOrEqual(2.0);
  });

  it('comes to rest flat on the ground, 0.3-0.6 m ahead of the planted foot, clear of every man', () => {
    for (const man of ARMED) {
      const pts = rest(man);
      const ys = pts.map((p) => p[1]);
      const pose = poseAt('surrenderIn', 1.6);
      const w = rig.worlds(pose);
      const root = rig.node(`${man}_root`);
      const frame = qmul(w(root).r, qconj(rig.restWorld.get(root)!.r));
      const forward = qrot(frame, [1, 0, 0]);
      const mid = scale(pts.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / pts.length);
      // the planted foot is the one flat on the ground with its knee up: a squad rig's is under the higher knee, a
      // crew rig's (no foot bone) is the sole of its front shin, its lowest 0.1 m
      let foot: V3;
      let planted = 'f';
      if (rig.has(`${man}_shin_f`)) {
        const sole = posed(rig, pose, onJoint(new RegExp(`^${man}_shin_f$`))).flat();
        const floor = Math.min(...sole.map((p) => p[1]));
        const low = sole.filter((p) => p[1] < floor + 0.1);
        foot = scale(low.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / low.length);
      } else {
        planted = (['L', 'R'] as const).reduce((a, s) => (w(`${man}_shin_${s}`).t[1] > w(`${man}_shin_${a}`).t[1] ? s : a), 'L' as 'L' | 'R');
        foot = w(`${man}_foot_${planted}`).t;
      }
      const ahead = dot(sub(mid, foot), forward);
      const bodies = posed(rig, pose, onJoint(new RegExp(`^(${MEN.join('|')})_(?!weapon|death)`)));
      const clear = soupDistance(posed(rig, pose, weapon(man)), bodies);
      console.log(`${id} surrender rest ${man}: y ${Math.min(...ys).toFixed(4)}..${Math.max(...ys).toFixed(3)} m, ${ahead.toFixed(3)} m ahead of foot_${planted}, ${(clear * 1000).toFixed(0)} mm clear`);
      expect(Math.min(...ys), man).toBeGreaterThanOrEqual(0);
      expect(Math.max(...ys), man).toBeLessThanOrEqual(highM[man] ?? FLAT_M);
      expect(ahead, man).toBeGreaterThanOrEqual(0.3);
      expect(ahead, man).toBeLessThanOrEqual(0.6);
      expect(clear, man).toBeGreaterThanOrEqual(0.01);
    }
  }, 120_000);

  it('is down before the hands leave it: while it still moves, a hand is on it', () => {
    let worst = { m: 0, at: '' };
    for (const man of ARMED) {
      const final = rest(man);
      for (const t of keysOf('surrenderIn')) {
        const now = points(t, man);
        const toGo = Math.max(...now.map((p, i) => len(sub(p, final[i]))));
        if (toGo <= 0.01) continue;
        const pose = poseAt('surrenderIn', t);
        const gun = posed(rig, pose, weapon(man));
        const m = Math.min(...(['L', 'R'] as const).map((s) => soupDistance(posed(rig, pose, handTris(man, s)), gun, 1)));
        if (m > worst.m) worst = { m, at: `${man} at ${t.toFixed(3)} s, ${toGo.toFixed(3)} m still to go` };
      }
    }
    console.log(`${id} surrender hand on the weapon while it moves: worst ${(worst.m * 1000).toFixed(1)} mm (${worst.at})`);
    expect(worst.m, worst.at).toBeLessThanOrEqual(0.03);
  }, 120_000);
});

/**
 * No elbow flips. An arm that turns the long way, or bends to the other side between two keys, moves far in one step
 * while everything else moves a little: the elbow's own angle, and the upper arm's and forearm's attitudes, are read
 * at every key and half way between, and each step is held to a bound. A forearm mirrored about its upper arm keeps the
 * same elbow ANGLE, which is why the attitudes are read too.
 */
const ELBOW_STEP_DEG = 15;
const ARM_STEP_DEG = 25;

// The man laying it. His hands and forearms are meant to touch it, so only his head, trunk and legs are read: every
// weapon point inside one of them, and how deep, at every key of the way down and half way between.
if (ARMED.length) describe('surrender: a moving weapon does not pass through the man laying it', () => {
  const known = INTO_HIMSELF_OPEN[id];
  it(`no point deeper than ${known ?? INTO_HIMSELF_M * 1000} mm in his head, trunk or legs`, () => {
    const keys = keysOf('surrenderIn');
    const times = keys.flatMap((k, i) => (i + 1 < keys.length ? [k, (k + keys[i + 1]) / 2] : [k]));
    let worst = { m: 0, share: 0, at: '' };
    for (const man of ARMED) {
      const gun = onJoint(new RegExp(`^${man}_weapon$`));
      const parts = (['head|neck', 'spine|pelvis|shball', 'thigh|shin|foot|hip'] as const).map((re) => onJoint(new RegExp(`^${man}_(${re})(_[LRfr])?$`)));
      for (const t of times) {
        const pose = poseAt('surrenderIn', t);
        const points = [...new Map(posed(rig, pose, gun).flat().map((p) => [p.map((x) => x.toFixed(5)).join(), p])).values()];
        expect(points.length).toBeGreaterThan(20);
        for (const [i, part] of parts.entries()) {
          const soup = posed(rig, pose, part);
          expect(soup.length).toBeGreaterThan(8);
          const lo = [0, 1, 2].map((k) => Math.min(...soup.flat().map((p) => p[k])));
          const hi = [0, 1, 2].map((k) => Math.max(...soup.flat().map((p) => p[k])));
          let n = 0, deep = 0;
          for (const p of points) {
            if (p.some((x, k) => x < lo[k] || x > hi[k]) || !holds(soup, p)) continue;
            n++;
            deep = Math.max(deep, Math.min(...soup.map((u) => pointTri(p, u)).filter((d) => !Number.isNaN(d))));
          }
          if (deep > worst.m) worst = { m: deep, share: n / points.length, at: `${man} ${['head', 'trunk', 'legs'][i]} at ${t.toFixed(3)} s` };
        }
      }
    }
    console.log(`${id} surrender weapon into its man: deepest ${(worst.m * 1000).toFixed(1)} mm, ${(worst.share * 100).toFixed(0)}% of its points (${worst.at})`);
    if (known === undefined) expect(worst.m, worst.at).toBeLessThanOrEqual(INTO_HIMSELF_M);
    else {
      // an open defect: no worse than it is, and its line goes the day it meets the limit
      expect(worst.m, worst.at).toBeLessThanOrEqual(known / 1000);
      expect(worst.m, `${id} meets the limit now: take it out of INTO_HIMSELF_OPEN`).toBeGreaterThan(INTO_HIMSELF_M);
    }
  }, 300_000);
});

describe('surrender: the elbows do not flip', () => {
  it('the elbow angle and the arms move continuously between consecutive keys', () => {
    let elbow = { d: 0, at: '' };
    let arm = { d: 0, at: '' };
    const turned = (a: readonly number[], b: readonly number[]): number =>
      (qangle(qmul(qconj([a[0], a[1], a[2], a[3]]), [b[0], b[1], b[2], b[3]])) * 180) / Math.PI;
    for (const name of CLIPS) {
      const keys = keysOf(name);
      const times = keys.flatMap((t, i) => (i + 1 < keys.length ? [t, (t + keys[i + 1]) / 2] : [t]));
      const worlds = times.map((t) => rig.worlds(poseAt(name, t)));
      for (const [man, side, open] of MEN.flatMap((m) => (['L', 'R'] as const).flatMap((s2) => (worn ? [false, true] : [false]).map((o) => [m, s2, o] as const)))) {
        {
          const upper = `${man}_${open ? 'openup' : 'upperarm'}_${side}`;
          const fore = `${man}_${open ? 'openfore' : 'forearm'}_${side}`;
          // the point of the hand furthest from the elbow, carried by the forearm
          const tip = (open ? wornHand : handTris)(man, side).flat().reduce((best, v) => (len(v.local) > len(best.local) ? v : best)).local;
          const bend = (w: (typeof worlds)[number]): number => {
            const a = sub(w(upper).t, w(fore).t);
            const b = sub(apply(w(fore), tip), w(fore).t);
            return (Math.acos(dot(a, b) / (len(a) * len(b))) * 180) / Math.PI;
          };
          for (let i = 1; i < times.length; i++) {
            const where = `${man} ${side} in ${name} at ${times[i].toFixed(3)} s`;
            const de = Math.abs(bend(worlds[i]) - bend(worlds[i - 1]));
            if (de > elbow.d) elbow = { d: de, at: where };
            const da = Math.max(turned(worlds[i - 1](upper).r, worlds[i](upper).r), turned(worlds[i - 1](fore).r, worlds[i](fore).r));
            if (da > arm.d) arm = { d: da, at: where };
          }
        }
      }
    }
    console.log(`${id} surrender elbows: worst step ${elbow.d.toFixed(1)} deg (${elbow.at}); arm ${arm.d.toFixed(1)} deg (${arm.at})`);
    expect(elbow.d, elbow.at).toBeLessThanOrEqual(ELBOW_STEP_DEG);
    expect(arm.d, arm.at).toBeLessThanOrEqual(ARM_STEP_DEG);
  });
});

describe('surrender: no pop and no slide', () => {
  const legs = () => MEN.flatMap((m) => ['root', 'pelvis', 'hip_L', 'hip_R', 'thigh_L', 'thigh_R', 'shin_L', 'shin_R', 'foot_L', 'foot_R', 'thigh_f', 'thigh_r', 'shin_f', 'shin_r']
    .map((p) => `${m}_${p}`).filter((n) => rig.has(n)));
  const degBetween = (a: readonly number[], b: readonly number[]): number =>
    (qangle(qmul(qconj([a[0], a[1], a[2], a[3]]), [b[0], b[1], b[2], b[3]])) * 180) / Math.PI;

  it('surrenderIn starts on the huddle\'s first frame, every node within 5 mm and 1 degree', () => {
    const huddle = rig.worlds(poseAt('pinned', 0));
    const first = rig.worlds(poseAt('surrenderIn', 0));
    const nodes = [...new Set([...clip('pinned').values()].map((t) => t.node))];
    expect(nodes.length).toBeGreaterThan(30);
    let m = 0;
    let d = 0;
    for (const n of nodes) {
      if (huddle(n).s < 1e-6) continue;
      m = Math.max(m, len(sub(first(n).t, huddle(n).t)));
      d = Math.max(d, degBetween(first(n).r, huddle(n).r));
    }
    console.log(`${id} surrender join: ${(m * 1000).toFixed(3)} mm, ${d.toFixed(3)} deg`);
    expect(m).toBeLessThanOrEqual(0.005);
    expect(d).toBeLessThanOrEqual(1);
  });

  it('the root, hips, knees and feet stay within 2 mm of the huddle\'s at every key', () => {
    const huddle = rig.worlds(poseAt('pinned', 0));
    let worst = { m: 0, at: '' };
    for (const name of CLIPS) {
      for (const t of keysOf(name)) {
        const w = rig.worlds(poseAt(name, t));
        for (const n of legs()) {
          // the node and a point 0.2 m off it, so a turn in place counts too
          const off: V3 = [0.2, 0, 0];
          const m = Math.max(len(sub(w(n).t, huddle(n).t)), len(sub(apply(w(n), off), apply(huddle(n), off))));
          if (m > worst.m) worst = { m, at: `${name} ${n} at ${t.toFixed(3)} s` };
        }
      }
    }
    console.log(`${id} surrender legs: worst ${(worst.m * 1000).toFixed(3)} mm (${worst.at})`);
    expect(worst.m, worst.at).toBeLessThanOrEqual(0.002);
  });

  it('surrender begins where surrenderIn ends, and its loop closes on its first key', () => {
    let seam = 0;
    for (const [key, tr] of clip('surrender')) {
      const k = tr.path === 'rotation' ? 4 : 3;
      const n = tr.values.length;
      for (let i = 0; i < k; i++) seam = Math.max(seam, Math.abs(tr.values[n - k + i] - tr.values[i]));
      const end = clip('surrenderIn').get(key)!.values;
      for (let i = 0; i < k; i++) expect(Math.abs(end[end.length - k + i] - tr.values[i]), key).toBeLessThan(1e-4);
    }
    expect(seam).toBeLessThan(1e-6);
  });

  it('the breath at the spine is 1-1.5 degrees, and he stands 5-10 degrees forward', () => {
    for (const man of MEN) {
      const leans = keysOf('surrender').map((t) => leanOf(poseAt('surrender', t), man));
      const lo = Math.min(...leans), hi = Math.max(...leans);
      console.log(`${id} surrender breath ${man}: ${lo.toFixed(2)}..${hi.toFixed(2)} deg`);
      expect(hi - lo, man).toBeGreaterThanOrEqual(1);
      expect(hi - lo, man).toBeLessThanOrEqual(1.5);
      expect(lo, man).toBeGreaterThanOrEqual(5);
      expect(hi, man).toBeLessThanOrEqual(10);
    }
  });
});

// The weapon stays on its stand and the men kneel by it. Watched red with FLARE_DROP_DEG 45 -> 20 (the arms then pass
// through the mortar on the way up: 0.0 mm).
if (stand) describe('surrender: nothing ends inside the stand', () => {
  it('no man\'s knee, hand or body within 10 mm of the weapon or its stand, at any key of both clips', () => {
    let least = { m: Infinity, at: '' };
    const gun = onJoint(/^prop$/);
    for (const name of CLIPS) {
      for (const t of keysOf(name)) {
        const pose = poseAt(name, t);
        const standing = posed(rig, pose, gun);
        for (const man of MEN) {
          const held = onStand?.man === man && name === 'surrenderIn' && t <= onStand.untilS;
          const part = new RegExp(held ? `^${man}_(?!death|forearm)` : `^${man}_(?!death)`);
          const m = soupDistance(posed(rig, pose, onJoint(part)), standing, 0.05);
          if (m < least.m) least = { m, at: `${man} in ${name} at ${t.toFixed(3)} s` };
        }
      }
    }
    console.log(`${id} surrender clear of the stand: least ${(least.m * 1000).toFixed(1)} mm (${least.at})`);
    expect(least.m, least.at).toBeGreaterThanOrEqual(0.01);
    // the exemption goes when the huddle stops touching
    if (onStand) {
      const rest = poseAt('surrenderIn', 0);
      const arm = posed(rig, rest, onJoint(new RegExp(`^${onStand.man}_forearm_[LR]$`)));
      expect(soupDistance(arm, posed(rig, rest, gun), 0.05)).toBeLessThan(0.01);
    }
  }, 600_000);
});

// The spotter cannot surrender with his optic at his eyes: it drops to his chest before his hands arrive.
if (optic) describe('surrender: the optic is off his face', () => {
  it('hangs on his chest at every settled key, clear of his face and his hands, and never flies there', () => {
    const box = () => onJoint(new RegExp(`^${optic}_optic$`));
    const settled = [...keysOf('surrenderIn').filter((t) => t >= settledS - 1e-6).map((t) => ['surrenderIn', t] as const), ...keysOf('surrender').map((t) => ['surrender', t] as const)];
    let face = Infinity, low = Infinity, high = -Infinity, chest = 0, hand = Infinity;
    for (const [name, t] of settled) {
      const pose = poseAt(name, t);
      const at = posed(rig, pose, box());
      face = Math.min(face, soupDistance(at, posed(rig, pose, onJoint(new RegExp(`^${optic}_(head|neck)$`))), 0.5));
      const ys = at.flat().map((p) => p[1]);
      // how far up his trunk its middle hangs: 0 at the waist (the spine joint), 1 at the neck joint
      const w = rig.worlds(pose);
      const waist = w(`${optic}_spine`).t[1];
      const up = ((Math.min(...ys) + Math.max(...ys)) / 2 - waist) / (w(`${optic}_neck`).t[1] - waist);
      low = Math.min(low, up);
      high = Math.max(high, up);
      chest = Math.max(chest, soupDistance(at, posed(rig, pose, onJoint(new RegExp(`^${optic}_spine$`))), 0.5));
    }
    for (const name of CLIPS) {
      for (const t of keysOf(name)) {
        const pose = poseAt(name, t);
        for (const side of ['L', 'R'] as const) hand = Math.min(hand, soupDistance(hands(pose, optic, side), posed(rig, pose, box())));
      }
    }
    let fast = 0;
    const dt = 1 / 120;
    let was = posed(rig, poseAt('surrenderIn', 0), box()).flat();
    for (let t = dt; t <= 1.6 + 1e-9; t += dt) {
      const now = posed(rig, poseAt('surrenderIn', t), box()).flat();
      for (let i = 0; i < now.length; i++) fast = Math.max(fast, len(sub(now[i], was[i])) / dt);
      was = now;
    }
    console.log(`${id} surrender optic: ${(face * 1000).toFixed(0)} mm off the head and scarf, ${(low * 100).toFixed(0)}-${(high * 100).toFixed(0)}% of the way from waist to neck, ${(chest * 1000).toFixed(0)} mm off the chest, hands ${(hand * 1000).toFixed(0)} mm, fastest ${fast.toFixed(2)} m/s`);
    // the scarf hangs down over the chest, so the box may lie close against it; it is its HEIGHT that takes it off his face
    expect(face, 'clear of the head and scarf').toBeGreaterThanOrEqual(0.03);
    expect(low, 'on the chest, not at the belt').toBeGreaterThanOrEqual(0.55);
    expect(high, 'on the chest, not at the throat').toBeLessThanOrEqual(0.8);
    expect(chest, 'on the chest').toBeLessThanOrEqual(0.03);
    expect(hand, 'clear of the hands').toBeGreaterThanOrEqual(0.01);
    expect(fast, 'fastest point').toBeLessThanOrEqual(2.0);
  }, 120_000);
});

// Splitting the gun off the forearm must not move it in any clip the team already had.
if (welded) describe('surrender: the gun still rides the forearm in every other clip', () => {
  it('within 5 mm of where the forearm would carry it, at every key and half way between', () => {
    const gun = rig.node(welded.gun);
    const fore = rig.node(welded.forearm);
    const pts = onJoint(new RegExp(`^${welded.gun}$`)).flat().map((v) => v.local);
    expect(pts.length).toBeGreaterThan(100);
    const others = doc.getRoot().listAnimations().map((a) => a.getName()).filter((n) => n !== 'surrenderIn' && n !== 'surrender');
    expect(others.length).toBeGreaterThan(5);
    let worst = { m: 0, at: '' };
    for (const name of others) {
      const keys = keysOf(name);
      for (const t of keys.flatMap((k, i) => (i + 1 < keys.length ? [k, (k + keys[i + 1]) / 2] : [k]))) {
        const w = rig.worlds(poseAt(name, t));
        if (w(fore).s < 1e-6) continue;
        for (const p of pts) {
          // the point as it sat on the forearm at rest, carried by the forearm
          const onFore = apply(w(fore), qrot(qconj(rig.restWorld.get(fore)!.r), sub(apply(rig.restWorld.get(gun)!, p), rig.restWorld.get(fore)!.t)));
          const m = len(sub(apply(w(gun), p), onFore));
          if (m > worst.m) worst = { m, at: `${name} at ${t.toFixed(3)} s` };
        }
      }
    }
    console.log(`${id} surrender welded gun: worst ${(worst.m * 1000).toFixed(2)} mm off the forearm (${worst.at})`);
    expect(worst.m, worst.at).toBeLessThanOrEqual(0.005);
  }, 120_000);
});

/** A man's own look: the same moment, never the same numbers. */
describe('surrender: no two men alike', () => {
  it('every pair differs in the breath, the head and a forearm over the surrender keys', () => {
    const keys = keysOf('surrender');
    const attitudeOf = (pose: Pose, man: string, part: string) => {
      const w = rig.worlds(pose);
      const root = rig.node(`${man}_root`);
      const frame = qmul(w(root).r, qconj(rig.restWorld.get(root)!.r));
      const node = rig.node(`${man}_${part}`);
      return qmul(qconj(frame), qmul(w(node).r, qconj(rig.restWorld.get(node)!.r)));
    };
    const reads = MEN.map((man) => keys.map((t) => {
      const pose = poseAt('surrender', t);
      return { lean: leanOf(pose, man), head: attitudeOf(pose, man, 'head'), fore: attitudeOf(pose, man, worn ? 'openfore_L' : 'forearm_L') };
    }));
    for (let i = 0; i < MEN.length; i++) {
      for (let j = i + 1; j < MEN.length; j++) {
        let lean = 0, head = 0, fore = 0;
        for (let k = 0; k < keys.length; k++) {
          const a = reads[i][k], b = reads[j][k];
          lean = Math.max(lean, Math.abs(a.lean - b.lean));
          head = Math.max(head, (qangle(qmul(qconj(a.head), b.head)) * 180) / Math.PI);
          fore = Math.max(fore, (qangle(qmul(qconj(a.fore), b.fore)) * 180) / Math.PI);
        }
        const who = `${MEN[i]} / ${MEN[j]}`;
        console.log(`${id} surrender ${who}: breath ${lean.toFixed(2)}, head ${head.toFixed(2)}, forearm ${fore.toFixed(2)} deg apart`);
        expect(lean, `${who}: breath`).toBeGreaterThanOrEqual(0.3);
        expect(head, `${who}: head`).toBeGreaterThanOrEqual(0.8);
        expect(fore, `${who}: forearm`).toBeGreaterThanOrEqual(0.8);
      }
    }
  });
});

if (worn) describe('surrender: the worn arms', () => {
  const SIDES_OF = ['L', 'R'] as const;
  const settledKeys = () => [
    ...keysOf('surrenderIn').filter((t) => t >= settledS - 1e-6).map((t) => ['surrenderIn', t] as const),
    ...keysOf('surrender').map((t) => ['surrender', t] as const),
  ];
  const mean = (ps: readonly V3[]): V3 => scale(ps.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / ps.length);
  const points = (soup: readonly P3[]): V3[] => [...new Map(soup.flat().map((p) => [p.map((x) => x.toFixed(6)).join(), p])).values()];
  /** The man's own frame: +X the way he faces, +Z his right. */
  const frameAt = (pose: Pose, man: string) => {
    const root = rig.node(`${man}_root`);
    return qmul(rig.worlds(pose)(root).r, qconj(rig.restWorld.get(root)!.r));
  };
  const earOf = (pose: Pose, man: string): number => {
    const face = onJoint(new RegExp(`^${man}_head$`)).filter((t) => faceTris.has(t));
    const ys = posed(rig, pose, face).flat().map((p) => p[1]);
    return (Math.min(...ys) + Math.max(...ys)) / 2;
  };
  let faceTris: Set<Tri>;
  beforeAll(() => {
    const joints = new Set<Tri>();
    let at = 0;
    // the triangles of the mesh whose role is `face`, in the order `triangles` walks them
    for (const node of rig.skinNode) {
      const role = (node.getExtras() as { rl_role?: string }).rl_role ?? node.getName();
      for (const prim of node.getMesh()!.listPrimitives()) {
        const n = (prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION')!.getCount()) / 3;
        if (role === 'face') for (let i = 0; i < n; i++) joints.add(all[at + i]);
        at += n;
      }
    }
    faceTris = joints;
    expect(faceTris.size).toBeGreaterThan(30);
  });

  it('the palm is at ear height, 150 to 250 mm out from the side of the head, facing forward, the elbow below the shoulder', () => {
    const seen = new Map<string, { high: number[]; out: number[]; fwd: number[]; drop: number[]; bow: number[] }>();
    for (const [name, t] of settledKeys()) {
      const pose = poseAt(name, t);
      const w = rig.worlds(pose);
      for (const man of MEN) {
        const frame = frameAt(pose, man);
        const right = qrot(frame, [0, 0, 1]);
        const forward = qrot(frame, [1, 0, 0]);
        const ear = earOf(pose, man);
        const headPts = points(posed(rig, pose, onJoint(new RegExp(`^${man}_(head|neck)$`))));
        const facePts = points(posed(rig, pose, onJoint(new RegExp(`^${man}_head$`)).filter((tri) => faceTris.has(tri))));
        const middle = dot(mean(facePts), right);
        const level = headPts.filter((p) => Math.abs(p[1] - ear) <= 0.03);
        const half = Math.max(...level.map((p) => Math.abs(dot(p, right) - middle)));
        for (const side of SIDES_OF) {
          const key = `${man} ${side}`;
          const got = seen.get(key) ?? { high: [], out: [], fwd: [], drop: [], bow: [] };
          seen.set(key, got);
          const hand = points(hands(pose, man, side));
          expect(isWorn(pose, man, side), `${key} wears his arms at ${name} ${t}`).toBe(true);
          const which = Math.sign(dot(mean(hand), right) - middle);
          got.high.push(mean(hand)[1] - ear);
          got.out.push(Math.min(...hand.map((p) => which * (dot(p, right) - middle))) - half);
          const fore = rig.node(`${man}_openfore_${side}`);
          // the palm is the forearm's own -Z
          got.fwd.push((Math.acos(dot(qrot(qmul(w(fore).r, qconj(rig.restWorld.get(fore)!.r)), [0, 0, -1]), forward)) * 180) / Math.PI);
          const arm = sub(w(`${man}_openfore_${side}`).t, w(`${man}_openup_${side}`).t);
          got.drop.push((Math.asin(-arm[1] / len(arm)) * 180) / Math.PI);
        }
      }
    }
    const span = (xs: number[], k = 1000): string => `${(Math.min(...xs) * k).toFixed(0)}..${(Math.max(...xs) * k).toFixed(0)}`;
    for (const [key, g] of seen) console.log(`${id} surrender pose ${key}: palm over ear ${span(g.high)} mm, hand out from head ${span(g.out)} mm, palm off forward ${span(g.fwd, 1)} deg, elbow below level ${span(g.drop, 1)} deg`);
    for (const [key, g] of seen) {
      expect(Math.max(...g.high.map(Math.abs)), `${key}: palm from ear height`).toBeLessThanOrEqual(0.05);
      expect(Math.min(...g.out), `${key}: hand from head`).toBeGreaterThanOrEqual(0.15);
      expect(Math.max(...g.out), `${key}: hand from head`).toBeLessThanOrEqual(0.25);
      expect(Math.max(...g.fwd), `${key}: palm forward`).toBeLessThanOrEqual(25);
      expect(Math.min(...g.drop), `${key}: elbow below the shoulder`).toBeGreaterThanOrEqual(2);
    }
  }, 600_000);

  it('the men hold their hands at different heights and bow 5 to 20 degrees', () => {
    const pose = poseAt('surrender', 0);
    const w = rig.worlds(pose);
    const high = MEN.map((man) => mean(SIDES_OF.map((s2) => mean(points(hands(pose, man, s2)))))[1] - earOf(pose, man));
    const bow = MEN.map((man) => {
      const frame = frameAt(pose, man);
      const head = rig.node(`${man}_head`);
      const turned = qmul(qconj(frame), qmul(w(head).r, qconj(rig.restWorld.get(head)!.r)));
      const up = qrot(turned, [0, 1, 0]);
      return (Math.asin(up[0]) * 180) / Math.PI;
    });
    console.log(`${id} surrender men: palm over ear ${high.map((h) => (h * 1000).toFixed(0)).join('/')} mm, head bowed ${bow.map((b) => b.toFixed(1)).join('/')} deg`);
    for (let i = 0; i < MEN.length; i++) {
      expect(bow[i], `${MEN[i]}: bow`).toBeGreaterThanOrEqual(4.9);
      expect(bow[i], `${MEN[i]}: bow`).toBeLessThanOrEqual(20.1);
      for (let j = i + 1; j < MEN.length; j++) {
        expect(Math.abs(high[i] - high[j]), `${MEN[i]} / ${MEN[j]}: hand height`).toBeGreaterThanOrEqual(0.025);
        expect(Math.abs(bow[i] - bow[j]), `${MEN[i]} / ${MEN[j]}: bow`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('the swap moves the palm 10 mm or less, as the hands leave the weapon', () => {
    for (const man of MEN) {
      for (const side of SIDES_OF) {
        const keys = keysOf('surrenderIn');
        const swap = keys.find((t) => isWorn(poseAt('surrenderIn', t), man, side))!;
        expect(swap, `${man} ${side}: swaps at all`).toBeGreaterThanOrEqual(offS - 1e-6);
        expect(swap).toBeLessThan(offS + 1 / 30 + 1e-6);
        const before = poseAt('surrenderIn', swap - 1e-4);
        const after = poseAt('surrenderIn', swap);
        expect(isWorn(before, man, side)).toBe(false);
        const jump = len(sub(mean(points(hands(before, man, side))), mean(points(hands(after, man, side)))));
        // the hand is still on the weapon: it has not left before the swap
        const held = ARMED.includes(man) ? `${(soupDistance(posed(rig, before, handTris(man, side)), posed(rig, after, onJoint(new RegExp(`^${man}_weapon$`))), 1) * 1000).toFixed(0)} mm off the weapon` : 'nothing to hold';
        console.log(`${id} surrender swap ${man} ${side}: at ${swap.toFixed(3)} s, palm ${(jump * 1000).toFixed(1)} mm, old hand ${held}`);
        expect(jump, `${man} ${side}`).toBeLessThanOrEqual(0.01);
      }
    }
  });

  it('every worn part is whole or gone, and gone in every other clip', () => {
    for (const a of doc.getRoot().listAnimations()) {
      const name = a.getName();
      const keys = keysOf(name);
      const times = keys.flatMap((k, i) => (i + 1 < keys.length ? [k, k + (keys[i + 1] - k) * 0.25, (k + keys[i + 1]) / 2] : [k]));
      for (const t of times) {
        const w = rig.worlds(poseAt(name, t));
        for (const man of MEN) {
          const worn1 = ['openup_L', 'openup_R', 'openfore_L', 'openfore_R', 'openliner'].map((n) => w(`${man}_${n}`).s);
          const own = ['upperarm_L', 'upperarm_R', 'shball_L', 'shball_R'].map((n) => w(`${man}_${n}`).s);
          const where = `${man} ${name} ${t.toFixed(3)}`;
          if (name !== 'surrender' && name !== 'surrenderIn') {
            expect(Math.max(...worn1), where).toBe(0);
            // a kneeling figure the clip scales away (a crew's, while its walker walks) is drawn by neither
            if (w(`${man}_root`).s < 0.5) continue;
            if (name !== 'down' && name !== 'wreck' && name !== 'wreckAlt' && !name.startsWith('fall')) expect(Math.min(...own), where).toBeGreaterThan(0.99);
          } else {
            for (const x of [...worn1, ...own]) expect([0, 1], where).toContain(Math.round(x * 1e6) / 1e6);
            expect(new Set(worn1).size, where).toBe(1);
            expect(new Set(own).size, where).toBe(1);
            expect(worn1[0] + own[0], where).toBeCloseTo(1, 6);
          }
        }
      }
    }
  });

  // The liner and the shirt are both bound to the spine, so one pose speaks for every key he wears it. A vertex is
  // outside when the shirt's winding about it is under 0.3: at 0.3 to 0.5 it lies in the plane of the armhole, where
  // the liner belongs. Watched red with `behindTheShirt` taken out of `splitOpenArms`: 44.6 mm on the Rifles.
  it('the armhole liner stands nowhere outside his shirt: no disc on his chest', () => {
    const uniform = new Set<Tri>();
    let at = 0;
    for (const node of rig.skinNode) {
      const role = (node.getExtras() as { rl_role?: string }).rl_role ?? node.getName();
      for (const prim of node.getMesh()!.listPrimitives()) {
        const n = (prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION')!.getCount()) / 3;
        if (role === 'uniform' && node.getName() === 'uniform') for (let i = 0; i < n; i++) uniform.add(all[at + i]);
        at += n;
      }
    }
    const pose = poseAt('surrender', 0);
    let worst = { m: 0, at: '' };
    for (const man of MEN) {
      const shirt = posed(rig, pose, onJoint(new RegExp(`^${man}_spine$`)).filter((t) => uniform.has(t)));
      const lens = points(posed(rig, pose, onJoint(new RegExp(`^${man}_openliner$`))));
      expect(shirt.length, man).toBeGreaterThan(100);
      expect(lens.length, man).toBeGreaterThan(20);
      for (const p of lens) {
        let winding = 0;
        for (const u of shirt) {
          const a = sub(u[0], p), b = sub(u[1], p), c = sub(u[2], p);
          const la = len(a), lb = len(b), lc = len(c);
          winding += 2 * Math.atan2(dot(a, cross(b, c)), la * lb * lc + dot(a, b) * lc + dot(b, c) * la + dot(c, a) * lb);
        }
        if (Math.abs(winding / (4 * Math.PI)) >= 0.3) continue;
        const m = Math.min(...shirt.map((u) => pointTri(p, u)).filter((d) => !Number.isNaN(d)));
        if (m > worst.m) worst = { m, at: man };
      }
    }
    console.log(`${id} surrender liner: furthest outside the shirt ${(worst.m * 1000).toFixed(1)} mm (${worst.at || 'none'})`);
    expect(worst.m, worst.at).toBeLessThanOrEqual(0.005);
  });

  it('the sleeves meet at the elbow while he wears them', () => {
    let worst = { m: 0, at: '' };
    let upperM = 0;
    for (const name of CLIPS) {
      const keys = keysOf(name);
      for (const t of keys.flatMap((k, i) => (i + 1 < keys.length ? [k, (k + keys[i + 1]) / 2] : [k]))) {
        const pose = poseAt(name, t);
        const w = rig.worlds(pose);
        for (const man of MEN) {
          for (const side of SIDES_OF) {
            if (!isWorn(pose, man, side)) continue;
            const up = rig.node(`${man}_openup_${side}`);
            upperM = upperArmM;
            const elbow = apply(w(up), qrot(qconj(rig.restWorld.get(up)!.r), [0, upperM, 0]));
            const m = len(sub(elbow, w(`${man}_openfore_${side}`).t));
            if (m > worst.m) worst = { m, at: `${man} ${side} ${name} ${t.toFixed(3)}` };
          }
        }
      }
    }
    expect(upperM).toBeGreaterThan(0);
    console.log(`${id} surrender elbow joint: worst ${(worst.m * 1000).toFixed(1)} mm (${worst.at})`);
    expect(worst.m, worst.at).toBeLessThanOrEqual(0.008);
  });
});

describe('surrender: size', () => {
  it('the two clips add 110 KiB or less to the team', async () => {
    const without = await io.readBinary(new Uint8Array(readFileSync(GLB)));
    dropSurrender(without);
    const added = readFileSync(GLB).length - (await io.writeBinary(without)).length;
    console.log(`${id} surrender size: ${(added / 1024).toFixed(1)} KiB`);
    expect(added).toBeGreaterThan(10 * 1024);
    expect(added).toBeLessThanOrEqual(110 * 1024);
  });
});

}

for (const team of TEAMS) describe(team.id, () => surrenderGates(team));
