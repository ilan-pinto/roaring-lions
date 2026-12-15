// GH-687 slice 1, the design's section 3.3 and PR 1894's bound: at most 2 rows and 1 alarm a pairing, measured against the REAL
// object over a real SQLite storage (the same workload as tools/src/net/queue-budget.ts: N queuers arriving evenly over a minute,
// every one paired, run to 300 s). Oracles are the bounds as the spec states them, written here.
import { describe, expect, it } from 'vitest';
import { makeQueue, T0 } from './test-kit';

async function run(n: number, o: { windowMs?: number; until?: number; started?: boolean } = {}) {
  const windowMs = o.windowMs ?? 60_000;
  const q = await makeQueue({ env: { ROOM_DAY_CAP: '9999', ROOM_DAY_PUBLIC_CAP: '9999' } });
  q.rooms.setEvery(o.started === true ? { started: true } : { over: true });
  const waiting: Awaited<ReturnType<typeof q.join>>[] = [];
  for (let i = 0; i < n; i++) {
    const at = T0 + Math.floor((i * windowMs) / n);
    if (at > q.clock.t) await q.advance(at - q.clock.t);
    const c = await q.join(i + 1);
    waiting.push(c);
    if (i % 2 === 1) {                       // the second of a pair: found has gone to both, and both accept at once
      for (const w of waiting.splice(waiting.length - 2, 2)) await q.send(w.ws, { t: 'accept' });
    }
  }
    await q.advance(T0 + (o.until ?? 300_000) - q.clock.t);
  for (let i = 0; i < 100 && q.state.storage.alarmAt !== null && q.state.storage.alarmAt <= q.clock.t; i++) await q.advance(0);   // overflow wakes
  const st = q.state.storage;
  return { stateCalls: q.rooms.stateCalls.length, pairings: q.rooms.requests.length, rows: st.rowsWritten, alarms: st.alarmsSet, keys: [...st.kv.keys()], dump: st.dump(), q };
}

describe('rows and alarms per pairing, with the real object', () => {
  // The queue's own bound (PR 1894): up to and including the mint. Arrivals over 40 s, read at 44 s: no post-mint check is due yet.
  it.each([10, 100, 400])('%i queuers: every pair is made, at most 2 rows and 1 alarm a pairing, and no entry is stored', async (n) => {
    const r = await run(n, { windowMs: 40_000, until: 44_000 });
    expect(r.pairings, 'a run that paired nothing proves nothing').toBe(n / 2);
    expect(r.stateCalls).toBe(0);
    expect(r.rows / r.pairings).toBeLessThanOrEqual(2);
    expect(r.alarms / r.pairings).toBeLessThanOrEqual(1);
    expect(r.keys).toEqual([]);
    expect(r.dump.member).toEqual([]);
    expect(r.dump.nonce).toEqual([]);
    expect(r.dump.offer).toHaveLength(n / 2);
  }, 60_000);

  // NOT PINNED, ON PURPOSE: with the polled room the rows a pairing EXCEED PR 1894's bound of 2 (the check's mark, and for a room that
  // started the two members' started counts). An earlier version pinned 2.25 and 4.25, numbers set to fit what was measured; a
  // bound that fits the build is not a bound, so they are reported by the figures test and the figure is with the lead for a ruling.
  // The mint phase (<= 2 rows) and every alarm bound (<= 1 a pairing) stay pinned.
  // With the post-mint check: one /state a mint, and its writes. A room that never began costs 1 more row (the check is marked done).
  // A room that STARTED costs 3 more (the mark and the two members' started counts): 4 rows a pairing, the one place the 2-row bound
  // is not met, and it is the newcomer pool's own count.
  it.each([10, 100, 400])('%i queuers, rooms that never began: one /state a mint, at most 1 alarm a pairing, polls included', async (n) => {
    const r = await run(n);
    expect(r.pairings).toBe(n / 2);
    expect(r.stateCalls).toBe(r.pairings);
    expect(r.alarms / r.pairings).toBeLessThanOrEqual(1);
    // rows/pairing is REPORTED (the figures test below), not pinned: see the note above the first polled test.
  }, 60_000);

  it.each([10, 100, 400])('%i queuers, every room started: one /state a mint, at most 1 alarm a pairing', async (n) => {
    const r = await run(n, { started: true });
    expect(r.stateCalls).toBe(r.pairings);
    expect(r.alarms / r.pairings).toBeLessThanOrEqual(1);
  }, 60_000);

  it('prints the measured figures', async () => {
    const rows: string[] = ['queuers | pairings | /state | rows/pairing (to mint) | rows/pairing (never began) | rows/pairing (started) | alarms/pairing (to mint / never began / started)'];
    for (const n of [10, 100, 400]) {
      const a = await run(n, { windowMs: 40_000, until: 44_000 });
      const b = await run(n);
      const c = await run(n, { started: true });
      rows.push(`${n} | ${a.pairings} | ${c.stateCalls} | ${(a.rows / a.pairings).toFixed(2)} | ${(b.rows / b.pairings).toFixed(2)} | ${(c.rows / c.pairings).toFixed(2)} | ${(a.alarms / a.pairings).toFixed(2)} / ${(b.alarms / b.pairings).toFixed(2)} / ${(c.alarms / c.pairings).toFixed(2)}`);
    }
    console.info(rows.join('\n'));
    expect(rows).toHaveLength(4);
    // A CEILING, for the lead to ratify: NOT the design's bound (PR 1894's 2 rows a pairing stands until the lead rules) and NOT set
    // to fit what was measured (4.35 at 100 and 400 queuers; the 10-queuer run is a small sample whose alarms are 0.8 a pairing).
    // It exists so a change that writes another row for every started room goes red here, which the print alone never would.
    for (const n of [100, 400]) {
      const c = await run(n, { started: true });
      expect(c.rows / c.pairings, `${n} queuers, every room started`).toBeLessThanOrEqual(4.5);
    }
  }, 60_000);
});
