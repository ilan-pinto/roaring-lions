/**
 * The budgeted write routes' query-budget world (GH-2270), shared by `write-budget.test.ts` (the shipped switch, the pins) and
 * `write-budget-open.test.ts` (the same routes with the branch switch flipped open by `vi.mock`, which a module imported after
 * the mock sees). The claim and `credits/settle` keep their own world (`claim-budget.test-helper.ts`); this one serves every
 * other row of `budget.test.ts`'s BUDGETED table.
 *
 * Each route is measured in its worst case, one request metered as its own invocation (`test-d1-meter.ts`, gated by `calls`
 * against the platform's 50; the per-statement count is reported, not gated; D1 only, as the limit is: KV is not metered):
 *   - the session's first request of the day, so `readSession` adds its refresh batch;
 *   - the credits flag open (with the branch switch, where the open file flips it) and a migrated member: a `brigade_state`
 *     row, its balancing journal row and a stored campaign mirroring it, so every route that reads credits reads them; or, with
 *     `unmigrated`, a stored campaign and no row yet, so every credit route seeds it lazily in its own batch (GH-1680 C6), the
 *     worst case;
 *   - `fails` of the route's own batches lost to a racing writer that moves the wallet, campaign and brigade revisions
 *     together (`race`, run on the raw database, outside the meter; the CALLER's literal, a test file, as
 *     `claim-budget.test-helper.ts` takes it: `coin.test.ts`'s A2-27 reads every non-test source here for a wallet write), so `budgetedOp` re-reads and rebuilds up to `CAS_TRIES`.
 *     A route whose batch guards none of them never loses: `opBatches` (the route's batches run) says which, so a race that
 *     cost nothing is visible, never vacuous.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { emptyAccount, parseWorld, SAVE_VERSION, worldMissionIds } from '@lions/economy';
import { creditBoundOf } from '@lions/economy/credit-earn';
import { world } from '@lions/data';
import { expect } from 'vitest';
import { CAS_TRIES } from './config';
import { ACCOUNT_ROUTES, handleAccount } from './routes';
import { accountHarness, seedWalletMember, setWalletEntitlements, testCouponTable } from './test-kit';
import { metered, newMeter, type Meter } from '../test-d1-meter';

export const DAY = 86_400_000;
export const T0 = 20_000 * DAY + 3_600_000;
/** The Free plan's queries per Worker invocation (a batch counts as one). */
export const LIMIT = 50;
const MIN = 120_000;
export const [M1 = '', M2 = ''] = worldMissionIds(parseWorld(world));
/** The code every `POST coupon` row redeems. */
export const CODE = 'WRITE-BUDGET-CODE';
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-e0e0-4e0e-8e0e-e0e0e0e0e0e0`;
/** The session refresh `readSession` batches on a session's first request of the day: not the route's own batch. */
const REFRESH = /^\d+\/\d+ batch\(\d+\) UPDATE session SET expires_at/;

const ledgerOf = (ids: string[]) => ({
  'campaign.completed_missions': ids,
  'campaign.mission_results': Object.fromEntries(ids.map((id) => [id, { stars: 3, roe: 0, ticks: 0, lost: 0 }])),
});
const BALANCE = 1000;
const brigadeFields = { balance: BALANCE, earned_total: BALANCE, paid: {}, campaign_paid: {}, unlocks: [] as string[], upgrades: { inf_squad: { armour: 1 } } };
const mirror = { version: 2, ...brigadeFields, grants: [{ source: 'earned', amount: BALANCE, missionId: M1, at: 1 }], coupons: [] };
const slotOf = (id: string) => ({ version: SAVE_VERSION, id, name: 'n', savedAt: 5, build: 'b1', ledger: ledgerOf([M1]), account: emptyAccount(), tutorialDone: true });
/** The player slots a member may hold (`PUT slots/:id`'s cap is 12): the world fills all but one, so a new slot counts the room
 *  (the full world fills all 12, and the 4 system slots). */
const PLAYER_SLOTS = 11;
const SYSTEM_SLOTS = 4;
/** `COINS_PAGE_MAX` and `MATCHES_PAGE_MAX`. */
export const FULL_PAGE = 50;

export interface Run {
  status: number;
  calls: number;
  statements: number;
  /** The route's own batches run (a lost one and the one that landed): `fails + 1` when the route can lose a race. */
  opBatches: number;
  /** The races staged (a racing write before a route batch). */
  raced: number;
  over: number;
  log: string[];
  /** The answer's body, as text. */
  body: string;
}

export interface WriteWorld {
  /** One request, metered as its own invocation, with `fails` of its batches lost to the racing writer. `spent`: the queries
   *  the invocation has already made before it (the not-blind check). */
  run: (row: WriteRow, fails: number, spent?: number) => Promise<Run>;
}

/** One budgeted write route: `prepare` runs unmetered (a mission start before a victory), `call` is the metered request. */
export interface WriteRow {
  key: string;
  prepare?: (w: Ctx) => Promise<void>;
  call: (w: Ctx) => Promise<Response>;
}
export interface Ctx {
  call: (method: string, path: string, body: Record<string, unknown>) => Promise<Response>;
  /** Moves the server clock (a victory's win floor). */
  later: (ms: number) => void;
  /** A fresh op id (a body's own `op_id` replaces the one `call` makes). */
  op: () => string;
  /** Ids a `prepare` hands to its `call`. */
  ids: Record<string, string>;
  campaignRevision: () => number;
}

const db0 = (h: { db: unknown }): DatabaseSync => (h.db as { raw: DatabaseSync }).raw;

/** A coupon table entry, as `deps.coupons` takes it. */
export type CouponEntry = { id: string; sha256: string; credits?: number; coins?: number };

/** A fresh member in the worst-case world described above. With `branched` (the open file), every store holds the Lavi's
 *  firepower at the legacy tier 3, unsettled: the wallet's entitlement, the `brigade_state` row and the campaign mirror, so
 *  every route that settles a branched tier on its way (`settleRow`) does, and `branch/switch` and `branch/return` land. */
/** With `full` (GH-2271, the read routes), the member is the largest the limits allow where a read's size could grow: every
 *  player and system slot, more coin-history rows and matches than a full page, every identity and a stored campaign. */
export async function writeWorld(o: { race: readonly string[]; branched?: boolean; unmigrated?: boolean; full?: boolean; seed?: (db: DatabaseSync) => void; coupons?: readonly CouponEntry[] }): Promise<WriteWorld> {
  const meter: Meter = newMeter();
  const clock = { now: T0 };
  let metering = false;
  let fails = 0;
  let raced = 0;
  let opBatches = 0;
  let raw: DatabaseSync | null = null;
  const meterOpts = {
    limit: LIMIT,
    by: 'calls' as const,
    beforeBatch: () => {
      // The meter logs the batch before this hook runs, so its line is the last one.
      if (REFRESH.test(meter.log.at(-1) ?? '')) return;
      opBatches++;
      if (raced < fails && raw !== null) {
        raced++;
        for (const sql of o.race) raw.prepare(sql).run();
      }
    },
  };
  const h = accountHarness({
    now: T0,
    handler: (req, env) =>
      handleAccount(
        req,
        // Both databases on ONE meter (GH-2271): the platform's limit is per invocation, and `POST delete` also writes the
        // telemetry database (`env.DB`). No other account route touches it.
        metering ? { ...env, ACCOUNTS: metered(env.ACCOUNTS, meter, meterOpts), DB: metered(env.DB, meter, meterOpts) } : env,
        clock.now,
        { fetch: async () => new Response('no', { status: 500 }), minWinSeconds: { [M1]: 60, [M2]: 60 }, coupons: o.coupons ?? testCouponTable(CODE) },
      ),
  });
  raw = db0(h);
  const db = raw;
  const { cookie } = await seedWalletMember(h.db, 'm1', T0, { free: 1_000_000 });
  const fields = o.branched === true ? { ...brigadeFields, unlocks: ['mbt_lavi'], upgrades: { ...brigadeFields.upgrades, mbt_lavi: { firepower: 3 } } } : brigadeFields;
  // Unmigrated, the stored campaign is what the lazy seed reads: its grants must be ones the seed trusts (each earned grant at
  // or under its mission's ceiling), or the seed reads a balance of 0 and every credit route is refused before it writes.
  const trusted = worldMissionIds(parseWorld(world)).flatMap((id) => {
    const ceiling = creditBoundOf(id)?.ceiling ?? 0;
    return ceiling > 0 ? [{ source: 'earned', amount: ceiling, missionId: id, at: 1 }] : [];
  });
  const total = trusted.reduce((a, g) => a + g.amount, 0);
  const camp = o.unmigrated === true ? { ...mirror, ...fields, balance: total, earned_total: total, grants: trusted } : { ...mirror, ...fields };
  if (o.branched === true) {
    await setWalletEntitlements(h.db, 'm1', { units: { mbt_lavi: { free: true } }, upgrades: { mbt_lavi: { firepower: { tier: 3, paidTiers: 0 } } } });
  }
  db.prepare("INSERT INTO member_identity (id, member_id, provider, subject, created_at) VALUES ('is','m1','steam','76561197960287930',?)").run(T0);
  db.prepare("INSERT INTO member_identity (id, member_id, provider, subject, created_at) VALUES ('ip','m1','passkey','c1',?)").run(T0);
  db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  if (o.unmigrated !== true) {
    db.prepare(
      "INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', ?, ?, '{}', '{}', ?, ?, '{}', '{}', 1, 1)",
    ).run(BALANCE, BALANCE, JSON.stringify(fields.unlocks), JSON.stringify(fields.upgrades));
    db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', ?, '{}', 'seed', 'migrate')").run(BALANCE);
  }
  db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', ?, ?, 10, 1, 1)").run(JSON.stringify(ledgerOf([M1])), JSON.stringify(camp));
  for (let i = 0; i < PLAYER_SLOTS + (o.full === true ? 1 : 0); i++) {
    db.prepare("INSERT INTO save_slot (member_id, slot_id, name, saved_at, build, origin, body, bytes) VALUES ('m1', ?, 'x', 1, 'b', 'player', '{}', 2)").run(`p${i}`);
  }
  if (o.full === true) {
    for (let i = 0; i < SYSTEM_SLOTS; i++) {
      db.prepare("INSERT INTO save_slot (member_id, slot_id, name, saved_at, build, origin, body, bytes) VALUES ('m1', ?, 'x', 1, 'b', 'claim', '{}', 2)").run(`c${i}`);
    }
    // The coin rows and matches (more than a full page of 50 each) are the caller's `seed`, test files' literals: the single-writer
    // guards (`coin.test.ts`'s A2-27, `record.test.ts`'s one_record_writer) read every non-test source for a coin_journal or a
    // match_record write.
  }
  o.seed?.(db);
  const ctx: Ctx = {
    call: (method, path, body) => h.call(method, `/api/account/${path}`, { cookie, body: { op_id: op(), ...body } }),
    later: (ms) => void (clock.now += ms),
    op,
    ids: {},
    campaignRevision: () => (db.prepare("SELECT revision FROM campaign_state WHERE member_id = 'm1'").get() as { revision: number }).revision,
  };
  return {
    run: async (row, f, spent = 0) => {
      if (row.prepare !== undefined) await row.prepare(ctx);
      // The metered request is the session's first of the day.
      db.prepare('UPDATE session SET last_seen_day = last_seen_day - 1').run();
      Object.assign(meter, newMeter(), { calls: spent });
      fails = f;
      raced = 0;
      opBatches = 0;
      metering = true;
      try {
        const r = await row.call(ctx).catch((e: unknown) => new Response(String(e), { status: 599 }));
        const out = { status: r.status, calls: meter.calls, statements: meter.n, opBatches, raced, over: meter.over, log: [...meter.log] };
        metering = false;
        return { ...out, body: await r.text() };
      } finally {
        metering = false;
      }
    },
  };
}

/** Every budgeted write route but the claim and `credits/settle` (pinned in `claim-budget.test.ts`), each in a call that
 *  lands (200) on the world above. */
export const WRITE_ROWS: readonly WriteRow[] = [
  { key: 'PATCH profile', call: (w) => w.call('PATCH', 'profile', { displayName: 'Alpha' }) },
  { key: 'DELETE identity/:id', call: (w) => w.call('DELETE', 'identity/ip', {}) },
  { key: 'POST mission/start', call: (w) => w.call('POST', 'mission/start', { missionId: M1 }) },
  {
    key: 'POST victory',
    prepare: async (w) => {
      // A start's id is its op id (`victory.ts`).
      w.ids.start = w.op();
      const r = await w.call('POST', 'mission/start', { op_id: w.ids.start, missionId: M2 });
      if (r.status !== 200) throw new Error(`mission/start answered ${r.status}`);
      w.later(MIN);
    },
    // A win that carries its campaign and its credit facts: the grant, the campaign write and the mirror, all in one.
    call: (w) =>
      w.call('POST', 'victory', {
        missionId: M2,
        stars: 3,
        start: w.ids.start,
        base: w.campaignRevision(),
        campaign: { ledger: ledgerOf([M1, M2]), brigade: mirror, tutorialDone: true },
        credit: { carrying: 2, fielded: 10, lost: 0, roe: 100 },
      }),
  },
  { key: 'POST spend', call: (w) => w.call('POST', 'spend', { item: 'unit', unitId: 'dozer_d9' }) },
  { key: 'POST coupon', call: (w) => w.call('POST', 'coupon', { code: CODE }) },
  { key: 'PUT campaign', call: (w) => w.call('PUT', 'campaign', { base: w.campaignRevision(), ledger: ledgerOf([M1]), brigade: mirror, tutorialDone: true }) },
  // A NEW slot (the room is counted against the cap), the worst of a new one and an overwrite.
  { key: 'PUT slots/:id', call: (w) => w.call('PUT', 'slots/s1', { name: 'A', savedAt: 5, build: 'b1', body: slotOf('s1') }) },
  { key: 'DELETE slots/:id', call: (w) => w.call('DELETE', 'slots/p0', {}) },
  { key: 'POST reset-free', call: (w) => w.call('POST', 'reset-free', {}) },
  // A unit the branched world does not hold (it holds the Lavi).
  { key: 'POST credits/spend', call: (w) => w.call('POST', 'credits/spend', { item: 'unit', unitId: 'recon_drone' }) },
  { key: 'POST credits/new-campaign', call: (w) => w.call('POST', 'credits/new-campaign', {}) },
];

/** The two routes that exist only while the branch switch is open (the open file's), on the branched world: the Lavi's firepower. */
export const BRANCH_ROWS: readonly WriteRow[] = [
  { key: 'POST branch/switch', call: (w) => w.call('POST', 'branch/switch', { unitId: 'mbt_lavi', track: 'firepower' }) },
  { key: 'POST branch/return', call: (w) => w.call('POST', 'branch/return', { unitId: 'mbt_lavi', track: 'firepower' }) },
];

export interface Pin {
  /** The answer with 0, 1, 2, 3 batches lost. */
  status: readonly number[];
  /** `calls` with 0, 1, 2, 3 batches lost. */
  calls: readonly number[];
  /** The per-statement count at the worst case (the most `calls`, the most losses on a tie). Reported, not gated. */
  statements: number;
}
export const FLAT = (calls: number, statements: number): Pin => ({ status: [200, 200, 200, 200], calls: [calls, calls, calls, calls], statements });
export const RACED = (calls: readonly number[], statements: number): Pin => ({ status: [200, 200, 200, 409], calls, statements });
/** A route no race can reach (a read, a logout, gone): run once, with nothing lost. */
export const ONCE = (status: number, calls: number, statements: number): Pin => ({ status: [status], calls: [calls], statements });

/** Write routes pinned in another file: the claim and its settle in `claim-budget.test.ts` (GH-1432, GH-1680 C10), and the
 *  four unbudgeted ones in `read-budget.test.ts` (GH-2271), which pins them with the reads. */
export const READ_FILE_WRITES = ['POST delete', 'POST gone', 'POST logout', 'POST logout-all'] as const;
/** The OAuth hand-offs, GET and POST, every path pinned in `oauth-budget.test.ts` (GH-2300). They were this file's named
 *  exemptions until then. */
export const OAUTH_PINNED_HERE = ['POST steam/start', 'GET steam/return', 'POST google/start', 'GET google/return'] as const;
/** Each route pinned in another file, and that file. The sweep checks the file is there and names the route's path, so
 *  deleting or renaming a pin file turns the sweep red rather than leaving the route unmetered (GH-2300 review). It cannot
 *  see a pin that is skipped. */
const PINNED_ELSEWHERE: ReadonlyMap<string, string> = new Map<string, string>([
  ['POST claim', 'claim-budget.test.ts'],
  ['POST credits/settle', 'claim-budget.test.ts'],
  ...READ_FILE_WRITES.map((k): [string, string] => [k, 'read-budget.test.ts']),
  ...OAUTH_PINNED_HERE.map((k): [string, string] => [k, 'oauth-budget.test.ts']),
]);
/** Named exemptions, with the reason. None since GH-2300 pinned the OAuth routes; a route added here ships unmetered, so
 *  it needs its reason, and `oauth-budget.test.ts` refuses an OAuth route here. */
const EXEMPT: Readonly<Record<string, string>> = {};
/** The exempt routes' keys, for a test that asserts what is not among them. */
export const namedExemptions = (): string[] => Object.keys(EXEMPT);

/** The pin a run is checked against: the exact row, the non-vacuity of the race, and the gate. The pin's length says how many
 *  losses are run (0 to `calls.length - 1`): a write that retries runs to `CAS_TRIES`, a route no race reaches runs once. */
export async function checkRow(row: WriteRow, pin: Pin, world: () => ReturnType<typeof writeWorld>, ceiling: number): Promise<void> {
  const runs = [];
  expect(pin.calls.length - 1, `${row.key}: a pin cannot lose more batches than budgetedOp retries`).toBeLessThanOrEqual(CAS_TRIES);
  for (let fails = 0; fails < pin.calls.length; fails++) {
    const r = await (await world()).run(row, fails);
    const why = `${row.key}, ${fails} lost:\n${r.log.join('\n')}`;
    expect(r.over, why).toBe(0);
    expect(r.calls, why).toBeLessThanOrEqual(ceiling);
    // Not vacuous: the races staged are the ones asked for (up to the batches the route ran), and a row that rises with the
    // losses really did run a batch for each.
    expect(r.raced, why).toBe(Math.min(fails, r.opBatches));
    if (pin.calls[fails] !== pin.calls[0]) expect(r.opBatches, why).toBeGreaterThan(1);
    runs.push(r);
  }
  expect({ status: runs.map((r) => r.status), calls: runs.map((r) => r.calls) }).toEqual({ status: pin.status, calls: pin.calls });
  const worst = runs.reduce((a, b) => (b.calls >= a.calls ? b : a));
  expect(worst.statements, worst.log.join('\n')).toBe(pin.statements);
}

/** The sweep: every route of its kind (`write`: every non-GET; `read`: every GET) is pinned (here, or for a write in another
 *  file) or named exempt, and no list names a route that is not there, so a new route cannot ship unmetered and a renamed one
 *  cannot hide. */
export function unpinned(pins: Readonly<Record<string, unknown>>, kind: 'write' | 'read'): { unlisted: string[]; ghosts: string[] } {
  const listed = new Set([...Object.keys(pins), ...PINNED_ELSEWHERE.keys(), ...Object.keys(EXEMPT)]);
  const real = new Set(ACCOUNT_ROUTES.map((r) => `${r.method} ${r.pattern}`));
  const unproven = [...PINNED_ELSEWHERE].filter(([k, file]) => {
    const url = new URL(`./${file}`, import.meta.url);
    return !existsSync(url) || !readFileSync(url, 'utf8').includes(k.slice(k.indexOf(' ') + 1));
  });
  return {
    unlisted: [...real].filter((k) => k.startsWith('GET ') === (kind === 'read') && !listed.has(k)),
    ghosts: [...[...listed].filter((k) => !real.has(k)), ...unproven.map(([k, file]) => `${k} (not named in ${file})`)],
  };
}

/** The GET routes and the four unbudgeted writes (GH-2271), each on the full world. A GET's path carries its query. */
export const READ_ROWS: readonly WriteRow[] = [
  { key: 'GET open', call: (w) => w.call('GET', 'open', {}) },
  { key: 'GET me', call: (w) => w.call('GET', 'me', {}) },
  { key: 'GET state', call: (w) => w.call('GET', 'state', {}) },
  { key: 'GET matches', call: (w) => w.call('GET', `matches?limit=${FULL_PAGE}`, {}) },
  { key: 'GET coins', call: (w) => w.call('GET', `coins?limit=${FULL_PAGE}`, {}) },
  { key: 'GET slots/:id', call: (w) => w.call('GET', 'slots/p0', {}) },
  { key: 'GET export', call: (w) => w.call('GET', 'export', {}) },
  { key: 'POST logout', call: (w) => w.call('POST', 'logout', {}) },
  { key: 'POST logout-all', call: (w) => w.call('POST', 'logout-all', {}) },
  // No session and no D1 table of its own: it reads the tombstone from KV.
  { key: 'POST gone', call: (w) => w.call('POST', 'gone', { idHash: 'a'.repeat(64) }) },
];
/** `POST delete` with the telemetry box ticked (its batch on `env.DB`, then the member batch). Its race is a sign-in raising
 *  `last_seen_day` after the route read it, so the guard holds the batch back: the 503 `retry` path, the worst case. */
export const DELETE_ROW: WriteRow = { key: 'POST delete', call: (w) => w.call('POST', 'delete', { telemetryPlayer: '0123abcd-0000-4000-8000-00000000abcd' }) };

