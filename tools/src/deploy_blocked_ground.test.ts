// GH-3309: a finished unit appears beside its camp, or on `player_start` when there is no camp. Neither tile was
// checked against what the unit can stand on, and `assertGroundClear` stopped the whole mission when it could not:
//   - a camp's exit tile is chosen on the FOOT mask, so a vehicle could be put on a boulder, ditch or marsh tile;
//   - a field work raised over `player_start` blocks the deploy tile for every unit, infantry included.
// The unit now takes the nearest tile open to its own movement. Every case here runs a shipped mission with shipped
// units; every expected tile is a literal read off the map file, never off the code under test.
//
// Every enemy is removed as it appears: the subject is where a unit appears, not whether the camp survives.
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { missions } from '@lions/data/content';
import { MissionRuntime, type MissionEvent, type MissionJson, type Sim } from '@lions/sim';
import { missionStage } from './mission-harness';

interface World {
  sim: Sim;
  rt: MissionRuntime;
}

/** The mission with a build menu (`missionStage`'s own context offers nothing), before `start()`. */
function stage(id: string, mission?: MissionJson): World {
  const s = missionStage(id);
  const rt = new MissionRuntime(s.sim, mission ?? s.mission, {
    ...s.context({}),
    unitInfo: (u) => {
      const d = (units as Record<string, { faction: string; role?: string; cost: { logistics: number; build_time_s?: number; population?: number } }>)[u];
      if (d === undefined || d.faction !== 'kdf') return null;
      return { logistics: d.cost.logistics, buildTimeS: d.cost.build_time_s ?? 20, population: d.cost.population ?? 1, role: d.role };
    },
  });
  return { sim: s.sim, rt };
}

function world(id: string, purse?: number): World {
  const base = missionStage(id).mission;
  const mission = purse === undefined ? undefined : ({ ...base, resources: { ...base.resources, logistics_start: purse } } as MissionJson);
  const w = stage(id, mission);
  w.rt.start();
  return w;
}

function step(w: World, n: number, events?: MissionEvent[]): void {
  for (let i = 0; i < n; i++) {
    for (let e = 0; e < w.sim.entityCount; e++) if (w.sim.state.side[e] === 1 && w.sim.state.alive[e] === 1) w.sim.debugKill(e);
    const out = w.rt.step(w.sim.tick());
    events?.push(...out);
  }
}

/** Step until `done`, at most `limit` ticks; returns whether it came true. */
function until(w: World, limit: number, done: () => boolean): boolean {
  for (let t = 0; t < limit; t += 20) {
    if (done()) return true;
    step(w, 20);
  }
  return done();
}

/** Ask for `unit` on `line` as soon as the purse allows, and return the entity the deploy spawned. */
function build(w: World, unit: string, line: number): number {
  expect(until(w, 12000, () => w.rt.canBuild(unit, line)), `${unit} can be queued on line ${line}, purse ${w.rt.logisticsOf(0)}`).toBe(true);
  expect(w.rt.requestBuild(unit, line)).toBe(true);
  const events: MissionEvent[] = [];
  for (let t = 0; t < 4000 && !events.some((e) => e.kind === 'built'); t++) step(w, 1, events);
  expect(events.filter((e) => e.kind === 'built').map((e) => (e.kind === 'built' ? e.unit : ''))).toEqual([unit]);
  return w.sim.entityCount - 1;
}

const tileOf = (w: World, id: number): [number, number] => [w.sim.state.posX[id] >> 16, w.sim.state.posY[id] >> 16];

/** Order `id` to (x, y) and require it to get there, to within 2 tiles. */
function driveAway(w: World, id: number, x: number, y: number): void {
  const from = tileOf(w, id);
  expect(Math.max(Math.abs(from[0] - x), Math.abs(from[1] - y)), 'the target is a real journey').toBeGreaterThanOrEqual(5);
  w.sim.queueCommand({ kind: 'move', ids: [id], x: x * 65536 + 32768, y: y * 65536 + 32768 });
  const near = (): boolean => {
    const [tx, ty] = tileOf(w, id);
    return Math.max(Math.abs(tx - x), Math.abs(ty - y)) <= 2;
  };
  expect(until(w, 2400, near), `unit ${id} drives from (${from}) to (${x},${y}); it is at (${tileOf(w, id)}), alive ${w.sim.state.alive[id]} moving ${w.sim.state.moving[id]}, goal closed ${w.sim.blocked[y * w.sim.width + x]}`).toBe(true);
}

/** Remove every own unit within 3 tiles of (x, y): the subject is the ground, and since GH-3294 a unit is not built onto a
 *  tile somebody's body is in (`emergence.test.ts`). */
function clearAround(w: World, x: number, y: number): void {
  for (let i = 0; i < w.sim.entityCount; i++) {
    const [tx, ty] = tileOf(w, i);
    if (w.sim.state.side[i] === 0 && w.sim.state.alive[i] === 1 && Math.abs(tx - x) <= 3 && Math.abs(ty - y) <= 3) w.sim.debugKill(i);
  }
}

/** Raise `work` at (x, y) and step until it stands on (cx, cy). */
function raise(w: World, work: string, x: number, y: number, cx: number, cy: number): void {
  expect(w.rt.requestConstruct(work, x, y), `${work} may be placed at (${x},${y})`).toBe(true);
  expect(until(w, 6000, () => w.sim.blocked[cy * w.sim.width + cx] !== 0), `${work} stands on (${cx},${cy})`).toBe(true);
}

describe('GH-3309: a work raised over player_start no longer stops the mission at the next deploy', () => {
  // The four shipped missions that offer field works and deploy on `player_start`. In each the 2x2 work has the start
  // tile as its far corner, so the north and west neighbours are under it; `east` is the open one (before south in the
  // row-major tie-break). ein_qasab_2 ships 400 logistics and no income, which pays for the outpost or a unit and not
  // both, so its purse is raised here to reach the deploy.
  const cases = [
    { id: 'ein_qasab_2_foothold', purse: 2000, work: 'kdf_outpost', at: [23, 44], start: [24, 45], east: [25, 45], park: [16, 44], away: [18, 38] },
    { id: 'tel_marum_2_foothold', purse: undefined, work: 'kdf_outpost', at: [23, 43], start: [24, 44], east: [25, 44], park: [22, 35], away: [30, 40] },
    { id: 'umm_zeitoun_4_clearance', purse: undefined, work: 'kdf_forward_camp', at: [23, 44], start: [24, 45], east: [25, 45], park: [17, 45], away: [30, 40] },
    { id: 'wadi_halam_2_laager', purse: undefined, work: 'kdf_outpost', at: [2, 23], start: [3, 24], east: [4, 24], park: [12, 24], away: [10, 18] },
  ] as const;

  for (const c of cases) {
    it(c.id, () => {
      const w = world(c.id, c.purse);
      // Two of the four stand men on the start tile; a player moves them before raising anything on it.
      const standing = Array.from({ length: w.sim.entityCount }, (_, i) => i).filter(
        (i) => w.sim.state.side[i] === 0 && Math.abs(tileOf(w, i)[0] - c.start[0]) <= 2 && Math.abs(tileOf(w, i)[1] - c.start[1]) <= 2
      );
      if (standing.length > 0) {
        w.sim.queueCommand({ kind: 'move', ids: standing, x: c.park[0] * 65536 + 32768, y: c.park[1] * 65536 + 32768 });
        step(w, 600);
      }
      raise(w, c.work, c.at[0], c.at[1], c.start[0], c.start[1]);
      clearAround(w, c.east[0], c.east[1]);

      const squad = build(w, 'inf_squad', 0);
      expect(tileOf(w, squad)).toEqual(c.east);
      driveAway(w, squad, c.away[0], c.away[1]);

      const jeep = build(w, 'jeep_shoded', 0);
      expect(tileOf(w, jeep)).toEqual(c.east);
      driveAway(w, jeep, c.away[0], c.away[1]);
      expect(w.rt.result).toBe('ongoing');
    }, 60_000);
  }

  it('walled in all round: the unit appears at the nearest open tile further out, and drives away', () => {
    // Stronger than a player can manage (works may not seal a passage): every tile within 3 of the start is closed.
    const w = world('umm_zeitoun_4_clearance');
    for (let y = 42; y <= 47; y++) for (let x = 21; x <= 27; x++) w.sim.setBlocked(x, y, true);
    clearAround(w, 24, 41);
    const jeep = build(w, 'jeep_shoded', 0);
    // The start is (24,45) and the block reaches rows 42..47: the nearest open tiles are three rows off (south is off
    // the map, so north (24,41)... and west (20,45) are both 4 away; north has the lower index).
    expect(tileOf(w, jeep)).toEqual([24, 41]);
    driveAway(w, jeep, 24, 30);
  }, 60_000);
});

describe('GH-3309: a vehicle built where the camp exit is not open to it', () => {
  it('a forward camp beside a boulder: the jeep takes the nearest tile it can stand on, infantry appear where they did', () => {
    // umm_zeitoun_4: a 2x2 camp at (25,19) has its first ring tile (24,18) on a boulder. North of it, (24,17) is open.
    const w = world('umm_zeitoun_4_clearance');
    expect(w.rt.requestConstruct('kdf_forward_camp', 25, 19)).toBe(true);
    expect(until(w, 6000, () => w.rt.productionLines(0).length === 2)).toBe(true);
    const jeep = build(w, 'jeep_shoded', 1);
    expect(tileOf(w, jeep)).toEqual([24, 17]);
    // the centre of the tile, not its corner: 24 and 17 tiles plus a half, in Q16.16
    expect([w.sim.state.posX[jeep], w.sim.state.posY[jeep]]).toEqual([1605632, 1146880]);
    driveAway(w, jeep, 30, 30);
    const squad = build(w, 'inf_squad', 1);
    expect(tileOf(w, squad)).toEqual([24, 18]);
  }, 60_000);

  it('a forward camp beside marsh: the jeep goes round to dry ground', () => {
    // ein_qasab_3: a camp at (0,32) has its first ring tile (0,31) in the marsh, which fills rows 29..31. The nearest
    // tile dry and outside the camp is (2,32).
    const w = world('ein_qasab_3_buildup');
    expect(w.rt.requestConstruct('kdf_forward_camp', 0, 32)).toBe(true);
    expect(until(w, 6000, () => w.rt.productionLines(0).length === 2)).toBe(true);
    const jeep = build(w, 'jeep_shoded', 1);
    expect(tileOf(w, jeep)).toEqual([2, 32]);
    driveAway(w, jeep, 8, 40);
  }, 60_000);

  it('the nearest open tile is a pocket: the jeep takes the nearest one it can drive away from', () => {
    // umm_zeitoun_4: a camp at (11,17) has its first ring tile (10,16) on a boulder. The nearest open tile in the
    // tie-break order, (10,15), is shut in by boulders on all four sides; (9,16), west of the exit, opens south.
    const w = world('umm_zeitoun_4_clearance');
    expect(w.rt.requestConstruct('kdf_forward_camp', 11, 17)).toBe(true);
    expect(until(w, 8000, () => w.rt.productionLines(0).length === 2)).toBe(true);
    const jeep = build(w, 'jeep_shoded', 1);
    expect(tileOf(w, jeep)).toEqual([9, 16]);
    driveAway(w, jeep, 14, 30);
  }, 60_000);

  it('an authored camp exit on a boulder', () => {
    // `setStructureExit` checks the foot mask only, so a versus camp may author this. (16,10) is a boulder on
    // beit_sahwan_2 and (16,9), north of it, is open.
    const w = stage('beit_sahwan_2_foothold');
    w.rt.start();
    const camp = w.sim.structureAt(2, 20);
    w.sim.setStructureExit(camp, 16, 10);
    const jeep = build(w, 'jeep_shoded', 0);
    expect(tileOf(w, jeep)).toEqual([16, 9]);
    driveAway(w, jeep, 24, 9);
  }, 60_000);
});

// A closed deploy tile is answered with ground joined to the largest open stretch of the map. That is only the right
// answer while every shipped deploy point is itself joined to it; a map that put a side on an island is named here.
describe('GH-3309: every shipped deploy point stands on the map\'s main ground', () => {
  /** Sizes of the region holding `from` and of the largest region, edge to edge, on `mask`. */
  function regions(sim: Sim, mask: Uint8Array, from: number): { mine: number; largest: number } {
    const w = sim.width;
    const seen = new Uint8Array(mask.length);
    let mine = 0;
    let largest = 0;
    for (let s = 0; s < mask.length; s++) {
      if (mask[s] !== 0 || seen[s] !== 0) continue;
      const q = [s];
      seen[s] = 1;
      for (let i = 0; i < q.length; i++) {
        const x = q[i] % w;
        for (const n of [x > 0 ? q[i] - 1 : -1, x < w - 1 ? q[i] + 1 : -1, q[i] - w, q[i] + w]) {
          if (n < 0 || n >= mask.length || mask[n] !== 0 || seen[n] !== 0) continue;
          seen[n] = 1;
          q.push(n);
        }
      }
      largest = Math.max(largest, q.length);
      if (q.includes(from)) mine = q.length;
    }
    return { mine, largest };
  }

  const producing = Object.values(missions as Record<string, MissionJson>)
    .filter((m) => m.resources !== undefined)
    .map((m) => m.id)
    .sort();

  it('finds the missions (the loop below is not vacuous)', () => {
    expect(producing.length).toBeGreaterThanOrEqual(18);
  });

  for (const id of producing) {
    it(id, () => {
      const s = missionStage(id);
      const { sim } = s;
      let camp = -1;
      for (let k = 0; k < sim.structureCount && camp < 0; k++) {
        if (sim.structureTypes[sim.structures.typeIdx[k]].producesFor === 0) camp = k;
      }
      const start = (s.mission.map as { player_start?: [number, number] }).player_start;
      const at = camp >= 0 ? sim.structureExit(camp).map((v) => v >> 16) : start;
      expect(at, `${id} has a camp or a player_start`).toBeDefined();
      for (const mask of [sim.blocked, sim.blockedVehicle]) {
        const r = regions(sim, mask, (at?.[1] ?? 0) * sim.width + (at?.[0] ?? 0));
        expect(r.mine, `${id} deploys at (${at}) on a region of ${r.mine} tiles, the largest is ${r.largest}`).toBe(r.largest);
      }
    });
  }
});

describe('GH-3309 leaves a placement at mission start strict', () => {
  it('a starting force authored on a boulder still stops the load', () => {
    const base = missionStage('umm_zeitoun_4_clearance').mission;
    const mission = structuredClone(base) as MissionJson & { starting_force?: { unit: string; count: number; at: [number, number] }[] };
    mission.starting_force = [...(mission.starting_force ?? []), { unit: 'jeep_shoded', count: 1, at: [24, 18] }];
    const w = stage('umm_zeitoun_4_clearance', mission);
    expect(() => w.rt.start()).toThrow(/jeep_shoded body 1 of 1 spawns at \(24,18\), which is blocked/);
  });
});
