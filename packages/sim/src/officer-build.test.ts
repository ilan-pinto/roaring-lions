import { describe, expect, it } from 'vitest';
import { MissionRuntime, type MissionJson } from './mission';
import { Sim, type UnitTypeJson } from './sim';

// GH-298 (officers S9b): an officer is never built. Once his type ships, a camp mission would sell him for `cost.logistics` (about
// 200, one second) the moment his gate opens, on top of the slot. His type carries the refusal; `unitInfo` still answers for him,
// because the officer in the slot takes population. Builds its own runtime from literals.

const SQUAD: UnitTypeJson = {
  id: 'ob_squad', role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [{ id: 'rifles', type: 'small_arms', range_tiles: 7, effective_range_tiles: 5.5, accuracy: 0.6, penetration: 8, damage: 1, suppression: 0, rof_per_min: 300 }],
};
const OFFICER: UnitTypeJson = { ...SQUAD, id: 'ob_officer', officer: { branch: 'infantry' } };
/** The control: the same unit with no officer block. */
const TWIN: UnitTypeJson = { ...SQUAD, id: 'ob_twin' };

function world() {
  const sim = new Sim({ seed: 11, width: 40, height: 12, capacity: 64 });
  const ids = new Map([SQUAD, OFFICER, TWIN].map((t) => [t.id, sim.addUnitType(t)]));
  sim.addStructureType({ id: 'camp', name: 'Field Camp', hp_per_tile: 300, garrison_slots: 3, rubble_cover: 2, produces_for: 0 });
  sim.addStructureType({ id: 'camp_s1', name: 'Enemy Camp', hp_per_tile: 300, garrison_slots: 3, rubble_cover: 2, produces_for: 1 });
  const mission: MissionJson = {
    id: 'officer_build', map: { file: 'none', player_start: [3, 5] },
    ledger: { requires: [], produces: [] },
    objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
    starting_force: [{ unit: 'ob_squad', count: 1, at: [3, 8] }],
    structures: [{ type: 'camp', at: [10, 3], size: [2, 2] }, { type: 'camp_s1', at: [30, 3], size: [2, 2] }],
  };
  const rt = new MissionRuntime(sim, mission, {
    typeIdOf: (u) => ids.get(u) ?? 0, markers: {}, zones: {},
    economy: { logisticsStart: [1200, 1200], logisticsRatePerMin: [0, 0] },
    // Open to everyone and cheap: nothing but the officer rule can refuse here.
    unitInfo: () => ({ logistics: 200, buildTimeS: 1, population: 1 }),
  });
  rt.start();
  const count = (id: string): number => Array.from({ length: sim.entityCount }, (_, e) => sim.unitTypes[sim.state.typeIdx[e]].id).filter((x) => x === id).length;
  return { sim, rt, count, step: (n: number): void => { for (let i = 0; i < n; i++) rt.step(sim.tick()); } };
}

describe('GH-298 S9b: a camp never builds an officer', () => {
  it('refuses him on both sides, with a reason, on any line, and takes nothing; the same unit without the block is built', () => {
    const w = world();
    for (const side of [0, 1] as const) {
      expect(w.rt.canBuild('ob_officer', undefined, side), `side ${side}`).toBe(false);
      expect(w.rt.buildBlockedReason('ob_officer', side)).toBe('not available in the field');
      expect(w.rt.popCapped('ob_officer', side)).toBe(false);
      expect(w.rt.requestBuild('ob_officer', undefined, side)).toBe(false);
    }
    expect(w.rt.canBuild('ob_officer', 0)).toBe(false);
    expect(w.rt.buildBlockedReasonOn('ob_officer', 0)).toBe('not available in the field');
    expect(w.rt.logistics).toBe(1200);
    expect(w.rt.requestBuild('ob_twin')).toBe(true);
    expect(w.rt.logistics).toBe(1000);
    w.step(60);
    expect([w.count('ob_officer'), w.count('ob_twin')]).toEqual([0, 1]);
  });

  it('refuses a queued build command for him', () => {
    const w = world();
    w.sim.queueCommand({ kind: 'build', unit: 'ob_officer', side: 0 });
    expect(w.rt.applyQueued()).toBe(0);
    w.sim.queueCommand({ kind: 'build', unit: 'ob_twin', side: 0 });
    expect(w.rt.applyQueued()).toBe(1);
  });
});
