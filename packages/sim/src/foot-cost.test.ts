// GH-73 B5 (GH-66 S4, docs/design/barriers.md section 2.2): the per-tile foot cost and its matched slowdown.
//
// A costed barrier (wire at 30, the berm at 10) writes `footCost`; a FOOT field adds it to the step INTO the tile, vehicle
// and air fields never read it, and a foot unit standing in the tile walks at COST_ORTH / (COST_ORTH + cost) of its speed,
// so the time a crossing takes is the cost the field charged for it. Every oracle here is a literal: a cost worked out by
// hand on the grid below, a tick count from the unit's speed, a Q16.16 fraction. The mutations that turn each red are in
// the commit message.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { FlowField, COST_ORTH, DIR_DX, DIR_DY, DIR_NONE } from './flowfield';
import { Sim, type UnitTypeJson } from './sim';
import { internals, encodeSim, restoreSim } from './snapshot';
import { footSlowFor, structureTypeFromJson, MAX_BARRIER_FOOT_COST, type StructureTypeJson } from './structures';

const wire = (cost: number): StructureTypeJson => ({
  id: `wire_${cost}`,
  hp_per_tile: 40,
  rubble_cover: 0,
  per_tile: true,
  low_profile: true,
  standing_cover: 0,
  barrier: { blocks: 'wheeled', foot_cost: cost },
});

/** One tile a second: 20 ticks a tile in the open, so a slowdown reads directly in ticks. */
const FOOT: UnitTypeJson = {
  id: 'fc_foot',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 4, signature: 0.6 },
  weapons: [],
};
const HELO: UnitTypeJson = {
  id: 'fc_helo',
  role: 'attack_helo',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1, domain: 'air' },
  sensors: { optics: 1, sight_tiles: 4, signature: 0.6 },
  weapons: [],
};

// The route pair. An 11 x 7 grid with a line of costed tiles at x = 5 from y = 0 to y = 4, and open ground below it.
// From (2,1) to (8,1): straight across is six orthogonal steps, 60, plus the cost of the one wire tile it enters (no
// diagonal may enter it: both its companions are wire). Round the end of the line, no diagonal may cut the corner at
// (5,4) either, so it is (2,1) -> (4,5), two diagonals and two steps, 48; then (4,5) -> (5,5) -> (6,5), 20; then
// (6,5) -> (8,1), 48 again: 116 in all. The two swap where 60 + cost passes 116: below 56 the field crosses, above it
// goes round.
const RW = 11;
const RH = 7;
const LINE = [0, 1, 2, 3, 4].map((y) => y * RW + 5);
const START = 1 * RW + 2;

function routeField(cost: number | null): FlowField {
  const blocked = new Uint8Array(RW * RH);
  const elevation = new Uint8Array(RW * RH);
  const foot = new Uint8Array(RW * RH);
  for (const t of LINE) foot[t] = cost ?? 0;
  const f = new FlowField(RW, RH);
  f.compute(blocked, elevation, 8, 1, cost === null ? null : foot);
  return f;
}

/** The tiles a unit at `from` walks, following the field to its goal. */
function walk(f: FlowField, from: number): number[] {
  const out = [from];
  let t = from;
  for (let i = 0; i < RW * RH && f.dirs[t] !== DIR_NONE; i++) {
    const d = f.dirs[t];
    t += DIR_DX[d] + DIR_DY[d] * RW;
    out.push(t);
  }
  return out;
}

describe('the route pair: across the wire, or round it, swapping where the cost passes the detour', () => {
  it('cost 30 crosses: 60 for the walk and 30 for the one wire tile', () => {
    const f = routeField(30);
    expect(f.costAt(START)).toBe(90);
    expect(walk(f, START)).toContain(1 * RW + 5);
  });

  it('cost 60 goes round the end of the line: 116, and no wire tile on the way', () => {
    const f = routeField(60);
    expect(f.costAt(START)).toBe(116);
    const tiles = walk(f, START);
    for (const t of LINE) expect(tiles).not.toContain(t);
    expect(tiles).toContain(5 * RW + 5);
  });

  it('at 55 it still crosses (115) and at 57 it goes round (116)', () => {
    expect(routeField(55).costAt(START)).toBe(115);
    expect(walk(routeField(55), START)).toContain(1 * RW + 5);
    expect(routeField(57).costAt(START)).toBe(116);
    for (const t of LINE) expect(walk(routeField(57), START)).not.toContain(t);
  });

  it('no corner cutting past a costed tile: a lone wire tile is walked round square, not grazed', () => {
    // A single costed tile at (5,1). Round it the cheap way would be (4,1) -> (5,0) -> (6,1), two diagonals past its
    // corners; barred, the route leaves the row a tile earlier and steps straight past it along row 0.
    const blocked = new Uint8Array(RW * RH);
    const foot = new Uint8Array(RW * RH);
    foot[1 * RW + 5] = 30;
    const f = new FlowField(RW, RH);
    f.compute(blocked, new Uint8Array(RW * RH), 8, 1, foot);
    // (2,1) -> (3,1) 10, -> (4,0) 14, -> (5,0) 10, -> (6,0) 10, -> (7,1) 14, -> (8,1) 10: 68, against 90 straight through.
    expect(f.costAt(START)).toBe(68);
    const tiles = walk(f, START);
    expect(tiles).not.toContain(1 * RW + 5);
    // The field never steps diagonally from a tile beside the wire to a tile beside it: both steps past (5,0) are straight.
    expect(tiles).toContain(0 * RW + 5);
    expect(tiles).toContain(0 * RW + 6);
  });

  it('no column (a vehicle or air field) and a column of zeros (no barrier yet) both cost the bare 60', () => {
    expect(routeField(null).costAt(START)).toBe(60);
    expect(routeField(0).costAt(START)).toBe(60);
  });

  it('the cost is paid on ENTERING the tile: from a wire tile to its neighbour costs a plain step', () => {
    // Field toward (6,1), the open tile east of the wire at (5,1): standing on the wire, one step costs 10, not 40.
    const blocked = new Uint8Array(RW * RH);
    const foot = new Uint8Array(RW * RH);
    for (const t of LINE) foot[t] = 30;
    const f = new FlowField(RW, RH);
    f.compute(blocked, new Uint8Array(RW * RH), 6, 1, foot);
    expect(f.costAt(1 * RW + 5)).toBe(10);
    // And from (4,1), one step west of the wire, the cheapest way in is through a wire tile: 10 + 30 + 10.
    expect(f.costAt(1 * RW + 4)).toBe(50);
  });
});

describe('the matched slowdown: the time a crossing takes is the cost the field charged', () => {
  it('the speed kept is COST_ORTH over COST_ORTH plus the cost, as Q16.16', () => {
    expect(COST_ORTH).toBe(10); // `footSlowFor` writes it as a literal, so structures.ts imports no pathing
    expect(footSlowFor(0)).toBe(65536);
    expect(footSlowFor(30)).toBe(16384); // 10 / 40 = 1/4
    expect(footSlowFor(10)).toBe(32768); // 10 / 20 = 1/2
    expect(footSlowFor(60)).toBe(9362); // 10 / 70, floored on the Q16.16 grid
    const t = structureTypeFromJson(wire(30), 20);
    expect(t.footCost).toBe(30);
    expect(t.footSlow).toBe(16384);
  });

  /** Ticks for one unit to walk from (2.5, 1.5) to (8.5, 1.5) on a 11 x 7 map, across a costed column at x = 5 or not. */
  function crossingTicks(cost: number, air = false): { ticks: number; maxY: number } {
    const sim = new Sim({ seed: 5, width: RW, height: RH, capacity: 8 });
    const type = sim.addStructureType(wire(cost === 0 ? 30 : cost));
    // The whole column, so there is no way round: the crossing is straight through one tile of it.
    if (cost > 0) for (let y = 0; y < RH; y++) sim.addStructure(type, [y * RW + 5]);
    const u = sim.addUnitType(air ? HELO : FOOT);
    const id = sim.spawn(u, 0, fx.from(2.5), fx.from(1.5));
    sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(8.5), y: fx.from(1.5), exact: true });
    let maxY = 0;
    for (let tick = 1; tick <= 400; tick++) {
      sim.tick();
      const y = fx.toNumber(sim.state.posY[id]);
      if (y > maxY) maxY = y;
      if (sim.state.posX[id] === fx.from(8.5) && sim.state.posY[id] === fx.from(1.5)) return { ticks: tick, maxY };
    }
    throw new Error('never arrived');
  }

  it('a one-tile crossing at cost 30 takes 60 ticks more than the open walk: three tiles of time, as charged', () => {
    const open = crossingTicks(0);
    const wired = crossingTicks(30);
    expect(wired.maxY).toBeLessThan(2); // it went straight across, not round
    // 20 ticks a tile in the open; inside the wire a quarter of the speed, 80 ticks: 60 more, the field's 30 / 10 tiles.
    expect(wired.ticks - open.ticks).toBeGreaterThanOrEqual(58);
    expect(wired.ticks - open.ticks).toBeLessThanOrEqual(62);
  });

  it('at cost 10 (the berm) the same crossing takes 20 ticks more', () => {
    const open = crossingTicks(0);
    const berm = crossingTicks(10);
    expect(berm.ticks - open.ticks).toBeGreaterThanOrEqual(18);
    expect(berm.ticks - open.ticks).toBeLessThanOrEqual(22);
  });

  it('an aircraft flies over the wire at its own speed', () => {
    expect(crossingTicks(30, true).ticks).toBe(crossingTicks(0, true).ticks);
  });
});

describe('the sim routes on the cost: the same pair, as orders', () => {
  function sim(cost: number): { s: Sim; id: number } {
    const s = new Sim({ seed: 7, width: RW, height: RH, capacity: 8 });
    const type = s.addStructureType(wire(cost));
    for (const t of LINE) s.addStructure(type, [t]);
    const u = s.addUnitType(FOOT);
    const id = s.spawn(u, 0, fx.from(2.5), fx.from(1.5));
    s.queueCommand({ kind: 'move', ids: [id], x: fx.from(8.5), y: fx.from(1.5), exact: true });
    return { s, id };
  }

  function maxYOnTheWay(cost: number): number {
    const { s, id } = sim(cost);
    let maxY = 0;
    for (let i = 0; i < 400; i++) {
      s.tick();
      const y = fx.toNumber(s.state.posY[id]);
      if (y > maxY) maxY = y;
    }
    expect(s.state.posX[id]).toBe(fx.from(8.5));
    return maxY;
  }

  it('wire at 30: the rifleman walks through it', () => {
    expect(maxYOnTheWay(30)).toBeLessThan(2);
  });

  it('a cost of 60: the rifleman walks round the end of the line', () => {
    expect(maxYOnTheWay(60)).toBeGreaterThan(5);
  });

  it('cutting a tile of the cost-60 line opens the straight way again (the cost-down repair, in the sim)', () => {
    const { s, id } = sim(60);
    s.tick();
    s.debugDestroyStructure(1); // the wire at (5,1)
    let maxY = 0;
    for (let i = 0; i < 400; i++) {
      s.tick();
      const y = fx.toNumber(s.state.posY[id]);
      if (y > maxY) maxY = y;
    }
    expect(maxY).toBeLessThan(2);
    expect((internals(s).footCost as Uint8Array)[1 * RW + 5]).toBe(0);
    expect((internals(s).footCost as Uint8Array)[2 * RW + 5]).toBe(60);
  });
});

describe('the column folds into the hash only once a costed barrier stands', () => {
  it('a wheeled barrier with no cost leaves the fold off, and a cost written behind it moves nothing', () => {
    const s = new Sim({ seed: 3, width: RW, height: RH, capacity: 8 });
    const type = s.addStructureType(wire(0));
    s.addStructure(type, [LINE[0]]);
    const p = internals(s) as { footCostLive: boolean; footCost: Uint8Array };
    expect(p.footCostLive).toBe(false);
    const before = s.hash();
    p.footCost[3] = 7;
    expect(s.hash()).toBe(before);
    p.footCostLive = true;
    const live = s.hash();
    expect(live).not.toBe(before);
    // With the fold on, the column itself is in it: one tile's cost alone moves the hash.
    p.footCost[3] = 8;
    expect(s.hash()).not.toBe(live);
  });

  it('a costed barrier turns it on, and its fall moves the hash', () => {
    const s = new Sim({ seed: 3, width: RW, height: RH, capacity: 8 });
    const type = s.addStructureType(wire(30));
    const id = s.addStructure(type, [LINE[0]]);
    expect((internals(s) as { footCostLive: boolean }).footCostLive).toBe(true);
    const standing = s.hash();
    s.debugDestroyStructure(id);
    expect((internals(s).footCost as Uint8Array)[LINE[0]]).toBe(0);
    expect(s.hash()).not.toBe(standing);
  });
});

describe('a snapshot carries the column', () => {
  function world(): Sim {
    const s = new Sim({ seed: 9, width: RW, height: RH, capacity: 8 });
    const type = s.addStructureType(wire(30));
    for (const t of LINE) s.addStructure(type, [t]);
    s.addUnitType(FOOT);
    return s;
  }

  it('restores into a fresh twin with the same hash, the same column and a walker that keeps its pace', () => {
    const a = world();
    const id = a.spawn(0, 0, fx.from(2.5), fx.from(1.5));
    a.queueCommand({ kind: 'move', ids: [id], x: fx.from(8.5), y: fx.from(1.5), exact: true });
    for (let i = 0; i < 70; i++) a.tick(); // inside the wire by now
    a.debugDestroyStructure(3);
    const b = world();
    restoreSim(b, encodeSim(a));
    expect(b.hash()).toBe(a.hash());
    expect(Array.from(internals(b).footCost as Uint8Array)).toEqual(Array.from(internals(a).footCost as Uint8Array));
    for (let i = 0; i < 120; i++) {
      a.tick();
      b.tick();
    }
    expect(b.hash()).toBe(a.hash());
    expect(b.state.posX[id]).toBe(a.state.posX[id]);
  });

  it('a cost the fold would hide, or one past the data range, is refused', () => {
    const src = world();
    (internals(src) as { footCostLive: boolean }).footCostLive = false;
    expect(() => restoreSim(world(), encodeSim(src))).toThrow(/foot cost set with footCostLive false/);
    const big = world();
    (internals(big).footCost as Uint8Array)[0] = MAX_BARRIER_FOOT_COST + 1;
    expect(() => restoreSim(world(), encodeSim(big))).toThrow(/outside 0\.\.60/);
    const bare = world();
    (internals(bare).footCost as Uint8Array)[0] = 30; // tile 0 has no barrier on it
    expect(() => restoreSim(world(), encodeSim(bare))).toThrow(/no wheeled barrier on the tile/);
  });
});

describe('the foot cost is refused where it makes no sense, by name', () => {
  it('on a wall (blocks "all"): its tile is never entered on foot', () => {
    expect(() => structureTypeFromJson({ ...wire(30), barrier: { blocks: 'all', foot_cost: 30 } }, 20)).toThrow(/foot_cost needs blocks "wheeled"/);
  });

  it('a fraction, a negative or past 60', () => {
    expect(() => structureTypeFromJson(wire(2.5), 20)).toThrow(/foot_cost 2.5/);
    expect(() => structureTypeFromJson(wire(-1), 20)).toThrow(/foot_cost -1/);
    expect(() => structureTypeFromJson(wire(61), 20)).toThrow(/foot_cost 61/);
    expect(structureTypeFromJson(wire(60), 20).footCost).toBe(60);
  });

  it('a type with no barrier, or a barrier with no cost, costs nothing and keeps its whole speed', () => {
    const plain = structureTypeFromJson({ id: 'plain', hp_per_tile: 100 }, 20);
    expect(plain.footCost).toBe(0);
    expect(plain.footSlow).toBe(65536);
    expect(structureTypeFromJson(wire(0), 20).footSlow).toBe(65536);
  });
});
