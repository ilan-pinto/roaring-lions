// Jurf Nadi I and II: the residents (GH-1438, docs/campaign/jurf_nadi/level-script.md sections 5, 6 and 10; civilian-drama D18).
//
// I places thirty people, two crowds of twelve that walk to a muster when a ground soldier is within four tiles, and six more in a
// pen by the north lane that a cell of two walks away at 120 s (`abduct`, its first shipped use). II places twenty-four in one group.
// What this pins is the shape that keeps a player who gives no orders from collecting anyone, and the drama that is the point of I:
//
//   - the data: the counts, the groups, the one `withdraw_to` a group, the `abduct` at 120 s to a point inside its exit zone;
//   - the ground: no muster in an `evacuate_before` zone, and after `start()` (the assembly layout applied) every ground side-0 body
//     is more than 4.5 tiles from every person and every muster (E13, tools/validate_force_to_gate.mjs);
//   - the control: a no-orders run banks nobody on eight seeds and loses on `residents_out` / `residents_through` at 300 s
//     (`playtest.ts`'s `passiveAcrossSeeds` reads only the outcome name, so this is where the zero is held);
//   - the taking: the six are removed at about 150 s with nobody near; a unit of ours among them before 120 s takes none, one that
//     arrives after the walk has started does not (the escort's walk is paced to the captives and lasts about 30 s).
import { describe, expect, it } from 'vitest';
import { maps, missions } from '@lions/data/content';
import { MissionRuntime, type MissionJson } from '@lions/sim';
import { run, setSweep, tapMissionEvents, type Plan } from './backtest/playtest-run';
import { controlPlan } from './backtest/passive-plans';
import { M } from './backtest/plans/jurf_nadi_util';
import { missionStage } from './mission-harness';

type Pt = [number, number];
type MissionShape = MissionJson & {
  civilians: { refuge: string; groups: { unit: string; count: number; at: Pt; group?: string }[] };
  triggers: { id: string; on: { kind: string; value?: number; zone?: string }; do: { kind: string; group?: string; to?: string; captives?: string; zone?: string }; label?: string }[];
  objectives: { id: string; type: string; count?: number; seconds?: number; primary: boolean; group?: string; counts_rescued?: boolean; target?: string }[];
  enemy: { garrison: { group?: string; count?: number; fires_on_civilians?: boolean }[] };
};
const get = (id: string): MissionShape => (missions as Record<string, unknown>)[id] as MissionShape;
const mapOf = (id: string) => (maps as unknown as Record<string, { markers: Record<string, Pt>; zones: Record<string, [number, number, number, number]> }>)[get(id).map.file];
const inZone = (z: readonly number[], x: number, y: number): boolean => x >= z[0] && x < z[0] + z[2] && y >= z[1] && y < z[1] + z[3];

const I = 'jurf_nadi_1_recon';
const II = 'jurf_nadi_2_foothold';
const MUSTER_CLEARANCE = 4.5; // the shepherd's four tiles plus half a tile

describe('the data', () => {
  it('I places thirty people in three groups: two crowds of twelve and the six in the north pen', () => {
    const g = get(I).civilians.groups;
    expect(g.reduce((n, x) => n + x.count, 0)).toBe(30);
    expect(g.map((x) => [x.group, x.count])).toEqual([['lane_families', 12], ['south_families', 12], ['north_families', 6]]);
  });
  it('II places twenty-four people in one group, so one trigger and one label gather them (four triggers would print four labels in a second)', () => {
    const g = get(II).civilians.groups;
    expect(g.reduce((n, x) => n + x.count, 0)).toBe(24);
    expect(new Set(g.map((x) => x.group))).toEqual(new Set(['lane_families']));
    expect(get(II).triggers.filter((t) => t.do.kind === 'withdraw_to' && t.do.group === 'lane_families')).toHaveLength(1);
  });
  it('the counts and clocks: fourteen of thirty in I (the six scoped to four, secondary), fourteen of twenty-four in II counting the aid post (counts_rescued), all at 300 s', () => {
    const o1 = get(I).objectives;
    expect(o1.filter((o) => o.type === 'evacuate_before').map((o) => [o.id, o.count, o.seconds, o.primary, o.group ?? null])).toEqual([
      ['residents_out', 14, 300, true, null],
      ['the_north_families', 4, 300, false, 'north_families'],
    ]);
    const o2 = get(II).objectives.find((o) => o.id === 'residents_through');
    expect([o2?.type, o2?.count, o2?.seconds, o2?.primary, o2?.counts_rescued]).toEqual(['evacuate_before', 14, 300, true, true]);
  });
  it('the taking: one abduct, at 120 s, by a group of two, of the north six, to a point inside the exit zone it names', () => {
    const t = get(I).triggers.filter((x) => x.do.kind === 'abduct');
    expect(t).toHaveLength(1);
    expect([t[0].on.kind, t[0].on.value, t[0].do.group, t[0].do.captives, t[0].do.zone]).toEqual(['timer_s', 120, 'jn_takers', 'north_families', 'west_exit']);
    expect(get(I).enemy.garrison.filter((p) => p.group === 'jn_takers').reduce((n, p) => n + (p.count ?? 1), 0)).toBe(2);
    const mk = mapOf(I).markers[t[0].do.to as string];
    expect(inZone(mapOf(I).zones.west_exit, mk[0], mk[1])).toBe(true);
  });
  it('no placement of any Jurf Nadi mission carries fires_on_civilians (D18; the validator forbids it on the player and civilian sides only)', () => {
    for (const id of [I, II, 'jurf_nadi_3_clearance', 'jurf_nadi_4_subterranean']) {
      for (const p of get(id).enemy.garrison) expect(p.fires_on_civilians, id).toBeUndefined();
    }
  });
});

describe('the ground', () => {
  it('no muster lies in an evacuate_before zone, and each is where the design put it', () => {
    const map = mapOf(I);
    const refuge = map.zones.order_route;
    for (const [mission, names] of [[I, ['muster_north', 'muster_south']], [II, ['lane_muster']]] as const) {
      for (const n of names) {
        const mk = mapOf(mission).markers[n];
        expect(inZone(refuge, mk[0], mk[1]), `${mission} ${n}`).toBe(false);
      }
    }
    expect([mapOf(I).markers.muster_north, mapOf(I).markers.muster_south, mapOf(II).markers.lane_muster]).toEqual([[33, 12], [33, 26], [19, 18]]);
    // The refuge itself is inside its own zone (a point outside it would never bank anyone).
    expect(inZone(refuge, ...(mapOf(I).markers.order_point as Pt))).toBe(true);
  });
  it.each([[I, 7, 30], [II, 9, 24]] as const)('%s: after start() every civilian body and muster stands more than 4.5 tiles from every ground side-0 body', (id, bodies, people) => {
    const { mission, sim, context } = missionStage(id);
    new MissionRuntime(sim, mission, context({})).start();
    const st = sim.state;
    const force: Pt[] = [];
    const civ: Pt[] = [];
    for (let i = 0; i < sim.entityCount; i++) {
      if (st.alive[i] !== 1) continue;
      const p: Pt = [st.posX[i] / 65536, st.posY[i] / 65536];
      if (st.side[i] === 0 && !sim.unitTypes[st.typeIdx[i]].isAir) force.push(p);
      if (st.side[i] === 2 && st.tunnelIn[i] < 0) civ.push(p);
    }
    const residents = new Set(get(id).civilians.groups.map((g) => g.group));
    const musters = get(id)
      .triggers.filter((t) => t.do.kind === 'withdraw_to' && residents.has(t.do.group))
      .map((t) => mapOf(id).markers[t.do.to as string])
      .map((p) => [p[0] + 0.5, p[1] + 0.5] as Pt);
    expect(force.length).toBe(bodies);
    expect(civ.length).toBe(people);
    let nearest = Infinity;
    for (const f of force) for (const p of [...civ, ...musters]) nearest = Math.min(nearest, Math.hypot(f[0] - p[0], f[1] - p[1]));
    expect(nearest).toBeGreaterThan(MUSTER_CLEARANCE);
  });
});

/** One run with `plan`: every `evacuated` and every side-2 `removed` event, by tick, and how it ended. */
function play(id: string, plan: Plan, seed: number, expectResult: 'victory' | 'defeat'): { evacuated: number[]; taken: number[]; cause: string | undefined; result: string; status: Map<string, string> } {
  const evacuated: number[] = [];
  const taken: number[] = [];
  const status = new Map<string, string>();
  const measured = { result: 'ongoing', stars: 0, roeScore: 0, credits: 0 } as NonNullable<Parameters<typeof run>[10]>;
  const code = process.exitCode;
  try {
    setSweep(seed, true);
    tapMissionEvents((evs) => {
      for (const e of evs) {
        if (e.kind === 'evacuated') evacuated.push(e.tick);
        if (e.kind === 'removed' && e.side === 2) taken.push(e.tick);
        if (e.kind === 'objective') status.set(e.id, e.status);
      }
    });
    run(id as keyof typeof missions, plan, {}, expectResult, `${id} (jn_civilians test, seed ${seed})`, 0, undefined, new Set(), undefined, undefined, measured);
  } finally {
    tapMissionEvents(undefined);
    setSweep(undefined, false);
    process.exitCode = code;
  }
  return { evacuated, taken, cause: measured.cause, result: measured.result, status };
}

describe('the control', () => {
  const SEEDS = [424242, 1, 2, 3, 4, 5, 6, 7];
  it('a player who gives no orders banks nobody in I, on eight seeds, loses on residents_out at 300 s and sees the six taken', { timeout: 120_000 }, () => {
    for (const seed of SEEDS) {
      const r = play(I, controlPlan('none'), seed, 'defeat');
      expect(r.evacuated, `seed ${seed}: evacuated events`).toEqual([]);
      expect(r.result, `seed ${seed}`).toBe('defeat');
      expect(r.cause, `seed ${seed}`).toBe('objective:residents_out');
      expect(r.status.get('residents_out'), `seed ${seed}`).toBe('failed');
      // The six: gone between 154 s and 157 s on every seed (150 to 153 s before GH-3293: they have bodies now, and walk behind one another), none before the escort set off at 120 s.
      expect(r.taken, `seed ${seed}: taken`).toHaveLength(6);
      for (const t of r.taken) expect(t, `seed ${seed}`).toBeGreaterThanOrEqual(150 * 20);
      for (const t of r.taken) expect(t, `seed ${seed}`).toBeLessThanOrEqual(158 * 20);
    }
  });
  it('a player who gives no orders banks nobody in II, on eight seeds, and loses on residents_through at 300 s', { timeout: 120_000 }, () => {
    for (const seed of SEEDS) {
      const r = play(II, controlPlan('none'), seed, 'defeat');
      expect(r.evacuated, `seed ${seed}: evacuated events`).toEqual([]);
      expect(r.result, `seed ${seed}`).toBe('defeat');
      expect(r.cause, `seed ${seed}`).toBe('objective:residents_through');
    }
  });
});

describe('the taking', () => {
  /** The UGV by the east ground and the road's north end (out of every belt's sight) to the middle of the pen, arriving about `lead` seconds after `from`. */
  const ugvTo = (from: number): Plan => (sim, _rt, ids, at) => {
    const ugv = ids('ugv_recon_dog');
    for (const [dt, x, y] of [[0, 43, 17], [17, 35, 11.5], [24, 27.5, 4.5], [40, 36.5, 12.5]] as const)
      at(from + dt, () => sim.queueCommand({ kind: 'move', ids: ugv, ...M(x, y) }));
  };
  it('a UGV among the six before the walk starts saves all six: nobody is taken, and the four-of-six objective is met', { timeout: 60_000 }, () => {
    const r = play(I, ugvTo(0), 424242, 'defeat');
    expect(r.taken).toEqual([]);
    expect(r.status.get('the_north_families')).toBe('complete');
  });
  it('the same UGV sent a hundred seconds later is too late: the six are taken and the objective fails', { timeout: 60_000 }, () => {
    const r = play(I, ugvTo(100), 424242, 'defeat');
    expect(r.taken).toHaveLength(6);
    expect(r.status.get('the_north_families')).toBe('failed');
  });
});
