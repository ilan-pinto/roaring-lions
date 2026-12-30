import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { internals } from './snapshot';
import type { StructureTypeJson } from './structures';

// GH-3250: the two places that end a breach and were held by the source text alone (`player-breach.test.ts`, "every order that
// clears a demolition order also ends a breach"): the ordered repair (GH-10, `beginRepair`) and a surrender (GH-18,
// `trySurrender`). Each is played here from the breach order to its end, by orders and ticks only.
//
// What each line really does, as the play shows it:
// - The repair order reaches a squad whose breach is UNDER WAY (at the wall, the clock running). Its line ends the breach on
//   the tick of the order and HOLDS the squad (mode 2), through the job and after it (GH-3290, `repairHolds`: a player who
//   asked for a repair did not ask for a house to fall). Before GH-3290 the order released the squad (mode 0), as an order
//   that sends a unit somewhere does.
// - A man can only surrender once he has routed, and the rout has already ended his breach and HELD him (`startRout`). So the
//   surrender never meets a breach under way: what its line ends is the hold the breach left, the last of the breach's state
//   on him. Only side 1 surrenders, and never from inside a building, so the squad that breaches here is side 1 and the house
//   is side 0's.

const SENSORS = { optics: 1, sight_tiles: 8, signature: 0.6 };
const SOFT = { hp: 6000, armor: { front: 10, side: 10, rear: 10 } };

/** The men who hold the house. Unarmed: what is read here is the breach's end, not a fight. */
const HOLDERS: UnitTypeJson = {
  id: 'be_holders',
  role: 'infantry',
  hull: SOFT,
  mobility: { speed_tiles_s: 1.2 },
  sensors: SENSORS,
  abilities: ['garrison'],
  weapons: [],
};
/** The squad: a demolisher that breaches (so a breach's end either holds it or releases it) and can repair a hull. A 6 s
 *  breach clock, so "under way" lasts long enough to be read and interrupted. */
const SQUAD: UnitTypeJson = {
  id: 'be_squad',
  role: 'engineer',
  hull: SOFT,
  mobility: { speed_tiles_s: 1.2 },
  sensors: SENSORS,
  abilities: ['demolish', 'breach', 'repair'],
  demolition_time_s: 2,
  breach_time_s: 6,
  repair: { component_s: 2, hp_per_s: 0.05, hp_cap: 0.85 },
  weapons: [],
};
/** The squad's own stuck hull, well away from the house, so that nothing the squad does beside it could reach the house. */
const HULL: UnitTypeJson = {
  id: 'be_hull',
  role: 'mbt',
  hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: 1.03, half_width_tiles: 0.57, centre_along_tiles: -0.22 } },
  sensors: SENSORS,
  weapons: [],
};
/** Side 0's rifle team in the open: the fire that breaks the squad. */
const GUNNERS: UnitTypeJson = {
  id: 'be_gunners',
  role: 'infantry',
  hull: SOFT,
  mobility: { speed_tiles_s: 1.2 },
  sensors: SENSORS,
  weapons: [{ id: 'be_rifle', type: 'small_arms', range_tiles: 8, accuracy: 0.6, penetration: 8, damage: 15, suppression: 50, rof_per_min: 300 }],
};
/** Side 0's man with no weapon: he walks up to a broken squad without firing a round. */
const CAPTOR: UnitTypeJson = { ...GUNNERS, id: 'be_captor', weapons: [] };

const HOUSE: StructureTypeJson = { id: 'be_house', hp_per_tile: 100, garrison_slots: 4, rubble_cover: 1, roe_penalty: 6 };

const ORDER = 20;
const BREACH_TICKS = 6 * 20;

interface Priv {
  demoMode: Uint8Array;
  demolishOrder: Int32Array;
  demoTicks: Uint16Array | Int32Array;
  demoTarget: Int32Array;
  garrisonedIn: Int32Array;
}
const priv = (sim: Sim): Priv => internals(sim) as unknown as Priv;
/** [order, mode, clock, target] of unit `id`'s demolition. Mode 0 none, 1 breach, 2 held after a breach. */
const breachOf = (sim: Sim, id: number): number[] => {
  const p = priv(sim);
  return [p.demolishOrder[id], p.demoMode[id], p.demoTicks[id], p.demoTarget[id]];
};

interface World {
  sim: Sim;
  types: Record<string, number>;
  house: number;
  holders: number;
  squad: number;
  events: SimEvent[];
  /** Run to tick `t`, keeping every event. */
  run(t: number): void;
}

/** A 30 x 16 field built with the breach open. A 2 x 2 house on tiles (10..11, 6..7), held from the first ticks by `holderSide`'s
 *  men, who walk in from the east. The other side's squad stands 4 tiles west of it and is ordered to breach it at tick 20. */
function world(holderSide: 0 | 1): World {
  const sim = new Sim({ seed: 0x3250, width: 30, height: 16, capacity: 16, breach: true });
  const types: Record<string, number> = {};
  for (const t of [HOLDERS, SQUAD, HULL, GUNNERS, CAPTOR]) types[t.id] = sim.addUnitType(t);
  const houseType = sim.addStructureType(HOUSE);
  const w = sim.width;
  const house = sim.addStructure(houseType, [6 * w + 10, 6 * w + 11, 7 * w + 10, 7 * w + 11]);
  const holders = sim.spawn(types[HOLDERS.id], holderSide, fx.from(12.5), fx.from(6.5));
  const squad = sim.spawn(types[SQUAD.id], holderSide === 1 ? 0 : 1, fx.from(5.5), fx.from(6.6));
  const events: SimEvent[] = [];
  const run = (t: number): void => {
    while (sim.tickCount < t) {
      if (sim.tickCount === 0) sim.queueCommand({ kind: 'garrison', ids: [holders], structure: house });
      if (sim.tickCount === ORDER) sim.queueCommand({ kind: 'demolish', ids: [squad], structure: house, mode: 'breach' });
      events.push(...sim.tick());
    }
  };
  return { sim, types, house, holders, squad, events, run };
}

/** Run until the squad's breach clock is running on the house (it stands at the wall), a few ticks in. */
function underWay(w: World): void {
  for (let t = 0; t < 400 && !(priv(w.sim).demoTarget[w.squad] === w.house && priv(w.sim).demoTicks[w.squad] >= 10); t++) w.run(w.sim.tickCount + 1);
  expect(breachOf(w.sim, w.squad).slice(0, 2), 'the breach is under way: ordered on the house, in breach mode').toEqual([w.house, 1]);
  expect(priv(w.sim).demoTicks[w.squad]).toBeGreaterThanOrEqual(10);
  expect(priv(w.sim).demoTicks[w.squad]).toBeLessThan(BREACH_TICKS / 2);
  expect(priv(w.sim).garrisonedIn[w.holders], 'the men are inside').toBe(w.house);
}

const kinds = (w: World, kind: SimEvent['kind']): SimEvent[] => w.events.filter((e) => e.kind === kind);

/** Unit `id`'s distance to the house in tiles, by the sim's own measure of demolition reach: to the nearest of its tile centres
 *  (`structDistSq`). A demolisher sets a charge from 2 tiles or closer (`DEMO_RANGE_SQ`). */
const tilesFromHouse = (sim: Sim, id: number): number => {
  const x = fx.toNumber(sim.state.posX[id]);
  const y = fx.toNumber(sim.state.posY[id]);
  return Math.min(...[10.5, 11.5].flatMap((tx) => [6.5, 7.5].map((ty) => Math.hypot(tx - x, ty - y))));
};
const DEMO_REACH_TILES = 2;

// The control for both tests below: the same two worlds with nothing to end the breach. It shows that "the house is never cut"
// further down is the ending's doing, and not a breach that would never have fired.
describe('GH-3250 control: left alone, the same breach fires', () => {
  for (const holderSide of [1, 0] as const) {
    it(`the side-${holderSide === 1 ? 0 : 1} squad's charge fires within its clock, once, and the holders are put out`, () => {
      const w = world(holderSide);
      underWay(w);
      const from = w.sim.tickCount;
      w.run(from + 2 * BREACH_TICKS);
      const cut = kinds(w, 'structureBreached').map((e) => (e.kind === 'structureBreached' ? [e.structure, e.by] : []));
      expect(cut).toEqual([[w.house, w.squad]]);
      expect(kinds(w, 'structureBreached')[0].tick).toBeLessThanOrEqual(from + BREACH_TICKS);
      // A breach cuts a way in and leaves the building standing; the men inside are put out of it.
      expect(w.sim.structures.alive[w.house]).toBe(1);
      expect(priv(w.sim).garrisonedIn[w.holders]).toBe(-1);
    });
  }
});

describe('GH-3250: an ordered repair ends a breach that is under way', () => {
  // Mutation: `this.repairHolds(id)` dropped from `beginRepair` (GH-3290 put it where `breachOrderEnds(id)` was). The order
  // still clears the designation, but the squad keeps its breach on the walk to the hull: mode 1, its clock and its target on
  // the tick of the order, which is where this goes red. Two more go red on the same line: the order releasing the squad as
  // it did before GH-3290 (mode 0), and `repairHolds` ending the breach without writing the hold (mode 0).
  // What the LAST line can no longer tell: with the order's line dropped, the demolition step ends the breach where the squad
  // next stands still, and that also leaves it held (mode 2). Before GH-3290 the order released (mode 0) and the last line
  // told the two apart; now only the tick of the order does.
  it('the breach ends on the tick of the order and the squad is held, nothing is cut later, and the squad does the repair', () => {
    const w = world(1);
    const { sim, squad, house, holders } = w;
    // The squad's own hull, stuck and at 30%, 6 tiles south of the house.
    const hull = sim.spawn(w.types[HULL.id], 0, fx.from(6.5), fx.from(13.5), 0);
    sim.state.mobilityKilled[hull] = 1;
    sim.state.hp[hull] = fx.fromInt(900);
    underWay(w);
    const orderedAt = sim.tickCount;
    expect(sim.canRepairHull(squad, hull), 'the repair order is one the sim takes').toBe(true);
    sim.queueCommand({ kind: 'repair', ids: [squad], target: hull });
    w.run(orderedAt + 1);
    // The breach is over on that tick: no designation, no clock, no target. Mode 2, not 1: held off the automatic demolition
    // by the repair order (GH-3290), and no longer breaching.
    expect(breachOf(sim, squad)).toEqual([-1, 2, 0, -1]);
    expect(sim.repairTargetOf(squad)).toBe(hull);
    // Nothing is cut later: over the window in which the control's charge fires, the house stands whole with its men inside.
    // (This part cannot tell the order's line from its absence: the order clears the designation itself, so no charge can fire
    // either way. What the line decides is the read above: the breach over on the tick of the order, or still under way.)
    w.run(orderedAt + 2 * BREACH_TICKS);
    expect(kinds(w, 'structureBreached')).toEqual([]);
    expect(kinds(w, 'structureDestroyed')).toEqual([]);
    expect([sim.structures.alive[house], priv(sim).garrisonedIn[holders]]).toEqual([1, house]);
    // And the squad does the repair: the hull's gear first, then the job to its end.
    for (let t = 0; t < 3000 && !kinds(w, 'repaired').some((e) => e.kind === 'repaired' && e.step === 'done'); t++) w.run(sim.tickCount + 1);
    const repaired = kinds(w, 'repaired').map((e) => (e.kind === 'repaired' ? [e.entity, e.by, e.step] : []));
    expect(repaired[0]).toEqual([hull, squad, 'gear']);
    expect(repaired[repaired.length - 1]).toEqual([hull, squad, 'done']);
    expect(sim.state.mobilityKilled[hull]).toBe(0);
    // To the end: the house was never cut, and the squad is still held after the job (GH-3290: until an order sends it somewhere).
    expect(kinds(w, 'structureBreached')).toEqual([]);
    expect(kinds(w, 'structureDestroyed')).toEqual([]);
    expect([sim.structures.alive[house], priv(sim).garrisonedIn[holders]]).toEqual([1, house]);
    expect(breachOf(sim, squad)).toEqual([-1, 2, 0, -1]);
  });
});

describe('GH-3250: a squad that breaks and surrenders while it breaches', () => {
  // Mutation: `this.breachOrderEnds(i)` dropped from `trySurrender`. The prisoner keeps the hold his breach left (mode 2).
  it('the rout ends the breach and holds the squad; the surrender ends the hold; the house is never cut', () => {
    const w = world(0);
    const { sim, squad, house, holders } = w;
    sim.enableSurrender();
    underWay(w);
    // Side 0's rifle team comes up from the south-west and fires on the squad at the wall.
    const gunners = sim.spawn(w.types[GUNNERS.id], 0, fx.from(5.5), fx.from(11.5));
    let routedAt = -1;
    for (let t = 0; t < 400 && routedAt < 0; t++) {
      w.run(sim.tickCount + 1);
      if (w.events.some((e) => e.kind === 'routed' && e.entity === squad)) routedAt = sim.tickCount;
    }
    expect(routedAt, 'the squad broke under the fire').toBeGreaterThan(0);
    // The rout ended the breach, and the demolisher is held: it sets no charge on its own if it rallies beside the house.
    expect(breachOf(sim, squad)).toEqual([-1, 2, 0, -1]);
    expect(sim.state.prisoner[squad]).toBe(0);
    // The fire stops (the probe CLAUDE.md names), and an unarmed man walks up to the broken squad.
    sim.debugKill(gunners);
    const captor = sim.spawn(w.types[CAPTOR.id], 0, fx.from(5.5), fx.from(11.5));
    let surrenderedAt = -1;
    for (let t = 0; t < 1200 && surrenderedAt < 0; t++) {
      if (t % 10 === 0) sim.queueCommand({ kind: 'move', ids: [captor], x: sim.state.posX[squad], y: sim.state.posY[squad] });
      w.run(sim.tickCount + 1);
      const s = w.events.find((e) => e.kind === 'surrendered');
      if (s !== undefined && s.kind === 'surrendered') {
        expect([s.entity, s.by]).toEqual([squad, captor]);
        surrenderedAt = s.tick;
      }
    }
    expect(surrenderedAt, 'the squad gave up').toBeGreaterThan(routedAt);
    expect(sim.isPrisoner(squad)).toBe(true);
    // The surrender ended what the breach left on him: no designation, no hold, no clock, no target.
    expect(breachOf(sim, squad)).toEqual([-1, 0, 0, -1]);
    // To the end of his time on the board (he is sent to the rear inside this run): no breach charge fired, by the rout's doing,
    // as the control shows it would have.
    //
    // The house also still stands, but that part is weaker than it reads, and says so here on purpose. The squad fled the fire
    // before it gave up and lies OUT of demolition reach (asserted below). A prisoner who is a demolisher and lies within reach
    // sets a charge of his own once he is no longer pinned, because the demolition step does not ask whether a unit is a
    // prisoner, and the release above is what frees him to: that is a sim fault found while writing this test, GH-3255, and not
    // this test's to fix. Until it is fixed, "the house is never cut" cannot be asserted with the prisoner within reach; the fix
    // brings that test with it.
    expect(tilesFromHouse(sim, squad), 'the prisoner lies out of demolition reach (see above)').toBeGreaterThan(DEMO_REACH_TILES);
    w.run(sim.tickCount + 2 * BREACH_TICKS);
    expect(kinds(w, 'prisonerTaken').map((e) => (e.kind === 'prisonerTaken' ? e.entity : -1))).toEqual([squad]);
    expect(kinds(w, 'structureBreached')).toEqual([]);
    expect(kinds(w, 'structureDestroyed')).toEqual([]);
    expect([sim.structures.alive[house], priv(sim).garrisonedIn[holders]]).toEqual([1, house]);
  });
});
