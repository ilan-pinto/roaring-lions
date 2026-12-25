import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { REST_IO, REST_TEAMS } from './death-rest-pass';
import { LINED_TEAMS, linerFaults, lineTeam, withoutLiner } from './liner-pass';
import { BUDGET_TRIS } from './motion/liner';

const MESHES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../art/meshes');
const read = (id: string): Promise<Document> => REST_IO().readBinary(new Uint8Array(readFileSync(path.join(MESHES, `${id}.glb`))));
const uniform = (doc: Document) => doc.getRoot().listNodes().find((n) => n.getName() === 'uniform')!.getMesh()!.listPrimitives()[0];

describe('the liner pass (GH-3105)', () => {
  it.each(Object.keys(LINED_TEAMS))('%s: the shipped file is what the pass makes of the man under it, within budget, and nothing of him is changed', async (id) => {
    const shipped = await read(id);
    const man = withoutLiner(await read(id));
    const men = lineTeam(man, id);
    expect(men.map((m) => m.man)).toEqual(LINED_TEAMS[id].men ?? REST_TEAMS[id].figures.map((f) => f.prefix));
    for (const m of men) expect(m.fans + m.barrel + m.sides, m.man).toBeLessThanOrEqual(BUDGET_TRIS);
    const [made, is] = [uniform(man), uniform(shipped)];
    expect(made.getIndices()!.getArray()).toEqual(is.getIndices()!.getArray());
    for (const s of is.listSemantics()) expect(made.getAttribute(s)!.getArray(), s).toEqual(is.getAttribute(s)!.getArray());
    expect(linerFaults(withoutLiner(await read(id)), shipped)).toEqual([]);
  }, 240_000);

  it('sees a corner of his moved, a face of his re-ordered and a list cut short', async () => {
    const id = 'inf_grenadier';
    const before = withoutLiner(await read(id));
    const moved = await read(id);
    uniform(moved).getAttribute('POSITION')!.setElement(7, [0, 0, 0]);
    expect(linerFaults(before, moved)).toEqual(['uniform POSITION: what he had is not as it was']);
    const turned = await read(id);
    const index = uniform(turned).getIndices()!;
    const [a, b] = [index.getScalar(0), index.getScalar(1)];
    index.setScalar(0, b).setScalar(1, a);
    expect(linerFaults(before, turned)).toEqual(['uniform indices: what he had is not as it was']);
    expect(linerFaults(await read(id), before).filter((f) => f.startsWith('uniform indices'))).toEqual(['uniform indices: shorter than it was']);
  }, 60_000);

  it('refuses a file already through it, one whose falls are not final, a team it does not know, and another count', async () => {
    const id = 'inf_grenadier';
    const lined = await read(id);
    expect(() => lineTeam(lined, id)).toThrow(/already through this pass/);
    expect(() => lineTeam(lined, 'rpg_team')).toThrow(/is not one of/);
    const man = withoutLiner(await read(id));
    man.getRoot().listScenes()[0].setExtras({});
    expect(() => lineTeam(man, id)).toThrow(/has not been through rest:meshes/);
    // Without his fall the views are fewer and other faces are chosen.
    const other = withoutLiner(await read(id));
    other.getRoot().listAnimations().find((a) => a.getName() === 'pinned')!.dispose();
    expect(() => lineTeam(other, id)).toThrow(/faces, not \d+/);
  }, 240_000);

  it('a file that names its men is one rest:meshes does not know, and is the only kind let through without its mark', async () => {
    const named = Object.entries(LINED_TEAMS).filter(([, t]) => t.men !== undefined).map(([id]) => id);
    expect(named).toEqual(['wounded_sarim']);
    expect(named.filter((id) => REST_TEAMS[id] !== undefined)).toEqual([]);
    const man = withoutLiner(await read('wounded_sarim'));
    expect((man.getRoot().listScenes()[0].getExtras() as Record<string, unknown>).rl_rest).toBeUndefined();
    expect(lineTeam(man, 'wounded_sarim').map((m) => m.man)).toEqual(['w0']);
  }, 120_000);
});
