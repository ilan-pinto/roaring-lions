/**
 * Falls borrowed from another team (GH-2803): a team with no death animation of its own takes the Sarim Rifles', whose
 * men stand on the same skeleton bone for bone, so a motion is copied, not retargeted.
 *
 * `art/parts/<team>/falls.json` holds each borrowed motion as every bone's local rotation and the root's travel from his
 * rest, key by key, so the build does not depend on the donor's file staying as it was. `pnpm motion:meshes` then writes
 * the team's `fall`, giving each man the motion its table names, and makes `wreck` and `down` that fall's last frame on
 * the living bodies (`down` without the kit's bends): the rigid corpse bodies the team came with are scaled away in every clip. How he lies on the ground
 * and what becomes of his rifle is the death-rest pass's job (`pnpm rest:meshes`), which runs after this.
 *
 * To write the data file from a donor that has not been through the death-rest pass:
 *
 *     tsx src/meshes/motion/borrowed-falls.ts --donor=<glb> --man=sar0 --clips=fall,fallAlt --out=<falls.json>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, type Document, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { isMain } from '../../../is-main.mjs';
import { writeClip } from './kneel';
import { qslerp, type Q } from './math';
import { Rig, tracksOf, type Pose } from './rig';

/** One man's motion: seconds, the root's travel from his rest, and every bone's local rotation, one entry a key. */
export interface FallMotion {
  readonly times: readonly number[];
  readonly root: readonly (readonly number[])[];
  readonly bones: Readonly<Record<string, readonly (readonly number[])[]>>;
  /** The bones that slide as well as turn (the rifle's), each key's offset from the bone's rest. */
  readonly moves: Readonly<Record<string, readonly (readonly number[])[]>>;
}
export interface Falls {
  readonly donor: string;
  readonly falls: Readonly<Record<string, FallMotion>>;
}

/** A bone of his kit that goes over to a given local rotation between two times of the fall (s): a whip aerial that would
 *  stand off the dead man's set bends at its socket until its tip is on the ground. */
export interface Droop {
  readonly r: readonly [number, number, number, number];
  readonly fromS: number;
  readonly toS: number;
}

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const CORPSE_KEY_S = 1 / 24;
const round = (v: number): number => Math.round(v * 1e5) / 1e5 + 0;

export function extractFalls(doc: Document, man: string, clips: readonly string[], donor: string): Falls {
  const rig = new Rig(doc);
  const falls: Record<string, FallMotion> = {};
  const bones = rig.nodes.map((n) => n.getName()).filter((n) => n.startsWith(`${man}_`) && !n.startsWith(`${man}_death`) && n !== `${man}_root`);
  const root = rig.node(`${man}_root`);
  for (const clip of clips) {
    const anim = doc.getRoot().listAnimations().find((a) => a.getName() === clip);
    if (!anim) throw new Error(`borrowed falls: the donor has no ${clip}`);
    const tracks = tracksOf(anim);
    const times = [...new Set([...tracks].filter(([k]) => k.startsWith(`${man}_`)).flatMap(([, t]) => Array.from(t.times)))].sort((a, b) => a - b);
    const poses = times.map((t) => rig.sample(tracks, t));
    const travel = poses.map((p) => p.get(root)!.t.map((v, i) => round(v - rig.rest.get(root)!.t[i])));
    const short = (b: string): string => b.slice(man.length + 1);
    const rotations = Object.fromEntries(bones.map((b) => [short(b), poses.map((p) => p.get(rig.node(b))!.r.map(round))]));
    const moves = Object.fromEntries(
      bones.flatMap((b) => {
        const node = rig.node(b);
        const offs = poses.map((p) => p.get(node)!.t.map((v, i) => round(v - rig.rest.get(node)!.t[i])));
        return offs.some((o) => o.some((v) => Math.abs(v) > 1e-4)) ? [[short(b), offs] as const] : [];
      })
    );
    // The times are kept whole: the death-rest pass refuses keys off its 48 Hz grid.
    falls[clip] = { times, root: travel, bones: rotations, moves };
  }
  return { donor, falls };
}

/** Writes `fall`, `wreck` and `down` for `doc`: each man of `men` gets the motion named beside him. */
export function applyBorrowedFalls(doc: Document, id: string, men: Readonly<Record<string, string>>, droops: Readonly<Record<string, Droop>> = {}, data?: Falls): string[] {
  const falls = data ?? (JSON.parse(readFileSync(path.join(REPO, 'art', 'parts', id, 'falls.json'), 'utf8')) as Falls);
  const rig = new Rig(doc);
  const clip = (name: string) => doc.getRoot().listAnimations().find((a) => a.getName() === name);
  const wreck = clip('wreck');
  const pinned = clip('pinned');
  if (!wreck || !pinned) throw new Error(`borrowed falls: ${id} needs its own wreck and pinned before this`);
  if (clip('fall')) throw new Error(`borrowed falls: ${id} already has a fall`);
  const dead = tracksOf(wreck);
  // And what neither corpse clip keys but a man's clips or his kit do: the glasses, a bent aerial.
  const kit = [...tracksOf(pinned).values()].map((t) => t.node);
  const nodes: Node[] = [...new Set([...[...dead.values()].map((t) => t.node), ...kit, ...Object.keys(droops).map((n) => rig.node(n))])];
  // What no donor bone drives: the binoculars stay as they hang when he is pinned, the whip as it was built.
  const hung = rig.sample(tracksOf(pinned), 0);
  const corpse = rig.sample(dead, 0);
  const motions = Object.entries(men).map(([prefix, name]) => {
    const motion = falls.falls[name];
    if (!motion) throw new Error(`borrowed falls: no motion "${name}" for ${prefix}`);
    const missing = Object.keys(motion.bones).filter((b) => !rig.has(`${prefix}_${b}`));
    if (missing.length > 0) throw new Error(`borrowed falls: ${prefix} has no ${missing.join(', ')}`);
    return { prefix, motion };
  });
  const times = [...new Set(motions.flatMap((m) => m.motion.times))].sort((a, b) => a - b);
  const at = (motion: FallMotion, t: number): number => {
    let i = 0;
    while (i < motion.times.length - 1 && motion.times[i + 1] <= t + 1e-6) i++;
    return i;
  };
  let built: Pose = corpse; // the last instant before any bend, for `down`
  const poses: Pose[] = times.map((t) => {
    const pose: Pose = new Map(corpse);
    for (const { prefix, motion } of motions) {
      const i = at(motion, t);
      const own = (name: string) => rig.node(`${prefix}_${name}`);
      for (const n of nodes) {
        const name = n.getName();
        if (!name.startsWith(`${prefix}_`)) continue;
        if (name.startsWith(`${prefix}_death`)) {
          pose.set(n, { ...rig.rest.get(n)!, s: 0 });
          continue;
        }
        const bone = name.slice(prefix.length + 1);
        const rest = rig.rest.get(n)!;
        const turned = motion.bones[bone];
        const slid = motion.moves[bone]?.[i];
        const t = slid ? ([0, 1, 2].map((k) => rest.t[k] + slid[k]) as [number, number, number]) : rest.t;
        if (turned) pose.set(n, { t, r: [...turned[i]] as [number, number, number, number], s: 1 });
        else pose.set(n, { ...(bone === 'root' ? rest : hung.get(n)!), s: 1 });
      }
      const root = own('root');
      const rest = rig.rest.get(root)!;
      pose.set(root, { t: [0, 1, 2].map((k) => rest.t[k] + motion.root[i][k]) as [number, number, number], r: rest.r, s: 1 });
    }
    built = new Map(pose);
    for (const [name, { r, fromS, toS }] of Object.entries(droops)) {
      const node = rig.node(name);
      const x = Math.max(0, Math.min(1, (t - fromS) / (toS - fromS)));
      const was = pose.get(node)!;
      if (x > 0) pose.set(node, { ...was, r: qslerp(was.r, [...r] as Q, x * x * (3 - 2 * x)) });
    }
    return pose;
  });
  wreck.dispose();
  clip('down')?.dispose();
  writeClip(doc, 'fall', nodes, times, poses);
  const last = poses[poses.length - 1];
  writeClip(doc, 'wreck', nodes, [0, CORPSE_KEY_S], [last, last]);
  // `down` never goes through the rest pass, and no team with a `fall` draws it: it keeps the kit unbent, since a bend
  // fitted to the laid corpse puts an aerial under the ground on the unlaid one.
  writeClip(doc, 'down', nodes, [0, CORPSE_KEY_S], [built, built]);
  return [`borrowed falls (${falls.donor}): ${motions.map((m) => `${m.prefix} ${men[m.prefix]} ${m.motion.times[m.motion.times.length - 1].toFixed(2)} s`).join(', ')}; ${times.length} keys; wreck and down are its last frame`];
}

async function main(): Promise<void> {
  const arg = (name: string): string => {
    const v = process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
    if (!v) throw new Error('usage: borrowed-falls.ts --donor=<glb> --man=<prefix> --clips=<a,b> --label=<donor> --out=<json>');
    return v;
  };
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(arg('donor'));
  if ((doc.getRoot().listScenes()[0].getExtras() ?? {}).rl_rest !== undefined) {
    throw new Error('borrowed falls: the donor has been through the death-rest pass; take it from before');
  }
  writeFileSync(arg('out'), `${JSON.stringify(extractFalls(doc, arg('man'), arg('clips').split(','), arg('label')))}\n`);
}

if (isMain(import.meta.url, process.argv[1])) await main();
