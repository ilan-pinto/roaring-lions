import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, TICKS_PER_SECOND, type SimEvent, type UnitTypeJson } from './sim';
import { internals } from './snapshot';
import type { StructureTypeJson } from './structures';

// GH-3255: a prisoner does no work. The fault this file was written for: a demolisher sets a charge wherever it merely
// holds still beside a house (`stepDemolition`'s automatic branch, no order needed), a prisoner holds still, and the
// step never asked whether the man was a prisoner. So a sapper who gave up within reach of a house levelled it as soon
// as he was no longer pinned, a prisoner all the while.
//
// The layout is `surrender.test.ts`'s: the side-1 unit is BLIND (sight 1), so it knows of no threat and, broken by
// `debugSuppress` (a shock with no source), holds where it stands instead of fleeing. Side 0 is told where he is every
// tick. The captor walks up to take the surrender and then walks AWAY: a prisoner is sent to the rear only after a
// guard has stood by him for 10 s (`PRISONER_PROCESS_TICKS`), so with nobody near he stays on the board, for as long as
// the test wants, with all the time a charge needs.

const S = TICKS_PER_SECOND;
const SOFT = { hp: 6000, armor: { front: 10, side: 10, rear: 10 } };
const BLIND_EYES = { optics: 1, sight_tiles: 1, signature: 0.6 };
const EYES = { optics: 1, sight_tiles: 8, signature: 0.6 };
const DEMO_TICKS = 2 * S;
const BREACH_TICKS = 6 * S;

/** Side 1's sapper: a demolisher on foot, unarmed and blind. It breaches too, and can repair a hull. */
const SAPPER: UnitTypeJson = {
  id: 'pw_sapper',
  role: 'engineer',
  hull: SOFT,
  mobility: { speed_tiles_s: 1.2 },
  sensors: BLIND_EYES,
  abilities: ['demolish', 'breach', 'repair'],
  demolition_time_s: 2,
  breach_time_s: 6,
  repair: { component_s: 30, hp_per_s: 0.05, hp_cap: 0.85 }, // a long step: it cannot finish before he breaks
  weapons: [],
};
/** Side 0's man with no weapon: he walks up to a broken unit without firing a round. */
const CAPTOR: UnitTypeJson = { id: 'pw_captor', role: 'infantry', hull: SOFT, mobility: { speed_tiles_s: 1.2 }, sensors: EYES, weapons: [] };
/** Side 0's men who hold the house in the breach world. Unarmed. */
const HOLDERS: UnitTypeJson = { ...CAPTOR, id: 'pw_holders', abilities: ['garrison'] };
/** The sapper's own side's hull, for the repair. */
const HULL: UnitTypeJson = {
  id: 'pw_hull',
  role: 'mbt',
  hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: 1.03, half_width_tiles: 0.57, centre_along_tiles: -0.22 } },
  sensors: BLIND_EYES,
  weapons: [],
};
/** Side 1's builder: the same blind man with a shovel. */
const BUILDER: UnitTypeJson = { ...SAPPER, id: 'pw_builder', abilities: ['construct'] };
/** A field work side 1 may raise: 2 x 2, 20 s for one builder. */
const WORKS: StructureTypeJson = {
  id: 'pw_works',
  hp_per_tile: 200,
  garrison_slots: 2,
  rubble_cover: 1,
  owner: 1,
  buildable: { cost: { logistics: 250 }, build_time_s: 20, footprint: [2, 2] },
};
const HOUSE: StructureTypeJson = { id: 'pw_house', hp_per_tile: 100, garrison_slots: 4, rubble_cover: 1, roe_penalty: 6 };

interface Priv {
  demoMode: Uint8Array;
  demolishOrder: Int32Array;
  demoTicks: Uint16Array | Int32Array;
  demoTarget: Int32Array;
  garrisonedIn: Int32Array;
  repairBy: Int32Array;
}
const priv = (sim: Sim): Priv => internals(sim) as unknown as Priv;
/** [order, mode, clock, target] of unit `id`'s demolition. */
const demoOf = (sim: Sim, id: number): number[] => {
  const p = priv(sim);
  return [p.demolishOrder[id], p.demoMode[id], p.demoTicks[id], p.demoTarget[id]];
};

interface World {
  sim: Sim;
  types: Record<string, number>;
  house: number;
  sapper: number;
  events: SimEvent[];
  /** Tick `n` times, telling side 0 where the sapper is first, keeping every event. */
  step(n?: number): void;
}

/** A 40 x 16 field. A 2 x 2 house on tiles (19..20, 7..8), empty. Side 1's sapper stands `gap` tiles west of its nearest
 *  tile centre (1.5 by default: within the 2 tiles a charge is set from). */
function world(opts: { surrender?: boolean; breach?: boolean; gap?: number; unit?: UnitTypeJson } = {}): World {
  const sim = new Sim({ seed: 0x3255, width: 40, height: 16, capacity: 16, ...(opts.breach === true ? { breach: true } : {}) });
  const types: Record<string, number> = {};
  for (const t of [SAPPER, BUILDER, CAPTOR, HOLDERS, HULL]) types[t.id] = sim.addUnitType(t);
  if (opts.surrender !== false) sim.enableSurrender();
  const w = sim.width;
  const house = sim.addStructure(sim.addStructureType(HOUSE), [7 * w + 19, 7 * w + 20, 8 * w + 19, 8 * w + 20]);
  const sapper = sim.spawn(types[(opts.unit ?? SAPPER).id], 1, fx.from(19.5 - (opts.gap ?? 1.5)), fx.from(8.5));
  const events: SimEvent[] = [];
  const step = (n = 1): void => {
    for (let k = 0; k < n; k++) {
      if (sim.state.alive[sapper] === 1) sim.identifyTo(0, sapper);
      events.push(...sim.tick());
    }
  };
  return { sim, types, house, sapper, events, step };
}

const of = <K extends SimEvent['kind']>(w: World, kind: K): Extract<SimEvent, { kind: K }>[] =>
  w.events.filter((e): e is Extract<SimEvent, { kind: K }> => e.kind === kind);

/** Break the sapper with a sourceless shock, from the world's first tick (so it never holds still unpinned long enough
 *  to set a charge before it breaks). Returns the tick of the rout. */
function rout(w: World): number {
  for (let t = 0; t < 60 * S; t++) {
    w.sim.debugSuppress(w.sapper, fx.from(2));
    w.step();
    if (of(w, 'routed').some((e) => e.entity === w.sapper)) return w.sim.tickCount;
  }
  throw new Error('never routed');
}

/** The captor walks up from the west to 1.8 tiles short of the sapper, takes the surrender, and walks away again to the
 *  far west, out of guard reach. Returns the captor and the tick of the surrender. */
function taken(w: World): { captor: number; at: number } {
  const x = fx.toNumber(w.sim.state.posX[w.sapper]);
  const captor = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(x - 4.5), fx.from(8.5));
  w.sim.queueCommand({ kind: 'move', ids: [captor], x: fx.from(x - 1.8), y: fx.from(8.5) });
  for (let t = 0; t < 20 * S; t++) {
    w.step();
    const s = of(w, 'surrendered')[0];
    if (s !== undefined) {
      expect([s.entity, s.by]).toEqual([w.sapper, captor]);
      w.sim.queueCommand({ kind: 'move', ids: [captor], x: fx.from(2.5), y: fx.from(8.5) });
      return { captor, at: s.tick };
    }
  }
  throw new Error('never surrendered');
}

/** Run `ticks`, and return how many of them the sapper spent as a prisoner who could have set a charge were he not one:
 *  on the board, not pinned, not pushed about. */
function idleAsPrisoner(w: World, ticks: number): number {
  let free = 0;
  for (let t = 0; t < ticks; t++) {
    w.step();
    const st = w.sim.state;
    if (w.sim.isPrisoner(w.sapper) && st.pinned[w.sapper] === 0 && st.moving[w.sapper] === 0) free++;
  }
  return free;
}

describe('GH-3255 controls: the same sapper, not a prisoner, levels the same house', () => {
  it('never broken: holding still beside the house, it sets its charge in its 2 s', () => {
    const w = world();
    w.step(DEMO_TICKS + 5);
    expect(of(w, 'structureDestroyed').map((e) => [e.structure, e.by])).toEqual([[w.house, w.sapper]]);
    expect(of(w, 'structureDestroyed')[0].tick).toBeLessThanOrEqual(DEMO_TICKS);
    expect(w.sim.structures.alive[w.house]).toBe(0);
  });

  it('broken, with nobody to give up to: it rallies and then levels the house', () => {
    const w = world();
    rout(w);
    w.step(30 * S);
    expect(of(w, 'surrendered')).toEqual([]);
    expect(of(w, 'rallied').map((e) => e.entity)).toEqual([w.sapper]);
    expect(of(w, 'structureDestroyed').map((e) => [e.structure, e.by])).toEqual([[w.house, w.sapper]]);
  });
});

describe('GH-3255: a prisoner sets no charge', () => {
  // Mutation: the prisoner test dropped from `stepDemolition` (dev's code): the house falls 2 s after he is no longer
  // pinned, by his hand, while `isPrisoner` is true.
  it('a sapper who gives up within reach of a house never levels it, however long nobody guards him', () => {
    const w = world();
    rout(w);
    const { captor } = taken(w);
    expect(w.sim.isPrisoner(w.sapper)).toBe(true);
    // Nothing of a charge is on him as he gives up: a broken man is pinned, and a pinned man's count is thrown away.
    expect(demoOf(w.sim, w.sapper)).toEqual([-1, 0, 0, -1]);
    const free = idleAsPrisoner(w, 30 * S);
    // The captor stayed away long enough for the charge, several times over: the prisoner was on the board, unpinned and
    // still, for far longer than the 2 s a charge takes.
    expect(free).toBeGreaterThan(5 * DEMO_TICKS);
    expect(w.sim.isPrisoner(w.sapper), 'still a prisoner, still on the board').toBe(true);
    expect(of(w, 'prisonerTaken')).toEqual([]);
    expect(Math.abs(fx.toNumber(w.sim.state.posX[captor]) - fx.toNumber(w.sim.state.posX[w.sapper]))).toBeGreaterThan(4);
    expect(of(w, 'structureDestroyed')).toEqual([]);
    expect(w.sim.structures.alive[w.house]).toBe(1);
    expect(demoOf(w.sim, w.sapper)).toEqual([-1, 0, 0, -1]);
  });

  it('no count runs on him at any tick: the clock and the target stay clear from the surrender on', () => {
    const w = world();
    rout(w);
    taken(w);
    let unpinned = 0;
    for (let t = 0; t < 20 * S; t++) {
      w.step();
      expect(demoOf(w.sim, w.sapper).slice(2), `tick ${w.sim.tickCount}`).toEqual([0, -1]);
      if (w.sim.state.pinned[w.sapper] === 0) unpinned++;
    }
    expect(unpinned, 'and for most of that he was no longer pinned, so a count could have run').toBeGreaterThan(3 * DEMO_TICKS);
    // And a count that was somehow on him is thrown away on the next tick, as a pinned man's is (set by hand: a man is
    // pinned when he gives up, so no play leaves one on him).
    priv(w.sim).demoTicks[w.sapper] = 17;
    priv(w.sim).demoTarget[w.sapper] = w.house;
    w.step();
    expect(demoOf(w.sim, w.sapper).slice(2)).toEqual([0, -1]);
  });

  // Two gates refuse him, and either alone is enough: the filter that takes a prisoner out of every order, and the
  // demolish order's own test. Mutation: both dropped, and the order lands on him (`demolishOrder`).
  it('he takes no order to demolish or to breach', () => {
    const w = world({ breach: true });
    rout(w);
    taken(w);
    w.step(8 * S); // no longer pinned
    expect(w.sim.state.pinned[w.sapper]).toBe(0);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.sapper], structure: w.house });
    w.step();
    expect(demoOf(w.sim, w.sapper)).toEqual([-1, 0, 0, -1]);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.sapper], structure: w.house, mode: 'breach' });
    w.step();
    expect(demoOf(w.sim, w.sapper)).toEqual([-1, 0, 0, -1]);
    w.step(10 * S);
    expect([of(w, 'structureDestroyed').length, of(w, 'structureBreached').length, w.sim.structures.alive[w.house]]).toEqual([0, 0, 1]);
  });

  // Mutation: `demolishOrder` no longer cleared in `trySurrender`: the designation is still on him as a prisoner.
  it('a charge he was ordered to set, under way when he broke, ends for good when he gives up', () => {
    const w = world({ gap: 4 });
    const { sim, sapper, house } = w;
    sim.queueCommand({ kind: 'demolish', ids: [sapper], structure: house });
    for (let t = 0; t < 400 && !(priv(sim).demoTarget[sapper] === house && priv(sim).demoTicks[sapper] >= 10); t++) w.step();
    expect(demoOf(sim, sapper).slice(0, 2), 'the ordered demolition is under way').toEqual([house, 0]);
    expect(priv(sim).demoTicks[sapper]).toBeLessThan(DEMO_TICKS);
    rout(w);
    // Broken, the count is thrown away, but the designation is still his: a rally would take the charge up again.
    expect(demoOf(sim, sapper)).toEqual([house, 0, 0, -1]);
    taken(w);
    expect(demoOf(sim, sapper), 'the surrender ends the order').toEqual([-1, 0, 0, -1]);
    const free = idleAsPrisoner(w, 30 * S);
    expect(free).toBeGreaterThan(5 * DEMO_TICKS);
    expect(of(w, 'structureDestroyed')).toEqual([]);
    expect(sim.structures.alive[house]).toBe(1);
    expect(demoOf(sim, sapper)).toEqual([-1, 0, 0, -1]);
  });

  // The check GH-3250's surrender test could not make (its squad gave up out of reach): a squad that breaks while it
  // breaches and gives up AT THE WALL. The rout ends the breach and holds the squad; the surrender takes the hold off,
  // which is what freed the prisoner to level the house on his own.
  it('a squad that breaks at the wall while breaching, and gives up there, neither cuts the house nor levels it', () => {
    const w = world({ breach: true, gap: 4 });
    const { sim, sapper, house } = w;
    const holders = sim.spawn(w.types[HOLDERS.id], 0, fx.from(22.5), fx.from(8.5));
    sim.queueCommand({ kind: 'garrison', ids: [holders], structure: house });
    w.step(20);
    sim.queueCommand({ kind: 'demolish', ids: [sapper], structure: house, mode: 'breach' });
    for (let t = 0; t < 400 && !(priv(sim).demoTarget[sapper] === house && priv(sim).demoTicks[sapper] >= 10); t++) w.step();
    expect(demoOf(sim, sapper).slice(0, 2), 'the breach is under way').toEqual([house, 1]);
    expect(priv(sim).garrisonedIn[holders]).toBe(house);
    rout(w);
    expect(demoOf(sim, sapper), 'the rout ended the breach and holds the squad').toEqual([-1, 2, 0, -1]);
    taken(w);
    expect(demoOf(sim, sapper), 'the surrender took the hold off').toEqual([-1, 0, 0, -1]);
    const x = fx.toNumber(sim.state.posX[sapper]);
    expect(19.5 - x, 'he gave up within demolition reach of the house').toBeLessThanOrEqual(2);
    const free = idleAsPrisoner(w, 30 * S);
    expect(free).toBeGreaterThan(2 * BREACH_TICKS);
    expect(sim.isPrisoner(sapper)).toBe(true);
    expect([of(w, 'structureBreached').length, of(w, 'structureDestroyed').length]).toEqual([0, 0]);
    expect([sim.structures.alive[house], priv(sim).garrisonedIn[holders]]).toEqual([1, house]);
  });
});

describe('GH-3255: nor does a prisoner carry on a repair', () => {
  // No fault here on dev: a repair job ends when the repairer breaks (`repairerFit` refuses a routed unit, and
  // `stepRepairers` then ends the job), a man must break before he can give up, there is no automatic pick of a job,
  // and no order reaches a prisoner. This plays it, so that none of those can go without a test turning red.
  // Mutations: `routed` dropped from `repairerFit` (the job is still his after the rout); the prisoner test dropped from
  // the filter that takes a prisoner out of every order (the new order lands on him: the repair gate itself does not ask
  // whether he is a prisoner).
  it('a repairer who breaks at his work and gives up does not finish it, and takes no new repair order', () => {
    const w = world({ gap: 12 }); // far from the house: this one is about the hull
    const { sim, sapper } = w;
    const x = fx.toNumber(sim.state.posX[sapper]);
    const hull = sim.spawn(w.types[HULL.id], 1, fx.from(x), fx.from(10.2), 0);
    // Its gun is out: a fault only a repairer mends (a stuck hull's own crew frees it in time, with nobody's help).
    sim.state.firepowerKilled[hull] = 1;
    expect(sim.canRepairHull(sapper, hull)).toBe(true);
    sim.queueCommand({ kind: 'repair', ids: [sapper], target: hull });
    for (let t = 0; t < 30 * S && priv(sim).repairBy[hull] !== sapper; t++) w.step();
    expect(sim.repairTargetOf(sapper), 'he is on the job').toBe(hull);
    expect(priv(sim).repairBy[hull], 'in place, and the job is running on the hull').toBe(sapper);
    const brokeAt = rout(w);
    w.step();
    expect(sim.repairTargetOf(sapper), 'the job ended when he broke').toBe(-1);
    expect([sim.state.firepowerKilled[hull], of(w, 'repaired').length], 'unfinished when he broke').toEqual([1, 0]);
    expect(brokeAt).toBeLessThan(30 * S);
    taken(w);
    const done = of(w, 'repaired').length;
    w.step(8 * S);
    expect(sim.state.pinned[sapper]).toBe(0);
    sim.queueCommand({ kind: 'repair', ids: [sapper], target: hull });
    w.step();
    expect(sim.repairTargetOf(sapper), 'no order reaches a prisoner').toBe(-1);
    w.step(30 * S);
    expect(sim.isPrisoner(sapper)).toBe(true);
    expect(of(w, 'repaired').length).toBe(done);
    expect(sim.state.firepowerKilled[hull], "the hull's gun is still out").toBe(1);
  });
});

describe('GH-3255: nor does a prisoner lend a hand to a stuck hull beside him', () => {
  // A stuck hull's own crew frees it in time, and twice as fast while a unit of its side that can repair stands still
  // within 2 tiles: no order, only presence. Mutation: the prisoner test dropped from `fieldFixRate`'s assist: the
  // rate stays 2 with a prisoner beside the hull.
  it('the crew works twice as fast beside its engineer, and at its own pace once he is a prisoner', () => {
    const w = world({ gap: 12 });
    const { sim, sapper } = w;
    const x = fx.toNumber(sim.state.posX[sapper]);
    const hull = sim.spawn(w.types[HULL.id], 1, fx.from(x), fx.from(10.2), 0);
    sim.state.mobilityKilled[hull] = 1;
    w.step();
    expect(sim.fieldFixRate(hull), 'the assist: an engineer of its side, still and within 2 tiles').toBe(2);
    rout(w);
    taken(w);
    w.step(8 * S);
    expect([sim.isPrisoner(sapper), sim.state.pinned[sapper], sim.state.moving[sapper]]).toEqual([true, 0, 0]);
    expect(sim.state.mobilityKilled[hull], 'the hull is still stuck').toBe(1);
    expect(sim.fieldFixRate(hull)).toBe(1);
  });
});

describe('GH-3255: nor does a prisoner go on raising a field work', () => {
  // No fault here on dev either: the surrender takes his building job off him (`trySurrender` clears `buildSite`), and
  // a new one refuses a prisoner (`canTakeConstruct`). Mutation: that clear dropped from `trySurrender`: he stands in
  // reach of his site, unpinned, and builds it to the end as a prisoner.
  it('a builder who breaks at his site and gives up there adds nothing more to it', () => {
    const w = world({ gap: 12, unit: BUILDER });
    const { sim, sapper: builder } = w;
    const works = sim.addStructureType(WORKS);
    const x = Math.floor(fx.toNumber(sim.state.posX[builder]));
    sim.queueCommand({ kind: 'construct', ids: [builder], structType: works, x: x + 1, y: 8 });
    for (let t = 0; t < 20 * S && !sim.isConstructing(builder); t++) w.step();
    expect(sim.isConstructing(builder), 'he is building').toBe(true);
    rout(w);
    taken(w);
    let worked = 0;
    for (let t = 0; t < 40 * S; t++) {
      w.step();
      if (sim.isConstructing(builder)) worked++;
    }
    expect(sim.isPrisoner(builder)).toBe(true);
    expect(sim.state.pinned[builder]).toBe(0);
    expect(worked).toBe(0);
    expect(of(w, 'structureComplete')).toEqual([]);
    // Nor does a new order reach him.
    sim.queueCommand({ kind: 'construct', ids: [builder], structType: works, x: x + 1, y: 8 });
    w.step(5 * S);
    expect(sim.isConstructing(builder)).toBe(false);
  });
});
