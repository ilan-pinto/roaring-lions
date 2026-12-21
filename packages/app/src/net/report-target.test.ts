// Whether a match offers Report, and whom it names (GH-2911): a PUBLIC match only, keyed on the other seat's public id.
import { afterEach, describe, expect, it } from 'vitest';
import { WsTransport, type MatchConfig } from '@lions/net';
import { connectMatch } from './connect';
import { dropHanded, handOver } from './handoff';
import { HUMAN_SEAT, armOfflineMatch } from './offline-match';
import { dropOffline } from './offline-slot';
import { pauseOffersReport, reportOfferOf, reportTargetOf } from './report-target';
import { labelsOf } from './seat-label';
import { saveSeat } from './ticket-store';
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
