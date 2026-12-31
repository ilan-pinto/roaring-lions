// GH-3322: the jobs a foot team walks to still finish once foot teams have bodies (GH-1360 S5c, GH-3293). Found by the
// sim-guard read of that slice: with circles and nothing else, a leg whose goal a body covers ends at contact (B+), and a job
// that sends its walk again every tick then never gets the valve, and one that sends it once is left short of its reach. Each
// case below stood for good on that tree. The types are the shipped ones; no shipped foot type declares a body yet, so each
// is given its circle HERE (`BODY`, the radii S5c will write into the unit files; one a file declares already wins). The
// "dev" tick in each row is the same scenario with no foot bodies, a literal read on dev 1676c8bc8, and the bound is that
// plus three seconds (the valve costs about two).
import { describe, expect, it } from 'vitest';
import { structures, units } from '@lions/data';
import { fx, type Fx } from '../../packages/sim/src/fixed';
import { MissionRuntime, type MissionJson, type PlacementJson } from '../../packages/sim/src/mission';
import { Sim, type UnitTypeJson } from '../../packages/sim/src/sim';
import type { StructureTypeJson } from '../../packages/sim/src/structures';

/** The circle each foot type here stands in for, tiles: the lead's rule (GH-1360 D3) on today's meshes. */
const BODY: Record<string, number> = {
  inf_squad: 0.45,
  sarim_rifles: 0.45,
  inf_medic_squad: 0.45,
  wounded_kdf: 0.4,
  militia_cell: 0.4,
  demo_squad: 0.4,
  yahalom_squad: 0.4,
  charge_squad: 0.35,
  civilians: 0.25,
};
const shipped = units as Record<string, UnitTypeJson>;
const bodied = (id: string): UnitTypeJson => {
  const u = shipped[id];
  if (u.mobility.footprint || !Object.hasOwn(BODY, id)) return u;
  return { ...u, mobility: { ...u.mobility, footprint: { half_length_tiles: BODY[id], half_width_tiles: BODY[id] } } };
};
const f = fx.from;
const W = 40;
const LATE = 60; // ticks a body in the way may cost: the valve's wait and the slower step through it
const BROADSIDE = f(0.25);

interface Internals {
  applyDamage(target: number, dmg: Fx, by: number): void;
  carriedBy: Int32Array;
  medState: Uint8Array;
  tunnelIn: Int32Array;
  repairBy: Int32Array;
  sweepOrder: Uint8Array;
  attackMove: Uint8Array;
  lastSeenValid: Uint8Array;
  lastSeenX: Int32Array;
  lastSeenY: Int32Array;
  hp: Int32Array;
  mobilityDamaged: Uint8Array;
}
const raw = (sim: Sim): Internals => sim as unknown as Internals;

const world = (...ids: string[]): { sim: Sim; t: Record<string, number> } => {
  const sim = new Sim({ seed: 77, width: W, height: 30, capacity: 64 });
  const t: Record<string, number> = {};
  for (const id of ids) t[id] = sim.addUnitType(bodied(id));
  return { sim, t };
};
const MEDICAL = ['inf_squad', 'wounded_kdf', 'sarim_rifles', 'inf_medic_squad', 'veh_ambulance'] as const;
const xy = (sim: Sim, i: number): [number, number] => [sim.state.posX[i] / 65536, sim.state.posY[i] / 65536];
const apart = (sim: Sim, a: number, b: number): number => Math.hypot(xy(sim, a)[0] - xy(sim, b)[0], xy(sim, a)[1] - xy(sim, b)[1]);
const closestPair = (sim: Sim, ids: readonly number[]): number => {
  let g = 99;
  for (const a of ids) for (const b of ids) if (a < b) g = Math.min(g, apart(sim, a, b));
  return g;
};
/** A wounded KDF man lying at (x, y): rifle squads are hit there until one sheds a man who lives. The squads are removed. */
const casualty = (sim: Sim, t: Record<string, number>, x: number, y: number): number => {
  const shooter = sim.spawn(t.sarim_rifles, 1, f(38.5), f(28.5), 0);
  let w = -1;
  for (let n = 0; n < 8 && w < 0; n++) {
    const squad = sim.spawn(t.inf_squad, 0, f(x), f(y), 0);
    for (let h = 0; h < 2 && w < 0; h++) {
      const before = sim.entityCount;
      raw(sim).applyDamage(squad, fx.fromInt(134), shooter);
      if (sim.entityCount > before && sim.state.woundState[before] === 1) w = before;
    }
    sim.debugKill(squad);
  }
  sim.debugKill(shooter);
  if (w < 0) throw new Error('no man was wounded: the fixture is stale');
  return w;
};
const aidPost = (sim: Sim): number =>
  sim.addStructure(sim.addStructureType((structures as Record<string, StructureTypeJson>).kdf_aid_post), [10 * W + 24, 10 * W + 25, 11 * W + 24, 11 * W + 25], { owner: 0 });
/** The first tick `done` holds, or -1 after `limit` ticks. */
const until = (sim: Sim, limit: number, done: () => boolean): number => {
  for (let k = 1; k <= limit; k++) {
    sim.tick();
    if (done()) return k;
  }
  return -1;
};
const within = (tick: number, dev: number): void => {
  expect(tick, 'the job never finished').toBeGreaterThan(0);
  expect(tick).toBeLessThanOrEqual(dev + LATE);
};

describe('a charge squad with a body still goes off (GH-3322)', () => {
  it.each([
    ['ifv_namer', 'tail', 13.5, 141],
    ['ifv_namer', 'nose', 27.5, 141],
    ['dozer_d9', 'tail', 13.5, 126],
    ['mbt_lavi', 'tail', 13.5, 136],
  ] as const)('against a parked %s met at the %s, on the tick it did with no bodies', (hull, _end, fromX, dev) => {
    // Its strike reach is 1.22 tiles centre to centre. A Namer's tail is 1.22 from its centre, so a circle of r 0.35
    // touches it at 1.57: stopped there, with the run-in sent again every tick, it never went off.
    const sim = new Sim({ seed: 5, width: W, height: 20, capacity: 16 });
    const ht = sim.addUnitType({ ...shipped[hull], weapons: [] }); // unarmed, so the squad lives to arrive; the body is the shipped one
    const target = sim.spawn(ht, 0, f(20.5), f(10.5), 0);
    const squad = sim.spawn(sim.addUnitType(bodied('charge_squad')), 1, f(fromX), f(10.5), 0);
    expect(until(sim, 600, () => sim.state.alive[squad] === 0)).toBe(dev);
    expect(apart(sim, squad, target)).toBeLessThanOrEqual(1.2248); // sqrt(1.5), KAMIKAZE_STRIKE_SQ
  });
});

describe('a medic squad with a body still delivers (GH-3322)', () => {
  it.each([
    ['the evacuation point', 'evac', [434, 519, 603]],
    ['an aid post', 'post', [432, 516, 599]],
  ] as const)('three squads in a file carry three casualties to %s: every one arrives', (_name, where, dev) => {
    // The first to hand over stands on the spot. The two behind him have the same goal: their legs ended at him every tick.
    const { sim, t } = world(...MEDICAL);
    if (where === 'evac') sim.addEvacPoint(0, f(24.5), f(10.5));
    else aidPost(sim);
    const men = [0, 1, 2].map((i) => casualty(sim, t, 12.5 - 3 * i, 10.5));
    for (let i = 0; i < 3; i++) sim.spawn(t.inf_medic_squad, 0, f(12.5 - 3 * i), f(10.5), 0);
    const out = [-1, -1, -1];
    for (let k = 1; k <= 1200; k++) {
      sim.tick();
      men.forEach((w, i) => {
        if (out[i] < 0 && sim.state.alive[w] === 0) out[i] = k;
      });
    }
    out.forEach((tick, i) => within(tick, dev[i]));
  });

  it.each([
    ['a Lavi parked on the evacuation point', 'mbt_lavi', 20.5, 434],
    ['a Namer parked a tile short of it', 'ifv_namer', 19.5, 434],
  ] as const)('%s does not stop the delivery there', (_name, hull, hx, dev) => {
    // The point's reach is 1.0 tile centre to centre; a hull over it holds a circle further off than that.
    const { sim, t } = world(...MEDICAL, 'mbt_lavi', 'ifv_namer');
    sim.addEvacPoint(0, f(20.5), f(10.5));
    const man = casualty(sim, t, 10.5, 10.5);
    sim.spawn(t[hull], 0, f(hx), f(10.5), 0);
    sim.spawn(t.inf_medic_squad, 0, f(8.5), f(10.5), 0);
    within(until(sim, 1200, () => sim.state.alive[man] === 0), dev);
  });

  it('a casualty lying a tile beyond a broadside Namer is reached and treated, not left to bleed out', () => {
    // The medic's reach is 2.0 tiles; held at the hull's flank he stood 2.06 from the man.
    const { sim, t } = world(...MEDICAL, 'ifv_namer');
    const man = casualty(sim, t, 21.5, 10.5);
    sim.spawn(t.ifv_namer, 0, f(20.5), f(10.5), BROADSIDE);
    const medic = sim.spawn(t.inf_medic_squad, 0, f(10.5), f(10.5), 0);
    const tick = until(sim, 1200, () => raw(sim).medState[medic] === 2 || raw(sim).medState[medic] === 7 || sim.state.alive[man] === 0);
    expect(sim.state.alive[man]).toBe(1);
    within(tick, 209);
  });

  it('a plain move order still ends at contact: only the job legs wait for the valve', () => {
    // Ordered away while he walks to a casualty, onto a parked squad: he is idle again, and stops 0.9 off like any squad.
    const { sim, t } = world(...MEDICAL);
    sim.addEvacPoint(0, f(35.5), f(10.5));
    casualty(sim, t, 12.5, 10.5);
    const parked = sim.spawn(t.inf_squad, 0, f(20.5), f(20.5), 0);
    const medic = sim.spawn(t.inf_medic_squad, 0, f(8.5), f(10.5), 0);
    for (let k = 1; k < 30; k++) sim.tick();
    expect(raw(sim).medState[medic]).not.toBe(0);
    sim.queueCommand({ kind: 'move', ids: [medic], x: f(20.5), y: f(20.5), exact: true });
    for (let k = 0; k < 5; k++) sim.tick();
    expect(until(sim, 1200, () => sim.state.moving[medic] === 0)).toBeGreaterThan(0);
    expect(apart(sim, medic, parked)).toBeGreaterThan(0.85);
  });
});

describe('a group ordered into a tunnel all goes below (GH-3322)', () => {
  it.each([
    [3, 122],
    [6, 130],
  ] as const)('%i militia cells sent to one mouth', (n, dev) => {
    // The mouth's reach is 1.0 tile; the walk is sent once. Two went below and the rest stood at contact with the order dead.
    const { sim, t } = world('militia_cell');
    sim.addTunnel({ id: 'x', points: [[20, 10], [30, 10]], dig_tiles_per_s: 1, pre_dug: true, side: 1, capacity: 8 });
    const ids: number[] = [];
    for (let i = 0; i < n; i++) ids.push(sim.spawn(t.militia_cell, 1, f(14.5), f(8.5 + i), 0));
    sim.queueCommand({ kind: 'enterTunnel', ids, tunnel: 0 });
    within(until(sim, 1200, () => ids.every((i) => raw(sim).tunnelIn[i] >= 0)), dev);
  });

  it('a technical parked on the mouth does not close it to a cell', () => {
    const { sim, t } = world('militia_cell', 'technical');
    sim.addTunnel({ id: 'x', points: [[20, 10], [30, 10]], dig_tiles_per_s: 1, pre_dug: true, side: 1, capacity: 8 });
    sim.spawn(t.technical, 1, f(20.5), f(10.5), 0);
    const cell = sim.spawn(t.militia_cell, 1, f(12.5), f(10.5), 0);
    sim.queueCommand({ kind: 'enterTunnel', ids: [cell], tunnel: 0 });
    within(until(sim, 1200, () => raw(sim).tunnelIn[cell] >= 0), 148);
  });
});

describe('a repair order survives a foot team standing on the hull\'s near flank (GH-3322)', () => {
  const damagedLavi = (sim: Sim, t: Record<string, number>): number => {
    const hull = sim.spawn(t.mbt_lavi, 0, f(20.5), f(10.5), BROADSIDE);
    raw(sim).hp[hull] = fx.div(raw(sim).hp[hull], f(2));
    raw(sim).mobilityDamaged[hull] = 1;
    return hull;
  };
  it.each([
    ['demo_squad', 167],
    ['dozer_d9', 195],
  ] as const)('a %s takes the other flank and works', (repairer, dev) => {
    // The flank tests counted vehicles only: the repairer's leg ended at the squad, it read "stopped at my point, nobody
    // holding me off", and the order was dropped without a word.
    const { sim, t } = world('mbt_lavi', 'inf_squad', 'demo_squad', 'dozer_d9');
    const hull = damagedLavi(sim, t);
    sim.spawn(t.inf_squad, 0, f(19.4), f(10.5), 0);
    const r = sim.spawn(t[repairer], 0, f(12.5), f(10.5), 0);
    sim.queueCommand({ kind: 'repair', ids: [r], target: hull });
    within(until(sim, 1200, () => raw(sim).repairBy[hull] === r), dev);
    expect(sim.repairTargetOf(r)).toBe(hull);
  });

  it('with a rifle squad standing on BOTH flanks a Demo Squad still gets to work: its walk is a range leg', () => {
    const { sim, t } = world('mbt_lavi', 'inf_squad', 'demo_squad');
    const hull = damagedLavi(sim, t);
    sim.spawn(t.inf_squad, 0, f(19.4), f(10.5), 0);
    sim.spawn(t.inf_squad, 0, f(21.6), f(10.5), 0);
    const r = sim.spawn(t.demo_squad, 0, f(12.5), f(10.5), 0);
    sim.queueCommand({ kind: 'repair', ids: [r], target: hull });
    within(until(sim, 1200, () => raw(sim).repairBy[hull] === r), 167);
  });

  it('with both flanks taken a D9 keeps its order and waits, as it does behind another vehicle, and works once one is free', () => {
    // A hull's leg is GH-421's: it ends at the squad. Held off by a body it walks again and waits (GH-2951's rule for a
    // stand-by behind the worker); with foot bodies not counted it read "stopped short at the hull" and dropped the order.
    const { sim, t } = world('mbt_lavi', 'inf_squad', 'dozer_d9');
    const hull = damagedLavi(sim, t);
    const west = sim.spawn(t.inf_squad, 0, f(19.4), f(10.5), 0);
    sim.spawn(t.inf_squad, 0, f(21.6), f(10.5), 0);
    const d9 = sim.spawn(t.dozer_d9, 0, f(12.5), f(10.5), 0);
    sim.queueCommand({ kind: 'repair', ids: [d9], target: hull });
    for (let k = 0; k < 500; k++) sim.tick();
    expect(sim.repairTargetOf(d9)).toBe(hull);
    expect(raw(sim).repairBy[hull]).toBe(-1);
    sim.queueCommand({ kind: 'move', ids: [west], x: f(10.5), y: f(20.5) });
    expect(until(sim, 600, () => raw(sim).repairBy[hull] === d9)).toBeGreaterThan(0);
  });

  it('two Demo Squads ordered onto one hull both keep the order, and are not on one spot', () => {
    const { sim, t } = world('mbt_lavi', 'demo_squad');
    const hull = damagedLavi(sim, t);
    const a = sim.spawn(t.demo_squad, 0, f(14.5), f(10.5), 0);
    const b = sim.spawn(t.demo_squad, 0, f(12.5), f(10.5), 0);
    sim.queueCommand({ kind: 'repair', ids: [a, b], target: hull });
    for (let k = 0; k < 500; k++) sim.tick();
    expect([sim.repairTargetOf(a), sim.repairTargetOf(b)]).toEqual([hull, hull]);
    // The second takes the far flank, is held between the first and the hull on its way round, and the valve lets it
    // through: it is in reach of the hull while still 0.28 inside the first (0.52 apart; contact is 0.8), and stops there.
    // With no bodies the two stood on one point. A stand-by that keeps clear of the worker is GH-1360's later slices'.
    expect(apart(sim, a, b)).toBeGreaterThan(0.5);
  });
});

describe('a defuse and a field work are reached past a body on the approach (GH-3322)', () => {
  it('a Yahalom squad defuses a device with a rifle squad standing 0.8 tile short of it', () => {
    const { sim, t } = world('inf_squad', 'yahalom_squad');
    sim.addDeviceType({ id: 'roadside_charge', trigger_radius_tiles: 0.75, splash_tiles: 1.6, damage: 420, penetration: 120, suppression: 90, signature: 0.15 });
    const d = sim.addDevice('roadside_charge', 20, 10, 1);
    sim.revealDevice(d, 0);
    sim.spawn(t.inf_squad, 0, f(19.7), f(10.5), 0);
    const y = sim.spawn(t.yahalom_squad, 0, f(12.5), f(10.5), 0);
    sim.queueCommand({ kind: 'defuse', ids: [y], device: d });
    let done = -1;
    for (let k = 1; k <= 1200 && done < 0; k++) for (const e of sim.tick()) if (e.kind === 'deviceDefused') done = k;
    within(done, 465);
  });

  const build = (blocker: string | null, builders: number): { tick: number; sim: Sim; ids: number[]; block: number } => {
    const { sim, t } = world('mbt_lavi', 'demo_squad');
    const st = sim.addStructureType((structures as Record<string, StructureTypeJson>).kdf_aid_post);
    const block = blocker === null ? -1 : sim.spawn(t[blocker], 0, f(19.5), f(10.5), BROADSIDE);
    const ids: number[] = [];
    for (let i = 0; i < builders; i++) ids.push(sim.spawn(t.demo_squad, 0, f(12.5 - 1.5 * i), f(10.5), 0));
    sim.queueCommand({ kind: 'construct', ids, structType: st, x: 20, y: 10 });
    let tick = -1;
    for (let k = 1; k <= 3000 && tick < 0; k++) for (const e of sim.tick()) if (e.kind === 'structureComplete') tick = k;
    return { tick, sim, ids, block };
  };
  it('a Demo Squad builds with a Lavi parked on the approach tile, and does not end inside it', () => {
    // A builder's walk ends only on its tile's centre: with the tile taken it stood out of reach and never staked.
    const r = build('mbt_lavi', 1);
    within(r.tick, 665);
    expect(apart(r.sim, r.ids[0], r.block)).toBeGreaterThan(0.9);
  });
  it.each([
    ['west', 12.5, 10.5, -1.5, 0, 433],
    ['east', 29.5, 10.5, 1.5, 0, 433],
    ['south', 20.5, 19.5, 0, 1.5, 409],
  ] as const)('three Demo Squads from the %s do not end on one tile: in reach of ANY tile of the work a builder stops at contact again', (_side, x, y, dx, dy, dev) => {
    // The aid post is 2 x 2 at (20, 10). Reach is counted to the nearest tile of it, as the work itself counts a builder:
    // measured to its first tile alone, the three from the east and the south were "not in reach" and ended 0.00 apart.
    const { sim, t } = world('demo_squad');
    const st = sim.addStructureType((structures as Record<string, StructureTypeJson>).kdf_aid_post);
    const ids = [0, 1, 2].map((i) => sim.spawn(t.demo_squad, 0, f(x + dx * i), f(y + dy * i), 0));
    sim.queueCommand({ kind: 'construct', ids, structType: st, x: 20, y: 10 });
    let tick = -1;
    for (let k = 1; k <= 3000 && tick < 0; k++) for (const e of sim.tick()) if (e.kind === 'structureComplete') tick = k;
    within(tick, dev);
    expect(closestPair(sim, ids)).toBeGreaterThanOrEqual(0.45); // 0.50; with no bodies, and from these two sides before the fix, 0.00
  });

  it.each([
    ['an aid post', 'kdf_aid_post', 568],
    ['one tile of earth berm', 'earth_berm', 340],
  ] as const)('a D9 ordered to build %s gets past a rifle squad standing on its approach tile', (_name, work, dev) => {
    // A hull's build walk is sent once. The squad ended it at contact, 2.6 tiles from the work and out of reach, and the
    // D9 stood there with its order set for good, even after the squad had gone. Against a foot team it waits and passes.
    const { sim, t } = world('inf_squad', 'dozer_d9');
    const bt = (structures as Record<string, StructureTypeJson>)[work];
    const st = sim.addStructureType(bt);
    sim.spawn(t.inf_squad, 0, f(19.5), f(10.5), 0);
    const d9 = sim.spawn(t.dozer_d9, 0, f(12.5), f(10.5), 0);
    sim.queueCommand(work === 'earth_berm' ? { kind: 'construct', ids: [d9], structType: st, x: 20, y: 10, dir: 0, len: 1 } : { kind: 'construct', ids: [d9], structType: st, x: 20, y: 10 });
    let tick = -1;
    for (let k = 1; k <= 3000 && tick < 0; k++) for (const e of sim.tick()) if (e.kind === 'structureComplete' || e.kind === 'runEnded') tick = k;
    within(tick, dev);
  });

  it('that rule is a hull against a FOOT team, out of reach of the work: never against another hull, never for a foot builder', () => {
    const { sim, t } = world('inf_squad', 'dozer_d9', 'demo_squad', 'mbt_lavi');
    const st = sim.addStructureType((structures as Record<string, StructureTypeJson>).kdf_aid_post);
    const squad = sim.spawn(t.inf_squad, 0, f(5.5), f(20.5), 0);
    const lavi = sim.spawn(t.mbt_lavi, 0, f(5.5), f(25.5), 0);
    const d9 = sim.spawn(t.dozer_d9, 0, f(12.5), f(10.5), 0);
    const demo = sim.spawn(t.demo_squad, 0, f(12.5), f(13.5), 0);
    const idle = sim.spawn(t.dozer_d9, 0, f(12.5), f(16.5), 0);
    sim.queueCommand({ kind: 'construct', ids: [d9, demo], structType: st, x: 20, y: 10 });
    sim.tick();
    const r = sim as unknown as { hullBuilderAtFoot(i: number, j: number): boolean };
    expect(r.hullBuilderAtFoot(d9, squad)).toBe(true);
    expect(r.hullBuilderAtFoot(d9, lavi)).toBe(false); // a hull in the way is GH-421's and GH-2990's, unchanged
    expect(r.hullBuilderAtFoot(demo, squad)).toBe(false); // a foot builder's leg is `footJobLeg`'s
    expect(r.hullBuilderAtFoot(idle, squad)).toBe(false); // no build order
    expect(until(sim, 1200, () => sim.state.moving[d9] === 0)).toBeGreaterThan(0);
    expect(r.hullBuilderAtFoot(d9, squad)).toBe(false); // arrived: in reach of the work
  });
});

describe('a sweep with bodies (GH-3322)', () => {
  it('a spot the side\'s own Namer is parked on counts as searched, and the sweeper stays outside the hull', () => {
    // A sweep counts a spot searched within 1.5 tiles of it. Held at the hull's tail, 1.70 off, the squad walked at it for good.
    const { sim, t } = world('ifv_namer', 'inf_squad', 'sarim_rifles');
    const hull = sim.spawn(t.ifv_namer, 0, f(20.5), f(10.5), 0);
    const seen = sim.spawn(t.sarim_rifles, 1, f(38.5), f(28.5), 0);
    sim.debugDisableFirepower(seen);
    const squad = sim.spawn(t.inf_squad, 0, f(12.5), f(10.5), 0);
    const r = raw(sim);
    r.sweepOrder[squad] = 1;
    r.attackMove[squad] = 1;
    r.lastSeenValid[seen] = 1; // side 0's memory of `seen`: index side * capacity + id
    r.lastSeenX[seen] = f(20.5);
    r.lastSeenY[seen] = f(10.5);
    within(until(sim, 1200, () => r.lastSeenValid[seen] === 0), 181);
    for (let k = 0; k < 200; k++) sim.tick();
    expect(apart(sim, squad, hull)).toBeGreaterThan(1.6);
  });

  it('only the covered spot is dropped: a second last-seen spot is still walked to and searched from its own ground', () => {
    const { sim, t } = world('ifv_namer', 'inf_squad', 'sarim_rifles');
    sim.spawn(t.ifv_namer, 0, f(20.5), f(10.5), 0);
    const first = sim.spawn(t.sarim_rifles, 1, f(38.5), f(28.5), 0);
    const second = sim.spawn(t.sarim_rifles, 1, f(38.5), f(26.5), 0);
    sim.debugDisableFirepower(first);
    sim.debugDisableFirepower(second);
    const squad = sim.spawn(t.inf_squad, 0, f(12.5), f(10.5), 0);
    const r = raw(sim);
    r.sweepOrder[squad] = 1;
    r.attackMove[squad] = 1;
    for (const [e, x, y] of [[first, 20.5, 10.5], [second, 20.5, 20.5]] as const) {
      r.lastSeenValid[e] = 1;
      r.lastSeenX[e] = f(x);
      r.lastSeenY[e] = f(y);
    }
    expect(until(sim, 1200, () => r.lastSeenValid[first] === 0)).toBeGreaterThan(0);
    expect(r.lastSeenValid[second]).toBe(1); // the Namer covers the first spot, not this one
    expect(until(sim, 1200, () => r.lastSeenValid[second] === 0)).toBeGreaterThan(0);
    expect(Math.hypot(xy(sim, squad)[0] - 20.5, xy(sim, squad)[1] - 20.5)).toBeLessThanOrEqual(1.5);
  });

  it('six squads sent to sweep one point stand apart there: a sweep leg is NOT one that waits for the valve', () => {
    // Every wave with a `to` and every scripted commit is this order. As range legs all six ended on the one point.
    const { sim, t } = world('sarim_rifles');
    const ids = [0, 1, 2, 3, 4, 5].map((i) => sim.spawn(t.sarim_rifles, 1, f(10.5 + (i % 2)), f(8.5 + i), 0));
    for (const i of ids) sim.queueCommand({ kind: 'attackMove', ids: [i], x: f(22.5), y: f(10.5), sweep: true, exact: true });
    for (let k = 0; k < 5; k++) sim.tick();
    expect(until(sim, 1200, () => ids.every((i) => sim.state.moving[i] === 0))).toBeGreaterThan(0);
    expect(closestPair(sim, ids)).toBeGreaterThan(0.85); // two circles of r 0.45 at contact are 0.9 apart
  });
});

describe('civilians with bodies are still brought out and still led away (GH-3322)', () => {
  // The two walks a RULE re-sends from outside the sim, through the real MissionRuntime. Six civilians each time.
  const typeIdOf = (t: Record<string, number>) => (u: string): number => {
    if (!Object.hasOwn(t, u)) throw new Error(`unknown unit ${u}`);
    return t[u];
  };
  /** Six people two tiles from a rifle squad flee to the refuge at (27, 10), in a 4 x 3 zone; `park` puts an own hull by it. */
  const flight = (hull: string | null, west: number, facing: number): number => {
    const { sim, t } = world('civilians', 'inf_squad', ...(hull === null ? [] : [hull]));
    const people: PlacementJson[] = [0, 1, 2, 3, 4, 5].map((k) => ({ unit: 'civilians', count: 1, at: [8 + (k >> 1), 9 + (k & 1)], group: 'c' }));
    const mission: MissionJson = {
      id: 'foot_jobs_flight',
      map: { file: 'none' },
      ledger: { requires: [], produces: [] },
      objectives: [{ id: 'out', type: 'evacuate_before', primary: true, target: 'safe', count: 6, seconds: 900 }],
      enemy: { garrison: [] },
      civilians: { refuge: 'refuge', groups: people },
      starting_force: [{ unit: 'inf_squad', count: 1, at: [9, 11] }],
    };
    const rt = new MissionRuntime(sim, mission, { typeIdOf: typeIdOf(t), markers: { refuge: [27, 10] }, zones: { safe: [26, 9, 4, 3] } });
    rt.start();
    if (hull !== null) sim.spawn(t[hull], 0, f(27.5 - west), f(10.5), facing);
    let out = 0;
    for (let k = 1; k <= 3000; k++) {
      for (const e of rt.step(sim.tick())) if (e.kind === 'evacuated') out++;
      if (out === 6) return k;
    }
    return -1;
  };
  it.each([
    ['nothing by the refuge', null, 0, 0],
    ['a Namer nose-on, 0.3 tile west of the refuge point', 'ifv_namer', 0.3, 0],
    ['a Lavi nose-on, half a tile west of it', 'mbt_lavi', 0.5, 0],
    ['a Namer broadside, 0.9 tile west of it', 'ifv_namer', 0.9, BROADSIDE],
  ] as const)('six civilians reach the refuge with %s', (_name, hull, west, facing) => {
    // 462 with no bodies, whatever is parked there. With circles and no rule the hull ended each walk at contact a tile
    // outside the zone, the flight sent it again, and nobody was ever counted: a primary objective lost to a parked APC.
    // Six go through the hull one after another, so the bound is two valve waits and not one.
    const tick = flight(hull, west, facing);
    expect(tick).toBeGreaterThan(0);
    expect(tick).toBeLessThanOrEqual(462 + 2 * LATE);
  });

  /** Two rifle teams lead six captives 24 tiles east to an exit zone; `parked` are unarmed technicals on the way. */
  const ledAway = (parked: readonly (readonly [number, number])[]): number => {
    const sim = new Sim({ seed: 0x1438e8, width: 44, height: 14, capacity: 32 });
    const t: Record<string, number> = {};
    for (const id of ['sarim_rifles', 'civilians']) t[id] = sim.addUnitType(bodied(id));
    t.technical = sim.addUnitType({ ...shipped.technical, weapons: [] });
    const people: PlacementJson[] = [0, 1, 2, 3, 4, 5].map((k) => ({ unit: 'civilians', count: 1, at: [4 - (k >> 1), 5 + (k & 1)], group: 'taken' }));
    const mission: MissionJson = {
      id: 'foot_jobs_abduct',
      map: { file: 'none' },
      ledger: { requires: [], produces: [] },
      objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 900 }],
      enemy: {
        garrison: [
          { unit: 'sarim_rifles', count: 1, at: [6, 5], group: 'takers' },
          { unit: 'sarim_rifles', count: 1, at: [6, 6], group: 'takers' },
          ...parked.map((at) => ({ unit: 'technical', count: 1, at: [at[0], at[1]] as [number, number], group: 'parked' })),
        ],
      },
      civilians: { refuge: 'refuge', groups: people },
      triggers: [{ id: 'led', label: 'They are led away', on: { kind: 'timer_s', value: 1 }, do: { kind: 'abduct', group: 'takers', captives: 'taken', to: 'exit', zone: 'exit_zone' } }],
    };
    const rt = new MissionRuntime(sim, mission, { typeIdOf: typeIdOf(t), markers: { exit: [30, 5], refuge: [1, 12] }, zones: { exit_zone: [29, 2, 3, 7] } });
    rt.start();
    let taken = 0;
    for (let k = 1; k <= 2500; k++) {
      for (const e of rt.step(sim.tick())) if (e.kind === 'removed' && e.side === 2) taken++;
      if (taken === 6) return k;
    }
    return -1;
  };
  it.each([
    ['a clear road', [], 700],
    ['one technical parked on the road', [[16, 5]], 699],
    ['three technicals across it', [[16, 4], [16, 6], [16, 8]], 697],
    ['a technical on the exit point', [[30, 5]], 709],
  ] as const)('six captives are taken off the map along %s', (_name, parked, dev) => {
    // With circles and no rule: 1,284 on a clear road (the queue of captives never came within the two tiles the
    // escort's pacing waits for, so every wait ran its ten seconds out), and one of six past a parked technical (the
    // follow order, sent every ten ticks, closed the valve before its forty).
    const tick = ledAway(parked);
    expect(tick).toBeGreaterThan(0);
    expect(tick).toBeLessThanOrEqual(dev + 2 * LATE);
  });
});

describe('a D9 builder among squads and a parked tank comes to rest (GH-3322)', () => {
  it('blocked by a squad on each step of its pass round a Lavi, it stops: it does not shuffle without end', () => {
    // One of six layouts in 1,200 random ones where the D9 was still walking after 3,000 ticks: a team in the way dropped
    // the pass's count on every step, so the count that ends a pass never filled. It now stops by tick 358, short of the
    // work, as a D9 does behind a parked tank today (with no bodies this layout builds at 807: see the PR text).
    const { sim, t } = world('inf_squad', 'dozer_d9', 'mbt_lavi');
    const st = sim.addStructureType((structures as Record<string, StructureTypeJson>).kdf_aid_post);
    sim.spawn(t.mbt_lavi, 0, f(20.5), f(11.5), 0);
    for (const [x, y] of [[18.5, 10], [19, 9], [18.5, 9], [18.5, 9.5]]) sim.spawn(t.inf_squad, 0, f(x), f(y), 0);
    const d9 = sim.spawn(t.dozer_d9, 0, f(8.5), f(10.5), 0);
    sim.queueCommand({ kind: 'construct', ids: [d9], structType: st, x: 22, y: 10 });
    for (let k = 0; k < 1500; k++) sim.tick();
    expect(sim.state.moving[d9]).toBe(0);
  });

  it('in mid-pass a squad covering its goal does not end the walk: it waits for the valve and builds', () => {
    // Another of those layouts: the squad at (21, 10.5) stands on the D9's approach tile, behind the Lavi it drives round.
    // Ended at contact there it stood 2.6 tiles short for good. (With no bodies this one never builds: the Lavi's own case.)
    const { sim, t } = world('inf_squad', 'dozer_d9', 'mbt_lavi');
    const st = sim.addStructureType((structures as Record<string, StructureTypeJson>).kdf_aid_post);
    sim.spawn(t.mbt_lavi, 0, f(20.5), f(10), 0);
    for (const [x, y] of [[21, 10.5], [15.5, 10], [17, 10.5], [19.5, 9.5]]) sim.spawn(t.inf_squad, 0, f(x), f(y), 0);
    const d9 = sim.spawn(t.dozer_d9, 0, f(8.5), f(10.5), 0);
    sim.queueCommand({ kind: 'construct', ids: [d9], structType: st, x: 22, y: 10 });
    let tick = -1;
    for (let k = 1; k <= 1500 && tick < 0; k++) for (const e of sim.tick()) if (e.kind === 'structureComplete') tick = k;
    expect(tick).toBe(769);
  });
});
