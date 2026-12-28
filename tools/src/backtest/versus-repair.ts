// The repair arm of the versus probe (GH-3191, part of GH-10): what the ordered
// repair would do to versus fairness IF it were open.
//
// REPORT-ONLY. The order stays CLOSED in every room: `versusRoster` strips the
// D9's `repair` block and `validateCommand` refuses the order, and nothing here
// touches either. The open arm puts the block back on the D9's unit type of ONE
// probe world, in memory, after the world is built. The demo squad stays
// stripped: the question is the D9's.
//
// Cells: every room the lobby offers (`allComputerCells`: the open maps, each
// pairing, annihilation and the win modes read fair) in which a side fields a
// D9. Each cell plays its room's own world with the game the probe already
// plays there: a mirror annihilation on the placed forces with the room's cap
// and aircraft-only rule, a KDF-v-Sarim annihilation as the skirmish economy,
// a win mode through `playMode` (a flag room with the set-up the lobby plays).
//
// THE RULE (the result is about this rule, not about a human player). Once a
// second, each D9 with no job takes the nearest own vehicle, however far, that
// the sim would accept (`canRepairHull`: a part knocked out, or below the
// repair's hit-point ceiling) and that has no armed enemy within
// REPAIR_SAFE_TILES. The hull is halted where it stands, and it and the D9 are
// left out of the side's orders until the job ends. An armed enemy coming
// within REPAIR_SAFE_TILES of the hull ends the job (the D9 is halted) and both
// rejoin at the side's next re-order. The rule reads the sim's truth, spotted
// or not, as the probe's march does. It was picked for how OFTEN it uses the
// order without working under fire, read on seeds outside the report's.
//
//   pnpm versus:probe -- --repair --list
//   pnpm versus:probe -- --repair --job=<cell>:<closed|open> --seeds=192 --seed-from=90000 --out=<dir>
//   pnpm versus:probe -- --repair --report=<dir>
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Sim, type Command, type SimEvent } from '@lions/sim';
import { units, type MapId } from '@lions/data';
import { matchCapTicks } from '@lions/net';
import { allComputerCells } from '../../../packages/app/src/net/computer/open-cells';
import { buildMatchWorld } from '../../../packages/app/src/net/match-world';
import { DECIDE_EVERY_TICKS, FAIR_MAX_PERCENT, play, playEconomy, roomConfig, seedOf, type Arrangement, type ProbeLayer } from './versus-probe';
import { READY_S_DEFAULT, modeConfig, playMode } from './versus-modes';

export const REPAIR_UNIT = 'dozer_d9';
export const REPAIR_SAFE_TILES = 10;

/** Q16.16 one: the sim's hit points and positions are read raw. */
const ONE = 65536;

export interface RepairRead {
  /** Times the rule gave the order: the vehicle halted and the D9 sent. Each one changes the game, whether a job starts or not. */
  ordered: number;
  /** Jobs the sim took up. An order can end without one: the D9 killed in the tick it was ordered. */
  started: number;
  /** Jobs that ended with the hull whole (`repaired`, step `done`, by that D9). */
  finished: number;
  /** Knocked-out parts put back (`repaired`, steps `gear` and `gun`). */
  parts: number;
  /** Interrupted: an armed enemy came near and the rule called the D9 off. */
  released: number;
  /** Interrupted: the D9 or the hull was lost. */
  lost: number;
  /** Interrupted some other way (the sim ended the job: no way to the hull, the D9 routed, the hull recovered on its own). */
  other: number;
  /** Jobs still running when the game was decided. */
  running: number;
  /** Hit points hulls gained while a D9 was in place on them. It includes what the crew's own field recovery gave in that time. */
  hp: number;
}

interface Job {
  d9: number;
  hull: number;
  started: boolean;
  released: boolean;
  done: boolean;
  lastHp: number;
}

/** The D9's repair job as the sim's OWN loader reads the shipped file, so no number is recomputed here. */
function shippedRepairJob(): Sim['unitTypes'][number]['repair'] {
  const scratch = new Sim({ seed: 1, width: 8, height: 8, capacity: 1 });
  const t = scratch.addUnitType((units as Record<string, unknown>)[REPAIR_UNIT] as never);
  const job = scratch.unitTypes[t].repair;
  if (job === null) throw new Error(`versus repair: the shipped ${REPAIR_UNIT} has no repair block`);
  return job;
}

export class RepairPlan implements ProbeLayer {
  private readonly jobs = new Map<number, Job>();
  private readonly held = new Set<number>();
  private send: (c: Command) => void = () => {
    throw new Error('versus repair: the plan was never started');
  };
  private readonly counts = { ordered: 0, started: 0, finished: 0, parts: 0, released: 0, lost: 0, other: 0, hpRaw: 0 };

  /** `rule: false` is the inertness CONTROL: the block is back and nobody orders it. */
  constructor(private readonly rule: boolean = true) {}

  start(sim: Sim): void {
    const job = shippedRepairJob();
    let found = 0;
    for (const t of sim.unitTypes) {
      if (t.id !== REPAIR_UNIT) continue;
      (t as { repair: typeof job }).repair = job;
      found++;
    }
    if (found === 0) throw new Error(`versus repair: this world registers no ${REPAIR_UNIT}`);
    // The probe's scripts order whole groups; a held unit is taken out of each, or the next re-order would end the job.
    const raw = sim.queueCommand.bind(sim);
    this.send = raw;
    sim.queueCommand = (c: Command): void => {
      if (this.held.size === 0 || !('ids' in c)) return raw(c);
      const ids = c.ids.filter((id) => !this.held.has(id));
      if (ids.length === c.ids.length) return raw(c);
      if (ids.length > 0) raw({ ...c, ids });
    };
  }

  beforeTick(sim: Sim): void {
    if (!this.rule || sim.tickCount % DECIDE_EVERY_TICKS !== 0) return;
    for (const job of this.jobs.values()) {
      if (job.released || !enemyNear(sim, job.hull)) continue;
      job.released = true;
      this.send({ kind: 'halt', ids: [job.d9] });
    }
    for (let d9 = 0; d9 < sim.entityCount; d9++) {
      if (sim.state.alive[d9] !== 1 || sim.unitTypes[sim.state.typeIdx[d9]].id !== REPAIR_UNIT) continue;
      if (this.jobs.has(d9) || this.held.has(d9)) continue;
      const hull = this.pick(sim, d9);
      if (hull < 0) continue;
      this.send({ kind: 'halt', ids: [hull] });
      this.send({ kind: 'repair', ids: [d9], target: hull });
      this.counts.ordered++;
      this.held.add(d9).add(hull);
      this.jobs.set(d9, { d9, hull, started: false, released: false, done: false, lastHp: sim.state.hp[hull] });
    }
  }

  afterTick(sim: Sim, events: readonly SimEvent[]): void {
    for (const job of [...this.jobs.values()]) {
      for (const e of events) {
        if (e.kind !== 'repaired' || e.by !== job.d9 || e.entity !== job.hull) continue;
        if (e.step === 'done') job.done = true;
        else this.counts.parts++;
      }
      const on = sim.repairTargetOf(job.d9) === job.hull;
      if (!job.started && (on || job.done)) {
        job.started = true;
        this.counts.started++;
      }
      const hp = sim.state.hp[job.hull];
      if (sim.repairJobOf(job.hull)?.by === job.d9) this.counts.hpRaw += Math.max(0, hp - job.lastHp);
      job.lastHp = hp;
      if (on) continue;
      if (job.started) {
        if (job.done) this.counts.finished++;
        else if (job.released) this.counts.released++;
        else if (sim.state.alive[job.d9] !== 1 || sim.state.alive[job.hull] !== 1) this.counts.lost++;
        else this.counts.other++;
      }
      this.jobs.delete(job.d9);
      this.held.delete(job.d9);
      this.held.delete(job.hull);
    }
  }

  read(): RepairRead {
    const { hpRaw, ...c } = this.counts;
    return { ...c, running: [...this.jobs.values()].filter((j) => j.started).length, hp: Math.round(hpRaw / ONE) };
  }

  private pick(sim: Sim, d9: number): number {
    const s = sim.state;
    let best = -1;
    let bestD = Number.POSITIVE_INFINITY;
    for (let h = 0; h < sim.entityCount; h++) {
      if (h === d9 || s.alive[h] !== 1 || s.side[h] !== s.side[d9] || this.held.has(h)) continue;
      const d = tilesBetween(sim, d9, h);
      if (d >= bestD) continue;
      if (!sim.canRepairHull(d9, h) || enemyNear(sim, h)) continue;
      best = h;
      bestD = d;
    }
    return best;
  }
}

const tilesBetween = (sim: Sim, a: number, b: number): number =>
  Math.hypot(sim.state.posX[a] - sim.state.posX[b], sim.state.posY[a] - sim.state.posY[b]) / ONE;

/** Whether a living, armed, standing enemy of `i` is within REPAIR_SAFE_TILES of it. */
function enemyNear(sim: Sim, i: number): boolean {
  const s = sim.state;
  for (let e = 0; e < sim.entityCount; e++) {
    if (s.alive[e] !== 1 || s.side[e] === s.side[i] || s.tunnelIn[e] >= 0 || sim.isDown(e)) continue;
    const u = (units as Record<string, { weapons?: readonly unknown[] } | undefined>)[sim.unitTypes[s.typeIdx[e]].id];
    if ((u?.weapons?.length ?? 0) > 0 && tilesBetween(sim, e, i) <= REPAIR_SAFE_TILES) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Cells and games
// ---------------------------------------------------------------------------

export type RepairMode = 'annihilation' | 'camp' | 'points' | 'flag';
export interface RepairCell {
  map: MapId;
  mode: RepairMode;
  /** Factions by END, friendly (west) first. */
  arr: Arrangement;
}

const ARR_OF = { mirror: ['kdf', 'kdf'], kdf: ['kdf', 'sarim'], sarim: ['sarim', 'kdf'] } as const;

export const cellLabel = (c: RepairCell): string => `${c.map} ${c.mode} ${c.arr.join('/')}`;

/** A cell's room world, as built (no tick run). */
function roomOf(c: RepairCell, seed: number) {
  return buildMatchWorld(c.mode === 'annihilation' ? roomConfig(c.map, c.arr, seed) : modeConfig(c.map, c.mode, seed, c.arr, true));
}

/** Every offered room in which some side fields a D9, in the lobby list's order. */
export function repairCells(): RepairCell[] {
  return allComputerCells()
    .map((o): RepairCell => ({ map: o.map as MapId, mode: o.winMode ?? 'annihilation', arr: ARR_OF[o.matchup] }))
    .filter((c) => {
      const w = roomOf(c, seedOf(0));
      for (let i = 0; i < w.sim.entityCount; i++) if (w.sim.unitTypes[w.sim.state.typeIdx[i]].id === REPAIR_UNIT) return true;
      return false;
    });
}

export interface CellGame {
  seed: number;
  /** The winning END (0 west, 1 east), or null for a draw. */
  winner: 0 | 1 | null;
  by: string;
  ticks: number;
  repair?: RepairRead;
}

export interface CellOptions {
  /** A probe's read of each tick (a test's hash). */
  onTick?: (sim: Sim) => void;
  /** CONTROL: a layer in place of the arm's own. */
  layer?: RepairPlan;
}

/** One game of a cell. Closed is the shipped room: no layer at all. */
export function playCell(c: RepairCell, seed: number, open: boolean, o: CellOptions = {}): CellGame {
  const plan = o.layer ?? (open ? new RepairPlan() : undefined);
  const extra = { ...(plan ? { layer: plan } : {}), ...(o.onTick ? { onTick: o.onTick } : {}) };
  const g =
    c.mode !== 'annihilation'
      ? playMode(c.map, c.mode, seed, { arr: c.arr, flagSetup: true, readyS: READY_S_DEFAULT, ...extra })
      : c.arr[0] === c.arr[1]
        ? play(c.map, c.arr, seed, { capTicks: matchCapTicks(c.map), airOnly: true, ...extra })
        : playEconomy(c.map, c.arr, seed, { capTicks: matchCapTicks(c.map), ...extra });
  return { seed, winner: g.winner, by: g.by, ticks: g.ticks, ...(plan ? { repair: plan.read() } : {}) };
}

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

export interface CellFile {
  cell: string;
  open: boolean;
  games: CellGame[];
}

const pct = (n: number, of: number): string => (of === 0 ? '-' : ((100 * n) / of).toFixed(1));
const within = (top: number, of: number): boolean => top * 100 <= FAIR_MAX_PERCENT * of;
const winsOf = (games: readonly CellGame[]): [number, number, number] => [
  games.filter((g) => g.winner === 0).length,
  games.filter((g) => g.winner === 1).length,
  games.filter((g) => g.winner === null).length,
];

export interface CellRead {
  cell: string;
  n: number;
  /** west, east, draws. */
  closed: [number, number, number];
  open: [number, number, number];
  /** Seeds whose winner moved west to east, east to west, or to or from a draw. */
  flips: { toEast: number; toWest: number; draw: number };
  /** The exact two-sided sign test on the east-west flips: how often a fair coin would lean at least this far. */
  p: number;
  /** `p` below 0.05. Across 32 cells about one or two pass this by luck alone. */
  beyondChance: boolean;
  seconds: [number, number];
  repair: RepairRead;
}

/** The exact two-sided sign test: the chance that `a + b` fair coins split at least as unevenly as `a` to `b`. */
function signTest(a: number, b: number): number {
  const n = a + b;
  if (n === 0) return 1;
  let term = 0.5 ** n;
  let tail = 0;
  for (let k = 0; k <= Math.min(a, b); k++) {
    tail += term;
    term *= (n - k) / (k + 1);
  }
  return Math.min(1, 2 * tail);
}

/** One cell, the two arms read seed against seed. Throws when the files cannot be compared. */
export function readCell(closed: CellFile, open: CellFile): CellRead {
  if (closed.cell !== open.cell || closed.open || !open.open) throw new Error(`versus repair: not the two arms of one cell (${closed.cell}, ${open.cell})`);
  if (closed.games.length !== open.games.length || closed.games.some((g, i) => g.seed !== open.games[i].seed)) throw new Error(`versus repair: ${closed.cell}: the arms played different seeds`);
  const repair: RepairRead = { ordered: 0, started: 0, finished: 0, parts: 0, released: 0, lost: 0, other: 0, running: 0, hp: 0 };
  const flips = { toEast: 0, toWest: 0, draw: 0 };
  closed.games.forEach((c, i) => {
    const o = open.games[i];
    if (o.repair === undefined) throw new Error(`versus repair: ${closed.cell}: an open game carries no repair counts`);
    for (const k of Object.keys(repair) as (keyof RepairRead)[]) repair[k] += o.repair[k];
    // With no order the rule changed nothing, so the two games must be the same game.
    if (o.repair.ordered === 0 && (o.winner !== c.winner || o.ticks !== c.ticks || o.by !== c.by)) throw new Error(`versus repair: ${closed.cell} seed ${c.seed}: no repair ordered, yet the arms differ`);
    if (c.winner === o.winner) return;
    if (c.winner === null || o.winner === null) flips.draw++;
    else if (o.winner === 1) flips.toEast++;
    else flips.toWest++;
  });
  const mean = (g: readonly CellGame[]): number => Math.round(g.reduce((s, x) => s + x.ticks, 0) / g.length / 20);
  return {
    cell: closed.cell,
    n: closed.games.length,
    closed: winsOf(closed.games),
    open: winsOf(open.games),
    flips,
    p: signTest(flips.toEast, flips.toWest),
    beyondChance: signTest(flips.toEast, flips.toWest) < 0.05,
    seconds: [mean(closed.games), mean(open.games)],
    repair,
  };
}

const share = (w: readonly number[], n: number): string => `${pct(w[0], n)} / ${pct(w[1], n)}${w[2] > 0 ? ` (${w[2]} drawn)` : ''}`;
const bar = (w: readonly number[], n: number): string => (within(Math.max(w[0], w[1]), n) ? 'within' : 'OUTSIDE');

/** The report's tables, in markdown. A faction cell is read by END here and by FACTION in the pooled table. */
export function table(reads: readonly CellRead[]): string {
  const out = [
    '| Cell (west/east) | Closed west / east % | Bar | Open west / east % | Bar | Winner moved W→E / E→W / draw | p | Length s closed / open | Repairs ordered / started / finished / interrupted (called off, lost, other) / running | Parts | Hull points | Read |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of reads) {
    const x = r.repair;
    const verdict = x.finished === 0 ? 'no sample' : r.beyondChance ? 'moved' : 'no move beyond chance';
    out.push(
      `| ${r.cell} | ${share(r.closed, r.n)} | ${bar(r.closed, r.n)} | ${share(r.open, r.n)} | ${x.finished === 0 ? 'no sample' : bar(r.open, r.n)} | ${r.flips.toEast} / ${r.flips.toWest} / ${r.flips.draw} | ${r.p < 0.001 ? '<0.001' : r.p.toFixed(3)} | ${r.seconds[0]} / ${r.seconds[1]} | ${x.ordered} / ${x.started} / ${x.finished} / ${x.released + x.lost + x.other} (${x.released}, ${x.lost}, ${x.other}) / ${x.running} | ${x.parts} | ${x.hp} | ${verdict} |`,
    );
  }
  const pooled = new Map<string, { n: number; closed: [number, number, number]; open: [number, number, number]; finished: number }>();
  for (const r of reads) {
    const [map, mode, arr] = r.cell.split(' ');
    if (arr === 'kdf/kdf') continue;
    const key = `${map} ${mode} KDF v Sarim`;
    const p = pooled.get(key) ?? { n: 0, closed: [0, 0, 0] as [number, number, number], open: [0, 0, 0] as [number, number, number], finished: 0 };
    const kdf = arr === 'kdf/sarim' ? 0 : 1;
    p.n += r.n;
    for (const [into, from] of [[p.closed, r.closed], [p.open, r.open]] as const) {
      into[0] += from[kdf];
      into[1] += from[1 - kdf];
      into[2] += from[2];
    }
    p.finished += r.repair.finished;
    pooled.set(key, p);
  }
  out.push('', '| Both spawn orders together | Games | Closed KDF / Sarim % | Bar | Open KDF / Sarim % | Bar |', '|---|---|---|---|---|---|');
  for (const [key, p] of pooled) out.push(`| ${key} | ${p.n} | ${share(p.closed, p.n)} | ${bar(p.closed, p.n)} | ${share(p.open, p.n)} | ${p.finished === 0 ? 'no sample' : bar(p.open, p.n)} |`);
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------------

const flag = (args: readonly string[], name: string): string | undefined => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

export function repairMain(args: readonly string[]): number {
  const cells = repairCells();
  if (args.includes('--list')) {
    cells.forEach((c, i) => console.log(`${i} ${cellLabel(c)}`));
    return 0;
  }
  const dir = flag(args, 'report');
  if (dir !== undefined) {
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as CellFile);
    const reads = cells.map((c) => {
      const of = (open: boolean): CellFile => {
        const hit = files.find((f) => f.cell === cellLabel(c) && f.open === open);
        if (hit === undefined) throw new Error(`versus repair: no ${open ? 'open' : 'closed'} file for ${cellLabel(c)}`);
        return hit;
      };
      return readCell(of(false), of(true));
    });
    console.log(table(reads));
    return 0;
  }
  const job = /^(\d+):(closed|open)$/.exec(flag(args, 'job') ?? '');
  const out = flag(args, 'out');
  const seeds = Number(flag(args, 'seeds'));
  const from = Number(flag(args, 'seed-from'));
  if (job === null || out === undefined || !Number.isInteger(seeds) || seeds < 1 || !Number.isInteger(from) || from < 0) {
    throw new Error('versus repair: --list, --report=<dir>, or --job=<cell>:<closed|open> --seeds=<n> --seed-from=<n> --out=<dir>');
  }
  const c = cells[Number(job[1])];
  if (c === undefined) throw new Error(`versus repair: no cell ${job[1]} (--list prints them)`);
  const open = job[2] === 'open';
  const path = join(out, `cell${job[1].padStart(2, '0')}-${job[2]}-${from}-${seeds}.json`);
  if (existsSync(path)) return 0; // resumable: a finished job is not played twice
  const games: CellGame[] = [];
  for (let n = from; n < from + seeds; n++) games.push(playCell(c, seedOf(n), open));
  mkdirSync(out, { recursive: true });
  writeFileSync(`${path}.part`, JSON.stringify({ cell: cellLabel(c), open, games } satisfies CellFile));
  renameSync(`${path}.part`, path);
  console.log(`${cellLabel(c)} ${job[2]}: ${games.length} games`);
  return 0;
}
