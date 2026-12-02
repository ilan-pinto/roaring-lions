// GH-1416 C3b: the server holds the entitlement before it resolves a paid choice. `wallet.cosmetics` (0006_cosmetics.sql) is what a member owns from the
// shelf and `profile.frame` the frame they chose. Nothing grants a cosmetic yet (the shelf is closed), so every owned set below is SEEDED by the test.
import { describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from './config';
import { parseOwned } from './cosmetics';
import { createSession } from './session';
import { accountHarness } from './test-kit';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const op = (n: number): string => `${String(n).padStart(8, '0')}-2222-4222-8222-222222222222`;
type H = ReturnType<typeof accountHarness>;

/** A member with a profile and a wallet row. `owned` is the raw column text, so a test can seed garbage. */
async function seed(h: H, owned: string = '[]'): Promise<string> {
  await h.db.prepare('INSERT INTO member (id, public_id, id_hash, user_handle, created_at, last_seen_day) VALUES (?1, ?2, ?3, ?4, ?5, 0)').bind('m1', 'PUB1', 'hash1', 'uh1', T0).run();
  await h.db.prepare('INSERT INTO profile (member_id, display_name, show_record, updated_at) VALUES (?1, ?2, 0, ?3)').bind('m1', 'Callsign', T0).run();
  await h.db
    .prepare("INSERT INTO wallet (member_id, free, earn, earn_lifetime, entitlements, cosmetics, revision, updated_at) VALUES ('m1', 0, '{}', '{}', '{\"units\":{},\"upgrades\":{}}', ?1, 0, ?2)")
    .bind(owned, T0)
    .run();
  const s = await createSession(h.db, 'm1', T0);
  await h.db.batch(s.statements);
  return `${SESSION_COOKIE}=${s.token}`;
}
const patch = (h: H, ck: string, body: Record<string, unknown>) => h.call('PATCH', '/api/account/profile', { cookie: ck, body });
const me = async (h: H, ck: string): Promise<{ avatar: Record<string, unknown>; cosmetics: string[] }> =>
  (await h.call('GET', '/api/account/me', { cookie: ck })).json() as Promise<{ avatar: Record<string, unknown>; cosmetics: string[] }>;
const row = async (h: H): Promise<{ avatar: string | null; frame: string | null }> =>
  (await h.db.prepare("SELECT avatar, frame FROM profile WHERE member_id = 'm1'").first<{ avatar: string | null; frame: string | null }>()) as { avatar: string | null; frame: string | null };
const DEFAULT = { kind: 'preset', id: 'crest-reticle', chosen: false }; // literal: PUB1 -> crest-reticle (profile.test.ts)

describe('parseOwned reads the column defensively', () => {
  it('is a sorted, de-duplicated list of well-formed ids, and an empty set for anything else', () => {
    expect(parseOwned('["frame_rope","crest_front_sur","frame_rope"]')).toEqual(['crest_front_sur', 'frame_rope']);
    for (const bad of [null, undefined, '', 'not json', '{}', '"x"', '7', 'null']) expect(parseOwned(bad as string | null), String(bad)).toEqual([]);
    expect(parseOwned('[1,"BadId","has space","a-b","",null,"ok_id"]')).toEqual(['ok_id']);
  });
});

describe('me carries what the member owns and resolves the avatar against it', () => {
  it('a new member owns nothing', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    const j = await me(h, ck);
    expect(j.cosmetics).toEqual([]);
    expect(j.avatar).toEqual(DEFAULT);
  });

  it('a member with no wallet row owns nothing, and me still answers', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    await h.db.prepare("DELETE FROM wallet WHERE member_id = 'm1'").run();
    expect((await me(h, ck)).cosmetics).toEqual([]);
  });

  it('lists the owned ids, sorted, and garbage in the column is no ownership rather than an error', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h, '["frame_rope","crest_front_sur"]');
    expect((await me(h, ck)).cosmetics).toEqual(['crest_front_sur', 'frame_rope']);
    await h.db.prepare("UPDATE wallet SET cosmetics = '{not json' WHERE member_id = 'm1'").run();
    const j = await me(h, ck);
    expect(j.cosmetics).toEqual([]);
    expect(j.avatar).toEqual(DEFAULT);
  });

  it('a stored shelf crest and frame show only while owned: revoked, the member sees the default and no frame, and the stored choice survives', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h, '["crest_front_sur","frame_wreath"]');
    await h.db.prepare("UPDATE profile SET avatar = 'p:crest-front-sur', frame = 'frame_wreath' WHERE member_id = 'm1'").run();
    expect((await me(h, ck)).avatar).toEqual({ kind: 'preset', id: 'crest-front-sur', chosen: true, frame: 'wreath' });
    await h.db.prepare("UPDATE wallet SET cosmetics = '[]' WHERE member_id = 'm1'").run();
    expect((await me(h, ck)).avatar).toEqual(DEFAULT);
    expect(await row(h)).toEqual({ avatar: 'p:crest-front-sur', frame: 'frame_wreath' });
  });
});

describe('PATCH profile: a shelf crest or frame needs the entitlement (GH-1416 C3b)', () => {
  it('an unowned shelf crest answers 400 and changes nothing, however it was asked; another cosmetic does not unlock it', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h, '["crest_front_marj","frame_rope"]');
    await patch(h, ck, { op_id: op(1), avatar: 'crest-lion' });
    const res = await patch(h, ck, { op_id: op(2), avatar: 'crest-front-sur' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'avatar' });
    expect(await row(h)).toEqual({ avatar: 'p:crest-lion', frame: null });
  });

  it('an owned shelf crest is stored and me reports it chosen', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h, '["crest_ariim_shield"]');
    const res = await patch(h, ck, { op_id: op(3), avatar: 'crest-ariim-shield' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ avatar: { kind: 'preset', id: 'crest-ariim-shield', chosen: true } });
    expect(await row(h)).toEqual({ avatar: 'p:crest-ariim-shield', frame: null });
    expect((await me(h, ck)).avatar).toEqual({ kind: 'preset', id: 'crest-ariim-shield', chosen: true });
  });

  it('a malformed avatar is still refused before any read, and a free preset needs no ownership', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    for (const [n, bad] of [[4, 'crest-nope'], [5, 'p:crest-lion'], [6, 42]] as const) expect((await patch(h, ck, { op_id: op(n), avatar: bad })).status).toBe(400);
    expect((await patch(h, ck, { op_id: op(7), avatar: 'crest-claw' })).status).toBe(200);
  });

  it('a frame: unknown, not a frame cosmetic, or unowned answers 400; owned is stored; null clears it; a name change keeps it', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h, '["frame_steel","crest_front_sur"]');
    for (const [n, bad] of [[8, 'frame_nope'], [9, 'crest_front_sur'], [10, 42], [11, 'steel']] as const) {
      const res = await patch(h, ck, { op_id: op(n), frame: bad });
      expect([n, res.status, await res.json()]).toEqual([n, 400, { error: 'frame' }]);
    }
    const unowned = await patch(h, ck, { op_id: op(12), frame: 'frame_rope' });
    expect([unowned.status, await unowned.json()]).toEqual([400, { error: 'frame' }]);
    expect((await row(h)).frame).toBeNull();
    const ok = await patch(h, ck, { op_id: op(13), frame: 'frame_steel' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ avatar: { frame: 'steel' } });
    expect((await row(h)).frame).toBe('frame_steel');
    expect((await patch(h, ck, { op_id: op(14), displayName: 'Bravo' })).status).toBe(200);
    expect((await row(h)).frame).toBe('frame_steel');
    expect((await patch(h, ck, { op_id: op(15), frame: null })).status).toBe(200);
    expect((await row(h)).frame).toBeNull();
    expect((await me(h, ck)).avatar).not.toHaveProperty('frame');
  });

  it('a frame alone is a whole request (it is not "no body")', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h, '["frame_rope"]');
    expect((await patch(h, ck, { op_id: op(16), frame: 'frame_rope' })).status).toBe(200);
    expect((await patch(h, ck, { op_id: op(17) })).status).toBe(400);
  });
});

describe('export carries both columns (GH-1416 C3b)', () => {
  it('the wallet row exports cosmetics and the profile row the frame', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h, '["frame_rope"]');
    await h.db.prepare("UPDATE profile SET frame = 'frame_rope' WHERE member_id = 'm1'").run();
    const body = (await (await h.call('GET', '/api/account/export', { cookie: ck })).json()) as { tables: Record<string, Record<string, unknown>[]> };
    expect(body.tables.wallet?.[0]).toMatchObject({ cosmetics: '["frame_rope"]' });
    expect(body.tables.profile?.[0]).toMatchObject({ frame: 'frame_rope' });
  });
});

describe('the unit badge a member chose (GH-1416 C4b)', () => {
  const badgeOf = async (h: H): Promise<string | null> =>
    ((await h.db.prepare("SELECT badge FROM profile WHERE member_id = 'm1'").first<{ badge: string | null }>()) as { badge: string | null }).badge;
  const meBadge = async (h: H, ck: string): Promise<unknown> => ((await h.call('GET', '/api/account/me', { cookie: ck })).json() as Promise<Record<string, unknown>>).then((j) => j.badge);

  it('a member who owns nothing has no badge: me omits the key, and PATCH refuses every badge', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h);
    expect(await meBadge(h, ck)).toBeUndefined();
    for (const [n, art] of [[20, 'tab-alef'], [21, 'plate-ari'], [22, 'tape-sur']] as const) {
      const res = await patch(h, ck, { op_id: op(n), badge: art });
      expect([art, res.status, await res.json()]).toEqual([art, 400, { error: 'badge' }]);
    }
    expect(await badgeOf(h)).toBeNull();
  });

  it('refuses what is not a badge before any read: an unknown art, a cosmetic id, a crest id, a number', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h, '["badge_company_tabs","badge_tape_sur"]');
    for (const [n, bad] of [[23, 'tab-nope'], [24, 'badge_company_tabs'], [25, 'crest-front-sur'], [26, 42], [27, '']] as const) {
      const res = await patch(h, ck, { op_id: op(n), badge: bad });
      expect([n, res.status, await res.json()]).toEqual([n, 400, { error: 'badge' }]);
    }
  });

  it('owning the SET unlocks each of its art ids and no other set\'s; the choice is stored, shown by me and the PATCH answer, and kept across a name change', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h, '["badge_company_tabs"]');
    const bad = await patch(h, ck, { op_id: op(28), badge: 'tape-sur' });
    expect([bad.status, await bad.json()]).toEqual([400, { error: 'badge' }]);
    for (const [n, art] of [[29, 'tab-alef'], [30, 'tab-bet'], [31, 'tab-gimel']] as const) {
      const res = await patch(h, ck, { op_id: op(n), badge: art });
      expect([art, res.status, (await res.json() as { badge?: string }).badge]).toEqual([art, 200, art]);
    }
    expect(await badgeOf(h)).toBe('tab-gimel');
    expect(await meBadge(h, ck)).toBe('tab-gimel');
    expect((await patch(h, ck, { op_id: op(32), displayName: 'Bravo' })).status).toBe(200);
    expect(await badgeOf(h)).toBe('tab-gimel');
    const cleared = await patch(h, ck, { op_id: op(33), badge: null });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).not.toHaveProperty('badge');
    expect(await badgeOf(h)).toBeNull();
  });

  it('a stored badge shows only while its cosmetic is owned, and the choice survives a revoke', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h, '["badge_tape_sur"]');
    await h.db.prepare("UPDATE profile SET badge = 'tape-sur' WHERE member_id = 'm1'").run();
    expect(await meBadge(h, ck)).toBe('tape-sur');
    await h.db.prepare("UPDATE wallet SET cosmetics = '[]' WHERE member_id = 'm1'").run();
    expect(await meBadge(h, ck)).toBeUndefined();
    expect(await badgeOf(h)).toBe('tape-sur');
  });

  it('a badge alone is a whole request, and the export carries the column', async () => {
    const h = accountHarness({ now: T0 });
    const ck = await seed(h, '["badge_crew_nameplates"]');
    expect((await patch(h, ck, { op_id: op(34), badge: 'plate-sahar' })).status).toBe(200);
    const body = (await (await h.call('GET', '/api/account/export', { cookie: ck })).json()) as { tables: Record<string, Record<string, unknown>[]> };
    expect(body.tables.profile?.[0]).toMatchObject({ badge: 'plate-sahar' });
  });
});
