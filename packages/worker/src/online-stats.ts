/**
 * The /stats "Online" panel: what the two tables the rooms already write can say about play online. It collects nothing.
 *
 * `match_record` and `match_seat` (accounts database): one record a finished versus match in which at least one seat was signed in.
 * NOT in it: a match between two guests, a match with no result (a desync, a void, an expired room), and whether the room came from
 * the public queue. `match_desync` (telemetry database): one row a match whose two games disagreed, whoever played, kept 180 days.
 *
 * A member's id is read only to count different members, and never leaves this file.
 */
import type { D1Like } from './d1';

/** The most match records one read takes. The table has no index on time, so past this the read cannot be "the newest": it is the first
 *  ones by room code. Codes are drawn at random, so shares and medians still hold as a sample and only the counts are too low. */
export const MATCH_READ_MAX = 2_500;
/** The most matches one read hands to the Worker: the newest in the range, of those read. */
export const MATCH_HAND_MAX = 600;
/** The most desyncs one read takes, the newest. A row holds up to 256 KB of orders before the time it was written. */
export const DESYNC_READ_MAX = 100;
const LATEST_DESYNCS = 10;
const TICKS_PER_MINUTE = 20 * 60;

interface MatchRow {
  /** How many records are stored, counted no further than one past the scan; the same on every row. */
  stored: number;
  started_at: number;
  map: string;
  win_mode: string | null;
  reason: string;
  winner_seat: 0 | 1 | null;
  ticks: number;
  agreed: 0 | 1;
  kind0: string | null;
  side0: string | null;
  member0: string | null;
  kind1: string | null;
  side1: string | null;
  member1: string | null;
}

const medianMinutes = (ticks: readonly number[]): number | null => {
  if (ticks.length === 0) return null;
  const s = [...ticks].sort((a, b) => a - b);
  const m = s.length >> 1;
  return (s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2) / TICKS_PER_MINUTE;
};
const group = <T>(rows: readonly T[], key: (r: T) => string): [string, T[]][] => {
  const by = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const got = by.get(k);
    if (got === undefined) by.set(k, [r]);
    else got.push(r);
  }
  return [...by].sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1));
};
const dayOf = (t: number): string => new Date(t).toISOString().slice(0, 10);

export async function onlinePlay(db: D1Like, accounts: D1Like, since: number, max = MATCH_READ_MAX, hand = MATCH_HAND_MAX) {
  // The LIMIT sits on the scan itself, so neither the range nor the two joins make it read further.
  const read = await accounts
    .prepare(
      `SELECT (SELECT COUNT(*) FROM (SELECT 1 FROM match_record LIMIT ${max + 1})) AS stored, r.started_at, r.map, r.win_mode, r.reason, r.winner_seat, r.ticks, r.agreed, a.kind AS kind0, a.side AS side0, a.member_id AS member0,
              b.kind AS kind1, b.side AS side1, b.member_id AS member1
       FROM (SELECT * FROM (SELECT * FROM match_record ORDER BY code, started_at LIMIT ${max})
             WHERE started_at >= ?1 ORDER BY started_at DESC LIMIT ${hand + 1}) r
       LEFT JOIN match_seat a ON a.code = r.code AND a.started_at = r.started_at AND a.seat = 0
       LEFT JOIN match_seat b ON b.code = r.code AND b.started_at = r.started_at AND b.seat = 1
       ORDER BY r.started_at DESC`
    )
    .bind(since)
    .all<MatchRow>();
  // The count rides on the rows. When no match that was read is in the range there is no row to carry it, so it is asked for by itself.
  const stored = read.results[0]?.stored ??
    (await accounts.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM match_record LIMIT ${max + 1})`).first<{ n: number }>())?.n ?? 0;
  const lost = await db
    .prepare(`SELECT code, tick, created_at AS at FROM match_desync ORDER BY rowid DESC LIMIT ${DESYNC_READ_MAX + 1}`)
    .all<{ code: string; tick: number; at: number }>();

  const matches = read.results.slice(0, hand);
  const newest = lost.results.slice(0, DESYNC_READ_MAX);
  const desyncs = newest.filter((r) => r.at >= since);
  const members = new Set(matches.flatMap((r) => [r.member0, r.member1]).filter((id) => id !== null));
  const count = (rows: readonly MatchRow[], is: (r: MatchRow) => boolean): number => rows.filter(is).length;
  const early = (r: MatchRow): boolean => r.ticks < 2 * TICKS_PER_MINUTE;
  const winner = (r: MatchRow): string => (r.winner_seat === null ? 'draw' : ((r.winner_seat === 0 ? r.side0 : r.side1) ?? 'unknown'));

  const days = new Map<string, { matches: number; desyncs: number }>();
  const day = (t: number) => {
    const k = dayOf(t);
    const d = days.get(k) ?? { matches: 0, desyncs: 0 };
    days.set(k, d);
    return d;
  };
  for (const r of matches) day(r.started_at).matches++;
  for (const r of desyncs) day(r.at).desyncs++;

  return {
    matches: matches.length,
    members: members.size,
    /** Both seats signed in; the rest had a guest, a bot or a deleted member in one seat. */
    memberPairs: count(matches, (r) => r.kind0 === 'member' && r.kind1 === 'member'),
    withBot: count(matches, (r) => r.kind0 === 'bot' || r.kind1 === 'bot'),
    medianMinutes: medianMinutes(matches.map((r) => r.ticks)),
    /** Only one game reported the result, so the record counts for nobody. */
    unconfirmed: count(matches, (r) => r.agreed === 0),
    desyncs: desyncs.length,
    days: [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([d, n]) => ({ day: d, ...n })),
    endings: group(matches, (r) => r.reason).map(([reason, rows]) => ({ reason, n: rows.length, early: count(rows, early), medianMinutes: medianMinutes(rows.map((r) => r.ticks)) })),
    maps: group(matches, (r) => JSON.stringify([r.map, r.win_mode ?? 'annihilation'])).map(([k, rows]) => {
      const [map, mode] = JSON.parse(k) as [string, string];
      // A win counts here only when it counts for the players.
      const wins = group(rows.filter((r) => r.agreed === 1), winner).map(([side, w]) => ({ side, n: w.length }));
      return { map, mode, n: rows.length, medianMinutes: medianMinutes(rows.map((r) => r.ticks)), wins };
    }),
    latest: desyncs.slice(0, LATEST_DESYNCS).map((r) => ({ at: r.at, code: r.code, minutes: r.tick / TICKS_PER_MINUTE })),
    /** More records are stored than were read. */
    capped: stored > max,
    /** The range holds more matches than are handed over: these are the newest of them. */
    cut: read.results.length > hand,
    /** The read of the desyncs stopped inside the chosen range. */
    desyncsCapped: lost.results.length > DESYNC_READ_MAX && desyncs.length === newest.length,
  };
}
