/**
 * GH-2877: the identity lock admin (POST /stats/api/members/:publicId/lock) and the sweep of an expired lock. Oracles are literals: the keys
 * are `HMAC-SHA256('pepper-A', 'qlock:<provider>:sub-12345')`, first 16 bytes, base64url, computed outside the code.
 */
import { describe, expect, it } from 'vitest';
import { exportMember } from '../account/export';
import type { D1Like, Env, DurableObjectNamespaceLike } from '../d1';
import { cookieFor, setFlag } from '../queue/test-kit';
import { sweepQueueLocks } from '../queue/lock-sweep';
import { handleQueue, QUEUE_PATH, type QueueIo } from '../queue/upgrade';
import { resetCasualCache } from '../queue/casual-mode';
import { metered, newMeter } from '../test-d1-meter';
import { NOW, adminKit, addMember, gameCookie } from './kit';
import { deleteMember } from '../account/delete';

const GOOGLE = 'A5jOMP0o0c8wFjvSc17XMw';
const STEAM = 'h8GgiCWpLMpgXJY8N2q2yg';
const BARE = 'm1b7dQqGB0rQMQZKtVQAlA';   // sha256("google:sub-12345"), first 16 bytes: what a bare hash would be
const DAY = 86_400_000;
const REASON = 'cheated with a map hack in three matches';

async function seeded(o: { pepper?: string | null; adminOpen?: boolean } = {}) {
  const k = adminKit();
  if (o.pepper !== null) (k.env as Env).QUEUE_LOCK_PEPPER = o.pepper ?? 'pepper-A';
  await addMember(k.db, { id: 'adm', publicId: 'ADMQ0001', name: 'The Lead' });
  await addMember(k.db, { id: 'm1', publicId: 'K7Q2ABCD', name: 'Sandstorm', identities: [['google', 'sub-12345'], ['steam', 'sub-12345']] });
  await k.db.prepare("INSERT INTO admin_member VALUES ('adm', 1)").run();
  if (o.adminOpen !== false) await k.db.prepare("INSERT INTO flags VALUES ('admin', 'open', 1)").run();
  const admin = await gameCookie(k.db, 'adm');
  const post = (body: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    k.call('POST', '/stats/api/members/K7Q2ABCD/lock', { body: { action: 'lock', reason: REASON, ...body }, game: admin, ...extra });
  const rows = async () => (await k.db.prepare('SELECT lock_key, until, made_at, journal_id FROM queue_lock ORDER BY lock_key').all<{ lock_key: string; until: number; made_at: number; journal_id: number | null }>()).results;
  const actions = async () => (await k.db.prepare("SELECT id, at, admin_id, member_id, action, mode, delta, before, after, reason FROM admin_action WHERE action = 'lock' ORDER BY id").all()).results;
  return { ...k, admin, post, rows, actions };
}

describe('locking an identity from /stats/members', () => {
  it('writes one lock row per identity, under the keyed HMAC, for 30 days by default, journalled in the same batch', async () => {
    const k = await seeded();
    const res = await k.post({});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ locked: true, until: NOW + 30 * DAY, identities: 2 });
    const [a, b] = await k.rows();
    expect([a?.lock_key, b?.lock_key].sort()).toEqual([GOOGLE, STEAM].sort());
    expect(a?.until).toBe(NOW + 30 * DAY);
    const journal = await k.actions();
    expect(journal).toEqual([{ id: 1, at: NOW, admin_id: 'adm', member_id: 'm1', action: 'lock', mode: 'lock', delta: 30, before: null, after: NOW + 30 * DAY, reason: REASON }]);
    expect((await k.rows()).map((r) => r.journal_id)).toEqual([null, null]);   // N1: never a rowid (it could be reused after a deletion)
  });

  it('the key is the keyed HMAC, not a bare hash: no row is found under the bare sha256 of provider and subject', async () => {
    const k = await seeded();
    await k.post({});
    expect((await k.db.prepare('SELECT COUNT(*) AS n FROM queue_lock WHERE lock_key = ?1').bind(BARE).first<{ n: number }>())?.n).toBe(0);
    expect((await k.db.prepare('SELECT COUNT(*) AS n FROM queue_lock WHERE lock_key = ?1').bind(GOOGLE).first<{ n: number }>())?.n).toBe(1);
    // a different pepper makes a different key: rotating the secret drops every lock
    const other = await seeded({ pepper: 'pepper-B' });
    await other.post({});
    expect((await other.rows()).map((r) => r.lock_key)).not.toContain(GOOGLE);
  });

  it('the table has no column that names a member, and the lock row says nothing of who or why', async () => {
    const k = await seeded();
    const cols = (await k.db.prepare("SELECT name FROM pragma_table_info('queue_lock') ORDER BY cid").all<{ name: string }>()).results.map((r) => r.name);
    expect(cols).toEqual(['lock_key', 'until', 'made_at', 'journal_id']);
    expect((await k.db.prepare("SELECT COUNT(*) AS n FROM pragma_foreign_key_list('queue_lock')").first<{ n: number }>())?.n).toBe(0);
  });

  it('takes a term of 1 to 365 days; a second lock replaces the term and adds no row', async () => {
    const k = await seeded();
    expect(await (await k.post({ days: 7 })).json()).toMatchObject({ until: NOW + 7 * DAY });
    expect((await k.rows()).map((r) => r.until)).toEqual([NOW + 7 * DAY, NOW + 7 * DAY]);
    await k.post({ days: 365 });
    expect((await k.rows()).map((r) => r.until)).toEqual([NOW + 365 * DAY, NOW + 365 * DAY]);
    expect((await k.actions()).length).toBe(2);
  });

  it('lifting deletes the member\'s keys and journals an unlock; the card reads locked, then not', async () => {
    const k = await seeded();
    await k.post({});
    const card = async () => ((await (await k.call('GET', '/stats/api/members/K7Q2ABCD', { game: k.admin })).json()) as { queueLock: unknown }).queueLock;
    expect(await card()).toEqual({ locked: true, until: NOW + 30 * DAY, at: NOW, kind: 'lock', reason: REASON });
    const res = await k.post({ action: 'unlock', reason: 'it was a misread, lifted' });
    expect(await res.json()).toEqual({ locked: false, until: null, identities: 2 });
    expect(await k.rows()).toEqual([]);
    expect((await k.actions()).map((a) => (a as { mode: string }).mode)).toEqual(['lock', 'unlock']);
    expect(await card()).toMatchObject({ locked: false, until: null, kind: 'unlock' });
  });

  it('the lock stays when the member is deleted: no delete map, no trigger, no foreign key (the journal row goes, the lock does not)', async () => {
    const k = await seeded();
    await k.post({});
    expect(await deleteMember(k.db, 'm1', { lastSeenAtMost: 1_000_000 })).toBe(true);
    expect((await k.rows()).map((r) => r.lock_key).sort()).toEqual([GOOGLE, STEAM].sort());
    expect((await k.actions()).length).toBe(0);
  });

  it('the member\'s export never shows the lock or its journal row', async () => {
    const k = await seeded();
    await k.post({});
    const exported = JSON.stringify(await exportMember(k.db, 'm1'));
    expect(exported).not.toContain(GOOGLE);
    expect(exported).not.toContain('"lock"');
  });
});

describe('what refuses a lock, and writes nothing', () => {
  const nothing = async (k: Awaited<ReturnType<typeof seeded>>) => {
    expect(await k.rows()).toEqual([]);
    expect(await k.actions()).toEqual([]);
  };
  it.each([
    ['an unknown action', { action: 'ban' }, 'action'],
    ['no action', { action: undefined }, 'action'],
    ['0 days', { days: 0 }, 'days'],
    ['366 days', { days: 366 }, 'days'],
    ['a fractional term', { days: 1.5 }, 'days'],
    ['a string term', { days: '30' }, 'days'],
    ['a short reason', { reason: 'short' }, 'reason'],
    ['no reason', { reason: undefined }, 'reason'],
    ['a reason over 200', { reason: 'x'.repeat(201) }, 'reason'],
  ])('%s is a 400 %s', async (_n, body, error) => {
    const k = await seeded();
    const res = await k.post(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    await nothing(k);
  });
  it('no pepper is a 503 no_pepper: no key can be made', async () => {
    const k = await seeded({ pepper: null });
    const res = await k.post({});
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'no_pepper' });
    await nothing(k);
  });
  it('an empty pepper is the same 503', async () => {
    const k = await seeded({ pepper: '' });
    expect((await k.post({})).status).toBe(503);
    await nothing(k);
  });
  it('an unknown Player ID is a 404; a member with no lockable identity is a 409', async () => {
    const k = await seeded();
    expect((await k.call('POST', '/stats/api/members/ZZZZZZZZ/lock', { body: { action: 'lock', reason: REASON }, game: k.admin })).status).toBe(404);
    await addMember(k.db, { id: 'm2', publicId: 'M2M2M2M2', name: 'Recovery only', identities: [['recovery', 'hash']] });
    const res = await k.call('POST', '/stats/api/members/M2M2M2M2/lock', { body: { action: 'lock', reason: REASON }, game: k.admin });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'no_identity' });
    await nothing(k);
  });
  it('the three gates: no /stats password 401, no admin game session 401, not an admin 403, flags.admin closed 503', async () => {
    const k = await seeded();
    expect((await k.post({}, { stats: false })).status).toBe(401);
    expect((await k.post({}, { game: undefined })).status).toBe(401);
    const player = await gameCookie(k.db, 'm1');
    expect((await k.post({}, { game: player })).status).toBe(403);
    expect((await k.post({}, { header: false })).status).toBe(403);
    await k.db.prepare("UPDATE flags SET value = 'closed' WHERE name = 'admin'").run();
    const closed = await k.post({});
    expect(closed.status).toBe(503);
    expect(await closed.json()).toEqual({ error: 'closed' });
    await nothing(k);
  });
  it('a GET is a 405', async () => {
    const k = await seeded();
    expect((await k.call('GET', '/stats/api/members/K7Q2ABCD/lock', { game: k.admin })).status).toBe(405);
  });
});

describe('a locked member\'s join, through the real lock route', () => {
  it('an identity locked from the page is closed{locked} at the queue upgrade', async () => {
    resetCasualCache();
    const k = await seeded();
    await setFlag(k.db, 'testers');
    await k.db.prepare("INSERT INTO queue_tester (member_id, added_at) VALUES ('m1', 1)").run();
    await k.post({});
    const QUEUE: DurableObjectNamespaceLike = { idFromName: (n) => n, get: () => ({ fetch: async () => new Response('forwarded') }) };
    const io: QueueIo = { refuse: (reason) => Response.json({ refused: reason }) };
    const env = { ...k.env, TICKET_SECRET: 'sekrit', QUEUE, QUEUE_LIMIT: { limit: async () => ({ success: true }) } } as unknown as Env;
    const ask = async (): Promise<unknown> => (await handleQueue(new Request(`https://roaring-lions.pint12.workers.dev${QUEUE_PATH}`, {
      headers: { origin: 'https://roaring-lions.pint12.workers.dev', upgrade: 'websocket', cookie: await cookieFor(k.db, 'm1', NOW) },
    }), env, NOW, io)).json().catch(() => 'admitted');
    expect(await ask()).toEqual({ refused: 'locked' });
    await k.post({ action: 'unlock', reason: 'lifted after the review' });
    expect(await ask()).toBe('admitted');
  });
});

describe('S2 (review): a member cannot shed a lock by changing sign-ins', () => {
  it('lock, change every sign-in (a new passkey, the old ones deleted), join: still closed{locked}; unlock, join: admitted', async () => {
    resetCasualCache();
    const k = await seeded();
    await setFlag(k.db, 'testers');
    await k.db.prepare("INSERT INTO queue_tester (member_id, added_at) VALUES ('m1', 1)").run();
    await k.post({});
    // The member now has only an identity that holds no lock row.
    await k.db.prepare("DELETE FROM member_identity WHERE member_id = 'm1'").run();
    await k.db.prepare("INSERT INTO member_identity (id, member_id, provider, subject, state, created_at) VALUES ('new1', 'm1', 'passkey', 'c-fresh', 'active', 1)").run();
    const QUEUE: DurableObjectNamespaceLike = { idFromName: (n) => n, get: () => ({ fetch: async () => new Response('forwarded') }) };
    const io: QueueIo = { refuse: (reason) => Response.json({ refused: reason }) };
    const env = { ...k.env, TICKET_SECRET: 'sekrit', QUEUE, QUEUE_LIMIT: { limit: async () => ({ success: true }) } } as unknown as Env;
    const ask = async (at: number): Promise<unknown> => (await handleQueue(new Request(`https://roaring-lions.pint12.workers.dev${QUEUE_PATH}`, {
      headers: { origin: 'https://roaring-lions.pint12.workers.dev', upgrade: 'websocket', cookie: await cookieFor(k.db, 'm1', at) },
    }), env, at, io)).json().catch(() => 'admitted');
    expect(await ask(NOW)).toEqual({ refused: 'locked' });
    expect(await ask(NOW + 31 * DAY), 'the term has ended').toBe('admitted');
    // The unlock journal row is the latest, so it clears the member-level reading too (its identity-key rows never matched the new sign-in).
    await k.post({ action: 'unlock', reason: 'lifted after the review' });
    expect(await ask(NOW)).toBe('admitted');
  });
});

describe('the D1 budget of a lock write (50 an invocation)', () => {
  it('a lock on two identities: the gate, the member and identity reads and one batch, counted per statement, well under 50', async () => {
    const k = await seeded();
    const meter = newMeter();
    (k.env as { ACCOUNTS: D1Like }).ACCOUNTS = metered(k.db, meter);
    const res = await k.post({});
    expect(res.status).toBe(200);
    // session 1 (+2 for the sliding refresh when due), admin row 1, flags.admin 1, the day count 1, the member 1, the identities 1 = 6, then the batch:
    // the journal row and two locks = 3. Every statement of the batch counts (the repository's policy), so 9; at most 4 identities makes 11, 13 with a due refresh.
    expect(meter.n, meter.log.join('\n')).toBe(9);
    expect(meter.n).toBeLessThan(50);
  });
});

describe('sweepQueueLocks: the cron drops a lock past its term and nothing else', () => {
  it('deletes a lock at or past `until`, keeps one with time left, and is idempotent', async () => {
    const k = await seeded();
    const ins = (key: string, until: number) => k.db.prepare('INSERT INTO queue_lock (lock_key, until, made_at) VALUES (?1, ?2, 1)').bind(key, until).run();
    await ins('a'.repeat(22), NOW - 1);
    await ins('b'.repeat(22), NOW);
    await ins('c'.repeat(22), NOW + 1);
    await sweepQueueLocks(k.db, NOW);
    expect((await k.rows()).map((r) => r.lock_key)).toEqual(['c'.repeat(22)]);
    await sweepQueueLocks(k.db, NOW);
    expect((await k.rows()).length).toBe(1);
  });
});
