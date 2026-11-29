/**
 * The Spike team's spotter (GH-1847; the lead, 29 Nov 2026: "the second soldier should hold a gun or a rifle and watch
 * with the binoculars to point out to the other soldier where to shoot"; approved from the mock sheets the same day):
 * the KDF carbine slung muzzle-down on his chest, his right fist on its grip in idle and move, the binoculars raised to
 * his eyes in both fists in fire, moveFire and the kneel (`tools/src/meshes/motion/spotter.ts`, the importer's
 * `_sling_carbine`). Read on the shipped bytes, through each clip's own skinning.
 *
 * Every assertion here was watched going red on a one-line mutation of the step (each named at its `it`, reverted).
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  computeSkinMats, measureArmInBody, measureFistsOnPart, measureMountedPartInBody, nodeWorlds, readAccessor, readClip, readGlb, skinPoint,
} from './mesh_gait';

const FILE = fileURLToPath(new URL('../../art/meshes/at_team.glb', import.meta.url));
const P = 'at_spot';
const LIVING = ['idle', 'move', 'fire', 'moveFire', 'kneel', 'kneelIn', 'kneelOut', 'pinned'] as const;
const RAISED = ['fire', 'moveFire', 'kneel'] as const;
const GRIP = ['idle', 'move'] as const;
/** rig.py names the -y side "L": the L bones are his anatomical right. */
const RIGHT = 'L';

/** A fist's centroid to the part's surface, metres. Read: 0.009-0.014 on the glasses, 0.015 on the grip. */
const FIST_ON_MAX_M = 0.03;
/** The raised glasses' centroid to his face's centroid (the glasses' half-length is 0.064), metres. Read 0.115. */
const AT_EYES_MAX_M = 0.15;
/** ...and hung on his chest. Read 0.342. */
const ON_CHEST_MIN_M = 0.25;
/** His arm vertices inside his own head, neck or torso (`measureArmInBody`), per clip: what the bytes read on 29 Nov,
 *  rounded up to the next 10, moveFire its reading + 5 (119 / 151 / 135 raised, 167 / 186 with the fist on the grip, 199 / 174 through the
 *  transitions, 156 pinned). DISCLOSURE: his arms hanging, before the carbine, read 156 (159 in move and moveFire); the
 *  raised clips are under that, the grip and the transitions are deeper (167-199): the fist comes across his front to
 *  the grip, and through the raise each fist travels from it, or from his side, to the glasses. These hold the line
 *  where it is; they do not claim "no deeper than before". */
const SPOT_ARMS: Readonly<Record<(typeof LIVING)[number], number>> = {
  idle: 170, move: 190, fire: 120, moveFire: 156, kneel: 140, kneelIn: 200, kneelOut: 180, pinned: 160,
};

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

describe("at_team's spotter: the glasses at his eyes, the carbine slung (GH-1847)", () => {
  // mutation: `raiseOf` returns 0 for a raised clip -> red in fire, moveFire and kneel (and the arm rows of fire and
  // kneel); `SPOT_FIST_OFF` 0.04 -> 0.10 -> red in fire, moveFire and kneel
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
  // mutation: the grip solve skipped (`else if (holdsGrip)` -> `else if (false)`) -> red in idle and move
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
  // -deg(sw.theta))`), back into the raised thigh -> 6 carbine samples inside him in the kneel, red (and 873-1,461 in
  // move, moveFire, the transitions and pinned)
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
  // mutation: the elbow poles turned inward (`who === 'right' ? -1.0 : 1.0` -> `? 1.0 : -1.0`) -> red in all but pinned.
  // Pinned keeps the huddle's own arms (the step solves no fist there), so the poles cannot reach it; its failing case
  // is the glasses raised in the huddle (`if (spec.raised.includes(name))` -> `... || name === 'pinned'`) -> 182, red.
  // (The grip solve run in pinned, and `liftArm`'s axis turned to x, both stayed green: the row is not claimed for them.)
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
