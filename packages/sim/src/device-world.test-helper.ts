import { fx } from './fixed';
import type { DeviceTypeJson } from './devices';
import { Sim, type UnitTypeJson } from './sim';

// GH-7 S1: the device world. One world, three readers: `devices.test.ts` (the rules and the fork witness), `determinism.test.ts`
// (`DEVICE_WORLD_PIN`, the one replay that sees the device block of hash()) and the snapshot census in
// `tools/src/net/snapshot-witness.ts` (the one world in which `dvAlive` and `dvRng` move). The file name is not matched by vitest's
// `*.test.ts` glob on purpose, as `civ-fire-world.test-helper.ts`: it holds no spec.
//
// The shape: a 24 x 12 field, no walls, nobody armed, so nothing fights and the run is only the devices. Side 1 owns three devices on
// the centres of tiles (8, 3), (8, 8) and (18, 6). Side 0 sends a rifle squad east along row 3 and a tank east along row 8, each
// ordered at tick 10 to (14.5, y). The squad sets off device 0 and the tank device 1; device 2 is never reached (slice S3 defuses it).
// Side 1's own squad stands one tile east of device 0, inside its splash, and side 1's own tank stands a tile and a half south of
// device 1, inside its splash: the blast has no side filter.
// GH-7 S2: side 0's searcher (a squad carrying `defuse`) starts at (12.5, 6.5) and is ordered east to (16.5, 6.5) at the same tick; at
// four tiles short of device 2 its search identifies it and stop on find halts it, the finder, short of the device. The walkers'
// eyes accrue on devices 0 and 1 on their way in without reaching suspected, so the two detonations keep their ticks.
// GH-7 S3: at DEVICE_WORLD_DEFUSE_TICK the searcher is ordered to defuse device 2. It walks on, stops within a tile of it, and after
// its type's 2 s of work clears it: the world's third device is defused, never detonated.

export const DEVICE_WORLD_SEED = 0x7007;
export const DEVICE_WORLD_TICKS = 400;
/** The tick side 0's two units are ordered east. */
export const DEVICE_WORLD_ORDER_TICK = 10;
/** GH-7 S3: the tick the searcher is ordered onto device 2. */
export const DEVICE_WORLD_DEFUSE_TICK = 120;

/** The shipped first type's numbers (the charge squad vest's, slice S4's `roadside_charge`), restated: the sim imports nothing. */
export const DW_DEVICE: DeviceTypeJson = {
  id: 'dw_charge',
  trigger_radius_tiles: 0.75,
  splash_tiles: 1.6,
  damage: 420,
  penetration: 120,
  suppression: 90,
  signature: 0.15,
};

export const DW_SQUAD: UnitTypeJson = {
  id: 'dw_squad',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
};

/** A hull whose arcs all differ, the rear the lowest: the device rolls against 100. */
export const DW_TANK: UnitTypeJson = {
  id: 'dw_tank',
  role: 'mbt',
  hull: { hp: 1000, armor: { front: 400, side: 180, rear: 100 } },
  mobility: { speed_tiles_s: 1.5 },
  sensors: { optics: 1, sight_tiles: 8, signature: 1 },
};

/** The searcher: the rifle squad, carrying `defuse`, with a short clock so the world clears a device inside its run (GH-7 S3). */
export const DW_EOD: UnitTypeJson = { ...DW_SQUAD, id: 'dw_eod', abilities: ['defuse'], defuse_time_s: 2 };

export interface DeviceWorld {
  readonly sim: Sim;
  /** Side 0's squad (sets off device 0) and tank (sets off device 1). */
  readonly squad: number;
  readonly tank: number;
  /** Side 1's own squad, inside device 0's splash, and own tank, inside device 1's. */
  readonly ownSquad: number;
  readonly ownTank: number;
  /** Side 0's searcher, which finds device 2 (GH-7 S2). */
  readonly eod: number;
  readonly drive: (t: number) => void;
}

/** The world at tick 0. */
export function deviceWorld(): DeviceWorld {
  const sim = new Sim({ seed: DEVICE_WORLD_SEED, width: 24, height: 12, capacity: 16 });
  const squadType = sim.addUnitType(DW_SQUAD);
  const tankType = sim.addUnitType(DW_TANK);
  const eodType = sim.addUnitType(DW_EOD);
  sim.addDeviceType(DW_DEVICE);
  sim.addDevice('dw_charge', 8, 3, 1);
  sim.addDevice('dw_charge', 8, 8, 1);
  sim.addDevice('dw_charge', 18, 6, 1);
  const squad = sim.spawn(squadType, 0, fx.from(2.5), fx.from(3.5));
  const tank = sim.spawn(tankType, 0, fx.from(2.5), fx.from(8.5));
  const ownSquad = sim.spawn(squadType, 1, fx.from(9.5), fx.from(3.5));
  const ownTank = sim.spawn(tankType, 1, fx.from(8.5), fx.from(10));
  const eod = sim.spawn(eodType, 0, fx.from(12.5), fx.from(6.5));
  const drive = (t: number): void => {
    if (t === DEVICE_WORLD_DEFUSE_TICK) sim.queueCommand({ kind: 'defuse', ids: [eod], device: 2 });
    if (t !== DEVICE_WORLD_ORDER_TICK) return;
    sim.queueCommand({ kind: 'move', ids: [squad], x: fx.from(14.5), y: fx.from(3.5) });
    sim.queueCommand({ kind: 'move', ids: [tank], x: fx.from(14.5), y: fx.from(8.5) });
    sim.queueCommand({ kind: 'move', ids: [eod], x: fx.from(16.5), y: fx.from(6.5) });
  };
  return { sim, squad, tank, ownSquad, ownTank, eod, drive };
}

/** Steps the world `ticks` ticks from where it stands, driving each tick before it runs. */
export function runDeviceWorld(w: DeviceWorld, ticks: number): void {
  for (let i = 0; i < ticks; i++) {
    w.drive(w.sim.tickCount);
    w.sim.tick();
  }
}
