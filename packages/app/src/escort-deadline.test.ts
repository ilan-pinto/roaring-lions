// GH-3257: an escort with a deadline (GH-3189), read off the REAL runtime's objective rows by the three things that show a
// deadline during play: the strip's deadline line, the strip's own clock, and the one-minute warning. The unit tests beside each
// function use hand-made rows; this is the proof that the rows the sim really reports are the ones those functions read.
import { describe, expect, it } from 'vitest';
import { MissionRuntime, Sim, TICKS_PER_SECOND, type MissionJson } from '@lions/sim';
import { units } from '@lions/data';
import { holdClock, stripObjectives, type MissionView } from './ui/hud-model';
import { deadlineWarningLine, deadlineWarnings } from './ui/mission-failure';
import { hintTarget } from './ui/stall-hint';

const S = TICKS_PER_SECOND;

/** Two rifle squads on open ground, one of them the escorted one, nobody to fight. The work the escort waits for is a 10 s wait;
 *  the escort's zone is across the map and nobody walks there. `seconds` is the escort's deadline, or none. */
function world(seconds: number | undefined) {
  const sim = new Sim({ seed: 7, width: 28, height: 12, capacity: 32 });
  const squad = sim.addUnitType(units.inf_squad as never);
  const escort = {
    id: 'convoy',
    type: 'escort',
    primary: true,
    target: 'vip',
    zone: 'quay',
    until: ['work'],
    text: 'Bring the convoy to the quay',
    ...(seconds !== undefined ? { seconds } : {}),
  };
  const mission: MissionJson = {
    id: 'escort_deadline_test',
    map: { file: 'none' },
    ledger: { requires: [], produces: [] },
    starting_force: [
      { unit: 'inf_squad', count: 1, at: [3, 5], tag: 'vip' },
      { unit: 'inf_squad', count: 1, at: [3, 8] },
    ],
    objectives: [{ id: 'work', type: 'survive_until', primary: true, seconds: 10, text: 'Wait for the tide' }, escort],
  } as unknown as MissionJson;
  const runtime = new MissionRuntime(sim, mission, {
    typeIdOf: (u) => {
      if (u !== 'inf_squad') throw new Error(`unknown unit ${u}`);
      return squad;
    },
    markers: {},
    zones: { quay: [20, 2, 6, 8] },
  });
  runtime.start();
  const view = (): MissionView => ({ name: 'test', result: runtime.result, objectives: runtime.objectiveList });
  const to = (tick: number): void => {
    while (sim.tickCount < tick) runtime.step(sim.tick());
  };
  return { sim, runtime, view, to };
}

describe('an escort with a deadline, off the real runtime (GH-3257)', () => {
  it('the strip gives it the deadline line while another primary is shown, then its own clock', () => {
    const w = world(150);
    w.to(2 * S);
    const early = stripObjectives(w.view());
    expect(early.primary?.id).toBe('work');
    expect(early.deadline?.objective.id).toBe('convoy');
    expect(early.deadline?.text).toBe('2:28');
    expect(early.deadline?.tone).toBe('');
    // The wait is over at 10 s: the escort is the primary in hand, and the strip's clock is the escort's.
    w.to(98 * S);
    const late = stripObjectives(w.view());
    expect(w.runtime.objectiveList.find((o) => o.id === 'work')?.status).toBe('complete');
    expect(late.primary?.id).toBe('convoy');
    expect(late.deadline).toBeNull();
    expect(holdClock(w.view())).toEqual({ id: 'convoy', text: '0:52', tone: 'warn', contested: false });
  });

  it('warns once, a minute out, and the mission is then lost on that clock', () => {
    const w = world(150);
    let warned: ReadonlySet<string> = new Set();
    const lines: string[] = [];
    // main.ts looks every 5 ticks while the mission is ongoing.
    for (let tick = 5; tick <= 150 * S && w.runtime.result === 'ongoing'; tick += 5) {
      w.to(tick);
      const due = deadlineWarnings(w.runtime.objectiveList, warned);
      warned = due.warned;
      for (const r of due.warn) lines.push(`${tick}: ${deadlineWarningLine(r)}`);
    }
    expect(lines).toEqual([`${90 * S}: 1:00 left — Bring the convoy to the quay`]);
    expect(w.runtime.result).toBe('defeat');
    expect(w.runtime.defeatCause).toEqual({ objective: 'convoy' });
  });

  it('the stall hint passes over it while its deadline runs', () => {
    const w = world(150);
    w.to(20 * S);
    expect(hintTarget(w.runtime.objectiveList)).toBeNull();
  });

  it('the same mission with no deadline on the escort: no line, no clock, no warning, and the hint still points at it', () => {
    const w = world(undefined);
    let warned: ReadonlySet<string> = new Set();
    let warnings = 0;
    for (let tick = 5; tick <= 150 * S; tick += 5) {
      w.to(tick);
      const due = deadlineWarnings(w.runtime.objectiveList, warned);
      warned = due.warned;
      warnings += due.warn.length;
      if (tick === 2 * S) expect(stripObjectives(w.view()).deadline).toBeNull();
    }
    expect(warnings).toBe(0);
    expect(w.runtime.result).toBe('ongoing');
    expect(holdClock(w.view())).toBeNull();
    expect(hintTarget(w.runtime.objectiveList)?.id).toBe('convoy');
  });
});
