import { fx } from './fixed';
import { MissionRuntime, type LedgerData, type MissionJson } from './mission';
import { Sim, type UnitTypeJson } from './sim';
import type { Checkpoint } from './runtime-sink-world.test-helper';

// The surrender world (GH-18 B2): the snapshot witness's world for a runtime whose context turns surrender on, the one kind
// of runtime that carries the `when: 'surrender'` row `aimedAtPrisoner`. None of the other witness worlds sets the flag (a
// versus room never does, and the golden replays are pinned without it), so without this world that row would be one no
// fork ever restored and no census ever saw filled. The file name is not matched by vitest's `*.test.ts` glob on purpose.
//
// A 16-high strip, and a real surrender, not a synthetic event: the enemy cell at (16,8) is BLIND (sight 1), so broken by
// a sourceless shock (`debugSuppress`, which is not hostile fire) it holds where it stands. The unarmed captor at (13,8)
// walks to 1.5 tiles once the cell has routed, and takes him. Only then is the gunner, parked out of range at (30,8), ordered
// onto the prisoner: its rounds are aimed fire on a prisoner (`aimedAtPrisoner`), and the one that kills him costs Conduct.
// Ids: 0 the captor, 1 the gunner, 2 the cell.

const RIFLE = {
  id: 'sw_rifle',
  type: 'small_arms',
  range_tiles: 8,
  accuracy: 0.6,
  penetration: 8,
  damage: 15,
  suppression: 50,
  rof_per_min: 300,
} as const;

export const SW_CAPTOR: UnitTypeJson = {
  id: 'sw_captor',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};

export const SW_GUNNER: UnitTypeJson = { ...SW_CAPTOR, id: 'sw_gunner', weapons: [RIFLE] };

export const SW_CELL: UnitTypeJson = {
  id: 'sw_cell',
  role: 'infantry',
  hull: { hp: 300, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1, sight_tiles: 1, signature: 0.6 },
  weapons: [RIFLE],
};

/** A civilian, for the mission tests' abduct variant (registered last, so no other type's index moves). */
export const SW_CIV: UnitTypeJson = {
  id: 'sw_civ',
  role: 'support',
  faction: 'civilian',
  hull: { hp: 200, armor: { front: 0, side: 0, rear: 0 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 4, signature: 1 },
};

export const SW_CAPTOR_ID = 0;
export const SW_GUNNER_ID = 1;
export const SW_CELL_ID = 2;

export function surrenderMission(): MissionJson {
  return {
    id: 'surrender_world',
    map: { file: 'none' },
    ledger: { requires: [], produces: ['prisoners.taken'] },
    objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 900 }],
    starting_force: [
      { unit: SW_CAPTOR.id, count: 1, at: [13, 8] },
      { unit: SW_GUNNER.id, count: 1, at: [30, 8] },
    ],
    enemy: { garrison: [{ unit: SW_CELL.id, count: 1, at: [16, 8] }] },
  };
}

/** The world, started, with surrender on. `mission` replaces the surrender mission (the same types and strip): a caller's
 *  variant, as the mission tests' objectives and ledger contracts. */
export function surrenderWorld(mission: MissionJson = surrenderMission(), ledger?: LedgerData): { sim: Sim; rt: MissionRuntime } {
  const sim = new Sim({ seed: 0x18b2, width: 40, height: 16, capacity: 8 });
  const ids = new Map<string, number>();
  for (const t of [SW_CAPTOR, SW_GUNNER, SW_CELL, SW_CIV]) ids.set(t.id, sim.addUnitType(t));
  const rt = new MissionRuntime(sim, mission, {
    typeIdOf: (u) => {
      const t = ids.get(u);
      if (t === undefined) throw new Error(`surrender world: unknown unit ${u}`);
      return t;
    },
    markers: { exit: [38, 8], refuge: [1, 1] },
    zones: { yard: [12, 6, 6, 5], exit_zone: [36, 6, 3, 5] },
    ledger,
    surrender: true,
  });
  rt.start();
  return { sim, rt };
}

/** The inputs, read from the sim's own state alone (so a world restored from a cut is driven the same way): side 0 knows
 *  where the cell is; the shock until he routs; the captor's walk once he has; the gunner's order once he is a prisoner. */
export function surrenderDrive(sim: Sim): void {
  const st = sim.state;
  const cell = SW_CELL_ID;
  if (st.alive[cell] !== 1) return;
  sim.identifyTo(0, cell);
  const prisoner = sim.isPrisoner(cell);
  if (st.routed[cell] === 0 && !prisoner) sim.debugSuppress(cell, fx.from(2));
  if (st.routed[cell] === 1 && st.moving[SW_CAPTOR_ID] === 0 && st.posX[SW_CAPTOR_ID] < fx.from(14.9)) {
    sim.queueCommand({ kind: 'move', ids: [SW_CAPTOR_ID], x: fx.from(15.0), y: st.posY[cell] });
  }
  if (prisoner && st.focusTarget[SW_GUNNER_ID] !== cell) sim.queueCommand({ kind: 'attack', ids: [SW_GUNNER_ID], target: cell });
}

export function surrenderAdvance(w: { readonly sim: Sim; readonly rt: MissionRuntime }): void {
  surrenderDrive(w.sim);
  w.rt.step(w.sim.tick());
}

/** The world's length, in ticks: past the rout (200), the surrender (223), the first aimed round (368) and the rear (422). */
export const SW_TICKS = 700;

/** Walk the surrender world, checking every 20 ticks and at the moment the aimed-at row first fills. */
export function walkSurrender(at: (c: Checkpoint) => void): void {
  const { sim, rt } = surrenderWorld();
  at({ label: 'surrender@0', rt, sim });
  let aimedSeen = false;
  for (let t = 1; t <= SW_TICKS; t++) {
    surrenderAdvance({ sim, rt });
    const aimed = (rt as unknown as { aimedAtPrisoner: Set<number> }).aimedAtPrisoner.size > 0;
    if (aimed && !aimedSeen) at({ label: `surrender@${t} (a round aimed at the prisoner)`, rt, sim });
    aimedSeen = aimed;
    if (t % 20 === 0) at({ label: `surrender@${t}`, rt, sim });
  }
}
