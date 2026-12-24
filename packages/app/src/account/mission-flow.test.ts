import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { minWinSeconds } from '@lions/data';
import { floorMsOf, opIdsOf, requestMissionStart, victoryCoinLine, victoryOpSince } from './mission-flow';
import type { OutboxOp } from './outbox';
import type { AccountClient } from './client';

const victory = (opId: string): OutboxOp => ({ kind: 'victory', opId, missionId: 'm', stars: 3, start: 'n', campaign: null });
const slot = (opId: string): OutboxOp => ({ kind: 'slot.delete', opId, slotId: 's' });
const clientAnswering = (r: unknown, calls: string[] = []): Pick<AccountClient, 'missionStart'> => ({
  missionStart: (id) => {
    calls.push(id);
    return r instanceof Error ? Promise.reject(r) : Promise.resolve(r as never);
  },
});
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('requestMissionStart (§0.10)', () => {
  it('a signed-in campaign mission asks once and keeps the nonce', async () => {
    const calls: string[] = [];
    const h = requestMissionStart({ campaign: true, missionId: 'm1', client: clientAnswering({ ok: true, status: 200, body: { start: 'N1', missionId: 'm1', at: 1 } }, calls), onFailed: () => {} });
    await flush();
    expect(calls).toEqual(['m1']);
    expect(h).toMatchObject({ start: 'N1', failed: false });
  });
  it('the tutorial/sandbox (not a campaign mission) and a guest (no client) never ask', async () => {
    const calls: string[] = [];
    const c = clientAnswering({ ok: true, status: 200, body: { start: 'N', missionId: 'm', at: 1 } }, calls);
    const a = requestMissionStart({ campaign: false, missionId: 'm', client: c, onFailed: () => {} });
    const b = requestMissionStart({ campaign: true, missionId: 'm', client: null, onFailed: () => {} });
    await flush();
    expect(calls).toEqual([]);
    expect([a.start, b.start, a.failed, b.failed]).toEqual([null, null, false, false]);
  });
  it('a refusal and a thrown request both leave start null and raise the offline note once each', async () => {
    let notes = 0;
    const refused = requestMissionStart({ campaign: true, missionId: 'm', client: clientAnswering({ ok: false, status: 503, body: null }), onFailed: () => notes++ });
    const thrown = requestMissionStart({ campaign: true, missionId: 'm', client: clientAnswering(new Error('net')), onFailed: () => notes++ });
    await flush();
    expect([refused.start, thrown.start, refused.failed, thrown.failed, notes]).toEqual([null, null, true, true, 2]);
  });
});

describe('a signed-in device with no account client (2.12 review carry)', () => {
  it('a campaign mission says coins are not promised, asks nobody, and leaves start null', async () => {
    let notes = 0;
    const h = requestMissionStart({ campaign: true, signedIn: true, missionId: 'm', client: null, onFailed: () => notes++ });
    await flush();
    expect([h.start, h.failed, notes]).toEqual([null, true, 1]);
  });
  it('the tutorial/sandbox and a guest still say nothing', () => {
    let notes = 0;
    const a = requestMissionStart({ campaign: false, signedIn: true, missionId: 'm', client: null, onFailed: () => notes++ });
    const b = requestMissionStart({ campaign: true, signedIn: false, missionId: 'm', client: null, onFailed: () => notes++ });
    expect([a.failed, b.failed, notes]).toEqual([false, false, 0]);
  });
});

describe('victoryOpSince (R21)', () => {
  it('finds the settle\'s own victory by id, not by position: a later op does not hide it', () => {
    const before = opIdsOf([victory('old')]);
    const ops = [victory('old'), victory('new'), slot('later')];
    expect(victoryOpSince(before, ops)).toBe('new');
    // The by-position lookup the glue used (last victory) would also read 'new' here; a victory queued after it separates them.
    expect(victoryOpSince(before, [victory('old'), victory('new'), victory('after')])).toBe('new');
  });
  it('is undefined when the settle queued no victory', () => {
    expect(victoryOpSince(opIdsOf([victory('old')]), [victory('old'), slot('s')])).toBeUndefined();
  });
});

describe('victoryCoinLine', () => {
  const flow = { coinLine: (id: string, s: unknown) => ({ id, s }) as never };
  const base = { flow, eligible: true, before: new Set<string>(), ops: [victory('v1')], start: 'N', total: 120, balance: 5120 };
  it('feeds the queued victory the provisional award', () => {
    expect(victoryCoinLine(base)).toEqual({ id: 'v1', s: { coins: 120, balance: 5120, phase: 'provisional' } });
  });
  it('no nonce, no flow, not eligible or no queued victory: no line', () => {
    expect(victoryCoinLine({ ...base, start: null })).toBeUndefined();
    expect(victoryCoinLine({ ...base, eligible: false })).toBeUndefined();
    expect(victoryCoinLine({ ...base, ops: [slot('x')] })).toBeUndefined();
    expect(victoryCoinLine({ ...base, flow: null, start: null })).toBeUndefined();
    expect(victoryCoinLine({ ...base, flow: null, eligible: false })).toBeUndefined();
  });
  it('a signed-in win with no flow (offline from the cache) is the static willSync line, never a final award', () => {
    const line = victoryCoinLine({ ...base, flow: null });
    expect(line?.initial).toEqual({ coins: 120, balance: 5120, phase: 'willSync' });
    expect(line?.subscribe(() => {})()).toBeUndefined();
  });
});

// GH-3131: the start keeps one id and is asked again. Every time is a literal on a stepped clock.
describe('a mission start that is asked again (GH-3131)', () => {
  type Answer = { ok: true; status: 200; body: { start: string; missionId: string; at: number } } | { ok: false; status: number; body: unknown; retryAfter?: number } | Error;
  const FLOOR = 49_000;
  function stage(script: Answer[], o: { floorMs?: number | null; newId?: boolean; schedule?: boolean } = {}) {
    let clock = 1_000_000;
    const timers: { at: number; fn: () => void; live: boolean }[] = [];
    const asked: { at: number; mission: string; id: string | undefined }[] = [];
    const delays: number[] = [];
    let notes = 0;
    const client: Pick<AccountClient, 'missionStart'> = {
      missionStart: (mission, id) => {
        asked.push({ at: clock - 1_000_000, mission, id });
        const a = script.shift() ?? new Error('nothing scripted');
        if (a instanceof Error) return Promise.reject(a);
        return Promise.resolve((a.ok ? { ...a, body: { ...a.body, start: id ?? a.body.start } } : a) as never);
      },
    };
    const h = requestMissionStart({
      campaign: true,
      missionId: 'm1',
      client,
      onFailed: () => notes++,
      now: () => clock,
      ...(o.newId === false ? {} : { newId: () => 'ID-1' }),
      ...(o.schedule === false
        ? {}
        : {
            schedule: (ms: number, fn: () => void) => {
              delays.push(ms);
              const t = { at: clock + ms, fn, live: true };
              timers.push(t);
              return () => {
                t.live = false;
              };
            },
          }),
      ...(o.floorMs === null ? {} : { floorMs: o.floorMs ?? FLOOR }),
    });
    const pass = async (ms: number): Promise<void> => {
      const end = clock + ms;
      for (;;) {
        await flush();
        const due = timers.filter((t) => t.live && t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (due === undefined) break;
        clock = due.at;
        due.live = false;
        due.fn();
      }
      clock = end;
      await flush();
    };
    return { h, asked, delays, pass, notes: () => notes, pending: () => timers.filter((t) => t.live).length };
  }
  const OK: Answer = { ok: true, status: 200, body: { start: '', missionId: 'm1', at: 1 } };
  const no = (status: number, retryAfter?: number): Answer => ({ ok: false, status, body: { error: 'x' }, ...(retryAfter !== undefined ? { retryAfter } : {}) });

  it('answered at once: one request under the id made here, and a win at or past the least time takes no hold', async () => {
    const s = stage([OK]);
    await s.pass(60_000);
    expect(s.asked).toEqual([{ at: 0, mission: 'm1', id: 'ID-1' }]);
    expect([s.h.start, s.h.failed, s.notes()]).toEqual(['ID-1', false, 0]);
    expect(s.h.settle()).toEqual({ start: 'ID-1', pending: false, holdMs: 0 });
  });

  it.each([0, 429, 501, 502, 503, 504, 520])('a %i is "try later": no note, and the SAME id is asked again after 2, 4, 8, 16, 32 and then 60 s', async (status) => {
    const s = stage([no(status), no(status), no(status), no(status), no(status), no(status), no(status), OK]);
    await s.pass(190_000);
    expect(s.asked.map((a) => a.at)).toEqual([0, 2000, 6000, 14_000, 30_000, 62_000, 122_000, 182_000]);
    expect(new Set(s.asked.map((a) => a.id))).toEqual(new Set(['ID-1']));
    expect([s.h.start, s.h.failed, s.notes()]).toEqual(['ID-1', false, 0]);
  });

  it('a request that throws is asked again the same way', async () => {
    const s = stage([new Error('net'), OK]);
    await s.pass(2000);
    expect([s.asked.length, s.h.start, s.notes()]).toEqual([2, 'ID-1', 0]);
  });

  it('refused for the day (a 429 that says when): not asked again during the mission, no note, and the win takes the start with it', async () => {
    const s = stage([no(429, 82_800)]);
    await s.pass(400_000);
    expect([s.asked.length, s.pending(), s.h.start, s.h.failed, s.notes()]).toEqual([1, 0, null, false, 0]);
    expect(s.h.settle()).toEqual({ start: 'ID-1', pending: true, holdMs: FLOOR });
  });

  it.each([400, 403, 404, 409, 413])('a %i is no "try later": the note is raised, nothing is asked again, and the win names no start', async (status) => {
    const s = stage([no(status)]);
    await s.pass(120_000);
    expect([s.asked.length, s.pending(), s.h.start, s.h.failed, s.notes()]).toEqual([1, 0, null, true, 1]);
    expect(s.h.settle()).toEqual({ start: null, pending: false, holdMs: 0 });
  });

  it('a 401 says at the briefing that no coins are promised, is not asked again, and still goes with the win: the queue asks who is signed in', async () => {
    const s = stage([no(401)]);
    await s.pass(400_000);
    expect([s.asked.length, s.pending(), s.h.failed, s.notes()]).toEqual([1, 0, true, 1]);
    expect(s.h.settle()).toEqual({ start: 'ID-1', pending: true, holdMs: FLOOR });
  });

  it('one 500 is asked again after 2 s, so a passing fault costs no hold', async () => {
    const s = stage([no(500), OK]);
    await s.pass(60_000);
    expect([s.asked.map((a) => a.at), s.notes()]).toEqual([[0, 2000], 0]);
    expect(s.h.settle()).toEqual({ start: 'ID-1', pending: false, holdMs: 0 });
  });

  it('a 500 that stays is asked five times in all, other faults between them not counted, and still goes with the win', async () => {
    const s = stage([no(500), no(503), no(500), no(500), no(500), no(500), OK]);
    await s.pass(400_000);
    expect([s.asked.length, s.pending(), s.h.failed, s.notes()]).toEqual([6, 0, false, 0]);
    expect(s.h.settle()).toEqual({ start: 'ID-1', pending: true, holdMs: FLOOR });
  });

  it('a 503 that says when to come back is not a refusal for the day: it is asked again', async () => {
    const s = stage([no(503, 5), OK]);
    await s.pass(2000);
    expect([s.asked.length, s.h.start]).toEqual([2, 'ID-1']);
  });

  it.each([['no body', null], ['another start', { start: 'ID-9', missionId: 'm1', at: 1 }], ['no start', { missionId: 'm1' }], ['a start that is no text', { start: 7 }]])(
    'a 200 with %s is no answer: the same start is asked again, and at the win it is still pending',
    async (_what, body) => {
      const answers: unknown[] = [];
      const client: Pick<AccountClient, 'missionStart'> = { missionStart: (_m, id) => (answers.push(id), Promise.resolve({ ok: true, status: 200, body } as never)) };
      const timers: (() => void)[] = [];
      let clock = 0;
      let notes = 0;
      const h = requestMissionStart({ campaign: true, missionId: 'm1', client, onFailed: () => notes++, newId: () => 'ID-1', now: () => clock, floorMs: FLOOR, schedule: (_ms, fn) => (timers.push(fn), () => {}) });
      await flush();
      expect([h.start, timers.length]).toEqual([null, 1]);
      timers[0]?.();
      await flush();
      clock = 60_000;
      expect([answers, notes, h.settle()]).toEqual([['ID-1', 'ID-1'], 0, { start: 'ID-1', pending: true, holdMs: FLOOR }]);
    },
  );

  it('waits its turn while the queue still holds a campaign: nothing is asked until it is ready, then once', async () => {
    let ready = false;
    const asked: unknown[] = [];
    const timers: (() => void)[] = [];
    const client: Pick<AccountClient, 'missionStart'> = { missionStart: (_m, id) => (asked.push(id), Promise.resolve({ ok: true, status: 200, body: { start: id ?? '', missionId: 'm1', at: 1 } })) };
    const h = requestMissionStart({ campaign: true, missionId: 'm1', client, onFailed: () => {}, newId: () => 'ID-1', now: () => 0, ready: () => ready, schedule: (_ms, fn) => (timers.push(fn), () => {}) });
    await flush();
    timers[0]?.();
    await flush();
    expect([asked, h.start, h.failed, timers.length]).toEqual([[], null, false, 2]);
    ready = true;
    timers[1]?.();
    await flush();
    expect([asked, h.start]).toEqual([['ID-1'], 'ID-1']);
    const never = requestMissionStart({ campaign: true, missionId: 'm1', client, onFailed: () => {}, newId: () => 'ID-2', now: () => 0, ready: () => false });
    expect(never.settle()).toEqual({ start: 'ID-2', pending: true, holdMs: 0 });
  });

  it('waiting its turn in a queue that is signed out: the briefing says once that no coins are promised, and the start still goes with the win', async () => {
    let signedOut = false;
    let notes = 0;
    const timers: (() => void)[] = [];
    const client: Pick<AccountClient, 'missionStart'> = { missionStart: () => Promise.reject(new Error('not asked')) };
    const h = requestMissionStart({ campaign: true, missionId: 'm1', client, onFailed: () => notes++, newId: () => 'ID-1', now: () => 0, ready: () => false, signedOut: () => signedOut, schedule: (_ms, fn) => (timers.push(fn), () => {}) });
    expect([h.failed, notes]).toEqual([false, 0]); // not known yet: nothing is said
    signedOut = true;
    timers[0]?.();
    timers[1]?.();
    expect([h.failed, notes, timers.length]).toEqual([true, 1, 3]);
    expect(h.settle()).toEqual({ start: 'ID-1', pending: true, holdMs: 0 });
  });

  it('known to be signed out before the briefing is up: `failed` says the note is due', () => {
    const client: Pick<AccountClient, 'missionStart'> = { missionStart: () => Promise.reject(new Error('not asked')) };
    const h = requestMissionStart({ campaign: true, missionId: 'm1', client, onFailed: () => {}, newId: () => 'ID-1', now: () => 0, ready: () => false, signedOut: () => true });
    expect(h.failed).toBe(true);
  });

  it('never answered by the win: the start goes with the win as pending, held for the whole least time', async () => {
    const s = stage([no(0), no(0), no(0), no(0), no(0), no(0), no(0), no(0), no(0), no(0), no(0), no(0)]);
    await s.pass(420_000);
    expect(s.h.settle()).toEqual({ start: 'ID-1', pending: true, holdMs: FLOOR });
  });

  it('answered 14 s late, the win 40 s after that: the hold is the 9 s still missing, never the whole least time', async () => {
    const s = stage([no(503), no(503), no(503), OK]); // answered 14 s in
    await s.pass(14_000);
    expect(s.h.start).toBe('ID-1');
    await s.pass(40_000);
    expect(s.h.settle()).toEqual({ start: 'ID-1', pending: false, holdMs: 9000 });
  });

  it('answered late, the win after the least time has passed since: no hold', async () => {
    const s = stage([no(503), OK]);
    await s.pass(2000 + 49_000);
    expect(s.h.settle()).toEqual({ start: 'ID-1', pending: false, holdMs: 0 });
  });

  it('a mission that ran less than its least time is never held: pending or answered late, its win goes at once and is unpaid, as before', async () => {
    const pending = stage([no(0), no(0), no(0), no(0), no(0)]);
    await pending.pass(48_999);
    expect(pending.h.settle()).toEqual({ start: 'ID-1', pending: true, holdMs: 0 });
    const late = stage([no(503), no(503), no(503), OK]);
    await late.pass(48_999);
    expect(late.h.settle()).toEqual({ start: 'ID-1', pending: false, holdMs: 0 });
    const just = stage([no(0), no(0), no(0), no(0), no(0)]);
    await just.pass(49_000);
    expect(just.h.settle()).toEqual({ start: 'ID-1', pending: true, holdMs: FLOOR });
  });

  it('a mission with no least time on record is never held', async () => {
    const s = stage([no(0), no(0), no(0), no(0), no(0), no(0), no(0), no(0), no(0), no(0)], { floorMs: null });
    await s.pass(400_000);
    expect(s.h.settle()).toEqual({ start: 'ID-1', pending: true, holdMs: 0 });
    for (const floorMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const t = stage([no(0)], { floorMs });
      await t.pass(1000);
      expect([floorMs, t.h.settle().holdMs]).toEqual([floorMs, 0]);
    }
  });

  it('the settle ends the asking: no request after it, and an answer that lands after it changes nothing', async () => {
    const s = stage([no(503), no(503), OK]);
    await s.pass(3000); // two asked; the third is due at 6 s
    const taken = s.h.settle();
    expect(taken).toEqual({ start: 'ID-1', pending: true, holdMs: 0 });
    await s.pass(120_000);
    expect([s.asked.length, s.pending(), s.h.start]).toEqual([2, 0, null]);
    // In the air at the settle: its answer is ignored here, and the queue's own send of the same id collects it.
    let land: (a: unknown) => void = () => undefined;
    const client: Pick<AccountClient, 'missionStart'> = { missionStart: () => new Promise((r) => (land = r as (a: unknown) => void)) as never };
    const h = requestMissionStart({ campaign: true, missionId: 'm1', client, onFailed: () => {}, newId: () => 'ID-2', now: () => 0 });
    expect(h.settle()).toEqual({ start: 'ID-2', pending: true, holdMs: 0 });
    land({ ok: true, status: 200, body: { start: 'ID-2', missionId: 'm1', at: 1 } });
    await flush();
    expect(h.start).toBeNull();
  });

  it('a mission left without a win stops asking', async () => {
    const s = stage([no(503), no(503), OK]);
    await s.pass(1000);
    s.h.dispose();
    await s.pass(120_000);
    expect([s.asked.length, s.pending()]).toEqual([1, 0]);
  });

  it('with no timer to ask again on, the start is asked once and still goes with the win', async () => {
    const s = stage([no(503)], { schedule: false });
    await s.pass(60_000);
    expect([s.asked.length, s.notes()]).toEqual([1, 0]);
    expect(s.h.settle()).toEqual({ start: 'ID-1', pending: true, holdMs: FLOOR });
  });

  it('with no id of its own the start is asked once, as it always was: a "try later" is a failure, and the win names no start', async () => {
    const s = stage([no(503)], { newId: false });
    await s.pass(60_000);
    expect([s.asked.map((a) => a.id), s.h.failed, s.notes()]).toEqual([[undefined], true, 1]);
    expect(s.h.settle()).toEqual({ start: null, pending: false, holdMs: 0 });
  });

  it('a mission that never asks settles to no start', () => {
    const none = { start: null, pending: false, holdMs: 0 };
    expect(requestMissionStart({ campaign: false, missionId: 'm', client: null, onFailed: () => {}, newId: () => 'x' }).settle()).toEqual(none);
    expect(requestMissionStart({ campaign: true, missionId: undefined, client: null, onFailed: () => {}, newId: () => 'x' }).settle()).toEqual(none);
    expect(requestMissionStart({ campaign: true, signedIn: true, missionId: 'm', client: null, onFailed: () => {}, newId: () => 'x' }).settle()).toEqual(none);
  });
});

describe('floorMsOf (GH-3131)', () => {
  it('reads the least time in ms from the table, and nothing for a mission that has none', () => {
    const floors = { a: 49, b: 0, c: -3, d: Number.NaN };
    expect([floorMsOf('a', floors), floorMsOf('b', floors), floorMsOf('c', floors), floorMsOf('d', floors), floorMsOf('zz', floors), floorMsOf(undefined, floors)]).toEqual([49_000, undefined, undefined, undefined, undefined, undefined]);
  });
  it('by default it reads the shipped table: every mission in it gets its whole seconds, and all 48 are there', () => {
    const ids = Object.keys(minWinSeconds);
    expect(ids.length).toBeGreaterThanOrEqual(48);
    for (const id of ids) {
      const ms = floorMsOf(id) ?? 0;
      expect([id, ms >= 1000, ms % 1000]).toEqual([id, true, 0]);
    }
    expect(floorMsOf('no_such_mission')).toBeUndefined();
  });
});

// main.ts cannot be booted by a unit test (posture-wiring.test.ts), so the hand-over from the mission to its win is held by
// what the source says: the start is asked under an id of its own, and the win takes `settle()`'s three fields, all of them.
describe('main.ts hands the start to the win (GH-3131)', () => {
  const main = readFileSync(join(__dirname, '..', 'main.ts'), 'utf8');
  const call = (from: string, open: string): string => {
    const at = main.indexOf(from);
    expect(at).toBeGreaterThan(-1);
    let depth = 0;
    for (let i = main.indexOf(open, at); i < main.length; i++) {
      if (main[i] === '(') depth++;
      if (main[i] === ')' && --depth === 0) return main.slice(at, i + 1);
    }
    throw new Error(`unclosed: ${from}`);
  };
  it('the start is asked with an id, a timer, a clock and the mission\'s least time, and stops with the mission', () => {
    const ask = call('requestMissionStart({', '(');
    expect(ask).toMatch(/newId: \(\) => crypto\.randomUUID\(\)/);
    expect(ask).toMatch(/schedule: \(ms, fn\) =>/);
    expect(ask).toMatch(/now: \(\) => performance\.now\(\)/);
    expect(ask).toMatch(/ready: \(\) => !isAccountStore\(ledgerStore\) \|\| !ledgerStore\.sync\.ops\(\)\.some\(carriesCampaign\)/);
    expect(ask).toMatch(/signedOut: \(\) => \['signedOut', 'foreign'\]\.includes\(syncHandle\?\.status\(\) \?\? ''\)/);
    expect(ask).toMatch(/floorMs: floorMsOf\(mission\?\.id\)/);
    expect(main).toMatch(/if \(startHandle\.failed\) noteOfflineCoins\(\);/);
    expect(main).toMatch(/onDispose\(\(\) => startHandle\.dispose\(\)\);/);
  });
  it('the win settles the start once, before the write, and passes on its id, whether it is pending, and its hold', () => {
    expect(main.split('startHandle.settle()')).toHaveLength(2);
    const settle = call('posture.settleVictory(ledgerStore, {', '(');
    expect(main.indexOf('const started = startHandle.settle();')).toBeGreaterThan(-1);
    expect(main.indexOf('const started = startHandle.settle();')).toBeLessThan(main.indexOf('posture.settleVictory(ledgerStore, {'));
    expect(settle).toMatch(/start: started\.start,/);
    expect(settle).toMatch(/startPending: started\.pending,/);
    expect(settle).toMatch(/holdMs: started\.holdMs,/);
    // The two debrief lines promise by the same id the write carried, never by the handle's answered-only one.
    expect(call('victoryCoinLine({', '(')).toMatch(/start: started\.start,/);
    expect(call('victoryCreditLine({', '(')).toMatch(/start: started\.start,/);
    expect(main).not.toMatch(/start: startHandle\.start/);
  });
});
