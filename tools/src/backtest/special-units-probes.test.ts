// GH-709 Phase 1: the special-units probe bands, frozen 2026-10-22.
//
// Set from the first measured run of `pnpm su:probes` against the staged drafts, recorded in
// docs/campaign/special_units/gh709/numbers.md. From this commit on they are frozen: a probe
// outside its band is a unit to retune (the lead's call), never a band to widen.
//
// Seeds are fixed and the sim is deterministic. The whole file runs the CLI's own seed counts
// (the full probe set is ~1.5 s), so a band here is exactly the number the CLI prints.
//
// Probe 9 was a KNOWN MISS at Phase 1 (cover2 0.052 vs open 0.548). The lead ruled (22 Oct)
// that the grenades ignore part of the cover bonus; Phase 3 added the `cover_ignore` weapon
// field, retuned the staged grenadier (gl_40 cover_ignore 0.75, suppression 120 -> 300), and
// re-froze probe 9's bands from that run (numbers.md, "Phase 3"). The claim now MEETS.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  clusterClaims,
  clusterTable,
  coverClaims,
  coverTable,
  DEFERRED,
  detectClaims,
  detectTable,
  duelTable,
  nlosConductClaims,
  nlosConductTable,
  nlosReachClaims,
  nlosReachTable,
  nonClaimReason,
  OBSERVERS,
  q11Note,
  stagedUnit,
  NINE,
  attackerFor,
  main,
  parseSwitches,
  statsOf,
  trackClaims,
  trackRow,
  trackTable,
  TANK_MODES,
  tunnelClaims,
  tunnelTable,
  type ClusterTable,
  type CoverTable,
  type DetectTable,
  type DuelTable,
  type NlosConductTable,
  type NlosReachTable,
  type Observer,
  type TankMode,
} from './special-units-probes';

/** +/-15% on a tick count (E5's band). */
const band = (x: number): readonly [number, number] => [Math.floor(x * 0.85), Math.ceil(x * 1.15)];

/** First identified tick (20 ticks/s), measured 22 Oct, claim cells only. Infinity = never found. */
const CAMO_TICKS: Record<string, Record<number, number>> = {
  'sarim_rifles/ambush': { 4: 62, 6: 142, 8: 248 },
  'sarim_rifles/moving': { 4: 21, 6: 49, 8: Infinity },
  'sarim_rifles/firing': { 4: 31, 6: 70, 8: 124 },
  'atgm_cell/ambush': { 4: 65, 6: 147, 8: 265 },
  'atgm_cell/moving': { 4: 22, 6: 51, 8: 96 },
  'atgm_cell/firing': { 4: 33, 6: 72, 8: 132 },
  'rpg_team/ambush': { 4: 85, 6: 189 },
  'rpg_team/moving': { 4: 29, 6: 69 },
  'rpg_team/firing': { 4: 37, 6: 84 },
};
const LAVI_TICKS: Record<string, Record<number, number>> = {
  'sarim_rifles/ambush': { 4: 34, 6: 76, 8: 137 },
  'sarim_rifles/moving': { 4: 12, 6: 26, 8: 47 },
  'sarim_rifles/firing': { 4: 17, 6: 38, 8: 69 },
  'atgm_cell/ambush': { 4: 36, 6: 80, 8: 142 },
  'atgm_cell/moving': { 4: 12, 6: 27, 8: 49 },
  'atgm_cell/firing': { 4: 18, 6: 40, 8: 71 },
  'rpg_team/ambush': { 4: 46, 6: 104 },
  'rpg_team/moving': { 4: 16, 6: 36 },
  'rpg_team/firing': { 4: 23, 6: 52 },
};

describe('SU probe 1: the camouflaged Lavi is found later (staged mbt_lavi_camo)', () => {
  let t: DetectTable;
  beforeAll(() => {
    t = detectTable(stagedUnit('mbt_lavi_camo'));
  });

  it('is found later than the Lavi in every claimable cell', () => {
    expect(detectClaims(t).join('\n')).toBe('');
  });

  it('claims cover exactly the pinned cells (no cell dropped into a non-claim by accident)', () => {
    const claimed: string[] = [];
    for (const o of OBSERVERS) {
      for (const m of TANK_MODES) {
        for (const r of [4, 6, 8]) if (nonClaimReason(t, o, r, m) === null) claimed.push(`${o}/${m}/${r}`);
      }
    }
    const pinned = Object.keys(CAMO_TICKS).flatMap((k) => Object.keys(CAMO_TICKS[k]).map((r) => `${k}/${r}`));
    expect(claimed.sort()).toEqual(pinned.sort());
  });

  for (const [key, ranges] of Object.entries(CAMO_TICKS)) {
    const [o, m] = key.split('/') as [Observer, TankMode];
    for (const [r, ticks] of Object.entries(ranges)) {
      it(`camo is first identified inside its band (${key}, ${r} tiles)`, () => {
        const c = t.mbt_lavi_camo[o][m][Number(r)];
        if (!Number.isFinite(ticks)) {
          expect(c.found).toBe(0);
          return;
        }
        const [lo, hi] = band(ticks);
        expect(c.found).toBe(c.seeds);
        expect(c.median).toBeGreaterThanOrEqual(lo);
        expect(c.median).toBeLessThanOrEqual(hi);
      });
      it(`the Lavi control is first identified inside its band (${key}, ${r} tiles)`, () => {
        const [lo, hi] = band(LAVI_TICKS[key][Number(r)]);
        const c = t.mbt_lavi[o][m][Number(r)];
        expect(c.median).toBeGreaterThanOrEqual(lo);
        expect(c.median).toBeLessThanOrEqual(hi);
      });
    }
  }

  it('is NOT hidden while parked in ambush: every in-sight cell finds it (the "only by firing" claim does not hold)', () => {
    for (const o of OBSERVERS) {
      for (const r of [4, 6]) expect(t.mbt_lavi_camo[o].ambush[r].found, `${o} ${r}`).toBe(t.mbt_lavi_camo[o].ambush[r].seeds);
    }
  });
});

describe('SU probe 2: spg_long_range vs rocket_battery, a drone spotting for each side', () => {
  let t: DuelTable;
  beforeAll(() => {
    t = duelTable(stagedUnit('spg_long_range'));
  });

  // Re-frozen 22 Oct (Phase 2) after the lead's ruling cut howitzer_155 from 320 to 280 damage
  // (the Grad has 320 hp), range unchanged at 28. The 30/30 and the hp are unchanged: the Grad is
  // outranged above 20 tiles and the SPG's 1400 hp outlasts its 240-damage salvo at 20.
  it('wins every seed at every range 20-28, and loses no hp doing it (measured 22 Oct: 30/30, hp 1.00)', () => {
    for (const r of [20, 22, 24, 26, 28]) {
      expect(t[r].spgWins, `${r}`).toBe(30);
      expect(t[r].gradWins, `${r}`).toBe(0);
      expect(t[r].spgHp, `${r}`).toBeGreaterThanOrEqual(0.95);
    }
  });

  it('kills the Grad in a measured time (mean seconds to the first gun falling, +/-15%)', () => {
    const measured: Record<number, number> = { 20: 32.7, 22: 34.1, 24: 33.3, 26: 35.8, 28: 34.9 };
    for (const [r, s] of Object.entries(measured)) {
      const got = t[Number(r)].meanTicks / 20;
      expect(got, `${r}`).toBeGreaterThanOrEqual(s * 0.85);
      expect(got, `${r}`).toBeLessThanOrEqual(s * 1.15);
    }
  });

  it('never kills the Grad with one round: 2 or 3 rounds hurt it on every seed (the 280-damage ruling)', () => {
    for (const r of [20, 22, 24, 26, 28]) {
      expect(t[r].hitsToKillMin, `${r}`).toBe(2);
      expect(t[r].hitsToKillMax, `${r}`).toBe(3);
    }
  });

  it('reports Q11 as triggered (REPORT only: the range is not retuned here)', () => {
    expect(q11Note(t)).toMatch(/Q11 TRIGGERED/);
  });
});

describe('SU probe 9: the grenadier against cover (staged inf_grenadier)', () => {
  let t: CoverTable;
  beforeAll(() => {
    t = coverTable(stagedUnit('inf_grenadier'));
  });

  it('MEETS: the advantage over inf_squad is larger against cover than in the open', () => {
    expect(coverClaims(t)).toEqual([]);
  });

  it('net margins sit inside their bands (+/-15%, re-frozen 22 Oct, Phase 3)', () => {
    // grenadier open 0.570, cover2 0.181; inf_squad open -0.073, cover2 -0.503; advantage open 0.643, cover2 0.684
    const near = (got: number, want: number) => {
      const w = Math.abs(want) * 0.15;
      expect(got).toBeGreaterThanOrEqual(want - w);
      expect(got).toBeLessThanOrEqual(want + w);
    };
    near(t.grenadier.open.margin, 0.57);
    near(t.grenadier.cover2.margin, 0.181);
    near(t.inf_squad.open.margin, -0.073);
    near(t.inf_squad.cover2.margin, -0.503);
    near(t.advantage.open, 0.643);
    near(t.advantage.cover2, 0.684);
  });

  it('on damage dealt the grenadier multiplies further against cover (printed, not a claim)', () => {
    expect(t.dealtRatio.cover2).toBeGreaterThan(t.dealtRatio.open);
    // open 3.07x, cover2 49.81x (inf_squad deals 0.006 of the militia's hp there: a small
    // denominator, so this ratio moves a lot for a little).
    expect(t.dealtRatio.open).toBeGreaterThan(2.6);
    expect(t.dealtRatio.open).toBeLessThan(3.6);
    expect(t.dealtRatio.cover2).toBeGreaterThan(42.3);
    expect(t.dealtRatio.cover2).toBeLessThan(57.3);
  });

  it('the field carries the claim: without cover_ignore, or at the old suppression, it misses', () => {
    // Controls measured 22 Oct: cover_ignore removed -> cover2 0.082 vs open 0.643;
    // suppression back at 120 -> cover2 0.126 vs open 0.548. Both changes are needed.
    const g = stagedUnit('inf_grenadier');
    const without = structuredClone(g);
    delete without.weapons?.[0].cover_ignore;
    expect(coverClaims(coverTable(without))).toHaveLength(1);
    const oldSupp = structuredClone(g);
    if (oldSupp.weapons) oldSupp.weapons[0].suppression = 120;
    expect(coverClaims(coverTable(oldSupp))).toHaveLength(1);
    // Two more full cover tables (240 fights): well under a second alone, but the whole
    // suite runs 743 files in parallel.
  }, 60_000);
});

describe('SU probe 10: the robot dog finds a pre_dug route (synthetic map)', () => {
  const t = tunnelTable(stagedUnit('ugv_recon_dog'));

  it('finds it after the recon_drone and before yahalom_squad', () => {
    expect(tunnelClaims(t).join('\n')).toBe('');
  });

  it('identifies it inside its band (+/-15%; measured 22 Oct: drone 92, dog 217, yahalom 425)', () => {
    for (const [c, want] of [['recon_drone', 92], ['ugv_recon_dog', 217], ['yahalom_squad', 425]] as const) {
      const [lo, hi] = band(want);
      expect(t[c], c).toBeGreaterThanOrEqual(lo);
      expect(t[c], c).toBeLessThanOrEqual(hi);
    }
  });
});

/** +/-15% on a measured float; zero stays exactly zero. */
const near = (got: number, want: number, label = ''): void => {
  if (want === 0) {
    expect(got, label).toBe(0);
    return;
  }
  expect(got, label).toBeGreaterThanOrEqual(want * 0.85);
  expect(got, label).toBeLessThanOrEqual(want * 1.15);
};

describe('SU probe 4a: at_nlos_team reaches a target behind a wall, a drone spotting (E2)', () => {
  let t: NlosReachTable;
  beforeAll(() => {
    t = nlosReachTable(stagedUnit('at_nlos_team'));
  });

  it('kills most seeds and the flag-stripped control never fires', () => {
    expect(nlosReachClaims(t).join('\n')).toBe('');
  });

  for (const k of ['rocket_battery', 'atgm_cell'] as const) {
    it(`${k}: kills >= 16 of 20 (measured 19), spotted 20/20, time and rounds inside their bands (22 Oct)`, () => {
      const n = t.nlos[k];
      expect(n.seeds).toBe(20);
      expect(n.kills).toBeGreaterThanOrEqual(16);
      expect(n.spotted).toBe(20);
      near(n.meanS ?? 0, k === 'rocket_battery' ? 21.4 : 21.5, 'seconds');
      near(n.rounds, 1.65, 'rounds');
    });
    it(`${k}: the control never fires, never kills, and still sees the target (the wall stops the shot, not the spotting)`, () => {
      const c = t.control[k];
      expect(c.rounds).toBe(0);
      expect(c.kills).toBe(0);
      expect(c.spotted).toBe(20);
    });
  }
});

describe('SU probe 4b: Conduct lost killing an atgm_cell inside a flagged zone (E2)', () => {
  let t: NlosConductTable;
  beforeAll(() => {
    t = nlosConductTable(stagedUnit('at_nlos_team'));
  });

  it('the NLOS team loses less Conduct than mortar_team and kills', () => {
    expect(nlosConductClaims(t).join('\n')).toBe('');
  });

  it('inside the bands (measured 22 Oct: NLOS 20/20, 1.60 rounds, 0.00 lost; mortar 20/20, 4.35, 16.50, charged on 19)', () => {
    expect(t.nlos.kills).toBe(20);
    near(t.nlos.rounds, 1.6, 'nlos rounds');
    expect(t.nlos.lost).toBe(0);
    expect(t.nlos.seedsCharged).toBe(0);
    expect(t.mortar.kills).toBe(20);
    near(t.mortar.rounds, 4.35, 'mortar rounds');
    near(t.mortar.lost, 16.5, 'mortar lost');
    // Was 20. GH-707 P3: the atgm_cell (2 men) now sheds a wounded man at half hp; on one
    // seed of 20 the mortar's rounds that cost Conduct land after a different man is down.
    expect(t.mortar.seedsCharged).toBe(19);
  });
});

describe('SU probe 11: spg_cluster, the lead\'s four claims (E3)', () => {
  let t: ClusterTable;
  beforeAll(() => {
    t = clusterTable(stagedUnit('spg_cluster'));
  });

  it('MET since the retune (rof 2 -> 5, the lead, 22 Oct): it destroys half of open infantry and of a technical in 90 s', () => {
    // Was a known miss at rof 2 (0.347 / 0.248 over 3 rounds).
    expect(clusterClaims(t)).toEqual([]);
  });

  it('open infantry, technical and the unitary control sit inside their bands (re-frozen at rof 5, 22 Oct)', () => {
    const c = t.cluster;
    near(c.infantry.hpLost, 0.82, 'infantry hp'); // Was 0.347 at rof 2.
    near(c.infantry.perRound, 0.103, 'infantry per round'); // Was 0.116.
    near(c.technical.hpLost, 0.709, 'technical hp'); // Was 0.248.
    near(c.technical.perRound, 0.09, 'technical per round'); // Was 0.083.
    near(t.unitary.hpLost, 0.43, 'unitary hp'); // Was 0.175.
    near(t.unitary.perRound, 0.054, 'unitary per round'); // Was 0.058.
    near(c.technical.rounds, 7.9, 'technical rounds');
    for (const r of [c.infantry, c.house, c.armour, t.unitary]) near(r.rounds, 8, 'rounds'); // Was 3.
  });

  it('the cluster destroys more per round than the unitary draft: what E3 buys (about 2x)', () => {
    expect(t.cluster.infantry.perRound).toBeGreaterThan(t.unitary.perRound * 1.7);
  });

  it('a garrisoned house: the men lose 0 hp, the house loses 0, the men ARE suppressed (Q7 and the ruling)', () => {
    const h = t.cluster.house;
    expect(h.garrisoned).toBeCloseTo(2, 9);
    expect(h.rounds).toBeGreaterThan(0);
    expect(h.hpLostMax).toBe(0);
    expect(h.houseLost).toBe(0);
    near(h.peakSupp, 0.059, 'house peak suppression'); // Was 0.045 at rof 2.
  });

  it('an armoured column loses 0 hp, and is suppressed', () => {
    const a = t.cluster.armour;
    expect(a.rounds).toBeGreaterThan(0);
    expect(a.hpLostMax).toBe(0);
    near(a.peakSupp, 0.315, 'armour peak suppression'); // Was 0.236 at rof 2.
  });

  it('Conduct near civilians: cluster >= unitary per round (rof 5: 5.63 vs 3.00, 45.0 vs 24.0 over 8 rounds)', () => {
    const { cluster: c, unitary: u } = t.conduct;
    expect(c.perRound).toBeGreaterThanOrEqual(u.perRound);
    near(c.perRound, 5.63, 'cluster per round'); // Was 5.60 at rof 2.
    near(u.perRound, 3, 'unitary per round');
    near(c.lost, 45, 'cluster lost'); // Was 16.8 over 3 rounds.
    near(u.lost, 24, 'unitary lost'); // Was 9.
    // At rof 5 the cluster kills a civilian 2 tiles off in 3 of 10 seeds (was 0 at rof 2); the
    // scene's civilian_casualty_penalty is 0, so Conduct above is the ordnance rule alone.
    // Was 0.2. GH-707 P3: a civilian hit to zero now goes down in place on a won roll, and
    // a downed civilian dies to any later round: 3 of 10 seeds end with one dead (was 2).
    expect(c.civDead).toBeCloseTo(0.3, 9);
    expect(u.civDead).toBe(0);
  });
});

describe('SU probes: deferred units', () => {
  it('lists exactly the three that need E1 (units 4 and 11 are measured now, Phase 7)', () => {
    expect(DEFERRED.map((d) => d.unit).sort()).toEqual(['air_medevac_heli', 'inf_medic_squad', 'veh_ambulance'].sort());
  });
});

// ---------------------------------------------------------------------------
// GH-1144: the --max-tier switch and probe 12 (the nine bought-only units' tracks at max tier, REPORT ONLY).
// ---------------------------------------------------------------------------
describe('GH-1144: the --max-tier switch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = 0;
  });

  it('parses --max-tier, defaults to off, and throws on anything else (a switch must never be silently ignored)', () => {
    expect(parseSwitches([])).toEqual({ maxTier: false });
    expect(parseSwitches(['--max-tier'])).toEqual({ maxTier: true });
    expect(parseSwitches(['--', '--max-tier']), 'pnpm passes its own -- through').toEqual({ maxTier: true });
    expect(() => parseSwitches(['--max-teir'])).toThrow(/unknown switch "--max-teir"/);
    expect(() => parseSwitches(['--max-tier', '--seeds=9'])).toThrow(/unknown switch/);
  });

  it('bakes every one of the nine at a higher hp and a different unit; a unit with no track is returned as it is', () => {
    expect(NINE).toHaveLength(9);
    for (const id of NINE) {
      const base = stagedUnit(id);
      // Snapshotted BEFORE the max-tier call: a landed unit is the registered object itself, so a bake that leaked into it in place would
      // change `base` too, and a lazy `JSON.stringify(base)` taken afterwards would still equal the leaked default.
      const baseJson = JSON.stringify(base);
      const baseHp = statsOf(base).hp;
      const max = stagedUnit(id, { maxTier: true });
      expect(JSON.stringify(max), `${id}: --max-tier changed nothing`).not.toBe(baseJson);
      expect(statsOf(max).hp, `${id} hp at max tier`).toBeGreaterThan(baseHp);
      expect(JSON.stringify(stagedUnit(id)), `${id}: the default is untouched`).toBe(baseJson);
    }
    expect(JSON.stringify(stagedUnit('sarim_rifles', { maxTier: true }))).toBe(JSON.stringify(stagedUnit('sarim_rifles')));
  });

  it('reaches the probes: the CLI with --max-tier prints its header and a different camo-Lavi row, and fails nothing it did not before', () => {
    const lines = (argv: string[]): { out: string[]; fails: string[] } => {
      const out: string[] = [];
      vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void out.push(a.join(' ')));
      const fails = main(argv);
      vi.restoreAllMocks();
      return { out, fails };
    };
    const plain = lines([]);
    const max = lines(['--max-tier']);
    expect(plain.out.some((l) => l.includes('MAX TIER'))).toBe(false);
    expect(max.out.some((l) => l.includes('su probes at MAX TIER'))).toBe(true);
    const camoRows = (o: string[]) => o.filter((l) => /^\S+\s+\S+\s+mbt_lavi_camo\s/.test(l));
    expect(camoRows(plain.out).length).toBeGreaterThan(0);
    // GH-2029 (turret traverse): the camo Lavi's max-tier edge used to show in the probe-1 `firing` rows (a quieter shot); now the gun swings onto the observer first, so it is found
    // before it fires and those rows read the same with and without the switch. The switch is read off the rows it still moves: the grenadier's margins (probe 5) and the NLOS rows.
    const grenadierRows = (o: string[]) => o.filter((l) => /^(inf_grenadier|at_nlos_team|rocket_battery|atgm_cell)\s/.test(l) && !/mbt_lavi_camo/.test(l));
    expect(grenadierRows(plain.out).length).toBeGreaterThan(0);
    expect(grenadierRows(max.out), 'the grenadier and NLOS rows are the same with and without the switch: it was ignored').not.toEqual(grenadierRows(plain.out));
    expect(plain.fails).toEqual([]);
    expect(max.fails).toEqual([]);
  }, 120_000);
});

describe('SU probe 12 (GH-1144): the nine at max tier against base, report only', () => {
  const rows = trackTable(NINE); // the CLI's own seed count: 8 seeds cannot separate the camo Lavi's gun (1131.25 both tiers)
  const claims = trackClaims(rows);

  it('has a row for each of the nine, with the staged tracks and an attacker read from the unit\'s data', () => {
    expect(rows.map((r) => r.id)).toEqual([...NINE]);
    for (const r of rows) {
      expect(r.tracks, r.id).toEqual(expect.arrayContaining(['armour', 'sensors']));
      expect(r.stats.max.hp).toBeGreaterThan(r.stats.base.hp);
    }
    const attacker = (id: string) => rows.find((r) => r.id === id)?.attacker;
    expect(attacker('air_medevac_heli')).toBe('manpad_team'); // air domain
    expect(attacker('inf_medic_squad')).toBe('gun_truck'); // soft hull
    expect(attacker('mbt_lavi_camo')).toBe('atgm_cell'); // hard hull
    expect(attackerFor(stagedUnit('veh_ambulance'))).toBe('atgm_cell');
  });

  it('the three armed units with a firepower track deal more damage at max tier, and no other unit has a fire reading', () => {
    for (const r of rows) {
      if (['at_nlos_team', 'inf_grenadier', 'mbt_lavi_camo'].includes(r.id)) {
        expect(r.fire, r.id).not.toBeNull();
        expect(r.fire!.max, `${r.id} firepower`).toBeGreaterThan(r.fire!.base);
      } else expect(r.fire, r.id).toBeNull();
    }
  });

  it('reports claims but never fails the run: the misses are printed and the CLI returns no failures', () => {
    expect(claims.length).toBeGreaterThan(40);
    const out: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void out.push(a.join(' ')));
    const fails = main(['--max-tier']);
    vi.restoreAllMocks();
    process.exitCode = 0;
    expect(out.some((l) => l.startsWith('probe 12 (report only, never fails the run)'))).toBe(true);
    expect(fails.filter((f) => /probe 12|armour gain|sensors gain|firepower gain/.test(f))).toEqual([]);
    expect(fails).toEqual([]);
  }, 120_000);

  it('can see a bad track: a worse hull, blinder sensors and a crippled gun each produce a miss', () => {
    type Editable = { hull: { hp: number }; sensors: { sight_tiles: number; optics: number }; weapons: { accuracy: number }[] };
    const worse = (id: string, edit: (j: Editable) => void) => {
      const base = stagedUnit(id);
      const max = JSON.parse(JSON.stringify(stagedUnit(id, { maxTier: true }))) as typeof base;
      edit(max as unknown as Editable);
      return trackClaims([trackRow(id, base, max, 8)]).filter((c) => !c.ok).map((c) => c.claim);
    };
    expect(worse('spg_long_range', (j) => { j.hull.hp = 700; }), 'a howitzer with HALF its hp').toContain('tracks apply');
    expect(worse('ugv_recon_dog', (j) => { j.sensors.sight_tiles = 2; j.sensors.optics = 0.2; }), 'a dog that can barely see').toContain('sensors 10t');
    expect(worse('at_nlos_team', (j) => { j.weapons[0].accuracy = 0.001; }), 'an NLOS gun that cannot hit').toContain('firepower');
  });
});
