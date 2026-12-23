/**
 * How a man and his rifle come to rest (GH-2961). Two edits to a baked fall, and to the corpse pose it ends on:
 *
 * 1. THE MAN is raised or lowered on his root so that his lowest piece just touches the ground (`solveLift`). While he
 *    stands on his own feet he is left alone; from the collapse on, the correction is the smoothest curve that never lets
 *    a piece under the ground, so he does not bounce.
 * 2. THE RIFLE leaves his hands as he collapses (`RELEASE_WINDOW`), falls freely (`drop`: gravity down, one steady speed
 *    along the ground, then friction), and lies on its side beside him, on the facet its own weight settles it on
 *    (`settle`). When he lets go and where it lies are searched together for the cheapest pair in which it never crosses any
 *    man, on the way down or at rest (`restDeaths`). Dear are: a jolt at the moment he lets go (a hand going slack gives
 *    none; one that is still swinging the rifle up makes it a throw), a long flight, a lie far from his own hand or near
 *    another man's, a lie that shows the open side of a rifle cut from a sculpt, and a lie that copies the man before him.
 *
 * Nothing before `KEEP_S` moves: the ragdoll starts from this clip at 0.20 s (`HANDOFF_MS`, `ragdoll-rig.ts`), and it is
 * not this pass's to change.
 */
import type { Animation, Document } from '@gltf-transform/core';
import { crossings, lowest, PosedMesh, type Piece } from './posed-mesh';
import { add, apply, cross, dot, invert, len, norm, qaxis, qconj, qfromTo, qmul, qrot, qslerp, scale, sub, type Q, type V3, type Xf } from './math';
import { clipRange, denseTimes, Rig, tracksOf, type Pose, type Track } from './rig';
import { writeTrack } from './edit';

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
}

/** The keys up to here are left exactly as they are (s). */
export const KEEP_S = 0.3;
/** He lets go while his head comes down through these shares of its whole drop. */
export const RELEASE_WINDOW: readonly [number, number] = [0.2, 0.6];
/** After letting go the rifle has this long to clear his trunk and legs, and this long to clear his forearms and hands;
 *  from then on it may cross nothing of any man (s). */
export const BODY_CLEAR_S = 0.1;
export const HANDS_CLEAR_S = 0.2;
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

/** The orientation a rigid set of points settles in when laid down on the side `down` (a direction in its own frame),
 *  resting on the facet under its centre of mass; and the plane's height below that centre. */
export function settle(points: readonly V3[], com: V3, down: V3): { readonly up: V3; readonly tiltDeg: number } {
  // In a frame whose vertical is -down, the support plane z = a x + b y + c is the highest one under every point, judged
  // at the centre of mass: a three-variable linear programme, walked facet to facet.
  let up = scale(norm(down), -1);
  const first = up;
  for (let i = 0; i < 64; i++) {
    const heights = points.map((p) => dot(sub(p, com), up));
    const lo = Math.min(...heights);
    const near = points.filter((_, k) => heights[k] < lo + 0.0005).map((p) => sub(p, com));
    // The pull of the weight about the contact patch: from the nearest contact point to the foot of the centre of mass.
    const flat = near.map((p) => sub(p, scale(up, dot(p, up))));
    const foot = nearestInHull(flat);
    const lever = len(foot);
    if (lever < 0.002) break;
    // Tip about the contact, towards the centre of mass, until the next point touches.
    const dir = norm(scale(foot, -1));
    let ang = Infinity;
    const pivotAlong = dot(foot, dir);
    for (let k = 0; k < points.length; k++) {
      const p = sub(points[k], com);
      const along = dot(p, dir) - pivotAlong;
      const h = heights[k] - lo;
      if (along <= 0.001 || h < 0.0005) continue;
      ang = Math.min(ang, Math.atan2(h, along));
    }
    if (!Number.isFinite(ang) || ang > 0.6) break;
    // Turning the object so `dir` goes down by `ang` turns its own up vector towards `dir`... in its own frame, away.
    up = norm(add(scale(up, Math.cos(ang)), scale(dir, -Math.sin(ang))));
  }
  return { up, tiltDeg: (Math.acos(Math.min(1, dot(first, up))) * 180) / Math.PI };
}

/** The point nearest the origin in the convex hull of coplanar points (Gilbert's walk). */
function nearestInHull(points: readonly V3[]): V3 {
  let x = points.reduce((a, b) => (len(b) < len(a) ? b : a));
  for (let i = 0; i < 400; i++) {
    const s = points.reduce((a, b) => (dot(b, x) < dot(a, x) ? b : a));
    const d = sub(s, x);
    const dd = dot(d, d);
    if (dot(x, x) - dot(s, x) < 1e-9 || dd < 1e-14) break;
    x = add(x, scale(d, Math.min(1, Math.max(0, -dot(x, d) / dd))));
  }
  return x;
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

export function restDeaths(doc: Document, team: RestTeam): RestedFigure[] {
  const men = team.figures.map((f) => f.prefix);
  const out: RestedFigure[] = [];
  for (const [fall, corpse] of team.clips) {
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
  const tracks = tracksOf(fallAnim);
  const [t0, t1] = clipRange(tracks);
  const times = denseTimes(tracks, FPS);
  const n = times.length;
  const dt = (t1 - t0) / (n - 1);
  if (times.some((t, i) => Math.abs(t - (t0 + i * dt)) > 1e-4)) throw new Error(`death rest: ${clip}'s keys are not on a ${FPS} Hz grid`);
  const keep = Math.ceil((KEEP_S - t0) / dt);
  // Every key and every midpoint, the instants the gates read: index 2i is key i.
  const fine = Array.from({ length: 2 * n - 1 }, (_, i) => (i % 2 === 0 ? times[i / 2] : (times[(i - 1) / 2] + times[(i + 1) / 2]) / 2));
  const poses = fine.map((t) => rig.sample(tracks, t));
  const posed = poses.map((p) => mesh.positions(p));

  // 1. The man.
  const lifts = new Map<string, number[]>();
  const floats = new Map<string, number>();
  const release = new Map<string, number>();
  for (const { prefix } of team.figures) {
    const verts = merged(mesh.pieces.filter((p) => p.man === prefix && !p.weapon), 'verts');
    const low = posed.map((pos) => lowest(pos, verts));
    const head = rig.node(`${prefix}_head`);
    release.set(prefix, releaseIndex(times.map((_, i) => rig.worldOf(head, poses[2 * i]).t[1]), RELEASE_WINDOW[0]));
    // A midpoint's need falls on both its keys, so the line between them clears it.
    const need = times.map((_, i) => TOUCH_M - Math.min(low[2 * i], low[Math.max(0, 2 * i - 1)], low[Math.min(2 * n - 2, 2 * i + 1)]));
    const lands = release.get(prefix)!;
    const pull = need.map((_, i) => (i < lands ? 40 : 1));
    // While he stands on his feet the need is a sole's own rounding, not a correction.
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
    for (const { prefix } of team.figures) {
      const d = liftAt(prefix, i);
      const root = rig.node(`${prefix}_root`);
      const x = poses[i].get(root)!;
      poses[i].set(root, { ...x, t: [x.t[0], x.t[1] + d, x.t[2]] });
      for (const p of mesh.pieces) if (p.man === prefix) for (const v of p.verts) posed[i][v * 3 + 1] += d;
    }
  }

  // 2. The rifle.
  const bodies = merged(mesh.pieces.filter((p) => !p.weapon), 'tris');
  const results: RestedFigure[] = [];
  const loose = new Map<string, { from: number; world: Xf[] }>();
  const taken: Set<number> = new Set();
  const muzzles: number[] = [];
  const endPos = posed[posed.length - 1];
  const handsAtRest = new Map(
    team.figures.map(({ prefix }) => {
      const both = new Set(['hand_L', 'hand_R'].map((b) => `${prefix}_${b}`));
      const all = mesh.pieces.filter((p) => p.man === prefix && !p.weapon).flatMap((p) => Array.from(p.verts).filter((v) => both.has(mesh.dominant[v].getName())));
      const seen = all.length > 0 ? all : ['forearm_L', 'forearm_R'].flatMap((b) => handVerts(rig, mesh, prefix, b));
      return [prefix, thin(seen.map((v): V3 => [endPos[v * 3], endPos[v * 3 + 1], endPos[v * 3 + 2]]))] as const;
    })
  );
  for (const { prefix, fireBone } of team.figures) {
    const bone = rig.node(`${prefix}_weapon`);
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
    const goes: Go[] = [];
    for (let i = releaseIndex(headY, RELEASE_WINDOW[0]); i <= releaseIndex(headY, RELEASE_WINDOW[1]); i++) {
      const r = 2 * i;
      if (buried >= 0 && r >= buried) break;
      const w0 = rig.worldOf(bone, poses[r]);
      const c0 = apply(w0, axes.com);
      const was = rig.worldOf(bone, poses[r - 4]);
      const v0 = scale(sub(c0, apply(was, axes.com)), 1 / (fine[r] - fine[r - 4]));
      goes.push({ r, w0, c0, v0, spin: scale(turnOf(was.r, w0.r), 1 / (fine[r] - fine[r - 4])) });
    }

    if (goes.length === 0) throw new Error(`death rest: ${clip} ${prefix}: his rifle is in the ground before he lets go`);

    const lies: Lie[] = [];
    for (const sideSign of [1, -1]) {
      const s = settle(all, axes.com, scale(axes.side, sideSign));
      const flat = qfromTo(s.up, [0, 1, 0]);
      const outline = all.map((p) => qrot(flat, sub(p, axes.com)));
      const rise = -Math.min(...outline.map((p) => p[1])) + TOUCH_M;
      const top = Math.max(...outline.map((p) => p[1])) + rise;
      const openShare = openFromAbove(gunShape.map((p) => qrot(flat, p)));
      const line = body.map((p) => qrot(flat, sub(p, axes.com)));
      const lastOver = lastCovered(posed, bodies, goes[0].r, top + LIE_ROOM_M);
      for (let yaw = 0; yaw < 360; yaw += 10) {
        const turn = qaxis([0, 1, 0], (yaw * Math.PI) / 180);
        const foot = thin(outline.map((p) => qrot(turn, p)));
        const steel = thin(line.map((p) => qrot(turn, p)));
        const rot = qmul(turn, flat);
        const toGrip = qrot(rot, sub(grip, axes.com));
        const ahead = qrot(rot, axes.long);
        const muzzle = (Math.atan2(ahead[2], ahead[0]) * 180) / Math.PI;
        const alike = Math.max(0, ...muzzles.map((m) => 1 - Math.abs(((muzzle - m + 540) % 360) - 180) / ALIKE_DEG));
        for (let dx = -1.2; dx <= 1.2001; dx += 0.05) {
          for (let dz = -1.2; dz <= 1.2001; dz += 0.05) {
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
            if (clearFrom >= fine.length - 1) continue;
            for (const p of steel) gap = Math.min(gap, Math.hypot(com[0] + p[0] - palm[0], com[2] + p[2] - palm[2]));
            if (gap > HAND_GAP_MAX_M) continue;
            let other = Infinity;
            for (const h of others) for (const p of steel) other = Math.min(other, Math.hypot(com[0] + p[0] - h[0], com[2] + p[2] - h[2]));
            // His, never his neighbour's.
            if (other < gap + 0.05) continue;
            const near = 2.5 * gap + 0.6 * Math.hypot(com[0] + toGrip[0] - palm[0], com[2] + toGrip[2] - palm[2]) + 2 * Math.max(0, 0.3 - other);
            for (const go of goes) {
              const f = flight(go.c0, go.v0[1], com);
              if (go.r + (f.fallS + SLAP_S) * FPS * 2 <= clearFrom) continue;
              const joltMs = len(sub(f.v, go.v0));
              const joltRad = len(sub(scale(turnOf(go.w0.r, rot), 1 / (f.fallS + SLAP_S)), go.spin));
              const cost = near + 0.6 * joltMs + 0.05 * joltRad + 1.2 * Math.hypot(com[0] - go.c0[0], com[2] - go.c0[2]) + 2 * openShare + 0.6 * alike;
              lies.push({ rot, com, tilt: s.tiltDeg, cost, go, joltMs, joltDegS: (joltRad * 180) / Math.PI, openShare, muzzle });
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
    let best: { lie: Lie; path: Xf[]; land: number } | null = null;
    const failed: Lie[] = [];
    const reach = body.map((p) => dot(sub(p, axes.com), axes.long));
    const [butt, muzzleEnd] = [Math.min(...reach), Math.max(...reach)];
    const reachesFor = (lie: Lie): boolean => {
      const ahead = qrot(lie.rot, axes.long);
      return reachesForHand(thin(body.map((p) => add(qrot(lie.rot, sub(p, axes.com)), lie.com))), add(lie.com, scale(ahead, muzzleEnd)), ahead, muzzleEnd - butt, others, team.pictureRoomM);
    };
    for (const lie of lies) {
      if (reachesFor(lie)) continue;
      // A lie next to one that crossed him, let go at the same moment, would cross him too.
      if (failed.some((f) => f.go === lie.go && Math.abs(dot4(f.rot, lie.rot)) > 0.98 && Math.hypot(f.com[0] - lie.com[0], f.com[2] - lie.com[2]) < 0.12)) continue;
      if (tried++ > MAX_TRIES) break;
      const r = lie.go.r;
      const fallen = drop(lie.go.w0, axes.com, all, lie.go.v0, lie, fine.slice(r).map((t) => t - fine[r]));
      let ok = true;
      for (let k = 0; ok && r + k < fine.length; k++) {
        const t = fine[r + k] - fine[r];
        if (t < BODY_CLEAR_S) continue;
        // Once both are still, every eighth instant is every instant.
        if (t > 0.8 && r + k !== fine.length - 1 && k % 8 !== 0) continue;
        const pos = placed(posed[r + k], rifle, all, fallen.world[k]);
        ok = crossings(pos, gunTris, pos, t < HANDS_CLEAR_S ? notArms : bodies) === 0;
      }
      if (ok) {
        best = { lie, path: fallen.world, land: fallen.landS };
        break;
      }
      failed.push(lie);
    }
    if (!best) throw new Error(`death rest: ${clip} ${prefix}: no place beside his hand is clear (${lies.length} lies, ${tried} tried)`);
    const { r, c0 } = best.lie.go;
    loose.set(prefix, { from: r, world: best.path });
    const last = best.path[best.path.length - 1];
    const lying = all.map((p) => apply(last, p));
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
      landS: fine[r] + best.land,
      liftEndMm: lifts.get(prefix)![n - 1] * 1000,
      liftMaxMm: Math.max(...lifts.get(prefix)!) * 1000,
      floatMaxMm: floats.get(prefix)! * 1000,
      topMm: Math.max(...gunLying.map((p) => p[1])) * 1000,
      handGapMm: gap * 1000,
      slideM: Math.hypot(best.lie.com[0] - c0[0], best.lie.com[2] - c0[2]),
      tiltDeg: best.lie.tilt,
      joltMs: best.lie.joltMs,
      joltDegS: best.lie.joltDegS,
      otherGapMm: Math.min(...others.map((h) => Math.min(...steelLying.map((g) => len(sub(h, g)))))) * 1000,
      openShare: best.lie.openShare,
      tried,
    });
  }

  // 3. Written back: the root's height, and the rifle's own two tracks in its parent's frame.
  for (const { prefix } of team.figures) {
    const root = rig.node(`${prefix}_root`);
    const rows = times.map((_, i) => poses[2 * i].get(root)!.t);
    writeTrack(doc, fallAnim, root, 'translation', times, rows.flat());
    const bone = rig.node(`${prefix}_weapon`);
    const { from, world } = loose.get(prefix)!;
    const kept = (['translation', 'rotation'] as const).map((path) => {
      const tr = tracks.get(`${prefix}_weapon.${path}`);
      if (!tr) throw new Error(`death rest: ${clip} has no ${prefix}_weapon.${path} track`);
      return tr;
    });
    const locals = world.map((w, k) => rig.localFor(bone, w, poses[from + k]));
    keyed(doc, fallAnim, kept[0], fine, from, locals.map((x) => x.t));
    keyed(doc, fallAnim, kept[1], fine, from, locals.map((x) => x.r));
    const end = locals[locals.length - 1];
    const [c0, c1] = clipRange(tracksOf(corpseAnim));
    const rootEnd = rows[n - 1];
    writeTrack(doc, corpseAnim, root, 'translation', [c0, c1], [...rootEnd, ...rootEnd]);
    writeTrack(doc, corpseAnim, bone, 'translation', [c0, c1], [...end.t, ...end.t]);
    writeTrack(doc, corpseAnim, bone, 'rotation', [c0, c1], [...end.r, ...end.r]);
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

/** The free fall from `c0` that ends lying at `com`: how long it falls, the speed it leaves with, how long it then slides.
 *  The speed along the ground is the one from which friction stops it exactly there. */
export function flight(c0: V3, vy0: number, com: V3): { readonly fallS: number; readonly v: V3; readonly slideS: number } {
  const vy = Math.max(LEAVES_AT[0], Math.min(LEAVES_AT[1], vy0));
  const fallS = (vy + Math.sqrt(vy * vy + 2 * GRAVITY * Math.max(0.02, c0[1] - com[1]))) / GRAVITY;
  const d = Math.hypot(com[0] - c0[0], com[2] - c0[2]);
  const brake = FRICTION * GRAVITY;
  const v = brake * (Math.sqrt(fallS * fallS + (2 * d) / brake) - fallS);
  return { fallS, v: d < 1e-9 ? [0, vy, 0] : [(v * (com[0] - c0[0])) / d, vy, (v * (com[2] - c0[2])) / d], slideS: v / brake };
}

/**
 * The rifle from his hands to the ground: its centre of mass falls freely (`flight`), it turns at an even rate towards how it
 * will lie, and when an end touches first the rest of it slaps down. World transforms, one per `at`.
 */
export function drop(w0: Xf, com: V3, points: readonly V3[], v0: V3, lie: { readonly rot: Q; readonly com: V3 }, at: readonly number[]): { readonly world: Xf[]; readonly landS: number } {
  const c0 = apply(w0, com);
  const { fallS, v, slideS } = flight(c0, v0[1], lie.com);
  const turnS = fallS + SLAP_S;
  // What the farthest corner cuts off its arc between two keys: reach x (angle between them) squared / 8.
  const step = (len(turnOf(w0.r, lie.rot)) * (at.length > 1 ? at[1] - at[0] : 0)) / turnS;
  const cut = Math.max(TURNING_M, (Math.max(...points.map((p) => len(sub(p, com)))) * step * step) / 8);
  const world = at.map((t): Xf => {
    const u = Math.min(1, t / turnS);
    const r = qslerp(w0.r, lie.rot, u);
    const slid = Math.min(slideS, Math.max(0, t - fallS));
    const run = Math.min(t, fallS) + slid - (slid * slid) / (2 * Math.max(1e-9, slideS));
    const free = c0[1] + v[1] * t - (GRAVITY * t * t) / 2;
    const support = u >= 1 ? lie.com[1] : -Math.min(...points.map((p) => qrot(r, sub(p, com))[1])) + TOUCH_M + cut * Math.min(1, (1 - u) * 8);
    const c: V3 = [c0[0] + v[0] * run, Math.max(free, support), c0[2] + v[2] * run];
    return { r, s: 1, t: sub(c, qrot(r, com)) };
  });
  return { world, landS: Math.max(turnS, fallS + slideS) };
}
