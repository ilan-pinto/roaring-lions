/**
 * GH-3004, server limits: the ROWS one account read takes stay the same however much the member has stored, and a refused
 * read writes nothing. `read-budget.test.ts` pins the same routes' query counts; this file runs on Miniflare's D1
 * (`../test-d1-rows.ts`), the one that reports rows. Every number here is a literal.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CoinsView } from '@lions/economy';
import type { D1Like, Env, RateLimiter } from '../d1';
import { openRowD1, type RowD1 } from '../test-d1-rows';
import { receiptsOf } from './coin';
import { memoryKV } from './kv';
import { handleAccount } from './routes';
import { instantSleep, seedWalletMember, TEST_ORIGIN } from './test-kit';

const NOW = 1_790_000_000_000;
const OK: RateLimiter = { limit: async () => ({ success: true }) };
/** Every ceiling is asserted over a short journal and a long one. */
const SIZES = [10, 1000] as const;

let d1: RowD1;
let cookie = '';
beforeAll(async () => {
  d1 = await openRowD1();
}, 60_000);
afterAll(() => d1.close());
beforeEach(async () => {
  await d1.raw.accounts.batch(
    ['coin_journal', 'device_claim', 'campaign_state', 'save_slot', 'match_seat', 'match_record', 'account_op', 'session', 'wallet', 'profile', 'member', 'rate_day'].map((t) => d1.raw.accounts.prepare(`DELETE FROM ${t}`)),
  );
  cookie = (await seedWalletMember(d1.raw.accounts, 'M', NOW)).cookie;
});

const SEQ = 'WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ?1)';
const run = (sql: string, ...args: unknown[]) => d1.raw.accounts.prepare(sql).bind(...args).run();
/** `n` journal rows of one kind and one delta, a second apart, each its own op. */
const journal = (n: number, kind: string, delta: number, detail: string, at = NOW - 9_000_000) =>
  run(`${SEQ} INSERT INTO coin_journal (member_id, at, kind, free_delta, detail, op_id) SELECT 'M', ?2 + i * 1000, ?3, ?4, ?5, ?3 || ?2 || '-' || i FROM c`, n, at, kind, delta, detail);
/** The member's full allowance of devices, none of them claimed at a time a journal row carries. */
const devices = () => run(`${SEQ} INSERT INTO device_claim (member_id, device_id, at, result) SELECT 'M', 'dev' || i, i, '{}' FROM c`, 20);

const env = (accounts: D1Like = d1.accounts): Env => ({
  DB: d1.db, ACCOUNTS: accounts, ACCOUNT_TOMBSTONES: memoryKV(), ACCOUNT_LIMIT: OK, ACCOUNT_OP_LIMIT: OK,
  ASSETS: { fetch: async () => new Response('not found', { status: 404 }) },
});
const call = (path: string, init: { method?: string; body?: unknown } = {}) =>
  d1.measure(() =>
    handleAccount(
      new Request(`${TEST_ORIGIN}/api/account/${path}`, {
        method: init.method ?? 'GET',
        headers: { 'x-rl-account': '1', 'content-type': 'application/json', origin: TEST_ORIGIN, cookie },
        body: init.method === undefined ? undefined : JSON.stringify(init.body ?? {}),
      }),
      env(), NOW, { fetch: async () => new Response('no', { status: 500 }), sleep: instantSleep },
    ),
  );

describe('GET coins reads a page, not the journal', () => {
  it.each(SIZES)('a full page of purchases over a journal of %i rows', async (n) => {
    await devices();
    await journal(n, 'unit', -5, '{"unitId":"at_team"}');
    const got = await call('coins?limit=50');
    expect(got.value.status).toBe(200);
    expect(((await got.value.json()) as CoinsView).rows).toHaveLength(Math.min(n, 50));
    expect(got.read, got.log.join('\n')).toBeLessThanOrEqual(80);
  });

  it('the last page is held to the ceiling of the first', async () => {
    await devices();
    await journal(1000, 'unit', -5, '{"unitId":"at_team"}');
    const last = await d1.raw.accounts.prepare('SELECT id FROM coin_journal ORDER BY id LIMIT 1 OFFSET 50').first<{ id: number }>();
    const got = await call(`coins?limit=50&before=${last?.id}`);
    expect(((await got.value.json()) as CoinsView).rows).toHaveLength(50);
    expect(got.read, got.log.join('\n')).toBeLessThanOrEqual(80);
  });
});

describe('the receipts list reads the newest 250 journal rows, not the journal', () => {
  const RECEIPT = '{"receipt":{"kind":"unit","id":"r","at":1,"unitId":"at_team","coins":{"free":5,"paid":0}}}';
  it.each([
    ['purchases, each with a receipt', 'unit', -5, RECEIPT, 250],
    ['awards with none', 'earn', 5, '{"receipt":null}', 0],
    ['rows that moved no coins', 'reset', 0, '{"receipt":null}', 0],
  ] as const)('1,000 %s', async (_name, kind, delta, detail, shown) => {
    await journal(1000, kind, delta, detail);
    const got = await d1.measure(() => receiptsOf(d1.accounts, 'M'));
    expect(got.value).toHaveLength(shown);
    expect(got.read, got.log.join('\n')).toBeLessThanOrEqual(250);
    // A longer journal, the same rows.
    await journal(2000, kind, delta, detail, NOW - 6_000_000);
    expect((await d1.measure(() => receiptsOf(d1.accounts, 'M'))).read).toBe(got.read);
  });
});

describe('a refused account read reads its session and its count, and writes nothing', () => {
  const DAY = Math.floor(NOW / 86_400_000);
  const stored = async (n: number) => {
    await devices();
    await journal(n, 'unit', -5, '{"unitId":"at_team"}');
    await run(`${SEQ} INSERT INTO match_record SELECT 'C' || i, i, i, 'm', 'x', NULL, 'k', 'ended', 0, 10, 'b', 1 FROM c`, n);
    await run(`${SEQ} INSERT INTO match_seat SELECT 'C' || i, i, 0, 'M', 'member', 'kdf', NULL FROM c`, n);
  };
  describe.each(SIZES)('with %i journal rows and matches stored', (n) => {
    it.each([
      ['state', 'acct-reads', 500],
      ['coins?limit=50', 'acct-reads', 500],
      ['matches?limit=50', 'acct-reads', 500],
      ['export', 'acct-export', 5],
    ])('%s', async (path, scope, cap) => {
      await stored(n);
      await run('INSERT INTO rate_day (scope, key, day, n) VALUES (?1, ?2, ?3, ?4)', scope, 'M', DAY, cap);
      const got = await call(path);
      expect(got.value.status).toBe(429);
      expect(got.written, got.log.join('\n')).toBe(0);
      expect(got.read, got.log.join('\n')).toBeLessThanOrEqual(3);
      expect(got.log).toHaveLength(2);
    });
  });
});

it.each(SIZES)('a refused account delete reads its session, its member and its count, and writes nothing (%i telemetry rows)', async (n) => {
  const P = '0f8fad5b-d9cb-469f-a165-70867728950e';
  await d1.raw.db.prepare('DELETE FROM event_batch').run();
  await d1.raw.db.prepare(`${SEQ} INSERT INTO event_batch (received_at, player, events) SELECT ?2 - i, ?3, '[]' FROM c`).bind(n, NOW, P).run();
  await run('INSERT INTO rate_day (scope, key, day, n) VALUES (?1, ?2, ?3, ?4)', 'acct-delete', 'M', Math.floor(NOW / 86_400_000), 3);
  const got = await call('delete', { method: 'POST', body: { telemetryPlayer: P } });
  expect(got.value.status).toBe(429);
  expect(got.written, got.log.join('\n')).toBe(0);
  expect(got.read, got.log.join('\n')).toBeLessThanOrEqual(4);
  expect(got.log).toHaveLength(3);
});
