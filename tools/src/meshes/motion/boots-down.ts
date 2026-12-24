/**
 * A man who goes down on his back keeps his boots on the ground (GH-3115). The bought fall throws both legs straight up as his seat
 * lands, 0.8 to 1.1 m, and it read as comic. His trunk falls as it did; each boot, from the last moment it stands, slides out along
 * the ground to where it comes to rest, and the knee folds between it and the hip (two bones, one answer, no search).
 *
 * How he lies is not this module's: at the clip's last instant every bone is left as it was found.
 */
import { add, dot, len, norm, qangle, qconj, qfromTo, qmul, qrot, qslerp, scale, sub, type Q, type V3 } from './math';
import type { Node } from '@gltf-transform/core';
import type { PosedMesh } from './posed-mesh';
import type { Pose, Rig } from './rig';

/** One leg from the moment its boot last stands. */
export interface Leg {
  readonly side: 'L' | 'R';
  /** The instant its boot last stands, and the one it lies at. */
  readonly from: number;
  readonly to: number;
}

/** A boot whose lowest point is no higher than this is standing (m). By then the ankle of his second boot is already on its way up, at 6 to 9 m/s,
 *  and stops there; caught any earlier, while that leg is still folded under him, its knee spins round the line from hip to ankle at up to 37 m/s. */
const STANDS_M = 0.015;
/** His leg is never pulled quite straight on the way: at full length the knee snaps (share of its length). */
const REACH = 0.985;

/** So long after the boot lies the leg is slack (s). */
const SLACK_S = 0.4;

const smooth = (x: number): number => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };
const flat = (v: V3): V3 => [v[0], 0, v[2]];

/** The vertices of one of his leg's bones, in that bone's own frame. */
function vertsOn(rig: Rig, mesh: PosedMesh, bone: string): V3[] {
  const node = rig.node(bone);
  const rest = rig.restWorld.get(node)!;
  const pos = mesh.positions(new Map(rig.rest));
  const out: V3[] = [];
  mesh.dominant.forEach((b, v) => { if (b === node) out.push(scale(qrot(qconj(rest.r), sub([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]], rest.t)), 1 / rest.s)); });
  if (out.length === 0) throw new Error(`boots down: nothing on ${bone}`);
  return out;
}

/** From when to when each boot of his slides, read off the fall as it is. */
export function legsOf(rig: Rig, mesh: PosedMesh, prefix: string, fine: readonly number[], poses: readonly Pose[], restS: number): Leg[] {
  return (['L', 'R'] as const).map((side) => {
    const foot = rig.node(`${prefix}_foot_${side}`);
    const verts = vertsOn(rig, mesh, `${prefix}_foot_${side}`);
    const low = poses.map((p) => { const w = rig.worldOf(foot, p); return w.t[1] + Math.min(...verts.map((v) => qrot(w.r, v)[1] * w.s)); });
    const top = low.indexOf(Math.max(...low));
    let from = top;
    while (from > 0 && low[from] > STANDS_M) from--;
    const to = fine.findIndex((t) => t >= restS - 1e-6);
    if (from === 0 || to <= from) throw new Error(`boots down: ${prefix}'s ${side} boot stands last at ${fine[from]} s and is to lie at ${restS}`);
    return { side, from, to };
  });
}

/** Rewrites one leg in `poses`, from `leg.from` to the last instant but one. `ground` is where the lowest of a boot is held (m). */
export function bootDown(rig: Rig, mesh: PosedMesh, prefix: string, leg: Leg, fine: readonly number[], poses: Pose[], ground: number, over: (need: number[]) => number[]): { readonly fastestMs: number; readonly pulledM: number; readonly lowestM: number; readonly slackDeg: number } {
  const [thigh, shin, foot] = ['thigh', 'shin', 'foot'].map((b) => rig.node(`${prefix}_${b}_${leg.side}`));
  const last = poses.length - 1;
  const [sole, calf, lap] = [foot, shin, thigh].map((b) => vertsOn(rig, mesh, b.getName()));
  const [start, rest] = [poses[leg.from], poses[last]];
  const hung = [thigh, shin, foot].map((b) => [start.get(b)!, rest.get(b)!] as const);
  const [a0, a1] = [rig.worldOf(foot, start).t, rig.worldOf(foot, rest).t];
  const stood = rig.worldOf(foot, start).r;
  const restLow = Math.min(...sole.map((v) => qrot(rig.worldOf(foot, rest).r, v)[1])) + a1[1];
  const [l1, l2] = [len(sub(rig.worldOf(shin, rest).t, rig.worldOf(thigh, rest).t)), len(sub(a1, rig.worldOf(shin, rest).t))];
  // Which way the knee stands off the line from hip to ankle, in the thigh's own frame: as the boot last stands, and as he lies. The right
  // leg lies a few degrees past straight. Turned over to that side on the way its knee swept into the ground, so it bends as it stood
  // until the boot lies, and then goes slack through straight.
  const standsOff = (p: Pose): V3 => {
    const [h, k, a] = [thigh, shin, foot].map((b) => rig.worldOf(b, p).t);
    const dir = norm(sub(a, h));
    return qrot(qconj(rig.worldOf(thigh, p).r), norm(sub(sub(k, h), scale(dir, dot(sub(k, h), dir)))));
  };
  const [bent, lies] = [standsOff(start), standsOff(rest)];
  const kneeAt = norm(rest.get(shin)!.t);
  const ankleAt = norm(rest.get(foot)!.t);

  const n = last - leg.from;
  const along = Array.from({ length: n + 1 }, (_, k) => smooth((fine[leg.from + k] - fine[leg.from]) / (fine[leg.to] - fine[leg.from])));
  const hips = along.map((_, k) => rig.worldOf(thigh, poses[leg.from + k]).t);
  // Slack, the leg goes with his hips over the last centimetres they settle: held to its spot, a leg this straight took each of them up in the knee.
  const slackAt = along.map((_, k) => smooth((fine[leg.from + k] - fine[leg.to]) / SLACK_S));
  const way = along.map((u, k) => add(add(a0, scale(sub(a1, a0), u)), scale(flat(sub(hips[k], hips[n])), slackAt[k])));
  const gap = way.map((a, k) => len(flat(sub(hips[k], a))));
  // He lies with it all but straight: on the way there it may be stretched as far as that.
  const lain = Math.max(REACH, len(sub(a1, hips[n])) / (l1 + l2));
  const reach = (k: number): number => REACH + (lain - REACH) * along[k];
  // His hips roll back faster than the boot goes: then it is dragged along, by the smoothest curve that keeps his knee from locking.
  const need = way.map((a, k) => Math.max(0, gap[k] - Math.sqrt(Math.max(0, (reach(k) * (l1 + l2)) ** 2 - (hips[k][1] - a[1]) ** 2))));
  need[0] = need[n] = 0;
  const pull = over(need);

  let [fastest, lowest, slackDeg, was] = [0, Infinity, 0, a0];
  for (let k = 1; k < n; k++) {
    const i = leg.from + k;
    const u = along[k];
    const hip = hips[k];
    const a = add(way[k], scale(flat(sub(hip, way[k])), pull[k] / gap[k]));
    // The leg as it hangs from the hips, between how it stood and how it lies: which way the knee points is read off it.
    const over = rig.worldOf(rig.parent.get(thigh)!, poses[i]);
    const loose = qmul(over.r, qslerp(hung[0][0].r, hung[0][1].r, u));
    const slack = slackAt[k];
    const solve = (ankle: V3, off: V3): { t: Q; s: Q } => {
      const out = sub(ankle, hip);
      const d = Math.min(len(out), 0.9999 * (l1 + l2));
      const dir = norm(out);
      const f = qrot(loose, off);
      const bend = norm(sub(f, scale(dir, dot(f, dir))));
      const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
      const knee = add(hip, add(scale(dir, x), scale(bend, Math.sqrt(Math.max(0, l1 * l1 - x * x)))));
      const t = qmul(qfromTo(qrot(loose, kneeAt), norm(sub(knee, hip))), loose);
      const calfLoose = qmul(t, qslerp(hung[1][0].r, hung[1][1].r, u));
      return { t, s: qmul(qfromTo(qrot(calfLoose, ankleAt), norm(sub(ankle, knee))), calfLoose) };
    };
    /** The lowest of his thigh and calf (m). */
    const under = ({ t, s }: { t: Q; s: Q }): number => { const knee = add(hip, scale(qrot(t, kneeAt), l1)); return Math.min(...calf.map((v) => qrot(s, v)[1] + knee[1]), ...lap.map((v) => qrot(t, v)[1] + hip[1])); };
    const place = (ankle: V3): { t: Q; s: Q } => {
      const [p, q] = [solve(ankle, bent), solve(ankle, lies)];
      if (i === leg.to) slackDeg = (qangle(qmul(qconj(p.t), q.t)) * 180) / Math.PI;
      const leaf = (by: number): { t: Q; s: Q } => ({ t: qslerp(p.t, q.t, by), s: qslerp(p.s, q.s, by) });
      // No slacker than the ground under his calf lets him be.
      const clear = (x: { t: Q; s: Q }): boolean => under(x) >= ground;
      if (slack === 0 || clear(leaf(slack)) || !clear(leaf(0))) return leaf(slack);
      let [a, b] = [0, slack];
      for (let j = 0; j < 20; j++) if (clear(leaf((a + b) / 2))) a = (a + b) / 2; else b = (a + b) / 2;
      return leaf(a);
    };
    // His sole stays on the ground while he can, and goes with his shin as the leg lies down.
    let ankle: V3 = [a[0], a[1], a[2]];
    let leaf = place(ankle);
    let turn: Q = stood;
    // Straight, the leg may lie on his calf: then the boot rides over the ground by as much as keeps the calf out of it.
    let rides = 0;
    for (let round = 0; round < 6; round++) {
      turn = qslerp(stood, qmul(leaf.s, hung[2][1].r), u);
      const low = Math.min(...sole.map((v) => qrot(turn, v)[1]));
      ankle = [a[0], ground + (restLow - ground) * u - low + rides, a[2]];
      leaf = place(ankle);
      rides += 1.5 * Math.max(0, ground - under(leaf));
    }
    const pose: Pose = new Map(poses[i]);
    [qmul(qconj(over.r), leaf.t), qmul(qconj(leaf.t), leaf.s), qmul(qconj(leaf.s), turn)].forEach((q, b) => pose.set([thigh, shin, foot][b], { ...pose.get([thigh, shin, foot][b])!, r: q }));
    poses[i] = pose;
    ankle = rig.worldOf(foot, pose).t;
    fastest = Math.max(fastest, len(flat(sub(ankle, was))) / (fine[i] - fine[i - 1]));
    was = ankle;
    lowest = Math.min(lowest, ...[[thigh, lap], [shin, calf], [foot, sole]].flatMap(([b, vs]) => { const w = rig.worldOf(b as Node, pose); return (vs as V3[]).map((v) => qrot(w.r, v)[1] + w.t[1]); }));
  }
  return { fastestMs: fastest, pulledM: Math.max(...pull), lowestM: lowest, slackDeg };
}
