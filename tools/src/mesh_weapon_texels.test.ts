/**
 * No cloth on the gun: the `weapon` role of a skinned Meshy team carries no sleeve- or glove-coloured faces (GH-826,
 * infantry upgrade unit 1; the Opus review of 13 Nov 2026, B3).
 *
 * Why it exists. Meshy sculpts the gun fused to the vest and the fists. The importer sends the faces along that line (one
 * gun vertex, the others on the body) to the weapon mesh as a rigid "skirt", so nothing stretches when the gun leaves the
 * vest. Where the other vertices were a sleeve, a cuff or a glove, the skirt carried the sleeve's olive and the glove's
 * brown onto the gun: on the Combat Engineers' first build, 95 warm faces (203-227 cm2 a man) that stood by the firing
 * fist as a pale blade in every aimed clip, where the hands are 8-9 cm from where they were sculpted. No gate read the
 * weapon mesh's colours. This does, off the bytes: every weapon-role triangle's texel (at its uv centroid) in CIE Lab; a
 * face is WARM when b* is over 7 (yellow of neutral: the olive is +14, the glove +14, the coyote +31) and L* over 12 (not
 * the gun's own near-black, where b* is noise). The carbines are blue-grey: b* at or under 0.
 *
 * The ceilings are literals, per man: faces and cm2.
 *  - `demo_squad` is held at what it ships with since the importer keeps only the vest's skirt (`gun_skirt_vest_only`).
 *  - `inf_squad` (the pilot, accepted by the lead on 12 Nov) carries 241-251 such faces, most of them its stock's pocket
 *    in the vest and its fists' contact faces. It is a RATCHET at those readings: named, not fixed here, may not grow.
 *
 *  - the 360 faces GH-3112 gave the squad's rifles (magazines and sights, painted coyote by the sculpt) are gun and not cloth: they are the last
 *    in the mesh, and are left out, so the ceilings stay what they were.
 *
 * Falsified (13 Nov 2026): by mutation of the implementation, `gun_skirt_vest_only=False` in demo_squad's importer row,
 * the team rebuilt and put in `art/meshes`: demo_a and demo_b both red (95 faces each, 203.1 and 226.6 cm2, against
 * the ceiling of 2); the bytes
 * restored. And the constructed input at the bottom: the Rifle Squad read against the engineers' ceiling is red.
 */
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readGlb, type GlbFile } from './mesh_gait';
import { figureBuilds, infantryTeams, readRoleMeshes, readTexture, triAreaM2, triLab, trianglesOf } from './mesh_figures';
import { handsSource } from './mesh_hand_gates';

const MESHES = fileURLToPath(new URL('../../art/meshes/', import.meta.url));

/** A weapon face is warm (cloth, not gun) when its texel's b* is over this and its L* over `WARM_MIN_L`. */
const WARM_MIN_B = 7;
const WARM_MIN_L = 12;

/** Per man: the most warm faces, and the most warm area (cm2), the weapon mesh may carry. */
const CEILING: Readonly<Record<string, Readonly<Record<string, { faces: number; cm2: number }>>>> = {
  // GH-2955 (the Anti-Tank Team, read 24 Dec 2026 on the shipped bytes): the pilot's f1 through the pilot's row, so the
  // pilot's class of skirt (f1: 318 faces). The gunner 245 faces, 360.7 cm2; the observer 84 and 127.9, his glove
  // fragment on the carbine dropped at import (163 faces, round 10). A ratchet, not a pass. Watched red at a ceiling of 0.
  at_team: { at_fire: { faces: 245, cm2: 361 }, at_spot: { faces: 84, cm2: 128 } },
  demo_squad: { demo_a: { faces: 2, cm2: 1.5 }, demo_b: { faces: 2, cm2: 1.5 } },
  // GH-826 unit "Yahalom" (17 Nov 2026): the same body through the same row (`gun_skirt_vest_only`), read on its shipped bytes
  // (2 faces a man, 1.3 and 1.4 cm2)
  yahalom_squad: { yah_a: { faces: 2, cm2: 1.5 }, yah_b: { faces: 2, cm2: 1.5 } },
  // the pilot's own, read 13 Nov 2026 on its shipped bytes: a ratchet, not a pass
  // 23 Dec 2026 (GH-2961): the rest pass took the seam's cloth off his rifles; 253 / 318 / 311 faces, 375 / 475 / 497 cm2 before
  inf_squad: { f0: { faces: 241, cm2: 355 }, f1: { faces: 250, cm2: 363 }, f2: { faces: 251, cm2: 387 } },
  // the Mortar + Spike uplift (20 Nov 2026): the pilot's body through the pilot's row (no `gun_skirt_vest_only`), so the
  // pilot's class of skirt; read 20 Nov on the shipped bytes (310 / 252 / 298 faces, 479.4 / 359.8 / 439.5 cm2): a ratchet.
  // The bearer's re-read on L1 (the lead, 21 Nov 2026: his trunk 7 % broader): the same 298 faces, 445.0 cm2, the skirt
  // widened with the trunk under it
  mortar_team: { mtr_crew0: { faces: 310, cm2: 480 }, mtr_crew1: { faces: 252, cm2: 360 }, mtr_no3: { faces: 298, cm2: 446 } },
  // GH-3164: the same body, man for man the Rifle Squad's counts (read 24 Dec 2026: 241 / 250 / 251 faces, 354.0 / 362.3 /
  // 386.1 cm2), so its ceilings.
  recon_zikit: { zk_spot: { faces: 241, cm2: 355 }, zk_rifle: { faces: 250, cm2: 363 }, zk_radio: { faces: 251, cm2: 387 } },
};

function warmFaces(glb: GlbFile, fig: string): { all: number; faces: number; cm2: number } {
  const tex = readTexture(glb);
  if (!tex) throw new Error('no baked colour texture: the weapon mesh cannot be read by colour');
  let all = 0, faces = 0, m2 = 0;
  const rest = (glb.json.scenes?.[0]?.extras as { rl_rest?: { looseBits?: { toRifle: number } } } | undefined)?.rl_rest;
  for (const m of readRoleMeshes(glb)) {
    if (m.role !== 'weapon') continue;
    const tris = [...trianglesOf(m)];
    for (const t of tris.slice(0, tris.length - (rest?.looseBits?.toRifle ?? 0))) {
      // the carbine's mesh on its own weapon bone: a team's other `weapon` parts (the mortar crew's tube and rounds, which
      // carry the mortar's own olive bake) are not the carbine's skirt
      if (t.bone !== `${fig}_weapon`) continue;
      all += 1;
      const l = triLab(tex, t);
      if (l && l[2] > WARM_MIN_B && l[0] > WARM_MIN_L) { faces += 1; m2 += triAreaM2(t); }
    }
  }
  return { all, faces, cm2: m2 * 1e4 };
}

const skinned = infantryTeams(MESHES, (d) => readdirSync(d)).filter(([, g]) => handsSource(g) === 'meshy');
const rows = skinned.flatMap(([team, glb]) => figureBuilds(glb).map((fig) => [team, fig, glb] as [string, string, GlbFile]));

// GH-2570: reads every skinned Meshy team's GLB; 1.1 s alone, past 2 s in a full `pnpm test`. 60 s gives it the same
// margin as the repo's other whole-tree walks; nothing below asserts on time.
const TREE_WALK_TIMEOUT_MS = 60_000;

describe('the weapon mesh of a skinned Meshy team carries no cloth', { timeout: TREE_WALK_TIMEOUT_MS }, () => {
  it('reads the population it says it reads, and every man has a ceiling', () => {
    expect(rows.map(([t, f]) => `${t}/${f}`).sort()).toEqual([
      'at_team/at_fire', 'at_team/at_spot', 'demo_squad/demo_a', 'demo_squad/demo_b', 'inf_squad/f0', 'inf_squad/f1', 'inf_squad/f2',
      'mortar_team/mtr_crew0', 'mortar_team/mtr_crew1', 'mortar_team/mtr_no3',
      'recon_zikit/zk_radio', 'recon_zikit/zk_rifle', 'recon_zikit/zk_spot', 'yahalom_squad/yah_a', 'yahalom_squad/yah_b',
    ]);
    for (const [team, fig, glb] of rows) {
      expect(CEILING[team]?.[fig], `${team}/${fig}: no ceiling`).toBeDefined();
      expect(warmFaces(glb, fig).all, `${team}/${fig}: weapon triangles read`).toBeGreaterThan(800);
    }
  });

  it.each(rows)('%s %s: warm faces on the weapon at or under its ceiling', (team, fig, glb) => {
    const r = warmFaces(glb, fig);
    const c = CEILING[team][fig];
    expect(r.faces, `${team}/${fig}: ${r.faces} sleeve- or glove-coloured faces on the weapon mesh (${r.cm2.toFixed(1)} cm2), ceiling ${c.faces}`).toBeLessThanOrEqual(c.faces);
    expect(r.cm2, `${team}/${fig}: ${r.cm2.toFixed(1)} cm2 of sleeve- or glove-coloured faces on the weapon mesh, ceiling ${c.cm2}`).toBeLessThanOrEqual(c.cm2);
  });
});

describe('the cloth reading can fail (constructed input)', () => {
  it('the Rifle Squad read against the engineers\' ceiling is red by two orders', () => {
    const squad = skinned.find(([t]) => t === 'inf_squad')![1];
    const r = warmFaces(squad, 'f1');
    expect(r.faces).toBeGreaterThan(100 * CEILING.demo_squad.demo_a.faces);
    expect(r.cm2).toBeGreaterThan(100 * CEILING.demo_squad.demo_a.cm2);
  });
});

/**
 * GH-1905 (the review, 30 Nov 2026): inf_grenadier's leader, `gre1`, carries the shipped kdf_carbine part, which is
 * the Rifle Squad's own carbine crop (`export_kdf_carbine_part.py`). The team carries no `rl_hands` (it is not a
 * hands-pass team), so the rows above never read it. Read on the re-import's bytes: 95 warm faces of 380, 1,226.6 cm2
 * (the carbine's olive patches, its Meshy bake; the file before GH-1905 read 0, its weapon black). A ratchet, not a
 * pass: the next change to the carbine's texels or UVs moves it.
 * Falsified: the Rifle Squad's f1 (250 warm faces) read against this ceiling, below.
 */
const GRENADIER_LEADER = { faces: 95, cm2: 1227 };
describe("inf_grenadier's leader's carbine (GH-1905)", () => {
  const glb = readGlb(`${MESHES}inf_grenadier.glb`);
  it(`gre1: warm faces on his carbine at or under ${GRENADIER_LEADER.faces} faces / ${GRENADIER_LEADER.cm2} cm2`, () => {
    const r = warmFaces(glb, 'gre1');
    expect(r.all, 'gre1: carbine triangles read').toBe(380);
    expect(r.faces, `gre1: ${r.faces} warm faces (${r.cm2.toFixed(1)} cm2)`).toBeLessThanOrEqual(GRENADIER_LEADER.faces);
    expect(r.cm2, `gre1: ${r.cm2.toFixed(1)} cm2 of warm faces`).toBeLessThanOrEqual(GRENADIER_LEADER.cm2);
  });
  it("the Rifle Squad's f1 read against the leader's ceiling is red", () => {
    const squad = skinned.find(([t]) => t === 'inf_squad')![1];
    expect(warmFaces(squad, 'f1').faces).toBeGreaterThan(GRENADIER_LEADER.faces);
  });
});
