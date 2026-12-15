// GH-1360 S4: the app-side pieces of the sandbox and versus starting layout (`start-force-layout.ts`, `net/versus-reserved.ts`).
// The census and the per-start facts are `tools/src/start_layout_s4.test.ts`; this file pins the helpers on small literal worlds.
import { describe, expect, it } from 'vitest';
import { DOMAIN_VEHICLE, Sim, fx, startFaceOf, type UnitTypeJson } from '@lions/sim';
import { assemblyTemplate, frontOf, layOutForce } from './start-force-layout';
import { reservedTiles } from './net/versus-reserved';

const W = 40;
const H = 40;
const MBT: UnitTypeJson = {
  id: 'mbt_test', role: 'mbt', hull: { hp: 3000, armor: { front: 700, side: 300, rear: 150 } }, mobility: { speed_tiles_s: 1.1, wheeled: true, footprint: { half_length_tiles: 1.03, half_width_tiles: 0.57 } },
  sensors: { optics: 1.2, sight_tiles: 12, signature: 1 }, weapons: [],
};
const SQUAD: UnitTypeJson = {
  id: 'squad_test', role: 'infantry', hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } }, mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1, sight_tiles: 9, signature: 0.6 }, weapons: [],
};

/** Six bodies stacked on four tiles, as a table with offsets that overlap would leave them. */
function crowded(): { sim: Sim; ids: number[] } {
  const sim = new Sim({ seed: 1, width: W, height: H, capacity: 32 });
  const mbt = sim.addUnitType(MBT);
  const squad = sim.addUnitType(SQUAD);
  const ids: number[] = [];
  const at = (x: number, y: number): [number, number] => [fx.from(x + 0.5), fx.from(y + 0.5)];
  for (const [t, x, y] of [[mbt, 10, 20], [mbt, 11, 20], [squad, 10, 21], [squad, 11, 21], [squad, 10, 22], [mbt, 11, 22]] as const) ids.push(sim.spawn(t, 0, ...at(x, y)));
  return { sim, ids };
}

describe('layOutForce (GH-1360 S4)', () => {
  it('stands the bodies in the layout facing the front, keeping ids and types, and moves nothing it should not', () => {
    const { sim, ids } = crowded();
    const types = ids.map((i) => sim.state.typeIdx[i]);
    const out = layOutForce(sim, ids, 'E');
    expect(out.map((o) => o.id)).toEqual(ids);
    expect(ids.map((i) => sim.state.typeIdx[i])).toEqual(types);
    for (const i of ids) expect(sim.state.facing[i], `body ${i}`).toBe(startFaceOf('E'));
    // No two bodies share a tile.
    expect(new Set(ids.map((i) => `${sim.state.posX[i] >> 16},${sim.state.posY[i] >> 16}`)).size).toBe(ids.length);
    // The hulls stand ahead (east) of the infantry, as the assembly's rows run.
    const east = (i: number): number => sim.state.posX[i] >> 16;
    const hulls = ids.filter((i) => sim.unitTypes[sim.state.typeIdx[i]].moveDomain === DOMAIN_VEHICLE);
    const feet = ids.filter((i) => !hulls.includes(i));
    expect(Math.min(...hulls.map(east))).toBeGreaterThan(Math.max(...feet.map(east)));
  });
  it('an empty force is a no-op, and a ticked sim refuses', () => {
    const { sim, ids } = crowded();
    expect(layOutForce(sim, [], 'E')).toEqual([]);
    sim.tick();
    expect(() => layOutForce(sim, ids, 'E')).toThrow(/only before the first tick/);
  });
  /** A write to the sim's own mask throws: invariant 4, nothing outside the sim mutates sim state. */
  function readOnlyMasks(sim: Sim): void {
    const guard = (a: Uint8Array): Uint8Array => new Proxy(a, { set: () => { throw new Error('the layout wrote a sim mask'); } });
    const foot = guard(sim.blocked);
    Object.defineProperty(sim, 'blocked', { value: foot });
    Object.defineProperty(sim, 'blockedVehicle', { value: sim.blockedVehicle === sim.blocked ? foot : guard(sim.blockedVehicle) });
  }
  it('a reserved tile is kept clear of the slots and the free spot, and the sim\'s masks are never written (invariant 4)', () => {
    const open = crowded();
    layOutForce(open.sim, open.ids, 'E');
    const tiles = new Set(open.ids.map((i) => (open.sim.state.posY[i] >> 16) * W + (open.sim.state.posX[i] >> 16)));
    const { sim, ids } = crowded();
    readOnlyMasks(sim);
    layOutForce(sim, ids, 'E', tiles);
    for (const i of ids) expect(tiles.has((sim.state.posY[i] >> 16) * W + (sim.state.posX[i] >> 16)), `body ${i} stands on a reserved tile`).toBe(false);
    expect(new Set(ids.map((i) => `${sim.state.posX[i] >> 16},${sim.state.posY[i] >> 16}`)).size).toBe(ids.length);
  });
  it('a reserved tile that is already blocked changes nothing, and a ticked sim refuses without a mask write', () => {
    const { sim, ids } = crowded();
    sim.setBlocked(12, 20, true);
    const before = [...sim.blocked];
    layOutForce(sim, ids, 'E', new Set([20 * W + 12]));
    expect([...sim.blocked]).toEqual(before);
    readOnlyMasks(sim);
    sim.tick();
    expect(() => layOutForce(sim, ids, 'E', new Set([20 * W + 14]))).toThrow(/only before the first tick/);
  });
  it('the ring walk breaks its ties in the force\'s own frame: a force and its half-turn twin move to half-turn twin tiles', () => {
    // Two squads on one reserved tile on a map symmetric under a half-turn about (19.5, 19.5), facing E on one side and W on the other.
    const run = (x: number, y: number, front: 'E' | 'W'): [number, number][] => {
      const sim = new Sim({ seed: 1, width: W, height: H, capacity: 8 });
      const squad = sim.addUnitType(SQUAD);
      const ids = [sim.spawn(squad, 0, fx.from(x + 0.5), fx.from(y + 0.5)), sim.spawn(squad, 0, fx.from(x + 0.5), fx.from(y + 0.5))];
      layOutForce(sim, ids, front, new Set([y * W + x]));
      return ids.map((i) => [sim.state.posX[i] / 65536 - 0.5, sim.state.posY[i] / 65536 - 0.5]);
    };
    const east = run(10, 17, 'E');
    const west = run(W - 1 - 10, H - 1 - 17, 'W');
    expect(west).toEqual(east.map(([x, y]) => [W - 1 - x, H - 1 - y]));
  });
});

describe('a crowded pocket (GH-1360 S4)', () => {
  it('foot teams that overflow the template take tiles of their own: the free spot sees a foot team as a point, so two of them asking from one anchor would be handed one tile', () => {
    const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 32 });
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (!(x >= 5 && x <= 8 && y >= 6 && y <= 9)) sim.setBlocked(x, y, true);
    const mbt = sim.addUnitType(MBT);
    const squad = sim.addUnitType(SQUAD);
    const ids: number[] = [];
    ids.push(sim.spawn(mbt, 0, fx.from(5.5), fx.from(6.5)));
    let k = 0;
    for (let y = 6; y <= 9 && k < 8; y++) for (let x = 5; x <= 8 && k < 8; x++) {
      if (x === 5 && y === 6) continue;
      ids.push(sim.spawn(squad, 0, fx.from(x + 0.5), fx.from(y + 0.5)));
      k++;
    }
    expect(ids.length).toBe(9);
    layOutForce(sim, ids, 'E');
    const tiles = ids.map((i) => `${sim.state.posX[i] >> 16},${sim.state.posY[i] >> 16}`);
    expect(new Set(tiles).size, `two bodies share a tile: ${tiles.join(' ')}`).toBe(ids.length);
  });
});

describe('frontOf and the template', () => {
  it('an axis, ties to x, as assignTemplate quantises', () => {
    expect(frontOf([5, 20], [40, 20])).toBe('E');
    expect(frontOf([40, 20], [5, 20])).toBe('W');
    expect(frontOf([20, 5], [20, 40])).toBe('S');
    expect(frontOf([20, 40], [20, 5])).toBe('N');
    expect(frontOf([10, 10], [20, 20])).toBe('E');
  });
  it('the assembly template compiles once', () => {
    expect(assemblyTemplate()).toBe(assemblyTemplate());
  });
});

describe('reservedTiles (GH-1360 S4)', () => {
  it('tel_marum reserves its camps (2x2 each) and more, and a map with no versus files reserves nothing', () => {
    const tiles = reservedTiles('tel_marum', 48, 48, {});
    expect(tiles.size).toBeGreaterThanOrEqual(8);
    expect(reservedTiles('khan_rafid', 48, 48, {}).size).toBe(0);
  });
  it('an economy room (KDF v Sarim, no win mode) keeps its two camps and its INCOME zones clear, and none of the mode grounds it does not play', () => {
    const zones = { centre_ford: [20, 20, 3, 3], ne_ford: [30, 4, 2, 2], bluff_near_0: [0, 0, 2, 2] };
    const economy = reservedTiles('wadi_tarfan', 48, 48, zones, true);
    const camps = reservedTiles('wadi_tarfan', 48, 48, {}, true);
    // The camps are in, the income zones the file names and the map carries are in (one tile of each is enough to fail a set that drops them), and nothing else is.
    expect(camps.size).toBe(8);
    for (const t of camps) expect(economy.has(t)).toBe(true);
    for (const [x, y] of [[20, 20], [22, 22], [30, 4], [0, 0], [1, 1]]) expect(economy.has(y * 48 + x), `income zone tile ${x},${y}`).toBe(true);
    expect(economy.size).toBe(8 + 9 + 4 + 4);
  });
  it('clips to the map, and reads a points ground from the map when the file only names it', () => {
    expect(reservedTiles('wadi_tarfan', 48, 48, {}).size).toBeGreaterThan(0);
    const withZone = reservedTiles('wadi_tarfan', 48, 48, { bluff_near_0: [0, 0, 2, 2] });
    expect([0, 1, 48, 49].every((t) => withZone.has(t))).toBe(true);
  });
});
