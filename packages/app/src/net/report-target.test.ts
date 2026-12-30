// Whether a match offers Report, and whom it names (GH-2911): a PUBLIC match only, keyed on the other seat's public id.
import { afterEach, describe, expect, it } from 'vitest';
import { WsTransport, type MatchConfig } from '@lions/net';
import { connectMatch, openRoom } from './connect';
import { dropHanded, handOver } from './handoff';
import { HUMAN_SEAT, armOfflineMatch } from './offline-match';
import { dropOffline } from './offline-slot';
import { pauseOffersReport, reportOfferOf, reportTargetOf } from './report-target';
import { labelsOf } from './seat-label';
import { forgetSeat, loadSeat, saveSeat } from './ticket-store';
import type { StorageLike } from '../telemetry/identity';

const memory = (): StorageLike => {
  const d: Record<string, string> = {};
  return { getItem: (k) => d[k] ?? null, setItem: (k, v) => void (d[k] = v) };
};
const noSocket = () => { throw new Error('no socket expected'); };
const noFetch = (() => { throw new Error('no request expected'); }) as unknown as typeof fetch;
const CONFIG = { matchId: 'ABCDEF', code: 'ABCDEF', seed: 9, map: 'tel_marum', mode: 'versus', seats: [], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0 } as unknown as MatchConfig;
const SEATS = [
  { seat: 0 as const, callsign: 'a', connected: true, ready: true, member: { name: 'Ari', publicId: 'AAAA2222' } },
  { seat: 1 as const, callsign: 'b', connected: true, ready: true, member: { name: 'Bo', publicId: 'K7Q2M4XA' } },
];
const deps = (session: StorageLike) => ({ fetch: noFetch, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null, session });
/** The lobby's hand-over (`versus.ts`), as seat 0 of room ABCDEF, after the stored seat was written as `stored`. */
async function handed(stored: { public?: true } | null): Promise<string | undefined> {
  const session = memory();
  if (stored !== null) saveSeat(session, 'ABCDEF', { ticket: 'tk', seat: 0, ...stored });
  const sock = { send: () => {}, close: () => {}, onopen: null, onmessage: null, onclose: null };
  const transport = new WsTransport(() => sock, 'tk', 'b', { onStart: () => {} });
  handOver('ABCDEF', { transport, seat: 0, config: CONFIG, labels: labelsOf(SEATS) });
  return (await connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', deps(session))).reportTarget;
}

afterEach(() => {
  dropHanded('ABCDEF');
  dropOffline();
});

describe('reportTargetOf (GH-2911)', () => {
  it('names the OTHER seat\'s public id in a public room, and nobody elsewhere', () => {
    expect(reportTargetOf(true, 0, ['AAAA2222', 'K7Q2M4XA'])).toBe('K7Q2M4XA');
    expect(reportTargetOf(true, 1, ['AAAA2222', 'K7Q2M4XA'])).toBe('AAAA2222');
    expect(reportTargetOf(false, 0, ['AAAA2222', 'K7Q2M4XA'])).toBeNull();
    // A guest (no member) or a malformed id is not reportable.
    expect(reportTargetOf(true, 0, ['AAAA2222', undefined])).toBeNull();
    expect(reportTargetOf(true, 0, ['AAAA2222', 'not-an-id'])).toBeNull();
  });
});

describe('reportOfferOf and pauseOffersReport (review N6)', () => {
  it('a seat of a match with a target is offered Report, naming the other seat', () => {
    expect(reportOfferOf({ reportTarget: 'K7Q2M4XA', seat: 0, spectating: false })).toEqual({ target: 'K7Q2M4XA', peer: 1 });
    expect(reportOfferOf({ reportTarget: 'AAAA2222', seat: 1, spectating: false })).toEqual({ target: 'AAAA2222', peer: 0 });
  });
  it('a spectator, a boot with no seat and a match with no target are offered nothing', () => {
    expect(reportOfferOf({ reportTarget: 'K7Q2M4XA', seat: 0, spectating: true })).toBeNull();
    expect(reportOfferOf({ reportTarget: 'K7Q2M4XA', seat: null, spectating: false })).toBeNull();
    expect(reportOfferOf({ reportTarget: undefined, seat: 0, spectating: false })).toBeNull();
  });
  it('the pause menu draws Report for an offer, but never on a desync\'s report form', () => {
    const offer = { target: 'K7Q2M4XA', peer: 1 as const };
    expect(pauseOffersReport(offer, false)).toBe(true);
    expect(pauseOffersReport(offer, true)).toBe(false);
    expect(pauseOffersReport(null, false)).toBe(false);
  });
});

describe('connectMatch\'s reportTarget (GH-2911): offered in a public match, never in a friend room, the computer or the campaign', () => {
  it('(b) a public match (the queue\'s stored seat) names the other seat', async () => {
    expect(await handed({ public: true })).toBe('K7Q2M4XA');
  });
  it('(b) a friend room (a stored seat that is not public) names nobody', async () => {
    expect(await handed({})).toBeUndefined();
  });
  it('(b) a hand-over with no stored seat at all names nobody', async () => {
    expect(await handed(null)).toBeUndefined();
  });
  it('(b) a match against the computer names nobody', async () => {
    const net = armOfflineMatch({ map: 'tel_marum', matchup: 'mirror', callsign: 'Ari', computerName: 'Basic computer', build: 'test+0', seed: 1 });
    const r = await connectMatch(new URLSearchParams(`net=${net}`), 'tel_marum', 'b', deps(memory()));
    expect(r.seat).toBe(HUMAN_SEAT);
    expect(r.reportTarget).toBeUndefined();
  });
  it('(b) the campaign (no room) names nobody', async () => {
    const r = await connectMatch(new URLSearchParams(''), 'tel_marum', 'b', deps(memory()));
    expect(r.reportTarget).toBeUndefined();
  });
});

/** GH-2919: a storage whose raw values a test can read and write. */
const rawMemory = (): StorageLike & { data: Record<string, string> } => {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
};
const KEY = 'lions.versus.seat.ABCDEF';
/** A started room's config, as the log a reloaded seat is answered with carries it (two seats; `connect.test.ts`'s shape). */
const LOG_CONFIG = { ...CONFIG, seats: [
  { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'a', callsign: 'a', kind: 'human' },
  { seat: 1, side: 1, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'b', callsign: 'b', kind: 'human' } ] };
/** The hand-over into a started match as `seat` of room ABCDEF, its stored seat written first as the queue's (`public`) or a friend room's. */
async function handOverInto(session: StorageLike, seat: 0 | 1, pub: boolean): Promise<string | undefined> {
  saveSeat(session, 'ABCDEF', { ticket: 'tk', seat, ...(pub ? { public: true as const } : {}) });
  const sock = { send: () => {}, close: () => {}, onopen: null, onmessage: null, onclose: null };
  const transport = new WsTransport(() => sock, 'tk', 'b', { onStart: () => {} });
  handOver('ABCDEF', { transport, seat, config: CONFIG, labels: labelsOf(SEATS) });
  return (await connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', deps(session))).reportTarget;
}
/** A reload of the battlefield: no hand-over, so `connectMatch` rejoins from the stored seat. The snapshot GET is answered 204
 *  (none yet) and the room answers the hello with its log, as it does a reloaded seat of a running match: no lobby, no labels. */
async function reloadInto(session: StorageLike, lobby?: readonly unknown[]): Promise<string | undefined> {
  const sock = { sent: [] as string[], send(d: string) { this.sent.push(d); }, close: () => {}, onopen: null as null | ((e: unknown) => void), onmessage: null as null | ((e: { data: unknown }) => void), onclose: null };
  const f = (async () => new Response(null, { status: 204 })) as unknown as typeof fetch;
  let opened = false;
  const p = connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { ...deps(session), fetch: f, openSocket: () => { opened = true; return sock; } });
  for (let i = 0; i < 50 && !opened; i++) await new Promise((r) => setTimeout(r, 0));
  if (!opened) throw new Error('the reload opened no socket');
  sock.onopen?.({});
  // With `lobby`: a battlefield loaded BEFORE the start, which waits in the room's lobby and then hears its start.
  if (lobby !== undefined) {
    sock.onmessage?.({ data: JSON.stringify({ t: 'lobby', config: null, seats: lobby, you: 0, map: 'tel_marum' }) });
    sock.onmessage?.({ data: JSON.stringify({ t: 'start', config: LOG_CONFIG }) });
  } else sock.onmessage?.({ data: JSON.stringify({ t: 'log', config: LOG_CONFIG, frames: [{ tick: 0, cmds: [] }] }) });
  return (await p).reportTarget;
}
/** The queue's hand-over opening the face-off (`openRoom`'s `ticket` kind) as `seat`, answered with a first lobby of `seats`. */
async function faceOff(session: StorageLike, seat: 0 | 1, seats: readonly unknown[]): Promise<void> {
  const sock = { send: () => {}, close: () => {}, onopen: null as null | ((e: unknown) => void), onmessage: null as null | ((e: { data: unknown }) => void), onclose: null };
  const p = openRoom({ kind: 'ticket', code: 'ABCDEF', seat, ticket: 'tk' }, 'b', { fetch: noFetch, origin: 'http://x', openSocket: () => sock, store: null, session });
  await new Promise((r) => setTimeout(r, 0));
  sock.onopen?.({});
  sock.onmessage?.({ data: JSON.stringify({ t: 'lobby', config: null, seats, you: seat, map: 'tel_marum' }) });
  (await p).transport.detach();
}

describe('Report after a reload (GH-2919): the hand-over keeps the other seat\'s public id with the stored seat', () => {
  it('a reload of a public match offers Report for the OTHER seat\'s public id, from either seat', async () => {
    for (const [seat, other] of [[0, 'K7Q2M4XA'], [1, 'AAAA2222']] as const) {
      const session = rawMemory();
      expect(await handOverInto(session, seat, true)).toBe(other);
      dropHanded('ABCDEF');
      expect([seat, await reloadInto(session)]).toEqual([seat, other]);
    }
  });

  it('nothing names the reporter: the stored seat holds the ticket, the seat, public and the other seat\'s id, and none of this seat\'s', async () => {
    const session = rawMemory();
    await handOverInto(session, 0, true);
    expect(JSON.parse(session.data[KEY] ?? '')).toEqual({ ticket: 'tk', seat: 0, public: true, peer: 'K7Q2M4XA' });
    expect(session.data[KEY]).not.toContain('AAAA2222');
  });

  it('a friend room\'s stored seat never carries one: not from the hand-over, not from a direct write, and its reload offers nothing', async () => {
    const session = rawMemory();
    expect(await handOverInto(session, 0, false)).toBeUndefined();
    expect(JSON.parse(session.data[KEY] ?? '')).toEqual({ ticket: 'tk', seat: 0 });
    dropHanded('ABCDEF');
    expect(await reloadInto(session)).toBeUndefined();
    saveSeat(session, 'ABCDEF', { ticket: 'tk', seat: 0, peer: 'K7Q2M4XA' });
    expect(session.data[KEY]).not.toContain('K7Q2M4XA');
    // A hand-written peer beside no `public` is dropped on the read too.
    session.data[KEY] = JSON.stringify({ ticket: 'tk', seat: 0, peer: 'K7Q2M4XA' });
    expect(loadSeat(session, 'ABCDEF')).toEqual({ ticket: 'tk', seat: 0 });
    expect(await reloadInto(session)).toBeUndefined();
  });

  it('a malformed stored id offers nothing, and the seat itself still rejoins', async () => {
    for (const peer of ['not-an-id', 'k7q2m4xa', 'K7Q2M4XAA', 'I7Q2M4XA', '', 7, null, ['K7Q2M4XA']]) {
      const session = rawMemory();
      session.data[KEY] = JSON.stringify({ ticket: 'tk', seat: 0, public: true, peer });
      expect(loadSeat(session, 'ABCDEF')).toEqual({ ticket: 'tk', seat: 0, public: true });
      expect([peer, await reloadInto(session)]).toEqual([peer, undefined]);
    }
  });

  it('a public seat whose other seat is not a member stores no id, and its reload offers nothing', async () => {
    const session = rawMemory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk', seat: 0, public: true });
    const sock = { send: () => {}, close: () => {}, onopen: null, onmessage: null, onclose: null };
    const guest = [SEATS[0], { ...SEATS[1], member: undefined }] as unknown as typeof SEATS;
    handOver('ABCDEF', { transport: new WsTransport(() => sock, 'tk', 'b', { onStart: () => {} }), seat: 0, config: CONFIG, labels: labelsOf(guest) });
    expect((await connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', deps(session))).reportTarget).toBeUndefined();
    expect(JSON.parse(session.data[KEY] ?? '')).toEqual({ ticket: 'tk', seat: 0, public: true });
    dropHanded('ABCDEF');
    expect(await reloadInto(session)).toBeUndefined();
  });

  it('the stored id goes with the ticket: once the seat is forgotten nothing of it is left, and a reload has no seat to rejoin', async () => {
    const session = rawMemory();
    await handOverInto(session, 0, true);
    forgetSeat(session, 'ABCDEF');
    expect(session.data[KEY]).toBe('');
    expect(Object.values(session.data).join('')).not.toContain('K7Q2M4XA');
    expect(loadSeat(session, 'ABCDEF')).toBeNull();
  });

  it('review gap A: the face-off\'s first lobby keeps the id, so a reload as the room starts (no hand-over ever ran) still offers Report', async () => {
    for (const [seat, other] of [[0, 'K7Q2M4XA'], [1, 'AAAA2222']] as const) {
      const session = rawMemory();
      await faceOff(session, seat, SEATS);
      expect(JSON.parse(session.data[KEY] ?? '')).toEqual({ ticket: 'tk', seat, public: true, peer: other });
      expect([seat, await reloadInto(session)]).toEqual([seat, other]);
    }
  });

  it('review gap B: a public battlefield loaded before the start learns the id from the lobby it waits in, and keeps it', async () => {
    for (const [seat, other] of [[0, 'K7Q2M4XA'], [1, 'AAAA2222']] as const) {
      const session = rawMemory();
      saveSeat(session, 'ABCDEF', { ticket: 'tk', seat, public: true });
      expect([seat, await reloadInto(session, SEATS)]).toEqual([seat, other]);
      expect(JSON.parse(session.data[KEY] ?? '')).toEqual({ ticket: 'tk', seat, public: true, peer: other });
    }
  });

  it('a friend room waiting in a lobby, or opened by a join, keeps no id and offers nothing', async () => {
    const session = rawMemory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk', seat: 0 });
    expect(await reloadInto(session, SEATS)).toBeUndefined();
    expect(JSON.parse(session.data[KEY] ?? '')).toEqual({ ticket: 'tk', seat: 0 });
    // The friend lobby's own rejoin (`openRoom`'s join with this tab's stored ticket) hears the same lobby and keeps nothing either.
    const sock = { send: () => {}, close: () => {}, onopen: null as null | ((e: unknown) => void), onmessage: null as null | ((e: { data: unknown }) => void), onclose: null };
    const p = openRoom({ kind: 'join', code: 'ABCDEF', callsign: 'Ari' }, 'b', { fetch: noFetch, origin: 'http://x', openSocket: () => sock, store: null, session });
    await new Promise((r) => setTimeout(r, 0));
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'lobby', config: null, seats: SEATS, you: 0, map: 'tel_marum' }) });
    (await p).transport.detach();
    expect(JSON.parse(session.data[KEY] ?? '')).toEqual({ ticket: 'tk', seat: 0 });
  });
});
