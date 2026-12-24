/** The faces of sleeve taken off the Rifle Squad's dropped rifles (GH-2961), and the ones on his hands that must stay. */
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Document } from '@gltf-transform/core';
import { REST_IO } from '../death-rest-pass';
import { cutFaults, cutSeamScraps } from './seam-scraps';

const MEN = ['f0', 'f1', 'f2'];
const SQUAD = fileURLToPath(new URL('../../../../art/meshes/inf_squad.glb', import.meta.url));

/** Read off the file before the cut (586b5549c) and after: 1233 / 1308 / 1285 faces, 15 / 80 / 73 of them sleeve. Then GH-3112 gave each
 *  back his magazine and a side of the sight: 119 / 119 / 122. */
const FACES_LEFT = { f0: 1337, f1: 1347, f2: 1334 };
/** Faces with a corner exactly on a vertex his hand bones carry: they close the handguard under his fingers while he fires.
 *  323 / 326 / 333 before. The one that went, on each man, runs from his cuff to a point of the RIFLE where a finger's face
 *  also ends; none of its corners is on the hand's own surface. Every other face at a hand is still here. */
const FACES_AT_HANDS = { f0: 322, f1: 325, f2: 332 };

/** The rifles' faces by man, and how many touch a hand. Its own reading of the file, not the pass's. */
function rifles(doc: Document): { faces: Record<string, number>; onHands: Record<string, number>; orphans: number } {
  const nodes = doc.getRoot().listNodes();
  const mesh = (name: string) => nodes.find((n) => n.getName() === name)!;
  const bones = mesh('weapon').getSkin()!.listJoints().map((j) => j.getName());
  const corner = (name: string) => {
    const p = mesh(name).getMesh()!.listPrimitives()[0];
    const [pos, jo, we] = ['POSITION', 'JOINTS_0', 'WEIGHTS_0'].map((s) => p.getAttribute(s)!);
    const bone = (v: number): string => {
      const w = we.getElement(v, [0, 0, 0, 0]);
      return bones[jo.getElement(v, [0, 0, 0, 0])[w.indexOf(Math.max(...w))]];
    };
    return { index: p.getIndices()!.getArray()!, count: pos.getCount(), bone, at: (v: number) => pos.getElement(v, [0, 0, 0, 0]).map((x) => x.toFixed(4)).join(' ') };
  };
  const body = corner('uniform');
  const hands = new Set<string>();
  for (let v = 0; v < body.count; v++) if (/_hand_/.test(body.bone(v))) hands.add(`${body.bone(v).slice(0, 2)} ${body.at(v)}`);
  const gun = corner('weapon');
  const out = { faces: { f0: 0, f1: 0, f2: 0 } as Record<string, number>, onHands: { f0: 0, f1: 0, f2: 0 } as Record<string, number>, orphans: 0 };
  for (let t = 0; t < gun.index.length; t += 3) {
    const man = gun.bone(gun.index[t]).slice(0, 2);
    out.faces[man]++;
    if ([0, 1, 2].some((k) => hands.has(`${man} ${gun.at(gun.index[t + k])}`))) out.onHands[man]++;
  }
  out.orphans = gun.count - new Set(gun.index).size;
  return out;
}

describe('the Rifle Squad\'s rifles, as they are in art/meshes', () => {
  let doc: Document;
  beforeAll(async () => {
    doc = await REST_IO().read(SQUAD);
  });
  it('have lost 168 faces of sleeve and none that lies on a hand, and have their magazines', () => {
    expect(rifles(doc)).toEqual({ faces: FACES_LEFT, onHands: FACES_AT_HANDS, orphans: 0 });
  });
  it('the pass\'s proof of the cut sees a face too few, a texel moved, two faces swapped and two corners renumbered', async () => {
    const other = async (spoil: (p: ReturnType<typeof rifle>) => void): Promise<string[]> => {
      const copy = await REST_IO().read(SQUAD);
      spoil(rifle(copy));
      return cutFaults(doc, copy, 0);
    };
    const rifle = (d: Document) => d.getRoot().listNodes().find((n) => n.getName() === 'weapon')!.getMesh()!.listPrimitives()[0];
    expect(await other(() => undefined)).toEqual([]);
    expect(await other((p) => { const i = p.getIndices()!; i.setArray(i.getArray()!.slice(0, -3)); })).toEqual(['1 faces are gone, not 0']);
    expect(await other((p) => { const uv = p.getAttribute('TEXCOORD_0')!.getArray()!; uv[p.getIndices()!.getArray()![300] * 2] += 1; })).toEqual([expect.stringMatching(/^face \d+ is not the original's/)]);
    expect(await other((p) => { const a = p.getIndices()!.getArray()!; const one = a.slice(0, 3); a.set(a.slice(3, 6), 0); a.set(one, 3); })).toEqual([expect.stringMatching(/^face \d+ is not the original's/)]);
    // Every face is still what it was; only the numbers of two of its corners are changed over.
    expect(await other((p) => {
      const index = p.getIndices()!.getArray()!;
      const [x, y] = [index[0], index[300]];
      index.forEach((v, i) => { if (v === x || v === y) index[i] = v === x ? y : x; });
      for (const s of p.listSemantics()) {
        const a = p.getAttribute(s)!;
        const [ex, ey] = [a.getElement(x, []), a.getElement(y, [])];
        a.setElement(x, ey).setElement(y, ex);
      }
    })).toEqual([expect.stringMatching(/^corner \d+ is not in the original's order$/)]);
  });
  it('refuse a second cut: the count is no longer 168', () => {
    expect(() => cutSeamScraps(doc, MEN, 168)).toThrow(/faces of cloth on the rifles, not 168$/);
  });
});
