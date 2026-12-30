import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import type { StructureTypeJson } from './structures';
import { WING_HULK, WING_JET } from './wing-world.test-helper';

// GH-3261 (GH-57 E3): the sortie world. Three readers: `sortie.test.ts` (the rules one by one, on small fields of its own built from the types
// below), `determinism.test.ts` (`SORTIE_WORLD_PIN`) and the snapshot witness (`tools/src/net/snapshot-witness.ts`, the only world that moves the
// home columns). The file name is not matched by vitest's `*.test.ts` glob on purpose: it holds no spec.
//
// The jet is E2's with the design's sortie (docs/design/f35-strike.md 2.5) as literals, but a shorter wait on the ground, so that a run sees two.

export const SORTIE_WORLD_SEED = 0x3261;
export const SORTIE_WORLD_TICKS = 1400;

export const SORTIE_JET: UnitTypeJson = { ...WING_JET, id: 'so_jet', sortie: { rearm_s: 10, egress_tiles: 6 } };
/** The same block on a helicopter: it hovers to its pad and lands on it. */
export const SORTIE_ROTOR: UnitTypeJson = { ...SORTIE_JET, id: 'so_rotor', mobility: { speed_tiles_s: 3, turn_rate_deg_s: 120, domain: 'air' } };
export const SORTIE_CAMP: StructureTypeJson = { id: 'so_camp', name: 'Camp', hp_per_tile: 400, produces_for: 0 };
/** The tiles of a 2 x 2 camp whose north-west corner is (x, y), on a map `w` wide. */
export const campTiles = (x: number, y: number, w: number): number[] => [y * w + x, y * w + x + 1, (y + 1) * w + x, (y + 1) * w + x + 1];
export { WING_HULK as SORTIE_HULK };

export interface SortieWorld {
  readonly sim: Sim;
  readonly jet: number;
  readonly rotor: number;
  readonly camp: number;
  readonly hulk: number;
  readonly drive: (t: number) => void;
}

/** A 48 x 48 field, a camp in the west with a jet set down beside it, a rotor no camp built, and a hulk in the east. Both bomb the hulk and come
 *  home; the jet is ordered out again while it rearms, a second jet is delivered meanwhile (as a production line does it) and sent out, and the camp is
 *  lost during both their flights. */
export function sortieWorld(): SortieWorld {
  const sim = new Sim({ seed: SORTIE_WORLD_SEED, width: 48, height: 48, capacity: 16 });
  const jetType = sim.addUnitType(SORTIE_JET);
  const rotorType = sim.addUnitType(SORTIE_ROTOR);
  const hulkType = sim.addUnitType(WING_HULK);
  const camp = sim.addStructure(sim.addStructureType(SORTIE_CAMP), campTiles(6, 22, 48));
  const [ex, ey] = sim.structureExit(camp);
  const jet = sim.spawn(jetType, 0, ex, ey);
  sim.setSortieHome(jet, camp);
  sim.settleOnGround(jet);
  const rotor = sim.spawn(rotorType, 0, fx.from(8.5), fx.from(38.5));
  const hulk = sim.spawn(hulkType, 1, fx.from(30.5), fx.from(24.5));
  const drive = (t: number): void => {
    if (t === 0) {
      sim.queueCommand({ kind: 'attackMove', ids: [jet, rotor], x: fx.from(40.5), y: fx.from(24.5) });
      sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(30.5), y: fx.from(24.5) });
    }
    if (t === 420) sim.queueCommand({ kind: 'attackMove', ids: [jet], x: fx.from(40.5), y: fx.from(24.5) });
    if (t === 560) {
      const second = sim.spawn(jetType, 0, ex, ey);
      sim.setSortieHome(second, camp);
      sim.settleOnGround(second);
      sim.queueCommand({ kind: 'move', ids: [second], x: fx.from(34.5), y: fx.from(8.5) });
    }
    if (t === 700) sim.debugDestroyStructure(camp);
  };
  return { sim, jet, rotor, camp, hulk, drive };
}

/** Steps the world `ticks` ticks from where it stands, driving each tick before it runs. */
export function runSortieWorld(w: SortieWorld, ticks: number, onTick?: (t: number, events: readonly SimEvent[]) => void): void {
  for (let i = 0; i < ticks; i++) {
    const t = w.sim.tickCount;
    w.drive(t);
    const events = w.sim.tick();
    onTick?.(t, events);
  }
}
