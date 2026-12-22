import { MissionRuntime, type LedgerData, type MissionContext, type MissionEvent, type MissionJson, type MissionOfficer } from './mission';
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';

// The officer RUNTIME world (GH-298, officers S7): a mission with an officer in its slot. `officer-world.test-helper.ts` is a
// bare `Sim`, for the aura; this one has the `MissionRuntime`, for the slot, the score and the `when: 'officer'` row. No other
// world has an officer in a mission. The file name is not matched by vitest's `*.test.ts` glob on purpose.
//
// A 30 x 16 field. The player's two tanks and a rifle squad start in the west, an ambulance beside them; two enemy cells hold
// the east, in rifle range of the squad, so the fight starts by itself. Ids with no officer: 0 and 1 the tanks, 2 the squad, 3 the ambulance, 4
// and 5 the cells; the officer is 6, spawned last.

const RIFLES = { id: 'rifles', type: 'small_arms', range_tiles: 7, effective_range_tiles: 5.5, accuracy: 0.6, penetration: 8, damage: 25, suppression: 40, rof_per_min: 300 };

export const OR_SQUAD: UnitTypeJson = {
  id: 'or_squad',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.6 }, // no footprint, as no shipped foot unit has one
  sensors: { optics: 1, sight_tiles: 10, signature: 0.6 },
  weapons: [RIFLES],
};
const OR_CELL: UnitTypeJson = { ...OR_SQUAD, id: 'or_cell' };
const OR_TANK: UnitTypeJson = {
  id: 'or_tank',
  role: 'mbt',
  hull: { hp: 3000, armor: { front: 700, side: 300, rear: 150 } },
  mobility: { speed_tiles_s: 1.1, footprint: { half_length_tiles: 1, half_width_tiles: 0.5 } },
  sensors: { optics: 1, sight_tiles: 12, signature: 1 },
  weapons: [],
};
const OR_AMBULANCE: UnitTypeJson = {
  id: 'or_ambulance',
  role: 'apc',
  hull: { hp: 900, armor: { front: 40, side: 30, rear: 20 }, transport_slots: 4, can_carry: ['wounded'] },
  mobility: { speed_tiles_s: 2 },
  sensors: { optics: 1, sight_tiles: 1 },
};
const OR_WOUNDED: UnitTypeJson = {
  id: 'or_wounded',
  role: 'wounded',
  hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
  mobility: { speed_tiles_s: 0.12 },
  sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
};
/** Maya's team: two figures, and every man who falls goes down (chance 1), so a test can count on him. */
const OR_MAYA: UnitTypeJson = {
  ...OR_SQUAD,
  id: 'or_maya',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 2, wounds: { wound_chance: 1, bleed_s: 60, type: 'or_wounded' } },
  officer: { branch: 'infantry' },
  aura: { area: [{ radius: 5, affects: 'foot', supp_recovery_mult: 1.5, rout_delay_mult: 1.5 }] },
};
const OR_RONEN: UnitTypeJson = {
  ...OR_TANK,
  id: 'or_ronen',
  officer: { branch: 'armour' },
  aura: { area: [{ radius: 6, affects: 'vehicle', supp_recovery_mult: 1.5, fire_distribution: true }] },
};

export const MAYA: MissionOfficer = { unit: 'or_maya' };
export const RONEN: MissionOfficer = { unit: 'or_ronen', replaces: 'or_tank' };

export const OR_TANK_0 = 0;
export const OR_SQUAD_ID = 2;
export const OR_AMBULANCE_ID = 3;
export const OR_CELL_ID = 4;
/** Maya. (Ronen is one lower: he comes in place of a tank.) */
export const OR_OFFICER_ID = 6;

/** Held 20 s, the mission is won; the ledger is written then. */
export function officerMission(over: Partial<MissionJson> = {}): MissionJson {
  return {
    id: 'officer_world',
    map: { file: 'none', player_start: [3, 3] },
    ledger: { requires: ['roster.surviving_units'], produces: ['roster.surviving_units', 'campaign.mission_results'] },
    objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 20 }],
    officer_slots: 1,
    starting_force: [
      { unit: 'or_tank', count: 2, at: [4, 4], from_ledger: true },
      { unit: 'or_squad', count: 1, at: [8, 12] },
      { unit: 'or_ambulance', count: 1, at: [3, 12] },
    ],
    enemy: { garrison: [{ unit: 'or_cell', count: 2, at: [14, 12] }] },
    ...over,
  };
}

/** The roster the two tanks are drawn from: a veteran, then a green crew. */
export const OR_LEDGER: LedgerData = {
  'roster.surviving_units': [
    { type: 'or_tank', veterancy: 3, missions: 4, kills: 9 },
    { type: 'or_tank', veterancy: 0, missions: 1, kills: 0 },
  ],
};

export interface OfficerRuntimeWorld {
  readonly sim: Sim;
  readonly rt: MissionRuntime;
  step(ticks: number): MissionEvent[];
  /** A hit of `hp`, by an enemy cell. */
  hit(id: number, hp: number): void;
}

/** The world, started. `officer` absent is a mission sent in without one. */
export function officerRuntimeWorld(officer?: MissionOfficer | null, over: Partial<MissionJson> = {}, ledger: LedgerData = OR_LEDGER, terrain?: (sim: Sim) => void): OfficerRuntimeWorld {
  const sim = new Sim({ seed: 0x2987, width: 30, height: 16, capacity: 24 });
  const ids = new Map<string, number>();
  for (const t of [OR_WOUNDED, OR_SQUAD, OR_CELL, OR_TANK, OR_AMBULANCE, OR_MAYA, OR_RONEN]) ids.set(t.id, sim.addUnitType(t));
  const ctx: MissionContext = {
    typeIdOf: (u) => {
      const t = ids.get(u);
      if (t === undefined) throw new Error(`officer world: unknown unit ${u}`);
      return t;
    },
    markers: { command_post: [10, 3] },
    zones: {},
    ledger,
    ...(officer === undefined ? {} : { officer }),
  };
  terrain?.(sim);
  const rt = new MissionRuntime(sim, officerMission(over), ctx);
  rt.start();
  return {
    sim,
    rt,
    step: (ticks) => {
      const out: MissionEvent[] = [];
      for (let i = 0; i < ticks; i++) out.push(...rt.step(sim.tick()));
      return out;
    },
    hit: (id, hp) => (sim as unknown as { applyDamage(t: number, d: number, by: number): SimEvent | void }).applyDamage(id, fx.fromInt(hp), OR_CELL_ID),
  };
}
