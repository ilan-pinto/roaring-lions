// The pure parts of `pnpm net:rejoin-measure` (snapshot S4 T1C): the argument
// parser, the phase arithmetic and the frozen-gap reader. The tool itself
// opens a Metal browser and never runs in CI. Oracles are literals.
import { describe, expect, it } from 'vitest';
import type { NetStats } from '@lions/net';
import type { ProducerStats } from '../../../packages/app/src/net/snapshot-producer';
import { LATE_TICKS, MEASURE_WINDOW_MS, chargedOf, formatTable, openSchedule, replayLine, replaySpeed, frozenOf, isMetalRenderer, onFailures, onLines, parseArgs, phases, reloadUrl, framesLine, waitEndLine, longFrames, longFramesLine, reachDeadlineMs, reachTicks, restartDev, stallSummary, type OnReadings, type Room, type RoomResult } from './rejoin-measure';
import { chargeStall, newLedger } from './stall-ledger';

describe('parseArgs', () => {
  it('defaults to the plan\'s run: 6,000 and 24,000 ticks, mode off, a 50 ms tick, the browser on', () => {
    expect(parseArgs([])).toEqual({ ticks: [6000, 24000], modes: ['off'], throttles: [1], catchups: [null], tickMs: 50, out: null, shotDir: null, browser: true });
    expect(parseArgs(['--'])).toEqual({ ticks: [6000, 24000], modes: ['off'], throttles: [1], catchups: [null], tickMs: 50, out: null, shotDir: null, browser: true });
  });
  it('takes the options, sorts the ticks, and leaves --port to claimPort', () => {
    expect(parseArgs(['--', '--port=5300', '--ticks=24000,600', '--modes=off,on', '--throttle=20,1,6', '--tick-ms=2', '--out=/x/y.json', '--shot-dir=/x/shots', '--no-browser']))
      .toEqual({ ticks: [600, 24000], modes: ['off', 'on'], throttles: [1, 6, 20], catchups: [null], tickMs: 2, out: '/x/y.json', shotDir: '/x/shots', browser: false });
  });
  it('refuses a bad --ticks, an unknown mode, a bad --tick-ms and an unknown option', () => {
    expect(parseArgs(['--ticks=abc'])).toHaveProperty('error');
    expect(parseArgs(['--ticks=6000,'])).toHaveProperty('error');
    expect(parseArgs(['--ticks=50'])).toHaveProperty('error');
    expect(parseArgs(['--ticks=30000'])).toHaveProperty('error');
    expect(parseArgs(['--ticks=6000,6000'])).toHaveProperty('error');
    expect(parseArgs(['--modes=snap'])).toEqual({ error: expect.stringContaining('unknown mode "snap"') });
    expect(parseArgs(['--modes=on,on'])).toEqual({ error: expect.stringContaining('distinct') });
    expect(parseArgs(['--shot-dir'])).toHaveProperty('error');
    expect(parseArgs(['--modes=off,snap'])).toHaveProperty('error');
    expect(parseArgs(['--modes=off,off'])).toEqual({ error: expect.stringContaining('distinct') });
    expect(parseArgs(['--tick-ms=0'])).toHaveProperty('error');
    expect(parseArgs(['--bogus'])).toEqual({ error: expect.stringContaining('unknown option --bogus') });
    // GH-2958 part 2: the throttle is 1-40, whole, distinct.
    for (const bad of ['--throttle=0', '--throttle=41', '--throttle=2.5', '--throttle=6,6', '--throttle=', '--throttle=6,']) expect(parseArgs([bad])).toHaveProperty('error');
    expect(parseArgs(['--throttle=40'])).toMatchObject({ throttles: [40] });
    // GH-3080: the catch-up budget through the app's dev seam, a room for each; 12 is the shipped budget (no seam).
    expect(parseArgs(['--catchup=100,12'])).toMatchObject({ catchups: [null, 100] });
    expect(parseArgs(['--catchup=13'])).toMatchObject({ catchups: [13] });
    for (const bad of ['--catchup=11', '--catchup=101', '--catchup=40,40', '--catchup=12,12', '--catchup=', '--catchup=4.5']) expect(parseArgs([bad])).toHaveProperty('error');
    expect(reloadUrl('http://o', 'ABC', null)).toBe('http://o/free-play/tel_marum?net=ABC&seat=1');
    expect(reloadUrl('http://o', 'ABC', 60)).toBe('http://o/free-play/tel_marum?net=ABC&seat=1&catchup=60');
    expect(parseArgs(['--ticks'])).toHaveProperty('error');
  });
});

describe('phases', () => {
  it('splits a recorded timeline: boot, time to live, and the replay phase between them', () => {
    // Navigation at 1,000; __lions defined at 3,200; live at 15,200 (ms on one clock).
    expect(phases({ navAt: 1000, bootAt: 3200, liveAt: 15_200 })).toEqual({ bootMs: 2200, liveMs: 14_200, replayMs: 12_000 });
  });
  it('is null when the page never booted or never went live', () => {
    expect(phases({ navAt: 1000, bootAt: null, liveAt: null })).toBeNull();
    expect(phases({ navAt: 1000, bootAt: 3200, liveAt: null })).toBeNull();
  });
});

describe('frozenOf', () => {
  // Seat 0 sampled around a reload at t = 1,000, live at t = 1,900; a room tick is 50 ms.
  // Frames flow to t = 1,000 (tick 100), stop until t = 1,600 (tick 101), stop
  // again until t = 1,800 (tick 102), then one 100 ms step (tick 103 at 1,900).
  const samples = [
    { t: 1000, tick: 100 }, { t: 1100, tick: 100 }, { t: 1300, tick: 100 }, { t: 1590, tick: 100 },
    { t: 1600, tick: 101 }, { t: 1650, tick: 101 }, { t: 1700, tick: 101 },
    { t: 1800, tick: 102 }, { t: 1850, tick: 102 }, { t: 1900, tick: 103 },
  ];
  it('reads the longest stretch with no new frame, the tick before it, and the total held still', () => {
    const f = frozenOf(samples, 1000, 1900, 50);
    expect(f.longestMs).toBe(600);
    expect(f.longestRoomTicks).toBe(12);
    expect(f.tickBeforeLongest).toBe(100);
    // 600 ms and 200 ms count; the final 100 ms (1,800 to 1,900) is two room ticks, under the 3-tick bar.
    expect(f.totalMs).toBe(800);
    expect(f.totalRoomTicks).toBe(16);
  });
  it('closes a stretch still open at live, and ignores samples outside the window', () => {
    const f = frozenOf([{ t: 500, tick: 7 }, { t: 1000, tick: 100 }, { t: 1500, tick: 100 }, { t: 2500, tick: 150 }], 1000, 2000, 50);
    expect(f.longestMs).toBe(1000);
    expect(f.tickBeforeLongest).toBe(100);
    expect(frozenOf([], 1000, 2000, 50)).toEqual({ longestMs: 0, longestRoomTicks: 0, tickBeforeLongest: 0, totalMs: 0, totalRoomTicks: 0 });
  });
});

describe('isMetalRenderer', () => {
  it('accepts the ANGLE Metal string and refuses SwiftShader and the no-GPU markers', () => {
    expect(isMetalRenderer('ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)')).toBe(true);
    expect(isMetalRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)')).toBe(false);
    expect(isMetalRenderer('no-webgl')).toBe(false);
    expect(isMetalRenderer('no-debug-renderer-info')).toBe(false);
    expect(isMetalRenderer('')).toBe(false);
  });
});

describe('restartDev', () => {
  /** A dev server fake: `up` is whether the port answers; stopping it takes `lag` probes to go quiet. */
  function fake(opts: { startReturns: (n: number) => string | null; lag?: number }) {
    const log: string[] = [];
    let up = false;
    let probesLeft = 0;
    let starts = 0;
    return {
      log,
      deps: {
        start: async () => { const h = opts.startReturns(starts++); log.push(`start ${h}`); up = true; return h; },
        stop: (h: string) => { log.push(`stop ${h}`); probesLeft = opts.lag ?? 0; if (probesLeft === 0) up = false; },
        isUp: async () => { if (probesLeft > 0 && --probesLeft === 0) up = false; return up; },
        sleep: async () => {},
      },
    };
  }
  it('stops the last mode\'s server before starting the next, and returns the NEW handle', async () => {
    const f = fake({ startReturns: (n) => `dev${n}` });
    const first = await restartDev<string>(null, f.deps);
    const second = await restartDev(first, f.deps);
    expect(second).toBe('dev1');
    expect(f.log).toEqual(['start dev0', 'stop dev0', 'start dev1']);
  });
  it('waits for the old port to go quiet, so the next start is not a reuse of the dying server', async () => {
    const f = fake({ startReturns: (n) => `dev${n}`, lag: 3 });
    const first = await restartDev<string>(null, f.deps);
    await restartDev(first, f.deps);
    expect(f.log).toEqual(['start dev0', 'stop dev0', 'start dev1']);
  });
  it('refuses a null start (a server this run did not start, proxying the wrong relay) rather than returning a null handle', async () => {
    const f = fake({ startReturns: () => null });
    await expect(restartDev<string>(null, f.deps)).rejects.toThrow(/did not start/);
  });
  it('gives up when the old server never goes quiet', async () => {
    const deps = { start: async () => 'x', stop: () => {}, isUp: async () => true, sleep: async () => {} };
    await expect(restartDev<string>('old', deps, -1)).rejects.toThrow(/still answers/);
  });
});

describe('seat 0 stalls', () => {
  const stats = (gone: number, goneMs: number, behind: number, behindMs: number): NetStats => ({
    hashOk: { count: 0, lastTick: null },
    stalls: { gone: { count: gone, longestMs: goneMs }, behind: { count: behind, longestMs: behindMs } } as NetStats['stalls'],
    reconnects: { count: 0, lastOutageMs: null, lastReplayMs: null },
    desyncTick: null,
  });
  it('summarises gone and behind', () => {
    expect(stallSummary(stats(1, 1455.4, 2, 3910))).toBe('gone 1 (longest 1455 ms), behind 2 (longest 3910 ms)');
    expect(stallSummary(null)).toBe('not read');
  });
  it('prints the reading taken at live beside the baseline from the drop', () => {
    const row: RoomResult = {
      mode: 'off', ticks: 6000, throttle: 20, catchup: null, charged: { gone: 31_250, behind: 92_400, longest: 123_650 }, code: 'ABCDEF', skipped: null, seat0TickAtDrop: 6000, seat1TickAtDrop: 6000,
      boot: { bootMs: 1, liveMs: 3, replayMs: 2 }, frozen: { longestMs: 1, longestRoomTicks: 0, tickBeforeLongest: 0, totalMs: 1, totalRoomTicks: 0 },
      browserNet: null, firstSeen: null, tickCountAtLive: 6039,
      seat0Stats: stats(0, 0, 0, 0), seat0StatsAtLive: stats(0, 0, 1, 1455),
      consoleErrors: [], load: { start: 1, end: 1 }, snapshot: null,
      replay: { fromTick: 0, fromAt: 10_000, toTick: 6039, toAt: 16_000, target: 6039 },
    };
    const out = formatTable([row], 'gpu', 'conditions');
    expect(out).toContain('  replay: tick 6039 of 6039 after 6 s of readings (from tick 0), 1007 ticks/s\n');
    expect(out).toContain('seat 0 stalls at live: gone 0 (longest 0 ms), behind 1 (longest 1455 ms)');
    expect(out).toContain('(at the drop: gone 0 (longest 0 ms), behind 0 (longest 0 ms))');
    // GH-2958 part 2: the throttle in the heading, and the room's own stall split into the boot and the replay.
    expect(out).toContain('off @ 6000 ticks, 20x CPU (room ABCDEF');
    expect(formatTable([{ ...row, catchup: 60 }], 'gpu', 'c')).toContain('off @ 6000 ticks, 20x CPU, catch-up 60 ms (room ABCDEF');
    expect(formatTable([{ ...row, catchup: 60, boot: null, frozen: null, skipped: 'x' }], 'gpu', 'c')).toContain('off @ 6000, 20x, catch-up 60 ms (seat 0');
    expect(out).toContain('room charged seat 1: gone 31.3 s (the boot, on the disconnect clock), behind 92.4 s (the replay), longest 123.7 s');
    const ended = formatTable([{ ...row, boot: null, frozen: null, skipped: 'the room ended (forfeit) during the reload', charged: { gone: 60_000, behind: 0, longest: 60_000 } }], 'gpu', 'c');
    expect(ended).toContain('off @ 6000, 20x (seat 0 at 6000, seat 1 at 6000): NOT MEASURED -- the room ended (forfeit) during the reload; room charged seat 1: gone 60.0 s');
    expect(formatTable([{ ...row, boot: null, frozen: null, seat0TickAtDrop: null, seat1TickAtDrop: null, skipped: 'no client' }], 'gpu', 'c')).toContain('off @ 6000, 20x: NOT MEASURED -- no client');
    // A run cut off at the time limit still gives the speed, and what is left at it.
    const cut = formatTable([{ ...row, boot: null, frozen: null, skipped: 'the browser was not live 600 s after navigation (booted: true)', replay: { fromTick: 0, fromAt: 2_000, toTick: 12_000, toAt: 602_000, target: 28_800 } }], 'gpu', 'c');
    expect(cut).toContain('  replay: tick 12000 of 28800 after 600 s of readings (from tick 0), 20 ticks/s; at that speed about 840 s more to reach the room (a linear estimate)');
    // GH-3080: the page's frames while it replayed, measured or cut off alike; absent, nothing is printed for a cut run.
    const frames = { frames: 120, p50: 100.4, p95: 212.6, max: 240.2, over250: 0 };
    expect(formatTable([{ ...row, frames }], 'gpu', 'c')).toContain('\n  frames while replaying: 120, p50 100.4 p95 212.6 max 240 ms, 0 over 250 ms\n');
    expect(formatTable([{ ...row, frames, boot: null, frozen: null, skipped: 'x' }], 'gpu', 'c')).toContain('\n  frames while replaying: 120, p50 100.4 p95 212.6 max 240 ms, 0 over 250 ms');
    expect(cut).not.toContain('frames while replaying');
    expect(out).toContain('  frames while replaying: not read');
    expect(framesLine({ frames: 0, p50: 0, p95: 0, max: 0, over250: 0 }, '')).toBe('frames while replaying: not read');
    // GH-3080: when the long frames fall, in seconds since the start of the replay.
    expect(longFrames([1000, 1016, 1549, 1565, 2515, 2531], 1000)).toEqual([{ atMs: 16, ms: 533 }, { atMs: 565, ms: 950 }]);
    expect(longFrames([1000, 1250, 1500], 1000)).toEqual([]);
    expect(longFramesLine([{ atMs: 16, ms: 533 }, { atMs: 565, ms: 950 }], '  ')).toBe('  frames over 250 ms at: 0.0 s (533 ms), 0.6 s (950 ms) after the replay began');
    expect(longFramesLine([], '')).toBe('frames over 250 ms at: none');
    expect(longFramesLine(Array.from({ length: 14 }, (_, i) => ({ atMs: i * 1000, ms: 300 })), '')).toContain('11.0 s (300 ms), and 2 more');
    expect(formatTable([{ ...row, longFrames: [{ atMs: 2_000, ms: 400 }] }], 'gpu', 'c')).toContain('\n  frames over 250 ms at: 2.0 s (400 ms) after the replay began');
    // GH-3080: the end of the room's wait, its own column: a very slow page that never meets the live test still has one.
    expect(formatTable([{ ...row, waitEndMs: 84_360, boot: null, frozen: null, skipped: 'the browser was not live 600 s after navigation (booted: true)' }], 'gpu', 'c'))
      .toContain('\n  room\'s wait on it ended 84.4 s after navigation');
    expect(formatTable([{ ...row, waitEndMs: 9_000 }], 'gpu', 'c')).toContain('\n  room\'s wait on it ended 9.0 s after navigation\n');
    expect(waitEndLine({ waitEndMs: null }, '')).toBe("room's wait on it: no stall ended during the reading");
    expect(waitEndLine({}, '')).toBe("room's wait on it: not read");
    expect(cut).not.toContain("room's wait");
  });

  it('replaySpeed: ticks a second over the readings, and the seconds left at that speed; null when too short to time', () => {
    expect(replaySpeed({ fromTick: 100, fromAt: 0, toTick: 3100, toAt: 2000, target: 6100 })).toEqual({ ticksPerS: 1500, remainingS: 2 });
    expect(replaySpeed({ fromTick: 0, fromAt: 0, toTick: 500, toAt: 1000, target: 400 })).toEqual({ ticksPerS: 500, remainingS: 0 });
    expect(replaySpeed({ fromTick: 0, fromAt: 0, toTick: 500, toAt: 999, target: 900 })).toBeNull();
    expect(replaySpeed({ fromTick: 7, fromAt: 0, toTick: 7, toAt: 5000, target: 900 })).toBeNull();
    expect(replayLine(null, '  ')).toBe('  replay: no tick reading');
    expect(replayLine({ fromTick: 0, fromAt: 0, toTick: 9, toAt: 500, target: 900 }, '')).toBe('replay: tick 9 of 900 after 0.5 s of readings (from tick 0), too short to time');
  });

  it('chargedOf reads seat 1 alone from the ledger', () => {
    const l = newLedger();
    chargeStall(l, 1000, 1000, { status: 'stalled', stall: { reason: 'gone', seat: 1 }, pause: null });
    chargeStall(l, 3000, 2000, { status: 'stalled', stall: { reason: 'behind', seat: 1 }, pause: null });
    chargeStall(l, 3500, 500, { status: 'stalled', stall: { reason: 'behind', seat: 0 }, pause: null });
    expect(chargedOf(l)).toEqual({ gone: 1000, behind: 2000, longest: 3000 });
  });
});

describe('mode on: onFailures', () => {
  const prod = (over: Partial<ProducerStats> = {}): ProducerStats => ({ encodes: 5, lastEncodeMs: 12.3, stored: 2, held: 3, recorded: 0, mismatch: 0, refused: 0, failed: 0, skipped: {}, ...over });
  const good = { rejoin: { path: 'snapshot', from: 4800, restoreMs: 140 }, browserProducer: prod(), seat0: prod(), seat1AtDrop: prod({ stored: 0, held: 0, recorded: 4 }) };
  it('is empty for a snapshot rejoin with accepted uploads and no mismatch', () => {
    expect(onFailures(good)).toEqual([]);
    expect(onFailures({ ...good, browserProducer: null })).toEqual([]);
  });
  it('names a fallback: the full path and its reason, or no rejoin at all', () => {
    expect(onFailures({ ...good, rejoin: { path: 'full', reason: 'none' } })).toEqual(['the browser\'s rejoin path was "full" (none), not "snapshot"']);
    expect(onFailures({ ...good, rejoin: null })).toEqual(['the browser reported no rejoin']);
  });
  it('counts stored + held + recorded and refuses any mismatch, on either seat and the browser', () => {
    expect(onFailures({ ...good, seat0: prod({ stored: 0, held: 0, recorded: 0 }) })).toEqual(['seat 0 has no accepted snapshot (stored + held + recorded is 0)']);
    expect(onFailures({ ...good, seat1AtDrop: prod({ mismatch: 1 }) })).toEqual(['seat 1 at the drop mismatch 1, not 0']);
    expect(onFailures({ ...good, browserProducer: prod({ mismatch: 2 }) })).toEqual(['the browser\'s producer mismatch 2, not 0']);
    expect(onFailures({ ...good, seat0: null })).toEqual(['seat 0 has no producer counters']);
  });
  it('prints the rejoin, the producers, the settle and the verdict', () => {
    const o: OnReadings = { ...good, restoreMs: 140, dead: { total: 31, explored: 4 }, settle: { pending: 0, taken: 31, wrecks: 20 }, shot: '/x/a.png', failures: [] };
    const text = onLines(o).join('\n');
    expect(text).toContain('rejoin: snapshot from 4800, restore 140 ms');
    expect(text).toContain('seat 0 stored 2 held 3 recorded 0 mismatch 0');
    expect(text).toContain('D4 settle: {"pending":0,"taken":31,"wrecks":20}; dead in the rejoiner\'s sim 31 (explored 4); screenshot /x/a.png');
    expect(text).not.toContain('NOT A SNAPSHOT REJOIN');
    expect(onLines({ ...o, failures: ['x'] }).join('\n')).toContain('NOT A SNAPSHOT REJOIN: x');
  });
});

describe('reachTicks: a room that never gets there is given up on (S4 review F11)', () => {
  // Two stub clients whose tick the test controls; the clock is virtual and moves only when the tool sleeps.
  function rig(ticks: { a: number; b: number }, status: { kind: string } = { kind: 'live' }, result: unknown = null) {
    const client = (get: () => number) => ({ tick: get, result: () => result, transport: { status: () => status } });
    const room = { ticks: 1000, players: [{ client: client(() => ticks.a) }, { client: client(() => ticks.b) }] } as unknown as Pick<Room, 'ticks' | 'players'>;
    let t = 0;
    let sleeps = 0;
    const clock = { now: () => t, sleep: async (ms: number) => { sleeps++; t += ms; if (sleeps > 100_000) throw new Error('never gave up'); } };
    return { room, clock };
  }
  it('the deadline is three times the real-time length and a minute', () => {
    expect(reachDeadlineMs(6000, 50)).toBe(960_000);
    expect(reachDeadlineMs(0, 50)).toBe(60_000);
  });
  it('stuck at tick 10: resolves with a reason after the deadline, not never', async () => {
    const { room, clock } = rig({ a: 10, b: 10 });
    const why = await reachTicks(room, 5000, clock);
    expect(why).toBe('seat 0 was at tick 10, seat 1 at 10, 5 s after the wait began: short of 1000');
  });
  it('a room that gets there resolves null, and a closed seat is named at once', async () => {
    expect(await reachTicks(rig({ a: 1000, b: 960 }).room, 5000, rig({ a: 0, b: 0 }).clock)).toBeNull();
    const closed = rig({ a: 3, b: 3 }, { kind: 'closed' });
    expect(await reachTicks(closed.room, 5000, closed.clock)).toBe('seat 0 is closed at tick 3');
  });
  it('a match already over is refused even at its tick count, and so is a closed seat there', async () => {
    const over = rig({ a: 1000, b: 1000 }, { kind: 'live' }, { winner: 0 });
    expect(await reachTicks(over.room, 5000, over.clock)).toBe('the match ended at tick 1000 (asked for 1000) ({"winner":0})');
    const closed = rig({ a: 1010, b: 1000 }, { kind: 'closed' });
    expect(await reachTicks(closed.room, 5000, closed.clock)).toBe('seat 0 is closed at tick 1010');
  });
  it('a room more than LATE_TICKS past its count is refused: it waited while another was measured', async () => {
    expect(LATE_TICKS).toBe(200);
    const late = rig({ a: 1201, b: 1201 });
    expect(await reachTicks(late.room, 5000, late.clock)).toBe('seat 0 is already at tick 1201, more than 200 past 1000: the room waited while another was measured');
    expect(await reachTicks(rig({ a: 1200, b: 1200 }).room, 5000, rig({ a: 0, b: 0 }).clock)).toBeNull();
  });
});

describe('openSchedule: each room reaches its tick count one measurement window after the one before it', () => {
  it('the window is 11 minutes', () => { expect(MEASURE_WINDOW_MS).toBe(660_000); });
  it('two rooms at 28,800 ticks: the second opens 11 minutes later; a later count that is already far enough opens at 0', () => {
    expect(openSchedule([28_800, 28_800], 50, 660_000)).toEqual([0, 660_000]);
    expect(openSchedule([6000, 24_000], 50, 660_000)).toEqual([0, 0]);
    // 6000 reaches at 300 s, so 9000 (natural 450 s) must wait to 960 s: opens at 510 s; the third follows at 1,620 s.
    expect(openSchedule([6000, 9000, 9000], 50, 660_000)).toEqual([0, 510_000, 1_170_000]);
  });
  it('without a browser every room opens at once', () => {
    expect(openSchedule([28_800, 28_800, 28_800], 50, 0)).toEqual([0, 0, 0]);
  });
});
