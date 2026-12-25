// A team's men must not be inside each other, or inside their launcher (GH-3133).
//
// The ATGM Cell's two men were: laid out 0.57 m apart, they knelt through each other (103 mm in `idle`, 82 mm in `fire`,
// 51 mm in `pinned`), walked through each other on the march (59 mm) and fell through each other (103 mm), and the
// huddle read as one shape at play zoom. Nothing gated it: the launcher gates read a man against his own weapon, never
// against the next man. Every team's `pinned` is read here; the ATGM Cell's other clips too.
//
// Falsified, each run:
// - on the file GH-3133 opened with, the ATGM Cell's `pinned` row, its six clip rows and its one-place row are all red;
// - with the gunner's grip not exempted, its `pinned`, `idle` and `fire` rows are red on his own hands and launcher;
// - with `recon_zikit` dropped from `TEAMS`, the reads-every-team row is red;
// - with `places` naming a figure the file has not got, the motion pass throws;
// - the Sniper Team's rows (GH-3141): all nine red on the file it opened with; `down`, `wreck` and the spot row red with
//   its places applied and the corpse left where the rig drew it;
// - the Breach Team's `move`, `moveFire`, `pinned` and one-spot rows are red on the file it opened with.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { measureMenClash, readClip, readGlb } from './mesh_gait';
import { CREW_FIRE } from './meshes/motion/crew-fire';

const MESHES = fileURLToPath(new URL('../../art/meshes/', import.meta.url));

/** Every team with a `pinned` clip, as a literal: a team that drops out of the measure must not pass by being absent. */
const TEAMS = [
  'at_nlos_team', 'at_team', 'atgm_cell', 'breach_team', 'charge_squad', 'demo_squad', 'digger_crew', 'inf_grenadier',
  'inf_medic_squad', 'inf_squad', 'manpad_team', 'militia_cell', 'mortar_crew', 'mortar_team', 'recoilless_team',
  'recon_zikit', 'rpg_team', 'sarim_rifles', 'sniper_team', 'yahalom_squad',
] as const;

/** A `pinned` clip with no man in it. */
const NOT_A_TEAM = new Set(['ugv_recon_dog']);

/**
 * What the check found in other teams when it arrived, pinned both ways: `[points, depth in mm]` at the worst key. A
 * row that moves fails, so a fix takes its row out and a new overlap cannot hide under an old one. None of these is
 * accepted as right; each waits for its own fix.
 */
const DEBT: Partial<Record<(typeof TEAMS)[number], Record<string, readonly [number, number]>>> = {
  // Men through each other, a carbine through a man, and men and carbines in the tube. The gunner's hands on his collar
  // and crank are counted here too: this team names no gunner in `CREW_FIRE`, so nothing is taken as a grip.
  // Read again where GH-3112 and GH-3105 meet this check (25 Dec 2026). No man moved. GH-3112 put the carbines' magazines on the carbines' own
  // bones, so more of each carbine is counted in the tube and in the next man (crew1's carbine in the tube 96 to 134 points, in crew0 33 to 42;
  // no3's in crew1 29 to 54 of the 184), and six points of crew0's left forearm now read in crew1. GH-3105's lining adds three points (crew1's
  // spine and pelvis in no3) and is a surface inside each man, so three depths read against it and not against his outside: 42 to 18, 46 to 33,
  // 21 to 23 mm. The eight rows as they were: [26, 21] [230, 40] [33, 42] [169, 68] [96, 39] [162, 47] [47, 19] [9, 15].
  mortar_team: {
    'mtr_crew0 in mtr_crew1': [32, 23],
    'mtr_crew0 in prop': [233, 40], // 228 before GH-1572 re-exported the file
    'mtr_crew1 in mtr_crew0': [42, 18],
    'mtr_crew1 in mtr_no3': [172, 68],
    'mtr_crew1 in prop': [134, 39],
    'mtr_no3 in mtr_crew1': [184, 33],
    'prop in mtr_crew0': [49, 19],
    'prop in mtr_crew1': [12, 11],
  },
  // Something of the prop, lying on the ground, through the loader.
  recoilless_team: { 'prop in rcl_load': [26, 44], 'rcl_load in prop': [7, 4] },
};

describe('pinned: no man inside another, or inside the launcher (GH-3133)', () => {
  it('reads every team that has a pinned clip', () => {
    const withPinned = readdirSync(MESHES)
      .filter((f) => f.endsWith('.glb'))
      .filter((f) => (readGlb(MESHES + f).json.animations ?? []).some((a) => a.name === 'pinned'))
      .map((f) => f.slice(0, -4))
      .filter((id) => !NOT_A_TEAM.has(id));
    expect(withPinned.sort()).toEqual([...TEAMS].sort());
  });

  it.each(TEAMS)(
    '%s',
    (id) => {
      expect(readClip(readGlb(`${MESHES}${id}.glb`), 'pinned').tracks.size).toBeGreaterThan(0);
      const r = measureMenClash(`${MESHES}${id}.glb`, 'pinned', CREW_FIRE[id]?.gunner);
      expect(r.men.length).toBeGreaterThan(0);
      expect(r.samples).toBeGreaterThan(200);
      const found = Object.fromEntries(r.clashes.map((c) => [`${c.part} in ${c.inside}`, [c.count, Math.round(c.depthM * 1000)]]));
      expect(found).toEqual(DEBT[id] ?? {});
    },
    600_000
  );
});

/**
 * The ATGM Cell's second man keeps ONE place (the manager, GH-3133): moved for `pinned` alone he would slide 0.34 m in
 * the 0.15 s blend into the huddle. So he stands clear of the gunner at rest and firing too, and every clip -- the walker
 * drawn on the march and the corpse of the fall included -- puts him on the same spot.
 */
describe('atgm_cell: the second man keeps one place, clear of the gunner and the launcher (GH-3133)', () => {
  const file = `${MESHES}atgm_cell.glb`;
  const PLACE = [-0.26, -0.77] as const;

  const STILL = ['atgm_crew0', 'atgm_crew1'];
  const WALKING = ['atgm_crew0w', 'atgm_crew1w'];
  it.each([
    ['idle', STILL], ['fire', STILL], ['move', WALKING], ['moveFire', WALKING], ['down', STILL], ['wreck', STILL],
  ] as const)(
    '%s: neither man is inside the other or the launcher',
    (clip, men) => {
      const r = measureMenClash(file, clip, CREW_FIRE.atgm_cell?.gunner);
      expect(r.men).toEqual(men);
      expect(r.samples).toBeGreaterThan(200);
      expect(r.clashes.map((c) => `${c.part} in ${c.inside} ${c.count}, ${Math.round(c.depthM * 1000)} mm`)).toEqual([]);
    },
    600_000
  );

  it('puts him on the same spot in every clip: living, walking and fallen', () => {
    const glb = readGlb(file);
    const nodes = glb.json.nodes ?? [];
    const roots = ['atgm_crew1_root', 'atgm_crew1w_root', 'atgm_crew1_death_root'];
    const off: string[] = [];
    let read = 0;
    for (const { name } of glb.json.animations ?? []) {
      for (const [key, track] of readClip(glb, name ?? '').tracks) {
        const [node, path] = key.split(':');
        const bone = nodes[Number(node)]?.name ?? '';
        if (path !== 'translation' || !roots.includes(bone)) continue;
        for (let k = 0; k < track.times.length; k++) {
          read++;
          const [x, z] = [track.values[k * 3], track.values[k * 3 + 2]];
          if (Math.abs(x - PLACE[0]) > 1e-4 || Math.abs(z - PLACE[1]) > 1e-4) {
            off.push(`${name} ${bone} ${x.toFixed(3)} ${z.toFixed(3)}`);
            break;
          }
        }
      }
    }
    expect(read).toBeGreaterThan(100);
    expect(off).toEqual([]);
  });
});

/**
 * The Sniper Team (GH-3141). Its prone men are not the living skeleton lying down: `idle`, `fire`, `pinned`, `down` and
 * `wreck` draw the one-bone corpse twin, and only the march draws the living one. They crossed at rest (73 mm), and the
 * old rig drew each corpse 0.12 m in towards the other, so killing them slid them 164 mm into each other. So the DRAWN
 * man is read, not a named root: one spot alive, and dead the same 0.12 m shift, pointed apart. It cannot be nothing: a
 * dead pair on the living spot is the living pose (`living_not_wreck.test.ts`).
 */
describe('sniper_team: the two prone men lie clear, alive and dead (GH-3141)', () => {
  const file = `${MESHES}sniper_team.glb`;
  const MEN = ['snp_a', 'snp_b'];

  it.each(['idle', 'fire', 'pinned', 'move', 'moveFire', 'down', 'wreck'])(
    '%s: neither man is inside the other',
    (clip) => {
      const r = measureMenClash(file, clip);
      expect(r.men).toEqual(MEN);
      expect(r.samples).toBeGreaterThan(200);
      expect(r.clashes.map((c) => `${c.part} in ${c.inside} ${c.count}, ${Math.round(c.depthM * 1000)} mm`)).toEqual([]);
    },
    600_000
  );

  it('lays each living man on one spot, and shifts the dead apart', () => {
    const glb = readGlb(file);
    const nodes = glb.json.nodes ?? [];
    const drawn: string[] = [];
    for (const clip of ['idle', 'fire', 'pinned', 'down', 'wreck']) {
      const { tracks } = readClip(glb, clip);
      for (const man of MEN) {
        for (const root of [`${man}_root`, `${man}_death_root`]) {
          const i = nodes.findIndex((n) => n.name === root);
          if ((tracks.get(`${i}:scale`)?.values[0] ?? 1) < 0.5) continue;
          const at = tracks.get(`${i}:translation`)?.values ?? nodes[i]?.translation ?? [0, 0, 0];
          for (let k = 0; k < at.length; k += 3) {
            const spot = `${clip} ${root} ${(at[k] ?? 0).toFixed(3)} ${(at[k + 2] ?? 0).toFixed(3)}`;
            if (!drawn.includes(spot)) drawn.push(spot);
          }
        }
      }
    }
    // The rifleman forward and right, the spotter back and left, symmetric about the team's own point.
    expect(drawn).toEqual(
      ['idle', 'fire', 'pinned', 'down', 'wreck'].flatMap((clip) => {
        const apart = clip === 'down' || clip === 'wreck' ? 0.12 : 0;
        return [`${clip} snp_a_death_root 0.150 ${(0.36 + apart).toFixed(3)}`, `${clip} snp_b_death_root -0.290 ${(-0.36 - apart).toFixed(3)}`];
      })
    );
  });
});

/** The Breach Team (GH-3141): their boots crossed on the march (29 mm) and a helmet and forearm touched pinned (11 mm). */
describe('breach_team: the two stand clear in every clip, and nobody slides to get there (GH-3141)', () => {
  const file = `${MESHES}breach_team.glb`;
  const MEN = ['brc_cover', 'brc_point'];

  it.each(['idle', 'fire', 'pinned', 'move', 'moveFire', 'down', 'wreck'])(
    '%s: neither man is inside the other',
    (clip) => {
      const r = measureMenClash(file, clip);
      expect(r.men).toEqual(MEN);
      expect(r.samples).toBeGreaterThan(200);
      expect(r.clashes.map((c) => `${c.part} in ${c.inside} ${c.count}, ${Math.round(c.depthM * 1000)} mm`)).toEqual([]);
    },
    600_000
  );

  it('puts each living man on the same spot at rest, firing and pinned', () => {
    const glb = readGlb(file);
    const nodes = glb.json.nodes ?? [];
    const spots: string[] = [];
    for (const clip of ['idle', 'fire', 'pinned']) {
      const { tracks } = readClip(glb, clip);
      for (const man of MEN) {
        const i = nodes.findIndex((n) => n.name === `${man}_root`);
        const at = tracks.get(`${i}:translation`)?.values ?? nodes[i]?.translation ?? [0, 0, 0];
        for (let k = 0; k < at.length; k += 3) {
          const spot = `${clip} ${man} ${(at[k] ?? 0).toFixed(3)} ${(at[k + 2] ?? 0).toFixed(3)}`;
          if (!spots.includes(spot)) spots.push(spot);
        }
      }
    }
    expect(spots).toEqual(['idle', 'fire', 'pinned'].flatMap((clip) => [`${clip} brc_cover -0.330 -0.270`, `${clip} brc_point 0.350 0.210`]));
  });
});
