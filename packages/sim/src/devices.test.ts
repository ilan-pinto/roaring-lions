import { describe, expect, it } from 'vitest';
import { fx, type Fx } from './fixed';
import {
  DEVICE_WORLD_ORDER_TICK,
  DW_DEVICE,
  DW_SQUAD,
  DW_TANK,
  deviceWorld,
  runDeviceWorld,
  type DeviceWorld,
} from './device-world.test-helper';
import { DEVICE_RNG_SALT, MAX_DEVICES, deviceTypeFromJson, type DeviceTypeJson } from './devices';
import { seedStreams } from './rng';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { encodeSim, internals, restoreSim, SnapshotRefused } from './snapshot';
import { forkWitness, type ForkVerdict } from './snapshot-witness';
import type { StructureTypeJson } from './structures';

// GH-7 S1: mission-declared explosive devices (the EOD and IED design, GH-2791, §5 and §8.1 tests 1-6, 12 and 13). Every oracle
// is a literal. The world for the replays is `device-world.test-helper.ts`'s; the small worlds here each hold one question.

/** mulberry32 adds this to a stream's word on every draw: the number of draws a stream took is its word's distance in steps of it. */
const MULBERRY_STEP = 0x6d2b79f5;

/** A device with a 2-tile splash, so a unit one tile out takes exactly half (falloff 1 - 1/2). */
const WIDE: DeviceTypeJson = { ...DW_DEVICE, id: 'wide', splash_tiles: 2 };
/** A device that reaches two tiles, for the garrison case (a garrison stands at its building's centroid). */
const LONG: DeviceTypeJson = { ...DW_DEVICE, id: 'long', trigger_radius_tiles: 2 };

const BIG_SQUAD: UnitTypeJson = { ...DW_SQUAD, id: 'big_squad', hull: { hp: 1000, armor: { front: 10, side: 10, rear: 10 } }, abilities: ['garrison'] };
/** Every arc 400: the device's 120 cannot come through, so the hull path ends in a bounce. */
const BUNKER_TANK: UnitTypeJson = { ...DW_TANK, id: 'bunker_tank', hull: { hp: 1000, armor: { front: 400, side: 400, rear: 400 } } };
const HELI: UnitTypeJson = {
  id: 'heli', role: 'gunship', hull: { hp: 640, armor: { front: 45, side: 28, rear: 20 } },
  mobility: { speed_tiles_s: 3.4, turn_rate_deg_s: 110, domain: 'air' }, sensors: { optics: 1.6, sight_tiles: 15, signature: 1.2 },
};
const JEEP: UnitTypeJson = {
  id: 'jeep', role: 'technical', hull: { hp: 500, armor: { front: 12, side: 8, rear: 8 }, transport_slots: 2 },
  mobility: { speed_tiles_s: 2.8, turn_rate_deg_s: 150 }, sensors: { optics: 1, sight_tiles: 9, signature: 0.8 },
};
const HOUSE: StructureTypeJson = { id: 'house', hp_per_tile: 260, garrison_slots: 2 };

interface Small {
  sim: Sim;
  squad: number;
  tank: number;
  bunker: number;
  heli: number;
  jeep: number;
}

/** mulberry32's next u32 from a stream word, written out from the algorithm (the test's own oracle: it does not call the sim's). */
function mulberry32(state: number): number {
  const a = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = ((t + Math.imul(t ^ (t >>> 7), 61 | t)) | 0) ^ t;
  return (t ^ (t >>> 14)) >>> 0;
}

/** The standard normal's cumulative curve, in floating point (Abramowitz and Stegun 26.2.17, good to 1e-7). */
function phi(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

function small(seed = 77): Small {
  const sim = new Sim({ seed, width: 24, height: 12, capacity: 32 });
  const t: Small = {
    sim,
    squad: sim.addUnitType(BIG_SQUAD),
    tank: sim.addUnitType(DW_TANK),
    bunker: sim.addUnitType(BUNKER_TANK),
    heli: sim.addUnitType(HELI),
    jeep: sim.addUnitType(JEEP),
  };
  sim.addDeviceType(DW_DEVICE);
  sim.addDeviceType(WIDE);
  sim.addDeviceType(LONG);
  return t;
}

/** Tile (tx, ty)'s centre, plus an offset in tiles. */
const at = (tiles: number): Fx => fx.from(tiles);

function step(sim: Sim, ticks = 1): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...sim.tick());
  return out;
}

const detonations = (events: SimEvent[]): Extract<SimEvent, { kind: 'deviceDetonated' }>[] =>
  events.filter((e): e is Extract<SimEvent, { kind: 'deviceDetonated' }> => e.kind === 'deviceDetonated');

const hp = (sim: Sim, id: number): number => (internals(sim).hp as Int32Array)[id];
const unitStreams = (sim: Sim): Uint32Array => (internals(sim).rng as { state: Uint32Array }).state.slice();
const deviceStreams = (sim: Sim): Uint32Array => (internals(sim).dvRng as Uint32Array).slice();

describe('device types and placement', () => {
  // Mutation: drop the radius check in deviceTypeFromJson.
  it('a type converts to Q16.16 at registration, and a trigger radius outside (0, 2] is refused', () => {
    const t = deviceTypeFromJson(DW_DEVICE);
    expect(t.triggerSq).toBe(36864); // 0.75^2 = 0.5625 tile^2
    expect(t.splash).toBe(104858); // 1.6 tiles
    expect(t.damage).toBe(27525120); // 420
    expect(t.penetration).toBe(7864320); // 120
    expect(t.suppression).toBe(5898240); // 90
    expect(() => deviceTypeFromJson({ ...DW_DEVICE, trigger_radius_tiles: 0 })).toThrow(/trigger_radius_tiles/);
    expect(() => deviceTypeFromJson({ ...DW_DEVICE, trigger_radius_tiles: 2.5 })).toThrow(/trigger_radius_tiles/);
    expect(() => deviceTypeFromJson({ ...DW_DEVICE, signature: 1.5 })).toThrow(/signature/);
  });

  // Mutation: drop the tickCount check in addDevice (the late placement is then accepted).
  it('addDevice places on a tile centre before the first tick, and refuses after it, on a blocked or off-map tile, an unknown type, a bad side or a full table', () => {
    const w = small();
    const d = w.sim.addDevice('dw_charge', 5, 6, 1);
    expect(d).toBe(0);
    expect(w.sim.deviceInfo(d)).toEqual({ x: 360448, y: 425984, typeId: 'dw_charge', owner: 1 }); // (5.5, 6.5)
    expect(w.sim.deviceAlive(d)).toBe(true);
    expect(() => w.sim.addDevice('nope', 6, 6, 1)).toThrow(/unknown device type/);
    expect(() => w.sim.addDevice('dw_charge', 6, 6, 2)).toThrow(/owner/);
    expect(() => w.sim.addDevice('dw_charge', 24, 6, 1)).toThrow(/off the map/);
    w.sim.setBlocked(7, 6, true);
    expect(() => w.sim.addDevice('dw_charge', 7, 6, 1)).toThrow(/blocked/);
    for (let k = 1; k < MAX_DEVICES; k++) w.sim.addDevice('dw_charge', k, 1, 1);
    expect(w.sim.deviceCount).toBe(16);
    expect(() => w.sim.addDevice('dw_charge', 20, 2, 1)).toThrow(/at most 16/);
    const late = small();
    step(late.sim);
    expect(() => late.sim.addDevice('dw_charge', 5, 6, 1)).toThrow(/before the first tick/);
    expect(() => late.sim.addDeviceType(DW_DEVICE)).toThrow(/already registered/);
  });

  // Mutation: XOR nothing into the device seed (`config.seed ^ 0`): stream 0 then equals the units' stream 0.
  it('the device streams are salted apart from the unit streams', () => {
    const w = small(1234);
    const expected = new Uint32Array(MAX_DEVICES);
    seedStreams(expected, 1234 ^ 0x44564347);
    expect(DEVICE_RNG_SALT).toBe(0x44564347);
    expect(Array.from(deviceStreams(w.sim))).toEqual(Array.from(expected));
    expect(deviceStreams(w.sim)[0]).not.toBe(unitStreams(w.sim)[0]);
  });
});

describe('the trigger (test 1)', () => {
  // Each case puts a unit on device 0's tile centre at tick 0 and runs one tick.
  function onDevice(side: number, type: (w: Small) => number): { w: Small; id: number; events: SimEvent[] } {
    const w = small();
    w.sim.addDevice('dw_charge', 6, 5, 1);
    const id = w.sim.spawn(type(w), side, at(6.5), at(5.5));
    return { w, id, events: step(w.sim) };
  }

  // Mutation: `s === owner` dropped from the side test (the owner's squad then sets it off).
  it('an opposing ground unit sets it off; the owner, a civilian and an aircraft do not', () => {
    const enemy = onDevice(0, (w) => w.squad);
    expect(detonations(enemy.events).map((e) => [e.device, e.trigger])).toEqual([[0, enemy.id]]);
    expect(enemy.w.sim.deviceAlive(0)).toBe(false);
    for (const side of [1, 2]) {
      const quiet = onDevice(side, (w) => w.squad);
      expect(detonations(quiet.events), `side ${side}`).toEqual([]);
      expect(quiet.w.sim.deviceAlive(0)).toBe(true);
    }
    const air = onDevice(0, (w) => w.heli);
    expect(air.w.sim.isAirborne(air.id)).toBe(true);
    expect(detonations(air.events)).toEqual([]);
  });

  // Mutation: `this.tunnelIn[i] >= 0` dropped from the containment test.
  it('a unit below ground does not set it off', () => {
    const w = small();
    w.sim.addDevice('dw_charge', 6, 5, 1);
    w.sim.addTunnel({ id: 'r', points: [[3, 5], [10, 5]], dig_tiles_per_s: 1, pre_dug: true });
    const id = w.sim.spawn(w.squad, 0, at(6.5), at(5.5));
    w.sim.putInTunnel(id, 0);
    expect(detonations(step(w.sim, 20))).toEqual([]);
    expect(w.sim.deviceAlive(0)).toBe(true);
  });

  // Mutation: `this.carriedBy[i] >= 0` dropped (the rider, the lower id, is then the trigger).
  it('a carried unit does not, and its carrier does: the rider has the lower id, and the trigger is the carrier', () => {
    const w = small();
    w.sim.addDevice('dw_charge', 6, 5, 1);
    const rider = w.sim.spawn(w.squad, 0, at(6.5), at(5.5));
    const jeep = w.sim.spawn(w.jeep, 0, at(6.5), at(5.5));
    expect(w.sim.embarkAtSpawn(jeep, rider)).toBe(true);
    expect(rider).toBeLessThan(jeep);
    expect(detonations(step(w.sim)).map((e) => e.trigger)).toEqual([jeep]);
  });

  // Mutation: `this.garrisonedIn[i] >= 0` dropped (the garrison, at the house's centroid 1.58 tiles from the device, sets it off).
  it('a garrisoned unit does not set it off, though it stands inside the radius', () => {
    const w = small();
    const house = w.sim.addStructureType(HOUSE);
    const tiles = [4 * 24 + 10, 4 * 24 + 11, 5 * 24 + 10, 5 * 24 + 11];
    const s = w.sim.addStructure(house, tiles);
    w.sim.addDevice('long', 12, 5, 1); // (12.5, 5.5): 2.5 tile^2 from the centroid (11, 5), inside 2 tiles (4 tile^2)
    const id = w.sim.spawn(w.squad, 0, at(7.5), at(5.5)); // 25 tile^2 out
    w.sim.queueCommand({ kind: 'garrison', ids: [id], structure: s });
    const events: SimEvent[] = [];
    for (let k = 0; k < 400 && w.sim.state.garrisonedIn[id] !== s; k++) events.push(...w.sim.tick());
    expect(w.sim.state.garrisonedIn[id]).toBe(s);
    expect(w.sim.state.posX[id]).toBe(at(11));
    events.push(...step(w.sim, 60));
    expect(detonations(events)).toEqual([]);
    expect(w.sim.deviceAlive(0)).toBe(true);
  });

  // Mutation: the wound clause dropped.
  it('a wounded man down on the spot does not set it off', () => {
    const w = small();
    w.sim.addDevice('dw_charge', 6, 5, 1);
    const id = w.sim.spawn(w.squad, 0, at(6.5), at(5.5));
    (internals(w.sim).woundState as Uint8Array)[id] = 1; // WOUND_DOWN
    expect(detonations(step(w.sim))).toEqual([]);
  });

  // Mutation: `> triggerSq` read as `>= triggerSq` (the unit 0.75 tiles out no longer sets it off).
  it('the radius is inclusive: 0.75 tiles out sets it off, 0.80 does not', () => {
    const edge = small();
    edge.sim.addDevice('dw_charge', 6, 5, 1);
    edge.sim.spawn(edge.squad, 0, at(7.25), at(5.5));
    expect(detonations(step(edge.sim))).toHaveLength(1);
    const out = small();
    out.sim.addDevice('dw_charge', 6, 5, 1);
    out.sim.spawn(out.squad, 0, at(7.3), at(5.5));
    expect(detonations(step(out.sim))).toEqual([]);
  });
});

describe('who and when (test 2)', () => {
  // Mutation: the `break` after a detonation dropped (the second unit then sets the spent device off again).
  it('the lowest id wins, and a device fires once however long a unit stands on it', () => {
    const w = small();
    w.sim.addDevice('dw_charge', 6, 5, 1);
    const a = w.sim.spawn(w.squad, 0, at(6.5), at(5.5));
    w.sim.spawn(w.squad, 0, at(6.5), at(5.8));
    const events = step(w.sim, 40);
    expect(detonations(events).map((e) => [e.tick, e.trigger])).toEqual([[0, a]]);
  });

  // Mutation: the devices walked from the last down (device 1 then fires first).
  it('a unit inside two radii sets both off, in device index order', () => {
    const w = small();
    w.sim.addDevice('dw_charge', 6, 5, 1);
    w.sim.addDevice('dw_charge', 7, 5, 1);
    const id = w.sim.spawn(w.squad, 0, at(7), at(5.5)); // 0.5 tiles from each
    expect(detonations(step(w.sim)).map((e) => [e.device, e.trigger])).toEqual([[0, id], [1, id]]);
  });

  // Mutation: stepDevices called before stepMovement (the event then comes a tick late).
  it('a unit that walks into the radius this tick sets it off this tick', () => {
    const w = deviceWorld();
    const r2 = fx.mul(fx.from(0.75), fx.from(0.75));
    let enteredAt = -1;
    let firedAt = -1;
    for (let t = 0; t < 120 && firedAt < 0; t++) {
      w.drive(t);
      const events = w.sim.tick();
      const dx = w.sim.state.posX[w.tank] - fx.from(8.5);
      const dy = w.sim.state.posY[w.tank] - fx.from(8.5);
      if (enteredAt < 0 && fx.mul(dx, dx) + fx.mul(dy, dy) <= r2) enteredAt = t;
      for (const e of detonations(events)) if (e.trigger === w.tank) firedAt = t;
    }
    expect(firedAt).toBe(80);
    expect(enteredAt).toBe(80);
  });
});

describe('the blast', () => {
  // Mutation: the soft trigger's damage read as `fx.mul(t.damage, HALF)`.
  it('test 3: a soft trigger takes the damage whole, a soft unit a tile out half, and nothing draws from any stream', () => {
    const w = small();
    w.sim.addDevice('wide', 6, 5, 1);
    const trig = w.sim.spawn(w.squad, 0, at(6.5), at(5.5));
    const edge = w.sim.spawn(w.squad, 1, at(7.5), at(5.5)); // the owner's own, a tile out
    const units = unitStreams(w.sim);
    const devices = deviceStreams(w.sim);
    const events = step(w.sim);
    expect(detonations(events)).toEqual([{ kind: 'deviceDetonated', tick: 0, device: 0, typeId: 'wide', x: 425984, y: 360448, trigger: trig }]);
    expect(hp(w.sim, trig)).toBe(38010880); // 1000 - 420
    expect(hp(w.sim, edge)).toBe(51773440); // 1000 - 210
    expect(Array.from(unitStreams(w.sim))).toEqual(Array.from(units));
    expect(Array.from(deviceStreams(w.sim))).toEqual(Array.from(devices));
  });

  // Mutation: the arc read as `tType.armorSide` (effectiveArmor then reads 180).
  it('test 4: a hull rolls against its lowest arc, on the device stream only: one draw for the roll, one for the component', () => {
    const w = small();
    w.sim.addDevice('dw_charge', 6, 5, 1);
    w.sim.addDevice('dw_charge', 15, 5, 1);
    const tank = w.sim.spawn(w.tank, 0, at(6.5), at(5.5));
    const units = unitStreams(w.sim);
    const devices = deviceStreams(w.sim);
    const events = step(w.sim);
    const [e] = detonations(events);
    expect(e.trigger).toBe(tank);
    expect(e.hull?.effectiveArmor).toBe(6553600); // the rear, 100: front 400, side 180
    expect(e.hull?.penetration).toBe(7864320);
    expect(e.hull?.penetrated).toBe(true);
    expect(hp(w.sim, tank)).toBeLessThan(65536000);
    expect(events.filter((x) => x.kind === 'component').map((x) => x.kind === 'component' && x.target)).toEqual([tank]);
    const after = deviceStreams(w.sim);
    expect(after[0]).toBe((devices[0] + 2 * MULBERRY_STEP) >>> 0);
    expect(after[1]).toBe(devices[1]);
    expect(Array.from(unitStreams(w.sim))).toEqual(Array.from(units));
  });

  // Mutation: `let armor = tType.armorRear` (or either comparison dropped): the side-lowest or front-lowest hull then reads another arc.
  it('test 4: the lowest arc wherever it is: the side on one hull, the front on another', () => {
    for (const [armor, lowest] of [
      [{ front: 400, side: 90, rear: 150 }, 5898240], // the side, 90
      [{ front: 70, side: 300, rear: 200 }, 4587520], // the front, 70
    ] as const) {
      const sim = new Sim({ seed: 77, width: 24, height: 12, capacity: 8 });
      const type = sim.addUnitType({ ...DW_TANK, id: 'arc_tank', hull: { hp: 1000, armor } });
      sim.addDeviceType(DW_DEVICE);
      sim.addDevice('dw_charge', 6, 5, 1);
      sim.spawn(type, 0, at(6.5), at(5.5));
      const [e] = detonations(step(sim));
      expect(e.hull?.effectiveArmor).toBe(lowest);
    }
  });

  // A squad that can lose men wounded (every shipped mission fields one) draws its OWN stream when the blast fells it, by the per-entity
  // rule (fallMan's chance; 0.5 so the roll draws, since a chance of 1 consumes none); no other unit's stream and no device stream moves.
  // So the spec's "unit streams byte-identical across a soft detonation" holds only for a type without wounds. Mutation: fallMan's chance
  // drawn on stream 0 (the other squad's) instead of the squad's.
  it('test 3: a soft trigger whose type loses men wounded draws only its own stream', () => {
    const sim = new Sim({ seed: 77, width: 24, height: 12, capacity: 16 });
    sim.addUnitType({ id: 'dw_wounded', role: 'wounded', hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true }, mobility: { speed_tiles_s: 0.12 }, sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 } });
    const squad = sim.addUnitType({ ...BIG_SQUAD, id: 'wounds_squad', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, wounds: { wound_chance: 0.5, bleed_s: 60, type: 'dw_wounded' } } });
    sim.addDeviceType(DW_DEVICE);
    sim.addDevice('dw_charge', 6, 5, 1);
    const other = sim.spawn(squad, 0, at(15.5), at(5.5));
    const trig = sim.spawn(squad, 0, at(6.5), at(5.5));
    const units = unitStreams(sim);
    const devices = deviceStreams(sim);
    expect(detonations(step(sim)).map((e) => e.trigger)).toEqual([trig]);
    const after = unitStreams(sim);
    expect(after[trig]).not.toBe(units[trig]);
    for (let i = 0; i < after.length; i++) if (i !== trig) expect(after[i], `stream ${i}`).toBe(units[i]);
    expect(after[other]).toBe(units[other]);
    expect(Array.from(deviceStreams(sim))).toEqual(Array.from(devices));
  });

  // Mutation: the bounce's suppression dropped.
  it('test 4: a bounce costs no hp, takes one draw, restarts the regen delay and shakes the crew', () => {
    const w = small();
    w.sim.addDevice('dw_charge', 6, 5, 1);
    const tank = w.sim.spawn(w.bunker, 0, at(6.5), at(5.5));
    const devices = deviceStreams(w.sim);
    const [e] = detonations(step(w.sim));
    expect(e.hull?.effectiveArmor).toBe(26214400); // 400
    expect(e.hull?.penetrated).toBe(false);
    expect(hp(w.sim, tank)).toBe(65536000);
    expect(deviceStreams(w.sim)[0]).toBe((devices[0] + MULBERRY_STEP) >>> 0);
    expect((internals(w.sim).lastDamagedTick as Int32Array)[tank]).toBe(0);
    expect(w.sim.state.suppression[tank]).toBeGreaterThan(0);
  });

  // Design test 5: the event carries the hull roll in full. Two independent oracles, neither reading the sim: the roll is the device
  // stream's own next draw (mulberry32 written out here, from the stream word read before the step), and the chance is the normal
  // curve at (penetration - armour) / (0.12 x penetration), in floating point from the authored numbers 120 and 100.
  // Mutations: the roll taken as `>>> 15`; the chance as `fx.normCdf(-z)`; `penetrated` written as `roll <= pPen` cannot be told apart
  // here (the roll is not on the edge) and is not claimed.
  it('test 5: the event carries the roll and its chance: the device stream\'s own draw against the curve at 120 on 100', () => {
    const w = small();
    w.sim.addDevice('dw_charge', 6, 5, 1);
    w.sim.spawn(w.tank, 0, at(6.5), at(5.5));
    const before = deviceStreams(w.sim)[0];
    const [e] = detonations(step(w.sim));
    expect(e.hull?.roll).toBe(mulberry32(before) >>> 16);
    const z = (120 - 100) / (0.12 * 120);
    expect((e.hull?.pPen ?? 0) / 65536).toBeCloseTo(phi(z), 2); // 0.918
    expect(e.hull?.pPen).toBeGreaterThan(0.9 * 65536);
    expect(e.hull?.pPen).toBeLessThan(0.93 * 65536);
    expect(e.hull?.penetrated).toBe((e.hull?.roll ?? 0) < (e.hull?.pPen ?? 0));
  });

  // The other end of the curve: 120 on 400 is nineteen deviations short, so the chance is nil and any roll bounces.
  // Mutation: the bounce's event written with `penetrated: true`.
  it('test 5: a bounce\'s event says so: a nil chance at 120 on 400, the same stream\'s draw, not penetrated', () => {
    const w = small();
    w.sim.addDevice('dw_charge', 6, 5, 1);
    w.sim.spawn(w.bunker, 0, at(6.5), at(5.5));
    const before = deviceStreams(w.sim)[0];
    const [e] = detonations(step(w.sim));
    expect(e.hull?.roll).toBe(mulberry32(before) >>> 16);
    expect(e.hull?.pPen).toBeLessThan(66); // under a thousandth
    expect(e.hull?.penetrated).toBe(false);
  });

  // Mutation: splashDirect given the owner's side to skip (a side filter): the owner's squad is then unhurt.
  it('test 5: the splash has no side filter: the owner\'s squad is hurt, a hull in it is shaken and not hurt; no impact event', () => {
    const w = deviceWorld();
    const before = { squad: hp(w.sim, w.ownSquad), tank: hp(w.sim, w.ownTank) };
    const events: SimEvent[] = [];
    for (let t = 0; t < 120; t++) {
      w.drive(t);
      events.push(...w.sim.tick());
    }
    expect(detonations(events).map((e) => [e.tick, e.device, e.trigger])).toEqual([[80, 1, w.tank], [97, 0, w.squad]]);
    expect(before.squad).toBe(26214400);
    expect(hp(w.sim, w.ownSquad)).toBeLessThan(26214400);
    expect(hp(w.sim, w.ownTank)).toBe(65536000);
    expect(w.sim.state.suppression[w.ownTank]).toBeGreaterThan(0);
    expect(events.filter((e) => e.kind === 'impact')).toEqual([]);
    expect(events.some((e) => e.kind === 'destroyed' && e.entity === w.squad && e.by === -1)).toBe(true);
  });
});

describe('the hash gate (test 12)', () => {
  // Mutation: the device block folded unconditionally (the type-only world's hash then moves).
  it('registering a type moves nothing; placing a device folds the block', () => {
    const bare = new Sim({ seed: 9, width: 24, height: 12, capacity: 16 });
    const typed = new Sim({ seed: 9, width: 24, height: 12, capacity: 16 });
    typed.addDeviceType(DW_DEVICE);
    // A literal, because the two worlds above both seed the device streams: a fold that ran unconditionally would move both alike.
    // 2903341398 is read off a fresh run with the fold gated; with it unconditional it reads otherwise (watched).
    expect(bare.hash()).toBe(2903341398);
    expect(typed.hash()).toBe(bare.hash());
    const placed = new Sim({ seed: 9, width: 24, height: 12, capacity: 16 });
    placed.addDeviceType(DW_DEVICE);
    placed.addDevice('dw_charge', 3, 3, 1);
    expect(placed.hash()).not.toBe(bare.hash());
  });

  // Mutation: any one column's line deleted from the fold.
  it('every device column is in the fold', () => {
    for (const col of ['dvAlive', 'dvX', 'dvY', 'dvType', 'dvOwner', 'dvRng'] as const) {
      const w = deviceWorld();
      const base = w.sim.hash();
      const arr = internals(w.sim)[col] as Int32Array;
      arr[2] = arr[2] ^ 1;
      expect(w.sim.hash(), col).not.toBe(base);
    }
    const w = deviceWorld();
    const base = w.sim.hash();
    (internals(w.sim) as { dvCount: number }).dvCount = 2;
    expect(w.sim.hash(), 'dvCount').not.toBe(base);
  });
});

describe('the snapshot (test 13)', () => {
  // Mutation: drop the `dvAlive` row from snapshot-schema.ts. The restored device 1 is armed again and the tank sets it off twice.
  const fork = (T: number): ForkVerdict<DeviceWorld> =>
    forkWitness<DeviceWorld>({ build: () => deviceWorld(), drive: (world, t) => world.drive(t), T, horizon: 120, hashEvery: 4 });
  for (const [label, T] of [
    ['before the order', 5],
    ['the tank a tick short of device 1', 79],
    ['device 1 spent, device 0 armed', 81],
    ['both spent, device 2 armed', 98],
    ['late', 250],
  ] as const) {
    it(`a snapshot cut ${label} (T = ${T}) restores to the uninterrupted run`, () => {
      const v = fork(T);
      expect(v.configDifference).toBeNull();
      expect(v.roundTripEqualAtT).toBe(true);
      expect(v.hashDivergedAt).toBeNull();
      expect(v.encodingEqualAtEnd, v.firstDifference ?? '').toBe(true);
    });
  }

  it('the world the forks cut is the one the replay pins: the order goes out at tick 10', () => {
    expect(DEVICE_WORLD_ORDER_TICK).toBe(10);
  });

  // Mutation: delete any one restore check in snapshot.ts (its case then restores).
  it('a malformed table is refused: an armed flag of 2, an armed slot past the count, an unregistered type, a bad owner, a count past the table, devices with the fold off', () => {
    const cases: [string, (it: Record<string, unknown>) => void, RegExp][] = [
      ['flag 2', (s) => ((s.dvAlive as Uint8Array)[0] = 2), /armed flag 2/],
      ['armed past the count', (s) => ((s.dvAlive as Uint8Array)[5] = 1), /armed past the device count/],
      ['unregistered type', (s) => ((s.dvType as Int16Array)[0] = 3), /type 3 is not registered/],
      ['owner 2', (s) => ((s.dvOwner as Uint8Array)[1] = 2), /owner 2/],
      ['count 17', (s) => (s.dvCount = 17), /device count 17/],
      ['fold off', (s) => (s.devLive = false), /devLive false/],
    ];
    for (const [name, poke, msg] of cases) {
      const w = deviceWorld();
      runDeviceWorld(w, 30);
      poke(internals(w.sim));
      expect(() => restoreSim(deviceWorld().sim, encodeSim(w.sim, {})), name).toThrow(SnapshotRefused);
      expect(() => restoreSim(deviceWorld().sim, encodeSim(w.sim, {})), name).toThrow(msg);
    }
  });
});
