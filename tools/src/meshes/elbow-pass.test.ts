// GH-1846: the free-elbow graft. A synthetic rig, keyed the way rig.py keyed the walk's free forearm (a rotation by
// +theta about the WORLD lateral axis, which bends it behind the upper arm), so every expectation is a literal.
import { Document, NodeIO, type Node } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ELBOW_FIGURES, ELBOW_TEAMS, binProof, graftElbows, graftFile, graftProof, joinGlb, splitGlb } from './elbow-pass';
import { qconj, qmul, qrot, type Q, type V3 } from './motion/math';

/** glTF's lateral axis (forward +X, up +Y): Blender's world Y, the axis rig.py keys about. */
const LATERAL: V3 = [0, 0, -1];
const axisAngle = (axis: V3, rad: number): Q => {
  const s = Math.sin(rad / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(rad / 2)];
};
/** The forearm's rest, and the upper arm's: arbitrary but not the identity, so a frame mix-up shows. */
const UPPER_REST: Q = axisAngle([0.6, 0, 0.8], 0.7);
const FORE_REST: Q = axisAngle([0, 1, 0], 0.4);
const THETAS = [0, 0.1, 0.25, 0.3, 0.25, 0.1, 0, 0, 0];
const TIMES = THETAS.map((_, i) => i / 24);

interface Built {
  doc: Document;
  fore: Node;
  /** The world-frame rest of the forearm (root identity, so upper * fore). */
  frame: Q;
}

/** A rig with one walking figure `w`, one deployed figure `d` (rest-only forearm) and a texture. `keyAxis` and
 *  `sign` let a test build the keys a refusal is for. */
function build(opts: { keyAxis?: V3; sign?: 1 | -1; thetas?: number[]; shareWith?: boolean } = {}): Built {
  const doc = new Document();
  const buf = doc.createBuffer();
  const scene = doc.createScene();
  const root = doc.createNode('root');
  scene.addChild(root);
  const up = doc.createNode('w_upperarm_L').setRotation(UPPER_REST);
  const fore = doc.createNode('w_forearm_L').setRotation(FORE_REST).setTranslation([0, 0.3, 0]);
  root.addChild(up);
  up.addChild(fore);
  const dUp = doc.createNode('d_upperarm_L');
  const dFore = doc.createNode('d_forearm_L').setRotation(FORE_REST);
  root.addChild(dUp);
  dUp.addChild(dFore);
  const frame = qmul(UPPER_REST, FORE_REST);
  // The delta's axis in the forearm's own frame: the world lateral axis taken back through the rest frame.
  const axisLocal = qrot(qconj(frame), opts.keyAxis ?? LATERAL);
  const sign = opts.sign ?? 1;
  const thetas = opts.thetas ?? THETAS;
  const keys = thetas.flatMap((t) => qmul(FORE_REST, axisAngle(axisLocal, sign * t)));
  const times = doc.createAccessor().setType('SCALAR').setArray(new Float32Array(TIMES.slice(0, thetas.length))).setBuffer(buf);
  const out = doc.createAccessor().setType('VEC4').setArray(new Float32Array(keys)).setBuffer(buf);
  const rest = doc.createAccessor().setType('VEC4').setArray(new Float32Array(thetas.flatMap(() => [...FORE_REST]))).setBuffer(buf);
  const upKeys = doc.createAccessor().setType('VEC4').setArray(new Float32Array(thetas.flatMap((_, i) => [...axisAngle([0, 0, 1], -0.5 * Math.sin(i))]))).setBuffer(buf);
  for (const name of ['move', 'moveFire', 'down']) {
    const anim = doc.createAnimation(name);
    const add = (node: Node, acc: typeof out): void => {
      const s = doc.createAnimationSampler().setInput(times).setOutput(acc).setInterpolation('LINEAR');
      anim.addSampler(s);
      anim.addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath('rotation').setSampler(s));
    };
    if (name !== 'down') add(fore, out);
    else if (opts.shareWith) add(fore, out);
    add(dFore, rest);
    add(up, upKeys);
  }
  const tex = doc.createTexture('atlas').setImage(new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])).setMimeType('image/png');
  doc.createMaterial('m').setBaseColorTexture(tex);
  return { doc, fore, frame };
}

const io = (): NodeIO => new NodeIO();
async function roundTrip(doc: Document): Promise<Document> {
  return io().readBinary(await io().writeBinary(doc));
}
const keysOf = (doc: Document, clip: string, node: string): Q[] => {
  const a = doc.getRoot().listAnimations().find((x) => x.getName() === clip);
  const c = a?.listChannels().find((x) => x.getTargetNode()?.getName() === node && x.getTargetPath() === 'rotation');
  const v = Array.from(c?.getSampler()?.getOutput()?.getArray() ?? []);
  return Array.from({ length: v.length / 4 }, (_, k) => v.slice(k * 4, k * 4 + 4) as Q);
};
const close = (a: Q, b: Q): boolean => {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 1 - d < 1e-6;
};

describe('the graft (GH-1846): the free forearm bends forward of the upper arm, not behind it', () => {
  it('every key becomes the rest times the delta by -theta, which is the corrected gait_pose', async () => {
    const { doc, frame } = build();
    const r = graftElbows(doc, ['w']);
    expect(r.figures.map((f) => [f.prefix, f.clip, f.keys])).toEqual([['w', 'move', 5]]); // moveFire shares move's accessor
    expect(r.figures[0].peakRad).toBeCloseTo(0.3, 6);
    const axisLocal = qrot(qconj(frame), LATERAL);
    const after = await roundTrip(doc);
    keysOf(after, 'move', 'w_forearm_L').forEach((q, k) => {
      expect(close(q, qmul(FORE_REST, axisAngle(axisLocal, -THETAS[k]))), `key ${k}`).toBe(true);
    });
    // moveFire reads the same accessor, so it moved with it; the deployed figure and the upper arm did not.
    expect(keysOf(after, 'moveFire', 'w_forearm_L')).toEqual(keysOf(after, 'move', 'w_forearm_L'));
    expect((after.getRoot().getExtras() as { rl_elbow?: unknown }).rl_elbow).toEqual({ version: 1, figures: ['w'], clips: ['move', 'moveFire'] });
  });

  it('the byte proof holds on the real round trip: only the forearm output accessor moved', async () => {
    const { doc } = build();
    const before = await roundTrip(doc);
    const accBefore = doc.getRoot().listAccessors();
    const r = graftElbows(doc, ['w']);
    const after = await roundTrip(doc);
    const allowed = new Set([...r.accessors].map((a) => accBefore.indexOf(a)));
    expect(allowed).toEqual(new Set([1]));
    expect(graftProof(before, after, allowed)).toEqual([]);
  });

  it('ELBOW_FIGURES names the measured figures of exactly ten teams, neither at_team (GH-1847) nor the officers (GH-2841) among them', () => {
    expect(ELBOW_TEAMS).toEqual([
      'charge_squad', 'breach_team', 'recoilless_team', 'manpad_team', 'atgm_cell', 'mortar_crew', 'digger_crew', 'sniper_team',
      'at_nlos_team', 'recon_zikit',
    ]);
    expect(ELBOW_FIGURES.manpad_team).toEqual(['mpd_spotw']); // not mpd_fire, the launcher gunner
    // GH-2841 re-exported the officers with the corrected rig.py: the pass would refuse them.
    expect(ELBOW_TEAMS.filter((t) => t.startsWith('officer_'))).toEqual([]);
    expect(ELBOW_TEAMS).not.toContain('at_team');
  });
});

describe('the byte proof goes red on each thing it checks (a negative case per check)', () => {
  async function pair(): Promise<{ before: Document; after: Document; allowed: Set<number> }> {
    const { doc } = build();
    const before = await roundTrip(doc);
    const accBefore = doc.getRoot().listAccessors();
    const r = graftElbows(doc, ['w']);
    const after = await roundTrip(doc);
    return { before, after, allowed: new Set([...r.accessors].map((a) => accBefore.indexOf(a))) };
  }
  it('an untouched accessor whose bytes changed', async () => {
    const { before, after, allowed } = await pair();
    const acc = after.getRoot().listAccessors()[2];
    const a = Float32Array.from(acc.getArray() as Float32Array);
    a[0] += 1e-3;
    acc.setArray(a);
    expect(graftProof(before, after, allowed)).toEqual(['accessor 2: bytes changed']);
  });
  it('an accessor whose type or count changed, even an allowed one', async () => {
    const { before, after, allowed } = await pair();
    after.getRoot().listAccessors()[1].setArray(new Float32Array(4 * 3));
    expect(graftProof(before, after, allowed)).toContain('accessor 1: type or count changed');
  });
  it('an accessor added', async () => {
    const { before, after, allowed } = await pair();
    after.createAccessor().setType('SCALAR').setArray(new Float32Array([1])).setBuffer(after.getRoot().listBuffers()[0]);
    expect(graftProof(before, after, allowed)).toContain('accessors: 4 before, 5 after');
  });
  it('a channel retargeted', async () => {
    const { before, after, allowed } = await pair();
    after.getRoot().listAnimations()[0].listChannels()[2].setTargetPath('scale');
    expect(graftProof(before, after, allowed)).toContain('animation move channel 2: target changed');
  });
  it('a channel interpolation changed', async () => {
    const { before, after, allowed } = await pair();
    after.getRoot().listAnimations()[1].listChannels()[0].getSampler()?.setInterpolation('STEP');
    expect(graftProof(before, after, allowed)).toContain('animation moveFire channel 0: interpolation changed');
  });
  it('a sampler given another input accessor', async () => {
    const { before, after, allowed } = await pair();
    const accs = after.getRoot().listAccessors();
    after.getRoot().listAnimations()[0].listChannels()[0].getSampler()?.setInput(accs[3]);
    expect(graftProof(before, after, allowed)).toContain('animation move channel 0: input accessor changed');
  });
  it('a channel removed', async () => {
    const { before, after, allowed } = await pair();
    after.getRoot().listAnimations()[2].listChannels()[0].dispose();
    expect(graftProof(before, after, allowed)).toContain('animation down: 2 channels before, 1 after');
  });
  it('an animation renamed', async () => {
    const { before, after, allowed } = await pair();
    after.getRoot().listAnimations()[2].setName('fall');
    expect(graftProof(before, after, allowed)).toContain('animation 2: renamed down -> fall');
  });
  it("a node's rest transform moved", async () => {
    const { before, after, allowed } = await pair();
    after.getRoot().listNodes()[2].setTranslation([0, 0.31, 0]);
    expect(graftProof(before, after, allowed)).toEqual(['node 2 (w_forearm_L): name or rest transform changed']);
  });
  it('a node added', async () => {
    const { before, after, allowed } = await pair();
    after.createNode('extra');
    expect(graftProof(before, after, allowed)).toContain('nodes: 5 before, 6 after');
  });
  it("an image's bytes changed", async () => {
    const { before, after, allowed } = await pair();
    after.getRoot().listTextures()[0].setImage(new Uint8Array([137, 80, 78, 71, 1, 2, 3, 5]));
    expect(graftProof(before, after, allowed)).toEqual(['image 0: bytes changed']);
  });
});

describe('what the graft refuses', () => {
  it('a file already through it', () => {
    const { doc } = build();
    graftElbows(doc, ['w']);
    expect(() => graftElbows(doc, ['w'])).toThrow(/already through it/);
  });
  it('a delta about another axis (not rig.py\'s elbow key)', () => {
    expect(() => graftElbows(build({ keyAxis: [1, 0, 0] }).doc, ['w'])).toThrow(/off the lateral axis/);
  });
  it('a forearm already bending forward', () => {
    expect(() => graftElbows(build({ sign: -1 }).doc, ['w'])).toThrow(/already bends forward/);
  });
  it('a delta too large to be the elbow key', () => {
    expect(() => graftElbows(build({ thetas: [0, 0.9, 0] }).doc, ['w'])).toThrow(/> 0.6/);
  });
  it('a forearm output shared with a clip outside move/moveFire', () => {
    expect(() => graftElbows(build({ shareWith: true }).doc, ['w'])).toThrow(/shared with down\/w_forearm_L/);
  });
  it('a listed figure with nothing to mirror, and one that does not exist', () => {
    expect(() => graftElbows(build().doc, ['d'])).toThrow(/no backward elbow key/);
    expect(() => graftElbows(build().doc, ['nobody'])).toThrow(/no node nobody_forearm_L/);
  });
});

describe('graftFile patches the file in place: nothing outside the target bytes moves, at file level', () => {
  it('end to end on a written GLB, with a node rotation 1e-7 off the identity kept exactly (the officer case)', async () => {
    const { doc } = build();
    const dir = mkdtempSync(path.join(os.tmpdir(), 'elbow-'));
    const file = path.join(dir, 'team.glb');
    // gltf-transform's own writer drops a rotation this close to the identity, so it is written into the GLB's JSON by
    // hand, after the fact, as the officers' files carry it; the patched file must keep it.
    const made = splitGlb(await io().writeBinary(doc));
    const nodesJson = (made.json as unknown as { nodes: { name: string; rotation?: number[] }[] }).nodes;
    const dUp = nodesJson.find((n) => n.name === 'd_upperarm_L');
    if (!dUp) throw new Error('no d_upperarm_L');
    dUp.rotation = [5e-8, 7e-8, -1.1e-7, 1];
    writeFileSync(file, joinGlb(made.json, made.bin));
    expect((await io().readBinary(new Uint8Array(readFileSync(file)))).getRoot().listNodes().find((n) => n.getName() === 'd_upperarm_L')?.getRotation()[2]).toBeCloseTo(-1.1e-7, 12);
    const before = new Uint8Array(readFileSync(file));
    const r = await graftFile(file, ['w']);
    expect(r.figures.map((f) => f.prefix)).toEqual(['w']);
    const after = new Uint8Array(readFileSync(file));
    const a = splitGlb(before);
    const b = splitGlb(after);
    expect(b.bin.length).toBe(a.bin.length);
    // The JSON is the original plus `extras.rl_elbow`, and nothing else.
    const { extras, ...rest } = b.json;
    expect(rest).toEqual(a.json);
    expect(extras).toEqual({ rl_elbow: { version: 1, figures: ['w'], clips: ['move', 'moveFire'] } });
    const reread = await io().readBinary(after);
    expect(reread.getRoot().listNodes().find((n) => n.getName() === 'd_upperarm_L')?.getRotation()).toEqual(
      (await io().readBinary(before)).getRoot().listNodes().find((n) => n.getName() === 'd_upperarm_L')?.getRotation()
    );
    await expect(graftFile(file, ['w'])).rejects.toThrow(/already through it/);
  });

  it('binProof: red for a byte changed outside the patched ranges, and for a length change; green inside them', () => {
    const x = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(binProof(x, Uint8Array.from([1, 2, 9, 9, 5, 6, 7, 8]), [[2, 4]])).toEqual([]);
    expect(binProof(x, Uint8Array.from([1, 2, 9, 9, 5, 6, 7, 0]), [[2, 4]])).toEqual(['bin: byte 7 changed outside the patched ranges']);
    expect(binProof(x, x.subarray(0, 7), [[2, 4]])).toEqual(['bin: 8 bytes before, 7 after']);
  });
});
