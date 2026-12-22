import { MissionRuntime, type MissionEvent, type MissionJson } from './mission';
import { fx, type Fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';

// The priority-call world (GH-298, officers S6): a mission with the fires officer in its slot. It is the one runtime world
// that makes a priority call, so the one that fills the `when: 'officer'` state rows `priorityCalls` and `priorityReadyTick`.
// `officer-priority-call.test.ts` reads it, and the fork witness cuts it (`PRIORITY_WORLD`). The file name is not matched by
// vitest's `*.test.ts` glob on purpose: it holds no spec.

const SQUAD: UnitTypeJson = {
  id: 'pc_squad', role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};
const SAGI: UnitTypeJson = {
  ...SQUAD, id: 'pc_sagi', role: 'support',
  sensors: { optics: 1.6, sight_tiles: 12, signature: 0.5 },
  officer: { branch: 'fires' },
  aura: { observer: { indirect_scatter_mult: 0.5 } },
  abilities: ['call_strike'],
  orders: { call_strike: { cooldown_s: 60, free_calls: 1, scatter_mult: 0.5 } },
};
/** An officer with no call: Maya's block, nothing else. */
const MAYA: UnitTypeJson = {
  ...SQUAD, id: 'pc_maya', officer: { branch: 'infantry' },
  aura: { area: [{ radius: 5, affects: 'foot', supp_recovery_mult: 1.5, rout_delay_mult: 1.5 }] },
};

const at = (n: number): Fx => fx.from(n);
/** A point he sees (about 7 tiles off), and one past his 12. */
export const PC_SEEN: readonly [Fx, Fx] = [at(12.5), at(5.5)];
export const PC_UNSEEN: readonly [Fx, Fx] = [at(30.5), at(5.5)];

/** One squad each side, 33 tiles apart (nothing fights), and `officer` in the slot, at the squad's place. Ids: 0 the squad,
 *  1 the enemy, 2 the officer. */
export function priorityWorld(intel: number, officer: string | null = 'pc_sagi', humanHeld: readonly [boolean, boolean] = [true, false]) {
  const sim = new Sim({ seed: 0x2841, width: 40, height: 12, capacity: 16, humanHeld });
  const ids = new Map([SQUAD, SAGI, MAYA].map((t) => [t.id, sim.addUnitType(t)]));
  const mission: MissionJson = {
    id: 'pc_world', map: { file: 'none', player_start: [3, 5] }, ledger: { requires: [], produces: [] },
    objectives: [{ id: 'win', type: 'destroy_all', primary: true }],
    officer_slots: 1,
    resources: { logistics_start: 0, intel_start: intel },
    starting_force: [{ unit: 'pc_squad', count: 1, at: [5, 5] }],
    enemy: { garrison: [{ unit: 'pc_squad', count: 1, at: [38, 5] }] },
  };
  const rt = new MissionRuntime(sim, mission, {
    typeIdOf: (u) => ids.get(u) ?? -1, markers: {}, zones: {},
    officer: officer === null ? null : { unit: officer },
  });
  rt.start();
  const events: (SimEvent | MissionEvent)[] = [];
  const step = (n: number): void => {
    for (let i = 0; i < n; i++) {
      rt.applyQueued();
      const ev = sim.tick();
      events.push(...ev, ...rt.step(ev));
    }
  };
  const strikes = (): { tick: number; by: number; profile: number }[] =>
    events.flatMap((e) => (e.kind === 'strike' ? [{ tick: e.tick, by: e.by, profile: e.profile }] : []));
  return { sim, rt, step, strikes };
}

/** Sagi's id. */
export const PC_OFFICER = 2;

/** The witness's drive: he calls on tick 5 (free), and again on tick 1205, the first tick he may, for 250. */
export const PC_TICKS = 1400;
export function priorityDrive(sim: Sim, t: number): void {
  if (t === 5 || t === 1205) sim.queueCommand({ kind: 'priorityCall', side: 0, x: PC_SEEN[0], y: PC_SEEN[1] });
}
export function priorityAdvance(w: { readonly sim: Sim; readonly rt: MissionRuntime }): void {
  w.rt.applyQueued();
  w.rt.step(w.sim.tick());
}
