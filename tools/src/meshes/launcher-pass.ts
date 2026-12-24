/**
 * GH-3124: a painted launch tube is not gunmetal. As part of the `weapon` node it takes the sun-glint lobe and, lined
 * up with the fixed half-vector, draws as a white rod. This pass moves the triangles of a team's launcher bones out of
 * `weapon` into a node of their own, role `launcher` (no glint). Run it after `elbow:meshes`, before `encode:meshes`:
 *
 *     pnpm launcher:meshes -- atgm_cell
 *
 * Where the whole `weapon` mesh is the launcher, only the node's name and role change and every byte of geometry stays
 * where it was. Where rifles share the mesh, it is split by each triangle's leading bone.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, type Document, type Node, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { joinGlb, splitGlb } from './elbow-pass';
import { isMain } from '../../is-main.mjs';

/** Each team's launcher: the bones that carry its tube, sight and stand, and nothing else of the team. */
export const LAUNCHER_BONES: Readonly<Record<string, readonly string[]>> = {
  atgm_cell: ['prop'],
  // its `prop` bone is what lies on the ground behind the team, not the tube
  recoilless_team: ['rcl_fire_weapon'],
  manpad_team: ['mpd_fire_weapon'],
};

/** Per triangle of a skinned primitive: is its first corner's heaviest joint one of `bones`? */
function onLauncher(node: Node, prim: Primitive, bones: readonly string[]): boolean[] {
  const joints = node.getSkin()!.listJoints().map((j) => j.getName());
  const j = prim.getAttribute('JOINTS_0')!;
  const w = prim.getAttribute('WEIGHTS_0')!;
  const index = prim.getIndices()!.getArray()!;
  const out: boolean[] = [];
  for (let i = 0; i < index.length; i += 3) {
    const weights = w.getElement(index[i], [] as number[]);
    const lead = weights.indexOf(Math.max(...weights));
    out.push(bones.includes(joints[j.getElement(index[i], [] as number[])[lead]]));
  }
  return out;
}

/** A primitive holding only the triangles `keep` marks, its vertices packed. */
function subset(doc: Document, prim: Primitive, keep: readonly boolean[]): Primitive {
  const index = prim.getIndices()!.getArray()!;
  const remap = new Map<number, number>();
  const faces: number[] = [];
  keep.forEach((take, t) => {
    if (!take) return;
    for (let c = 0; c < 3; c++) {
      const v = index[t * 3 + c];
      if (!remap.has(v)) remap.set(v, remap.size);
      faces.push(remap.get(v)!);
    }
  });
  const buffer = doc.getRoot().listBuffers()[0];
  const out = doc.createPrimitive().setMaterial(prim.getMaterial()).setMode(prim.getMode());
  for (const name of prim.listSemantics()) {
    const from = prim.getAttribute(name)!;
    const size = from.getElementSize();
    const Array_ = from.getArray()!.constructor as Float32ArrayConstructor;
    const array = new Array_(remap.size * size);
    for (const [v, at] of remap) array.set(from.getArray()!.subarray(v * size, (v + 1) * size), at * size);
    out.setAttribute(name, doc.createAccessor().setType(from.getType()).setNormalized(from.getNormalized()).setArray(array).setBuffer(buffer));
  }
  const Index = remap.size > 65535 ? Uint32Array : Uint16Array;
  return out.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Index(faces)).setBuffer(buffer));
}

export interface LauncherResult {
  how: 'renamed' | 'split';
  launcher: number;
  weapon: number;
}

export async function splitLauncher(file: string, bones: readonly string[]): Promise<LauncherResult> {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const original = new Uint8Array(readFileSync(file));
  const doc = await io.readBinary(original);
  const nodes = doc.getRoot().listNodes();
  if (nodes.some((n) => n.getName() === 'launcher')) throw new Error(`launcher pass: ${file} already has a launcher node`);
  const node = nodes.find((n) => n.getName() === 'weapon' && n.getMesh());
  if (!node) throw new Error(`launcher pass: ${file} has no weapon mesh`);
  const prims = node.getMesh()!.listPrimitives();
  if (prims.length !== 1) throw new Error(`launcher pass: ${file} weapon has ${prims.length} primitives, not 1`);
  const mine = onLauncher(node, prims[0], bones);
  const count = mine.filter(Boolean).length;
  if (count === 0) throw new Error(`launcher pass: ${file} has no weapon triangle on ${bones.join(', ')}`);

  if (count === mine.length) {
    // JSON only, so the geometry's bytes are the ones that shipped (a gltf-transform round trip is not byte-exact).
    const { json, bin } = splitGlb(original);
    const gltf = json as unknown as { nodes: { name?: string; mesh?: number; extras?: Record<string, unknown> }[]; meshes: { name?: string }[] };
    const at = gltf.nodes.find((n) => n.name === 'weapon' && n.mesh !== undefined)!;
    at.name = 'launcher';
    at.extras = { ...at.extras, rl_role: 'launcher' };
    gltf.meshes[at.mesh!].name = 'launcher';
    writeFileSync(file, joinGlb(json, bin));
    return { how: 'renamed', launcher: count, weapon: 0 };
  }

  const mesh = node.getMesh()!;
  const tube = subset(doc, prims[0], mine);
  const rest = subset(doc, prims[0], mine.map((m) => !m));
  const launcher = doc
    .createNode('launcher')
    .setMesh(doc.createMesh('launcher').addPrimitive(tube))
    .setSkin(node.getSkin())
    .setExtras({ ...node.getExtras(), rl_role: 'launcher' });
  const parent = node.getParentNode();
  if (parent) parent.addChild(launcher);
  else doc.getRoot().listScenes()[0].addChild(launcher);
  const old = prims[0];
  mesh.removePrimitive(old).addPrimitive(rest);
  for (const accessor of [...old.listAttributes(), old.getIndices()!]) if (accessor.listParents().length <= 2) accessor.dispose();
  old.dispose();
  await io.write(file, doc);
  return { how: 'split', launcher: count, weapon: mine.length - count };
}

async function main(): Promise<void> {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const ids = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (ids.length === 0) throw new Error(`launcher pass: name a team (${Object.keys(LAUNCHER_BONES).join(', ')})`);
  for (const id of ids) {
    const bones = LAUNCHER_BONES[id];
    if (!bones) throw new Error(`launcher pass: ${id} is not one of ${Object.keys(LAUNCHER_BONES).join(', ')}`);
    const r = await splitLauncher(path.join(repo, 'art', 'meshes', `${id}.glb`), bones);
    console.log(`${id}: ${r.how}, launcher ${r.launcher} triangles, weapon ${r.weapon}`);
  }
}

if (isMain(import.meta.url, process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
