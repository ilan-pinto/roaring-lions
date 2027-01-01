import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import type { StructureTypeJson } from './structures';
import { encodeSim, internals, restoreSim, SnapshotRefused } from './snapshot';
import { BREACH_WORLD_ORDER_TICK, BREACH_WORLD_TICKS, breachWorld, runBreachWorld } from './breach-world.test-helper';

// GH-3031 S1: the player's breach, the `breach` mode of `demolish` (the player-breach design, sections 2 to 6 and 8; the lead's
// ruling of 22 Dec 2026: 5 seconds). `breach.test.ts` beside this file is another rule: an attacker cutting a wall in its way.
// Every expected number below is a literal: a tick read off the world as described beside it, or a count the rule gives. Each
// test names the one-line mutation that turns it red.

const W = 24;
const H = 16;

const HOUSE: StructureTypeJson = { id: 't_house', hp_per_tile: 100, garrison_slots: 4, rubble_cover: 1, roe_penalty: 6 };
const HUT: StructureTypeJson = { id: 't_hut', hp_per_tile: 100, garrison_slots: 1 };
const SHED: StructureTypeJson = { id: 't_shed', hp_per_tile: 100 };
const WALL: StructureTypeJson = { id: 't_wall', hp_per_tile: 100, per_tile: true };
/** A gate with a seat, so that only the gate rule refuses it. */
const GATE: StructureTypeJson = { id: 't_gate', hp_per_tile: 100, garrison_slots: 1, gate: { open_radius_tiles: 2 } };
/** Side 0's own camp: it has seats, and it is not a thing the side breaches. */
const CAMP: StructureTypeJson = { id: 't_camp', hp_per_tile: 100, garrison_slots: 2, produces_for: 0 };

const BODY = {
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
} as const;
/** The men inside: unarmed, so nothing here is decided by a fight. */
const CELL: UnitTypeJson = { ...BODY, id: 't_cell', abilities: ['garrison'], weapons: [] };
/** Men who see nothing past half a tile: they never have a contact on the team. */
const BLIND_CELL: UnitTypeJson = { ...BODY, id: 't_blind_cell', sensors: { optics: 1, sight_tiles: 0.5, signature: 0.6 }, abilities: ['garrison'], weapons: [] };
/** A breach team with a 2 s clock (40 ticks). It carries no `demolish`. */
const TEAM: UnitTypeJson = { ...BODY, id: 't_team', abilities: ['breach', 'garrison'], breach_time_s: 2, weapons: [] };
/** The same team with a smoke discharger. */
const SMOKE_TEAM: UnitTypeJson = { ...BODY, id: 't_smoke_team', abilities: ['breach', 'garrison', 'smoke'], breach_time_s: 2, weapons: [] };
/** A breach team on the default clock. */
const TEAM_DEFAULT: UnitTypeJson = { ...BODY, id: 't_team_default', abilities: ['breach', 'garrison'], weapons: [] };
/** A demolisher that also breaches: a 1 s demolition, a 2 s breach, and no `garrison`, so it never walks in. */
const SAPPERS: UnitTypeJson = { ...BODY, id: 't_sappers', role: 'engineer', abilities: ['demolish', 'breach'], demolition_time_s: 1, breach_time_s: 2, weapons: [] };
/** A breach team that cannot take a step: it stays exactly where it is put. */
const FIXED_TEAM: UnitTypeJson = { ...BODY, id: 't_fixed_team', mobility: { speed_tiles_s: 0 }, abilities: ['breach'], breach_time_s: 2, weapons: [] };
/** A dozer that also breaches: its blade must take no bite on a breach's clock. Not a shipped combination. */
const BLADE: UnitTypeJson = { ...BODY, id: 't_blade', role: 'engineer', abilities: ['demolish', 'breach'], demolition_method: 'blade', demolition_time_s: 1, breach_time_s: 2, weapons: [] };
/** An engineer officer: work within 4 tiles of her takes 7/10 of its ticks (the officer-aura spec's own numbers). */
const DALIA: UnitTypeJson = { ...BODY, id: 't_dalia', role: 'engineer', officer: { branch: 'engineer' }, aura: { area: [{ radius: 4, affects: 'foot', work_rate_mult: [10, 7] }] }, weapons: [] };
/** A plain rifle squad: neither ability. */
const SQUAD: UnitTypeJson = { ...BODY, id: 't_squad', abilities: ['garrison'], weapons: [] };
const CARRIER: UnitTypeJson = {
  id: 't_carrier',
  role: 'apc',
  hull: { hp: 900, armor: { front: 40, side: 30, rear: 20 }, transport_slots: 4 },
  mobility: { speed_tiles_s: 1.5 },
  sensors: { optics: 1, sight_tiles: 8, signature: 1 },
  weapons: [],
};

/** The house every test breaches: tiles (10..11, 6..7), centroid (11, 7). The ring of tiles touching it is x 9..12, y 5..8. */
const HX = 10;
const HY = 6;
const rect = (sim: Sim, type: number, x: number, y: number, w = 2, h = 2): number => {
  const tiles: number[] = [];
  for (let ty = y; ty < y + h; ty++) for (let tx = x; tx < x + w; tx++) tiles.push(ty * W + tx);
  return sim.addStructure(type, tiles);
};

interface Field {
  sim: Sim;
  house: number;
  /** The men inside, in spawn order. */
  cells: number[];
  team: number;
  types: Record<string, number>;
  events: SimEvent[];
  /** Run to tick `until` (exclusive), collecting events. */
  run: (until: number) => void;
  breach: (ids?: number[], structure?: number) => void;
  priv: {
    demoMode: Uint8Array; demolishOrder: Int32Array; demoTicks: Int32Array; suppression: Int32Array; pinned: Uint8Array; hp: Int32Array;
    routed: Uint8Array; moving: Uint8Array; goalX: Int32Array; goalY: Int32Array; smokeCooldown: Int32Array;
  };
}

interface FieldOpts {
  breach?: boolean;
  houseType?: StructureTypeJson;
  cells?: number;
  team?: UnitTypeJson;
  teamAt?: readonly [number, number];
  seed?: number;
}

/** A 24 x 16 field: the house with `cells` unarmed men of side 1 inside it from tick 0, and one team of side 0. */
function field(o: FieldOpts = {}): Field {
  const sim = new Sim({ seed: o.seed ?? 7, width: W, height: H, capacity: 16, ...(o.breach === false ? {} : { breach: true }) });
  const types: Record<string, number> = {};
  for (const t of [CELL, BLIND_CELL, TEAM, SMOKE_TEAM, TEAM_DEFAULT, FIXED_TEAM, SAPPERS, BLADE, SQUAD, CARRIER]) types[t.id] = sim.addUnitType(t);
  const st: Record<string, number> = {};
  for (const t of [HOUSE, HUT, SHED, WALL, GATE, CAMP]) st[t.id] = sim.addStructureType(t);
  const house = rect(sim, st[(o.houseType ?? HOUSE).id], HX, HY);
  const cells: number[] = [];
  for (let k = 0; k < (o.cells ?? 1); k++) cells.push(sim.spawn(types.t_cell, 1, fx.from(12.5), fx.from(6.5 + 0.25 * k)));
  if (cells.length > 0) sim.queueCommand({ kind: 'garrison', ids: cells, structure: house });
  const [tx, ty] = o.teamAt ?? TEAM_AT;
  const team = sim.spawn(types[(o.team ?? TEAM).id], 0, fx.from(tx), fx.from(ty));
  const events: SimEvent[] = [];
  const f: Field = {
    sim,
    house,
    cells,
    team,
    types: { ...types, ...st },
    events,
    run: (until) => {
      while (sim.tickCount < until) events.push(...sim.tick());
    },
    breach: (ids, structure) => sim.queueCommand({ kind: 'demolish', ids: ids ?? [team], structure: structure ?? house, mode: 'breach' }),
    priv: internals(sim) as unknown as Field['priv'],
  };
  return f;
}

const breached = (f: Field): [number, number, number][] =>
  f.events.flatMap((e) => (e.kind === 'structureBreached' ? [[e.tick, e.structure, e.by] as [number, number, number]] : []));
const tileOf = (f: Field, id: number): [number, number] => [f.sim.state.posX[id] >> 16, f.sim.state.posY[id] >> 16];

/** Where the team stands unless a test says otherwise: 1.4 tiles west of the house's wall, inside the reach. Reach is 2 tiles
 *  to the centre of the footprint's nearest tile (DEMO_RANGE_SQ, 4 tile²): from here (10.5, 6.5) is 1.96 tiles off; from 8.5 it
 *  is 2.06, and a team there takes two steps first. */
const TEAM_AT: readonly [number, number] = [8.6, 7];
/** The order tick of every test that gives one order: the men are inside by then (they enter on tick 0). */
const ORDER = 5;
/** A team in reach when ordered takes one step on the order's tick and is stopped by it; its clock counts the 40 ticks 6..45. */
const FIRES = 45;

describe('a breach: the building stands, the men inside are put out and routed, and the team walks in (design 2.1, 3, 4)', () => {
  // Mutations: the charge calling `destroyStructure`; `startRout` skipped; the walk-in skipped.
  it('fires once at the end of the clock; the house stands, the man is outside, pinned and routed, unhurt, and the team goes in', () => {
    const f = field();
    f.run(ORDER);
    expect(f.sim.state.garrisonedIn[f.cells[0]]).toBe(f.house);
    f.breach();
    f.run(FIRES);
    expect(breached(f)).toEqual([]);
    f.run(FIRES + 1);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
    const man = f.cells[0];
    expect(f.sim.structures.alive[f.house]).toBe(1);
    expect(f.sim.structures.hp[f.house]).toBe(f.sim.structures.maxHp[f.house]);
    expect(f.sim.state.garrisonedIn[man]).toBe(-1);
    expect(f.sim.state.routed[man]).toBe(1);
    expect(f.priv.pinned[man]).toBe(1);
    expect(f.priv.hp[man]).toBe(fx.fromInt(400));
    const kinds = f.events.filter((e) => e.tick === FIRES && 'entity' in e && e.entity === man).map((e) => e.kind);
    expect(kinds).toEqual(['pinned', 'garrison', 'routed']);
    expect(f.events.some((e) => e.kind === 'structureDestroyed')).toBe(false);
    // The order is over the tick it fires, and the team is walking in under today's garrison order.
    expect(f.priv.demolishOrder[f.team]).toBe(-1);
    expect(f.priv.demoMode[f.team]).toBe(0);
    expect(f.sim.state.garrisonGoal[f.team]).toBe(f.house);
    f.run(FIRES + 60);
    expect(f.sim.state.garrisonedIn[f.team]).toBe(f.house);
    expect(f.sim.structures.alive[f.house]).toBe(1);
    // He runs: put out at (12.5, 5.5), 3 s later he is more than a tile further east, away from the team.
    expect(f.sim.state.posX[man]).toBeGreaterThan(fx.from(13.5));
  });

  // Mutation: BREACH_SECONDS 6; the type's `breach_time_s` ignored.
  it('the clock is the type\'s breach_time_s, and 5 s (100 ticks) when it authors none', () => {
    const f = field({ team: TEAM_DEFAULT });
    f.run(ORDER);
    f.breach();
    f.run(ORDER + 100);
    expect(breached(f)).toEqual([]);
    f.run(ORDER + 101);
    expect(breached(f)).toEqual([[ORDER + 100, f.house, f.team]]);
  });

  // Mutation: `demolitionProgress` dividing by the demolition time.
  it('the progress read reaches 1 on a breach\'s own clock', () => {
    const f = field({ team: SAPPERS });
    f.run(ORDER);
    f.breach();
    f.run(ORDER + 21);
    // 20 of the breach's 40 ticks; against the type's 1 s demolition (20 ticks) it would already read 1.
    expect(f.sim.demolitionProgress(f.team)).toBe(0.5);
  });

  // A routed man runs from the nearest enemy he knows of, and failing that from where the fire came from.
  // Mutation: the team not written as the source (a man who never saw it has nowhere to run from, and stands at the door).
  it('a man who never saw the team still runs from it: the charge is the source of his suppression', () => {
    const f = field({ cells: 0 });
    const man = f.sim.spawn(f.types.t_blind_cell, 1, fx.from(12.5), fx.from(6.5));
    f.sim.queueCommand({ kind: 'garrison', ids: [man], structure: f.house });
    f.run(ORDER);
    f.breach();
    f.run(FIRES + 1);
    expect(tileOf(f, man)).toEqual([12, 5]);
    expect(f.events.some((e) => e.kind === 'contact' && e.side === 1)).toBe(false);
    f.run(FIRES + 60);
    // East and north, straight away from the team at (8.6, 7).
    expect(f.sim.state.posX[man]).toBeGreaterThan(fx.from(13.5));
    expect(f.sim.state.posY[man]).toBeLessThan(fx.from(5.5));
  });

  // Mutation: the suppression written short of the cap (the man rallies early).
  it('the man put out rallies after 199 ticks, where he ran to, and never before', () => {
    const f = field();
    f.run(ORDER);
    f.breach();
    f.run(FIRES + 400);
    const man = f.cells[0];
    const rallied = f.events.filter((e) => e.kind === 'rallied' && e.entity === man).map((e) => e.tick);
    // 2.0 (the cap) decays by 0.99253 a tick, from the tick of the breach: under 0.45 on the 199th.
    expect(rallied).toEqual([FIRES + 198]);
  });
});

describe('men who were already broken or pinned when the charge fires (design section 4, step 2)', () => {
  // A man who broke inside earlier never left the house, and the flight he was given then was measured from the middle of
  // it: here it is written to point WEST, through the team. The state is set on the tick before the charge, as a rout by
  // fire from the east would leave it. Put out on the east side, he must be sent again, from where he now stands.
  // Mutation: `startRout` called only for a man not yet routed (he walks west past the house, into the team).
  it('a man already routed inside is sent running again from the exit, away from the team, with no second routed event', () => {
    const f = field();
    f.run(ORDER);
    f.breach();
    f.run(FIRES);
    const man = f.cells[0];
    f.priv.routed[man] = 1;
    f.priv.moving[man] = 1;
    f.priv.goalX[man] = fx.from(2.5);
    f.priv.goalY[man] = fx.from(7);
    f.run(FIRES + 1);
    expect(tileOf(f, man)).toEqual([12, 5]);
    const kinds = f.events.filter((e) => e.tick === FIRES && 'entity' in e && e.entity === man).map((e) => e.kind);
    expect(kinds).toEqual(['pinned', 'garrison']);
    expect(f.sim.state.routed[man]).toBe(1);
    f.run(FIRES + 60);
    expect(f.sim.state.posX[man]).toBeGreaterThan(fx.from(13.5));
  });

  // Mutation: the `pinned === 0` guard dropped (a second `pinned` event for a man who never stopped being pinned).
  it('a man already pinned gets no second pinned event', () => {
    const f = field();
    f.run(ORDER);
    f.breach();
    f.run(FIRES);
    const man = f.cells[0];
    f.priv.pinned[man] = 1;
    f.run(FIRES + 1);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
    const kinds = f.events.filter((e) => e.tick === FIRES && 'entity' in e && e.entity === man).map((e) => e.kind);
    expect(kinds).toEqual(['garrison', 'routed']);
  });
});

describe('where the men come out: the far side (design section 4)', () => {
  // The team stands 1.4 tiles off a face, a little off the centre line, so one corner of the ring is farthest.
  // Mutation: `exitTile` used instead (every direction then reads the north-west tile, [9, 5]).
  const cases: [string, readonly [number, number], [number, number]][] = [
    ['from the west, south of the centre line', [8.6, 7.4], [12, 5]],
    ['from the east, north of the centre line', [13.4, 6.6], [9, 8]],
    ['from the north, east of the centre line', [11.4, 4.6], [9, 8]],
    ['from the south, west of the centre line', [10.6, 9.4], [12, 5]],
  ];
  for (const [name, at, want] of cases) {
    it(name, () => {
      const f = field({ teamAt: at });
      f.run(ORDER);
      f.breach();
      f.run(FIRES + 1);
      expect(breached(f).length).toBe(1);
      expect(tileOf(f, f.cells[0])).toEqual(want);
    });
  }

  // Mutation: the scan taking `>=` (the higher index of two equal corners).
  it('a tie goes to the lower tile index', () => {
    // Dead on the centre line from the west, a team that cannot step off it: (12, 5) and (12, 8) are equally far. Row 5 has
    // the lower index.
    const f = field({ team: FIXED_TEAM });
    f.run(ORDER);
    f.breach();
    f.run(FIRES + 1);
    expect(f.sim.state.posY[f.team]).toBe(fx.fromInt(7));
    expect(breached(f).length).toBe(1);
    expect(tileOf(f, f.cells[0])).toEqual([12, 5]);
  });

  // Mutation: only the first man put out.
  it('every man inside comes out on that one tile, in id order', () => {
    const f = field({ cells: 3, teamAt: [8.6, 7.4] });
    f.run(ORDER);
    expect(f.sim.structures.occupants[f.house]).toBe(3);
    f.breach();
    f.run(FIRES + 1);
    const out = f.events.filter((e) => e.kind === 'garrison' && !e.entered).map((e) => (e.kind === 'garrison' ? e.entity : -1));
    expect(out).toEqual(f.cells);
    expect(f.sim.structures.occupants[f.house]).toBe(0);
    expect(f.events.filter((e) => e.kind === 'routed').length).toBe(3);
  });
});

describe('the exit tile touches the building itself (design section 4)', () => {
  // An L of nine tiles: the column x 14, y 9..13 and the row y 13, x 14..18. The team stands at its outer corner, (13.2, 13.8).
  // The tiles touching the L, by distance squared from the team to their centres: (19, 12) 6.3² + 1.3² = 41.38, (19, 14)
  // 40.18, (19, 13) 39.78, (15, 8) 33.38. The bounding box grown by one also holds (19, 8), at 67.78: five tiles from any
  // wall of the house.
  // Mutation: the footprint test dropped from the scan (the man comes out at (19, 8)).
  it('on an L-shaped house the man comes out beside a wall, not at the far corner of its bounding box', () => {
    const f = field({ cells: 0, teamAt: [13.2, 13.8] });
    const tiles: number[] = [];
    for (let y = 9; y <= 13; y++) tiles.push(y * W + 14);
    for (let x = 15; x <= 18; x++) tiles.push(13 * W + x);
    const ell = f.sim.addStructure(f.types.t_house, tiles);
    const man = f.sim.spawn(f.types.t_cell, 1, fx.from(15.5), fx.from(12.5));
    f.sim.queueCommand({ kind: 'garrison', ids: [man], structure: ell });
    f.run(ORDER);
    expect(f.sim.state.garrisonedIn[man]).toBe(ell);
    f.breach([f.team], ell);
    f.run(FIRES + 1);
    expect(breached(f)).toEqual([[FIRES, ell, f.team]]);
    expect(tileOf(f, man)).toEqual([19, 12]);
  });

  // A house in the map's west edge, tiles (0..1, 6..7), the team at (2.6, 7.4). Of the tiles touching it, (0, 5) is the
  // farthest: 2.1² + 1.9² = 8.02, against (0, 8) at 5.62. A scan that ran off the map would take "(-1, 5)", which is the
  // last tile of row 4 by index.
  // Mutation: the map-bounds test dropped from the scan.
  it('a house on the map edge puts its man out on the map', () => {
    const f = field({ cells: 0, teamAt: [2.6, 7.4] });
    const edge = rect(f.sim, f.types.t_house, 0, 6);
    const man = f.sim.spawn(f.types.t_cell, 1, fx.from(2.5), fx.from(6.5));
    f.sim.queueCommand({ kind: 'garrison', ids: [man], structure: edge });
    f.run(ORDER);
    expect(f.sim.state.garrisonedIn[man]).toBe(edge);
    f.breach([f.team], edge);
    f.run(FIRES + 1);
    expect(breached(f)).toEqual([[FIRES, edge, f.team]]);
    expect([f.sim.state.posX[man], f.sim.state.posY[man]]).toEqual([fx.from(0.5), fx.from(5.5)]);
  });
});

/** The house walled in: one 12-tile structure on the whole ring, raised after the men went in. */
function sealed(o: FieldOpts = {}): Field & { ring: number } {
  const f = field(o);
  f.run(2);
  const tiles: number[] = [];
  for (let y = HY - 1; y <= HY + 2; y++) for (let x = HX - 1; x <= HX + 2; x++) if (x < HX || x > HX + 1 || y < HY || y > HY + 1) tiles.push(y * W + x);
  const ring = f.sim.addStructure(f.types.t_shed, tiles);
  return Object.assign(f, { ring });
}

describe('with no open tile beside the building (design section 4)', () => {
  // The team stands outside the ring, 1.4 tiles from the house's own wall.
  // Mutations: the man placed outside anyway; the team sent in anyway.
  it('the man stays inside, pinned and not routed; the team does not walk in; the breach is still one event', () => {
    const f = sealed();
    f.run(ORDER);
    f.breach();
    f.run(FIRES + 1);
    const man = f.cells[0];
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
    expect(f.sim.state.garrisonedIn[man]).toBe(f.house);
    expect(f.priv.pinned[man]).toBe(1);
    expect(f.sim.state.routed[man]).toBe(0);
    expect(f.sim.state.garrisonGoal[f.team]).toBe(-1);
    expect(f.sim.state.garrisonedIn[f.team]).toBe(-1);
  });

  // Mutation: the order left in place after the charge (it fires again every 40 ticks).
  it('one breach, one event, after 30 s of standing there', () => {
    const f = sealed();
    f.run(ORDER);
    f.breach();
    f.run(FIRES + 600);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
  });

  // Mutation: only the firing team's order ended (the second team fires on the next tick of its own clock).
  it('two teams ordered together breach once', () => {
    const f = sealed();
    const second = f.sim.spawn(f.types.t_team, 0, fx.from(8.6), fx.from(6.2));
    f.run(ORDER);
    f.breach([f.team, second]);
    f.run(FIRES + 600);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
    expect(f.priv.demolishOrder[second]).toBe(-1);
    expect(f.priv.demoMode[second]).toBe(0);
  });
});

describe('with no open tile: a second team still on its way (design section 4)', () => {
  // Mutation: the stop dropped from the no-walk-in branch (its goal is the middle of a standing house: it walks for ever).
  it('stops where it is when the charge fires', () => {
    const f = sealed();
    const second = f.sim.spawn(f.types.t_team, 0, fx.from(3.5), fx.from(7));
    f.run(ORDER);
    f.breach([f.team, second]);
    f.run(FIRES);
    expect(f.sim.state.moving[second]).toBe(1);
    f.run(FIRES + 1);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
    expect(f.sim.state.moving[second]).toBe(0);
    expect(f.sim.state.garrisonGoal[second]).toBe(-1);
    const at = f.sim.state.posX[second];
    f.run(FIRES + 200);
    expect(f.sim.state.posX[second]).toBe(at);
  });
});

describe('two teams, one breach (design 2.1, step 4)', () => {
  // Mutation: only the firing team walked in.
  it('both orders end on the one event and both teams walk in', () => {
    const f = field();
    const second = f.sim.spawn(f.types.t_team, 0, fx.from(8.6), fx.from(6.2));
    f.run(ORDER);
    f.breach([f.team, second]);
    f.run(FIRES + 80);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
    expect(f.sim.state.garrisonedIn[f.team]).toBe(f.house);
    expect(f.sim.state.garrisonedIn[second]).toBe(f.house);
  });
});

describe('a second team that is still walking when the charge fires (design 2.1, step 4)', () => {
  // The second team starts 5 tiles further west: at the charge it has walked 40 ticks and is still short of the reach.
  // Mutation: the walk-in given only to a team already in reach.
  it('one that takes a garrison order is given it from where it is, and walks in', () => {
    const f = field();
    const second = f.sim.spawn(f.types.t_team, 0, fx.from(3.5), fx.from(7));
    f.run(ORDER);
    f.breach([f.team, second]);
    f.run(FIRES + 1);
    expect(f.sim.state.posX[second]).toBeLessThan(fx.from(6.5));
    expect(f.priv.demolishOrder[second]).toBe(-1);
    expect(f.sim.state.garrisonGoal[second]).toBe(f.house);
    f.run(FIRES + 200);
    expect(f.sim.state.garrisonedIn[second]).toBe(f.house);
  });

  // The sappers take no garrison order, so nothing sends them on.
  // Mutation: the stop dropped (they walk at the middle of the standing house for ever, `moving` 1).
  it('one that takes none stops where it is, and is held off the automatic demolition like the firing team', () => {
    const f = field();
    const second = f.sim.spawn(f.types.t_sappers, 0, fx.from(3.5), fx.from(7));
    f.run(ORDER);
    f.breach([f.team, second]);
    f.run(FIRES + 1);
    expect(f.sim.state.moving[second]).toBe(0);
    expect(f.priv.demoMode[second]).toBe(2);
    const at = f.sim.state.posX[second];
    expect(at).toBeLessThan(fx.from(6.5));
    f.run(FIRES + 200);
    expect(f.sim.state.posX[second]).toBe(at);
  });
});

// GH-3451: a stop on the way is not an arrival. A team with a body that still held the middle of the house as its goal was
// taken for the head of a queue there by the next one sent to that house (`short-stop.test.ts`).
// Mutation, each case: the plain stop (`moving` and the field only).
describe('a team with a body that the charge stops on its way holds no place but its own', () => {
  const body = { speed_tiles_s: 1.2, footprint: { half_length_tiles: 0.4, half_width_tiles: 0.4 } };
  it.each([['a second team', 0], ['a man of the other side', 1]] as const)('%s', (_n, side) => {
    const f = field();
    const type = f.sim.addUnitType(side === 0 ? { ...SAPPERS, id: 't_sappers_body', mobility: body } : { ...CELL, id: 't_cell_body', mobility: body });
    const walker = f.sim.spawn(type, side, fx.from(side === 0 ? 3.5 : 18.5), fx.from(side === 0 ? 7 : 6.5));
    if (side === 1) f.sim.queueCommand({ kind: 'garrison', ids: [walker], structure: f.house });
    f.run(ORDER);
    f.breach(side === 0 ? [f.team, walker] : [f.team]);
    f.run(FIRES + 1);
    expect(f.sim.state.moving[walker]).toBe(0);
    expect(Math.abs(f.sim.state.posX[walker] - fx.from(11))).toBeGreaterThan(fx.from(4));
    expect([f.priv.goalX[walker], f.priv.goalY[walker]]).toEqual([f.sim.state.posX[walker], f.sim.state.posY[walker]]);
  });
});

describe('the other side\'s men on their way in (design section 4)', () => {
  // A second man of side 1 is walking to the house from 6 tiles east when the charge fires.
  // Mutation: the stop dropped (he walks on to the door he no longer has an order for).
  it('a man still walking to it loses the order and stops where he is', () => {
    const f = field();
    const walker = f.sim.spawn(f.types.t_cell, 1, fx.from(18.5), fx.from(6.5));
    f.sim.queueCommand({ kind: 'garrison', ids: [walker], structure: f.house });
    f.run(ORDER);
    f.breach();
    f.run(FIRES);
    expect(f.sim.state.moving[walker]).toBe(1);
    expect(f.sim.state.garrisonGoal[walker]).toBe(f.house);
    f.run(FIRES + 1);
    expect(f.sim.state.garrisonGoal[walker]).toBe(-1);
    expect(f.sim.state.moving[walker]).toBe(0);
    const at = f.sim.state.posX[walker];
    f.run(FIRES + 40);
    expect(f.sim.state.posX[walker]).toBe(at);
  });

  // A man who broke on his way in keeps his garrison goal (a rout does not clear it). He loses the goal and keeps running:
  // the state is set on the tick before the charge, as a rout would leave it.
  // Mutation: every man with the goal stopped (the fleeing man stands frozen in the open, routed and not moving).
  it('a man who had broken on his way in loses the order and is left to run', () => {
    const f = field();
    const walker = f.sim.spawn(f.types.t_cell, 1, fx.from(18.5), fx.from(6.5));
    f.sim.queueCommand({ kind: 'garrison', ids: [walker], structure: f.house });
    f.run(ORDER);
    f.breach();
    f.run(FIRES);
    f.priv.routed[walker] = 1;
    f.run(FIRES + 1);
    expect(f.sim.state.garrisonGoal[walker]).toBe(-1);
    expect(f.sim.state.moving[walker]).toBe(1);
  });

  // A one-seat hut: the second man waits at its door for the seat.
  // Mutation: his `garrisonGoal` kept (he steps in on the next tick, into the seat the breach emptied).
  it('a man waiting at the door loses the order and does not step in', () => {
    const f = field({ houseType: HUT, cells: 2 });
    f.run(ORDER);
    const [inside, waiting] = f.cells;
    expect(f.sim.state.garrisonedIn[inside]).toBe(f.house);
    expect(f.sim.state.garrisonGoal[waiting]).toBe(f.house);
    f.breach();
    f.run(FIRES + 1);
    expect(f.sim.state.garrisonGoal[waiting]).toBe(-1);
    f.run(FIRES + 10);
    expect(f.sim.state.garrisonedIn[waiting]).toBe(-1);
    // The seat is the team's.
    f.run(FIRES + 80);
    expect(f.sim.state.garrisonedIn[f.team]).toBe(f.house);
    expect(f.sim.state.garrisonedIn[waiting]).toBe(-1);
  });
});

describe('the team\'s own side (design section 4)', () => {
  // Mutation: the side filter dropped from the men put out (the squad's garrison order is taken from it with the enemy's).
  it('a squad of the team\'s own side walking to the house keeps its order, and goes in after the breach', () => {
    const f = field();
    const squad = f.sim.spawn(f.types.t_squad, 0, fx.from(3.5), fx.from(7));
    f.run(ORDER);
    f.breach();
    f.sim.queueCommand({ kind: 'garrison', ids: [squad], structure: f.house });
    f.run(FIRES + 1);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
    expect(f.sim.state.garrisonedIn[squad]).toBe(-1);
    expect(f.sim.state.garrisonGoal[squad]).toBe(f.house);
    f.run(FIRES + 200);
    expect(f.sim.state.garrisonedIn[squad]).toBe(f.house);
  });
});

describe('what ends a breach early (design 2.1)', () => {
  /** A team 10 ticks into its clock, then `order`; no breach may follow in the next 20 s. */
  const midClock = (o: FieldOpts = {}): Field => {
    const f = field(o);
    f.run(ORDER);
    f.breach();
    f.run(ORDER + 11);
    expect(f.priv.demoTicks[f.team]).toBe(10);
    expect(f.sim.state.demoTarget[f.team]).toBe(f.house);
    return f;
  };
  const over = (f: Field, mode = 0): void => {
    expect(f.priv.demolishOrder[f.team]).toBe(-1);
    expect(f.priv.demoMode[f.team]).toBe(mode);
    expect(f.priv.demoTicks[f.team]).toBe(0);
    expect(f.sim.state.demoTarget[f.team]).toBe(-1);
    f.run(f.sim.tickCount + 400);
    expect(breached(f)).toEqual([]);
  };

  // Mutations: the clear dropped from each order in turn (five tests, five mutations).
  it('halt', () => {
    const f = midClock();
    f.sim.queueCommand({ kind: 'halt', ids: [f.team] });
    f.run(f.sim.tickCount + 1);
    over(f);
  });
  it('setStance', () => {
    const f = midClock();
    f.sim.queueCommand({ kind: 'setStance', ids: [f.team], stance: 'hold' });
    f.run(f.sim.tickCount + 1);
    over(f);
  });
  // The demo squad's case: it is a demolisher, and stopped at the wall it would level the house on its own initiative one
  // demolition time later (1 s here), at the full price. Stopping a breach is not asking for the house to come down.
  // Mutations: `halt` and `setStance` ending the breach without the hold (the house falls 20 ticks later).
  for (const order of ['halt', 'setStance'] as const) {
    it(`${order} on a demolisher: the breach is over and the house still stands 20 s later`, () => {
      const f = midClock({ team: SAPPERS });
      if (order === 'halt') f.sim.queueCommand({ kind: 'halt', ids: [f.team] });
      else f.sim.queueCommand({ kind: 'setStance', ids: [f.team], stance: 'hold' });
      f.run(f.sim.tickCount + 1);
      over(f, 2);
      expect(f.sim.structures.alive[f.house]).toBe(1);
      expect(f.events.some((e) => e.kind === 'structureDestroyed')).toBe(false);
    });
  }
  // The measurement lays the team's own smoke and orders the breach in one tick, so smoke must not end it.
  // Mutation: `breachOrderEnds` called from the smoke order.
  it('smoke does not end it', () => {
    const f = midClock({ team: SMOKE_TEAM });
    f.sim.queueCommand({ kind: 'smoke', ids: [f.team], x: fx.from(9.5), y: fx.from(9.5) });
    f.run(f.sim.tickCount + 1);
    expect(f.priv.smokeCooldown[f.team]).toBeGreaterThan(0);
    f.run(FIRES + 1);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
  });
  it('garrison, into another building', () => {
    const f = midClock();
    const other = rect(f.sim, f.types.t_house, 4, 6);
    f.sim.queueCommand({ kind: 'garrison', ids: [f.team], structure: other });
    f.run(f.sim.tickCount + 1);
    over(f);
    expect(f.sim.state.garrisonedIn[f.team]).toBe(other);
  });
  it('load', () => {
    const f = midClock();
    const car = f.sim.spawn(f.types.t_carrier, 0, fx.from(6.5), fx.from(7));
    f.sim.queueCommand({ kind: 'load', ids: [f.team], carrier: car });
    f.run(f.sim.tickCount + 1);
    over(f);
    expect(f.sim.state.carriedBy[f.team]).toBe(car);
  });
  it('move and attackMove', () => {
    for (const kind of ['move', 'attackMove'] as const) {
      const f = midClock();
      f.sim.queueCommand({ kind, ids: [f.team], x: fx.from(4.5), y: fx.from(7) });
      f.run(f.sim.tickCount + 1);
      over(f);
    }
  });
  it('a plain demolition order on a breacher that is no demolisher is not taken, and the breach goes on', () => {
    const f = midClock();
    f.sim.queueCommand({ kind: 'demolish', ids: [f.team], structure: f.house });
    f.run(FIRES + 1);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
    expect(f.sim.structures.alive[f.house]).toBe(1);
  });

  // A team in the map's west margin: routed, it runs for the edge and is still within reach of the wall when it rallies.
  // Mutation: the clear dropped from `startRout` (the rallied team blows the charge unordered).
  it('a rout, and the rallied team does not start again', () => {
    const f = field({ teamAt: [2.5, 7] });
    const near = rect(f.sim, f.types.t_house, 3, 6, 1, 2);
    const man = f.sim.spawn(f.types.t_cell, 1, fx.from(4.5), fx.from(6.5));
    f.sim.queueCommand({ kind: 'garrison', ids: [man], structure: near });
    f.run(ORDER);
    expect(f.sim.state.garrisonedIn[man]).toBe(near);
    f.breach([f.team], near);
    f.run(ORDER + 11);
    expect(f.sim.state.demoTarget[f.team]).toBe(near);
    // Held pinned for 200 ticks, it breaks.
    for (let k = 0; k < 205; k++) {
      f.sim.debugSuppress(f.team, fx.from(1.5));
      f.run(f.sim.tickCount + 1);
    }
    expect(f.events.some((e) => e.kind === 'routed' && e.entity === f.team)).toBe(true);
    expect(f.priv.demolishOrder[f.team]).toBe(-1);
    expect(f.priv.demoMode[f.team]).toBe(0);
    f.run(f.sim.tickCount + 600);
    expect(f.events.some((e) => e.kind === 'rallied' && e.entity === f.team)).toBe(true);
    expect(breached(f)).toEqual([]);
  });

  // The same world with a demolisher: rallied within reach of the house, it must not level it either.
  // Mutation: the rout ending the breach without the hold.
  it('a rout of a demolisher: rallied beside the house, it leaves it standing', () => {
    const f = field({ team: SAPPERS, teamAt: [2.5, 7] });
    const near = rect(f.sim, f.types.t_house, 3, 6, 1, 2);
    const man = f.sim.spawn(f.types.t_cell, 1, fx.from(4.5), fx.from(6.5));
    f.sim.queueCommand({ kind: 'garrison', ids: [man], structure: near });
    f.run(ORDER);
    f.breach([f.team], near);
    f.run(ORDER + 11);
    expect(f.sim.state.demoTarget[f.team]).toBe(near);
    for (let k = 0; k < 205; k++) {
      f.sim.debugSuppress(f.team, fx.from(1.5));
      f.run(f.sim.tickCount + 1);
    }
    expect(f.events.some((e) => e.kind === 'routed' && e.entity === f.team)).toBe(true);
    expect(f.priv.demoMode[f.team]).toBe(2);
    f.run(f.sim.tickCount + 600);
    expect(f.events.some((e) => e.kind === 'rallied' && e.entity === f.team)).toBe(true);
    expect(f.sim.structures.alive[near]).toBe(1);
    expect(f.events.some((e) => e.kind === 'structureDestroyed')).toBe(false);
  });
});

describe('the clock (design 2.1, step 2)', () => {
  // Mutation: the pinned reset dropped (the charge fires at 45 regardless).
  it('a pinned team\'s clock restarts when the pin lifts', () => {
    const f = field();
    f.run(ORDER);
    f.breach();
    f.run(ORDER + 11);
    f.sim.debugSuppress(f.team, fx.from(1));
    f.run(ORDER + 13);
    expect(f.priv.pinned[f.team]).toBe(1);
    expect(f.priv.demoTicks[f.team]).toBe(0);
    expect(f.sim.state.demoTarget[f.team]).toBe(-1);
    f.run(FIRES + 400);
    const unpinned = f.events.filter((e) => e.kind === 'unpinned' && e.entity === f.team).map((e) => e.tick);
    expect(unpinned.length).toBe(1);
    // The clock counts 40 ticks again from the tick the pin lifts (upkeep runs after the demolition step).
    expect(breached(f)).toEqual([[unpinned[0] + 40, f.house, f.team]]);
    expect(unpinned[0] + 40).toBeGreaterThan(FIRES);
  });

  // Mutation: the walk's arrival stop dropped for a breach.
  it('a team out of reach walks to the wall, stops inside the reach, and then counts its clock', () => {
    const f = field({ teamAt: [4.5, 7] });
    f.run(ORDER);
    f.breach();
    let started = -1;
    while (f.sim.tickCount < 400) {
      f.run(f.sim.tickCount + 1);
      if (started < 0 && f.sim.state.demoTarget[f.team] === f.house) started = f.sim.tickCount - 1;
    }
    // It walks from tick 5, is stopped at tick 79, the first on which it stands inside the reach, and counts 40 ticks from the next.
    expect(started).toBe(WALK_CLOCK_FROM);
    expect(f.sim.state.moving[f.team] === 0 || f.sim.state.garrisonGoal[f.team] === f.house).toBe(true);
    expect(breached(f)).toEqual([[WALK_CLOCK_FROM + 39, f.house, f.team]]);
  });
});

describe('an engineer officer shortens the clock, as with a demolition (design 2.1)', () => {
  // 40 ticks at 10/7 is 28: the charge fires on tick ORDER + 28 = 33, not 45. She stands 1 tile from the team.
  // Mutation: the officer's work rate not applied to a breach.
  it('40 ticks alone, 28 under her', () => {
    const f = field();
    f.sim.spawn(f.sim.addUnitType(DALIA), 0, fx.from(7.6), fx.from(7));
    f.run(ORDER);
    f.breach();
    f.run(ORDER + 28);
    expect(breached(f)).toEqual([]);
    f.run(ORDER + 29);
    expect(breached(f)).toEqual([[ORDER + 28, f.house, f.team]]);
  });
});

describe('nothing to breach (design 2.1)', () => {
  // A demolisher whose breach ends with no charge stays at the wall, in reach of the house. Without the hold its automatic
  // demolition takes that house a second later: the player asked for it to stand, and would pay the levelling price.
  // Mutation (all three): the sim's own end of a breach not holding a demolisher.
  it('a demolisher ordered onto an empty house leaves it standing', () => {
    const f = field({ cells: 0, team: SAPPERS });
    f.run(ORDER);
    f.breach();
    f.run(ORDER + 2);
    expect(f.priv.demolishOrder[f.team]).toBe(-1);
    expect(f.priv.demoMode[f.team]).toBe(2);
    f.run(ORDER + 400);
    expect(f.sim.structures.alive[f.house]).toBe(1);
    expect(f.sim.state.demoTarget[f.team]).toBe(-1);
    expect(f.events.some((e) => e.kind === 'structureDestroyed')).toBe(false);
  });
  it('a demolisher whose men inside walk out mid-clock leaves the house standing', () => {
    const f = field({ team: SAPPERS });
    f.run(ORDER);
    f.breach();
    f.run(ORDER + 11);
    f.sim.queueCommand({ kind: 'move', ids: f.cells, x: fx.from(18.5), y: fx.from(6.5) });
    f.run(ORDER + 400);
    expect(breached(f)).toEqual([]);
    expect(f.priv.demoMode[f.team]).toBe(2);
    expect(f.sim.structures.alive[f.house]).toBe(1);
  });
  // As the test below, with a demolisher for the team: it ends on the rubble, 1 tile from the held house.
  it('a demolisher whose building fell to someone else does not level the house it ends beside', () => {
    const f = field({ team: SAPPERS });
    const second = rect(f.sim, f.types.t_house, 10, 4);
    const other = f.sim.spawn(f.types.t_sappers, 0, fx.from(11), fx.from(2.6));
    f.run(ORDER);
    f.breach([f.team], second);
    f.sim.queueCommand({ kind: 'demolish', ids: [other], structure: second });
    f.run(ORDER + 40);
    expect(f.sim.structures.alive[second]).toBe(0);
    // The other sappers go home: left there they would, by today's rule, take the held house themselves.
    f.sim.queueCommand({ kind: 'move', ids: [other], x: fx.from(20.5), y: fx.from(1.5) });
    f.run(ORDER + 600);
    expect(f.sim.state.moving[f.team]).toBe(0);
    expect(f.priv.demoMode[f.team]).toBe(2);
    expect(f.sim.structures.alive[f.house]).toBe(1);
  });

  // Mutation: the empty-building end dropped (the charge fires on an empty house and is billed).
  it('a building with no enemy inside: the order ends at the wall with no charge', () => {
    const f = field({ cells: 0 });
    f.run(ORDER);
    f.breach();
    f.run(ORDER + 2);
    expect(f.priv.demolishOrder[f.team]).toBe(-1);
    expect(f.priv.demoMode[f.team]).toBe(0);
    f.run(ORDER + 300);
    expect(breached(f)).toEqual([]);
    expect(f.sim.state.garrisonedIn[f.team]).toBe(-1);
  });

  // A walking team never reaches the test (the step skips a unit that moved this tick), so the reach term shows on a team
  // standing still short of the wall: here one that cannot step at all.
  // Mutation: the reach term dropped (the order is dropped 5 tiles off, before the team could know).
  it('the test is made at the wall: a team standing short of it keeps its order on an empty house', () => {
    const f = field({ cells: 0, team: FIXED_TEAM, teamAt: [4.5, 7] });
    f.run(ORDER);
    f.breach();
    f.run(ORDER + 50);
    expect(f.sim.state.posX[f.team]).toBe(fx.from(4.5));
    expect(f.priv.demolishOrder[f.team]).toBe(f.house);
    expect(f.priv.demoMode[f.team]).toBe(1);
  });

  it('an enemy who goes in while the team walks is breached', () => {
    const f = field({ cells: 0, teamAt: [4.5, 7] });
    f.run(ORDER);
    f.breach();
    f.run(ORDER + 10);
    expect(f.priv.demolishOrder[f.team]).toBe(f.house);
    expect(f.priv.demoMode[f.team]).toBe(1);
    const man = f.sim.spawn(f.types.t_cell, 1, fx.from(12.5), fx.from(6.5));
    f.sim.queueCommand({ kind: 'garrison', ids: [man], structure: f.house });
    f.run(400);
    // The walk and the clock are the walk test's: stopped at 79, 40 ticks from 80.
    expect(breached(f)).toEqual([[WALK_CLOCK_FROM + 39, f.house, f.team]]);
  });

  // Mutation: the side's own men counted as the enemy inside (the order then waits on them for ever).
  it('only the side\'s own men inside: nothing to breach, and the order ends', () => {
    const f = field({ cells: 0 });
    const own = f.sim.spawn(f.types.t_squad, 0, fx.from(9.5), fx.from(8.5));
    f.sim.queueCommand({ kind: 'garrison', ids: [own], structure: f.house });
    f.run(ORDER);
    expect(f.sim.state.garrisonedIn[own]).toBe(f.house);
    f.breach();
    f.run(ORDER + 2);
    expect(f.priv.demolishOrder[f.team]).toBe(-1);
    expect(f.priv.demoMode[f.team]).toBe(0);
    f.run(ORDER + 300);
    expect(breached(f)).toEqual([]);
  });

  // A civilian is nobody's enemy. Unreachable with shipped data (no civilian garrisons), and held here all the same.
  // Mutations: the side-2 filter dropped from `enemyInside` (the charge fires on a house of civilians); from `fireBreach`
  // (the civilian is thrown out, pinned and routed, with the cell).
  it('a civilian alone inside: nothing to breach', () => {
    const f = field({ cells: 0 });
    const civ = f.sim.spawn(f.types.t_cell, 2, fx.from(12.5), fx.from(6.5));
    f.sim.queueCommand({ kind: 'garrison', ids: [civ], structure: f.house });
    f.run(ORDER);
    expect(f.sim.state.garrisonedIn[civ]).toBe(f.house);
    f.breach();
    f.run(ORDER + 300);
    expect(breached(f)).toEqual([]);
    expect(f.priv.demolishOrder[f.team]).toBe(-1);
  });
  it('a civilian inside with the cell stays inside, untouched', () => {
    const f = field({ houseType: HOUSE });
    const civ = f.sim.spawn(f.types.t_cell, 2, fx.from(12.5), fx.from(7.5));
    // Seated through the door's own step, not by a garrison order: a house one side holds refuses a man of another at the door (GH-3057), so
    // an order cannot build this mixed house. A capture, or a civilian who was there first, can.
    f.run(ORDER);
    (f.sim as unknown as { enterStructure(id: number, s: number): void }).enterStructure(civ, f.house);
    expect(f.sim.state.garrisonedIn[civ]).toBe(f.house);
    f.breach();
    f.run(FIRES + 1);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
    expect(f.sim.state.garrisonedIn[f.cells[0]]).toBe(-1);
    expect(f.sim.state.garrisonedIn[civ]).toBe(f.house);
    expect(f.priv.pinned[civ]).toBe(0);
    expect(f.sim.state.routed[civ]).toBe(0);
  });

  // Mutation: the empty-building test made only when the clock starts.
  it('the men leaving mid-clock ends it too', () => {
    const f = field();
    f.run(ORDER);
    f.breach();
    f.run(ORDER + 11);
    f.sim.queueCommand({ kind: 'move', ids: f.cells, x: fx.from(18.5), y: fx.from(6.5) });
    f.run(ORDER + 300);
    expect(breached(f)).toEqual([]);
    expect(f.priv.demoMode[f.team]).toBe(0);
  });

  // The team is ordered onto a second house that touches the held one; sappers level it first. The team walks on to the
  // rubble (today's rule: a designation is dropped once the unit stands still) and stops 1 tile from the held house.
  // Mutation: the guard dropped (the order is gone, the unit is still "breaching", and the automatic search hands it the
  // house it stands beside: a breach nobody ordered).
  it('the building falling to someone else ends the order, and the team does not breach the house it stands beside', () => {
    const f = field();
    const second = rect(f.sim, f.types.t_house, 10, 4);
    const sappers = f.sim.spawn(f.types.t_sappers, 0, fx.from(11), fx.from(2.6));
    f.run(ORDER);
    f.breach([f.team], second);
    f.sim.queueCommand({ kind: 'demolish', ids: [sappers], structure: second });
    f.run(ORDER + 40);
    expect(f.sim.structures.alive[second]).toBe(0);
    f.run(ORDER + 600);
    expect(f.sim.state.moving[f.team]).toBe(0);
    expect(f.priv.demolishOrder[f.team]).toBe(-1);
    expect(f.priv.demoMode[f.team]).toBe(0);
    expect(breached(f)).toEqual([]);
    expect(f.sim.structures.alive[f.house]).toBe(1);
    expect(f.sim.state.garrisonedIn[f.cells[0]]).toBe(f.house);
  });

  // Mutation: the friendly-inside wait dropped for a breach.
  it('one of the side\'s own men inside with the enemy: the clock waits, and runs when he leaves', () => {
    const f = field();
    const own = f.sim.spawn(f.types.t_squad, 0, fx.from(9.5), fx.from(8.5));
    // Seated through the door's own step, as above: the door refuses the side's man while the cell holds the house (GH-3057).
    f.run(ORDER);
    (f.sim as unknown as { enterStructure(id: number, s: number): void }).enterStructure(own, f.house);
    expect(f.sim.state.garrisonedIn[own]).toBe(f.house);
    f.breach();
    f.run(ORDER + 200);
    expect(breached(f)).toEqual([]);
    expect(f.priv.demolishOrder[f.team]).toBe(f.house);
    expect(f.priv.demoTicks[f.team]).toBe(0);
    f.sim.queueCommand({ kind: 'move', ids: [own], x: fx.from(4.5), y: fx.from(12.5) });
    const left = f.sim.tickCount;
    f.run(left + 41);
    // He is out on the order's tick, before the demolition step of that tick: the clock counts 40 ticks from it.
    expect(breached(f)).toEqual([[left + 39, f.house, f.team]]);
  });
});

describe('what is refused (design 2.1, section 6, and traps 3 and 4)', () => {
  const untouched = (f: Field, id = f.team): void => {
    expect(f.priv.demolishOrder[id]).toBe(-1);
    expect(f.priv.demoMode[id]).toBe(0);
    expect(f.sim.state.moving[id]).toBe(0);
  };

  // Mutation: only `mode` dropped where the world does not take the order (the sappers then level the house in 1 s).
  it('a world built without the option refuses the order whole: never a plain demolition', () => {
    // The sappers stand 5 tiles off: run as a plain demolition, the order would walk them to the house and level it.
    const far: FieldOpts = { breach: false, team: SAPPERS, teamAt: [4.5, 7] };
    const f = field(far);
    const g = field(far);
    f.run(ORDER);
    g.run(ORDER);
    f.breach();
    f.run(ORDER + 1);
    g.run(ORDER + 1);
    untouched(f);
    f.run(ORDER + 200);
    g.run(ORDER + 200);
    expect(f.sim.structures.alive[f.house]).toBe(1);
    expect(breached(f)).toEqual([]);
    expect(f.sim.state.posX[f.team]).toBe(fx.from(4.5));
    // Refused before any side effect: the world is the one that was never sent the order.
    expect(f.sim.hash()).toBe(g.sim.hash());
  });

  // Mutation: an unknown mode run as a breach, or as a demolition.
  it('an unknown mode is refused whole', () => {
    const f = field({ team: SAPPERS, teamAt: [4.5, 7] });
    f.run(ORDER);
    f.sim.queueCommand({ kind: 'demolish', ids: [f.team], structure: f.house, mode: 'raze' as unknown as 'breach' });
    f.run(ORDER + 100);
    untouched(f);
    expect(f.sim.structures.alive[f.house]).toBe(1);
  });

  // Mutations: each structure refusal dropped (three), and the own-structure refusal.
  it('a gate, an unfinished work, a building with no seats, the side\'s own work and its own camp are refused; a plain demolition still takes them', () => {
    const f = field({ team: SAPPERS, teamAt: [4.5, 12.5] });
    const gate = rect(f.sim, f.types.t_gate, 6, 12, 1, 1);
    const shed = rect(f.sim, f.types.t_shed, 3, 11, 1, 1);
    const unfinished = f.sim.addStructure(f.types.t_house, [14 * W + 4], { progress: fx.from(0.5) });
    const own = f.sim.addStructure(f.types.t_house, [14 * W + 6], { owner: 0 });
    const camp = rect(f.sim, f.types.t_camp, 2, 13, 1, 1);
    f.run(ORDER);
    for (const s of [gate, shed, unfinished, own, camp]) {
      f.breach([f.team], s);
      f.run(f.sim.tickCount + 1);
      untouched(f);
    }
    f.sim.queueCommand({ kind: 'demolish', ids: [f.team], structure: shed });
    f.run(f.sim.tickCount + 60);
    expect(f.sim.structures.alive[shed]).toBe(0);
  });

  // Mutation: the `canBreach` filter dropped (a rifle squad takes the order).
  it('a unit without the ability is not taken, and the rest of the selection is', () => {
    const f = field();
    const squad = f.sim.spawn(f.types.t_squad, 0, fx.from(8.6), fx.from(7.9));
    f.run(ORDER);
    f.breach([squad, f.team]);
    f.run(ORDER + 1);
    untouched(f, squad);
    expect(f.priv.demolishOrder[f.team]).toBe(f.house);
    expect(f.priv.demoMode[f.team]).toBe(1);
  });

  // Mutation: a breach filtered on `canDemolish`, or `canBreach` admitted to the automatic search.
  it('a breach team that is no demolisher never sets a charge on its own initiative', () => {
    const f = field();
    f.run(300);
    expect(f.sim.structures.alive[f.house]).toBe(1);
    expect(breached(f)).toEqual([]);
    expect(f.sim.state.demoTarget[f.team]).toBe(-1);
  });

  // Mutation: `demoMode` not written on a plain demolition (the old mode sticks, and the house is breached, not levelled).
  it('a plain demolition after a breach order is a demolition', () => {
    const f = field({ team: SAPPERS });
    f.run(ORDER);
    f.breach();
    f.run(ORDER + 5);
    f.sim.queueCommand({ kind: 'demolish', ids: [f.team], structure: f.house });
    f.run(ORDER + 40);
    expect(f.priv.demoMode[f.team]).toBe(0);
    expect(f.sim.structures.alive[f.house]).toBe(0);
    expect(breached(f)).toEqual([]);
  });
});

describe('a wall, fence or barrier (design 3.2)', () => {
  // Mutation: a per-tile structure breached as a building (it stands, with a `structureBreached` event).
  it('the tile falls, as a demolition\'s does, with no breach event', () => {
    const f = field({ teamAt: [4.5, 12.5] });
    const wall = rect(f.sim, f.types.t_wall, 6, 12, 1, 1);
    f.run(ORDER);
    f.breach([f.team], wall);
    f.run(ORDER + 41);
    expect(f.sim.structures.alive[wall]).toBe(0);
    expect(breached(f)).toEqual([]);
    expect(f.events.filter((e) => e.kind === 'structureDestroyed').map((e) => (e.kind === 'structureDestroyed' ? [e.tick, e.structure, e.by] : []))).toEqual([[ORDER + 40, wall, f.team]]);
    expect(f.priv.demoMode[f.team]).toBe(0);
  });
});

describe('a demolisher after its breach (design section 8, trap 2)', () => {
  // The sappers carry no `garrison`, so they stand at the door. A second house stands 1 tile south of the first.
  // Mutation: the held-off state dropped (the sappers level a house 1 s after the breach).
  it('left at the breached house, it levels neither that house nor its neighbour, until an order sends it somewhere', () => {
    const f = field({ team: SAPPERS, teamAt: [8.6, 7.9] });
    const next = rect(f.sim, f.types.t_house, 10, 9);
    f.run(ORDER);
    f.breach();
    f.run(FIRES + 1);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
    expect(f.priv.demoMode[f.team]).toBe(2);
    f.run(FIRES + 600);
    expect(f.sim.structures.alive[f.house]).toBe(1);
    expect(f.sim.structures.alive[next]).toBe(1);
    expect(f.sim.state.demoTarget[f.team]).toBe(-1);
    // Today's rule returns with the order that sends it somewhere: here a step of 0.2 tiles, still beside both houses.
    f.sim.queueCommand({ kind: 'move', ids: [f.team], x: fx.from(8.6), y: fx.from(7.7) });
    f.run(f.sim.tickCount + 1);
    expect(f.priv.demoMode[f.team]).toBe(0);
    f.run(f.sim.tickCount + 60);
    expect(f.sim.structures.alive[f.house] + f.sim.structures.alive[next]).toBe(1);
  });

  // Stopping is not being sent somewhere: `halt` and a held stance leave the squad where the breach was, so they keep the hold.
  // Mutation: `halt` or `setStance` releasing the hold (the house falls 20 ticks later).
  for (const order of ['setStance', 'halt'] as const) {
    it(`${order} does not release it: the squad stays, and so does the house`, () => {
      const f = field({ team: SAPPERS, teamAt: [8.6, 7.9] });
      f.run(ORDER);
      f.breach();
      f.run(FIRES + 100);
      expect(f.priv.demoMode[f.team]).toBe(2);
      if (order === 'setStance') f.sim.queueCommand({ kind: 'setStance', ids: [f.team], stance: 'hold' });
      else f.sim.queueCommand({ kind: 'halt', ids: [f.team] });
      f.run(f.sim.tickCount + 400);
      expect(f.priv.demoMode[f.team]).toBe(2);
      expect(f.sim.structures.alive[f.house]).toBe(1);
    });
  }

  // Mutation: the hold set on the firing team alone (the second squad levels the house a second later).
  it('every demolisher whose order the breach ended is held, not the firing one alone', () => {
    const f = field({ team: SAPPERS, teamAt: [8.6, 7.9] });
    const second = f.sim.spawn(f.types.t_sappers, 0, fx.from(8.6), fx.from(6.2));
    f.run(ORDER);
    f.breach([f.team, second]);
    f.run(FIRES + 1);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
    expect([f.priv.demoMode[f.team], f.priv.demoMode[second]]).toEqual([2, 2]);
    f.run(FIRES + 600);
    expect(f.sim.structures.alive[f.house]).toBe(1);
  });

  // Mutation: the blade biting on a breach's clock (the house loses hp while the charge is being set).
  it('a blade that breaches takes no bite of the house while it sets the charge', () => {
    const f = field({ team: BLADE });
    f.run(ORDER);
    // Before the order it is a dozer beside a house, and today's rule has it biting: 5 ticks of 20 hp, 400 down to 300.
    expect(f.sim.structures.hp[f.house]).toBe(fx.fromInt(300));
    f.breach();
    f.run(FIRES);
    expect(f.sim.structures.hp[f.house]).toBe(fx.fromInt(300));
    f.run(FIRES + 1);
    expect(breached(f)).toEqual([[FIRES, f.house, f.team]]);
    expect(f.sim.structures.hp[f.house]).toBe(fx.fromInt(300));
  });

  // Mutations: the release dropped from `applyMove`.
  for (const order of ['move', 'attackMove'] as const) {
    it(`an order that sends it somewhere releases it: ${order}`, () => {
      const f = field({ team: SAPPERS, teamAt: [8.6, 7.9] });
      f.run(ORDER);
      f.breach();
      f.run(FIRES + 100);
      expect(f.priv.demoMode[f.team]).toBe(2);
      expect(f.sim.structures.alive[f.house]).toBe(1);
      // A step of 0.2 tiles, still inside the house's reach.
      f.sim.queueCommand({ kind: order, ids: [f.team], x: fx.from(8.6), y: fx.from(7.7) });
      f.run(f.sim.tickCount + 1);
      expect(f.priv.demoMode[f.team]).toBe(0);
      // Released, the demolisher is today's: standing in reach of the house, it levels it (a 1 s charge).
      f.run(f.sim.tickCount + 80);
      expect(f.sim.structures.alive[f.house]).toBe(0);
    });
  }

  // The eleven places that take a unit off a demolition (they clear `demolishOrder`) each end a breach on the next line:
  // nine release the hold, and the fire order and the repair order keep it (GH-3290, the manager's ruling of 28 Dec 2026: a repair
  // holds a demolisher, `repairHolds`; it used to release one, and the house fell five seconds after the job). `move` and `attackMove` are driven above and in "what ends a breach early", and `attack` in its own
  // describe below; the builder, tunnel charge, defuse, tunnel entry, rescue, going below ground, the repair order (GH-10), a prisoner's surrender (GH-18) and `dropJob` (`garrison` and `load`, GH-3320) need worlds of their own,
  // so their call sites are held by the source instead: a structural check, not a behavioural one. The line is matched whatever the index is called. The three
  // other clears are the breach's own (`endBreach`), the designation dropped on a dead building, and a placed charge being
  // set (a plain demolition's end): each is named here, so a twelfth clear cannot arrive unseen.
  // Mutation: the call dropped after any one of the eleven; a second order made to hold (`breachStops` after `move`'s clear); the repair
  // order made to release again (`breachOrderEnds` in `beginRepair`).
  it('every order that clears a demolition order also ends a breach: nine release the hold, the fire order and the repair order keep it', () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'sim.ts'), 'utf8').split('\n');
    const clears = src.flatMap((line, n) => (/this\.demolishOrder\[\w+\] = -1;/.test(line) ? [n] : []));
    const own = clears.filter(
      (n) =>
        /private endBreach\(i: number\): void \{$/.test(src[n - 1]) ||
        /stAlive\[ordered\] === 0\) this\.demolishOrder\[i\] = -1;$/.test(src[n]) ||
        /this\.setPlacedCharge\(best, i, type\.placed\);$/.test(src[n - 1]),
    );
    expect(own.length).toBe(3);
    const sites = clears.filter((n) => !own.includes(n));
    // Eleven on the joined tree: the repair order (GH-10), a prisoner's surrender (GH-18) and `dropJob` (GH-3320) each clear one too.
    expect(sites.length).toBe(11);
    // Nine of them send the unit somewhere, or take it out of the fight, and release it. The tenth is the fire order, which holds a demolisher as
    // `halt` does (the lead's ruling of 23 Dec): it ends the breach through `breachStops`, and it is the only one. The eleventh is the repair order,
    // which ends the breach and holds a demolisher through `repairHolds`, and it is the only one.
    const next = sites.map((n) => src[n + 1].trim());
    for (const [k, line] of next.entries()) expect(line, `sim.ts line ${sites[k] + 2}`).toMatch(/^this\.(breachOrderEnds|breachStops|repairHolds)\(\w+\);/);
    expect(next.filter((line) => /^this\.breachOrderEnds\(\w+\);/.test(line)).length).toBe(9);
    const repairs = sites.filter((n) => /^this\.repairHolds\(\w+\);/.test(src[n + 1].trim()));
    expect(repairs.length).toBe(1);
    const fnOf = (n: number): string => {
      for (let k = n; k >= 0; k--) {
        const m = /^ {2}private (\w+)\(/.exec(src[k]);
        if (m !== null) return m[1];
      }
      return '';
    };
    expect(fnOf(repairs[0])).toBe('beginRepair');
    const holds = sites.filter((n) => /^this\.breachStops\(\w+\);/.test(src[n + 1].trim()));
    expect(holds.length).toBe(1);
    const orderOf = (n: number): string => {
      for (let k = n; k >= 0; k--) {
        const m = /cmd\.kind === '(\w+)'\) \{$/.exec(src[k]);
        if (m !== null) return m[1];
      }
      return '';
    };
    expect(orderOf(holds[0])).toBe('attack');
  });

  // Mutation: the hold not set after a wall.
  it('nor the fence beside the gap it blew', () => {
    const f = field({ team: SAPPERS, teamAt: [4.5, 12.5] });
    const a = rect(f.sim, f.types.t_wall, 6, 12, 1, 1);
    const b = rect(f.sim, f.types.t_shed, 6, 13, 1, 1);
    f.run(ORDER);
    f.breach([f.team], a);
    f.run(ORDER + 400);
    expect(f.sim.structures.alive[a]).toBe(0);
    expect(f.sim.structures.alive[b]).toBe(1);
    expect(f.priv.demoMode[f.team]).toBe(2);
  });
});

// ------------------------------------------------------------------------------------------------ the dead ground (Q2)

const GUN = { id: 't_rifle', type: 'small_arms', range_tiles: 8, accuracy: 0.6, penetration: 8, damage: 1, suppression: 0, rof_per_min: 600 };
/** Armed, and harmless: one point of damage and no suppression, so nobody is pinned and the clock never resets. */
const ARMED_CELL: UnitTypeJson = { ...BODY, id: 't_armed_cell', abilities: ['garrison'], weapons: [GUN] };
/** A long clock, so there is time to watch who fires. */
const SLOW_TEAM: UnitTypeJson = { ...BODY, id: 't_slow_team', hull: { hp: 4000, armor: { front: 10, side: 10, rear: 10 } }, abilities: ['breach', 'garrison'], breach_time_s: 10, weapons: [] };

describe('the dead ground: the men inside cannot fire at the team while it works, and another cell can (the lead\'s Q2)', () => {
  /** One armed cell inside the house, one in the open 4 tiles south of the team, and the team alone at the wall. */
  function watched(teamAt: readonly [number, number] = [8.6, 7]): { sim: Sim; house: number; inside: number; outside: number; team: number; shots: (from: number, lo: number, hi: number) => number; run: (until: number) => void } {
    const sim = new Sim({ seed: 11, width: W, height: H, capacity: 16, breach: true });
    const cell = sim.addUnitType(ARMED_CELL);
    const team = sim.addUnitType(SLOW_TEAM);
    const house = rect(sim, sim.addStructureType(HOUSE), HX, HY);
    const inside = sim.spawn(cell, 1, fx.from(12.5), fx.from(6.5));
    sim.queueCommand({ kind: 'garrison', ids: [inside], structure: house });
    const outside = sim.spawn(cell, 1, fx.from(8.5), fx.from(12.5));
    const t = sim.spawn(team, 0, fx.from(teamAt[0]), fx.from(teamAt[1]));
    const fires: { tick: number; shooter: number; target: number }[] = [];
    return {
      sim,
      house,
      inside,
      outside,
      team: t,
      shots: (from, lo, hi) => fires.filter((e) => e.shooter === from && e.target === t && e.tick >= lo && e.tick < hi).length,
      run: (until) => {
        while (sim.tickCount < until) for (const e of sim.tick()) if (e.kind === 'fire') fires.push({ tick: e.tick, shooter: e.shooter, target: e.target });
      },
    };
  }
  /** Both cells have the team identified and are firing by tick 60. */
  const ORDER_AT = 80;
  /** The clock runs on ticks 82..280 (200 ticks; the team is stopped on the order's tick and counts from the next). */
  const CLOCK_FROM = ORDER_AT + 2;
  const CLOCK_TO = ORDER_AT + 200;

  // Mutations: the rule dropped (the cell inside keeps firing); the rule widened to every enemy (the cell outside stops).
  it('before the order both fire; on the clock only the cell outside does; the charge then fires', () => {
    const w = watched();
    w.run(ORDER_AT);
    expect(w.shots(w.inside, 40, ORDER_AT)).toBeGreaterThan(10);
    expect(w.shots(w.outside, 40, ORDER_AT)).toBeGreaterThan(10);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.house, mode: 'breach' });
    w.run(CLOCK_TO);
    expect(w.sim.state.demoTarget[w.team]).toBe(w.house);
    expect(w.shots(w.inside, CLOCK_FROM, CLOCK_TO)).toBe(0);
    expect(w.shots(w.outside, CLOCK_FROM, CLOCK_TO)).toBeGreaterThan(50);
  });

  // Mutation: the skip dropped from `projectHit` (the panel offers a shot the men inside would not take).
  // The team starts 5.1 tiles west of its usual place and walks for 85 ticks: all that way its `demoTarget` is -1, which is
  // also what a man in the open has for a building. The rule is about a shooter IN a building.
  // Mutations: the `garrisonedIn[shooter] >= 0` term dropped from `engageable` (every enemy in the open holds fire on a
  // team walking to a breach), and from `projectHit` (the panel offers no shot).
  it('a team still walking to its breach is fired on from the open, and the projection offers the shot', () => {
    const w = watched([3.5, 7]);
    w.run(ORDER_AT);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.house, mode: 'breach' });
    w.run(ORDER_AT + 60);
    expect(w.sim.state.moving[w.team]).toBe(1);
    expect(w.sim.state.demoTarget[w.team]).toBe(-1);
    expect(w.shots(w.outside, ORDER_AT + 2, ORDER_AT + 60)).toBeGreaterThan(10);
    expect(w.sim.projectHit(w.outside, w.team).kind).toBe('shot');
  });

  it('the hit projection says the same: no shot from inside on the clock, a shot before it and from outside', () => {
    const w = watched();
    w.run(ORDER_AT);
    expect(w.sim.projectHit(w.inside, w.team).kind).toBe('shot');
    w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.house, mode: 'breach' });
    w.run(ORDER_AT + 100);
    expect(w.sim.projectHit(w.inside, w.team).kind).toBe('noSolution');
    expect(w.sim.projectHit(w.outside, w.team).kind).toBe('shot');
  });

  // Mutation: the rule keyed on the order alone, not on the running clock.
  it('a pinned team is not working, and the men inside fire on it again', () => {
    const w = watched();
    w.run(ORDER_AT);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.house, mode: 'breach' });
    w.run(ORDER_AT + 40);
    expect(w.shots(w.inside, CLOCK_FROM, ORDER_AT + 40)).toBe(0);
    for (let k = 0; k < 40; k++) {
      w.sim.debugSuppress(w.team, fx.from(1));
      w.run(w.sim.tickCount + 1);
    }
    expect(w.shots(w.inside, ORDER_AT + 42, ORDER_AT + 80)).toBeGreaterThan(5);
  });

  // Mutation: the mode term dropped from the rule (any unit on a charge clock at that wall is then protected).
  it('a plain demolition gives no dead ground: the men inside fire on the demolisher all through its clock', () => {
    const w = watched();
    const slow = w.sim.addUnitType({ ...SLOW_TEAM, id: 't_slow_sappers', abilities: ['demolish'], demolition_time_s: 10 });
    const sappers = w.sim.spawn(slow, 0, fx.from(8.6), fx.from(6.2));
    const at: number[] = [];
    // The team's breach order is taken and then halted, so the world has had a breach (the rule is live from the first one).
    w.run(ORDER_AT - 10);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.house, mode: 'breach' });
    w.run(ORDER_AT);
    w.sim.queueCommand({ kind: 'halt', ids: [w.team] });
    w.sim.queueCommand({ kind: 'demolish', ids: [sappers], structure: w.house });
    while (w.sim.tickCount < CLOCK_TO) for (const e of w.sim.tick()) if (e.kind === 'fire' && e.shooter === w.inside && e.target === sappers) at.push(e.tick);
    expect(w.sim.state.demoTarget[sappers]).toBe(w.house);
    expect(w.sim.structures.alive[w.house]).toBe(1);
    // The cell inside has two targets in range; it fires on the sappers through the clock (it stops for nobody).
    expect(at.filter((t) => t >= CLOCK_FROM).length + w.shots(w.inside, CLOCK_FROM, CLOCK_TO)).toBeGreaterThan(50);
    expect(at.filter((t) => t >= CLOCK_FROM).length).toBeGreaterThan(5);
  });

  // Mutation: every garrisoned man held from firing once any breach was ordered.
  it('a squad beside the team that is not breaching is fired on from inside throughout', () => {
    const w = watched();
    const squadType = w.sim.addUnitType({ ...SLOW_TEAM, id: 't_bystander', abilities: [] });
    const squad = w.sim.spawn(squadType, 0, fx.from(8.6), fx.from(6.2));
    const hits: number[] = [];
    w.run(ORDER_AT);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.house, mode: 'breach' });
    while (w.sim.tickCount < CLOCK_TO) for (const e of w.sim.tick()) if (e.kind === 'fire' && e.shooter === w.inside && e.target === squad) hits.push(e.tick);
    expect(hits.filter((t) => t >= CLOCK_FROM).length).toBeGreaterThan(50);
  });
});

// --------------------------------------------------------------------------------------------------- a fire order (2.1)

/** A breach team with a rifle, and a demolisher with one: `attack` is refused for an unarmed unit, so these carry a weapon. */
const ARMED_TEAM: UnitTypeJson = { ...BODY, id: 't_armed_team', abilities: ['breach', 'garrison'], breach_time_s: 10, weapons: [GUN] };
const ARMED_SAPPERS: UnitTypeJson = { ...BODY, id: 't_armed_sappers', role: 'engineer', abilities: ['demolish', 'breach'], demolition_time_s: 1, breach_time_s: 2, weapons: [GUN] };
/** The same squad on a 10 s breach clock, so a fire order can reach it mid-clock after its side has identified a target. */
const ARMED_SAPPERS_SLOW: UnitTypeJson = { ...ARMED_SAPPERS, id: 't_armed_sappers_slow', breach_time_s: 10 };
/** The slow squad with a rifle that reaches 2 tiles: the man in the open, 3.1 tiles south, is seen and out of range. */
const SHORT_SAPPERS: UnitTypeJson = { ...ARMED_SAPPERS_SLOW, id: 't_short_sappers', weapons: [{ ...GUN, id: 't_short_rifle', range_tiles: 2 }] };

describe('a fire order on a team that is breaching, or has breached (design 2.1, and section 8, trap 2)', () => {
  /** The house with one unarmed man inside, the team at the wall, and one unarmed man of side 1 in the open 4 tiles south
   *  of the team: in sight, so the team's side has him identified long before the order. `far` is a second man the team
   *  never sees (the far corner, behind the house): an `attack` on him is refused. `second` adds an empty house south-west. */
  function fireWorld(teamType: UnitTypeJson, second = false): {
    sim: Sim; house: number; other: number; team: number; seen: number; far: number; events: SimEvent[]; run: (until: number) => void;
    priv: { demoMode: Uint8Array; demolishOrder: Int32Array; demoTicks: Int32Array; focusTarget: Int32Array };
  } {
    const sim = new Sim({ seed: 13, width: W, height: H, capacity: 16, breach: true });
    const cell = sim.addUnitType(CELL);
    const type = sim.addUnitType(teamType);
    const houseType = sim.addStructureType(HOUSE);
    const house = rect(sim, houseType, HX, HY);
    // An empty second house, tiles (6..7, 10..11): out of the team's reach where it starts, in it a tile farther south.
    const other = second ? rect(sim, houseType, 6, 10) : -1;
    const inside = sim.spawn(cell, 1, fx.from(12.5), fx.from(6.5));
    sim.queueCommand({ kind: 'garrison', ids: [inside], structure: house });
    const seen = sim.spawn(cell, 1, fx.from(8.6), fx.from(11));
    const far = sim.spawn(cell, 1, fx.from(22.5), fx.from(1.5));
    const team = sim.spawn(type, 0, fx.from(8.6), fx.from(7.9));
    const events: SimEvent[] = [];
    return {
      sim, house, other, team, seen, far, events,
      run: (until) => {
        while (sim.tickCount < until) events.push(...sim.tick());
      },
      priv: internals(sim) as unknown as { demoMode: Uint8Array; demolishOrder: Int32Array; demoTicks: Int32Array; focusTarget: Int32Array },
    };
  }
  const IDENTIFIED_BY = 80;

  // Mutation: the clear of `demolishOrder` AND the `breachStops` call both dropped from the `attack` order (the team
  // blows its charge 160 ticks later). Either line alone is covered by the other for a team that stands still:
  // `stepDemolition` ends a breach whose order was cleared, on the same tick, with the same hold. So the call alone has
  // no behavioural witness (run: no test of an outcome goes red without it, the walking squad's included); the
  // structural test above is what holds it in place.
  it('attack, mid-clock: the breach is over, the team has its target, and no charge follows', () => {
    const w = fireWorld(ARMED_TEAM);
    w.run(IDENTIFIED_BY);
    expect(w.sim.canFocus(w.team, w.seen)).toBe(true);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.house, mode: 'breach' });
    w.run(IDENTIFIED_BY + 40);
    expect(w.priv.demoMode[w.team]).toBe(1);
    expect(w.priv.demoTicks[w.team]).toBeGreaterThan(20);
    w.sim.queueCommand({ kind: 'attack', ids: [w.team], target: w.seen });
    w.run(w.sim.tickCount + 1);
    expect(w.priv.focusTarget[w.team]).toBe(w.seen);
    expect(w.priv.demolishOrder[w.team]).toBe(-1);
    expect(w.priv.demoMode[w.team]).toBe(0);
    expect(w.sim.state.demoTarget[w.team]).toBe(-1);
    w.run(w.sim.tickCount + 400);
    expect(w.events.some((e) => e.kind === 'structureBreached')).toBe(false);
    expect(w.sim.structures.alive[w.house]).toBe(1);
  });

  // A refused order changes nothing (the order's own first line): the team keeps its breach and blows it on time.
  // Mutation: the clears moved above the `canFocus` test (a click on a man the side cannot see ends the breach).
  it('a refused attack (a man the side has not identified) leaves the breach running', () => {
    const w = fireWorld(ARMED_TEAM);
    w.run(IDENTIFIED_BY);
    expect(w.sim.canFocus(w.team, w.far)).toBe(false);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.house, mode: 'breach' });
    w.run(IDENTIFIED_BY + 40);
    w.sim.queueCommand({ kind: 'attack', ids: [w.team], target: w.far });
    w.run(w.sim.tickCount + 1);
    expect(w.priv.demoMode[w.team]).toBe(1);
    expect(w.priv.demolishOrder[w.team]).toBe(w.house);
    w.run(IDENTIFIED_BY + 260);
    expect(w.events.filter((e) => e.kind === 'structureBreached').length).toBe(1);
  });

  // The lead's ruling of 23 Dec (GH-3031, question 1): an order to fire stops the breach, and the house stands. A fire
  // order is not an order that sends the squad somewhere, so a demolisher is HELD by it, as `halt` holds it: it shoots
  // from where it stands and levels nothing the player did not order. Before the ruling the squad was released, and in
  // reach of the house it levelled it one demolition time later at the full price: a click on a passing enemy cost a
  // house. The case a player can reach with the shipped demo squad (sim-guard ran it on `demo_squad`) is the first one:
  // a fire order DURING the clock.
  // The ruling reaches a squad that was ordered to breach, and no further: a demolisher that never took a breach order
  // and stands beside a house levels it by today's rule, whatever it is shooting at.
  // Mutation: `breachStops` put back to `breachOrderEnds` in the `attack` order (mode 0, and the house is down 80
  // ticks later); `breachStops` dropped from it (`stepDemolition`'s own end of the breach holds the squad all the same,
  // so this one survives here: the structural test above is its only witness).
  it('attack, mid-clock, on a demolisher: the breach is over, the squad is held, and the house stands', () => {
    const w = fireWorld(ARMED_SAPPERS_SLOW);
    w.run(ORDER);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.house, mode: 'breach' });
    w.run(IDENTIFIED_BY + 20);
    expect(w.priv.demoMode[w.team]).toBe(1);
    expect(w.sim.structures.alive[w.house]).toBe(1);
    expect(w.sim.canFocus(w.team, w.seen)).toBe(true);
    w.sim.queueCommand({ kind: 'attack', ids: [w.team], target: w.seen });
    w.run(w.sim.tickCount + 1);
    expect(w.priv.focusTarget[w.team]).toBe(w.seen);
    expect(w.priv.demolishOrder[w.team]).toBe(-1);
    expect(w.priv.demoMode[w.team]).toBe(2);
    // One demolition time is 20 ticks for this squad: 400 ticks is twenty of them, and the breach clock (200) twice over.
    w.run(w.sim.tickCount + 400);
    expect(w.events.some((e) => e.kind === 'structureBreached')).toBe(false);
    expect(w.events.some((e) => e.kind === 'structureDestroyed')).toBe(false);
    expect(w.sim.structures.alive[w.house]).toBe(1);
    expect(w.priv.demoMode[w.team]).toBe(2);
  });

  // The second line of the same ruling: a squad standing at the house it breached is held, and a fire order leaves it
  // held. Before the ruling `attack` released the hold as a move does, and the squad, which does not have to walk (its
  // target is in range), levelled the house it had just breached.
  // Mutation: `breachStops` put back to `breachOrderEnds` in the `attack` order (the hold is released: mode 0, and the
  // house is down 80 ticks later).
  it('attack on a demolisher held after its breach leaves it held, and the house stands', () => {
    const w = fireWorld(ARMED_SAPPERS);
    // Ordered on tick 5: a demolisher left in reach any longer would level the house by today's rule before the order.
    w.run(ORDER);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.house, mode: 'breach' });
    w.run(FIRES + 1);
    expect(w.events.filter((e) => e.kind === 'structureBreached').length).toBe(1);
    expect(w.priv.demoMode[w.team]).toBe(2);
    w.run(FIRES + 300);
    expect(w.sim.structures.alive[w.house]).toBe(1);
    expect(w.sim.canFocus(w.team, w.seen)).toBe(true);
    w.sim.queueCommand({ kind: 'attack', ids: [w.team], target: w.seen });
    w.run(w.sim.tickCount + 1);
    expect(w.priv.focusTarget[w.team]).toBe(w.seen);
    expect(w.priv.demoMode[w.team]).toBe(2);
    w.run(w.sim.tickCount + 400);
    expect(w.events.some((e) => e.kind === 'structureDestroyed')).toBe(false);
    expect(w.sim.structures.alive[w.house]).toBe(1);
  });

  // A target OUT of range: the squad walks to it, held from the tick the order lands and all the way. It stops to shoot
  // about a tile south, out of reach of the house it was breaching and IN reach of a second, empty one, and levels
  // neither. A move releases it, and then the second house falls: the positive control that it stood in reach all along.
  // Mutation: `breachStops` put back to `breachOrderEnds` in the `attack` order (it walks released, mode 0, and the
  // second house is down a second after it stops). NOT a witness for the call being dropped: that was run, and this
  // test stays green, because `stepDemolition` sets the same hold on the order's own tick.
  it('attack on a target out of range: the squad walks to it held, and levels nothing where it stops', () => {
    const w = fireWorld(SHORT_SAPPERS, true);
    w.run(ORDER);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.house, mode: 'breach' });
    w.run(IDENTIFIED_BY + 20);
    expect(w.priv.demoMode[w.team]).toBe(1);
    expect(w.sim.canFocus(w.team, w.seen)).toBe(true);
    const y0 = w.sim.state.posY[w.team];
    w.sim.queueCommand({ kind: 'attack', ids: [w.team], target: w.seen });
    // The first tick on which it has left its place (a few at most).
    const limit = w.sim.tickCount + 10;
    while (w.sim.state.posY[w.team] === y0 && w.sim.tickCount < limit) w.run(w.sim.tickCount + 1);
    expect(w.sim.state.posY[w.team]).toBeGreaterThan(y0);
    expect(w.priv.demoMode[w.team]).toBe(2);
    expect(w.priv.demolishOrder[w.team]).toBe(-1);
    w.run(w.sim.tickCount + 400);
    // It walked south toward him and stopped short: a tile or so from where it stood.
    expect(w.sim.state.posY[w.team]).toBeGreaterThan(y0 + fx.from(0.5));
    expect(w.sim.state.posY[w.team]).toBeLessThan(fx.from(9.6));
    expect(w.priv.demoMode[w.team]).toBe(2);
    expect(w.events.some((e) => e.kind === 'structureBreached')).toBe(false);
    expect(w.events.some((e) => e.kind === 'structureDestroyed')).toBe(false);
    expect(w.sim.structures.alive[w.house]).toBe(1);
    expect(w.sim.structures.alive[w.other]).toBe(1);
    // The positive control. A step of a fifth of a tile releases it, and it levels the house it stands beside (a 1 s charge).
    w.sim.queueCommand({ kind: 'move', ids: [w.team], x: fx.from(8.6), y: fx.from(9.2) });
    w.run(w.sim.tickCount + 1);
    expect(w.priv.demoMode[w.team]).toBe(0);
    w.run(w.sim.tickCount + 120);
    expect(w.sim.structures.alive[w.other]).toBe(0);
    expect(w.sim.structures.alive[w.house]).toBe(1);
  });

  // The hold a fire order leaves is the same hold: an order that sends the squad somewhere still releases it. Sent a
  // step along the wall, the squad is today's demolisher again and levels the house it stands at (a 1 s charge).
  // Mutation: the `move` order's `breachOrderEnds` dropped (the hold outlives the move, and the house stands).
  it('a move after the fire order releases the squad, as it does after a halt', () => {
    const w = fireWorld(ARMED_SAPPERS_SLOW);
    w.run(ORDER);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.team], structure: w.house, mode: 'breach' });
    w.run(IDENTIFIED_BY + 20);
    w.sim.queueCommand({ kind: 'attack', ids: [w.team], target: w.seen });
    w.run(w.sim.tickCount + 100);
    expect(w.priv.demoMode[w.team]).toBe(2);
    expect(w.sim.structures.alive[w.house]).toBe(1);
    w.sim.queueCommand({ kind: 'move', ids: [w.team], x: fx.from(8.6), y: fx.from(7.7) });
    w.run(w.sim.tickCount + 1);
    expect(w.priv.demoMode[w.team]).toBe(0);
    w.run(w.sim.tickCount + 120);
    expect(w.sim.structures.alive[w.house]).toBe(0);
  });
});

// ------------------------------------------------------------------------------------- the hash and the snapshot (section 6)

describe('the breach columns in the hash and the snapshot (design section 6)', () => {
  const priv = (sim: Sim): { demoMode: Uint8Array; breachLive: boolean; count: number } => internals(sim) as unknown as { demoMode: Uint8Array; breachLive: boolean; count: number };

  // Mutation: `demoMode` left out of the fold.
  it('two worlds that differ only in demoMode hash differently, once a breach order was taken', () => {
    const a = field();
    const b = field();
    for (const f of [a, b]) {
      f.run(ORDER);
      f.breach();
      f.run(ORDER + 11);
    }
    expect(a.sim.hash()).toBe(b.sim.hash());
    priv(b.sim).demoMode[b.cells[0]] = 2;
    expect(a.sim.hash()).not.toBe(b.sim.hash());
  });

  // Mutation: the fold made unconditional (the column then reaches the hash of a world that never took the order).
  it('with no breach order taken the column is outside the hash', () => {
    const a = field();
    const b = field();
    a.run(ORDER);
    b.run(ORDER);
    priv(b.sim).demoMode[b.team] = 2;
    expect(a.sim.hash()).toBe(b.sim.hash());
  });

  // Mutation: the `demoMode` row dropped from the schema (the restored team is on no breach, and nothing fires).
  it('a save made mid-charge resumes to the same run', () => {
    const whole = breachWorld();
    runBreachWorld(whole, BREACH_WORLD_TICKS);
    // Before the order, walking, mid-clock, the tick before the charge, the tick after, and with the team inside.
    for (const cut of [BREACH_WORLD_ORDER_TICK - 1, 60, 100, CHARGE - 1, CHARGE + 1, 200]) {
      const src = breachWorld();
      runBreachWorld(src, cut);
      const bytes = encodeSim(src.sim, {});
      const dst = breachWorld();
      restoreSim(dst.sim, bytes);
      expect(dst.sim.hash(), `cut ${cut}`).toBe(src.sim.hash());
      runBreachWorld(dst, BREACH_WORLD_TICKS - cut);
      expect(dst.sim.hash(), `cut ${cut}, run on`).toBe(whole.sim.hash());
    }
  });

  it('the breach world: who breaches what, and when', () => {
    const w = breachWorld();
    const seen: [number, string, number, number][] = [];
    for (let t = 0; t < BREACH_WORLD_TICKS; t++) {
      w.drive(t);
      for (const e of w.sim.tick()) {
        if (e.kind === 'structureBreached' || e.kind === 'structureDestroyed') seen.push([e.tick, e.kind, e.structure, e.by]);
      }
    }
    expect(seen).toEqual([
      [CHARGE, 'structureBreached', w.house, w.team],
      [WALL_DOWN, 'structureDestroyed', w.wall, w.sappers],
    ]);
    expect(w.sim.state.garrisonedIn[w.team]).toBe(w.house);
    expect(priv(w.sim).demoMode[w.sappers]).toBe(2);
    expect(w.sim.structures.alive[w.house]).toBe(1);
  });

  // Mutations: each restore check deleted (four).
  it('restore refuses a mode that is no mode, a mode with breachLive false, one past the unit count, and a breach in a world built without the option', () => {
    const mid = (): ReturnType<typeof breachWorld> => {
      const w = breachWorld();
      runBreachWorld(w, 100);
      return w;
    };
    expect(() => restoreSim(breachWorld().sim, encodeSim(mid().sim, {}))).not.toThrow();
    const cases: [string, (c: { demoMode: Uint8Array; breachLive: boolean }, w: ReturnType<typeof breachWorld>) => void, RegExp][] = [
      ['no mode', (c, w) => (c.demoMode[w.team] = 3), /demolition mode 3 is not 0, 1 or 2/],
      ['a mode with the latch down', (c) => (c.breachLive = false), /demolition mode 1 with breachLive false/],
      // Slot 9 holds no unit (the world spawns three).
      ['a mode past the unit count', (c) => (c.demoMode[9] = 1), /unit 9: a demolition mode past the unit count/],
    ];
    for (const [name, poke, msg] of cases) {
      const g = mid();
      poke(internals(g.sim) as unknown as { demoMode: Uint8Array; breachLive: boolean }, g);
      const bad = encodeSim(g.sim, {});
      expect(() => restoreSim(breachWorld().sim, bad), name).toThrow(SnapshotRefused);
      expect(() => restoreSim(breachWorld().sim, bad), name).toThrow(msg);
    }
    // The same field with and without the option: a snapshot holding a breach is refused by the world that cannot take one.
    const open = field();
    open.run(ORDER);
    open.breach();
    open.run(ORDER + 11);
    const closed = field({ breach: false });
    expect(() => restoreSim(closed.sim, encodeSim(open.sim, {}))).toThrow(/holds a breach, this world does not take the order/);
    expect(() => restoreSim(field().sim, encodeSim(open.sim, {}))).not.toThrow();
  });

  // Mutation: `mode` dropped from the command's snapshot fields (the restored order is a plain demolition).
  it('a breach order still in the queue survives the snapshot as a breach', () => {
    const src = field({ team: SAPPERS });
    src.run(ORDER);
    src.breach();
    const dst = field({ team: SAPPERS });
    dst.run(ORDER);
    restoreSim(dst.sim, encodeSim(src.sim, {}));
    dst.run(FIRES + 1);
    expect(breached(dst)).toEqual([[FIRES, dst.house, dst.team]]);
    expect(dst.sim.structures.alive[dst.house]).toBe(1);
  });
});

// Literals, read off the breach world (`breach-world.test-helper.ts`): the team is stopped in reach at tick 85, counts its 40
// ticks from 86 and fires at 125; the sappers bring the wall's tile down at 153.
/** The walk test: the team out of reach at (4.5, 7) is stopped at tick 79 and its clock starts on 80. */
const WALK_CLOCK_FROM = 80;
const CHARGE = 125;
const WALL_DOWN = 153;
