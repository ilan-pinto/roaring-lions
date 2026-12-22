// Jurf Nadi: the drama of the four missions, as numbers (GH-1438, docs/campaign/jurf_nadi/level-script.md section 10, the doctrine pins JN-A1 to A18).
//
// Literals, written by hand from the level script's own runs and never read back off the code under test.
//
//   - the carried tags: what I marks (four cells, the crew, a belt on each road, the fence watch) is what II, III and IV spawn
//     identified, and nothing is marked that I cannot see; a ledger holding a tag makes the placements carrying it identified at tick 0;
//   - III's lane: four occupied houses, three belted doors, a house a demolition squad levels costs 6 Conduct against a ceiling of 10,
//     so one is survivable and two are not; the flags are the lane and the south blocks and never the quarter the workshop stands in;
//   - the chiefs: III's charge chief and IV's complex commander are ONE body each, in a group of their own, who walk for an exit at 40%
//     of the enemy's count (11 and 14, five of IV's buried) and are removed there, which fails the objective that names them;
//   - IV: five routes, all dug, every mouth in the zone the objective counts; sixteen works in the yard, the eight hesco tiles one
//     order each; the waves never put a body past the fence.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { maps, missions } from '@lions/data/content';
import type { LedgerData } from '@lions/sim';
import { makeWorld, ROOT } from './walk_world';
import { authoredEntityCount } from '../validate_entity_budget.mjs';

type Pt = [number, number];
interface Placement { unit: string; count?: number; at: Pt; stance?: { kind: string; tiles?: number; building?: Pt }; tag?: string; group?: string; in_tunnel?: string; fires_on_civilians?: boolean }
interface Mission {
  id: string;
  target_minutes: number;
  time_limit_s: number;
  map: { file: string };
  ledger: { requires: string[]; produces: string[] };
  starting_force: Placement[];
  structures?: { type: string; at: Pt; size: Pt; owner?: number }[];
  objectives: { id: string; type: string; primary: boolean; target?: string; threshold?: number; carries?: boolean; by_order?: boolean; seconds?: number }[];
  roe: { flagged_zones: string[]; fail_below: number };
  enemy: { garrison: Placement[]; waves?: { at_seconds: number; to: string; units: { unit: string; count: number; from: string }[] }[] };
  triggers: { id: string; on: { kind: string; value?: number; group?: string; zone?: string }; do: { kind: string; group?: string; to?: string }; label?: string }[];
}
const mission = (id: string): Mission => (missions as unknown as Record<string, Mission>)[id];
const mapJson = (id: string) => (maps as unknown as Record<string, { rows: string[]; markers: Record<string, Pt>; zones: Record<string, [number, number, number, number]>; tunnels?: { id: string; mouth: Pt; waypoints: Pt[]; vent: Pt; pre_dug?: boolean }[] }>)[mission(id).map.file];
const structures = JSON.parse(readFileSync(join(ROOT, 'data/structures.json'), 'utf8')).types as Record<string, { roe_penalty: number; low_profile?: boolean; owner?: number }>;
const inZone = (z: readonly number[], x: number, y: number): boolean => x >= z[0] && x < z[0] + z[2] && y >= z[1] && y < z[1] + z[3];
const bodies = (ps: Placement[]): number => ps.reduce((n, p) => n + (p.count ?? 1), 0);

const I = 'jurf_nadi_1_recon';
const II = 'jurf_nadi_2_foothold';
const III = 'jurf_nadi_3_clearance';
const IV = 'jurf_nadi_4_subterranean';
const ALL = [I, II, III, IV];

describe('the ledger contract and the clocks', () => {
  it('each mission requires and produces what the design says (I: R, R M C X I E P; II: R I, R M C X E P; III: R I, R M C X P; IV: R I, R M C X I P)', () => {
    const R = 'roster.surviving_units';
    const I_ = 'intel.marked_positions';
    // GH-18 B2: every campaign mission produces `prisoners.taken` (P), appended last.
    const P = 'prisoners.taken';
    const base = [R, 'roe.mission_ratings', 'campaign.completed_missions', 'campaign.mission_results'];
    expect(mission(I).ledger).toEqual({ requires: [R], produces: [...base, I_, 'civ.settlements_evacuated', P] });
    expect(mission(II).ledger).toEqual({ requires: [R, I_], produces: [...base, 'civ.settlements_evacuated', P] });
    expect(mission(III).ledger).toEqual({ requires: [R, I_], produces: [...base, P] });
    expect(mission(IV).ledger).toEqual({ requires: [R, I_], produces: [...base, I_, P] });
  });
  it('target 6, 7, 7, 7 minutes and a limit of exactly twice that (JN-A13): 720, 840, 840, 840', () => {
    expect(ALL.map((id) => [mission(id).target_minutes, mission(id).time_limit_s])).toEqual([[6, 720], [7, 840], [7, 840], [7, 840]]);
  });
  it('the authored entity budget (JN-A14): 48, 48, 27 and 30 bodies (force, residents, garrison, waves and spawned cells), against a limit of 160', () => {
    expect(ALL.map((id) => authoredEntityCount(mission(id)).total)).toEqual([48, 48, 27, 30]);
    for (const id of ALL) expect(authoredEntityCount(mission(id)).total, id).toBeLessThanOrEqual(160);
  });
});

describe('the carried tags (I to II, III and IV)', () => {
  const tagsOf = (id: string): Set<string> => new Set([...mission(id).enemy.garrison, ...mission(id).starting_force].flatMap((p) => (p.tag === undefined ? [] : [p.tag])));
  const spawned = (id: string): Set<string> =>
    new Set(
      mission(id).triggers.flatMap((t) => ((t as unknown as { do: { units?: { tag?: string }[] } }).do.units ?? []).flatMap((u) => (u.tag === undefined ? [] : [u.tag]))),
    );

  it('I marks five tags: the four cells, the crew, a belt on the road, a belt in the lane and the fence watch', () => {
    expect([...tagsOf(I)].sort()).toEqual(['jn_belt_lane', 'jn_belt_road', 'jn_cells', 'jn_fence_watch', 'jn_rigging_crew']);
    expect(bodies(mission(I).enemy.garrison.filter((p) => p.tag === 'jn_cells'))).toBe(4);
  });
  it('the only carrying secondary is I\'s crew; the cells are I\'s primary, so a won I marks them on every path; II, III and IV carry nothing and cap at two stars', () => {
    const carrying = ALL.flatMap((id) => mission(id).objectives.filter((o) => o.carries === true).map((o) => `${id}:${o.id}`));
    expect(carrying).toEqual([`${I}:find_the_crew`]);
    expect(mission(I).objectives.find((o) => o.id === 'find_the_cells')).toMatchObject({ type: 'locate', primary: true, target: 'jn_cells' });
  });
  it('what II, III and IV expect marked is what I can mark, and what they add is new and not carried', () => {
    const marked = tagsOf(I);
    expect([...spawned(II)].every((t) => marked.has(t))).toBe(true); // the infiltrators are I's cells
    expect([...spawned(II)]).toEqual(['jn_cells']);
    expect([...tagsOf(II)].sort()).toEqual(['jn_belt_road', 'jn_orchard_atgm', 'jn_orchard_mortar']);
    expect([...tagsOf(III)].sort()).toEqual(['jn_belt_lane', 'jn_cells', 'jn_charge_chief', 'jn_rigging_crew']);
    expect([...tagsOf(IV)].sort()).toEqual(['jn_complex_commander', 'jn_fence_watch']);
    for (const t of ['jn_orchard_atgm', 'jn_orchard_mortar', 'jn_charge_chief', 'jn_complex_commander']) expect(marked.has(t), t).toBe(false);
  });
  it('a ledger that holds a tag makes III\'s three lane belts identified at tick 0, and a bare ledger leaves them hidden', () => {
    const idsWithTag = (w: ReturnType<typeof makeWorld>, unit: string, tag: string): number[] => {
      const placed = mission(III).enemy.garrison.filter((p) => p.tag === tag && p.unit === unit);
      const out: number[] = [];
      for (let i = 0; i < w.sim.entityCount; i++) {
        if (w.sim.state.side[i] !== 1) continue;
        const x = Number(w.sim.state.posX[i]) / 65536;
        const y = Number(w.sim.state.posY[i]) / 65536;
        if (w.nameOf.get(w.sim.state.typeIdx[i]) === unit && placed.some((p) => Math.hypot(p.at[0] - x, p.at[1] - y) < 0.6)) out.push(i);
      }
      return out;
    };
    const marked: LedgerData = { 'intel.marked_positions': ['jn_belt_lane'] };
    const w1 = makeWorld(III, { ledger: marked });
    const w0 = makeWorld(III);
    const belts1 = idsWithTag(w1, 'charge_squad', 'jn_belt_lane');
    const belts0 = idsWithTag(w0, 'charge_squad', 'jn_belt_lane');
    expect(belts1).toHaveLength(3);
    expect(belts0).toHaveLength(3);
    for (const b of belts1) expect(w1.sim.contactLevel(0, b), `belt ${b} with the tag`).toBe(2);
    for (const b of belts0) expect(w0.sim.contactLevel(0, b), `belt ${b} without it`).toBe(0);
  });
});

describe('III: the rigged lane', () => {
  it('four houses on the lane are garrisoned (the houses at (9,19), (15,19), (18,23), (24,23)) and three doors carry a belt at ambush 2', () => {
    const g = mission(III).enemy.garrison;
    const lane = g.filter((p) => p.group === 'lane');
    expect(lane.map((p) => p.stance?.building)).toEqual([[9, 19], [15, 19], [18, 23], [24, 23]]);
    for (const p of lane) {
      const [x, y] = p.stance?.building as Pt;
      expect(mapJson(III).rows[y][x], `a house at ${x},${y}`).toBe('h');
    }
    const belts = g.filter((p) => p.tag === 'jn_belt_lane');
    expect(belts.map((p) => [p.unit, p.stance?.kind, p.stance?.tiles])).toEqual([['charge_squad', 'ambush', 2], ['charge_squad', 'ambush', 2], ['charge_squad', 'ambush', 2]]);
  });
  it('a house costs 6 Conduct and the ceiling is 10: one is survivable, a second is not', () => {
    const house = structures.house.roe_penalty;
    const ceiling = mission(III).objectives.find((o) => o.id === 'keep_the_lane')?.threshold;
    expect([house, ceiling]).toEqual([6, 10]);
    expect(house).toBeLessThanOrEqual(10);
    expect(2 * house).toBeGreaterThan(10);
  });
  it('the flags are the lane and the south blocks, not the quarter the workshop stands in (a demolisher\'s near misses spent the ceiling on 8 of 8 seeds when it was)', () => {
    const flagged = mission(III).roe.flagged_zones;
    expect(flagged).toEqual(['main_lane', 'south_blocks']);
    const raze = mapJson(III).zones.jn_workshop;
    const overlaps = (a: readonly number[], b: readonly number[]): boolean => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
    for (const z of flagged) expect(overlaps(mapJson(III).zones[z], raze), z).toBe(false);
    expect(overlaps(mapJson(III).zones.camp_quarter, raze)).toBe(true); // the reading this replaces
  });
  it('two demolition squads halted beside two lane houses level them: -6, then -12 and keep_the_lane fails (the bait is real)', () => {
    const w = makeWorld(III);
    const { sim, runtime } = w;
    const isUnit = (i: number, u: string): boolean => w.nameOf.get(sim.state.typeIdx[i]) === u;
    // Isolate the mechanic: the lane's cells and doors cannot answer, so the only thing that can cost Conduct is the squads' own charges.
    for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 1 && (isUnit(i, 'charge_squad') || isUnit(i, 'militia_cell'))) sim.debugKill(i);
    const squads: number[] = [];
    for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 0 && isUnit(i, 'demo_squad')) squads.push(i);
    expect(squads).toHaveLength(2);
    const beside: Pt[] = [[11.5, 21.5], [14.5, 21.5]]; // the lane, a tile from the fronts of the houses at (9,19) and (15,19)
    squads.forEach((s, k) => {
      sim.state.posX[s] = Math.round(beside[k][0] * 65536);
      sim.state.posY[s] = Math.round(beside[k][1] * 65536);
    });
    const penalties: { tick: number; score: number; reason: string }[] = [];
    let failedAt = -1;
    for (let t = 0; t < 20 * 150 && failedAt < 0; t++) {
      for (const e of runtime.step(sim.tick())) {
        if (e.kind === 'roe') penalties.push({ tick: e.tick, score: e.score, reason: e.reason });
        if (e.kind === 'objective' && e.id === 'keep_the_lane' && e.status === 'failed') failedAt = e.tick;
      }
    }
    expect(penalties.map((p) => p.score)).toContain(94);
    expect(penalties.map((p) => p.score)).toContain(88);
    expect(penalties.filter((p) => /House destroyed/i.test(p.reason)).map((p) => p.score).slice(0, 2)).toEqual([94, 88]);
    expect(failedAt).toBeGreaterThan(0);
    expect(failedAt / 20).toBeLessThan(120);
  });
});

describe('the two chiefs (III: the charge chief, IV: the complex commander)', () => {
  it('each is one body in a group of his own, tagged, and the other cell of IV\'s command block is a group of its own (JN-A15)', () => {
    const chief = mission(III).enemy.garrison.filter((p) => p.group === 'chief');
    expect(chief).toHaveLength(1);
    expect([bodies(chief), chief[0].tag, chief[0].at]).toEqual([1, 'jn_charge_chief', [12.5, 7.5]]);
    const cmd = mission(IV).enemy.garrison.filter((p) => p.group === 'commander');
    const guard = mission(IV).enemy.garrison.filter((p) => p.group === 'post_guard');
    expect([bodies(cmd), cmd[0].tag, bodies(guard)]).toEqual([1, 'jn_complex_commander', 1]);
    expect(cmd[0].stance?.building).toEqual(guard[0].stance?.building); // the same block, so a `remove` of the group takes only him
  });
  it('the chief does not stand in the income zone he would otherwise hold from the first tick (JN-A16): (12.5, 7.5) is outside north_lane', () => {
    expect(inZone(mapJson(III).zones.north_lane, 12.5, 7.5)).toBe(false);
    expect(inZone(mapJson(III).zones.north_lane, 12.5, 6.5)).toBe(true); // the design's first reading
  });
  it('each walks for an exit at 40% and is removed in it; the denominators are the bodies the enemy starts with (JN-A11): I 11, II 7, III 11, IV 14 (five buried)', () => {
    expect(ALL.map((id) => bodies(mission(id).enemy.garrison))).toEqual([11, 7, 11, 14]);
    expect(bodies(mission(IV).enemy.garrison.filter((p) => p.in_tunnel !== undefined))).toBe(5);
    for (const [id, grp, gate, exit] of [[III, 'chief', 'jn3_chief_runs', 'jn3_chief_gone'], [IV, 'commander', 'jn4_commander_runs', 'jn4_commander_gone']] as const) {
      const run = mission(id).triggers.find((t) => t.id === gate);
      expect([run?.on.kind, run?.on.value, run?.do.kind, run?.do.group]).toEqual(['casualties_pct', 40, 'withdraw_to', grp]);
      const gone = mission(id).triggers.find((t) => t.id === exit);
      expect([gone?.on.kind, gone?.on.group, gone?.do.kind, gone?.do.group, gone?.label]).toEqual(['group_in_zone', grp, 'remove', grp, undefined]);
    }
  });
  it('III: five of the eleven dead and the chief walks west, is removed in the exit zone, and the objective that names him fails', () => {
    const w = makeWorld(III);
    const { sim, runtime } = w;
    const foes: number[] = [];
    for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 1) foes.push(i);
    expect(foes).toHaveLength(11);
    const chief = foes.find((i) => Math.hypot(Number(sim.state.posX[i]) / 65536 - 12.5, Number(sim.state.posY[i]) / 65536 - 7.5) < 0.6) as number;
    const others = foes.filter((i) => i !== chief);
    for (const k of others.slice(0, 4)) sim.debugKill(k);
    let status = '';
    let goneAt = -1;
    const step = (ticks: number): void => {
      for (let t = 0; t < ticks; t++)
        for (const e of runtime.step(sim.tick())) {
          if (e.kind === 'objective' && e.id === 'the_charge_chief') status = e.status;
          if (e.kind === 'removed' && e.entity === chief) goneAt = e.tick;
        }
    };
    step(20 * 20); // four dead: below 40% of 11 (4.4), nothing moves
    expect([status, goneAt]).toEqual(['', -1]);
    expect(sim.state.alive[chief]).toBe(1);
    sim.debugKill(others[4]); // the fifth: 45%
    step(20 * 40);
    expect(goneAt).toBeGreaterThan(0);
    expect(status).toBe('failed');
  });
});

describe('IV: the complex and the fence', () => {
  it('five routes, every one dug, and every mouth lies in the zone the collapse counts', () => {
    const t = mapJson(IV).tunnels ?? [];
    expect(t.map((r) => r.id)).toEqual(['jn4_a', 'jn4_b', 'jn4_c', 'jn4_d', 'jn4_e']);
    for (const r of t) {
      expect(r.pre_dug, r.id).toBe(true);
      expect(inZone(mapJson(IV).zones.fence_routes, r.mouth[0], r.mouth[1]), r.id).toBe(true);
      for (const p of [r.mouth, ...r.waypoints, r.vent]) expect(mapJson(IV).rows[p[1]][p[0]], `${r.id} ${p}`).toMatch(/[.1-3rf]/);
    }
    expect(bodies(mission(IV).enemy.garrison.filter((p) => p.in_tunnel === 'jn4_e'))).toBe(0); // the decoy: an empty route still counts
  });
  it('the yard holds sixteen works, all the enemy\'s, none protected; the eight hesco tiles are low and so the raze is by order (JN-A2)', () => {
    const m = mission(IV);
    const raze = m.objectives.find((o) => o.type === 'raze');
    expect([raze?.target, raze?.by_order]).toEqual(['complex_yard', true]);
    const yard = mapJson(IV).zones.complex_yard;
    const inYard = (m.structures ?? []).filter((s) => s.type !== 'camp' && inZone(yard, s.at[0], s.at[1]));
    const tiles = inYard.reduce((n, s) => n + (structures[s.type].low_profile === true ? s.size[0] * s.size[1] : 1), 0);
    expect(tiles).toBe(16);
    for (const s of inYard) {
      expect(structures[s.type].roe_penalty, s.type).toBeLessThan(20);
      expect((s.owner ?? structures[s.type].owner), s.type).toBe(1);
    }
    expect(inYard.filter((s) => structures[s.type].low_profile === true).reduce((n, s) => n + s.size[0] * s.size[1], 0)).toBe(8);
  });
  it('the waves enter at the fence track\'s north end in rows of at most two, so no body is placed east of the fence (JN-A9)', () => {
    const waves = mission(IV).enemy.waves ?? [];
    expect(waves.map((w) => [w.at_seconds, w.units.map((u) => u.count)])).toEqual([[150, [2, 1]], [270, [1]]]);
    const spawn = mapJson(IV).markers.fence_north_point;
    // A row of n bodies lands 1.25 tiles apart eastward from the marker: the last is at x + 1.25 (n - 1); the fence is column 46.
    for (const w of waves) for (const u of w.units) expect(spawn[0] + 0.5 + 1.25 * (u.count - 1), `${w.at_seconds} ${u.unit}`).toBeLessThan(46);
    expect(spawn[0] + 0.5 + 1.25 * 2).toBeGreaterThanOrEqual(46); // a row of three would have crossed it
  });
  it('no house or shanty within two tiles of the workshop (III) or the yard (IV) (JN-A1)', () => {
    const near = (id: string, zone: string): string[] => {
      const z = mapJson(id).zones[zone];
      const out: string[] = [];
      mapJson(id).rows.forEach((row, y) => [...row].forEach((c, x) => {
        if (c !== 'h' && c !== 's') return;
        const dx = Math.max(z[0] - (x + 1), x - (z[0] + z[2] - 1), 0);
        const dy = Math.max(z[1] - (y + 1), y - (z[1] + z[3] - 1), 0);
        if (Math.hypot(dx, dy) < 2) out.push(`${c}@${x},${y}`);
      }));
      return out;
    };
    expect(near(III, 'jn_workshop')).toEqual([]);
    expect(near(IV, 'complex_yard')).toEqual([]);
  });
  it('the north lane\'s centre line (row 5, x 0 to 29) is at least 2 tiles from every house tile edge (JN-A3: 2.5 at the nearest)', () => {
    let nearest = Infinity;
    mapJson(III).rows.forEach((row, y) => [...row].forEach((c, x) => {
      if (c !== 'h' || x > 31) return;
      for (let cx = 0; cx <= 29; cx++) {
        const dx = Math.max(x - (cx + 0.5), cx + 0.5 - (x + 1), 0);
        const dy = Math.max(y - 5.5, 5.5 - (y + 1), 0);
        nearest = Math.min(nearest, Math.hypot(dx, dy));
      }
    }));
    expect(nearest).toBeGreaterThanOrEqual(2);
    expect(nearest).toBeLessThan(3);
  });
});
