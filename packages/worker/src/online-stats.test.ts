// The /stats "Online" panel: its figures through the real dispatcher over both databases' own migrations.
// The expected figures are literals.
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { sessionCookieHeader } from './auth';
import type { D1Like, Env } from './d1';
import { onlinePlay } from './online-stats';
import { handleStats } from './stats';
import { openTestD1 } from './test-d1';

const NOW = Date.UTC(2026, 11, 20, 12);
const DAY = 86_400_000;
const MIN = 1200; // ticks
const SECRET = 'correct horse battery staple';
let tel: D1Like;
let acc: D1Like;

interface Seat { member?: string; kind: string; side: string }
const M = (member: string, side: string): Seat => ({ member, kind: 'member', side });
async function match(code: string, at: number, o: { map?: string; mode?: string | null; reason?: string; winner?: 0 | 1 | null; ticks?: number; agreed?: 0 | 1; seats?: [Seat, Seat] } = {}): Promise<void> {
  const { map = 'tel_marum', mode = null, reason = 'annihilation', winner = 0, ticks = 10 * MIN, agreed = 1, seats = [M('m1', 'kdf'), M('m2', 'sarim')] } = o;
  await acc.prepare("INSERT INTO match_record VALUES (?1, ?2, ?3, ?4, 'kdf-sarim', ?5, 'k', ?6, ?7, ?8, 'b', ?9)").bind(code, at, at + 1, map, mode, reason, winner, ticks, agreed).run();
  for (const [i, s] of seats.entries()) await acc.prepare('INSERT INTO match_seat VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL)').bind(code, at, i, s.member ?? null, s.kind, s.side).run();
}
const desync = (code: string, at: number, tick: number) =>
  tel.prepare("INSERT INTO match_desync VALUES (?1, ?2, 1, 2, '{\"seats\":[{\"name\":\"Raven\"}]}', '{}', 9, ?3)").bind(code, tick, at).run();

async function get(query: string, env: Partial<Env> = { ACCOUNTS: acc }): Promise<{ status: number; text: string }> {
  const cookie = (await sessionCookieHeader(SECRET, NOW)).split(';')[0] ?? '';
  const res = await handleStats(new Request(`https://g.dev/stats/api/online?${query}`, { headers: { cookie } }), { DB: tel, STATS_PASSWORD: SECRET, ASSETS: { fetch: async () => new Response('') }, ...env } as Env, NOW);
  return { status: res.status, text: await res.text() };
}

beforeEach(async () => {
  tel = openTestD1();
  acc = openTestD1({ dir: fileURLToPath(new URL('../migrations-accounts/', import.meta.url)) });
  for (const id of ['m1', 'm2', 'm3']) await acc.prepare('INSERT INTO member (id, public_id, id_hash, user_handle, created_at, last_seen_day) VALUES (?1, ?1, ?1, ?1, 1, 0)').bind(id).run();
});

describe('the figures', () => {
  beforeEach(async () => {
    await match('A', NOW - DAY);
    await match('B', NOW - DAY, { reason: 'forfeit', winner: 1, ticks: MIN });
    await match('C', NOW - 2 * DAY, { reason: 'forfeit', winner: 0, ticks: 4 * MIN, seats: [M('m1', 'sarim'), { kind: 'guest', side: 'kdf' }] });
    await match('D', NOW - 2 * DAY, { map: 'wadi_tarfan_l', mode: 'points', reason: 'objective', winner: 1, ticks: 20 * MIN, agreed: 0, seats: [M('m3', 'kdf'), { kind: 'bot', side: 'sarim' }] });
    await match('OLD', NOW - 20 * DAY, { winner: null, reason: 'mutual' });
    await desync('X', NOW - DAY, 3 * MIN);
    await desync('Y', NOW - 40 * DAY, MIN);
  });

  it('seven days: counts, shares, endings, maps, wins by the side that won, and the desyncs', async () => {
    const { status, text } = await get('range=7d');
    expect(status).toBe(200);
    expect(JSON.parse(text)).toEqual({
      matches: 4,
      members: 3,
      memberPairs: 2,
      withBot: 1,
      medianMinutes: 7,
      unconfirmed: 1,
      desyncs: 1,
      days: [
        { day: '2026-12-18', matches: 2, desyncs: 0 },
        { day: '2026-12-19', matches: 2, desyncs: 1 },
      ],
      endings: [
        { reason: 'forfeit', n: 2, early: 1, medianMinutes: 2.5 },
        { reason: 'annihilation', n: 1, early: 0, medianMinutes: 10 },
        { reason: 'objective', n: 1, early: 0, medianMinutes: 20 },
      ],
      maps: [
        { map: 'tel_marum', mode: 'annihilation', n: 3, medianMinutes: 4, wins: [{ side: 'sarim', n: 2 }, { side: 'kdf', n: 1 }] },
        // Unconfirmed: played, but won by nobody.
        { map: 'wadi_tarfan_l', mode: 'points', n: 1, medianMinutes: 20, wins: [] },
      ],
      latest: [{ at: NOW - DAY, code: 'X', minutes: 3 }],
      capped: false,
      cut: false,
      desyncsCapped: false,
    });
  });

  it('thirty days reach the draw; all time reaches the old desync', async () => {
    const month = JSON.parse((await get('range=30d')).text) as { matches: number; desyncs: number; maps: { wins: unknown }[] };
    expect([month.matches, month.desyncs]).toEqual([5, 1]);
    expect(month.maps[0]?.wins).toEqual([{ side: 'sarim', n: 2 }, { side: 'draw', n: 1 }, { side: 'kdf', n: 1 }]);
    expect((JSON.parse((await get('range=all')).text) as { desyncs: number }).desyncs).toBe(2);
  });

  it('no member id and no typed name leaves the server', async () => {
    const { text } = await get('range=all');
    for (const s of ['m1', 'm2', 'm3', 'Raven']) expect(text).not.toContain(`"${s}"`);
  });

  it('a read past its bound says so, and one at it does not', async () => {
    expect((await onlinePlay(tel, acc, 0, 4)).capped).toBe(true);
    expect((await onlinePlay(tel, acc, 0, 4)).matches).toBe(4);
    expect((await onlinePlay(tel, acc, 0, 5)).capped).toBe(false);
    // With no match of the range among those read, the bound is the only thing that says the 0 is not the whole truth.
    const none = await onlinePlay(tel, acc, NOW + DAY, 4);
    expect([none.matches, none.members, none.medianMinutes, none.days, none.capped, none.cut]).toEqual([0, 0, null, [], true, false]);
    expect((await onlinePlay(tel, acc, NOW + DAY, 5)).capped).toBe(false);
  });

  it('a range with more matches than are handed over keeps its newest, and says so', async () => {
    const two = await onlinePlay(tel, acc, 0, 100, 2);
    expect([two.matches, two.cut, two.capped]).toEqual([2, true, false]);
    expect(two.days.filter((d) => d.matches > 0)).toEqual([{ day: '2026-12-19', matches: 2, desyncs: 1 }]);
    expect((await onlinePlay(tel, acc, 0, 100, 5)).cut).toBe(false);
  });

  it('desyncs past the bound are flagged only when the range is cut', async () => {
    for (let i = 0; i < 100; i++) await desync(`Z${i}`, NOW - 1000 + i, 20);
    const now = await onlinePlay(tel, acc, 0);
    expect([now.desyncs, now.desyncsCapped, now.latest.length, now.latest[0]?.code]).toEqual([100, true, 10, 'Z99']);
    expect((await onlinePlay(tel, acc, NOW - 500)).desyncsCapped).toBe(false);
  });
});

it('nothing stored: zeros and empty lists; no accounts database: 503, unavailable', async () => {
  expect(JSON.parse((await get('range=all')).text)).toMatchObject({ matches: 0, members: 0, medianMinutes: null, desyncs: 0, days: [], endings: [], maps: [], latest: [] });
  expect(await get('range=all', {})).toEqual({ status: 503, text: '{"error":"unavailable"}' });
});
