import { describe, expect, it } from 'vitest';
import { structures, units } from '@lions/data';
import { Sim, fx } from '@lions/sim';

// GH-3285 (the missile resupply design, sections 1 and 4): the shipped teams, carriers and buildings, on a real sim. What is authored is held as
// literals; what it does is one team with an empty tube beside one supply point, and nobody else on the field.

type Aura = { area?: readonly { restock_s?: number }[] };
const U = units as unknown as Record<string, { weapons?: { magazine?: number; hold_last?: number }[]; aura?: Aura }>;
const S = structures as unknown as Record<string, { aura?: Aura }>;
const supplies = (o: { aura?: Aura }): boolean => (o.aura?.area ?? []).some((e) => e.restock_s !== undefined);

/** 15 seconds in ticks: `restock_s` as shipped. (The 10 quiet seconds after a shot or a hit are the sim's rule, held in `restock.test.ts`; nobody fires here.) */
const EVERY = 300;

/** An empty `team` of `side` at (10.5, 10.5) with `put` placing its supply point: the ticks at which rounds came back, over `ticks`. */
function rounds(team: string, side: 0 | 1, put: (sim: Sim, id: number) => void, ticks = 1500): number[] {
  const sim = new Sim({ seed: 3285, width: 40, height: 24, capacity: 8 });
  const id = sim.spawn(sim.addUnitType(U[team] as never), side, fx.from(10.5), fx.from(10.5));
  put(sim, id);
  sim.state.storesLeft[id * 2] = 0;
  const back: number[] = [];
  for (let t = 0; t < ticks; t++) for (const e of sim.tick()) if (e.kind === 'restocked' && e.entity === id) back.push(t);
  return back;
}
const carrier = (type: string, side: 0 | 1, x: number) => (sim: Sim): void => void sim.spawn(sim.addUnitType(U[type] as never), side, fx.from(x), fx.from(10.5));
/** A one-tile building of the shipped type, its centre `d` tiles east of the team. */
const building = (type: string, d: number) => (sim: Sim): void => void sim.addStructure(sim.addStructureType(S[type] as never), [10 * 40 + 10 + d]);

describe('GH-3285: missile teams can run out', () => {
  it('exactly three teams carry a stock, four rounds with the last two kept, and exactly seven supply points hand one out', () => {
    const stocked = Object.entries(U).filter(([, u]) => (u.weapons ?? []).some((w) => w.magazine !== undefined));
    expect(stocked.map(([id]) => id).sort()).toEqual(['at_nlos_team', 'at_team', 'atgm_cell']);
    for (const [id, u] of stocked) expect(u.weapons?.map((w) => [w.magazine, w.hold_last]), id).toEqual([[4, 2]]);
    expect(Object.keys(U).filter((id) => supplies(U[id])).sort()).toEqual(['apc_eitan', 'apc_kipod', 'ifv_namer']);
    expect(Object.keys(S).filter((id) => supplies(S[id])).sort()).toEqual(['camp', 'kdf_forward_camp', 'kdf_workshop', 'militia_weapons_workshop']);
  });

  it.each(['ifv_namer', 'apc_eitan', 'apc_kipod'])('a parked %s refills the Spike team from empty to four, a round every 15 seconds', (type) => {
    const back = rounds('at_team', 0, carrier(type, 0, 12));
    // Tick 0 is the first; the aura pass covers the team on it.
    expect(back.map((t) => t + 1)).toEqual([EVERY, 2 * EVERY, 3 * EVERY, 4 * EVERY]);
  });

  it('three tiles from the carrier is too far, and a jeep hands out nothing', () => {
    expect(rounds('at_team', 0, carrier('ifv_namer', 0, 13.5))).toEqual([]);
    expect(rounds('at_team', 0, carrier('jeep_shoded', 0, 12))).toEqual([]);
  });

  it('riding in the parked Namer counts', () => {
    const back = rounds('at_team', 0, (sim, id) => {
      const c = sim.spawn(sim.addUnitType(U.ifv_namer as never), 0, fx.from(12), fx.from(10.5));
      sim.queueCommand({ kind: 'load', ids: [id], carrier: c });
    });
    expect(back.length).toBeGreaterThanOrEqual(3);
  });

  it.each([['camp', 0, 'at_team'], ['kdf_forward_camp', 0, 'at_nlos_team'], ['kdf_workshop', 0, 'at_team'], ['militia_weapons_workshop', 1, 'atgm_cell']] as const)(
    '%s refills side %i\'s team within four tiles, not five, and nobody from the other side',
    (type, side, team) => {
      expect(rounds(team, side, building(type, 3)).length).toBe(4);
      expect(rounds(team, side, building(type, 5))).toEqual([]);
      expect(rounds(team, side === 0 ? 1 : 0, building(type, 3))).toEqual([]);
    },
  );
});
