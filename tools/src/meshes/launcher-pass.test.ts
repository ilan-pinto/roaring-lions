import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { afterAll, describe, expect, it } from 'vitest';
import { splitLauncher } from './launcher-pass';

const DIR = mkdtempSync(path.join(tmpdir(), 'launcher-pass-'));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** A team in miniature: one `weapon` mesh of two triangles, the first on bone `rifle`, the second on bone `tube`. */
async function team(name: string): Promise<string> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const accessor = (type: 'SCALAR' | 'VEC3' | 'VEC4', array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const rifle = doc.createNode('rifle');
  const tube = doc.createNode('tube');
  const skin = doc.createSkin().addJoint(rifle).addJoint(tube);
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 0, 0, 6, 0, 0, 5, 1, 0])))
    .setAttribute('JOINTS_0', accessor('VEC4', Uint16Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])))
    .setAttribute('WEIGHTS_0', accessor('VEC4', Float32Array.from(Array.from({ length: 6 }, () => [1, 0, 0, 0]).flat())))
    .setIndices(accessor('SCALAR', Uint16Array.from([0, 1, 2, 3, 4, 5])));
  const weapon = doc.createNode('weapon').setMesh(doc.createMesh('weapon').addPrimitive(prim)).setSkin(skin).setExtras({ rl_role: 'weapon' });
  doc.createScene().addChild(rifle).addChild(tube).addChild(weapon);
  const file = path.join(DIR, `${name}.glb`);
  await io.write(file, doc);
  return file;
}

/** Each mesh node's role and the x of its first corner, per triangle. */
async function meshes(file: string): Promise<Record<string, { role: unknown; corners: number[] }>> {
  const out: Record<string, { role: unknown; corners: number[] }> = {};
  for (const node of (await io.read(file)).getRoot().listNodes()) {
    const prim = node.getMesh()?.listPrimitives()[0];
    if (!prim) continue;
    const index = prim.getIndices()!.getArray()!;
    const at = prim.getAttribute('POSITION')!;
    out[node.getName()] = {
      role: node.getExtras().rl_role,
      corners: Array.from({ length: index.length / 3 }, (_, t) => at.getElement(index[t * 3], [] as number[])[0]),
    };
  }
  return out;
}

describe('launcher pass', () => {
  it('splits a shared mesh by bone: the tube gets its own launcher node, the rifle stays weapon', async () => {
    const file = await team('shared');
    expect(await splitLauncher(file, ['tube'])).toEqual({ how: 'split', launcher: 1, weapon: 1 });
    expect(await meshes(file)).toEqual({ weapon: { role: 'weapon', corners: [0] }, launcher: { role: 'launcher', corners: [5] } });
    await expect(splitLauncher(file, ['tube'])).rejects.toThrow('already has a launcher node');
  });

  it('renames a mesh that is wholly the launcher', async () => {
    const file = await team('whole');
    expect(await splitLauncher(file, ['tube', 'rifle'])).toEqual({ how: 'renamed', launcher: 2, weapon: 0 });
    expect(await meshes(file)).toEqual({ launcher: { role: 'launcher', corners: [0, 5] } });
  });

  it('refuses bones that carry none of the weapon', async () => {
    await expect(splitLauncher(await team('none'), ['prop'])).rejects.toThrow('no weapon triangle on prop');
  });
});
