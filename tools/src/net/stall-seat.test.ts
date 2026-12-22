/**
 * The pure parts of `net:stall-seat` (GH-2958 part 2), and the fault proxy on a real loopback socket. Literal oracles.
 */
import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { CELLS, chargeStall, frameSummary, newLedger, parseArgs, releaseAt, seededRandom, startFaultProxy } from './stall-seat';

describe('parseArgs', () => {
  it('defaults to the first round (1x clean, 6x and 20x bad), 10 minutes', () => {
    const a = parseArgs([]);
    expect('error' in a ? a.error : a.cells.map((c) => [c.id, c.throttle, c.faults === null])).toEqual([[1, 1, true], [4, 6, false], [6, 20, false]]);
    expect('error' in a ? 0 : a.minutes).toBe(10);
  });
  it('takes a subset, and refuses what it does not know', () => {
    const a = parseArgs(['--', '--cells=6,8', '--minutes=3', '--port=5268']);
    expect('error' in a ? a.error : [a.cells.map((c) => c.id), a.minutes]).toEqual([[6, 8], 3]);
    for (const bad of [['--cells=9'], ['--cells=1,1'], ['--minutes=0'], ['--minutes=26'], ['--speed=2'], ['--cells=']]) expect('error' in parseArgs(bad)).toBe(true);
  });
  it('the brief\'s cells: 1 clean at 1x, 7 and 8 the 40 ms budget at 10x and 20x', () => {
    expect(CELLS.map((c) => [c.id, c.throttle, c.faults === null, c.catchupMs])).toEqual([
      [1, 1, true, null], [2, 1, false, null], [3, 4, false, null], [4, 6, false, null], [5, 10, false, null], [6, 20, false, null], [7, 10, false, 40], [8, 20, false, 40],
    ]);
  });
});

describe('releaseAt: the fault schedule keeps the order, as TCP does', () => {
  const f = { delayMs: 300, lossP: 0.02, retransmitMs: 1000 };
  it('a chunk leaves after the delay', () => { expect(releaseAt(1000, 0, f, false, 0)).toBe(1300); });
  it('a lost chunk leaves after its retransmit, and the next waits behind it', () => {
    const lost = releaseAt(1000, 0, f, true, 0);
    expect(lost).toBe(2300);
    expect(releaseAt(1010, lost, f, false, 0)).toBe(2300);
  });
  it('nothing leaves inside an outage', () => { expect(releaseAt(1000, 0, f, false, 11_000)).toBe(11_000); });
  it('the loss draw is seeded: the same faults every run', () => {
    const a = seededRandom(7);
    const b = seededRandom(7);
    const xs = Array.from({ length: 5 }, () => a());
    expect(Array.from({ length: 5 }, () => b())).toEqual(xs);
    const r = seededRandom(2958);
    const n = Array.from({ length: 10_000 }, () => r()).filter((x) => x < 0.02).length;
    expect(n).toBeGreaterThan(150);
    expect(n).toBeLessThan(250);
  });
});

describe('chargeStall: the room\'s own stall, charged to the seat it names', () => {
  const stalled = (seat: 0 | 1, reason: 'behind' | 'gone') => ({ status: 'stalled', stall: { seat, reason }, pause: null });
  const running = { status: 'running', stall: null, pause: null };
  it('charges each reading to its seat and reason, and keeps the longest', () => {
    const l = newLedger();
    chargeStall(l, 50, 50, running);
    chargeStall(l, 100, 50, stalled(1, 'behind'));
    chargeStall(l, 150, 50, stalled(1, 'behind'));
    chargeStall(l, 200, 50, running);
    chargeStall(l, 250, 50, stalled(1, 'gone'));
    chargeStall(l, 300, 50, stalled(0, 'behind'));
    expect(l.bySeat).toEqual([{ behind: 50, gone: 0 }, { behind: 100, gone: 50 }]);
    expect(l.longest).toEqual([50, 100]);
  });
  it('one unbroken spell is one stall, whatever its reason becomes; another seat\'s breaks it', () => {
    const l = newLedger();
    chargeStall(l, 50, 50, stalled(1, 'behind'));
    chargeStall(l, 100, 50, stalled(1, 'gone'));
    chargeStall(l, 150, 50, stalled(1, 'gone'));
    expect(l.longest[1]).toBe(150);
    chargeStall(l, 200, 50, stalled(0, 'behind'));
    chargeStall(l, 250, 50, stalled(1, 'behind'));
    expect(l.longest[1]).toBe(150);
    expect(l.bySeat[1]).toEqual({ behind: 100, gone: 100 });
  });
  it('a pause charges nobody', () => {
    const l = newLedger();
    chargeStall(l, 50, 50, { status: 'stalled', stall: { seat: 1, reason: 'behind' }, pause: { seat: 0 } });
    expect(l.bySeat).toEqual([{ behind: 0, gone: 0 }, { behind: 0, gone: 0 }]);
    expect(l.pausedMs).toBe(50);
  });
});

describe('frameSummary', () => {
  it('reads the intervals between presented frames', () => {
    expect(frameSummary([0, 16, 32, 332, 348])).toEqual({ frames: 4, p50: 16, p95: 300, max: 300, over250: 1 });
    expect(frameSummary([5])).toEqual({ frames: 0, p50: 0, p95: 0, max: 0, over250: 0 });
  });
});

describe('the fault proxy, on a real loopback socket', () => {
  it('delays each way, keeps the order, and holds both ways in an outage with the socket open', async () => {
    const echo = createServer((s) => { s.on('data', (d) => s.write(d)); });
    await new Promise<void>((r) => echo.listen(0, '127.0.0.1', () => r()));
    const addr = echo.address();
    const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
    const proxy = await startFaultProxy(`http://127.0.0.1:${port}`, { delayMs: 100, lossP: 0, retransmitMs: 0 }, 1);
    const { connect } = await import('node:net');
    const c = connect(Number(new URL(proxy.url).port), '127.0.0.1');
    await new Promise<void>((r) => c.on('connect', () => r()));
    const got: { s: string; at: number }[] = [];
    c.on('data', (d) => got.push({ s: d.toString(), at: Date.now() }));
    const t0 = Date.now();
    c.write('a');
    await new Promise((r) => setTimeout(r, 400));
    expect(got.map((g) => g.s).join('')).toBe('a');
    expect((got[0]?.at ?? 0) - t0).toBeGreaterThanOrEqual(195); // 100 each way
    proxy.outage(600);
    const t1 = Date.now();
    c.write('b');
    c.write('c');
    await new Promise((r) => setTimeout(r, 1200));
    expect(got.map((g) => g.s).join('')).toBe('abc');
    expect((got[1]?.at ?? 0) - t1).toBeGreaterThanOrEqual(595);
    expect(c.destroyed).toBe(false);
    // A new cell: no faults from here on.
    proxy.setFaults(null, 2);
    const t2 = Date.now();
    c.write('d');
    await new Promise((r) => setTimeout(r, 100));
    expect(got.map((g) => g.s).join('')).toBe('abcd');
    expect((got.at(-1)?.at ?? 0) - t2).toBeLessThan(90);
    c.destroy();
    await proxy.close();
    await new Promise<void>((r) => echo.close(() => r()));
  });
});
