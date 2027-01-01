import { afterEach, describe, expect, it } from 'vitest';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { units } from '@lions/data';
import { SETS, balanceRows, checkProof, flightTicks, table } from './missile-speed';
import { heldSpeeds, holdSpeeds, parseSpeeds } from './missile-speed-preload';
import { DUELS, playDuel } from './missile-speed-duels';

const TODAY = heldSpeeds();
afterEach(() => holdSpeeds(TODAY));

/** Ticks between the first shot of a Kornet cell `tiles` from a bare hull and its landing, in the sim. */
function flown(tiles: number): number {
  const sim = new Sim({ seed: 11, width: 40, height: 9, capacity: 4 });
  sim.spawn(sim.addUnitType(units.atgm_cell), 1, fx.from(4.5), fx.from(4.5), 0);
  sim.spawn(sim.addUnitType({ ...units.mbt_lavi, weapons: [], hull: { ...units.mbt_lavi.hull, aps: undefined } } as unknown as UnitTypeJson), 0, fx.from(4.5 + tiles), fx.from(4.5), 32768);
  let fired = -1;
  for (let t = 0; t < 1200; t++) {
    for (const e of sim.tick()) {
      if (e.kind === 'fire' && fired < 0) fired = e.tick;
      if (e.kind === 'impact' && fired >= 0) return e.tick - fired;
    }
  }
  throw new Error('no shot landed');
}

const piece = (set: string, head: string, speeds = [4, 6, 5]): Parameters<typeof table>[0][number] => ({ part: 'flight', set, piece: 'all', speeds, head, machine: 'm', seconds: 1, data: [] });

describe('GH-3507 missile speed trials', () => {
  it('"today" is what the sim holds: the script refuses to run when the two differ', () => {
    expect(heldSpeeds()).toEqual(SETS.today);
  });

  it('a trial speed reaches the sim, and the flight table is what the sim flies', () => {
    for (const [speed, ticks] of [[4, 39], [8, 19], [10, 15]] as const) {
      holdSpeeds([speed, 6, 5]);
      expect(flown(8)).toBe(ticks);
      expect(flightTicks(speed, 8) - 1).toBe(ticks);
    }
  });

  it('refuses a run in which a process held other speeds, or none spoke', () => {
    const line = (speeds: number[]): string => `${JSON.stringify({ args: ['x'], speeds })}\n`;
    expect(() => checkProof(line([8, 10, 9]), [8, 10, 9])).not.toThrow();
    expect(() => checkProof(line([8, 10, 9]) + line([4, 6, 5]), [8, 10, 9])).toThrow('held 4,6,5');
    expect(() => checkProof('', [8, 10, 9])).toThrow('no process');
    expect(() => parseSpeeds('8,10')).toThrow('three speeds');
    expect(() => parseSpeeds('8,0,9')).toThrow('three speeds');
  });

  it('the table refuses two versions of the code, two speeds under one name, and no "today"', () => {
    expect(() => table([piece('today', 'abc'), piece('a', 'def')])).toThrow('different code');
    expect(() => table([piece('today', 'abc'), piece('today', 'abc', [5, 6, 5])])).toThrow('was run at');
    expect(() => table([piece('a', 'abc')])).toThrow('no "today"');
  });

  it('reads the balance command, a missed row included', () => {
    const rows = balanceRows('GDD §5.7 validation targets — max tier\nPASS  ATGM Pk vs unprotected armour   measured 0.71  (target ≈0.7 (0.60–0.80))\n      400 launches\nFAIL  Raid escape  measured 41%  (target ≥60%)\n');
    expect(rows).toEqual([
      { table: 'max tier', name: 'ATGM Pk vs unprotected armour', pass: true, measured: '0.71' },
      { table: 'max tier', name: 'Raid escape', pass: false, measured: '41%' },
    ]);
    expect(() => balanceRows('nothing')).toThrow('no balance row');
  });

  it('smoke hides the hull when it is laid before the shot, and changes nothing about a missile already flying', () => {
    const arm = (end: string): ReturnType<typeof playDuel> => {
      const d = DUELS.find((x) => x.name === `one cell, one bare hull: ${end}`);
      if (d === undefined) throw new Error(end);
      return playDuel(d, 12);
    };
    const open = arm('in the open');
    expect(arm('smoke 1 s before the launch').firstShotS).toBeGreaterThan(open.firstShotS + 5);
    const late = arm('smoke 0.25 s after the launch');
    expect([late.firstShotS, late.firstHitPct]).toEqual([open.firstShotS, open.firstHitPct]);
  });
});
