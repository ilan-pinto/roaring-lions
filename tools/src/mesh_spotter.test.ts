/**
 * The Spike team's observer (GH-2955, the lead's ruling of 22 Dec 2026): the Rifle Squad's saved man at 1.76 m, his
 * carbine in both fists across his chest while he stands and walks (the sculpt's own hold), the glasses hanging on his
 * chest from their strap; kneeling beside the launcher he raises the glasses to his eyes in both fists, the strap drawn
 * up out of sight, and his carbine hangs in front on its sling (`motion/at-team.ts`).
 *
 * History: GH-1847's spotter (29-30 Nov 2026) was the rigid Meshy figure with the carbine slung on `at_spot_sling` and
 * the glasses raised in `fire`, `moveFire` and `kneel`; that figure is frozen as `fixtures/at_team_rigid_970bc8826.glb`.
 * This one raises them only where he kneels (`kneel`, `fire`): walking, his fists are on his carbine.
 *
 * Where each fist is (on the carbine, on a barrel) is `at_team_refit.test.ts` (a), to 0.05 mm. This file holds what a
 * fist reading cannot: where the glasses are, that the strap is drawn or not, that the forearms do not cross, and that
 * nothing of the glasses or his arms is driven into him.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { computeSkinMats, measureArmInBody, measureMountedPartInBody, nodeWorlds, readAccessor, readClip, readGlb, skinPoint } from './mesh_gait';
import { unlinedFile } from './meshes/liner-pass';

const FILE = fileURLToPath(new URL('../../art/meshes/at_team.glb', import.meta.url));
const P = 'at_spot';
/** The team is lined (GH-3105's pass, 25 Dec 2026). The glasses-in-body rows were set on the open shell and are read without the lining; what the
 *  closed trunk makes countable is held as a ceiling, `LINED_GLASSES`, that may only go down. */
const OPEN_DIR = mkdtempSync(path.join(tmpdir(), 'rl-spot-open-'));
const OPEN = await unlinedFile(FILE, OPEN_DIR);
afterAll(() => rmSync(OPEN_DIR, { recursive: true, force: true }));
const LINED_GLASSES = 2;
const LIVING = ['idle', 'move', 'moveFire', 'pinned', 'kneel', 'fire', 'kneelIn', 'kneelOut'] as const;
const RAISED = ['kneel', 'fire'] as const;
const HUNG = ['idle', 'move', 'moveFire', 'pinned'] as const;
/** rig.py's `_L` is the anatomical right. */
const RIGHT = 'L';
/** Raised: the glasses' centroid to his face's centroid, metres (0.139 read: half their 0.16 m, the 25 mm of eye relief
 *  that keeps them out of his brow, and the face's own depth). */
const AT_EYES_MAX_M = 0.15;
/** Hung: the same distance is at least this (they hang 0.25 m under his eye; the face's centroid is lower than the eye, and
 *  it reads 0.176 at the least, in idle). */
const ON_CHEST_MIN_M = 0.16;
/** Raised, his right wrist stands at least this far to the right of his left: the forearms do not cross. */
const WRISTS_APART_MIN_M = 0.05;
/** His arm vertices inside his own head, neck or torso (`measureArmInBody`), per clip: the RIGID figure's own ceilings
 *  (GH-1847, 30 Nov: 21 / 23 / 23 raised, 79 / 108 / 76 with the fist on the grip, rounded up to the next 10), carried over
 *  to the new figure unchanged. A limit is not raised to let a figure through (the manager, 22 Dec): a row over its
 *  ceiling stays RED and goes to the lead as a named exception, old count against new, raw and per triangle. */
const SPOT_ARMS: Readonly<Record<(typeof LIVING)[number], number>> = {
  idle: 80, move: 110, fire: 30, moveFire: 30, kneel: 30, kneelIn: 80, kneelOut: 90, pinned: 80,
};

/** Per instant: the glasses' centroid to the face's centroid, and the strap's widest extent. */
function glassesAndStrap(clip: string): { eyesLo: number; eyesHi: number; strapLo: number; strapHi: number; instants: number } {
  const glb = readGlb(FILE);
  const nodes = glb.json.nodes ?? [];
  const { tracks, start, end } = readClip(glb, clip);
  const out = { eyesLo: Infinity, eyesHi: -Infinity, strapLo: Infinity, strapHi: -Infinity, instants: 0 };
  for (let s = 0; s < 9; s++) {
    const w = nodeWorlds(glb, tracks, start + ((end - start) * s) / 8);
    const g: number[][] = [], face: number[][] = [], strap: number[][] = [];
    for (const node of nodes) {
      if (node.skin === undefined || node.mesh === undefined) continue;
      const sk = glb.json.skins![node.skin];
      for (const p of glb.json.meshes![node.mesh].primitives) {
        const pos = readAccessor(glb, p.attributes.POSITION), J = readAccessor(glb, p.attributes.JOINTS_0), W = readAccessor(glb, p.attributes.WEIGHTS_0);
        const mats = computeSkinMats(sk, w, sk.inverseBindMatrices === undefined ? null : readAccessor(glb, sk.inverseBindMatrices));
        for (let v = 0; v < pos.count; v++) {
          const jn = nodes[sk.joints[J.data[v * 4]]].name;
          if (jn === `${P}_binos`) g.push(skinPoint(pos, J, W, v, mats));
          else if (jn === `${P}_strap`) strap.push(skinPoint(pos, J, W, v, mats));
          else if (jn === `${P}_head` && node.name === 'face') face.push(skinPoint(pos, J, W, v, mats));
        }
      }
    }
    if (g.length < 16 || face.length < 8 || strap.length < 8) throw new Error(`${clip}: glasses ${g.length}, face ${face.length}, strap ${strap.length} vertices`);
    const c = (a: number[][]) => [0, 1, 2].map((k) => a.reduce((x, q) => x + q[k], 0) / a.length);
    const gc = c(g), fc = c(face);
    const d = Math.hypot(gc[0] - fc[0], gc[1] - fc[1], gc[2] - fc[2]);
    const span = Math.max(...[0, 1, 2].map((k) => Math.max(...strap.map((q) => q[k])) - Math.min(...strap.map((q) => q[k]))));
    out.eyesLo = Math.min(out.eyesLo, d); out.eyesHi = Math.max(out.eyesHi, d);
    out.strapLo = Math.min(out.strapLo, span); out.strapHi = Math.max(out.strapHi, span);
    out.instants++;
  }
  return out;
}

/** Per instant: his right wrist's z minus his left's (glTF +z is his right while he faces +x). */
function wristsApart(clip: string): number[] {
  const glb = readGlb(FILE);
  const nodes = glb.json.nodes ?? [];
  const { tracks, start, end } = readClip(glb, clip);
  const idx = (side: string): number => nodes.findIndex((n) => n.name === `${P}_hand_${side}`);
  const out: number[] = [];
  for (let s = 0; s < 9; s++) {
    const w = nodeWorlds(glb, tracks, start + ((end - start) * s) / 8);
    out.push(w[idx(RIGHT)][14] - w[idx(RIGHT === 'L' ? 'R' : 'L')][14]);
  }
  return out;
}

describe("at_team's observer: the glasses at his eyes where he kneels, on his chest where he walks (GH-2955)", () => {
  for (const clip of RAISED) {
    it(`${clip}: the glasses are at his eyes, the strap drawn up, his forearms not crossed`, () => {
      const r = glassesAndStrap(clip);
      expect(r.instants).toBe(9);
      expect(r.eyesHi, 'glasses to face').toBeLessThanOrEqual(AT_EYES_MAX_M);
      expect(r.strapHi, 'the strap is scaled out').toBeLessThan(0.001);
      for (const d of wristsApart(clip)) expect(d).toBeGreaterThanOrEqual(WRISTS_APART_MIN_M);
    });
  }
  for (const clip of HUNG) {
    it(`${clip}: the glasses hang on his chest from the strap`, () => {
      const r = glassesAndStrap(clip);
      expect(r.instants).toBe(9);
      expect(r.eyesLo, 'glasses to face').toBeGreaterThanOrEqual(ON_CHEST_MIN_M);
      expect(r.strapLo, 'the strap is drawn').toBeGreaterThan(0.1);
    });
  }
  for (const clip of [...RAISED, ...HUNG]) {
    it(`${clip}: no sample of the glasses inside his head, neck or torso`, () => {
      const r = measureMountedPartInBody(OPEN, clip, { roles: ['weapon'], joint: `${P}_binos`, bodyJoint: (n) => new RegExp(`^${P}_(head|neck|spine|pelvis)$`).test(n) });
      expect(r.instants).toBeGreaterThan(0);
      expect(r.samples).toBeGreaterThan(100);
      expect(r.worstInside).toBe(0);
    });
  }
  it(`with his lining, at most ${LINED_GLASSES} samples of the glasses inside him in any clip`, () => {
    const worst = Math.max(...[...RAISED, ...HUNG].map((clip) => measureMountedPartInBody(FILE, clip, { roles: ['weapon'], joint: `${P}_binos`, bodyJoint: (n) => new RegExp(`^${P}_(head|neck|spine|pelvis)$`).test(n) }).worstInside));
    expect(worst).toBeLessThanOrEqual(LINED_GLASSES);
    expect(worst, 'nothing counted with the lining in: delete LINED_GLASSES').toBeGreaterThan(0);
  }, 120_000);
  for (const clip of LIVING) {
    it(`${clip}: his arm vertices inside his head, neck or torso <= ${SPOT_ARMS[clip]}`, () => {
      const r = measureArmInBody(FILE, clip, P);
      expect(r.samples).toBeGreaterThan(100);
      expect(r.worstInside, `${clip}: ${r.worstInside}`).toBeLessThanOrEqual(SPOT_ARMS[clip]);
    });
  }
});
