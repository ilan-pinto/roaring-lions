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
 * or a man given more than `BUDGET_TRIS` faces.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Document, Primitive } from '@gltf-transform/core';
import { isMain } from '../../is-main.mjs';
import { REST_IO, REST_TEAMS, restProof } from './death-rest-pass';
import { BUDGET_TRIS, lineTrunks, type Lined } from './motion/liner';

export const LINER_VERSION = 1;

/** Faces added to each team, all men together. */
export const LINED_TEAMS: Readonly<Record<string, { readonly faces: number }>> = {
  inf_grenadier: { faces: 840 },
  mortar_team: { faces: 826 },
};

export function lineTeam(doc: Document, id: string): Lined[] {
  const team = LINED_TEAMS[id];
  if (!team) throw new Error(`liner: ${id} is not one of ${Object.keys(LINED_TEAMS).join(', ')}`);
  const scene = doc.getRoot().listScenes()[0];
  const extras = scene.getExtras() as Record<string, unknown>;
  if (extras.rl_liner !== undefined) throw new Error(`liner: ${id} is already through this pass (extras.rl_liner)`);
  if (extras.rl_rest === undefined) throw new Error(`liner: ${id} has not been through rest:meshes; the falls are not final`);
  const men = lineTrunks(doc, REST_TEAMS[id].figures.map((f) => f.prefix));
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

/** Runs the pass on `original` (the file's own bytes, or an older revision's); returns what to write. */
export async function linedBytes(id: string, original: Uint8Array): Promise<{ readonly bytes: Uint8Array; readonly men: Lined[] }> {
  const io = REST_IO();
  const doc = await io.readBinary(original);
  const men = lineTeam(doc, id);
  const bytes = await io.writeBinary(doc);
  const faults = linerFaults(await io.readBinary(original), await io.readBinary(bytes));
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
