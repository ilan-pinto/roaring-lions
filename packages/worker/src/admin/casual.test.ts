/** GH-2877: the /stats control for `flags.casual` (closed, testers, open): its gates, its journal, and the refusal of `open` while the pepper is unbound. */
import { describe, expect, it } from 'vitest';
import type { D1Like, DurableObjectNamespaceLike, Env } from '../d1';
import { cookieFor } from '../queue/test-kit';
import { resetCasualCache } from '../queue/casual-mode';
import { handleQueue, QUEUE_PATH, type QueueIo } from '../queue/upgrade';
import { metered, newMeter } from '../test-d1-meter';
import { NOW, adminKit, addMember, gameCookie } from './kit';

async function seeded(o: { pepper?: string | null; adminOpen?: boolean } = {}) {
  resetCasualCache();
  const k = adminKit();
  if (o.pepper !== null) (k.env as Env).QUEUE_LOCK_PEPPER = o.pepper ?? 'pepper-A';
  await addMember(k.db, { id: 'adm', publicId: 'ADMQ0001', name: 'The Lead' });
  await k.db.prepare("INSERT INTO admin_member VALUES ('adm', 1)").run();
  if (o.adminOpen !== false) await k.db.prepare("INSERT INTO flags VALUES ('admin', 'open', 1)").run();
  const admin = await gameCookie(k.db, 'adm');
  const set = (value: unknown, extra: Record<string, unknown> = {}) => k.call('POST', '/stats/api/members/casual', { body: { value }, game: admin, ...extra });
  const flag = async () => (await k.db.prepare("SELECT value FROM flags WHERE name = 'casual'").first<{ value: string }>())?.value ?? null;
  const journal = async () => (await k.db.prepare("SELECT at, admin_id, member_id, action, reason FROM admin_action WHERE action = 'switch' ORDER BY id").all()).results;
  return { ...k, admin, set, flag, journal };
}

describe('writing the casual switch', () => {
  it.each(['closed', 'testers', 'open'])('writes %s to flags.casual and journals it in the same batch (action switch, no member)', async (v) => {
    const k = await seeded();
    const res = await k.set(v);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ casual: v });
    expect(await k.flag()).toBe(v);
    expect(await k.journal()).toEqual([{ at: NOW, admin_id: 'adm', member_id: null, action: 'switch', reason: `casual:${v}` }]);
  });

  it("'open' is REFUSED while casualMode would not honour it: the pepper is unbound or empty, nothing is written, nothing journalled", async () => {
    for (const pepper of [null, '']) {
      const k = await seeded({ pepper });
      const res = await k.set('open');
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'no_pepper' });
      expect(await k.flag()).toBeNull();
      expect(await k.journal()).toEqual([]);
      // the narrower values are still written without it
      expect((await k.set('testers')).status).toBe(200);
      expect(await k.flag()).toBe('testers');
    }
  });

  it('refuses anything but the three values, and writes nothing', async () => {
    const k = await seeded();
    for (const v of ['OPEN', 'all', '', 1, null, undefined, ['open']]) expect((await k.set(v)).status, JSON.stringify(v)).toBe(400);
    expect(await k.flag()).toBeNull();
  });

  it('closing is the brake: it works while flags.admin is closed, and spends no day count; testers and open need it open', async () => {
    const k = await seeded({ adminOpen: false });
    expect((await k.set('testers')).status).toBe(503);
    expect((await k.set('open')).status).toBe(503);
    expect(await k.flag()).toBeNull();
    expect((await k.set('closed')).status).toBe(200);
    expect(await k.flag()).toBe('closed');
    expect((await k.db.prepare("SELECT COUNT(*) AS n FROM rate_day WHERE scope = 'admin-writes'").first<{ n: number }>())?.n).toBe(0);
  });

  it('testers and open count one admin write each', async () => {
    const k = await seeded();
    await k.set('testers');
    await k.set('open');
    expect((await k.db.prepare("SELECT n FROM rate_day WHERE scope = 'admin-writes'").first<{ n: number }>())?.n).toBe(2);
  });

  it('the three gates: no /stats password 401, no game session 401, not an admin 403, no header 403, GET 405', async () => {
    const k = await seeded();
    expect((await k.set('closed', { stats: false })).status).toBe(401);
    expect((await k.set('closed', { game: undefined })).status).toBe(401);
    await addMember(k.db, { id: 'p', publicId: 'PLAYER22', name: 'Player' });
    expect((await k.set('closed', { game: await gameCookie(k.db, 'p') })).status).toBe(403);
    expect((await k.set('closed', { header: false })).status).toBe(403);
    expect((await k.call('GET', '/stats/api/members/casual', { game: k.admin })).status).toBe(405);
    expect(await k.flag()).toBeNull();
  });

  it('whoami reports the stored value, what the reader makes of it and whether open could be honoured', async () => {
    const k = await seeded();
    const who = async () => ((await (await k.call('GET', '/stats/api/members/whoami', { game: k.admin })).json()) as { casual: unknown }).casual;
    expect(await who()).toEqual({ value: 'closed', effective: 'closed', openOk: true });
    await k.set('open');
    expect(await who()).toEqual({ value: 'open', effective: 'open', openOk: true });
    (k.env as Env).QUEUE_LOCK_PEPPER = undefined;
    expect(await who()).toEqual({ value: 'open', effective: 'testers', openOk: false });   // a row the reader narrows
  });

  it('the D1 budget: a write is the session, the admin row, flags.admin, the day count and one batch of 2, per statement', async () => {
    const k = await seeded();
    const meter = newMeter();
    (k.env as { ACCOUNTS: D1Like }).ACCOUNTS = metered(k.db, meter);
    expect((await k.set('open')).status).toBe(200);
    expect(meter.n, meter.log.join('\n')).toBe(6);
    expect(meter.n).toBeLessThan(50);
  });
});

describe("setting it back to 'testers' narrows the queue again, with no deploy (the list is never deleted by the page)", () => {
  it("under 'open' a non-tester joins; set to 'testers' through the page, the same member is closed{switch}, and the list is intact", async () => {
    const k = await seeded();
    await addMember(k.db, { id: 'non', publicId: 'NONTEST2', name: 'Not a tester', createdAt: NOW - 5 * 86_400_000 });
    await addMember(k.db, { id: 'tst', publicId: 'TESTER22', name: 'A tester' });
    await k.db.prepare("INSERT INTO queue_tester (member_id, added_at) VALUES ('tst', 1)").run();
    const QUEUE: DurableObjectNamespaceLike = { idFromName: (n) => n, get: () => ({ fetch: async () => new Response('forwarded') }) };
    const io: QueueIo = { refuse: (reason) => Response.json({ refused: reason }) };
    const env = { ...k.env, TICKET_SECRET: 'sekrit', QUEUE, QUEUE_LIMIT: { limit: async () => ({ success: true }) } } as unknown as Env;
    const join = async (member: string): Promise<unknown> => {
      resetCasualCache();
      return (await handleQueue(new Request(`https://roaring-lions.pint12.workers.dev${QUEUE_PATH}`, {
        headers: { origin: 'https://roaring-lions.pint12.workers.dev', upgrade: 'websocket', cookie: await cookieFor(k.db, member, NOW) },
      }), env, NOW, io)).json().catch(() => 'admitted');
    };
    expect((await k.set('open')).status).toBe(200);
    expect(await join('non')).toBe('admitted');
    expect(await join('tst')).toBe('admitted');
    expect((await k.set('testers')).status).toBe(200);
    expect(await join('non')).toEqual({ refused: 'switch' });
    expect(await join('tst')).toBe('admitted');
    expect((await k.db.prepare('SELECT COUNT(*) AS n FROM queue_tester').first<{ n: number }>())?.n).toBe(1);
    expect((await k.set('closed')).status).toBe(200);
    expect(await join('tst')).toEqual({ refused: 'switch' });
  });
});
