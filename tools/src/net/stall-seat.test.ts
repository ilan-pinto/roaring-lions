/**
 * The pure parts of `net:stall-seat` (GH-2958 part 2), and the fault proxy on a real loopback socket. Literal oracles.
 */
import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { CELLS, NETWORKS, chargeStall, frameSummary, newLedger, parseArgs, releaseAt, seededRandom, startFaultProxy, visibilityRefusal } from './stall-seat';

describe('parseArgs', () => {
  it('defaults to the first round (1x, 6x and 20x poor, 20x harsh), 10 minutes', () => {
    const a = parseArgs([]);
    expect('error' in a ? a.error : a.cells.map((c) => [c.id, c.throttle, c.net])).toEqual([[2, 1, 'poor'], [4, 6, 'poor'], [6, 20, 'poor'], [7, 20, 'harsh']]);
    expect('error' in a ? 0 : a.minutes).toBe(10);
  });
  it('takes a subset, and refuses what it does not know', () => {
    const a = parseArgs(['--', '--cells=6,8', '--minutes=3', '--port=5268']);
    expect('error' in a ? a.error : [a.cells.map((c) => c.id), a.minutes]).toEqual([[6, 8], 3]);
    for (const bad of [['--cells=10'], ['--cells=1,1'], ['--minutes=0'], ['--minutes=26'], ['--speed=2'], ['--cells=']]) expect('error' in parseArgs(bad)).toBe(true);
  });
  it('the cells: 1 clean at 1x; poor from 1x to 20x; harsh at 20x; 8 and 9 the 40 ms budget at 10x and 20x', () => {
    expect(CELLS.map((c) => [c.id, c.throttle, c.net, c.preset, c.hitchMs, c.outageMs, c.catchupMs])).toEqual([
      [1, 1, 'clean', null, 0, 0, null],
      [2, 1, 'poor', null, 5000, 10_000, null], [3, 4, 'poor', 'low', 5000, 10_000, null], [4, 6, 'poor', 'low', 5000, 10_000, null],
      [5, 10, 'poor', 'low', 5000, 10_000, null], [6, 20, 'poor', 'low', 5000, 10_000, null], [7, 20, 'harsh', 'low', 5000, 10_000, null],
      [8, 10, 'poor', 'low', 5000, 10_000, 40], [9, 20, 'poor', 'low', 5000, 10_000, 40],
    ]);
  });
  it('the networks: poor 100 ms each way and 0.5% held 300 ms; harsh 300 ms and 2% held 1 s; each cell carries its own', () => {
    expect(NETWORKS).toEqual({ poor: { delayMs: 100, lossP: 0.005, retransmitMs: 300 }, harsh: { delayMs: 300, lossP: 0.02, retransmitMs: 1000 } });
    expect(CELLS.map((c) => c.faults)).toEqual([null, ...Array.from({ length: 5 }, () => ({ delayMs: 100, lossP: 0.005, retransmitMs: 300 })), { delayMs: 300, lossP: 0.02, retransmitMs: 1000 }, { delayMs: 100, lossP: 0.005, retransmitMs: 300 }, { delayMs: 100, lossP: 0.005, retransmitMs: 300 }]);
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

describe('visibilityRefusal: a page that is not visible stops the cell', () => {
  it('visible all along: no refusal', () => { expect(visibilityRefusal('visible', null)).toBeNull(); });
  it('hidden now', () => { expect(visibilityRefusal('hidden', null)).toBe('the page was hidden'); });
  it('hidden once since live, visible again', () => { expect(visibilityRefusal('visible', 12_345)).toBe('the page was hidden at 12.3 s and came back'); });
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
  // RL Old Mac's check (23 Dec): numbered chunks through held chunks. A timer per chunk let Node fire chunks due in the
  // same millisecond out of order, which TCP never does, and the game saw a gap and reconnected.
  it('numbered chunks come out in order through loss and delay, as TCP keeps them', async () => {
    const got: Buffer[] = [];
    const sink = createServer((s) => { s.on('data', (d) => got.push(Buffer.from(d))); });
    await new Promise<void>((r) => sink.listen(0, '127.0.0.1', () => r()));
    const addr = sink.address();
    const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
    const proxy = await startFaultProxy(`http://127.0.0.1:${port}`, { delayMs: 5, lossP: 0.2, retransmitMs: 60 }, 11);
    const { connect } = await import('node:net');
    const c = connect(Number(new URL(proxy.url).port), '127.0.0.1');
    c.setNoDelay(true);
    await new Promise<void>((r) => c.on('connect', () => r()));
    const N = 400;
    for (let i = 0; i < N; i++) { c.write(`${i}\n`); await new Promise((r) => setTimeout(r, 1)); }
    const lines = (): string[] => Buffer.concat(got).toString().split('\n').filter((x) => x !== '');
    const t0 = Date.now();
    while (lines().length < N && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 20));
    const seen = lines().map(Number);
    const outOfOrder = seen.filter((n, i) => i > 0 && n < (seen[i - 1] ?? 0)).length;
    expect([seen.length, outOfOrder]).toEqual([N, 0]);
    c.destroy();
    await proxy.close();
    await new Promise<void>((r) => sink.close(() => r()));
  });

  /** A sink behind a proxy, and a client to it: what the sink received, as one string. */
  async function rig(f: { delayMs: number; lossP: number; retransmitMs: number }) {
    const got: string[] = [];
    let ended = false;
    const sink = createServer((s) => { s.on('data', (d) => got.push(d.toString())); s.on('close', () => { ended = true; }); });
    await new Promise<void>((r) => sink.listen(0, '127.0.0.1', () => r()));
    const addr = sink.address();
    const proxy = await startFaultProxy(`http://127.0.0.1:${typeof addr === 'object' && addr !== null ? addr.port : 0}`, f, 3);
    const { connect } = await import('node:net');
    const c = connect(Number(new URL(proxy.url).port), '127.0.0.1');
    await new Promise<void>((r) => c.on('connect', () => r()));
    const done = async (): Promise<void> => { c.destroy(); await proxy.close(); await new Promise<void>((r) => sink.close(() => r())); };
    return { got: () => got.join(''), ended: () => ended, c, proxy, done };
  }
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

  it('faults turned off with chunks still queued: the next chunk waits its turn behind them', async () => {
    const r = await rig({ delayMs: 200, lossP: 0, retransmitMs: 0 });
    r.c.write('0');
    await wait(20);
    r.proxy.setFaults(null, 4);
    r.c.write('1');
    await wait(400);
    expect(r.got()).toBe('01');
    await r.done();
  });

  it('an outage holds what was already queued, not only what comes after', async () => {
    const r = await rig({ delayMs: 150, lossP: 0, retransmitMs: 0 });
    const t0 = Date.now();
    r.c.write('x');
    await wait(30); // queued at the proxy, due at 150 ms
    r.proxy.outage(600);
    while (r.got() === '' && Date.now() - t0 < 2000) await wait(10);
    expect(r.got()).toBe('x');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(615);
    await r.done();
  });

  it('a side that closes with chunks queued: they are delivered first, then the other side closes', async () => {
    const r = await rig({ delayMs: 150, lossP: 0, retransmitMs: 0 });
    r.c.end('z');
    await wait(500);
    expect([r.got(), r.ended()]).toEqual(['z', true]);
    await r.done();
  });
});
