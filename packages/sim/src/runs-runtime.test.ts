// GH-73 B1 (design §4): the runtime charges a run for every tile at request, takes that many of the offer's count, and settles
// it when the sim ends the run: the unstaked tiles come back in full, and on a cancel the staked cursor tile comes back for its
// unbuilt fraction, `(per-tile cost x (65536 - progress)) >> 16`. Every expected number is worked by hand from those rules;
// the only value read from the sim is a tile's progress at the moment of a cancel, which the oracle then prices itself.
import { describe, expect, it } from 'vitest';
import { MissionRuntime, type MissionContext, type MissionEvent, type MissionJson } from './mission';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import type { StructureTypeJson } from './structures';
import { encodeSim, restoreSim } from './snapshot';

const ENGINEER: UnitTypeJson = {
  id: 'rr_engineer', role: 'engineer',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 6, signature: 0.6 },
  weapons: [],
  abilities: ['construct'],
};
const DUMMY: UnitTypeJson = { ...ENGINEER, id: 'rr_dummy', role: 'infantry', abilities: [], hull: { hp: 40000, armor: { front: 10, side: 10, rear: 10 } } };
/** 10 logistics a tile, 2 s a tile (41 ticks of one builder's work). */
const WIRE: StructureTypeJson = {
  id: 'rr_wire', name: 'Wire', hp_per_tile: 100, rubble_cover: 0, per_tile: true, low_profile: true, owner: 0,
  barrier: { blocks: 'all' },
  buildable: { cost: { logistics: 10 }, build_time_s: 2, footprint: [1, 1], run: true },
};
const OUTPOST: StructureTypeJson = {
  id: 'rr_outpost', name: 'Outpost', hp_per_tile: 200, owner: 0,
  buildable: { cost: { logistics: 350 }, build_time_s: 20, footprint: [2, 2] },
};
const HOUSE: StructureTypeJson = { id: 'rr_house', name: 'House', hp_per_tile: 200 };

interface World {
  sim: Sim;
  runtime: MissionRuntime;
  house: number;
  step: (n: number) => { sim: SimEvent[]; mission: MissionEvent[] };
}

function build(mission: Partial<MissionJson> = {}, at: [number, number] = [7, 5], ctx: Partial<MissionContext> = {}): World {
  const sim = new Sim({ seed: 0x73, width: 20, height: 12, capacity: 32 });
  const ids = new Map<string, number>();
  for (const t of [ENGINEER, DUMMY]) ids.set(t.id, sim.addUnitType(t));
  sim.addStructureType(WIRE);
  sim.addStructureType(OUTPOST);
  const house = sim.addStructureType(HOUSE);
  const m: MissionJson = {
    id: 'runs_mission',
    map: { file: 'none' },
    ledger: { requires: [], produces: [] },
    objectives: [{ id: 'win', type: 'destroy_all', primary: true }],
    starting_force: [{ unit: 'rr_engineer', count: 1, at }],
    enemy: { garrison: [{ unit: 'rr_dummy', count: 1, at: [19, 0] }] },
    resources: { logistics_start: 1000, intel_start: 0 },
    field_works: { rr_wire: 8, rr_outpost: 1 },
    ...mission,
  };
  const runtime = new MissionRuntime(sim, m, {
    typeIdOf: (u) => {
      const t = ids.get(u);
      if (t === undefined) throw new Error(`unknown unit ${u}`);
      return t;
    },
    markers: {},
    zones: {},
    ...ctx,
  });
  runtime.start();
  return {
    sim,
    runtime,
    house,
    step: (n) => {
      const out: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
      for (let i = 0; i < n; i++) {
        const se = sim.tick();
        out.sim.push(...se);
        out.mission.push(...runtime.step(se));
      }
      return out;
    },
  };
}

type Works = Extract<MissionEvent, { kind: 'works' }>;
const worksOf = (evs: MissionEvent[]): Works[] => evs.filter((e): e is Works => e.kind === 'works');
const left = (w: World): number => w.runtime.worksOffers().find((o) => o.typeId === 'rr_wire')?.left ?? -1;

/** Step until a sim event of `kind`; every event seen. */
function until(w: World, kind: SimEvent['kind'], limit = 1200): { sim: SimEvent[]; mission: MissionEvent[] } {
  const all: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
  for (let i = 0; i < limit; i++) {
    const ev = w.step(1);
    all.sim.push(...ev.sim);
    all.mission.push(...ev.mission);
    if (ev.sim.some((e) => e.kind === kind)) return all;
  }
  throw new Error(`no ${kind} in ${limit} ticks`);
}

describe('a run is charged for every tile at request', () => {
  it('a run of 3: 30 logistics and 3 of the 8 tiles, at once; a run of 6 is then none_left', () => {
    const w = build();
    expect(w.runtime.requestConstruct('rr_wire', 8, 5, undefined, 0, 0, 3)).toBe(true);
    expect(w.runtime.logisticsOf(0)).toBe(970);
    expect(left(w)).toBe(5);
    expect(w.runtime.constructReason('rr_wire', 8, 7, undefined, 0, 0, 6)).toBe('none_left');
    expect(w.runtime.constructReason('rr_wire', 8, 7, undefined, 0, 0, 5)).toBe(null);
  });

  it('a run it cannot afford is unaffordable: 1000 logistics buys 100 tiles, so a purse of 25 buys 2, not 3', () => {
    const w = build({ resources: { logistics_start: 25, intel_start: 0 } });
    expect(w.runtime.constructReason('rr_wire', 8, 5, undefined, 0, 0, 3)).toBe('unaffordable');
    expect(w.runtime.constructReason('rr_wire', 8, 5, undefined, 0, 0, 2)).toBe(null);
  });

  it('a shape the type cannot take is not_listed: a footprint work with a len, a run of 13, a dir of 4', () => {
    const w = build();
    expect(w.runtime.constructReason('rr_outpost', 8, 5, undefined, 0, undefined, 2)).toBe('not_listed');
    expect(w.runtime.constructReason('rr_wire', 8, 5, undefined, 0, 0, 13)).toBe('not_listed');
    expect(w.runtime.constructReason('rr_wire', 8, 5, undefined, 0, 4, 2)).toBe('not_listed');
    expect(w.runtime.requestConstruct('rr_wire', 8, 5, undefined, 0, 0, 13)).toBe(false);
    expect(w.runtime.logisticsOf(0)).toBe(1000);
  });
});

describe('a run is settled when the sim ends it', () => {
  it('complete: nothing comes back, the works event says complete, and every tile reads done', () => {
    const w = build();
    w.runtime.requestConstruct('rr_wire', 8, 5, undefined, 0, 0, 3);
    const ev = until(w, 'runEnded');
    const works = worksOf(ev.mission);
    expect(works.map((e) => e.phase)).toEqual(['started', 'complete']);
    expect(works[1].refund).toBe(0);
    expect(w.runtime.logisticsOf(0)).toBe(970);
    expect(left(w)).toBe(5);
    for (const x of [8, 9, 10]) {
      const s = w.sim.structureAt(x, 5);
      expect(w.runtime.worksAt(s)?.done, `tile (${x}, 5)`).toBe(true);
    }
  });

  it('cancelled before any stake: all 3 tiles back, 30 logistics and 3 of the count', () => {
    const w = build({}, [1, 11]); // far from (8, 5): the run stays unstaked for a while
    w.runtime.requestConstruct('rr_wire', 8, 5, undefined, 0, 0, 3);
    w.step(2);
    expect(w.runtime.unstakedWorksAtSite(0)).toEqual({ site: 0, name: 'Wire', logistics: 30 });
    expect(w.runtime.unstakedWorksAt(10, 5)).toEqual({ site: 0, name: 'Wire', logistics: 30 });
    expect(w.runtime.requestCancelWorks(0)).toBe(true);
    const works = worksOf(w.step(1).mission);
    expect(works).toEqual([expect.objectContaining({ phase: 'cancelled', refund: 30 })]);
    expect(w.runtime.logisticsOf(0)).toBe(1000);
    expect(left(w)).toBe(8);
  });

  it('cancelled mid-run: the unstaked tiles in full and the cursor tile for its unbuilt fraction; the done tile is spent', () => {
    const w = build();
    w.runtime.requestConstruct('rr_wire', 8, 5, undefined, 0, 0, 4);
    expect(w.runtime.logisticsOf(0)).toBe(960);
    until(w, 'constructTileComplete'); // tile 0 done
    until(w, 'constructStaked'); // tile 1 staked
    for (let i = 0; i < 80 && !w.sim.isConstructing(0); i++) w.step(1);
    w.step(5);
    const s = w.sim.structureAt(9, 5);
    expect(s).toBeGreaterThanOrEqual(0);
    // The cancel lands next tick, after that tick's work: one more step of one builder, 1638.
    const progress = w.sim.structures.progress[s] + 1638;
    expect(progress).toBeGreaterThan(0);
    expect(progress).toBeLessThan(65536);
    // Tiles 2 and 3 never staked: 20. Tile 1: (10 x (65536 - progress)) >> 16, truncated.
    const expected = 20 + Math.floor((10 * (65536 - progress)) / 65536);
    // 2 unstaked tiles less what the cursor tile has: between 20 and 29.
    expect(expected).toBeGreaterThanOrEqual(20);
    expect(expected).toBeLessThanOrEqual(29);
    // GH-73 B2 (L5): the card's reads say what a cancel gives back NOW, the staked cursor tile's unbuilt fraction included
    // (a tick before the cancel lands, so one builder's step less), and a run tile's price is its own share: 10, not 40.
    const now = 20 + Math.floor((10 * (65536 - w.sim.structures.progress[s])) / 65536);
    expect(w.runtime.unstakedWorksAtSite(0)).toEqual({ site: 0, name: 'Wire', logistics: now });
    expect(w.runtime.worksAt(s)).toEqual({
      typeId: 'rr_wire', name: 'Wire', site: 0, done: false, logistics: 10, intel: 0, run: { tiles: 4, built: 1, refund: now },
    });
    expect(w.runtime.worksAt(w.sim.structureAt(8, 5))).toEqual(expect.objectContaining({ done: true, logistics: 0, run: null }));
    expect(w.runtime.requestCancelWorks(0)).toBe(true);
    const works = worksOf(w.step(1).mission);
    expect(works).toEqual([expect.objectContaining({ phase: 'cancelled', refund: expected })]);
    expect(w.runtime.logisticsOf(0)).toBe(960 + expected);
    expect(left(w)).toBe(4 + 3); // the two unstaked tiles and the cursor tile come back; the done tile does not
    expect(w.sim.structureAt(8, 5)).toBeGreaterThanOrEqual(0);
    expect(w.sim.structureAt(9, 5)).toBe(-1);
  });

  it('sealed at the stake: a house raised in the gap after the request closes it; the run ends refused, all 3 tiles back', () => {
    // A wall down x = 12 with a gap at rows 4-7; anchors either side (a wave entry west, the supply entry east).
    const w = build(
      {
        enemy: { garrison: [{ unit: 'rr_dummy', count: 1, at: [19, 0] }], waves: [{ at_seconds: 900, units: [{ unit: 'rr_dummy', count: 1, from: 'west' }] }] },
        resources: { logistics_start: 1000, intel_start: 0, supply_entry: 'east' },
      },
      [1, 11],
      { markers: { west: [2, 5], east: [17, 5] } }
    );
    for (let y = 0; y < 12; y++) if (y < 4 || y > 7) w.sim.setBlocked(12, y, true);
    expect(w.sim.sealAnchors.foot).toEqual([5 * 20 + 2, 5 * 20 + 17]);
    // The run closes rows 4-6 of the gap: row 7 stays open, so it is accepted.
    expect(w.runtime.requestConstruct('rr_wire', 12, 4, undefined, 0, 1, 3)).toBe(true);
    expect(w.runtime.logisticsOf(0)).toBe(970);
    w.step(1);
    // Before the builder arrives, a house goes up on (12, 7), the last open row.
    w.sim.addStructure(w.house, [7 * 20 + 12]);
    const ev = until(w, 'runEnded');
    expect(ev.sim.find((e) => e.kind === 'runEnded')).toMatchObject({ reason: 'sealed', unstaked: 3, cursor: 0 });
    expect(worksOf(ev.mission).filter((e) => e.phase !== 'started')).toEqual([
      expect.objectContaining({ phase: 'refused', reason: 'seals_passage', refund: 30 }),
    ]);
    expect(w.runtime.logisticsOf(0)).toBe(1000);
    expect(left(w)).toBe(8);
    expect(w.sim.structureAt(12, 4)).toBe(-1);
  });

  it('given up mid-tile (GH-2957): the tile comes down for its unbuilt fraction, or is spent if it was shot down in that same tick', () => {
    // `a` begins three tiles and is carried off into a closed yard; `b`'s own tile, staked a while later, has the line asked again.
    const go = (shotAt: number): { end: SimEvent | undefined; works: Works[]; purse: number; left: number; tick: number; progress: number } => {
      const w = build({ starting_force: [{ unit: 'rr_engineer', count: 1, at: [3, 9] }, { unit: 'rr_engineer', count: 1, at: [3, 3] }] }, [3, 9]);
      const p = w.sim as unknown as {
        posX: Int32Array; posY: Int32Array; side: ArrayLike<number>; count: number; siteStructure: Int32Array; stProgress: Int32Array;
      };
      const own = [...Array(p.count).keys()].filter((i) => p.side[i] === 0);
      const a = own.find((i) => p.posY[i] >> 16 < 6) ?? -1;
      const b = own.find((i) => p.posY[i] >> 16 >= 6) ?? -1;
      expect(w.runtime.requestConstruct('rr_wire', 12, 9, [b], 0, 0, 1)).toBe(true); // site 0
      expect(w.runtime.requestConstruct('rr_wire', 3, 5, [a], 0, 0, 3)).toBe(true); // site 1
      for (let i = 0; i < 200 && (p.siteStructure[1] < 0 || p.stProgress[p.siteStructure[1]] < 0.3 * 65536); i++) w.step(1);
      for (let x = 14; x <= 18; x++) for (let y = 2; y <= 6; y++) if (x === 14 || x === 18 || y === 2 || y === 6) w.sim.setBlocked(x, y, true);
      p.posX[a] = 16.5 * 65536;
      p.posY[a] = 4.5 * 65536;
      const tile = p.siteStructure[1];
      const progress = p.stProgress[tile] / 65536;
      for (let i = 0; i < 600; i++) {
        const tick = w.sim.tickCount;
        if (tick === shotAt) w.sim.debugDestroyStructure(tile);
        const ev = w.step(1);
        const end = ev.sim.find((e) => e.kind === 'runEnded');
        if (end !== undefined) return { end, works: worksOf(ev.mission), purse: w.runtime.logisticsOf(0), left: left(w), tick, progress };
      }
      throw new Error('the line never ended');
    };
    const up = go(-1);
    expect(up.progress).toBeGreaterThan(0.2);
    expect(up.end).toMatchObject({ reason: 'sealed', cursor: 0, unstaked: 2 });
    expect([up.purse, up.left]).toEqual([986, 7]); // 1000 - 4 x 10, + 2 x 10 never begun, + 6 of the 10 for the 70% not built
    const shot = go(up.tick);
    expect(shot.end).toMatchObject({ reason: 'wrecked', structure: -1, unstaked: 2 });
    expect([shot.purse, shot.left]).toEqual([980, 6]); // 1000, less b's tile and the one that was shot
  });

  it('stopped part-way (GH-2957): an own squad walks into the ground the last tile would close; 2 tiles stand, the third comes back', () => {
    // Column 12 is a wall with a gap at rows 4-6; both anchors are west, so the east half is the ground the line shuts off.
    const w = build(
      {
        starting_force: [{ unit: 'rr_engineer', count: 1, at: [11, 5] }, { unit: 'rr_dummy', count: 1, at: [3, 9] }],
        map: { file: 'none', player_start: [2, 2] },
        resources: { logistics_start: 1000, intel_start: 0, supply_entry: 'west' },
      },
      [11, 5],
      { markers: { west: [2, 9] } }
    );
    for (let y = 0; y < 12; y++) if (y < 4 || y > 6) w.sim.setBlocked(12, y, true);
    expect(w.runtime.requestConstruct('rr_wire', 12, 4, undefined, 0, 1, 3)).toBe(true);
    until(w, 'constructTileComplete');
    const p = w.sim as unknown as { posX: Int32Array; side: ArrayLike<number>; count: number };
    let men = -1;
    for (let i = 0; i < p.count; i++) if (p.side[i] === 0 && p.posX[i] >> 16 === 3) men = i;
    p.posX[men] = 17.5 * 65536; // it has gone through the gap
    const ev = until(w, 'runEnded');
    expect(ev.sim.find((e) => e.kind === 'runEnded')).toMatchObject({ reason: 'sealed', cursor: 2, unstaked: 1 });
    expect(worksOf(ev.mission)).toEqual([expect.objectContaining({ phase: 'refused', reason: 'seals_passage', refund: 10 })]);
    expect(w.runtime.logisticsOf(0)).toBe(980);
    expect(left(w)).toBe(6);
  });

  it('wrecked mid-run: the cursor tile is destroyed, the unstaked tiles come back silently, the done tile is spent', () => {
    const w = build();
    w.runtime.requestConstruct('rr_wire', 8, 5, undefined, 0, 0, 3);
    until(w, 'constructTileComplete');
    until(w, 'constructStaked');
    const s = w.sim.structureAt(9, 5);
    w.sim.debugDestroyStructure(s);
    const ev = w.step(1);
    expect(ev.sim.find((e) => e.kind === 'runEnded')).toMatchObject({ reason: 'wrecked', unstaked: 1, cursor: 1 });
    expect(worksOf(ev.mission).map((e) => e.phase)).toEqual(['destroyed']);
    expect(w.runtime.logisticsOf(0)).toBe(970 + 10);
    expect(left(w)).toBe(5 + 1);
  });
});

describe('the anchors are registered at start, once each', () => {
  it('a wave from one marker in two entries and two waves is one anchor; player_start, supply entry and an objective centre follow', () => {
    const w = build(
      {
        map: { file: 'none', player_start: [3, 3] },
        objectives: [
          { id: 'win', type: 'destroy_all', primary: true },
          { id: 'hold', type: 'capture', target: 'hill', primary: false },
        ],
        enemy: {
          garrison: [{ unit: 'rr_dummy', count: 1, at: [19, 0] }],
          waves: [
            { at_seconds: 900, units: [{ unit: 'rr_dummy', count: 1, from: 'west' }, { unit: 'rr_dummy', count: 2, from: 'west' }] },
            { at_seconds: 950, units: [{ unit: 'rr_dummy', count: 1, from: 'west' }] },
          ],
        },
        resources: { logistics_start: 1000, intel_start: 0, supply_entry: 'east' },
      },
      [7, 5],
      { markers: { west: [2, 5], east: [17, 5] }, zones: { hill: [10, 8, 4, 3] } }
    );
    // player_start (3, 3); west (2, 5); east (17, 5); the hill's centre: (10 + 2, 8 + 1) = (12, 9).
    expect(w.sim.sealAnchors.foot).toEqual([3 * 20 + 3, 5 * 20 + 2, 5 * 20 + 17, 9 * 20 + 12]);
    expect(w.sim.sealAnchors.skipped).toBe(0);
  });
});

describe('a restored run charge must divide by its run', () => {
  function pending(): World {
    const w = build({}, [1, 11]);
    w.runtime.requestConstruct('rr_wire', 8, 5, undefined, 0, 0, 3);
    w.step(1);
    return w;
  }

  it('control: the honest snapshot restores', () => {
    const a = pending();
    const b = build({}, [1, 11]);
    expect(() => restoreSim(b.sim, encodeSim(a.sim, {}, a.runtime), b.runtime)).not.toThrow();
    expect(b.sim.hash()).toBe(a.sim.hash());
  });

  it('31 logistics on a run of 3 is refused (a third of it is not a whole tile price)', () => {
    const a = pending();
    const sites = (a.runtime as unknown as { worksSites: Map<number, { logistics: number }> }).worksSites;
    const c = sites.get(0);
    if (c === undefined) throw new Error('no charge for site 0');
    c.logistics = 31;
    const b = build({}, [1, 11]);
    expect(() => restoreSim(b.sim, encodeSim(a.sim, {}, a.runtime), b.runtime)).toThrow(/do not divide by its run of 3/);
  });
});

// GH-73 (B3): which ground a seal would wall off, for the app's refusal line, and the protected-zone refusal.
describe('a seal names the ground it would cut off, never the enemy approach', () => {
  /** A wall down x = 12 with a gap at rows 4-7; `westMarker` and `eastMarker` play the roles the mission gives them. */
  function walled(west: 'wave' | 'supply', ctx: Partial<MissionContext> = {}): World {
    const wave = { at_seconds: 900, units: [{ unit: 'rr_dummy', count: 1, from: west === 'wave' ? 'west' : 'east' }] };
    const w = build(
      {
        enemy: { garrison: [{ unit: 'rr_dummy', count: 1, at: [19, 0] }], waves: [wave] },
        resources: { logistics_start: 1000, intel_start: 0, supply_entry: west === 'wave' ? 'east' : 'west' },
      },
      [1, 11],
      { markers: { west: [2, 5], east: [17, 5] }, ...ctx }
    );
    for (let y = 0; y < 12; y++) if (y < 4 || y > 7) w.sim.setBlocked(12, y, true);
    return w;
  }

  it('the sim names every anchor pair it cuts apart, and none for a run that leaves a row open', () => {
    const w = walled('wave');
    const wire = w.sim.structureTypes.findIndex((t) => t.id === 'rr_wire');
    expect(w.runtime.constructReason('rr_wire', 12, 4, undefined, 0, 1, 4)).toBe('seals_passage');
    expect(w.sim.sealCutPairs(wire, 12, 4, 1, 4)).toEqual([[0, 1]]);
    expect(w.sim.sealCutPairs(wire, 12, 4, 1, 3)).toBeNull();
    // A run drawn north from the bottom of the gap is the same four tiles.
    expect(w.sim.sealCutPairs(wire, 12, 7, 3, 4)).toEqual([[0, 1]]);
  });

  it('a gap a man can cross and a wheel cannot is asked on the vehicle mask: the pairs come from it', () => {
    const w = build(
      { map: { file: 'none', player_start: [2, 5] }, resources: { logistics_start: 1000, intel_start: 0, supply_entry: 'east' } },
      [1, 11],
      { markers: { east: [17, 5] } }
    );
    // The gap is rows 3-7; row 3 is a boulder field: open on foot, a wall to wheels.
    for (let y = 0; y < 12; y++) if (y < 3 || y > 7) w.sim.setBlocked(12, y, true);
    w.sim.setBoulder(12, 3, true);
    const wire = w.sim.structureTypes.findIndex((t) => t.id === 'rr_wire');
    expect(w.runtime.constructReason('rr_wire', 12, 4, undefined, 0, 1, 4)).toBe('seals_passage');
    expect(w.sim.sealCutPairs(wire, 12, 4, 1, 4)).toEqual([[0, 1]]);
    expect(w.runtime.sealCutKind('rr_wire', 12, 4, 1, 4)).toBe('supply');
  });

  it('a line between the supply road and the enemy approach alone cuts only the approach: it names nothing, either way round', () => {
    for (const west of ['wave', 'supply'] as const) {
      const w = walled(west);
      expect(w.runtime.constructReason('rr_wire', 12, 4, undefined, 0, 1, 4), west).toBe('seals_passage');
      expect(w.runtime.sealCutKind('rr_wire', 12, 4, 1, 4), west).toBeNull();
    }
  });

  it('a start cut off from the supply road names the supply road', () => {
    const w = build(
      { map: { file: 'none', player_start: [2, 5] }, resources: { logistics_start: 1000, intel_start: 0, supply_entry: 'east' } },
      [1, 11],
      { markers: { east: [17, 5] } }
    );
    for (let y = 0; y < 12; y++) if (y < 4 || y > 7) w.sim.setBlocked(12, y, true);
    expect(w.runtime.sealCutKind('rr_wire', 12, 4, 1, 4)).toBe('supply');
  });

  it('a start cut off from an objective names the objective (the cut one), and an unknown type names nothing', () => {
    const w = build(
      {
        map: { file: 'none', player_start: [2, 5] },
        objectives: [
          { id: 'win', type: 'destroy_all', primary: true },
          { id: 'hold', type: 'capture', target: 'hill', primary: false },
        ],
      },
      [1, 11],
      { zones: { hill: [16, 4, 2, 2] } }
    );
    for (let y = 0; y < 12; y++) if (y < 4 || y > 7) w.sim.setBlocked(12, y, true);
    expect(w.runtime.sealCutKind('rr_wire', 12, 4, 1, 4)).toBe('objective');
    expect(w.runtime.sealCutKind('rr_nothing', 12, 4, 1, 4)).toBeNull();
  });

  it('the start and the supply road kept together, the wave cut off: only the approach is cut, so it names nothing', () => {
    const w = build(
      {
        map: { file: 'none', player_start: [2, 5] },
        enemy: {
          garrison: [{ unit: 'rr_dummy', count: 1, at: [19, 0] }],
          waves: [{ at_seconds: 900, units: [{ unit: 'rr_dummy', count: 1, from: 'east' }] }],
        },
        resources: { logistics_start: 1000, intel_start: 0, supply_entry: 'west' },
      },
      [1, 11],
      { markers: { east: [17, 5], west: [2, 7] } }
    );
    for (let y = 0; y < 12; y++) if (y < 4 || y > 7) w.sim.setBlocked(12, y, true);
    const wire = w.sim.structureTypes.findIndex((t) => t.id === 'rr_wire');
    // Anchors: the start (0), the wave (1), the supply road (2). Cut: start-wave and wave-supply; start-supply holds.
    expect(w.sim.sealCutPairs(wire, 12, 4, 1, 4)).toEqual([[0, 1], [1, 2]]);
    expect(w.runtime.sealCutKind('rr_wire', 12, 4, 1, 4)).toBeNull();
  });

  it('a start cut off from a wave AND an objective beyond it names the objective, though the wave pair comes first', () => {
    const w = build(
      {
        map: { file: 'none', player_start: [2, 5] },
        enemy: {
          garrison: [{ unit: 'rr_dummy', count: 1, at: [19, 0] }],
          waves: [{ at_seconds: 900, units: [{ unit: 'rr_dummy', count: 1, from: 'east' }] }],
        },
        objectives: [
          { id: 'win', type: 'destroy_all', primary: true },
          { id: 'hold', type: 'capture', target: 'hill', primary: false },
        ],
      },
      [1, 11],
      { markers: { east: [17, 5] }, zones: { hill: [16, 8, 2, 2] } }
    );
    for (let y = 0; y < 12; y++) if (y < 4 || y > 7) w.sim.setBlocked(12, y, true);
    const wire = w.sim.structureTypes.findIndex((t) => t.id === 'rr_wire');
    const pairs = w.sim.sealCutPairs(wire, 12, 4, 1, 4);
    expect(pairs?.[0]).toEqual([0, 1]); // the start and the wave, first
    expect(w.runtime.sealCutKind('rr_wire', 12, 4, 1, 4)).toBe('objective');
  });
});

describe('a work is refused inside a protected ROE zone', () => {
  const roe = { enabled: true, flagged_zones: ['mosque'] };
  it('a run that enters the zone, a footprint that overlaps it: protected_zone; one tile short of it: accepted', () => {
    const w = build({ roe }, [7, 5], { zones: { mosque: [10, 2, 3, 3] } });
    // The zone is x 10-12, y 2-4.
    expect(w.runtime.constructReason('rr_wire', 6, 3, undefined, 0, 0, 4)).toBeNull(); // 6..9: one tile short of x 10
    expect(w.runtime.constructReason('rr_wire', 7, 3, undefined, 0, 0, 4)).toBe('protected_zone'); // 7..10
    expect(w.runtime.constructReason('rr_wire', 13, 3, undefined, 0, 2, 3)).toBe('protected_zone'); // 13, 12, 11 westward
    expect(w.runtime.constructReason('rr_wire', 9, 1, undefined, 0, 1, 4)).toBeNull(); // column 9, beside the zone
    expect(w.runtime.constructReason('rr_wire', 11, 7, undefined, 0, 3, 3)).toBeNull(); // y 7, 6, 5 north: one short
    expect(w.runtime.constructReason('rr_wire', 11, 7, undefined, 0, 3, 4)).toBe('protected_zone'); // y 7..4 enters
    expect(w.runtime.constructReason('rr_outpost', 9, 4)).toBe('protected_zone'); // 9-10 x 4-5 takes (10, 4)
    expect(w.runtime.constructReason('rr_outpost', 8, 5)).toBeNull(); // 8-9 x 5-6, clear
    expect(w.runtime.constructReason('rr_outpost', 10, 0)).toBeNull(); // 10-11 x 0-1, just north of it
    expect(w.runtime.constructReason('rr_outpost', 10, 1)).toBe('protected_zone'); // its second row, y 2, is inside
    expect(w.runtime.requestConstruct('rr_wire', 7, 3, undefined, 0, 0, 4)).toBe(false);
  });
  it('the same zone not flagged refuses nothing', () => {
    const w = build({ roe: { enabled: true, flagged_zones: [] } }, [7, 5], { zones: { mosque: [10, 2, 3, 3] } });
    expect(w.runtime.constructReason('rr_wire', 7, 3, undefined, 0, 0, 4)).toBeNull();
  });
  it('a flagged zone under ROE switched off refuses nothing', () => {
    const w = build({ roe: { enabled: false, flagged_zones: ['mosque'] } }, [7, 5], { zones: { mosque: [10, 2, 3, 3] } });
    expect(w.runtime.constructReason('rr_wire', 7, 3, undefined, 0, 0, 4)).toBeNull();
  });
});
