// GH-3294: where a unit that APPEARS in play stands. `Sim.freeSpotNear` with a come-out heading (`out`), and its first
// caller, the camp line. Worlds and expected points are LITERALS; overlap is measured by the test's own arithmetic in
// floating point, never by the sim's. Headings: 0 is east, 0x4000 south (screen y grows downward), 0x8000 west, 0xc000 north.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { MissionRuntime, type MissionJson } from './mission';
import { Sim, type UnitTypeJson } from './sim';
import { AIR_LANDING } from './tuning';

const SENSORS = { optics: 1, sight_tiles: 2, signature: 1 };
const HULL = { hp: 400, armor: { front: 10, side: 10, rear: 10 } };
const EAST = 0;
const SOUTH = 0x4000;
const WEST = 0x8000;
const NORTH = 0xc000;
const body = (id: string, role: string, halfLen: number, halfWid: number, centre = 0): UnitTypeJson => ({
  id, role, hull: HULL, sensors: SENSORS,
  mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: halfLen, half_width_tiles: halfWid, ...(centre === 0 ? {} : { centre_along_tiles: centre }) } },
});
const SQUAD = body('em_squad', 'infantry', 0.45, 0.45);
/** A gun tank's body: 2 x 1.1 tiles, its middle 0.22 behind the unit's centre. */
const TANK = body('em_tank', 'mbt', 1.0, 0.55, -0.22);
const JEEP = body('em_jeep', 'recon', 0.8, 0.4);
const TYPES = [SQUAD, TANK, JEEP];
const SHAPE: Record<string, readonly [number, number, number]> = { em_squad: [0.45, 0.45, 0], em_tank: [1.0, 0.55, -0.22], em_jeep: [0.8, 0.4, 0] };
const P = (x: number, y: number): [number, number] => [fx.from(x), fx.from(y)];

/** Gap between two bodies in tiles, below 0 inside each other: closest points of two segments, by brute force. */
function gap(sim: Sim, a: number, b: number): number {
  const seg = (id: number): { x: number; y: number; r: number }[] => {
    const [len, wid, centre] = SHAPE[sim.unitTypes[sim.state.typeIdx[id]].id];
    const f = (sim.state.facing[id] / 65536) * 2 * Math.PI;
    const pts = [];
    for (let k = -40; k <= 40; k++) {
      const s = centre + (k / 40) * (len - wid);
      pts.push({ x: sim.state.posX[id] / 65536 + Math.cos(f) * s, y: sim.state.posY[id] / 65536 + Math.sin(f) * s, r: wid });
    }
    return pts;
  };
  let best = Infinity;
  for (const p of seg(a)) for (const q of seg(b)) best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y) - p.r - q.r);
  return best;
}
/** Pairs of `ids` more than 0.01 tile inside each other. */
function pairs(sim: Sim, ids: readonly number[]): number {
  let n = 0;
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) if (gap(sim, ids[i], ids[j]) < -0.01) n++;
  return n;
}

describe('freeSpotNear with a come-out heading (GH-3294)', () => {
  const world = (): { sim: Sim; squad: number; tank: number } => {
    const sim = new Sim({ seed: 5, width: 32, height: 32, capacity: 64 });
    return { sim, squad: sim.addUnitType(SQUAD), tank: sim.addUnitType(TANK) };
  };

  // A squad on the request itself; the next needs 0.9. Ring 1 (0.5) is all inside but its corners are 0.71: inside too.
  // Ring 2 (1.0): its first point is the one the heading looks at.
  it.each([[EAST, 11.5, 10.5], [SOUTH, 10.5, 11.5], [WEST, 9.5, 10.5], [NORTH, 10.5, 9.5], [0x2000, 11.5, 11.5]] as const)(
    'heading %i: the first spot is the ring point it looks at', (out, x, y) => {
      const { sim, squad } = world();
      sim.spawn(squad, 0, ...P(10.5, 10.5), EAST);
      expect(sim.freeSpotNear(...P(10.5, 10.5), squad, 0, 6, 0, undefined, out)).toEqual(P(x, y));
    }
  );

  it('the ring fans out to both sides of the heading, right hand first', () => {
    const { sim, squad } = world();
    const got: number[][] = [];
    sim.spawn(squad, 0, ...P(10.5, 10.5), EAST);
    for (let k = 0; k < 4; k++) {
      const [x, y] = sim.freeSpotNear(...P(10.5, 10.5), squad, 0, 6, 0, undefined, EAST);
      sim.spawn(squad, 0, x, y, EAST);
      got.push([x / 65536, y / 65536]);
    }
    // Ahead, its right (south) corner, its left (north) corner, then behind the first man on the right.
    expect(got).toEqual([[11.5, 10.5], [11.5, 11.5], [11.5, 9.5], [10.5, 11.5]]);
  });

  it('nobody is put on a wall, nor on the line between a wall and open ground', () => {
    const { sim, squad } = world();
    for (let y = 0; y < 32; y++) sim.setBlocked(11, y, true); // a wall one tile east of the request
    sim.spawn(squad, 0, ...P(10.5, 10.5), EAST);
    const [x] = sim.freeSpotNear(...P(10.5, 10.5), squad, 0, 6, 0, undefined, EAST);
    expect(x).toBeLessThanOrEqual(fx.from(10.5)); // 11.0 is the line between the open tile 10 and the wall
    // A squad west of a wall that starts at column 10: x = 10.0 lies on the line, in the wall's own tile by its number.
    const b = world();
    for (let y = 0; y < 32; y++) b.sim.setBlocked(9, y, true);
    b.sim.spawn(b.squad, 0, ...P(10.5, 10.5), EAST);
    const [bx] = b.sim.freeSpotNear(...P(10.5, 10.5), b.squad, 0, 6, 0, undefined, WEST);
    expect(bx).toBeGreaterThanOrEqual(fx.from(10.5)); // 10.0 is tile 10 by its number, and half in the wall
  });

  it('nobody is put down on a wheeled barrier, though a man on foot can cross one', () => {
    const { sim, squad } = world();
    const berm = sim.addStructureType({ id: 'berm', hp_per_tile: 50, rubble_cover: 1, per_tile: true, low_profile: true, standing_cover: 2, barrier: { blocks: 'wheeled' } });
    for (const y of [9, 10, 11]) sim.addStructure(berm, [y * 32 + 11]);
    sim.spawn(squad, 0, ...P(10.5, 10.5), EAST);
    const [x, y] = sim.freeSpotNear(...P(10.5, 10.5), squad, 0, 6, 0, undefined, EAST);
    expect(sim.blocked[10 * 32 + 11]).toBe(0); // open to him
    expect([x / 65536, y / 65536]).toEqual([10.5, 11.5]); // not 11.5, 10.5: his right hand, clear of the berm
  });

  it('in a set-up nobody is put over his side\'s line, nor on it', () => {
    const { sim, squad } = world();
    // Side 0 owns columns 0 to 9, side 1 the rest. A squad stands at 9.5; the next comes out towards the line at x = 10.
    sim.beginSetup({ untilTick: 100, region: Int8Array.from({ length: 32 * 32 }, (_, t) => (t % 32 < 10 ? 0 : 1)) });
    sim.spawn(squad, 0, ...P(9.5, 10.5), EAST);
    expect(sim.freeSpotNear(...P(9.5, 10.5), squad, 0, 6, 0, undefined, EAST)).toEqual(P(9.5, 11.5));
    // The twin, for side 1: columns 0 to 9 are the other side's, and x = 10 is the line again, a tile of his own by its number.
    const b = world();
    b.sim.beginSetup({ untilTick: 100, region: Int8Array.from({ length: 32 * 32 }, (_, t) => (t % 32 < 10 ? 0 : 1)) });
    b.sim.spawn(b.squad, 1, ...P(10.5, 10.5), EAST);
    b.sim.spawn(b.squad, 1, ...P(10.5, 9.5), EAST);
    b.sim.spawn(b.squad, 1, ...P(11, 11.5), EAST);
    expect(b.sim.freeSpotNear(...P(10.5, 10.5), b.squad, 1, 6, 0, undefined, WEST)[0]).toBeGreaterThan(fx.from(10));
  });

  /** Tiles walked from (gx, gy) to every tile, 8 ways, no corner cutting, by the test's own flood over the whole map. */
  function walk(sim: Sim, starts: readonly (readonly [number, number])[]): Map<number, number> {
    const d = new Map<number, number>(starts.map(([x, y]) => [y * 32 + x, 0]));
    const open = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < 32 && y < 32 && sim.blocked[y * 32 + x] === 0;
    for (const t of d.keys()) { // a Map visits what is added while it is walked
      const [x, y] = [t % 32, Math.floor(t / 32)];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        if (!open(x + dx, y + dy) || !open(x + dx, y) || !open(x, y + dy) || d.has((y + dy) * 32 + x + dx)) continue;
        d.set((y + dy) * 32 + x + dx, (d.get(t) ?? 0) + 1);
      }
    }
    return d;
  }

  it('a short wall with a way round it is still a wall: the place just behind it is not taken', () => {
    const { sim, squad } = world();
    for (let y = 9; y <= 11; y++) sim.setBlocked(11, y, true); // three tiles; the walk to (12, 10) round either end is 4 or more
    for (const [x, y] of [[10.5, 10.5], [10.5, 9.5], [10.5, 11.5], [9.5, 10.5], [9.5, 9.5], [9.5, 11.5], [10.5, 8.5], [10.5, 12.5]]) sim.spawn(squad, 0, ...P(x, y), EAST);
    const [x, y] = sim.freeSpotNear(...P(10.5, 10.5), squad, 0, 6, 0, undefined, EAST);
    const steps = walk(sim, [[10, 10]]).get((y >> 16) * 32 + (x >> 16)) ?? 99;
    expect(steps).toBeLessThanOrEqual(Math.max(Math.abs((x >> 16) - 10), Math.abs((y >> 16) - 10)) + 1);
  });

  it('asked for a place on ground the unit cannot stand on, it gives that place back', () => {
    const { sim, squad } = world();
    sim.setBlocked(10, 10, true);
    expect(sim.freeSpotNear(...P(10.5, 10.5), squad, 0, 6, 0, undefined, EAST)).toEqual(P(10.5, 10.5));
  });

  it('with no room in reach the requested point comes back', () => {
    const { sim, squad } = world();
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (x !== 10 || y !== 10) sim.setBlocked(x, y, true);
    sim.spawn(squad, 0, ...P(10.5, 10.5), EAST);
    expect(sim.freeSpotNear(...P(10.5, 10.5), squad, 0, 6, 0, undefined, EAST)).toEqual(P(10.5, 10.5));
  });

  // The two camps of a versus map. 60 random crowded worlds with walls, each beside its half-turn twin: every body in the
  // twin stands at 32 - x, 32 - y with the SAME facing, as two camps build. 12 bodies are then placed one after another.
  it('a world and its half-turn twin give half-turn twins, body for body', () => {
    let seed = 41;
    const rnd = (n: number): number => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (let n = 0; n < 60; n++) {
      const a = world();
      const b = world();
      for (let k = 0; k < 90; k++) {
        const x = rnd(32);
        const y = rnd(32);
        if (Math.abs(x - 11.5) < 1 && Math.abs(y - 11.5) < 1) continue;
        a.sim.setBlocked(x, y, true);
        b.sim.setBlocked(31 - x, 31 - y, true);
      }
      const out = rnd(8) * 0x2000 + rnd(0x1fff) - 0xfff;
      const at = 12 + rnd(2) / 2; // 12.0 is on the line between two tiles, where a carrier built at a camp may stand
      const from = at === 12 ? [[11, 11], [12, 11], [11, 12], [12, 12]] as const : [[12, 12]] as const;
      const steps = walk(a.sim, from);
      for (let k = 0; k < 12; k++) {
        const t = rnd(2) === 0 ? 'squad' : 'tank';
        const pa = a.sim.freeSpotNear(...P(at, at), a[t], 0, 6, 0, undefined, out & 0xffff);
        const pb = b.sim.freeSpotNear(...P(32 - at, 32 - at), b[t], 1, 6, 0, undefined, (out + 0x8000) & 0xffff);
        expect(pb, `world ${n} body ${k}`).toEqual([fx.from(32) - pa[0], fx.from(32) - pa[1]]);
        // Every tile he touches is a walk of at most one tile more than the straight way: nobody goes through a wall.
        for (const x of new Set([pa[0] >> 16, (pa[0] - 1) >> 16])) for (const y of new Set([pa[1] >> 16, (pa[1] - 1) >> 16])) {
          const away = (v: number): number => Math.min(...from.map((q) => Math.abs(q[0] - v)));
          expect(steps.get(y * 32 + x) ?? 99, `world ${n} body ${k}`).toBeLessThanOrEqual(Math.max(away(x), away(y)) + 1);
        }
        a.sim.spawn(a[t], 0, ...pa, EAST);
        b.sim.spawn(b[t], 1, ...pb, EAST);
      }
    }
  });
});

describe('a camp line sets its units down side by side (GH-3294)', () => {
  function camp(boulders: readonly (readonly [number, number])[] = [], withCamp = true): { sim: Sim; rt: MissionRuntime; step: (n: number) => void; first: number } {
    const sim = new Sim({ seed: 11, width: 40, height: 24, capacity: 64 });
    const ids = new Map(TYPES.map((t) => [t.id, sim.addUnitType(t)]));
    sim.addStructureType({ id: 'camp', name: 'Camp', hp_per_tile: 300, garrison_slots: 3, rubble_cover: 2, produces_for: 0 });
    for (const [x, y] of boulders) sim.setBoulder(x, y, true);
    const mission: MissionJson = {
      id: 'em_camp', map: { file: 'none', player_start: [30, 18] }, ledger: { requires: [], produces: [] },
      objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      starting_force: [{ unit: 'em_squad', count: 1, at: [35, 3] }],
      structures: withCamp ? [{ type: 'camp', at: [18, 10], size: [2, 2] }] : [],
    };
    const rt = new MissionRuntime(sim, mission, {
      typeIdOf: (u) => ids.get(u) ?? -1, markers: {}, zones: {},
      economy: { logisticsStart: [9000, 0], logisticsRatePerMin: [0, 0] },
      unitInfo: () => ({ logistics: 100, buildTimeS: 1, population: 1 }),
    });
    rt.start();
    return { sim, rt, first: sim.entityCount, step: (n) => { for (let i = 0; i < n; i++) rt.step(sim.tick()); } };
  }
  const TEN = ['em_tank', 'em_squad', 'em_squad', 'em_jeep', 'em_tank', 'em_squad', 'em_jeep', 'em_squad', 'em_tank', 'em_squad'];
  function build(w: ReturnType<typeof camp>, units: readonly string[]): number[] {
    for (const u of units) {
      expect(w.rt.requestBuild(u, 0)).toBe(true);
      w.step(25);
    }
    return units.map((_, k) => w.first + k);
  }

  it('ten mixed builds with no rally point rest with no two inside each other, the first on the exit', () => {
    const w = camp();
    const ids = build(w, TEN);
    w.step(100);
    expect(w.sim.entityCount).toBe(w.first + 10);
    expect(pairs(w.sim, ids)).toBe(0);
    expect([w.sim.state.posX[ids[0]], w.sim.state.posY[ids[0]]]).toEqual(w.sim.structureExit(0));
    for (const id of ids) {
      expect(w.sim.state.moving[id]).toBe(0);
      expect(w.sim.blocked[(w.sim.state.posY[id] >> 16) * 40 + (w.sim.state.posX[id] >> 16)]).toBe(0);
      expect(Math.hypot(w.sim.state.posX[id] / 65536 - 17.5, w.sim.state.posY[id] / 65536 - 9.5)).toBeLessThan(6);
    }
  });

  it('a line with no camp does the same round player_start', () => {
    const w = camp([], false);
    expect(pairs(w.sim, build(w, TEN))).toBe(0);
  });

  it('an exit shut in by boulders: the hull is put on ground it can drive away from, not in the nearest pocket', () => {
    // The exit is (17, 9). Boulders on it and on all round it but (16, 9), itself walled in: a pocket of one tile.
    const boulders: [number, number][] = [];
    for (let y = 7; y < 12; y++) for (let x = 14; x < 19; x++) if (!(x === 16 && y === 9) && !(x >= 18 && y >= 10)) boulders.push([x, y]);
    const w = camp(boulders);
    const [id] = build(w, ['em_jeep']);
    const t = [w.sim.state.posX[id] >> 16, w.sim.state.posY[id] >> 16];
    expect(t).not.toEqual([16, 9]);
    expect(w.sim.blockedVehicle[t[1] * 40 + t[0]]).toBe(0);
  });

  it('a hull never lands on ground its type cannot cross, and a squad may stand there', () => {
    const boulders: [number, number][] = [];
    for (let y = 7; y < 13; y++) for (let x = 13; x < 18; x++) if ((x + y) % 2 === 0) boulders.push([x, y]); // (17, 9), the exit, is one
    const w = camp(boulders);
    const ids = build(w, TEN);
    expect(pairs(w.sim, ids)).toBe(0);
    let onBoulder = 0;
    TEN.forEach((u, k) => {
      const t = (w.sim.state.posY[ids[k]] >> 16) * 40 + (w.sim.state.posX[ids[k]] >> 16);
      if (u !== 'em_squad') expect(w.sim.blockedVehicle[t], u).toBe(0);
      else if (w.sim.blockedVehicle[t] !== 0) onBoulder++;
    });
    expect(onBoulder).toBeGreaterThan(0);
  });
});

// GH-3295: the same rule where a unit LEAVES something.
describe('out of a carrier or a building, side by side (GH-3295)', () => {
  const CARRIER: UnitTypeJson = { ...body('em_carrier', 'apc', 1.22, 0.69), hull: { ...HULL, transport_slots: 5 } };
  const MEDIC: UnitTypeJson = { ...body('em_medic', 'infantry', 0.45, 0.45), hull: { ...HULL, transport_slots: 1 } };
  SHAPE.em_carrier = [1.22, 0.69, 0];
  const GUEST: UnitTypeJson = { ...body('em_guest', 'infantry', 0.45, 0.45), abilities: ['garrison'] };
  SHAPE.em_guest = [0.45, 0.45, 0];
  const make = (humanHeld: readonly [boolean, boolean] = [true, false]): { sim: Sim; squad: number; carrier: number } => {
    const sim = new Sim({ seed: 9, width: 40, height: 40, capacity: 64, humanHeld });
    return { sim, squad: sim.addUnitType(SQUAD), carrier: sim.addUnitType(CARRIER) };
  };
  const where = (sim: Sim, id: number): [number, number] => [sim.state.posX[id] / 65536, sim.state.posY[id] / 65536];
  function loaded(w: ReturnType<typeof make>, x: number, y: number, facing: number, n = 5): { car: number; men: number[] } {
    const car = w.sim.spawn(w.carrier, 0, ...P(x, y), facing);
    const men = Array.from({ length: n }, () => w.sim.spawn(w.squad, 0, ...P(x, y), facing));
    for (const m of men) expect(w.sim.embarkAtSpawn(car, m)).toBe(true);
    return { car, men };
  }

  it.each([['east', EAST, -1, 0], ['south', SOUTH, 0, -1], ['west', WEST, 1, 0], ['north', NORTH, 0, 1]] as const)(
    'a full carrier facing %s: five squads out in one tick, none inside another or the hull, the first behind its ramp', (_n, facing, bx, by) => {
      const w = make();
      const { car, men } = loaded(w, 20.5, 20.5, facing);
      w.sim.queueCommand({ kind: 'unload', ids: [car] });
      w.sim.tick();
      expect(pairs(w.sim, [car, ...men])).toBe(0);
      const [x, y] = where(w.sim, men[0]);
      expect((x - 20.5) * bx + (y - 20.5) * by).toBeGreaterThanOrEqual(1); // at least a tile to the rear
      for (const m of men) expect(Math.hypot(where(w.sim, m)[0] - 20.5, where(w.sim, m)[1] - 20.5)).toBeLessThan(4);
      for (let t = 0; t < 40; t++) w.sim.tick();
      expect(pairs(w.sim, [car, ...men])).toBe(0);
    }
  );

  it('two full carriers nose to tail unload together: ten squads, none inside another', () => {
    const w = make();
    const a = loaded(w, 20.5, 20.5, EAST);
    const b = loaded(w, 23.5, 20.5, EAST);
    w.sim.queueCommand({ kind: 'unload', ids: [a.car, b.car] });
    w.sim.tick();
    expect(pairs(w.sim, [a.car, b.car, ...a.men, ...b.men])).toBe(0);
  });

  it('against a wall nobody comes out through it: every squad is on the hull\'s own side', () => {
    const w = make();
    for (let y = 0; y < 40; y++) w.sim.setBlocked(19, y, true); // a wall right behind the ramp
    const { car, men } = loaded(w, 21.5, 20.5, EAST);
    w.sim.queueCommand({ kind: 'unload', ids: [car] });
    w.sim.tick();
    for (const m of men) expect(where(w.sim, m)[0]).toBeGreaterThan(20);
    expect(pairs(w.sim, [car, ...men])).toBe(0);
  });

  it('a short wall behind the ramp and a crowd all round: nobody is put behind the wall, though there is room there', () => {
    const w = make();
    for (let y = 18; y <= 22; y++) w.sim.setBlocked(18, y, true);
    const { car, men } = loaded(w, 20.5, 20.5, EAST);
    for (let k = 0; k < 3; k++) for (const y of [17.5, 18.5, 22.5, 23.5]) w.sim.spawn(w.squad, 0, ...P(19.5 + k, y), EAST);
    w.sim.queueCommand({ kind: 'unload', ids: [car] });
    w.sim.tick();
    for (const m of men) {
      const [x, y] = where(w.sim, m);
      expect(x < 18 && y >= 18 && y < 23, `${x},${y}`).toBe(false);
    }
  });

  it('a carrier that is destroyed sets its riders down side by side round the wreck', () => {
    const w = make();
    const { car, men } = loaded(w, 20.5, 20.5, EAST);
    w.sim.debugKill(car);
    w.sim.tick();
    for (const m of men) expect(w.sim.state.alive[m]).toBe(1);
    expect(pairs(w.sim, [car, ...men])).toBe(0);
  });

  it('with no clear spot in reach a rider is put where he always was, half a tile from the hull\'s centre', () => {
    const w = make();
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) if (x < 20 || x > 21 || y !== 20) w.sim.setBlocked(x, y, true);
    const { car, men } = loaded(w, 20.5, 20.2, EAST, 2);
    w.sim.queueCommand({ kind: 'unload', ids: [car] });
    w.sim.tick();
    expect(men.map((m) => where(w.sim, m).map((v) => Math.round(v * 100) / 100))).toEqual([[21, 20.7], [21, 20.7]]);
  });

  it('a medic puts his casualty down at his feet, not a pace away', () => {
    const w = make();
    const medic = w.sim.spawn(w.sim.addUnitType(MEDIC), 0, ...P(20.5, 20.5), EAST);
    const man = w.sim.spawn(w.squad, 0, ...P(20.5, 20.5), EAST);
    expect(w.sim.embarkAtSpawn(medic, man)).toBe(true);
    w.sim.queueCommand({ kind: 'unload', ids: [medic] });
    w.sim.tick();
    expect(where(w.sim, man)).toEqual([21, 21]);
  });

  /** Four squads flown to (20.5, 20.5) with a squad already standing there; `done` once it is down and they are still aboard. */
  function landed(w: ReturnType<typeof make>, there0 = P(20.5, 20.5)): { car: number; men: number[]; there: number } {
    const helo = w.sim.addUnitType({ id: 'em_helo', role: 'transport', hull: { ...HULL, transport_slots: 6 }, mobility: { speed_tiles_s: 4, domain: 'air' }, sensors: SENSORS });
    const there = w.sim.spawn(w.squad, 0, ...there0, EAST);
    const car = w.sim.spawn(helo, 0, ...P(12.5, 20.5), EAST);
    const men = Array.from({ length: 4 }, () => w.sim.spawn(w.squad, 0, ...P(12.5, 20.5), EAST));
    for (const m of men) expect(w.sim.embarkAtSpawn(car, m)).toBe(true);
    w.sim.queueCommand({ kind: 'unload', ids: [car], x: fx.from(20.5), y: fx.from(20.5) });
    return { car, men, there };
  }
  it('out of an aircraft: none inside another, nor inside the squad that stood on the landing zone', () => {
    const w = make();
    const { men, there } = landed(w);
    for (let t = 0; t < 400 && w.sim.state.carriedBy[men[0]] >= 0; t++) w.sim.tick();
    for (const m of men) expect(w.sim.state.carriedBy[m]).toBe(-1);
    expect(pairs(w.sim, [there, ...men])).toBe(0);
  });
  it('out of an aircraft on an empty landing zone: the middles of its tiles, as before, and no two together', () => {
    const w = make();
    const { men } = landed(w, P(30.5, 30.5));
    for (let t = 0; t < 400 && w.sim.state.carriedBy[men[0]] >= 0; t++) w.sim.tick();
    expect(men.map((m) => where(w.sim, m))).toEqual([[20.5, 20.5], [20.5, 19.5], [19.5, 20.5], [21.5, 20.5]]);
  });
  it('an aircraft destroyed as it lands: those who get out are side by side', () => {
    const w = make();
    const { car, men, there } = landed(w);
    for (let t = 0; t < 400 && w.sim.state.airState[car] !== AIR_LANDING; t++) w.sim.tick();
    expect(w.sim.state.carriedBy[men[0]]).toBe(car);
    w.sim.debugKill(car);
    for (const m of men) expect([w.sim.state.alive[m], w.sim.state.carriedBy[m]]).toEqual([1, -1]);
    expect(pairs(w.sim, [there, ...men])).toBe(0);
  });

  function house(w: ReturnType<typeof make>): { s: number; men: number[] } {
    const type = w.sim.addStructureType({ id: 'house', hp_per_tile: 300, garrison_slots: 5, rubble_cover: 2 });
    const s = w.sim.addStructure(type, [0, 1].flatMap((dy) => [0, 1].map((dx) => (20 + dy) * 40 + 20 + dx)));
    w.sim.setStructureExit(s, 22, 22); // where a camp's BUILDS come out: a man inside leaves by `exitTile` all the same, heading out of that
    const guest = w.sim.addUnitType(GUEST);
    const men = Array.from({ length: 5 }, (_, k) => w.sim.spawn(guest, 0, ...P(18.5, 17.5 + k), EAST));
    w.sim.queueCommand({ kind: 'garrison', ids: men, structure: s });
    for (let t = 0; t < 400; t++) w.sim.tick();
    for (const m of men) expect(w.sim.state.garrisonedIn[m]).toBe(s);
    return { s, men };
  }
  it('five squads leaving a house: none inside another, the first on its door, none in a wall', () => {
    const w = make();
    const { men } = house(w);
    w.sim.queueCommand({ kind: 'halt', ids: men });
    w.sim.tick();
    for (const m of men) expect(w.sim.state.garrisonedIn[m]).toBe(-1);
    expect(where(w.sim, men[0])).toEqual([19.5, 19.5]); // `exitTile`: the first open tile of the ring, from the north-west
    expect(where(w.sim, men[1])).toEqual([18.5, 18.5]); // straight on, away from the house's middle at (21, 21)
    expect(pairs(w.sim, men)).toBe(0);
    for (const m of men) expect(w.sim.blocked[(w.sim.state.posY[m] >> 16) * 40 + (w.sim.state.posX[m] >> 16)]).toBe(0);
  });

  it('a building shut in all round: he stays where he was, at its middle, as before', () => {
    const w = make();
    const { men } = house(w);
    for (let y = 19; y < 23; y++) for (let x = 19; x < 23; x++) w.sim.setBlocked(x, y, true);
    w.sim.queueCommand({ kind: 'halt', ids: [men[0]] });
    w.sim.tick();
    expect(where(w.sim, men[0])).toEqual([21, 21]);
  });
});
