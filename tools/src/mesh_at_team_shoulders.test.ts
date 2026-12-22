/**
 * GH-1847 shoulder re-cut (the lead, 30 Nov 2026, on the spotter's close-up: "Fix it first"). The Spike team's two
 * figures are one Meshy remesh cut twice, and that remesh is not an A-pose: his upper arms hang against the carrier and
 * his forearms come forward. The importer used to take the shoulder joint from a root ring that, on this body, was the
 * MIDDLE of the upper arm: shoulders at 0.71 of the figure's height and an upper arm of 0.15 m. Now each arm is
 * measured as its two segments (`import_meshy_kdf_team._bent_arm`): the joint at the humeral head, 0.80 H under a
 * shoulder top of 0.83 H.
 *
 * Read on the shipped bytes, from the bind (the skeleton's rest), against the figure's height as a LITERAL: the
 * importer's SOURCES gives 1.78 m, the numbers table's KDF rifleman.
 *
 * Falsified, every edge (each row its own `it`, all 8 red each time):
 *  - seat B's file (b7dff2ac5's art/meshes/at_team.glb): shoulders 0.706-0.708 H, red at the bottom; upper arm
 *    0.084-0.098 H (0.149-0.175 m), red at the bottom;
 *  - the solved joint 5 cm higher (`_bent_arm`'s `shoulder = ... z + 0.05`): 0.828-0.831 H, red at the top (the upper
 *    arm 0.175-0.177 H with it, red at the top);
 *  - the elbow 16 cm lower (BENT_ELBOW_UP 0.04 -> -0.12): upper arm 0.229-0.232 H, red at the top.
 * (BENT_HEAD_BELOW at 0 or under puts the joint at or over the shoulder's top, where the fixed point has nothing to
 * slice: the importer throws rather than writes.)
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { measureHipHeight, nodeWorlds, readGlb } from './mesh_gait';

const FILE = fileURLToPath(new URL('../../art/meshes/at_team.glb', import.meta.url));
const FIGURE_H = 1.78;
/** The shoulder joint (the humeral head's centre), fractions of the figure's height. Reads 0.800-0.802. An adult man's
 *  shoulder top is about 0.82 H and the joint centre 4-5 cm under it. */
const SHOULDER_F: readonly [number, number] = [0.78, 0.82];
/** Shoulder joint to elbow joint, fractions of H. Reads 0.152-0.154 (0.270-0.274 m); a man's is about 0.19, and this
 *  remesh's upper arm is short: it is cut where it is, not stretched. */
const UPPER_F: readonly [number, number] = [0.14, 0.17];

describe("at_team's shoulders at the humeral head (GH-1847)", () => {
  const glb = readGlb(FILE);
  const nodes = glb.json.nodes ?? [];
  const bind = nodeWorlds(glb, new Map(), 0);
  const at = (name: string): number[] => {
    const i = nodes.findIndex((n) => n.name === name);
    if (i < 0) throw new Error(`${name} is not in ${FILE}`);
    const m = bind[i];
    return [m[12], m[13], m[14]];
  };
  for (const p of ['at_fire', 'at_spot']) {
    for (const side of ['L', 'R']) {
      it(`${p} ${side}: the shoulder joint at ${SHOULDER_F[0]}-${SHOULDER_F[1]} H`, () => {
        // glTF +Y is up; the feet stand on y 0
        const f = at(`${p}_upperarm_${side}`)[1] / FIGURE_H;
        expect(f, 'shoulder joint height / H').toBeGreaterThanOrEqual(SHOULDER_F[0]);
        expect(f, 'shoulder joint height / H').toBeLessThanOrEqual(SHOULDER_F[1]);
      });
      it(`${p} ${side}: the upper arm ${UPPER_F[0]}-${UPPER_F[1]} H`, () => {
        const s = at(`${p}_upperarm_${side}`);
        const e = at(`${p}_forearm_${side}`);
        const f = Math.hypot(e[0] - s[0], e[1] - s[1], e[2] - s[2]) / FIGURE_H;
        expect(f, 'upper arm / H').toBeGreaterThanOrEqual(UPPER_F[0]);
        expect(f, 'upper arm / H').toBeLessThanOrEqual(UPPER_F[1]);
      });
    }
  }
});

/**
 * GH-1847 (the lead, 30 Nov: "the soldier should kneel when shooting"): at_team's `fire` is the finished kneel
 * (`motion/fire-kneels.ts`), both men down, the gunner aimed and the spotter's glasses up. Read as each man's median hip
 * height against his own thigh (a rigid bone): kneeling 1.30 thighs in `fire` (as in `kneel`), standing 2.54. Falsified:
 * 2af1e2142's file (the standing `fire`) reads 2.54, red for both men; `fireKneels` off (teams.ts) the same.
 */
const KNEEL_HIP_MAX_THIGHS = 1.5;
describe("at_team fires from the knee (GH-1847)", () => {
  it(`fire: both men's hips under ${KNEEL_HIP_MAX_THIGHS} thighs`, () => {
    const r = measureHipHeight(FILE, 'fire');
    expect(r.map((f) => f.figure).sort()).toEqual(['at_fire', 'at_spot']);
    for (const f of r) {
      expect(f.hiddenInClip, f.figure).toBe(false);
      expect(f.hipMedianM / f.thighM, `${f.figure} hip / thigh in fire`).toBeLessThan(KNEEL_HIP_MAX_THIGHS);
    }
  });
});
