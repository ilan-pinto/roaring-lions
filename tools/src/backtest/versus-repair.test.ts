// The repair arm of the versus probe (GH-3191): the closed arm is the shipped
// game, the open arm really repairs, and the table cannot call an unused order
// fair.
import { describe, expect, it } from 'vitest';
import type { Sim } from '@lions/sim';
import type { MapId } from '@lions/data';
import { matchCapTicks } from '@lions/net';
import { play, playEconomy, seedOf, type Arrangement } from './versus-probe';
import { READY_S_DEFAULT, playMode } from './versus-modes';
import { RepairPlan, cellLabel, playCell, readCell, repairCells, table, type CellFile, type CellGame, type RepairMode } from './versus-repair';

const cells = repairCells();
const cell = (map: string, mode: RepairMode, arr: string) => {
  const c = cells.find((x) => cellLabel(x) === `${map} ${mode} ${arr}`);
  if (c === undefined) throw new Error(`no cell ${map} ${mode} ${arr}`);
  return c;
};

/** A game and the sim's hash after 600 ticks. */
function played(c: (typeof cells)[number], seed: number, open: boolean, layer?: RepairPlan) {
  let hash = 0;
  const g = playCell(c, seed, open, { ...(layer ? { layer } : {}), onTick: (sim) => { if (sim.tickCount === 600) hash = sim.hash(); } });
  return { winner: g.winner, by: g.by, ticks: g.ticks, hash };
}

describe('the repair arm (GH-3191)', () => {
  it('reads every offered room with a D9: all eight open maps, mirror and against Sarim', () => {
    expect(cells).toHaveLength(32);
    expect(new Set(cells.map((c) => c.map)).size).toBe(8);
    expect(cells.filter((c) => c.arr[0] !== c.arr[1])).toHaveLength(10);
  });

  // The closed arm against the probe's OWN game of the same room, called here with the command's defaults and no
  // layer: one per kind of room. (The camp game is one the rule would change, so a closed arm that ran it goes red.)
  const direct = (map: MapId, mode: RepairMode, arr: Arrangement, seed: number) => {
    let hash = 0;
    const onTick = (sim: Sim) => { if (sim.tickCount === 600) hash = sim.hash(); };
    const capTicks = matchCapTicks(map);
    const g =
      mode !== 'annihilation'
        ? playMode(map, mode, seed, { arr, flagSetup: true, readyS: READY_S_DEFAULT, onTick })
        : arr[0] === arr[1]
          ? play(map, arr, seed, { capTicks, airOnly: true, onTick })
          : playEconomy(map, arr, seed, { capTicks, onTick });
    return { winner: g.winner, by: g.by, ticks: g.ticks, hash };
  };

  it.each([
    ['wadi_tarfan', 'annihilation', 'kdf/kdf'],
    ['wadi_tarfan', 'annihilation', 'kdf/sarim'],
    ['wadi_tarfan', 'camp', 'kdf/kdf'],
    ['wadi_tarfan_l', 'flag', 'kdf/kdf'],
    ['rujm_sawda', 'points', 'kdf/kdf'],
  ] as const)('the closed arm is the shipped game: %s %s %s', (map, mode, arr) => {
    const c = cell(map, mode, arr);
    const shipped = direct(c.map, c.mode, c.arr, seedOf(89000));
    expect(shipped.hash).not.toBe(0);
    expect(played(c, seedOf(89000), false)).toEqual(shipped);
  });

  it('the open arm orders the repair and finishes it', () => {
    // GH-3293 (foot teams have bodies): seed 89020 (was 89003, which now orders no repair). Of 89000..89059 it is the first with one order, started and finished.
    // GH-3507 (faster missiles): seed 89006, by the same rule (89020 now orders two, and finishes both).
    const g = playCell(cell('long_crest', 'annihilation', 'kdf/kdf'), seedOf(89006), true);
    expect(g.repair).toMatchObject({ started: 1, finished: 1 });
    expect(g.repair?.hp).toBeGreaterThan(0);
  });

  it('an order the D9 dies before taking up is still an order, though no repair starts', () => {
    // The D9 is killed in the tick the rule orders it: the vehicle has already been halted, so this game is not the closed one.
    const c = cell('milh_flats', 'camp', 'kdf/kdf');
    const open = playCell(c, seedOf(90026), true);
    expect(open.repair).toMatchObject({ ordered: 1, started: 0 });
    expect(open.ticks).not.toBe(playCell(c, seedOf(90026), false).ticks);
  });

  it('giving the block back changes nothing until somebody orders the repair', () => {
    // A game the rule would change (2540 ticks closed, 2720 open), so a plan that ran it anyway goes red here.
    const c = cell('wadi_tarfan', 'camp', 'kdf/kdf');
    expect(played(c, seedOf(89000), true, new RepairPlan(false))).toEqual(played(c, seedOf(89000), false));
  });
});

const game = (seed: number, winner: 0 | 1 | null, ticks: number, repair?: Partial<NonNullable<CellGame['repair']>>): CellGame => ({
  seed,
  winner,
  by: 'annihilation',
  ticks,
  ...(repair ? { repair: { ordered: 0, started: 0, finished: 0, parts: 0, released: 0, lost: 0, other: 0, running: 0, hp: 0, ...repair } } : {}),
});
const file = (open: boolean, games: CellGame[]): CellFile => ({ cell: 'm annihilation kdf/kdf', open, games });

describe('the repair table (GH-3191)', () => {
  it('counts the winners that moved each way', () => {
    const r = readCell(file(false, [game(1, 0, 20), game(2, 1, 20)]), file(true, [game(1, 1, 20, { ordered: 1, started: 1, finished: 1 }), game(2, 1, 20, {})]));
    expect([r.closed, r.open, r.flips]).toEqual([[1, 1, 0], [0, 2, 0], { toEast: 1, toWest: 0, draw: 0 }]);
    expect(r.beyondChance).toBe(false);
  });

  it('calls a shift beyond chance only on an exact two-sided sign test', () => {
    // n winners all moved east: five is 1 in 16 by luck (0.0625), six is 1 in 32 (0.031).
    const moved = (n: number) => {
      const seeds = Array.from({ length: n }, (_, i) => i);
      return readCell(file(false, seeds.map((i) => game(i, 0, 20))), file(true, seeds.map((i) => game(i, 1, 20, { ordered: 1 }))));
    };
    expect([moved(5).p, moved(5).beyondChance]).toEqual([0.0625, false]);
    expect([moved(6).p, moved(6).beyondChance]).toEqual([0.03125, true]);
  });

  it('a cell with no finished repair is no sample, never fair', () => {
    const r = readCell(file(false, [game(1, 0, 20), game(2, 1, 20)]), file(true, [game(1, 0, 20, { ordered: 1, started: 1, released: 1 }), game(2, 1, 20, {})]));
    const row = table([r]).split('\n')[2];
    expect(row).toContain('| within | 50.0 / 50.0 | no sample |');
    expect(row).toMatch(/\| no sample \|$/);
  });

  it('refuses arms on different seeds, and a game that differs with no repair started', () => {
    expect(() => readCell(file(false, [game(1, 0, 20)]), file(true, [game(2, 0, 20, {})]))).toThrow(/different seeds/);
    expect(() => readCell(file(false, [game(1, 0, 20)]), file(true, [game(1, 1, 20, {})]))).toThrow(/no repair ordered/);
    expect(() => readCell(file(false, [game(1, 0, 20)]), file(true, [game(1, 1, 20, { ordered: 1 })]))).not.toThrow();
  });
});
