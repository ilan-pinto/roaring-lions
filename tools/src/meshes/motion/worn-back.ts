/**
 * What a man carries on his back comes down onto it when he lies dead (GH-1572). The Combat Engineers' cable reel is stiff on his
 * spine and stands off his back by the depth of the thickest vest he can wear; that is right on a man who stands, but on one
 * who lies face down it hung in the air over him.
 *
 * So it gets a bone of its own, a leaf on the spine with no key in any living clip, and in the death clips it slides down his back
 * and in until it lies on him. One death clip serves every kit, so it stops at the vest: with no vest on him a little air is left
 * under it. Its straps go with it: with their far ends left on his shoulders they stretched, by up to 0.8 m on a ragdoll, where a
 * thing this long is a body of its own on a rope (`ragdoll-rig.ts`, carried things).
 */
import type { Document } from '@gltf-transform/core';
import { add, norm, qaxis, type Q, type V3 } from './math';
import { addBone, rebind, writeTrack } from './edit';
import { clipRange, Rig, tracksOf, type Pose } from './rig';

export interface WornBack {
  readonly prefix: string;
  /** Its mesh, which holds nothing else on this man's spine, and the name of its bone. */
  readonly role: string;
  readonly bone: string;
  /** The middle of it as he stands (m, in the file's rest): the point it turns about. */
  readonly middle: V3;
  /** Where it comes to lie, from where he wears it, in the frame he stands in: ahead (into his back), up, and across (m). */
  readonly by: V3;
  /** And turned by this (degrees) about this line, in the same frame: it leans on him as he lies. */
  readonly turnDeg: number;
  readonly about: V3;
}

/** It lets go of his back when his spine has come down through this share of its drop, and has settled this much later (s). */
const FROM_SHARE = 0.9;
export const SETTLE_S = 0.5;
/** It slides first and sinks after, over the edge of his vest and not through it: it starts to sink at this share of the time. */
const SINKS_FROM = 0.5;

/** Gives it its bone, still where it was in every clip. Returns how many vertices it took. */
export function addWornBack(doc: Document, worn: WornBack, deathClips: readonly string[]): number {
  let rig = new Rig(doc);
  const spine = `${worn.prefix}_spine`;
  const bone = addBone(doc, rig, `${worn.prefix}_${worn.bone}`, rig.node(spine), { t: worn.middle, r: [0, 0, 0, 1], s: 1 });
  rig = new Rig(doc);
  const moved = rebind(rig, worn.role, rig.node(spine), bone);
  if (moved < 20) throw new Error(`worn back: only ${moved} vertices of ${worn.role} are on ${spine}`);
  for (const anim of doc.getRoot().listAnimations()) {
    if (!deathClips.includes(anim.getName())) continue;
    const [a, b] = clipRange(tracksOf(anim));
    const [t, r] = [bone.getTranslation(), bone.getRotation()];
    writeTrack(doc, anim, bone, 'translation', [a, b], [...t, ...t]);
    writeTrack(doc, anim, bone, 'rotation', [a, b], [...r, ...r]);
  }
  return moved;
}

const smooth = (x: number): number => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };

/** Its place at each of `fine`, in the frame of his spine: where he wears it until he is down, then onto his back. */
export function settledBack(rig: Rig, worn: WornBack, fine: readonly number[], poses: readonly Pose[]): { t: V3; r: Q }[] {
  const spine = rig.node(`${worn.prefix}_spine`);
  const bone = rig.node(`${worn.prefix}_${worn.bone}`);
  const still = new Map(rig.rest);
  const high = poses.map((p) => rig.worldOf(spine, p).t[1]);
  const [top, end] = [high[0], high[high.length - 1]];
  const from = fine[high.findIndex((y) => top - y >= FROM_SHARE * (top - end))];
  if (from + SETTLE_S > fine[fine.length - 1]) throw new Error(`worn back: ${worn.prefix} is down at ${from.toFixed(2)} s, too late for his ${worn.bone} to settle`);
  return fine.map((time) => {
    const x = (time - from) / SETTLE_S;
    const slide = smooth(x);
    const sink = smooth((x - SINKS_FROM) / (1 - SINKS_FROM));
    const at = add(worn.middle, [worn.by[0] * sink, worn.by[1] * slide, worn.by[2] * slide]);
    const l = rig.localFor(bone, { t: at, r: qaxis(norm(worn.about), (worn.turnDeg * slide * Math.PI) / 180), s: 1 }, still);
    return { t: l.t, r: l.r };
  });
}
