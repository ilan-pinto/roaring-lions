import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { fx, type Fx } from './fixed';
import { FlowField } from './flowfield';
import { Sim, TICKS_PER_SECOND, type SimEvent, type UnitTypeJson } from './sim';
import { CORRIDOR_RECHECK_TICKS, FS_MORTAR_BARRAGE, FS_SMOKE_SCREEN, STRIKE_DELAY_TICKS } from './tuning';
import {
  FIRE_SUPPORT_KINDS,
  MissionRuntime,
  type SupportKind,
  type LedgerData,
  type LedgerMissingEntry,
  type LedgerRosterEntry,
  type MissionContext,
  type MissionEvent,
  type MissionJson,
  type ObjectiveJson,
  type PlacementJson,
} from './mission';
import { encodeRuntimeSection } from './runtime-snapshot';
import { encodeSim, restoreSim } from './snapshot';
import { corridorCut, corridorRoute, makeRouteSource } from './corridor';
import { CREDIT_WEIGHTS, creditInputFrom, creditsFor } from './credits';
import type { TunnelRouteJson } from './tunnels';
import { CF_CELL, CF_CIV, CF_KDF, CF_WOUNDED } from './civ-fire-world.test-helper';

// Mission runtime tests: the declarative vocabulary (GDD §6) interpreted
// deterministically. Small worlds, headless, seconds of sim time.

const SQUAD: UnitTypeJson = {
  id: 'm_squad',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.5 },
  sensors: { optics: 1.0, sight_tiles: 8, signature: 0.6 },
  weapons: [
    { id: 'rifles', type: 'small_arms', range_tiles: 7, effective_range_tiles: 5.5, accuracy: 0.6, penetration: 8, damage: 25, suppression: 40, rof_per_min: 300 },
  ],
};

const AMBUSHER: UnitTypeJson = {
  id: 'm_rpg',
  hull: { hp: 340, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1.0, sight_tiles: 8, signature: 0.45 },
  weapons: [
    { id: 'rpg', type: 'rpg', range_tiles: 5, effective_range_tiles: 3.5, accuracy: 0.6, penetration: 550, damage: 300, suppression: 20, rof_per_min: 6 },
  ],
};

const RUNNER: UnitTypeJson = {
  id: 'm_tech',
  hull: { hp: 600, armor: { front: 15, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 2.5, turn_rate_deg_s: 180 },
  sensors: { optics: 1.0, sight_tiles: 9, signature: 0.8 },
  weapons: [],
};

const TANK: UnitTypeJson = {
  id: 'm_tank',
  hull: { hp: 3000, armor: { front: 700, side: 300, rear: 150 } },
  mobility: { speed_tiles_s: 1.1 },
  sensors: { optics: 1.0, sight_tiles: 12, signature: 1.0 },
  weapons: [
    { id: 'gun', type: 'apfsds', range_tiles: 12, effective_range_tiles: 9.6, accuracy: 0.85, penetration: 1300, damage: 520, rof_per_min: 12 },
  ],
};


const DRONE: UnitTypeJson = {
  id: 'm_drone',
  role: 'drone',
  hull: { hp: 120, armor: { front: 0, side: 0, rear: 0 } },
  mobility: { speed_tiles_s: 2.2 },
  sensors: { optics: 2, sight_tiles: 16, signature: 0.3 },
  abilities: ['mark_target'],
};

// A real carrier and a real rider. The existing fixtures cannot stand in: m_tech
// declares no transport_slots, and m_rpg has no `role`, so `can_embark` defaults
// false. Adding either to those would change what other tests in this file are
// exercising.
const CARRIER: UnitTypeJson = {
  id: 'm_carrier',
  role: 'apc',
  hull: { hp: 900, armor: { front: 20, side: 15, rear: 10 }, transport_slots: 2 },
  mobility: { speed_tiles_s: 2.2, turn_rate_deg_s: 160 },
  sensors: { optics: 1.0, sight_tiles: 9, signature: 0.8 },
  weapons: [],
};

const RIDER: UnitTypeJson = {
  id: 'm_rider',
  role: 'at_team',
  hull: { hp: 320, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1.0, sight_tiles: 8, signature: 0.45 },
  weapons: [
    { id: 'rpg', type: 'rpg', range_tiles: 5, effective_range_tiles: 3.5, accuracy: 0.6, penetration: 550, damage: 300, suppression: 20, rof_per_min: 6 },
  ],
};

/** A foot patrol that halts to fire (spec 2026-10-05-infantry-halt-to-fire):
 *  `role: 'infantry'` and armed, so `haltsToFire` derives true. Its own type,
 *  appended last to the world, so no existing fixture's type index moves. */
const FOOT_PATROL: UnitTypeJson = {
  id: 'm_foot',
  role: 'infantry',
  hull: { hp: 100000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.0 },
  sensors: { optics: 1.0, sight_tiles: 9, signature: 0.6 },
  weapons: [
    { id: 'rifles', type: 'small_arms', range_tiles: 7, effective_range_tiles: 5.5, accuracy: 0.6, penetration: 8, damage: 1, suppression: 0, rof_per_min: 300 },
  ],
};

/** A foot scout: `role: 'infantry'` (so it braces like a real squad) and `mark_target`
 *  (so the retired per-minute trickle would have paid it 5 a minute while parked).
 *  Appended last to the world's type list so no existing type index moves. */
const FOOT_SCOUT: UnitTypeJson = {
  ...SQUAD,
  id: 'm_scout',
  role: 'infantry',
  abilities: ['mark_target'],
};

/** An aircraft (`mobility.domain: 'air'`; the plain DRONE fixture is not one), for
 *  the high-ground drone case. Appended last, like the type below it. */
const HG_AIR: UnitTypeJson = {
  ...DRONE,
  id: 'm_hg_air',
  mobility: { speed_tiles_s: 2.2, domain: 'air' },
};

/** A foot unit that can garrison, for the high-ground garrison case. Appended
 *  last to the world's type list so no existing type index moves. */
const FOOT_GARRISON: UnitTypeJson = {
  ...FOOT_SCOUT,
  id: 'm_hg_garrison',
  abilities: ['mark_target', 'garrison'],
};

/** A ground holder for the held-ground cases (F2 Task 7): `role: 'infantry'` (so it is foot,
 *  not wheeled, #402) and too tough to die by accident in a two-minute run. FOOT_PATROL's
 *  100000 hp does not fit Q16.16 (it wraps negative and dies on the first hit), so this is its
 *  own type, appended last so no existing type index moves. */
const HOLDER: UnitTypeJson = {
  ...FOOT_PATROL,
  id: 'm_holder',
  hull: { hp: 20000, armor: { front: 10, side: 10, rear: 10 } },
};

/** An air carrier (GH-698 Task 6): isAir with seats. Appended last to the world's
 *  type list so no existing type index moves. */
const HELI: UnitTypeJson = {
  id: 'm_heli',
  role: 'apc',
  hull: { hp: 900, armor: { front: 4, side: 4, rear: 4 }, transport_slots: 6 },
  mobility: { speed_tiles_s: 3.2, domain: 'air' },
  sensors: { optics: 1.0, sight_tiles: 10, signature: 1 },
  weapons: [],
};

/** Every slot the sim could have spawned into. `Sim.count` is private, and the
 *  alive filter each caller applies covers the unspawned tail. */
function allIds(sim: Sim): number[] {
  return [...Array(sim.state.alive.length).keys()];
}

interface World {
  sim: Sim;
  runtime: MissionRuntime;
  step: (ticks: number) => { sim: SimEvent[]; mission: MissionEvent[] };
}

/** `prep` runs on the bare sim before the runtime is built, so a test can lay
 *  relief, a building or a tunnel that `start()` will then read. */
function makeWorld(
  mission: MissionJson,
  ctx?: Partial<MissionContext>,
  prep?: (sim: Sim) => void,
): World {
  const sim = new Sim({ seed: 7, width: 28, height: 12, capacity: 32 });
  const ids = new Map<string, number>();
  for (const t of [SQUAD, AMBUSHER, RUNNER, TANK, DRONE, CIVILIANS, CARRIER, RIDER, FOOT_PATROL, FOOT_SCOUT, FOOT_GARRISON, HG_AIR, HOLDER, HELI])
    ids.set(t.id, sim.addUnitType(t));
  prep?.(sim);
  const runtime = new MissionRuntime(sim, mission, {
    typeIdOf: (u) => {
      const t = ids.get(u);
      if (t === undefined) throw new Error(`unknown unit ${u}`);
      return t;
    },
    markers: {},
    zones: {},
    ...ctx,
  });
  runtime.start();
  return {
    sim,
    runtime,
    step: (ticks: number) => {
      const out: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
      for (let i = 0; i < ticks; i++) {
        const se = sim.tick();
        out.sim.push(...se);
        out.mission.push(...runtime.step(se));
      }
      return out;
    },
  };
}

function baseMission(partial: Partial<MissionJson>): MissionJson {
  return {
    id: 'test_mission',
    map: { file: 'none' },
    ledger: { requires: [], produces: [] },
    objectives: [{ id: 'win', type: 'destroy_all', primary: true }],
    ...partial,
  };
}

describe('spawning and stances', () => {
  it('spawns starting force and garrison with facing, groups, and tags', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 2, at: [3, 5] }],
        enemy: { garrison: [{ unit: 'm_tank', count: 1, at: [24, 5], facing_deg: 180, tag: 'hvt' }] },
      })
    );
    expect(w.sim.entityCount).toBe(3);
    expect(w.sim.state.side[0]).toBe(0);
    expect(w.sim.state.side[2]).toBe(1);
    // 180° = half turn.
    expect(w.sim.state.facing[2]).toBe(32768);
  });

  describe('the breach stance (GH-1907): an enemy placement cuts the neutral wall in reach on purpose, from the first tick', () => {
    /** One enemy m_rpg a tile from a neutral fence, nobody else on the map, and the stance under test. */
    function fenceWorld(stance: { kind: string } | undefined): { w: World; fence: number } {
      let fence = -1;
      const w = makeWorld(
        baseMission({
          objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
          enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [14.5, 6.5], facing_deg: 180, ...(stance === undefined ? {} : { stance }) }] },
        }),
        undefined,
        (sim) => {
          const t = sim.addStructureType({ id: 't_fence', hp_per_tile: 60, per_tile: true, low_profile: true });
          fence = sim.addStructure(t, [6 * sim.width + 16]);
        },
      );
      return { w, fence };
    }
    const cut = (w: World, fence: number): boolean => w.sim.structures.alive[fence] === 0;

    it('a breach stance cuts the fence beside it, within the first few seconds', () => {
      const { w, fence } = fenceWorld({ kind: 'breach' });
      w.step(15 * TICKS_PER_SECOND);
      expect(cut(w, fence)).toBe(true);
    });

    it('control: the same unit with no stance, or hold_position, cuts nothing (an unordered unit has no goal)', () => {
      for (const stance of [undefined, { kind: 'hold_position' }]) {
        const { w, fence } = fenceWorld(stance);
        w.step(60 * TICKS_PER_SECOND);
        expect(cut(w, fence), String(stance?.kind)).toBe(false);
        expect(w.sim.structures.hp[fence]).toBe(w.sim.structures.maxHp[fence]);
      }
    });
  });

  it('ambush holds fire and springs only when a target closes to range', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 5] }],
        enemy: {
          garrison: [{ unit: 'm_rpg', count: 1, at: [20, 5], facing_deg: 180, stance: { kind: 'ambush', tiles: 3 } }],
        },
      })
    );
    const ambusher = 1;
    w.sim.queueCommand({ kind: 'move', ids: [0], x: fx.from(19.0), y: fx.from(5.0) });

    let sprungTick = -1;
    let firstFire = -1;
    let distAtSpring = 99;
    for (let t = 0; t < 30 * TICKS_PER_SECOND; t++) {
      const se = w.sim.tick();
      w.runtime.step(se);
      for (const e of se) {
        if (e.kind === 'ambushSprung' && e.entity === ambusher && sprungTick < 0) {
          sprungTick = t;
          const dx = fx.toNumber(w.sim.state.posX[0]) - fx.toNumber(w.sim.state.posX[ambusher]);
          const dy = fx.toNumber(w.sim.state.posY[0]) - fx.toNumber(w.sim.state.posY[ambusher]);
          distAtSpring = Math.hypot(dx, dy);
        }
        if (e.kind === 'fire' && e.shooter === ambusher && firstFire < 0) firstFire = t;
      }
      if (firstFire >= 0) break;
    }
    expect(sprungTick).toBeGreaterThan(0);
    expect(distAtSpring).toBeLessThan(3.3); // held fire until inside 3 tiles despite a 5-tile weapon
    expect(firstFire).toBeGreaterThanOrEqual(sprungTick);
  });

  it('patrol cycles between waypoints', () => {
    const w = makeWorld(
      baseMission({
        enemy: {
          garrison: [
            { unit: 'm_tech', count: 1, at: [4, 2], stance: { kind: 'patrol', waypoints: [[4, 2], [20, 2]] } },
          ],
        },
      })
    );
    let reachedEast = false;
    let backWest = false;
    for (let t = 0; t < 60 * TICKS_PER_SECOND; t++) {
      w.runtime.step(w.sim.tick());
      const x = fx.toNumber(w.sim.state.posX[0]);
      if (x > 19) reachedEast = true;
      if (reachedEast && x < 6) backWest = true;
      if (backWest) break;
    }
    expect(reachedEast).toBe(true);
    expect(backWest).toBe(true);
  });

  it('a foot patrol that makes contact stops and fights from a knee, then resumes its beat', () => {
    // Halt to fire: a patrol leg is a plain move, and a plain move never stops
    // to shoot. Without the runtime halting the patroller on contact it walks
    // past the enemy holding its fire (falsified: 0 rounds fired).
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_tech', count: 1, at: [12, 6] }],
        enemy: {
          garrison: [
            { unit: 'm_foot', count: 1, at: [4, 2], stance: { kind: 'patrol', waypoints: [[4, 2], [24, 2]] } },
          ],
        },
      })
    );
    const target = 0;
    const foot = 1;
    let fired = 0;
    let movedWhileFiring = 0;
    let x0 = w.sim.state.posX[foot];
    for (let t = 0; t < 40 * TICKS_PER_SECOND; t++) {
      const { sim } = w.step(1);
      for (const e of sim) {
        if (e.kind !== 'fire' || e.shooter !== foot) continue;
        fired++;
        expect(w.sim.state.brace[foot]).toBe(2); // BRACE_KNEELING
        if (w.sim.state.posX[foot] !== x0) movedWhileFiring++;
      }
      x0 = w.sim.state.posX[foot];
    }
    expect(fired).toBeGreaterThan(0);
    expect(movedWhileFiring).toBe(0);
    // Contact gone: the beat resumes, from the leg it was on.
    w.sim.debugKill(target);
    let reachedEast = false;
    for (let t = 0; t < 60 * TICKS_PER_SECOND && !reachedEast; t++) {
      w.step(1);
      if (fx.toNumber(w.sim.state.posX[foot]) > 23) reachedEast = true;
    }
    expect(reachedEast).toBe(true);
  });

  it('a trigger order cancels a standing patrol instead of being undone by it', () => {
    // Issue #88. stepPatrols re-issues the next waypoint the instant a unit
    // stops moving, and nothing removed a unit from `patrols` when a trigger
    // commanded it -- so a withdraw_to completed and the patrol walked the unit
    // straight back into the fight. Silent, and it defeated the trigger.
    const w = makeWorld(
      baseMission({
        enemy: {
          garrison: [
            {
              unit: 'm_tech',
              count: 1,
              at: [4, 2],
              group: 'screen',
              stance: { kind: 'patrol', waypoints: [[4, 2], [20, 2]] },
            },
          ],
        },
        triggers: [
          { id: 'pull_back', on: { kind: 'timer_s', value: 2 }, do: { kind: 'withdraw_to', group: 'screen', to: 'rally' } },
        ],
      }),
      { markers: { rally: [25, 9] } }
    );
    // Let the withdrawal fire and complete, then keep ticking well past it: a
    // patrol that survived the order would have resumed by now.
    for (let t = 0; t < 90 * TICKS_PER_SECOND; t++) w.runtime.step(w.sim.tick());
    const x = fx.toNumber(w.sim.state.posX[0]);
    const y = fx.toNumber(w.sim.state.posY[0]);
    // Parked on the rally marker, not back on a waypoint at x=4 or x=20.
    expect(Math.abs(x - 25.5)).toBeLessThan(2.0);
    expect(Math.abs(y - 9.5)).toBeLessThan(2.0);
  });

  it('raises a per_tile structure run as one structure per tile, like the map loader', () => {
    // A mission-placed fence (2026-09-06) came up as ONE structure spanning
    // six tiles -- one panel drawn on a six-tile pad, one hit-point pool, no
    // breach possible -- where the same run authored in a map's rows is six.
    const sim = new Sim({ seed: 3, width: 24, height: 24, capacity: 8 });
    const fence = sim.addStructureType({ id: 't_fence', hp_per_tile: 60, per_tile: true, low_profile: true });
    const camp = sim.addStructureType({ id: 't_camp', hp_per_tile: 300 });
    const mission: MissionJson = {
      id: 'per_tile_test',
      map: { file: 'none' },
      ledger: { requires: [], produces: [] },
      structures: [
        { type: 't_fence', at: [2, 2], size: [6, 1] },
        { type: 't_camp', at: [10, 10], size: [2, 2] },
      ],
      objectives: [{ id: 'clock', type: 'survive_until', primary: true, seconds: 600 }],
    };
    const rt = new MissionRuntime(sim, mission, { typeIdOf: () => 0, markers: {}, zones: {} });
    rt.start();
    const fences = new Set<number>();
    for (let x = 2; x < 8; x++) fences.add(sim.structureAt(x, 2));
    expect(fences.size).toBe(6); // six bodies, not one
    expect([...fences].every((i) => i >= 0 && sim.structures.typeIdx[i] === fence)).toBe(true);
    const campIdx = sim.structureAt(10, 10);
    expect(campIdx).toBeGreaterThanOrEqual(0);
    expect(sim.structures.typeIdx[campIdx]).toBe(camp);
    expect(sim.structureAt(11, 11)).toBe(campIdx); // the camp is still one 2x2 body
  });

  it('a wave with a say speaks right after its own wave event (G12)', () => {
    // Until 2026-09-06 a wave could not speak: every narrative document carried
    // radio lines against waves with status 'engine'. The say rides the wave
    // and follows the wave event in the same tick, the ordering a trigger's
    // say keeps relative to its trigger.
    const w = makeWorld(
      baseMission({
        enemy: {
          garrison: [{ unit: 'm_tech', count: 1, at: [4, 2] }],
          waves: [
            {
              at_seconds: 1,
              to: 'rally',
              units: [{ unit: 'm_tech', count: 2, from: 'rally' }],
              say: { speaker: 'idit', text: 'Two off the ridge, walking to the rally point.' },
            },
          ],
        },
      }),
      { markers: { rally: [20, 8] } }
    );
    const seen: MissionEvent[] = [];
    for (let t = 0; t < 3 * TICKS_PER_SECOND; t++) seen.push(...w.runtime.step(w.sim.tick()));
    const wave = seen.findIndex((e) => e.kind === 'wave');
    const say = seen.findIndex((e) => e.kind === 'say');
    expect(wave).toBeGreaterThanOrEqual(0);
    expect(say).toBe(wave + 1);
    const line = seen[say];
    expect(line.kind === 'say' && line.speaker).toBe('idit');
    expect(line.kind === 'say' && line.text).toContain('rally point');
  });

  it('a wave without a say spawns silently, as every wave did before G12', () => {
    const w = makeWorld(
      baseMission({
        enemy: {
          garrison: [{ unit: 'm_tech', count: 1, at: [4, 2] }],
          waves: [{ at_seconds: 1, to: 'rally', units: [{ unit: 'm_tech', count: 2, from: 'rally' }] }],
        },
      }),
      { markers: { rally: [20, 8] } }
    );
    const seen: MissionEvent[] = [];
    for (let t = 0; t < 3 * TICKS_PER_SECOND; t++) seen.push(...w.runtime.step(w.sim.tick()));
    expect(seen.some((e) => e.kind === 'wave')).toBe(true);
    expect(seen.some((e) => e.kind === 'say')).toBe(false);
  });

  it('casualties_pct measures the force that was there at the start, not the running total', () => {
    // Issue #88. The denominator was `enemyIds.length` read at trigger time, and
    // enemyIds grows with every wave and trigger spawn -- so a threshold written
    // against a starting garrison silently re-based itself the moment
    // reinforcements landed. Two garrison units and a 50% trigger: one death is
    // the threshold, and a wave arriving before it must not change that.
    const w = makeWorld(
      baseMission({
        enemy: {
          garrison: [
            { unit: 'm_tech', count: 1, at: [4, 2], tag: 'first' },
            { unit: 'm_tech', count: 1, at: [4, 8], tag: 'second' },
          ],
          waves: [{ at_seconds: 1, to: 'rally', units: [{ unit: 'm_tech', count: 3, from: 'rally' }] }],
        },
        triggers: [
          { id: 'half_down', on: { kind: 'casualties_pct', value: 50 }, do: { kind: 'commit', group: 'none', to: 'rally' } },
        ],
      }),
      { markers: { rally: [20, 8] } }
    );
    // The wave lands at t=1s, taking the running enemy total from 2 to 5. With
    // the old denominator, 50% would now need three deaths instead of one.
    const fired = (evs: MissionEvent[]): boolean => evs.some((e) => e.kind === 'trigger' && e.id === 'half_down');
    let seen = false;
    for (let t = 0; t < 4 * TICKS_PER_SECOND; t++) seen = seen || fired(w.runtime.step(w.sim.tick()));
    expect(seen).toBe(false); // nobody has died yet
    // Kill exactly one of the two that were there at the start. Garrison
    // spawns first in this world, so it holds ids 0 and 1 -- the same
    // convention the patrol tests above use.
    w.sim.debugKill(0);
    for (let t = 0; t < 2 * TICKS_PER_SECOND; t++) seen = seen || fired(w.runtime.step(w.sim.tick()));
    expect(seen).toBe(true);
  });
});

describe('objectives and mission end', () => {
  it('capture: clear the zone, hold it, win', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 2, at: [3, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [21, 5], facing_deg: 180 }] },
        objectives: [{ id: 'take', type: 'capture', primary: true, target: 'obj', seconds: 3 }],
      }),
      { zones: { obj: [19, 3, 5, 5] } }
    );
    w.sim.queueCommand({ kind: 'attackMove', ids: [0, 1], x: fx.from(21.5), y: fx.from(5.5) });
    const { mission } = w.step(90 * TICKS_PER_SECOND);
    expect(mission.some((e) => e.kind === 'objective' && e.id === 'take' && e.status === 'complete')).toBe(true);
    const end = mission.find((e) => e.kind === 'missionEnd');
    expect(end).toBeDefined();
    if (end?.kind === 'missionEnd') {
      expect(end.result).toBe('victory');
      expect(end.survivors.length).toBeGreaterThan(0);
    }
  });

  it('locate completes on identification; eliminate_hvt on tagged kill', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_tank', count: 1, at: [4, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [12, 5], facing_deg: 180, tag: 'hvt' }] },
        objectives: [
          { id: 'find', type: 'locate', primary: false, count: 1 },
          { id: 'kill', type: 'eliminate_hvt', primary: true, target: 'hvt' },
        ],
      })
    );
    const { mission } = w.step(60 * TICKS_PER_SECOND);
    const findDone = mission.find((e) => e.kind === 'objective' && e.id === 'find' && e.status === 'complete');
    const killDone = mission.find((e) => e.kind === 'objective' && e.id === 'kill' && e.status === 'complete');
    expect(findDone).toBeDefined();
    expect(killDone).toBeDefined();
    expect(w.runtime.result).toBe('victory');
  });

  it('survive_until wins on the clock; a wiped force is defeat', () => {
    const calm = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 4 }],
      })
    );
    const calmEvents = calm.step(6 * TICKS_PER_SECOND).mission;
    const calmEnd = calmEvents.find((e) => e.kind === 'missionEnd');
    expect(calmEnd?.kind === 'missionEnd' && calmEnd.result).toBe('victory');

    const doomed = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [10, 5] }],
        enemy: { garrison: [{ unit: 'm_tank', count: 2, at: [16, 5], facing_deg: 180 }] },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      })
    );
    const doomedEvents = doomed.step(120 * TICKS_PER_SECOND).mission;
    const doomedEnd = doomedEvents.find((e) => e.kind === 'missionEnd');
    expect(doomedEnd?.kind === 'missionEnd' && doomedEnd.result).toBe('defeat');
  });

  it('rejects objective types the runtime does not support yet', () => {
    // The example was `collapse` until that type gained a runtime, then `escort`, then
    // `no_collateral_above`; `mark` is the schema's last still-unimplemented type. When it
    // graduates too, move to another — the guard under test is SUPPORTED, not the example.
    expect(() =>
      makeWorld(baseMission({ objectives: [{ id: 'x', type: 'mark', primary: true }] }))
    ).toThrow(/mark/);
  });
});

// GH-4: `no_collateral_above` is a hard ceiling on the ROE score the HUD already shows as Conduct. `threshold` is the most
// Conduct the mission may lose; it fails the tick the loss is strictly above it, and completes with the other primaries.
describe('no_collateral_above (GH-4)', () => {
  const PENALTY = 15; // Conduct per civilian killed by the player: two kills lose 30, three lose 45
  const clean = (extra: Partial<ObjectiveJson> = {}): ObjectiveJson => ({ id: 'clean', type: 'no_collateral_above', primary: false, threshold: 30, ...extra });
  const hold = (seconds = 600, extra: Partial<ObjectiveJson> = {}): ObjectiveJson => ({ id: 'hold', type: 'survive_until', primary: true, seconds, ...extra });
  /** The player's squad is id 0; four civilians are ids 1..4. */
  const world = (objectives: ObjectiveJson[] = [hold(), clean()], roe: MissionJson['roe'] = { enabled: true, civilian_casualty_penalty: PENALTY }): World =>
    makeWorld(baseMission({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
      civilians: { groups: [{ unit: 'm_civ', count: 4, at: [14, 8] }] },
      objectives,
      roe,
    }));
  /** The player kills civilian `civ`: the event the ROE pass judges (the same literal the Conduct tests use). */
  const kill = (w: World, civ: number): MissionEvent[] => w.runtime.step([{ kind: 'destroyed', tick: 1, entity: civ, by: 0 }]);
  const status = (w: World, id = 'clean') => w.runtime.objectiveList.find((o) => o.id === id)?.status;
  const row = (w: World, id = 'clean') => w.runtime.objectiveList.find((o) => o.id === id);

  it('stays active at the ceiling and fails the tick Conduct lost is strictly above it', () => {
    const w = world();
    kill(w, 1);
    kill(w, 2); // 30 lost, threshold 30: at the line is still clean
    expect(w.runtime.roeScore).toBe(70);
    expect(status(w)).toBe('active');
    const out = kill(w, 3); // 45 lost
    expect(out.some((e) => e.kind === 'objective' && e.id === 'clean' && e.status === 'failed')).toBe(true);
    expect(status(w)).toBe('failed');
    expect(w.runtime.result).toBe('ongoing'); // a secondary: it costs its star, not the mission
  });

  it('a primary ceiling that is crossed loses the mission, with the objective as the cause', () => {
    const w = world([hold(), clean({ primary: true, threshold: 20 })]);
    kill(w, 1);
    expect(status(w)).toBe('active'); // 15 lost
    kill(w, 2); // 30 lost
    expect(w.runtime.result).toBe('defeat');
    expect(w.runtime.defeatCause).toEqual({ objective: 'clean' });
  });

  it('a zero ceiling fails on the first civilian', () => {
    const w = world([hold(), clean({ threshold: 0 })]);
    expect(status(w)).toBe('active');
    kill(w, 1);
    expect(status(w)).toBe('failed');
  });

  it('completes the tick the other primaries do, and the mission ends with it complete, wherever it is authored', () => {
    for (const objectives of [[clean(), hold(3)], [hold(3), clean()]]) {
      const w = world(objectives);
      expect(w.step(2 * TICKS_PER_SECOND).mission.some((e) => e.kind === 'objective' && e.id === 'clean')).toBe(false);
      const { mission } = w.step(4 * TICKS_PER_SECOND);
      expect(mission.some((e) => e.kind === 'objective' && e.id === 'hold' && e.status === 'complete')).toBe(true);
      expect(mission.some((e) => e.kind === 'objective' && e.id === 'clean' && e.status === 'complete')).toBe(true);
      expect(w.runtime.result).toBe('victory');
      expect(status(w)).toBe('complete');
    }
  });

  it('crossing the line on the very tick the hold completes still fails it: the failure wins the tick', () => {
    const w = world([hold(3), clean()]);
    w.step(3 * TICKS_PER_SECOND - 1);
    const se = w.sim.tick(); // tick 60: the hold's tick
    const out = w.runtime.step([...se, { kind: 'destroyed', tick: 60, entity: 1, by: 0 }, { kind: 'destroyed', tick: 60, entity: 2, by: 0 }, { kind: 'destroyed', tick: 60, entity: 3, by: 0 }]);
    expect(out.some((e) => e.kind === 'objective' && e.id === 'hold' && e.status === 'complete')).toBe(true);
    expect(out.some((e) => e.kind === 'objective' && e.id === 'clean' && e.status === 'failed')).toBe(true);
    expect(out.some((e) => e.kind === 'objective' && e.id === 'clean' && e.status === 'complete')).toBe(false);
  });

  it('a ceiling is not completed on the way to a defeat: when another primary ceiling fails on the tick the hold completes, this one is not reported complete', () => {
    // clean2 (threshold 5) is crossed by the civilian who dies on the very tick the hold completes; clean (50) is still inside its line.
    const w = world([hold(3), clean({ primary: true, threshold: 50 }), clean({ id: 'clean2', primary: true, threshold: 5 })]);
    w.step(3 * TICKS_PER_SECOND - 1);
    const se = w.sim.tick(); // tick 60: the hold's tick
    const out = w.runtime.step([...se, { kind: 'destroyed', tick: 60, entity: 1, by: 0 }]);
    expect(out.some((e) => e.kind === 'objective' && e.id === 'hold' && e.status === 'complete')).toBe(true);
    expect(out.some((e) => e.kind === 'objective' && e.id === 'clean2' && e.status === 'failed')).toBe(true);
    expect(out.some((e) => e.kind === 'objective' && e.id === 'clean' && e.status === 'complete')).toBe(false);
    expect(status(w)).toBe('active');
    expect(w.runtime.result).toBe('defeat');
  });

  it('cannot be completed from outside: the tutorial channel refuses a ceiling, so a later deduction still fails it', () => {
    const w = world([hold(), clean()]);
    expect(w.runtime.completeObjective('clean')).toBe(false);
    expect(status(w)).toBe('active');
    kill(w, 1);
    kill(w, 2);
    kill(w, 3); // 45 lost, over the 30 line
    expect(status(w)).toBe('failed');
    expect(w.runtime.completeObjective('hold')).toBe(true); // control: an ordinary objective still completes from outside
  });

  it('only the PRIMARIES gate it: another secondary that never completes does not hold the ceiling open', () => {
    const w = world([hold(3), clean(), { id: 'later', type: 'survive_until', primary: false, seconds: 600 }]);
    w.step(5 * TICKS_PER_SECOND);
    expect(status(w)).toBe('complete');
    expect(status(w, 'later')).toBe('active');
    expect(w.runtime.result).toBe('victory');
  });

  it('two primary ceilings do not wait on each other: with a hold they all complete and the mission is won', () => {
    const w = world([hold(3, { primary: true }), clean({ primary: true }), clean({ id: 'clean2', primary: true, threshold: 50 })]);
    w.step(6 * TICKS_PER_SECOND);
    expect(status(w)).toBe('complete');
    expect(status(w, 'clean2')).toBe('complete');
    expect(w.runtime.result).toBe('victory');
  });

  it('a deduction that crosses the line is latched even if a rescue credit in the SAME tick lifts the score back inside', () => {
    // 15 lost; then in one step a second civilian dies (30 lost, over a 29 ceiling) and a civilian wounded is rescued (+3 back).
    const w = world([hold(), clean({ threshold: 29 })]);
    kill(w, 1);
    expect(status(w)).toBe('active');
    const out = w.runtime.step([{ kind: 'destroyed', tick: 1, entity: 2, by: 0 }, { kind: 'woundEvacuated', tick: 1, entity: 3, carrier: -1, side: 0 }]);
    expect(w.runtime.roeScore).toBe(73); // 100 - 30 + 3: back inside the line at the end of the tick
    expect(100 - w.runtime.roeScore).toBeLessThanOrEqual(29);
    expect(out.some((e) => e.kind === 'objective' && e.id === 'clean' && e.status === 'failed')).toBe(true);
    expect(status(w)).toBe('failed');
  });

  it('a primary ceiling is part of the win: victory needs it complete, and it completes with the rest', () => {
    const w = world([clean({ primary: true }), hold(3)]);
    w.step(6 * TICKS_PER_SECOND);
    expect(w.runtime.result).toBe('victory');
    expect(status(w)).toBe('complete');
  });

  it('shares the ROE score: the panel row reads 100 minus the live score, against the ceiling, and no other row carries one', () => {
    const w = world();
    expect(row(w)?.collateral).toEqual({ lost: 0, limit: 30 });
    kill(w, 1);
    expect(row(w)?.collateral).toEqual({ lost: 100 - w.runtime.roeScore, limit: 30 });
    expect(row(w)?.collateral?.lost).toBe(PENALTY);
    expect(row(w, 'hold')?.collateral).toBeUndefined();
  });

  it('writes nothing into the sim: the hash with the objective equals the hash without it, every tick', () => {
    const withIt = world();
    const without = world([hold()]);
    for (let t = 0; t < 30 * TICKS_PER_SECOND; t++) {
      withIt.step(1);
      without.step(1);
      expect(withIt.sim.hash(), `tick ${t + 1}`).toBe(without.sim.hash());
    }
  });

  describe('refuses a broken ceiling at load', () => {
    it('with no threshold, a fractional one, or one outside 0 to 100', () => {
      for (const threshold of [undefined, 10.5, -1, 101]) {
        expect(() => world([hold(), clean({ threshold })]), String(threshold)).toThrow(/whole threshold/);
      }
    });
    it('when the mission switches ROE off', () => {
      expect(() => world([hold(), clean()], { enabled: false })).toThrow(/switches off/);
    });
    it('with no other primary to complete alongside', () => {
      expect(() => world([clean({ primary: true })])).toThrow(/another primary/);
      expect(() => world([clean(), hold(600, { primary: false })])).toThrow(/another primary/);
      // Another ceiling is not "another primary": ceilings complete on the others, so two would wait on each other for ever.
      expect(() => world([clean({ primary: true }), clean({ id: 'clean2', primary: true, threshold: 50 })])).toThrow(/another primary/);
      expect(() => world([clean(), clean({ id: 'clean2', primary: true }), hold(600, { primary: false })])).toThrow(/another primary/);
    });
    it('on any other type: a threshold belongs to no_collateral_above alone', () => {
      expect(() => world([hold(600, { threshold: 10 })])).toThrow(/takes no threshold/);
    });
  });
});

// GH-2: `escort` keeps the units a tag names alive until they all stand in a zone. `target` is the tag, `zone` the destination.
describe('escort (GH-2)', () => {
  const DEST = { dest: [20, 2, 5, 7] };
  const escort = (extra: Partial<ObjectiveJson> = {}): ObjectiveJson => ({ id: 'vip', type: 'escort', primary: true, target: 'vip', zone: 'dest', ...extra });
  /** One escorted squad (id 0), one bystander squad of the player's (id 1) so a death is not a wiped force. */
  const world = (objectives: ObjectiveJson[] = [escort()], force: PlacementJson[] = [
    { unit: 'm_squad', count: 1, at: [3, 5], tag: 'vip' },
    { unit: 'm_squad', count: 1, at: [3, 8] },
  ], prep?: (sim: Sim) => void): World =>
    makeWorld(baseMission({ starting_force: force, objectives }), { zones: DEST }, prep);
  const walk = (w: World, id = 0): void => w.sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(21.5), y: fx.from(5.5) });
  const status = (w: World, id = 'vip') => w.runtime.objectiveList.find((o) => o.id === id)?.status;

  it('completes the tick the escorted unit stands in the zone, and not before', () => {
    const w = world();
    walk(w);
    expect(w.step(2).mission.some((e) => e.kind === 'objective')).toBe(false);
    expect(status(w)).toBe('active');
    const { mission } = w.step(60 * TICKS_PER_SECOND);
    expect(mission.some((e) => e.kind === 'objective' && e.id === 'vip' && e.status === 'complete')).toBe(true);
    expect(w.sim.state.posX[0] >> 16).toBeGreaterThanOrEqual(20);
    expect(w.runtime.result).toBe('victory');
  });

  it('reports its destination as the objective zone, for the map and the minimap', () => {
    expect(world().runtime.objectiveList.find((o) => o.id === 'vip')?.zone).toBe('dest');
  });

  it('fails the tick the escorted unit dies, and a primary escort loses the mission', () => {
    const w = world();
    walk(w);
    w.step(10);
    w.sim.debugKill(0);
    const { mission } = w.step(2);
    expect(mission.some((e) => e.kind === 'objective' && e.id === 'vip' && e.status === 'failed')).toBe(true);
    expect(w.runtime.result).toBe('defeat');
    expect(w.runtime.defeatCause).toEqual({ objective: 'vip' });
  });

  it('a secondary escort that fails does not end the mission', () => {
    const w = world([escort({ primary: false }), { id: 'hold', type: 'survive_until', primary: true, seconds: 600 }]);
    w.step(5);
    w.sim.debugKill(0);
    w.step(2);
    expect(status(w)).toBe('failed');
    expect(w.runtime.result).toBe('ongoing');
  });

  it('a tag of two needs both in the zone at once, and the loss of either fails it', () => {
    const force: PlacementJson[] = [{ unit: 'm_squad', count: 2, at: [3, 5], tag: 'vip' }, { unit: 'm_squad', count: 1, at: [3, 8] }];
    const slow = world([escort()], force);
    walk(slow, 0);
    slow.step(40 * TICKS_PER_SECOND);
    expect(slow.sim.state.posX[0] >> 16).toBeGreaterThanOrEqual(20); // one has arrived and the other has not moved
    expect(status(slow)).toBe('active');
    walk(slow, 1);
    slow.step(60 * TICKS_PER_SECOND);
    expect(status(slow)).toBe('complete');
    const lost = world([escort()], force);
    walk(lost, 0);
    lost.step(40 * TICKS_PER_SECOND);
    lost.sim.debugKill(1);
    lost.step(2);
    expect(status(lost)).toBe('failed');
  });

  it('the zone is its tiles exactly: the four corners are in, the tile beyond each edge is out', () => {
    // dest is [20, 2, 5, 7]: x 20..24, y 2..8.
    const at = (x: number, y: number) => {
      const w = world();
      w.step(1);
      w.sim.state.posX[0] = fx.from(x); // fixture: the body is placed, not walked, so the edge is exact
      w.sim.state.posY[0] = fx.from(y);
      w.step(1);
      return status(w);
    };
    for (const [x, y] of [[20.5, 2.5], [24.5, 2.5], [20.5, 8.5], [24.5, 8.5]]) expect(at(x, y), `(${x}, ${y})`).toBe('complete');
    for (const [x, y] of [[19.5, 5.5], [25.5, 5.5], [22.5, 1.5], [22.5, 9.5]]) expect(at(x, y), `(${x}, ${y})`).toBe('active');
  });

  it('a unit that dies standing in the zone has not arrived: the loss is what the objective reads', () => {
    const w = world();
    w.step(2);
    w.sim.state.posX[0] = fx.from(21.5); // fixture: the body is already on the zone when it dies
    w.sim.state.posY[0] = fx.from(5.5);
    w.sim.debugKill(0);
    w.step(2);
    expect(status(w)).toBe('failed');
  });

  it('a buried escort is not in the zone, whatever its body coordinates say', () => {
    const w = world([escort()], undefined, (sim) => {
      sim.addTunnel({ id: 'tn_esc', points: [[1, 1], [3, 1]], dig_tiles_per_s: 1 });
    });
    walk(w);
    w.step(60 * TICKS_PER_SECOND);
    expect(status(w)).toBe('complete'); // control: on the surface the same walk arrives
    const buried = world([escort()], undefined, (sim) => {
      sim.addTunnel({ id: 'tn_esc', points: [[1, 1], [3, 1]], dig_tiles_per_s: 1 });
    });
    walk(buried);
    buried.step(5);
    buried.sim.putInTunnel(0, 0);
    buried.sim.state.posX[0] = fx.from(21.5);
    buried.sim.state.posY[0] = fx.from(5.5);
    buried.step(2);
    expect(status(buried)).toBe('active');
  });

  it('writes nothing into the sim: the hash with an escort objective equals the hash without one, every tick', () => {
    const force: PlacementJson[] = [{ unit: 'm_squad', count: 1, at: [3, 5], tag: 'vip' }];
    const withEscort = world([escort(), { id: 'hold', type: 'survive_until', primary: true, seconds: 600 }], force);
    const without = world([{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }], force);
    for (const w of [withEscort, without]) walk(w);
    for (let t = 0; t < 40 * TICKS_PER_SECOND; t++) {
      withEscort.step(1);
      without.step(1);
      expect(withEscort.sim.hash(), `tick ${t + 1}`).toBe(without.sim.hash());
    }
    expect(status(withEscort)).toBe('complete'); // and the objective did run in that span
  });

  it('a man down in the zone has not arrived; he has once he is up (GH-707 wounds, `isDown`)', () => {
    // Registering a type with `hull.wounds` is what turns the wound columns on (`woundLive`); without it `isDown` is false.
    const w = world([escort()], undefined, (sim) => {
      sim.addUnitType({ id: 'm_wounded', role: 'wounded', hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true }, mobility: { speed_tiles_s: 0.12 }, sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 } });
      sim.addUnitType({ ...SQUAD, id: 'm_woundable', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, wounds: { wound_chance: 1, bleed_s: 600, type: 'm_wounded', in_place: true } } });
    });
    w.sim.state.posX[0] = fx.from(21.5); // fixture: the body stands on the zone
    w.sim.state.posY[0] = fx.from(5.5);
    const ws = w.sim.state.woundState as Uint8Array;
    ws[0] = 1; // DOWN
    w.runtime.step([]); // the runtime alone: the sim's own wound machinery is not under test
    expect(status(w)).toBe('active');
    ws[0] = 0; // up
    w.runtime.step([]);
    expect(status(w)).toBe('complete');
  });

  for (const carrier of ['m_carrier', 'm_heli']) {
    it(`an escort carried by a ${carrier} is where the carrier stands, and it completes there`, () => {
      const w = world([escort()], [
        { unit: carrier, count: 1, at: [3, 5], passengers: [{ unit: 'm_rider', count: 1, tag: 'vip' }] },
        { unit: 'm_squad', count: 1, at: [3, 8] },
      ]);
      expect(w.sim.state.carriedBy[1]).toBe(0); // the rider is aboard
      walk(w, 0);
      expect(w.step(2).mission.some((e) => e.kind === 'objective')).toBe(false);
      expect(status(w)).toBe('active'); // the carrier is on its way, so the rider is not in the zone
      w.step(60 * TICKS_PER_SECOND);
      expect(w.sim.state.carriedBy[1]).toBe(0); // and still aboard: it did not get out to arrive
      expect(w.sim.state.posX[0] >> 16).toBeGreaterThanOrEqual(20);
      expect(status(w)).toBe('complete');
    });
  }

  describe('refuses a broken escort at load', () => {
    it('with no tag', () => expect(() => world([escort({ target: undefined })])).toThrow(/needs a tag/));
    it('with a tag no placement carries', () => expect(() => world([escort({ target: 'nobody' })])).toThrow(/needs a tag/));
    it('with a tag on the enemy', () => {
      expect(() =>
        makeWorld(baseMission({
          starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
          enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [22, 5], tag: 'vip' }] },
          objectives: [escort()],
        }), { zones: DEST }),
      ).toThrow(/not the player's/);
    });
    it('with a tag that names a player unit AND an enemy one: one stranger is enough', () => {
      expect(() =>
        makeWorld(baseMission({
          starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5], tag: 'vip' }],
          enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [22, 5], tag: 'vip' }] },
          objectives: [escort()],
        }), { zones: DEST }),
      ).toThrow(/not the player's/);
    });
    it('and does NOT refuse a tag with one unit inside the zone and one outside: only all-inside is the first-tick win', () => {
      expect(() =>
        world([escort()], [
          { unit: 'm_squad', count: 1, at: [21, 5], tag: 'vip' },
          { unit: 'm_squad', count: 1, at: [3, 5], tag: 'vip' },
        ]),
      ).not.toThrow();
    });
    it('with no zone, or a zone the map does not have', () => {
      expect(() => world([escort({ zone: undefined })])).toThrow(/valid zone/);
      expect(() => world([escort({ zone: 'nowhere' })])).toThrow(/valid zone/);
    });
    it('that starts inside its zone', () => {
      expect(() => world([escort()], [{ unit: 'm_squad', count: 1, at: [21, 5], tag: 'vip' }])).toThrow(/first tick/);
    });
    it('on any other type: a zone belongs to escort alone', () => {
      expect(() => world([{ id: 'x', type: 'survive_until', primary: true, seconds: 60, zone: 'dest' }])).toThrow(/takes no zone/);
    });
  });
});

describe('escort through the work (GH-1439)', () => {
  const DEST = { dest: [20, 2, 5, 7] };
  const FOUR: PlacementJson[] = [{ unit: 'm_squad', count: 4, at: [3, 5], tag: 'vip' }, { unit: 'm_squad', count: 1, at: [3, 9] }];
  const escort = (extra: Partial<ObjectiveJson> = {}): ObjectiveJson => ({ id: 'vip', type: 'escort', primary: true, target: 'vip', zone: 'dest', ...extra });
  /** The work the escort waits on: a primary that completes at a known tick (seconds * 20), standing in for a raze or a collapse. */
  const work = (seconds: number, extra: Partial<ObjectiveJson> = {}): ObjectiveJson => ({ id: 'work', type: 'survive_until', primary: true, seconds, ...extra });
  const world = (objectives: ObjectiveJson[], force: PlacementJson[] = FOUR): World => makeWorld(baseMission({ starting_force: force, objectives }), { zones: DEST });
  const status = (w: World, id = 'vip') => w.runtime.objectiveList.find((o) => o.id === id)?.status;
  const IN: [number, number] = [21.5, 5.5];
  /** Puts bodies on or off the zone by writing positions, as the GH-2 block does ("fixture: the body stands on the zone"). */
  const put = (w: World, ids: number[], at: [number, number]): void => {
    for (const id of ids) {
      w.sim.state.posX[id] = fx.from(at[0]);
      w.sim.state.posY[id] = fx.from(at[1]);
    }
  };
  /** The events of one tick with the tick they carry, as `id:status@tick`. */
  const marks = (w: World, ticks: number): string[] => {
    const out: string[] = [];
    for (let t = 0; t < ticks; t++) for (const e of w.step(1).mission) if (e.kind === 'objective') out.push(`${e.id}:${e.status}@${e.tick}`);
    return out;
  };

  it('with an until, the escort waits for the work: in the zone and still active, then complete on the tick the work completes', () => {
    const w = world([escort({ until: ['work'] }), work(30)]);
    put(w, [0, 1, 2, 3], IN);
    const early = marks(w, 20 * TICKS_PER_SECOND);
    expect(early).toEqual([]);
    expect(status(w)).toBe('active');
    expect(status(w, 'work')).toBe('active');
    const done = marks(w, 12 * TICKS_PER_SECOND);
    expect(done).toHaveLength(2);
    expect(done[0]).toMatch(/^work:complete@(\d+)$/);
    expect(done[1]).toBe(`vip:complete@${done[0].split('@')[1]}`); // the same tick, work first
    expect(w.runtime.result).toBe('victory');
  });

  it('arrival is read each tick, not latched: all in the zone once, then one leaves before the work ends, and the escort waits for it to come back', () => {
    const w = world([escort({ until: ['work'] }), work(10)]);
    put(w, [0, 1, 2, 3], IN);
    marks(w, 2 * TICKS_PER_SECOND); // everyone was in the zone at once, with the work still to do
    put(w, [3], [3.5, 5.5]); // and now one is out
    expect(marks(w, 10 * TICKS_PER_SECOND)).toEqual(expect.arrayContaining([expect.stringMatching(/^work:complete@/)]));
    expect(status(w, 'work')).toBe('complete');
    expect(status(w)).toBe('active'); // a latched arrival would have completed here
    put(w, [3], IN);
    expect(marks(w, 2)).toEqual([expect.stringMatching(/^vip:complete@/)]);
  });

  it('fail_after_losses 2 of four: one loss leaves it active and the mission ongoing, the second fails it and loses the mission', () => {
    const w = world([escort({ fail_after_losses: 2, until: ['work'] }), work(120)]);
    w.step(5);
    w.sim.debugKill(0);
    w.step(3);
    expect(status(w)).toBe('active');
    expect(w.runtime.result).toBe('ongoing');
    w.sim.debugKill(1);
    const { mission } = w.step(3);
    expect(mission.some((e) => e.kind === 'objective' && e.id === 'vip' && e.status === 'failed')).toBe(true);
    expect(w.runtime.result).toBe('defeat');
    expect(w.runtime.defeatCause).toEqual({ objective: 'vip' });
  });

  it('taken counts as lost: two escorted units removed by trigger fail a tolerance of 2, and one does not', () => {
    const force: PlacementJson[] = [
      { unit: 'm_squad', count: 1, at: [3, 5], tag: 'vip', group: 'g1' },
      { unit: 'm_squad', count: 1, at: [3, 7], tag: 'vip', group: 'g2' },
      { unit: 'm_squad', count: 2, at: [3, 9], tag: 'vip' },
    ];
    const w = makeWorld(
      baseMission({
        starting_force: force,
        objectives: [escort({ fail_after_losses: 2, until: ['work'] }), work(120)],
        triggers: [
          { id: 'take_one', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'g1' } },
          { id: 'take_two', on: { kind: 'timer_s', value: 3 }, do: { kind: 'remove', group: 'g2' } },
        ],
      }),
      { zones: DEST },
    );
    w.step(2 * TICKS_PER_SECOND);
    expect(w.sim.state.alive[0]).toBe(0); // taken, not killed
    expect(status(w)).toBe('active');
    expect(w.runtime.result).toBe('ongoing');
    w.step(2 * TICKS_PER_SECOND);
    expect(w.sim.state.alive[1]).toBe(0);
    expect(status(w)).toBe('failed');
    expect(w.runtime.result).toBe('defeat');
  });

  it('ceiling runs after the escort pass', () => {
    const cap: ObjectiveJson = { id: 'cap', type: 'no_collateral_above', primary: true, threshold: 30 };
    const w = makeWorld(baseMission({ starting_force: FOUR, objectives: [cap, escort({ until: ['work'] }), work(10)], roe: { enabled: true, civilian_casualty_penalty: 15 } }), { zones: DEST });
    put(w, [0, 1, 2, 3], IN);
    const ev = marks(w, 12 * TICKS_PER_SECOND);
    const t = (id: string) => ev.find((m) => m.startsWith(`${id}:complete@`))?.split('@')[1];
    expect(t('vip')).toBeDefined();
    expect(t('cap')).toBe(t('vip'));
  });

  it('survivors are what arrive: one dead (left where it fell, outside the zone), three standing in the zone, the work done', () => {
    const w = world([escort({ fail_after_losses: 2, until: ['work'] }), work(10)]);
    w.step(2);
    w.sim.debugKill(3); // dies on the start line, nowhere near the zone
    put(w, [0, 1, 2], IN);
    const done = marks(w, 12 * TICKS_PER_SECOND);
    expect(done.some((m) => m.startsWith('vip:complete'))).toBe(true);
    expect(status(w)).toBe('complete');
    expect(w.runtime.result).toBe('victory');
  });

  it('the tie: the second death and the last piece of work on the SAME tick fail the escort, and the mission is a defeat', () => {
    // A control world finds the step in which the work completes; the tied world kills the second unit just before that step.
    const probe = world([escort({ fail_after_losses: 2, until: ['work'] }), work(10)]);
    put(probe, [0, 1, 3], IN);
    probe.sim.debugKill(2);
    let n = 0;
    while (status(probe, 'work') === 'active' && n < 400) {
      probe.step(1);
      n++;
    }
    expect(status(probe, 'work')).toBe('complete'); // control: one loss, three survivors in the zone, the work done -> the escort wins
    expect(status(probe)).toBe('complete');
    const tied = world([escort({ fail_after_losses: 2, until: ['work'] }), work(10)]);
    put(tied, [0, 1, 3], IN);
    tied.sim.debugKill(2);
    tied.step(n - 1);
    expect(status(tied, 'work')).toBe('active');
    tied.sim.debugKill(3); // the second loss, in the very step the work completes
    const { mission } = tied.step(1);
    expect(mission.filter((e) => e.kind === 'objective').map((e) => (e.kind === 'objective' ? `${e.id}:${e.status}` : ''))).toContain('work:complete');
    expect(status(tied)).toBe('failed');
    expect(tied.runtime.result).toBe('defeat');
    expect(tied.runtime.defeatCause).toEqual({ objective: 'vip' });
  });

  it('order does not matter: the escort authored BEFORE its work completes on the same tick as the one authored after it', () => {
    const before = world([escort({ until: ['work'] }), work(10)]);
    const after = world([work(10), escort({ until: ['work'] })]);
    for (const w of [before, after]) put(w, [0, 1, 2, 3], IN);
    const evA = marks(before, 12 * TICKS_PER_SECOND);
    const evB = marks(after, 12 * TICKS_PER_SECOND);
    const tickOf = (ev: string[], id: string): string | undefined => ev.find((m) => m.startsWith(`${id}:complete@`))?.split('@')[1];
    expect(tickOf(evA, 'vip')).toBeDefined();
    // the same tick whichever order it was authored in, and it is the work's own tick, not the one after
    expect(tickOf(evA, 'vip')).toBe(tickOf(evB, 'vip'));
    expect(tickOf(evA, 'vip')).toBe(tickOf(evA, 'work'));
    expect(tickOf(evB, 'vip')).toBe(tickOf(evB, 'work'));
  });

  it('default unchanged: an escort with no until still runs in the first pass, so on a shared tick its events keep authored order', () => {
    // The escort is authored FIRST and the work second; both complete in the same step. Only the escort-with-until moved passes.
    const probe = world([work(5)]);
    let n = 0;
    while (status(probe, 'work') === 'active' && n < 400) {
      probe.step(1);
      n++;
    }
    expect(n).toBeGreaterThan(0);
    const w = world([escort(), work(5)]);
    w.step(n - 1);
    expect(status(w, 'work')).toBe('active');
    put(w, [0, 1, 2, 3], IN); // everyone arrives in the very step the work completes
    const { mission } = w.step(1);
    expect(mission.filter((e) => e.kind === 'objective').map((e) => (e.kind === 'objective' ? `${e.id}:${e.status}` : ''))).toEqual(['vip:complete', 'work:complete']);
  });

  it('default unchanged: no fields means the first loss fails it, and an explicit fail_after_losses of 1 plays the same hash every tick', () => {
    const lone = world([escort(), work(600)]);
    lone.step(5);
    lone.sim.debugKill(0);
    lone.step(3);
    expect(status(lone)).toBe('failed');
    const absent = world([escort(), work(600)]);
    const one = world([escort({ fail_after_losses: 1 }), work(600)]);
    for (const w of [absent, one]) w.sim.queueCommand({ kind: 'move', ids: [0, 1, 2, 3], x: fx.from(IN[0]), y: fx.from(IN[1]) });
    for (let t = 0; t < 40 * TICKS_PER_SECOND; t++) {
      if (t === 300) { absent.sim.debugKill(2); one.sim.debugKill(2); }
      absent.step(1);
      one.step(1);
      expect(absent.sim.hash(), `tick ${t + 1}`).toBe(one.sim.hash());
    }
    expect(status(absent)).toBe('failed');
    expect(status(one)).toBe('failed');
  });

  it('writes nothing into the sim: a mission using both fields has the hash of the same mission without the escort, every tick', () => {
    // Two escorted squads 8 tiles out, so the walk really arrives inside the run (four jostling at the start line did not).
    const near: PlacementJson[] = [{ unit: 'm_squad', count: 2, at: [12, 5], tag: 'vip' }, { unit: 'm_squad', count: 1, at: [3, 9] }];
    const withEscort = world([escort({ fail_after_losses: 2, until: ['work'] }), work(30)], near);
    const without = world([work(30)], near);
    for (const w of [withEscort, without]) w.sim.queueCommand({ kind: 'move', ids: [0, 1], x: fx.from(IN[0]), y: fx.from(IN[1]) });
    for (let t = 0; t < 40 * TICKS_PER_SECOND; t++) {
      withEscort.step(1);
      without.step(1);
      expect(withEscort.sim.hash(), `tick ${t + 1}`).toBe(without.sim.hash());
    }
    expect(status(withEscort)).toBe('complete'); // and the objective did run in that span
  });

  // GH-3189: an escort beside an `until` may carry a deadline, `seconds` from mission start. 30 s is tick 600; the work is done at
  // tick 200. Every tick below is the tick an event carries (`sim.tickCount` after the step).
  describe('an escort with a deadline (GH-3189)', () => {
    const DEADLINE = 30 * TICKS_PER_SECOND;
    const timed = (extra: Partial<ObjectiveJson> = {}): ObjectiveJson => escort({ until: ['work'], seconds: 30, ...extra });
    const vip = (w: World, ticks: number): string[] => marks(w, ticks).filter((m) => m.startsWith('vip:'));

    // Mutation: the deadline made strict (`tick > seconds * 20`): the second world's escort is still active at 600.
    it('arriving one tick before the deadline completes; still out on the deadline tick, it fails on that tick and the mission is lost', () => {
      const early = world([timed(), work(10)]);
      expect(marks(early, DEADLINE - 2)).toEqual(['work:complete@200']);
      put(early, [0, 1, 2, 3], IN);
      expect(vip(early, 1)).toEqual([`vip:complete@${DEADLINE - 1}`]);
      expect(early.runtime.result).toBe('victory');

      const late = world([timed(), work(10)]);
      expect(marks(late, DEADLINE - 1)).toEqual(['work:complete@200']);
      expect(status(late)).toBe('active'); // one tick short of the deadline nothing has happened yet
      expect(late.runtime.result).toBe('ongoing');
      expect(vip(late, 1)).toEqual([`vip:failed@${DEADLINE}`]);
      expect(late.runtime.result).toBe('defeat');
      expect(late.runtime.defeatCause).toEqual({ objective: 'vip' });
      // Arriving one tick after the deadline changes nothing: the verdict is latched.
      put(late, [0, 1, 2, 3], IN);
      late.step(2);
      expect(status(late)).toBe('failed');
    });

    // Mutation: the deadline read before the arrival (`failed` set whenever the clock has run): this goes red, failed@600.
    it('arriving on the deadline tick itself completes, as a raze does on its own clock', () => {
      const w = world([timed(), work(10)]);
      marks(w, DEADLINE - 1);
      put(w, [0, 1, 2, 3], IN);
      expect(vip(w, 1)).toEqual([`vip:complete@${DEADLINE}`]);
      expect(w.runtime.result).toBe('victory');
    });

    it('in the zone but the work not done at the deadline: it fails, because it is incomplete', () => {
      const w = world([timed(), work(40)]);
      put(w, [0, 1, 2, 3], IN);
      expect(marks(w, DEADLINE)).toEqual([`vip:failed@${DEADLINE}`]);
    });

    // Mutation: the deadline dropped (`d.seconds` never read): the first world's escort is never failed, and the clock is gone.
    it('with no seconds the same escort never fails on a clock, and it shows none', () => {
      const w = world([escort({ until: ['work'] }), work(10)]);
      expect(marks(w, DEADLINE + 200)).toEqual(['work:complete@200']);
      expect(status(w)).toBe('active');
      expect(w.runtime.objectiveList.find((o) => o.id === 'vip')?.ticksLeft).toBeUndefined();
    });

    it('an escort lost to casualties still fails for that reason: on the tick of the loss, long before the deadline, and once', () => {
      const primary = world([timed(), work(10)]);
      primary.step(100);
      primary.sim.debugKill(0);
      expect(vip(primary, 1)).toEqual(['vip:failed@101']);
      expect(primary.runtime.defeatCause).toEqual({ objective: 'vip' });
      // A secondary escort, so the mission plays on past the deadline (the work ends at tick 800): no second verdict comes.
      const w = world([timed({ primary: false }), work(40)]);
      w.step(100);
      w.sim.debugKill(0);
      expect(vip(w, 1)).toEqual(['vip:failed@101']);
      expect(vip(w, DEADLINE)).toEqual([]);
      expect(w.runtime.result).toBe('ongoing');
      expect(status(w)).toBe('failed');
    });

    it('a loss the tolerance allows does not fail it; the deadline still does, and the survivors arriving in time still complete it', () => {
      const out = world([timed({ fail_after_losses: 2 }), work(10)]);
      out.step(100);
      out.sim.debugKill(0);
      expect(vip(out, DEADLINE - 101)).toEqual([]); // to tick 599: one loss of a tolerance of two, and the clock not yet run
      expect(vip(out, 1)).toEqual([`vip:failed@${DEADLINE}`]);

      const home = world([timed({ fail_after_losses: 2 }), work(10)]);
      home.step(100);
      home.sim.debugKill(0);
      put(home, [1, 2, 3], IN);
      expect(vip(home, 200)).toEqual(['vip:complete@200']);
    });

    // The loss and the deadline on the same tick: one verdict, one event.
    it('a loss on the deadline tick itself: one failed event, not two', () => {
      const w = world([timed({ primary: false }), work(40)]); // secondary, so the mission plays on and a second event would show
      w.step(DEADLINE - 1);
      w.sim.debugKill(0);
      expect(vip(w, 3)).toEqual([`vip:failed@${DEADLINE}`]);
      expect(w.runtime.result).toBe('ongoing');
    });

    // Mutation: the deadline counted on a counter of this runtime's own steps, which no save carries: the resumed mission's
    // count starts again at the restore, and it has not failed five ticks past the deadline.
    it('a mission resumed from a save fails on the same tick, and one whose units come in a tick earlier still completes', () => {
      const mission = (): World => world([timed(), work(10)]);
      const a = mission();
      a.step(300);
      const save = encodeSim(a.sim, {}, a.runtime);
      const failedAt = (w: World): string[] => vip(w, DEADLINE - 300 + 5);
      const b = mission();
      restoreSim(b.sim, save, b.runtime);
      expect(b.sim.tickCount).toBe(300);
      expect(status(b, 'work')).toBe('complete'); // the save carried the work's verdict
      expect(failedAt(a)).toEqual([`vip:failed@${DEADLINE}`]);
      expect(failedAt(b)).toEqual([`vip:failed@${DEADLINE}`]);
      expect([b.sim.hash(), b.runtime.digest()]).toEqual([a.sim.hash(), a.runtime.digest()]);

      const c = mission();
      restoreSim(c.sim, save, c.runtime);
      marks(c, DEADLINE - 300 - 2);
      put(c, [0, 1, 2, 3], IN);
      expect(vip(c, 1)).toEqual([`vip:complete@${DEADLINE - 1}`]);
    });

    it('a save taken on the last tick before the deadline fails on its first step; one taken after it comes back already failed, once', () => {
      const mission = (): World => world([timed({ primary: false }), work(40)]); // a secondary, so the mission plays on past it
      const a = mission();
      a.step(DEADLINE - 1);
      const eve = encodeSim(a.sim, {}, a.runtime);
      expect(vip(a, 1)).toEqual([`vip:failed@${DEADLINE}`]);
      a.step(20);
      const after = encodeSim(a.sim, {}, a.runtime);

      const b = mission();
      restoreSim(b.sim, eve, b.runtime);
      expect(status(b)).toBe('active');
      expect(vip(b, 1)).toEqual([`vip:failed@${DEADLINE}`]);
      b.step(20);
      expect([b.sim.hash(), b.runtime.digest()]).toEqual([a.sim.hash(), a.runtime.digest()]);

      const c = mission();
      restoreSim(c.sim, after, c.runtime);
      expect([c.sim.tickCount, status(c), c.runtime.result]).toEqual([DEADLINE + 20, 'failed', 'ongoing']);
      expect(vip(c, 40), 'no second verdict from a runtime that came back failed').toEqual([]);
      a.step(40);
      expect([c.sim.hash(), c.runtime.digest()]).toEqual([a.sim.hash(), a.runtime.digest()]);
    });

    // Mutation: the deadline's progress kept in a field a save already carries (the escort's `holdTicks` set to the tick):
    // the saves differ from the first step on.
    it('stores nothing: until the deadline, a save of the mission is byte for byte the save of the same mission whose escort has no deadline', () => {
      const withDeadline = world([timed({ primary: false }), work(40)]);
      const without = world([escort({ until: ['work'], primary: false }), work(40)]);
      const save = (w: World): string => Buffer.from(encodeSim(w.sim, {}, w.runtime)).toString('hex');
      for (const at of [0, 1, 300, DEADLINE - 1]) {
        withDeadline.step(at - withDeadline.sim.tickCount);
        without.step(at - without.sim.tickCount);
        expect(save(withDeadline) === save(without), `tick ${at}`).toBe(true);
        expect(withDeadline.runtime.digest(), `tick ${at}`).toBe(without.runtime.digest());
      }
      // The deadline tick: the only difference a save carries is the verdict itself, in the status every objective has.
      withDeadline.step(1);
      without.step(1);
      expect([status(withDeadline), status(without)]).toEqual(['failed', 'active']);
      expect(save(withDeadline).length).toBe(save(without).length);
      expect(save(withDeadline) === save(without)).toBe(false);
    });

    it('the clock the player sees: ticks left to the deadline while it is active, 0 at most, none once it is decided', () => {
      const w = world([timed(), work(10)]);
      const left = (): number | undefined => w.runtime.objectiveList.find((o) => o.id === 'vip')?.ticksLeft;
      expect(left()).toBe(DEADLINE);
      w.step(250);
      expect(left()).toBe(DEADLINE - 250);
      w.step(DEADLINE - 251);
      expect(left()).toBe(1);
      w.step(1);
      expect(status(w)).toBe('failed');
      expect(left()).toBeUndefined();
    });

    it('writes nothing into the sim: a mission whose escort fails on its deadline has the hash of the same mission without the escort, every tick', () => {
      const withEscort = world([timed({ primary: false, seconds: 20 }), work(30)]);
      const without = world([work(30)]);
      for (let t = 0; t < 32 * TICKS_PER_SECOND; t++) {
        withEscort.step(1);
        without.step(1);
        expect(withEscort.sim.hash(), `tick ${t + 1}`).toBe(without.sim.hash());
      }
      expect(status(withEscort)).toBe('failed'); // and the deadline did run in that span
    });

    it('R8: seconds on an escort needs an until, and is a whole number of at least 1', () => {
      expect(() => world([escort({ seconds: 30 }), work(10)])).toThrow(/escort "vip" takes seconds only with an until/);
      for (const v of [0, -5, 1.5]) expect(() => world([timed({ seconds: v }), work(10)]), String(v)).toThrow(/escort "vip" needs a whole seconds of at least 1/);
      expect(() => world([timed({ seconds: 1 }), work(10)])).not.toThrow();
    });
  });

  describe('refuses a broken escort at load: the runtime and validate_objectives.mjs say the same thing (R1 to R7)', () => {
    const load = (objectives: ObjectiveJson[], force: PlacementJson[] = FOUR): World => world(objectives, force);
    it('R1: fail_after_losses and until belong to escort alone', () => {
      expect(() => load([escort(), work(30, { fail_after_losses: 1 })])).toThrow(/takes no fail_after_losses \(only escort does\)/);
      expect(() => load([escort(), work(30, { until: ['vip'] })])).toThrow(/takes no until \(only escort does\)/);
    });
    it('R2: fail_after_losses is a whole number of at least 1', () => {
      for (const v of [0, -1, 1.5]) expect(() => load([escort({ fail_after_losses: v }), work(30)]), String(v)).toThrow(/needs a whole fail_after_losses of at least 1/);
    });
    it('R3: fail_after_losses cannot exceed the units tagged', () => {
      expect(() => load([escort({ fail_after_losses: 5 }), work(30)])).toThrow(/fail_after_losses 5 cannot exceed the 4 units tagged "vip"/);
      expect(() => load([escort({ fail_after_losses: 4 }), work(30)])).not.toThrow();
    });
    it('R4: until is a non-empty list of distinct ids of this mission, never the escort itself', () => {
      expect(() => load([escort({ until: [] }), work(30)])).toThrow(/needs an until of one or more distinct objective ids/);
      expect(() => load([escort({ until: ['work', 'work'] }), work(30)])).toThrow(/needs an until of one or more distinct objective ids/);
      expect(() => load([escort({ until: ['ghost'] }), work(30)])).toThrow(/until names unknown objective "ghost"/);
      expect(() => load([escort({ until: ['vip'] }), work(30)])).toThrow(/until names itself/);
    });
    it('R5: every until id is a primary', () => {
      expect(() => load([escort({ until: ['work'] }), work(30, { primary: false }), { id: 'hold', type: 'survive_until', primary: true, seconds: 600 }])).toThrow(/until waits on a secondary \("work"\)/);
    });
    it('R6: no until id is another escort, a ceiling or a score', () => {
      expect(() => load([escort({ until: ['other'] }), { id: 'other', type: 'escort', primary: true, target: 'vip', zone: 'dest' }, work(30)])).toThrow(/waits on a type that waits on it \("other" is an escort\)/);
      expect(() => load([escort({ until: ['sc'] }), { id: 'sc', type: 'score', primary: true, side: 0 }, work(30)])).toThrow(/waits on a type that waits on it \("sc" is a score\)/);
      expect(() => load([escort({ until: ['cap'] }), { id: 'cap', type: 'no_collateral_above', primary: true, threshold: 30 }, work(30)])).toThrow(/waits on a type that waits on it \("cap" is a no_collateral_above\)/);
    });
    it('R7: the starts-inside fault applies only to an escort with no until (a protect-in-place escort is legal)', () => {
      const inside: PlacementJson[] = [{ unit: 'm_squad', count: 1, at: [21, 5], tag: 'vip' }, { unit: 'm_squad', count: 1, at: [3, 9] }];
      expect(() => load([escort(), work(30)], inside)).toThrow(/starts inside zone "dest"/);
      const w = load([escort({ until: ['work'] }), work(10)], inside);
      expect(marks(w, 12 * TICKS_PER_SECOND).filter((m) => m.startsWith('vip:'))).toEqual([expect.stringMatching(/^vip:complete@/)]);
    });
  });

  // Recorded on `main` BEFORE this change (the implementation under test did not exist; the literals below were printed by a
  // scratch run of the same two worlds on the unmodified tree and pasted here). `tick:hash:digest` every 100 ticks, 40 s. They are
  // the default path's witness: a mission with neither field must keep its hash and its objective digest word for word.
  it('the default path is byte-identical to main: hash and digest literals recorded before the change (one tagged unit arrives; two tagged and one dies)', () => {
    const series = (force: PlacementJson[], kill: number | null): string => {
      const w = makeWorld(baseMission({ starting_force: force, objectives: [{ id: 'vip', type: 'escort', primary: true, target: 'vip', zone: 'dest' }, { id: 'hold', type: 'survive_until', primary: true, seconds: 600 }] }), { zones: DEST });
      w.sim.queueCommand({ kind: 'move', ids: [0], x: fx.from(21.5), y: fx.from(5.5) });
      const out: string[] = [];
      for (let t = 1; t <= 800; t++) {
        if (kill !== null && t === kill) w.sim.debugKill(1);
        w.step(1);
        if (t % 100 === 0) out.push(`${t}:${w.sim.hash()}:${w.runtime.digest()}`);
      }
      return `${out.join(' ')} | ${w.runtime.objectiveList.map((o) => `${o.id}=${o.status}`).join(',')} ${w.runtime.result}`;
    };
    expect(series([{ unit: 'm_squad', count: 1, at: [3, 5], tag: 'vip' }, { unit: 'm_squad', count: 1, at: [3, 8] }], null)).toBe(
      '100:1806374:1052054353 200:382542966:1052054353 300:57381718:676373952 400:1960065826:676373952 500:1104389902:676373952 600:1615211930:676373952 700:4191657574:676373952 800:2846490034:676373952 | vip=complete,hold=active ongoing',
    );
    expect(series([{ unit: 'm_squad', count: 2, at: [3, 5], tag: 'vip' }, { unit: 'm_squad', count: 1, at: [3, 8] }], 300)).toBe(
      '100:1173036160:2762694806 200:2160754600:2762694806 300:2369735765:4208219299 400:1018658753:4208219299 500:237677037:4208219299 600:3344786009:4208219299 700:4266812901:4208219299 800:3545788369:4208219299 | vip=failed,hold=active defeat',
    );
  });
});

describe('triggers and waves', () => {
  it('timer trigger commits a group toward a marker', () => {
    const w = makeWorld(
      baseMission({
        enemy: { garrison: [{ unit: 'm_tech', count: 1, at: [24, 9], group: 'reserve' }] },
        triggers: [{ id: 'push', on: { kind: 'timer_s', value: 2 }, do: { kind: 'commit', group: 'reserve', to: 'rally' } }],
      }),
      { markers: { rally: [4, 2] } }
    );
    const { mission } = w.step(10 * TICKS_PER_SECOND);
    expect(mission.some((e) => e.kind === 'trigger' && e.id === 'push')).toBe(true);
    expect(fx.toNumber(w.sim.state.posX[0])).toBeLessThan(20); // moving toward the rally
  });

  it('zone_entered trigger spawns reinforcements', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        triggers: [
          {
            on: { kind: 'zone_entered', zone: 'gate' },
            do: { kind: 'spawn', units: [{ unit: 'm_rpg', count: 2, marker: 'north' }] },
          },
        ],
      }),
      { zones: { gate: [10, 3, 3, 5] }, markers: { north: [22, 2] } }
    );
    expect(w.sim.entityCount).toBe(1);
    w.sim.queueCommand({ kind: 'move', ids: [0], x: fx.from(11.5), y: fx.from(5.5) });
    w.step(20 * TICKS_PER_SECOND);
    expect(w.sim.entityCount).toBe(3);
  });

  it('scheduled waves spawn and attack-move to their objective', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        enemy: {
          waves: [{ at_seconds: 2, to: 'push', units: [{ unit: 'm_rpg', count: 2, from: 'north' }] }],
        },
      }),
      { markers: { north: [24, 2], push: [4, 5] } }
    );
    expect(w.sim.entityCount).toBe(1);
    const { mission } = w.step(4 * TICKS_PER_SECOND);
    expect(mission.some((e) => e.kind === 'wave')).toBe(true);
    expect(w.sim.entityCount).toBe(3);
    expect(w.sim.state.moving[1]).toBe(1); // wave is advancing
  });

  // The sweep is an order the CALLER asks for since 2026-10-11 (`sweep` on
  // the attack-move; the lead's ruling): a player's attack-move stops where it
  // was sent, but a wave or a scripted commit has to go on and hunt what its
  // side remembers, or an objective stalls on a hidden defender. These two are
  // the only guard on mission.ts asking for it -- drop `sweep: true` from
  // either call and the matching test goes red.
  const sweepsOnFromMarker = (w: World, id: number): void => {
    // Arrive at the marker first, and stop there.
    w.step(20 * TICKS_PER_SECOND);
    expect(w.sim.state.moving[id]).toBe(0);
    const ax = fx.toNumber(w.sim.state.posX[id]);
    expect(ax).toBeGreaterThan(18);
    // Then the side learns of a defender far off, out of everyone's sight.
    w.sim.identifyTo(1, 0);
    w.step(8 * TICKS_PER_SECOND);
    expect(fx.toNumber(w.sim.state.posX[id])).toBeLessThan(ax - 3);
  };

  it('a wave sweeps on from its marker to a remembered contact', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 5] }],
        enemy: { waves: [{ at_seconds: 1, to: 'push', units: [{ unit: 'm_rpg', count: 1, from: 'north' }] }] },
      }),
      { markers: { north: [24, 9], push: [21, 9] } }
    );
    sweepsOnFromMarker(w, 1);
  });

  it('a scripted commit sweeps on from its marker to a remembered contact', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [24, 9], group: 'reserve' }] },
        triggers: [{ id: 'push', on: { kind: 'timer_s', value: 1 }, do: { kind: 'commit', group: 'reserve', to: 'rally' } }],
      }),
      { markers: { rally: [21, 9] } }
    );
    sweepsOnFromMarker(w, 1);
  });
});

// GH-912 (G5): `group_in_zone`, zone_entered's twin for a named group. Each case is a pair whose halves differ in one
// fact, so a runtime that ignored that fact turns one half red: the group (not any unit) standing in the zone, the
// member alive, and a not-yet-spawned group waiting rather than consuming the trigger.
describe('group_in_zone', () => {
  const ZONES = { zones: { gate: [10, 3, 3, 5] }, markers: { east: [24, 5], west: [2, 5] } };
  const fired = (out: { mission: MissionEvent[] }, id: string): number =>
    out.mission.filter((e) => e.kind === 'trigger' && e.id === id).length;
  const watch = (group: string): MissionJson['triggers'] => [
    { id: 'turn', on: { kind: 'group_in_zone', group, zone: 'gate' }, do: { kind: 'withdraw_to', group, to: 'east' } },
  ];

  it('fires the tick a member of the group stands in the zone, and the member is alive and in it then', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 10] }],
        enemy: { waves: [{ at_seconds: 1, to: 'west', units: [{ unit: 'm_tech', count: 1, from: 'east', group: 'road' }] }] },
        triggers: watch('road'),
      }),
      ZONES
    );
    let at = -1;
    for (let t = 0; t < 40 * TICKS_PER_SECOND && at < 0; t++) if (fired(w.step(1), 'turn') > 0) at = t;
    expect(at).toBeGreaterThan(TICKS_PER_SECOND);
    const tech = 1;
    expect(w.sim.state.alive[tech]).toBe(1);
    const tx = w.sim.state.posX[tech] >> 16;
    expect(tx >= 10 && tx < 13).toBe(true);
    // ...and the order it fired is obeyed: the truck turns back east.
    w.step(4 * TICKS_PER_SECOND);
    expect(fx.toNumber(w.sim.state.posX[tech])).toBeGreaterThan(13);
  });

  it('a player unit in the zone is not the group, and a group not yet spawned waits instead of being consumed', () => {
    const w = makeWorld(
      baseMission({
        // A player squad stands in the zone from tick 0; the group's only member arrives at 20 s.
        starting_force: [{ unit: 'm_squad', count: 1, at: [11, 5] }],
        enemy: { waves: [{ at_seconds: 20, to: 'west', units: [{ unit: 'm_tech', count: 1, from: 'east', group: 'road' }] }] },
        triggers: watch('road'),
      }),
      ZONES
    );
    expect(fired(w.step(19 * TICKS_PER_SECOND), 'turn')).toBe(0);
    expect(fired(w.step(30 * TICKS_PER_SECOND), 'turn')).toBe(1);
  });

  it('a dead member holds no ground: the same truck in the zone fires it alive and does not when killed at t=0', () => {
    const mission = (): MissionJson =>
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 10] }],
        enemy: { garrison: [{ unit: 'm_tech', count: 1, at: [11.5, 5.5], group: 'road' }] },
        triggers: watch('road'),
      });
    const alive = makeWorld(mission(), ZONES);
    expect(fired(alive.step(2), 'turn')).toBe(1);
    const dead = makeWorld(mission(), ZONES);
    dead.sim.debugKill(1);
    expect(fired(dead.step(5 * TICKS_PER_SECOND), 'turn')).toBe(0);
  });

  it('the zone is a rectangle, not a column: the group on the right x but the wrong row does not fire it, nor does a zone that does not exist', () => {
    const at = (y: number, zone: string): MissionJson =>
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 10] }],
        enemy: { garrison: [{ unit: 'm_tech', count: 1, at: [11.5, y], group: 'road' }] },
        triggers: [{ id: 'turn', on: { kind: 'group_in_zone', group: 'road', zone }, do: { kind: 'withdraw_to', group: 'road', to: 'east' } }],
      });
    expect(fired(makeWorld(at(5.5, 'gate'), ZONES).step(2), 'turn')).toBe(1);
    expect(fired(makeWorld(at(9.5, 'gate'), ZONES).step(2), 'turn')).toBe(0);
    expect(fired(makeWorld(at(5.5, 'no_such_zone'), ZONES).step(2), 'turn')).toBe(0);
  });

  it('a group no placement declares never fires', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 10] }],
        enemy: { garrison: [{ unit: 'm_tech', count: 1, at: [11.5, 5.5], group: 'road' }] },
        triggers: watch('nobody'),
      }),
      ZONES
    );
    expect(fired(w.step(5 * TICKS_PER_SECOND), 'turn')).toBe(0);
  });
});

// GH-1438 E7: `group_fired`, a cue line the first time any member of a group fires a weapon. Two enemy cells, one in
// reach of the player's squad and one far out of it: the near cell's first `fire` event fires the trigger watching it,
// once, on that tick, and the far cell's trigger stays quiet through the same firefight.
describe('group_fired', () => {
  const fired = (mission: MissionEvent[], id: string): number =>
    mission.filter((e) => e.kind === 'trigger' && e.id === id).length;
  function fight(watch: string): World {
    return makeWorld(
      baseMission({
        objectives: [{ id: 'noop', type: 'survive_until', primary: true, seconds: 60 }],
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 5], group: 'ours' }],
        enemy: {
          garrison: [
            { unit: 'm_squad', count: 1, at: [7, 5], group: 'near_cell' },
            { unit: 'm_squad', count: 1, at: [26, 11], group: 'far_cell' },
          ],
        },
        triggers: [{ id: 'cue', label: 'They open fire', on: { kind: 'group_fired', group: watch }, do: { kind: 'dismount', group: watch } }],
      })
    );
  }
  /** Runs 20 s; returns the step of each trigger event and of each `fire` by each entity (same clock for both). */
  function run(w: World): { triggerTicks: number[]; fireTicks: Map<number, number[]> } {
    const triggerTicks: number[] = [];
    const fireTicks = new Map<number, number[]>();
    for (let t = 0; t < 20 * TICKS_PER_SECOND; t++) {
      const out = w.step(1);
      for (const e of out.sim) {
        if (e.kind === 'fire') fireTicks.set(e.shooter, [...(fireTicks.get(e.shooter) ?? []), t]);
      }
      if (fired(out.mission, 'cue') > 0) triggerTicks.push(t);
    }
    return { triggerTicks, fireTicks };
  }

  it("fires once, on the tick of the group's first shot, though the group goes on shooting", () => {
    const { triggerTicks, fireTicks } = run(fight('near_cell'));
    const near = fireTicks.get(1) ?? []; // entity 1: the near cell's squad
    expect(near.length).toBeGreaterThan(1); // the fight is real: it fired more than once
    expect(triggerTicks).toEqual([near[0]]);
  });

  it("another group's shots do not fire it: the far cell never shoots, and its trigger never fires", () => {
    const { triggerTicks, fireTicks } = run(fight('far_cell'));
    // The control half: in the same 20 s both near sides shot, and the far cell (entity 2) did not.
    expect((fireTicks.get(0) ?? []).length).toBeGreaterThan(0);
    expect((fireTicks.get(1) ?? []).length).toBeGreaterThan(0);
    expect(fireTicks.get(2)).toBeUndefined();
    expect(triggerTicks).toEqual([]);
  });

  it("any side's group: the player's own squad's first shot fires a trigger watching it", () => {
    const { triggerTicks, fireTicks } = run(fight('ours'));
    expect(triggerTicks).toEqual([(fireTicks.get(0) ?? [-1])[0]]);
  });

  it('a group no placement declares never fires', () => {
    expect(run(fight('nobody')).triggerTicks).toEqual([]);
  });

  // The fixtures above are symmetric duels: the watched group shoots and is shot on the same ticks, so they cannot
  // tell "the group fired" from "the group was fired at". These two can: the watched group is SHOT AT for ticks on
  // end while it cannot shoot back.
  it('being shot at is not firing: an unarmed group under fire never fires it', () => {
    const w = makeWorld(
      baseMission({
        objectives: [{ id: 'noop', type: 'survive_until', primary: true, seconds: 60 }],
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 5], group: 'ours' }],
        enemy: { garrison: [{ unit: 'm_tech', count: 1, at: [6, 5], group: 'mute' }] },
        triggers: [{ id: 'cue', label: 'They open fire', on: { kind: 'group_fired', group: 'mute' }, do: { kind: 'dismount', group: 'mute' } }],
      })
    );
    const { triggerTicks, fireTicks } = run(w);
    // The control half: the squad (entity 0) shot, and the truck (entity 1, no weapons) never did.
    expect((fireTicks.get(0) ?? []).length).toBeGreaterThan(1);
    expect(fireTicks.get(1)).toBeUndefined();
    expect(triggerTicks).toEqual([]);
  });

  it('being shot at is not firing: an outranged group under fire waits for its own first shot', () => {
    // A tank (12-tile gun, 12-tile sight) on a tough rifle team (7-tile rifles) 10 tiles off: the tank fires, the
    // team cannot answer. At 8 s the team is walked in to rifle range, and only its own first shot fires the trigger.
    const w = makeWorld(
      baseMission({
        objectives: [{ id: 'noop', type: 'survive_until', primary: true, seconds: 60 }],
        starting_force: [{ unit: 'm_tank', count: 1, at: [2, 5], group: 'ours' }],
        enemy: { garrison: [{ unit: 'm_holder', count: 1, at: [12, 5], group: 'outranged' }] },
        triggers: [{ id: 'cue', label: 'They open fire', on: { kind: 'group_fired', group: 'outranged' }, do: { kind: 'dismount', group: 'outranged' } }],
      })
    );
    const team = 1;
    const shotAt: number[] = [];
    const teamFires: number[] = [];
    const triggerTicks: number[] = [];
    for (let t = 0; t < 30 * TICKS_PER_SECOND; t++) {
      if (t === 8 * TICKS_PER_SECOND) w.sim.queueCommand({ kind: 'move', ids: [team], x: fx.from(6), y: fx.from(5) });
      const out = w.step(1);
      for (const e of out.sim) {
        if (e.kind !== 'fire') continue;
        if (e.target === team) shotAt.push(t);
        if (e.shooter === team) teamFires.push(t);
      }
      if (fired(out.mission, 'cue') > 0) triggerTicks.push(t);
    }
    expect(w.sim.state.alive[team]).toBe(1);
    expect(teamFires.length).toBeGreaterThan(0); // it did close and answer
    // It was under fire before it could answer: shots at it land on ticks before its first shot.
    expect(shotAt.filter((t) => t < teamFires[0]).length).toBeGreaterThan(0);
    expect(triggerTicks).toEqual([teamFires[0]]);
  });
});

// GH-298 (officers build plan GH-2796, slice S2): `tag_killed`, the enemy-leader trigger. True once every unit carrying
// the tag is dead (`alive` 0 and not `removed`); an empty tag waits. Three enemy units far from the player's squad, so
// nothing fights: two carry the tag `leader`, one does not. Deaths are dealt by hand (`debugKill`), and a removal by
// `removeFromPlay`, so each case is exactly the death it names.
describe('tag_killed', () => {
  const fired = (mission: MissionEvent[], id: string): number =>
    mission.filter((e) => e.kind === 'trigger' && e.id === id).length;
  const LEADER_A = 1;
  const LEADER_B = 2;
  const GUARD = 3;
  function world(watch: string): World {
    return makeWorld(
      baseMission({
        objectives: [{ id: 'noop', type: 'survive_until', primary: true, seconds: 60 }],
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 5] }],
        enemy: {
          garrison: [
            { unit: 'm_squad', count: 1, at: [26, 3], tag: 'leader', group: 'hq' },
            { unit: 'm_squad', count: 1, at: [26, 5], tag: 'leader', group: 'hq' },
            { unit: 'm_squad', count: 1, at: [26, 11], group: 'hq' },
          ],
        },
        triggers: [{ id: 'cue', label: 'Their leaders are down', on: { kind: 'tag_killed', tag: watch }, do: { kind: 'dismount', group: 'hq' } }],
      })
    );
  }
  /** Steps `ticks` single steps and returns how many times the trigger fired. */
  const runFor = (w: World, ticks: number): number => {
    let n = 0;
    for (let t = 0; t < ticks; t++) n += fired(w.step(1).mission, 'cue');
    return n;
  };

  it('the fixture is quiet: nobody is in reach, all three stand for 10 s, and the trigger waits', () => {
    const w = world('leader');
    expect(runFor(w, 10 * TICKS_PER_SECOND)).toBe(0);
    for (const id of [LEADER_A, LEADER_B, GUARD]) expect(w.sim.state.alive[id]).toBe(1);
  });

  it('fires once, on the step after the LAST tagged unit dies, and not after the first', () => {
    const w = world('leader');
    w.sim.debugKill(LEADER_A);
    expect(runFor(w, 2 * TICKS_PER_SECOND)).toBe(0); // one of two dead: not every
    w.sim.debugKill(LEADER_B);
    expect(runFor(w, 1)).toBe(1);
    expect(runFor(w, 2 * TICKS_PER_SECOND)).toBe(0); // latched: once
  });

  it("an untagged unit's death does not fire it", () => {
    const w = world('leader');
    w.sim.debugKill(GUARD);
    expect(runFor(w, 2 * TICKS_PER_SECOND)).toBe(0);
  });

  it('a removed leader is not a kill: with one removed and the other dead, it never fires', () => {
    const w = world('leader');
    w.sim.removeFromPlay(LEADER_A);
    w.sim.debugKill(LEADER_B);
    expect(w.sim.state.alive[LEADER_A]).toBe(0); // removal reads as not alive, exactly as a death does
    expect(runFor(w, 5 * TICKS_PER_SECOND)).toBe(0);
  });

  it("a wave's tag waits for the wave: nothing fires before it spawns, and its death after does", () => {
    const w = makeWorld(
      baseMission({
        objectives: [{ id: 'noop', type: 'survive_until', primary: true, seconds: 60 }],
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 5] }],
        enemy: {
          garrison: [{ unit: 'm_squad', count: 1, at: [26, 11], group: 'hq' }],
          waves: [{ at_seconds: 3, units: [{ unit: 'm_squad', count: 1, from: 'gate', tag: 'leader', group: 'hq' }] }],
        },
        triggers: [{ id: 'cue', label: 'Their leaders are down', on: { kind: 'tag_killed', tag: 'leader' }, do: { kind: 'dismount', group: 'hq' } }],
      }),
      { markers: { gate: [26, 3] } }
    );
    w.sim.debugKill(1); // the untagged garrison man: before the wave, nothing carries the tag
    expect(runFor(w, 2 * TICKS_PER_SECOND)).toBe(0);
    expect(runFor(w, 2 * TICKS_PER_SECOND)).toBe(0); // past 3 s: the wave has spawned and stands
    const leader = 2;
    expect(w.sim.state.alive[leader]).toBe(1);
    w.sim.debugKill(leader);
    expect(runFor(w, 1)).toBe(1);
  });

  it('an empty tag is not "all dead": a tag nothing carries never fires, though every unit dies', () => {
    const w = world('nobody');
    for (const id of [LEADER_A, LEADER_B, GUARD]) w.sim.debugKill(id);
    expect(runFor(w, 5 * TICKS_PER_SECOND)).toBe(0);
  });
});

describe('reinforce', () => {
  it('spawns on the player side when a zone is entered', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 5] }],
        triggers: [
          {
            id: 'deliver',
            on: { kind: 'zone_entered', zone: 'z_lesson' },
            do: { kind: 'reinforce', units: [{ unit: 'm_squad', count: 1, at: [2, 6] }] },
          },
        ],
      }),
      { zones: { z_lesson: [10, 0, 6, 12] } }
    );
    const before = w.sim.entityCount;
    // Walk the starting squad east into z_lesson. 10 tiles at squad speed
    // needs well under 400 ticks (20 s at 20 Hz).
    w.sim.queueCommand({ kind: 'move', ids: [0], x: fx.from(12), y: fx.from(5) });
    const out = w.step(400);
    expect(out.mission.some((e) => e.kind === 'trigger' && e.id === 'deliver')).toBe(true);
    expect(w.sim.entityCount).toBe(before + 1);
    expect(w.sim.state.side[before]).toBe(0);
  });

  it('still spawns enemies on side 1 for do: spawn', () => {
    // Regression guard: every existing mission uses `spawn` and must not flip
    // sides. beit_sahwan_1_recon's hunter commit depends on it.
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 5] }],
        triggers: [
          {
            id: 'ambush',
            on: { kind: 'timer_s', value: 1 },
            do: { kind: 'spawn', units: [{ unit: 'm_tank', count: 1, at: [20, 5] }] },
          },
        ],
      })
    );
    const before = w.sim.entityCount;
    w.step(40);
    expect(w.sim.entityCount).toBe(before + 1);
    expect(w.sim.state.side[before]).toBe(1);
  });
});

describe('campaign ledger (GDD §6 carry-over)', () => {
  const LEDGER_MISSION = (fromLedger: boolean): MissionJson =>
    baseMission({
      starting_force: [{ unit: 'm_squad', count: 3, at: [3, 5], from_ledger: fromLedger }],
      enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [24, 9], facing_deg: 180 }] },
      ledger: { requires: ['roster.surviving_units'], produces: ['roster.surviving_units', 'roe.cumulative_rating'] },
    });

  it('from_ledger draws survivors with their veterancy, degrading gracefully when sparse', () => {
    const w = makeWorld(LEDGER_MISSION(true), {
      ledger: {
        'roster.surviving_units': [
          { type: 'm_squad', veterancy: 2 },
          { type: 'm_squad', veterancy: 1 },
        ],
      },
    });
    // 3 requested, 2 in the roster: a harder mission, never a broken one.
    expect(w.sim.entityCount).toBe(3); // 2 drawn + 1 enemy
    expect(w.sim.state.veterancy[0]).toBe(2);
    expect(w.sim.state.veterancy[1]).toBe(1);
  });

  it('a fresh campaign (no roster key) spawns the full force; a gutted roster fields a remnant', () => {
    // Never played: from_ledger entries spawn fresh at full strength.
    const fresh = makeWorld(LEDGER_MISSION(true), { ledger: {} });
    const freshPlayers: number[] = [];
    for (let i = 0; i < fresh.sim.entityCount; i++) if (fresh.sim.state.side[i] === 0) freshPlayers.push(i);
    expect(freshPlayers.length).toBe(3);

    // Played and lost everyone: the entry still fields one fresh remnant —
    // harder mission, never a broken one.
    const gutted = makeWorld(LEDGER_MISSION(true), { ledger: { 'roster.surviving_units': [] } });
    const guttedPlayers: number[] = [];
    for (let i = 0; i < gutted.sim.entityCount; i++) if (gutted.sim.state.side[i] === 0) guttedPlayers.push(i);
    expect(guttedPlayers.length).toBe(1);
    expect(gutted.sim.state.veterancy[guttedPlayers[0]]).toBe(0);
  });

  it('victory produces the declared keys: updated roster and per-mission ROE', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_tank', count: 1, at: [4, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [11, 5], facing_deg: 180 }] },
        ledger: { requires: [], produces: ['roster.surviving_units', 'roe.mission_ratings'] },
      }),
      // test_mission is baseMission's default id (unmodified above).
      { ledger: { 'roe.mission_ratings': { test_mission: 60 } } }
    );
    const { mission } = w.step(90 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    expect(end?.kind).toBe('missionEnd');
    if (end?.kind !== 'missionEnd') return;
    expect(end.result).toBe('victory');
    const roster = end.ledger['roster.surviving_units'];
    expect(Array.isArray(roster)).toBe(true);
    if (Array.isArray(roster)) {
      expect(roster.length).toBe(1);
      // The tank got the kill: veterancy 0 -> 1. Never drawn from a ledger entry,
      // so it comes back with a first mission and that kill, and no name.
      expect(roster[0]).toEqual({ type: 'm_tank', veterancy: 1, missions: 1, kills: 1 });
    }
    // This mission's rating (100) beats the seeded prior best (60), so best-of keeps it.
    expect((end.ledger['roe.mission_ratings'] as Record<string, number>).test_mission).toBe(100);
  });

  it('emits only the keys the mission contract declares', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 2 }],
        ledger: { requires: [], produces: ['roe.mission_ratings'] },
      })
    );
    const { mission } = w.step(4 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    expect((end.ledger['roe.mission_ratings'] as Record<string, number>).test_mission).toBe(100);
    expect('roster.surviving_units' in end.ledger).toBe(false);
  });

  it("carries a drawn unit's name and record through, and counts the mission served", () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_tank', count: 1, at: [4, 5], from_ledger: true }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [11, 5], facing_deg: 180 }] },
        ledger: { requires: ['roster.surviving_units'], produces: ['roster.surviving_units'] },
      }),
      { ledger: { 'roster.surviving_units': [{ type: 'm_tank', veterancy: 1, name: '2-1 Gachelet', missions: 2, kills: 3 }] } }
    );
    // No named playerIds() helper on World; list side-0 entities the way the
    // rest of this file does (see 'a fresh campaign ... fields a remnant' above).
    const players: number[] = [];
    for (let i = 0; i < w.sim.entityCount; i++) if (w.sim.state.side[i] === 0) players.push(i);
    const tank = players[0];
    expect(w.runtime.rosterEntryOf(tank)?.name).toBe('2-1 Gachelet');
    const { mission } = w.step(90 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    const roster = end.ledger['roster.surviving_units'] as LedgerRosterEntry[];
    expect(roster).toEqual([{ type: 'm_tank', veterancy: 2, name: '2-1 Gachelet', missions: 3, kills: 4 }]);
  });

  it('a fresh survivor gets a record and no name; the app names it later', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 2 }],
        ledger: { requires: [], produces: ['roster.surviving_units'] },
      })
    );
    const { mission } = w.step(4 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    const roster = end.ledger['roster.surviving_units'] as LedgerRosterEntry[];
    // No kill, but the squad was alive when the survive_until primary completed --
    // the earn rule (spec §4.8) credits that as contribution, so veterancy 0 -> 1.
    expect(roster).toEqual([{ type: 'm_squad', veterancy: 1, missions: 1, kills: 0 }]);
    const players: number[] = [];
    for (let i = 0; i < w.sim.entityCount; i++) if (w.sim.state.side[i] === 0) players.push(i);
    expect(w.runtime.rosterEntryOf(players[0])).toBeUndefined();
  });

  it('an unfielded pool entry carries forward unchanged, after the survivors', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5], from_ledger: true }],
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 2 }],
        ledger: { requires: ['roster.surviving_units'], produces: ['roster.surviving_units'] },
      }),
      {
        ledger: {
          'roster.surviving_units': [
            { type: 'm_squad', veterancy: 2, name: 'Sela', missions: 1, kills: 1 },
            { type: 'm_tank', veterancy: 3, name: '1-2 Ayil', missions: 4, kills: 9 },
          ],
        },
      }
    );
    const { mission } = w.step(4 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    expect(end.ledger['roster.surviving_units']).toEqual([
      // Sela is the drawn survivor: no kill this mission, but alive when the
      // survive_until primary completed, which the earn rule (spec §4.8) credits
      // as contribution -- veterancy 2 -> 3. Ayil never fielded, so unchanged.
      { type: 'm_squad', veterancy: 3, name: 'Sela', missions: 2, kills: 1 },
      { type: 'm_tank', veterancy: 3, name: '1-2 Ayil', missions: 4, kills: 9 },
    ]);
  });
});

describe('the grade and the debrief figures', () => {
  it('reads the live grade: two stars for a clean win with no carrying secondary', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_tank', count: 1, at: [4, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [11, 5], facing_deg: 180 }] },
      })
    );
    expect(w.runtime.stars).toBe(0); // ongoing
    w.step(90 * TICKS_PER_SECOND);
    expect(w.runtime.result).toBe('victory');
    expect(w.runtime.stars).toBe(2);
  });

  it('counts fielded, lost by type, marked and promoted', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_tank', count: 1, at: [4, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [11, 5], facing_deg: 180 }] },
      })
    );
    expect(w.runtime.fieldedCount).toBe(1);
    w.step(90 * TICKS_PER_SECOND);
    expect(w.runtime.lostByType()).toEqual({});
    expect(w.runtime.promotedCount).toBe(1); // the tank got the kill
    expect(w.runtime.markedCount).toBe(0);
  });

  it('exposes carries on the objective list', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        objectives: [
          { id: 'hold', type: 'survive_until', primary: true, seconds: 2 },
          { id: 'see', type: 'locate', primary: false, count: 1, carries: true },
        ],
      })
    );
    const list = w.runtime.objectiveList;
    expect(list.find((o) => o.id === 'hold')?.carries).toBe(false);
    expect(list.find((o) => o.id === 'see')?.carries).toBe(true);
  });

  it('produces campaign.mission_results best-of, keyed by mission, all integers', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_tank', count: 1, at: [4, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [11, 5], facing_deg: 180 }] },
        ledger: { requires: [], produces: ['campaign.mission_results'] },
      }),
      // A prior, better run of this same mission and a run of another mission.
      {
        ledger: {
          'campaign.mission_results': {
            zzz_other: { stars: 1, roe: 50, ticks: 100, lost: 0 },
            test_mission: { stars: 3, roe: 100, ticks: 10, lost: 0 },
          },
        },
      }
    );
    const { mission } = w.step(90 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    const results = end.ledger['campaign.mission_results'] as Record<string, unknown>;
    // The prior three-star run stays; this two-star run does not replace it.
    expect(results.test_mission).toEqual({ stars: 3, roe: 100, ticks: 10, lost: 0 });
    expect(Object.keys(results)).toEqual(['test_mission', 'zzz_other']); // sorted
  });

  it('writes this run when the ledger has no entry for this mission at all', () => {
    // The first play of any mission, and the only path a fresh campaign ever
    // takes. The best-of merge reads a prior that is not there, so nothing
    // guarded it going in -- and a `campaign.mission_results` that stayed empty
    // on a fresh save is exactly what the board would have drawn as 0 stars.
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_tank', count: 1, at: [4, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [11, 5], facing_deg: 180 }] },
        ledger: { requires: [], produces: ['campaign.mission_results'] },
      })
      // No ctx at all: no prior ledger, the way a first mission starts.
    );
    const { mission } = w.step(90 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    const results = end.ledger['campaign.mission_results'] as Record<
      string,
      { stars: number; roe: number; lost: number }
    >;
    expect(Object.keys(results)).toEqual(['test_mission']);
    expect(results.test_mission.stars).toBe(2);
    expect(results.test_mission.roe).toBe(100);
    expect(results.test_mission.lost).toBe(0);
  });

  it('records a defeat as zero stars rather than leaving the mission unwritten', () => {
    // `starsFor` answers 0 for anything but a victory, and the entry is still
    // written -- a played-and-lost mission is a row on the board reading 0/3,
    // not a mission the ledger has never heard of. The two are indistinguishable
    // to `townStars`, which is the argument for pinning it.
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [10, 5] }],
        enemy: { garrison: [{ unit: 'm_tank', count: 2, at: [16, 5], facing_deg: 180 }] },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
        ledger: { requires: [], produces: ['campaign.mission_results'] },
      })
    );
    const { mission } = w.step(120 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    expect(end.result).toBe('defeat');
    const r = (end.ledger['campaign.mission_results'] as Record<string, { stars: number; lost: number }>)
      .test_mission;
    expect(r.stars).toBe(0);
    expect(r.lost).toBe(1); // the squad that was wiped
  });

  it('stores this run when it beats the prior, with the real tick and loss counts', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_tank', count: 1, at: [4, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [11, 5], facing_deg: 180 }] },
        ledger: { requires: [], produces: ['campaign.mission_results'] },
      }),
      { ledger: { 'campaign.mission_results': { test_mission: { stars: 1, roe: 50, ticks: 100, lost: 3 } } } }
    );
    const { mission } = w.step(90 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    const r = (end.ledger['campaign.mission_results'] as Record<string, { stars: number; roe: number; ticks: number; lost: number }>).test_mission;
    expect(r.stars).toBe(2);
    expect(r.roe).toBe(100);
    expect(r.lost).toBe(0);
    expect(Number.isInteger(r.ticks) && r.ticks > 0 && r.ticks <= 90 * TICKS_PER_SECOND).toBe(true);
  });

  it('writes this mission\'s recovered hostages best-of, and only from flagged evacuations', () => {
    // A two-second survive primary wins the mission; the flagged evacuation never completes
    // (no civilians on this map), so the count written is 0 -- and the prior 2 is kept.
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        civilians: { groups: [], refuge: 'refuge' },
        objectives: [
          { id: 'hold', type: 'survive_until', primary: true, seconds: 2 },
          { id: 'out', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 2, seconds: 300, hostages: true },
        ],
        ledger: { requires: [], produces: ['civ.hostages_recovered'] },
      }),
      {
        markers: { refuge: [2, 10] },
        zones: { refuge_zone: [0, 8, 6, 4] },
        ledger: { 'civ.hostages_recovered': { test_mission: 2 } },
      }
    );
    const { mission } = w.step(4 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    expect(end.ledger['civ.hostages_recovered']).toEqual({ test_mission: 2 });
  });

  it('writes the count of an evacuation that actually completes', () => {
    // The other half of the test above, and the one that matters: two civilians
    // walk to the refuge, the flagged evacuation completes, and the mission's
    // own clock then ends it. The count written is the people who came in (GH-3023; here
    // the two the objective asks for, not the default 1) -- so a mission that brings four people back says four, and
    // the board's account of the taken moves by four.
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [11, 6] }],
        civilians: { groups: [{ unit: 'm_civ', count: 2, at: [12, 6] }], refuge: 'refuge' },
        objectives: [
          { id: 'hold', type: 'survive_until', primary: true, seconds: 60 },
          {
            id: 'out',
            type: 'evacuate_before',
            primary: false,
            target: 'refuge_zone',
            count: 2,
            seconds: 300,
            hostages: true,
          },
        ],
        ledger: { requires: [], produces: ['civ.hostages_recovered'] },
      }),
      { markers: { refuge: [2, 10] }, zones: { clinic: [20, 2, 4, 4], refuge_zone: [0, 8, 6, 4] } }
    );
    const { mission } = w.step(60 * TICKS_PER_SECOND);
    const done = mission.filter(
      (m) => m.kind === 'objective' && m.id === 'out' && m.status === 'complete'
    );
    expect(done).toHaveLength(1);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    expect(end.result).toBe('victory');
    expect(end.ledger['civ.hostages_recovered']).toEqual({ test_mission: 2 });
  });

  // GH-3023 (the lead, 22 Dec 2026: "Count everyone"): a hostage recovery writes the people who CAME IN, not the objective's `count`.
  // Winning still needs only the count; the number the campaign board keeps is the arrivals.
  describe('civ.hostages_recovered counts the people who came in (GH-3023)', () => {
    const REFUGE = { markers: { refuge: [2, 10] as [number, number] }, zones: { clinic: [20, 2, 4, 4], refuge_zone: [0, 8, 6, 4] as [number, number, number, number] } };
    const ledgerOf = (mission: MissionJson, ctx = REFUGE): Record<string, number> => {
      const w = makeWorld(mission, ctx);
      const { mission: ev } = w.step(60 * TICKS_PER_SECOND);
      const end = ev.find((e) => e.kind === 'missionEnd');
      if (end?.kind !== 'missionEnd') throw new Error('no end');
      expect(end.result).toBe('victory');
      return end.ledger['civ.hostages_recovered'] as Record<string, number>;
    };
    const hold = { id: 'hold', type: 'survive_until', primary: true, seconds: 60 } as const;
    const out = (extra: Record<string, unknown>): MissionJson['objectives'][number] =>
      ({ id: 'out', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 2, seconds: 300, hostages: true, ...extra }) as MissionJson['objectives'][number];
    const base = (groups: { unit: string; count: number; at: [number, number]; group?: string }[], objectives: MissionJson['objectives']): MissionJson =>
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [11, 6] }],
        civilians: { groups, refuge: 'refuge' },
        objectives,
        ledger: { requires: [], produces: ['civ.hostages_recovered'] },
      });

    it('an unscoped evacuation asked for two writes the three who walked in', () => {
      expect(ledgerOf(base([{ unit: 'm_civ', count: 3, at: [12, 6] }], [hold, out({})]))).toEqual({ test_mission: 3 });
    });

    it('a scoped evacuation writes its own group and not the family walking in beside it', () => {
      const m = base(
        [
          { unit: 'm_civ', count: 3, at: [12, 6], group: 'held' },
          { unit: 'm_civ', count: 2, at: [12, 7], group: 'neighbours' },
        ],
        [hold, out({ group: 'held' })]
      );
      expect(ledgerOf(m)).toEqual({ test_mission: 3 });
    });

    it('two flagged evacuations over the same people count each person once', () => {
      // Mina Sahil IV's shape: "six of the eight" and "all eight" over the same two groups. 2 + 3 would be 5; the people are 3.
      const m = base([{ unit: 'm_civ', count: 3, at: [12, 6], group: 'held' }], [hold, out({ id: 'some', group: 'held', count: 2 }), out({ id: 'all', group: 'held', count: 3 })]);
      expect(ledgerOf(m)).toEqual({ test_mission: 3 });
    });

    it('one who stood in the zone uncollected and was then killed is not counted', () => {
      // The third walks in after the objective (asked for two) is met and stands there; a round then kills him before the end.
      const w = makeWorld(base([{ unit: 'm_civ', count: 3, at: [12, 6] }], [hold, out({})]), REFUGE);
      const first = w.step(40 * TICKS_PER_SECOND).mission;
      expect(first.some((e) => e.kind === 'objective' && e.id === 'out' && e.status === 'complete')).toBe(true);
      const standing = [1, 2, 3].filter((id) => w.sim.state.alive[id] === 1);
      expect(standing).toHaveLength(1); // the two collected, the late third left standing in the zone
      w.sim.debugKill(standing[0]);
      const end = w.step(21 * TICKS_PER_SECOND).mission.find((e) => e.kind === 'missionEnd');
      if (end?.kind !== 'missionEnd') throw new Error('no end');
      expect(end.ledger['civ.hostages_recovered']).toEqual({ test_mission: 2 });
    });

    it('one who stood in the zone downed (shot, not yet rescued) is not counted: he has not reached the refuge', () => {
      const w = makeWorld(base([{ unit: 'm_civ', count: 3, at: [12, 6] }], [hold, out({})]), REFUGE);
      w.step(40 * TICKS_PER_SECOND);
      const standing = [1, 2, 3].filter((id) => w.sim.state.alive[id] === 1);
      expect(standing).toHaveLength(1);
      w.sim.state.woundState[standing[0]] = 1; // DOWN, as an `in_place` civilian is on a hit; he stays alive on the map
      const end = w.step(21 * TICKS_PER_SECOND).mission.find((e) => e.kind === 'missionEnd');
      if (end?.kind !== 'missionEnd') throw new Error('no end');
      expect(end.ledger['civ.hostages_recovered']).toEqual({ test_mission: 2 });
    });

    it('one who never reached the zone is not counted', () => {
      // The third shelters far from the soldier (beyond the shepherd's four tiles), alive, outside the refuge zone.
      const m = base(
        [
          { unit: 'm_civ', count: 2, at: [12, 6] },
          { unit: 'm_civ', count: 1, at: [26, 10] },
        ],
        [hold, out({})]
      );
      expect(ledgerOf(m)).toEqual({ test_mission: 2 });
    });

    it('an evacuation that failed writes nothing, and keeps what an earlier try wrote', () => {
      const m = base([{ unit: 'm_civ', count: 3, at: [12, 6] }], [hold, out({ count: 4, seconds: 50 })]);
      expect(ledgerOf(m)).toEqual({ test_mission: 0 });
      expect(ledgerOf(m, { ...REFUGE, ledger: { 'civ.hostages_recovered': { test_mission: 2 } } } as typeof REFUGE)).toEqual({ test_mission: 2 });
    });

    it('a list of groups counts the people of every group in it', () => {
      const m = base(
        [
          { unit: 'm_civ', count: 2, at: [12, 6], group: 'a' },
          { unit: 'm_civ', count: 2, at: [12, 7], group: 'b' },
        ],
        [hold, out({ group: ['a', 'b'], count: 2 })]
      );
      expect(ledgerOf(m)).toEqual({ test_mission: 4 });
    });

    it('a flagged evacuation beside an unflagged one counts only its own people', () => {
      const m = base(
        [
          { unit: 'm_civ', count: 2, at: [12, 6], group: 'held' },
          { unit: 'm_civ', count: 3, at: [12, 7], group: 'residents' },
        ],
        [hold, out({ group: 'held' }), out({ id: 'residents_out', hostages: false, group: 'residents', count: 3 })]
      );
      expect(ledgerOf(m)).toEqual({ test_mission: 2 });
    });
  });

  // Reuses the zone origin the 'capture: clear the zone, hold it, win' test above
  // (line 372) uses for its own zone -- an open tile of baseMission's 28x12 map.
  const ZONE_X = 19;
  const ZONE_Y = 3;

  it('a survivor with no kill and no part in any objective earns no stripe', () => {
    // Two squads; the enemy is out of reach, so nobody kills; a survive primary completes.
    // Alive at a survive_until completion counts as contributing, so BOTH earn. Then the
    // negative: a hold_for zone one squad never enters.
    const w = makeWorld(
      baseMission({
        starting_force: [
          { unit: 'm_squad', count: 1, at: [3, 5] },
          { unit: 'm_squad', count: 1, at: [3, 6] },
        ],
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 2 }],
        ledger: { requires: [], produces: ['roster.surviving_units'] },
      })
    );
    const { mission } = w.step(4 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    const roster = end.ledger['roster.surviving_units'] as LedgerRosterEntry[];
    expect(roster.map((r) => r.veterancy)).toEqual([1, 1]);
  });

  it('holding the zone earns the stripe; standing elsewhere does not', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [
          { unit: 'm_squad', count: 1, at: [ZONE_X, ZONE_Y] },
          { unit: 'm_squad', count: 1, at: [3, 6] },
        ],
        objectives: [{ id: 'take', type: 'hold_for', primary: true, target: 'hold_zone', seconds: 2 }],
        ledger: { requires: [], produces: ['roster.surviving_units'] },
      }),
      { zones: { hold_zone: [ZONE_X, ZONE_Y, 2, 2] } }
    );
    const { mission } = w.step(6 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    const roster = end.ledger['roster.surviving_units'] as LedgerRosterEntry[];
    expect(roster.map((r) => r.veterancy)).toEqual([1, 0]);
  });

  it('the observer that identified the located unit earns the stripe', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [7, 5], tag: 'post' }] },
        objectives: [{ id: 'see', type: 'locate', primary: true, target: 'post' }],
        ledger: { requires: [], produces: ['roster.surviving_units'] },
      })
    );
    const { mission } = w.step(20 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    const roster = end.ledger['roster.surviving_units'] as LedgerRosterEntry[];
    expect(roster[0]?.veterancy).toBe(1);
  });

  it('the observer earns the stripe for a count-based locate too (no target tag)', () => {
    // Same shape as the tagged test above, but the objective names no target --
    // the count-based branch (d.target undefined) reads [...this.identified]
    // instead of a tag's own id list.
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [7, 5] }] },
        objectives: [{ id: 'see', type: 'locate', primary: true, count: 1 }],
        ledger: { requires: [], produces: ['roster.surviving_units'] },
      })
    );
    const { mission } = w.step(20 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    const roster = end.ledger['roster.surviving_units'] as LedgerRosterEntry[];
    expect(roster[0]?.veterancy).toBe(1);
  });

  it('a collapse credits its route-finder, and only for its OWN snapshotted route (R2)', () => {
    // Modelled on 'a mark_tunnel unit finds a spoilless route, and the charge it
    // enables completes a collapse objective' (mission.test.ts, 'the authored
    // chain' describe): same tn_pre route, same district zone, same marker/
    // charger fixtures and positions. Built directly (not through makeWorld)
    // because it needs sim.addTunnel before the runtime exists, exactly as
    // that test does.
    //
    // Four player units: the finder of tn_pre (credited -- it is the route
    // THIS objective brings down); the charger that collapses tn_pre (gets its
    // own kill credit for the buried garrison, unrelated to this assertion);
    // a second mark_tunnel unit that finds tn_other, a route well outside the
    // collapse zone (R2: found a route, but not the objective's own -- not
    // credited); and a bystander that finds nor collapses nothing at all (not
    // credited). tn_other is shifted 22 rows south of tn_pre, and its finder
    // likewise -- both markers have an 8-tile sight radius, and "first hit
    // wins" on the lower entity id, so if the tn_pre finder (spawned first)
    // could also see tn_other, IT would silently steal credit as tn_other's
    // finder and the R2 assertion below would test nothing.
    const sim = new Sim({ seed: 7, width: 26, height: 30, capacity: 16 });
    const types = new Map<string, number>();
    for (const t of [AMBUSHER, M_MARKER, M_CHARGER, SQUAD]) types.set(t.id, sim.addUnitType(t));
    const route: TunnelRouteJson = {
      id: 'tn_pre',
      points: [[3, 3], [12, 3]],
      dig_tiles_per_s: 1,
      pre_dug: true, // finished before the mission began: never any spoil
    };
    const otherRoute: TunnelRouteJson = {
      id: 'tn_other',
      points: [[3, 25], [12, 25]],
      dig_tiles_per_s: 1,
      pre_dug: true,
    };
    sim.addTunnel(route);
    sim.addTunnel(otherRoute);
    const mission: MissionJson = {
      id: 'chain_mark_r2',
      map: { file: 'none' },
      ledger: { requires: [], produces: ['roster.surviving_units'] },
      starting_force: [
        { unit: M_MARKER.id, count: 1, at: [7, 7] }, // finds tn_pre
        { unit: M_CHARGER.id, count: 1, at: [6, 5] }, // brings tn_pre down
        { unit: M_MARKER.id, count: 1, at: [7, 29] }, // finds tn_other -- outside the zone
        { unit: SQUAD.id, count: 1, at: [20, 14] }, // neither finds nor collapses anything
      ],
      objectives: [{ id: 'seal', type: 'collapse', primary: true, target: 'district', seconds: 120 }],
      enemy: { garrison: [{ unit: AMBUSHER.id, count: 1, at: [3, 3], in_tunnel: 'tn_pre' }] },
    };
    const rt = new MissionRuntime(sim, mission, {
      typeIdOf: (u) => {
        const t = types.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: {},
      zones: { district: [2, 2, 4, 4] }, // holds tn_pre's mouth at (3,3); tn_other's mouth (3,25) is outside it
      tunnels: [route, otherRoute],
    });
    rt.start();
    // Spawn order is placement order.
    const [finder, charger, otherFinder, bystander] = [0, 1, 2, 3];
    // Unlike the test this is modelled on, real sim events are fed to rt.step
    // here (not `[]`): the contribution bookkeeping this test exercises is
    // digested from events, where objective-status/tnAlive (all that test
    // checked) live on the sim itself and update regardless.
    rt.step(sim.tick());
    expect(sim.tunnelContactLevel(0, 0)).toBe(2); // tn_pre found
    expect(sim.tunnelContactLevel(0, 1)).toBe(2); // tn_other found too, by the OTHER marker
    sim.queueCommand({ kind: 'chargeTunnel', ids: [charger], tunnel: 0 });
    let end: MissionEvent | undefined;
    for (let t = 0; t < 200 && !end; t++) {
      const out = rt.step(sim.tick());
      end = out.find((e) => e.kind === 'missionEnd');
    }
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    expect(end.result).toBe('victory');
    const roster = end.ledger['roster.surviving_units'] as LedgerRosterEntry[];
    expect(roster[finder]?.veterancy).toBe(1); // the finder of the route THIS objective brought down
    expect(roster[otherFinder]?.veterancy).toBe(0); // found a route, but not this objective's (R2 scoping)
    expect(roster[bystander]?.veterancy).toBe(0); // neither found nor collapsed anything
  });
});

describe('veterancy has combat meaning', () => {
  it('veterans shoot with better effective accuracy', () => {
    const shots = (vet: number): number => {
      const sim = new Sim({ seed: 5, width: 24, height: 8, capacity: 8 });
      const squad = sim.addUnitType(SQUAD);
      const dummy = sim.addUnitType(RUNNER);
      sim.spawn(squad, 0, fx.from(3.5), fx.from(4.5), 0, vet);
      sim.spawn(dummy, 1, fx.from(7.5), fx.from(4.5));
      for (let t = 0; t < 20 * TICKS_PER_SECOND; t++) {
        for (const e of sim.tick()) {
          if (e.kind === 'fire' && e.shooter === 0) return e.breakdown.accuracy;
        }
      }
      throw new Error('never fired');
    };
    const rookie = shots(0);
    const veteran = shots(3);
    expect(veteran).toBeGreaterThan(rookie);
  });
});

const CIVILIANS: UnitTypeJson = {
  id: 'm_civ',
  hull: { hp: 200, armor: { front: 0, side: 0, rear: 0 }, suppression_resistance: 0.15 },
  mobility: { speed_tiles_s: 0.8 },
  sensors: { optics: 0.5, sight_tiles: 4, signature: 0.7, firing_signature_mult: 1.0 },
};

/** A civilian who can ride. `CIVILIANS` cannot: it declares no `role` and no
 *  `can_embark`, so `canEmbark` falls to `FOOT_ROLES.has('')` = false. Added
 *  as its OWN type rather than by giving CIVILIANS `can_embark`, for the
 *  reason CARRIER states about editing shared fixtures -- every existing
 *  civilian test would start boarding things. */
const CIV_RIDER: UnitTypeJson = {
  ...CIVILIANS,
  id: 'm_civ_rider',
  hull: { ...CIVILIANS.hull, can_embark: true },
};

const MORTAR: UnitTypeJson = {
  id: 'm_mortar',
  hull: { hp: 350, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.65 },
  sensors: { optics: 0.9, sight_tiles: 7, signature: 0.6 },
  weapons: [
    {
      id: 'tube',
      type: 'mortar',
      range_tiles: 18,
      effective_range_tiles: 14,
      accuracy: 0.5,
      penetration: 30,
      damage: 180,
      splash_tiles: 1.8,
      suppression: 90,
      rof_per_min: 4,
      min_range_tiles: 4,
      collateral_risk: 0.7,
    },
  ],
};

/** E3 (GH-709): the staged `spg_cluster`'s `dpicm_155`, with its bomblets. */
const CLUSTER: UnitTypeJson = {
  ...MORTAR,
  id: 'm_cluster',
  weapons: [
    {
      id: 'dpicm',
      type: 'mortar',
      range_tiles: 24,
      effective_range_tiles: 18,
      accuracy: 0.45,
      penetration: 20,
      damage: 120,
      splash_tiles: 1.2,
      suppression: 160,
      rof_per_min: 2,
      min_range_tiles: 6,
      collateral_risk: 0.95,
      submunitions: { count: 12, scatter_tiles: 2.5, damage: 90, splash_tiles: 0.8, suppression: 60 },
    },
  ],
};

describe('civilians and ROE (GDD §6)', () => {
  function civWorld(partial: Partial<MissionJson>, ctx?: Partial<MissionContext>): World {
    const sim = new Sim({ seed: 11, width: 28, height: 12, capacity: 32 });
    const ids = new Map<string, number>();
    for (const t of [SQUAD, AMBUSHER, RUNNER, TANK, CIVILIANS, MORTAR, CARRIER, CIV_RIDER, CLUSTER])
      ids.set(t.id, sim.addUnitType(t));
    const runtime = new MissionRuntime(sim, baseMission(partial), {
      typeIdOf: (u) => {
        const t = ids.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: { refuge: [2, 10] },
      zones: { clinic: [20, 2, 4, 4] },
      ...ctx,
    });
    runtime.start();
    return {
      sim,
      runtime,
      step: (ticks: number) => {
        const out: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
        for (let i = 0; i < ticks; i++) {
          const se = sim.tick();
          out.sim.push(...se);
          out.mission.push(...runtime.step(se));
        }
        return out;
      },
    };
  }

  it('civilians are never targeted by either side', () => {
    const w = civWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [6, 5] }],
      enemy: { garrison: [{ unit: 'm_squad', count: 1, at: [12, 5], facing_deg: 180 }] },
      civilians: { groups: [{ unit: 'm_civ', count: 1, at: [10, 5] }] },
    });
    const civ = 2;
    expect(w.sim.state.side[civ]).toBe(2);
    const { sim: events } = w.step(30 * TICKS_PER_SECOND);
    expect(events.some((e) => e.kind === 'fire')).toBe(true); // combatants fight
    expect(events.some((e) => e.kind === 'fire' && e.target === civ)).toBe(false);
  });

  it('spooked civilians flee to the refuge', () => {
    const w = civWorld({
      starting_force: [{ unit: 'm_squad', count: 2, at: [4, 5] }],
      enemy: { garrison: [{ unit: 'm_squad', count: 1, at: [13, 5], facing_deg: 180 }] },
      civilians: { groups: [{ unit: 'm_civ', count: 1, at: [12, 6] }], refuge: 'refuge' },
    });
    const civ = 3;
    const startDist = Math.hypot(
      fx.toNumber(w.sim.state.posX[civ]) - 2.5,
      fx.toNumber(w.sim.state.posY[civ]) - 10.5
    );
    // The assault goes in past the civilians; strays land around them.
    w.sim.queueCommand({ kind: 'attackMove', ids: [0, 1], x: fx.from(13.0), y: fx.from(5.0) });
    w.step(45 * TICKS_PER_SECOND);
    expect(w.sim.state.alive[civ]).toBe(1);
    const endDist = Math.hypot(
      fx.toNumber(w.sim.state.posX[civ]) - 2.5,
      fx.toNumber(w.sim.state.posY[civ]) - 10.5
    );
    expect(endDist).toBeLessThan(startDist - 2); // clearly moved toward the refuge
  });

  it('player-caused civilian deaths deduct; enemy-caused do not', () => {
    const mission: Partial<MissionJson> = {
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
      enemy: { garrison: [{ unit: 'm_squad', count: 1, at: [24, 9], facing_deg: 180 }] },
      civilians: { groups: [{ unit: 'm_civ', count: 2, at: [10, 9] }] },
      roe: { enabled: true, civilian_casualty_penalty: 8 },
    };
    const w = civWorld(mission);
    const civA = 2;
    const civB = 3;
    // Player kills one civilian, the enemy kills the other.
    const byPlayer: SimEvent = { kind: 'destroyed', tick: 1, entity: civA, by: 0 };
    const byEnemy: SimEvent = { kind: 'destroyed', tick: 1, entity: civB, by: 1 };
    const out = [...w.runtime.step([byPlayer]), ...w.runtime.step([byEnemy])];
    const roeEvents = out.filter((e) => e.kind === 'roe');
    expect(roeEvents.length).toBe(1);
    if (roeEvents[0].kind === 'roe') {
      expect(roeEvents[0].penalty).toBe(8);
      expect(roeEvents[0].score).toBe(92);
    }
    expect(w.runtime.roeScore).toBe(92);
  });

  it('ordnance landing in a flagged zone deducts; rifle strays do not', () => {
    const w = civWorld({
      starting_force: [
        { unit: 'm_mortar', count: 1, at: [3, 5] },
        { unit: 'm_squad', count: 1, at: [3, 7] },
      ],
      roe: { enabled: true, flagged_structure_penalty: 5, flagged_zones: ['clinic'] },
    });
    const shellInside: SimEvent = { kind: 'nearMiss', tick: 1, shooter: 0, weaponId: 'tube', x: fx.from(21.5), y: fx.from(3.5) };
    const shellOutside: SimEvent = { kind: 'nearMiss', tick: 1, shooter: 0, weaponId: 'tube', x: fx.from(10.5), y: fx.from(3.5) };
    const rifleInside: SimEvent = { kind: 'nearMiss', tick: 1, shooter: 1, weaponId: 'rifles', x: fx.from(21.5), y: fx.from(3.5) };
    const out = [
      ...w.runtime.step([shellInside]),
      ...w.runtime.step([shellOutside]),
      ...w.runtime.step([rifleInside]),
      // A second shell in the same incident window: cooldown absorbs it.
      ...w.runtime.step([shellInside]),
    ];
    const roeEvents = out.filter((e) => e.kind === 'roe');
    expect(roeEvents.length).toBe(1);
    expect(w.runtime.roeScore).toBe(95);
  });

  it('heavy ordnance fired danger-close to civilians deducts', () => {
    const w = civWorld({
      starting_force: [{ unit: 'm_mortar', count: 1, at: [3, 5] }],
      enemy: { garrison: [{ unit: 'm_squad', count: 1, at: [20, 5], facing_deg: 180 }] },
      civilians: { groups: [{ unit: 'm_civ', count: 1, at: [21, 5] }] },
      roe: { enabled: true, disproportionate_ordnance_penalty: 3 },
    });
    const fire: SimEvent = {
      kind: 'fire',
      tick: 1,
      shooter: 0,
      target: 1,
      weaponId: 'tube',
      pHit: 1000,
      roll: 1,
      willHit: false,
      breakdown: { accuracy: 1, rangeFalloff: 1, coverMod: 1, motionMod: 1, stanceMod: 1, suppressionMod: 1 },
    };
    const out = w.runtime.step([fire]);
    const roeEvents = out.filter((e) => e.kind === 'roe');
    expect(roeEvents.length).toBe(1);
    expect(w.runtime.roeScore).toBe(97);
  });

  // E3, lead ruling Q6 (22 Oct): a cluster round is judged where its bomblets
  // land -- the zone per bomblet under the shared cooldown, danger-close once
  // per round at twice the penalty -- and never at its aimpoint.
  describe('a cluster round (E3, Q6)', () => {
    const MISSION: Partial<MissionJson> = {
      starting_force: [{ unit: 'm_cluster', count: 1, at: [3, 5] }],
      enemy: { garrison: [{ unit: 'm_squad', count: 1, at: [12, 9], facing_deg: 180 }] },
      civilians: { groups: [{ unit: 'm_civ', count: 1, at: [12, 6] }] },
      roe: {
        enabled: true,
        flagged_zones: ['clinic'],
        flagged_structure_penalty: 5,
        disproportionate_ordnance_penalty: 3,
      },
    };
    /** One round of 12: `near` bomblets on the civilian at (12.5, 6.5), `inZone`
     *  in the clinic [20, 2, 4, 4], the rest in open ground far from both. */
    function round(tick: number, near: number, inZone: number, by = 0): SimEvent[] {
      const out: SimEvent[] = [];
      for (let k = 0; k < 12; k++) {
        let x = fx.from(6.5);
        let y = fx.from(10.5);
        if (k < near) {
          x = fx.from(12.5);
          y = fx.from(7.5);
        } else if (k < near + inZone) {
          x = fx.from(21.5);
          y = fx.from(3.5);
        }
        out.push({ kind: 'submunition', tick, by, weaponId: 'dpicm', x, y, index: k, count: 12 });
      }
      return out;
    }
    const roeOf = (out: MissionEvent[]) => out.filter((e) => e.kind === 'roe');

    it('charges danger-close once a round, at twice the penalty, however many bomblets land near', () => {
      const w = civWorld(MISSION);
      const out = w.runtime.step(round(1, 5, 0));
      const roe = roeOf(out);
      expect(roe).toHaveLength(1);
      expect(roe[0].kind === 'roe' && roe[0].penalty).toBe(6);
      expect(w.runtime.roeScore).toBe(94);
    });

    it('charges a second round again: the once is per round, not per tick or per shooter', () => {
      const w = civWorld(MISSION);
      w.runtime.step([...round(1, 2, 0), ...round(1, 1, 0)]);
      expect(w.runtime.roeScore).toBe(88);
    });

    it('charges a flagged zone per bomblet under the shared cooldown: once per round', () => {
      const w = civWorld(MISSION);
      const out = w.runtime.step(round(1, 0, 4));
      expect(roeOf(out)).toHaveLength(1);
      expect(w.runtime.roeScore).toBe(95);
      // A plain near miss in the same window is the same incident.
      w.runtime.step([{ kind: 'nearMiss', tick: 2, shooter: 0, weaponId: 'dpicm', x: fx.from(21.5), y: fx.from(3.5) }]);
      expect(w.runtime.roeScore).toBe(95);
    });

    it('charges nothing for bomblets that land in open ground', () => {
      const w = civWorld(MISSION);
      expect(roeOf(w.runtime.step(round(1, 0, 0)))).toHaveLength(0);
      expect(w.runtime.roeScore).toBe(100);
    });

    it('does not judge the aimpoint: a cluster fire beside a civilian charges nothing by itself', () => {
      const w = civWorld(MISSION);
      const fire: SimEvent = {
        kind: 'fire',
        tick: 1,
        shooter: 0,
        target: 1,
        weaponId: 'dpicm',
        pHit: 1000,
        roll: 1,
        willHit: false,
        breakdown: { accuracy: 1, rangeFalloff: 1, coverMod: 1, motionMod: 1, stanceMod: 1, suppressionMod: 1 },
      };
      // The civilian at (12.5, 6.5) is 3 tiles from the squad: move it beside the aimpoint.
      w.sim.state.posY[2] = w.sim.state.posY[1];
      expect(roeOf(w.runtime.step([fire]))).toHaveLength(0);
      expect(w.runtime.roeScore).toBe(100);
    });

    it("does not judge the enemy's bomblets", () => {
      // The enemy fields the same gun, so its weapon resolves and only the side test refuses it.
      const w = civWorld({
        ...MISSION,
        enemy: { garrison: [{ unit: 'm_cluster', count: 1, at: [12, 9], facing_deg: 180 }] },
      });
      expect(roeOf(w.runtime.step(round(1, 12, 4, 1)))).toHaveLength(0);
      expect(w.runtime.roeScore).toBe(100);
    });
  });

  it('falling below fail_below loses the mission', () => {
    const w = civWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
      civilians: { groups: [{ unit: 'm_civ', count: 4, at: [10, 9] }] },
      roe: { enabled: true, civilian_casualty_penalty: 30, fail_below: 50 },
      objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
    });
    const out: MissionEvent[] = [];
    out.push(...w.runtime.step([{ kind: 'destroyed', tick: 1, entity: 2, by: 0 }]));
    out.push(...w.runtime.step([{ kind: 'destroyed', tick: 2, entity: 3, by: 0 }]));
    const end = out.find((e) => e.kind === 'missionEnd');
    expect(end?.kind === 'missionEnd' && end.result).toBe('defeat');
    if (end?.kind === 'missionEnd') expect(end.roeRating).toBe(40);
  });

  // GH-279 ruling b: only a mission that declares an `evacuate_before` has a
  // reason to walk a family out, so only such a mission shepherds. The two
  // tests below therefore carry one; without it they test nothing.
  const EVAC_OBJECTIVES: MissionJson['objectives'] = [
    { id: 'evac', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 1, seconds: 900 },
    { id: 'clock', type: 'survive_until', primary: true, seconds: 900 },
  ];

  it('a civilian walks out when a soldier comes within shepherding range', () => {
    const w = civWorld(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [11, 6] }],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [12, 6] }], refuge: 'refuge' },
        objectives: EVAC_OBJECTIVES,
      },
      REFUGE_CTX
    );
    const civ = w.sim.entityCount - 1;
    const startX = w.sim.state.posX[civ];
    w.step(40);
    // Heading for the refuge at [2, 10]: west and south of where it started.
    expect(w.sim.state.posX[civ]).toBeLessThan(startX);
  });

  it('with no evacuation objective, a soldier beside a family does not move it', () => {
    // The same world as the test above with the objectives swapped for a
    // plain clock: nothing here asks for the family to be walked out, so a
    // soldier at one tile moves nobody (GH-279 ruling b).
    const w = civWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [11, 6] }],
      civilians: { groups: [{ unit: 'm_civ', count: 1, at: [12, 6] }], refuge: 'refuge' },
      objectives: [{ id: 'clock', type: 'survive_until', primary: true, seconds: 900 }],
    });
    const civ = w.sim.entityCount - 1;
    const startX = w.sim.state.posX[civ];
    const startY = w.sim.state.posY[civ];
    w.step(40);
    expect(w.sim.state.posX[civ]).toBe(startX);
    expect(w.sim.state.posY[civ]).toBe(startY);
  });

  it('a civilian with no soldier near it stays put', () => {
    const w = civWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [2, 2] }],
      civilians: { groups: [{ unit: 'm_civ', count: 1, at: [20, 6] }], refuge: 'refuge' },
    });
    const civ = w.sim.entityCount - 1;
    const startX = w.sim.state.posX[civ];
    w.step(40);
    expect(w.sim.state.posX[civ]).toBe(startX);
  });

  it('shepherding is issued once, so a soldier standing there does not re-order every tick', () => {
    const w = civWorld(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [11, 6] }],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [12, 6] }], refuge: 'refuge' },
        objectives: EVAC_OBJECTIVES,
      },
      REFUGE_CTX
    );
    const civ = w.sim.entityCount - 1;
    w.step(120);
    const x1 = w.sim.state.posX[civ];
    w.step(120);
    // Still travelling toward the refuge, not pinned in place by re-issued orders.
    expect(w.sim.state.posX[civ]).toBeLessThan(x1);
  });

  const REFUGE_CTX = { zones: { clinic: [20, 2, 4, 4], refuge_zone: [0, 8, 6, 4] } };

  it('re-orders a civilian whose transport died, instead of stranding it forever', () => {
    // The dead-transport latch. `civFled` is added BEFORE boarding is even
    // attempted, and every later tick skipped a fled civilian outright -- so a
    // civilian set down by a wreck had no order and no way back into
    // stepCivilians. `evacuate_before` then never completed: no error, the
    // objective just hung. Avoidable at the authoring level (escort civilians
    // with something nothing on the roster can kill), but the latch is wrong.
    const w = civWorld(
      {
        starting_force: [
          { unit: 'm_squad', count: 1, at: [11, 6] },
          { unit: 'm_carrier', count: 1, at: [12, 6] },
        ],
        civilians: { groups: [{ unit: 'm_civ_rider', count: 1, at: [12, 6] }], refuge: 'refuge' },
        objectives: [
          { id: 'evac', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 1, seconds: 900 },
          { id: 'clock', type: 'survive_until', primary: true, seconds: 900 },
        ],
      },
      REFUGE_CTX
    );
    const civ = w.sim.entityCount - 1;
    // Let it board, then kill the carrier out from under it mid-run.
    w.step(40);
    const carrier = w.sim.state.carriedBy[civ];
    expect(carrier).toBeGreaterThanOrEqual(0);
    w.sim.debugKill(carrier);

    const evs = w.step(900);
    const done = evs.mission.filter(
      (m) => m.kind === 'objective' && m.id === 'evac' && m.status === 'complete'
    );
    expect(done).toHaveLength(1);
  });

  it('re-orders a civilian who stopped 3 tiles short of a 1x1 refuge zone, instead of stalling', () => {
    // The stall `CivilianFlight.step` had: it treated "within 4 tiles of the refuge" as arrived, so
    // a porter stopped outside a narrow zone (pinned against a wall, in the field) was never
    // ordered again and the evacuation hung. The zone here is the refuge tile alone.
    const w = civWorld(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [6, 10] }],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [5, 10] }], refuge: 'refuge' },
        objectives: [
          { id: 'evac', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 1, seconds: 900 },
          { id: 'clock', type: 'survive_until', primary: true, seconds: 900 },
        ],
      },
      { zones: { refuge_zone: [2, 10, 1, 1] } }
    );
    const civ = 1;
    w.step(2); // the soldier is beside her: she breaks for the refuge
    w.sim.queueCommand({ kind: 'halt', ids: [civ] });
    w.step(2);
    expect(w.sim.state.moving[civ]).toBe(1); // re-ordered the tick she stopped
    const evs = w.step(600);
    expect(evs.mission.filter((m) => m.kind === 'evacuated')).toHaveLength(1);
  });

  it('counts civilians who reach the refuge zone and completes at the count', () => {
    const w = civWorld(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [11, 6] }],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [12, 6] }], refuge: 'refuge' },
        objectives: [
          { id: 'evac', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 1, seconds: 600 },
          { id: 'clock', type: 'survive_until', primary: true, seconds: 600 },
        ],
      },
      REFUGE_CTX
    );
    const evs = w.step(600);
    const done = evs.mission.filter((m) => m.kind === 'objective' && m.id === 'evac' && m.status === 'complete');
    expect(done).toHaveLength(1);
  });

  // `alive = 0` is the ONLY thing an evacuation leaves behind, and it is the
  // identical mark a casualty leaves. Everything outside the sim that draws a
  // civilian therefore had no way to tell a rescue from a killing -- the
  // renderer put a woman the player had just walked to safety into the crawl
  // pose and faded her, exactly like a corpse. These three pin the event that
  // distinguishes them: the runtime already knows, and now says so on the way
  // out (invariant 4 -- events out, never the renderer inferring it).
  function evacWorld(): World {
    return civWorld(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [11, 6] }],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [12, 6] }], refuge: 'refuge' },
        objectives: [
          { id: 'evac', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 1, seconds: 600 },
          { id: 'clock', type: 'survive_until', primary: true, seconds: 600 },
        ],
      },
      REFUGE_CTX
    );
  }

  it('names the civilian who got out, once, on the tick she is counted', () => {
    const w = evacWorld();
    const civ = 1; // spawn order: the soldier, then the one civilian group
    const evs = w.step(600);
    const out = evs.mission.filter((m) => m.kind === 'evacuated');
    expect(out).toHaveLength(1);
    expect(out[0].kind === 'evacuated' && out[0].entity).toBe(civ);
    // And it is the same moment the count moves -- the event is emitted from
    // the branch that latches her, so the two cannot drift apart.
    const done = evs.mission.find((m) => m.kind === 'objective' && m.id === 'evac' && m.status === 'complete');
    expect(done?.tick).toBe(out[0].tick);
    // The state she leaves behind is indistinguishable from a casualty's.
    // That is the whole reason the event has to exist.
    expect(w.sim.state.alive[civ]).toBe(0);
  });

  it('says nothing for a civilian who is killed, though her state looks the same', () => {
    const w = evacWorld();
    const civ = 1;
    w.step(20);
    w.sim.debugKill(civ);
    const evs = w.step(600);
    expect(w.sim.state.alive[civ]).toBe(0); // identical to the rescue above
    expect(evs.mission.filter((m) => m.kind === 'evacuated')).toHaveLength(0);
  });

  it('marks the evacuation failed when the deadline passes short of the count', () => {
    const w = civWorld(
      {
        // No soldier near the civilian: nobody is coming for them.
        starting_force: [{ unit: 'm_squad', count: 1, at: [24, 2] }],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [20, 6] }], refuge: 'refuge' },
        objectives: [
          { id: 'evac', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 1, seconds: 5 },
          { id: 'clock', type: 'survive_until', primary: true, seconds: 600 },
        ],
      },
      REFUGE_CTX
    );
    const evs = w.step(5 * TICKS_PER_SECOND + 2);
    const failed = evs.mission.filter((m) => m.kind === 'objective' && m.id === 'evac' && m.status === 'failed');
    expect(failed).toHaveLength(1);
    expect(w.runtime.objectiveList.find((o) => o.id === 'evac')?.status).toBe('failed');
  });

  it('a failed secondary evacuation does not lose the mission', () => {
    const w = civWorld(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [24, 2] }],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [20, 6] }], refuge: 'refuge' },
        objectives: [
          { id: 'evac', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 1, seconds: 5 },
          { id: 'clock', type: 'survive_until', primary: true, seconds: 600 },
        ],
      },
      REFUGE_CTX
    );
    w.step(5 * TICKS_PER_SECOND + 2);
    expect(w.runtime.result).toBe('ongoing');
  });

  it('a failed primary evacuation loses the mission outright', () => {
    // Without this, a mission whose primary can fail would soft-lock: victory
    // needs every primary complete, and defeat was wipe-or-ROE only.
    const w = civWorld(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [24, 2] }],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [20, 6] }], refuge: 'refuge' },
        objectives: [
          { id: 'evac', type: 'evacuate_before', primary: true, target: 'refuge_zone', count: 1, seconds: 5 },
        ],
      },
      REFUGE_CTX
    );
    const evs = w.step(5 * TICKS_PER_SECOND + 2);
    const end = evs.mission.find((e) => e.kind === 'missionEnd');
    expect(end?.kind === 'missionEnd' && end.result).toBe('defeat');
    expect(w.runtime.result).toBe('defeat');
  });

  it('a civilian who reached the refuge and then died still counts: arrival is latched', () => {
    // Two civilians, both shepherded at once; the nearer one arrives first,
    // dies, and the objective still completes when the second walks in.
    const w = civWorld(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [11, 6] }],
        civilians: {
          groups: [
            { unit: 'm_civ', count: 1, at: [12, 6] },
            { unit: 'm_civ', count: 1, at: [14, 7] },
          ],
          refuge: 'refuge',
        },
        objectives: [
          { id: 'evac', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 2, seconds: 600 },
          { id: 'clock', type: 'survive_until', primary: true, seconds: 600 },
        ],
      },
      REFUGE_CTX
    );
    const [civA, civB] = [1, 2]; // spawn order: soldier, then the two groups
    const zone = REFUGE_CTX.zones.refuge_zone;
    const inZone = (id: number): boolean => {
      const tx = w.sim.state.posX[id] >> 16;
      const ty = w.sim.state.posY[id] >> 16;
      return tx >= zone[0] && tx < zone[0] + zone[2] && ty >= zone[1] && ty < zone[1] + zone[3];
    };
    // Walk until the nearer civilian is in the zone and the farther is not.
    let ticks = 0;
    while (!(inZone(civA) && !inZone(civB)) && ticks < 3000) {
      w.step(1);
      ticks++;
    }
    expect(inZone(civA)).toBe(true);
    expect(inZone(civB)).toBe(false);
    w.sim.debugKill(civA);
    expect(w.sim.state.alive[civA]).toBe(0);
    // The second arrival must complete the count of two, dead first included.
    const evs = w.step(3000);
    const done = evs.mission.filter((m) => m.kind === 'objective' && m.id === 'evac' && m.status === 'complete');
    expect(done).toHaveLength(1);
  });

  it('victory produces civ.settlements_evacuated when the mission declares it', () => {
    const w = civWorld(
      {
        ledger: {
          requires: [],
          produces: ['civ.settlements_evacuated'],
        },
        starting_force: [{ unit: 'm_squad', count: 1, at: [11, 6] }],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [12, 6] }], refuge: 'refuge' },
        objectives: [
          { id: 'evac', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 1, seconds: 600 },
          { id: 'clock', type: 'survive_until', primary: true, seconds: 40 },
        ],
      },
      REFUGE_CTX
    );
    const evs = w.step(40 * TICKS_PER_SECOND + 2);
    const end = evs.mission.find((e) => e.kind === 'missionEnd');
    expect(end?.kind === 'missionEnd' && end.result).toBe('victory');
    if (end?.kind === 'missionEnd') {
      expect(end.ledger['civ.settlements_evacuated']).toBe(1);
    }
  });

  it('shows the evacuation deadline as a countdown, so an expiring clock is visible', () => {
    const w = civWorld(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [24, 2] }],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [20, 6] }], refuge: 'refuge' },
        objectives: [
          { id: 'evac', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 1, seconds: 60 },
          { id: 'clock', type: 'survive_until', primary: true, seconds: 600 },
        ],
      },
      REFUGE_CTX
    );
    w.step(20);
    const view = w.runtime.objectiveList.find((o) => o.id === 'evac');
    expect(view?.ticksLeft).toBe(60 * TICKS_PER_SECOND - 20);
  });

  it('refuses an evacuate_before whose target is not a zone', () => {
    expect(() =>
      civWorld(
        {
          civilians: { groups: [{ unit: 'm_civ', count: 1, at: [20, 6] }], refuge: 'refuge' },
          objectives: [
            { id: 'evac', type: 'evacuate_before', primary: false, target: 'not_a_zone', count: 1, seconds: 60 },
          ],
        },
        REFUGE_CTX
      )
    ).toThrow(/needs a valid zone/);
  });

  it('refuses an evacuate_before whose refuge marker lies outside the target zone', () => {
    // The default refuge marker (from civWorld's ctx) is [2, 10]; "clinic" is
    // [20, 2, 4, 4], nowhere near it, so nobody sent there could ever land in
    // the objective's zone.
    expect(() =>
      civWorld(
        {
          civilians: { groups: [{ unit: 'm_civ', count: 1, at: [20, 6] }], refuge: 'refuge' },
          objectives: [
            { id: 'evac', type: 'evacuate_before', primary: false, target: 'clinic', count: 1, seconds: 60 },
          ],
        },
        REFUGE_CTX
      )
    ).toThrow(/is outside zone/);
  });

  it('refuses an evacuate_before when the mission declares no refuge for civilians', () => {
    expect(() =>
      civWorld(
        {
          civilians: { groups: [{ unit: 'm_civ', count: 1, at: [20, 6] }] }, // no `refuge` marker set
          objectives: [
            { id: 'evac', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 1, seconds: 60 },
          ],
        },
        REFUGE_CTX
      )
    ).toThrow(/needs civilians\.refuge/);
  });

  // E3 (GH-1438, the civilian drama design §10.2 and §11.3, N32): `evacuate_before.group`. An evacuation scoped to a
  // group counts only that group's people, and its zone collects only them while it is active. Every fixture below
  // stands its civilians straight in `refuge_zone` (x 0..5, y 8..11), so the first evaluation collects them (N44), and
  // keeps the squad at (24, 2), more than four tiles from everyone, so nobody is shepherded unless a test says so.
  describe('E3: group-scoped evacuation', () => {
    const FAR: PlacementJson = { unit: 'm_squad', count: 1, at: [24, 2] };
    const inYard = (group: string, count: number, x = 1): PlacementJson => ({ unit: 'm_civ', count, at: [x, 9], group });
    const away = (group: string): PlacementJson => ({ unit: 'm_civ', count: 1, at: [20, 6], group });
    const evac = (id: string, count: number, extra: Partial<ObjectiveJson> = {}): ObjectiveJson => ({
      id, type: 'evacuate_before', primary: false, target: 'refuge_zone', count, seconds: 600, ...extra,
    });
    const CLOCK: ObjectiveJson = { id: 'clock', type: 'survive_until', primary: true, seconds: 600 };
    const statusOf = (w: World, id: string): string | undefined => w.runtime.objectiveList.find((o) => o.id === id)?.status;
    const evacuatedIds = (evs: MissionEvent[]): number[] => evs.flatMap((e) => (e.kind === 'evacuated' ? [e.entity] : []));

    it('a person of group B evacuating does not advance an objective scoped to A', () => {
      // Spawn order: the squad (0), a's one far away (1), b's two in the yard (2, 3).
      const w = civWorld(
        {
          starting_force: [FAR],
          civilians: { groups: [away('a'), inYard('b', 2)], refuge: 'refuge' },
          objectives: [evac('a_out', 1, { group: 'a' }), evac('b_out', 2, { group: 'b' }), CLOCK],
        },
        REFUGE_CTX
      );
      const evs = w.step(20);
      expect(evacuatedIds(evs.mission)).toEqual([2, 3]);
      expect(statusOf(w, 'b_out')).toBe('complete');
      expect(statusOf(w, 'a_out')).toBe('active');
    });

    it("collects only the scoped group's people: another group standing in the zone stays on the map, uncounted", () => {
      const w = civWorld(
        {
          starting_force: [FAR],
          civilians: { groups: [away('a'), inYard('b', 2)], refuge: 'refuge' },
          objectives: [evac('a_out', 1, { group: 'a' }), CLOCK],
        },
        REFUGE_CTX
      );
      const evs = w.step(20);
      expect(evacuatedIds(evs.mission)).toEqual([]);
      expect([w.sim.state.alive[2], w.sim.state.alive[3]]).toEqual([1, 1]);
      expect(statusOf(w, 'a_out')).toBe('active');
    });

    it('N32: once a scoped objective is complete, a later arrival of its group is not collected, though another evacuation is still counting', () => {
      // a1 (1) stands in the yard and completes `a_out` on the first evaluation. a2 (2) is walked in by the squad
      // beside him after that. `b_out` stays active the whole time (its one person never moves), so the zone is
      // still collecting, for b alone.
      const w = civWorld(
        {
          starting_force: [{ unit: 'm_squad', count: 1, at: [10, 9] }],
          civilians: { groups: [inYard('a', 1), { unit: 'm_civ', count: 1, at: [9, 9], group: 'a' }, away('b')], refuge: 'refuge' },
          objectives: [evac('a_out', 1, { group: 'a' }), evac('b_out', 1, { group: 'b' }), CLOCK],
        },
        REFUGE_CTX
      );
      const first = w.step(2);
      expect(evacuatedIds(first.mission)).toEqual([1]);
      expect(statusOf(w, 'a_out')).toBe('complete');
      const zone = REFUGE_CTX.zones.refuge_zone;
      const inZone = (id: number): boolean => {
        const tx = w.sim.state.posX[id] >> 16;
        const ty = w.sim.state.posY[id] >> 16;
        return tx >= zone[0] && tx < zone[0] + zone[2] && ty >= zone[1] && ty < zone[1] + zone[3];
      };
      let later: MissionEvent[] = [];
      for (let t = 0; t < 3000 && !inZone(2); t++) later = later.concat(w.step(1).mission);
      expect(inZone(2)).toBe(true);
      later = later.concat(w.step(40).mission);
      expect(evacuatedIds(later)).toEqual([]);
      expect(w.sim.state.alive[2]).toBe(1);
      expect(statusOf(w, 'b_out')).toBe('active');
    });

    it('an array scope counts every group it names', () => {
      const w = civWorld(
        {
          starting_force: [FAR],
          civilians: { groups: [inYard('a', 1), inYard('b', 2, 3)], refuge: 'refuge' },
          objectives: [evac('both', 3, { group: ['a', 'b'] }), CLOCK],
        },
        REFUGE_CTX
      );
      const evs = w.step(20);
      expect(evacuatedIds(evs.mission)).toEqual([1, 2, 3]);
      expect(statusOf(w, 'both')).toBe('complete');
    });

    it('an unscoped objective still counts everyone, beside a scoped one', () => {
      const w = civWorld(
        {
          starting_force: [FAR],
          civilians: { groups: [inYard('a', 1), inYard('b', 2, 3)], refuge: 'refuge' },
          objectives: [evac('all', 3), evac('a_out', 1, { group: 'a' }), CLOCK],
        },
        REFUGE_CTX
      );
      w.step(20);
      expect(statusOf(w, 'all')).toBe('complete');
      expect(statusOf(w, 'a_out')).toBe('complete');
    });

    it("never collects a soldier whose placement shares a civilian group's name", () => {
      // The squad (0) stands in the yard under the name `a`; so does a's civilian (1).
      const w = civWorld(
        {
          starting_force: [FAR, { unit: 'm_squad', count: 1, at: [4, 9], group: 'a' }],
          civilians: { groups: [inYard('a', 1)], refuge: 'refuge' },
          objectives: [evac('a_out', 1, { group: 'a' }), CLOCK],
        },
        REFUGE_CTX
      );
      const evs = w.step(20);
      expect(evacuatedIds(evs.mission)).toEqual([2]);
      expect(w.sim.state.alive[1]).toBe(1);
    });

    it("civ.settlements_evacuated counts the primary evacuations' groups when every primary evacuation is scoped", () => {
      const w = civWorld(
        {
          ledger: { requires: [], produces: ['civ.settlements_evacuated'] },
          starting_force: [FAR],
          civilians: { groups: [inYard('a', 1), inYard('b', 2, 3)], refuge: 'refuge' },
          objectives: [evac('a_out', 1, { group: 'a', primary: true }), evac('b_out', 2, { group: 'b' }), { ...CLOCK, seconds: 10 }],
        },
        REFUGE_CTX
      );
      const evs = w.step(10 * TICKS_PER_SECOND + 2);
      expect(evacuatedIds(evs.mission)).toEqual([1, 2, 3]);
      const end = evs.mission.find((e) => e.kind === 'missionEnd');
      expect(end?.kind === 'missionEnd' && end.result).toBe('victory');
      expect(end?.kind === 'missionEnd' && end.ledger['civ.settlements_evacuated']).toBe(1);
    });

    it('civ.settlements_evacuated keeps the whole count when a primary evacuation is unscoped', () => {
      const w = civWorld(
        {
          ledger: { requires: [], produces: ['civ.settlements_evacuated'] },
          starting_force: [FAR],
          civilians: { groups: [inYard('a', 1), inYard('b', 2, 3)], refuge: 'refuge' },
          objectives: [evac('all', 1, { primary: true }), evac('b_out', 2, { group: 'b' }), { ...CLOCK, seconds: 10 }],
        },
        REFUGE_CTX
      );
      const evs = w.step(10 * TICKS_PER_SECOND + 2);
      const end = evs.mission.find((e) => e.kind === 'missionEnd');
      expect(end?.kind === 'missionEnd' && end.result).toBe('victory');
      expect(end?.kind === 'missionEnd' && end.ledger['civ.settlements_evacuated']).toBe(3);
    });

    it('refuses at start() a group no civilian placement declares', () => {
      const m = (group: string, force: PlacementJson[] = [FAR]): Partial<MissionJson> => ({
        starting_force: force,
        civilians: { groups: [inYard('a', 1)], refuge: 'refuge' },
        objectives: [evac('x_out', 1, { group: ['a', group] }), CLOCK],
      });
      expect(() => civWorld(m('nobody'), REFUGE_CTX)).toThrow(/evacuate_before "x_out" names group "nobody", which no civilian placement declares/);
      // A name only a soldier carries is no civilian group either.
      expect(() => civWorld(m('troop', [FAR, { unit: 'm_squad', count: 1, at: [20, 9], group: 'troop' }]), REFUGE_CTX)).toThrow(
        /names group "troop", which no civilian placement declares/
      );
      expect(() => civWorld(m('a'), REFUGE_CTX)).not.toThrow();
    });

    it('refuses a group on any type but evacuate_before, and an empty one', () => {
      expect(() =>
        civWorld({ starting_force: [FAR], objectives: [{ ...CLOCK, group: 'a' }] }, REFUGE_CTX)
      ).toThrow(/objective "clock" is a survive_until, which takes no group \(only evacuate_before does\)/);
      expect(() =>
        civWorld(
          { starting_force: [FAR], civilians: { groups: [inYard('a', 1)], refuge: 'refuge' }, objectives: [evac('e', 1, { group: [] }), CLOCK] },
          REFUGE_CTX
        )
      ).toThrow(/evacuate_before "e" needs a group of one or more non-empty names/);
      expect(() =>
        civWorld(
          { starting_force: [FAR], civilians: { groups: [inYard('a', 1)], refuge: 'refuge' }, objectives: [evac('e', 1, { group: '' }), CLOCK] },
          REFUGE_CTX
        )
      ).toThrow(/evacuate_before "e" needs a group of one or more non-empty names/);
    });
  });

  describe('defeatCause', () => {
    function ongoingRuntime(): World {
      // Copied from 'objectives and mission end' > 'capture: clear the zone,
      // hold it, win' setup, read before its objective completes.
      return makeWorld(
        baseMission({
          starting_force: [{ unit: 'm_squad', count: 2, at: [3, 5] }],
          enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [21, 5], facing_deg: 180 }] },
          objectives: [{ id: 'take', type: 'capture', primary: true, target: 'obj', seconds: 3 }],
        }),
        { zones: { obj: [19, 3, 5, 5] } }
      );
    }

    function wonRuntime(): World {
      // The existing 'capture: clear the zone, hold it, win' fixture, stepped
      // to its own victory.
      const w = makeWorld(
        baseMission({
          starting_force: [{ unit: 'm_squad', count: 2, at: [3, 5] }],
          enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [21, 5], facing_deg: 180 }] },
          objectives: [{ id: 'take', type: 'capture', primary: true, target: 'obj', seconds: 3 }],
        }),
        { zones: { obj: [19, 3, 5, 5] } }
      );
      w.sim.queueCommand({ kind: 'attackMove', ids: [0, 1], x: fx.from(21.5), y: fx.from(5.5) });
      w.step(90 * TICKS_PER_SECOND);
      return w;
    }

    function failedEvacuationRuntime(): World {
      // The existing 'a failed primary evacuation loses the mission outright' fixture.
      const w = civWorld(
        {
          starting_force: [{ unit: 'm_squad', count: 1, at: [24, 2] }],
          civilians: { groups: [{ unit: 'm_civ', count: 1, at: [20, 6] }], refuge: 'refuge' },
          objectives: [
            { id: 'evac', type: 'evacuate_before', primary: true, target: 'refuge_zone', count: 1, seconds: 5 },
          ],
        },
        REFUGE_CTX
      );
      w.step(5 * TICKS_PER_SECOND + 2);
      return w;
    }

    function roeCollapsedRuntime(): World {
      // The existing 'falling below fail_below loses the mission' fixture.
      const w = civWorld({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        civilians: { groups: [{ unit: 'm_civ', count: 4, at: [10, 9] }] },
        roe: { enabled: true, civilian_casualty_penalty: 30, fail_below: 50 },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      });
      w.runtime.step([{ kind: 'destroyed', tick: 1, entity: 2, by: 0 }]);
      w.runtime.step([{ kind: 'destroyed', tick: 2, entity: 3, by: 0 }]);
      return w;
    }

    function wipedRuntime(): World {
      const w = makeWorld(
        baseMission({
          starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
          enemy: { garrison: [{ unit: 'm_tank', count: 1, at: [24, 5] }] },
        })
      );
      w.sim.debugKill(0);
      w.step(1);
      return w;
    }

    it('is undefined while the mission is ongoing', () => {
      const w = ongoingRuntime();
      expect(w.runtime.result).toBe('ongoing');
      expect(w.runtime.defeatCause).toBeUndefined();
    });

    it('is undefined after a victory', () => {
      const w = wonRuntime();
      expect(w.runtime.result).toBe('victory');
      expect(w.runtime.defeatCause).toBeUndefined();
    });

    it('names the failed primary objective', () => {
      const w = failedEvacuationRuntime();
      expect(w.runtime.result).toBe('defeat');
      expect(w.runtime.defeatCause).toEqual({ objective: 'evac' });
    });

    it('reports an ROE collapse', () => {
      const w = roeCollapsedRuntime();
      expect(w.runtime.result).toBe('defeat');
      expect(w.runtime.defeatCause).toBe('roe_collapse');
    });

    it('reports a wiped force ahead of anything else', () => {
      const w = wipedRuntime();
      expect(w.runtime.result).toBe('defeat');
      expect(w.runtime.defeatCause).toBe('force_destroyed');
    });
  });

  describe('time limit (#540)', () => {
    const LIMIT_S = 10;
    /** A capture nobody is standing on and no enemy at all: the one primary stays open forever,
     *  which is exactly the stall the limit exists for. */
    const stalled = (over: Partial<MissionJson> = {}): World =>
      makeWorld(
        baseMission({
          starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
          objectives: [{ id: 'take', type: 'capture', primary: true, target: 'obj', seconds: 3 }],
          time_limit_s: LIMIT_S,
          ...over,
        }),
        { zones: { obj: [19, 3, 5, 5] } }
      );

    it('ends a stalled mission as a defeat, cause withdrawn, on the limit tick', () => {
      const w = stalled();
      w.step(LIMIT_S * TICKS_PER_SECOND - 1);
      expect(w.runtime.result).toBe('ongoing');
      const { mission } = w.step(1);
      expect(mission.find((e) => e.kind === 'missionEnd')).toMatchObject({
        kind: 'missionEnd',
        tick: LIMIT_S * TICKS_PER_SECOND,
        result: 'defeat',
      });
      expect(w.runtime.defeatCause).toBe('withdrawn');
      // The limit ends the mission; it does not fail the objective.
      expect(w.runtime.objectiveList.find((o) => o.id === 'take')?.status).toBe('active');
    });

    it('never ends a mission that declares no limit', () => {
      const w = stalled({ time_limit_s: undefined });
      w.step(3 * LIMIT_S * TICKS_PER_SECOND);
      expect(w.runtime.result).toBe('ongoing');
      expect(w.runtime.timeLimitTicksLeft).toBeUndefined();
    });

    it('a primary completing on the limit tick wins', () => {
      const w = stalled({ objectives: [{ id: 'clock', type: 'survive_until', primary: true, seconds: LIMIT_S }] });
      w.step(LIMIT_S * TICKS_PER_SECOND);
      expect(w.runtime.result).toBe('victory');
      expect(w.runtime.defeatCause).toBeUndefined();
    });

    it('a primary failing on the limit tick keeps its own cause', () => {
      // The existing 'a failed primary evacuation loses the mission outright' fixture, limit = deadline.
      const w = civWorld(
        {
          starting_force: [{ unit: 'm_squad', count: 1, at: [24, 2] }],
          civilians: { groups: [{ unit: 'm_civ', count: 1, at: [20, 6] }], refuge: 'refuge' },
          objectives: [
            { id: 'evac', type: 'evacuate_before', primary: true, target: 'refuge_zone', count: 1, seconds: 5 },
          ],
          time_limit_s: 5,
        },
        REFUGE_CTX
      );
      w.step(5 * TICKS_PER_SECOND);
      expect(w.runtime.result).toBe('defeat');
      expect(w.runtime.defeatCause).toEqual({ objective: 'evac' });
    });

    it('counts down in sim ticks and stops at zero', () => {
      const w = stalled();
      expect(w.runtime.timeLimitTicksLeft).toBe(LIMIT_S * TICKS_PER_SECOND);
      w.step(TICKS_PER_SECOND);
      expect(w.runtime.timeLimitTicksLeft).toBe((LIMIT_S - 1) * TICKS_PER_SECOND);
      w.step(LIMIT_S * TICKS_PER_SECOND);
      expect(w.runtime.timeLimitTicksLeft).toBe(0);
    });

    it('writes nothing to the sim: a withdrawn world hashes as the same world with no limit', () => {
      const a = stalled();
      const b = stalled({ time_limit_s: undefined });
      a.step(LIMIT_S * TICKS_PER_SECOND + 20);
      b.step(LIMIT_S * TICKS_PER_SECOND + 20);
      expect(a.runtime.defeatCause).toBe('withdrawn');
      expect(b.runtime.result).toBe('ongoing');
      expect(a.sim.hash()).toBe(b.sim.hash());
    });
  });
});

describe('the purse is an exact integer accumulator (F2 Task 1)', () => {
  const CTX: Partial<MissionContext> = {
    unitInfo: (u) => (u === 'm_squad' ? { logistics: 300, buildTimeS: 2, population: 1 } : null),
  };
  const purseWorld = (start: number, rate: number): World =>
    makeWorld(
      baseMission({
        map: { file: 'none', player_start: [4, 6] },
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        resources: { logistics_start: start, logistics_rate_per_min: rate },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      }),
      CTX
    );

  it('120/min gives exactly 120 after 1200 ticks, and 1/min gives 0 after 9 ticks', () => {
    const a = purseWorld(0, 120);
    a.step(1200);
    expect(a.runtime.logistics).toBe(120);
    const b = purseWorld(0, 1);
    b.step(9);
    expect(b.runtime.logistics).toBe(0);
    b.step(1200 - 9);
    expect(b.runtime.logistics).toBe(1);
  });

  it('80/min (not a divisor of 1200) gives exactly 80 after 1200 ticks and a whole one every 15', () => {
    const w = purseWorld(0, 80);
    w.step(14);
    expect(w.runtime.logistics).toBe(0);
    w.step(1);
    expect(w.runtime.logistics).toBe(1);
    w.step(1200 - 15);
    expect(w.runtime.logistics).toBe(80);
  });

  it('an odd rate accrues exactly: 45/min gives 45 after 1200 ticks and 90 after 2400', () => {
    const w = purseWorld(0, 45);
    w.step(1200);
    expect(w.runtime.logistics).toBe(45);
    w.step(1200);
    expect(w.runtime.logistics).toBe(90);
  });

  it('spending then accruing never shows a fractional purse, and the refusal is exact', () => {
    const w = purseWorld(500, 45);
    expect(w.runtime.requestBuild('m_squad')).toBe(true);
    expect(w.runtime.logistics).toBe(200);
    for (let t = 1; t <= 300; t++) {
      w.step(1);
      const shown = w.runtime.logistics;
      // 45/min is 3 per 80 ticks, exactly.
      expect(shown).toBe(200 + Math.floor((45 * t) / 1200));
    }
    // Exact refusal: 299 logistics refuses a 300 build, and the tick that
    // completes the 300th logistic accepts it.
    const edge = purseWorld(299, 60);
    edge.step(19);
    expect(edge.runtime.requestBuild('m_squad')).toBe(false);
    expect(edge.runtime.logistics).toBe(299);
    edge.step(1);
    expect(edge.runtime.logistics).toBe(300);
    expect(edge.runtime.requestBuild('m_squad')).toBe(true);
    expect(edge.runtime.logistics).toBe(0);
  });

  it("side 1's purse reads 0 and a side-0 build never touches it", () => {
    const w = purseWorld(500, 120);
    expect(w.runtime.logisticsOf(1)).toBe(0);
    expect(w.runtime.logisticsOf(0)).toBe(500);
    expect(w.runtime.requestBuild('m_squad')).toBe(true);
    w.step(600);
    expect(w.runtime.logisticsOf(1)).toBe(0);
    expect(w.runtime.logisticsOf(0)).toBe(200 + 60);
    expect(w.runtime.logistics).toBe(w.runtime.logisticsOf(0));
  });
});

describe('economy (GDD §3, just enough for M1)', () => {
  const ECON_CTX: Partial<MissionContext> = {
    unitInfo: (u) => (u === 'm_squad' ? { logistics: 300, buildTimeS: 2, population: 1 } : null),
  };

  it('accrues logistics income and builds units that deploy at player_start', () => {
    const w = makeWorld(
      baseMission({
        map: { file: 'none', player_start: [4, 6] },
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        resources: { logistics_start: 500, logistics_rate_per_min: 120 },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      }),
      ECON_CTX
    );
    expect(w.runtime.logistics).toBe(500);
    w.step(30 * TICKS_PER_SECOND); // 30 s at 120/min = +60
    expect(w.runtime.logistics).toBe(560);

    expect(w.runtime.requestBuild('m_squad')).toBe(true);
    expect(w.runtime.logistics).toBe(260);
    const before = w.sim.entityCount;
    const { mission } = w.step(2 * TICKS_PER_SECOND + 2);
    expect(mission.some((e) => e.kind === 'built')).toBe(true);
    expect(w.sim.entityCount).toBe(before + 1);
    const id = w.sim.entityCount - 1;
    expect(w.sim.state.side[id]).toBe(0);
    expect(fx.toNumber(w.sim.state.posX[id])).toBeCloseTo(4, 0);
  });

  it('startingCount and startingHome are scoped to the starting force, not production (ruling R4)', () => {
    const w = makeWorld(
      baseMission({
        map: { file: 'none', player_start: [4, 6] },
        starting_force: [{ unit: 'm_squad', count: 2, at: [3, 5] }],
        resources: { logistics_start: 500, logistics_rate_per_min: 0 },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      }),
      ECON_CTX
    );
    expect(w.runtime.startingCount).toBe(2);
    expect(w.runtime.startingHome).toBe(2);

    // Build a third unit from logistics -- it must never join either count,
    // however many of these a player mass-produces.
    expect(w.runtime.requestBuild('m_squad')).toBe(true);
    w.step(2 * TICKS_PER_SECOND + 2);
    expect(w.sim.entityCount).toBe(3); // two starting + one produced
    expect(w.runtime.startingCount).toBe(2);
    expect(w.runtime.startingHome).toBe(2);

    // Kill one of the STARTING pair -- startingHome drops.
    w.sim.debugKill(0);
    expect(w.runtime.startingCount).toBe(2);
    expect(w.runtime.startingHome).toBe(1);

    // Kill the produced unit too -- it moves neither count.
    w.sim.debugKill(2);
    expect(w.runtime.startingCount).toBe(2);
    expect(w.runtime.startingHome).toBe(1);
  });

  // ---- production anchored to a camp -------------------------------------
  //
  // A camp is the first structure with an owner. Everything else in the
  // catalogue is neutral terrain, so these three cases pin the whole
  // contract: production follows a living camp, dies with the last one, and
  // falls back to `player_start` for every mission authored before camps
  // existed.
  const CAMP = {
    id: 'camp', name: 'Field Camp', hp_per_tile: 300,
    garrison_slots: 3, rubble_cover: 2, produces_for: 0,
  };

  function campWorld(partial: Partial<MissionJson>): World & { camp: number } {
    const sim = new Sim({ seed: 11, width: 28, height: 14, capacity: 24 });
    const ids = new Map<string, number>();
    ids.set(SQUAD.id, sim.addUnitType(SQUAD));
    // Raised before start() so the starting force cannot spawn inside it.
    sim.addStructureType(CAMP);
    // Raised by the runtime from the mission's own `structures`, exactly as a
    // real mission does it -- NOT by a direct addStructure here. Raising it
    // both ways is what the overlap guard is for, and these tests hit it.
    const runtime = new MissionRuntime(sim, baseMission({
      structures: [{ type: 'camp', at: [18, 8], size: [2, 2] }],
      ...partial,
    }), {
      typeIdOf: (u) => {
        const t = ids.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: {},
      zones: {},
      unitInfo: (u) => (u === 'm_squad' ? { logistics: 300, buildTimeS: 2, population: 1 } : null),
    });
    runtime.start();
    let camp = -1;
    for (let i = 0; i < sim.structureCount; i++) {
      if (sim.structureTypes[sim.structures.typeIdx[i]].id === 'camp') camp = i;
    }
    expect(camp).toBeGreaterThanOrEqual(0);
    return {
      sim,
      runtime,
      camp,
      step: (ticks: number) => {
        const out: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
        for (let i = 0; i < ticks; i++) {
          const se = sim.tick();
          out.sim.push(...se);
          out.mission.push(...runtime.step(se));
        }
        return out;
      },
    };
  }

  it('deploys beside a living camp, with no player_start at all', () => {
    const w = campWorld({
      map: { file: 'none' }, // deliberately NO player_start
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
      resources: { logistics_start: 500 },
      objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
    });
    expect(w.runtime.requestBuild('m_squad')).toBe(true);
    const before = w.sim.entityCount;
    w.step(2 * TICKS_PER_SECOND + 2);
    expect(w.sim.entityCount).toBe(before + 1);
    const id = w.sim.entityCount - 1;
    // Beside the camp (footprint 18..19 x 8..9), not at some default origin.
    expect(fx.toNumber(w.sim.state.posX[id])).toBeGreaterThan(16);
    expect(fx.toNumber(w.sim.state.posY[id])).toBeGreaterThan(6);
  });

  it('stops production when the last camp dies', () => {
    const w = campWorld({
      map: { file: 'none' },
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
      resources: { logistics_start: 5000 },
      objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
    });
    expect(w.runtime.requestBuild('m_squad')).toBe(true);
    w.sim.debugDestroyStructure(w.camp);
    expect(w.runtime.requestBuild('m_squad')).toBe(false);
    expect(w.runtime.buildBlockedReason('m_squad')).toMatch(/camp/i);
  });

  it('a destroyed camp blocks production even with a player_start on the map', () => {
    // The case that matters, and the one the two tests above BOTH miss: every
    // shipped mission declares a `player_start`. Treating it as a live
    // fallback made the camp decorative -- production simply carried on from
    // the map's own start tile the moment the camp fell. Caught by probing a
    // real mission, not by these tests, which is why this one exists.
    const w = campWorld({
      map: { file: 'none', player_start: [4, 6] },
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
      resources: { logistics_start: 5000 },
      objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
    });
    expect(w.runtime.requestBuild('m_squad')).toBe(true);
    w.sim.debugDestroyStructure(w.camp);
    expect(w.runtime.buildBlockedReason('m_squad')).toMatch(/camp/i);
    expect(w.runtime.requestBuild('m_squad')).toBe(false);
  });

  it('still uses player_start when the mission has no camp at all', () => {
    // BREAK CHECK: every mission authored before camps existed must be
    // untouched by this feature. Same world, no structure.
    const w = makeWorld(
      baseMission({
        map: { file: 'none', player_start: [4, 6] },
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        resources: { logistics_start: 500 },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      }),
      ECON_CTX
    );
    expect(w.runtime.requestBuild('m_squad')).toBe(true);
    const before = w.sim.entityCount;
    w.step(2 * TICKS_PER_SECOND + 2);
    expect(w.sim.entityCount).toBe(before + 1);
    expect(fx.toNumber(w.sim.state.posX[w.sim.entityCount - 1])).toBeCloseTo(4, 0);
  });

  // #88's third defect: a wave's units carried neither `group` nor `tag`,
  // because `stepWaves` built a fresh literal passing only unit/count/marker.
  // So no trigger could address a wave -- `withdraw_to` and `commit` name a
  // group, `eliminate_hvt` names a tag, and a wave had neither. The visible
  // consequence was that NO mission in the repo could make raiders break off,
  // which is GDD 5.7's whole Raid doctrine. Asserted end to end (spawn ->
  // trigger -> the units actually leave) rather than on the group map, since
  // "the group exists" is not the thing that was broken for the player.
  it('lets a trigger withdraw a wave, so raiders can break off', () => {
    const w = makeWorld(
      baseMission({
        map: { file: 'none', player_start: [4, 6] },
        starting_force: [{ unit: 'm_squad', count: 1, at: [4, 6] }],
        enemy: {
          waves: [
            {
              at_seconds: 1,
              units: [{ unit: 'm_squad', count: 2, from: 'east', group: 'raiders' }],
            },
          ],
        },
        triggers: [
          { id: 'break_off', on: { kind: 'timer_s', value: 3 }, do: { kind: 'withdraw_to', group: 'raiders', to: 'east' } },
        ],
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      }),
      { markers: { east: [22, 6] } }
    );
    w.step(2 * TICKS_PER_SECOND);
    const raiders: number[] = [];
    for (let i = 0; i < w.sim.entityCount; i++) {
      if (w.sim.state.alive[i] === 1 && w.sim.state.side[i] === 1) raiders.push(i);
    }
    expect(raiders.length).toBe(2);
    // Walk them well off the marker first, so "went back east" is unambiguous.
    const startX = raiders.map((id) => fx.toNumber(w.sim.state.posX[id]));
    w.step(6 * TICKS_PER_SECOND);
    const endX = raiders.map((id) => fx.toNumber(w.sim.state.posX[id]));
    // Before the fix the group was empty, the trigger commanded nobody, and
    // these stayed where the wave dropped them.
    expect(endX.some((x, i) => Math.abs(x - (startX[i] ?? x)) > 0.5)).toBe(true);
  });

  it('rejects builds it cannot afford or does not know', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        resources: { logistics_start: 100 },
      }),
      ECON_CTX
    );
    expect(w.runtime.requestBuild('m_squad')).toBe(false); // 300 > 100
    expect(w.runtime.requestBuild('nonsense')).toBe(false);
    expect(w.runtime.logistics).toBe(100);
  });
});

describe('ROE-gated unit unlocks (GDD §6)', () => {
  const CATALOGUE: Record<string, { logistics: number; buildTimeS: number; population: number; unlock?: { roeMin?: number; afterMission?: string } }> = {
    m_squad: { logistics: 100, buildTimeS: 1, population: 1 },
    m_tank: { logistics: 200, buildTimeS: 1, population: 1, unlock: { roeMin: 60 } },
    m_demo: { logistics: 150, buildTimeS: 1, population: 1, unlock: { afterMission: 'prologue' } },
  };
  const ctx = (): Partial<MissionContext> => ({ unitInfo: (u) => CATALOGUE[u] ?? null });

  function econWorld(ledger: LedgerData): World {
    return makeWorld(
      baseMission({
        map: { file: 'none', player_start: [4, 6] },
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        resources: { logistics_start: 1000 },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      }),
      { ...ctx(), ledger }
    );
  }

  it('refuses equipment the campaign has not earned, and says why', () => {
    const w = econWorld({ 'roe.cumulative_rating': 40 });
    expect(w.runtime.requestBuild('m_squad')).toBe(true); // no unlock gate
    expect(w.runtime.requestBuild('m_tank')).toBe(false); // needs Conduct 60
    expect(w.runtime.buildBlockedReason('m_tank')).toMatch(/Conduct 60/);
    expect(w.runtime.buildBlockedReason('m_squad')).toBeNull();
  });

  it('grants it once the rating is good enough', () => {
    const w = econWorld({ 'roe.cumulative_rating': 75 });
    expect(w.runtime.requestBuild('m_tank')).toBe(true);
    expect(w.runtime.buildBlockedReason('m_tank')).toBeNull();
  });

  it('a fresh campaign has no rating yet, so rated equipment stays locked', () => {
    const w = econWorld({});
    expect(w.runtime.requestBuild('m_tank')).toBe(false);
    expect(w.runtime.buildBlockedReason('m_tank')).toMatch(/Conduct 60/);
  });

  it('honours after_mission gates from the ledger', () => {
    const locked = econWorld({ 'roe.cumulative_rating': 90 });
    expect(locked.runtime.requestBuild('m_demo')).toBe(false);
    expect(locked.runtime.buildBlockedReason('m_demo')).toMatch(/prologue/);

    const cleared = econWorld({ 'roe.cumulative_rating': 90, 'campaign.completed_missions': ['prologue'] });
    expect(cleared.runtime.requestBuild('m_demo')).toBe(true);
  });

  it('a locked unit costs nothing when refused', () => {
    const w = econWorld({ 'roe.cumulative_rating': 10 });
    const before = w.runtime.logistics;
    expect(w.runtime.requestBuild('m_tank')).toBe(false);
    expect(w.runtime.logistics).toBe(before);
  });
});

describe('holding ground', () => {
  it('a straggler in the far corner does not freeze the hold', () => {
    // The Foothold bug: hold_for demanded zero enemies anywhere inside a
    // 17x32 zone, so one routed survivor hiding in a corner stopped the
    // clock forever and the mission could never end.
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 2, at: [3, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [24, 10], facing_deg: 180 }] },
        objectives: [{ id: 'hold', type: 'hold_for', primary: true, target: 'ground', seconds: 5 }],
      }),
      { zones: { ground: [0, 0, 28, 12] } } // enemy is inside it, but far away
    );
    const { mission } = w.step(20 * TICKS_PER_SECOND);
    expect(mission.some((e) => e.kind === 'objective' && e.id === 'hold' && e.status === 'complete')).toBe(true);
  });

  it('but an enemy fighting for the ground does contest it', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [5, 5], facing_deg: 180 }] },
        objectives: [{ id: 'hold', type: 'hold_for', primary: true, target: 'ground', seconds: 5 }],
      }),
      { zones: { ground: [0, 0, 28, 12] } }
    );
    w.step(4 * TICKS_PER_SECOND);
    const o = w.runtime.objectiveList.find((x) => x.id === 'hold');
    expect(o?.paused).toBe('contested');
  });
});

describe('intel: earned by watching, spent on certainty (GDD §3)', () => {
  const CATALOGUE: Record<string, { logistics: number; buildTimeS: number; population: number }> = {
    m_squad: { logistics: 100, buildTimeS: 1, population: 1 },
  };

  function intelWorld(partial: Partial<MissionJson>): World {
    return makeWorld(
      baseMission({
        map: { file: 'none', player_start: [4, 6] },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
        ...partial,
      }),
      { unitInfo: (u) => CATALOGUE[u] ?? null }
    );
  }

  it('neither a loitering drone nor a parked rifle squad earns intel (no trickle, F1)', () => {
    // Was "a loitering drone earns intel; a parked rifle squad earns none" (8 per
    // minute, GDD §3). Intel is earned by doing now: see `describe('intel by doing')`.
    const withDrone = intelWorld({
      starting_force: [{ unit: 'm_drone', count: 1, at: [5, 5] }],
      resources: { intel_start: 0 },
    });
    withDrone.step(60 * TICKS_PER_SECOND);
    expect(withDrone.runtime.intel).toBe(0);

    const noDrone = intelWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [5, 5] }],
      resources: { intel_start: 0 },
    });
    noDrone.step(60 * TICKS_PER_SECOND);
    expect(noDrone.runtime.intel).toBe(0);
  });

  it('a satellite sweep buys certainty: hidden enemies become identified', () => {
    const w = intelWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 3] }],
      // Far away and behind nothing in particular — simply unobserved.
      enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [24, 10], facing_deg: 180 }] },
      resources: { intel_start: 200 },
    });
    w.step(2 * TICKS_PER_SECOND);
    const enemy = 1;
    expect(w.sim.contactLevel(0, enemy)).toBe(0); // nobody has seen him

    expect(w.runtime.requestSweep(fx.from(24), fx.from(10))).toBe(true);
    expect(w.runtime.intel).toBe(50); // 200 - 150
    w.step(2);
    expect(w.sim.contactLevel(0, enemy)).toBe(2); // identified
  });

  it('refuses what it cannot pay for, and charges nothing', () => {
    const w = intelWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 3] }],
      resources: { intel_start: 100 },
    });
    expect(w.runtime.requestSweep(fx.from(10), fx.from(10))).toBe(false);
    expect(w.runtime.requestStrike(fx.from(10), fx.from(10))).toBe(false);
    expect(w.runtime.intel).toBe(100);
  });

  it('a precision strike kills what it lands on', () => {
    const w = intelWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 3] }],
      enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [20, 6], facing_deg: 180 }] },
      resources: { intel_start: 300 },
    });
    const enemy = 1;
    expect(w.runtime.requestStrike(fx.from(20.5), fx.from(6.5))).toBe(true);
    expect(w.runtime.intel).toBe(50); // 300 - 250
    const { sim: events } = w.step(15 * TICKS_PER_SECOND);
    expect(events.some((e) => e.kind === 'strike')).toBe(true);
    expect(w.sim.state.alive[enemy]).toBe(0);
  });

  it('a strike near civilians is charged against ROE — the point of the whole system', () => {
    const w = intelWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 3] }],
      enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [20, 6], facing_deg: 180 }] },
      civilians: { groups: [{ unit: 'm_civ', count: 2, at: [21, 6] }] },
      resources: { intel_start: 300 },
      roe: { enabled: true },
    });
    w.runtime.requestStrike(fx.from(20.5), fx.from(6.5));
    const { mission } = w.step(15 * TICKS_PER_SECOND);
    expect(mission.some((e) => e.kind === 'roe')).toBe(true);
    expect(w.runtime.roeScore).toBeLessThan(100);
  });
});

describe('the fire-support menu (F1 Task 8, GH-183)', () => {
  // Approved row; smoke at 100 by the lead's ruling of 15 Oct (8/40/30; smoke 100; fire-support-numbers.md).
  // Literals on purpose: the test must not read the table it checks.
  const PRICE: Record<SupportKind, number> = {
    smoke_screen: 100,
    mortar_barrage: 120,
    drone_sweep: 150,
    air_strike: 250,
  };
  const AT = { x: fx.from(20.5), y: fx.from(6.5) };

  function menuWorld(intelStart: number, partial: Partial<MissionJson> = {}): World {
    return makeWorld(
      baseMission({
        map: { file: 'none', player_start: [4, 6] },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 3] }],
        enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [24, 10], facing_deg: 180 }] },
        resources: { intel_start: intelStart },
        ...partial,
      }),
    );
  }

  it('lists the four kinds, each at its price', () => {
    expect([...FIRE_SUPPORT_KINDS].sort()).toEqual(Object.keys(PRICE).sort());
    const w = menuWorld(0);
    for (const k of FIRE_SUPPORT_KINDS) expect(w.runtime.supportCost(k)).toBe(PRICE[k]);
    expect(w.runtime.sweepCost).toBe(150); // still getters (F-R10)
    expect(w.runtime.strikeCost).toBe(250);
  });

  it.each(FIRE_SUPPORT_KINDS)('%s deducts its price and queues its command', (kind) => {
    const w = menuWorld(500);
    const spy = vi.spyOn(w.sim, 'queueCommand');
    expect(w.runtime.requestSupport(kind, AT.x, AT.y)).toBe(true);
    expect(w.runtime.intel).toBe(500 - PRICE[kind]);
    expect(spy).toHaveBeenCalledTimes(1);
    const cmd = spy.mock.calls[0][0];
    if (kind === 'drone_sweep') {
      expect(cmd).toEqual({ kind: 'reveal', side: 0, x: AT.x, y: AT.y });
    } else {
      expect(cmd.kind).toBe('callStrike');
      if (cmd.kind !== 'callStrike') return;
      expect(cmd.caller).toBe(0);
      if (kind === 'air_strike') {
        // toBe(undefined) passes for an absent key and a present-undefined one alike.
        expect('profile' in cmd).toBe(false);
      } else {
        expect(cmd.profile).toBe(kind === 'smoke_screen' ? FS_SMOKE_SCREEN : FS_MORTAR_BARRAGE);
      }
    }
  });

  it.each(FIRE_SUPPORT_KINDS)('%s refuses when short by 1 intel, and charges nothing', (kind) => {
    const w = menuWorld(PRICE[kind] - 1);
    const spy = vi.spyOn(w.sim, 'queueCommand');
    expect(w.runtime.requestSupport(kind, AT.x, AT.y)).toBe(false);
    expect(w.runtime.intel).toBe(PRICE[kind] - 1);
    expect(spy).not.toHaveBeenCalled();
    // The control: exactly the price is enough.
    const exact = menuWorld(PRICE[kind]);
    expect(exact.runtime.requestSupport(kind, AT.x, AT.y)).toBe(true);
    expect(exact.runtime.intel).toBe(0);
  });

  it('a barrage and a smoke screen refuse with no living caller, like the strike; the sweep needs none', () => {
    const w = menuWorld(1000);
    w.sim.debugKill(0); // the only player unit; nothing has stepped, so the mission is not ended
    const spy = vi.spyOn(w.sim, 'queueCommand');
    for (const k of ['smoke_screen', 'mortar_barrage', 'air_strike'] as const) {
      expect(w.runtime.requestSupport(k, AT.x, AT.y)).toBe(false);
    }
    expect(w.runtime.intel).toBe(1000);
    expect(spy).not.toHaveBeenCalled();
    expect(w.runtime.requestSupport('drone_sweep', AT.x, AT.y)).toBe(true);
    expect(w.runtime.intel).toBe(850);
  });

  it('a refusal on the end of a mission charges nothing', () => {
    const w = menuWorld(1000, { objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 1 }] });
    w.step(3 * TICKS_PER_SECOND);
    const intel = w.runtime.intel; // the objective's own 40 landed on the way
    expect(intel).toBeGreaterThanOrEqual(1000);
    for (const k of FIRE_SUPPORT_KINDS) expect(w.runtime.requestSupport(k, AT.x, AT.y)).toBe(false);
    expect(w.runtime.intel).toBe(intel);
  });

  it('requestSweep and requestStrike are the same calls as before', () => {
    const w = menuWorld(1000);
    const spy = vi.spyOn(w.sim, 'queueCommand');
    expect(w.runtime.requestSweep(AT.x, AT.y)).toBe(true);
    expect(w.runtime.requestStrike(AT.x, AT.y)).toBe(true);
    expect(w.runtime.intel).toBe(1000 - 150 - 250);
    // toStrictEqual: a present `profile: undefined` is not an absent key.
    expect(spy.mock.calls.map(([c]) => c)).toStrictEqual([
      { kind: 'reveal', side: 0, x: AT.x, y: AT.y },
      { kind: 'callStrike', caller: 0, x: AT.x, y: AT.y }, // no profile key: the air strike, as it was
    ]);
  });

  it('an unknown kind is refused: no charge, no command, intel stays a number', () => {
    const w = menuWorld(1000);
    const spy = vi.spyOn(w.sim, 'queueCommand');
    for (const bogus of ['bogus', 'toString', '__proto__', '']) {
      expect(w.runtime.requestSupport(bogus as SupportKind, AT.x, AT.y)).toBe(false);
      expect(w.runtime.supportCost(bogus as SupportKind)).toBe(Number.POSITIVE_INFINITY);
    }
    expect(w.runtime.intel).toBe(1000);
    expect(spy).not.toHaveBeenCalled();
    // Nothing was corrupted: a real call still charges its price exactly.
    expect(w.runtime.requestSupport('air_strike', AT.x, AT.y)).toBe(true);
    expect(w.runtime.intel).toBe(750);
    expect(w.runtime.requestSupport('bogus' as SupportKind, AT.x, AT.y)).toBe(false);
    expect(w.runtime.intel).toBe(750);
  });

  describe('a drone sweep and the player\'s orders (#402, #537, #591, F-R6)', () => {
    // Enemy at [24,10] stands beyond every sight on the board, so the sweep is what
    // identifies him. Player units: 0 a plain arrived attack-mover, 1 a halted one.
    const sweepWorld = (): World =>
      menuWorld(500, {
        starting_force: [
          { unit: 'm_squad', count: 1, at: [3, 3] },
          { unit: 'm_squad', count: 1, at: [3, 8] },
        ],
      });
    const ENEMY = 2;
    const tile = (w: World, i: number): [number, number] => [w.sim.state.posX[i], w.sim.state.posY[i]];

    it('a drone sweep moves no player unit without a focus', () => {
      const w = sweepWorld();
      w.sim.queueCommand({ kind: 'attackMove', ids: [0], x: fx.from(5.5), y: fx.from(3.5) });
      w.sim.queueCommand({ kind: 'halt', ids: [1] });
      w.step(4 * TICKS_PER_SECOND); // arrived
      expect(w.sim.contactLevel(0, ENEMY)).toBe(0);
      const before = [tile(w, 0), tile(w, 1)];
      expect(w.runtime.requestSupport('drone_sweep', fx.from(24.5), fx.from(10.5))).toBe(true);
      w.step(10 * TICKS_PER_SECOND);
      expect(w.sim.contactLevel(0, ENEMY)).toBe(2); // it did reveal him
      expect([tile(w, 0), tile(w, 1)]).toEqual(before);
    });

    it('an attack-mover ordered with sweep: true walks toward what the sweep reveals', () => {
      const w = sweepWorld();
      w.sim.queueCommand({ kind: 'attackMove', ids: [0], x: fx.from(5.5), y: fx.from(3.5), sweep: true });
      w.step(4 * TICKS_PER_SECOND);
      const before = tile(w, 0);
      expect(w.runtime.requestSupport('drone_sweep', fx.from(24.5), fx.from(10.5))).toBe(true);
      w.step(10 * TICKS_PER_SECOND);
      expect(w.sim.contactLevel(0, ENEMY)).toBe(2);
      expect(w.sim.state.posX[0] - before[0]).toBeGreaterThan(fx.from(3));
    });

    it('a focused unit whose lost target a sweep re-identifies keeps its chase', () => {
      const lostFor = (sweepAt: number | null): { target: number; lost: number } => {
        const w = sweepWorld();
        w.sim.identifyTo(0, ENEMY);
        w.sim.queueCommand({ kind: 'attack', ids: [0], target: ENEMY });
        w.step(1);
        expect(w.sim.state.focusTarget[0]).toBe(ENEMY);
        // Nobody sees him from here: the contact only decays.
        for (let t = 0; w.sim.state.focusLost[0] < 60 && t < 600; t++) w.step(1);
        expect(w.sim.state.focusLost[0]).toBe(60);
        if (sweepAt !== null) {
          expect(w.runtime.requestSupport('drone_sweep', fx.from(24.5), fx.from(10.5))).toBe(true);
        }
        // Past where an uninterrupted count (100 ticks) would have ended it.
        w.step(60);
        return { target: w.sim.state.focusTarget[0], lost: w.sim.state.focusLost[0] };
      };
      // The control: no sweep, and the order ends.
      expect(lostFor(null).target).toBe(-1);
      // With the sweep the count restarts and the chase stands.
      const swept = lostFor(0);
      expect(swept.target).toBe(ENEMY);
      expect(swept.lost).toBeLessThan(60);
    });

    it.each(FIRE_SUPPORT_KINDS)('calling %s leaves every focus standing', (kind) => {
      const w = sweepWorld();
      w.sim.identifyTo(0, ENEMY);
      // Unit 0 is also the first living surface unit, i.e. the caller.
      w.sim.queueCommand({ kind: 'attack', ids: [0, 1], target: ENEMY });
      w.step(1);
      expect(w.runtime.requestSupport(kind, fx.from(14.5), fx.from(6.5))).toBe(true);
      w.step(1);
      expect([w.sim.state.focusTarget[0], w.sim.state.focusTarget[1]]).toEqual([ENEMY, ENEMY]);
      w.step(TICKS_PER_SECOND);
      expect([w.sim.state.focusTarget[0], w.sim.state.focusTarget[1]]).toEqual([ENEMY, ENEMY]);
    });
  });
});

describe('intel by doing (F1: first identification and objective completion; no trickle)', () => {
  function doingWorld(partial: Partial<MissionJson>, ctx?: Partial<MissionContext>): World {
    return makeWorld(
      baseMission({
        map: { file: 'none', player_start: [4, 6] },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
        resources: { intel_start: 0 },
        ...partial,
      }),
      ctx
    );
  }

  const earned = (events: MissionEvent[]): Extract<MissionEvent, { kind: 'intelEarned' }>[] =>
    events.filter((e): e is Extract<MissionEvent, { kind: 'intelEarned' }> => e.kind === 'intelEarned');

  /** Two unarmed enemies (m_tech has no weapons, so nobody shoots and nobody dies)
   *  that the squad at x=3 sees from where it stands. */
  const WATCHED: Partial<MissionJson> = {
    starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
    enemy: {
      garrison: [
        { unit: 'm_tech', count: 1, at: [7, 4], stance: { kind: 'hold_position' } },
        { unit: 'm_tech', count: 1, at: [7, 7], stance: { kind: 'hold_position' } },
      ],
    },
  };

  it('a stationary scout earns nothing', () => {
    // A foot scout that can mark, parked 60 s with nothing in sight. Earned 5 a minute
    // on the old trickle.
    const w = doingWorld({ starting_force: [{ unit: 'm_scout', count: 1, at: [5, 5] }] });
    const out = w.step(60 * TICKS_PER_SECOND);
    expect(w.sim.state.moving[0]).toBe(0);
    expect(w.runtime.intel).toBe(0);
    expect(earned(out.mission)).toHaveLength(0);
  });

  it('a drone on station earns nothing for loitering', () => {
    const w = doingWorld({ starting_force: [{ unit: 'm_drone', count: 1, at: [5, 5] }] });
    const out = w.step(60 * TICKS_PER_SECOND);
    expect(w.runtime.intel).toBe(0);
    expect(earned(out.mission)).toHaveLength(0);
  });

  it('each enemy pays once when first identified', () => {
    const w = doingWorld(WATCHED);
    const out = w.step(20 * TICKS_PER_SECOND);
    expect(w.sim.contactLevel(0, 1)).toBe(2);
    expect(w.sim.contactLevel(0, 2)).toBe(2);
    expect(w.runtime.intel).toBe(16);
    const ev = earned(out.mission);
    expect(ev).toHaveLength(2);
    expect(ev.map((e) => e.cause)).toEqual(['identified', 'identified']);
    expect(ev.map((e) => e.amount)).toEqual([8, 8]);
    expect(ev.map((e) => e.ref).sort()).toEqual([1, 2]);
    // `at` names the integer tile the enemy stands on.
    const byRef = new Map(ev.map((e) => [e.ref, e.at]));
    expect(byRef.get(1)).toEqual({ x: 7, y: 4 });
    expect(byRef.get(2)).toEqual({ x: 7, y: 7 });
  });

  it('losing and re-identifying an enemy pays nothing (D3)', () => {
    const w = doingWorld(WATCHED);
    w.step(20 * TICKS_PER_SECOND);
    expect(w.runtime.intel).toBe(16);
    // Walk away until both contacts are lost, then walk back.
    w.sim.queueCommand({ kind: 'move', ids: [0], x: fx.from(0.5), y: fx.from(1.0) });
    let lost = 0;
    for (let t = 0; t < 120 * TICKS_PER_SECOND && lost < 2; t++) {
      const se = w.sim.tick();
      w.runtime.step(se);
      for (const e of se) if (e.kind === 'contact' && e.side === 0 && e.level === 'lost') lost++;
    }
    expect(lost).toBeGreaterThanOrEqual(2);
    expect(w.runtime.intel).toBe(16);
    w.sim.queueCommand({ kind: 'move', ids: [0], x: fx.from(3.5), y: fx.from(5.5) });
    let again = 0;
    for (let t = 0; t < 60 * TICKS_PER_SECOND; t++) {
      const se = w.sim.tick();
      w.runtime.step(se);
      for (const e of se) if (e.kind === 'contact' && e.side === 0 && e.level === 'identified') again++;
    }
    expect(again).toBeGreaterThanOrEqual(1); // identified a second time...
    expect(w.runtime.intel).toBe(16); // ...and paid nothing for it
  });

  it('a completed objective pays 40; a failed one pays nothing (D5)', () => {
    const done = doingWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [5, 5] }],
      objectives: [
        { id: 'short', type: 'survive_until', primary: false, seconds: 5 },
        { id: 'long', type: 'survive_until', primary: true, seconds: 600 },
      ],
    });
    const out = done.step(6 * TICKS_PER_SECOND);
    expect(done.runtime.intel).toBe(40);
    const ev = earned(out.mission);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ cause: 'objective', ref: 'short', amount: 40 });

    // An evacuation with no one to evacuate fails at its deadline.
    const failed = doingWorld(
      {
        // No soldier near the family: nobody is coming for them.
        starting_force: [{ unit: 'm_squad', count: 1, at: [24, 2] }],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [20, 6] }], refuge: 'refuge' },
        objectives: [
          { id: 'evac', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 1, seconds: 5 },
          { id: 'long', type: 'survive_until', primary: true, seconds: 600 },
        ],
      },
      { markers: { refuge: [2, 10] }, zones: { refuge_zone: [0, 8, 6, 4] } }
    );
    const fout = failed.step(6 * TICKS_PER_SECOND);
    expect(failed.runtime.objectiveStatus('evac')).toBe('failed');
    expect(failed.runtime.intel).toBe(0);
    expect(earned(fout.mission)).toHaveLength(0);
  });

  it('an objective with a zone names the zone centre', () => {
    const w = doingWorld(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [5, 5] }],
        objectives: [
          { id: 'hold', type: 'hold_for', primary: true, target: 'post', seconds: 2 },
        ],
      },
      { zones: { post: [2, 2, 6, 6] } }
    );
    const out = w.step(4 * TICKS_PER_SECOND);
    const ev = earned(out.mission);
    expect(ev).toHaveLength(1);
    expect(ev[0].at).toEqual({ x: 5, y: 5 });
  });

  it('completeObjective pays like an internal completion', () => {
    const w = doingWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [5, 5] }],
      objectives: [{ id: 'work_up', type: 'survive_until', primary: true, seconds: 600 }],
    });
    expect(w.runtime.completeObjective('work_up')).toBe(true);
    expect(w.runtime.intel).toBe(40);
    const out = w.step(1);
    const ev = earned(out.mission);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ cause: 'objective', ref: 'work_up', amount: 40 });
    // A second call is refused and pays nothing more.
    expect(w.runtime.completeObjective('work_up')).toBe(false);
    expect(w.runtime.intel).toBe(40);
  });

  it('suspected contacts pay nothing', () => {
    // Far enough that the squad only ever suspects: step until a `suspected` contact event
    // and no `identified` one has been seen, and require intel 0.
    const w = doingWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
      enemy: { garrison: [{ unit: 'm_tech', count: 1, at: [17, 5], stance: { kind: 'hold_position' } }] },
    });
    const levels: string[] = [];
    for (let t = 0; t < 40 * TICKS_PER_SECOND; t++) {
      const se = w.sim.tick();
      w.runtime.step(se);
      for (const e of se) if (e.kind === 'contact' && e.side === 0) levels.push(e.level);
    }
    // Move on a drone-free probe: nothing identified at this range, intel untouched.
    expect(levels).not.toContain('identified');
    expect(w.runtime.intel).toBe(0);
    // Whatever the squad suspects pays nothing; pin by walking it to the edge of sight.
    w.sim.queueCommand({ kind: 'move', ids: [0], x: fx.from(9.5), y: fx.from(5.5) });
    let sawSuspected = false;
    for (let t = 0; t < 40 * TICKS_PER_SECOND && !sawSuspected; t++) {
      const se = w.sim.tick();
      const m = w.runtime.step(se);
      const ids = se.filter((e) => e.kind === 'contact' && e.side === 0 && e.level === 'identified').length;
      sawSuspected = se.some((e) => e.kind === 'contact' && e.side === 0 && e.level === 'suspected');
      if (sawSuspected && ids === 0) expect(earned(m)).toHaveLength(0);
    }
    expect(sawSuspected).toBe(true);
  });

  it('side 1 identifying side 0 pays the player nothing', () => {
    // The enemy has the eyes: a rifle squad walks up to an armed-for-sight enemy...
    const w = doingWorld({
      starting_force: [{ unit: 'm_drone', count: 1, at: [3, 5] }],
      enemy: { garrison: [{ unit: 'm_squad', count: 1, at: [4, 5], stance: { kind: 'hold_position' } }] },
    });
    const sides: number[] = [];
    for (let t = 0; t < 10 * TICKS_PER_SECOND; t++) {
      const se = w.sim.tick();
      w.runtime.step(se);
      for (const e of se) if (e.kind === 'contact' && e.level === 'identified') sides.push(e.side);
    }
    expect(sides).toContain(1); // the enemy identified the player's unit
    expect(w.runtime.intel).toBe(8 * sides.filter((s) => s === 0).length);
  });

  it('an identification with no observer pays nothing (a sweep reveal, D3)', () => {
    const w = doingWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 3] }],
      enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [24, 10], facing_deg: 180 }] },
      resources: { intel_start: 200 },
    });
    w.step(2 * TICKS_PER_SECOND);
    expect(w.runtime.requestSweep(fx.from(24), fx.from(10))).toBe(true);
    const out = w.step(2);
    expect(w.sim.contactLevel(0, 1)).toBe(2);
    expect(w.runtime.intel).toBe(50); // 200 - 150, and nothing earned
    expect(earned(out.mission)).toHaveLength(0);
  });

  it('an enemy first revealed without an observer never pays, even when later spotted (C-R5)', () => {
    const w = doingWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
      enemy: { garrison: [{ unit: 'm_tech', count: 1, at: [20, 5], stance: { kind: 'hold_position' } }] },
      resources: { intel_start: 200 },
    });
    w.step(2);
    expect(w.runtime.requestSweep(fx.from(20), fx.from(5))).toBe(true);
    w.step(2);
    expect(w.sim.contactLevel(0, 1)).toBe(2);
    expect(w.runtime.intel).toBe(50);
    // Let the revealed contact decay to lost (nobody is watching), then walk the squad into
    // sight so a REAL observer identifies the same enemy.
    let lost = false;
    for (let t = 0; t < 120 * TICKS_PER_SECOND && !lost; t++) {
      const se = w.sim.tick();
      w.runtime.step(se);
      lost = se.some((e) => e.kind === 'contact' && e.side === 0 && e.level === 'lost');
    }
    expect(lost).toBe(true);
    w.sim.queueCommand({ kind: 'move', ids: [0], x: fx.from(14.5), y: fx.from(5.5) });
    let observed = 0;
    for (let t = 0; t < 120 * TICKS_PER_SECOND; t++) {
      const se = w.sim.tick();
      w.runtime.step(se);
      for (const e of se) {
        if (e.kind === 'contact' && e.side === 0 && e.level === 'identified' && e.observer >= 0) observed++;
      }
    }
    expect(observed).toBeGreaterThanOrEqual(1);
    expect(w.runtime.intel).toBe(50);
  });
});

// --- high ground pays (F1 Task 5, D4) -------------------------------------------
// A 4x3 plateau of level 3 on a flat 28x12 map: x 8..11, y 4..6. The median open
// level is 0, so every plateau tile stands HIGH_GROUND_LEVELS above it: one rise,
// id 0. Units are placed OFF it and walk on, because a unit that starts on a rise
// earns nothing there until it has left (D4, ruled 6 Oct). Orders are a plain
// move, a plain attack-move or a halt: these keep a unit where it was sent
// (#537), where an `attackMove` with `sweep: true` (the AI's kind) walks on.
describe('high ground pays (F1 Task 5, D4)', () => {
  const PLATEAU = { x0: 8, x1: 11, y0: 4, y1: 6 };
  const HOLD_X = 10.5; // inside the plateau, 2.5 tiles from either side edge
  const EDGE_X = 11.95; // the plateau's east edge: one tick's step from tile 12
  const HOLD_TICKS = 200;
  const onPlateau = (w: World, id: number): boolean => {
    const tx = w.sim.state.posX[id] >> 16;
    const ty = w.sim.state.posY[id] >> 16;
    return tx >= PLATEAU.x0 && tx <= PLATEAU.x1 && ty >= PLATEAU.y0 && ty <= PLATEAU.y1;
  };
  const rises = (events: MissionEvent[]): Extract<MissionEvent, { kind: 'intelEarned' }>[] =>
    events.filter(
      (e): e is Extract<MissionEvent, { kind: 'intelEarned' }> => e.kind === 'intelEarned' && e.cause === 'highGround',
    );
  const mv = (id: number, x: number, y = 5.5) => ({ kind: 'move' as const, ids: [id], x: fx.from(x), y: fx.from(y) });

  function riseWorld(
    partial: Partial<MissionJson>,
    opts: { tunnel?: boolean; house?: boolean } = {},
  ): World {
    return makeWorld(
      baseMission({
        map: { file: 'none', player_start: [2, 8] },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
        resources: { intel_start: 0 },
        ...partial,
      }),
      undefined,
      (sim) => {
        for (let y = PLATEAU.y0; y <= PLATEAU.y1; y++) {
          for (let x = PLATEAU.x0; x <= PLATEAU.x1; x++) sim.setElevation(x, y, 3);
        }
        if (opts.tunnel === true) sim.addTunnel({ id: 'tn_hg', points: [[1, 1], [3, 1]], dig_tiles_per_s: 1 });
        if (opts.house === true) {
          const t = sim.addStructureType({ id: 'hg_house', name: 'House', hp_per_tile: 200, garrison_slots: 2, rubble_cover: 2 });
          // Tiles (8,5) and (10,5): the centroid is (9.5, 5.5), the OPEN tile (9,5),
          // which is on the plateau (F-R7: the blocked mask alone does not exclude a garrison).
          sim.addStructure(t, [5 * sim.width + 8, 5 * sim.width + 10]);
        }
      },
    );
  }

  /** Step one tick at a time until unit `id` first stands on the plateau (the
   *  runtime has counted that tick: it is tick 1 of the hold). Returns every
   *  mission event seen on the way. */
  function walkOnto(w: World, id: number, limit = 400): MissionEvent[] {
    const seen: MissionEvent[] = [];
    for (let t = 0; t < limit && !onPlateau(w, id); t++) seen.push(...w.step(1).mission);
    expect(onPlateau(w, id)).toBe(true);
    return seen;
  }

  const SCOUT = { unit: 'm_scout', count: 1, at: [4, 5] as [number, number] };
  const hold = (extra: Partial<MissionJson> = {}): Partial<MissionJson> => ({ starting_force: [SCOUT], ...extra });
  const tech = (at: [number, number]) => ({
    garrison: [{ unit: 'm_tech', count: 1, at, stance: { kind: 'hold_position' as const } }],
  });

  it('a unit standing 10 s on a rise pays 30 once', () => {
    const w = riseWorld(hold());
    w.sim.queueCommand(mv(0, HOLD_X));
    expect(rises(walkOnto(w, 0))).toHaveLength(0);
    // The tick that put it on the plateau was tick 1 of the hold: 198 more is 199.
    expect(rises(w.step(HOLD_TICKS - 2).mission)).toHaveLength(0);
    const out = rises(w.step(1).mission);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'intelEarned', cause: 'highGround', amount: 30, ref: 0 });
    expect(out[0].at).toEqual({ x: w.sim.state.posX[0] >> 16, y: w.sim.state.posY[0] >> 16 });
    expect(w.runtime.intel).toBe(30);
    // And once: ten more seconds of the same hold pay nothing.
    expect(rises(w.step(2 * HOLD_TICKS).mission)).toHaveLength(0);
    expect(w.runtime.intel).toBe(30);
  });

  it('leaving at 9.95 s pays nothing; returning restarts the count', () => {
    const w = riseWorld(hold());
    w.sim.queueCommand(mv(0, EDGE_X));
    walkOnto(w, 0);
    // Parked on the east edge. A unit that has halted is braced and takes four ticks
    // to stand before it moves, so ask it to leave four ticks early: it is still on
    // the rise for ticks 196-199 and off on the tick the count would reach 200.
    expect(rises(w.step(HOLD_TICKS - 6).mission)).toHaveLength(0); // the hold is at 195
    expect(w.sim.state.posX[0] >> 16).toBe(11);
    w.sim.queueCommand(mv(0, 13.5));
    expect(rises(w.step(4).mission)).toHaveLength(0);
    expect(onPlateau(w, 0)).toBe(true); // 199 ticks (9.95 s) on the rise
    expect(rises(w.step(1).mission)).toHaveLength(0);
    expect(onPlateau(w, 0)).toBe(false); // and gone before the 200th
    expect(rises(w.step(10).mission)).toHaveLength(0);
    // Back on: the count starts from one again, not from 199.
    w.sim.queueCommand(mv(0, EDGE_X));
    walkOnto(w, 0);
    expect(rises(w.step(HOLD_TICKS - 2).mission)).toHaveLength(0);
    expect(rises(w.step(1).mission)).toHaveLength(1);
    expect(w.runtime.intel).toBe(30);
  });

  it('an enemy inside the contest radius stops the count', () => {
    // CONTEST_RADIUS_SQ is the hold rule's own number: 6 tiles. 4.5 away contests;
    // 8 away (the same scout still identifies it) does not.
    const near = riseWorld(hold({ enemy: tech([15, 5.5]) }));
    near.sim.queueCommand(mv(0, HOLD_X));
    const nearOut = [...walkOnto(near, 0), ...near.step(2 * HOLD_TICKS).mission];
    expect(rises(nearOut)).toHaveLength(0);
    expect(near.runtime.intel).toBe(8); // the enemy was identified (and that paid); the rise did not
    const far = riseWorld(hold({ enemy: tech([18.5, 5.5]) }));
    far.sim.queueCommand(mv(0, HOLD_X));
    const farOut = [...walkOnto(far, 0), ...far.step(2 * HOLD_TICKS).mission];
    expect(rises(farOut)).toHaveLength(1);
    expect(far.runtime.intel).toBe(8 + 30);
  });

  it('a buried unit earns nothing on a rise', () => {
    const w = riseWorld(hold(), { tunnel: true });
    w.sim.queueCommand(mv(0, HOLD_X));
    walkOnto(w, 0);
    w.step(50);
    // Under the plateau at tick 50: its coordinates still name a plateau tile.
    w.sim.putInTunnel(0, 0);
    expect(w.sim.state.tunnelIn[0]).toBe(0);
    expect(onPlateau(w, 0)).toBe(true);
    expect(rises(w.step(2 * HOLD_TICKS).mission)).toHaveLength(0);
    expect(w.runtime.intel).toBe(0);
  });

  it('a drone over a rise earns nothing', () => {
    const w = riseWorld({ starting_force: [{ unit: 'm_hg_air', count: 1, at: [4, 5] }] });
    w.sim.queueCommand(mv(0, HOLD_X));
    const out = [...walkOnto(w, 0), ...w.step(2 * HOLD_TICKS).mission];
    expect(onPlateau(w, 0)).toBe(true);
    expect(rises(out)).toHaveLength(0);
    expect(w.runtime.intel).toBe(0);
  });

  it('a garrisoned unit earns nothing on a rise', () => {
    const w = riseWorld({ starting_force: [{ unit: 'm_hg_garrison', count: 1, at: [4, 5] }] }, { house: true });
    w.sim.queueCommand({ kind: 'garrison', ids: [0], structure: 0 });
    const out: MissionEvent[] = [];
    for (let t = 0; t < 400 && w.sim.state.garrisonedIn[0] < 0; t++) out.push(...w.step(1).mission);
    expect(w.sim.state.garrisonedIn[0]).toBe(0);
    // Its position is the building's centroid: an OPEN tile of the plateau.
    expect(w.sim.state.posX[0] >> 16).toBe(9);
    expect(w.sim.state.posY[0] >> 16).toBe(5);
    expect(w.sim.blocked[5 * w.sim.width + 9]).toBe(0);
    out.push(...w.step(2 * HOLD_TICKS).mission);
    expect(rises(out)).toHaveLength(0);
    expect(w.runtime.intel).toBe(0);
  });

  it('a carried unit earns nothing on a rise', () => {
    // The carrier starts ON the plateau (so it is itself unpaid until it has stood
    // elsewhere); the rider starts off it and climbs aboard there. Its position is
    // the carrier's, a plateau tile, for the rest of the run.
    const w = riseWorld({
      starting_force: [
        { unit: 'm_rider', count: 1, at: [4, 5] },
        { unit: 'm_carrier', count: 1, at: [9.5, 5.5] },
      ],
    });
    w.sim.queueCommand({ kind: 'load', ids: [0], carrier: 1 });
    const out: MissionEvent[] = [];
    for (let t = 0; t < 400 && w.sim.state.carriedBy[0] < 0; t++) out.push(...w.step(1).mission);
    expect(w.sim.state.carriedBy[0]).toBe(1);
    out.push(...w.step(2 * HOLD_TICKS).mission);
    expect(onPlateau(w, 0)).toBe(true);
    expect(rises(out)).toHaveLength(0);
    expect(w.runtime.intel).toBe(0);
  });

  it('a unit that spawned on a rise earns nothing standing there', () => {
    const w = riseWorld({ starting_force: [{ unit: 'm_scout', count: 1, at: [10, 5] }] });
    expect(onPlateau(w, 0)).toBe(true);
    expect(rises(w.step(3 * HOLD_TICKS).mission)).toHaveLength(0);
    // It pays only after it has stood elsewhere and come back.
    w.sim.queueCommand(mv(0, 4.5));
    for (let t = 0; t < 400 && onPlateau(w, 0); t++) w.step(1);
    expect(onPlateau(w, 0)).toBe(false);
    w.sim.queueCommand(mv(0, HOLD_X));
    walkOnto(w, 0);
    expect(rises(w.step(HOLD_TICKS - 2).mission)).toHaveLength(0);
    expect(rises(w.step(1).mission)).toHaveLength(1);
  });

  it('a second unit on a paid rise pays nothing', () => {
    const w = riseWorld({
      starting_force: [SCOUT, { unit: 'm_scout', count: 1, at: [4, 6] }],
    });
    w.sim.queueCommand(mv(0, HOLD_X));
    walkOnto(w, 0);
    expect(rises(w.step(HOLD_TICKS).mission)).toHaveLength(1);
    // A second unit climbs on and holds twice as long.
    w.sim.queueCommand(mv(1, HOLD_X, 6.5));
    const out = [...walkOnto(w, 1), ...w.step(2 * HOLD_TICKS).mission];
    expect(onPlateau(w, 1)).toBe(true);
    expect(rises(out)).toHaveLength(0);
    expect(w.runtime.intel).toBe(30);
  });

  // C-R7, a decision rather than an accident: the hold count belongs to the RISE,
  // not to the unit standing on it. `riseHolder` is scratch rebuilt every tick
  // and only says whether SOME qualifying unit holds the rise this tick. So
  // when A steps off and B steps on within one tick, nothing is reset and the
  // rise still pays when the combined count reaches HIGH_GROUND_HOLD_TICKS.
  // The rise has been held continuously for ten seconds either way; a unit
  // that leaves and returns alone still starts again (the next test).
  it('the hold count belongs to the rise: a same-tick hand-off keeps counting', () => {
    const w = riseWorld({
      starting_force: [SCOUT, { unit: 'm_scout', count: 1, at: [4, 6] }],
    });
    w.sim.queueCommand(mv(0, HOLD_X));
    expect(rises(walkOnto(w, 0))).toHaveLength(0); // A is on: tick 1 of the hold
    expect(onPlateau(w, 1)).toBe(false); // B has been seen off the rise, so it can earn
    expect(rises(w.step(99).mission)).toHaveLength(0); // the count is at 100
    // Between two ticks, A is taken off the plateau and B put on it: the next
    // tick sees B and not A on the rise, with no tick of nobody in between.
    w.sim.teleport(0, fx.from(4.5), fx.from(5.5));
    w.sim.teleport(1, fx.from(HOLD_X), fx.from(6.5));
    expect(onPlateau(w, 0)).toBe(false);
    expect(onPlateau(w, 1)).toBe(true);
    expect(rises(w.step(HOLD_TICKS - 100 - 1).mission)).toHaveLength(0); // 199
    const out = rises(w.step(1).mission);
    expect(out).toHaveLength(1); // 200, 100 ticks of each unit
    expect(out[0].amount).toBe(30);
    expect(w.runtime.intel).toBe(30);
  });

  it('a unit that leaves a rise and comes back starts the count again', () => {
    const w = riseWorld(hold());
    w.sim.queueCommand(mv(0, HOLD_X));
    walkOnto(w, 0);
    expect(rises(w.step(99).mission)).toHaveLength(0);
    w.sim.teleport(0, fx.from(4.5), fx.from(5.5)); // off for a tick: nobody holds it
    expect(rises(w.step(1).mission)).toHaveLength(0);
    w.sim.teleport(0, fx.from(HOLD_X), fx.from(5.5));
    // Back on: tick 1 of a new count, so 100 more ticks do not pay it.
    expect(rises(w.step(HOLD_TICKS - 1).mission)).toHaveLength(0);
    expect(rises(w.step(1).mission)).toHaveLength(1);
  });

  describe('what the player\'s own orders do to a hold (#402, #537)', () => {
    // The enemy stands 8 tiles from the plateau's middle: inside the scout's sight
    // (8) and outside its rifle (7), and outside the 6-tile contest radius.
    const OUT_OF_REACH = tech([18.5, 5.5]);
    const ENEMY = 1;
    const mover = (sweep?: boolean) => ({
      kind: 'attackMove' as const,
      ids: [0],
      x: fx.from(HOLD_X),
      y: fx.from(5.5),
      ...(sweep === undefined ? {} : { sweep }),
    });

    it('a plain attack-mover that identifies an enemy out of reach stays on the rise and is paid', () => {
      const w = riseWorld(hold({ enemy: OUT_OF_REACH }));
      w.sim.queueCommand(mover());
      const out = [...walkOnto(w, 0), ...w.step(2 * HOLD_TICKS).mission];
      expect(w.sim.contactLevel(0, ENEMY)).toBe(2); // it did see him
      expect(onPlateau(w, 0)).toBe(true);
      expect(rises(out)).toHaveLength(1);
    });

    it('an attack-mover ordered with sweep: true walks off and is not paid', () => {
      const w = riseWorld(hold({ enemy: OUT_OF_REACH }));
      w.sim.queueCommand(mover(true));
      const out = [...walkOnto(w, 0), ...w.step(2 * HOLD_TICKS).mission];
      expect(w.sim.contactLevel(0, ENEMY)).toBe(2);
      expect(onPlateau(w, 0)).toBe(false);
      expect(rises(out)).toHaveLength(0);
    });

    it('a halted unit stays on the rise and is paid', () => {
      const w = riseWorld(hold({ enemy: OUT_OF_REACH }));
      // The sweeping order again, halted the tick it reaches its goal, before the
      // sweep can carry it on toward what it remembers.
      w.sim.queueCommand(mover(true));
      const out: MissionEvent[] = [];
      for (let t = 0; t < 400 && w.sim.state.posX[0] < fx.from(HOLD_X); t++) out.push(...w.step(1).mission);
      expect(onPlateau(w, 0)).toBe(true);
      w.sim.queueCommand({ kind: 'halt', ids: [0] });
      out.push(...w.step(2 * HOLD_TICKS).mission);
      expect(w.sim.contactLevel(0, ENEMY)).toBe(2); // it saw him from there
      expect(onPlateau(w, 0)).toBe(true);
      expect(rises(out)).toHaveLength(1);
    });

    it('a unit chasing a focus off a rise is not paid, and its count resets', () => {
      const w = riseWorld(hold({ enemy: OUT_OF_REACH }));
      w.sim.queueCommand(mv(0, HOLD_X));
      walkOnto(w, 0);
      // Well into the hold, and the enemy identified but out of reach.
      expect(rises(w.step(150).mission)).toHaveLength(0);
      expect(w.sim.contactLevel(0, ENEMY)).toBe(2);
      w.sim.queueCommand({ kind: 'attack', ids: [0], target: ENEMY });
      const chase: MissionEvent[] = [];
      for (let t = 0; t < 400 && onPlateau(w, 0); t++) chase.push(...w.step(1).mission);
      expect(onPlateau(w, 0)).toBe(false); // stepFocus walked it off
      chase.push(...w.step(HOLD_TICKS).mission);
      expect(rises(chase)).toHaveLength(0);
      // The count restarted: back on the rise it takes the whole ten seconds again.
      w.sim.queueCommand(mv(0, HOLD_X));
      walkOnto(w, 0);
      expect(rises(w.step(HOLD_TICKS - 2).mission)).toHaveLength(0);
      expect(rises(w.step(1).mission)).toHaveLength(1);
    });
  });

  it('a flat map pays nothing for height', () => {
    // No relief laid: no rise exists, and a unit standing anywhere for a minute earns nothing.
    const w = makeWorld(
      baseMission({
        map: { file: 'none', player_start: [2, 8] },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
        resources: { intel_start: 0 },
        starting_force: [SCOUT],
      }),
    );
    w.sim.queueCommand(mv(0, HOLD_X));
    const out = w.step(60 * TICKS_PER_SECOND);
    expect(rises(out.mission)).toHaveLength(0);
    expect(w.runtime.intel).toBe(0);
  });
});

describe('determinism through the runtime', () => {
  it('two identical mission runs produce identical sim hashes', () => {
    const run = (): number => {
      const w = makeWorld(
        baseMission({
          starting_force: [{ unit: 'm_squad', count: 2, at: [3, 5] }],
          enemy: {
            garrison: [
              { unit: 'm_rpg', count: 1, at: [20, 5], facing_deg: 180, stance: { kind: 'ambush', tiles: 3 } },
              { unit: 'm_tech', count: 1, at: [24, 2], stance: { kind: 'patrol', waypoints: [[24, 2], [24, 9]] } },
            ],
            waves: [{ at_seconds: 3, to: 'push', units: [{ unit: 'm_rpg', count: 1, from: 'north' }] }],
          },
          triggers: [{ on: { kind: 'timer_s', value: 5 }, do: { kind: 'commit', group: 'none', to: 'push' } }],
        }),
        { markers: { north: [24, 9], push: [4, 5] } }
      );
      w.sim.queueCommand({ kind: 'attackMove', ids: [0, 1], x: fx.from(22.0), y: fx.from(5.0) });
      w.step(30 * TICKS_PER_SECOND);
      return w.sim.hash();
    };
    expect(run()).toBe(run());
  });
});

describe('buildings in missions (garrison stance + structure ROE)', () => {
  const HOUSE = { id: 'house', name: 'House', hp_per_tile: 200, garrison_slots: 2, rubble_cover: 2, roe_penalty: 6 };
  const HALL = { id: 'hall', name: 'Civic Hall', hp_per_tile: 300, garrison_slots: 2, rubble_cover: 2, roe_penalty: 30 };

  const HOLDER: UnitTypeJson = {
    id: 'b_inf',
    role: 'infantry',
    hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
    mobility: { speed_tiles_s: 1.5 },
    sensors: { optics: 1, sight_tiles: 9, signature: 0.6 },
    abilities: ['garrison'],
    weapons: [
      { id: 'rifles', type: 'small_arms', range_tiles: 8, effective_range_tiles: 6, accuracy: 0.6, penetration: 8, damage: 15, suppression: 50, rof_per_min: 300 },
    ],
  };

  function buildingWorld(
    partial: Partial<MissionJson>,
    opts: { zones?: Record<string, [number, number, number, number]>; secondHouse?: boolean } = {}
  ): World & { house: number; hall: number; house2: number } {
    const sim = new Sim({ seed: 3, width: 28, height: 14, capacity: 24 });
    const ids = new Map<string, number>();
    for (const t of [SQUAD, HOLDER]) ids.set(t.id, sim.addUnitType(t));
    const ht = sim.addStructureType(HOUSE);
    const mt = sim.addStructureType(HALL);
    const rect = (typeIdx: number, x: number, y: number, w: number, h: number): number => {
      const tiles: number[] = [];
      for (let ty = y; ty < y + h; ty++) for (let tx = x; tx < x + w; tx++) tiles.push(ty * sim.width + tx);
      return sim.addStructure(typeIdx, tiles);
    };
    const house = rect(ht, 14, 6, 2, 2);
    const hall = rect(mt, 20, 6, 2, 2);
    // Only on request: an extra building changes pathing for every test here.
    const house2 = opts.secondHouse === true ? rect(ht, 14, 10, 2, 2) : -1;
    const runtime = new MissionRuntime(sim, baseMission(partial), {
      typeIdOf: (u) => {
        const t = ids.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: {},
      zones: opts.zones ?? {},
    });
    runtime.start();
    return {
      sim,
      runtime,
      house,
      hall,
      house2,
      step: (ticks: number) => {
        const out: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
        for (let i = 0; i < ticks; i++) {
          const se = sim.tick();
          out.sim.push(...se);
          out.mission.push(...runtime.step(se));
        }
        return out;
      },
    };
  }

  it('a mission can post defenders inside a building', () => {
    const w = buildingWorld({
      enemy: {
        garrison: [
          {
            unit: 'b_inf',
            count: 2,
            at: [13, 6],
            facing_deg: 180,
            stance: { kind: 'garrison', building: [14, 6] },
          },
        ],
      },
    });
    w.step(15 * TICKS_PER_SECOND);
    expect(w.sim.structures.occupants[w.house]).toBe(2);
    expect(w.sim.state.garrisonedIn[0]).toBe(w.house);
  });

  it('levelling a building costs ROE, weighted by what it was', () => {
    const w = buildingWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 6] }],
      roe: { enabled: true },
    });
    expect(w.runtime.roeScore).toBe(100);
    // Player brings the house down: a modest political cost.
    const houseDown: SimEvent = { kind: 'structureDestroyed', tick: 1, structure: w.house, by: 0 };
    let out = w.runtime.step([houseDown]);
    expect(out.filter((e) => e.kind === 'roe').length).toBe(1);
    expect(w.runtime.roeScore).toBe(94);

    // The hall is a different order of mistake.
    const hallDown: SimEvent = { kind: 'structureDestroyed', tick: 2, structure: w.hall, by: 0 };
    out = w.runtime.step([hallDown]);
    expect(w.runtime.roeScore).toBe(64);
    const ev = out.find((e) => e.kind === 'roe');
    expect(ev?.kind === 'roe' && ev.reason).toContain('Hall');
  });

  it('the enemy demolishing its own town is not the player\'s ROE problem', () => {
    const w = buildingWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 6] }],
      enemy: { garrison: [{ unit: 'b_inf', count: 1, at: [24, 10] }] },
      roe: { enabled: true },
    });
    const byEnemy: SimEvent = { kind: 'structureDestroyed', tick: 1, structure: w.house, by: 1 };
    const out = w.runtime.step([byEnemy]);
    expect(out.filter((e) => e.kind === 'roe').length).toBe(0);
    expect(w.runtime.roeScore).toBe(100);
  });

  it('razing what a raze objective names costs no Conduct; the house next door still does', () => {
    // Wadi Halam V, 2026-10-07: the depot's seven structures are the `raze`
    // primary, and levelling them cost 19 Conduct -- the order itself, billed
    // as carelessness. Collateral is still judged: a house OUTSIDE the zone.
    const w = buildingWorld(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 6] }],
        objectives: [{ id: 'level_it', type: 'raze', primary: true, target: 'depot', seconds: 300 }],
        roe: { enabled: true, structure_penalty_mult: 1 },
      },
      { zones: { depot: [14, 6, 2, 2] }, secondHouse: true }
    );
    expect(w.runtime.roeScore).toBe(100);
    const targetDown = w.runtime.step([{ kind: 'structureDestroyed', tick: 1, structure: w.house, by: 0 }]);
    expect(targetDown.filter((e) => e.kind === 'roe').length).toBe(0);
    expect(w.runtime.roeScore).toBe(100);

    const collateral = w.runtime.step([{ kind: 'structureDestroyed', tick: 2, structure: w.house2, by: 0 }]);
    expect(collateral.filter((e) => e.kind === 'roe').length).toBe(1);
    expect(w.runtime.roeScore).toBe(94);
  });

  it('structure_penalty_mult scales the cost, and 0 turns it off', () => {
    const w = buildingWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 6] }],
      roe: { enabled: true, structure_penalty_mult: 0 },
    });
    w.runtime.step([{ kind: 'structureDestroyed', tick: 1, structure: w.hall, by: 0 }]);
    expect(w.runtime.roeScore).toBe(100);
  });

  // GH-3031 (the player's breach, design section 5): a breach leaves the building standing and costs a third of levelling
  // it, rounded half up, after the mission's multiplier. The house is 6 to level and the hall 30.
  // Mutations: the full price billed; the multiplier skipped; the half-up dropped (a floor); the raze exemption dropped;
  // the enemy's breach billed.
  it('a breach costs a third of levelling: 2 for the house, 10 for the hall, and each breach is billed', () => {
    const w = buildingWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 6] }],
      roe: { enabled: true },
    });
    let out = w.runtime.step([{ kind: 'structureBreached', tick: 1, structure: w.house, by: 0 }]);
    expect(out.filter((e) => e.kind === 'roe').length).toBe(1);
    expect(w.runtime.roeScore).toBe(98);
    out = w.runtime.step([{ kind: 'structureBreached', tick: 2, structure: w.hall, by: 0 }]);
    expect(w.runtime.roeScore).toBe(88);
    const ev = out.find((e) => e.kind === 'roe');
    expect(ev?.kind === 'roe' && ev.penalty).toBe(10);
    expect(ev?.kind === 'roe' && ev.reason).toBe('Hall breached');
    // A second breach of the same hall is billed again.
    w.runtime.step([{ kind: 'structureBreached', tick: 3, structure: w.hall, by: 0 }]);
    expect(w.runtime.roeScore).toBe(78);
  });

  it('the enemy\'s breach is not the player\'s to pay for', () => {
    const w = buildingWorld({
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 6] }],
      enemy: { garrison: [{ unit: 'b_inf', count: 1, at: [24, 10] }] },
      roe: { enabled: true },
    });
    const out = w.runtime.step([{ kind: 'structureBreached', tick: 1, structure: w.house, by: 1 }]);
    expect(out.filter((e) => e.kind === 'roe').length).toBe(0);
    expect(w.runtime.roeScore).toBe(100);
  });

  it('a breach is billed after the multiplier: the hall costs 20 at 2, the house 1 at one half, and nothing at 0', () => {
    const at = (mult: number, structure: 'house' | 'hall'): number => {
      const w = buildingWorld({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 6] }],
        roe: { enabled: true, structure_penalty_mult: mult },
      });
      w.runtime.step([{ kind: 'structureBreached', tick: 1, structure: w[structure], by: 0 }]);
      return 100 - w.runtime.roeScore;
    };
    expect(at(2, 'hall')).toBe(20);
    expect(at(2, 'house')).toBe(4);
    // 3 to level at one half: a third is 1.
    expect(at(0.5, 'house')).toBe(1);
    // Half up: 7.5 to level at one quarter, a third is 2.5, billed as 3; 4.5 at 0.15, a third is 1.5, billed as 2.
    expect(at(0.25, 'hall')).toBe(3);
    expect(at(0.15, 'hall')).toBe(2);
    // And down: 1.2 to level at one fifth, a third is 0.4, and nothing is billed.
    expect(at(0.2, 'house')).toBe(0);
    expect(at(0, 'hall')).toBe(0);
  });

  it('breaching a raze target costs nothing, and the raze stays open', () => {
    const w = buildingWorld(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 6] }],
        objectives: [{ id: 'level_it', type: 'raze', primary: true, target: 'depot', seconds: 300 }],
        roe: { enabled: true, structure_penalty_mult: 1 },
      },
      { zones: { depot: [14, 6, 2, 2] }, secondHouse: true }
    );
    const onTarget = w.runtime.step([{ kind: 'structureBreached', tick: 1, structure: w.house, by: 0 }]);
    expect(onTarget.filter((e) => e.kind === 'roe').length).toBe(0);
    expect(w.runtime.roeScore).toBe(100);
    expect(w.runtime.objectiveStatus('level_it')).toBe('active');
    // The house next door is still judged.
    w.runtime.step([{ kind: 'structureBreached', tick: 2, structure: w.house2, by: 0 }]);
    expect(w.runtime.roeScore).toBe(98);
  });
});

// Mounted delivery (GDD §6). The mission is the only way an AI-driven transport
// ever has passengers: every other route into `passengers[]` is a player command.
describe('mounted delivery', () => {
  const delivery = (over = false): MissionJson =>
    baseMission({
      enemy: {
        garrison: [
          {
            unit: 'm_carrier',
            count: 1,
            at: [20.5, 6.5],
            group: 'flankers',
            passengers: over
              ? [{ unit: 'm_rider', count: 3 }]
              : [{ unit: 'm_rider', count: 1, group: 'flank_rpg' }],
          },
        ],
      },
      triggers: [
        { id: 'drop', on: { kind: 'timer_s', value: 4 }, do: { kind: 'dismount', group: 'flankers' } },
      ],
    });

  it('spawns the carrier with its passengers already aboard', () => {
    const { sim } = makeWorld(delivery());
    const tech = allIds(sim).find(
      (i) => sim.state.alive[i] === 1 && sim.passengerCount(i) > 0,
    );
    expect(tech).toBeDefined();
    expect(sim.passengerCount(tech as number)).toBe(1);
    const rider = allIds(sim).find((i) => sim.state.carriedBy[i] === tech);
    expect(rider).toBeDefined();
    // Aboard, not walking to it: no boarding delay for an authored load.
    expect(sim.state.posX[rider as number]).toBe(sim.state.posX[tech as number]);
  });

  it('puts them on the ground when the dismount trigger fires', () => {
    const { sim, step } = makeWorld(delivery());
    const tech = allIds(sim).find((i) => sim.passengerCount(i) > 0) as number;
    step(3 * TICKS_PER_SECOND);
    expect(sim.passengerCount(tech)).toBe(1); // not yet
    step(3 * TICKS_PER_SECOND);
    expect(sim.passengerCount(tech)).toBe(0);
    const rider = allIds(sim).find(
      (i) => sim.state.alive[i] === 1 && sim.state.carriedBy[i] === -1 && i !== tech,
    );
    expect(rider).toBeDefined();
  });

  it('dismount fires harmlessly when nobody is aboard', () => {
    // Firing twice, or after the carrier was killed on the way in, is ordinary
    // play rather than an error — and the squad has already bailed out shaken.
    const { sim, step } = makeWorld(delivery());
    const tech = allIds(sim).find((i) => sim.passengerCount(i) > 0) as number;
    step(6 * TICKS_PER_SECOND);
    expect(sim.passengerCount(tech)).toBe(0);
    expect(() => step(3 * TICKS_PER_SECOND)).not.toThrow();
  });

  it('throws on an over-capacity load rather than half-filling the truck', () => {
    // A mission that quietly delivers two of three squads is a bug that only
    // shows up in playtesting. validate:data is meant to catch this first; this is
    // the backstop proving it has to.
    expect(() => makeWorld(delivery(true))).toThrow(/seat/i);
  });
});

// GH-698 Task 6 (R8): the same trigger on an air carrier. No mission.ts change:
// the runtime queues `unload`, and the sim lands the carrier before it opens.
describe('mounted delivery by air', () => {
  const airDelivery = (): MissionJson =>
    baseMission({
      enemy: {
        garrison: [
          {
            unit: 'm_heli',
            count: 1,
            at: [14.5, 6.5],
            group: 'lift',
            passengers: [{ unit: 'm_rider', count: 3 }],
          },
        ],
      },
      triggers: [{ id: 'drop', on: { kind: 'timer_s', value: 4 }, do: { kind: 'dismount', group: 'lift' } }],
    });
  const heliOf = (sim: Sim): number =>
    allIds(sim).find((i) => sim.state.alive[i] === 1 && sim.passengerCount(i) > 0) as number;

  it('lands the airborne carrier first, then everyone is out', () => {
    const { sim, step } = makeWorld(airDelivery());
    const heli = heliOf(sim);
    expect(sim.passengerCount(heli)).toBe(3);
    expect(sim.state.airState[heli]).toBe(0); // AIR_AIRBORNE
    // timer_s 4 fires at tick 80; the unload then lands the carrier (AIR_LAND_TICKS
    // 40 after it arrives, which is at once: it is already over its own tile).
    let landedAt = -1;
    let outAt = -1;
    for (let t = 1; t <= 200; t++) {
      step(1);
      if (landedAt < 0 && sim.state.airState[heli] === 2) landedAt = t; // AIR_LANDED
      if (outAt < 0 && sim.passengerCount(heli) === 0) outAt = t;
      if (landedAt < 0) expect(sim.passengerCount(heli)).toBe(3); // nobody out while in the air
    }
    expect(landedAt).toBeGreaterThan(80 + 40); // trigger tick + a whole landing
    expect(outAt).toBe(landedAt); // all out in the tick it is LANDED
    const out = allIds(sim).filter(
      (i) => sim.state.alive[i] === 1 && sim.state.carriedBy[i] === -1 && i !== heli,
    );
    expect(out.length).toBe(3);
  });

  it('a buried carrier is still skipped by the runtime filter', () => {
    const { sim, step } = makeWorld(airDelivery(), undefined, (s) => {
      s.addTunnel({ id: 'tn_air6', points: [[2, 2], [8, 2]], dig_tiles_per_s: 1 });
    });
    const heli = heliOf(sim);
    // Bury it: tunnelIn >= 0 is what the runtime filter (and the sim) read. Nobody
    // dismounts into solid earth, and the carrier never starts to land.
    sim.putInTunnel(heli, 0);
    step(6 * TICKS_PER_SECOND);
    expect(sim.state.airState[heli]).toBe(0);
  });
});

// The carry-over spine (GDD §4, "carry-over is the system"). Intel is a set of
// authored placement tags, because entities do not survive a mission boundary -- the
// only durable handle is what the author wrote.
//
// Tested through behaviour rather than through the runtime's private sets. The first
// draft of these tests reached for `sim.stanceForTest()` and `sim.identifiedForTest()`,
// which do not exist and should not: pre-reveal is observable because a `locate`
// objective on a marked tag completes immediately, and a disarmed ambush is observable
// because the ambusher stops holding its fire.
describe('intel carry-over', () => {
  const mission = (partial: Partial<MissionJson> = {}): MissionJson =>
    baseMission({
      ledger: { requires: ['intel.marked_positions'], produces: ['intel.marked_positions'] },
      // baseMission ships no starting force; each test supplies its own. Without one
      // there is nobody for an ambusher to spring on, and every assertion about
      // engagement passes or fails for the wrong reason.
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
      enemy: {
        garrison: [
          // Two tiles off the squad above, well inside its own 3-tile trigger, so an
          // ambusher springs at once and a disarmed one has nothing to spring.
          { unit: 'm_rpg', count: 1, at: [5.0, 5.0], tag: 'ambush_west',
            stance: { kind: 'ambush', tiles: 3 } },
          { unit: 'm_squad', count: 1, at: [24.5, 9.5] },
        ],
      },
      ...partial,
    });

  // `ambushSprung` is the unambiguous observable: it can only fire if the unit was
  // ambushing in the first place. An earlier draft counted `fire` events instead, and
  // measured nothing -- neither world fired inside 20s, because whether a unit shoots
  // depends on far more than its stance.
  const sprung = (out: { sim: SimEvent[] }): number =>
    out.sim.filter((e) => e.kind === 'ambushSprung').length;

  it('produces the tag of a placement the player identified', () => {
    const world = makeWorld(mission());
    const out = world.step(25 * TICKS_PER_SECOND);
    const end = out.mission.find((e) => e.kind === 'missionEnd');
    if (end) {
      const marked = (end.ledger?.['intel.marked_positions'] ?? []) as string[];
      // Only declared tags can ever appear; the untagged placement cannot.
      for (const t of marked) expect(t).toBe('ambush_west');
    }
  });

  it('completes a locate objective immediately for a pre-marked tag', () => {
    const withLocate = mission({
      objectives: [{ id: 'find', type: 'locate', target: 'ambush_west', primary: true }],
    });
    const cold = makeWorld(withLocate);
    const warm = makeWorld(withLocate, { ledger: { 'intel.marked_positions': ['ambush_west'] } });
    // A couple of ticks is enough: pre-reveal happens at spawn, not by looking.
    const coldOut = cold.step(4);
    const warmOut = warm.step(4);
    const done = (out: { mission: MissionEvent[] }) =>
      out.mission.some((e) => e.kind === 'objective' && e.id === 'find' && e.status === 'complete');
    expect(done(warmOut)).toBe(true);
    expect(done(coldOut)).toBe(false);
  });

  it('pre-marks in the sim, not only in the objective bookkeeping', () => {
    // The objective above is satisfied by MissionRuntime's own `identified` set. The
    // renderer and the combat model read the sim's contact state instead, and the first
    // implementation wrote only the former: the objective completed while the emplacement
    // stayed invisible on screen, with the test above green. So assert the other book.
    const cold = makeWorld(mission());
    const warm = makeWorld(mission(), { ledger: { 'intel.marked_positions': ['ambush_west'] } });
    const ambusher = 1;
    expect(cold.sim.contactLevel(0, ambusher)).toBe(0);
    expect(warm.sim.contactLevel(0, ambusher)).toBe(2);
  });

  it('a marked ambusher stops holding its fire', () => {
    const authored = makeWorld(mission());
    const known = makeWorld(mission(), { ledger: { 'intel.marked_positions': ['ambush_west'] } });
    const a = authored.step(10 * TICKS_PER_SECOND);
    const k = known.step(10 * TICKS_PER_SECOND);
    // Knowing where the ambush is removes the surprise, not the enemy.
    expect(sprung(a)).toBeGreaterThan(0);
    expect(sprung(k)).toBe(0);
  });

  it('an empty ledger leaves the authored mission exactly as written', () => {
    const authored = makeWorld(mission());
    const out = authored.step(10 * TICKS_PER_SECOND);
    // Still an ambusher, so it still springs -- the authored mission is untouched.
    expect(sprung(out)).toBeGreaterThan(0);
  });

  it('accumulates rather than replaces, so a later mission cannot un-know', () => {
    const world = makeWorld(mission(), {
      ledger: { 'intel.marked_positions': ['seen_in_mission_one'] },
    });
    const out = world.step(25 * TICKS_PER_SECOND);
    const end = out.mission.find((e) => e.kind === 'missionEnd');
    if (end) {
      const marked = (end.ledger?.['intel.marked_positions'] ?? []) as string[];
      expect(marked).toContain('seen_in_mission_one');
    }
  });
});

describe('external objective completion', () => {
  it('completes an active objective and ends the mission through the normal path', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        objectives: [{ id: 'work_up', type: 'survive_until', primary: true, seconds: 600 }],
      })
    );
    expect(w.runtime.completeObjective('work_up')).toBe(true);
    const out = w.step(1);
    expect(
      out.mission.some((e) => e.kind === 'objective' && e.id === 'work_up' && e.status === 'complete')
    ).toBe(true);
    const ends = out.mission.filter(
      (e): e is Extract<MissionEvent, { kind: 'missionEnd' }> => e.kind === 'missionEnd'
    );
    expect(ends).toHaveLength(1);
    expect(ends[0].result).toBe('victory');
    expect(ends[0].survivors).toEqual(['m_squad']);
  });

  it('rejects unknown ids, already-complete objectives, and calls after the end', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        objectives: [{ id: 'work_up', type: 'survive_until', primary: true, seconds: 600 }],
      })
    );
    expect(w.runtime.completeObjective('no_such_objective')).toBe(false);
    expect(w.runtime.completeObjective('work_up')).toBe(true);
    expect(w.runtime.completeObjective('work_up')).toBe(false); // no longer active
    w.step(1); // mission ends
    expect(w.runtime.result).toBe('victory');
    expect(w.runtime.completeObjective('work_up')).toBe(false); // ended
  });
});

describe('ROE ratings per mission', () => {
  const roeMission = (id: string): MissionJson =>
    baseMission({
      id,
      ledger: { requires: [], produces: ['roe.mission_ratings', 'campaign.completed_missions'] },
      starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
      objectives: [{ id: 'win', type: 'survive_until', seconds: 1, primary: true }],
    });

  const finish = (id: string, ledger: LedgerData): LedgerData => {
    const w = makeWorld(roeMission(id), { ledger });
    for (let t = 0; t < 5 * TICKS_PER_SECOND; t++) {
      const out = w.step(1);
      for (const e of out.mission) if (e.kind === 'missionEnd') return e.ledger;
    }
    throw new Error(`mission ${id} never ended`);
  };

  it('records a rating per mission, keyed by mission id', () => {
    const out = finish('m_one', {});
    expect(out['roe.mission_ratings']).toBeDefined();
    expect(Object.keys(out['roe.mission_ratings'] as Record<string, number>)).toEqual(['m_one']);
  });

  it('accumulates an entry per mission played', () => {
    const both = finish('m_two', finish('m_one', {}));
    const ratings = both['roe.mission_ratings'] as Record<string, number>;
    expect(Object.keys(ratings).sort()).toEqual(['m_one', 'm_two']);
  });

  it('does not average in the sim at all -- no cumulative key is produced', () => {
    // An average is division, and @lions/sim bans floating point. campaignRoe does this
    // for display; unlockReason gates on it by integer comparison.
    expect(finish('m_one', {})['roe.cumulative_rating']).toBeUndefined();
  });

  it('leaves a legacy cumulative rating in the incoming ledger untouched', () => {
    // Saves written before this change carry the old key. The sim neither reads nor
    // rewrites it, and both readers fall back to it.
    const out = finish('m_one', { 'roe.cumulative_rating': 64 });
    expect(out['roe.mission_ratings']).toBeDefined();
  });

  it('keeps the better rating when a mission is replayed, never the newer one', () => {
    // Seed a rating this run cannot beat, then replay: the entry must not fall.
    const seeded: LedgerData = { 'roe.mission_ratings': { m_one: 100 } };
    const out = finish('m_one', seeded);
    expect((out['roe.mission_ratings'] as Record<string, number>).m_one).toBe(100);
  });

  it('cannot be farmed: replaying one mission leaves every other entry alone', () => {
    const seeded: LedgerData = { 'roe.mission_ratings': { m_one: 20, m_two: 90 } };
    const out = finish('m_one', seeded);
    const ratings = out['roe.mission_ratings'] as Record<string, number>;
    expect(ratings.m_two).toBe(90);
    expect(Object.keys(ratings).sort()).toEqual(['m_one', 'm_two']);
  });

  it('is order-independent, so the same campaign always reads the same', () => {
    const ab = finish('m_two', finish('m_one', {}))['roe.mission_ratings'];
    const ba = finish('m_one', finish('m_two', {}))['roe.mission_ratings'];
    // Same keys AND same serialisation: the object is rebuilt in sorted key order, so a
    // save file cannot differ by play order.
    expect(JSON.stringify(ab)).toBe(JSON.stringify(ba));
  });


});


describe('placements cannot spawn inside a building', () => {
  /** A world with one 2x2 building at (10,5)-(11,6), and a mission that has not
   *  started yet — so a test can choose where to put a placement relative to it. */
  function walledWorld(mission: MissionJson, ctx?: Partial<MissionContext>) {
    const sim = new Sim({ seed: 3, width: 28, height: 12, capacity: 32 });
    const ids = new Map<string, number>();
    for (const t of [SQUAD, CIVILIANS]) ids.set(t.id, sim.addUnitType(t));
    const wall = sim.addStructureType({ id: 'wall', hp_per_tile: 90, garrison_slots: 0 });
    // Tile indices for (10,5), (11,5), (10,6), (11,6).
    sim.addStructure(wall, [5 * 28 + 10, 5 * 28 + 11, 6 * 28 + 10, 6 * 28 + 11]);
    const runtime = new MissionRuntime(sim, mission, {
      typeIdOf: (u) => {
        const t = ids.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: {},
      zones: {},
      ...ctx,
    });
    return { sim, runtime };
  }

  it('refuses a placement whose own tile is a building', () => {
    const w = walledWorld(
      baseMission({ starting_force: [{ unit: 'm_squad', count: 1, at: [10, 5] }] })
    );
    expect(() => w.runtime.start()).toThrow(/m_squad/);
    expect(() => w.runtime.start()).toThrow(/\(10,5\)/);
  });

  it('refuses a placement whose SPREAD sibling lands in a building, though its own tile is clear', () => {
    // count 3 spreads to +0, +1.25 and +2.5 tiles east. Declared at (8,5): the
    // third body lands on (10,5), which is the building. This is the exact shape
    // of the bug that trapped a civilian in a mosque -- the declared tile is fine.
    const w = walledWorld(
      baseMission({ starting_force: [{ unit: 'm_squad', count: 3, at: [8, 5] }] })
    );
    expect(() => w.runtime.start()).toThrow(/m_squad/);
    // The message must name the offending body, not just the placement.
    expect(() => w.runtime.start()).toThrow(/\(10,5\)/);
  });

  it('allows a placement whose whole spread is clear ground', () => {
    const w = walledWorld(
      baseMission({ starting_force: [{ unit: 'm_squad', count: 3, at: [2, 2] }] })
    );
    expect(() => w.runtime.start()).not.toThrow();
  });

  it('exempts a garrisoning placement — it is entering the building, not trapped in it', () => {
    // Posting a squad at the doorway is normal authoring, and a count-2 spread
    // legitimately puts the second body on the building's own tile. The unit
    // walks in on the first ticks, so this must stay allowed.
    const w = walledWorld(
      baseMission({
        enemy: {
          garrison: [
            {
              unit: 'm_squad',
              count: 2,
              at: [9, 5],
              stance: { kind: 'garrison', building: [10, 5] },
            },
          ],
        },
      })
    );
    expect(() => w.runtime.start()).not.toThrow();
  });

  it('checks civilians too — they are the ones who get trapped', () => {
    const w = walledWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [2, 2] }],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [11, 6] }] },
      })
    );
    expect(() => w.runtime.start()).toThrow(/m_civ/);
  });
});

// `raze`: "level every building in this zone." Exercised through the real
// command path (queueCommand({ kind: 'demolish', ... })) rather than by
// poking sim internals -- destroyStructure/damageStructure are private, and
// the whole point of the objective is to observe what that command produces.
describe('raze objective', () => {
  const RAZE_DEMO: UnitTypeJson = {
    id: 'raze_demo',
    role: 'engineer',
    hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
    mobility: { speed_tiles_s: 1.2 },
    sensors: { optics: 1.0, sight_tiles: 8, signature: 0.6 },
    abilities: ['demolish'],
    demolition_time_s: 1.0, // 20 ticks once in range
    weapons: [],
  };
  const RAZE_SHED = { id: 'raze_shed', hp_per_tile: 100 };

  /** x, y, w, h in tiles: covers (10,10)-(13,13). */
  const DEPOT_ZONE = [10, 10, 4, 4] as const;

  /** Depot zone holding two one-tile structures (ids 0, 1), plus whatever the
   *  options ask for. Structures and their would-be demolishers are placed so
   *  none of their footprints or spawn tiles overlap.
   *
   *  - `outsider`: a third structure well outside the zone.
   *  - `straddle`: a third, two-tile structure with exactly one tile inside
   *    the zone and one outside -- the boundary case for "the zone's tile
   *    scan finds a structure by any one of its tiles."
   *  - `zone`: point the objective's `target` at this (unregistered) zone
   *    name instead of 'depot'.
   *  - `empty`: skip the two normal structures, so the zone holds nothing.
   *
   *  Note on adjacency: these structures sit well inside `DEMO_RANGE_SQ` (4.0
   *  tile^2, structures.ts) of one another. A demolisher whose designated
   *  target has already fallen does not despawn -- `demolishOrder` resets to
   *  -1 (sim.ts) and it falls into the automatic nearest-structure search
   *  (sim.ts), so it *will* pick up a neighbour with no order given. Spacing
   *  does not guard against this; nothing here does. What actually keeps
   *  `raze()` calls independent is that no `sim.tick()` runs between one
   *  `raze()` returning and the next assertion -- the leftover demolisher
   *  only acts on ticks a *later* `raze()` call or `step()` supplies, by
   *  which point the test has already read the state it cares about. Adding
   *  a bare `sim.tick()` before an assertion would let a leftover demolisher
   *  finish off a structure no test asked it to touch. */
  function razeWorld(opts: { outsider?: boolean; straddle?: boolean; zone?: string; empty?: boolean } = {}) {
    const sim = new Sim({ seed: 7, width: 32, height: 32, capacity: 16 });
    const st = sim.addStructureType(RAZE_SHED);
    const demo = sim.addUnitType(RAZE_DEMO);

    const structs: { id: number; spawnX: number; spawnY: number }[] = [];
    if (!opts.empty) {
      structs.push({ id: sim.addStructure(st, [11 * sim.width + 11]), spawnX: 12.5, spawnY: 11.5 });
      structs.push({ id: sim.addStructure(st, [12 * sim.width + 12]), spawnX: 13.5, spawnY: 12.5 });
    }
    if (opts.outsider) {
      structs.push({ id: sim.addStructure(st, [25 * sim.width + 25]), spawnX: 26.5, spawnY: 25.5 });
    }
    if (opts.straddle) {
      // Tile x=13 is inside the zone (x in [10,14)); x=14 is not.
      const tiles = [10 * sim.width + 13, 10 * sim.width + 14];
      structs.push({ id: sim.addStructure(st, tiles), spawnX: 15.5, spawnY: 10.5 });
    }

    const mission: MissionJson = {
      id: 'raze_test',
      map: { file: 'none' },
      ledger: { requires: [], produces: [] },
      objectives: [{ id: 'win', type: 'raze', primary: true, target: opts.zone ?? 'depot' }],
    };
    const rt = new MissionRuntime(sim, mission, {
      typeIdOf: (u) => {
        if (u !== RAZE_DEMO.id) throw new Error(`unknown unit ${u}`);
        return demo;
      },
      markers: {},
      zones: { depot: DEPOT_ZONE },
    });
    rt.start();

    /** Spawn a demolisher beside structure `i` (in placement order above) and
     *  order it to demolish, then tick until the structure falls or the
     *  budget runs out. */
    const raze = (i: number): void => {
      const target = structs[i];
      const id = sim.spawn(demo, 0, fx.from(target.spawnX), fx.from(target.spawnY));
      sim.queueCommand({ kind: 'demolish', ids: [id], structure: target.id });
      for (let n = 0; n < 200 && sim.structures.alive[target.id] === 1; n++) sim.tick();
    };

    return { sim, rt, raze, structs };
  }

  it('completes when every structure in the zone is dead', () => {
    const { sim, rt, raze } = razeWorld(); // depot zone holds 2 structures
    expect(rt.objectiveList[0].status).toBe('active');
    raze(0);
    rt.step([]);
    expect(rt.objectiveList[0].status).toBe('active'); // one still standing
    raze(1);
    rt.step([]);
    expect(rt.objectiveList[0].status).toBe('complete');
    expect(sim.structures.alive[0]).toBe(0);
    expect(sim.structures.alive[1]).toBe(0);
  });

  it('is not completed by a structure outside the zone', () => {
    const { sim, rt, raze, structs } = razeWorld({ outsider: true });
    expect(sim.structures.alive[structs[2].id]).toBe(1); // premise: outsider stands untouched
    raze(0);
    raze(1);
    rt.step([]);
    expect(rt.objectiveList[0].status).toBe('complete'); // outsider irrelevant
  });

  // The brief's original version of this test destroyed nothing and asserted
  // 'active', which holds no matter what the code does. This version proves
  // the straddler is actually in the target set: the zone's two normal
  // structures going down first must NOT complete the objective, and only
  // razing the straddler on top of that does.
  it('counts a structure with only one tile inside the zone', () => {
    const { rt, raze } = razeWorld({ straddle: true });
    raze(0);
    raze(1);
    rt.step([]);
    expect(rt.objectiveList[0].status).toBe('active'); // the straddler still stands
    raze(2);
    rt.step([]);
    expect(rt.objectiveList[0].status).toBe('complete'); // now every tile-owner is down
  });

  it('counts a structure destroyed by the enemy', () => {
    // The objective asks whether the depot is down, not who dropped it. An
    // enemy demolisher works exactly like a player one; only the spawn side differs.
    const { sim, rt } = razeWorld();
    const enemyDemo = sim.addUnitType({ ...RAZE_DEMO, id: 'raze_demo_enemy' });
    const a = sim.spawn(enemyDemo, 1, fx.from(12.5), fx.from(11.5));
    const b = sim.spawn(enemyDemo, 1, fx.from(13.5), fx.from(12.5));
    sim.queueCommand({ kind: 'demolish', ids: [a], structure: 0 });
    sim.queueCommand({ kind: 'demolish', ids: [b], structure: 1 });
    for (let n = 0; n < 200 && (sim.structures.alive[0] === 1 || sim.structures.alive[1] === 1); n++) {
      sim.tick();
    }
    rt.step([]);
    expect(rt.objectiveList[0].status).toBe('complete');
  });

  it('throws when the zone does not resolve', () => {
    expect(() => razeWorld({ zone: 'nowhere' })).toThrow(/needs a valid zone/);
  });

  it('throws when the zone holds no structures', () => {
    expect(() => razeWorld({ empty: true })).toThrow(/would complete on the first tick/);
  });
});

// Issue #87. `raze` sets `complete` and never `failed`, and `checkEnd` ends a
// mission only on a player wipe, an ROE collapse, or a FAILED primary. So a raze
// primary that can no longer be completed leaves the player alive, the ROE fine,
// the objective unreachable, and no end condition at all -- unwinnable and
// unlosable at the same time.
//
// It is reachable because the routes to an UNOCCUPIED structure are narrow, and
// every one of these was read off sim.ts rather than assumed: no command orders
// gunfire at a structure (`demolish` is the only structure-targeting command);
// the automatic structure-fire path needs a hostile inside, because
// selectStructureTarget gates on stOccupants; selectBreachTarget returns -1 for
// side 0 by design ("breaching on our side is a decision"); and a called strike
// costs intel a mission need not grant -- wadi_halam_5_depot grants none. That
// leaves the `demolish` order, which needs a unit that has the ability.
describe('a raze objective that has become impossible', () => {
  const SHED = { id: 'stall_shed', hp_per_tile: 100 };
  const ZONE = [10, 10, 4, 4] as const;
  /** No `demolish` in its abilities: it cannot ever satisfy a raze objective. */
  const RIFLEMAN: UnitTypeJson = {
    id: 'stall_rifles',
    role: 'infantry',
    hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
    mobility: { speed_tiles_s: 1.2 },
    sensors: { optics: 1.0, sight_tiles: 8, signature: 0.6 },
    weapons: [],
  };

  function stalled() {
    const sim = new Sim({ seed: 11, width: 32, height: 32, capacity: 16 });
    const st = sim.addStructureType(SHED);
    const rifles = sim.addUnitType(RIFLEMAN);
    const shed = sim.addStructure(st, [11 * sim.width + 11]);
    const mission: MissionJson = {
      id: 'stall_test',
      map: { file: 'none' },
      ledger: { requires: [], produces: [] },
      // A deadline, which validate_data.mjs requires on any primary raze.
      objectives: [{ id: 'level_it', type: 'raze', primary: true, target: 'depot', seconds: 60 }],
    };
    const rt = new MissionRuntime(sim, mission, {
      typeIdOf: (u) => {
        if (u !== RIFLEMAN.id) throw new Error(`unknown unit ${u}`);
        return rifles;
      },
      markers: {},
      zones: { depot: ZONE },
    });
    rt.start();
    // A survivor with no way to bring anything down. The player is not wiped,
    // so `checkEnd` will not defeat them; the shed cannot fall, so the primary
    // cannot complete.
    sim.spawn(rifles, 0, fx.from(2.5), fx.from(2.5));
    return { sim, rt, shed };
  }

  it('shows the raze deadline as a countdown -- Tel Marum II was lost on a clock nobody could see', () => {
    // Until 2026-09-06 `ticksLeft` was computed for survive/evacuate/hold/
    // capture and not for raze or collapse, so a raze primary's `seconds`
    // ran down with no clock anywhere in the view.
    const { sim, rt } = stalled();
    for (let t = 0; t < 20; t++) {
      sim.tick();
      rt.step([]);
    }
    const view = rt.objectiveList.find((o) => o.id === 'level_it');
    expect(view?.ticksLeft).toBe(60 * TICKS_PER_SECOND - 20);
  });

  it('ends the mission instead of running for ever', () => {
    const { sim, rt, shed } = stalled();
    for (let t = 0; t < 90 * TICKS_PER_SECOND; t++) {
      sim.tick();
      rt.step([]);
    }
    // The shed is still standing, so the objective cannot have completed.
    expect(sim.structures.alive[shed]).toBe(1);
    expect(rt.objectiveList[0].status).toBe('failed');
    expect(rt.result).toBe('defeat');
  });

  it('but a deadline met in time does not fail the objective', () => {
    // The guard must be `!complete && past the deadline`, not just the clock:
    // a raze finished at t=10 must still read complete at t=90.
    const { sim, rt, shed } = stalled();
    sim.debugDestroyStructure(shed);
    for (let t = 0; t < 90 * TICKS_PER_SECOND; t++) {
      sim.tick();
      rt.step([]);
    }
    expect(rt.objectiveList[0].status).toBe('complete');
    expect(rt.result).toBe('victory');
  });
});

// `collapse`: "bring down every tunnel route whose mouth opens inside this
// zone." Mirrors `raze` deliberately: zone-scoped target, set snapshotted at
// mission start, a length guard so an empty set can never read as an instant
// win, and a `seconds` deadline so an impossible collapse loses the mission
// rather than hanging it. Routes come down via debugCollapseTunnel for the
// same reason the raze tests use debugDestroyStructure: the objective observes
// the outcome, not the charge that causes it (tunnels.test.ts owns the charge
// mechanics).
describe('collapse objective', () => {
  /** Mouths (points[0]) of tn_a and tn_b sit inside `district`; tn_far's does
   *  not. The zone rule is the whole point of the objective, so the fixture
   *  has to be able to tell a route in the zone from one that merely exists. */
  const ROUTES: readonly TunnelRouteJson[] = [
    { id: 'tn_a', points: [[3, 3], [12, 3]], dig_tiles_per_s: 1 },
    { id: 'tn_b', points: [[4, 6], [12, 6]], dig_tiles_per_s: 1 },
    { id: 'tn_far', points: [[18, 3], [20, 3]], dig_tiles_per_s: 1 },
  ];
  /** x, y, w, h in tiles: covers (2,2)-(9,9). */
  const DISTRICT = [2, 2, 8, 8] as const;
  /** Open ground holding no mouths at all. */
  const BARE = [14, 10, 2, 2] as const;
  /** Holds tn_a's mouth (3,3) and not tn_b's (4,6). */
  const ONE_MOUTH = [2, 2, 3, 3] as const;

  function collapseWorld(over: Partial<ObjectiveJson> = {}) {
    const sim = new Sim({ seed: 7, width: 24, height: 16, capacity: 16 });
    const squad = sim.addUnitType(SQUAD);
    for (const r of ROUTES) sim.addTunnel(r);
    const mission: MissionJson = {
      id: 'collapse_test',
      map: { file: 'none' },
      ledger: { requires: [], produces: [] },
      // One living unit with no charge ability: the player is never wiped
      // (checkEnd would end the mission before any deadline could), and
      // nothing on the roster can ever bring a route down.
      starting_force: [{ unit: SQUAD.id, count: 1, at: [21, 13] }],
      objectives: [
        { id: 'o_collapse', type: 'collapse', primary: true, target: 'district', seconds: 300, ...over },
      ],
    };
    const rt = new MissionRuntime(sim, mission, {
      typeIdOf: (u) => {
        if (u !== SQUAD.id) throw new Error(`unknown unit ${u}`);
        return squad;
      },
      markers: {},
      zones: { district: DISTRICT, bare: BARE, one: ONE_MOUTH },
      tunnels: ROUTES,
    });
    rt.start();
    return { sim, rt };
  }

  it('completes when every route whose mouth is in the zone is down', () => {
    const { sim, rt } = collapseWorld();
    expect(rt.objectiveStatus('o_collapse')).toBe('active');
    sim.debugCollapseTunnel(0); // tn_a
    rt.step([]);
    expect(rt.objectiveStatus('o_collapse')).toBe('active'); // tn_b still stands
    sim.debugCollapseTunnel(1); // tn_b
    const events = rt.step([]);
    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'objective', id: 'o_collapse', status: 'complete' })
    );
    expect(rt.objectiveStatus('o_collapse')).toBe('complete');
  });

  // GH-3374: the count the objective line draws. Routes 0 and 1 are the objective's; 2 (tn_far) is not.
  describe('the tunnel count', () => {
    const tally = (rt: MissionRuntime) => rt.objectiveList.find((o) => o.id === 'o_collapse')?.tunnels;

    it('reads none found, then one found', () => {
      const { sim, rt } = collapseWorld();
      expect(tally(rt)).toEqual({ total: 2, found: 0, down: 0 });
      sim.identifyTunnelTo(0, 0);
      expect(tally(rt)).toEqual({ total: 2, found: 1, down: 0 });
    });

    it('counts neither a route the other side holds nor a route outside the objective', () => {
      const { sim, rt } = collapseWorld();
      sim.identifyTunnelTo(1, 0);
      sim.identifyTunnelTo(0, 2);
      sim.debugCollapseTunnel(2);
      expect(tally(rt)).toEqual({ total: 2, found: 0, down: 0 });
    });

    it('counts a route that is down as found, seen or not', () => {
      const { sim, rt } = collapseWorld();
      sim.debugCollapseTunnel(0);
      expect(tally(rt)).toEqual({ total: 2, found: 1, down: 1 });
      sim.identifyTunnelTo(0, 1);
      expect(tally(rt)).toEqual({ total: 2, found: 2, down: 1 });
      sim.debugCollapseTunnel(1);
      expect(tally(rt)).toEqual({ total: 2, found: 2, down: 2 });
    });

    /** Runs the world until side 0's contact with `route` is below `level`. */
    const fade = (w: ReturnType<typeof collapseWorld>, route: number, level: number, step: boolean): void => {
      for (let t = 0; t < 2000 && w.sim.tunnelContactLevel(0, route) >= level; t++) {
        w.sim.tick();
        if (step) w.rt.step([]);
      }
    };
    /** Saves `from` as a mid-mission save does and restores it onto a fresh world; returns that world and the rows the
     *  save's runtime section names. */
    const reload = (from: ReturnType<typeof collapseWorld>) => {
      const rows = JSON.parse(new TextDecoder().decode(encodeRuntimeSection(from.rt, from.sim))) as Record<string, unknown>;
      const to = collapseWorld();
      restoreSim(to.sim, encodeSim(from.sim, {}, from.rt), to.rt);
      return { rows, to };
    };

    it('keeps a route found once the contact has faded', () => {
      const w = collapseWorld();
      w.sim.identifyTunnelTo(0, 0);
      w.rt.step([]);
      fade(w, 0, 1, true);
      expect(w.sim.tunnelContactLevel(0, 0)).toBe(0); // premise: the mark is gone
      expect(tally(w.rt)).toEqual({ total: 2, found: 1, down: 0 });
    });

    it('does not count a route only suspected, at once or later', () => {
      const w = collapseWorld();
      (w.sim as unknown as { tnContactState: Uint8Array }).tnContactState[0] = 1; // side 0, route 0: spoil only
      expect(w.sim.tunnelContactLevel(0, 0)).toBe(1); // premise: suspected
      expect(tally(w.rt)).toEqual({ total: 2, found: 0, down: 0 });
      w.rt.step([]);
      expect(tally(w.rt)).toEqual({ total: 2, found: 0, down: 0 });
    });

    it('carries a faded find through a save', () => {
      const w = collapseWorld();
      w.sim.identifyTunnelTo(0, 1);
      w.rt.step([]);
      fade(w, 1, 1, true);
      const { rows, to } = reload(w);
      expect(rows.tunnelsSeen).toEqual([1]);
      expect(to.sim.tunnelContactLevel(0, 1)).toBe(0); // premise: the sim holds no contact either
      expect(tally(to.rt)).toEqual({ total: 2, found: 1, down: 0 });
    });

    it('writes the list to every save, an empty one included', () => {
      const w = collapseWorld();
      w.sim.debugCollapseTunnel(0);
      const { rows, to } = reload(w); // the mission has not stepped, so nothing is remembered yet
      expect(rows.tunnelsSeen).toEqual([]);
      expect(tally(to.rt)).toEqual({ total: 2, found: 1, down: 1 });
    });

    it('refuses a save whose list names a route no sim can hold', () => {
      const w = collapseWorld();
      (w.rt as unknown as { tunnelsSeen: Set<number> }).tunnelsSeen.add(16); // the sim holds routes 0 to 15
      expect(() => reload(w)).toThrow(/tunnelsSeen/);
    });

    it('gives an objective over one route no count', () => {
      const { rt } = collapseWorld({ target: 'one' });
      expect(rt.objectiveStatus('o_collapse')).toBe('active'); // premise: the zone does hold a route
      expect(tally(rt)).toBeUndefined();
    });
  });

  it('does not complete while one route in the zone still stands', () => {
    const { sim, rt } = collapseWorld();
    sim.debugCollapseTunnel(0); // only tn_a
    for (let t = 0; t < 200; t++) {
      sim.tick();
      rt.step([]);
    }
    expect(rt.objectiveStatus('o_collapse')).toBe('active');
  });

  it('ignores a route whose mouth is outside the zone', () => {
    const { sim, rt } = collapseWorld();
    sim.debugCollapseTunnel(0);
    sim.debugCollapseTunnel(1);
    expect(sim.tnAlive[2]).toBe(1); // premise: tn_far stands untouched
    rt.step([]);
    // tn_far must not hold the objective open.
    expect(rt.objectiveStatus('o_collapse')).toBe('complete');
  });

  // The same trap the impossible-raze suite pins (issue #87): no unit on the
  // roster can work a charge, so without the deadline the mission would be
  // unwinnable and unlosable at once.
  it('fails at its deadline when no unit can carry a charge', () => {
    const { sim, rt } = collapseWorld({ seconds: 5 });
    let failed = false;
    for (let t = 0; t < 5 * TICKS_PER_SECOND + 20; t++) {
      sim.tick();
      for (const e of rt.step([])) {
        if (e.kind === 'objective' && e.id === 'o_collapse' && e.status === 'failed') failed = true;
      }
    }
    expect(failed).toBe(true);
    expect(rt.objectiveStatus('o_collapse')).toBe('failed');
    expect(rt.result).toBe('defeat'); // a failed primary ends the mission
  });

  it('never completes for a zone with no mouths, rather than completing instantly', () => {
    const { sim, rt } = collapseWorld({ target: 'bare' });
    for (let t = 0; t < 200; t++) {
      sim.tick();
      rt.step([]);
    }
    expect(rt.objectiveStatus('o_collapse')).toBe('active');
  });

  it('throws when the zone does not resolve', () => {
    expect(() => collapseWorld({ target: 'nowhere' })).toThrow(/needs a valid zone/);
  });
});

// `in_tunnel` on a placement: the bodies spawn inside a route instead of
// standing on their tile — how an author stocks a pre-dug route with a
// garrison that is underground from tick zero.
describe('in_tunnel placements', () => {
  const ROUTE: TunnelRouteJson = { id: 'tn_a', points: [[3, 3], [12, 3]], dig_tiles_per_s: 1 };

  function tunnelWorld(
    garrison: PlacementJson,
    opts: {
      houseAtMouth?: boolean;
      /** Replace the default destroy_all primary (and provide its zones). */
      objectives?: MissionJson['objectives'];
      zones?: Record<string, readonly number[]>;
      /** Replace the default surface squad. */
      force?: readonly PlacementJson[];
    } = {}
  ) {
    const sim = new Sim({ seed: 7, width: 24, height: 16, capacity: 16 });
    const types = new Map<string, number>();
    for (const t of [SQUAD, AMBUSHER]) types.set(t.id, sim.addUnitType(t));
    if (opts.houseAtMouth) {
      // A building over the mouth tile (3,3), to prove a buried placement is
      // exempt from the ground-clear check the way a garrison stance is.
      const st = sim.addStructureType({ id: 'tn_house', hp_per_tile: 100 });
      sim.addStructure(st, [3 * sim.width + 3]);
    }
    sim.addTunnel(ROUTE);
    const mission: MissionJson = {
      id: 'in_tunnel_test',
      map: { file: 'none' },
      ledger: { requires: [], produces: [] },
      starting_force: opts.force ?? [{ unit: SQUAD.id, count: 1, at: [21, 13] }],
      objectives: opts.objectives ?? [{ id: 'win', type: 'destroy_all', primary: true }],
      enemy: { garrison: [garrison] },
    };
    const rt = new MissionRuntime(sim, mission, {
      typeIdOf: (u) => {
        const t = types.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: {},
      zones: opts.zones ?? {},
      tunnels: [ROUTE],
    });
    rt.start();
    const enemies = allIds(sim).filter(
      (i) => sim.state.alive[i] === 1 && sim.state.side[i] === 1
    );
    return { sim, rt, enemies };
  }

  it('starts every body of the placement underground', () => {
    const { sim, enemies } = tunnelWorld({
      unit: AMBUSHER.id,
      count: 2,
      at: [3, 3],
      in_tunnel: 'tn_a',
    });
    expect(enemies.length).toBe(2);
    for (const id of enemies) expect(sim.state.tunnelIn[id]).toBe(0); // route index 0
    expect(sim.tnOccupants[0]).toBe(2);
  });

  it('throws, naming the route, when a placement names an unknown one', () => {
    expect(() =>
      tunnelWorld({ unit: AMBUSHER.id, count: 1, at: [3, 3], in_tunnel: 'tn_zz' })
    ).toThrow(/tn_zz/);
  });

  it('is exempt from the ground-clear check: a buried body does not stand on its tile', () => {
    // The mouth tile is inside a building. A surface placement there would
    // throw from assertGroundClear; a buried one occupies the route, not the
    // tile, and comes back up at the vent — so surface clearance at `at`
    // proves nothing and must not be demanded.
    const { sim, enemies } = tunnelWorld(
      { unit: AMBUSHER.id, count: 1, at: [3, 3], in_tunnel: 'tn_a' },
      { houseAtMouth: true }
    );
    expect(enemies.length).toBe(1);
    expect(sim.state.tunnelIn[enemies[0]]).toBe(0);
  });

  // The hole Task 8's review carried here, now closed: applyCommands refuses
  // a surface move order for a buried unit — an attack-move is the exact
  // command a trigger's `commit` issues for its group — and putInTunnel
  // clears kinematics, so an order a unit was already walking when it went
  // down cannot keep its body moving below ground either. The earth decides
  // where a buried unit goes, exactly as a vehicle does for its passenger.
  it('a buried unit refuses a move order: the earth holds it still', () => {
    const { sim, enemies } = tunnelWorld({
      unit: AMBUSHER.id,
      count: 1,
      at: [3, 3],
      in_tunnel: 'tn_a',
    });
    const id = enemies[0];
    const before = sim.state.posX[id];
    sim.queueCommand({ kind: 'attackMove', ids: [id], x: fx.from(8.5), y: fx.from(3.5) });
    for (let t = 0; t < 60; t++) sim.tick();
    expect(sim.state.tunnelIn[id]).toBe(0); // still inside the route
    expect(sim.state.posX[id]).toBe(before); // and exactly where it was buried
  });

  // The reviewer's corollary to the move-order hole, and it needs no order at
  // all: contestedIn filtered by alive and side only, so a stocked route
  // whose spawn point sat inside a capture zone contested it from
  // underground — the player walks in, nothing on the map to shoot, and the
  // clock never starts.
  it('a buried enemy does not contest ground: capture completes over it', () => {
    const { sim, rt } = tunnelWorld(
      // The authored spawn point sits inside the zone, a tile from the squad.
      { unit: AMBUSHER.id, count: 1, at: [20, 12], in_tunnel: 'tn_a' },
      {
        objectives: [{ id: 'take', type: 'capture', primary: true, target: 'obj', seconds: 3 }],
        zones: { obj: [18, 10, 6, 6] },
      }
    );
    for (let t = 0; t < 5 * TICKS_PER_SECOND; t++) {
      sim.tick();
      rt.step([]);
    }
    expect(rt.objectiveStatus('take')).toBe('complete');
  });

  // And the same rule read from the other side: livingIn must not count a
  // buried friendly as presence, or a zone could be captured with nobody on
  // the ground.
  it('a buried friendly holds no ground either: capture stays unheld', () => {
    const { sim, rt } = tunnelWorld(
      { unit: AMBUSHER.id, count: 1, at: [3, 3], in_tunnel: 'tn_a' }, // far from the zone
      {
        force: [{ unit: SQUAD.id, count: 1, at: [21, 13], in_tunnel: 'tn_a' }],
        objectives: [{ id: 'take', type: 'capture', primary: true, target: 'obj', seconds: 3 }],
        zones: { obj: [18, 10, 6, 6] },
      }
    );
    for (let t = 0; t < 5 * TICKS_PER_SECOND; t++) {
      sim.tick();
      rt.step([]);
    }
    expect(rt.objectiveStatus('take')).toBe('active');
    expect(rt.objectiveList[0].paused).toBe('unheld');
  });
});

// Fixtures for the two describes below. digger_crew's numbers with the shovel;
// recon's mark_tunnel on unarmed eyes; yahalom's charge with a short fuse so
// the collapse lands inside a test-sized tick budget. New types rather than
// edits to SQUAD/AMBUSHER for the reason CARRIER states: adding abilities to
// the shared fixtures would change what every other test here exercises.
const M_DIGGER: UnitTypeJson = {
  id: 'm_digger',
  hull: { hp: 330, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.5 },
  sensors: { optics: 0.85, sight_tiles: 6, signature: 0.5 },
  abilities: ['dig_tunnel'],
  weapons: [],
};
const M_MARKER: UnitTypeJson = {
  id: 'm_marker',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1.0, sight_tiles: 8, signature: 0.6 },
  abilities: ['mark_tunnel'],
  weapons: [],
};
const M_CHARGER: UnitTypeJson = {
  id: 'm_charger',
  hull: { hp: 380, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.85 },
  sensors: { optics: 1.0, sight_tiles: 8, signature: 0.55 },
  abilities: ['tunnel_charge'],
  tunnel_charge_time_s: 2,
  weapons: [],
};

// `digs` on a placement: the spawned body is the route's digger from mission
// start — the declarative form of sim.assignDigger, exactly as `in_tunnel` is
// of putInTunnel. The authoring rules (dig_tunnel ability, count 1, one
// placement per route, never a pre_dug route) live in validate_data.mjs; the
// runtime enforces the one it must, an unknown route id throwing before any
// body spawns.
describe('digs placements', () => {
  const DIG_ROUTE: TunnelRouteJson = { id: 'tn_dig', points: [[3, 3], [12, 3]], dig_tiles_per_s: 1 };

  function digWorld(digs: string) {
    const sim = new Sim({ seed: 7, width: 24, height: 16, capacity: 16 });
    const types = new Map<string, number>();
    for (const t of [SQUAD, M_DIGGER]) types.set(t.id, sim.addUnitType(t));
    sim.addTunnel(DIG_ROUTE);
    const mission: MissionJson = {
      id: 'digs_test',
      map: { file: 'none' },
      ledger: { requires: [], produces: [] },
      starting_force: [{ unit: SQUAD.id, count: 1, at: [21, 13] }],
      objectives: [{ id: 'win', type: 'destroy_all', primary: true }],
      enemy: { garrison: [{ unit: M_DIGGER.id, count: 1, at: [3, 3], digs }] },
    };
    const rt = new MissionRuntime(sim, mission, {
      typeIdOf: (u) => {
        const t = types.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: {},
      zones: {},
      tunnels: [DIG_ROUTE],
    });
    rt.start();
    return { sim, rt };
  }

  it('assigns the spawned body as the route digger, and the dig advances', () => {
    const { sim } = digWorld('tn_dig');
    const digger = allIds(sim).filter((i) => sim.state.alive[i] === 1 && sim.state.side[i] === 1);
    expect(digger.length).toBe(1);
    expect(sim.tnDigger[0]).toBe(digger[0]); // assigned at start, before any tick
    for (let t = 0; t < 40; t++) sim.tick();
    expect(sim.tnProgress[0]).toBeGreaterThan(0); // and the route is actually being dug
  });

  it('throws, naming the route, when digs names an unknown one', () => {
    expect(() => digWorld('tn_ghost')).toThrow(/unknown tunnel "tn_ghost"/);
  });
});

// ---------------------------------------------------------------------------
// The ignition tests: mission JSON alone drives the whole subsystem, with not
// one debug or test-only call. Everything else in this file proves a piece;
// these two prove the chain — an authored `digs` excavates a route whose
// spoil the player then finds, and an authored mark_tunnel unit identifies a
// spoilless pre_dug route so a charge can be ordered and a `collapse`
// objective, unreachable from content until now, actually completes.
// ---------------------------------------------------------------------------
describe('the authored chain: mission JSON alone drives the subsystem', () => {
  it('a digs placement excavates its route, and the spoil is how the player finds it', () => {
    const sim = new Sim({ seed: 7, width: 24, height: 16, capacity: 16 });
    const types = new Map<string, number>();
    for (const t of [SQUAD, M_DIGGER]) types.set(t.id, sim.addUnitType(t));
    const route: TunnelRouteJson = { id: 'tn_dig', points: [[3, 3], [12, 3]], dig_tiles_per_s: 1 };
    sim.addTunnel(route);
    const mission: MissionJson = {
      id: 'chain_dig',
      map: { file: 'none' },
      ledger: { requires: [], produces: [] },
      // The scout stands over the route's tail: too far to see (or shoot) the
      // digger at the mouth, close enough that the head's spoil crosses into
      // its sight as the dig passes underneath.
      starting_force: [{ unit: SQUAD.id, count: 1, at: [12, 7] }],
      objectives: [{ id: 'win', type: 'destroy_all', primary: true }],
      enemy: { garrison: [{ unit: M_DIGGER.id, count: 1, at: [3, 3], digs: 'tn_dig' }] },
    };
    const rt = new MissionRuntime(sim, mission, {
      typeIdOf: (u) => {
        const t = types.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: {},
      zones: {},
      tunnels: [route],
    });
    rt.start();
    let vented = false;
    for (let t = 0; t < 600; t++) {
      for (const e of sim.tick()) if (e.kind === 'ventOpened') vented = true;
      rt.step([]);
    }
    expect(vented).toBe(true); // the route was dug through…
    expect(sim.trail.some((d) => d > 0)).toBe(true); // …leaving surface spoil…
    expect(sim.tunnelContactLevel(0, 0)).toBe(2); // …which is how the player found it
  });

  it('a mark_tunnel unit finds a spoilless route, and the charge it enables completes a collapse objective', () => {
    const sim = new Sim({ seed: 7, width: 24, height: 16, capacity: 16 });
    const types = new Map<string, number>();
    for (const t of [AMBUSHER, M_MARKER, M_CHARGER]) types.set(t.id, sim.addUnitType(t));
    const route: TunnelRouteJson = {
      id: 'tn_pre',
      points: [[3, 3], [12, 3]],
      dig_tiles_per_s: 1,
      pre_dug: true, // finished before the mission began: never any spoil
    };
    sim.addTunnel(route);
    const mission: MissionJson = {
      id: 'chain_mark',
      map: { file: 'none' },
      ledger: { requires: [], produces: [] },
      // Both player units stand off the vent at (12,3) — outside the buried
      // RPG's effective range, so the ambush never springs and the garrison
      // dies with its route, exactly the entombment a collapse mission wants.
      starting_force: [
        { unit: M_MARKER.id, count: 1, at: [7, 7] },
        { unit: M_CHARGER.id, count: 1, at: [6, 5] },
      ],
      objectives: [
        { id: 'seal', type: 'collapse', primary: true, target: 'district', seconds: 120 },
      ],
      enemy: { garrison: [{ unit: AMBUSHER.id, count: 1, at: [3, 3], in_tunnel: 'tn_pre' }] },
    };
    const rt = new MissionRuntime(sim, mission, {
      typeIdOf: (u) => {
        const t = types.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: {},
      zones: { district: [2, 2, 4, 4] }, // holds the mouth at (3,3)
      tunnels: [route],
    });
    rt.start();
    // Spawn order is placement order: marker, then charger, then the enemy.
    const charger = 1;
    sim.tick();
    rt.step([]);
    expect(sim.trail.every((d) => d === 0)).toBe(true); // premise: nothing to find by spoil
    expect(sim.tunnelContactLevel(0, 0)).toBe(2); // one look, identified
    // The charge goes through the same command channel the app dispatches.
    sim.queueCommand({ kind: 'chargeTunnel', ids: [charger], tunnel: 0 });
    let collapsed = false;
    for (let t = 0; t < 200 && !collapsed; t++) {
      for (const e of sim.tick()) if (e.kind === 'tunnelCollapsed') collapsed = true;
      rt.step([]);
    }
    expect(collapsed).toBe(true);
    expect(rt.objectiveStatus('seal')).toBe('complete');
    expect(rt.result).toBe('victory');
    // The buried garrison died with its route, through the normal path.
    const enemies = allIds(sim).filter((i) => sim.state.side[i] === 1);
    expect(enemies.some((i) => sim.state.alive[i] === 1)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 16: the mission runtime's half of structural containment. Every
// predicate that reads a body's surface coordinates must first ask whether
// the body is standing on them.
// ---------------------------------------------------------------------------
describe('containment is structural: mission predicates ignore buried bodies', () => {
  const ROUTE16: TunnelRouteJson = { id: 'tn_a', points: [[3, 3], [12, 3]], dig_tiles_per_s: 1 };
  const SURVIVE: ObjectiveJson = { id: 'hold', type: 'survive_until', primary: true, seconds: 600 };

  function world16(partial: Partial<MissionJson>, ctx?: Partial<MissionContext>): World {
    const sim = new Sim({ seed: 13, width: 28, height: 12, capacity: 32 });
    const ids = new Map<string, number>();
    for (const t of [SQUAD, AMBUSHER, RUNNER, TANK, DRONE, CIVILIANS, CARRIER, RIDER, MORTAR])
      ids.set(t.id, sim.addUnitType(t));
    sim.addTunnel(ROUTE16);
    const runtime = new MissionRuntime(sim, baseMission(partial), {
      typeIdOf: (u) => {
        const t = ids.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: { refuge: [2, 4], rally: [20, 10] },
      zones: {},
      tunnels: [ROUTE16],
      ...ctx,
    });
    runtime.start();
    return {
      sim,
      runtime,
      step: (ticks: number) => {
        const out: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
        for (let i = 0; i < ticks; i++) {
          const se = sim.tick();
          out.sim.push(...se);
          out.mission.push(...runtime.step(se));
        }
        return out;
      },
    };
  }

  it('refuses a placement that is both buried and loaded: the two states cannot coexist', () => {
    expect(() =>
      world16({
        objectives: [SURVIVE],
        enemy: {
          garrison: [
            {
              unit: 'm_carrier',
              count: 1,
              at: [3, 3],
              in_tunnel: 'tn_a',
              passengers: [{ unit: 'm_rider', count: 1 }],
            },
          ],
        },
      })
    ).toThrow(/in_tunnel|passenger/);
  });

  it('a pre-marked placement spawned underground is not identified through the earth', () => {
    const w = world16(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [24, 8] }],
        objectives: [SURVIVE, { id: 'find', type: 'locate', target: 't1', primary: false }],
        enemy: {
          garrison: [{ unit: 'm_rpg', count: 1, at: [3, 3], tag: 't1', in_tunnel: 'tn_a' }],
        },
      },
      { ledger: { 'intel.marked_positions': ['t1'] } }
    );
    const enemy = allIds(w.sim).find(
      (i) => w.sim.state.alive[i] === 1 && w.sim.state.side[i] === 1
    );
    expect(enemy).toBeDefined();
    w.step(3);
    expect(w.sim.contactLevel(0, enemy ?? -1)).toBe(0); // not drawn on the map
    expect(w.runtime.objectiveStatus('find')).toBe('active'); // not located at t=0
  });

  it('a sweep bought off the HUD does not locate a buried garrison', () => {
    const w = world16({
      starting_force: [{ unit: 'm_squad', count: 1, at: [24, 8] }],
      objectives: [SURVIVE, { id: 'find', type: 'locate', count: 1, primary: false }],
      enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [3, 3], in_tunnel: 'tn_a' }] },
      resources: { intel_start: 150 },
    });
    const enemy = allIds(w.sim).find(
      (i) => w.sim.state.alive[i] === 1 && w.sim.state.side[i] === 1
    );
    expect(w.runtime.requestSweep(fx.from(3.5), fx.from(3.5))).toBe(true);
    w.step(3);
    expect(w.sim.contactLevel(0, enemy ?? -1)).toBe(0);
    expect(w.runtime.objectiveStatus('find')).toBe('active');
  });

  it('evacuate_before does not count a civilian who is underground inside the refuge zone', () => {
    const w = world16(
      {
        starting_force: [{ unit: 'm_squad', count: 1, at: [26, 2] }],
        objectives: [
          SURVIVE,
          { id: 'evac', type: 'evacuate_before', target: 'rz', count: 1, seconds: 5, primary: false },
        ],
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [3, 3], in_tunnel: 'tn_a' }], refuge: 'refuge' },
      },
      { zones: { rz: [0, 0, 8, 8] } }
    );
    const civ = allIds(w.sim).find((i) => w.sim.state.alive[i] === 1 && w.sim.state.side[i] === 2);
    expect(civ).toBeDefined();
    w.step(3);
    expect(w.runtime.objectiveStatus('evac')).toBe('active'); // nobody was rescued by authoring
    expect(w.sim.state.alive[civ ?? -1]).toBe(1); // and the body was not deleted
    expect(w.sim.state.tunnelIn[civ ?? -1]).toBe(0);
  });

  it('ROE does not charge danger-close for civilians the earth already protects', () => {
    const w = world16({
      starting_force: [{ unit: 'm_mortar', count: 1, at: [3, 8] }],
      objectives: [SURVIVE],
      enemy: { garrison: [{ unit: 'm_squad', count: 1, at: [20, 5] }] },
      civilians: { groups: [{ unit: 'm_civ', count: 1, at: [21, 5], in_tunnel: 'tn_a' }] },
      roe: { enabled: true, disproportionate_ordnance_penalty: 3 },
    });
    const strike: SimEvent = { kind: 'strike', tick: 1, by: 0, x: fx.from(21.5), y: fx.from(5.5), profile: 0 };
    const fire: SimEvent = {
      kind: 'fire',
      tick: 1,
      shooter: 0,
      target: 1,
      weaponId: 'tube',
      pHit: 1000,
      roll: 1,
      willHit: false,
      breakdown: { accuracy: 1, rangeFalloff: 1, coverMod: 1, motionMod: 1, stanceMod: 1, suppressionMod: 1 },
    };
    const out = [...w.runtime.step([strike]), ...w.runtime.step([fire])];
    expect(out.filter((e) => e.kind === 'roe').length).toBe(0);
    expect(w.runtime.roeScore).toBe(100);
  });

  it('a buried civilian is not shepherded: no latch, no order', () => {
    const w = world16({
      starting_force: [{ unit: 'm_squad', count: 1, at: [4, 4] }],
      objectives: [SURVIVE],
      civilians: { groups: [{ unit: 'm_civ', count: 1, at: [3, 3], in_tunnel: 'tn_a' }], refuge: 'refuge' },
    });
    const civ = allIds(w.sim).find((i) => w.sim.state.alive[i] === 1 && w.sim.state.side[i] === 2);
    const spy = vi.spyOn(w.sim, 'queueCommand');
    w.step(30);
    const ordered = spy.mock.calls.some(
      ([cmd]) => 'ids' in cmd && cmd.ids.includes(civ ?? -1)
    );
    expect(ordered).toBe(false);
  });

  it('a buried soldier shepherds nobody: the civilian above stays put', () => {
    const w = world16({
      starting_force: [{ unit: 'm_squad', count: 1, at: [12, 6], in_tunnel: 'tn_a' }],
      objectives: [SURVIVE],
      civilians: { groups: [{ unit: 'm_civ', count: 1, at: [13, 6] }], refuge: 'refuge' },
    });
    const civ = allIds(w.sim).find((i) => w.sim.state.alive[i] === 1 && w.sim.state.side[i] === 2);
    const at = w.sim.state.posX[civ ?? -1];
    w.step(60);
    expect(w.sim.state.posX[civ ?? -1]).toBe(at); // nobody reached them
  });

  it('a buried patroller does not walk its beat, and no dead order is queued for it', () => {
    const w = world16({
      starting_force: [{ unit: 'm_squad', count: 1, at: [24, 8] }],
      objectives: [SURVIVE],
      enemy: {
        garrison: [
          {
            unit: 'm_rpg',
            count: 1,
            at: [3, 3],
            in_tunnel: 'tn_a',
            stance: { kind: 'patrol', waypoints: [[3, 3], [8, 3]] },
          },
        ],
      },
    });
    const enemy = allIds(w.sim).find(
      (i) => w.sim.state.alive[i] === 1 && w.sim.state.side[i] === 1
    );
    const spy = vi.spyOn(w.sim, 'queueCommand');
    w.step(30);
    const ordered = spy.mock.calls.some(
      ([cmd]) => 'ids' in cmd && cmd.ids.includes(enemy ?? -1)
    );
    expect(ordered).toBe(false);
  });

  it('a commit trigger aimed at a buried group commands nothing', () => {
    const w = world16({
      starting_force: [{ unit: 'm_squad', count: 1, at: [24, 8] }],
      objectives: [SURVIVE],
      enemy: {
        garrison: [{ unit: 'm_rpg', count: 1, at: [3, 3], group: 'g1', in_tunnel: 'tn_a' }],
      },
      triggers: [{ id: 'go', on: { kind: 'timer_s', value: 0 }, do: { kind: 'commit', group: 'g1', to: 'rally' } }],
    });
    const spy = vi.spyOn(w.sim, 'queueCommand');
    const out = w.step(3);
    expect(out.mission.some((e) => e.kind === 'trigger' && e.id === 'go')).toBe(true);
    const attackMoves = spy.mock.calls.filter(([cmd]) => cmd.kind === 'attackMove');
    expect(attackMoves.length).toBe(0);
  });

  it('a strike is called by the first LIVING SURFACE unit, never a buried one', () => {
    const w = world16({
      starting_force: [
        { unit: 'm_squad', count: 1, at: [3, 3], in_tunnel: 'tn_a' }, // playerIds[0], buried
        { unit: 'm_squad', count: 1, at: [10, 5] },
      ],
      objectives: [SURVIVE],
      resources: { intel_start: 250 },
    });
    expect(w.runtime.requestStrike(fx.from(20.5), fx.from(5.5))).toBe(true);
    const out = w.step(STRIKE_DELAY_TICKS + 3);
    const strike = out.sim.find((e) => e.kind === 'strike');
    expect(strike).toBeDefined();
    expect(strike?.kind === 'strike' && strike.by).toBe(1); // the surface unit owns it
  });

  it('a barrage and a smoke screen are called by the first LIVING SURFACE unit too', () => {
    for (const kind of ['mortar_barrage', 'smoke_screen'] as const) {
      const w = world16({
        starting_force: [
          { unit: 'm_squad', count: 1, at: [3, 3], in_tunnel: 'tn_a' }, // playerIds[0], buried
          { unit: 'm_squad', count: 1, at: [10, 5] },
        ],
        objectives: [SURVIVE],
        resources: { intel_start: 250 },
      });
      const spy = vi.spyOn(w.sim, 'queueCommand');
      expect(w.runtime.requestSupport(kind, fx.from(20.5), fx.from(5.5))).toBe(true);
      const cmd = spy.mock.calls[0][0];
      expect(cmd.kind === 'callStrike' && cmd.caller).toBe(1);
    }
  });

  it('a buried drone observes nothing and earns nothing', () => {
    // An enemy stands in the drone's sight (16 tiles). Underground the drone sees
    // none of it, so nothing is identified and nothing is paid; the control, the
    // same drone on the surface, identifies it and earns the 8. Since F1 Task 3 the
    // trickle is gone, so without an enemy in sight this test could not fail
    // (it was vacuous until Task 5 gave it one).
    const fixture = (buried: boolean): World =>
      world16({
        starting_force: [
          buried
            ? { unit: 'm_drone', count: 1, at: [3, 3], in_tunnel: 'tn_a' }
            : { unit: 'm_drone', count: 1, at: [3, 3] },
        ],
        objectives: [SURVIVE],
        enemy: { garrison: [{ unit: 'm_tech', count: 1, at: [8, 6], stance: { kind: 'hold_position' } }] },
      });
    const surface = fixture(false);
    surface.step(300);
    expect(surface.runtime.intel).toBe(8); // the control can earn
    const w = fixture(true);
    w.step(300);
    expect(w.sim.state.tunnelIn[0]).toBe(0);
    expect(w.sim.contactLevel(0, 1)).toBe(0);
    expect(w.runtime.intel).toBe(0);
  });

  it('BY-DESIGN pin: destroy_all counts a buried garrison as alive, because collapse can reach it', () => {
    const w = world16({
      starting_force: [{ unit: 'm_squad', count: 1, at: [24, 8] }],
      objectives: [{ id: 'win', type: 'destroy_all', primary: true }],
      enemy: { garrison: [{ unit: 'm_rpg', count: 1, at: [3, 3], in_tunnel: 'tn_a' }] },
    });
    w.step(5);
    expect(w.runtime.objectiveStatus('win')).toBe('active'); // alive below is alive
    w.sim.debugCollapseTunnel(0);
    w.step(2);
    expect(w.runtime.objectiveStatus('win')).toBe('complete'); // and the earth coming down reaches it
  });
});

// `pre_dug` end to end: the flag is the only way authored data can promise a
// stocked route will ever surface, because digger assignment has no
// declarative form. Until this test existed, a mission authored with
// `in_tunnel` on a pre_dug route validated green and then never vented — the
// exact silent-playtest failure the validator exists to prevent.
describe('pre_dug routes', () => {
  function ambushWorld(preDug: boolean) {
    const route: TunnelRouteJson = {
      id: 'tn_pd',
      points: [[3, 3], [12, 3]],
      dig_tiles_per_s: 1,
      ...(preDug ? { pre_dug: true } : {}),
    };
    const sim = new Sim({ seed: 7, width: 24, height: 16, capacity: 16 });
    const types = new Map<string, number>();
    for (const t of [SQUAD, AMBUSHER]) types.set(t.id, sim.addUnitType(t));
    sim.addTunnel(route);
    const mission: MissionJson = {
      id: 'pre_dug_test',
      map: { file: 'none' },
      ledger: { requires: [], produces: [] },
      // Standing two tiles from the vent (12.5, 3.5): inside the ambusher's
      // 3.5-tile effective range, so hasTargetFrom is satisfied from tick one
      // and the ONLY thing deciding whether the ambush springs is the vent.
      starting_force: [{ unit: SQUAD.id, count: 1, at: [14, 3] }],
      objectives: [{ id: 'win', type: 'destroy_all', primary: true }],
      enemy: { garrison: [{ unit: AMBUSHER.id, count: 1, at: [3, 3], in_tunnel: 'tn_pd' }] },
    };
    const rt = new MissionRuntime(sim, mission, {
      typeIdOf: (u) => {
        const t = types.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: {},
      zones: {},
      tunnels: [route],
    });
    rt.start();
    const buried = allIds(sim).find((i) => sim.state.side[i] === 1);
    return { sim, rt, buried: buried ?? -1 };
  }

  it('loads complete: progress at full length, vent open, nothing to dig', () => {
    const { sim } = ambushWorld(true);
    expect(sim.tnProgress[0]).toBe(sim.tnLength[0]);
    expect(sim.tnVentOpen[0]).toBe(1);
    // stepDigging must skip it: no digger exists, and ticking must not move
    // progress or stamp trail.
    for (let t = 0; t < 40; t++) sim.tick();
    expect(sim.tnProgress[0]).toBe(sim.tnLength[0]);
  });

  it('stamps no trail at load: a route dug before the mission has weathered', () => {
    const { sim } = ambushWorld(true);
    expect(sim.trail.every((v) => v === 0)).toBe(true);
  });

  it('vents its in_tunnel garrison with no digger present', () => {
    const { sim, buried } = ambushWorld(true);
    expect(sim.state.tunnelIn[buried]).toBe(0);
    const events: SimEvent[] = [];
    for (let t = 0; t < 40; t++) events.push(...sim.tick());
    const up = events.find((e) => e.kind === 'surfaced');
    expect(up).toBeDefined();
    expect(up && 'entity' in up ? up.entity : -1).toBe(buried);
  });

  it('a non-pre_dug route does not: the garrison stays buried forever', () => {
    const { sim, buried } = ambushWorld(false);
    expect(sim.tnProgress[0]).toBe(0);
    expect(sim.tnVentOpen[0]).toBe(0);
    const events: SimEvent[] = [];
    for (let t = 0; t < 400; t++) events.push(...sim.tick()); // 20 s
    expect(events.some((e) => e.kind === 'surfaced')).toBe(false);
    expect(sim.state.tunnelIn[buried]).toBe(0); // still in the route
    expect(sim.tnVentOpen[0]).toBe(0);
  });
});

// The narrative layer (docs/superpowers/specs/2026-09-03-narrative-layer-engine-design.md):
// `remove` triggers (an abduction, never a kill), `say` lines on triggers and
// objectives, and `group` on a starting_force entry.
describe('the narrative layer: remove, say, starting_force groups', () => {
  it('remove of a civilian group leaves ROE at 100', () => {
    const w = makeWorld(
      baseMission({
        objectives: [{ id: 'noop', type: 'survive_until', primary: true, seconds: 3 }],
        civilians: { groups: [{ unit: 'm_civ', count: 2, at: [5, 5], group: 'family' }] },
        triggers: [
          { id: 'take_family', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'family' } },
        ],
      })
    );
    w.step(25); // past the 1s trigger
    expect(w.runtime.roeScore).toBe(100);
    // Both civilians actually left play, not merely took damage.
    expect(w.sim.state.alive[0]).toBe(0);
    expect(w.sim.state.alive[1]).toBe(0);
  });

  it('remove with a zone removes only those inside it', () => {
    const w = makeWorld(
      baseMission({
        enemy: {
          garrison: [
            { unit: 'm_tech', count: 1, at: [4, 2], group: 'squad' }, // inside the cage
            { unit: 'm_tech', count: 1, at: [20, 2], group: 'squad' }, // outside it
          ],
        },
        triggers: [
          { id: 'take_cage', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'squad', zone: 'cage' } },
        ],
      }),
      { zones: { cage: [0, 0, 10, 10] } }
    );
    w.step(25);
    expect(w.sim.state.alive[0]).toBe(0); // (4,2) is inside [0,0,10,10]
    expect(w.sim.state.alive[1]).toBe(1); // (20,2) is not
    expect(w.sim.state.removed[0]).toBe(1);
    expect(w.sim.state.removed[1]).toBe(0);
  });

  // GH-1438 E5: `zone` on `commit` and `withdraw_to`. One member stands inside the pen, one outside; the order goes to
  // the one inside only. The zone is read when the trigger FIRES, by the tile rule `remove` uses.
  describe('E5: a zone on commit and withdraw_to orders only the members inside it', () => {
    function zonedWorld(kind: 'commit' | 'withdraw_to', zone: string | undefined) {
      return makeWorld(
        baseMission({
          objectives: [{ id: 'noop', type: 'survive_until', primary: true, seconds: 60 }],
          enemy: {
            garrison: [
              { unit: 'm_tech', count: 1, at: [4, 2], group: 'taken' }, // inside the pen [0,0,10,10]
              { unit: 'm_tech', count: 1, at: [20, 2], group: 'taken' }, // outside it
            ],
          },
          triggers: [
            { id: 'walk_them', label: 'They are walked out', on: { kind: 'timer_s', value: 1 }, do: { kind, group: 'taken', to: 'exit', ...(zone === undefined ? {} : { zone }) } },
          ],
        }),
        { zones: { pen: [0, 0, 10, 10] }, markers: { exit: [14, 10] } }
      );
    }
    /** The ids of every order the trigger queued, per command kind. */
    function ordered(w: World): { kind: string; ids: number[] }[] {
      const spy = vi.spyOn(w.sim, 'queueCommand');
      w.step(25); // past the 1 s trigger
      const out = spy.mock.calls.map(([c]) => ({ kind: c.kind, ids: 'ids' in c ? [...c.ids] : [] }));
      spy.mockRestore();
      return out;
    }

    it('withdraw_to with a zone moves the member inside and leaves the one outside', () => {
      expect(ordered(zonedWorld('withdraw_to', 'pen'))).toEqual([{ kind: 'move', ids: [0] }]);
    });

    it('commit with a zone attack-moves only the member inside', () => {
      expect(ordered(zonedWorld('commit', 'pen'))).toEqual([{ kind: 'attackMove', ids: [0] }]);
    });

    it('with no zone, both are ordered, as before E5', () => {
      expect(ordered(zonedWorld('withdraw_to', undefined))).toEqual([{ kind: 'move', ids: [0, 1] }]);
      expect(ordered(zonedWorld('commit', undefined))).toEqual([{ kind: 'attackMove', ids: [0, 1] }]);
    });

    it('the one outside the pen stays where it stood; the one inside walks to the marker', () => {
      const w = zonedWorld('withdraw_to', 'pen');
      const x1 = w.sim.state.posX[1];
      const y1 = w.sim.state.posY[1];
      w.step(30 * TICKS_PER_SECOND);
      expect(Math.abs(fx.toNumber(w.sim.state.posX[0]) - 14.5)).toBeLessThan(2.0);
      expect(Math.abs(fx.toNumber(w.sim.state.posY[0]) - 10.5)).toBeLessThan(2.0);
      expect([w.sim.state.posX[1], w.sim.state.posY[1]]).toEqual([x1, y1]);
    });

    it('nobody left in the zone: the trigger fires and orders nobody', () => {
      const w = zonedWorld('withdraw_to', 'pen');
      w.sim.debugKill(0);
      const spy = vi.spyOn(w.sim, 'queueCommand');
      const { mission } = w.step(25);
      expect(mission.some((e) => e.kind === 'trigger' && e.id === 'walk_them')).toBe(true);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('a do.zone the map lacks throws at start, on every kind that reads it', () => {
      for (const kind of ['commit', 'withdraw_to'] as const) {
        expect(() => zonedWorld(kind, 'no_such_pen')).toThrow(/do\.zone names unknown zone "no_such_pen"/);
      }
      expect(() =>
        makeWorld(
          baseMission({
            enemy: { garrison: [{ unit: 'm_tech', count: 1, at: [4, 2], group: 'squad' }] },
            triggers: [{ id: 'take', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'squad', zone: 'cgae' } }],
          }),
          { zones: { cage: [0, 0, 10, 10] } }
        )
      ).toThrow(/trigger "take" do\.zone names unknown zone "cgae"/);
    });
  });

  // Before the lead's roster ruling of 20 Nov 2026 (GH-1380) this pinned the opposite: the removed man was absent. A man a
  // `remove` trigger takes now comes back onto the brigade roster, alive, and is a survivor.
  it('a removed player unit comes back onto roster.surviving_units (GH-1380, the lead, 20 Nov 2026)', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [
          { unit: 'm_squad', count: 1, at: [3, 5], group: 'captured' },
          { unit: 'm_squad', count: 1, at: [3, 8] },
        ],
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 1 }],
        ledger: { requires: [], produces: ['roster.surviving_units'] },
        triggers: [{ id: 'take_one', on: { kind: 'timer_s', value: 0 }, do: { kind: 'remove', group: 'captured' } }],
      })
    );
    const { mission } = w.step(4 * TICKS_PER_SECOND);
    const end = mission.find((e) => e.kind === 'missionEnd');
    expect(end?.kind).toBe('missionEnd');
    if (end?.kind !== 'missionEnd') return;
    expect(end.result).toBe('victory');
    expect([w.sim.state.alive[0], w.sim.state.removed[0]]).toEqual([0, 1]); // he WAS taken off the field
    expect(end.survivors).toEqual(['m_squad', 'm_squad']);
    const roster = end.ledger['roster.surviving_units'];
    expect(Array.isArray(roster)).toBe(true);
    if (Array.isArray(roster)) expect(roster).toHaveLength(2);
  });

  it('casualties_pct ignores removed units — only an actual kill counts', () => {
    const w = makeWorld(
      baseMission({
        enemy: {
          garrison: [
            { unit: 'm_tech', count: 1, at: [4, 2], group: 'watched' },
            { unit: 'm_tech', count: 1, at: [4, 8] },
          ],
        },
        triggers: [
          { id: 'take_one', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'watched' } },
          { id: 'half_down', on: { kind: 'casualties_pct', value: 50 }, do: { kind: 'commit', group: 'none', to: 'rally' } },
        ],
      }),
      { markers: { rally: [20, 8] } }
    );
    const fired = (evs: MissionEvent[]): boolean => evs.some((e) => e.kind === 'trigger' && e.id === 'half_down');
    let seen = false;
    // take_one removes garrison[0] at t=1s. If a removal counted as a
    // casualty, that alone would be 50% of two and half_down would fire here.
    for (let t = 0; t < 3 * TICKS_PER_SECOND; t++) seen = seen || fired(w.runtime.step(w.sim.tick()));
    expect(seen).toBe(false);
    // An actual kill of the survivor is the one death that should count.
    w.sim.debugKill(1);
    for (let t = 0; t < 2 * TICKS_PER_SECOND; t++) seen = seen || fired(w.runtime.step(w.sim.tick()));
    expect(seen).toBe(true);
  });

  // GH-815: `remove` sets `alive` to 0 exactly as a death does, and `eliminate_hvt` used to read
  // `alive` alone, so an HVT who got away ticked the objective as if he had been killed.
  describe('eliminate_hvt and a removed target (GH-815)', () => {
    const hvtMission = (primary: boolean, tags: 1 | 2 = 1): MissionJson =>
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        enemy: {
          garrison: [
            { unit: 'm_tech', count: 1, at: [20, 2], group: 'runner', tag: 'hvt' },
            ...(tags === 2 ? [{ unit: 'm_tech', count: 1, at: [20, 8], tag: 'hvt' }] : []),
          ],
        },
        objectives: [
          { id: 'kill', type: 'eliminate_hvt', primary, target: 'hvt' },
          { id: 'clock', type: 'survive_until', primary: !primary, seconds: 20 },
        ],
        triggers: [{ id: 'gets_away', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'runner' } }],
      });
    const status = (evs: MissionEvent[], id: string): string | undefined => {
      const e = evs.find((x) => x.kind === 'objective' && x.id === id);
      return e?.kind === 'objective' ? e.status : undefined;
    };

    it('does not complete when the target is removed from play, and fails the primary', () => {
      const w = makeWorld(hvtMission(true));
      const { mission } = w.step(5 * TICKS_PER_SECOND);
      expect(w.sim.state.alive[1]).toBe(0);
      expect(w.sim.state.removed[1]).toBe(1);
      expect(status(mission, 'kill')).toBe('failed');
      expect(w.runtime.result).toBe('defeat');
      expect(w.runtime.defeatCause).toEqual({ objective: 'kill' });
    });

    it('fails a secondary without ending the mission', () => {
      const w = makeWorld(hvtMission(false));
      const { mission } = w.step(25 * TICKS_PER_SECOND);
      expect(status(mission, 'kill')).toBe('failed');
      expect(status(mission, 'clock')).toBe('complete');
      expect(w.runtime.result).toBe('victory');
    });

    it('a target who was killed first stays killed; one killed and one removed fails', () => {
      const w = makeWorld(hvtMission(false, 2));
      w.sim.debugKill(2); // the unremoved one dies before the escape resolves
      const { mission } = w.step(5 * TICKS_PER_SECOND);
      expect(w.sim.state.removed[2]).toBe(0);
      expect(status(mission, 'kill')).toBe('failed');
    });

    // The carrier follow-up: an HVT riding in a removed carrier leaves with it. He used to be put
    // down alive a tick later, so the objective neither completed nor failed and a primary hung to
    // the time limit (`withdrawn`).
    describe('a target riding in a removed carrier', () => {
      const convoy = (primary: boolean): MissionJson =>
        baseMission({
          starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
          enemy: {
            garrison: [
              {
                unit: 'm_carrier',
                count: 1,
                at: [20.5, 2.5],
                group: 'convoy',
                passengers: [
                  { unit: 'm_rider', count: 1, tag: 'hvt' },
                  { unit: 'm_rider', count: 1, group: 'escort' },
                ],
              },
            ],
          },
          objectives: [
            { id: 'kill', type: 'eliminate_hvt', primary, target: 'hvt' },
            { id: 'clock', type: 'survive_until', primary: !primary, seconds: 20 },
          ],
          triggers: [{ id: 'gets_away', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'convoy' } }],
        });

      it('is removed with it, so the primary fails and the mission ends in defeat', () => {
        const w = makeWorld(convoy(true));
        const hvt = allIds(w.sim).find((i) => w.sim.state.carriedBy[i] >= 0) as number;
        const { mission } = w.step(5 * TICKS_PER_SECOND);
        expect([w.sim.state.alive[hvt], w.sim.state.removed[hvt], w.sim.state.carriedBy[hvt]]).toEqual([0, 1, -1]);
        expect(status(mission, 'kill')).toBe('failed');
        expect(w.runtime.result).toBe('defeat');
        expect(w.runtime.defeatCause).toEqual({ objective: 'kill' });
      });

      it('fails a secondary and leaves the mission running', () => {
        const w = makeWorld(convoy(false));
        const { mission } = w.step(25 * TICKS_PER_SECOND);
        expect(status(mission, 'kill')).toBe('failed');
        expect(w.runtime.result).toBe('victory');
      });

      it('names every body that left in the feed, once each, carrier first', () => {
        const w = makeWorld(convoy(false));
        const { mission } = w.step(3 * TICKS_PER_SECOND);
        const gone = mission.flatMap((e) => (e.kind === 'removed' ? [[e.unit, e.side]] : []));
        expect(gone).toEqual([['m_carrier', 1], ['m_rider', 1], ['m_rider', 1]]);
        // And the sim agrees: nobody from the convoy is still alive.
        expect(allIds(w.sim).filter((i) => w.sim.state.alive[i] === 1 && w.sim.state.side[i] === 1)).toEqual([]);
      });

      it('a rider who is also in the removed group is reported once, whichever the group lists first', () => {
        for (const carrierFirst of [false, true]) {
          const m = convoy(false);
          const g = m.enemy?.garrison?.[0];
          if (!g?.passengers) throw new Error('fixture');
          const w = makeWorld({
            ...m,
            enemy: { garrison: [{ ...g, passengers: [{ unit: 'm_rider', count: 1, tag: 'hvt', group: 'convoy' }] }] },
          });
          // Placements list a carrier's riders before it; a rider who joined later would follow it.
          const groups = (w.runtime as unknown as { groups: Map<string, number[]> }).groups;
          const members = groups.get('convoy') ?? [];
          expect(members).toHaveLength(2);
          if (carrierFirst) groups.set('convoy', [...members].reverse());
          const { mission } = w.step(3 * TICKS_PER_SECOND);
          expect(mission.filter((e) => e.kind === 'removed').length).toBe(2);
        }
      });

      it('a rider removed alone leaves the carrier and the rest of its load running', () => {
        const m = convoy(false);
        const w = makeWorld({
          ...m,
          triggers: [{ id: 'gets_away', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'escort' } }],
        });
        const car = allIds(w.sim).find((i) => w.sim.passengerCount(i) > 0) as number;
        expect(w.sim.passengerCount(car)).toBe(2);
        w.step(2 * TICKS_PER_SECOND);
        expect([w.sim.state.alive[car], w.sim.passengerCount(car)]).toEqual([1, 1]);
      });
    });

    it('a killed target still completes it', () => {
      const w = makeWorld(
        baseMission({
          starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
          enemy: { garrison: [{ unit: 'm_tech', count: 1, at: [20, 2], tag: 'hvt' }] },
          objectives: [{ id: 'kill', type: 'eliminate_hvt', primary: true, target: 'hvt' }],
        })
      );
      w.sim.debugKill(1);
      const { mission } = w.step(2 * TICKS_PER_SECOND);
      expect(status(mission, 'kill')).toBe('complete');
      expect(w.runtime.result).toBe('victory');
    });
  });

  it('say is emitted immediately after the trigger event it annotates', () => {
    const w = makeWorld(
      baseMission({
        triggers: [
          {
            id: 'warn',
            on: { kind: 'timer_s', value: 1 },
            do: { kind: 'commit', group: 'nobody', to: 'rally' },
            say: { speaker: 'shai', text: 'Contact.' },
          },
        ],
      }),
      { markers: { rally: [5, 5] } }
    );
    const { mission } = w.step(2 * TICKS_PER_SECOND);
    const triggerIdx = mission.findIndex((e) => e.kind === 'trigger' && e.id === 'warn');
    expect(triggerIdx).toBeGreaterThanOrEqual(0);
    const say = mission[triggerIdx + 1];
    expect(say?.kind).toBe('say');
    if (say?.kind === 'say') {
      expect(say.speaker).toBe('shai');
      expect(say.text).toBe('Contact.');
    }
  });

  it('say is emitted immediately after an objective completes', () => {
    const w = makeWorld(
      baseMission({
        objectives: [
          { id: 'hold', type: 'survive_until', primary: true, seconds: 1, say: { speaker: 'idit', text: 'Good work.' } },
        ],
      })
    );
    const { mission } = w.step(2 * TICKS_PER_SECOND);
    const objIdx = mission.findIndex((e) => e.kind === 'objective' && e.id === 'hold' && e.status === 'complete');
    expect(objIdx).toBeGreaterThanOrEqual(0);
    const say = mission[objIdx + 1];
    expect(say?.kind).toBe('say');
    if (say?.kind === 'say') {
      expect(say.speaker).toBe('idit');
      expect(say.text).toBe('Good work.');
    }
  });

  it('say_on_fail is emitted immediately after an objective fails', () => {
    const w = makeWorld(
      baseMission({
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [5, 5] }], refuge: 'refuge' },
        objectives: [
          {
            id: 'evac',
            type: 'evacuate_before',
            primary: true,
            target: 'refuge_zone',
            seconds: 1,
            say_on_fail: { speaker: 'net', text: 'Lost them.' },
          },
        ],
      }),
      { zones: { refuge_zone: [0, 0, 2, 2] }, markers: { refuge: [1, 1] } }
    );
    const { mission } = w.step(2 * TICKS_PER_SECOND);
    const objIdx = mission.findIndex((e) => e.kind === 'objective' && e.id === 'evac' && e.status === 'failed');
    expect(objIdx).toBeGreaterThanOrEqual(0);
    const say = mission[objIdx + 1];
    expect(say?.kind).toBe('say');
    if (say?.kind === 'say') {
      expect(say.speaker).toBe('net');
      expect(say.text).toBe('Lost them.');
    }
  });

  it('starting_force.group is addressable by commit-style lookups (groups)', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5], group: 'alpha' }],
        triggers: [
          { id: 'pull_back', on: { kind: 'timer_s', value: 1 }, do: { kind: 'withdraw_to', group: 'alpha', to: 'rally' } },
        ],
      }),
      { markers: { rally: [20, 8] } }
    );
    for (let t = 0; t < 30 * TICKS_PER_SECOND; t++) w.runtime.step(w.sim.tick());
    const x = fx.toNumber(w.sim.state.posX[0]);
    const y = fx.toNumber(w.sim.state.posY[0]);
    expect(Math.abs(x - 20.5)).toBeLessThan(2.0);
    expect(Math.abs(y - 8.5)).toBeLessThan(2.0);
  });
});

describe('unitLost', () => {
  it('reports a side-0 death with its entity, side and type id', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 2, at: [3, 5] }],
        enemy: { garrison: [{ unit: 'm_tank', count: 1, at: [24, 5] }] },
      })
    );
    w.sim.debugKill(0);
    const { mission } = w.step(1);
    const lost = mission.filter((e) => e.kind === 'unitLost');
    expect(lost).toEqual([
      { kind: 'unitLost', tick: w.sim.tickCount, entity: 0, side: 0, unit: 'm_squad' },
    ]);
  });

  it('is silent for an enemy and for a civilian', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }],
        enemy: { garrison: [{ unit: 'm_tank', count: 1, at: [24, 5] }] },
        civilians: { groups: [{ unit: 'm_civ', count: 1, at: [12, 6] }] },
      })
    );
    const enemy = 1;
    const civ = 2;
    expect(w.sim.state.side[enemy]).toBe(1);
    expect(w.sim.state.side[civ]).toBe(2);
    w.sim.debugKill(enemy);
    w.sim.debugKill(civ);
    const { mission } = w.step(1);
    expect(mission.filter((e) => e.kind === 'unitLost')).toEqual([]);
  });

  // `debugKill` destroys with `by === -1`, and so does anything the sim kills
  // with no shooter. The existing veterancy branch in step() is gated on
  // `by >= 0`; this one must NOT be, or a unit lost to a collapse or a mine
  // dies with no alert at all.
  it('fires when nothing killed it -- by === -1 is still a loss', () => {
    const w = makeWorld(baseMission({ starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }] }));
    const seen: SimEvent[] = [];
    w.sim.debugKill(0);
    const { sim, mission } = w.step(1);
    seen.push(...sim);
    expect(seen.some((e) => e.kind === 'destroyed' && e.by === -1)).toBe(true);
    expect(mission.some((e) => e.kind === 'unitLost' && e.entity === 0)).toBe(true);
  });

  // The loss is reported ONCE. `destroy()` clears `alive` before the event is
  // pushed (sim.ts:4833-4847), so a second tick has nothing to report -- but
  // the assertion is what stops a future reader moving the push somewhere that
  // runs per tick rather than per event.
  it('reports each loss exactly once', () => {
    const w = makeWorld(baseMission({ starting_force: [{ unit: 'm_squad', count: 1, at: [3, 5] }] }));
    w.sim.debugKill(0);
    const first = w.step(1).mission.filter((e) => e.kind === 'unitLost').length;
    const second = w.step(20).mission.filter((e) => e.kind === 'unitLost').length;
    expect(first).toBe(1);
    expect(second).toBe(0);
  });

  it('is in MISSION_EVENT_KINDS', async () => {
    const { MISSION_EVENT_KINDS } = await import('./mission');
    expect(MISSION_EVENT_KINDS).toContain('unitLost');
  });
});

// GH-1380 (the PR 1648 review): a removal is not a loss. `removeFromPlay` clears `alive` exactly as `destroy()` does, but it
// emits `removed`, never `destroyed`, and the runtime raises `unitLost` for `destroyed` alone. The debrief's tally, the memorial
// and the loss alert read `unitLost`, so a man the enemy took out of play (a `remove` trigger) must not reach them. The
// control is the same world's DESTROYED man: he must produce `unitLost`, so neither half passes vacuously.
// Ids: 0 is taken by the `remove` trigger at 0 s, 1 is killed with `debugKill` before the first tick, 2 holds to the end.
// Falsified: raising `unitLost` for `removed` as well, and not raising it for `destroyed`.
describe('a removal is not a loss (GH-1380)', () => {
  function removalWorld(): World {
    return makeWorld(
      baseMission({
        starting_force: [
          { unit: 'm_squad', count: 1, at: [3, 3], group: 'taken' },
          { unit: 'm_squad', count: 1, at: [3, 6] },
          { unit: 'm_squad', count: 1, at: [3, 9] },
        ],
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 10 }],
        triggers: [{ id: 'take_one', on: { kind: 'timer_s', value: 0 }, do: { kind: 'remove', group: 'taken' } }],
      })
    );
  }

  it('a side-0 unit a remove trigger takes is removed with no unitLost; the destroyed one is a unitLost', () => {
    const w = removalWorld();
    expect([0, 1, 2].map((id) => w.sim.state.side[id])).toEqual([0, 0, 0]);
    w.sim.debugKill(1);
    const { sim, mission } = w.step(4 * TICKS_PER_SECOND);
    // The removal: a `removed` from the sim and from the runtime, for entity 0 on side 0, and no `destroyed`.
    expect(sim.flatMap((e) => (e.kind === 'removed' ? [[e.entity, e.side]] : []))).toEqual([[0, 0]]);
    expect(mission.flatMap((e) => (e.kind === 'removed' ? [[e.entity, e.side]] : []))).toEqual([[0, 0]]);
    expect(sim.flatMap((e) => (e.kind === 'destroyed' ? [e.entity] : []))).toEqual([1]);
    expect([w.sim.state.alive[0], w.sim.state.removed[0]]).toEqual([0, 1]);
    // The one unitLost is the destroyed man's (the control), never the removed one's.
    expect(mission.flatMap((e) => (e.kind === 'unitLost' ? [[e.entity, e.side, e.unit]] : []))).toEqual([[1, 0, 'm_squad']]);
  });

  it('the removal is reported once and the loss once, however long the mission runs on', () => {
    const w = removalWorld();
    w.sim.debugKill(1);
    const first = w.step(1 * TICKS_PER_SECOND).mission;
    const later = w.step(2 * TICKS_PER_SECOND).mission;
    const count = (evs: MissionEvent[], kind: 'removed' | 'unitLost'): number => evs.filter((e) => e.kind === kind).length;
    expect([count(first, 'removed'), count(first, 'unitLost')]).toEqual([1, 1]);
    expect([count(later, 'removed'), count(later, 'unitLost')]).toEqual([0, 0]);
  });

  // The lead's ruling of 20 Nov 2026: a side-0 unit removed from play by a script is NOT lost anywhere, so the score agrees
  // with the debrief above. The same world, run to its win (survive_until 10 s): 0 removed, 1 destroyed (the control, so
  // a count that reads zero for every input cannot pass), 2 holds. Each scoring read counts the destroyed man and only him.
  // Falsified: restoring the pre-ruling `isLost` clause (a `removed` body is lost unless ADMITTED/GONE) turns every one red.
  function removalWin(): { w: World; end: Extract<MissionEvent, { kind: 'missionEnd' }> } {
    const w = makeWorld(
      baseMission({
        starting_force: [
          { unit: 'm_squad', count: 1, at: [3, 3], group: 'taken' },
          { unit: 'm_squad', count: 1, at: [3, 6] },
          { unit: 'm_squad', count: 1, at: [3, 9] },
        ],
        ledger: { requires: [], produces: ['campaign.mission_results'] },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 10 }],
        triggers: [{ id: 'take_one', on: { kind: 'timer_s', value: 0 }, do: { kind: 'remove', group: 'taken' } }],
      })
    );
    w.sim.debugKill(1);
    const end = w.step(12 * TICKS_PER_SECOND).mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    expect([w.sim.state.alive[0], w.sim.state.removed[0], w.sim.state.alive[1], w.sim.state.removed[1]]).toEqual([0, 1, 0, 0]);
    expect([end.result, w.runtime.result]).toEqual(['victory', 'victory']);
    return { w, end };
  }

  it('lostByType (so the challenge `lost`) counts the destroyed man and not the removed one', () => {
    const { w } = removalWin();
    expect(w.runtime.lostByType()).toEqual({ m_squad: 1 });
  });

  it('startingHome (credits` "brought home") keeps the removed man home; the destroyed one is not', () => {
    const { w } = removalWin();
    expect([w.runtime.startingCount, w.runtime.startingHome]).toEqual([3, 2]);
    const input = creditInputFrom(w.runtime, w.runtime.roeScore, undefined);
    expect([input.fielded, input.lost]).toEqual([3, 1]);
    // Two home at 10 each, with the win; the Conduct term is the same in both readings, so it is read off the input.
    const conduct = creditsFor({ ...input, fielded: 0, lost: 0 }) - CREDIT_WEIGHTS.win;
    expect(creditsFor(input)).toBe(CREDIT_WEIGHTS.win + 2 * CREDIT_WEIGHTS.unitHome + conduct);
  });

  it('the ledger`s campaign.mission_results.lost is 1, the destroyed man alone', () => {
    const { end } = removalWin();
    const results = end.ledger['campaign.mission_results'] as Record<string, { lost: number }>;
    expect(results.test_mission.lost).toBe(1);
  });

  // The wipe is NOT the scoring predicate (`outOfTheFight`, kept apart from `isLost`): a force wholly out of play, one man
  // removed and the other dead, is still wiped, exactly as before the ruling -- and the removed man is still not lost.
  // Falsified: reading the wipe off `isLost` leaves this force unwiped (the removed man holds it off), and the test goes red.
  it('a force partly removed and partly dead is still wiped (force_destroyed), and only the dead man is lost', () => {
    const w = makeWorld(
      baseMission({
        starting_force: [
          { unit: 'm_squad', count: 1, at: [3, 3], group: 'taken' },
          { unit: 'm_squad', count: 1, at: [3, 6] },
        ],
        ledger: { requires: [], produces: ['campaign.mission_results'] },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
        triggers: [{ id: 'take_one', on: { kind: 'timer_s', value: 0 }, do: { kind: 'remove', group: 'taken' } }],
      })
    );
    w.sim.debugKill(1);
    const end = w.step(2 * TICKS_PER_SECOND).mission.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    expect([end.result, w.runtime.defeatCause]).toEqual(['defeat', 'force_destroyed']);
    expect([w.runtime.startingHome, w.runtime.lostByType()]).toEqual([1, { m_squad: 1 }]);
    expect((end.ledger['campaign.mission_results'] as Record<string, { lost: number }>).test_mission.lost).toBe(1);
  });

  // The lead's roster ruling of 20 Nov 2026: a side-0 man a `remove` trigger takes off the field comes BACK onto the brigade
  // roster, alive; an abducted one is MISSING (no memorial, off the roster). The control in each world is a DESTROYED man,
  // who is neither on the roster nor missing. Ids: 0 is taken by the trigger (or, in the abduction world, abducted), 1 is
  // destroyed, 2 holds.
  // Falsified: dropping the kept-removal line in `checkEnd` (a body off the board is skipped, as before), and marking an
  // abducted man lost (`isTaken` read as `isLost`), each turn these red.
  /** `unfired`: the abduct trigger names man 0 among its captives but fires only at 600 s (never, here), and a `remove`
   *  trigger takes him at 0 s instead. `rescued`: man 0, in a FIRED abduction's captives, leaves as a rescued wounded man
   *  does (ADMITTED 3 or GONE 4), not as one taken. */
  function rosterWin(o: { loaned?: number[]; abducted?: boolean; prior?: LedgerMissingEntry[]; unfired?: boolean; rescued?: 3 | 4 } = {}): {
    w: World;
    end: Extract<MissionEvent, { kind: 'missionEnd' }>;
    events: MissionEvent[];
  } {
    const abducted = o.abducted === true || o.unfired === true || o.rescued !== undefined;
    const unfired = o.unfired === true;
    const w = makeWorld(
      baseMission({
        starting_force: [
          { unit: 'm_squad', count: 1, at: [3, 3], group: 'taken' },
          { unit: 'm_squad', count: 1, at: [3, 6] },
          { unit: 'm_squad', count: 1, at: [3, 9] },
        ],
        ...(abducted
          ? {
              enemy: { garrison: [{ unit: 'm_squad', count: 1, at: [24, 2], group: 'takers' }] },
              civilians: { groups: [{ unit: 'm_civ', count: 1, at: [24, 4], group: 'villagers' }] },
            }
          : {}),
        ledger: { requires: [], produces: ['roster.surviving_units'] },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 10 }],
        triggers: [
          ...(abducted
            ? [{ id: 'led_away', on: { kind: 'timer_s' as const, value: unfired ? 600 : 0 }, do: { kind: 'abduct', group: 'takers', captives: 'villagers', to: 'exit', zone: 'exit_zone' } }]
            : []),
          ...(!abducted || unfired ? [{ id: 'take_one', on: { kind: 'timer_s' as const, value: 0 }, do: { kind: 'remove', group: 'taken' } }] : []),
        ],
      }),
      {
        ...(o.loaned !== undefined ? { loaned: o.loaned } : {}),
        ...(o.prior !== undefined ? { ledger: { 'roster.missing': o.prior } } : {}),
        markers: { exit: [26, 9] },
        zones: { exit_zone: [25, 8, 3, 3] },
      },
    );
    if (abducted) {
      // SYNTHETIC: `start()` refuses a side-0 captive and `stepAbductions` takes side 2 alone, so no shipped path can
      // abduct a KDF soldier. Man 0 is written into the captives group after `start()` and taken the way `stepAbductions`
      // takes (`removeFromPlay`) once the trigger has fired.
      (w.runtime as unknown as { groups: Map<string, number[]> }).groups.get('villagers')?.push(0);
    }
    w.sim.debugKill(1);
    const events = w.step(1).mission;
    if (abducted && !unfired) w.sim.removeFromPlay(0);
    if (o.rescued !== undefined) (w.sim.state.woundState as Uint8Array)[0] = o.rescued;
    events.push(...w.step(11 * TICKS_PER_SECOND).mission);
    const end = events.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    expect(end.result).toBe('victory');
    expect([w.sim.state.alive[0], w.sim.state.removed[0], w.sim.state.alive[1], w.sim.state.removed[1]]).toEqual([0, 1, 0, 0]);
    return { w, end, events };
  }
  const rosterOf = (end: Extract<MissionEvent, { kind: 'missionEnd' }>) => end.ledger['roster.surviving_units'] as LedgerRosterEntry[];

  it('a man a remove trigger took comes back onto the roster, alive; the destroyed one does not', () => {
    const { end } = rosterWin();
    // Two of three: the removed man and the one who held (a stripe: he stood when the hold completed). Both came back.
    expect(rosterOf(end)).toEqual([
      { type: 'm_squad', veterancy: 0, missions: 1, kills: 0 },
      { type: 'm_squad', veterancy: 1, missions: 1, kills: 0 },
    ]);
    expect(end.survivors).toEqual(['m_squad', 'm_squad']);
    expect('roster.missing' in end.ledger).toBe(false);
  });

  it('a LOANED man a remove trigger took goes back to the lender, not onto the roster (L-1)', () => {
    const { end, w } = rosterWin({ loaned: [0] });
    expect(rosterOf(end)).toHaveLength(1);
    expect(w.runtime.isOnLoan(0)).toBe(true);
    // ...and he is still not lost.
    expect([w.runtime.startingHome, w.runtime.lostByType()]).toEqual([2, { m_squad: 1 }]);
  });

  it('an abducted man is MISSING: on roster.missing, off the roster, no unitLost; the destroyed one is a loss, not missing', () => {
    const { end, w, events } = rosterWin({ abducted: true });
    expect(rosterOf(end)).toEqual([{ type: 'm_squad', veterancy: 1, missions: 1, kills: 0 }]);
    expect(end.ledger['roster.missing']).toEqual([{ type: 'm_squad', veterancy: 0, missions: 0, kills: 0, missionId: 'test_mission' }]);
    expect(end.survivors).toEqual(['m_squad']);
    // No memorial: `roster.lost` is fed by `unitLost`, raised for the destroyed man alone.
    expect(events.flatMap((e) => (e.kind === 'unitLost' ? [e.entity] : []))).toEqual([1]);
    expect(w.runtime.lostByType()).toEqual({ m_squad: 1 });
  });

  it('roster.missing is appended to what came in, and a loaned abducted man is not on it', () => {
    const prior: LedgerMissingEntry[] = [{ type: 'm_tank', veterancy: 2, missions: 3, kills: 4, name: 'Ari', missionId: 'earlier' }];
    expect(rosterWin({ abducted: true, prior }).end.ledger['roster.missing']).toEqual([
      ...prior,
      { type: 'm_squad', veterancy: 0, missions: 0, kills: 0, missionId: 'test_mission' },
    ]);
    // Loaned: nothing to add, so the key is not written at all (the prior rides `ctx.ledger`, untouched).
    expect('roster.missing' in rosterWin({ abducted: true, loaned: [0], prior }).end.ledger).toBe(false);
  });

  // The two guards in `isTaken` (the PR 1683 delta review): an abduction takes a man only once its trigger has FIRED,
  // and a rescued wounded man is never taken. The control for both is the abducted test above (fired, not rescued:
  // missing). Falsified: `isTaken` ignoring `firedTriggers` turns (a) red; `isTaken` without its ADMITTED/GONE guard
  // turns (b) red.
  it('(a) a man named in an UNFIRED abduction`s captives, taken by a remove trigger, is kept, not missing', () => {
    const { end, w } = rosterWin({ unfired: true });
    // The abduction never fired; the `remove` trigger did, and it is what took him.
    expect((w.runtime as unknown as { firedTriggers: boolean[] }).firedTriggers).toEqual([false, true]);
    expect((w.runtime as unknown as { groups: Map<string, number[]> }).groups.get('villagers')).toContain(0);
    expect(rosterOf(end)).toHaveLength(2);
    expect('roster.missing' in end.ledger).toBe(false);
  });

  it('(b) a rescued man (ADMITTED or GONE) in a FIRED abduction`s captives is kept, not missing', () => {
    for (const rescued of [3, 4] as const) {
      const { end, w } = rosterWin({ rescued });
      expect((w.runtime as unknown as { firedTriggers: boolean[] }).firedTriggers).toEqual([true]);
      expect(w.sim.state.woundState[0]).toBe(rescued);
      expect(rosterOf(end)).toHaveLength(2);
      expect('roster.missing' in end.ledger).toBe(false);
    }
  });
});

// Population cap (GH-183 F3 Task 3): `population(side)` counts every living unit of the
// side however it got there (D1) plus the player's queued builds (D2); `buildBlockedReason`
// refuses a build that would pass the cap, after the unlock and camp checks; a cap never
// removes anything (D3). The campaign sets no cap (the schema refuses one), so every fixture
// here caps through `ctx.popCaps`, which also overrides `resources.pop_cap`.
describe('population cap (GH-183 F3)', () => {
  const POP_BASE: UnitTypeJson = {
    id: 'pop_inf',
    role: 'infantry', // no role derives as wheeled: cannot board, never braces (#402's fixture trap)
    hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
    mobility: { speed_tiles_s: 1.5 },
    sensors: { optics: 1.0, sight_tiles: 8, signature: 0.6 },
    abilities: ['garrison'],
    weapons: [
      { id: 'rifles', type: 'small_arms', range_tiles: 7, effective_range_tiles: 5.5, accuracy: 0.6, penetration: 8, damage: 25, suppression: 40, rof_per_min: 300 },
    ],
  };
  const POP_HEAVY: UnitTypeJson = { ...POP_BASE, id: 'pop_heavy', cost: { population: 2 } };
  const POP_DRONE: UnitTypeJson = {
    id: 'pop_drone',
    role: 'drone',
    hull: { hp: 120, armor: { front: 0, side: 0, rear: 0 } },
    mobility: { speed_tiles_s: 2.2 },
    sensors: { optics: 2, sight_tiles: 16, signature: 0.3 },
    cost: { population: 0 },
  };
  const POP_APC: UnitTypeJson = {
    id: 'pop_apc',
    role: 'apc',
    hull: { hp: 900, armor: { front: 20, side: 15, rear: 10 }, transport_slots: 3 },
    mobility: { speed_tiles_s: 2.2, turn_rate_deg_s: 160 },
    sensors: { optics: 1.0, sight_tiles: 9, signature: 0.8 },
  };
  const POP_CIV: UnitTypeJson = {
    id: 'pop_civ',
    hull: { hp: 200, armor: { front: 0, side: 0, rear: 0 } },
    mobility: { speed_tiles_s: 0.8 },
    sensors: { optics: 0.5, sight_tiles: 4, signature: 0.7 },
  };
  const CATALOGUE: Record<
    string,
    { logistics: number; buildTimeS: number; population: number; unlock?: { roeMin?: number } }
  > = {
    pop_inf: { logistics: 10, buildTimeS: 1, population: 1 },
    pop_heavy: { logistics: 10, buildTimeS: 1, population: 2 },
    pop_drone: { logistics: 10, buildTimeS: 1, population: 0 },
    pop_gated: { logistics: 10, buildTimeS: 1, population: 1, unlock: { roeMin: 60 } },
  };
  const GATED: UnitTypeJson = { ...POP_BASE, id: 'pop_gated' };
  const CAMP = { id: 'pop_camp', name: 'Field Camp', hp_per_tile: 300, garrison_slots: 3, produces_for: 0 };

  function popWorld(
    partial: Partial<MissionJson>,
    cap: number | null | undefined,
    opts: { house?: boolean; tunnel?: boolean; camp?: boolean; caps?: readonly [number | null, number | null] } = {}
  ): World & { house: number } {
    const sim = new Sim({ seed: 7, width: 28, height: 12, capacity: 64 });
    const ids = new Map<string, number>();
    for (const t of [POP_BASE, POP_HEAVY, POP_DRONE, POP_APC, POP_CIV, GATED]) ids.set(t.id, sim.addUnitType(t));
    let house = -1;
    if (opts.house === true) {
      const ht = sim.addStructureType({ id: 'pop_house', name: 'House', hp_per_tile: 200, garrison_slots: 4, rubble_cover: 2 });
      house = sim.addStructure(ht, [5 * sim.width + 8, 5 * sim.width + 10]);
    }
    if (opts.camp === true) sim.addStructureType(CAMP);
    const tunnels: TunnelRouteJson[] = [];
    if (opts.tunnel === true) {
      const route: TunnelRouteJson = { id: 'tn_pop', points: [[1, 1], [3, 1]], dig_tiles_per_s: 1 };
      sim.addTunnel(route);
      tunnels.push(route);
    }
    const mission = baseMission({
      map: { file: 'none', player_start: [4, 6] },
      objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      resources: { logistics_start: 1000 },
      ...(opts.camp === true ? { structures: [{ type: 'pop_camp', at: [18, 8], size: [2, 2] }] } : {}),
      ...partial,
    });
    const runtime = new MissionRuntime(sim, mission, {
      typeIdOf: (u) => {
        const t = ids.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: {},
      zones: {},
      ledger: {},
      unitInfo: (u) => CATALOGUE[u] ?? null,
      ...(tunnels.length > 0 ? { tunnels } : {}),
      ...(opts.caps !== undefined ? { popCaps: opts.caps } : cap !== undefined ? { popCaps: [cap, null] as const } : {}),
    });
    runtime.start();
    return {
      sim,
      runtime,
      house,
      step: (ticks: number) => {
        const out: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
        for (let i = 0; i < ticks; i++) {
          const se = sim.tick();
          out.sim.push(...se);
          out.mission.push(...runtime.step(se));
        }
        return out;
      },
    };
  }
  const squad = (n: number, unit = 'pop_inf', at: [number, number] = [3, 5]): PlacementJson => ({ unit, count: n, at });

  it('uncapped: the view is null and every build behaves as on main', () => {
    const w = popWorld({ starting_force: [squad(12)] }, undefined);
    expect(w.runtime.popCap(0)).toBeNull();
    expect(w.runtime.populationView()).toBeNull();
    expect(w.runtime.population(0)).toBe(12);
    expect(w.runtime.buildBlockedReason('pop_heavy')).toBeNull();
    expect(w.runtime.requestBuild('pop_heavy')).toBe(true);
    expect(w.runtime.popCapped('pop_heavy')).toBe(false);
  });

  it('cap 6 with 5 used: a 1-pop build succeeds, a 2-pop build is refused and costs nothing', () => {
    const w = popWorld({ starting_force: [squad(5)] }, 6);
    expect(w.runtime.population(0)).toBe(5);
    expect(w.runtime.populationView()).toEqual({ used: 5, cap: 6 });
    expect(w.runtime.buildBlockedReason('pop_heavy')).toBe('population cap reached (5/6)');
    const before = w.runtime.logistics;
    expect(w.runtime.requestBuild('pop_heavy')).toBe(false);
    expect(w.runtime.logistics).toBe(before);
    expect(w.runtime.production.length).toBe(0);
    expect(w.runtime.requestBuild('pop_inf')).toBe(true);
    expect(w.runtime.logistics).toBe(before - 10);
  });

  it('a queued build reserves its slot at queue time (D2): the third at 5/7 is refused', () => {
    const w = popWorld({ starting_force: [squad(5)] }, 7);
    expect(w.runtime.requestBuild('pop_inf')).toBe(true);
    expect(w.runtime.population(0)).toBe(6);
    expect(w.runtime.requestBuild('pop_inf')).toBe(true);
    expect(w.runtime.population(0)).toBe(7);
    const before = w.runtime.logistics;
    expect(w.runtime.requestBuild('pop_inf')).toBe(false);
    expect(w.runtime.buildBlockedReason('pop_inf')).toBe('population cap reached (7/7)');
    expect(w.runtime.logistics).toBe(before);
  });

  it('a build that completes is counted exactly once on every tick across its spawn', () => {
    const w = popWorld({ starting_force: [squad(5)] }, 7);
    expect(w.runtime.requestBuild('pop_inf')).toBe(true);
    const spawned = w.sim.entityCount;
    for (let t = 0; t < 3 * TICKS_PER_SECOND; t++) {
      w.step(1);
      expect(w.runtime.population(0)).toBe(6);
    }
    expect(w.sim.entityCount).toBe(spawned + 1); // it did arrive during the loop
    expect(w.runtime.production.length).toBe(0);
  });

  it('a unit that dies frees its population on the same tick', () => {
    const w = popWorld({ starting_force: [squad(3, 'pop_heavy')] }, 6);
    expect(w.runtime.population(0)).toBe(6);
    expect(w.runtime.buildBlockedReason('pop_inf')).toBe('population cap reached (6/6)');
    w.sim.debugKill(0);
    expect(w.runtime.population(0)).toBe(4);
    expect(w.runtime.buildBlockedReason('pop_inf')).toBeNull();
    expect(w.runtime.populationView()).toEqual({ used: 4, cap: 6 });
  });

  it('a carried squad still counts (D1)', () => {
    const w = popWorld(
      {
        starting_force: [squad(2, 'pop_inf', [4, 5]), { unit: 'pop_apc', count: 1, at: [9.5, 5.5] }],
      },
      10
    );
    w.sim.queueCommand({ kind: 'load', ids: [0, 1], carrier: 2 });
    for (let t = 0; t < 400 && (w.sim.state.carriedBy[0] < 0 || w.sim.state.carriedBy[1] < 0); t++) w.step(1);
    expect(w.sim.state.carriedBy[0]).toBe(2);
    expect(w.sim.state.carriedBy[1]).toBe(2);
    expect(w.runtime.population(0)).toBe(3);
  });

  it('a garrisoned squad still counts (D1)', () => {
    const w = popWorld({ starting_force: [squad(2, 'pop_inf', [4, 5])] }, 10, { house: true });
    w.sim.queueCommand({ kind: 'garrison', ids: [0, 1], structure: w.house });
    for (let t = 0; t < 600 && (w.sim.state.garrisonedIn[0] < 0 || w.sim.state.garrisonedIn[1] < 0); t++) w.step(1);
    expect(w.sim.state.garrisonedIn[0]).toBe(w.house);
    expect(w.sim.state.garrisonedIn[1]).toBe(w.house);
    expect(w.runtime.population(0)).toBe(2);
  });

  it('a buried squad still counts (D1)', () => {
    const w = popWorld(
      { starting_force: [{ unit: 'pop_inf', count: 2, at: [1, 1], in_tunnel: 'tn_pop' }] },
      10,
      { tunnel: true }
    );
    expect(w.sim.state.tunnelIn[0]).toBe(0);
    expect(w.sim.state.tunnelIn[1]).toBe(0);
    expect(w.runtime.population(0)).toBe(2);
  });

  it('a drone (population 0) is never refused by the cap, full or over', () => {
    const full = popWorld({ starting_force: [squad(3)] }, 3);
    expect(full.runtime.buildBlockedReason('pop_inf')).toBe('population cap reached (3/3)');
    expect(full.runtime.buildBlockedReason('pop_drone')).toBeNull();
    expect(full.runtime.requestBuild('pop_drone')).toBe(true);
    expect(full.runtime.population(0)).toBe(3);
    const over = popWorld({ starting_force: [squad(5)] }, 3);
    expect(over.runtime.buildBlockedReason('pop_drone')).toBeNull();
    expect(over.runtime.requestBuild('pop_drone')).toBe(true);
  });

  it('a starting force of 8 under a cap of 6 stands, and builds wait until two die (D3)', () => {
    const w = popWorld({ starting_force: [squad(8)] }, 6);
    expect(w.sim.entityCount).toBe(8);
    expect(w.runtime.population(0)).toBe(8);
    expect(w.runtime.buildBlockedReason('pop_inf')).toBe('population cap reached (8/6)');
    expect(w.runtime.requestBuild('pop_inf')).toBe(false);
    w.sim.debugKill(0);
    w.sim.debugKill(1);
    expect(w.runtime.population(0)).toBe(6);
    expect(w.runtime.requestBuild('pop_inf')).toBe(false); // 6 + 1 > 6
    w.sim.debugKill(2);
    expect(w.runtime.requestBuild('pop_inf')).toBe(true); // 5 + 1 <= 6
  });

  it('a trigger spawn above the cap spawns (D3)', () => {
    const w = popWorld(
      {
        starting_force: [squad(2)],
        triggers: [
          { id: 'arrive', on: { kind: 'timer_s', value: 1 }, do: { kind: 'reinforce', units: [squad(3, 'pop_inf', [2, 6])] } },
        ],
      },
      3
    );
    w.step(40);
    expect(w.sim.entityCount).toBe(5);
    expect(w.runtime.population(0)).toBe(5);
    expect(w.runtime.buildBlockedReason('pop_inf')).toBe('population cap reached (5/3)');
  });

  it('counts a side by the sim side of each unit: civilians count for nobody (C-R7)', () => {
    const w = popWorld(
      {
        starting_force: [squad(2)],
        enemy: { garrison: [{ unit: 'pop_heavy', count: 2, at: [24, 5] }] },
        civilians: { groups: [{ unit: 'pop_civ', count: 3, at: [14, 8] }] },
      },
      undefined,
      { caps: [null, 4] }
    );
    expect(w.runtime.population(0)).toBe(2);
    expect(w.runtime.population(1)).toBe(4);
    expect(w.runtime.popCap(0)).toBeNull();
    expect(w.runtime.popCap(1)).toBe(4);
  });

  it('the cap is ctx.popCaps, which overrides resources.pop_cap, else the mission field for side 0', () => {
    const fromMission = popWorld({ starting_force: [squad(2)], resources: { logistics_start: 100, pop_cap: 9 } }, undefined);
    expect(fromMission.runtime.popCap(0)).toBe(9);
    expect(fromMission.runtime.popCap(1)).toBeNull();
    expect(fromMission.runtime.populationView()).toEqual({ used: 2, cap: 9 });
    const overridden = popWorld({ starting_force: [squad(2)], resources: { logistics_start: 100, pop_cap: 9 } }, 4);
    expect(overridden.runtime.popCap(0)).toBe(4);
    const lifted = popWorld({ starting_force: [squad(2)], resources: { logistics_start: 100, pop_cap: 9 } }, null);
    expect(lifted.runtime.popCap(0)).toBeNull();
  });

  describe('popCapped: true only when the cap is the first refusal', () => {
    it('is true for an ungated 2-pop build at 11/12', () => {
      const w = popWorld({ starting_force: [squad(11)] }, 12);
      expect(w.runtime.buildBlockedReason('pop_heavy')).toBe('population cap reached (11/12)');
      expect(w.runtime.popCapped('pop_heavy')).toBe(true);
      expect(w.runtime.popCapped('pop_inf')).toBe(false); // 11 + 1 <= 12
    });

    it('is false for a gated, still-locked unit on a full side: the gate speaks first', () => {
      const w = popWorld({ starting_force: [squad(12)] }, 12);
      expect(w.runtime.popCapped('pop_inf')).toBe(true);
      expect(w.runtime.buildBlockedReason('pop_gated')).toMatch(/Conduct 60/);
      expect(w.runtime.popCapped('pop_gated')).toBe(false);
    });

    it('is false when the camp is destroyed: the camp reason speaks first', () => {
      const w = popWorld({ starting_force: [squad(12)] }, 12, { camp: true });
      expect(w.runtime.popCapped('pop_inf')).toBe(true); // camp stands, side full
      let camp = -1;
      for (let i = 0; i < w.sim.structureCount; i++) {
        if (w.sim.structureTypes[w.sim.structures.typeIdx[i]].id === 'pop_camp') camp = i;
      }
      expect(camp).toBeGreaterThanOrEqual(0);
      w.sim.debugDestroyStructure(camp);
      expect(w.runtime.buildBlockedReason('pop_inf')).toBe('field camp destroyed — no production');
      expect(w.runtime.popCapped('pop_inf')).toBe(false);
    });

    it('is false for a drone, and for an unknown unit', () => {
      const w = popWorld({ starting_force: [squad(12)] }, 12);
      expect(w.runtime.popCapped('pop_drone')).toBe(false);
      expect(w.runtime.popCapped('nonsense')).toBe(false);
    });

    it('is false on an uncapped side', () => {
      const w = popWorld({ starting_force: [squad(12)] }, undefined);
      expect(w.runtime.popCapped('pop_heavy')).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// F2 Task 7 (GH-183): held ground pays, contested ground pays nobody, a cut line pays half.
//
// The world is makeWorld's 28 x 12 open map with no camp, so side 0's rear is `player_start`
// (26, 2). Zone `west` [1,1,3,3] starts its route at its centre tile (2, 2) and drives row 2
// east to the rear: the only shortest route on open ground, so an enemy at (14, 3) is within 2
// tiles of tiles x 12..15 (route indices 10..13). Zone `east` [20,8,4,3] starts at (22, 9), well
// clear of that enemy. Every unit is `m_holder` (role infantry, 20000 hp, 1 damage a round), so
// nobody dies by accident; the enemy holds position. A placement stands at its `at` exactly
// (the tile's corner), so an enemy placed at (14, 3) is 0.5 tiles off row 2's centre line.
describe('held-ground income and corridors (F2 Task 7)', () => {
  const ZONES: Record<string, readonly number[]> = { west: [1, 1, 3, 3], east: [20, 8, 4, 3] };
  const MARKERS: Record<string, readonly number[]> = { entry: [2, 10] };
  const WEST = 2 * 28 + 2;
  const REAR = 2 * 28 + 26;
  const mine = (x: number, y: number): PlacementJson => ({ unit: 'm_holder', count: 1, at: [x, y] });
  const theirs = (x: number, y: number): PlacementJson => ({
    unit: 'm_holder',
    count: 1,
    at: [x, y],
    stance: { kind: 'hold_position' },
  });
  interface IncomeOpts {
    base?: number;
    zones?: { zone: string; rate_per_min: number }[];
    corridor?: boolean;
    entry?: string;
    force?: PlacementJson[];
    enemy?: PlacementJson[];
    roadMask?: Uint8Array;
    tunnels?: TunnelRouteJson[];
    start?: number;
    economy?: { logisticsStart: readonly [number, number]; logisticsRatePerMin: readonly [number, number] };
    structures?: MissionJson['structures'];
  }
  function incomeWorld(o: IncomeOpts, prep?: (sim: Sim) => void): World {
    return makeWorld(
      baseMission({
        map: { file: 'none', player_start: [26, 2] },
        starting_force: o.force ?? [],
        enemy: { garrison: o.enemy ?? [] },
        ...(o.structures !== undefined ? { structures: o.structures } : {}),
        resources: {
          logistics_start: o.start ?? 0,
          logistics_rate_per_min: o.base ?? 0,
          ...(o.zones !== undefined ? { income_zones: o.zones } : {}),
          ...(o.corridor !== undefined ? { supply_corridor: o.corridor } : {}),
          ...(o.entry !== undefined ? { supply_entry: o.entry } : {}),
        },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      }),
      {
        zones: ZONES,
        markers: MARKERS,
        ...(o.roadMask !== undefined ? { roadMask: o.roadMask } : {}),
        ...(o.tunnels !== undefined ? { tunnels: o.tunnels } : {}),
        ...(o.economy !== undefined ? { economy: o.economy } : {}),
      },
      (sim) => {
        for (const t of o.tunnels ?? []) sim.addTunnel(t);
        prep?.(sim);
      }
    );
  }
  const zoneOf = (w: World, id: string) => {
    const z = w.runtime.incomeZones.find((e) => e.zone === id);
    if (z === undefined) throw new Error(`no income zone ${id}`);
    return z;
  };

  it('a held, uncut zone pays its rate to the holder, on top of the base', () => {
    const w = incomeWorld({ base: 60, zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(2, 2)] });
    w.step(1200);
    expect(w.runtime.logistics).toBe(60 + 45);
    const z = zoneOf(w, 'west');
    expect(z.state).toBe(0);
    expect(z.holder).toBe(0);
    expect(z.cut).toBeNull();
    expect(z.cutSpan).toBeNull();
    expect(z.paysPerMin).toBe(45);
    expect(z.ratePerMin).toBe(45);
    expect(z.rect).toEqual([1, 1, 3, 3]);
    // The route runs from the zone's centre tile to the rear, along row 2.
    expect(z.route).not.toBeNull();
    expect(z.route?.[0]).toBe(WEST);
    expect(z.route?.[(z.route?.length ?? 1) - 1]).toBe(REAR);
    expect(z.route?.length).toBe(25);
    expect(w.runtime.incomePerMin).toEqual({ base: 60, zones: 45, halvedBy: null });
  });

  it('a contested zone pays nobody, and an empty zone pays nobody', () => {
    const w = incomeWorld({
      zones: [{ zone: 'west', rate_per_min: 45 }, { zone: 'east', rate_per_min: 60 }],
      force: [mine(21, 9)],
      enemy: [theirs(22, 9)],
    });
    const { mission } = w.step(1200);
    expect(w.runtime.logisticsOf(0)).toBe(0);
    expect(w.runtime.logisticsOf(1)).toBe(0);
    expect(zoneOf(w, 'east').state).toBe(-2);
    expect(zoneOf(w, 'east').holder).toBe(-1);
    expect(zoneOf(w, 'west').state).toBe(-1);
    for (const id of ['west', 'east']) expect(zoneOf(w, id).paysPerMin).toBe(0);
    expect(w.runtime.incomePerMin).toEqual({ base: 0, zones: 0, halvedBy: null });
    // A1: the contested zone said so once, on the first tick; the empty one said nothing.
    const said = mission.filter((e) => e.kind === 'zoneHolder');
    expect(said).toEqual([{ kind: 'zoneHolder', tick: 1, zone: 'east', holder: -1, contested: true }]);
  });

  it('a cut corridor halves that zone only, and the other zone and the base pay in full', () => {
    const w = incomeWorld({
      base: 60,
      zones: [{ zone: 'west', rate_per_min: 45 }, { zone: 'east', rate_per_min: 60 }],
      force: [mine(2, 2), mine(21, 9)],
      enemy: [theirs(14, 3)],
    });
    const { mission } = w.step(2400);
    // 45/min cut is 22.5/min: 45 over two minutes, exactly; east pays 60/min in full, and so
    // does the base (no convoy: a zone's cut never touches it).
    expect(w.runtime.logistics).toBe(45 + 120 + 120);
    const west = zoneOf(w, 'west');
    const east = zoneOf(w, 'east');
    expect(west.cut).toBe('interdicted');
    expect(east.cut).toBeNull();
    expect(west.paysPerMin).toBe(22.5);
    expect(east.paysPerMin).toBe(60);
    expect(w.runtime.incomePerMin).toEqual({ base: 60, zones: 82.5, halvedBy: null });
    // A3: the enemy at (14.0, 3.0) is within 2 tiles of the centres of route tiles x 12..15
    // (12.5 is 1.5 + 0.5 off: 1.58; 11.5 is 2.55), indices 10..13.
    expect(west.cutSpan).toEqual([10, 13]);
    expect(east.cutSpan).toBeNull();
    // The cut was announced once, on the first tick, and never cleared.
    const cuts = mission.filter((e) => e.kind === 'corridor');
    expect(cuts).toEqual([{ kind: 'corridor', tick: 1, zone: 'west', cut: 'interdicted' }]);
  });

  it('an odd rate halved accrues exactly: 45/min cut is 45 units of 1/2400 a tick', () => {
    const w = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(2, 2)], enemy: [theirs(14, 3)] });
    w.step(159);
    expect(w.runtime.logistics).toBe(2); // 159 * 45 = 7155 < 7200
    w.step(1);
    expect(w.runtime.logistics).toBe(3); // 160 * 45 = 7200, exactly three
    w.step(2400 - 160);
    expect(w.runtime.logistics).toBe(45);
  });

  it('with supply_corridor, a cut convoy route halves the base; without it nothing does (D2)', () => {
    // The enemy stands one tile from the entry (2, 10), the convoy's first tile.
    const cut = incomeWorld({ base: 120, corridor: true, entry: 'entry', force: [mine(24, 2)], enemy: [theirs(3, 10)] });
    cut.step(1200);
    expect(cut.runtime.logistics).toBe(60);
    expect(cut.runtime.incomePerMin).toEqual({ base: 60, zones: 0, halvedBy: 'interdicted' });
    const convoy = cut.runtime.convoyRoute;
    expect(convoy).not.toBeNull();
    expect(convoy?.cut).toBe('interdicted');
    expect(convoy?.route?.[0]).toBe(10 * 28 + 2);
    expect(convoy?.cutSpan?.[0]).toBe(0);

    // No supply_corridor: the same enemy on the same line halves nothing.
    const off = incomeWorld({ base: 120, entry: 'entry', force: [mine(24, 2)], enemy: [theirs(3, 10)] });
    off.step(1200);
    expect(off.runtime.logistics).toBe(120);
    expect(off.runtime.convoyRoute).toBeNull();
    expect(off.runtime.incomePerMin.halvedBy).toBeNull();
    // supply_corridor with no entry: no convoy, nothing halves.
    const noEntry = incomeWorld({ base: 120, corridor: true, force: [mine(24, 2)], enemy: [theirs(3, 10)] });
    noEntry.step(1200);
    expect(noEntry.runtime.logistics).toBe(120);
    expect(noEntry.runtime.convoyRoute).toBeNull();
    // And no supply_corridor with an enemy standing ON a road: still nothing.
    const road = new Uint8Array(28 * 12);
    for (let x = 0; x < 28; x++) road[10 * 28 + x] = 1;
    const onRoad = incomeWorld({ base: 120, entry: 'entry', force: [mine(24, 2)], enemy: [theirs(5, 10)], roadMask: road });
    onRoad.step(1200);
    expect(onRoad.runtime.logistics).toBe(120);
  });

  describe('ctx.economy: the per-side start purse and base rate (F4 Task 2b)', () => {
    const purses = (w: World) => [w.runtime.logisticsOf(0), w.runtime.logisticsOf(1)];

    it('seeds both purses and pays both base rates', () => {
      const w = incomeWorld({ economy: { logisticsStart: [400, 640], logisticsRatePerMin: [120, 60] } });
      expect(purses(w)).toEqual([400, 640]);
      w.step(1200);
      expect(purses(w)).toEqual([520, 700]);
    });

    it('absent: side 0 from resources, side 1 nothing (today)', () => {
      const w = incomeWorld({ start: 400, base: 120 });
      w.step(1200);
      expect(purses(w)).toEqual([520, 0]);
    });

    it('the context wins over the mission resources block', () => {
      const w = incomeWorld({ start: 50, base: 7, economy: { logisticsStart: [400, 0], logisticsRatePerMin: [0, 0] } });
      expect(w.runtime.logisticsOf(0)).toBe(400);
      w.step(1200);
      expect(purses(w)).toEqual([400, 0]);
    });

    it("a cut convoy halves side 0's base and never side 1's", () => {
      const w = incomeWorld({
        corridor: true,
        entry: 'entry',
        force: [mine(24, 2)],
        enemy: [theirs(3, 10)],
        economy: { logisticsStart: [0, 0], logisticsRatePerMin: [120, 60] },
      });
      w.step(1200);
      expect(w.runtime.convoyRoute?.cut).toBe('interdicted');
      expect(purses(w)).toEqual([60, 60]);
      expect(w.runtime.incomePerMin.base).toBe(60);
    });

    it('a start above the Int32 purse ceiling throws at construction; the ceiling itself constructs', () => {
      expect(() => incomeWorld({ economy: { logisticsStart: [0, 894785], logisticsRatePerMin: [0, 0] } })).toThrow(
        'economy.logisticsStart[1] 894785 is above 894784, the largest start an Int32 purse in 1/2400ths holds',
      );
      const ok = incomeWorld({ economy: { logisticsStart: [0, 894784], logisticsRatePerMin: [0, 0] } });
      expect(ok.runtime.logisticsOf(1)).toBe(894784);
    });
  });

  it('a cut convoy halves the base and never a zone', () => {
    const w = incomeWorld({
      base: 120,
      corridor: true,
      entry: 'entry',
      zones: [{ zone: 'east', rate_per_min: 60 }],
      force: [mine(21, 9)],
      enemy: [theirs(3, 10)],
    });
    w.step(1200);
    expect(w.runtime.logistics).toBe(60 + 60);
    expect(zoneOf(w, 'east').cut).toBeNull();
    expect(w.runtime.incomePerMin).toEqual({ base: 60, zones: 60, halvedBy: 'interdicted' });
  });

  it("side 1 holding a zone fills side 1's purse, never the player's, and its zone is never cut", () => {
    // A side-0 unit stands just outside the zone, beside where a route would run; side 1 has
    // no camp, so it has no rear and its zones have no route to cut.
    const w = incomeWorld({ zones: [{ zone: 'east', rate_per_min: 60 }], force: [mine(25, 10)], enemy: [theirs(21, 9)] });
    const { mission } = w.step(1200);
    expect(w.runtime.logisticsOf(1)).toBe(60);
    expect(w.runtime.logisticsOf(0)).toBe(0);
    const east = zoneOf(w, 'east');
    expect(east.holder).toBe(1);
    expect(east.route).toBeNull();
    expect(east.cut).toBeNull();
    expect(east.paysPerMin).toBe(60);
    // incomePerMin is side 0's: a zone side 1 holds is not in it.
    expect(w.runtime.incomePerMin.zones).toBe(0);
    expect(mission.filter((e) => e.kind === 'zoneHolder')).toEqual([
      { kind: 'zoneHolder', tick: 1, zone: 'east', holder: 1, contested: false },
    ]);
  });

  // F4 Task 7 (R-F4-9, F-4): a structure placed with `side: 1` is side 1's production anchor,
  // so syncRear(1) takes its exit as side 1's rear and a zone side 1 holds gets a route.
  it("a camp placed with side 1 is side 1's rear: its held zone gets a route from the camp's exit", () => {
    const camp = (sim: Sim) => { sim.addStructureType({ id: 'plain_hut', hp_per_tile: 300 }); };
    const w = incomeWorld(
      {
        zones: [{ zone: 'east', rate_per_min: 60 }],
        force: [mine(25, 10)],
        enemy: [theirs(21, 9)],
        structures: [{ type: 'plain_hut', at: [4, 9], size: [2, 2], side: 1 }],
      },
      camp,
    );
    w.step(1200);
    const east = zoneOf(w, 'east');
    expect(east.holder).toBe(1);
    expect(east.route).not.toBeNull();
    const last = east.route?.[(east.route?.length ?? 1) - 1] ?? -1;
    const [rx, ry] = [last % 28, Math.floor(last / 28)];
    const [ex, ey] = w.sim.structureExit(0);
    expect(Math.abs(rx - (ex >> 16))).toBeLessThanOrEqual(1);
    expect(Math.abs(ry - (ey >> 16))).toBeLessThanOrEqual(1);
    expect(w.runtime.productionLines(1)).toHaveLength(1);
    // The control: the same hut without the override is no one's rear.
    const none = incomeWorld(
      {
        zones: [{ zone: 'east', rate_per_min: 60 }],
        force: [mine(25, 10)],
        enemy: [theirs(21, 9)],
        structures: [{ type: 'plain_hut', at: [4, 9], size: [2, 2] }],
      },
      camp,
    );
    none.step(1200);
    expect(zoneOf(none, 'east').route).toBeNull();
    expect(none.runtime.productionLines(1)).toHaveLength(0);
  });

  it('routes and cuts are rechecked every CORRIDOR_RECHECK_TICKS, not every tick', () => {
    expect(CORRIDOR_RECHECK_TICKS).toBe(20);
    const w = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(2, 2)], enemy: [theirs(14, 3)] });
    w.step(25);
    expect(zoneOf(w, 'west').cut).toBe('interdicted');
    const enemy = 1;
    expect(w.sim.state.side[enemy]).toBe(1);
    w.sim.debugKill(enemy);
    // Ticks 26..39: the line still reads cut; the next recheck is tick 40.
    for (let t = 26; t < 40; t++) {
      const { mission } = w.step(1);
      expect(mission.filter((e) => e.kind === 'corridor')).toEqual([]);
      expect(zoneOf(w, 'west').cut).toBe('interdicted');
    }
    const { mission } = w.step(1);
    expect(w.sim.tickCount).toBe(40);
    expect(zoneOf(w, 'west').cut).toBeNull();
    expect(zoneOf(w, 'west').cutSpan).toBeNull();
    expect(mission.filter((e) => e.kind === 'corridor')).toEqual([{ kind: 'corridor', tick: 40, zone: 'west', cut: null }]);
  });

  it("a structure's death rechecks at once, and a route through its rubble opens", () => {
    // A wall across the whole map at x 12..13: the zone has no wheeled way to the rear.
    let wall = -1;
    const w = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(2, 2)] }, (sim) => {
      const t = sim.addStructureType({ id: 't_wall', hp_per_tile: 60 });
      const tiles: number[] = [];
      for (let y = 0; y < 12; y++) for (let x = 12; x < 14; x++) tiles.push(y * 28 + x);
      wall = sim.addStructure(t, tiles);
    });
    w.step(25);
    expect(zoneOf(w, 'west').cut).toBe('unreachable');
    expect(zoneOf(w, 'west').route).toBeNull();
    expect(zoneOf(w, 'west').cutSpan).toBeNull();
    expect(zoneOf(w, 'west').paysPerMin).toBe(22.5);
    w.sim.debugDestroyStructure(wall);
    const { mission } = w.step(1); // tick 26: not a recheck tick
    expect(w.sim.tickCount % CORRIDOR_RECHECK_TICKS).not.toBe(0);
    const west = zoneOf(w, 'west');
    expect(west.cut).toBeNull();
    // The new route crosses the rubble, row 2 straight through x 12 and 13.
    expect(Array.from(west.route ?? [])).toContain(2 * 28 + 12);
    expect(Array.from(west.route ?? [])).toContain(2 * 28 + 13);
    expect(mission.filter((e) => e.kind === 'corridor')).toEqual([{ kind: 'corridor', tick: 26, zone: 'west', cut: null }]);
  });

  it("a zone's route starts at its open tile nearest the centre, ties to the lowest index", () => {
    // A one-tile building on west's centre (2, 2): four open tiles sit 1 away, and (2, 1) has
    // the lowest index.
    const w = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(1, 3)] }, (sim) => {
      const t = sim.addStructureType({ id: 't_post', hp_per_tile: 60 });
      sim.addStructure(t, [2 * 28 + 2]);
    });
    w.step(1);
    expect(zoneOf(w, 'west').holder).toBe(0);
    expect(zoneOf(w, 'west').route?.[0]).toBe(1 * 28 + 2);
  });

  it("the rear is the production anchor's exit tile when a side has one, for side 1 too", () => {
    // Side 0's camp at (24, 8) and side 1's at (8, 8), both 2 x 2. Side 1 holding `east`
    // now has a rear, so its line has a route; side 0's ends at its camp, not player_start.
    let camps: [number, number] = [-1, -1];
    const w = incomeWorld(
      {
        zones: [{ zone: 'west', rate_per_min: 45 }, { zone: 'east', rate_per_min: 60 }],
        force: [mine(2, 2)],
        enemy: [theirs(21, 9)],
      },
      (sim) => {
        const c0 = sim.addStructureType({ id: 't_camp0', hp_per_tile: 300, produces_for: 0 });
        const c1 = sim.addStructureType({ id: 't_camp1', hp_per_tile: 300, produces_for: 1 });
        const block = (x: number, y: number): number[] => [y * 28 + x, y * 28 + x + 1, (y + 1) * 28 + x, (y + 1) * 28 + x + 1];
        camps = [sim.addStructure(c0, block(24, 8)), sim.addStructure(c1, block(8, 8))];
      }
    );
    w.step(1);
    const tileOf = (p: readonly [number, number]): number => (p[1] >> 16) * 28 + (p[0] >> 16);
    const west = zoneOf(w, 'west');
    const east = zoneOf(w, 'east');
    expect(west.route?.[(west.route?.length ?? 1) - 1]).toBe(tileOf(w.sim.structureExit(camps[0])));
    expect(east.holder).toBe(1);
    expect(east.route).not.toBeNull();
    expect(east.route?.[(east.route?.length ?? 1) - 1]).toBe(tileOf(w.sim.structureExit(camps[1])));
  });

  it('a holder change rechecks its route at once (its rear changed)', () => {
    // Nobody in the zone at first; a squad walks in from the east. The tick the zone becomes
    // held, its route exists, whatever the recheck cadence says.
    const w = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(8.5, 2)] });
    w.sim.queueCommand({ kind: 'move', ids: [0], x: fx.from(2.5), y: fx.from(2.5) });
    let heldAt = -1;
    for (let t = 0; t < 400 && heldAt < 0; t++) {
      w.step(1);
      const z = zoneOf(w, 'west');
      if (z.holder === 0) {
        heldAt = w.sim.tickCount;
        expect(z.route).not.toBeNull();
      } else {
        expect(z.route).toBeNull();
      }
    }
    expect(heldAt).toBeGreaterThan(0);
    // Off the cadence, so only the holder-change recheck can have built the route.
    expect(heldAt % CORRIDOR_RECHECK_TICKS).not.toBe(0);
  });

  // F2 Task 11: a recheck recomputes a route only when the terrain or one of its ends changed.
  // A holder that flips every tick rechecks every tick and runs the cut test every tick, and
  // never another Dijkstra: the routes are the same objects it computed the first time.
  it('a flapping holder rechecks every tick, recomputes no flow field and reuses its routes', () => {
    const w = incomeWorld({
      corridor: true,
      entry: 'entry',
      zones: [{ zone: 'west', rate_per_min: 45 }],
      force: [mine(2, 2)],
      enemy: [theirs(14, 3)],
    });
    w.step(2);
    const west = zoneOf(w, 'west');
    const route = west.route;
    const convoyRoute = w.runtime.convoyRoute?.route ?? null;
    expect(route).not.toBeNull();
    expect(convoyRoute).not.toBeNull();
    const computes = vi.spyOn(FlowField.prototype, 'compute');
    try {
      let flips = 0;
      for (let t = 0; t < 40; t++) {
        // The holder steps out of the zone and back in, a tick at a time (a test may write the
        // sim's positions between ticks; the runtime never does).
        w.sim.state.posX[0] = fx.from((t & 1) === 0 ? 8.5 : 2.5);
        const { mission } = w.step(1);
        flips += mission.filter((e) => e.kind === 'zoneHolder').length;
        // The cut test still runs every recheck: held, the line reads interdicted at once.
        expect(west.cut).toBe((t & 1) === 0 ? null : 'interdicted');
      }
      expect(flips).toBe(40);
      expect(computes).not.toHaveBeenCalled();
      expect(west.route).toBe(route);
      expect(w.runtime.convoyRoute?.route).toBe(convoyRoute);
    } finally {
      computes.mockRestore();
    }
  });

  it('a vent cuts a line through the runtime, read from its copy of the vents', () => {
    // A pre-dug route whose vent (14, 4) is 2 tiles from row 2's tile (14, 2), stocked by an
    // enemy that starts inside it: the line from `west` is cut by the vent.
    const route: TunnelRouteJson = { id: 'tn_cut', points: [[14, 10], [14, 4]], dig_tiles_per_s: 1, pre_dug: true };
    const w = incomeWorld({
      zones: [{ zone: 'west', rate_per_min: 45 }],
      force: [mine(2, 2)],
      enemy: [{ unit: 'm_holder', count: 1, at: [14, 10], in_tunnel: 'tn_cut' }],
      tunnels: [route],
    });
    w.step(1);
    expect(w.sim.state.tunnelIn[1]).toBe(0);
    const west = zoneOf(w, 'west');
    expect(west.cut).toBe('vent');
    // Route tiles x 12..16 of row 2 lie within 3 tiles of the vent centre (14.5, 4.5).
    expect(west.cutSpan).toEqual([10, 14]);
  });

  it('more than 32 income zones are refused at construction', () => {
    const zones = Array.from({ length: 33 }, () => ({ zone: 'west', rate_per_min: 1 }));
    expect(() => incomeWorld({ zones })).toThrow(/33 income zones, at most 32/);
  });

  it('a roadMask that is not width * height is refused, naming both lengths', () => {
    // The map is 28 x 12 = 336 cells.
    expect(() => incomeWorld({ base: 60, roadMask: new Uint8Array(28 * 12 - 1) })).toThrow(/roadMask has 335 cells, the map has 336 \(28 x 12\)/);
    expect(() => incomeWorld({ base: 60, roadMask: new Uint8Array(28 * 12) })).not.toThrow();
  });

  it('a consumer cannot write into a cached route (typed read-only)', () => {
    const w = incomeWorld({ base: 60, zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(2, 2)] });
    w.step(40);
    const r = zoneOf(w, 'west').route;
    if (r !== null) {
      // @ts-expect-error route is ArrayLike<number>: its indices are read-only
      r[0] = 0;
    }
    const c = w.runtime.convoyRoute;
    if (c !== null && c.route !== null) {
      // @ts-expect-error the same for the convoy's route
      c.route[0] = 0;
    }
    expect(true).toBe(true);
  });

  // C-R19: a zone nobody holds has no line, so losing it resets its cut silently. A `corridor`
  // event saying `cut: null` there would read as "line restored" at the moment the zone falls.
  it('losing a zone resets its cut without a corridor event; holding it again says the cut again', () => {
    const w = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(2, 2)], enemy: [theirs(14, 3)] });
    const first = w.step(2);
    expect(first.mission.filter((e) => e.kind === 'corridor')).toEqual([{ kind: 'corridor', tick: 1, zone: 'west', cut: 'interdicted' }]);
    const west = zoneOf(w, 'west');
    w.sim.state.posX[0] = fx.from(8.5); // out of the zone: empty
    const lost = w.step(1);
    expect(west.holder).toBe(-1);
    expect(west.cut).toBeNull();
    expect(west.route).toBeNull();
    expect(lost.mission.filter((e) => e.kind === 'zoneHolder')).toEqual([
      { kind: 'zoneHolder', tick: 3, zone: 'west', holder: -1, contested: false },
    ]);
    expect(lost.mission.filter((e) => e.kind === 'corridor')).toEqual([]);
    w.sim.state.posX[0] = fx.from(2.5); // back in: the line is cut again, and says so
    const back = w.step(1);
    expect(west.cut).toBe('interdicted');
    expect(back.mission.filter((e) => e.kind === 'corridor')).toEqual([{ kind: 'corridor', tick: 4, zone: 'west', cut: 'interdicted' }]);
    // An uncut line lost and retaken says nothing at all about the corridor.
    const open = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(2, 2)] });
    open.step(2);
    open.sim.state.posX[0] = fx.from(8.5);
    const a = open.step(1);
    open.sim.state.posX[0] = fx.from(2.5);
    const b = open.step(1);
    expect([...a.mission, ...b.mission].filter((e) => e.kind === 'corridor')).toEqual([]);
    expect(zoneOf(open, 'west').cut).toBeNull();
  });

  // Task 7 finding (1): a convoy drives to the rear, so the rear must be open on the VEHICLE
  // mask. `structureExit` reads the foot mask and `player_start` is authored for boots.
  it('a rear on a boulder moves to the nearest vehicle-open tile, ring by ring, ties lowest index', () => {
    // player_start (26, 2) is a boulder: ring 1 holds four tiles at distance 1; (26, 1) has the
    // lowest index.
    const w = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(2, 2)] }, (sim) => {
      sim.setBoulder(26, 2, true);
    });
    w.step(1);
    const west = zoneOf(w, 'west');
    expect(west.cut).toBeNull();
    expect(west.route?.[(west.route?.length ?? 1) - 1]).toBe(1 * 28 + 26);
    // A camp whose exit tile (the first foot-open tile of its ring, (23, 7) for a 2 x 2 camp at
    // (24, 8)) is a boulder: the rear is (23, 6), the lowest-index tile at distance 1.
    const c = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(2, 2)] }, (sim) => {
      const t = sim.addStructureType({ id: 't_camp0', hp_per_tile: 300, produces_for: 0 });
      sim.addStructure(t, [8 * 28 + 24, 8 * 28 + 25, 9 * 28 + 24, 9 * 28 + 25]);
      sim.setBoulder(23, 7, true);
    });
    c.step(1);
    const tileOf = (p: readonly [number, number]): number => (p[1] >> 16) * 28 + (p[0] >> 16);
    expect(tileOf(c.sim.structureExit(0))).toBe(7 * 28 + 23);
    const cw = zoneOf(c, 'west');
    expect(cw.cut).toBeNull();
    expect(cw.route?.[(cw.route?.length ?? 1) - 1]).toBe(6 * 28 + 23);
    // Ring 2 when ring 1 is shut: boulders on all eight of (26, 2)'s neighbours too. (24, 0) and
    // (24, 4) are at distance 8; (25, 0) .. (27, 0) and (24, 1) .. at 5 or 4; the lowest
    // distance on ring 2 is 4, at (26, 0), (24, 2) and (26, 4): (26, 0) has the lowest index.
    const r2 = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(2, 2)] }, (sim) => {
      for (let y = 1; y <= 3; y++) for (let x = 25; x <= 27; x++) sim.setBoulder(x, y, true);
    });
    r2.step(1);
    const rw = zoneOf(r2, 'west');
    expect(rw.route?.[(rw.route?.length ?? 1) - 1]).toBe(0 * 28 + 26);
  });

  // Minor 1 (fix round 1): the rear is the Euclidean-nearest open tile, not the first ring's. From
  // player_start (26, 2), with every tile within four of it shut but two: the corner (23, 5) of
  // ring 3 is 18 away and loses to (22, 2), the middle of ring 4's edge, 16 away. The old
  // ring-first rule took the corner.
  it('a rear is the strictly nearest open tile by squared distance, not the first ring that has one', () => {
    const shut = (sim: Sim, reach: number, open: readonly (readonly [number, number])[]): void => {
      for (let y = 0; y <= 2 + reach; y++) {
        for (let x = 26 - reach; x <= 27; x++) {
          if (!open.some((o) => o[0] === x && o[1] === y)) sim.setBoulder(x, y, true);
        }
      }
    };
    const last = (r: ArrayLike<number> | null | undefined): number => (r === null || r === undefined ? -1 : r[r.length - 1]);
    const near = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(2, 2)] }, (sim) =>
      shut(sim, 4, [[23, 5], [22, 2]])
    );
    near.step(1);
    expect(zoneOf(near, 'west').cut).toBeNull();
    expect(last(zoneOf(near, 'west').route)).toBe(2 * 28 + 22);
    // A tie across rings goes to the lowest index: (22, 5), on ring 4, and (21, 2), on ring 5,
    // are both 25 away, and (21, 2) is the lower tile.
    const tie = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 45 }], force: [mine(2, 2)] }, (sim) =>
      shut(sim, 5, [[22, 5], [21, 2]])
    );
    tie.step(1);
    expect(zoneOf(tie, 'west').cut).toBeNull();
    expect(last(zoneOf(tie, 'west').route)).toBe(2 * 28 + 21);
  });

  // Task 7 finding (2): the per-zone cut word must reach economyHash. A rate-0 zone pays nothing
  // either way, so two runtimes that differ ONLY in whether that zone's line is cut have the
  // same purse, population, identifications and zone state: only the cut word can tell them.
  it('the per-zone cut word reaches economyHash (a rate-0 zone, cut against uncut)', () => {
    const cut = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 0 }], force: [mine(2, 2)], enemy: [theirs(14, 3)] });
    const open = incomeWorld({ zones: [{ zone: 'west', rate_per_min: 0 }], force: [mine(2, 2)], enemy: [theirs(14, 7)] });
    cut.step(200);
    open.step(200);
    expect(zoneOf(cut, 'west').cut).toBe('interdicted');
    expect(zoneOf(open, 'west').cut).toBeNull();
    expect(zoneOf(cut, 'west').state).toBe(zoneOf(open, 'west').state);
    expect(cut.runtime.logisticsOf(0)).toBe(open.runtime.logisticsOf(0));
    expect(cut.runtime.logisticsOf(1)).toBe(open.runtime.logisticsOf(1));
    expect(cut.runtime.intel).toBe(open.runtime.intel);
    expect(cut.runtime.population(0)).toBe(open.runtime.population(0));
    expect(cut.runtime.population(1)).toBe(open.runtime.population(1));
    expect(cut.runtime.economyHash()).not.toBe(open.runtime.economyHash());
  });

  it('holders: an attack-move without sweep stays in its zone; a sweep hunts on and leaves it (the control)', () => {
    // The enemy at (8, 9) holds position. Squad 0 at (5, 6) sees it at once (so side 0
    // remembers it) and walks to `west` with a plain move; squad 1 at (17, 3), out of its
    // sight and range, attack-moves to `east` twice over: once plain, once with `sweep`.
    const run = (sweep: boolean): { west: number; east: number; eastHeld: boolean; x1: number } => {
      const w = incomeWorld({
        zones: [{ zone: 'west', rate_per_min: 45 }, { zone: 'east', rate_per_min: 60 }],
        force: [mine(5, 6), mine(17, 3)],
        enemy: [theirs(8, 9)],
      });
      w.sim.queueCommand({ kind: 'move', ids: [0], x: fx.from(2.5), y: fx.from(2.5) });
      w.sim.queueCommand({ kind: 'attackMove', ids: [1], x: fx.from(21.5), y: fx.from(9.5), ...(sweep ? { sweep: true } : {}) });
      let eastHeld = false;
      for (let t = 0; t < 1200; t++) {
        w.step(1);
        if (zoneOf(w, 'east').holder === 0) eastHeld = true;
      }
      return { west: zoneOf(w, 'west').holder, east: zoneOf(w, 'east').holder, eastHeld, x1: w.sim.state.posX[1] >> 16 };
    };
    const plain = run(false);
    expect(plain.west).toBe(0);
    expect(plain.east).toBe(0);
    const sweeper = run(true);
    expect(sweeper.west).toBe(0);
    // The sweeper reached its zone, then left it for the contact.
    expect(sweeper.eastHeld).toBe(true);
    expect(sweeper.east).toBe(-1);
    expect(sweeper.x1).toBeLessThan(20);
  });

  it('the economy hash folds the zone state, the cut and the side-1 purse', () => {
    // Contested against empty: neither pays, so the purse, the population and the
    // identifications are the same in both runs and only the state word differs.
    const contested = incomeWorld({ zones: [{ zone: 'east', rate_per_min: 60 }], force: [mine(21, 9)], enemy: [theirs(22, 9)] });
    const empty = incomeWorld({ zones: [{ zone: 'east', rate_per_min: 60 }], force: [mine(18, 9)], enemy: [theirs(19, 9)] });
    contested.step(200);
    empty.step(200);
    expect(contested.runtime.logisticsOf(0)).toBe(empty.runtime.logisticsOf(0));
    expect(contested.runtime.logisticsOf(1)).toBe(empty.runtime.logisticsOf(1));
    expect(contested.runtime.economyHash()).not.toBe(empty.runtime.economyHash());
    // A convoy cut at a base rate of 0: the purse cannot see it; the hash must.
    const cut = incomeWorld({ corridor: true, entry: 'entry', force: [mine(24, 2)], enemy: [theirs(3, 10)] });
    const open = incomeWorld({ corridor: true, entry: 'entry', force: [mine(24, 2)], enemy: [theirs(3, 6)] });
    cut.step(200);
    open.step(200);
    expect(cut.runtime.convoyRoute?.cut).toBe('interdicted');
    expect(open.runtime.convoyRoute?.cut).toBeNull();
    expect(cut.runtime.logistics).toBe(open.runtime.logistics);
    expect(cut.runtime.economyHash()).not.toBe(open.runtime.economyHash());
    // Side 1's purse: a zone side 1 holds moves the hash through side 1's purse alone.
    const held1 = incomeWorld({ zones: [{ zone: 'east', rate_per_min: 60 }], enemy: [theirs(21, 9)] });
    const held1Fast = incomeWorld({ zones: [{ zone: 'east', rate_per_min: 120 }], enemy: [theirs(21, 9)] });
    held1.step(1200);
    held1Fast.step(1200);
    expect(held1.runtime.logisticsOf(1)).toBe(60);
    expect(held1Fast.runtime.logisticsOf(1)).toBe(120);
    expect(held1.runtime.economyHash()).not.toBe(held1Fast.runtime.economyHash());
  });

  it('the getters return the runtime own objects: no copy, no allocation per read', () => {
    const w = incomeWorld({
      corridor: true,
      entry: 'entry',
      zones: [{ zone: 'west', rate_per_min: 45 }],
      force: [mine(2, 2)],
      enemy: [theirs(14, 3)],
    });
    w.step(3);
    const zones = w.runtime.incomeZones;
    const z0 = zones[0];
    const convoy = w.runtime.convoyRoute;
    const per = w.runtime.incomePerMin;
    w.step(3);
    expect(w.runtime.incomeZones).toBe(zones);
    expect(w.runtime.incomeZones[0]).toBe(z0);
    expect(w.runtime.convoyRoute).toBe(convoy);
    expect(w.runtime.incomePerMin).toBe(per);
    // Authored order, and a mission with no zones has an empty list and no convoy.
    expect(zones.map((z) => z.zone)).toEqual(['west']);
    const none = incomeWorld({});
    expect(none.runtime.incomeZones).toEqual([]);
    expect(none.runtime.convoyRoute).toBeNull();
  });

  it('the runtime only reads: income zones and a convoy leave the sim hash alone', () => {
    const plain = incomeWorld({ force: [mine(2, 2), mine(21, 9)], enemy: [theirs(14, 3)] });
    const paid = incomeWorld({
      base: 60,
      corridor: true,
      entry: 'entry',
      zones: [{ zone: 'west', rate_per_min: 45 }, { zone: 'east', rate_per_min: 60 }],
      force: [mine(2, 2), mine(21, 9)],
      enemy: [theirs(14, 3)],
    });
    plain.step(600);
    paid.step(600);
    expect(paid.sim.hash()).toBe(plain.sim.hash());
  });

  it('an unknown income zone or supply_entry is a load-time error', () => {
    expect(() => incomeWorld({ zones: [{ zone: 'nowhere', rate_per_min: 10 }] })).toThrow(/income zone "nowhere"/);
    expect(() => incomeWorld({ corridor: true, entry: 'nowhere' })).toThrow(/supply_entry "nowhere"/);
  });

  // F2 Task 11 fix round 1: the route cache against a FRESH oracle. The runtime keys its zone
  // starts, rears, routes and convoy on a terrain version, and each of those keys must go red
  // when the one thing it guards changes. The oracle below is a restatement from literals and
  // the documented rules (the zone rects, the player start, the camp's ring, "the open tile
  // nearest the zone's centre", "the exit, else the nearest vehicle-open tile"), over a
  // `makeRouteSource` built NOW from copies of the sim's masks. It calls nothing the runtime
  // caches: not `zoneRoute`, not `syncRear`, not `openRear`.
  describe('the route cache against a fresh oracle', () => {
    const W = 28;
    const H = 12;
    const RECTS: readonly (readonly [string, number, number, number, number])[] = [
      ['west', 1, 1, 3, 3],
      ['east', 20, 8, 4, 3],
    ];
    const ENTRY = { x: 2, y: 10 };
    const PLAYER_START = { x: 26, y: 2 };
    /** The camp the second world raises: a 2 x 2 at (24, 8); its ring is x 23..26, y 7..10. */
    const CAMP = [8 * W + 24, 8 * W + 25, 9 * W + 24, 9 * W + 25];
    const column = (x: number, y0: number, y1: number): number[] => {
      const t: number[] = [];
      for (let y = y0; y <= y1; y++) t.push(y * W + x);
      return t;
    };

    /** The vehicle-open tile of the zone nearest its centre; ties to the lowest index. */
    function oracleStart(sim: Sim, r: readonly [string, number, number, number, number]): { x: number; y: number } | null {
      const cx = r[1] + Math.floor(r[3] / 2);
      const cy = r[2] + Math.floor(r[4] / 2);
      let best: { x: number; y: number } | null = null;
      let bestD = Infinity;
      for (let y = r[2]; y < r[2] + r[4]; y++) {
        for (let x = r[1]; x < r[1] + r[3]; x++) {
          if (sim.blockedVehicle[y * W + x] !== 0) continue;
          const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
          if (d < bestD) {
            best = { x, y };
            bestD = d;
          }
        }
      }
      return best;
    }

    /** The tile nearest (x, y) by squared distance that is open on the vehicle mask; ties lowest index. */
    function oracleNearestOpen(sim: Sim, x: number, y: number): { x: number; y: number } {
      let best = { x, y };
      let bestD = Infinity;
      for (let ty = 0; ty < H; ty++) {
        for (let tx = 0; tx < W; tx++) {
          if (sim.blockedVehicle[ty * W + tx] !== 0) continue;
          const d = (tx - x) * (tx - x) + (ty - y) * (ty - y);
          if (d < bestD) {
            best = { x: tx, y: ty };
            bestD = d;
          }
        }
      }
      return best;
    }

    /** Side 0's rear: the camp's exit (the first FOOT-open tile of its ring, row-major) while the
     *  camp stands, else the player start; either moved to the nearest vehicle-open tile. */
    function oracleRear(sim: Sim, campStands: boolean): { x: number; y: number } {
      let at = PLAYER_START;
      if (campStands) {
        let exit: { x: number; y: number } | null = null;
        for (let y = 7; y <= 10 && exit === null; y++) {
          for (let x = 23; x <= 26 && exit === null; x++) {
            if (sim.blocked[y * W + x] === 0) exit = { x, y };
          }
        }
        if (exit === null) throw new Error('the oracle camp has no exit');
        at = exit;
      }
      return sim.blockedVehicle[at.y * W + at.x] === 0 ? at : oracleNearestOpen(sim, at.x, at.y);
    }

    /** At the recheck just run, every zone's and the convoy's route and cut equal a fresh answer. */
    function expectFresh(w: World, campStands: boolean, label: string): void {
      const sim = w.sim;
      const st = sim.state;
      const src = makeRouteSource(W, H, sim.blockedVehicle.slice(), sim.elevation.slice(), null);
      const view = {
        entityCount: sim.entityCount,
        alive: st.alive,
        side: st.side,
        posX: st.posX,
        posY: st.posY,
        tunnelIn: st.tunnelIn,
        isAir: () => false,
        width: W,
        tunnelCount: sim.tunnelCount,
        tnAlive: sim.tnAlive,
        tnVentOpen: sim.tnVentOpen,
        tnDigger: sim.tnDigger,
        ventAt: (r: number) => sim.tunnelVent(r),
      };
      const rear = oracleRear(sim, campStands);
      const span = new Int32Array(2);
      for (const r of RECTS) {
        const z = zoneOf(w, r[0]);
        expect(z.holder, `${label}: ${r[0]} held`).toBe(0);
        const start = oracleStart(sim, r);
        const route = start === null ? null : corridorRoute(src, start, rear);
        const cut = corridorCut(view, route, 0, span);
        expect(z.route, `${label}: ${r[0]} route`).toEqual(route);
        expect(z.cut, `${label}: ${r[0]} cut`).toBe(cut);
        expect(z.cutSpan, `${label}: ${r[0]} span`).toEqual(span[0] < 0 ? null : [span[0], span[1]]);
      }
      const convoy = w.runtime.convoyRoute;
      if (convoy === null) throw new Error('the oracle world has a convoy');
      const route = corridorRoute(src, ENTRY, rear);
      const cut = corridorCut(view, route, 0, span);
      expect(convoy.route, `${label}: convoy route`).toEqual(route);
      expect(convoy.cut, `${label}: convoy cut`).toBe(cut);
      expect(convoy.cutSpan, `${label}: convoy span`).toEqual(span[0] < 0 ? null : [span[0], span[1]]);
    }

    /** Step to the next tick on the recheck cadence (at least one tick). */
    function toRecheck(w: World): void {
      do w.step(1);
      while (w.sim.tickCount % CORRIDOR_RECHECK_TICKS !== 0);
    }

    const neutral = (sim: Sim): number => sim.addStructureType({ id: 't_neutral', hp_per_tile: 300 });
    function oracleWorld(camp: boolean): World {
      return incomeWorld(
        {
          corridor: true,
          entry: 'entry',
          zones: [{ zone: 'west', rate_per_min: 45 }, { zone: 'east', rate_per_min: 60 }],
          force: [mine(2, 2), mine(21, 9)],
          // On row 3, west of every wall below, and 1 tile from row 2: it interdicts the west line.
          enemy: [theirs(13, 3)],
        },
        (sim) => {
          neutral(sim);
          if (camp) {
            const t = sim.addStructureType({ id: 't_camp0', hp_per_tile: 300, produces_for: 0 });
            sim.addStructure(t, CAMP);
          }
        }
      );
    }
    const copy = (r: ArrayLike<number> | null): number[] | null => (r === null ? null : Array.from(r));

    it('a world with no camp: a structure on a zone start, a boulder on the rear, a wall across the convoy, a ridge', () => {
      const w = oracleWorld(false);
      const sim = w.sim;
      const west = zoneOf(w, 'west');
      const convoy = w.runtime.convoyRoute;
      if (convoy === null) throw new Error('no convoy');
      const t = 0; // the neutral type, the only one
      toRecheck(w);
      expectFresh(w, false, 'untouched');
      expect(west.cut).toBe('interdicted');
      expect(west.route?.[0]).toBe(2 * W + 2);
      expect(west.route?.[(west.route?.length ?? 1) - 1]).toBe(2 * W + 26);

      // (a) A structure raised on the west start (2, 2): the start moves to (2, 1), the lowest
      // index of the four open neighbours at distance 1. Destroyed, it moves back, and the
      // collapse itself rechecks on the next tick, off the cadence.
      const onStart = sim.addStructure(t, [2 * W + 2]);
      toRecheck(w);
      expectFresh(w, false, 'structure on the west start');
      expect(west.route?.[0]).toBe(1 * W + 2);
      sim.debugDestroyStructure(onStart);
      w.step(1);
      expect(sim.tickCount % CORRIDOR_RECHECK_TICKS).not.toBe(0);
      expectFresh(w, false, 'that structure destroyed');
      expect(west.route?.[0]).toBe(2 * W + 2);

      // (b) The player start (26, 2) turned into a boulder: the rear moves to (26, 1).
      sim.setBoulder(26, 2, true);
      toRecheck(w);
      expectFresh(w, false, 'boulder on the player start');
      expect(west.route?.[(west.route?.length ?? 1) - 1]).toBe(1 * W + 26);
      sim.setBoulder(26, 2, false);
      toRecheck(w);
      expectFresh(w, false, 'that boulder removed');
      expect(west.route?.[(west.route?.length ?? 1) - 1]).toBe(2 * W + 26);

      // (d) A wall across the convoy's path (x 14, y 0..9): the line has to go round by row 10.
      const before = copy(convoy.route);
      const wall = sim.addStructure(t, column(14, 0, 9));
      toRecheck(w);
      expectFresh(w, false, 'wall across the convoy');
      expect(copy(convoy.route)).not.toEqual(before);
      sim.debugDestroyStructure(wall);
      w.step(1);
      expectFresh(w, false, 'that wall destroyed');
      expect(copy(convoy.route)).toEqual(before);

      // (f) A ridge, nine levels, across the same column: only the ground changes. A climb is
      // priced, so the west line (and the convoy) go round it, with no mask touched.
      const flat = copy(west.route);
      for (let y = 0; y <= 9; y++) sim.setElevation(14, y, 9);
      toRecheck(w);
      expectFresh(w, false, 'ridge');
      expect(copy(west.route)).not.toEqual(flat);
      for (let y = 0; y <= 9; y++) sim.setElevation(14, y, 0);
      toRecheck(w);
      expectFresh(w, false, 'ridge levelled');
      expect(copy(west.route)).toEqual(flat);
    });

    it('a world with a camp: a boulder at its exit, then a structure over it that moves the foot exit and not the vehicle mask', () => {
      const w = oracleWorld(true);
      const sim = w.sim;
      const east = zoneOf(w, 'east');
      const last = (r: ArrayLike<number> | null): number => (r === null ? -1 : r[r.length - 1]);
      toRecheck(w);
      expectFresh(w, true, 'untouched');
      expect(last(east.route)).toBe(7 * W + 23);

      // (b) The exit (23, 7) is a boulder: foot-open, vehicle-shut. The rear is (23, 6).
      sim.setBoulder(23, 7, true);
      toRecheck(w);
      expectFresh(w, true, 'boulder at the camp exit');
      expect(last(east.route)).toBe(6 * W + 23);

      // (e) A structure over that boulder shuts the tile to boots too. The vehicle mask is
      // byte-for-byte what it was (the tile was already shut), the foot mask is not, and the
      // camp's exit moves to (24, 7), a tile open to both.
      const vehicleBefore = Array.from(sim.blockedVehicle);
      const footBefore = Array.from(sim.blocked);
      sim.addStructure(0, [7 * W + 23]);
      expect(Array.from(sim.blockedVehicle)).toEqual(vehicleBefore);
      expect(Array.from(sim.blocked)).not.toEqual(footBefore);
      toRecheck(w);
      expectFresh(w, true, 'structure over the boulder');
      expect(last(east.route)).toBe(7 * W + 24);

      // The camp falls: no anchor, the rear is the player start.
      sim.debugDestroyStructure(0);
      w.step(1);
      expectFresh(w, false, 'camp destroyed');
      expect(last(east.route)).toBe(2 * W + 26);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// GH-707 Task 7: Conduct gains for rescuing enemy and civilian wounded (ruling 3), the kill of
// a wounded enemy, the `wounded_evac` marker, and a rescued man not counted lost. Every type
// here is test-only; no shipped JSON carries a wound field in P1.

describe('Conduct and the wounded (GH-707 Task 7)', () => {
  const CG_SQUAD: UnitTypeJson = {
    id: 'cg_squad',
    hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
    mobility: { speed_tiles_s: 1 },
    sensors: { optics: 1, sight_tiles: 1, signature: 0.6 },
    weapons: [],
  };
  const CG_WOUNDED: UnitTypeJson = {
    id: 'cg_wounded',
    role: 'wounded',
    hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
    mobility: { speed_tiles_s: 0.12 },
    sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
  };
  /** One man who goes down in place at 1 hp; bleeds 2 s = 40 ticks. */
  const CG_CIV: UnitTypeJson = {
    ...CG_SQUAD,
    id: 'cg_civ',
    role: 'civilian',
    hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, wounds: { wound_chance: 1, bleed_s: 2, type: 'cg_wounded', in_place: true } },
  };
  /** The same shape on the player's side: a one-man team that goes down in place. */
  const CG_SCOUT: UnitTypeJson = { ...CG_CIV, id: 'cg_scout', role: 'recon' };
  const CG_AMBULANCE: UnitTypeJson = {
    id: 'cg_ambulance',
    role: 'apc',
    hull: { hp: 900, armor: { front: 40, side: 30, rear: 20 }, transport_slots: 4, can_carry: ['wounded'] },
    mobility: { speed_tiles_s: 2 },
    sensors: { optics: 1, sight_tiles: 1 },
  };
  /** Admit 2 tiles, treat 10 s = 200 ticks. */
  const CG_POST = { id: 'cg_aid', hp_per_tile: 200, aid: { admit_radius: 2, treat_s: 10, dispatch_radius: 12 } };

  /** Player squad id 0; enemy squads 1..6; civilians 7..8 (placement order). */
  function cgWorld(
    roe: MissionJson['roe'],
    markers: Record<string, [number, number]> = {},
    objectives: MissionJson['objectives'] = [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
    zones: Record<string, [number, number, number, number]> = {}
  ): World {
    const sim = new Sim({ seed: 0x707, width: 28, height: 12, capacity: 32 });
    const ids = new Map<string, number>();
    for (const t of [CG_SQUAD, CG_WOUNDED, CG_CIV, CG_SCOUT, CG_AMBULANCE]) ids.set(t.id, sim.addUnitType(t));
    // Aid post at tiles (16,5) (17,5) (16,6) (17,6), the player's.
    sim.addStructure(sim.addStructureType(CG_POST), [5 * 28 + 16, 5 * 28 + 17, 6 * 28 + 16, 6 * 28 + 17], { owner: 0 });
    const runtime = new MissionRuntime(
      sim,
      baseMission({
        starting_force: [{ unit: 'cg_squad', count: 1, at: [2, 2] }],
        enemy: { garrison: [{ unit: 'cg_squad', count: 6, at: [22, 1] }] },
        civilians: { groups: [{ unit: 'cg_civ', count: 2, at: [8, 9] }] },
        objectives,
        roe,
      }),
      {
        typeIdOf: (u) => {
          const t = ids.get(u);
          if (t === undefined) throw new Error(`unknown unit ${u}`);
          return t;
        },
        markers,
        zones,
      }
    );
    runtime.start();
    return {
      sim,
      runtime,
      step: (ticks: number) => {
        const out: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
        for (let i = 0; i < ticks; i++) {
          const se = sim.tick();
          out.sim.push(...se);
          out.mission.push(...runtime.step(se));
        }
        return out;
      },
    };
  }

  const ENEMIES = [1, 2, 3, 4, 5, 6];
  const admitted = (entity: number, side = 0): SimEvent => ({ kind: 'woundAdmitted', tick: 1, entity, structure: 0, side });
  const evacuated = (entity: number, side = 0): SimEvent => ({ kind: 'woundEvacuated', tick: 1, entity, carrier: -1, side });
  const gains = (out: MissionEvent[]): [number, number][] =>
    out.flatMap((e) => (e.kind === 'roeGain' ? [[e.gain, e.score] as [number, number]] : []));
  const run = (w: World, evs: SimEvent[]): MissionEvent[] => evs.flatMap((e) => w.runtime.step([e]));

  it('the placement order the tests below assume', () => {
    const w = cgWorld({ enabled: true });
    expect([0, ...ENEMIES, 7, 8].map((id) => w.sim.state.side[id])).toEqual([0, 1, 1, 1, 1, 1, 1, 2, 2]);
  });

  it('at 100, six enemy wounded rescued: the score stays 100 and nothing is announced', () => {
    const w = cgWorld({ enabled: true });
    const out = run(w, ENEMIES.map((id) => admitted(id)));
    expect([w.runtime.roeScore, gains(out)]).toEqual([100, []]);
  });

  it('from 80, six enemy wounded: +2 five times, then the +10 cap holds it at 90', () => {
    const w = cgWorld({ enabled: true, civilian_casualty_penalty: 20 });
    run(w, [{ kind: 'destroyed', tick: 1, entity: 7, by: 0 }]);
    expect(w.runtime.roeScore).toBe(80);
    const out = run(w, ENEMIES.map((id) => admitted(id)));
    // 80 + 2 x 5 = 90; the sixth would be 92, past the mission's +10.
    expect(gains(out)).toEqual([[2, 82], [2, 84], [2, 86], [2, 88], [2, 90]]);
    expect(w.runtime.roeScore).toBe(90);
  });

  it('from 90, six enemy wounded: 100 and no further (both limits at once)', () => {
    const w = cgWorld({ enabled: true, civilian_casualty_penalty: 10 });
    run(w, [{ kind: 'destroyed', tick: 1, entity: 7, by: 0 }]);
    const out = run(w, ENEMIES.map((id) => admitted(id)));
    expect(gains(out)).toEqual([[2, 92], [2, 94], [2, 96], [2, 98], [2, 100]]);
    expect(w.runtime.roeScore).toBe(100);
  });

  it('from 96: an enemy +2 (98), then a civilian adds only 2 of his 3 -- never past 100', () => {
    const w = cgWorld({ enabled: true, civilian_casualty_penalty: 4 });
    run(w, [{ kind: 'destroyed', tick: 1, entity: 7, by: 0 }]);
    const out = run(w, [admitted(1), admitted(8), admitted(2)]);
    expect(gains(out)).toEqual([[2, 98], [2, 100]]);
    expect(w.runtime.roeScore).toBe(100);
  });

  it('a civilian is +3; an enemy rescuing, or the player rescuing his own, earns nothing', () => {
    const w = cgWorld({ enabled: true, civilian_casualty_penalty: 20 });
    run(w, [{ kind: 'destroyed', tick: 1, entity: 7, by: 0 }]);
    const out = run(w, [admitted(1, 1), evacuated(8, 1), admitted(0), admitted(8)]);
    expect(gains(out)).toEqual([[3, 83]]);
  });

  it('one man pays once: admitted, then discharged as evacuated, is a single +2', () => {
    const w = cgWorld({ enabled: true, civilian_casualty_penalty: 20 });
    run(w, [{ kind: 'destroyed', tick: 1, entity: 7, by: 0 }]);
    const out = run(w, [admitted(1), evacuated(1), evacuated(2), admitted(2)]);
    expect(gains(out)).toEqual([[2, 82], [2, 84]]);
  });

  /** A player round aimed at `target` (GH-707: the deliberate act the -3 judges). */
  const aimed = (target: number, shooter = 0): SimEvent => ({
    kind: 'fire', tick: 1, shooter, target, weaponId: 'w', pHit: 0, roll: 0, willHit: true,
    breakdown: { accuracy: 0, rangeFalloff: 0, coverMod: 0, motionMod: 0, stanceMod: 0, suppressionMod: 0 },
  });

  it('player fire AIMED at a down enemy and killing him costs 3; the enemy`s fire, a standing enemy, or a bleed-out do not', () => {
    const w = cgWorld({ enabled: true });
    const ws = w.sim.state.woundState as Uint8Array;
    ws[1] = 1; // DOWN
    ws[2] = 2; // STABILISED
    ws[3] = 1;
    ws[4] = 1;
    const out = [
      ...w.runtime.step([aimed(1), { kind: 'destroyed', tick: 1, entity: 1, by: 0 }]), // -3
      ...w.runtime.step([aimed(2)]),
      ...w.runtime.step([{ kind: 'destroyed', tick: 2, entity: 2, by: 0 }]), // -3: aimed a tick earlier
      ...w.runtime.step([aimed(3, 5), { kind: 'destroyed', tick: 1, entity: 3, by: 5 }]), // the enemy's own fire
      ...w.runtime.step([aimed(4), { kind: 'bledOut', tick: 1, entity: 4 }, { kind: 'destroyed', tick: 1, entity: 4, by: 0 }]),
      ...w.runtime.step([aimed(6), { kind: 'destroyed', tick: 1, entity: 6, by: 0 }]), // never down
    ];
    expect(out.flatMap((e) => (e.kind === 'roe' ? [[e.penalty, e.reason, e.score]] : []))).toEqual([
      [3, 'wounded enemy killed', 97],
      [3, 'wounded enemy killed', 94],
    ]);
  });

  it('splash that kills a down enemy beside a legitimate target costs nothing (the lead, 22 Oct)', () => {
    const w = cgWorld({ enabled: true });
    const ws = w.sim.state.woundState as Uint8Array;
    ws[1] = 1; // DOWN, never aimed at
    ws[2] = 1; // DOWN; the round was aimed at the standing squad 3 beside him
    // Squad 5 was aimed at while STANDING and only then went down: no aim at a down man.
    const out = [
      ...w.runtime.step([{ kind: 'destroyed', tick: 1, entity: 1, by: 0 }]),
      ...w.runtime.step([aimed(3), { kind: 'destroyed', tick: 1, entity: 2, by: 0 }]),
      ...w.runtime.step([aimed(5)]),
    ];
    ws[5] = 1;
    out.push(...w.runtime.step([{ kind: 'destroyed', tick: 2, entity: 5, by: 0 }]));
    // Squad 4 goes down IN PLACE in the very tick the round aimed at him lands (read after the
    // tick, he is already down): he was standing when it was aimed, so his later death is free.
    ws[4] = 1;
    out.push(...w.runtime.step([aimed(4), { kind: 'woundedDown', tick: 3, entity: 4, parent: -1, by: 0 }]));
    out.push(...w.runtime.step([{ kind: 'destroyed', tick: 4, entity: 4, by: 0 }]));
    expect(out.filter((e) => e.kind === 'roe')).toEqual([]);
    expect(w.runtime.roeScore).toBe(100);
  });

  it('through the real sim: an enemy wounded body killed by player damage with no round aimed at him costs nothing', () => {
    const w = cgWorld({ enabled: true });
    // A wounded-role body on side 1 beside enemy squad 1 (the sim spawns one like this at a fall).
    const body = w.sim.spawn(1, 1, w.sim.state.posX[1], w.sim.state.posY[1]);
    expect(w.sim.isDown(body)).toBe(true);
    // Player damage reaches him the way splash does: through applyDamage, no `fire` naming him.
    (w.sim as unknown as { applyDamage(t: number, d: number, by: number): void }).applyDamage(body, fx.fromInt(30), 0);
    const out = w.step(2);
    expect(out.sim.some((e) => e.kind === 'destroyed' && e.entity === body && e.by === 0)).toBe(true);
    expect([out.mission.filter((e) => e.kind === 'roe'), w.runtime.roeScore]).toEqual([[], 100]);
  });

  it('spotting a down enemy pays no intel and counts toward no locate; a standing one does (the lead, 22 Oct)', () => {
    const w = cgWorld({ enabled: true }, {}, [
      { id: 'hold', type: 'survive_until', primary: true, seconds: 600 },
      { id: 'find', type: 'locate', primary: false, count: 1 },
    ]);
    (w.sim.state.woundState as Uint8Array)[1] = 1; // enemy 1 is down
    const contact = (target: number): SimEvent => ({ kind: 'contact', tick: 1, side: 0, target, level: 'identified', confidence: 65536, observer: 0 });
    const before = w.runtime.intel;
    const out = w.runtime.step([contact(1)]);
    expect(out.filter((e) => e.kind === 'intelEarned')).toEqual([]);
    expect([w.runtime.intel - before, w.runtime.objectiveStatus('find')]).toEqual([0, 'active']);
    // The control: a standing enemy pays 8 (INTEL_PER_IDENTIFIED) and completes the locate.
    const out2 = w.runtime.step([contact(2)]);
    // (the locate's completion pays its own 40 beside it, cause 'objective').
    expect(out2.filter((e) => e.kind === 'intelEarned').map((e) => [(e as { cause: string }).cause, (e as { amount: number }).amount])).toEqual([
      ['identified', 8],
      ['objective', 40],
    ]);
    expect(w.runtime.objectiveStatus('find')).toBe('complete');
  });

  it('a wounded enemy does not contest a capture, and a wounded player man does not hold it (the lead, 22 Oct)', () => {
    // Zone (2..5, 1..4) holds the player's squad 0 at (2,2). A capture of 2 s = 40 ticks.
    const take = [{ id: 'take', type: 'capture' as const, primary: true, target: 'z', seconds: 2 }];
    const ZONES: Record<string, [number, number, number, number]> = { z: [2, 1, 4, 4] };
    const put = (w: World, id: number, x: number, y: number): void => {
      (w.sim.state.posX as Int32Array)[id] = fx.from(x);
      (w.sim.state.posY as Int32Array)[id] = fx.from(y);
    };
    // A down enemy two tiles from the squad, inside the zone: the capture runs out.
    const w = cgWorld({ enabled: true }, {}, take, ZONES);
    put(w, 1, 4.5, 2.5);
    (w.sim.state.woundState as Uint8Array)[1] = 1;
    w.step(45);
    expect(w.runtime.objectiveStatus('take')).toBe('complete');
    // The control: the same enemy standing contests it.
    const c = cgWorld({ enabled: true }, {}, take, ZONES);
    put(c, 1, 4.5, 2.5);
    c.step(45);
    expect(c.runtime.objectiveStatus('take')).toBe('active');
    // A player man down alone in the zone holds nothing: the squad moved out, a down scout in.
    const h = cgWorld({ enabled: true }, {}, take, ZONES);
    put(h, 0, 20.5, 9.5);
    const scout = h.sim.spawn(3, 0, fx.from(3.5), fx.from(2.5));
    (h.sim.state.woundState as Uint8Array)[scout] = 1;
    h.step(45);
    expect(h.runtime.objectiveStatus('take')).toBe('active');
  });

  it('a civilian the player downs and then rescues costs nothing and pays +3, end to end', () => {
    const w = cgWorld({ enabled: true });
    const civ = 8;
    (w.sim as unknown as { applyDamage(t: number, d: number, by: number): void }).applyDamage(civ, fx.fromInt(30), 0);
    expect([w.sim.state.alive[civ], w.sim.state.woundState[civ]]).toEqual([1, 1]);
    const amb = w.sim.spawn(4, 0, fx.from(15.5), fx.from(5.5)); // 1 tile from (16,5)'s centre
    expect(w.sim.embarkAtSpawn(amb, civ)).toBe(true);
    const out = w.step(5);
    expect(out.sim.filter((e) => e.kind === 'woundAdmitted').map((e) => e.entity)).toEqual([civ]);
    // No deduction, and at 100 the ceiling leaves nothing to gain.
    expect([out.mission.filter((e) => e.kind === 'roe'), gains(out.mission), w.runtime.roeScore]).toEqual([[], [], 100]);
    // Again from 92 (the other civilian's death by player fire).
    const w2 = cgWorld({ enabled: true });
    w2.runtime.step([{ kind: 'destroyed', tick: 1, entity: 7, by: 0 }]);
    (w2.sim as unknown as { applyDamage(t: number, d: number, by: number): void }).applyDamage(civ, fx.fromInt(30), 0);
    const amb2 = w2.sim.spawn(4, 0, fx.from(15.5), fx.from(5.5));
    expect(w2.sim.embarkAtSpawn(amb2, civ)).toBe(true);
    const out2 = w2.step(5);
    expect(out2.mission.filter((e) => e.kind === 'roe')).toEqual([]);
    expect(gains(out2.mission)).toEqual([[3, 95]]); // 100 - 8 + 3
  });

  it('a civilian the player downs and leaves bleeds out 40 ticks later: -8 then, not at the hit', () => {
    const w = cgWorld({ enabled: true });
    const civ = 8;
    (w.sim as unknown as { applyDamage(t: number, d: number, by: number): void }).applyDamage(civ, fx.fromInt(30), 0);
    const early = w.step(30);
    expect(early.mission.filter((e) => e.kind === 'roe')).toEqual([]);
    const late = w.step(20);
    expect(late.sim.filter((e) => e.kind === 'bledOut').map((e) => e.entity)).toEqual([civ]);
    expect(late.mission.flatMap((e) => (e.kind === 'roe' ? [[e.penalty, e.score]] : []))).toEqual([[8, 92]]);
  });

  it('a player unit evacuated, admitted or taken by a remove trigger is not lost (the lead, 20 Nov 2026)', () => {
    const w = cgWorld({ enabled: true });
    const s = w.runtime;
    const scout = w.sim.spawn(3, 0, fx.from(5.5), fx.from(5.5)); // not in playerIds: lost counts ignore it
    expect(scout).toBeGreaterThan(8);
    expect([s.startingHome, s.lostByType()]).toEqual([1, {}]);
    // The starting squad (id 0) taken off the board by a remove trigger: not lost (GH-1380, the lead's ruling of 20 Nov 2026).
    w.sim.removeFromPlay(0);
    expect([s.startingHome, s.lostByType()]).toEqual([1, {}]);
    // The same body, had it left as a rescued wounded man (GONE): not lost.
    (w.sim.state.woundState as Uint8Array)[0] = 4;
    expect([s.startingHome, s.lostByType()]).toEqual([1, {}]);
    (w.sim.state.woundState as Uint8Array)[0] = 3; // ADMITTED
    expect([s.startingHome, s.lostByType()]).toEqual([1, {}]);
    // A patient whose post fell is lost again, in the state `stepAidPosts`' `woundLost` leaves: GONE, `removed` back to 0.
    (w.sim.state.woundState as Uint8Array)[0] = 4; // GONE
    (w.sim.state.removed as Uint8Array)[0] = 0;
    expect([s.startingHome, s.lostByType()]).toEqual([0, { cg_squad: 1 }]);
  });

  // The `woundLost` path end to end (the PR 1683 review, N1): a player unit admitted at an aid post that is then levelled
  // is LOST -- in `lostByType`, `startingHome` and the ledger's `campaign.mission_results.lost` -- and, as the only man,
  // wipes the force. The first half (admitted: home, not lost) is the control. Falsified: `isLost` also requiring
  // `woundState !== WOUND_GONE` (GONE, `removed` 0 is exactly the state `woundLost` leaves) turns this red.
  it('a player unit admitted at a post that then falls is lost, end to end: lostByType, startingHome and the ledger', () => {
    const sim = new Sim({ seed: 0x707, width: 28, height: 12, capacity: 32 });
    const ids = new Map<string, number>();
    for (const t of [CG_SQUAD, CG_WOUNDED, CG_SCOUT, CG_AMBULANCE]) ids.set(t.id, sim.addUnitType(t));
    const post = sim.addStructure(sim.addStructureType(CG_POST), [5 * 28 + 16, 5 * 28 + 17, 6 * 28 + 16, 6 * 28 + 17], { owner: 0 });
    const rt = new MissionRuntime(
      sim,
      baseMission({
        starting_force: [{ unit: 'cg_scout', count: 1, at: [15, 5] }],
        enemy: { garrison: [{ unit: 'cg_squad', count: 1, at: [26, 10] }] },
        ledger: { requires: [], produces: ['campaign.mission_results', 'roster.surviving_units'] },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      }),
      { typeIdOf: (u) => ids.get(u) ?? -1, markers: {}, zones: {} }
    );
    rt.start();
    (sim as unknown as { applyDamage(t: number, d: number, by: number): void }).applyDamage(0, fx.fromInt(30), 1);
    const amb = sim.spawn(ids.get('cg_ambulance') ?? -1, 0, fx.from(15.5), fx.from(6.5));
    expect(sim.embarkAtSpawn(amb, 0)).toBe(true);
    const events: MissionEvent[] = [];
    const simEvents: SimEvent[] = [];
    const run = (ticks: number): void => {
      for (let k = 0; k < ticks; k++) {
        const se = sim.tick();
        simEvents.push(...se);
        events.push(...rt.step(se));
      }
    };
    run(5);
    expect([sim.state.alive[0], sim.state.removed[0], sim.state.woundState[0]]).toEqual([0, 1, 3]);
    expect([rt.startingHome, rt.lostByType()]).toEqual([1, {}]);
    sim.debugDestroyStructure(post);
    run(2);
    expect(simEvents.filter((e) => e.kind === 'woundLost').map((e) => e.entity)).toEqual([0]);
    expect([sim.state.alive[0], sim.state.removed[0], sim.state.woundState[0]]).toEqual([0, 0, 4]);
    expect([rt.startingHome, rt.lostByType()]).toEqual([0, { cg_scout: 1 }]);
    const end = events.find((e) => e.kind === 'missionEnd');
    if (end?.kind !== 'missionEnd') throw new Error('no end');
    expect([end.result, rt.defeatCause]).toEqual(['defeat', 'force_destroyed']);
    expect((end.ledger['campaign.mission_results'] as Record<string, { lost: number }>).test_mission.lost).toBe(1);
    // Lost, so not on the roster (the lead's roster ruling keeps a rescued man, never a lost one).
    expect(end.ledger['roster.surviving_units']).toEqual([]);
  });

  // The lead's roster ruling of 20 Nov 2026 (GH-1380): a man taken out ALIVE by a rescue comes back onto the roster. Before
  // it, `checkEnd` skipped every body off the board, so a unit downed in place and still under treatment (ADMITTED) at the
  // end, or evacuated (GONE), left the brigade. A squad's shed wounded man is not a roster unit (his squad is); only a
  // unit downed IN PLACE (`hull.wounds.in_place`, civilians alone in shipped data) is. The control is the post-falls test
  // above: GONE with `removed` 0 is lost and off the roster.
  it('a player unit still ADMITTED at the end, or evacuated (GONE), comes back onto the roster', () => {
    const run = (gone: boolean): unknown => {
      const sim = new Sim({ seed: 0x707, width: 28, height: 12, capacity: 32 });
      const ids = new Map<string, number>();
      for (const t of [CG_SQUAD, CG_WOUNDED, CG_SCOUT, CG_AMBULANCE]) ids.set(t.id, sim.addUnitType(t));
      sim.addStructure(sim.addStructureType(CG_POST), [5 * 28 + 16, 5 * 28 + 17, 6 * 28 + 16, 6 * 28 + 17], { owner: 0 });
      const rt = new MissionRuntime(
        sim,
        baseMission({
          starting_force: [{ unit: 'cg_scout', count: 1, at: [15, 5] }, { unit: 'cg_squad', count: 1, at: [2, 10] }],
          enemy: { garrison: [{ unit: 'cg_squad', count: 1, at: [26, 10] }] },
          ledger: { requires: [], produces: ['roster.surviving_units'] },
          objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 3 }],
        }),
        { typeIdOf: (u) => ids.get(u) ?? -1, markers: {}, zones: {} }
      );
      rt.start();
      (sim as unknown as { applyDamage(t: number, d: number, by: number): void }).applyDamage(0, fx.fromInt(30), 1);
      const amb = sim.spawn(ids.get('cg_ambulance') ?? -1, 0, fx.from(15.5), fx.from(6.5));
      expect(sim.embarkAtSpawn(amb, 0)).toBe(true);
      let end: MissionEvent | undefined;
      for (let k = 0; k < 5; k++) rt.step(sim.tick());
      expect([sim.state.alive[0], sim.state.removed[0], sim.state.woundState[0]]).toEqual([0, 1, 3]);
      if (gone) (sim.state.woundState as Uint8Array)[0] = 4; // as an evacuation leaves him
      for (let k = 0; k < 4 * TICKS_PER_SECOND && end === undefined; k++) end = rt.step(sim.tick()).find((e) => e.kind === 'missionEnd');
      if (end?.kind !== 'missionEnd') throw new Error('no end');
      expect(end.result).toBe('victory');
      return (end.ledger['roster.surviving_units'] as LedgerRosterEntry[]).map((r) => r.type).sort();
    };
    expect(run(false)).toEqual(['cg_scout', 'cg_squad']);
    expect(run(true)).toEqual(['cg_scout', 'cg_squad']);
  });

  it('a player unit downed in place and admitted, end to end: home, not lost, and no wipe', () => {
    const sim = new Sim({ seed: 0x707, width: 28, height: 12, capacity: 32 });
    const ids = new Map<string, number>();
    for (const t of [CG_SQUAD, CG_WOUNDED, CG_SCOUT, CG_AMBULANCE]) ids.set(t.id, sim.addUnitType(t));
    sim.addStructure(sim.addStructureType(CG_POST), [5 * 28 + 16, 5 * 28 + 17, 6 * 28 + 16, 6 * 28 + 17], { owner: 0 });
    const rt = new MissionRuntime(
      sim,
      baseMission({
        starting_force: [{ unit: 'cg_scout', count: 1, at: [15, 5] }],
        enemy: { garrison: [{ unit: 'cg_squad', count: 1, at: [26, 10] }] },
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
      }),
      { typeIdOf: (u) => ids.get(u) ?? -1, markers: {}, zones: {} }
    );
    rt.start();
    (sim as unknown as { applyDamage(t: number, d: number, by: number): void }).applyDamage(0, fx.fromInt(30), 1);
    const amb = sim.spawn(ids.get('cg_ambulance') ?? -1, 0, fx.from(15.5), fx.from(6.5));
    expect(sim.embarkAtSpawn(amb, 0)).toBe(true);
    let ended = false;
    for (let k = 0; k < 5; k++) ended = rt.step(sim.tick()).some((e) => e.kind === 'missionEnd') || ended;
    expect([sim.state.alive[0], sim.state.removed[0], sim.state.woundState[0]]).toEqual([0, 1, 3]);
    expect([rt.startingHome, rt.lostByType(), ended]).toEqual([1, {}, false]);
  });

  it('a `wounded_evac` marker is side 0`s evacuation point; without one, none', () => {
    type Evac = { evacCount: number; evacX: Int32Array; evacY: Int32Array; evacSide: Int32Array };
    const w = cgWorld({ enabled: true }, { wounded_evac: [3, 4] });
    const e = w.sim as unknown as Evac;
    // Tile (3,4)'s centre: 3.5 x 65536 = 229376, 4.5 x 65536 = 294912.
    expect([e.evacCount, e.evacX[0], e.evacY[0], e.evacSide[0]]).toEqual([1, 229376, 294912, 0]);
    expect((cgWorld({ enabled: true }).sim as unknown as Evac).evacCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// GH-1438 E8: `do.kind: abduct` (D18, Option A: an enemy group may lead civilians away on foot to the edge of the map,
// where they leave play as taken). An escort of one cell at (5,5) takes two villagers standing beside it, walking them
// east to an exit zone at x >= 26; a KDF squad waits at (2,1), out of the shepherd rule's four tiles.
describe('E8: abduct', () => {
  const AB_ESCORT: UnitTypeJson = {
    id: 'ab_escort',
    role: 'infantry',
    hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
    mobility: { speed_tiles_s: 0.9 },
    sensors: { optics: 1, sight_tiles: 6, signature: 0.6 },
    weapons: [],
  };
  const AB_KDF: UnitTypeJson = { ...AB_ESCORT, id: 'ab_kdf', mobility: { speed_tiles_s: 1.6 } };
  const AB_CIV: UnitTypeJson = {
    id: 'ab_civ',
    role: 'civilian',
    hull: { hp: 200, armor: { front: 0, side: 0, rear: 0 } },
    mobility: { speed_tiles_s: 0.8 },
    sensors: { optics: 0.5, sight_tiles: 4, signature: 0.7 },
  };
  /** Ids: 0 the KDF squad (group `kdf`), 1 the escort, 2-3 the villagers (group `taken`), 4 a far villager when `far`
   *  (group `taken`). `reinforce` drops a second KDF squad INTO the escort group at that tile when the abduct fires (the
   *  next id); `shepherd: false` drops the evacuation, so no KDF soldier frees anyone by coming close. */
  function abWorld(
    opts: {
      far?: boolean;
      captives?: string;
      zone?: string | null;
      at?: number;
      to?: string;
      group?: string;
      reinforce?: [number, number];
      shepherd?: boolean;
    } = {},
  ): World {
    const sim = new Sim({ seed: 0x1438e8, width: 32, height: 12, capacity: 16 });
    const ids = new Map<string, number>();
    for (const t of [AB_ESCORT, AB_KDF, AB_CIV]) ids.set(t.id, sim.addUnitType(t));
    const groups: PlacementJson[] = [{ unit: 'ab_civ', count: 2, at: [6, 5], group: 'taken' }];
    if (opts.far === true) groups.push({ unit: 'ab_civ', count: 1, at: [5, 10], group: 'taken' }); // 5 tiles below the escort
    const zone = opts.zone === undefined ? 'exit_zone' : opts.zone;
    const runtime = new MissionRuntime(
      sim,
      baseMission({
        objectives: [
          { id: 'hold', type: 'survive_until', primary: true, seconds: 300 },
          // An evacuation, so the shepherd rule is on (`missionShepherds`): a KDF ground soldier within four tiles frees them.
          ...(opts.shepherd === false
            ? []
            : [{ id: 'home', type: 'evacuate_before', primary: false, target: 'refuge_zone', count: 1, seconds: 300 }]),
        ],
        starting_force: [{ unit: 'ab_kdf', count: 1, at: [2, 1], group: 'kdf' }],
        enemy: { garrison: [{ unit: 'ab_escort', count: 1, at: [5, 5], group: 'takers' }] },
        civilians: { refuge: 'refuge', groups },
        triggers: [
          {
            id: 'led_away',
            label: 'They are led away',
            on: { kind: 'timer_s', value: opts.at ?? 1 },
            do: {
              kind: 'abduct',
              group: opts.group ?? 'takers',
              captives: opts.captives ?? 'taken',
              to: opts.to ?? 'exit',
              ...(zone === null ? {} : { zone }),
            },
          },
          ...(opts.reinforce === undefined
            ? []
            : [
                {
                  id: 'into_the_escort',
                  label: 'A squad joins them',
                  on: { kind: 'timer_s' as const, value: opts.at ?? 1 },
                  do: { kind: 'reinforce', units: [{ unit: 'ab_kdf', count: 1, at: opts.reinforce, group: 'takers' }] },
                },
              ]),
        ],
      }),
      {
        typeIdOf: (u) => {
          const t = ids.get(u);
          if (t === undefined) throw new Error(`unknown unit ${u}`);
          return t;
        },
        // `pen` [4, 3, 4, 4] is x 4..7, y 3..6: the `pen_*` markers sit on its first and last tiles and a tile beyond.
        markers: {
          exit: [29, 5],
          refuge: [1, 10],
          pen_post: [5, 4],
          pen_first: [4, 3],
          pen_last: [7, 6],
          pen_past_x: [8, 6],
          pen_past_y: [7, 7],
          pen_before_x: [3, 3],
          pen_before_y: [4, 2],
        },
        zones: { exit_zone: [26, 2, 6, 7], refuge_zone: [0, 8, 4, 4], pen: [4, 3, 4, 4] },
      }
    );
    runtime.start();
    return {
      sim,
      runtime,
      step: (ticks: number) => {
        const out: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
        for (let i = 0; i < ticks; i++) {
          const se = sim.tick();
          out.sim.push(...se);
          out.mission.push(...runtime.step(se));
        }
        return out;
      },
    };
  }
  const taken = (out: MissionEvent[]): number[] => out.flatMap((e) => (e.kind === 'removed' && e.side === 2 ? [e.entity] : []));
  const ESCORT = 1;
  const VILLAGERS = [2, 3];

  it('the captives follow the escort east and are taken in the exit zone: removed, with a removed event each', () => {
    const w = abWorld();
    const out = w.step(60 * TICKS_PER_SECOND);
    expect(taken(out.mission).sort()).toEqual(VILLAGERS);
    expect(VILLAGERS.map((id) => w.sim.state.removed[id])).toEqual([1, 1]);
    expect(w.sim.state.alive[ESCORT]).toBe(1);
    // ...and nobody counted them as saved.
    expect(out.mission.some((e) => e.kind === 'evacuated')).toBe(false);
  });

  // GH-1380 (the PR 1648 review): a man taken is not a man lost. The abduction leaves play through `removeFromPlay`, so the
  // sim says `removed` and never `destroyed`, and the runtime raises no `unitLost` for them. The captives are civilians, whom
  // `isPlayerLoss` never counts, so the step loop's `destroyed`-only branch is not what this pins: it pins the abduction site
  // itself, which must take with `removeFromPlay` and push `removed` alone.
  // Falsified: `debugKill` in place of the abduction's `removeFromPlay`, and a `unitLost` pushed beside its `removed`.
  it('the taken are removed, not lost: a removed each, no destroyed, no unitLost', () => {
    const w = abWorld();
    const out = w.step(60 * TICKS_PER_SECOND);
    expect(taken(out.mission).sort()).toEqual(VILLAGERS); // they WERE taken, so the assertions below are not vacuous
    expect(out.sim.flatMap((e) => (e.kind === 'removed' ? [e.entity] : [])).sort()).toEqual(VILLAGERS);
    expect(out.sim.some((e) => e.kind === 'destroyed')).toBe(false);
    expect(out.mission.filter((e) => e.kind === 'unitLost')).toEqual([]);
  });

  it('before the trigger nobody is led anywhere: the villagers stand where they were placed', () => {
    const w = abWorld({ at: 30 });
    const x = VILLAGERS.map((id) => w.sim.state.posX[id]);
    w.step(25 * TICKS_PER_SECOND);
    expect(VILLAGERS.map((id) => w.sim.state.posX[id])).toEqual(x);
  });

  it('freed by a KDF soldier coming within four tiles, they are never taken: they run home instead', () => {
    const w = abWorld();
    w.step(3 * TICKS_PER_SECOND);
    w.sim.queueCommand({ kind: 'move', ids: [0], x: w.sim.state.posX[2], y: w.sim.state.posY[2] });
    const out = w.step(80 * TICKS_PER_SECOND);
    expect(taken(out.mission)).toEqual([]);
    expect(out.mission.filter((e) => e.kind === 'evacuated').length).toBeGreaterThan(0);
  });

  it('the escort killed: nobody is held -- no further order to a captive, and nobody taken', () => {
    const w = abWorld();
    w.step(4 * TICKS_PER_SECOND);
    w.sim.debugKill(ESCORT);
    w.step(1); // the kill lands
    const spy = vi.spyOn(w.sim, 'queueCommand');
    const out = w.step(60 * TICKS_PER_SECOND);
    expect(spy.mock.calls.filter(([c]) => 'ids' in c && c.ids.some((id) => VILLAGERS.includes(id)))).toEqual([]);
    spy.mockRestore();
    expect(taken(out.mission)).toEqual([]);
  });

  it('taken only while an escort lives: villagers standing in the exit zone with the escort dead are not taken', () => {
    const w = abWorld({ zone: 'pen', to: 'pen_post' }); // the pen is drawn round where they already stand
    w.sim.debugKill(ESCORT);
    const out = w.step(5 * TICKS_PER_SECOND);
    expect(taken(out.mission)).toEqual([]);
    const alive = abWorld({ zone: 'pen', to: 'pen_post' });
    expect(taken(alive.step(5 * TICKS_PER_SECOND).mission).sort()).toEqual(VILLAGERS); // the control: alive, they are
  });

  it('a captive more than six tiles from the leader is not held: the far villager stays, the near two are taken', () => {
    const w = abWorld({ far: true });
    const fx0 = [w.sim.state.posX[4], w.sim.state.posY[4]];
    // Moved six and a half tiles off before the trigger, below the escort (the placement is 5 below; this is the walk).
    w.sim.teleport(4, fx.from(5.5), fx.from(11.9));
    const at = [w.sim.state.posX[4], w.sim.state.posY[4]];
    expect(at).not.toEqual(fx0);
    const out = w.step(60 * TICKS_PER_SECOND);
    expect(taken(out.mission).sort()).toEqual(VILLAGERS);
    expect([w.sim.state.alive[4], w.sim.state.removed[4]]).toEqual([1, 0]);
    expect([w.sim.state.posX[4], w.sim.state.posY[4]]).toEqual(at);
  });

  it('refuses at load: captives that are not civilians, and an abduct with no zone', () => {
    expect(() => abWorld({ captives: 'takers' })).toThrow(/captives "takers" is not a civilian group/);
    expect(() => abWorld({ captives: 'nobody' })).toThrow(/is not a civilian group/);
    expect(() => abWorld({ zone: null })).toThrow(/abduct "led_away" needs group, to and zone/);
  });

  it('refuses at load: an escort group that is the player`s, or the civilians`; the control loads', () => {
    expect(() => abWorld({ group: 'kdf' })).toThrow(/abduct "led_away" escort group "kdf" is not an enemy group/);
    expect(() => abWorld({ group: 'taken' })).toThrow(/escort group "taken" is not an enemy group/);
    expect(() => abWorld()).not.toThrow();
  });

  it('refuses at load: a `to` marker outside the exit zone (the refuge rule`s twin); inside it loads', () => {
    expect(() => abWorld({ zone: 'pen' })).toThrow(/abduct "led_away" marker "exit" is outside zone "pen"/);
    expect(() => abWorld({ zone: 'pen', to: 'pen_post' })).not.toThrow();
  });

  it('refuses at load: the zone`s first and last tiles load, a tile beyond either edge does not', () => {
    expect(() => abWorld({ zone: 'pen', to: 'pen_first' })).not.toThrow();
    expect(() => abWorld({ zone: 'pen', to: 'pen_last' })).not.toThrow();
    for (const to of ['pen_past_x', 'pen_past_y', 'pen_before_x', 'pen_before_y']) {
      expect(() => abWorld({ zone: 'pen', to })).toThrow(new RegExp(`marker "${to}" is outside zone "pen"`));
    }
  });

  it('only a SIDE-1 member leads: a KDF squad a reinforce drops into the escort group never holds a captive', () => {
    // The escort dies at once; a KDF squad lands in its group (id 4) five tiles from the villagers, outside the four a
    // shepherd needs and with no evacuation, so nobody flees. Were a side-0 member allowed to lead, he would: every
    // villager within six tiles of him would be ordered to him.
    const ordersToVillagers = (w: World): number => {
      const spy = vi.spyOn(w.sim, 'queueCommand');
      w.step(10 * TICKS_PER_SECOND);
      const n = spy.mock.calls.filter(([c]) => 'ids' in c && c.ids.some((id) => VILLAGERS.includes(id))).length;
      spy.mockRestore();
      return n;
    };
    const w = abWorld({ reinforce: [6, 10], shepherd: false });
    w.sim.debugKill(ESCORT);
    w.step(2 * TICKS_PER_SECOND); // the kill lands, the trigger fires, the squad arrives
    expect([w.sim.state.alive[4], w.sim.state.side[4], w.sim.state.alive[ESCORT]]).toEqual([1, 0, 0]);
    expect(ordersToVillagers(w)).toBe(0);
    // The control: the same world with its escort alive does order them.
    const c = abWorld({ reinforce: [6, 10], shepherd: false });
    c.step(2 * TICKS_PER_SECOND);
    expect(ordersToVillagers(c)).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------------------------
// GH-1438 E8, AT THE SHIPPED SPEEDS. The escort walks faster than its captives (`militia_cell` over `civilians`, read off
// data/units), so without pacing the gap opened with every tile of route and a captive was let go once it passed six
// (PR 1655 capped the route in validate:data at 29.67 tiles for this world). The escort now paces to him
// (`stepAbductPace`), so the route length no longer decides it; packages/sim/src/abduct-pace.test.ts holds the pacing
// itself. A 64-wide strip, the escort at (5,5), one villager a tile BEHIND it at (4,5), `to` the route length east and a
// 3-wide exit zone round it.
describe('E8: abduct at the shipped speeds', () => {
  const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'data', 'units');
  const read = (rel: string): UnitTypeJson => JSON.parse(readFileSync(join(DATA, rel), 'utf8')) as UnitTypeJson;
  const MILITIA = read('enemy/militia_cell.json');
  const CIVILIANS = read('civilians.json');
  const V_ESCORT = MILITIA.mobility.speed_tiles_s;
  const V_CAPTIVE = CIVILIANS.mobility.speed_tiles_s;

  function shipped(route: number): { taken: number[] } {
    const sim = new Sim({ seed: 0x1438e8, width: 64, height: 12, capacity: 8 });
    const ids = new Map<string, number>();
    for (const t of [MILITIA, CIVILIANS]) ids.set(t.id, sim.addUnitType(t));
    const tx = 5 + route;
    const runtime = new MissionRuntime(
      sim,
      baseMission({
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 900 }],
        enemy: { garrison: [{ unit: 'militia_cell', count: 1, at: [5, 5], group: 'takers' }] },
        civilians: { refuge: 'refuge', groups: [{ unit: 'civilians', count: 1, at: [4, 5], group: 'taken' }] },
        triggers: [
          {
            id: 'led_away',
            label: 'They are led away',
            on: { kind: 'timer_s', value: 1 },
            do: { kind: 'abduct', group: 'takers', captives: 'taken', to: 'exit', zone: 'exit_zone' },
          },
        ],
      }),
      {
        typeIdOf: (u) => {
          const t = ids.get(u);
          if (t === undefined) throw new Error(`unknown unit ${u}`);
          return t;
        },
        markers: { exit: [tx, 5], refuge: [1, 10] },
        zones: { exit_zone: [tx - 1, 2, 3, 7] },
      }
    );
    runtime.start();
    const out: number[] = [];
    for (let i = 0; i < 120 * TICKS_PER_SECOND; i++) {
      for (const e of runtime.step(sim.tick())) if (e.kind === 'removed' && e.side === 2) out.push(e.entity);
    }
    return { taken: out };
  }

  it('reads a faster escort than captive off the shipped data (the case pacing exists for)', () => {
    expect(V_ESCORT).toBeGreaterThan(V_CAPTIVE);
  });

  it('a 29-tile route (inside the retired bound): the villager keeps up and is taken', () => {
    expect(shipped(29).taken).toEqual([1]);
  });

  it('a 44-tile route, on which he was let go before pacing (1655 measured let go from 36): he is taken', () => {
    expect(shipped(44).taken).toEqual([1]);
  });
});

// ---------------------------------------------------------------------------------------------
// GH-1438 E12: `counts_rescued` on an evacuate_before. A civilian the player's side rescues counts out like one who
// walked in, for an ACTIVE evacuation that opts in and covers him, at the moment he leaves the fight ALIVE: his
// `woundEvacuated` (a carrier on its evac point, or a discharge from an aid post). Admission to a post counts nothing on
// its own, so a patient whose post falls is never counted (the lead, 20 Nov 2026, PR 1651 follow-up). Real rescues end
// to end (an ambulance on its own evac point; an aid post that discharges him; an aid post that falls), then the rules
// one at a time on handed-in events (the shape of the Conduct tests above).
describe('E12: counts_rescued, a rescued civilian counts as saved', () => {
  const RC_WOUNDED: UnitTypeJson = {
    id: 'rc_wounded',
    role: 'wounded',
    hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
    mobility: { speed_tiles_s: 0.12 },
    sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
  };
  /** One man who goes down in place; bleeds 60 s. */
  const RC_CIV: UnitTypeJson = {
    id: 'rc_civ',
    role: 'civilian',
    hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, wounds: { wound_chance: 1, bleed_s: 60, type: 'rc_wounded', in_place: true } },
    mobility: { speed_tiles_s: 0.8 },
    sensors: { optics: 0.5, sight_tiles: 4, signature: 0.7 },
  };
  const RC_AMB: UnitTypeJson = {
    id: 'rc_ambulance',
    role: 'apc',
    hull: { hp: 900, armor: { front: 40, side: 30, rear: 20 }, transport_slots: 4, can_carry: ['wounded'] },
    mobility: { speed_tiles_s: 2 },
    sensors: { optics: 1, sight_tiles: 1 },
  };
  const RC_ENEMY: UnitTypeJson = { ...RC_AMB, id: 'rc_enemy', role: 'infantry', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } } };
  /** Admit 2 tiles, treat 2 s = 40 ticks. */
  const RC_POST = { id: 'rc_aid', hp_per_tile: 200, aid: { admit_radius: 2, treat_s: 2, dispatch_radius: 12 } };
  /** The aid post's structure index in a `post` world (the only structure). */
  const POST = 0;

  /** Ids by placement order: 0 the ambulance, 1 an enemy far off, 2 the villager (group `village`), 3 a road civilian
   *  (group `road`), both more than four tiles from the ambulance so nobody is shepherded. With `post`, the player's aid
   *  post stands at tiles (4,2) (5,2) (4,3) (5,3), beside the ambulance, so a wounded aboard is admitted at once. */
  function rcWorld(objective: Partial<ObjectiveJson>, post = false): World {
    const sim = new Sim({ seed: 0x1438, width: 28, height: 12, capacity: 16 });
    const ids = new Map<string, number>();
    for (const t of [RC_WOUNDED, RC_CIV, RC_AMB, RC_ENEMY]) ids.set(t.id, sim.addUnitType(t));
    if (post) sim.addStructure(sim.addStructureType(RC_POST), [2 * 28 + 4, 2 * 28 + 5, 3 * 28 + 4, 3 * 28 + 5], { owner: 0 });
    const runtime = new MissionRuntime(
      sim,
      baseMission({
        starting_force: [{ unit: 'rc_ambulance', count: 1, at: [3, 2] }],
        enemy: { garrison: [{ unit: 'rc_enemy', count: 1, at: [26, 1] }] },
        civilians: {
          refuge: 'refuge',
          groups: [
            { unit: 'rc_civ', count: 1, at: [3, 8], group: 'village' },
            { unit: 'rc_civ', count: 1, at: [12, 10], group: 'road' },
          ],
        },
        // `hold` keeps the mission running past `save` failing, so a late rescue is judged by the rule and not by `ended`.
        objectives: [
          { id: 'hold', type: 'survive_until', primary: true, seconds: 600 },
          { id: 'save', type: 'evacuate_before', primary: false, target: 'yard', count: 1, seconds: 300, ...objective },
        ],
      }),
      {
        typeIdOf: (u) => {
          const t = ids.get(u);
          if (t === undefined) throw new Error(`unknown unit ${u}`);
          return t;
        },
        markers: { refuge: [24, 5] },
        zones: { yard: [21, 3, 6, 6] },
      }
    );
    runtime.start();
    return {
      sim,
      runtime,
      step: (ticks: number) => {
        const out: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
        for (let i = 0; i < ticks; i++) {
          const se = sim.tick();
          out.sim.push(...se);
          out.mission.push(...runtime.step(se));
        }
        return out;
      },
    };
  }
  const VILLAGER = 2;
  const ROAD = 3;
  const status = (w: World): string | undefined => w.runtime.objectiveList.find((o) => o.id === 'save')?.status;
  const evacs = (out: MissionEvent[]): number[] => out.flatMap((e) => (e.kind === 'evacuated' ? [e.entity] : []));
  const admitted = (entity: number, side = 0): SimEvent => ({ kind: 'woundAdmitted', tick: 1, entity, structure: 0, side });
  const evacuated = (entity: number, side = 0): SimEvent => ({ kind: 'woundEvacuated', tick: 1, entity, carrier: -1, side });
  const lost = (entity: number): SimEvent => ({ kind: 'woundLost', tick: 1, entity, structure: 0 });
  const run = (w: World, evs: SimEvent[]): MissionEvent[] => evs.flatMap((e) => w.runtime.step([e]));
  const kinds = (out: SimEvent[], kind: 'woundAdmitted' | 'woundEvacuated' | 'woundLost'): number[] =>
    out.flatMap((e) => ((e.kind === 'woundAdmitted' || e.kind === 'woundEvacuated' || e.kind === 'woundLost') && e.kind === kind ? [e.entity] : []));

  /** The villager is shot down in place and put aboard the ambulance. */
  function downAboard(w: World): void {
    (w.sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(VILLAGER, fx.fromInt(30), 1);
    expect(w.sim.state.woundState[VILLAGER]).toBe(1); // DOWN, in place
    expect(w.sim.embarkAtSpawn(0, VILLAGER)).toBe(true);
  }

  /** The real rescue: the villager is down and aboard, and the ambulance stands on side 0's evac point, so the sim
   *  evacuates him (`woundEvacuated`, side 0) on the next tick. */
  function realRescue(w: World, ticks = 2): { sim: SimEvent[]; mission: MissionEvent[] } {
    downAboard(w);
    w.sim.addEvacPoint(0, w.sim.state.posX[0], w.sim.state.posY[0]);
    return w.step(ticks);
  }

  it('the placement order the tests assume', () => {
    const w = rcWorld({});
    expect([0, 1, VILLAGER, ROAD].map((id) => w.sim.state.side[id])).toEqual([0, 1, 2, 2]);
  });

  it('end to end: a villager the ambulance evacuates completes a counts_rescued evacuation, counted exactly once', () => {
    const w = rcWorld({ group: 'village', counts_rescued: true });
    // 60 ticks, well past the evacuation: one woundEvacuated, one evacuated event, and nothing after.
    const out = realRescue(w, 60);
    expect(out.sim.filter((e) => e.kind === 'woundEvacuated').map((e) => (e.kind === 'woundEvacuated' ? [e.entity, e.carrier, e.side] : []))).toEqual([[VILLAGER, 0, 0]]);
    expect(evacs(out.mission)).toEqual([VILLAGER]);
    expect(status(w)).toBe('complete');
  });

  it('end to end: a villager admitted to an aid post counts nothing at admission, and exactly once at his discharge', () => {
    const w = rcWorld({ group: 'village', counts_rescued: true }, true);
    downAboard(w);
    const admission = w.step(5);
    expect(kinds(admission.sim, 'woundAdmitted')).toEqual([VILLAGER]);
    expect(kinds(admission.sim, 'woundEvacuated')).toEqual([]);
    expect([evacs(admission.mission), status(w)]).toEqual([[], 'active']);
    // Treatment is 40 ticks: he is discharged (a civilian has no squad to rejoin) as evacuated, carrier -1, side 0.
    const discharge = w.step(60);
    expect(discharge.sim.filter((e) => e.kind === 'woundEvacuated').map((e) => (e.kind === 'woundEvacuated' ? [e.entity, e.carrier, e.side] : []))).toEqual([[VILLAGER, -1, 0]]);
    expect([evacs(discharge.mission), status(w)]).toEqual([[VILLAGER], 'complete']);
  });

  it('end to end: a villager admitted to an aid post that is then overrun is lost and never counted', () => {
    const w = rcWorld({ group: 'village', counts_rescued: true }, true);
    downAboard(w);
    const admission = w.step(5);
    expect(kinds(admission.sim, 'woundAdmitted')).toEqual([VILLAGER]);
    w.sim.debugDestroyStructure(POST);
    const after = w.step(80);
    expect(kinds(after.sim, 'woundLost')).toEqual([VILLAGER]);
    expect(kinds(after.sim, 'woundEvacuated')).toEqual([]);
    expect([evacs([...admission.mission, ...after.mission]), status(w)]).toEqual([[], 'active']);
  });

  it('the same rescue without counts_rescued counts nothing (as before E12)', () => {
    const w = rcWorld({ group: 'village' });
    const out = realRescue(w);
    expect(out.sim.some((e) => e.kind === 'woundEvacuated')).toBe(true);
    expect(evacs(out.mission)).toEqual([]);
    expect(status(w)).toBe('active');
  });

  it('a civilian of another group does not count toward a scoped evacuation; the unscoped one counts him', () => {
    const scoped = rcWorld({ group: 'village', counts_rescued: true });
    expect([evacs(run(scoped, [evacuated(ROAD)])), status(scoped)]).toEqual([[], 'active']);
    const all = rcWorld({ counts_rescued: true });
    expect([evacs(run(all, [evacuated(ROAD)])), status(all)]).toEqual([[ROAD], 'complete']);
  });

  it("only the player's rescue counts: the same villager rescued by side 1 counts nothing", () => {
    const w = rcWorld({ group: 'village', counts_rescued: true });
    expect([evacs(run(w, [admitted(VILLAGER, 1), evacuated(VILLAGER, 1)])), status(w)]).toEqual([[], 'active']);
  });

  it('only a civilian counts: an enemy wounded the player rescues does not', () => {
    const w = rcWorld({ counts_rescued: true });
    expect([evacs(run(w, [evacuated(1)])), status(w)]).toEqual([[], 'active']);
  });

  it('admission alone counts nothing: admitted, then lost when his post falls, is never counted', () => {
    const w = rcWorld({ counts_rescued: true });
    expect([evacs(run(w, [admitted(VILLAGER)])), status(w)]).toEqual([[], 'active']);
    expect([evacs(run(w, [lost(VILLAGER)])), status(w)]).toEqual([[], 'active']);
  });

  it('one man counts once: admitted (nothing), then discharged as evacuated (one), then a repeat (nothing)', () => {
    const w = rcWorld({ counts_rescued: true, count: 2 });
    // Step by step, so a count at admission shows as an event on the admission itself.
    expect([evacs(run(w, [admitted(VILLAGER)])), status(w)]).toEqual([[], 'active']);
    expect([evacs(run(w, [evacuated(VILLAGER)])), status(w)]).toEqual([[VILLAGER], 'active']);
    expect([evacs(run(w, [evacuated(VILLAGER)])), status(w)]).toEqual([[], 'active']);
    expect([evacs(run(w, [admitted(ROAD), evacuated(ROAD)])), status(w)]).toEqual([[ROAD], 'complete']);
  });

  it('a rescue after the evacuation has failed is not a late save', () => {
    const w = rcWorld({ counts_rescued: true, seconds: 1 });
    w.step(25);
    expect(status(w)).toBe('failed');
    // Still running: `hold` keeps the mission open past `save` failing, so the rule decides and not the end (an ended
    // mission's step returns [] and would pass the evacs check below whatever the rule said).
    expect(w.runtime.result).toBe('ongoing');
    const out = run(w, [evacuated(VILLAGER)]);
    expect(evacs(out)).toEqual([]);
  });

  it('admitted while the evacuation is active but discharged after it failed: not counted (the save is the discharge)', () => {
    const w = rcWorld({ counts_rescued: true, seconds: 1 });
    expect([evacs(run(w, [admitted(VILLAGER)])), status(w)]).toEqual([[], 'active']);
    w.step(25);
    expect([status(w), w.runtime.result]).toEqual(['failed', 'ongoing']);
    expect(evacs(run(w, [evacuated(VILLAGER)]))).toEqual([]);
  });

  it('counts_rescued on any other objective type throws at load', () => {
    expect(() => rcWorld({ type: 'capture', counts_rescued: true })).toThrow(/takes no counts_rescued/);
  });
});

// ---------------------------------------------------------------------------------------------
// GH-1438 E6: `fires_on_civilians` on an enemy placement (the sim half is civ-fire.test.ts). The runtime flags the
// placement's bodies, a wave passes the flag through, the player's side and the crowd may not carry it, and the shots
// at the crowd neither cost the player Conduct (the civilians fall to side 1's fire, and bleed out to it) nor count as
// the fighting sides meeting (`first_contact`).
describe('E6: fires_on_civilians on a placement', () => {
  function cfWorld(partial: Partial<MissionJson> = {}): World {
    const sim = new Sim({ seed: 0x14386, width: 32, height: 12, capacity: 24 });
    const ids = new Map<string, number>();
    for (const t of [CF_WOUNDED, CF_CELL, CF_KDF, CF_CIV]) ids.set(t.id, sim.addUnitType(t));
    const runtime = new MissionRuntime(
      sim,
      baseMission({
        objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 120 }],
        starting_force: [{ unit: 'cf_kdf', count: 1, at: [1, 10] }],
        enemy: {
          garrison: [
            { unit: 'cf_cell', count: 1, at: [16, 4], group: 'grove', fires_on_civilians: true },
            { unit: 'cf_cell', count: 1, at: [16, 8], group: 'quiet' },
          ],
          waves: [{ at_seconds: 1, units: [{ unit: 'cf_cell', count: 1, from: 'east', group: 'late', fires_on_civilians: true }] }],
        },
        civilians: { groups: [{ unit: 'cf_civ', count: 3, at: [19, 3], group: 'crowd' }] },
        roe: { enabled: true },
        triggers: [{ id: 'contact', label: 'Contact', on: { kind: 'first_contact' }, do: { kind: 'dismount', group: 'grove' } }],
        ...partial,
      }),
      {
        typeIdOf: (u) => {
          const t = ids.get(u);
          if (t === undefined) throw new Error(`unknown unit ${u}`);
          return t;
        },
        markers: { east: [27, 10] },
        zones: {},
      }
    );
    runtime.start();
    return {
      sim,
      runtime,
      step: (ticks: number) => {
        const out: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
        for (let i = 0; i < ticks; i++) {
          const se = sim.tick();
          out.sim.push(...se);
          out.mission.push(...runtime.step(se));
        }
        return out;
      },
    };
  }
  /** Ids by placement order: 0 the KDF squad, 1 the grove cell, 2 the quiet cell, 3..5 the crowd; 6 the wave's cell. */
  const GROVE = 1;
  const QUIET = 2;
  const CROWD = [3, 4, 5];
  const WAVE = 6;

  it('flags the marked placement and the marked wave, and nobody else', () => {
    const w = cfWorld();
    expect([0, GROVE, QUIET, ...CROWD].map((id) => w.sim.firesOnCivilians(id))).toEqual([false, true, false, false, false, false]);
    w.step(25); // the wave at 1 s
    expect(w.sim.state.side[WAVE]).toBe(1);
    expect(w.sim.firesOnCivilians(WAVE)).toBe(true);
  });

  it('the crowd falls to the grove cell; it costs no Conduct and is not first contact, then or when they bleed out', () => {
    const w = cfWorld();
    const early = w.step(10 * TICKS_PER_SECOND);
    expect(early.sim.some((e) => e.kind === 'fire' && e.shooter === GROVE && CROWD.includes(e.target))).toBe(true);
    expect(CROWD.map((id) => w.sim.state.woundState[id] !== 0)).toEqual([true, true, true]);
    // 60 s of bleed, then the deaths: each `destroyed` names side 1's shooter, and stepRoe charges side 0's alone.
    const late = w.step(62 * TICKS_PER_SECOND);
    expect(CROWD.map((id) => w.sim.state.alive[id])).toEqual([0, 0, 0]);
    expect(late.sim.filter((e) => e.kind === 'destroyed' && CROWD.includes(e.entity)).length).toBe(3);
    const all = [...early.mission, ...late.mission];
    expect(all.filter((e) => e.kind === 'roe')).toEqual([]);
    expect(w.runtime.roeScore).toBe(100);
    expect(all.some((e) => e.kind === 'trigger' && e.id === 'contact')).toBe(false);
  });

  it('refuses the flag on the starting force, the crowd and a reinforce trigger, at load', () => {
    expect(() => cfWorld({ starting_force: [{ unit: 'cf_kdf', count: 1, at: [1, 10], fires_on_civilians: true }] })).toThrow(
      /starting_force cf_kdf carries fires_on_civilians/
    );
    expect(() => cfWorld({ civilians: { groups: [{ unit: 'cf_civ', count: 1, at: [19, 3], fires_on_civilians: true }] } })).toThrow(
      /civilians.groups cf_civ carries fires_on_civilians/
    );
    expect(() =>
      cfWorld({
        triggers: [{ id: 'relief', label: 'Relief', on: { kind: 'timer_s', value: 60 }, do: { kind: 'reinforce', units: [{ unit: 'cf_kdf', count: 1, at: [1, 8], fires_on_civilians: true }] } }],
      })
    ).toThrow(/trigger "relief" reinforce cf_kdf carries fires_on_civilians/);
  });

  // A passenger spawns on its carrier's side (`embarkPassengers`). Unchecked, a flagged rider of a `reinforce` carrier
  // loaded clean and threw from `spawnPlacement` when the trigger fired, 60 s in. Mutation: drop the passengers walk.
  it('refuses the flag on a passenger of a reinforce carrier or a starting-force carrier, at load', () => {
    const rider = { unit: 'cf_kdf', count: 1, at: [1, 8] as [number, number], passengers: [{ unit: 'cf_kdf', count: 1, fires_on_civilians: true }] };
    expect(() =>
      cfWorld({ triggers: [{ id: 'relief', label: 'Relief', on: { kind: 'timer_s', value: 60 }, do: { kind: 'reinforce', units: [rider] } }] })
    ).toThrow(/trigger "relief" reinforce cf_kdf passenger cf_kdf carries fires_on_civilians/);
    expect(() => cfWorld({ starting_force: [rider] })).toThrow(/starting_force cf_kdf passenger cf_kdf carries fires_on_civilians/);
  });
});
