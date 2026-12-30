// GH-2413: `spliceMoveFire`, on literal in-memory documents (no GLB is read). Three teams' shapes: a mortar crew
// (fire keys nothing move does not already hold), a charge squad (fire braces each figure's root) and a shooter
// (fire moves an arm, which only rig.py can build). Every expectation is a number written here.
//
// Not pinned, deliberately: a CUBICSPLINE `move` channel. Its output carries three elements a key (in-tangent,
// value, out-tangent), and a brace would write the held value into the tangents too. No rig.py clip is cubic.
import { Document, type Accessor, type Animation, type Node } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { spliceMoveFire } from './move-fire-splice';

type Path = 'rotation' | 'translation';
interface Track {
  node: string;
  path: Path;
  /** Key values, flattened: 4 a key for a rotation, 3 for a translation. */
  values: number[];
  interpolation?: 'LINEAR' | 'STEP';
}

const MOVE_TIMES = [0, 0.5, 1.25];
const FIRE_TIMES = [0, 0.2];
const rep = (v: number[], n: number): number[] => Array.from({ length: n }, () => v).flat();

/** f1's root REST, held still through move (exported bones carry it in every key, not the identity). */
const F1_REST = [0, -1, 0, 0];
/** f2's root REST: a different figure, a different facing. */
const F2_REST = [0, 0.7071068, 0, 0.7071068];
/** f1's brace: fire's FIRST root key. */
const F1_BRACE_FIRST = [0.1305262, -0.9914449, 0, 0];
/** fire's LAST f1 root key: 4.02e-7 off the first in x (27 float32 steps), inside the splice's 1e-6 "constant"
 *  tolerance, so the clip still reads as a held brace, but distinct as stored, so taking the last key shows. */
const F1_BRACE_LAST = [0.1305266, -0.9914449, 0, 0];
/** f2's brace, held at both of fire's keys. */
const F2_BRACE = [0.258819, 0, 0, 0.9659258];
/** The thigh swings in both clips (move animates it, so move wins); STEP in move, which moveFire must copy. */
const THIGH_MOVE = [0, 0, 0, 1, 0.258819, 0, 0, 0.9659258, 0, 0, 0, 1];
const THIGH_FIRE = [0, 0, 0.3826834, 0.9238795, 0, 0, 0, 1];
/** The root's translation, held still in BOTH clips at different heights: not a rotation, so never a brace. */
const ROOT_T_MOVE = [0, 0.9, 0];
const ROOT_T_FIRE = [0, 0.8, 0];

const MORTAR_MOVE: Track[] = [
  { node: 'f1_root', path: 'rotation', values: rep(F1_REST, 3) },
  { node: 'f1_thigh_L', path: 'rotation', values: THIGH_MOVE, interpolation: 'STEP' },
  { node: 'f1_root', path: 'translation', values: rep(ROOT_T_MOVE, 3) },
];
const MORTAR_FIRE: Track[] = [
  { node: 'f1_root', path: 'rotation', values: rep(F1_REST, 2) },
  { node: 'f1_thigh_L', path: 'rotation', values: THIGH_FIRE },
  { node: 'f1_root', path: 'translation', values: rep(ROOT_T_FIRE, 2) },
];
const CHARGE_MOVE: Track[] = [...MORTAR_MOVE, { node: 'f2_root', path: 'rotation', values: rep(F2_REST, 3) }];
const CHARGE_FIRE: Track[] = [
  { node: 'f1_root', path: 'rotation', values: [...F1_BRACE_FIRST, ...F1_BRACE_LAST] },
  { node: 'f2_root', path: 'rotation', values: rep(F2_BRACE, 2) },
  { node: 'f1_thigh_L', path: 'rotation', values: THIGH_FIRE },
  { node: 'f1_root', path: 'translation', values: rep(ROOT_T_FIRE, 2) },
];
/** The shooter's move holds the arm still at the identity. */
const SHOOTER_MOVE: Track[] = [
  { node: 'f1_root', path: 'rotation', values: rep(F1_REST, 3) },
  { node: 'f1_upperarm_R', path: 'rotation', values: rep([0, 0, 0, 1], 3) },
];

const NODES = ['f1_root', 'f1_thigh_L', 'f1_upperarm_R', 'f1_hand_R', 'f2_root'];

interface Built {
  doc: Document;
  move: Animation | null;
}

/** A rig under an armature node `root`, with `move` and `fire` built from the tracks (null: no such clip). */
function build(moveTracks: Track[] | null, fireTracks: Track[] | null): Built {
  const doc = new Document();
  const buf = doc.createBuffer();
  const scene = doc.createScene();
  const armature = doc.createNode('root');
  scene.addChild(armature);
  const nodes = new Map<string, Node>([['root', armature]]);
  for (const n of NODES) {
    const node = doc.createNode(n);
    armature.addChild(node);
    nodes.set(n, node);
  }
  const clip = (name: string, times: number[], tracks: Track[]): Animation => {
    const anim = doc.createAnimation(name);
    const t = doc.createAccessor().setType('SCALAR').setArray(new Float32Array(times)).setBuffer(buf);
    for (const tr of tracks) {
      const width = tr.path === 'rotation' ? 4 : 3;
      if (tr.values.length !== width * times.length) throw new Error(`fixture: ${tr.node}.${tr.path} key count`);
      const out = doc.createAccessor().setType(width === 4 ? 'VEC4' : 'VEC3').setArray(new Float32Array(tr.values)).setBuffer(buf);
      const s = doc.createAnimationSampler().setInput(t).setOutput(out).setInterpolation(tr.interpolation ?? 'LINEAR');
      const node = nodes.get(tr.node);
      if (!node) throw new Error(`fixture: no node ${tr.node}`);
      anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(tr.path).setSampler(s));
    }
    return anim;
  };
  const move = moveTracks ? clip('move', MOVE_TIMES, moveTracks) : null;
  if (fireTracks) clip('fire', FIRE_TIMES, fireTracks);
  return { doc, move };
}

const moveFireClips = (doc: Document): Animation[] => doc.getRoot().listAnimations().filter((a) => a.getName() === 'moveFire');
const only = (doc: Document): Animation => {
  const clips = moveFireClips(doc);
  expect(clips).toHaveLength(1);
  const c = clips[0];
  if (!c) throw new Error('no moveFire');
  return c;
};
const must = <T>(x: T | null): T => {
  if (x === null) throw new Error('fixture: missing');
  return x;
};
const values = (a: Accessor | null | undefined): number[] => Array.from(a?.getArray() ?? []);

/** moveFire is move, channel for channel: same targets, interpolations, and the SAME accessor objects. */
function expectIsMove(mf: Animation, move: Animation, interpolations: string[]): void {
  const mc = move.listChannels();
  const fc = mf.listChannels();
  expect(fc).toHaveLength(interpolations.length);
  for (const [i, f] of fc.entries()) {
    const m = mc[i];
    expect(f.getTargetNode()).toBe(m?.getTargetNode());
    expect(f.getTargetPath()).toBe(m?.getTargetPath());
    expect(f.getSampler()?.getInterpolation()).toBe(interpolations[i]);
    // Identity, not equality: the same accessors, not copies.
    expect(f.getSampler()?.getInput()).toBe(m?.getSampler()?.getInput());
    expect(f.getSampler()?.getOutput()).toBe(m?.getSampler()?.getOutput());
  }
}

describe('spliceMoveFire (GH-2413)', () => {
  it('(a) mortar: fire keys nothing move lacks, so moveFire IS move, sharing every accessor', () => {
    // fire's root translation is held at 0.8 where move holds 0.9: a held pair that differs, but not a rotation,
    // so it is neither a brace nor a refusal.
    const { doc, move } = build(MORTAR_MOVE, MORTAR_FIRE);
    expect(doc.getRoot().listAccessors().length).toBe(8); // move: 1 time + 3 outputs; fire: 1 time + 3 outputs
    expect(spliceMoveFire(doc)).toEqual({ channels: 3, braced: [] });
    expectIsMove(only(doc), must(move), ['LINEAR', 'STEP', 'LINEAR']);
    expect(doc.getRoot().listAccessors().length).toBe(8);
  });

  it("(b) charge: each figure's root brace replaces move's held channel with fire's FIRST key over move's range", () => {
    const { doc, move } = build(CHARGE_MOVE, CHARGE_FIRE);
    expect(doc.getRoot().listAccessors().length).toBe(10); // move: 1 + 4; fire: 1 + 4
    // In move's channel order: f1's root, then f2's.
    expect(spliceMoveFire(doc)).toEqual({ channels: 4, braced: ['f1_root', 'f2_root'] });
    const fc = only(doc).listChannels();
    const mc = must(move).listChannels();
    expect(fc).toHaveLength(4);
    // Exactly the two root rotations carry an accessor move does not: two accessors added, no channel added.
    const fresh = fc.filter((c, i) => c.getSampler()?.getOutput() !== mc[i]?.getSampler()?.getOutput());
    expect(fresh.map((c) => `${c.getTargetNode()?.getName()}.${c.getTargetPath()}`)).toEqual(['f1_root.rotation', 'f2_root.rotation']);
    expect(doc.getRoot().listAccessors().length).toBe(12);
    for (const brace of fresh) {
      // Over move's time range: move's own time accessor, 0 to 1.25 s.
      const input = brace.getSampler()?.getInput();
      expect(input).toBe(mc[0]?.getSampler()?.getInput());
      expect(input?.getMin([])).toEqual([0]);
      expect(input?.getMax([])).toEqual([1.25]);
      expect(brace.getSampler()?.getInterpolation()).toBe('LINEAR');
      const out = brace.getSampler()?.getOutput();
      expect(out?.getType()).toBe('VEC4');
      expect(out?.getCount()).toBe(3);
    }
    // fire's FIRST key, held at each of move's three keys (float32, as stored).
    const b1 = [Math.fround(0.1305262), Math.fround(-0.9914449), 0, 0];
    const b2 = [Math.fround(0.258819), 0, 0, Math.fround(0.9659258)];
    expect(values(fresh[0]?.getSampler()?.getOutput())).toEqual([...b1, ...b1, ...b1]);
    expect(values(fresh[1]?.getSampler()?.getOutput())).toEqual([...b2, ...b2, ...b2]);
    // The thigh and the translation are move's, accessors shared, STEP copied.
    for (const i of [1, 2]) {
      expect(fc[i]?.getSampler()?.getInput()).toBe(mc[i]?.getSampler()?.getInput());
      expect(fc[i]?.getSampler()?.getOutput()).toBe(mc[i]?.getSampler()?.getOutput());
    }
    expect(fc[1]?.getSampler()?.getInterpolation()).toBe('STEP');
  });

  it('(c) shooter: fire animating an arm move holds still is refused, and no moveFire is written', () => {
    const { doc } = build(SHOOTER_MOVE, [
      { node: 'f1_upperarm_R', path: 'rotation', values: [0.5, 0, 0, 0.8660254, 0.6, 0, 0, 0.8] },
    ]);
    expect(() => spliceMoveFire(doc)).toThrow(
      "fire animates f1_upperarm_R.rotation -- an arm or a recoil, not a brace; this file's moveFire needs rig.py",
    );
    expect(moveFireClips(doc)).toHaveLength(0);
  });

  it('(c) shooter: fire holding a non-root node turned is refused too', () => {
    const { doc } = build(SHOOTER_MOVE, [
      { node: 'f1_upperarm_R', path: 'rotation', values: rep([0.5, 0, 0, 0.8660254], 2) },
    ]);
    expect(() => spliceMoveFire(doc)).toThrow(
      "fire turns f1_upperarm_R.rotation, which is not a root brace -- this file's moveFire needs rig.py",
    );
    expect(moveFireClips(doc)).toHaveLength(0);
  });

  it("(c) the armature's own `root` is not a figure root: a held turn there is refused, though `f1_root` braces", () => {
    const { doc } = build(
      [
        { node: 'root', path: 'rotation', values: rep([0, 0, 0, 1], 3) },
        { node: 'f1_root', path: 'rotation', values: rep(F1_REST, 3) },
      ],
      [
        { node: 'f1_root', path: 'rotation', values: rep(F1_BRACE_FIRST, 2) },
        { node: 'root', path: 'rotation', values: rep([0, 0.258819, 0, 0.9659258], 2) },
      ],
    );
    expect(() => spliceMoveFire(doc)).toThrow("fire turns root.rotation, which is not a root brace -- this file's moveFire needs rig.py");
    expect(moveFireClips(doc)).toHaveLength(0);
  });

  it('a node fire rotates and move never keys is ignored: no channel, no brace, no refusal', () => {
    // Pins today's behaviour. Its guard, `!mine`, is an equivalent mutant: without it, `constantValue(undefined)`
    // is null and the very next test (`!held`) skips the node the same way, so no fixture can tell them apart.
    const { doc, move } = build(MORTAR_MOVE, [
      ...MORTAR_FIRE,
      { node: 'f1_hand_R', path: 'rotation', values: [0, 0, 0, 1, 0.5, 0, 0, 0.8660254] },
    ]);
    expect(spliceMoveFire(doc)).toEqual({ channels: 3, braced: [] });
    const mf = only(doc);
    expectIsMove(mf, must(move), ['LINEAR', 'STEP', 'LINEAR']);
    expect(mf.listChannels().map((c) => c.getTargetNode()?.getName())).not.toContain('f1_hand_R');
  });

  it('a file with no `fire` gets moveFire = move', () => {
    const { doc, move } = build(MORTAR_MOVE, null);
    expect(spliceMoveFire(doc)).toEqual({ channels: 3, braced: [] });
    expectIsMove(only(doc), must(move), ['LINEAR', 'STEP', 'LINEAR']);
  });

  it('a file with no `move` is refused, and no moveFire is written', () => {
    const { doc } = build(null, MORTAR_FIRE);
    expect(() => spliceMoveFire(doc)).toThrow('no `move` clip');
    expect(moveFireClips(doc)).toHaveLength(0);
  });

  it('(d) a second splice strips the first: same channels, one moveFire, the old brace accessors disposed', () => {
    const { doc, move } = build(CHARGE_MOVE, CHARGE_FIRE);
    expect(spliceMoveFire(doc)).toEqual({ channels: 4, braced: ['f1_root', 'f2_root'] });
    const first = only(doc);
    const fc = first.listChannels();
    const oldBraces = [fc[0], fc[3]].map((c) => c?.getSampler()?.getOutput());
    const mc = must(move).listChannels();
    expect(oldBraces[0]).not.toBe(mc[0]?.getSampler()?.getOutput());
    expect(oldBraces[1]).not.toBe(mc[3]?.getSampler()?.getOutput());
    expect(doc.getRoot().listAccessors().length).toBe(12);

    expect(spliceMoveFire(doc)).toEqual({ channels: 4, braced: ['f1_root', 'f2_root'] });
    const second = only(doc);
    expect(second).not.toBe(first);
    expect(first.isDisposed()).toBe(true);
    expect(second.listChannels()).toHaveLength(4);
    for (const old of oldBraces) {
      expect(old?.isDisposed()).toBe(true);
      expect(doc.getRoot().listAccessors()).not.toContain(old);
    }
    expect(doc.getRoot().listAccessors().length).toBe(12);
    // The strip spared every accessor move still uses.
    for (const s of must(move).listSamplers()) {
      expect(s.getInput()?.isDisposed()).toBe(false);
      expect(s.getOutput()?.isDisposed()).toBe(false);
    }
  });

  it("(d) a second splice on a mortar keeps move's shared accessors alive", () => {
    const { doc, move } = build(MORTAR_MOVE, MORTAR_FIRE);
    spliceMoveFire(doc);
    expect(spliceMoveFire(doc)).toEqual({ channels: 3, braced: [] });
    expect(moveFireClips(doc)).toHaveLength(1);
    expect(doc.getRoot().listAccessors().length).toBe(8);
    for (const s of must(move).listSamplers()) {
      expect(s.getInput()?.isDisposed()).toBe(false);
      expect(s.getOutput()?.isDisposed()).toBe(false);
    }
  });
});
