// GH-2958 part 2, the measurement the stall rule waits on: how much stalled time does an HONEST slow computer cost a room?
//
// REPORT-ONLY. Two steps.
// 1. The sim's own cost per tick, measured: whole versus games in Node (the versus probe's own `play`, placed forces on
//    every open map and the economy world on every map with a rules file), every `Sim.tick` timed on the wall clock.
// 2. The room as a slow seat would hold it, modelled: those costs, multiplied by a slowdown factor, replayed through the
//    client's frame loop (`catchUpTicks`: 4 ticks a frame, as many as fit 12 ms when more than 8 behind; an ack every
//    10th tick; the frame as long as its render plus its ticks, never under 1/60 s), against the room's clock (a frame
//    every 50 ms, stalled while the seat's ack is `STALL_BEHIND_TICKS` or more behind). The answer is the room's stalled
//    seconds over the game, for each slowdown and render time.
//
// What it cannot say: the factor between this machine and a slow one (printed as a range, not measured), garbage
// collection and asset loads in a browser (a hitch longer than about 2 s stalls the room for the rest of it), the
// network (an ack's trip is taken as 0), and a hidden tab (part 1 keeps a hidden seat running).
import { performance } from 'node:perf_hooks';
import { Sim } from '@lions/sim';
import { STALL_BEHIND_TICKS } from '../../../packages/worker/src/match/room-core';
import { ACK_EVERY } from '@lions/net';
import { catchUpTicks, tickCostEma, INITIAL_TICK_COST_MS } from '../../../packages/app/src/net/catch-up';
import { play, seedOf, type Arrangement } from '../backtest/versus-probe';

const TICK_MS = 50;

// ---- 1. the measured cost per tick ----
let costs: number[] = [];
const tick = Sim.prototype.tick;
Sim.prototype.tick = function timed(this: Sim, ...args: Parameters<Sim['tick']>) {
  const t0 = performance.now();
  const out = tick.apply(this, args);
  costs.push(performance.now() - t0);
  return out;
};

interface Game { label: string; costs: number[] }
const arg = (name: string, fallback: string): string => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const SEEDS = Number(arg('seeds', '1'));
const CAP = Number(arg('cap', String(10 * 60 * 20)));
const PLACED = arg('placed', 'beit_sahwan_outskirts,tel_marum,wadi_tarfan,milh_flats,rujm_sawda,wadi_tarfan_l,milh_flats_l,long_crest').split(',').filter(Boolean);
const ECONOMY = arg('economy', 'tel_marum,wadi_tarfan,rujm_sawda,wadi_tarfan_l,milh_flats_l,long_crest').split(',').filter(Boolean);

const games: Game[] = [];
function run(label: string, f: () => unknown): void {
  costs = [];
  const t0 = performance.now();
  f();
  games.push({ label, costs });
  process.stderr.write(`${label}: ${costs.length} ticks in ${((performance.now() - t0) / 1000).toFixed(1)} s\n`);
}
const MIRROR: Arrangement = ['kdf', 'kdf'];
const KS: Arrangement = ['kdf', 'sarim'];
const SK: Arrangement = ['sarim', 'kdf'];
for (let n = 0; n < SEEDS; n++) {
  for (const map of PLACED) run(`${map} placed kdf/kdf s${n}`, () => play(map as never, MIRROR, seedOf(n), { capTicks: CAP }));
  for (const map of ECONOMY) for (const arr of [KS, SK]) {
    try {
      run(`${map} economy ${arr.join('/')} s${n}`, () => play(map as never, arr, seedOf(n), { economy: true, capTicks: CAP }));
    } catch (e) {
      process.stderr.write(`${map} economy ${arr.join('/')}: skipped (${e instanceof Error ? e.message : String(e)})\n`);
    }
  }
}

const q = (xs: number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
};
const windowMax = (xs: number[], w: number): number => {
  let sum = 0;
  let best = 0;
  for (let i = 0; i < xs.length; i++) {
    sum += xs[i] ?? 0;
    if (i >= w) sum -= xs[i - w] ?? 0;
    best = Math.max(best, sum);
  }
  return best;
};

// ---- 2. the room against a slow seat, modelled ----
/** The room's stalled seconds while a seat whose tick costs `k` times these, and whose frame renders in `renderMs`, plays
 *  the game through. */
export function stalledSeconds(c: readonly number[], k: number, renderMs: number): { stalledS: number; gameS: number; longestS: number } {
  const n = c.length;
  let now = 0;
  let minted = 0; // frames the room has sent
  let ran = 0; // frames the seat has run
  let lastAck = -1;
  let nextMint = 0;
  let stalled = 0;
  let stallFrom: number | null = null;
  let longest = 0;
  let ema = INITIAL_TICK_COST_MS;
  // The room's clock: a frame every 50 ms unless the seat's ack is STALL_BEHIND_TICKS behind (stallFor's `behind`).
  const advanceRoom = (to: number): void => {
    while (nextMint <= to && minted < n) {
      const behind = minted - 1 - lastAck >= STALL_BEHIND_TICKS;
      if (behind) {
        if (stallFrom === null) stallFrom = nextMint;
        nextMint += TICK_MS;
        continue;
      }
      if (stallFrom !== null) { const s = nextMint - stallFrom; stalled += s; longest = Math.max(longest, s); stallFrom = null; }
      minted++;
      nextMint += TICK_MS;
    }
  };
  while (ran < n) {
    advanceRoom(now);
    const held = minted - ran;
    const cap = catchUpTicks(held, ema);
    let work = 0;
    for (let i = 0; i < cap && ran < minted; i++) {
      const cost = (c[ran] ?? 0) * k;
      work += cost;
      ema = tickCostEma(ema, cost);
      if (ran % ACK_EVERY === ACK_EVERY - 1) lastAck = ran;
      ran++;
    }
    // A frame is never shorter than the display's, and a long one ends on the next vsync.
    const frame = Math.max(1000 / 60, renderMs + work);
    now += Math.ceil(frame / (1000 / 60)) * (1000 / 60);
    if (held === 0 && minted >= n) break;
  }
  if (stallFrom !== null) { const s = now - stallFrom; stalled += s; longest = Math.max(longest, s); }
  return { stalledS: stalled / 1000, gameS: now / 1000, longestS: longest / 1000 };
}

const fmt = (x: number, d = 2): string => x.toFixed(d);
console.log('\n## 1. Sim cost per tick on this machine (ms)\n');
console.log('| game | ticks | p50 | p95 | p99 | max | worst 40-tick sum |');
console.log('|---|---:|---:|---:|---:|---:|---:|');
for (const g of games) console.log(`| ${g.label} | ${g.costs.length} | ${fmt(q(g.costs, 0.5))} | ${fmt(q(g.costs, 0.95))} | ${fmt(q(g.costs, 0.99))} | ${fmt(Math.max(...g.costs))} | ${fmt(windowMax(g.costs, STALL_BEHIND_TICKS), 0)} |`);

const KS_LIST = arg('k', '1,2,4,6,8,12').split(',').map(Number);
const RENDER = arg('render', '16.7,33,50,100').split(',').map(Number);
console.log('\n## 2. Room stalled seconds over the game, worst game per cell (k = slowdown of the sim against this machine, render = ms a frame draws)\n');
console.log(`| k \\ render | ${RENDER.map((r) => `${r} ms`).join(' | ')} |`);
console.log(`|---|${RENDER.map(() => '---:').join('|')}|`);
for (const k of KS_LIST) {
  const cells = RENDER.map((r) => {
    let worst = { stalledS: 0, gameS: 0, longestS: 0, label: '' };
    for (const g of games) {
      const s = stalledSeconds(g.costs, k, r);
      if (s.stalledS > worst.stalledS) worst = { ...s, label: g.label };
    }
    return `${fmt(worst.stalledS, 1)} s (longest ${fmt(worst.longestS, 1)} s)`;
  });
  console.log(`| ${k} | ${cells.join(' | ')} |`);
}
