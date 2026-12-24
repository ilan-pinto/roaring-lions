/**
 * One man of a team falls as a man of another team does (GH-3116). The Anti-Tank Team's two men were both given the Rifle Squad's
 * fall and ended in one pose. On the same skeleton a fall can be lent: up to `fromS` he does what he did, then he goes over into the
 * lent one, bone by bone, his hips over the spot they were over. What is in his hand stays in it.
 *
 * The lent clip is read from the lender's file as bought, so nothing done to it since is lent with it.
 */
import type { Animation, Document } from '@gltf-transform/core';
import { add, compose, invert, qaxis, qconj, qmul, qslerp, sub, type Q, type V3, type Xf } from './math';
import { clipRange, denseTimes, Rig, tracksOf, type Pose } from './rig';
import { movingTracks } from './goes-later';
import { writeTrack } from './edit';

export interface FallsLike {
  /** The lender: a team's file at a revision, the clip, the man. */
  readonly team: string;
  readonly rev: string;
  readonly clip: string;
  readonly prefix: string;
  /** From when to when he goes over into it (s). */
  readonly fromS: number;
  readonly toS: number;
  /** Turned this far round, seen from above, to the left (degrees), from `fromS` to `turnedS`. */
  readonly turnDeg: number;
  readonly turnedS: number;
}

/** The two skeletons agree to this: a joint's place in its parent (m) and its turn at rest (degrees; a hand's is its own). */
const SAME_BONE_M = 0.025;
const SAME_BONE_DEG = 2;

const smooth = (x: number): number => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };
const degBetween = (a: Q, b: Q): number => (2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * 180) / Math.PI;

/** The tracks this writes, in the fall and in the corpse: every one of his that moves, but what hangs on the bones in `not`. */
export const lentTracks = (anim: Animation, prefix: string, not: readonly string[] = []): string[] => movingTracks(anim, prefix).filter((name) => !not.includes(name.slice(0, name.lastIndexOf('.'))));

export function fallsLike(doc: Document, fall: Animation, corpse: Animation, prefix: string, hand: string, lender: Document, how: FallsLike, fps: number, not: readonly string[] = []): void {
  const [own, other] = [new Rig(doc), new Rig(lender)];
  const tracks = tracksOf(fall);
  const lentAnim = lender.getRoot().listAnimations().find((a) => a.getName() === how.clip);
  if (!lentAnim) throw new Error(`falls like: ${how.team} has no ${how.clip}`);
  const lent = tracksOf(lentAnim);
  const [t0, t1] = clipRange(tracks);
  if (clipRange(lent)[1] < t1) throw new Error(`falls like: ${how.team}'s ${how.clip} is over before ${fall.getName()}`);
  const root = own.node(`${prefix}_root`);
  const weapon = own.node(`${prefix}_weapon`);
  const fist = own.node(`${prefix}_${hand}`);
  const names = lentTracks(fall, prefix, not);
  const bones = [...new Set(names.map((name) => name.slice(0, name.lastIndexOf('.'))))].map((name) => own.node(name)).filter((n) => n !== weapon && n !== root);
  const like = new Map(bones.map((bone) => {
    const node = other.node(`${how.prefix}${bone.getName().slice(prefix.length)}`);
    const [a, b] = [own.rest.get(bone)!, other.rest.get(node)!];
    const off = Math.hypot(...sub(a.t, b.t));
    // The hips hang from a root of the man's own height.
    if (!bone.getName().endsWith('_pelvis') && (off > SAME_BONE_M || degBetween(a.r, b.r) > SAME_BONE_DEG)) throw new Error(`falls like: ${bone.getName()} is ${(off * 1000).toFixed(0)} mm and ${degBetween(a.r, b.r).toFixed(1)} deg from ${node.getName()}`);
    return [bone, node] as const;
  }));
  const otherRoot = other.node(`${how.prefix}_root`);
  const heightOf = (rig: Rig, p: string, pose: Pose): number => rig.worldOf(rig.node(`${p}_pelvis`), pose).t[1];
  const turnOver = (pose: Pose, t: number): Q => {
    const over = own.worldOf(root, pose).r;
    return qmul(qconj(over), qmul(qaxis([0, 1, 0], (how.turnDeg * smooth((t - how.fromS) / (how.turnedS - how.fromS)) * Math.PI) / 180), over));
  };

  const times = denseTimes(tracks, fps);
  const poses = times.map((t): Pose => {
    const pose = own.sample(tracks, t);
    if (t <= how.fromS + 1e-6) return pose;
    const held = compose(invert(own.worldOf(fist, pose)), own.worldOf(weapon, pose));
    const share = smooth((t - how.fromS) / (how.toS - how.fromS));
    const from = other.sample(lent, t);
    const was = own.worldOf(own.node(`${prefix}_pelvis`), pose).t[1];
    for (const [bone, node] of like) {
      const mine = pose.get(bone)!;
      pose.set(bone, { ...mine, r: qslerp(mine.r, from.get(node)!.r, share) });
    }
    // His hips at the height the lender's are at, over the spot his own were.
    const at = pose.get(root)!;
    const goal = heightOf(other, how.prefix, from) - other.restWorld.get(otherRoot)!.t[1] + own.restWorld.get(root)!.t[1];
    const up = invert({ t: [0, 0, 0], r: own.parent.get(root) ? own.worldOf(own.parent.get(root)!, pose).r : [0, 0, 0, 1], s: 1 });
    pose.set(root, { ...at, t: add(at.t, compose(up, { t: [0, (goal - was) * share, 0], r: [0, 0, 0, 1], s: 1 }).t) });
    const pelvis = own.node(`${prefix}_pelvis`);
    const hips = pose.get(pelvis)!;
    pose.set(pelvis, { ...hips, r: qmul(turnOver(pose, t), hips.r) });
    pose.set(weapon, own.localFor(weapon, compose(own.worldOf(fist, pose), held), pose));
    return pose;
  });

  const [c0, c1] = clipRange(tracksOf(corpse));
  for (const name of names) {
    const track = tracks.get(name)!;
    const k = track.path === 'rotation' ? 4 : 3;
    const value = (pose: Pose): readonly number[] => { const x: Xf = pose.get(track.node)!; return track.path === 'rotation' ? x.r : (x.t as V3); };
    const [at, rows]: [number[], number[]] = [[], []];
    track.times.forEach((t, i) => {
      if (t > how.fromS + 1e-6) return;
      at.push(t);
      rows.push(...track.values.subarray(i * k, i * k + k));
    });
    times.forEach((t, i) => {
      if (t <= how.fromS + 1e-6) return;
      const v = value(poses[i]);
      const before = rows.slice(-k);
      at.push(t);
      rows.push(...(k === 4 && v.reduce((s, x, j) => s + x * before[j], 0) < 0 ? v.map((x) => -x) : v));
    });
    writeTrack(doc, fall, track.node, track.path, at, rows);
    const end = rows.slice(-k);
    writeTrack(doc, corpse, track.node, track.path, [c0, c1], [...end, ...end]);
  }
  if (t0 > 1e-6) throw new Error(`falls like: ${fall.getName()} starts at ${t0} s`);
}
