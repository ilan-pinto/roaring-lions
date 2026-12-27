import { describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from './config';
import { createSession } from './session';
import { accountHarness, racingD1 } from './test-kit';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const op = (n: number): string => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`;
type H = ReturnType<typeof accountHarness>;

async function seed(h: H): Promise<string> {
  await h.db.prepare('INSERT INTO member (id, public_id, id_hash, user_handle, created_at, last_seen_day) VALUES (?1, ?2, ?3, ?4, ?5, 0)')
    .bind('m1', 'PUB1', 'hash1', 'uh1', T0).run();
  await h.db.prepare('INSERT INTO profile (member_id, display_name, show_record, updated_at) VALUES (?1, ?2, 0, ?3)').bind('m1', 'Callsign', T0).run();
  const s = await createSession(h.db, 'm1', T0);
  await h.db.batch(s.statements);
  return `${SESSION_COOKIE}=${s.token}`;
}
const patch = (h: H, ck: string, body: Record<string, unknown>) => h.call('PATCH', '/api/account/profile', { cookie: ck, body });
const nameOf = async (h: H): Promise<string> =>
  (await h.db.prepare("SELECT display_name FROM profile WHERE member_id = 'm1'").first<{ display_name: string }>())?.display_name ?? '';
const opRows = async (h: H): Promise<{ response: string }[]> =>
  (await h.db.prepare('SELECT response FROM account_op').all<{ response: string }>()).results;

describe('PATCH profile', () => {
  it('a retried op returns the first answer', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    const a = await patch(h, ck, { op_id: op(1), displayName: 'Alpha' });
    expect(a.status).toBe(200);
    const b = await patch(h, ck, { op_id: op(1), displayName: 'Bravo' });
    expect(await b.json()).toEqual(await a.json());
    expect(await nameOf(h)).toBe('Alpha');
  });

  it('a concurrent retry returns the committed answer', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    // Same database, raced: the Env's ACCOUNTS is the wrapped one.
    // budgetedOp reads account_op twice (its own lookup, then withOp's): two requests make four reads.
    const raced = racingD1(h.db, 4);
    const env = { ...h.env, ACCOUNTS: raced };
    const { handleAccount } = await import('./routes');
    const go = (name: string) =>
      handleAccount(new Request('https://roaring-lions.pint12.workers.dev/api/account/profile', {
        method: 'PATCH',
        headers: { 'x-rl-account': '1', 'content-type': 'application/json', origin: 'https://roaring-lions.pint12.workers.dev', cookie: ck },
        body: JSON.stringify({ op_id: op(7), displayName: name }),
      }), env, T0);
    const [x, y] = await Promise.all([go('Alpha'), go('Bravo')]);
    expect(raced.opened()).toBe(true);
    expect([x.status, y.status]).toEqual([200, 200]);
    const bx = await x.json() as { displayName: string };
    expect(await y.json()).toEqual(bx);
    expect(await opRows(h)).toHaveLength(1);
    expect(await nameOf(h)).toBe(bx.displayName);
  });

  it('no secret in the op log', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    const res = await patch(h, ck, { op_id: op(2), displayName: 'Alpha' });
    expect(res.status).toBe(200);
    const rows = await opRows(h);
    expect(rows).toHaveLength(1);
    for (const r of rows) {
      expect(r.response).not.toContain('__Host-');
      expect(r.response).not.toContain(ck.split('=')[1] ?? 'x');
    }
  });

  it('display_name_counts_code_points', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    const status = async (n: number, name: string): Promise<number> => (await patch(h, ck, { op_id: op(n), displayName: name })).status;
    expect(await status(10, '🦁'.repeat(20))).toBe(200);
    expect(await status(11, '🦁'.repeat(21))).toBe(400);
    expect(await status(12, 'שלום עולם')).toBe(200);
    expect(await status(13, '​​​​')).toBe(400);
    expect(await status(14, 'ab')).toBe(400);
    expect(await status(15, 'abc')).toBe(200);
  });

  it('showRecord alone leaves the name; bad bodies answer 400', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    const res = await patch(h, ck, { op_id: op(20), showRecord: true });
    expect(await res.json()).toEqual({ displayName: 'Callsign', showRecord: true, avatar: { kind: 'preset', id: 'crest-reticle', chosen: false } });
    expect((await patch(h, ck, { op_id: op(21), showRecord: 'yes' })).status).toBe(400);
    expect((await patch(h, ck, { op_id: op(22) })).status).toBe(400);
    expect((await patch(h, ck, { op_id: op(23), displayName: 42 })).status).toBe(400);
    expect((await patch(h, ck, { displayName: 'Alpha' })).status).toBe(400);
    expect((await patch(h, ck, { op_id: 'x', displayName: 'Alpha' })).status).toBe(400);
    expect(await nameOf(h)).toBe('Callsign');
  });

  it('needs a session, and the day budget stops it with 429', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    expect((await h.call('PATCH', '/api/account/profile', { body: { op_id: op(30), displayName: 'Alpha' } })).status).toBe(401);
    await h.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('acct-ops', 'm1', ?1, 400)").bind(Math.floor(T0 / DAY)).run();
    expect((await patch(h, ck, { op_id: op(31), displayName: 'Alpha' })).status).toBe(429);
    expect(await nameOf(h)).toBe('Callsign');
  });
});

describe('avatars (GH-1075 P4)', () => {
  const me = async (h: H, ck: string): Promise<Record<string, unknown>> =>
    (await h.call('GET', '/api/account/me', { cookie: ck })).json() as Promise<Record<string, unknown>>;
  const stored = async (h: H): Promise<string | null> =>
    ((await h.db.prepare("SELECT avatar FROM profile WHERE member_id = 'm1'").first<{ avatar: string | null }>()) ?? { avatar: 'ROW MISSING' }).avatar;

  it('me is never without an avatar: a member who never chose gets the derived default (literal: PUB1 -> crest-reticle)', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    const j = await me(h, ck);
    expect(j.avatar).toEqual({ kind: 'preset', id: 'crest-reticle', chosen: false });
    expect(await stored(h)).toBeNull();
  });

  it('me carries createdDay, the day the member was created', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    expect((await me(h, ck)).createdDay).toBe(20_000);
  });

  it('me says when public matches open for an account under 24 hours old, and nothing once they have', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    const made = async (at: number): Promise<unknown> => {
      await h.db.prepare("UPDATE member SET created_at = ?1 WHERE id = 'm1'").bind(at).run();
      return (await me(h, ck)).publicFrom;
    };
    expect(await made(T0 - 3 * 3_600_000)).toBe(T0 + 21 * 3_600_000);
    expect(await made(T0 - 86_400_000 + 1)).toBe(T0 + 1);
    expect(await made(T0 - 86_400_000)).toBeUndefined();
  });

  it('a known preset is stored as p:<id> and me reports it as chosen', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    const res = await patch(h, ck, { op_id: op(40), avatar: 'crest-lion' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ displayName: 'Callsign', showRecord: false, avatar: { kind: 'preset', id: 'crest-lion', chosen: true } });
    expect(await stored(h)).toBe('p:crest-lion');
    expect((await me(h, ck)).avatar).toEqual({ kind: 'preset', id: 'crest-lion', chosen: true });
    expect(await nameOf(h)).toBe('Callsign');
  });

  it('a shelf crest answers 400 and changes nothing: it is not a free preset, and nothing grants a member one yet (GH-1416 C3a)', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    await patch(h, ck, { op_id: op(60), avatar: 'crest-lion' });
    let n = 61;
    for (const shelf of ['crest-ariim-roundel', 'crest-ariim-shield', 'crest-ariim-tab', 'crest-front-marj', 'crest-front-sur', 'crest-front-naharin']) {
      const res = await patch(h, ck, { op_id: op(n++), avatar: shelf });
      expect(res.status, shelf).toBe(400);
      expect(await res.json()).toEqual({ error: 'avatar' });
    }
    expect(await stored(h)).toBe('p:crest-lion');
  });

  it('null resets to the derived default', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    await patch(h, ck, { op_id: op(41), avatar: 'crest-lion' });
    const res = await patch(h, ck, { op_id: op(42), avatar: null });
    expect(res.status).toBe(200);
    expect(await stored(h)).toBeNull();
    expect((await me(h, ck)).avatar).toEqual({ kind: 'preset', id: 'crest-reticle', chosen: false });
  });

  it('an unknown id, a non-string, the upload marker and a unit bust all answer 400 and change nothing', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    await patch(h, ck, { op_id: op(43), avatar: 'crest-lion' });
    let n = 44;
    for (const bad of ['crest-nope', 'p:crest-lion', 'u', '', 42, true, {}, 'unit-mbt_lavi']) {
      const res = await patch(h, ck, { op_id: op(n++), avatar: bad });
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(await res.json()).toEqual({ error: 'avatar' });
    }
    expect(await stored(h)).toBe('p:crest-lion');
  });

  it('a name change alone leaves the avatar, and an avatar alone leaves the name', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    await patch(h, ck, { op_id: op(60), avatar: 'crest-wave' });
    await patch(h, ck, { op_id: op(61), displayName: 'Bravo' });
    expect(await stored(h)).toBe('p:crest-wave');
    await patch(h, ck, { op_id: op(62), avatar: 'crest-dune' });
    expect(await nameOf(h)).toBe('Bravo');
  });

  it('a stored id the catalogue no longer holds still resolves to a crest, never to nothing', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    await h.db.prepare("UPDATE profile SET avatar = 'p:crest-retired' WHERE member_id = 'm1'").run();
    expect((await me(h, ck)).avatar).toEqual({ kind: 'preset', id: 'crest-reticle', chosen: false });
  });

  it('the column fence: only NULL, u or p:<=40 chars', async () => {
    const h = accountHarness({ now: T0 });
    await seed(h);
    const set = (v: string) => h.db.prepare('UPDATE profile SET avatar = ?1 WHERE member_id = \'m1\'').bind(v).run();
    await set('p:crest-claw');
    await set('u');
    await expect(set('crest-claw')).rejects.toThrow();
    await expect(set('p:' + 'x'.repeat(41))).rejects.toThrow();
  });

  it('an upload row reports itself with its revision and the derived default as the fallback, and a name change leaves it (falsification audit, GH-1075)', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    await h.db.prepare("UPDATE profile SET avatar = 'u', avatar_rev = 3 WHERE member_id = 'm1'").run();
    expect((await me(h, ck)).avatar).toEqual({ kind: 'upload', rev: 3, fallback: 'crest-reticle' });
    const res = await patch(h, ck, { op_id: op(80), displayName: 'Renamed' });
    expect(res.status).toBe(200);
    // The rename really happened, or "a rename leaves the upload alone" proves nothing.
    expect(await nameOf(h)).toBe('Renamed');
    expect(await stored(h)).toBe('u');
    expect((await me(h, ck)).avatar).toEqual({ kind: 'upload', rev: 3, fallback: 'crest-reticle' });
  });
});
