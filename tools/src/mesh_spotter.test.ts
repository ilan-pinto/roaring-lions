/**
 * The Spike team's spotter (GH-1847; the lead, 29 Nov 2026: "the second soldier should hold a gun or a rifle and watch
 * with the binoculars to point out to the other soldier where to shoot"; approved from the mock sheets the same day):
 * the KDF carbine slung muzzle-down on his chest, his right fist on its grip in idle and move, the binoculars raised to
 * his eyes in both fists in fire, moveFire and the kneel (`tools/src/meshes/motion/spotter.ts`, the importer's
 * `_sling_carbine`). Read on the shipped bytes, through each clip's own skinning. The lead on the close-up, 30 Nov:
 * "Fix it first": the shoulder re-cut (the joint at the humeral head), each fist on its own barrel, the elbows at the
 * angle the glasses allow, and his right fist on the carbine in pinned too.
 *
 * Every assertion here was watched going red on a one-line mutation of the step (each named at its `it`, reverted).
 */
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { readElbowAngle } from './meshes/hinge-gate';
import {
  computeSkinMats, measureArmInBody, measureFistsOnPart, measureMountedPartInBody, nodeWorlds, readAccessor, readClip, readGlb, skinPoint,
} from './mesh_gait';

const FILE = fileURLToPath(new URL('../../art/meshes/at_team.glb', import.meta.url));
const P = 'at_spot';
const LIVING = ['idle', 'move', 'fire', 'moveFire', 'kneel', 'kneelIn', 'kneelOut', 'pinned'] as const;
const RAISED = ['fire', 'moveFire', 'kneel'] as const;
const GRIP = ['idle', 'move', 'pinned'] as const;
/** rig.py names the -y side "L": the L bones are his anatomical right. */
const RIGHT = 'L';

/** A fist's centroid to the part's surface, metres. Read: 0.009-0.014 on the glasses, 0.015 on the grip. */
const FIST_ON_MAX_M = 0.03;
/** The raised glasses' centroid to his face's centroid (the glasses' half-length is 0.064), metres. Read 0.115. */
const AT_EYES_MAX_M = 0.15;
/** ...and hung on his chest. Read 0.342. */
const ON_CHEST_MIN_M = 0.25;
/** His arm vertices inside his own head, neck or torso (`measureArmInBody`), per clip: what the bytes read after the
 *  shoulder re-cut (30 Nov), rounded up to the next 10: 21 / 23 / 23 raised, 79 / 108 / 76 with the fist on the grip
 *  (idle / move / pinned), 79 / 84 through the transitions. His arms hanging on the re-cut (the spotter step off) read
 *  135 (153 in move and moveFire), so every clip is now under the hanging arm. Seat B's file, cut at mid-biceps, read
 *  119 / 151 / 135, 167 / 186 / 156, 199 / 174 against a hanging 156-159: these ceilings came DOWN, never up. */
const SPOT_ARMS: Readonly<Record<(typeof LIVING)[number], number>> = {
  idle: 80, move: 110, fire: 30, moveFire: 30, kneel: 30, kneelIn: 80, kneelOut: 90, pinned: 80,
};
/** The raised elbows' inner angle (`readElbowAngle`, the bones' own axes), deg: a band round what the re-cut reads,
 *  45-53 (his right 48 / 45-51 / 48, his left 50 / 46-53 / 50 in fire / moveFire / kneel). The angle is the cosine
 *  law's (his right arm in fire: upper arm 0.274 m, elbow to the fist's centre 0.425, shoulder to that fist on the
 *  glasses 0.364: 58 deg shoulder-elbow-fist; the bones read 48 because this remesh's hand is bent back at the wrist),
 *  and the glasses are 0.13 m long, so where on them the fists close moves it only a little (spotter.ts: the eyepiece
 *  ends read 47-53). A man's elbows with binoculars at his eyes are about 55-65; 90, the review's first figure, needs
 *  the fist 0.505 m from the shoulder, past the glasses' far end. Seat B's mid-biceps joint read 137-176, arms nearly
 *  straight to the glasses; its crossed fists (each on the far barrel) read 62-67 on the re-cut. */
const ELBOW_RAISED_DEG: readonly [number, number] = [43, 57];

const notArm = (n: string): boolean => n.startsWith(`${P}_`) && !/death|arm|binos|strap|sling/.test(n);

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

/** Per instant: each fist's centroid (the forearm's outer tenth from its elbow, as the step solves it), glTF z (his
 *  right is +z). */
function fistsZ(clip: string): { rightMinusLeft: number[] } {
  const glb = readGlb(FILE);
  const nodes = glb.json.nodes ?? [];
  const { tracks, start, end } = readClip(glb, clip);
  const out: number[] = [];
  for (let s = 0; s < 9; s++) {
    const w = nodeWorlds(glb, tracks, start + ((end - start) * s) / 8);
    const by: Record<string, number[][]> = { L: [], R: [] };
    for (const node of nodes) {
      if (node.skin === undefined || node.mesh === undefined || node.name === 'weapon' || node.name === 'metal') continue;
      const sk = glb.json.skins![node.skin];
      for (const p of glb.json.meshes![node.mesh].primitives) {
        const pos = readAccessor(glb, p.attributes.POSITION), J = readAccessor(glb, p.attributes.JOINTS_0), W = readAccessor(glb, p.attributes.WEIGHTS_0);
        const mats = computeSkinMats(sk, w, sk.inverseBindMatrices === undefined ? null : readAccessor(glb, sk.inverseBindMatrices));
        for (let v = 0; v < pos.count; v++) {
          const jn = nodes[sk.joints[J.data[v * 4]]].name;
          for (const side of ['L', 'R'] as const) if (jn === `${P}_forearm_${side}`) by[side].push(skinPoint(pos, J, W, v, mats));
        }
      }
    }
    const fist = (side: 'L' | 'R'): number[] => {
      const m = w[nodes.findIndex((n) => n.name === `${P}_forearm_${side}`)];
      const e = [m[12], m[13], m[14]];
      const d = by[side].map((q) => Math.hypot(q[0] - e[0], q[1] - e[1], q[2] - e[2]));
      const cut = [...d].sort((a, b) => a - b)[Math.floor(d.length * 0.9)];
      const far = by[side].filter((_, i) => d[i] >= cut);
      return [0, 1, 2].map((k) => far.reduce((a, q) => a + q[k], 0) / far.length);
    };
    out.push(fist(RIGHT)[2] - fist(RIGHT === 'L' ? 'R' : 'L')[2]);
  }
  return { rightMinusLeft: out };
}

describe("at_team's spotter: the glasses at his eyes, the carbine slung (GH-1847)", () => {
  // Read 0.17 m apart (the barrels' outer sides). mutation: the barrels keyed by their sides as they HANG (`own` forced
  // to { right: 'right', left: 'left' }, the rule until 30 Nov) -> his fists cross under his chin, each on the far
  // barrel: red in fire, moveFire and kneel; the fists under the barrels or on their inner sides (`SPOT_FIST_ROUND`
  // [0] or [-90]) -> under 0.1 apart, red in all three
  for (const clip of RAISED) {
    it(`${clip}: each fist on the outer side of the barrel on its own side (the forearms do not cross)`, () => {
      const r = fistsZ(clip);
      expect(r.rightMinusLeft.length).toBe(9);
      expect(Math.min(...r.rightMinusLeft), 'his right fist 0.1 m and more to the right of his left (glTF +z)').toBeGreaterThan(0.1);
    }, 60_000);
  }
  // mutation: the fists straight under the barrels (`SPOT_FIST_ROUND` [0, 30, 60, 90] -> [0]) -> 40-47, red at the
  // bottom; on the barrels' inner sides ([-90]) -> 51-58, red at the top; the fists crossed (`own` keyed as they hang)
  // -> 62-67, red at the top; the raise forced to 0 -> red; seat B's mid-biceps file reads 137-176, red at the top
  for (const clip of RAISED) {
    it(`${clip}: both elbows bent ${ELBOW_RAISED_DEG[0]}-${ELBOW_RAISED_DEG[1]} deg with the glasses at his eyes`, async () => {
      const doc = await new NodeIO().read(FILE);
      for (const side of ['L', 'R']) {
        const a = readElbowAngle(doc, `${P}_upperarm_${side}`, clip);
        expect(a.minDeg, `${side} elbow, most bent`).toBeGreaterThanOrEqual(ELBOW_RAISED_DEG[0]);
        expect(a.maxDeg, `${side} elbow, most open`).toBeLessThanOrEqual(ELBOW_RAISED_DEG[1]);
      }
    }, 60_000);
  }
  // mutation: `raiseOf` returns 0 for a raised clip -> red in fire, moveFire and kneel (and their elbow and arm rows);
  // `SPOT_FIST_OFF` 0.04 -> 0.10 -> red in fire, moveFire and kneel
  for (const clip of RAISED) {
    it(`${clip}: the glasses are at his eyes, both fists on them, the strap drawn up`, () => {
      const r = glassesAndStrap(clip);
      expect(r.instants).toBe(9);
      expect(r.eyesHi, 'glasses centre to face centre, farthest').toBeLessThanOrEqual(AT_EYES_MAX_M);
      const f = measureFistsOnPart(FILE, clip, P, `${P}_binos`, ['uniform']);
      expect(f.instants).toBeGreaterThan(0);
      expect(f.L, 'his right fist to the glasses').toBeLessThanOrEqual(FIST_ON_MAX_M);
      expect(f.R, 'his left fist to the glasses').toBeLessThanOrEqual(FIST_ON_MAX_M);
      // mutation: `STRAP_FOLD` 0.3 -> Infinity (never drawn up) -> red in fire, moveFire and kneel
      expect(r.strapHi, 'the strap, drawn up into its collar').toBeLessThan(0.001);
    }, 60_000);
  }
  // mutation: the grip solve skipped (`else if (holdsGrip)` -> `else if (false)`) -> red in idle, move and pinned (and
  // the arm rows of idle, move, the transitions and pinned); 'pinned' out of the team's `grip` (teams.ts) -> red in
  // pinned (the carbine swung 66 deg, unheld: 0.58 m); the glasses raised in pinned -> his right fist 0.41 m off it
  for (const clip of GRIP) {
    it(`${clip}: his right fist on the carbine's grip, the glasses hung on his chest, the strap out`, () => {
      const f = measureFistsOnPart(FILE, clip, P, `${P}_sling`, ['weapon']);
      expect(f[RIGHT], 'his right fist to the carbine').toBeLessThanOrEqual(FIST_ON_MAX_M);
      const r = glassesAndStrap(clip);
      expect(r.eyesLo, 'glasses centre to face centre, nearest').toBeGreaterThanOrEqual(ON_CHEST_MIN_M);
      expect(r.strapLo, 'the strap, hanging').toBeGreaterThan(0.15);
    }, 60_000);
  }
  // mutation: the carbine's swing forced to 0 (`qaxis(sw.k, deg(sw.theta))` -> `qaxis(sw.k, 0)`) -> red in move,
  // moveFire, kneelIn, kneelOut and pinned (the stride's thighs, the knee going down, the huddle). The kneel itself
  // stays green unswung: the step's leg capsules are fatter than the mesh, and it swings the carbine 29 deg there anyway.
  // The kneel's own failing case: the swing turned the other way (`qaxis(sw.k, deg(sw.theta))` -> `qaxis(sw.k,
  // -deg(sw.theta))`), back into the raised thigh -> 1,448 carbine samples inside him in the kneel, red (and 873-1,448
  // in move, moveFire and the transitions)
  for (const clip of LIVING) {
    it(`${clip}: the carbine stays out of him and the glasses out of his head and body`, () => {
      const carbine = measureMountedPartInBody(FILE, clip, { roles: ['weapon'], joint: `${P}_sling`, bodyJoint: notArm, samples: 13 });
      expect(carbine.samples, 'carbine samples read').toBeGreaterThan(500);
      expect(carbine.worstInside, 'carbine samples inside him (legs, hips, torso, head)').toBe(0);
      // mutation: `SPOT_EYEPIECE_AHEAD` 0 -> -0.03 -> red in fire, moveFire, kneel, kneelIn and kneelOut
      const glasses = measureMountedPartInBody(FILE, clip, { roles: ['uniform'], joint: `${P}_binos`, bodyJoint: notArm, samples: 13 });
      expect(glasses.samples, 'glasses samples read').toBeGreaterThan(50);
      expect(glasses.worstInside, 'glasses samples inside him').toBe(0);
    }, 60_000);
  }
  // mutation: the elbow poles turned inward (`who === 'right' ? -1.0 : 1.0` -> `? 1.0 : -1.0`) -> 418-841, red in all
  // eight (pinned's fist is solved onto the carbine now, so the poles reach it); the grip solve skipped -> red in idle,
  // move, the transitions and pinned; the raise forced to 0 -> red in fire, moveFire and kneel. The liveness row
  // (`worstInside > 0`) still reads 21 at its lowest.
  for (const clip of LIVING) {
    it(`${clip}: his arm vertices inside his head, neck or torso <= ${SPOT_ARMS[clip]}`, () => {
      const r = measureArmInBody(FILE, clip, P);
      expect(r.instants).toBeGreaterThan(0);
      expect(r.samples).toBeGreaterThan(400);
      expect(r.worstInside, 'the instrument sees inside: the deltoid blob hides each cut').toBeGreaterThan(0);
      expect(r.worstInside).toBeLessThanOrEqual(SPOT_ARMS[clip]);
    }, 60_000);
  }
});
