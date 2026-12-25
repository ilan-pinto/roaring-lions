import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { loosePieces, openings, pulledCloth, WORN_AT_NO_SIZE, type Opening } from './mesh_openings';
import { REST_IO } from './meshes/death-rest-pass';
import { LINED_TEAMS, withoutLiner } from './meshes/liner-pass';
import { writeTrack } from './meshes/motion/edit';
import { Rig, tracksOf } from './meshes/motion/rig';
import { OPEN_ARM_PARTS } from './meshes/motion/surrender-arms';

const MESHES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../art/meshes');

/** WHAT THIS CANNOT SEE: a bite out of his side, that no cloth closes in all round. The Rifle Squad with his pulled cloth off has sand showing past his
 *  ribs and reads LOWER here (209 to 38). A cut is judged by his outline before and after, not by this.
 *  No opening larger than this, in pixels at zoom 2.5 on a screen of two pixels a point (75.4 a metre), where a man is about 3,500. The two
 *  engineer squads, whose vests are closed, show 15 to 32: a fold, a cuff. PROVISIONAL (24 Dec 2026): settled on the first repaired team. */
const OPEN_PX = 35;
/** Cloth between arm and chest is not pulled longer than this (m) AND to over three times its made length, GH-3112. Cloth all on the arms and cloth
 *  with a corner on a leg are not looked at. */
const PULLED_M = 0.08;
/** Air round a piece of a man that the eye takes for a piece in the air (m): one pixel at zoom 2.5 is 13 mm. */
const AIR_M = 0.015;
/** The men bought as one sculpt, where a small part on his body is a scrap and not a part of a kit-built arm. */
const ONE_SCULPT = ['demo_squad', 'inf_squad', 'mortar_team', 'yahalom_squad'];

/** The largest opening of a team not closed yet (GH-3105), living and dead, as it was on 24 Dec 2026. These may only go down. A team that comes
 *  under OPEN_PX must lose its row: its own test says so. The Anti-Tank Team is GH-3116's sculpt (da1e62424), which read [131, 302] where the two
 *  met and is lined now (`liner-pass.ts`): its trunk is closed, and what is left is arm and leg. Its 24 pulled faces are in PULLED_YET. It is
 *  NOT in ONE_SCULPT yet: there it reads two pieces of his rifle on the wrong bone (102 faces on each man's spine, the magazines), owed. */
const OPEN_YET: Readonly<Record<string, readonly [living: number, dead: number]>> = {
  at_nlos_team: [306, 176],
  at_team: [68, 61],
  atgm_cell: [192, 232],
  breach_team: [238, 55],
  charge_squad: [199, 159],
  digger_crew: [64, 24],
  // Their trunks are closed (GH-3105, the rows below): what is left of these two is arm and leg.
  inf_grenadier: [45, 91],
  inf_medic_squad: [208, 18],
  inf_squad: [210, 59],
  manpad_team: [124, 64],
  militia_cell: [133, 49],
  mortar_crew: [149, 114],
  mortar_team: [94, 58],
  officer_engineer: [157, 82],
  officer_fires: [73, 47],
  officer_infantry: [78, 37],
  recoilless_team: [94, 50],
  recon_zikit: [347, 84],
  rpg_team: [298, 166],
  sarim_rifles: [125, 104],
  sniper_team: [106, 19],
};

/** Faces pulled over PULLED_M in a team not repaired yet: the engineers', as they fall, and the Rifle Squad's, who keeps his (`torn-cloth-pass.ts`); the Recon Team is that body (GH-3164), and reads the same count.
 *  The Mortar Team's were 495 as they lay before their magazines went to the carbines. */
const PULLED_YET: Readonly<Record<string, number>> = {
  // GH-3116's sculpt: 24 faces of the gunner's trunk (`at_fire_spine`), 116 mm, in `pinned` at 0.90 s. GH-3105 named them when it met that file.
  at_team: 24,
  demo_squad: 328, inf_squad: 608, mortar_team: 502, recon_zikit: 608, yahalom_squad: 327,
};

/** Not men on foot. */
const NOT_MEN = ['moto_rpg', 'ugv_recon_dog'];
const TEAMS = readdirSync(MESHES).filter((f) => f.endsWith('.glb')).map((f) => f.slice(0, -4)).filter((f) => !NOT_MEN.includes(f)).sort();

const isDeath = (clip: string): boolean => /^(fall|down)/.test(clip);
const worst = (of: readonly Opening[]): Opening | undefined => of.reduce<Opening | undefined>((a, b) => (a === undefined || b.px > a.px ? b : a), undefined);
const said = (o: Opening | undefined): string => (o ? `${o.man} in ${o.clip} at ${o.t.toFixed(2)} s, from ${o.facing} degrees` : 'nobody');

async function measured(team: string): Promise<{ living: Opening | undefined; dead: Opening | undefined }> {
  const doc = await REST_IO().read(path.join(MESHES, `${team}.glb`));
  const falls = doc.getRoot().listAnimations().map((a) => a.getName()).filter((n) => /^fall/.test(n));
  // A team with a fall never draws `down`. `crawl` and `idleWounded` are a wounded man's living clips: he has none of the others.
  const seen = openings(doc, ['idle', 'move', 'fire', 'kneel', 'crawl', 'idleWounded', ...(falls.length > 0 ? falls : ['down'])]);
  return { living: worst(seen.filter((o) => !isDeath(o.clip))), dead: worst(seen.filter((o) => isDeath(o.clip))) };
}

describe('nobody can be looked into (GH-3105)', () => {
  it('there are teams to look at, and every row is one of them', () => {
    expect(TEAMS.length).toBeGreaterThan(20);
    expect(Object.keys(OPEN_YET).concat(Object.keys(PULLED_YET)).filter((t) => !TEAMS.includes(t))).toEqual([]);
  });

  it.each(TEAMS)('%s: no opening over the limit', async (team) => {
    const { living, dead } = await measured(team);
    expect(living ?? dead, 'something was looked at').toBeDefined();
    const [l, d] = OPEN_YET[team] ?? [OPEN_PX, OPEN_PX];
    expect.soft(living?.px ?? 0, `living, pixels: ${said(living)}`).toBeLessThanOrEqual(l);
    expect.soft(dead?.px ?? 0, `dead, pixels: ${said(dead)}`).toBeLessThanOrEqual(d);
    // A row is a debt: once a team is closed, it goes.
    if (OPEN_YET[team]) expect(Math.max(living?.px ?? 0, dead?.px ?? 0), 'closed now: take its row out of OPEN_YET').toBeGreaterThan(OPEN_PX);
  }, 60_000);
});

/** GH-3105's ruling (25 Dec 2026): the trunk, with the collar and the base of the neck, on the Grenadiers and the Mortar Team. No patch of 30 pixels. */
const TRUNK_PX = 30;
/** Living and fallen, the largest trunk patch still owed. The Mortar Team's are the web between arm and chest, on his left ribs standing (44) and as one
 *  lies (33): the pass that cuts the web (`torn-cloth-pass.ts`) opens his arm when he walks, so he keeps it, and a second side of a face of the web
 *  would be a second sheet pulled out of him. May only go down. */
const TRUNK_YET: Readonly<Record<string, readonly [living: number, dead: number]>> = { mortar_team: [44, 33] };

/** The trunk alone, pinned among the clips, which the rows above do not draw. */
function trunkOf(doc: Document): { living: Opening | undefined; dead: Opening | undefined } {
  const falls = doc.getRoot().listAnimations().map((a) => a.getName()).filter((n) => /^fall/.test(n));
  const seen = openings(doc, ['idle', 'move', 'fire', 'kneel', 'pinned', 'crawl', 'idleWounded', ...(falls.length > 0 ? falls : ['down'])], true);
  return { living: worst(seen.filter((o) => !isDeath(o.clip))), dead: worst(seen.filter((o) => isDeath(o.clip))) };
}

/** What the open man must read at least, living and fallen, for the check to have seen his fault. A wounded man lies low: his worst is 98 as he lies. */
const FAULT_SEEN: Readonly<Record<string, readonly [living: number, dead: number]>> = { wounded_sarim: [80, 80] };

describe('the lined teams are closed in the trunk (GH-3105)', () => {
  it.each(Object.keys(LINED_TEAMS))('%s', async (team) => {
    const { living, dead } = trunkOf(await REST_IO().read(path.join(MESHES, `${team}.glb`)));
    const [l, d] = TRUNK_YET[team] ?? [TRUNK_PX - 1, TRUNK_PX - 1];
    expect.soft(living?.px, `living, pixels: ${said(living)}`).toBeLessThanOrEqual(l);
    expect.soft(dead?.px, `dead, pixels: ${said(dead)}`).toBeLessThanOrEqual(d);
    if (TRUNK_YET[team]) expect(Math.max(living?.px ?? 0, dead?.px ?? 0), 'closed now: take its row out of TRUNK_YET').toBeGreaterThanOrEqual(TRUNK_PX);
  }, 120_000);

  it.each(Object.keys(LINED_TEAMS))('%s: sees the fault it was written for, with what the pass added taken off', async (team) => {
    const { living, dead } = trunkOf(withoutLiner(await REST_IO().read(path.join(MESHES, `${team}.glb`))));
    const [l, d] = FAULT_SEEN[team] ?? [80, 150];
    expect(living?.px, `living, pixels: ${said(living)}`).toBeGreaterThan(l);
    expect(dead?.px, `dead, pixels: ${said(dead)}`).toBeGreaterThan(d);
  }, 120_000);
});

describe('the surrender\'s worn arms are read as made at their full size (GH-2817 under GH-3112\'s gate)', () => {
  it('the parts read so are the surrender step\'s own, and no other bone', () => {
    expect(OPEN_ARM_PARTS.filter((p) => !WORN_AT_NO_SIZE.test(`sar0_${p}`))).toEqual([]);
    expect(['spine', 'upperarm_L', 'forearm_R', 'hand_L', 'shball_L', 'cloth', 'open', 'openliner_L', 'reopenliner'].filter((p) => WORN_AT_NO_SIZE.test(`sar0_${p}`))).toEqual([]);
  });

  it('a liner drawn four times the size it was made is pulled cloth: the gate still reads the part', async () => {
    const doc = await REST_IO().read(path.join(MESHES, 'rpg_team.glb'));
    expect(pulledCloth(doc, PULLED_M, 30).faces, 'as shipped').toBe(0);
    const liner = new Rig(doc).node('rpg_fire_openliner');
    const clip = doc.getRoot().listAnimations().find((a) => a.getName() === 'surrender')!;
    const size = tracksOf(clip).get('rpg_fire_openliner.scale')!;
    expect(Math.max(...size.values), 'the liner is shown at its own size').toBe(1);
    writeTrack(doc, clip, liner, 'scale', [...size.times], [...size.values].map((v) => v * 4));
    const pulled = pulledCloth(doc, PULLED_M, 30);
    expect(pulled.faces).toBe(40);
    expect(pulled.where).toMatch(/^surrender at .* rpg_fire_openliner to rpg_fire_openliner$/);
  }, 60_000);
});

describe('no cloth is pulled between arm and chest (GH-3112)', () => {
  it.each(TEAMS)('%s', async (team) => {
    const { faces, longestM, where } = pulledCloth(await REST_IO().read(path.join(MESHES, `${team}.glb`)), PULLED_M, 30);
    const owed = PULLED_YET[team];
    expect(faces, `faces pulled, the longest ${(longestM * 1000).toFixed(0)} mm: ${where}`).toBeLessThanOrEqual(owed ?? 0);
    if (owed !== undefined) expect(faces, 'repaired now: take its row out of PULLED_YET').toBeGreaterThan(0);
  }, 60_000);
});

describe('no piece of a man hangs in the air (GH-3112)', () => {
  it.each(ONE_SCULPT)('%s: living, firing and fallen', async (team) => {
    const loose = loosePieces(await REST_IO().read(path.join(MESHES, `${team}.glb`)), ['idle', 'move', 'fire', 'kneel', 'fall', 'fallAlt'], AIR_M);
    const said = loose.map((l) => `${l.faces} faces on ${l.bone}, ${(l.airM * 1000).toFixed(0)} mm off in ${l.clip} at ${l.t.toFixed(2)} s${l.ofRifle ? ": a piece of his rifle on the wrong bone, move it there" : ''}`);
    expect(said).toEqual([]);
  }, 180_000);

  it('sees the fault it was written for: the Mortar Team\'s magazines, put back on their spines, are pieces of the rifle on the wrong bone', async () => {
    const doc = await REST_IO().read(path.join(MESHES, 'mortar_team.glb'));
    const gun = doc.getRoot().listNodes().find((n) => n.getName() === 'weapon')!.getMesh()!.listPrimitives()[0];
    const joints = doc.getRoot().listSkins()[0].listJoints().map((j) => j.getName());
    const [index, jo] = [gun.getIndices()!, gun.getAttribute('JOINTS_0')!];
    // What `settleLooseBits` gave the carbines is last in their mesh: 385 faces.
    for (let i = index.getCount() - 385 * 3; i < index.getCount(); i++) {
      const v = index.getScalar(i);
      jo.setElement(v, [joints.indexOf(joints[jo.getElement(v, [])[0]].replace(/_weapon$/, '_spine')), 0, 0, 0]);
    }
    const loose = loosePieces(doc, ['idle', 'move', 'fire', 'kneel', 'fall'], AIR_M);
    expect(loose.map((l) => [l.bone, l.ofRifle]).sort()).toEqual([['mtr_crew0_spine', true], ['mtr_crew1_spine', true], ['mtr_no3_spine', true]]);
  }, 180_000);
});
