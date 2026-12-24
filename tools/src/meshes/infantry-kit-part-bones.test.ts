/**
 * GH-3160 (GH-826): which BONES may an infantry kit part be bound to?
 *
 * The Mortar, Recon and Sniper plans (2026-12-22) each say the same thing is "not established": whether the
 * kit graft accepts a part on `prop`, on a gear bone (the Mortar's `mtr_crew0_tube`) or on a prone twin's
 * `death_root`. This file answers it by running the graft's own checks (`applyInfantryKitGraft`) on a part
 * bound to each, and by reading the three shipped skins for the bones the plans name.
 *
 * The answer, from `infantry-kit-pass.ts` `checkPart`: a part's bone is `<figure>_<bone>`, built from two
 * non-empty names in its `rl_kit`, and it must be a joint of the team's skin by exactly that name.
 *   - a gear bone (`mtr_crew0_tube`) and a death twin's root (`snp_a_death_root`): ACCEPTED, because both are
 *     `<figure>_<bone>` joints. No contract change.
 *   - `prop`: REFUSED. It is a joint with NO figure prefix (the Recon and Mortar rigs carry exactly `prop`),
 *     and `rl_kit.figure` may not be empty, so no (figure, bone) pair spells it. Binding a kit part to it
 *     needs a contract extension (a figure-less bone), which is named to the lead and not made here.
 *
 * What this does NOT show: that the renderer draws the part where the plan wants it (`units/infantry-kit.ts`
 * keys on `figure`, which here is a rig prefix, not an instance slot), or that the part clears a swinging
 * arm. Those are the build's Metal check, not the graft's.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { applyInfantryKitGraft, baseHash } from './infantry-kit-pass';
import { infantryKitNodeName } from './kit-contract';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const bufferOf = (d: Document) => d.getRoot().listBuffers()[0] ?? d.createBuffer();

/** A team skin with one ordinary figure bone, the Mortar's gear bone, a prone twin's root, and the bare `prop`. */
const BONES = ['f0_root', 'f0_spine', 'mtr_crew0_root', 'mtr_crew0_tube', 'snp_a_root', 'snp_a_death_root', 'prop'];

function addSkin(doc: Document, names: readonly string[]) {
  const joints = names.map((n) => doc.createNode(n));
  const ibm = new Float32Array(names.length * 16);
  names.forEach((n, i) => ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -BONES.indexOf(n), 0, 0, 1], i * 16));
  const acc = doc.createAccessor('ibm', bufferOf(doc)).setType('MAT4').setArray(ibm);
  const skin = doc.createSkin('rig').setInverseBindMatrices(acc);
  const scene = doc.getRoot().listScenes()[0];
  for (const j of joints) {
    skin.addJoint(j);
    scene.addChild(j);
  }
  return skin;
}

function meshOf(doc: Document, name: string, tris: number, joint: number) {
  const n = tris * 3;
  const pos = new Float32Array(n * 3);
  const nrm = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const jnt = new Uint8Array(n * 4);
  const wgt = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) {
    pos.set([v * 0.01, 1 + (v % 3) * 0.01, 0], v * 3);
    nrm.set([0, 1, 0], v * 3);
    uv.set([0.25, 0.75], v * 2);
    jnt[v * 4] = joint;
    wgt[v * 4] = 1;
  }
  const a = (s: string, type: 'VEC2' | 'VEC3' | 'VEC4', arr: Float32Array<ArrayBuffer> | Uint8Array<ArrayBuffer>) => doc.createAccessor(`${name}_${s}`, bufferOf(doc)).setType(type).setArray(arr);
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', a('p', 'VEC3', pos))
    .setAttribute('NORMAL', a('n', 'VEC3', nrm))
    .setAttribute('TEXCOORD_0', a('t', 'VEC2', uv))
    .setAttribute('JOINTS_0', a('j', 'VEC4', jnt))
    .setAttribute('WEIGHTS_0', a('w', 'VEC4', wgt))
    .setIndices(doc.createAccessor(`${name}_i`, bufferOf(doc)).setType('SCALAR').setArray(new Uint16Array([...Array(n).keys()])));
  return doc.createMesh(name).addPrimitive(prim);
}

async function makeTeam(): Promise<Document> {
  const doc = await io.readJSON({ json: { asset: { version: '2.0' }, scenes: [{ nodes: [] }], scene: 0 }, resources: {} });
  const skin = addSkin(doc, BONES);
  const mat = doc.createMaterial('BakedMaterial');
  for (const role of ['uniform', 'weapon']) {
    const mesh = meshOf(doc, role, 4, 1);
    mesh.listPrimitives()[0].setMaterial(mat);
    doc.getRoot().listScenes()[0].addChild(doc.createNode(role).setMesh(mesh).setSkin(skin).setExtras({ rl_role: role }));
  }
  return doc;
}

interface Part {
  figure: string;
  bone: string;
  /** The joint the vertices are really bound to; defaults to what the tag claims. */
  boundTo?: string;
}

/** A kit source whose one part is tagged (figure, bone) and bound to `boundTo`, on a skin in REVERSE order. */
async function makeSource(target: Document, p: Part): Promise<Document> {
  const doc = await io.readJSON({ json: { asset: { version: '2.0' }, scenes: [{ nodes: [] }], scene: 0 }, resources: {} });
  const names = [...BONES].reverse();
  const skin = addSkin(doc, names);
  doc.getRoot().listScenes()[0].setExtras({ rl_kit_base: baseHash(target) });
  const name = infantryKitNodeName('armour', 1, 'sleeve', p.figure);
  const mesh = meshOf(doc, name, 6, names.indexOf(p.boundTo ?? `${p.figure}_${p.bone}`));
  mesh.listPrimitives()[0].setMaterial(doc.createMaterial('stub'));
  const tag = { track: 'armour', tier: 1, host: 'uniform', part: 'sleeve', figure: p.figure, bone: p.bone };
  doc.getRoot().listScenes()[0].addChild(doc.createNode(name).setMesh(mesh).setSkin(skin).setExtras({ rl_kit: tag }));
  return doc;
}

describe('a kit part on a gear bone, a prone twin\'s root, and `prop` (the graft\'s own checks)', () => {
  it('ACCEPTS a part on a gear bone: figure mtr_crew0, bone tube is the joint mtr_crew0_tube', async () => {
    const t = await makeTeam();
    const report = applyInfantryKitGraft(t, await makeSource(t, { figure: 'mtr_crew0', bone: 'tube' }), 'sq');
    expect(report.grafted).toEqual(['kit_armour_1_sleeve_mtr_crew0']);
    // the packed vertices point at the TARGET's joint of that name, not the source's reversed index
    const kit = t.getRoot().listNodes().find((n) => n.getName() === 'kit_uniform')!;
    const joints = kit.getMesh()!.listPrimitives()[0].getAttribute('JOINTS_0')!;
    const names = kit.getSkin()!.listJoints().map((j) => j.getName());
    const el = [0, 0, 0, 0];
    for (let v = 0; v < joints.getCount(); v++) {
      joints.getElement(v, el);
      expect(names[el[0]]).toBe('mtr_crew0_tube');
    }
  });

  it('ACCEPTS a part on a prone twin\'s root: figure snp_a, bone death_root is the joint snp_a_death_root', async () => {
    const t = await makeTeam();
    const report = applyInfantryKitGraft(t, await makeSource(t, { figure: 'snp_a', bone: 'death_root' }), 'sq');
    expect(report.grafted).toEqual(['kit_armour_1_sleeve_snp_a']);
    const kit = t.getRoot().listNodes().find((n) => n.getName() === 'kit_uniform')!;
    const joints = kit.getMesh()!.listPrimitives()[0].getAttribute('JOINTS_0')!;
    const names = kit.getSkin()!.listJoints().map((j) => j.getName());
    const el = [0, 0, 0, 0];
    joints.getElement(0, el);
    expect(names[el[0]]).toBe('snp_a_death_root');
  });

  it('REFUSES `prop`: no (figure, bone) pair spells a joint with no figure prefix, and a target left as it was', async () => {
    const t = await makeTeam();
    const before = Buffer.from(await io.writeBinary(t)).toString('base64');
    // the part really is bound to the joint `prop`; its tag can only name `f0_prop`, which the skin has not got
    const src = await makeSource(t, { figure: 'f0', bone: 'prop', boundTo: 'prop' });
    expect(() => applyInfantryKitGraft(t, src, 'sq')).toThrow(/the team's skin has no bone "f0_prop"/);
    expect(Buffer.from(await io.writeBinary(t)).toString('base64')).toBe(before);
  });

  it('REFUSES an empty figure, the only way to drop the prefix', async () => {
    const t = await makeTeam();
    const src = await makeSource(t, { figure: 'f0', bone: 'prop', boundTo: 'prop' });
    const node = src.getRoot().listNodes().find((n) => n.getName().startsWith('kit_'))!;
    node.setExtras({ rl_kit: { ...(node.getExtras().rl_kit as object), figure: '' } });
    expect(() => applyInfantryKitGraft(t, src, 'sq')).toThrow(/rl_kit.figure "" is not a name/);
  });

  it('REFUSES a part tagged for a gear bone that is bound to another (the check is on the vertices too)', async () => {
    const t = await makeTeam();
    const src = await makeSource(t, { figure: 'mtr_crew0', bone: 'tube', boundTo: 'mtr_crew0_root' });
    expect(() => applyInfantryKitGraft(t, src, 'sq')).toThrow(/bound to "mtr_crew0_root", but its rl_kit names "mtr_crew0_tube"/);
  });
});

/** The bones the three plans name, in the three SHIPPED skins (art/meshes, read-only). */
describe('the shipped skins carry the bones the plans name', () => {
  const joints = async (team: string): Promise<string[]> => {
    const file = path.join(REPO, 'art', 'meshes', `${team}.glb`);
    expect(existsSync(file)).toBe(true);
    const doc = await io.readBinary(new Uint8Array(readFileSync(file)));
    return doc.getRoot().listSkins()[0].listJoints().map((j) => j.getName());
  };

  it('mortar_team: the gear bone `mtr_crew0_tube` (a figure prefix plus a bone) and the bare `prop`', async () => {
    const j = await joints('mortar_team');
    expect(j).toContain('mtr_crew0_tube');
    expect(j).toContain('mtr_crew0_death_root');
    expect(j).toContain('prop');
  });

  it('sniper_team: both prone roots are `<figure>_death_root`', async () => {
    const j = await joints('sniper_team');
    expect(j).toContain('snp_a_death_root');
    expect(j).toContain('snp_b_death_root');
    expect(j).not.toContain('prop');
  });

  it('recon_zikit: `prop` is a bare joint; the death roots are `<figure>_death_root`', async () => {
    const j = await joints('recon_zikit');
    expect(j).toContain('prop');
    for (const f of ['zk_radio', 'zk_rifle', 'zk_spot']) expect(j).toContain(`${f}_death_root`);
  });

  it('`prop` is the one joint no figure prefix can spell: every other plan bone ends in `_<bone>` after a figure id', async () => {
    for (const team of ['mortar_team', 'recon_zikit']) {
      const j = await joints(team);
      expect(j.filter((n) => n === 'prop')).toHaveLength(1);
      expect(j.filter((n) => !n.includes('_'))).toEqual(['prop']);
    }
  });
});
