// Khan Rafid IV, Second Floor: the two taken (GH-1438, docs/campaign/civilian-drama.md; the level script, `khan_rafid/level-script-iv.md`).
//
// What this pins is what the mission's drama depends on, in the world and not in the JSON alone:
//
//   - the contract: two adults held in a walled yard, a 230 s hour at which the man on the stair door leads them north, a 300 s
//     clock on bringing them out, a ceiling of 12 Conduct, a 720 s limit that clears the clock by more than 60 s;
//   - the ground: one gate, a foot route out of it, the block in none of the flagged zones, the taken 35 tiles from the start;
//   - the guards: a man in a building cannot be shot at, and the block must stand (14 Conduct, over the ceiling on its own), so
//     `take_out_the_guards` is reachable ONLY because the guards' first shot brings them down the stair
//     (`kr4_second_floor_comes_down`). The level script never measured that (its M15); this does, with the trigger taken out;
//   - the control: a player who gives no orders is led away at 230 s, is taken at about 260 s, evacuates nobody and loses on
//     `bring_both_out` at 300 s. `playtest.ts` reads the outcome name (and `ZERO_EVACUATION` the count) on thirty seeds; this reads
//     the events, so a person who walked out and a person who was led away are told apart;
//   - the costs the briefing names: one strike on the rocket team's house is eleven of the twelve, and a mortar bought first
//     crosses the ceiling on its own.
import { describe, expect, it } from 'vitest';
import { maps, missions } from '@lions/data/content';
import { FlowField, DIR_DX, DIR_DY, DIR_NONE } from '../../packages/sim/src/flowfield';
import { MissionRuntime, type MissionJson } from '@lions/sim';
import { run, setSweep, tapMissionEvents, type Plan } from './backtest/playtest-run';
import { controlPlan } from './backtest/passive-plans';
import { ZERO_EVACUATION, zeroEvacuationMisses } from './backtest/passive-sweep';
import { kr4Plan } from './backtest/plans/khan_rafid_4';
import { missionStage } from './mission-harness';
import { applyTerrain, parseMap, type MapJson } from '@lions/data';
import { Sim } from '../../packages/sim/src/sim';
import { fx } from '../../packages/sim/src/fixed';

const ID = 'khan_rafid_4_clearance';
const m = (missions as Record<string, unknown>)[ID] as MissionJson & {
  civilians: { refuge: string; figures: string; groups: { unit: string; count: number; at: [number, number]; group?: string }[] };
  triggers: { id: string; label?: string; on: { kind: string; value?: number; group?: string; zone?: string }; do: { kind: string; group?: string; to?: string; captives?: string; zone?: string } }[];
  objectives: { id: string; type: string; count?: number; seconds?: number; threshold?: number; primary: boolean; hostages?: boolean; group?: string; counts_rescued?: boolean; target?: string }[];
  enemy: { garrison: { unit: string; count?: number; at: [number, number]; group?: string; tag?: string; stance?: { kind: string } }[]; waves: { units: { count?: number }[] }[] };
  starting_force: { unit: string; count?: number; at: [number, number] }[];
  roe: { flagged_zones: string[] };
  resources: { intel_start: number };
  time_limit_s: number;
  target_minutes: number;
};
const mapJson = (maps as unknown as Record<string, MapJson & { rows: string[]; markers: Record<string, [number, number]>; zones: Record<string, [number, number, number, number]> }>)['khan_rafid_4'];

const inZone = (z: readonly number[], x: number, y: number): boolean => x >= z[0] && x < z[0] + z[2] && y >= z[1] && y < z[1] + z[3];
const SHEPHERD = 4; // tiles: a ground soldier this close walks them out
const CLEARANCE = 4.5; // the shepherd's 4 tiles plus 0.5 (GH-1438 E13)

describe('the contract', () => {
  it('two adults, one group, in the yard: the objective counts that group alone, and a person carried out alive counts', () => {
    expect(m.civilians.figures).toBe('adults');
    expect(m.civilians.groups).toEqual([{ unit: 'civilians', count: 2, at: [23.5, 11.5], group: 'kr4_taken' }]);
    const out = m.objectives.find((o) => o.id === 'bring_both_out');
    expect([out?.type, out?.target, out?.count, out?.seconds, out?.primary, out?.hostages, out?.group, out?.counts_rescued]).toEqual([
      'evacuate_before', 'kr4_extract', 2, 300, true, true, 'kr4_taken', true,
    ]);
    expect(m.objectives.filter((o) => o.type === 'evacuate_before')).toHaveLength(1);
  });
  it('the ceiling is 12, the three flagged zones are the three house rows, and the limit clears the 300 s clock by more than 60 s', () => {
    expect(m.objectives.find((o) => o.id === 'keep_the_neighbours')?.threshold).toBe(12);
    expect(m.roe.flagged_zones).toEqual(['houses_n', 'houses_w', 'houses_e']);
    expect(m.time_limit_s).toBeGreaterThanOrEqual(2 * m.target_minutes * 60);
    expect(m.time_limit_s).toBeGreaterThanOrEqual(300 + 60);
  });
  it('the man on the stair door has his order at 230 s: the escort is the minders, the exit is the north zone the taken cross', () => {
    const t = m.triggers.find((x) => x.id === 'kr4_they_are_moved');
    expect(t?.on).toEqual({ kind: 'timer_s', value: 230 });
    expect(t?.do).toEqual({ kind: 'abduct', group: 'minders', captives: 'kr4_taken', to: 'away_point', zone: 'kr4_away' });
    const [ax, ay] = mapJson.markers['away_point'];
    expect(inZone(mapJson.zones['kr4_away'], ax, ay)).toBe(true);
    const minder = m.enemy.garrison.find((g) => g.group === 'minders');
    expect(minder?.count).toBe(1);
    expect(minder?.stance?.kind).toBe('hold_position'); // an ungarrisoned escort: `abduct` issues him a `move`, which a garrison would not answer
  });
  it('authors 21 entities, well inside the 160 budget (E10)', () => {
    const force = m.starting_force.reduce((n, p) => n + (p.count ?? 1), 0);
    const garrison = m.enemy.garrison.reduce((n, p) => n + (p.count ?? 1), 0);
    const waves = m.enemy.waves.reduce((n, w) => n + w.units.reduce((k, u) => k + (u.count ?? 1), 0), 0);
    const civilians = m.civilians.groups.reduce((n, g) => n + g.count, 0);
    expect([force, garrison, waves, civilians]).toEqual([5, 10, 4, 2]);
  });
  it('the first shot from the second floor sends the street AND brings the guards down: two triggers on one event, only the first speaks', () => {
    const down = m.triggers.find((x) => x.id === 'kr4_second_floor_comes_down') as (typeof m.triggers)[number] & { say?: unknown };
    expect(down.on).toEqual({ kind: 'group_fired', group: 'block' });
    expect(down.do).toEqual({ kind: 'commit', group: 'block', to: 'yard_gate' });
    expect((down.label as string).length).toBeLessThanOrEqual(48);
    // Two `say`s on one step replace each other in the commander bar: the street trigger keeps Idit's line, this one is label-only.
    expect(down.say).toBeUndefined();
    const wakes = m.triggers.find((x) => x.id === 'kr4_street_wakes');
    expect(wakes?.on).toEqual(down.on);
    const guards = m.enemy.garrison.filter((g) => g.tag === 'kr4_guard');
    expect(guards).toHaveLength(1);
    expect([guards[0].group, guards[0].count, guards[0].stance?.kind]).toEqual(['block', 2, 'garrison']);
  });
});

describe('the ground', () => {
  it('the yard has one gate, and it is the tile the escort and the people use: (23,13)', () => {
    const rows = mapJson.rows;
    const at = (x: number, y: number) => rows[y][x];
    // Walls: x 21 and 25 on rows 11-12, and the south wall on row 13 with its one open tile at x 23.
    for (const y of [11, 12]) for (const x of [21, 25]) expect(at(x, y), `wall (${x},${y})`).toBe('=');
    const south = [21, 22, 23, 24, 25].map((x) => at(x, 13)).join('');
    expect(south).toBe('==.==');
    // The block stands above it, three tiles wide, and the yard is the strip below the block.
    for (const [x, y] of [[22, 8], [23, 8], [24, 8], [22, 10], [24, 10]]) expect(at(x, y)).toBe('a');
  });
  it('the block is in none of the three flagged zones: a round on it costs no zone penalty, only its own 14', () => {
    for (let y = 8; y <= 10; y++) for (let x = 22; x <= 24; x++) {
      for (const z of m.roe.flagged_zones) expect(inZone(mapJson.zones[z], x, y), `(${x},${y}) in ${z}`).toBe(false);
    }
  });
  /** Steps along the flow field from `from` to `to`, or null when there is none. */
  function steps(from: readonly [number, number], to: readonly [number, number]): number | null {
    const map = parseMap(mapJson);
    const sim = new Sim({ seed: 11, width: map.width, height: map.height, capacity: 16 });
    applyTerrain(map, sim);
    const field = new FlowField(map.width, map.height);
    field.compute(sim.blocked, sim.elevation, to[0], to[1]);
    let [x, y] = [Math.floor(from[0]), Math.floor(from[1])];
    for (let n = 0; n <= map.width * map.height; n++) {
      if (x === to[0] && y === to[1]) return n;
      const d = field.dirs[y * map.width + x];
      if (d === undefined || d === DIR_NONE) return null;
      x += DIR_DX[d] ?? 0;
      y += DIR_DY[d] ?? 0;
    }
    return null;
  }
  it('there is a foot route from the yard to the vehicles and one north to the exit, and the refuge is inside the arrival zone', () => {
    const [rx, ry] = mapJson.markers[m.civilians.refuge];
    expect(inZone(mapJson.zones['kr4_extract'], rx, ry)).toBe(true);
    expect(steps([23.5, 11.5], [rx, ry])).not.toBeNull();
    expect(steps([24.5, 12.5], mapJson.markers['away_point'])).not.toBeNull();
  });
});

describe('the world after start(), the assembly layout applied', () => {
  it('no ground body of the starting force stands within 4.5 tiles of either person: the nearest is more than 30 (E13)', () => {
    const { mission, sim, context } = missionStage(ID);
    new MissionRuntime(sim, mission, context({})).start();
    const st = sim.state;
    const force: [number, number][] = [];
    const people: [number, number][] = [];
    for (let i = 0; i < sim.entityCount; i++) {
      if (st.alive[i] !== 1) continue;
      const p: [number, number] = [st.posX[i] / 65536, st.posY[i] / 65536];
      if (st.side[i] === 0 && !sim.unitTypes[st.typeIdx[i]].isAir) force.push(p);
      if (st.side[i] === 2) people.push(p);
    }
    expect(force.length).toBe(5);
    expect(people.length).toBe(2);
    let nearest = Infinity;
    for (const f of force) for (const p of people) nearest = Math.min(nearest, Math.hypot(f[0] - p[0], f[1] - p[1]));
    expect(nearest).toBeGreaterThan(30);
    expect(nearest).toBeGreaterThan(CLEARANCE);
  });
  it('the reading can fail: a rifle squad put at the yard gate reads inside the 4 tiles that walk them out', () => {
    const { mission, sim, context } = missionStage(ID);
    const moved = { ...mission, starting_force: [...(mission.starting_force ?? []), { unit: 'inf_squad', count: 1, at: [23.5, 15.2] }] } as MissionJson;
    new MissionRuntime(sim, moved, context({})).start();
    const st = sim.state;
    let nearest = Infinity;
    for (let i = 0; i < sim.entityCount; i++) {
      if (st.alive[i] !== 1 || st.side[i] !== 0) continue;
      for (let j = 0; j < sim.entityCount; j++) {
        if (st.alive[j] !== 1 || st.side[j] !== 2) continue;
        nearest = Math.min(nearest, Math.hypot((st.posX[i] - st.posX[j]) / 65536, (st.posY[i] - st.posY[j]) / 65536));
      }
    }
    expect(nearest).toBeLessThanOrEqual(SHEPHERD);
  });
});

/** A run with `plan`, its quiet seed, and the events the drama is told in: the tick of each `evacuated`, `removed` and trigger. */
function play(plan: Plan, seed: number, expectResult: 'victory' | 'defeat'): { evacuated: number[]; removed: number[]; triggers: Map<string, number>; cause: string | undefined; result: string; minutes: number } {
  const evacuated: number[] = [];
  const removed: number[] = [];
  const triggers = new Map<string, number>();
  const measured = { result: 'ongoing', stars: 0, roeScore: 0, credits: 0 } as NonNullable<Parameters<typeof run>[10]>;
  const code = process.exitCode;
  try {
    setSweep(seed, true);
    tapMissionEvents((evs) => {
      for (const e of evs) {
        if (e.kind === 'evacuated') evacuated.push(e.tick);
        else if (e.kind === 'removed' && e.side === 2) removed.push(e.tick);
        else if (e.kind === 'trigger' && !triggers.has(e.id)) triggers.set(e.id, e.tick);
      }
    });
    run(ID, plan, {}, expectResult, `${ID} (kr4 test, seed ${seed})`, 0, undefined, new Set(), undefined, undefined, measured);
  } finally {
    tapMissionEvents(undefined);
    setSweep(undefined, false);
    process.exitCode = code;
  }
  return { evacuated, removed, triggers, cause: measured.cause, result: measured.result, minutes: measured.minutes ?? Infinity };
}

describe('the control', () => {
  const SEEDS = [424242, 1, 2, 3, 4, 5, 6, 7];
  it('a player who gives no orders is led away at 230 s, is taken at about 260 s, evacuates nobody and loses on bring_both_out at 300 s', { timeout: 120_000 }, () => {
    for (const seed of SEEDS) {
      const r = play(controlPlan('none'), seed, 'defeat');
      expect(r.evacuated, `seed ${seed}: evacuated events`).toEqual([]);
      expect(r.result, `seed ${seed}`).toBe('defeat');
      expect(r.cause, `seed ${seed}`).toBe('objective:bring_both_out');
      expect(r.triggers.get('kr4_they_are_moved'), `seed ${seed}: the hour`).toBe(230 * 20);
      // Both are taken, in `kr4_away`, between 250 s and 290 s (the level script reads 263 to 275).
      expect(r.removed, `seed ${seed}: removed`).toHaveLength(2);
      for (const t of r.removed) {
        expect(t, `seed ${seed}: taken at`).toBeGreaterThan(250 * 20);
        expect(t, `seed ${seed}: taken at`).toBeLessThan(290 * 20);
      }
      // The walk does not pass the lane head: the cue that says "they are out of the yard and walking" must not fire on an abduction.
      expect(r.triggers.has('kr4_taken_walking'), `seed ${seed}: lane head`).toBe(false);
    }
  });
  it('the harness gate that reads the count: it names a seed that evacuated anyone and a seed with no reading, and only for this mission', () => {
    expect(ZERO_EVACUATION.has(ID)).toBe(true);
    // Literals: three seeds, one of which counted a person out and one of which never reported.
    expect(zeroEvacuationMisses(ID, [1, 2, 3], new Map([[1, 0], [2, 1]]))).toEqual([2, 3]);
    expect(zeroEvacuationMisses(ID, [1, 2], new Map([[1, 0], [2, 0]]))).toEqual([]);
    expect(zeroEvacuationMisses('khan_rafid_3_clearance', [1], new Map([[1, 4]]))).toEqual([]);
  });
  it('the counter can see a rescue: the winning plan evacuates both, by hand, and is not led away', { timeout: 60_000 }, () => {
    const r = play(kr4Plan, 424242, 'victory');
    expect(r.evacuated).toHaveLength(2);
    expect(r.removed).toEqual([]);
    expect(r.triggers.has('kr4_taken_walking')).toBe(true);
  });
});

describe('the guards', () => {
  /** Runs the mission with `mission`'s triggers as given, one rifle squad ordered to the edge of the windows' reach at t=0, and returns
   *  how many of the two block guards are out of the building 60 s after the first shot, and whether the first shot came. */
  function afterTheFirstShot(mission: MissionJson): { shot: boolean; out: number; killed: boolean } {
    const { sim, context } = missionStage(ID);
    const rt = new MissionRuntime(sim, mission, context({}));
    rt.start();
    const st = sim.state;
    const guards: number[] = [];
    for (let i = 0; i < sim.entityCount; i++) {
      if (st.side[i] === 1 && Math.hypot(st.posX[i] / 65536 - 23.5, st.posY[i] / 65536 - 7.5) <= 2) guards.push(i);
    }
    expect(guards).toHaveLength(2);
    const squads: number[] = [];
    for (let i = 0; i < sim.entityCount; i++) if (st.side[i] === 0 && sim.unitTypes[st.typeIdx[i]].id === 'inf_squad') squads.push(i);
    sim.queueCommand({ kind: 'move', ids: squads, x: fx.from(23.8), y: fx.from(16.0) });
    // Everyone but the guards is taken off the map, so the only thing standing between the squads and the guards is the building.
    for (let i = 0; i < sim.entityCount; i++) if (st.side[i] === 1 && !guards.includes(i)) sim.debugKill(i);
    let shotAt = -1;
    for (let t = 0; t < 140 * 20; t++) {
      for (const me of rt.step(sim.tick())) if (me.kind === 'trigger' && me.id === 'kr4_street_wakes' && shotAt < 0) shotAt = t;
      if (shotAt >= 0 && t === shotAt + 60 * 20) break;
    }
    const out = guards.filter((g) => st.alive[g] === 1 && st.garrisonedIn[g] < 0).length;
    return { shot: shotAt >= 0, out, killed: guards.every((g) => st.alive[g] === 0) };
  }
  it('with the trigger, the first shot brings both guards out of the block within 60 s', { timeout: 60_000 }, () => {
    const r = afterTheFirstShot(m);
    expect(r.shot).toBe(true);
    expect(r.out + (r.killed ? 2 : 0)).toBeGreaterThanOrEqual(1);
    expect(r.out).toBe(2);
  });
  it('without it, they never leave, though the first shot was fired: a man in a building cannot be shot at, so the primary could never complete', { timeout: 60_000 }, () => {
    const without = { ...m, triggers: m.triggers.filter((t) => t.id !== 'kr4_second_floor_comes_down') } as MissionJson;
    const r = afterTheFirstShot(without);
    expect(r.shot).toBe(true);
    expect(r.out).toBe(0);
    expect(r.killed).toBe(false);
  });
});

describe('the costs the briefing names', () => {
  /** A world with Intel for the strike (the briefing's "five identifications more" is a plan's work, not this test's), one strike at
   *  `at`, and ten seconds of play; the player's own units stay where they are. */
  function strikeAt(at: [number, number], mission: MissionJson = m): { score: number; result: string } {
    const { sim, context } = missionStage(ID);
    const rich = { ...mission, resources: { ...(mission.resources ?? {}), intel_start: 400 } } as MissionJson;
    const rt = new MissionRuntime(sim, rich, context({}));
    rt.start();
    expect(rt.requestSupport('air_strike', fx.from(at[0]), fx.from(at[1]))).toBe(true);
    for (let t = 0; t < 10 * 20; t++) rt.step(sim.tick());
    return { score: rt.roeScore, result: rt.result };
  }
  it('one strike on the rocket team\'s house is exactly eleven of the twelve: 5 for the flagged zone, 6 for the house falling, and the shed beside it stands', () => {
    const r = strikeAt([20, 18]);
    expect(100 - r.score).toBe(11);
    expect(r.result).toBe('ongoing');
  });
  it('the reading can fail: with the shed beside the house moved to 1.6 tiles from it, the same strike costs 13 and the mission is lost on the ceiling', () => {
    const rows = mapJson.rows.map((row) => row.split(''));
    rows[21][20] = '.';
    rows[19][20] = 's';
    const altered = { ...mapJson, rows: rows.map((r) => r.join('')) };
    const saved = (maps as unknown as Record<string, unknown>)['khan_rafid_4'];
    (maps as unknown as Record<string, unknown>)['khan_rafid_4'] = altered;
    try {
      const r = strikeAt([20, 18]);
      expect(100 - r.score).toBe(13);
      expect(r.result).toBe('defeat');
    } finally {
      (maps as unknown as Record<string, unknown>)['khan_rafid_4'] = saved;
    }
  });
  it('a mortar bought first and sent into the lower souk shells the identified house on its own initiative, and crosses the ceiling', { timeout: 60_000 }, () => {
    const mortar: Plan = (sim, rt, ids, at) => {
      at(0, () => void rt.requestBuild('mortar_team'));
      for (let s = 20; s < 140; s += 5) at(s, () => sim.queueCommand({ kind: 'move', ids: ids('mortar_team'), x: fx.from(23), y: fx.from(36) }));
      at(0, () => sim.queueCommand({ kind: 'move', ids: ids('sniper_team'), x: fx.from(22), y: fx.from(28) }));
      at(0, () => sim.queueCommand({ kind: 'move', ids: ids('inf_squad'), x: fx.from(21), y: fx.from(30) }));
    };
    const r = play(mortar, 424242, 'defeat');
    expect(r.result).toBe('defeat');
    expect(r.cause).toBe('objective:keep_the_neighbours');
    // Three shots into `houses_w` at 5 each, a 10 s cooldown apart: lost by 140 s (2.3 min), well before the 150 s wave and the 230 s hour.
    expect(r.minutes).toBeLessThan(2.7);
    expect(r.evacuated).toEqual([]);
  });
});
