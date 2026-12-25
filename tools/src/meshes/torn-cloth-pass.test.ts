import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loosePieces, pulledCloth } from '../mesh_openings';
import { REST_IO, restProof } from './death-rest-pass';
import { settleLooseBits } from './motion/torn-cloth';
import { withoutLiner } from './liner-pass';
import { TORN_TEAMS, tornBytes, tornTeam } from './torn-cloth-pass';

const MESHES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../art/meshes');
const bytesOf = (id: string): Uint8Array => new Uint8Array(readFileSync(path.join(MESHES, `${id}.glb`)));
/** The file as this pass would be given it: what a later pass added to the men (`liner-pass.ts`) is taken off. */
async function given(id: string): Promise<Uint8Array> {
  const io = REST_IO();
  const doc = await io.readBinary(bytesOf(id));
  const extras = doc.getRoot().listScenes()[0].getExtras();
  return extras.rl_liner === undefined ? bytesOf(id) : io.writeBinary(withoutLiner(doc));
}
const marker = async (id: string): Promise<unknown> => (await REST_IO().readBinary(bytesOf(id))).getRoot().listScenes()[0].getExtras().rl_torn;

describe('the torn cloth pass (GH-3112)', () => {
  it.each(Object.keys(TORN_TEAMS))('%s: takes the pulled cloth, and touches no clip, bone or picture', async (id) => {
    // Once the shipped file has been through, `mesh_openings.test.ts` holds what it must look like.
    if ((await marker(id)) !== undefined) {
      expect(await marker(id), 'the shipped file went through the pass as it stands').toMatchObject(TORN_TEAMS[id].expect);
      return;
    }
    const original = await given(id);
    const { bytes, counts } = await tornBytes(id, original);
    expect(counts).toEqual(TORN_TEAMS[id].expect);
    const [before, after] = [await REST_IO().readBinary(original), await REST_IO().readBinary(bytes)];
    const [was, is] = [pulledCloth(before, 0.08, 30).faces, pulledCloth(after, 0.08, 30).faces];
    expect([was, is], 'pulled faces, before and after').toEqual([counts.pulled, 0]);
    expect(loosePieces(after, ['idle', 'move', 'fire', 'kneel', 'fall'], 0.015)).toEqual([]);
    const changed = restProof(before, after, new Set()).filter((x) => !/^mesh (?!kit_)\w+ 0 (indices|POSITION|NORMAL|TANGENT|TEXCOORD_\d|JOINTS_0|WEIGHTS_0|COLOR_0): changed$/.test(x));
    expect(changed, 'besides the meshes and the marker').toEqual(['scene extras: changed']);
    // Twice is refused.
    expect(() => tornTeam(after, id)).toThrow(/already through this pass/);
  }, 240_000);

  it('refuses a team whose falls are not final, one it does not know, and another count', async () => {
    const id = 'mortar_team';
    const withMarker = await REST_IO().readBinary(bytesOf(id));
    expect(() => tornTeam(withMarker, id)).toThrow(/is already lined/);
    const doc = await REST_IO().readBinary(await given(id));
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

  it('the loose bits rest:meshes settles on the Rifle Squad: refuses other counts, and there are none left', async () => {
    const doc = await REST_IO().readBinary(bytesOf('inf_squad'));
    expect(() => settleLooseBits(doc, ['f0', 'f1', 'f2'], { toRifle: 360, off: 60 })).toThrow(/: 0 faces of the rifles and 0 of nothing hang on their trunks, not 360 and 60/);
    expect(loosePieces(doc, ['idle', 'move', 'fire', 'kneel', 'fall'], 0.015)).toEqual([]);
  }, 60_000);
});
