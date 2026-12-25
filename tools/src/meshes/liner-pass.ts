/**
 * `pnpm liner:meshes` -- the body inside a man's trunk (GH-3105). Pipeline order, load-bearing:
 *
 *   ... kit:meshes --teams -> rest:meshes -> (torn:meshes) -> THIS -> encode:meshes
 *
 * No shipped file has been through `torn:meshes`: on the Mortar Team it opens his arm when he walks.
 *
 * WHAT IT TOUCHES: the `uniform` mesh of the teams in `LINED_TEAMS`, and only by adding to the END of its lists (`motion/liner.ts`): the corners and faces
 * the man had keep their bytes, so no outside surface, clip, bone or picture changes. `linedBytes` compares them all before it writes. It runs after the
 * falls are final because it reads every clip to choose what to add.
 *
 * WHAT IT REFUSES: a file already through it (`extras.rl_liner` on the scene), one that has not been through `rest:meshes`, and any count but the table's,
 * or a man given more than `BUDGET_TRIS` faces. A wounded man's file has no fall for `rest:meshes` to make final: it names its men in the table, is not
 * asked for that mark, and is proved against its own first plain write (`firstWrite`).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Document, Primitive } from '@gltf-transform/core';
import { isMain } from '../../is-main.mjs';
import { REST_IO, REST_TEAMS, restProof } from './death-rest-pass';
import { BUDGET_TRIS, HELD_IN, lineTrunks, type Lined } from './motion/liner';

export const LINER_VERSION = 1;

export interface LinedTeam {
  /** Faces added, all men together. */
  readonly faces: number;
  /** The clips the lining is held under and chosen from, where the first two teams' list (`HELD_IN`) is not all the file is seen in. */
  readonly heldIn?: readonly string[];
  /** A man who sits or lies on the ground alive: every corner the pass places is held over the lowest of the man himself, in every clip. */
  readonly overGround?: true;
  /** For a file `rest:meshes` never reads (a wounded man: one figure, with no fall to make final): its men, named here. Such a file is not
   *  asked for `extras.rl_rest`. A team `rest:meshes` knows may not name its men. */
  readonly men?: readonly string[];
}

export const LINED_TEAMS: Readonly<Record<string, LinedTeam>> = {
  // GH-3116's sculpt. The spotter's second fall (`fallAlt`, over backward) is drawn too, and the first two teams have no second fall. The gunner
  // sits on the ground at his sight.
  at_team: { faces: 529, heldIn: [...HELD_IN, 'fallAlt'], overGround: true },
  inf_grenadier: { faces: 840 },
  mortar_team: { faces: 826 },
  // GH-2998's wounded man: he crawls, waits and lies, and has none of the first teams' clips but `down`.
  wounded_sarim: { faces: 266, men: ['w0'], heldIn: ['crawl', 'idleWounded', 'down'], overGround: true },
};

export function lineTeam(doc: Document, id: string): Lined[] {
  const team = LINED_TEAMS[id];
  if (!team) throw new Error(`liner: ${id} is not one of ${Object.keys(LINED_TEAMS).join(', ')}`);
  const scene = doc.getRoot().listScenes()[0];
  const extras = scene.getExtras() as Record<string, unknown>;
  if (extras.rl_liner !== undefined) throw new Error(`liner: ${id} is already through this pass (extras.rl_liner)`);
  if (team.men && REST_TEAMS[id]) throw new Error(`liner: ${id} names its men, but rest:meshes knows them`);
  if (!team.men && extras.rl_rest === undefined) throw new Error(`liner: ${id} has not been through rest:meshes; the falls are not final`);
  const men = lineTrunks(doc, team.men ?? REST_TEAMS[id].figures.map((f) => f.prefix), team.heldIn, team.overGround);
  const faces = men.reduce((a, m) => a + m.fans + m.barrel + m.sides, 0);
  const over = men.filter((m) => m.fans + m.barrel + m.sides > BUDGET_TRIS);
  if (over.length > 0) throw new Error(`liner: ${over.map((m) => m.man).join(', ')} got more than ${BUDGET_TRIS} faces`);
  if (faces !== team.faces) throw new Error(`liner: ${id} took ${faces} faces, not ${team.faces}`);
  scene.setExtras({ ...extras, rl_liner: { version: LINER_VERSION, faces } });
  return men;
}

const uniform = (doc: Document): Primitive => doc.getRoot().listNodes().find((n) => n.getName() === 'uniform')!.getMesh()!.listPrimitives()[0];

/** A file with what the pass added taken off again: the faces are last in the uniform's index list and their corners last in its lists. For the checks:
 *  it is the man as he was, to the byte. */
export function withoutLiner(doc: Document): Document {
  const scene = doc.getRoot().listScenes()[0];
  const { rl_liner, ...extras } = scene.getExtras() as { rl_liner?: { faces: number } } & Record<string, unknown>;
  if (!rl_liner) throw new Error('liner: the file has not been through this pass');
  const prim = uniform(doc);
  const indices = prim.getIndices()!;
  const kept = indices.getArray()!.slice(0, indices.getCount() - rl_liner.faces * 3);
  let corners = 0;
  for (const v of kept) corners = Math.max(corners, v + 1);
  indices.setArray(kept);
  for (const s of prim.listSemantics()) {
    const list = prim.getAttribute(s)!;
    list.setArray(list.getArray()!.slice(0, corners * list.getElementSize()));
  }
  scene.setExtras(extras);
  return doc;
}

/** For a check whose limits were set on the open shell: writes `file` with the lining taken off into `dir`, and returns that path. */
export async function unlinedFile(file: string, dir: string): Promise<string> {
  const io = REST_IO();
  const out = path.join(dir, path.basename(file));
  writeFileSync(out, await io.writeBinary(withoutLiner(await io.readBinary(new Uint8Array(readFileSync(file))))));
  return out;
}

/** What `after` changed of `before` besides adding to the end of the uniform's lists and marking the scene. */
export function linerFaults(before: Document, after: Document): string[] {
  const faults = restProof(before, after, new Set()).filter(
    (x) => x !== 'scene extras: changed' && !/^mesh uniform 0 (indices|POSITION|NORMAL|TANGENT|TEXCOORD_\d|JOINTS_0|WEIGHTS_0|COLOR_0): changed$/.test(x),
  );
  const [was, is] = [uniform(before), uniform(after)];
  const lists: [string, ArrayLike<number>, ArrayLike<number> | undefined][] = was
    .listSemantics()
    .map((s) => [s, was.getAttribute(s)!.getArray()!, is.getAttribute(s)?.getArray() ?? undefined]);
  lists.push(['indices', was.getIndices()!.getArray()!, is.getIndices()!.getArray()!]);
  for (const [name, a, b] of lists) {
    if (b === undefined || b.length < a.length) faults.push(`uniform ${name}: shorter than it was`);
    else if (Array.prototype.some.call(a, (x: number, i: number) => x !== b[i])) faults.push(`uniform ${name}: what he had is not as it was`);
  }
  return faults;
}

/** The most a plain write may move a number of a node's place, turn or size. */
export const FIRST_WRITE_EPS = 1e-5;

/**
 * A file that names its men comes straight from the exporter and has been through no Node pass. Its bones carry places, turns and sizes a
 * rounding off nothing (a size of 0.9999998), and the writer leaves such a value out, so the first write of the file moves them by under
 * `FIRST_WRITE_EPS`. The byte proof is made against that first write. This returns it, and throws if the write did anything else.
 */
export async function firstWrite(id: string, original: Uint8Array): Promise<Uint8Array> {
  const io = REST_IO();
  const before = await io.readBinary(original);
  const bytes = await io.writeBinary(await io.readBinary(original));
  const after = await io.readBinary(bytes);
  const faults = restProof(before, after, new Set()).filter((x) => !/^node \d+ \S+: changed$/.test(x));
  const [was, is] = [before.getRoot().listNodes(), after.getRoot().listNodes()];
  for (const [i, n] of was.entries()) {
    const m = is[i];
    const all = (x: typeof n): number[] => [...x.getTranslation(), ...x.getRotation(), ...x.getScale()];
    const moved = Math.max(...all(n).map((x, k) => Math.abs(x - all(m)[k])));
    if (!(moved <= FIRST_WRITE_EPS) || n.getName() !== m.getName() || n.getParentNode()?.getName() !== m.getParentNode()?.getName() || n.getMesh()?.getName() !== m.getMesh()?.getName())
      faults.push(`node ${n.getName()}: a plain write moved it by ${moved}`);
  }
  if (faults.length > 0) throw new Error(`liner: a plain write of ${id} changed it:\n  ${faults.slice(0, 20).join('\n  ')}`);
  return bytes;
}

/** Runs the pass on `original` (the file's own bytes, or an older revision's); returns what to write. */
export async function linedBytes(id: string, original: Uint8Array): Promise<{ readonly bytes: Uint8Array; readonly men: Lined[] }> {
  const io = REST_IO();
  const doc = await io.readBinary(original);
  const men = lineTeam(doc, id);
  const bytes = await io.writeBinary(doc);
  const faults = linerFaults(await io.readBinary(LINED_TEAMS[id].men ? await firstWrite(id, original) : original), await io.readBinary(bytes));
  if (faults.length > 0) throw new Error(`liner: ${id} failed its byte proof:\n  ${faults.slice(0, 20).join('\n  ')}`);
  return { bytes, men };
}

async function main(): Promise<void> {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const arg = (k: string): string | undefined => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const [id, from] = [arg('id'), arg('from')];
  if (id === undefined) throw new Error(`usage: liner:meshes -- --id=<${Object.keys(LINED_TEAMS).join('|')}> [--from=<rev>] [--out=<file>]`);
  const rel = `art/meshes/${id}.glb`;
  const old = from === undefined ? readFileSync(path.join(repo, rel)) : execFileSync('git', ['show', `${from}:${rel}`], { cwd: repo, maxBuffer: 1 << 28 });
  const { bytes, men } = await linedBytes(id, new Uint8Array(old));
  writeFileSync(arg('out') ?? path.join(repo, rel), bytes);
  for (const m of men) console.log(`${id} ${m.man}: ${m.fans + m.barrel + m.sides} faces (${m.fans} over open edges, ${m.barrel} in the barrel, ${m.sides} behind single sheets)`);
}

if (isMain(import.meta.url, process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
