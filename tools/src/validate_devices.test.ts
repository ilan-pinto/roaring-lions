// GH-7 S4: tools/validate_devices.mjs, the authoring guards on explosive devices (the EOD and IED design, GH-2791, section
// 3.4), and rule T3 (GH-7 S3's note 1): a defuse team must stop short of the device's trigger radius. Every rule has a
// fixture that turns it red beside the fixture that stays green, and every oracle is a literal.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyTerrain, deviceTypes, parseMap, structures as structureCatalogue, units } from '@lions/data';
import { maps, missions } from '@lions/data/content';
import {
  DEFUSE_REACH_TILES,
  DEVICE_CLEARANCE_TILES,
  MAX_DEVICES,
  TICKS_PER_SECOND,
  deviceFailures,
  deviceTypeFailures,
  garrisonDoors,
} from '../validate_devices.mjs';
import { MAX_DEVICES as SIM_MAX_DEVICES } from '../../packages/sim/src/devices';
import { DEFUSE_RANGE_SQ } from '../../packages/sim/src/tuning';
import { Sim, TICKS_PER_SECOND as SIM_TICKS_PER_SECOND, type UnitTypeJson } from '../../packages/sim/src/sim';
import { fx } from '../../packages/sim/src/fixed';
import { MissionRuntime, type MissionJson } from '../../packages/sim/src/mission';
import { missionStage } from './mission-harness';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel: string): unknown => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));

const unitsById = new Map(Object.values(units).map((u) => [u.id, u as unknown]));
const STRUCTURES = (read('data/structures.json') as { types: Record<string, unknown> }).types;
const MUNITIONS = new Set(Object.keys((read('data/vfx/munitions.json') as { classes: Record<string, unknown> }).classes));
const CATALOGUE = read('data/devices.json') as { types: Record<string, Record<string, unknown>> };

describe('the constants are the sim`s', () => {
  it('MAX_DEVICES is the sim`s device table, 16', () => {
    expect(MAX_DEVICES).toBe(16);
    expect(SIM_MAX_DEVICES).toBe(16);
  });
  it('the defuse reach is DEFUSE_RANGE_SQ = 65536 (1 tile squared, Q16.16)', () => {
    expect(DEFUSE_REACH_TILES).toBe(1);
    expect(DEFUSE_RANGE_SQ).toBe(65536);
    expect(DEFUSE_REACH_TILES * DEFUSE_REACH_TILES * 65536).toBe(DEFUSE_RANGE_SQ);
  });
  it('a second is 20 ticks', () => {
    expect(TICKS_PER_SECOND).toBe(20);
    expect(SIM_TICKS_PER_SECOND).toBe(20);
  });
});

describe('the shipped catalogue and missions pass', () => {
  it('data/devices.json breaks no catalogue rule against the shipped units and munition classes', () => {
    expect(deviceTypeFailures(CATALOGUE, unitsById.values(), MUNITIONS, 'data/devices.json')).toEqual([]);
  });
  it('the Yahalom squad carries defuse (the lead`s D1), at 0.85 tiles a second', () => {
    const y = units.yahalom_squad as { abilities: string[]; mobility: { speed_tiles_s: number } };
    expect(y.abilities).toContain('defuse');
    expect(y.mobility.speed_tiles_s).toBe(0.85);
  });
  it('no shipped mission breaks a placement rule', () => {
    const out: string[] = [];
    // How many devices the sweep really read: `deviceFailures` returns at once for a mission that places none, so a count of
    // MISSIONS passed says nothing (GH-2829; before the pilot this row read nothing at all).
    const read: Record<string, number> = {};
    for (const [id, m] of Object.entries(missions)) {
      const map = (maps as Record<string, unknown>)[(m as { map: { file: string } }).map.file];
      expect(map, id).toBeDefined();
      const devices = (m as { devices?: { at: [number, number] }[] }).devices ?? [];
      out.push(...deviceFailures(m, map, STRUCTURES, CATALOGUE.types, unitsById, id));
      if (devices.length === 0) continue;
      read[id] = devices.length;
      // The same mission with its first device put on the player's start is refused, so the rules do run on it.
      const start = (m as unknown as { map: { player_start: [number, number] } }).map.player_start;
      const bad = { ...(m as object), devices: [{ ...devices[0], at: start }, ...devices.slice(1)] };
      expect(deviceFailures(bad, map, STRUCTURES, CATALOGUE.types, unitsById, id).join('\n'), id).toContain('tiles from the player start');
    }
    // A tripwire: the next mission to place a device, or a fourth one in the pilot, changes this literal and so reads this row.
    expect(read).toEqual({ beit_sahwan_4_subterranean: 3 });
    expect(out).toEqual([]);
  });
});

describe('the catalogue rules (T1-T3)', () => {
  const one = (over: Record<string, unknown>, key = 'roadside_charge'): unknown => ({
    types: { [key]: { ...CATALOGUE.types.roadside_charge, ...over } },
  });
  const yahalom = [units.yahalom_squad as unknown];

  it('T1: the id is the key', () => {
    expect(deviceTypeFailures(one({}), yahalom, MUNITIONS, 'f')).toEqual([]);
    expect(deviceTypeFailures(one({}, 'other_key'), yahalom, MUNITIONS, 'f')).toEqual([
      'f: device type "other_key" has id "roadside_charge" -- the id is its key',
    ]);
  });

  it('T2: the munition is a class of data/vfx/munitions.json', () => {
    expect(deviceTypeFailures(one({ munition: 'vest' }), yahalom, MUNITIONS, 'f')).toEqual([]);
    expect(deviceTypeFailures(one({ munition: 'fireworks' }), yahalom, MUNITIONS, 'f')).toEqual([
      'f: device type "roadside_charge" names munition "fireworks", which is no class of data/vfx/munitions.json',
    ]);
  });

  it('T3: radius + the Yahalom step (0.0425) + 1/256 under 1 tile passes; at 1 or over is refused', () => {
    // With the 1/256 (0.00390625) margin: 0.95 sums to 0.99640625; 0.953 to 0.99940625, the last thousandth that passes;
    // 0.954 to 1.00040625; 0.96 to 1.00640625.
    expect(deviceTypeFailures(one({ trigger_radius_tiles: 0.95 }), yahalom, MUNITIONS, 'f')).toEqual([]);
    expect(deviceTypeFailures(one({ trigger_radius_tiles: 0.953 }), yahalom, MUNITIONS, 'f')).toEqual([]);
    expect(deviceTypeFailures(one({ trigger_radius_tiles: 0.954 }), yahalom, MUNITIONS, 'f')).toHaveLength(1);
    expect(deviceTypeFailures(one({ trigger_radius_tiles: 0.96 }), yahalom, MUNITIONS, 'f')).toEqual([
      'f: device type "roadside_charge": trigger radius 0.96 + "yahalom_squad"\'s step 0.0425 a tick (+ 1/256) reaches the defuse reach of 1 tile -- the team sent to defuse it could set it off on its stopping tick',
    ]);
  });

  it('T3 reads every carrier: a faster one refuses a radius the Yahalom team clears; a non-carrier counts for nothing', () => {
    const fast = { id: 'fast_eod', abilities: ['defuse'], mobility: { speed_tiles_s: 4 } }; // 0.2 a tick
    const fastNoDefuse = { ...fast, id: 'fast_rifles', abilities: ['garrison'] };
    expect(deviceTypeFailures(one({ trigger_radius_tiles: 0.8 }), [...yahalom, fastNoDefuse], MUNITIONS, 'f')).toEqual([]);
    expect(deviceTypeFailures(one({ trigger_radius_tiles: 0.8 }), [...yahalom, fast], MUNITIONS, 'f')).toEqual([
      'f: device type "roadside_charge": trigger radius 0.8 + "fast_eod"\'s step 0.2000 a tick (+ 1/256) reaches the defuse reach of 1 tile -- the team sent to defuse it could set it off on its stopping tick',
    ]);
  });
});

/** A 24 x 24 open map: a `^` at (18, 3), a `#` (concrete, 2 slots) at (19, 3), a `=` wall (no slots) at (2, 10), three
 *  `q` sandbag posts (1 slot, `per_tile`) at (10..12, 8), and a marker `rv` at (2, 20). */
function map(): unknown {
  const sym = (x: number, y: number): string =>
    y === 3 && x === 18 ? '^' : y === 3 && x === 19 ? '#' : y === 10 && x === 2 ? '=' : y === 8 && x >= 10 && x <= 12 ? 'q' : '.';
  const rows = Array.from({ length: 24 }, (_, y) => Array.from({ length: 24 }, (_, x) => sym(x, y)).join(''));
  return { width: 24, height: 24, rows, markers: { rv: [2, 20] }, zones: {} };
}
/** Player start (2, 2), the Yahalom squad there; one device at (14, 14), tagged. Clean under every rule. */
function mission(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    map: { file: 'm', player_start: [2, 2] },
    starting_force: [{ unit: 'yahalom_squad', count: 1 }],
    devices: [{ type: 'roadside_charge', at: [14, 14], tag: 'belt_1' }],
    ...over,
  };
}
const check = (m: unknown): string[] => deviceFailures(m, map(), STRUCTURES, CATALOGUE.types, unitsById, 'm.json');

describe('the placement rules (1-6)', () => {
  it('the clean fixture passes, and a mission with no devices is not read at all', () => {
    expect(check(mission())).toEqual([]);
    expect(check({ map: { file: 'm' }, starting_force: [{ unit: 'inf_squad', count: 1 }] })).toEqual([]);
  });

  it('1: an unknown type', () => {
    expect(check(mission({ devices: [{ type: 'mystery', at: [14, 14] }] }))).toEqual([
      'm.json: device 0 ("mystery" at [14,14]) names no type of data/devices.json',
    ]);
  });

  it('1: a repeated device tag', () => {
    const two = [
      { type: 'roadside_charge', at: [14, 14], tag: 'belt_1' },
      { type: 'roadside_charge', at: [16, 14], tag: 'belt_2' },
    ];
    expect(check(mission({ devices: two }))).toEqual([]);
    expect(check(mission({ devices: [two[0], { ...two[1], tag: 'belt_1' }] }))).toEqual([
      'm.json: device 1 ("roadside_charge" at [16,14]) repeats the device tag "belt_1"',
    ]);
  });

  it('2: off the map', () => {
    expect(check(mission({ devices: [{ type: 'roadside_charge', at: [23, 23] }] }))).toEqual([]);
    expect(check(mission({ devices: [{ type: 'roadside_charge', at: [24, 14] }] }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [24,14]) is off the 24x24 map',
    ]);
    expect(check(mission({ devices: [{ type: 'roadside_charge', at: [14, 24] }] }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [14,24]) is off the 24x24 map',
    ]);
  });

  it('2: on a rock ridge or a structure symbol', () => {
    expect(check(mission({ devices: [{ type: 'roadside_charge', at: [17, 3] }] }))).toEqual([]);
    expect(check(mission({ devices: [{ type: 'roadside_charge', at: [18, 3] }] }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [18,3]) stands on "^", a blocked tile',
    ]);
    expect(check(mission({ devices: [{ type: 'roadside_charge', at: [19, 3] }] }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [19,3]) stands on "#", a blocked tile',
    ]);
  });

  it('2: inside a structure the mission raises (default size 2 x 2, and an authored size)', () => {
    const structures = [{ type: 'camp', at: [13, 13] }];
    expect(check(mission({ structures, devices: [{ type: 'roadside_charge', at: [15, 15] }] }))).toEqual([]);
    expect(check(mission({ structures }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [14,14]) lies inside a structure the mission raises at [13,13]',
    ]);
    expect(check(mission({ structures: [{ type: 'camp', at: [12, 12], size: [3, 3] }] }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [14,14]) lies inside a structure the mission raises at [12,12]',
    ]);
  });

  it('2: on the door of a building a unit can garrison (the map`s `#` at (19, 3): its first open ring tile is (18, 2))', () => {
    // Each sandbag post is its own structure (`per_tile`), so each has a door; the wall has no slots and no door.
    expect([...garrisonDoors(mission(), map(), STRUCTURES)].sort()).toEqual(['10,7', '11,7', '18,2', '9,7']);
    expect(check(mission({ devices: [{ type: 'roadside_charge', at: [20, 2] }] }))).toEqual([]);
    expect(check(mission({ devices: [{ type: 'roadside_charge', at: [18, 2] }] }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [18,2]) is on the exit tile of a building a unit can garrison -- a unit stepping out lands on it',
    ]);
  });

  it('2: the door of a garrisonable structure the mission raises; a wall (no slots) has none', () => {
    // A camp (3 slots) at [13,13], default 2 x 2: its ring starts at (12, 12). A wall run has no garrison, so no door.
    const camp = [{ type: 'camp', at: [13, 13] }];
    expect([...garrisonDoors(mission({ structures: camp }), map(), STRUCTURES)].sort()).toEqual(['10,7', '11,7', '12,12', '18,2', '9,7']);
    expect([...garrisonDoors(mission({ structures: [{ type: 'wall', at: [13, 13] }] }), map(), STRUCTURES)].sort()).toEqual(['10,7', '11,7', '18,2', '9,7']);
    // A raised `per_tile` run is one structure a tile: two sandbag posts at [6,14] size [2,1] have doors (5,13) and (6,13).
    expect([...garrisonDoors(mission({ structures: [{ type: 'sandbag_post', at: [6, 14], size: [2, 1] }] }), map(), STRUCTURES)].sort()).toEqual(['10,7', '11,7', '18,2', '5,13', '6,13', '9,7']);
    // A raised footprint closes tiles of another building's ring: a camp over (17..18, 1..2) moves the `#`'s door to (19, 2).
    expect([...garrisonDoors(mission({ structures: [{ type: 'camp', at: [17, 1] }] }), map(), STRUCTURES)].sort()).toEqual(['10,7', '11,7', '16,0', '19,2', '9,7']);
    expect(check(mission({ structures: camp, devices: [{ type: 'roadside_charge', at: [12, 12] }] }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [12,12]) is on the exit tile of a building a unit can garrison -- a unit stepping out lands on it',
    ]);
  });

  it(`3: within ${DEVICE_CLEARANCE_TILES} tiles of the player start`, () => {
    // The one body stands on the start (2, 2). At (4, 5) the device's centre (4.5, 5.5) is 4.30 from it; at (3, 5), (3.5, 5.5)
    // is 3.81 from it, so both the body and the start are named.
    expect(check(mission({ devices: [{ type: 'roadside_charge', at: [4, 5] }] }))).toEqual([]);
    expect(check(mission({ devices: [{ type: 'roadside_charge', at: [3, 5] }] }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [3,5]) is 3.81 tiles from yahalom_squad#0 -- a device stays more than 4 tiles from the start',
      'm.json: device 0 ("roadside_charge" at [3,5]) is 3.81 tiles from the player start -- a device stays more than 4 tiles from the start',
    ]);
  });

  it('3: within 4 tiles of a starting_force body away from the start (a marker, then the spread)', () => {
    // Three bodies from marker rv (2, 20), centred (2.5, 20.5), 1.25 apart east: the third at (5.0, 20.5).
    const force = [{ unit: 'yahalom_squad', count: 1 }, { unit: 'inf_squad', count: 3, marker: 'rv' }];
    expect(check(mission({ starting_force: force, devices: [{ type: 'roadside_charge', at: [9, 20] }] }))).toEqual([]);
    expect(check(mission({ starting_force: force, devices: [{ type: 'roadside_charge', at: [8, 20] }] }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [8,20]) is 3.50 tiles from inf_squad#2 -- a device stays more than 4 tiles from the start',
    ]);
  });

  it('3: exactly 4 tiles is within; 5 is clear', () => {
    // One body at marker rv's centre (2.5, 20.5); the device's centre at (6.5, 20.5) is 4.00 off, at (7.5, 20.5) 5.00.
    const force = [{ unit: 'yahalom_squad', count: 1 }, { unit: 'inf_squad', count: 1, marker: 'rv' }];
    expect(check(mission({ starting_force: force, devices: [{ type: 'roadside_charge', at: [7, 20] }] }))).toEqual([]);
    expect(check(mission({ starting_force: force, devices: [{ type: 'roadside_charge', at: [6, 20] }] }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [6,20]) is 4.00 tiles from inf_squad#0 -- a device stays more than 4 tiles from the start',
    ]);
  });

  it('3: within 4 tiles of where an officer slot starts its officer (GH-298 S7), and only when there is a slot', () => {
    // He starts on marker rv's centre (2.5, 20.5), with the whole force at (2, 2).
    const under = { officer_at: 'rv', devices: [{ type: 'roadside_charge', at: [2, 20] }] };
    expect(check(mission({ ...under, officer_slots: 1 }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [2,20]) is 0.00 tiles from the officer\'s start "rv" -- a device stays more than 4 tiles from the start',
    ]);
    expect(check(mission({ ...under, officer_slots: 1, devices: [{ type: 'roadside_charge', at: [7, 20] }] }))).toEqual([]);
    expect(check(mission({ ...under, officer_slots: 0 }))).toEqual([]);
  });

  it('4: a defuse carrier is fielded, in the starting force, as a passenger, or by a reinforce trigger', () => {
    const rifles = [{ unit: 'inf_squad', count: 1 }];
    expect(check(mission({ starting_force: rifles }))).toEqual([
      'm.json: places 1 device(s) but fields no unit with the "defuse" ability (starting_force or a reinforce trigger)',
    ]);
    const carried = [{ unit: 'apc_eitan', count: 1, passengers: [{ unit: 'yahalom_squad', count: 1 }] }];
    expect(check(mission({ starting_force: carried }))).toEqual([]);
    const reinforce = [{ id: 'eod', label: 'The engineers arrive', on: { kind: 'timer_s', value: 30 }, do: { kind: 'reinforce', units: [{ unit: 'yahalom_squad', count: 1, at: [2, 2] }] } }];
    expect(check(mission({ starting_force: rifles, triggers: reinforce }))).toEqual([]);
    // A spawn trigger is side 1's: it fields no carrier for the player.
    const spawn = [{ ...reinforce[0], do: { ...reinforce[0].do, kind: 'spawn' } }];
    expect(check(mission({ starting_force: rifles, triggers: spawn }))).toEqual([
      'm.json: places 1 device(s) but fields no unit with the "defuse" ability (starting_force or a reinforce trigger)',
    ]);
  });

  it(`5: at most ${MAX_DEVICES}`, () => {
    const belt = (n: number): unknown[] => Array.from({ length: n }, (_, k) => ({ type: 'roadside_charge', at: [6 + k, 16] }));
    expect(check(mission({ devices: belt(16) }))).toEqual([]);
    expect(check(mission({ devices: belt(17) }))).toEqual(['m.json: 17 devices -- at most 16 (the sim\'s device table)']);
  });

  it('6: a device tag that a unit placement also carries', () => {
    const tagged = [{ unit: 'yahalom_squad', count: 1, tag: 'eod_lead' }];
    expect(check(mission({ starting_force: tagged }))).toEqual([]);
    expect(check(mission({ starting_force: tagged, devices: [{ type: 'roadside_charge', at: [14, 14], tag: 'eod_lead' }] }))).toEqual([
      'm.json: device 0 ("roadside_charge" at [14,14]) has tag "eod_lead", which a unit placement also carries',
    ]);
  });
});

// T3's premise, in the sim, on the shipped numbers: the Yahalom squad, ordered onto a found `roadside_charge` from sixteen
// directions, clears it every time; the same approaches onto the same device with its trigger radius raised past what T3
// allows set it off. The bound the validator holds is the one the sim needs.
describe('T3 in the sim: a Yahalom team never sets off the roadside charge it is sent to clear', () => {
  const YAHALOM = units.yahalom_squad as unknown as UnitTypeJson;
  const CHARGE = deviceTypes.find((t) => t.id === 'roadside_charge');
  if (CHARGE === undefined) throw new Error('roadside_charge is not shipped');
  /** Sixteen start points on a ring of radius 5 tiles round the device's centre (16.5, 16.5), one per 22.5 degrees. */
  const RING: readonly [number, number][] = [
    [21.5, 16.5], [21.12, 18.41], [20.04, 20.04], [18.41, 21.12], [16.5, 21.5], [14.59, 21.12], [12.96, 20.04], [11.88, 18.41],
    [11.5, 16.5], [11.88, 14.59], [12.96, 12.96], [14.59, 11.88], [16.5, 11.5], [18.41, 11.88], [20.04, 12.96], [21.12, 14.59],
  ];

  function approach(radius: number, from: [number, number]): 'defused' | 'detonated' | 'neither' {
    const sim = new Sim({ seed: 0x7004, width: 33, height: 33, capacity: 4 });
    const team = sim.spawn(sim.addUnitType(YAHALOM), 0, fx.from(from[0]), fx.from(from[1]));
    sim.addDeviceType({ ...CHARGE!, trigger_radius_tiles: radius });
    const d = sim.addDevice('roadside_charge', 16, 16, 1);
    sim.revealDevice(d, 0);
    sim.queueCommand({ kind: 'defuse', ids: [team], device: d });
    for (let t = 0; t < 900; t++) {
      for (const e of sim.tick()) {
        if (e.kind === 'deviceDefused') return 'defused';
        if (e.kind === 'deviceDetonated') return 'detonated';
      }
    }
    return 'neither';
  }
  const tally = (radius: number): string[] => RING.map((p) => approach(radius, p));

  it('at the shipped 0.75 every approach is defused', () => {
    expect(tally(0.75)).toEqual(Array(16).fill('defused'));
  });

  it('at 0.95, the largest radius T3 allows to two places (0.95 + 0.0425 < 1), every approach is still defused', () => {
    expect(deviceTypeFailures({ types: { roadside_charge: { ...CHARGE, trigger_radius_tiles: 0.95 } } }, [units.yahalom_squad], MUNITIONS, 'f')).toEqual([]);
    expect(tally(0.95)).toEqual(Array(16).fill('defused'));
  });

  it('at 0.99, which T3 refuses (0.99 + 0.0425 >= 1), the team sets it off on 14 of 16 approaches', () => {
    expect(deviceTypeFailures({ types: { roadside_charge: { ...CHARGE, trigger_radius_tiles: 0.99 } } }, [units.yahalom_squad], MUNITIONS, 'f')).toHaveLength(1);
    expect(tally(0.99).filter((r) => r === 'detonated')).toHaveLength(14);
  });
});

// The harness registers `deviceTypes` before `start()` (as main.ts and playtest-run.ts do), so a shipped mission given a
// `devices` block places its device from data. The pilot mission (the lead's D11) with one roadside charge on an open tile
// the validator passes. Falsified by deleting the registration line in mission-harness.ts: `start()` throws "addDevice:
// unknown device type roadside_charge".
describe('a mission`s devices are placed from data/devices.json', () => {
  it('the pilot mission, given a device, places a roadside_charge for side 1 at its tile centre', () => {
    const stage = missionStage('beit_sahwan_4_subterranean');
    const at: [number, number] = [30, 24];
    const withDevice = { ...stage.mission, devices: [{ type: 'roadside_charge', at, tag: 'probe' }] };
    const mapJson = (maps as Record<string, unknown>)[stage.mission.map.file];
    // The tile passes every placement rule, the carrier rule included: the pilot already fields the Yahalom team.
    expect(deviceFailures(withDevice, mapJson, STRUCTURES, CATALOGUE.types, unitsById, 'pilot')).toEqual([]);
    new MissionRuntime(stage.sim, withDevice as MissionJson, stage.context({})).start();
    expect(stage.sim.deviceCount).toBe(1);
    const info = stage.sim.deviceInfo(0);
    expect({ ...info, x: info.x / 65536, y: info.y / 65536 }).toEqual({ x: 30.5, y: 24.5, typeId: 'roadside_charge', owner: 1 });
  });
});

// The door rule's premise, in the sim: a Yahalom team garrisoned in a house, ordered to defuse a found charge on the house's
// door (as `garrisonDoors` reads it), is put down on that tile and sets the charge off the same tick; the same order onto a
// charge two tiles along the wall walks out and clears it. The `^` at (5, 5) closes the ring's first tile, so the door is
// (6, 5), not the corner: the rule reads the scan, not a fixed corner.
describe('the door rule in the sim: a team stepping out of a house lands on its exit tile', () => {
  const ROWS = Array.from({ length: 16 }, (_, y) =>
    Array.from({ length: 16 }, (_, x) => (x === 5 && y === 5 ? '^' : x >= 6 && x <= 7 && y >= 6 && y <= 7 ? 'h' : '.')).join(''),
  );
  const MAP_JSON = { id: 'door', name: 'door', width: 16, height: 16, terrain: 'arid', rows: ROWS, markers: {}, zones: {}, tunnels: [] };

  function stepOut(device: [number, number]): [number, string, number][] {
    const map = parseMap(MAP_JSON as Parameters<typeof parseMap>[0]);
    const sim = new Sim({ seed: 0x7005, width: 16, height: 16, capacity: 4 });
    applyTerrain(map, sim);
    const idx = new Map<string, number>();
    for (const [id, spec] of Object.entries(structureCatalogue)) idx.set(id, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
    for (const b of map.structures) sim.addStructure(idx.get(b.type) ?? -1, b.tiles);
    const team = sim.spawn(sim.addUnitType(units.yahalom_squad as unknown as UnitTypeJson), 0, fx.from(9.5), fx.from(7.5));
    sim.addDeviceType(deviceTypes[0]);
    const d = sim.addDevice('roadside_charge', device[0], device[1], 1);
    sim.revealDevice(d, 0);
    sim.queueCommand({ kind: 'garrison', ids: [team], structure: 0 });
    const out: [number, string, number][] = [];
    let ordered = false;
    for (let t = 0; t < 900 && out.findIndex((e) => e[1] !== 'garrison') < 0; t++) {
      for (const e of sim.tick()) {
        if (e.kind === 'garrison') {
          out.push([e.tick, 'garrison', e.entered ? 1 : 0]);
          if (e.entered && !ordered) {
            sim.queueCommand({ kind: 'defuse', ids: [team], device: d });
            ordered = true;
          }
        } else if (e.kind === 'deviceDetonated') out.push([e.tick, 'detonated', e.trigger]);
        else if (e.kind === 'deviceDefused') out.push([e.tick, 'defused', e.by]);
      }
    }
    return out;
  }

  it('garrisonDoors reads the door as (6, 5)', () => {
    expect([...garrisonDoors({}, MAP_JSON, STRUCTURES)]).toEqual(['6,5']);
  });

  it('a charge on the door goes off under the team the tick it steps out', () => {
    // In at tick 11, the order on tick 12: out and set off on tick 12, by the team (unit 0).
    expect(stepOut([6, 5])).toEqual([[11, 'garrison', 1], [12, 'garrison', 0], [12, 'detonated', 0]]);
  });

  it('a charge two tiles along the wall is walked to and cleared', () => {
    // Out on tick 12, two tiles off, walked to and held for the default 15 s (300 ticks): cleared on tick 335.
    expect(stepOut([8, 5])).toEqual([[11, 'garrison', 1], [12, 'garrison', 0], [335, 'defused', 0]]);
  });
});

// Rule 3 reads the AUTHORED spread, as validate_force_to_gate.mjs's rule (b) does, because validate_data.mjs cannot run the
// sim; but 46 of 49 shipped missions lay their force out as an `assembly`, which moves bodies several tiles (the S4 sim-guard
// review). This is the laid-out twin (validate_force_to_gate.test.ts's `laidOut`): every side-0 body where `start()` puts it
// stands more than 4 tiles from every device. A mission must pass both.
function laidOutDeviceFailures(id: string, devices?: unknown[]): string[] {
  const { mission, sim, context } = missionStage(id);
  const placed = devices === undefined ? mission : { ...mission, devices };
  new MissionRuntime(sim, placed as MissionJson, context({})).start();
  const st = sim.state;
  const out: string[] = [];
  for (let d = 0; d < sim.deviceCount; d++) {
    const dv = sim.deviceInfo(d);
    for (let i = 0; i < sim.entityCount; i++) {
      if (st.alive[i] !== 1 || st.side[i] !== 0) continue;
      const dist = Math.hypot(st.posX[i] / 65536 - dv.x / 65536, st.posY[i] / 65536 - dv.y / 65536);
      if (dist <= DEVICE_CLEARANCE_TILES) out.push(`${id}: device ${d} is ${dist.toFixed(2)} tiles from entity ${i} after the start layout`);
    }
  }
  return out;
}

describe('rule 3 after the start layout', () => {
  it('every shipped mission that places devices keeps its laid-out force more than 4 tiles off (the pilot alone, since S6)', () => {
    const withDevices = Object.entries(missions).filter(([, m]) => ((m as { devices?: unknown[] }).devices ?? []).length > 0).map(([id]) => id);
    // A tripwire, not a pass: the next mission to place a device changes this literal and so reads this row.
    expect(withDevices).toEqual(['beit_sahwan_4_subterranean']);
    expect(withDevices.flatMap((id) => laidOutDeviceFailures(id))).toEqual([]);
  });

  it('the pilot with a charge at (19, 34): clear of the authored spread, 2 tiles from a body the assembly put at (21.5, 34.5)', () => {
    const devices = [{ type: 'roadside_charge', at: [19, 34] }];
    const pilot = missions.beit_sahwan_4_subterranean as { map: { file: string } };
    const mapJson = (maps as Record<string, unknown>)[pilot.map.file];
    expect(deviceFailures({ ...pilot, devices }, mapJson, STRUCTURES, CATALOGUE.types, unitsById, 'pilot')).toEqual([]);
    expect(laidOutDeviceFailures('beit_sahwan_4_subterranean', devices)).toEqual([
      'beit_sahwan_4_subterranean: device 0 is 4.00 tiles from entity 3 after the start layout',
      'beit_sahwan_4_subterranean: device 0 is 2.00 tiles from entity 5 after the start layout',
    ]);
    expect(laidOutDeviceFailures('beit_sahwan_4_subterranean', [{ type: 'roadside_charge', at: [30, 24] }])).toEqual([]);
  });
});
