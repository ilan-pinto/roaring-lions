/**
 * GH-3050 (GH-1383 slice 3), T3c: the room's side of a doctrine pick, over the fake Durable Object runtime. The lead's four rules:
 *   1. only in a KDF-v-Sarim room with a camp;   2. every player must pick;
 *   3. the room picks for a computer player;     4. a wrong pick is refused (never cleaned).
 * The gate ships SHUT (`DOCTRINES_OPEN`), so the first group runs a stock room and shows that nothing moves; the rest run a room
 * built with `doctrinesOpen: true`, the option a test (or the local relay) uses where a deployed room uses the constant.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOCTRINE_IDS, DOCTRINES_OPEN, OVER_CLOSE_MS, botDoctrine, isDoctrineId, type MatchConfig, type Seat, type ServerMsg } from '@lions/net';
import type { Env } from '../d1';
import { FakeState, deliverAlarm, openSocket, type FakeSocket } from './fake-do';
import { ACCOUNTS_MIGRATIONS, seedWalletMember } from '../account/test-kit';
import { openTestD1 } from '../test-d1';
import { MatchRoom, TICK_MS } from './match-room';
import { signTicket } from './ticket';

const NOW = 1_790_000_000_000;
const SECRET = 'room-test-secret';
const CODE = 'ABCDEF';
const BUILD = 'b1';
const SEED = 424242;
/** The chat switch reads one D1 row at a lobby; an empty one is "open", so the room logs nothing. */
const DB = { prepare: () => ({ first: async () => null, bind() { return this; }, run: async () => ({}), all: async () => ({ results: [] }) }) };
const env = { DB, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET } as unknown as Env;
const YIELD = { inflateYield: (): Promise<void> => Promise.resolve() };

const ticket = (seat: Seat): Promise<string> => signTicket(SECRET, { matchId: CODE, seat, player: seat === 0 ? 'p-host' : 'p-guest', exp: NOW + 3600 * 1000 });
const msgs = (ws: FakeSocket): ServerMsg[] => ws.messages() as ServerMsg[];
const ofType = <T extends ServerMsg['t']>(ws: FakeSocket, t: T): Extract<ServerMsg, { t: T }>[] => msgs(ws).filter((m): m is Extract<ServerMsg, { t: T }> => m.t === t);
const errors = (ws: FakeSocket): string[] => ofType(ws, 'error').map((m) => m.code);
const say = (room: MatchRoom, ws: FakeSocket, msg: unknown): Promise<void> => room.webSocketMessage(ws.asSocket(), JSON.stringify(msg));
async function hello(room: MatchRoom, seat: Seat): Promise<FakeSocket> {
  const ws = openSocket(room);
  await say(room, ws, { t: 'hello', ticket: await ticket(seat), build: BUILD });
  return ws;
}
const post = (path: string, body: unknown): Request => new Request(`https://room${path}`, { method: 'POST', body: JSON.stringify(body) });
const createBody = (extra: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ code: CODE, matchId: CODE, mode: 'versus', map: 'tel_marum', matchup: 'kdf', build: BUILD, player: 'p-host', callsign: 'Host', ...extra });
const joinBody = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ player: 'p-guest', callsign: 'Guest', ...extra });

interface Opts { open?: boolean; state?: FakeState; create?: Record<string, unknown>; join?: Record<string, unknown> | null; accounts?: ReturnType<typeof openTestD1> }
/** A room created (and, unless `join: null`, joined) through the routes the Worker uses. The host is KDF, the guest Sarim. */
async function lobby(o: Opts = {}): Promise<{ state: FakeState; room: MatchRoom; created: Response; joined: Response | null }> {
  const state = o.state ?? new FakeState();
  const room = new MatchRoom(state, o.accounts ? ({ ...env, ACCOUNTS: o.accounts } as unknown as Env) : env, { ...YIELD, seed: () => SEED, ...(o.open ? { doctrinesOpen: true } : {}) });
  const created = await room.fetch(post('/create', createBody(o.create)));
  const joined = o.join === null || created.status !== 200 ? null : await room.fetch(post('/join', joinBody(o.join)));
  return { state, room, created, joined };
}
/** Both seats said hello; nothing else. */
async function seated(o: Opts = {}) {
  const r = await lobby(o);
  expect(r.created.status).toBe(200);
  expect(r.joined?.status).toBe(200);
  return { ...r, ws0: await hello(r.room, 0), ws1: await hello(r.room, 1) };
}
const seatsOf = (ws: FakeSocket): { seat: Seat; ready: boolean; doctrine?: string }[] => ofType(ws, 'lobby').at(-1)?.seats ?? [];
const startOf = (ws: FakeSocket): MatchConfig | undefined => ofType(ws, 'start')[0]?.config;

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('GH-3050: switched off (the build as it ships)', () => {
  it('the constant is false, and a stock room reads it', async () => {
    expect(DOCTRINES_OPEN).toBe(false);
    const { room, created } = await lobby({ create: { doctrine: 'kdf_armour' } });
    expect(created.status).toBe(400);
    expect(await created.text()).toBe('doctrine not offered');
    expect(room).toBeDefined();
  });

  it('a pick on /create or on a join is refused, and a refused join leaves the seat free', async () => {
    const { room, created } = await lobby({ join: null });
    expect(created.status).toBe(200);
    const refused = await room.fetch(post('/join', joinBody({ doctrine: 'sarim_raid' })));
    expect(refused.status).toBe(400);
    expect((await room.fetch(post('/join', joinBody()))).status).toBe(200);
  });

  it('a lobby `doctrine` message is an error and changes nothing; Ready needs no pick; the minted config has no `doctrine` key at all', async () => {
    const { room, ws0, ws1 } = await seated();
    await say(room, ws0, { t: 'doctrine', id: 'kdf_armour' });
    // exactly what a build without this feature answered: the message is not one the room knows
    expect(errors(ws0)).toEqual(['bad_message']);
    expect(seatsOf(ws0).every((s) => s.doctrine === undefined)).toBe(true);
    await say(room, ws0, { t: 'ready' });
    await say(room, ws1, { t: 'ready' });
    const config = startOf(ws0);
    expect(config).toBeDefined();
    for (const seat of config?.seats ?? []) expect(Object.hasOwn(seat, 'doctrine')).toBe(false);
    expect(JSON.stringify(config)).not.toContain('doctrine');
  });
});

describe('GH-3050 T3c: the claim at /create and at a join (rule 4: refused, never cleaned)', () => {
  it('a valid pick is stored and shown in the lobby, for the host and for the guest', async () => {
    const { ws0, ws1 } = await seated({ open: true, create: { doctrine: 'kdf_armour' }, join: { doctrine: 'sarim_raid' } });
    for (const ws of [ws0, ws1]) expect(seatsOf(ws).map((s) => s.doctrine)).toEqual(['kdf_armour', 'sarim_raid']);
  });

  it("refuses the other faction's id, an unknown id, a number, null, an empty string, an array (a second pick) and an object, each with a 400 and no room", async () => {
    for (const bad of ['sarim_raid', 'kdf_nonexistent', 7, null, '', ['kdf_armour', 'kdf_urban'], { id: 'kdf_armour' }, '__proto__', true]) {
      const { created, room } = await lobby({ open: true, create: { doctrine: bad }, join: null });
      expect(created.status, JSON.stringify(bad)).toBe(400);
      // no room was made: the same object can still be created with a good body
      expect((await room.fetch(post('/create', createBody()))).status, `${JSON.stringify(bad)} then a clean create`).toBe(200);
    }
  });

  it('refuses a bad pick on a join, before the seat is taken', async () => {
    for (const bad of ['kdf_armour', 'sarim_nonexistent', 3, null, ['sarim_raid']]) {
      const { room, created } = await lobby({ open: true, join: null });
      expect(created.status).toBe(200);
      const refused = await room.fetch(post('/join', joinBody({ doctrine: bad })));
      expect(refused.status, JSON.stringify(bad)).toBe(400);
      expect((await room.fetch(post('/join', joinBody({ doctrine: 'sarim_standoff' })))).status, 'the seat is still free').toBe(200);
    }
  });

  it('refuses a pick in a mirror room and a win-mode room (rule 1: a room with a camp only)', async () => {
    expect((await lobby({ open: true, create: { matchup: 'mirror', doctrine: 'kdf_armour' }, join: null })).created.status).toBe(400);
    expect((await lobby({ open: true, create: { map: 'wadi_tarfan', winMode: 'points', doctrine: 'kdf_armour' }, join: null })).created.status).toBe(400);
    // the same rooms without the pick are made: the refusal is the pick
    expect((await lobby({ open: true, create: { matchup: 'mirror' }, join: null })).created.status).toBe(200);
  });

  it('refuses a pick for a computer seat: the room picks for it (rule 3)', async () => {
    expect((await lobby({ open: true, create: { kind: 'bot', doctrine: 'kdf_armour' }, join: null })).created.status).toBe(400);
    const { room } = await lobby({ open: true, join: null });
    expect((await room.fetch(post('/join', joinBody({ kind: 'bot', doctrine: 'sarim_raid' })))).status).toBe(400);
  });
});

describe('GH-3050 T3c: the lobby message, Ready, and the mint (rules 2 and 4)', () => {
  it('a valid pick is stored, told to both seats, and an invalid one is an error to its sender alone, with nothing stored', async () => {
    const { room, ws0, ws1 } = await seated({ open: true });
    await say(room, ws0, { t: 'doctrine', id: 'kdf_urban' });
    expect(seatsOf(ws1).map((s) => s.doctrine)).toEqual(['kdf_urban', undefined]);
    for (const bad of ['sarim_raid', 'kdf_nonexistent', 'KDF_URBAN']) await say(room, ws0, { t: 'doctrine', id: bad });
    expect(errors(ws0)).toEqual(['bad_doctrine', 'bad_doctrine', 'bad_doctrine']);
    expect(errors(ws1)).toEqual([]);
    expect(seatsOf(ws0).map((s) => s.doctrine)).toEqual(['kdf_urban', undefined]);
    // a malformed message (not a string) is the room's ordinary bad_message, and changes nothing either
    await say(room, ws0, { t: 'doctrine', id: 7 });
    expect(errors(ws0).at(-1)).toBe('bad_message');
    expect(seatsOf(ws0).map((s) => s.doctrine)).toEqual(['kdf_urban', undefined]);
  });

  it('a pick may be changed before Ready (any number of times); the last valid one is the match\'s, a refused one changes nothing', async () => {
    const { room, ws0, ws1 } = await seated({ open: true });
    await say(room, ws0, { t: 'doctrine', id: 'kdf_urban' });
    await say(room, ws0, { t: 'doctrine', id: 'kdf_airmobile' });
    await say(room, ws0, { t: 'doctrine', id: 'sarim_raid' });   // the other faction's: refused, the last valid pick stands
    expect(errors(ws0)).toEqual(['bad_doctrine']);
    expect(seatsOf(ws1).map((s) => s.doctrine)).toEqual(['kdf_airmobile', undefined]);
    await say(room, ws1, { t: 'doctrine', id: 'sarim_militia' });
    await say(room, ws0, { t: 'ready' });
    await say(room, ws1, { t: 'ready' });
    expect(startOf(ws1)?.seats.map((s) => s.doctrine)).toEqual(['kdf_airmobile', 'sarim_militia']);
  });

  it('Ready without a pick is refused to that seat while the gate is open, and a pick then lets it through (rule 2)', async () => {
    const { room, ws0, ws1 } = await seated({ open: true });
    await say(room, ws0, { t: 'ready' });
    expect(errors(ws0)).toEqual(['bad_doctrine']);
    expect(seatsOf(ws0).map((s) => s.ready)).toEqual([false, false]);
    await say(room, ws1, { t: 'doctrine', id: 'sarim_raid' });
    await say(room, ws1, { t: 'ready' });
    expect(seatsOf(ws1).map((s) => s.ready)).toEqual([false, true]);
    expect(startOf(ws0)).toBeUndefined();
    await say(room, ws0, { t: 'doctrine', id: 'kdf_armour' });
    await say(room, ws0, { t: 'ready' });
    expect(startOf(ws0)).toBeDefined();
  });

  it('a pick after that seat is Ready is refused and the committed one stands (rule 4); after the start it is refused as not running', async () => {
    const { room, ws0, ws1 } = await seated({ open: true, create: { doctrine: 'kdf_armour' }, join: { doctrine: 'sarim_raid' } });
    await say(room, ws0, { t: 'ready' });
    await say(room, ws0, { t: 'doctrine', id: 'kdf_urban' });
    expect(errors(ws0)).toEqual(['bad_doctrine']);
    expect(seatsOf(ws0)[0].doctrine).toBe('kdf_armour');
    // the guest, not yet Ready, may still change theirs (their pick from the join is a first choice, not a lock)
    await say(room, ws1, { t: 'doctrine', id: 'sarim_standoff' });
    expect(errors(ws1)).toEqual([]);
    await say(room, ws1, { t: 'ready' });
    const config = startOf(ws1);
    expect(config?.seats.map((s) => s.doctrine)).toEqual(['kdf_armour', 'sarim_standoff']);
    await say(room, ws0, { t: 'doctrine', id: 'kdf_urban' });
    await say(room, ws1, { t: 'doctrine', id: 'sarim_militia' });
    expect(errors(ws0).at(-1)).toBe('not_running');
    expect(errors(ws1).at(-1)).toBe('not_running');
  });

  it("the minted config carries exactly what the lobby showed -- never a later message's pick", async () => {
    const { room, ws0, ws1 } = await seated({ open: true });
    await say(room, ws0, { t: 'doctrine', id: 'kdf_armour' });
    await say(room, ws1, { t: 'doctrine', id: 'sarim_raid' });
    const shown = seatsOf(ws0).map((s) => s.doctrine);
    await say(room, ws0, { t: 'ready' });
    // a pick sent between Ready and the start of the other seat's Ready: refused, so it cannot reach the mint
    await say(room, ws0, { t: 'doctrine', id: 'kdf_urban' });
    await say(room, ws1, { t: 'ready' });
    expect(startOf(ws0)?.seats.map((s) => s.doctrine)).toEqual(shown);
    expect(shown).toEqual(['kdf_armour', 'sarim_raid']);
    // and the room's own config validates under the open gate: the Worker's mint is its own validator's input
    expect(startOf(ws0)?.seats.every((s) => isDoctrineId(s.faction, s.doctrine))).toBe(true);
  });

  it('a pick survives an eviction: a woken room shows the same lobby', async () => {
    const state = new FakeState();
    const { room, ws0 } = await seated({ open: true, state });
    await say(room, ws0, { t: 'doctrine', id: 'kdf_urban' });
    const woken = new MatchRoom(state, env, { ...YIELD, seed: () => SEED, doctrinesOpen: true });
    const again = await hello(woken, 1);
    expect(seatsOf(again).map((s) => s.doctrine)).toEqual(['kdf_urban', undefined]);
  });

  it('a stale lobby `doctrine` from a seat that is not in a doctrine room (a mirror) is refused', async () => {
    const { room, ws0 } = await seated({ open: true, create: { matchup: 'mirror' } });
    await say(room, ws0, { t: 'doctrine', id: 'kdf_armour' });
    expect(errors(ws0)).toEqual(['bad_doctrine']);
    await say(room, ws0, { t: 'ready' });
    expect(errors(ws0)).toEqual(['bad_doctrine']);   // no second error: Ready was accepted without a pick, as a mirror always was
    expect(seatsOf(ws0)[0].ready).toBe(true);
  });
});

describe('GH-3050 T3c: a computer seat (rule 3)', () => {
  it('needs no pick to be Ready, and the room mints one from the room seed, the same one the lobby showed', async () => {
    const { room, ws0, ws1 } = await seated({ open: true, create: { doctrine: 'kdf_armour' }, join: { kind: 'bot' } });
    const expected = botDoctrine('sarim', SEED, 1);
    expect(isDoctrineId('sarim', expected)).toBe(true);
    expect(seatsOf(ws0).map((s) => s.doctrine)).toEqual(['kdf_armour', expected]);
    await say(room, ws1, { t: 'ready' });
    expect(errors(ws1)).toEqual([]);
    await say(room, ws0, { t: 'ready' });
    expect(startOf(ws0)?.seats.map((s) => s.doctrine)).toEqual(['kdf_armour', expected]);
  });

  it('a computer seat cannot be given a pick by a message either', async () => {
    const { room, ws1 } = await seated({ open: true, create: { doctrine: 'kdf_armour' }, join: { kind: 'bot' } });
    await say(room, ws1, { t: 'doctrine', id: 'sarim_raid' });
    expect(errors(ws1)).toEqual(['bad_doctrine']);
  });

  it('two rooms with the same seed mint the same pick; a different seed can mint another', async () => {
    const picks = new Set<string | undefined>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
      const state = new FakeState();
      const room = new MatchRoom(state, env, { ...YIELD, seed: () => seed, doctrinesOpen: true });
      await room.fetch(post('/create', createBody({ doctrine: 'kdf_armour' })));
      await room.fetch(post('/join', joinBody({ kind: 'bot' })));
      const ws = await hello(room, 0);
      await hello(room, 1);
      picks.add(seatsOf(ws).at(-1)?.doctrine);
      expect(seatsOf(ws).at(-1)?.doctrine).toBe(botDoctrine('sarim', seed, 1));
    }
    expect(picks.size).toBeGreaterThan(1);
    for (const p of picks) expect(DOCTRINE_IDS.sarim).toContain(p);
  });
});

describe('GH-3050: a public room never carries a doctrine (it has no Ready step and no lobby to pick in)', () => {
  it('a gate-open room made through /create-public mints no `doctrine`, whoever plays', async () => {
    const state = new FakeState();
    const room = new MatchRoom(state, env, { ...YIELD, seed: () => SEED, doctrinesOpen: true });
    const inst = '0123456789abcdef0123456789abcdef';
    const info = (id: string) => ({ memberId: id, publicId: `PUB${id}`, name: `Name${id}`, showRecord: true, record: { won: 0, lost: 0, drawn: 0 } });
    const res = await room.fetch(post('/create-public', {
      code: CODE, matchId: CODE, inst, offerId: 'offer-1', map: 'tel_marum', matchup: 'kdf', build: BUILD,
      seats: [{ player: 'p-host', member: info('A') }, { player: 'p-guest', member: info('B') }],
    }));
    expect(res.status).toBe(201);
    const t = (seat: Seat): Promise<string> => signTicket(SECRET, { matchId: CODE, inst, seat, player: seat === 0 ? 'p-host' : 'p-guest', exp: NOW + 3600 * 1000 });
    const ws0 = openSocket(room);
    await say(room, ws0, { t: 'hello', ticket: await t(0), build: BUILD });
    const ws1 = openSocket(room);
    await say(room, ws1, { t: 'hello', ticket: await t(1), build: BUILD });
    await say(room, ws0, { t: 'doctrine', id: 'kdf_armour' });
    expect(errors(ws0)).toEqual(['bad_doctrine']);
    vi.setSystemTime(NOW + 10_000);
    await deliverAlarm(room, state.storage);
    const config = startOf(ws0);
    expect(config).toBeDefined();
    expect(JSON.stringify(config)).not.toContain('doctrine');
  });
});

describe('GH-3305: the match record keeps each side\'s pick', () => {
  it('writes the pick the room minted on each seat', async () => {
    const accounts = openTestD1({ dir: ACCOUNTS_MIGRATIONS, foreignKeys: true });
    await seedWalletMember(accounts, 'A', NOW);
    const member = { memberId: 'A', publicId: 'PUBA', name: 'A', showRecord: false, record: { won: 0, lost: 0, drawn: 0 } };
    const { room, ws0, ws1 } = await seated({ open: true, accounts, create: { doctrine: 'kdf_armour', member }, join: { doctrine: 'sarim_raid' } });
    await say(room, ws0, { t: 'ready' });
    await say(room, ws1, { t: 'ready' });
    // Past the first hash window (tick 19), both report the same result, and the room closes and writes.
    await vi.advanceTimersByTimeAsync(21 * TICK_MS);
    for (const ws of [ws0, ws1]) await say(room, ws, { t: 'hash', tick: 19, h: 1 });
    for (const ws of [ws0, ws1]) await say(room, ws, { t: 'over', tick: 19, result: { winner: 0, by: 'annihilation' } });
    await vi.advanceTimersByTimeAsync(OVER_CLOSE_MS + TICK_MS);
    expect(accounts.raw.prepare('SELECT seat, doctrine FROM match_seat ORDER BY seat').all()).toEqual([
      { seat: 0, doctrine: 'kdf_armour' },
      { seat: 1, doctrine: 'sarim_raid' },
    ]);
  });

  /** The record of a match whose room picked for seat 1, read after `wake` had its say. */
  async function computerRecord(wake: (state: FakeState, accounts: ReturnType<typeof openTestD1>) => MatchRoom | null) {
    const accounts = openTestD1({ dir: ACCOUNTS_MIGRATIONS, foreignKeys: true });
    await seedWalletMember(accounts, 'A', NOW);
    const member = { memberId: 'A', publicId: 'PUBA', name: 'A', showRecord: false, record: { won: 0, lost: 0, drawn: 0 } };
    const { state, room, ws0, ws1 } = await seated({ open: true, accounts, create: { doctrine: 'kdf_armour', member }, join: { kind: 'bot' } });
    await say(room, ws1, { t: 'ready' });
    await say(room, ws0, { t: 'ready' });
    await vi.advanceTimersByTimeAsync(21 * TICK_MS);
    // The wake comes before the checksums: the room does not store the last one it compared, so a record needs one after it.
    const last = wake(state, accounts) ?? room;
    for (const ws of [ws0, ws1]) await say(last, ws, { t: 'hash', tick: 19, h: 1 });
    for (const ws of [ws0, ws1]) await say(last, ws, { t: 'over', tick: 19, result: { winner: 0, by: 'annihilation' } });
    await vi.advanceTimersByTimeAsync(OVER_CLOSE_MS + TICK_MS);
    return accounts.raw.prepare('SELECT seat, doctrine FROM match_seat ORDER BY seat').all();
  }
  const asPlayed = [
    { seat: 0, doctrine: 'kdf_armour' },
    { seat: 1, doctrine: botDoctrine('sarim', SEED, 1) },
  ];

  it('writes the pick the room made for a computer seat', async () => {
    expect(await computerRecord(() => null)).toEqual(asPlayed);
  });

  it('writes what the match was played with, even if the switch changes before the record is written', async () => {
    // An eviction and a wake with the switch off. The first room's clock goes with it: only one instance ever runs.
    const woken = (state: FakeState, accounts: ReturnType<typeof openTestD1>) => {
      vi.clearAllTimers();
      return new MatchRoom(state, { ...env, ACCOUNTS: accounts } as unknown as Env, { ...YIELD, seed: () => SEED });
    };
    expect(await computerRecord(woken)).toEqual(asPlayed);
  });
});
