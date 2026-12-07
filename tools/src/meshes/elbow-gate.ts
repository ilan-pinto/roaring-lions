/**
 * GH-1846: the free elbow, measured. For every figure (a `<prefix>_upperarm_L` / `<prefix>_forearm_L` pair) in a team
 * GLB's `move` and `moveFire`, the signed sagittal bend from the upper arm's bone direction to the forearm's, with the
 * whole animated chain composed (glTF: +X forward, +Y up, so the angle is about Z). Positive is flexion (the forearm
 * forward of the upper arm), negative is the forearm BEHIND it.
 *
 * A figure is refused when, anywhere in the cycle, its forearm sits more than `BEHIND_TOLERANCE_DEG` behind its upper
 * arm AND more than that behind its own rest. The second half keeps an authored static pose out of it (the recoilless
 * gunner's rest is -9.6 deg and never moves): what is refused is a CLIP that drives the elbow backward, which is what
 * rig.py's old `elbow_l` sign did (13-25 deg, GH-1846 step 1).
 */
import type { Animation, Document, Node } from '@gltf-transform/core';
import { qmul, qrot, qslerp, type Q, type V3 } from './motion/math';

export const BEHIND_TOLERANCE_DEG = 2;
export const ELBOW_GATE_CLIPS = ['move', 'moveFire'] as const;
const SAMPLES = 120;

export type Sampler = (t: number) => Q;
/** Each rotation channel of `anim` as a sampler by node (also read by `hinge-gate.ts`). */
export function samplersOf(anim: Animation | null): Map<Node, Sampler> {
  const out = new Map<Node, Sampler>();
  if (anim === null) return out;
  for (const c of anim.listChannels()) {
    const node = c.getTargetNode();
    const s = c.getSampler();
    if (!node || !s || c.getTargetPath() !== 'rotation') continue;
    const times = Array.from(s.getInput()?.getArray() ?? []);
    const vals = Array.from(s.getOutput()?.getArray() ?? []);
    const step = s.getInterpolation() === 'STEP';
    out.set(node, (t: number): Q => {
      if (t <= times[0]) return vals.slice(0, 4) as Q;
      for (let i = 1; i < times.length; i++) {
        if (t <= times[i]) {
          const a = vals.slice((i - 1) * 4, i * 4) as Q;
          if (step) return a;
          return qslerp(a, vals.slice(i * 4, i * 4 + 4) as Q, (t - times[i - 1]) / (times[i] - times[i - 1]));
        }
      }
      return vals.slice(-4) as Q;
    });
  }
  return out;
}

/** A node's world rotation at `t`, the animated chain composed (rest TRS where a channel is missing). */
export function worldRot(node: Node, samplers: Map<Node, Sampler>, t: number): Q {
  const chain: Node[] = [];
  for (let n: Node | null = node; n; n = n.getParentNode()) chain.unshift(n);
  let q: Q = [0, 0, 0, 1];
  for (const c of chain) q = qmul(q, samplers.get(c)?.(t) ?? (c.getRotation() as Q));
  return q;
}

const sagittal = (v: V3): number => Math.atan2(v[0], -v[1]);
function bendRad(up: Node, fore: Node, samplers: Map<Node, Sampler>, t: number): number {
  const u = qrot(worldRot(up, samplers, t), [0, 1, 0]);
  const f = qrot(worldRot(fore, samplers, t), [0, 1, 0]);
  let d = sagittal(f) - sagittal(u);
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

export interface ElbowReading {
  readonly prefix: string;
  readonly clip: string;
  /** The bend at the rest pose, deg. */
  readonly restDeg: number;
  /** The most negative bend in the clip, deg (negative: the forearm behind the upper arm). */
  readonly minDeg: number;
  /** The most negative bend relative to the rest, deg. */
  readonly minVsRestDeg: number;
  /** True when both are past `BEHIND_TOLERANCE_DEG` at one instant: the clip drives the elbow backward. */
  readonly behind: boolean;
}

/** Every figure's reading in `move` and `moveFire` (a clip the file lacks is skipped). */
export function readElbows(doc: Document): ElbowReading[] {
  const root = doc.getRoot();
  const nodes = root.listNodes();
  const out: ElbowReading[] = [];
  const deg = (r: number): number => (r * 180) / Math.PI;
  for (const fore of nodes.filter((n) => n.getName().endsWith('_forearm_L'))) {
    const prefix = fore.getName().slice(0, -'_forearm_L'.length);
    const up = nodes.find((n) => n.getName() === `${prefix}_upperarm_L`);
    if (!up) continue;
    const rest = bendRad(up, fore, new Map(), 0);
    for (const clip of ELBOW_GATE_CLIPS) {
      const anim = root.listAnimations().find((a) => a.getName() === clip) ?? null;
      if (anim === null) continue;
      const samplers = samplersOf(anim);
      const times = anim.listSamplers().flatMap((s) => Array.from(s.getInput()?.getArray() ?? []));
      const t0 = Math.min(...times);
      const t1 = Math.max(...times);
      let minB = Infinity;
      let minRel = Infinity;
      let behind = false;
      const tol = (BEHIND_TOLERANCE_DEG * Math.PI) / 180;
      for (let k = 0; k <= SAMPLES; k++) {
        const b = bendRad(up, fore, samplers, t0 + ((t1 - t0) * k) / SAMPLES);
        minB = Math.min(minB, b);
        minRel = Math.min(minRel, b - rest);
        if (b < -tol && b - rest < -tol) behind = true;
      }
      out.push({ prefix, clip, restDeg: deg(rest), minDeg: deg(minB), minVsRestDeg: deg(minRel), behind });
    }
  }
  return out;
}
