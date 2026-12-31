import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson, type WeaponJson } from './sim';

// GH-3260 (GH-57 E2): the fixed-wing world. Two readers: `wing.test.ts` (the flight rules one by one, on small fields of its own built from
// the types below) and `determinism.test.ts` (`WING_WORLD_PIN`, the one replay with a `mobility.flight: "fixed_wing"` type in it). The file
// name is not matched by vitest's `*.test.ts` glob on purpose, as `magazine-world.test-helper.ts`: it holds no spec.
//
// The jet's numbers are the design's (docs/design/f35-strike.md, 2.3 and 2.5), as literals: 5.5 tiles a second and 90 degrees a second, so a
// turning circle of 3.5 tiles.

export const WING_WORLD_SEED = 0x3260;
export const WING_WORLD_TICKS = 700;

export const WING_BOMB: WeaponJson = {
  id: 'ww_bomb', type: 'he', range_tiles: 8, effective_range_tiles: 7, accuracy: 0.9, penetration: 250, damage: 450, splash_tiles: 1.6,
  rof_per_min: 60, magazine: 2, can_target: ['ground', 'structure'],
};
export const WING_JET: UnitTypeJson = {
  id: 'ww_jet',
  role: 'gunship',
  hull: { hp: 600, armor: { front: 24, side: 18, rear: 14 } },
  mobility: { speed_tiles_s: 5.5, turn_rate_deg_s: 90, domain: 'air', flight: 'fixed_wing' },
  sensors: { optics: 1.8, sight_tiles: 16, signature: 0.22 },
  weapons: [WING_BOMB],
};
/** The same aircraft with a gun that never runs dry: what an attack order looks like when nothing ends it. */
export const WING_GUNJET: UnitTypeJson = {
  ...WING_JET,
  id: 'ww_gunjet',
  weapons: [{ id: 'ww_gun', type: 'autocannon', range_tiles: 8, effective_range_tiles: 7, accuracy: 0.6, penetration: 20, damage: 4, rof_per_min: 120 }],
};
/** The control: the same airframe as every aircraft flew before GH-3260. */
export const WING_ROTOR: UnitTypeJson = { ...WING_GUNJET, id: 'ww_rotor', mobility: { speed_tiles_s: 5.5, turn_rate_deg_s: 90, domain: 'air' } };
/** Unarmed, slow, and too much of it for anything here to end. */
export const WING_HULK: UnitTypeJson = {
  id: 'ww_hulk',
  role: 'mbt',
  hull: { hp: 30000, armor: { front: 200, side: 200, rear: 200 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 4, signature: 1 },
};

export interface WingWorld {
  readonly sim: Sim;
  readonly jet: number;
  readonly gunjet: number;
  readonly rotor: number;
  readonly hulk: number;
  readonly drive: (t: number) => void;
}

/** A 48 x 48 field: a jet sent through a target to a corner and back, a gun jet ordered onto a target it never kills, and a rotor beside them. */
export function wingWorld(): WingWorld {
  const sim = new Sim({ seed: WING_WORLD_SEED, width: 48, height: 48, capacity: 16 });
  const jetType = sim.addUnitType(WING_JET);
  const gunType = sim.addUnitType(WING_GUNJET);
  const rotorType = sim.addUnitType(WING_ROTOR);
  const hulkType = sim.addUnitType(WING_HULK);
  const jet = sim.spawn(jetType, 0, fx.from(5.5), fx.from(24.5));
  const gunjet = sim.spawn(gunType, 0, fx.from(5.5), fx.from(10.5));
  const rotor = sim.spawn(rotorType, 0, fx.from(5.5), fx.from(38.5));
  const hulk = sim.spawn(hulkType, 1, fx.from(26.5), fx.from(24.5));
  const drive = (t: number): void => {
    if (t === 0) {
      sim.queueCommand({ kind: 'attackMove', ids: [jet, rotor], x: fx.from(40.5), y: fx.from(24.5) });
      sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(26.5), y: fx.from(24.5) });
    }
    if (t === 5) sim.queueCommand({ kind: 'attack', ids: [gunjet], target: hulk });
    if (t === 300) sim.queueCommand({ kind: 'move', ids: [jet], x: fx.from(47.5), y: fx.from(47.5) });
    if (t === 450) sim.queueCommand({ kind: 'move', ids: [jet], x: fx.from(5.5), y: fx.from(24.5) });
  };
  return { sim, jet, gunjet, rotor, hulk, drive };
}

/** Steps the world `ticks` ticks from where it stands, driving each tick before it runs. */
export function runWingWorld(w: WingWorld, ticks: number, onTick?: (t: number, events: readonly SimEvent[]) => void): void {
  for (let i = 0; i < ticks; i++) {
    const t = w.sim.tickCount;
    w.drive(t);
    const events = w.sim.tick(); // on its own line: `onTick?.(t, w.sim.tick())` would not tick at all with no callback
    onTick?.(t, events);
  }
}
