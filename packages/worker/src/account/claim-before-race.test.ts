/**
 * GH-2515, the Opus read of `budgetedOp`'s `before`: the claim's first read now runs ahead of the budget charges, so
 * another tab can write in the gap between that read and the build that reuses it. Each case here fires that write on the
 * member's day-budget bump (inside the gap) and requires the claim to land as a lost race does: the revision read that
 * judges a failed batch must predate the reused read, or a moved revision reads as "nothing moved" and answers 500.
 *
 * F2: two claims for the SAME device racing past the stored-result read: the loser's `device_claim` insert fails its
 * primary key. That is a lost race too: the build re-runs, reads the winner's stored result and answers it, 200.
 */
import { describe, expect, it, vi } from 'vitest';
import type { D1Like } from '../d1';
import worker from '../index';
import { accountHarness, seedWalletMember } from './test-kit';

const op = (n: number): string => `${String(n).padStart(8, '0')}-6666-4666-8666-666666666666`;
const DEVICE = 'dddddddd-0003-4ddd-8ddd-dddddddddddd';
const BRIGADE = "INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 0, 0, '{}', '{}', '[]', '{}', '{}', '{}', 1, 1)";
type H = ReturnType<typeof accountHarness>;

/**
 * Runs `write` once, right after the FIRST statement that `at` names completes (`first()`). `at` is a bound value (the
 * `rate_day` bump of that scope, in the gap before the build) or a pattern over the SQL (a read inside the build). Every
 * other statement is the database's own, so batches see unwrapped statements.
 */
function inGap(h: H, at: string | RegExp, write: (db: D1Like) => Promise<unknown>): { fired: () => boolean } {
  const inner = h.db;
  let fired = false;
  const hook = <T extends object>(stmt: T): T =>
    new Proxy(stmt, {
      get(t, k) {
        const v = Reflect.get(t, k) as unknown;
        if (k === 'first' && typeof v === 'function') {
          return async (...a: unknown[]) => {
            const r = (await (v as (...x: unknown[]) => Promise<unknown>).apply(t, a)) as unknown;
            if (!fired) { fired = true; await write(inner); }
            return r;
          };
        }
        return typeof v === 'function' ? (v as (...x: unknown[]) => unknown).bind(t) : v;
      },
    });
  h.env.ACCOUNTS = {
    prepare: (sql: string) => {
      const st = inner.prepare(sql);
      if (typeof at === 'string' ? !/INSERT INTO rate_day/.test(sql) : !at.test(sql)) return st;
      return { ...st, bind: (...v: unknown[]) => ((typeof at !== 'string' || v.includes(at)) && !fired ? hook(st.bind(...v)) : st.bind(...v)) } as ReturnType<D1Like['prepare']>;
    },
    batch: (ss) => inner.batch(ss),
  };
  return { fired: () => fired };
}

async function member(opts: { credits: boolean; brigade: boolean }) {
  const h = accountHarness({ handler: (req, e) => worker.fetch(req, e) });
  const { cookie } = await seedWalletMember(h.db, 'm1', Date.now(), { free: 500 });
  if (opts.credits) await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  if (opts.brigade) await h.db.prepare(BRIGADE).run();
  const claim = (n: number, device = DEVICE) =>
    h.call('POST', '/api/account/claim', { cookie, body: { op_id: op(n), device_id: device, campaign: null, slots: [], wallet: { coins: { free: 0, paid: 0 } }, coupons: [] } });
  return { h, claim };
}

describe('a write from another tab between the claim\'s early read and its build (F1)', () => {
  it('the brigade revision moves in the gap: the claim re-runs and lands, never a 500 server', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const m = await member({ credits: true, brigade: true });
    const gap = inGap(m.h, 'acct-ops', (d) => d.prepare("UPDATE brigade_state SET revision = revision + 1 WHERE member_id = 'm1'").run());
    const r = await m.claim(1);
    expect(gap.fired()).toBe(true);
    expect(r.status, JSON.stringify(errors.mock.calls)).toBe(200);
    expect(errors.mock.calls.some((c) => String(c[0]).includes('no revision moved'))).toBe(false);
    errors.mockRestore();
  });

  it('a brigade row appears in the gap (another tab seeded it): the claim re-runs and lands, never a 500 server', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const m = await member({ credits: true, brigade: false });
    const gap = inGap(m.h, 'acct-ops', (d) => d.prepare(BRIGADE).run());
    const r = await m.claim(2);
    expect(gap.fired()).toBe(true);
    expect(r.status, JSON.stringify(errors.mock.calls)).toBe(200);
    expect(errors.mock.calls.some((c) => String(c[0]).includes('no revision moved'))).toBe(false);
    errors.mockRestore();
  });
});

describe('the same device claimed from another tab (F2)', () => {
  // Both windows: the gap `before` opened (the day-budget bump), and the one there has always been, right after the device
  // read (inside the build on dev; the early read now). The winner's write then lands before this claim reads its wallet,
  // so no earlier guard of the batch trips: only the device_claim key does.
  for (const [where, at] of [['in the budget gap', 'acct-ops'], ['right after the device read', /FROM device_claim WHERE member_id = \?1 AND device_id = \?2\) AS result/]] as const) {
  it(`${where}: the loser's device_claim insert is a lost race: it re-runs and answers the winner's stored result, 200 JSON with the cookie`, async () => {
    const m = await member({ credits: false, brigade: false });
    let winner: Response | null = null;
    // The other tab's whole claim lands inside this one's gap: same device, its own op id.
    const inner = m.h.env.ACCOUNTS;
    const gap = inGap(m.h, at, async () => {
      const mine = m.h.env.ACCOUNTS;
      m.h.env.ACCOUNTS = inner;
      winner = await m.claim(11);
      m.h.env.ACCOUNTS = mine;
    });
    const r = await m.claim(10);
    expect(gap.fired()).toBe(true);
    expect((winner as Response | null)?.status).toBe(200);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/^application\/json/);
    const stored = (await m.h.db.prepare('SELECT result FROM device_claim WHERE device_id = ?1').bind(DEVICE).first<{ result: string }>())?.result ?? '';
    const body = (await r.json()) as Record<string, unknown>;
    delete body.state;
    expect(JSON.stringify(body)).toBe(stored);
    expect(await m.h.db.prepare('SELECT COUNT(*) AS n FROM device_claim').first()).toEqual({ n: 1 });
  });
  }
});
