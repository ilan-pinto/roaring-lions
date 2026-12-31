// GH-7 S3: the `defuse` order (the EOD and IED design, §6; the lead's D3, D7 and D8 on GH-7). The design's tests 10 and the
// stop-on-find exemption of §4.3; test 11 (the set-up refusal) is a row of `setup.test.ts`'s refused-kinds table. Every oracle is a
// literal read off a run of the world below and checked against the rule it pins; each names the one-line mutation that turns it red.
import { describe, expect, it } from 'vitest';
import yahalomJson from '../../../data/units/kdf/yahalom_squad.json';
import { fx } from './fixed';
import { DW_DEVICE, DW_SQUAD } from './device-world.test-helper';
import { RIFLES } from './golden-worlds.test-helper';
import { encodeSim, internals, restoreSim, SnapshotRefused } from './snapshot';
import { forkWitness } from './snapshot-witness';
import { Sim, type Command, type SimEvent, type UnitTypeJson } from './sim';

const at = (n: number): number => fx.from(n);

/** A defuse team with a one-second clock (20 ticks). */
const DF_TEAM: UnitTypeJson = { ...DW_SQUAD, id: 'df_team', abilities: ['defuse'], defuse_time_s: 1 };
/** The same team with no `defuse_time_s`: the lead's D3 default, 15 s. */
const DF_TEAM_DEFAULT: UnitTypeJson = { ...DW_SQUAD, id: 'df_team_default', abilities: ['defuse'] };
/** The schema's floor, 0.5 s. */
const DF_TEAM_FAST: UnitTypeJson = { ...DW_SQUAD, id: 'df_team_fast', abilities: ['defuse'], defuse_time_s: 0.5 };

interface Field {
  readonly sim: Sim;
  /** Side 1's device on tile (12, 6), its centre (12.5, 6.5). */
  readonly device: number;
  readonly team: number;
  readonly squad: number;
}

/** A 24 x 12 open field: side 1's device on tile (12, 6), side 0's team six tiles west of it, outside its four-tile search. */
function field(teamJson: UnitTypeJson = DF_TEAM, teamAt: [number, number] = [6.5, 6.5]): Field {
  const sim = new Sim({ seed: 0x7008, width: 24, height: 12, capacity: 16 });
  const teamType = sim.addUnitType(teamJson);
  const squad = sim.addUnitType(DW_SQUAD);
  sim.addDeviceType(DW_DEVICE);
  const device = sim.addDevice('dw_charge', 12, 6, 1);
  const team = sim.spawn(teamType, 0, at(teamAt[0]), at(teamAt[1]));
  return { sim, device, team, squad };
}

/** Steps `ticks` ticks, calling `before(t)` before each, and returns the device events as [tick, kind, device, unit]. */
function run(sim: Sim, ticks: number, before?: (t: number) => void): [number, string, number, number][] {
  const out: [number, string, number, number][] = [];
  for (let i = 0; i < ticks; i++) {
    before?.(sim.tickCount);
    for (const e of sim.tick()) record(out, e);
  }
  return out;
}

function record(out: [number, string, number, number][], e: SimEvent): void {
  if (e.kind === 'deviceDefused') out.push([e.tick, 'defused', e.device, e.by]);
  else if (e.kind === 'deviceDetonated') out.push([e.tick, 'detonated', e.device, e.trigger]);
  else if (e.kind === 'deviceContact' && e.level === 'identified') out.push([e.tick, 'identified', e.device, e.observer]);
}

/** The team's clock each tick, from tick 0, for `ticks` ticks (the order queued before tick 0). */
function clockTrace(f: Field, ticks: number, before?: (t: number) => void): { clock: number[]; moving: number[]; events: [number, string, number, number][] } {
  const clock: number[] = [];
  const moving: number[] = [];
  const events = run(f.sim, ticks, (t) => {
    before?.(t);
    if (t > 0) {
      clock.push(f.sim.defuseTicks[f.team]);
      moving.push(f.sim.state.moving[f.team]);
    }
  });
  clock.push(f.sim.defuseTicks[f.team]);
  moving.push(f.sim.state.moving[f.team]);
  return { clock, moving, events };
}

const firstTick = (xs: number[], v: number): number => xs.indexOf(v);

describe('the defuse order completes at exactly its authored clock, with no blast (test 10)', () => {
  // Mutations: the clock compared with `>` (one tick late); the displaced gate dropped (the clock starts on the arrival tick); the
  // arrival stop dropped (the team walks on and sets the device off); `dvAlive = 0` dropped (the device stays armed); the event dropped.
  it('a 1 s team walks in, stops within a tile, works 20 ticks and clears the device, unhurt', () => {
    const f = field();
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    const hp = f.sim.state.hp[f.team];
    const { clock, moving, events } = clockTrace(f, 120);
    // Its own search finds the device at four tiles (§4.2) without halting it (it is walking there on purpose, §4.3).
    expect(events).toEqual([
      [FIND, 'identified', 0, f.team],
      [DONE, 'defused', 0, f.team],
    ]);
    const stop = firstTick(moving, 0);
    expect(stop).toBe(STOP);
    // The arrival tick itself does not count: the team moved on it (displaced). The clock starts on the next and runs 20 ticks.
    expect(clock[stop]).toBe(0);
    expect(firstTick(clock, 1)).toBe(STOP + 1);
    expect(f.sim.deviceAlive(0)).toBe(false);
    expect(f.sim.defuseTarget(f.team)).toBe(-1);
    expect(f.sim.state.hp[f.team]).toBe(hp);
    // Where it stopped: inside the 1-tile reach, outside the 0.75-tile trigger.
    const dx = f.sim.state.posX[f.team] - at(12.5);
    expect(dx).toBeGreaterThanOrEqual(-at(1));
    expect(dx).toBeLessThan(-at(0.75));
  });

  // Mutation: the cleared device left armed (`dvAlive = 0` dropped): the walker below sets it off.
  it('a cleared device sets nothing off: a squad walked over the spot afterwards is untouched', () => {
    const f = field();
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    run(f.sim, DONE + 1);
    // The order ends on the tick it is done (mutation: the clear at completion dropped, which leaves it to the next tick's step).
    expect(f.sim.defuseTarget(f.team)).toBe(-1);
    const walker = f.sim.spawn(f.squad, 0, at(9.5), at(6.5));
    f.sim.queueCommand({ kind: 'move', ids: [walker], x: at(16.5), y: at(6.5) });
    const events = run(f.sim, 200);
    expect(events).toEqual([]);
    expect(f.sim.state.posX[walker]).toBeGreaterThan(at(14));
  });

  // Mutation: DEFUSE_SECONDS read as anything but 15, or the seconds-to-ticks product changed.
  it('the clock is the type\'s: 15 s (300 ticks) by default, 0.5 s (10 ticks) at the schema floor', () => {
    for (const [json, ticks] of [[DF_TEAM_DEFAULT, 300], [DF_TEAM_FAST, 10]] as const) {
      const f = field(json);
      f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
      const { clock, events } = clockTrace(f, 400);
      const start = firstTick(clock, 1);
      expect(start).toBe(STOP + 1);
      expect(events[events.length - 1]).toEqual([start + ticks - 1, 'defused', 0, f.team]);
    }
  });
});

describe('the clock holds, and resets on every interruption (test 10, the lead\'s D7)', () => {
  // Mutation: the identified gate dropped (the clock runs inside the smoke). Mutation: the arrival stop moved after the identified gate
  // (the unfound device is walked onto and goes off under the team).
  it('a team that has not found the device stops within reach of it and holds the clock at zero until it does', () => {
    const f = field();
    const cover = (): void => {
      // A dense screen over the device and the three tiles west of it, laid again every tick: no line crosses it (losRay).
      for (const x of [9, 10, 11, 12]) f.sim.smoke[6 * f.sim.width + x] = 255;
    };
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    const { clock, moving, events } = clockTrace(f, SMOKE_TICKS, (t) => {
      if (t < SMOKE_TICKS) cover();
    });
    expect(firstTick(moving, 0)).toBe(STOP_IN_SMOKE);
    expect(Math.max(...clock)).toBe(0);
    expect(events).toEqual([]);
    expect(f.sim.deviceAlive(0)).toBe(true);
    // The screen thins, the team's search finds it where it stands (stepDetection, early in the tick), and the clock runs from that
    // same tick: 20 ticks, the find's included.
    const after = run(f.sim, 200);
    expect(after).toEqual([
      [FOUND_AFTER_SMOKE, 'identified', 0, f.team],
      [FOUND_AFTER_SMOKE + 19, 'defused', 0, f.team],
    ]);
  });

  // Mutation: the pinned gate dropped (the team works on under fire and clears at DONE).
  it('pinned, the clock goes back to zero and starts again once the team is unpinned', () => {
    const f = field();
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    const { clock, events } = clockTrace(f, 300, (t) => {
      if (t === STOP + 11) f.sim.debugSuppress(f.team, at(2)); // over PIN_AT, ten ticks into the work
    });
    expect(clock[STOP + 10]).toBe(10);
    expect(clock[STOP + 11]).toBe(0);
    expect(events[events.length - 1]).toEqual([DONE_AFTER_PIN, 'defused', 0, f.team]);
    expect(DONE_AFTER_PIN).toBeGreaterThan(DONE + 20);
  });

  // A fresh designation restarts the clock: the same order again, twelve ticks into the work. The team is within reach, so it is
  // not walked (B1) and is not displaced: the order's own reset is what zeroes the clock, and the order's tick is the first of
  // the new count. Mutation: the order's reset dropped (the clock runs on from 12 and clears at DONE).
  it('the same order again mid-clock starts the clock over', () => {
    const f = field();
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    const { clock, events } = clockTrace(f, 300, (t) => {
      if (t === STOP + 12) f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    });
    expect(clock[STOP + 11]).toBe(11);
    expect(clock[STOP + 12]).toBe(1);
    expect(events[events.length - 1]).toEqual([DONE + 11, 'defused', 0, f.team]);
  });

  // The sim-guard review's B1. Mutation: the within-reach branch dropped (the team takes one step toward the device's centre
  // before stepDefuse can stop it, and from 0.8 tiles that step is inside the 0.75 trigger: it reads [0, 'detonated', ...]).
  it('a team already within reach is not walked: from 0.8 tiles it clears the device and nothing goes off', () => {
    const f = field(DF_TEAM, [11.7, 6.5]);
    f.sim.revealDevice(f.device, 0);
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    const x = f.sim.state.posX[f.team];
    const events = run(f.sim, 60);
    expect(events).toEqual([[NEAR_DONE, 'defused', 0, f.team]]);
    expect(f.sim.state.posX[f.team]).toBe(x);
  });

  // The review's M2. Mutation: defuseGoalTile's 4-neighbour scan dropped (snapOpenTile picks the diagonal, 1.41 tiles out, and
  // the team parks out of reach with the order live and the clock at 0).
  it('a wheeled team reaches a device on a boulder tile from its first open side, and clears it', () => {
    const ROBOT: UnitTypeJson = {
      id: 'df_robot', role: 'apc', hull: { hp: 300, armor: { front: 20, side: 20, rear: 20 } }, mobility: { speed_tiles_s: 1 },
      sensors: { optics: 1, sight_tiles: 6, signature: 0.5 }, weapons: [], abilities: ['defuse'], defuse_time_s: 1,
    };
    const sim = new Sim({ seed: 0x7008, width: 24, height: 12, capacity: 16 });
    const t = sim.addUnitType(ROBOT);
    sim.addDeviceType(DW_DEVICE);
    sim.setBoulder(12, 6, true);
    const d = sim.addDevice('dw_charge', 12, 6, 1);
    sim.revealDevice(d, 0);
    const u = sim.spawn(t, 0, at(6.5), at(6.5));
    sim.queueCommand({ kind: 'defuse', ids: [u], device: d });
    const events = run(sim, 400);
    expect(events).toEqual([[ROBOT_DONE, 'defused', 0, u]]);
    // It stopped on its way to the tile north of the device, on the first tick inside one tile of the device's centre
    // (11.68, 5.97, read off the run: 0.95 tiles).
    expect([sim.state.posX[u], sim.state.posY[u]]).toEqual([765500, 391214]);
  });

  // The review's L2. Mutation: the air refusal dropped.
  it('an air type is refused the order', () => {
    const DRONE: UnitTypeJson = { ...DF_TEAM, id: 'df_drone', mobility: { speed_tiles_s: 2, domain: 'air' } };
    const f = field(DRONE);
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    run(f.sim, 1);
    expect(f.sim.defuseTarget(f.team)).toBe(-1);
  });

  // The review's L1. Mutations: the clear dropped from startRout; from the setStance branch; from stop on find's halt.
  it('a rout ends it', () => {
    const f = field();
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    let routedAt = -1;
    for (let k = 0; k < 400 && routedAt < 0; k++) {
      f.sim.debugSuppress(f.team, at(2));
      for (const e of f.sim.tick()) if (e.kind === 'routed' && e.entity === f.team) routedAt = e.tick;
      if (routedAt < 0) expect(f.sim.defuseTarget(f.team)).toBe(f.device);
    }
    expect(routedAt).toBeGreaterThan(0);
    expect(f.sim.defuseTarget(f.team)).toBe(-1);
  });

  // GH-3277: giving up ends it. Only side 1 gives up, so this is a side-1 team on a side-0 device (nothing ships either). The
  // first half is the real path: the rout that comes before every surrender has ended the order already. The second half writes
  // the order back on the routed man, a state no order can reach (a routed man is given none), to show that giving up ends it
  // by its own two lines. Without them the order stands on the prisoner, and once he unpins and his captor has walked off
  // (a prisoner beside his captor is sent to the rear, away from the device) he works the device he stands beside and clears
  // it: the captor is sent away below so that the last two assertions can see that (a sim-guard read found them unable to
  // fail while the captor stayed; with the two lines dropped the device is cleared 256 ticks after he gives up).
  // Mutations: the two lines dropped from `trySurrender`, and each alone (the order or the clock stands; with the first two
  // assertions set aside, the device is cleared and the last two are red).
  it('a team that gives up holds no defuse order, and a prisoner in reach of the device never clears it', () => {
    const sim = new Sim({ seed: 0x7008, width: 24, height: 12, capacity: 16 });
    const teamType = sim.addUnitType({ ...DF_TEAM, defuse_time_s: 3 });
    const squad = sim.addUnitType(DW_SQUAD);
    sim.addDeviceType(DW_DEVICE);
    sim.enableSurrender();
    const device = sim.addDevice('dw_charge', 12, 6, 0); // side 0's
    const team = sim.spawn(teamType, 1, at(11.6), at(6.5)); // 0.9 from its centre: in reach, outside the trigger
    const captor = sim.spawn(squad, 0, at(10.4), at(6.5));
    const cols = internals(sim) as unknown as { defuseOrder: Int32Array; defuseTicks: Int32Array };
    sim.queueCommand({ kind: 'defuse', ids: [team], device });
    let guard = 0;
    while (sim.defuseTicks[team] < 5 && guard++ < 100) sim.tick();
    expect(sim.defuseTicks[team]).toBe(5);
    let routed = false;
    for (let k = 0; k < 400 && !routed; k++) {
      sim.debugSuppress(team, at(2));
      for (const e of sim.tick()) if (e.kind === 'routed' && e.entity === team) routed = true;
    }
    expect(routed).toBe(true);
    expect(sim.defuseTarget(team)).toBe(-1); // the rout
    // The unreachable state, on purpose: the order back on the routed man, in reach of the device.
    cols.defuseOrder[team] = device;
    cols.defuseTicks[team] = 7;
    const events: SimEvent[] = [];
    for (let k = 0; k < 400 && !sim.isPrisoner(team); k++) {
      sim.identifyTo(0, team);
      if (k % 10 === 0) sim.queueCommand({ kind: 'move', ids: [captor], x: sim.state.posX[team], y: sim.state.posY[team] });
      events.push(...sim.tick());
    }
    expect(sim.isPrisoner(team)).toBe(true);
    expect(sim.defuseTarget(team)).toBe(-1);
    expect(sim.defuseTicks[team]).toBe(0);
    sim.queueCommand({ kind: 'move', ids: [captor], x: at(1.5), y: at(6.5) });
    for (let k = 0; k < 300; k++) events.push(...sim.tick());
    expect(events.filter((e) => e.kind === 'deviceDefused')).toEqual([]);
    expect(sim.deviceAlive(device)).toBe(true);
  });

  it('a held stance ends it', () => {
    const f = field();
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    run(f.sim, 3);
    f.sim.queueCommand({ kind: 'setStance', ids: [f.team], stance: 'hold' });
    run(f.sim, 1);
    expect(f.sim.defuseTarget(f.team)).toBe(-1);
  });

  it('halted by the find of ANOTHER device, the team drops the order', () => {
    const sim = new Sim({ seed: 0x7008, width: 24, height: 12, capacity: 16 });
    const t = sim.addUnitType(DF_TEAM);
    sim.addDeviceType(DW_DEVICE);
    const d0 = sim.addDevice('dw_charge', 12, 6, 1);
    const d1 = sim.addDevice('dw_charge', 9, 9, 1); // 4.24 tiles from the start, so found on the way, not at once
    const u = sim.spawn(t, 0, at(6.5), at(6.5));
    sim.queueCommand({ kind: 'defuse', ids: [u], device: d0 });
    let found = -1;
    for (let k = 0; k < 60 && found < 0; k++) {
      for (const e of sim.tick()) if (e.kind === 'deviceContact' && e.device === d1 && e.level === 'identified') found = e.tick;
      if (found < 0) expect(sim.defuseTarget(u)).toBe(d0);
    }
    expect(found).toBe(OTHER_FOUND);
    expect([sim.defuseTarget(u), sim.state.moving[u]]).toEqual([-1, 0]);
  });

  // Mutation: the range gate dropped (the team works from the far side of a wall it cannot pass).
  it('out of reach, the clock never runs: a team pressed against the wall of a sealed pocket round the device', () => {
    const f = field();
    for (const [x, y] of [[11, 5], [12, 5], [13, 5], [11, 6], [13, 6], [11, 7], [12, 7], [13, 7]]) f.sim.setBlocked(x, y, true);
    f.sim.revealDevice(f.device, 0); // found already, so only the distance can stop the clock
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    const { clock, events } = clockTrace(f, 300);
    expect(events).toEqual([]);
    expect(Math.max(...clock)).toBe(0);
    expect(f.sim.state.moving[f.team]).toBe(1); // still trying: no stop fired, since it never came within a tile
    expect(f.sim.state.posX[f.team]).toBeLessThan(at(11));
    expect(f.sim.defuseTarget(f.team)).toBe(f.device);
  });
});

describe('who takes the order, and what ends it (test 10)', () => {
  // Mutation: the canDefuse filter dropped (the squad is walked to the device too).
  it('only a defuse team takes it: a plain squad in the same order keeps standing', () => {
    const f = field();
    const squad = f.sim.spawn(f.squad, 0, at(6.5), at(8.5));
    f.sim.queueCommand({ kind: 'defuse', ids: [squad, f.team], device: f.device });
    run(f.sim, 5);
    expect(f.sim.defuseTarget(squad)).toBe(-1);
    expect(f.sim.state.moving[squad]).toBe(0);
    expect(f.sim.state.posX[squad]).toBe(at(6.5));
    expect(f.sim.defuseTarget(f.team)).toBe(f.device);
  });

  // Mutation: the side filter dropped (a civilian, who holds no contact table, takes the order).
  it('a civilian carrying the ability is refused: side 2 holds no contact on any device', () => {
    const f = field();
    const civ = f.sim.spawn(f.sim.state.typeIdx[f.team], 2, at(6.5), at(9.5));
    f.sim.queueCommand({ kind: 'defuse', ids: [civ], device: f.device });
    run(f.sim, 1);
    expect(f.sim.defuseTarget(civ)).toBe(-1);
  });

  // Mutation: the device check at the order dropped (an order on a spent device is taken). Mutation: the order's end on a spent device
  // dropped from stepDefuse (the team stands on, designated, at nothing).
  it('a device set off before the team arrives ends its order, and an order on a spent device is refused', () => {
    const f = field();
    // Two tiles east of it, walking west: inside the trigger long before the team's search finds the device (whose stop on find would
    // halt the walker too).
    const walker = f.sim.spawn(f.squad, 0, at(14.5), at(6.5));
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    f.sim.queueCommand({ kind: 'move', ids: [walker], x: at(9.5), y: at(6.5) });
    const events = run(f.sim, 60);
    expect(events).toEqual([[BLAST, 'detonated', 0, walker]]);
    expect(f.sim.defuseTarget(f.team)).toBe(-1);
    expect(f.sim.defuseTicks[f.team]).toBe(0);
    // Refused whole: the team is not walked toward the spent device's tile (which an accepted order would do, the step then ending
    // the designation but not the walk).
    f.sim.queueCommand({ kind: 'halt', ids: [f.team] });
    run(f.sim, 1);
    const x = f.sim.state.posX[f.team];
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    run(f.sim, 10);
    expect(f.sim.defuseTarget(f.team)).toBe(-1);
    expect(f.sim.state.moving[f.team]).toBe(0);
    expect(f.sim.state.posX[f.team]).toBe(x);
  });

  // Mutation: the order's end on a cleared device dropped (the second team keeps an order on nothing).
  it('two teams on one device: the first to finish clears it, and the other\'s order ends', () => {
    const f = field();
    const second = f.sim.spawn(f.sim.state.typeIdx[f.team], 0, at(12.5), at(1.5));
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team, second], device: f.device });
    const events = run(f.sim, 120);
    expect(events.filter((e) => e[1] === 'defused')).toEqual([[TWO_DONE, 'defused', 0, TWO_FIRST]]);
    expect([f.sim.defuseTarget(f.team), f.sim.defuseTarget(second)]).toEqual([-1, -1]);
  });

  // Mutation: the death clause dropped (a dead team's order lives on in the column).
  it('death ends the order: a team killed at work never clears the device', () => {
    const f = field();
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    run(f.sim, STOP + 10);
    expect(f.sim.defuseTicks[f.team]).toBeGreaterThan(0);
    f.sim.debugKill(f.team);
    const events = run(f.sim, 60);
    expect(events).toEqual([]);
    expect(f.sim.defuseTarget(f.team)).toBe(-1);
    expect(f.sim.defuseTicks[f.team]).toBe(0);
    expect(f.sim.deviceAlive(0)).toBe(true);
  });
});

describe('a later order ends a defuse (test 10, §6.1)', () => {
  /** A team that can take every other order: armed (RIFLES' rifle), garrisons, demolishes, sets tunnel charges and boards. */
  const ALL: UnitTypeJson = { ...RIFLES, id: 'df_all', abilities: ['defuse', 'garrison', 'demolish', 'tunnel_charge'], defuse_time_s: 1 };
  const HOUSE = { id: 'df_house', name: 'House', hp_per_tile: 260, garrison_slots: 2, rubble_cover: 2 };
  const CARRIER: UnitTypeJson = {
    id: 'df_carrier', role: 'apc',
    hull: { hp: 1000, armor: { front: 100, side: 100, rear: 100 }, transport_slots: 2 },
    mobility: { speed_tiles_s: 1 },
    sensors: { optics: 1, sight_tiles: 6, signature: 1 },
  };

  function rig(): { f: Field; foe: number; house: number; route: number; own: number; carrier: number } {
    const f = field(ALL);
    const house = f.sim.addStructure(f.sim.addStructureType(HOUSE), [9 * f.sim.width + 6]);
    const route = f.sim.addTunnel({ id: 'df_route', points: [[2, 2], [8, 2]], dig_tiles_per_s: 1, pre_dug: true, side: 1 });
    // Side 0's own route, for the `enterTunnel` row (a side walks only into its own).
    const own = f.sim.addTunnel({ id: 'df_own', points: [[2, 10], [8, 10]], dig_tiles_per_s: 1, pre_dug: true, side: 0 });
    const carrier = f.sim.spawn(f.sim.addUnitType(CARRIER), 0, at(4.5), at(8.5));
    const foe = f.sim.spawn(f.squad, 1, at(8.5), at(4.5));
    f.sim.identifyTo(0, foe);
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    run(f.sim, 3);
    expect(f.sim.defuseTarget(f.team)).toBe(f.device);
    return { f, foe, house, route, own, carrier };
  }

  // Mutations: the charge clear or the demolition clear dropped from the defuse branch (the team would carry two designations).
  it('a defuse ends a tunnel charge and a demolition the team held', () => {
    for (const first of ['chargeTunnel', 'demolish'] as const) {
      const r = rig();
      r.f.sim.queueCommand(first === 'chargeTunnel'
        ? { kind: 'chargeTunnel', ids: [r.f.team], tunnel: r.route }
        : { kind: 'demolish', ids: [r.f.team], structure: r.house });
      run(r.f.sim, 1);
      const it0 = internals(r.f.sim) as unknown as { chargeOrder: Int32Array; demolishOrder: Int32Array };
      expect(first === 'chargeTunnel' ? it0.chargeOrder[r.f.team] : it0.demolishOrder[r.f.team], first).toBeGreaterThanOrEqual(0);
      r.f.sim.queueCommand({ kind: 'defuse', ids: [r.f.team], device: r.f.device });
      run(r.f.sim, 1);
      expect([it0.chargeOrder[r.f.team], it0.demolishOrder[r.f.team]], first).toEqual([-1, -1]);
      expect(r.f.sim.defuseTarget(r.f.team)).toBe(r.f.device);
    }
  });

  const ORDERS: [string, (r: ReturnType<typeof rig>) => Command][] = [
    ['halt', (r) => ({ kind: 'halt', ids: [r.f.team] })],
    ['move', (r) => ({ kind: 'move', ids: [r.f.team], x: at(3.5), y: at(3.5) })],
    ['attackMove', (r) => ({ kind: 'attackMove', ids: [r.f.team], x: at(3.5), y: at(3.5) })],
    ['attack', (r) => ({ kind: 'attack', ids: [r.f.team], target: r.foe })],
    ['demolish', (r) => ({ kind: 'demolish', ids: [r.f.team], structure: r.house })],
    ['chargeTunnel', (r) => ({ kind: 'chargeTunnel', ids: [r.f.team], tunnel: r.route })],
    ['garrison', (r) => ({ kind: 'garrison', ids: [r.f.team], structure: r.house })],
    ['load', (r) => ({ kind: 'load', ids: [r.f.team], carrier: r.carrier })],
    ['enterTunnel', (r) => ({ kind: 'enterTunnel', ids: [r.f.team], tunnel: r.own })],
  ];
  // Mutations, one per row: the defuse clear dropped from that order's branch (halt, attack, demolish, chargeTunnel), from the move
  // order's shared body (move, attackMove), from sendToGarrison (garrison), from sendToCarrier (load) or from the enterTunnel branch.
  for (const [kind, cmd] of ORDERS) {
    it(`a ${kind} order ends it`, () => {
      const r = rig();
      r.f.sim.queueCommand(cmd(r));
      run(r.f.sim, 1);
      expect(r.f.sim.defuseTarget(r.f.team)).toBe(-1);
      expect(r.f.sim.defuseTicks[r.f.team]).toBe(0);
    });
  }

  // Mutations: the defuse clear dropped from beginRescue (the tend row: a `tend` and a `rescue` share that clean-up) or from
  // assignBuilder (the construct row). Their own types: a medic block or the construct ability would change the rig's other rows.
  it('a tend order ends it', () => {
    const MEDIC: UnitTypeJson = {
      ...DF_TEAM, id: 'df_medic',
      abilities: ['defuse', 'rescue'],
      rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75, tend_radius_tiles: 8 },
      aura: { area: [{ radius: 2.5, affects: 'foot', heal_per_s: 0.02, heal_cap: 1.0, stationary: true }] },
    };
    const f = field(MEDIC);
    const hurt = f.sim.spawn(f.squad, 0, at(4.5), at(8.5));
    f.sim.state.hp[hurt] = fx.fromInt(1);
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    run(f.sim, 3);
    expect(f.sim.defuseTarget(f.team)).toBe(f.device);
    expect(f.sim.canTend(f.team, hurt)).toBe(true);
    f.sim.queueCommand({ kind: 'tend', ids: [f.team], target: hurt });
    run(f.sim, 1);
    expect(f.sim.defuseTarget(f.team)).toBe(-1);
  });

  it('a construct order ends it', () => {
    const BUILDER: UnitTypeJson = { ...DF_TEAM, id: 'df_builder', abilities: ['defuse', 'construct'] };
    const f = field(BUILDER);
    const works = f.sim.addStructureType({
      id: 'df_works', name: 'Works', hp_per_tile: 200, garrison_slots: 0, rubble_cover: 1,
      buildable: { cost: { logistics: 1 }, build_time_s: 1, footprint: [1, 1] },
    });
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    run(f.sim, 3);
    expect(f.sim.defuseTarget(f.team)).toBe(f.device);
    f.sim.queueCommand({ kind: 'construct', ids: [f.team], structType: works, x: 3, y: 9 });
    run(f.sim, 1);
    expect(f.sim.works.alive[0]).toBe(1);
    expect(f.sim.defuseTarget(f.team)).toBe(-1);
  });

  // Mutation: the defuse clear dropped from the burial (putInTunnel).
  it('going below ground ends it', () => {
    const r = rig();
    r.f.sim.putInTunnel(r.f.team, r.route);
    expect(r.f.sim.defuseTarget(r.f.team)).toBe(-1);
  });

  // Mutation: the carried/buried refusal at the order dropped (a passenger is handed an order it would work from inside a hull).
  it('a team aboard a carrier is refused the order', () => {
    const r = rig();
    r.f.sim.queueCommand({ kind: 'load', ids: [r.f.team], carrier: r.carrier });
    run(r.f.sim, 120);
    expect(r.f.sim.state.carriedBy[r.f.team]).toBe(r.carrier);
    r.f.sim.queueCommand({ kind: 'defuse', ids: [r.f.team], device: r.f.device });
    run(r.f.sim, 1);
    expect(r.f.sim.defuseTarget(r.f.team)).toBe(-1);
  });
});

describe('stop on find spares the team walking to that device (§4.3)', () => {
  // Mutation: the exemption dropped (the team halts at its own find, four tiles short, and never arrives).
  it('the team keeps walking through its own find; a squad beside it without the order halts', () => {
    const f = field();
    const escort = f.sim.spawn(f.squad, 0, at(6.5), at(8.5));
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    f.sim.queueCommand({ kind: 'move', ids: [escort], x: at(14.5), y: at(8.5) });
    const { moving, events } = clockTrace(f, 120);
    expect(events[0]).toEqual([FIND_ESCORTED, 'identified', 0, f.team]);
    expect(moving[FIND_ESCORTED]).toBe(1);
    expect(f.sim.state.moving[escort]).toBe(0);
    expect(events[1]).toEqual([DONE_ESCORTED, 'defused', 0, f.team]);
  });
});

describe('the defuse columns in the hash and the snapshot (tests 12 and 13)', () => {
  // Mutation: either column dropped from hash()'s device block.
  it('both columns are in the device block of hash()', () => {
    const f = field();
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    run(f.sim, STOP + 5);
    const cols = internals(f.sim) as unknown as { defuseOrder: Int32Array; defuseTicks: Int32Array };
    const h = f.sim.hash();
    cols.defuseTicks[f.team] += 1;
    expect(f.sim.hash()).not.toBe(h);
    cols.defuseTicks[f.team] -= 1;
    cols.defuseOrder[f.team] = -1;
    expect(f.sim.hash()).not.toBe(h);
  });

  // Mutation: drop the `defuseOrder` or `defuseTicks` row from snapshot-schema.ts (the restored team forgets its order or its clock).
  it('a mid-defuse world round-trips: forks cut on the stop and mid-clock restore to the uninterrupted run', () => {
    const build = (): Field => field();
    const drive = (w: Field, t: number): void => {
      if (t === 0) w.sim.queueCommand({ kind: 'defuse', ids: [w.team], device: w.device });
    };
    for (const T of [STOP, STOP + 10]) {
      const v = forkWitness<Field>({ build, drive, T, horizon: 40, hashEvery: 1 });
      expect(v.configDifference, `T ${T}`).toBeNull();
      expect(v.roundTripEqualAtT, `T ${T}`).toBe(true);
      expect(v.hashDivergedAt, `T ${T}`).toBeNull();
      expect(v.encodingEqualAtEnd, v.firstDifference ?? '').toBe(true);
    }
  });

  // Mutations: each restore check deleted.
  it('restore refuses an order on no placed device and a negative clock', () => {
    const f = field();
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    run(f.sim, STOP + 5);
    const good = encodeSim(f.sim, {});
    expect(() => restoreSim(field().sim, good)).not.toThrow();
    const cases: [string, (c: { defuseOrder: Int32Array; defuseTicks: Int32Array }) => void, RegExp][] = [
      ['past the count', (c) => (c.defuseOrder[f.team] = 1), /defuse order 1 names no placed device/],
      ['below -1', (c) => (c.defuseOrder[f.team] = -2), /defuse order -2 names no placed device/],
      ['a negative clock', (c) => (c.defuseTicks[f.team] = -1), /defuse clock -1 is negative/],
      // Slot 5 holds no unit (the field spawns one): an order or a clock there would pass to a later spawn.
      ['an order past the unit count', (c) => (c.defuseOrder[5] = 0), /unit 5: a defuse order past the unit count/],
      ['a clock past the unit count', (c) => (c.defuseTicks[5] = 3), /unit 5: a defuse order past the unit count/],
    ];
    for (const [name, poke, msg] of cases) {
      const g = field();
      g.sim.queueCommand({ kind: 'defuse', ids: [g.team], device: g.device });
      run(g.sim, STOP + 5);
      poke(internals(g.sim) as unknown as { defuseOrder: Int32Array; defuseTicks: Int32Array });
      const bad = encodeSim(g.sim, {});
      expect(() => restoreSim(field().sim, bad), name).toThrow(SnapshotRefused);
      expect(() => restoreSim(field().sim, bad), name).toThrow(msg);
    }
  });
});

// Literals, read off runs of the worlds above (see each test for what they mean).
const FIND = 34;
const STOP = 83;
const DONE = 103;
const SMOKE_TICKS = 160;
const STOP_IN_SMOKE = 83;
const FOUND_AFTER_SMOKE = 255;
const DONE_AFTER_PIN = 273;
const BLAST = 20;
const TWO_DONE = 86;
const TWO_FIRST = 1;
const FIND_ESCORTED = 34;
const DONE_ESCORTED = 103;
const NEAR_DONE = 19;
const ROBOT_DONE = 127;
const OTHER_FOUND = 6;

// GH-3289: a move added with Shift behind a `defuse` order is walked once the order is over. The shipped Yahalom squad (15 s clock).
const YAHALOM = yahalomJson as unknown as UnitTypeJson;
/** The two Shift points: south of the device, then east of the first. */
const A: [number, number] = [12.5, 9.5];
const B: [number, number] = [16.5, 9.5];

/** The first tick each of A and B is stood on, the tick the device is cleared, and where the run ends. */
function walk(f: Field, ticks: number, before?: (t: number) => void): { defused: number; atA: number; atB: number; end: [number, number, number, number] } {
  let defused = -1;
  let atA = -1;
  let atB = -1;
  const on = (p: [number, number]): boolean => f.sim.state.posX[f.team] === at(p[0]) && f.sim.state.posY[f.team] === at(p[1]);
  for (let i = 0; i < ticks; i++) {
    before?.(f.sim.tickCount);
    for (const e of f.sim.tick()) if (e.kind === 'deviceDefused' && e.by === f.team) defused = e.tick;
    if (atA < 0 && on(A)) atA = f.sim.tickCount;
    if (atB < 0 && on(B)) atB = f.sim.tickCount;
  }
  return { defused, atA, atB, end: [f.sim.state.posX[f.team], f.sim.state.posY[f.team], f.sim.state.moving[f.team], f.sim.waypointCount(f.team)] };
}

const ENDS_AT_B = [at(B[0]), at(B[1]), 0, 0];

/** The order, with the two Shift legs behind it (a move, then an attack-move). */
function orderThenShift(f: Field): void {
  f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
  f.sim.queueCommand({ kind: 'move', ids: [f.team], x: at(A[0]), y: at(A[1]), append: true });
  f.sim.queueCommand({ kind: 'attackMove', ids: [f.team], x: at(B[0]), y: at(B[1]), append: true });
}

/** The tick the shipped squad clears the device with nothing queued: a Shift move must not move it. */
function aloneDoneAt(): number {
  const f = field(YAHALOM);
  f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
  return walk(f, 900).defused;
}

describe('a move added with Shift behind a defuse order is walked after it (GH-3289)', () => {
  // Mutation: the queued leg left where it is when the order completes (the team clears the device and stands).
  it('walks to the device, clears it on the same tick as without the legs, then walks both in order', () => {
    const f = field(YAHALOM);
    orderThenShift(f);
    const r = walk(f, 900);
    expect(r.defused).toBe(aloneDoneAt());
    expect(r.atA).toBeGreaterThan(r.defused);
    expect(r.atB).toBeGreaterThan(r.atA);
    expect(r.end).toEqual(ENDS_AT_B);
  });

  // Mutation: only a walking team may append (the Shift move replaces the order, and nothing is ever cleared).
  it('given while the team is already working, it waits behind the clock instead of cancelling it', () => {
    const f = field(YAHALOM);
    f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
    let asked = -1;
    const r = walk(f, 900, (t) => {
      if (asked < 0 && f.sim.defuseTicks[f.team] === 100) {
        asked = t;
        f.sim.queueCommand({ kind: 'move', ids: [f.team], x: at(A[0]), y: at(A[1]), append: true });
        f.sim.queueCommand({ kind: 'move', ids: [f.team], x: at(B[0]), y: at(B[1]), append: true });
      }
    });
    expect(asked).toBeGreaterThan(0);
    expect(r.defused).toBe(aloneDoneAt());
    expect(r.atA).toBeGreaterThan(r.defused);
    expect(r.atB).toBeGreaterThan(r.atA);
    expect(r.end).toEqual(ENDS_AT_B);
  });

  // The device stands on ground the team cannot enter, so it walks to the tile beside it, exactly one tile out: it reaches the end
  // of its walk and comes within reach on the same tick. Mutation: the arrival's hold dropped (the first Shift leg is taken there
  // and then, stopped at once by the defuse step, and lost).
  it('a leg that ends on the tick the team comes within reach does not give up the first Shift leg', () => {
    const f = field(YAHALOM);
    f.sim.setBlocked(12, 6, true);
    f.sim.setBlocked(12, 5, true); // so the tile it walks to is the west one, straight ahead
    f.sim.revealDevice(f.device, 0);
    orderThenShift(f);
    let atDone: [number, number] | null = null;
    const r = walk(f, 900, () => {
      if (atDone === null && f.sim.defuseTicks[f.team] === 1) atDone = [f.sim.waypointCount(f.team), f.sim.state.posX[f.team]];
    });
    expect(atDone, 'premise: the team works the device from the tile beside it, both legs still queued').toEqual([2, at(11.5)]);
    expect(r.defused).toBeGreaterThan(0);
    expect(r.atA).toBeGreaterThan(r.defused);
    expect(r.atB).toBeGreaterThan(r.atA);
    expect(r.end).toEqual(ENDS_AT_B);
  });

  // Mutation: the queued leg left where it is when the device is already gone.
  it('the device gone while the team works (another team clears it): it walks the legs from where it stands', () => {
    const f = field(YAHALOM);
    const other = f.sim.spawn(f.sim.addUnitType(DF_TEAM_FAST), 0, at(12.5), at(5.6));
    orderThenShift(f);
    let asked = false;
    const r = walk(f, 900, () => {
      if (!asked && f.sim.defuseTicks[f.team] === 40) {
        asked = true;
        f.sim.queueCommand({ kind: 'defuse', ids: [other], device: f.device });
      }
    });
    expect(asked).toBe(true);
    expect(f.sim.deviceAlive(f.device)).toBe(false);
    expect(r.defused, 'premise: the other team cleared it').toBe(-1);
    expect(r.atA).toBeGreaterThan(0);
    expect(r.atB).toBeGreaterThan(r.atA);
    expect(r.end).toEqual(ENDS_AT_B);
  });

  // Mutation: the leg advanced although the team is still walking (the walk to the device's tile is skipped).
  it('the device gone while the team is still walking in: the walk finishes, then the legs, in order', () => {
    const f = field(YAHALOM);
    const other = f.sim.spawn(f.sim.addUnitType(DF_TEAM_FAST), 0, at(12.5), at(5.6));
    f.sim.queueCommand({ kind: 'defuse', ids: [other], device: f.device });
    orderThenShift(f);
    let goneX = -1;
    let furthest = -1;
    const r = walk(f, 900, () => {
      if (goneX < 0 && !f.sim.deviceAlive(f.device)) goneX = f.sim.state.posX[f.team];
      if (f.sim.waypointCount(f.team) === 2) furthest = f.sim.state.posX[f.team];
    });
    expect(goneX, 'premise: gone before the team was within reach').toBeLessThan(at(11.5));
    expect(furthest, 'it walks on to the device tile before it takes the first leg').toBeGreaterThan(at(12.3));
    expect(r.atA).toBeGreaterThan(0);
    expect(r.atB).toBeGreaterThan(r.atA);
    expect(r.end).toEqual(ENDS_AT_B);
  });

  // Mutation: the living check dropped (the dead team is set moving on the tick its order is cleared).
  it('a team killed at the device takes no leg', () => {
    const f = field(YAHALOM);
    orderThenShift(f);
    let killed = false;
    walk(f, 900, () => {
      if (!killed && f.sim.defuseTicks[f.team] === 100) {
        killed = true;
        f.sim.debugKill(f.team);
      }
    });
    expect(killed).toBe(true);
    expect([f.sim.state.alive[f.team], f.sim.state.moving[f.team], f.sim.waypointCount(f.team)]).toEqual([0, 0, 2]);
  });

  // The device and its four neighbours are closed, so the walk ends on a diagonal tile, 1.41 tiles out: the order is live and
  // can never be worked. Mutations: the arrival's hold without the reach test (the legs are never walked); the append rule
  // without it (the Shift move is queued behind an order that never ends).
  describe('a device the team can stop beside but never reach', () => {
    const unreachable = (): Field => {
      const f = field(YAHALOM);
      for (const [x, y] of [[12, 6], [12, 5], [11, 6], [13, 6], [12, 7]]) f.sim.setBlocked(x, y, true);
      f.sim.revealDevice(f.device, 0);
      return f;
    };

    it('does not hold the legs given on the way: they are walked, as before', () => {
      const f = unreachable();
      orderThenShift(f);
      const r = walk(f, 900);
      expect(r.defused).toBe(-1);
      expect(r.atA).toBeGreaterThan(0);
      expect(r.atB).toBeGreaterThan(r.atA);
      expect(r.end).toEqual(ENDS_AT_B);
    });

    it('a Shift move to the parked team replaces the order, as before', () => {
      const f = unreachable();
      f.sim.queueCommand({ kind: 'defuse', ids: [f.team], device: f.device });
      walk(f, 400);
      expect([f.sim.state.moving[f.team], f.sim.defuseTarget(f.team)], 'premise: parked, the order live').toEqual([0, f.device]);
      f.sim.queueCommand({ kind: 'move', ids: [f.team], x: at(A[0]), y: at(A[1]), append: true });
      walk(f, 1);
      expect([f.sim.defuseTarget(f.team), f.sim.state.moving[f.team]]).toEqual([-1, 1]);
    });
  });

  // Two teams work one device, each with a leg queued far to the east. A Shift group order to a point due south of that leg is
  // measured from the END of the leg, so the ranks face south and the two stand side by side, not one behind the other.
  // Mutation: the append order's centroid read from where a standing team stands (the ranks face east).
  it('a second Shift group order measures from the end of the queued leg, as it does for a team on the march', () => {
    const f = field(YAHALOM);
    const two = f.sim.spawn(f.sim.addUnitType({ ...YAHALOM, id: 'yahalom_two' }), 0, at(6.5), at(7.5));
    const ids = [f.team, two];
    f.sim.queueCommand({ kind: 'defuse', ids, device: f.device });
    walk(f, 200);
    expect(ids.map((id) => f.sim.state.moving[id]), 'premise: both standing at the device').toEqual([0, 0]);
    f.sim.queueCommand({ kind: 'move', ids, x: at(20.5), y: at(6.5), append: true });
    walk(f, 1);
    f.sim.queueCommand({ kind: 'move', ids, x: at(20.5), y: at(10.5), append: true });
    walk(f, 900);
    const [a, b] = ids.map((id) => [f.sim.state.posX[id], f.sim.state.posY[id], f.sim.state.moving[id]]);
    expect([a[2], b[2]]).toEqual([0, 0]);
    expect(a[1]).toBe(b[1]);
    expect(a[0]).not.toBe(b[0]);
  });

  // Mutation: a plain move queued behind the order as a Shift move is.
  it('a plain move still cancels the order and drops the legs', () => {
    const f = field(YAHALOM);
    orderThenShift(f);
    const r = walk(f, 900, (t) => {
      if (t === 40) f.sim.queueCommand({ kind: 'move', ids: [f.team], x: at(3.5), y: at(9.5) });
    });
    expect(r.defused).toBe(-1);
    expect(f.sim.deviceAlive(f.device)).toBe(true);
    expect([r.atA, r.atB]).toEqual([-1, -1]);
    expect(r.end).toEqual([at(3.5), at(9.5), 0, 0]);
  });
});
