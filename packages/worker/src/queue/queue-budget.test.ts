// GH-687 slice 1, the design's section 3.3 and PR 1894's bound: at most 2 rows and 1 alarm a pairing, measured against the REAL
// object over a real SQLite storage (the same workload as tools/src/net/queue-budget.ts: N queuers arriving evenly over a minute,
// every one paired, run to 300 s). Oracles are the bounds as the spec states them, written here.
import { describe, expect, it } from 'vitest';
import { makeQueue, T0 } from './test-kit';

async function run(n: number) {
  const q = await makeQueue({ env: { ROOM_DAY_CAP: '9999', ROOM_DAY_PUBLIC_CAP: '9999' } });
  const members: { ws: ReturnType<Awaited<ReturnType<typeof q.join>>['ws']['asSocket']> | null }[] = [];
  void members;
  const waiting: Awaited<ReturnType<typeof q.join>>[] = [];
  for (let i = 0; i < n; i++) {
    const at = T0 + Math.floor((i * 60_000) / n);
    if (at > q.clock.t) await q.advance(at - q.clock.t);
    const c = await q.join(i + 1);
    waiting.push(c);
    if (i % 2 === 1) {                       // the second of a pair: found has gone to both, and both accept at once
      for (const w of waiting.splice(waiting.length - 2, 2)) await q.send(w.ws, { t: 'accept' });
    }
  }
  await q.advance(T0 + 300_000 - q.clock.t);
  const st = q.state.storage;
  return { pairings: q.rooms.requests.length, rows: st.rowsWritten, alarms: st.alarmsSet, keys: [...st.kv.keys()], dump: st.dump(), q };
}

describe('rows and alarms per pairing, with the real object', () => {
  it.each([10, 100, 400])('%i queuers: every pair is made, at most 2 rows and 1 alarm a pairing, and no entry is stored', async (n) => {
    const r = await run(n);
    expect(r.pairings, 'a run that paired nothing proves nothing').toBe(n / 2);
    expect(r.rows / r.pairings).toBeLessThanOrEqual(2);
    expect(r.alarms / r.pairings).toBeLessThanOrEqual(1);
    expect(r.keys).toEqual([]);
    expect(r.dump.member).toEqual([]);
    expect(r.dump.nonce).toEqual([]);
    expect(r.dump.offer).toHaveLength(n / 2);
  }, 60_000);

  it('prints the measured figures', async () => {
    const rows: string[] = ['queuers | pairings | rows | rows/pairing | alarms | alarms/pairing'];
    for (const n of [10, 100, 400]) { const r = await run(n); rows.push(`${n} | ${r.pairings} | ${r.rows} | ${(r.rows / r.pairings).toFixed(2)} | ${r.alarms} | ${(r.alarms / r.pairings).toFixed(2)}`); }
    console.info(rows.join('\n'));
    expect(rows).toHaveLength(4);
  }, 60_000);
});
