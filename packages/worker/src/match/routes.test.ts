import { describe, it, expect, vi } from 'vitest';
import { handleMatch } from './routes';
import { signTicket, verifyTicket } from './ticket';
import type { D1Like, Env, RateLimiter } from '../d1';
import { openTestD1 } from '../test-d1';
import { metered, newMeter } from '../test-d1-meter';
import { ACCOUNTS_MIGRATIONS, seedWalletMember } from '../account/test-kit';

const NOW = 1_790_000_000_000;
const ORIGIN = 'https://roaring-lions.pint12.workers.dev';

/** A namespace whose every stub answers from one in-memory table of rooms.
 *  `/join` reserves the seat at once, as the real room does (R5). */
interface SnapSeen { room: string; url: string; method: string; authorization: string | null; tick: string | null; body: Uint8Array }
function fakeRooms(): { env: Env; created: string[]; createBodies: Record<string, unknown>[]; joinBodies: Record<string, unknown>[]; wsSeen: Request[]; limited: string[]; calls: string[]; snapSeen: SnapSeen[]; snapKeys: string[] } {
  const rooms = new Map<string, { seats: number; kinds: [string, string] }>();
  /** Every path any room stub was asked for, in order. */
  const calls: string[] = [];
  const created: string[] = [];
  const createBodies: Record<string, unknown>[] = [];
  const joinBodies: Record<string, unknown>[] = [];
  const wsSeen: Request[] = [];
  const limited: string[] = [];
  /** What each room stub was sent at /snapshot, and the keys SNAP_LIMIT was asked for. */
  const snapSeen: SnapSeen[] = [];
  const snapKeys: string[] = [];
  const stub = (name: string) => ({
    fetch: async (req: Request): Promise<Response> => {
      const path = new URL(req.url).pathname;
      calls.push(path);
      const room = rooms.get(name);
      if (path === '/create') { const cb = await req.json() as Record<string, unknown>; createBodies.push(cb); rooms.set(name, { seats: 1, kinds: [typeof cb.kind === 'string' ? cb.kind : 'human', 'human'] }); created.push(name); return Response.json({ ok: true }); }
      if (path === '/kinds') return room ? Response.json({ kinds: room.kinds }) : new Response('', { status: 404 });
      if (path === '/state') return room ? Response.json({ status: 'lobby', seats: room.seats }) : new Response('', { status: 404 });
      if (path === '/join') { const jb = await req.json() as Record<string, unknown>; joinBodies.push(jb); if (!room) return new Response('', { status: 404 }); if (jb.build === 'other-build') return Response.json({ error: 'build_mismatch', build: 'b1' }, { status: 412 }); if (room.seats >= 2) return new Response('', { status: 409 }); room.seats++; room.kinds[1] = typeof jb.kind === 'string' ? jb.kind : 'human'; return Response.json({ seat: 1 }); }
      if (path === '/ws') { wsSeen.push(req); return new Response('upgraded', { status: room ? 200 : 404 }); }
      if (path === '/snapshot') {
        snapSeen.push({ room: name, url: req.url, method: req.method, authorization: req.headers.get('authorization'), tick: req.headers.get('x-snapshot-tick'), body: new Uint8Array(await req.arrayBuffer()) });
        return req.method === 'POST' ? new Response('stored', { status: 201 }) : new Response(new Uint8Array([7, 8, 9]), { status: 200, headers: { 'x-snapshot-tick': '1200' } });
      }
      return new Response('', { status: 404 });
    },
  });
  const limiter: RateLimiter = { limit: async ({ key }) => { limited.push(key); return { success: true }; } };
  const snapLimiter: RateLimiter = { limit: async ({ key }) => { snapKeys.push(key); return { success: true }; } };
  const env = {
    DB: {} as Env['DB'], ASSETS: { fetch: async () => new Response('') },
    TICKET_SECRET: 'secret', ROOM_LIMIT: limiter, SNAP_LIMIT: snapLimiter,
    ROOMS: { idFromName: (n: string) => n, get: (id: unknown) => stub(id as string) },
  } as unknown as Env;
  return { env, created, createBodies, joinBodies, wsSeen, limited, calls, snapSeen, snapKeys };
}

const post = (url: string, body: unknown, origin = ORIGIN) =>
  new Request(url, { method: 'POST', headers: { origin, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(body) });

describe('/api/match', () => {
  it('creates a room: a six-char code and a seat-0 ticket for the host', async () => {
    const { env, created } = fakeRooms();
    const res = await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', callsign: 'Host', build: 'b1' }), env, NOW);
    expect(res.status).toBe(201);
    const body = await res.json() as { code: string; ticket: string; seat: number };
    expect(body.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    expect(body.seat).toBe(0);
    expect(created).toEqual([body.code]);
    const t = await verifyTicket('secret', body.ticket, NOW);
    expect(t?.seat).toBe(0);
    expect(t?.matchId).toBe(body.code);
    expect(t?.player).toBe('p-host');   // the id, not the callsign
  });
  it('the ticket carries the player id, the room gets player and callsign apart, and mode reaches the room', async () => {
    const { env, createBodies, joinBodies } = fakeRooms();
    const res = await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', callsign: 'Ari', build: 'b1', mode: 'versus' }), env, NOW);
    const { code, ticket } = (await res.json()) as { code: string; ticket: string };
    expect(await verifyTicket('secret', ticket, NOW)).toMatchObject({ player: 'id-1' });
    expect(createBodies[0]).toMatchObject({ player: 'id-1', callsign: 'Ari', mode: 'versus' });
    const join = await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'id-2', callsign: 'Bo' }), env, NOW);
    expect(await verifyTicket('secret', ((await join.json()) as { ticket: string }).ticket, NOW)).toMatchObject({ seat: 1, player: 'id-2' });
    expect(joinBodies[0]).toEqual({ player: 'id-2', callsign: 'Bo', kind: 'human', member: null });
    // Anything but 'versus' is a sandbox; an absent callsign is 'Lion'.
    await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-3', build: 'b1', mode: 'conquest' }), env, NOW);
    expect(createBodies[1]).toMatchObject({ mode: 'sandbox', callsign: 'Lion' });
  });
  it('the host\'s matchup reaches the room, cleaned: anything unknown is the mirror (2026-10-14)', async () => {
    const { env, createBodies } = fakeRooms();
    await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', mode: 'versus', map: 'tel_marum', matchup: 'sarim' }), env, NOW);
    await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', mode: 'versus', map: 'tel_marum', matchup: '<rif>' }), env, NOW);
    await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', mode: 'versus', map: 'tel_marum' }), env, NOW);
    expect(createBodies.map((b) => (b as { matchup?: string }).matchup)).toEqual(['sarim', 'mirror', 'mirror']);
  });
  it('KDF vs Sarim is Tel Marum and Wadi Tarfan only: any other map refuses a non-mirror matchup before a room is made; the mirror plays anywhere (the lead, 2026-10-14)', async () => {
    const { env, createBodies } = fakeRooms();
    for (const map of ['beit_sahwan_outskirts', 'milh_flats']) {
      for (const matchup of ['kdf', 'sarim']) {
        const res = await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', mode: 'versus', map, matchup }), env, NOW);
        expect(res.status, `${map} ${matchup}`).toBe(400);
      }
    }
    // No map named is the default map, which is not Tel Marum.
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', mode: 'versus', matchup: 'kdf' }), env, NOW)).status).toBe(400);
    expect(createBodies).toHaveLength(0);
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', mode: 'versus', map: 'beit_sahwan_outskirts', matchup: 'mirror' }), env, NOW)).status).toBe(201);
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', mode: 'versus', map: 'tel_marum', matchup: 'kdf' }), env, NOW)).status).toBe(201);
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', mode: 'versus', map: 'wadi_tarfan', matchup: 'sarim' }), env, NOW)).status).toBe(201);
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', mode: 'versus', map: 'milh_flats', matchup: 'mirror' }), env, NOW)).status).toBe(201);
    // A sandbox room ignores the matchup altogether.
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', map: 'beit_sahwan_outskirts', matchup: 'sarim' }), env, NOW)).status).toBe(201);
  });
  it('versus field works (the lead, 18 Nov 2026): reaches the room only for an annihilation KDF-v-KDF room; anything else is a 400 before a room is made', async () => {
    const { env, createBodies } = fakeRooms();
    const body = (over: Record<string, unknown>) => ({ player: 'id-1', build: 'b1', mode: 'versus', map: 'tel_marum', fieldWorks: true, ...over });
    expect((await handleMatch(post(`${ORIGIN}/api/match`, body({})), env, NOW)).status).toBe(201);
    expect(createBodies[0]?.fieldWorks).toBe(true);
    // Anything but `true` is off: the room is told nothing.
    expect((await handleMatch(post(`${ORIGIN}/api/match`, body({ fieldWorks: 'yes' })), env, NOW)).status).toBe(201);
    expect('fieldWorks' in (createBodies[1] ?? {})).toBe(false);
    for (const over of [{ matchup: 'kdf' }, { matchup: 'sarim' }, { winMode: 'points', map: 'wadi_tarfan' }, { mode: 'sandbox' }]) {
      const res = await handleMatch(post(`${ORIGIN}/api/match`, body(over)), env, NOW);
      expect(res.status, JSON.stringify(over)).toBe(400);
      expect(await res.text(), JSON.stringify(over)).toBe('field works are for an annihilation room, KDF against KDF');
    }
    expect(createBodies).toHaveLength(2);
  });
  it('GH-976 P2, P4: a win mode reaches the room only when it was read fair on the map in that pairing; anything else is a 400 before a room is made', async () => {
    const { env, createBodies } = fakeRooms();
    const body = (over: Record<string, unknown>) => ({ player: 'id-1', build: 'b1', mode: 'versus', map: 'wadi_tarfan', ...over });
    // The oracle is a literal (GH-976 P4): the seven open maps, each read fair for the points race in the mirror (the flag too on five of them since the 12 Nov relist).
    const SEVEN = ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l'];
    for (const map of SEVEN) {
      expect((await handleMatch(post(`${ORIGIN}/api/match`, body({ map, winMode: 'points' })), env, NOW)).status, map).toBe(201);
    }
    expect(createBodies.map((b) => b.winMode)).toEqual(SEVEN.map(() => 'points'));
    // GH-976 relist (12 Nov): the flag is a 201 on the four offered maps (mirror) and a 400 on the other three, milh_flats included (12 Nov delist), and no room is made for those.
    const FLAG_THREE = ['wadi_tarfan', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l'];   // milh_flats delisted 12 Nov (GH-976): 400 for flag, 201 for points above
    for (const map of SEVEN) {
      const res = await handleMatch(post(`${ORIGIN}/api/match`, body({ map, winMode: 'flag' })), env, NOW);
      if (FLAG_THREE.includes(map)) { expect(res.status, map).toBe(201); continue; }
      expect(res.status, map).toBe(400);
      expect(await res.text(), map).toBe('win mode not offered on this map');
    }
    expect(createBodies.slice(SEVEN.length).map((b) => b.map)).toEqual(FLAG_THREE);
    expect(createBodies.length).toBe(SEVEN.length + FLAG_THREE.length);
    createBodies.splice(0, createBodies.length);
    // GH-976 P4 review: no points or flag KDF-v-Sarim cell passed, so every one is a 400 below, whoever hosts; the camp on the two
    // Wadi Tarfans is the one faction mode offered (GH-1381), from either host, and reaches the room with its mode.
    // Annihilation by any of its spellings is no mode: the room is told nothing, as every room before.
    for (const winMode of [undefined, null, 'annihilation']) {
      expect((await handleMatch(post(`${ORIGIN}/api/match`, body({ winMode })), env, NOW)).status).toBe(201);
    }
    expect(createBodies.every((b) => !('winMode' in b))).toBe(true);
    for (const map of ['wadi_tarfan', 'wadi_tarfan_l']) for (const matchup of ['kdf', 'sarim']) {
      expect((await handleMatch(post(`${ORIGIN}/api/match`, body({ winMode: 'camp', map, matchup })), env, NOW)).status, `camp ${map} ${matchup}`).toBe(201);
      expect(createBodies[createBodies.length - 1], `camp ${map} ${matchup}`).toMatchObject({ winMode: 'camp', map, matchup });
    }
    const made = createBodies.length;
    const refuse = async (over: Record<string, unknown>, text: string): Promise<void> => {
      const res = await handleMatch(post(`${ORIGIN}/api/match`, body(over)), env, NOW);
      expect(res.status, JSON.stringify(over)).toBe(400);
      expect(await res.text()).toBe(text);
    };
    await refuse({ winMode: 'rally' }, 'unknown win mode');            // not a mode at all
    await refuse({ winMode: 7 }, 'unknown win mode');
    await refuse({ winMode: 'camp', map: 'rujm_sawda' }, 'win mode not offered on this map');   // screened and not fair (GH-976); camp is offered on wadi_tarfan, milh_flats, wadi_tarfan_l only
    await refuse({ winMode: 'camp', map: 'tel_marum' }, 'win mode not offered on this map');
    await refuse({ winMode: 'points', map: 'qarn_hadid' }, 'map not offered for versus');   // not an open map at all: refused before the mode is asked
    await refuse({ winMode: 'points', mode: 'sandbox' }, 'win mode is for versus rooms');
    // GH-976 P4: every KDF-v-Sarim cell the probe read and found unfair is a 400 in both seat orders, before a room is made.
    const unfair = 'win mode not offered on this map for this matchup';
    for (const matchup of ['kdf', 'sarim']) {
      await refuse({ winMode: 'points', matchup }, unfair);                                  // wadi_tarfan: the forces annihilate each other first
      await refuse({ winMode: 'flag', matchup }, unfair);                                    // wadi_tarfan: Sarim wins every raid
      await refuse({ winMode: 'points', map: 'tel_marum', matchup }, unfair);                // fair on the lead, 26-29% decided by the goal
      await refuse({ winMode: 'flag', map: 'tel_marum', matchup }, unfair);
      await refuse({ winMode: 'flag', map: 'wadi_tarfan_l', matchup }, unfair);              // the KDF wins every raid
      await refuse({ winMode: 'camp', map: 'milh_flats', matchup }, 'matchup not offered on this map');   // the camp's third map is mirror-only
      await refuse({ winMode: 'points', map: 'wadi_tarfan_l', matchup }, unfair);            // the one cell that passed at weight 10 was a kill race and is gone
    }
    // And a mirror-only map refuses the pairing itself before the mode is asked (the lead, 2026-10-14).
    for (const map of ['beit_sahwan_outskirts', 'milh_flats', 'milh_flats_l', 'rujm_sawda']) {
      for (const matchup of ['kdf', 'sarim']) {
        const res = await handleMatch(post(`${ORIGIN}/api/match`, body({ map, matchup, winMode: 'points' })), env, NOW);
        expect(res.status, `${map} ${matchup}`).toBe(400);
      }
    }
    expect(createBodies).toHaveLength(made);   // not one of them reached a room
  });
  it('a versus room is offered only on the maps measured fair: any other map is a 400 before a room is made; a sandbox room is not limited (#561, the lead, 2026-10-14)', async () => {
    const { env, createBodies, created } = fakeRooms();
    for (const map of ['qarn_hadid', 'wadi_halam_basin', 'deir_amun', 'umm_zeitoun', 'khan_rafid', 'tel_marum_3']) {
      for (const matchup of ['mirror', undefined]) {
        const res = await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', mode: 'versus', map, ...(matchup ? { matchup } : {}) }), env, NOW);
        expect(res.status, `${map} ${matchup}`).toBe(400);
        expect(await res.text()).toBe('map not offered for versus');
      }
    }
    expect(createBodies).toEqual([]);
    expect(created).toEqual([]);
    for (const map of ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats']) {
      expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', mode: 'versus', map }), env, NOW)).status, map).toBe(201);
    }
    expect(createBodies).toHaveLength(4);
    // A sandbox room is two humans on one side, not a contest: no fairness to measure, any shipped map.
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', map: 'qarn_hadid' }), env, NOW)).status).toBe(201);
    // An unknown map is still its own refusal.
    const unknown = await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', build: 'b1', mode: 'versus', map: 'nope' }), env, NOW);
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toBe('unknown map');
  });
  // N1b follow-up: a callsign is cleaned the way the client cleans it
  // (`cleanCallsign`, @lions/net) before the room ever sees it -- the Worker
  // trusts nothing a client sent.
  it('cleans the callsign on create and on join: control and bidi characters out, NFKC, 24 code points, Lion when nothing is left', async () => {
    const { env, createBodies, joinBodies } = fakeRooms();
    const dirty = 'A\u0000r\u202Ei\u200B  ＢＯ\n' + 'x'.repeat(40);
    const res = await handleMatch(post(`${ORIGIN}/api/match`, { player: 'id-1', callsign: dirty, build: 'b1' }), env, NOW);
    const { code } = (await res.json()) as { code: string };
    expect(createBodies[0]).toMatchObject({ callsign: 'A ri BO ' + 'x'.repeat(16) });
    expect((createBodies[0] as { callsign: string }).callsign).toHaveLength(24);
    await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'id-2', callsign: '\u202E\u0007\u200B' }), env, NOW);
    expect(joinBodies[0]).toEqual({ player: 'id-2', callsign: 'Lion', kind: 'human', member: null });
    const again = await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'id-4', callsign: 'Bo\tX\u2028Y' }), env, NOW);
    expect(again.status).toBeLessThan(500);
    expect(joinBodies[1]).toEqual({ player: 'id-4', callsign: 'Bo X Y', kind: 'human', member: null });
  });
  it('a missing or empty player answers 400 on create and join, before any room is touched', async () => {
    const { env, createBodies, joinBodies } = fakeRooms();
    for (const player of [undefined, '', 5]) {
      const body = { build: 'b1', callsign: 'Host', ...(player === undefined ? {} : { player }) };
      expect((await handleMatch(post(`${ORIGIN}/api/match`, body), env, NOW)).status).toBe(400);
    }
    expect(createBodies).toEqual([]);
    const { code } = await (await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', build: 'b1' }), env, NOW)).json() as { code: string };
    for (const player of [undefined, '']) {
      const body = { callsign: 'Guest', ...(player === undefined ? {} : { player }) };
      expect((await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, body), env, NOW)).status).toBe(400);
    }
    expect(joinBodies).toEqual([]);
  });
  it('joins a room as seat 1, then refuses a third', async () => {
    const { env } = fakeRooms();
    const { code } = await (await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', callsign: 'Host', build: 'b1' }), env, NOW)).json() as { code: string };
    const join = await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'p-guest', callsign: 'Guest' }), env, NOW);
    expect(join.status).toBe(200);
    const joined = (await join.json()) as { seat: number; ticket: string };
    expect(joined.seat).toBe(1);
    expect(await verifyTicket('secret', joined.ticket, NOW)).toMatchObject({ matchId: code, seat: 1, player: 'p-guest' });
    expect((await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'p-third', callsign: 'Third' }), env, NOW)).status).toBe(409);
    expect((await handleMatch(post(`${ORIGIN}/api/match/ZZZZZZ/join`, { player: 'p-lost', callsign: 'Lost' }), env, NOW)).status).toBe(404);
  });
  it('passes a joiner\'s build to the room, and relays its 412 (the room\'s own build) without a ticket (GH-954)', async () => {
    const { env, joinBodies } = fakeRooms();
    const { code } = await (await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', callsign: 'Host', build: 'b1' }), env, NOW)).json() as { code: string };
    const bad = await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'p-bot', callsign: 'Bot', kind: 'bot', build: 'other-build' }), env, NOW);
    expect(bad.status).toBe(412);
    expect(await bad.json()).toEqual({ error: 'build_mismatch', build: 'b1' });
    expect(joinBodies.at(-1)).toMatchObject({ build: 'other-build' });
    const ok = await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'p-bot', callsign: 'Bot', kind: 'bot', build: 'b1' }), env, NOW);
    expect(ok.status).toBe(200);
    expect(joinBodies.at(-1)).toMatchObject({ build: 'b1' });
    const browser = await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'p-x', callsign: 'X' }), env, NOW);
    expect(browser.status).toBe(409);   // the seat is taken now; the point is the body it sent
    expect(joinBodies.at(-1)).not.toHaveProperty('build');   // a browser names none: the room is not asked to compare
  });
  it('refuses a foreign or missing Origin, and fails closed with no TICKET_SECRET', async () => {
    const { env } = fakeRooms();
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', build: 'b1' }, 'https://evil.example'), env, NOW)).status).toBe(403);
    const noOrigin = new Request(`${ORIGIN}/api/match`, { method: 'POST', body: '{}' });
    expect((await handleMatch(noOrigin, env, NOW)).status).toBe(403);
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', build: 'b1' }), { ...env, TICKET_SECRET: undefined }, NOW)).status).toBe(503);
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', build: 'b1' }), { ...env, TICKET_SECRET: '' }, NOW)).status).toBe(503);
  });
  it('accepts an Origin listed in ALLOWED_ORIGINS', async () => {
    const { env } = fakeRooms();
    const withExtra = { ...env, ALLOWED_ORIGINS: 'https://lions.example, https://play.lions.example' };
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', build: 'b1' }, 'https://play.lions.example'), withExtra, NOW)).status).toBe(201);
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', build: 'b1' }, 'https://other.example'), withExtra, NOW)).status).toBe(403);
  });
  it('refuses a create with no build (the hello check would be off), and caps the build', async () => {
    const { env, createBodies } = fakeRooms();
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { callsign: 'Host' }), env, NOW)).status).toBe(400);
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { callsign: 'Host', build: '' }), env, NOW)).status).toBe(400);
    expect(createBodies).toEqual([]);
    const long = 'x'.repeat(500);
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', build: long, map: 'tel_marum' }), env, NOW)).status).toBe(201);
    expect(createBodies[0]).toMatchObject({ build: 'x'.repeat(64), map: 'tel_marum' });
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', build: 'b1' }), env, NOW)).status).toBe(201);
    expect(createBodies[1]).toMatchObject({ build: 'b1', map: 'beit_sahwan_outskirts' });
  });
  it('a lower-case code is the same room, on join and on the upgrade (M8)', async () => {
    const { env } = fakeRooms();
    // A drawn code is all digits once in 4,096 and then has no lower case, so this one is pinned: a draw of n * 2^27 is the n-th letter.
    const real = crypto.getRandomValues.bind(crypto);
    let n = 0;
    const draws = vi.spyOn(crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(a: T): T => {
      if (a instanceof Uint32Array) { a[0] = n++ * 2 ** 27; return a; }
      return real(a as never) as T;
    });
    const created = await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', callsign: 'Host', build: 'b1' }), env, NOW);
    draws.mockRestore();
    const { code } = (await created.json()) as { code: string };
    expect(code).toBe('ABCDEF');
    const lower = 'abcdef';
    const join = await handleMatch(post(`${ORIGIN}/api/match/${lower}/join`, { player: 'p-guest', callsign: 'Guest' }), env, NOW);
    expect(join.status).toBe(200);
    const joined = (await join.json()) as { code: string; ticket: string };
    expect(joined.code).toBe(code);
    expect(await verifyTicket('secret', joined.ticket, NOW)).toMatchObject({ matchId: code, seat: 1 });
    const upgrade = new Request(`${ORIGIN}/api/match/${lower}/ws`, { headers: { origin: ORIGIN, upgrade: 'websocket' } });
    expect((await handleMatch(upgrade, env, NOW)).status).toBe(200);   // the fake answers 404 for a room it does not hold
  });
  it('rejects a malformed code before touching a room', async () => {
    const { env } = fakeRooms();
    expect((await handleMatch(post(`${ORIGIN}/api/match/abc/join`, { player: 'p-x', callsign: 'x' }), env, NOW)).status).toBe(400);
  });
  it('rate-limits create and join per IP, but never the socket upgrade (a reconnect loop would trip it)', async () => {
    const { env, limited, wsSeen } = fakeRooms();
    const { code } = await (await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', callsign: 'Host', build: 'b1' }), env, NOW)).json() as { code: string };
    await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'p-guest', callsign: 'Guest' }), env, NOW);
    expect(limited).toEqual(['203.0.113.9', '203.0.113.9']);
    const upgrade = new Request(`${ORIGIN}/api/match/${code}/ws`, { headers: { origin: ORIGIN, upgrade: 'websocket' } });
    for (let i = 0; i < 10; i++) expect((await handleMatch(upgrade, env, NOW)).status).toBe(200);
    expect(limited).toHaveLength(2);
    expect(wsSeen).toHaveLength(10);
    expect(wsSeen[0].headers.get('upgrade')).toBe('websocket');
    const refusing = { ...env, ROOM_LIMIT: { limit: async () => ({ success: false }) } };
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', build: 'b1' }), refusing, NOW)).status).toBe(429);
    expect((await handleMatch(upgrade, refusing, NOW)).status).toBe(200);
  });
  it('#559 M-1: the upgrade has its own per-IP limit, WS_LIMIT, and a refused one reaches no room', async () => {
    const { env, wsSeen } = fakeRooms();
    const keys: string[] = [];
    let allow = 2;
    const wsEnv = { ...env, WS_LIMIT: { limit: async ({ key }: { key: string }) => { keys.push(key); return { success: allow-- > 0 }; } } } as Env;
    const upgrade = new Request(`${ORIGIN}/api/match/ABCDEF/ws`, { headers: { origin: ORIGIN, upgrade: 'websocket', 'cf-connecting-ip': '198.51.100.7' } });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await handleMatch(upgrade, wsEnv, NOW)).status);
    expect(statuses).toEqual([404, 404, 429, 429]);
    expect(keys).toEqual(Array(4).fill('198.51.100.7'));
    expect(wsSeen).toHaveLength(2);
  });
  it('#559 F5: a map the game does not ship -- a prototype key, an unknown name, a non-string -- is refused before any room is made', async () => {
    const { env, createBodies } = fakeRooms();
    for (const map of ['__proto__', 'constructor', 'toString', 'nope', 'x'.repeat(64), 7, {}]) {
      expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', build: 'b1', map }), env, NOW)).status, String(map)).toBe(400);
    }
    expect(createBodies).toEqual([]);
    expect((await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-host', build: 'b1', map: 'qarn_hadid' }), env, NOW)).status).toBe(201);
  });
  it('the socket upgrade also needs a good Origin', async () => {
    const { env, wsSeen } = fakeRooms();
    const evil = new Request(`${ORIGIN}/api/match/ABCDEF/ws`, { headers: { origin: 'https://evil.example', upgrade: 'websocket' } });
    expect((await handleMatch(evil, env, NOW)).status).toBe(403);
    expect(wsSeen).toHaveLength(0);
  });
  describe('GH-2045: standard-kit rooms only: the brigade kit and every kit claim are refused with nothing written', () => {
    const versus = { player: 'p1', build: 'b1', mode: 'versus', map: 'tel_marum' };
    const claims: [string, Record<string, unknown>][] = [
      ['the brigade kit', { kit: 'brigade' }],
      ['any other kit', { kit: 'everything' }],
      ['a bought tier', { tiers: { mbt_lavi: { armour: 3 } } }],
      ['a branch pick', { picks: { mbt_lavi: { firepower: 2 } } }],
      ['a Store special', { specials: ['mbt_lavi_camo'] }],
      ['the whole claim', { kit: 'brigade', tiers: { mbt_lavi: { armour: 3 } }, picks: { mbt_lavi: { firepower: 2 } }, specials: ['mbt_lavi_camo'] }],
    ];
    for (const [what, extra] of claims) {
      it(`create with ${what}: a 400, and no room is asked, no code minted, no limiter spent`, async () => {
        const { env, created, calls, limited } = fakeRooms();
        const res = await handleMatch(post(`${ORIGIN}/api/match`, { ...versus, ...extra }), env, NOW);
        expect(res.status).toBe(400);
        expect(await res.text()).toMatch(/^kit (claim )?not offered$/);
        expect(created).toEqual([]);
        expect(calls).toEqual([]);
        // The refusal comes after the per-IP limit (it is a request like any other) and before everything that writes.
        expect(limited).toHaveLength(1);
      });
      it(`join with ${what}: a 400, and the room is not asked, so the seat stays free`, async () => {
        const { env, joinBodies, calls } = fakeRooms();
        const { code } = (await (await handleMatch(post(`${ORIGIN}/api/match`, versus), env, NOW)).json()) as { code: string };
        calls.length = 0;
        const res = await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'p2', ...extra }), env, NOW);
        expect(res.status).toBe(400);
        expect(calls).toEqual([]);
        expect(joinBodies).toEqual([]);
        expect((await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'p2' }), env, NOW)).status).toBe(200);
      });
    }
    it('a refused versus create counts NOTHING against the day: the room counter is untouched, then a clean create counts one', async () => {
      const d = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
      const { env } = fakeRooms();
      Object.assign(env, { ACCOUNTS: d });
      const count = (): number => (d.raw.prepare("SELECT COALESCE(SUM(n), 0) AS n FROM rate_day WHERE scope LIKE 'rooms%'").get() as { n: number }).n;
      for (const [, extra] of claims) expect((await handleMatch(post(`${ORIGIN}/api/match`, { ...versus, ...extra }), env, NOW)).status).toBe(400);
      expect(count()).toBe(0);
      expect((await handleMatch(post(`${ORIGIN}/api/match`, versus), env, NOW)).status).toBe(201);
      expect(count()).toBeGreaterThan(0);
    });
    it('the standard room still creates and joins: the room is sent no kit, tiers, picks or specials, and an empty claim or kit matched passes', async () => {
      const { env, createBodies, joinBodies } = fakeRooms();
      const res = await handleMatch(post(`${ORIGIN}/api/match`, { ...versus, kit: 'matched', tiers: {}, picks: {}, specials: [] }), env, NOW);
      expect(res.status).toBe(201);
      const { code } = (await res.json()) as { code: string };
      await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'p2', tiers: {}, specials: [] }), env, NOW);
      for (const b of [createBodies[0], joinBodies[0]]) expect(Object.keys(b).filter((k) => ['kit', 'tiers', 'picks', 'specials'].includes(k))).toEqual([]);
    });
  });

  describe('N4a task 7: bot seats, the pace and the advisor ticket', () => {
    it('the host\'s seat kind and pace reach the room cleaned and clamped (D5); the guest\'s kind reaches /join', async () => {
      const { env, createBodies, joinBodies } = fakeRooms();
      const res = await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p1', build: 'b1', mode: 'versus', map: 'tel_marum', kind: 'bot', pace: { kind: 'paced', roundTicks: 5, roundWallMs: 10_000_000 } }), env, NOW);
      const { code } = (await res.json()) as { code: string };
      expect(createBodies[0]).toMatchObject({ kind: 'bot', pace: { kind: 'paced', roundTicks: 20, roundWallMs: 600_000 } });
      await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p1', build: 'b1', kind: 'BOT', pace: { kind: 'paced', roundTicks: 'x', roundWallMs: 1 } }), env, NOW);
      expect(createBodies[1]).toMatchObject({ kind: 'human', pace: { kind: 'realtime' } });
      await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p1', build: 'b1', pace: { kind: 'paced', roundTicks: 40.7, roundWallMs: 999 } }), env, NOW);
      expect(createBodies[2]).toMatchObject({ kind: 'human', pace: { kind: 'paced', roundTicks: 40, roundWallMs: 1000 } });
      await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'p2', kind: 'bot' }), env, NOW);
      expect(joinBodies[0]).toMatchObject({ kind: 'bot' });
    });

    const seatTicket = (code: string, seat: 0 | 1, o: { exp?: number; role?: 'seat' | 'advisor' } = {}): Promise<string> =>
      signTicket('secret', { matchId: code, seat, player: 'p-host', exp: o.exp ?? NOW + 60_000, ...(o.role === 'advisor' ? { role: 'advisor', scope: 'assist' } : o.role === 'seat' ? { role: 'seat' } : {}) });

    it('mints an advisor ticket from the seat\'s own ticket: same seat, the seat ticket\'s expiry, the scope asked for -- and never calls the room', async () => {
      const { env, calls, limited } = fakeRooms();
      for (const [seat, scope] of [[0, 'assist'], [1, 'advise']] as const) {
        const res = await handleMatch(post(`${ORIGIN}/api/match/ABCDEF/advisor`, { ticket: await seatTicket('ABCDEF', seat), scope }), env, NOW);
        expect(res.status).toBe(200);
        const { ticket } = (await res.json()) as { ticket: string };
        expect(await verifyTicket('secret', ticket, NOW)).toEqual({ matchId: 'ABCDEF', seat, player: 'advisor', exp: NOW + 60_000, role: 'advisor', scope });
      }
      // A pre-N4 seat ticket (no role) and an explicit seat ticket both work; a lower-case code is the same room.
      expect((await handleMatch(post(`${ORIGIN}/api/match/abcdef/advisor`, { ticket: await seatTicket('ABCDEF', 0, { role: 'seat' }), scope: 'advise' }), env, NOW)).status).toBe(200);
      expect(calls).toEqual([]);
      expect(limited).toHaveLength(3);   // ROOM_LIMIT applies
    });

    it('refuses an advisor ticket as the input, another code\'s ticket, an expired one and junk (403); a bad scope is 400; nothing reaches a room', async () => {
      const { env, calls } = fakeRooms();
      const url = `${ORIGIN}/api/match/ABCDEF/advisor`;
      const statusOf = async (body: unknown): Promise<number> => (await handleMatch(post(url, body), env, NOW)).status;
      expect(await statusOf({ ticket: await seatTicket('ABCDEF', 0, { role: 'advisor' }), scope: 'assist' })).toBe(403);
      expect(await statusOf({ ticket: await seatTicket('ZZZZZZ', 0), scope: 'assist' })).toBe(403);
      expect(await statusOf({ ticket: await seatTicket('ABCDEF', 0, { exp: NOW }), scope: 'assist' })).toBe(403);
      expect(await statusOf({ ticket: 'not.a.ticket', scope: 'assist' })).toBe(403);
      expect(await statusOf({ ticket: 7, scope: 'assist' })).toBe(403);
      expect(await statusOf({ scope: 'assist' })).toBe(403);
      for (const scope of ['command', 'ASSIST', '', undefined, 1]) expect(await statusOf({ ticket: await seatTicket('ABCDEF', 0), scope }), String(scope)).toBe(400);
      expect(calls).toEqual([]);
      expect((await handleMatch(new Request(url, { headers: { origin: ORIGIN } }), env, NOW)).status).toBe(405);
      const evil = post(url, { ticket: await seatTicket('ABCDEF', 0), scope: 'assist' }, 'https://evil.example');
      expect((await handleMatch(evil, env, NOW)).status).toBe(403);
      const refusing = { ...env, ROOM_LIMIT: { limit: async () => ({ success: false }) } };
      expect((await handleMatch(post(url, { ticket: await seatTicket('ABCDEF', 0), scope: 'assist' }), refusing, NOW)).status).toBe(429);
      expect(calls).toEqual([]);
    });
  });

  describe('snapshot S3: POST and GET /api/match/:code/snapshot', () => {
    const SNAP = `${ORIGIN}/api/match/ABCDEF/snapshot`;
    const seatTicket = (code: string, o: { role?: 'advisor'; exp?: number } = {}): Promise<string> =>
      signTicket('secret', { matchId: code, seat: 0, player: 'p-host', exp: o.exp ?? NOW + 60_000, ...(o.role === 'advisor' ? { role: 'advisor', scope: 'assist' } : {}) });
    const BYTES: Uint8Array<ArrayBuffer> = new Uint8Array([1, 2, 3, 250, 251, 0, 17]);
    const snapReq = (url: string, method: string, auth: string | null, o: { origin?: string | null; tick?: string; body?: Uint8Array<ArrayBuffer> } = {}): Request => {
      const h: Record<string, string> = { 'cf-connecting-ip': '198.51.100.7' };
      if (o.origin !== null) h.origin = o.origin ?? ORIGIN;
      if (auth !== null) h.authorization = auth;
      if (o.tick !== undefined) h['x-snapshot-tick'] = o.tick;
      return new Request(url, { method, headers: h, ...(o.body ? { body: o.body } : {}) });
    };

    it('a POST and a GET reach https://room/snapshot with the method, the Authorization, X-Snapshot-Tick and the bytes intact, and return the room\'s answer', async () => {
      const { env, snapSeen, snapKeys } = fakeRooms();
      const auth = `Bearer ${await seatTicket('ABCDEF')}`;
      const put = await handleMatch(snapReq(SNAP, 'POST', auth, { tick: '1200', body: BYTES }), env, NOW);
      expect(put.status).toBe(201);
      expect(await put.text()).toBe('stored');
      const got = await handleMatch(snapReq(SNAP, 'GET', auth), env, NOW);
      expect(got.status).toBe(200);
      expect(got.headers.get('x-snapshot-tick')).toBe('1200');
      expect([...new Uint8Array(await got.arrayBuffer())]).toEqual([7, 8, 9]);
      expect(snapSeen).toHaveLength(2);
      expect(snapSeen[0]).toEqual({ room: 'ABCDEF', url: 'https://room/snapshot', method: 'POST', authorization: auth, tick: '1200', body: BYTES });
      expect(snapSeen[1]).toEqual({ room: 'ABCDEF', url: 'https://room/snapshot', method: 'GET', authorization: auth, tick: null, body: new Uint8Array(0) });
      expect(snapKeys).toEqual(['198.51.100.7', '198.51.100.7']);   // SNAP_LIMIT counted both, by IP
    });

    it('GH-2481: every snapshot answer says cache-control: no-store: the GET success, 401, 403, 429, 405, 413 and the POST', async () => {
      const { env } = fakeRooms();
      const auth = `Bearer ${await seatTicket('ABCDEF')}`;
      const answers: [string, Response][] = [
        ['GET 200', await handleMatch(snapReq(SNAP, 'GET', auth), env, NOW)],
        ['POST 201', await handleMatch(snapReq(SNAP, 'POST', auth, { tick: '1200', body: BYTES }), env, NOW)],
        ['401 no ticket', await handleMatch(snapReq(SNAP, 'GET', null), env, NOW)],
        ['403 another code', await handleMatch(snapReq(SNAP, 'GET', `Bearer ${await seatTicket('ZZZZZZ')}`), env, NOW)],
        ['403 an advisor ticket', await handleMatch(snapReq(SNAP, 'GET', `Bearer ${await seatTicket('ABCDEF', { role: 'advisor' })}`), env, NOW)],
        ['429', await handleMatch(snapReq(SNAP, 'GET', auth), { ...env, SNAP_LIMIT: { limit: async () => ({ success: false }) } } as Env, NOW)],
        ['405', await handleMatch(snapReq(SNAP, 'PUT', auth), env, NOW)],
        ['413', await handleMatch(new Request(SNAP, { method: 'POST', headers: { origin: ORIGIN, authorization: auth, 'content-length': String(10_000_000) }, body: BYTES }), env, NOW)],
      ];
      expect(answers.map(([k, r]) => [k, r.status])).toEqual([
        ['GET 200', 200], ['POST 201', 201], ['401 no ticket', 401], ['403 another code', 403], ['403 an advisor ticket', 403], ['429', 429], ['405', 405], ['413', 413],
      ]);
      for (const [k, r] of answers) expect([k, r.headers.get('cache-control')]).toEqual([k, 'no-store']);
      // The room's own headers come through the copy untouched.
      expect(answers[0]?.[1].headers.get('x-snapshot-tick')).toBe('1200');
    });

    // GH-2715 (the R5 read of PR 2503): a stub's answer may carry IMMUTABLE headers (workerd's, as any fetched response's), so
    // `noStore` copies it before it sets the header. The fake rooms answer with mutable ones, which no test could tell apart.
    it('a room answer whose headers are immutable still goes out no-store, through the copy, its own headers kept', async () => {
      const { env } = fakeRooms();
      const auth = `Bearer ${await seatTicket('ABCDEF')}`;
      const immutable = (): Response => Response.redirect('https://room/elsewhere', 302);
      expect(() => immutable().headers.set('cache-control', 'no-store'), 'the stub answer really is immutable').toThrow(TypeError);
      const frozen = { ...env, ROOMS: { idFromName: (n: string) => n, get: () => ({ fetch: async () => immutable() }) } } as unknown as Env;
      const res = await handleMatch(snapReq(SNAP, 'GET', auth), frozen, NOW);
      expect(res.status).toBe(302);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('location')).toBe('https://room/elsewhere');
    });

    it('a missing or foreign Origin is 403 and no stub is called', async () => {
      const { env, calls } = fakeRooms();
      const auth = `Bearer ${await seatTicket('ABCDEF')}`;
      for (const method of ['POST', 'GET']) {
        expect((await handleMatch(snapReq(SNAP, method, auth, { origin: null, tick: '1200', ...(method === 'POST' ? { body: BYTES } : {}) }), env, NOW)).status).toBe(403);
        expect((await handleMatch(snapReq(SNAP, method, auth, { origin: 'https://evil.example', tick: '1200', ...(method === 'POST' ? { body: BYTES } : {}) }), env, NOW)).status).toBe(403);
      }
      expect(calls).toEqual([]);
    });

    describe('snapshot S4 T6: a same-origin GET carries no Origin', () => {
      /** The request a browser's same-origin `fetch` GET makes: no Origin, `Sec-Fetch-Site: same-origin`, the ticket. */
      const bare = (url: string, method: string, auth: string | null, site: string | null, extra: Record<string, string> = {}, body?: Uint8Array<ArrayBuffer>): Request => {
        const h: Record<string, string> = { 'cf-connecting-ip': '198.51.100.7', ...extra };
        if (site !== null) h['sec-fetch-site'] = site;
        if (auth !== null) h.authorization = auth;
        return new Request(url, { method, headers: h, ...(body ? { body } : {}) });
      };

      it('a GET with no Origin and Sec-Fetch-Site: same-origin reaches the room with the seat ticket, and is rate-limited by IP like any other', async () => {
        const { env, snapSeen, snapKeys } = fakeRooms();
        const auth = `Bearer ${await seatTicket('ABCDEF')}`;
        const res = await handleMatch(bare(SNAP, 'GET', auth, 'same-origin'), env, NOW);
        expect(res.status).toBe(200);
        expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([7, 8, 9]);
        expect(snapSeen).toEqual([{ room: 'ABCDEF', url: 'https://room/snapshot', method: 'GET', authorization: auth, tick: null, body: new Uint8Array(0) }]);
        expect(snapKeys).toEqual(['198.51.100.7']);
        const refusing = { ...env, SNAP_LIMIT: { limit: async () => ({ success: false }) } } as Env;
        expect((await handleMatch(bare(SNAP, 'GET', auth, 'same-origin'), refusing, NOW)).status).toBe(429);
      });

      it('the ticket is still required: none is 401, an advisor, another code\'s or a junk ticket is 403, and no stub is called', async () => {
        const { env, calls } = fakeRooms();
        expect((await handleMatch(bare(SNAP, 'GET', null, 'same-origin'), env, NOW)).status).toBe(401);
        for (const t of [await seatTicket('ABCDEF', { role: 'advisor' }), await seatTicket('ZZZZZZ'), 'not.a.ticket']) {
          expect((await handleMatch(bare(SNAP, 'GET', `Bearer ${t}`, 'same-origin'), env, NOW)).status).toBe(403);
        }
        expect(calls).toEqual([]);
      });

      it('Sec-Fetch-Site same-site, cross-site, none, blank, or absent is still 403 with no stub', async () => {
        const { env, calls } = fakeRooms();
        const auth = `Bearer ${await seatTicket('ABCDEF')}`;
        for (const site of ['same-site', 'cross-site', 'none', '', null]) {
          expect((await handleMatch(bare(SNAP, 'GET', auth, site), env, NOW)).status, String(site)).toBe(403);
        }
        expect(calls).toEqual([]);
      });

      it('only a GET gets the exemption: a POST (with or without a tick and a body), a HEAD, a PUT with no Origin are 403 even with same-origin', async () => {
        const { env, calls } = fakeRooms();
        const auth = `Bearer ${await seatTicket('ABCDEF')}`;
        const body = new Uint8Array([1, 2, 3]);
        expect((await handleMatch(bare(SNAP, 'POST', auth, 'same-origin', { 'x-snapshot-tick': '1200' }, body), env, NOW)).status).toBe(403);
        expect((await handleMatch(bare(SNAP, 'POST', auth, 'same-origin'), env, NOW)).status).toBe(403);
        expect((await handleMatch(bare(SNAP, 'HEAD', auth, 'same-origin'), env, NOW)).status).toBe(403);
        expect((await handleMatch(bare(SNAP, 'PUT', auth, 'same-origin'), env, NOW)).status).toBe(403);
        expect(calls).toEqual([]);
      });

      it('only the snapshot route gets it: /join, /ws, /advisor, create and a longer path are 403 with no Origin', async () => {
        const { env, calls } = fakeRooms();
        const auth = `Bearer ${await seatTicket('ABCDEF')}`;
        for (const path of ['/api/match/ABCDEF/join', '/api/match/ABCDEF/ws', '/api/match/ABCDEF/advisor', '/api/match', '/api/match/ABCDEF/snapshot/x', '/api/match/ABCDEF']) {
          expect((await handleMatch(bare(`${ORIGIN}${path}`, 'GET', auth, 'same-origin', { upgrade: 'websocket' }), env, NOW)).status, path).toBe(403);
        }
        expect(calls).toEqual([]);
      });

      it('path tricks with no Origin: a trailing slash, a wrong case and an encoded letter are 403 with no stub; a query string IS the snapshot route and reaches it', async () => {
        const { env, calls } = fakeRooms();
        const auth = `Bearer ${await seatTicket('ABCDEF')}`;
        for (const path of ['/api/match/ABCDEF/snapshot/', '/api/match/ABCDEF/Snapshot', '/api/match/ABCDEF/SNAPSHOT', '/api/match/ABCDEF/%73napshot', '/api/match/ABCDEF/snapshot%2F', '/API/match/ABCDEF/snapshot']) {
          expect((await handleMatch(bare(`${ORIGIN}${path}`, 'GET', auth, 'same-origin'), env, NOW)).status, path).toBe(403);
        }
        expect(calls).toEqual([]);
        // the query string is not part of the pathname the exemption and the router both read
        expect((await handleMatch(bare(`${SNAP}?x=/join`, 'GET', auth, 'same-origin'), env, NOW)).status).toBe(200);
        expect(calls).toEqual(['/snapshot']);
      });

      it('a PRESENT Origin is judged as before even beside same-origin: a foreign one, and the literal "null", are 403', async () => {
        const { env, calls } = fakeRooms();
        const auth = `Bearer ${await seatTicket('ABCDEF')}`;
        for (const origin of ['https://evil.example', 'null']) {
          expect((await handleMatch(bare(SNAP, 'GET', auth, 'same-origin', { origin }), env, NOW)).status, origin).toBe(403);
        }
        // and the listed Origin is still accepted with or without the header
        expect((await handleMatch(bare(SNAP, 'GET', auth, 'cross-site', { origin: ORIGIN }), env, NOW)).status).toBe(200);
        expect(calls).toEqual(['/snapshot']);
      });
    });

    it('a limited IP is 429 and no stub is called; ROOM_LIMIT is not the limiter that counts', async () => {
      const { env, calls } = fakeRooms();
      const auth = `Bearer ${await seatTicket('ABCDEF')}`;
      const refusing = { ...env, SNAP_LIMIT: { limit: async () => ({ success: false }) } } as Env;
      expect((await handleMatch(snapReq(SNAP, 'POST', auth, { tick: '1200', body: BYTES }), refusing, NOW)).status).toBe(429);
      expect((await handleMatch(snapReq(SNAP, 'GET', auth), refusing, NOW)).status).toBe(429);
      // the limiter runs before the ticket: a limited IP with no or junk credentials is 429, not 401/403
      expect((await handleMatch(snapReq(SNAP, 'GET', null), refusing, NOW)).status).toBe(429);
      expect((await handleMatch(snapReq(SNAP, 'GET', 'Bearer junk'), refusing, NOW)).status).toBe(429);
      const roomRefusing = { ...env, ROOM_LIMIT: { limit: async () => ({ success: false }) } } as Env;
      expect((await handleMatch(snapReq(SNAP, 'GET', auth), roomRefusing, NOW)).status).toBe(200);
      expect(calls).toEqual(['/snapshot']);   // only the ROOM_LIMIT-refusing GET got through
    });

    it('a ticket in the query string only is 401, and no stub is called', async () => {
      const { env, calls } = fakeRooms();
      const ticket = await seatTicket('ABCDEF');
      for (const method of ['POST', 'GET']) {
        const res = await handleMatch(snapReq(`${SNAP}?ticket=${ticket}`, method, null, { tick: '1200', ...(method === 'POST' ? { body: BYTES } : {}) }), env, NOW);
        expect(res.status).toBe(401);
      }
      expect((await handleMatch(snapReq(SNAP, 'GET', ticket), env, NOW)).status).toBe(401);   // not Bearer-prefixed
      expect(calls).toEqual([]);
    });

    it('the scheme is `Bearer` and one space, exactly: a valid seat ticket under `bearer` or `BEARER` is 401 and under two spaces is 403, and no stub is called', async () => {
      const { env, calls } = fakeRooms();
      const t = await seatTicket('ABCDEF');
      for (const method of ['POST', 'GET']) {
        const extra = { tick: '1200', ...(method === 'POST' ? { body: BYTES } : {}) };
        for (const scheme of ['bearer', 'BEARER']) expect((await handleMatch(snapReq(SNAP, method, `${scheme} ${t}`, extra), env, NOW)).status, `${method} ${scheme}`).toBe(401);
        expect((await handleMatch(snapReq(SNAP, method, `Bearer  ${t}`, extra), env, NOW)).status, `${method} two spaces`).toBe(403);
      }
      expect(calls).toEqual([]);
    });

    it('an advisor ticket, another code\'s ticket, an expired one and junk are 403, and no stub is called', async () => {
      const { env, calls } = fakeRooms();
      const bad = [
        `Bearer ${await seatTicket('ABCDEF', { role: 'advisor' })}`,
        `Bearer ${await seatTicket('ZZZZZZ')}`,
        `Bearer ${await seatTicket('ABCDEF', { exp: NOW })}`,
        'Bearer not.a.ticket',
      ];
      for (const auth of bad) {
        for (const method of ['POST', 'GET']) {
          expect((await handleMatch(snapReq(SNAP, method, auth, { tick: '1200', ...(method === 'POST' ? { body: BYTES } : {}) }), env, NOW)).status, `${method} ${auth.slice(0, 16)}`).toBe(403);
        }
      }
      expect(calls).toEqual([]);
    });

    it('a lower-case code reaches the same room, and the room is asked for the upper-case name', async () => {
      const { env, snapSeen } = fakeRooms();
      const auth = `Bearer ${await seatTicket('ABCDEF')}`;
      const res = await handleMatch(snapReq(`${ORIGIN}/api/match/abcdef/snapshot`, 'GET', auth), env, NOW);
      expect(res.status).toBe(200);
      expect(snapSeen.map((x) => x.room)).toEqual(['ABCDEF']);
    });

    it('PUT, DELETE and HEAD are 405, and no stub is called', async () => {
      const { env, calls } = fakeRooms();
      const auth = `Bearer ${await seatTicket('ABCDEF')}`;
      for (const method of ['PUT', 'DELETE', 'HEAD']) expect((await handleMatch(snapReq(SNAP, method, auth), env, NOW)).status, method).toBe(405);
      expect(calls).toEqual([]);
    });

    it('a malformed code is 400 before a room is touched', async () => {
      const { env, calls } = fakeRooms();
      expect((await handleMatch(snapReq(`${ORIGIN}/api/match/abc/snapshot`, 'GET', `Bearer ${await seatTicket('abc')}`), env, NOW)).status).toBe(400);
      expect(calls).toEqual([]);
    });
  });
});

/** GH-954 W1: the spectator's ticket exists only where the local relay put ARENA_WATCH, and only for bot matches. */
describe('POST /api/match/:code/watch (GH-954 W1)', () => {
  const botRoom = async (env: Env, joinKind = 'bot'): Promise<{ code: string; seat0: string; seat1: string }> => {
    const created = await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-a', callsign: 'A', build: 'b1', mode: 'versus', map: 'tel_marum', kind: 'bot' }), env, NOW);
    const { code, ticket: seat0 } = (await created.json()) as { code: string; ticket: string };
    const joined = await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'p-b', callsign: 'B', kind: joinKind }), env, NOW);
    const { ticket: seat1 } = (await joined.json()) as { ticket: string };
    return { code, seat0, seat1 };
  };
  const watchEnv = (): ReturnType<typeof fakeRooms> => {
    const f = fakeRooms();
    f.env.ARENA_WATCH = '1';
    return f;
  };

  it('mints a watch ticket from a seat ticket of a bot match: seat 0, player watch, the seat ticket\'s expiry, role watch', async () => {
    const { env } = watchEnv();
    const { code, seat1 } = await botRoom(env);
    const res = await handleMatch(post(`${ORIGIN}/api/match/${code}/watch`, { ticket: seat1 }), env, NOW);
    expect(res.status).toBe(200);
    const { ticket } = (await res.json()) as { ticket: string };
    expect(await verifyTicket('secret', ticket, NOW)).toEqual({ matchId: code, seat: 0, player: 'watch', exp: NOW + 6 * 3600 * 1000, role: 'watch' });
  });

  it('is 404 without ARENA_WATCH, whatever is sent, and never reaches a room', async () => {
    const { env, calls } = fakeRooms();
    const { code, seat0 } = await botRoom(env);
    const before = calls.length;
    expect(env.ARENA_WATCH).toBeUndefined();
    for (const flag of [undefined, '', '0', 'true', 'yes']) {
      env.ARENA_WATCH = flag;
      const res = await handleMatch(post(`${ORIGIN}/api/match/${code}/watch`, { ticket: seat0 }), env, NOW);
      expect(res.status, String(flag)).toBe(404);
    }
    expect((await handleMatch(new Request(`${ORIGIN}/api/match/${code}/watch`, { method: 'GET', headers: { origin: ORIGIN } }), env, NOW)).status).toBe(404);
    expect(calls.length).toBe(before);
  });

  it('is 403 when either seat is a human: a lobby with one seat, a human host, a human guest', async () => {
    const { env } = watchEnv();
    const humanGuest = await botRoom(env, 'human');
    expect((await handleMatch(post(`${ORIGIN}/api/match/${humanGuest.code}/watch`, { ticket: humanGuest.seat0 }), env, NOW)).status).toBe(403);
    const created = await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-a', callsign: 'A', build: 'b1', mode: 'versus', map: 'tel_marum', kind: 'bot' }), env, NOW);
    const lone = (await created.json()) as { code: string; ticket: string };
    expect((await handleMatch(post(`${ORIGIN}/api/match/${lone.code}/watch`, { ticket: lone.ticket }), env, NOW)).status).toBe(403);
    const humanHost = await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-a', callsign: 'A', build: 'b1', mode: 'versus', map: 'tel_marum' }), env, NOW);
    const h = (await humanHost.json()) as { code: string; ticket: string };
    await handleMatch(post(`${ORIGIN}/api/match/${h.code}/join`, { player: 'p-b', callsign: 'B', kind: 'bot' }), env, NOW);
    expect((await handleMatch(post(`${ORIGIN}/api/match/${h.code}/watch`, { ticket: h.ticket }), env, NOW)).status).toBe(403);
  });

  it('wants a seat ticket for this code: a watch or advisor ticket, another code\'s, an expired one and junk are 403', async () => {
    const { env } = watchEnv();
    const { code, seat0 } = await botRoom(env);
    const other = await botRoom(env);
    const mint = (o: object) => signTicket('secret', { matchId: code, seat: 0, player: 'x', exp: NOW + 60_000, ...o });
    const bad = [await mint({ role: 'watch' }), await mint({ role: 'advisor', scope: 'assist' }), await mint({ exp: NOW - 1 }), other.seat0, 'not.a.ticket', ''];
    for (const t of bad) expect((await handleMatch(post(`${ORIGIN}/api/match/${code}/watch`, { ticket: t }), env, NOW)).status).toBe(403);
    expect((await handleMatch(post(`${ORIGIN}/api/match/${code}/watch`, {}), env, NOW)).status).toBe(403);
    expect((await handleMatch(post(`${ORIGIN}/api/match/${code}/watch`, { ticket: seat0 }), env, NOW)).status).toBe(200);
  });

  it('keeps the Origin rule and the method rule, and a code with no room is 404', async () => {
    const { env } = watchEnv();
    const { code, seat0 } = await botRoom(env);
    expect((await handleMatch(post(`${ORIGIN}/api/match/${code}/watch`, { ticket: seat0 }, 'https://evil.example'), env, NOW)).status).toBe(403);
    expect((await handleMatch(new Request(`${ORIGIN}/api/match/${code}/watch`, { method: 'GET', headers: { origin: ORIGIN } }), env, NOW)).status).toBe(405);
    const gone = await signTicket('secret', { matchId: 'ZZZZZZ', seat: 0, player: 'x', exp: NOW + 60_000 });
    expect((await handleMatch(post(`${ORIGIN}/api/match/ZZZZZZ/watch`, { ticket: gone }), env, NOW)).status).toBe(404);
  });
});

describe('a seat\'s member comes from the cookie (GH-1075 A3 Task 3.3)', () => {
  const MS_DAY = 86_400_000;
  /** A members database with A and B (B's session is never sent), and the rooms env bound to it. */
  async function world(opts: { bind?: boolean; aAt?: number } = {}) {
    const db: D1Like = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    const a = await seedWalletMember(db, 'idA', opts.aAt ?? NOW);
    const b = await seedWalletMember(db, 'idB', NOW);
    const rooms = fakeRooms();
    const env = (opts.bind === false ? rooms.env : { ...rooms.env, ACCOUNTS: db }) as Env;
    return { ...rooms, env, a, b };
  }
  const withCookie = (url: string, body: unknown, cookie?: string) =>
    new Request(url, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9', ...(cookie === undefined ? {} : { cookie }) }, body: JSON.stringify(body) });
  /** The forged body: names B three ways. */
  const forged = (b: { memberId: string }, extra: Record<string, unknown> = {}) => ({ player: 'PUB-idB', callsign: 'X', build: 'b1', member: 'PUB-idB', memberId: b.memberId, ...extra });
  type Seen = { member: { publicId: string } | null; [k: string]: unknown };
  /** What the room request holds besides the anonymous `player` id, which legitimately echoes the body. */
  const outsidePlayer = (o: Record<string, unknown>): string => JSON.stringify({ ...o, player: undefined });

  it('GH-2045: a join that carries a kit claim is refused BEFORE the accounts database is read, cookie or no cookie', async () => {
    const w = await world();
    const { code } = (await (await handleMatch(withCookie(`${ORIGIN}/api/match`, { player: 'p1', build: 'b1', mode: 'versus', map: 'tel_marum' }), w.env, NOW)).json()) as { code: string };
    let reads = 0;
    const real = (w.env as unknown as { ACCOUNTS: D1Like }).ACCOUNTS;
    const counted: D1Like = { prepare: (sql) => { reads++; return real.prepare(sql); }, batch: (st) => real.batch(st) };
    const env = { ...w.env, ACCOUNTS: counted } as Env;
    // A live member's cookie with a crafted claim: a 400 and not one D1 read.
    expect((await handleMatch(withCookie(`${ORIGIN}/api/match/${code}/join`, { player: 'p2', tiers: { mbt_lavi: { armour: 3 } } }, w.a.cookie), env, NOW)).status).toBe(400);
    expect(reads).toBe(0);
    // Control: the same cookie with a clean body does read the accounts database (so the counter can fail).
    expect((await handleMatch(withCookie(`${ORIGIN}/api/match/${code}/join`, { player: 'p2' }, w.a.cookie), env, NOW)).status).toBe(200);
    expect(reads).toBeGreaterThan(0);
  });
  it('the_member_is_the_cookie', async () => {
    const w = await world();
    // 1. no cookie, a body naming B: a guest
    expect((await handleMatch(withCookie(`${ORIGIN}/api/match`, forged(w.b)), w.env, NOW)).status).toBe(201);
    expect((w.createBodies[0] as Seen).member).toBeNull();
    // 2. A's cookie: A, and B appears nowhere beside `player`
    expect((await handleMatch(withCookie(`${ORIGIN}/api/match`, forged(w.b), w.a.cookie), w.env, NOW)).status).toBe(201);
    const c = w.createBodies[1] as Seen;
    expect(c.member?.publicId).toBe('PUB-idA');
    expect(outsidePlayer(c)).not.toContain('idB');
    expect(outsidePlayer(c)).not.toContain('PUB-idB');
    // 3. the same two cases for a join
    const code = w.created[0];
    expect((await handleMatch(withCookie(`${ORIGIN}/api/match/${code}/join`, forged(w.b)), w.env, NOW)).status).toBe(200);
    expect((w.joinBodies[0] as Seen).member).toBeNull();
    const code2 = w.created[1];
    expect((await handleMatch(withCookie(`${ORIGIN}/api/match/${code2}/join`, forged(w.b), w.a.cookie), w.env, NOW)).status).toBe(200);
    const j = w.joinBodies[1] as Seen;
    expect(j.member?.publicId).toBe('PUB-idA');
    expect(outsidePlayer(j)).not.toContain('idB');
    expect(outsidePlayer(j)).not.toContain('PUB-idB');
  });

  it('unbound_accounts_seat_guests', async () => {
    const w = await world({ bind: false });
    const res = await handleMatch(withCookie(`${ORIGIN}/api/match`, forged(w.b), w.a.cookie), w.env, NOW);
    expect(res.status).toBe(201);
    expect((w.createBodies[0] as Seen).member).toBeNull();
  });

  it('an_expired_session_is_a_guest', async () => {
    // 181 days back: past the 180-day absolute cap
    const w = await world({ aAt: NOW - 181 * MS_DAY });
    const res = await handleMatch(withCookie(`${ORIGIN}/api/match`, forged(w.b), w.a.cookie), w.env, NOW);
    expect(res.status).toBe(201);
    expect((w.createBodies[0] as Seen).member).toBeNull();
    // 31 days back: inside the absolute cap, past the 30-day IDLE expiry: a guest, through `expires_at` alone
    const idle = await world({ aAt: NOW - 31 * MS_DAY });
    expect((await handleMatch(withCookie(`${ORIGIN}/api/match`, forged(idle.b), idle.a.cookie), idle.env, NOW)).status).toBe(201);
    expect((idle.createBodies[0] as Seen).member).toBeNull();
    // 29 days back: still a member (the control: the same world, two days younger)
    const live = await world({ aAt: NOW - 29 * MS_DAY });
    expect((await handleMatch(withCookie(`${ORIGIN}/api/match`, forged(live.b), live.a.cookie), live.env, NOW)).status).toBe(201);
    expect((live.createBodies[0] as Seen).member?.publicId).toBe('PUB-idA');
  });

  it('a_failing_accounts_database_seats_a_guest', async () => {
    const w = await world();
    const broken = { prepare: () => { throw new Error('D1 down'); }, batch: () => Promise.reject(new Error('D1 down')) } as unknown as D1Like;
    const env = { ...w.env, ACCOUNTS: broken } as Env;
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const created = await handleMatch(withCookie(`${ORIGIN}/api/match`, forged(w.b), w.a.cookie), env, NOW);
      expect(created.status).toBe(201);
      expect((w.createBodies[0] as Seen).member).toBeNull();
      const joined = await handleMatch(withCookie(`${ORIGIN}/api/match/${w.created[0]}/join`, forged(w.b), w.a.cookie), env, NOW);
      expect(joined.status).toBe(200);
      expect((w.joinBodies[0] as Seen).member).toBeNull();
      // the create's room switch read (open on a failure, GH-3004), its seat read and its room count (fail-open, as for a versus room: GH-3004 counts a sandbox room), and the join's seat read
      expect(err).toHaveBeenCalledTimes(4);
    } finally {
      err.mockRestore();
    }
  });

  it('the_answer_names_no_member', async () => {
    const w = await world();
    const res = await handleMatch(withCookie(`${ORIGIN}/api/match`, { player: 'p-host', callsign: 'A', build: 'b1' }, w.a.cookie), w.env, NOW);
    const text = await res.text();
    const { ticket } = JSON.parse(text) as { ticket: string };
    const payload = Buffer.from(ticket.split('.')[0], 'base64url').toString();
    for (const hay of [text, payload]) {
      expect(hay).not.toContain('PUB-idA');
      expect(hay).not.toContain('idA');
    }
    expect((w.createBodies[0] as Seen).member?.publicId).toBe('PUB-idA');
  });

  it('the_bot_model_reaches_the_room_for_a_bot_only', async () => {
    const w = await world();
    // Five guest rooms from one address below: past the guests' default 3 a day, now that a sandbox room is counted (GH-3004).
    Object.assign(w.env, { ROOM_DAY_GUEST_IP_CAP: '6' });
    const model = { id: 'other', name: 'MyNet v3' };
    await handleMatch(withCookie(`${ORIGIN}/api/match`, { player: 'h', build: 'b1' }), w.env, NOW);
    const room = (n: number) => w.created[n];
    const join = (n: number, body: Record<string, unknown>, cookie?: string) =>
      handleMatch(withCookie(`${ORIGIN}/api/match/${room(n)}/join`, { player: 'bot1', build: 'b1', botModel: model, ...body }, cookie), w.env, NOW);
    expect((await join(0, { kind: 'bot' })).status).toBe(200);
    expect(w.joinBodies[0].botModel).toEqual(model);
    // a human seat drops it
    await handleMatch(withCookie(`${ORIGIN}/api/match`, { player: 'h', build: 'b1' }), w.env, NOW);
    expect((await join(1, {})).status).toBe(200);
    expect('botModel' in w.joinBodies[1]).toBe(false);
    // a member seat (the cookie) drops it, whatever kind it claims
    await handleMatch(withCookie(`${ORIGIN}/api/match`, { player: 'h', build: 'b1' }), w.env, NOW);
    expect((await join(2, { kind: 'bot' }, w.a.cookie)).status).toBe(200);
    expect('botModel' in w.joinBodies[2]).toBe(false);
    // the same on create: a bot host keeps it, a human host and a member host drop it
    const mk = (body: Record<string, unknown>, cookie?: string) => handleMatch(withCookie(`${ORIGIN}/api/match`, { player: 'h', build: 'b1', botModel: model, ...body }, cookie), w.env, NOW);
    await mk({ kind: 'bot' });
    await mk({});
    await mk({ kind: 'bot' }, w.a.cookie);
    const cb = w.createBodies.slice(-3);
    expect(cb[0].botModel).toEqual(model);
    expect('botModel' in cb[1]).toBe(false);
    expect('botModel' in cb[2]).toBe(false);
    // `other` with no name is refused before any room is reached
    const before = w.calls.length;
    const bad = await handleMatch(withCookie(`${ORIGIN}/api/match`, { player: 'b', build: 'b1', kind: 'bot', botModel: { id: 'other' } }), w.env, NOW);
    expect(bad.status).toBe(400);
    expect(await bad.text()).toBe('botModel');
    expect(w.calls.length).toBe(before);
  });
});

describe('GH-2458: every /api/match 405 names its Allow, and every ticket answer says no-store', () => {
  // The router has no table (an inline regex and if-chain), so the routes are listed as literals here: a new action
  // must be added to this list, and the first case fails if the router's action regex gains one this list misses.
  const ROUTES: { name: string; path: string; allow: string; wrong: string[] }[] = [
    { name: 'create', path: '/api/match', allow: 'POST', wrong: ['GET', 'PUT', 'DELETE', 'HEAD'] },
    { name: 'join', path: '/api/match/ABCDEF/join', allow: 'POST', wrong: ['GET', 'PUT', 'DELETE', 'HEAD'] },
    { name: 'ws', path: '/api/match/ABCDEF/ws', allow: 'GET', wrong: ['POST', 'PUT', 'DELETE', 'HEAD'] },
    { name: 'advisor', path: '/api/match/ABCDEF/advisor', allow: 'POST', wrong: ['GET', 'PUT', 'DELETE', 'HEAD'] },
    { name: 'watch', path: '/api/match/ABCDEF/watch', allow: 'POST', wrong: ['GET', 'PUT', 'DELETE', 'HEAD'] },
    { name: 'snapshot', path: '/api/match/ABCDEF/snapshot', allow: 'GET, POST', wrong: ['PUT', 'DELETE', 'HEAD'] },
  ];

  it('the list covers every action the router matches', async () => {
    const src = (await import('node:fs')).readFileSync(new URL('./routes.ts', import.meta.url), 'utf8');
    expect(/\(join\|[a-z|]+\)/.exec(src)?.[0]).toBe('(join|ws|advisor|snapshot|watch)');
    expect(ROUTES.map((r) => r.name).sort()).toEqual(['advisor', 'create', 'join', 'snapshot', 'watch', 'ws']);
  });

  for (const r of ROUTES) {
    it(`${r.name}: a wrong method is 405 with Allow "${r.allow}"`, async () => {
      for (const method of r.wrong) {
        const { env } = fakeRooms();
        env.ARENA_WATCH = '1';
        const res = await handleMatch(new Request(`${ORIGIN}${r.path}`, { method, headers: { origin: ORIGIN } }), env, NOW);
        expect(res.status, `${r.name} ${method}`).toBe(405);
        expect(res.headers.get('allow'), `${r.name} ${method}`).toBe(r.allow);
        expect(await res.text()).toBe('method');
      }
    });
  }

  it('create, join, advisor and watch success answers carry cache-control no-store, bodies unchanged', async () => {
    const { env } = fakeRooms();
    env.ARENA_WATCH = '1';
    const created = await handleMatch(post(`${ORIGIN}/api/match`, { player: 'p-a', callsign: 'A', build: 'b1', mode: 'sandbox', map: 'tel_marum', kind: 'bot' }), env, NOW);
    expect(created.status).toBe(201);
    expect(created.headers.get('cache-control'), 'create').toBe('no-store');
    const { code, ticket: seat0 } = (await created.json()) as { code: string; ticket: string };
    const joined = await handleMatch(post(`${ORIGIN}/api/match/${code}/join`, { player: 'p-b', callsign: 'B', kind: 'bot' }), env, NOW);
    expect(joined.status).toBe(200);
    expect(joined.headers.get('cache-control'), 'join').toBe('no-store');
    expect(Object.keys(await joined.json() as object).sort()).toEqual(['code', 'seat', 'ticket']);
    const advisor = await handleMatch(post(`${ORIGIN}/api/match/${code}/advisor`, { ticket: seat0, scope: 'assist' }), env, NOW);
    expect(advisor.status).toBe(200);
    expect(advisor.headers.get('cache-control'), 'advisor').toBe('no-store');
    expect(Object.keys(await advisor.json() as object)).toEqual(['ticket']);
    const watch = await handleMatch(post(`${ORIGIN}/api/match/${code}/watch`, { ticket: seat0 }), env, NOW);
    expect(watch.status).toBe(200);
    expect(watch.headers.get('cache-control'), 'watch').toBe('no-store');
    expect(Object.keys(await watch.json() as object)).toEqual(['ticket']);
  });
});

describe('GH-687 slice 1: the internal create-public path', () => {
  it('create-public is refused from outside: every public shape of it is a 404 and no room stub is asked', async () => {
    const { env, calls } = fakeRooms();
    const publicBody = { code: 'ABCDEF', matchId: 'ABCDEF', inst: '0123456789abcdef0123456789abcdef', offerId: 'o1', map: 'tel_marum', matchup: 'mirror', build: 'b1', seats: [] };
    for (const url of [`${ORIGIN}/api/match/ABCDEF/create-public`, `${ORIGIN}/api/match/abcdef/create-public`, `${ORIGIN}/api/match/create-public`, `${ORIGIN}/api/match/ABCDEF/create-public/`]) {
      const res = await handleMatch(post(url, publicBody), env, NOW);
      expect([url, res.status]).toEqual([url, 404]);
      const get = await handleMatch(new Request(url, { headers: { origin: ORIGIN, 'cf-connecting-ip': '203.0.113.9' } }), env, NOW);
      expect([url, get.status]).toEqual([url, 404]);
    }
    expect(calls).toEqual([]);
  });
  // Mutation: add `create-public` to the action alternation in handleMatch's path rule: the POST answers 405 and the GET reaches the
  // room's /ws, so the status and the empty `calls` both go red.
});

describe('GH-2469: the 405 guard, the session cookie on create and join, and what each route costs the accounts database', () => {
  it('every 405 in routes.ts is notAllowed\'s: the file has exactly one `status: 405`, inside notAllowed, so a bare one with no Allow cannot come back', async () => {
    const src = (await import('node:fs')).readFileSync(new URL('./routes.ts', import.meta.url), 'utf8');
    const hits = [...src.matchAll(/status\s*:\s*405\b/g)].map((h) => h.index);
    expect(hits).toHaveLength(1);
    const open = src.indexOf('function notAllowed(');
    const close = src.indexOf('\n}', open);
    expect(open).toBeGreaterThan(-1);
    expect(hits[0]).toBeGreaterThan(open);
    expect(hits[0]).toBeLessThan(close);
  });
  // Mutation: in the join branch, `return notAllowed('POST')` -> `return new Response('method', { status: 405, headers: { allow: 'POST' } })`.
  // Every request answers the same, so only this guard goes red (2 hits, not 1).

  const MS_DAY = 86_400_000;
  /** A member whose session was last seen YESTERDAY, so today's first read renews it and the route must hand the renewed cookie on. The
   *  accounts database is metered from here on (the seed is not counted); the rooms are `fakeRooms`, or a relay that fails every create. */
  async function world(opts: { relay?: 'ok' | 'fail' } = {}) {
    const db = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    const a = await seedWalletMember(db, 'idA', NOW - MS_DAY);
    const meter = newMeter();
    const rooms = fakeRooms();
    const env = { ...rooms.env, ACCOUNTS: metered(db, meter), ARENA_WATCH: '1' } as Env;
    if (opts.relay === 'fail') Object.assign(env, { ROOMS: { idFromName: (n: string) => n, get: () => ({ fetch: async () => new Response('', { status: 500 }) }) } });
    return { env, a, meter, db, reset: () => Object.assign(meter, newMeter()) };
  }
  const send = (path: string, body: unknown, cookie?: string) =>
    new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9', ...(cookie === undefined ? {} : { cookie }) }, body: JSON.stringify(body) });
  const versus = { player: 'p1', callsign: 'A', build: 'b1', mode: 'versus', map: 'tel_marum', kind: 'bot' };
  /** The renewed cookie, spelled out: the token the member holds, the attributes, and 30 days of idle life from NOW. */
  const renewed = (cookie: string): string => `__Host-rl_session=${cookie.slice(cookie.indexOf('=') + 1)}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`;

  it('create hands the renewed session cookie on, with the ticket', async () => {
    const w = await world();
    const res = await handleMatch(send('/api/match', versus, w.a.cookie), w.env, NOW);
    expect(res.status).toBe(201);
    expect(res.headers.get('set-cookie')).toBe(renewed(w.a.cookie));
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('join hands the renewed session cookie on, with the ticket', async () => {
    const w = await world();
    const { code } = (await (await handleMatch(send('/api/match', versus), w.env, NOW)).json()) as { code: string };
    const res = await handleMatch(send(`/api/match/${code}/join`, { player: 'p2', kind: 'bot' }, w.a.cookie), w.env, NOW);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBe(renewed(w.a.cookie));
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
  // Mutations: `ticketHeaders` returns `{ ...NO_STORE }` only: both cases go red; join passes `ticketHeaders(null)`: the join case goes red.

  // The D1 bill, in the worst case each route has: a versus room (every counter bumped), a member's cookie, and that cookie last seen
  // yesterday (so the session is renewed, a batch of two). `n` counts a statement of a batch each, `calls` counts a batch once (the
  // platform's own count; test-d1-meter.ts). Counted by hand from the code, then measured:
  //   session read 1, renewal batch 2 (one call), member read 1, record read 1   -> the cookie: n 5, calls 4
  //   the room switch's read 1, the day's pre-read 1 (GH-3004)                   -> n 2, calls 2
  //   address bump 1, member bump 1, total bump 1 (GH-3004)                      -> the room budget: n 3, calls 3
  //   address give-back 1, member give-back 1, total give-back 1                -> a refund: n 3, calls 3
  it('create costs n 10 / calls 9 when the room is made, and n 13 / calls 12 when the relay fails and the place is given back', async () => {
    const ok = await world();
    expect((await handleMatch(send('/api/match', versus, ok.a.cookie), ok.env, NOW)).status).toBe(201);
    expect({ n: ok.meter.n, calls: ok.meter.calls, over: ok.meter.over }).toEqual({ n: 10, calls: 9, over: 0 });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const bad = await world({ relay: 'fail' });
    expect((await handleMatch(send('/api/match', versus, bad.a.cookie), bad.env, NOW)).status).toBe(502);
    spy.mockRestore();
    expect({ n: bad.meter.n, calls: bad.meter.calls, over: bad.meter.over }).toEqual({ n: 13, calls: 12, over: 0 });
    // The refund gave back all three counters: nothing is left counted.
    expect(bad.db.raw.prepare('SELECT scope, n FROM rate_day ORDER BY scope').all()).toEqual([{ scope: 'rooms', n: 0 }, { scope: 'rooms-ip', n: 0 }, { scope: 'rooms-member', n: 0 }]);
  });

  it('join costs n 5 / calls 4: the cookie and nothing else', async () => {
    const w = await world();
    const { code } = (await (await handleMatch(send('/api/match', versus), w.env, NOW)).json()) as { code: string };
    w.reset();
    expect((await handleMatch(send(`/api/match/${code}/join`, { player: 'p2', kind: 'bot' }, w.a.cookie), w.env, NOW)).status).toBe(200);
    expect({ n: w.meter.n, calls: w.meter.calls, over: w.meter.over }).toEqual({ n: 5, calls: 4, over: 0 });
  });

  it('advisor and watch cost nothing: not one D1 query, with a member\'s cookie sent and the accounts database bound', async () => {
    const w = await world();
    const created = (await (await handleMatch(send('/api/match', versus), w.env, NOW)).json()) as { code: string; ticket: string };
    expect((await handleMatch(send(`/api/match/${created.code}/join`, { player: 'p2', kind: 'bot' }), w.env, NOW)).status).toBe(200);
    w.reset();
    expect((await handleMatch(send(`/api/match/${created.code}/advisor`, { ticket: created.ticket, scope: 'assist' }, w.a.cookie), w.env, NOW)).status).toBe(200);
    expect({ n: w.meter.n, calls: w.meter.calls }).toEqual({ n: 0, calls: 0 });
    expect((await handleMatch(send(`/api/match/${created.code}/watch`, { ticket: created.ticket }, w.a.cookie), w.env, NOW)).status).toBe(200);
    expect({ n: w.meter.n, calls: w.meter.calls }).toEqual({ n: 0, calls: 0 });
  });
  // Mutations, each watched red: a second `await seatMemberOf(req, env, now);` in create and in join, one in advisorTicket and one
  // in watchTicket; `refundRoom` deleted from the relay-error path; either counter's give-back doubled or dropped in `refundRoom`.
});
