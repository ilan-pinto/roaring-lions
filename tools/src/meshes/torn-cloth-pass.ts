/**
 * `pnpm torn:meshes` -- what a posed sculpt tears is taken off (GH-3112). Pipeline order, load-bearing:
 *
 *   ... kit:meshes --teams -> rest:meshes -> THIS -> encode:meshes
 *
 * WHAT IT TOUCHES: three meshes' index lists, and nothing else. By team in `TORN_TEAMS`: the faces between arm and chest that some clip pulls
 * over 80 mm (`motion/torn-cloth.ts`), the bits of rifle and sleeve that hang on the trunk, and the scraps on the rifle that GH-1572 hid in the
 * death clips. No bone, no clip, no corner's bytes: `tornFile` compares them all before it writes. It runs last because it reads every clip:
 * another fall would pull other faces.
 *
 * WHAT IT REFUSES: a file already through it (`extras.rl_torn` on the scene), one that has not been through `rest:meshes`, and any count but the
 * table's: the faces are a fact of one sculpt in one set of clips.
 *
 * THE PULLED FACES LEAVE HOLES, the loose bits do not. Where the arm lay on the chest nothing was ever sculpted, and the pulled faces are all that covers
 * that. So a team gives them up (`threads`) only together with a closed trunk (GH-3105): do not ship the Mortar Team's output before that. The Rifle Squad
 * keeps his: firing, they read as his side and sleeve, and without them the sand shows through him. His loose bits alone open nothing (4 pixels at most).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Document, Primitive } from '@gltf-transform/core';
import { isMain } from '../../is-main.mjs';
import { REST_IO, REST_TEAMS, restProof } from './death-rest-pass';
import { dropFaces, dropFaults } from './motion/seam-scraps';
import { pulledFaces, scrapFaces, shredFaces, type Face, type Torn } from './motion/torn-cloth';

export const TORN_VERSION = 1;

/** An edge over 80 mm, three times as long as it was made. */
export const TORN: Torn = { overM: 0.08, times: 3 };
/** Often enough that 60 times a second finds not one face more. */
export const LOOKS_PER_S = 24;

export interface TornTeam {
  /** Whether the pulled faces go too. They leave the trunk open. */
  readonly threads: boolean;
  /** Bits of at most this many faces are no part of him ... */
  readonly bitsOf: number;
  /** ... but the pouch on his back, which has this many. */
  readonly keep: readonly number[];
  /** Faces that go, all men together: pulled, bits, scraps on the rifle. */
  readonly expect: { readonly pulled: number; readonly bits: number; readonly shreds: number };
}

export const TORN_TEAMS: Readonly<Record<string, TornTeam>> = {
  inf_squad: { threads: false, bitsOf: 130, keep: [96], expect: { pulled: 0, bits: 420, shreds: 0 } },
  mortar_team: { threads: true, bitsOf: 130, keep: [96], expect: { pulled: 495, bits: 455, shreds: 165 } },
};

/** The faces to take, by primitive (its place among the file's body meshes and the rifles'). */
export function tornFaces(doc: Document, id: string): { readonly counts: TornTeam['expect']; readonly cut: Map<Primitive, Set<number>> } {
  const team = TORN_TEAMS[id];
  if (!team) throw new Error(`torn cloth: ${id} is not one of ${Object.keys(TORN_TEAMS).join(', ')}`);
  const men = REST_TEAMS[id].figures.map((f) => f.prefix);
  const pulled = team.threads ? [...pulledFaces(doc, men, TORN, LOOKS_PER_S).keys()] : [];
  const bits = [...scrapFaces(doc, men, pulled, team.bitsOf, team.keep).values()].flat(2);
  const shreds = [...shredFaces(doc, men).values()].flat();
  const cut = new Map<Primitive, Set<number>>();
  const add = (prim: Primitive, at: number): void => void (cut.get(prim) ?? cut.set(prim, new Set()).get(prim)!).add(at);
  for (const f of [...pulled, ...bits] as Face[]) add(f.body.prim, f.at);
  if (shreds.length > 0) {
    const gun = doc.getRoot().listNodes().find((n) => n.getName() === 'weapon')!.getMesh()!.listPrimitives()[0];
    for (const at of shreds) add(gun, at);
  }
  return { counts: { pulled: pulled.length, bits: bits.length, shreds: shreds.length }, cut };
}

export function tornTeam(doc: Document, id: string): TornTeam['expect'] {
  const scene = doc.getRoot().listScenes()[0];
  const extras = scene.getExtras() as Record<string, unknown>;
  if (extras.rl_torn !== undefined) throw new Error(`torn cloth: ${id} is already through this pass (extras.rl_torn)`);
  if (extras.rl_rest === undefined) throw new Error(`torn cloth: ${id} has not been through rest:meshes; the falls are not final`);
  const { counts, cut } = tornFaces(doc, id);
  const want = TORN_TEAMS[id].expect;
  if (JSON.stringify(counts) !== JSON.stringify(want)) throw new Error(`torn cloth: ${id} has ${JSON.stringify(counts)}, not ${JSON.stringify(want)}`);
  for (const [prim, faces] of cut) dropFaces(doc, prim, faces);
  scene.setExtras({ ...extras, rl_torn: { version: TORN_VERSION, ...counts } });
  return counts;
}

const prims = (doc: Document): Primitive[] => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives());

/** Runs the pass on `original` (the file's own bytes, or an older revision's); returns what to write. */
export async function tornBytes(id: string, original: Uint8Array): Promise<{ readonly bytes: Uint8Array; readonly counts: TornTeam['expect'] }> {
  const io = REST_IO();
  const doc = await io.readBinary(original);
  const counts = tornTeam(doc, id);
  const bytes = await io.writeBinary(doc);
  const before = await io.readBinary(original);
  const after = await io.readBinary(bytes);
  // Each cut mesh is proved against the original face by face, then the cut is made again there, so that every other byte is still compared.
  const { cut } = tornFaces(before, id);
  const [was, is] = [prims(before), prims(after)];
  const faults = was.flatMap((p, i) => dropFaults(p, is[i], cut.get(p)?.size ?? 0));
  tornTeam(before, id);
  faults.push(...restProof(before, after, new Set()));
  if (faults.length > 0) throw new Error(`torn cloth: ${id} failed its byte proof:\n  ${faults.slice(0, 20).join('\n  ')}`);
  return { bytes, counts };
}

async function main(): Promise<void> {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const arg = (k: string): string | undefined => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const [id, from] = [arg('id'), arg('from')];
  if (id === undefined) throw new Error(`usage: torn:meshes -- --id=<${Object.keys(TORN_TEAMS).join('|')}> [--from=<rev>] [--out=<file>]`);
  const rel = `art/meshes/${id}.glb`;
  const old = from === undefined ? readFileSync(path.join(repo, rel)) : execFileSync('git', ['show', `${from}:${rel}`], { cwd: repo, maxBuffer: 1 << 28 });
  const { bytes, counts } = await tornBytes(id, new Uint8Array(old));
  writeFileSync(arg('out') ?? path.join(repo, rel), bytes);
  console.log(`${id}: ${counts.pulled} pulled faces, ${counts.bits} in loose bits, ${counts.shreds} scraps on the rifle taken off`);
}

if (isMain(import.meta.url, process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
