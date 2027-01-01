/**
 * GH-687 slice 1 (casual queue design sections 2.2, 5.2 and 6): who plays whom, on what map and on which sides. PURE: the clock
 * and the random draw are arguments, and nothing here touches a socket, storage or D1.
 *
 * Feasibility of a triple (pair, map):
 *  - the map is in the casual pool (`CASUAL_MAPS`) AND `versusMapAllowed`, and both entries ticked it;
 *  - the sides: a player is never seated on a side they did not tick; two KDF seats are the mirror; KDF v Sarim only where
 *    `matchupAllowed` (the maps in `FACTION_MATCHUP_MAPS`); Sarim v Sarim never;
 *  - the same build, never the same member, NEVER the same address (`net`), and no immediate rematch with the last opponent unless
 *    both have waited `anyoneMs` (nobody else has been feasible for them for that long);
 *  - the newcomer pool: a newcomer's first 30 s are spent among newcomers only; from 30 s to 60 s a newcomer pair is ranked first;
 *    after 60 s the pool is ignored.
 * Selection: the oldest entry with a feasible partner picks first (no one starves). Among that entry's feasible triples, the best
 * class wins (a newcomer pair while the pool applies, then the closer band while both are under 30 s), and a triple is drawn at
 * random within the class: the pair and the map are drawn together, then the seats, then the side pair when the map allows more
 * than one.
 */
import { matchupAllowed, versusMapAllowed, type Matchup } from '@lions/net';
import { CASUAL_MAPS, type CasualMap } from './contract';
import { QUEUE_LIMITS, type Side } from './protocol';

export interface Cand {
  /** The member id: never equal for two candidates. */
  id: string;
  /** The day's address key. */
  net: string;
  /** The same address's key for the day before: an entry from either side of 00:00 UTC still matches (GH-2234 6b). */
  netPrev?: string;
  band: number;
  newcomer: boolean;
  build: string;
  sides: readonly Side[];
  maps: readonly CasualMap[];
  /** Enqueue time (kept across a requeue). */
  at: number;
  /** The member this one last played, for the rematch hold. */
  last?: string;
}

export interface Pick2 {
  /** Seat 0 and seat 1, drawn at random. */
  seats: [Cand, Cand];
  map: CasualMap;
  /** Seat 0's matchup as `CreatePublicBody` reads it: `mirror` for two KDF seats, else the faction of seat 0. */
  matchup: Matchup;
}

/** `now - at`, never negative. */
const waited = (c: Cand, now: number): number => Math.max(0, now - c.at);

/** The legal (seat 0 side, seat 1 side) pairs for `map`, from what each ticked. */
export function sidePairs(a: readonly Side[], b: readonly Side[], map: string): [Side, Side][] {
  const out: [Side, Side][] = [];
  for (const sa of a) for (const sb of b) {
    if (sa === 'sarim' && sb === 'sarim') continue;
    const matchup: Matchup = sa === sb ? 'mirror' : sa;
    if (matchupAllowed(matchup, map)) out.push([sa, sb]);
  }
  return out;
}

/** The maps both ticked that the casual pool and the versus rules both allow. */
export function sharedMaps(a: Cand, b: Cand): CasualMap[] {
  return CASUAL_MAPS.filter((m) => a.maps.includes(m) && b.maps.includes(m) && versusMapAllowed(m));
}

/** Whether the newcomer pool lets this pair meet at `now`: a newcomer is held to newcomers for its first 30 s. */
function poolAllows(a: Cand, b: Cand, now: number): boolean {
  if (a.newcomer === b.newcomer) return true;
  const n = a.newcomer ? a : b;
  return waited(n, now) >= QUEUE_LIMITS.newcomerReleaseMs;
}

/** One address: today's keys equal, or either entry's key for yesterday equals the other's today (an entry a day apart). */
export const sameNet = (a: Pick<Cand, 'net' | 'netPrev'>, b: Pick<Cand, 'net' | 'netPrev'>): boolean => a.net === b.net || (a.netPrev !== undefined && a.netPrev === b.net) || (b.netPrev !== undefined && b.netPrev === a.net);

/** The pair-level feasibility, before maps. */
export function pairFeasible(a: Cand, b: Cand, now: number): boolean {
  if (a.id === b.id || sameNet(a, b) || a.build !== b.build) return false;
  if (!poolAllows(a, b, now)) return false;
  if ((a.last === b.id || b.last === a.id) && Math.min(waited(a, now), waited(b, now)) < QUEUE_LIMITS.anyoneMs) return false;
  return true;
}

/** Lower is better: newcomer pairs first while the pool applies, then the closer band while both are under 30 s. */
function classOf(a: Cand, b: Cand, now: number): number {
  const wa = waited(a, now);
  const wb = waited(b, now);
  const poolOn = (a.newcomer || b.newcomer) && Math.min(wa, wb) < QUEUE_LIMITS.anyoneMs;
  const newcomerPair = poolOn && a.newcomer && b.newcomer ? 0 : 1;
  const bandGap = Math.max(wa, wb) < QUEUE_LIMITS.bandMs ? Math.abs(a.band - b.band) : 0;
  return newcomerPair * 10 + bandGap;
}

/** Draws one pair now, or null when no pair is feasible. `random` is a [0, 1) draw. */
export function pickPair(cands: readonly Cand[], now: number, random: () => number): Pick2 | null {
  const order = [...cands].sort((x, y) => x.at - y.at || (x.id < y.id ? -1 : 1));
  const draw = (n: number): number => Math.min(n - 1, Math.floor(random() * n));
  for (const x of order) {
    let best = Infinity;
    let triples: { y: Cand; map: CasualMap }[] = [];
    for (const y of order) {
      if (y === x || !pairFeasible(x, y, now)) continue;
      const maps = sharedMaps(x, y).filter((m) => sidePairs(x.sides, y.sides, m).length > 0);
      if (maps.length === 0) continue;
      const k = classOf(x, y, now);
      if (k > best) continue;
      if (k < best) { best = k; triples = []; }
      for (const map of maps) triples.push({ y, map });
    }
    if (triples.length === 0) continue;
    const t = triples[draw(triples.length)] as { y: Cand; map: CasualMap };
    const flip = draw(2) === 1;
    const seats: [Cand, Cand] = flip ? [t.y, x] : [x, t.y];
    const sides = sidePairs(seats[0].sides, seats[1].sides, t.map);
    const [s0, s1] = sides[draw(sides.length)] as [Side, Side];
    return { seats, map: t.map, matchup: s0 === s1 ? 'mirror' : s0 };
  }
  return null;
}

/** The earliest moment after `now` at which the clock alone makes a pair feasible that is not today (a newcomer's release at 30 s,
 *  the pool's end and the rematch hold's at 60 s), or null. The object arms one alarm for it (the lazy rule). */
export function nextClockChange(cands: readonly Cand[], now: number): number | null {
  let next: number | null = null;
  for (const c of cands) {
    const marks = [c.newcomer ? c.at + QUEUE_LIMITS.newcomerReleaseMs : Infinity, c.last === undefined ? Infinity : c.at + QUEUE_LIMITS.anyoneMs];
    for (const m of marks) if (m > now && (next === null || m < next)) next = m;
  }
  return next;
}
