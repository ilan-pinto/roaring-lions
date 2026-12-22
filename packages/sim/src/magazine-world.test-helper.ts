import { fx } from './fixed';
import { Sim, type UnitTypeJson, type WeaponJson } from './sim';

// GH-3016: the magazine world. One world, three readers: `magazine.test.ts` (the count, round by round), `determinism.test.ts`
// (`MAGAZINE_WORLD_PIN`, the one replay that sees the stores block of hash()) and the snapshot census in
// `tools/src/net/snapshot-witness.ts` (the one world in which `storesLeft` moves). The file name is not matched by vitest's `*.test.ts`
// glob on purpose, as `device-world.test-helper.ts`: it holds no spec.
//
// The shape: a 24 x 20 field, open but for one house. Side 0 fires and side 1 is unarmed, so the run is only the stores. A gun truck (a
// cannon of 4 rounds in slot 0, an unlimited machine gun in slot 1) shoots a hulk nothing here can kill, runs its cannon dry and fights on
// with the machine gun. A launcher crew (3 rounds, one weapon) shells the house side 1's squad is ordered into, runs dry and falls silent.
// A rifle squad with no magazine shoots the same hulk from the first contact to the end.

export const MAGAZINE_WORLD_SEED = 0x3016;
export const MAGAZINE_WORLD_TICKS = 500;
export const MW_CANNON_ROUNDS = 4;
export const MW_LAUNCHER_ROUNDS = 3;

const SOFT = { front: 10, side: 10, rear: 10 };
export const MW_CANNON: WeaponJson = { id: 'mw_cannon', type: 'autocannon', range_tiles: 10, accuracy: 0.9, penetration: 60, damage: 20, rof_per_min: 60, magazine: MW_CANNON_ROUNDS };
export const MW_MG: WeaponJson = { id: 'mw_mg', type: 'hmg', range_tiles: 10, accuracy: 0.6, penetration: 20, damage: 4, rof_per_min: 120 };
export const MW_LAUNCHER: WeaponJson = { id: 'mw_launcher', type: 'he', range_tiles: 10, accuracy: 0.8, penetration: 60, damage: 40, rof_per_min: 40, magazine: MW_LAUNCHER_ROUNDS };

export const MW_TRUCK: UnitTypeJson = {
  id: 'mw_truck',
  role: 'technical',
  hull: { hp: 600, armor: { front: 40, side: 40, rear: 40 } },
  mobility: { speed_tiles_s: 1.5 },
  sensors: { optics: 2, sight_tiles: 12, signature: 1 },
  weapons: [MW_CANNON, MW_MG],
};
export const MW_CREW: UnitTypeJson = {
  id: 'mw_crew',
  role: 'infantry',
  hull: { hp: 300, armor: SOFT },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 2, sight_tiles: 12, signature: 1 },
  weapons: [MW_LAUNCHER],
};
export const MW_RIFLES: UnitTypeJson = {
  ...MW_CREW,
  id: 'mw_rifles',
  weapons: [{ id: 'mw_rifle', type: 'small_arms', range_tiles: 10, accuracy: 0.5, damage: 4, rof_per_min: 60 }],
};
/** Unarmed, and too much of it for anything here to end. */
export const MW_HULK: UnitTypeJson = {
  id: 'mw_hulk',
  role: 'mbt',
  hull: { hp: 30000, armor: { front: 200, side: 200, rear: 200 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 4, signature: 1 },
};
export const MW_SQUAD: UnitTypeJson = { ...MW_CREW, id: 'mw_squad', weapons: [], abilities: ['garrison'], sensors: { optics: 1, sight_tiles: 4, signature: 1 } };

export interface MagazineWorld {
  readonly sim: Sim;
  readonly truck: number;
  readonly crew: number;
  readonly rifles: number;
  readonly hulk: number;
  readonly squad: number;
  readonly house: number;
  readonly drive: (t: number) => void;
}

/** The world at tick 0. */
export function magazineWorld(): MagazineWorld {
  const sim = new Sim({ seed: MAGAZINE_WORLD_SEED, width: 24, height: 20, capacity: 16 });
  const truckType = sim.addUnitType(MW_TRUCK);
  const crewType = sim.addUnitType(MW_CREW);
  const riflesType = sim.addUnitType(MW_RIFLES);
  const hulkType = sim.addUnitType(MW_HULK);
  const squadType = sim.addUnitType(MW_SQUAD);
  const houseType = sim.addStructureType({ id: 'mw_house', name: 'House', hp_per_tile: 3000, garrison_slots: 2, rubble_cover: 1 });
  const house = sim.addStructure(houseType, [14 * 24 + 11, 14 * 24 + 12, 15 * 24 + 11, 15 * 24 + 12]);
  const truck = sim.spawn(truckType, 0, fx.from(4.5), fx.from(3.5));
  const crew = sim.spawn(crewType, 0, fx.from(4.5), fx.from(15.5));
  const rifles = sim.spawn(riflesType, 0, fx.from(4.5), fx.from(5.5));
  const hulk = sim.spawn(hulkType, 1, fx.from(11.5), fx.from(4.5));
  const squad = sim.spawn(squadType, 1, fx.from(10.5), fx.from(14.5));
  const drive = (t: number): void => {
    if (t === 0) sim.queueCommand({ kind: 'garrison', ids: [squad], structure: house });
  };
  return { sim, truck, crew, rifles, hulk, squad, house, drive };
}

/** Steps the world `ticks` ticks from where it stands, driving each tick before it runs. */
export function runMagazineWorld(w: MagazineWorld, ticks: number, onShot?: (weaponId: string, tick: number, structure: boolean) => void): void {
  for (let i = 0; i < ticks; i++) {
    w.drive(w.sim.tickCount);
    for (const e of w.sim.tick()) if (e.kind === 'fire') onShot?.(e.weaponId, e.tick, e.structure !== undefined);
  }
}
