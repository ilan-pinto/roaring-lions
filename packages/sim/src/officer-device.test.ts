// GH-298 (officers S5) beside GH-7 (explosive devices): the one world with both. Each replay pin in determinism.test.ts
// sees only its own block of hash() and its own columns; here both latches are up, so a clash between them shows.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { DW_DEVICE, DW_EOD, DW_SQUAD } from './device-world.test-helper';
import { encodeSim, restoreSim } from './snapshot';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';

const DALIA: UnitTypeJson = {
  ...DW_SQUAD,
  id: 'od_dalia',
  role: 'engineer',
  officer: { branch: 'engineer' },
  abilities: ['dig_in'],
  orders: { dig_in: { charges: 2, radius: 5, settle_s: 2, cover_step: 1, cover_cap: 1 } },
};
const TEAM = 0;
const OFFICER = 1;

/** Side 1's device at (12, 6), an EOD team and Dalia on side 0. */
function build(teamX: number): Sim {
  const sim = new Sim({ seed: 7, width: 32, height: 16, capacity: 24 });
  const eod = sim.addUnitType(DW_EOD);
  const dalia = sim.addUnitType(DALIA);
  sim.addDeviceType(DW_DEVICE);
  sim.addDevice('dw_charge', 12, 6, 1);
  sim.spawn(eod, 0, fx.from(teamX), fx.from(6.5));
  sim.spawn(dalia, 0, fx.from(10.5), fx.from(8.5));
  return sim;
}
const kinds = (ev: readonly SimEvent[]): string[] => ev.map((e) => e.kind).filter((k) => k === 'orderRefused' || k === 'deviceDefused' || k === 'deviceDetonated');

describe('an officer and an explosive device in one world', () => {
  it('a team walking to a device is not dug in by the order; working beside it, it is, and the defuse clock runs on', () => {
    const sim = build(6.5);
    sim.queueCommand({ kind: 'move', ids: [TEAM], x: fx.from(7.5), y: fx.from(6.5) });
    sim.tick();
    sim.queueCommand({ kind: 'digIn', officer: OFFICER }); // Dalia herself, who stands: the walking team is now the only man left to reach
    sim.tick();
    expect([sim.digSettleOf(TEAM), sim.digSettleOf(OFFICER)]).toEqual([0, 39]);
    sim.queueCommand({ kind: 'defuse', ids: [TEAM], device: 0 });
    sim.tick();
    expect(sim.state.moving[TEAM]).toBe(1);
    const left = sim.officerOrderOf(OFFICER, 'dig_in');
    sim.queueCommand({ kind: 'digIn', officer: OFFICER });
    expect(kinds(sim.tick())).toEqual(['orderRefused']);
    expect(sim.officerOrderOf(OFFICER, 'dig_in')).toEqual(left);

    for (let t = 0; t < 400 && sim.defuseTicks[TEAM] < 5; t++) sim.tick();
    expect(sim.defuseTicks[TEAM]).toBe(5);
    sim.queueCommand({ kind: 'digIn', officer: OFFICER });
    expect(kinds(sim.tick())).toEqual([]);
    expect([sim.defuseTicks[TEAM], sim.digSettleOf(TEAM)]).toEqual([6, 39]);
    const after: SimEvent[] = [];
    for (let t = 0; t < 40; t++) after.push(...sim.tick());
    expect(kinds(after)).toEqual(['deviceDefused']);
    expect(sim.isDugIn(TEAM)).toBe(true);
  });

  it('a save taken anywhere in the defuse and the settle plays on to the same hashes, and both blocks are in the hash', () => {
    const TICKS = 160;
    const drive = (s: Sim, t: number): void => {
      if (t === 2) s.queueCommand({ kind: 'digIn', officer: OFFICER });
      if (t === 4) s.queueCommand({ kind: 'defuse', ids: [TEAM], device: 0 });
    };
    const a = build(8.5);
    const hashes: number[] = [];
    const saves: Uint8Array[] = [];
    const events: SimEvent[] = [];
    for (let t = 0; t < TICKS; t++) {
      drive(a, t);
      if (t % 20 === 0) saves.push(encodeSim(a)); // the queued order included
      events.push(...a.tick());
      hashes.push(a.hash());
    }
    expect(kinds(events), 'the defuse finished inside the run').toEqual(['deviceDefused']);
    expect(a.isDugIn(OFFICER)).toBe(true);
    saves.forEach((save, k) => {
      const b = build(8.5);
      restoreSim(b, save);
      for (let t = k * 20; t < TICKS; t++) {
        if (t !== k * 20) drive(b, t);
        b.tick();
        expect(b.hash(), `saved at ${k * 20}, tick ${t}`).toBe(hashes[t]);
      }
    });
    const cols = a as unknown as Record<string, Int32Array>;
    for (const name of ['dvContact', 'dvAlive', 'defuseOrder', 'defuseTicks', 'dugIn', 'digSettle', 'bornOfOfficer', 'auraSuppDecay']) {
      const before = a.hash();
      cols[name][0] ^= 1;
      expect(a.hash(), name).not.toBe(before);
      cols[name][0] ^= 1;
      expect(a.hash()).toBe(before);
    }
  });
});
