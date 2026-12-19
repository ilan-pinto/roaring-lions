/**
 * GH-2250: `GET /api/account/open`'s `queue` boolean, which decides whether the app draws "Find an opponent" (the factory
 * manager's ruling of 15 Dec). Every case is run through the real route on the ACCOUNTS migrations; oracles are literals.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountHarness } from '../account/test-kit';
import { metered, newMeter } from '../test-d1-meter';
import { resetCasualCache } from './casual-mode';
import { queueAvailable } from './availability';
import type { D1Like, Env } from '../d1';

type H = ReturnType<typeof accountHarness>;
const NOW = 1_797_000_000_000;

/** The three bindings the upgrade needs besides ACCOUNTS. A stand-in each: `open` never calls them, it only asks whether they are bound. */
function bind(h: H, leave: 'QUEUE' | 'QUEUE_LIMIT' | 'TICKET_SECRET' | null = null): void {
  const env = h.env as unknown as Record<string, unknown>;
  if (leave !== 'QUEUE') env.QUEUE = { idFromName: () => { throw new Error('open must not reach the object'); } };
  if (leave !== 'QUEUE_LIMIT') env.QUEUE_LIMIT = { limit: async () => { throw new Error('open must not spend the queue limit'); } };
  if (leave !== 'TICKET_SECRET') env.TICKET_SECRET = 'sekrit';
}
const setCasual = (h: H, value: string) => h.db.prepare("INSERT OR REPLACE INTO flags VALUES ('casual', ?1, 0)").bind(value).run();
const open = async (h: H): Promise<Record<string, unknown>> => (await (await h.call('GET', '/api/account/open')).json()) as Record<string, unknown>;

beforeEach(() => resetCasualCache());

describe('GET open: queue', () => {
  it('everything bound, flags.casual = testers: true', async () => {
    const h = accountHarness({ now: NOW });
    bind(h);
    await setCasual(h, 'testers');
    expect((await open(h)).queue).toBe(true);
  });

  it("'open' also reads true (it is 'testers' until slice 4)", async () => {
    const h = accountHarness({ now: NOW });
    bind(h);
    await setCasual(h, 'open');
    expect((await open(h)).queue).toBe(true);
  });

  it('a missing flags row: false', async () => {
    const h = accountHarness({ now: NOW });
    bind(h);
    expect((await open(h)).queue).toBe(false);
  });

  for (const value of ['closed', '', 'OPEN', 'yes']) {
    it(`flags.casual = ${JSON.stringify(value)}: false`, async () => {
      const h = accountHarness({ now: NOW });
      bind(h);
      await setCasual(h, value);
      expect((await open(h)).queue).toBe(false);
    });
  }

  for (const leave of ['QUEUE', 'QUEUE_LIMIT', 'TICKET_SECRET'] as const) {
    it(`${leave} unbound, the switch open: false`, async () => {
      const h = accountHarness({ now: NOW });
      bind(h, leave);
      await setCasual(h, 'testers');
      expect((await open(h)).queue).toBe(false);
    });
  }

  it('ACCOUNTS unbound: the account router answers 503 before the route, so the app reads no `queue` (and draws no entry)', async () => {
    const h = accountHarness({ now: NOW });
    bind(h);
    (h.env as unknown as Record<string, unknown>).ACCOUNTS = undefined;
    const res = await h.call('GET', '/api/account/open');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'accounts are not configured' });
  });

  it('a failing read of the switch: false, and the rest of the answer still comes (fails closed)', async () => {
    const h = accountHarness({ now: NOW });
    bind(h);
    await setCasual(h, 'testers');
    const real = h.db;
    const failing: D1Like = {
      ...real,
      prepare: (sql: string) => (sql.includes("name = 'casual'") ? (() => { throw new Error('D1 is down'); })() : real.prepare(sql)),
    } as D1Like;
    (h.env as unknown as { ACCOUNTS: D1Like }).ACCOUNTS = failing;
    const res = await h.call('GET', '/api/account/open');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { queue: unknown }).queue).toBe(false);
  });

  it('says a boolean and nothing else: no flag value, no binding name', async () => {
    for (const [value, unbind] of [['testers', null], ['closed', null], ['testers', 'QUEUE']] as const) {
      resetCasualCache();
      const h = accountHarness({ now: NOW });
      bind(h, unbind);
      await setCasual(h, value);
      const res = await h.call('GET', '/api/account/open');
      const text = await res.text();
      const body = JSON.parse(text) as Record<string, unknown>;
      expect(Object.keys(body).sort()).toEqual(['open', 'providers', 'queue']);
      expect(typeof body.queue).toBe('boolean');
      for (const word of ['testers', 'closed', 'casual', 'QUEUE', 'TICKET', 'LIMIT']) expect(text).not.toContain(word);
    }
  });
});

describe('GET open: the D1 budget with queue (per invocation, test-d1-meter)', () => {
  it('worst case 4 statements (accounts, google, steam, casual); within 60 s the casual read is cached and it is 3', async () => {
    const h = accountHarness({ now: NOW });
    bind(h);
    h.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
    h.env.GOOGLE_CLIENT_SECRET = 'test-secret-sentinel';
    await setCasual(h, 'testers');
    const meter = newMeter();
    (h.env as unknown as Env).ACCOUNTS = metered(h.db, meter);
    expect((await open(h)).queue).toBe(true);
    expect(meter.n, meter.log.join('\n')).toBe(4);
    meter.n = 0; meter.log.length = 0;
    expect((await open(h)).queue).toBe(true);
    expect(meter.n, meter.log.join('\n')).toBe(3);
    expect(meter.log.filter((l) => l.includes("name = 'casual'"))).toHaveLength(0);
  });

  it('an unbound queue spends no statement on the switch', async () => {
    const h = accountHarness({ now: NOW });
    bind(h, 'QUEUE');
    const meter = newMeter();
    (h.env as unknown as Env).ACCOUNTS = metered(h.db, meter);
    await open(h);
    expect(meter.log.filter((l) => l.includes("name = 'casual'"))).toHaveLength(0);
  });
});

/** GH-2726: the switch that cannot be read hides the entry, and its log line carries no stored text. */
describe('queueAvailable when the switch cannot be read', () => {
  /** A real `JSON.parse` failure on a stored row that names a member: V8 quotes the row in its message. */
  const parseFailure = (): Error => { try { JSON.parse('dana@x.com, Herzl 12'); } catch (e) { if (e instanceof Error) return e; } throw new Error('it parsed'); };
  const env = { QUEUE: {}, QUEUE_LIMIT: {}, TICKET_SECRET: 'sekrit' } as unknown as Env;
  afterEach(() => { vi.restoreAllMocks(); resetCasualCache(); });

  it('answers false and logs the name and the message up to its first quote', async () => {
    expect(parseFailure().message, 'the fixture is a real leak').toContain('dana@x.com');
    resetCasualCache();
    const fail = (): Promise<never> => Promise.reject(parseFailure());
    const bad = { bind: () => bad, first: fail, all: fail, run: fail };
    const db = { prepare: () => bad, batch: fail } as unknown as D1Like;
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await queueAvailable(db, env, 1)).toBe(false);
    expect(err.mock.calls).toEqual([['queue: GET open could not read the switch, the entry is hidden', 'SyntaxError: Unexpected token …']]);
  });
});
