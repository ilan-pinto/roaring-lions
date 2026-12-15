// GH-24: stepDetection reads its targets from a bucket grid (detection-grid.ts). The grid may only change which
// pairs are LOOKED at, never what the world becomes. The oracle is the pre-grid loop itself, kept behind
// `debugDetectionScan('all')`: two sims built and driven identically, one on the grid and one scanning every target
// for every observer, must agree on hash(), on every event (contact events carry the observer that won
// `bestObserver`, so order-of-observers mistakes show here), and on every (side, target) contact confidence and
// level, on every tick.
//
// The worlds are chosen to sit on the grid's edges: fractional positions everywhere (so targets fall at every
// sub-tile offset from a sight boundary), sights of 5.5, 7.5, 8, 10 and 16 tiles, multi-tile buildings that both
// observers and targets garrison (window eyes, the overflow list, the observer's building box), an outpost whose
// `sight_bonus` widens a garrisoned observer's reach, aircraft, civilians, combat with deaths, map sides that are
// not a multiple of the cell size, and a map above the grid's limit (the grid off).
//
// The oracle is NOT the pre-grid code verbatim: the 'all' scan runs the new `observeTarget`, with the per-observer
// terms (sight, optics, eye lift) hoisted out of the pair loop, so it answers which pairs are looked at, not whether
// the per-pair maths is unchanged; the unchanged golden hash and the full sim suite cover that.
//
// Falsification (run before this landed, each a one-line mutation of detection-grid.ts or the stepDetection loop,
// each turned this file red): see the PR body for the list and the failing assertions.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type Command, type SimEvent, type UnitTypeJson } from './sim';
import type { StructureTypeJson } from './structures';
import { CELL_SHIFT, gridFits } from './detection-grid';

const HOUSE: StructureTypeJson = { id: 'g_house', hp_per_tile: 900, garrison_slots: 4 };
const OUTPOST: StructureTypeJson = {
  id: 'g_outpost', hp_per_tile: 900, garrison_slots: 3,
  aura: { garrison: { range_bonus: 1, sight_bonus: 2 } },
};

const RIFLE = {
  id: 'g_rifle', type: 'small_arms', range_tiles: 7, effective_range_tiles: 5, accuracy: 0.3,
  penetration: 8, damage: 6, suppression: 20, rof_per_min: 120,
};
function squad(id: string, sight: number, signature: number): UnitTypeJson {
  return {
    id, role: 'infantry',
    hull: { hp: 600, armor: { front: 10, side: 10, rear: 10 } },
    mobility: { speed_tiles_s: 1.2 },
    sensors: { optics: 1, sight_tiles: sight, signature },
    abilities: ['garrison'],
    weapons: [RIFLE],
  };
}
const TYPES: UnitTypeJson[] = [
  squad('g_sq55', 5.5, 0.5),
  squad('g_sq75', 7.5, 0.6),
  squad('g_sq8', 8, 0.45),
  squad('g_sq10', 10, 0.7),
  {
    id: 'g_tank', role: 'mbt',
    hull: { hp: 3000, armor: { front: 700, side: 300, rear: 150 } },
    mobility: { speed_tiles_s: 1.4 },
    sensors: { optics: 1.2, sight_tiles: 10, signature: 1 },
    weapons: [],
  },
  {
    id: 'g_drone', role: 'drone',
    hull: { hp: 120, armor: { front: 0, side: 0, rear: 0 } },
    mobility: { speed_tiles_s: 2.2, domain: 'air' },
    sensors: { optics: 2, sight_tiles: 16, signature: 0.3 },
  },
];

/** A fixed integer stream (the test's own, not the sim's): the same numbers for both sims. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s >>> 8;
  };
}

interface Plan {
  width: number;
  height: number;
  units: number;
  seed: number;
  ticks: number;
}

/** Builds the world and returns the per-tick command script, so both sims get identical inputs. */
function build(plan: Plan, mode: 'grid' | 'all', cellShift = CELL_SHIFT): { sim: Sim; script: Map<number, Command[]> } {
  const { width, height } = plan;
  const sim = new Sim({ seed: plan.seed, width, height, capacity: plan.units + 8 });
  sim.debugDetectionScan(mode, cellShift);
  const house = sim.addStructureType(HOUSE);
  const outpost = sim.addStructureType(OUTPOST);
  const types = TYPES.map((t) => sim.addUnitType(t));
  const rnd = lcg(plan.seed);
  const script = new Map<number, Command[]>();
  const push = (t: number, c: Command): void => {
    const list = script.get(t);
    if (list === undefined) script.set(t, [c]);
    else list.push(c);
  };
  // Buildings: 3x2, 2x3, 3x3 and 2x3 outposts, and a 7x5 block, spread over the map, so window eyes sit from half a
  // tile to three tiles from the centroid.
  const shapes: Array<[number, number, number, { owner?: number }?]> = [
    [house, 3, 2], [house, 7, 5], [outpost, 3, 3, { owner: 0 }], [house, 3, 2], [outpost, 2, 3, { owner: 1 }],
  ];
  const structures: Array<{ id: number; x: number; y: number }> = [];
  for (let b = 0; b < shapes.length; b++) {
    const [ti, bw, bh, opts] = shapes[b];
    const x = 3 + ((b * 11 + (rnd() % 5)) % (width - 12));
    const y = 3 + ((b * 7 + (rnd() % 7)) % (height - 10));
    const tiles: number[] = [];
    for (let ty = y; ty < y + bh; ty++) for (let tx = x; tx < x + bw; tx++) tiles.push(ty * width + tx);
    structures.push({ id: sim.addStructure(ti, tiles, opts), x, y });
  }
  // Units at fractional positions anywhere on the map, edge rows and columns included; side 2 civilians among them.
  const ids: number[] = [];
  for (let n = 0; n < plan.units; n++) {
    const side = n % 11 === 10 ? 2 : n & 1;
    const ty = types[side === 2 ? 2 : rnd() % types.length];
    const x = rnd() % (width * 256);
    const y = rnd() % (height * 256);
    ids.push(sim.spawn(ty, side, x << 8, y << 8));
  }
  // Squads walk into the buildings (garrisoned observers AND garrisoned targets), both sides.
  for (let k = 0; k < structures.length; k++) {
    const want: number[] = [];
    for (let n = k; n < ids.length && want.length < 3; n += 7) {
      if (n % 11 !== 10 && TYPES[sim.state.typeIdx[ids[n]]].abilities !== undefined) want.push(ids[n]);
    }
    push(1, { kind: 'garrison', ids: want, structure: structures[k].id });
  }
  // Every 30 ticks a handful of units are sent somewhere new, so pairs cross every sight boundary.
  for (let t = 15; t < plan.ticks; t += 30) {
    for (let j = 0; j < 6; j++) {
      const id = ids[rnd() % ids.length];
      if (id % 11 === 10) continue;
      const x = (rnd() % ((width - 2) * 256)) + 256;
      const y = (rnd() % ((height - 2) * 256)) + 256;
      push(t, { kind: (j & 1) === 0 ? 'move' : 'attackMove', ids: [id], x: x << 8, y: y << 8 });
    }
  }
  return { sim, script };
}

/** Every (side, target) contact confidence and level, folded. */
function contactDigest(sim: Sim): number {
  let h = 0x811c9dc5;
  for (let s = 0; s < 2; s++) {
    for (let t = 0; t < sim.entityCount; t++) {
      h = Math.imul(h ^ sim.contactConfidence(s, t), 16777619) >>> 0;
      h = Math.imul(h ^ sim.contactLevel(s, t), 16777619) >>> 0;
    }
  }
  return h;
}

interface Outcome {
  ticks: number;
  /** contact events seen, garrisoned-observer ticks: proof the world exercised what it claims to. */
  contacts: number;
  garrisonTicks: number;
  outpostTicks: number;
}

function compare(plan: Plan, cellShift = CELL_SHIFT): Outcome {
  const a = build(plan, 'grid', cellShift);
  const b = build(plan, 'all');
  let contacts = 0;
  let garrisonTicks = 0;
  let outpostTicks = 0;
  for (let t = 0; t < plan.ticks; t++) {
    for (const c of a.script.get(t) ?? []) a.sim.queueCommand(c);
    for (const c of b.script.get(t) ?? []) b.sim.queueCommand(c);
    const ea: SimEvent[] = a.sim.tick();
    const eb: SimEvent[] = b.sim.tick();
    if (JSON.stringify(ea) !== JSON.stringify(eb)) {
      expect(ea, `events diverged at tick ${t}`).toEqual(eb);
    }
    if (a.sim.hash() !== b.sim.hash()) expect(a.sim.hash(), `hash diverged at tick ${t}`).toBe(b.sim.hash());
    if (contactDigest(a.sim) !== contactDigest(b.sim)) {
      expect(contactDigest(a.sim), `contacts diverged at tick ${t}`).toBe(contactDigest(b.sim));
    }
    for (const e of ea) if (e.kind === 'contact') contacts++;
    let g = 0;
    let o = 0;
    for (let i = 0; i < a.sim.entityCount; i++) {
      const s = a.sim.state.garrisonedIn[i];
      if (s < 0 || a.sim.state.alive[i] === 0) continue;
      g++;
      if (s === 2 || s === 4) o++;
    }
    if (g > 0) garrisonTicks++;
    if (o > 0) outpostTicks++;
  }
  return { ticks: plan.ticks, contacts, garrisonTicks, outpostTicks };
}

describe('GH-24 detection grid: the same world as scanning every pair', { timeout: 60_000 }, () => {
  it('a 40 x 40 battle, 160 units, 600 ticks', () => {
    const o = compare({ width: 40, height: 40, units: 160, seed: 0x24_0001, ticks: 600 });
    // The world did what it claims: contacts formed and were lost, and observers sat in buildings, the outpost
    // (sight_bonus) included, for most of the run.
    expect(o.contacts).toBeGreaterThan(200);
    expect(o.garrisonTicks).toBeGreaterThan(400);
    expect(o.outpostTicks).toBeGreaterThan(300);
  });

  it('a 37 x 29 map (sides not a multiple of the cell), 120 units, 500 ticks', () => {
    const o = compare({ width: 37, height: 29, units: 120, seed: 0x24_0002, ticks: 500 });
    expect(o.contacts).toBeGreaterThan(100);
    expect(o.garrisonTicks).toBeGreaterThan(300);
  });

  // One-tile cells: no cell slack, so a reach, window or building box that is short by a fraction of a tile shows.
  it('the 40 x 40 battle again on one-tile cells', () => {
    const o = compare({ width: 40, height: 40, units: 160, seed: 0x24_0001, ticks: 600 }, 0);
    expect(o.outpostTicks).toBeGreaterThan(300);
  });

  it('a second 40 x 40 battle on one-tile cells, 200 units', () => {
    const o = compare({ width: 40, height: 40, units: 200, seed: 0x24_0005, ticks: 500 }, 0);
    expect(o.contacts).toBeGreaterThan(200);
  });

  it('the 37 x 29 map on one-tile cells', () => {
    compare({ width: 37, height: 29, units: 120, seed: 0x24_0002, ticks: 500 }, 0);
  });

  it('a 96 x 96 map, 200 units spread wide, 400 ticks', () => {
    const o = compare({ width: 96, height: 96, units: 200, seed: 0x24_0003, ticks: 400 });
    expect(o.contacts).toBeGreaterThan(100);
  });

  it('a 130 x 40 map: wider than 128, yet distSqFx cannot wrap (130^2 + 40^2 < 32768), so the grid is on', () => {
    expect(gridFits(130, 40)).toBe(true);
    const o = compare({ width: 130, height: 40, units: 120, seed: 0x24_0004, ticks: 200 });
    expect(o.contacts).toBeGreaterThan(20);
  });

  it('a 130 x 130 map (the grid off: distSqFx can wrap) runs the full scan, and still matches', () => {
    expect(gridFits(130, 130)).toBe(false);
    const o = compare({ width: 130, height: 130, units: 120, seed: 0x24_0006, ticks: 150 });
    expect(o.contacts).toBeGreaterThan(10);
  });
});

// The random worlds above cannot see every short bound: the grid's box is a square, so it over-covers a diagonal by
// up to a factor of sqrt 2, and a bound short by a tile or two only drops a pair that lies near an AXIS at the very
// edge of sight. These worlds put targets exactly there, on all four axes, a 64th of a tile inside sight of the eye
// that matters: the observer's own tile, a window of a 7 x 5 block three tiles from its centroid, an outpost's
// window with its +2 sight bonus, and a target at a window of the block. Each case also asserts, from the oracle
// sim, that the boundary targets ARE seen, so a case that stopped reaching the boundary would fail rather than pass.
const BLOCK: StructureTypeJson = { id: 'g_block', hp_per_tile: 900, garrison_slots: 4 };
const WATCHER: UnitTypeJson = {
  id: 'g_watcher', role: 'infantry',
  hull: { hp: 600, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 3 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  abilities: ['garrison'],
};
const DUMMY: UnitTypeJson = {
  id: 'g_dummy', role: 'infantry',
  hull: { hp: 600, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 1, signature: 1 },
  abilities: ['garrison'],
};
type Case = 'open' | 'rounding' | 'block-observer' | 'outpost-observer' | 'block-target';
const W = 48;
const EPS = 1 / 64;

function boundaryWorld(c: Case, mode: 'grid' | 'all', cellShift: number): { sim: Sim; probes: number[]; events: SimEvent[] } {
  const sim = new Sim({ seed: 0x24_00b0, width: W, height: W, capacity: 32 });
  sim.debugDetectionScan(mode, cellShift);
  const block = sim.addStructureType(BLOCK);
  const outpost = sim.addStructureType(OUTPOST);
  const watcher = sim.addUnitType(WATCHER);
  const dummy = sim.addUnitType(DUMMY);
  const events: SimEvent[] = [];
  const settle = (id: number, s: number): void => {
    sim.queueCommand({ kind: 'garrison', ids: [id], structure: s });
    for (let k = 0; k < 400 && sim.state.garrisonedIn[id] !== s; k++) events.push(...sim.tick());
    if (sim.state.garrisonedIn[id] !== s) throw new Error(`unit ${id} never got into structure ${s}`);
  };
  const rectAt = (ti: number, x: number, y: number, w: number, h: number, owner?: number): number => {
    const tiles: number[] = [];
    for (let ty = y; ty < y + h; ty++) for (let tx = x; tx < x + w; tx++) tiles.push(ty * W + tx);
    return sim.addStructure(ti, tiles, owner === undefined ? undefined : { owner });
  };
  // Four probes, one per axis, `reach` beyond the centre tile of each edge of the tile box [x0, x1] x [y0, y1]: for a
  // garrisoned observer that edge tile is the window the probe is seen from.
  const probes: number[] = [];
  const ring = (x0: number, y0: number, x1: number, y1: number, reach: number): void => {
    const yMid = y0 + ((y1 - y0) >> 1) + 0.5;
    const xMid = x0 + ((x1 - x0) >> 1) + 0.5;
    probes.push(sim.spawn(dummy, 1, fx.from(x1 + 0.5 + reach), fx.from(yMid)));
    probes.push(sim.spawn(dummy, 1, fx.from(x0 + 0.5 - reach), fx.from(yMid)));
    probes.push(sim.spawn(dummy, 1, fx.from(xMid), fx.from(y1 + 0.5 + reach)));
    probes.push(sim.spawn(dummy, 1, fx.from(xMid), fx.from(y0 + 0.5 - reach)));
  };
  if (c === 'open') {
    // An observer at a fractional spot; its eye is its position.
    sim.spawn(watcher, 0, fx.from(20.75), fx.from(21.25));
    probes.push(sim.spawn(dummy, 1, fx.from(20.75 + 8 - EPS), fx.from(21.25)));
    probes.push(sim.spawn(dummy, 1, fx.from(20.75 - 8 + EPS), fx.from(21.25)));
    probes.push(sim.spawn(dummy, 1, fx.from(20.75), fx.from(21.25 + 8 - EPS)));
    probes.push(sim.spawn(dummy, 1, fx.from(20.75), fx.from(21.25 - 8 + EPS)));
  } else if (c === 'rounding') {
    // distSqFx floors dx >> 8, so a POSITIVE offset loses up to 255/65536 of a tile: an eye at the last sixteenth-bit
    // of tile 20 sees a target 8 tiles and 255/65536 east, which stands on tile 29 -- nine tiles over, one past
    // ceil(sight). This is the pair the reach's `+ 1` exists for.
    const ox = (20 << 16) + 0xffff;
    const oy = (21 << 16) + 0xffff;
    sim.spawn(watcher, 0, ox, oy);
    probes.push(sim.spawn(dummy, 1, ox + (8 << 16) + 255, oy));
    probes.push(sim.spawn(dummy, 1, ox, oy + (8 << 16) + 255));
  } else if (c === 'block-observer') {
    const s = rectAt(block, 20, 20, 7, 5);
    const o = sim.spawn(watcher, 0, fx.from(19.5), fx.from(22.5));
    settle(o, s);
    ring(20, 20, 26, 24, 8 - EPS);
  } else if (c === 'outpost-observer') {
    const s = rectAt(outpost, 20, 20, 3, 3, 0);
    const o = sim.spawn(watcher, 0, fx.from(19.5), fx.from(21.5));
    settle(o, s);
    ring(20, 20, 22, 22, 10 - EPS);
  } else {
    // The target is in the block; observers in the open stand due east, west, south and north of the block's edge
    // centres, a 64th inside sight of the nearest window (three tiles nearer than the centroid on the long axis).
    const s = rectAt(block, 20, 20, 7, 5);
    const t = sim.spawn(dummy, 1, fx.from(19.5), fx.from(22.5));
    settle(t, s);
    sim.spawn(watcher, 0, fx.from(26.5 + 8 - EPS), fx.from(22.5));
    sim.spawn(watcher, 0, fx.from(20.5 - 8 + EPS), fx.from(22.5));
    sim.spawn(watcher, 0, fx.from(23.5), fx.from(24.5 + 8 - EPS));
    sim.spawn(watcher, 0, fx.from(23.5), fx.from(20.5 - 8 + EPS));
    probes.push(t);
  }
  for (let k = 0; k < 3; k++) events.push(...sim.tick());
  return { sim, probes, events };
}

describe('GH-24 detection grid: targets on the sight boundary, along every axis', () => {
  const cases: Case[] = ['open', 'rounding', 'block-observer', 'outpost-observer', 'block-target'];
  for (const shift of [0, CELL_SHIFT]) {
    for (const c of cases) {
      it(`${c}, cells of ${1 << shift} tile(s)`, () => {
        const a = boundaryWorld(c, 'grid', shift);
        const b = boundaryWorld(c, 'all', shift);
        // The oracle sees every boundary target: the case reaches the edge of sight.
        for (const p of b.probes) expect(b.sim.contactConfidence(0, p), `oracle sees probe ${p}`).toBeGreaterThan(0);
        expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events));
        expect(contactDigest(a.sim)).toBe(contactDigest(b.sim));
        expect(a.sim.hash()).toBe(b.sim.hash());
      });
    }
  }
});

// The distSqFx wrap (found in review): `dx >> 8` floors, so two units a 256th of a tile inside opposite corners of a
// 128 x 128 map are 32768 apart on each axis, 2^30 + 2^30 wraps to -2^31, and the full scan reads them as point-blank.
// The grid cannot see that pair, so it must be off on exactly the maps where the wrap is possible (`gridFits`), and
// on everywhere else. And units standing just outside the map, as observers and as targets, on every edge.
function gridOn(sim: Sim): boolean {
  return (sim as unknown as { detectionScan(): { grid: { on: boolean } } }).detectionScan().grid.on;
}

function cornerPair(w: number, h: number, mode: 'grid' | 'all'): { sim: Sim; target: number; events: SimEvent[] } {
  const sim = new Sim({ seed: 0x24_0128, width: w, height: h, capacity: 4 });
  sim.debugDetectionScan(mode);
  const t = sim.addUnitType(DUMMY);
  sim.spawn(t, 0, (w << 16) - 1, (h << 16) - 1);
  const target = sim.spawn(t, 1, 0, 0);
  return { sim, target, events: sim.tick() };
}

function offMap(mode: 'grid' | 'all', cellShift: number): { sim: Sim; probes: number[]; events: SimEvent[] } {
  // A quarter tile outside each edge, mid-edge, as targets (side 1) of in-map observers (side 0) four tiles in, and
  // as observers (side 0) of in-map targets (side 1) four tiles in on the other half of each edge.
  const sim = new Sim({ seed: 0x24_0ff0, width: W, height: W, capacity: 32 });
  sim.debugDetectionScan(mode, cellShift);
  const watcher = sim.addUnitType(WATCHER);
  const dummy = sim.addUnitType(DUMMY);
  const out = 1 / 4;
  const probes: number[] = [];
  const edges: Array<[number, number, number, number]> = [
    // off-map point, then the in-map point four tiles in, for x = -1/4, x = W + 1/4, y = -1/4, y = W + 1/4
    [-out, 12.5, 4 - out, 12.5],
    [W + out, 12.5, W - 4 + out, 12.5],
    [12.5, -out, 12.5, 4 - out],
    [12.5, W + out, 12.5, W - 4 + out],
  ];
  for (const [x, y, ix, iy] of edges) {
    sim.spawn(watcher, 0, fx.from(ix), fx.from(iy));
    probes.push(sim.spawn(dummy, 1, fx.from(x), fx.from(y)));
    // The same edge's other half (36 tiles along): the off-map unit observes.
    const ox = x === 12.5 ? 36.5 : x;
    const oy = y === 12.5 ? 36.5 : y;
    const tx = ix === 12.5 ? 36.5 : ix;
    const ty = iy === 12.5 ? 36.5 : iy;
    sim.spawn(watcher, 0, fx.from(ox), fx.from(oy));
    probes.push(sim.spawn(dummy, 1, fx.from(tx), fx.from(ty)));
  }
  return { sim, probes, events: sim.tick() };
}

describe('GH-24 detection grid: the distSqFx wrap and the map edge', () => {
  it('the grid is off exactly where distSqFx can wrap', () => {
    expect(gridOn(new Sim({ seed: 1, width: 128, height: 128, capacity: 2 }))).toBe(false);
    expect(gridOn(new Sim({ seed: 1, width: 127, height: 127, capacity: 2 }))).toBe(true);
    expect(gridOn(new Sim({ seed: 1, width: 128, height: 127, capacity: 2 }))).toBe(true);
    expect(gridOn(new Sim({ seed: 1, width: 96, height: 96, capacity: 2 }))).toBe(true);
    expect(gridOn(new Sim({ seed: 1, width: 181, height: 1, capacity: 2 }))).toBe(true); // 32761 + 1 < 32768
    expect(gridOn(new Sim({ seed: 1, width: 182, height: 1, capacity: 2 }))).toBe(false);
  });

  it('128 x 128: the corner pair the full scan sees through the wrap, and the grid (off) agrees', () => {
    const a = cornerPair(128, 128, 'grid');
    const b = cornerPair(128, 128, 'all');
    // The oracle really does see across the map: this case reaches the wrap.
    expect(b.sim.contactConfidence(0, b.target)).toBeGreaterThan(0);
    expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events));
    expect(a.sim.hash()).toBe(b.sim.hash());
  });

  for (const [w, h] of [[127, 127], [128, 127]] as const) {
    it(`${w} x ${h}: the corner pair is not seen by either, with the grid on`, () => {
      const a = cornerPair(w, h, 'grid');
      const b = cornerPair(w, h, 'all');
      expect(gridOn(a.sim)).toBe(true);
      expect(b.sim.contactConfidence(0, b.target)).toBe(0);
      expect(a.sim.hash()).toBe(b.sim.hash());
    });
  }

  it('an observer 200 tiles off the map sees an in-map target through the wrap; the full-scan fallback keeps that', () => {
    // dx = 210 tiles: (210 * 256)^2 = 2.89e9 wraps negative, so the old loop calls the pair visible. A grid box around
    // tile -200 is empty, so only the off-map observer's full scan reproduces it.
    const far = (mode: 'grid' | 'all'): { sim: Sim; target: number; events: SimEvent[] } => {
      const sim = new Sim({ seed: 0x24_0200, width: W, height: W, capacity: 4 });
      sim.debugDetectionScan(mode);
      const watcher = sim.addUnitType(WATCHER);
      const dummy = sim.addUnitType(DUMMY);
      sim.spawn(watcher, 0, fx.from(-199.5), fx.from(20.5));
      const target = sim.spawn(dummy, 1, fx.from(10.5), fx.from(20.5));
      return { sim, target, events: sim.tick() };
    };
    const a = far('grid');
    const b = far('all');
    expect(b.sim.contactConfidence(0, b.target), 'the oracle sees through the wrap').toBeGreaterThan(0);
    expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events));
    expect(a.sim.hash()).toBe(b.sim.hash());
  });

  for (const shift of [0, CELL_SHIFT]) {
    it(`units a quarter tile off every edge, observing and observed, cells of ${1 << shift} tile(s)`, () => {
      const a = offMap('grid', shift);
      const b = offMap('all', shift);
      // The oracle sees the four probes off the WEST and EAST edges (a target off-map, and an off-map observer's
      // target). Off the north and south edges the old loop is blind (losRay reads a row outside the tile arrays,
      // and every comparison with what it reads is false); those are still compared, they are just not "seen".
      for (const p of b.probes.slice(0, 4)) expect(b.sim.contactConfidence(0, p), `oracle sees probe ${p}`).toBeGreaterThan(0);
      expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events));
      expect(contactDigest(a.sim)).toBe(contactDigest(b.sim));
      expect(a.sim.hash()).toBe(b.sim.hash());
    });
  }
});
