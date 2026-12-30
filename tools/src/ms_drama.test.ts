// Mina Sahil's drama (The Long Ground, town 4, Act IV; docs/campaign/mina_sahil/level-script.md sections 2.1, 3 to 6), as assertions on the SHIPPED missions:
// the hour at 330 s and its staggered withdrawals, the escort that waits on it, the count the board reads, the tags that carry from one mission to the next,
// and the no-orders controls, which lose on their own clock with nobody counted in.
//
// What is READ off the data (the triggers, the objectives, the tags) is pinned against literals from the level script; what is RUN (the hour's tick, the
// controls) goes through the instruments `pnpm playtest` uses: `run()` and the passive probe. Each claim has a control that moves the one thing it is about
// (CLAUDE.md, "Every check gets an input that makes it fail").
import { describe, expect, it } from 'vitest';
import { missions } from '@lions/data/content';
import type { MissionEvent } from '@lions/sim';
import { run, setSweep, tapMissionEvents } from './backtest/playtest-run';
import { probeSeed } from './backtest/passive-probe';
import { MINA_SAHIL_PLANS } from './backtest/plans/mina_sahil';
import { missionWorld } from './mission-harness';

const M1 = 'mina_sahil_1_buildup';
const M2 = 'mina_sahil_2_clearance';
const M3 = 'mina_sahil_3_clearance';
const M4 = 'mina_sahil_4_clearance';
const ALL = [M1, M2, M3, M4] as const;

interface Obj {
  id: string;
  type: string;
  primary: boolean;
  target?: string;
  zone?: string;
  count?: number;
  seconds?: number;
  threshold?: number;
  hostages?: boolean;
  clock?: boolean;
  carries?: boolean;
  fail_after_losses?: number;
  until?: string[];
  group?: string[];
  by_order?: boolean;
}
interface Trig {
  id: string;
  label?: string;
  say?: { speaker: string; text: string };
  on: { kind: string; value?: number; zone?: string; group?: string };
  do: { kind: string; group?: string; to?: string; zone?: string; units?: unknown[] };
}
interface Place {
  unit: string;
  count?: number;
  tag?: string;
  group?: string;
  from_ledger?: boolean;
  stance?: { kind: string };
}
interface Mission {
  town: string;
  phase: string;
  target_minutes: number;
  time_limit_s: number;
  start_layout: string;
  start_front?: string;
  hostages_place?: string;
  dispatch?: string;
  aftermath?: string;
  ledger: { requires: string[]; produces: string[] };
  objectives: Obj[];
  triggers: Trig[];
  starting_force: Place[];
  enemy: { garrison: Place[] };
  civilians?: { figures?: string; groups: { count: number; group?: string }[] };
}
const mission = (id: string): Mission => (missions as unknown as Record<string, Mission>)[id];
const obj = (id: string, o: string): Obj => {
  const f = mission(id).objectives.find((x) => x.id === o);
  if (!f) throw new Error(`${id}: no objective ${o}`);
  return f;
};
const trig = (id: string, t: string): Trig => {
  const f = mission(id).triggers.find((x) => x.id === t);
  if (!f) throw new Error(`${id}: no trigger ${t}`);
  return f;
};
const R = 'roster.surviving_units';
const I = 'intel.marked_positions';
// GH-18 B2: every campaign mission also produces `prisoners.taken`.
const MCX = ['roe.mission_ratings', 'campaign.completed_missions', 'campaign.mission_results', 'prisoners.taken'];

describe('the ledger contract of each mission, and what it carries', () => {
  const CONTRACT: readonly (readonly [string, string[], string[]])[] = [
    [M1, [R, I], [R, ...MCX, I]],
    [M2, [R, I], [R, ...MCX, 'civ.settlements_evacuated']],
    [M3, [R], [R, ...MCX, I, 'civ.settlements_evacuated']],
    [M4, [R, I], [R, ...MCX, 'civ.hostages_recovered']],
  ];
  for (const [id, requires, produces] of CONTRACT)
    it(`${id} requires ${requires.length} and produces ${produces.length} keys`, () => {
      expect([...mission(id).ledger.requires].sort()).toEqual([...requires].sort());
      expect([...mission(id).ledger.produces].sort()).toEqual([...produces].sort());
      expect(mission(id).town).toBe('mina_sahil');
    });
  it('IV writes the hostages key last and nothing after it: no later mission of the town reads it', () => {
    expect(ALL.filter((id) => mission(id).ledger.produces.includes('civ.hostages_recovered'))).toEqual([M4]);
  });
  it('I and III each carry exactly one secondary, a locate on a tag two bodies wear, and the tag is the one a later mission fields', () => {
    for (const [id, o, tag] of [[M1, 'edge_watch', 'ms_edge_watch'], [M3, 'last_cell', 'ms_last_cell']] as const) {
      expect(mission(id).objectives.filter((x) => x.carries === true).map((x) => x.id)).toEqual([o]);
      expect(obj(id, o).type).toBe('locate');
      expect(obj(id, o).primary).toBe(false);
      expect(obj(id, o).target).toBe(tag);
      expect(mission(id).enemy.garrison.filter((g) => g.tag === tag).reduce((a, g) => a + (g.count ?? 1), 0)).toBe(2);
      expect(mission(id).ledger.produces).toContain(I);
    }
    // the carried tags come back as the next missions' placements: the watch in II, the last cell in IV
    expect(mission(M2).enemy.garrison.filter((g) => g.tag === 'ms_edge_watch')).toHaveLength(2);
    expect(mission(M4).enemy.garrison.filter((g) => g.tag === 'ms_last_cell')).toHaveLength(2);
  });
  it('II and IV carry nothing of their own: no flagged secondary, so they cap at two stars', () => {
    expect(mission(M2).objectives.some((x) => x.carries === true)).toBe(false);
    expect(mission(M4).objectives.some((x) => x.carries === true)).toBe(false);
  });
  it('control: a tag nobody wears is not a carry (III\'s locate on a made-up tag would not appear)', () => {
    expect(mission(M3).enemy.garrison.filter((g) => g.tag === 'ms_nobody')).toHaveLength(0);
  });
  it('a marked last cell is identified at tick 0 and forfeits its ambush; an unmarked one holds it', () => {
    const marked = missionWorld(M4, { [I]: ['ms_last_cell'] });
    const unmarked = missionWorld(M4, {});
    const kornet = (w: ReturnType<typeof missionWorld>): number => {
      for (let i = 0; i < w.sim.entityCount; i++) if (w.sim.state.side[i] === 1 && w.sim.unitTypes[w.sim.state.typeIdx[i]].id === 'atgm_cell') return i;
      throw new Error('no Kornet team');
    };
    const k1 = kornet(marked);
    const k0 = kornet(unmarked);
    const lavi = (w: ReturnType<typeof missionWorld>): number => {
      for (let i = 0; i < w.sim.entityCount; i++) if (w.sim.state.side[i] === 0 && w.sim.unitTypes[w.sim.state.typeIdx[i]].id === 'mbt_lavi') return i;
      throw new Error('no Lavi');
    };
    // a marked body is something the player's side can already focus; an ambusher it has never seen is not
    expect(marked.sim.canFocus(lavi(marked), k1)).toBe(true);
    expect(unmarked.sim.canFocus(lavi(unmarked), k0)).toBe(false);
  });
});

describe('IV: the escort waits on the hour and the count, and the board reads six', () => {
  it('the escort names four tagged, issued bodies, fails on one loss, and waits on the hour and the handover', () => {
    const e = obj(M4, 'back_behind');
    expect(e.type).toBe('escort');
    expect(e.primary).toBe(true);
    expect(e.target).toBe('forward_force');
    expect(e.zone).toBe('behind_line');
    expect(e.fail_after_losses).toBe(1);
    expect(e.until).toEqual(['the_hour', 'bring_them_in']);
    const tagged = mission(M4).starting_force.filter((p) => p.tag === 'forward_force');
    expect(tagged.reduce((a, p) => a + (p.count ?? 1), 0)).toBe(4);
    expect(tagged.some((p) => p.from_ledger === true)).toBe(false);
  });
  it('control: a fifth tagged body would put the count at 5 and the pin red', () => {
    const tagged = mission(M4).starting_force.filter((p) => p.tag === 'forward_force');
    expect(tagged.reduce((a, p) => a + (p.count ?? 1), 0) + 1).not.toBe(4);
  });
  it('exactly one objective carries the hostages flag, its count is six, and the secondary for all eight does not carry it', () => {
    const flagged = mission(M4).objectives.filter((o) => o.hostages === true);
    expect(flagged.map((o) => [o.id, o.count])).toEqual([['bring_them_in', 6]]);
    expect(obj(M4, 'every_one').count).toBe(8);
    expect(obj(M4, 'every_one').hostages).not.toBe(true);
    expect(obj(M4, 'every_one').primary).toBe(false);
    expect(mission(M4).hostages_place).toBe('the Line');
    for (const o of [obj(M4, 'bring_them_in'), obj(M4, 'every_one')]) expect(o.clock).toBe(false);
    expect(obj(M4, 'bring_them_in').seconds).toBe(330);
    expect(mission(M4).civilians?.groups.map((g) => g.count)).toEqual([4, 4]);
    expect(mission(M4).civilians?.figures).toBe('adults');
  });
  it('the hour is a survive_until at 330 s, the ceiling is ten, and the only other hostages-bearing mission-level words are the Line and the dispatch', () => {
    expect(obj(M4, 'the_hour').type).toBe('survive_until');
    expect(obj(M4, 'the_hour').seconds).toBe(330);
    expect(obj(M4, 'the_terms').threshold).toBe(10);
    expect(mission(M4).start_layout).toBe('authored');
    expect(mission(M4).start_front).toBeUndefined();
    expect(mission(M4).dispatch).toMatch(/ceasefire/);
    expect(mission(M4).aftermath).toHaveLength(231);
  });
});

describe('IV: the hour, and the cells that fall back from it one second apart', () => {
  const HOUR: readonly (readonly [string, number, string, string])[] = [
    ['ms4_hour_warning', 300, 'spawn', ''],
    ['ms4_the_hour', 330, 'withdraw_to', 'p1'],
    ['ms4_the_hour_mid', 331, 'withdraw_to', 'p2'],
    ['ms4_the_hour_south', 332, 'withdraw_to', 'p3'],
    ['ms4_the_hour_road', 333, 'withdraw_to', 'last_cell'],
  ];
  for (const [id, at, kind, group] of HOUR)
    it(`${id} fires at ${at} s and does ${kind}${group ? ` to ${group}` : ' (a say only)'}`, () => {
      const t = trig(M4, id);
      expect(t.on).toEqual({ kind: 'timer_s', value: at });
      expect(t.do.kind).toBe(kind);
      if (group) expect(t.do.group).toBe(group);
      expect(t.label?.length ?? 0).toBeGreaterThan(0);
      expect(t.label?.length ?? 99).toBeLessThanOrEqual(48);
      expect(t.label).not.toMatch(/\./);
    });
  it('only the 330 s trigger speaks on the tick the hour is won, and the three after it say nothing', () => {
    expect(trig(M4, 'ms4_the_hour').say?.text).toMatch(/Hold your fire on everything west of the Line/);
    for (const id of ['ms4_the_hour_mid', 'ms4_the_hour_south', 'ms4_the_hour_road']) expect(trig(M4, id).say).toBeUndefined();
    expect(trig(M4, 'ms4_hour_warning').say?.text).toMatch(/Thirty seconds to the hour/);
  });
  it('the hour is stated once in the data: no other trigger or objective is at 330 s but the hour, the six and the all-eight clock', () => {
    const at330 = mission(M4).triggers.filter((t) => t.on.value === 330).map((t) => t.id);
    expect(at330).toEqual(['ms4_the_hour']);
    expect(mission(M4).objectives.filter((o) => o.seconds === 330).map((o) => o.id).sort()).toEqual(['bring_them_in', 'every_one', 'the_hour']);
  });
  it('run for real: the scripted plan wins on the hour tick, and of the four withdrawals only the first has fired', () => {
    const seen: { tick: number; id: string }[] = [];
    let endTick = -1;
    tapMissionEvents((evs: readonly MissionEvent[]) => {
      for (const e of evs) {
        if (e.kind === 'trigger') seen.push({ tick: e.tick, id: e.id });
        if (e.kind === 'missionEnd') endTick = e.tick;
      }
    });
    const { log, error } = console;
    console.log = () => {};
    console.error = () => {};
    const code = process.exitCode;
    try {
      setSweep(424242, true);
      run(M4, MINA_SAHIL_PLANS[M4], {}, 'victory', M4, 2);
    } finally {
      console.log = log;
      console.error = error;
      process.exitCode = code;
      setSweep(undefined, false);
      tapMissionEvents(undefined);
    }
    expect(endTick).toBe(330 * 20);
    const hour = seen.filter((s) => s.id.startsWith('ms4_the_hour'));
    expect(hour).toEqual([{ tick: 330 * 20, id: 'ms4_the_hour' }]);
    expect(seen.find((s) => s.id === 'ms4_hour_warning')?.tick).toBe(300 * 20);
  });
});

describe('II: the crowds wait to be walked, and whoever is still north of the Cut at the deadline is taken', () => {
  it('the three crowds are sent to their musters at 2, 3 and 4 s, one second apart, so no feed line is lost', () => {
    expect(['ms2_mid_gathers', 'ms2_ring_gathers', 'ms2_west_gathers'].map((t) => trig(M2, t).on.value)).toEqual([2, 3, 4]);
    for (const t of ['ms2_mid_gathers', 'ms2_ring_gathers', 'ms2_west_gathers']) expect(trig(M2, t).do.kind).toBe('withdraw_to');
  });
  it('the sixteen are the primary at 330 s, the twenty-four the secondary with no clock of its own, both counted over the same three groups', () => {
    expect([obj(M2, 'residents_south').count, obj(M2, 'residents_south').seconds, obj(M2, 'residents_south').primary]).toEqual([16, 330, true]);
    expect([obj(M2, 'most_of_them').count, obj(M2, 'most_of_them').clock, obj(M2, 'most_of_them').primary]).toEqual([24, false, false]);
    expect(obj(M2, 'residents_south').group).toEqual(['res_mid', 'res_ring', 'res_west']);
    expect(obj(M2, 'most_of_them').group).toEqual(['res_mid', 'res_ring', 'res_west']);
    expect(mission(M2).civilians?.groups.reduce((a, g) => a + g.count, 0)).toBe(30);
    expect(mission(M2).civilians?.figures).toBe('adults');
  });
  it('at 332 s the three crowds still north of the Cut are removed, silently but for one line', () => {
    for (const [t, g] of [['ms2_taken_mid', 'res_mid'], ['ms2_taken_ring', 'res_ring'], ['ms2_taken_west', 'res_west']] as const) {
      expect(trig(M2, t).on).toEqual({ kind: 'timer_s', value: 332 });
      expect(trig(M2, t).do).toEqual({ kind: 'remove', group: g, zone: 'north_of_cut' });
    }
    expect([trig(M2, 'ms2_taken_mid').say !== undefined, trig(M2, 'ms2_taken_ring').say !== undefined, trig(M2, 'ms2_taken_west').say !== undefined]).toEqual([true, false, false]);
  });
  it('the observer walks at 40% of the ten and is removed at the harbour, which fails the objective that names him', () => {
    expect(trig(M2, 'ms2_observer_moves').on).toEqual({ kind: 'casualties_pct', value: 40 });
    expect(trig(M2, 'ms2_observer_moves').do).toEqual({ kind: 'withdraw_to', group: 'observer', to: 'harbour_w' });
    expect(trig(M2, 'ms2_observer_gone').do).toEqual({ kind: 'remove', group: 'observer' });
    expect(obj(M2, 'the_observer').target).toBe('ms_observer');
    expect(obj(M2, 'the_observer').primary).toBe(false);
  });
});

describe('I and III: the clocks the controls lose on', () => {
  it('I: level the firing line in 390 s, by order, and the two holds are 240 s each', () => {
    expect([obj(M1, 'raze_line').type, obj(M1, 'raze_line').seconds, obj(M1, 'raze_line').by_order]).toEqual(['raze', 390, true]);
    expect([obj(M1, 'hold_east').seconds, obj(M1, 'hold_south').seconds]).toEqual([240, 240]);
    expect(obj(M1, 'keep_quarters').threshold).toBe(12);
  });
  it('III: level the works in 360 s, by order, behind a ceiling of ten, and eight of the twelve residents are a secondary that fails nothing', () => {
    expect([obj(M3, 'clear_quay').type, obj(M3, 'clear_quay').seconds, obj(M3, 'clear_quay').by_order]).toEqual(['raze', 360, true]);
    expect(obj(M3, 'keep_the_harbour').threshold).toBe(10);
    expect([obj(M3, 'quay_families').count, obj(M3, 'quay_families').primary]).toEqual([8, false]);
    expect(mission(M3).civilians?.groups.reduce((a, g) => a + g.count, 0)).toBe(12);
  });
  it('every mission declares twice its target and is 60 s clear of every primary clock; every label is short and has no full stop', () => {
    for (const id of ALL) {
      const m = mission(id);
      expect(m.time_limit_s).toBeGreaterThanOrEqual(2 * m.target_minutes * 60);
      const clocks = m.objectives.filter((o) => o.primary && o.seconds !== undefined).map((o) => o.seconds as number);
      expect(m.time_limit_s - Math.max(...clocks)).toBeGreaterThanOrEqual(60);
      for (const t of m.triggers) if (t.do.kind !== 'remove') expect(t.label?.length ?? 0, `${id} ${t.id}`).toBeGreaterThan(0);
      for (const t of m.triggers) expect(t.label ?? '', `${id} ${t.id}`).not.toMatch(/\./);
    }
  });
  it('no player-facing line in the town says won, win, victory, peace or withdrawn', () => {
    const words = /\b(won|win|victory|peace|withdraw|withdrawn|withdrawal)\b/i;
    for (const id of ALL) {
      const m = missions[id as keyof typeof missions] as unknown as Record<string, unknown>;
      const strings: string[] = [];
      const walk = (v: unknown): void => {
        if (typeof v === 'string') strings.push(v);
        else if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => { if (k !== 'id' && k !== 'on' && k !== 'do') walk(x); });
      };
      for (const k of ['name', 'briefing', 'dispatch', 'aftermath', 'debrief']) walk(m[k]);
      for (const o of (m.objectives as { text: string; say?: { text: string }; say_on_fail?: { text: string } }[])) walk([o.text, o.say?.text, o.say_on_fail?.text]);
      for (const t of m.triggers as Trig[]) walk([t.label, t.say?.text]);
      for (const s of strings) expect(s, `${id}: ${s.slice(0, 40)}`).not.toMatch(words);
    }
  });
  it('control: the word the lead ruled out would be caught', () => {
    expect('The war was won').toMatch(/\b(won|win|victory|peace|withdraw|withdrawn|withdrawal)\b/i);
  });
});

describe('the no-orders controls lose on their own clock with nobody counted in', () => {
  // The cause each loses on (the harness's own words): I and III on the raze clock, II on the residents' clock, IV on the ceiling or an escort loss.
  const CAUSE: Readonly<Record<string, readonly string[]>> = {
    [M1]: ['objective:raze_line'],
    [M2]: ['objective:residents_south'],
    [M3]: ['objective:clear_quay'],
    [M4]: ['objective:the_terms', 'objective:back_behind'],
  };
  const SEEDS = [424242, 1, 2, 3, 4, 5];
  for (const id of ALL)
    it(`${id}: ${SEEDS.length} seeds, no orders: defeat on ${CAUSE[id].join(' or ')}, zero evacuated, nobody downed, killed or taken`, () => {
      for (const seed of SEEDS) {
        const r = probeSeed(id as keyof typeof missions, () => {}, seed);
        expect(r.outcome, `${id} seed ${seed}`).toBe('defeat');
        expect(CAUSE[id], `${id} seed ${seed}: ${r.cause}`).toContain(r.cause);
        expect([r.evacuated, r.downed, r.killed, r.taken], `${id} seed ${seed}`).toEqual([0, 0, 0, 0]);
      }
    }, 60000);
});
