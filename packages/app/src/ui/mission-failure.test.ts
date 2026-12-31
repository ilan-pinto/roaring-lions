// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MissionRuntime, Sim, TICKS_PER_SECOND, compileFormation, type FormationJson, type MissionJson } from '@lions/sim';
import { applyTerrain, assemblyLayout, parseMap, units } from '@lions/data';
import { maps, missions } from '@lions/data/content';
import { standMapStructures } from '../map-sim';
import {
  DEADLINE_WARN_TICKS,
  deadlineWarningLine,
  deadlineWarnings,
  failureReason,
  limitWarningDue,
  limitWarningLine,
} from './mission-failure';
import { holdClock, stripObjectives, type MissionView, type ObjectiveView } from './hud-model';
import { outcomeMoment, outcomeMomentOptions } from './outcome-moment';

const S = TICKS_PER_SECOND;
const obj = (over: Partial<ObjectiveView>): ObjectiveView => ({
  id: 'o',
  text: 'Hold the crest line for four minutes',
  primary: true,
  status: 'active',
  ...over,
});
const view = (objectives: ObjectiveView[], result: MissionView['result'] = 'ongoing'): MissionView => ({
  name: 'UZ II',
  objectives,
  result,
});

describe('1. failureReason: a lost mission names the primary that lost it, and when', () => {
  const objs = [
    { id: 'hold_the_crest_line', text: 'Hold the crest line for four minutes' },
    { id: 'level_the_stone_post', text: 'Level the post on the stone knoll inside five minutes' },
  ];
  it('a failed objective', () => {
    expect(failureReason({ objective: 'level_the_stone_post' }, objs, 300 * S)).toBe(
      'Objective failed: Level the post on the stone knoll inside five minutes · 5:00'
    );
  });
  it('a wiped force and a Conduct collapse', () => {
    expect(failureReason('force_destroyed', objs, 61 * S)).toBe('Every unit lost · 1:01');
    expect(failureReason('roe_collapse', objs, 61 * S)).toBe('Conduct fell below the mission floor · 1:01');
  });
  it('running out of time names the first primary still open, never a secondary', () => {
    const rows = [
      { id: 'scout', text: 'Find the column', primary: false, status: 'active' },
      { id: 'hold_the_crest_line', text: 'Hold the crest line for four minutes', primary: true, status: 'complete' },
      { id: 'level_the_stone_post', text: 'Level the post on the stone knoll inside five minutes', primary: true, status: 'active' },
    ];
    expect(failureReason('withdrawn', rows, 840 * S)).toBe(
      'Out of time — Level the post on the stone knoll inside five minutes was not finished'
    );
  });
  it('running out of time with no open primary on the list still says why, and shows no id', () => {
    expect(failureReason('withdrawn', objs, 840 * S)).toBe('Out of time');
  });
  it('nothing when the mission is not lost', () => {
    expect(failureReason(undefined, objs, 300 * S)).toBeNull();
  });

  describe('on the outcome card', () => {
    afterEach(() => {
      document.body.innerHTML = '';
      vi.useRealTimers();
    });
    it('draws the reason under the verdict on a defeat, never on a victory', () => {
      vi.useFakeTimers();
      const m = missions.umm_zeitoun_2_buildup as unknown as MissionJson;
      const d = outcomeMoment(document.body, outcomeMomentOptions('defeat', m, undefined, 'FAILED — x · 5:00'));
      expect(d.el.querySelector('.rl-outcome__reason')?.textContent).toBe('FAILED — x · 5:00');
      d.dismiss();
      const v = outcomeMoment(document.body, outcomeMomentOptions('victory', m, undefined, 'FAILED — x · 5:00'));
      expect(v.el.querySelector('.rl-outcome__reason')).toBeNull();
      v.dismiss();
    });
  });

  // 6,000 ticks of a real mission runtime: the raze's 300 s deadline IS the
  // claim, so it cannot be shortened. Measured single-file, Apple M3 Pro,
  // 2026-10-15: 0.24-0.26 s in three runs at a load average of 12-20 on 12
  // cores, 0.47-1.78 s in three at 31-78 (two other test loops running). The
  // 5 s crossing was reported from agents' full parallel `pnpm test` runs on a
  // loaded machine, not reproduced single-file (1.78 s at most). The margin is
  // for contention only: needing it on a quiet machine would be a regression.
  it("Umm Zeitoun II passive: the runtime's own cause words the 300 s raze", () => {
    const mission = missions.umm_zeitoun_2_buildup as unknown as MissionJson;
    const map = parseMap(maps[mission.map.file as keyof typeof maps]);
    const sim = new Sim({ seed: 424242, width: map.width, height: map.height, capacity: 256 });
    applyTerrain(map, sim);
    standMapStructures(sim, map);
    const typeOf = new Map<string, number>();
    for (const u of Object.values(units)) typeOf.set(u.id, sim.addUnitType(u as never));
    const rt = new MissionRuntime(sim, mission, {
      startLayout: compileFormation(assemblyLayout as unknown as FormationJson), // GH-1360 S3b: the shipped missions start in the assembly layout
      typeIdOf: (u) => typeOf.get(u) as number,
      markers: map.markers,
      zones: map.zones,
      tunnels: [],
      ledger: {},
      unitInfo: () => null,
    });
    rt.start();
    let end = -1;
    for (let t = 0; t < 400 * S && end < 0; t++) {
      for (const e of rt.step(sim.tick())) if (e.kind === 'missionEnd') end = e.tick;
    }
    expect(rt.result).toBe('defeat');
    expect(failureReason(rt.defeatCause, rt.objectiveList, end)).toBe(
      'Objective failed: Level the post on the stone knoll inside five minutes · 5:00'
    );
  }, 30_000);
});

describe('2. a lost mission stops every clock with MISSION FAILED, never a frozen count', () => {
  it('the big clock', () => {
    const lost = view([obj({ ticksLeft: 52 * S, paused: 'unheld' })], 'defeat');
    expect(holdClock(lost)).toEqual({ id: 'o', text: 'MISSION FAILED', tone: 'bad', contested: false });
    // Still counting while the mission runs.
    expect(holdClock(view([obj({ ticksLeft: 52 * S })]))?.text).toBe('0:52');
  });
  it("the strip's deadline line", () => {
    const rows = [obj({ id: 'hold', ticksLeft: 52 * S }), obj({ id: 'evac', type: 'evacuate_before', text: 'Get them out', ticksLeft: 40 * S })];
    expect(stripObjectives(view(rows)).deadline?.text).toBe('0:40');
    const lost = stripObjectives(view(rows, 'defeat')).deadline;
    expect(lost?.text).toBe('MISSION FAILED');
    expect(lost?.tone).toBe('bad');
  });
});

describe('3. a deadline that loses the mission warns once, a minute out', () => {
  const raze = (ticksLeft: number, over: Partial<ObjectiveView> = {}) =>
    obj({ id: 'raze', type: 'raze', text: 'Level the post', ticksLeft, ...over });

  it('fires at 1:00 and not at 1:01', () => {
    expect(deadlineWarnings([raze(DEADLINE_WARN_TICKS + 1)], new Set()).warn).toEqual([]);
    expect(deadlineWarnings([raze(DEADLINE_WARN_TICKS)], new Set()).warn.map((o) => o.id)).toEqual(['raze']);
  });
  it('once per deadline', () => {
    const first = deadlineWarnings([raze(DEADLINE_WARN_TICKS)], new Set());
    expect(deadlineWarnings([raze(DEADLINE_WARN_TICKS - 5)], first.warned).warn).toEqual([]);
  });
  it('only for the failable three, only while active and unexpired', () => {
    for (const type of ['raze', 'collapse', 'evacuate_before']) {
      expect(deadlineWarnings([raze(30 * S, { type })], new Set()).warn).toHaveLength(1);
    }
    expect(deadlineWarnings([raze(30 * S, { type: 'hold_for' })], new Set()).warn).toEqual([]);
    expect(deadlineWarnings([raze(30 * S, { type: 'survive_until' })], new Set()).warn).toEqual([]);
    expect(deadlineWarnings([raze(30 * S, { status: 'complete' })], new Set()).warn).toEqual([]);
    expect(deadlineWarnings([raze(0)], new Set()).warn).toEqual([]);
    expect(deadlineWarnings([raze(30 * S, { ticksLeft: undefined })], new Set()).warn).toEqual([]);
  });
  it('words the line through the catalogue', () => {
    expect(deadlineWarningLine({ text: 'Level the post', ticksLeft: DEADLINE_WARN_TICKS })).toBe('1:00 left — Level the post');
  });
  // GH-3257: an escort may carry a deadline (GH-3189); the sim gives its row a `ticksLeft` only then.
  it('an escort with a deadline warns like the others: at 1:00, once, in the same words', () => {
    const escort = (ticksLeft: number | undefined) =>
      obj({ id: 'convoy', type: 'escort', text: 'Bring the convoy to the quay', ticksLeft });
    expect(deadlineWarnings([escort(61 * S)], new Set()).warn).toEqual([]);
    const first = deadlineWarnings([escort(60 * S)], new Set());
    expect(first.warn.map((o) => o.id)).toEqual(['convoy']);
    expect(deadlineWarningLine(first.warn[0])).toBe('1:00 left — Bring the convoy to the quay');
    expect(deadlineWarnings([escort(55 * S)], first.warned).warn).toEqual([]);
  });
  it('an escort with no deadline never warns', () => {
    const escort = obj({ id: 'convoy', type: 'escort', text: 'Bring the convoy to the quay' });
    expect(deadlineWarnings([escort], new Set()).warn).toEqual([]);
  });
});

describe('4. the time limit warns once, a minute out (GH-540)', () => {
  it('fires at 1:00 and not at 1:01, and never once warned', () => {
    expect(limitWarningDue(DEADLINE_WARN_TICKS + 1, false)).toBe(false);
    expect(limitWarningDue(DEADLINE_WARN_TICKS, false)).toBe(true);
    expect(limitWarningDue(DEADLINE_WARN_TICKS, true)).toBe(false);
  });
  it('never without a limit, and never once it has run out', () => {
    expect(limitWarningDue(undefined, false)).toBe(false);
    expect(limitWarningDue(0, false)).toBe(false);
  });
  it('words the line', () => {
    expect(limitWarningLine()).toBe('One minute left to finish the mission');
  });

  // 16,800 ticks of a real mission runtime: the 14:00 limit IS the claim, so it
  // cannot be shortened. Measured single-file, Apple M3 Pro, 2026-10-15, six runs
  // with the load average at 38-106 on 12 cores throughout: 0.60-0.81 s in the
  // fastest two, 2.4-5.0 s in the other four -- and past vitest's 5 s default more
  // than once under a full parallel `pnpm test` on a loaded machine. The margin is
  // for contention only: needing it on a quiet machine would be a regression.
  it("Beit Sahwan I with no orders: the runtime's own cause words the end at 14:00", () => {
    const mission = missions.beit_sahwan_1_recon as unknown as MissionJson;
    const map = parseMap(maps[mission.map.file as keyof typeof maps]);
    const sim = new Sim({ seed: 424242, width: map.width, height: map.height, capacity: 256 });
    applyTerrain(map, sim);
    standMapStructures(sim, map);
    const typeOf = new Map<string, number>();
    for (const u of Object.values(units)) typeOf.set(u.id, sim.addUnitType(u as never));
    const rt = new MissionRuntime(sim, mission, {
      startLayout: compileFormation(assemblyLayout as unknown as FormationJson), // GH-1360 S3b: the shipped missions start in the assembly layout
      typeIdOf: (u) => typeOf.get(u) as number,
      markers: map.markers,
      zones: map.zones,
      tunnels: [],
      ledger: {},
      unitInfo: () => null,
    });
    rt.start();
    let end = -1;
    let warnedAt = -1;
    for (let t = 0; t < 900 * S && end < 0; t++) {
      if (warnedAt < 0 && limitWarningDue(rt.timeLimitTicksLeft, false)) warnedAt = sim.tickCount;
      for (const e of rt.step(sim.tick())) if (e.kind === 'missionEnd') end = e.tick;
    }
    expect(warnedAt).toBe(780 * S);
    expect(end).toBe(840 * S);
    expect(rt.defeatCause).toBe('withdrawn');
    expect(failureReason(rt.defeatCause, rt.objectiveList, end)).toBe(
      'Out of time — Identify six garrison positions was not finished'
    );
  }, 30_000);
});
