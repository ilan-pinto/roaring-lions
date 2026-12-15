// GH-2377 (report-only): the tunnel trail scan (`trailStrengthFor`) and the marker scan (`markerSeeingRoute`), per tick, beside the
// whole tick, at 65, 150 and 300 living units. scaling-debts.md called both "immaterial at 65 units, real at the 300-unit target"
// with no figure behind it; this takes the figure.
//
//   npx tsx src/perf/tunnel-scan-cost.ts [--targets=65,150,300] [--ticks=200] [--warmup=20] [--runs=3]     (in tools/)
//
// The world is `three-units.ts`'s, imported unchanged: `beit_sahwan_outskirts` (a shipped map, 48x48) with its own 4 authored tunnel
// routes registered (as `sim-scaling.ts` does: `buildWorld` alone registers none, and both scans would cost nothing), the 10+10-type
// sandbox roster spawned in rings round each side's anchor, three-units.ts's fixed seed (20260827, printed). The KDF roster's
// `recon_drone` carries `mark_tunnel`, so the marker scan has real carriers. Nothing under packages/sim is edited: the two scans are
// wrapped from outside, on the Sim INSTANCE (TypeScript `private` is erased at runtime), and the wrap is never installed on the prototype.
//
// Two worlds per size, because the trail scan has two costs (the review of PR 2402):
//   none   the map as shipped. Three of its routes are pre_dug and nothing digs the fourth, so the trail grid stays empty and every
//          trail call takes the `density === 0` early skip: the window probe alone, the cheapest path.
//   spoil  a FIXTURE, the upper bound on SPOIL (not on placement: the force stays parked in rings): before every tick, every tile every route passes under is written to TRAIL_MAX (what a
//          route's dig leaves along its whole length, fresh). Each unit then pays a Set lookup and a line-of-sight ray for every
//          route tile in its window. The fixture writes the sim's trail grid from outside, in both passes alike; it is a measuring
//          rig, never a way to play.
// The output prints, per row, how many trail tiles were non-zero and how many trail calls found spoil, so the path timed is visible.
//
// Two passes per replicate, each on a FRESH world built the same way (the sim is deterministic, so both play the same ticks):
//   A  times `sim.tick()` alone (one clock pair a tick);
//   B  also wraps both scans (one clock pair a call).
// B's tick minus A's tick is the timer's own cost, printed beside the clock-pair cost measured on its own; the end hashes of A and B must
// match, or the run refuses (the wrap must not change what the sim does). A scan's share is its time over B's tick time.
//
// The figures are CPU time on whatever machine runs this, under whatever load it carries: the conditions block (commit, CPU, cores, load
// average) opens the output and the load average closes it. Quote the SHARES; a microsecond figure means nothing without its machine.
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { TRAIL_MAX, type Sim, type TunnelRouteJson } from '@lions/sim';
import { buildWorld, computeAnchors, createSpawner, spawnUpTo, livingCount } from './three-units';
import { NODE_ENV, conditionsBlock, formatLoad, readConditions } from './capture-conditions';

export const SCANS = ['trailStrengthFor', 'markerSeeingRoute'] as const;
export type Scan = (typeof SCANS)[number];

export interface ScanStats {
  /** Mean over the ticks, microseconds. */
  meanUs: number;
  /** Nearest-rank 95th percentile over the ticks, microseconds. */
  p95Us: number;
  /** The scan's total time over the whole ticks' total time, 0..1. */
  share: number;
}

/** Mean, p95 (nearest rank: the ceil(0.95 n)-th smallest) and share of one scan's per-tick times, given the whole tick's per-tick
 *  times over the same ticks. Both in milliseconds; the answer is in microseconds. */
export function scanStats(scanMs: readonly number[], tickMs: readonly number[]): ScanStats {
  if (scanMs.length === 0 || scanMs.length !== tickMs.length) throw new Error(`scanStats: ${scanMs.length} scan samples against ${tickMs.length} ticks`);
  const sorted = [...scanMs].sort((a, b) => a - b);
  const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
  const scanTotal = sum(scanMs);
  const tickTotal = sum(tickMs);
  return {
    meanUs: (scanTotal / scanMs.length) * 1000,
    p95Us: sorted[Math.ceil(0.95 * sorted.length) - 1] * 1000,
    share: tickTotal > 0 ? scanTotal / tickTotal : 0,
  };
}

export type Spoil = 'none' | 'spoil';
export const SEED_PRINTED = 20260827; // three-units.ts's SEED (not exported there); `world()` refuses if they part

interface PassResult {
  /** Trail calls that returned a strength above 0 (found spoil), over the timed ticks. */
  trailHits: number;
  /** Non-zero tiles of the trail grid after the last timed tick. */
  trailTiles: number;
  tickMs: number[];
  scanMs: Record<Scan, number[]>;
  calls: Record<Scan, number[]>;
  livingStart: number;
  livingEnd: number;
  hash: number;
}

function world(target: number): Sim {
  const { sim, map, typeOf } = buildWorld(target + 16);
  const seed = (sim as unknown as { seed: number }).seed;
  if (seed !== SEED_PRINTED) throw new Error(`tunnel-scan-cost: three-units.ts's seed is ${seed}, this tool prints ${SEED_PRINTED}`);
  const routes: TunnelRouteJson[] = map.tunnels.map((t) => ({ id: t.id, points: t.points, dig_tiles_per_s: t.digTilesPerS, pre_dug: t.preDug }));
  for (const r of routes) sim.addTunnel(r);
  const a = computeAnchors(map);
  spawnUpTo(sim, createSpawner(sim, typeOf, a.friendly, a.hostile), target);
  return sim;
}

interface SimInsides { trail: Uint8Array; tnTiles: Set<number>[] }

/** The `spoil` fixture: every tile any route passes under, at TRAIL_MAX. */
function stampSpoil(sim: Sim): void {
  const inside = sim as unknown as SimInsides;
  for (const tiles of inside.tnTiles) for (const t of tiles) inside.trail[t] = TRAIL_MAX;
}

function pass(target: number, warmup: number, ticks: number, wrapScans: boolean, spoil: Spoil): PassResult {
  const sim = world(target);
  const step = (): void => {
    if (spoil === 'spoil') stampSpoil(sim);
    sim.tick();
  };
  for (let i = 0; i < warmup; i++) step();
  let trailHits = 0;
  const acc: Record<Scan, number> = { trailStrengthFor: 0, markerSeeingRoute: 0 };
  const cnt: Record<Scan, number> = { trailStrengthFor: 0, markerSeeingRoute: 0 };
  if (wrapScans) {
    const inst = sim as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const name of SCANS) {
      const orig = inst[name];
      if (typeof orig !== 'function') throw new Error(`tunnel-scan-cost: no method ${name} on Sim -- the scan moved`);
      inst[name] = function timed(this: unknown, ...a: unknown[]): unknown {
        const t0 = performance.now();
        const r = orig.apply(this, a);
        acc[name] += performance.now() - t0;
        cnt[name]++;
        if (name === 'trailStrengthFor' && (r as number) > 0) trailHits++;
        return r;
      };
    }
  }
  const out: PassResult = { trailHits: 0, trailTiles: 0, tickMs: [], scanMs: { trailStrengthFor: [], markerSeeingRoute: [] }, calls: { trailStrengthFor: [], markerSeeingRoute: [] }, livingStart: livingCount(sim), livingEnd: 0, hash: 0 };
  for (let t = 0; t < ticks; t++) {
    for (const s of SCANS) { acc[s] = 0; cnt[s] = 0; }
    if (spoil === 'spoil') stampSpoil(sim); // outside the timed span
    const t0 = performance.now();
    sim.tick();
    out.tickMs.push(performance.now() - t0);
    for (const s of SCANS) { out.scanMs[s].push(acc[s]); out.calls[s].push(cnt[s]); }
  }
  out.livingEnd = livingCount(sim);
  out.trailHits = trailHits;
  out.trailTiles = (sim as unknown as SimInsides).trail.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0);
  if (wrapScans) for (const s of SCANS) if (out.calls[s].every((c) => c === 0)) throw new Error(`tunnel-scan-cost: the wrap saw no call of ${s} in ${ticks} ticks: the reading would be vacuous (inlined, renamed, or no route)`);
  out.hash = sim.hash();
  return out;
}

/** The cost of one `performance.now()` pair plus an add, microseconds: what the wrap adds per call. */
function clockPairUs(n = 200_000): number {
  let sink = 0;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) { const a = performance.now(); sink += performance.now() - a; }
  const us = ((performance.now() - t0) / n) * 1000;
  if (sink < 0) console.log(sink); // keep the loop
  return us;
}

const argOf = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

function main(): void {
  for (const line of conditionsBlock(readConditions('CPU only (Node, no browser, no renderer, no GPU)', NODE_ENV))) console.log(line);
  const targets = (argOf('targets') ?? '65,150,300').split(',').map((s) => Number.parseInt(s, 10));
  const ticks = Number.parseInt(argOf('ticks') ?? '200', 10);
  const warmup = Number.parseInt(argOf('warmup') ?? '20', 10);
  const runs = Number.parseInt(argOf('runs') ?? '3', 10);
  const pairUs = clockPairUs();
  console.log('');
  console.log(`World: beit_sahwan_outskirts (48x48), its 4 authored tunnel routes, three-units.ts's roster, seed ${SEED_PRINTED}; ${warmup} warmup + ${ticks} timed ticks; ${runs} replicate(s) per size and world, each a fresh world per pass; samples pooled.`);
  console.log(`Clock pair (performance.now() twice and an add): ${pairUs.toFixed(3)} us; times the calls a tick, that is the wrap's own cost (B - A is printed but is below this machine's noise).`);
  console.log('');
  console.log('| world | units spawned | living (start..end) | trail tiles non-zero | trail calls/tick (found spoil) | tick A mean / p95 ms | tick B mean ms | B - A ms | trail mean / p95 us | trail share | marker calls/tick | marker mean / p95 us | marker share | both share |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const spoil of ['none', 'spoil'] as const) for (const target of targets) {
    const A: PassResult[] = [];
    const B: PassResult[] = [];
    for (let r = 0; r < runs; r++) {
      A.push(pass(target, warmup, ticks, false, spoil));
      B.push(pass(target, warmup, ticks, true, spoil));
      if (A[r].hash !== B[r].hash) throw new Error(`tunnel-scan-cost: the wrapped run's hash ${B[r].hash} is not the bare run's ${A[r].hash}: the wrap changed the sim`);
    }
    const tickA = A.flatMap((p) => p.tickMs);
    const tickB = B.flatMap((p) => p.tickMs);
    const sortedA = [...tickA].sort((a, b) => a - b);
    const p95A = sortedA[Math.ceil(0.95 * sortedA.length) - 1];
    const st = Object.fromEntries(SCANS.map((s) => [s, scanStats(B.flatMap((p) => p.scanMs[s]), tickB)])) as Record<Scan, ScanStats>;
    const calls = (s: Scan): string => mean(B.flatMap((p) => p.calls[s])).toFixed(1);
    const both = scanStats(B.flatMap((p) => p.scanMs.trailStrengthFor.map((v, i) => v + p.scanMs.markerSeeingRoute[i])), tickB).share;
    const pc = (x: number): string => `${(x * 100).toFixed(2)}%`;
    console.log(
      `| ${spoil} | ${target} | ${B[0].livingStart}..${B[0].livingEnd} | ${B[0].trailTiles} | ${calls('trailStrengthFor')} (${(mean(B.map((p) => p.trailHits)) / ticks).toFixed(1)}) | ${mean(tickA).toFixed(3)} / ${p95A.toFixed(3)} | ${mean(tickB).toFixed(3)} | ${(mean(tickB) - mean(tickA)).toFixed(3)} | ${st.trailStrengthFor.meanUs.toFixed(1)} / ${st.trailStrengthFor.p95Us.toFixed(1)} | ${pc(st.trailStrengthFor.share)} | ${calls('markerSeeingRoute')} | ${st.markerSeeingRoute.meanUs.toFixed(1)} / ${st.markerSeeingRoute.p95Us.toFixed(1)} | ${pc(st.markerSeeingRoute.share)} | ${pc(both)} |`
    );
  }
  console.log('');
  console.log('Share = the scan\'s time over the wrapped (B) tick\'s. The 20 Hz tick budget is 50 ms (invariant 1).');
  console.log(`Load average at the end: ${formatLoad(NODE_ENV)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
