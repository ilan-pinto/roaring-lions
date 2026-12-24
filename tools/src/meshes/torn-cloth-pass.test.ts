import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loosePieces, openings, pulledCloth } from '../mesh_openings';
import { REST_IO, restProof } from './death-rest-pass';
import { TORN_TEAMS, tornBytes, tornTeam } from './torn-cloth-pass';

const MESHES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../art/meshes');
const bytesOf = (id: string): Uint8Array => new Uint8Array(readFileSync(path.join(MESHES, `${id}.glb`)));
const marker = async (id: string): Promise<unknown> => (await REST_IO().readBinary(bytesOf(id))).getRoot().listScenes()[0].getExtras().rl_torn;

describe('the torn cloth pass (GH-3112)', () => {
  it.each(Object.keys(TORN_TEAMS))('%s: takes the pulled cloth, and touches no clip, bone or picture', async (id) => {
    // Once the shipped file has been through, `mesh_openings.test.ts` holds what it must look like.
    if ((await marker(id)) !== undefined) {
      expect(await marker(id), 'the shipped file went through the pass as it stands').toMatchObject(TORN_TEAMS[id].expect);
      return;
    }
    const { bytes, counts } = await tornBytes(id, bytesOf(id));
    expect(counts).toEqual(TORN_TEAMS[id].expect);
    const [before, after] = [await REST_IO().readBinary(bytesOf(id)), await REST_IO().readBinary(bytes)];
    const [was, is] = [pulledCloth(before, 0.08, 30).faces, pulledCloth(after, 0.08, 30).faces];
    expect([was, is], 'pulled faces, before and after').toEqual(TORN_TEAMS[id].threads ? [counts.pulled, 0] : [was, was]);
    if (!TORN_TEAMS[id].threads) {
      const clips = ['idle', 'move', 'fire', 'kneel', 'fall'];
      const [a, b] = [openings(before, clips), openings(after, clips)];
      expect(Math.max(...b.map((o, i) => o.px - a[i].px)), 'the most any opening grows, pixels').toBeLessThanOrEqual(5);
    }
    expect(loosePieces(after, ['idle', 'move', 'fire', 'kneel', 'fall'], 0.015)).toEqual([]);
    const changed = restProof(before, after, new Set()).filter((x) => !/^mesh (?!kit_)\w+ 0 (indices|POSITION|NORMAL|TANGENT|TEXCOORD_\d|JOINTS_0|WEIGHTS_0|COLOR_0): changed$/.test(x));
    expect(changed, 'besides the meshes and the marker').toEqual(['scene extras: changed']);
    // Twice is refused.
    expect(() => tornTeam(after, id)).toThrow(/already through this pass/);
  }, 240_000);

  it('refuses a team whose falls are not final, one it does not know, and another count', async () => {
    const id = 'mortar_team';
    const doc = await REST_IO().readBinary(bytesOf(id));
    const scene = doc.getRoot().listScenes()[0];
    const { rl_rest } = scene.getExtras() as Record<string, unknown>;
    expect(rl_rest).toBeDefined();
    scene.setExtras({});
    expect(() => tornTeam(doc, id)).toThrow(/has not been through rest:meshes/);
    scene.setExtras({ rl_rest });
    expect(() => tornTeam(doc, 'rpg_team')).toThrow(/is not one of/);
    // Without his fall fewer faces are pulled: another set of clips is another count.
    doc.getRoot().listAnimations().find((a) => a.getName() === 'fall')!.dispose();
    expect(() => tornTeam(doc, id)).toThrow(/, not \{/);
  }, 240_000);
});
