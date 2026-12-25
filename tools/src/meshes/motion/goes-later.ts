/**
 * One man of a team starts down later than the clip has him (GH-3115). The bought falls were keyed 0.08 s apart, and three men doing
 * one thing in step read as a chorus line. Every track of his is read a little behind its time: from `KEEP_S` on he falls behind,
 * and he makes it up at the end, while he settles by millimetres. So the clip keeps its length, its beginning and its end.
 */
import type { Animation, Document } from '@gltf-transform/core';
import { qnorm, qslerp, type Q } from './math';
import { clipRange, type Track, tracksOf } from './rig';
import { writeTrack } from './edit';

/** He falls behind over this long, from the moment he may be touched: at 0.19 s he stumbles at two thirds of his pace meanwhile. */
const FALLS_BEHIND_S = 0.85;
/** And makes it up over this long, by the last two keys of the clip as it was: from there on they are its own. How high he lies is read
 *  in the last interval, so he lies to the byte as he lay. */
const MAKES_UP_S = 0.95;
const OWN_AGAIN_S = 1 / 24;

const smooth = (x: number): number => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };

/** Where in the clip as it was he is at `t`, `by` seconds late. */
export function behind(t: number, by: number, keep: number, end: number): number {
  return t - by * smooth((t - keep) / FALLS_BEHIND_S) * (1 - smooth((t - (end - OWN_AGAIN_S - MAKES_UP_S)) / MAKES_UP_S));
}

const at = (tr: Track, t: number): number[] => {
  const k = tr.path === 'rotation' ? 4 : 3;
  let i = 0;
  while (i < tr.times.length - 2 && tr.times[i + 1] <= t) i++;
  const [a, b] = [i, i + 1].map((j) => Array.from(tr.values.subarray(j * k, j * k + k)));
  const u = Math.min(1, Math.max(0, (t - tr.times[i]) / (tr.times[i + 1] - tr.times[i])));
  return k === 4 ? qnorm(qslerp(a as Q, b as Q, u)) : a.map((x, j) => x + (b[j] - x) * u);
};

/** The tracks of his that move: the ones `goLater` keys anew, by `node.path`. */
export const movingTracks = (anim: Animation, prefix: string): string[] => [...tracksOf(anim)].filter(([, tr]) => tr.node.getName().startsWith(`${prefix}_`) && tr.times.length > 2).map(([name]) => name);

/** Keys his tracks anew at `fps`, `by` seconds late. Every key up to `keep` stays as it is, and so do the last two. */
export function goLater(doc: Document, anim: Animation, prefix: string, by: number, keep: number, fps: number): void {
  const tracks = tracksOf(anim);
  const [t0, t1] = clipRange(tracks);
  const n = Math.round((t1 - t0) * fps);
  const moving = movingTracks(anim, prefix);
  if (moving.length === 0) throw new Error(`goes later: ${prefix} does not move in ${anim.getName()}`);
  for (const name of moving) {
    const tr = tracks.get(name)!;
    if (tr.interpolation !== 'LINEAR') throw new Error(`goes later: ${name} is keyed ${tr.interpolation}`);
    const k = tr.path === 'rotation' ? 4 : 3;
    const times: number[] = [];
    const values: number[] = [];
    const last = tr.times.length - 1;
    for (let i = 0; i <= last && tr.times[i] <= keep + 1e-5; i++) {
      times.push(tr.times[i]);
      values.push(...tr.values.subarray(i * k, i * k + k));
    }
    for (let i = 0; i < n; i++) {
      const t = t0 + ((t1 - t0) * i) / n;
      if (t <= times[times.length - 1] + 1e-5) continue;
      if (t >= t1 - OWN_AGAIN_S - 1e-5) break;
      const v = at(tr, behind(t, by, keep, t1));
      const was = values.slice(-k);
      const flip = k === 4 && v.reduce((s, x, j) => s + x * was[j], 0) < 0;
      times.push(t);
      values.push(...(flip ? v.map((x) => -x) : v));
    }
    for (let i = 0; i <= last; i++) {
      if (tr.times[i] < t1 - OWN_AGAIN_S - 1e-5) continue;
      times.push(tr.times[i]);
      values.push(...tr.values.subarray(i * k, i * k + k));
    }
    writeTrack(doc, anim, tr.node, tr.path, times, values);
  }
}
