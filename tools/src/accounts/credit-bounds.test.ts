// GH-2381: creditBoundOf on literal missions. tools/src/credit_bounds.test.ts regenerates the shipped file and compares
// it, so it can only see shapes some shipped mission authors; this feeds the function constructed missions and checks
// literal totals: nested passengers, a gate_only placement, which objectives carry, and the roe floor.
import { describe, expect, it } from 'vitest';
import type { MissionJson, ObjectiveJson, PlacementJson } from '../../../packages/sim/src/mission';
import { creditBoundOf } from './credit-bounds';

const mission = (starting_force: readonly PlacementJson[], objectives: readonly ObjectiveJson[] = [], roe?: MissionJson['roe']): MissionJson => ({
  id: 'fixture_mission',
  map: { file: 'fixture_map' },
  ledger: { requires: [], produces: ['fixture.key'] },
  objectives,
  starting_force,
  ...(roe === undefined ? {} : { roe }),
});

describe('creditBoundOf: force', () => {
  it('a carrier placement of count 2 carrying a passenger placement of count 3 fields 8', () => {
    const m = mission([{ unit: 'apc_fixture', count: 2, passengers: [{ unit: 'inf_fixture', count: 3 }] }]);
    expect(creditBoundOf(m).force).toBe(8);
  });

  // The runtime refuses a passenger that carries passengers (mission.ts, "cannot carry passengers itself"), so the two
  // cases below are not legal missions: they pin that the BOUND counts at any depth, which can only over-count.
  it('counts a second level of passengers: 2 trucks, each carrying 3 carriers of 4 riders, field 32', () => {
    // A carrier with its 4 riders is 5 bodies; 3 of them are 15; a truck with them is 16; two trucks are 32.
    const m = mission([
      { unit: 'truck_fixture', count: 2, passengers: [{ unit: 'apc_fixture', count: 3, passengers: [{ unit: 'inf_fixture', count: 4 }] }] },
    ]);
    expect(creditBoundOf(m).force).toBe(32);
  });

  it('sums every passenger placement at every level, and every top-level placement', () => {
    const m = mission([
      {
        unit: 'truck_fixture',
        count: 2,
        passengers: [
          { unit: 'apc_fixture', count: 3, passengers: [{ unit: 'inf_fixture', count: 4 }, { unit: 'sniper_fixture', count: 5 }] },
          { unit: 'jeep_fixture', count: 1 },
        ],
      },
      { unit: 'inf_fixture', count: 1 },
      { unit: 'mbt_fixture', count: 7, gate_only: true },
    ]);
    // apc: 3 * (1 + 4 + 5) = 30; with the jeep the truck carries 31; two trucks: 2 * (1 + 31) = 64; then + 1 + 7 = 72.
    expect(creditBoundOf(m).force).toBe(72);
  });

  it('counts a gate_only placement beside an ordinary one', () => {
    const m = mission([
      { unit: 'inf_fixture', count: 1 },
      { unit: 'mbt_fixture', count: 4, gate_only: true },
    ]);
    expect(creditBoundOf(m).force).toBe(5);
  });

  it('is 0 with no starting force', () => {
    const m: MissionJson = { id: 'bare', map: { file: 'fixture_map' }, ledger: { requires: [], produces: ['fixture.key'] }, objectives: [] };
    expect(creditBoundOf(m).force).toBe(0);
  });
});

describe('creditBoundOf: carrying, failBelow and the ceiling', () => {
  const objectives: ObjectiveJson[] = [
    { id: 'win', type: 'reach', primary: true, carries: true },
    { id: 'carry_a', type: 'reach', primary: false, carries: true },
    { id: 'carry_b', type: 'reach', primary: false, carries: true },
    { id: 'flagged_off', type: 'reach', primary: false, carries: false },
    { id: 'unflagged', type: 'reach', primary: false },
  ];
  const force = [{ unit: 'apc_fixture', count: 2, passengers: [{ unit: 'inf_fixture', count: 3 }] }];

  it('counts only secondaries flagged carries: a primary with carries true is not counted', () => {
    expect(creditBoundOf(mission(force, objectives)).carrying).toBe(2);
  });

  it('failBelow is null with no roe block, and with a roe block that sets no floor', () => {
    expect(creditBoundOf(mission(force, objectives)).failBelow).toBeNull();
    expect(creditBoundOf(mission(force, objectives, { enabled: true })).failBelow).toBeNull();
  });

  it('failBelow is the authored number when present, 0 included', () => {
    expect(creditBoundOf(mission(force, objectives, { fail_below: 40 })).failBelow).toBe(40);
    expect(creditBoundOf(mission(force, objectives, { fail_below: 0 })).failBelow).toBe(0);
  });

  // win 100 + 40 a carrying secondary + 10 a body + a Conduct point over the floor (70, or fail_below + 20).
  it('the ceiling is the sim rule at those maxima, written out by hand', () => {
    expect(creditBoundOf(mission(force, objectives)).ceiling).toBe(100 + 40 * 2 + 10 * 8 + (100 - 70));
    expect(creditBoundOf(mission(force, objectives, { fail_below: 40 })).ceiling).toBe(100 + 40 * 2 + 10 * 8 + (100 - 60));
  });
});
