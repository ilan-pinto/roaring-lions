import { readFileSync } from 'node:fs';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { CatchUpQuiet, QUIET_BEHIND_TICKS, catchUpTicks, tickCostEma, roomTickCap, MAX_CATCHUP_TICKS, waitedOnBudgetOf, replayFrame, REPLAY_BUDGET_MS, REPLAY_DRAW_EVERY_MS, REPLAY_INPUT_HOLD_MS, replayBatchCap } from './catch-up';

describe('catchUpTicks', () => {
  it('nothing behind runs nothing', () => {
    expect(catchUpTicks(0, 1)).toBe(0);
    expect(catchUpTicks(-3, 1)).toBe(0);
  });
  it('nearly caught up keeps the normal cap, and never more than is behind', () => {
    expect(catchUpTicks(3, 1)).toBe(3);
    expect(catchUpTicks(5, 1)).toBe(4);
  });
  it('far behind runs as many ticks as fit in the budget', () => {
    expect(catchUpTicks(5000, 1, 12)).toBe(12);
    expect(catchUpTicks(5000, 0.25, 12)).toBe(48);
  });
  it('never below 1 while behind, never above behind', () => {
    for (const behind of [1, 2, 7, 9, 40, 500, 12000]) {
      for (const cost of [0, 0.01, 0.3, 1, 5, 50, 1000]) {
        const n = catchUpTicks(behind, cost);
        expect(n).toBeGreaterThanOrEqual(1);
        expect(n).toBeLessThanOrEqual(behind);
      }
    }
  });
});

describe('tickCostEma', () => {
  it('moves part of the way toward each sample', () => {
    expect(tickCostEma(2, 1)).toBeCloseTo(1.8);
    expect(tickCostEma(1, 3, 0.5)).toBeCloseTo(2);
  });
  it('ignores a sample that is not a finite, non-negative cost', () => {
    expect(tickCostEma(2, Number.NaN)).toBe(2);
    expect(tickCostEma(2, Number.POSITIVE_INFINITY)).toBe(2);
    expect(tickCostEma(2, -1)).toBe(2);
  });
});

describe('roomTickCap', () => {
  it('live and far behind raises the cap to what fits the frame; live and near keeps the floor', () => {
    expect(roomTickCap({ kind: 'live', behind: 5000 }, 0.25)).toBe(48);
    expect(roomTickCap({ kind: 'live', behind: 3 }, 1)).toBe(MAX_CATCHUP_TICKS);
    expect(roomTickCap({ kind: 'live', behind: 0 }, 1)).toBe(MAX_CATCHUP_TICKS);
  });
  it('a stall far behind raises the cap as live does (I-1): a reload rejoin is behind-stalled for most of its replay, and R31 needs only a cap of at least 1', () => {
    expect(roomTickCap({ kind: 'stalled', reason: 'behind', seat: 1 }, 0.25, 6000)).toBe(48);
    expect(roomTickCap({ kind: 'stalled', reason: 'gone', seat: 0 }, 1, 6000)).toBe(12);
    expect(roomTickCap({ kind: 'stalled', reason: 'connecting', seat: null }, 0.25, 6000)).toBe(48);
  });
  it('a stall near caught up, or with no backlog given, keeps the floor -- never 0, so its own seat runs the frames it holds to ack (R31)', () => {
    expect(roomTickCap({ kind: 'stalled', reason: 'behind', seat: 1 }, 0.25, 3)).toBe(MAX_CATCHUP_TICKS);
    expect(roomTickCap({ kind: 'stalled', reason: 'behind', seat: 1 }, 0.25, 0)).toBe(MAX_CATCHUP_TICKS);
    expect(roomTickCap({ kind: 'stalled', reason: 'behind', seat: 1 }, 0.25)).toBe(MAX_CATCHUP_TICKS);
    expect(roomTickCap({ kind: 'stalled', reason: 'connecting', seat: null }, 0.25)).toBe(MAX_CATCHUP_TICKS);
  });
  it('a pause far behind raises the cap too: the room sends a rejoin its log ahead of the pause in force', () => {
    expect(roomTickCap({ kind: 'paused', seat: 0, untilMs: 90000 }, 0.25, 6000)).toBe(48);
    expect(roomTickCap({ kind: 'paused', seat: 0, untilMs: 90000 }, 0.25, 2)).toBe(MAX_CATCHUP_TICKS);
  });
  it('live reads the backlog given over its own status, which can be a frame old', () => {
    expect(roomTickCap({ kind: 'live', behind: 3 }, 0.25, 6000)).toBe(48);
  });
  it('a pause with no backlog given, and every other status, keep the floor', () => {
    expect(roomTickCap({ kind: 'paused', seat: 0, untilMs: 90000 }, 0.25)).toBe(MAX_CATCHUP_TICKS);
    expect(roomTickCap({ kind: 'waiting' }, 0.25, 6000)).toBe(MAX_CATCHUP_TICKS);
    expect(roomTickCap({ kind: 'local' }, 0.25, 6000)).toBe(MAX_CATCHUP_TICKS);
    expect(roomTickCap({ kind: 'desync', tick: 40 }, 0.25, 6000)).toBe(MAX_CATCHUP_TICKS);
    expect(roomTickCap({ kind: 'closed', reason: 'left' }, 0.25, 6000)).toBe(MAX_CATCHUP_TICKS);
  });
});

// N1b follow-up: a rejoin runs the room's whole log in seconds; the ticks far
// behind the live edge are presented silently and the last second plays out
// as it happened.
describe('CatchUpQuiet', () => {
  function run(held: number, ticks: number): boolean[] {
    const q = new CatchUpQuiet();
    q.begin(held);
    return Array.from({ length: ticks }, () => q.next());
  }

  it('GH-2958: a batch begun quiet throughout is quiet on every tick, a backlog or none; the next plain batch plays again', () => {
    const q = new CatchUpQuiet();
    q.begin(2, true);
    expect([q.next(), q.next(), q.next()]).toEqual([true, true, true]);
    q.begin(0, true);
    expect(q.next()).toBe(true);
    q.begin(2);
    expect([q.next(), q.next()]).toEqual([false, false]);
  });

  it('a batch of 100 held frames is quiet until 20 are left behind the tick, then plays', () => {
    const out = run(100, 100);
    // The tick with 21 held (20 behind it) is the first that plays.
    expect(out.indexOf(false)).toBe(100 - (QUIET_BEHIND_TICKS + 1));
    expect(out.filter((q) => q).length).toBe(100 - (QUIET_BEHIND_TICKS + 1));
    expect(out.slice(out.indexOf(false)).every((q) => !q)).toBe(true);
  });
  it('a 12,000-tick replay is quiet for all but its last second', () => {
    const out = run(12_000, 12_000);
    expect(out.filter((q) => !q).length).toBe(QUIET_BEHIND_TICKS + 1);
    expect(out.slice(0, 11_000).every((q) => q)).toBe(true);
  });
  it('ordinary play is never quiet: the live seat holds a handful of frames at most', () => {
    for (const held of [0, 1, 2, 4, 8, 21]) expect(run(held, held + 3).some((q) => q), `held ${held}`).toBe(false);
  });
  it('one past the line is the smallest backlog that mutes its first tick', () => {
    expect(run(QUIET_BEHIND_TICKS + 1, 1)).toEqual([false]);
    expect(run(QUIET_BEHIND_TICKS + 2, 2)).toEqual([true, false]);
  });
  it('a bad backlog (NaN, negative) reads as none, and running past the end stays live', () => {
    expect(run(Number.NaN, 3)).toEqual([false, false, false]);
    expect(run(-5, 3)).toEqual([false, false, false]);
    expect(run(2, 10).every((q) => !q)).toBe(true);
  });
  it('each batch starts from its own backlog', () => {
    const q = new CatchUpQuiet();
    q.begin(500);
    expect(q.next()).toBe(true);
    q.begin(0);
    expect(q.next()).toBe(false);
  });
});

describe('main.ts wires the quiet catch-up', () => {
  const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  const tick = main.slice(main.indexOf('const runTick = (): void => {'), main.indexOf('intelMoments?.beforeTick(sim);') + 400);
  it('stepFrames starts each batch from the room\'s backlog, and 0 outside a room', () => {
    const step = main.slice(main.indexOf('const stepFrames = (maxTicks: number, hidden = false): number => {'), main.indexOf('const { ran, dropped } = runFrames'));
    // GH-2958: a hidden-tab batch is quiet throughout.
    expect(step).toContain('catchUpQuiet.begin(room?.behind() ?? 0, hidden);');
  });
  it('runTick asks once per tick, drops the renderer\'s bursts, and mutes audio and voice', () => {
    expect(tick).toContain('tickQuiet = catchUpQuiet.next();');
    const body = main.slice(main.indexOf('const runTick = (): void => {'), main.indexOf('// PA-25: a Free Play sandbox has no runtime'));
    expect(body).toContain('renderer.setQuiet?.(tickQuiet);');
    expect(body).toContain('renderer.setQuiet?.(false);');
    expect(body).toContain('if (!tickQuiet) audio.onEvents(events, sim);');
    expect(body).toContain('if (!tickQuiet) voice.onTick(events);');
    expect(body.indexOf('renderer.setQuiet?.(tickQuiet);')).toBeLessThan(body.indexOf('renderer.onEvents(events);'));
    expect(body.indexOf('renderer.onEvents(events);')).toBeLessThan(body.indexOf('renderer.setQuiet?.(false);'));
  });
  it('the mission voice and the alert layer stand down too, the alert\'s state still kept', () => {
    expect(main).toContain('if (!tickQuiet) voice.onMission(missionEvents, [...intelAnnounce, ...medicCallInputs(');
    const alerts = main.slice(main.indexOf('const announceAlerts = '), main.indexOf('// --- fixed-tick loop'));
    expect(alerts.indexOf('alertState = result.state;')).toBeLessThan(alerts.indexOf('if (tickQuiet) return;'));
    expect(alerts.indexOf('if (tickQuiet) return;')).toBeLessThan(alerts.indexOf('audio.playCue(cue)'));
  });
});

describe('GH-2958 measurement seam: the budget of a seat the room is stalled behind', () => {
  const behind1 = { kind: 'stalled', reason: 'behind', seat: 1 } as const;
  it('stalled behind THIS seat, far behind, spends the larger budget', () => {
    // 30 held at 2 ms a tick: 12 ms fits 6, 40 ms fits 20.
    expect(roomTickCap(behind1, 2, 30)).toBe(6);
    expect(roomTickCap(behind1, 2, 30, { seat: 1, budgetMs: 40 })).toBe(20);
  });
  it('stalled behind the OTHER seat, or gone, or live: the shipped budget', () => {
    expect(roomTickCap(behind1, 2, 30, { seat: 0, budgetMs: 40 })).toBe(6);
    expect(roomTickCap({ kind: 'stalled', reason: 'gone', seat: 1 }, 2, 30, { seat: 1, budgetMs: 40 })).toBe(6);
    expect(roomTickCap({ kind: 'live', behind: 30 }, 2, 30, { seat: 1, budgetMs: 40 })).toBe(6);
  });
  afterEach(() => { vi.unstubAllEnvs(); });
  it('a production build never reads &catchup=', () => {
    vi.stubEnv('DEV', false);
    expect(import.meta.env.DEV).toBe(false);
    expect(waitedOnBudgetOf(new URLSearchParams('catchup=40'))).toBeNull();
  });
  it('reads &catchup= as 13-100 ms, anything else as absent', () => {
    vi.stubEnv('DEV', true);
    const of = (q: string): number | null => waitedOnBudgetOf(new URLSearchParams(q));
    expect([of('catchup=40'), of('catchup=100'), of('catchup=13')]).toEqual([40, 100, 13]);
    expect([of(''), of('catchup=12'), of('catchup=101'), of('catchup=4'), of('catchup=40ms'), of('catchup=1000')]).toEqual([null, null, null, null, null, null]);
  });
});

describe('GH-3080: while the room waits on THIS seat\'s replay, the frame goes to the replay', () => {
  const behind1 = { kind: 'stalled', reason: 'behind', seat: 1 } as const;
  it('the constants: a 100 ms batch, the battlefield drawn every 500 ms', () => {
    expect([REPLAY_BUDGET_MS, REPLAY_DRAW_EVERY_MS]).toEqual([100, 500]);
  });
  it('a slow seat (10 ms a tick, a 20x computer) runs 10 ticks a frame where the shipped budget gave it the floor of 4', () => {
    expect(roomTickCap(behind1, 10, 6000)).toBe(MAX_CATCHUP_TICKS);
    const plan = replayFrame(behind1, 1, 6000, 100, null);
    expect(plan).toEqual({ draw: false, waitedOn: { seat: 1, budgetMs: REPLAY_BUDGET_MS } });
    expect(roomTickCap(behind1, 10, 6000, plan.waitedOn)).toBe(10);
  });
  it('drawn every REPLAY_DRAW_EVERY_MS, and that frame keeps the shipped budget, so it is never a long one', () => {
    expect(replayFrame(behind1, 1, 6000, REPLAY_DRAW_EVERY_MS - 1, null).draw).toBe(false);
    expect(replayFrame(behind1, 1, 6000, REPLAY_DRAW_EVERY_MS, null)).toEqual({ draw: true, waitedOn: undefined });
  });
  it('anything else is today\'s frame: drawn, the shipped budget', () => {
    const today = { draw: true, waitedOn: undefined };
    expect(replayFrame({ kind: 'stalled', reason: 'behind', seat: 0 }, 1, 6000, 100, null)).toEqual(today);   // the other seat's
    expect(replayFrame({ kind: 'stalled', reason: 'gone', seat: 1 }, 1, 6000, 100, null)).toEqual(today);
    expect(replayFrame({ kind: 'live', behind: 6000 }, 1, 6000, 100, null)).toEqual(today);
    expect(replayFrame({ kind: 'paused', seat: 0, untilMs: 1 }, 1, 6000, 100, null)).toEqual(today);
    expect(replayFrame(behind1, null, 6000, 100, null)).toEqual(today);   // a spectator
    // The last second of the replay plays out drawn, as the quiet catch-up lets it sound (QUIET_BEHIND_TICKS).
    expect(replayFrame(behind1, 1, QUIET_BEHIND_TICKS, 100, null)).toEqual(today);
    expect(replayFrame(behind1, 1, QUIET_BEHIND_TICKS + 1, 100, null).draw).toBe(false);
  });
  it('while the player uses the page (a pointer, a key, the wheel in the last REPLAY_INPUT_HOLD_MS), every frame is today\'s: what they click is what they see', () => {
    expect(REPLAY_INPUT_HOLD_MS).toBe(500);
    const today = { draw: true, waitedOn: undefined };
    expect(replayFrame(behind1, 1, 6000, 100, null, 0)).toEqual(today);
    expect(replayFrame(behind1, 1, 6000, 100, null, REPLAY_INPUT_HOLD_MS - 1)).toEqual(today);
    expect(replayFrame(behind1, 1, 6000, 100, null, REPLAY_INPUT_HOLD_MS)).toEqual({ draw: false, waitedOn: { seat: 1, budgetMs: REPLAY_BUDGET_MS } });
    expect(replayFrame(behind1, 1, 6000, 100, null)).toEqual({ draw: false, waitedOn: { seat: 1, budgetMs: REPLAY_BUDGET_MS } });   // never
  });
  it('the DEV seam still sets the batch, for a measurement', () => {
    expect(replayFrame(behind1, 1, 6000, 100, 40)).toEqual({ draw: false, waitedOn: { seat: 1, budgetMs: 40 } });
  });
});

describe('GH-3080: the replay batch starts small and grows with what was measured', () => {
  const behind1 = { kind: 'stalled', reason: 'behind', seat: 1 } as const;
  const waited = { seat: 1, budgetMs: 100 };
  it('a first batch on the pessimistic seed (2 ms) at a real 10 ms a tick runs at most twice the last batch, not 50 ticks (500 ms)', () => {
    expect(roomTickCap(behind1, 2, 6000, waited)).toBe(50);                       // what the seed alone gives
    expect(replayBatchCap(behind1, 2, 6000, waited, null)).toBe(MAX_CATCHUP_TICKS);   // nothing measured yet: the floor
    expect(replayBatchCap(behind1, 2, 6000, waited, { ran: 4, msPerTick: 10 })).toBe(8);
  });
  it('the last measured cost per tick wins over a lower average, so the batch fits the budget at once', () => {
    expect(replayBatchCap(behind1, 2, 6000, waited, { ran: 8, msPerTick: 10 })).toBe(10);
    expect(replayBatchCap(behind1, 2, 6000, waited, { ran: 40, msPerTick: 10 })).toBe(10);
    expect(replayBatchCap(behind1, 20, 6000, waited, { ran: 40, msPerTick: 10 })).toBe(5);   // a higher average still wins
  });
  it('a fast seat still grows to its full batch, doubling', () => {
    expect(replayBatchCap(behind1, 1, 6000, waited, { ran: 4, msPerTick: 1 })).toBe(8);
    expect(replayBatchCap(behind1, 1, 6000, waited, { ran: 64, msPerTick: 1 })).toBe(100);
  });
  it('outside the replay it is today\'s cap, whatever was measured', () => {
    expect(replayBatchCap(behind1, 2, 6000, undefined, { ran: 4, msPerTick: 10 })).toBe(roomTickCap(behind1, 2, 6000));
    const live = { kind: 'live', behind: 6000 } as const;
    expect(replayBatchCap(live, 2, 6000, undefined, null)).toBe(6);
  });
});
