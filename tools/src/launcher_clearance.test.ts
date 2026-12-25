// A held launcher must not pass through the man holding it.
//
// PR #325 found at_team's Spike running through its kneeling gunner's head,
// neck and chest; the same defect sat on rpg_team, manpad_team and
// recoilless_team (`import_meshy_crew_team.py`), 520-1140 weapon samples
// inside the holder in every clip -- and every gate in the tree was green,
// because none of them asks the weapon and the body the same question. This
// one does, on the exported bytes, through every clip's own skinning
// (`measureHeldWeaponInBody`). Both exporters now seat the tube on the
// shoulder beside the head (`_shoulder_launcher`, `_seat_launcher`); the
// count is 0 in every clip on all four, and this is what keeps it there.
//
// Falsified (2026-10-01) by pointing `MESHES` at the four pre-fix GLBs: 11
// of 11 drawn-clip tests red -- samples inside (idle / fire / move) at_team
// 260 / 266 / 260, rpg_team 457 / 470 / 551, manpad_team 233 / 241 / 267,
// recoilless_team 342 / 342 (its `move` scales the kneeling gunner and the
// tube out). Lower than the Blender census's 520-1140 because this samples
// edges at 2 cm, not 1, over 9 instants. ~2.5 s for all fifteen.
//
// Speed (GH-344): the winding-number test was O(samples x body triangles),
// 26.5 s CPU for this file locally. It is a Barnes-Hut tree now
// (`windingInside`, `mesh_gait.ts`): far triangle groups contribute a
// far-field term with a conservative error bound, and a sample whose
// estimate lies within that bound of the 0.5 threshold is redone exactly, so
// the VERDICT is the exact one. Re-proved on the same pre-fix GLBs: identical
// counts (260/266/260, 457/470/551, 233/241/267, 342/342, yah 86/86/89/88/79)
// and zero verdict mismatches against the exact sum on every sample.
//
// CI (GH-344, 2026-10-04): the gates job read this file at 12.2 s and
// `launcher_arms` at 2.5 s (run 37152144304; ~3.1 s / ~1.0 s locally). The
// traversal is closure- and allocation-free now, `measureArmInBody` uses the
// same tree, and `readGlb`/`readAccessor` are memoised per path. ~2.0 s here
// (was ~3.1); verdicts re-proved on the same pre-fix GLBs, counts identical.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { magazinePiece, measureHeldWeaponInBody, measureMountedPartInBody, readGlb, type HeldWeaponClearance } from './mesh_gait';
import { REST_IO } from './meshes/death-rest-pass';
import { withoutLiner } from './meshes/liner-pass';

const MESHES = fileURLToPath(new URL('../../art/meshes/', import.meta.url));

/**
 * THE LINED TEAMS (GH-3105). `liner:meshes` closes the Grenadiers' and the Mortar Team's trunks with faces inside the man. Every limit
 * below was set on the open shell, so these two are read WITHOUT the lining: the shipped file with its added faces taken off, which
 * `liner-pass.test.ts` proves is the man byte for byte. The lining also turns cloth over, which cancels a face in the winding count, so
 * a lined reading can come out LOW as well as high. Where it is over a row's limit, `LINED_CEILING` holds it too.
 */
const UNLINED_DIR = mkdtempSync(join(tmpdir(), 'rl-unlined-'));
const unlined = async (file: string): Promise<string> => {
  const io = REST_IO();
  const doc = await io.readBinary(new Uint8Array(readFileSync(`${MESHES}${file}`)));
  withoutLiner(doc);
  const path = join(UNLINED_DIR, file);
  writeFileSync(path, await io.writeBinary(doc));
  return path;
};
const MORTAR_UNLINED = await unlined('mortar_team.glb');
const GRENADIER_UNLINED = await unlined('inf_grenadier.glb');
afterAll(() => rmSync(UNLINED_DIR, { recursive: true, force: true }));

/** file -> the figure holding the launcher, and the clips it is drawn in. */
const HOLDERS: readonly (readonly [string, string, readonly string[]])[] = [
  // `moveFire` (2026-10-05): the walker's legs under `fire`'s arms.
  // (at_team left on 22 Dec 2026, GH-2955: its launcher is no longer `at_fire_weapon`, which is now the gunner's slung
  //  carbine and is drawn when he falls; the code-built Spike and its tripod are held below, in MOUNTED)
  ['rpg_team.glb', 'rpg_fire', ['idle', 'fire', 'move', 'moveFire']],
  ['manpad_team.glb', 'mpd_fire', ['idle', 'fire', 'move', 'moveFire']],
  // The kneeling gunner walks on a D6 walker that carries nothing; the
  // kneeler and his tube are scaled out of `move`.
  ['recoilless_team.glb', 'rcl_fire', ['idle', 'fire']],
];

describe('a held launcher stays out of its holder', () => {
  for (const [file, figure, clips] of HOLDERS) {
    for (const clip of clips) {
      it(`${file} ${clip}: no ${figure} launcher sample inside his head, neck or torso`, () => {
        const path = `${MESHES}${file}`;
        expect(existsSync(path), path).toBe(true);
        const r = measureHeldWeaponInBody(path, clip, figure);
        // Not a vacuous pass: the weapon was drawn, and sampled densely.
        expect(r.instants, `${file} ${clip}: instants with the weapon drawn`).toBeGreaterThan(0);
        expect(r.samples, `${file} ${clip}: weapon samples`).toBeGreaterThan(500);
        expect(r.worstInside, `${file} ${clip}: samples inside ${figure}`).toBe(0);
      });
    }
    it(`${file}: the launcher is scaled out with its holder in down/wreck`, () => {
      for (const clip of ['down', 'wreck']) {
        expect(measureHeldWeaponInBody(`${MESHES}${file}`, clip, figure).instants, `${file} ${clip}`).toBe(0);
      }
    });
  }
});

/**
 * B7 review (2026-10-01): the same defect class on parts that are not held.
 * yahalom_squad's square packs (`webbing` on each man's `spine`) sat at
 * `teams._yah_pack`'s kit position, 0.18 m behind a kit figure's axis, which
 * on a Meshy torso (back at x -0.25) ran each box through the chest -- in
 * every clip, `work` included. And mortar_team's tube and bipod (`prop`,
 * shared) must stay out of all three crewmen. Falsified by pointing `MESHES`
 * at the pre-fix GLBs (the first B7 commits): yah_a 86 / 86 / 89 samples
 * inside on idle / fire / move, yah_b 86 / 88 / 89, the work kneeler yah_ak
 * 79 -- all red; the mortar read 0 on both GLBs (its placement was never
 * the defect there; the shards were the cut, see `_bisect_source`).
 */
const MOUNTED: readonly (readonly [string, string, readonly string[], readonly string[], string, RegExp])[] = [
  // file, label, clips, roles, mount joint, body joints
  // GH-2955 (22 Dec 2026): the code-built Spike (canister and CLU on `at_fire_spike`), and its tripod's three fixed
  // legs, against both men's heads, necks and torsos (a held launcher's rule, above; the hands and forearms are
  // `at_team_refit.test.ts` (b)'s, to zero): on the gunner's shoulder as he stands, walks and huddles, and on its tripod in
  // front of him as he kneels and fires.
  ...(['spike', 'leg_a', 'leg_b', 'leg_c'] as const).map((b) =>
    ['at_team.glb', `the Spike's ${b} vs both men`, ['idle', 'move', 'moveFire', 'pinned', 'kneel', 'fire'], ['launcher'], `at_fire_${b}`, /^at_(fire|spot)_(head|neck|spine|pelvis)$/] as const),
  // (yahalom_squad's three rows left on 17 Nov 2026, GH-826 unit "Yahalom": the box packs and the kneeling twin are gone.
  // The assault packs that replaced them are held below, `YAHALOM_GEAR`, where the frozen rigid file's boxes are still read.)
  // The Mortar + Spike uplift (20 Nov 2026): the raised 60 mm mortar (`motion/mortar-crew.ts`). The gunner's fists close on
  // the crank and the tube at the collar by design, so his forearms and hands are out of the body set (mortar_crew's
  // rule); in `fire` the assistant gunner's fists hang the round over the muzzle, so his hands are out of it there too.
  // Read before excluding them: the gunner's hands 30-36 samples, his forearms 6-14 (fire, pinned); the loader's hands 40
  // (fire). His legs read 0 since he kneels with his feet to the front (`SEAT_TWIST_DEG`): 228-234 when they faced the tube.
  ['mortar_team.glb', 'the mortar vs its crew', ['idle', 'pinned'], ['weapon', 'metal'], 'prop', /^mtr_(crew1_|no3_|crew0_(?!forearm|hand))/],
  ['mortar_team.glb', 'the mortar vs its crew, the round going in', ['fire'], ['weapon', 'metal'], 'prop', /^mtr_(crew1_(?!hand)|no3_|crew0_(?!forearm|hand))/],
  // A3.1 stage 2 (2026-10-05): the Meshy ATGM post's four splayed legs reach
  // further than kit's three; at kit's own anchor 8 samples sat inside a
  // kneeling crewman, so the importer slides the mount forward until clear.
  // Unit polish (14 Oct): the gunner sits ON the gun now, his eye at the
  // sight and his hands closed on the grips (`crew_on_gun.test.ts` holds
  // them there), so the post is held out of everything of his but his two
  // forearms -- a hand on a grip touches it by design (3 samples). Measured
  // before excluding them: head/neck 397 and torso 60 in `pinned` when the
  // huddle folded him into the tube (`crew-fire.ts`'s applyCrewPinned).
  ['atgm_cell.glb', 'the ATGM post vs its crew', ['idle', 'fire', 'pinned'], ['launcher'], 'prop', /^atgm_crew(1_|0_(?!forearm))/],
  // Unit polish (14 Oct): the raised B8 mortar grafted in (`mortar-graft.ts`),
  // slid from kit's x 0.22 until clear of both kneelers (94 samples inside at
  // 0.22, 0 at +0.24) plus 0.05; the gunner's inboard hand closes on the
  // handwheel (15 samples), so his forearms are out of the body set.
  ['mortar_crew.glb', 'the raised mortar vs its crew', ['idle', 'fire', 'pinned'], ['weapon'], 'prop', /^emtr_crew(1_|0_(?!forearm))/],
  // GH-709 Phase 7 (22 Oct): the Zaron launcher (`weapon`) and the fire-control
  // case and cable (`metal`), all on `prop`, against the whole crew; the
  // gunner's hands close on the case's grips by design (crew-fire.ts, seat
  // "console"), so his forearms are out of the body set, as the ATGM gunner's.
  ['at_nlos_team.glb', 'the launcher and fire-control case vs the crew', ['idle', 'fire', 'pinned'], ['weapon', 'metal'], 'prop', /^nl_(load|lead|gun_(?!forearm))/],
];

describe('a mounted kit part stays out of the body it rides', () => {
  for (const [file, label, clips, roles, joint, body] of MOUNTED) {
    for (const clip of clips) {
      it(`${file} ${clip}: ${label} -- no sample inside`, () => {
        const r = measureMountedPartInBody(`${MESHES}${file}`, clip, {
          roles,
          joint,
          bodyJoint: (name) => body.test(name),
        });
        expect(r.instants, `${file} ${clip}: instants with the part drawn`).toBeGreaterThan(0);
        expect(r.samples, `${file} ${clip}: part samples`).toBeGreaterThan(100);
        expect(r.worstInside, `${file} ${clip}: samples inside`).toBe(0);
      }, 120_000); // the B7 mortar's 2,432 samples against three crewmen read ~10 s; the raised 60 mm mortar (6,347) against
      // three skinned men reads 26-28 s alone, and timed out at 30 s under the full suite (20 Nov 2026)
    }
  }
});

/**
 * The 60 mm Mortar Team, round 2 of the Opus infantry review (20 Nov 2026): what the round-1 review found inside a body in a
 * LIVING clip, and no row read. Literals, per man and clip, all 0.
 *
 *   B1  each man's carbine (`mtr_X_weapon`: front-hung on its sling in the kneeling clips, held at low ready on the walk,
 *       the bearer's in his hands in the huddle) against his own legs (thigh, shin, pelvis, hip);
 *   B2  each loader's round (`mtr_crew1_round`, `mtr_no3_round`) against his own head, neck, spine and upper arms in
 *       `fire`, and the carried tube (`mtr_crew0_tube`) against the gunner's head and neck on the walk;
 *   F4  the deployed mortar against all three men in `wreck` (the corpse that stays on the map).
 *
 * Falsified on the round-1 bytes (fd12619be), 9 instants: carbine in legs crew0 idle 798 / fire 1,557 / pinned
 * 1,412, crew1 fire 164 / pinned 104, no3 idle 523 / fire 1,038 / pinned 2,594 (move, moveFire and crew1 idle 0); rounds
 * 1,008 (crew1) and 553 (no3); tube in head/neck 8 / 8; the mortar in the wreck 98 (and fall 161, down 213, not held).
 */
// The two rounds move fast (the hand-off, the swing round the loader): read at every key of `fire` (49), not 9 instants --
// at 9 the bearer's round read 0 while it stood in his head at 1.233 and 1.267 s (70 and 106 samples), between them.
// The loader's row is a NAMED CEILING: his next round touches his firing upper arm at one key as his fist lands on its
// boom (16 samples at 1.433 s), for the lead; the demotion row below goes red when it reads 0.
const MORTAR_ROUND_KEYS = 49;
export const MORTAR_LOADER_ROUND_CEILING = 16;
// The carbines (round 2's R2-B1): against the owner's WHOLE body but his hands and forearms (which hold it), at every key,
// at most MORTAR_CARBINE_RESIDUE samples: the open-chest band (the welded shell has no chest under its fused gun, so a
// carbine at its sculpted place reads 30-69 against the trunk; round 2's clear carbines 0-46). Round 2's rows read the legs
// alone, and the swing that cleared them drove the stocks into the chests unseen. Falsified on the L1 bytes (29f376bd9),
// 49 instants: crew0 pinned 5,002, crew1 fire 1,045 / pinned 2,036 / idle 73, no3 idle 763 / fire 2,603 / pinned 5,005 --
// red; the carried tube against the gunner's head, neck, spine and upper arms 219 -- red.
const MORTAR_CARBINE_KEYS = 49;
export const MORTAR_CARBINE_RESIDUE = 50;
/**
 * NAMED CEILINGS over the residue, read on these bytes at 49 instants (for the lead and the review):
 *  - the loader in `fire`, 219 (round 3: 356, one key at 0.067 s as both his fists lift the round from his chest to the
 *    muzzle, his firing upper arm through the stock of his slung carbine; round 4's closed least-miss track over the whole
 *    clip, `bestTrack`, turns the carbine early and reads 219);
 *  - `move` and `moveFire`, 111 / 179: the carbine at the low ready on the walk is the generic hold pass's, the Rifle Squad's own. The same instrument reads the Rifle Squad's shipped
 *    carbines at 438-634 on the walk and 352-555 in idle (inf_squad f0-f2), so the walk is that pass's, not this team's.
 *
 * All of them read the carbine WITHOUT its magazine, which hung on the man until GH-3112 and was no part of it when these were
 * set. (The gunner's walk had 75. It read 63 with the magazine counted as his body, 32 now that it is not, so it is held to the
 * residue.) The magazine has a count of its own below.
 */
const MORTAR_CARBINE_CEILING: Readonly<Record<string, number>> = {
  'mtr_crew1 fire': 219,
  'mtr_crew1 move': 111, 'mtr_crew1 moveFire': 111,
  'mtr_no3 move': 179, 'mtr_no3 moveFire': 179,
};
/**
 * A KNOWN DEBT (GH-3112): the magazine by itself, samples inside his body at the worst of 49 instants, as read on the bytes that
 * gave it back. No bone moved: the same carbine in the same place now has its magazine on, and it stands in his right thigh, 4.1 cm
 * deep in the loader's idle and 5.4 cm in his fire, 2.9 cm on the gunner's walk and 1.8 cm on the loader's. To clear it the
 * carbine has to turn or hang further out. A row not named here holds none; each number may only go down.
 *
 * Seen red (24 Dec 2026, the loader's idle): his magazine 3 cm deeper, 415 with the carbine still at 27; the whole carbine moved the
 * same 3 cm, 120 against its 50; the magazine's faces gone, refused.
 */
const MORTAR_MAGAZINE_DEBT: Readonly<Record<string, number>> = {
  'mtr_crew1 idle': 390, 'mtr_crew1 fire': 334,
  'mtr_crew0 move': 146, 'mtr_crew0 moveFire': 146,
  'mtr_crew1 move': 48, 'mtr_crew1 moveFire': 48,
  'mtr_no3 move': 62, 'mtr_no3 moveFire': 62,
};
const MORTAR_CLIPS = ['idle', 'fire', 'pinned', 'move', 'moveFire'] as const;
const mortarMan = (f: string): RegExp => new RegExp(`^${f}_(?!hand|forearm|weapon|round|tube|plate|bag)`);
const MORTAR_TEAM_ROWS: readonly (readonly [string, readonly string[], string, RegExp, number?, number?])[] = [
  ...(['mtr_crew0', 'mtr_crew1', 'mtr_no3'] as const).flatMap((f) => MORTAR_CLIPS.map((c) =>
    [`${f}'s carbine vs his body`, [c], `${f}_weapon`, mortarMan(f),
      MORTAR_CARBINE_KEYS, MORTAR_CARBINE_CEILING[`${f} ${c}`] ?? MORTAR_CARBINE_RESIDUE] as const)),
  ['the loader\'s round vs his trunk', ['fire'], 'mtr_crew1_round', /^mtr_crew1_(head|neck|spine|upperarm)/, MORTAR_ROUND_KEYS, MORTAR_LOADER_ROUND_CEILING],
  ['the bearer\'s round vs his trunk', ['fire'], 'mtr_no3_round', /^mtr_no3_(head|neck|spine|upperarm)/, MORTAR_ROUND_KEYS],
  ['the carried tube vs the gunner\'s head, neck, trunk and arms', ['move', 'moveFire'], 'mtr_crew0_tube', /^mtr_crew0_(head|neck|spine|upperarm_[LR])$/],
  ['the mortar vs the dead crew', ['wreck'], 'prop', /^mtr_(crew0|crew1|no3)_(?!.*_(weapon|round|tube|plate|bag)$)/],
];

/** One reading, kept: a carbine's row and its magazine's are two counts of the same one (49 instants cost seconds each). */
const mortarReads = new Map<string, HeldWeaponClearance>();
const mortarRead = (clip: string, joint: string, body: RegExp, samples?: number): HeldWeaponClearance => {
  const key = `${clip} ${joint} ${body.source} ${samples}`;
  const had = mortarReads.get(key) ?? measureMountedPartInBody(MORTAR_UNLINED, clip, {
    roles: ['weapon', 'metal'], joint, bodyJoint: (n) => body.test(n), samples, magazineApart: joint.endsWith('_weapon'),
  });
  mortarReads.set(key, had);
  return had;
};

describe('a rifle\'s magazine is found by its part', () => {
  /** A closed strip `long` m long at `y`, its faces on vertices of their own (as the files' are). */
  const strip = (long: number, y: number, steps: number): number[][][] => Array.from({ length: steps }, (_, i) => {
    const [a, b] = [i, i + 1].map((k) => (long * k) / steps);
    return [[[a, y, 0], [b, y, 0], [a, y, 0.01]], [[b, y, 0], [b, y, 0.01], [a, y, 0.01]]];
  }).flat();
  const find = (...parts: number[][][][]): number[] | null => {
    const at = parts.flat(2);
    const its = magazinePiece((v) => at[v], Array.from({ length: at.length / 3 }, (_, i) => [i * 3, i * 3 + 1, i * 3 + 2]));
    return its && [...its].sort((a, b) => a - b);
  };
  const [rifle, magazine, sight] = [strip(0.8, 0, 40), strip(0.2, -0.1, 10), strip(0.1, 0.1, 12)];

  it('the one other piece of 15 cm or more, wherever it stands in the file', () => {
    const count = magazine.length * 3;
    expect(find(rifle, magazine, sight)).toEqual(Array.from({ length: count }, (_, i) => rifle.length * 3 + i));
    expect(find(magazine, sight, rifle)).toEqual(Array.from({ length: count }, (_, i) => i));
  });
  it('none, and two, are not one', () => {
    expect(find(rifle, sight)).toBeNull();
    expect(find(rifle)).toBeNull();
    expect(find(rifle, magazine, strip(0.2, -0.3, 10))).toBeNull();
  });
  it('a rifle that is not one piece and its magazine (a Grenadier\'s, built of 29) is refused, not read', () => {
    expect(() => measureMountedPartInBody(`${MESHES}inf_grenadier.glb`, 'idle', { roles: ['weapon', 'metal'], joint: 'gre0_weapon', bodyJoint: (n) => /^gre0_spine$/.test(n), samples: 2, magazineApart: true }))
      .toThrow('no magazine hangs on gre0_weapon');
  });
});

describe('the Mortar Team\'s carbines, rounds, carried tube and wrecked mortar stay out of the men', () => {
  for (const [label, clips, joint, body, samples, ceiling] of MORTAR_TEAM_ROWS) {
    for (const clip of clips) {
      it(`mortar_team.glb ${clip}: ${label} -- ${ceiling ? `at most ${ceiling} samples` : 'no sample'} inside`, () => {
        const r = mortarRead(clip, joint, body, samples);
        expect(r.instants, `${clip}: instants with the part drawn`).toBeGreaterThan(0);
        expect(r.samples, `${clip}: part samples`).toBeGreaterThan(100);
        expect(r.worstInside, `${clip}: ${label}: samples inside`).toBeLessThanOrEqual(ceiling ?? 0);
        // the ceiling's demotion: when the loader's round reads 0, delete MORTAR_LOADER_ROUND_CEILING
        if (ceiling === MORTAR_LOADER_ROUND_CEILING) expect(r.worstInside, `${label}: reads 0 now -- delete its ceiling`).toBeGreaterThan(0);
        // a carbine's named ceiling is demoted when it reads within the residue (round 3 of the review): delete it then
        if (ceiling !== undefined && ceiling > MORTAR_CARBINE_RESIDUE && joint.endsWith('_weapon')) {
          expect(r.worstInside, `${clip}: ${label}: reads within the residue now -- delete its MORTAR_CARBINE_CEILING`).toBeGreaterThan(MORTAR_CARBINE_RESIDUE);
        }
      }, 120_000);
    }
  }

  for (const f of ['mtr_crew0', 'mtr_crew1', 'mtr_no3']) {
    for (const clip of MORTAR_CLIPS) {
      const debt = MORTAR_MAGAZINE_DEBT[`${f} ${clip}`] ?? 0;
      it(`mortar_team.glb ${clip}: ${f}'s magazine vs his body -- at most ${debt} samples inside`, () => {
        const r = mortarRead(clip, `${f}_weapon`, mortarMan(f), MORTAR_CARBINE_KEYS).magazine!;
        expect(r.instants, `${clip}: instants with it drawn`).toBeGreaterThan(0);
        expect(r.samples, `${clip}: samples on it`).toBeGreaterThan(400);
        expect(r.worstInside, `${clip}: samples inside`).toBeLessThanOrEqual(debt);
        if (debt > 0) expect(r.worstInside, `${f} ${clip}: reads 0 now -- delete its MORTAR_MAGAZINE_DEBT`).toBeGreaterThan(0);
      }, 120_000);
    }
  }
});

/**
 * GH-1905 (the review, 30 Nov 2026): inf_grenadier's leader, `gre1`, on the re-import's GH-826 carbine, against his trunk
 * (head, neck, spine, pelvis), every clip he holds it in. Read on the shipped bytes, in samples (`measureMountedPartInBody`):
 * idle 399, move 672, fire 232, moveFire 280, kneel 201, pinned 187 (the file before GH-1905, the pre-GH-826 carbine:
 * 344 / 582 / 155 / 169 / 164 / 145; the Rifle Squad's f1 on the same carbine: 301 / 360 / 1,607 / 1,621 / 1,495 / 1,498).
 * Ceilings, not passes: a ratchet on the reshaped grip's contact with his carrier.
 * Falsified: the Rifle Squad's f1 read against these ceilings, below (fire 1,607 against 232).
 */
const GRENADIER_LEADER_TRUNK: Readonly<Record<string, number>> = { idle: 399, move: 672, fire: 232, moveFire: 280, kneel: 201, pinned: 187 };
const trunkRead = (path: string, fig: string, clip: string) => measureMountedPartInBody(path, clip, {
  roles: ['weapon'], joint: `${fig}_weapon`, bodyJoint: (n) => new RegExp(`^${fig}_(head|neck|spine|pelvis)$`).test(n),
});
describe("inf_grenadier's leader's carbine against his trunk (GH-1905)", () => {
  for (const [clip, ceiling] of Object.entries(GRENADIER_LEADER_TRUNK)) {
    it(`inf_grenadier.glb ${clip}: at most ${ceiling} carbine samples inside gre1's trunk`, () => {
      const r = trunkRead(GRENADIER_UNLINED, 'gre1', clip);
      expect(r.samples, `${clip}: carbine samples`).toBeGreaterThan(2000);
      expect(r.worstInside, `${clip}: samples inside`).toBeLessThanOrEqual(ceiling);
    }, 60_000);
  }
  it("the Rifle Squad's f1 read against the leader's fire ceiling is red", () => {
    expect(trunkRead(`${MESHES}inf_squad.glb`, 'f1', 'fire').worstInside).toBeGreaterThan(GRENADIER_LEADER_TRUNK.fire);
  }, 60_000);
});

/**
 * THE SAME COUNTS WITH THE LINING IN (GH-3105, the factory manager's ruling of 25 Dec 2026), on the file as it ships, for the rows it takes
 * over their limit. Each carbine was already sunk in the open chest, where nothing could count it; the lining closed the chest round it.
 * A ceiling may only go down, and one within the row's own limit must be deleted.
 *
 * Seen red (25 Dec 2026): the lined rows read against their ordinary limits, crew0 walking 141 against 50, crew1 133 against 111, the
 * Grenadiers' leader pinned 199 against 187; the unlined file read against a ceiling, 32 against its limit of 50, asks for the row's deletion.
 */
const LINED_CEILING: readonly (readonly [string, string, string, number, number])[] = [
  // file, man, clip, the ceiling with the lining in, the row's own limit
  ['mortar_team.glb', 'mtr_crew0', 'move', 141, MORTAR_CARBINE_RESIDUE],
  ['mortar_team.glb', 'mtr_crew0', 'moveFire', 141, MORTAR_CARBINE_RESIDUE],
  ['mortar_team.glb', 'mtr_crew1', 'move', 133, 111],
  ['mortar_team.glb', 'mtr_crew1', 'moveFire', 133, 111],
  ['inf_grenadier.glb', 'gre1', 'pinned', 199, GRENADIER_LEADER_TRUNK.pinned],
];
describe('a carbine count the lining takes over its limit stays at or under its ceiling (GH-3105)', () => {
  for (const [file, fig, clip, ceiling, limit] of LINED_CEILING) {
    it(`${file} ${clip}: at most ${ceiling} carbine samples inside ${fig} with his lining`, () => {
      const r = file === 'inf_grenadier.glb' ? trunkRead(`${MESHES}${file}`, fig, clip) : measureMountedPartInBody(`${MESHES}${file}`, clip, {
        roles: ['weapon', 'metal'], joint: `${fig}_weapon`, bodyJoint: (n) => mortarMan(fig).test(n), samples: MORTAR_CARBINE_KEYS, magazineApart: true,
      });
      expect(r.worstInside, `${clip}: samples inside`).toBeLessThanOrEqual(ceiling);
      expect(r.worstInside, `${fig} ${clip}: within ${limit} with the lining in -- delete its LINED_CEILING row`).toBeGreaterThan(limit);
    }, 120_000);
  }
});

/**
 * The Yahalom Engineers' base gear (GH-826 unit "Yahalom", 17 Nov 2026): an assault pack on each man's spine, with its
 * back pad and shoulder straps, and the stowed detector on the leader's (`tools/units/yahalom_gear.py`; role `webbing`).
 * Read against the BARE figure (the upgrade kit's own nodes are left out: the pack is worn over the carrier, and the kit
 * against the body is `inf_kit_clash.py`'s census), over the same trunk as the rows above.
 *
 * The bag and its conforming back are out of the trunk in every clip. The SHOULDER STRAPS are rigid on the spine and lie
 * over a shoulder, a collar and a neck that move under them.
 *
 * Round 2 (17 Nov 2026, the lead's ruling "Approve all" on the round-1 review's size table): a 0.40 m pack seated over the
 * bare back and the kit's back plate, and 60 x 12 mm straps CONFORMED to the shoulder, whose clearance is ruled as "the
 * smallest value that keeps idle and move at 0". That is these rows' idle and move: the sweep that read it is in
 * `tools/units/yahalom_gear.py` beside the literal (27 mm; at 26 mm yah_b's move reads 2, at 16 mm, round 1's, yah_a's idle
 * reads 2 and yah_b's move 8).
 * `kneel` and `pinned` are held now (the review, section 6: "kneel and pinned have no row"): 0 on both men.
 * NAMED, for the lead (not ruled on as numbers): a ceiling per man and clip where the shipped bytes read over 0: yah_b's
 * moveFire and both men's `work` (the head looks down at the charge and the collar comes up under the straps' inner edge).
 * Round 1's rows, for the record (a flat 50 x 8 strap 16 mm over the highest point under it): fire 0 / 2, moveFire 7 / 21,
 * work 64 / 34. (Not held here: kneelIn and kneelOut, 0.2 s transitions: 148 / 109 and 149 / 114 samples.)
 *
 * Falsified (17 Nov 2026) on a build with the strap's `clear` at 0 (nothing else moved): every row red, yah_b's `move`
 * among them, which round 1's 4 mm mutation left at 0 (idle 155 / 153, move 127 / 113, kneel 83 / 104, pinned 128 / 156).
 * The round-1 bytes are NOT a failing input of the new kneel and pinned rows (they read 0 and 4 there against 0 and 0:
 * one red, yah_b's pinned).
 */
const YAHALOM_GEAR: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  yah_a: { idle: 0, move: 0, fire: 0, moveFire: 0, kneel: 0, pinned: 0, work: 57 },
  yah_b: { idle: 0, move: 0, fire: 0, moveFire: 8, kneel: 0, pinned: 0, work: 25 },
};

describe('the Yahalom Engineers\' pack and stowed detector stay out of the man who wears them', () => {
  const file = `${MESHES}yahalom_squad.glb`;
  const read = (path: string, fig: string, clip: string, joint = `${fig}_spine`) =>
    measureMountedPartInBody(path, clip, {
      roles: ['webbing'],
      joint,
      bodyJoint: (name) => new RegExp(`^${fig}_(head|neck|spine|pelvis)$`).test(name),
      bodyRole: (role) => !role.startsWith('kit_'),
    });
  for (const [fig, clips] of Object.entries(YAHALOM_GEAR)) {
    for (const [clip, ceiling] of Object.entries(clips)) {
      it(`yahalom_squad.glb ${clip}: ${fig}'s gear -- ${ceiling === 0 ? 'no sample inside' : `at most ${ceiling} samples inside (the straps on the collar, named)`}`, () => {
        const r = read(file, fig, clip);
        expect(r.instants, `${clip}: instants with the gear drawn`).toBeGreaterThan(0);
        expect(r.samples, `${clip}: gear samples (a pack, its pad and straps${fig === 'yah_a' ? ', the detector' : ''})`).toBeGreaterThan(fig === 'yah_a' ? 7500 : 5000);
        expect(r.worstInside, `${clip}: samples inside ${fig}'s trunk`).toBeLessThanOrEqual(ceiling);
      }, 30_000);
    }
  }
  it('the reading is not blind on this file: the kneel transition, which no row holds, reads over every ceiling here', () => {
    // (measured 17 Nov, round 2: 148 and 109 samples in kneelIn; a reading of 0 there would mean the instrument sees no strap at all)
    for (const fig of Object.keys(YAHALOM_GEAR)) {
      expect(read(file, fig, 'kneelIn').worstInside).toBeGreaterThan(Math.max(...Object.values(YAHALOM_GEAR[fig])));
    }
  });
  it('the frozen rigid file\'s box packs are still read by the same instrument (the rows this block replaced)', () => {
    const rigid = fileURLToPath(new URL('./fixtures/yahalom_squad_rigid_7dae29e2f.glb', import.meta.url));
    for (const [fig, clip] of [['yah_a', 'idle'], ['yah_b', 'idle'], ['yah_ak', 'work']] as const) {
      const r = read(rigid, fig, clip);
      expect(r.samples, `${fig} ${clip}`).toBeGreaterThan(100);
      expect(r.worstInside, `${fig} ${clip}`).toBe(0);
    }
  });
});

/**
 * breach_team's breaching pole is GONE (the lead, 7 Oct: "the gray tube is
 * misplaced ... maybe you can completely remove it"). `kit.breach_pole` was
 * written for a kit figure, "slung across the back"; on the Meshy cover man
 * (`import_meshy_crew_team.py`, B5) it stood on his centre line instead, a
 * 1.2 m `charge` rod with its block tip at his face, read in the game as a
 * grey slab from his helmet to his groin. Measured through
 * `measureMountedPartInBody` on the last file that carried it (79e528c4):
 * 929-953 of 1,748-1,756 pole samples inside brc_cover's head, neck, spine
 * or pelvis in idle, fire, move and moveFire -- more than half the rod ran
 * through him. No MOUNTED row can hold it, since the part no longer exists;
 * what the file carries is pinned instead, by role, so the rod (the team's
 * only `charge`) cannot come back through a re-export unnoticed.
 */
describe('breach_team carries no breaching pole', () => {
  it('ships exactly the shield, the carbines and the two men -- no `charge` role', () => {
    const glb = readGlb(`${MESHES}breach_team.glb`);
    const meshes = glb.json.meshes ?? [];
    const roles = (glb.json.nodes ?? [])
      .filter((n) => n.mesh !== undefined)
      .map((n) => n.name ?? meshes[n.mesh as number]?.name ?? '');
    expect(roles.sort()).toEqual(['boot', 'face', 'metal', 'uniform', 'weapon']);
  });
});
