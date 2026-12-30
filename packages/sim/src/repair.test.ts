// GH-10 S2: the ordered repair (the repair design ruled on GH-10, docs/superpowers/specs/2026-12-20-repair-resupply-design.md §2):
// the `repair` order and its gate, the walk to the flank, the capsule reach, the three steps and the hp alongside, the hit and move
// resets, the stand-by repairer, the end of a job, the hash latch and a snapshot round trip. Every expected number is a literal with its
// hand arithmetic beside it; columns are written through `sim.state` or a test-only cast, never through a seam added to the sim.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DW_DEVICE } from './device-world.test-helper';
import { fx, type Fx } from './fixed';
import type { FormationJson } from './formation-template';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { encodeSim, restoreSim } from './snapshot';
import {
  FIELD_FIX_TICKS,
  REPAIR_FIELD_FIX_RATE,
  REPAIR_FLANK_CLEAR,
  REPAIR_GAP,
  REPAIR_STEP_GEAR,
  REPAIR_STEP_GUN,
  REPAIR_STEP_HP,
  REPAIR_STEP_STUCK,
} from './tuning';

const SENSORS = { optics: 1, sight_tiles: 2, signature: 1 };
const BLOCK = { component_s: 30, hp_per_s: 0.01, hp_cap: 0.85 };
/** The Lavi's footprint (GH-421): a segment 2 x (1.03 - 0.57) = 0.92 long, radius 0.57, centred 0.22 behind the position. */
const LAVI: UnitTypeJson = {
  id: 'r_lavi', role: 'mbt', hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: 1.03, half_width_tiles: 0.57, centre_along_tiles: -0.22 } },
  sensors: SENSORS,
};
const WHEELED: UnitTypeJson = { ...LAVI, id: 'r_wheeled', mobility: { ...LAVI.mobility, gear: 'wheels' } };
const HELI: UnitTypeJson = { ...LAVI, id: 'r_heli', role: 'gunship', mobility: { speed_tiles_s: 1, domain: 'air' } };
/** A foot repairer (role `engineer` is a foot role): a point on the reach test. */
const ENGINEER: UnitTypeJson = {
  id: 'r_engineer', role: 'engineer', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 }, sensors: SENSORS, abilities: ['repair'], repair: BLOCK,
};
/** The D9's footprint and its authored `wheeled`: a vehicle repairer, a capsule on the reach test. */
const DOZER: UnitTypeJson = {
  ...ENGINEER, id: 'r_dozer', hull: { hp: 2000, armor: { front: 100, side: 100, rear: 100 } },
  mobility: { speed_tiles_s: 1, wheeled: true, footprint: { half_length_tiles: 1.14, half_width_tiles: 0.73 } },
};
const NO_BLOCK: UnitTypeJson = { ...ENGINEER, id: 'r_no_block', repair: undefined };
const RIFLES: UnitTypeJson = { ...ENGINEER, id: 'r_rifles', role: 'infantry', abilities: [], repair: undefined };

interface Internals {
  applyDamage(t: number, d: Fx, by: number): void;
  repairAdjacent(r: number, p: number): boolean;
  repairLineClear(x: Fx, y: Fx, p: number): boolean;
  repairTarget: Int32Array;
  repairBy: Int32Array;
  repairStep: Uint8Array;
  repairTicks: Int32Array;
  repairLive: boolean;
  routed: Uint8Array;
  carriedBy: Int32Array;
  garrisonedIn: Int32Array;
  tunnelIn: Int32Array;
}
const I = (sim: Sim): Internals => sim as unknown as Internals;

function world() {
  const sim = new Sim({ seed: 10, width: 48, height: 32, capacity: 32 });
  const u = {
    lavi: sim.addUnitType(LAVI),
    wheeled: sim.addUnitType(WHEELED),
    heli: sim.addUnitType(HELI),
    engineer: sim.addUnitType(ENGINEER),
    dozer: sim.addUnitType(DOZER),
    noBlock: sim.addUnitType(NO_BLOCK),
    rifles: sim.addUnitType(RIFLES),
  };
  return { sim, u };
}

function run(sim: Sim, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...sim.tick());
  return out;
}

function hit(sim: Sim, id: number): void {
  I(sim).applyDamage(id, fx.fromInt(1), -1);
}

/**
 * A Lavi at (20.5, 15.5) facing east, and an engineer already on its north flank point: the footprint's centre is 0.22 behind the
 * position, (20.28, 15.5), and the flank is 0.57 + 0 + 0.25 = 0.82 out along the side normal (0, 1), so (20.28, 16.32): a gap of 0.25.
 */
function bay(opts: { stuck?: boolean; slowed?: boolean; gunOut?: boolean; hpFrac?: number } = {}) {
  const { sim, u } = world();
  const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
  const eng = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(16.32));
  if (opts.stuck) sim.state.mobilityKilled[hull] = 1;
  if (opts.slowed) sim.state.mobilityDamaged[hull] = 1;
  if (opts.gunOut) sim.debugDisableFirepower(hull);
  sim.state.hp[hull] = fx.mul(fx.fromInt(3000), fx.from(opts.hpFrac ?? 1));
  return { sim, u, hull, eng };
}

describe('GH-10 S2: the job numbers, converted once at load', () => {
  it('tuning: a 0.5-tile gap, a 0.25-tile flank clearance, the field fix at 3 a tick', () => {
    expect(REPAIR_GAP).toBe(32768); // 0.5 x 65536
    expect(REPAIR_FLANK_CLEAR).toBe(16384); // 0.25 x 65536
    expect(REPAIR_FIELD_FIX_RATE).toBe(3); // 1800 / 3 = 600 ticks = 30 s
  });

  it('30 s is 600 ticks, 1%/s is 33 a tick (the aura rounding: (655 + 10) / 20), 0.85 is 55706', () => {
    const { sim, u } = world();
    const t = sim.unitTypes[u.engineer];
    expect(t.repair).toEqual({ componentTicks: 600, hpRate: 33, hpCap: 55706 });
  });

  it('null without the ability or without the block; a block out of bounds throws', () => {
    const { sim, u } = world();
    expect(sim.unitTypes[u.noBlock].repair).toBeNull();
    expect(sim.unitTypes[u.rifles].repair).toBeNull();
    const s2 = new Sim({ seed: 1, width: 8, height: 8, capacity: 4 });
    const blockNoAbility = s2.addUnitType({ ...RIFLES, id: 'r_block_only', repair: BLOCK });
    expect(s2.unitTypes[blockNoAbility].repair).toBeNull();
    for (const bad of [{ ...BLOCK, component_s: 0 }, { ...BLOCK, hp_per_s: 0 }, { ...BLOCK, hp_per_s: 0.06 }, { ...BLOCK, hp_cap: 0.6 }, { ...BLOCK, hp_cap: 1.1 }]) {
      expect(() => s2.addUnitType({ ...ENGINEER, id: `r_bad_${bad.component_s}_${bad.hp_per_s}_${bad.hp_cap}`, repair: bad })).toThrow(/repair\./);
    }
    // The schema's own bounds load (`unit.schema.json`: component_s 1..600, hp_per_s at most 0.05, hp_cap 0.7..1): the loader's
    // Q16.16 comparison rounds them as `fx.from` does, so none is refused at its edge.
    for (const edge of [{ ...BLOCK, component_s: 1 }, { ...BLOCK, component_s: 600 }, { ...BLOCK, hp_per_s: 0.05 }, { ...BLOCK, hp_cap: 0.7 }, { ...BLOCK, hp_cap: 1 }]) {
      expect(() => s2.addUnitType({ ...ENGINEER, id: `r_edge_${edge.component_s}_${edge.hp_per_s}_${edge.hp_cap}`, repair: edge })).not.toThrow();
    }
  });

  it('the shipped data: the engineer and the D9 take the job, with the ruled numbers', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '../../../data/units/kdf');
    const sim = new Sim({ seed: 1, width: 8, height: 8, capacity: 4 });
    for (const id of ['demo_squad', 'dozer_d9']) {
      const ti = sim.addUnitType(JSON.parse(readFileSync(join(root, `${id}.json`), 'utf8')) as UnitTypeJson);
      expect([id, sim.unitTypes[ti].repair]).toEqual([id, { componentTicks: 600, hpRate: 33, hpCap: 55706 }]);
    }
    const lavi = sim.addUnitType(JSON.parse(readFileSync(join(root, 'mbt_lavi.json'), 'utf8')) as UnitTypeJson);
    expect(sim.unitTypes[lavi].repair).toBeNull();
  });
});

describe('GH-10 S2: the gate (canRepairHull)', () => {
  it('a damaged own ground vehicle: stuck, slowed, gun-out, or hp under 0.85', () => {
    for (const opts of [{ stuck: true }, { slowed: true }, { gunOut: true }, { hpFrac: 0.84 }]) {
      const { sim, hull, eng } = bay(opts);
      expect([opts, sim.canRepairHull(eng, hull)]).toEqual([opts, true]);
    }
  });

  it('refuses a sound hull at or above the ceiling, itself, an enemy, an aircraft, a foot unit and a dead hull', () => {
    const { sim, u, hull, eng } = bay({ hpFrac: 0.86 });
    expect(sim.canRepairHull(eng, hull)).toBe(false); // sound, 0.86 >= 0.85
    sim.state.hp[hull] = fx.mul(fx.fromInt(3000), 55706); // exactly the ceiling
    expect(sim.canRepairHull(eng, hull)).toBe(false);
    sim.state.mobilityDamaged[hull] = 1;
    expect(sim.canRepairHull(eng, hull)).toBe(true); // the control: the same hull, slowed
    const dozer = sim.spawn(u.dozer, 0, fx.from(10.5), fx.from(10.5));
    sim.state.mobilityKilled[dozer] = 1;
    expect(sim.canRepairHull(dozer, dozer)).toBe(false); // itself
    expect(sim.canRepairHull(eng, dozer)).toBe(true); // a damaged D9 is a hull too
    const foe = sim.spawn(u.lavi, 1, fx.from(30.5), fx.from(10.5));
    sim.state.mobilityKilled[foe] = 1;
    expect(sim.canRepairHull(eng, foe)).toBe(false);
    const heli = sim.spawn(u.heli, 0, fx.from(30.5), fx.from(20.5));
    sim.state.mobilityKilled[heli] = 1;
    expect(sim.canRepairHull(eng, heli)).toBe(false); // D8: no aircraft
    const squad = sim.spawn(u.rifles, 0, fx.from(5.5), fx.from(5.5));
    sim.state.hp[squad] = fx.fromInt(100);
    expect(sim.canRepairHull(eng, squad)).toBe(false); // a foot unit
    sim.debugKill(hull);
    expect(sim.canRepairHull(eng, hull)).toBe(false);
  });

  it('refuses a repairer without the block, a routed one, and an id out of range', () => {
    const { sim, u, hull, eng } = bay({ stuck: true });
    const plain = sim.spawn(u.noBlock, 0, fx.from(20.28), fx.from(14.68));
    expect(sim.canRepairHull(plain, hull)).toBe(false); // the ability, no block
    I(sim).routed[eng] = 1;
    expect(sim.canRepairHull(eng, hull)).toBe(false);
    expect(sim.canRepairHull(-1, hull)).toBe(false);
    expect(sim.canRepairHull(eng, 999)).toBe(false);
  });
});

// The design's §2.2: both the repairer and the hull must be on the surface, not carried, not garrisoned and not underground. No order
// puts a unit in any of those places without first ending its job (any later order does), and no vehicle is ever carried or housed,
// so the columns are written directly: these are the gate's own six terms and nothing else reaches them.
// Mutations, one each: `this.carriedBy[r] < 0`, `this.garrisonedIn[r] < 0` or `this.tunnelIn[r] < 0` dropped from `repairerFit` (its
// own gate line and its own job line below go red); the same three for `p` dropped from `repairHull` (its own line, and no other).
describe('GH-10 design §2.2: the gate asks that both are on the surface', () => {
  const places = ['carriedBy', 'garrisonedIn', 'tunnelIn'] as const;

  it.each(places)('refuses a repairer whose %s says it is off the surface, and takes it again once it is back', (col) => {
    const { sim, hull, eng } = bay({ stuck: true });
    expect(sim.canRepairHull(eng, hull)).toBe(true);
    I(sim)[col][eng] = hull; // carried by the hull (id 0), or in house or route 0
    expect(sim.canRepairHull(eng, hull)).toBe(false);
    I(sim)[col][eng] = -1;
    expect(sim.canRepairHull(eng, hull)).toBe(true);
  });

  it.each(places)('refuses a hull whose %s says it is off the surface, and takes it again once it is back', (col) => {
    const { sim, hull, eng } = bay({ stuck: true });
    I(sim)[col][hull] = col === 'carriedBy' ? eng : 0; // carried by the engineer (never by itself), or in house or route 0
    expect(sim.canRepairHull(eng, hull)).toBe(false);
    I(sim)[col][hull] = -1;
    expect(sim.canRepairHull(eng, hull)).toBe(true);
  });

  // The job, not only the order: a worker found off the surface is no longer a repairer, and its job ends on the next tick with no
  // `done`. Mutation: `stepRepairers` no longer ending the job of a repairer `repairerFit` refuses (the job then stands for good).
  it.each(places)('a worker whose %s goes off the surface mid-step loses the job on the next tick, with no done', (col) => {
    const { sim, hull, eng } = bay({ slowed: true });
    // Structure 0, far from the bay, so that "garrisoned in 0" names a house that exists.
    sim.addStructure(sim.addStructureType({ id: 'r_house', hp_per_tile: 260, garrison_slots: 2 }), [28 * sim.width + 40], { owner: 0 });
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 100);
    expect(sim.repairJobOf(hull)).toMatchObject({ step: REPAIR_STEP_GEAR, ticks: 100, by: eng });
    I(sim)[col][eng] = col === 'carriedBy' ? hull : 0;
    const after = run(sim, 2);
    expect(sim.repairTargetOf(eng)).toBe(-1);
    expect(sim.repairJobOf(hull)).toBeNull();
    expect(I(sim).repairTicks[hull]).toBe(0);
    expect(after.filter((e) => e.kind === 'repaired')).toEqual([]);
    expect(sim.state.mobilityDamaged[hull]).toBe(1);
  });
});

describe('GH-10 S2: the reach is a gap from the footprint capsule (D6)', () => {
  // The Lavi at (20.5, 15.5) facing east: segment x 19.82..20.74 on y 15.5, radius 0.57.
  it('a foot repairer is a point: 0.45 from the capsule is adjacent, 0.55 is not', () => {
    const { sim, u } = world();
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    const near = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(16.52)); // 16.52 - 15.5 - 0.57 = 0.45
    const far = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(16.62)); // 0.55
    const tail = sim.spawn(u.engineer, 0, fx.from(18.82), fx.from(15.5)); // off the rear: 19.82 - 0.57 - 18.82 = 0.43
    expect(I(sim).repairAdjacent(near, hull)).toBe(true);
    expect(I(sim).repairAdjacent(far, hull)).toBe(false);
    expect(I(sim).repairAdjacent(tail, hull)).toBe(true);
  });

  it('a D9 is a capsule: nose to tail with centres 2.4 apart it is adjacent, which no 2-tile centre reach could be', () => {
    const { sim, u } = world();
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    // The D9's segment is its centre +- 0.41 (1.14 - 0.73), radius 0.73. Centre 22.90: gap 22.49 - 20.74 - 0.57 - 0.73 = 0.45.
    const near = sim.spawn(u.dozer, 0, fx.from(22.9), fx.from(15.5), 0);
    const far = sim.spawn(u.dozer, 0, fx.from(23.0), fx.from(25.5), 0); // a control, moved below
    sim.state.posY[far] = fx.from(15.5); // centre 23.00: gap 0.55
    expect(I(sim).repairAdjacent(near, hull)).toBe(true);
    expect(I(sim).repairAdjacent(far, hull)).toBe(false);
  });
});

describe('GH-10 S2: the order and its walk', () => {
  it('a repairer six tiles off walks to the nearer flank, stops adjacent and becomes the worker', () => {
    const { sim, u } = world();
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    const eng = sim.spawn(u.engineer, 0, fx.from(20.5), fx.from(21.5)); // north of the hull: the north flank is nearer
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1);
    expect(sim.repairTargetOf(eng)).toBe(hull);
    expect(sim.state.moving[eng]).toBe(1);
    run(sim, 200); // 6 tiles at 1 tile/s is 120 ticks
    expect(sim.state.moving[eng]).toBe(0);
    expect(I(sim).repairAdjacent(eng, hull)).toBe(true);
    expect(sim.state.posY[eng]).toBeGreaterThan(fx.from(15.5)); // the north flank, not the south
    expect(sim.repairJobOf(hull)).toMatchObject({ step: REPAIR_STEP_STUCK, by: eng, rate: REPAIR_FIELD_FIX_RATE });
  });

  it('the walk goes to the NEARER flank point: the north one, (20.28, 16.32), for a repairer north of the hull', () => {
    const { sim, u } = world();
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    const eng = sim.spawn(u.engineer, 0, fx.from(20.5), fx.from(21.5));
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1);
    const goal = sim as unknown as { goalX: Int32Array; goalY: Int32Array };
    // cx = 20.5 + cos(0) x -0.22, cy = 15.5; off = 0.57 + 0.25 = 0.82 along (-sin 0, cos 0) = (0, 1).
    expect(goal.goalX[eng]).toBe(fx.add(fx.from(20.5), fx.mul(fx.cos(0), fx.from(-0.22))));
    expect(goal.goalY[eng]).toBe(fx.add(fx.from(15.5), fx.mul(fx.cos(0), fx.add(fx.from(0.57), REPAIR_FLANK_CLEAR))));
  });

  it('a D9 whose nearer flank another vehicle stands on goes to the other one, and finishes the job', () => {
    // A slowed Lavi at (20.5, 12.5) facing east; its north flank point for a D9 is 0.57 + 0.73 + 0.25 = 1.55 out, (20.28, 14.05). A
    // parked Lavi 1.8, 2.1 or 2.5 north of it covers that point; the D9 comes from the north, so that flank is also the nearer.
    for (const off of [1.8, 2.1, 2.5]) {
      const { sim, u } = world();
      const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(12.5), 0);
      sim.state.mobilityDamaged[hull] = 1;
      sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(12.5 + off), 0);
      const d9 = sim.spawn(u.dozer, 0, fx.from(20.5), fx.from(21.5));
      sim.queueCommand({ kind: 'repair', ids: [d9], target: hull });
      run(sim, 1);
      expect((sim as unknown as { goalY: Int32Array }).goalY[d9]).toBeLessThan(fx.from(12.5)); // the south flank, (20.28, 10.95)
      const done = run(sim, 2000).filter((e) => e.kind === 'repaired' && e.step === 'done');
      expect(sim.state.mobilityDamaged[hull]).toBe(0);
      expect(done.map((e) => (e.kind === 'repaired' ? e.by : -1))).toEqual([d9]);
    }
  });

  it('it stops the moment it is adjacent (here at the nose, short of the flank point), and counts only once it is still', () => {
    const { sim, u } = world();
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    const eng = sim.spawn(u.engineer, 0, fx.from(30.5), fx.from(15.5)); // dead ahead: the flanks tie, the north one is taken
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    let prev = sim.state.fieldFixTicks[hull];
    let threes = 0;
    let threeWhileMoving = 0;
    for (let t = 0; t < 400; t++) {
      sim.tick();
      const d = sim.state.fieldFixTicks[hull] - prev;
      prev = sim.state.fieldFixTicks[hull];
      if (d === 3) {
        threes++;
        if (sim.state.moving[eng] !== 0) threeWhileMoving++;
      }
    }
    expect(sim.state.moving[eng]).toBe(0);
    expect(I(sim).repairAdjacent(eng, hull)).toBe(true);
    expect(sim.state.posX[eng]).toBeGreaterThan(fx.from(21)); // the nose ends at 20.74 + 0.57 = 21.31; the flank point is at 20.28
    expect(threes).toBeGreaterThan(0);
    expect(threeWhileMoving).toBe(0);
  });

  it('a refused order changes nothing: no job, no latch, the focus kept', () => {
    const { sim, u, hull, eng } = bay({ hpFrac: 1 }); // sound: the order is refused
    const ref = bay({ hpFrac: 1 });
    sim.queueCommand({ kind: 'move', ids: [eng], x: fx.from(30.5), y: fx.from(16.5) });
    ref.sim.queueCommand({ kind: 'move', ids: [ref.eng], x: fx.from(30.5), y: fx.from(16.5) });
    run(sim, 5);
    run(ref.sim, 5);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 5);
    run(ref.sim, 5);
    expect(sim.repairTargetOf(eng)).toBe(-1);
    expect(I(sim).repairLive).toBe(false);
    expect(sim.state.moving[eng]).toBe(1); // still walking its move
    expect(sim.hash()).toBe(ref.sim.hash()); // byte for byte the world that never sent it
    void u;
  });

  it('a refused repair keeps an attack focus (the focus release skips it, as it skips tend)', () => {
    const { sim, u } = world();
    const gunner = sim.addUnitType({
      ...ENGINEER, id: 'r_gunner',
      weapons: [{ id: 'r_rifle', type: 'small_arms', range_tiles: 6, accuracy: 0.5, damage: 10, rof_per_min: 60, penetration: 5 }],
    });
    const eng = sim.spawn(gunner, 0, fx.from(10.5), fx.from(10.5));
    const foe = sim.spawn(u.rifles, 1, fx.from(11.5), fx.from(10.5)); // inside the 2-tile sight, so it is identified
    const sound = sim.spawn(u.lavi, 0, fx.from(10.5), fx.from(20.5));
    sim.state.hp[foe] = fx.fromInt(4000); // let it live through the test (the hp is a soak, not a cap the test reads)
    run(sim, 40); // contact builds to identified
    expect(sim.canFocus(eng, foe)).toBe(true);
    sim.queueCommand({ kind: 'attack', ids: [eng], target: foe });
    run(sim, 1);
    expect(sim.state.focusTarget[eng]).toBe(foe);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: sound }); // refused: the hull is sound
    run(sim, 1);
    expect(sim.state.focusTarget[eng]).toBe(foe);
  });

  it('a refused repair keeps a formation member in its group; an accepted one takes it out (the fmLive exit skips the kind)', () => {
    const LINE: FormationJson = {
      id: 'r_line', label: 'formation.attack.name', blurb: 'formation.attack.blurb', factions: ['kdf', 'sarim'], verb: 'move', min_members: 2,
      elements: [{ classes: ['infantry'], shape: { kind: 'rank', spacing: 1, max_lateral: 3, rank_depth: 1 } }],
      march: { legs: true, leg_tiles: 8, pace: 'none', dress_s: 3 },
      arrival: { face: 'front', stance: 'none' },
      contact: { drill: 'press', call_radius_tiles: 12, quiet_s: 10 },
    };
    const { sim, hull, eng, u } = bay({ hpFrac: 1 }); // sound: a repair is refused
    sim.addFormationType(LINE);
    const eng2 = sim.spawn(u.engineer, 0, fx.from(10.5), fx.from(10.5));
    sim.queueCommand({ kind: 'move', ids: [eng, eng2], x: fx.from(30.5), y: fx.from(20.5), formation: 'r_line' });
    run(sim, 2);
    expect(sim.formationGroupOf(eng)).toBeGreaterThanOrEqual(0);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1);
    expect(sim.formationGroupOf(eng)).toBeGreaterThanOrEqual(0); // refused: still a member
    sim.state.mobilityDamaged[hull] = 1;
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1);
    expect(sim.formationGroupOf(eng)).toBe(-1); // accepted: out of its group
    expect(sim.repairTargetOf(eng)).toBe(hull);
  });

  it('any later order to the repairer drops the job; an order to the hull does not', () => {
    const { sim, hull, eng } = bay({ slowed: true });
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 10);
    sim.queueCommand({ kind: 'move', ids: [hull], x: fx.from(20.5), y: fx.from(15.5) });
    run(sim, 1);
    expect(sim.repairTargetOf(eng)).toBe(hull);
    sim.queueCommand({ kind: 'halt', ids: [eng] });
    run(sim, 1);
    expect(sim.repairTargetOf(eng)).toBe(-1);
    expect(sim.repairJobOf(hull)).toBeNull();
  });
});

// One designation at a time (the device design's §6.1): every accepted order that gives a team other work ends its defuse order and
// zeroes that clock (a shift-appended move, smoke and dig-in leave it). Of those, the repair order was the one that did not. No shipped type can both defuse and repair, so the world here authors
// one: a sapper with both, standing where it is beside the hull (a 0.48 gap) and inside the device's one-tile reach (0.95 from its
// centre, outside the 0.75 trigger).
// Mutations: the `defuseOrder` clear dropped from `beginRepair` (the team clears the device while it repairs: the first test red);
// the `defuseTicks` clear dropped (the clock reads 10 after the order: the first test red); the clear moved above the gate in the
// order's loop (a refused order ends the defuse: the second red); `defuse` added to the kinds the repair release skips (the third red).
describe('GH-7 x GH-10: a repair order ends a defuse order, and a refused one does not', () => {
  const SAPPER: UnitTypeJson = { ...ENGINEER, id: 'r_sapper', abilities: ['repair', 'defuse'], defuse_time_s: 3 };

  function sapperBay(opts: { slowed: boolean }) {
    const { sim, u } = world();
    const sapperType = sim.addUnitType(SAPPER);
    sim.addDeviceType(DW_DEVICE);
    const device = sim.addDevice('dw_charge', 20, 17, 1); // side 1's, centre (20.5, 17.5)
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    if (opts.slowed) sim.state.mobilityDamaged[hull] = 1;
    const sapper = sim.spawn(sapperType, 0, fx.from(20.5), fx.from(16.55));
    sim.queueCommand({ kind: 'defuse', ids: [sapper], device });
    let guard = 0;
    while (sim.defuseTicks[sapper] < 10 && guard++ < 200) sim.tick();
    return { sim, hull, sapper, device };
  }
  const defused = (events: SimEvent[]): number => events.filter((e) => e.kind === 'deviceDefused').length;

  it('ten ticks into a 60-tick defuse, a repair order ends it: the clock is zero, the device stays, and the hull is worked', () => {
    const { sim, hull, sapper, device } = sapperBay({ slowed: true });
    expect(sim.defuseTicks[sapper]).toBe(10);
    expect(sim.defuseTarget(sapper)).toBe(device);
    expect(sim.canRepairHull(sapper, hull)).toBe(true);
    sim.queueCommand({ kind: 'repair', ids: [sapper], target: hull });
    const first = run(sim, 1);
    expect(sim.repairTargetOf(sapper)).toBe(hull);
    expect(sim.defuseTarget(sapper)).toBe(-1);
    expect(sim.defuseTicks[sapper]).toBe(0);
    const later = run(sim, 100); // the 50 ticks the defuse had left, twice over
    expect(defused([...first, ...later])).toBe(0);
    expect(sim.deviceAlive(device)).toBe(true);
    expect(sim.repairJobOf(hull)).toMatchObject({ step: REPAIR_STEP_GEAR, by: sapper, ticks: 101 });
  });

  it('a refused repair (a sound hull) changes nothing: the defuse runs on and clears the device on its own clock', () => {
    const { sim, hull, sapper, device } = sapperBay({ slowed: false });
    expect(sim.canRepairHull(sapper, hull)).toBe(false);
    sim.queueCommand({ kind: 'repair', ids: [sapper], target: hull });
    run(sim, 1);
    expect(sim.repairTargetOf(sapper)).toBe(-1);
    expect(sim.defuseTarget(sapper)).toBe(device);
    expect(sim.defuseTicks[sapper]).toBe(11);
    const later = run(sim, 49); // 60 in all
    expect(defused(later)).toBe(1);
    expect(sim.deviceAlive(device)).toBe(false);
  });

  it('the other way round already held: a defuse order takes the sapper off its repair job', () => {
    const { sim, hull, sapper, device } = sapperBay({ slowed: true });
    sim.queueCommand({ kind: 'repair', ids: [sapper], target: hull });
    run(sim, 20);
    expect(sim.repairJobOf(hull)).toMatchObject({ step: REPAIR_STEP_GEAR, by: sapper });
    sim.queueCommand({ kind: 'defuse', ids: [sapper], device });
    run(sim, 2);
    expect(sim.repairTargetOf(sapper)).toBe(-1);
    expect(sim.repairJobOf(hull)).toBeNull();
    expect(sim.defuseTarget(sapper)).toBe(device);
    const later = run(sim, 60);
    expect(defused(later)).toBe(1);
  });
});

describe('GH-10 S2: the steps, in order, 30 s each, with hp alongside (D2, D3, D4)', () => {
  it('a stuck, gun-out Lavi at 30%: slowed at +599, sound at +1198, gun live at +1798, done at +1799', () => {
    const { sim, hull, eng } = bay({ stuck: true, gunOut: true, hpFrac: 0.3 });
    run(sim, 1); // tick 0, before the order
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    const t0 = sim.tickCount; // 1: the order's tick counts 3
    const ev = run(sim, 1801);
    const at = (pred: (e: SimEvent) => boolean) => ev.filter(pred).map((e) => e.tick);
    // STUCK: 1800 / 3 = 600 ticks, t0 .. t0 + 599. GEAR starts on that tick (the step is read off the hull after the field fix) and
    // takes 600: t0 + 599 .. t0 + 1198. GUN starts the tick after (the step is re-read next tick): t0 + 1199 .. t0 + 1798.
    expect(at((e) => e.kind === 'fieldFixed' && e.entity === hull)).toEqual([t0 + 599]);
    expect(at((e) => e.kind === 'repaired' && e.step === 'gear')).toEqual([t0 + 1198]);
    expect(at((e) => e.kind === 'repaired' && e.step === 'gun')).toEqual([t0 + 1798]);
    expect(at((e) => e.kind === 'repaired' && e.step === 'done')).toEqual([t0 + 1799]);
    expect(ev.filter((e) => e.kind === 'repaired').every((e) => e.kind === 'repaired' && e.by === eng)).toBe(true);
    // hp: 33 a tick of 3000 is 1.51 hp; 900 to 2550 takes 1093 ticks, well inside the 1799.
    expect(sim.state.hp[hull]).toBe(fx.mul(fx.fromInt(3000), 55706));
    expect(sim.state.mobilityKilled[hull]).toBe(0);
    expect(sim.state.mobilityDamaged[hull]).toBe(0);
    expect(sim.state.firepowerKilled[hull]).toBe(0);
    expect(sim.repairTargetOf(eng)).toBe(-1); // the job ended
    expect(sim.state.moving[eng]).toBe(0); // and it holds where it stands
  });

  it('hp climbs at the job rate (99000 raw a tick on 3000 hp), above field regen, to 0.85 and not past it', () => {
    const { sim, hull, eng } = bay({ hpFrac: 0.5 });
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1);
    const h0 = sim.state.hp[hull];
    run(sim, 10);
    expect(sim.state.hp[hull] - h0).toBe(10 * 99000); // fx.mul(3000 << 16, 33) = 3000 x 33 = 99000
    // GH-2939: the hp step has no clock; its rate says the job's hp rate runs (1), as it just did for ten ticks.
    expect(sim.repairJobOf(hull)).toEqual({ step: REPAIR_STEP_HP, ticks: 0, need: 0, rate: 1, by: eng });
    run(sim, 1200);
    expect(sim.state.hp[hull]).toBe(fx.mul(fx.fromInt(3000), 55706));
  });

  it('two repairers do not add: the clock is the hull\'s, worked by the lowest id; the stand-by takes over and the clock runs on', () => {
    const { sim, u, hull, eng } = bay({ slowed: true });
    const eng2 = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(14.68)); // the south flank
    sim.queueCommand({ kind: 'repair', ids: [eng, eng2], target: hull });
    run(sim, 100);
    expect(I(sim).repairBy[hull]).toBe(eng);
    expect(I(sim).repairTicks[hull]).toBe(100);
    expect(sim.repairJobOf(hull)).toEqual({ step: REPAIR_STEP_GEAR, ticks: 100, need: 600, rate: 1, by: eng });
    sim.queueCommand({ kind: 'halt', ids: [eng] }); // the worker leaves the job
    run(sim, 100);
    expect(I(sim).repairBy[hull]).toBe(eng2);
    expect(I(sim).repairTicks[hull]).toBe(200);
  });
});

describe('GH-10 S2: adjacent, still and quiet (D5)', () => {
  it('a hit on the hull zeroes the step clock; a finished step stays finished', () => {
    const { sim, hull, eng } = bay({ slowed: true, gunOut: true });
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 650); // GEAR done at 600
    expect(sim.state.mobilityDamaged[hull]).toBe(0);
    expect(I(sim).repairStep[hull]).toBe(REPAIR_STEP_GUN);
    expect(I(sim).repairTicks[hull]).toBe(50);
    hit(sim, hull);
    run(sim, 1);
    expect(I(sim).repairTicks[hull]).toBe(0);
    expect(sim.state.mobilityDamaged[hull]).toBe(0);
  });

  it('a hit on the repairer zeroes the step clock too', () => {
    const { sim, hull, eng } = bay({ slowed: true });
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 300);
    expect(I(sim).repairTicks[hull]).toBe(300);
    hit(sim, eng);
    run(sim, 1);
    expect(I(sim).repairTicks[hull]).toBe(0);
    run(sim, 5);
    expect(I(sim).repairTicks[hull]).toBe(5);
  });

  it('a hit on a stand-by repairer in place zeroes it as well (any repairer in place, not only the worker)', () => {
    const { sim, u, hull, eng } = bay({ slowed: true });
    const eng2 = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(14.68));
    sim.queueCommand({ kind: 'repair', ids: [eng, eng2], target: hull });
    run(sim, 300);
    expect(I(sim).repairBy[hull]).toBe(eng);
    hit(sim, eng2);
    run(sim, 1);
    expect(I(sim).repairTicks[hull]).toBe(0);
  });

  it('a hit on a stand-by on the tick it comes into reach, still moving, zeroes it too (§2.5: adjacent, not in place)', () => {
    const setup = () => {
      const w = bay({ slowed: true });
      const eng2 = w.sim.spawn(w.u.engineer, 0, fx.from(20.28), fx.from(12.5)); // three tiles south: it walks in
      w.sim.queueCommand({ kind: 'repair', ids: [w.eng, eng2], target: w.hull });
      return { ...w, eng2 };
    };
    // Scout the tick on which eng2 first ends a tick adjacent while still moving.
    const scout = setup();
    let at = -1;
    for (let t = 1; t <= 200 && at < 0; t++) {
      run(scout.sim, 1);
      if (I(scout.sim).repairAdjacent(scout.eng2, scout.hull) && scout.sim.state.moving[scout.eng2] !== 0) at = t;
    }
    expect(at).toBeGreaterThan(1);
    const w = setup();
    run(w.sim, at - 1);
    expect(I(w.sim).repairTicks[w.hull]).toBe(at - 1);
    hit(w.sim, w.eng2);
    run(w.sim, 1);
    expect(w.sim.state.moving[w.eng2]).not.toBe(0);
    expect(I(w.sim).repairTicks[w.hull]).toBe(0);
  });

  it('step 1: a hit on the repairer zeroes the crew field-fix clock (stepFieldFix reads the same set)', () => {
    const { sim, hull, eng } = bay({ stuck: true });
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 100);
    expect(sim.state.fieldFixTicks[hull]).toBe(300); // 100 x 3
    hit(sim, eng);
    run(sim, 1);
    expect(sim.state.fieldFixTicks[hull]).toBe(0);
  });

  it('a hit on the repairer pauses the job hp rate for the regen delay: field regen (48000 raw a tick) meanwhile', () => {
    const { sim, hull, eng } = bay({ hpFrac: 0.3 });
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 10);
    hit(sim, eng);
    run(sim, 1);
    const h0 = sim.state.hp[hull];
    run(sim, 100);
    expect(sim.state.hp[hull] - h0).toBe(100 * 48000); // REGEN_FRAC 16: 3000 x 16 = 48000
    run(sim, 99); // the 200-tick delay runs out on the next tick
    const h1 = sim.state.hp[hull];
    run(sim, 10);
    expect(sim.state.hp[hull] - h1).toBe(10 * 99000);
  });

  it('a move by the hull zeroes the clock, pauses the hp rate, and keeps the job; the repairer follows to the new flank', () => {
    const { sim, hull, eng } = bay({ slowed: true, hpFrac: 0.5 });
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 300);
    sim.queueCommand({ kind: 'move', ids: [hull], x: fx.from(28.5), y: fx.from(15.5) });
    const h0 = sim.state.hp[hull];
    run(sim, 5);
    expect(I(sim).repairTicks[hull]).toBe(0);
    expect(I(sim).repairBy[hull]).toBe(eng); // still in reach: the hull has gone 5 x 1638 raw, an eighth of a tile
    expect(sim.repairJobOf(hull)?.rate).toBe(0); // the clock is held while the hull moves: the card can say so from this one read
    expect(sim.state.hp[hull] - h0).toBe(5 * 48000); // field regen, not the job's 99000
    expect(sim.repairTargetOf(eng)).toBe(hull);
    run(sim, 600); // 8 tiles at half speed is 480 ticks
    expect(sim.state.moving[hull]).toBe(0);
    expect(sim.state.moving[eng]).toBe(0);
    expect(I(sim).repairAdjacent(eng, hull)).toBe(true);
    expect(I(sim).repairTicks[hull]).toBeGreaterThan(0);
  });
});

// The design's §2.4: beside a field work, the hull heals at the larger of the two rates and to the larger of the two ceilings, never
// their sum. The job is 1% a second (33 raw a tick, 99000 on 3000 hp) to 0.85; the workshop here is authored faster or slower than
// that, to 1.0. Rates as the loader rounds them: 2%/s is (1311 + 10) / 20 = 66, 0.75%/s is (492 + 10) / 20 = 25. The slow rate
// is 25 and not a rounder 16 (0.5%/s) on purpose: the hull's own field regen is 16 a tick, so a 16 would read the same with no
// workshop at all (sim-guard found exactly that in this file's first draft).
// Mutations in the regen branch of `stepUpkeep`: `auraRate = auraRate + job.hpRate` (a sum: 99 and 58 a tick, both lines red);
// `if (job.hpRate < auraRate)` (the smaller: the slow workshop line red); the job's cap taken as the smaller (`<`): the last line red.
describe('GH-10 design §2.4: beside a workshop the hull heals at the larger rate, never the sum', () => {
  function withWorkshop(perS: number, cap?: number) {
    const b = bay({ hpFrac: 0.5 });
    const ws = b.sim.addStructureType({
      id: 'r_rate_shop', hp_per_tile: 300, aura: { area: [{ radius: 4, affects: 'vehicle', repair_per_s: perS, ...(cap === undefined ? {} : { heal_cap: cap }) }] },
    });
    const tiles: number[] = [];
    for (let ty = 18; ty < 20; ty++) for (let tx = 20; tx < 22; tx++) tiles.push(ty * b.sim.width + tx);
    b.sim.addStructure(ws, tiles, { owner: 0 });
    return b;
  }
  const perTick = (sim: Sim, hull: number): number => {
    const h0 = sim.state.hp[hull];
    run(sim, 10);
    return (sim.state.hp[hull] - h0) / 10;
  };

  // Mutation (in this file, not the sim): the workshop's radius cut to 0.1, so it does not reach the hull. All three lines red:
  // the two workshops then read the field regen's 48000, and the bare bay is the only one that should.
  it('the control: the workshop alone heals at its own rate, 2% a second (198000 a tick) and 0.75% (75000); no workshop, 48000', () => {
    const fast = withWorkshop(0.02);
    run(fast.sim, 20); // past the aura cadence
    expect(perTick(fast.sim, fast.hull)).toBe(3000 * 66);
    const slow = withWorkshop(0.0075);
    run(slow.sim, 20);
    expect(perTick(slow.sim, slow.hull)).toBe(3000 * 25);
    const bare = bay({ hpFrac: 0.5 });
    run(bare.sim, 220); // past the regen delay
    expect(perTick(bare.sim, bare.hull)).toBe(3000 * 16); // the hull's own field regen, REGEN_FRAC
  });

  it('a faster workshop with the job: the workshop\'s rate, not the two added', () => {
    const { sim, hull, eng } = withWorkshop(0.02);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 20);
    expect(sim.repairJobOf(hull)).toMatchObject({ step: REPAIR_STEP_HP, by: eng });
    expect(perTick(sim, hull)).toBe(3000 * 66);
  });

  it('a slower workshop with the job: the job\'s rate, not the two added and not the workshop\'s', () => {
    const { sim, hull, eng } = withWorkshop(0.0075);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 20);
    expect(perTick(sim, hull)).toBe(3000 * 33); // not 25, and not 58
  });

  it('a workshop that stops at 0.75 with the job: the hull goes on to the job\'s 0.85, the larger ceiling', () => {
    const { sim, hull, eng } = withWorkshop(0.02, 0.75);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1500);
    expect(sim.state.hp[hull]).toBe(fx.mul(fx.fromInt(3000), 55706));
  });
});

describe('GH-10 S2: a workshop that clears the hull mid-step (§2.3)', () => {
  it('the job sees a sound hull: no gun step completes after the workshop, the clock is 0, and the job ends done', () => {
    const { sim, hull, eng } = bay({ slowed: true, gunOut: true });
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    const before = run(sim, 700); // GEAR done at 599, GUN under way
    expect(before.filter((e) => e.kind === 'repaired').map((e) => (e.kind === 'repaired' ? e.step : ''))).toEqual(['gear']);
    const ws = sim.addStructureType({
      id: 'r_workshop', hp_per_tile: 300, aura: { area: [{ radius: 4, affects: 'vehicle', repair_per_s: 0.01, repair_components_s: 30 }] },
    });
    const tiles: number[] = [];
    for (let ty = 18; ty < 20; ty++) for (let tx = 20; tx < 22; tx++) tiles.push(ty * sim.width + tx);
    sim.addStructure(ws, tiles, { owner: 0 }); // centroid (21, 19): 3.5 tiles from the hull, inside radius 4
    sim.debugDisableFirepower(hull); // keep the gun out: a fresh GUN clock is what the workshop must beat
    hit(sim, hull); // both clocks from 0 (a hit zeroes the workshop's component clock as well as the job's) ...
    const mid = run(sim, 300);
    hit(sim, eng); // ... then the job's alone: a hit on the repairer does not touch the workshop, which now leads by 300 ticks
    const after = [...mid, ...run(sim, 700)];
    expect(sim.repairJobOf(hull)).toBeNull(); // the job is over
    expect(sim.state.firepowerKilled[hull]).toBe(0);
    const steps = after.filter((e) => e.kind === 'repaired').map((e) => (e.kind === 'repaired' ? e.step : ''));
    expect(steps).toEqual(['done']); // the workshop cleared the gun: the job never finished it
    expect(I(sim).repairTicks[hull]).toBe(0);
    expect(sim.repairTargetOf(eng)).toBe(-1);
  });
});

describe('GH-10 S2: fieldFixRate gains the job case (§2.6)', () => {
  it('1 alone, 2 with a still engineer standing by, 3 with one ordered on and in place', () => {
    const { sim, u } = world();
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    expect(sim.fieldFixRate(hull)).toBe(1);
    const helper = sim.spawn(u.engineer, 0, fx.from(21.5), fx.from(17.0)); // 1.80 from the centre: the assist, not in place
    expect(sim.fieldFixRate(hull)).toBe(2);
    const eng = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(14.68)); // the south flank
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1);
    expect(sim.fieldFixRate(hull)).toBe(REPAIR_FIELD_FIX_RATE);
    void helper;
    expect(FIELD_FIX_TICKS / REPAIR_FIELD_FIX_RATE).toBe(600);
  });
});

describe('GH-10 S2: the job ends, and no automatic pick (D7)', () => {
  it('a dead hull ends the job without a done; the repairer holds and does not take the next hull', () => {
    const { sim, u, hull, eng } = bay({ slowed: true });
    const other = sim.spawn(u.lavi, 0, fx.from(24.5), fx.from(18.5));
    sim.state.mobilityKilled[other] = 1;
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 10);
    sim.debugKill(hull);
    const ev = run(sim, 50);
    expect(ev.some((e) => e.kind === 'repaired')).toBe(false);
    expect(sim.repairTargetOf(eng)).toBe(-1);
    expect(sim.state.moving[eng]).toBe(0);
    expect(sim.state.fieldFixTicks[other]).toBe(60); // its own crew, alone: no repairer came
  });

  it('a repairer killed, or routed, ends the job', () => {
    for (const end of ['killed', 'routed'] as const) {
      const { sim, hull, eng } = bay({ slowed: true });
      sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
      run(sim, 10);
      expect(sim.repairTargetOf(eng)).toBe(hull);
      if (end === 'killed') sim.debugKill(eng);
      else I(sim).routed[eng] = 1;
      run(sim, 1);
      expect(sim.repairTargetOf(eng)).toBe(-1);
      expect(sim.repairJobOf(hull)).toBeNull();
    }
  });

  it('one `done` a hull, from its worker: a stand-by gets none', () => {
    const { sim, u, hull, eng } = bay({ slowed: true });
    const eng2 = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(14.68)); // the south flank
    sim.queueCommand({ kind: 'repair', ids: [eng, eng2], target: hull });
    const done = run(sim, 700).filter((e) => e.kind === 'repaired' && e.step === 'done');
    expect(done.length).toBe(1);
    expect(done[0].kind === 'repaired' && done[0].by).toBe(eng);
    expect([sim.repairTargetOf(eng), sim.repairTargetOf(eng2)]).toEqual([-1, -1]);
  });

  it('a stuck repairer takes only a hull it is already beside; one stuck on the way gives the job up', () => {
    const { sim, u } = world();
    const near = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    const far = sim.spawn(u.lavi, 0, fx.from(36.5), fx.from(15.5), 0);
    sim.state.mobilityDamaged[near] = 1;
    sim.state.mobilityDamaged[far] = 1;
    const d9 = sim.spawn(u.dozer, 0, fx.from(20.28), fx.from(16.80)); // 0.57 + 0.73 + 0.25 = 1.55 north of the footprint centre: in reach
    sim.state.mobilityKilled[d9] = 1;
    expect(sim.canRepairHull(d9, far)).toBe(false);
    expect(sim.canRepairHull(d9, near)).toBe(true);
    // A D9 stuck mid-walk: it can never arrive, so the job ends rather than hold it at `moving` 1 for good.
    const walker = sim.spawn(u.dozer, 0, fx.from(28.5), fx.from(25.5));
    sim.queueCommand({ kind: 'repair', ids: [walker], target: far });
    run(sim, 20);
    expect(sim.repairTargetOf(walker)).toBe(far);
    sim.state.mobilityKilled[walker] = 1;
    sim.state.moving[walker] = 0; // as the component roll leaves a stuck hull
    run(sim, 1);
    expect(sim.repairTargetOf(walker)).toBe(-1);
    expect(sim.state.moving[walker]).toBe(0);
  });
});

describe('GH-10 S2: the hash latch (D13)', () => {
  it('before an accepted order the four columns are not folded; after it they are', () => {
    const a = bay({ slowed: true });
    const b = bay({ slowed: true });
    run(a.sim, 3);
    run(b.sim, 3);
    I(b.sim).repairTicks[b.hull] = 7; // a write no rule makes: only the fold can see it
    I(b.sim).repairTarget[b.eng] = 5;
    expect(b.sim.hash()).toBe(a.sim.hash());
    a.sim.queueCommand({ kind: 'repair', ids: [a.eng], target: a.hull });
    b.sim.queueCommand({ kind: 'repair', ids: [b.eng], target: b.hull });
    run(a.sim, 3);
    run(b.sim, 3);
    expect(b.sim.hash()).toBe(a.sim.hash());
    for (const col of ['repairTarget', 'repairBy', 'repairStep', 'repairTicks'] as const) {
      const arr = I(b.sim)[col];
      const was = arr[b.hull];
      arr[b.hull] = was + 1;
      expect([col, b.sim.hash() === a.sim.hash()]).toEqual([col, false]);
      arr[b.hull] = was;
    }
  });

  it('a mid-job snapshot restores into a world that finishes the job exactly as the original', () => {
    const a = bay({ stuck: true, gunOut: true, hpFrac: 0.3 });
    a.sim.queueCommand({ kind: 'repair', ids: [a.eng], target: a.hull });
    run(a.sim, 700); // GEAR under way
    const bytes = encodeSim(a.sim);
    const b = world();
    restoreSim(b.sim, bytes);
    expect(b.sim.hash()).toBe(a.sim.hash());
    const evA = run(a.sim, 1200);
    const evB = run(b.sim, 1200);
    expect(b.sim.hash()).toBe(a.sim.hash());
    expect(evB.filter((e) => e.kind === 'repaired')).toEqual(evA.filter((e) => e.kind === 'repaired'));
    expect(evA.filter((e) => e.kind === 'repaired').map((e) => (e.kind === 'repaired' ? e.step : ''))).toEqual(['gear', 'gun', 'done']);
  });
});

describe('GH-2939: the reads the card needs, and the walk that never hangs', () => {
  it('the hp step reads held (rate 0) for exactly the regen delay after a hit on the repairer, then running, matching the hp it gains', () => {
    const { sim, hull, eng } = bay({ hpFrac: 0.3 });
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 10);
    expect(sim.repairJobOf(hull)?.rate).toBe(1);
    hit(sim, eng);
    run(sim, 1);
    expect(sim.repairJobOf(hull)).toEqual({ step: REPAIR_STEP_HP, ticks: 0, need: 0, rate: 0, by: eng });
    // Held while the hp gains field regen only (48000 a tick), and running from the tick it gains the job's 99000.
    let h = sim.state.hp[hull];
    let heldTicks = 0;
    for (let t = 0; t < 300; t++) {
      const held = sim.repairJobOf(hull)?.rate === 0;
      run(sim, 1);
      const gain = sim.state.hp[hull] - h;
      h = sim.state.hp[hull];
      expect(gain).toBe(held ? 48000 : 99000);
      if (held) heldTicks++;
    }
    expect(heldTicks).toBe(199); // the 200-tick delay, the first of which ran before this loop
  });

  it('a hit on the HULL holds the hp step as well (its own regen delay), and no hp moves meanwhile', () => {
    const { sim, hull, eng } = bay({ hpFrac: 0.3 });
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 10);
    hit(sim, hull);
    run(sim, 1);
    const h0 = sim.state.hp[hull];
    expect(sim.repairJobOf(hull)?.rate).toBe(0);
    run(sim, 198);
    expect(sim.repairJobOf(hull)?.rate).toBe(0);
    expect(sim.state.hp[hull]).toBe(h0);
    run(sim, 1);
    expect(sim.repairJobOf(hull)?.rate).toBe(1);
    run(sim, 1);
    expect(sim.state.hp[hull] - h0).toBe(99000);
  });

  it('the crew read: the worker\'s hit and a stand-by\'s in reach count; one walking up out of reach does not; none reads huge', () => {
    const { sim, u, hull, eng } = bay({ slowed: true });
    expect(sim.repairCrewTicksSinceHit(hull)).toBe(0x7fffffff); // no order yet: the latch is off
    // A stand-by already on the south flank (20.28, 14.68), and a third engineer 12 tiles west.
    const eng2 = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(14.68));
    const far = sim.spawn(u.engineer, 0, fx.from(8.5), fx.from(15.5));
    sim.queueCommand({ kind: 'repair', ids: [eng, eng2, far], target: hull });
    run(sim, 5);
    expect(sim.repairJobOf(hull)?.by).toBe(eng);
    // Never hit: `lastDamagedTick` is born -100000, so 5 + 100000, as `ticksSinceDamaged` reads one unit.
    expect(sim.repairCrewTicksSinceHit(hull)).toBe(100005);
    hit(sim, far);
    run(sim, 1);
    expect(sim.repairCrewTicksSinceHit(hull)).toBe(100006); // out of reach: not crew yet
    hit(sim, eng2);
    run(sim, 1);
    expect(sim.repairCrewTicksSinceHit(hull)).toBe(1); // hit last tick
    expect(sim.repairJobOf(hull)).toMatchObject({ by: eng, ticks: 0 }); // and it zeroed the worker's clock, as §2.5 says
    run(sim, 9);
    expect(sim.repairCrewTicksSinceHit(hull)).toBe(10);
    hit(sim, eng);
    run(sim, 1);
    expect(sim.repairCrewTicksSinceHit(hull)).toBe(1);
    expect(sim.repairCrewTicksSinceHit(-1)).toBe(0x7fffffff);
    expect(sim.repairCrewTicksSinceHit(99)).toBe(0x7fffffff);
  });

  /** A Lavi at (20.5, 15.5) facing east in a one-tile east-west alley: rows 14 and 16 blocked from x 4 to 40. Its flank points
   *  (20.28, 16.32) and (20.28, 14.68) are on the walls; its ends, 1.03 + 0.25 past the footprint's centre on the axis, are (21.56, 15.5)
   *  and (19.0, 15.5), both open. */
  function alley() {
    const { sim, u } = world();
    for (const y of [14, 16]) for (let x = 4; x <= 40; x++) sim.setBlocked(x, y, true);
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    return { sim, u, hull };
  }
  const goal = (sim: Sim) => sim as unknown as { goalX: Int32Array; goalY: Int32Array };

  it('both flanks closed: the walk takes an end of the footprint, never a snapped tile behind the wall, and the job starts', () => {
    const { sim, u, hull } = alley();
    // From the south, outside the wall. Before GH-2939 the nearer (south) flank's tile was snapped to (19, 13), outside the wall, 1.43
    // from the footprint: the engineer stood there for good with its order set and no job.
    const eng = sim.spawn(u.engineer, 0, fx.from(20.5), fx.from(8.5));
    expect(sim.canRepairHull(eng, hull)).toBe(true);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1);
    // The ends: the front (21.56, 15.5) is nearer to (20.5, 8.5) than the rear (19.0, 15.5)? 1.06^2 + 7^2 vs 1.5^2 + 7^2: the front.
    const c = fx.add(fx.from(20.5), fx.from(-0.22));
    expect(goal(sim).goalX[eng]).toBe(fx.add(c, fx.add(fx.from(1.03), REPAIR_FLANK_CLEAR)));
    expect(goal(sim).goalY[eng]).toBe(fx.from(15.5));
    // Round the wall's end at x 41 and back: about 21 + 2 x 20 tiles. The first tick a job exists, it is this engineer's, at the end point.
    let t = 0;
    while (sim.repairJobOf(hull) === null && t < 1500) {
      run(sim, 1);
      t++;
    }
    expect(t).toBeLessThan(1500);
    expect(sim.repairJobOf(hull)).toMatchObject({ step: REPAIR_STEP_STUCK, by: eng, rate: REPAIR_FIELD_FIX_RATE });
    expect(sim.state.posY[eng] >> 16).toBe(15); // inside the alley
  });

  it('all four points closed: the gate refuses; and a job whose points all close under it ends at once, never standing for good', () => {
    const { sim, u, hull } = alley();
    const eng = sim.spawn(u.engineer, 0, fx.from(20.5), fx.from(8.5));
    sim.setBlocked(21, 15, true);
    sim.setBlocked(19, 15, true);
    expect(sim.canRepairHull(eng, hull)).toBe(false);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1);
    expect(sim.repairTargetOf(eng)).toBe(-1);
    // Open them, take the order, then close them again while it walks: the next tick ends the job, and it holds where it stands.
    sim.setBlocked(21, 15, false);
    sim.setBlocked(19, 15, false);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 20);
    expect(sim.repairTargetOf(eng)).toBe(hull);
    expect(sim.state.moving[eng]).toBe(1);
    sim.setBlocked(21, 15, true);
    sim.setBlocked(19, 15, true);
    run(sim, 1);
    expect(sim.repairTargetOf(eng)).toBe(-1);
    expect(sim.state.moving[eng]).toBe(0);
  });

  it('all four points closed, but the repairer is already adjacent: accepted, and it works without a walk', () => {
    const { sim, u, hull } = alley();
    sim.setBlocked(21, 15, true);
    sim.setBlocked(19, 15, true);
    // On the hull's own tile (20, 15), the one open tile left beside it: at 20.95, inside the footprint's tip at 21.31, so in reach.
    const eng = sim.spawn(u.engineer, 0, fx.from(20.95), fx.from(15.5));
    expect(sim.canRepairHull(eng, hull)).toBe(true);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 2);
    expect(sim.repairTargetOf(eng)).toBe(hull);
    expect(sim.state.moving[eng]).toBe(0);
    expect(sim.repairJobOf(hull)).toMatchObject({ step: REPAIR_STEP_STUCK, by: eng, rate: REPAIR_FIELD_FIX_RATE });
  });
});

describe('GH-2951: a repair needs a clear line (the lead\'s ruling of 22 Dec)', () => {
  const goalOf = (sim: Sim) => sim as unknown as { goalX: Int32Array; goalY: Int32Array };
  /** Until `cond` holds, at most `max` ticks; the tick count, or -1 when it never did. */
  function until(sim: Sim, cond: () => boolean, max: number): number {
    for (let t = 0; t < max; t++) {
      if (cond()) return t;
      run(sim, 1);
    }
    return cond() ? max : -1;
  }

  it('open ground: an engineer works the hull from every side, flanks, ends and the four corners', () => {
    // The Lavi's axis runs from 19.82 to 20.74 at y 15.5 (the footprint's centre 20.28, half a segment 0.46), radius 0.57. Each spot
    // below is 0.25 off that capsule: a gap of 0.25, in reach, on open ground.
    const spots: readonly (readonly [number, number])[] = [
      [20.28, 16.32], [20.28, 14.68], [21.56, 15.5], [19.0, 15.5],
      [20.74 + 0.58, 15.5 + 0.58], [20.74 + 0.58, 15.5 - 0.58], [19.82 - 0.58, 15.5 + 0.58], [19.82 - 0.58, 15.5 - 0.58],
    ];
    for (const [x, y] of spots) {
      const { sim, u } = world();
      const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
      sim.state.mobilityKilled[hull] = 1;
      const eng = sim.spawn(u.engineer, 0, fx.from(x), fx.from(y));
      expect(I(sim).repairAdjacent(eng, hull)).toBe(true);
      sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
      run(sim, 2);
      expect(sim.repairJobOf(hull)).toMatchObject({ step: REPAIR_STEP_STUCK, by: eng, rate: REPAIR_FIELD_FIX_RATE });
    }
  });

  it('a foot engineer behind a thin wall is in gap reach but not adjacent: it walks round to the open flank and works from there', () => {
    const { sim, u } = world();
    // A wall along row 16 from x 15 to 25. The Lavi stands at y 15.98, so its capsule's edge (16.55) overhangs the wall's tile row; the
    // engineer on row 17 at y 17.02 is 0.47 from it: in gap reach, with the wall between.
    for (let x = 15; x <= 25; x++) sim.setBlocked(x, 16, true);
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.98), 0);
    sim.state.mobilityKilled[hull] = 1;
    const eng = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(17.02));
    expect(I(sim).repairAdjacent(eng, hull)).toBe(false);
    expect(sim.canRepairHull(eng, hull)).toBe(true); // the south flank is open and clear
    expect(sim.repairNoClearSpot(eng, hull)).toBe(false);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1);
    expect(sim.repairJobOf(hull)).toBeNull(); // not from behind the wall
    expect(sim.state.moving[eng]).toBe(1);
    expect(goalOf(sim).goalY[eng]).toBeLessThan(fx.from(16)); // the south flank
    expect(until(sim, () => sim.repairJobOf(hull) !== null, 1200)).toBeGreaterThan(0);
    expect(sim.repairJobOf(hull)?.by).toBe(eng);
    expect(sim.state.posY[eng]).toBeLessThan(fx.from(16));
  });

  it('a wall corner is a wall: the line may not cut diagonally between two closed tiles, though either alone lets it by', () => {
    // The engineer at the north-east corner spot (21.32, 16.08), tile (21, 16); the nearest axis point (20.74, 15.5) is on tile (20, 15):
    // one diagonal step, between (20, 16) and (21, 15).
    const place = (walls: readonly (readonly [number, number])[]) => {
      const { sim, u } = world();
      for (const [x, y] of walls) sim.setBlocked(x, y, true);
      const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
      const eng = sim.spawn(u.engineer, 0, fx.from(21.32), fx.from(16.08));
      return I(sim).repairAdjacent(eng, hull);
    };
    expect(place([])).toBe(true);
    expect(place([[20, 16]])).toBe(true);
    expect(place([[21, 15]])).toBe(true);
    expect(place([[20, 16], [21, 15]])).toBe(false);
  });

  it('a barrier that stops wheels (a jersey) stands between them as a wall does; a man on the barrier itself has nothing between', () => {
    const { sim, u } = world();
    const jersey = sim.addStructureType({
      id: 'r_jersey', hp_per_tile: 300, rubble_cover: 1, per_tile: true, low_profile: true, standing_cover: 2,
      barrier: { blocks: 'wheeled', resist: { small_arms: 0 } },
    });
    // As the thin wall above: the hull's capsule overhangs row 16, and the engineer on row 17 is 0.47 from it.
    for (let x = 15; x <= 25; x++) sim.addStructure(jersey, [16 * 48 + x]);
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.98), 0);
    sim.state.mobilityKilled[hull] = 1;
    const eng = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(17.02));
    expect(sim.blocked[16 * 48 + 20]).toBe(0); // open on foot: the barrier is only `barrierWheel`
    expect(I(sim).repairAdjacent(eng, hull)).toBe(false);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1);
    expect(sim.repairJobOf(hull)).toBeNull(); // not across the barrier
    // A man may stand ON a jersey (it is open on foot), and from there nothing is between him and the hull: the north flank point,
    // (20.28, 15.98 + 0.82), on the barrier's own row, is where he goes and works.
    expect(goalOf(sim).goalY[eng]).toBe(fx.add(fx.from(15.98), fx.add(fx.from(0.57), REPAIR_FLANK_CLEAR)));
    expect(until(sim, () => sim.repairJobOf(hull) !== null, 200)).toBeGreaterThan(0);
    expect(sim.state.posY[eng] >> 16).toBe(16);
  });

  /** A jersey line along row 16 from x 15 to 25 (open on foot, a wall to wheels), and a stuck Lavi at (20.5, `hullY`). */
  function jerseyWorld(hullY: number) {
    const { sim, u } = world();
    const jersey = sim.addStructureType({
      id: 'r_jersey', hp_per_tile: 300, rubble_cover: 1, per_tile: true, low_profile: true, standing_cover: 2,
      barrier: { blocks: 'wheeled', resist: { small_arms: 0 } },
    });
    for (let x = 15; x <= 25; x++) sim.addStructure(jersey, [16 * 48 + x]);
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(hullY), 0);
    sim.state.mobilityKilled[hull] = 1;
    return { sim, u, hull };
  }

  it('the jersey from the other side: the hull north of it, the engineer south, the same rule (across it no, on it yes)', () => {
    // Mirror of the test above: the hull at y 17.02 overhangs row 16 to 16.45; the engineer at y 15.98 is 0.47 from it, across the row.
    const { sim, u, hull } = jerseyWorld(17.02);
    const eng = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(15.98));
    expect(I(sim).repairAdjacent(eng, hull)).toBe(false);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1);
    expect(sim.repairJobOf(hull)).toBeNull();
    // The south flank point, (20.28, 17.02 - 0.82): on the barrier's own row, where nothing is between.
    expect(goalOf(sim).goalY[eng]).toBe(fx.sub(fx.from(17.02), fx.add(fx.from(0.57), REPAIR_FLANK_CLEAR)));
    expect(until(sim, () => sim.repairJobOf(hull) !== null, 200)).toBeGreaterThan(0);
    expect(sim.state.posY[eng] >> 16).toBe(16);
  });

  it('a D9 gets no allowance on a jersey: it cannot stand on one, never works across one, and goes round to the far side', () => {
    const { sim, u, hull } = jerseyWorld(15.98);
    // From the north. Its north point (20.28, 15.98 + 1.55) is on row 17, with the jersey row between; it cannot stand on row 16.
    const d9 = sim.spawn(u.dozer, 0, fx.from(20.28), fx.from(19.5));
    sim.queueCommand({ kind: 'repair', ids: [d9], target: hull });
    run(sim, 1);
    expect(goalOf(sim).goalY[d9]).toBe(fx.sub(fx.from(15.98), fx.from(1.55))); // the south point
    let across = 0;
    for (let t = 0; t < 1500 && sim.repairJobOf(hull) === null; t++) {
      run(sim, 1);
      if (sim.repairJobOf(hull) !== null && sim.state.posY[d9] >= fx.from(16)) across++;
    }
    expect(across).toBe(0);
    expect(sim.repairJobOf(hull)?.by).toBe(d9);
    expect(sim.state.posY[d9]).toBeLessThan(fx.from(16));
  });

  it('a D9 never takes a spot ON a jersey, where a man would stand and work: its north point there is closed to it', () => {
    // The hull at y 15.2: its north point (20.28, 16.75) is on the jersey row with nothing between it and the hull -- open to a man --
    // but a wall to wheels. The south point (20.28, 13.65) is the D9's.
    {
      const { sim, u, hull } = jerseyWorld(15.2);
      const eng = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(19.5));
      sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
      run(sim, 1);
      expect(goalOf(sim).goalY[eng] >> 16).toBe(16); // the man's goal is on the barrier
    }
    // The D9 alone in its own world, so nothing else holds the north point.
    const { sim, u, hull } = jerseyWorld(15.2);
    const d9 = sim.spawn(u.dozer, 0, fx.from(20.28), fx.from(19.5));
    sim.queueCommand({ kind: 'repair', ids: [d9], target: hull });
    run(sim, 1);
    expect(goalOf(sim).goalY[d9]).toBe(fx.sub(fx.from(15.2), fx.from(1.55)));
  });

  it('a hull overhanging a wall tile: the line ends on its own tile, so nothing between is not read as a wall (sim-guard)', () => {
    const { sim, u } = world();
    sim.setBlocked(15, 16, true);
    // Facing west: the capsule's axis runs x 15.79 to 16.71 at y 16.66, its west end over the wall tile (15, 16).
    const hull = sim.spawn(u.lavi, 0, fx.from(16.03), fx.from(16.66), 32768);
    sim.state.mobilityKilled[hull] = 1;
    // On (15, 17), open, 0.22 from the body; its nearest axis point (15.79, 16.66) is IN the wall tile, with nothing between.
    const eng = sim.spawn(u.engineer, 0, fx.from(15.5), fx.from(17.4));
    expect(I(sim).repairAdjacent(eng, hull)).toBe(true);
    // The same wall still stands between a man on its far side and the hull's tile: (14, 16) to (16, 16) crosses it.
    const far = sim.spawn(u.engineer, 0, fx.from(14.9), fx.from(16.66));
    expect(I(sim).repairLineClear(sim.state.posX[far], sim.state.posY[far], hull)).toBe(false);
  });

  it('a worker put off its spot walks back and works on: only a walk that ended short at the hull ends the job', () => {
    const { sim, u } = world();
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    const eng = sim.spawn(u.engineer, 0, fx.from(20.5), fx.from(19.5));
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    expect(until(sim, () => sim.repairJobOf(hull)?.by === eng, 300)).toBeGreaterThan(0);
    run(sim, 2);
    // Its goal is the point it walked to and it is still: put a tile off, out of reach. A position write, not a shove (nothing in the
    // sim moves a still worker today, sim-guard): a worker that ends up off the hull must walk back, not lose its order.
    sim.state.posY[eng] = fx.add(sim.state.posY[eng], fx.from(1));
    run(sim, 1);
    expect(sim.repairTargetOf(eng)).toBe(hull);
    expect(until(sim, () => sim.repairJobOf(hull)?.by === eng, 100)).toBeGreaterThan(0);
  });

  // sim-guard (re-review): an order zeroes `moving` and keeps the old goal, so the stall stop must not read a walk given again as one
  // that ended short. Both repairer kinds, and a halt between.
  for (const kind of ['engineer', 'dozer'] as const) {
    it(`the same repair order given twice mid-walk keeps walking and works (${kind})`, () => {
      const { sim, u } = world();
      const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
      sim.state.mobilityKilled[hull] = 1;
      const r = sim.spawn(u[kind], 0, fx.from(20.5), fx.from(24.5));
      sim.queueCommand({ kind: 'repair', ids: [r], target: hull });
      run(sim, 30);
      sim.queueCommand({ kind: 'repair', ids: [r], target: hull });
      run(sim, 1);
      expect(sim.repairTargetOf(r)).toBe(hull);
      expect(sim.state.moving[r]).toBe(1);
      expect(until(sim, () => sim.repairJobOf(hull)?.by === r, 600)).toBeGreaterThan(0);
    });
  }

  it('ordered again while it walks round a wall in gap reach of the hull: the order holds, every time (sim-guard)', () => {
    // The thin-wall world: the engineer starts behind row 16, in gap reach of the hull but not in place, and walks round to the south
    // flank. An order given again there keeps its walked-to goal unless the order resets it, and then reads as a walk that ended short.
    const { sim, u } = world();
    for (let x = 15; x <= 25; x++) sim.setBlocked(x, 16, true);
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.98), 0);
    sim.state.mobilityKilled[hull] = 1;
    const eng = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(17.02));
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 4);
    for (let k = 0; k < 5; k++) {
      sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
      run(sim, 2);
      expect(sim.repairTargetOf(eng)).toBe(hull);
    }
    expect(until(sim, () => sim.repairJobOf(hull)?.by === eng, 600)).toBeGreaterThan(0);
  });

  it('halted mid-walk, then ordered onto the same hull again: it walks back and works', () => {
    const { sim, u } = world();
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    const eng = sim.spawn(u.engineer, 0, fx.from(20.5), fx.from(24.5));
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 40);
    sim.queueCommand({ kind: 'halt', ids: [eng] });
    run(sim, 1);
    sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    run(sim, 1);
    expect(sim.repairTargetOf(eng)).toBe(hull);
    expect(until(sim, () => sim.repairJobOf(hull)?.by === eng, 600)).toBeGreaterThan(0);
  });

  // sim-guard (third pass): two D9s ordered onto one hull. The first stops in place short of the point both were walking to, with its
  // goal still on it, and the second's leg ends at contact with it there (`sepAtContact`). That is not a walk that ended short at the
  // hull, and the second must keep its order and stand by. Three worlds from that fuzz (300 runs, 35 cancels before), exact.
  const TWO_D9 = [
    { seed: 13, face: 57101, a: [1349562, 681086], b: [1329150, 462192] },
    { seed: 17, face: 53669, a: [866183, 1646882], b: [770388, 1777099] },
    { seed: 18, face: 38616, a: [1465257, 1332226], b: [1605395, 1479533] },
  ] as const;
  for (const w of TWO_D9) {
    it(`a second D9 held off the point by the first keeps its order (seed ${w.seed})`, () => {
      const sim = new Sim({ seed: w.seed, width: 32, height: 32, capacity: 16 });
      const lavi = sim.addUnitType(LAVI);
      const dozer = sim.addUnitType(DOZER);
      const hull = sim.spawn(lavi, 0, fx.from(16.5), fx.from(16.5), w.face);
      sim.state.mobilityKilled[hull] = 1;
      const d1 = sim.spawn(dozer, 0, w.a[0], w.a[1]);
      const d2 = sim.spawn(dozer, 0, w.b[0], w.b[1]);
      sim.queueCommand({ kind: 'repair', ids: [d1, d2], target: hull });
      for (let t = 0; t < 400; t++) {
        sim.tick();
        expect(sim.repairTargetOf(d2)).toBe(hull);
      }
      expect(sim.repairJobOf(hull)).not.toBeNull();
    });
  }

  // sim-guard (walled two-D9 fuzz, 1,200 worlds): a stand-by D9 held off at contact by the worker's body while in gap reach of the hull
  // behind a wall is not a walk that ended short at the hull: it waits, and its order ends only with the job (both orders together).
  it('a stand-by D9 held off by the worker behind a wall waits; it is not cancelled while the worker works', () => {
    const sim = new Sim({ seed: 197, width: 32, height: 32, capacity: 16 });
    const lavi = sim.addUnitType(LAVI);
    const dozer = sim.addUnitType(DOZER);
    for (const [x, y] of [[12,13],[14,13],[17,13],[18,13],[19,14],[14,15],[20,16],[15,17],[16,17],[12,18],[18,18],[14,19],[15,19],[12,20],[13,20]]) {
      sim.setBlocked(x, y, true);
    }
    const hull = sim.spawn(lavi, 0, fx.from(16.141139445370595), fx.from(16.384774022877576), 32768);
    sim.state.mobilityKilled[hull] = 1;
    const d1 = sim.spawn(dozer, 0, fx.from(7.5), fx.from(4.5));
    const d2 = sim.spawn(dozer, 0, fx.from(7.5), fx.from(25.5));
    sim.queueCommand({ kind: 'repair', ids: [d1, d2], target: hull });
    run(sim, 1);
    let worked = false;
    for (let t = 0; t < 1500; t++) {
      sim.tick();
      if (sim.repairJobOf(hull)?.by === d1) worked = true;
      if (sim.repairTargetOf(d2) < 0) {
        expect(sim.repairTargetOf(d1)).toBe(-1); // only with the job
        break;
      }
    }
    expect(worked).toBe(true);
  });

  // Two worlds from sim-guard's fuzz (400 random walled worlds), where a D9's chosen point has an open tile and a clear line but its leg
  // ends short of it every tick: before, the D9 parked there with its order held, for good. Walls, hull and start are the fuzz's own.
  const STALLS = [
    { hull: [16.37891054171087, 16.014447994238907], face: 8192, start: [7, 14],
      walls: [[13,10],[20,10],[21,10],[10,11],[16,11],[15,12],[17,12],[14,13],[17,13],[18,13],[14,15],[15,15],[18,15],[10,16],[14,16],[17,16],[18,16],[15,17],[19,17],[13,18],[17,18],[18,18],[18,19],[10,21],[12,21],[15,21],[20,21]] },
    { hull: [16.763172841427462, 16.013010811811785], face: 0, start: [13, 24],
      walls: [[13,10],[14,10],[15,10],[19,10],[12,11],[18,11],[19,11],[20,11],[21,12],[11,13],[13,13],[14,13],[21,13],[12,14],[20,14],[21,15],[13,16],[17,16],[11,17],[14,17],[15,17],[16,17],[19,17],[20,17],[14,18],[16,18],[11,19],[20,19],[16,20],[17,20],[12,21],[13,21],[17,21],[18,21]] },
  ] as const;
  for (const [n, w] of STALLS.entries()) {
    it(`a D9 whose walk ends short of its point ends its job: it never parks with the order held (stall ${n + 1})`, () => {
      const { sim, u } = world();
      for (const [x, y] of w.walls) sim.setBlocked(x, y, true);
      const hull = sim.spawn(u.lavi, 0, fx.from(w.hull[0]), fx.from(w.hull[1]), w.face);
      sim.state.mobilityKilled[hull] = 1;
      const d9 = sim.spawn(u.dozer, 0, fx.from(w.start[0] + 0.5), fx.from(w.start[1] + 0.5));
      expect(sim.canRepairHull(d9, hull)).toBe(true);
      sim.queueCommand({ kind: 'repair', ids: [d9], target: hull });
      run(sim, 1);
      expect(sim.repairTargetOf(d9)).toBe(hull);
      expect(until(sim, () => sim.repairJobOf(hull) !== null || sim.repairTargetOf(d9) < 0, 1500)).toBeGreaterThan(0);
      if (sim.repairJobOf(hull) === null) expect(sim.state.moving[d9]).toBe(0); // ended where it stood
    });
  }

  it('walled on every side it can reach: refused, and the reason is "no clear spot"; a sound hull or a non-repairer is not', () => {
    const { sim, u } = world();
    for (let x = 15; x <= 25; x++) {
      sim.setBlocked(x, 16, true);
      sim.setBlocked(x, 14, true);
    }
    sim.setBlocked(21, 15, true);
    sim.setBlocked(19, 15, true);
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    const eng = sim.spawn(u.engineer, 0, fx.from(20.28), fx.from(17.02));
    const rifles = sim.spawn(u.rifles, 0, fx.from(22.5), fx.from(17.5));
    expect(sim.canRepairHull(eng, hull)).toBe(false);
    expect(sim.repairNoClearSpot(eng, hull)).toBe(true);
    expect(sim.repairNoClearSpot(rifles, hull)).toBe(false); // not a repairer: no repair reason at all
    sim.state.mobilityKilled[hull] = 0;
    expect(sim.repairNoClearSpot(eng, hull)).toBe(false); // nothing to repair: a different refusal
  });

  it('a D9 in the alley never works through the wall: it drives in and works from the end', () => {
    const { sim, u } = world();
    for (const y of [14, 16]) for (let x = 4; x <= 40; x++) sim.setBlocked(x, y, true);
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    // Before GH-2951 it parked at (20.42, 13.34), south of the row-14 wall, and worked at rate 3 from tick 98 (sim-guard's probe).
    const d9 = sim.spawn(u.dozer, 0, fx.from(20.5), fx.from(8.5));
    sim.queueCommand({ kind: 'repair', ids: [d9], target: hull });
    let outside = 0;
    for (let t = 0; t < 2500 && sim.repairJobOf(hull) === null; t++) {
      run(sim, 1);
      if (sim.repairJobOf(hull) !== null && sim.state.posY[d9] >> 16 !== 15) outside++;
    }
    expect(outside).toBe(0);
    expect(sim.repairJobOf(hull)?.by).toBe(d9);
    expect(sim.state.posY[d9] >> 16).toBe(15); // in the alley
  });

  it('a wall raised between a working D9 and its hull stops the work that tick: no clock runs through it', () => {
    const { sim, u } = world();
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    // The D9's north flank point: 0.57 + 0.73 + 0.25 = 1.55 out, (20.28, 17.05), on row 17; the hull's axis is on row 15, so row 16
    // lies between them. (Pressed against the stuck hull, this D9 then cannot drive round it to the south flank: a plain move order to
    // that point stops at contact the same way, wall or no wall, which is movement's matter. Its repair ends; it never holds the order.)
    const d9 = sim.spawn(u.dozer, 0, fx.from(20.28), fx.from(17.05));
    sim.queueCommand({ kind: 'repair', ids: [d9], target: hull });
    run(sim, 5);
    expect(sim.repairJobOf(hull)?.by).toBe(d9);
    for (let x = 17; x <= 23; x++) sim.setBlocked(x, 16, true);
    const fix = sim.state.fieldFixTicks[hull];
    run(sim, 1);
    expect(sim.repairJobOf(hull)).toBeNull(); // the wall is between them: not in place
    expect(sim.repairTargetOf(d9)).toBe(hull);
    run(sim, 100);
    expect(sim.repairJobOf(hull)).toBeNull();
    // Not the job's 3, and not the crew assist's 2 either (GH-706: the lead ruled the clear line covers it too): the crew's own 1.
    expect(sim.fieldFixRate(hull)).toBe(1);
    expect(sim.state.fieldFixTicks[hull] - fix).toBe(101);
  });

  it('a wall raised across the spot a D9 is driving to sends it to the other flank, and it works from there', () => {
    const { sim, u } = world();
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    const d9 = sim.spawn(u.dozer, 0, fx.from(20.28), fx.from(21.5));
    sim.queueCommand({ kind: 'repair', ids: [d9], target: hull });
    run(sim, 1);
    expect(goalOf(sim).goalY[d9]).toBe(fx.add(fx.from(15.5), fx.from(1.55))); // the north point, nearer
    for (let x = 17; x <= 23; x++) sim.setBlocked(x, 16, true);
    run(sim, 1);
    expect(goalOf(sim).goalY[d9]).toBe(fx.sub(fx.from(15.5), fx.from(1.55))); // the south point: the wall now stands before the north
    expect(until(sim, () => sim.repairJobOf(hull) !== null, 1500)).toBeGreaterThan(0);
    expect(sim.repairJobOf(hull)?.by).toBe(d9);
    expect(sim.state.posY[d9]).toBeLessThan(fx.from(16));
  });

  it('a wall that comes down opens the spot behind it: the next walk takes it', () => {
    const { sim, u } = world();
    for (let x = 15; x <= 25; x++) sim.setBlocked(x, 16, true);
    const hull = sim.spawn(u.lavi, 0, fx.from(20.5), fx.from(15.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    // A D9 north of the wall: its north point (20.28, 17.05) has the wall between, so it is sent round to the south flank.
    const d9 = sim.spawn(u.dozer, 0, fx.from(20.28), fx.from(19.5));
    sim.queueCommand({ kind: 'repair', ids: [d9], target: hull });
    run(sim, 1);
    expect(goalOf(sim).goalY[d9]).toBeLessThan(fx.from(15.5));
    for (let x = 15; x <= 25; x++) sim.setBlocked(x, 16, false);
    run(sim, 1);
    expect(goalOf(sim).goalY[d9]).toBe(fx.add(fx.from(15.5), fx.from(1.55))); // the north point, now clear
    expect(until(sim, () => sim.repairJobOf(hull) !== null, 400)).toBeGreaterThan(0);
    expect(sim.state.posY[d9]).toBeGreaterThan(fx.from(16));
  });
});
