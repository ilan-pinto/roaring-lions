/**
 * GH-1797 (R4-F1): a seat ticket names the room INSTANCE, not only the room code.
 *
 * Before this, `matchId` was the room code and the room's only ticket check was `ticket.matchId === st.matchId`. A code can
 * be live in two namespaces at once while the relay split's `ROOMS_NEW=0` lever is thrown (create probes only the
 * namespace in use), and a code is reminted after a purge inside a ticket's 6 hours; either way a ticket for one room
 * seated its holder in the other. The Worker now mints a random instance id at `/create`, the room keeps it in its meta,
 * and every ticket for that room (seat, advisor, watch) carries it.
 *
 * The scenario below is the cross-namespace one, driven through the real routes and two namespaces of real `MatchRoom`s.
 * Its falsification (each run, red, restored): `ticketNamesRoom` put back to the old code-only check, `t.matchId === room.matchId`,
 * turns the cross-namespace seat red (`expected [ 'lobby' ] to deeply equal [ 'error' ]`: the intruder is seated), the snapshot
 * refusal (`expected 204 to be 403`) and the pure rule (`expected true to be false`). Three more one-line mutations, one each:
 * `legacyMeta` forgetting `inst` turns the wake test red; `mayReplay` back to the code-only check turns the ended-room test red;
 * the watch ticket not copying `inst` turns the watch test red.
 */
import { describe, it, expect, vi } from 'vitest';
import type { Seat } from '@lions/net';
import type { Env } from '../d1';
import { FakeState, openSocket, type FakeSocket } from './fake-do';
import { MatchRoom } from './match-room';
import { handleMatch } from './routes';
import { isInst, mintInst, signTicket, ticketNamesRoom, verifyTicket } from './ticket';

const forced = vi.hoisted(() => ({ code: 'ABCDEF' }));
vi.mock('./code', async (orig) => ({ ...(await orig<typeof import('./code')>()), mintCode: () => forced.code }));

const NOW = Date.now();
const ORIGIN = 'https://roaring-lions.pint12.workers.dev';
const SECRET = 'inst-test-secret';
const BUILD = 'b1';
const CODE = 'ABCDEF';

/** A namespace of real rooms, one per name, each over its own fake storage. */
function namespace(): { idFromName(n: string): string; get(id: unknown): { fetch(req: Request): Promise<Response> }; room(name: string): MatchRoom } {
  const rooms = new Map<string, MatchRoom>();
  const roomOf = (name: string): MatchRoom => {
    let r = rooms.get(name);
    if (r === undefined) { r = new MatchRoom(new FakeState(), { DB: {}, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET } as unknown as Env); rooms.set(name, r); }
    return r;
  };
  return { idFromName: (n) => n, get: (id) => ({ fetch: (req) => roomOf(id as string).fetch(req) }), room: roomOf };
}

const post = (path: string, body: unknown): Request =>
  new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(body) });

interface Made { code: string; seat: Seat; ticket: string }
async function create(env: Env, player: string): Promise<Made> {
  const res = await handleMatch(post('/api/match', { player, callsign: player, build: BUILD, mode: 'versus', map: 'tel_marum' }), env, NOW);
  expect(res.status).toBe(201);
  return (await res.json()) as Made;
}
async function join(env: Env, code: string, player: string): Promise<Made> {
  const res = await handleMatch(post(`/api/match/${code}/join`, { player, callsign: player, build: BUILD }), env, NOW);
  expect(res.status).toBe(200);
  return (await res.json()) as Made;
}
async function hello(room: MatchRoom, ticket: string): Promise<FakeSocket> {
  const ws = openSocket(room);
  await room.webSocketMessage(ws.asSocket(), JSON.stringify({ t: 'hello', ticket, build: BUILD }));
  return ws;
}
const kinds = (ws: FakeSocket): string[] => ws.messages().map((m) => (m as { t: string }).t);

describe('GH-1797: a ticket names the room instance', () => {
  it('a ticket minted for a code in the legacy namespace does not seat its holder in the relay room with that code', async () => {
    const relay = namespace();
    const legacy = namespace();
    const env = { DB: {}, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET, ROOMS: relay, ROOMS_LEGACY: legacy } as unknown as Env;
    forced.code = CODE;
    // The victim pair: a room in the relay (the cut's namespace), host and guest seated.
    const host = await create(env, 'p-victim-host');
    const guest = await join(env, host.code, 'p-victim-guest');
    const hostSocket = await hello(relay.room(CODE), host.ticket);
    await hello(relay.room(CODE), guest.ticket);
    expect(kinds(hostSocket)).toContain('lobby');
    // The lever is thrown: a create now lands in the legacy namespace, which has no room with this code, so it is accepted.
    const thrown = { ...env, ROOMS_NEW: '0' } as Env;
    const attacker = await create(thrown, 'p-attacker');
    expect(attacker.code).toBe(CODE);
    expect(legacy.room(CODE)).toBeDefined();
    // The lever is released (or the cut is re-merged): the attacker's legacy ticket goes to the relay's room of that code.
    const intruder = await hello(relay.room(CODE), attacker.ticket);
    expect(kinds(intruder)).toEqual(['error']);
    expect(intruder.closed?.code).toBe(4001);
    expect(hostSocket.closed).toBeNull();   // the victim's socket was not replaced
  });

  it('the same room still takes its own tickets, host and guest, through the whole create and join', async () => {
    const relay = namespace();
    const env = { DB: {}, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET, ROOMS: relay } as unknown as Env;
    forced.code = 'GHJKLM';
    const host = await create(env, 'p-a');
    const guest = await join(env, host.code, 'p-b');
    const t0 = await verifyTicket(SECRET, host.ticket, NOW);
    const t1 = await verifyTicket(SECRET, guest.ticket, NOW);
    expect(isInst(t0?.inst)).toBe(true);
    expect(t1?.inst).toBe(t0?.inst);   // the room named its instance to the join route
    const ws0 = await hello(relay.room('GHJKLM'), host.ticket);
    const ws1 = await hello(relay.room('GHJKLM'), guest.ticket);
    expect(kinds(ws0)).toContain('lobby');
    expect(kinds(ws1)).toContain('lobby');
  });

  it('a snapshot request with a ticket for another instance of the code is refused by the room', async () => {
    const relay = namespace();
    const legacy = namespace();
    const env = { DB: {}, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET, ROOMS: relay, ROOMS_LEGACY: legacy } as unknown as Env;
    forced.code = 'NPQRST';
    const victim = await create(env, 'p-victim');
    const attacker = await create({ ...env, ROOMS_NEW: '0' } as Env, 'p-attacker');
    const own = await relay.room('NPQRST').fetch(new Request('https://room/snapshot', { method: 'GET', headers: { authorization: `Bearer ${victim.ticket}` } }));
    expect(own.status).not.toBe(403);   // the victim's own ticket passes the ticket check (there is simply no snapshot yet)
    const other = await relay.room('NPQRST').fetch(new Request('https://room/snapshot', { method: 'GET', headers: { authorization: `Bearer ${attacker.ticket}` } }));
    expect(other.status).toBe(403);
  });

  it('a room created before the field (no instance in its meta) still seats its own pre-field tickets, and joins hand out none', async () => {
    const relay = namespace();
    const env = { DB: {}, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET, ROOMS: relay } as unknown as Env;
    forced.code = 'BCDFGH';
    // The room as a pre-deploy Worker made it: `/create` with no `inst`, and the host's ticket signed with none.
    const made = await relay.room('BCDFGH').fetch(new Request('https://room/create', { method: 'POST', body: JSON.stringify({ code: 'BCDFGH', matchId: 'BCDFGH', map: 'tel_marum', build: BUILD, player: 'p-old-host', callsign: 'Old', mode: 'versus' }) }));
    expect(made.status).toBe(200);
    const hostTicket = await signTicket(SECRET, { matchId: 'BCDFGH', seat: 0, player: 'p-old-host', exp: NOW + 3_600_000 });
    const guest = await join(env, 'BCDFGH', 'p-old-guest');
    expect((await verifyTicket(SECRET, guest.ticket, NOW))?.inst).toBeUndefined();
    expect(kinds(await hello(relay.room('BCDFGH'), hostTicket))).toContain('lobby');
    expect(kinds(await hello(relay.room('BCDFGH'), guest.ticket))).toContain('lobby');
    // And a ticket that names an instance does not seat in it.
    const withInst = await signTicket(SECRET, { matchId: 'BCDFGH', seat: 0, player: 'p-x', exp: NOW + 3_600_000, inst: mintInst() });
    expect(kinds(await hello(relay.room('BCDFGH'), withInst))).toEqual(['error']);
  });
  it('advisor and watch tickets carry the seat ticket\'s instance', async () => {
    const relay = namespace();
    const env = { DB: {}, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET, ARENA_WATCH: '1', ROOMS: relay } as unknown as Env;
    forced.code = 'UVWXYZ';
    const host = await create(env, 'p-a');
    const seat = await verifyTicket(SECRET, host.ticket, NOW);
    const adv = await handleMatch(post(`/api/match/${host.code}/advisor`, { ticket: host.ticket, scope: 'advise' }), env, NOW);
    expect(adv.status).toBe(200);
    const advTicket = await verifyTicket(SECRET, ((await adv.json()) as { ticket: string }).ticket, NOW);
    expect(advTicket).toMatchObject({ role: 'advisor', inst: seat?.inst });
  });

  it('a watch ticket carries the seat ticket\'s instance', async () => {
    const relay = namespace();
    const env = { DB: {}, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET, ARENA_WATCH: '1', ROOMS: relay } as unknown as Env;
    forced.code = 'CDFGHJ';
    const made = await handleMatch(post('/api/match', { player: 'p-bot-a', callsign: 'A', build: BUILD, mode: 'versus', map: 'tel_marum', kind: 'bot' }), env, NOW);
    const host = (await made.json()) as Made;
    const joined = await handleMatch(post(`/api/match/${host.code}/join`, { player: 'p-bot-b', callsign: 'B', build: BUILD, kind: 'bot' }), env, NOW);
    expect(joined.status).toBe(200);
    const watch = await handleMatch(post(`/api/match/${host.code}/watch`, { ticket: host.ticket }), env, NOW);
    expect(watch.status).toBe(200);
    const seat = await verifyTicket(SECRET, host.ticket, NOW);
    const spectator = await verifyTicket(SECRET, ((await watch.json()) as { ticket: string }).ticket, NOW);
    expect(isInst(seat?.inst)).toBe(true);
    expect(spectator).toMatchObject({ role: 'watch', inst: seat?.inst });
  });

  it('the instance survives a wake: a room rebuilt over its own storage still takes its own tickets and refuses ones without or with another', async () => {
    const state = new FakeState();
    const env = { DB: {}, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET } as unknown as Env;
    const inst = mintInst();
    const first = new MatchRoom(state, env);
    const made = await first.fetch(new Request('https://room/create', { method: 'POST', body: JSON.stringify({ code: CODE, matchId: CODE, inst, map: 'tel_marum', build: BUILD, player: 'p-host', callsign: 'Host', mode: 'versus' }) }));
    expect(made.status).toBe(200);
    const woke = new MatchRoom(state, env);   // the runtime's hibernation wake: a new object over the same storage
    const own = await signTicket(SECRET, { matchId: CODE, inst, seat: 0, player: 'p-host', exp: NOW + 3_600_000 });
    const bare = await signTicket(SECRET, { matchId: CODE, seat: 0, player: 'p-x', exp: NOW + 3_600_000 });
    const other = await signTicket(SECRET, { matchId: CODE, inst: mintInst(), seat: 0, player: 'p-y', exp: NOW + 3_600_000 });
    expect(kinds(await hello(woke, own))).toContain('lobby');
    expect(kinds(await hello(woke, bare))).toEqual(['error']);
    expect(kinds(await hello(woke, other))).toEqual(['error']);
    const joined = await woke.fetch(new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player: 'p-guest', callsign: 'Gu', build: BUILD }) }));
    expect(await joined.json()).toMatchObject({ seat: 1, inst });   // /join after the wake still names the instance
  });

  it('an ended room hands its log to a seat ticket of its own instance and not to another instance of the code', async () => {
    const state = new FakeState();
    const env = { DB: {}, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET } as unknown as Env;
    const inst = mintInst();
    const room = new MatchRoom(state, env);
    await room.fetch(new Request('https://room/create', { method: 'POST', body: JSON.stringify({ code: CODE, matchId: CODE, inst, map: 'tel_marum', build: BUILD, player: 'p-host', callsign: 'Host', mode: 'versus' }) }));
    await room.fetch(new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player: 'p-guest', callsign: 'Gu', build: BUILD }) }));
    const t0 = await signTicket(SECRET, { matchId: CODE, inst, seat: 0, player: 'p-host', exp: NOW + 3_600_000 });
    const t1 = await signTicket(SECRET, { matchId: CODE, inst, seat: 1, player: 'p-guest', exp: NOW + 3_600_000 });
    const ws0 = await hello(room, t0);
    const ws1 = await hello(room, t1);
    for (const ws of [ws0, ws1]) await room.webSocketMessage(ws.asSocket(), JSON.stringify({ t: 'ready' }));
    await room.webSocketMessage(ws1.asSocket(), JSON.stringify({ t: 'surrender' }));
    const intruderTicket = await signTicket(SECRET, { matchId: CODE, inst: mintInst(), seat: 0, player: 'p-z', exp: NOW + 3_600_000 });
    const mine = kinds(await hello(room, t0));
    const theirs = kinds(await hello(room, intruderTicket));
    expect(mine).toContain('log');          // the seat of this room is given the log first
    expect(mine.at(-1)).toBe('ended');
    expect(theirs).toEqual(['ended']);      // another instance of the code hears the ending alone
  });

  it('a room made before the field (no instance) takes only tickets that carry none, and a room with one takes only its own', () => {
    const inst = mintInst();
    expect(ticketNamesRoom({ matchId: CODE }, { matchId: CODE })).toBe(true);
    expect(ticketNamesRoom({ matchId: CODE, inst }, { matchId: CODE })).toBe(false);
    expect(ticketNamesRoom({ matchId: CODE }, { matchId: CODE, inst })).toBe(false);
    expect(ticketNamesRoom({ matchId: CODE, inst }, { matchId: CODE, inst })).toBe(true);
    expect(ticketNamesRoom({ matchId: CODE, inst: mintInst() }, { matchId: CODE, inst })).toBe(false);
    expect(ticketNamesRoom({ matchId: 'OTHER1', inst }, { matchId: CODE, inst })).toBe(false);
  });

  it('an instance id is 32 random hex characters, and a signed ticket with a malformed one is refused', async () => {
    const a = mintInst();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(mintInst()).not.toBe(a);
    const sign = (inst: unknown): Promise<string> => signTicket(SECRET, { matchId: CODE, seat: 0, player: 'p', exp: NOW + 60_000, inst } as never);
    expect(await verifyTicket(SECRET, await sign(a), NOW)).toMatchObject({ inst: a });
    expect(await verifyTicket(SECRET, await sign('short'), NOW)).toBeNull();
    expect(await verifyTicket(SECRET, await sign(7), NOW)).toBeNull();
    expect(await verifyTicket(SECRET, await sign(undefined), NOW)).toMatchObject({ matchId: CODE });   // none is a pre-field ticket
  });
});
