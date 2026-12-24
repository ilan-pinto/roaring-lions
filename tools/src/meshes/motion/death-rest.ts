/**
 * How a man and his rifle come to rest (GH-2961). Two edits to a baked fall, and to the corpse pose it ends on (and, for the
 * teams whose table asks, his legs and head laid down, `dead-limbs.ts`, and his headcloth left to hang, `headcloth.ts`):
 *
 * 1. THE MAN is raised or lowered on his root so that his lowest piece just touches the ground (`solveLift`). While he
 *    stands on his own feet he is left alone; from the collapse on, the correction is the smoothest curve that never lets
 *    a piece under the ground, so he does not bounce.
 * 2. THE RIFLE leaves his hands as he collapses (`RELEASE_WINDOW`), falls freely until an end touches, tips over on that end
 *    and slaps flat (`tumble`), and lies on its side beside him, on the facet its own weight settles it on (`settle`). When he
 *    lets go and where it lies are searched together for the cheapest pair in which it never crosses any man, on the way down
 *    or at rest (`restDeaths`); a lie the lead has approved is kept, and only the way down to it is searched. Dear are: a jolt at the moment he lets go (a hand going slack gives
 *    none; one that is still swinging the rifle up makes it a throw), a long flight, a lie far from his own hand or near
 *    another man's, a lie that shows the open side of a rifle cut from a sculpt, and a lie that copies the man before him.
 *
 * A man whose table asks comes to rest a little farther on, clear of the man he fell across (`goesOn`); all of the above is then
 * worked out where he lies.
 *
 * Nothing before `KEEP_S` moves: the ragdoll starts from this clip at 0.20 s (`HANDOFF_MS`, `ragdoll-rig.ts`), and it is
 * not this pass's to change.
 */
import type { Animation, Document, Node } from '@gltf-transform/core';
import { crossings, lowest, PosedMesh, type Piece } from './posed-mesh';
import { add, apply, cross, dot, invert, len, norm, qaxis, qconj, qfromTo, qmul, qrot, qslerp, scale, sub, type Q, type V3, type Xf } from './math';
import { clipRange, denseTimes, Rig, tracksOf, type Pose, type Track } from './rig';
import { writeTrack } from './edit';
import { easeIn, limbBone, limbDrop, roomFor, withTurn, type Limb } from './dead-limbs';
import { hangingCloth } from './headcloth';
import { flatShare, layFlat, type ProneShape } from './dead-prone';
import { settledBack, type WornBack } from './worn-back';
import { rideAlong } from './seam-scraps';
import { setDown, type SetDown } from './set-down';
import { frontBones, inwards, pressed, pressFor, type Front } from './worn-front';
import { settle } from './settle';
import { goLater } from './goes-later';
import { bootDown, legsOf, type Leg } from './boots-down';
import { fallsLike, type FallsLike } from './falls-like';

export { settle };

export interface RestFigure {
  readonly prefix: string;
  /** The bone of the hand on the trigger: a hand bone, or the forearm of a man whose hand is one piece with it. */
  readonly fireBone: string;
}
export interface RestTeam {
  readonly figures: readonly RestFigure[];
  /** Each fall, and the corpse clip that is its last frame. */
  readonly clips: readonly (readonly [fall: string, corpse: string])[];
  /** Seen from any corner of the camera, a dropped rifle keeps this far from every other man's hand in the picture (m): nearer,
   *  and it reads as a bar between the two men, though a metre of ground may lie between them. */
  readonly pictureRoomM: number;
  /** Lies the lead has approved, by `<fall>/<man>`: these are taken as they are, and only when he lets go and how the rifle
   *  comes down is searched. A team without them gets the cheapest lie the search finds. */
  readonly approved?: Readonly<Record<string, Lay>>;
  /** By fall, the limbs laid down on the ground at its end (`dead-limbs.ts`). */
  readonly laid?: Readonly<Record<string, readonly Limb[]>>;
  /** The falls he ends face down and off the ground, and how he is laid down whole (`dead-prone.ts`). By fall, or by `<fall>/<man>` where
   *  the men of one team do not fall alike. */
  readonly prone?: Readonly<Record<string, ProneShape>>;
  /** By `<fall>/<man>`: he comes to rest this much farther on (m, along the ground), his rifle with him, clear of the man he fell
   *  across. The falls were baked with the hips held over one spot, so a man who pitches forward drags his planted boot back
   *  under him; let him travel the way he falls, and the boot drags less. */
  readonly goesOn?: Readonly<Record<string, readonly [dx: number, dz: number]>>;
  /** By `<fall>/<man>`, from when to when he goes that way (s into the fall), where `GOES_ON_WINDOW` is no time at all: a man who sits
   *  down backward is through it in a tenth of a second, and 0.6 m in that was 10 m/s. */
  readonly goesOnS?: Readonly<Record<string, readonly [from: number, to: number]>>;
  /** By `<fall>/<man>`, when he may let go (s into the fall), where the usual share of his head's drop is the wrong moment: the Mortar
   *  Team's arm swings the carbine at 6 to 9 m/s through all of that, and a hand that opened there threw it. Nothing of him is laid flat
   *  before it either: the carbine hangs on his chest, and went into the ground with it. */
  readonly letsGoS?: Readonly<Record<string, readonly [from: number, to: number]>>;
  /** By `<fall>/<man>`, how much later than the clip has him he goes down (s, `goes-later.ts`). Every other time in this table is the clip's own, after that. */
  readonly later?: Readonly<Record<string, number>>;
  /** By `<fall>/<man>`: his boots stay on the ground, and lie where they come to rest from this moment on (s into the fall, `boots-down.ts`). */
  readonly bootsDownS?: Readonly<Record<string, number>>;
  /** By `<fall>/<man>`: he falls as a man of another team does (`falls-like.ts`). Before all else in this table. */
  readonly like?: Readonly<Record<string, FallsLike>>;
  /** By `<fall>/<man>`: all the way over the ground only from here (s). As the fall starts, which is not to be changed, a knee of his is under it, and lifted
   *  out at the first moment that is free he would jump: as deep as it is then, it comes out by now. */
  readonly heldFromS?: Readonly<Record<string, number>>;
  /** By fall, the men who lie well already: nothing of theirs is written. */
  readonly asIs?: Readonly<Record<string, readonly string[]>>;
  /** By fall, the rate its keys are on (Hz), where it is not `FPS`: a fall authored here and not bought. Nothing may be let go in it. */
  readonly keyedAt?: Readonly<Record<string, number>>;
  /** By fall, bones that hang on a man and are not moved with him: what they carry comes to rest exactly where the clip has it. A rifle
   *  among them is not let go: it lies already. */
  readonly stays?: Readonly<Record<string, readonly string[]>>;
  /** What he wears in front has bones of its own and gives way under him (`worn-front.ts`). */
  readonly fronts?: readonly Front[];
  /** What one of them carries on his back has a bone of its own and settles onto him (`worn-back.ts`). */
  readonly wornBack?: WornBack;
  /** What one of them carries slung comes off and lies beside him (`set-down.ts`). */
  readonly setDown?: SetDown;
  /** His headcloth has a bone of its own and hangs (`headcloth.ts`). */
  readonly cloth?: boolean;
}
/** Where a rifle lies: which side is down, its heading in steps of the search, and its middle from the palm of the hand that
 *  held it, along the ground (m). */
export interface Lay {
  readonly side: 1 | -1;
  readonly yaw: number;
  readonly dx: number;
  readonly dz: number;
  /** He lets go no earlier than this (s): the smoothest moment may be one with the rifle still over his head, and then it flies. */
  readonly fromS?: number;
}

/** The keys up to here are left exactly as they are (s). */
export const KEEP_S = 0.3;
/** He lets go while his head comes down through these shares of its whole drop. */
export const RELEASE_WINDOW: readonly [number, number] = [0.2, 0.6];
/** After letting go the rifle has this long to clear his trunk and legs, and this long to clear his forearms and hands;
 *  from then on it may cross nothing of any man (s). */
export const BODY_CLEAR_S = 0.1;
export const HANDS_CLEAR_S = 0.2;
/** He goes on (`goesOn`) while his head comes down through these shares of its drop: from the step he stumbles on until he is past his
 *  own knees, before he reaches the man beside him. */
export const GOES_ON_WINDOW: readonly [number, number] = [0.15, 0.5];
const MAX_TRIES = 600;
/** The farthest the firing hand may lie from the nearest point of the rifle, corpse at rest (m). */
export const HAND_GAP_MAX_M = 0.3;
/** Key rate of the fall's body, and twice it for the rifle once it is loose (Hz). */
const FPS = 48;
const GRAVITY = 9.81;
/** The lowest vertex is held this far above y = 0, so a reader's rounding cannot put it under (m). */
const TOUCH_M = 0.0004;
/** And at least this much more while it still turns: between two keys a turning corner cuts below the arc it is keyed on (m). */
const TURNING_M = 0.0015;
/** What the ground takes off a sliding rifle's speed, as a share of gravity: steel and wood on packed earth. */
const FRICTION = 0.6;
/** The vertical speed a rifle may leave his hands with (m/s): faster than this upward is a throw, and the jolt is charged. */
const LEAVES_AT: readonly [number, number] = [-6, 0.8];
/** The rifle's own body, against scraps of cloth that came with it from the sculpt: within this of its long line (m). */
const BARREL_M = 0.06;

/** Two rifles whose muzzles point within this of each other look like one rifle printed twice (degrees). */
const ALIKE_DEG = 30;
/** No other man's hand lies ahead of its muzzle, within the rifle's own length and this far to either side (degrees). */
const POINTS_AT_DEG = 40;
/** Room kept between the lying rifle's outline and anything of a man lower than it (m). */
const LIE_ROOM_M = 0.02;
/** The spins it may leave his hands with (rad/s), and how long it lies still before the clip ends (s). */
const SPINS = Array.from({ length: 25 }, (_, i) => i / 2);
const STILL_S = 0.1;
/** Where the middle of a lying rifle is tried, from the palm, each way (m). */
const GRID_M = Array.from({ length: 49 }, (_, i) => Math.round((i - 24) * 5) / 100);

/**
 * The smoothest vertical correction `l` over a uniform grid with `l >= need` everywhere, `l = 0` on the first `keep`
 * samples and `l = need` on the last. Minimises `stiff * sum(l'' ^ 2) + sum((l - need) ^ 2)`, the second term weighted by
 * `pull`, by projected Gauss-Seidel: the bound is met exactly, not to a tolerance.
 */
export function solveLift(need: readonly number[], keep: number, pull: readonly number[], stiff = 60, sweeps = 6000): number[] {
  const n = need.length;
  const l = need.map((x, i) => (i < keep ? 0 : Math.max(0, x)));
  l[n - 1] = need[n - 1];
  const at = (i: number): number => (i < 0 ? 0 : i >= n ? l[n - 1] : l[i]);
  for (let s = 0; s < sweeps; s++) {
    let worst = 0;
    for (let i = keep; i < n - 1; i++) {
      // d/dl_i of the three second differences l_i takes part in.
      const rest = -4 * at(i - 1) - 4 * at(i + 1) + at(i - 2) + at(i + 2);
      const x = Math.max(need[i], (pull[i] * need[i] - stiff * rest) / (pull[i] + 6 * stiff));
      worst = Math.max(worst, Math.abs(x - l[i]));
      l[i] = x;
    }
    if (worst < 1e-8) break;
  }
  return l;
}

/** The long, tall and thin directions of a rifle's own vertices, in its bone's frame (long: towards the muzzle). */
export function rifleAxes(points: readonly V3[], grip: V3): { readonly com: V3; readonly long: V3; readonly side: V3 } {
  const com = scale(points.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / points.length);
  const spread = (d: V3): V3 => points.reduce((a, p) => { const q = sub(p, com); return add(a, scale(q, dot(q, d))); }, [0, 0, 0] as V3);
  const power = (start: V3, off: V3 | null): V3 => {
    let v = norm(start);
    for (let i = 0; i < 300; i++) {
      if (off) v = sub(v, scale(off, dot(v, off)));
      v = norm(spread(v));
    }
    return off ? norm(sub(v, scale(off, dot(v, off)))) : v;
  };
  let long = power([1, 0.3, 0.2], null);
  const tall = power([0.2, 1, -0.3], long);
  // The grip is behind the middle of a carbine: the muzzle is the end away from it.
  if (dot(sub(grip, com), long) > 0) long = scale(long, -1);
  return { com, long, side: norm(cross(long, tall)) };
}

export interface RestedFigure {
  readonly clip: string;
  readonly prefix: string;
  readonly releaseS: number;
  readonly landS: number;
  /** The correction at rest and at its largest, mm. */
  readonly liftEndMm: number;
  readonly liftMaxMm: number;
  /** The most he hangs above the ground from the collapse on, mm. */
  readonly floatMaxMm: number;
  readonly topMm: number;
  readonly handGapMm: number;
  readonly slideM: number;
  readonly tiltDeg: number;
  /** The jolt at the moment he lets go: the rifle's speed just after against just before, m/s and degrees a second. */
  readonly joltMs: number;
  readonly joltDegS: number;
  /** The nearest any OTHER man's hand lies to it, mm. */
  readonly otherGapMm: number;
  /** The share of the rifle, seen from above, that is the inside of an open sculpt. */
  readonly openShare: number;
  readonly tried: number;
  readonly lay: Lay;
  /** What is left of its slide once it lies flat (m). */
  readonly flatSlideM: number;
  /** How far each limb laid down was turned (degrees). */
  readonly limbDegs: string;
  /** What he wears in front, vest and belt: pressed in at rest, of its most on the way (mm). */
  readonly pressedMm: string;
}

/** One moment he could let go: the instant's index, the rifle there, and the speed it is carried at. */
interface Go {
  readonly r: number;
  readonly w0: Xf;
  readonly c0: V3;
  readonly v0: V3;
  /** Its turning there, a rotation vector in radians a second. */
  readonly spin: V3;
}
interface Lie {
  readonly rot: Q;
  readonly com: V3;
  readonly tilt: number;
  readonly cost: number;
  readonly go: Go;
  readonly joltMs: number;
  readonly joltDegS: number;
  readonly openShare: number;
  readonly muzzle: number;
  readonly lay: Lay;
}

const merged = (pieces: readonly Piece[], key: 'tris' | 'verts'): Uint32Array => {
  const out = new Uint32Array(pieces.reduce((n, p) => n + p[key].length, 0));
  let o = 0;
  for (const p of pieces) {
    out.set(p[key], o);
    o += p[key].length;
  }
  return out;
};

/** The key from which his head stays below `share` of its whole drop. */
export function releaseIndex(headY: readonly number[], share: number): number {
  const from = Math.max(...headY.slice(0, Math.max(1, Math.floor(headY.length / 8))));
  const to = headY[headY.length - 1];
  // The LAST time he is above the line, plus one: a stagger that dips and recovers is not the collapse.
  let i = headY.length - 1;
  while (i > 0 && headY[i] < from - share * (from - to)) i--;
  return i + 1;
}

/** How this man is laid down whole in this fall, if he is. */
export const proneOf = (team: RestTeam, fall: string, prefix: string): ProneShape | undefined => team.prone?.[`${fall}/${prefix}`] ?? team.prone?.[fall];

export function restDeaths(doc: Document, team: RestTeam, lenders: ReadonlyMap<string, Document> = new Map()): RestedFigure[] {
  const men = team.figures.map((f) => f.prefix);
  const out: RestedFigure[] = [];
  for (const [fall, corpse] of team.clips) {
    for (const { prefix, fireBone } of team.figures) {
      const like = team.like?.[`${fall}/${prefix}`];
      if (like) {
        const [a, b] = [fall, corpse].map((clip) => doc.getRoot().listAnimations().find((x) => x.getName() === clip)!);
        const lender = lenders.get(`${like.team}@${like.rev}`);
        if (!lender) throw new Error(`death rest: ${fall}/${prefix} falls like ${like.team}, whose file was not given`);
        if (like.fromS < KEEP_S) throw new Error(`death rest: ${fall}/${prefix} falls like another from ${like.fromS} s, before ${KEEP_S}`);
        fallsLike(doc, a, b, prefix, fireBone, lender, like, FPS, team.stays?.[fall]);
      }
      const by = team.later?.[`${fall}/${prefix}`];
      if (by) goLater(doc, doc.getRoot().listAnimations().find((a) => a.getName() === fall)!, prefix, by, KEEP_S, FPS);
    }
    const rig = new Rig(doc);
    const mesh = new PosedMesh(rig, men);
    const anims = doc.getRoot().listAnimations();
    const fallAnim = anims.find((a) => a.getName() === fall);
    const corpseAnim = anims.find((a) => a.getName() === corpse);
    if (!fallAnim || !corpseAnim) throw new Error(`death rest: no ${fall} or no ${corpse}`);
    out.push(...restOne(doc, rig, mesh, fallAnim, corpseAnim, team));
  }
  return out;
}

function restOne(doc: Document, rig: Rig, mesh: PosedMesh, fallAnim: Animation, corpseAnim: Animation, team: RestTeam): RestedFigure[] {
  const clip = fallAnim.getName();
  const figures = team.figures.filter(({ prefix }) => !team.asIs?.[clip]?.includes(prefix));
  const tracks = tracksOf(fallAnim);
  const [t0, t1] = clipRange(tracks);
  const fps = team.keyedAt?.[clip] ?? FPS;
  const times = denseTimes(tracks, fps);
  const n = times.length;
  const dt = (t1 - t0) / (n - 1);
  if (times.some((t, i) => Math.abs(t - (t0 + i * dt)) > 1e-4)) throw new Error(`death rest: ${clip}'s keys are not on a ${fps} Hz grid`);
  if (fps !== FPS && figures.some(({ prefix }) => !team.stays?.[clip]?.includes(`${prefix}_weapon`))) throw new Error(`death rest: ${clip} is keyed at ${fps} Hz, and a rifle falls at ${FPS}`);
  const keep = Math.ceil((KEEP_S - t0) / dt);
  // Every key and every midpoint, the instants the gates read: index 2i is key i.
  const fine = Array.from({ length: 2 * n - 1 }, (_, i) => (i % 2 === 0 ? times[i / 2] : (times[(i - 1) / 2] + times[(i + 1) / 2]) / 2));
  const poses = fine.map((t) => rig.sample(tracks, t));
  const turned: { node: Node; from: number; liesAsItLay?: boolean }[] = [];
  const limbDegs = new Map<string, string>();
  // 0. A man who ends face down: every part of him to the ground, before it is asked how high he must be.
  // What stays where the clip has it, whatever is done to the man it hangs on.
  const stays = (team.stays?.[clip] ?? []).map((name) => rig.node(name)).map((bone) => ({ bone, world: poses.map((p) => rig.worldOf(bone, p)) }));
  const putBack = (): void => { for (const { bone, world } of stays) for (let i = 2 * keep; i < fine.length; i++) poses[i].set(bone, rig.localFor(bone, world[i], poses[i])); };
  {
    for (const { prefix } of figures) {
      const prone = proneOf(team, clip, prefix);
      if (!prone) continue;
      const flat = layFlat(rig, mesh, prefix, poses[poses.length - 1], prone);
      const head = rig.node(`${prefix}_head`);
      const headY = poses.map((p) => rig.worldOf(head, p).t[1]);
      for (const [bone, turn] of flat.turns) {
        const share = flatShare(fine, headY, bone.getName(), prone, team.letsGoS?.[`${clip}/${prefix}`]?.[0]);
        for (let i = 0; i < fine.length; i++) if (share[i] > 0) poses[i] = withTurn(poses[i], bone, qslerp([0, 0, 0, 1], turn, share[i]));
        turned.push({ node: bone, from: share.findIndex((x) => x > 0) });
      }
      limbDegs.set(prefix, flat.said);
    }
  }
  // 0a. A man who would fall across another goes on past him.
  for (const { prefix } of figures) {
    const by = team.goesOn?.[`${clip}/${prefix}`];
    if (!by) continue;
    const root = rig.node(`${prefix}_root`);
    const headY = times.map((_, i) => rig.worldOf(rig.node(`${prefix}_head`), poses[2 * i]).t[1]);
    const [a, b] = team.goesOnS?.[`${clip}/${prefix}`] ?? GOES_ON_WINDOW.map((share) => times[releaseIndex(headY, share)]);
    if (a < KEEP_S) throw new Error(`death rest: ${clip}/${prefix} goes on from ${a} s, before ${KEEP_S}`);
    fine.forEach((t, i) => {
      const x = Math.max(0, Math.min(1, (t - a) / (b - a)));
      const share = x * x * (3 - 2 * x);
      const was = poses[i].get(root)!;
      if (share > 0) poses[i].set(root, { ...was, t: [was.t[0] + by[0] * share, was.t[1], was.t[2] + by[1] * share] });
    });
  }
  putBack();
  const posed = poses.map((p) => mesh.positions(p));
  // 0b. Whose boots stay on the ground, and from when: from there on his legs follow his hips, and do not hold him up.
  const legs = new Map<string, Leg[]>();
  for (const { prefix } of figures) {
    const restS = team.bootsDownS?.[`${clip}/${prefix}`];
    if (restS !== undefined) legs.set(prefix, legsOf(rig, mesh, prefix, fine, poses, restS));
  }

  // 1. The man.
  // What is shrunk to nothing the whole way down (the charge an engineer sets only in `work`) is a point in the air, and holds nobody up.
  const hidden = new Set([...new Set(mesh.dominant)].filter((bone) => poses.every((p) => rig.worldOf(bone, p).s < 1e-6)));
  const lifts = new Map<string, number[]>();
  const floats = new Map<string, number>();
  const release = new Map<string, number>();
  for (const { prefix } of figures) {
    // What he wears in front gives way to the ground (1a); it does not hold him up.
    const gives = new Set(team.fronts ? frontBones(prefix, team.fronts).map((b) => rig.node(b)) : []);
    // Nor does what he has let slip from his back.
    if (team.setDown?.prefix === prefix) gives.add(rig.node(`${prefix}_${team.setDown.bone}`));
    // Nor does what stays where it is while he moves.
    for (const { bone } of stays) for (const n of rig.nodes) for (let x: Node | null | undefined = n; x; x = rig.parent.get(x)) if (x === bone) gives.add(n);
    const all = merged(mesh.pieces.filter((p) => p.man === prefix && !p.weapon), 'verts').filter((v) => !gives.has(mesh.dominant[v]) && !hidden.has(mesh.dominant[v]));
    // Until his hand opens the rifle in it is a part of him, and it too stops at the ground.
    const holdsTo = team.letsGoS?.[`${clip}/${prefix}`]?.[1] ?? -1;
    const held = merged(mesh.pieces.filter((p) => p.man === prefix && p.weapon), 'verts');
    const follows = (legs.get(prefix) ?? []).map((leg) => ({ leg, bones: new Set(['thigh', 'shin', 'foot'].map((b) => rig.node(`${prefix}_${b}_${leg.side}`))) }));
    const low = posed.map((pos, i) => {
      const off = follows.filter(({ leg }) => i > leg.from && i < fine.length - 2);
      const verts = off.length > 0 ? all.filter((v) => !off.some(({ bones }) => bones.has(mesh.dominant[v]))) : all;
      return fine[i] > holdsTo || i < 2 * keep ? lowest(pos, verts) : Math.min(lowest(pos, verts), lowest(pos, held));
    });
    const head = rig.node(`${prefix}_head`);
    release.set(prefix, releaseIndex(times.map((_, i) => rig.worldOf(head, poses[2 * i]).t[1]), RELEASE_WINDOW[0]));
    // A midpoint's need falls on both its keys, so the line between them clears it.
    const need = times.map((_, i) => TOUCH_M - Math.min(low[2 * i], low[Math.max(0, 2 * i - 1)], low[Math.min(2 * n - 2, 2 * i + 1)]));
    const lands = release.get(prefix)!;
    const pull = need.map((_, i) => (i < lands ? 40 : 1));
    // While he stands on his feet the need is a sole's own rounding, not a correction.
    const heldFrom = team.heldFromS?.[`${clip}/${prefix}`];
    if (heldFrom !== undefined) {
      const deep = Math.max(0, need[keep - 1]);
      for (let i = keep; times[i] < heldFrom; i++) need[i] -= deep * (1 - (times[i] - times[keep - 1]) / (heldFrom - times[keep - 1]));
    }
    const lift = solveLift(need.map((x, i) => (i < lands && x < 0.003 ? Math.min(0, x) : x)), keep, pull);
    lifts.set(prefix, lift);
    floats.set(prefix, Math.max(...low.map((y, i) => (i < 2 * lands ? 0 : y + (lift[Math.floor(i / 2)] + lift[Math.ceil(i / 2)]) / 2))));
  }
  const liftAt = (prefix: string, i: number): number => {
    const l = lifts.get(prefix)!;
    return (l[Math.floor(i / 2)] + l[Math.ceil(i / 2)]) / 2;
  };
  // The posed bodies as they will be: each man's vertices moved up by his own lift.
  for (let i = 0; i < fine.length; i++) {
    for (const { prefix } of figures) {
      const d = liftAt(prefix, i);
      const root = rig.node(`${prefix}_root`);
      const x = poses[i].get(root)!;
      poses[i].set(root, { ...x, t: [x.t[0], x.t[1] + d, x.t[2]] });
      for (const p of mesh.pieces) if (p.man === prefix) for (const v of p.verts) posed[i][v * 3 + 1] += d;
    }
  }

  // 1'. And his legs under him, each boot along the ground to where it lies.
  for (const [prefix, both] of legs) {
    for (const leg of both) {
      const { fastestMs, pulledM, lowestM, slackDeg } = bootDown(rig, mesh, prefix, leg, fine, poses, TOUCH_M, (need) => solveLift(need, 1, need.map(() => 1)));
      for (const b of ['thigh', 'shin', 'foot']) {
        const node = rig.node(`${prefix}_${b}_${leg.side}`);
        const known = turned.find((x) => x.node === node);
        if (known) known.from = Math.min(known.from, leg.from);
        else turned.push({ node, from: leg.from, liesAsItLay: true });
      }
      limbDegs.set(prefix, `${limbDegs.get(prefix) ?? ''}; ${leg.side} boot slides from ${fine[leg.from].toFixed(2)} to ${fine[leg.to].toFixed(2)} s, ${fastestMs.toFixed(1)} m/s at most, dragged ${(pulledM * 100).toFixed(0)} cm, his leg ${(lowestM * 1000).toFixed(0)} mm at the lowest, then ${slackDeg.toFixed(0)} deg to go`);
    }
  }
  putBack();
  if (legs.size > 0 || stays.length > 0) for (let i = 0; i < fine.length; i++) posed[i] = mesh.positions(poses[i]);

  // 1a. What he wears in front: pressed in as far as the ground asks at each instant, along the smoothest curve that does it.
  const presses = new Map<Node, number[]>();
  if (team.fronts) {
    for (const bone of figures.flatMap(({ prefix }) => frontBones(prefix, team.fronts!).map((b) => rig.node(b)))) {
      const into = inwards(rig, bone);
      const need = poses.map((p, i) => (i < 2 * keep ? 0 : pressFor(rig, mesh, bone, p, into, TOUCH_M)));
      const press = solveLift(need, 2 * keep, need.map(() => 1));
      press.forEach((by, i) => { if (by > 0) poses[i] = pressed(poses[i], bone, into, by); });
      presses.set(bone, press);
    }
    for (let i = 0; i < fine.length; i++) posed[i] = mesh.positions(poses[i]);
  }

  // 1b. His legs and his head, down to the ground with the rest of him.
  const laid = team.laid?.[clip] ?? [];
  if (laid.length > 0) {
    for (const { prefix } of figures) {
      const from = 2 * release.get(prefix)!;
      const degs: string[] = [];
      for (const limb of laid) {
        const bone = rig.node(limbBone(prefix, limb));
        const { turn, deg } = limbDrop(rig, mesh, prefix, limb, poses[poses.length - 1], TOUCH_M);
        const room = poses.map((p, i) => (i < from ? 0 : roomFor(rig, mesh, prefix, limb, p, turn, TOUCH_M)));
        const share = easeIn(room, from);
        if (!share) throw new Error(`death rest: ${clip} ${prefix}: his ${limb} cannot come down without going into the ground on the way`);
        for (let i = from; i < fine.length; i++) if (share[i] > 0) poses[i] = withTurn(poses[i], bone, qslerp([0, 0, 0, 1], turn, share[i]));
        turned.push({ node: bone, from: share.findIndex((x) => x > 0) });
        degs.push(`${limb} ${deg.toFixed(1)}`);
      }
      limbDegs.set(prefix, degs.join(', '));
    }
    for (let i = 0; i < fine.length; i++) posed[i] = mesh.positions(poses[i]);
  }

  // 1c. What he carries slung comes off beside him, before the rifles look for their places.
  if (team.setDown) {
    const bone = rig.node(`${team.setDown.prefix}_${team.setDown.bone}`);
    setDown(rig, mesh, bone, team.setDown, fine, poses, TOUCH_M).forEach((w, i) => poses[i].set(bone, rig.localFor(bone, w, poses[i])));
    for (let i = 0; i < fine.length; i++) posed[i] = mesh.positions(poses[i]);
  }

  // 2. The rifle.
  const bodies = merged(mesh.pieces.filter((p) => !p.weapon), 'tris').filter((_, i, all) => !hidden.has(mesh.dominant[all[i - (i % 3)]]));
  const results: RestedFigure[] = [];
  const loose = new Map<string, { from: number; world: Xf[] }>();
  const taken: Set<number> = new Set();
  const muzzles: number[] = [];
  const lyingRifles: V3[][] = [];
  const endPos = posed[posed.length - 1];
  const handsAtRest = new Map(
    team.figures.map(({ prefix }) => {
      const both = new Set(['hand_L', 'hand_R'].map((b) => `${prefix}_${b}`));
      const all = mesh.pieces.filter((p) => p.man === prefix && !p.weapon).flatMap((p) => Array.from(p.verts).filter((v) => both.has(mesh.dominant[v].getName())));
      const seen = all.length > 0 ? all : ['forearm_L', 'forearm_R'].flatMap((b) => handVerts(rig, mesh, prefix, b));
      return [prefix, thin(seen.map((v): V3 => [endPos[v * 3], endPos[v * 3 + 1], endPos[v * 3 + 2]]))] as const;
    })
  );
  for (const { prefix, fireBone } of figures) {
    const bone = rig.node(`${prefix}_weapon`);
    // It lies already, and stays.
    if (stays.some((x) => x.bone === bone)) continue;
    const pieces = mesh.pieces.filter((p) => p.man === prefix && p.weapon);
    const start = posed[0];
    const startInv = invert(rig.worldOf(bone, poses[0]));
    const localOf = (vs: Uint32Array): V3[] => Array.from(vs, (v) => apply(startInv, [start[v * 3], start[v * 3 + 1], start[v * 3 + 2]]));
    const rifle = merged(pieces, 'verts');
    const all = localOf(rifle);
    const gun = localOf(merged(pieces.filter((p) => p.mesh === 'weapon'), 'verts'));
    if (gun.length === 0) throw new Error(`death rest: ${prefix} carries no rifle on his weapon bone`);
    const hand = handVerts(rig, mesh, prefix, fireBone);
    const mean = (pos: Float32Array): V3 => scale(hand.reduce((a, v) => add(a, [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]), [0, 0, 0] as V3), 1 / hand.length);
    const grip = apply(startInv, mean(start));
    const axes = rifleAxes(gun, grip);
    const palm = mean(endPos);
    const body = gun.filter((p) => { const q = sub(p, axes.com); return len(sub(q, scale(axes.long, dot(q, axes.long)))) < BARREL_M; });
    const gunShape = pieces.filter((p) => p.mesh === 'weapon').flatMap((p) => Array.from(p.tris, (v) => apply(startInv, [start[v * 3], start[v * 3 + 1], start[v * 3 + 2]])));
    const others = [...handsAtRest].filter(([m]) => m !== prefix).flatMap(([, h]) => h);

    // When he lets go: any key while his head comes down through `RELEASE_WINDOW`, whichever asks the least of the rifle.
    const headY = times.map((_, i) => rig.worldOf(rig.node(`${prefix}_head`), poses[2 * i]).t[1]);
    // He has let go before the rifle he holds would go into the ground.
    const buried = posed.findIndex((pos) => lowest(pos, rifle) < 0);
    const given = team.approved?.[`${clip}/${prefix}`];
    const goes: Go[] = [];
    const own = team.letsGoS?.[`${clip}/${prefix}`];
    const [first, final] = own ? own.map((t) => times.findIndex((x) => x >= t - 1e-6)) : RELEASE_WINDOW.map((share) => releaseIndex(headY, share));
    for (let i = first; i <= final; i++) {
      const r = 2 * i;
      if (buried >= 0 && r >= buried) break;
      if (fine[r] < (given?.fromS ?? 0)) continue;
      const w0 = rig.worldOf(bone, poses[r]);
      const c0 = apply(w0, axes.com);
      const was = rig.worldOf(bone, poses[r - 4]);
      const v0 = scale(sub(c0, apply(was, axes.com)), 1 / (fine[r] - fine[r - 4]));
      goes.push({ r, w0, c0, v0, spin: scale(turnOf(was.r, w0.r), 1 / (fine[r] - fine[r - 4])) });
    }

    if (goes.length === 0) throw new Error(`death rest: ${clip} ${prefix}: his rifle is in the ground before he lets go`);

    const lies: Lie[] = [];
    for (const sideSign of given ? [given.side] : ([1, -1] as const)) {
      const s = settle(all, axes.com, scale(axes.side, sideSign));
      const flat = qfromTo(s.up, [0, 1, 0]);
      const outline = all.map((p) => qrot(flat, sub(p, axes.com)));
      const rise = -Math.min(...outline.map((p) => p[1])) + TOUCH_M;
      const top = Math.max(...outline.map((p) => p[1])) + rise;
      const openShare = openFromAbove(gunShape.map((p) => qrot(flat, p)));
      const line = body.map((p) => qrot(flat, sub(p, axes.com)));
      const lastOver = lastCovered(posed, bodies, goes[0].r, top + LIE_ROOM_M);
      for (const yaw of given ? [given.yaw] : Array.from({ length: 36 }, (_, i) => i * 10)) {
        const turn = qaxis([0, 1, 0], (yaw * Math.PI) / 180);
        const foot = thin(outline.map((p) => qrot(turn, p)));
        const steel = thin(line.map((p) => qrot(turn, p)));
        const rot = qmul(turn, flat);
        const toGrip = qrot(rot, sub(grip, axes.com));
        const ahead = qrot(rot, axes.long);
        const muzzle = (Math.atan2(ahead[2], ahead[0]) * 180) / Math.PI;
        const alike = Math.max(0, ...muzzles.map((m) => 1 - Math.abs(((muzzle - m + 540) % 360) - 180) / ALIKE_DEG));
        for (const dx of given ? [given.dx] : GRID_M) {
          for (const dz of given ? [given.dz] : GRID_M) {
            const com: V3 = [palm[0] + dx, rise, palm[2] + dz];
            let gap = Infinity;
            let clearFrom = -1;
            for (const p of foot) {
              const x = com[0] + p[0];
              const z = com[2] + p[2];
              const cell = cellOf(x, z);
              if (taken.has(cell)) clearFrom = Infinity;
              clearFrom = Math.max(clearFrom, lastOver.get(cell) ?? -1);
              if (clearFrom >= fine.length - 1) break;
            }
            // A lie that is given may lie close under a sleeve: `clear` judges it triangle by triangle.
            if (clearFrom === Infinity || (!given && clearFrom >= fine.length - 1)) continue;
            for (const p of steel) gap = Math.min(gap, Math.hypot(com[0] + p[0] - palm[0], com[2] + p[2] - palm[2]));
            if (gap > HAND_GAP_MAX_M) continue;
            let other = Infinity;
            for (const h of others) for (const p of steel) other = Math.min(other, Math.hypot(com[0] + p[0] - h[0], com[2] + p[2] - h[2]));
            // His, never his neighbour's.
            if (other < gap + 0.05) continue;
            const near = 2.5 * gap + 0.6 * Math.hypot(com[0] + toGrip[0] - palm[0], com[2] + toGrip[2] - palm[2]) + 2 * Math.max(0, 0.3 - other);
            for (const go of goes) {
              const f = flight(go.c0, go.v0[1], com);
              if (!given && go.r + (f.fallS + SLAP_S) * FPS * 2 <= clearFrom) continue;
              const joltMs = len(sub(f.v, go.v0));
              const joltRad = len(sub(scale(turnOf(go.w0.r, rot), 1 / (f.fallS + SLAP_S)), go.spin));
              const cost = near + 0.6 * joltMs + 0.05 * joltRad + 1.2 * Math.hypot(com[0] - go.c0[0], com[2] - go.c0[2]) + 2 * openShare + 0.6 * alike;
              lies.push({ rot, com, tilt: s.tiltDeg, cost, go, joltMs, joltDegS: (joltRad * 180) / Math.PI, openShare, muzzle, lay: { side: sideSign, yaw, dx, dz } });
            }
          }
        }
      }
    }
    lies.sort((x, y) => x.cost - y.cost);
    const gunTris = merged(pieces, 'tris');
    const arms = new Set(['hand_L', 'hand_R', 'forearm_L', 'forearm_R'].map((b) => `${prefix}_${b}`));
    const notArms = bodies.filter((_, i) => !arms.has(mesh.dominant[bodies[i - (i % 3)]].getName()));
    let tried = 0;
    let best: { lie: Lie; fallen: Tumble; joltMs: number; joltRad: number } | null = null;
    const reach = body.map((p) => dot(sub(p, axes.com), axes.long));
    const [butt, muzzleEnd] = [Math.min(...reach), Math.max(...reach)];
    const reachesFor = (lie: Lie): boolean => {
      const ahead = qrot(lie.rot, axes.long);
      return reachesForHand(thin(body.map((p) => add(qrot(lie.rot, sub(p, axes.com)), lie.com))), add(lie.com, scale(ahead, muzzleEnd)), ahead, muzzleEnd - butt, others, team.pictureRoomM);
    };
    const gyration = (axis: V3): number => Math.sqrt(gun.reduce((a, p) => { const q = sub(p, axes.com); return a + dot(q, q) - dot(q, axis) ** 2; }, 0) / gun.length);
    /** The ways down to one lie from one moment, each with what it costs. */
    const waysDown = (lie: Lie): { lie: Lie; fallen: Tumble; joltMs: number; joltRad: number; cost: number }[] => {
      const { r, w0, v0, spin } = lie.go;
      const at = fine.slice(r).map((t) => t - fine[r]);
      const under = underTurn(w0.r, lie.rot, axes.com, all);
      return SPINS.flatMap((rate) => {
        const fallen = tumble(w0, axes.com, under, gyrationIn(w0.r, gyration), v0[1], rate, lie, at);
        if (!fallen || fallen.landS > at[at.length - 1] - STILL_S) return [];
        const joltMs = len(sub(fallen.v, v0));
        const joltRad = len(sub(fallen.spin, spin));
        return [{ lie, fallen, joltMs, joltRad, cost: 0.6 * joltMs + 0.1 * joltRad + 4 * fallen.flatSlideM + 0.5 * fallen.landS }];
      }).sort((x, y) => x.cost - y.cost);
    };
    const clear = (r: number, world: readonly Xf[]): boolean => {
      for (let k = 0; r + k < fine.length; k++) {
        const t = fine[r + k] - fine[r];
        if (t < BODY_CLEAR_S) continue;
        // Once both are still, every eighth instant is every instant.
        if (t > 0.8 && r + k !== fine.length - 1 && k % 8 !== 0) continue;
        const pos = placed(posed[r + k], rifle, all, world[k]);
        if (crossings(pos, gunTris, pos, t < HANDS_CLEAR_S ? notArms : bodies) > 0) return false;
      }
      return true;
    };
    const failed: Lie[] = [];
    // An approved lie: every moment and every spin are weighed together. Otherwise lie by lie, the cheapest first.
    const asked = given ? [lies] : lies.map((l) => [l]);
    for (const batch of asked) {
      if (!given && reachesFor(batch[0])) continue;
      // A lie next to one that crossed him, let go at the same moment, would cross him too.
      if (failed.some((f) => f.go === batch[0].go && Math.abs(dot4(f.rot, batch[0].rot)) > 0.98 && Math.hypot(f.com[0] - batch[0].com[0], f.com[2] - batch[0].com[2]) < 0.12)) continue;
      const ways = batch.flatMap(waysDown).sort((x, y) => x.cost - y.cost);
      best = ways.find((w) => tried++ <= MAX_TRIES && clear(w.lie.go.r, w.fallen.world)) ?? null;
      if (best || tried > MAX_TRIES) break;
      failed.push(batch[0]);
    }
    if (!best) throw new Error(`death rest: ${clip} ${prefix}: no place beside his hand is clear (${lies.length} lies, ${tried} tried)`);
    const { r, c0 } = best.lie.go;
    loose.set(prefix, { from: r, world: best.fallen.world });
    const last = best.fallen.world[best.fallen.world.length - 1];
    const lying = all.map((p) => apply(last, p));
    const down = placed(endPos, rifle, all, last);
    const tris = merged(pieces, 'tris');
    for (let k = 0; k < tris.length; k += 3) lyingRifles.push([0, 1, 2].map((c): V3 => [down[tris[k + c] * 3], down[tris[k + c] * 3 + 1], down[tris[k + c] * 3 + 2]]));
    for (const p of thin(lying)) taken.add(cellOf(p[0], p[2]));
    muzzles.push(best.lie.muzzle);
    const gunLying = gun.map((p) => apply(last, p));
    const steelLying = body.map((p) => apply(last, p));
    let gap = Infinity;
    for (const v of hand) for (const g of steelLying) gap = Math.min(gap, Math.hypot(endPos[v * 3] - g[0], endPos[v * 3 + 1] - g[1], endPos[v * 3 + 2] - g[2]));
    results.push({
      clip,
      prefix,
      releaseS: fine[r],
      landS: fine[r] + best.fallen.landS,
      liftEndMm: lifts.get(prefix)![n - 1] * 1000,
      liftMaxMm: Math.max(...lifts.get(prefix)!) * 1000,
      floatMaxMm: floats.get(prefix)! * 1000,
      topMm: Math.max(...gunLying.map((p) => p[1])) * 1000,
      handGapMm: gap * 1000,
      slideM: Math.hypot(best.lie.com[0] - c0[0], best.lie.com[2] - c0[2]),
      tiltDeg: best.lie.tilt,
      joltMs: best.joltMs,
      joltDegS: (best.joltRad * 180) / Math.PI,
      otherGapMm: Math.min(...others.map((h) => Math.min(...steelLying.map((g) => len(sub(h, g)))))) * 1000,
      openShare: best.lie.openShare,
      tried,
      lay: best.lie.lay,
      flatSlideM: best.fallen.flatSlideM,
      limbDegs: limbDegs.get(prefix) ?? '',
      pressedMm: [...presses].filter(([b]) => b.getName().startsWith(`${prefix}_`)).map(([, p]) => [p[n * 2 - 2], Math.max(...p)].map((x) => Math.round(x * 1000)).join(' of ')).join(', '),
    });
  }

  // 3. Written back: the root's height, and the rifle's own two tracks in its parent's frame.
  for (const { prefix } of figures) {
    const root = rig.node(`${prefix}_root`);
    const rows = times.map((_, i) => poses[2 * i].get(root)!.t);
    writeTrack(doc, fallAnim, root, 'translation', times, rows.flat());
    const bone = rig.node(`${prefix}_weapon`);
    const [c0, c1] = clipRange(tracksOf(corpseAnim));
    const lieThere = (): void => writeTrack(doc, corpseAnim, root, 'translation', [c0, c1], [...rows[n - 1], ...rows[n - 1]]);
    const dropped = loose.get(prefix);
    if (!dropped) { lieThere(); continue; }
    const { from, world } = dropped;
    const kept = (['translation', 'rotation'] as const).map((path) => {
      const tr = tracks.get(`${prefix}_weapon.${path}`);
      if (!tr) throw new Error(`death rest: ${clip} has no ${prefix}_weapon.${path} track`);
      return tr;
    });
    const locals = world.map((w, k) => rig.localFor(bone, w, poses[from + k]));
    keyed(doc, fallAnim, kept[0], fine, from, locals.map((x) => x.t));
    keyed(doc, fallAnim, kept[1], fine, from, locals.map((x) => x.r));
    const end = locals[locals.length - 1];
    lieThere();
    writeTrack(doc, corpseAnim, bone, 'translation', [c0, c1], [...end.t, ...end.t]);
    writeTrack(doc, corpseAnim, bone, 'rotation', [c0, c1], [...end.r, ...end.r]);
    // The shreds on it, hidden, stay with it.
    if (rig.has(`${prefix}_shreds`)) for (const anim of [fallAnim, corpseAnim]) rideAlong(doc, anim, rig.node(`${prefix}_shreds`), bone, ['translation', 'rotation']);
  }
  const [c0, c1] = clipRange(tracksOf(corpseAnim));
  for (const { node, from, liesAsItLay } of turned) {
    const track = tracks.get(`${node.getName()}.rotation`);
    if (!track) throw new Error(`death rest: ${clip} has no ${node.getName()}.rotation track`);
    const rows = fine.slice(from).map((_, k) => poses[from + k].get(node)!.r);
    keyed(doc, fallAnim, track, fine, from, rows);
    const end = rows[rows.length - 1];
    if (!liesAsItLay) writeTrack(doc, corpseAnim, node, 'rotation', [c0, c1], [...end, ...end]);
  }

  for (const bone of presses.keys()) {
    const rows = poses.map((p) => p.get(bone)!.t);
    const end = rows[rows.length - 1];
    writeTrack(doc, fallAnim, bone, 'translation', fine, rows.flat());
    writeTrack(doc, corpseAnim, bone, 'translation', [c0, c1], [...end, ...end]);
  }

  // What stayed where it was, keyed against the man it hangs on.
  for (const { bone } of stays) for (const path of ['translation', 'rotation'] as const) {
    const track = tracks.get(`${bone.getName()}.${path}`);
    if (!track) throw new Error(`death rest: ${clip} has no ${bone.getName()}.${path} track`);
    const rows = poses.slice(2 * keep).map((p) => { const x = p.get(bone)!; return path === 'rotation' ? x.r : x.t; });
    keyed(doc, fallAnim, track, fine, 2 * keep, rows);
    const now = tracksOf(fallAnim).get(`${bone.getName()}.${path}`)!.values;
    const end = Array.from(now.slice(-(path === 'rotation' ? 4 : 3)));
    writeTrack(doc, corpseAnim, bone, path, [c0, c1], [...end, ...end]);
  }

  // 4. What hangs off his back settles onto him; the rifle came to rest clear of it where he wore it, and he lies as he lay.
  if (team.wornBack) {
    const back = rig.node(`${team.wornBack.prefix}_${team.wornBack.bone}`);
    const at = settledBack(rig, team.wornBack, fine, poses);
    const end = at[at.length - 1];
    writeTrack(doc, fallAnim, back, 'translation', fine, at.flatMap((x) => [...x.t]));
    writeTrack(doc, fallAnim, back, 'rotation', fine, at.flatMap((x) => [...x.r]));
    writeTrack(doc, corpseAnim, back, 'translation', [c0, c1], [...end.t, ...end.t]);
    writeTrack(doc, corpseAnim, back, 'rotation', [c0, c1], [...end.r, ...end.r]);
  }

  if (team.setDown) {
    const bone = rig.node(`${team.setDown.prefix}_${team.setDown.bone}`);
    const at = poses.map((p) => p.get(bone)!);
    const end = at[at.length - 1];
    let prev: Q = at[0].r;
    const turns = at.map((x) => (prev = dot4(x.r, prev) < 0 ? (x.r.map((v) => -v) as Q) : x.r));
    writeTrack(doc, fallAnim, bone, 'translation', fine, at.flatMap((x) => [...x.t]));
    writeTrack(doc, fallAnim, bone, 'rotation', fine, turns.flatMap((x) => [...x]));
    writeTrack(doc, corpseAnim, bone, 'translation', [c0, c1], [...end.t, ...end.t]);
    writeTrack(doc, corpseAnim, bone, 'rotation', [c0, c1], [...prev, ...prev]);
  }

  // 5. Last, his headcloth: it hangs from the head and lies on the chest they ended with.
  if (team.cloth) {
    // Over the rifles as they lie: it falls on them, not through them.
    const floor = drapedOver(lyingRifles);
    for (const { prefix } of figures) {
      const cloth = rig.node(`${prefix}_cloth`);
      const at = poses.map((p) => rig.worlds(p));
      const locals = hangingCloth(rig, prefix, fine, (i, node) => at[i](node), floor).map((w, i) => rig.localFor(cloth, w, poses[i]));
      let prev: Q = locals[0].r;
      const turns = locals.map((x) => (prev = dot4(x.r, prev) < 0 ? (x.r.map((v) => -v) as Q) : x.r));
      const end = locals[locals.length - 1];
      writeTrack(doc, fallAnim, cloth, 'translation', [t0, t1], [...locals[0].t, ...end.t]);
      writeTrack(doc, fallAnim, cloth, 'rotation', fine, turns.flat());
      writeTrack(doc, corpseAnim, cloth, 'translation', [c0, c1], [...end.t, ...end.t]);
      writeTrack(doc, corpseAnim, cloth, 'rotation', [c0, c1], [...turns[turns.length - 1], ...turns[turns.length - 1]]);
    }
  }
  return results;
}

/** The keys a track had up to the release, as they were, then the new ones. */
function keyed(doc: Document, anim: Animation, tr: Track, fine: readonly number[], from: number, rows: readonly (readonly number[])[]): void {
  const k = tr.path === 'rotation' ? 4 : 3;
  const times: number[] = [];
  const values: number[] = [];
  for (let i = 0; i < tr.times.length && tr.times[i] < fine[from] - 1e-5; i++) {
    times.push(tr.times[i]);
    values.push(...tr.values.subarray(i * k, i * k + k));
  }
  let prev = values.slice(-k);
  rows.forEach((row, i) => {
    const flip = k === 4 && prev.length === 4 && row.reduce((a, x, j) => a + x * prev[j], 0) < 0;
    const v = flip ? row.map((x) => -x) : [...row];
    times.push(fine[from + i]);
    values.push(...v);
    prev = v;
  });
  writeTrack(doc, anim, tr.node, tr.path, times, values);
}

/** The camera's elevation, and where its picture's right and up lie on the ground from each of the four corners. */
const ELEVATION = Math.PI / 6;
const CORNERS = [45, 135, 225, 315].map((deg) => {
  const a = (deg * Math.PI) / 180;
  const right: V3 = [-Math.sin(a), 0, Math.cos(a)];
  const up: V3 = [-Math.sin(ELEVATION) * Math.cos(a), Math.cos(ELEVATION), -Math.sin(ELEVATION) * Math.sin(a)];
  return (p: V3): readonly [number, number] => [dot(p, right), dot(p, up)];
});

/** Whether a lying rifle seems to reach for a hand: it comes within `room` of one in the picture, from any corner, or
 *  one lies ahead of its muzzle within its own length. */
export function reachesForHand(rifle: readonly V3[], muzzle: V3, ahead: V3, length: number, hands: readonly V3[], room: number): boolean {
  const along = Math.hypot(ahead[0], ahead[2]);
  for (const h of hands) {
    const [x, z] = [h[0] - muzzle[0], h[2] - muzzle[2]];
    const far = Math.hypot(x, z);
    if (far < length && (x * ahead[0] + z * ahead[2]) / (far * along) > Math.cos((POINTS_AT_DEG * Math.PI) / 180)) return true;
  }
  return CORNERS.some((see) => {
    const flat = hands.map(see);
    return rifle.some((p) => { const [x, y] = see(p); return flat.some((h) => Math.hypot(h[0] - x, h[1] - y) < room); });
  });
}

/** A radius of gyration asked for about a world axis, of a body whose frame stands at `r`. */
const gyrationIn = (r: Q, about: (axis: V3) => number) => (axis: V3): number => about(qrot(qconj(r), axis));

const dot4 = (a: Q, b: Q): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];

/** The flesh of the hand on the trigger: the vertices his hand bone carries, or the far end of a forearm that is one with it. */
export function handVerts(rig: Rig, mesh: PosedMesh, prefix: string, fireBone: string): number[] {
  const node = rig.node(`${prefix}_${fireBone}`);
  const mine: number[] = [];
  for (const p of mesh.pieces) if (p.man === prefix && !p.weapon && p.mesh === 'uniform') for (const v of p.verts) if (mesh.dominant[v] === node) mine.push(v);
  if (mine.length < 8) throw new Error(`death rest: ${prefix}_${fireBone} carries ${mine.length} vertices`);
  if (fireBone.startsWith('hand')) return mine;
  const rest = mesh.positions(new Map(rig.rest) as Pose);
  const o = rig.restWorld.get(node)!.t;
  const far = mine.map((v) => Math.hypot(rest[v * 3] - o[0], rest[v * 3 + 1] - o[1], rest[v * 3 + 2] - o[2]));
  const reach = Math.max(...far);
  return mine.filter((_, i) => far[i] > reach - 0.1);
}

const CELL = 0.02;
const cellOf = (x: number, z: number): number => (Math.floor(x / CELL) + 4096) * 8192 + Math.floor(z / CELL) + 4096;

/** The height cloth is held at over things that lie on the ground: their own top and a little, falling away evenly to either
 *  side (one down for one along), as cloth drawn over an edge does. So it has no step in it for the cloth to be thrown by. */
function drapedOver(faces: readonly (readonly V3[])[]): (x: number, z: number) => number {
  const step = 0.005;
  const room = 0.006;
  const key = (i: number, j: number): number => (i + 4096) * 8192 + j + 4096;
  const top = new Map<number, number>();
  const seen = new Set<string>();
  for (const [a, b, c] of faces) {
    const n = Math.max(1, Math.ceil(Math.max(len(sub(b, a)), len(sub(c, a)), len(sub(c, b))) / 0.01));
    for (let u = 0; u <= n; u++) {
      for (let v = 0; u + v <= n; v++) {
        const p = add(a, add(scale(sub(b, a), u / n), scale(sub(c, a), v / n)));
        const [i, j, h] = [Math.round(p[0] / step), Math.round(p[2] / step), p[1] + room];
        if (h <= 0 || seen.has(`${i} ${j} ${Math.round(h / 0.002)}`)) continue;
        seen.add(`${i} ${j} ${Math.round(h / 0.002)}`);
        const r = Math.ceil(h / step);
        for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) {
          const y = h - step * Math.hypot(x, z);
          if (y > (top.get(key(i + x, j + z)) ?? 0)) top.set(key(i + x, j + z), y);
        }
      }
    }
  }
  return (x, z) => {
    const [i, j] = [Math.floor(x / step), Math.floor(z / step)];
    const [f, g] = [x / step - i, z / step - j];
    const at = (p: number, q: number): number => top.get(key(p, q)) ?? 0;
    return (at(i, j) * (1 - f) + at(i + 1, j) * f) * (1 - g) + (at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f) * g;
  };
}

/** One point per ground cell of an outline. */
function thin(points: readonly V3[]): V3[] {
  const seen = new Map<number, V3>();
  for (const p of points) seen.set(cellOf(p[0], p[2]), p);
  return [...seen.values()];
}

/** By ground cell, the last instant from `from` on at which anything of a man lower than `top` covers it, with the room kept. */
function lastCovered(posed: readonly Float32Array[], tris: Uint32Array, from: number, top: number): Map<number, number> {
  const out = new Map<number, number>();
  const spots = [[0, 0], [1, 0], [0, 1], [0.5, 0], [0, 0.5], [0.5, 0.5], [1 / 3, 1 / 3]] as const;
  const mark = (i: number): void => {
    const pos = posed[i];
    const seen = new Set<number>();
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t] * 3;
      const b = tris[t + 1] * 3;
      const c = tris[t + 2] * 3;
      if (pos[a + 1] > top && pos[b + 1] > top && pos[c + 1] > top) continue;
      for (const [u, v] of spots) seen.add(cellOf(pos[a] * (1 - u - v) + pos[b] * u + pos[c] * v, pos[a + 2] * (1 - u - v) + pos[b + 2] * u + pos[c + 2] * v));
    }
    for (const cell of seen) for (const o of ROOM_CELLS) out.set(cell + o, i);
  };
  for (let i = from; i < posed.length - 1; i += 4) mark(i);
  mark(posed.length - 1);
  return out;
}
const ROOM_CELLS = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((z) => x * 8192 + z));

/** A copy of posed positions with the weapon's vertices put where `world` has them. */
function placed(pos: Float32Array, verts: Uint32Array, local: readonly V3[], world: Xf): Float32Array {
  const out = new Float32Array(pos);
  verts.forEach((v, k) => {
    const q = apply(world, local[k]);
    out[v * 3] = q[0];
    out[v * 3 + 1] = q[1];
    out[v * 3 + 2] = q[2];
  });
  return out;
}

/** The turn from one orientation to another, the short way: a rotation vector in radians. */
function turnOf(from: Q, to: Q): V3 {
  const q = qmul(to, qconj(from));
  const w = q[3] < 0 ? -1 : 1;
  const v: V3 = [q[0] * w, q[1] * w, q[2] * w];
  const l = len(v);
  return l < 1e-9 ? [0, 0, 0] : scale(v, (2 * Math.atan2(l, q[3] * w)) / l);
}

/** Of a triangle soup seen from straight above, the share of what shows that is a face's back: the inside of an open shape. */
export function openFromAbove(tris: readonly V3[]): number {
  const top = new Map<number, { y: number; back: boolean }>();
  const step = 0.004;
  for (let t = 0; t + 2 < tris.length; t += 3) {
    const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    if (Math.abs(ny) < 1e-12) continue;
    for (let i = Math.ceil(Math.min(a[0], b[0], c[0]) / step); i * step <= Math.max(a[0], b[0], c[0]); i++) {
      for (let j = Math.ceil(Math.min(a[2], b[2], c[2]) / step); j * step <= Math.max(a[2], b[2], c[2]); j++) {
        const x = i * step;
        const z = j * step;
        const u = ((b[2] - z) * (c[0] - x) - (b[0] - x) * (c[2] - z)) / ny;
        const v = ((c[2] - z) * (a[0] - x) - (c[0] - x) * (a[2] - z)) / ny;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const y = u * a[1] + v * b[1] + (1 - u - v) * c[1];
        const key = (i + 4096) * 8192 + j + 4096;
        const was = top.get(key);
        if (!was || y > was.y) top.set(key, { y, back: ny < 0 });
      }
    }
  }
  let back = 0;
  for (const c of top.values()) if (c.back) back++;
  return top.size === 0 ? 0 : back / top.size;
}

/** After the centre of mass has fallen, the end still in the air has this long to slap down (s). */
const SLAP_S = 0.06;

/** A first guess that ranks the lies before any is tried: the free fall from `c0` that ends lying at `com`, how long it falls, the speed it leaves with, how long it then slides.
 *  The speed along the ground is the one from which friction stops it exactly there. */
export function flight(c0: V3, vy0: number, com: V3): { readonly fallS: number; readonly v: V3; readonly slideS: number } {
  const vy = Math.max(LEAVES_AT[0], Math.min(LEAVES_AT[1], vy0));
  const fallS = (vy + Math.sqrt(vy * vy + 2 * GRAVITY * Math.max(0.02, c0[1] - com[1]))) / GRAVITY;
  const d = Math.hypot(com[0] - c0[0], com[2] - c0[2]);
  const brake = FRICTION * GRAVITY;
  const v = brake * (Math.sqrt(fallS * fallS + (2 * d) / brake) - fallS);
  return { fallS, v: d < 1e-9 ? [0, vy, 0] : [(v * (com[0] - c0[0])) / d, vy, (v * (com[2] - c0[2])) / d], slideS: v / brake };
}

/** The steps of `tumble`: of time (s; fifty to a key, so every key falls on one), and of the turn it reads the ground's height along. */
const TICK_S = 1 / (100 * FPS);
const TURNS = 240;

/** How high the middle of a rifle is above the ground with its lowest corner on it, along the turn from `from` to `to`; and how
 *  far its farthest corner is from its middle (m). */
export interface Under {
  readonly heights: readonly number[];
  readonly reach: number;
}
export function underTurn(from: Q, to: Q, com: V3, points: readonly V3[]): Under {
  const local = points.map((p) => sub(p, com));
  const heights = Array.from({ length: TURNS + 1 }, (_, i) => { const q = qslerp(from, to, i / TURNS); let low = Infinity; for (const p of local) low = Math.min(low, qrot(q, p)[1]); return TOUCH_M - low; });
  return { heights, reach: Math.max(...local.map(len)) };
}

export interface Tumble {
  readonly world: Xf[];
  /** Lying still, and lying flat: seconds after he let go. */
  readonly landS: number;
  readonly flatS: number;
  /** How far it still slides once it lies flat (m). */
  readonly flatSlideM: number;
  /** The speed it leaves with, and the spin about the turn's own axis (rad/s, a vector). */
  readonly v: V3;
  readonly spin: V3;
}

/**
 * The rifle from his hands to the ground, let go at `w0` with the spin `rate` (rad/s) towards how it will lie. It turns along
 * the shortest way to `lie`, and only the ground changes how fast: in the air it keeps its spin and its centre of mass falls
 * freely; where a corner touches, the ground pushes up as hard as it must to keep that corner out, and no push ever pulls it
 * down. That push turns the rifle about the corner (`gyration` is its radius about the turn's axis) and, by friction, takes
 * its speed along the ground: a little while it tips, most in the slap that ends it. The speed it leaves with is the one that
 * stops it exactly at `lie`. World transforms, one per `at`; null when it does not come to lie there before the last of them.
 */
export function tumble(w0: Xf, com: V3, under: Under, gyration: (axis: V3) => number, vy0: number, rate: number, lie: { readonly rot: Q; readonly com: V3 }, at: readonly number[]): Tumble | null {
  const c0 = apply(w0, com);
  const vec = turnOf(w0.r, lie.rot);
  const angle = len(vec);
  if (angle < 1e-6) return null;
  const axis = scale(vec, 1 / angle);
  const { heights, reach } = under;
  const inertia = (gyration(axis) * angle) ** 2;
  const end = at[at.length - 1];
  const fall = (room: number): { y: number[]; u: number[]; drag: number[]; flat: number } | null => {
    // Room for what a corner cuts below its arc between two keys: none where it starts (it is where his hands had it), none at rest.
    const slack = Math.min(room, Math.max(0, c0[1] - heights[0]));
    const table = heights.map((h, i) => h + Math.min(room, slack + (room * 8 * i) / TURNS, (room * 8 * (TURNS - i)) / TURNS));
    const ground = (u: number): readonly [number, number] => {
      const x = Math.min(TURNS - 1e-9, Math.max(0, u * TURNS));
      const i = Math.floor(x);
      return [table[i] + (table[i + 1] - table[i]) * (x - i), (table[i + 1] - table[i]) * TURNS];
    };
    let y = c0[1];
    let vy = Math.max(LEAVES_AT[0], Math.min(LEAVES_AT[1], vy0));
    let u = 0;
    let du = rate / angle;
    let taken = 0;
    let flat = -1;
    const out = { y: [y], u: [u], drag: [0], flat: 0 };
    for (let k = 1; k * TICK_S <= end + TICK_S; k++) {
      vy -= GRAVITY * TICK_S;
      y += vy * TICK_S;
      u += du * TICK_S;
      if (u < -0.02) return null;
      if (u >= 1) {
        // Round before anything touched: a rifle does not stop turning in the air.
        if (flat < 0 && y > lie.com[1] + 0.01) return null;
        if (flat < 0) flat = k * TICK_S;
        u = 1;
        du = 0;
      }
      const [h, slope] = u >= 1 ? [lie.com[1], 0] : ground(u);
      if (y <= h) {
        y = h;
        const into = slope * du - vy;
        if (into > 0) {
          const push = into / (1 + (slope * slope) / inertia);
          vy += push;
          du -= (push * slope) / inertia;
          taken += FRICTION * push;
        }
      }
      out.y.push(y);
      out.u.push(u);
      out.drag.push(taken);
    }
    return flat < 0 ? null : { ...out, flat };
  };
  // The room follows from how fast it turns, and how fast it turns hardly from the room: twice round.
  let room = TURNING_M;
  let run = fall(room);
  for (let i = 0; run && i < 2; i++) {
    const per = Math.round((at.length > 1 ? at[1] - at[0] : 0) / TICK_S);
    let widest = 0;
    for (let k = per; k < run.u.length; k += 8) widest = Math.max(widest, (run.u[k] - run.u[k - per]) * angle);
    room = Math.max(TURNING_M, (reach * widest * widest) / 8);
    run = fall(room);
  }
  if (!run) return null;
  const { y, u, drag, flat } = run;
  // The speed along the ground, less what friction has taken so far: the start that carries it exactly to where it lies.
  const far = Math.hypot(lie.com[0] - c0[0], lie.com[2] - c0[2]);
  const way = (speed: number): number => drag.reduce((a, d) => a + Math.max(0, speed - d) * TICK_S, 0);
  let [lo, hi] = [0, 20];
  for (let i = 0; i < 50; i++) if (way((lo + hi) / 2) < far) lo = (lo + hi) / 2; else hi = (lo + hi) / 2;
  const speed = hi;
  if (speed >= drag[drag.length - 1]) return null;
  const along: V3 = far < 1e-9 ? [0, 0, 0] : [(lie.com[0] - c0[0]) / far, 0, (lie.com[2] - c0[2]) / far];
  const gone: number[] = [];
  let sum = 0;
  let still = flat;
  drag.forEach((d, k) => { gone.push(sum); const v = Math.max(0, speed - d); sum += v * TICK_S; if (v > 0) still = Math.max(still, k * TICK_S); });
  const world = at.map((t): Xf => {
    const k = Math.min(y.length - 1, Math.round(t / TICK_S));
    if (t >= still) return { r: lie.rot, s: 1, t: sub(lie.com, qrot(lie.rot, com)) };
    const q = u[k] >= 1 ? lie.rot : qslerp(w0.r, lie.rot, u[k]);
    const g = Math.min(far, gone[k]);
    return { r: q, s: 1, t: sub([c0[0] + along[0] * g, y[k], c0[2] + along[2] * g], qrot(q, com)) };
  });
  const vy = Math.max(LEAVES_AT[0], Math.min(LEAVES_AT[1], vy0));
  return { world, landS: still, flatS: flat, flatSlideM: far - Math.min(far, gone[Math.round(flat / TICK_S)]), v: [along[0] * speed, vy, along[2] * speed], spin: scale(axis, rate) };
}
