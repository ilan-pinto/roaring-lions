/**
 * G3 -- each hand closed on its declared object, in every clip (GH-746 follow-up, the 1 Nov infantry audit).
 *
 * For each figure and each living clip, each hand has a DECLARED object (a literal manifest below), is a closed modelled
 * hand (the hands pass wrote it a pose: `extras.rl_hands.stations` names the grip and the support station), and has at
 * least 20% of its palm-side surface within 8 mm of that object, by area, at every sampled instant (30 Hz; the Rifle
 * Squad's own grip gate, `mesh_grip.test.ts`, samples at 60 and 120).
 *
 * Why it exists. The grip gates measured millimetres to a station for the hands a file HAS. An open claw 2 cm from a rifle
 * passes a distance band; an empty claw beside a mortar passes because there is no station to be off. "Holding" was a
 * proxy (the audit's root cause 6). Here a hand either exists as a closed assembly and closes on the declared object, or
 * the team is a named exemption.
 *
 * Scope, stated: the contact is `measureGrip`'s (palm-side area within 8 mm of the WEAPON cloud), so the only declared
 * object it can read is `weapon`; a team item (a mortar round, a litter handle, a shield) needs the object cloud extended
 * when its hands land. The test therefore REFUSES a team that has hands but no measurement route (see the last test of the
 * census block) rather than passing it. NOT done: "the object lies between the thumb and the fingers".
 *
 * Every team whose hands are still open claws is a named exemption with a demotion assertion.
 */
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readGlb, type GlbFile } from './mesh_gait';
import { figureBuilds, infantryTeams, isTwin } from './mesh_figures';
import { hasClosedHands, lowestContact, lowestObjectContact } from './mesh_hand_gates';

const MESHES = fileURLToPath(new URL('../../art/meshes/', import.meta.url));

/** Palm-side surface within 8 mm of the object, by area (the audit's 20%; the Rifle Squad's own gate holds 25%). */
const CONTACT_MIN = 0.2;
const CLIPS = ['idle', 'move', 'fire', 'moveFire', 'kneel', 'kneelIn', 'kneelOut', 'pinned'] as const;

/**
 * The manifest: who holds what, both hands, every clip in `CLIPS`. Literals. A figure with no entry holds nothing, and a
 * team with no entry at all must be in `HOLD_EXEMPT`.
 */
const HOLDS: Readonly<Record<string, { figures: readonly string[]; object: 'weapon' }>> = {
  inf_squad: { figures: ['f0', 'f1', 'f2'], object: 'weapon' },
  // GH-826 unit 1 (13 Nov 2026): one skinned Meshy body in two scalings, both fists closed on Meshy's own carbine
  demo_squad: { figures: ['demo_a', 'demo_b'], object: 'weapon' },
  // GH-826 unit "Yahalom" (17 Nov 2026): the same body in two scalings of its own, both men's fists closed on its carbine
  yahalom_squad: { figures: ['yah_a', 'yah_b'], object: 'weapon' },
};

/**
 * NAMED ITEM: the Combat Engineers' contact, read against the GUN ALONE (GH-826 unit 1, 13 Nov 2026).
 *
 * What the contact reads on a fused (Meshy) figure. The importer sends the faces along the gun's line with the body to the
 * weapon mesh as a rigid skirt. Where those faces ran onto a glove they were copies of the FIST'S OWN surface, bound to the
 * gun: a palm measured against the weapon mesh was measured, in part, against itself. The Opus review of 13 Nov had the
 * cloth taken off the Combat Engineers' weapon mesh (`gun_skirt_vest_only`, `mesh_weapon_texels.test.ts`), and their
 * reading at rest fell from 51 % / 30 % (firing / support) to 15 % / 10 %, with not one vertex of the hands moved (measured
 * on two builds that differ by that flag alone: demo_a 51 / 30 -> 15 / 10, demo_b 39 / 22 -> 15 / 12): under a fused fist
 * Meshy sculpted no gun (the pistol grip and the handguard end at the fist's edge and are capped there), so there is little
 * gun surface within 8 mm of the palm to find. The Rifle Squad's weapon mesh carries 253-318 such cloth faces (a ratchet in
 * `mesh_weapon_texels.test.ts`); that its pass leans on them is an INFERENCE from this team's reading, not measured on it.
 * On a fused figure this instrument is weak, and a pass is not by itself evidence of a grip.
 *
 * So the floor does not move, and these rows are named: `team` -> `<figure> <clip>` -> the contact each hand may not go
 * below. A hand with no entry is held to CONTACT_MIN. In the aimed clips the SUPPORT fist passes the floor (25-26 %) since
 * its target moves 20 mm into the handguard as it rolls (the lead's ruling of 13 Nov; `rl_hands.support_inset`): no row.
 * A row that reaches CONTACT_MIN must be deleted (the demotion assertion in its own test).
 */
type Floors = { readonly fire?: number; readonly support?: number };
const CONTACT_NAMED: Readonly<Record<string, Readonly<Record<string, Floors>>>> = {
  demo_squad: {
    // falsified 13 Nov: with `demo_a idle`'s firing floor at 0.16 its row goes red ("reads worse than it shipped: 0.151 >= 0.16"); put back
    'demo_a idle': { fire: 0.14, support: 0.09 }, 'demo_a move': { fire: 0.14, support: 0.09 },
    'demo_a fire': { fire: 0.14 }, 'demo_a moveFire': { fire: 0.14 }, 'demo_a kneel': { fire: 0.14 }, 'demo_a pinned': { fire: 0.14 },
    'demo_a kneelIn': { fire: 0.14, support: 0.09 }, 'demo_a kneelOut': { fire: 0.14, support: 0.09 },
    // GH-2694, the lead's ruling of 20 Dec: demo_b's firing floor 0.14 -> 0.12 (GH-1573 puts his fist on his own sculpted grip; read 0.1250).
    'demo_b idle': { fire: 0.12, support: 0.11 }, 'demo_b move': { fire: 0.12, support: 0.11 },
    'demo_b fire': { fire: 0.12 }, 'demo_b moveFire': { fire: 0.12 }, 'demo_b kneel': { fire: 0.12 }, 'demo_b pinned': { fire: 0.12 },
    'demo_b kneelIn': { fire: 0.12, support: 0.08 }, 'demo_b kneelOut': { fire: 0.12, support: 0.08 },
  },
  // GH-826 unit "Yahalom" (17 Nov 2026): the same body, the same named item (the lead's decision 9 of 15 Nov: "the pilot's
  // named items are expected, each with a ratchet"). Read on the shipped bytes: the firing fist 12.4 % on yah_a and 10.1 % on
  // yah_b in every clip (the Combat Engineers' is 15 %: the same fist on a body 6 % wider and 2 % narrower, against a
  // threshold that stays 8 mm); the support fist 12 % at the low ready and 10-12 % in the kneel transitions, 20 % or more aimed.
  yahalom_squad: {
    'yah_a idle': { fire: 0.12, support: 0.12 }, 'yah_a move': { fire: 0.12, support: 0.12 }, 'yah_a fire': { fire: 0.12 }, 'yah_a moveFire': { fire: 0.12 },
    'yah_a kneel': { fire: 0.12 }, 'yah_a kneelIn': { fire: 0.12, support: 0.12 }, 'yah_a kneelOut': { fire: 0.12, support: 0.11 }, 'yah_a pinned': { fire: 0.12 },
    'yah_b idle': { fire: 0.1, support: 0.12 }, 'yah_b move': { fire: 0.1, support: 0.12 }, 'yah_b fire': { fire: 0.1 }, 'yah_b moveFire': { fire: 0.1 },
    'yah_b kneel': { fire: 0.1 }, 'yah_b kneelIn': { fire: 0.1, support: 0.1 }, 'yah_b kneelOut': { fire: 0.1, support: 0.11 }, 'yah_b pinned': { fire: 0.1 },
  },
};

/**
 * The manifest for a team whose hands hold OBJECTS (the Mortar + Spike uplift, 20 Nov 2026): per figure, clip and hand, the
 * object's bones and, where the hand lets go inside the clip, the window it holds in (seconds from the clip's start).
 * Literals, never the motion pass's table. Read by `lowestObjectContact` (the same palm-side area within 8 mm, against the
 * object's own triangles; an instant at which the object is not drawn reads 0). `L` is the anatomical right, the firing
 * fist; `R` the support fist. Outside its windows a loader's hand holds nothing and is not read (the drop, the duck).
 */
type ObjectHold = readonly [fig: string, clip: string, hand: 'L' | 'R', object: readonly string[], window?: readonly [number, number]];
const OBJECT_HOLDS: Readonly<Record<string, readonly ObjectHold[]>> = {
  // GH-2955 (22 Dec 2026): the Spike team on the Rifle Squad's saved man. The gunner's two fists are on the CLU's two side
  // grips, carried and deployed (each grip is scaled out while a fist is on it: OBJECT_NAMED below); the observer's are on
  // his own carbine where he stands and walks, and on the glasses' barrels where he kneels. A transition is read at the end
  // that holds each object.
  at_team: [
    ...(['idle', 'move', 'moveFire', 'pinned', 'kneel', 'fire', 'kneelIn', 'kneelOut'] as const).flatMap((c) => [['at_fire', c, 'L', ['at_fire_grip_r']], ['at_fire', c, 'R', ['at_fire_grip_l']]] as const),
    ...(['idle', 'move', 'moveFire', 'pinned'] as const).flatMap((c) => [['at_spot', c, 'L', ['at_spot_weapon']], ['at_spot', c, 'R', ['at_spot_weapon']]] as const),
    ...(['kneel', 'fire'] as const).flatMap((c) => [['at_spot', c, 'L', ['at_spot_binos']], ['at_spot', c, 'R', ['at_spot_binos']]] as const),
    ['at_spot', 'kneelIn', 'L', ['at_spot_weapon'], [0, 0.01]], ['at_spot', 'kneelIn', 'R', ['at_spot_weapon'], [0, 0.01]],
    ['at_spot', 'kneelOut', 'L', ['at_spot_binos'], [0, 0.01]], ['at_spot', 'kneelOut', 'R', ['at_spot_binos'], [0, 0.01]],
  ],
  mortar_team: [
    // the gunner: firing fist on the elevating crank, support fist on the tube at the bipod collar; the carried tube on the walk
    ...(['idle', 'fire', 'pinned'] as const).flatMap((c) => [['mtr_crew0', c, 'L', ['prop']], ['mtr_crew0', c, 'R', ['prop']]] as const),
    ...(['move', 'moveFire'] as const).flatMap((c) => [['mtr_crew0', c, 'L', ['mtr_crew0_tube']], ['mtr_crew0', c, 'R', ['mtr_crew0_tube']]] as const),
    // the assistant gunner: a round in both fists; in fire, until he lets it go into the tube, and once he has the next
    ...(['idle', 'pinned'] as const).flatMap((c) => [['mtr_crew1', c, 'L', ['mtr_crew1_round']], ['mtr_crew1', c, 'R', ['mtr_crew1_round']]] as const),
    ['mtr_crew1', 'fire', 'L', ['mtr_crew1_round'], [0, 0.08]], ['mtr_crew1', 'fire', 'R', ['mtr_crew1_round'], [0, 0.08]],
    // ...the next one in both fists from the hand-off to the loop's close (the round swung round him to his chest, both fists
    // solved on it: round 2 of the review, its B4, restored the firing fist's row that round 1 deleted)
    ['mtr_crew1', 'fire', 'R', ['mtr_crew1_round'], [1.3, 1.6]], ['mtr_crew1', 'fire', 'L', ['mtr_crew1_round'], [1.4, 1.6]],
    // the bearer: the next round in both fists until he hands it over, and the one from the bag at the end
    ['mtr_no3', 'idle', 'L', ['mtr_no3_round']], ['mtr_no3', 'idle', 'R', ['mtr_no3_round']],
    ['mtr_no3', 'fire', 'L', ['mtr_no3_round'], [0, 1.28]], ['mtr_no3', 'fire', 'R', ['mtr_no3_round'], [0, 1.28]],
    ['mtr_no3', 'fire', 'L', ['mtr_no3_round'], [1.5, 1.6]], ['mtr_no3', 'fire', 'R', ['mtr_no3_round'], [1.5, 1.6]],
    // the carbines: the two with no tube on the walk at low ready, and the bearer's in the huddle
    ...(['move', 'moveFire'] as const).flatMap((c) => (['mtr_crew1', 'mtr_no3'] as const).flatMap((f) => [[f, c, 'L', [`${f}_weapon`]], [f, c, 'R', [`${f}_weapon`]]] as const)),
    ['mtr_no3', 'pinned', 'L', ['mtr_no3_weapon']], ['mtr_no3', 'pinned', 'R', ['mtr_no3_weapon']],
  ],
};

/**
 * NAMED ITEMS for object holds (GH-2955, the plan's section 7: "the gunner's fists on the CLU (G3 object holds)"): `team` ->
 * `<figure> <clip> <hand>` -> the contact that hand may not go below. A row with no entry is held to CONTACT_MIN; a named
 * row must read UNDER it (else delete the entry).
 *
 * The Spike gunner's fists read 0 against the grips by construction: the saved man's fists are closed, capped solids, so
 * a grip drawn inside one is geometry inside a hand (`at_team_refit.test.ts` (b)), and the motion pass scales each grip
 * out while a fist stands in its place. There is then no grip surface to be near. Where those fists are is held far
 * tighter than a contact fraction could: `at_team_refit.test.ts` (a), 0.05 mm off the grip's own middle at every key.
 */
const OBJECT_NAMED: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  at_team: Object.fromEntries((['idle', 'move', 'moveFire', 'pinned', 'kneel', 'fire', 'kneelIn', 'kneelOut'] as const).flatMap((c) => [[`at_fire ${c} L`, 0], [`at_fire ${c} R`, 0]])),
};

const HOLD_EXEMPT: Readonly<Record<string, string>> = Object.fromEntries(
  [
    ['at_nlos_team', 'open claws: nl_load holds nothing, nl_gun\'s launcher stands apart from him in the store'],
    ['atgm_cell', 'one claw per man; atgm_crew1 holds nothing'],
    ['breach_team', 'one separable claw, empty in every clip; the support hand is behind the shield'],
    ['charge_squad', 'open claws; chg0 holds no charge'],
    ['digger_crew', 'arm fused into the torso: the pick is in no separable hand'],
    ['hmg_team', 'the militia cell\'s two men (GH-2802): open claws; the grips are gated in hmg_team_refit'],
    ['inf_grenadier', 'open tan claws on the launchers, the firing claw hidden'],
    ['inf_medic_squad', 'block hands; empty in treat'],
    ['manpad_team', 'open claws; mpd_spot holds nothing'],
    ['militia_cell', 'open claws on the AK'],
    ['mortar_crew', 'open claws; emtr_crew1 holds no round'],
    ['officer_engineer', 'the Combat Engineer body: open claws'],
    ['officer_fires', 'open claws; the observer\'s arm is fused'],
    ['officer_infantry', 'open claws on both officers'],
    ['recoilless_team', 'open claws; rcl_load holds no round'],
    ['recon_zikit', 'open black claws; zk_radio and zk_spot hold nothing'],
    ['rpg_team', 'open claws; rpg_load carries no rocket'],
    ['sarim_rifles', 'open claws on the AK'],
    ['sniper_team', 'arms welded to the torso: no separable hand'],
  ] as const
);

const teams = infantryTeams(MESHES, (d) => readdirSync(d));

describe('G3: each hand closed on its object', () => {
  it('reads the population: every team is a held team xor a named exemption', () => {
    expect(teams.length).toBe(24);
    const names = teams.map(([t]) => t);
    const held = (t: string): boolean => t in HOLDS || t in OBJECT_HOLDS;
    for (const k of [...Object.keys(HOLDS), ...Object.keys(OBJECT_HOLDS), ...Object.keys(HOLD_EXEMPT)]) expect(names, k).toContain(k);
    expect(names.filter((t) => held(t) && t in HOLD_EXEMPT)).toEqual([]);
    expect(names.filter((t) => t in HOLDS && t in OBJECT_HOLDS)).toEqual([]);
    expect(names.filter((t) => !held(t) && !(t in HOLD_EXEMPT))).toEqual([]);
  });

  it.each(Object.keys(HOLDS))('%s: the manifest names every figure, and the team has closed hands', (team) => {
    const glb = teams.find(([t]) => t === team)![1];
    const builds = figureBuilds(glb);
    expect(HOLDS[team].figures.slice().sort()).toEqual(builds.filter((b) => !isTwin(b, builds)).sort());
    expect(hasClosedHands(glb), `${team}: no closed hands to measure`).toBe(true);
  });

  for (const [team, h] of Object.entries(HOLDS)) {
    const glb = readGlb(`${MESHES}${team}.glb`);
    for (const fig of h.figures) {
      for (const clip of CLIPS) {
        const named = CONTACT_NAMED[team]?.[`${fig} ${clip}`] ?? {};
        const tag = Object.keys(named).length ? ` (NAMED floors: ${JSON.stringify(named)})` : '';
        it(`${team} ${fig} ${clip}: both hands closed on the ${h.object}, at least ${CONTACT_MIN * 100}% of the palm within 8 mm${tag}`, () => {
          const c = lowestContact(glb, clip, fig);
          for (const hand of ['fire', 'support'] as const) {
            const floor = named[hand];
            if (floor === undefined) {
              expect(c[hand], `${hand} hand contact`).toBeGreaterThanOrEqual(CONTACT_MIN);
            } else {
              expect(c[hand], `the named ${hand} hand reached the floor: delete its CONTACT_NAMED entry`).toBeLessThan(CONTACT_MIN);
              expect(c[hand], `the named ${hand} hand reads worse than it shipped`).toBeGreaterThanOrEqual(floor);
            }
          }
        }, 120_000);
      }
    }
  }

  for (const [team, rows] of Object.entries(OBJECT_HOLDS)) {
    it(`${team}: the object manifest names every figure, both hands, in every living clip the file has, and the team has closed hands`, () => {
      const glb = teams.find(([t]) => t === team)![1];
      const builds = figureBuilds(glb).filter((b, _i, all) => !isTwin(b, all)).sort();
      expect([...new Set(rows.map((r) => r[0]))].sort()).toEqual(builds);
      const clips = new Set((glb.json.animations ?? []).map((a) => a.name));
      for (const fig of builds) for (const c of CLIPS.filter((c) => clips.has(c))) for (const h of ['L', 'R'] as const) {
        expect(rows.some((r) => r[0] === fig && r[1] === c && r[2] === h), `${fig} ${c} ${h}: no declared object`).toBe(true);
      }
      expect(hasClosedHands(glb)).toBe(true);
    });
    const glb = readGlb(`${MESHES}${team}.glb`);
    for (const [fig, clip, hand, object, window] of rows) {
      it(`${team} ${fig} ${clip} ${hand === 'L' ? 'firing' : 'support'} fist closed on ${object.join('/')}${window ? ` in ${window[0]}-${window[1]} s` : ''}, at least ${CONTACT_MIN * 100}% of the palm within 8 mm`, () => {
        const got = lowestObjectContact(glb, clip, fig, hand, object, window ?? [0, Infinity]);
        const floor = OBJECT_NAMED[team]?.[`${fig} ${clip} ${hand}`];
        if (floor === undefined) {
          expect(got).toBeGreaterThanOrEqual(CONTACT_MIN);
        } else {
          expect(got, 'the named fist reached the floor: delete its OBJECT_NAMED entry').toBeLessThan(CONTACT_MIN);
          expect(got, 'the named fist reads worse than it shipped').toBeGreaterThanOrEqual(floor);
        }
      }, 120_000);
    }
  }

  it.each(teams.filter(([t]) => t in HOLD_EXEMPT))(
    '%s: still has no closed hands (else delete it from HOLD_EXEMPT and give it a HOLDS entry)',
    (team, glb) => {
      expect(hasClosedHands(glb), `${team} now has closed hands on every figure: its exemption has expired. Delete it.`).toBe(false);
      expect(HOLD_EXEMPT[team].length, 'a reason, not a name').toBeGreaterThan(15);
    }
  );
});

// ---- constructed failing inputs --------------------------------------------------------------------------------------

/** A copy of `glb` with every key of `node`'s `prop` track in `clip` passed through `edit` (in memory; nothing is written). */
function patched(glb: GlbFile, clip: string, node: string, prop: 'rotation' | 'translation', edit: (v: number[]) => number[]): GlbFile {
  const json = JSON.parse(JSON.stringify(glb.json)) as GlbFile['json'];
  const bin = new Uint8Array(glb.bin);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const nodes = json.nodes ?? [];
  const ni = nodes.findIndex((n) => n.name === node);
  const anim = json.animations!.find((a) => a.name === clip)!;
  const ch = anim.channels.find((c) => c.target.node === ni && c.target.path === prop);
  if (!ch) throw new Error(`no ${prop} track on ${node} in ${clip}`);
  const acc = json.accessors![anim.samplers[ch.sampler].output];
  const bv = json.bufferViews![acc.bufferView!];
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const n = prop === 'rotation' ? 4 : 3;
  for (let k = 0; k < acc.count; k++) {
    const v = [0, 1, 2, 3].slice(0, n).map((c) => dv.getFloat32(base + (k * n + c) * 4, true));
    edit(v).forEach((x, c) => dv.setFloat32(base + (k * n + c) * 4, x, true));
  }
  return { json, bin };
}

describe('G3 can fail (constructed inputs)', () => {
  const squad = readGlb(`${MESHES}inf_squad.glb`);
  it('the shipped Rifle Squad holds in fire (so the reds below are the patch)', () => {
    const c = lowestContact(squad, 'fire', 'f1');
    expect(c.fire).toBeGreaterThanOrEqual(CONTACT_MIN);
    expect(c.support).toBeGreaterThanOrEqual(CONTACT_MIN);
  }, 60_000);
  it('the weapon moved 10 cm off both hands in fire reads below the floor (5 cm still reads 22%: the contact is a weak instrument)', () => {
    const off = patched(squad, 'fire', 'f1_weapon', 'translation', (v) => [v[0], v[1] - 0.1, v[2]]);
    const c = lowestContact(off, 'fire', 'f1');
    expect(Math.min(c.fire, c.support)).toBeLessThan(CONTACT_MIN);
  }, 60_000);
  it('an object hold reads its own object: the mortar gunner\'s fists against the shipped mortar, and against nothing once the mortar is moved off them', () => {
    const mt = readGlb(`${MESHES}mortar_team.glb`);
    expect(lowestObjectContact(mt, 'idle', 'mtr_crew0', 'L', ['prop'])).toBeGreaterThanOrEqual(CONTACT_MIN);
    const off = patched(mt, 'idle', 'prop', 'translation', (v) => [v[0] + 0.1, v[1], v[2]]);
    expect(lowestObjectContact(off, 'idle', 'mtr_crew0', 'L', ['prop'])).toBeLessThan(CONTACT_MIN);
    // the wrong object reads nothing either: the gunner's fists are not on the bearer's round
    expect(lowestObjectContact(mt, 'idle', 'mtr_crew0', 'L', ['mtr_no3_round'])).toBeLessThan(CONTACT_MIN);
  }, 120_000);
  it('a Meshy claw team has no closed hands at all (the pose is not declared, there is no hand bone)', () => {
    // the B7 mortar crew, frozen (fixtures/README.txt): the shipped team has closed hands since the uplift
    expect(hasClosedHands(readGlb(fileURLToPath(new URL('./fixtures/mortar_team_crew_7dae29e2f.glb', import.meta.url))))).toBe(false);
    expect(hasClosedHands(squad)).toBe(true);
  });
});
