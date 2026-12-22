/**
 * GH-2892: the queue tester add/remove (POST /stats/api/members/:publicId/tester). Oracles are literals. Each check names its one-line
 * mutation in the commit message.
 */
import { describe, expect, it } from 'vitest';
import type { D1Like, DurableObjectNamespaceLike, Env } from '../d1';
import { cookieFor, setFlag } from '../queue/test-kit';
import { handleQueue, QUEUE_PATH, type QueueIo } from '../queue/upgrade';
import { resetCasualCache } from '../queue/casual-mode';
import { metered, newMeter } from '../test-d1-meter';
import { NOW, adminKit, addMember, gameCookie } from './kit';

const REASON = 'a friend of the lead, first tester round';

async function seeded(o: { adminOpen?: boolean } = {}) {
  const k = adminKit();
  await addMember(k.db, { id: 'adm', publicId: 'ADMQ0001', name: 'The Lead' });
  await addMember(k.db, { id: 'm1', publicId: 'K7Q2ABCD', name: 'Sandstorm' });
  await k.db.prepare("INSERT INTO admin_member VALUES ('adm', 1)").run();
  if (o.adminOpen !== false) await k.db.prepare("INSERT INTO flags VALUES ('admin', 'open', 1)").run();
  const admin = await gameCookie(k.db, 'adm');
  const post = (body: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    k.call('POST', '/stats/api/members/K7Q2ABCD/tester', { body: { action: 'add', reason: REASON, ...body }, game: admin, ...extra });
  const rows = async () => (await k.db.prepare('SELECT member_id, added_at, added_by FROM queue_tester ORDER BY member_id').all<{ member_id: string; added_at: number; added_by: string | null }>()).results;
  const actions = async () => (await k.db.prepare("SELECT id, at, admin_id, member_id, action, mode, delta, before, after, reason FROM admin_action WHERE action = 'tester' ORDER BY id").all()).results;
  return { ...k, admin, post, rows, actions };
}

describe('adding and removing a queue tester from /stats/members', () => {
  it('add writes the row with the admin as added_by and journals it (action tester, mode add) in the same batch', async () => {
    const k = await seeded();
    const res = await k.post({});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tester: true, at: NOW });
    expect(await k.rows()).toEqual([{ member_id: 'm1', added_at: NOW, added_by: 'adm' }]);
    expect(await k.actions()).toEqual([{ id: 1, at: NOW, admin_id: 'adm', member_id: 'm1', action: 'tester', mode: 'add', delta: null, before: 0, after: 1, reason: REASON }]);
  });

  it('remove deletes the row and journals it (mode remove, before 1, after 0)', async () => {
    const k = await seeded();
    await k.post({});
    const res = await k.post({ action: 'remove', reason: 'the test round is over' });
    expect(await res.json()).toEqual({ tester: false, at: NOW });
    expect(await k.rows()).toEqual([]);
    expect((await k.actions()).map((a) => [(a as { mode: string }).mode, (a as { before: number }).before, (a as { after: number }).after])).toEqual([['add', 0, 1], ['remove', 1, 0]]);
  });

  it('a change that changes nothing is a 409 no_change and writes no row and no journal line', async () => {
    const k = await seeded();
    const gone = await k.post({ action: 'remove' });
    expect(gone.status).toBe(409);
    expect(await gone.json()).toEqual({ error: 'no_change' });
    await k.post({});
    const again = await k.post({});
    expect(again.status).toBe(409);
    expect((await k.actions()).length).toBe(1);
    expect((await k.rows()).length).toBe(1);
  });

  it('the card reads the state, and the row it reads is the table, not the journal', async () => {
    const k = await seeded();
    const card = async () => ((await (await k.call('GET', '/stats/api/members/K7Q2ABCD', { game: k.admin })).json()) as { queueTester: unknown }).queueTester;
    expect(await card()).toEqual({ tester: false, addedAt: null });
    await k.post({});
    expect(await card()).toEqual({ tester: true, addedAt: NOW });
    await k.db.prepare('DELETE FROM queue_tester').run();   // an out-of-band delete: the journal says add, the table says no
    expect(await card()).toEqual({ tester: false, addedAt: null });
  });
});

describe('a race past the read journals once (N3)', () => {
  it('a write that changes no row (the member became a tester meanwhile) leaves no journal row; one that does change a row leaves one', async () => {
    const k = await seeded();
    const { adminActionInsert } = await import('./admin-write');
    const row = { at: NOW, adminId: 'adm', memberId: 'm1', action: 'tester' as const, mode: 'add' as const, before: 0, after: 1, reason: REASON, onlyIfChanged: true };
    const add = () => k.db.prepare('INSERT INTO queue_tester (member_id, added_at, added_by) VALUES (?1, ?2, ?3) ON CONFLICT (member_id) DO NOTHING').bind('m1', NOW, 'adm');
    await k.db.batch([add(), adminActionInsert(k.db, row)]);
    await k.db.batch([add(), adminActionInsert(k.db, row)]);   // the second add is the loser of the race: it changes nothing
    expect((await k.actions()).length).toBe(1);
  });
});

describe('what refuses a tester write, and writes nothing', () => {
  const nothing = async (k: Awaited<ReturnType<typeof seeded>>) => {
    expect(await k.rows()).toEqual([]);
    expect(await k.actions()).toEqual([]);
  };
  it.each([
    ['an unknown action', { action: 'ban' }, 'action'],
    ['no action', { action: undefined }, 'action'],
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
  it('an unknown Player ID is a 404', async () => {
    const k = await seeded();
    expect((await k.call('POST', '/stats/api/members/ZZZZZZZZ/tester', { body: { action: 'add', reason: REASON }, game: k.admin })).status).toBe(404);
    await nothing(k);
  });
  it('the three gates: no /stats password 401, no game session 401, not an admin 403, no x-rl-admin header 403, flags.admin closed 503', async () => {
    const k = await seeded();
    expect((await k.post({}, { stats: false })).status).toBe(401);
    expect((await k.post({}, { game: undefined })).status).toBe(401);
    expect((await k.post({}, { game: await gameCookie(k.db, 'm1') })).status).toBe(403);
    expect((await k.post({}, { header: false })).status).toBe(403);
    await k.db.prepare("UPDATE flags SET value = 'closed' WHERE name = 'admin'").run();
    const closed = await k.post({});
    expect(closed.status).toBe(503);
    expect(await closed.json()).toEqual({ error: 'closed' });
    await nothing(k);
  });
  it('flags.admin never opened (no row) is closed too', async () => {
    const k = await seeded({ adminOpen: false });
    expect((await k.post({})).status).toBe(503);
    await nothing(k);
  });
  it('a GET is a 405', async () => {
    const k = await seeded();
    expect((await k.call('GET', '/stats/api/members/K7Q2ABCD/tester', { game: k.admin })).status).toBe(405);
  });
  it('a client field cannot name who is added: the member is the path, the admin the session', async () => {
    const k = await seeded();
    await k.post({ memberId: 'adm', member_id: 'adm', added_by: 'm1', publicId: 'ADMQ0001' });
    expect(await k.rows()).toEqual([{ member_id: 'm1', added_at: NOW, added_by: 'adm' }]);
  });
});

describe('a tester added from the page reaches the queue; one removed does not', () => {
  it('the real route, then the real upgrade: added is admitted to the object, removed is closed{switch}', async () => {
    resetCasualCache();
    const k = await seeded();
    await setFlag(k.db, 'testers');
    const QUEUE: DurableObjectNamespaceLike = { idFromName: (n) => n, get: () => ({ fetch: async () => new Response('forwarded') }) };
    const io: QueueIo = { refuse: (reason) => Response.json({ refused: reason }) };
    const env = { ...k.env, TICKET_SECRET: 'sekrit', QUEUE, QUEUE_LIMIT: { limit: async () => ({ success: true }) } } as unknown as Env;
    const ask = async (): Promise<unknown> => { resetCasualCache(); return (await handleQueue(new Request(`https://roaring-lions.pint12.workers.dev${QUEUE_PATH}`, {
      headers: { origin: 'https://roaring-lions.pint12.workers.dev', upgrade: 'websocket', cookie: await cookieFor(k.db, 'm1', NOW) },
    }), env, NOW, io)).json().catch(() => 'admitted'); };
    expect(await ask()).toEqual({ refused: 'switch' });
    await k.post({});
    expect(await ask()).toBe('admitted');
    await k.post({ action: 'remove', reason: 'the test round is over' });
    expect(await ask()).toEqual({ refused: 'switch' });
  });
});

describe('the D1 budget of a tester write (50 an invocation)', () => {
  it('the gate, the member read and one batch of two, counted per statement, well under 50', async () => {
    const k = await seeded();
    const meter = newMeter();
    (k.env as { ACCOUNTS: D1Like }).ACCOUNTS = metered(k.db, meter);
    expect((await k.post({})).status).toBe(200);
    // session 1 (+2 for a due sliding refresh), admin row 1, flags.admin 1, the day count 1, the member and tester read 1 = 5, then the batch: journal + row = 2.
    expect(meter.n, meter.log.join('\n')).toBe(7);
    expect(meter.n).toBeLessThan(50);
  });
});
