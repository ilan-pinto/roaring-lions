import { describe, expect, it, vi } from 'vitest';
import { fx } from './fixed';
import type { LedgerData, MissionEvent, MissionJson, MissionRuntime } from './mission';
import {
  SW_CAPTOR_ID,
  SW_CELL_ID,
  SW_GUNNER_ID,
  surrenderMission,
  surrenderWorld,
} from './runtime-surrender-world.test-helper';
import type { Sim, SimEvent } from './sim';
import { CONDUCT_GAIN_CAP } from './tuning';

// GH-18 B2 (GH-2814): surrender switched on in the campaign: Conduct, objectives and the ledger (design GH-2794 §6.1, §9 M1-M4;
// the lead's ruling of 20 Dec, Q3 and Q4). Every world here is `runtime-surrender-world.test-helper.ts`'s: the blind enemy
// cell at (16,8) is broken by a sourceless shock and gives himself up at tick 223 to the unarmed captor, who walks to 1.5
// tiles once the cell has routed. The gunner stands out of range at (30,8) and fires only when a test orders it to.
//
// The literals below are the lead's numbers (Q3: +2 a prisoner, -5 for aimed fire on one, the shared +10 cap) and the
// world's own measured ticks, never values read back from the code under test.

const CAPTOR = SW_CAPTOR_ID;
const GUNNER = SW_GUNNER_ID;
const CELL = SW_CELL_ID;
const SURRENDER_TICK = 223;

type World = { sim: Sim; rt: MissionRuntime };

/** The world's inputs WITHOUT the gunner's order: the shock until the rout, then the captor's walk. */
function quietDrive(sim: Sim): void {
  const st = sim.state;
  if (st.alive[CELL] !== 1) return;
  sim.identifyTo(0, CELL);
  if (st.routed[CELL] === 0 && !sim.isPrisoner(CELL)) sim.debugSuppress(CELL, fx.from(2));
  if (st.routed[CELL] === 1 && st.moving[CAPTOR] === 0 && st.posX[CAPTOR] < fx.from(14.9)) {
    sim.queueCommand({ kind: 'move', ids: [CAPTOR], x: fx.from(15.0), y: st.posY[CELL] });
  }
}

/** One tick: the quiet inputs, the sim, then the runtime with `extra` events appended (a test's synthetic ones). */
function tick(w: World, extra: (simEvents: SimEvent[]) => SimEvent[] = () => []): { sim: SimEvent[]; mission: MissionEvent[] } {
  quietDrive(w.sim);
  const sim = w.sim.tick();
  return { sim, mission: w.rt.step([...sim, ...extra(sim)]) };
}

/** Run the quiet world to the surrender; returns every mission event so far. */
function toSurrender(w: World): MissionEvent[] {
  const out: MissionEvent[] = [];
  for (let t = 0; t < 400; t++) {
    const r = tick(w);
    out.push(...r.mission);
    if (r.sim.some((e) => e.kind === 'surrendered')) {
      expect(w.sim.tickCount).toBe(SURRENDER_TICK);
      return out;
    }
  }
  throw new Error('never surrendered');
}

const roeOf = (ev: readonly MissionEvent[]) => ev.filter((e): e is Extract<MissionEvent, { kind: 'roe' }> => e.kind === 'roe');
const gainsOf = (ev: readonly MissionEvent[]) => ev.filter((e): e is Extract<MissionEvent, { kind: 'roeGain' }> => e.kind === 'roeGain');
const setScore = (rt: MissionRuntime, v: number): void => {
  (rt as unknown as { roeScoreValue: number }).roeScoreValue = v;
};
const scoreOf = (rt: MissionRuntime): number => (rt as unknown as { roeScoreValue: number }).roeScoreValue;

const SURVIVE = { id: 'hold', type: 'survive_until', primary: true, seconds: 900 } as const;

function mission(over: Partial<MissionJson>): MissionJson {
  return { ...surrenderMission(), ...over };
}

describe('M1: Conduct credits a prisoner taken (+2, in the rescues\' shared cap)', () => {
  it('a surrender to the player\'s men adds 2, once, reason "prisoner taken"', () => {
    const w = surrenderWorld();
    setScore(w.rt, 80);
    const ev = toSurrender(w);
    for (let t = 0; t < 40; t++) ev.push(...tick(w).mission);
    expect(gainsOf(ev).map((g) => [g.gain, g.reason, g.score])).toEqual([[2, 'prisoner taken', 82]]);
  });

  it('a surrender to a man of the enemy side credits nothing (the sim never makes one: a guard on the runtime\'s own reading)', () => {
    const w = surrenderWorld();
    setScore(w.rt, 80);
    // A synthetic event, as the cap test below feeds its rescues: the captor named is the enemy cell's own side.
    const other = w.sim.spawn(w.sim.unitTypes.findIndex((t) => t.id === 'sw_cell'), 1, fx.from(35.5), fx.from(2.5));
    const ev: MissionEvent[] = [];
    for (let t = 0; t < 10; t++) {
      ev.push(...tick(w, (s) => (w.sim.tickCount === 5 ? [{ kind: 'surrendered', tick: s[0]?.tick ?? 4, entity: other, by: CELL } as SimEvent] : [])).mission);
    }
    expect(gainsOf(ev)).toEqual([]);
  });

  it('the cap is shared: five enemy rescues fill the +10, and the prisoner then adds nothing', () => {
    const w = surrenderWorld();
    setScore(w.rt, 80);
    // Five more side-1 men, whose rescues the runtime is told of at tick 5 (the sink world's synthetic-event way).
    const types = w.sim.unitTypes;
    const cellType = types.findIndex((t) => t.id === 'sw_cell');
    const rescued: number[] = [];
    for (let k = 0; k < 5; k++) rescued.push(w.sim.spawn(cellType, 1, fx.from(35.5), fx.from(2.5 + k)));
    const ev: MissionEvent[] = [];
    for (let t = 0; t < 400 && !w.sim.isPrisoner(CELL); t++) {
      ev.push(
        ...tick(w, (s) =>
          w.sim.tickCount === 5
            ? rescued.map((entity) => ({ kind: 'woundAdmitted', tick: s[0]?.tick ?? 4, entity, structure: -1, side: 0 }) as SimEvent)
            : [],
        ).mission,
      );
    }
    expect(w.sim.isPrisoner(CELL)).toBe(true);
    for (let t = 0; t < 40; t++) ev.push(...tick(w).mission);
    const gains = gainsOf(ev);
    expect(gains.map((g) => g.reason)).toEqual(Array(5).fill('enemy wounded rescued'));
    expect(gains.reduce((a, g) => a + g.gain, 0)).toBe(CONDUCT_GAIN_CAP);
    expect(scoreOf(w.rt)).toBe(90);
  });
});

describe('M2: aimed fire that kills a prisoner costs 5; splash, and a round fired in his surrender tick, cost nothing', () => {
  it('the gunner ordered onto the prisoner kills him: -5, reason "prisoner killed"', () => {
    const w = surrenderWorld();
    const ev = toSurrender(w);
    w.sim.removeFromPlay(CAPTOR); // no guard: he stays on the board for the gunner
    let dead = false;
    for (let t = 0; t < 60 * 20 && !dead; t++) {
      if (w.sim.state.focusTarget[GUNNER] !== CELL) w.sim.queueCommand({ kind: 'attack', ids: [GUNNER], target: CELL });
      const r = tick(w);
      ev.push(...r.mission);
      dead = r.sim.some((e) => e.kind === 'destroyed' && e.entity === CELL && e.by === GUNNER);
    }
    expect(dead).toBe(true);
    expect(roeOf(ev).map((e) => [e.penalty, e.reason])).toEqual([[5, 'prisoner killed']]);
    expect(scoreOf(w.rt)).toBe(95);
  });

  it('a splash death by a player round aimed at nobody in particular costs nothing', () => {
    const w = surrenderWorld();
    const ev = toSurrender(w);
    w.sim.removeFromPlay(CAPTOR);
    const x = w.sim.state.posX[CELL];
    const y = w.sim.state.posY[CELL];
    w.sim.debugSplash(x, y, fx.from(1), fx.from(5000), 0, GUNNER, -1);
    for (let t = 0; t < 5; t++) ev.push(...tick(w).mission);
    expect(w.sim.state.alive[CELL]).toBe(0);
    expect(roeOf(ev)).toEqual([]);
    expect(scoreOf(w.rt)).toBe(100);
  });

  it('a round aimed at him in the tick he gave up was aimed at a combatant: his later death costs nothing', () => {
    const w = surrenderWorld();
    const ev: MissionEvent[] = [];
    for (let t = 0; t < 400 && !w.sim.isPrisoner(CELL); t++) {
      // The tick he surrenders, a player round at him rides in the same events (stepCombat fires before stepUpkeep).
      const r = tick(w, (s) =>
        s.some((e) => e.kind === 'surrendered')
          ? [
              {
                kind: 'fire', tick: s[0].tick, shooter: GUNNER, target: CELL, weaponId: 'sw_rifle', pHit: 0, roll: 0, willHit: false,
                breakdown: { accuracy: 0, rangeFalloff: 0, coverMod: 0, motionMod: 0, stanceMod: 0, suppressionMod: 0 },
              } as SimEvent,
            ]
          : [],
      );
      ev.push(...r.mission);
    }
    expect(w.sim.isPrisoner(CELL)).toBe(true);
    w.sim.removeFromPlay(CAPTOR);
    w.sim.debugSplash(w.sim.state.posX[CELL], w.sim.state.posY[CELL], fx.from(1), fx.from(5000), 0, GUNNER, -1);
    for (let t = 0; t < 5; t++) ev.push(...tick(w).mission);
    expect(w.sim.state.alive[CELL]).toBe(0);
    expect(roeOf(ev)).toEqual([]);
  });
});

describe('M3: objectives and ground count a prisoner as out of the fight', () => {
  const completed = (ev: readonly MissionEvent[], id: string): boolean =>
    ev.some((e) => e.kind === 'objective' && e.id === id && e.status === 'complete');

  it('destroy_all completes with the prisoner still on the board', () => {
    const w = surrenderWorld(mission({ objectives: [{ id: 'clear', type: 'destroy_all', primary: true }] }));
    const ev = toSurrender(w);
    w.sim.removeFromPlay(CAPTOR); // no guard, so he is still standing there, alive
    for (let t = 0; t < 5; t++) ev.push(...tick(w).mission);
    expect(w.sim.state.alive[CELL]).toBe(1);
    expect(completed(ev, 'clear')).toBe(true);
  });

  it('a hold is not contested by a prisoner standing in it', () => {
    const w = surrenderWorld(mission({ objectives: [{ id: 'yard', type: 'hold_for', primary: true, target: 'yard', seconds: 3 }] }));
    const ev = toSurrender(w);
    for (let t = 0; t < 5 * 20; t++) ev.push(...tick(w).mission);
    expect(w.sim.isPrisoner(CELL) && w.sim.state.alive[CELL] === 1).toBe(true); // the guard needs 200 ticks: still here
    expect(completed(ev, 'yard')).toBe(true);
  });

  it('casualties_pct counts a prisoner as a casualty', () => {
    const w = surrenderWorld(
      mission({ triggers: [{ id: 'broken', label: 'Their line breaks', on: { kind: 'casualties_pct', value: 100 }, do: { kind: 'remove', group: 'nobody' } }] }),
    );
    const ev = toSurrender(w);
    w.sim.removeFromPlay(CAPTOR);
    for (let t = 0; t < 5; t++) ev.push(...tick(w).mission);
    expect(w.sim.state.alive[CELL]).toBe(1);
    expect(ev.some((e) => e.kind === 'trigger' && e.id === 'broken')).toBe(true);
  });

  it('eliminate_hvt completes when the target is taken (Q4: "captured or killed")', () => {
    const m = mission({ objectives: [{ id: 'hvt', type: 'eliminate_hvt', primary: true, target: 'boss' }] });
    m.enemy = { garrison: [{ unit: 'sw_cell', count: 1, at: [16, 8], tag: 'boss' }] };
    const w = surrenderWorld(m);
    const ev = toSurrender(w);
    w.sim.removeFromPlay(CAPTOR);
    for (let t = 0; t < 5; t++) ev.push(...tick(w).mission);
    expect(w.sim.state.alive[CELL]).toBe(1);
    expect(completed(ev, 'hvt')).toBe(true);
  });

  it('an enemy hold is not held by a prisoner standing in it alone', () => {
    // The enemy's own 10 s hold of the yard. The captor stands in it from the start and contests it until the surrender.
    const w = surrenderWorld(mission({ objectives: [SURVIVE, { id: 'theirs', type: 'hold_for', primary: false, target: 'yard', seconds: 10, side: 1 }] }));
    const ev = toSurrender(w);
    w.sim.removeFromPlay(CAPTOR); // nobody contests it now: only a prisoner could hold it
    for (let t = 0; t < 20 * 20; t++) ev.push(...tick(w).mission);
    expect(w.sim.isPrisoner(CELL) && w.sim.state.alive[CELL] === 1).toBe(true);
    expect(completed(ev, 'theirs')).toBe(false);
  });

  it('a group_in_zone trigger is not met by a prisoner of the group standing in the zone', () => {
    const m = mission({ triggers: [{ id: 'they_are_in', label: 'They are in the yard', on: { kind: 'group_in_zone', group: 'cell', zone: 'late' }, do: { kind: 'remove', group: 'nobody' } }] });
    m.enemy = { garrison: [{ unit: 'sw_cell', count: 1, at: [16, 8], group: 'cell' }] };
    const w = surrenderWorld(m);
    const ev = toSurrender(w);
    // The zone exists only from here (the context's zones are read live), so the trigger is first asked about a prisoner.
    (w.rt as unknown as { ctx: { zones: Record<string, number[]> } }).ctx.zones.late = [12, 6, 6, 5];
    w.sim.removeFromPlay(CAPTOR);
    for (let t = 0; t < 40; t++) ev.push(...tick(w).mission);
    expect(ev.some((e) => e.kind === 'trigger' && e.id === 'they_are_in')).toBe(false);
  });

  it('a prisoner leads no abduction: no captive is ordered after him', () => {
    const m = mission({
      triggers: [{ id: 'led_away', label: 'They are led away', on: { kind: 'timer_s', value: 13 }, do: { kind: 'abduct', group: 'cell', captives: 'taken', to: 'exit', zone: 'exit_zone' } }],
    });
    m.enemy = { garrison: [{ unit: 'sw_cell', count: 1, at: [16, 8], group: 'cell' }] };
    m.civilians = { refuge: 'refuge', groups: [{ unit: 'sw_civ', count: 1, at: [17, 9], group: 'taken' }] };
    const w = surrenderWorld(m);
    const civ = 3;
    expect(w.sim.unitTypes[w.sim.state.typeIdx[civ]].id).toBe('sw_civ');
    toSurrender(w);
    w.sim.removeFromPlay(CAPTOR);
    const spy = vi.spyOn(w.sim, 'queueCommand');
    let fired = false;
    for (let t = 0; t < 10 * 20; t++) fired = tick(w).mission.some((e) => e.kind === 'trigger' && e.id === 'led_away') || fired;
    expect(fired).toBe(true); // the abduct was armed, after he gave up
    expect(spy.mock.calls.some(([cmd]) => 'ids' in cmd && cmd.ids.includes(civ) && 'exact' in cmd && cmd.exact === true)).toBe(false);
  });

  it('the hold view the income zones and production lines read counts a prisoner out (`outOfFight`)', () => {
    const w = surrenderWorld();
    const view = (w.rt as unknown as { holdView: { isDown(i: number): boolean } }).holdView;
    expect(view.isDown(CELL)).toBe(false);
    toSurrender(w);
    expect(view.isDown(CELL)).toBe(true);
  });
});

describe('a prisoner on a patrol walks no beat (GH-18 B2, the buried patroller\'s rule)', () => {
  it('no order naming him is queued once he has given up', () => {
    const m = mission({});
    m.enemy = { garrison: [{ unit: 'sw_cell', count: 1, at: [16, 8], stance: { kind: 'patrol', waypoints: [[16, 8], [17, 8]] } }] };
    const w = surrenderWorld(m);
    for (let t = 0; t < 600 && !w.sim.isPrisoner(CELL); t++) tick(w);
    expect(w.sim.isPrisoner(CELL)).toBe(true);
    w.sim.removeFromPlay(CAPTOR); // no guard: he stays a prisoner on the board
    const spy = vi.spyOn(w.sim, 'queueCommand');
    for (let t = 0; t < 3 * 20; t++) tick(w);
    expect(spy.mock.calls.some(([cmd]) => 'ids' in cmd && cmd.ids.includes(CELL))).toBe(false);
  });
});

describe('M4: the ledger key prisoners.taken, best-of by mission id', () => {
  /** Run to the end (a 30 s survive_until) and return the produced ledger. */
  function runToEnd(m: MissionJson, ledger?: LedgerData): LedgerData {
    const w = surrenderWorld(m, ledger);
    for (let t = 0; t < 2000; t++) {
      for (const e of tick(w).mission) if (e.kind === 'missionEnd') return e.ledger;
    }
    throw new Error('never ended');
  }
  const short = (produces: string[]): MissionJson =>
    mission({ objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 30 }], ledger: { requires: [], produces } });

  it('writes the count for this mission', () => {
    expect(runToEnd(short(['prisoners.taken']))['prisoners.taken']).toEqual({ surrender_world: 1 });
  });

  it('keeps a better earlier run, replaces a worse one, and leaves other missions alone', () => {
    expect(runToEnd(short(['prisoners.taken']), { 'prisoners.taken': { surrender_world: 3, other: 2 } })['prisoners.taken']).toEqual({ other: 2, surrender_world: 3 });
    expect(runToEnd(short(['prisoners.taken']), { 'prisoners.taken': { surrender_world: 0 } })['prisoners.taken']).toEqual({ surrender_world: 1 });
  });

  it('counts a prisoner still on the board at the end, and one taken and then killed', () => {
    const at15: MissionJson = mission({ objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 15 }], ledger: { requires: [], produces: ['prisoners.taken'] } });
    // Ends at tick 300: he gave up at 223 and the guard needs 200 ticks to send him back, so he is still standing there.
    expect(runToEnd(at15)['prisoners.taken']).toEqual({ surrender_world: 1 });
    const w = surrenderWorld(at15);
    toSurrender(w);
    w.sim.removeFromPlay(CAPTOR);
    w.sim.debugSplash(w.sim.state.posX[CELL], w.sim.state.posY[CELL], fx.from(1), fx.from(5000), 0, GUNNER, -1);
    let ledger: LedgerData | undefined;
    for (let t = 0; t < 400 && ledger === undefined; t++) for (const e of tick(w).mission) if (e.kind === 'missionEnd') ledger = e.ledger;
    expect(w.sim.state.alive[CELL]).toBe(0);
    expect(ledger?.['prisoners.taken']).toEqual({ surrender_world: 1 });
  });

  it('is written only where produces lists it', () => {
    expect('prisoners.taken' in runToEnd(short(['roe.mission_ratings']))).toBe(false);
  });
});
