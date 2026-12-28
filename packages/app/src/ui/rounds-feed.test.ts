// GH-3284: the feed's two lines about rounds, fed by a REAL `Sim` through the adapter the game uses (`alertWorldFor`), so the events, the
// stores and the words are the game's. Two teams of ours and one of the enemy's stand by a parked carrier each. Oracles are literal lines.
import { describe, expect, it } from 'vitest';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import { alertWorldFor } from './alert-world';
import { alertsForTick, initAlertState, type Alert, type AlertState } from './alerts';
import { alertNotice } from './mission-notice';

const SOFT = { front: 10, side: 10, rear: 10 };
const MISSILE = { id: 'spike_atgm', type: 'he', range_tiles: 10, accuracy: 0.8, penetration: 60, damage: 40, rof_per_min: 40, magazine: 2 } as const;
const MG = { id: 'pintle_mg', type: 'hmg', range_tiles: 10, accuracy: 0.6, penetration: 20, damage: 4, rof_per_min: 120 } as const;
const TEAM: UnitTypeJson = { id: 'rf_team', role: 'infantry', hull: { hp: 300, armor: SOFT }, mobility: { speed_tiles_s: 1 }, sensors: { optics: 2, sight_tiles: 12, signature: 1 }, weapons: [MISSILE] };
const TRUCK: UnitTypeJson = { ...TEAM, id: 'rf_truck', weapons: [MISSILE, MG] };
const CARRIER: UnitTypeJson = {
  id: 'rf_carrier', role: 'apc', hull: { hp: 3000, armor: { front: 200, side: 200, rear: 200 } }, mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 2, signature: 1 }, aura: { area: [{ radius: 2, affects: 'foot', stationary: true, restock_s: 5 }] },
};
/** Unarmed, and too much of it for anything here to end. */
const HULK: UnitTypeJson = { id: 'rf_hulk', role: 'mbt', hull: { hp: 30000, armor: { front: 200, side: 200, rear: 200 } }, mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 2, signature: 1 } };

const at = (n: number): number => fx.from(n + 0.5);
function world(viewer = 0) {
  const sim = new Sim({ seed: 0x3284, width: 48, height: 24, capacity: 16 });
  const teamT = sim.addUnitType(TEAM);
  const truckT = sim.addUnitType(TRUCK);
  const carrierT = sim.addUnitType(CARRIER);
  const hulkT = sim.addUnitType(HULK);
  const team = sim.spawn(teamT, 0, at(4), at(4));
  sim.spawn(carrierT, 0, at(4), at(5));
  const names: Record<string, { name: string }> = { rf_team: { name: 'Spike team' }, rf_truck: { name: 'Gun truck' } };
  const aw = alertWorldFor({ sim, runtime: () => null, mission: null, map: { zones: {}, markers: {}, width: 48 }, units: names, placeOf: () => 'here', viewer });
  let state: AlertState = initAlertState();
  /** Ticks on, and every alert the rounds raised, as the feed prints it. */
  const run = (ticks: number, each?: (events: SimEvent[]) => void): { alert: Alert; text: string }[] => {
    const out: { alert: Alert; text: string }[] = [];
    for (let i = 0; i < ticks; i++) {
      const events = sim.tick();
      each?.(events);
      const r = alertsForTick(state, events, [], aw, sim.tickCount);
      state = r.state;
      for (const a of r.alerts) if (a.kind === 'rounds' && a.line !== null) out.push({ alert: a, text: alertNotice(a.line)[0] });
    }
    return out;
  };
  return { sim, teamT, truckT, hulkT, team, run };
}

describe('a team that fires its last round, and is full again (GH-3284)', () => {
  it('one line at the last round, one when full, and none for the rounds in between', () => {
    const w = world();
    const hulk = w.sim.spawn(w.hulkT, 1, at(11), at(4));
    const spent = w.run(200);
    expect(spent.map((x) => x.text)).toEqual(['<b>no rounds left</b> — Spike team · in view']);
    expect(spent[0].alert).toMatchObject({ tier: 'minor', tone: 'warn', cue: 'alert.minor', at: { x: 4.5, y: 4.5 }, count: 1 });
    w.sim.debugKill(hulk);
    const handed: number[] = [];
    const full = w.run(500, (events) => {
      for (const e of events) if (e.kind === 'restocked') handed.push(e.left);
    });
    expect(handed).toEqual([1, 2]);
    expect(full.map((x) => x.text)).toEqual(['<b>full again</b> — Spike team · in view']);
    expect(full[0].alert).toMatchObject({ tier: 'minor', tone: 'good', cue: 'alert.minor' });
  });

  it('a round handed over and fired at once does not repeat the line: said once until the team has been full', () => {
    const w = world();
    w.sim.spawn(w.hulkT, 1, at(11), at(4)); // stays in reach, so each round is fired as it arrives
    let emptied = 0;
    const lines = w.run(1600, (events) => {
      emptied += events.filter((e) => e.kind === 'storesEmpty').length;
    });
    expect(emptied).toBeGreaterThan(2);
    expect(lines.map((x) => x.text)).toEqual(['<b>no rounds left</b> — Spike team · in view']);
  });

  it('a team that took three rounds back, left, and fired them is told again; its first fill is still "full again"', () => {
    const w = world();
    const first = w.sim.spawn(w.hulkT, 1, at(11), at(4));
    expect(w.run(200)).toHaveLength(1);
    w.sim.debugKill(first);
    // A magazine of two is full at two, so this one is filled to one short of a bigger load.
    const big = w.sim.addUnitType({ ...TEAM, id: 'rf_big', weapons: [{ ...MISSILE, magazine: 4 }] });
    const team = w.sim.spawn(big, 0, at(5), at(4));
    const second = w.sim.spawn(w.hulkT, 1, at(12), at(4));
    w.sim.debugKill(w.team);
    expect(w.run(400).map((x) => x.text)).toEqual(['<b>no rounds left</b> — rf_big · in view']);
    w.sim.debugKill(second);
    let left = 0;
    for (let i = 0; i < 700 && left < 3; i++) {
      const lines = w.run(1, (events) => {
        for (const e of events) if (e.kind === 'restocked' && e.entity === team) left = e.left;
      });
      expect(lines).toEqual([]);
    }
    expect(left).toBe(3);
    const third = w.sim.spawn(w.hulkT, 1, at(12), at(4));
    expect(w.run(400).map((x) => x.text)).toEqual(['<b>no rounds left</b> — rf_big · in view']);
    w.sim.debugKill(third);
    expect(w.run(900).map((x) => x.text)).toEqual(['<b>full again</b> — rf_big · in view']);
  });

  it('a team topped up without having run dry is not news', () => {
    const w = world();
    w.sim.state.storesLeft[w.team * 2] = 1;
    let handed = 0;
    expect(w.run(300, (events) => (handed += events.filter((e) => e.kind === 'restocked').length))).toEqual([]);
    expect(handed).toBe(1);
  });

  it('a unit with a gun that never runs out is not "out of rounds" when its missiles are', () => {
    const w = world();
    w.sim.debugKill(w.team);
    const truck = w.sim.spawn(w.truckT, 0, at(4), at(8));
    w.sim.spawn(w.hulkT, 1, at(11), at(8));
    let emptied = 0;
    expect(w.run(300, (events) => (emptied += events.filter((e) => e.kind === 'storesEmpty' && e.entity === truck).length))).toEqual([]);
    expect(emptied).toBe(1);
  });

  it('the other seat hears of its own team', () => {
    const w = world(1);
    w.sim.debugKill(w.team);
    w.sim.spawn(w.teamT, 1, at(30), at(12));
    w.sim.spawn(w.hulkT, 0, at(37), at(12));
    expect(w.run(200).map((x) => x.text)).toEqual(['<b>no rounds left</b> — Spike team · in view']);
  });

  it('an enemy team that runs dry is never told', () => {
    const w = world(1);
    w.sim.spawn(w.hulkT, 1, at(11), at(4));
    let emptied = 0;
    expect(w.run(200, (events) => (emptied += events.filter((e) => e.kind === 'storesEmpty').length))).toEqual([]);
    expect(emptied).toBe(1);
  });
});
