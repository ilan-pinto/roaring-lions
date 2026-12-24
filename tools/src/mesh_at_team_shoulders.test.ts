/**
 * The Spike team's two men (GH-2955, the lead's ruling of 22 Dec 2026): each is the Rifle Squad's saved man
 * (`art/src/units/inf_squad.blend`, f1) scaled once, the gunner to 1.80 m and 6 % broader, the observer to 1.76 m and
 * 2 % narrower (`import_meshy_skinned_team.py`, SOURCES["at_team"]), about 11,000 triangles each with his carbine. The
 * heights, the joints and the counts are read off the shipped bytes, from the bind, against LITERALS.
 *
 * History: this file was GH-1847's shoulder re-cut (30 Nov 2026) on the rigid Meshy pair, whose joint the importer had
 * put at mid-biceps (0.71 H, an upper arm of 0.15 m; re-cut to 0.80 H and 0.152-0.154 H). That figure is frozen as
 * `fixtures/at_team_rigid_970bc8826.glb`; the saved man's arm is a man's (0.160-0.172 H), so the upper-arm band moved
 * UP to it and the shoulder band is the same one.
 *
 * Falsified, run: with FILE pointed at the frozen rigid file the heights read 1.7800 / 1.7800 (2 of 2 red, 20 mm off),
 * the triangle counts 4,038 / 4,032 a man (2 of 2 red) and the upper arms 0.150-0.153 H (3 of 4 red, under the band;
 * the fourth reads 0.155); 7 of 14 rows red.
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { measureHipHeight, nodeWorlds, readAccessor, readGlb } from './mesh_gait';

const FILE = fileURLToPath(new URL('../../art/meshes/at_team.glb', import.meta.url));
/** Each man's height, metres (the lead's ruling). */
const HEIGHT_M: Readonly<Record<string, number>> = { at_fire: 1.8, at_spot: 1.76 };
const HEIGHT_TOL_M = 0.002;
/** A man with his carbine, triangles: 10,970 measured (9,662 of body, 1,308 of carbine); the ruling is "about 11k". */
const MAN_TRIS: readonly [number, number] = [10_500, 11_500];
/** The shoulder joint (the humeral head's centre), fractions of the man's height. Reads 0.798 on both. An adult man's
 *  shoulder top is about 0.82 H and the joint centre 4-5 cm under it. */
const SHOULDER_F: readonly [number, number] = [0.78, 0.82];
/** Shoulder joint to elbow joint, fractions of H. Reads 0.160-0.172 (0.282-0.310 m); a man's is about 0.17-0.19. */
const UPPER_F: readonly [number, number] = [0.155, 0.18];
/** The gear's bones: what is not a man's own body or carbine. */
const GEAR = /_(spike|leg_[abc]|grip_[rl]|binos|strap)$/;

describe("at_team's two men, each the saved man scaled once (GH-2955)", () => {
  const glb = readGlb(FILE);
  const nodes = glb.json.nodes ?? [];
  const bind = nodeWorlds(glb, new Map(), 0);
  const at = (name: string): number[] => {
    const i = nodes.findIndex((n) => n.name === name);
    if (i < 0) throw new Error(`${name} is not in ${FILE}`);
    const m = bind[i];
    return [m[12], m[13], m[14]];
  };
  // per man: his highest body vertex at the bind, and his triangles (body and carbine)
  const top: Record<string, number> = {}, tris: Record<string, number> = {};
  for (const node of nodes) {
    if (node.mesh === undefined || node.skin === undefined) continue;
    const skin = glb.json.skins![node.skin];
    for (const pr of glb.json.meshes![node.mesh].primitives) {
      const pos = readAccessor(glb, pr.attributes.POSITION), jj = readAccessor(glb, pr.attributes.JOINTS_0), ww = readAccessor(glb, pr.attributes.WEIGHTS_0);
      const owner: (string | null)[] = [];
      for (let i = 0; i < pos.count; i++) {
        let b = 0;
        for (let k = 1; k < 4; k++) if (ww.data[i * 4 + k] > ww.data[i * 4 + b]) b = k;
        const j = nodes[skin.joints[jj.data[i * 4 + b]]].name ?? '';
        const p = GEAR.test(j) ? null : j.startsWith('at_fire_') ? 'at_fire' : j.startsWith('at_spot_') ? 'at_spot' : null;
        owner.push(p);
        if (p && node.name !== 'weapon' && node.name !== 'launcher') top[p] = Math.max(top[p] ?? 0, pos.data[i * 3 + 1]);
      }
      const ix = readAccessor(glb, pr.indices!).data;
      for (let k = 0; k < ix.length; k += 3) {
        const p = owner[ix[k]];
        if (p) tris[p] = (tris[p] ?? 0) + 1;
      }
    }
  }
  for (const p of ['at_fire', 'at_spot']) {
    it(`${p} stands ${HEIGHT_M[p]} m`, () => {
      // glTF +Y is up; the feet stand on y 0
      expect(Math.abs(top[p] - HEIGHT_M[p]), `${p}: ${top[p].toFixed(4)} m`).toBeLessThanOrEqual(HEIGHT_TOL_M);
    });
    it(`${p} with his carbine is ${MAN_TRIS[0]}-${MAN_TRIS[1]} triangles`, () => {
      expect(tris[p]).toBeGreaterThanOrEqual(MAN_TRIS[0]);
      expect(tris[p]).toBeLessThanOrEqual(MAN_TRIS[1]);
    });
    for (const side of ['L', 'R']) {
      it(`${p} ${side}: the shoulder joint at ${SHOULDER_F[0]}-${SHOULDER_F[1]} H`, () => {
        const f = at(`${p}_upperarm_${side}`)[1] / HEIGHT_M[p];
        expect(f, 'shoulder joint height / H').toBeGreaterThanOrEqual(SHOULDER_F[0]);
        expect(f, 'shoulder joint height / H').toBeLessThanOrEqual(SHOULDER_F[1]);
      });
      it(`${p} ${side}: the upper arm ${UPPER_F[0]}-${UPPER_F[1]} H`, () => {
        const s = at(`${p}_upperarm_${side}`);
        const e = at(`${p}_forearm_${side}`);
        const f = Math.hypot(e[0] - s[0], e[1] - s[1], e[2] - s[2]) / HEIGHT_M[p];
        expect(f, 'upper arm / H').toBeGreaterThanOrEqual(UPPER_F[0]);
        expect(f, 'upper arm / H').toBeLessThanOrEqual(UPPER_F[1]);
      });
    }
  }
});

/**
 * GH-1847 (the lead, 30 Nov: "the soldier should kneel when shooting"), kept by GH-2955's tripod fire: at_team's `fire`
 * is the kneel (`motion/at-team.ts`), both men down, the gunner behind the CLU on its tripod and the observer's glasses up. Read as each man's median hip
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
