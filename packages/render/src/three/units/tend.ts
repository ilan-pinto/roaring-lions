/**
 * GH-3158: where two medics kneel to treat the man they have just put down. The sim holds one position for the team and
 * leaves him on it, so in their marching places they knelt ON him, both facing the way they had come. Each now steps to his
 * own side, one at the casualty's hips and one at his chest, and turns to him.
 *
 * Only for a man at their feet: a team that treats him from further off (the sim lets it, from up to 2 tiles) keeps its
 * places, since figures drawn that far from the unit's own position could not be picked or read. Presentation only.
 */
import { METRES_PER_TILE } from './squad-motion';

/** From the casualty's own origin, metres: towards his head, and out to that side. The man on his right kneels at his hips and the
 *  one on his left at his chest, so that their heads are clear of each other when both lean over him, and no foot or knee is in
 *  him on either face (`mesh_rescue.test.ts` measures every pair the GLBs can make). */
export const TEND_PLACES: { readonly [side in 1 | -1]: { readonly along: number; readonly out: number } } = {
  1: { along: 0.3, out: 0.82 },
  [-1]: { along: 0.64, out: 0.76 },
};
/** The way of a man who is where he belongs: every other infantryman, every frame. */
export const NO_WAY: readonly { readonly x: number; readonly z: number }[] = [];
/** He lies at their feet. */
export const TEND_NEAR_TILES = 0.5;
/** A team walking up to a man this near means to take hold of him, and each goes to his own shoulder on the way. */
export const WALK_UP_TILES = 2;
/** How fast a man steps to his side, m/s: one who treats, and one who takes hold while the sim walks on. */
export const TEND_STEP_M_S = 1.2;
export const TAKE_STEP_M_S = 4.2;
/** ... and one who has to go round him to his side: the team's own pace, or he would spend half the treatment on the way. */
export const ROUND_STEP_M_S = 2.8;
/** They are at his sides this long before the sim takes hold of him, seconds: to turn him over they have to get down to him first. */
export const TAKE_LEAD_S = 0.18;
/** The sim takes hold of him from this near (`DRAG_HOLD_REACH_SQ`, pinned by test). */
export const TAKE_REACH_TILES = 0.35;
/** Treating a man from further off, with nobody to shoot at, the two do not point their carbines at him: each watches his own side,
 *  this far round from the line to him. */
export const WATCH_RAD = (75 * Math.PI) / 180;
/** On his way to take hold a man faces where he goes, and turns to the casualty this near his place, metres. */
export const TEND_TURN_M = 0.5;

/** A casualty on the ground, metres, and the way his head points (three.js yaw). */
export interface TendMan {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
}

/** Which side of him (x, z) is on: 1 his right, -1 his left. */
export function sideOf(man: TendMan, x: number, z: number): 1 | -1 {
  return (x - man.x) * Math.sin(man.yaw) + (z - man.z) * Math.cos(man.yaw) >= 0 ? 1 : -1;
}

/** The place on `side` of him, and the yaw that faces him from it. */
export function tendPlace(man: TendMan, side: 1 | -1): TendMan {
  const cos = Math.cos(man.yaw);
  const sin = Math.sin(man.yaw);
  const { along, out } = TEND_PLACES[side];
  return {
    x: man.x + along * cos + side * out * sin,
    z: man.z - along * sin + side * out * cos,
    yaw: man.yaw + (side * Math.PI) / 2,
  };
}

/** The same man from the sim's tiles. */
export function tendManAt(xTiles: number, yTiles: number, yaw: number): TendMan {
  return { x: xTiles * METRES_PER_TILE, z: yTiles * METRES_PER_TILE, yaw };
}

/** What a man goes round, about the casualty's origin, metres: past his head, past his feet, and to either side of him. */
const BODY = { head: 1.0, feet: -1.0, half: 0.4 } as const;
/** One who stands astride him just steps off him, to either side. */
const ASTRIDE_M = 0.15;
/** Where he turns the corner, past his head or past his feet. */
const CORNER = { head: 1.7, feet: -1.6 } as const;

/** Whether the straight line between two points of the casualty's own ground (along, out) misses him. */
function clear(a0: number, o0: number, a1: number, o1: number): boolean {
  let [from, to] = [0, 1];
  for (const [p, d, lo, hi] of [[a0, a1 - a0, BODY.feet, BODY.head], [o0, o1 - o0, -BODY.half, BODY.half]] as const) {
    if (d === 0) {
      if (p <= lo || p >= hi) return true;
      continue;
    }
    const [u, v] = [(lo - p) / d, (hi - p) / d];
    from = Math.max(from, Math.min(u, v));
    to = Math.min(to, Math.max(u, v));
  }
  return from >= to;
}

/** The way from (x, z) to the place on `side` of him, metres in the world: straight there, or round him by an end. One who changes
 *  sides alone goes the shorter way; with `mate`, who has to change sides too, the one nearer his head goes by the head and the other
 *  by the feet, so from their marching places they do not meet. */
export function tendWay(man: TendMan, side: 1 | -1, x: number, z: number, mate: { readonly x: number; readonly z: number } | null): { readonly x: number; readonly z: number }[] {
  const cos = Math.cos(man.yaw);
  const sin = Math.sin(man.yaw);
  const { along, out } = TEND_PLACES[side];
  const at = (a: number, o: number) => ({ x: man.x + a * cos + side * o * sin, z: man.z - a * sin + side * o * cos });
  const toHead = (px: number, pz: number) => (px - man.x) * cos - (pz - man.z) * sin;
  const goal = at(along, out);
  const a = toHead(x, z);
  const o = side * ((x - man.x) * sin + (z - man.z) * cos);
  if (o >= BODY.half || (a > BODY.feet && a < BODY.head && o > -ASTRIDE_M) || clear(a, o, along, out)) return [goal];
  const by = (end: number) => Math.abs(a - end) + Math.abs(along - end);
  const end = (mate === null ? by(CORNER.head) < by(CORNER.feet) : a > toHead(mate.x, mate.z)) ? CORNER.head : CORNER.feet;
  const near = clear(a, o, end, out) ? [] : [at(end, -out)];
  return [...near, at(end, out), goal];
}

/** On the walk up to a pull the one with the longer way goes straight to his place, and the other keeps in step with him, never nearer
 *  than this, metres (they march 0.76 apart), until they are past each other. Not only where their lines cross: the first may be at
 *  his top speed and still behind. */
export const PASS_APART_M = 0.65;

type Point = { readonly x: number; readonly z: number };

export interface Pass {
  /** The figure who goes straight, and how far he had to go, metres. */
  readonly first: 0 | 1;
  readonly len: number;
  /** From him to the other when they set out, metres in the world. */
  readonly x: number;
  readonly z: number;
}

/** From the first man to the second when the first has gone `u` of his way: the shortest line that stays `PASS_APART_M` from him, from
 *  where the second set out to where he belongs. `past`: from here on he only gets further from him. */
export function passOffset(man: TendMan, pass: Pass, u: number): Point & { readonly past: boolean } {
  const [from, to] = [tendPlace(man, pass.first === 0 ? 1 : -1), tendPlace(man, pass.first === 0 ? -1 : 1)];
  const [ex, ez] = [to.x - from.x, to.z - from.z];
  const [r0, r1] = [Math.hypot(pass.x, pass.z), Math.hypot(ex, ez)];
  const r = Math.min(PASS_APART_M, r0, r1);
  const a = Math.atan2(pass.z, pass.x);
  const by = Math.atan2(pass.x * ez - pass.z * ex, pass.x * ex + pass.z * ez);
  const turn = by < 0 ? -1 : 1;
  // Straight to the rim, along it, and straight on.
  const [t0, t1] = [Math.acos(r / (r0 || 1)), Math.acos(r / r1)];
  const round = Math.abs(by) - t0 - t1;
  if (round <= 0) {
    const [dx, dz] = [ex - pass.x, ez - pass.z];
    return { x: pass.x + dx * u, z: pass.z + dz * u, past: (pass.x + dx * u) * dx + (pass.z + dz * u) * dz >= 0 };
  }
  const [l0, l1] = [Math.sqrt(r0 * r0 - r * r), Math.sqrt(r1 * r1 - r * r)];
  const gone = u * (l0 + r * round + l1);
  const rim = (at: number) => ({ x: r * Math.cos(a + turn * at), z: r * Math.sin(a + turn * at) });
  if (gone < l0) {
    const [k, q] = [gone / l0, rim(t0)];
    return { x: pass.x + (q.x - pass.x) * k, z: pass.z + (q.z - pass.z) * k, past: false };
  }
  if (gone <= l0 + r * round) return { ...rim(t0 + (gone - l0) / r), past: false };
  const [k, q] = [(gone - l0 - r * round) / l1, rim(t0 + round)];
  return { x: q.x + (ex - q.x) * k, z: q.z + (ez - q.z) * k, past: true };
}

/** Further than this from where he lay when they set out, metres, it is another man. */
const ANOTHER_M = 0.5;

/** What a medic team settled when it set out for a man: where he lay, and how the two pass each other, until they have. */
export interface SetOut {
  readonly man: TendMan;
  pass: Pass | null;
}

/** Whether they set out for him already. */
export function setOutFor(man: TendMan, was: SetOut | null): boolean {
  return was !== null && Math.hypot(man.x - was.man.x, man.z - was.man.z) < ANOTHER_M;
}

/** How much of his way the first man has behind him, 0 to 1, with `toGo` metres left. One who stood at his place from the start has it
 *  all; one whose place moved off has none, not less. */
export function passed(pass: Pass, toGo: number): number {
  return pass.len > 0 ? Math.max(0, Math.min(1, 1 - toGo / pass.len)) : 1;
}

/** How the two pass each other on their way from `at` to their places beside him (the first figure on his right). */
export function planPass(man: TendMan, at: readonly [Point, Point]): Pass {
  const way = [0, 1].map((n) => {
    const to = tendPlace(man, n === 0 ? 1 : -1);
    return Math.hypot(to.x - at[n].x, to.z - at[n].z);
  });
  const [x, z] = [at[1].x - at[0].x, at[1].z - at[0].z];
  return way[0] > way[1] ? { first: 0, len: way[0], x, z } : { first: 1, len: way[1], x: -x, z: -z };
}
