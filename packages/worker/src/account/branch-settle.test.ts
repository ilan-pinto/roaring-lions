/**
 * GH-1680 C9, the `BRANCHES_OPEN` prerequisites, with the switch FLIPPED OPEN (`vi.mock` of the one module that holds it, as
 * `credit-routes-branched.test.ts` does; the shipped switch stays false, `branch-settle-closed.test.ts`):
 *   - the branch-open settle (nonce `'branches'`): a row's pre-branching top tier is settled ONCE, lazily, on the first read
 *     after open, and persisted as one journal row by the first write or guard; a second settle is a no-op on the journal;
 *   - Switch and Return on `brigade_state`, settle included, journal correctly and keep `balance = SUM(delta)`;
 *   - hole 3: wherever both the account (`brigade_state`) and the coin wallet hold a branched tier, the account's pick
 *     equals the wallet's branch after every step of every sequence of two routes, and of three from one start (a coin buy of either branch, a credit
 *     buy of either pick, Switch, Return, PUT, a second device's claim and a coins-only victory, GH-1680 C10; the migrate is
 *     the first credits route of a start with no row).
 * Literals: the Lavi's firepower forks at tier 3, and its branched tier costs 950 credits.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const { BRANCHES_OPEN } = await import('@lions/data/branches-open');
const { migrateRoar, parseWorld, shippedBranched, worldMissionIds } = await import('@lions/economy');
const { world } = await import('@lions/data');
const { settleRow } = await import('./credit');
const { accountHarness, seedWalletMember, setWalletEntitlements } = await import('./test-kit');
const { handleAccount } = await import('./routes');

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-c9c9-4c9c-8c9c-c9c9c9c9c9c9`;
const U = 'mbt_lavi';
const T = 'firepower';

type Picks = Record<string, Record<string, number>>;
type Legacy = Record<string, Record<string, true>>;
interface RowSeed { tier: number; picks: Picks; legacy: Legacy }
interface WalletSeed { tier: number; branch?: 1 | 2; legacy?: true }
interface Start {
  /** The member's `brigade_state` row; null: not migrated yet (the next credits route seeds it). */
  row: RowSeed | null;
  wallet: WalletSeed;
  /** The stored campaign's brigade picks and markers (the migrate's source when `row` is null). */
  camp?: { tier: number; picks: Picks; legacy: Legacy };
}

const PROVEN = (() => {
  const ids = worldMissionIds(parseWorld(world));
  return { 'campaign.completed_missions': ids, 'campaign.mission_results': Object.fromEntries(ids.map((id) => [id, { stars: 3, roe: 0, ticks: 0, lost: 0 }])) };
})();
const grants = [{ source: 'earned', amount: 900, missionId: 'beit_sahwan_1_outskirts', at: 1 }];
const brigadeOf = (tier: number, picks: Picks, legacy: Legacy, balance = 0) => ({
  version: 3, balance, earned_total: 900, paid: {}, campaign_paid: {}, unlocks: [U], upgrades: { [U]: { [T]: tier } }, picks, legacy, grants, coupons: [],
});

async function setup(s: Start) {
  const h = accountHarness({ now: T0, handler: (req, env, at) => handleAccount(req, env, at, { fetch: async () => new Response('no', { status: 500 }) }) });
  const { cookie } = await seedWalletMember(h.db, 'm1', T0, { free: 5000 });
  await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  if (s.row !== null) {
    await h.db
      .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 5000, 5000, '{}', '{}', ?1, ?2, ?3, ?4, 1, 1)")
      .bind(JSON.stringify([U]), JSON.stringify({ [U]: { [T]: s.row.tier } }), JSON.stringify(s.row.picks), JSON.stringify(s.row.legacy))
      .run();
    await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 5000, '{}', 'seed', 'migrate')").run();
  }
  const camp = s.camp ?? (s.row === null ? { tier: 2, picks: {}, legacy: {} } : s.row);
  await h.db
    .prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', '{}', ?1, 10, 1, 1)")
    .bind(JSON.stringify(brigadeOf(camp.tier, camp.picks, camp.legacy)))
    .run();
  const w = s.wallet;
  await setWalletEntitlements(h.db, 'm1', { units: { [U]: { free: true } }, upgrades: { [U]: { [T]: { tier: w.tier, paidTiers: 0, ...(w.branch !== undefined ? { branch: w.branch } : {}), ...(w.legacy ? { legacy: true } : {}) } } } });
  return { h, cookie };
}
type H = Awaited<ReturnType<typeof setup>>['h'];

const campRev = async (h: H) => ((await h.db.prepare("SELECT revision FROM campaign_state WHERE member_id = 'm1'").first<{ revision: number }>()) as { revision: number }).revision;
const OPS = {
  coin1: (h: H, c: string) => h.call('POST', '/api/account/spend', { cookie: c, body: { op_id: op(), item: 'tier', unitId: U, track: T, tier: 3, branch: 1 } }),
  coin2: (h: H, c: string) => h.call('POST', '/api/account/spend', { cookie: c, body: { op_id: op(), item: 'tier', unitId: U, track: T, tier: 3, branch: 2 } }),
  cred1: (h: H, c: string) => h.call('POST', '/api/account/credits/spend', { cookie: c, body: { op_id: op(), item: 'tier', unitId: U, track: T, to: 3, pick: 1 } }),
  cred2: (h: H, c: string) => h.call('POST', '/api/account/credits/spend', { cookie: c, body: { op_id: op(), item: 'tier', unitId: U, track: T, to: 3, pick: 2 } }),
  switch: (h: H, c: string) => h.call('POST', '/api/account/branch/switch', { cookie: c, body: { op_id: op(), unitId: U, track: T } }),
  return: (h: H, c: string) => h.call('POST', '/api/account/branch/return', { cookie: c, body: { op_id: op(), unitId: U, track: T } }),
  // A forged body: the tier on branch 2, no marker. The server ignores a body's brigade while it holds the credits.
  put: async (h: H, c: string) =>
    h.call('PUT', '/api/account/campaign', { cookie: c, body: { op_id: op(), base: await campRev(h), ledger: {}, brigade: brigadeOf(3, { [U]: { [T]: 2 } }, {}), tutorialDone: false } }),
  // GH-1680 C10 (the PR 1729 review): a second device's claim, its coin wallet at the branched tier on branch 2 and its
  // campaign's brigade at tier 2, with a ledger that proves every mission (so the claim has coins to carry the tier with).
  // It prices against the row, or what the seed will hold, and never seeds or settles itself.
  claim: (h: H, c: string) =>
    h.call('POST', '/api/account/claim', {
      cookie: c,
      body: {
        op_id: op(), device_id: op(), campaign: { ledger: PROVEN, brigade: brigadeOf(2, {}, {}), tutorialDone: true }, slots: [], coupons: [],
        wallet: { coins: { free: 1_000_000, paid: 0 }, entitlements: { units: { [U]: { free: true } }, upgrades: { [U]: { [T]: { tier: 3, paidTiers: 0, branch: 2 } } } } },
      },
    }),
  // A coins-only win (no start, so no credits), carrying the forged branch-2 campaign as the PUT does.
  victory: async (h: H, c: string) =>
    h.call('POST', '/api/account/victory', { cookie: c, body: { op_id: op(), missionId: 'beit_sahwan_breach', stars: 1, start: null, base: await campRev(h), campaign: { ledger: {}, brigade: brigadeOf(3, { [U]: { [T]: 2 } }, {}), tutorialDone: false } } }),
} as const;
type OpName = keyof typeof OPS;

interface RawRow { balance: number; upgrades: string; picks: string; legacy: string; revision: number }
const rawRow = (h: H) => h.db.prepare("SELECT balance, upgrades, picks, legacy, revision FROM brigade_state WHERE member_id = 'm1'").first<RawRow>();
/** The row as every route reads it: settled for branching. */
async function logical(h: H) {
  const r = await rawRow(h);
  if (r === null) return null;
  const parse = (t: string) => JSON.parse(t) as never;
  return settleRow({ memberId: 'm1', balance: r.balance, earned_total: 0, paid: {}, campaign_paid: {}, unlocks: [], upgrades: parse(r.upgrades), picks: parse(r.picks), legacy: parse(r.legacy), revision: r.revision });
}
const walletEnt = async (h: H) => migrateRoar({ entitlements: JSON.parse(((await h.db.prepare('SELECT entitlements FROM wallet').first<{ entitlements: string }>()) as { entitlements: string }).entitlements) as unknown }).entitlements;
const journal = async (h: H) =>
  (await h.db.prepare("SELECT kind, delta, detail, op_id, nonce FROM credit_journal WHERE member_id = 'm1' AND op_id != 'seed' ORDER BY id").all<{ kind: string; delta: number; detail: string; op_id: string; nonce: string | null }>()).results.map((j) => ({ ...j, detail: JSON.parse(j.detail) as Record<string, unknown> }));
const creditSum = async (h: H) => ((await h.db.prepare("SELECT COALESCE(SUM(delta), 0) AS n FROM credit_journal WHERE member_id = 'm1'").first<{ n: number }>()) as { n: number }).n;
const coinSum = async (h: H) => ((await h.db.prepare("SELECT COALESCE(SUM(free_delta), 0) AS n FROM coin_journal WHERE member_id = 'm1'").first<{ n: number }>()) as { n: number }).n;
const coinFree = async (h: H) => ((await h.db.prepare('SELECT free FROM wallet').first<{ free: number }>()) as { free: number }).free;
const branchesRows = async (h: H) => ((await h.db.prepare("SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm1' AND nonce = 'branches'").first<{ n: number }>()) as { n: number }).n;

/** Hole 3, and the two balance invariants. Returns the failures (an empty list holds). Checked over every branched track. */
async function invariants(h: H): Promise<string[]> {
  const out: string[] = [];
  const row = await logical(h);
  const ent = await walletEnt(h);
  for (const [unit, tracks] of Object.entries(shippedBranched())) {
    for (const [track, { tier }] of Object.entries(tracks)) {
      if (row === null || (row.upgrades[unit]?.[track] ?? 0) < tier) continue;
      const e = ent.upgrades[unit]?.[track];
      if (e === undefined || e.tier < tier) continue;
      const pick = row.picks[unit]?.[track];
      if (pick === undefined || pick !== e.branch) out.push(`${unit}/${track}: account pick ${String(pick)}, wallet branch ${String(e.branch)}`);
    }
  }
  if (row !== null && (await creditSum(h)) !== row.balance) out.push(`credits: balance ${row.balance}, journal ${await creditSum(h)}`);
  if ((await coinSum(h)) !== (await coinFree(h))) out.push(`coins: free ${await coinFree(h)}, journal ${await coinSum(h)}`);
  if ((await branchesRows(h)) > 1) out.push('a second branches row');
  return out;
}

describe('the branch-open settle (GH-1680 C9, nonce branches)', () => {
  it('the flip reached the Worker', () => {
    expect(BRANCHES_OPEN).toBe(true);
    expect(shippedBranched()[U]?.[T]?.tier).toBe(3);
  });

  it('is lazy: the first read after open answers the settled row (pick 1 and its marker) at the revision it read, and writes nothing', async () => {
    const { h, cookie } = await setup({ row: { tier: 3, picks: {}, legacy: {} }, wallet: { tier: 2 } });
    const before = await rawRow(h);
    const r = await h.call('GET', '/api/account/state', { cookie });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { credits: unknown }).credits).toMatchObject({ picks: { [U]: { [T]: 1 } }, legacy: { [U]: { [T]: true } }, revision: 1 });
    expect(await rawRow(h)).toEqual(before);
    expect(await journal(h)).toEqual([]);
  });

  it('happens once: the first write persists it with ONE journal row (kind migrate, delta 0, nonce branches); later writes add none', async () => {
    const { h, cookie } = await setup({ row: { tier: 3, picks: {}, legacy: {} }, wallet: { tier: 2 } });
    expect((await OPS.put(h, cookie)).status).toBe(200);
    expect(await rawRow(h)).toMatchObject({ balance: 5000, picks: '{"mbt_lavi":{"firepower":1}}', legacy: '{"mbt_lavi":{"firepower":true}}', revision: 1 });
    const settle = { kind: 'migrate', delta: 0, op_id: 'branches', nonce: 'branches', detail: { settle: 'branches', from: { picks: {}, legacy: {} }, picks: { [U]: { [T]: 1 } }, legacy: { [U]: { [T]: true } } } };
    expect(await journal(h)).toEqual([settle]);
    // Later writes, a guard (PUT) and a credit write (Switch): the row is settled, nothing is pending, no second row.
    expect((await OPS.put(h, cookie)).status).toBe(200);
    expect((await OPS.switch(h, cookie)).status).toBe(200);
    expect(await journal(h)).toEqual([settle]);
    expect(await invariants(h)).toEqual([]);
  });

  it('a second settle is a no-op on the journal, by the UNIQUE nonce: a row unsettled again (a revert, then a reopen) is settled again, the batch lands, and no second row is written', async () => {
    const { h, cookie } = await setup({ row: { tier: 3, picks: {}, legacy: {} }, wallet: { tier: 2 } });
    expect((await OPS.put(h, cookie)).status).toBe(200);
    expect(await branchesRows(h)).toBe(1);
    await h.db.prepare("UPDATE brigade_state SET picks = '{}', legacy = '{}' WHERE member_id = 'm1'").run();
    expect((await OPS.put(h, cookie)).status).toBe(200);
    expect(await rawRow(h)).toMatchObject({ picks: '{"mbt_lavi":{"firepower":1}}', legacy: '{"mbt_lavi":{"firepower":true}}' });
    expect(await branchesRows(h)).toBe(1);
    expect(await creditSum(h)).toBe(5000);
  });

  it('rides a credit write: a Return on an unsettled tier journals the settle then the refund, drops to tier 2, and balances', async () => {
    const { h, cookie } = await setup({ row: { tier: 3, picks: {}, legacy: {} }, wallet: { tier: 2 } });
    const r = await OPS.return(h, cookie);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { creditsRow: unknown }).creditsRow).toMatchObject({ balance: 5950, upgrades: { [U]: { [T]: 2 } }, picks: {}, legacy: {}, revision: 2 });
    expect(await rawRow(h)).toEqual({ balance: 5950, upgrades: '{"mbt_lavi":{"firepower":2}}', picks: '{}', legacy: '{}', revision: 2 });
    expect((await journal(h)).map((j) => [j.kind, j.delta, j.nonce])).toEqual([['migrate', 0, 'branches'], ['refund', 950, null]]);
    expect(await creditSum(h)).toBe(5950);
  });

  it('a row seeded after open is settled by the migrate itself, and never takes a branches row', async () => {
    const { h, cookie } = await setup({ row: null, wallet: { tier: 2 }, camp: { tier: 3, picks: {}, legacy: {} } });
    expect((await OPS.put(h, cookie)).status).toBe(200);
    expect(await rawRow(h)).toMatchObject({ picks: '{"mbt_lavi":{"firepower":1}}', legacy: '{"mbt_lavi":{"firepower":true}}' });
    expect((await journal(h)).map((j) => j.nonce)).toEqual(['migrate']);
  });
});

describe('Switch and Return on brigade_state, both stores holding the tier (GH-1680 C9)', () => {
  it('Switch moves both stores to branch 2 and clears both markers; the settle is journalled, the coins and credits do not move', async () => {
    const { h, cookie } = await setup({ row: { tier: 3, picks: {}, legacy: {} }, wallet: { tier: 3 } });
    const free = await coinFree(h);
    expect((await OPS.switch(h, cookie)).status).toBe(200);
    expect(await rawRow(h)).toEqual({ balance: 5000, upgrades: '{"mbt_lavi":{"firepower":3}}', picks: '{"mbt_lavi":{"firepower":2}}', legacy: '{}', revision: 2 });
    expect((await walletEnt(h)).upgrades[U]?.[T]).toEqual({ tier: 3, paidTiers: 0, branch: 2 });
    expect((await journal(h)).map((j) => [j.kind, j.delta, j.nonce])).toEqual([['migrate', 0, 'branches']]);
    expect(await coinFree(h)).toBe(free);
    expect(await invariants(h)).toEqual([]);
    // Once: the markers are gone, so a second Switch is refused and writes nothing.
    expect((await OPS.switch(h, cookie)).status).toBe(409);
    expect(await rawRow(h)).toMatchObject({ picks: '{"mbt_lavi":{"firepower":2}}', revision: 2 });
  });

  it('Return drops both stores to tier 2 and refunds each in its own currency: one refund row of 950 credits, one coin tier row', async () => {
    const { h, cookie } = await setup({ row: { tier: 3, picks: {}, legacy: {} }, wallet: { tier: 3 } });
    const free = await coinFree(h);
    const r = await OPS.return(h, cookie);
    expect(r.status).toBe(200);
    expect(await rawRow(h)).toEqual({ balance: 5950, upgrades: '{"mbt_lavi":{"firepower":2}}', picks: '{}', legacy: '{}', revision: 2 });
    expect((await walletEnt(h)).upgrades[U]?.[T]).toEqual({ tier: 2, paidTiers: 0 });
    expect((await journal(h)).map((j) => [j.kind, j.delta])).toEqual([['migrate', 0], ['refund', 950]]);
    expect(await coinFree(h)).toBeGreaterThan(free);
    expect(await invariants(h)).toEqual([]);
  });

  it('an unmigrated member is SEEDED by the move (one migrate row), not moved on the campaign brigade', async () => {
    const { h, cookie } = await setup({ row: null, wallet: { tier: 2 }, camp: { tier: 3, picks: {}, legacy: {} } });
    expect((await OPS.return(h, cookie)).status).toBe(200);
    expect((await journal(h)).map((j) => [j.kind, j.nonce])).toEqual([['migrate', 'migrate'], ['refund', null]]);
    expect(await rawRow(h)).toMatchObject({ upgrades: '{"mbt_lavi":{"firepower":2}}', picks: '{}', legacy: '{}' });
    expect(await invariants(h)).toEqual([]);
  });
});

describe('hole 3: the account pick equals the wallet branch (GH-1680 C9)', () => {
  it('the migrate takes the WALLET branch over the device campaign pick, and records it', async () => {
    // The device wrote branch 1 (no marker) at tier 3; the server wallet holds a fresh branch 2 there.
    for (const route of ['put', 'cred1'] as const) {
      const { h, cookie } = await setup({ row: null, wallet: { tier: 3, branch: 2 }, camp: { tier: 3, picks: { [U]: { [T]: 1 } }, legacy: {} } });
      await OPS[route](h, cookie);
      const m = (await journal(h)).find((j) => j.nonce === 'migrate');
      expect(m?.detail.aligned, route).toEqual([`${U}/${T}`]);
      expect(await invariants(h), route).toEqual([]);
    }
  });

  it('the invariant checker is not blind: a row that disagrees with its wallet is reported', async () => {
    const { h } = await setup({ row: { tier: 3, picks: { [U]: { [T]: 1 } }, legacy: {} }, wallet: { tier: 3, branch: 2 } });
    expect(await invariants(h)).toEqual([`${U}/${T}: account pick 1, wallet branch 2`]);
  });

  const starts: Record<string, Start> = {
    'row t3 unsettled, wallet t2': { row: { tier: 3, picks: {}, legacy: {} }, wallet: { tier: 2 } },
    'row t2, wallet t3 unsettled': { row: { tier: 2, picks: {}, legacy: {} }, wallet: { tier: 3 } },
    'row t3 unsettled, wallet t3 unsettled': { row: { tier: 3, picks: {}, legacy: {} }, wallet: { tier: 3 } },
    'row t2, wallet t2': { row: { tier: 2, picks: {}, legacy: {} }, wallet: { tier: 2 } },
    'no row, campaign t3 pick 1, wallet t3 fresh branch 2': { row: null, wallet: { tier: 3, branch: 2 }, camp: { tier: 3, picks: { [U]: { [T]: 1 } }, legacy: {} } },
    'no row, campaign t3 unsettled, wallet t3 fresh branch 2': { row: null, wallet: { tier: 3, branch: 2 }, camp: { tier: 3, picks: {}, legacy: {} } },
  };
  const names = Object.keys(OPS) as OpName[];
  /** Each route's landed (200) count over a start's whole sweep: every pair, or every triple from `TRIPLES`. */
  const LANDED: Record<string, Record<OpName, number>> = {
    'row t3 unsettled, wallet t2': { coin1: 1, coin2: 1, cred1: 1, cred2: 1, switch: 16, return: 16, put: 18, claim: 18, victory: 18 },
    'row t2, wallet t3 unsettled': { coin1: 1, coin2: 1, cred1: 1, cred2: 1, switch: 16, return: 16, put: 18, claim: 18, victory: 18 },
    'row t3 unsettled, wallet t3 unsettled': { coin1: 20, coin2: 20, cred1: 20, cred2: 20, switch: 193, return: 193, put: 243, claim: 243, victory: 243 },
    'row t2, wallet t2': { coin1: 13, coin2: 13, cred1: 13, cred2: 13, switch: 0, return: 0, put: 18, claim: 18, victory: 18 },
    'no row, campaign t3 pick 1, wallet t3 fresh branch 2': { coin1: 0, coin2: 0, cred1: 0, cred2: 0, switch: 0, return: 0, put: 18, claim: 18, victory: 18 },
    'no row, campaign t3 unsettled, wallet t3 fresh branch 2': { coin1: 0, coin2: 0, cred1: 0, cred2: 0, switch: 0, return: 17, put: 18, claim: 18, victory: 18 },
  };
  // Every pair from every start, and every triple from the start where both stores hold the unsettled tier (the triples cost
  // about 20 s a start, so they are spent where a Switch, a Return and a buy can all interleave).
  const TRIPLES = 'row t3 unsettled, wallet t3 unsettled';
  for (const [label, start] of Object.entries(starts)) {
    const depth = label === TRIPLES ? 3 : 2;
    it(`holds after every step of every sequence of ${depth} routes from: ${label}`, async () => {
      const failures: string[] = [];
      const landed = Object.fromEntries(names.map((n) => [n, 0])) as Record<OpName, number>;
      const seqs = depth === 3 ? names.flatMap((a) => names.flatMap((b) => names.map((c) => [a, b, c]))) : names.flatMap((a) => names.map((b) => [a, b]));
      for (const sq of seqs) {
        const { h, cookie } = await setup(start);
        for (const name of sq) {
          const r = await OPS[name](h, cookie);
          if (r.status >= 500) failures.push(`${sq.join(',')}: ${name} answered ${r.status}`);
          if (r.status === 200) {
            landed[name]++;
            // A write that landed persisted the settle: nothing is left pending on the row. Not the claim, which since C10
            // writes nothing of the credits but a guard (the next credits write, `credits/settle` first, persists it).
            const row = await logical(h);
            if (name !== 'claim' && row?.branchSettle !== undefined) failures.push(`${sq.join(',')}: ${name} left the settle unpersisted`);
          }
          // After EVERY step, not only the last.
          for (const f of await invariants(h)) failures.push(`${sq.join(',')} at ${name}: ${f}`);
        }
      }
      expect(failures).toEqual([]);
      // Not vacuous, per route (the PR 1729 review: a bare total let Switch or Return refuse every time and still pass): how
      // many times each route landed over the whole sweep, pinned exactly, so a route that stops landing (or starts where it
      // must not) moves its own number.
      expect(landed).toEqual(LANDED[label]);
    }, 120_000);
  }
});
