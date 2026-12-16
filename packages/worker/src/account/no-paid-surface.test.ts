/**
 * GH-2046 (Premium P0d, the lead's rulings of 4 Dec 2026): accounts stay and earned Roar coins stay, and `/api/account/*`
 * never serves a paid field or a purchase path. The game is bought once and sells nothing for money (GH-2043).
 *
 * This is the guard. It drives EVERY route of `ACCOUNT_ROUTES` once (the money routes with the credits flag open, so the
 * credit answers are walked too), and goes red when:
 *   1. any answer, at any depth, has a key made of a purchase word (`price`, `checkout`, `sku`, ...);
 *   2. a `paid` key turns up anywhere but the legacy zero fields below, or one of them is not the number 0 (a JSON text
 *      column of the export is parsed and walked too, and an all-lowercase compound such as `unitprice` is read as its parts);
 *   3. a route is added to the table without being walked here (or exempted, with a reason), or a path of the table is a
 *      purchase word;
 *   4. a purchase path is asked of the live dispatcher and answers anything but its own 404.
 *
 * The deny-lists and the allow-list are LITERALS in this file: none is imported from the code under test, so adding a
 * field there cannot also add it here. The legacy zeros are the wire shape the app and the saved files still carry
 * (`WalletView.paid: 0`, a receipt's `coins.paid`, a track entitlement's `paidTiers`, the exported `paid` and `paid_delta`
 * columns); `walletWrite` throws on a non-zero one. They are pinned to the number 0 at exactly these paths. Whether the zeros themselves go is a wire change
 * for the app and the saved files, not this guard's.
 *
 * Adds no query to any route: it only reads what the routes already answer.
 */
import { parseWorld, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { BRANCHES_OPEN } from '@lions/data/branches-open';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_ROUTES, handleAccount, matchPath } from './routes';
import { accountHarness, seedFullMember, seedWalletMember, setWalletEntitlements, testCouponTable } from './test-kit';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const MIN = 120_000;
const [M1 = ''] = worldMissionIds(parseWorld(world));
const CODE = 'P0D-TEST-CODE';
const DEVICE = 'dddddddd-0046-4ddd-8ddd-dddddddddddd';
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-0046-4046-8046-004600460046`;

// ---- The literals -------------------------------------------------------------------------------------------------

/** A key is split into lowercase words (`unitPrice`, `price_cents`, `sku-id` all give `price`/`sku`). Any of these words in
 *  an answer's key is a price or a purchase. */
const DENIED_WORDS: ReadonlySet<string> = new Set([
  'price', 'prices', 'pricing', 'purchase', 'purchases', 'purchased', 'checkout', 'sku', 'skus', 'payment', 'payments', 'billing',
  'invoice', 'invoices', 'subscription', 'subscriptions', 'stripe', 'paypal', 'cart', 'currency', 'iap', 'buy', 'bought', 'order', 'orders',
]);
/** The words long enough to be read INSIDE an all-lowercase compound key (`unitprice`, `checkouturl`), where no word break
 *  shows. The short ones (`sku`, `cart`, `iap`, `buy`, `order`) stay whole-word only: `border` and `reorder` are not orders. */
const COMPOUND_WORDS: readonly string[] = [
  'price', 'purchase', 'checkout', 'payment', 'billing', 'invoice', 'subscription', 'stripe', 'paypal', 'currency',
];
/** The same words as a path segment of a route (`checkout`, `purchase/start`). `spend` and `credits/spend` are the earned-coin
 *  and earned-credit Buys, which pay nothing in money, so `spend` is not here. */
const DENIED_SEGMENTS: readonly string[] = [
  'price', 'prices', 'purchase', 'purchases', 'checkout', 'sku', 'skus', 'pay', 'payment', 'payments', 'billing', 'invoice', 'invoices',
  'subscribe', 'subscription', 'subscriptions', 'stripe', 'paypal', 'cart', 'iap', 'buy', 'order', 'orders', 'store', 'shop', 'redeem-purchase',
];
/** The only places a `paid` word may stand, each a number that must be 0. `[]` is any array index and `*` is any one key (a
 *  unit id, a track). A leaf is named by the path from the answer's root. */
const LEGACY_ZERO_PATHS: ReadonlySet<string> = new Set([
  '.wallet.paid', // spend, coupon, reset-free, victory
  '.wallet.receipts[].coins.paid',
  '.state.wallet.paid', // claim
  '.state.wallet.receipts[].coins.paid',
  '.tables.wallet[].paid', // export
  '.tables.coin_journal[].paid_delta',
  // GH-2248: a Return's answer (`branch/return`) carries the coins it refunded as the wallet's own `{ free, paid }` pair; `paid` is
  // the number 0 (the route refuses a refund that would put a paid coin in the wallet, branch.ts), so it is a legacy zero like a receipt's.
  '.refund.coins.paid',
  // A track entitlement's `paidTiers` (economy's TrackEntitlement): how many tiers a paid coin bought, always 0 now. The
  // upgrades of a wallet are keyed by unit, then by track. `entitlements.units.<id>.paid` is NOT here: it stays refused.
  '.wallet.entitlements.upgrades.*.*.paidTiers',
  '.state.wallet.entitlements.upgrades.*.*.paidTiers',
  '.tables.wallet[].entitlements.upgrades.*.*.paidTiers',
]);
/** `paid` and `campaign_paid` of the brigade credit record are what a mission PAID IN CREDITS to the player (an earned
 *  improvement record), not money. They are an object (or its JSON text in the export), never a number to compare with 0. */
const CREDIT_RECORD_PATHS: ReadonlySet<string> = new Set([
  '.tables.brigade_state[].paid',
  '.tables.brigade_state[].campaign_paid',
  '.tables.campaign_state[].brigade.paid', // the stored campaign's brigade account, JSON text in the export
  '.tables.campaign_state[].brigade.campaign_paid',
  '.credits.paid',
  '.credits.campaign_paid',
  '.credits.row.paid',
  '.credits.row.campaign_paid',
  '.campaign.brigade.paid',
  '.campaign.brigade.campaign_paid',
  '.state.campaign.brigade.paid',
  '.state.campaign.brigade.campaign_paid',
  '.state.credits.paid',
  '.state.credits.campaign_paid',
  '.state.credits.row.paid',
  '.state.credits.row.campaign_paid',
  '.creditsRow.paid', // coupon, reset-free: the member's brigade row as the route left it
  '.creditsRow.campaign_paid',
  '.body.account.paid', // a saved slot's own brigade account, as the player saved it
  '.body.account.campaign_paid',
]);
/** The routes of the table this walk does not drive to a 2xx, and why. Anything else in the table must have a case below. */
const NOT_WALKED_TO_SUCCESS: ReadonlySet<string> = new Set([
  'POST steam/start', // redirects to Steam; the walk records whatever it answers
  'GET steam/return',
  'POST google/start',
  'GET google/return',
  'DELETE identity/:id', // needs a linked identity; answered here with its error shape
]);

// ---- The walker ---------------------------------------------------------------------------------------------------

/** A path against a list entry: `*` stands for exactly one key. */
function pathIn(list: Iterable<string>, path: string): boolean {
  for (const p of list) {
    const re = new RegExp(`^${p.split('*').map((x) => x.replace(/[.[\]]/g, '\\$&')).join('[^.\\[\\]]+')}$`);
    if (re.test(path)) return true;
  }
  return false;
}

/** The parsed value of a string that is JSON text of an object or array (the export's `entitlements`, `detail`, `brigade` and
 *  slot `body` columns), else the value itself. */
function unwrapText(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const t = v.trim();
  if (!(t.startsWith('{') || t.startsWith('['))) return v;
  try {
    const parsed: unknown = JSON.parse(t);
    return parsed !== null && typeof parsed === 'object' ? parsed : v;
  } catch {
    return v;
  }
}

const words = (key: string): string[] =>
  key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '');

interface Leaf { path: string; key: string; value: unknown }
function leaves(v: unknown, path = ''): Leaf[] {
  if (Array.isArray(v)) return v.flatMap((x) => leaves(unwrapText(x), `${path}[]`));
  if (v !== null && typeof v === 'object') {
    return Object.entries(v).flatMap(([k, x]) => [{ path: `${path}.${k}`, key: k, value: x }, ...leaves(unwrapText(x), `${path}.${k}`)]);
  }
  return [];
}

/** A key's own purchase words: whole words, plus the long ones read inside an all-lowercase compound. */
function purchaseWords(key: string): string[] {
  const w = words(key);
  const squashed = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return [...new Set([...w.filter((x) => DENIED_WORDS.has(x)), ...COMPOUND_WORDS.filter((x) => squashed.includes(x))])];
}
/** A key is a `paid` field when `paid` is one of its words or sits inside an all-lowercase compound (`paidcoins`). */
const isPaidKey = (key: string): boolean => words(key).includes('paid') || key.toLowerCase().includes('paid');

/** Every complaint about one answer: a denied word in a key, or a `paid` word anywhere but where it is allowed. */
function complaints(answer: unknown): string[] {
  const out: string[] = [];
  for (const { path, key, value } of leaves(answer)) {
    const denied = purchaseWords(key);
    if (denied.length > 0) out.push(`${path}: key has the purchase word "${denied[0]}"`);
    if (!isPaidKey(key)) continue;
    if (pathIn(LEGACY_ZERO_PATHS, path)) {
      if (value !== 0) out.push(`${path}: the legacy paid field is ${JSON.stringify(value)}, not the number 0`);
    } else if (!pathIn(CREDIT_RECORD_PATHS, path)) {
      out.push(`${path}: a paid field outside the legacy zeros`);
    }
  }
  return out;
}

// ---- The walk -----------------------------------------------------------------------------------------------------

interface Walked { key: string; method: string; path: string; status: number; body: unknown }

/** Every route once. The credits flag is open and the member holds a brigade row, so the credit answers exist. */
let memo: Promise<Walked[]> | null = null;
/** The walk costs a second; the guards below read one run of it. */
const walkOnce = (): Promise<Walked[]> => (memo ??= walkEveryRoute());

async function walkEveryRoute(): Promise<Walked[]> {
  const clock = { now: T0 };
  const h = accountHarness({
    now: T0,
    handler: (req, env) =>
      handleAccount(req, env, clock.now, {
        fetch: async () => new Response('no', { status: 500 }),
        minWinSeconds: { [M1]: 60 },
        coupons: testCouponTable(CODE),
      }),
  });
  const { cookie } = await seedWalletMember(h.db, 'm1', T0, { free: 1000 });
  // A second database: a member with a row in EVERY table (it is also called `m1`), for the full export and the match list.
  const h2 = accountHarness({ now: T0 });
  const full = await seedFullMember(h2.db, T0);
  // The member holds an upgrade on the coin path, so the answers that carry the wallet carry a track entitlement (and its
  // `paidTiers`), the real wire shape of a member who bought one.
  await setWalletEntitlements(h.db, 'm1', { units: {}, upgrades: { mbt_lavi: { firepower: { tier: 1, paidTiers: 0 } } } });
  await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  const fields = { balance: 2000, earned_total: 2000, paid: {}, campaign_paid: {}, unlocks: [] as string[], upgrades: {} };
  await h.db
    .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 2000, 2000, '{}', '{}', '[]', '{}', '{}', '{}', 1, 1)")
    .run();
  await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 2000, '{}', 'seed', 'migrate')").run();
  const brigade = { version: 2, ...fields, grants: [{ source: 'earned', amount: 2000, missionId: M1, at: 1 }], coupons: [] };
  await h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', '{}', ?1, 10, 1, 1)").bind(JSON.stringify(brigade)).run();

  const walked: Walked[] = [];
  const hit = async (method: string, path: string, init: { cookie?: string; body?: unknown; on?: typeof h2 } = {}): Promise<Response> => {
    const res = await (init.on ?? h).call(method, `/api/account/${path}`, { cookie: init.cookie, body: init.body });
    const text = await res.clone().text();
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* a redirect or an empty answer: kept as text */ }
    const route = ACCOUNT_ROUTES.find((r) => r.method === method && matchPath(r.pattern, path) !== null);
    walked.push({ key: route === undefined ? `${method} ${path} (no such route)` : `${method} ${route.pattern}`, method, path, status: res.status, body });
    return res;
  };

  await hit('GET', 'open');
  await hit('GET', 'me', { cookie });
  await hit('GET', 'state', { cookie });
  await hit('GET', 'matches', { cookie: full.cookie, on: h2 });
  await hit('GET', 'coins', { cookie });
  await hit('GET', 'export', { cookie: full.cookie, on: h2 });
  await hit('GET', 'export', { cookie });
  await hit('PATCH', 'profile', { cookie, body: { op_id: op(), displayName: 'Callsign' } });
  const slot = { version: 1, id: 's1', name: 'n', savedAt: 5, build: 'b1', ledger: {}, account: {}, tutorialDone: true };
  await hit('PUT', 'slots/s1', { cookie, body: { op_id: op(), name: 'My slot', savedAt: 5, build: 'b1', body: slot } });
  await hit('GET', 'slots/s1', { cookie });
  await hit('DELETE', 'slots/s1', { cookie, body: { op_id: op() } });
  await hit('PUT', 'campaign', { cookie, body: { op_id: op(), base: 1, ledger: {}, brigade, tutorialDone: true } });
  await hit('POST', 'mission/start', { cookie, body: { op_id: 'start', missionId: M1 } });
  const start = op();
  await hit('POST', 'mission/start', { cookie, body: { op_id: start, missionId: M1 } });
  clock.now = T0 + MIN;
  await hit('POST', 'victory', { cookie, body: { op_id: op(), missionId: M1, stars: 2, start, base: 2, campaign: null, credit: { carrying: 0, fielded: 9, lost: 0, roe: 100 } } });
  await hit('POST', 'credits/spend', { cookie, body: { op_id: op(), item: 'unit', unitId: 'mbt_lavi' } });
  await hit('POST', 'spend', { cookie, body: { op_id: op(), item: 'unit', unitId: 'dozer_d9' } });
  await hit('POST', 'coupon', { cookie, body: { op_id: op(), code: CODE } });
  // Before reset-free, which empties the wallet: the claim answers the member's wallet with the upgrade it still holds.
  await hit('POST', 'claim', {
    cookie,
    body: { op_id: op(), device_id: DEVICE, campaign: null, slots: [], wallet: { coins: { free: 10, paid: 0 }, entitlements: { units: {}, upgrades: {} } }, coupons: [] },
  });
  await hit('POST', 'reset-free', { cookie, body: { op_id: op() } });
  await hit('POST', 'credits/new-campaign', { cookie, body: { op_id: op() } });
  await hit('POST', 'credits/settle', { cookie, body: { op_id: op() } });
  // GH-2248: the branch pair is in the table now the switch is open. Each is driven to a 200 by a member of its own who holds the
  // Lavi's old linear firepower tier 3 in the wallet and in the campaign's account (a legacy tier: Switch moves it, Return refunds it).
  for (const [who, which] of [['m4', 'switch'], ['m5', 'return']] as const) {
    const legacy = await seedWalletMember(h.db, who, T0, { free: 200 });
    await setWalletEntitlements(h.db, who, { units: { mbt_lavi: { free: true } }, upgrades: { mbt_lavi: { firepower: { tier: 3, paidTiers: 0 } } } });
    const acct = { balance: 0, earned_total: 2000, grants: [{ source: 'earned', amount: 2000, missionId: M1, at: 1 }], upgrades: { mbt_lavi: { firepower: 3 } } };
    await h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES (?1, '{}', ?2, 10, 1, 1)").bind(who, JSON.stringify(acct)).run();
    await hit('POST', `branch/${which}`, { cookie: legacy.cookie, body: { op_id: op(), unitId: 'mbt_lavi', track: 'firepower' } });
  }
  await hit('DELETE', 'identity/nope', { cookie, body: { op_id: op() } });
  await hit('POST', 'steam/start', { body: {} });
  await hit('GET', 'steam/return');
  await hit('POST', 'google/start', { body: {} });
  await hit('GET', 'google/return');
  // The session ends last: a second member signs out everywhere, a third deletes the account, the first logs out.
  const other = await seedWalletMember(h.db, 'm2', T0);
  await hit('POST', 'logout-all', { cookie: other.cookie, body: {} });
  const third = await seedWalletMember(h.db, 'm3', T0);
  await hit('POST', 'delete', { cookie: third.cookie, body: {} });
  await hit('POST', 'gone', { body: {} });
  await hit('POST', 'logout', { cookie, body: {} });
  return walked;
}

describe('no route under /api/account/ serves a paid field or a purchase path (GH-2046)', () => {
  it('every answer of every route is clean: no purchase word in a key, and a paid word only as a legacy zero', async () => {
    const walked = await walkOnce();
    const bad = walked.flatMap((w) => complaints(w.body).map((c) => `${w.method} ${w.path} (${w.status}): ${c}`));
    expect(bad).toEqual([]);
  });

  it('the walk is not vacuous: the money and credit routes answered 200, and the legacy zeros really were seen', async () => {
    const walked = await walkOnce();
    const status = (key: string): number[] => walked.filter((w) => w.key === key).map((w) => w.status);
    for (const key of [
      'GET open', 'GET me', 'GET state', 'GET matches', 'GET coins', 'GET export', 'POST spend', 'POST coupon', 'POST reset-free', 'POST victory',
      'POST claim', 'POST credits/spend', 'POST credits/new-campaign', 'POST credits/settle', 'PUT campaign', 'PATCH profile',
      'POST branch/switch', 'POST branch/return',
    ]) expect(status(key), key).toContain(200);
    // Each legacy zero path is reached by some answer (an allow-list entry nothing reaches is dead and hides a drift).
    const reached = new Set(walked.flatMap((w) => leaves(w.body).filter((l) => isPaidKey(l.key)).map((l) => l.path)));
    for (const p of LEGACY_ZERO_PATHS) expect([...reached].some((r) => pathIn([p], r)), p).toBe(true);
    for (const p of ['.tables.brigade_state[].paid', '.tables.brigade_state[].campaign_paid']) expect(reached.has(p), p).toBe(true);
    // Nothing paid was seen that is not on one of the two lists.
    for (const p of reached) expect(pathIn(LEGACY_ZERO_PATHS, p) || pathIn(CREDIT_RECORD_PATHS, p), p).toBe(true);
  });

  it('every route of the table is walked here, or named in NOT_WALKED_TO_SUCCESS with its reason', async () => {
    const walked = await walkOnce();
    const seen = new Set(walked.map((w) => w.key));
    const table = ACCOUNT_ROUTES.map((r) => `${r.method} ${r.pattern}`);
    expect(table.filter((k) => !seen.has(k) && !NOT_WALKED_TO_SUCCESS.has(k))).toEqual([]);
    // Every call of the walk was a real route (a typo would walk nothing).
    expect([...seen].filter((k) => k.endsWith('(no such route)'))).toEqual([]);
    // The exemptions are all in the table. (Until GH-2248 the branch pair was exempt while BRANCHES_OPEN kept it out of the
    // table, and this went red the day the switch opened: it is now walked to a 200 below.)
    for (const k of NOT_WALKED_TO_SUCCESS) expect(table, k).toContain(k);
    expect(BRANCHES_OPEN).toBe(true);
    expect(table).toContain('POST branch/switch');
    expect(table).toContain('POST branch/return');
  });

  it('no path of the router table is a purchase word, and the dispatcher answers a purchase path with its own 404', async () => {
    for (const r of ACCOUNT_ROUTES) {
      for (const seg of r.pattern.split('/')) expect(DENIED_SEGMENTS, `${r.method} ${r.pattern}`).not.toContain(seg.toLowerCase());
    }
    const h = accountHarness({ now: T0 });
    const { cookie } = await seedWalletMember(h.db, 'm1', T0, { free: 1000 });
    const before = (await h.db.prepare('SELECT free, paid, revision FROM wallet').first<{ free: number; paid: number; revision: number }>()) ?? null;
    for (const seg of DENIED_SEGMENTS) {
      for (const method of ['GET', 'POST', 'PUT']) {
        const res = await h.call(method, `/api/account/${seg}`, { cookie, body: method === 'GET' ? undefined : { op_id: op() } });
        expect([res.status, await res.json()], `${method} ${seg}`).toEqual([404, { error: 'not_found' }]);
      }
    }
    expect(await h.db.prepare('SELECT free, paid, revision FROM wallet').first()).toEqual(before);
  });
});

describe('the guard itself fails on what it guards against (a constructed input for each rule)', () => {
  it('a purchase word in a key, at any depth, is a complaint', () => {
    expect(complaints({ ok: true, wallet: { free: 1, items: [{ unitPrice: 5 }] } })).toEqual(['.wallet.items[].unitPrice: key has the purchase word "price"']);
    expect(complaints({ checkout_url: 'x' })).toEqual(['.checkout_url: key has the purchase word "checkout"']);
    expect(complaints({ sku: 'a', priceCents: 1 }).length).toBe(2);
    expect(complaints({ prices: [] })).toEqual(['.prices: key has the purchase word "prices"']);
  });
  it('a paid field anywhere but the legacy zeros is a complaint, and a legacy zero that is not 0 is one', () => {
    expect(complaints({ paid: 0 })).toEqual(['.paid: a paid field outside the legacy zeros']);
    expect(complaints({ me: { paidCoins: 3 } })).toEqual(['.me.paidCoins: a paid field outside the legacy zeros']);
    expect(complaints({ wallet: { free: 1, paid: 0 } })).toEqual([]);
    expect(complaints({ wallet: { free: 1, paid: 1 } })).toEqual(['.wallet.paid: the legacy paid field is 1, not the number 0']);
    expect(complaints({ wallet: { receipts: [{ coins: { free: 1, paid: '0' } }] } })).toEqual(['.wallet.receipts[].coins.paid: the legacy paid field is "0", not the number 0']);
  });
  it('a track entitlement\'s paidTiers is a legacy zero, only at the upgrades path and only as 0; a unit entitlement paid stays refused', () => {
    const up = (paidTiers: unknown) => ({ wallet: { entitlements: { units: {}, upgrades: { mbt_lavi: { firepower: { tier: 1, paidTiers } } } } } });
    expect(complaints(up(0))).toEqual([]);
    expect(complaints(up(2))).toEqual(['.wallet.entitlements.upgrades.mbt_lavi.firepower.paidTiers: the legacy paid field is 2, not the number 0']);
    expect(complaints({ wallet: { entitlements: { units: { mbt_lavi: { paid: true } }, upgrades: {} } } })).toEqual([
      '.wallet.entitlements.units.mbt_lavi.paid: a paid field outside the legacy zeros',
    ]);
    // Not at another depth: the wildcard is one key, not any number of them.
    expect(complaints({ wallet: { entitlements: { upgrades: { mbt_lavi: { paidTiers: 0 } } } } }).length).toBe(1);
  });
  it('a JSON text column is parsed before it is walked', () => {
    const entitlements = JSON.stringify({ units: { x: { paid: true } }, upgrades: {} });
    expect(complaints({ tables: { wallet: [{ entitlements }] } })).toEqual(['.tables.wallet[].entitlements.units.x.paid: a paid field outside the legacy zeros']);
    expect(complaints({ tables: { coin_journal: [{ detail: JSON.stringify({ sku: 'a' }) }] } })).toEqual(['.tables.coin_journal[].detail.sku: key has the purchase word "sku"']);
    expect(complaints({ tables: { slot: [{ body: JSON.stringify({ account: { price: 1 } }) }] } })).toEqual(['.tables.slot[].body.account.price: key has the purchase word "price"']);
    expect(complaints({ note: 'not json {', other: '[unclosed' })).toEqual([]);
  });
  it('an all-lowercase compound key is read as its parts: unitprice, checkouturl, paidcoins', () => {
    expect(complaints({ unitprice: 5 })).toEqual(['.unitprice: key has the purchase word "price"']);
    expect(complaints({ checkouturl: 'x' })).toEqual(['.checkouturl: key has the purchase word "checkout"']);
    expect(complaints({ paidcoins: 1 })).toEqual(['.paidcoins: a paid field outside the legacy zeros']);
    // The short words stay whole-word only: these are not purchases.
    expect(complaints({ border: 1, reorder: 2, cartography: 3, ibuyer: 4 })).toEqual([]);
  });
  it('the brigade credit record is not money, and a field that only looks like one is not flagged', () => {
    expect(complaints({ tables: { brigade_state: [{ paid: '{"m":40}', campaign_paid: '{}' }] } })).toEqual([]);
    expect(complaints({ receipts: [{ kind: 'earn' }], earn: {}, free: 4, coins: [] })).toEqual([]);
  });
});
