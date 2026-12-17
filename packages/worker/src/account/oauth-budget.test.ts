/**
 * GH-2300: the four OAuth routes (`POST steam/start`, `GET steam/return`, `POST google/start`, `GET google/return`) stay under
 * the Workers Free plan's 50 D1 queries per invocation, pinned EXACTLY: each route's worst case, its success paths and its
 * first refusal (the challenge gone). Until this file they were the GH-2271 sweep's named exemptions;
 * `write-budget.test-helper.ts` now lists them as pinned here. The refusals not rowed here (no pre cookie, a pre mismatch, a
 * refused verdict, `closed`, the new-account budget spent, a link `already` held or to a known identity or a gone member) each
 * stop before a pinned row of their route has finished, so cost less than it: read off the code (17 Dec 2026), not metered.
 *
 * Metered as `read-budget.test.ts` meters (`test-d1-meter.ts`): gated by `calls` (a batch as one query, the platform's count)
 * against 50, with BOTH databases on one meter, and the statements a batch carries reported beside. D1 only: the per-minute
 * limiter is a binding, and Google's and Steam's endpoints are stubs here. Each row is read off this file's run (17 Dec 2026).
 *
 * The world is the worst the routes can meet: the per-address day budget on (an ip secret set), and a link's session on its
 * first request of the day (so `requireSession` refreshes it in a batch). The worst paths are races, staged here and asserted
 * to have happened:
 *   - a first sign-in whose `createMember` batch loses to the same identity made by a racing sign-in: the batch rolls back,
 *     and the route reads the winner, its public id and makes it a session (`member.ts`, `createMember`);
 *   - the worst of all: that sign-in after its first four batches each lost a `public_id` collision (`MAX_PUBLIC_ID_TRIES`
 *     is 5, and each lost try costs its batch and an identity read). Nobody can steer a collision on a random 40-bit id, but
 *     it is the true ceiling, so it is the pinned one;
 *   - a link whose identity insert loses a UNIQUE race to another member taking the same subject: Google's route reads the
 *     winner again, Steam's answers `taken` at once.
 * Measured: no path reads a row per anything, so no pin moves with the size of the database.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { D1Like, D1Stmt } from '../d1';
import { metered, newMeter, type Meter } from '../test-d1-meter';
import { SESSION_COOKIE } from './config';
import { googleNonce } from './google';
import { createSession } from './session';
import { accountHarness, steamStub } from './test-kit';
import { OAUTH_PINNED_HERE, namedExemptions } from './write-budget.test-helper';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const LIMIT = 50;
const CLIENT = 'test-client.apps.googleusercontent.com';
const SECRET = 'SECRET-sentinel';
const SUB = '110169484474386276334';
/** 17 digits, as Steam's claimed id must be, below the first individual account's (76561197960265728): no real account. */
const STEAM_ID = '76561190000000001';
const b64u = (buf: Buffer): string => buf.toString('base64url');

let priv: CryptoKey;
let pubJwk: JsonWebKey & { kid: string };
beforeAll(async () => {
  const k = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
  priv = k.privateKey;
  pubJwk = { ...(await crypto.subtle.exportKey('jwk', k.publicKey)), kid: 'g1', alg: 'RS256', use: 'sig' };
});

/** Google, as far as the Worker asks it: the JWKS, and a token endpoint that answers any code with an ID token for `SUB`,
 *  its nonce recomputed from the PKCE verifier the Worker sends (the Worker's own `googleNonce`). */
async function googleFetch(url: string, init: RequestInit): Promise<Response> {
  if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
    return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200, headers: { 'cache-control': 'public, max-age=3600' } });
  }
  if (url !== 'https://oauth2.googleapis.com/token') throw new Error('unexpected host ' + url);
  const verifier = new URLSearchParams(typeof init.body === 'string' ? init.body : '').get('code_verifier') ?? '';
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'g1', typ: 'JWT' })));
  const claims = { iss: 'https://accounts.google.com', aud: CLIENT, azp: CLIENT, sub: SUB, iat: now - 5, exp: now + 3000, nonce: await googleNonce(verifier) };
  const body = b64u(Buffer.from(JSON.stringify(claims)));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', priv, new TextEncoder().encode(`${head}.${body}`));
  return new Response(JSON.stringify({ id_token: `${head}.${body}.${b64u(Buffer.from(sig))}`, token_type: 'Bearer' }), { status: 200 });
}

/** A D1 whose first `run` of a statement matching `match` first runs `racer` on the raw database: a racing request landing
 *  between the route's read and its write. `raced()` says it fired. A batch runs the raw statements. Tests only. */
function raceOnRun(db: D1Like, match: RegExp, racer: () => Promise<unknown>): D1Like & { raced(): boolean } {
  let fired = false;
  const inner = new WeakMap<D1Stmt, D1Stmt>();
  const wrap = (s: D1Stmt, sql: string): D1Stmt => {
    const w: D1Stmt = {
      bind: (...v) => wrap(s.bind(...v), sql),
      first: <T,>() => s.first<T>(),
      all: <T,>() => s.all<T>(),
      run: async () => {
        if (!fired && match.test(sql)) {
          fired = true;
          await racer();
        }
        return s.run();
      },
    };
    inner.set(w, s);
    return w;
  };
  return { prepare: (sql) => wrap(db.prepare(sql), sql), batch: (ss) => db.batch(ss.map((x) => inner.get(x) ?? x)), raced: () => fired };
}

type H = ReturnType<typeof accountHarness>;
type Provider = 'google' | 'steam';
/** `collide`: `create` after four `public_id` collisions. */
type Race = 'create' | 'collide' | 'link';
interface Scenario {
  provider: Provider;
  /** What the route does: start a sign-in, or come back from the provider. */
  kind: 'start' | 'return';
  purpose: 'login' | 'link';
  /** For a return: a refused one (`expired`, the challenge gone), the identity already known, or a new one. */
  identity?: 'expired' | 'known' | 'new';
  race?: Race;
}
interface Run {
  status: number;
  code: string | null;
  calls: number;
  statements: number;
  over: number;
  raced: boolean;
  log: string[];
}

async function seedMember(h: H, id: string, identity?: { provider: Provider; subject: string }): Promise<void> {
  await h.db.prepare('INSERT INTO member (id, public_id, id_hash, user_handle, created_at, last_seen_day) VALUES (?1, ?2, ?3, ?4, ?5, 0)')
    .bind(id, 'PUB' + id, 'hash' + id, 'uh' + id, T0).run();
  await h.db.prepare('INSERT INTO profile (member_id, display_name, show_record, updated_at) VALUES (?1, ?2, 0, ?3)').bind(id, 'Callsign ' + id, T0).run();
  if (identity !== undefined) {
    await h.db.prepare(`INSERT INTO member_identity (id, member_id, provider, subject, state, created_at, last_used_day) VALUES (?1, ?2, ?3, ?4, 'active', ?5, 0)`)
      .bind('i' + id, id, identity.provider, identity.subject, T0).run();
  }
}

/** A session for `memberId`, on its first request of the day (`requireSession` then refreshes it in a batch). */
async function staleSession(h: H, memberId: string): Promise<string> {
  const s = await createSession(h.db, memberId, T0);
  await h.db.batch(s.statements);
  await h.db.prepare('UPDATE session SET last_seen_day = last_seen_day - 1 WHERE member_id = ?1').bind(memberId).run();
  return `${SESSION_COOKIE}=${s.token}`;
}

const startPath = (p: Provider): string => `/api/account/${p}/start`;

/** The world: accounts open, Steam open, Google's secrets set, the per-address budget on, a signed-in member `m1` (the link's
 *  owner, and the previous device session a Google login drops), and `m9`, who holds the identity on a `known` return. */
async function world(s: Scenario): Promise<{ h: H; cookie: string }> {
  const h = accountHarness({ now: T0, deps: s.provider === 'google' ? { fetch: googleFetch } : steamStub() });
  h.env.GOOGLE_CLIENT_ID = CLIENT;
  h.env.GOOGLE_CLIENT_SECRET = SECRET;
  (h.env as { TICKET_SECRET?: string }).TICKET_SECRET = 'ip-secret-for-the-day-budget';
  await h.db.prepare(`INSERT INTO flags VALUES ('accounts','open',0), ('steam','open',0)`).run();
  await seedMember(h, 'm1');
  if (s.identity === 'known') await seedMember(h, 'm9', { provider: s.provider, subject: s.provider === 'google' ? SUB : STEAM_ID });
  return { h, cookie: await staleSession(h, 'm1') };
}

/** One request on a fresh world, metered; a return is started first (unmetered), as the browser would have. */
async function run(s: Scenario, spent = 0): Promise<Run> {
  const { h, cookie } = await world(s);
  const purpose = `${s.provider}-${s.purpose}`;
  const meter: Meter = newMeter();
  meter.calls = spent;
  meter.n = spent;
  const subject = s.provider === 'google' ? SUB : STEAM_ID;
  // The racing request: the same identity made for another member (`m7`), between the route's read and its write.
  const racer = () => seedMember(h, 'm7', { provider: s.provider, subject });
  if (s.race === 'link') {
    const r = raceOnRun(h.db, /^INSERT INTO member_identity/, racer);
    return measure(h, s, purpose, cookie, metered(r, meter, { by: 'calls', limit: LIMIT }), meter, () => r.raced());
  }
  let raced = false;
  let creates = 0;
  const meteredDb = metered(h.db, meter, {
    by: 'calls',
    limit: LIMIT,
    // `createMember`'s batch is the one batch of four inserts and a session (7 statements): the race lands just before it.
    // On `collide`, its first four tries fail as D1 fails a duplicate `public_id`, after the batch was counted.
    beforeBatch: async (count) => {
      if (count < 7 || raced || (s.race !== 'create' && s.race !== 'collide')) return;
      creates++;
      if (s.race === 'collide' && creates <= 4) throw new Error('D1_ERROR: UNIQUE constraint failed: member.public_id');
      raced = true;
      await racer();
    },
  });
  return measure(h, s, purpose, cookie, meteredDb, meter, () => raced && creates === (s.race === 'collide' ? 5 : 1));
}

async function measure(h: H, s: Scenario, purpose: string, cookie: string, accounts: D1Like, meter: Meter, raced: () => boolean): Promise<Run> {
  const linkCookie = s.purpose === 'link' ? cookie : undefined;
  let res: Response;
  if (s.kind === 'start') {
    h.env.ACCOUNTS = accounts;
    h.env.DB = metered(h.env.DB, meter, { by: 'calls', limit: LIMIT });
    res = await h.call('POST', startPath(s.provider), { body: { purpose }, cookie: linkCookie });
  } else {
    const started = await h.call('POST', startPath(s.provider), { body: { purpose }, cookie: linkCookie });
    expect(started.status, await started.clone().text()).toBe(200);
    const url = new URL(((await started.json()) as { url: string }).url);
    const preCookie = (started.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    let query: string;
    if (s.provider === 'google') {
      const c = url.searchParams.get('state') ?? '';
      query = new URLSearchParams({ state: s.identity === 'expired' ? 'X'.repeat(c.length) : c, code: `CODE-${'x'.repeat(40)}` }).toString();
    } else {
      const c = new URL(url.searchParams.get('openid.return_to') ?? '').searchParams.get('c') ?? '';
      const claimed = `https://steamcommunity.com/openid/id/${STEAM_ID}`;
      const origin = new URL(url.searchParams.get('openid.return_to') ?? '').origin;
      query = new URLSearchParams({
        c: s.identity === 'expired' ? 'X'.repeat(c.length) : c,
        'openid.ns': 'http://specs.openid.net/auth/2.0',
        'openid.mode': 'id_res',
        'openid.op_endpoint': 'https://steamcommunity.com/openid/login',
        'openid.claimed_id': claimed,
        'openid.identity': claimed,
        'openid.return_to': `${origin}/api/account/steam/return?c=${c}`,
        'openid.response_nonce': '2026-11-08T00:00:00ZabcDEF',
        'openid.assoc_handle': '1234567890',
        'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
        'openid.sig': 'c2ln',
      }).toString();
    }
    // A login brings the device's previous session (another member's: m1's) as well, so Google's route drops it.
    const cookies = [preCookie, ...(s.purpose === 'login' ? [cookie] : [])].join('; ');
    h.env.ACCOUNTS = accounts;
    h.env.DB = metered(h.env.DB, meter, { by: 'calls', limit: LIMIT });
    res = await h.call('GET', `/api/account/${s.provider}/return?${query}`, { cookie: cookies });
  }
  const location = res.headers.get('location');
  return {
    status: res.status,
    code: location === null ? null : new URL(location, 'https://x.invalid').searchParams.get('r'),
    calls: meter.calls,
    statements: meter.n,
    over: meter.over,
    raced: raced(),
    log: meter.log,
  };
}

interface Pin {
  key: string;
  route: (typeof OAUTH_PINNED_HERE)[number];
  scenario: Scenario;
  status: number;
  code: string | null;
  calls: number;
  statements: number;
}

/** Every path, each pinned exactly. A start answers 200 and its url; a return answers 303 with its outcome in `r`. */
const PINS: readonly Pin[] = [
  { key: 'google/start, login', route: 'POST google/start', scenario: { provider: 'google', kind: 'start', purpose: 'login' }, status: 200, code: null, calls: 4, statements: 4 },
  { key: 'google/start, link (a session on its first request of the day)', route: 'POST google/start', scenario: { provider: 'google', kind: 'start', purpose: 'link' }, status: 200, code: null, calls: 6, statements: 7 },
  { key: 'steam/start, login', route: 'POST steam/start', scenario: { provider: 'steam', kind: 'start', purpose: 'login' }, status: 200, code: null, calls: 5, statements: 5 },
  { key: 'steam/start, link (a session on its first request of the day)', route: 'POST steam/start', scenario: { provider: 'steam', kind: 'start', purpose: 'link' }, status: 200, code: null, calls: 7, statements: 8 },
  { key: 'google/return, refused (the challenge gone)', route: 'GET google/return', scenario: { provider: 'google', kind: 'return', purpose: 'login', identity: 'expired' }, status: 303, code: 'expired', calls: 1, statements: 1 },
  { key: 'google/return, login to a known identity', route: 'GET google/return', scenario: { provider: 'google', kind: 'return', purpose: 'login', identity: 'known' }, status: 303, code: 'ok', calls: 4, statements: 7 },
  { key: 'google/return, login, a new member', route: 'GET google/return', scenario: { provider: 'google', kind: 'return', purpose: 'login', identity: 'new' }, status: 303, code: 'ok', calls: 8, statements: 14 },
  { key: 'google/return, login, a new member, the create raced (worst)', route: 'GET google/return', scenario: { provider: 'google', kind: 'return', purpose: 'login', identity: 'new', race: 'create' }, status: 303, code: 'ok', calls: 12, statements: 20 },
  { key: 'google/return, login, a new member, four public_id collisions then the create raced (worst)', route: 'GET google/return', scenario: { provider: 'google', kind: 'return', purpose: 'login', identity: 'new', race: 'collide' }, status: 303, code: 'ok', calls: 20, statements: 52 },
  { key: 'google/return, link a new identity', route: 'GET google/return', scenario: { provider: 'google', kind: 'return', purpose: 'link', identity: 'new' }, status: 303, code: 'linked', calls: 5, statements: 5 },
  { key: 'google/return, link, the insert raced', route: 'GET google/return', scenario: { provider: 'google', kind: 'return', purpose: 'link', identity: 'new', race: 'link' }, status: 303, code: 'taken', calls: 6, statements: 6 },
  { key: 'steam/return, refused (the challenge gone)', route: 'GET steam/return', scenario: { provider: 'steam', kind: 'return', purpose: 'login', identity: 'expired' }, status: 303, code: 'expired', calls: 1, statements: 1 },
  { key: 'steam/return, login to a known identity', route: 'GET steam/return', scenario: { provider: 'steam', kind: 'return', purpose: 'login', identity: 'known' }, status: 303, code: 'ok', calls: 4, statements: 6 },
  { key: 'steam/return, login, a new member', route: 'GET steam/return', scenario: { provider: 'steam', kind: 'return', purpose: 'login', identity: 'new' }, status: 303, code: 'ok', calls: 7, statements: 13 },
  { key: 'steam/return, login, a new member, the create raced (worst)', route: 'GET steam/return', scenario: { provider: 'steam', kind: 'return', purpose: 'login', identity: 'new', race: 'create' }, status: 303, code: 'ok', calls: 11, statements: 19 },
  { key: 'steam/return, login, a new member, four public_id collisions then the create raced (worst)', route: 'GET steam/return', scenario: { provider: 'steam', kind: 'return', purpose: 'login', identity: 'new', race: 'collide' }, status: 303, code: 'ok', calls: 19, statements: 51 },
  { key: 'steam/return, link a new identity', route: 'GET steam/return', scenario: { provider: 'steam', kind: 'return', purpose: 'link', identity: 'new' }, status: 303, code: 'linked', calls: 4, statements: 4 },
  { key: 'steam/return, link, the insert raced', route: 'GET steam/return', scenario: { provider: 'steam', kind: 'return', purpose: 'link', identity: 'new', race: 'link' }, status: 303, code: 'taken', calls: 4, statements: 4 },
];
/** The most expensive: Google's first sign-in whose create collides four times and then loses to a racing one, 20 of 50. */
const WORST = 20;

describe('the OAuth routes stay under 50 D1 queries, every path pinned exactly (GH-2300)', () => {
  it('the worst pin is the stated one, far under 50', () => {
    expect(Math.max(...PINS.map((p) => p.calls))).toBe(WORST);
    expect(LIMIT - WORST).toBe(30);
  });

  it('every OAuth route has a pin, and none is a named exemption any more', () => {
    expect([...new Set(PINS.map((p) => p.route))].sort()).toEqual([...OAUTH_PINNED_HERE].sort());
    // None at all: a route added there ships unmetered, so adding one has to edit this test too.
    expect(namedExemptions()).toEqual([]);
  });

  it('the meter is not blind: with 45 queries already spent, the worst path throws past 50 and the throw is recorded', async () => {
    const worst = PINS.find((p) => p.calls === WORST);
    if (worst === undefined) throw new Error('the worst is a row');
    const r = await run(worst.scenario, LIMIT - 5);
    expect(r.over).toBeGreaterThan(0);
  });

  for (const pin of PINS) {
    it(`${pin.key}: ${pin.calls} calls, ${pin.statements} statements`, async () => {
      const r = await run(pin.scenario);
      const why = `${pin.key}:\n${r.log.join('\n')}`;
      expect(r.over, why).toBe(0);
      // Not vacuous: a raced row really raced, and an unraced one did not.
      expect(r.raced, why).toBe(pin.scenario.race !== undefined);
      expect({ status: r.status, code: r.code, calls: r.calls, statements: r.statements }, why).toEqual({
        status: pin.status,
        code: pin.code,
        calls: pin.calls,
        statements: pin.statements,
      });
    });
  }
});
