// A vehicle whose order ends short because a stopped hull would overlap it at its goal (GH-2962). REPORT-ONLY.
// Run: pnpm contact-stop:probe                       the isolated case, real hulls (seconds)
//      pnpm contact-stop:probe -- --missions=<seed>  every winning plan of `pnpm playtest` on that seed (minutes)
//      pnpm contact-stop:probe -- --versus=<a>..<b>  every offered versus cell, placed forces, seeds a to b
//      --json=<path> writes a run's records; --report=<a.json>,<b.json> adds several up.
//
// TWO readings, because the obvious one cannot see the fault:
//   - a CONTACT STOP: the B+ rule of GH-421 ended a vehicle's leg where it stood (`sepDiag` kind 2). The order is gone
//     afterwards (`moving` 0), so nothing that looks for a live order will find it. B+ also does this ON PURPOSE, so
//     each stop is classed (`StopClass`) and only a goal BEYOND a parked hull and clear of it is the issue's case.
//   - a STALL: a vehicle with a live order that has not moved for 10 s beside a stationary hull (the count the issue
//     asks for), classed by the sim's own reason for holding it.
// The hook is a read of a finished tick. Float maths is fine here: this file is a tool, never the sim.
import { readFileSync, writeFileSync } from 'node:fs';
import { FM_DUTY_WAIT, ONE, Sim, TICKS_PER_SECOND, fx, type UnitTypeJson } from '@lions/sim';
import { units, type MapId } from '@lions/data';
import { isMain } from '../../is-main.mjs';
import { capsuleOverlap, hullCapsule } from '../../../packages/sim/src/separation';

export const STALL_TICKS = 10 * TICKS_PER_SECOND;
/** "Beside": centres within the two hulls' reach plus this, in tiles. */
export const BESIDE_SLACK = 0.5;

/**
 * `shared goal`: the blocker is bound for (or stopped on) the same goal tile: the queue B+ is there to make.
 * `taken spot`: the goal point is inside the blocker's body, so nobody could stand there.
 * `beyond`: neither, and the goal is on the far side of the blocker: the issue's case.
 * `near side`: neither, and the goal is short of it (the mover's own hull at the goal would have touched it).
 */
export type StopClass = 'shared goal' | 'taken spot' | 'beyond' | 'near side';

export interface Stop {
  unit: string;
  /** The entity: a bot that re-orders logs the same vehicle again, so distinct vehicles are counted too. */
  id: number;
  side: number;
  /** Tiles from where it ended to the goal of the leg that was cut. */
  short: number;
  /** The goal lay beyond the blocker, seen from where the mover ended. */
  past: boolean;
  cls: StopClass;
  blocker: 'hull' | 'hulk' | 'foot';
  friendly: boolean;
  attackMove: boolean;
  /** A queued leg followed, so the unit is still under orders. */
  ordered: boolean;
}

export interface Stall {
  unit: string;
  why: 'fighting' | 'waiting-formation' | 'disabled' | 'pinned' | 'at-work' | 'other';
  /** Where to look: the unit, the tick, its valve count, and where it stood and was bound, in tiles. */
  id: number;
  tick: number;
  sepWait: number;
  x: number;
  y: number;
  gx: number;
  gy: number;
}

/** A vehicle that came to rest (its order ended) with its body inside another stationary vehicle's. `depth` in tiles. */
export interface RestOverlap {
  unit: string;
  id: number;
  with: string;
  depth: number;
}

/** What one game yielded. */
export interface GameRecord {
  name: string;
  /** The mission or the versus map: what "how many places" counts. */
  group: string;
  /** A mission run that did not end as its plan expects (other seeds than the pinned one). */
  offPlan: boolean;
  /** Times a vehicle went from standing to under a move order. */
  spells: number;
  stops: Stop[];
  stalls: Stall[];
  /** Times a vehicle's order ended and it stood. */
  rests: number;
  overlaps: RestOverlap[];
  /** Pairs of stationary vehicles whose bodies overlap at the last sampled tick, however they got there. */
  overlapPairsAtEnd: number;
}

/** The private columns the tracker reads. */
interface Columns {
  goalX: Int32Array;
  goalY: Int32Array;
  attackMove: Uint8Array;
  engaging: Uint8Array;
  fmDuty: Uint8Array;
  brace: Uint8Array;
}

/** Feed it every finished tick of one sim. */
export class ContactTracker {
  readonly stops: Stop[] = [];
  readonly stalls: Stall[] = [];
  spells = 0;
  rests = 0;
  readonly overlaps: RestOverlap[] = [];
  private read = 0;
  private readonly cap = new Int32Array(10);
  private readonly out = new Int32Array(4);
  private readonly wasMoving: Uint8Array;
  private readonly lastX: Int32Array;
  private readonly lastY: Int32Array;
  private readonly lastGoalX: Int32Array;
  private readonly lastGoalY: Int32Array;
  private readonly still: Int32Array;
  private readonly counted: Uint8Array;

  constructor(readonly sim: Sim) {
    sim.sepDiag.on = true;
    const n = sim.capacity;
    this.wasMoving = new Uint8Array(n);
    this.lastX = new Int32Array(n);
    this.lastY = new Int32Array(n);
    this.lastGoalX = new Int32Array(n);
    this.lastGoalY = new Int32Array(n);
    this.still = new Int32Array(n);
    this.counted = new Uint8Array(n);
  }

  private typeOf(i: number) {
    return this.sim.unitTypes[this.sim.state.typeIdx[i]];
  }

  private isHull(i: number): boolean {
    const t = this.typeOf(i);
    return !t.isAir && t.sepHalfLen > t.sepHalfWid;
  }

  sample(): void {
    const s = this.sim.state;
    const c = this.sim as unknown as Columns;
    const d = this.sim.sepDiag;
    for (; this.read < d.count; this.read++) {
      const o = (this.read & 4095) * 4;
      const i = d.log[o + 1];
      const j = d.log[o + 3];
      if (d.log[o + 2] !== 2 || !this.isHull(i)) continue;
      const ordered = s.moving[i] === 1;
      const gx = ordered ? this.lastGoalX[i] : c.goalX[i];
      const gy = ordered ? this.lastGoalY[i] : c.goalY[i];
      const px = s.posX[i];
      const py = s.posY[i];
      const past = (gx - s.posX[j]) * (s.posX[j] - px) + (gy - s.posY[j]) * (s.posY[j] - py) > 0;
      const sharedGoal = c.goalX[j] >> 16 === gx >> 16 && c.goalY[j] >> 16 === gy >> 16;
      this.stops.push({
        unit: this.typeOf(i).id,
        id: i,
        side: s.side[i],
        short: Math.hypot(gx - px, gy - py) / ONE,
        past,
        cls: sharedGoal ? 'shared goal' : this.covers(j, gx / ONE, gy / ONE) ? 'taken spot' : past ? 'beyond' : 'near side',
        blocker: s.mobilityKilled[j] === 1 ? 'hulk' : this.isHull(j) ? 'hull' : 'foot',
        friendly: s.side[i] === s.side[j],
        attackMove: c.attackMove[i] === 1,
        ordered,
      });
    }
    for (let i = 0; i < this.sim.entityCount; i++) {
      if (s.alive[i] !== 1 || !this.isHull(i)) continue;
      const moving = s.moving[i] === 1;
      if (moving && this.wasMoving[i] === 0) this.spells++;
      if (!moving && this.wasMoving[i] === 1) this.rested(i);
      if (moving && this.wasMoving[i] === 1 && s.posX[i] === this.lastX[i] && s.posY[i] === this.lastY[i]) this.still[i]++;
      else {
        this.still[i] = 0;
        this.counted[i] = 0;
      }
      this.wasMoving[i] = moving ? 1 : 0;
      this.lastX[i] = s.posX[i];
      this.lastY[i] = s.posY[i];
      this.lastGoalX[i] = c.goalX[i];
      this.lastGoalY[i] = c.goalY[i];
      if (this.still[i] >= STALL_TICKS && this.counted[i] === 0 && this.besideStoppedHull(i)) {
        this.counted[i] = 1;
        this.stalls.push({
          unit: this.typeOf(i).id,
          why: this.why(i, c),
          id: i,
          tick: this.sim.tickCount,
          sepWait: s.sepWait[i],
          x: s.posX[i] / ONE,
          y: s.posY[i] / ONE,
          gx: c.goalX[i] / ONE,
          gy: c.goalY[i] / ONE,
        });
      }
    }
  }

  /** How far i's body is inside j's, in tiles (0 or less: apart or touching). */
  private depth(i: number, j: number): number {
    const s = this.sim.state;
    const a = this.typeOf(i);
    const b = this.typeOf(j);
    hullCapsule(s.posX[i], s.posY[i], s.facing[i], a.sepHalfLen, a.sepHalfWid, a.sepCentre, this.cap, 0);
    hullCapsule(s.posX[j], s.posY[j], s.facing[j], b.sepHalfLen, b.sepHalfWid, b.sepCentre, this.cap, 5);
    return capsuleOverlap(this.cap, 0, 5, this.out) / ONE;
  }

  /** A stationary vehicle on the ground: what another can be resting inside. */
  private stands(j: number): boolean {
    const s = this.sim.state;
    return s.alive[j] === 1 && s.moving[j] === 0 && s.carriedBy[j] < 0 && this.isHull(j);
  }

  private rested(i: number): void {
    if (this.sim.state.carriedBy[i] >= 0) return;
    this.rests++;
    let deepest = 0;
    let other = -1;
    for (let j = 0; j < this.sim.entityCount; j++) {
      if (j === i || !this.stands(j)) continue;
      const d = this.depth(i, j);
      if (d > deepest) {
        deepest = d;
        other = j;
      }
    }
    if (other >= 0) this.overlaps.push({ unit: this.typeOf(i).id, id: i, with: this.typeOf(other).id, depth: deepest });
  }

  private pairsInside(): number {
    let n = 0;
    for (let i = 0; i < this.sim.entityCount; i++) {
      if (!this.stands(i)) continue;
      for (let j = i + 1; j < this.sim.entityCount; j++) if (this.stands(j) && this.depth(i, j) > 0) n++;
    }
    return n;
  }

  /** Whether the point (x, y), in tiles, is strictly inside j's body: its axis segment swept by its half width. */
  private covers(j: number, x: number, y: number): boolean {
    const s = this.sim.state;
    const t = this.typeOf(j);
    const a = (s.facing[j] / ONE) * 2 * Math.PI;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const cx = s.posX[j] / ONE + (ux * t.sepCentre) / ONE;
    const cy = s.posY[j] / ONE + (uy * t.sepCentre) / ONE;
    const half = Math.max(0, t.sepHalfLen - t.sepHalfWid) / ONE;
    const along = Math.max(-half, Math.min(half, (x - cx) * ux + (y - cy) * uy));
    return Math.hypot(x - cx - ux * along, y - cy - uy * along) < t.sepHalfWid / ONE;
  }

  private besideStoppedHull(i: number): boolean {
    const s = this.sim.state;
    for (let j = 0; j < this.sim.entityCount; j++) {
      if (j === i || s.alive[j] !== 1 || s.carriedBy[j] >= 0 || !this.isHull(j)) continue;
      if (s.moving[j] === 1 && s.mobilityKilled[j] === 0) continue;
      const reach = (this.typeOf(i).sepBound + this.typeOf(j).sepBound) / ONE + BESIDE_SLACK;
      if (Math.hypot(s.posX[j] - s.posX[i], s.posY[j] - s.posY[i]) / ONE <= reach) return true;
    }
    return false;
  }

  private why(i: number, c: Columns): Stall['why'] {
    const s = this.sim.state;
    if (s.mobilityKilled[i] === 1) return 'disabled';
    if (c.attackMove[i] === 1 && c.engaging[i] === 1) return 'fighting';
    if (c.fmDuty[i] === FM_DUTY_WAIT) return 'waiting-formation';
    if (s.demoTarget[i] >= 0) return 'at-work';
    if (s.pinned[i] === 1 || c.brace[i] !== 0) return 'pinned';
    return 'other';
  }

  record(name: string, group: string, offPlan = false): GameRecord {
    return { name, group, offPlan, spells: this.spells, stops: this.stops, stalls: this.stalls, rests: this.rests, overlaps: this.overlaps, overlapPairsAtEnd: this.pairsInside() };
  }
}

/** A real hull ordered east to `goalX` past a Lavi parked at x 14 on open ground; the mover starts at x 6. */
/** One line of the isolated table: the goal is at (goalX, 16), and `short` is the straight line to it. */
export function isolatedLine(mover: string, goalX: number, r: { x: number; y: number }): string {
  return `  ${mover.padEnd(12)} goal ${goalX.toFixed(2)}  ends at ${r.x.toFixed(2)},${r.y.toFixed(2)}  ${Math.hypot(goalX - r.x, 16 - r.y).toFixed(2)} short`;
}

export function isolatedCase(mover: string, goalX: number) {
  const types = units as unknown as Record<string, UnitTypeJson>;
  const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
  const a = sim.spawn(sim.addUnitType(types[mover]), 0, fx.from(6), fx.from(16), 0);
  sim.spawn(sim.addUnitType(types.mbt_lavi), 0, fx.from(14), fx.from(16), 0);
  sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(goalX), y: fx.from(16) });
  for (let t = 0; t < 120 * TICKS_PER_SECOND; t++) {
    sim.tick();
    if (sim.state.moving[a] === 0) break;
  }
  return { x: sim.state.posX[a] / ONE, y: sim.state.posY[a] / ONE, ordered: sim.state.moving[a] === 1 };
}

// ---------------------------------------------------------------------------------------------
// The two sources of play.
// ---------------------------------------------------------------------------------------------

/** Every winning plan of `pnpm playtest` on one seed (`playReading`'s way in; the env is read at import, so one seed a process). */
async function missionRecords(seed: number): Promise<GameRecord[]> {
  process.env.PT_PLAN_CHILD = '1';
  process.env.PT_SEED = String(seed);
  process.env.PT_SWEEP_WORKERS = '0';
  const run = await import('./playtest-run');
  const taps: ContactTracker[] = [];
  run.tapMissionEvents((_evs, _rt, sim) => {
    if (taps.length === 0 || taps[taps.length - 1].sim !== sim) taps.push(new ContactTracker(sim));
    taps[taps.length - 1].sample();
  });
  const quiet = console.log;
  console.log = (): void => {};
  try {
    await import('./playtest');
  } finally {
    console.log = quiet;
    run.tapMissionEvents(undefined);
  }
  // `runLog` has one entry per finished run, in order, with the tick it ended on: `playReading`'s own matching.
  const out: GameRecord[] = [];
  let k = 0;
  for (const rec of run.runLog) {
    while (k < taps.length && taps[k].sim.tickCount !== rec.endTick) k++;
    if (k >= taps.length) throw new Error(`no tapped run ended at tick ${rec.endTick} for ${rec.label}`);
    out.push(taps[k++].record(`${rec.label} seed ${seed}`, rec.id, rec.result !== rec.expect));
  }
  if (out.length !== taps.length) process.stderr.write(`${taps.length - out.length} tapped runs were not logged and are left out\n`);
  return out;
}

async function versusRecords(from: number, to: number): Promise<GameRecord[]> {
  const { play } = await import('./versus-probe');
  const { versusCells } = await import('./spacing-census');
  const out: GameRecord[] = [];
  for (const cell of versusCells()) {
    for (let seed = from; seed <= to; seed++) {
      let tracker: ContactTracker | undefined;
      play(cell.map as MapId, cell.arrangement, seed, {
        onTick: (sim) => {
          tracker ??= new ContactTracker(sim);
          tracker.sample();
        },
      });
      if (tracker === undefined) throw new Error(`no tick seen for ${cell.map} seed ${seed}`);
      out.push(tracker.record(`${cell.map} ${cell.arrangement.join('/')} seed ${seed}`, cell.map));
    }
    process.stderr.write(`versus ${cell.map} ${cell.arrangement.join('/')} done\n`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The report.
// ---------------------------------------------------------------------------------------------

const CLASSES: [StopClass, string][] = [
  ['beyond', 'beyond a parked hull'],
  ['near side', 'near side of it'],
  ['shared goal', 'shared goal (queue)'],
  ['taken spot', 'goal inside the hull'],
];
/** The issue's case, and only it: the goal lay beyond a hull, clear of it, and the vehicle stopped over a tile short. */
export const isIssueCase = (s: Stop): boolean => s.cls === 'beyond' && s.short > 1 && s.blocker !== 'foot';

/** Distinct vehicles with the issue's case, counted within each run. */
const caseVehicles = (records: readonly GameRecord[]): number =>
  records.reduce((n, r) => n + new Set(r.stops.filter(isIssueCase).map((s) => s.id)).size, 0);
const median = (xs: readonly number[]): number => {
  const a = [...xs].sort((x, y) => x - y);
  return a.length === 0 ? 0 : (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2;
};

export function report(label: string, records: readonly GameRecord[]): string[] {
  const stops = records.flatMap((r) => r.stops);
  const stalls = records.flatMap((r) => r.stalls);
  const spells = records.reduce((n, r) => n + r.spells, 0);
  const groups = (rs: readonly GameRecord[]): number => new Set(rs.map((r) => r.group)).size;
  const cases = stops.filter(isIssueCase);
  const hit = records.filter((r) => r.stops.some(isIssueCase));
  const n = (f: (s: Stop) => boolean): number => cases.filter(f).length;
  const byGroup = new Map<string, number>();
  for (const r of hit) byGroup.set(r.group, (byGroup.get(r.group) ?? 0) + r.stops.filter(isIssueCase).length);
  const top = [...byGroup].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
  const lines = [
    `== ${label}: ${records.length} runs over ${groups(records)} missions or maps, ${spells} vehicle move orders taken up, ` +
      `${records.filter((r) => r.offPlan).length} runs did not end as their plan expects`,
    `contact stops: ${stops.length}`,
    `  ${'class'.padEnd(22)} over 1 tile short   1 tile or less`,
    ...CLASSES.map(([cls, name]) => `  ${name.padEnd(22)} ${stops.filter((s) => s.cls === cls && s.short > 1).length}   ${stops.filter((s) => s.cls === cls && s.short <= 1).length}`),
    `THE ISSUE'S CASE (beyond a hull or hulk, over 1 tile short): ${cases.length}, in ${hit.length} of ${records.length} runs, ${groups(hit)} of ${groups(records)} missions or maps`,
    `  ${caseVehicles(records)} distinct vehicles; median ${median(cases.map((s) => s.short)).toFixed(1)} tiles short; over 3 tiles short ${n((s) => s.short > 3)}`,
    `  friendly blocker ${n((s) => s.friendly)}, enemy ${n((s) => !s.friendly)}; plain move ${n((s) => !s.attackMove)}, attack-move ${n((s) => s.attackMove)}; ` +
      `side 0 ${n((s) => s.side === 0)}, other sides ${n((s) => s.side !== 0)}; order carried on to a queued leg ${n((s) => s.ordered)}`,
    `  most often: ${top.map(([g, k]) => `${g} ${k}`).join(', ')}`,
    `stalls (ordered, still 10 s beside a stationary hull): ${stalls.length}`,
  ];
  for (const why of ['other', 'fighting', 'at-work', 'waiting-formation', 'disabled', 'pinned'] as const) {
    const k = stalls.filter((s) => s.why === why).length;
    if (k > 0) lines.push(`  ${why}: ${k}`);
  }
  const inside = records.flatMap((r) => r.overlaps);
  lines.push(
    `came to rest: ${records.reduce((k, r) => k + r.rests, 0)} times; overlapping another hull ${inside.length} (over 0.1 tile ${inside.filter((o) => o.depth > 0.1).length}), ` +
      `deepest ${inside.reduce((d, o) => Math.max(d, o.depth), 0).toFixed(2)}; pairs still overlapping at the end ${records.reduce((k, r) => k + r.overlapPairsAtEnd, 0)}`,
  );
  return lines;
}

async function main(argv: readonly string[]): Promise<void> {
  const arg = (name: string): string | undefined => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const missions = arg('missions');
  const versus = arg('versus');
  const files = arg('report');
  let records: GameRecord[];
  let label: string;
  if (missions !== undefined) {
    label = `missions, seed ${missions}`;
    records = await missionRecords(Number(missions));
  } else if (versus !== undefined) {
    const [a, b] = versus.split('..').map(Number);
    label = `versus, seeds ${versus}`;
    records = await versusRecords(a, b ?? a);
  } else if (files !== undefined) {
    label = files;
    records = files.split(',').flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as GameRecord[]);
  } else {
    console.log('A mover from x 6, a Lavi parked at x 14, on open ground, one plain move order:');
    for (const mover of ['dozer_d9', 'mbt_lavi', 'ifv_namer', 'jeep_shoded']) {
      for (let goal = 15; goal <= 17; goal += 0.5) {
        const r = isolatedCase(mover, goal);
        console.log(isolatedLine(mover, goal, r));
      }
    }
    return;
  }
  const json = arg('json');
  if (json !== undefined) writeFileSync(json, JSON.stringify(records));
  console.log(report(label, records).join('\n'));
}

if (isMain(import.meta.url, process.argv[1])) await main(process.argv.slice(2));
