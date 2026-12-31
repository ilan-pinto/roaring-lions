import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fx, ONE, type Fx } from './fixed';
import { DW_DEVICE, DW_SQUAD, deviceWorld, runDeviceWorld, type DeviceWorld } from './device-world.test-helper';
import type { FormationJson } from './formation-template';
import { MissionRuntime, type MissionJson } from './mission';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { encodeSim, internals, restoreSim, SnapshotRefused } from './snapshot';
import { forkWitness, type ForkVerdict } from './snapshot-witness';

// GH-7 S2: the device contact ladder, stop on find and the ledger (the EOD and IED design, GH-2791, §4 and §8.1 tests 7-9).
// Every oracle is a literal. Each world here holds one question: a 24 x 12 field, no walls unless the test raises one, nobody armed.

const at = (v: number): Fx => fx.from(v);

/** Optics 1, the design's yardstick for the eyes' windows. */
const EYES: UnitTypeJson = DW_SQUAD;
/** The searcher: the same squad, carrying `defuse`. */
const EOD: UnitTypeJson = { ...DW_SQUAD, id: 'eod', abilities: ['defuse'] };
/** A walker slow enough to still be inside the halt radius when the find comes. */
const SLOW: UnitTypeJson = { ...DW_SQUAD, id: 'slow', mobility: { speed_tiles_s: 0.2 } };
const HELI: UnitTypeJson = {
  id: 'heli', role: 'gunship', hull: { hp: 640, armor: { front: 45, side: 28, rear: 20 } },
  mobility: { speed_tiles_s: 3.4, turn_rate_deg_s: 110, domain: 'air' }, sensors: { optics: 1.6, sight_tiles: 15, signature: 1.2 },
};

interface World {
  sim: Sim;
  eyes: number;
  eod: number;
  slow: number;
  heli: number;
}

/** A field with one side-1 device on tile (10, 3), whose centre is (10.5, 3.5). */
function world(): World {
  const sim = new Sim({ seed: 31, width: 24, height: 12, capacity: 32 });
  const w: World = {
    sim,
    eyes: sim.addUnitType(EYES),
    eod: sim.addUnitType(EOD),
    slow: sim.addUnitType(SLOW),
    heli: sim.addUnitType(HELI),
  };
  sim.addDeviceType(DW_DEVICE);
  sim.addDevice('dw_charge', 10, 3, 1);
  return w;
}

type Contact = Extract<SimEvent, { kind: 'deviceContact' }>;

/** Steps `n` ticks and returns every `deviceContact` event, as [tick, side, device, level, observer]. */
function run(sim: Sim, n: number, each?: (t: number) => void): [number, number, number, string, number][] {
  const out: [number, number, number, string, number][] = [];
  for (let i = 0; i < n; i++) {
    each?.(sim.tickCount);
    for (const e of sim.tick()) {
      if (e.kind !== 'deviceContact') continue;
      const c = e as Contact;
      out.push([c.tick, c.side, c.device, c.level, c.observer]);
    }
  }
  return out;
}

describe('the device contact ladder (test 7)', () => {
  // Mutation: K_DEVICE doubled (suspected at 25, identified at 107, both outside the windows).
  it('eyes at two tiles reach suspected at tick 51 and identified at tick 216, inside the design windows', () => {
    const w = world();
    w.sim.spawn(w.eyes, 0, at(8.5), at(3.5));
    const events = run(w.sim, 300);
    expect(events).toEqual([
      [51, 0, 0, 'suspected', -1],
      [216, 0, 0, 'identified', -1],
    ]);
    // The design's windows (§4.2): suspected in 40-80 ticks, identified in 160-260.
    expect(events[0][0]).toBeGreaterThanOrEqual(40);
    expect(events[0][0]).toBeLessThanOrEqual(80);
    expect(events[1][0]).toBeGreaterThanOrEqual(160);
    expect(events[1][0]).toBeLessThanOrEqual(260);
    expect(w.sim.deviceContact(0, 0)).toBe(65536);
  });

  // Mutation: the falloff read as ONE (the squad at 2.9 tiles identifies).
  it('the eyes fade to nothing at three tiles: 2.9 tiles only suspects in 600 ticks (at 532), and 3 tiles sees nothing', () => {
    const near = world();
    near.sim.spawn(near.eyes, 0, at(7.6), at(3.5));
    expect(run(near.sim, 600)).toEqual([[532, 0, 0, 'suspected', -1]]);
    expect(near.sim.deviceContact(0, 0)).toBe(18150);
    const edge = world();
    edge.sim.spawn(edge.eyes, 0, at(7.5), at(3.5));
    expect(run(edge.sim, 600)).toEqual([]);
    expect(edge.sim.deviceContact(0, 0)).toBe(0);
  });

  // Mutation: the strength sum replaced by the last eye's strength (two squads then identify as late as one).
  it('two pairs of eyes add: two squads at two tiles identify at tick 107', () => {
    const w = world();
    w.sim.spawn(w.eyes, 0, at(8.5), at(3.5));
    w.sim.spawn(w.eyes, 0, at(12.5), at(3.5));
    expect(run(w.sim, 300)).toEqual([
      [25, 0, 0, 'suspected', -1],
      [107, 0, 0, 'identified', -1],
    ]);
  });

  // Mutation: optics dropped from the strength (the optics-2 squad then identifies as late as the optics-1 one, at 216).
  it('better optics find it sooner: an optics-2 squad at two tiles identifies at tick 107', () => {
    const w = world();
    const sharp = w.sim.addUnitType({ ...DW_SQUAD, id: 'sharp', sensors: { ...DW_SQUAD.sensors, optics: 2 } });
    w.sim.spawn(sharp, 0, at(8.5), at(3.5));
    expect(run(w.sim, 300)).toEqual([
      [25, 0, 0, 'suspected', -1],
      [107, 0, 0, 'identified', -1],
    ]);
  });

  // Mutation: the eyes' cut-off dropped (the squad 5.5 tiles out then counts a negative strength and the near squad is slowed).
  it('eyes past three tiles add nothing: a second squad 5.5 tiles out leaves the timings of the near one', () => {
    const w = world();
    w.sim.spawn(w.eyes, 0, at(8.5), at(3.5));
    w.sim.spawn(w.eyes, 0, at(16), at(3.5));
    expect(run(w.sim, 300)).toEqual([
      [51, 0, 0, 'suspected', -1],
      [216, 0, 0, 'identified', -1],
    ]);
  });

  // Mutation: DEVICE_SEARCH_RANGE_SQ read as DEVICE_EYE_RANGE_SQ (the carrier at four tiles finds nothing).
  it('a defuse carrier with a clear line identifies at four tiles on the first tick, as the observer; at 4.1 tiles it does not', () => {
    const w = world();
    const eod = w.sim.spawn(w.eod, 0, at(6.5), at(3.5));
    expect(run(w.sim, 1)).toEqual([[0, 0, 0, 'identified', eod]]);
    expect(w.sim.deviceContactLevel(0, 0)).toBe(2);
    const far = world();
    far.sim.spawn(far.eod, 0, at(6.4), at(3.5));
    expect(run(far.sim, 100)).toEqual([]);
    expect(far.sim.deviceContact(0, 0)).toBe(0);
  });

  // Mutation: the `losRay` test dropped (both find the device through the wall).
  it('neither the search nor the eyes see through a wall', () => {
    const w = world();
    w.sim.setBlocked(9, 3, true);
    w.sim.spawn(w.eod, 0, at(6.5), at(3.5));
    w.sim.spawn(w.eyes, 0, at(8.5), at(3.5));
    expect(run(w.sim, 300)).toEqual([]);
    expect(w.sim.deviceContact(0, 0)).toBe(0);
  });

  // Mutation: `this.pinned[i] === 0` dropped from the search (the pinned carrier finds it on the first tick).
  it('a pinned carrier does not search', () => {
    const w = world();
    const eod = w.sim.spawn(w.eod, 0, at(6.5), at(3.5));
    const hold = (): void => {
      w.sim.state.pinned[eod] = 1;
    };
    expect(run(w.sim, 20, hold)).toEqual([]);
    expect(w.sim.deviceContactLevel(0, 0)).toBe(0);
  });

  // Mutation: the `dvContactState[k] === 2` skip dropped (the contact decays below identified once the carrier walks off).
  it('identified latches: the carrier walks away and the device stays identified', () => {
    const w = world();
    const eod = w.sim.spawn(w.eod, 0, at(6.5), at(3.5));
    run(w.sim, 1);
    w.sim.queueCommand({ kind: 'move', ids: [eod], x: at(0.5), y: at(10.5) });
    expect(run(w.sim, 400)).toEqual([]);
    expect(w.sim.deviceContactLevel(0, 0)).toBe(2);
    expect(w.sim.deviceContact(0, 0)).toBe(ONE);
  });

  // Mutation: the decay line removed (the suspicion is held forever).
  it('unidentified contact decays: a suspicion nobody watches is lost', () => {
    const w = world();
    const eyes = w.sim.spawn(w.eyes, 0, at(8.5), at(3.5));
    const events = run(w.sim, 300, (t) => {
      if (t === 60) w.sim.queueCommand({ kind: 'move', ids: [eyes], x: at(0.5), y: at(3.5) });
    });
    expect(events).toEqual([
      [51, 0, 0, 'suspected', -1],
      [LOST_TICK, 0, 0, 'lost', -1],
    ]);
    expect(w.sim.deviceContactLevel(0, 0)).toBe(0);
  });

  // Mutation: the owner's identified state not written at placement (side 1's own squad then accrues on its own device, and the
  // ladder emits side 1's events).
  it("the owner holds identified from placement, and nobody else's eyes count for side 0", () => {
    const w = world();
    expect(w.sim.deviceContactLevel(1, 0)).toBe(2);
    expect(w.sim.deviceContact(1, 0)).toBe(ONE);
    expect(w.sim.deviceContactLevel(0, 0)).toBe(0);
    w.sim.spawn(w.eyes, 1, at(8.5), at(3.5));
    w.sim.spawn(w.eyes, 2, at(12.5), at(3.5));
    expect(run(w.sim, 300)).toEqual([]);
    expect(w.sim.deviceContact(0, 0)).toBe(0);
    expect(w.sim.deviceContactLevel(1, 0)).toBe(2);
  });

  // Mutation: `!this.isAirborne(i)` dropped from `deviceEye` (the helicopter at two tiles finds the buried charge).
  it('an aircraft overhead does not look for a buried charge', () => {
    const w = world();
    const heli = w.sim.spawn(w.heli, 0, at(8.5), at(3.5));
    expect(run(w.sim, 300)).toEqual([]);
    expect(w.sim.isAirborne(heli)).toBe(true);
    expect(w.sim.deviceContact(0, 0)).toBe(0);
  });
});

describe('stop on find (test 8)', () => {
  interface Find {
    w: World;
    eod: number;
    near: number;
    far: number;
    sweeper: number;
    enemy: number;
    events: [number, number, number, string, number][];
  }

  /** The carrier walks east along row 3 towards the device from x 4.5, ordered at tick 1. Three slow side-0 walkers head south,
   *  one inside the halt radius at the find (`near`), one outside (`far`), one on an attack-move inside (`sweeper`); a side-1
   *  walker inside it is the other side's. */
  function find(): Find {
    const w = world();
    const eod = w.sim.spawn(w.eod, 0, at(4.5), at(3.5));
    const near = w.sim.spawn(w.slow, 0, at(10.5), at(7.5));
    const far = w.sim.spawn(w.slow, 0, at(10.5), at(9.5));
    const sweeper = w.sim.spawn(w.slow, 0, at(13.5), at(6.5));
    const enemy = w.sim.spawn(w.slow, 1, at(11.5), at(7.5));
    const events = run(w.sim, FIND_TICK + 1, (t) => {
      if (t !== 1) return;
      w.sim.queueCommand({ kind: 'move', ids: [eod], x: at(20.5), y: at(3.5) });
      w.sim.queueCommand({ kind: 'move', ids: [near, far], x: at(10.5), y: at(11.5) });
      w.sim.queueCommand({ kind: 'attackMove', ids: [sweeper], x: at(13.5), y: at(11.5) });
      w.sim.queueCommand({ kind: 'move', ids: [enemy], x: at(11.5), y: at(11.5) });
    });
    return { w, eod, near, far, sweeper, enemy, events };
  }

  // Mutation: the halt loop removed (the carrier walks on into the device).
  it('the find halts every moving unit of that side within five tiles, the finder among them, before it takes the next step', () => {
    const f = find();
    expect(f.events).toEqual([[FIND_TICK, 0, 0, 'identified', f.eod]]);
    const s = f.w.sim.state;
    expect([s.moving[f.eod], s.moving[f.near], s.moving[f.sweeper]]).toEqual([0, 0, 0]);
    // Outside the radius, and of the other side: still walking.
    expect([s.moving[f.far], s.moving[f.enemy]]).toEqual([1, 1]);
    const held = [s.posX[f.eod], s.posX[f.near], s.posY[f.near], s.posY[f.sweeper]];
    run(f.w.sim, 100);
    expect([s.posX[f.eod], s.posX[f.near], s.posY[f.near], s.posY[f.sweeper]]).toEqual(held);
    expect(f.w.sim.deviceAlive(0)).toBe(true);
  });

  // Mutation: DEVICE_HALT_RANGE_SQ read as DEVICE_SEARCH_RANGE_SQ (the walker at 4.6 tiles walks on).
  it('the radius is five tiles: the near walker is between four and five tiles out at the find', () => {
    const f = find();
    const s = f.w.sim.state;
    const dx = fx.sub(s.posX[f.near], at(10.5));
    const dy = fx.sub(s.posY[f.near], at(3.5));
    const dSq = fx.add(fx.mul(dx, dx), fx.mul(dy, dy));
    // Between 16 and 25 tile² (Q16.16): outside the search, inside the halt.
    expect(dSq).toBeGreaterThan(1048576);
    expect(dSq).toBeLessThan(1638400);
    expect(s.moving[f.near]).toBe(0);
  });

  // Mutation: `haltUnit` replaced by `moving = 0` and `fieldRef = -1` alone (the attack-move latch survives the find).
  it('an attack-mover is halted as a halt order halts it: the attack-move is dropped and it does not walk on', () => {
    const f = find();
    const s = f.w.sim.state;
    expect((internals(f.w.sim) as { attackMove: Uint8Array }).attackMove[f.sweeper]).toBe(0);
    const y = s.posY[f.sweeper];
    run(f.w.sim, 200);
    expect(s.posY[f.sweeper]).toBe(y);
    expect(s.moving[f.sweeper]).toBe(0);
  });

  // Mutation: the `fmForget` call dropped from the halt (the members stay in their group).
  it('a column member is taken out of its formation, as a halt order takes it', () => {
    const w = world();
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
    w.sim.addFormationType(JSON.parse(readFileSync(join(root, 'data', 'formations', 'column.json'), 'utf8')) as FormationJson);
    const eod = w.sim.spawn(w.eod, 0, at(4.5), at(3.5));
    const a = w.sim.spawn(w.slow, 0, at(10.5), at(7.5));
    const b = w.sim.spawn(w.slow, 0, at(11.5), at(7.5));
    const it = internals(w.sim) as { fmGroup: Int16Array };
    const events = run(w.sim, 60, (t) => {
      if (t !== 1) return;
      w.sim.queueCommand({ kind: 'move', ids: [a, b], x: at(10.5), y: at(11.5), formation: 'column' } as never);
      w.sim.queueCommand({ kind: 'move', ids: [eod], x: at(20.5), y: at(3.5) });
    });
    expect(events.map((e) => e[3])).toEqual(['identified']);
    expect([it.fmGroup[a], it.fmGroup[b]]).toEqual([-1, -1]);
    const s = w.sim.state;
    expect([s.moving[a], s.moving[b]]).toEqual([0, 0]);
    const held = [s.posY[a], s.posY[b]];
    run(w.sim, 200);
    expect([s.posY[a], s.posY[b]]).toEqual(held);
  });

  // Mutation: the ordered target kept on the find (the chase walks the shooter on).
  it('an attack order is dropped on the find, as a halt order drops it: the shooter does not chase on', () => {
    const w = world();
    const rifle = w.sim.addUnitType({
      ...DW_SQUAD,
      id: 'rifle',
      weapons: [{ id: 'rifle', type: 'small_arms', range_tiles: 1, effective_range_tiles: 1, accuracy: 0.6, penetration: 8, damage: 1, suppression: 0, rof_per_min: 300 }],
    });
    const eod = w.sim.spawn(w.eod, 0, at(4.5), at(3.5));
    const shooter = w.sim.spawn(rifle, 0, at(12.5), at(5.5));
    const foe = w.sim.spawn(w.eyes, 1, at(12.5), at(10.5));
    const it = internals(w.sim) as { focusTarget: Int32Array };
    let ordered = -1;
    const events = run(w.sim, 120, (t) => {
      if (ordered >= 0 || !w.sim.canFocus(shooter, foe)) return;
      ordered = t;
      w.sim.queueCommand({ kind: 'attack', ids: [shooter], target: foe });
      w.sim.queueCommand({ kind: 'move', ids: [eod], x: at(20.5), y: at(3.5) });
    });
    expect(ordered).toBe(FOCUS_ORDER_TICK);
    expect(events).toEqual([[FOCUS_FIND_TICK, 0, 0, 'identified', eod]]);
    expect(it.focusTarget[shooter]).toBe(-1);
    const s = w.sim.state;
    const y = s.posY[shooter];
    run(w.sim, 200);
    expect(s.posY[shooter]).toBe(y);
  });

  it('a later order is not halted again by the same device', () => {
    const f = find();
    const s = f.w.sim.state;
    const y = s.posY[f.near];
    f.w.sim.queueCommand({ kind: 'move', ids: [f.near], x: at(10.5), y: at(11.5) });
    f.w.sim.queueCommand({ kind: 'move', ids: [f.eod], x: at(4.5), y: at(3.5) });
    run(f.w.sim, 60);
    expect(s.moving[f.near]).toBe(1);
    expect(s.posY[f.near]).toBeGreaterThan(y);
    // The carrier walked the two tiles back west and stopped there of its own accord.
    expect(s.posX[f.eod]).toBe(294912);
  });
});

describe('stop on find parks a medic (test 8)', () => {
  const WOUNDED: UnitTypeJson = {
    id: 'dv_wounded', role: 'wounded', hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
    mobility: { speed_tiles_s: 0.12 }, sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
  };
  /** 400 hp / 4 men, chance 1: a 100-hp hit sheds one man DOWN wounded, who bleeds for a minute. */
  const BLEEDER: UnitTypeJson = {
    ...DW_SQUAD, id: 'dv_bleeder',
    hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 4, wounds: { wound_chance: 1, bleed_s: 60, type: 'dv_wounded' } },
  };
  const MEDIC: UnitTypeJson = {
    ...DW_SQUAD, id: 'dv_medic', abilities: ['rescue'],
    hull: { hp: 200, armor: { front: 10, side: 10, rear: 10 }, transport_slots: 1, can_carry: ['wounded'] },
    mobility: { speed_tiles_s: 1 },
    rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 },
  };

  // Mutation: the medic park dropped from the halt (stepMedics walks him on to the casualty the same tick).
  it('a medic walking to a casualty inside five tiles stops and stays parked', () => {
    const w = world();
    w.sim.addUnitType(WOUNDED);
    const bleeder = w.sim.addUnitType(BLEEDER);
    const medicT = w.sim.addUnitType(MEDIC);
    const eod = w.sim.spawn(w.eod, 0, at(5.5), at(3.5));
    const squad = w.sim.spawn(bleeder, 0, at(11.5), at(5.5));
    const shooter = w.sim.spawn(w.eyes, 1, at(22.5), at(11.5));
    const medic = w.sim.spawn(medicT, 0, at(11.5), at(10.5));
    const man = w.sim.entityCount;
    (w.sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(squad, fx.fromInt(100), shooter);
    expect(w.sim.state.woundState[man]).toBe(1);
    const s = w.sim.state;
    let ordered = -1;
    const events = run(w.sim, 80, (t) => {
      if (ordered >= 0 || s.medState[medic] !== 1 || s.posY[medic] > at(8.4)) return;
      ordered = t;
      w.sim.queueCommand({ kind: 'move', ids: [eod], x: at(20.5), y: at(3.5) });
    });
    expect(ordered).toBe(MEDIC_ORDER_TICK);
    expect(events).toEqual([[MEDIC_FIND_TICK, 0, 0, 'identified', eod]]);
    expect([s.moving[medic], s.medState[medic], s.medTarget[medic], s.medTimer[medic]]).toEqual([0, 0, -1, -1]);
    const y = s.posY[medic];
    run(w.sim, 200);
    expect(s.posY[medic]).toBe(y);
  });
});

// Save epoch 11 (GH-3008), GH-10 x GH-7: the ordered repair was cut before devices existed, so stop on find halted a repairer and
// left his job standing, and `stepRepairers` (later in the same tick) walked him on. A halt order ends the job; so does this halt.
describe('stop on find ends a repairer`s job (GH-10 x GH-7)', () => {
  const HULL: UnitTypeJson = { id: 'sf_hull', role: 'mbt', hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } }, mobility: { speed_tiles_s: 0.15 }, sensors: DW_SQUAD.sensors };
  /** Nearly blind, so his own eyes never find the device: the searcher does. */
  const ENGINEER: UnitTypeJson = {
    id: 'sf_engineer', role: 'engineer', hull: { hp: 3000, armor: { front: 10, side: 10, rear: 10 } }, mobility: { speed_tiles_s: 1 },
    sensors: { optics: 0.1, sight_tiles: 8, signature: 1 }, abilities: ['repair'], repair: { component_s: 30, hp_per_s: 0.01, hp_cap: 0.85 },
  };
  // Mutation: the `repairTarget` clear dropped from `identifyDevice` (he walks on and sets the device off at tick 124).
  it('a repairer walking past the device to a damaged hull that is still driving stops where the find halts him, and the device is not set off', () => {
    const w = world();
    const hull = w.sim.spawn(w.sim.addUnitType(HULL), 0, at(14.5), at(3.5), 0);
    w.sim.state.hp[hull] = fx.fromInt(900);
    const eng = w.sim.spawn(w.sim.addUnitType(ENGINEER), 0, at(3.5), at(3.5));
    w.sim.queueCommand({ kind: 'repair', ids: [eng], target: hull });
    // The hull drives on slowly, so the job's flank point moves and `repairPick` sends him after it again (a standing hull's job ends on the stall stop).
    w.sim.queueCommand({ kind: 'move', ids: [hull], x: at(26.5), y: at(3.5) });
    const kinds: string[] = [];
    let foundAt = -1;
    let xAtFind = 0;
    for (let t = 0; t < 400; t++) {
      if (t === 40) w.sim.spawn(w.eod, 0, at(6.6), at(3.5)); // the searcher, 3.9 tiles short of the device: finds it on its first tick
      for (const e of w.sim.tick()) {
        if (e.kind === 'deviceContact' && e.level === 'identified' && foundAt < 0) {
          foundAt = t;
          xAtFind = w.sim.state.posX[eng];
        }
        if (e.kind === 'deviceDetonated') kinds.push(`${e.kind}@${t}`);
      }
    }
    expect(foundAt).toBe(40);
    expect(xAtFind / 65536).toBeGreaterThan(5.5); // inside the 5-tile halt radius of the device at 10.5, and walking
    expect(kinds).toEqual([]);
    expect(w.sim.state.posX[eng]).toBe(xAtFind);
    expect(w.sim.state.moving[eng]).toBe(0);
  });
});

describe('the ledger marks and reveals devices (test 9)', () => {
  const mission = (): MissionJson => ({
    id: 'device_ledger_test',
    map: { file: 'none' },
    ledger: { requires: ['intel.marked_positions'], produces: ['intel.marked_positions'] },
    devices: [
      { type: 'dw_charge', at: [10, 3], tag: 'belt_1' },
      { type: 'dw_charge', at: [10, 8], tag: 'belt_2' },
      { type: 'dw_charge', at: [18, 6] },
    ],
    objectives: [{ id: 'clock', type: 'survive_until', primary: true, seconds: 600 }],
  });

  function runtime(marked: string[] | undefined): { sim: Sim; rt: MissionRuntime; eod: number } {
    const sim = new Sim({ seed: 5, width: 24, height: 12, capacity: 16 });
    const eod = sim.addUnitType(EOD);
    sim.addDeviceType(DW_DEVICE);
    const rt = new MissionRuntime(sim, mission(), {
      typeIdOf: () => 0,
      markers: {},
      zones: {},
      ...(marked === undefined ? {} : { ledger: { 'intel.marked_positions': marked } }),
    });
    rt.start();
    return { sim, rt, eod };
  }

  const markedThisMission = (rt: MissionRuntime): string[] => [...(rt as unknown as { markedThisMission: Set<string> }).markedThisMission].sort();

  // Mutation: the `revealDevice` call removed from `start()`.
  it('start() places the devices in authored order, and a tag last mission marked starts identified for side 0 only', () => {
    const { sim } = runtime(['belt_2']);
    expect(sim.deviceCount).toBe(3);
    expect([0, 1, 2].map((d) => sim.deviceInfo(d))).toEqual([
      { x: at(10.5), y: at(3.5), typeId: 'dw_charge', owner: 1 },
      { x: at(10.5), y: at(8.5), typeId: 'dw_charge', owner: 1 },
      { x: at(18.5), y: at(6.5), typeId: 'dw_charge', owner: 1 },
    ]);
    expect([0, 1, 2].map((d) => sim.deviceContactLevel(0, d))).toEqual([0, 2, 0]);
    expect([0, 1, 2].map((d) => sim.deviceContactLevel(1, d))).toEqual([2, 2, 2]);
    const cold = runtime(undefined);
    expect([0, 1, 2].map((d) => cold.sim.deviceContactLevel(0, d))).toEqual([0, 0, 0]);
  });

  // Mutation: the runtime's `deviceContact` branch removed (nothing is marked).
  it("side 0's find marks the device's tag; an untagged device marks nothing; a revealed one is not found again", () => {
    const { sim, rt, eod } = runtime(['belt_2']);
    sim.spawn(eod, 0, at(6.5), at(3.5));
    sim.spawn(eod, 0, at(14.5), at(6.5));
    // Three tiles south of device 1, which the ledger revealed: inside the search, so only the reveal keeps it from a find.
    sim.spawn(eod, 0, at(10.5), at(11.5));
    const contacts: number[] = [];
    for (let i = 0; i < 5; i++) {
      const events = sim.tick();
      for (const e of events) if (e.kind === 'deviceContact') contacts.push(e.device);
      rt.step(events);
    }
    expect(contacts).toEqual([0, 2]);
    expect(markedThisMission(rt)).toEqual(['belt_1']);
  });

  it("side 1's identification of a device marks nothing for the player", () => {
    const sim = new Sim({ seed: 5, width: 24, height: 12, capacity: 16 });
    const eod = sim.addUnitType(EOD);
    sim.addDeviceType(DW_DEVICE);
    const rt = new MissionRuntime(sim, mission(), { typeIdOf: () => 0, markers: {}, zones: {} });
    rt.start();
    const events: SimEvent[] = [{ kind: 'deviceContact', tick: 1, side: 1, device: 0, level: 'identified', observer: -1 }];
    rt.step(events);
    expect(markedThisMission(rt)).toEqual([]);
    sim.spawn(eod, 0, at(6.5), at(3.5));
    rt.step(sim.tick());
    expect(markedThisMission(rt)).toEqual(['belt_1']);
  });

  it('a reveal is load-time only, and the device table must be empty when start() places', () => {
    const { sim } = runtime(undefined);
    sim.tick();
    expect(() => sim.revealDevice(0, 0)).toThrow('before the first tick');
    const sim2 = new Sim({ seed: 5, width: 24, height: 12, capacity: 16 });
    sim2.addDeviceType(DW_DEVICE);
    sim2.addDevice('dw_charge', 1, 1, 1);
    const rt2 = new MissionRuntime(sim2, mission(), { typeIdOf: () => 0, markers: {}, zones: {} });
    expect(() => rt2.start()).toThrow('device 0 landed at sim index 1');
  });
});

describe('the ladder in the hash and the snapshot', () => {
  // Mutation: either contact column's line deleted from the fold.
  it('both contact columns are in the fold', () => {
    for (const col of ['dvContact', 'dvContactState'] as const) {
      const w = deviceWorld();
      const base = w.sim.hash();
      const arr = internals(w.sim)[col] as Int32Array;
      arr[2] = arr[2] ^ 1;
      expect(w.sim.hash(), col).not.toBe(base);
    }
  });

  // Mutation: drop the `dvContactState` row from snapshot-schema.ts (the restored world finds device 2 a second time).
  const fork = (T: number): ForkVerdict<DeviceWorld> =>
    forkWitness<DeviceWorld>({ build: () => deviceWorld(), drive: (world, t) => world.drive(t), T, horizon: 120, hashEvery: 4 });
  for (const [label, T] of [
    ['the searcher a tick short of its find', 44],
    ['device 2 found, the searcher halted', 46],
  ] as const) {
    it(`a snapshot cut ${label} (T = ${T}) restores to the uninterrupted run`, () => {
      const v = fork(T);
      expect(v.configDifference).toBeNull();
      expect(v.roundTripEqualAtT).toBe(true);
      expect(v.hashDivergedAt).toBeNull();
      expect(v.encodingEqualAtEnd, v.firstDifference ?? '').toBe(true);
    });
  }

  // Mutation: delete either restore check in snapshot.ts (its case then restores).
  it('a malformed ladder is refused: a state of 3, a confidence past ONE, a negative confidence', () => {
    const cases: [string, (it: Record<string, unknown>) => void, RegExp][] = [
      ['state 3', (s) => ((s.dvContactState as Uint8Array)[4] = 3), /state 3 is not 0, 1 or 2/],
      ['past ONE', (s) => ((s.dvContact as Int32Array)[1] = ONE + 1), /confidence 65537 is outside/],
      ['negative', (s) => ((s.dvContact as Int32Array)[17] = -1), /confidence -1 is outside/],
      ['set past the count', (s) => ((s.dvContactState as Uint8Array)[5] = 1), /set past the device count 3/],
      ["the owner's own lost", (s) => ((s.dvContactState as Uint8Array)[16] = 0), /the owner does not hold its own device 0 identified/],
    ];
    for (const [name, poke, msg] of cases) {
      const w = deviceWorld();
      runDeviceWorld(w, 50);
      poke(internals(w.sim));
      expect(() => restoreSim(deviceWorld().sim, encodeSim(w.sim, {})), name).toThrow(SnapshotRefused);
      expect(() => restoreSim(deviceWorld().sim, encodeSim(w.sim, {})), name).toThrow(msg);
    }
  });
});

/** The tick (an event's `tick`, the world's tick count while it ran) the unwatched suspicion is lost, read off a fresh run. */
const LOST_TICK = 169;
/** In the attack-order case: the tick the shooter can first be given its order, and the tick the searcher finds the device. */
const FOCUS_ORDER_TICK = 51;
const FOCUS_FIND_TICK = 85;
/** In the medic case: the tick the searcher is sent east (the medic is on his way, under 5 tiles from the device), and its find. */
const MEDIC_ORDER_TICK = 42;
const MEDIC_FIND_TICK = 59;
/** The tick the carrier's search finds the device in `find()`, 3.96 tiles short of it, read off a fresh run. */
const FIND_TICK = 35;
