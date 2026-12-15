/**
 * GH-1847: each elbow bends in its own hinge plane. A file whose importer measured its arms' hinges carries them in
 * `extras.rl_elbow_hinge` (upper-arm joint name -> the upper arm's FRONT in the bind pose, world axes: the side an
 * elbow flexes to, measured from the arm's own A-pose bend, `tools/units/import_meshy_kdf_team.py`). In every clip,
 * the front is carried by the upper arm's turn from the bind and the forearm's bend is compared with it: `offDeg` is
 * the angle between the side the forearm actually bends to (square to the upper arm) and that front. 0 is a true hinge;
 * 180 is the elbow bent backward. A bend under `HINGE_MIN_FLEX_DEG` has no plane to speak of and is not read.
 *
 * The front is READ from the file, never re-derived here: the hold's IK rolls the upper arm so the front lies in the
 * bend plane (`motion/hold.ts`, `hingeFront`), and a gate that recomputed it from the solver's own formula would agree
 * with the solver whatever the mesh did.
 */
import type { Document, Node } from '@gltf-transform/core';
import { qconj, qmul, qrot, type V3 } from './motion/math';
import { samplersOf, worldRot } from './elbow-gate';

export const HINGE_TOLERANCE_DEG = 15;
export const HINGE_MIN_FLEX_DEG = 10;
const SAMPLES = 120;
const SKIP = new Set(['down', 'wreck']);

export interface HingeReading {
  readonly upper: string;
  readonly clip: string;
  /** The largest off-plane angle among the samples with a bend of at least `HINGE_MIN_FLEX_DEG`, deg (NaN: none). */
  readonly offDeg: number;
  /** How many samples were read (bent enough to have a plane). */
  readonly read: number;
  readonly maxFlexDeg: number;
}

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const norm = (a: V3): V3 => scale(a, 1 / Math.hypot(a[0], a[1], a[2]));
const angle = (a: V3, b: V3): number => (Math.acos(Math.max(-1, Math.min(1, dot(norm(a), norm(b))))) * 180) / Math.PI;

export function rlElbowHinge(doc: Document): Readonly<Record<string, V3>> | undefined {
  const ex = (doc.getRoot().listScenes()[0]?.getExtras() ?? {}) as { rl_elbow_hinge?: Record<string, V3> };
  return ex.rl_elbow_hinge;
}

/** Every hinged arm's reading in every clip but `down` and `wreck`, plus the bind (`clip` 'bind'). */
export function readHinges(doc: Document): HingeReading[] {
  const table = rlElbowHinge(doc);
  if (!table) return [];
  const root = doc.getRoot();
  const nodes = root.listNodes();
  const byName = (n: string): Node | undefined => nodes.find((x) => x.getName() === n);
  const out: HingeReading[] = [];
  for (const [upperName, front] of Object.entries(table)) {
    const up = byName(upperName);
    const fore = byName(upperName.replace('_upperarm_', '_forearm_'));
    if (!up || !fore) throw new Error(`hinge gate: ${upperName} or its forearm is not in the file`);
    const restUp = worldRot(up, new Map(), 0);
    const clips: Array<[string, ReturnType<typeof samplersOf>, number, number]> = [['bind', new Map(), 0, 0]];
    for (const anim of root.listAnimations()) {
      if (SKIP.has(anim.getName())) continue;
      const times = anim.listSamplers().flatMap((s) => Array.from(s.getInput()?.getArray() ?? []));
      clips.push([anim.getName(), samplersOf(anim), Math.min(...times), Math.max(...times)]);
    }
    for (const [clip, samplers, t0, t1] of clips) {
      let off = Number.NaN;
      let read = 0;
      let maxFlex = 0;
      const n = clip === 'bind' ? 0 : SAMPLES;
      for (let k = 0; k <= n; k++) {
        const t = n === 0 ? t0 : t0 + ((t1 - t0) * k) / n;
        const wu = worldRot(up, samplers, t);
        const u = norm(qrot(wu, [0, 1, 0]));
        const f = norm(qrot(worldRot(fore, samplers, t), [0, 1, 0]));
        const flex = angle(u, f);
        maxFlex = Math.max(maxFlex, flex);
        if (flex < HINGE_MIN_FLEX_DEG) continue;
        const fNow = qrot(qmul(wu, qconj(restUp)), front);
        const bendSide = sub(f, scale(u, dot(f, u)));
        const frontSide = sub(fNow, scale(u, dot(fNow, u)));
        const a = angle(bendSide, frontSide);
        off = Number.isNaN(off) ? a : Math.max(off, a);
        read++;
      }
      out.push({ upper: upperName, clip, offDeg: off, read, maxFlexDeg: maxFlex });
    }
  }
  return out;
}

export interface ElbowAngle {
  readonly upper: string;
  readonly clip: string;
  /** The elbow's INNER angle between the upper arm and the forearm bones, deg: 180 is a straight arm. */
  readonly minDeg: number;
  readonly maxDeg: number;
}

/** GH-1847 shoulder re-cut: each named arm's inner elbow angle over `clip`, `SAMPLES` + 1 instants (the bones' own +Y
 *  axes, shoulder to elbow and elbow to wrist, as `readHinges` reads the flex). */
export function readElbowAngle(doc: Document, upperName: string, clip: string): ElbowAngle {
  const root = doc.getRoot();
  const nodes = root.listNodes();
  const up = nodes.find((x) => x.getName() === upperName);
  const fore = nodes.find((x) => x.getName() === upperName.replace('_upperarm_', '_forearm_'));
  const anim = root.listAnimations().find((a) => a.getName() === clip);
  if (!up || !fore || !anim) throw new Error(`elbow angle: ${upperName}, its forearm or clip ${clip} is not in the file`);
  const samplers = samplersOf(anim);
  const times = anim.listSamplers().flatMap((s) => Array.from(s.getInput()?.getArray() ?? []));
  const t0 = Math.min(...times), t1 = Math.max(...times);
  let lo = Infinity, hi = -Infinity;
  for (let k = 0; k <= SAMPLES; k++) {
    const t = t0 + ((t1 - t0) * k) / SAMPLES;
    const u = qrot(worldRot(up, samplers, t), [0, 1, 0]);
    const f = qrot(worldRot(fore, samplers, t), [0, 1, 0]);
    const inner = 180 - angle(u, f);
    lo = Math.min(lo, inner);
    hi = Math.max(hi, inner);
  }
  return { upper: upperName, clip, minDeg: lo, maxDeg: hi };
}
